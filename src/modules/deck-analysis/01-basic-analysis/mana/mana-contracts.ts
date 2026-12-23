import { z } from "zod";
import { type ManaColor } from "@/lib/tier0/mana";
import { type NodeManifest, type ResolvedDeckSnapshot } from "@/lib/workflow/contracts";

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

export type ColorRecord = Record<ManaColor, number>;
export const colorRecordSchema = z.strictObject({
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

export const openingManaMetricsSchema = z.strictObject({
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
