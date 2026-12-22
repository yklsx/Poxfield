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
  type WorkflowDefinition,
} from "@/lib/workflow/engine";
import { basicAnalysisHandoffV9Schema } from "../01-basic-analysis/basic-v2";
import {
  advancedAnalysisHandoffV4Schema,
  type AdvancedAnalysisHandoffV4,
} from "../02-advanced-analysis/workflow-v2";
import {
  reusableReviewHandoffSchema,
  validateReusableReviewSources,
  type ReusableReviewOptions,
} from "../03-review-and-evaluation/reusable-workflow-v1";
import { reviewEvaluationHandoffSchema } from "../03-review-and-evaluation/contracts";
import { module4HandoffSchema } from "./contracts";
import { createReportWorkflowV2Registry, REPORT_WORKFLOW_V33 } from "./workflow-v2";
import { REPORT_POLICY_V2 } from "./policies";

const { reviewHandoff: _old, ...reportInputs } = REPORT_WORKFLOW_V33.inputChannels;
export const REPORT_REUSABLE_WORKFLOW_V1: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V33,
  workflowId: "report-and-assistant-package-reusable",
  version: "1.0.0",
  inputChannels: { ...reportInputs, reusableReviewHandoff: "ReusableReviewHandoff@1" },
  nodes: [
    { nodeId: "M4-EXECUTION-INPUT", version: "1.0.0" },
    ...REPORT_WORKFLOW_V33.nodes,
    { nodeId: "M4-EXECUTION-HANDOFF", version: "1.0.0" },
  ],
  edges: [
    { from: "M4-EXECUTION-INPUT", to: "M4-INPUT" },
    ...REPORT_WORKFLOW_V33.edges,
    { from: "M4-HANDOFF", to: "M4-EXECUTION-HANDOFF" },
  ],
  entryNodeId: "M4-EXECUTION-INPUT",
  terminalNodeId: "M4-EXECUTION-HANDOFF",
  terminalNodeIds: ["M4-EXECUTION-HANDOFF"],
  budgets: { ...REPORT_WORKFLOW_V33.budgets, maxNodeExecutions: 6, maxDurationMs: 240000 },
};
export const reusableReportHandoffSchema = z
  .strictObject({
    schemaVersion: z.literal("ReusableReportHandoff@1"),
    visibility: z.literal("internal"),
    executionWorkflow: z.literal("report-and-assistant-package-reusable@1.0.0"),
    report: module4HandoffSchema,
    reviewExecution: reusableReviewHandoffSchema,
    bindingHash: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .superRefine((v, c) => {
    const { bindingHash, ...body } = v;
    if (
      hash(body) !== bindingHash ||
      v.report.snapshotHash !== v.reviewExecution.execution.snapshotHash
    )
      c.addIssue({ code: "custom", message: "Reusable report source mismatch" });
  });

export function createReusableReportRegistry(context: ReusableReviewOptions) {
  const base = createReportWorkflowV2Registry(true, "equipment-protection"),
    registry = new NodeRegistry();
  compileWorkflow(REPORT_WORKFLOW_V33, base);
  for (const n of REPORT_WORKFLOW_V33.nodes) registry.register(base.get(n.nodeId)!);
  const inputSchema = z.strictObject({
      basic: basicAnalysisHandoffV9Schema,
      advanced: advancedAnalysisHandoffV4Schema,
      reusableReviewHandoff: reusableReviewHandoffSchema,
    }),
    outputSchema = z.strictObject({
      reviewHandoff: reviewEvaluationHandoffSchema,
      reportExecution: reusableReviewHandoffSchema,
    });
  const project = (raw: Record<string, unknown>) => {
    const p = inputSchema.parse(raw),
      h = validateReusableReviewSources(p.reusableReviewHandoff, p, context);
    return { reviewHandoff: h.review, reportExecution: h };
  };
  registry.register(
    defineDeterministicNode({
      manifest: {
        ...base.get("M4-INPUT")!.manifest,
        nodeId: "M4-EXECUTION-INPUT",
        version: "1.0.0",
        dependencies: [],
        inputSchema: "BasicAnalysisHandoff@9 + AdvancedAnalysisHandoff@4 + ReusableReviewHandoff@1",
        outputSchema: "ReviewEvaluationHandoff@1 + ReusableReviewHandoff@1",
        cacheDependencies: bindNodeCacheDependencies({
          execution: context.execution,
          sampling: context.sampledWindows.selection,
          support: context.supportWindows ?? null,
          rules: context.sampledWindows.reference,
        }),
      },
      inputSchema,
      outputSchema,
      reads: {
        basic: "BasicAnalysisHandoff@9",
        advanced: "AdvancedAnalysisHandoff@4",
        reusableReviewHandoff: "ReusableReviewHandoff@1",
      },
      writes: {
        reviewHandoff: "ReviewEvaluationHandoff@1",
        reportExecution: "ReusableReviewHandoff@1",
      },
      execute: project,
      validateOutput: (raw, out) => {
        const value = outputSchema.parse(out),
          p = inputSchema.parse(raw);
        if (
          hash(value.reviewHandoff) !== hash(p.reusableReviewHandoff.review) ||
          hash(value.reportExecution) !== hash(p.reusableReviewHandoff)
        )
          throw Error("Report execution input changed");
      },
    }),
  );
  const terminalInput = z.strictObject({
      module4Handoff: module4HandoffSchema,
      reportExecution: reusableReviewHandoffSchema,
    }),
    terminalOutput = z.strictObject({ reusableReportHandoff: reusableReportHandoffSchema }),
    finish = (raw: Record<string, unknown>) => {
      const p = terminalInput.parse(raw),
        body = {
          schemaVersion: "ReusableReportHandoff@1" as const,
          visibility: "internal" as const,
          executionWorkflow: "report-and-assistant-package-reusable@1.0.0" as const,
          report: p.module4Handoff,
          reviewExecution: p.reportExecution,
        };
      return { reusableReportHandoff: { ...body, bindingHash: hash(body) } };
    };
  registry.register(
    defineDeterministicNode({
      manifest: {
        ...base.get("M4-HANDOFF")!.manifest,
        nodeId: "M4-EXECUTION-HANDOFF",
        version: "1.0.0",
        dependencies: ["M4-HANDOFF", "M4-EXECUTION-INPUT"],
        inputSchema: "Module4Handoff@1 + ReusableReviewHandoff@1",
        outputSchema: "ReusableReportHandoff@1",
      },
      inputSchema: terminalInput,
      outputSchema: terminalOutput,
      reads: { module4Handoff: "Module4Handoff@1", reportExecution: "ReusableReviewHandoff@1" },
      writes: { reusableReportHandoff: "ReusableReportHandoff@1" },
      execute: finish,
      validateOutput: (raw, out) => {
        if (hash(terminalOutput.parse(out)) !== hash(finish(raw)))
          throw Error("Reusable report handoff changed");
      },
    }),
  );
  return registry;
}
export async function runReusableReportWorkflow(params: {
  basic: z.infer<typeof basicAnalysisHandoffV9Schema>;
  advanced: AdvancedAnalysisHandoffV4;
  reusableReviewHandoff: unknown;
  context: ReusableReviewOptions;
}) {
  const registry = createReusableReportRegistry(params.context),
    compiled = compileWorkflow(REPORT_REUSABLE_WORKFLOW_V1, registry),
    execution = await executeWorkflow(
      compiled,
      {
        basic: params.basic,
        advanced: params.advanced,
        reusableReviewHandoff: params.reusableReviewHandoff,
        policy: REPORT_POLICY_V2,
        optionalNarrative: null,
      },
      {
        clock: new SystemClock(),
        checkpoints: new InMemoryCheckpointStore(),
        runs: new InMemoryRunStore(),
      },
    );
  return {
    handoff: reusableReportHandoffSchema.parse(execution.values.reusableReportHandoff),
    executionOrder: Object.keys(execution.nodeResults),
  };
}
