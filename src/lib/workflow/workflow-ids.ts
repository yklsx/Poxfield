import { z } from "zod";

export const RUNTIME_WORKFLOW_IDS = [
  "workflow-v1-deterministic",
  "workflow-v1-phase3-semantics",
  "workflow-v1-phase3-evidence-audit",
  "workflow-v1-phase4-audit",
  "workflow-v1-phase5-assessment",
  "workflow-v1-phase6-report",
] as const;

export const runtimeWorkflowIdSchema = z.enum(RUNTIME_WORKFLOW_IDS);

export type RuntimeWorkflowId = z.infer<typeof runtimeWorkflowIdSchema>;
