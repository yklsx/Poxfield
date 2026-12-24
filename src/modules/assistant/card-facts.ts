import type Database from "better-sqlite3";
import { resolveCardNames } from "@/lib/cards";
import type {
  AssistantAnalysisPack,
  PlayerAnalysisReportV2,
} from "@/modules/deck-analysis/04-report/contracts";
import type { DeckCardFunctionalTag } from "./context-builder";
import type {
  AdvisorTurnMetadata,
  AssistantBudgetConstraint,
  AssistantChatRequest,
  AssistantGoalTag,
  DeckDecisionDossier,
  DossierOpenQuestion,
} from "./contracts";
import type { ShortRefEntry } from "./rich-text";

export type MentionedCardFact = {
  shortRef: string | null;
  oracleId: string;
  name: string;
  inDeck: boolean;
  zone: "command" | "main" | "external";
  manaCost: string | null;
  manaValue: number;
  typeLine: string;
  oracleText: string | null;
  priceUsd: number | null;
  roles: string[];
  fineRoles: string[];
  functionalTags: DeckCardFunctionalTag[];
  comboSummaries: string[];
  engineSummaries: string[];
  synergyGroups: string[];
  planPaths: string[];
  tutorPoolSummary: string | null;
  castabilityNote: string | null;
  bracketLevers: string[];
  playExperienceCategories: string[];
  antiSynergyNote: string | null;
};

export type SuspectSlotBrief = {
  shortRef: string;
  oracleId: string;
  name: string;
  manaValue: number;
  typeLine: string;
  priceUsd: number | null;
  reasons: string[];
  score: number;
};

type CardDbRow = {
  oracle_id: string;
  name: string;
  mana_cost: string | null;
  cmc: number;
  type_line: string | null;
  oracle_text: string | null;
  price_usd: string | null;
};

function parsePrice(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}

/**
 * Deterministic <5ms card mention & fact extractor (C-02).
 * Matches English canonical names, localized aliases (e.g., Chinese/Japanese via card_aliases),
 * and `[[Card Name]]` mentions in the user's message, then extracts complete grounded facts
 * from Module4Handoff (AssistantAnalysisPack@1 + PlayerAnalysisReportV2@1) + local cards.sqlite.
 */
export function extractMentionedCardFacts(input: {
  userMessage: string;
  pack: AssistantAnalysisPack;
  report: PlayerAnalysisReportV2;
  db: Database.Database;
  deckShortRefMap: ReadonlyMap<string, ShortRefEntry>;
  oracleToDeckRef: ReadonlyMap<string, string>;
  functionalTagsByOracle: ReadonlyMap<string, DeckCardFunctionalTag[]>;
}): MentionedCardFact[] {
  const { userMessage, pack, report, db, deckShortRefMap, oracleToDeckRef, functionalTagsByOracle } =
    input;
  const msg = userMessage.trim();
  if (!msg) return [];
  const lowerMsg = msg.toLowerCase();

  const matchedOracleIds = new Set<string>();

  // 1. Explicit [[Name]] or [[Name|d#]] mentions
  for (const m of msg.matchAll(/\[\[([^[\]|]{1,160})(?:\|([dk]\d+))?\]\]/g)) {
    const ref = m[2]?.trim();
    const label = m[1]?.trim();
    if (ref && deckShortRefMap.has(ref)) {
      matchedOracleIds.add(deckShortRefMap.get(ref)!.oracleId);
    } else if (label) {
      const resolved = resolveCardNames([label], db);
      if (resolved[0]?.card) matchedOracleIds.add(resolved[0].card.oracle_id);
    }
  }

  // 2. Substring match against canonical English names of cards currently in the deck
  for (const entry of deckShortRefMap.values()) {
    const canonLower = entry.canonicalName.toLowerCase();
    if (canonLower.length >= 4 && lowerMsg.includes(canonLower)) {
      matchedOracleIds.add(entry.oracleId);
    }
    // Also match front face of split/DFC cards (e.g. "Bala Ged Recovery")
    const front = canonLower.split("//")[0]?.trim() ?? "";
    if (front.length >= 5 && front !== canonLower && lowerMsg.includes(front)) {
      matchedOracleIds.add(entry.oracleId);
    }
  }

  // 3. Localized alias match (e.g., Chinese/Japanese card names) for cards in this deck
  const deckOracles = [...oracleToDeckRef.keys()];
  if (deckOracles.length > 0 && /[^\x00-\x7f]/.test(msg)) {
    const placeholders = deckOracles.map(() => "?").join(",");
    try {
      const aliasRows = db
        .prepare(
          `SELECT oracle_id, normalized_alias FROM card_aliases
           WHERE oracle_id IN (${placeholders}) AND length(normalized_alias) >= 2`,
        )
        .all(...deckOracles) as Array<{ oracle_id: string; normalized_alias: string }>;
      for (const row of aliasRows) {
        if (row.normalized_alias.length >= 2 && lowerMsg.includes(row.normalized_alias)) {
          matchedOracleIds.add(row.oracle_id);
        }
      }
    } catch {
      // card_aliases may not exist in minimal synthetic test SQLite DBs; degrade gracefully.
    }
  }

  // 4. Quoted card names outside the deck (e.g. 「Rhystic Study」 / "Swords to Plowshares")
  for (const m of msg.matchAll(/[「『"']([^「」『』"']{2,60})[」』"']/g)) {
    const candidateName = m[1]?.trim();
    if (!candidateName) continue;
    const resolved = resolveCardNames([candidateName], db);
    if (resolved[0]?.card) matchedOracleIds.add(resolved[0].card.oracle_id);
  }

  const orderedIds = [...matchedOracleIds].slice(0, 6);
  if (orderedIds.length === 0) return [];

  const placeholders = orderedIds.map(() => "?").join(",");
  const rows = db
    .prepare(
      `SELECT oracle_id, name, mana_cost, cmc, type_line, oracle_text, price_usd
       FROM cards WHERE oracle_id IN (${placeholders})`,
    )
    .all(...orderedIds) as CardDbRow[];
  const dbByOracle = new Map(rows.map((r) => [r.oracle_id, r]));
  const rosterByOracle = new Map(pack.deckRoster.map((c) => [c.oracleId, c]));

  return orderedIds.map((oracleId) => {
    const roster = rosterByOracle.get(oracleId);
    const dbRow = dbByOracle.get(oracleId);
    const shortRef = oracleToDeckRef.get(oracleId) ?? null;
    const inDeck = Boolean(shortRef);
    const name = roster?.name ?? dbRow?.name ?? oracleId;

    const comboSummaries = report.mechanismsAndCombos.confirmedCombos
      .filter((c) => c.components.some((x) => x.oracleId === oracleId))
      .slice(0, 3)
      .map(
        (c) =>
          `${c.components.map((x) => x.name).join(" + ")} (${c.feasibilityStatus}, earliestT=${c.earliestViableTurn ?? "?"})`,
      );

    const engineSummaries = (pack.retainedMechanisms.discoveredEngines ?? [])
      .filter((e) => e.members.some((m) => m.oracleId === oracleId))
      .slice(0, 3)
      .map((e) => `${e.title} (${e.engineKind}): ${e.payoffSummary.slice(0, 120)}`);

    const synergyGroups = pack.retainedMechanisms.synergyGroups
      .filter(
        (g) =>
          g.activeSupportCount > 0 &&
          (g.target.oracleId === oracleId || g.memberCards.some((m) => m.oracleId === oracleId)),
      )
      .slice(0, 4)
      .map((g) =>
        g.target.oracleId === oracleId
          ? `target of ${g.family}/${g.event} (${g.activeSupportCount} supporters)`
          : `fuels ${g.target.name} (${g.family}/${g.event})`,
      );

    const planPaths = report.gamePlan.paths
      .filter(
        (p) =>
          p.keySlots.some((k) => k.oracleId === oracleId) ||
          p.evidenceCards.some((k) => k.oracleId === oracleId),
      )
      .slice(0, 3)
      .map((p) => `${p.summary} (typT=${p.feasibility.typicalViableTurn ?? "?"})`);

    const tutorPool = report.functionalRoles.tutorsAndRecursion.searchPools.find(
      (tp) => tp.card.oracleId === oracleId,
    );
    const tutorPoolSummary = tutorPool
      ? `Finds ${tutorPool.targetCount ?? "?"} targets (${tutorPool.sampleTargets
          .slice(0, 4)
          .map((s) => s.name)
          .join(", ")})`
      : null;

    const bottleneck = report.manaBaseAnalysis.castabilityBottlenecks.find(
      (b) => b.card.oracleId === oracleId,
    );
    const castabilityNote = bottleneck
      ? `Castability bottleneck: on-curve ${Math.round(bottleneck.producerAwareOnCurve * 100)}% by T${bottleneck.targetTurn}`
      : null;

    const bracketLevers = report.assessments.bracket.adjustmentLevers
      .filter((l) => l.affectedCards.some((c) => c.oracleId === oracleId))
      .map((l) => `${l.category} (B${l.currentFloorBracket}->B${l.projectedFloorIfRemoved})`);

    const playExperienceCategories = report.playExperienceProfile.categories
      .filter((cat) => cat.cards.some((c) => c.oracleId === oracleId))
      .map((cat) => cat.label);

    const antiCluster = pack.retainedMechanisms.antiSynergyClusters.find(
      (a) =>
        a.source?.oracleId === oracleId ||
        a.sampleAffectedCards.some((c) => c.oracleId === oracleId),
    );
    const antiSynergyNote = antiCluster
      ? antiCluster.source?.oracleId === oracleId
        ? `Anti-synergy source affecting ${antiCluster.affectedCardCount} cards (${antiCluster.family})`
        : `Affected by anti-synergy from ${antiCluster.source?.name ?? antiCluster.family}`
      : null;

    return {
      shortRef,
      oracleId,
      name,
      inDeck,
      zone: roster?.zone ?? (inDeck ? "main" : "external"),
      manaCost: roster?.manaCost ?? dbRow?.mana_cost ?? null,
      manaValue: roster?.manaValue ?? dbRow?.cmc ?? 0,
      typeLine: roster?.typeLine ?? dbRow?.type_line ?? "Card",
      oracleText: dbRow?.oracle_text ?? null,
      priceUsd: parsePrice(dbRow?.price_usd),
      roles: roster?.roles ?? [],
      fineRoles: roster?.fineRoles ?? [],
      functionalTags: functionalTagsByOracle.get(oracleId) ?? [],
      comboSummaries,
      engineSummaries,
      synergyGroups,
      planPaths,
      tutorPoolSummary,
      castabilityNote,
      bracketLevers,
      playExperienceCategories,
      antiSynergyNote,
    };
  });
}

export function formatMentionedCardFacts(facts: readonly MentionedCardFact[]): string | null {
  if (facts.length === 0) return null;
  const lines = ["DETERMINISTIC FACTS FOR USER-MENTIONED CARDS:"];
  for (const f of facts) {
    const idTag = f.shortRef ? `${f.shortRef}:${f.name}` : `${f.name} [NOT IN DECK]`;
    const parts: string[] = [
      `${idTag} | ${f.manaCost ?? `mv${f.manaValue}`} | ${f.typeLine} | ${f.priceUsd !== null ? `$${f.priceUsd.toFixed(2)}` : "$?"}`,
    ];
    if (f.functionalTags.length > 0) parts.push(`tags=${f.functionalTags.join(",")}`);
    if (f.roles.length > 0 || f.fineRoles.length > 0) {
      parts.push(`roles=${[...f.roles, ...f.fineRoles].slice(0, 4).join(",")}`);
    }
    if (f.comboSummaries.length > 0) parts.push(`combos=[${f.comboSummaries.join("; ")}]`);
    if (f.engineSummaries.length > 0) parts.push(`engines=[${f.engineSummaries.join("; ")}]`);
    if (f.synergyGroups.length > 0) parts.push(`synergy=[${f.synergyGroups.join("; ")}]`);
    if (f.planPaths.length > 0) parts.push(`plan=[${f.planPaths.join("; ")}]`);
    if (f.tutorPoolSummary) parts.push(`tutor=${f.tutorPoolSummary}`);
    if (f.castabilityNote) parts.push(f.castabilityNote);
    if (f.bracketLevers.length > 0) parts.push(`bracketLevers=[${f.bracketLevers.join(", ")}]`);
    if (f.playExperienceCategories.length > 0) {
      parts.push(`friction=[${f.playExperienceCategories.join(", ")}]`);
    }
    if (f.antiSynergyNote) parts.push(f.antiSynergyNote);
    if (f.oracleText) parts.push(`text="${f.oracleText.replace(/\s+/g, " ").slice(0, 180)}"`);
    lines.push(`- ${parts.join(" | ")}`);
  }
  return lines.join("\n");
}

/**
 * Deterministic Suspect Slot Scanner (C-02, <5ms).
 * Surfaces top 5 genuine candidate discussion/cut slots grounded in Module4Handoff evidence
 * while shielding commanders, protected cards, and functional engine/loop/utility cards so
 * the Advisor can proactively challenge questionable slots like an experienced Commander player.
 */
export function scanSuspectDeckSlots(input: {
  pack: AssistantAnalysisPack;
  report: PlayerAnalysisReportV2;
  db: Database.Database;
  oracleToDeckRef: ReadonlyMap<string, string>;
  functionalTagsByOracle: ReadonlyMap<string, DeckCardFunctionalTag[]>;
  protectedOracleIds: ReadonlySet<string>;
  liveMainboardOracleIds?: ReadonlySet<string>;
  primaryGoal: AssistantGoalTag;
  targetBracket?: number;
}): SuspectSlotBrief[] {
  const {
    pack,
    report,
    db,
    oracleToDeckRef,
    functionalTagsByOracle,
    protectedOracleIds,
    liveMainboardOracleIds,
    primaryGoal,
    targetBracket,
  } = input;

  const loweringPower =
    primaryGoal === "lower-bracket-or-power" || (targetBracket !== undefined && targetBracket <= 2);

  const structuralTargetOracles = new Map<string, string>();
  for (const t of [
    ...pack.goalActionCatalog.structuralSwapCandidates,
    ...(loweringPower ? pack.goalActionCatalog.lowerBracketOrPower : []),
    ...(pack.goalActionCatalog.semanticWatchouts ?? []),
  ]) {
    for (const c of t.cards) {
      if (!structuralTargetOracles.has(c.oracleId)) {
        structuralTargetOracles.set(c.oracleId, t.actionHint);
      }
    }
  }

  const bottleneckByOracle = new Map(
    report.manaBaseAnalysis.castabilityBottlenecks.map((b) => [b.card.oracleId, b]),
  );
  const leverByOracle = new Map<string, string>();
  for (const l of report.assessments.bracket.adjustmentLevers) {
    for (const c of l.affectedCards) {
      leverByOracle.set(c.oracleId, `${l.category} (B${l.currentFloorBracket}->B${l.projectedFloorIfRemoved})`);
    }
  }

  const mainCards = pack.deckRoster.filter((c) => {
    if (c.zone !== "main") return false;
    if (protectedOracleIds.has(c.oracleId)) return false;
    if (liveMainboardOracleIds && !liveMainboardOracleIds.has(c.oracleId)) return false;
    return true;
  });

  const oids = mainCards.map((c) => c.oracleId);
  const priceByOracle = new Map<string, number | null>();
  if (oids.length > 0) {
    const rows = db
      .prepare(`SELECT oracle_id, price_usd FROM cards WHERE oracle_id IN (${oids.map(() => "?").join(",")})`)
      .all(...oids) as Array<{ oracle_id: string; price_usd: string | null }>;
    for (const r of rows) priceByOracle.set(r.oracle_id, parsePrice(r.price_usd));
  }

  const scored: SuspectSlotBrief[] = [];
  for (const card of mainCards) {
    const shortRef = oracleToDeckRef.get(card.oracleId);
    if (!shortRef) continue;
    const tags = functionalTagsByOracle.get(card.oracleId) ?? [];

    const isProtectedFunctional =
      tags.includes("[COMBO-CORE]") ||
      tags.includes("[LOOP-PIECE]") ||
      tags.includes("[ENGINE-MEMBER]") ||
      tags.includes("[ENGINE-FUEL]") ||
      tags.includes("[TAPPED-UTILITY]") ||
      tags.includes("[ALT-COST/CYCLING]") ||
      tags.includes("[SYNERGY-ANCHOR]");

    // Never flag protected engine/loop/fuel/utility slots unless specifically pulling a Bracket lever
    // OR the card is an explicit anti-synergy friction source worth discussing with the player.
    if (
      isProtectedFunctional &&
      !(loweringPower && tags.includes("[BRACKET-LEVER]")) &&
      card.antiSynergyExposureCount === 0
    ) {
      continue;
    }

    let score = 0;
    const reasons: string[] = [];

    if (loweringPower && leverByOracle.has(card.oracleId)) {
      score += 50;
      reasons.push(`Bracket lever: ${leverByOracle.get(card.oracleId)}`);
    }
    if (card.antiSynergyExposureCount > 0) {
      score += 35;
      reasons.push(`Anti-synergy exposure (${card.antiSynergyExposureCount})`);
    }
    if (card.isAlwaysTappedLand && !tags.includes("[TAPPED-UTILITY]")) {
      score += 30;
      reasons.push("Vanilla always-tapped land without synergy utility");
    }
    const bottleneck = bottleneckByOracle.get(card.oracleId);
    if (bottleneck && bottleneck.producerAwareOnCurve < 0.72) {
      score += 24;
      reasons.push(
        `Low on-curve castability (${Math.round(bottleneck.producerAwareOnCurve * 100)}% by T${bottleneck.targetTurn})`,
      );
    }
    if (structuralTargetOracles.has(card.oracleId)) {
      score += 22;
      reasons.push(`Analysis watchout: ${structuralTargetOracles.get(card.oracleId)}`);
    }
    if (
      !card.isLand &&
      card.manaValue >= 5 &&
      card.roles.length === 0 &&
      card.synergyHubSupportCount === 0 &&
      card.planPathIds.length === 0
    ) {
      score += 20;
      reasons.push(`High MV (${card.manaValue}) with no tracked role/synergy/plan link`);
    } else if (
      !card.isLand &&
      card.manaValue >= 4 &&
      card.synergyHubSupportCount === 0 &&
      card.planPathIds.length === 0
    ) {
      score += 12;
      reasons.push(`MV ${card.manaValue} slot with low tracked synergy/plan linkage`);
    }

    if (score >= 12 && reasons.length > 0) {
      scored.push({
        shortRef,
        oracleId: card.oracleId,
        name: card.name,
        manaValue: card.manaValue,
        typeLine: card.typeLine,
        priceUsd: priceByOracle.get(card.oracleId) ?? null,
        reasons,
        score,
      });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score || b.manaValue - a.manaValue || a.name.localeCompare(b.name))
    .slice(0, 5);
}

export function formatSuspectSlotsForPrompt(slots: readonly SuspectSlotBrief[]): string | null {
  if (slots.length === 0) return null;
  const lines = [
    "SUSPECT SLOTS FOR PROACTIVE QUESTIONING (verified non-engine/non-fuel slots you may ask the player about):",
  ];
  for (const s of slots) {
    lines.push(
      `- ${s.shortRef}:${s.name} (mv${s.manaValue}, ${s.priceUsd !== null ? `$${s.priceUsd.toFixed(2)}` : "$?"}) :: ${s.reasons.join("; ")}`,
    );
  }
  return lines.join("\n");
}

/**
 * Deterministic inline constraint extractor (C-02, 0-LLM):
 * Extracts explicit USD budget caps and target Bracket numbers mentioned in natural language
 * so that even `proposal-direct` turns (which bypass C-03) activate the strict deterministic
 * USD budget validator and keep DeckDecisionDossier synchronized.
 */
export function extractInlineConstraintsFromMessage(userMessage: string): {
  budget?: AssistantBudgetConstraint;
  targetBracket?: number;
} {
  const msg = userMessage.trim();
  if (!msg) return {};

  // Detect per-card cap both before and after the amount:
  // e.g., "单卡不超过 $5", "per card under $10", "每张不超过 5 美元", "便宜（$10以内）的单卡", "cards under $10"
  const perCardBeforeMatch = msg.match(
    /(?:单卡|每张|单张|per[- ]?card|each card)[^\d$]{0,12}(?:\$\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:美元|美金|刀|usd|\$))/i,
  );
  const perCardAfterMatch = msg.match(
    /(?:\$\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:美元|美金|刀|usd))\s*(?:以内|以下|内|or less|max)?[^\n。！？!?]{0,14}(?:的单卡|单卡|每张|单张|per[- ]?card|each\b|a card)/i,
  );
  const cheapSingleCardSearchMatch =
    !/(?:总预算|总价|总共|total\s+budget|total\s+added)/i.test(msg)
      ? msg.match(
          /(?:搜几张|找几张|推荐几张|几张便宜)[^\n。！？!?]{0,12}(?:\$\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:美元|美金|刀|usd))\s*(?:以内|以下|内)/i,
        )
      : null;
  const perCardMatch = perCardBeforeMatch ?? perCardAfterMatch ?? cheapSingleCardSearchMatch;
  const perCardVal = perCardMatch ? Number(perCardMatch[1] ?? perCardMatch[2]) : undefined;

  // Detect total budget cap (e.g., "总预算控制在 15 美元以内", "预算 35 美元内", "budget $40", "under $25")
  let totalVal: number | undefined;
  const totalMatch = msg.match(
    /(?:总预算|预算|总价|total\s+budget|budget|under|within|不超过|控制在)[^\d$]{0,14}(?:\$\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:美元|美金|刀|usd|\$))/i,
  );
  if (totalMatch) {
    const candidate = Number(totalMatch[1] ?? totalMatch[2]);
    // Avoid double-capturing the per-card number when only per-card was mentioned
    if (Number.isFinite(candidate) && candidate > 0 && candidate !== perCardVal) {
      totalVal = candidate;
    }
  } else if (perCardVal === undefined) {
    // Fallback: standalone "$20" or "20 美元以内"
    const standalone = msg.match(
      /(?:\$\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:美元|美金|刀|usd))\s*(?:以内|以下|内|max|cap|budget)?/i,
    );
    if (standalone) {
      const candidate = Number(standalone[1] ?? standalone[2]);
      if (Number.isFinite(candidate) && candidate > 0 && candidate <= 10_000) {
        totalVal = candidate;
      }
    }
  }

  let budget: AssistantBudgetConstraint | undefined;
  const validTotal = totalVal !== undefined && Number.isFinite(totalVal) && totalVal > 0;
  const validPer = perCardVal !== undefined && Number.isFinite(perCardVal) && perCardVal > 0;
  if (validTotal && validPer) {
    budget = {
      currency: "USD",
      mode: "both",
      maxTotalAddedUsd: totalVal,
      maxPerCardUsd: perCardVal,
      strictUnknownPrice: true,
    };
  } else if (validTotal) {
    budget = {
      currency: "USD",
      mode: "total-added-usd",
      maxTotalAddedUsd: totalVal,
      strictUnknownPrice: true,
    };
  } else if (validPer) {
    budget = {
      currency: "USD",
      mode: "per-card-usd",
      maxPerCardUsd: perCardVal,
      strictUnknownPrice: true,
    };
  }

  // Detect explicit target Bracket (e.g., "Bracket 3", "B2", "降到 2 档", "Bracket 2-3")
  let targetBracket: number | undefined;
  const bracketMatch = msg.match(/(?:bracket\s*|(?<![a-z0-9])b)([1-5])(?:\s*[-~到]\s*([1-5]))?/i);
  if (bracketMatch) {
    // For ranges like "Bracket 2-3", take the lower/more conservative target when de-powering, else first
    targetBracket = Number(bracketMatch[1]);
  }

  return { budget, targetBracket };
}

/**
 * Pure 0-LLM deterministic pre-router (C-02):
 * Decides whether a turn should enter the Conversational Advisor Backbone (C-03)
 * or go directly into the Proposal Channel (A-04 -> A-07 / pool reuse), avoiding
 * unnecessary LLM routing overhead.
 */
export function decideDeterministicTurnRoute(input: {
  request: AssistantChatRequest;
  dossier: DeckDecisionDossier;
}): "conversational" | "proposal-direct" {
  const { request, dossier } = input;
  if (request.mode === "chat-only") return "conversational";
  if (request.mode === "force-proposal") return "proposal-direct";

  // Explicit named cut/add requests go straight to proposal channel
  if (
    (request.requestedCutNames && request.requestedCutNames.length > 0) ||
    (request.requestedAddNames && request.requestedAddNames.length > 0)
  ) {
    return "proposal-direct";
  }

  const msg = request.userMessage.trim();
  if (!msg) return "proposal-direct";

  // Detect explicit negation of proposal generation ("先聊聊不用出换牌包", "不要直接换牌") -> ALWAYS conversational
  if (/不要|不用|先别|先不|别出|暂不出|先聊|don't\s+(?:give|generate|make).*swaps?|no swaps? yet/i.test(msg)) {
    return "conversational";
  }

  // Detect explicit card-explanation or open-ended consultative questions -> ALWAYS conversational
  const isCardQuestion =
    /为什么带|为何带|这张.*(?:干嘛|有什么用|作用|能切|该不该)|why (?:am i|do i|run|is) .* in|explain .* card|怎么看.*这张/i.test(
      msg,
    );
  if (isCardQuestion) return "conversational";

  // Detect explicit request for concrete swaps/proposals
  const asksForConcreteSwaps =
    /(?:给我|出|生成|来几套|直接给|先出|按这个出|给\s*(?:我|出)?\s*(?:\d+[-~到]?\d*\s*套|几套|一些)?).*(?:换牌|替换|改牌)(?:方案|建议|包)?|(?:give me|generate|propose|build).*(?:swaps?|cuts? and adds?|swap plans?)/i.test(
      msg,
    );

  const hasConcreteConstraints =
    Boolean(dossier.targetBracket) ||
    Boolean(dossier.budget) ||
    Boolean(request.budget) ||
    dossier.preservedThemes.length > 0 ||
    dossier.rejectedCards.length > 0 ||
    /\$\d+|\d+\s*(?:美元|美金|刀|usd)|bracket\s*[1-5]|b[1-5]/i.test(msg);

  if (asksForConcreteSwaps && hasConcreteConstraints) {
    return "proposal-direct";
  }

  return "conversational";
}

/**
 * Create an empty/default DeckDecisionDossier@1 for a deck (pre-populated with commanders).
 */
export function createInitialDecisionDossier(
  deckId: string,
  commanders: ReadonlyArray<{ oracleId: string; name: string }>,
): DeckDecisionDossier {
  const now = new Date().toISOString();
  return {
    schemaVersion: "DeckDecisionDossier@1",
    deckId,
    primaryGoals: [],
    banCategories: [],
    preservedThemes: [],
    protectedCards: commanders.map((c) => ({
      oracleId: c.oracleId,
      name: c.name,
      reason: "commander",
      confirmedAt: now,
    })),
    rejectedCards: [],
    openQuestions: [],
    appliedVersionChain: [],
    rollingSummary: "",
    updatedAt: now,
  };
}

/**
 * Deterministically merge an advisor turn's `dossierPatch` into the DeckDecisionDossier@1,
 * resolving all card refs/names via deckShortRefMap or local SQLite (never trusting raw strings as oracleIds).
 */
export function applyDossierPatchDeterministically(input: {
  baseDossier: DeckDecisionDossier;
  patch: NonNullable<AdvisorTurnMetadata["dossierPatch"]>;
  refMap: ReadonlyMap<string, ShortRefEntry>;
  db: Database.Database;
}): DeckDecisionDossier {
  const { baseDossier, patch, refMap, db } = input;
  const now = new Date().toISOString();
  const next: DeckDecisionDossier = structuredClone(baseDossier);
  next.updatedAt = now;

  const resolveCard = (refOrName: string): { oracleId: string; name: string } | null => {
    const trimmed = refOrName.trim();
    if (!trimmed) return null;
    const byRef = refMap.get(trimmed);
    if (byRef) return { oracleId: byRef.oracleId, name: byRef.canonicalName };
    for (const entry of refMap.values()) {
      if (entry.canonicalName.toLowerCase() === trimmed.toLowerCase()) {
        return { oracleId: entry.oracleId, name: entry.canonicalName };
      }
    }
    try {
      const resolved = resolveCardNames([trimmed], db);
      if (resolved[0]?.card) {
        return { oracleId: resolved[0].card.oracle_id, name: resolved[0].card.name };
      }
    } catch {
      // Ignore resolution errors in best-effort chat patch
    }
    return null;
  };

  const autoResolveTopic = (topic: DossierOpenQuestion["topic"], summary: string) => {
    for (const q of next.openQuestions) {
      if (q.status === "open" && q.topic === topic) {
        q.status = "answered";
        q.answerSummary = summary.slice(0, 260);
        q.updatedAt = now;
      }
    }
  };

  if (patch.targetBracket) {
    next.targetBracket = {
      bracket: patch.targetBracket.bracket,
      ...(patch.targetBracket.note ? { note: patch.targetBracket.note } : {}),
      confirmedAt: now,
    };
    autoResolveTopic(
      "bracket",
      `Confirmed Bracket ${patch.targetBracket.bracket}${patch.targetBracket.note ? ` (${patch.targetBracket.note})` : ""}`,
    );
  }

  if (patch.primaryGoals && patch.primaryGoals.length > 0) {
    next.primaryGoals = [...new Set([...patch.primaryGoals, ...next.primaryGoals])].slice(0, 6);
  }

  if (patch.budget) {
    if (patch.budget.clear) {
      delete next.budget;
    } else {
      const total = patch.budget.maxTotalAddedUsd ?? next.budget?.maxTotalAddedUsd;
      const perCard = patch.budget.maxPerCardUsd ?? next.budget?.maxPerCardUsd;
      if (total !== undefined && perCard !== undefined) {
        next.budget = {
          currency: "USD",
          mode: "both",
          maxTotalAddedUsd: total,
          maxPerCardUsd: perCard,
          strictUnknownPrice: true,
        };
      } else if (total !== undefined) {
        next.budget = {
          currency: "USD",
          mode: "total-added-usd",
          maxTotalAddedUsd: total,
          strictUnknownPrice: true,
        };
      } else if (perCard !== undefined) {
        next.budget = {
          currency: "USD",
          mode: "per-card-usd",
          maxPerCardUsd: perCard,
          strictUnknownPrice: true,
        };
      }
      if (next.budget) {
        autoResolveTopic(
          "budget",
          `Confirmed USD cap${total !== undefined ? ` total<=$${total}` : ""}${perCard !== undefined ? ` perCard<=$${perCard}` : ""}`,
        );
      }
    }
  }

  if (patch.addBanCategories && patch.addBanCategories.length > 0) {
    next.banCategories = [...new Set([...next.banCategories, ...patch.addBanCategories])].slice(0, 5);
  }

  if (patch.addPreservedThemes && patch.addPreservedThemes.length > 0) {
    const existingLower = new Set(next.preservedThemes.map((t) => t.toLowerCase()));
    for (const theme of patch.addPreservedThemes) {
      if (!existingLower.has(theme.toLowerCase())) {
        next.preservedThemes.push(theme);
        existingLower.add(theme.toLowerCase());
      }
    }
    next.preservedThemes = next.preservedThemes.slice(-12);
    autoResolveTopic("theme", `Preserved themes: ${patch.addPreservedThemes.join(", ")}`);
  }

  if (patch.addProtectedCards && patch.addProtectedCards.length > 0) {
    for (const item of patch.addProtectedCards) {
      const card = resolveCard(item.refOrName);
      if (!card) continue;
      const idx = next.protectedCards.findIndex((c) => c.oracleId === card.oracleId);
      const entry = {
        oracleId: card.oracleId,
        name: card.name,
        reason: item.reason,
        ...(item.note ? { note: item.note } : {}),
        confirmedAt: now,
      };
      if (idx >= 0) {
        // Never downgrade a commander entry
        if (next.protectedCards[idx].reason !== "commander") {
          next.protectedCards[idx] = entry;
        }
      } else {
        next.protectedCards.push(entry);
      }
      // Auto-resolve any open suspect-card question about this card
      for (const q of next.openQuestions) {
        if (
          q.status === "open" &&
          q.topic === "suspect-card" &&
          (q.targetOracleId === card.oracleId ||
            q.question.toLowerCase().includes(card.name.toLowerCase()))
        ) {
          q.status = "answered";
          q.answerSummary = `Protected (${item.reason})`;
          q.updatedAt = now;
        }
      }
    }
    next.protectedCards = next.protectedCards.slice(0, 100);
  }

  if (patch.addRejectedCards && patch.addRejectedCards.length > 0) {
    for (const item of patch.addRejectedCards) {
      const card = resolveCard(item.refOrName);
      if (!card) continue;
      const idx = next.rejectedCards.findIndex(
        (r) => r.oracleId === card.oracleId && r.scope === item.scope,
      );
      const entry = {
        oracleId: card.oracleId,
        name: card.name,
        scope: item.scope,
        reasonCode: item.reasonCode,
        ...(item.reasonDetail ? { reasonDetail: item.reasonDetail } : {}),
        rejectedAt: now,
      };
      if (idx >= 0) next.rejectedCards[idx] = entry;
      else next.rejectedCards.push(entry);

      // When user rejects cutting a card because they like it or need it for meta,
      // automatically protect it in protectedCards so it is never repeatedly suggested as a cut.
      if (
        item.scope === "cut-rejected" &&
        (item.reasonCode === "user-likes-current" || item.reasonCode === "meta-need") &&
        !next.protectedCards.some((p) => p.oracleId === card.oracleId)
      ) {
        next.protectedCards.push({
          oracleId: card.oracleId,
          name: card.name,
          reason: item.reasonCode === "meta-need" ? "meta-tech" : "pet-card",
          ...(item.reasonDetail ? { note: item.reasonDetail } : {}),
          confirmedAt: now,
        });
      }
    }
    next.rejectedCards = next.rejectedCards.slice(-150);
  }

  if (patch.resolveOpenQuestionTopics && patch.resolveOpenQuestionTopics.length > 0) {
    for (const resolved of patch.resolveOpenQuestionTopics) {
      for (const q of next.openQuestions) {
        if (q.status === "open" && q.topic === resolved.topic) {
          q.status = "answered";
          q.answerSummary = resolved.answerSummary;
          q.updatedAt = now;
        }
      }
    }
  }

  if (patch.addOpenQuestions && patch.addOpenQuestions.length > 0) {
    for (const q of patch.addOpenQuestions) {
      const target = q.targetRefOrName ? resolveCard(q.targetRefOrName) : null;
      const duplicate = next.openQuestions.some(
        (existing) =>
          existing.status === "open" &&
          existing.topic === q.topic &&
          existing.targetOracleId === target?.oracleId,
      );
      if (duplicate) continue;
      const item: DossierOpenQuestion = {
        id: `oq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        topic: q.topic,
        question: q.question,
        ...(target ? { targetOracleId: target.oracleId } : {}),
        status: "open",
        createdAt: now,
        updatedAt: now,
      };
      next.openQuestions.push(item);
    }
    next.openQuestions = next.openQuestions.slice(-24);
  }

  return next;
}
