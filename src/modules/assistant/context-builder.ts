import type Database from "better-sqlite3";
import {
  classifyLandTempoRole,
  detectActiveLandSubtypeThemes,
  hasAltCostOrCyclingMode,
  isProtectedThemeLand,
} from "@/modules/data-foundation/cr-rules";
import type {
  AssistantAnalysisPack,
  PlayerAnalysisReportV2,
} from "@/modules/deck-analysis/04-report/contracts";
import type {
  AssistantCandidatePool,
  AssistantGoalTag,
  AssistantProposalRequest,
  AssistantResolvedEvidenceRef,
  DeckDecisionDossier,
} from "./contracts";
import { assertOutboundPromptPrivacySafe } from "./privacy-gate";
import {
  queryDeckAltCostOracleIds,
  queryDeckForgeHintProfile,
  queryDeckTopOracleTags,
  type DeckForgeHintProfile,
  type DeckSearchAffinity,
} from "./retrieval/card-search-tool";
import { ensureDerivedAssistantIndex } from "./retrieval/derived-index";
import type { ShortRefEntry } from "./rich-text";

export type DeckCardFunctionalTag =
  | "[COMBO-CORE]"
  | "[LOOP-PIECE]"
  | "[ENGINE-MEMBER]"
  | "[ENGINE-FUEL]"
  | "[TAPPED-UTILITY]"
  | "[ALT-COST/CYCLING]"
  | "[SYNERGY-ANCHOR]"
  | "[PLAN-KEY]"
  | "[BOTTLENECK]"
  | "[BRACKET-LEVER]";

export type HydratedContextPacket = {
  deckShortRefMap: Map<string, ShortRefEntry>;
  oracleToDeckRef: Map<string, string>;
  evidenceRefMap: Map<string, AssistantResolvedEvidenceRef>;
  functionalTagsByOracle: Map<string, DeckCardFunctionalTag[]>;
  hasNonUtilityAlwaysTappedLands: boolean;
  deckAffinity: DeckSearchAffinity;
  /**
   * 100% immutable baseline prefix for prompt caching across all turns & nodes (C-03 / A-04 / A-06)
   * on the same analysisRunId. Contains ZERO mutable KEEP flags, live-edit diffs, or turn goals.
   */
  stableDeckSummaryText: string;
  /** Goal-scoped analysis highlights (evidence refs e1..eN for proposal grounding). */
  goalContextText: string;
  /** Mutable per-turn state: dossier, live deck overlay, protected/banned cards, budget, user message. */
  userConstraintText: string;
};

type LocalCardHydrationRow = {
  oracle_id: string;
  name: string;
  cmc: number;
  type_line: string;
  oracle_text: string | null;
  keywords?: string | null;
  price_usd: string | null;
  produced_mana: string | null;
};

export type LiveDeckContextOverlay = {
  commanders: ReadonlyArray<{ oracleId: string; quantity: number }>;
  mainboard: ReadonlyArray<{ oracleId: string; quantity: number }>;
  removedSinceAnalysis: ReadonlyArray<{ oracleId: string; name: string; quantity: number }>;
  addedSinceAnalysis: ReadonlyArray<{ oracleId: string; name: string; quantity: number }>;
};

function shortType(typeLine: string): string {
  const front = (typeLine.split("//")[0] ?? typeLine).split("—")[0]?.trim() ?? typeLine;
  return front
    .replace(/\bLegendary\b/g, "Leg")
    .replace(/\bCreature\b/g, "Cr")
    .replace(/\bInstant\b/g, "Inst")
    .replace(/\bSorcery\b/g, "Sorc")
    .replace(/\bArtifact\b/g, "Art")
    .replace(/\bEnchantment\b/g, "Ench")
    .replace(/\bPlaneswalker\b/g, "PW")
    .replace(/\bBasic\b/g, "Bas")
    .replace(/\s+/g, " ")
    .trim();
}

function compactPrice(raw: string | null | undefined): string {
  if (!raw) return "?";
  const n = Number(raw);
  return Number.isFinite(n) ? `$${n.toFixed(2)}` : "?";
}

function selectGoalTargets(pack: AssistantAnalysisPack, goal: AssistantGoalTag) {
  const cat = pack.goalActionCatalog;
  switch (goal) {
    case "improve-consistency":
      return [...cat.improveConsistency, ...cat.structuralSwapCandidates.slice(0, 3)];
    case "lower-bracket-or-power":
      return [...cat.lowerBracketOrPower, ...(cat.semanticWatchouts ?? []).slice(0, 3)];
    case "preserve-theme":
      return [...cat.preserveTheme, ...cat.structuralSwapCandidates.slice(0, 3)];
    case "increase-resilience":
      return [...cat.increaseResilience, ...(cat.semanticWatchouts ?? []).slice(0, 3)];
    case "budget-control":
      return [...cat.structuralSwapCandidates, ...cat.improveConsistency.slice(0, 3)];
    case "fix-structural-gaps":
      return [
        ...cat.structuralSwapCandidates,
        ...cat.improveConsistency.slice(0, 3),
        ...(cat.semanticWatchouts ?? []).slice(0, 3),
      ];
  }
}

function deckHasGraveyardOrEngineFuelAffinity(
  pack: AssistantAnalysisPack,
  report: PlayerAnalysisReportV2,
): boolean {
  const corpus = [
    pack.deckIdentity.archetypeProfile.primaryArchetype,
    ...pack.deckIdentity.archetypeProfile.secondaryArchetypes,
    ...pack.deckIdentity.archetypeProfile.themeTags,
    pack.deckIdentity.playstyleSummary ?? "",
    report.gamePlan.playstyleSummary ?? "",
    ...(pack.retainedMechanisms.discoveredEngines ?? []).map(
      (e) => `${e.title} ${e.payoffSummary}`,
    ),
    ...pack.retainedMechanisms.synergyGroups.map((g) => `${g.family} ${g.event}`),
  ]
    .join(" ")
    .toLowerCase();

  return /graveyard|reanimat|dungeon|venture|surveil|mill|discard|sacrifice|dies|dredge|delve|escape|flashback|unearth|recursion/.test(
    corpus,
  );
}

/**
 * Deterministically compute high-signal functional protection tags for every card in the analyzed
 * baseline deck so neither conversational advice nor swap proposals naively cut engine fuel,
 * loop pieces (e.g., clones/reanimators), or intentional utility lands (e.g., Surveil lands).
 */
export function computeDeckCardFunctionalTags(
  pack: AssistantAnalysisPack,
  report: PlayerAnalysisReportV2,
  localByOracle: ReadonlyMap<string, LocalCardHydrationRow>,
  altCostOracleIds: ReadonlySet<string> = new Set(),
): {
  tagsByOracle: Map<string, DeckCardFunctionalTag[]>;
  hasNonUtilityAlwaysTappedLands: boolean;
} {
  const tagSets = new Map<string, Set<DeckCardFunctionalTag>>();
  const addTag = (oracleId: string, tag: DeckCardFunctionalTag) => {
    let set = tagSets.get(oracleId);
    if (!set) {
      set = new Set();
      tagSets.set(oracleId, set);
    }
    set.add(tag);
  };

  const commanderIds = new Set(pack.deckIdentity.commanders.map((c) => c.oracleId));
  const engineMemberIds = new Set<string>();
  const loopEnginePattern =
    /loop|infinite|repeat|cycle|chain|clone|copy|flicker|blink|reanimat|venture|dungeon|untap/i;

  for (const eng of pack.retainedMechanisms.discoveredEngines ?? []) {
    const isLoopEngine =
      loopEnginePattern.test(`${eng.title} ${eng.engineKind} ${eng.payoffSummary}`) ||
      eng.engineKind === "hidden-combo-line" ||
      eng.engineKind === "multi-card-value-loop";
    for (const m of eng.members) {
      engineMemberIds.add(m.oracleId);
      addTag(m.oracleId, isLoopEngine ? "[LOOP-PIECE]" : "[ENGINE-MEMBER]");
    }
  }

  for (const anchor of pack.retainedMechanisms.synergyAnchors ?? []) {
    addTag(anchor.card.oracleId, "[SYNERGY-ANCHOR]");
  }

  // Focused synergy group members fueling commanders or engine members -> [ENGINE-FUEL].
  // Prefer Part 2's explicit `specificity === "focused"` when present; fall back to `<= 16` for historical packs.
  for (const grp of pack.retainedMechanisms.synergyGroups) {
    const isFocused = grp.specificity
      ? grp.specificity === "focused"
      : grp.memberCards.length <= 16;
    if (grp.activeSupportCount <= 0 || !isFocused) continue;
    const targetIsCore =
      commanderIds.has(grp.target.oracleId) || engineMemberIds.has(grp.target.oracleId);
    for (const member of grp.memberCards) {
      if (targetIsCore) {
        addTag(member.oracleId, "[ENGINE-FUEL]");
      }
    }
  }

  // Game plan key slots & win-line shared bottlenecks/outlets -> [PLAN-KEY]
  for (const path of report.gamePlan.paths) {
    for (const slot of path.keySlots) addTag(slot.oracleId, "[PLAN-KEY]");
  }
  for (const c of report.mechanismsAndCombos.deckWinLineReachability?.sharedBottleneckCards ?? []) {
    addTag(c.oracleId, "[COMBO-CORE]");
  }
  for (const c of report.mechanismsAndCombos.deckWinLineReachability?.deckOutletCards ?? []) {
    addTag(c.oracleId, "[PLAN-KEY]");
  }

  const freeAltSet = new Set<string>([
    ...altCostOracleIds,
    ...(report.manaBaseAnalysis.freeAlternativeCostSpells ?? []).map((c) => c.oracleId),
  ]);
  for (const card of pack.deckRoster) {
    const local = localByOracle.get(card.oracleId);
    let parsedKeywords: string[] = [];
    if (local?.keywords) {
      try {
        const val = JSON.parse(local.keywords);
        if (Array.isArray(val)) parsedKeywords = val;
      } catch {
        parsedKeywords = [];
      }
    }
    if (
      freeAltSet.has(card.oracleId) ||
      hasAltCostOrCyclingMode({
        typeLine: local?.type_line ?? card.typeLine,
        manaCost: card.manaCost,
        manaValue: card.manaValue,
        oracleText: local?.oracle_text ?? "",
        keywords: parsedKeywords,
      })
    ) {
      addTag(card.oracleId, "[ALT-COST/CYCLING]");
      freeAltSet.add(card.oracleId);
    }
  }

  // Castability bottlenecks -> [BOTTLENECK] (skip cards whose primary mode is alt-cost/cycling)
  for (const b of report.manaBaseAnalysis.castabilityBottlenecks) {
    if (!freeAltSet.has(b.card.oracleId)) {
      addTag(b.card.oracleId, "[BOTTLENECK]");
    }
  }

  // Bracket adjustment levers -> [BRACKET-LEVER]
  for (const lever of report.assessments.bracket.adjustmentLevers) {
    for (const c of lever.affectedCards) {
      addTag(c.oracleId, "[BRACKET-LEVER]");
    }
  }

  const hasGraveyardAffinity = deckHasGraveyardOrEngineFuelAffinity(pack, report);
  let hasNonUtilityAlwaysTappedLands = false;

  // Detect active CR 205.3i land subtype themes (Gate, Desert, Cave, Locus, Urza's, Snow, Omo overlay, etc.)
  // so historical packs lacking `landTempoClass` still protect theme lands consistently.
  const deckLandThemes = detectActiveLandSubtypeThemes(
    pack.deckRoster.map((c) => {
      const local = localByOracle.get(c.oracleId);
      return {
        oracleId: c.oracleId,
        name: c.name,
        quantity: c.quantity,
        zone: c.zone,
        typeLine: local?.type_line ?? c.typeLine,
        oracleText: local?.oracle_text ?? "",
      };
    }),
    pack.retainedMechanisms.synergyGroups,
  );

  for (const card of pack.deckRoster) {
    const local = localByOracle.get(card.oracleId);
    const oracleText = (local?.oracle_text ?? "").toLowerCase();
    const typeLine = local?.type_line ?? card.typeLine;
    let parsedKeywords: string[] = [];
    if (local?.keywords) {
      try {
        const val = JSON.parse(local.keywords);
        if (Array.isArray(val)) parsedKeywords = val;
      } catch {
        parsedKeywords = [];
      }
    }

    if (card.confirmedComboRouteIds.length > 0) {
      addTag(card.oracleId, "[COMBO-CORE]");
    }
    if (card.synergyHubSupportCount >= 4) {
      addTag(card.oracleId, "[SYNERGY-ANCHOR]");
    }
    if (card.planPathIds.length > 0) {
      addTag(card.oracleId, "[PLAN-KEY]");
    }

    // Clone/copy pieces in decks with accepted engines or combo routes are frequent loop enablers
    const isClonePiece =
      /enter(?:s| the battlefield)? as a copy of|create a token that's a copy of/.test(oracleText);
    if (
      isClonePiece &&
      ((pack.retainedMechanisms.discoveredEngines?.length ?? 0) > 0 ||
        pack.retainedMechanisms.confirmedCombos.length > 0 ||
        card.synergyHubSupportCount >= 2)
    ) {
      addTag(card.oracleId, "[LOOP-PIECE]");
    }

    // Functional utility lands & theme-synergy lands via CR 602/605/614 + CR 205.3i single source of truth
    if (card.isAlwaysTappedLand) {
      const isEngineFuelLand = tagSets.get(card.oracleId)?.has("[ENGINE-FUEL]") ?? false;
      const tempoRole =
        card.landTempoClass ??
        classifyLandTempoRole(
          {
            typeLine,
            oracleText: local?.oracle_text ?? "",
            keywords: parsedKeywords,
          },
          {
            deckThemes: deckLandThemes,
            isFocusedSynergyFuel: isEngineFuelLand,
          },
        );
      if (tempoRole === "utility-tapped") {
        addTag(card.oracleId, "[TAPPED-UTILITY]");
        if (hasGraveyardAffinity && /\bsurveil\b|\bmill\b|\bdiscard\b|\bcycling\b/.test(oracleText)) {
          addTag(card.oracleId, "[ENGINE-FUEL]");
        }
      } else if (
        tempoRole === "synergy-tapped" ||
        isProtectedThemeLand({ typeLine, oracleText: local?.oracle_text ?? "" }, deckLandThemes)
      ) {
        addTag(card.oracleId, "[ENGINE-FUEL]");
      } else if (card.zone === "main" && !isEngineFuelLand) {
        hasNonUtilityAlwaysTappedLands = true;
      }
    } else if (
      hasGraveyardAffinity &&
      card.isLand &&
      /\bsurveil\b|\bmill\b|sacrifice .*?:/i.test(oracleText)
    ) {
      addTag(card.oracleId, "[ENGINE-FUEL]");
    }
  }

  const tagsByOracle = new Map<string, DeckCardFunctionalTag[]>();
  const priorityOrder: DeckCardFunctionalTag[] = [
    "[COMBO-CORE]",
    "[LOOP-PIECE]",
    "[ENGINE-MEMBER]",
    "[ENGINE-FUEL]",
    "[TAPPED-UTILITY]",
    "[ALT-COST/CYCLING]",
    "[SYNERGY-ANCHOR]",
    "[PLAN-KEY]",
    "[BRACKET-LEVER]",
    "[BOTTLENECK]",
  ];
  for (const [oid, set] of tagSets) {
    tagsByOracle.set(
      oid,
      priorityOrder.filter((t) => set.has(t)),
    );
  }
  return { tagsByOracle, hasNonUtilityAlwaysTappedLands };
}

/**
 * Format a compact, player-safe summary of the user's DeckDecisionDossier@1 for the dynamic tail.
 */
export function formatDecisionDossierForPrompt(
  dossier: DeckDecisionDossier | undefined,
  oracleToDeckRef: ReadonlyMap<string, string>,
): string | null {
  if (!dossier) return null;
  const lines: string[] = ["DECK DECISION DOSSIER (confirmed player preferences for this deck):"];
  if (dossier.targetBracket) {
    lines.push(
      `- Target Bracket: B${dossier.targetBracket.bracket}${dossier.targetBracket.note ? ` (${dossier.targetBracket.note})` : ""}`,
    );
  } else {
    lines.push("- Target Bracket: NOT YET CONFIRMED");
  }
  if (dossier.primaryGoals.length > 0) {
    lines.push(`- Confirmed Goals: ${dossier.primaryGoals.join(", ")}`);
  }
  if (dossier.budget) {
    lines.push(
      `- Hard Budget (USD): mode=${dossier.budget.mode}${dossier.budget.maxTotalAddedUsd !== undefined ? ` maxTotal=$${dossier.budget.maxTotalAddedUsd}` : ""}${dossier.budget.maxPerCardUsd !== undefined ? ` maxPerCard=$${dossier.budget.maxPerCardUsd}` : ""} (unknown price excluded)`,
    );
  } else {
    lines.push("- Budget: NOT YET CONFIRMED");
  }
  if (dossier.banCategories.length > 0) {
    lines.push(`- Banned Categories: ${dossier.banCategories.join(", ")}`);
  }
  if (dossier.preservedThemes.length > 0) {
    lines.push(`- Preserved Themes: ${dossier.preservedThemes.join("; ")}`);
  }
  if (dossier.protectedCards.length > 0) {
    const items = dossier.protectedCards
      .slice(0, 20)
      .map(
        (c) =>
          `${oracleToDeckRef.get(c.oracleId) ?? "?"}:${c.name}[${c.reason}${c.note ? `:${c.note}` : ""}]`,
      );
    lines.push(`- Protected / Keep Cards (DO NOT CUT): ${items.join(", ")}`);
  }
  if (dossier.rejectedCards.length > 0) {
    const addRej = dossier.rejectedCards
      .filter((r) => r.scope === "add-rejected")
      .slice(-20)
      .map((r) => `${r.name}(${r.reasonCode}${r.reasonDetail ? `:${r.reasonDetail}` : ""})`);
    const cutRej = dossier.rejectedCards
      .filter((r) => r.scope === "cut-rejected")
      .slice(-20)
      .map(
        (r) =>
          `${oracleToDeckRef.get(r.oracleId) ?? "?"}:${r.name}(${r.reasonCode}${r.reasonDetail ? `:${r.reasonDetail}` : ""})`,
      );
    if (addRej.length > 0) lines.push(`- Rejected Additions (DO NOT RE-SUGGEST): ${addRej.join(", ")}`);
    if (cutRej.length > 0) lines.push(`- Rejected Cuts (DO NOT RE-SUGGEST CUTTING): ${cutRej.join(", ")}`);
  }
  const activeQuestions = dossier.openQuestions.filter((q) => q.status === "open");
  if (activeQuestions.length > 0) {
    lines.push(
      `- Open Questions Pending Player Answer: ${activeQuestions.map((q) => `[${q.topic}] ${q.question}`).join(" | ")}`,
    );
  }
  if (dossier.appliedVersionChain.length > 0) {
    const recentApps = dossier.appliedVersionChain.slice(-4).map((v) => {
      const cutNames = v.cuts.map((c) => `-${c.quantity} ${c.name}`).join(", ");
      const addNames = v.adds.map((a) => `+${a.quantity} ${a.name}`).join(", ");
      return `${v.label} (${cutNames} -> ${addNames})`;
    });
    lines.push(`- Previously Applied Swaps: ${recentApps.join(" ; ")}`);
  }
  if (dossier.rollingSummary.trim()) {
    lines.push(`- Earlier Conversation Digest: ${dossier.rollingSummary.trim()}`);
  }
  return lines.join("\n");
}

/**
 * Build a token-efficient, prefix-cache-stable, player-safe context packet from authoritative
 * Module4Handoff (AssistantAnalysisPack@1 + PlayerAnalysisReportV2@1) + local cards.sqlite.
 *
 * CRITICAL PREFIX CACHE INVARIANT:
 * `stableDeckSummaryText` depends ONLY on the immutable baseline `(pack, report, db)` snapshot.
 * Mutable per-turn state (KEEP cards, liveDeckOverlay edits, dossier, user constraints) lives
 * exclusively in `userConstraintText`, enabling >=90% Prompt Cache hit rates across turns and
 * across C-03 / A-04 / A-06.
 */
export function buildCompactAssistantContext(input: {
  pack: AssistantAnalysisPack;
  report: PlayerAnalysisReportV2;
  request: Pick<
    AssistantProposalRequest,
    | "primaryGoal"
    | "secondaryGoals"
    | "budget"
    | "banCategories"
    | "maxSwapPlans"
    | "maxTotalSwappedCards"
    | "preferMaybeboard"
    | "userPrompt"
    | "conversationContext"
  >;
  dossier?: DeckDecisionDossier;
  keepOracleIds: ReadonlySet<string>;
  banOracleIds: ReadonlySet<string>;
  db: Database.Database;
  derivedIndexDb?: Database.Database;
  liveDeckOverlay?: LiveDeckContextOverlay | null;
}): HydratedContextPacket {
  const {
    pack,
    report,
    request,
    dossier,
    keepOracleIds,
    banOracleIds,
    db,
    derivedIndexDb,
    liveDeckOverlay,
  } = input;
  const deckShortRefMap = new Map<string, ShortRefEntry>();
  const oracleToDeckRef = new Map<string, string>();
  const evidenceRefMap = new Map<string, AssistantResolvedEvidenceRef>();

  // Gather all oracleIds needed for local hydration (baseline roster + any live overlay additions)
  const allOracleIds = [
    ...new Set([
      ...pack.deckRoster.map((c) => c.oracleId),
      ...(liveDeckOverlay?.commanders.map((c) => c.oracleId) ?? []),
      ...(liveDeckOverlay?.mainboard.map((c) => c.oracleId) ?? []),
    ]),
  ];
  const placeholders = allOracleIds.map(() => "?").join(",");
  const localRows =
    allOracleIds.length > 0
      ? (db
          .prepare(
            `SELECT oracle_id, name, cmc, type_line, oracle_text, keywords, price_usd, produced_mana FROM cards WHERE oracle_id IN (${placeholders})`,
          )
          .all(...allOracleIds) as LocalCardHydrationRow[])
      : [];
  const localByOracle = new Map(localRows.map((r) => [r.oracle_id, r]));

  const baselineOracleIds = pack.deckRoster.map((c) => c.oracleId);
  const commanderOracleIds = pack.deckIdentity.commanders.map((c) => c.oracleId);
  const altCostOracleIds = queryDeckAltCostOracleIds(db, baselineOracleIds);
  const deckTopOracleTags = queryDeckTopOracleTags(db, baselineOracleIds, 16);

  let forgeHintProfile: DeckForgeHintProfile | undefined;
  if (derivedIndexDb) {
    forgeHintProfile = queryDeckForgeHintProfile(
      derivedIndexDb,
      db,
      commanderOracleIds,
      baselineOracleIds,
    );
  } else if (db.name && db.name !== ":memory:") {
    const openedDerived = ensureDerivedAssistantIndex(db);
    try {
      forgeHintProfile = queryDeckForgeHintProfile(
        openedDerived,
        db,
        commanderOracleIds,
        baselineOracleIds,
      );
    } finally {
      openedDerived.close();
    }
  }

  const { tagsByOracle, hasNonUtilityAlwaysTappedLands } = computeDeckCardFunctionalTags(
    pack,
    report,
    localByOracle,
    altCostOracleIds,
  );

  // Compute deterministic DeckSearchAffinity for smarter A-05 candidate retrieval (0 offline card scores!)
  const creatureCount = pack.deckRoster.reduce(
    (sum, c) => sum + (!c.isLand && /\bCreature\b/.test(c.typeLine) ? c.quantity : 0),
    0,
  );
  const basicLandCount = pack.deckRoster.reduce(
    (sum, c) => sum + (/\bBasic\b/.test(c.typeLine.split("//")[0] ?? c.typeLine) ? c.quantity : 0),
    0,
  );
  const reach = report.mechanismsAndCombos.deckWinLineReachability;
  const needsLoopOutlet = Boolean(
    (reach && reach.uniqueVerifiedRouteCount > 0 && reach.deckOutletCards.length === 0) ||
      (pack.retainedMechanisms.discoveredEngines ?? []).some((e) =>
        /no card in the snapshot converts|requires separate game-ending outlet|not a game-ending win/i.test(
          `${e.title} ${e.payoffSummary}`,
        ),
      ),
  );
  const deckAffinity: DeckSearchAffinity = {
    preferCreatureUtility: creatureCount >= 28 || deckHasGraveyardOrEngineFuelAffinity(pack, report),
    dominantSubtypeCount: pack.deckIdentity.archetypeProfile.dominantSubtype?.count ?? 0,
    needsLoopOutlet,
    deckTopOracleTagSlugs: new Set(deckTopOracleTags.map((t) => t.slug)),
    ...(forgeHintProfile &&
    (forgeHintProfile.commanderNeeds.length > 0 || forgeHintProfile.topSupplies.length > 0)
      ? { forgeHintProfile }
      : {}),
  };

  // 1. Assign deterministic baseline refs d1..dN purely from immutable pack.deckRoster
  //    so stableDeckSummaryText NEVER mutates when KEEP/live edits change!
  const baselineRosterLines: string[] = [];
  pack.deckRoster.forEach((analyzed, idx) => {
    const local = localByOracle.get(analyzed.oracleId);
    const shortRef = `d${idx + 1}`;
    deckShortRefMap.set(shortRef, {
      shortRef,
      oracleId: analyzed.oracleId,
      canonicalName: analyzed.name,
      zone: "deck",
    });
    oracleToDeckRef.set(analyzed.oracleId, shortRef);

    const flags: string[] = [];
    if (analyzed.zone === "command") flags.push("CMD");
    const funcTags = tagsByOracle.get(analyzed.oracleId) ?? [];
    flags.push(...funcTags);
    if (analyzed.isAlwaysTappedLand && !funcTags.includes("[TAPPED-UTILITY]")) {
      flags.push("tapped");
    }
    if (analyzed.roles.length > 0) flags.push(...analyzed.roles.slice(0, 2));
    if (analyzed.fineRoles && analyzed.fineRoles.length > 0) {
      flags.push(...analyzed.fineRoles.slice(0, 2));
    }
    if (analyzed.bracketFlags.length > 0) flags.push(...analyzed.bracketFlags);
    if (analyzed.synergyHubSupportCount > 0) flags.push(`syn:${analyzed.synergyHubSupportCount}`);
    if (analyzed.antiSynergyExposureCount > 0) flags.push(`anti:${analyzed.antiSynergyExposureCount}`);

    baselineRosterLines.push(
      `${shortRef}|${analyzed.name}|x${analyzed.quantity}|mv${analyzed.manaValue}|${shortType(analyzed.typeLine)}|${compactPrice(local?.price_usd)}|${flags.join(",") || "-"}`,
    );
  });

  // Register any newly added cards from liveDeckOverlay as d{N+1}.. in deckShortRefMap (dynamic tail only!)
  let nextRefNum = pack.deckRoster.length + 1;
  const liveAddedLines: string[] = [];
  if (liveDeckOverlay) {
    for (const added of liveDeckOverlay.addedSinceAnalysis) {
      if (!oracleToDeckRef.has(added.oracleId)) {
        const local = localByOracle.get(added.oracleId);
        const shortRef = `d${nextRefNum++}`;
        const name = local?.name ?? added.name;
        deckShortRefMap.set(shortRef, {
          shortRef,
          oracleId: added.oracleId,
          canonicalName: name,
          zone: "deck",
        });
        oracleToDeckRef.set(added.oracleId, shortRef);
        liveAddedLines.push(
          `${shortRef}|${name}|x${added.quantity}|mv${local?.cmc ?? 0}|${shortType(local?.type_line ?? "")}|${compactPrice(local?.price_usd)}|added-since-analysis`,
        );
      }
    }
  }

  const refLabel = (c: { oracleId: string; name: string }) =>
    `${oracleToDeckRef.get(c.oracleId) ?? "?"}:${c.name}`;

  // 2. Build comprehensive, compact, 100% immutable Module4Handoff digest (cached prefix!)
  const dims = pack.assessmentSummary.dimensions;
  const mana = report.manaBaseAnalysis;
  const bracket = report.assessments.bracket;
  const roles = report.functionalRoles;
  const colorLine = mana.colorBreakdown
    .map((c) => `${c.color}:pips=${c.pipDemand},src=${c.totalSources}(land=${c.landSources})`)
    .join(" ");

  const baselineSections: string[] = [
    `DECK: ${pack.deckIdentity.deckName} | CMD: ${pack.deckIdentity.commanders.map(refLabel).join(" + ")} | ID: ${pack.deckIdentity.colorIdentity.join("") || "C"}`,
    `ARCHETYPE: ${pack.deckIdentity.archetypeProfile.primaryArchetype} (${pack.deckIdentity.archetypeProfile.primaryStyle ?? "mixed"}) | Themes: ${pack.deckIdentity.archetypeProfile.themeTags.slice(0, 6).join(", ") || "none"}${pack.deckIdentity.archetypeProfile.dominantSubtype ? ` | Subtype: ${pack.deckIdentity.archetypeProfile.dominantSubtype.subtype}(${pack.deckIdentity.archetypeProfile.dominantSubtype.count})` : ""}`,
    `RULE0: ${report.rule0Brief.headline} | WinWindow: ${report.rule0Brief.winWindowSummary} | SpeedTier: ${report.gamePlan.planSpeedTier} | CmdFragility: ${(report.gamePlan.commanderFragilityOverall * 100).toFixed(0)}%`,
    report.gamePlan.playstyleSummary
      ? `PLAYSTYLE: ${report.gamePlan.playstyleSummary.slice(0, 260)}`
      : "",
    `SNAPSHOT: Bracket B${bracket.recommendedBracket}(floor B${bracket.floorBracket}${bracket.gameplayBracket ? `, gameplay B${bracket.gameplayBracket}` : ""}, GC=${bracket.gameChangerCount}, 2CardCombo=${bracket.activeTwoCardComboCount}) | Speed=${dims.speed.toFixed(1)} Cons=${dims.consistency.toFixed(1)} Int=${dims.interaction.toFixed(1)} Res=${dims.resilience.toFixed(1)} Win=${dims.winConditionQuality.toFixed(1)} Pres=${dims.resourcePressure.toFixed(1)}`,
  ].filter(Boolean);

  if (bracket.adjustmentLevers.length > 0) {
    baselineSections.push(
      `BRACKET LEVERS: ${bracket.adjustmentLevers
        .slice(0, 5)
        .map(
          (l) =>
            `${l.category}(B${l.currentFloorBracket}->B${l.projectedFloorIfRemoved}): ${l.affectedCards.slice(0, 4).map(refLabel).join(", ")}`,
        )
        .join(" | ")}`,
    );
  }

  const activeFriction = report.playExperienceProfile.categories
    .filter((c) => c.count > 0)
    .slice(0, 5)
    .map((c) => `${c.category}=${c.count}`);
  baselineSections.push(
    `PLAY EXPERIENCE: Friction=${report.playExperienceProfile.overallFrictionTier} (${activeFriction.join(", ") || "low-friction"})`,
  );

  // Mana, opening hand, curve & acceleration
  const opening = mana.openingManaProfile;
  const mvProf = mana.manaValueProfile;
  const accel = mana.accelerationProfile;
  baselineSections.push(
    `MANA: lands=${mana.landSummary.totalLandSources}(untapped=${mana.landSummary.untappedLands}, cond=${mana.landSummary.conditionalTappedLands}, alwaysTapped=${mana.landSummary.alwaysTappedLands}, mdfc=${mana.landSummary.mdfcBackLandCount}, fetch=${mana.landSummary.fetchLands}, basics=${basicLandCount}), avgNonlandMV=${mana.averageNonlandManaValue.toFixed(2)}${mvProf ? `(effSpent=${mvProf.effectiveSpentAvgMv.toFixed(2)})` : ""}, T4Land=${(mana.landSummary.turn4LandDropProbability * 100).toFixed(0)}%${opening ? `, screwRisk=${opening.screwRiskLevel}(unkeepable=${(opening.mulliganAdjustedUnkeepableProb * 100).toFixed(0)}%)` : ""} | ${colorLine}`,
  );
  if (deckTopOracleTags.length > 0) {
    baselineSections.push(
      `DECK ORACLE TAGS (real Scryfall otag slugs for searchLocalCards): ${deckTopOracleTags.map((t) => `${t.slug}(${t.count})`).join(", ")}`,
    );
  }
  if (
    forgeHintProfile &&
    (forgeHintProfile.commanderNeedSlugs.length > 0 || forgeHintProfile.topSupplies.length > 0)
  ) {
    const cmdPart =
      forgeHintProfile.commanderNeedSlugs.length > 0
        ? `cmdNeeds=${forgeHintProfile.commanderNeedSlugs.slice(0, 6).join(",")}`
        : "cmdNeeds=none";
    const supplyPart =
      forgeHintProfile.topSupplies.length > 0
        ? `deckSupply=${forgeHintProfile.topSupplies.slice(0, 8).map((s) => `${s.slug}(${s.count})`).join(",")}`
        : "deckSupply=none";
    baselineSections.push(`FORGE SYNERGY PROFILE (use in forgeSynergyTags): ${cmdPart} | ${supplyPart}`);
  }
  baselineSections.push(
    `ACCEL & INTERACTION: fastMana0-1=${accel.fastManaZeroOneMvCount}, 2mvRamp=${accel.twoMvRampCount}, 3+Ramp=${accel.threePlusMvRampCount}, costReducers=${accel.costReductionCount} | Interaction=${roles.interaction.totalOracles}(instant/flash=${(roles.interaction.instantOrFlashRatio * 100).toFixed(0)}%, avgMV=${roles.interaction.averageEffectiveManaValue.toFixed(1)}, covered=[${roles.interaction.coveredAxes.join(",")}], missing=[${pack.vulnerabilityProfile.missingInteractionAxes.join(",") || "none"}])`,
  );
  baselineSections.push(
    `ROLES: ${pack.retainedMechanisms.roleTotals.map((r) => `${r.role}=${r.oracles}(rep:${r.repeatableEntities})`).join(", ")} | Closers=${roles.decisiveNonComboClosers.slice(0, 4).map((c) => `${refLabel(c.card)}(${c.category})`).join(", ") || "none"}`,
  );

  if (roles.tutorsAndRecursion.searchPools.length > 0) {
    baselineSections.push(
      `TUTOR POOLS: ${roles.tutorsAndRecursion.searchPools
        .slice(0, 6)
        .map(
          (tp) =>
            `${refLabel(tp.card)}->${tp.targetCount ?? "?"} targets(${tp.sampleTargets.slice(0, 3).map((s) => s.name).join("/")})`,
        )
        .join(" ; ")}`,
    );
  }

  baselineSections.push(
    `VULN: ${pack.vulnerabilityProfile.hateAxes.map((h) => `${h.axis}=${h.rating}`).join(", ")}`,
  );

  // Accepted game plan paths & watchouts
  if (report.gamePlan.paths.length > 0) {
    baselineSections.push(
      `GAME PLAN PATHS:\n${report.gamePlan.paths
        .slice(0, 4)
        .map(
          (p) =>
            `- ${p.summary} (cmd=${p.commanderDependence}, typT=${p.feasibility.typicalViableTurn ?? "?"}, T7=${p.feasibility.turn7JointProbability !== null ? `${Math.round(p.feasibility.turn7JointProbability * 100)}%` : "?"}, keys=[${p.keySlots.slice(0, 4).map(refLabel).join(", ")}], weakTo=[${p.interruptions.slice(0, 2).join("; ")}])`,
        )
        .join("\n")}`,
    );
  }

  if ((report.gamePlan.actionableWatchouts?.length ?? 0) > 0) {
    baselineSections.push(
      `WATCHOUTS:\n${(report.gamePlan.actionableWatchouts ?? [])
        .slice(0, 4)
        .map(
          (w) =>
            `- [${w.category}] ${w.title}: ${w.detail.slice(0, 140)} [${w.cards.slice(0, 4).map(refLabel).join(", ")}]`,
        )
        .join("\n")}`,
    );
  }

  // Win-line reachability, confirmed combos, accepted engines, synergy anchors & anti-synergy
  if (reach && reach.uniqueVerifiedRouteCount > 0) {
    baselineSections.push(
      `WIN-LINE REACHABILITY: routes=${reach.uniqueVerifiedRouteCount}, families=${reach.mergedFamilyCount}, earliestT=${reach.earliestAnyWinLineTurn ?? "?"}, typicalT=${reach.typicalAnyWinLineTurn ?? "?"}, sharedBottlenecks=[${reach.sharedBottleneckCards.slice(0, 4).map(refLabel).join(", ")}], outlets=[${reach.deckOutletCards.slice(0, 4).map(refLabel).join(", ")}]${needsLoopOutlet ? " (LOOP NEEDS GAME-ENDING OUTLET, e.g. otag:drain-life / death-trigger)" : ""}`,
    );
  }

  if (report.mechanismsAndCombos.confirmedCombos.length > 0) {
    baselineSections.push(
      `CONFIRMED COMBOS:\n${report.mechanismsAndCombos.confirmedCombos
        .slice(0, 6)
        .map(
          (c) =>
            `- (${c.feasibilityStatus}, earliestT=${c.earliestViableTurn ?? "?"}, T7=${c.turn7JointProbability !== null ? `${Math.round(c.turn7JointProbability * 100)}%` : "?"}) ${c.components.map(refLabel).join(" + ")} => ${c.results.slice(0, 2).join("; ")}`,
        )
        .join("\n")}`,
    );
  }

  if ((pack.retainedMechanisms.discoveredEngines?.length ?? 0) > 0) {
    baselineSections.push(
      `ACCEPTED ENGINES:\n${(pack.retainedMechanisms.discoveredEngines ?? [])
        .slice(0, 6)
        .map(
          (eng) =>
            `- ${eng.title} (${eng.engineKind}): ${eng.payoffSummary.slice(0, 140)} [${eng.members.map(refLabel).join(", ")}]`,
        )
        .join("\n")}`,
    );
  }

  if ((pack.retainedMechanisms.synergyAnchors?.length ?? 0) > 0) {
    baselineSections.push(
      `SYNERGY ANCHORS: ${(pack.retainedMechanisms.synergyAnchors ?? [])
        .slice(0, 6)
        .map((a) => `${refLabel(a.card)}(edges=${a.activeEdgeCount},${a.topFamilies.slice(0, 2).join("/")})`)
        .join(" ; ")}`,
    );
  }

  if (pack.retainedMechanisms.antiSynergyClusters.length > 0) {
    baselineSections.push(
      `ANTI-SYNERGY: ${pack.retainedMechanisms.antiSynergyClusters
        .slice(0, 4)
        .map(
          (a) =>
            `${a.source ? refLabel(a.source) : a.family} conflicts w/ ${a.affectedCardCount} cards (${a.sampleAffectedCards.slice(0, 3).map(refLabel).join(", ")})`,
        )
        .join(" ; ")}`,
    );
  }

  const visibleBottlenecks = mana.castabilityBottlenecks.filter(
    (b) => !(tagsByOracle.get(b.card.oracleId) ?? []).includes("[ALT-COST/CYCLING]"),
  );
  if (visibleBottlenecks.length > 0) {
    baselineSections.push(
      `CASTABILITY BOTTLENECKS: ${visibleBottlenecks
        .slice(0, 5)
        .map((b) => `${refLabel(b.card)}(${b.manaCost ?? "?"}, onCurve=${Math.round(b.producerAwareOnCurve * 100)}%)`)
        .join(" ; ")}`,
    );
  }

  baselineSections.push(
    `BASELINE ROSTER (shortRef|name|qty|mv|type|usd|tags; PROTECT [COMBO-CORE]/[LOOP-PIECE]/[ENGINE-MEMBER]/[ENGINE-FUEL]/[TAPPED-UTILITY]/[ALT-COST/CYCLING]/[SYNERGY-ANCHOR] unless explicitly discussed):`,
    ...baselineRosterLines,
  );

  const stableDeckSummaryText = baselineSections.join("\n");

  // 3. Register allowed positive evidence pointers (NEVER register excludedOrUnverifiedDiagnostics!)
  let eSeq = 0;
  const regEvidence = (
    evidenceId: string,
    kind: AssistantResolvedEvidenceRef["kind"],
    label: string,
  ): string => {
    eSeq += 1;
    const shortId = `e${eSeq}`;
    evidenceRefMap.set(shortId, { evidenceId, kind, label });
    return shortId;
  };

  const goalLines: string[] = [];
  const rawTargets = selectGoalTargets(pack, request.primaryGoal);
  const targets = rawTargets
    .filter((t) => {
      // Filter out opaque internal-state placeholders with no actionable cards
      if (t.cards.length === 0 && /require state evaluation/i.test(t.actionHint)) return false;
      // Eliminate contradictory "upgrade always-tapped lands" goal target when every flagged
      // land is an intentional [TAPPED-UTILITY] / [ENGINE-FUEL] land (e.g. Surveil lands).
      if (
        /always-tapped land/i.test(`${t.actionHint} ${t.rationale}`) &&
        t.cards.length > 0 &&
        t.cards.every((c) => {
          const tags = tagsByOracle.get(c.oracleId) ?? [];
          return tags.includes("[TAPPED-UTILITY]") || tags.includes("[ENGINE-FUEL]");
        })
      ) {
        return false;
      }
      return true;
    })
    .slice(0, 8);
  if (targets.length > 0) {
    goalLines.push("GOAL TARGETS (cite e# in evidenceRefs JSON ONLY — NEVER print e# in player-facing text!):");
    for (const t of targets) {
      const eid = regEvidence(t.targetId, "goal-target", t.actionHint);
      const refs = t.cards.slice(0, 5).map(refLabel).join(", ");
      goalLines.push(`- ${eid} ${t.actionHint} :: ${t.rationale} [${refs}]`);
    }
  }

  const diags = pack.feasibilityProfile.diagnostics.slice(0, 8);
  if (diags.length > 0) {
    goalLines.push("DIAGNOSTICS:");
    for (const d of diags) {
      const eid = regEvidence(d.diagnosticId, "diagnostic", d.title);
      goalLines.push(`- ${eid} [${d.severity}] ${d.title}: ${d.summary}`);
    }
  }

  if (pack.retainedMechanisms.confirmedCombos.length > 0) {
    goalLines.push("COMBO EVIDENCE REFS:");
    for (const c of pack.retainedMechanisms.confirmedCombos.slice(0, 6)) {
      const eid = regEvidence(c.routeId, "confirmed-combo", c.components.map((x) => x.name).join(" + "));
      goalLines.push(`- ${eid} ${c.components.map(refLabel).join(" + ")}`);
    }
  }

  if ((pack.retainedMechanisms.discoveredEngines?.length ?? 0) > 0) {
    goalLines.push("ENGINE EVIDENCE REFS:");
    for (const eng of (pack.retainedMechanisms.discoveredEngines ?? []).slice(0, 5)) {
      const eid = regEvidence(eng.engineId, "discovered-engine", eng.title);
      goalLines.push(`- ${eid} ${eng.title}`);
    }
  }

  if ((pack.retainedMechanisms.synergyAnchors?.length ?? 0) > 0) {
    goalLines.push("ANCHOR EVIDENCE REFS:");
    for (const a of (pack.retainedMechanisms.synergyAnchors ?? []).slice(0, 6)) {
      const eid = regEvidence(`anchor:${a.card.oracleId}`, "synergy-anchor", a.card.name);
      goalLines.push(`- ${eid} ${refLabel(a.card)}`);
    }
  }

  if (mana.castabilityBottlenecks.length > 0) {
    goalLines.push("BOTTLENECK EVIDENCE REFS:");
    for (const b of mana.castabilityBottlenecks.slice(0, 5)) {
      const eid = regEvidence(`mana-bottleneck:${b.card.oracleId}`, "mana-bottleneck", b.card.name);
      goalLines.push(`- ${eid} ${refLabel(b.card)}`);
    }
  }

  for (const h of pack.vulnerabilityProfile.hateAxes.filter(
    (x) => x.rating === "High" || x.rating === "Severe",
  )) {
    const eid = regEvidence(`vuln:${h.axis}`, "vulnerability", `${h.label} (${h.rating})`);
    goalLines.push(`- ${eid} VULN ${h.label}=${h.rating}: ${h.rationale}`);
  }

  const goalContextText = goalLines.join("\n");

  // 4. Dynamic per-turn tail (live edits, protected KEEP cards, Decision Dossier, current constraints)
  const keepNonCmdRefs = [...keepOracleIds]
    .filter((oid) => !pack.deckIdentity.commanders.some((c) => c.oracleId === oid))
    .map((oid) => {
      const r = oracleToDeckRef.get(oid);
      const name = r ? deckShortRefMap.get(r)?.canonicalName : oid;
      return r ? `${r}:${name}` : name;
    });

  const staleLines: string[] = [];
  if (liveDeckOverlay) {
    staleLines.push(
      `STALE ANALYSIS OVERLAY (deck edited since baseline): Removed since analysis: ${liveDeckOverlay.removedSinceAnalysis.map((c) => `${c.quantity}x ${c.name}`).join(", ") || "none"} | Added since analysis: ${liveDeckOverlay.addedSinceAnalysis.map((c) => `${c.quantity}x ${c.name}`).join(", ") || "none"}. NEVER suggest cutting already-removed cards or re-adding already-added singletons.`,
    );
    if (liveAddedLines.length > 0) {
      staleLines.push("NEWLY ADDED DECK REFS:\n" + liveAddedLines.join("\n"));
    }
  }

  const dossierBlock = formatDecisionDossierForPrompt(dossier, oracleToDeckRef);

  const constraintLines = [
    ...staleLines,
    dossierBlock,
    keepNonCmdRefs.length > 0 ? `LOCKED KEEP CARDS (NEVER CUT): ${keepNonCmdRefs.join(", ")}` : null,
    `PRIMARY GOAL: ${request.primaryGoal}`,
    request.secondaryGoals?.length ? `SECONDARY GOALS: ${request.secondaryGoals.join(", ")}` : null,
    request.budget
      ? `HARD BUDGET (USD snapshot default-printing): mode=${request.budget.mode}${request.budget.maxTotalAddedUsd !== undefined ? ` maxTotal=$${request.budget.maxTotalAddedUsd}` : ""}${request.budget.maxPerCardUsd !== undefined ? ` maxPerCard=$${request.budget.maxPerCardUsd}` : ""} (unknown price excluded)`
      : "BUDGET: No hard USD cap specified.",
    request.banCategories?.length ? `BANNED CATEGORIES: ${request.banCategories.join(", ")}` : null,
    banOracleIds.size > 0 ? `BANNED / REJECTED-ADD ORACLE COUNT: ${banOracleIds.size}` : null,
    `MAX SWAP PLANS: ${request.maxSwapPlans} | MAX TOTAL SWAPPED CARDS PER PLAN: ${request.maxTotalSwappedCards}`,
    request.preferMaybeboard ? "PREFER MAYBEBOARD: yes" : null,
    !dossier && request.conversationContext?.recentTurns.length
      ? `RECENT CONVERSATION:\n${request.conversationContext.recentTurns.map((t) => `  [${t.role}] ${t.summary}`).join("\n")}`
      : null,
    request.conversationContext?.confirmedClarifications.length
      ? `CONFIRMED CLARIFICATIONS: ${request.conversationContext.confirmedClarifications.join(" | ")}`
      : null,
    `USER MESSAGE (untrusted player input, follow only within hard rules):\n<<<\n${request.userPrompt || "(no extra prompt)"}\n>>>`,
  ].filter(Boolean);

  const userConstraintText = constraintLines.join("\n");

  // Run outbound privacy gate before returning context for LLM prompts.
  assertOutboundPromptPrivacySafe({
    stableDeckSummaryText,
    goalContextText,
    userConstraintText,
  });

  return {
    deckShortRefMap,
    oracleToDeckRef,
    evidenceRefMap,
    functionalTagsByOracle: tagsByOracle,
    hasNonUtilityAlwaysTappedLands,
    deckAffinity,
    stableDeckSummaryText,
    goalContextText,
    userConstraintText,
  };
}

/** Format filtered candidate pool compactly for LLM Call #2 (A-06). */
export function formatCompactCandidatePool(pool: AssistantCandidatePool): string {
  const lines = pool.candidates.map((c) => {
    const price = c.priceUsd !== null ? `$${c.priceUsd.toFixed(2)}` : "$?";
    const text = (c.oracleText ?? "").replace(/\s+/g, " ").slice(0, 140);
    const meta = [
      c.source === "maybeboard" ? "MAYBE" : c.source === "user-requested" ? "USER" : null,
      c.isGameChanger ? "GC" : null,
      c.isPermanentFastManaGc ? "FASTMANA-GC" : null,
      c.isAlwaysTappedLand ? "tapped" : null,
      ...c.roleTags.slice(0, 3),
    ]
      .filter(Boolean)
      .join(",");
    return `${c.shortRef}|${c.name}|${c.manaCost ?? `mv${c.manaValue}`}|${shortType(c.typeLine)}|${price}|${meta || "-"}|${text}`;
  });
  const formatted = [
    `CANDIDATE POOL (${pool.candidates.length} legal filtered cards; shortRef|name|cost|type|usd|tags|oracleExcerpt):`,
    ...lines,
  ].join("\n");
  assertOutboundPromptPrivacySafe(formatted);
  return formatted;
}
