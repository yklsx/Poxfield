import { assertWorkflowNumericRoleEvaluation } from "../../01-basic-analysis/roles/provisional-role-evaluation";
import { type WorkflowNumericRoles } from "../roles/numeric-role-consumption";
import {
  D14_EQUIPMENT_PROTECTION_READINESS_POLICY,
  D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY,
  D14_ATTACHMENT_DRAW_READINESS_POLICY,
  D14_ATTACHMENT_DRAW_SUPPORT_POLICY,
  D14_SCHEDULED_DRAW_READINESS_POLICY,
  D14_SCHEDULED_DRAW_SUPPORT_POLICY,
  D14_MODAL_SELECTION_READINESS_POLICY,
  D14_MODAL_SELECTION_SUPPORT_POLICY,
  D14_SELECTION_READINESS_POLICY,
  D14_SELECTION_SUPPORT_POLICY,
  D14_ADDITIONAL_READINESS_POLICY,
  D14_ADDITIONAL_SUPPORT_POLICY,
  D14_DEMANDED_READINESS_POLICY,
  D14_DEMANDED_SUPPORT_POLICY,
  D14_RANKED_READINESS_POLICY,
  D14_RANKED_SUPPORT_POLICY,
  D14_DYNAMIC_TUTOR_READINESS_POLICY,
  D14_DYNAMIC_TUTOR_SUPPORT_POLICY,
  D14_BOUNDED_TUTOR_READINESS_POLICY,
  D14_BOUNDED_TUTOR_SUPPORT_POLICY,
  D14_COMPONENT_READINESS_POLICY,
  D14_COMPONENT_SUPPORT_POLICY,
  D14_PHYSICAL_RESPONSE_SUPPORT_POLICY,
  D14_PHYSICAL_RECOVERY_SUPPORT_POLICY,
  D14_STARTING_FRAME_READINESS_POLICY,
  D14_STARTING_FRAME_SUPPORT_POLICY,
  D14_PERMANENT_TUTOR_READINESS_POLICY,
  D14_PERMANENT_TUTOR_SUPPORT_POLICY,
  D14_EXTENDED_TUTOR_READINESS_POLICY,
  D14_EXTENDED_TUTOR_SUPPORT_POLICY,
  D14_TUTOR_SUPPORT_POLICY,
  D14_TUTOR_READINESS_POLICY,
  evaluateD14SupportReadiness,
  evaluateD14SampledReadiness,
  D14_SAMPLED_READINESS_POLICY,
  D14_PERMISSION_READINESS_POLICY,
} from "../feasibility/d14-readiness-evaluation";
import { PROTECTION_ATTACHMENT_PROJECTION_POLICY } from "../../01-basic-analysis/roles/modes/protection-modes";
import { HAND_FILTERING_BENEFIT_POLICY } from "../roles/role-benefit-ownership";
import {
  ROLE_EFFECTIVENESS_V8_POLICY,
  ROLE_EFFECTIVENESS_V7_POLICY,
  ROLE_EFFECTIVENESS_V6_POLICY,
  ROLE_EFFECTIVENESS_V5_POLICY,
  ROLE_EFFECTIVENESS_V2_POLICY,
  ROLE_EFFECTIVENESS_POLICY,
  ROLE_RESOURCE_ACCESS_REFERENCE_POLICY,
  ROLE_RESOURCE_ACCESS_REFERENCE_V2_POLICY,
} from "../../01-basic-analysis/roles/role-effectiveness-policy";
import { PER_CARD_DRAW_CHOICE_POLICY } from "../../01-basic-analysis/roles/draw/draw-choice-reference";
import {
  d14SupportSelectionSchema,
  conditionalSupportReadinessSchema,
  d14SamplingSelectionSchema,
  sampledReadinessSchema,
} from "../feasibility/d14-sampled-contracts";
import {
  createD14SupportReadinessNode,
  createD14SampledReadinessNode,
} from "../feasibility/d14-window-node";
import {
  SOURCE_SUPPORT_OBSERVED_POLICY,
  SHARED_SUPPORT_TRANSITION_POLICY,
} from "../access/source-bound-access";
import {
  ROLE_FILTERING_CONSUMPTION_POLICY,
  ROLE_AGGREGATION_POLICY,
  ROLE_AGGREGATION_V3_POLICY,
  ROLE_AGGREGATION_V4_POLICY,
  ROLE_MANA_CONSUMPTION_POLICY,
} from "../roles/role-effectiveness";
import {
  ROLE_NUMERIC_CONSUMPTION_V2_POLICY,
  ROLE_NUMERIC_CONSUMPTION_V3_POLICY,
  ROLE_NUMERIC_CONSUMPTION_V4_POLICY,
  ROLE_MODE_ALLOCATION_POLICY,
  ROLE_NUMERIC_CONSUMPTION_POLICY,
} from "../roles/role-mode-allocation";
import {
  ROLE_CONTEXT_SCORE_V3_POLICY,
  ROLE_CONTEXT_SCORE_V4_POLICY,
  ROLE_CONTEXT_SCORE_V5_POLICY,
  ROLE_CONTEXT_SCORE_POLICY,
  ROLE_CONTEXT_SCORE_V2_POLICY,
} from "../roles/contextual-role-effectiveness";
import { READINESS_VALUE_POLICY } from "../feasibility/readiness-value-consumption";
import { knownComboWindowInputSchema } from "../feasibility/d14-readiness-contracts";
import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  NodeRegistry,
  bindNodeCacheDependencies,
  defineDeterministicNode,
  defineSemanticNode,
} from "@/lib/workflow/engine";
import {
  basicAnalysisHandoffV7Schema,
  basicAnalysisHandoffV9Schema,
} from "../../01-basic-analysis/basic-v2";
import { advancedAnalysisHandoffV4Schema } from "../../02-advanced-analysis/workflow-v2";
import {
  bracketAssessmentV2Schema,
  deckFeatureVectorV2Schema,
  evidenceConfidenceAssessmentV2Schema,
  finalLedgerV2Schema,
  jointFeasibilityReportSchema,
  module3AlignedInputV1Schema,
  module3AlignedInputV2Schema,
  module3PolicyBundleSchema,
  onlineReviewPackageV2Schema,
  onlineReviewResultV2Schema,
  playerIntentDeclarationSchema,
  powerEstimateV2Schema,
  reviewEvaluationHandoffSchema,
  type Module3AlignedInput,
  type Module3PolicyBundle,
  type OnlineReviewPackageV2,
  type PlayerIntentDeclaration,
  type ReviewEvaluationHandoff,
} from "../contracts";
import {
  A31_REVIEW_V3_IMPORT_MANIFEST,
  A31_REVIEW_V3_MANIFEST,
  A31_REVIEW_V3_VERSION,
  executeA31WithModelProvider,
  validateOnlineReviewV2,
} from "../audit/review-audit";
import { A32_LEDGER_V4_MANIFEST, buildFinalLedgerV2 } from "../audit/final-ledger-v2";
import {
  D14_FEASIBILITY_V1_MANIFEST,
  analyzeJointFeasibility,
} from "../feasibility/joint-feasibility";
import {
  R40_FEATURE_V2_MANIFEST,
  aggregateDeckFeaturesV2,
} from "../evaluation/feature-aggregate-v2";
import { R41_POWER_V2_MANIFEST, estimatePowerV2 } from "../evaluation/power-estimate-v2";
import { evaluatePowerV3 } from "../evaluation/structural-power/power-estimate";
import {
  R42_BRACKET_V2_MANIFEST,
  assessBracketV2,
  BRACKET_READINESS_EVIDENCE_POLICY,
} from "../evaluation/bracket-policy-v2";
import {
  R43_CONFIDENCE_V2_MANIFEST,
  R43_ROLE_AWARE_MANIFEST,
  assessEvidenceConfidenceV2,
  R43_ROLE_CONTEXT_MANIFEST,
  ROLE_CONTEXT_COVERAGE_POLICY,
} from "../evaluation/evidence-confidence-v2";
import { M3_HANDOFF_V1_MANIFEST, buildReviewEvaluationHandoff } from "../handoff";
import {
  SLOT_ACCESS_POLICY,
  TUTOR_ACCESS_POLICY,
  ACCESS_EVENT_POLICY,
} from "../kernel/slot-acquisition";
import { WINDOW_STATE_POLICY } from "../kernel/plan-window-state";
import { DEFAULT_STRUCTURAL_INTERVAL_POLICY_V1 } from "../evaluation/structural-interval-v2";
import { FINAL_ARCHETYPE_POLICY } from "../audit/archetype-finalization";
import { CALCULATION_COVERAGE_POLICY_VERSION } from "../kernel/calculation-coverage";
import { ROLE_CONTEXT_EVIDENCE_POLICY } from "../roles/role-context-evidence";
import { REVIEWED_CONTEXT_POLICY } from "../audit/review-context";
import {
  ROLE_ABILITY_SCOPE_POLICY,
  ROLE_CONTEXT_EVIDENCE_V2_POLICY,
} from "../roles/role-ability-scope-contracts";
import {
  type SampledWindowsOptions,
  M3_INPUT_V1_MANIFEST,
  type Module3ReviewProviderOptions,
} from "./workflow-declarations";
import { alignModule3Inputs } from "./workflow-alignment";

export function createReviewWorkflowV2Registry(options?: {
  roleAware?: boolean;
  roleContext?: boolean;
  abilityScope?: boolean;
  modeAllocation?: boolean;
  filteringConsumption?: boolean;
  permissionWindows?: boolean;
  resourceConsumption?: boolean;
  topLibraryConsumption?: boolean;
  tutorWindows?: boolean;
  tutorGrammarV2?: boolean;
  permanentTutorWindows?: boolean;
  startingFrameWindows?: boolean;
  physicalRecoveryWindows?: boolean;
  physicalSupportWindows?: boolean;
  componentWindows?: boolean;
  stackInteractions?: boolean;
  lifecycleRoles?: boolean;
  conditionalRoleReferences?: boolean;
  readinessConsumption?: boolean;
  bracketEvidence?: boolean;
  drawScalingReferences?: boolean;
  drawTriggerFactors?: boolean;
  tutorUseFacts?: boolean;
  boundedTutorGrammar?: boolean;
  dynamicTutors?: boolean;
  deferredPolicyEvaluation?: boolean;
  sampledChanceDemand?: boolean;
  additionalTutorWindows?: boolean;
  drawPaymentScopes?: boolean;
  numericRoleScores?: boolean;
  drawTriggerOpportunities?: boolean;
  modalSelectionWindows?: boolean;
  drawChoiceReferences?: boolean;
  scheduledDrawWindows?: boolean;
  attachmentDrawWindows?: boolean;
  benefitOwnership?: boolean;
  equipmentProtectionWindows?: boolean;
  selectionAccessWindows?: boolean;
  supportWindows?: unknown;
  sampledWindows?: SampledWindowsOptions;
  reviewProvider?: Module3ReviewProviderOptions;
}): NodeRegistry {
  if (options?.roleContext && !options.roleAware)
    throw new Error("Contextual workflow requires the role-aware basic contract");
  if (options?.abilityScope && !options.roleContext)
    throw new Error("Scoped role references require the contextual workflow contract");
  if (options?.modeAllocation && !options.abilityScope)
    throw new Error("Modal allocation requires the scoped role workflow contract");
  if (options?.sampledWindows && (!options.modeAllocation || options.reviewProvider))
    throw new Error(
      "Sampled Phase 1 requires modal workflow and an explicit frozen review package, without model generation",
    );
  if (options?.filteringConsumption && !options.sampledWindows)
    throw new Error("Filtering consumption requires the versioned sampled primary workflow");
  const sampledSelection = options?.sampledWindows
    ? d14SamplingSelectionSchema.parse(options.sampledWindows.selection)
    : null;
  if (
    Boolean(options?.additionalTutorWindows) !==
      Boolean(
        [
          "D14SamplingSelection@12",
          "D14SamplingSelection@13",
          "D14SamplingSelection@14",
          "D14SamplingSelection@15",
          "D14SamplingSelection@16",
          "D14SamplingSelection@17",
        ].includes(sampledSelection?.schemaVersion ?? ""),
      ) ||
    Boolean(options?.sampledChanceDemand) !==
      [
        "D14SamplingSelection@11",
        "D14SamplingSelection@12",
        "D14SamplingSelection@13",
        "D14SamplingSelection@14",
        "D14SamplingSelection@15",
        "D14SamplingSelection@16",
        "D14SamplingSelection@17",
      ].includes(sampledSelection?.schemaVersion ?? "") ||
    Boolean(options?.deferredPolicyEvaluation) !==
      [
        "D14SamplingSelection@10",
        "D14SamplingSelection@11",
        "D14SamplingSelection@12",
        "D14SamplingSelection@13",
        "D14SamplingSelection@14",
        "D14SamplingSelection@15",
        "D14SamplingSelection@16",
        "D14SamplingSelection@17",
      ].includes(sampledSelection?.schemaVersion ?? "") ||
    Boolean(options?.dynamicTutors) !==
      [
        "D14SamplingSelection@9",
        "D14SamplingSelection@10",
        "D14SamplingSelection@11",
        "D14SamplingSelection@12",
        "D14SamplingSelection@13",
        "D14SamplingSelection@14",
        "D14SamplingSelection@15",
        "D14SamplingSelection@16",
        "D14SamplingSelection@17",
      ].includes(sampledSelection?.schemaVersion ?? "") ||
    Boolean(options?.boundedTutorGrammar) !==
      [
        "D14SamplingSelection@8",
        "D14SamplingSelection@9",
        "D14SamplingSelection@10",
        "D14SamplingSelection@11",
        "D14SamplingSelection@12",
        "D14SamplingSelection@13",
        "D14SamplingSelection@14",
        "D14SamplingSelection@15",
        "D14SamplingSelection@16",
        "D14SamplingSelection@17",
      ].includes(sampledSelection?.schemaVersion ?? "")
  )
    throw new Error("Bounded tutor sampling requires its explicit review consumer");
  if (
    Boolean(options?.tutorWindows) !==
    (sampledSelection?.schemaVersion === "D14SamplingSelection@3" ||
      sampledSelection?.schemaVersion === "D14SamplingSelection@4" ||
      sampledSelection?.schemaVersion === "D14SamplingSelection@5" ||
      [
        "D14SamplingSelection@6",
        "D14SamplingSelection@7",
        "D14SamplingSelection@8",
        "D14SamplingSelection@9",
        "D14SamplingSelection@10",
        "D14SamplingSelection@11",
        "D14SamplingSelection@12",
        "D14SamplingSelection@13",
        "D14SamplingSelection@14",
        "D14SamplingSelection@15",
        "D14SamplingSelection@16",
        "D14SamplingSelection@17",
      ].includes(sampledSelection?.schemaVersion ?? ""))
  )
    throw new Error("Tutor estimator requires its explicit primary consumer workflow");
  if (
    Boolean(options?.tutorGrammarV2) !==
    (sampledSelection?.schemaVersion === "D14SamplingSelection@4" ||
      sampledSelection?.schemaVersion === "D14SamplingSelection@5" ||
      [
        "D14SamplingSelection@6",
        "D14SamplingSelection@7",
        "D14SamplingSelection@8",
        "D14SamplingSelection@9",
        "D14SamplingSelection@10",
        "D14SamplingSelection@11",
        "D14SamplingSelection@12",
        "D14SamplingSelection@13",
        "D14SamplingSelection@14",
        "D14SamplingSelection@15",
        "D14SamplingSelection@16",
        "D14SamplingSelection@17",
      ].includes(sampledSelection?.schemaVersion ?? ""))
  )
    throw new Error("Extended tutor grammar requires its explicit workflow version");
  if (
    Boolean(options?.permanentTutorWindows) !==
    (sampledSelection?.schemaVersion === "D14SamplingSelection@5" ||
      [
        "D14SamplingSelection@6",
        "D14SamplingSelection@7",
        "D14SamplingSelection@8",
        "D14SamplingSelection@9",
        "D14SamplingSelection@10",
        "D14SamplingSelection@11",
        "D14SamplingSelection@12",
        "D14SamplingSelection@13",
        "D14SamplingSelection@14",
        "D14SamplingSelection@15",
        "D14SamplingSelection@16",
        "D14SamplingSelection@17",
      ].includes(sampledSelection?.schemaVersion ?? ""))
  )
    throw new Error("Permanent tutor lifecycle requires its explicit primary workflow version");
  if (
    Boolean(options?.permissionWindows) !==
    (sampledSelection?.schemaVersion === "D14SamplingSelection@2" ||
      sampledSelection?.schemaVersion === "D14SamplingSelection@3" ||
      sampledSelection?.schemaVersion === "D14SamplingSelection@4" ||
      sampledSelection?.schemaVersion === "D14SamplingSelection@5" ||
      [
        "D14SamplingSelection@6",
        "D14SamplingSelection@7",
        "D14SamplingSelection@8",
        "D14SamplingSelection@9",
        "D14SamplingSelection@10",
        "D14SamplingSelection@11",
        "D14SamplingSelection@12",
        "D14SamplingSelection@13",
        "D14SamplingSelection@14",
        "D14SamplingSelection@15",
        "D14SamplingSelection@16",
        "D14SamplingSelection@17",
      ].includes(sampledSelection?.schemaVersion ?? ""))
  )
    throw new Error("Permission selection requires the explicit permission workflow");
  if (options?.permissionWindows && !options.filteringConsumption)
    throw new Error("Permission workflow requires the filtering and modal consumers");
  if (options?.resourceConsumption && !options.permissionWindows)
    throw new Error("Resource consumption requires the permission workflow");
  if (options?.topLibraryConsumption && !options.resourceConsumption)
    throw new Error("Top-library consumption requires its numeric workflow");
  if (
    Boolean(options?.selectionAccessWindows) !==
    [
      "D14SamplingSelection@13",
      "D14SamplingSelection@14",
      "D14SamplingSelection@15",
      "D14SamplingSelection@16",
      "D14SamplingSelection@17",
    ].includes(sampledSelection?.schemaVersion ?? "")
  )
    throw Error("Selection access requires its explicit primary contract");
  if (
    Boolean(options?.modalSelectionWindows) !==
    (sampledSelection?.schemaVersion === "D14SamplingSelection@14" ||
      sampledSelection?.schemaVersion === "D14SamplingSelection@15" ||
      ["D14SamplingSelection@16", "D14SamplingSelection@17"].includes(
        sampledSelection?.schemaVersion ?? "",
      ))
  )
    throw Error("Modal selection requires its explicit primary contract");
  if (
    Boolean(options?.equipmentProtectionWindows) !==
    (sampledSelection?.schemaVersion === "D14SamplingSelection@17")
  )
    throw Error("Equipment sampling requires the explicit complete review consumer");
  if (options?.equipmentProtectionWindows && !options.benefitOwnership)
    throw Error("Equipment consumer requires source ownership");
  if (options?.benefitOwnership && !options.attachmentDrawWindows)
    throw Error("Benefit ownership requires current source and role consumers");
  if (options?.attachmentDrawWindows && !options.scheduledDrawWindows)
    throw Error("Scheduled draws require complete current role and choice consumers");
  if (options?.scheduledDrawWindows && !options.drawChoiceReferences)
    throw Error("Scheduled draws require complete current role and choice consumers");
  if (options?.drawChoiceReferences && !options.modalSelectionWindows)
    throw Error("Per-card choices require the complete current source consumer");
  if (options?.modalSelectionWindows && !options.drawTriggerOpportunities)
    throw Error("Modal selection requires the complete current role consumer");
  if (options?.drawTriggerOpportunities && !options.selectionAccessWindows)
    throw Error("Trigger opportunity review requires the complete selection consumer");
  if (options?.selectionAccessWindows && !options.drawPaymentScopes)
    throw Error("Selection access requires the complete current role consumer");
  if (options?.drawPaymentScopes && !options.additionalTutorWindows)
    throw new Error("Scoped draw payments require the complete declared source consumer");
  if (options?.additionalTutorWindows && !options.sampledChanceDemand)
    throw new Error("Deferred evaluation requires its complete dynamic consumer");
  if (options?.sampledChanceDemand && !options.deferredPolicyEvaluation)
    throw new Error("Deferred evaluation requires its complete dynamic consumer");
  if (options?.deferredPolicyEvaluation && !options.dynamicTutors)
    throw new Error("Deferred evaluation requires its complete dynamic consumer");
  if (options?.dynamicTutors && !options.boundedTutorGrammar)
    throw new Error("Dynamic tutors require the complete explicit consumer");
  if (options?.boundedTutorGrammar && !options.tutorUseFacts)
    throw new Error("Bounded tutors require the full explicit source-facts consumer");
  if (options?.tutorUseFacts && !options.drawTriggerFactors)
    throw new Error("Tutor source facts require the complete declared consumer branch");
  if (options?.drawTriggerFactors && !options.drawScalingReferences)
    throw new Error("Draw trigger factor consumption requires the complete declared branch");
  if (options?.drawScalingReferences && !options.bracketEvidence)
    throw new Error(
      "Draw scaling reference consumption requires its complete declared review branch",
    );
  if (options?.bracketEvidence && !options.readinessConsumption)
    throw new Error("Bracket evidence requires explicit numeric readiness");
  if (options?.readinessConsumption && !options.conditionalRoleReferences)
    throw new Error("Numeric readiness requires the explicit complete role consumer");
  if (options?.conditionalRoleReferences && !options.lifecycleRoles)
    throw new Error("Conditional role references require the lifecycle workflow");
  if (options?.lifecycleRoles && !options.stackInteractions)
    throw new Error("Lifecycle roles require the explicit stack workflow");
  if (options?.stackInteractions && !options.componentWindows)
    throw new Error("Stack factors require the component primary workflow");
  const supportSelection =
    options?.supportWindows === undefined
      ? null
      : d14SupportSelectionSchema.parse(options.supportWindows);
  if (
    supportSelection &&
    Boolean(options?.equipmentProtectionWindows) !==
      (supportSelection.schemaVersion === "D14SupportSelection@18")
  )
    throw Error("Equipment support requires its explicitly selected consumer");
  if (
    Boolean(options?.attachmentDrawWindows) !==
      ["D14SamplingSelection@16", "D14SamplingSelection@17"].includes(
        sampledSelection?.schemaVersion ?? "",
      ) ||
    (supportSelection &&
      Boolean(options?.attachmentDrawWindows) !==
        (supportSelection.schemaVersion === "D14SupportSelection@17" ||
          supportSelection.schemaVersion === "D14SupportSelection@18"))
  )
    throw Error("Scheduled draws require their explicit primary and support contracts");
  if (
    Boolean(options?.scheduledDrawWindows) !==
      (sampledSelection?.schemaVersion === "D14SamplingSelection@15" ||
        ["D14SamplingSelection@16", "D14SamplingSelection@17"].includes(
          sampledSelection?.schemaVersion ?? "",
        )) ||
    (supportSelection &&
      Boolean(options?.scheduledDrawWindows) !==
        (supportSelection.schemaVersion === "D14SupportSelection@16" ||
          supportSelection.schemaVersion === "D14SupportSelection@17" ||
          supportSelection.schemaVersion === "D14SupportSelection@18"))
  )
    throw Error("Scheduled draws require their explicit primary and support contracts");
  if (
    supportSelection &&
    Boolean(options?.modalSelectionWindows) !==
      (supportSelection.schemaVersion === "D14SupportSelection@15" ||
        supportSelection.schemaVersion === "D14SupportSelection@16" ||
        supportSelection.schemaVersion === "D14SupportSelection@17" ||
        supportSelection.schemaVersion === "D14SupportSelection@18")
  )
    throw Error("Modal selection requires its explicit support contract");
  if (
    supportSelection &&
    Boolean(options?.selectionAccessWindows) !==
      [
        "D14SupportSelection@14",
        "D14SupportSelection@15",
        "D14SupportSelection@16",
        "D14SupportSelection@17",
        "D14SupportSelection@18",
      ].includes(supportSelection.schemaVersion)
  )
    throw Error("Selection access requires its explicit support contract");
  if (supportSelection && (!options?.topLibraryConsumption || !options.sampledWindows))
    throw new Error("Shared support selection requires its explicit complete primary workflow");
  if (
    (options?.tutorWindows && !supportSelection && !options.componentWindows) ||
    (supportSelection &&
      Boolean(options?.tutorWindows) !==
        (supportSelection.schemaVersion !== "D14SupportSelection@1")) ||
    (supportSelection &&
      Boolean(options?.tutorGrammarV2) !==
        (supportSelection.schemaVersion === "D14SupportSelection@3" ||
          supportSelection.schemaVersion === "D14SupportSelection@4" ||
          supportSelection.schemaVersion === "D14SupportSelection@5" ||
          supportSelection.schemaVersion === "D14SupportSelection@6" ||
          supportSelection.schemaVersion === "D14SupportSelection@7" ||
          supportSelection.schemaVersion === "D14SupportSelection@8" ||
          supportSelection.schemaVersion === "D14SupportSelection@9" ||
          supportSelection.schemaVersion === "D14SupportSelection@10" ||
          supportSelection.schemaVersion === "D14SupportSelection@11" ||
          supportSelection.schemaVersion === "D14SupportSelection@12" ||
          supportSelection.schemaVersion === "D14SupportSelection@13" ||
          supportSelection.schemaVersion === "D14SupportSelection@14" ||
          supportSelection.schemaVersion === "D14SupportSelection@15" ||
          supportSelection.schemaVersion === "D14SupportSelection@16" ||
          supportSelection.schemaVersion === "D14SupportSelection@17" ||
          supportSelection.schemaVersion === "D14SupportSelection@18"))
  )
    throw new Error("Tutor support selection requires its explicit consumer workflow");
  if (
    supportSelection &&
    Boolean(options?.permanentTutorWindows) !==
      (supportSelection.schemaVersion === "D14SupportSelection@4" ||
        supportSelection.schemaVersion === "D14SupportSelection@5" ||
        supportSelection.schemaVersion === "D14SupportSelection@6" ||
        supportSelection.schemaVersion === "D14SupportSelection@7" ||
        supportSelection.schemaVersion === "D14SupportSelection@8" ||
        supportSelection.schemaVersion === "D14SupportSelection@9" ||
        supportSelection.schemaVersion === "D14SupportSelection@10" ||
        supportSelection.schemaVersion === "D14SupportSelection@11" ||
        supportSelection.schemaVersion === "D14SupportSelection@12" ||
        supportSelection.schemaVersion === "D14SupportSelection@13" ||
        supportSelection.schemaVersion === "D14SupportSelection@14" ||
        supportSelection.schemaVersion === "D14SupportSelection@15" ||
        supportSelection.schemaVersion === "D14SupportSelection@16" ||
        supportSelection.schemaVersion === "D14SupportSelection@17" ||
        supportSelection.schemaVersion === "D14SupportSelection@18")
  )
    throw new Error("Permanent tutor support selection requires its explicit workflow version");
  if (
    Boolean(options?.startingFrameWindows) !==
      [
        "D14SamplingSelection@6",
        "D14SamplingSelection@7",
        "D14SamplingSelection@8",
        "D14SamplingSelection@9",
        "D14SamplingSelection@10",
        "D14SamplingSelection@11",
        "D14SamplingSelection@12",
        "D14SamplingSelection@13",
        "D14SamplingSelection@14",
        "D14SamplingSelection@15",
        "D14SamplingSelection@16",
        "D14SamplingSelection@17",
      ].includes(sampledSelection?.schemaVersion ?? "") ||
    (supportSelection &&
      Boolean(options?.startingFrameWindows) !==
        (supportSelection.schemaVersion === "D14SupportSelection@5" ||
          supportSelection.schemaVersion === "D14SupportSelection@6" ||
          supportSelection.schemaVersion === "D14SupportSelection@7" ||
          supportSelection.schemaVersion === "D14SupportSelection@8" ||
          supportSelection.schemaVersion === "D14SupportSelection@9" ||
          supportSelection.schemaVersion === "D14SupportSelection@10" ||
          supportSelection.schemaVersion === "D14SupportSelection@11" ||
          supportSelection.schemaVersion === "D14SupportSelection@12" ||
          supportSelection.schemaVersion === "D14SupportSelection@13" ||
          supportSelection.schemaVersion === "D14SupportSelection@14" ||
          supportSelection.schemaVersion === "D14SupportSelection@15" ||
          supportSelection.schemaVersion === "D14SupportSelection@16" ||
          supportSelection.schemaVersion === "D14SupportSelection@17" ||
          supportSelection.schemaVersion === "D14SupportSelection@18"))
  )
    throw new Error("Source starting-frame selection requires its explicit workflow version");
  if (
    Boolean(options?.physicalRecoveryWindows) !==
      [
        "D14SupportSelection@6",
        "D14SupportSelection@7",
        "D14SupportSelection@8",
        "D14SupportSelection@9",
        "D14SupportSelection@10",
        "D14SupportSelection@11",
        "D14SupportSelection@12",
        "D14SupportSelection@13",
        "D14SupportSelection@14",
        "D14SupportSelection@15",
        "D14SupportSelection@16",
        "D14SupportSelection@17",
        "D14SupportSelection@18",
      ].includes(supportSelection?.schemaVersion ?? "") ||
    (options?.physicalRecoveryWindows && !options.startingFrameWindows)
  )
    throw new Error("Physical recovery requires its explicit primary workflow version");
  if (
    Boolean(options?.physicalSupportWindows) !==
      [
        "D14SupportSelection@7",
        "D14SupportSelection@8",
        "D14SupportSelection@9",
        "D14SupportSelection@10",
        "D14SupportSelection@11",
        "D14SupportSelection@12",
        "D14SupportSelection@13",
        "D14SupportSelection@14",
        "D14SupportSelection@15",
        "D14SupportSelection@16",
        "D14SupportSelection@17",
        "D14SupportSelection@18",
      ].includes(supportSelection?.schemaVersion ?? "") ||
    (options?.physicalSupportWindows && !options.physicalRecoveryWindows)
  )
    throw new Error("Physical response requires its explicit primary workflow version");
  if (
    Boolean(options?.componentWindows) !==
      [
        "D14SamplingSelection@7",
        "D14SamplingSelection@8",
        "D14SamplingSelection@9",
        "D14SamplingSelection@10",
        "D14SamplingSelection@11",
        "D14SamplingSelection@12",
        "D14SamplingSelection@13",
        "D14SamplingSelection@14",
        "D14SamplingSelection@15",
        "D14SamplingSelection@16",
        "D14SamplingSelection@17",
      ].includes(sampledSelection?.schemaVersion ?? "") ||
    (supportSelection &&
      Boolean(options?.componentWindows) !==
        (supportSelection.schemaVersion === "D14SupportSelection@8" ||
          supportSelection.schemaVersion === "D14SupportSelection@9" ||
          supportSelection.schemaVersion === "D14SupportSelection@10" ||
          supportSelection.schemaVersion === "D14SupportSelection@11" ||
          supportSelection.schemaVersion === "D14SupportSelection@12" ||
          supportSelection.schemaVersion === "D14SupportSelection@13" ||
          supportSelection.schemaVersion === "D14SupportSelection@14" ||
          supportSelection.schemaVersion === "D14SupportSelection@15" ||
          supportSelection.schemaVersion === "D14SupportSelection@16" ||
          supportSelection.schemaVersion === "D14SupportSelection@17" ||
          supportSelection.schemaVersion === "D14SupportSelection@18"))
  )
    throw new Error("Component selection requires its explicit primary workflow version");
  if (
    supportSelection &&
    (Boolean(options?.additionalTutorWindows) !==
      [
        "D14SupportSelection@13",
        "D14SupportSelection@14",
        "D14SupportSelection@15",
        "D14SupportSelection@16",
        "D14SupportSelection@17",
        "D14SupportSelection@18",
      ].includes(supportSelection.schemaVersion) ||
      Boolean(options?.sampledChanceDemand) !==
        [
          "D14SupportSelection@12",
          "D14SupportSelection@13",
          "D14SupportSelection@14",
          "D14SupportSelection@15",
          "D14SupportSelection@16",
          "D14SupportSelection@17",
          "D14SupportSelection@18",
        ].includes(supportSelection.schemaVersion) ||
      Boolean(options?.deferredPolicyEvaluation) !==
        [
          "D14SupportSelection@11",
          "D14SupportSelection@12",
          "D14SupportSelection@13",
          "D14SupportSelection@14",
          "D14SupportSelection@15",
          "D14SupportSelection@16",
          "D14SupportSelection@17",
          "D14SupportSelection@18",
        ].includes(supportSelection.schemaVersion) ||
      Boolean(options?.dynamicTutors) !==
        [
          "D14SupportSelection@10",
          "D14SupportSelection@11",
          "D14SupportSelection@12",
          "D14SupportSelection@13",
          "D14SupportSelection@14",
          "D14SupportSelection@15",
          "D14SupportSelection@16",
          "D14SupportSelection@17",
          "D14SupportSelection@18",
        ].includes(supportSelection.schemaVersion) ||
      Boolean(options?.boundedTutorGrammar) !==
        [
          "D14SupportSelection@9",
          "D14SupportSelection@10",
          "D14SupportSelection@11",
          "D14SupportSelection@12",
          "D14SupportSelection@13",
          "D14SupportSelection@14",
          "D14SupportSelection@15",
          "D14SupportSelection@16",
          "D14SupportSelection@17",
          "D14SupportSelection@18",
        ].includes(supportSelection.schemaVersion))
  )
    throw new Error("Bounded tutor support selection requires its explicit consumer");
  const supportContract = options?.equipmentProtectionWindows
    ? "ConditionalSupportReadiness@18"
    : options?.attachmentDrawWindows
      ? "ConditionalSupportReadiness@17"
      : options?.scheduledDrawWindows
        ? "ConditionalSupportReadiness@16"
        : options?.modalSelectionWindows
          ? "ConditionalSupportReadiness@15"
          : options?.selectionAccessWindows
            ? "ConditionalSupportReadiness@14"
            : options?.additionalTutorWindows
              ? "ConditionalSupportReadiness@13"
              : options?.sampledChanceDemand
                ? "ConditionalSupportReadiness@12"
                : options?.deferredPolicyEvaluation
                  ? "ConditionalSupportReadiness@11"
                  : options?.dynamicTutors
                    ? "ConditionalSupportReadiness@10"
                    : options?.boundedTutorGrammar
                      ? "ConditionalSupportReadiness@9"
                      : options?.componentWindows
                        ? "ConditionalSupportReadiness@8"
                        : options?.physicalSupportWindows
                          ? "ConditionalSupportReadiness@7"
                          : options?.physicalRecoveryWindows
                            ? "ConditionalSupportReadiness@6"
                            : options?.startingFrameWindows
                              ? "ConditionalSupportReadiness@5"
                              : options?.permanentTutorWindows
                                ? "ConditionalSupportReadiness@4"
                                : options?.tutorGrammarV2
                                  ? "ConditionalSupportReadiness@3"
                                  : options?.tutorWindows
                                    ? "ConditionalSupportReadiness@2"
                                    : "ConditionalSupportReadiness@1";
  const supportNode = supportSelection
    ? createD14SupportReadinessNode({
        ...options!.sampledWindows!,
        sampling: supportSelection.sampling,
        ...(supportSelection.schemaVersion === "D14SupportSelection@6" ||
        supportSelection.schemaVersion === "D14SupportSelection@7" ||
        supportSelection.schemaVersion === "D14SupportSelection@8" ||
        supportSelection.schemaVersion === "D14SupportSelection@9" ||
        supportSelection.schemaVersion === "D14SupportSelection@10" ||
        supportSelection.schemaVersion === "D14SupportSelection@11" ||
        supportSelection.schemaVersion === "D14SupportSelection@12" ||
        supportSelection.schemaVersion === "D14SupportSelection@13" ||
        supportSelection.schemaVersion === "D14SupportSelection@14" ||
        supportSelection.schemaVersion === "D14SupportSelection@15" ||
        supportSelection.schemaVersion === "D14SupportSelection@16" ||
        supportSelection.schemaVersion === "D14SupportSelection@17" ||
        supportSelection.schemaVersion === "D14SupportSelection@18"
          ? { recoveryModel: supportSelection.recoveryModel }
          : {}),
        ...(supportSelection.schemaVersion === "D14SupportSelection@7" ||
        supportSelection.schemaVersion === "D14SupportSelection@8" ||
        supportSelection.schemaVersion === "D14SupportSelection@9" ||
        supportSelection.schemaVersion === "D14SupportSelection@10" ||
        supportSelection.schemaVersion === "D14SupportSelection@11" ||
        supportSelection.schemaVersion === "D14SupportSelection@12" ||
        supportSelection.schemaVersion === "D14SupportSelection@13" ||
        supportSelection.schemaVersion === "D14SupportSelection@14" ||
        supportSelection.schemaVersion === "D14SupportSelection@15" ||
        supportSelection.schemaVersion === "D14SupportSelection@16" ||
        supportSelection.schemaVersion === "D14SupportSelection@17" ||
        supportSelection.schemaVersion === "D14SupportSelection@18"
          ? { sharedSupportModel: supportSelection.sharedSupportModel }
          : {}),
        ...(supportSelection.schemaVersion === "D14SupportSelection@8" ||
        supportSelection.schemaVersion === "D14SupportSelection@9" ||
        supportSelection.schemaVersion === "D14SupportSelection@10" ||
        supportSelection.schemaVersion === "D14SupportSelection@11" ||
        supportSelection.schemaVersion === "D14SupportSelection@12" ||
        supportSelection.schemaVersion === "D14SupportSelection@13" ||
        supportSelection.schemaVersion === "D14SupportSelection@14" ||
        supportSelection.schemaVersion === "D14SupportSelection@15" ||
        supportSelection.schemaVersion === "D14SupportSelection@16" ||
        supportSelection.schemaVersion === "D14SupportSelection@17" ||
        supportSelection.schemaVersion === "D14SupportSelection@18"
          ? { componentSupportModel: supportSelection.componentSupportModel }
          : {}),
        supportScenarios: supportSelection.supportScenarios,
        turns: supportSelection.turns,
      })
    : null;
  const supportChannels = supportSelection
    ? { supportReadiness: conditionalSupportReadinessSchema }
    : {};
  const supportCacheDependencies = supportSelection
    ? {
        ...(options?.componentWindows
          ? { [D14_COMPONENT_SUPPORT_POLICY.version]: D14_COMPONENT_SUPPORT_POLICY }
          : options?.physicalSupportWindows
            ? {
                [D14_PHYSICAL_RESPONSE_SUPPORT_POLICY.version]:
                  D14_PHYSICAL_RESPONSE_SUPPORT_POLICY,
              }
            : options?.physicalRecoveryWindows
              ? {
                  [D14_PHYSICAL_RECOVERY_SUPPORT_POLICY.version]:
                    D14_PHYSICAL_RECOVERY_SUPPORT_POLICY,
                }
              : options?.startingFrameWindows
                ? { [D14_STARTING_FRAME_SUPPORT_POLICY.version]: D14_STARTING_FRAME_SUPPORT_POLICY }
                : options?.permanentTutorWindows
                  ? {
                      [D14_PERMANENT_TUTOR_SUPPORT_POLICY.version]:
                        D14_PERMANENT_TUTOR_SUPPORT_POLICY,
                    }
                  : options?.tutorGrammarV2
                    ? {
                        [D14_EXTENDED_TUTOR_SUPPORT_POLICY.version]:
                          D14_EXTENDED_TUTOR_SUPPORT_POLICY,
                      }
                    : options?.tutorWindows
                      ? { [D14_TUTOR_SUPPORT_POLICY.version]: D14_TUTOR_SUPPORT_POLICY }
                      : {}),
        [SOURCE_SUPPORT_OBSERVED_POLICY.version]: SOURCE_SUPPORT_OBSERVED_POLICY,
        [SHARED_SUPPORT_TRANSITION_POLICY.version]: SHARED_SUPPORT_TRANSITION_POLICY,
        SupportSelection: supportSelection,
      }
    : {};
  const sampleContract = options?.equipmentProtectionWindows
    ? "JointFeasibilityReport@20"
    : options?.attachmentDrawWindows
      ? "JointFeasibilityReport@19"
      : options?.scheduledDrawWindows
        ? "JointFeasibilityReport@18"
        : options?.modalSelectionWindows
          ? "JointFeasibilityReport@17"
          : options?.selectionAccessWindows
            ? "JointFeasibilityReport@16"
            : options?.additionalTutorWindows
              ? "JointFeasibilityReport@15"
              : options?.sampledChanceDemand
                ? "JointFeasibilityReport@14"
                : options?.deferredPolicyEvaluation
                  ? "JointFeasibilityReport@13"
                  : options?.dynamicTutors
                    ? "JointFeasibilityReport@12"
                    : options?.boundedTutorGrammar
                      ? "JointFeasibilityReport@11"
                      : options?.componentWindows
                        ? "JointFeasibilityReport@10"
                        : options?.startingFrameWindows
                          ? "JointFeasibilityReport@9"
                          : options?.permanentTutorWindows
                            ? "JointFeasibilityReport@8"
                            : options?.tutorGrammarV2
                              ? "JointFeasibilityReport@7"
                              : options?.tutorWindows
                                ? "JointFeasibilityReport@6"
                                : options?.permissionWindows
                                  ? "JointFeasibilityReport@5"
                                  : "JointFeasibilityReport@4";
  const samplePolicy = options?.equipmentProtectionWindows
    ? D14_EQUIPMENT_PROTECTION_READINESS_POLICY
    : options?.attachmentDrawWindows
      ? D14_ATTACHMENT_DRAW_READINESS_POLICY
      : options?.scheduledDrawWindows
        ? D14_SCHEDULED_DRAW_READINESS_POLICY
        : options?.modalSelectionWindows
          ? D14_MODAL_SELECTION_READINESS_POLICY
          : options?.selectionAccessWindows
            ? D14_SELECTION_READINESS_POLICY
            : options?.additionalTutorWindows
              ? D14_ADDITIONAL_READINESS_POLICY
              : options?.sampledChanceDemand
                ? D14_DEMANDED_READINESS_POLICY
                : options?.deferredPolicyEvaluation
                  ? D14_RANKED_READINESS_POLICY
                  : options?.dynamicTutors
                    ? D14_DYNAMIC_TUTOR_READINESS_POLICY
                    : options?.boundedTutorGrammar
                      ? D14_BOUNDED_TUTOR_READINESS_POLICY
                      : options?.componentWindows
                        ? D14_COMPONENT_READINESS_POLICY
                        : options?.startingFrameWindows
                          ? D14_STARTING_FRAME_READINESS_POLICY
                          : options?.permanentTutorWindows
                            ? D14_PERMANENT_TUTOR_READINESS_POLICY
                            : options?.tutorGrammarV2
                              ? D14_EXTENDED_TUTOR_READINESS_POLICY
                              : options?.tutorWindows
                                ? D14_TUTOR_READINESS_POLICY
                                : options?.permissionWindows
                                  ? D14_PERMISSION_READINESS_POLICY
                                  : D14_SAMPLED_READINESS_POLICY;
  const sampledNode = options?.sampledWindows
    ? createD14SampledReadinessNode({
        ...options.sampledWindows,
        sampling: options.sampledWindows.selection,
      })
    : null;
  const sampleChannels = options?.sampledWindows
    ? { sampledReadiness: sampledReadinessSchema }
    : {};
  function sampledInput(
    aligned: Module3AlignedInput,
    ledger: import("../contracts").FinalLedgerV2,
  ) {
    return {
      basic: aligned.basic,
      advanced: aligned.advanced,
      finalLedger: ledger,
      ruleReference: options!.sampledWindows!.reference,
    };
  }
  function assertSample(
    aligned: Module3AlignedInput,
    ledger: import("../contracts").FinalLedgerV2,
    report: unknown,
  ) {
    if (!sampledNode) throw new Error("Missing configured sampled readiness verifier");
    sampledNode.validateOutput!(sampledInput(aligned, ledger), { sampledReadiness: report });
  }
  function assertSupport(
    aligned: Module3AlignedInput,
    ledger: import("../contracts").FinalLedgerV2,
    report: unknown,
  ) {
    if (!supportNode) throw new Error("Missing configured shared support source verifier");
    supportNode.validateOutput!(sampledInput(aligned, ledger), { supportReadiness: report });
  }
  function supportRequest(
    aligned: Module3AlignedInput,
    ledger: import("../contracts").FinalLedgerV2,
  ) {
    return {
      basic: aligned.basic,
      ledger,
      reference: options!.sampledWindows!.reference,
      turns: supportSelection!.turns,
      knownComboInput: knownComboWindowInputSchema.parse({
        schemaVersion: "KnownComboWindowInput@1",
        snapshotHash: aligned.snapshotHash,
        cardFactsHash: hash(aligned.basic.cardFacts),
        sourceHandoffHash: hash(aligned.advanced),
        evaluationMode: aligned.advanced.knownCombos.evaluationMode,
        retrieval: aligned.advanced.knownCombos.retrieval,
        routeGroups: aligned.advanced.knownCombos.routeGroups,
      }),
    };
  }
  const registry = new NodeRegistry();
  const alignedSchema = options?.roleAware
    ? module3AlignedInputV2Schema
    : module3AlignedInputV1Schema;
  const alignedContract = options?.roleAware ? "Module3AlignedInput@2" : "Module3AlignedInput@1";

  const rawInputSchema = z.strictObject({
    basic: options?.roleAware ? basicAnalysisHandoffV9Schema : basicAnalysisHandoffV7Schema,
    advanced: advancedAnalysisHandoffV4Schema,
    policies: module3PolicyBundleSchema,
    reviewPackage: options?.reviewProvider
      ? onlineReviewPackageV2Schema.nullable()
      : onlineReviewPackageV2Schema,
    playerIntent: playerIntentDeclarationSchema.nullable(),
  });

  const alignedChannel = z.strictObject({ alignedInput: alignedSchema });
  const reviewChannel = z.strictObject({ reviewResult: onlineReviewResultV2Schema });
  const ledgerChannel = z.strictObject({ finalLedger: finalLedgerV2Schema });
  const feasibilityChannel = z.strictObject({ jointFeasibility: jointFeasibilityReportSchema });
  const featureChannel = z.strictObject({ featureVector: deckFeatureVectorV2Schema });
  const powerChannel = z.strictObject({ powerEstimate: powerEstimateV2Schema });
  const bracketChannel = z.strictObject({ bracketAssessment: bracketAssessmentV2Schema });
  const confidenceChannel = z.strictObject({
    evidenceConfidence: evidenceConfidenceAssessmentV2Schema,
  });
  const handoffChannel = z.strictObject({ reviewHandoff: reviewEvaluationHandoffSchema });

  registry.register(
    defineDeterministicNode({
      manifest: options?.roleAware
        ? {
            ...M3_INPUT_V1_MANIFEST,
            version: options?.equipmentProtectionWindows
              ? "1.23.0"
              : options?.attachmentDrawWindows
                ? "1.22.0"
                : options?.scheduledDrawWindows
                  ? "1.21.0"
                  : options?.drawChoiceReferences
                    ? "1.20.0"
                    : options?.modalSelectionWindows
                      ? "1.19.0"
                      : options?.drawTriggerOpportunities
                        ? "1.18.0"
                        : options?.selectionAccessWindows
                          ? "1.17.0"
                          : options?.drawPaymentScopes
                            ? "1.16.0"
                            : options?.additionalTutorWindows
                              ? "1.15.0"
                              : options?.sampledChanceDemand
                                ? "1.14.0"
                                : options?.deferredPolicyEvaluation
                                  ? "1.13.0"
                                  : options?.dynamicTutors
                                    ? "1.12.0"
                                    : options?.boundedTutorGrammar
                                      ? "1.11.0"
                                      : options?.tutorUseFacts
                                        ? "1.10.0"
                                        : options?.drawTriggerFactors
                                          ? "1.9.0"
                                          : options?.drawScalingReferences
                                            ? "1.8.0"
                                            : options?.readinessConsumption
                                              ? "1.7.0"
                                              : options?.conditionalRoleReferences
                                                ? "1.6.0"
                                                : options?.lifecycleRoles
                                                  ? "1.5.0"
                                                  : options?.stackInteractions
                                                    ? "1.4.0"
                                                    : options?.topLibraryConsumption
                                                      ? "1.3.0"
                                                      : "1.2.0",
            inputSchema: "BasicAnalysisHandoff@9 + AdvancedAnalysisHandoff@4",
            outputSchema: "Module3AlignedInput@2",
          }
        : M3_INPUT_V1_MANIFEST,
      inputSchema: rawInputSchema,
      outputSchema: alignedChannel,
      reads: {
        basic: options?.roleAware ? "BasicAnalysisHandoff@9" : "BasicAnalysisHandoff@7",
        advanced: "AdvancedAnalysisHandoff@4",
        policies: "Module3PolicyBundle@1",
        reviewPackage: "OnlineReviewPackageV2@1",
        playerIntent: "PlayerIntentDeclaration@1|null",
      },
      writes: { alignedInput: alignedContract },
      execute: (raw) => {
        const parsed = rawInputSchema.parse(raw);
        return {
          alignedInput: alignModule3Inputs(
            parsed,
            options?.topLibraryConsumption,
            options?.stackInteractions,
            options?.lifecycleRoles,
            options?.conditionalRoleReferences,
            options?.drawScalingReferences,
            options?.drawTriggerFactors,
            options?.tutorUseFacts,
            options?.drawPaymentScopes,
            options?.drawTriggerOpportunities,
            options?.drawChoiceReferences,
            options?.equipmentProtectionWindows,
          ),
        };
      },
    }),
  );

  if (options?.reviewProvider) {
    const providerOpts = options.reviewProvider;
    registry.register(
      defineSemanticNode({
        manifest: A31_REVIEW_V3_MANIFEST,
        inputSchema: alignedChannel,
        outputSchema: reviewChannel,
        reads: { alignedInput: alignedContract },
        writes: { reviewResult: "OnlineReviewResultV2@1" },
        execute: async (raw) => {
          const { alignedInput } = alignedChannel.parse(raw);
          if (alignedInput.reviewPackage) {
            return {
              reviewResult: validateOnlineReviewV2(
                alignedInput.basic,
                alignedInput.advanced,
                alignedInput.reviewPackage,
              ),
            };
          }
          const execution = await executeA31WithModelProvider({
            basic: alignedInput.basic,
            advanced: alignedInput.advanced,
            provider: providerOpts.provider,
            modelSnapshot: providerOpts.modelSnapshot,
            maximumOutputTokens: providerOpts.maximumOutputTokens,
            timeoutMs: providerOpts.timeoutMs,
          });
          return { reviewResult: execution.reviewResult };
        },
      }),
    );
  } else {
    registry.register(
      defineDeterministicNode({
        manifest: A31_REVIEW_V3_IMPORT_MANIFEST,
        inputSchema: alignedChannel,
        outputSchema: reviewChannel,
        reads: { alignedInput: alignedContract },
        writes: { reviewResult: "OnlineReviewResultV2@1" },
        execute: (raw) => {
          const { alignedInput } = alignedChannel.parse(raw);
          if (!alignedInput.reviewPackage) {
            throw new Error(
              `A-31@${A31_REVIEW_V3_VERSION} import mode requires a non-null reviewPackage.`,
            );
          }
          return {
            reviewResult: validateOnlineReviewV2(
              alignedInput.basic,
              alignedInput.advanced,
              alignedInput.reviewPackage,
            ),
          };
        },
      }),
    );
  }

  const a32InputSchema = z.strictObject({
    alignedInput: alignedSchema,
    reviewResult: onlineReviewResultV2Schema,
  });
  registry.register(
    defineDeterministicNode({
      manifest: A32_LEDGER_V4_MANIFEST,
      inputSchema: a32InputSchema,
      outputSchema: ledgerChannel,
      reads: {
        alignedInput: alignedContract,
        reviewResult: "OnlineReviewResultV2@1",
      },
      writes: { finalLedger: "FinalLedgerV2@1" },
      execute: (raw) => {
        const { alignedInput, reviewResult } = a32InputSchema.parse(raw);
        return { finalLedger: buildFinalLedgerV2(alignedInput.advanced, reviewResult) };
      },
    }),
  );

  const d14InputSchema = z.strictObject({
    ...(options?.numericRoleScores
      ? {
          numericRoleEvaluation: z.custom<WorkflowNumericRoles>(
            (v) => typeof v === "object" && v !== null && "workflowBindingHash" in v,
          ),
        }
      : {}),
    alignedInput: alignedSchema,
    finalLedger: finalLedgerV2Schema,
  });
  registry.register(
    defineDeterministicNode({
      manifest:
        options?.roleAware || options?.numericRoleScores
          ? {
              ...D14_FEASIBILITY_V1_MANIFEST,
              version:
                options?.numericRoleScores && !options.roleAware
                  ? "2.67.0"
                  : options?.equipmentProtectionWindows
                    ? "2.66.0"
                    : options?.attachmentDrawWindows
                      ? "2.63.0"
                      : options?.scheduledDrawWindows
                        ? "2.60.0"
                        : options?.drawChoiceReferences
                          ? "2.57.0"
                          : options?.modalSelectionWindows
                            ? "2.56.0"
                            : options?.drawTriggerOpportunities
                              ? "2.53.0"
                              : options?.selectionAccessWindows
                                ? "2.52.0"
                                : options?.drawPaymentScopes
                                  ? "2.49.0"
                                  : options?.additionalTutorWindows
                                    ? "2.48.0"
                                    : options?.sampledChanceDemand
                                      ? "2.45.0"
                                      : options?.deferredPolicyEvaluation
                                        ? "2.42.0"
                                        : options?.dynamicTutors
                                          ? "2.39.0"
                                          : options?.boundedTutorGrammar
                                            ? "2.35.0"
                                            : options?.tutorUseFacts
                                              ? "2.33.0"
                                              : options?.drawTriggerFactors
                                                ? "2.32.0"
                                                : options?.drawScalingReferences
                                                  ? "2.31.0"
                                                  : options?.conditionalRoleReferences
                                                    ? "2.30.0"
                                                    : options?.lifecycleRoles
                                                      ? "2.29.0"
                                                      : options?.stackInteractions
                                                        ? "2.28.0"
                                                        : options?.componentWindows
                                                          ? "2.27.0"
                                                          : options?.physicalSupportWindows
                                                            ? "2.24.0"
                                                            : options?.physicalRecoveryWindows
                                                              ? "2.22.0"
                                                              : options?.startingFrameWindows
                                                                ? "2.20.0"
                                                                : options?.permanentTutorWindows
                                                                  ? "2.17.0"
                                                                  : options?.tutorGrammarV2
                                                                    ? "2.14.0"
                                                                    : options?.tutorWindows
                                                                      ? "2.11.0"
                                                                      : supportSelection
                                                                        ? "2.8.0"
                                                                        : options?.permissionWindows
                                                                          ? "2.6.0"
                                                                          : options?.sampledWindows
                                                                            ? "2.4.0"
                                                                            : "1.4.0",
              inputSchema: `${options?.roleAware ? "Module3AlignedInput@2" : "Module3AlignedInput@1"} + FinalLedgerV2@1${options?.numericRoleScores ? " + WorkflowNumericRoleEvaluation@1" : ""}`,
              ...(options?.sampledWindows
                ? {
                    timeoutMs: 180000,
                    outputSchema:
                      "JointFeasibilityReport@1 + " +
                      sampleContract +
                      (supportSelection ? " + " + supportContract : ""),
                    responsibility:
                      "Produce structural feasibility and separately labeled conditional starting-frame estimates; do not substitute readiness for full route execution.",
                  }
                : {}),
              cacheDependencies: bindNodeCacheDependencies({
                ...(options?.attachmentDrawWindows
                  ? {
                      [D14_ATTACHMENT_DRAW_READINESS_POLICY.version]:
                        D14_ATTACHMENT_DRAW_READINESS_POLICY,
                      [D14_ATTACHMENT_DRAW_SUPPORT_POLICY.version]:
                        D14_ATTACHMENT_DRAW_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.scheduledDrawWindows
                  ? {
                      [D14_SCHEDULED_DRAW_READINESS_POLICY.version]:
                        D14_SCHEDULED_DRAW_READINESS_POLICY,
                      [D14_SCHEDULED_DRAW_SUPPORT_POLICY.version]:
                        D14_SCHEDULED_DRAW_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.modalSelectionWindows
                  ? {
                      [D14_MODAL_SELECTION_READINESS_POLICY.version]:
                        D14_MODAL_SELECTION_READINESS_POLICY,
                      [D14_MODAL_SELECTION_SUPPORT_POLICY.version]:
                        D14_MODAL_SELECTION_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.selectionAccessWindows
                  ? {
                      [D14_SELECTION_READINESS_POLICY.version]: D14_SELECTION_READINESS_POLICY,
                      [D14_SELECTION_SUPPORT_POLICY.version]: D14_SELECTION_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.additionalTutorWindows
                  ? {
                      [D14_ADDITIONAL_READINESS_POLICY.version]: D14_ADDITIONAL_READINESS_POLICY,
                      [D14_ADDITIONAL_SUPPORT_POLICY.version]: D14_ADDITIONAL_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.sampledChanceDemand
                  ? {
                      [D14_DEMANDED_READINESS_POLICY.version]: D14_DEMANDED_READINESS_POLICY,
                      [D14_DEMANDED_SUPPORT_POLICY.version]: D14_DEMANDED_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.deferredPolicyEvaluation
                  ? {
                      [D14_RANKED_READINESS_POLICY.version]: D14_RANKED_READINESS_POLICY,
                      [D14_RANKED_SUPPORT_POLICY.version]: D14_RANKED_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.dynamicTutors
                  ? {
                      [D14_DYNAMIC_TUTOR_READINESS_POLICY.version]:
                        D14_DYNAMIC_TUTOR_READINESS_POLICY,
                      [D14_DYNAMIC_TUTOR_SUPPORT_POLICY.version]: D14_DYNAMIC_TUTOR_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.boundedTutorGrammar
                  ? {
                      [D14_BOUNDED_TUTOR_READINESS_POLICY.version]:
                        D14_BOUNDED_TUTOR_READINESS_POLICY,
                      [D14_BOUNDED_TUTOR_SUPPORT_POLICY.version]: D14_BOUNDED_TUTOR_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.equipmentProtectionWindows
                  ? {
                      [D14_EQUIPMENT_PROTECTION_READINESS_POLICY.version]:
                        D14_EQUIPMENT_PROTECTION_READINESS_POLICY,
                      [D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY.version]:
                        D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY,
                      [PROTECTION_ATTACHMENT_PROJECTION_POLICY.version]:
                        PROTECTION_ATTACHMENT_PROJECTION_POLICY,
                    }
                  : {}),
                ...(options?.benefitOwnership
                  ? { [HAND_FILTERING_BENEFIT_POLICY.version]: HAND_FILTERING_BENEFIT_POLICY }
                  : {}),
                ...(options?.drawChoiceReferences
                  ? {
                      [ROLE_EFFECTIVENESS_V8_POLICY.version]: ROLE_EFFECTIVENESS_V8_POLICY,
                      [PER_CARD_DRAW_CHOICE_POLICY.version]: PER_CARD_DRAW_CHOICE_POLICY,
                      PerCardDrawChoiceContract: { schemaVersion: "DrawTriggerFactors@4" },
                    }
                  : {}),
                ...(options?.drawTriggerOpportunities
                  ? {
                      [ROLE_EFFECTIVENESS_V7_POLICY.version]: ROLE_EFFECTIVENESS_V7_POLICY,
                      DrawTriggerOpportunityContract: { schemaVersion: "DrawTriggerFactors@3" },
                    }
                  : {}),
                ...(options?.drawPaymentScopes
                  ? { DrawTriggerPaymentScopeContract: { schemaVersion: "DrawTriggerFactors@2" } }
                  : {}),
                ...(options?.tutorUseFacts
                  ? { TutorUseFactsContract: { schemaVersion: "TutorUseFacts@1" } }
                  : {}),
                ...(options?.drawTriggerFactors
                  ? { [ROLE_EFFECTIVENESS_V6_POLICY.version]: ROLE_EFFECTIVENESS_V6_POLICY }
                  : {}),
                ...(options?.drawScalingReferences
                  ? { [ROLE_EFFECTIVENESS_V5_POLICY.version]: ROLE_EFFECTIVENESS_V5_POLICY }
                  : {}),
                ...(options?.readinessConsumption
                  ? { [READINESS_VALUE_POLICY.version]: READINESS_VALUE_POLICY }
                  : {}),
                ...(options?.stackInteractions
                  ? { [ROLE_EFFECTIVENESS_V2_POLICY.version]: ROLE_EFFECTIVENESS_V2_POLICY }
                  : {}),
                ...supportCacheDependencies,
                ...(options?.topLibraryConsumption
                  ? {
                      [ROLE_RESOURCE_ACCESS_REFERENCE_V2_POLICY.version]:
                        ROLE_RESOURCE_ACCESS_REFERENCE_V2_POLICY,
                      [ROLE_AGGREGATION_V4_POLICY.version]: ROLE_AGGREGATION_V4_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V4_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V4_POLICY,
                      [ROLE_CONTEXT_SCORE_V5_POLICY.version]: ROLE_CONTEXT_SCORE_V5_POLICY,
                    }
                  : {}),
                ...(options?.resourceConsumption
                  ? {
                      [ROLE_AGGREGATION_V3_POLICY.version]: ROLE_AGGREGATION_V3_POLICY,
                      [ROLE_RESOURCE_ACCESS_REFERENCE_POLICY.version]:
                        ROLE_RESOURCE_ACCESS_REFERENCE_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V3_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V3_POLICY,
                      [ROLE_CONTEXT_SCORE_V4_POLICY.version]: ROLE_CONTEXT_SCORE_V4_POLICY,
                      ROLE_CONTEXT_SCORE_V5_POLICY,
                    }
                  : {}),
                ...(options?.filteringConsumption
                  ? {
                      [ROLE_FILTERING_CONSUMPTION_POLICY.version]:
                        ROLE_FILTERING_CONSUMPTION_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V2_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V2_POLICY,
                      [ROLE_CONTEXT_SCORE_V3_POLICY.version]: ROLE_CONTEXT_SCORE_V3_POLICY,
                    }
                  : {}),
                ...(options?.sampledWindows
                  ? {
                      [samplePolicy.version]: samplePolicy,
                      SamplingSelection: sampledSelection,
                      PinnedWindowRules: options.sampledWindows.reference,
                    }
                  : {}),
                [SLOT_ACCESS_POLICY.version]: SLOT_ACCESS_POLICY,
                [TUTOR_ACCESS_POLICY.version]: TUTOR_ACCESS_POLICY,
                [ACCESS_EVENT_POLICY.version]: ACCESS_EVENT_POLICY,
                [WINDOW_STATE_POLICY.version]: WINDOW_STATE_POLICY,
              }),
            }
          : D14_FEASIBILITY_V1_MANIFEST,
      inputSchema: d14InputSchema,
      outputSchema: options?.sampledWindows
        ? feasibilityChannel.extend({ ...sampleChannels, ...supportChannels })
        : feasibilityChannel,
      reads: {
        ...(options?.numericRoleScores
          ? { numericRoleEvaluation: "WorkflowNumericRoleEvaluation@1" }
          : {}),
        alignedInput: alignedContract,
        finalLedger: "FinalLedgerV2@1",
      },
      writes: {
        ...(supportSelection ? { supportReadiness: supportContract } : {}),
        jointFeasibility: "JointFeasibilityReport@1",
        ...(options?.sampledWindows ? { sampledReadiness: sampleContract } : {}),
      },
      execute: (raw) => {
        const { alignedInput, finalLedger, ...numericInputs } = d14InputSchema.parse(raw);
        const numericRoleEvaluation = options?.numericRoleScores
          ? (numericInputs.numericRoleEvaluation as WorkflowNumericRoles)
          : undefined;
        if (
          Boolean(options?.tutorUseFacts) !==
          Boolean(
            alignedInput.basic.schemaVersion === "BasicAnalysisHandoff@9" &&
            [
              "RoleEvidence@8",
              "RoleEvidence@9",
              "RoleEvidence@10",
              "RoleEvidence@11",
              "RoleEvidence@12",
            ].includes(alignedInput.basic.roleEffectiveness.schemaVersion),
          )
        )
          throw new Error("Tutor facts require the explicit D-14 consumer");
        return {
          ...(supportSelection
            ? {
                supportReadiness: evaluateD14SupportReadiness(
                  supportRequest(alignedInput, finalLedger),
                  options!.sampledWindows!.reader,
                  supportSelection,
                ),
              }
            : {}),
          ...(options?.sampledWindows
            ? {
                sampledReadiness: evaluateD14SampledReadiness(
                  {
                    basic: alignedInput.basic,
                    ledger: finalLedger,
                    reference: options.sampledWindows.reference,
                    knownComboInput: knownComboWindowInputSchema.parse({
                      schemaVersion: "KnownComboWindowInput@1",
                      snapshotHash: alignedInput.snapshotHash,
                      cardFactsHash: hash(alignedInput.basic.cardFacts),
                      sourceHandoffHash: hash(alignedInput.advanced),
                      evaluationMode: alignedInput.advanced.knownCombos.evaluationMode,
                      retrieval: alignedInput.advanced.knownCombos.retrieval,
                      routeGroups: alignedInput.advanced.knownCombos.routeGroups,
                    }),
                  },
                  options.sampledWindows.reader,
                  options.sampledWindows.selection,
                ),
              }
            : {}),
          jointFeasibility: analyzeJointFeasibility(
            alignedInput.basic,
            alignedInput.advanced,
            finalLedger,
            alignedInput.policies.feasibility,
            numericRoleEvaluation,
          ),
        };
      },
    }),
  );

  const numericSchema = z.custom<WorkflowNumericRoles>(
    (v) => typeof v === "object" && v !== null && "workflowBindingHash" in v,
  );
  const r40InputSchema = z.strictObject({
    ...(options?.numericRoleScores ? { numericRoleEvaluation: numericSchema } : {}),
    ...supportChannels,
    ...sampleChannels,
    alignedInput: alignedSchema,
    finalLedger: finalLedgerV2Schema,
    jointFeasibility: jointFeasibilityReportSchema,
    ...(options?.roleContext ? { reviewResult: onlineReviewResultV2Schema } : {}),
  });
  function calculateR40(raw: unknown) {
    const {
      alignedInput,
      finalLedger,
      jointFeasibility,
      reviewResult,
      sampledReadiness,
      supportReadiness,
    } = r40InputSchema.parse(raw);
    if (
      Boolean(options?.tutorUseFacts) !==
      Boolean(
        alignedInput.basic.schemaVersion === "BasicAnalysisHandoff@9" &&
        [
          "RoleEvidence@8",
          "RoleEvidence@9",
          "RoleEvidence@10",
          "RoleEvidence@11",
          "RoleEvidence@12",
        ].includes(alignedInput.basic.roleEffectiveness.schemaVersion),
      )
    )
      throw new Error("Tutor facts require the explicit R-40 consumer");
    if (
      Boolean(options?.drawTriggerFactors) !==
      Boolean(
        alignedInput.basic.schemaVersion === "BasicAnalysisHandoff@9" &&
        [
          "RoleEvidence@7",
          "RoleEvidence@8",
          "RoleEvidence@9",
          "RoleEvidence@10",
          "RoleEvidence@11",
          "RoleEvidence@12",
        ].includes(alignedInput.basic.roleEffectiveness.schemaVersion),
      )
    )
      throw new Error("R-40 draw trigger factor consumer version mismatch");
    if (
      Boolean(options?.drawScalingReferences) !==
      Boolean(
        alignedInput.basic.schemaVersion === "BasicAnalysisHandoff@9" &&
        [
          "RoleEvidence@6",
          "RoleEvidence@7",
          "RoleEvidence@8",
          "RoleEvidence@9",
          "RoleEvidence@10",
          "RoleEvidence@11",
          "RoleEvidence@12",
        ].includes(alignedInput.basic.roleEffectiveness.schemaVersion),
      )
    )
      throw new Error("R-40 draw scaling reference consumer version mismatch");
    if (
      Boolean(options?.conditionalRoleReferences) !==
      Boolean(
        alignedInput.basic.schemaVersion === "BasicAnalysisHandoff@9" &&
        [
          "RoleEvidence@5",
          "RoleEvidence@6",
          "RoleEvidence@7",
          "RoleEvidence@8",
          "RoleEvidence@9",
          "RoleEvidence@10",
          "RoleEvidence@11",
          "RoleEvidence@12",
        ].includes(alignedInput.basic.roleEffectiveness.schemaVersion),
      )
    )
      throw new Error("R-40 conditional reference consumer version mismatch");
    if (
      Boolean(options?.lifecycleRoles) !==
      Boolean(
        alignedInput.basic.schemaVersion === "BasicAnalysisHandoff@9" &&
        [
          "RoleEvidence@4",
          "RoleEvidence@5",
          "RoleEvidence@6",
          "RoleEvidence@7",
          "RoleEvidence@8",
          "RoleEvidence@9",
          "RoleEvidence@10",
          "RoleEvidence@11",
          "RoleEvidence@12",
        ].includes(alignedInput.basic.roleEffectiveness.schemaVersion),
      )
    )
      throw new Error("R-40 lifecycle role consumer version mismatch");
    if (
      Boolean(options?.stackInteractions) !==
      Boolean(
        alignedInput.basic.schemaVersion === "BasicAnalysisHandoff@9" &&
        [
          "RoleEvidence@3",
          "RoleEvidence@4",
          "RoleEvidence@5",
          "RoleEvidence@6",
          "RoleEvidence@7",
          "RoleEvidence@8",
          "RoleEvidence@9",
          "RoleEvidence@10",
          "RoleEvidence@11",
          "RoleEvidence@12",
        ].includes(alignedInput.basic.roleEffectiveness.schemaVersion),
      )
    )
      throw new Error("R-40 stack factor consumer version mismatch");
    if (options?.sampledWindows) assertSample(alignedInput, finalLedger, sampledReadiness);
    if (supportSelection) assertSupport(alignedInput, finalLedger, supportReadiness);
    if (
      options?.roleContext &&
      (alignedInput.basicHandoffHash !== hash(alignedInput.basic) ||
        alignedInput.advancedHandoffHash !== hash(alignedInput.advanced) ||
        alignedInput.snapshotHash !== alignedInput.basic.snapshot.contentHash)
    )
      throw new Error("R-40 aligned context header mismatch");
    const numericRoleEvaluation = options?.numericRoleScores
      ? numericSchema.parse((raw as Record<string, unknown>).numericRoleEvaluation)
      : undefined;
    if (numericRoleEvaluation)
      assertWorkflowNumericRoleEvaluation(alignedInput.basic, numericRoleEvaluation);
    if (
      (options?.roleContext || numericRoleEvaluation) &&
      hash(jointFeasibility) !==
        hash(
          analyzeJointFeasibility(
            alignedInput.basic,
            alignedInput.advanced,
            finalLedger,
            alignedInput.policies.feasibility,
            numericRoleEvaluation,
          ),
        )
    )
      throw new Error(
        "R-40 feasibility does not match the current parents, role evaluation and selected policy",
      );
    return aggregateDeckFeaturesV2(
      alignedInput.basic,
      alignedInput.advanced,
      finalLedger,
      jointFeasibility,
      alignedInput.policies.attribution,
      options?.roleContext || numericRoleEvaluation
        ? {
            ...(options?.roleContext
              ? { reviewResult: onlineReviewResultV2Schema.parse(reviewResult) }
              : {}),
            ...(numericRoleEvaluation ? { numericRoleEvaluation } : {}),
            ...(options?.abilityScope ? { abilityScope: true } : {}),
            ...(options?.modeAllocation ? { modeAllocation: true } : {}),
            ...(options?.filteringConsumption ? { filteringConsumption: true } : {}),
            ...(options?.resourceConsumption ? { resourceConsumption: true } : {}),
            ...(options?.topLibraryConsumption ? { topLibraryConsumption: true } : {}),
            ...(options?.readinessConsumption ? { readinessConsumption: true } : {}),
            ...(options?.drawScalingReferences ? { drawScalingReferences: true } : {}),
            ...(options?.drawTriggerFactors ? { drawTriggerFactors: true } : {}),
            ...(options?.drawPaymentScopes ? { drawPaymentScopes: true } : {}),
            ...(options?.tutorUseFacts ? { tutorUseFacts: true } : {}),
            ...(options?.boundedTutorGrammar ? { boundedTutorGrammar: true } : {}),
            ...(options?.dynamicTutors ? { dynamicTutors: true } : {}),
            ...(options?.deferredPolicyEvaluation ? { deferredPolicyEvaluation: true } : {}),
            ...(options?.sampledChanceDemand ? { sampledChanceDemand: true } : {}),
            ...(options?.additionalTutorWindows ? { additionalTutorWindows: true } : {}),
            ...(options?.selectionAccessWindows ? { selectionAccessWindows: true } : {}),
            ...(options?.drawTriggerOpportunities ? { drawTriggerOpportunities: true } : {}),
            ...(options?.modalSelectionWindows ? { modalSelectionWindows: true } : {}),
            ...(options?.drawChoiceReferences ? { drawChoiceReferences: true } : {}),
            ...(options?.scheduledDrawWindows ? { scheduledDrawWindows: true } : {}),
            ...(options?.attachmentDrawWindows ? { attachmentDrawWindows: true } : {}),
            ...(options?.equipmentProtectionWindows ? { equipmentProtectionWindows: true } : {}),
            ...(options?.benefitOwnership ? { benefitOwnership: true } : {}),
            ...(supportSelection
              ? { supportReadiness: conditionalSupportReadinessSchema.parse(supportReadiness) }
              : {}),
            ...(options?.sampledWindows
              ? { sampledReadiness: sampledReadinessSchema.parse(sampledReadiness) }
              : {}),
          }
        : undefined,
    );
  }
  registry.register(
    defineDeterministicNode({
      manifest:
        options?.roleAware || options?.numericRoleScores
          ? {
              ...R40_FEATURE_V2_MANIFEST,
              version:
                options?.numericRoleScores && !options.roleAware
                  ? "2.43.0"
                  : options?.numericRoleScores
                    ? "2.42.0"
                    : options?.equipmentProtectionWindows
                      ? "2.41.0"
                      : options?.benefitOwnership
                        ? "2.40.0"
                        : options?.attachmentDrawWindows
                          ? "2.39.0"
                          : options?.scheduledDrawWindows
                            ? "2.38.0"
                            : options?.drawChoiceReferences
                              ? "2.37.0"
                              : options?.modalSelectionWindows
                                ? "2.36.0"
                                : options?.drawTriggerOpportunities
                                  ? "2.35.0"
                                  : options?.selectionAccessWindows
                                    ? "2.34.0"
                                    : options?.drawPaymentScopes
                                      ? "2.33.0"
                                      : options?.additionalTutorWindows
                                        ? "2.32.0"
                                        : options?.sampledChanceDemand
                                          ? "2.31.0"
                                          : options?.deferredPolicyEvaluation
                                            ? "2.30.0"
                                            : options?.dynamicTutors
                                              ? "2.29.0"
                                              : options?.boundedTutorGrammar
                                                ? "2.28.0"
                                                : options?.tutorUseFacts
                                                  ? "2.27.0"
                                                  : options?.drawTriggerFactors
                                                    ? "2.26.0"
                                                    : options?.drawScalingReferences
                                                      ? "2.25.0"
                                                      : options?.readinessConsumption
                                                        ? "2.24.0"
                                                        : options?.conditionalRoleReferences
                                                          ? "2.23.0"
                                                          : options?.lifecycleRoles
                                                            ? "2.22.0"
                                                            : options?.stackInteractions
                                                              ? "2.21.0"
                                                              : options?.componentWindows
                                                                ? "2.20.0"
                                                                : options?.physicalSupportWindows
                                                                  ? "2.19.0"
                                                                  : options?.physicalRecoveryWindows
                                                                    ? "2.18.0"
                                                                    : options?.startingFrameWindows
                                                                      ? "2.17.0"
                                                                      : options?.permanentTutorWindows
                                                                        ? "2.16.0"
                                                                        : options?.tutorGrammarV2
                                                                          ? "2.15.0"
                                                                          : options?.tutorWindows
                                                                            ? "2.14.0"
                                                                            : supportSelection
                                                                              ? "2.13.0"
                                                                              : options?.topLibraryConsumption
                                                                                ? "2.12.0"
                                                                                : options?.resourceConsumption
                                                                                  ? "2.11.0"
                                                                                  : options?.permissionWindows
                                                                                    ? "2.10.0"
                                                                                    : options?.filteringConsumption
                                                                                      ? "2.9.0"
                                                                                      : options?.sampledWindows
                                                                                        ? "2.8.0"
                                                                                        : options?.modeAllocation
                                                                                          ? "2.7.0"
                                                                                          : options?.abilityScope
                                                                                            ? "2.6.0"
                                                                                            : options?.roleContext
                                                                                              ? "2.5.0"
                                                                                              : "2.4.0",
              ...(options?.roleContext
                ? {
                    responsibility:
                      "Aggregate current reviewed structural role context, preserve intrinsic baselines and assign each contextual synergy benefit to one selected use.",
                  }
                : {}),
              inputSchema:
                options?.numericRoleScores && !options?.roleAware
                  ? "Module3AlignedInput@1 + FinalLedgerV2@1 + JointFeasibilityReport@1 + WorkflowNumericRoleEvaluation@1"
                  : options?.sampledWindows
                    ? "Module3AlignedInput@2 + OnlineReviewResultV2@1 + FinalLedgerV2@1 + JointFeasibilityReport@1 + " +
                      sampleContract +
                      (supportSelection ? " + " + supportContract : "")
                    : options?.roleContext
                      ? "Module3AlignedInput@2 + OnlineReviewResultV2@1 + FinalLedgerV2@1 + JointFeasibilityReport@1"
                      : "Module3AlignedInput@2 + FinalLedgerV2@1 + JointFeasibilityReport@1",
              ...(options?.roleContext
                ? { dependencies: ["M3-INPUT", "A-31", "A-32", "D-14"] }
                : {}),
              cacheDependencies: bindNodeCacheDependencies({
                ...(options?.attachmentDrawWindows
                  ? {
                      [D14_ATTACHMENT_DRAW_READINESS_POLICY.version]:
                        D14_ATTACHMENT_DRAW_READINESS_POLICY,
                      [D14_ATTACHMENT_DRAW_SUPPORT_POLICY.version]:
                        D14_ATTACHMENT_DRAW_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.scheduledDrawWindows
                  ? {
                      [D14_SCHEDULED_DRAW_READINESS_POLICY.version]:
                        D14_SCHEDULED_DRAW_READINESS_POLICY,
                      [D14_SCHEDULED_DRAW_SUPPORT_POLICY.version]:
                        D14_SCHEDULED_DRAW_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.modalSelectionWindows
                  ? {
                      [D14_MODAL_SELECTION_READINESS_POLICY.version]:
                        D14_MODAL_SELECTION_READINESS_POLICY,
                      [D14_MODAL_SELECTION_SUPPORT_POLICY.version]:
                        D14_MODAL_SELECTION_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.selectionAccessWindows
                  ? {
                      [D14_SELECTION_READINESS_POLICY.version]: D14_SELECTION_READINESS_POLICY,
                      [D14_SELECTION_SUPPORT_POLICY.version]: D14_SELECTION_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.additionalTutorWindows
                  ? {
                      [D14_ADDITIONAL_READINESS_POLICY.version]: D14_ADDITIONAL_READINESS_POLICY,
                      [D14_ADDITIONAL_SUPPORT_POLICY.version]: D14_ADDITIONAL_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.sampledChanceDemand
                  ? {
                      [D14_DEMANDED_READINESS_POLICY.version]: D14_DEMANDED_READINESS_POLICY,
                      [D14_DEMANDED_SUPPORT_POLICY.version]: D14_DEMANDED_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.deferredPolicyEvaluation
                  ? {
                      [D14_RANKED_READINESS_POLICY.version]: D14_RANKED_READINESS_POLICY,
                      [D14_RANKED_SUPPORT_POLICY.version]: D14_RANKED_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.dynamicTutors
                  ? {
                      [D14_DYNAMIC_TUTOR_READINESS_POLICY.version]:
                        D14_DYNAMIC_TUTOR_READINESS_POLICY,
                      [D14_DYNAMIC_TUTOR_SUPPORT_POLICY.version]: D14_DYNAMIC_TUTOR_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.boundedTutorGrammar
                  ? {
                      [D14_BOUNDED_TUTOR_READINESS_POLICY.version]:
                        D14_BOUNDED_TUTOR_READINESS_POLICY,
                      [D14_BOUNDED_TUTOR_SUPPORT_POLICY.version]: D14_BOUNDED_TUTOR_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.equipmentProtectionWindows
                  ? {
                      [D14_EQUIPMENT_PROTECTION_READINESS_POLICY.version]:
                        D14_EQUIPMENT_PROTECTION_READINESS_POLICY,
                      [D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY.version]:
                        D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY,
                      [PROTECTION_ATTACHMENT_PROJECTION_POLICY.version]:
                        PROTECTION_ATTACHMENT_PROJECTION_POLICY,
                    }
                  : {}),
                ...(options?.benefitOwnership
                  ? { [HAND_FILTERING_BENEFIT_POLICY.version]: HAND_FILTERING_BENEFIT_POLICY }
                  : {}),
                ...(options?.drawChoiceReferences
                  ? {
                      [ROLE_EFFECTIVENESS_V8_POLICY.version]: ROLE_EFFECTIVENESS_V8_POLICY,
                      [PER_CARD_DRAW_CHOICE_POLICY.version]: PER_CARD_DRAW_CHOICE_POLICY,
                      PerCardDrawChoiceContract: { schemaVersion: "DrawTriggerFactors@4" },
                    }
                  : {}),
                ...(options?.drawTriggerOpportunities
                  ? {
                      [ROLE_EFFECTIVENESS_V7_POLICY.version]: ROLE_EFFECTIVENESS_V7_POLICY,
                      DrawTriggerOpportunityContract: { schemaVersion: "DrawTriggerFactors@3" },
                    }
                  : {}),
                ...(options?.drawPaymentScopes
                  ? { DrawTriggerPaymentScopeContract: { schemaVersion: "DrawTriggerFactors@2" } }
                  : {}),
                ...(options?.tutorUseFacts
                  ? { TutorUseFactsContract: { schemaVersion: "TutorUseFacts@1" } }
                  : {}),
                ...(options?.drawTriggerFactors
                  ? { [ROLE_EFFECTIVENESS_V6_POLICY.version]: ROLE_EFFECTIVENESS_V6_POLICY }
                  : {}),
                ...(options?.drawScalingReferences
                  ? { [ROLE_EFFECTIVENESS_V5_POLICY.version]: ROLE_EFFECTIVENESS_V5_POLICY }
                  : {}),
                ...(options?.readinessConsumption
                  ? { [READINESS_VALUE_POLICY.version]: READINESS_VALUE_POLICY }
                  : {}),
                ...(options?.stackInteractions
                  ? { [ROLE_EFFECTIVENESS_V2_POLICY.version]: ROLE_EFFECTIVENESS_V2_POLICY }
                  : {}),
                ...supportCacheDependencies,
                ...(options?.topLibraryConsumption
                  ? {
                      [ROLE_RESOURCE_ACCESS_REFERENCE_V2_POLICY.version]:
                        ROLE_RESOURCE_ACCESS_REFERENCE_V2_POLICY,
                      [ROLE_AGGREGATION_V4_POLICY.version]: ROLE_AGGREGATION_V4_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V4_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V4_POLICY,
                      [ROLE_CONTEXT_SCORE_V5_POLICY.version]: ROLE_CONTEXT_SCORE_V5_POLICY,
                    }
                  : {}),
                ...(options?.resourceConsumption
                  ? {
                      [ROLE_AGGREGATION_V3_POLICY.version]: ROLE_AGGREGATION_V3_POLICY,
                      [ROLE_RESOURCE_ACCESS_REFERENCE_POLICY.version]:
                        ROLE_RESOURCE_ACCESS_REFERENCE_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V3_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V3_POLICY,
                      [ROLE_CONTEXT_SCORE_V4_POLICY.version]: ROLE_CONTEXT_SCORE_V4_POLICY,
                      ROLE_CONTEXT_SCORE_V5_POLICY,
                    }
                  : {}),
                ...(options?.filteringConsumption
                  ? {
                      [ROLE_FILTERING_CONSUMPTION_POLICY.version]:
                        ROLE_FILTERING_CONSUMPTION_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V2_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V2_POLICY,
                      [ROLE_CONTEXT_SCORE_V3_POLICY.version]: ROLE_CONTEXT_SCORE_V3_POLICY,
                    }
                  : {}),
                [ROLE_AGGREGATION_POLICY.version]: ROLE_AGGREGATION_POLICY,
                [ROLE_MANA_CONSUMPTION_POLICY.version]: ROLE_MANA_CONSUMPTION_POLICY,
                [ROLE_EFFECTIVENESS_POLICY.version]: ROLE_EFFECTIVENESS_POLICY,
                ...(options?.roleContext
                  ? {
                      [ROLE_CONTEXT_SCORE_POLICY.version]: ROLE_CONTEXT_SCORE_POLICY,
                      [ROLE_CONTEXT_EVIDENCE_POLICY.version]: ROLE_CONTEXT_EVIDENCE_POLICY,
                      [REVIEWED_CONTEXT_POLICY.version]: REVIEWED_CONTEXT_POLICY,
                      [SLOT_ACCESS_POLICY.version]: SLOT_ACCESS_POLICY,
                      [TUTOR_ACCESS_POLICY.version]: TUTOR_ACCESS_POLICY,
                      [ACCESS_EVENT_POLICY.version]: ACCESS_EVENT_POLICY,
                      [WINDOW_STATE_POLICY.version]: WINDOW_STATE_POLICY,
                    }
                  : {}),
                ...(options?.abilityScope
                  ? {
                      [ROLE_ABILITY_SCOPE_POLICY.version]: ROLE_ABILITY_SCOPE_POLICY,
                      [ROLE_CONTEXT_EVIDENCE_V2_POLICY.version]: ROLE_CONTEXT_EVIDENCE_V2_POLICY,
                    }
                  : {}),
                ...(options?.modeAllocation
                  ? {
                      [ROLE_MODE_ALLOCATION_POLICY.version]: ROLE_MODE_ALLOCATION_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_POLICY.version]: ROLE_NUMERIC_CONSUMPTION_POLICY,
                      [ROLE_CONTEXT_SCORE_V2_POLICY.version]: ROLE_CONTEXT_SCORE_V2_POLICY,
                    }
                  : {}),
              }),
            }
          : R40_FEATURE_V2_MANIFEST,
      inputSchema: r40InputSchema,
      outputSchema: featureChannel,
      reads: {
        ...(options?.numericRoleScores
          ? { numericRoleEvaluation: "WorkflowNumericRoleEvaluation@1" }
          : {}),
        alignedInput: alignedContract,
        finalLedger: "FinalLedgerV2@1",
        jointFeasibility: "JointFeasibilityReport@1",
        ...(options?.roleContext ? { reviewResult: "OnlineReviewResultV2@1" } : {}),
        ...(options?.sampledWindows ? { sampledReadiness: sampleContract } : {}),
        ...(supportSelection ? { supportReadiness: supportContract } : {}),
      },
      writes: { featureVector: "DeckFeatureVector@2" },
      execute: (raw) => ({ featureVector: calculateR40(raw) }),
      ...(options?.roleContext
        ? {
            validateOutput: (raw: unknown, output: unknown) => {
              const expected = calculateR40(raw);
              if (hash(featureChannel.parse(output).featureVector) !== hash(expected))
                throw new Error("R-40 output does not match current contextual role calculation");
            },
          }
        : {}),
    }),
  );

  const r41InputSchema = z.strictObject({
    alignedInput: alignedSchema,
    finalLedger: finalLedgerV2Schema,
    jointFeasibility: jointFeasibilityReportSchema,
    featureVector: deckFeatureVectorV2Schema,
  });
  registry.register(
    defineDeterministicNode({
      manifest:
        options?.roleAware || options?.numericRoleScores
          ? {
              ...R41_POWER_V2_MANIFEST,
              version:
                options?.numericRoleScores && !options?.roleAware
                  ? "2.12.0"
                  : options?.equipmentProtectionWindows
                    ? "2.11.0"
                    : options?.benefitOwnership
                      ? "2.10.0"
                      : options?.readinessConsumption
                        ? "2.9.0"
                        : options?.topLibraryConsumption
                          ? "2.8.0"
                          : options?.resourceConsumption
                            ? "2.7.0"
                            : options?.filteringConsumption
                              ? "2.6.0"
                              : "2.5.0",
              cacheDependencies: bindNodeCacheDependencies({
                ...(options?.attachmentDrawWindows
                  ? {
                      [D14_ATTACHMENT_DRAW_READINESS_POLICY.version]:
                        D14_ATTACHMENT_DRAW_READINESS_POLICY,
                      [D14_ATTACHMENT_DRAW_SUPPORT_POLICY.version]:
                        D14_ATTACHMENT_DRAW_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.scheduledDrawWindows
                  ? {
                      [D14_SCHEDULED_DRAW_READINESS_POLICY.version]:
                        D14_SCHEDULED_DRAW_READINESS_POLICY,
                      [D14_SCHEDULED_DRAW_SUPPORT_POLICY.version]:
                        D14_SCHEDULED_DRAW_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.modalSelectionWindows
                  ? {
                      [D14_MODAL_SELECTION_READINESS_POLICY.version]:
                        D14_MODAL_SELECTION_READINESS_POLICY,
                      [D14_MODAL_SELECTION_SUPPORT_POLICY.version]:
                        D14_MODAL_SELECTION_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.selectionAccessWindows
                  ? {
                      [D14_SELECTION_READINESS_POLICY.version]: D14_SELECTION_READINESS_POLICY,
                      [D14_SELECTION_SUPPORT_POLICY.version]: D14_SELECTION_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.additionalTutorWindows
                  ? {
                      [D14_ADDITIONAL_READINESS_POLICY.version]: D14_ADDITIONAL_READINESS_POLICY,
                      [D14_ADDITIONAL_SUPPORT_POLICY.version]: D14_ADDITIONAL_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.sampledChanceDemand
                  ? {
                      [D14_DEMANDED_READINESS_POLICY.version]: D14_DEMANDED_READINESS_POLICY,
                      [D14_DEMANDED_SUPPORT_POLICY.version]: D14_DEMANDED_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.deferredPolicyEvaluation
                  ? {
                      [D14_RANKED_READINESS_POLICY.version]: D14_RANKED_READINESS_POLICY,
                      [D14_RANKED_SUPPORT_POLICY.version]: D14_RANKED_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.dynamicTutors
                  ? {
                      [D14_DYNAMIC_TUTOR_READINESS_POLICY.version]:
                        D14_DYNAMIC_TUTOR_READINESS_POLICY,
                      [D14_DYNAMIC_TUTOR_SUPPORT_POLICY.version]: D14_DYNAMIC_TUTOR_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.boundedTutorGrammar
                  ? {
                      [D14_BOUNDED_TUTOR_READINESS_POLICY.version]:
                        D14_BOUNDED_TUTOR_READINESS_POLICY,
                      [D14_BOUNDED_TUTOR_SUPPORT_POLICY.version]: D14_BOUNDED_TUTOR_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.equipmentProtectionWindows
                  ? {
                      [D14_EQUIPMENT_PROTECTION_READINESS_POLICY.version]:
                        D14_EQUIPMENT_PROTECTION_READINESS_POLICY,
                      [D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY.version]:
                        D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY,
                      [PROTECTION_ATTACHMENT_PROJECTION_POLICY.version]:
                        PROTECTION_ATTACHMENT_PROJECTION_POLICY,
                    }
                  : {}),
                ...(options?.benefitOwnership
                  ? { [HAND_FILTERING_BENEFIT_POLICY.version]: HAND_FILTERING_BENEFIT_POLICY }
                  : {}),
                ...(options?.drawChoiceReferences
                  ? {
                      [ROLE_EFFECTIVENESS_V8_POLICY.version]: ROLE_EFFECTIVENESS_V8_POLICY,
                      [PER_CARD_DRAW_CHOICE_POLICY.version]: PER_CARD_DRAW_CHOICE_POLICY,
                      PerCardDrawChoiceContract: { schemaVersion: "DrawTriggerFactors@4" },
                    }
                  : {}),
                ...(options?.drawTriggerOpportunities
                  ? {
                      [ROLE_EFFECTIVENESS_V7_POLICY.version]: ROLE_EFFECTIVENESS_V7_POLICY,
                      DrawTriggerOpportunityContract: { schemaVersion: "DrawTriggerFactors@3" },
                    }
                  : {}),
                ...(options?.drawPaymentScopes
                  ? { DrawTriggerPaymentScopeContract: { schemaVersion: "DrawTriggerFactors@2" } }
                  : {}),
                ...(options?.tutorUseFacts
                  ? { TutorUseFactsContract: { schemaVersion: "TutorUseFacts@1" } }
                  : {}),
                ...(options?.drawTriggerFactors
                  ? { [ROLE_EFFECTIVENESS_V6_POLICY.version]: ROLE_EFFECTIVENESS_V6_POLICY }
                  : {}),
                ...(options?.drawScalingReferences
                  ? { [ROLE_EFFECTIVENESS_V5_POLICY.version]: ROLE_EFFECTIVENESS_V5_POLICY }
                  : {}),
                ...(options?.readinessConsumption
                  ? { [READINESS_VALUE_POLICY.version]: READINESS_VALUE_POLICY }
                  : {}),
                ...(options?.stackInteractions
                  ? { [ROLE_EFFECTIVENESS_V2_POLICY.version]: ROLE_EFFECTIVENESS_V2_POLICY }
                  : {}),
                ...(options?.topLibraryConsumption
                  ? {
                      [ROLE_RESOURCE_ACCESS_REFERENCE_V2_POLICY.version]:
                        ROLE_RESOURCE_ACCESS_REFERENCE_V2_POLICY,
                      [ROLE_AGGREGATION_V4_POLICY.version]: ROLE_AGGREGATION_V4_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V4_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V4_POLICY,
                      [ROLE_CONTEXT_SCORE_V5_POLICY.version]: ROLE_CONTEXT_SCORE_V5_POLICY,
                    }
                  : {}),
                ...(options?.resourceConsumption
                  ? {
                      [ROLE_AGGREGATION_V3_POLICY.version]: ROLE_AGGREGATION_V3_POLICY,
                      [ROLE_RESOURCE_ACCESS_REFERENCE_POLICY.version]:
                        ROLE_RESOURCE_ACCESS_REFERENCE_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V3_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V3_POLICY,
                      [ROLE_CONTEXT_SCORE_V4_POLICY.version]: ROLE_CONTEXT_SCORE_V4_POLICY,
                      ROLE_CONTEXT_SCORE_V5_POLICY,
                    }
                  : {}),
                ...(options?.filteringConsumption
                  ? {
                      [ROLE_FILTERING_CONSUMPTION_POLICY.version]:
                        ROLE_FILTERING_CONSUMPTION_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V2_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V2_POLICY,
                      [ROLE_CONTEXT_SCORE_V3_POLICY.version]: ROLE_CONTEXT_SCORE_V3_POLICY,
                    }
                  : {}),
                [ROLE_AGGREGATION_POLICY.version]: ROLE_AGGREGATION_POLICY,
                [ROLE_MANA_CONSUMPTION_POLICY.version]: ROLE_MANA_CONSUMPTION_POLICY,
                StructuralPerformanceEnvelope: DEFAULT_STRUCTURAL_INTERVAL_POLICY_V1,
              }),
            }
          : R41_POWER_V2_MANIFEST,
      inputSchema: r41InputSchema,
      outputSchema: powerChannel,
      reads: {
        alignedInput: alignedContract,
        finalLedger: "FinalLedgerV2@1",
        jointFeasibility: "JointFeasibilityReport@1",
        featureVector: "DeckFeatureVector@2",
      },
      writes: { powerEstimate: "PowerEstimateV2@1" },
      execute: (raw) => {
        const { alignedInput, finalLedger, jointFeasibility, featureVector } =
          r41InputSchema.parse(raw);
        if (alignedInput.policies.power.schemaVersion === "HeuristicPowerPolicy@3") {
          return {
            powerEstimate: evaluatePowerV3({
              basic: alignedInput.basic,
              advanced: alignedInput.advanced,
              ledger: finalLedger,
              feasibility: jointFeasibility,
              featureVector,
              policy: alignedInput.policies.power,
            }).powerEstimate,
          };
        }
        return {
          powerEstimate: estimatePowerV2(featureVector, finalLedger, alignedInput.policies.power, {
            basic: alignedInput.basic,
            advanced: alignedInput.advanced,
            feasibility: jointFeasibility,
          }),
        };
      },
    }),
  );

  const r42InputSchema = z.strictObject({
    alignedInput: alignedSchema,
    finalLedger: finalLedgerV2Schema,
    jointFeasibility: jointFeasibilityReportSchema,
    featureVector: deckFeatureVectorV2Schema,
  });
  registry.register(
    defineDeterministicNode({
      manifest: options?.bracketEvidence
        ? {
            ...R42_BRACKET_V2_MANIFEST,
            version: "2.4.0",
            cacheDependencies: bindNodeCacheDependencies({
              [BRACKET_READINESS_EVIDENCE_POLICY.version]: BRACKET_READINESS_EVIDENCE_POLICY,
            }),
          }
        : R42_BRACKET_V2_MANIFEST,
      inputSchema: r42InputSchema,
      outputSchema: bracketChannel,
      reads: {
        alignedInput: alignedContract,
        finalLedger: "FinalLedgerV2@1",
        jointFeasibility: "JointFeasibilityReport@1",
        featureVector: "DeckFeatureVector@2",
      },
      writes: { bracketAssessment: "BracketAssessmentV2@1" },
      ...(options?.bracketEvidence
        ? {
            validateOutput: (raw: unknown, output: unknown) => {
              const input = r42InputSchema.parse(raw),
                expected = assessBracketV2(
                  input.alignedInput.basic,
                  input.finalLedger,
                  input.jointFeasibility,
                  input.alignedInput.policies.bracket,
                  input.alignedInput.policies.bracketSnapshot,
                  input.alignedInput.playerIntent,
                  input.featureVector,
                  true,
                );
              if (hash(bracketChannel.parse(output).bracketAssessment) !== hash(expected))
                throw new Error("R-42 output does not match current bracket readiness evidence");
            },
          }
        : {}),
      execute: (raw) => {
        const { alignedInput, finalLedger, jointFeasibility, featureVector } =
          r42InputSchema.parse(raw);
        return {
          bracketAssessment: assessBracketV2(
            alignedInput.basic,
            finalLedger,
            jointFeasibility,
            alignedInput.policies.bracket,
            alignedInput.policies.bracketSnapshot,
            alignedInput.playerIntent,
            featureVector,
            options?.bracketEvidence ?? false,
          ),
        };
      },
    }),
  );

  const r43InputSchema = z.strictObject({
    ...supportChannels,
    alignedInput: alignedSchema,
    finalLedger: finalLedgerV2Schema,
    jointFeasibility: jointFeasibilityReportSchema,
    featureVector: deckFeatureVectorV2Schema,
    powerEstimate: powerEstimateV2Schema,
  });
  registry.register(
    defineDeterministicNode({
      manifest:
        options?.roleAware || options?.numericRoleScores
          ? {
              ...(options?.numericRoleScores && !options?.roleAware
                ? {
                    ...R43_ROLE_AWARE_MANIFEST,
                    version: "2.41.0",
                    responsibility:
                      "Preserve role evaluation provenance and its provisional status while evaluating evidence completeness and feature-perturbation stability; never imply statistical calibration.",
                  }
                : options?.roleContext
                  ? R43_ROLE_CONTEXT_MANIFEST
                  : R43_ROLE_AWARE_MANIFEST),
              ...(options?.equipmentProtectionWindows
                ? { version: "2.40.0" }
                : options?.benefitOwnership
                  ? { version: "2.39.0" }
                  : options?.attachmentDrawWindows
                    ? { version: "2.38.0" }
                    : options?.scheduledDrawWindows
                      ? { version: "2.37.0" }
                      : options?.drawChoiceReferences
                        ? { version: "2.36.0" }
                        : options?.modalSelectionWindows
                          ? { version: "2.35.0" }
                          : options?.drawTriggerOpportunities
                            ? { version: "2.34.0" }
                            : options?.selectionAccessWindows
                              ? { version: "2.33.0" }
                              : options?.drawPaymentScopes
                                ? { version: "2.32.0" }
                                : options?.additionalTutorWindows
                                  ? { version: "2.31.0" }
                                  : options?.sampledChanceDemand
                                    ? { version: "2.30.0" }
                                    : options?.deferredPolicyEvaluation
                                      ? { version: "2.29.0" }
                                      : options?.dynamicTutors
                                        ? { version: "2.28.0" }
                                        : options?.boundedTutorGrammar
                                          ? { version: "2.27.0" }
                                          : options?.tutorUseFacts
                                            ? { version: "2.26.0" }
                                            : options?.drawTriggerFactors
                                              ? { version: "2.25.0" }
                                              : options?.drawScalingReferences
                                                ? { version: "2.24.0" }
                                                : options?.readinessConsumption
                                                  ? { version: "2.23.0" }
                                                  : options?.conditionalRoleReferences
                                                    ? { version: "2.22.0" }
                                                    : options?.lifecycleRoles
                                                      ? { version: "2.21.0" }
                                                      : options?.stackInteractions
                                                        ? { version: "2.20.0" }
                                                        : options?.componentWindows
                                                          ? { version: "2.19.0" }
                                                          : options?.physicalSupportWindows
                                                            ? { version: "2.18.0" }
                                                            : options?.physicalRecoveryWindows
                                                              ? { version: "2.17.0" }
                                                              : options?.startingFrameWindows
                                                                ? { version: "2.16.0" }
                                                                : options?.permanentTutorWindows
                                                                  ? { version: "2.15.0" }
                                                                  : options?.tutorGrammarV2
                                                                    ? { version: "2.14.0" }
                                                                    : options?.tutorWindows
                                                                      ? { version: "2.13.0" }
                                                                      : supportSelection
                                                                        ? { version: "2.12.0" }
                                                                        : options?.topLibraryConsumption
                                                                          ? { version: "2.11.0" }
                                                                          : options?.resourceConsumption
                                                                            ? { version: "2.10.0" }
                                                                            : options?.permissionWindows
                                                                              ? { version: "2.9.0" }
                                                                              : options?.filteringConsumption
                                                                                ? {
                                                                                    version:
                                                                                      "2.8.0",
                                                                                  }
                                                                                : options?.sampledWindows
                                                                                  ? {
                                                                                      version:
                                                                                        "2.7.0",
                                                                                    }
                                                                                  : options?.modeAllocation
                                                                                    ? {
                                                                                        version:
                                                                                          "2.6.0",
                                                                                      }
                                                                                    : {}),
              ...(supportSelection
                ? { inputSchema: R43_ROLE_CONTEXT_MANIFEST.inputSchema + " + " + supportContract }
                : {}),
              cacheDependencies: bindNodeCacheDependencies({
                ...(options?.attachmentDrawWindows
                  ? {
                      [D14_ATTACHMENT_DRAW_READINESS_POLICY.version]:
                        D14_ATTACHMENT_DRAW_READINESS_POLICY,
                      [D14_ATTACHMENT_DRAW_SUPPORT_POLICY.version]:
                        D14_ATTACHMENT_DRAW_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.scheduledDrawWindows
                  ? {
                      [D14_SCHEDULED_DRAW_READINESS_POLICY.version]:
                        D14_SCHEDULED_DRAW_READINESS_POLICY,
                      [D14_SCHEDULED_DRAW_SUPPORT_POLICY.version]:
                        D14_SCHEDULED_DRAW_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.modalSelectionWindows
                  ? {
                      [D14_MODAL_SELECTION_READINESS_POLICY.version]:
                        D14_MODAL_SELECTION_READINESS_POLICY,
                      [D14_MODAL_SELECTION_SUPPORT_POLICY.version]:
                        D14_MODAL_SELECTION_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.selectionAccessWindows
                  ? {
                      [D14_SELECTION_READINESS_POLICY.version]: D14_SELECTION_READINESS_POLICY,
                      [D14_SELECTION_SUPPORT_POLICY.version]: D14_SELECTION_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.additionalTutorWindows
                  ? {
                      [D14_ADDITIONAL_READINESS_POLICY.version]: D14_ADDITIONAL_READINESS_POLICY,
                      [D14_ADDITIONAL_SUPPORT_POLICY.version]: D14_ADDITIONAL_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.sampledChanceDemand
                  ? {
                      [D14_DEMANDED_READINESS_POLICY.version]: D14_DEMANDED_READINESS_POLICY,
                      [D14_DEMANDED_SUPPORT_POLICY.version]: D14_DEMANDED_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.deferredPolicyEvaluation
                  ? {
                      [D14_RANKED_READINESS_POLICY.version]: D14_RANKED_READINESS_POLICY,
                      [D14_RANKED_SUPPORT_POLICY.version]: D14_RANKED_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.dynamicTutors
                  ? {
                      [D14_DYNAMIC_TUTOR_READINESS_POLICY.version]:
                        D14_DYNAMIC_TUTOR_READINESS_POLICY,
                      [D14_DYNAMIC_TUTOR_SUPPORT_POLICY.version]: D14_DYNAMIC_TUTOR_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.boundedTutorGrammar
                  ? {
                      [D14_BOUNDED_TUTOR_READINESS_POLICY.version]:
                        D14_BOUNDED_TUTOR_READINESS_POLICY,
                      [D14_BOUNDED_TUTOR_SUPPORT_POLICY.version]: D14_BOUNDED_TUTOR_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.equipmentProtectionWindows
                  ? {
                      [D14_EQUIPMENT_PROTECTION_READINESS_POLICY.version]:
                        D14_EQUIPMENT_PROTECTION_READINESS_POLICY,
                      [D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY.version]:
                        D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY,
                      [PROTECTION_ATTACHMENT_PROJECTION_POLICY.version]:
                        PROTECTION_ATTACHMENT_PROJECTION_POLICY,
                    }
                  : {}),
                ...(options?.benefitOwnership
                  ? { [HAND_FILTERING_BENEFIT_POLICY.version]: HAND_FILTERING_BENEFIT_POLICY }
                  : {}),
                ...(options?.drawChoiceReferences
                  ? {
                      [ROLE_EFFECTIVENESS_V8_POLICY.version]: ROLE_EFFECTIVENESS_V8_POLICY,
                      [PER_CARD_DRAW_CHOICE_POLICY.version]: PER_CARD_DRAW_CHOICE_POLICY,
                      PerCardDrawChoiceContract: { schemaVersion: "DrawTriggerFactors@4" },
                    }
                  : {}),
                ...(options?.drawTriggerOpportunities
                  ? {
                      [ROLE_EFFECTIVENESS_V7_POLICY.version]: ROLE_EFFECTIVENESS_V7_POLICY,
                      DrawTriggerOpportunityContract: { schemaVersion: "DrawTriggerFactors@3" },
                    }
                  : {}),
                ...(options?.drawPaymentScopes
                  ? { DrawTriggerPaymentScopeContract: { schemaVersion: "DrawTriggerFactors@2" } }
                  : {}),
                ...(options?.tutorUseFacts
                  ? { TutorUseFactsContract: { schemaVersion: "TutorUseFacts@1" } }
                  : {}),
                ...(options?.drawTriggerFactors
                  ? { [ROLE_EFFECTIVENESS_V6_POLICY.version]: ROLE_EFFECTIVENESS_V6_POLICY }
                  : {}),
                ...(options?.drawScalingReferences
                  ? { [ROLE_EFFECTIVENESS_V5_POLICY.version]: ROLE_EFFECTIVENESS_V5_POLICY }
                  : {}),
                ...(options?.readinessConsumption
                  ? { [READINESS_VALUE_POLICY.version]: READINESS_VALUE_POLICY }
                  : {}),
                ...(options?.stackInteractions
                  ? { [ROLE_EFFECTIVENESS_V2_POLICY.version]: ROLE_EFFECTIVENESS_V2_POLICY }
                  : {}),
                ...supportCacheDependencies,
                ...(options?.topLibraryConsumption
                  ? {
                      [ROLE_RESOURCE_ACCESS_REFERENCE_V2_POLICY.version]:
                        ROLE_RESOURCE_ACCESS_REFERENCE_V2_POLICY,
                      [ROLE_AGGREGATION_V4_POLICY.version]: ROLE_AGGREGATION_V4_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V4_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V4_POLICY,
                      [ROLE_CONTEXT_SCORE_V5_POLICY.version]: ROLE_CONTEXT_SCORE_V5_POLICY,
                    }
                  : {}),
                ...(options?.resourceConsumption
                  ? {
                      [ROLE_AGGREGATION_V3_POLICY.version]: ROLE_AGGREGATION_V3_POLICY,
                      [ROLE_RESOURCE_ACCESS_REFERENCE_POLICY.version]:
                        ROLE_RESOURCE_ACCESS_REFERENCE_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V3_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V3_POLICY,
                      [ROLE_CONTEXT_SCORE_V4_POLICY.version]: ROLE_CONTEXT_SCORE_V4_POLICY,
                      ROLE_CONTEXT_SCORE_V5_POLICY,
                    }
                  : {}),
                ...(options?.filteringConsumption
                  ? {
                      [ROLE_FILTERING_CONSUMPTION_POLICY.version]:
                        ROLE_FILTERING_CONSUMPTION_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V2_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V2_POLICY,
                      [ROLE_CONTEXT_SCORE_V3_POLICY.version]: ROLE_CONTEXT_SCORE_V3_POLICY,
                    }
                  : {}),
                [ROLE_AGGREGATION_POLICY.version]: ROLE_AGGREGATION_POLICY,
                [ROLE_MANA_CONSUMPTION_POLICY.version]: ROLE_MANA_CONSUMPTION_POLICY,
                [CALCULATION_COVERAGE_POLICY_VERSION]: {
                  version: CALCULATION_COVERAGE_POLICY_VERSION,
                },
                ...(options?.roleContext
                  ? { [ROLE_CONTEXT_COVERAGE_POLICY.version]: ROLE_CONTEXT_COVERAGE_POLICY }
                  : {}),
                ...(options?.modeAllocation
                  ? { [ROLE_MODE_ALLOCATION_POLICY.version]: ROLE_MODE_ALLOCATION_POLICY }
                  : {}),
              }),
            }
          : R43_CONFIDENCE_V2_MANIFEST,
      inputSchema: r43InputSchema,
      outputSchema: confidenceChannel,
      reads: {
        ...(supportSelection ? { supportReadiness: supportContract } : {}),
        alignedInput: alignedContract,
        finalLedger: "FinalLedgerV2@1",
        jointFeasibility: "JointFeasibilityReport@1",
        featureVector: "DeckFeatureVector@2",
        powerEstimate: "PowerEstimateV2@1",
      },
      writes: { evidenceConfidence: "EvidenceConfidenceAssessmentV2@1" },
      execute: (raw) => {
        const {
          alignedInput,
          finalLedger,
          jointFeasibility,
          featureVector,
          powerEstimate,
          supportReadiness,
        } = r43InputSchema.parse(raw);
        if (supportSelection) {
          assertSupport(alignedInput, finalLedger, supportReadiness);
          if (hash(featureVector.supportReadiness) !== hash(supportReadiness))
            throw new Error("R-43 shared support feature and source disagree");
        }
        return {
          evidenceConfidence: assessEvidenceConfidenceV2({
            featureVector,
            ledger: finalLedger,
            feasibility: jointFeasibility,
            powerEstimate,
            confidencePolicy: alignedInput.policies.confidence,
            powerPolicy: alignedInput.policies.power,
          }),
        };
      },
    }),
  );

  const handoffInputSchema = z.strictObject({
    ...supportChannels,
    ...sampleChannels,
    alignedInput: alignedSchema,
    reviewResult: onlineReviewResultV2Schema,
    finalLedger: finalLedgerV2Schema,
    jointFeasibility: jointFeasibilityReportSchema,
    featureVector: deckFeatureVectorV2Schema,
    powerEstimate: powerEstimateV2Schema,
    bracketAssessment: bracketAssessmentV2Schema,
    evidenceConfidence: evidenceConfidenceAssessmentV2Schema,
  });
  registry.register(
    defineDeterministicNode({
      manifest:
        options?.roleAware || options?.numericRoleScores
          ? {
              ...M3_HANDOFF_V1_MANIFEST,
              ...(options?.numericRoleScores && !options?.roleAware ? { version: "1.40.0" } : {}),
              ...(options?.sampledWindows
                ? {
                    inputSchema:
                      M3_HANDOFF_V1_MANIFEST.inputSchema +
                      " + " +
                      sampleContract +
                      (supportSelection ? " + " + supportContract : ""),
                  }
                : {}),
              ...(options?.roleContext
                ? {
                    version: options?.equipmentProtectionWindows
                      ? "1.39.0"
                      : options?.benefitOwnership
                        ? "1.38.0"
                        : options?.attachmentDrawWindows
                          ? "1.37.0"
                          : options?.scheduledDrawWindows
                            ? "1.36.0"
                            : options?.drawChoiceReferences
                              ? "1.35.0"
                              : options?.modalSelectionWindows
                                ? "1.34.0"
                                : options?.drawTriggerOpportunities
                                  ? "1.33.0"
                                  : options?.selectionAccessWindows
                                    ? "1.32.0"
                                    : options?.drawPaymentScopes
                                      ? "1.31.0"
                                      : options?.additionalTutorWindows
                                        ? "1.30.0"
                                        : options?.sampledChanceDemand
                                          ? "1.29.0"
                                          : options?.deferredPolicyEvaluation
                                            ? "1.28.0"
                                            : options?.dynamicTutors
                                              ? "1.27.0"
                                              : options?.boundedTutorGrammar
                                                ? "1.26.0"
                                                : options?.tutorUseFacts
                                                  ? "1.25.0"
                                                  : options?.drawTriggerFactors
                                                    ? "1.24.0"
                                                    : options?.drawScalingReferences
                                                      ? "1.23.0"
                                                      : options?.bracketEvidence
                                                        ? "1.22.0"
                                                        : options?.readinessConsumption
                                                          ? "1.21.0"
                                                          : options?.conditionalRoleReferences
                                                            ? "1.20.0"
                                                            : options?.lifecycleRoles
                                                              ? "1.19.0"
                                                              : options?.stackInteractions
                                                                ? "1.18.0"
                                                                : options?.componentWindows
                                                                  ? "1.17.0"
                                                                  : options?.physicalSupportWindows
                                                                    ? "1.16.0"
                                                                    : options?.physicalRecoveryWindows
                                                                      ? "1.15.0"
                                                                      : options?.startingFrameWindows
                                                                        ? "1.14.0"
                                                                        : options?.permanentTutorWindows
                                                                          ? "1.13.0"
                                                                          : options?.tutorGrammarV2
                                                                            ? "1.12.0"
                                                                            : options?.tutorWindows
                                                                              ? "1.11.0"
                                                                              : supportSelection
                                                                                ? "1.10.0"
                                                                                : options?.topLibraryConsumption
                                                                                  ? "1.9.0"
                                                                                  : options?.resourceConsumption
                                                                                    ? "1.8.0"
                                                                                    : options?.permissionWindows
                                                                                      ? "1.7.0"
                                                                                      : options?.filteringConsumption
                                                                                        ? "1.6.0"
                                                                                        : options?.sampledWindows
                                                                                          ? "1.5.0"
                                                                                          : options?.modeAllocation
                                                                                            ? "1.4.0"
                                                                                            : options?.abilityScope
                                                                                              ? "1.3.0"
                                                                                              : "1.2.0",
                  }
                : {}),
              cacheDependencies: bindNodeCacheDependencies({
                ...(options?.attachmentDrawWindows
                  ? {
                      [D14_ATTACHMENT_DRAW_READINESS_POLICY.version]:
                        D14_ATTACHMENT_DRAW_READINESS_POLICY,
                      [D14_ATTACHMENT_DRAW_SUPPORT_POLICY.version]:
                        D14_ATTACHMENT_DRAW_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.scheduledDrawWindows
                  ? {
                      [D14_SCHEDULED_DRAW_READINESS_POLICY.version]:
                        D14_SCHEDULED_DRAW_READINESS_POLICY,
                      [D14_SCHEDULED_DRAW_SUPPORT_POLICY.version]:
                        D14_SCHEDULED_DRAW_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.modalSelectionWindows
                  ? {
                      [D14_MODAL_SELECTION_READINESS_POLICY.version]:
                        D14_MODAL_SELECTION_READINESS_POLICY,
                      [D14_MODAL_SELECTION_SUPPORT_POLICY.version]:
                        D14_MODAL_SELECTION_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.selectionAccessWindows
                  ? {
                      [D14_SELECTION_READINESS_POLICY.version]: D14_SELECTION_READINESS_POLICY,
                      [D14_SELECTION_SUPPORT_POLICY.version]: D14_SELECTION_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.additionalTutorWindows
                  ? {
                      [D14_ADDITIONAL_READINESS_POLICY.version]: D14_ADDITIONAL_READINESS_POLICY,
                      [D14_ADDITIONAL_SUPPORT_POLICY.version]: D14_ADDITIONAL_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.sampledChanceDemand
                  ? {
                      [D14_DEMANDED_READINESS_POLICY.version]: D14_DEMANDED_READINESS_POLICY,
                      [D14_DEMANDED_SUPPORT_POLICY.version]: D14_DEMANDED_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.deferredPolicyEvaluation
                  ? {
                      [D14_RANKED_READINESS_POLICY.version]: D14_RANKED_READINESS_POLICY,
                      [D14_RANKED_SUPPORT_POLICY.version]: D14_RANKED_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.dynamicTutors
                  ? {
                      [D14_DYNAMIC_TUTOR_READINESS_POLICY.version]:
                        D14_DYNAMIC_TUTOR_READINESS_POLICY,
                      [D14_DYNAMIC_TUTOR_SUPPORT_POLICY.version]: D14_DYNAMIC_TUTOR_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.boundedTutorGrammar
                  ? {
                      [D14_BOUNDED_TUTOR_READINESS_POLICY.version]:
                        D14_BOUNDED_TUTOR_READINESS_POLICY,
                      [D14_BOUNDED_TUTOR_SUPPORT_POLICY.version]: D14_BOUNDED_TUTOR_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.equipmentProtectionWindows
                  ? {
                      [D14_EQUIPMENT_PROTECTION_READINESS_POLICY.version]:
                        D14_EQUIPMENT_PROTECTION_READINESS_POLICY,
                      [D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY.version]:
                        D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY,
                      [PROTECTION_ATTACHMENT_PROJECTION_POLICY.version]:
                        PROTECTION_ATTACHMENT_PROJECTION_POLICY,
                    }
                  : {}),
                ...(options?.benefitOwnership
                  ? { [HAND_FILTERING_BENEFIT_POLICY.version]: HAND_FILTERING_BENEFIT_POLICY }
                  : {}),
                ...(options?.drawChoiceReferences
                  ? {
                      [ROLE_EFFECTIVENESS_V8_POLICY.version]: ROLE_EFFECTIVENESS_V8_POLICY,
                      [PER_CARD_DRAW_CHOICE_POLICY.version]: PER_CARD_DRAW_CHOICE_POLICY,
                      PerCardDrawChoiceContract: { schemaVersion: "DrawTriggerFactors@4" },
                    }
                  : {}),
                ...(options?.drawTriggerOpportunities
                  ? {
                      [ROLE_EFFECTIVENESS_V7_POLICY.version]: ROLE_EFFECTIVENESS_V7_POLICY,
                      DrawTriggerOpportunityContract: { schemaVersion: "DrawTriggerFactors@3" },
                    }
                  : {}),
                ...(options?.drawPaymentScopes
                  ? { DrawTriggerPaymentScopeContract: { schemaVersion: "DrawTriggerFactors@2" } }
                  : {}),
                ...(options?.tutorUseFacts
                  ? { TutorUseFactsContract: { schemaVersion: "TutorUseFacts@1" } }
                  : {}),
                ...(options?.drawTriggerFactors
                  ? { [ROLE_EFFECTIVENESS_V6_POLICY.version]: ROLE_EFFECTIVENESS_V6_POLICY }
                  : {}),
                ...(options?.drawScalingReferences
                  ? { [ROLE_EFFECTIVENESS_V5_POLICY.version]: ROLE_EFFECTIVENESS_V5_POLICY }
                  : {}),
                ...(options?.readinessConsumption
                  ? { [READINESS_VALUE_POLICY.version]: READINESS_VALUE_POLICY }
                  : {}),
                ...(options?.stackInteractions
                  ? { [ROLE_EFFECTIVENESS_V2_POLICY.version]: ROLE_EFFECTIVENESS_V2_POLICY }
                  : {}),
                ...supportCacheDependencies,
                ...(options?.topLibraryConsumption
                  ? {
                      [ROLE_RESOURCE_ACCESS_REFERENCE_V2_POLICY.version]:
                        ROLE_RESOURCE_ACCESS_REFERENCE_V2_POLICY,
                      [ROLE_AGGREGATION_V4_POLICY.version]: ROLE_AGGREGATION_V4_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V4_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V4_POLICY,
                      [ROLE_CONTEXT_SCORE_V5_POLICY.version]: ROLE_CONTEXT_SCORE_V5_POLICY,
                    }
                  : {}),
                ...(options?.resourceConsumption
                  ? {
                      [ROLE_AGGREGATION_V3_POLICY.version]: ROLE_AGGREGATION_V3_POLICY,
                      [ROLE_RESOURCE_ACCESS_REFERENCE_POLICY.version]:
                        ROLE_RESOURCE_ACCESS_REFERENCE_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V3_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V3_POLICY,
                      [ROLE_CONTEXT_SCORE_V4_POLICY.version]: ROLE_CONTEXT_SCORE_V4_POLICY,
                      ROLE_CONTEXT_SCORE_V5_POLICY,
                    }
                  : {}),
                ...(options?.filteringConsumption
                  ? {
                      [ROLE_FILTERING_CONSUMPTION_POLICY.version]:
                        ROLE_FILTERING_CONSUMPTION_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V2_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V2_POLICY,
                      [ROLE_CONTEXT_SCORE_V3_POLICY.version]: ROLE_CONTEXT_SCORE_V3_POLICY,
                    }
                  : {}),
                [FINAL_ARCHETYPE_POLICY.version]: FINAL_ARCHETYPE_POLICY,
                ...(options?.roleContext
                  ? {
                      [REVIEWED_CONTEXT_POLICY.version]: REVIEWED_CONTEXT_POLICY,
                      [ROLE_CONTEXT_EVIDENCE_POLICY.version]: ROLE_CONTEXT_EVIDENCE_POLICY,
                      [ROLE_CONTEXT_SCORE_POLICY.version]: ROLE_CONTEXT_SCORE_POLICY,
                      [SLOT_ACCESS_POLICY.version]: SLOT_ACCESS_POLICY,
                      [TUTOR_ACCESS_POLICY.version]: TUTOR_ACCESS_POLICY,
                      [ACCESS_EVENT_POLICY.version]: ACCESS_EVENT_POLICY,
                      [WINDOW_STATE_POLICY.version]: WINDOW_STATE_POLICY,
                    }
                  : {}),
                ...(options?.abilityScope
                  ? {
                      [ROLE_ABILITY_SCOPE_POLICY.version]: ROLE_ABILITY_SCOPE_POLICY,
                      [ROLE_CONTEXT_EVIDENCE_V2_POLICY.version]: ROLE_CONTEXT_EVIDENCE_V2_POLICY,
                    }
                  : {}),
                ...(options?.modeAllocation
                  ? {
                      [ROLE_MODE_ALLOCATION_POLICY.version]: ROLE_MODE_ALLOCATION_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_POLICY.version]: ROLE_NUMERIC_CONSUMPTION_POLICY,
                      [ROLE_CONTEXT_SCORE_V2_POLICY.version]: ROLE_CONTEXT_SCORE_V2_POLICY,
                    }
                  : {}),
              }),
            }
          : M3_HANDOFF_V1_MANIFEST,
      inputSchema: handoffInputSchema,
      outputSchema: handoffChannel,
      reads: {
        alignedInput: alignedContract,
        reviewResult: "OnlineReviewResultV2@1",
        finalLedger: "FinalLedgerV2@1",
        jointFeasibility: "JointFeasibilityReport@1",
        featureVector: "DeckFeatureVector@2",
        powerEstimate: "PowerEstimateV2@1",
        bracketAssessment: "BracketAssessmentV2@1",
        evidenceConfidence: "EvidenceConfidenceAssessmentV2@1",
        ...(options?.sampledWindows ? { sampledReadiness: sampleContract } : {}),
        ...(supportSelection ? { supportReadiness: supportContract } : {}),
      },
      writes: { reviewHandoff: "ReviewEvaluationHandoff@1" },
      execute: (raw) => {
        const parsed = handoffInputSchema.parse(raw);
        if (options?.sampledWindows) {
          assertSample(parsed.alignedInput, parsed.finalLedger, parsed.sampledReadiness);
          if (hash(parsed.featureVector.sampledReadiness) !== hash(parsed.sampledReadiness))
            throw new Error("Sampled handoff feature and calculation disagree");
        }
        if (supportSelection) {
          assertSupport(parsed.alignedInput, parsed.finalLedger, parsed.supportReadiness);
          if (hash(parsed.featureVector.supportReadiness) !== hash(parsed.supportReadiness))
            throw new Error("Shared support handoff feature and calculation disagree");
        }
        const { supportReadiness: rawSupport, ...handoffBody } = parsed;
        return {
          reviewHandoff: buildReviewEvaluationHandoff({
            ...handoffBody,
            ...(supportSelection
              ? {
                  supportReadiness: conditionalSupportReadinessSchema.parse(rawSupport),
                  supportValidation: { ...options!.sampledWindows!, selection: supportSelection },
                }
              : {}),
            ...(options?.sampledWindows ? { sampledValidation: options.sampledWindows } : {}),
          }),
        };
      },
    }),
  );

  return registry;
}
