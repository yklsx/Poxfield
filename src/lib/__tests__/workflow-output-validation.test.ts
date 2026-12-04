import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { NodeExecutionError } from "@/lib/workflow/contracts";
import {
  FrozenClock, InMemoryCheckpointStore, InMemoryRunStore, NodeRegistry,
  compileWorkflow, executeWorkflow, type NodeCheckpoint, type NodeDefinition,
} from "@/lib/workflow/engine";

function setup(invalidFreshOutput = false) {
  let executions = 0, validations = 0, downstream = 0;
  const guarded = {
    manifest: { nodeId: "guarded", version: "1.0.0", kind: "deterministic" as const,
      responsibility: "Validate a synthetic input/output relation.", inputSchema: "Seed@1", outputSchema: "Bound@1",
      dependencies: [], cachePolicy: "full-input", timeoutMs: 1000, failurePolicy: "abort-workflow" as const, owner: "tests" },
    reads: { seed: "Seed@1" }, writes: { bound: "Bound@1" },
    inputSchema: z.object({ seed: z.number() }).strict(), outputSchema: z.object({ bound: z.number() }).strict(),
    execute: ({ seed }: Record<string, unknown>) => { executions++; return { bound: Number(seed) + (invalidFreshOutput ? 1 : 0) }; },
    validateOutput: (input: Record<string, unknown>, output: Record<string, unknown>) => {
      validations++;
      if (input.seed !== output.bound) throw new NodeExecutionError({ nodeId: "guarded", code: "OUTPUT_SOURCE_MISMATCH", severity: "error", message: "Output differs from its exact source input." });
    },
  };
  const finish: NodeDefinition = { ...guarded, manifest: { ...guarded.manifest, nodeId: "finish", dependencies: ["guarded"] },
    reads: { bound: "Bound@1" }, writes: { done: "Done@1" },
    inputSchema: z.object({ bound: z.number() }).strict(), outputSchema: z.object({ done: z.number() }).strict(),
    execute: ({ bound }) => { downstream++; return { done: bound }; },
  };
  // The terminal consumes a different contract and has no input/output relation hook.
  delete (finish as Partial<typeof guarded>).validateOutput;
  const registry = new NodeRegistry().register(guarded).register(finish);
  const compiled = compileWorkflow({ workflowId: "synthetic-output-validation", version: "1.0.0", inputChannels: { seed: "Seed@1" },
    nodes: ["guarded", "finish"].map((nodeId) => ({ nodeId, version: "1.0.0" })), edges: [{ from: "guarded", to: "finish" }], parallelGroups: [],
    entryNodeId: "guarded", terminalNodeId: "finish", budgets: { maxNodeExecutions: 2, maxParallelism: 1, maxDurationMs: 5000 } }, registry);
  const checkpoints = new InMemoryCheckpointStore(), runs = new InMemoryRunStore();
  const services = { clock: new FrozenClock("2026-11-01T00:00:00.000Z"), checkpoints, runs };
  return { compiled, services, counts: () => ({ executions, validations, downstream }) };
}

describe("input-bound output validation on execution and explicit replay", () => {
  it("fails a fresh shape-valid but source-invalid output before downstream or success persistence", async () => {
    const sample = setup(true);
    await expect(executeWorkflow(sample.compiled, { seed: 7 }, sample.services)).rejects.toMatchObject({ nodeId: "guarded", issue: { code: "OUTPUT_SOURCE_MISMATCH" } });
    expect(sample.counts()).toEqual({ executions: 1, validations: 1, downstream: 0 });
  });

  it("revalidates an explicitly selected valid ancestor without executing it again", async () => {
    const sample = setup(), original = await executeWorkflow(sample.compiled, { seed: 7 }, sample.services);
    const replay = await executeWorkflow(sample.compiled, { seed: 7 }, sample.services, { replayFrom: { runId: original.runId, nodeId: "finish" } });
    expect(replay.values.done).toBe(7);
    expect(replay.nodeResults.guarded.metrics.cache).toBe("hit");
    expect(sample.counts()).toEqual({ executions: 1, validations: 2, downstream: 2 });
  });

  it.each(["output-schema", "output-hash", "resealed-source-mismatch", "foreign-run"] as const)("rejects corrupted replay %s without recomputation or downstream execution", async (kind) => {
    const sample = setup(), original = await executeWorkflow(sample.compiled, { seed: 7 }, sample.services);
    const selected = await sample.services.checkpoints.list(original.runId), originalBytes = JSON.stringify(selected);
    const altered = structuredClone(selected);
    const result = altered[0].result;
    if (result.status !== "success") throw new Error("Fixture requires a successful ancestor.");
    if (kind === "output-schema") { result.output = { bound: "7" }; result.outputHash = hash(result.output); }
    if (kind === "output-hash") result.outputHash = "0".repeat(64);
    if (kind === "resealed-source-mismatch") { result.output = { bound: 8 }; result.outputHash = hash(result.output); }
    if (kind === "foreign-run") result.runId = "unselected-run";
    const written: NodeCheckpoint[] = [];
    const services = { ...sample.services, checkpoints: { list: async () => structuredClone(altered), put: async (entry: NodeCheckpoint) => { written.push(entry); } } };
    const code = kind === "output-schema" ? "REPLAY_OUTPUT_INVALID" : kind === "output-hash" ? "REPLAY_OUTPUT_HASH_MISMATCH" : kind === "foreign-run" ? "REPLAY_SOURCE_MISMATCH" : "OUTPUT_SOURCE_MISMATCH";
    await expect(executeWorkflow(sample.compiled, { seed: 7 }, services, { replayFrom: { runId: original.runId, nodeId: "finish" } })).rejects.toMatchObject({ nodeId: "guarded", issue: { code } });
    expect(sample.counts().executions).toBe(1); expect(sample.counts().downstream).toBe(1);
    expect(written.map((entry) => entry.result.status)).toEqual(["failed"]);
    expect(written[0].result).not.toHaveProperty("output");
    expect(JSON.stringify(await sample.services.checkpoints.list(original.runId))).toBe(originalBytes);
  });
});
