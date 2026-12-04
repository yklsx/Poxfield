import { z } from "zod";
import { analysisIssueSchema, nodeResultSchema, playerIntentSchema } from "@/lib/workflow/contracts";
import { runtimeWorkflowIdSchema } from "@/lib/workflow/workflow-ids";
import {
  recommendationConstraintsRequestSchema,
  recommendationConstraintsSchema,
} from "@/lib/workflow/phase6-contracts";

export const WORKFLOW_DECK_TEXT_MAX_LENGTH = 200_000;

export const workflowRunSourceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("text"),
    name: z.string().trim().min(1).max(160),
    text: z.string().min(1).max(WORKFLOW_DECK_TEXT_MAX_LENGTH),
  }).strict(),
  z.object({
    kind: z.literal("public-corpus"),
    entryId: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  }).strict(),
]);

const workflowRunRequestShape = {
  workflowId: runtimeWorkflowIdSchema,
  source: workflowRunSourceSchema,
  playerIntent: playerIntentSchema.optional(),
  recommendationConstraints: recommendationConstraintsRequestSchema.optional(),
};

function requirePhase6Constraints(
  value: { workflowId: string; recommendationConstraints?: unknown },
  context: z.RefinementCtx,
): void {
  if (value.workflowId === "workflow-v1-phase6-report" && value.recommendationConstraints === undefined) {
    context.addIssue({
      code: "custom",
      message: "The Phase 6 workflow requires recommendation constraints.",
      path: ["recommendationConstraints"],
    });
  }
}

export const createWorkflowRunRequestSchema = z.object(workflowRunRequestShape)
  .strict()
  .superRefine(requirePhase6Constraints);

export const createNodeTestRequestSchema = z.object({
  ...workflowRunRequestShape,
  targetNodeId: z.string().min(1),
}).strict().superRefine(requirePhase6Constraints);

export type CreateWorkflowRunRequest = z.infer<typeof createWorkflowRunRequestSchema>;
export type CreateNodeTestRequest = z.infer<typeof createNodeTestRequestSchema>;
export type WorkflowRunSource = z.infer<typeof workflowRunSourceSchema>;

const timestampSchema = z.string().datetime({ offset: true });

export const workflowRunRecordSchema = z.object({
  runId: z.string().min(1),
  workflowId: z.string().min(1),
  workflowVersion: z.string().min(1),
  mode: z.enum(["full", "node-test"]),
  targetNodeId: z.string().min(1).optional(),
  sourceKind: z.enum(["text", "public-corpus"]),
  status: z.enum(["running", "success", "failed"]),
  startedAt: timestampSchema,
  finishedAt: timestampSchema.optional(),
  failedNodeId: z.string().min(1).optional(),
  playerIntent: playerIntentSchema.optional(),
  recommendationConstraints: recommendationConstraintsSchema.optional(),
});

export const genericNodeResultSchema = nodeResultSchema(z.record(z.string(), z.unknown()));

export const nodeCheckpointSchema = z.object({
  runId: z.string().min(1),
  sequence: z.number().int().positive(),
  result: genericNodeResultSchema,
});

export const workflowRunEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("run-started"), run: workflowRunRecordSchema }),
  z.object({ type: z.literal("node-finished"), checkpoint: nodeCheckpointSchema }),
  z.object({ type: z.literal("run-succeeded"), run: workflowRunRecordSchema }),
  z.object({
    type: z.literal("run-failed"),
    run: workflowRunRecordSchema,
    issue: analysisIssueSchema,
  }),
]);

export type WorkflowRunEvent = z.infer<typeof workflowRunEventSchema>;

export const workflowRunViewSchema = z.object({
  run: workflowRunRecordSchema,
  checkpoints: z.array(nodeCheckpointSchema),
});

export type WorkflowRunView = z.infer<typeof workflowRunViewSchema>;
