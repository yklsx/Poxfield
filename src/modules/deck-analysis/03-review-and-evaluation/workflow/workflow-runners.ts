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
  REVIEW_WORKFLOW_V2,
  REVIEW_WORKFLOW_V45,
  REVIEW_WORKFLOW_V46,
  type Module3ReviewProviderOptions,
} from "./workflow-declarations";
import { createReviewWorkflowV2Registry } from "./workflow-registry-core";
import { createReviewWorkflowV45Registry } from "./workflow-registry-phase2";

export async function runReviewEvaluationWorkflowV2(params: {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffV4;
  reviewPackage?: OnlineReviewPackageV2 | null;
  reviewProvider?: Module3ReviewProviderOptions;
  policies?: Module3PolicyBundle;
  playerIntent?: PlayerIntentDeclaration | null;
  services?: Partial<WorkflowServices>;
  workflowDefinitionOverride?: WorkflowDefinition;
}): Promise<{
  handoff: ReviewEvaluationHandoff;
  executionOrder: string[];
}> {
  const roleAware = params.basic.schemaVersion === "BasicAnalysisHandoff@9";
  const registry = createReviewWorkflowV2Registry({
    roleAware,
    reviewProvider: params.reviewProvider,
  });
  const baseDef = params.workflowDefinitionOverride ?? REVIEW_WORKFLOW_V2;
  const def: WorkflowDefinition = roleAware
    ? {
        ...baseDef,
        inputChannels: { ...baseDef.inputChannels, basic: "BasicAnalysisHandoff@9" },
      }
    : baseDef;
  const compiled = compileWorkflow(def, registry);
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

export const runCurrentReviewEvaluationWorkflow = runReviewEvaluationWorkflowV2;

export async function runReviewEvaluationWorkflowV45(params: {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffV6;
  batchedReviewSubmission?: A31BatchedReviewSubmission | null;
  reviewProvider?: Module3ReviewProviderOptions;
  batchBudget?: Partial<A31BatchBudget>;
  policies?: Module3PolicyBundle;
  playerIntent?: PlayerIntentDeclaration | null;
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

  const execution = await executeWorkflow(
    compiled,
    {
      basic: params.basic,
      advanced: params.advanced,
      policies,
      reviewPackage: null,
      batchedReviewSubmission: params.batchedReviewSubmission ?? null,
      playerIntent: params.playerIntent ?? null,
    },
    services,
  );

  return {
    handoff: reviewEvaluationHandoffSchema.parse(execution.values.reviewHandoff),
    executionOrder: Object.keys(execution.nodeResults),
  };
}

/** Unified Phase 2 (Basic@9 + S-25 + A-31@3.6.0 batched + Dec 14, 2026 Bracket rules) entry point. */
export const runUnifiedPhase2ReviewWorkflow = runReviewEvaluationWorkflowV45;
