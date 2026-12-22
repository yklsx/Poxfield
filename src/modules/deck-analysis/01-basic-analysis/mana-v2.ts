import { z } from "zod";
import {
  MANA_COLORS,
  MANA_COLOR_BITS,
  calculateLandReadiness,
  hypergeometricAtLeast,
  type ManaColor,
} from "@/lib/tier0/mana";
import type { NodeManifest, ResolvedDeckSnapshot, SnapshotCard } from "@/lib/workflow/contracts";

export const D12_MANA_V2_MANIFEST: NodeManifest = {
  nodeId: "D-12",
  version: "2.2.0",
  kind: "deterministic",
  responsibility:
    "Calculate MDFC-aware, weighted tapped-land & probabilistic untapper-adjusted, fetchland color-fixing, discrete producer-aware, early-draw-assisted, self-alternative-cost, dual-door Split/Room pipDemand, CR 709.4/709.3a dual MV, and M1 free-mulligan weighted opening-mana profiles.",
  inputSchema: "ResolvedDeckSnapshot@1 + ManaPolicyV2@1",
  outputSchema: "ManaAnalysisV2@2",
  dependencies: ["I-04"],
  cachePolicy: "snapshot-hash + mana-v2-version + policy-version",
  timeoutMs: 10_000,
  failurePolicy: "abort-workflow",
  owner: "basic-analysis",
};

type ColorRecord = Record<ManaColor, number>;
const colorRecordSchema = z.strictObject({
  W: z.number(),
  U: z.number(),
  B: z.number(),
  R: z.number(),
  G: z.number(),
  C: z.number(),
});

export const situationalCostExampleSchema = z.strictObject({
  label: z.string().min(1),
  assumedUnits: z.number().int().nonnegative(),
  effectiveManaValue: z.number().nonnegative(),
  effectiveManaCostLabel: z.string().min(1),
  targetTurn: z.number().int().positive(),
  producerAwareProbability: z.number().min(0).max(1),
});

export const situationalCostSchema = z.strictObject({
  kind: z.enum([
    "battlefield-creatures",
    "battlefield-permanents",
    "controller-permanents",
    "graveyard-cards",
    "opponents-count",
    "commander-casts",
    "conditional-fixed",
  ]),
  scope: z.enum(["all-players", "controller", "opponents"]),
  printedManaValue: z.number().nonnegative(),
  minColoredMana: z.number().int().nonnegative(),
  reductionPerUnit: z.number().int().positive(),
  ruleSnippet: z.string().min(1),
  examples: z.array(situationalCostExampleSchema).min(2),
});
export type SituationalCostProfile = z.infer<typeof situationalCostSchema>;

export const conditionalFastManaWeightSchema = z.strictObject({
  oracleId: z.string().min(1),
  name: z.string().min(1),
  quantity: z.number().int().positive(),
  conditionKind: z.enum([
    "unconditional",
    "summoning-sick-dork",
    "one-shot-burst",
    "discard-land",
    "discard-hand",
    "exile-colored-card",
    "metalcraft-artifacts",
    "legendary-control",
    "tap-creature",
    "fast-mana-land",
    "pregame-land",
  ]),
  weight: z.number().min(0).max(1),
  supportCount: z.number().int().nonnegative(),
});
export type ConditionalFastManaWeight = z.infer<typeof conditionalFastManaWeightSchema>;

const openingManaMetricsSchema = z.strictObject({
  zeroLandProbability: z.number().min(0).max(1),
  zeroToOneLandProbability: z.number().min(0).max(1),
  underTwoManaProbability: z.number().min(0).max(1),
  keepableOpeningProbability: z.number().min(0).max(1),
});

export const openingManaProfileSchema = z.strictObject({
  librarySize: z.number().int().positive(),
  totalLandSources: z.number().int().nonnegative(),
  weightedFastManaSources: z.number().nonnegative(),
  effectiveOpeningManaSources: z.number().nonnegative(),
  conditionalFastMana: z.array(conditionalFastManaWeightSchema),
  landDiscardFrictionOracleIds: z.array(z.string().min(1)),
  raw7Card: openingManaMetricsSchema,
  withOneFreeMulligan: openingManaMetricsSchema,
});
export type OpeningManaProfile = z.infer<typeof openingManaProfileSchema>;

export const deckManaValueProfileSchema = z.strictObject({
  averageCastableNonlandMv: z.number().nonnegative(),
  averageRulesNonlandMv: z.number().nonnegative(),
  averageRulesAllCardsMv: z.number().nonnegative(),
  highRulesMvCardCount: z.number().int().nonnegative(),
  freeOrZeroManaSpentSpellCount: z.number().int().nonnegative(),
  caresAboutCardRulesMvOracleIds: z.array(z.string().min(1)),
  caresAboutSpellStackMvOracleIds: z.array(z.string().min(1)),
  caresAboutManaSpentOracleIds: z.array(z.string().min(1)),
});
export type DeckManaValueProfile = z.infer<typeof deckManaValueProfileSchema>;

export const manaAnalysisV2Schema = z.strictObject({
  schemaVersion: z.enum(["ManaAnalysisV2@1", "ManaAnalysisV2@2"]),
  policyVersion: z.string().min(1),
  model: z.enum(["land-only", "producer-aware"]),
  quantities: z.strictObject({
    frontLandCount: z.number().int().nonnegative(),
    mdfcBackLandCount: z.number().int().nonnegative(),
    totalLandSources: z.number().int().nonnegative(),
    alwaysTappedLands: z.number().int().nonnegative(),
    conditionalTappedLands: z.number().int().nonnegative(),
    untappedLands: z.number().int().nonnegative(),
    bounceLands: z.number().int().nonnegative(),
    fetchLands: z.number().int().nonnegative(),
    nonlandProducers: z.number().int().nonnegative(),
  }),
  pipDemand: colorRecordSchema,
  landSources: colorRecordSchema,
  producerSources: colorRecordSchema,
  landDrops: z.array(
    z.strictObject({ turn: z.number().int().positive(), probability: z.number().min(0).max(1) }),
  ),
  openingManaProfile: openingManaProfileSchema.optional(),
  manaValueProfile: deckManaValueProfileSchema.optional(),
  cards: z.array(
    z.strictObject({
      oracleId: z.string().min(1),
      name: z.string().min(1),
      zone: z.enum(["command", "main"]),
      quantity: z.number().int().positive(),
      isMdfcSpellAndLand: z.boolean(),
      rulesManaValue: z.number().nonnegative().optional(),
      spellStackManaValue: z.number().nonnegative().optional(),
      spellStackManaValueMax: z.number().nonnegative().optional(),
      castableManaValue: z.number().nonnegative().optional(),
      effectiveManaSpentFloor: z.number().nonnegative().optional(),
      targetTurn: z.number().int().positive(),
      landOnlyOnCurve: z.number().min(0).max(1),
      tappedAdjustedOnCurve: z.number().min(0).max(1),
      producerAwareOnCurve: z.number().min(0).max(1),
      landOnlyTimeline: z.array(z.number().min(0).max(1)).optional(),
      tappedAdjustedTimeline: z.array(z.number().min(0).max(1)).optional(),
      producerAwareTimeline: z.array(z.number().min(0).max(1)),
      situationalCost: situationalCostSchema.optional(),
    }),
  ),
});

export type ManaAnalysisV2 = z.infer<typeof manaAnalysisV2Schema>;

export type ManaProducerInput = {
  oracleId: string;
  zone: "command" | "main";
  quantity: number;
  manaValue: number;
  manaCost: string | null;
  isCreature: boolean;
  hasHaste: boolean;
  producedColors: ManaColor[];
  netManaAmount: number;
  consumesSource: boolean;
};

export type ManaEntryUntapperHint = {
  oracleId: string;
  selectorKind: "land" | "gate";
};

export type ManaCostReductionInput = {
  oracleId: string;
  quantity: number;
  manaValue: number;
  genericAmount: number;
  matchingOracleIds: readonly string[];
};

export type ManaBattlefieldColorFixerInput = {
  oracleId: string;
  quantity: number;
  manaValue: number;
  grantedColors: readonly ManaColor[];
};

export type ManaEarlyDrawInput = {
  oracleId: string;
  zone: "command" | "main";
  quantity: number;
  manaValue: number;
  repeatable: boolean;
  /** Effective turn when this draw source actually starts yielding cards (e.g. Saga chapter II -> MV+1; Spree mode -> MV + mode cost). Defaults to max(1, ceil(manaValue)). */
  readyTurn?: number;
  /** For one-shot draw (repeatable=false): estimated cards drawn (1 = cantrip, >=2 = burst draw). Defaults to 1. */
  expectedOneShotCards?: number;
  /** Explicit hand-mode mana payment. Zero is payable without a land. */
  activationMana?: number;
  /** A cycled land cannot also be played in the same land-drop simulation. */
  consumesLandOption?: boolean;
};

function isBounceLand(card: SnapshotCard): boolean {
  const text = card.faceData[0]?.oracleText ?? card.oracleText ?? "";
  return /\breturn a land you control to its owner['’]s hand\b/i.test(text);
}

function emptyColors(): ColorRecord {
  return { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
}

function isFrontLand(card: SnapshotCard): boolean {
  const frontType = card.faceData[0]?.typeLine ?? card.typeLine.split("//")[0];
  return /\bLand\b/.test(frontType.split("—")[0]);
}

function isMdfcBackLand(card: SnapshotCard): boolean {
  return (
    card.layout === "modal_dfc" &&
    !isFrontLand(card) &&
    card.faceData.slice(1).some((f) => /\bLand\b/.test(f.typeLine.split("—")[0]))
  );
}

function getLandFace(card: SnapshotCard) {
  if (isMdfcBackLand(card)) {
    return (
      card.faceData.slice(1).find((f) => /\bLand\b/.test(f.typeLine.split("—")[0])) ??
      card.faceData[0]
    );
  }
  return card.faceData[0];
}

export type CastableCostInput = {
  layout?: string;
  manaValue: number;
  manaCost?: string | null;
  oracleText?: string | null;
  faces?: ReadonlyArray<{
    manaCost?: string | null;
    oracleText?: string | null;
    typeLine?: string;
    cardTypes?: readonly string[];
  }>;
  faceData?: ReadonlyArray<{
    manaCost?: string | null;
    oracleText?: string | null;
    typeLine?: string;
  }>;
};

export type EffectiveCastableCost = {
  manaCost: string | null;
  manaValue: number;
  source: "front" | "split-cheapest-face" | "impending" | "x-spell-floor" | "spree-min-mode";
};

function extractMinSpreeModeCost(rawText: string): { cost: string; mv: number } | null {
  if (!/(?:^|\n)\s*Spree\b/i.test(rawText)) return null;
  let best: { cost: string; mv: number } | null = null;
  for (const line of rawText.split(/\r?\n/)) {
    const m = /^\s*\+\s*((?:\{[^}]+\})+)\s*[—–-]/i.exec(line);
    if (!m) continue;
    const cost = m[1];
    const mv = computeManaCostMv(cost);
    if (!best || mv < best.mv) {
      best = { cost, mv };
    }
  }
  return best;
}

export function computeManaCostMv(cost: string | null | undefined): number {
  if (!cost) return 0;
  const symbols = cost.match(/\{([^}]+)\}/g) ?? [];
  let mv = 0;
  for (const wrapped of symbols) {
    const inner = wrapped.slice(1, -1).toUpperCase();
    if (inner === "X" || inner === "Y" || inner === "Z" || inner === "T" || inner === "Q") continue;
    if (/^\d+$/.test(inner)) {
      mv += Number(inner);
    } else if (/^2\/[WUBRG]$/.test(inner)) {
      mv += 2;
    } else {
      mv += 1;
    }
  }
  return mv;
}

/**
 * Determine the realistic on-curve castable mana cost & MV of a nonland spell under official MTG rules:
 * - Split / Room cards (CR 709.3a): cast ONE chosen half (cheapest from-hand castable face, excluding Aftermath back halves).
 * - Impending cards (CR 702.176a): castable on-curve for the printed Impending cost when cheaper than normal MV.
 * - `{X}` spells whose effect requires a non-zero X (e.g., Finale of Promise targeting MV <= X instant/sorcery):
 *   enforce X >= 1 (or the deck's minimum matching spell MV when provided) instead of an impossible X=0 T2 cast target.
 */
export function getEffectiveCastableCost(
  card: CastableCostInput,
  context?: { minInstantOrSorceryMv?: number },
): EffectiveCastableCost {
  const rawFaces = card.faceData ?? card.faces ?? [];
  const frontCost = rawFaces[0]?.manaCost ?? card.manaCost ?? null;
  const frontText = stripManaReminder(rawFaces[0]?.oracleText ?? card.oracleText ?? "");

  let bestCost: string | null = frontCost;
  let bestMv = card.manaValue;
  let source: EffectiveCastableCost["source"] = "front";

  // 1. Split / Room cards (CR 709.3a): player casts a single half, never paying the combined sum of both halves.
  if (card.layout === "split" && rawFaces.length >= 2) {
    let minFaceMv = Number.POSITIVE_INFINITY;
    let minFaceCost: string | null = null;
    for (let idx = 0; idx < rawFaces.length; idx += 1) {
      const face = rawFaces[idx];
      if (!face.manaCost) continue;
      // Aftermath back half can only be cast from the graveyard, not from hand.
      if (idx > 0 && /^\s*Aftermath\b/i.test(face.oracleText ?? "")) continue;
      const faceMv = computeManaCostMv(face.manaCost);
      if (faceMv < minFaceMv) {
        minFaceMv = faceMv;
        minFaceCost = face.manaCost;
      }
    }
    if (Number.isFinite(minFaceMv) && minFaceCost !== null) {
      bestCost = minFaceCost;
      bestMv = minFaceMv;
      source = "split-cheapest-face";
    }
  }

  // 2. Impending (CR 702.176a): permanent enters immediately as an enchantment with its ETB effect at the Impending cost.
  const impendingMatch = /\bimpending\s+\d+\s*[—–-]\s*((?:\{[^}]+\})+)/i.exec(frontText);
  if (impendingMatch) {
    const impCost = impendingMatch[1];
    const impMv = computeManaCostMv(impCost);
    if (impMv < bestMv) {
      bestCost = impCost;
      bestMv = impMv;
      source = "impending";
    }
  }

  // 3. Spree (CR 702.172a): casting a Spree spell strictly requires choosing at least one mode and paying its `+ {cost}`.
  const rawFrontMultiline = rawFaces[0]?.oracleText ?? card.oracleText ?? "";
  const minSpree = extractMinSpreeModeCost(rawFrontMultiline);
  if (minSpree && bestCost) {
    bestCost = `${bestCost}${minSpree.cost}`;
    bestMv = computeManaCostMv(bestCost);
    source = "spree-min-mode";
  }

  // 4. `{X}` spells that require X >= 1 to function meaningfully on curve (e.g., Finale of Promise, X burn/draw/token spells).
  if (bestCost && /\{X\}/i.test(bestCost)) {
    const xCount = (bestCost.match(/\{X\}/gi) ?? []).length;
    const targetsInstantSorceryX =
      /\b(?:instant|sorcery)\b[^.\n]*\bmana\s+value\s+x\s+or\s+less\b/i.test(frontText);
    const requiresPositiveX =
      targetsInstantSorceryX ||
      /\b(?:deals?\s+x\s+damage|draw\s+x\s+cards?|create\s+x\b|x\s+\+1\/\+1\s+counters|mills?\s+x\s+cards?|loses?\s+x\s+life|mana\s+value\s+x\s+or\s+less|copy\s+[^.\n]*\bx\s+times)\b/i.test(
        frontText,
      );
    if (requiresPositiveX) {
      const minX =
        targetsInstantSorceryX && context?.minInstantOrSorceryMv !== undefined
          ? Math.max(1, context.minInstantOrSorceryMv)
          : 1;
      bestMv = Math.max(bestMv, computeManaCostMv(bestCost) + minX * xCount);
      source = "x-spell-floor";
    }
  }

  return { manaCost: bestCost, manaValue: Math.max(0, bestMv), source };
}

export type ThreeTierManaValues = {
  /** Tier 1 (CR 709.4 / 715.4 / 712.8a): Card's official MV in non-stack zones (Library/Hand/GY/Exile). */
  rulesManaValue: number;
  /** Tier 2 (CR 202.3 / 709.3b / 715.3 / 718.3b): Spell's minimum MV on the stack when cast (unaffected by cost reduction / Delve / Impending / free alt-cost). */
  spellStackManaValue: number;
  /** Tier 2 max (for multi-face Split/Room/Fuse/Adventure/MDFC/Prototype offering multiple stack MVs). */
  spellStackManaValueMax: number;
  /** Tier 3 (CR 601.2f / 118): Minimum realistic mana actually spent to cast (0 for free alt-cost; colored floor for Delve/Affinity/cost reduction; cheapest door/Impending/Evoke). */
  effectiveManaSpentFloor: number;
  /** True when the spell can be cast spending 0 mana (relevant to Lavinia / Roiling Vortex / Vexing Bauble). */
  canCastForZeroManaSpent: boolean;
};

/**
 * Compute all three MTG Comprehensive Rules mana-value tiers for a nonland card:
 * 1. `rulesManaValue` (non-stack card MV: Elminster -3, Yuriko, Calibrated Blast, Sevinne's Reclamation)
 * 2. `spellStackManaValue` (on-stack spell MV: Up the Beanstalk, Vial Smasher, Cascade, Counterbalance)
 * 3. `effectiveManaSpentFloor` (actual mana spent: curve, Prossh/Verazol/Converge, Lavinia/Roiling Vortex/Vexing Bauble)
 */
export function computeThreeTierManaValues(
  card: CastableCostInput,
  opts?: { situationalMinColoredMana?: number },
): ThreeTierManaValues {
  const rawFaces = card.faceData ?? card.faces ?? [];
  const frontCost = rawFaces[0]?.manaCost ?? card.manaCost ?? null;
  const fullText =
    rawFaces.map((f) => stripManaReminder(f.oracleText ?? "")).join("\n") ||
    stripManaReminder(card.oracleText ?? "");

  // --- Tier 1: Non-stack Card Rules MV (CR 709.4 / 715.4 / 712.8a) ---
  let rulesManaValue = Math.max(0, card.manaValue);
  if (card.layout === "split" && rawFaces.length >= 2) {
    const faceSum = rawFaces.reduce((s, f) => s + computeManaCostMv(f.manaCost), 0);
    rulesManaValue = Math.max(rulesManaValue, faceSum);
  } else if (card.layout === "adventure" && rawFaces.length >= 2 && rawFaces[0]?.manaCost) {
    // CR 715.4: In every zone except the stack, an adventurer card has only its main (front) characteristics.
    rulesManaValue = computeManaCostMv(rawFaces[0].manaCost);
  } else if (card.layout === "modal_dfc" && rawFaces.length >= 2 && rawFaces[0]?.manaCost) {
    // CR 712.8a: While not on the stack or battlefield, an MDFC has only its front face characteristics.
    rulesManaValue = computeManaCostMv(rawFaces[0].manaCost);
  }

  // --- Tier 2: On-Stack Spell MV (CR 202.3 / 709.3b / 715.3 / 712.8f / 718.3b) ---
  // Note: Cost reductions, Delve, Affinity, Impending (CR 702.176), Evoke, and free alt-costs DO NOT change spell stack MV!
  let spellStackMin = rulesManaValue;
  let spellStackMax = rulesManaValue;

  if (card.layout === "split" && rawFaces.length >= 2) {
    const castableMvs = rawFaces
      .filter((f) => Boolean(f.manaCost))
      .map((f) => computeManaCostMv(f.manaCost));
    if (castableMvs.length > 0) {
      spellStackMin = Math.min(...castableMvs);
      const hasFuse = /\bfuse\b/i.test(fullText);
      spellStackMax = hasFuse ? rulesManaValue : Math.max(...castableMvs);
    }
  } else if (card.layout === "adventure" && rawFaces.length >= 2) {
    const faceMvs = rawFaces
      .filter((f) => Boolean(f.manaCost))
      .map((f) => computeManaCostMv(f.manaCost));
    if (faceMvs.length > 0) {
      spellStackMin = Math.min(...faceMvs);
      spellStackMax = Math.max(...faceMvs);
    }
  } else if (card.layout === "modal_dfc" && rawFaces.length >= 2) {
    const nonlandFaceMvs = rawFaces
      .filter((f) => Boolean(f.manaCost) && !/\bLand\b/.test((f.typeLine ?? "").split("—")[0]))
      .map((f) => computeManaCostMv(f.manaCost));
    if (nonlandFaceMvs.length > 0) {
      spellStackMin = Math.min(...nonlandFaceMvs);
      spellStackMax = Math.max(...nonlandFaceMvs);
    }
  } else {
    // CR 718.3b: Prototype is a unique alternative characteristic set that actually changes the spell's MV on the stack.
    const protoMatch = /\bprototype\s+((?:\{[^}]+\})+)/i.exec(fullText);
    if (protoMatch) {
      const protoMv = computeManaCostMv(protoMatch[1]);
      spellStackMin = Math.min(spellStackMin, protoMv);
      spellStackMax = Math.max(spellStackMax, rulesManaValue);
    }
  }

  // --- Tier 3: Actual Minimum Mana Spent Floor (CR 601.2f / 118) ---
  const isFreeAltCost =
    (frontCost ?? "").trim() === "{0}" ||
    /^(?:\{[WUBRGC]\/P\})+$/i.test((frontCost ?? "").trim()) ||
    /\byou\s+may\s+cast\s+this\s+spell\s+without\s+paying\s+its\s+mana\s+cost\b/i.test(fullText) ||
    /\byou\s+may\s+(?:pay\s+(?:0|\{0\}|1\s+life)|exile\s+(?:a|an|one|two)\s+[a-z]+\s+cards?\s+from\s+your\s+hand|discard\s+[^.\n]+|sacrifice\s+[^.\n]+)\b[^.\n]*\brather\s+than\s+pay(?:ing)?\s+this\s+spell['’]s\s+mana\s+cost\b/i.test(
      fullText,
    );

  let spentFloor = isFreeAltCost
    ? 0
    : Math.min(spellStackMin, getEffectiveCastableCost(card).manaValue);

  const evokeMatch = /\bevoke\s+((?:\{[^}]+\})+)/i.exec(fullText);
  if (evokeMatch) {
    spentFloor = Math.min(spentFloor, computeManaCostMv(evokeMatch[1]));
  }
  const impendingMatch = /\bimpending\s+\d+\s*[—–-]\s*((?:\{[^}]+\})+)/i.exec(fullText);
  if (impendingMatch) {
    spentFloor = Math.min(spentFloor, computeManaCostMv(impendingMatch[1]));
  }
  if (typeof opts?.situationalMinColoredMana === "number") {
    spentFloor = Math.min(spentFloor, Math.max(0, opts.situationalMinColoredMana));
  }

  return {
    rulesManaValue: Math.max(0, rulesManaValue),
    spellStackManaValue: Math.max(0, spellStackMin),
    spellStackManaValueMax: Math.max(0, spellStackMax),
    effectiveManaSpentFloor: Math.max(0, spentFloor),
    canCastForZeroManaSpent: spentFloor === 0,
  };
}

export type CurveDisplayCost = {
  manaCost: string | null;
  manaValue: number;
  source: "front" | "split-cheapest-face";
  impendingCost: string | null;
};

/**
 * Determine the rules-accurate curve & roster display cost/MV of a nonland spell:
 * - Split / Room cards (CR 709.3a): cheapest from-hand castable face (excluding Aftermath back halves).
 * - `{X}` spells (CR 202.3e): strictly preserve printed MV with X = 0 (never inflate Roster/Curve MV).
 * - Impending spells (CR 702.176a): preserve printed MV & cost while surfacing the Impending alternative cost separately.
 */
export function getCurveDisplayCost(card: CastableCostInput): CurveDisplayCost {
  const rawFaces = card.faceData ?? card.faces ?? [];
  const frontCost = rawFaces[0]?.manaCost ?? card.manaCost ?? null;
  const frontText = stripManaReminder(rawFaces[0]?.oracleText ?? card.oracleText ?? "");

  const impendingMatch = /\bimpending\s+\d+\s*[—–-]\s*((?:\{[^}]+\})+)/i.exec(frontText);
  const impendingCost = impendingMatch ? impendingMatch[1] : null;

  if (card.layout === "split" && rawFaces.length >= 2) {
    let minFaceMv = Number.POSITIVE_INFINITY;
    let minFaceCost: string | null = null;
    for (let idx = 0; idx < rawFaces.length; idx += 1) {
      const face = rawFaces[idx];
      if (!face.manaCost) continue;
      if (idx > 0 && /^\s*Aftermath\b/i.test(face.oracleText ?? "")) continue;
      const faceMv = computeManaCostMv(face.manaCost);
      if (faceMv < minFaceMv) {
        minFaceMv = faceMv;
        minFaceCost = face.manaCost;
      }
    }
    if (Number.isFinite(minFaceMv) && minFaceCost !== null) {
      return {
        manaCost: minFaceCost,
        manaValue: Math.max(0, minFaceMv),
        source: "split-cheapest-face",
        impendingCost,
      };
    }
  }

  return {
    manaCost: frontCost,
    manaValue: Math.max(0, card.manaValue),
    source: "front",
    impendingCost,
  };
}

export type ParsedManaPipOption = {
  pips: number[];
  extraGeneric: number;
  manaValueDelta: number;
};

export type ParsedManaRequirements = {
  demand: ColorRecord;
  pipOptions: ParsedManaPipOption[];
  effectiveGeneric: number;
};

/**
 * Parse mana cost into exact pip requirements, treating Phyrexian `{C/P}` as optional
 * (0 mana pip when life can be paid, tracked in demand at 0.5) and `{2/C}` as `{C}` (saves 1 total mana vs MV 2)
 * or `{2}` generic (adds +1 extraGeneric relative to the colored branch).
 */
export function parseManaCostV2(cost: string | null): ParsedManaRequirements {
  const demand = emptyColors();
  let options: ParsedManaPipOption[] = [{ pips: [], extraGeneric: 0, manaValueDelta: 0 }];
  let effectiveGeneric = 0;

  const symbols = cost?.match(/\{([^}]+)\}/g) ?? [];
  for (const wrapped of symbols) {
    const sym = wrapped.slice(1, -1).toUpperCase();
    if (/^\d+$/.test(sym)) {
      effectiveGeneric += Number(sym);
      continue;
    }
    if (sym === "X" || sym === "Y" || sym === "Z") continue;

    const parts = sym.split("/");
    const colors = parts.filter((p): p is ManaColor => MANA_COLORS.includes(p as ManaColor));

    if (parts.length === 1 && colors.length === 1) {
      demand[colors[0]] += 1;
      options = options.map((o) => ({ ...o, pips: [...o.pips, MANA_COLOR_BITS[colors[0]]] }));
      continue;
    }

    if (colors.length === 1 && parts.includes("P")) {
      demand[colors[0]] += 0.5;
      const withPip = options.map((o) => ({ ...o, pips: [...o.pips, MANA_COLOR_BITS[colors[0]]] }));
      options = [...options, ...withPip];
      continue;
    }

    if (colors.length === 1 && parts.includes("2")) {
      demand[colors[0]] += 0.5;
      const bit = MANA_COLOR_BITS[colors[0]];
      const withPip = options.map((o) => ({
        pips: [...o.pips, bit],
        extraGeneric: o.extraGeneric,
        manaValueDelta: o.manaValueDelta - 1,
      }));
      const withGeneric = options.map((o) => ({
        pips: [...o.pips],
        extraGeneric: o.extraGeneric + 1,
        manaValueDelta: o.manaValueDelta,
      }));
      options = [...withPip, ...withGeneric];
      continue;
    }

    if (colors.length > 1) {
      let req = 0;
      for (const c of colors) {
        demand[c] += 1 / colors.length;
        req |= MANA_COLOR_BITS[c];
      }
      options = options.map((o) => ({ ...o, pips: [...o.pips, req] }));
    }
  }

  const unique = new Map<string, ParsedManaPipOption>();
  for (const opt of options) {
    const sorted = [...opt.pips].sort((a, b) => a - b);
    const key = `${sorted.join(",")}|${opt.extraGeneric}`;
    if (!unique.has(key)) {
      unique.set(key, {
        pips: sorted,
        extraGeneric: opt.extraGeneric,
        manaValueDelta: opt.manaValueDelta,
      });
    }
    if (unique.size >= 16) break;
  }

  return { demand, pipOptions: [...unique.values()], effectiveGeneric };
}

type EntrySpeed = "untapped" | "always-tapped" | "conditional-tapped";

type LandEntryProfile = {
  speed: EntrySpeed;
  /** Expected probability that this land enters tapped in a 4-player 40-life Commander pod. */
  tappedWeight: number;
  isGate: boolean;
};

function isFetchLand(card: SnapshotCard): boolean {
  const text = card.faceData[0]?.oracleText ?? card.oracleText ?? "";
  return (
    /search your library for an? .*?(?:Plains|Island|Swamp|Mountain|Forest|basic land)/i.test(
      text,
    ) && card.producedMana.length === 0
  );
}

/**
 * Classify a land's INHERENT entry speed from the actual land face (handling MDFC back faces,
 * "reveal an", "enter tapped", sentence-scoped conditions, multiplayer Crowd Lands, and Shock/Bolt lands).
 * Untappers (e.g. Spelunking, Gond Gate) do NOT mutate inherent counts; they discount tapped weight probabilistically.
 */
function classifyLandEntryProfile(card: SnapshotCard): LandEntryProfile {
  const landFace = getLandFace(card);
  const rawText = landFace?.oracleText ?? card.oracleText ?? "";
  const typeLine = (landFace?.typeLine ?? card.typeLine).toLowerCase();
  const isGate = /\bgate\b/.test(typeLine);

  // Split into sentence-level clauses so an unrelated later sentence (e.g. Gateway Plaza's "sacrifice it unless you pay {1}")
  // never falsely turns an unconditional tapped land into conditional-tapped.
  const sentences = rawText
    .split(/(?<=[.!?])\s+|\r?\n/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  const tappedSentenceIndices: number[] = [];
  for (let i = 0; i < sentences.length; i += 1) {
    const s = sentences[i];
    if (
      /\benter(?:s)?(?:\s+the\s+battlefield)?\s+tapped\b/.test(s) ||
      (isFetchLand(card) && /\bonto\s+the\s+battlefield\s+tapped\b/.test(s))
    ) {
      tappedSentenceIndices.push(i);
    }
  }

  if (tappedSentenceIndices.length === 0) {
    return { speed: "untapped", tappedWeight: 0, isGate };
  }

  // Combine the tapped sentence with an immediately preceding setup sentence ("if you don't"/"otherwise")
  // or an immediately following conditional untap sentence (e.g. Fabled Passage: "Then if you control four or more lands, untap that land.").
  const relevantClauses = tappedSentenceIndices
    .map((idx) => {
      const cur = sentences[idx];
      const prev = idx > 0 && /^(?:if you don't|otherwise)\b/.test(cur) ? sentences[idx - 1] : "";
      const next =
        idx + 1 < sentences.length && /\buntap\s+that\s+land\b/.test(sentences[idx + 1])
          ? sentences[idx + 1]
          : "";
      return `${prev} ${cur} ${next}`.trim();
    })
    .join(" ");

  // Multiplayer Crowd / Battlebond lands ("unless you have two or more opponents") enter untapped in virtually all 4-player Commander turns.
  if (/\btwo\s+or\s+more\s+opponents\b/.test(relevantClauses)) {
    return { speed: "untapped", tappedWeight: 0, isGate };
  }

  // Shock / Bolt lands & Bolt MDFCs ("you may pay 2/3 life"): player-controlled untapped entry in 40-life Commander.
  if (
    /\byou\s+may\s+pay\s+\d+\s+life\b|\bunless\s+you\s+pay\s+\d+\s+life\b/.test(relevantClauses)
  ) {
    return { speed: "conditional-tapped", tappedWeight: 0.1, isGate };
  }

  // Check / Battle / Fast / Slow / Reveal (Snarl: "reveal a/an ...") / Untap-on-condition lands.
  if (
    /\bunless\b|\bif\s+you\s+control\b|\breveal\s+an?\b|\buntap\s+that\s+land\b/.test(
      relevantClauses,
    )
  ) {
    return { speed: "conditional-tapped", tappedWeight: 0.45, isGate };
  }

  return { speed: "always-tapped", tappedWeight: 1.0, isGate };
}

export function isAlwaysTappedLandCard(card: SnapshotCard): boolean {
  if (!isFrontLand(card) && !isMdfcBackLand(card)) return false;
  return classifyLandEntryProfile(card).speed === "always-tapped";
}

type FetchableLandTarget = {
  oracleId: string;
  quantity: number;
  subtypes: Set<string>;
  isBasic: boolean;
  colorMask: number;
};

function fetchableTargetsAndMask(
  card: SnapshotCard,
  fetchableTargets: readonly FetchableLandTarget[],
  wastesCount: number,
): { mask: number; targetCount: number; matchedOracleIds: string[] } {
  const text = card.faceData[0]?.oracleText ?? card.oracleText ?? "";
  const basicMap: Array<[RegExp, string]> = [
    [/\bPlains\b/i, "Plains"],
    [/\bIsland\b/i, "Island"],
    [/\bSwamp\b/i, "Swamp"],
    [/\bMountain\b/i, "Mountain"],
    [/\bForest\b/i, "Forest"],
  ];

  const requestedSubtypes = new Set<string>();
  for (const [regex, subtype] of basicMap) {
    if (regex.test(text)) requestedSubtypes.add(subtype);
  }
  const searchesBasicLand = /\bbasic land\b/i.test(text);
  const searchesBasicLandType = /\bbasic land type\b/i.test(text);
  const requiresBasicSubtype = /\bbasic\s+(?:Plains|Island|Swamp|Mountain|Forest)\b/i.test(text);

  let mask = 0;
  let targetCount = 0;
  const matchedOracleIds: string[] = [];
  for (const target of fetchableTargets) {
    if (target.oracleId === card.oracleId) continue;
    let matches = false;
    if (searchesBasicLand && !searchesBasicLandType) {
      matches = target.isBasic;
    } else if (searchesBasicLandType) {
      matches = [...target.subtypes].some(
        (s) =>
          s === "Plains" || s === "Island" || s === "Swamp" || s === "Mountain" || s === "Forest",
      );
    }
    if (!matches && requestedSubtypes.size > 0) {
      if (!requiresBasicSubtype || target.isBasic) {
        for (const req of requestedSubtypes) {
          if (target.subtypes.has(req)) {
            matches = true;
            break;
          }
        }
      }
    }
    if (matches) {
      // A fetchland fetching a dual/shock/triome/surveil land supplies ALL colors that land can produce (color-fixing bitmask union).
      mask |= target.colorMask;
      targetCount += target.quantity;
      matchedOracleIds.push(target.oracleId);
    }
  }

  if (searchesBasicLand && !searchesBasicLandType && wastesCount > 0) {
    mask |= MANA_COLOR_BITS.C;
  }

  return { mask, targetCount, matchedOracleIds };
}

function landColorMask(card: SnapshotCard, identity: Set<string>, deckLandColorsMask = 0): number {
  let mask = 0;
  for (const c of card.producedMana) {
    if (MANA_COLORS.includes(c as ManaColor) && (c === "C" || identity.has(c))) {
      mask |= MANA_COLOR_BITS[c as ManaColor];
    }
  }
  if (mask === 0 && !isFetchLand(card)) {
    const landFace = getLandFace(card);
    const text = landFace?.oracleText ?? card.oracleText ?? "";
    if (
      /\bchoose\s+a\s+basic\s+land\s+type\b|\badd\s+one\s+mana\s+of\s+any\s+color\b/i.test(text)
    ) {
      for (const c of identity) {
        if (MANA_COLORS.includes(c as ManaColor)) mask |= MANA_COLOR_BITS[c as ManaColor];
      }
      if (mask === 0) mask = MANA_COLOR_BITS.C;
    } else if (/\bcopy\s+of\s+any\s+land\b/i.test(text)) {
      mask = deckLandColorsMask || MANA_COLOR_BITS.C;
    }
  }
  return mask;
}

const COLOR_WORD_TO_CODE: Readonly<Record<string, ManaColor>> = {
  white: "W",
  blue: "U",
  black: "B",
  red: "R",
  green: "G",
};

type SelfAlternativeCostMode =
  | { kind: "pitch-cards"; color: ManaColor; count: number; targetTurn: number }
  | { kind: "commander-controlled"; targetTurn: number }
  | { kind: "sacrifice-creature"; color: ManaColor | null; targetTurn: number };

function detectSelfAlternativeCost(
  card: SnapshotCard,
  minCommanderTargetTurn: number,
): SelfAlternativeCostMode | null {
  const text = card.faceData[0]?.oracleText ?? card.oracleText ?? "";
  if (!text) return null;

  // 1. Pitch colored cards from hand (Force of Will, Force of Negation, Commandeer, Misdirection, Snapback, Pitch Elementals).
  const pitchMatch =
    /\bexile\s+(a|an|one|two)\s+(white|blue|black|red|green)\s+cards?\s+from\s+your\s+hand\s+rather\s+than\s+pay\s+this\s+spell['’]s\s+mana\s+cost\b/i.exec(
      text,
    );
  if (pitchMatch) {
    const count = pitchMatch[1].toLowerCase() === "two" ? 2 : 1;
    const color = COLOR_WORD_TO_CODE[pitchMatch[2].toLowerCase()];
    if (color) return { kind: "pitch-cards", color, count, targetTurn: 1 };
  }

  // 2. Commander-controlled free spells (Fierce Guardianship, Deflecting Swat, Deadly Rollick, Flawless Maneuver, Obscuring Haze).
  if (
    /\bif\s+you\s+control\s+a\s+commander,\s+you\s+may\s+cast\s+this\s+spell\s+without\s+paying\s+its\s+mana\s+cost\b/i.test(
      text,
    )
  ) {
    return { kind: "commander-controlled", targetTurn: Math.max(1, minCommanderTargetTurn) };
  }

  // 3. Sacrifice a nontoken colored creature (Flare of Denial / Cultivation / Duplication / Fortitude / Malice).
  const sacMatch =
    /\bsacrifice\s+a\s+(?:nontoken\s+)?(white|blue|black|red|green)?\s*creature\s+rather\s+than\s+pay\s+this\s+spell['’]s\s+mana\s+cost\b/i.exec(
      text,
    );
  if (sacMatch) {
    const color = sacMatch[1] ? (COLOR_WORD_TO_CODE[sacMatch[1].toLowerCase()] ?? null) : null;
    return { kind: "sacrifice-creature", color, targetTurn: 2 };
  }

  return null;
}

export type FastManaLandInfo = {
  isFastManaLand: true;
  kind: "unconditional-multi-mana" | "pregame-acceleration";
  /** Extra mana beyond a standard 1-mana land drop (e.g., Ancient Tomb = +1, Crystal Vein = +0.8, Gemstone Caverns = +0.75). */
  extraManaBonus: number;
  oneShotSacrifice: boolean;
};

/**
 * Principled MTG detector for Fast Mana Lands:
 * 1. Pregame acceleration lands that enter the battlefield before Turn 1 (e.g. Gemstone Caverns).
 * 2. Untapped lands with a 0-mana-cost tap ability unconditionally producing >= 2 mana immediately
 *    (e.g. Ancient Tomb, City of Traitors, Crystal Vein, Mishra's Workshop).
 * Strictly excludes tapped bounce lands (Azorius Chancery), land-count-gated lands (Temple of the False God),
 * board-scaling big-mana lands (Gaea's Cradle, Nykthos, Cabal Coffers), and narrow tribal-only lands (Eldrazi Temple).
 */
export function classifyFastManaLand(card: {
  typeLine?: string;
  oracleText?: string | null;
  faceData?: ReadonlyArray<{ typeLine?: string | null; oracleText?: string | null }>;
  faces?: ReadonlyArray<{ cardTypes?: readonly string[]; oracleText?: string | null }>;
}): FastManaLandInfo | null {
  const frontFace = card.faceData?.[0];
  const factFront = card.faces?.[0];
  const frontIsLand = factFront
    ? Boolean(factFront.cardTypes?.includes("Land"))
    : /\bLand\b/.test((frontFace?.typeLine ?? card.typeLine ?? "").split("—")[0]);
  if (!frontIsLand) return null;

  const rawMultiline = (
    frontFace?.oracleText ??
    factFront?.oracleText ??
    card.oracleText ??
    ""
  ).trim();
  if (!rawMultiline) return null;
  const rawText = stripManaReminder(rawMultiline);
  if (!rawText) return null;

  // 1. Pregame acceleration land (e.g. Gemstone Caverns)
  if (
    /\bin\s+your\s+opening\s+hand\b[^.\n]*\bbegin\s+the\s+game\s+with\b[^.\n]*\b(?:on|onto)\s+the\s+battlefield\b/i.test(
      rawText,
    )
  ) {
    return {
      isFastManaLand: true,
      kind: "pregame-acceleration",
      extraManaBonus: 0.75,
      oneShotSacrifice: false,
    };
  }

  // Exclude bounce lands and unconditional enters-tapped lands.
  if (/\breturn\s+a\s+land\s+you\s+control\s+to\s+its\s+owner['’]s\s+hand\b/i.test(rawText))
    return null;
  const sentences = rawText
    .split(/\r?\n|(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const entersAlwaysTapped = sentences.some(
    (s) =>
      /\benter(?:s)?(?:\s+the\s+battlefield)?\s+tapped\b/i.test(s) &&
      !/\bunless\b|\bif\s+you\b|\byou\s+may\s+pay\b/i.test(s),
  );
  if (entersAlwaysTapped) return null;

  // 2. Inspect individual activated lines (split BEFORE collapsing newlines!) for `{T}[, ...]: Add {X}{Y}...`
  // with >= 2 immediate mana and no mana-payment cost (Ancient Tomb, City of Traitors, Crystal Vein, Mishra's Workshop).
  const lines = rawMultiline
    .split(/\r?\n/)
    .map((l) => stripManaReminder(l))
    .filter(Boolean);
  for (const line of lines) {
    const colonIdx = line.indexOf(":");
    if (colonIdx <= 0) continue;
    const costPart = line.slice(0, colonIdx);
    const effectPart = line.slice(colonIdx + 1);
    if (!/\{T\}/i.test(costPart)) continue;
    // Exclude mana-filtering / paid activations like `{2}, {T}: Add ...`, storage-counter depletion lands,
    // and lands that require sacrificing/exiling/tapping OTHER permanents (e.g. Phyrexian Tower: "Sacrifice a creature",
    // Lake of the Dead: "Sacrifice a Swamp"). Self-sacrifice (Crystal Vein: "Sacrifice this land") remains allowed.
    if (/\{(?:\d+|[WUBRGCX])\}/i.test(costPart)) continue;
    if (/\bremove\b[^:]*\bcounters?\b/i.test(costPart)) continue;
    if (/\bsacrifice\s+(?:a|an|one|two|three|\d+)\s+(?!this\s+land\b)/i.test(costPart)) continue;
    if (
      /\bsacrifice\s+another\b|\bexile\s+[^:]*from\b|\btap\s+(?:an?\s+untapped|another)\b/i.test(
        costPart,
      )
    )
      continue;
    // Exclude conditional land-count gates ("Activate only if you control five or more lands", Temple of the False God)
    // and dynamic scaling ("for each", Gaea's Cradle / Nykthos / Cabal Coffers).
    if (/\bactivate\s+only\s+if\b|\bif\s+you\s+control\b|\bfor\s+each\b/i.test(effectPart))
      continue;
    // Exclude narrow creature-subtype-only mana lands (Eldrazi Temple), while allowing broad Artifact mana (Mishra's Workshop).
    if (
      /\bspend\s+this\s+mana\s+only\b/i.test(effectPart) &&
      !/\bartifact\s+spells?\b/i.test(effectPart)
    )
      continue;

    const addManaSymbols = effectPart.match(/\badd\s+((?:\{[WUBRGC]\})+)/i);
    let produced = 0;
    if (addManaSymbols) {
      produced = (addManaSymbols[1].match(/\{[WUBRGC]\}/gi) ?? []).length;
    } else if (/\badd\s+three\s+mana\b/i.test(effectPart)) {
      produced = 3;
    } else if (/\badd\s+two\s+mana\b/i.test(effectPart)) {
      produced = 2;
    }
    if (produced >= 2) {
      const oneShot = /\bsacrifice\s+(?:this\s+land|~)\b/i.test(costPart);
      const artifactOnly = /\bartifact\s+spells?\b/i.test(effectPart);
      const rawExtra = produced - 1;
      const bonus = oneShot
        ? rawExtra * 0.8
        : artifactOnly
          ? Math.min(1.5, rawExtra * 0.75)
          : rawExtra;
      return {
        isFastManaLand: true,
        kind: "unconditional-multi-mana",
        extraManaBonus: Math.round(bonus * 100) / 100,
        oneShotSacrifice: oneShot,
      };
    }
  }
  return null;
}

/**
 * Principled MTG definition of nonland Fast Mana & Rituals (NOT restricted to 0-1 MV):
 * 1. Any nonland spell or permanent that, on the turn it is cast/played, can immediately produce
 *    mana >= its casting mana value (Sol Ring, Mana Vault, Chrome Mox, Lotus Petal, Grim Monolith,
 *    Dark Ritual, Seething Song, Jeska's Will, Tinder Wall, Wild Cantor, Reckless Barbarian,
 *    _____ Goblin, Treasonous Ogre, Carpet of Flowers).
 * 2. 1-MV mana dorks (Birds of Paradise, Delighted Halfling, Llanowar Elves, Orcish Lumberjack)
 *    that accelerate Turn-2 deployment without combat-damage or multi-turn storage gates.
 *
 * Strictly EXCLUDED: Wayfarer's Bauble (1+2 for tapped land), Ragavan (combat-damage gated),
 *   Charming Scoundrel / Wily Goblin (2 MV for 1 Treasure = net -1), Jeweled Amulet (stored charge),
 *   Mana Drain (next main phase delayed mana), Deadly Dispute (2 MV for 1 Treasure = net -1),
 *   Arcane Signet / 2-MV rocks (2 MV for 1 mana).
 */
export function isTrueFastManaProducer(
  producer: {
    manaValue: number;
    isCreature: boolean;
    hasHaste: boolean;
    consumesSource: boolean;
    netManaAmount: number;
  },
  card?: {
    typeLine?: string;
    oracleText?: string | null;
    faceData?: ReadonlyArray<{ typeLine?: string | null; oracleText?: string | null }>;
    faces?: ReadonlyArray<{ cardTypes?: readonly string[]; oracleText?: string | null }>;
  },
): boolean {
  if (producer.netManaAmount <= 0) return false;
  const frontFace = card?.faceData?.[0];
  const factFront = card?.faces?.[0];
  const frontIsLand = factFront
    ? Boolean(factFront.cardTypes?.includes("Land"))
    : Boolean(card && /\bLand\b/.test((frontFace?.typeLine ?? card.typeLine ?? "").split("—")[0]));
  if (frontIsLand) return false;

  const rawText = stripManaReminder(
    card?.faceData?.map((f) => f.oracleText ?? "").join("\n") ??
      card?.faces?.map((f) => f.oracleText ?? "").join("\n") ??
      card?.oracleText ??
      "",
  );

  // Exclude combat-damage / attack-gated, opponent-triggered, delayed next-phase (Mana Drain / Braid of Fire),
  // charge-storage (Jeweled Amulet), or delayed land-search ramp (Wayfarer's Bauble).
  if (
    /\bdeals?\s+combat\s+damage\b/i.test(rawText) ||
    /\bsearch\s+your\s+library\s+for\s+[^.\n]*\bland\b/i.test(rawText) ||
    /\bwhenever\s+(?:an?\s+)?opponent\b/i.test(rawText) ||
    /\bat\s+the\s+beginning\s+of\s+your\s+next\s+(?:main\s+phase|precombat\s+main\s+phase|upkeep)\b/i.test(
      rawText,
    ) ||
    /\bremove\s+a\s+charge\s+counter\b/i.test(rawText) ||
    /\bput\s+a\s+charge\s+counter\b[\s\S]*\bactivate\s+only\s+if\s+there\s+are\s+no\s+charge\s+counters\b/i.test(
      rawText,
    ) ||
    /\b(?:this\s+(?:artifact|creature|permanent)|~)\s+enters?(?:\s+the\s+battlefield)?\s+tapped\b/i.test(
      rawText,
    ) ||
    /\btapped\s+treasure\s+tokens?\b/i.test(rawText)
  ) {
    return false;
  }

  // 1-MV mana dorks (Birds of Paradise, Delighted Halfling, Llanowar Elves, Orcish Lumberjack) count as Fast Mana.
  if (producer.isCreature && producer.manaValue <= 1 && producer.netManaAmount >= 1) {
    return true;
  }

  // ETB mana bursts (_____ Goblin) and tapless activated mana abilities (Treasonous Ogre: Pay 3 life: Add {R})
  // are NOT delayed by summoning sickness.
  const hasTapManaAbility = /\{T\}[^:\n]*:[^.\n]*\badd\b/i.test(rawText);
  const isEtbOrTaplessBurstCreature =
    producer.isCreature &&
    (/\bwhen\s+[^.\n]*enters[^.\n]*\badd\b/i.test(rawText) ||
      (!hasTapManaAbility && /\bpay\s+\d+\s+life\s*:\s*add\b/i.test(rawText)));

  // Must be usable immediately on the turn played: non-creature, haste, consumesSource (Spirit Guides/Wild Cantor/Reckless Barbarian),
  // or ETB/tapless burst creature (_____ Goblin, Treasonous Ogre).
  const immediatelyUsable =
    !producer.isCreature ||
    producer.hasHaste ||
    producer.consumesSource ||
    isEtbOrTaplessBurstCreature;
  if (!immediatelyUsable) return false;

  // Immediate net output must be >= casting mana value (mana-positive or mana-neutral immediately).
  return producer.netManaAmount >= producer.manaValue;
}

export type SelfCostReductionSpec = {
  kind: SituationalCostProfile["kind"];
  scope: SituationalCostProfile["scope"];
  reductionPerUnit: number;
  fixedReduction?: number;
  canReduceColoredPips?: boolean;
  ruleSnippet: string;
};

function stripManaReminder(text: string): string {
  let out = text;
  let prev = "";
  while (out !== prev) {
    prev = out;
    out = out.replace(/\([^()]*\)/g, " ");
  }
  return out.replace(/\s+/g, " ").trim();
}

function formatReducedManaCost(
  printedCost: string | null,
  reduction: number,
  canReduceColoredPips = false,
): string {
  if (!printedCost) return "{0}";
  const symbols = printedCost.match(/\{([^}]+)\}/g) ?? [];
  let generic = 0;
  const coloredParts: string[] = [];
  for (const wrapped of symbols) {
    const inner = wrapped.slice(1, -1).toUpperCase();
    if (/^\d+$/.test(inner)) {
      generic += Number(inner);
    } else {
      coloredParts.push(wrapped);
    }
  }
  const applied = Math.max(0, reduction);
  const remainingGeneric = Math.max(0, generic - applied);
  const leftoverForColored = canReduceColoredPips ? Math.max(0, applied - generic) : 0;
  const remainingColored =
    leftoverForColored > 0 ? coloredParts.slice(leftoverForColored) : coloredParts;
  if (remainingGeneric === 0 && remainingColored.length === 0) return "{0}";
  return `${remainingGeneric > 0 ? `{${remainingGeneric}}` : ""}${remainingColored.join("")}`;
}

/**
 * General deterministic detector for self-cost-reduction spells (e.g. Blasphemous Act, Vanquish the Horde,
 * Treasure Cruise, Dig Through Time, Ghalta, Affinity, Delve, Convoke, Improvise, Undaunted).
 * Always preserves colored pip floors and distinguishes all-players battlefield scope vs controller-only scope.
 */
export function detectSelfCostReduction(card: SnapshotCard): SelfCostReductionSpec | null {
  const rawText = card.faceData[0]?.oracleText ?? card.oracleText ?? "";
  if (!rawText) return null;
  const cleaned = stripManaReminder(rawText);
  const effectiveCast = getEffectiveCastableCost(card);
  const cost = effectiveCast.manaCost ?? card.faceData[0]?.manaCost ?? card.manaCost;
  const { effectiveGeneric } = parseManaCostV2(cost);
  const hasConvokeText =
    card.keywords.some((k) => k.toLowerCase() === "convoke") ||
    /(?:^|\n|\.)\s*(?:[a-z][a-z\s'-]+,\s*)*convoke(?:\s*$|\s*[\n.,(])/im.test(rawText);
  if (effectiveGeneric < 2 && !(hasConvokeText && effectiveCast.manaValue >= 2)) return null;

  // 1. Explicit "This spell costs {N} less to cast for each ..."
  const forEachMatch =
    /\bthis\s+spell\s+costs?\s+\{(\d+)\}\s+less\s+to\s+cast\s+for\s+each\s+([^.\n]+)/i.exec(
      cleaned,
    );
  if (forEachMatch) {
    const reductionPerUnit = Math.max(1, Number(forEachMatch[1]));
    const clause = forEachMatch[2].trim();
    const snippet = `Costs {${reductionPerUnit}} less for each ${clause}`;
    if (
      /\bopponent\b/i.test(clause) &&
      !/\b(?:creature|permanent|artifact|enchantment|card)\b/i.test(clause)
    ) {
      return {
        kind: "opponents-count",
        scope: "opponents",
        reductionPerUnit,
        ruleSnippet: snippet,
      };
    }
    if (/\btime\s+you['’]ve\s+cast\s+(?:a|your)\s+commander\b/i.test(clause)) {
      return {
        kind: "commander-casts",
        scope: "controller",
        reductionPerUnit,
        ruleSnippet: snippet,
      };
    }
    if (/\bin\s+all\s+graveyards\b/i.test(clause)) {
      return {
        kind: "graveyard-cards",
        scope: "all-players",
        reductionPerUnit,
        ruleSnippet: snippet,
      };
    }
    if (/\bin\s+your\s+graveyard\b/i.test(clause)) {
      return {
        kind: "graveyard-cards",
        scope: "controller",
        reductionPerUnit,
        ruleSnippet: snippet,
      };
    }
    const isControllerOnly = /\byou\s+control\b|\byou\s+own\b|\bin\s+your\s+hand\b/i.test(clause);
    if (/\bcreature\b/i.test(clause) && !isControllerOnly) {
      return {
        kind: "battlefield-creatures",
        scope: "all-players",
        reductionPerUnit,
        ruleSnippet: snippet,
      };
    }
    if (isControllerOnly) {
      return {
        kind: "controller-permanents",
        scope: "controller",
        reductionPerUnit,
        ruleSnippet: snippet,
      };
    }
    return {
      kind: "battlefield-permanents",
      scope: "all-players",
      reductionPerUnit,
      ruleSnippet: snippet,
    };
  }

  // 2. "This spell costs {X} less to cast, where X is ..."
  const whereXMatch =
    /\bthis\s+spell\s+costs?\s+\{X\}\s+less\s+to\s+cast,\s*where\s+X\s+is\s+([^.\n]+)/i.exec(
      cleaned,
    );
  if (whereXMatch) {
    const clause = whereXMatch[1].trim();
    const isControllerOnly = /\byou\s+control\b|\byour\b/i.test(clause);
    return {
      kind: /\bgraveyard\b/i.test(clause)
        ? "graveyard-cards"
        : isControllerOnly
          ? "controller-permanents"
          : "battlefield-permanents",
      scope: isControllerOnly ? "controller" : "all-players",
      reductionPerUnit: 1,
      ruleSnippet: `Costs {X} less where X is ${clause}`,
    };
  }

  // 3. Keyword self-reductions: Affinity, Delve, Convoke, Improvise, Undaunted.
  // Strictly distinguish INNATE keywords on this spell from static abilities that GRANT the keyword to OTHER spells
  // (e.g., Dazzling Theater: "Creature spells you cast have convoke", Inspiring Statuary: "Nonartifact spells you cast have improvise").
  const keywords = card.keywords.map((k) => k.toLowerCase());
  const hasOwnReductionKeyword = (kw: string): boolean => {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const grantedRx = new RegExp(
      `\\b(?:spells?\\s+(?:you\\s+cast\\s+)?|cards?\\s+|creatures?\\s+)[^.\\n]*\\b(?:have|has|gain|gains)\\s+(?:[^.\\n]*\\band\\s+)?${escaped}\\b`,
      "i",
    );
    const standaloneRx = new RegExp(
      `(?:^|\\n|\\.)\\s*(?:[a-z][a-z\\s'-]+,\\s*)*${escaped}(?:\\s+for\\s+[a-z\\s-]+)?(?:\\s*$|\\s*[\\n.,(])`,
      "im",
    );
    // Use rawText (with newlines preserved, reminder text stripped per-line) so standalone keyword lines stay distinguishable.
    const lineCleaned = rawText
      .split(/\r?\n/)
      .map((line) => stripManaReminder(line))
      .filter(Boolean)
      .join("\n");
    const isStandalone = standaloneRx.test(lineCleaned);
    const isGrantedToOthers = grantedRx.test(lineCleaned);
    if (isGrantedToOthers && !isStandalone) return false;
    return keywords.includes(kw.toLowerCase()) || isStandalone;
  };

  if (hasOwnReductionKeyword("undaunted")) {
    return {
      kind: "opponents-count",
      scope: "opponents",
      reductionPerUnit: 1,
      ruleSnippet: "Undaunted (costs {1} less for each opponent)",
    };
  }
  if (hasOwnReductionKeyword("delve")) {
    return {
      kind: "graveyard-cards",
      scope: "controller",
      reductionPerUnit: 1,
      ruleSnippet: "Delve (each card exiled from your graveyard pays {1})",
    };
  }
  if (hasOwnReductionKeyword("affinity")) {
    const aff =
      /(?:^|\n)\s*(?:[a-z][a-z\s'-]+,\s*)*affinity\s+for\s+([a-z\s-]+)/im
        .exec(rawText)?.[1]
        ?.trim() ?? "permanents";
    return {
      kind: "controller-permanents",
      scope: "controller",
      reductionPerUnit: 1,
      ruleSnippet: `Affinity for ${aff} (your permanents only)`,
    };
  }
  if (hasOwnReductionKeyword("convoke")) {
    return {
      kind: "controller-permanents",
      scope: "controller",
      reductionPerUnit: 1,
      canReduceColoredPips: true,
      ruleSnippet: "Convoke (your creatures can pay generic or matching colored mana)",
    };
  }
  if (hasOwnReductionKeyword("improvise")) {
    return {
      kind: "controller-permanents",
      scope: "controller",
      reductionPerUnit: 1,
      ruleSnippet: "Improvise (your artifacts can help pay generic mana)",
    };
  }

  // 4. Conditional fixed generic reduction ("This spell costs {N} less to cast if/as long as ...")
  const fixedMatch =
    /\bthis\s+spell\s+costs?\s+\{(\d+)\}\s+less\s+to\s+cast\s+(?:if|as\s+long\s+as)\s+([^.\n]+)/i.exec(
      cleaned,
    );
  if (fixedMatch) {
    const amt = Math.max(1, Number(fixedMatch[1]));
    return {
      kind: "conditional-fixed",
      scope: "controller",
      reductionPerUnit: amt,
      fixedReduction: amt,
      ruleSnippet: `Costs {${amt}} less if ${fixedMatch[2].trim()}`,
    };
  }

  return null;
}

/** Convolve an N-bin discrete probability distribution [P(0), P(1), ..., P(>=N-1)] with a Bernoulli(p) event of magnitude `delta`. */
function convolveBonus(dist: number[], p: number, delta: number): number[] {
  if (p <= 0 || delta <= 0) return dist;
  const maxIdx = dist.length - 1;
  const clampedP = Math.min(0.98, Math.max(0, p));
  const step = Math.min(maxIdx, Math.max(1, Math.round(delta)));
  const next = new Array<number>(dist.length).fill(0);
  for (let k = 0; k <= maxIdx; k += 1) {
    next[k] += dist[k] * (1 - clampedP);
    const dest = Math.min(maxIdx, k + step);
    next[dest] += dist[k] * clampedP;
  }
  return next;
}

/**
 * Compute D-12@2.1.0 mana analysis with:
 * - Separate front-face vs MDFC back-face land accounting (no self-counting on castability)
 * - Accurate land-face entry speed classification & probabilistic untapper discounting
 * - Full fetchland color-fixing bitmask union without falsely zeroing valid fetchlands
 * - Discrete Poisson-Binomial producer/cost-reduction acceleration + early draw engine velocity
 * - Self-controlled alternative casting cost evaluation (pitch spells, commander-free spells, creature-sacrifice Flares)
 */
export function analyzeManaV2(
  snapshot: ResolvedDeckSnapshot,
  options: {
    policyVersion: string;
    model: "land-only" | "producer-aware";
    producers?: readonly ManaProducerInput[];
    costReductions?: readonly ManaCostReductionInput[];
    battlefieldColorFixers?: readonly ManaBattlefieldColorFixerInput[];
    untappers?: readonly ManaEntryUntapperHint[];
    earlyDrawEngines?: readonly ManaEarlyDrawInput[];
    effectiveSubtypesByOracle?: ReadonlyMap<string, readonly string[]>;
  },
): ManaAnalysisV2 {
  const identity = new Set(snapshot.commanders.flatMap((c) => c.colorIdentity));
  if (identity.size === 0) {
    for (const c of [...snapshot.commanders, ...snapshot.mainboard]) {
      for (const color of c.colorIdentity) identity.add(color);
    }
  }

  const allSnapshotCardsByOracle = new Map<string, SnapshotCard>(
    [...snapshot.commanders, ...snapshot.mainboard].map((c) => [c.oracleId, c]),
  );

  // Precompute aggregate colors produced by standard lands (used as fallback for copy lands like Vesuva).
  let deckLandColorsMask = 0;
  for (const card of snapshot.mainboard) {
    if (!isFrontLand(card) && !isMdfcBackLand(card)) continue;
    for (const c of card.producedMana) {
      if (MANA_COLORS.includes(c as ManaColor) && (c === "C" || identity.has(c))) {
        deckLandColorsMask |= MANA_COLOR_BITS[c as ManaColor];
      }
    }
  }

  const fetchableTargets: FetchableLandTarget[] = [];
  let wastesCount = 0;
  for (const card of snapshot.mainboard) {
    const frontLand = isFrontLand(card);
    const mdfcLand = isMdfcBackLand(card);
    if (!frontLand && !mdfcLand) continue;
    const subs =
      options.effectiveSubtypesByOracle?.get(card.oracleId) ??
      card.faceData[0]?.typeLine.split("—")[1]?.trim().split(/\s+/) ??
      [];
    const frontType = card.faceData[0]?.typeLine ?? card.typeLine.split("//")[0];
    const isBasic = /\bBasic\b/i.test(frontType);
    if (
      isBasic &&
      /\bLand\b/i.test(frontType) &&
      subs.length === 0 &&
      card.producedMana.includes("C")
    ) {
      wastesCount += card.quantity;
    }
    if (frontLand && !isFetchLand(card)) {
      fetchableTargets.push({
        oracleId: card.oracleId,
        quantity: card.quantity,
        subtypes: new Set(subs.filter(Boolean)),
        isBasic,
        colorMask: landColorMask(card, identity, deckLandColorsMask),
      });
    }
  }

  const untappers = options.untappers ?? [];
  const pipDemand = emptyColors();
  const landSources = emptyColors();
  const producerSources = emptyColors();

  type LandRecord = {
    oracleId: string;
    mask: number;
    isMdfc: boolean;
    speed: EntrySpeed;
    tappedWeight: number;
    isGate: boolean;
    isFetch: boolean;
  };
  const landPool: LandRecord[] = [];

  let frontLandCount = 0;
  let mdfcBackLandCount = 0;
  let alwaysTappedLands = 0;
  let conditionalTappedLands = 0;
  let untappedLands = 0;
  let bounceLands = 0;
  let fetchLands = 0;

  let gateTappedWeightSum = 0;
  let nonGateTappedWeightSum = 0;
  let zeroManaLandCount = 0;

  type PendingFetch = {
    oracleId: string;
    quantity: number;
    mask: number;
    targetCount: number;
    matchedOracleIds: string[];
    entryProfile: LandEntryProfile;
  };
  const pendingFetches: PendingFetch[] = [];

  for (const card of snapshot.mainboard) {
    const frontLand = isFrontLand(card);
    const mdfcLand = isMdfcBackLand(card);
    if (!frontLand && !mdfcLand) continue;

    if (frontLand) frontLandCount += card.quantity;
    else mdfcBackLandCount += card.quantity;

    if (frontLand && isBounceLand(card)) bounceLands += card.quantity;

    const fetch = frontLand && isFetchLand(card);
    const entryProfile = classifyLandEntryProfile(card);
    if (entryProfile.speed === "always-tapped") alwaysTappedLands += card.quantity;
    else if (entryProfile.speed === "conditional-tapped") conditionalTappedLands += card.quantity;
    else untappedLands += card.quantity;

    if (fetch) {
      fetchLands += card.quantity;
      const { mask, targetCount, matchedOracleIds } = fetchableTargetsAndMask(
        card,
        fetchableTargets,
        wastesCount,
      );
      pendingFetches.push({
        oracleId: card.oracleId,
        quantity: card.quantity,
        mask,
        targetCount,
        matchedOracleIds,
        entryProfile,
      });
      continue;
    }

    const mask = landColorMask(card, identity, deckLandColorsMask);
    if (mask === 0) {
      // Non-mana utility land (e.g. Maze of Ith, Dark Depths, Glacial Chasm, or Command Tower in a colorless deck):
      // produces 0 mana on its own unless enabled by a battlefield land-type fixer (Urborg / Yavimaya / Dryad).
      zeroManaLandCount += card.quantity;
      continue;
    }

    if (entryProfile.isGate) gateTappedWeightSum += entryProfile.tappedWeight * card.quantity;
    else nonGateTappedWeightSum += entryProfile.tappedWeight * card.quantity;

    for (const color of MANA_COLORS) {
      if ((mask & MANA_COLOR_BITS[color]) !== 0) landSources[color] += card.quantity;
    }
    for (let i = 0; i < card.quantity; i += 1) {
      landPool.push({
        oracleId: card.oracleId,
        mask,
        isMdfc: mdfcLand,
        speed: entryProfile.speed,
        tappedWeight: entryProfile.tappedWeight,
        isGate: entryProfile.isGate,
        isFetch: false,
      });
    }
  }

  // Compute the TRUE union of distinct fetchable target copies across all fetchlands (fixing the old Math.max bug).
  const targetQtyByOracle = new Map(fetchableTargets.map((t) => [t.oracleId, t.quantity]));
  const unionMatchedIds = new Set<string>();
  for (const f of pendingFetches) {
    for (const id of f.matchedOracleIds) unionMatchedIds.add(id);
  }
  const uniqueFetchableTargetCopies = [...unionMatchedIds].reduce(
    (sum, id) => sum + (targetQtyByOracle.get(id) ?? 0),
    0,
  );
  // Deck-wide `landSources` respects total fetchable union capacity; in early-turn `landPool` castability,
  // every fetchland with >=1 target remains live unless target supply is severely scarce (<4 unique targets).
  // Any fetchland copy with 0 valid targets (or beyond exhausted target capacity) produces ZERO mana on its own
  // and is excluded from `landPool` & `totalLandSources` (only revived if a battlefield fixer like Urborg/Yavimaya is online).
  let remainingSourceCap = uniqueFetchableTargetCopies;
  let remainingPoolCap =
    uniqueFetchableTargetCopies >= 4 ? Number.POSITIVE_INFINITY : uniqueFetchableTargetCopies;
  for (const f of pendingFetches) {
    const sourceCopies =
      f.mask === 0 ? 0 : Math.min(f.quantity, Math.min(f.targetCount, remainingSourceCap));
    remainingSourceCap = Math.max(0, remainingSourceCap - sourceCopies);
    if (sourceCopies > 0) {
      for (const color of MANA_COLORS) {
        if ((f.mask & MANA_COLOR_BITS[color]) !== 0) landSources[color] += sourceCopies;
      }
    }
    const poolCopies =
      f.mask === 0 ? 0 : Math.min(f.quantity, Math.min(f.targetCount, remainingPoolCap));
    if (Number.isFinite(remainingPoolCap))
      remainingPoolCap = Math.max(0, remainingPoolCap - poolCopies);
    if (poolCopies > 0) {
      if (f.entryProfile.isGate) gateTappedWeightSum += f.entryProfile.tappedWeight * poolCopies;
      else nonGateTappedWeightSum += f.entryProfile.tappedWeight * poolCopies;
      for (let i = 0; i < poolCopies; i += 1) {
        landPool.push({
          oracleId: f.oracleId,
          mask: f.mask,
          isMdfc: false,
          speed: f.entryProfile.speed,
          tappedWeight: f.entryProfile.tappedWeight,
          isGate: f.entryProfile.isGate,
          isFetch: true,
        });
      }
    }
    const deadCopies = f.quantity - poolCopies;
    if (deadCopies > 0) zeroManaLandCount += deadCopies;
  }

  const totalLandSources = landPool.length;
  const spells = [...snapshot.commanders, ...snapshot.mainboard.filter((c) => !isFrontLand(c))];
  const minInstantOrSorceryMv = spells.reduce((minMv, sp) => {
    const frontType = sp.faceData[0]?.typeLine ?? sp.typeLine.split("//")[0];
    if (!/\b(?:Instant|Sorcery)\b/.test(frontType)) return minMv;
    const spCost = sp.faceData[0]?.manaCost ?? sp.manaCost ?? "";
    if (/\{X\}/i.test(spCost)) return minMv;
    const mv = sp.layout === "split" ? getEffectiveCastableCost(sp).manaValue : sp.manaValue;
    return mv >= 1 ? Math.min(minMv, mv) : minMv;
  }, Number.POSITIVE_INFINITY);
  const castContext = Number.isFinite(minInstantOrSorceryMv)
    ? { minInstantOrSorceryMv }
    : undefined;

  for (const spell of spells) {
    const rawFaces = spell.faceData ?? [];
    if (spell.layout === "split" && rawFaces.length >= 2) {
      // Split / Room dual-door pipDemand (B2-a): cheapest from-hand castable door counts at 1.0x,
      // secondary from-hand castable door(s) (excluding graveyard-only Aftermath) count at 0.5x.
      const castableFaces = rawFaces
        .map((face, idx) => ({ face, idx, mv: computeManaCostMv(face.manaCost) }))
        .filter(
          ({ face, idx }) =>
            Boolean(face.manaCost) && !(idx > 0 && /^\s*Aftermath\b/i.test(face.oracleText ?? "")),
        )
        .sort((a, b) => a.mv - b.mv || a.idx - b.idx);
      if (castableFaces.length > 0) {
        for (let i = 0; i < castableFaces.length; i += 1) {
          const weight = i === 0 ? 1.0 : 0.5;
          const parsed = parseManaCostV2(castableFaces[i].face.manaCost);
          for (const color of MANA_COLORS)
            pipDemand[color] += parsed.demand[color] * spell.quantity * weight;
        }
        continue;
      }
    }
    const effective = getEffectiveCastableCost(spell, castContext);
    const cost = effective.manaCost ?? spell.faceData[0]?.manaCost ?? spell.manaCost;
    const parsed = parseManaCostV2(cost);
    for (const color of MANA_COLORS) pipDemand[color] += parsed.demand[color] * spell.quantity;
  }

  const producers = options.producers ?? [];
  const costReductions = options.costReductions ?? [];
  const battlefieldColorFixers = options.battlefieldColorFixers ?? [];
  const earlyDrawEngines = options.earlyDrawEngines ?? [];

  let nonlandProducers = 0;
  for (const producer of producers) {
    const rawCard = allSnapshotCardsByOracle.get(producer.oracleId);
    const isLandProducer = Boolean(rawCard && isFrontLand(rawCard));
    if (isLandProducer) continue;
    if (producer.zone === "main") {
      nonlandProducers += producer.quantity;
    }
    for (const c of producer.producedColors) producerSources[c] += producer.quantity;
  }

  const librarySize = snapshot.mainboard.reduce((sum, c) => sum + c.quantity, 0);
  const landDrops = Array.from({ length: 5 }, (_, idx) => {
    const turn = idx + 1;
    return {
      turn,
      probability: hypergeometricAtLeast(librarySize, totalLandSources, 7 + turn, turn),
    };
  });

  // Resolve untapper metadata (quantity, zone, MV) from snapshot so 1-of untappers like Spelunking / Gond Gate
  // discount tapped-land share probabilistically rather than wiping out all tapped lands across the deck.
  const resolvedUntappers = untappers.map((u) => {
    const card = allSnapshotCardsByOracle.get(u.oracleId);
    return {
      oracleId: u.oracleId,
      selectorKind: u.selectorKind,
      quantity: card?.quantity ?? 1,
      zone: card?.zone ?? "main",
      manaValue: card ? (isFrontLand(card) ? 0 : Math.ceil(card.manaValue)) : 0,
    };
  });

  const effectiveTappedShareAtTurn = (
    turn: number,
    pop: number,
    excludeOracleId: string,
  ): number => {
    if (totalLandSources <= 0) return 0;
    let missAll = 1;
    let missGate = 1;
    for (const u of resolvedUntappers) {
      if (u.oracleId === excludeOracleId) continue;
      if (u.manaValue > turn) continue;
      const drawWindow = Math.min(pop, 6 + turn);
      const drawProb =
        u.zone === "command" ? 1 : hypergeometricAtLeast(pop, u.quantity, drawWindow, 1);
      const castProb =
        u.manaValue === 0
          ? 1
          : hypergeometricAtLeast(pop, totalLandSources, drawWindow, u.manaValue);
      const pActive = Math.min(1, drawProb * castProb);
      if (u.selectorKind === "land") {
        missAll *= 1 - pActive;
        missGate *= 1 - pActive;
      } else if (u.selectorKind === "gate") {
        missGate *= 1 - pActive;
      }
    }
    const weightedTapped = nonGateTappedWeightSum * missAll + gateTappedWeightSum * missGate;
    return Math.min(1, Math.max(0, weightedTapped / totalLandSources));
  };

  // Pre-evaluate commanders first so commander-controlled free spells (Fierce Guardianship, Deflecting Swat)
  // can use exact commander castability timelines.
  const commanderTimelinesByOracle = new Map<
    string,
    { targetTurn: number; landOnly: number[]; tappedAdj: number[]; prodAware: number[] }
  >();
  const minCommanderTargetTurn = snapshot.commanders.reduce(
    (minT, c) => Math.min(minT, Math.max(1, Math.ceil(c.manaValue))),
    Number.POSITIVE_INFINITY,
  );
  const safeMinCmdTurn = Number.isFinite(minCommanderTargetTurn) ? minCommanderTargetTurn : 3;

  // Precompute mainboard color pools & creature pools for self-controlled alternative casting costs.
  const mainboardColorCounts = emptyColors();
  for (const c of snapshot.mainboard) {
    for (const col of c.colors) {
      if (MANA_COLORS.includes(col as ManaColor))
        mainboardColorCounts[col as ManaColor] += c.quantity;
    }
  }
  const nontokenCreatures = [...snapshot.commanders, ...snapshot.mainboard].filter((c) => {
    const frontType = c.faceData[0]?.typeLine ?? c.typeLine.split("//")[0];
    return /\bCreature\b/.test(frontType);
  });

  // Precompute fast-mana lands and deck-composition caps for multi-turn commander castability & realistic situational costs.
  const fastManaLandSpecs: Array<{
    oracleId: string;
    quantity: number;
    extraManaBonus: number;
    pregame: boolean;
    oneShot: boolean;
  }> = [];
  const deckBasicLandTypes = new Set<string>();
  let hasEveryBasicLandTypeGrant = false;
  let deckArtifactCopies = 0;
  let deckInstantSorceryCopies = 0;
  let deckCreatureCopies = 0;
  let deckNonlandCopies = 0;
  const FIVE_BASICS = new Set(["Plains", "Island", "Swamp", "Mountain", "Forest"]);
  for (const c of [...snapshot.commanders, ...snapshot.mainboard]) {
    const frontType = c.faceData[0]?.typeLine ?? c.typeLine.split("//")[0];
    const fullTxt = c.faceData.map((f) => f.oracleText ?? "").join("\n") || c.oracleText || "";
    if (/\bevery\s+basic\s+land\s+type\b|\ball\s+basic\s+land\s+types\b/i.test(fullTxt)) {
      hasEveryBasicLandTypeGrant = true;
    }
    if (isFrontLand(c)) {
      const subs =
        options.effectiveSubtypesByOracle?.get(c.oracleId) ??
        frontType.split("—")[1]?.trim().split(/\s+/) ??
        [];
      for (const s of subs) {
        if (FIVE_BASICS.has(s)) deckBasicLandTypes.add(s);
      }
      if (c.zone === "main") {
        const fml = classifyFastManaLand(c);
        if (fml) {
          fastManaLandSpecs.push({
            oracleId: c.oracleId,
            quantity: c.quantity,
            extraManaBonus: fml.extraManaBonus,
            pregame: fml.kind === "pregame-acceleration",
            oneShot: fml.oneShotSacrifice,
          });
        }
      }
    } else {
      deckNonlandCopies += c.quantity;
      if (/\bArtifact\b/.test(frontType)) deckArtifactCopies += c.quantity;
      if (/\b(?:Instant|Sorcery)\b/.test(frontType)) deckInstantSorceryCopies += c.quantity;
      if (/\bCreature\b/.test(frontType)) deckCreatureCopies += c.quantity;
    }
  }
  const maxDeckBasicLandTypes = hasEveryBasicLandTypeGrant
    ? 5
    : Math.min(5, Math.max(1, deckBasicLandTypes.size));

  // Per-invocation pure memoization for `calculateLandReadiness` (0.0000 numerical drift).
  // `calculateLandReadiness` depends only on (populationSize, drawCount, multiset(landMasks), manaValue, multiset(pipRequirements)).
  const maskMultisetKey = (masks: readonly number[]): string => {
    const counts = new Map<number, number>();
    for (let i = 0; i < masks.length; i += 1) {
      const m = masks[i];
      counts.set(m, (counts.get(m) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([m, c]) => `${m}:${c}`)
      .join(",");
  };
  const baseLandMasks = landPool.map((l) => l.mask);
  const baseLandMaskKey = maskMultisetKey(baseLandMasks);
  const landReadinessMemo = new Map<string, number>();
  const memoizedLandReadiness = (
    populationSize: number,
    drawCount: number,
    landMasks: readonly number[],
    landMasksKey: string,
    manaValue: number,
    pipRequirements: readonly number[],
  ): number => {
    const sortedPips =
      pipRequirements.length <= 1 ? pipRequirements : [...pipRequirements].sort((a, b) => a - b);
    const key = `${populationSize}|${drawCount}|${landMasksKey}|${manaValue}|${sortedPips.join(",")}`;
    const hit = landReadinessMemo.get(key);
    if (hit !== undefined) return hit;
    const val = calculateLandReadiness({
      populationSize,
      drawCount,
      landMasks: [...landMasks],
      manaValue,
      pipRequirements: [...pipRequirements],
    });
    landReadinessMemo.set(key, val);
    return val;
  };

  const evaluateCard = (card: SnapshotCard) => {
    const isCommander = card.zone === "command";
    const isMdfc = isMdfcBackLand(card);
    const effectiveCast = getEffectiveCastableCost(card, castContext);
    const castableMv = effectiveCast.manaValue;
    const printedTargetTurn = Math.max(1, Math.ceil(castableMv));
    const cost = effectiveCast.manaCost ?? card.faceData[0]?.manaCost ?? card.manaCost;
    const { pipOptions } = parseManaCostV2(cost);
    const minDelta = pipOptions.reduce((m, o) => Math.min(m, o.manaValueDelta), 0);
    const earliestNormalTurn = Math.max(1, Math.ceil(castableMv + minDelta));

    const altMode = isCommander ? null : detectSelfAlternativeCost(card, safeMinCmdTurn);
    const targetTurn = altMode
      ? Math.min(printedTargetTurn, altMode.targetTurn)
      : printedTargetTurn;
    const earliestPlayableTurn = altMode
      ? Math.min(earliestNormalTurn, altMode.targetTurn)
      : earliestNormalTurn;

    // Exclude one copy of an MDFC card from usable lands when evaluating casting that same card.
    let removedSelfMdfc = false;
    const usableLands = isMdfc
      ? landPool.filter((l) => {
          if (!removedSelfMdfc && l.oracleId === card.oracleId) {
            removedSelfMdfc = true;
            return false;
          }
          return true;
        })
      : landPool;
    const usableMasks = isMdfc ? usableLands.map((l) => l.mask) : baseLandMasks;
    const usableMaskKey = isMdfc ? maskMultisetKey(usableMasks) : baseLandMaskKey;
    const pop = Math.max(0, librarySize - (isCommander ? 0 : 1));
    const countMatchingLands = (bitmask: number) =>
      usableMasks.reduce((cnt, m) => cnt + ((m & bitmask) !== 0 ? 1 : 0), 0);

    const evalBestPips = (
      drawCount: number,
      turnBudget: number,
      tappedPenaltyMana = 0,
      producerAid?: {
        reliableProdMasks: number[];
        extraGenericMana: number;
        genericDiscount: number;
        landMaskOverlay?: number;
      },
    ) => {
      const effectiveLandMasks = producerAid?.landMaskOverlay
        ? [
            ...usableMasks.map((m) => m | producerAid.landMaskOverlay!),
            ...Array.from({ length: zeroManaLandCount }, () => producerAid.landMaskOverlay!),
          ]
        : usableMasks;
      const effectiveLandMaskKey = producerAid?.landMaskOverlay
        ? maskMultisetKey(effectiveLandMasks)
        : usableMaskKey;
      let best = 0;
      for (const opt of pipOptions) {
        const baseOptMv = Math.max(0, castableMv + opt.manaValueDelta);
        if (Math.ceil(baseOptMv) > turnBudget && !producerAid) continue;

        const reqs = [...opt.pips];
        let remainingMv = baseOptMv + tappedPenaltyMana;

        if (producerAid) {
          const genericFloor = reqs.length;
          if (producerAid.genericDiscount > 0) {
            remainingMv = Math.max(genericFloor, remainingMv - producerAid.genericDiscount);
          }

          let genericExtraUsed = 0;
          for (const prodMask of producerAid.reliableProdMasks) {
            if (remainingMv <= 0) break;
            let bestIdx = -1;
            let rarestCount = Number.POSITIVE_INFINITY;
            for (let i = 0; i < reqs.length; i += 1) {
              if ((reqs[i] & prodMask) !== 0) {
                const supply = countMatchingLands(reqs[i]);
                if (supply < rarestCount) {
                  rarestCount = supply;
                  bestIdx = i;
                }
              }
            }
            if (bestIdx >= 0) {
              reqs.splice(bestIdx, 1);
              remainingMv = Math.max(reqs.length, remainingMv - 1);
            } else if (remainingMv > reqs.length) {
              remainingMv = Math.max(reqs.length, remainingMv - 1);
              genericExtraUsed += 1;
            }
          }
          if (producerAid.extraGenericMana > genericExtraUsed && remainingMv > reqs.length) {
            remainingMv = Math.max(
              reqs.length,
              remainingMv - (producerAid.extraGenericMana - genericExtraUsed),
            );
          }
          if (Math.ceil(remainingMv) > turnBudget) continue;
        }

        const p = memoizedLandReadiness(
          pop,
          Math.min(pop, drawCount),
          effectiveLandMasks,
          effectiveLandMaskKey,
          remainingMv,
          reqs,
        );
        if (p > best) best = p;
      }
      return Math.min(1, best);
    };

    const evalWithTappedBlend = (
      drawCount: number,
      turn: number,
      effTappedShare: number,
      producerAid?: {
        reliableProdMasks: number[];
        extraGenericMana: number;
        genericDiscount: number;
        landMaskOverlay?: number;
      },
    ) => {
      const untappedProb = evalBestPips(drawCount, turn, 0, producerAid);
      if (effTappedShare <= 0 || castableMv === 0) return untappedProb;
      const delayedProb = evalBestPips(drawCount, turn, 1, producerAid);
      return Math.min(
        untappedProb,
        (1 - effTappedShare) * untappedProb + effTappedShare * delayedProb,
      );
    };

    const evalSelfAlternativeProb = (
      turn: number,
      drawCount: number,
      mode: "landOnly" | "tappedAdj" | "prodAware",
    ): number => {
      if (!altMode || turn < altMode.targetTurn) return 0;
      if (altMode.kind === "pitch-cards") {
        const selfHasColor = card.colors.includes(altMode.color) ? 1 : 0;
        const pool = Math.max(0, mainboardColorCounts[altMode.color] - selfHasColor);
        return hypergeometricAtLeast(pop, pool, Math.min(pop, drawCount), altMode.count);
      }
      if (altMode.kind === "commander-controlled") {
        let missAllCmds = 1;
        for (const cmd of commanderTimelinesByOracle.values()) {
          const arr =
            mode === "landOnly"
              ? cmd.landOnly
              : mode === "tappedAdj"
                ? cmd.tappedAdj
                : cmd.prodAware;
          const p = arr[Math.min(turn, arr.length - 1)] ?? 0;
          missAllCmds *= 1 - p;
        }
        return 1 - missAllCmds;
      }
      if (altMode.kind === "sacrifice-creature") {
        let missAll = 1;
        for (const cr of nontokenCreatures) {
          if (cr.oracleId === card.oracleId) continue;
          if (altMode.color && !cr.colors.includes(altMode.color)) continue;
          const crMv = Math.ceil(cr.manaValue);
          if (crMv > turn) continue;
          const pDraw =
            cr.zone === "command"
              ? 1
              : hypergeometricAtLeast(pop, cr.quantity, Math.min(pop, drawCount), 1);
          const pCast =
            crMv === 0
              ? 1
              : hypergeometricAtLeast(pop, totalLandSources, Math.min(pop, drawCount), crMv);
          missAll *= 1 - Math.min(1, pDraw * pCast);
        }
        return 1 - missAll;
      }
      return 0;
    };

    const timelineLength = Math.max(11, Math.min(20, printedTargetTurn + 3));

    const landOnlyTimeline = Array.from({ length: timelineLength }, (_, turn) => {
      if (turn < earliestPlayableTurn) return 0;
      const drawCount = (isCommander ? 7 : 6) + turn;
      const normalProb = turn < earliestNormalTurn ? 0 : evalBestPips(drawCount, turn, 0);
      const altProb = evalSelfAlternativeProb(turn, drawCount, "landOnly");
      return Math.max(normalProb, altProb);
    });

    const tappedAdjustedTimeline = Array.from({ length: timelineLength }, (_, turn) => {
      if (turn < earliestPlayableTurn) return 0;
      const drawCount = (isCommander ? 7 : 6) + turn;
      const effTap = effectiveTappedShareAtTurn(turn, pop, card.oracleId);
      const normalProb =
        turn < earliestNormalTurn ? 0 : evalWithTappedBlend(drawCount, turn, effTap);
      const altProb = evalSelfAlternativeProb(turn, drawCount, "tappedAdj");
      return Math.min(landOnlyTimeline[turn], Math.max(normalProb, altProb));
    });

    const hasAnyAcceleration =
      producers.length > 0 || fastManaLandSpecs.length > 0 || costReductions.length > 0;
    const producerAwareTimeline = Array.from({ length: timelineLength }, (_, turn) => {
      if (turn < 1) return 0;
      const base = tappedAdjustedTimeline[turn];
      if (
        turn < earliestPlayableTurn &&
        (!hasAnyAcceleration || options.model !== "producer-aware")
      ) {
        return base;
      }
      if (
        options.model !== "producer-aware" ||
        (!hasAnyAcceleration &&
          battlefieldColorFixers.length === 0 &&
          earlyDrawEngines.length === 0 &&
          !altMode) ||
        (castableMv === 0 && !altMode)
      ) {
        return base;
      }

      const baseDrawCount = (isCommander ? 7 : 6) + turn;

      // 1. Expected extra cards drawn strictly before `turn` from dynamically turn-gated draw sources
      //    (no hardcoded MV cutoff; readyTurn < turn enforces causality, with same-turn ramp contention discount).
      const rampContentionFactorAtTurn = (t0: number): number => {
        if (t0 < 1 || producers.length === 0) return 1;
        let missSameTurnRamp = 1;
        const w = Math.min(pop, 6 + t0);
        for (const producer of producers) {
          if (producer.oracleId === card.oracleId) continue;
          const pMv = Math.ceil(producer.manaValue);
          if (pMv !== t0) continue;
          const pDraw =
            producer.zone === "command" ? 1 : hypergeometricAtLeast(pop, producer.quantity, w, 1);
          const pCast = hypergeometricAtLeast(pop, totalLandSources, w, t0);
          missSameTurnRamp *= 1 - Math.min(1, pDraw * pCast);
        }
        const pRampOnT0 = 1 - missSameTurnRamp;
        return 1 - 0.5 * pRampOnT0;
      };

      let expectedExtraDraws = 0;
      for (const eng of earlyDrawEngines) {
        if (
          eng.oracleId === card.oracleId ||
          eng.consumesLandOption ||
          (eng.activationMana !== undefined && eng.zone === "command")
        )
          continue;
        const readyTurn = Math.max(1, Math.ceil(eng.readyTurn ?? eng.manaValue));
        if (readyTurn >= turn) continue;
        const drawWindow = Math.min(pop, 6 + readyTurn);
        const drawProb =
          eng.zone === "command" ? 1 : hypergeometricAtLeast(pop, eng.quantity, drawWindow, 1);
        const manaRequired = eng.activationMana ?? readyTurn;
        const castProb =
          manaRequired === 0
            ? 1
            : hypergeometricAtLeast(pop, totalLandSources, drawWindow, manaRequired);
        const pActive = Math.min(1, drawProb * castProb);
        const contentionFactor = rampContentionFactorAtTurn(readyTurn);
        const extraCards = eng.repeatable
          ? Math.min(2.5, 0.65 * (turn - readyTurn))
          : (eng.expectedOneShotCards ?? 1) >= 2
            ? 1.0
            : 0.6;
        expectedExtraDraws += pActive * contentionFactor * extraCards;
      }
      expectedExtraDraws = Math.min(3.5, expectedExtraDraws);
      const drawLow = Math.min(pop, baseDrawCount + Math.floor(expectedExtraDraws));
      const drawHigh = Math.min(pop, baseDrawCount + Math.ceil(expectedExtraDraws));
      const drawFrac = expectedExtraDraws - Math.floor(expectedExtraDraws);

      // 2. Discrete Poisson-Binomial distribution over extra mana bonus k in {0..10}.
      let bonusDist: number[] = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
      const coloredCandidates: Array<{ pReady: number; mask: number }> = [];

      // 2a. Fast Mana Lands (Ancient Tomb, City of Traitors, Crystal Vein, Mishra's Workshop, Gemstone Caverns).
      for (const fml of fastManaLandSpecs) {
        if (fml.oracleId === card.oracleId) continue;
        const drawWindow = fml.pregame
          ? 7
          : Math.min(pop, 6 + turn + Math.round(expectedExtraDraws * 0.5));
        const pDraw = hypergeometricAtLeast(pop, fml.quantity, drawWindow, 1);
        const reliability = fml.pregame ? 0.75 : fml.oneShot ? 0.75 : 0.92;
        const pReady = Math.min(0.98, pDraw * reliability);
        if (pReady > 0.005) {
          bonusDist = convolveBonus(bonusDist, pReady, Math.max(1, Math.round(fml.extraManaBonus)));
        }
      }

      // Compute expected early fast mana available on `turn` to model chaining into 2–3 MV rituals on T1–T2.
      let expectedEarlyBonus = 0;
      for (const fml of fastManaLandSpecs) {
        const w = fml.pregame ? 7 : Math.min(pop, 6 + turn);
        expectedEarlyBonus += hypergeometricAtLeast(pop, fml.quantity, w, 1) * fml.extraManaBonus;
      }
      for (const producer of producers) {
        if (producer.oracleId === card.oracleId) continue;
        const mvInt = Math.max(0, Math.ceil(producer.manaValue));
        if (
          mvInt <= turn &&
          (mvInt === 0 || producer.netManaAmount > mvInt) &&
          (!producer.isCreature || producer.hasHaste || producer.consumesSource)
        ) {
          const w = Math.min(pop, 6 + turn);
          const pDraw =
            producer.zone === "command" ? 1 : hypergeometricAtLeast(pop, producer.quantity, w, 1);
          const net = mvInt === 0 ? producer.netManaAmount : producer.netManaAmount - mvInt;
          expectedEarlyBonus += pDraw * Math.max(0, net) * 0.7;
        }
      }

      for (const producer of producers) {
        if (producer.oracleId === card.oracleId) continue;
        const mvInt = Math.max(0, Math.ceil(producer.manaValue));
        const isZeroMvInstant =
          producer.manaValue === 0 && (!producer.isCreature || producer.hasHaste);
        let contrib = 0;
        let evalWindowTurn = mvInt;
        let chainDiscount = 1;

        if (isZeroMvInstant) {
          if (turn < 1) continue;
          contrib = producer.consumesSource
            ? Math.max(1, Math.round(producer.netManaAmount * 0.75))
            : producer.netManaAmount;
          evalWindowTurn = turn;
        } else if (producer.isCreature && !producer.hasHaste && !producer.consumesSource) {
          // Summoning-sick mana dork: cast on turn mvInt, produces mana starting turn mvInt + 1.
          if (mvInt + 1 > turn) continue;
          contrib = producer.netManaAmount;
          evalWindowTurn = mvInt;
        } else if (producer.consumesSource) {
          // One-shot ritual (Dark Ritual, Rite of Flame, Seething Song, Jeska's Will, Tinder Wall): usable same turn when net > mv!
          const netGain = producer.netManaAmount - mvInt;
          if (netGain <= 0) continue;
          if (mvInt <= turn) {
            contrib = Math.max(1, Math.round(netGain * (turn === mvInt ? 0.9 : 0.75)));
            evalWindowTurn = turn;
          } else if (expectedEarlyBonus >= 0.4 && mvInt <= turn + Math.ceil(expectedEarlyBonus)) {
            // Turbo chaining (e.g. Ancient Tomb / Mana Vault / Rite of Flame enabling Seething Song on T1/T2).
            contrib = Math.max(1, Math.round(netGain * 0.75));
            evalWindowTurn = turn;
            chainDiscount = Math.min(0.65, expectedEarlyBonus / (mvInt - turn + 1));
          } else {
            continue;
          }
        } else if (mvInt <= turn && producer.netManaAmount > mvInt) {
          // Positive-net fast permanent on the exact turn it's cast (e.g. Sol Ring MV 1 -> net +1, Mana Vault MV 1 -> net +2 same turn;
          // or from turn mvInt + 1 onward gives full netManaAmount).
          contrib = mvInt === turn ? producer.netManaAmount - mvInt : producer.netManaAmount;
          evalWindowTurn = mvInt === turn ? turn : mvInt;
        } else if (
          mvInt > turn &&
          producer.netManaAmount > mvInt &&
          expectedEarlyBonus >= 0.5 &&
          mvInt <= turn + Math.ceil(expectedEarlyBonus)
        ) {
          // Turbo fast-mana chain into higher-MV positive-net burst (e.g. Grim Monolith / Treasonous Ogre / _____ Goblin on T2).
          contrib = Math.max(1, producer.netManaAmount - mvInt);
          evalWindowTurn = turn;
          chainDiscount = Math.min(0.55, expectedEarlyBonus / (mvInt - turn + 1));
        } else {
          // Regular rock / ramp spell: cast on turn mvInt, provides extra mana from turn mvInt + 1 onward.
          if (mvInt >= turn) continue;
          contrib = producer.netManaAmount;
          evalWindowTurn = mvInt;
        }

        const drawWindow = Math.min(pop, 6 + evalWindowTurn + Math.round(expectedExtraDraws * 0.5));
        const drawProb =
          producer.zone === "command"
            ? 1
            : hypergeometricAtLeast(pop, producer.quantity, drawWindow, 1);
        const landsNeededForProducer = chainDiscount < 1 ? Math.max(1, turn) : mvInt;
        const castableProb =
          landsNeededForProducer === 0
            ? 1
            : hypergeometricAtLeast(pop, totalLandSources, drawWindow, landsNeededForProducer);
        const pReady = Math.min(1, drawProb * castableProb * chainDiscount);
        if (pReady <= 0) continue;

        bonusDist = convolveBonus(bonusDist, pReady, contrib);

        let mask = 0;
        for (const c of producer.producedColors) {
          if (c !== "C" && identity.has(c)) mask |= MANA_COLOR_BITS[c];
        }
        if (mask !== 0) {
          coloredCandidates.push({ pReady, mask });
        }
      }

      // 3. Matching cost reductions convolved into expected generic discount (0..3).
      let discountDist: number[] = [1, 0, 0, 0];
      for (const red of costReductions) {
        if (red.oracleId === card.oracleId || !red.matchingOracleIds.includes(card.oracleId))
          continue;
        const readyTurn = Math.max(1, Math.ceil(red.manaValue));
        if (readyTurn >= turn) continue;
        const drawWindow = Math.min(pop, 6 + readyTurn);
        const drawProb = hypergeometricAtLeast(pop, red.quantity, drawWindow, 1);
        const castableProb = hypergeometricAtLeast(pop, totalLandSources, drawWindow, readyTurn);
        const pReady = Math.min(1, drawProb * castableProb);
        discountDist = convolveBonus(discountDist, pReady, red.genericAmount);
      }
      const expectedDiscount = Math.min(
        3,
        Math.round(discountDist[1] + 2 * discountDist[2] + 3 * discountDist[3]),
      );

      // 4. Battlefield color fixers (Dryad of the Ilysian Grove, Prismatic Omen, Urborg, Yavimaya).
      let missFixer = 1;
      let fixerMask = 0;
      for (const fixer of battlefieldColorFixers) {
        if (fixer.oracleId === card.oracleId) continue;
        const readyTurn = Math.max(1, Math.ceil(fixer.manaValue));
        if (readyTurn >= turn) continue;
        const drawWindow = Math.min(pop, 6 + readyTurn);
        const drawProb = hypergeometricAtLeast(pop, fixer.quantity, drawWindow, 1);
        const castableProb = hypergeometricAtLeast(pop, totalLandSources, drawWindow, readyTurn);
        missFixer *= 1 - Math.min(1, drawProb * castableProb);
        for (const c of fixer.grantedColors) {
          if (c === "C" || identity.has(c)) fixerMask |= MANA_COLOR_BITS[c];
        }
      }
      const pFixer = 1 - missFixer;

      // Filter colored producers FIRST, then sort by pReady descending.
      const sortedColoredMasks = coloredCandidates
        .sort((a, b) => b.pReady - a.pReady)
        .map((c) => c.mask);

      const effTap = effectiveTappedShareAtTurn(turn, pop, card.oracleId);

      const evalDrawInterpolated = (producerAid?: {
        reliableProdMasks: number[];
        extraGenericMana: number;
        genericDiscount: number;
        landMaskOverlay?: number;
      }) => {
        const pLow = evalWithTappedBlend(drawLow, turn, effTap, producerAid);
        if (drawHigh === drawLow || drawFrac <= 0) return pLow;
        const pHigh = evalWithTappedBlend(drawHigh, turn, effTap, producerAid);
        return pLow + drawFrac * (pHigh - pLow);
      };

      // Weighted expectation over discrete bonus k = 0..10 (with tapped-land penalty preserved!).
      const hasBonusMass = bonusDist.slice(1).some((w) => w > 1e-6);
      let normalProb = 0;
      if (turn >= earliestNormalTurn || hasBonusMass || expectedDiscount > 0) {
        for (let k = 0; k < bonusDist.length; k += 1) {
          const weight = bonusDist[k];
          if (weight <= 1e-6) continue;
          const aidBase =
            k === 0 && expectedDiscount === 0
              ? undefined
              : {
                  reliableProdMasks: sortedColoredMasks.slice(0, k),
                  extraGenericMana: k,
                  genericDiscount: expectedDiscount,
                };
          const pNoFix = evalDrawInterpolated(aidBase);
          if (pFixer > 0.01 && fixerMask !== 0) {
            const pWithFix = evalDrawInterpolated({
              reliableProdMasks: sortedColoredMasks.slice(0, k),
              extraGenericMana: k,
              genericDiscount: expectedDiscount,
              landMaskOverlay: fixerMask,
            });
            normalProb += weight * ((1 - pFixer) * pNoFix + pFixer * pWithFix);
          } else {
            normalProb += weight * pNoFix;
          }
        }
      }

      const altLow = evalSelfAlternativeProb(turn, drawLow, "prodAware");
      const altHigh =
        drawHigh === drawLow ? altLow : evalSelfAlternativeProb(turn, drawHigh, "prodAware");
      const altProb = altLow + drawFrac * (altHigh - altLow);

      return Math.max(base, Math.min(1, Math.max(normalProb, altProb)));
    });

    if (isCommander) {
      commanderTimelinesByOracle.set(card.oracleId, {
        targetTurn,
        landOnly: landOnlyTimeline,
        tappedAdj: tappedAdjustedTimeline,
        prodAware: producerAwareTimeline,
      });
    }

    // Build situational self-cost-reduction breakdown (strictly preserving colored pip floors, deck-composition caps,
    // and accurate opponent-count timing for Undaunted).
    const selfCostRed = detectSelfCostReduction(card);
    let situationalCost: SituationalCostProfile | undefined;
    if (selfCostRed) {
      const { effectiveGeneric, pipOptions: parsedPips } = parseManaCostV2(cost);
      const rawMinColoredMana = parsedPips.reduce(
        (minPips, opt) => Math.min(minPips, opt.pips.length),
        parsedPips.length > 0 ? parsedPips[0].pips.length : 0,
      );
      const canReduceColored = Boolean(selfCostRed.canReduceColoredPips);
      const minColoredMana = canReduceColored ? 0 : rawMinColoredMana;
      const printedMv = Math.max(0, Math.round(castableMv));
      const maxGenericRed = Math.max(0, Math.min(effectiveGeneric, printedMv - rawMinColoredMana));
      const maxTotalRed = canReduceColored ? printedMv : maxGenericRed;

      const evalConditionalScenario = (label: string, assumedUnits: number) => {
        const appliedRed = Math.min(maxTotalRed, assumedUnits * selfCostRed.reductionPerUnit);
        const effMv = Math.max(minColoredMana, printedMv - appliedRed);
        // Opponents exist from Turn 1 in a 4-player pod (Undaunted: Curtains' Call {2}{B} -> T3, Coastal Breach {3}{U} -> T4).
        // Board/graveyard scaling reaches moderate/high counts in mid-game turns.
        const realisticBoardTurn =
          assumedUnits === 0
            ? printedTargetTurn
            : selfCostRed.scope === "opponents"
              ? 1
              : assumedUnits >= 6
                ? 5
                : assumedUnits >= 3
                  ? 4
                  : 3;
        const scenTargetTurn = Math.max(
          realisticBoardTurn,
          Math.min(timelineLength - 1, Math.ceil(effMv)),
        );
        const scenDrawCount = (isCommander ? 7 : 6) + scenTargetTurn;
        const effTap = effectiveTappedShareAtTurn(scenTargetTurn, pop, card.oracleId);
        // Evaluate exact colored pips + reduced generic mana (and allow Convoke to pay colored pips down to {0}).
        const scenProb =
          effMv === 0
            ? 1
            : appliedRed === 0
              ? (producerAwareTimeline[
                  Math.min(printedTargetTurn, producerAwareTimeline.length - 1)
                ] ?? 0)
              : (() => {
                  let scenBonusDist: number[] = [1, 0, 0, 0, 0, 0, 0];
                  const scenColored: Array<{ mask: number; pReady: number }> = [];
                  for (const producer of producers) {
                    if (producer.oracleId === card.oracleId) continue;
                    const prodTurn = Math.max(0, Math.ceil(producer.manaValue));
                    const readyTurn =
                      producer.isCreature && !producer.hasHaste && !producer.consumesSource
                        ? prodTurn + 1
                        : prodTurn;
                    if (readyTurn > scenTargetTurn) continue;
                    if (producer.consumesSource && prodTurn > scenTargetTurn) continue;
                    const drawWin = Math.min(pop, 6 + Math.max(1, readyTurn));
                    const pDraw =
                      producer.zone === "command"
                        ? 1
                        : hypergeometricAtLeast(pop, producer.quantity, drawWin, 1);
                    const pCast =
                      prodTurn === 0
                        ? 1
                        : hypergeometricAtLeast(pop, totalLandSources, drawWin, prodTurn);
                    const pReady = Math.min(1, pDraw * pCast);
                    if (pReady <= 0.01) continue;
                    scenBonusDist = convolveBonus(
                      scenBonusDist,
                      pReady,
                      Math.max(1, Math.min(4, Math.round(producer.netManaAmount))),
                    );
                    let pm = 0;
                    for (const c of producer.producedColors) pm |= MANA_COLOR_BITS[c];
                    if (pm !== 0) scenColored.push({ mask: pm, pReady });
                  }
                  const topMasks = scenColored
                    .sort((a, b) => b.pReady - a.pReady)
                    .map((c) => c.mask);
                  const genericDiscountToApply = canReduceColored
                    ? Math.min(effectiveGeneric, appliedRed)
                    : appliedRed;
                  let blended = 0;
                  for (let k = 0; k < scenBonusDist.length; k += 1) {
                    const w = scenBonusDist[k];
                    if (w <= 1e-6) continue;
                    blended +=
                      w *
                      evalWithTappedBlend(scenDrawCount, scenTargetTurn, effTap, {
                        reliableProdMasks: topMasks.slice(0, k),
                        extraGenericMana: k,
                        genericDiscount: genericDiscountToApply,
                      });
                  }
                  const reducedFloorProb =
                    canReduceColored && appliedRed > effectiveGeneric
                      ? hypergeometricAtLeast(
                          pop,
                          totalLandSources,
                          scenDrawCount,
                          Math.max(1, effMv),
                        )
                      : 0;
                  return Math.min(
                    1,
                    Math.max(
                      blended,
                      reducedFloorProb,
                      producerAwareTimeline[
                        Math.min(scenTargetTurn, producerAwareTimeline.length - 1)
                      ] ?? 0,
                    ),
                  );
                })();
        return {
          label,
          assumedUnits,
          effectiveManaValue: effMv,
          effectiveManaCostLabel: formatReducedManaCost(cost, appliedRed, canReduceColored),
          targetTurn: scenTargetTurn,
          producerAwareProbability:
            Math.round(Math.max(0, Math.min(1, scenProb)) * 10_000) / 10_000,
        };
      };

      const theoreticalFullUnits = Math.max(
        1,
        Math.ceil(maxTotalRed / selfCostRed.reductionPerUnit),
      );
      // Cap controller-only scaling by physical MTG limits & actual deck composition
      // (e.g. Domain in a 2-color WU deck caps at 2 basic land types -> Draco floor {12}, NOT {0};
      // Affinity for artifacts in a 12-artifact deck caps realistically by mid-game instead of assuming 12 artifacts on T5).
      let fullUnits = theoreticalFullUnits;
      if (selfCostRed.scope === "controller") {
        const snippetLower = selfCostRed.ruleSnippet.toLowerCase();
        if (/\bbasic\s+land\s+type\b/.test(snippetLower)) {
          fullUnits = Math.min(theoreticalFullUnits, maxDeckBasicLandTypes);
        } else if (/\bartifact/.test(snippetLower) || /\bimprovise\b/.test(snippetLower)) {
          fullUnits = Math.min(
            theoreticalFullUnits,
            Math.max(1, Math.round(deckArtifactCopies * 0.25 + 1)),
          );
        } else if (
          /\binstant\s+and\s+sorcery\b/.test(snippetLower) &&
          selfCostRed.kind === "graveyard-cards"
        ) {
          fullUnits = Math.min(
            theoreticalFullUnits,
            Math.max(2, Math.round(deckInstantSorceryCopies * 0.18)),
          );
        } else if (/\bdelve\b/.test(snippetLower) && selfCostRed.kind === "graveyard-cards") {
          fullUnits = Math.min(
            theoreticalFullUnits,
            Math.max(4, Math.round(deckNonlandCopies * 0.14)),
          );
        } else if (
          /\bconvoke\b|\bcreature/.test(snippetLower) &&
          selfCostRed.kind === "controller-permanents"
        ) {
          fullUnits = Math.min(
            theoreticalFullUnits,
            Math.max(2, Math.round(deckCreatureCopies * 0.22 + 2)),
          );
        }
      }
      const midUnits = Math.max(1, Math.floor(fullUnits / 2));
      const pluralUnit = (n: number, singular: string, plural: string) =>
        n === 1 ? singular : plural;
      const examples: SituationalCostProfile["examples"] = [];
      if (selfCostRed.kind === "conditional-fixed") {
        examples.push(evalConditionalScenario("Condition unmet (full printed cost)", 0));
        examples.push(
          evalConditionalScenario(
            `Condition met (-{${selfCostRed.fixedReduction ?? selfCostRed.reductionPerUnit}})`,
            1,
          ),
        );
      } else if (selfCostRed.scope === "opponents") {
        examples.push(evalConditionalScenario("1v1 / 1 opponent remaining", 1));
        examples.push(
          evalConditionalScenario("Standard 4-player pod (3 opponents)", Math.min(3, fullUnits)),
        );
      } else if (selfCostRed.scope === "all-players") {
        const [unitSg, unitPl] =
          selfCostRed.kind === "battlefield-creatures"
            ? ["creature", "creatures"]
            : selfCostRed.kind === "graveyard-cards"
              ? ["card", "cards"]
              : ["permanent", "permanents"];
        examples.push(evalConditionalScenario(`Empty board (0 ${unitPl} across all players)`, 0));
        if (midUnits > 0 && midUnits < fullUnits) {
          examples.push(
            evalConditionalScenario(
              `Moderate table (${midUnits} ${pluralUnit(midUnits, unitSg, unitPl)} across all players)`,
              midUnits,
            ),
          );
        }
        examples.push(
          evalConditionalScenario(
            `Crowded table (${fullUnits}+ ${unitPl} across all players — colored floor)`,
            fullUnits,
          ),
        );
      } else {
        const [unitSg, unitPl] =
          selfCostRed.kind === "graveyard-cards"
            ? ["card in your graveyard", "cards in your graveyard"]
            : selfCostRed.kind === "commander-casts"
              ? ["prior commander cast", "prior commander casts"]
              : ["qualifying permanent you control", "qualifying permanents you control"];
        examples.push(evalConditionalScenario(`Zero setup (0 ${unitPl})`, 0));
        if (midUnits > 0 && midUnits < fullUnits) {
          examples.push(
            evalConditionalScenario(
              `Moderate own setup (${midUnits} ${pluralUnit(midUnits, unitSg, unitPl)})`,
              midUnits,
            ),
          );
        }
        const floorTag = minColoredMana === 0 ? "free floor" : "colored floor";
        const cappedSuffix = fullUnits < theoreticalFullUnits ? " — deck cap" : ` — ${floorTag}`;
        examples.push(
          evalConditionalScenario(
            `Realistic own setup (${fullUnits} ${pluralUnit(fullUnits, unitSg, unitPl)}${cappedSuffix})`,
            fullUnits,
          ),
        );
      }

      situationalCost = situationalCostSchema.parse({
        kind: selfCostRed.kind,
        scope: selfCostRed.scope,
        printedManaValue: printedMv,
        minColoredMana,
        reductionPerUnit: selfCostRed.reductionPerUnit,
        ruleSnippet: selfCostRed.ruleSnippet,
        examples,
      });
    }

    const threeTier = computeThreeTierManaValues(card, {
      situationalMinColoredMana: situationalCost?.minColoredMana,
    });

    return {
      oracleId: card.oracleId,
      name: card.name,
      zone: card.zone,
      quantity: card.quantity,
      isMdfcSpellAndLand: isMdfc,
      rulesManaValue: threeTier.rulesManaValue,
      spellStackManaValue: threeTier.spellStackManaValue,
      ...(threeTier.spellStackManaValueMax !== threeTier.spellStackManaValue
        ? { spellStackManaValueMax: threeTier.spellStackManaValueMax }
        : {}),
      castableManaValue: Math.max(0, castableMv),
      effectiveManaSpentFloor: threeTier.effectiveManaSpentFloor,
      targetTurn,
      landOnlyOnCurve: landOnlyTimeline[targetTurn] ?? 0,
      tappedAdjustedOnCurve: tappedAdjustedTimeline[targetTurn] ?? 0,
      producerAwareOnCurve: producerAwareTimeline[targetTurn] ?? 0,
      producerAwareTimeline,
      ...(situationalCost ? { situationalCost } : {}),
    };
  };

  // Evaluate commanders first (populates `commanderTimelinesByOracle`), then mainboard spells.
  const cards = [
    ...snapshot.commanders.map(evaluateCard),
    ...snapshot.mainboard.filter((c) => !isFrontLand(c)).map(evaluateCard),
  ];

  // Build weighted conditional 0-1 MV fast-mana & M1 1-free-mulligan opening-mana profile.
  const clampProb = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
  const round4 = (v: number) => Math.round(clampProb(v) * 10_000) / 10_000;
  const round2 = (v: number) => Math.round(v * 100) / 100;
  const interpHypergeomAtLeast = (
    popSize: number,
    successes: number,
    draws: number,
    needed: number,
  ): number => {
    if (popSize <= 0) return 0;
    const clamped = Math.max(0, Math.min(popSize, successes));
    const lo = Math.floor(clamped);
    const hi = Math.ceil(clamped);
    const pLo = hypergeometricAtLeast(popSize, lo, draws, needed);
    if (hi === lo) return pLo;
    const pHi = hypergeometricAtLeast(popSize, hi, draws, needed);
    return pLo + (clamped - lo) * (pHi - pLo);
  };

  const mainNonlands = snapshot.mainboard.filter((c) => !isFrontLand(c));
  const nonArtifactColoredCopies = mainNonlands
    .filter(
      (c) => !/\bArtifact\b/.test(c.faceData[0]?.typeLine ?? c.typeLine) && c.colors.length > 0,
    )
    .reduce((s, c) => s + c.quantity, 0);
  const cheapArtifactCopies = snapshot.mainboard
    .filter(
      (c) =>
        /\bArtifact\b/.test(c.faceData[0]?.typeLine ?? c.typeLine) &&
        getEffectiveCastableCost(c, castContext).manaValue <= 2,
    )
    .reduce((s, c) => s + c.quantity, 0);
  const cheapLegendaryCopies = mainNonlands
    .filter(
      (c) =>
        /\bLegendary\b/.test(c.faceData[0]?.typeLine ?? c.typeLine) &&
        /\b(?:Creature|Planeswalker)\b/.test(c.faceData[0]?.typeLine ?? c.typeLine) &&
        getEffectiveCastableCost(c, castContext).manaValue <= 2,
    )
    .reduce((s, c) => s + c.quantity, 0);
  const cheapCreatureCopies = mainNonlands
    .filter(
      (c) =>
        /\bCreature\b/.test(c.faceData[0]?.typeLine ?? c.typeLine) &&
        getEffectiveCastableCost(c, castContext).manaValue <= 1,
    )
    .reduce((s, c) => s + c.quantity, 0);
  const minCommanderMv = snapshot.commanders.reduce(
    (min, c) => Math.min(min, getEffectiveCastableCost(c, castContext).manaValue),
    Number.POSITIVE_INFINITY,
  );

  const conditionalFastMana: ConditionalFastManaWeight[] = [];
  const landDiscardFrictionOracleIds: string[] = [];
  let weightedFastManaSources = 0;

  for (const producer of producers) {
    if (producer.zone !== "main") continue;
    const rawCard = allSnapshotCardsByOracle.get(producer.oracleId);
    if (!rawCard || isFrontLand(rawCard)) continue;
    const trueFast = isTrueFastManaProducer(producer, rawCard);
    // Include true fast mana (any MV, e.g. Moxen, Sol Ring, Mana Vault, Grim Monolith, Rituals)
    // AND 1-MV summoning-sick mana dorks (Llanowar Elves / Birds of Paradise) for opening-hand keepability,
    // while strictly excluding slow/delayed 1-MV ramp (Wayfarer's Bauble, Ragavan).
    const isOneMvDork =
      producer.manaValue <= 1 &&
      producer.isCreature &&
      !producer.hasHaste &&
      !/\bdeals?\s+combat\s+damage\b/i.test(rawCard.oracleText ?? "");
    if (!trueFast && !isOneMvDork) continue;
    if (producer.manaValue > 1 && !trueFast) continue;
    const txt = stripManaReminder(rawCard.faceData.map((f) => f.oracleText ?? "").join(" "));
    const otherPop = Math.max(1, librarySize - 1);

    let conditionKind: ConditionalFastManaWeight["conditionKind"] = "unconditional";
    let weight = 1.0;
    let supportCount = totalLandSources;

    if (/\bdiscard\s+a\s+land\s+card\b/i.test(txt)) {
      conditionKind = "discard-land";
      supportCount = totalLandSources;
      weight = hypergeometricAtLeast(otherPop, Math.min(otherPop, supportCount), 6, 1);
      landDiscardFrictionOracleIds.push(producer.oracleId);
    } else if (/\bdiscard\s+your\s+hand\b/i.test(txt)) {
      conditionKind = "discard-hand";
      supportCount = 0;
      weight = 0.3;
    } else if (/\bexile\s+a\s+nonartifact,\s+nonland\s+card\s+from\s+your\s+hand\b/i.test(txt)) {
      conditionKind = "exile-colored-card";
      supportCount = nonArtifactColoredCopies;
      weight = hypergeometricAtLeast(otherPop, Math.min(otherPop, supportCount), 6, 1);
    } else if (/\bmetalcraft\b|\bcontrol\s+three\s+or\s+more\s+artifacts\b/i.test(txt)) {
      conditionKind = "metalcraft-artifacts";
      supportCount = Math.max(0, cheapArtifactCopies - producer.quantity);
      weight = hypergeometricAtLeast(otherPop, Math.min(otherPop, supportCount), 7, 2);
    } else if (
      /\blegendary\s+creatures?\s+and\s+planeswalkers?\s+you\s+control\b|\blegendary\s+creature\s+you\s+control\b/i.test(
        txt,
      )
    ) {
      conditionKind = "legendary-control";
      supportCount =
        cheapLegendaryCopies + (Number.isFinite(minCommanderMv) && minCommanderMv <= 2 ? 1 : 0);
      const cmdWeight =
        minCommanderMv === 0 ? 0.95 : minCommanderMv <= 1 ? 0.85 : minCommanderMv <= 2 ? 0.65 : 0;
      const mainWeight =
        hypergeometricAtLeast(otherPop, Math.min(otherPop, cheapLegendaryCopies), 7, 1) * 0.85;
      weight = Math.max(cmdWeight, mainWeight, 0.2);
    } else if (/\btap\s+an\s+untapped\s+creature\s+you\s+control\b/i.test(txt)) {
      conditionKind = "tap-creature";
      supportCount =
        cheapCreatureCopies + (Number.isFinite(minCommanderMv) && minCommanderMv <= 1 ? 1 : 0);
      weight =
        minCommanderMv <= 1
          ? 0.9
          : Math.max(
              0.15,
              hypergeometricAtLeast(otherPop, Math.min(otherPop, cheapCreatureCopies), 7, 1),
            );
    } else if (producer.consumesSource) {
      conditionKind = "one-shot-burst";
      supportCount = producer.quantity;
      weight = producer.manaValue <= 1 ? 0.72 : 0.45;
    } else if (producer.isCreature && !producer.hasHaste) {
      conditionKind = "summoning-sick-dork";
      supportCount = totalLandSources;
      weight = 0.88 * hypergeometricAtLeast(otherPop, Math.min(otherPop, totalLandSources), 6, 1);
    } else if (producer.manaValue >= 2) {
      // 2-3 MV mana-positive / neutral rocks (e.g. Grim Monolith, Basalt Monolith) need 2 lands first,
      // so they give partial opening-hand acceleration weight (less than 0-1 MV rocks).
      weight = producer.manaValue === 2 ? 0.55 : 0.35;
    }

    const roundedWeight = round4(weight);
    weightedFastManaSources += producer.quantity * roundedWeight;
    conditionalFastMana.push({
      oracleId: producer.oracleId,
      name: rawCard.name,
      quantity: producer.quantity,
      conditionKind,
      weight: roundedWeight,
      supportCount,
    });
  }

  // Also credit Fast Mana Lands (Ancient Tomb, City of Traitors, Crystal Vein, Mishra's Workshop, Gemstone Caverns)
  // for their extra opening-mana acceleration above a standard 1-mana land drop.
  for (const landCard of snapshot.mainboard) {
    if (!isFrontLand(landCard)) continue;
    const fml = classifyFastManaLand(landCard);
    if (!fml) continue;
    const weight = round4(Math.min(1, fml.extraManaBonus * 0.75));
    weightedFastManaSources += landCard.quantity * weight;
    conditionalFastMana.push({
      oracleId: landCard.oracleId,
      name: landCard.name,
      quantity: landCard.quantity,
      conditionKind: fml.kind === "pregame-acceleration" ? "pregame-land" : "fast-mana-land",
      weight,
      supportCount: totalLandSources,
    });
  }

  const effectiveOpeningManaSources = round2(totalLandSources + weightedFastManaSources);
  const safeLib = Math.max(1, librarySize);
  const rawZeroLand = clampProb(
    1 - hypergeometricAtLeast(safeLib, Math.min(safeLib, totalLandSources), 7, 1),
  );
  const rawZeroToOneLand = clampProb(
    1 - hypergeometricAtLeast(safeLib, Math.min(safeLib, totalLandSources), 7, 2),
  );
  const rawUnderTwoMana = clampProb(
    1 - interpHypergeomAtLeast(safeLib, effectiveOpeningManaSources, 7, 2),
  );
  const rawFlood = clampProb(
    hypergeometricAtLeast(safeLib, Math.min(safeLib, totalLandSources), 7, 5),
  );
  const rawScrewUnion = clampProb(Math.max(rawZeroLand, rawUnderTwoMana));
  const rawKeepable = clampProb(1 - rawScrewUnion - rawFlood);
  const mullProb = clampProb(1 - rawKeepable);

  const openingManaProfile: OpeningManaProfile = {
    librarySize: safeLib,
    totalLandSources,
    weightedFastManaSources: round2(weightedFastManaSources),
    effectiveOpeningManaSources,
    conditionalFastMana,
    landDiscardFrictionOracleIds: [...new Set(landDiscardFrictionOracleIds)],
    raw7Card: {
      zeroLandProbability: round4(rawZeroLand),
      zeroToOneLandProbability: round4(rawZeroToOneLand),
      underTwoManaProbability: round4(rawUnderTwoMana),
      keepableOpeningProbability: round4(rawKeepable),
    },
    withOneFreeMulligan: {
      zeroLandProbability: round4(mullProb * rawZeroLand),
      zeroToOneLandProbability: round4(mullProb * rawZeroToOneLand),
      underTwoManaProbability: round4(mullProb * rawUnderTwoMana),
      keepableOpeningProbability: round4(1 - mullProb * mullProb),
    },
  };

  // Deck-level 3-tier MTG CR mana value profile & sensitivity detection
  const nonlandCopiesTotal = cards.reduce((s, c) => s + c.quantity, 0);
  const allDeckCopiesTotal = nonlandCopiesTotal + frontLandCount;
  const castableMvWeightedSum = cards.reduce(
    (s, c) => s + (c.castableManaValue ?? 0) * c.quantity,
    0,
  );
  const rulesMvWeightedSum = cards.reduce((s, c) => s + (c.rulesManaValue ?? 0) * c.quantity, 0);
  const highRulesMvCardCount = cards.reduce(
    (s, c) => s + ((c.rulesManaValue ?? 0) >= 6 ? c.quantity : 0),
    0,
  );
  const freeOrZeroManaSpentSpellCount = cards.reduce(
    (s, c) => s + ((c.effectiveManaSpentFloor ?? c.castableManaValue ?? 1) === 0 ? c.quantity : 0),
    0,
  );

  const caresAboutCardRulesMvOracleIds: string[] = [];
  const caresAboutSpellStackMvOracleIds: string[] = [];
  const caresAboutManaSpentOracleIds: string[] = [];

  for (const rawCard of [...snapshot.commanders, ...snapshot.mainboard]) {
    const txt = stripManaReminder(
      rawCard.faceData.map((f) => f.oracleText ?? "").join("\n") || rawCard.oracleText || "",
    );
    if (!txt) continue;
    if (
      /\bequal\s+to\s+(?:that|the\s+(?:exiled|revealed|discarded|sacrificed|milled))\s+card['’]s\s+mana\s+value\b/i.test(
        txt,
      ) ||
      /\b(?:loses?\s+life|deals?\s+damage|create\s+[^.\n]+?tokens?)\s+[^.\n]*\bequal\s+to\s+(?:that|its|the\s+(?:revealed|exiled))\s+(?:card['’]s\s+)?mana\s+value\b/i.test(
        txt,
      ) ||
      /\bcard\s+with\s+(?:an?\s+)?(?:odd|even)\s+mana\s+value\b/i.test(txt)
    ) {
      caresAboutCardRulesMvOracleIds.push(rawCard.oracleId);
    }
    if (
      /\bwhenever\s+(?:you|a\s+player|an\s+opponent)\s+casts?\s+a\s+[^.\n]*spell\s+with\s+mana\s+value\b/i.test(
        txt,
      ) ||
      /\bcascade\b/i.test(txt) ||
      /\bequal\s+to\s+(?:that\s+spell['’]s\s+mana\s+value|the\s+mana\s+value\s+of\s+(?:that|the)\s+spell)\b/i.test(
        txt,
      ) ||
      /\bcounter\s+target\s+spell\s+with\s+mana\s+value\b/i.test(txt)
    ) {
      caresAboutSpellStackMvOracleIds.push(rawCard.oracleId);
    }
    if (
      /\b(?:amount\s+of\s+|colors?\s+of\s+|no\s+)?mana\s+(?:was\s+)?spent\s+to\s+cast\b/i.test(
        txt,
      ) ||
      /\b(?:converge|adamant|sunburst)\b/i.test(txt)
    ) {
      caresAboutManaSpentOracleIds.push(rawCard.oracleId);
    }
  }

  const manaValueProfile: DeckManaValueProfile = {
    averageCastableNonlandMv:
      nonlandCopiesTotal > 0 ? round2(castableMvWeightedSum / nonlandCopiesTotal) : 0,
    averageRulesNonlandMv:
      nonlandCopiesTotal > 0 ? round2(rulesMvWeightedSum / nonlandCopiesTotal) : 0,
    averageRulesAllCardsMv:
      allDeckCopiesTotal > 0 ? round2(rulesMvWeightedSum / allDeckCopiesTotal) : 0,
    highRulesMvCardCount,
    freeOrZeroManaSpentSpellCount,
    caresAboutCardRulesMvOracleIds: [...new Set(caresAboutCardRulesMvOracleIds)].sort(),
    caresAboutSpellStackMvOracleIds: [...new Set(caresAboutSpellStackMvOracleIds)].sort(),
    caresAboutManaSpentOracleIds: [...new Set(caresAboutManaSpentOracleIds)].sort(),
  };

  return manaAnalysisV2Schema.parse({
    schemaVersion: "ManaAnalysisV2@2",
    policyVersion: options.policyVersion,
    model: options.model,
    quantities: {
      frontLandCount,
      mdfcBackLandCount,
      totalLandSources,
      alwaysTappedLands,
      conditionalTappedLands,
      untappedLands,
      bounceLands,
      fetchLands,
      nonlandProducers,
    },
    pipDemand,
    landSources,
    producerSources,
    landDrops,
    openingManaProfile,
    manaValueProfile,
    cards,
  });
}
