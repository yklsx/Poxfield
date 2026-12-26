import { assessBracketV2 } from "./evaluation/bracket-policy-v2";
import { assessEvidenceConfidenceV2 } from "./evaluation/evidence-confidence-v2";
import {
  createD14SampledReadinessNode,
  createD14SupportReadinessNode,
} from "./feasibility/d14-window-node";
import type {
  PinnedRulesReference,
  CompactArtifactReader,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
import { classifyFinalDeckArchetype } from "./audit/archetype-finalization";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { aggregateDeckFeaturesV2 } from "./evaluation/feature-aggregate-v2";
import { analyzeJointFeasibility } from "./feasibility/joint-feasibility";
import type { NodeManifest } from "@/lib/workflow/contracts";
import { projectPlayerSafeDiscoveredEngines } from "./audit/discovered-engine-evaluation";
import {
  reviewEvaluationHandoffSchema,
  reviewEvaluationPublicSummarySchema,
  type BracketAssessmentV2,
  type DeckFeatureVectorV2,
  type EvidenceConfidenceAssessmentV2,
  type FinalLedgerV2,
  type JointFeasibilityReport,
  type Module3AlignedInput,
  type OnlineReviewResultV2,
  type PowerEstimateV2,
  type ReviewEvaluationHandoff,
  type ReviewEvaluationPublicSummary,
} from "./contracts";

export const M3_HANDOFF_V1_VERSION = "1.1.0";

export const M3_HANDOFF_V1_MANIFEST: NodeManifest = {
  nodeId: "M3-HANDOFF",
  version: M3_HANDOFF_V1_VERSION,
  kind: "deterministic",
  responsibility:
    "Assemble ReviewEvaluationHandoff@1 separating visibility=internal full audit bundle from strictly player-safe ReviewEvaluationPublicSummary@1 with cross-node alignment and zero card-score/weight/edge-score/DTO leakage.",
  inputSchema:
    "Module3AlignedInput@1 + OnlineReviewResultV2@1 + FinalLedgerV2@1 + JointFeasibilityReport@1 + DeckFeatureVector@2 + PowerEstimateV2@1 + BracketAssessmentV2@1 + EvidenceConfidenceAssessmentV2@1",
  outputSchema: "ReviewEvaluationHandoff@1",
  dependencies: ["M3-INPUT", "A-31", "A-32", "D-14", "R-40", "R-41", "R-42", "R-43"],
  cachePolicy: "snapshot-hash + audit-hash + ledger-hash + node-version",
  timeoutMs: 10_000,
  failurePolicy: "abort-workflow",
  owner: "review-and-evaluation",
};

/**
 * Forbidden keys that MUST NEVER appear anywhere inside ReviewEvaluationPublicSummary@1 (or Module 4 reports).
 * Enforces owner constraint: players never see card scores, category subtotals, weighted base scores,
 * synergy edge scores/credits, weights, raw intermediate node DTOs, or internal audit credentials.
 */
export const FORBIDDEN_PUBLIC_SUMMARY_KEYS = new Set([
  "discoveredEngineAttribution",
  "discoveredEngineFeasibilities",
  "discoveredEngineAuditTrail",
  "comboPrerequisiteCorrections",
  "appliedPrerequisiteCorrections",
  "batchAuditSummary",
  "bindingRecord",
  "anomalySignals",
  "rawResponseSha256",
  "rawResponseText",
  "cappedSynergyCoreDelta",
  "cappedCommanderShareDelta",
  "rawIncrementalCredit",
  "sharedResourceDeduction",
  "perEngineCap",
  "deckTotalCap",
  "commanderShareCap",
  "reproducibleSeed",
  "samplingErrorMargin",
  "auditStatementHash",
  "discoveredEngineDeltaNotes",
  "fastManaWeightedScore",
  "effectiveCurveMv",
  "weightedTrueTutorUnits",
  "stackLockUnits",
  "effectiveComboPotency",
  "preStretchComposite",
  "archetypeCoupling",
  "speedWinCoupling",
  "controlCoupling",
  "subFactors",
  "outletMultiplier",
  "batchPlanHash",
  "crossBatchResolutions",
  "numericRoleEvaluation",
  "provisionalRoleEvaluations",
  "effectiveContributions",
  "excludedContributions",
  "requestedChannel",
  "sourceFactHash",
  "verifiedMechanismEvidence",
  "closeoutReferences",
  "closeoutBindingHash",
  "generalBreadth",
  "selectedCardHandRetention",
  "firstEquipMana",
  "repeatEquipPerNewBody",
  "topSelectionReceipts",
  "topSelectionResolutions",
  "topSelectionSources",
  "topSelectionPolicy",
  "BoundTopSelectionProgram",
  "BoundTopSelectionPolicy",
  "stageEncoding",
  "effectiveSubtypesByOracle",
  "BasicStageEncoding",
  "EffectiveSubtypeEntries",
  "executionWorkflow",
  "reusableSupport",
  "reusableWindows",
  "reviewExecution",
  "reportExecution",
  "reusableReviewHandoff",
  "reusableReportHandoff",
  "windowExecutions",
  "reusableReadiness",
  "D14ReusableReadinessReport",
  "maximumObservedNodes",
  "observedNodes",
  "executionHash",
  "evaluationInputHash",
  "ProtectionAttachmentProjectionPolicy",
  "protectionAttachmentReferences",
  "physicalProtectionCounters",
  "physicalProtectionHexproofUntilTurn",
  "protectionAttachments",
  "protectionPreparationHistory",
  "equipmentProtectionPolicy",
  "equipmentCompanionSources",
  "equipmentProtectionBindingHash",
  "equipmentProtectionSources",
  "equipmentProtectionReceipt",
  "selectionAccessWindows",
  "selectionSources",
  "selectionAccessPolicy",
  "selectionBottomPhysicalIds",
  "selectionUseReceipts",
  "selectionResolutions",
  "knownBottom",
  "BoundSelectionAccessProgram",
  "BoundSelectionUseReceipt",
  "handFilteringBenefitOwnership",
  "retainedUnits",
  "ownerChannel",
  "ownedHandFilteringUnits",
  "ownedResourceAvailabilityScore",
  "handUnits",
  "totalUnits",
  "eventKey",
  "ownershipHash",
  "modeObjectiveUnits",
  "availabilityScore",
  "effectiveUnits",
  "attachmentSources",
  "attachmentDrawSources",
  "attachmentDrawPolicy",
  "attachmentDrawReceipt",
  "scheduledSources",
  "scheduledDrawSources",
  "scheduledDrawPolicy",
  "scheduledDrawHistory",
  "scheduledHistoryTurn",
  "scheduledFiredTurn",
  "scheduledFiredEvents",
  "scheduledDrawReceipt",
  "scheduledPhase",
  "drawChoiceReferences",
  "perCardChoiceReference",
  "scheduledStepReference",
  "drawnThisTurn",
  "lifePerKeptCard",
  "meanLifeFactor",
  "meanWeightedHandNet",
  "lifePerUse",
  "naturalDrawsBeforeEachTrigger",
  "selectionBenefitOwner",
  "PerCardDrawChoiceContract",
  "modalSelectionWindows",
  "modalSelectionReceipts",
  "modalResolutions",
  "modalChoice",
  "selectedOptionLines",
  "chosenX",
  "graveyardTargets",
  "outsideDeclaredPolicyLines",
  "additionalTutorWindows",
  "additionalTutorSources",
  "additionalTutorPolicy",
  "ordinaryTutorPolicy",
  "additionalTutorSource",
  "physicalSlotBounds",
  "paymentProgress",
  "componentSources",
  "componentModel",
  "componentPolicy",
  "inactiveAbilityDefinitionIds",
  "componentSupportModel",
  "componentWindows",
  "sharedSupportModel",
  "physicalSupportWindows",
  "physicalSupportPolicy",
  "physicalSupportBindings",
  "remainingFramePolicy",
  "inspectionPolicyHash",
  "physicalRecoveryWindows",
  "physicalRecoveryPolicy",
  "physicalRecoveryBindings",
  "recoveryModel",
  "startupPaymentHash",
  "restartFrameHash",
  "startingFrameClassPolicy",
  "startingFramePredicates",
  "startingFrameWindows",
  "startingFrameModel",
  "startupProgressPolicy",
  "startingFrames",
  "startingFrameBindings",
  "startingFramePolicy",
  "startingFrameOracleId",
  "drawTriggerOpportunities",
  "opportunityReference",
  "DrawTriggerOpportunityContract",
  "drawPaymentScopes",
  "paymentScope",
  "instructionLocators",
  "DrawTriggerPaymentScopeContract",
  "permanentTutorWindows",
  "permanentTutorSources",
  "permanentTutorPolicy",
  "permanentTutorSource",
  "permanentTutorTargets",
  "permanentTutorDiscard",
  "commanderCasts",
  "discardCandidates",
  "discardCost",
  "activationManaCosts",
  "tapSource",
  "sacrificeSource",
  "qualifiedQuantity",
  "conditionalReveal",
  "entryCounting",
  "boundedTutorGrammar",
  "convokePayments",
  "chosenX",
  "paysFor",
  "resolvesSpell",
  "dynamicTutorSources",
  "dynamicTutorPolicy",
  "dynamicTutorModel",
  "targetRule",
  "sacrificeQueryKey",
  "tutorContinuousEffects",
  "entryEffectsResolved",
  "shuffleEvents",
  "sacrificePhysicalId",
  "sacrificeDestination",
  "entryChoice",
  "returnPhysicalId",
  "searchZones",
  "creaturePhysicalIds",
  "powerDelta",
  "toughnessDelta",
  "dynamicTutors",
  "dynamicEntryReceipts",
  "dynamicEntryOracleIds",
  "entryProgramHash",
  "dynamicProposalPolicy",
  "sourceAction",
  "policyEvaluation",
  "deferredPolicyEvaluation",
  "sampledChanceDemand",
  "chanceSuccessorsDeclared",
  "chanceSuccessorsRealized",
  "chanceClassPolicy",
  "precisionPlan",
  "requiredSamples",
  "guaranteedSamplingError",
  "maximumSamplingError",
  "maximumEventFamilies",
  "maximumSamples",
  "trialBlockSize",
  "tutorGrammarV2",
  "tutorModel",
  "tutorSources",
  "tutorPolicy",
  "tutorEligibility",
  "candidateOracleIds",
  "programHash",
  "supportReadiness",
  "supportCoverage",
  "sourceReportHash",
  "sourceInputHash",
  "selectionHash",
  "scenarioKinds",
  "windowCount",
  "eventCount",
  "opponentFrequency",
  "routeExecution",
  "supportScenarios",
  "eventBindings",
  "familyEventId",
  "targetPhysicalId",
  "sourcePhysicalId",
  "castingPaymentPolicyVersion",
  "permissionPaymentPolicyHash",
  "withoutManaCost",
  "spendAsAnyColor",
  "effectiveCostExpressions",
  "additionalManaCosts",
  "minimumPermissionUses",
  "useOrder",
  "knownTopCount",
  "maximumReplayCalls",
  "maximumActions",
  "actionHorizonReached",
  "chanceEquivalence",
  "permissionWindows",
  "permissionUseCounts",
  "permissionSources",
  "permissionModel",
  "consumedPhysicalIds",
  "expiresTurn",
  "resourceAccessGrants",
  "resourcePermissionSequence",
  "permissionGrantId",
  "sourceModeReceipt",
  "manaSpendingPermission",
  "permissionDeadline",
  "grantedPhysicalIds",
  "exiledPhysicalIds",
  "sourceBeforeHash",
  "stateAfterHash",
  "projectionPolicyHash",
  "nominalExileCount",
  "nominalGrantCount",
  "usedPhysicalIds",
  "permissionUseTrace",
  "sourcePhysicalId",
  "filteringRolePolicyVersion",
  "sampledReadiness",
  "sourceModelHash",
  "projectionHash",
  "coverageScope",
  "perWindowMaximumTransitions",
  "perWindowMaximumCompilerOperations",
  "seedIdentity",
  "completedSamples",
  "intervalMethod",
  "intervalNumericalPadding",
  "maximumSamplingError",
  "optimizationGap",
  "modelSimplificationGap",
  "chanceSteps",
  "decisionSteps",
  "counterDraws",
  "compilerStatistics",
  "peakAllocatedStates",
  "peakExpandedStates",
  "totalCompilerOperations",
  "maximumTotalCompilerOperations",
  "maximumTransitions",
  "sampleCount",
  "sourcePolicy",
  "manaSourcePolicy",
  "successes",
  "referenceWindowSources",
  "windowContextHash",
  "topLibraryConsumption",
  "tailIntervals",
  "usesAtLeast",
  "meanInterval",
  "topLibraryAccessModes",
  "accessPattern",
  "maximumUsesPerResolution",
  "lookLocators",
  "paymentQuantityRefs",
  "topLibraryStatus",
  "topLibraryReasons",
  "resourceAccessReference",
  "resourceConsumption",
  "resourceRolePolicyVersion",
  "resourceNetOpportunityUnits",
  "resourceVelocityOpportunityUnits",
  "resourceEngineOpportunityUnits",
  "combinedResourceAvailabilityScore",
  "combinedResourcePressureScore",
  "netUnits",
  "velocityUnits",
  "engineUnits",
  "meanUses",
  "referenceTurn",
  "quantifiedUses",
  "unquantifiedUses",
  "referenceBounds",
  "lowerMeanUses",
  "upperMeanUses",
  "omittedTargetOracleIds",
  "referenceFactor",
  "sharedExpenseFactor",
  "referenceDraws",
  "referencePlayers",
  "intrinsicBaseEffectiveness",
  "netFactor",
  "velocityFactor",
  "engineFactor",
  "resourceAccessModes",
  "nominalCardsExiled",
  "nominalAccessibleCards",
  "cardinalityStatus",
  "perPlayerMaximum",
  "playerScope",
  "castingPayment",
  "paymentLocators",
  "selectionLocators",
  "sourceLocators",
  "quantityRefs",
  "selectorRefs",
  "timingPermission",
  "runtimePrerequisites",
  "conditionStatements",
  "conditionRefs",
  "costRefs",
  "eventRefs",
  "permissionStatement",
  "functionScope",
  "roleModeAllocation",
  "potentialUseKeys",
  "selectedUseKeys",
  "inactiveUseKeys",
  "unquantifiedUses",
  "contributionsHash",
  "headerEvidenceId",
  "optionLines",
  "selectedOptionLines",
  "conditionalExpansion",
  "consumedChannels",
  "numericConsumptionPolicy",
  "modeAllocationPolicy",
  "basisHash",
  "policyHash",
  "stageAllocations",
  "allocatedStates",
  "completedStates",
  "completedEdges",
  "resourceClosureCache",
  "sourceZones",
  "storedShapes",
  "activationPartialOrder",
  "actionEligibility",
  "paymentPrecheck",
  "slotMatchingCache",
  "resourceFrontier",
  "totalManaAcquisitionBound",
  "pendingObservationPrune",
  "reviewedJointWindows",
  "reviewedContext",
  "reviewedContextHash",
  "ledgerBodyHash",
  "ledgerContentHash",
  "verifierPolicyHash",
  "readinessCalculation",
  "roleContextEvidence",
  "contextEvidenceHash",
  "pendingSourceIds",
  "contributionOwner",
  "contextualRoleSummary",
  "roleContextEvaluation",
  "incrementPerCopy",
  "intrinsicBaseEffectiveness",
  "contextualBaseEffectiveness",
  "commanderAffinity",
  "planAlignment",
  "commanderRelationIds",
  "contextPlanClaimIds",
  "relationOwners",
  "roleOwnedSynergyRelations",
  "roleOwnedRelations",
  "useKey",
  "commanderWeight",
  "planWeight",
  "multiplierCap",
  "unquantifiedContexts",
  "pendingContextSourceIds",
  "contextReasonCodes",
  "roleAbilityScopes",
  "roleScopeRefinements",
  "abilityScopePolicyHash",
  "scopeRefinements",
  "scopeId",
  "abilityPointer",
  "abilityHash",
  "roleModeInputHash",
  "instructionPointers",
  "eligibleForRefinement",
  "lineEvidenceIds",
  "originalPointer",
  "resolvedPointer",
  "readinessPrograms",
  "knownComboInputHash",
  "eventFamilies",
  "auxiliaryEventIds",
  "memberEventIds",
  "requirementHashes",
  "startupPayment",
  "sourceZoneCodes",
  "commanderRequired",
  "zoneStates",
  "statementHash",
  "sourceProcedure",
  "manaEquivalence",
  "cacheDependencies",
  "contentDependencies",
  "contentHashes",
  "beneficiaryQualifier",
  "physicalId",
  "physicalIds",
  "knownPhysicalIds",
  "newDistinctObservations",
  "handNet",
  "profileHash",
  "semanticKey",
  "programHash",
  "programHashes",
  "compilerInputHash",
  "graphHash",
  "compilerVersion",
  "compilerOperations",
  "cardClasses",
  "unobservedByClass",
  "objectiveProbability",
  "routeProbabilities",
  "remainingMana",
  "actionDetails",
  "manaPrograms",
  "manaBehavior",
  "permanentResources",
  "landsPlayedThisTurn",
  "controllerSinceTurn",
  "enteredTurn",
  "pendingNaturalDraws",
  "discardedClasses",
  "factRefs",
  "excludedAlternatives",
  "sourceClass",
  "deploymentCost",
  "costStrings",
  "production",
  "manaCosts",
  "manaSources",
  "turnWindow",
  "drawRule",
  "readyToTap",
  "permanents",
  "sourceKind",
  "modeId",
  "factHash",
  "selectedRulesHash",
  "sourceSha256",
  "jointWindows",
  "actionCatalog",
  "modeledEventIds",
  "sharedTimeline",
  "rulesVerdict",
  "requirementHash",
  "declaredBudget",
  "executionProbability",
  "executionStatus",
  "selectedForExecution",
  "calculationResults",
  "paymentDefinitionId",
  "paymentAbilityPointer",
  "alternativeDefinitionId",
  "declaredZones",
  "scenarioLabel",
  "calculationCoverage",
  "roleCoverage",
  "quantificationCoverage",
  "expectedUseCount",
  "quantifiedUseCount",
  "unquantifiedUseCount",
  "expectedProbeCount",
  "unsupportedProbeCount",
  "evaluatedProbeCount",
  "positiveProbeCount",
  "negativeProbeCount",
  "intrinsicProjectionCoverage",
  "protectionModes",
  "coveredThreats",
  "requiredContext",
  "setupAssumptions",
  "canBeUsedInResponse",
  "protectsWhilePresent",
  "transferMana",
  "transferTiming",
  "transferDefinitionId",
  "expiresAt",
  "inhibitsControllerTargeting",
  "alternativePaymentRefs",
  "activationPayments",
  "linkedReturnRefs",
  "resolutionReplacements",
  "exileOtherCardsPerUse",
  "exileOtherCards",
  "targetCosts",
  "sourceExpires",
  "perTurnRule",
  "fitsReferenceBudget",
  "referenceUnknownTargetCopies",
  "referenceGross",
  "referenceScope",
  "firstUseManaRequirement",
  "battlefieldLandCount",
  "handLandCount",
  "untapManaCost",
  "eligibleCopies",
  "nonlandCopies",
  "excludedSourceCopies",
  "potentiallyAffectedCopies",
  "contributionOwner",
  "targetPoolBindings",
  "queryPointer",
  "conditionalSetupReferences",
  "bracketTimingEvidence",
  "readinessEvaluationHash",
  "unquantifiedRouteIds",
  "readinessConsumption",
  "planAvailabilityReferenceScore",
  "planAvailabilityScore",
  "availabilityScore",
  "referenceGrade",
  "supportReferenceGrade",
  "valueFactor",
  "samplingBounds",
  "samplingBoundsScope",
  "evaluationHash",
  "sampledReportHash",
  "supportReportHash",
  "comboReferenceTurn",
  "planReferenceTurn",
  "conditionalRemovalReference",
  "conditionalRoleReferences",
  "conditionalInteractionModes",
  "quantityBindings",
  "lifeAfterPayment",
  "lifePaid",
  "manaPaid",
  "chosenSymbol",
  "chosenValue",
  "availableLife",
  "availableMana",
  "sourceModeId",
  "recursionTargetReference",
  "conditionalRemoval",
  "lifecycleRoleModes",
  "lifecycleRoles",
  "lifecycle",
  "referenceAssumptions",
  "targetPayment",
  "referenceFeasibleTargetCopies",
  "minimumDistinctGraveyardCards",
  "referenceManaBudget",
  "reductionCoverage",
  "eligibleManaSources",
  "contributionOwner",
  "printed-card-exposure",
  "netOnDeployment",
  "nextTurnMainPhase",
  "paybackTurns",
  "stackInteractionModes",
  "stackInteractionPolicy",
  "stackInteractions",
  "counterKind",
  "alternativePayments",
  "minimumTaxQuality",
  "taxReference",
  "interactionModes",
  "paymentEvidenceIds",
  "scopeFactor",
  "qualityFactor",
  "wipeExposure",
  "potentialMatchedCopies",
  "unknownCopies",
  "usesSourceCard",
  "selectionDepth",
  "selectionStatement",
  "additionalCostCardsFromHand",
  "resolutionCardsFromHand",
  "minimumOtherHandCards",
  "handExpenseRefs",
  "handAccountingStatus",
  "handAccountingReasons",
  "postDrawSelectionDepth",
  "drawAccessModes",
  "deploymentCardsFromHand",
  "activationCardsFromHand",
  "firstResolutionHandNet",
  "perResolutionHandNet",
  "supportWindowAnalysis",
  "declaredMana",
  "declaredLife",
  "accessEventAnalysis",
  "naturalSourceUnion",
  "eligibleTutorSourceUnion",
  "roleEffectiveness",
  "archetypeEvidence",
  "accessCoverage",
  "readinessDiscount",
  "slotPolicyVersion",
  "tutorPolicyVersion",
  "acquisitionBounds",
  "roleSummary",
  "effectiveDrawEngineUnits",
  "handReplenishmentUnits",
  "filteringUnits",
  "resourceAccessUnits",
  "sustainedRampUnits",
  "burstRampUnits",
  "graveyardRecoveryUnits",
  "repeatableDrawUnits",
  "interactionUnits",
  "tutorRecoveryWeight",
  "conditionalContributions",
  "searchPoolInterpretation",
  "interpretationVersion",
  "tutorUseFacts",
  "destinationBindings",
  "activationPayments",
  "additionalCastingPayments",
  "resolutionObligations",
  "castingManaStatus",
  "activationManaStatus",
  "drawTriggerFactors",
  "factorId",
  "triggerReferences",
  "conditionReferences",
  "maximumTriggersPerTurn",
  "standardTurnStepOpportunities",
  "eventOrdinal",
  "ordinalScope",
  "unconditionalTriggersPerTurn",
  "opponentPayment",
  "lifeLossPerTrigger",
  "maintenanceObligations",
  "cadenceFactor",
  "conditionFactor",
  "lifeFactor",
  "maintenanceFactor",
  "qualityFactor",
  "drawScaling",
  "drawScalingReferences",
  "referenceId",
  "sourceInputHash",
  "declaredOwnTurnUses",
  "completedUses",
  "totalHandNet",
  "meanReferenceHandNet",
  "lifeReferenceFactor",
  "pendingNextUpkeepLifeLoss",
  "unconditionalExpectedCards",
  "sourceHandExpense",
  "upkeepLifeLost",
  "activationLifePaid",
  "drawEvidenceIds",
  "obligationEvidenceIds",
  "costReductionCoverage",
  "roleUseFactors",
  "additionalRoleFacts",
  "manaRolePolicyVersion",
  "fixedManaModes",
  "productionKind",
  "producedColors",
  "grossMana",
  "activationMana",
  "deploymentMana",
  "netPerUse",
  "tutorCoverage",
  "effectiveTutorContributions",
  "searchBinding",
  "queryPointer",
  "netOnDeployment",
  "nextTurnMainPhase",
  "paybackTurns",
  "baseEffectiveness",
  "contextualEffectiveness",
  "effectiveRoleUnits",
  "handReplenishmentAdequacy",
  "velocityFilteringScore",
  "effectiveTutorUnits",
  "sustainedRampDensity",
  "explosiveBurstDensity",
  "cardScores",
  "cardScoreLinks",
  "cardScorePackageHash",
  "scorePackageHash",
  "internalCardScoreBaseline",
  "cardScoreBaseline10",
  "cardScoreBaselineWeightApplied",
  "weightedTotal",
  "weightedAverage10",
  "weightedContribution",
  "rawContribution",
  "rawAverage",
  "rawTotal",
  "landRaw",
  "nonlandRaw",
  "commanderRaw",
  "dimensionWeights",
  "reliabilityWeights",
  "internalBreakdown",
  "structuralComposite",
  "halfWidthComponents",
  "structuralInterval",
  "upsideChannels",
  "downsideChannels",
  "disruptionMultiplier",
  "goodstuffFloor",
  "gyMechanismGate",
  "explosiveFastManaCount",
  "maxNonCommanderFamilyShare",
  "blindSpots",
  "baselineDivergence",
  "candidateScore",
  "candidatePenalty",
  "scoreBreakdown",
  "scoringPolicyVersion",
  "featureScoreBreakdown",
  "baseScore",
  "escortMultiplier",
  "helperPayoffScore",
  "unscoredFeatures",
  "dedupedFamilyCount",
  "matchedFeatures",
  "reliabilityWeightedCredit",
  "effectiveContribution",
  "rawValue",
  "overlapMultiplier",
  "activeSynergyCredit",
  "antiSynergyPenalty",
  "netSynergyScore",
  "auditHash",
  "ledgerHash",
  "catalogHash",
  "requestPacketHash",
  "perturbationDeltas",
  "reviewResult",
  "finalLedger",
  "featureVector",
]);

/**
 * Deeply verify that a serialized player-safe object contains zero forbidden internal keys.
 */
export function assertPlayerSafeProjection(value: unknown, currentPath = "$"): void {
  if (typeof value === "string") {
    const internalSchema =
      /\b(?:BoundTopSelectionProgram|BoundTopSelectionPolicy|BasicStageEncoding|EffectiveSubtypeEntries|ReusableReviewHandoff|ReusableReportHandoff|D14ReusableWindowBundle|D14ReusableSupportReport|D14ReusableReadinessReport|SharedPolicyKernelExecution|ProtectionAttachmentProjectionPolicy|BoundTargetedCounterProtection(?:Program|Policy)|BoundEquipmentProtection(?:Program|Receipt|Policy)|HandFilteringBenefit(?:Ownership|Policy)|BoundAttachmentDraw(?:Program|Receipt|Policy)|BoundScheduledDraw(?:Program|Receipt|Policy)|BoundPerCardDraw(?:Program|Resolution)|PerCardDrawChoice(?:Reference|Policy)|DrawTriggerOpportunityPolicy|SearchPoolInterpretation|TutorUseFacts|DrawTriggerFactors|DrawScalingReference|BracketReadinessEvidencePolicy|ReadinessValue(?:Evaluation|Policy|Input)|ConditionalRemovalReference|LifecycleRoleMode|RoleUseCoverage|StackInteractionMode|RoleEffectivenessPolicy|JointFeasibilityReport|D14TutorSupportReadinessPolicy|D14TutorProjectionPolicy|BoundSelection(?:AccessProgram|AccessPolicy|UseReceipt)|BoundAdditionalTutor(?:Program|Policy|Resolution)|BoundTutor(?:Program|Resolution|StatePolicy)|BoundPermanentTutor(?:Program|Resolution|Policy)|BoundConvokePayment(?:Program|Policy)?|BoundDynamicTutor(?:Program|Policy|Resolution|Continuation|ExecutionPolicy|EntryProgram|Characteristics)|DynamicTutorProposalPolicy|BoundComponent(?:Program|Deployment|DeploymentPolicy|ExecutionPolicy)|ComboStartingFrame(?:Resolution|Policy)|ComboRemainingFramePolicy|BoundPhysicalSupport(?:Window|Policy)|BoundPhysicalRecovery(?:Window|Policy)|BoundSupportOperationPolicy|D14ComponentSupportPolicy|D14PhysicalResponseSupportPolicy|D14PhysicalRecoverySupportPolicy|SharedSupportTransitionPolicy|ConditionalSupportReadiness|D14SupportSelection|OrderedLibraryBudgetReference|OrderedLibraryCostPolicy|TopLibraryAccessMode|TopLibraryAccessProjectionPolicy|RoleEvidence|ResourceAccessReferenceEvaluation|RoleResourceAccessReferencePolicy|FiniteAccessBudgetExpectation|SourceBoundPermissionTurnPolicy|D14SampledReadinessPolicy|SourceTurnDecisionWitness|SourceBoundTurnAccess(?:Model|PermissionKernel|TutorKernel|PermanentTutorKernel|StartingFrameKernel|ComponentKernel|PhysicalSupportKernel|PhysicalRecoveryKernel)|SourceObservedProgressPolicy|deferred-observed-ranking|sampled-chance-demand|supported-predicates-without-dynamic|PermissionCastingPayment|BoundManaResolution|ResourceAccessGrant(?:Program|Resolution)|PolicySamplingBudget(?:Policy|Plan|Input)|ResourcePermissionGrant(?:Policy)?|ResourcePermissionSequence|ResourcePermissionPolicy(?:Model|Kernel|Witness)|ResourcePermissionObservedPolicy|D14SamplingSelection|SeededPolicyEstimate|SourceBoundTurnPolicyEstimate|ResourceAccessMode|BasicExtractedStageV2)@\d+\b/;
    const serializedKey = [...value.matchAll(/"([^"\\]+)"\s*:/g)].find((match) =>
      FORBIDDEN_PUBLIC_SUMMARY_KEYS.has(match[1]),
    );
    if (internalSchema.test(value) || serializedKey || /"confidenceLevel"\s*:\s*-?\d/.test(value)) {
      throw new Error(
        `Player-safe privacy boundary violation: serialized internal data found at ${currentPath}.`,
      );
    }
    return;
  }
  if (value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertPlayerSafeProjection(item, `${currentPath}[${index}]`));
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (
      FORBIDDEN_PUBLIC_SUMMARY_KEYS.has(key) ||
      (key === "confidenceLevel" && typeof child === "number")
    ) {
      throw new Error(
        `Player-safe privacy boundary violation: forbidden internal key "${key}" found at ${currentPath}.${key}.`,
      );
    }
    assertPlayerSafeProjection(child, `${currentPath}.${key}`);
  }
}

export function buildReviewEvaluationHandoff(params: {
  sampledValidation?: {
    reference: PinnedRulesReference;
    reader: CompactArtifactReader;
    selection: unknown;
  };
  supportValidation?: {
    reference: PinnedRulesReference;
    reader: CompactArtifactReader;
    selection: import("zod").infer<
      typeof import("./feasibility/d14-sampled-contracts").d14SupportSelectionSchema
    >;
  };
  supportReadiness?: import("zod").infer<
    typeof import("./feasibility/d14-sampled-contracts").conditionalSupportReadinessSchema
  >;
  alignedInput: Module3AlignedInput;
  reviewResult: OnlineReviewResultV2;
  finalLedger: FinalLedgerV2;
  jointFeasibility: JointFeasibilityReport;
  featureVector: DeckFeatureVectorV2;
  powerEstimate: PowerEstimateV2;
  bracketAssessment: BracketAssessmentV2;
  evidenceConfidence: EvidenceConfidenceAssessmentV2;
}): ReviewEvaluationHandoff {
  const {
    alignedInput,
    reviewResult,
    finalLedger,
    jointFeasibility,
    featureVector,
    powerEstimate,
    bracketAssessment,
    evidenceConfidence,
  } = params;

  if (featureVector.sampledReadiness) {
    if (!params.sampledValidation)
      throw new Error("Sampled handoff requires an explicit source validation context");
    const selected = params.sampledValidation;
    createD14SampledReadinessNode({ ...selected, sampling: selected.selection }).validateOutput!(
      {
        basic: alignedInput.basic,
        advanced: alignedInput.advanced,
        finalLedger,
        ruleReference: selected.reference,
      },
      { sampledReadiness: featureVector.sampledReadiness },
    );
  }
  if (featureVector.supportReadiness) {
    const selected = params.supportValidation;
    if (
      !selected ||
      !params.supportReadiness ||
      hash(params.supportReadiness) !== hash(featureVector.supportReadiness)
    )
      throw new Error(
        "Shared support handoff requires its explicit selected result and source validation context",
      );
    createD14SupportReadinessNode({
      ...selected,
      sampling: selected.selection.sampling,
      ...(selected.selection.schemaVersion === "D14SupportSelection@6" ||
      selected.selection.schemaVersion === "D14SupportSelection@7" ||
      selected.selection.schemaVersion === "D14SupportSelection@8" ||
      selected.selection.schemaVersion === "D14SupportSelection@9" ||
      selected.selection.schemaVersion === "D14SupportSelection@10" ||
      selected.selection.schemaVersion === "D14SupportSelection@11" ||
      selected.selection.schemaVersion === "D14SupportSelection@12" ||
      selected.selection.schemaVersion === "D14SupportSelection@13" ||
      selected.selection.schemaVersion === "D14SupportSelection@14" ||
      selected.selection.schemaVersion === "D14SupportSelection@15" ||
      selected.selection.schemaVersion === "D14SupportSelection@16" ||
      selected.selection.schemaVersion === "D14SupportSelection@17" ||
      selected.selection.schemaVersion === "D14SupportSelection@18"
        ? { recoveryModel: selected.selection.recoveryModel }
        : {}),
      ...(selected.selection.schemaVersion === "D14SupportSelection@7" ||
      selected.selection.schemaVersion === "D14SupportSelection@8" ||
      selected.selection.schemaVersion === "D14SupportSelection@9" ||
      selected.selection.schemaVersion === "D14SupportSelection@10" ||
      selected.selection.schemaVersion === "D14SupportSelection@11" ||
      selected.selection.schemaVersion === "D14SupportSelection@12" ||
      selected.selection.schemaVersion === "D14SupportSelection@13" ||
      selected.selection.schemaVersion === "D14SupportSelection@14" ||
      selected.selection.schemaVersion === "D14SupportSelection@15" ||
      selected.selection.schemaVersion === "D14SupportSelection@16" ||
      selected.selection.schemaVersion === "D14SupportSelection@17" ||
      selected.selection.schemaVersion === "D14SupportSelection@18"
        ? { sharedSupportModel: selected.selection.sharedSupportModel }
        : {}),
      ...(selected.selection.schemaVersion === "D14SupportSelection@8" ||
      selected.selection.schemaVersion === "D14SupportSelection@9" ||
      selected.selection.schemaVersion === "D14SupportSelection@10" ||
      selected.selection.schemaVersion === "D14SupportSelection@11" ||
      selected.selection.schemaVersion === "D14SupportSelection@12" ||
      selected.selection.schemaVersion === "D14SupportSelection@13" ||
      selected.selection.schemaVersion === "D14SupportSelection@14" ||
      selected.selection.schemaVersion === "D14SupportSelection@15" ||
      selected.selection.schemaVersion === "D14SupportSelection@16" ||
      selected.selection.schemaVersion === "D14SupportSelection@17" ||
      selected.selection.schemaVersion === "D14SupportSelection@18"
        ? { componentSupportModel: selected.selection.componentSupportModel }
        : {}),
      supportScenarios: selected.selection.supportScenarios,
      turns: selected.selection.turns,
    }).validateOutput!(
      {
        basic: alignedInput.basic,
        advanced: alignedInput.advanced,
        finalLedger,
        ruleReference: selected.reference,
      },
      { supportReadiness: featureVector.supportReadiness },
    );
  } else if (params.supportReadiness || params.supportValidation)
    throw new Error("Shared support result requires its declared consumer workflow");
  // Enforce cross-node identity alignment before publishing handoff.
  const snap = alignedInput.snapshotHash;
  if (
    reviewResult.catalog.snapshotHash !== snap ||
    finalLedger.snapshotHash !== snap ||
    jointFeasibility.snapshotHash !== snap ||
    featureVector.snapshotHash !== snap
  ) {
    throw new Error(
      `M3-HANDOFF@1.1.0 snapshotHash mismatch across Module 3 nodes (expected ${snap}).`,
    );
  }
  if (
    reviewResult.auditHash !== finalLedger.auditHash ||
    reviewResult.catalog.catalogHash !== finalLedger.catalogHash
  ) {
    throw new Error(
      "M3-HANDOFF@1.1.0 mismatch between A-31 reviewResult and A-32 finalLedger hashes.",
    );
  }
  if (
    [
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
    ].includes(featureVector.nodeVersion)
  ) {
    if (
      alignedInput.basicHandoffHash !== hash(alignedInput.basic) ||
      alignedInput.advancedHandoffHash !== hash(alignedInput.advanced)
    ) {
      throw new Error("M3-HANDOFF contextual aligned parent hash mismatch");
    }
    if (
      hash(jointFeasibility) !==
      hash(
        analyzeJointFeasibility(
          alignedInput.basic,
          alignedInput.advanced,
          finalLedger,
          alignedInput.policies.feasibility,
        ),
      )
    )
      throw new Error("M3-HANDOFF contextual feasibility does not match the current parents");
    const expected = aggregateDeckFeaturesV2(
      alignedInput.basic,
      alignedInput.advanced,
      finalLedger,
      jointFeasibility,
      alignedInput.policies.attribution,
      {
        reviewResult,
        ...(["2.41.0", "2.42.0"].includes(featureVector.nodeVersion)
          ? { equipmentProtectionWindows: true }
          : {}),
        ...([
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
        ].includes(featureVector.nodeVersion)
          ? { abilityScope: true }
          : {}),
        ...([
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
        ].includes(featureVector.nodeVersion)
          ? { modeAllocation: true }
          : {}),
        ...([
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
        ].includes(featureVector.nodeVersion)
          ? { resourceConsumption: true }
          : {}),
        ...([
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
        ].includes(featureVector.nodeVersion)
          ? { topLibraryConsumption: true }
          : {}),
        ...([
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
        ].includes(featureVector.nodeVersion)
          ? { drawPaymentScopes: true }
          : {}),
        ...([
          "2.34.0",
          "2.35.0",
          "2.36.0",
          "2.37.0",
          "2.38.0",
          "2.39.0",
          "2.40.0",
          "2.41.0",
          "2.42.0",
        ].includes(featureVector.nodeVersion)
          ? { selectionAccessWindows: true }
          : {}),
        ...([
          "2.35.0",
          "2.36.0",
          "2.37.0",
          "2.38.0",
          "2.39.0",
          "2.40.0",
          "2.41.0",
          "2.42.0",
        ].includes(featureVector.nodeVersion)
          ? { drawTriggerOpportunities: true }
          : {}),
        ...(["2.36.0", "2.37.0", "2.38.0", "2.39.0", "2.40.0", "2.41.0", "2.42.0"].includes(
          featureVector.nodeVersion,
        )
          ? { modalSelectionWindows: true }
          : {}),
        ...(["2.37.0", "2.38.0", "2.39.0", "2.40.0", "2.41.0", "2.42.0"].includes(
          featureVector.nodeVersion,
        )
          ? { drawChoiceReferences: true }
          : {}),
        ...(["2.38.0", "2.39.0", "2.40.0", "2.41.0", "2.42.0"].includes(featureVector.nodeVersion)
          ? { scheduledDrawWindows: true }
          : {}),
        ...(["2.39.0", "2.40.0", "2.41.0", "2.42.0"].includes(featureVector.nodeVersion)
          ? { attachmentDrawWindows: true }
          : {}),
        ...(["2.40.0", "2.41.0", "2.42.0"].includes(featureVector.nodeVersion)
          ? { benefitOwnership: true }
          : {}),
        ...(featureVector.numericRoleEvaluation
          ? { numericRoleEvaluation: featureVector.numericRoleEvaluation }
          : {}),
        ...(featureVector.readinessConsumption ? { readinessConsumption: true } : {}),
        ...([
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
        ].includes(featureVector.nodeVersion)
          ? { drawScalingReferences: true }
          : {}),
        ...([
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
        ].includes(featureVector.nodeVersion)
          ? { drawTriggerFactors: true }
          : {}),
        ...([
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
        ].includes(featureVector.nodeVersion)
          ? { tutorUseFacts: true }
          : {}),
        ...([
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
        ].includes(featureVector.nodeVersion)
          ? { boundedTutorGrammar: true }
          : {}),
        ...([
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
        ].includes(featureVector.nodeVersion)
          ? { dynamicTutors: true }
          : {}),
        ...([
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
        ].includes(featureVector.nodeVersion)
          ? { deferredPolicyEvaluation: true }
          : {}),
        ...([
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
        ].includes(featureVector.nodeVersion)
          ? { sampledChanceDemand: true }
          : {}),
        ...([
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
        ].includes(featureVector.nodeVersion)
          ? { additionalTutorWindows: true }
          : {}),
        ...(featureVector.sampledReadiness
          ? { sampledReadiness: featureVector.sampledReadiness }
          : {}),
        ...(featureVector.supportReadiness
          ? { supportReadiness: featureVector.supportReadiness }
          : {}),
        ...([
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
        ].includes(featureVector.nodeVersion)
          ? { filteringConsumption: true }
          : {}),
      },
    );
    if (hash(featureVector) !== hash(expected))
      throw new Error("M3-HANDOFF contextual features do not match the current audited parents");
  }

  if (
    featureVector.supportReadiness &&
    hash(evidenceConfidence) !==
      hash(
        assessEvidenceConfidenceV2({
          featureVector,
          ledger: finalLedger,
          feasibility: jointFeasibility,
          powerEstimate,
          confidencePolicy: alignedInput.policies.confidence,
          powerPolicy: alignedInput.policies.power,
        }),
      )
  )
    throw new Error(
      "Shared support confidence does not match the current source result and coverage",
    );

  const feasByRouteId = new Map(jointFeasibility.comboFeasibilities.map((f) => [f.targetId, f]));

  const confirmedCombos = featureVector.attribution.activeComboRoutes
    .filter(
      (r) => r.feasibilityStatus === "feasible" || r.feasibilityStatus === "conditional-feasible",
    )
    .map((route) => {
      const feas = feasByRouteId.get(route.routeId);
      return {
        routeId: route.routeId,
        components: [...route.components],
        feasibilityStatus: route.feasibilityStatus,
        earliestViableTurn: featureVector.readinessConsumption
          ? null
          : (feas?.earliestViableTurn ?? null),
        typicalViableTurn: featureVector.readinessConsumption
          ? null
          : (feas?.typicalViableTurn ?? null),
      };
    });

  // Only surface synergy themes with active non-absorbed support so 100%-combo-absorbed pairs do not occupy player theme slots.
  const synergyThemes = featureVector.attribution.synergyGroupCredits
    .filter((group) => group.activeRelations > 0)
    .slice(0, 12)
    .map((group) => ({
      family: group.family,
      targetOracleId: group.targetOracleId,
      activeSupportCount: group.activeRelations,
      absorbedIntoComboCount: group.absorbedRelations,
    }));

  const finalArchetype =
    alignedInput.basic.schemaVersion === "BasicAnalysisHandoff@9"
      ? classifyFinalDeckArchetype(
          alignedInput.basic,
          alignedInput.advanced,
          finalLedger,
          jointFeasibility,
        )
      : null;
  const publicSummary: ReviewEvaluationPublicSummary = reviewEvaluationPublicSummarySchema.parse({
    schemaVersion: "ReviewEvaluationPublicSummary@1",
    ...(finalArchetype
      ? {
          archetype: {
            primaryStyle: finalArchetype.classification.primaryStyle,
            primaryTheme: finalArchetype.classification.primaryTheme,
            primaryLabel: finalArchetype.classification.primaryLabel,
            secondaryThemes: finalArchetype.secondaryThemes,
          },
        }
      : {}),
    visibility: "player-safe",
    snapshotHash: alignedInput.snapshotHash,
    deckName: alignedInput.basic.snapshot.name,
    commanders: alignedInput.basic.snapshot.commanders.map(({ oracleId, name }) => ({
      oracleId,
      name,
    })),
    calibrationStatus: "uncalibrated",
    finalPlan: finalLedger.finalPlan,
    ...(finalLedger.nodeVersion === "4.5.0"
      ? {
          acceptedDiscoveredEngines: projectPlayerSafeDiscoveredEngines(
            finalLedger,
            jointFeasibility,
          ),
        }
      : {}),
    confirmedCombos,
    synergyThemes,
    diagnostics:
      alignedInput.basic.schemaVersion === "BasicAnalysisHandoff@9"
        ? jointFeasibility.diagnostics.map((diagnostic) => {
            if (diagnostic.category !== "role-adequacy") return diagnostic;
            const incomplete =
              featureVector.roleSummary &&
              (featureVector.roleSummary.unquantified > 0 ||
                featureVector.roleSummary.variableOutputModels > 0);
            const role = diagnostic.title.includes("draw")
              ? "hand replenishment"
              : diagnostic.title.includes("mana")
                ? "sustained acceleration"
                : "interaction";
            return {
              ...diagnostic,
              ...(incomplete
                ? {
                    severity: "info" as const,
                    title: "Additional role modes require state evaluation",
                  }
                : {}),
              summary: incomplete
                ? "Conditional and variable-output modes require payment, trigger and timing evaluation before the deck's resource coverage can be assessed completely."
                : "The supported " +
                  role +
                  " modes provide limited coverage for the accepted plan's pace.",
            };
          })
        : jointFeasibility.diagnostics,
    powerAssessment: {
      calibrationStatus: "uncalibrated",
      pointEstimate: powerEstimate.pointEstimate,
      interval: {
        low: powerEstimate.interval.low,
        high: powerEstimate.interval.high,
      },
      ...(powerEstimate.rangeDrivers
        ? {
            rangeDrivers: {
              framing: powerEstimate.rangeDrivers.framing,
              upside: powerEstimate.rangeDrivers.upside.map((d) => ({ ...d })),
              downside: powerEstimate.rangeDrivers.downside.map((d) => ({ ...d })),
            },
          }
        : {}),
      dimensions: powerEstimate.dimensions,
    },
    bracketAssessment: {
      policySnapshotId: bracketAssessment.policySnapshotId,
      floorBracket: bracketAssessment.floorBracket,
      ...(bracketAssessment.gameplayBracket !== undefined
        ? { gameplayBracket: bracketAssessment.gameplayBracket }
        : {}),
      recommendedBracket: bracketAssessment.recommendedBracket,
      ...(bracketAssessment.ruleFloorMismatchNote !== undefined
        ? { ruleFloorMismatchNote: bracketAssessment.ruleFloorMismatchNote }
        : {}),
      gameChangerCount: bracketAssessment.gameChangerCount,
      activeTwoCardComboCount: bracketAssessment.activeTwoCardComboCount,
      hits: bracketAssessment.hits.map(({ rule, minimumBracket, description, oracleIds }) => ({
        rule,
        minimumBracket,
        description,
        oracleIds: [...oracleIds],
      })),
      playerIntentNote: bracketAssessment.playerIntentNote,
    },
    evidenceConfidence: {
      calibrationStatus: "uncalibrated",
      level: evidenceConfidence.level,
      score: evidenceConfidence.score,
      ...(evidenceConfidence.playerSummary
        ? { playerSummary: evidenceConfidence.playerSummary }
        : {}),
      limitations: [...evidenceConfidence.limitations],
    },
    versions: {
      workflowVersion:
        featureVector.nodeVersion === "2.44.0"
          ? alignedInput.basic.schemaVersion === "BasicAnalysisHandoff@9"
            ? "46.0.0"
            : "45.0.0"
          : featureVector.nodeVersion === "2.43.0"
            ? "44.0.0"
            : featureVector.nodeVersion === "2.42.0"
              ? "43.0.0"
              : featureVector.nodeVersion === "2.41.0"
                ? "41.0.0"
                : featureVector.nodeVersion === "2.40.0"
                  ? "40.0.0"
                  : featureVector.nodeVersion === "2.39.0"
                    ? "39.0.0"
                    : featureVector.nodeVersion === "2.38.0"
                      ? "38.0.0"
                      : featureVector.nodeVersion === "2.37.0"
                        ? "37.0.0"
                        : featureVector.nodeVersion === "2.36.0"
                          ? "36.0.0"
                          : featureVector.nodeVersion === "2.35.0"
                            ? "35.0.0"
                            : featureVector.nodeVersion === "2.34.0"
                              ? "34.0.0"
                              : featureVector.nodeVersion === "2.33.0"
                                ? "33.0.0"
                                : featureVector.nodeVersion === "2.32.0"
                                  ? "32.0.0"
                                  : featureVector.nodeVersion === "2.31.0"
                                    ? "31.0.0"
                                    : featureVector.nodeVersion === "2.30.0"
                                      ? "30.0.0"
                                      : featureVector.nodeVersion === "2.29.0"
                                        ? "29.0.0"
                                        : featureVector.nodeVersion === "2.28.0"
                                          ? "28.0.0"
                                          : featureVector.nodeVersion === "2.27.0"
                                            ? "27.0.0"
                                            : featureVector.nodeVersion === "2.26.0"
                                              ? "26.0.0"
                                              : featureVector.nodeVersion === "2.25.0"
                                                ? "25.0.0"
                                                : bracketAssessment.nodeVersion === "2.4.0"
                                                  ? "24.0.0"
                                                  : featureVector.nodeVersion === "2.24.0"
                                                    ? "23.0.0"
                                                    : featureVector.nodeVersion === "2.23.0"
                                                      ? "22.0.0"
                                                      : featureVector.nodeVersion === "2.22.0"
                                                        ? "21.0.0"
                                                        : featureVector.nodeVersion === "2.21.0"
                                                          ? "20.0.0"
                                                          : featureVector.nodeVersion === "2.20.0"
                                                            ? "19.0.0"
                                                            : featureVector.nodeVersion === "2.19.0"
                                                              ? "18.0.0"
                                                              : featureVector.nodeVersion ===
                                                                  "2.18.0"
                                                                ? "17.0.0"
                                                                : featureVector.nodeVersion ===
                                                                    "2.17.0"
                                                                  ? "16.0.0"
                                                                  : featureVector.nodeVersion ===
                                                                      "2.16.0"
                                                                    ? "15.0.0"
                                                                    : featureVector.nodeVersion ===
                                                                        "2.15.0"
                                                                      ? "14.0.0"
                                                                      : featureVector.nodeVersion ===
                                                                          "2.14.0"
                                                                        ? "13.0.0"
                                                                        : featureVector.nodeVersion ===
                                                                            "2.13.0"
                                                                          ? "12.0.0"
                                                                          : featureVector.nodeVersion ===
                                                                              "2.12.0"
                                                                            ? "11.0.0"
                                                                            : featureVector.nodeVersion ===
                                                                                "2.11.0"
                                                                              ? "10.0.0"
                                                                              : featureVector.nodeVersion ===
                                                                                  "2.10.0"
                                                                                ? "9.0.0"
                                                                                : featureVector.nodeVersion ===
                                                                                    "2.9.0"
                                                                                  ? "8.0.0"
                                                                                  : featureVector.nodeVersion ===
                                                                                      "2.8.0"
                                                                                    ? "7.0.0"
                                                                                    : featureVector.nodeVersion ===
                                                                                        "2.7.0"
                                                                                      ? "6.0.0"
                                                                                      : featureVector.nodeVersion ===
                                                                                          "2.6.0"
                                                                                        ? "5.0.0"
                                                                                        : featureVector.nodeVersion ===
                                                                                            "2.5.0"
                                                                                          ? "4.0.0"
                                                                                          : alignedInput
                                                                                                .basic
                                                                                                .schemaVersion ===
                                                                                              "BasicAnalysisHandoff@9"
                                                                                            ? "3.0.0"
                                                                                            : "2.1.0",
      reviewNodeVersion: reviewResult.nodeVersion,
      ledgerNodeVersion: finalLedger.nodeVersion,
      feasibilityNodeVersion: jointFeasibility.nodeVersion,
      featureNodeVersion: featureVector.nodeVersion,
      powerNodeVersion: powerEstimate.nodeVersion,
      bracketNodeVersion: bracketAssessment.nodeVersion,
      confidenceNodeVersion: evidenceConfidence.nodeVersion,
      reviewExecutionKind: reviewResult.provenance.executionKind,
      productionPublished: false,
    },
  });

  if (
    bracketAssessment.nodeVersion === "2.4.0" &&
    hash(bracketAssessment) !==
      hash(
        assessBracketV2(
          alignedInput.basic,
          finalLedger,
          jointFeasibility,
          alignedInput.policies.bracket,
          alignedInput.policies.bracketSnapshot,
          alignedInput.playerIntent,
          featureVector,
          true,
        ),
      )
  )
    throw new Error("Bracket readiness output does not match current source evidence");

  // Strict runtime check guaranteeing zero leaked internal keys in serialized player-safe view.
  assertPlayerSafeProjection(JSON.parse(JSON.stringify(publicSummary)));

  return reviewEvaluationHandoffSchema.parse({
    schemaVersion: "ReviewEvaluationHandoff@1",
    internal: {
      ...(finalArchetype
        ? {
            archetypeEvidence: {
              policyVersion: finalArchetype.policyVersion,
              acceptedDedicatedPathIds: finalArchetype.basis.acceptedDedicatedPathIds,
              acceptedRouteFamilies: finalArchetype.acceptedRouteFamilies.map(
                ({ familyId, routeIds }) => ({ familyId, routeIds }),
              ),
            },
          }
        : {}),
      visibility: "internal",
      snapshotHash: alignedInput.snapshotHash,
      basicHandoffHash: alignedInput.basicHandoffHash,
      advancedHandoffHash: alignedInput.advancedHandoffHash,
      cardScorePackageHash: alignedInput.cardScorePackageHash,
      reviewResult,
      finalLedger,
      jointFeasibility,
      featureVector,
      powerEstimate,
      bracketAssessment,
      evidenceConfidence,
    },
    publicSummary,
  });
}
