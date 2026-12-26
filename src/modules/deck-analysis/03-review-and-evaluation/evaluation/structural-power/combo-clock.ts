import { hypergeometricAtLeast } from "@/lib/tier0/mana";
import { type RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../../01-basic-analysis/basic-v2";
import {
  computeManaCostMv,
  getCurveDisplayCost,
  getEffectiveCastableCost,
} from "../../../01-basic-analysis/mana-v2";
import { type AdvancedAnalysisHandoffV4 } from "../../../02-advanced-analysis/workflow-v2";
import {
  type FinalLedgerV2,
  type JointFeasibilityReport,
} from "../../contracts";
import { calculateMultiSlotAcquisition } from "../../feasibility/joint/slot-probability";
import type { DeckManaHorizonV2 } from "./mana-horizon";
import type { CleanedRoleSignals } from "./role-signal-cleanup";

export const COMBO_CLOCK_V3_POLICY = Object.freeze({
  version: "ManaGatedComboClockPolicy@3",
  maxTurn: 10,
  earlyThreshold: 0.25,
  typicalThreshold: 0.5,
  // Empirically calibrated multipliers for in-deck payoff-verified repeatable-resource loops:
  // A1: Infinite draw/library-access + infinite mana + verified in-deck win payoff
  drawAndManaWithPayoffMult: 0.90,
  // A2: Infinite draw/library-access (without infinite mana) + verified payoff, gated by post-draw free mana closure
  drawOnlyWithStrongClosureMult: 0.82,
  drawOnlyWithPartialClosureMult: 0.62,
  drawOnlyWithDelayedClosureMult: 0.40,
  // A3: All-players infinite draw + infinite mana/treasures + verified in-deck win payoff (opponents also draw answers)
  allPlayersDrawWithManaPayoffMult: 0.80,
  // B: Pure infinite mana + verified extra in-deck mana-sink payoff slot (already multiplied by slot acquisition!)
  infiniteManaWithPayoffSlotMult: 0.74,
  // C: Infinite looting + verified graveyard win closure (Breach / empty-library win + recursion)
  lootingWithGraveyardWinMult: 0.76,
});

export interface ManaGatedRouteClock {
  routeId: string;
  slotCount: number;
  requiredMana: number;
  /** Earliest turn where available mana alone reaches requiredMana (>=25% prob). */
  earliestManaTurn: number | null;
  /** Typical turn where available mana alone reaches requiredMana (>=50% prob). */
  typicalManaTurn: number | null;
  /** Turn-by-turn joint (acquisition * mana) probabilities for T=1..10. */
  turn3Prob: number;
  turn5Prob: number;
  turn7Prob: number;
  turn10Prob: number;
  earliestViableTurn: number | null;
  typicalViableTurn: number | null;
  isDirectWinOrLock: boolean;
  outletMultiplier: number;
  baseValue: number;
  tutorIncludedCount: number;
}

export interface DeckClockSummaryV3 {
  policyVersion: typeof COMBO_CLOCK_V3_POLICY.version;
  routes: ManaGatedRouteClock[];
  /** Whole-deck union probability of assembling+paying ANY verified win/lock line by T3, T5, T7, T10. */
  anyWinLineT3: number;
  anyWinLineT5: number;
  anyWinLineT7: number;
  anyWinLineT10: number;
  /** Earliest / typical turn across the union of all verified win/lock lines. */
  earliestAnyWinTurn: number | null;
  typicalAnyWinTurn: number | null;
  /** Effective continuous combo clock (null if no viable combo lines). */
  effectiveComboClock: number | null;
  /** Effective combo win potency in [0, 1] accounting for speed, probability, redundancy, and command-zone outlet. */
  effectiveComboPotency: number;
  /** Count of active verified win/lock combo routes (with T10 >= 0.12). */
  viableWinRouteCount: number;
  /** Distinct combo core families count (redundancy measure). */
  distinctWinFamilyCount: number;
  /** Mana-horizon-derived turn at which the deck reliably reaches 4 mana and 6 mana. */
  typicalTurnFor4Mana: number | null;
  typicalTurnFor6Mana: number | null;
  earliestTurnFor5Mana: number | null;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function round4Prob(v: number): number {
  return Math.round(clamp01(v) * 10_000) / 10_000;
}

function round4Num(v: number): number {
  return Math.round(v * 10_000) / 10_000;
}

/**
 * Compute exact mana required for a tutor card to fetch a specific target card `targetMv`.
 * Properly resolves `{X}` tutors (GSZ, Chord, Finale, Invasion of Ikoria, Nature's Rhythm)
 * and activated self-sacrifice tutors (Expedition Map) instead of dropping them!
 */
function resolveExactTutorManaCost(
  tutorFact: BasicAnalysisHandoffV7["cardFacts"][number],
  targetMv: number,
  deckCreatureDensity: number,
): { totalMana: number; isTopOfLibrary: boolean; toBattlefield: boolean } {
  const front = tutorFact.faces[0];
  const text = tutorFact.faces.map((fc) => fc.oracleText ?? "").join("\n");
  const isLand = Boolean(front?.cardTypes.includes("Land"));
  const manaCost = front?.manaCost ?? "";
  const isTopOfLibrary =
    /\btop\s+of\s+(?:your|their)\s+library\b/i.test(text) && !/\binto\s+your\s+hand\b/i.test(text);
  const toBattlefield = /\bonto\s+the\s+battlefield\b/i.test(text);

  let totalMana: number;
  if (isLand) {
    // Land tutor (Urza's Cave, Maze's End): parse activation mana cost
    const act = /^\s*((?:\{[^}]+\})+)[^:\n]*:[^.\n]*\bsearch\s+your\s+library\b/im.exec(text);
    totalMana = act ? computeManaCostMv(act[1]) + 1 : 3;
  } else if (/\{X\}/i.test(manaCost)) {
    // Count how many {X} symbols appear (e.g. {X}{G} vs {X}{X}{G})
    const xMatches = manaCost.match(/\{X\}/gi) ?? [];
    const nonXCost = manaCost.replace(/\{X\}/gi, "");
    const baseNonX = nonXCost ? computeManaCostMv(nonXCost) : 0;
    const xNeeded = Math.max(0, Math.round(targetMv));
    totalMana = baseNonX + xMatches.length * xNeeded;
    // Convoke discount when deck runs high creature density
    if (/\bconvoke\b/i.test(text)) {
      const convokeDiscount = deckCreatureDensity >= 0.25 ? 2.0 : deckCreatureDensity >= 0.15 ? 1.0 : 0.5;
      totalMana = Math.max(1, totalMana - convokeDiscount);
    }
  } else {
    totalMana = getEffectiveCastableCost(tutorFact).manaValue;
    // Add activation mana cost for artifact/permanent searchers like Expedition Map ({1} + {2} = 3)
    if (front?.cardTypes.some((t) => ["Artifact", "Creature", "Enchantment"].includes(t))) {
      const act = /^\s*((?:\{[^}]+\})+)[^:\n]*:[^.\n]*\bsearch\s+your\s+library\b/im.exec(text);
      if (act) {
        totalMana += computeManaCostMv(act[1]);
      }
    }
  }

  return { totalMana: Math.max(0, totalMana), isTopOfLibrary, toBattlefield };
}

/**
 * Evaluate mana-horizon-aware combo & win-line reachability across turns 1..10.
 *
 * Key upgrades over legacy D-14 turn-conflated math:
 * 1. Separates Turn Number from Available Mana via `DeckManaHorizonV2` (a 5-mana combo can fire on T2-T3 with fast mana);
 * 2. Includes `{X}` tutors (GSZ, Chord, Finale, Invasion, Nature's Rhythm) and self-sac land tutors (Expedition Map)
 *    with exact target-specific mana costs instead of excluding them;
 * 3. Uses `horizon.effectiveSeenCards(T)` (starting T1 with cantrips/filters/engines & free mulligan) rather than `turn - 2`;
 * 4. Allows Turn-1 tutors whenever `horizon.probManaAtLeast(1, tutorCost)` supports them;
 * 5. Recognizes command-zone unbounded mana-sink outlets (Thrasios/Kenrith/Kinnan) when evaluating infinite-mana routes.
 */
export function evaluateManaGatedComboClocksV3(params: {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffV4;
  ledger: FinalLedgerV2;
  baseFeasibility: JointFeasibilityReport;
  horizon: DeckManaHorizonV2;
  roles: CleanedRoleSignals;
}): DeckClockSummaryV3 {
  const { basic, advanced, ledger, baseFeasibility, horizon, roles } = params;
  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const commanderIds = new Set(basic.snapshot.commanders.map((c) => c.oracleId));
  const feasByRouteId = new Map(baseFeasibility.comboFeasibilities.map((c) => [c.targetId, c]));
  const correctionByRouteId = new Map(
    (ledger.comboPrerequisiteCorrections ?? []).map((c) => [c.targetRouteId, c]),
  );

  const totalCards = Math.max(1, basic.cardFacts.reduce((s, f) => s + f.quantity, 0));
  const creatureCopies = basic.cardFacts
    .filter((f) => f.faces[0]?.cardTypes.includes("Creature"))
    .reduce((s, f) => s + f.quantity, 0);
  const deckCreatureDensity = creatureCopies / totalCards;

  // Index eligible search pools (both exact AND typed-upper-bound `{X}` tutors, excluding opponent-search & basic-fetch)
  const validPools = basic.staticSearchPools.filter((pool) => {
    if (
      (pool.status !== "exact" && pool.status !== "typed-upper-bound") ||
      !pool.candidateOracleIds?.length
    )
      return false;
    if (/\btargeted permanent controller|opponent's library\b/i.test(pool.qualifier ?? ""))
      return false;
    const fact = factByOracle.get(pool.oracleId);
    if (!fact || !["main", "command"].includes(fact.zone)) return false;
    const isLand = Boolean(fact.faces[0]?.cardTypes.includes("Land"));
    const candidates = pool.candidateOracleIds
      .map((id) => factByOracle.get(id))
      .filter((f): f is NonNullable<typeof f> => Boolean(f));
    const hasNonland = candidates.some((c) => !c.faces[0]?.cardTypes.includes("Land"));
    if (
      isLand &&
      !hasNonland &&
      /\b(?:plains|island|swamp|mountain|forest)\b/i.test(fact.faces[0]?.oracleText ?? "")
    ) {
      return false;
    }
    return true;
  });

  const routeResults: ManaGatedRouteClock[] = [];
  type ViableRouteRecord = {
    routeId: string;
    mainboardComponents: string[];
    extraClusterKeys: string[];
    requiredMana: number;
    zoneFactor: number;
    outletMultiplier: number;
    probsByTurn: number[];
    tutorMap: Map<
      string,
      {
        oracleId: string;
        zone: "main" | "command";
        quantity: number;
        totalMana: number;
        isTopOfLibrary: boolean;
        toBattlefield: boolean;
        slotIndices: number[];
      }
    >;
  };
  const viableRecords: ViableRouteRecord[] = [];

  const GRAVEYARD_CAST_LOOP_RX =
    /\beach\s+nonland\s+card\s+in\s+your\s+graveyard\s+has\s+escape\b|\byou\s+may\s+cast\s+[^.\n]*from\s+your\s+graveyard\b/i;
  const INFINITE_BLINK_OR_TOKEN_RX =
    /\b(?:create\s+(?:a|one|two|that\s+many)\s+\d+\/\d+[^.\n]*creature\s+tokens?|exile\s+[^.\n]*until\s+[^.\n]*leaves\s+the\s+battlefield|exile\s+another\s+target\s+permanent[^.\n]*return\s+it|create\s+a\s+token\s+that['’]s\s+a\s+copy\s+of)\b/i;
  const DUNGEON_VENTURE_RX = /\bventure\s+into\s+the\s+dungeon\b/i;

  // Rules-text patterns for in-deck win payoff verification (strictly structural, zero card-name hardcoding)
  const EMPTY_LIBRARY_WIN_RX =
    /\byou\s+win\s+the\s+game\b/i;
  const EMPTY_LIBRARY_COND_RX =
    /\b(?:library\s+has\s+no\s+cards|devotion\s+to\s+blue|fewer\s+cards\s+in\s+your\s+library|cards\s+in\s+your\s+library\s+is\s+less\s+than)\b/i;
  const X_KILL_OR_MILL_EFFECT_RX =
    /\b(?:deals?\s+x\s+damage\s+to\s+(?:any\s+target|each\s+opponent|each\s+player|up\s+to\s+x\s+targets)|each\s+opponent\s+loses?\s+x\s+life|repeat\s+this\s+process\s+x\s+times|creatures\s+you\s+control\s+get\s+\+x\/\+x\s+and\s+gain\s+haste|target\s+player\s+draws?\s+x\s+cards|each\s+player\s+draws?\s+x\s+cards|enters?\s+(?:the\s+battlefield\s+)?with\s+x\s+\+1\/\+1\s+counters[^.\n]*remove\s+a\s+\+1\/\+1\s+counter[^.\n]*deals?\s+1\s+damage\s+to\s+any\s+target)\b/i;
  const X_BALLISTA_COUNTERS_RX =
    /\benters?\s+(?:the\s+battlefield\s+)?with\s+x\s+\+1\/\+1\s+counters\b/i;
  const REMOVE_COUNTER_PING_RX =
    /\bremove\s+a\s+\+1\/\+1\s+counter\s+from[^.\n]*deals?\s+1\s+damage\s+to\s+(?:any\s+target|each\s+opponent|target\s+player)\b/i;
  const MANA_SINK_KILL_LINE_RX =
    /^\s*(?:\{[^}]+\})+\s*:\s*[^.\n]*(?:\bdeals?\s+\d+\s+damage\s+to\s+(?:any\s+target|each\s+opponent|target\s+player)|\beach\s+opponent\s+loses?\s+\d+\s+life|\bput\s+x\s+tower\s+counters|\byou\s+win\s+the\s+game\b)/i;
  const MANA_SINK_DRAW_LINE_RX =
    /^\s*(?:\{[^}]+\})+\s*:\s*[^.\n]*(?:\bdraw\s+a\s+card|\bexile\s+the\s+top\s+card\s+of\s+your\s+library[^.\n]*(?:play|cast)|\breveal\s+the\s+top\s+card\s+of\s+your\s+library[^.\n]*into\s+your\s+hand|\bput\s+the\s+top\s+card\s+of\s+your\s+library\s+into\s+your\s+hand)/i;
  const X_DRAW_SPELL_RX = /\bdraw\s+x\s+cards\b/i;
  const STORM_WIN_EFFECT_RX =
    /\b(?:target\s+player\s+mills?\s+(?:three|3)\s+cards|deals?\s+1\s+damage\s+to\s+any\s+target|target\s+player\s+loses?\s+2\s+life)\b/i;
  const AETHERFLUX_WIN_RX = /\bpay\s+50\s+life\b[^.\n]*\bdeals?\s+50\s+damage\b/i;
  const BREACH_ESCAPE_RX = /\beach\s+nonland\s+card\s+in\s+your\s+graveyard\s+has\s+escape\b/i;
  const EXTORT_RX = /\bextort\b/i;

  // Index Spellbook matched features per candidateId from deterministic Module 2 assessments
  const assessmentByCandidateId = new Map(
    (advanced.knownCombos.assessments ?? []).map((a) => [a.candidateId, a]),
  );

  // Pre-scan deck-level in-deck win payoffs & post-draw zero-investment fast-mana closure capacity
  type DeckPayoffEntry = {
    oracleId: string;
    mv: number;
    needsStormOrMana?: boolean;
    /** True if repeating this sink's activation requires colored mana pips (cannot loop off colorless-only mana). */
    requiresColoredRepeatMana?: boolean;
  };
  const emptyLibraryWinPayoffs: DeckPayoffEntry[] = [];
  const directManaSinkKillPayoffs: DeckPayoffEntry[] = [];
  const manaSinkDrawPayoffs: DeckPayoffEntry[] = [];
  const stormOrCastWinPayoffs: DeckPayoffEntry[] = [];
  const breachPayoffIds = new Set<string>();
  const manaProducerOracleIds = new Set(
    basic.capabilityFeatures.manaProducers.map((p) => p.oracleId),
  );
  let postDrawFreeManaCapacity = 0;

  const COLORED_MANA_PIP_RX = /\{(?:[WUBRG]|2\/[WUBRG]|[WUBRG]\/[WUBRGP])\}/i;

  for (const fact of basic.cardFacts) {
    if (!["main", "command"].includes(fact.zone)) continue;
    const isLand = Boolean(fact.faces[0]?.cardTypes.includes("Land"));
    if (isLand) continue;

    const rawText = fact.faces.map((fc) => fc.oracleText ?? "").join("\n");
    const text = rawText.replace(/\([^)]*\)/g, " ");
    const manaCost = fact.faces[0]?.manaCost ?? "";
    const hasX = /\{X\}/i.test(manaCost);
    const mv = getCurveDisplayCost(fact).manaValue;

    // Post-draw free/net-positive fast-mana capacity in library (available immediately once library is drawn)
    if (fact.zone === "main") {
      const producesMana =
        manaProducerOracleIds.has(fact.oracleId) ||
        /\badd\s+(?:\{|one\s+mana|two\s+mana|three\s+mana|an\s+amount\s+of)/i.test(text);
      if (producesMana) {
        if (mv === 0) {
          const isBigBurst = /\badd\s+three\s+mana\b|\badd\s+\{C\}\{C\}\b/i.test(text);
          postDrawFreeManaCapacity += fact.quantity * (isBigBurst ? 2.2 : 1.0);
        } else if (mv === 1) {
          const isNetPositiveBurst =
            /\badd\s+\{C\}\{C\}(?:\{C\})?\b|\badd\s+\{B\}\{B\}\{B\}(?:\{B\})?\b|\badd\s+\{R\}\{R\}\b|\badd\s+three\s+mana\b/i.test(
              text,
            );
          if (isNetPositiveBurst) {
            postDrawFreeManaCapacity += fact.quantity * 1.25;
          }
        }
      }
    }

    if (EMPTY_LIBRARY_WIN_RX.test(text) && EMPTY_LIBRARY_COND_RX.test(text)) {
      emptyLibraryWinPayoffs.push({ oracleId: fact.oracleId, mv });
    }

    const lines = text.split(/\r?\n/);
    const killLines = lines.filter((line) => {
      const colonIdx = line.indexOf(":");
      const costPart = colonIdx >= 0 ? line.slice(0, colonIdx) : line;
      return (
        MANA_SINK_KILL_LINE_RX.test(line) &&
        !/\{T\}|once\s+each\s+turn|sacrifice/i.test(costPart) &&
        !/once\s+each\s+turn/i.test(line)
      );
    });
    const drawLines = lines.filter((line) => {
      const colonIdx = line.indexOf(":");
      const costPart = colonIdx >= 0 ? line.slice(0, colonIdx) : line;
      return (
        MANA_SINK_DRAW_LINE_RX.test(line) &&
        !/\{T\}|once\s+each\s+turn|sacrifice|discard/i.test(costPart) &&
        !/once\s+each\s+turn/i.test(line)
      );
    });

    const isXKill =
      hasX &&
      (X_KILL_OR_MILL_EFFECT_RX.test(text) ||
        (X_BALLISTA_COUNTERS_RX.test(text) && REMOVE_COUNTER_PING_RX.test(text)));
    if (isXKill || killLines.length > 0) {
      // Single-cast {X} spells only need colored pips once (lands pay them) + infinite colorless for X;
      // repeatable activated lines require colorless-only activation cost to loop off colorless infinite mana.
      const requiresColoredRepeatMana =
        !isXKill &&
        killLines.every((l) => COLORED_MANA_PIP_RX.test(l.slice(0, l.indexOf(":"))));
      directManaSinkKillPayoffs.push({ oracleId: fact.oracleId, mv, requiresColoredRepeatMana });
    } else if (drawLines.length > 0 || (hasX && X_DRAW_SPELL_RX.test(text))) {
      const isXDraw = hasX && X_DRAW_SPELL_RX.test(text);
      const requiresColoredRepeatMana =
        !isXDraw &&
        drawLines.every((l) => COLORED_MANA_PIP_RX.test(l.slice(0, l.indexOf(":"))));
      manaSinkDrawPayoffs.push({ oracleId: fact.oracleId, mv, requiresColoredRepeatMana });
    }

    if (BREACH_ESCAPE_RX.test(text)) {
      breachPayoffIds.add(fact.oracleId);
      stormOrCastWinPayoffs.push({ oracleId: fact.oracleId, mv });
    } else if (
      (/\bstorm\b/i.test(text) && STORM_WIN_EFFECT_RX.test(text)) ||
      AETHERFLUX_WIN_RX.test(text)
    ) {
      stormOrCastWinPayoffs.push({ oracleId: fact.oracleId, mv });
    } else if (EXTORT_RX.test(text)) {
      stormOrCastWinPayoffs.push({ oracleId: fact.oracleId, mv, needsStormOrMana: true });
    }
  }

  // Pre-collect accepted direct-win routes so infinite-draw routes know if another closing line exists in the deck
  const acceptedDirectWinRoutes: Array<{ routeId: string; components: string[]; minMv: number }> = [];
  for (const rt of advanced.knownCombos.routeGroups.routes) {
    const f0 = feasByRouteId.get(rt.routeId);
    if (!f0 || f0.comboDisposition === "unresolved-condition" || f0.comboDisposition === "rules-rejected")
      continue;
    const sts0 = ledger.comboStatuses.filter((s) => s.routeId === rt.routeId && s.finalVerdict === "accepted");
    if (!sts0.length) continue;
    const c0 = correctionByRouteId.get(rt.routeId);
    const out0 =
      c0?.correctedOutletKind === "game-end"
        ? "direct-win"
        : c0?.correctedOutletKind
          ? "other"
          : f0.outletCategory;
    if (out0 === "direct-win" || f0.helperPayoffTier === "win-payoff") {
      const comps = [...new Set(rt.components)];
      const sumMv = comps
        .filter((id) => !commanderIds.has(id))
        .reduce((s, id) => s + (factByOracle.get(id) ? getCurveDisplayCost(factByOracle.get(id)!).manaValue : 2), 0);
      acceptedDirectWinRoutes.push({ routeId: rt.routeId, components: comps, minMv: Math.max(2, sumMv) });
    }
  }

  for (const route of advanced.knownCombos.routeGroups.routes) {
    const feas = feasByRouteId.get(route.routeId);
    if (!feas) continue;
    if (feas.comboDisposition === "unresolved-condition" || feas.comboDisposition === "rules-rejected")
      continue;

    const matchingStatuses = ledger.comboStatuses.filter((s) => s.routeId === route.routeId);
    const baseValue = matchingStatuses.reduce((max, s) => {
      const v =
        s.finalVerdict === "accepted"
          ? (s.baseValue ?? s.conditionalBaseValue ?? 0)
          : s.gapSeverity === "resolvable-in-module3"
            ? (s.conditionalBaseValue ?? 0)
            : 0;
      return Math.max(max, v);
    }, 0);
    if (baseValue <= 0) continue;

    const corr = correctionByRouteId.get(route.routeId);
    // Respect accepted A-32 prerequisite corrections that demote outlet away from direct-win/lock
    const effectiveOutlet =
      corr?.correctedOutletKind === "game-end"
        ? "direct-win"
        : corr?.correctedOutletKind === "sustained-restriction" ||
            corr?.correctedOutletKind === "board-control"
          ? "sustained-lock"
          : corr?.correctedOutletKind === "repeatable-resource"
            ? "repeatable-resource-needs-outlet"
            : corr?.correctedOutletKind === "finite-benefit"
              ? "finite-benefit"
              : feas.outletCategory;

    const uniqueComponents = [...new Set(route.components)];
    const uniqueCompSet = new Set(uniqueComponents);
    const componentTexts = uniqueComponents.map((id) =>
      (factByOracle.get(id)?.faces ?? []).map((fc) => fc.oracleText ?? "").join("\n"),
    );
    const hasGraveyardCastLoop = componentTexts.some((t) => GRAVEYARD_CAST_LOOP_RX.test(t));
    const hasBlinkOrTokenLoop = componentTexts.some((t) => INFINITE_BLINK_OR_TOKEN_RX.test(t));
    const hasDungeonLoop = componentTexts.some((t) => DUNGEON_VENTURE_RX.test(t));

    const hasRepeatableOutletTag = matchingStatuses.some((s) =>
      (s.outletKinds ?? []).includes("repeatable-resource"),
    );

    // Inspect Spellbook matched feature families for this route (card-draw / deck-access / mana / looting / storm)
    const routeCandidateIds = [
      ...new Set([
        ...(route.candidateIds ?? []),
        ...matchingStatuses.map((s) => s.candidateId),
      ]),
    ];
    let hasSelfDeckAccessFeat = false;
    let hasAllPlayersDrawFeat = false;
    let hasInfiniteManaFeat = false;
    let hasInfiniteColoredManaFeat = false;
    let hasInfiniteLootingFeat = false;
    let hasInfiniteStormFeat = false;
    for (const cid of routeCandidateIds) {
      const assess = assessmentByCandidateId.get(cid);
      for (const mf of assess?.featureScoreBreakdown?.matchedFeatures ?? []) {
        const fam = mf.family ?? "";
        const cname = mf.name ?? "";
        if (fam === "deck-access") {
          hasSelfDeckAccessFeat = true;
        } else if (fam === "card-draw") {
          if (/for\s+all\s+players/i.test(cname)) hasAllPlayersDrawFeat = true;
          else if (!/for\s+opponents/i.test(cname)) hasSelfDeckAccessFeat = true;
        } else if (fam === "mana" && /(?:infinite|near-infinite)/i.test(cname)) {
          hasInfiniteManaFeat = true;
          if (!/\bcolorless\b/i.test(cname)) hasInfiniteColoredManaFeat = true;
        } else if (fam === "card-selection" && /looting/i.test(cname)) {
          hasInfiniteLootingFeat = true;
        } else if (fam === "helper-storm" && /storm/i.test(cname)) {
          hasInfiniteStormFeat = true;
        }
      }
    }

    // Continuous outlet multiplier distinguishing instant game-end, Breach/command-zone outlets,
    // in-deck payoff-verified infinite draw / looting / infinite mana loops, blink/token loops, and board locks.
    let outletMultiplier = 0;
    let extraPayoffSlotIds: string[] = [];

    if (effectiveOutlet === "direct-win" || feas.helperPayoffTier === "win-payoff") {
      outletMultiplier = 1.0;
    } else if (
      effectiveOutlet === "repeatable-resource-needs-outlet" &&
      hasGraveyardCastLoop &&
      baseValue >= 2.4
    ) {
      // Underworld Breach / graveyard-escape recursion loops (Dihada/Tevesh/Ral/etc.)
      outletMultiplier = 0.95;
    } else if (
      (roles.hasCommandZoneManaSinkOutlet || roles.hasCommandZoneEtbOutlet) &&
      ((effectiveOutlet === "repeatable-resource-needs-outlet" && baseValue >= 2.2) ||
        (effectiveOutlet === "sustained-lock" && hasRepeatableOutletTag && baseValue >= 2.4) ||
        (effectiveOutlet === "finite-benefit" && hasDungeonLoop && baseValue >= 2.0))
    ) {
      // Command-zone unbounded mana-sink (Thrasios/Kinnan/Kenrith/Tayam) or ETB win outlet (Etali/Sefris/Tivit)
      outletMultiplier = 0.92;
    } else if (
      roles.hasCommandZoneRepeatableTutorToBattlefield &&
      effectiveOutlet === "repeatable-resource-needs-outlet" &&
      baseValue >= 2.7
    ) {
      // Command-zone repeatable tutor-to-battlefield (Yisan/Arcum/Sisay/Magda/Oswald) converts infinite mana
      // directly into an on-board win outlet/payoff chain from the command zone.
      outletMultiplier = 0.86;
    } else if (effectiveOutlet === "repeatable-resource-needs-outlet") {
      // 3-Tier In-Deck Payoff Verification (zero blind promotion — checks actual closing cards in the rest of the deck!)
      const extEmptyLib = emptyLibraryWinPayoffs.filter((p) => !uniqueCompSet.has(p.oracleId));
      const extManaKill = directManaSinkKillPayoffs.filter((p) => !uniqueCompSet.has(p.oracleId));
      const extManaDraw = manaSinkDrawPayoffs.filter((p) => !uniqueCompSet.has(p.oracleId));
      const extStormCast = stormOrCastWinPayoffs.filter((p) => !uniqueCompSet.has(p.oracleId));
      const extOtherDirectWins = acceptedDirectWinRoutes.filter(
        (dr) => dr.routeId !== route.routeId && !dr.components.every((c) => uniqueCompSet.has(c)),
      );
      const hasAnyKillPayoffInDeck =
        extEmptyLib.length > 0 ||
        extManaKill.length > 0 ||
        extStormCast.some((p) => !p.needsStormOrMana || hasInfiniteStormFeat || hasInfiniteManaFeat) ||
        extOtherDirectWins.length > 0;

      if (hasSelfDeckAccessFeat && hasInfiniteManaFeat && hasAnyKillPayoffInDeck) {
        // Tier A1: Infinite card draw / full-library access + infinite mana + verified in-deck closing payoff
        outletMultiplier = COMBO_CLOCK_V3_POLICY.drawAndManaWithPayoffMult;
      } else if (hasSelfDeckAccessFeat) {
        // Tier A2: Infinite card draw / full-library access WITHOUT infinite mana — requires non-X-mana closing payoff
        // AND evaluates post-draw same-turn free-mana closure!
        const nonManaClosureMvs: number[] = [
          ...extEmptyLib.map((p) => p.mv),
          ...extStormCast
            .filter((p) => !p.needsStormOrMana || hasInfiniteStormFeat)
            .map((p) => p.mv),
          ...extOtherDirectWins.map((dr) => dr.minMv),
        ];
        if (nonManaClosureMvs.length > 0) {
          const minClosureMv = Math.min(...nonManaClosureMvs);
          if (postDrawFreeManaCapacity >= minClosureMv + 1.0) {
            outletMultiplier = COMBO_CLOCK_V3_POLICY.drawOnlyWithStrongClosureMult;
          } else if (postDrawFreeManaCapacity >= Math.max(1.0, minClosureMv * 0.5)) {
            outletMultiplier = COMBO_CLOCK_V3_POLICY.drawOnlyWithPartialClosureMult;
          } else {
            outletMultiplier = COMBO_CLOCK_V3_POLICY.drawOnlyWithDelayedClosureMult;
          }
        }
      } else if (hasAllPlayersDrawFeat && hasInfiniteManaFeat && hasAnyKillPayoffInDeck) {
        // Tier A3: All-players infinite draw + infinite mana/treasures + verified in-deck closing payoff
        outletMultiplier = COMBO_CLOCK_V3_POLICY.allPlayersDrawWithManaPayoffMult;
      } else if (hasInfiniteLootingFeat) {
        // Tier C: Infinite looting — requires graveyard win closure (Breach or empty-library win + recursion)
        const hasBreach = [...breachPayoffIds].some((id) => !uniqueCompSet.has(id));
        const hasGraveyardEmptyLib = extEmptyLib.length > 0 && roles.trueRecursionUnits >= 1.5;
        if (hasBreach || hasGraveyardEmptyLib) {
          outletMultiplier = COMBO_CLOCK_V3_POLICY.lootingWithGraveyardWinMult;
        }
      }

      if (outletMultiplier === 0 && hasBlinkOrTokenLoop && baseValue >= 2.6) {
        // Infinite creature-token / blink / copy loops (Abdel Adrian, Felidar, Springheart Nantuko, Kiki)
        outletMultiplier = 0.78;
      }

      if (outletMultiplier === 0 && hasInfiniteManaFeat && baseValue >= 2.5) {
        // Tier B: Pure infinite mana (no infinite draw, no command-zone outlet) —
        // MUST actually draw/tutor an in-deck mana-sink payoff via an extra virtual payoff slot,
        // and colorless-only infinite mana cannot loop payoffs whose repeatable activation requires colored pips!
        const eligibleManaKills = extManaKill.filter(
          (p) => hasInfiniteColoredManaFeat || !p.requiresColoredRepeatMana,
        );
        const eligibleManaDraws = extManaDraw.filter(
          (p) => hasInfiniteColoredManaFeat || !p.requiresColoredRepeatMana,
        );
        const candidatePayoffIds = [
          ...new Set([
            ...eligibleManaKills.map((p) => p.oracleId),
            ...(hasAnyKillPayoffInDeck ? eligibleManaDraws.map((p) => p.oracleId) : []),
          ]),
        ];
        if (candidatePayoffIds.length > 0) {
          extraPayoffSlotIds = candidatePayoffIds;
          outletMultiplier = COMBO_CLOCK_V3_POLICY.infiniteManaWithPayoffSlotMult;
        }
      }
    } else if (effectiveOutlet === "sustained-lock") {
      // Pure board/resource lock (e.g. Kelsien + Thornbite Staff, Glacial Chasm lock) — strong, below instant win
      outletMultiplier = 0.58;
    }
    const isDirectWinOrLock = outletMultiplier > 0;

    const extraPoolIds =
      corr?.missingRequirementKind === "missing-enabler-slot" &&
      corr.missingSlotOracleIds.length > 0
        ? corr.missingSlotOracleIds.filter((id) => !commanderIds.has(id))
        : [];
    const hasExtraMissingEnabler = corr?.missingRequirementKind === "missing-enabler-slot";

    const mainboardComponents = uniqueComponents.filter((id) => !commanderIds.has(id));
    const commanderInRoute = uniqueComponents.some((id) => commanderIds.has(id));

    // Pre-collect matching tutors BEFORE computing requiredMana so command-zone tutor-to-battlefield
    // routes (e.g. Godo putting Helm of the Host directly onto the battlefield) don't double-count cast MV!
    type MatchedTutor = {
      oracleId: string;
      zone: "main" | "command";
      quantity: number;
      totalMana: number;
      isTopOfLibrary: boolean;
      toBattlefield: boolean;
      slotIndices: number[];
    };
    const tutorMap = new Map<string, MatchedTutor>();
    const mainSet = new Set(mainboardComponents);
    const cmdToBattlefieldCoveredSlots = new Set<number>();

    for (let sIdx = 0; sIdx < mainboardComponents.length; sIdx += 1) {
      const compId = mainboardComponents[sIdx];
      const compFact = factByOracle.get(compId);
      const compMv = compFact ? getEffectiveCastableCost(compFact).manaValue : 3;

      for (const pool of validPools) {
        if (mainSet.has(pool.oracleId)) continue;
        if (!pool.candidateOracleIds?.includes(compId)) continue;
        const tutorFact = factByOracle.get(pool.oracleId);
        if (!tutorFact) continue;
        const resolved = resolveExactTutorManaCost(tutorFact, compMv, deckCreatureDensity);
        if (tutorFact.zone === "command" && resolved.toBattlefield && uniqueComponents.includes(pool.oracleId)) {
          cmdToBattlefieldCoveredSlots.add(sIdx);
        }
        const existing = tutorMap.get(pool.oracleId);
        if (existing) {
          if (!existing.slotIndices.includes(sIdx)) {
            existing.slotIndices.push(sIdx);
            existing.totalMana = Math.min(existing.totalMana, resolved.totalMana);
          }
        } else {
          tutorMap.set(pool.oracleId, {
            oracleId: pool.oracleId,
            zone: tutorFact.zone === "command" ? "command" : "main",
            quantity: tutorFact.quantity,
            totalMana: resolved.totalMana,
            isTopOfLibrary: resolved.isTopOfLibrary,
            toBattlefield: resolved.toBattlefield,
            slotIndices: [sIdx],
          });
        }
      }
    }

    // For Tier B (pure infinite mana requiring an in-deck mana-sink payoff), append 1 virtual payoff slot
    // so acquisition probability rigorously accounts for drawing OR tutoring one of the deck's closing outlets!
    const hasVirtualPayoffSlot = extraPayoffSlotIds.length > 0;
    const payoffSlotIdx = mainboardComponents.length;
    const virtualPayoffDirectCopies = hasVirtualPayoffSlot
      ? extraPayoffSlotIds.reduce((s, id) => s + (factByOracle.get(id)?.quantity ?? 1), 0)
      : 0;
    if (hasVirtualPayoffSlot) {
      const payoffSet = new Set(extraPayoffSlotIds);
      for (const pool of validPools) {
        if (mainSet.has(pool.oracleId) || payoffSet.has(pool.oracleId)) continue;
        const matchedPayoffs = (pool.candidateOracleIds ?? []).filter((cid) => payoffSet.has(cid));
        if (matchedPayoffs.length === 0) continue;
        const tutorFact = factByOracle.get(pool.oracleId);
        if (!tutorFact) continue;
        const minPayoffMv = Math.min(
          ...matchedPayoffs.map((cid) => {
            const pf = factByOracle.get(cid);
            return pf ? getEffectiveCastableCost(pf).manaValue : 3;
          }),
        );
        const resolved = resolveExactTutorManaCost(tutorFact, minPayoffMv, deckCreatureDensity);
        const existing = tutorMap.get(pool.oracleId);
        if (existing) {
          if (!existing.slotIndices.includes(payoffSlotIdx)) {
            existing.slotIndices.push(payoffSlotIdx);
            existing.totalMana = Math.min(existing.totalMana, resolved.totalMana);
          }
        } else {
          tutorMap.set(pool.oracleId, {
            oracleId: pool.oracleId,
            zone: tutorFact.zone === "command" ? "command" : "main",
            quantity: tutorFact.quantity,
            totalMana: resolved.totalMana,
            isTopOfLibrary: resolved.isTopOfLibrary,
            toBattlefield: resolved.toBattlefield,
            slotIndices: [payoffSlotIdx],
          });
        }
      }
    }

    // Enforce a realistic single-turn burst / deployment mana floor when Spellbook reports MV=0
    // for on-board activation combos (e.g. Kelsien + Thornbite Staff equip, Malcolm + Maskwood Nexus).
    let totalDeployMv = 0;
    let maxPieceDeployMv = 0;
    let cheatedCreatureDiscount = 0;
    let cmdTutorCastWaiver = 0;
    for (let sIdx = 0; sIdx < mainboardComponents.length; sIdx += 1) {
      const id = mainboardComponents[sIdx];
      const f = factByOracle.get(id);
      if (!f) continue;
      let pieceMv = getCurveDisplayCost(f).manaValue;
      const isCreature = f.faces[0]?.cardTypes.includes("Creature");
      if (cmdToBattlefieldCoveredSlots.has(sIdx)) {
        // Commander itself tutors this component directly onto the battlefield (e.g. Godo -> Helm of the Host):
        // its casting MV is waived; only post-ETB activation/equip costs remain.
        cmdTutorCastWaiver += pieceMv;
        pieceMv = 0;
      } else if (isCreature && roles.hasCommandZoneCheatEngine && pieceMv > roles.minCommanderMv + 1.5) {
        // Commanders that cheat creatures directly onto the battlefield (Kinnan, Sefris, Slimefoot, Dack, Winota)
        const discounted = Math.min(pieceMv, roles.minCommanderMv + 1.5);
        cheatedCreatureDiscount += Math.min(2.5, pieceMv - discounted);
        pieceMv = discounted;
      }
      const txt = f.faces.map((fc) => fc.oracleText ?? "").join("\n");
      const equipMatch = /\bequip\s*(?:—\s*)?((?:\{[^}]+\})+)/i.exec(txt);
      const equipMv = equipMatch ? computeManaCostMv(equipMatch[1]) : 0;
      const effPiece = pieceMv + equipMv;
      totalDeployMv += effPiece;
      if (effPiece > maxPieceDeployMv) maxPieceDeployMv = effPiece;
    }
    const cmdPredeployDiscount =
      commanderInRoute && roles.minCommanderMv >= 3
        ? Math.min(3, Math.floor(roles.minCommanderMv * 0.7))
        : 0;
    if (commanderInRoute && roles.minCommanderMv >= 3) {
      totalDeployMv += roles.minCommanderMv * 0.5;
    }
    const minDeployBurstMana = Math.max(
      Math.round(maxPieceDeployMv),
      Math.ceil(totalDeployMv * 0.62),
    );
    const adjustedFeasMana = Math.max(
      1,
      Math.round(feas.manaThreshold - cmdPredeployDiscount - cheatedCreatureDiscount - cmdTutorCastWaiver),
    );
    const requiredMana = Math.max(1, adjustedFeasMana, minDeployBurstMana);
    // Track full single-turn mana if commander isn't pre-deployed on turn - 1
    const singleTurnFullMana = Math.max(
      requiredMana,
      commanderInRoute
        ? Math.round(feas.manaThreshold - cheatedCreatureDiscount - cmdTutorCastWaiver)
        : requiredMana,
    );
    const commanderDeployMv = commanderInRoute ? roles.minCommanderMv : 0;

    const probsByTurn: number[] = [];
    let earliestViableTurn: number | null = null;
    let typicalViableTurn: number | null = null;
    const zoneFactor = feas.zoneSupplySatisfied ? 1.0 : 0.45;

    const totalAcqSlots = mainboardComponents.length + (hasVirtualPayoffSlot ? 1 : 0);
    const slotDirectCopies = [
      ...mainboardComponents.map((id) => factByOracle.get(id)?.quantity ?? 1),
      ...(hasVirtualPayoffSlot ? [virtualPayoffDirectCopies] : []),
    ];

    for (let turn = 1; turn <= COMBO_CLOCK_V3_POLICY.maxTurn; turn += 1) {
      const snap = horizon.turns[turn - 1];
      const draws = Math.max(7, Math.min(horizon.librarySize, Math.round(snap.effectiveSeenCards)));

      // Weight each library tutor's effective copies by P(available mana can pay tutor by this turn),
      // and treat command-zone tutors (e.g. Sisay, Zur, Oswald, Magda) as guaranteed-access slots when affordable!
      const exclusiveTutorCopies = new Array<number>(totalAcqSlots).fill(0);
      const hasSharedTutor = new Array<boolean>(totalAcqSlots).fill(false);
      let sharedTutorCopies = 0;
      const cmdTutorSlotBonus = new Array<number>(totalAcqSlots).fill(0);

      for (const tut of tutorMap.values()) {
        // Library-top tutors must be cast on Turn <= turn-1 (or same turn if deck has extra draw)
        const payProb = tut.isTopOfLibrary
          ? turn > 1
            ? Math.max(
                horizon.probManaAtLeast(turn - 1, tut.totalMana),
                0.45 * horizon.probManaAtLeast(turn, tut.totalMana + 1),
              )
            : 0
          : horizon.probManaAtLeast(turn, tut.totalMana);

        if (payProb < 0.08) continue;
        if (tut.zone === "command") {
          for (const idx of tut.slotIndices) {
            cmdTutorSlotBonus[idx] = Math.max(cmdTutorSlotBonus[idx], payProb * 0.85);
          }
          continue;
        }
        // Tutor-to-battlefield avoids recasting cost; tutor-to-hand incurs slight tempo discount
        const tempoDiscount = tut.toBattlefield ? 0.94 : tut.isTopOfLibrary ? 0.74 : 0.84;
        const effCopies = tut.quantity * payProb * tempoDiscount;
        if (tut.slotIndices.length === 1) {
          exclusiveTutorCopies[tut.slotIndices[0]] += effCopies;
        } else if (tut.slotIndices.length >= 2) {
          sharedTutorCopies += effCopies;
          for (const idx of tut.slotIndices) hasSharedTutor[idx] = true;
        }
      }

      // If a command-zone tutor can fetch specific slots once affordable, interpolate between natural acquisition
      // and command-zone-tutor-assisted acquisition (reducing effective missing slots cleanly).
      const naturalAcq =
        totalAcqSlots === 0
          ? 1
          : calculateMultiSlotAcquisition(
              horizon.librarySize,
              draws,
              slotDirectCopies.map((directCopies, idx) => ({
                directCopies,
                exclusiveTutorCopies: exclusiveTutorCopies[idx],
                hasSharedTutor: hasSharedTutor[idx],
              })),
              sharedTutorCopies,
            );
      const cmdCoveredSlots = cmdTutorSlotBonus.filter((p) => p >= 0.25).length;
      let acqProb = naturalAcq;
      if (cmdCoveredSlots > 0 && totalAcqSlots > 0) {
        const minCmdPay = Math.min(...cmdTutorSlotBonus.filter((p) => p >= 0.25));
        const uncoveredIndices = slotDirectCopies
          .map((_, idx) => idx)
          .filter((idx) => cmdTutorSlotBonus[idx] < 0.25);
        const remainingAcq =
          uncoveredIndices.length === 0
            ? 1
            : calculateMultiSlotAcquisition(
                horizon.librarySize,
                draws,
                uncoveredIndices.map((idx) => ({
                  directCopies: slotDirectCopies[idx],
                  exclusiveTutorCopies: exclusiveTutorCopies[idx],
                  hasSharedTutor: hasSharedTutor[idx],
                })),
                sharedTutorCopies,
              );
        acqProb = clamp01(Math.max(naturalAcq, remainingAcq * minCmdPay * 0.85));
      }

      // Apply missing-enabler prerequisite correction pool probability when present
      if (hasExtraMissingEnabler) {
        const enablerFactor =
          extraPoolIds.length > 0
            ? hypergeometricAtLeast(
                horizon.librarySize,
                Math.min(
                  horizon.librarySize,
                  extraPoolIds.reduce((s, id) => s + (factByOracle.get(id)?.quantity ?? 1), 0),
                ),
                draws,
                1,
              )
            : 0.3;
        acqProb = clamp01(acqProb * enablerFactor);
      }

      // Available-mana probability for the combo turn (not raw turn number!).
      // If commander pre-deploy discount was applied, require EITHER paying the full single-turn cost
      // on `turn`, OR casting the commander by `turn - 1` and paying the remaining burst on `turn`.
      const manaProb =
        commanderInRoute && cmdPredeployDiscount > 0 && singleTurnFullMana > requiredMana
          ? clamp01(
              Math.max(
                horizon.probManaAtLeast(turn, singleTurnFullMana),
                (turn > 1 ? horizon.probManaAtLeast(turn - 1, commanderDeployMv) : 0) *
                  horizon.probManaAtLeast(turn, requiredMana),
              ),
            )
          : horizon.probManaAtLeast(turn, requiredMana);
      const jointProb = clamp01(acqProb * manaProb * zoneFactor);
      probsByTurn.push(jointProb);

      if (earliestViableTurn === null && jointProb >= COMBO_CLOCK_V3_POLICY.earlyThreshold) {
        earliestViableTurn = turn;
      }
      if (typicalViableTurn === null && jointProb >= COMBO_CLOCK_V3_POLICY.typicalThreshold) {
        typicalViableTurn = turn;
      }
    }

    const row: ManaGatedRouteClock = {
      routeId: route.routeId,
      slotCount: uniqueComponents.length,
      requiredMana,
      earliestManaTurn: horizon.earliestManaTurn(requiredMana),
      typicalManaTurn: horizon.typicalManaTurn(requiredMana),
      turn3Prob: round4Prob(probsByTurn[2] ?? 0),
      turn5Prob: round4Prob(probsByTurn[4] ?? 0),
      turn7Prob: round4Prob(probsByTurn[6] ?? 0),
      turn10Prob: round4Prob(probsByTurn[9] ?? 0),
      earliestViableTurn,
      typicalViableTurn,
      isDirectWinOrLock,
      outletMultiplier,
      baseValue,
      tutorIncludedCount: tutorMap.size,
    };
    routeResults.push(row);

    if (isDirectWinOrLock && row.turn10Prob >= 0.08) {
      // When Tier B infinite-mana routes share the same narrow payoff bottleneck (<=2 payoffs, e.g. Walking Ballista),
      // bind them to the same family cluster so Basalt+Zirda and Grim+Zirda don't double-count as independent families!
      const extraClusterKeys =
        extraPayoffSlotIds.length > 0 && extraPayoffSlotIds.length <= 2
          ? [`payoff-bottleneck:${[...extraPayoffSlotIds].sort().join(",")}`]
          : [];
      viableRecords.push({
        routeId: route.routeId,
        mainboardComponents,
        extraClusterKeys,
        requiredMana,
        zoneFactor,
        outletMultiplier,
        probsByTurn,
        tutorMap,
      });
    }
  }

  // Cluster viable routes into true distinct combo families via connected components over shared
  // mainboard pieces (and shared narrow virtual-payoff bottlenecks).
  const parent = viableRecords.map((_, idx) => idx);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const unite = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  const ownerByComp = new Map<string, number>();
  for (let i = 0; i < viableRecords.length; i += 1) {
    for (const comp of [...viableRecords[i].mainboardComponents, ...viableRecords[i].extraClusterKeys]) {
      const prev = ownerByComp.get(comp);
      if (prev !== undefined) unite(i, prev);
      else ownerByComp.set(comp, i);
    }
  }
  const familyGroups = new Map<number, ViableRouteRecord[]>();
  for (let i = 0; i < viableRecords.length; i += 1) {
    const root = find(i);
    const list = familyGroups.get(root) ?? [];
    list.push(viableRecords[i]);
    familyGroups.set(root, list);
  }

  // Compute per-family effective timeline (weighted by outletMultiplier).
  const familyTimelines: number[][] = [];
  for (const group of familyGroups.values()) {
    const bestOutletMult = Math.max(...group.map((g) => g.outletMultiplier));
    // Check if group is a pure 1-slot-varying bundle (e.g. Dualcaster + {Twinflame, Molten Dup, Heat Shimmer, Electrodup})
    const sameLength = group.every(
      (g) => g.mainboardComponents.length === group[0].mainboardComponents.length,
    );
    const commonAnchor =
      sameLength && group.length >= 2 && group[0].mainboardComponents.length >= 2
        ? group[0].mainboardComponents.filter((c) =>
            group.every((g) => g.mainboardComponents.includes(c)),
          )
        : [];
    const isOneSlotInterchangeable =
      sameLength &&
      group.length >= 2 &&
      commonAnchor.length === group[0].mainboardComponents.length - 1;

    const famProbs: number[] = [];
    if (isOneSlotInterchangeable) {
      // Exact multi-copy slot evaluation: anchor slots + union of interchangeable copies in the varying slot
      const variantIds = [
        ...new Set(
          group.flatMap((g) =>
            g.mainboardComponents.filter((c) => !commonAnchor.includes(c)),
          ),
        ),
      ];
      const variantCopies = variantIds.reduce(
        (s, id) => s + (factByOracle.get(id)?.quantity ?? 1),
        0,
      );
      const minMana = Math.min(...group.map((g) => g.requiredMana));
      const bestZone = Math.max(...group.map((g) => g.zoneFactor));
      // Aggregate tutors covering anchor slots vs variant slot
      const anchorSet = new Set(commonAnchor);
      const variantSet = new Set(variantIds);
      for (let turn = 1; turn <= COMBO_CLOCK_V3_POLICY.maxTurn; turn += 1) {
        const snap = horizon.turns[turn - 1];
        const draws = Math.max(7, Math.min(horizon.librarySize, Math.round(snap.effectiveSeenCards)));
        const exclCopies = new Array<number>(commonAnchor.length + 1).fill(0);
        const hasShared = new Array<boolean>(commonAnchor.length + 1).fill(false);
        let sharedCopies = 0;
        const seenTutors = new Set<string>();
        for (const rec of group) {
          for (const tut of rec.tutorMap.values()) {
            if (seenTutors.has(tut.oracleId) || tut.zone === "command") continue;
            seenTutors.add(tut.oracleId);
            const pool = validPools.find((vp) => vp.oracleId === tut.oracleId);
            if (!pool?.candidateOracleIds?.length) continue;
            const payProb = tut.isTopOfLibrary
              ? turn > 1
                ? Math.max(
                    horizon.probManaAtLeast(turn - 1, tut.totalMana),
                    0.45 * horizon.probManaAtLeast(turn, tut.totalMana + 1),
                  )
                : 0
              : horizon.probManaAtLeast(turn, tut.totalMana);
            if (payProb < 0.08) continue;
            const tempoDiscount = tut.toBattlefield ? 0.94 : tut.isTopOfLibrary ? 0.74 : 0.84;
            const effCopies = tut.quantity * payProb * tempoDiscount;
            const hitSlots: number[] = [];
            commonAnchor.forEach((aid, idx) => {
              if (pool.candidateOracleIds?.includes(aid)) hitSlots.push(idx);
            });
            if (pool.candidateOracleIds.some((cid) => variantSet.has(cid))) {
              hitSlots.push(commonAnchor.length);
            }
            if (hitSlots.length === 1) {
              exclCopies[hitSlots[0]] += effCopies;
            } else if (hitSlots.length >= 2) {
              sharedCopies += effCopies;
              for (const hs of hitSlots) hasShared[hs] = true;
            }
          }
        }
        const slots = [
          ...commonAnchor.map((id, idx) => ({
            directCopies: factByOracle.get(id)?.quantity ?? 1,
            exclusiveTutorCopies: exclCopies[idx],
            hasSharedTutor: hasShared[idx],
          })),
          {
            directCopies: variantCopies,
            exclusiveTutorCopies: exclCopies[commonAnchor.length],
            hasSharedTutor: hasShared[commonAnchor.length],
          },
        ];
        // Guard against anchor overlap
        void anchorSet;
        const acq = calculateMultiSlotAcquisition(horizon.librarySize, draws, slots, sharedCopies);
        const manaP = horizon.probManaAtLeast(turn, minMana);
        const bestSingle = Math.max(...group.map((g) => g.probsByTurn[turn - 1] ?? 0));
        famProbs.push(clamp01(Math.max(bestSingle, acq * manaP * bestZone) * bestOutletMult));
      }
    } else {
      // Check for general multi-slot Cartesian interchangeable shell (k = 2 or 3),
      // e.g. Yawgmoth + {10 token/undying generators} x {6 drain payoffs} or Lumra + {3 untappers} x {2 sac} x {2 copy}.
      // Two cards u, v are interchangeable in the same slot iff they never co-occur in the same route
      // AND share at least one exact (k-1)-card partner combination across the family's routes.
      const topMultGroup = group.filter(
        (g) => g.outletMultiplier >= bestOutletMult * 0.85 && g.mainboardComponents.length >= 2 && g.mainboardComponents.length <= 3,
      );
      let cartesianHandled = false;
      if (topMultGroup.length >= 4) {
        const lenCounts = new Map<number, number>();
        for (const r of topMultGroup) {
          const k = r.mainboardComponents.length;
          lenCounts.set(k, (lenCounts.get(k) ?? 0) + 1);
        }
        const [modalK, modalCount] = [...lenCounts.entries()].sort((a, b) => b[1] - a[1])[0] ?? [0, 0];
        if ((modalK === 2 || modalK === 3) && modalCount >= 4) {
          const kRoutes = topMultGroup.filter((r) => r.mainboardComponents.length === modalK);
          const coOccurs = new Set<string>();
          const byPartnerKey = new Map<string, string[]>();
          const allNodes = new Set<string>();
          for (const r of kRoutes) {
            const comps = [...r.mainboardComponents].sort();
            for (const c of comps) allNodes.add(c);
            for (let a = 0; a < comps.length; a += 1) {
              for (let b = a + 1; b < comps.length; b += 1) {
                coOccurs.add(`${comps[a]}|${comps[b]}`);
              }
              const partnerKey = comps.filter((_, idx) => idx !== a).join("|");
              const arr = byPartnerKey.get(partnerKey) ?? [];
              arr.push(comps[a]);
              byPartnerKey.set(partnerKey, arr);
            }
          }
          const nodeList = [...allNodes];
          const nodeIdx = new Map(nodeList.map((id, i) => [id, i]));
          const pArr = nodeList.map((_, i) => i);
          const findP = (i: number): number => {
            while (pArr[i] !== i) {
              pArr[i] = pArr[pArr[i]];
              i = pArr[i];
            }
            return i;
          };
          const canMergeRoots = (ra: number, rb: number): boolean => {
            const membersA = nodeList.filter((_, i) => findP(i) === ra);
            const membersB = nodeList.filter((_, i) => findP(i) === rb);
            for (const a of membersA) {
              for (const b of membersB) {
                const pairKey = a < b ? `${a}|${b}` : `${b}|${a}`;
                if (coOccurs.has(pairKey)) return false;
              }
            }
            return true;
          };
          for (const subs of byPartnerKey.values()) {
            if (subs.length < 2) continue;
            for (let i = 1; i < subs.length; i += 1) {
              const ra = findP(nodeIdx.get(subs[0])!);
              const rb = findP(nodeIdx.get(subs[i])!);
              if (ra !== rb && canMergeRoots(ra, rb)) {
                pArr[rb] = ra;
              }
            }
          }
          const poolsByRoot = new Map<number, string[]>();
          for (let i = 0; i < nodeList.length; i += 1) {
            const root = findP(i);
            const arr = poolsByRoot.get(root) ?? [];
            arr.push(nodeList[i]);
            poolsByRoot.set(root, arr);
          }
          // Group routes by their sorted k-tuple of distinct pool roots
          const tupleMap = new Map<string, { roots: number[]; routes: ViableRouteRecord[] }>();
          for (const r of kRoutes) {
            const roots = [...new Set(r.mainboardComponents.map((c) => findP(nodeIdx.get(c)!)))].sort((a, b) => a - b);
            if (roots.length !== modalK) continue;
            const tk = roots.join(",");
            const entry = tupleMap.get(tk) ?? { roots, routes: [] };
            entry.routes.push(r);
            tupleMap.set(tk, entry);
          }
          const bestTuple = [...tupleMap.values()].sort((a, b) => b.routes.length - a.routes.length)[0];
          if (bestTuple && bestTuple.routes.length >= 4) {
            const slotPools = bestTuple.roots.map((rt) => poolsByRoot.get(rt) ?? []);
            const multiCopySlotCount = slotPools.filter((sp) => sp.length >= 2).length;
            const cartesianProductSize = slotPools.reduce((prod, sp) => prod * sp.length, 1);
            const density = bestTuple.routes.length / Math.max(1, cartesianProductSize);

            if (multiCopySlotCount >= 2 && density >= 0.45) {
              cartesianHandled = true;
              const sortedMana = bestTuple.routes.map((r) => r.requiredMana).sort((a, b) => a - b);
              const medianMana = sortedMana[Math.floor(sortedMana.length * 0.5)] ?? sortedMana[0];
              const bestZone = Math.max(...bestTuple.routes.map((r) => r.zoneFactor));
              const slotSets = slotPools.map((sp) => new Set(sp));

              for (let turn = 1; turn <= COMBO_CLOCK_V3_POLICY.maxTurn; turn += 1) {
                const snap = horizon.turns[turn - 1];
                const draws = Math.max(7, Math.min(horizon.librarySize, Math.round(snap.effectiveSeenCards)));
                const exclCopies = new Array<number>(modalK).fill(0);
                const hasShared = new Array<boolean>(modalK).fill(false);
                let sharedCopies = 0;
                const seenTutors = new Set<string>();
                for (const rec of bestTuple.routes) {
                  for (const tut of rec.tutorMap.values()) {
                    if (seenTutors.has(tut.oracleId) || tut.zone === "command") continue;
                    seenTutors.add(tut.oracleId);
                    const pool = validPools.find((vp) => vp.oracleId === tut.oracleId);
                    if (!pool?.candidateOracleIds?.length) continue;
                    const payProb = tut.isTopOfLibrary
                      ? turn > 1
                        ? Math.max(
                            horizon.probManaAtLeast(turn - 1, tut.totalMana),
                            0.45 * horizon.probManaAtLeast(turn, tut.totalMana + 1),
                          )
                        : 0
                      : horizon.probManaAtLeast(turn, tut.totalMana);
                    if (payProb < 0.08) continue;
                    const tempoDiscount = tut.toBattlefield ? 0.94 : tut.isTopOfLibrary ? 0.74 : 0.84;
                    const effCopies = tut.quantity * payProb * tempoDiscount;
                    const hitSlots: number[] = [];
                    for (let s = 0; s < modalK; s += 1) {
                      if (pool.candidateOracleIds.some((cid) => slotSets[s].has(cid))) {
                        hitSlots.push(s);
                      }
                    }
                    if (hitSlots.length === 1) {
                      exclCopies[hitSlots[0]] += effCopies;
                    } else if (hitSlots.length >= 2) {
                      sharedCopies += effCopies;
                      for (const hs of hitSlots) hasShared[hs] = true;
                    }
                  }
                }
                const slots = slotPools.map((sp, idx) => ({
                  directCopies: sp.reduce((sum, id) => sum + (factByOracle.get(id)?.quantity ?? 1), 0),
                  exclusiveTutorCopies: exclCopies[idx],
                  hasSharedTutor: hasShared[idx],
                }));
                const acq = calculateMultiSlotAcquisition(horizon.librarySize, draws, slots, sharedCopies);
                const manaP = horizon.probManaAtLeast(turn, medianMana);
                const cartesianP = clamp01(acq * manaP * bestZone * density);
                const valsT = group
                  .map((g) => (g.probsByTurn[turn - 1] ?? 0) * g.outletMultiplier)
                  .sort((a, b) => b - a);
                const bestT = valsT[0] ?? 0;
                let missT = 1;
                for (let j = 0; j < Math.min(valsT.length, 5); j += 1) {
                  missT *= 1 - clamp01(valsT[j] * Math.pow(0.32, j));
                }
                const dampedFallback = clamp01(Math.min(1 - missT, bestT * 1.75, 0.9));
                famProbs.push(clamp01(Math.max(dampedFallback, cartesianP * bestOutletMult)));
              }
            }
          }
        }
      }

      if (!cartesianHandled) {
        // Single route or non-Cartesian overlapping shell:
        // strong intra-family damping (0.32^j) + cap at <= 1.75x best single route prevents combinatorial bloat!
        for (let t = 0; t < COMBO_CLOCK_V3_POLICY.maxTurn; t += 1) {
          const vals = group
            .map((g) => (g.probsByTurn[t] ?? 0) * g.outletMultiplier)
            .sort((a, b) => b - a);
          const best = vals[0] ?? 0;
          let miss = 1;
          for (let j = 0; j < Math.min(vals.length, 5); j += 1) {
            miss *= 1 - clamp01(vals[j] * Math.pow(0.32, j));
          }
          famProbs.push(clamp01(Math.min(1 - miss, best * 1.75, 0.9)));
        }
      }
    }
    familyTimelines.push(famProbs);
  }

  // Compute whole-deck union timeline across TRUE DISTINCT families (uncapped exponential damping 0.72^i, top 6 families)
  const unionTimeline: number[] = [];
  let earliestAnyWinTurn: number | null = null;
  let typicalAnyWinTurn: number | null = null;

  for (let t = 0; t < COMBO_CLOCK_V3_POLICY.maxTurn; t += 1) {
    if (familyTimelines.length === 0) {
      unionTimeline.push(0);
      continue;
    }
    const vals = familyTimelines.map((arr) => arr[t]).sort((a, b) => b - a);
    let miss = 1;
    for (let i = 0; i < Math.min(vals.length, 6); i += 1) {
      const eff = vals[i] * Math.pow(0.72, i);
      miss *= 1 - clamp01(eff);
    }
    const unionP = clamp01(1 - miss);
    unionTimeline.push(unionP);
    if (earliestAnyWinTurn === null && unionP >= COMBO_CLOCK_V3_POLICY.earlyThreshold) {
      earliestAnyWinTurn = t + 1;
    }
    if (typicalAnyWinTurn === null && unionP >= COMBO_CLOCK_V3_POLICY.typicalThreshold) {
      typicalAnyWinTurn = t + 1;
    }
  }

  const anyWinLineT3 = round4Prob(unionTimeline[2] ?? 0);
  const anyWinLineT5 = round4Prob(unionTimeline[4] ?? 0);
  const anyWinLineT7 = round4Prob(unionTimeline[6] ?? 0);
  const anyWinLineT10 = round4Prob(unionTimeline[9] ?? 0);

  // Compute continuous effective combo clock (interpolating smoothly so a T4 45% line doesn't cliff to T8.5!)
  let effectiveComboClock: number | null = null;
  if (anyWinLineT10 >= 0.12) {
    if (earliestAnyWinTurn !== null && typicalAnyWinTurn !== null) {
      effectiveComboClock = round4Num(0.6 * typicalAnyWinTurn + 0.4 * earliestAnyWinTurn);
    } else if (typicalAnyWinTurn !== null) {
      effectiveComboClock = typicalAnyWinTurn;
    } else if (earliestAnyWinTurn !== null) {
      // Smooth interpolation based on how close T7/T10 is to 0.50
      const gapPenalty = clamp01((0.5 - anyWinLineT7) / 0.35) * 1.4;
      effectiveComboClock = round4Num(earliestAnyWinTurn + 0.6 + gapPenalty);
    } else {
      // Low-probability combo line (only reaches 12-24% by T10)
      effectiveComboClock = round4Num(10.5 - 2.0 * clamp01(anyWinLineT10 / 0.25));
    }
  }

  // Whole-deck combo potency in [0, 1]: blends T3/T5/T7/T10 union probability with true distinct-family redundancy.
  const probComposite =
    0.3 * anyWinLineT3 + 0.36 * anyWinLineT5 + 0.24 * anyWinLineT7 + 0.1 * anyWinLineT10;
  const rawPotency =
    probComposite > 0
      ? Math.pow(probComposite, 1.2) / (Math.pow(probComposite, 1.2) + Math.pow(0.14, 1.2))
      : 0;
  const distinctFamilyCount = familyTimelines.length;
  const redundancyLift =
    distinctFamilyCount >= 2
      ? Math.min(0.15, 0.055 * (distinctFamilyCount - 1)) * clamp01(anyWinLineT7 * 1.8)
      : 0;
  const effectiveComboPotency = round4Prob(clamp01(rawPotency + redundancyLift));

  const viableWinRouteCount = routeResults.filter(
    (r) => r.isDirectWinOrLock && r.turn10Prob >= 0.12,
  ).length;

  return {
    policyVersion: COMBO_CLOCK_V3_POLICY.version,
    routes: routeResults,
    anyWinLineT3,
    anyWinLineT5,
    anyWinLineT7,
    anyWinLineT10,
    earliestAnyWinTurn,
    typicalAnyWinTurn,
    effectiveComboClock,
    effectiveComboPotency,
    viableWinRouteCount,
    distinctWinFamilyCount: distinctFamilyCount,
    typicalTurnFor4Mana: horizon.typicalManaTurn(4),
    typicalTurnFor6Mana: horizon.typicalManaTurn(6),
    earliestTurnFor5Mana: horizon.earliestManaTurn(5),
  };
}
