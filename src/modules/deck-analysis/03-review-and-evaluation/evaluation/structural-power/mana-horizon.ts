import { hypergeometricAtLeast } from "@/lib/tier0/mana";
import { type RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../../01-basic-analysis/basic-v2";
import {
  classifyFastManaLand,
  computeManaCostMv,
  getCurveDisplayCost,
  getEffectiveCastableCost,
} from "../../../01-basic-analysis/mana-v2";
import { isFreeAlternativeCostCard } from "../aggregate/non-combo-closers";

export const MANA_HORIZON_V2_POLICY = Object.freeze({
  version: "ManaHorizonPolicy@2",
  maxTurn: 10,
  openingHandSize: 7,
  freeMulliganLandBoost: 0.42,
});

export interface TurnManaSnapshot {
  turn: number;
  /** Expected total cards drawn into hand by this turn (opening + natural + mana-gated early draw). */
  effectiveDrawnCards: number;
  /** Expected cards seen (drawn + discounted top-deck selection/scry/surveil/filter depth). */
  effectiveSeenCards: number;
  /** Expected available mana on this turn (including chained ramp deployed on prior turns + burst). */
  expectedMana: number;
  /** Standard deviation of available mana on this turn (captures fast-mana & burst variance). */
  manaStdDev: number;
  /** 80th-percentile (strong-draw / fast-mana) available mana on this turn. */
  burstManaP80: number;
  /** 25th-percentile (low-roll) available mana on this turn. */
  floorManaP25: number;
}

export interface DeckManaHorizonV2 {
  policyVersion: typeof MANA_HORIZON_V2_POLICY.version;
  librarySize: number;
  totalLands: number;
  effectiveTappedShare: number;
  /** Fast mana burst power summary (0-MV rocks, rituals, 1-MV net+ artifacts, fast-mana lands, 1-MV dorks). */
  fastManaCount: number;
  fastManaWeightedScore: number;
  scalingMultiManaLandCount: number;
  /** Robust trimmed nonland curve MV (split-safe + resilient to a few extreme MV=10-16 outlier fodder cards). */
  effectiveCurveMv: number;
  medianNonlandMv: number;
  /** Turn-by-turn mana & seen-card snapshots for turns 1..10. */
  turns: TurnManaSnapshot[];
  /** Probability that available mana on `turn` is at least `requiredMana`. */
  probManaAtLeast: (turn: number, requiredMana: number) => number;
  /** Earliest turn where P(M_T >= requiredMana) >= 0.25 (null if > 10). */
  earliestManaTurn: (requiredMana: number) => number | null;
  /** Typical turn where P(M_T >= requiredMana) >= 0.50 (null if > 10). */
  typicalManaTurn: (requiredMana: number) => number | null;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function round4(v: number): number {
  return Math.round(v * 10_000) / 10_000;
}

/** Standard normal CDF approximation (Abramowitz & Stegun 7.1.26, max error < 1.5e-7). */
function normalCdf(z: number): number {
  if (!Number.isFinite(z)) return z > 0 ? 1 : 0;
  if (z <= -8) return 0;
  if (z >= 8) return 1;
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t) *
      Math.exp(-x * x);
  return 0.5 * (1 + sign * y);
}

const HAND_EXILE_RITUAL_RX =
  /\bexile\s+[^.\n]*\bfrom\s+your\s+hand\s*:\s*add\b/i;
const CONDITIONAL_BOARD_COST_DISCOUNT_RX =
  /\b(?:convoke|delve|affinity\s+for|improvise|emerge|undaunted|assist|costs?\s+\{[^}]+\}\s+less\s+to\s+cast\s+for\s+each)\b/i;
const OPPONENT_TREASURE_OR_LAND_RX =
  /\bits\s+controller\s+(?:creates?|may\s+search)\b|\btarget\s+opponent\s+creates?\b|\ban\s+opponent\s+creates?\b/i;
const SCALING_MULTIMANA_LAND_RX =
  /\badd\b[^.\n]*(?:\bfor\s+each\s+(?:creature|artifact|enchantment|swamp|island|forest|mountain|plains|gate|snow|legendary|elf|goblin|sliver|land)\b|\bequal\s+to\s+your\s+devotion\b)/i;
const OPPONENT_TRIGGER_DRAW_RX =
  /\bwhenever\s+(?:an\s+opponent|a\s+player)\b[^.\n]*\bdraw\b/i;
const SCRY_SURVEIL_FILTER_RX =
  /\b(?:scry|surveil)\s+(\d+)|\blook\s+at\s+the\s+top\s+(two|three|four|five|six|seven|\d+)\s+cards?\b/i;

function parseSmallWordOrInt(tok: string | undefined): number {
  if (!tok) return 1;
  const lower = tok.toLowerCase();
  const map: Record<string, number> = {
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
  };
  if (map[lower] !== undefined) return map[lower];
  const n = Number.parseInt(lower, 10);
  return Number.isFinite(n) ? Math.min(7, Math.max(1, n)) : 1;
}

type CleanedProducer = {
  oracleId: string;
  quantity: number;
  zone: "main" | "command";
  effectiveMv: number;
  netMana: number;
  oneShot: boolean;
  isCreatureNoHaste: boolean;
  isZeroMvPermanent: boolean;
};

/**
 * Deterministic Turn <-> Available Mana Distribution & Seen-Card Horizon (V2).
 *
 * Explicitly separates:
 * - Turn number T (natural land drops and draw steps),
 * - Effective seen cards at Turn T (accounting for 1 free Commander mulligan + mana-gated T1+ cantrips/filters/draw engines),
 * - Available mana distribution M_T (chaining prior-turn available mana P(M_{T-1} >= k) so fast mana accelerates 2-3 MV ramp
 *   and engines ahead of raw turn count, while tracking fast-mana variance for realistic T1-T4 burst probabilities).
 */
export function computeManaHorizonV2(basic: BasicAnalysisHandoffV7): DeckManaHorizonV2 {
  const librarySize = Math.max(1, 100 - basic.snapshot.commanders.length);
  const totalLands = basic.manaAnalysis.quantities.totalLandSources;
  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const manaCardByOracle = new Map(basic.manaAnalysis.cards.map((c) => [c.oracleId, c]));
  const commanderIds = new Set(basic.snapshot.commanders.map((c) => c.oracleId));
  const hasZeroMvCommander = basic.snapshot.commanders.some(
    (c) => getEffectiveCastableCost(c).manaValue === 0,
  );

  // 1. Tapped land tempo drag (discounted by entry untappers such as Gond Gate / Spelunking).
  const rawTapped =
    totalLands > 0
      ? clamp01(
          (basic.manaAnalysis.quantities.alwaysTappedLands +
            0.5 * basic.manaAnalysis.quantities.conditionalTappedLands) /
            totalLands,
        )
      : 0;
  const entryUntapperCopies = (basic.capabilityFeatures.entryUntappers ?? []).reduce(
    (sum, u) => sum + (factByOracle.get(u.oracleId)?.quantity ?? 1),
    0,
  );
  const untapperDiscount = entryUntapperCopies > 0 ? Math.min(0.55, entryUntapperCopies * 0.18) : 0;
  const effectiveTappedShare = rawTapped * (1 - untapperDiscount);

  // 2. Deck permanent density (used to scale conditional multi-mana lands like Cradle / Sanctum / Nykthos honestly).
  let creatureCount = 0;
  let artifactCount = 0;
  let enchantmentCount = 0;
  for (const f of basic.cardFacts) {
    if (f.zone !== "main" && f.zone !== "command") continue;
    const types = f.faces[0]?.cardTypes ?? [];
    if (types.includes("Creature")) creatureCount += f.quantity;
    if (types.includes("Artifact")) artifactCount += f.quantity;
    if (types.includes("Enchantment")) enchantmentCount += f.quantity;
  }

  // 3. Fast mana lands & scaling multi-mana lands.
  type FastLandEntry = {
    quantity: number;
    kind: "pregame" | "unconditional" | "sacrifice" | "scaling";
    extraManaByTurn: (turn: number) => number;
    reliability: number;
  };
  const fastLands: FastLandEntry[] = [];
  let scalingMultiManaLandCount = 0;
  for (const fact of basic.cardFacts) {
    if (fact.zone !== "main") continue;
    const front = fact.faces[0];
    if (!front?.cardTypes.includes("Land")) continue;
    const text = fact.faces.map((fc) => fc.oracleText ?? "").join("\n");
    const fml = classifyFastManaLand(fact);
    if (fml) {
      fastLands.push({
        quantity: fact.quantity,
        kind:
          fml.kind === "pregame-acceleration"
            ? "pregame"
            : fml.oneShotSacrifice
              ? "sacrifice"
              : "unconditional",
        extraManaByTurn: () => fml.extraManaBonus,
        reliability: fml.kind === "pregame-acceleration" ? 0.72 : fml.oneShotSacrifice ? 0.72 : 0.92,
      });
      continue;
    }
    if (SCALING_MULTIMANA_LAND_RX.test(text)) {
      scalingMultiManaLandCount += fact.quantity;
      const lower = text.toLowerCase();
      const densityRatio = lower.includes("creature")
        ? clamp01(creatureCount / 30)
        : lower.includes("enchantment")
          ? clamp01(enchantmentCount / 26)
          : lower.includes("artifact")
            ? clamp01(artifactCount / 26)
            : 0.45;
      const cmdCreatureBonus = lower.includes("creature") && hasZeroMvCommander ? 0.9 : 0;
      fastLands.push({
        quantity: fact.quantity,
        kind: "scaling",
        extraManaByTurn: (turn) => {
          // On T1 typically 0 extra unless 0-MV commander; scales smoothly across T2-T5 by permanent density.
          if (turn <= 1) return Math.max(0, cmdCreatureBonus - 0.3);
          const expectedPermanents =
            cmdCreatureBonus + densityRatio * Math.min(4.5, 0.85 * turn);
          return Math.max(0, Math.min(4.0, expectedPermanents - 1.0));
        },
        reliability: 0.82,
      });
    }
  }

  // 4. Clean nonland mana producers (exclude opponent-granting counterspells; recognize hand-exile rituals at 0 MV).
  const producers: CleanedProducer[] = [];
  const seenProducerOracles = new Set<string>();
  const interactionOracles = new Set(
    basic.capabilityFeatures.roles
      .filter((r) => r.role === "interaction" && r.status === "confirmed")
      .map((r) => r.oracleId),
  );

  for (const p of basic.capabilityFeatures.manaProducers) {
    const fact = factByOracle.get(p.oracleId);
    if (!fact || !["main", "command"].includes(fact.zone)) continue;
    if (fact.faces[0]?.cardTypes.includes("Land")) continue;
    const fullText = fact.faces.map((fc) => fc.oracleText ?? "").join("\n");
    if (OPPONENT_TREASURE_OR_LAND_RX.test(fullText) && interactionOracles.has(p.oracleId)) continue;
    seenProducerOracles.add(p.oracleId);

    const isHandRitual = HAND_EXILE_RITUAL_RX.test(fullText);
    const hasConditionalDiscount = CONDITIONAL_BOARD_COST_DISCOUNT_RX.test(fullText);
    const curveBaseMv = getCurveDisplayCost(fact).manaValue;
    const frontCost = fact.faces[0]?.manaCost ?? "";
    const xCount = (frontCost.match(/\{X\}/gi) ?? []).length;
    // Account for minimum mana required to actually produce mana on {X} rocks (Astral Cornucopia {X}{X}{X} -> 3,
    // Mana Bloom / Goldvein Hydra {X}{G} -> 2), Multikicker 0-MV rocks (Everflowing Chalice -> 2),
    // and activated self-sac land-search artifacts (Wayfarer's Bauble {1} + {2} -> 3).
    let structuralMinMv = curveBaseMv;
    if (xCount > 0) {
      structuralMinMv = Math.max(structuralMinMv, curveBaseMv + xCount);
    }
    if (structuralMinMv === 0 && /\bmultikicker\s+((?:\{[^}]+\})+)/i.test(fullText)) {
      const mk = /\bmultikicker\s+((?:\{[^}]+\})+)/i.exec(fullText)?.[1];
      if (mk) structuralMinMv = Math.max(structuralMinMv, computeManaCostMv(mk));
    }
    if (
      !isHandRitual &&
      fact.faces[0]?.cardTypes.includes("Artifact") &&
      /\bsearch\s+your\s+library\s+for\s+a\s+basic\s+land\b/i.test(fullText)
    ) {
      const act = /^\s*((?:\{[^}]+\})+)[^:\n]*:[^.\n]*\bsearch\s+your\s+library\b/im.exec(fullText);
      if (act) structuralMinMv += computeManaCostMv(act[1]);
    }
    // Never treat Convoke/Delve/Affinity/board-dependent reductions (floor=0) or {X}/Multikicker rocks as 0-MV Moxen!
    const effectiveMv = isHandRitual
      ? 0
      : hasConditionalDiscount || structuralMinMv > curveBaseMv
        ? Math.max(structuralMinMv, hasConditionalDiscount ? Math.min(p.manaValue, curveBaseMv) : structuralMinMv)
        : Math.min(
            p.manaValue,
            manaCardByOracle.get(p.oracleId)?.effectiveManaSpentFloor ?? curveBaseMv,
          );
    const oneShot = p.consumesSource || isHandRitual;
    const netMana = isHandRitual ? Math.max(1, p.netManaAmount) : p.netManaAmount;
    const isZeroMvPermanent = !oneShot && effectiveMv === 0 && netMana >= 1;
    producers.push({
      oracleId: p.oracleId,
      quantity: p.quantity,
      zone: p.zone === "command" ? "command" : "main",
      effectiveMv,
      netMana,
      oneShot,
      isCreatureNoHaste: Boolean(p.isCreature && !p.hasHaste && !isHandRitual),
      isZeroMvPermanent,
    });
  }

  // Also check cardFacts for any hand-exile rituals or 2-3 MV land-search ramp not listed in manaProducers.
  for (const fact of basic.cardFacts) {
    if (seenProducerOracles.has(fact.oracleId)) continue;
    if (!["main", "command"].includes(fact.zone)) continue;
    if (fact.faces[0]?.cardTypes.includes("Land")) continue;
    const fullText = fact.faces.map((fc) => fc.oracleText ?? "").join("\n");
    if (HAND_EXILE_RITUAL_RX.test(fullText)) {
      seenProducerOracles.add(fact.oracleId);
      producers.push({
        oracleId: fact.oracleId,
        quantity: fact.quantity,
        zone: fact.zone === "command" ? "command" : "main",
        effectiveMv: 0,
        netMana: 1,
        oneShot: true,
        isCreatureNoHaste: false,
        isZeroMvPermanent: false,
      });
      continue;
    }
    const isRampRole = basic.capabilityFeatures.roles.some(
      (r) => r.oracleId === fact.oracleId && r.role === "mana-acceleration",
    );
    if (isRampRole && !OPPONENT_TREASURE_OR_LAND_RX.test(fullText)) {
      const mv = getEffectiveCastableCost(fact).manaValue;
      seenProducerOracles.add(fact.oracleId);
      producers.push({
        oracleId: fact.oracleId,
        quantity: fact.quantity,
        zone: fact.zone === "command" ? "command" : "main",
        effectiveMv: mv,
        netMana: 1,
        oneShot: false,
        isCreatureNoHaste: false,
        isZeroMvPermanent: false,
      });
    }
  }

  // Summarize fast mana count & weighted burst score for downstream Speed / ResourcePressure.
  let fastManaCount = 0;
  let fastManaWeightedScore = 0;
  for (const fl of fastLands) {
    fastManaCount += fl.quantity;
    fastManaWeightedScore +=
      fl.quantity *
      (fl.kind === "unconditional"
        ? 1.55
        : fl.kind === "pregame"
          ? 1.25
          : fl.kind === "scaling"
            ? 1.45
            : 0.9);
  }
  for (const pr of producers) {
    if (pr.effectiveMv === 0) {
      fastManaCount += pr.quantity;
      fastManaWeightedScore += pr.quantity * (pr.oneShot ? 1.05 : 1.65) * Math.min(2, pr.netMana);
    } else if (pr.effectiveMv === 1) {
      if (!pr.oneShot && pr.netMana >= 2) {
        fastManaCount += pr.quantity;
        fastManaWeightedScore += pr.quantity * 1.85;
      } else if (pr.oneShot && pr.netMana >= 2) {
        fastManaCount += pr.quantity;
        fastManaWeightedScore += pr.quantity * 1.15;
      } else if (!pr.oneShot) {
        // 1-MV mana dork or land aura (Birds, Elvish Mystic, Wild Growth, Springleaf Drum)
        fastManaCount += pr.quantity;
        fastManaWeightedScore += pr.quantity * (pr.isCreatureNoHaste ? 0.95 : 1.05);
      }
    } else if (pr.oneShot && pr.effectiveMv <= 3 && pr.netMana - pr.effectiveMv >= 2) {
      fastManaCount += pr.quantity;
      fastManaWeightedScore += pr.quantity * 0.9;
    }
  }

  // 5. Early draw & adjustment (scry/surveil/filter/cantrip/engine) inventory — active from T1+ when mana permits!
  type EarlyDrawSource = {
    quantity: number;
    zone: "main" | "command";
    effectiveMv: number;
    repeatable: boolean;
    drawCardsPerActivation: number;
    extraSeenDepth: number;
    isOpponentDriven: boolean;
  };
  const drawSources: EarlyDrawSource[] = [];
  const fineRoles = basic.capabilityFeatures.fineRoles ?? [];
  const fineDrawByOracle = new Map<string, typeof fineRoles>();
  for (const fr of fineRoles) {
    if (fr.majorCategory !== "draw-selection") continue;
    const arr = fineDrawByOracle.get(fr.oracleId) ?? [];
    arr.push(fr);
    fineDrawByOracle.set(fr.oracleId, arr);
  }
  for (const fact of basic.cardFacts) {
    if (!["main", "command"].includes(fact.zone)) continue;
    const fullText = fact.faces.map((fc) => fc.oracleText ?? "").join("\n");
    const entries = fineDrawByOracle.get(fact.oracleId) ?? [];
    const hasDrawRole =
      entries.length > 0 ||
      basic.capabilityFeatures.roles.some(
        (r) => r.oracleId === fact.oracleId && r.role === "draw-selection",
      );
    if (!hasDrawRole) continue;

    const isFree = isFreeAlternativeCostCard(fact);
    const castMv =
      manaCardByOracle.get(fact.oracleId)?.effectiveManaSpentFloor ??
      getEffectiveCastableCost(fact).manaValue;
    const effectiveMv = isFree ? Math.min(castMv, 0.5) : castMv;
    const isOppDriven =
      entries.some((e) => e.structuralTraits?.agency === "opponent-driven" && e.repeatable) ||
      OPPONENT_TRIGGER_DRAW_RX.test(fullText);
    const repeatable =
      entries.some((e) => e.repeatable) ||
      basic.capabilityFeatures.roles.some(
        (r) => r.oracleId === fact.oracleId && r.role === "draw-selection" && r.repeatable,
      );
    const isPureFilter =
      entries.length > 0 &&
      entries.every((e) => e.structuralTraits?.drawQuality === "pure-topdeck-selection");
    const filterMatch = SCRY_SURVEIL_FILTER_RX.exec(fullText);
    const lookDepth = filterMatch
      ? parseSmallWordOrInt(filterMatch[1] ?? filterMatch[2])
      : entries.reduce((m, e) => Math.max(m, e.structuralTraits?.lookDepth ?? 0), 0);

    // Pure cycling lands don't accelerate early draw at MV=0; cycling costs ~2 mana.
    const isCyclingLand =
      fact.faces[0]?.cardTypes.includes("Land") && /\bcycling\b/i.test(fullText);
    const adjMv = isCyclingLand ? Math.max(2, effectiveMv) : effectiveMv;

    let drawCardsPerActivation = 0;
    let extraSeenDepth = 0;
    if (isPureFilter) {
      extraSeenDepth = Math.min(3, lookDepth) * 0.55;
    } else if (isOppDriven && repeatable) {
      // 4-player pod opponent-driven engines (Mystic Remora, Rhystic Study, Esper Sentinel, Faerie Mastermind)
      drawCardsPerActivation = adjMv <= 1 ? 1.55 : adjMv <= 3 ? 1.35 : 0.9;
    } else if (repeatable) {
      drawCardsPerActivation = commanderIds.has(fact.oracleId) ? 0.85 : 0.7;
      extraSeenDepth = lookDepth > 0 ? Math.min(2, lookDepth) * 0.35 : 0;
    } else {
      // One-shot cantrip / draw spell
      drawCardsPerActivation = /\bdraw\s+(?:three|four|five|seven|[3-7])\s+cards?\b/i.test(fullText)
        ? 2.4
        : /\bdraw\s+two\s+cards?\b/i.test(fullText)
          ? 1.5
          : 0.9;
      extraSeenDepth = lookDepth > 0 ? Math.min(4, lookDepth) * 0.45 : 0;
    }

    drawSources.push({
      quantity: fact.quantity,
      zone: fact.zone === "command" ? "command" : "main",
      effectiveMv: adjMv,
      repeatable,
      drawCardsPerActivation,
      extraSeenDepth,
      isOpponentDriven: isOppDriven,
    });
  }

  // Cheap land-to-hand tutors help hit follow-up land drops.
  const producerOracleSet = new Set(producers.map((p) => p.oracleId));
  let cheapLandTutorCopies = 0;
  for (const pool of basic.staticSearchPools) {
    if (
      (pool.status !== "exact" && pool.status !== "typed-upper-bound") ||
      !pool.candidateOracleIds?.length
    )
      continue;
    if (producerOracleSet.has(pool.oracleId)) continue;
    const f = factByOracle.get(pool.oracleId);
    if (!f || f.zone !== "main" || f.faces[0]?.cardTypes.includes("Land")) continue;
    if (getEffectiveCastableCost(f).manaValue > 2) continue;
    const landMatches = pool.candidateOracleIds.filter((id) =>
      factByOracle.get(id)?.faces[0]?.cardTypes.includes("Land"),
    ).length;
    if (landMatches / pool.candidateOracleIds.length >= 0.8) {
      cheapLandTutorCopies += f.quantity;
    }
  }
  const effectiveLandPoolFollowup = Math.min(
    librarySize,
    totalLands + Math.min(6, Math.round(cheapLandTutorCopies * 0.7)),
  );

  // 6. Chained turn-by-turn evaluation (T = 1..10):
  //    Each turn computes seen cards & available mana distribution using PRIOR turn's available mana distribution!
  const turns: TurnManaSnapshot[] = [];
  const cdfAt = (snap: TurnManaSnapshot, required: number): number => {
    if (required <= 0) return 1;
    // Continuity-corrected normal CDF around expectedMana with variance from discrete fast mana & lands.
    const sd = Math.max(0.45, snap.manaStdDev);
    const z = (snap.expectedMana - (required - 0.35)) / sd;
    return clamp01(normalCdf(z));
  };

  let cumExtraDraws = 0;
  let cumExtraSeen = 0;

  for (let turn = 1; turn <= MANA_HORIZON_V2_POLICY.maxTurn; turn += 1) {
    const prevSnap = turn > 1 ? turns[turn - 2] : null;
    // Base cards seen before this turn's draw spells (1 free Commander mulligan slightly improves early land/action density).
    const baseDrawn = Math.min(
      librarySize,
      MANA_HORIZON_V2_POLICY.openingHandSize + (turn - 1) + cumExtraDraws,
    );
    const baseSeen = Math.min(librarySize, baseDrawn + cumExtraSeen);
    const effectiveDrawInt = Math.max(7, Math.min(librarySize, Math.round(baseSeen)));

    // 6a. Land mana expectation & variance (with 1 free mulligan boosting T1-T3 land-drop reliability).
    const mulliganBonusDraws =
      turn <= 3 ? Math.round(MANA_HORIZON_V2_POLICY.freeMulliganLandBoost * (4 - turn)) : 0;
    const landDrawCount = Math.min(librarySize, effectiveDrawInt + mulliganBonusDraws);

    let expectedLands = 0;
    let landSecondMoment = 0;
    // Exact PMF of min(turn, LandsSeen)
    let prevTail = 1;
    for (let k = 1; k <= turn; k += 1) {
      const pool = k === 1 ? Math.min(librarySize, totalLands) : effectiveLandPoolFollowup;
      const tail = hypergeometricAtLeast(librarySize, pool, landDrawCount, k);
      const pExactPrev = Math.max(0, prevTail - tail);
      if (k > 1) {
        landSecondMoment += (k - 1) * (k - 1) * pExactPrev;
      }
      expectedLands += tail;
      prevTail = tail;
    }
    landSecondMoment += turn * turn * Math.max(0, prevTail);
    const landVar = Math.max(0.08, landSecondMoment - expectedLands * expectedLands);
    const landTempoScale = 1 - 0.24 * effectiveTappedShare;
    const landManaMean = expectedLands * landTempoScale;
    const landManaVar = landVar * landTempoScale * landTempoScale;

    // 6b. Fast mana lands & scaling lands contribution (mean + variance).
    let fastLandMean = 0;
    let fastLandVar = 0;
    for (const fl of fastLands) {
      const dCount =
        fl.kind === "pregame" ? Math.min(librarySize, 7 + mulliganBonusDraws) : effectiveDrawInt;
      const pAccess = hypergeometricAtLeast(librarySize, fl.quantity, dCount, 1) * fl.reliability;
      const bonus = fl.extraManaByTurn(turn);
      if (bonus <= 0) continue;
      fastLandMean += pAccess * bonus;
      fastLandVar += pAccess * (1 - pAccess) * bonus * bonus;
    }

    // 6c. Nonland producers: chained against PRIOR turn's available mana distribution P(M_{T-1} >= mv)!
    //     This is the key separation of Turn Number vs Available Mana:
    //     If T1 has P(M_1 >= 2) = 0.40 via Mox/Sol Ring/Tomb, then 2-MV ramp can ALREADY be deployed on T1 for T2 mana!
    let producerMean = 0;
    let producerVar = 0;
    const prevDrawInt =
      turn > 1 ? Math.max(7, Math.min(librarySize, Math.round(prevSnap!.effectiveSeenCards))) : 0;

    // Provisional current-turn baseline mana (lands + 0-MV + prior deployed) for same-turn rituals & positive-net rocks.
    const provisionalSameTurnMana = landManaMean + fastLandMean;

    for (const pr of producers) {
      const reliability = pr.oneShot ? 0.72 : pr.effectiveMv <= 1 ? 0.9 : 0.8;
      if (pr.isZeroMvPermanent) {
        // 0-MV permanent rock (Moxen, Paradise Mantle): usable immediately on T1+!
        const pDraw =
          pr.zone === "command"
            ? 1
            : hypergeometricAtLeast(librarySize, pr.quantity, effectiveDrawInt, 1);
        const p = pDraw * reliability;
        producerMean += p * pr.netMana;
        producerVar += p * (1 - p) * pr.netMana * pr.netMana;
        continue;
      }

      if (pr.oneShot) {
        // One-shot ritual / Petal / Spirit Guide: usable on Turn `turn` if this turn can pay `effectiveMv`.
        const sameTurnGain = Math.max(0, pr.netMana - pr.effectiveMv);
        if (sameTurnGain <= 0) continue;
        const pCanPay =
          pr.effectiveMv === 0
            ? 1
            : prevSnap
              ? clamp01(normalCdf((provisionalSameTurnMana - (pr.effectiveMv - 0.3)) / 0.85))
              : pr.effectiveMv <= 1
                ? clamp01(landManaMean)
                : 0.15;
        const pDraw =
          pr.zone === "command"
            ? 1
            : hypergeometricAtLeast(librarySize, pr.quantity, effectiveDrawInt, 1);
        const p = pDraw * pCanPay * reliability;
        producerMean += p * sameTurnGain;
        producerVar += p * (1 - p) * sameTurnGain * sameTurnGain;
        continue;
      }

      // Recurring producer with MV >= 1:
      // Deployed on a prior turn if P(M_{turn-1} >= effectiveMv) allows it!
      const pDeployPrior =
        turn <= 1
          ? 0
          : pr.zone === "command"
            ? cdfAt(prevSnap!, pr.effectiveMv)
            : hypergeometricAtLeast(librarySize, pr.quantity, prevDrawInt, 1) *
              cdfAt(prevSnap!, pr.effectiveMv);

      // Immediate same-turn net gain if positive-net non-summoning-sick (Sol Ring, Mana Vault, Grim Monolith)
      const isPositiveNetImmediate = pr.netMana > pr.effectiveMv && !pr.isCreatureNoHaste;
      let pSameTurnOnly = 0;
      const sameTurnNet = Math.max(0, pr.netMana - pr.effectiveMv);
      if (isPositiveNetImmediate && sameTurnNet > 0) {
        const pPayNow =
          pr.effectiveMv <= 1
            ? clamp01(normalCdf((provisionalSameTurnMana - 0.65) / 0.65))
            : prevSnap
              ? cdfAt(prevSnap, pr.effectiveMv - 0.8)
              : 0.1;
        const pDrawNow =
          pr.zone === "command"
            ? 1
            : hypergeometricAtLeast(librarySize, pr.quantity, effectiveDrawInt, 1);
        pSameTurnOnly = Math.max(0, pDrawNow * pPayNow - pDeployPrior);
      }

      const effPrior = pDeployPrior * reliability;
      const effSame = pSameTurnOnly * reliability;
      const meanContrib = effPrior * pr.netMana + effSame * sameTurnNet;
      producerMean += meanContrib;
      producerVar +=
        effPrior * (1 - effPrior) * pr.netMana * pr.netMana +
        effSame * (1 - effSame) * sameTurnNet * sameTurnNet;
    }

    const cappedProducerMean = Math.min(turn * 3.8, producerMean);
    const expectedMana = Math.max(0.2, landManaMean + fastLandMean + cappedProducerMean);
    const manaStdDev = Math.sqrt(Math.max(0.18, landManaVar + fastLandVar + producerVar * 0.85));

    // 6d. Mana-gated draw & selection velocity earned on THIS turn (feeding into Turn T+1 seen cards!).
    const currentSnap: TurnManaSnapshot = {
      turn,
      effectiveDrawnCards: round4(baseDrawn),
      effectiveSeenCards: round4(baseSeen),
      expectedMana: round4(expectedMana),
      manaStdDev: round4(manaStdDev),
      burstManaP80: round4(expectedMana + 0.8416 * manaStdDev),
      floorManaP25: round4(Math.max(0, expectedMana - 0.6745 * manaStdDev)),
    };
    turns.push(currentSnap);

    // Accumulate mana-gated adjustment draws for subsequent turns (starts on T1!).
    let turnExtraDraw = 0;
    let turnExtraSeen = 0;
    for (const ds of drawSources) {
      const pPlayable = cdfAt(currentSnap, ds.effectiveMv);
      if (pPlayable < 0.05) continue;
      const pHave =
        ds.zone === "command"
          ? 1
          : hypergeometricAtLeast(librarySize, ds.quantity, effectiveDrawInt, 1);
      // Repeatable engines contribute per turn once online; one-shots amortize over turns 1..6.
      const cadenceWeight = ds.repeatable ? 0.55 : 0.22;
      const weight = pHave * pPlayable * cadenceWeight;
      turnExtraDraw += weight * ds.drawCardsPerActivation;
      turnExtraSeen += weight * ds.extraSeenDepth;
    }
    // Cap per-turn extra velocity so extreme draw decks remain realistic without runaway library exhaustion.
    cumExtraDraws = Math.min(18, cumExtraDraws + Math.min(2.6, turnExtraDraw));
    cumExtraSeen = Math.min(12, cumExtraSeen + Math.min(1.8, turnExtraSeen));
  }

  const probManaAtLeast = (turn: number, requiredMana: number): number => {
    if (requiredMana <= 0) return 1;
    const clampedTurn = Math.max(1, Math.min(MANA_HORIZON_V2_POLICY.maxTurn, Math.round(turn)));
    return round4(cdfAt(turns[clampedTurn - 1], requiredMana));
  };

  const earliestManaTurn = (requiredMana: number): number | null => {
    if (requiredMana <= 0) return 1;
    for (const snap of turns) {
      if (cdfAt(snap, requiredMana) >= 0.25) return snap.turn;
    }
    return null;
  };

  const typicalManaTurn = (requiredMana: number): number | null => {
    if (requiredMana <= 0) return 1;
    for (const snap of turns) {
      if (cdfAt(snap, requiredMana) >= 0.5) return snap.turn;
    }
    return null;
  };

  // Compute split-safe, outlier-resilient trimmed curve MV (resilient to a few extreme MV=10-16 fodder/reanimation targets,
  // while adding realistic minimum X investment to {X} spells so X-spell tribal decks don't read as 1-MV cEDH curves).
  const nonlandCurveMvs: number[] = [];
  for (const fact of basic.cardFacts) {
    if (!["main", "command"].includes(fact.zone)) continue;
    if (fact.faces[0]?.cardTypes.includes("Land")) continue;
    const baseMv = getCurveDisplayCost(fact).manaValue;
    const xCount = ((fact.faces[0]?.manaCost ?? "").match(/\{X\}/gi) ?? []).length;
    const adjustedBase = xCount > 0 ? baseMv + 1.5 * Math.min(2, xCount) : baseMv;
    const curveMv = isFreeAlternativeCostCard(fact) ? Math.min(adjustedBase, 1.0) : adjustedBase;
    for (let q = 0; q < fact.quantity; q += 1) nonlandCurveMvs.push(curveMv);
  }
  nonlandCurveMvs.sort((a, b) => a - b);
  const medianNonlandMv =
    nonlandCurveMvs.length > 0
      ? nonlandCurveMvs[Math.floor(nonlandCurveMvs.length / 2)]
      : 3.5;
  const trimCount = Math.max(1, Math.ceil(nonlandCurveMvs.length * 0.85));
  const trimmed85Mv =
    nonlandCurveMvs.length > 0
      ? nonlandCurveMvs.slice(0, trimCount).reduce((s, v) => s + v, 0) / trimCount
      : 3.5;
  const effectiveCurveMv = round4(0.65 * trimmed85Mv + 0.35 * medianNonlandMv);

  return {
    policyVersion: MANA_HORIZON_V2_POLICY.version,
    librarySize,
    totalLands,
    effectiveTappedShare: round4(effectiveTappedShare),
    fastManaCount,
    fastManaWeightedScore: round4(fastManaWeightedScore),
    scalingMultiManaLandCount,
    effectiveCurveMv,
    medianNonlandMv: round4(medianNonlandMv),
    turns,
    probManaAtLeast,
    earliestManaTurn,
    typicalManaTurn,
  };
}
