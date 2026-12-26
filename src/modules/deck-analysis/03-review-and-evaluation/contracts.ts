import type { WorkflowNumericRoles } from "./roles/numeric-role-consumption";
import { handFilteringBenefitOwnershipSchema } from "./roles/role-benefit-ownership";
import { readinessValueEvaluationSchema } from "./feasibility/readiness-value-contracts";
import {
  sampledReadinessSchema,
  conditionalSupportReadinessSchema,
  conditionalSupportCoverageSchema,
} from "./feasibility/d14-sampled-contracts";
import { conditionalSupportWindowsSchema } from "./kernel/plan-window-state";
import { playerArchetypeSummarySchema } from "./audit/archetype-finalization";
import { roleDeckSummarySchema, resourceAccessReferenceSchema } from "./roles/role-effectiveness";
import { roleContextEvaluationSchema } from "./roles/role-context-contracts";
import { roleModeAllocationSchema } from "./roles/role-mode-contracts";
import { z } from "zod";
import { calculationCoverageSchema } from "./kernel/calculation-coverage";
import { commanderBracketPolicySnapshotSchema, evidenceRefSchema } from "@/lib/workflow/contracts";
import {
  basicAnalysisHandoffV7Schema,
  basicAnalysisHandoffV9Schema,
} from "../01-basic-analysis/basic-v2";
import {
  advancedAnalysisHandoffV4Schema,
  advancedAnalysisHandoffV6Schema,
} from "../02-advanced-analysis/workflow-v2";
import {
  discoveredEngineKindSchema,
  engineOutletKindSchema,
  enginePerTurnLimitKindSchema,
  s25PrerequisiteCorrectionSchema,
  s25RuleReferenceSchema,
  s25SlotGroupSchema,
  s25ZoneSchema,
} from "../02-advanced-analysis/engine-discovery/engine-discovery-v1";
import { comboPrerequisiteBucketSchema } from "../02-advanced-analysis/combos/combo-v2";
import {
  helperTriggerKindSchema,
  spellbookBracketTagSchema,
} from "../02-advanced-analysis/combos/combo-feature-scoring";
import { mechanismFamilyV2 } from "../02-advanced-analysis/synergies/mechanism-engine-v2";

export const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);
const text = z.string().trim().min(1);
const unitInterval = z.number().finite().min(0).max(1);
const score10 = z.number().finite().min(0).max(10);
const positiveInt = z.number().int().positive();
const nonNegInt = z.number().int().nonnegative();
const bracketNumber = z.number().int().min(1).max(5);

export const playerIntentDeclarationSchema = z.strictObject({
  schemaVersion: z.literal("PlayerIntentDeclaration@1"),
  declaredBy: z.literal("player"),
  intent: z.enum(["exhibition", "social", "upgraded", "optimized", "competitive"]),
  notes: text.max(1000).optional(),
});
export type PlayerIntentDeclaration = z.infer<typeof playerIntentDeclarationSchema>;

export const feasibilityPolicySchema = z.strictObject({
  schemaVersion: z.literal("FeasibilityPolicy@1"),
  version: text,
  maxTurnHorizon: z.number().int().min(4).max(15),
  openingHandSize: z.number().int().min(1).max(7),
  typicalSuccessThreshold: unitInterval,
  earlySuccessThreshold: unitInterval,
  tutorAccessDiscount: unitInterval,
  maxFiniteCrossCheckSlots: z.number().int().min(1).max(4),
  maxFiniteCrossCheckDraws: z.number().int().min(7).max(15),
  zoneSupplyUnmetFactor: unitInterval,
  staxConflictPenaltyPerHit: unitInterval,
  wipeExposurePenaltyPerHit: unitInterval,
  boardTemplateQuantiles: z
    .strictObject({
      conservative: unitInterval,
      median: unitInterval,
      highRoll: unitInterval,
    })
    .optional(),
  roleTargetsBySpeed: z.strictObject({
    fast: z.strictObject({ draw: positiveInt, ramp: positiveInt, interaction: positiveInt }),
    midrange: z.strictObject({ draw: positiveInt, ramp: positiveInt, interaction: positiveInt }),
    late: z.strictObject({ draw: positiveInt, ramp: positiveInt, interaction: positiveInt }),
  }),
});
export type FeasibilityPolicy = z.infer<typeof feasibilityPolicySchema>;

export const attributionPolicySchema = z.strictObject({
  schemaVersion: z.literal("AttributionPolicy@1"),
  version: text,
  reliabilityWeights: z.strictObject({
    unconditional: unitInterval,
    conditional: unitInterval,
    contested: unitInterval,
  }),
  antiSynergyWeight: z.number().finite().min(0).max(2),
  comboOverlapDiscounts: z.strictObject({
    coreComponent: unitInterval,
    templateOrMana: unitInterval,
    independent: unitInterval,
  }),
  conditionalComboFeasibilityFactor: unitInterval,
  chainBonusPerChain: z.number().finite().min(0).max(1),
  chainBonusCap: z.number().finite().min(0).max(5),
});
export type AttributionPolicy = z.infer<typeof attributionPolicySchema>;

export const structuralIntervalPolicyV1Schema = z
  .strictObject({
    version: z.literal("StructuralPerformanceEnvelope@1"),
    maxUpsidePoints: z.number().finite().positive().max(3),
    maxDownsidePoints: z.number().finite().positive().max(3),
    meanWeight: unitInterval,
    peakWeight: unitInterval,
    driverSelection: z.strictObject({
      minPrimaryScore: unitInterval,
      minSecondaryScore: unitInterval,
      maxGapFromTop: unitInterval,
      minRatioToTop: unitInterval,
      maxDrivers: z.number().int().min(1).max(4),
    }),
  })
  .refine(
    (p) => Math.abs(p.meanWeight + p.peakWeight - 1) <= 1e-6,
    "Structural interval meanWeight + peakWeight must sum to 1.",
  );
export type StructuralIntervalPolicyV1 = z.infer<typeof structuralIntervalPolicyV1Schema>;

export const heuristicPowerPolicyV2Schema = z.strictObject({
  schemaVersion: z.literal("HeuristicPowerPolicy@2"),
  version: text,
  calibrationStatus: z.literal("uncalibrated"),
  dimensionWeights: z
    .strictObject({
      speed: unitInterval,
      consistency: unitInterval,
      interaction: unitInterval,
      resilience: unitInterval,
      winConditionQuality: unitInterval,
      resourcePressure: unitInterval,
    })
    .refine(
      (weights) => Math.abs(Object.values(weights).reduce((sum, w) => sum + w, 0) - 1) <= 1e-6,
      "Dimension weights must sum to 1.",
    ),
  cardScoreBaselineWeight: z.number().finite().min(0).max(0.5),
  baseHalfWidth: z.number().finite().positive().max(3),
  missingCardScoresHalfWidthPenalty: z.number().finite().nonnegative().max(2),
  unresolvedClaimHalfWidthPenalty: z.number().finite().nonnegative().max(2),
  lowConfidenceHalfWidthPenalty: z.number().finite().nonnegative().max(2),
  maxHalfWidth: z.number().finite().positive().max(4),
  structuralInterval: structuralIntervalPolicyV1Schema.optional(),
});
export type HeuristicPowerPolicyV2 = z.infer<typeof heuristicPowerPolicyV2Schema>;

export const hillCurveSchema = z.strictObject({
  k50: z.number().finite().positive(),
  gamma: z.number().finite().min(0.5).max(4),
});
export type HillCurveParams = z.infer<typeof hillCurveSchema>;

export const heuristicPowerPolicyV3Schema = z.strictObject({
  schemaVersion: z.literal("HeuristicPowerPolicy@3"),
  version: text,
  calibrationStatus: z.literal("uncalibrated"),
  /** Pure structural evaluation: zero static per-card score baseline coupling. */
  cardScoreBaselineWeight: z.literal(0),
  dimensionWeights: z
    .strictObject({
      speed: unitInterval,
      consistency: unitInterval,
      interaction: unitInterval,
      resilience: unitInterval,
      winConditionQuality: unitInterval,
      resourcePressure: unitInterval,
    })
    .refine(
      (weights) => Math.abs(Object.values(weights).reduce((sum, w) => sum + w, 0) - 1) <= 1e-6,
      "V3 dimensionWeights must sum to 1.",
    ),
  aggregation: z.strictObject({
    arithmeticWeight: unitInterval,
    powerMeanWeight: unitInterval,
    archetypeCouplingWeight: unitInterval,
    powerMeanP: z.number().finite().min(1).max(3),
    controlCouplingScale: z.number().finite().min(0.5).max(1),
    contrastAlpha: z.number().finite().min(1).max(1.8),
    contrastGamma: z.number().finite().min(0.6).max(1.4),
  }),
  curves: z.strictObject({
    fastManaBurst: hillCurveSchema,
    sustainedRamp: hillCurveSchema,
    interactionVolume: hillCurveSchema,
    freeOneMvInteraction: hillCurveSchema,
    counterspellStack: hillCurveSchema,
    stackProtection: hillCurveSchema,
    permanentProtection: hillCurveSchema,
    trueRecovery: hillCurveSchema,
    trueTutor: hillCurveSchema,
    netDraw: hillCurveSchema,
    repeatableDraw: hillCurveSchema,
    filtering: hillCurveSchema,
  }),
  structuralInterval: structuralIntervalPolicyV1Schema,
});
export type HeuristicPowerPolicyV3 = z.infer<typeof heuristicPowerPolicyV3Schema>;

export const heuristicPowerPolicyAnySchema = z.discriminatedUnion("schemaVersion", [
  heuristicPowerPolicyV2Schema,
  heuristicPowerPolicyV3Schema,
]);
export type HeuristicPowerPolicyAny = z.infer<typeof heuristicPowerPolicyAnySchema>;

export const bracketRulePolicyV2Schema = z.strictObject({
  schemaVersion: z.literal("BracketRulePolicy@2"),
  version: text,
  policySnapshotId: text,
  minimumBrackets: z.strictObject({
    oneToThreeGameChangers: bracketNumber,
    fourOrMoreGameChangers: bracketNumber,
    fourToSixGameChangers: bracketNumber.optional(),
    sevenOrMoreGameChangers: bracketNumber.optional(),
    permanentFastManaOneToThree: bracketNumber.optional(),
    permanentFastManaFourOrMore: bracketNumber.optional(),
    anyTwoCardCombo: bracketNumber.optional(),
    lateTwoCardCombo: bracketNumber,
    earlyTwoCardCombo: bracketNumber,
    extraTurn: bracketNumber,
    extraTurnChaining: bracketNumber,
    massLandDenial: bracketNumber,
    cedhMetagameProfile: bracketNumber,
  }),
  cedhProfileThresholds: z.strictObject({
    minGameChangers: nonNegInt,
    maxAverageNonlandManaValue: z.number().finite().positive().max(4),
    minFastManaProducers: nonNegInt,
    minCheapInteraction: nonNegInt,
  }),
  earlyComboTurnCutoff: z.number().int().min(2).max(10),
  gameIntentBrackets: z.strictObject({
    exhibition: bracketNumber,
    social: bracketNumber,
    upgraded: bracketNumber,
    optimized: bracketNumber,
    competitive: bracketNumber,
  }),
  oracleTextPatterns: z.strictObject({
    extraTurn: z.array(text).min(1),
    massLandDenial: z.array(text).min(1),
  }),
});
export type BracketRulePolicyV2 = z.infer<typeof bracketRulePolicyV2Schema>;

export const evidenceConfidencePolicyV2Schema = z.strictObject({
  calculationCoverage: z
    .strictObject({
      policyVersion: z.literal("CalculationCoveragePolicy@1"),
      projectionAggregation: z.literal("minimum"),
    })
    .optional(),
  schemaVersion: z.literal("EvidenceConfidencePolicy@2"),
  version: text,
  calibrationStatus: z.literal("uncalibrated"),
  weights: z
    .strictObject({
      auditResolution: unitInterval,
      projectionCoverage: unitInterval,
      feasibilitySupport: unitInterval,
      cardScoreAvailability: unitInterval,
      perturbationStability: unitInterval,
    })
    .refine(
      (weights) => Math.abs(Object.values(weights).reduce((sum, w) => sum + w, 0) - 1) <= 1e-6,
      "Confidence weights must sum to 1.",
    ),
  perturbationRatio: z.number().finite().positive().max(0.35),
  maxExpectedDrift: z.number().finite().positive().max(5),
  thresholds: z
    .strictObject({
      high: unitInterval,
      medium: unitInterval,
    })
    .refine((t) => t.high > t.medium, "High confidence threshold must exceed medium."),
});
export type EvidenceConfidencePolicyV2 = z.infer<typeof evidenceConfidencePolicyV2Schema>;

export const module3PolicyBundleSchema = z
  .strictObject({
    schemaVersion: z.literal("Module3PolicyBundle@1"),
    feasibility: feasibilityPolicySchema,
    attribution: attributionPolicySchema,
    power: heuristicPowerPolicyAnySchema,
    bracket: bracketRulePolicyV2Schema,
    bracketSnapshot: commanderBracketPolicySnapshotSchema,
    confidence: evidenceConfidencePolicyV2Schema,
  })
  .refine(
    (bundle) => bundle.bracket.policySnapshotId === bundle.bracketSnapshot.snapshotId,
    "Bracket policy snapshot ID mismatch.",
  );
export type Module3PolicyBundle = z.infer<typeof module3PolicyBundleSchema>;

export const reviewItemKindSchema = z.enum([
  "plan-phase",
  "plan-path",
  "combo-candidate",
  "anti-synergy-cluster",
  "candidate-loop",
  "combo-overlap",
  "discovered-engine",
]);
export type ReviewItemKind = z.infer<typeof reviewItemKindSchema>;

export const reviewObligationSchema = z.enum([
  "evidence-binding",
  "cross-branch-consistency",
  "zone-resource-sanity",
  "plan-alignment",
  "target-and-timing-legality",
  "payment-and-cap-verification",
  "outlet-and-rule-verification",
]);
export type ReviewObligation = z.infer<typeof reviewObligationSchema>;

export const onlineReviewCatalogItemV2Schema = z.strictObject({
  itemId: text,
  kind: reviewItemKindSchema,
  sourceNodeId: z.enum(["S-24", "S-23", "S-21", "S-25"]),
  sourceId: text,
  statementHash: sha256Schema,
  summary: text.max(1500),
  participatingOracleIds: z.array(text).min(1),
  dependsOnItemIds: z.array(text),
  priorVerdict: z.enum([
    "candidate",
    "supported",
    "rejected",
    "unresolved",
    "contested",
    "candidate-loop-unverified",
  ]),
  requiredObligations: z.array(reviewObligationSchema).min(1),
  reviewQuestions: z.array(text).max(12).optional(),
});
export type OnlineReviewCatalogItemV2 = z.infer<typeof onlineReviewCatalogItemV2Schema>;

export const equivalenceGroupReadOnlyContextSchema = z.strictObject({
  equivalenceKey: sha256Schema,
  family: mechanismFamilyV2,
  polarity: z.enum(["synergy", "anti-synergy"]),
  targetOracleId: text,
  event: text,
  relationCount: positiveInt,
  memberOracleIds: z.array(text).min(1),
});

export const readOnlyComboRouteContextSchema = z.strictObject({
  routeId: text,
  componentOracleIds: z.array(text).min(1),
  componentNames: z.array(text).min(1),
  templateOracleIds: z.array(text),
  produces: z.array(text),
  bracketTag: spellbookBracketTagSchema.nullable(),
  helperOnly: z.boolean(),
  mandatoryDraw: z.boolean(),
  prerequisiteBucket: comboPrerequisiteBucketSchema,
});

export const onlineReviewCatalogV2Schema = z.strictObject({
  schemaVersion: z.literal("OnlineReviewCatalogV2@1"),
  snapshotHash: sha256Schema,
  basicHandoffHash: sha256Schema,
  advancedHandoffHash: sha256Schema,
  catalogHash: sha256Schema,
  items: z.array(onlineReviewCatalogItemV2Schema).min(1),
  readOnlyComboSummary: z
    .strictObject({
      readOnlyContext: z.literal(true),
      evaluationMode: z.literal("deterministic-spellbook-v1"),
      totalCandidates: nonNegInt,
      routes: z.array(readOnlyComboRouteContextSchema),
    })
    .optional(),
  readOnlySynergySummary: z.strictObject({
    readOnlyContext: z.literal(true),
    totalSynergyRelations: nonNegInt,
    totalAntiSynergyRelations: nonNegInt,
    totalChains: nonNegInt,
    equivalenceGroups: z.array(equivalenceGroupReadOnlyContextSchema),
  }),
});
export type OnlineReviewCatalogV2 = z.infer<typeof onlineReviewCatalogV2Schema>;

export const a31ReviewRequestPacketSchema = z.strictObject({
  schemaVersion: z.literal("A31ReviewRequestPacket@1"),
  nodeId: z.literal("A-31"),
  nodeVersion: z.enum(["3.1.0", "3.2.0", "3.3.0", "3.4.0", "3.5.0", "3.6.0"]),
  requestPacketHash: sha256Schema,
  deckName: text,
  commanders: z
    .array(z.strictObject({ oracleId: text, name: text }))
    .min(1)
    .max(2),
  archetypeContext: z
    .strictObject({
      primaryLabel: text,
      primaryStyle: z.enum(["Aggro", "Engine", "Control", "Combo"]),
      clarity: z.enum(["strong", "moderate", "mixed"]),
      topThemes: z.array(text).max(6),
    })
    .optional(),
  rulesAuditChecklist: z.array(text).optional(),
  catalog: onlineReviewCatalogV2Schema,
  cardIndex: z
    .array(
      z.strictObject({
        oracleId: text,
        name: text,
        zone: z.enum(["command", "main"]),
        quantity: positiveInt,
        manaValue: z.number().nonnegative(),
        typeLine: text,
      }),
    )
    .min(1),
  rules: z.strictObject({
    forbidIndividualSynergyAudit: z.literal(true),
    forbidScoringOrBracketOutput: z.literal(true),
    forbidItemOmissionOrMutation: z.literal(true),
    forbidNegativeToPositivePromotion: z.literal(true),
  }),
});
export type A31ReviewRequestPacket = z.infer<typeof a31ReviewRequestPacketSchema>;

export const planPhaseRevisionSchema = z.strictObject({
  claimId: text,
  adjustedDescription: text.max(1200),
  rationale: text.max(1200),
  evidenceOracleIds: z.array(text).min(1).max(20),
});
export type PlanPhaseRevision = z.infer<typeof planPhaseRevisionSchema>;

export const planPathRevisionSchema = z.strictObject({
  claimId: text,
  adjustedDescription: text.max(1200).optional(),
  adjustedCommanderDependence: z.enum(["required", "helps", "independent"]).optional(),
  adjustedTargetTurnWindow: z
    .strictObject({
      earliestTurn: z.number().int().min(1).max(20),
      typicalTurn: z.number().int().min(1).max(20),
    })
    .refine((w) => w.earliestTurn <= w.typicalTurn, "earliestTurn must be <= typicalTurn.")
    .optional(),
  adjustedManaThreshold: z.number().int().min(0).max(30).optional(),
  addedMechanismTags: z.array(text).max(8).optional(),
  linkedComboRouteIds: z.array(text).max(8).optional(),
  rationale: text.max(1200),
  evidenceOracleIds: z.array(text).min(1).max(20),
});
export type PlanPathRevision = z.infer<typeof planPathRevisionSchema>;

export const a31ReviewDecisionSchema = z.strictObject({
  itemId: text,
  statementHash: sha256Schema,
  verdict: z.enum(["accepted", "rejected", "unresolved"]),
  fulfilledObligations: z.array(reviewObligationSchema).min(1),
  rationale: text.max(1500),
  evidenceOracleIds: z.array(text).min(1).max(32),
  dependencyBlockers: z.array(text).default([]),
});
export type A31ReviewDecision = z.infer<typeof a31ReviewDecisionSchema>;

export const actionableWatchoutCategorySchema = z.enum([
  "consistency",
  "resilience",
  "mana-tempo",
  "synergy-trap",
  "combo-risk",
  "commander-reliance",
]);
export type ActionableWatchoutCategory = z.infer<typeof actionableWatchoutCategorySchema>;

export const actionableWatchoutSchema = z.strictObject({
  title: text.max(160),
  detail: text.max(800),
  category: actionableWatchoutCategorySchema,
  severity: z.enum(["info", "warning", "critical"]),
  evidenceOracleIds: z.array(text).min(1).max(16),
});
export type ActionableWatchout = z.infer<typeof actionableWatchoutSchema>;

export const a31SupplementalPathSchema = z.strictObject({
  description: text.max(1200),
  commanderDependence: z.enum(["required", "helps", "independent"]),
  requiredZones: z.array(text).max(8),
  actions: z.array(text.max(450)).min(1).max(8),
  interruptions: z.array(text.max(450)).min(1).max(6),
  recovery: text.max(600),
  targetTurnWindow: z
    .strictObject({
      earliestTurn: z.number().int().min(1).max(20),
      typicalTurn: z.number().int().min(1).max(20),
    })
    .refine((w) => w.earliestTurn <= w.typicalTurn, "earliestTurn must be <= typicalTurn.")
    .optional(),
  manaThreshold: z.number().int().min(0).max(30).optional(),
  mechanismTags: z.array(text).max(8).optional(),
  keySlotOracleIds: z.array(text).min(1).max(4),
  linkedComboRouteIds: z.array(text).max(8).optional(),
  evidenceOracleIds: z.array(text).min(1).max(20),
  rationale: text.max(800),
});
export type A31SupplementalPath = z.infer<typeof a31SupplementalPathSchema>;

export const a31ReviewResponseV2Schema = z.strictObject({
  schemaVersion: z.literal("A31ReviewResponseV2@1"),
  requestPacketHash: sha256Schema,
  catalogHash: sha256Schema,
  decisions: z.array(a31ReviewDecisionSchema).min(1),
  planRevisions: z.array(planPathRevisionSchema),
  phaseRevisions: z.array(planPhaseRevisionSchema).optional(),
  supplementalPaths: z.array(a31SupplementalPathSchema).max(2).optional(),
  deckPlaystyleSummary: text.max(1000).optional(),
  actionableWatchouts: z.array(actionableWatchoutSchema).max(4).optional(),
  crossBranchNotes: z.array(
    z.strictObject({
      topic: text.max(200),
      finding: text.max(1500),
      affectedItemIds: z.array(text).min(1),
      severity: z.enum(["info", "warning", "critical"]),
    }),
  ),
});
export type A31ReviewResponseV2 = z.infer<typeof a31ReviewResponseV2Schema>;

export const a31ReviewProvenanceSchema = z.strictObject({
  executionKind: z.enum(["agent-simulated-review", "offline-fixture", "provider-api"]),
  reviewerId: text,
  modelLabel: text,
  executionProof: z.boolean().default(false),
  productionPublished: z.boolean().default(false),
  reviewedAt: z.string().datetime({ offset: true }),
  providerRequestId: text.optional(),
  tokenUsage: z
    .strictObject({
      input: nonNegInt,
      output: nonNegInt,
      reasoning: nonNegInt.optional(),
      cachedInput: nonNegInt.optional(),
    })
    .optional(),
  durationMs: z.number().nonnegative().optional(),
});
export type A31ReviewProvenance = z.infer<typeof a31ReviewProvenanceSchema>;

export const onlineReviewPackageV2Schema = z.strictObject({
  schemaVersion: z.literal("OnlineReviewPackageV2@1"),
  provenance: a31ReviewProvenanceSchema,
  response: a31ReviewResponseV2Schema,
});
export type OnlineReviewPackageV2 = z.infer<typeof onlineReviewPackageV2Schema>;

/**
 * Hash-free A-31 review draft submitted by semantic reviewers before deterministic binding.
 */
export const a31ReviewDraftDecisionSchema = z.strictObject({
  itemId: text,
  statementHash: sha256Schema.optional(),
  verdict: z.enum(["accepted", "rejected", "unresolved"]),
  fulfilledObligations: z.array(reviewObligationSchema).min(1),
  rationale: text.max(1500),
  evidenceOracleIds: z.array(text).min(1).max(32),
  dependencyBlockers: z.array(text).default([]),
});
export type A31ReviewDraftDecision = z.infer<typeof a31ReviewDraftDecisionSchema>;

export const a31ReviewDraftV1Schema = z.strictObject({
  schemaVersion: z.literal("A31ReviewDraftV1@1"),
  decisions: z.array(a31ReviewDraftDecisionSchema).min(1),
  planRevisions: z.array(planPathRevisionSchema),
  phaseRevisions: z.array(planPhaseRevisionSchema).optional(),
  supplementalPaths: z.array(a31SupplementalPathSchema).max(2).optional(),
  deckPlaystyleSummary: text.max(1000).optional(),
  actionableWatchouts: z.array(actionableWatchoutSchema).max(4).optional(),
  crossBranchNotes: a31ReviewResponseV2Schema.shape.crossBranchNotes,
});
export type A31ReviewDraftV1 = z.infer<typeof a31ReviewDraftV1Schema>;

export const a31ReviewDraftPackageV1Schema = z.strictObject({
  schemaVersion: z.literal("A31ReviewDraftPackageV1@1"),
  provenance: a31ReviewProvenanceSchema,
  draft: a31ReviewDraftV1Schema,
});
export type A31ReviewDraftPackageV1 = z.infer<typeof a31ReviewDraftPackageV1Schema>;

const shortCardRefSchema = z.string().regex(/^C[1-9]\d*$/);

export const a31RefMapSchema = z.strictObject({
  schemaVersion: z.literal("A31RefMap@1"),
  snapshotHash: sha256Schema,
  cardRefToOracleId: z.record(shortCardRefSchema, text),
  oracleIdToCardRef: z.record(text, shortCardRefSchema),
});
export type A31RefMap = z.infer<typeof a31RefMapSchema>;

/**
 * Compact, zero-UUID, zero-hash, provenance-free A-31@3.5.0 model output schema.
 * Eliminates manual SHA-256 / UUID transcription, provenance spoofing, and mechanical
 * `fulfilledObligations` copy-paste while remaining 100% deterministically bound to
 * `OnlineReviewPackageV2@1` via `A31RefMap@1` + `A31ReviewRequestPacket@1`.
 */
export const a31ModelDraftV2Schema = z.strictObject({
  decisions: z
    .array(
      z.strictObject({
        itemId: text,
        verdict: z.enum(["accepted", "rejected", "unresolved"]),
        rationale: text.max(1500),
        evidenceCardRefs: z.array(shortCardRefSchema).min(1).max(32),
        dependencyBlockers: z.array(text).default([]),
      }),
    )
    .min(1),
  planRevisions: z
    .array(
      z.strictObject({
        claimId: text,
        adjustedDescription: text.max(1200).optional(),
        adjustedCommanderDependence: z.enum(["required", "helps", "independent"]).optional(),
        adjustedTargetTurnWindow: z
          .strictObject({
            earliestTurn: z.number().int().min(1).max(20),
            typicalTurn: z.number().int().min(1).max(20),
          })
          .refine((w) => w.earliestTurn <= w.typicalTurn, "earliestTurn must be <= typicalTurn.")
          .optional(),
        adjustedManaThreshold: z.number().int().min(0).max(30).optional(),
        addedMechanismTags: z.array(text).max(8).optional(),
        linkedComboRouteIds: z.array(text).max(8).optional(),
        rationale: text.max(1200),
        evidenceCardRefs: z.array(shortCardRefSchema).min(1).max(20),
      }),
    )
    .default([]),
  phaseRevisions: z
    .array(
      z.strictObject({
        claimId: text,
        adjustedDescription: text.max(1200),
        rationale: text.max(1200),
        evidenceCardRefs: z.array(shortCardRefSchema).min(1).max(20),
      }),
    )
    .default([]),
  supplementalPaths: z
    .array(
      z.strictObject({
        description: text.max(1200),
        commanderDependence: z.enum(["required", "helps", "independent"]),
        requiredZones: z.array(text).max(8),
        actions: z.array(text.max(450)).min(1).max(8),
        interruptions: z.array(text.max(450)).min(1).max(6),
        recovery: text.max(600),
        targetTurnWindow: z
          .strictObject({
            earliestTurn: z.number().int().min(1).max(20),
            typicalTurn: z.number().int().min(1).max(20),
          })
          .refine((w) => w.earliestTurn <= w.typicalTurn, "earliestTurn must be <= typicalTurn.")
          .optional(),
        manaThreshold: z.number().int().min(0).max(30).optional(),
        mechanismTags: z.array(text).max(8).optional(),
        keySlotCardRefs: z.array(shortCardRefSchema).min(1).max(4),
        linkedComboRouteIds: z.array(text).max(8).optional(),
        evidenceCardRefs: z.array(shortCardRefSchema).min(1).max(20),
        rationale: text.max(800),
      }),
    )
    .max(2)
    .default([]),
  deckPlaystyleSummary: text.max(1000),
  actionableWatchouts: z
    .array(
      z.strictObject({
        title: text.max(160),
        detail: text.max(800),
        category: actionableWatchoutCategorySchema,
        severity: z.enum(["info", "warning", "critical"]),
        evidenceCardRefs: z.array(shortCardRefSchema).min(1).max(16),
      }),
    )
    .max(4)
    .default([]),
  crossBranchNotes: a31ReviewResponseV2Schema.shape.crossBranchNotes.default([]),
});
export type A31ModelDraftV2 = z.infer<typeof a31ModelDraftV2Schema>;

export const a31BatchAuditSummarySchema = z.strictObject({
  schemaVersion: z.literal("A31BatchAuditSummary@1"),
  batchPlanHash: sha256Schema,
  batchCount: positiveInt,
  crossBatchObligationsTotal: nonNegInt,
  crossBatchObligationsFulfilled: nonNegInt,
  crossBatchObligationsConflicted: nonNegInt,
  crossBatchObligationsUnresolved: nonNegInt,
  crossBatchResolutions: z.array(
    z.strictObject({
      obligationId: text,
      sourceItemId: text,
      targetItemId: text,
      relationKind: z.enum([
        "dependency-edge",
        "shared-combo-route",
        "shared-card-conflict-check",
        "plan-vs-engine-consistency",
      ]),
      status: z.enum(["satisfied", "conflict", "unresolved"]),
      resolutionNote: text.max(800),
    }),
  ),
  batches: z
    .array(
      z.strictObject({
        batchId: text,
        itemIds: z.array(text).min(1),
        estimatedInputTokens: positiveInt,
        rawResponseSha256: sha256Schema,
        modelLabel: text,
        tokenUsage: z
    .strictObject({
      input: nonNegInt,
      output: nonNegInt,
      reasoning: nonNegInt.optional(),
      cachedInput: nonNegInt.optional(),
    })
    .optional(),
        durationMs: z.number().nonnegative().optional(),
      }),
    )
    .min(1),
});

export const onlineReviewResultV2Schema = z.strictObject({
  schemaVersion: z.literal("OnlineReviewResultV2@1"),
  nodeVersion: z.enum(["3.1.0", "3.2.0", "3.3.0", "3.4.0", "3.5.0", "3.6.0"]),
  requestPacketHash: sha256Schema,
  catalogHash: sha256Schema,
  auditHash: sha256Schema,
  provenance: a31ReviewProvenanceSchema,
  catalog: onlineReviewCatalogV2Schema,
  decisions: z.array(a31ReviewDecisionSchema).min(1),
  planRevisions: z.array(planPathRevisionSchema),
  phaseRevisions: z.array(planPhaseRevisionSchema).optional(),
  supplementalPaths: z.array(a31SupplementalPathSchema).max(2).optional(),
  deckPlaystyleSummary: text.max(1000).optional(),
  actionableWatchouts: z.array(actionableWatchoutSchema).max(4).optional(),
  crossBranchNotes: a31ReviewResponseV2Schema.shape.crossBranchNotes,
  batchAuditSummary: a31BatchAuditSummarySchema.optional(),
  summary: z.strictObject({
    totalItems: positiveInt,
    accepted: nonNegInt,
    rejected: nonNegInt,
    unresolved: nonNegInt,
    planRevisionsCount: nonNegInt,
  }),
});
export type OnlineReviewResultV2 = z.infer<typeof onlineReviewResultV2Schema>;

export const finalPlanPhaseSchema = z.strictObject({
  claimId: text,
  phase: z.enum(["opening", "development", "conversion", "closing"]),
  description: text,
  verdict: z.enum(["accepted", "rejected", "unresolved"]),
  evidenceOracleIds: z.array(text).min(1),
});

export const finalPlanPathSchema = z.strictObject({
  claimId: text,
  source: z.enum(["s24-initial", "a31-supplemental", "s25-discovered-engine"]).optional(),
  description: text,
  verdict: z.enum(["accepted", "rejected", "unresolved"]),
  commanderDependence: z.enum(["required", "helps", "independent"]),
  requiredZones: z.array(text),
  actions: z.array(text).min(1),
  interruptions: z.array(text).min(1),
  recovery: text,
  targetTurnWindow: z
    .strictObject({
      earliestTurn: z.number().int().min(1).max(20),
      typicalTurn: z.number().int().min(1).max(20),
    })
    .nullable(),
  manaThreshold: z.number().int().min(0).max(30).nullable(),
  mechanismTags: z.array(text),
  keySlotOracleIds: z.array(text),
  linkedComboRouteIds: z.array(text),
  evidenceOracleIds: z.array(text).min(1),
  revisedByReview: z.boolean(),
  revisionRationale: text.nullable(),
});
export type FinalPlanPath = z.infer<typeof finalPlanPathSchema>;

export const finalMulliganGuideSchema = z.strictObject({
  keepCriteria: z.array(text).min(1).max(4),
  shipCriteria: z.array(text).min(1).max(4),
  evidenceOracleIds: z.array(text).min(1),
});

export const finalSequencingTipSchema = z.strictObject({
  tip: text,
  evidenceOracleIds: z.array(text).min(1),
});

export const finalGamePlanSchema = z.strictObject({
  schemaVersion: z.literal("FinalGamePlan@1"),
  phases: z.array(finalPlanPhaseSchema).length(4),
  paths: z.array(finalPlanPathSchema).min(1),
  acceptedPathCount: nonNegInt,
  activeComboRouteIds: z.array(text),
  mulliganGuide: finalMulliganGuideSchema.optional(),
  sequencingTips: z.array(finalSequencingTipSchema).max(4).optional(),
  deckPlaystyleSummary: text.max(1000).optional(),
  actionableWatchouts: z.array(actionableWatchoutSchema).max(4).optional(),
});
export type FinalGamePlan = z.infer<typeof finalGamePlanSchema>;

export const ledgerClaimEntrySchema = z.strictObject({
  itemId: text,
  kind: reviewItemKindSchema,
  sourceNodeId: z.enum(["S-24", "S-23", "S-21", "S-25"]),
  sourceId: text,
  statementHash: sha256Schema,
  priorVerdict: onlineReviewCatalogItemV2Schema.shape.priorVerdict,
  reviewVerdict: z.enum(["accepted", "rejected", "unresolved"]),
  finalVerdict: z.enum(["accepted", "rejected", "unresolved"]),
  dependencyBlocked: z.boolean(),
  blockingItemIds: z.array(text),
  rationale: text,
  evidenceOracleIds: z.array(text).min(1),
});
export type LedgerClaimEntry = z.infer<typeof ledgerClaimEntrySchema>;

export const acceptedDiscoveredEngineRecordSchema = z.strictObject({
  engineId: text,
  itemId: text,
  engineKind: discoveredEngineKindSchema,
  title: text,
  summary: text,
  memberOracleIds: z.array(text).min(2).max(8),
  resourcesAndZones: z.strictObject({
    requiredZones: z.array(s25ZoneSchema).min(1).max(8),
    resourceInputs: z.array(text).min(1).max(8),
    resourceOutputs: z.array(text).min(1).max(8),
  }),
  startupConditions: z.array(text).min(1).max(8),
  sustainedConditions: z.array(text).max(8),
  payments: z.strictObject({
    startupManaText: text.nullable(),
    perCycleManaText: text.nullable(),
    nonManaPayments: z.array(text).max(8),
  }),
  perTurnLimit: z.strictObject({
    kind: enginePerTurnLimitKindSchema,
    detail: text,
    maxPerTurn: positiveInt.optional(),
  }),
  outlet: z.strictObject({
    kind: engineOutletKindSchema,
    detail: text,
    requiresSeparateWinOutlet: z.boolean(),
  }),
  commanderDependence: z.enum(["required", "helps", "independent"]),
  candidateTurnWindow: z.strictObject({
    earliestTurn: z.number().int().min(1).max(20),
    typicalTurn: z.number().int().min(1).max(20),
    status: z.literal("candidate-unverified-by-d14"),
  }),
  interruptionPoints: z.array(text).min(1).max(8),
  relationToS21: z.strictObject({
    status: z.enum(["unmapped-by-s21", "partially-covered", "extends-s21-hub"]),
    overlappingFamilies: z.array(text),
    relatedRelationIds: z.array(text),
    noveltyClaim: text,
  }),
  relationToS23: z.strictObject({
    status: z.enum(["distinct-from-s23", "prerequisite-correction", "overlaps-s23-route"]),
    linkedComboRouteIds: z.array(text),
    correctionNote: text.optional(),
  }),
  ruleReferences: z.array(s25RuleReferenceSchema),
  evidenceOracleIds: z.array(text).min(2),
  auditStatementHash: sha256Schema,
  auditRationale: text,
  slotGroups: z.array(s25SlotGroupSchema).max(6).optional(),
  prerequisiteCorrection: s25PrerequisiteCorrectionSchema.optional(),
});
export type AcceptedDiscoveredEngineRecord = z.infer<typeof acceptedDiscoveredEngineRecordSchema>;

export const finalLedgerV2Schema = z.strictObject({
  schemaVersion: z.literal("FinalLedgerV2@1"),
  nodeVersion: z.enum(["4.1.0", "4.2.0", "4.3.0", "4.4.0", "4.5.0"]),
  snapshotHash: sha256Schema,
  catalogHash: sha256Schema,
  auditHash: sha256Schema,
  ledgerHash: sha256Schema,
  entries: z.array(ledgerClaimEntrySchema).min(1),
  acceptedItemIds: z.array(text),
  rejectedItemIds: z.array(text),
  unresolvedItemIds: z.array(text),
  finalPlan: finalGamePlanSchema,
  comboStatuses: z.array(
    z.strictObject({
      candidateId: text,
      routeId: text.nullable(),
      priorVerdict: z.enum(["supported", "rejected", "unresolved"]),
      finalVerdict: z.enum(["accepted", "rejected", "unresolved"]),
      gapSeverity: z.enum(["none", "resolvable-in-module3", "blocking"]),
      baseValue: z.number().finite().min(0).max(4).nullable(),
      conditionalBaseValue: z.number().finite().min(0).max(4).nullable(),
      components: z.array(text).min(1),
      templateOracleIds: z.array(text).optional(),
      outletKinds: z
        .array(
          z.enum(["game-end", "sustained-restriction", "repeatable-resource", "finite-benefit"]),
        )
        .optional(),
      bracketTag: spellbookBracketTagSchema.nullable().optional(),
      manaValueNeeded: z.number().int().nonnegative().nullable().optional(),
      helperOnly: z.boolean().optional(),
      mandatoryDraw: z.boolean().optional(),
      helperTriggerKinds: z.array(helperTriggerKindSchema).optional(),
      evaluationMode: z.enum(["llm-reviewed-legacy", "deterministic-spellbook-v1"]).optional(),
    }),
  ),
  consistencyFindings: z.array(
    z.strictObject({
      itemId: text,
      kind: z.enum(["anti-synergy-cluster", "candidate-loop", "combo-overlap"]),
      finalVerdict: z.enum(["accepted", "rejected", "unresolved"]),
      summary: text,
      participatingOracleIds: z.array(text).min(1),
    }),
  ),
  acceptedDiscoveredEngines: z.array(acceptedDiscoveredEngineRecordSchema).optional(),
  discoveredEngineAuditTrail: z
    .array(
      z.strictObject({
        engineId: text,
        itemId: text,
        engineKind: discoveredEngineKindSchema,
        title: text,
        finalVerdict: z.enum(["accepted", "rejected", "unresolved"]),
        dependencyBlocked: z.boolean(),
        blockingItemIds: z.array(text),
        unclosedObligations: z.array(text),
        rationale: text,
      }),
    )
    .optional(),
  comboPrerequisiteCorrections: z
    .array(
      z.strictObject({
        engineId: text,
        targetRouteId: text,
        missingRequirementKind: s25PrerequisiteCorrectionSchema.shape.missingRequirementKind,
        missingSlotOracleIds: z.array(text),
        correctedOutletKind: engineOutletKindSchema,
        correctionRationale: text,
        boundEvaluationSnapshotHash: sha256Schema,
      }),
    )
    .optional(),
});
export type FinalLedgerV2 = z.infer<typeof finalLedgerV2Schema>;

export const turnProbabilityPointSchema = z.strictObject({
  turn: positiveInt,
  acquisitionProbability: unitInterval,
  acquisitionBounds: z
    .strictObject({
      lower: unitInterval,
      upper: unitInterval,
      estimateKind: z.literal("uncalibrated-readiness-interpolation"),
    })
    .optional(),
  manaProbability: unitInterval,
  zoneTimingFactor: unitInterval,
  jointProbability: unitInterval,
});

export const finiteCrossCheckSchema = z.strictObject({
  performed: z.boolean(),
  reason: text,
  turn: positiveInt.nullable(),
  analyticalAcquisition: unitInterval.nullable(),
  exactFiniteAcquisition: unitInterval.nullable(),
  absoluteDelta: unitInterval.nullable(),
});

export const comboDispositionSchema = z.enum([
  "confirmed-active",
  "low-probability-in-window",
  "unresolved-condition",
  "rules-rejected",
]);
export type ComboDisposition = z.infer<typeof comboDispositionSchema>;

export const comboOutletCategorySchema = z.enum([
  "direct-win",
  "sustained-lock",
  "repeatable-resource-needs-outlet",
  "finite-benefit",
  "unspecified",
]);
export type ComboOutletCategory = z.infer<typeof comboOutletCategorySchema>;

export const routeFeasibilitySchema = z.strictObject({
  targetId: text,
  targetKind: z.enum(["plan-path", "combo-route"]),
  status: z.enum(["feasible", "conditional-feasible", "infeasible", "inactive"]),
  slotCount: nonNegInt,
  commandZoneSlots: nonNegInt,
  tutorAssistedSlots: nonNegInt,
  manaThreshold: nonNegInt,
  fullDeploymentMana: nonNegInt.optional(),
  earliestViableTurn: positiveInt.nullable(),
  typicalViableTurn: positiveInt.nullable(),
  manaCapableTurn: positiveInt.nullable().optional(),
  fullDeploymentTurn: positiveInt.nullable().optional(),
  turn5JointProbability: unitInterval,
  turn7JointProbability: unitInterval,
  turn10JointProbability: unitInterval,
  timeline: z.array(turnProbabilityPointSchema).min(1),
  commanderTaxImpact: z.strictObject({
    commanderDependence: z.enum(["required", "helps", "independent"]),
    baselineTurnOnCurve: unitInterval,
    afterOneRemoval: unitInterval,
    afterTwoRemovals: unitInterval,
    fragilityScore: unitInterval,
  }),
  zoneSupplySatisfied: z.boolean(),
  blockingFactors: z.array(text),
  finiteCrossCheck: finiteCrossCheckSchema,
  comboDisposition: comboDispositionSchema.optional(),
  outletCategory: comboOutletCategorySchema.optional(),
  prerequisiteBucket: comboPrerequisiteBucketSchema.optional(),
  unresolvedGaps: z.array(text).optional(),
  resolutionNote: text.nullable().optional(),
  helperPayoffOracleIds: z.array(text).optional(),
  helperPayoffTier: z.enum(["win-payoff", "value-payoff", "minor-payoff", "none"]).optional(),
});
export type RouteFeasibility = z.infer<typeof routeFeasibilitySchema>;

const physicalAccessEventResultSchema = z.strictObject({
  naturalSourceUnion: unitInterval,
  eligibleTutorSourceUnion: unitInterval,
  visitedStates: nonNegInt,
  transitions: nonNegInt,
});
export const deckWinLineReachabilitySchema = z.strictObject({
  schemaVersion: z.literal("DeckWinLineReachability@1"),
  accessEventAnalysis: z
    .strictObject({
      scope: z.literal("sampled-component-access"),
      policyVersion: z.literal("PhysicalAccessEventsPolicy@1"),
      assumptions: z.array(text).min(1),
      timeline: z.array(
        z.strictObject({
          turn: positiveInt,
          draws: nonNegInt,
          engine: physicalAccessEventResultSchema,
          winConverted: physicalAccessEventResultSchema,
        }),
      ),
    })
    .optional(),
  evaluationMethod: z.enum([
    "deduplicated-family-inclusion-exclusion-bounds",
    "dependent-family-marginal-bounds",
  ]),
  precisionNote: text,
  uniqueVerifiedRouteCount: nonNegInt,
  mergedFamilyCount: nonNegInt,
  sharedBottleneckOracleIds: z.array(text),
  deckOutletOracleIds: z.array(text),
  families: z.array(
    z.strictObject({
      familyId: text,
      routeIds: z.array(text).min(1),
      coreOracleIds: z.array(text).min(1),
      interchangeableSlotGroups: z.array(z.array(text).min(1)),
      outletCategory: comboOutletCategorySchema,
      requiresSeparateOutlet: z.boolean(),
      manaThreshold: nonNegInt,
      turn5EngineProbability: unitInterval,
      turn7EngineProbability: unitInterval,
      turn10EngineProbability: unitInterval,
      turn5WinConvertedProbability: unitInterval,
      turn7WinConvertedProbability: unitInterval,
      turn10WinConvertedProbability: unitInterval,
    }),
  ),
  timeline: z.array(
    z.strictObject({
      turn: positiveInt,
      engineLowerBound: unitInterval,
      engineEstimate: unitInterval,
      engineUpperBound: unitInterval,
      winConvertedLowerBound: unitInterval,
      winConvertedEstimate: unitInterval,
      winConvertedUpperBound: unitInterval,
    }),
  ),
  earliestAnyEngineTurn: positiveInt.nullable(),
  typicalAnyEngineTurn: positiveInt.nullable(),
  earliestAnyWinLineTurn: positiveInt.nullable(),
  typicalAnyWinLineTurn: positiveInt.nullable(),
});
export type DeckWinLineReachability = z.infer<typeof deckWinLineReachabilitySchema>;

export const structuralDiagnosticSchema = z.strictObject({
  schemaVersion: z.literal("StructuralDiagnostic@1"),
  diagnosticId: text,
  category: z.enum([
    "mana-bottleneck",
    "commander-fragility",
    "role-adequacy",
    "target-scarcity",
    "anti-synergy-exposure",
    "zone-supply-gap",
    "combo-feasibility-gap",
    "board-dependency",
  ]),
  severity: z.enum(["info", "warning", "critical"]),
  title: text,
  summary: text,
  affectedOracleIds: z.array(text),
  evidencePointers: z.array(text),
});
export type StructuralDiagnostic = z.infer<typeof structuralDiagnosticSchema>;

export const manaScrewProfileSchema = z.strictObject({
  riskLevel: z.enum(["none", "warning", "critical"]),
  totalLandSources: nonNegInt,
  weightedFastManaSources: z.number().finite().nonnegative(),
  effectiveOpeningManaSources: z.number().finite().nonnegative(),
  mulliganAdjustedUnkeepableProb: unitInterval,
  mulliganAdjustedZeroLandProb: unitInterval,
  earlyDrawRecovery: unitInterval,
  effectiveScrewRisk: unitInterval,
  effectiveManaRatio: z.number().finite().nonnegative(),
  landDiscardFrictionOracleIds: z.array(text),
});
export type ManaScrewProfile = z.infer<typeof manaScrewProfileSchema>;

export const discoveredEngineFeasibilitySchema = z.strictObject({
  schemaVersion: z.literal("DiscoveredEngineFeasibility@1"),
  engineId: text,
  title: text,
  engineKind: discoveredEngineKindSchema,
  outletKind: engineOutletKindSchema,
  requiresSeparateWinOutlet: z.boolean(),
  evaluationMethod: z.enum([
    "exact-finite",
    "analytical-hypergeometric",
    "bounded-monte-carlo",
    "qualitative-unmodeled",
  ]),
  methodPolicyVersion: z.literal("DiscoveredEngineFeasibilityPolicy@1"),
  reproducibleSeed: text.nullable(),
  inputHash: sha256Schema,
  requiredSlotCount: nonNegInt,
  interchangeableSlotPools: z.array(
    z.strictObject({
      slotLabel: text,
      candidateOracleIds: z.array(text),
      requiredDistinctCards: positiveInt,
    }),
  ),
  sharedPhysicalCardConstraints: z.array(text),
  commandZoneSlots: nonNegInt,
  startupManaEstimate: nonNegInt.nullable(),
  perCycleManaEstimate: nonNegInt.nullable(),
  turn5ConditionalReachability: unitInterval.nullable(),
  turn7ConditionalReachability: unitInterval.nullable(),
  turn10ConditionalReachability: unitInterval.nullable(),
  samplingErrorMargin: unitInterval.nullable(),
  modelSimplificationCaveats: z.array(text),
  unsupportedMechanics: z.array(text),
  qualitativeSummary: text,
  conditionalStatement: text,
});
export type DiscoveredEngineFeasibility = z.infer<typeof discoveredEngineFeasibilitySchema>;

export const jointFeasibilityReportSchema = z.strictObject({
  schemaVersion: z.literal("JointFeasibilityReport@1"),
  supportWindowAnalysis: conditionalSupportWindowsSchema.optional(),
  accessCoverage: z
    .strictObject({
      slotPolicyVersion: z.literal("SlotAccessPolicy@1"),
      tutorPolicyVersion: z.literal("TutorAccessPolicy@1"),
      estimateKind: z.literal("uncalibrated-readiness-interpolation"),
      excludedTutorOracleIds: z.array(text),
      assumptions: z.array(text),
    })
    .optional(),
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
    "2.67.0",
    "2.68.0",
  ]),
  policyVersion: text,
  snapshotHash: sha256Schema,
  planSpeedTier: z.enum(["fast", "midrange", "late"]),
  pathFeasibilities: z.array(routeFeasibilitySchema),
  comboFeasibilities: z.array(routeFeasibilitySchema),
  discoveredEngineFeasibilities: z.array(discoveredEngineFeasibilitySchema).optional(),
  appliedPrerequisiteCorrections: z
    .array(
      z.strictObject({
        engineId: text,
        targetRouteId: text,
        addedSlotCount: nonNegInt,
        previousOutletCategory: comboOutletCategorySchema.optional(),
        correctedOutletCategory: comboOutletCategorySchema,
        note: text,
      }),
    )
    .optional(),
  boardTemplates: z
    .strictObject({
      conservative: z.strictObject({
        lands: z.number().nonnegative(),
        creatures: z.number().nonnegative(),
        enchantments: z.number().nonnegative(),
        artifacts: z.number().nonnegative(),
        nonlandPermanents: z.number().nonnegative(),
      }),
      median: z.strictObject({
        lands: z.number().nonnegative(),
        creatures: z.number().nonnegative(),
        enchantments: z.number().nonnegative(),
        artifacts: z.number().nonnegative(),
        nonlandPermanents: z.number().nonnegative(),
      }),
      highRoll: z.strictObject({
        lands: z.number().nonnegative(),
        creatures: z.number().nonnegative(),
        enchantments: z.number().nonnegative(),
        artifacts: z.number().nonnegative(),
        nonlandPermanents: z.number().nonnegative(),
      }),
    })
    .optional(),
  manaScrewProfile: manaScrewProfileSchema.optional(),
  commanderFragilityOverall: unitInterval,
  unsupportedMechanismRatio: unitInterval,
  diagnostics: z.array(structuralDiagnosticSchema),
  deckWinLineReachability: deckWinLineReachabilitySchema.optional(),
});
export type JointFeasibilityReport = z.infer<typeof jointFeasibilityReportSchema>;

export const contributionAttributionSchema = z
  .strictObject({
    schemaVersion: z.enum(["ContributionAttribution@1", "ContributionAttribution@2"]),
    policyVersion: text,
    roleOwnedSynergyRelations: z
      .array(z.strictObject({ relationId: text, useKey: sha256Schema }))
      .optional(),
    activeComboRoutes: z.array(
      z.strictObject({
        routeId: text,
        components: z.array(text).min(1),
        feasibilityStatus: z.enum(["feasible", "conditional-feasible", "infeasible", "inactive"]),
        rawValue: z.number().nonnegative(),
        escortMultiplier: z.number().finite().min(0).max(2).optional(),
        overlapRole: z.enum(["primary", "core-component", "template-or-mana", "independent"]),
        overlapMultiplier: unitInterval,
        effectiveContribution: z.number().nonnegative(),
      }),
    ),
    absorbedSynergyRelations: z.array(
      z.strictObject({
        relationId: text,
        family: mechanismFamilyV2,
        attribution: z.literal("absorbed-by-combo"),
        absorbedByRouteIds: z.array(text).min(1),
      }),
    ),
    synergyGroupCredits: z.array(
      z.strictObject({
        equivalenceKey: sha256Schema,
        family: mechanismFamilyV2,
        targetOracleId: text,
        totalRelations: positiveInt,
        activeRelations: nonNegInt,
        absorbedRelations: nonNegInt,
        roleOwnedRelations: nonNegInt.optional(),
        saturatedMemberWeight: z.number().nonnegative(),
        reliabilityWeightedCredit: z.number().nonnegative(),
      }),
    ),
    antiSynergyDeductions: z.array(
      z.strictObject({
        equivalenceKey: sha256Schema,
        family: mechanismFamilyV2,
        relationCount: positiveInt,
        penalty: z.number().nonnegative(),
      }),
    ),
    totals: z.strictObject({
      rawSynergyRelationCount: nonNegInt,
      absorbedSynergyRelationCount: nonNegInt,
      activeSynergyCredit: z.number().nonnegative(),
      chainBonus: z.number().nonnegative(),
      antiSynergyPenalty: z.number().nonnegative(),
      netSynergyScore: z.number().nonnegative(),
      effectiveComboContribution: z.number().nonnegative(),
    }),
  })
  .superRefine((value, context) => {
    if (value.schemaVersion !== "ContributionAttribution@2") return;
    const owners = value.roleOwnedSynergyRelations;
    if (
      !owners ||
      new Set(owners.map((owner) => owner.relationId)).size !== owners.length ||
      owners.some((owner) =>
        value.absorbedSynergyRelations.some((row) => row.relationId === owner.relationId),
      ) ||
      value.synergyGroupCredits.some(
        (group) =>
          group.roleOwnedRelations === undefined ||
          group.activeRelations + group.absorbedRelations + group.roleOwnedRelations !==
            group.totalRelations,
      )
    ) {
      context.addIssue({
        code: "custom",
        message: "Contribution owners are incomplete, duplicated or overlap combo absorption",
      });
    }
  });
export type ContributionAttribution = z.infer<typeof contributionAttributionSchema>;

export const discoveredEngineAttributionSchema = z.strictObject({
  schemaVersion: z.literal("DiscoveredEngineAttribution@1"),
  policyVersion: z.literal("DiscoveredEngineContributionPolicy@1"),
  perEngineCap: unitInterval,
  deckTotalCap: unitInterval,
  commanderShareCap: unitInterval,
  entries: z.array(
    z.strictObject({
      engineId: text,
      title: text,
      engineKind: discoveredEngineKindSchema,
      comparisonStatus: z.enum([
        "incremental-new",
        "partially-overlapping-s21-s23",
        "fully-covered-no-increment",
        "prerequisite-correction-only",
      ]),
      comparedS21Families: z.array(text),
      comparedS23RouteIds: z.array(text),
      distinctMechanismEvidence: text,
      sharedResourceDeduction: unitInterval,
      rawIncrementalCredit: unitInterval,
      cappedSynergyCoreDelta: unitInterval,
      cappedCommanderShareDelta: unitInterval,
      uniqueOwnerKey: text,
    }),
  ),
  totalSynergyCoreDelta: unitInterval,
  totalCommanderShareDelta: unitInterval,
});
export type DiscoveredEngineAttribution = z.infer<typeof discoveredEngineAttributionSchema>;

export const deckFeatureVectorV2Schema = z
  .strictObject({
    numericRoleEvaluation: z
      .custom<WorkflowNumericRoles>(
        (v) => typeof v === "object" && v !== null && "workflowBindingHash" in v,
      )
      .optional(),
    handFilteringBenefitOwnership: handFilteringBenefitOwnershipSchema.optional(),
    discoveredEngineAttribution: discoveredEngineAttributionSchema.optional(),
    schemaVersion: z.literal("DeckFeatureVector@2"),
    nodeVersion: z.enum([
      "2.1.0",
      "2.2.0",
      "2.3.0",
      "2.4.0",
      "2.5.0",
      "2.6.0",
      "2.7.0",
      "2.8.0",
      "2.9.0",
      "2.10.0",
      "2.11.0",
      "2.12.0",
      "2.13.0",
      "2.14.0",
      "2.15.0",
      "2.16.0",
      "2.17.0",
      "2.18.0",
      "2.19.0",
      "2.20.0",
      "2.21.0",
      "2.22.0",
      "2.23.0",
      "2.24.0",
      "2.25.0",
      "2.26.0",
      "2.27.0",
      "2.28.0",
      "2.29.0",
      "2.30.0",
      "2.31.0",
      "2.32.0",
      "2.33.0",
      "2.34.0",
      "2.35.0",
      "2.36.0",
      "2.37.0",
      "2.38.0",
      "2.39.0",
      "2.40.0",
      "2.41.0",
      "2.42.0",
      "2.43.0",
      "2.44.0",
    ]),
    featureCatalogVersion: z.literal("FeatureCatalog@2"),
    roleSummary: roleDeckSummarySchema.optional(),
    contextualRoleSummary: roleDeckSummarySchema.optional(),
    roleContextEvaluation: roleContextEvaluationSchema.optional(),
    roleModeAllocation: roleModeAllocationSchema.optional(),
    readinessConsumption: readinessValueEvaluationSchema.optional(),
    sampledReadiness: sampledReadinessSchema.optional(),
    supportReadiness: conditionalSupportReadinessSchema.optional(),
    resourceAccessReference: resourceAccessReferenceSchema.optional(),
    snapshotHash: sha256Schema,
    attribution: contributionAttributionSchema,
    features: z.strictObject({
      averageNonlandManaValue: z.number().nonnegative(),
      earlySpellDensity: unitInterval,
      earlyRampDensity: unitInterval,
      landDropTurn4Probability: unitInterval,
      curveManaReadiness: unitInterval,
      tappedLandShare: unitInterval,
      manaColorStability: unitInterval,
      producerAccelerationDensity: unitInterval,
      drawRoleEntities: nonNegInt,
      repeatableDrawEntities: nonNegInt,
      effectiveDrawEngineUnits: z.number().nonnegative().optional(),
      effectiveTutorUnits: z.number().nonnegative().optional(),
      graveyardRecoveryUnits: z.number().nonnegative().optional(),
      handReplenishmentUnits: z.number().nonnegative().optional(),
      filteringUnits: z.number().nonnegative().optional(),
      filteringRolePolicyVersion: z.literal("RoleFilteringConsumptionPolicy@1").optional(),
      ownedResourceAvailabilityScore: z.number().finite().min(0).max(1).optional(),
      velocityFilteringScore: unitInterval.optional(),
      resourceAccessUnits: z.number().nonnegative().optional(),
      resourceRolePolicyVersion: z
        .enum(["RoleResourceAccessReferencePolicy@1", "RoleResourceAccessReferencePolicy@2"])
        .optional(),
      resourceNetOpportunityUnits: z.number().nonnegative().optional(),
      resourceVelocityOpportunityUnits: z.number().nonnegative().optional(),
      resourceEngineOpportunityUnits: z.number().nonnegative().optional(),
      combinedResourceAvailabilityScore: unitInterval.optional(),
      combinedResourcePressureScore: unitInterval.optional(),
      manaRolePolicyVersion: z.literal("RoleManaConsumptionPolicy@1").optional(),
      sustainedRampDensity: unitInterval.optional(),
      explosiveBurstDensity: unitInterval.optional(),
      sustainedRampUnits: z.number().nonnegative().optional(),
      burstRampUnits: z.number().nonnegative().optional(),
      drawEfficiencyScore: unitInterval,
      tutorRecursionEntities: nonNegInt,
      recoveryEfficiencyFactor: z.number().finite().min(0.35).max(1.5).optional(),
      exactTutorPoolCount: nonNegInt,
      flexibleTutorCount: nonNegInt,
      utilityLandTutorCount: nonNegInt,
      interactionEntities: nonNegInt,
      interactionEfficiency: unitInterval,
      interactionInstantRatio: unitInterval,
      interactionAvgManaValue: z.number().nonnegative(),
      interactionSubRoleBreadth: unitInterval,
      protectionCounterDensity: unitInterval,
      bestPlanTypicalTurn: positiveInt.nullable(),
      bestPlanTurn7JointProbability: unitInterval,
      planAvailabilityReferenceScore: unitInterval.optional(),
      bestComboEarliestTurn: positiveInt.nullable(),
      bestComboTypicalTurn: positiveInt.nullable(),
      activeFeasibleComboCount: nonNegInt,
      effectiveComboPressure: unitInterval,
      decisiveNonComboCloserScore: unitInterval,
      deduplicatedSynergyDensity: unitInterval,
      synergyCoreStrength: unitInterval,
      synergyParticipationRatio: unitInterval,
      commanderSynergyShare: unitInterval,
      topSynergyHubOracleIds: z.array(text).max(8),
      antiSynergyExposure: unitInterval,
      commanderResilience: unitInterval,
      acceptedPlanPathCount: nonNegInt,
      candidateLoopDiagnosticCount: nonNegInt,
      unprojectedCapabilityRatio: unitInterval,
    }),
    internalCardScoreBaseline: z.strictObject({
      visibility: z.literal("internal"),
      available: z.boolean(),
      scorePackageHash: sha256Schema.nullable(),
      weightedAverage10: score10.nullable(),
      normalized01: unitInterval.nullable(),
    }),
  })
  .superRefine((value, context) => {
    if (
      value.nodeVersion !== "2.44.0" &&
      ["2.42.0", "2.43.0"].includes(value.nodeVersion) !== Boolean(value.numericRoleEvaluation)
    )
      context.addIssue({
        code: "custom",
        message: "Numeric role channel and feature version disagree",
      });
    if ((value.nodeVersion === "2.44.0") !== Boolean(value.discoveredEngineAttribution))
      context.addIssue({
        code: "custom",
        message: "Discovered engine attribution and feature version disagree",
      });
    if (
      ["2.40.0", "2.41.0", "2.42.0"].includes(value.nodeVersion) !==
        Boolean(value.handFilteringBenefitOwnership) ||
      ["2.40.0", "2.41.0", "2.42.0"].includes(value.nodeVersion) !==
        (value.features.ownedResourceAvailabilityScore !== undefined)
    )
      context.addIssue({
        code: "custom",
        message: "Ownership receipt, score and feature version disagree",
      });

    if (
      [
        "2.24.0",
        "2.25.0",
        "2.26.0",
        "2.27.0",
        "2.28.0",
        "2.29.0",
        "2.30.0",
        "2.31.0",
        "2.32.0",
        "2.33.0",
        "2.34.0",
        "2.35.0",
        "2.36.0",
        "2.37.0",
        "2.38.0",
        "2.39.0",
        "2.40.0",
        "2.41.0",
        "2.42.0",
      ].includes(value.nodeVersion) !== Boolean(value.readinessConsumption) ||
      [
        "2.24.0",
        "2.25.0",
        "2.26.0",
        "2.27.0",
        "2.28.0",
        "2.29.0",
        "2.30.0",
        "2.31.0",
        "2.32.0",
        "2.33.0",
        "2.34.0",
        "2.35.0",
        "2.36.0",
        "2.37.0",
        "2.38.0",
        "2.39.0",
        "2.40.0",
        "2.41.0",
        "2.42.0",
      ].includes(value.nodeVersion) !==
        (value.features.planAvailabilityReferenceScore !== undefined) ||
      (value.readinessConsumption &&
        (value.readinessConsumption.source.snapshotHash !== value.snapshotHash ||
          value.features.planAvailabilityReferenceScore !==
            value.readinessConsumption.planAvailabilityScore))
    )
      context.addIssue({
        code: "custom",
        message: "Numeric readiness feature and source receipt disagree",
      });
    if (
      ![
        "2.20.0",
        "2.21.0",
        "2.22.0",
        "2.23.0",
        "2.24.0",
        "2.25.0",
        "2.26.0",
        "2.27.0",
        "2.28.0",
        "2.29.0",
        "2.30.0",
        "2.31.0",
        "2.32.0",
        "2.33.0",
        "2.34.0",
        "2.35.0",
        "2.36.0",
        "2.37.0",
        "2.38.0",
        "2.39.0",
        "2.40.0",
        "2.41.0",
        "2.42.0",
      ].includes(value.nodeVersion) &&
      [
        "2.13.0",
        "2.14.0",
        "2.15.0",
        "2.16.0",
        "2.17.0",
        "2.18.0",
        "2.19.0",
        "2.20.0",
        "2.21.0",
        "2.22.0",
        "2.23.0",
      ].includes(value.nodeVersion) !== Boolean(value.supportReadiness)
    )
      context.addIssue({
        code: "custom",
        message: "Shared support result and feature consumer version disagree",
      });
    if (
      value.supportReadiness &&
      value.supportReadiness.schemaVersion !==
        (["2.41.0", "2.42.0"].includes(value.nodeVersion)
          ? "ConditionalSupportReadiness@18"
          : ["2.39.0", "2.40.0", "2.41.0", "2.42.0"].includes(value.nodeVersion)
            ? "ConditionalSupportReadiness@17"
            : value.nodeVersion === "2.38.0"
              ? "ConditionalSupportReadiness@16"
              : ["2.36.0", "2.37.0", "2.38.0", "2.39.0", "2.40.0", "2.41.0", "2.42.0"].includes(
                    value.nodeVersion,
                  )
                ? "ConditionalSupportReadiness@15"
                : [
                      "2.34.0",
                      "2.35.0",
                      "2.36.0",
                      "2.37.0",
                      "2.38.0",
                      "2.39.0",
                      "2.40.0",
                      "2.41.0",
                      "2.42.0",
                    ].includes(value.nodeVersion)
                  ? "ConditionalSupportReadiness@14"
                  : [
                        "2.32.0",
                        "2.33.0",
                        "2.34.0",
                        "2.35.0",
                        "2.36.0",
                        "2.37.0",
                        "2.38.0",
                        "2.39.0",
                        "2.40.0",
                        "2.41.0",
                        "2.42.0",
                      ].includes(value.nodeVersion)
                    ? "ConditionalSupportReadiness@13"
                    : value.nodeVersion === "2.31.0"
                      ? "ConditionalSupportReadiness@12"
                      : value.nodeVersion === "2.30.0"
                        ? "ConditionalSupportReadiness@11"
                        : value.nodeVersion === "2.29.0"
                          ? "ConditionalSupportReadiness@10"
                          : value.nodeVersion === "2.28.0"
                            ? "ConditionalSupportReadiness@9"
                            : [
                                  "2.20.0",
                                  "2.21.0",
                                  "2.22.0",
                                  "2.23.0",
                                  "2.24.0",
                                  "2.25.0",
                                  "2.26.0",
                                  "2.27.0",
                                  "2.28.0",
                                  "2.29.0",
                                  "2.30.0",
                                  "2.31.0",
                                  "2.32.0",
                                  "2.33.0",
                                  "2.34.0",
                                  "2.35.0",
                                  "2.36.0",
                                  "2.37.0",
                                  "2.38.0",
                                  "2.39.0",
                                  "2.40.0",
                                  "2.41.0",
                                  "2.42.0",
                                ].includes(value.nodeVersion)
                              ? "ConditionalSupportReadiness@8"
                              : value.nodeVersion === "2.19.0"
                                ? "ConditionalSupportReadiness@7"
                                : value.nodeVersion === "2.18.0"
                                  ? "ConditionalSupportReadiness@6"
                                  : value.nodeVersion === "2.17.0"
                                    ? "ConditionalSupportReadiness@5"
                                    : value.nodeVersion === "2.16.0"
                                      ? "ConditionalSupportReadiness@4"
                                      : value.nodeVersion === "2.15.0"
                                        ? "ConditionalSupportReadiness@3"
                                        : value.nodeVersion === "2.14.0"
                                          ? "ConditionalSupportReadiness@2"
                                          : "ConditionalSupportReadiness@1")
    )
      context.addIssue({
        code: "custom",
        message: "Tutor support and feature consumer version disagree",
      });
    const numericResource = [
      "2.11.0",
      "2.12.0",
      "2.13.0",
      "2.14.0",
      "2.15.0",
      "2.16.0",
      "2.17.0",
      "2.18.0",
      "2.19.0",
      "2.20.0",
      "2.21.0",
      "2.22.0",
      "2.23.0",
      "2.24.0",
      "2.25.0",
      "2.26.0",
      "2.27.0",
      "2.28.0",
      "2.29.0",
      "2.30.0",
      "2.31.0",
      "2.32.0",
      "2.33.0",
      "2.34.0",
      "2.35.0",
      "2.36.0",
      "2.37.0",
      "2.38.0",
      "2.39.0",
      "2.40.0",
      "2.41.0",
      "2.42.0",
    ].includes(value.nodeVersion);
    if (
      [
        "2.12.0",
        "2.13.0",
        "2.14.0",
        "2.15.0",
        "2.16.0",
        "2.17.0",
        "2.18.0",
        "2.19.0",
        "2.20.0",
        "2.21.0",
        "2.22.0",
        "2.23.0",
        "2.24.0",
        "2.25.0",
        "2.26.0",
        "2.27.0",
        "2.28.0",
        "2.29.0",
        "2.30.0",
        "2.31.0",
        "2.32.0",
        "2.33.0",
        "2.34.0",
        "2.35.0",
        "2.36.0",
        "2.37.0",
        "2.38.0",
        "2.39.0",
        "2.40.0",
        "2.41.0",
        "2.42.0",
      ].includes(value.nodeVersion) !==
        (value.resourceAccessReference?.schemaVersion === "ResourceAccessReferenceEvaluation@2") ||
      ([
        "2.12.0",
        "2.13.0",
        "2.14.0",
        "2.15.0",
        "2.16.0",
        "2.17.0",
        "2.18.0",
        "2.19.0",
        "2.20.0",
        "2.21.0",
        "2.22.0",
        "2.23.0",
        "2.24.0",
        "2.25.0",
        "2.26.0",
        "2.27.0",
        "2.28.0",
        "2.29.0",
        "2.30.0",
        "2.31.0",
        "2.32.0",
        "2.33.0",
        "2.34.0",
        "2.35.0",
        "2.36.0",
        "2.37.0",
        "2.38.0",
        "2.39.0",
        "2.40.0",
        "2.41.0",
        "2.42.0",
      ].includes(value.nodeVersion) &&
        (value.roleSummary?.policyVersion !== "RoleAggregationPolicy@4" ||
          value.contextualRoleSummary?.policyVersion !== "RoleAggregationPolicy@4")) ||
      (value.resourceAccessReference &&
        value.features.resourceRolePolicyVersion !== value.resourceAccessReference.policyVersion)
    )
      context.addIssue({
        code: "custom",
        message: "Top-library source reference and feature consumer disagree",
      });
    if (
      numericResource !== Boolean(value.resourceAccessReference) ||
      numericResource !== Boolean(value.features.resourceRolePolicyVersion) ||
      numericResource !== Boolean(value.roleSummary?.resourceConsumption) ||
      numericResource !== Boolean(value.contextualRoleSummary?.resourceConsumption) ||
      [
        value.features.resourceNetOpportunityUnits,
        value.features.resourceVelocityOpportunityUnits,
        value.features.resourceEngineOpportunityUnits,
        value.features.combinedResourceAvailabilityScore,
        value.features.combinedResourcePressureScore,
      ].some((field) => numericResource !== (field !== undefined))
    )
      context.addIssue({
        code: "custom",
        message: "Resource numeric channels and feature version disagree",
      });

    if (
      [
        "2.8.0",
        "2.9.0",
        "2.10.0",
        "2.11.0",
        "2.12.0",
        "2.13.0",
        "2.14.0",
        "2.15.0",
        "2.16.0",
        "2.17.0",
        "2.18.0",
        "2.19.0",
        "2.20.0",
        "2.21.0",
        "2.22.0",
        "2.23.0",
        "2.24.0",
        "2.25.0",
        "2.26.0",
        "2.27.0",
        "2.28.0",
        "2.29.0",
        "2.30.0",
        "2.31.0",
        "2.32.0",
        "2.33.0",
        "2.34.0",
        "2.35.0",
        "2.36.0",
        "2.37.0",
        "2.38.0",
        "2.39.0",
        "2.40.0",
        "2.41.0",
        "2.42.0",
      ].includes(value.nodeVersion) !== Boolean(value.sampledReadiness) ||
      (value.sampledReadiness &&
        value.sampledReadiness.schemaVersion !==
          (["2.41.0", "2.42.0"].includes(value.nodeVersion)
            ? "JointFeasibilityReport@20"
            : ["2.39.0", "2.40.0", "2.41.0", "2.42.0"].includes(value.nodeVersion)
              ? "JointFeasibilityReport@19"
              : value.nodeVersion === "2.38.0"
                ? "JointFeasibilityReport@18"
                : ["2.36.0", "2.37.0", "2.38.0", "2.39.0", "2.40.0", "2.41.0", "2.42.0"].includes(
                      value.nodeVersion,
                    )
                  ? "JointFeasibilityReport@17"
                  : [
                        "2.34.0",
                        "2.35.0",
                        "2.36.0",
                        "2.37.0",
                        "2.38.0",
                        "2.39.0",
                        "2.40.0",
                        "2.41.0",
                        "2.42.0",
                      ].includes(value.nodeVersion)
                    ? "JointFeasibilityReport@16"
                    : [
                          "2.32.0",
                          "2.33.0",
                          "2.34.0",
                          "2.35.0",
                          "2.36.0",
                          "2.37.0",
                          "2.38.0",
                          "2.39.0",
                          "2.40.0",
                          "2.41.0",
                          "2.42.0",
                        ].includes(value.nodeVersion)
                      ? "JointFeasibilityReport@15"
                      : value.nodeVersion === "2.31.0"
                        ? "JointFeasibilityReport@14"
                        : value.nodeVersion === "2.30.0"
                          ? "JointFeasibilityReport@13"
                          : value.nodeVersion === "2.29.0"
                            ? "JointFeasibilityReport@12"
                            : value.nodeVersion === "2.28.0"
                              ? "JointFeasibilityReport@11"
                              : [
                                    "2.20.0",
                                    "2.21.0",
                                    "2.22.0",
                                    "2.23.0",
                                    "2.24.0",
                                    "2.25.0",
                                    "2.26.0",
                                    "2.27.0",
                                    "2.28.0",
                                    "2.29.0",
                                    "2.30.0",
                                    "2.31.0",
                                    "2.32.0",
                                    "2.33.0",
                                    "2.34.0",
                                    "2.35.0",
                                    "2.36.0",
                                    "2.37.0",
                                    "2.38.0",
                                    "2.39.0",
                                    "2.40.0",
                                    "2.41.0",
                                    "2.42.0",
                                  ].includes(value.nodeVersion)
                                ? "JointFeasibilityReport@10"
                                : [
                                      "2.17.0",
                                      "2.18.0",
                                      "2.19.0",
                                      "2.20.0",
                                      "2.21.0",
                                      "2.22.0",
                                      "2.23.0",
                                      "2.24.0",
                                      "2.25.0",
                                      "2.26.0",
                                      "2.27.0",
                                      "2.28.0",
                                      "2.29.0",
                                      "2.30.0",
                                      "2.31.0",
                                      "2.32.0",
                                      "2.33.0",
                                      "2.34.0",
                                      "2.35.0",
                                      "2.36.0",
                                      "2.37.0",
                                      "2.38.0",
                                      "2.39.0",
                                      "2.40.0",
                                      "2.41.0",
                                      "2.42.0",
                                    ].includes(value.nodeVersion)
                                  ? "JointFeasibilityReport@9"
                                  : value.nodeVersion === "2.16.0"
                                    ? "JointFeasibilityReport@8"
                                    : value.nodeVersion === "2.15.0"
                                      ? "JointFeasibilityReport@7"
                                      : value.nodeVersion === "2.14.0"
                                        ? "JointFeasibilityReport@6"
                                        : [
                                              "2.10.0",
                                              "2.11.0",
                                              "2.12.0",
                                              "2.13.0",
                                              "2.14.0",
                                              "2.15.0",
                                              "2.16.0",
                                              "2.17.0",
                                              "2.18.0",
                                              "2.19.0",
                                              "2.20.0",
                                              "2.21.0",
                                              "2.22.0",
                                              "2.23.0",
                                              "2.24.0",
                                              "2.25.0",
                                              "2.26.0",
                                              "2.27.0",
                                              "2.28.0",
                                              "2.29.0",
                                              "2.30.0",
                                              "2.31.0",
                                              "2.32.0",
                                              "2.33.0",
                                              "2.34.0",
                                              "2.35.0",
                                              "2.36.0",
                                              "2.37.0",
                                              "2.38.0",
                                              "2.39.0",
                                              "2.40.0",
                                              "2.41.0",
                                              "2.42.0",
                                            ].includes(value.nodeVersion)
                                          ? "JointFeasibilityReport@5"
                                          : "JointFeasibilityReport@4"))
    )
      context.addIssue({
        code: "custom",
        message: "Sampled feature contract and version disagree",
      });
    if (
      [
        "2.9.0",
        "2.10.0",
        "2.11.0",
        "2.12.0",
        "2.13.0",
        "2.14.0",
        "2.15.0",
        "2.16.0",
        "2.17.0",
        "2.18.0",
        "2.19.0",
        "2.20.0",
        "2.21.0",
        "2.22.0",
        "2.23.0",
        "2.24.0",
        "2.25.0",
        "2.26.0",
        "2.27.0",
        "2.28.0",
        "2.29.0",
        "2.30.0",
        "2.31.0",
        "2.32.0",
        "2.33.0",
        "2.34.0",
        "2.35.0",
        "2.36.0",
        "2.37.0",
        "2.38.0",
        "2.39.0",
        "2.40.0",
        "2.41.0",
        "2.42.0",
      ].includes(value.nodeVersion) !== Boolean(value.features.filteringRolePolicyVersion) ||
      Boolean(value.features.filteringRolePolicyVersion) !==
        (value.features.velocityFilteringScore !== undefined)
    ) {
      context.addIssue({
        code: "custom",
        message: "Filtering numeric channel and feature version disagree",
      });
    }
    const contextual = [
      "2.5.0",
      "2.6.0",
      "2.7.0",
      "2.8.0",
      "2.9.0",
      "2.10.0",
      "2.11.0",
      "2.12.0",
      "2.13.0",
      "2.14.0",
      "2.15.0",
      "2.16.0",
      "2.17.0",
      "2.18.0",
      "2.19.0",
      "2.20.0",
      "2.21.0",
      "2.22.0",
      "2.23.0",
      "2.24.0",
      "2.25.0",
      "2.26.0",
      "2.27.0",
      "2.28.0",
      "2.29.0",
      "2.30.0",
      "2.31.0",
      "2.32.0",
      "2.33.0",
      "2.34.0",
      "2.35.0",
      "2.36.0",
      "2.37.0",
      "2.38.0",
      "2.39.0",
      "2.40.0",
      "2.41.0",
      "2.42.0",
    ].includes(value.nodeVersion);
    if (
      [
        "2.7.0",
        "2.8.0",
        "2.9.0",
        "2.10.0",
        "2.11.0",
        "2.12.0",
        "2.13.0",
        "2.14.0",
        "2.15.0",
        "2.16.0",
        "2.17.0",
        "2.18.0",
        "2.19.0",
        "2.20.0",
        "2.21.0",
        "2.22.0",
        "2.23.0",
        "2.24.0",
        "2.25.0",
        "2.26.0",
        "2.27.0",
        "2.28.0",
        "2.29.0",
        "2.30.0",
        "2.31.0",
        "2.32.0",
        "2.33.0",
        "2.34.0",
        "2.35.0",
        "2.36.0",
        "2.37.0",
        "2.38.0",
        "2.39.0",
        "2.40.0",
        "2.41.0",
        "2.42.0",
      ].includes(value.nodeVersion) !== Boolean(value.roleModeAllocation)
    ) {
      context.addIssue({
        code: "custom",
        message: "Feature version and modal allocation contract do not match",
      });
    }
    if (
      value.roleModeAllocation &&
      (value.roleContextEvaluation?.policyVersion !==
        ([
          "2.12.0",
          "2.13.0",
          "2.14.0",
          "2.15.0",
          "2.16.0",
          "2.17.0",
          "2.18.0",
          "2.19.0",
          "2.20.0",
          "2.21.0",
          "2.22.0",
          "2.23.0",
          "2.24.0",
          "2.25.0",
          "2.26.0",
          "2.27.0",
          "2.28.0",
          "2.29.0",
          "2.30.0",
          "2.31.0",
          "2.32.0",
          "2.33.0",
          "2.34.0",
          "2.35.0",
          "2.36.0",
          "2.37.0",
          "2.38.0",
          "2.39.0",
          "2.40.0",
          "2.41.0",
          "2.42.0",
        ].includes(value.nodeVersion)
          ? "RoleContextScorePolicy@5"
          : value.nodeVersion === "2.11.0"
            ? "RoleContextScorePolicy@4"
            : [
                  "2.9.0",
                  "2.10.0",
                  "2.11.0",
                  "2.12.0",
                  "2.13.0",
                  "2.14.0",
                  "2.15.0",
                  "2.16.0",
                  "2.17.0",
                  "2.18.0",
                  "2.19.0",
                  "2.20.0",
                  "2.21.0",
                  "2.22.0",
                  "2.23.0",
                  "2.24.0",
                  "2.25.0",
                  "2.26.0",
                  "2.27.0",
                  "2.28.0",
                  "2.29.0",
                  "2.30.0",
                  "2.31.0",
                  "2.32.0",
                  "2.33.0",
                  "2.34.0",
                  "2.35.0",
                  "2.36.0",
                  "2.37.0",
                  "2.38.0",
                  "2.39.0",
                  "2.40.0",
                  "2.41.0",
                  "2.42.0",
                ].includes(value.nodeVersion)
              ? "RoleContextScorePolicy@3"
              : "RoleContextScorePolicy@2") ||
        value.roleContextEvaluation.credits.some(
          (credit) => !value.roleModeAllocation!.selectedUseKeys.includes(credit.useKey),
        ))
    ) {
      context.addIssue({
        code: "custom",
        message: "Context credits must belong to the selected legal mode bundle and policy",
      });
    }
    if (
      (contextual &&
        (!value.roleSummary ||
          !value.contextualRoleSummary ||
          !value.roleContextEvaluation ||
          value.attribution.schemaVersion !== "ContributionAttribution@2")) ||
      (!contextual && (value.contextualRoleSummary || value.roleContextEvaluation))
    ) {
      context.addIssue({
        code: "custom",
        message: "Feature version and contextual role contracts do not match",
      });
    }
    if (value.roleContextEvaluation) {
      if (
        [
          "2.6.0",
          "2.7.0",
          "2.8.0",
          "2.9.0",
          "2.10.0",
          "2.11.0",
          "2.12.0",
          "2.13.0",
          "2.14.0",
          "2.15.0",
          "2.16.0",
          "2.17.0",
          "2.18.0",
          "2.19.0",
          "2.20.0",
          "2.21.0",
          "2.22.0",
          "2.23.0",
          "2.24.0",
          "2.25.0",
          "2.26.0",
          "2.27.0",
          "2.28.0",
          "2.29.0",
          "2.30.0",
          "2.31.0",
          "2.32.0",
          "2.33.0",
          "2.34.0",
          "2.35.0",
          "2.36.0",
          "2.37.0",
          "2.38.0",
          "2.39.0",
          "2.40.0",
          "2.41.0",
          "2.42.0",
        ].includes(value.nodeVersion) !==
        (value.roleContextEvaluation.schemaVersion === "RoleContextEvaluation@2")
      ) {
        context.addIssue({
          code: "custom",
          message: "Feature node and scoped context evidence versions do not match",
        });
      }
      const signatures = (owners: { relationId: string; useKey: string }[]) =>
        owners.map((owner) => JSON.stringify([owner.relationId, owner.useKey])).sort();
      if (
        JSON.stringify(signatures(value.roleContextEvaluation.relationOwners)) !==
        JSON.stringify(signatures(value.attribution.roleOwnedSynergyRelations ?? []))
      ) {
        context.addIssue({
          code: "custom",
          message: "Feature attribution does not match contextual role benefit owners",
        });
      }
    }
  });
export type DeckFeatureVectorV2 = z.infer<typeof deckFeatureVectorV2Schema>;

export const upsideRangeDriverCodeSchema = z.enum([
  "fast-mana-clock-burst",
  "lethality-ceiling-headroom",
  "uncontested-engine-snowball",
  "modest-upside",
]);

export const downsideRangeDriverCodeSchema = z.enum([
  "mana-and-execution-friction",
  "commander-single-point-dependence",
  "external-hate-and-bottleneck",
  "defense-and-recovery-deficit",
  "modest-downside",
]);

/** Player-safe qualitative range drivers (zero internal weights, channel scores, or card-score figures). */
export const powerRangeDriversSchema = z.strictObject({
  framing: z.literal("structural-performance-envelope"),
  upside: z
    .array(
      z.strictObject({
        code: upsideRangeDriverCodeSchema,
        summary: text,
      }),
    )
    .min(1)
    .max(3),
  downside: z
    .array(
      z.strictObject({
        code: downsideRangeDriverCodeSchema,
        summary: text,
      }),
    )
    .min(1)
    .max(3),
});
export type PowerRangeDrivers = z.infer<typeof powerRangeDriversSchema>;

export const structuralIntervalBreakdownSchema = z.strictObject({
  policyVersion: z.literal("StructuralPerformanceEnvelope@1"),
  upsideChannels: z.strictObject({
    fastBurst: unitInterval,
    lethalityCeiling: unitInterval,
    engineSnowball: unitInterval,
  }),
  downsideChannels: z.strictObject({
    executionStability: unitInterval,
    commanderDependence: unitInterval,
    externalHate: unitInterval,
    defenseDeficit: unitInterval,
  }),
  disruptionMultiplier: unitInterval,
  goodstuffFloor: unitInterval,
  gyMechanismGate: unitInterval,
  explosiveFastManaCount: nonNegInt,
  maxNonCommanderFamilyShare: unitInterval,
  upsideMargin: z.number().nonnegative(),
  downsideMargin: z.number().nonnegative(),
});
export type StructuralIntervalBreakdown = z.infer<typeof structuralIntervalBreakdownSchema>;

export const powerEstimateV2Schema = z.strictObject({
  schemaVersion: z.literal("PowerEstimateV2@1"),
  nodeVersion: z.enum([
    "2.1.0",
    "2.2.0",
    "2.3.0",
    "2.4.0",
    "2.5.0",
    "2.6.0",
    "2.7.0",
    "2.8.0",
    "2.9.0",
    "2.10.0",
    "2.11.0",
    "2.12.0",
    "2.13.0",
    "3.0.0",
  ]),
  policyVersion: text,
  calibrationStatus: z.literal("uncalibrated"),
  mode: z.enum(["structural-with-card-baseline", "structural-only-degraded", "pure-structural"]),
  pointEstimate: score10,
  interval: z
    .strictObject({
      low: score10,
      high: score10,
      halfWidth: z.number().nonnegative(),
      upsideMargin: z.number().nonnegative().optional(),
      downsideMargin: z.number().nonnegative().optional(),
      intervalKind: z.enum(["evidence-symmetric", "structural-asymmetric"]).optional(),
    })
    .refine((i) => i.low <= i.high, "Power interval low must be <= high."),
  rangeDrivers: powerRangeDriversSchema.optional(),
  dimensions: z.strictObject({
    speed: score10,
    consistency: score10,
    interaction: score10,
    resilience: score10,
    winConditionQuality: score10,
    resourcePressure: score10,
  }),
  internalBreakdown: z.strictObject({
    visibility: z.literal("internal"),
    structuralComposite: score10,
    cardScoreBaselineWeightApplied: unitInterval,
    cardScoreBaseline10: score10.nullable(),
    halfWidthComponents: z.strictObject({
      base: z.number().nonnegative(),
      missingCardScores: z.number().nonnegative(),
      unresolvedClaims: z.number().nonnegative(),
      blindSpots: z.number().nonnegative(),
      baselineDivergence: z.number().nonnegative(),
    }),
    structuralInterval: structuralIntervalBreakdownSchema.optional(),
  }),
});
export type PowerEstimateV2 = z.infer<typeof powerEstimateV2Schema>;

export const bracketRuleHitSchema = z.strictObject({
  rule: z.enum([
    "game-changers-1-to-3",
    "game-changers-4-plus",
    "game-changers-4-to-6",
    "game-changers-7-plus",
    "permanent-fast-mana-1-to-3",
    "permanent-fast-mana-4-plus",
    "two-card-combo",
    "two-card-combo-early",
    "two-card-combo-late",
    "two-card-combo-window-unquantified",
    "two-card-combo-setup-early",
    "spellbook-combo-bracket-4",
    "spellbook-combo-bracket-3",
    "extra-turn",
    "extra-turn-chaining",
    "mass-land-denial",
    "cedh-metagame-profile",
    "player-intent-declared",
  ]),
  minimumBracket: bracketNumber,
  description: text,
  oracleIds: z.array(text),
  evidence: z.array(evidenceRefSchema),
});

export const bracketAssessmentV2Schema = z
  .strictObject({
    schemaVersion: z.literal("BracketAssessmentV2@1"),
    nodeVersion: z.enum(["2.1.0", "2.2.0", "2.3.0", "2.4.0", "2.5.0"]),
    bracketTimingEvidence: z
      .strictObject({
        policyVersion: z.literal("BracketReadinessEvidencePolicy@1"),
        readinessEvaluationHash: sha256Schema,
        ledgerHash: sha256Schema,
        scope: z.literal("conditional-setup-does-not-prove-execution"),
        conditionalSetupReferences: z.array(z.strictObject({ routeId: text, turn: positiveInt })),
        unquantifiedRouteIds: z.array(text),
      })
      .optional(),
    policyVersion: text,
    policySnapshotId: text,
    independentFromPowerScore: z.literal(true),
    floorBracket: bracketNumber,
    gameplayBracket: bracketNumber.optional(),
    recommendedBracket: bracketNumber,
    ruleFloorMismatchNote: z.string().nullable().optional(),
    gameChangerCount: nonNegInt,
    gameChangerOracleIds: z.array(text),
    permanentFastManaGameChangerCount: nonNegInt.optional(),
    permanentFastManaGameChangerOracleIds: z.array(text).optional(),
    activeTwoCardComboCount: nonNegInt,
    hits: z.array(bracketRuleHitSchema),
    playerIntent: playerIntentDeclarationSchema.nullable(),
    playerIntentNote: text.nullable(),
  })
  .refine(
    (value) =>
      (value.nodeVersion === "2.4.0") === Boolean(value.bracketTimingEvidence) &&
      (!value.hits.some(
        (hit) =>
          hit.rule === "two-card-combo-window-unquantified" ||
          hit.rule === "two-card-combo-setup-early",
      ) ||
        value.nodeVersion === "2.4.0"),
    "Bracket timing evidence and node version disagree",
  );
export type BracketAssessmentV2 = z.infer<typeof bracketAssessmentV2Schema>;

export const evidenceConfidenceAssessmentV2Schema = z
  .strictObject({
    calculationCoverage: calculationCoverageSchema.optional(),
    supportCoverage: conditionalSupportCoverageSchema.optional(),
    discoveredEngineDeltaNotes: z
      .array(
        z.strictObject({
          engineId: text,
          sourceKind: z.enum([
            "accepted-engine",
            "source-fact",
            "conditional-reachability",
            "deduplication",
            "policy-cap",
            "prerequisite-correction",
          ]),
          explanation: text,
          evaluationSnapshotHash: sha256Schema,
        }),
      )
      .optional(),
    schemaVersion: z.literal("EvidenceConfidenceAssessmentV2@1"),
    nodeVersion: z.enum([
      "2.1.0",
      "2.2.0",
      "2.3.0",
      "2.4.0",
      "2.5.0",
      "2.6.0",
      "2.7.0",
      "2.8.0",
      "2.9.0",
      "2.10.0",
      "2.11.0",
      "2.12.0",
      "2.13.0",
      "2.14.0",
      "2.15.0",
      "2.16.0",
      "2.17.0",
      "2.18.0",
      "2.19.0",
      "2.20.0",
      "2.21.0",
      "2.22.0",
      "2.23.0",
      "2.24.0",
      "2.25.0",
      "2.26.0",
      "2.27.0",
      "2.28.0",
      "2.29.0",
      "2.30.0",
      "2.31.0",
      "2.32.0",
      "2.33.0",
      "2.34.0",
      "2.35.0",
      "2.36.0",
      "2.37.0",
      "2.38.0",
      "2.39.0",
      "2.40.0",
      "2.41.0",
      "2.42.0",
    ]),
    policyVersion: text,
    calibrationStatus: z.literal("uncalibrated"),
    score: unitInterval,
    level: z.enum(["low", "medium", "high"]),
    components: z.strictObject({
      auditResolution: unitInterval,
      projectionCoverage: unitInterval,
      feasibilitySupport: unitInterval,
      cardScoreAvailability: unitInterval,
      perturbationStability: unitInterval,
    }),
    perturbationDeltas: z.array(
      z.strictObject({
        featureKey: text,
        deltaUp: z.number().finite(),
        deltaDown: z.number().finite(),
        maxAbsoluteShift: z.number().finite().nonnegative(),
      }),
    ),
    maxPowerShift: z.number().finite().nonnegative(),
    playerSummary: text.optional(),
    limitations: z.array(text),
  })
  .refine(
    (value) =>
      ["2.41.0", "2.42.0"].includes(value.nodeVersion) ||
      [
        "2.4.0",
        "2.5.0",
        "2.6.0",
        "2.7.0",
        "2.8.0",
        "2.9.0",
        "2.10.0",
        "2.11.0",
        "2.12.0",
        "2.13.0",
        "2.14.0",
        "2.15.0",
        "2.16.0",
        "2.17.0",
        "2.18.0",
        "2.19.0",
        "2.20.0",
        "2.21.0",
        "2.22.0",
        "2.23.0",
        "2.24.0",
        "2.25.0",
        "2.26.0",
        "2.27.0",
        "2.28.0",
        "2.29.0",
        "2.30.0",
        "2.31.0",
        "2.32.0",
        "2.33.0",
        "2.34.0",
        "2.35.0",
        "2.36.0",
        "2.37.0",
        "2.38.0",
        "2.39.0",
        "2.40.0",
      ].includes(value.nodeVersion) === Boolean(value.calculationCoverage),
    "Declared confidence version does not match required calculation coverage",
  )
  .refine(
    (value) =>
      [
        "2.19.0",
        "2.20.0",
        "2.21.0",
        "2.22.0",
        "2.23.0",
        "2.24.0",
        "2.25.0",
        "2.26.0",
        "2.27.0",
        "2.28.0",
        "2.29.0",
        "2.30.0",
        "2.31.0",
        "2.32.0",
        "2.33.0",
        "2.34.0",
        "2.35.0",
        "2.36.0",
        "2.37.0",
        "2.38.0",
        "2.39.0",
        "2.40.0",
      ].includes(value.nodeVersion) ||
      ["2.12.0", "2.13.0", "2.14.0", "2.15.0", "2.16.0", "2.17.0", "2.18.0"].includes(
        value.nodeVersion,
      ) === Boolean(value.supportCoverage),
    "Shared support coverage and confidence version disagree",
  );
export type EvidenceConfidenceAssessmentV2 = z.infer<typeof evidenceConfidenceAssessmentV2Schema>;

export const playerSafeDiscoveredEngineSummarySchema = z.strictObject({
  engineId: text,
  title: text,
  engineKind: discoveredEngineKindSchema,
  memberOracleIds: z.array(text).min(2).max(8),
  enablingConditions: z.array(text).min(1).max(8),
  payoffSummary: text,
  outletKind: engineOutletKindSchema,
  requiresSeparateWinOutlet: z.boolean(),
  interruptionPoints: z.array(text).min(1).max(8),
  reachabilitySummary: text,
  conditionalCaveat: text,
});
export type PlayerSafeDiscoveredEngineSummary = z.infer<
  typeof playerSafeDiscoveredEngineSummarySchema
>;

export const reviewEvaluationPublicSummarySchema = z.strictObject({
  schemaVersion: z.literal("ReviewEvaluationPublicSummary@1"),
  archetype: playerArchetypeSummarySchema.optional(),
  visibility: z.literal("player-safe"),
  snapshotHash: sha256Schema,
  deckName: text,
  commanders: z
    .array(z.strictObject({ oracleId: text, name: text }))
    .min(1)
    .max(2),
  calibrationStatus: z.literal("uncalibrated"),
  finalPlan: finalGamePlanSchema,
  acceptedDiscoveredEngines: z.array(playerSafeDiscoveredEngineSummarySchema).optional(),
  confirmedCombos: z.array(
    z.strictObject({
      routeId: text,
      components: z.array(text).min(1),
      feasibilityStatus: z.enum(["feasible", "conditional-feasible", "infeasible", "inactive"]),
      earliestViableTurn: positiveInt.nullable(),
      typicalViableTurn: positiveInt.nullable(),
    }),
  ),
  synergyThemes: z.array(
    z.strictObject({
      family: mechanismFamilyV2,
      targetOracleId: text,
      activeSupportCount: nonNegInt,
      absorbedIntoComboCount: nonNegInt,
    }),
  ),
  diagnostics: z.array(structuralDiagnosticSchema),
  powerAssessment: z.strictObject({
    calibrationStatus: z.literal("uncalibrated"),
    pointEstimate: score10,
    interval: z.strictObject({ low: score10, high: score10 }),
    rangeDrivers: powerRangeDriversSchema.optional(),
    dimensions: powerEstimateV2Schema.shape.dimensions,
  }),
  bracketAssessment: z.strictObject({
    policySnapshotId: text,
    floorBracket: bracketNumber,
    gameplayBracket: bracketNumber.optional(),
    recommendedBracket: bracketNumber,
    ruleFloorMismatchNote: z.string().nullable().optional(),
    gameChangerCount: nonNegInt,
    activeTwoCardComboCount: nonNegInt,
    hits: z.array(
      z.strictObject({
        rule: bracketRuleHitSchema.shape.rule,
        minimumBracket: bracketNumber,
        description: text,
        oracleIds: z.array(text),
      }),
    ),
    playerIntentNote: text.nullable(),
  }),
  evidenceConfidence: z.strictObject({
    calibrationStatus: z.literal("uncalibrated"),
    level: z.enum(["low", "medium", "high"]),
    score: unitInterval,
    playerSummary: text.optional(),
    limitations: z.array(text),
  }),
  versions: z.strictObject({
    workflowVersion: z.enum([
      "2.0.0",
      "2.1.0",
      "3.0.0",
      "4.0.0",
      "5.0.0",
      "6.0.0",
      "7.0.0",
      "8.0.0",
      "9.0.0",
      "10.0.0",
      "11.0.0",
      "12.0.0",
      "13.0.0",
      "14.0.0",
      "15.0.0",
      "16.0.0",
      "17.0.0",
      "18.0.0",
      "19.0.0",
      "20.0.0",
      "21.0.0",
      "22.0.0",
      "23.0.0",
      "24.0.0",
      "25.0.0",
      "26.0.0",
      "27.0.0",
      "28.0.0",
      "29.0.0",
      "30.0.0",
      "31.0.0",
      "32.0.0",
      "33.0.0",
      "34.0.0",
      "35.0.0",
      "36.0.0",
      "37.0.0",
      "38.0.0",
      "39.0.0",
      "40.0.0",
      "41.0.0",
      "43.0.0",
      "44.0.0",
      "45.0.0",
      "46.0.0",
    ]),
    reviewNodeVersion: z.enum(["3.1.0", "3.2.0", "3.3.0", "3.4.0", "3.5.0", "3.6.0"]),
    ledgerNodeVersion: z.enum(["4.1.0", "4.2.0", "4.3.0", "4.4.0", "4.5.0"]),
    feasibilityNodeVersion: z.enum([
      "1.1.0",
      "1.2.0",
      "1.3.0",
      "1.4.0",
      "1.5.0",
      "1.6.0",
      "1.7.0",
      "1.8.0",
      "1.9.0",
      "2.67.0",
      "2.68.0",
    ]),
    featureNodeVersion: z.enum([
      "2.1.0",
      "2.2.0",
      "2.3.0",
      "2.4.0",
      "2.5.0",
      "2.6.0",
      "2.7.0",
      "2.8.0",
      "2.9.0",
      "2.10.0",
      "2.11.0",
      "2.12.0",
      "2.13.0",
      "2.14.0",
      "2.15.0",
      "2.16.0",
      "2.17.0",
      "2.18.0",
      "2.19.0",
      "2.20.0",
      "2.21.0",
      "2.22.0",
      "2.23.0",
      "2.24.0",
      "2.25.0",
      "2.26.0",
      "2.27.0",
      "2.28.0",
      "2.29.0",
      "2.30.0",
      "2.31.0",
      "2.32.0",
      "2.33.0",
      "2.34.0",
      "2.35.0",
      "2.36.0",
      "2.37.0",
      "2.38.0",
      "2.39.0",
      "2.40.0",
      "2.41.0",
      "2.42.0",
      "2.43.0",
      "2.44.0",
    ]),
    powerNodeVersion: z.enum([
      "2.1.0",
      "2.2.0",
      "2.3.0",
      "2.4.0",
      "2.5.0",
      "2.6.0",
      "2.7.0",
      "2.8.0",
      "2.9.0",
      "2.10.0",
      "2.11.0",
      "2.12.0",
      "2.13.0",
      "3.0.0",
    ]),
    bracketNodeVersion: z.enum(["2.1.0", "2.2.0", "2.3.0", "2.4.0", "2.5.0"]),
    confidenceNodeVersion: z.enum([
      "2.1.0",
      "2.2.0",
      "2.3.0",
      "2.4.0",
      "2.5.0",
      "2.6.0",
      "2.7.0",
      "2.8.0",
      "2.9.0",
      "2.10.0",
      "2.11.0",
      "2.12.0",
      "2.13.0",
      "2.14.0",
      "2.15.0",
      "2.16.0",
      "2.17.0",
      "2.18.0",
      "2.19.0",
      "2.20.0",
      "2.21.0",
      "2.22.0",
      "2.23.0",
      "2.24.0",
      "2.25.0",
      "2.26.0",
      "2.27.0",
      "2.28.0",
      "2.29.0",
      "2.30.0",
      "2.31.0",
      "2.32.0",
      "2.33.0",
      "2.34.0",
      "2.35.0",
      "2.36.0",
      "2.37.0",
      "2.38.0",
      "2.39.0",
      "2.40.0",
      "2.41.0",
      "2.42.0",
    ]),
    reviewExecutionKind: z.enum(["agent-simulated-review", "offline-fixture", "provider-api"]),
    productionPublished: z.boolean(),
  }),
});
export type ReviewEvaluationPublicSummary = z.infer<typeof reviewEvaluationPublicSummarySchema>;

export const reviewEvaluationHandoffSchema = z.strictObject({
  schemaVersion: z.literal("ReviewEvaluationHandoff@1"),
  internal: z.strictObject({
    archetypeEvidence: z
      .strictObject({
        policyVersion: z.literal("FinalArchetypePolicy@1"),
        acceptedDedicatedPathIds: z.array(text),
        acceptedRouteFamilies: z.array(z.strictObject({ familyId: text, routeIds: z.array(text) })),
      })
      .optional(),
    visibility: z.literal("internal"),
    snapshotHash: sha256Schema,
    basicHandoffHash: sha256Schema,
    advancedHandoffHash: sha256Schema,
    cardScorePackageHash: sha256Schema.nullable(),
    reviewResult: onlineReviewResultV2Schema,
    finalLedger: finalLedgerV2Schema,
    jointFeasibility: jointFeasibilityReportSchema,
    featureVector: deckFeatureVectorV2Schema,
    powerEstimate: powerEstimateV2Schema,
    bracketAssessment: bracketAssessmentV2Schema,
    evidenceConfidence: evidenceConfidenceAssessmentV2Schema,
  }),
  publicSummary: reviewEvaluationPublicSummarySchema,
});
export type ReviewEvaluationHandoff = z.infer<typeof reviewEvaluationHandoffSchema>;

export const module3AlignedInputV1Schema = z.strictObject({
  schemaVersion: z.literal("Module3AlignedInput@1"),
  snapshotHash: sha256Schema,
  basicHandoffHash: sha256Schema,
  advancedHandoffHash: sha256Schema,
  cardScoresStatus: z.enum(["validated", "absent"]),
  cardScorePackageHash: sha256Schema.nullable(),
  basic: basicAnalysisHandoffV7Schema,
  advanced: advancedAnalysisHandoffV4Schema,
  policies: module3PolicyBundleSchema,
  reviewPackage: onlineReviewPackageV2Schema.nullable(),
  playerIntent: playerIntentDeclarationSchema.nullable(),
});
export const module3AlignedInputV2Schema = module3AlignedInputV1Schema.extend({
  schemaVersion: z.literal("Module3AlignedInput@2"),
  basic: basicAnalysisHandoffV9Schema,
});
export const module3AlignedInputV3Schema = module3AlignedInputV1Schema.extend({
  schemaVersion: z.literal("Module3AlignedInput@3"),
  basic: z.union([basicAnalysisHandoffV7Schema, basicAnalysisHandoffV9Schema]),
  advanced: advancedAnalysisHandoffV6Schema,
});
export const module3AlignedInputSchema = z.union([
  module3AlignedInputV1Schema,
  module3AlignedInputV2Schema,
  module3AlignedInputV3Schema,
]);
export type Module3AlignedInput = z.infer<typeof module3AlignedInputSchema>;
