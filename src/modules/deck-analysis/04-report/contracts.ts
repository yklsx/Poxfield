import { z } from "zod";
import {
  actionableWatchoutCategorySchema,
  bracketAssessmentV2Schema,
  comboDispositionSchema,
  comboOutletCategorySchema,
  deckFeatureVectorV2Schema,
  evidenceConfidenceAssessmentV2Schema,
  manaScrewProfileSchema,
  powerEstimateV2Schema,
  powerRangeDriversSchema,
  reviewEvaluationPublicSummarySchema,
  structuralDiagnosticSchema,
} from "../03-review-and-evaluation/contracts";
import {
  discoveredEngineKindSchema,
  engineOutletKindSchema,
} from "../02-advanced-analysis/engine-discovery/engine-discovery-v1";
import { comboPrerequisiteBucketSchema } from "../02-advanced-analysis/combos/combo-v2";
import {
  mechanismFamilyV2,
  synergyAnchorSchema,
} from "../02-advanced-analysis/synergies/mechanism-engine-v2";

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);
const nonEmptyText = z.string().min(1);
const unitInterval = z.number().finite().min(0).max(1);
const score10 = z.number().finite().min(0).max(10);
const nonNegInt = z.number().int().nonnegative();
const positiveInt = z.number().int().positive();
const bracketNumber = z.number().int().min(1).max(5);
const manaColorEnum = z.enum(["W", "U", "B", "R", "G", "C"]);
const identityColorEnum = z.enum(["W", "U", "B", "R", "G"]);

export const reportPolicyV2Schema = z.strictObject({
  schemaVersion: z.literal("ReportPolicyV2@1"),
  version: nonEmptyText,
  locale: z.literal("en-US"),
  maxSynergyThemesInReport: positiveInt.max(40),
  maxSynergyChainsInReport: positiveInt.max(30),
  maxCastabilityBottlenecks: positiveInt.max(20),
  maxRule0Watchouts: positiveInt.max(10),
  maxSampleMembersPerTheme: positiveInt.max(16),
  maxGoalTargetsPerCategory: positiveInt.max(25),
  enforceStrictNarrativeGrounding: z.literal(true),
});
export type ReportPolicyV2 = z.infer<typeof reportPolicyV2Schema>;

export const reportNarrativePackageSchema = z.strictObject({
  schemaVersion: z.literal("ReportNarrativePackage@1"),
  provenance: z.strictObject({
    executionKind: z.enum(["agent-simulated-narrative", "offline-fixture"]),
    authorId: nonEmptyText,
    modelLabel: nonEmptyText,
    productionPublished: z.literal(false),
    generatedAt: nonEmptyText,
  }),
  snapshotHash: sha256Schema,
  executiveSummary: nonEmptyText.max(1200),
  playPatternNotes: z.array(nonEmptyText.max(500)).min(1).max(8),
  citedOracleIds: z.array(nonEmptyText),
  citedRouteIds: z.array(nonEmptyText),
  citedDiagnosticIds: z.array(nonEmptyText),
  citedPowerPointEstimate: score10.optional(),
  citedRecommendedBracket: bracketNumber.optional(),
});
export type ReportNarrativePackage = z.infer<typeof reportNarrativePackageSchema>;

export const safeCardSummarySchema = z.strictObject({
  oracleId: nonEmptyText,
  name: nonEmptyText,
  quantity: positiveInt,
  zone: z.enum(["command", "main"]),
  manaCost: z.string().nullable(),
  manaValue: z.number().nonnegative(),
  typeLine: nonEmptyText,
  colorIdentity: z.array(identityColorEnum),
  isLand: z.boolean(),
});
export type SafeCardSummary = z.infer<typeof safeCardSummarySchema>;

export const module4AlignedInputV1Schema = z.strictObject({
  schemaVersion: z.literal("Module4AlignedInput@1"),
  snapshotId: nonEmptyText,
  snapshotHash: sha256Schema,
  basicHandoffHash: sha256Schema,
  advancedHandoffHash: sha256Schema,
  reviewHandoffHash: sha256Schema,
  policy: reportPolicyV2Schema,
  safeCards: z.array(safeCardSummarySchema).min(1),
  publicSummary: reviewEvaluationPublicSummarySchema,
});
export const module4AlignedInputV2Schema = module4AlignedInputV1Schema.extend({
  schemaVersion: z.literal("Module4AlignedInput@2"),
});
export const module4AlignedInputSchema = z.union([
  module4AlignedInputV1Schema,
  module4AlignedInputV2Schema,
]);
export type Module4AlignedInput = z.infer<typeof module4AlignedInputSchema>;

export const resolvedCardRefSchema = z.strictObject({
  oracleId: nonEmptyText,
  name: nonEmptyText,
});
export type ResolvedCardRef = z.infer<typeof resolvedCardRefSchema>;

export const bracketAdjustmentLeverSchema = z.strictObject({
  schemaVersion: z.literal("BracketAdjustmentLever@1"),
  leverId: nonEmptyText,
  category: z.enum([
    "game-changers",
    "permanent-fast-mana",
    "early-two-card-combos",
    "late-two-card-combos",
    "bracket-4-combos",
    "bracket-3-combos",
    "extra-turns",
    "mass-land-denial",
    "cedh-metagame-profile",
  ]),
  currentFloorBracket: bracketNumber,
  projectedFloorIfRemoved: bracketNumber,
  affectedCards: z.array(resolvedCardRefSchema).min(1),
  summary: nonEmptyText,
});
export type BracketAdjustmentLever = z.infer<typeof bracketAdjustmentLeverSchema>;

export const rule0BriefSchema = z.strictObject({
  schemaVersion: z.literal("Rule0Brief@1"),
  headline: nonEmptyText,
  planSpeedTier: z.enum(["fast", "midrange", "late"]),
  winWindowSummary: nonEmptyText,
  primaryPlanSummaries: z.array(nonEmptyText),
  bracketSummary: nonEmptyText,
  confirmedComboSummaries: z.array(nonEmptyText),
  keyStrengths: z.array(nonEmptyText),
  keyWatchouts: z.array(nonEmptyText),
  caveat: nonEmptyText,
});
export type Rule0Brief = z.infer<typeof rule0BriefSchema>;

export const enrichedGamePlanPhaseSchema = z.strictObject({
  claimId: nonEmptyText,
  phase: z.enum(["opening", "development", "conversion", "closing"]),
  description: nonEmptyText,
  verdict: z.enum(["accepted", "rejected", "unresolved"]),
  evidenceCards: z.array(resolvedCardRefSchema),
});
export type EnrichedGamePlanPhase = z.infer<typeof enrichedGamePlanPhaseSchema>;

export const feasibilityTimelinePointSchema = z.strictObject({
  turn: positiveInt,
  acquisitionProbability: unitInterval,
  manaProbability: unitInterval,
  zoneTimingFactor: unitInterval,
  jointProbability: unitInterval,
});
export type FeasibilityTimelinePoint = z.infer<typeof feasibilityTimelinePointSchema>;

export const enrichedGamePlanPathSchema = z.strictObject({
  claimId: nonEmptyText,
  summary: nonEmptyText,
  verdict: z.enum(["accepted", "unresolved"]),
  commanderDependence: z.enum(["required", "helps", "independent"]),
  requiredZones: z.array(nonEmptyText),
  actions: z.array(nonEmptyText),
  interruptions: z.array(nonEmptyText),
  recovery: nonEmptyText,
  manaThreshold: nonNegInt.nullable(),
  keySlots: z.array(resolvedCardRefSchema),
  evidenceCards: z.array(resolvedCardRefSchema),
  feasibility: z.strictObject({
    status: z.enum(["feasible", "conditional-feasible", "infeasible", "inactive"]),
    earliestViableTurn: positiveInt.nullable(),
    typicalViableTurn: positiveInt.nullable(),
    turn5JointProbability: unitInterval.nullable(),
    turn7JointProbability: unitInterval.nullable(),
    turn10JointProbability: unitInterval.nullable(),
    commanderTaxFragility: unitInterval.nullable(),
    commanderTaxBaseline: unitInterval.nullable(),
    commanderTaxAfterOneRemoval: unitInterval.nullable(),
    commanderTaxAfterTwoRemovals: unitInterval.nullable(),
    blockingFactors: z.array(nonEmptyText),
    timeline: z.array(feasibilityTimelinePointSchema),
  }),
});
export type EnrichedGamePlanPath = z.infer<typeof enrichedGamePlanPathSchema>;

export const reportComboEntrySchema = z.strictObject({
  routeId: nonEmptyText,
  components: z.array(resolvedCardRefSchema).min(1),
  isTwoCardCombo: z.boolean(),
  comboDisposition: comboDispositionSchema.optional(),
  outletCategory: comboOutletCategorySchema.optional(),
  prerequisiteBucket: comboPrerequisiteBucketSchema.optional(),
  resolutionNote: z.string().nullable().optional(),
  manaThreshold: nonNegInt,
  tutorAssistedSlots: nonNegInt,
  manaNeededText: z.string().nullable(),
  prerequisites: z.array(nonEmptyText),
  steps: z.array(nonEmptyText),
  results: z.array(nonEmptyText),
  sharedBottleneckCards: z.array(resolvedCardRefSchema),
  feasibilityStatus: z.enum(["feasible", "conditional-feasible", "infeasible", "inactive"]),
  earliestViableTurn: positiveInt.nullable(),
  typicalViableTurn: positiveInt.nullable(),
  turn3JointProbability: unitInterval.nullable(),
  turn5JointProbability: unitInterval.nullable(),
  turn7JointProbability: unitInterval.nullable(),
  turn10JointProbability: unitInterval.nullable(),
  blockingFactors: z.array(nonEmptyText),
  timeline: z.array(feasibilityTimelinePointSchema),
});
export type ReportComboEntry = z.infer<typeof reportComboEntrySchema>;

export const reportExcludedComboSchema = z.strictObject({
  routeId: nonEmptyText,
  components: z.array(resolvedCardRefSchema).min(1),
  exclusionReason: z.enum([
    "rejected-in-review",
    "infeasible-in-feasibility",
    "unresolved-outside-module3",
    "low-probability-in-window",
    "unresolved-condition",
  ]),
  comboDisposition: comboDispositionSchema.optional(),
  outletCategory: comboOutletCategorySchema.optional(),
  prerequisiteBucket: comboPrerequisiteBucketSchema.optional(),
  isTwoCardCombo: z.boolean().optional(),
  manaThreshold: nonNegInt.optional(),
  manaNeededText: z.string().nullable().optional(),
  earliestViableTurn: positiveInt.nullable().optional(),
  typicalViableTurn: positiveInt.nullable().optional(),
  prerequisites: z.array(nonEmptyText).optional(),
  steps: z.array(nonEmptyText).optional(),
  results: z.array(nonEmptyText).optional(),
  unresolvedGaps: z.array(nonEmptyText).optional(),
  resolutionNote: z.string().nullable().optional(),
  turn7JointProbability: unitInterval.nullable(),
  turn10JointProbability: unitInterval.nullable(),
  blockingFactors: z.array(nonEmptyText),
  detail: nonEmptyText,
});
export type ReportExcludedCombo = z.infer<typeof reportExcludedComboSchema>;

export const reportDeckWinLineReachabilitySchema = z.strictObject({
  precisionNote: nonEmptyText,
  uniqueVerifiedRouteCount: nonNegInt,
  mergedFamilyCount: nonNegInt,
  sharedBottleneckCards: z.array(resolvedCardRefSchema),
  deckOutletCards: z.array(resolvedCardRefSchema),
  families: z.array(
    z.strictObject({
      familyId: nonEmptyText,
      outletCategory: comboOutletCategorySchema,
      routeCount: positiveInt,
      coreCards: z.array(resolvedCardRefSchema),
      interchangeableSlots: z.array(z.array(resolvedCardRefSchema)),
      needsOutletToWin: z.boolean(),
      manaThreshold: nonNegInt,
      turn5EngineProbability: unitInterval,
      turn7EngineProbability: unitInterval,
      turn10EngineProbability: unitInterval,
      turn5WinProbability: unitInterval,
      turn7WinProbability: unitInterval,
      turn10WinProbability: unitInterval,
    }),
  ),
  timeline: z.array(
    z.strictObject({
      turn: positiveInt,
      anyEngineLowerBound: unitInterval,
      anyEngineEstimate: unitInterval,
      anyEngineUpperBound: unitInterval,
      anyWinLineLowerBound: unitInterval,
      anyWinLineEstimate: unitInterval,
      anyWinLineUpperBound: unitInterval,
    }),
  ),
  earliestAnyEngineTurn: positiveInt.nullable(),
  typicalAnyEngineTurn: positiveInt.nullable(),
  earliestAnyWinLineTurn: positiveInt.nullable(),
  typicalAnyWinLineTurn: positiveInt.nullable(),
});
export type ReportDeckWinLineReachability = z.infer<typeof reportDeckWinLineReachabilitySchema>;

export const situationalCostSpellReportSchema = z.strictObject({
  card: resolvedCardRefSchema,
  printedCost: z.string().nullable(),
  printedManaValue: z.number().nonnegative(),
  scope: z.enum(["all-players", "controller", "opponents"]),
  scopeLabel: nonEmptyText,
  reductionTarget: nonEmptyText,
  minColoredMana: nonNegInt,
  unconditionalOnCurveProbability: unitInterval,
  scenarios: z
    .array(
      z.strictObject({
        label: nonEmptyText,
        assumedCount: nonNegInt,
        effectiveManaCost: nonEmptyText,
        effectiveManaValue: nonNegInt,
        targetTurn: positiveInt,
        producerAwareProbability: unitInterval,
      }),
    )
    .min(1),
});
export type SituationalCostSpellReport = z.infer<typeof situationalCostSpellReportSchema>;

export const reportCandidateLoopSchema = z.strictObject({
  loopId: nonEmptyText,
  cards: z.array(resolvedCardRefSchema).min(1),
  families: z.array(mechanismFamilyV2).min(1),
  status: z.literal("candidate-loop-unverified"),
  reason: nonEmptyText,
});
export type ReportCandidateLoop = z.infer<typeof reportCandidateLoopSchema>;

export const reportSynergyThemeSchema = z.strictObject({
  family: mechanismFamilyV2,
  target: resolvedCardRefSchema,
  event: nonEmptyText,
  activeSupportCount: nonNegInt,
  absorbedIntoComboCount: nonNegInt,
  sampleMembers: z.array(resolvedCardRefSchema),
});
export type ReportSynergyTheme = z.infer<typeof reportSynergyThemeSchema>;

export const reportSynergyChainSchema = z.strictObject({
  mechanismId: nonEmptyText,
  cards: z.array(resolvedCardRefSchema).min(2),
  families: z.array(mechanismFamilyV2).min(1),
});
export type ReportSynergyChain = z.infer<typeof reportSynergyChainSchema>;

export const reportSynergyAnchorSchema = z.strictObject({
  card: resolvedCardRefSchema,
  anchorRole: synergyAnchorSchema.shape.anchorRole,
  activeEdgeCount: nonNegInt,
  weightedSupportCopies: nonNegInt,
  topFamilies: z.array(mechanismFamilyV2),
});
export type ReportSynergyAnchor = z.infer<typeof reportSynergyAnchorSchema>;

export const reportOpeningManaProfileSchema = z.strictObject({
  totalLandSources: nonNegInt,
  weightedFastManaSources: z.number().finite().nonnegative(),
  effectiveOpeningManaSources: z.number().finite().nonnegative(),
  mulliganAdjustedUnkeepableProb: unitInterval,
  mulliganAdjustedZeroLandProb: unitInterval,
  screwRiskLevel: z.enum(["none", "warning", "critical"]),
  effectiveScrewRisk: unitInterval,
  landDiscardFrictionCards: z.array(resolvedCardRefSchema),
});
export type ReportOpeningManaProfile = z.infer<typeof reportOpeningManaProfileSchema>;

export const reportManaValueProfileSchema = z.strictObject({
  castableAvgMv: z.number().finite().nonnegative(),
  rulesAvgMv: z.number().finite().nonnegative(),
  spellStackAvgMv: z.number().finite().nonnegative(),
  effectiveSpentAvgMv: z.number().finite().nonnegative(),
  highRulesMvCount: nonNegInt,
  zeroSpentSpellCount: nonNegInt,
  caresAboutCardRulesMvCards: z.array(resolvedCardRefSchema),
  caresAboutSpellStackMvCards: z.array(resolvedCardRefSchema),
  caresAboutManaSpentCards: z.array(resolvedCardRefSchema),
});
export type ReportManaValueProfile = z.infer<typeof reportManaValueProfileSchema>;

export const fineRoleSummaryEntrySchema = z.strictObject({
  majorCategory: z.enum([
    "mana-acceleration",
    "draw-selection",
    "tutor",
    "recursion",
    "interaction",
    "win-condition",
    "engine-synergy",
    "utility-tempo",
  ]),
  majorLabel: nonEmptyText,
  fineRole: nonEmptyText,
  fineLabel: nonEmptyText,
  count: nonNegInt,
  repeatableCount: nonNegInt,
  cards: z.array(resolvedCardRefSchema),
  traitsNote: z.string().nullable().optional(),
});
export type FineRoleSummaryEntry = z.infer<typeof fineRoleSummaryEntrySchema>;

export const reportAntiSynergyHighlightSchema = z.strictObject({
  family: mechanismFamilyV2,
  source: resolvedCardRefSchema.nullable(),
  affectedCardCount: positiveInt,
  relationCount: positiveInt,
  verdict: z.enum(["accepted", "unresolved"]),
  sampleAffectedCards: z.array(resolvedCardRefSchema),
});
export type ReportAntiSynergyHighlight = z.infer<typeof reportAntiSynergyHighlightSchema>;

export const enrichedDiagnosticSchema = z.strictObject({
  diagnosticId: nonEmptyText,
  category: structuralDiagnosticSchema.shape.category,
  severity: structuralDiagnosticSchema.shape.severity,
  title: nonEmptyText,
  summary: nonEmptyText,
  affectedCards: z.array(resolvedCardRefSchema),
  goalFocusTags: z
    .array(
      z.enum([
        "improve-consistency",
        "lower-bracket-or-power",
        "preserve-theme",
        "increase-resilience",
        "mana-tempo",
        "combo-reliability",
      ]),
    )
    .min(1),
});
export type EnrichedDiagnostic = z.infer<typeof enrichedDiagnosticSchema>;

export const manaBaseDeepDiveSchema = z.strictObject({
  manaCurve: z.array(
    z.strictObject({
      bucket: z.enum(["0", "1", "2", "3", "4", "5", "6", "7+"]),
      count: nonNegInt,
      share: unitInterval,
    }),
  ),
  averageNonlandManaValue: z.number().nonnegative(),
  medianNonlandManaValue: z.number().nonnegative(),
  earlySpellDensity: unitInterval,
  freeAlternativeCostSpells: z.array(resolvedCardRefSchema),
  typeBreakdown: z.array(
    z.strictObject({
      cardType: nonEmptyText,
      count: nonNegInt,
      share: unitInterval,
    }),
  ),
  landDropTimeline: z.array(
    z.strictObject({
      turn: positiveInt,
      probability: unitInterval,
    }),
  ),
  colorBreakdown: z.array(
    z.strictObject({
      color: manaColorEnum,
      pipDemand: z.number().nonnegative(),
      pipShare: unitInterval,
      landSources: nonNegInt,
      producerSources: nonNegInt,
      totalSources: nonNegInt,
    }),
  ),
  landSummary: z.strictObject({
    totalLandSources: nonNegInt,
    frontLandCount: nonNegInt,
    mdfcBackLandCount: nonNegInt,
    untappedLands: nonNegInt,
    conditionalTappedLands: nonNegInt,
    alwaysTappedLands: nonNegInt,
    bounceLands: nonNegInt,
    fetchLands: nonNegInt,
    nonlandProducers: nonNegInt,
    turn4LandDropProbability: unitInterval,
    alwaysTappedLandCards: z.array(resolvedCardRefSchema),
    entryUntappers: z.array(resolvedCardRefSchema),
    battlefieldLandGrants: z.array(
      z.strictObject({
        source: resolvedCardRefSchema,
        effectKind: nonEmptyText,
        grantedSubtypes: z.array(nonEmptyText),
        statement: nonEmptyText,
      }),
    ),
  }),
  castabilityBottlenecks: z.array(
    z.strictObject({
      card: resolvedCardRefSchema,
      manaCost: z.string().nullable(),
      targetTurn: positiveInt,
      landOnlyOnCurve: unitInterval.optional(),
      tappedAdjustedOnCurve: unitInterval.optional(),
      producerAwareOnCurve: unitInterval,
    }),
  ),
  situationalCostSpells: z.array(situationalCostSpellReportSchema).optional(),
  openingManaProfile: reportOpeningManaProfileSchema.optional(),
  manaValueProfile: reportManaValueProfileSchema.optional(),
  accelerationProfile: z.strictObject({
    fastManaZeroOneMvCount: nonNegInt,
    twoMvRampCount: nonNegInt,
    threePlusMvRampCount: nonNegInt,
    ritualBurstCount: nonNegInt,
    costReductionCount: nonNegInt,
    fastManaCards: z.array(resolvedCardRefSchema),
    costReductionSummaries: z.array(
      z.strictObject({
        card: resolvedCardRefSchema,
        genericAmount: nonNegInt,
        matchingCardCount: nonNegInt,
        matchingCopyCount: nonNegInt.optional(),
        statement: nonEmptyText,
      }),
    ),
  }),
});
export type ManaBaseDeepDive = z.infer<typeof manaBaseDeepDiveSchema>;

export const functionalRoleCardEntrySchema = z.strictObject({
  card: resolvedCardRefSchema,
  manaValue: z.number().nonnegative(),
  manaCost: z.string().nullable(),
  repeatable: z.boolean(),
  isCommander: z.boolean(),
  isInstantOrFlash: z.boolean(),
  isFreeAltCost: z.boolean(),
  subRoles: z.array(nonEmptyText),
  fineRoles: z.array(nonEmptyText).optional(),
  agency: z.enum(["self-contained", "opponent-driven", "setup-dependent"]).optional(),
  drawQuality: z
    .enum([
      "selection-plus-draw",
      "blind-draw",
      "pure-topdeck-selection",
      "impulse-or-topdeck-play",
    ])
    .optional(),
});
export type FunctionalRoleCardEntry = z.infer<typeof functionalRoleCardEntrySchema>;

export const tutorSearchPoolEntrySchema = z.strictObject({
  card: resolvedCardRefSchema,
  manaValue: z.number().nonnegative(),
  activationManaCost: nonNegInt.optional(),
  abilityLabel: nonEmptyText.optional(),
  qualifier: z.string().nullable(),
  status: z.enum(["exact", "typed-upper-bound", "depends-on-target", "unsupported"]),
  targetCount: nonNegInt.nullable(),
  isFlexibleTutor: z.boolean(),
  sampleTargets: z.array(resolvedCardRefSchema),
});
export type TutorSearchPoolEntry = z.infer<typeof tutorSearchPoolEntrySchema>;

export const functionalRoleBreakdownSchema = z.strictObject({
  drawAndAdvantage: z.strictObject({
    totalOracles: nonNegInt,
    repeatableOracles: nonNegInt,
    oneShotOracles: nonNegInt,
    commandZoneDrawEngines: z.array(resolvedCardRefSchema),
    cards: z.array(functionalRoleCardEntrySchema),
  }),
  manaAcceleration: z.strictObject({
    totalOracles: nonNegInt,
    cards: z.array(functionalRoleCardEntrySchema),
  }),
  interaction: z.strictObject({
    totalOracles: nonNegInt,
    instantOrFlashRatio: unitInterval,
    averageEffectiveManaValue: z.number().nonnegative(),
    coveredAxes: z.array(nonEmptyText),
    bySubRole: z.array(
      z.strictObject({
        subRole: nonEmptyText,
        count: nonNegInt,
        cards: z.array(resolvedCardRefSchema),
      }),
    ),
    freeInteractionCards: z.array(resolvedCardRefSchema),
    cards: z.array(functionalRoleCardEntrySchema),
  }),
  tutorsAndRecursion: z.strictObject({
    totalRoleOracles: nonNegInt,
    flexibleTutorCount: nonNegInt,
    exactSearchPoolCount: nonNegInt,
    searchPools: z.array(tutorSearchPoolEntrySchema),
    recursionCards: z.array(functionalRoleCardEntrySchema),
  }),
  decisiveNonComboClosers: z.array(
    z.strictObject({
      card: resolvedCardRefSchema,
      category: z.enum([
        "alternate-win",
        "scalable-x-finisher",
        "extra-turn-haymaker",
        "mass-overrun",
        "storm-finisher",
        "polymorph-cheat-finisher",
        "asymmetric-reset-closer",
      ]),
      manaCost: z.string().nullable(),
      tutorableInDeck: z.boolean(),
    }),
  ),
  fineRoleSummary: z.array(fineRoleSummaryEntrySchema).optional(),
});
export type FunctionalRoleBreakdown = z.infer<typeof functionalRoleBreakdownSchema>;

export const dimensionExplanationSchema = z.strictObject({
  dimension: z.enum([
    "speed",
    "consistency",
    "interaction",
    "resilience",
    "winConditionQuality",
    "resourcePressure",
  ]),
  label: nonEmptyText,
  score: score10,
  drivers: z.array(nonEmptyText).min(1),
});
export type DimensionExplanation = z.infer<typeof dimensionExplanationSchema>;

export const archetypeProfileSchema = z.strictObject({
  primaryArchetype: nonEmptyText,
  primaryStyle: z.enum(["Aggro", "Engine", "Control", "Combo"]).optional(),
  clarity: z.enum(["strong", "moderate", "mixed"]).optional(),
  styleShares: z
    .strictObject({
      Aggro: unitInterval,
      Engine: unitInterval,
      Control: unitInterval,
      Combo: unitInterval,
    })
    .optional(),
  secondaryArchetypes: z.array(nonEmptyText),
  dominantSubtype: z
    .strictObject({
      subtype: nonEmptyText,
      count: positiveInt,
      share: unitInterval,
    })
    .nullable(),
  themeTags: z.array(nonEmptyText),
});
export type ArchetypeProfile = z.infer<typeof archetypeProfileSchema>;

export const playExperienceCategorySchema = z.strictObject({
  category: z.enum([
    "fast-mana-rocks",
    "free-interaction",
    "efficient-tutors",
    "stax-and-taxes",
    "extra-turns",
    "mass-land-denial",
    "board-wipes",
    "theft-and-clone",
    "hand-disruption-and-discard",
    "compact-combos",
  ]),
  label: nonEmptyText,
  count: nonNegInt,
  cards: z.array(resolvedCardRefSchema),
});
export type PlayExperienceCategory = z.infer<typeof playExperienceCategorySchema>;

export const playExperienceProfileSchema = z.strictObject({
  disclaimer: nonEmptyText,
  overallFrictionTier: z.enum(["Low", "Moderate", "High", "Extreme"]),
  totalFlaggedCards: nonNegInt,
  categories: z.array(playExperienceCategorySchema),
});
export type PlayExperienceProfile = z.infer<typeof playExperienceProfileSchema>;

export const openingHandProfileSchema = z.strictObject({
  librarySize: positiveInt,
  totalLandSources: nonNegInt,
  landBuckets: z.strictObject({
    zeroToOne: unitInterval,
    twoToFour: unitInterval,
    fivePlus: unitInterval,
  }),
  keepableHandProbabilities: z.array(
    z.strictObject({
      metric: nonEmptyText,
      label: nonEmptyText,
      countInLibrary: nonNegInt,
      raw7CardProbability: unitInterval,
      withFreeMulliganProbability: unitInterval,
    }),
  ),
  expectedManaTimeline: z.array(
    z.strictObject({
      turn: positiveInt,
      expectedLands: z.number().nonnegative(),
      expectedFastManaBonus: z.number().nonnegative(),
      expectedTotalMana: z.number().nonnegative(),
    }),
  ),
  commanderCastTurns: z.array(
    z.strictObject({
      card: resolvedCardRefSchema,
      manaCost: z.string().nullable(),
      targetTurn: positiveInt,
      byTurnMinus1Probability: unitInterval.nullable().optional(),
      onCurveProbability: unitInterval,
      byTurnPlus1Probability: unitInterval,
      byTurnPlus2Probability: unitInterval,
      byTurn: z
        .array(
          z.strictObject({
            turn: positiveInt,
            probability: unitInterval,
          }),
        )
        .optional(),
    }),
  ),
});
export type OpeningHandProfile = z.infer<typeof openingHandProfileSchema>;

export const velocityProfileSchema = z.strictObject({
  weightedAverageCastableTurn: z.number().nonnegative(),
  byTurn: z.array(
    z.strictObject({
      turn: positiveInt,
      castableSpellCount: nonNegInt,
      castableShare: unitInterval,
      averageCastProbability: unitInterval,
    }),
  ),
});
export type VelocityProfile = z.infer<typeof velocityProfileSchema>;

export const vulnerabilityAxisSchema = z.strictObject({
  axis: z.enum([
    "graveyard-hate",
    "commander-removal",
    "artifact-enchantment-hate",
    "stack-and-rule-of-law",
    "board-wipes",
  ]),
  label: nonEmptyText,
  rating: z.enum(["Low", "Moderate", "High", "Severe"]),
  rationale: nonEmptyText,
  keyExposedCards: z.array(resolvedCardRefSchema),
});
export type VulnerabilityAxis = z.infer<typeof vulnerabilityAxisSchema>;

export const vulnerabilityProfileSchema = z.strictObject({
  overallExposureSummary: nonEmptyText,
  missingInteractionAxes: z.array(nonEmptyText),
  hateAxes: z.array(vulnerabilityAxisSchema).length(5),
});
export type VulnerabilityProfile = z.infer<typeof vulnerabilityProfileSchema>;

export const cardDirectoryEntrySchema = z.strictObject({
  card: resolvedCardRefSchema,
  zone: z.enum(["command", "main"]),
  quantity: positiveInt,
  manaCost: z.string().nullable(),
  manaValue: z.number().nonnegative(),
  typeLine: nonEmptyText,
  colorIdentity: z.array(identityColorEnum),
  isLand: z.boolean(),
  isAlwaysTappedLand: z.boolean(),
  isFreeAltCost: z.boolean(),
  roles: z.array(
    z.enum(["draw-selection", "tutor", "recursion", "mana-acceleration", "interaction"]),
  ),
  interactionSubRoles: z.array(
    z.enum([
      "single-removal",
      "board-wipe",
      "counterspell",
      "graveyard-hate",
      "stax-lock",
      "protection",
      "theft-control",
    ]),
  ),
  bracketFlags: z.array(
    z.enum(["game-changer", "extra-turn", "mass-land-denial", "active-two-card-combo"]),
  ),
  confirmedComboCount: nonNegInt,
  synergyConnectionCount: nonNegInt,
  onCurveCastability: unitInterval.nullable(),
  situationalCostNote: z.string().nullable().optional(),
  fineRoles: z.array(nonEmptyText).optional(),
  categoryTags: z.array(nonEmptyText),
});
export type CardDirectoryEntry = z.infer<typeof cardDirectoryEntrySchema>;

export const reportHighlightGroupSchema = z.strictObject({
  groupId: nonEmptyText,
  section: z.enum([
    "roles",
    "mana",
    "bracket",
    "combos",
    "synergy",
    "play-experience",
    "vulnerability",
  ]),
  label: nonEmptyText,
  description: nonEmptyText,
  oracleIds: z.array(nonEmptyText),
});
export type ReportHighlightGroup = z.infer<typeof reportHighlightGroupSchema>;

export const reportMulliganGuideSchema = z.strictObject({
  keepCriteria: z.array(nonEmptyText).min(1).max(4),
  shipCriteria: z.array(nonEmptyText).min(1).max(4),
  evidenceCards: z.array(resolvedCardRefSchema).min(1),
});
export type ReportMulliganGuide = z.infer<typeof reportMulliganGuideSchema>;

export const reportSequencingTipSchema = z.strictObject({
  tip: nonEmptyText,
  evidenceCards: z.array(resolvedCardRefSchema).min(1),
});
export type ReportSequencingTip = z.infer<typeof reportSequencingTipSchema>;

export const reportActionableWatchoutSchema = z.strictObject({
  title: nonEmptyText,
  detail: nonEmptyText,
  category: actionableWatchoutCategorySchema,
  severity: z.enum(["info", "warning", "critical"]),
  cards: z.array(resolvedCardRefSchema).min(1),
});
export type ReportActionableWatchout = z.infer<typeof reportActionableWatchoutSchema>;

function measurementScopeMatches(
  rows: Array<{
    earliestViableTurn: number | null;
    typicalViableTurn: number | null;
    turn7JointProbability: number | null;
    turn3JointProbability?: number | null;
    turn5JointProbability?: number | null;
    turn10JointProbability?: number | null;
    commanderTaxFragility?: number | null;
    commanderTaxBaseline?: number | null;
    commanderTaxAfterOneRemoval?: number | null;
    commanderTaxAfterTwoRemovals?: number | null;
    timeline?: unknown[];
  }>,
  conditional: boolean,
) {
  return rows.every((row) => {
    const measurements = [
      row.turn3JointProbability,
      row.turn5JointProbability,
      row.turn7JointProbability,
      row.turn10JointProbability,
      row.commanderTaxFragility,
      row.commanderTaxBaseline,
      row.commanderTaxAfterOneRemoval,
      row.commanderTaxAfterTwoRemovals,
    ];
    return conditional
      ? measurements.every((value) => value === undefined || value === null) &&
          row.earliestViableTurn === null &&
          row.typicalViableTurn === null &&
          (!row.timeline || !row.timeline.length)
      : measurements.every((value) => value !== null);
  });
}

export const reportDiscoveredEngineSchema = z.strictObject({
  engineId: nonEmptyText,
  title: nonEmptyText,
  engineKind: discoveredEngineKindSchema,
  members: z.array(resolvedCardRefSchema).min(2).max(8),
  enablingConditions: z.array(nonEmptyText).min(1).max(8),
  payoffSummary: nonEmptyText,
  outletKind: engineOutletKindSchema,
  requiresSeparateWinOutlet: z.boolean(),
  interruptionPoints: z.array(nonEmptyText).min(1).max(8),
  reachabilitySummary: nonEmptyText,
  conditionalCaveat: nonEmptyText,
});
export type ReportDiscoveredEngine = z.infer<typeof reportDiscoveredEngineSchema>;

export const playerAnalysisReportV2Schema = z
  .strictObject({
    schemaVersion: z.literal("PlayerAnalysisReportV2@1"),
    nodeVersion: z.enum(["2.1.0", "2.2.0", "2.3.0", "2.4.0", "2.5.0", "2.6.0"]),
    reportVersion: z.enum(["2.2.0", "2.3.0", "2.4.0", "2.5.0", "2.6.0"]),
    visibility: z.literal("player-safe"),
    locale: z.literal("en-US"),
    deckOverview: z.strictObject({
      snapshotId: nonEmptyText,
      snapshotHash: sha256Schema,
      deckName: nonEmptyText,
      commanders: z.array(resolvedCardRefSchema).min(1).max(2),
      colorIdentity: z.array(identityColorEnum),
      totalCards: positiveInt,
      landSummary: z.strictObject({
        totalLandSources: nonNegInt,
        frontLandCount: nonNegInt,
        mdfcBackLandCount: nonNegInt,
        untappedLands: nonNegInt,
        conditionalTappedLands: nonNegInt,
        alwaysTappedLands: nonNegInt,
        fetchLands: nonNegInt,
        nonlandProducers: nonNegInt,
        turn4LandDropProbability: unitInterval,
      }),
      averageNonlandManaValue: z.number().nonnegative(),
      roleCounts: z.strictObject({
        drawSelection: nonNegInt,
        manaAcceleration: nonNegInt,
        interaction: nonNegInt,
        tutorRecursion: nonNegInt,
      }),
    }),
    archetypeProfile: archetypeProfileSchema,
    playExperienceProfile: playExperienceProfileSchema,
    rule0Brief: rule0BriefSchema,
    manaBaseAnalysis: manaBaseDeepDiveSchema,
    openingHandProfile: openingHandProfileSchema,
    velocityProfile: velocityProfileSchema,
    functionalRoles: functionalRoleBreakdownSchema,
    gamePlan: z.strictObject({
      planSpeedTier: z.enum(["fast", "midrange", "late"]),
      commanderFragilityOverall: unitInterval,
      acceptedPathCount: nonNegInt,
      playstyleSummary: nonEmptyText.optional(),
      phases: z.array(enrichedGamePlanPhaseSchema),
      paths: z.array(enrichedGamePlanPathSchema),
      mulliganGuide: reportMulliganGuideSchema.optional(),
      sequencingTips: z.array(reportSequencingTipSchema).optional(),
      actionableWatchouts: z.array(reportActionableWatchoutSchema).optional(),
      revisionNotes: z.array(nonEmptyText),
      crossBranchCaveats: z.array(nonEmptyText).optional(),
    }),
    mechanismsAndCombos: z.strictObject({
      summary: z.strictObject({
        totalSynergyRelations: nonNegInt,
        absorbedSynergyRelations: nonNegInt,
        totalAntiSynergyRelations: nonNegInt,
        totalEquivalenceGroups: nonNegInt,
        totalMultiHopChains: nonNegInt,
        familyBreakdown: z.array(
          z.strictObject({
            family: mechanismFamilyV2,
            polarity: z.enum(["synergy", "anti-synergy"]),
            relationCount: nonNegInt,
          }),
        ),
      }),
      deckWinLineReachability: reportDeckWinLineReachabilitySchema.optional(),
      confirmedCombos: z.array(reportComboEntrySchema),
      infeasibleOrExcludedCombos: z.array(reportExcludedComboSchema),
      unverifiedCandidateLoops: z.array(reportCandidateLoopSchema),
      synergyAnchors: z.array(reportSynergyAnchorSchema).optional(),
      synergyThemes: z.array(reportSynergyThemeSchema),
      topSynergyChains: z.array(reportSynergyChainSchema),
      antiSynergyHighlights: z.array(reportAntiSynergyHighlightSchema),
    }),
    vulnerabilityProfile: vulnerabilityProfileSchema,
    assessments: z.strictObject({
      power: z.strictObject({
        calibrationStatus: z.literal("uncalibrated"),
        evaluationMode: z.enum(["full-evaluation", "structural-only-degraded"]),
        pointEstimate: score10,
        interval: z.strictObject({ low: score10, high: score10 }),
        rangeDrivers: powerRangeDriversSchema.optional(),
        dimensions: powerEstimateV2Schema.shape.dimensions,
        dimensionExplanations: z.array(dimensionExplanationSchema).length(6),
      }),
      bracket: z.strictObject({
        policySnapshotId: nonEmptyText,
        floorBracket: bracketNumber,
        gameplayBracket: bracketNumber.optional(),
        recommendedBracket: bracketNumber,
        ruleFloorMismatchNote: z.string().nullable().optional(),
        gameChangerCount: nonNegInt,
        gameChangerCards: z.array(resolvedCardRefSchema),
        activeTwoCardComboCount: nonNegInt,
        cedhProfileMetrics: z.strictObject({
          qualified: z.boolean(),
          gameChangers: nonNegInt,
          averageNonlandManaValue: z.number().nonnegative(),
          fastManaZeroOneMvCount: nonNegInt,
          cheapOrFreeInteractionCount: nonNegInt,
          hasFastWinClock: z.boolean(),
        }),
        hits: z.array(
          z.strictObject({
            rule: bracketAssessmentV2Schema.shape.hits.element.shape.rule,
            minimumBracket: bracketNumber,
            description: nonEmptyText,
            cards: z.array(resolvedCardRefSchema),
          }),
        ),
        playerIntentNote: z.string().nullable(),
        adjustmentLevers: z.array(bracketAdjustmentLeverSchema),
      }),
      confidence: z.strictObject({
        calibrationStatus: z.literal("uncalibrated"),
        level: evidenceConfidenceAssessmentV2Schema.shape.level,
        score: unitInterval,
        playerSummary: nonEmptyText.optional(),
        pillars: z.strictObject({
          auditResolution: unitInterval,
          projectionCoverage: unitInterval,
          feasibilitySupport: unitInterval,
          perturbationStability: unitInterval,
        }),
        auditCounts: z.strictObject({
          totalItems: nonNegInt,
          accepted: nonNegInt,
          rejected: nonNegInt,
          unresolved: nonNegInt,
        }),
        limitations: z.array(nonEmptyText),
      }),
    }),
    diagnostics: z.array(enrichedDiagnosticSchema),
    tuningHighlights: z.array(
      z.strictObject({
        goal: z.enum([
          "improve-consistency",
          "lower-bracket-or-power",
          "preserve-theme",
          "increase-resilience",
          "mana-tempo",
        ]),
        title: nonEmptyText,
        detail: nonEmptyText,
        cards: z.array(resolvedCardRefSchema),
      }),
    ),
    cardDirectory: z.array(cardDirectoryEntrySchema).min(1),
    highlightGroups: z.array(reportHighlightGroupSchema),
    discoveredEngines: z.array(reportDiscoveredEngineSchema).optional(),
    evidenceIndex: z.strictObject({
      deckOracleIds: z.array(nonEmptyText).min(1),
      confirmedComboRouteIds: z.array(nonEmptyText),
      excludedComboRouteIds: z.array(nonEmptyText),
      planClaimIds: z.array(nonEmptyText),
      diagnosticIds: z.array(nonEmptyText),
      versions: reviewEvaluationPublicSummarySchema.shape.versions,
      reportPolicyVersion: nonEmptyText,
    }),
    optionalNarrative: z.strictObject({
      mode: z.enum(["deterministic-structured", "grounded-narrative"]),
      executiveSummary: z.string().nullable(),
      playPatternNotes: z.array(nonEmptyText),
      authorLabel: z.string().nullable(),
    }),
    limitations: z.strictObject({
      powerIsHeuristic: z.literal(true),
      confidenceIsUncalibrated: z.literal(true),
      modificationsRequireReanalysis: z.literal(true),
      notes: z.array(nonEmptyText),
    }),
  })
  .refine(
    (value) =>
      (value.nodeVersion === "2.5.0") === (value.reportVersion === "2.5.0") &&
      measurementScopeMatches(
        [
          ...value.gamePlan.paths.map((path) => path.feasibility),
          ...value.mechanismsAndCombos.confirmedCombos,
        ],
        value.nodeVersion === "2.5.0",
      ) &&
      (value.nodeVersion !== "2.5.0" ||
        value.mechanismsAndCombos.deckWinLineReachability === undefined),
    "Report measurement scope and node version disagree",
  );
export type PlayerAnalysisReportV2 = z.infer<typeof playerAnalysisReportV2Schema>;

export const assistantRosterCardSchema = z.strictObject({
  oracleId: nonEmptyText,
  name: nonEmptyText,
  quantity: positiveInt,
  zone: z.enum(["command", "main"]),
  manaCost: z.string().nullable(),
  manaValue: z.number().nonnegative(),
  typeLine: nonEmptyText,
  colorIdentity: z.array(identityColorEnum),
  isLand: z.boolean(),
  isAlwaysTappedLand: z.boolean(),
  landTempoClass: z
    .enum(["untapped", "conditional-tapped", "vanilla-tapped", "utility-tapped", "synergy-tapped"])
    .optional(),
  roles: z.array(
    z.enum(["draw-selection", "tutor", "recursion", "mana-acceleration", "interaction"]),
  ),
  fineRoles: z.array(nonEmptyText).optional(),
  interactionSubRoles: z.array(
    z.enum([
      "single-removal",
      "board-wipe",
      "counterspell",
      "graveyard-hate",
      "stax-lock",
      "protection",
      "theft-control",
    ]),
  ),
  bracketFlags: z.array(
    z.enum(["game-changer", "extra-turn", "mass-land-denial", "active-two-card-combo"]),
  ),
  confirmedComboRouteIds: z.array(nonEmptyText),
  planPathIds: z.array(nonEmptyText),
  synergyHubSupportCount: nonNegInt,
  antiSynergyExposureCount: nonNegInt,
});
export type AssistantRosterCard = z.infer<typeof assistantRosterCardSchema>;

export const assistantExcludedDiagnosticSchema = z.strictObject({
  kind: z.enum([
    "rejected-combo",
    "infeasible-combo",
    "unverified-candidate-loop",
    "rejected-anti-synergy",
    "rejected-discovered-engine",
    "unresolved-discovered-engine",
  ]),
  sourceId: nonEmptyText,
  usableAsActiveFact: z.literal(false),
  cards: z.array(resolvedCardRefSchema),
  reason: nonEmptyText,
});
export type AssistantExcludedDiagnostic = z.infer<typeof assistantExcludedDiagnosticSchema>;

export const assistantGoalTargetSchema = z.strictObject({
  targetId: nonEmptyText,
  actionHint: nonEmptyText,
  rationale: nonEmptyText,
  cards: z.array(resolvedCardRefSchema),
  evidencePointers: z.array(nonEmptyText),
});
export type AssistantGoalTarget = z.infer<typeof assistantGoalTargetSchema>;

export const assistantAnalysisPackSchema = z
  .strictObject({
    schemaVersion: z.literal("AssistantAnalysisPack@1"),
    nodeVersion: z.enum([
      "1.1.0",
      "1.2.0",
      "1.3.0",
      "1.4.0",
      "1.5.0",
      "1.6.0",
      "1.7.0",
      "1.8.0",
      "1.9.0",
      "1.10.0",
      "1.11.0",
      "1.12.0",
      "1.13.0",
      "1.14.0",
      "1.15.0",
      "1.16.0",
      "1.17.0",
      "1.18.0",
      "1.19.0",
      "1.20.0",
      "1.21.0",
      "1.22.0",
      "1.23.0",
      "1.24.0",
      "1.25.0",
      "1.26.0",
      "1.27.0",
      "1.28.0",
      "1.29.0",
      "1.30.0",
      "1.31.0",
      "1.32.0",
      "1.33.0",
      "1.34.0",
      "1.35.0",
      "1.36.0",
      "1.37.0",
    ]),
    visibility: z.literal("player-safe"),
    unlockGuard: z.strictObject({
      snapshotId: nonEmptyText,
      snapshotHash: sha256Schema,
      reportStatus: z.literal("complete"),
      unlocksAssistantForExactSnapshotOnly: z.literal(true),
    }),
    deckIdentity: z.strictObject({
      deckName: nonEmptyText,
      commanders: z.array(resolvedCardRefSchema).min(1).max(2),
      colorIdentity: z.array(identityColorEnum),
      totalCards: positiveInt,
      commanderPolicyVersion: nonEmptyText,
      cardDataVersion: nonEmptyText,
      archetypeProfile: archetypeProfileSchema,
      playstyleSummary: nonEmptyText.optional(),
    }),
    deckRoster: z.array(assistantRosterCardSchema).min(1),
    vulnerabilityProfile: vulnerabilityProfileSchema,
    assessmentSummary: z.strictObject({
      powerPointEstimate: score10,
      powerInterval: z.strictObject({ low: score10, high: score10 }),
      powerRangeDrivers: powerRangeDriversSchema.optional(),
      dimensions: powerEstimateV2Schema.shape.dimensions,
      bracketFloor: bracketNumber,
      bracketRecommended: bracketNumber,
      gameChangerCount: nonNegInt,
      activeTwoCardComboCount: nonNegInt,
      confidenceLevel: evidenceConfidenceAssessmentV2Schema.shape.level,
      confidenceScore: unitInterval,
      confidenceSummary: nonEmptyText.optional(),
    }),
    retainedMechanisms: z.strictObject({
      roleTotals: z.array(
        z.strictObject({
          role: z.enum([
            "draw-selection",
            "tutor",
            "recursion",
            "mana-acceleration",
            "interaction",
          ]),
          entities: nonNegInt,
          oracles: nonNegInt,
          repeatableEntities: nonNegInt,
          oneShotEntities: nonNegInt,
        }),
      ),
      fineRoleSummary: z.array(fineRoleSummaryEntrySchema).optional(),
      synergyAnchors: z.array(reportSynergyAnchorSchema).optional(),
      synergyGroups: z.array(
        z.strictObject({
          equivalenceKey: sha256Schema,
          family: mechanismFamilyV2,
          target: resolvedCardRefSchema,
          event: nonEmptyText,
          activeSupportCount: nonNegInt,
          absorbedIntoComboCount: nonNegInt,
          specificity: z.enum(["focused", "deck-wide"]).optional(),
          memberCards: z.array(resolvedCardRefSchema),
        }),
      ),
      confirmedCombos: z.array(
        z.strictObject({
          routeId: nonEmptyText,
          components: z.array(resolvedCardRefSchema).min(1),
          feasibilityStatus: z.enum(["feasible", "conditional-feasible"]),
          prerequisiteBucket: comboPrerequisiteBucketSchema.optional(),
          earliestViableTurn: positiveInt.nullable(),
          typicalViableTurn: positiveInt.nullable(),
          turn7JointProbability: unitInterval.nullable(),
          sharedBottleneckCards: z.array(resolvedCardRefSchema),
        }),
      ),
      antiSynergyClusters: z.array(reportAntiSynergyHighlightSchema),
      discoveredEngines: z.array(reportDiscoveredEngineSchema).optional(),
      excludedOrUnverifiedDiagnostics: z.array(assistantExcludedDiagnosticSchema),
    }),
    feasibilityProfile: z.strictObject({
      planSpeedTier: z.enum(["fast", "midrange", "late"]),
      commanderFragilityOverall: unitInterval,
      manaScrewProfile: manaScrewProfileSchema.optional(),
      paths: z.array(enrichedGamePlanPathSchema),
      diagnostics: z.array(enrichedDiagnosticSchema),
      mulliganGuide: reportMulliganGuideSchema.optional(),
      sequencingTips: z.array(reportSequencingTipSchema).optional(),
    }),
    goalActionCatalog: z.strictObject({
      improveConsistency: z.array(assistantGoalTargetSchema),
      lowerBracketOrPower: z.array(assistantGoalTargetSchema),
      preserveTheme: z.array(assistantGoalTargetSchema),
      increaseResilience: z.array(assistantGoalTargetSchema),
      structuralSwapCandidates: z.array(assistantGoalTargetSchema),
      semanticWatchouts: z.array(assistantGoalTargetSchema).optional(),
    }),
    assistantConstraints: z.strictObject({
      allowedColorIdentity: z.array(identityColorEnum),
      singletonEnforced: z.literal(true),
      noPrePromisedScoreOrBracket: z.literal(true),
      modificationsRequireReanalysis: z.literal(true),
      forbidInternalScoreReferences: z.literal(true),
    }),
    versions: reviewEvaluationPublicSummarySchema.shape.versions,
  })
  .refine(
    (value) =>
      [
        "1.5.0",
        "1.6.0",
        "1.7.0",
        "1.8.0",
        "1.9.0",
        "1.10.0",
        "1.11.0",
        "1.12.0",
        "1.13.0",
        "1.14.0",
        "1.15.0",
        "1.16.0",
        "1.17.0",
        "1.18.0",
        "1.19.0",
        "1.20.0",
        "1.21.0",
        "1.22.0",
        "1.23.0",
        "1.24.0",
        "1.25.0",
        "1.26.0",
        "1.27.0",
        "1.28.0",
        "1.29.0",
        "1.30.0",
        "1.31.0",
        "1.32.0",
        "1.33.0",
        "1.34.0",
        "1.35.0",
      ].includes(value.nodeVersion) === Boolean(value.assessmentSummary.confidenceSummary),
    "Assistant support summary and node version disagree",
  )
  .refine(
    (value) =>
      measurementScopeMatches(
        [
          ...value.feasibilityProfile.paths.map((path) => path.feasibility),
          ...value.retainedMechanisms.confirmedCombos,
        ],
        [
          "1.16.0",
          "1.17.0",
          "1.18.0",
          "1.19.0",
          "1.20.0",
          "1.21.0",
          "1.22.0",
          "1.23.0",
          "1.24.0",
          "1.25.0",
          "1.26.0",
          "1.27.0",
          "1.28.0",
          "1.29.0",
          "1.30.0",
          "1.31.0",
          "1.32.0",
          "1.33.0",
          "1.34.0",
          "1.35.0",
        ].includes(value.nodeVersion),
      ),
    "Assistant measurement scope and node version disagree",
  );
export type AssistantAnalysisPack = z.infer<typeof assistantAnalysisPackSchema>;

export const deckVersionDiffV2Schema = z.strictObject({
  schemaVersion: z.literal("DeckVersionDiffV2@1"),
  beforeSnapshotId: nonEmptyText,
  afterSnapshotId: nonEmptyText,
  beforeSnapshotHash: sha256Schema,
  afterSnapshotHash: sha256Schema,
  commanderChanged: z.boolean(),
  cards: z.strictObject({
    added: z.array(
      z.strictObject({ oracleId: nonEmptyText, name: nonEmptyText, quantity: positiveInt }),
    ),
    removed: z.array(
      z.strictObject({ oracleId: nonEmptyText, name: nonEmptyText, quantity: positiveInt }),
    ),
    quantityChanged: z.array(
      z.strictObject({
        oracleId: nonEmptyText,
        name: nonEmptyText,
        before: nonNegInt,
        after: nonNegInt,
      }),
    ),
  }),
  assessments: z.strictObject({
    powerPointBefore: score10,
    powerPointAfter: score10,
    powerPointDelta: z.number().finite(),
    dimensionDeltas: z.strictObject({
      speed: z.number().finite(),
      consistency: z.number().finite(),
      interaction: z.number().finite(),
      resilience: z.number().finite(),
      winConditionQuality: z.number().finite(),
      resourcePressure: z.number().finite(),
    }),
    bracketFloorBefore: bracketNumber,
    bracketFloorAfter: bracketNumber,
    bracketRecommendedBefore: bracketNumber,
    bracketRecommendedAfter: bracketNumber,
    confidenceLevelBefore: evidenceConfidenceAssessmentV2Schema.shape.level,
    confidenceLevelAfter: evidenceConfidenceAssessmentV2Schema.shape.level,
    confidenceScoreDelta: z.number().finite(),
  }),
  mechanisms: z.strictObject({
    addedConfirmedComboRouteIds: z.array(nonEmptyText),
    removedConfirmedComboRouteIds: z.array(nonEmptyText),
    resolvedDiagnosticTitles: z.array(nonEmptyText),
    introducedDiagnosticTitles: z.array(nonEmptyText),
  }),
});
export type DeckVersionDiffV2 = z.infer<typeof deckVersionDiffV2Schema>;

export const module4HandoffSchema = z.strictObject({
  schemaVersion: z.literal("Module4Handoff@1"),
  nodeVersion: z.enum([
    "1.1.0",
    "1.2.0",
    "1.3.0",
    "1.4.0",
    "1.5.0",
    "1.6.0",
    "1.7.0",
    "1.8.0",
    "1.9.0",
    "1.10.0",
    "1.11.0",
    "1.12.0",
    "1.13.0",
    "1.14.0",
    "1.15.0",
    "1.16.0",
    "1.17.0",
    "1.18.0",
    "1.19.0",
    "1.20.0",
    "1.21.0",
    "1.22.0",
    "1.23.0",
    "1.24.0",
    "1.25.0",
    "1.26.0",
    "1.27.0",
    "1.28.0",
    "1.29.0",
    "1.30.0",
    "1.31.0",
    "1.32.0",
    "1.33.0",
    "1.34.0",
    "1.35.0",
    "1.36.0",
  ]),
  visibility: z.literal("player-safe"),
  snapshotId: nonEmptyText,
  snapshotHash: sha256Schema,
  reportHash: sha256Schema,
  assistantPackHash: sha256Schema,
  privacyVerifiedZeroLeaks: z.literal(true),
  report: playerAnalysisReportV2Schema,
  reportMarkdown: nonEmptyText,
  assistantPack: assistantAnalysisPackSchema,
});
export type Module4Handoff = z.infer<typeof module4HandoffSchema>;

export type Module3FeatureVectorRef = z.infer<typeof deckFeatureVectorV2Schema>;
