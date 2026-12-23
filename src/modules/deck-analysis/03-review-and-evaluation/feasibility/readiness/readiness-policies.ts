import { TOP_SELECTION_POLICY } from "../../access/top-selection-access";
import {
  SOURCE_TOP_SELECTION_OBSERVED_POLICY,
  SOURCE_EQUIPMENT_PROTECTION_OBSERVED_POLICY,
  SOURCE_ATTACHMENT_DRAW_OBSERVED_POLICY,
  SOURCE_SCHEDULED_DRAW_OBSERVED_POLICY,
  SOURCE_MODAL_SELECTION_OBSERVED_POLICY,
  SOURCE_SELECTION_OBSERVED_POLICY,
  PHYSICAL_COMPONENT_ADDITIONAL_RECOVERY_POLICY,
  PHYSICAL_COMPONENT_ADDITIONAL_SUPPORT_POLICY,
  SOURCE_ADDITIONAL_TUTOR_OBSERVED_POLICY,
  SOURCE_DEMANDED_DYNAMIC_TUTOR_OBSERVED_POLICY,
  SOURCE_RANKED_DYNAMIC_TUTOR_OBSERVED_POLICY,
  SOURCE_DYNAMIC_TUTOR_OBSERVED_POLICY,
  SOURCE_COMPONENT_TUTOR_V2_OBSERVED_POLICY,
  SOURCE_PHYSICAL_SUPPORT_OBSERVED_POLICY,
  PHYSICAL_SUPPORT_POLICY,
  SOURCE_COMPONENT_SUPPORT_OBSERVED_POLICY,
  BOUND_COMPONENT_EXECUTION_POLICY,
  PHYSICAL_COMPONENT_SUPPORT_POLICY,
  PHYSICAL_COMPONENT_RECOVERY_POLICY,
  SOURCE_PHYSICAL_RECOVERY_OBSERVED_POLICY,
  PHYSICAL_RECOVERY_POLICY,
  SOURCE_STARTING_FRAME_V2_OBSERVED_POLICY,
  SOURCE_PERMANENT_TUTOR_OBSERVED_POLICY,
  SOURCE_TUTOR_SUPPORT_OBSERVED_POLICY,
  SOURCE_TUTOR_OBSERVED_POLICY,
  SHARED_SUPPORT_TRANSITION_POLICY,
  SOURCE_OBSERVED_POLICY,
  SOURCE_PERMISSION_OBSERVED_POLICY,
  SOURCE_PERMISSION_TRANSITION_POLICY,
  RESOURCE_EQUIVALENCE_POLICY,
} from "../../access/source-bound-access";
import { BOUND_TARGETED_COUNTER_PROTECTION_POLICY } from "../../access/targeted-counter-protection";
import { BOUND_EQUIPMENT_PROTECTION_POLICY } from "../../access/equipment-protection";
import { BOUND_ATTACHMENT_DRAW_POLICY } from "../../access/attachment-draw-access";
import { BOUND_SCHEDULED_DRAW_POLICY } from "../../access/scheduled-draw-access";
import { BOUND_MODAL_SELECTION_POLICY } from "../../access/modal-selection-access";
import { BOUND_SELECTION_ACCESS_POLICY } from "../../access/selection-access";
import { BOUND_ADDITIONAL_TUTOR_POLICY } from "../../access/additional-cost-tutor";
import {
  BOUND_TUTOR_STATE_V3_POLICY,
  BOUND_PERMANENT_TUTOR_V2_POLICY,
  BOUND_COMPONENT_DEPLOYMENT_POLICY,
  BOUND_PERMANENT_TUTOR_POLICY,
  BOUND_TUTOR_STATE_V2_POLICY,
  BOUND_TUTOR_STATE_POLICY,
} from "../../access/access-window";
import { POLICY_SAMPLING_BUDGET_POLICY } from "../../kernel/policy-sampling-budget";
import {
  BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY,
  DYNAMIC_TUTOR_PROPOSAL_POLICY,
} from "../../access/dynamic-tutor";
import { COMBO_STARTING_FRAME_POLICY, COMBO_READINESS_POLICY } from "../../access/combo-readiness";
import { RESOURCE_PERMISSION_PAYMENT_SEQUENCE_POLICY } from "../../access/resource-permission-window";
import {
  D14_WINDOW_POLICY,
  D14_OPTIONAL_MODE_POLICY,
  type D14WindowRequest,
} from "../d14-window-evaluation";
import { type KnownComboWindowInput } from "../d14-readiness-contracts";

export const D14_READINESS_POLICY = Object.freeze({
  version: "D14ReadinessPolicy@1",
  sourcePolicy: COMBO_READINESS_POLICY,
  resourcePolicy: D14_WINDOW_POLICY,
  equivalencePolicy: RESOURCE_EQUIVALENCE_POLICY,
  optionalModePolicy: D14_OPTIONAL_MODE_POLICY,
  allAcceptedVariantsRequired: true,
  samePolicyFamilyUnion: true,
});

export type D14ReadinessRequest = Omit<D14WindowRequest, "ledger"> & {
  knownComboInput: KnownComboWindowInput;
  ledger: D14WindowRequest["ledger"] & { ledgerHash: string };
};

export const D14_TUTOR_PROJECTION_POLICY = Object.freeze({
  version: "D14TutorProjectionPolicy@1",
  sourceSelection: "first-supported-single-spell-tutor-mode-per-physical-card",
  targets: "bound-selector-over-actual-library",
  alternatives: "explicitly-declined-not-simultaneous",
  unsupported: "retained-in-action-catalog-not-assumed-free",
});

export const D14_SAMPLED_READINESS_POLICY = Object.freeze({
  version: "D14SampledReadinessPolicy@1",
  readiness: D14_READINESS_POLICY,
  observedPolicy: SOURCE_OBSERVED_POLICY,
  familyProjection: "same-terminal-any-member@1",
  methodSelection: "explicit-before-execution",
  horizonPolicy: "separate-conditional-models",
  unmodeledExecution: "never-inferred",
});

export const D14_PERMISSION_READINESS_POLICY = Object.freeze({
  ...D14_SAMPLED_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@2",
  observedPolicy: SOURCE_PERMISSION_OBSERVED_POLICY,
  permissions: RESOURCE_PERMISSION_PAYMENT_SEQUENCE_POLICY,
  transitions: SOURCE_PERMISSION_TRANSITION_POLICY,
  regions: "physical-exile-is-never-hand",
  sourceAlternatives: "first-supported-bound-permission-mode-in-action-catalog",
});

export const D14_TUTOR_READINESS_POLICY = Object.freeze({
  ...D14_PERMISSION_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@3",
  observedPolicy: SOURCE_TUTOR_OBSERVED_POLICY,
  tutors: BOUND_TUTOR_STATE_POLICY,
  tutorProjection: D14_TUTOR_PROJECTION_POLICY,
  access: "actual-library-selection-and-destination-sharing-source-and-event-payment",
});

export const D14_TUTOR_SUPPORT_POLICY = Object.freeze({
  version: "D14TutorSupportReadinessPolicy@1",
  readiness: D14_TUTOR_READINESS_POLICY,
  observedPolicy: SOURCE_TUTOR_SUPPORT_OBSERVED_POLICY,
  transitions: SHARED_SUPPORT_TRANSITION_POLICY,
});

export const D14_EXTENDED_TUTOR_READINESS_POLICY = Object.freeze({
  ...D14_TUTOR_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@4",
  tutors: BOUND_TUTOR_STATE_V2_POLICY,
});

export const D14_EXTENDED_TUTOR_SUPPORT_POLICY = Object.freeze({
  ...D14_TUTOR_SUPPORT_POLICY,
  version: "D14TutorSupportReadinessPolicy@2",
  readiness: D14_EXTENDED_TUTOR_READINESS_POLICY,
});

export const D14_PERMANENT_TUTOR_READINESS_POLICY = Object.freeze({
  ...D14_EXTENDED_TUTOR_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@5",
  permanentTutors: BOUND_PERMANENT_TUTOR_POLICY,
  observedPolicy: SOURCE_PERMANENT_TUTOR_OBSERVED_POLICY,
});

export const D14_PERMANENT_TUTOR_SUPPORT_POLICY = Object.freeze({
  ...D14_EXTENDED_TUTOR_SUPPORT_POLICY,
  version: "D14TutorSupportReadinessPolicy@3",
  readiness: D14_PERMANENT_TUTOR_READINESS_POLICY,
  observedPolicy: SOURCE_PERMANENT_TUTOR_OBSERVED_POLICY,
});

export const D14_STARTING_FRAME_READINESS_POLICY = Object.freeze({
  ...D14_PERMANENT_TUTOR_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@6",
  startingFrames: COMBO_STARTING_FRAME_POLICY,
  observedPolicy: SOURCE_STARTING_FRAME_V2_OBSERVED_POLICY,
});

export const D14_COMPONENT_READINESS_POLICY = Object.freeze({
  ...D14_STARTING_FRAME_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@7",
  components: BOUND_COMPONENT_DEPLOYMENT_POLICY,
  componentExecution: BOUND_COMPONENT_EXECUTION_POLICY,
  observedPolicy: SOURCE_COMPONENT_SUPPORT_OBSERVED_POLICY,
});

export const D14_BOUNDED_TUTOR_READINESS_POLICY = Object.freeze({
  ...D14_COMPONENT_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@8",
  permanentTutors: BOUND_PERMANENT_TUTOR_V2_POLICY,
  observedPolicy: SOURCE_COMPONENT_TUTOR_V2_OBSERVED_POLICY,
});

export const D14_DYNAMIC_TUTOR_READINESS_POLICY = Object.freeze({
  ...D14_BOUNDED_TUTOR_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@9",
  dynamicTutorPolicy: BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY,
  proposals: DYNAMIC_TUTOR_PROPOSAL_POLICY,
  observedPolicy: SOURCE_DYNAMIC_TUTOR_OBSERVED_POLICY,
});

export const D14_COMPONENT_SUPPORT_POLICY = Object.freeze({
  version: "D14ComponentSupportPolicy@1",
  readiness: D14_COMPONENT_READINESS_POLICY,
  observedPolicy: SOURCE_COMPONENT_SUPPORT_OBSERVED_POLICY,
  physicalSupport: PHYSICAL_COMPONENT_SUPPORT_POLICY,
  physicalRecovery: PHYSICAL_COMPONENT_RECOVERY_POLICY,
  projection: "source-frames-and-paid-support-actor-lifecycles",
});

export const D14_STARTING_FRAME_SUPPORT_POLICY = Object.freeze({
  ...D14_PERMANENT_TUTOR_SUPPORT_POLICY,
  version: "D14TutorSupportReadinessPolicy@4",
  readiness: D14_STARTING_FRAME_READINESS_POLICY,
  observedPolicy: SOURCE_STARTING_FRAME_V2_OBSERVED_POLICY,
});

export const D14_PHYSICAL_RESPONSE_SUPPORT_POLICY = Object.freeze({
  version: "D14PhysicalResponseSupportPolicy@1",
  readiness: D14_STARTING_FRAME_READINESS_POLICY,
  observedPolicy: SOURCE_PHYSICAL_SUPPORT_OBSERVED_POLICY,
  transitions: SHARED_SUPPORT_TRANSITION_POLICY,
  physicalSupport: PHYSICAL_SUPPORT_POLICY,
});

export const D14_PHYSICAL_RECOVERY_SUPPORT_POLICY = Object.freeze({
  version: "D14PhysicalRecoverySupportPolicy@1",
  readiness: D14_STARTING_FRAME_READINESS_POLICY,
  observedPolicy: SOURCE_PHYSICAL_RECOVERY_OBSERVED_POLICY,
  transitions: SHARED_SUPPORT_TRANSITION_POLICY,
  physicalRecovery: PHYSICAL_RECOVERY_POLICY,
});

export const D14_DYNAMIC_TUTOR_SUPPORT_POLICY = Object.freeze({
  ...D14_COMPONENT_SUPPORT_POLICY,
  version: "D14ComponentSupportPolicy@3",
  readiness: D14_DYNAMIC_TUTOR_READINESS_POLICY,
  observedPolicy: SOURCE_DYNAMIC_TUTOR_OBSERVED_POLICY,
});

export const D14_BOUNDED_TUTOR_SUPPORT_POLICY = Object.freeze({
  ...D14_COMPONENT_SUPPORT_POLICY,
  version: "D14ComponentSupportPolicy@2",
  readiness: D14_BOUNDED_TUTOR_READINESS_POLICY,
  observedPolicy: SOURCE_COMPONENT_TUTOR_V2_OBSERVED_POLICY,
});

export const D14_RANKED_READINESS_POLICY = Object.freeze({
  ...D14_DYNAMIC_TUTOR_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@10",
  observedPolicy: SOURCE_RANKED_DYNAMIC_TUTOR_OBSERVED_POLICY,
  policyEvaluation: "deferred-observed-ranking@1",
});

export const D14_RANKED_SUPPORT_POLICY = Object.freeze({
  ...D14_DYNAMIC_TUTOR_SUPPORT_POLICY,
  version: "D14ComponentSupportPolicy@4",
  readiness: D14_RANKED_READINESS_POLICY,
  observedPolicy: SOURCE_RANKED_DYNAMIC_TUTOR_OBSERVED_POLICY,
});

export const D14_DEMANDED_READINESS_POLICY = Object.freeze({
  ...D14_RANKED_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@11",
  budgetPlanning: POLICY_SAMPLING_BUDGET_POLICY,
  chanceClassPolicy: "explicit-predicates-only-without-selected-dynamic-source",
  observedPolicy: SOURCE_DEMANDED_DYNAMIC_TUTOR_OBSERVED_POLICY,
  policyEvaluation: "sampled-chance-demand@1",
});

export const D14_DEMANDED_SUPPORT_POLICY = Object.freeze({
  ...D14_RANKED_SUPPORT_POLICY,
  version: "D14ComponentSupportPolicy@5",
  readiness: D14_DEMANDED_READINESS_POLICY,
  observedPolicy: SOURCE_DEMANDED_DYNAMIC_TUTOR_OBSERVED_POLICY,
});

export const D14_ADDITIONAL_READINESS_POLICY = Object.freeze({
  ...D14_DEMANDED_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@12",
  observedPolicy: SOURCE_ADDITIONAL_TUTOR_OBSERVED_POLICY,
  ordinaryTutorPolicy: BOUND_TUTOR_STATE_V3_POLICY,
  additionalTutorPolicy: BOUND_ADDITIONAL_TUTOR_POLICY,
  sourceProjection:
    "first-supported-bound-search-per-oracle-with-actual-casting-sacrifice-and-eligible-body-deployment",
});

export const D14_ADDITIONAL_SUPPORT_POLICY = Object.freeze({
  ...D14_DEMANDED_SUPPORT_POLICY,
  version: "D14ComponentSupportPolicy@6",
  physicalSupport: PHYSICAL_COMPONENT_ADDITIONAL_SUPPORT_POLICY,
  physicalRecovery: PHYSICAL_COMPONENT_ADDITIONAL_RECOVERY_POLICY,
  readiness: D14_ADDITIONAL_READINESS_POLICY,
  observedPolicy: SOURCE_ADDITIONAL_TUTOR_OBSERVED_POLICY,
});

export const D14_SELECTION_READINESS_POLICY = Object.freeze({
  ...D14_ADDITIONAL_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@13",
  observedPolicy: SOURCE_SELECTION_OBSERVED_POLICY,
  selectionAccess: BOUND_SELECTION_ACCESS_POLICY,
  sourceProjection: "one-whole-bound-selection-face-per-physical-source",
  chanceClassPolicy: "oracle-identities-for-position-sensitive-selection",
});

export const D14_SELECTION_SUPPORT_POLICY = Object.freeze({
  ...D14_ADDITIONAL_SUPPORT_POLICY,
  version: "D14ComponentSupportPolicy@7",
  readiness: D14_SELECTION_READINESS_POLICY,
  observedPolicy: SOURCE_SELECTION_OBSERVED_POLICY,
});

export const D14_MODAL_SELECTION_READINESS_POLICY = Object.freeze({
  ...D14_SELECTION_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@14",
  observedPolicy: SOURCE_MODAL_SELECTION_OBSERVED_POLICY,
  selectionAccess: BOUND_MODAL_SELECTION_POLICY,
  scope: "declared-access-mode-pair-outside-modes-uncredited",
});

export const D14_MODAL_SELECTION_SUPPORT_POLICY = Object.freeze({
  ...D14_SELECTION_SUPPORT_POLICY,
  version: "D14ComponentSupportPolicy@8",
  readiness: D14_MODAL_SELECTION_READINESS_POLICY,
  observedPolicy: SOURCE_MODAL_SELECTION_OBSERVED_POLICY,
});

export const D14_SCHEDULED_DRAW_READINESS_POLICY = Object.freeze({
  ...D14_MODAL_SELECTION_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@15",
  observedPolicy: SOURCE_SCHEDULED_DRAW_OBSERVED_POLICY,
  scheduledDraw: BOUND_SCHEDULED_DRAW_POLICY,
  scope: "declared-ordinary-turn-scheduled-sources-actual-payment",
});

export const D14_SCHEDULED_DRAW_SUPPORT_POLICY = Object.freeze({
  ...D14_MODAL_SELECTION_SUPPORT_POLICY,
  version: "D14ComponentSupportPolicy@9",
  readiness: D14_SCHEDULED_DRAW_READINESS_POLICY,
  observedPolicy: SOURCE_SCHEDULED_DRAW_OBSERVED_POLICY,
});

export const D14_ATTACHMENT_DRAW_READINESS_POLICY = Object.freeze({
  ...D14_SCHEDULED_DRAW_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@16",
  observedPolicy: SOURCE_ATTACHMENT_DRAW_OBSERVED_POLICY,
  attachmentDraw: BOUND_ATTACHMENT_DRAW_POLICY,
  scope: "declared-equipment-deployment-equip-supported-fuel-death-draw",
});

export const D14_ATTACHMENT_DRAW_SUPPORT_POLICY = Object.freeze({
  ...D14_SCHEDULED_DRAW_SUPPORT_POLICY,
  version: "D14ComponentSupportPolicy@10",
  readiness: D14_ATTACHMENT_DRAW_READINESS_POLICY,
  observedPolicy: SOURCE_ATTACHMENT_DRAW_OBSERVED_POLICY,
});

export const D14_EQUIPMENT_PROTECTION_READINESS_POLICY = Object.freeze({
  ...D14_ATTACHMENT_DRAW_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@17",
  observedPolicy: SOURCE_EQUIPMENT_PROTECTION_OBSERVED_POLICY,
  equipmentProtection: BOUND_EQUIPMENT_PROTECTION_POLICY,
  scope: "paid-physical-equipment-target-startup-coverage-with-bound-haste",
});

export const D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY = Object.freeze({
  ...D14_ATTACHMENT_DRAW_SUPPORT_POLICY,
  version: "D14ComponentSupportPolicy@11",
  targetedCounterProtection: BOUND_TARGETED_COUNTER_PROTECTION_POLICY,
  readiness: D14_EQUIPMENT_PROTECTION_READINESS_POLICY,
  observedPolicy: SOURCE_EQUIPMENT_PROTECTION_OBSERVED_POLICY,
});

export const D14_TOP_SELECTION_READINESS_POLICY = Object.freeze({
  ...D14_EQUIPMENT_PROTECTION_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@18",
  observedPolicy: SOURCE_TOP_SELECTION_OBSERVED_POLICY,
  topSelection: TOP_SELECTION_POLICY,
});

export const D14_TOP_SELECTION_SUPPORT_POLICY = Object.freeze({
  ...D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY,
  version: "D14ComponentSupportPolicy@12",
  readiness: D14_TOP_SELECTION_READINESS_POLICY,
  observedPolicy: SOURCE_TOP_SELECTION_OBSERVED_POLICY,
});
