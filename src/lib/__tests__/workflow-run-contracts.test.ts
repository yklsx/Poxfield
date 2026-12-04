import { describe, expect, it } from "vitest";
import {
  createNodeTestRequestSchema,
  createWorkflowRunRequestSchema,
  workflowRunEventSchema,
} from "@/lib/workflow/run-contracts";

describe("workflow run contracts", () => {
  it("accepts server-owned text and public corpus sources", () => {
    expect(createWorkflowRunRequestSchema.parse({
      workflowId: "workflow-v1-deterministic",
      source: { kind: "text", name: "Manual deck", text: "Commander\n1 Test" },
    }).source.kind).toBe("text");
    expect(createNodeTestRequestSchema.parse({
      workflowId: "workflow-v1-deterministic",
      targetNodeId: "D-11",
      source: { kind: "public-corpus", entryId: "quick-draw-otc" },
    }).targetNodeId).toBe("D-11");

    for (const workflowId of [
      "workflow-v1-phase3-semantics",
      "workflow-v1-phase3-evidence-audit",
      "workflow-v1-phase4-audit",
      "workflow-v1-phase5-assessment",
    ]) {
      expect(createWorkflowRunRequestSchema.parse({
        workflowId,
        source: { kind: "text", name: "Phase 3", text: "Commander\n1 Test" },
      }).workflowId).toBe(workflowId);
    }
  });

  it("rejects oversized deck text and client-provided policy data", () => {
    expect(() => createWorkflowRunRequestSchema.parse({
      workflowId: "workflow-v1-deterministic",
      source: { kind: "text", name: "Huge", text: "x".repeat(200_001) },
    })).toThrow();
    expect(() => createWorkflowRunRequestSchema.parse({
      workflowId: "workflow-v1-deterministic",
      source: { kind: "public-corpus", entryId: "quick-draw-otc" },
      commanderPolicy: { version: "client-controlled" },
    })).toThrow();
  });

  it("accepts optional versioned player intent and rejects empty or unknown intent", () => {
    expect(createWorkflowRunRequestSchema.parse({
      workflowId: "workflow-v1-deterministic",
      source: { kind: "text", name: "Manual deck", text: "Commander\n1 Test" },
      playerIntent: {
        schemaVersion: "PlayerIntent@1",
        declaredBracket: 3,
        gameIntent: "social",
        notes: "Avoid repeated extra turns.",
      },
    }).playerIntent).toMatchObject({ declaredBracket: 3, gameIntent: "social" });
    expect(() => createWorkflowRunRequestSchema.parse({
      workflowId: "workflow-v1-deterministic",
      source: { kind: "text", name: "Manual deck", text: "Commander\n1 Test" },
      playerIntent: { schemaVersion: "PlayerIntent@1" },
    })).toThrow();
    expect(() => createWorkflowRunRequestSchema.parse({
      workflowId: "workflow-v1-deterministic",
      source: { kind: "text", name: "Manual deck", text: "Commander\n1 Test" },
      playerIntent: { schemaVersion: "PlayerIntent@1", gameIntent: "win-at-all-costs" },
    })).toThrow();
  });

  it("validates readonly run events", () => {
    const event = workflowRunEventSchema.parse({
      type: "run-failed",
      run: {
        runId: "run-1",
        workflowId: "workflow-v1-deterministic",
        workflowVersion: "1.0.0",
        mode: "full",
        status: "failed",
        startedAt: "2026-08-19T00:00:00.000Z",
        finishedAt: "2026-08-19T00:00:01.000Z",
        failedNodeId: "I-03",
        sourceKind: "text",
      },
      issue: { nodeId: "I-03", code: "DECK_INVALID", severity: "error", message: "Invalid deck." },
    });
    expect(event.type).toBe("run-failed");
  });
});
