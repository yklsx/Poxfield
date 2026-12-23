import { buildWorkflowNumericRoleEvaluation } from "../../01-basic-analysis/roles/provisional-role-evaluation";
import { type WorkflowNumericRoles } from "../roles/numeric-role-consumption";
import {
  InMemoryCheckpointStore,
  InMemoryRunStore,
  SystemClock,
  compileWorkflow,
  executeWorkflow,
  type WorkflowDefinition,
  type WorkflowServices,
} from "@/lib/workflow/engine";
import { type RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../01-basic-analysis/basic-v2";
import {
  type AdvancedAnalysisHandoffV4,
  type AdvancedAnalysisHandoffV6,
} from "../../02-advanced-analysis/workflow-v2";
import {
  type A31BatchBudget,
  type A31BatchedReviewSubmission,
} from "../audit/discovered-engine-audit";
import {
  reviewEvaluationHandoffSchema,
  type Module3PolicyBundle,
  type OnlineReviewPackageV2,
  type PlayerIntentDeclaration,
  type ReviewEvaluationHandoff,
} from "../contracts";
import { createDefaultModule3PolicyBundle, createModule3PolicyBundle20261214 } from "../policies";
import {
  type SampledWindowsOptions,
  REVIEW_WORKFLOW_V2,
  REVIEW_WORKFLOW_V3,
  REVIEW_WORKFLOW_V4,
  REVIEW_WORKFLOW_V5,
  REVIEW_WORKFLOW_V6,
  REVIEW_WORKFLOW_V7,
  REVIEW_WORKFLOW_V8,
  REVIEW_WORKFLOW_V9,
  REVIEW_WORKFLOW_V10,
  REVIEW_WORKFLOW_V11,
  REVIEW_WORKFLOW_V12,
  REVIEW_WORKFLOW_V13,
  REVIEW_WORKFLOW_V14,
  REVIEW_WORKFLOW_V15,
  type Module3ReviewProviderOptions,
  REVIEW_WORKFLOW_V16,
  REVIEW_WORKFLOW_V17,
  REVIEW_WORKFLOW_V18,
  REVIEW_WORKFLOW_V19,
  REVIEW_WORKFLOW_V20,
  REVIEW_WORKFLOW_V21,
  REVIEW_WORKFLOW_V22,
  REVIEW_WORKFLOW_V23,
  REVIEW_WORKFLOW_V24,
  REVIEW_WORKFLOW_V25,
  REVIEW_WORKFLOW_V26,
  REVIEW_WORKFLOW_V27,
  REVIEW_WORKFLOW_V28,
  REVIEW_WORKFLOW_V29,
  REVIEW_WORKFLOW_V30,
  REVIEW_WORKFLOW_V31,
  REVIEW_WORKFLOW_V32,
  REVIEW_WORKFLOW_V33,
  REVIEW_WORKFLOW_V34,
  REVIEW_WORKFLOW_V35,
  REVIEW_WORKFLOW_V36,
  REVIEW_WORKFLOW_V37,
  REVIEW_WORKFLOW_V38,
  REVIEW_WORKFLOW_V39,
  REVIEW_WORKFLOW_V40,
  REVIEW_WORKFLOW_V41,
  REVIEW_WORKFLOW_V43,
  REVIEW_WORKFLOW_V44,
  REVIEW_WORKFLOW_V45,
  REVIEW_WORKFLOW_V46,
} from "./workflow-declarations";
import { createReviewWorkflowV2Registry } from "./workflow-registry-core";
import { createReviewWorkflowV45Registry } from "./workflow-registry-phase2";

async function runReviewWorkflow(
  params: {
    basic: BasicAnalysisHandoffV7;
    advanced: AdvancedAnalysisHandoffV4;
    reviewPackage?: OnlineReviewPackageV2 | null;
    reviewProvider?: Module3ReviewProviderOptions;
    policies?: Module3PolicyBundle;
    playerIntent?: PlayerIntentDeclaration | null;
    services?: Partial<WorkflowServices>;
    sampledWindows?: SampledWindowsOptions;
    supportWindows?: unknown;
    numericRoleEvaluation?: WorkflowNumericRoles;
    numericRoleScores?: boolean;
    workflowDefinitionOverride?: WorkflowDefinition;
  },
  roleAware: boolean,
  roleContext = false,
  abilityScope = false,
  modeAllocation = false,
  sampled = false,
  filtering = false,
  permissions = false,
  resources = false,
  topLibrary = false,
  support = false,
  tutors = false,
  extendedTutors = false,
  permanentTutors = false,
  startingFrames = false,
  physicalRecovery = false,
  physicalSupport = false,
  components = false,
  stack = false,
  lifecycle = false,
  conditional = false,
  numericReadiness = false,
  bracketEvidence = false,
  drawScaling = false,
  drawTriggers = false,
  tutorFacts = false,
  boundedTutors = false,
  dynamicTutors = false,
  deferredPolicyEvaluation = false,
  sampledChanceDemand = false,
  additionalTutorWindows = false,
  drawPaymentScopes = false,
  selectionAccessWindows = false,
  drawTriggerOpportunities = false,
  modalSelectionWindows = false,
  drawChoiceReferences = false,
  scheduledDrawWindows = false,
  attachmentDrawWindows = false,
  benefitOwnership = false,
  equipmentProtectionWindows = false,
  numericRoleScores = false,
): Promise<{
  handoff: ReviewEvaluationHandoff;
  executionOrder: string[];
}> {
  if (!params.reviewPackage && !params.reviewProvider) {
    throw new Error(
      "runReviewEvaluationWorkflowV2 requires either reviewPackage or reviewProvider.",
    );
  }
  const numericRoleScoresEnabled = numericRoleScores || params.numericRoleScores === true;
  if (sampled && !params.sampledWindows)
    throw new Error(
      "Sampled workflow requires explicit method, rule reference and reader selection",
    );
  if (support !== (params.supportWindows !== undefined))
    throw new Error("Shared support configuration requires its explicit workflow version");
  const registry = createReviewWorkflowV2Registry({
    ...(numericRoleScoresEnabled ? { numericRoleScores: true } : {}),
    ...(support ? { supportWindows: params.supportWindows } : {}),
    ...(tutors ? { tutorWindows: true } : {}),
    ...(extendedTutors ? { tutorGrammarV2: true } : {}),
    ...(permanentTutors ? { permanentTutorWindows: true } : {}),
    ...(startingFrames ? { startingFrameWindows: true } : {}),
    ...(physicalRecovery ? { physicalRecoveryWindows: true } : {}),
    ...(physicalSupport ? { physicalSupportWindows: true } : {}),
    ...(components ? { componentWindows: true } : {}),
    ...(stack ? { stackInteractions: true } : {}),
    ...(lifecycle ? { lifecycleRoles: true } : {}),
    ...(conditional ? { conditionalRoleReferences: true } : {}),
    ...(numericReadiness ? { readinessConsumption: true } : {}),
    ...(bracketEvidence ? { bracketEvidence: true } : {}),
    ...(drawScaling ? { drawScalingReferences: true } : {}),
    ...(drawTriggers ? { drawTriggerFactors: true } : {}),
    ...(tutorFacts ? { tutorUseFacts: true } : {}),
    ...(boundedTutors ? { boundedTutorGrammar: true } : {}),
    ...(dynamicTutors ? { dynamicTutors: true } : {}),
    ...(deferredPolicyEvaluation ? { deferredPolicyEvaluation: true } : {}),
    ...(sampledChanceDemand ? { sampledChanceDemand: true } : {}),
    ...(additionalTutorWindows ? { additionalTutorWindows: true } : {}),
    ...(drawPaymentScopes ? { drawPaymentScopes: true } : {}),
    ...(selectionAccessWindows ? { selectionAccessWindows: true } : {}),
    ...(drawTriggerOpportunities ? { drawTriggerOpportunities: true } : {}),
    ...(modalSelectionWindows ? { modalSelectionWindows: true } : {}),
    ...(drawChoiceReferences ? { drawChoiceReferences: true } : {}),
    ...(scheduledDrawWindows ? { scheduledDrawWindows: true } : {}),
    ...(attachmentDrawWindows ? { attachmentDrawWindows: true } : {}),
    ...(benefitOwnership ? { benefitOwnership: true } : {}),
    ...(equipmentProtectionWindows ? { equipmentProtectionWindows: true } : {}),
    roleAware,
    roleContext,
    abilityScope,
    modeAllocation,
    filteringConsumption: filtering,
    permissionWindows: permissions,
    resourceConsumption: resources,
    topLibraryConsumption: topLibrary,
    reviewProvider: params.reviewProvider,
    ...(sampled ? { sampledWindows: params.sampledWindows } : {}),
  });
  const compiled = compileWorkflow(
    params.workflowDefinitionOverride ??
      (numericRoleScoresEnabled
        ? REVIEW_WORKFLOW_V43
        : equipmentProtectionWindows
          ? REVIEW_WORKFLOW_V41
          : benefitOwnership
            ? REVIEW_WORKFLOW_V40
            : attachmentDrawWindows
              ? REVIEW_WORKFLOW_V39
              : scheduledDrawWindows
                ? REVIEW_WORKFLOW_V38
                : drawChoiceReferences
                  ? REVIEW_WORKFLOW_V37
                  : modalSelectionWindows
                    ? REVIEW_WORKFLOW_V36
                    : drawTriggerOpportunities
                      ? REVIEW_WORKFLOW_V35
                      : selectionAccessWindows
                        ? REVIEW_WORKFLOW_V34
                        : drawPaymentScopes
                          ? REVIEW_WORKFLOW_V33
                          : additionalTutorWindows
                            ? REVIEW_WORKFLOW_V32
                            : sampledChanceDemand
                              ? REVIEW_WORKFLOW_V31
                              : deferredPolicyEvaluation
                                ? REVIEW_WORKFLOW_V30
                                : dynamicTutors
                                  ? REVIEW_WORKFLOW_V29
                                  : boundedTutors
                                    ? REVIEW_WORKFLOW_V28
                                    : tutorFacts
                                      ? REVIEW_WORKFLOW_V27
                                      : drawTriggers
                                        ? REVIEW_WORKFLOW_V26
                                        : drawScaling
                                          ? REVIEW_WORKFLOW_V25
                                          : bracketEvidence
                                            ? REVIEW_WORKFLOW_V24
                                            : numericReadiness
                                              ? REVIEW_WORKFLOW_V23
                                              : conditional
                                                ? REVIEW_WORKFLOW_V22
                                                : lifecycle
                                                  ? REVIEW_WORKFLOW_V21
                                                  : stack
                                                    ? REVIEW_WORKFLOW_V20
                                                    : components
                                                      ? REVIEW_WORKFLOW_V19
                                                      : physicalSupport
                                                        ? REVIEW_WORKFLOW_V18
                                                        : physicalRecovery
                                                          ? REVIEW_WORKFLOW_V17
                                                          : startingFrames
                                                            ? REVIEW_WORKFLOW_V16
                                                            : permanentTutors
                                                              ? REVIEW_WORKFLOW_V15
                                                              : extendedTutors
                                                                ? REVIEW_WORKFLOW_V14
                                                                : tutors
                                                                  ? REVIEW_WORKFLOW_V13
                                                                  : support
                                                                    ? REVIEW_WORKFLOW_V12
                                                                    : topLibrary
                                                                      ? REVIEW_WORKFLOW_V11
                                                                      : resources
                                                                        ? REVIEW_WORKFLOW_V10
                                                                        : permissions
                                                                          ? REVIEW_WORKFLOW_V9
                                                                          : filtering
                                                                            ? REVIEW_WORKFLOW_V8
                                                                            : sampled
                                                                              ? REVIEW_WORKFLOW_V7
                                                                              : modeAllocation
                                                                                ? REVIEW_WORKFLOW_V6
                                                                                : abilityScope
                                                                                  ? REVIEW_WORKFLOW_V5
                                                                                  : roleContext
                                                                                    ? REVIEW_WORKFLOW_V4
                                                                                    : roleAware
                                                                                      ? REVIEW_WORKFLOW_V3
                                                                                      : REVIEW_WORKFLOW_V2),
    registry,
  );
  const policies = params.policies ?? createDefaultModule3PolicyBundle(roleAware);
  const services: WorkflowServices = {
    clock: params.services?.clock ?? new SystemClock(),
    checkpoints: params.services?.checkpoints ?? new InMemoryCheckpointStore(),
    runs: params.services?.runs ?? new InMemoryRunStore(),
    ...(params.reviewProvider ? { modelProvider: params.reviewProvider.provider } : {}),
    ...(params.services?.modelProvider ? { modelProvider: params.services.modelProvider } : {}),
    ...(params.services?.dependencyVersions
      ? { dependencyVersions: params.services.dependencyVersions }
      : {}),
  };
  const execution = await executeWorkflow(
    compiled,
    {
      ...(numericRoleScoresEnabled
        ? {
            numericRoleEvaluation:
              params.numericRoleEvaluation ?? buildWorkflowNumericRoleEvaluation(params.basic),
          }
        : {}),
      basic: params.basic,
      advanced: params.advanced,
      policies,
      reviewPackage: params.reviewPackage ?? null,
      playerIntent: params.playerIntent ?? null,
    },
    services,
  );

  return {
    handoff: reviewEvaluationHandoffSchema.parse(execution.values.reviewHandoff),
    executionOrder: Object.keys(execution.nodeResults),
  };
}

export function runReviewEvaluationWorkflowV2(params: Parameters<typeof runReviewWorkflow>[0]) {
  return runReviewWorkflow(params, false);
}

export function runReviewEvaluationWorkflowV3(
  params: Omit<Parameters<typeof runReviewWorkflow>[0], "basic"> & {
    basic: import("../../01-basic-analysis/basic-v2").BasicAnalysisHandoffV9;
  },
) {
  return runReviewWorkflow(params, true);
}

export function runReviewEvaluationWorkflowV4(
  params: Parameters<typeof runReviewEvaluationWorkflowV3>[0],
) {
  return runReviewWorkflow(params, true, true);
}

export function runReviewEvaluationWorkflowV5(
  params: Parameters<typeof runReviewEvaluationWorkflowV3>[0],
) {
  return runReviewWorkflow(params, true, true, true);
}

export function runReviewEvaluationWorkflowV6(
  params: Parameters<typeof runReviewEvaluationWorkflowV3>[0],
) {
  return runReviewWorkflow(params, true, true, true, true);
}

export function runReviewEvaluationWorkflowV7(
  params: Parameters<typeof runReviewEvaluationWorkflowV3>[0] & {
    sampledWindows: SampledWindowsOptions;
  },
) {
  return runReviewWorkflow(params, true, true, true, true, true);
}

export function runReviewEvaluationWorkflowV8(
  params: Parameters<typeof runReviewEvaluationWorkflowV7>[0],
) {
  return runReviewWorkflow(params, true, true, true, true, true, true);
}

export function runReviewEvaluationWorkflowV9(
  params: Parameters<typeof runReviewEvaluationWorkflowV7>[0],
) {
  return runReviewWorkflow(params, true, true, true, true, true, true, true);
}

export function runReviewEvaluationWorkflowV10(
  params: Parameters<typeof runReviewEvaluationWorkflowV7>[0],
) {
  return runReviewWorkflow(params, true, true, true, true, true, true, true, true);
}

export function runReviewEvaluationWorkflowV11(
  params: Parameters<typeof runReviewEvaluationWorkflowV7>[0],
) {
  return runReviewWorkflow(params, true, true, true, true, true, true, true, true, true);
}

export function runReviewEvaluationWorkflowV12(
  params: Parameters<typeof runReviewEvaluationWorkflowV11>[0] & { supportWindows: unknown },
) {
  return runReviewWorkflow(params, true, true, true, true, true, true, true, true, true, true);
}

export function runReviewEvaluationWorkflowV13(
  params: Parameters<typeof runReviewEvaluationWorkflowV12>[0],
) {
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV14(
  params: Parameters<typeof runReviewEvaluationWorkflowV13>[0],
) {
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV15(
  params: Parameters<typeof runReviewEvaluationWorkflowV14>[0],
) {
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV16(
  params: Parameters<typeof runReviewEvaluationWorkflowV15>[0],
) {
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV17(
  params: Parameters<typeof runReviewEvaluationWorkflowV16>[0],
) {
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV18(
  params: Parameters<typeof runReviewEvaluationWorkflowV17>[0],
) {
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV19(
  params: Omit<Parameters<typeof runReviewEvaluationWorkflowV18>[0], "supportWindows"> & {
    supportWindows?: unknown;
  },
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
  );
}

export function runReviewEvaluationWorkflowV20(
  params: Parameters<typeof runReviewEvaluationWorkflowV19>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV21(
  params: Parameters<typeof runReviewEvaluationWorkflowV20>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV22(
  params: Parameters<typeof runReviewEvaluationWorkflowV21>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV23(
  params: Parameters<typeof runReviewEvaluationWorkflowV22>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV24(
  params: Parameters<typeof runReviewEvaluationWorkflowV23>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV25(
  params: Parameters<typeof runReviewEvaluationWorkflowV24>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV26(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV27(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV28(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV29(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV30(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV31(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV32(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV33(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV34(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV35(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV36(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV37(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV38(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV39(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV40(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV41(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV43(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV44(
  params: Parameters<typeof runReviewEvaluationWorkflowV2>[0],
) {
  return runReviewWorkflow(
    { ...params, numericRoleScores: true, workflowDefinitionOverride: REVIEW_WORKFLOW_V44 },
    false,
  );
}

export const runCurrentReviewEvaluationWorkflow = runReviewEvaluationWorkflowV44;

export async function runReviewEvaluationWorkflowV45(params: {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffV6;
  batchedReviewSubmission?: A31BatchedReviewSubmission | null;
  reviewProvider?: Module3ReviewProviderOptions;
  batchBudget?: Partial<A31BatchBudget>;
  policies?: Module3PolicyBundle;
  playerIntent?: PlayerIntentDeclaration | null;
  numericRoleEvaluation?: WorkflowNumericRoles;
  services?: Partial<WorkflowServices>;
  roleAware?: boolean;
}): Promise<{
  handoff: ReviewEvaluationHandoff;
  executionOrder: string[];
}> {
  if (!params.batchedReviewSubmission && !params.reviewProvider) {
    throw new Error(
      "runReviewEvaluationWorkflowV45 requires either batchedReviewSubmission or reviewProvider.",
    );
  }
  const roleAware = params.roleAware ?? params.basic.schemaVersion === "BasicAnalysisHandoff@9";
  const registry = createReviewWorkflowV45Registry({
    roleAware,
    batchBudget: params.batchBudget,
    reviewProvider: params.reviewProvider,
  });
  const compiled = compileWorkflow(roleAware ? REVIEW_WORKFLOW_V46 : REVIEW_WORKFLOW_V45, registry);
  const policies = params.policies ?? createModule3PolicyBundle20261214(roleAware);
  const services: WorkflowServices = {
    clock: params.services?.clock ?? new SystemClock(),
    checkpoints: params.services?.checkpoints ?? new InMemoryCheckpointStore(),
    runs: params.services?.runs ?? new InMemoryRunStore(),
    ...(params.reviewProvider ? { modelProvider: params.reviewProvider.provider } : {}),
    ...(params.services?.modelProvider ? { modelProvider: params.services.modelProvider } : {}),
    ...(params.services?.dependencyVersions
      ? { dependencyVersions: params.services.dependencyVersions }
      : {}),
  };

  let resolvedNumericRoles: WorkflowNumericRoles | null = params.numericRoleEvaluation ?? null;
  if (!resolvedNumericRoles && roleAware) {
    resolvedNumericRoles = buildWorkflowNumericRoleEvaluation(params.basic);
  }

  const execution = await executeWorkflow(
    compiled,
    {
      basic: params.basic,
      advanced: params.advanced,
      policies,
      reviewPackage: null,
      batchedReviewSubmission: params.batchedReviewSubmission ?? null,
      playerIntent: params.playerIntent ?? null,
      numericRoleEvaluation: resolvedNumericRoles,
    },
    services,
  );

  return {
    handoff: reviewEvaluationHandoffSchema.parse(execution.values.reviewHandoff),
    executionOrder: Object.keys(execution.nodeResults),
  };
}

/** Unified Phase 1 (Basic@9 numeric roles) + Phase 2 (S-25 + A-31@3.6.0 batched + Dec 14, 2026 Bracket rules) entry point. */

export const runUnifiedPhase2ReviewWorkflow = runReviewEvaluationWorkflowV45;
