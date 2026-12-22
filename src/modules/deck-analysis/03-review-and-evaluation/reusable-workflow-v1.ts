import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  NodeRegistry,
  compileWorkflow,
  defineDeterministicNode,
  bindNodeCacheDependencies,
  executeWorkflow,
  InMemoryRunStore,
  InMemoryCheckpointStore,
  SystemClock,
} from "@/lib/workflow/engine";
import {
  createReviewWorkflowV2Registry,
  REVIEW_WORKFLOW_V41,
  runReviewEvaluationWorkflowV41,
} from "./workflow-v2";
import { createDefaultModule3PolicyBundle } from "./policies";
import {
  createD14ReusableReadinessNode,
  d14ReusableReadinessSchema,
  d14ReusableExecutionSchema,
} from "./feasibility/d14-reusable-node";
import {
  createD14ReusableSupportNode,
  d14ReusableSupportSchema,
} from "./feasibility/d14-reusable-support-node";
import {
  d14SupportSelectionSchema,
  sampledReadinessSchema,
  conditionalSupportReadinessSchema,
} from "./feasibility/d14-sampled-contracts";
import {
  module3AlignedInputSchema,
  finalLedgerV2Schema,
  jointFeasibilityReportSchema,
  reviewEvaluationHandoffSchema,
} from "./contracts";
import { analyzeJointFeasibility } from "./feasibility/joint-feasibility";
import type { WorkflowDefinition } from "@/lib/workflow/engine";

type BaseOptions = NonNullable<Parameters<typeof createReviewWorkflowV2Registry>[0]>;
export type ReusableReviewOptions = BaseOptions & {
  sampledWindows: NonNullable<BaseOptions["sampledWindows"]>;
  execution: unknown;
};
const sha = z.string().regex(/^[a-f0-9]{64}$/);
export const reusableWindowBundleSchema = z
  .strictObject({
    schemaVersion: z.literal("D14ReusableWindowBundle@1"),
    snapshotHash: sha,
    ledgerHash: sha,
    primary: d14ReusableReadinessSchema,
    support: d14ReusableSupportSchema.nullable(),
    bindingHash: sha,
  })
  .superRefine((v, c) => {
    const { bindingHash, ...body } = v;
    if (
      hash(body) !== bindingHash ||
      v.primary.readiness.snapshotHash !== v.snapshotHash ||
      v.primary.readiness.ledgerHash !== v.ledgerHash ||
      (v.support &&
        (v.support.readiness.snapshotHash !== v.snapshotHash ||
          v.support.readiness.ledgerHash !== v.ledgerHash ||
          hash(v.primary.execution) !== hash(v.support.execution)))
    )
      c.addIssue({ code: "custom", message: "Reusable window bundle source mismatch" });
  });
export const reusableReviewHandoffSchema = z
  .strictObject({
    schemaVersion: z.literal("ReusableReviewHandoff@1"),
    executionWorkflow: z.literal("review-and-evaluation-reusable@1.0.0"),
    review: reviewEvaluationHandoffSchema,
    execution: reusableWindowBundleSchema,
    bindingHash: sha,
  })
  .superRefine((v, c) => {
    const { bindingHash, ...body } = v,
      f = v.review.internal.featureVector;
    if (
      hash(body) !== bindingHash ||
      hash(f.sampledReadiness) !== hash(v.execution.primary.readiness) ||
      hash(f.supportReadiness ?? null) !== hash(v.execution.support?.readiness ?? null) ||
      v.review.internal.finalLedger.snapshotHash !== v.execution.snapshotHash
    )
      c.addIssue({ code: "custom", message: "Review execution provenance mismatch" });
  });

export const REVIEW_REUSABLE_WORKFLOW_V1: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V41,
  workflowId: "review-and-evaluation-reusable",
  version: "1.0.0",
  nodes: [
    ...REVIEW_WORKFLOW_V41.nodes.map((n) =>
      n.nodeId === "D-14"
        ? { ...n, version: "2.69.0" }
        : n.nodeId === "R-40"
          ? { ...n, version: "2.42.0" }
          : n,
    ),
    { nodeId: "D14-EXECUTION", version: "1.0.0" },
    { nodeId: "M3-EXECUTION-HANDOFF", version: "1.0.0" },
  ],
  edges: [
    ...REVIEW_WORKFLOW_V41.edges.filter((e) => !(e.from === "D-14" && e.to === "R-40")),
    { from: "D-14", to: "D14-EXECUTION" },
    { from: "D14-EXECUTION", to: "R-40" },
    { from: "M3-HANDOFF", to: "M3-EXECUTION-HANDOFF" },
  ],
  terminalNodeId: "M3-EXECUTION-HANDOFF",
  terminalNodeIds: ["M3-EXECUTION-HANDOFF"],
  budgets: { ...REVIEW_WORKFLOW_V41.budgets, maxNodeExecutions: 11 },
};

export function createReusableReviewRegistry(options: ReusableReviewOptions) {
  if (
    options.sampledWindows.selection &&
    typeof options.sampledWindows.selection === "object" &&
    (options.sampledWindows.selection as { schemaVersion?: string }).schemaVersion ===
      "D14SamplingSelection@18"
  )
    throw Error("Top selection requires its separately versioned complete consumer workflow");
  const execution = d14ReusableExecutionSchema.parse(options.execution),
    base = createReviewWorkflowV2Registry(options);
  compileWorkflow(REVIEW_WORKFLOW_V41, base);
  const sourceOptions = {
      reference: options.sampledWindows.reference,
      reader: options.sampledWindows.reader,
    },
    primary = createD14ReusableReadinessNode({
      ...sourceOptions,
      sampling: options.sampledWindows.selection,
      execution,
    }),
    supportSelection = options.supportWindows
      ? d14SupportSelectionSchema.parse(options.supportWindows)
      : null,
    support = supportSelection
      ? createD14ReusableSupportNode({ ...sourceOptions, selection: supportSelection, execution })
      : null,
    registry = new NodeRegistry(),
    original = base.get("D-14")!;
  const inputSchema = z.strictObject({
      alignedInput: module3AlignedInputSchema,
      finalLedger: finalLedgerV2Schema,
    }),
    outputSchema = z.strictObject({
      jointFeasibility: jointFeasibilityReportSchema,
      reusableWindows: reusableWindowBundleSchema,
    });
  function parents(raw: Record<string, unknown>) {
    const parsed = original.inputSchema.parse(raw),
      { alignedInput: a, finalLedger } = inputSchema.parse(parsed);
    return {
      basic: a.basic,
      advanced: a.advanced,
      finalLedger,
      ruleReference: options.sampledWindows.reference,
    };
  }
  for (const n of REVIEW_WORKFLOW_V41.nodes) {
    const old = base.get(n.nodeId)!;
    if (n.nodeId === "D-14")
      registry.register(
        defineDeterministicNode({
          ...old,
          manifest: {
            ...old.manifest,
            version: "2.69.0",
            outputSchema: "JointFeasibilityReport@1 + D14ReusableWindowBundle@1",
            cacheDependencies: bindNodeCacheDependencies({
              source: old.manifest.cacheDependencies,
              primary: primary.manifest,
              support: support?.manifest ?? null,
              execution,
            }),
          },
          outputSchema,
          writes: {
            jointFeasibility: "JointFeasibilityReport@1",
            reusableWindows: "D14ReusableWindowBundle@1",
          },
          execute: async (raw, context) => {
            const p = parents(raw),
              a = inputSchema.parse(raw).alignedInput,
              first = await primary.execute(p, context),
              second = support ? await support.execute(p, context) : null;
            const body = {
              schemaVersion: "D14ReusableWindowBundle@1" as const,
              snapshotHash: p.basic.snapshot.contentHash,
              ledgerHash: hash(p.finalLedger),
              primary: d14ReusableReadinessSchema.parse(first.reusableReadiness),
              support: second ? d14ReusableSupportSchema.parse(second.reusableSupport) : null,
            };
            return {
              jointFeasibility: analyzeJointFeasibility(
                a.basic,
                a.advanced,
                p.finalLedger,
                a.policies.feasibility,
              ),
              reusableWindows: { ...body, bindingHash: hash(body) },
            };
          },
          validateOutput: (raw, result) => {
            const value = outputSchema.parse(result),
              p = parents(raw);
            primary.validateOutput!(p, { reusableReadiness: value.reusableWindows.primary });
            if (Boolean(support) !== Boolean(value.reusableWindows.support))
              throw Error("Shared support execution omitted");
            if (support)
              support.validateOutput!(p, { reusableSupport: value.reusableWindows.support });
            const a = inputSchema.parse(raw).alignedInput;
            if (
              hash(value.jointFeasibility) !==
              hash(
                analyzeJointFeasibility(a.basic, a.advanced, p.finalLedger, a.policies.feasibility),
              )
            )
              throw Error("Joint feasibility source mismatch");
          },
        }),
      );
    else if (n.nodeId === "R-40")
      registry.register({
        ...old,
        manifest: {
          ...old.manifest,
          version: "2.42.0",
          dependencies: old.manifest.dependencies.map((id) =>
            id === "D-14" ? "D14-EXECUTION" : id,
          ),
        },
      });
    else registry.register(old);
  }
  const bridgeInput = z.strictObject({ reusableWindows: reusableWindowBundleSchema }),
    bridgeOutput = z.strictObject({
      sampledReadiness: sampledReadinessSchema,
      ...(support ? { supportReadiness: conditionalSupportReadinessSchema } : {}),
      reviewExecution: reusableWindowBundleSchema,
    });
  const bridge = (raw: Record<string, unknown>) => {
    const b = bridgeInput.parse(raw).reusableWindows;
    if (
      hash(b.primary.execution) !== hash(execution) ||
      hash(b.primary.readiness.selection) !== hash(options.sampledWindows.selection) ||
      Boolean(b.support) !== Boolean(support) ||
      (b.support && hash(b.support.readiness.selection) !== hash(supportSelection))
    )
      throw Error("Execution bridge selection mismatch");
    return {
      sampledReadiness: b.primary.readiness,
      ...(b.support ? { supportReadiness: b.support.readiness } : {}),
      reviewExecution: b,
    };
  };
  registry.register(
    defineDeterministicNode({
      manifest: {
        ...original.manifest,
        nodeId: "D14-EXECUTION",
        version: "1.0.0",
        responsibility:
          "Validate explicit execution envelopes and expose their bound source-model results to deterministic consumers.",
        inputSchema: "D14ReusableWindowBundle@1",
        outputSchema:
          "JointFeasibilityReport@20 + ConditionalSupportReadiness@18 + D14ReusableWindowBundle@1",
        dependencies: ["D-14"],
        cacheDependencies: bindNodeCacheDependencies({
          execution,
          selection: options.sampledWindows.selection,
          supportSelection,
        }),
      },
      inputSchema: bridgeInput,
      outputSchema: bridgeOutput,
      reads: { reusableWindows: "D14ReusableWindowBundle@1" },
      writes: {
        sampledReadiness: "JointFeasibilityReport@20",
        ...(support ? { supportReadiness: "ConditionalSupportReadiness@18" } : {}),
        reviewExecution: "D14ReusableWindowBundle@1",
      },
      execute: bridge,
      validateOutput: (raw, out) => {
        if (hash(bridgeOutput.parse(out)) !== hash(bridge(raw)))
          throw Error("Execution bridge output mismatch");
      },
    }),
  );
  const terminalInput = z.strictObject({
      reviewHandoff: reviewEvaluationHandoffSchema,
      reviewExecution: reusableWindowBundleSchema,
    }),
    terminalOutput = z.strictObject({ reusableReviewHandoff: reusableReviewHandoffSchema }),
    finish = (raw: Record<string, unknown>) => {
      const p = terminalInput.parse(raw),
        body = {
          schemaVersion: "ReusableReviewHandoff@1" as const,
          executionWorkflow: "review-and-evaluation-reusable@1.0.0" as const,
          review: p.reviewHandoff,
          execution: p.reviewExecution,
        };
      return { reusableReviewHandoff: { ...body, bindingHash: hash(body) } };
    };
  registry.register(
    defineDeterministicNode({
      manifest: {
        ...base.get("M3-HANDOFF")!.manifest,
        nodeId: "M3-EXECUTION-HANDOFF",
        version: "1.0.0",
        dependencies: ["M3-HANDOFF", "D14-EXECUTION"],
        inputSchema: "ReviewEvaluationHandoff@1 + D14ReusableWindowBundle@1",
        outputSchema: "ReusableReviewHandoff@1",
        cacheDependencies: bindNodeCacheDependencies({ execution }),
      },
      inputSchema: terminalInput,
      outputSchema: terminalOutput,
      reads: {
        reviewHandoff: "ReviewEvaluationHandoff@1",
        reviewExecution: "D14ReusableWindowBundle@1",
      },
      writes: { reusableReviewHandoff: "ReusableReviewHandoff@1" },
      execute: finish,
      validateOutput: (raw, out) => {
        if (hash(terminalOutput.parse(out)) !== hash(finish(raw)))
          throw Error("Execution handoff source mismatch");
      },
    }),
  );
  return registry;
}

type ReviewParams = Parameters<typeof runReviewEvaluationWorkflowV41>[0];
export type ReusableReviewParams = ReviewParams & {
  sampledWindows: NonNullable<ReviewParams["sampledWindows"]>;
  reviewPackage: NonNullable<ReviewParams["reviewPackage"]>;
  execution: unknown;
};
export function reusableReviewOptions(params: ReusableReviewParams): ReusableReviewOptions {
  if (!params.reviewPackage || params.reviewProvider || params.services?.modelProvider)
    throw Error(
      "Reusable deterministic development workflow requires an explicitly selected review artifact and no model provider",
    );
  return {
    roleAware: true,
    roleContext: true,
    abilityScope: true,
    modeAllocation: true,
    filteringConsumption: true,
    permissionWindows: true,
    resourceConsumption: true,
    topLibraryConsumption: true,
    tutorWindows: true,
    tutorGrammarV2: true,
    permanentTutorWindows: true,
    startingFrameWindows: true,
    componentWindows: true,
    stackInteractions: true,
    lifecycleRoles: true,
    conditionalRoleReferences: true,
    readinessConsumption: true,
    bracketEvidence: true,
    drawScalingReferences: true,
    drawTriggerFactors: true,
    tutorUseFacts: true,
    boundedTutorGrammar: true,
    dynamicTutors: true,
    deferredPolicyEvaluation: true,
    sampledChanceDemand: true,
    additionalTutorWindows: true,
    drawPaymentScopes: true,
    selectionAccessWindows: true,
    drawTriggerOpportunities: true,
    modalSelectionWindows: true,
    drawChoiceReferences: true,
    scheduledDrawWindows: true,
    attachmentDrawWindows: true,
    benefitOwnership: true,
    equipmentProtectionWindows: true,
    sampledWindows: params.sampledWindows,
    execution: params.execution,
    ...(params.supportWindows
      ? {
          supportWindows: params.supportWindows,
          physicalRecoveryWindows: true,
          physicalSupportWindows: true,
        }
      : {}),
  };
}
export async function runReusableReviewWorkflow(params: ReusableReviewParams) {
  const registry = createReusableReviewRegistry(reusableReviewOptions(params)),
    compiled = compileWorkflow(REVIEW_REUSABLE_WORKFLOW_V1, registry),
    execution = await executeWorkflow(
      compiled,
      {
        basic: params.basic,
        advanced: params.advanced,
        policies: params.policies ?? createDefaultModule3PolicyBundle(true),
        reviewPackage: params.reviewPackage,
        playerIntent: params.playerIntent ?? null,
      },
      {
        clock: params.services?.clock ?? new SystemClock(),
        checkpoints: params.services?.checkpoints ?? new InMemoryCheckpointStore(),
        runs: params.services?.runs ?? new InMemoryRunStore(),
        ...(params.services?.dependencyVersions
          ? { dependencyVersions: params.services.dependencyVersions }
          : {}),
      },
    );
  return {
    handoff: reusableReviewHandoffSchema.parse(execution.values.reusableReviewHandoff),
    executionOrder: Object.keys(execution.nodeResults),
  };
}
export function validateReusableReviewSources(
  raw: unknown,
  parents: Pick<ReviewParams, "basic" | "advanced">,
  options: ReusableReviewOptions,
) {
  const h = reusableReviewHandoffSchema.parse(raw),
    p = {
      basic: parents.basic,
      advanced: parents.advanced,
      finalLedger: h.review.internal.finalLedger,
      ruleReference: options.sampledWindows.reference,
    },
    execution = d14ReusableExecutionSchema.parse(options.execution),
    common = { reference: options.sampledWindows.reference, reader: options.sampledWindows.reader };
  createD14ReusableReadinessNode({
    ...common,
    sampling: options.sampledWindows.selection,
    execution,
  }).validateOutput!(p, { reusableReadiness: h.execution.primary });
  if (Boolean(options.supportWindows) !== Boolean(h.execution.support))
    throw Error("Review shared execution selection mismatch");
  if (options.supportWindows)
    createD14ReusableSupportNode({ ...common, selection: options.supportWindows, execution })
      .validateOutput!(p, { reusableSupport: h.execution.support });
  return h;
}
