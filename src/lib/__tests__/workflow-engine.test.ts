import { describe, expect, it } from "vitest";
import { z } from "zod";
import { MockModelProvider } from "@/lib/workflow/model-provider-contracts";
import * as workflowEngine from "@/lib/workflow/engine";

// Collect the dependency graph before timing compiler/execution behavior in each test.
async function loadEngine() {
  return workflowEngine;
}

function manifest(nodeId: string, dependencies: string[] = []) {
  return {
    nodeId,
    version: "1.0.0",
    kind: "deterministic" as const,
    responsibility: `Execute ${nodeId}`,
    inputSchema: `${nodeId}Input@1`,
    outputSchema: `${nodeId}Output@1`,
    dependencies,
    cachePolicy: "content-addressed",
    timeoutMs: 1_000,
    failurePolicy: "abort-workflow" as const,
    owner: "test",
  };
}

function node(options: {
  id: string;
  dependencies?: string[];
  reads: Record<string, string>;
  writes: Record<string, string>;
  execute: (input: Record<string, unknown>) => Promise<Record<string, unknown>> | Record<string, unknown>;
}) {
  return {
    manifest: manifest(options.id, options.dependencies),
    inputSchema: z.object(Object.fromEntries(Object.keys(options.reads).map((key) => [key, z.unknown()]))),
    outputSchema: z.object(Object.fromEntries(Object.keys(options.writes).map((key) => [key, z.unknown()]))),
    reads: options.reads,
    writes: options.writes,
    execute: options.execute,
  };
}

describe("declarative workflow compiler", () => {
  it("compiles a fan-out and join from configuration", async () => {
    const engine = await loadEngine();
    expect(engine).not.toBeNull();
    if (!engine) return;

    const registry = new engine.NodeRegistry();
    registry.register(node({ id: "a", reads: { seed: "number@1" }, writes: { a: "number@1" }, execute: ({ seed }) => ({ a: Number(seed) + 1 }) }));
    registry.register(node({ id: "b", dependencies: ["a"], reads: { a: "number@1" }, writes: { b: "number@1" }, execute: ({ a }) => ({ b: Number(a) * 2 }) }));
    registry.register(node({ id: "c", dependencies: ["a"], reads: { a: "number@1" }, writes: { c: "number@1" }, execute: ({ a }) => ({ c: Number(a) * 3 }) }));
    registry.register(node({ id: "d", dependencies: ["b", "c"], reads: { b: "number@1", c: "number@1" }, writes: { total: "number@1" }, execute: ({ b, c }) => ({ total: Number(b) + Number(c) }) }));

    const compiled = engine.compileWorkflow({
      workflowId: "fanout",
      version: "1.0.0",
      inputChannels: { seed: "number@1" },
      nodes: ["a", "b", "c", "d"].map((nodeId) => ({ nodeId, version: "1.0.0" })),
      edges: [
        { from: "a", to: "b" },
        { from: "a", to: "c" },
        { from: "b", to: "d" },
        { from: "c", to: "d" },
      ],
      parallelGroups: [{ groupId: "facts", nodeIds: ["b", "c"], joinNodeId: "d" }],
      entryNodeId: "a",
      terminalNodeId: "d",
      budgets: { maxNodeExecutions: 4, maxParallelism: 2, maxDurationMs: 5_000 },
    }, registry);

    expect(compiled.levels).toEqual([["a"], ["b", "c"], ["d"]]);
  });

  it("joins unequal branch depths only after each declared endpoint writes its result", async () => {
    const { NodeRegistry, compileWorkflow, executeWorkflow, FrozenClock, InMemoryCheckpointStore, InMemoryRunStore } = workflowEngine;
    const registry = new NodeRegistry();
    registry.register(node({ id: "start", reads: {}, writes: { seed: "number@1" }, execute: () => ({ seed: 1 }) }));
    registry.register(node({ id: "fast", reads: { seed: "number@1" }, writes: { fast: "number@1" }, execute: () => ({ fast: 2 }) }));
    registry.register(node({ id: "slow", reads: { seed: "number@1" }, writes: { slow: "number@1" }, execute: () => ({ slow: 3 }) }));
    registry.register(node({ id: "tail", reads: { slow: "number@1" }, writes: { tail: "number@1" }, execute: () => ({ tail: 4 }) }));
    const join = ({ fast, tail }: Record<string, unknown>) => ({ total: Number(fast) + Number(tail) });
    registry.register(node({ id: "join", reads: { fast: "number@1", tail: "number@1" }, writes: { total: "number@1" }, execute: join }));
    const definition: workflowEngine.WorkflowDefinition = {
      workflowId: "asymmetric-fanout",
      version: "1.0.0",
      inputChannels: {},
      nodes: ["start", "fast", "slow", "tail", "join"].map((nodeId) => ({ nodeId, version: "1.0.0" })),
      edges: [
        { from: "start", to: "fast" }, { from: "start", to: "slow" }, { from: "slow", to: "tail" },
        { from: "fast", to: "join" }, { from: "tail", to: "join" },
      ],
      parallelGroups: [{ groupId: "split", nodeIds: ["fast", "slow"], joinNodeId: "join", joinSourceNodeIds: ["fast", "tail"] }],
      entryNodeId: "start",
      terminalNodeId: "join",
      budgets: { maxNodeExecutions: 5, maxParallelism: 2, maxDurationMs: 5_000 },
    };
    expect(() => compileWorkflow({
      ...definition,
      parallelGroups: [{ ...definition.parallelGroups[0], joinSourceNodeIds: ["fast", "slow"] }],
    }, registry)).toThrow(expect.objectContaining({ code: "PARALLEL_GROUP_INVALID" }));
    const result = await executeWorkflow(compileWorkflow(definition, registry), {}, {
      clock: new FrozenClock("2026-08-18T00:00:00.000Z"), checkpoints: new InMemoryCheckpointStore(), runs: new InMemoryRunStore(),
    });
    expect(result.values.total).toBe(6);
    expect(Object.keys(result.nodeResults)).toHaveLength(5);
  });

  it.each([
    ["unknown node", { nodes: [{ nodeId: "missing", version: "1.0.0" }] }, "NODE_NOT_REGISTERED"],
    ["unreachable node", { nodes: [{ nodeId: "a", version: "1.0.0" }, { nodeId: "orphan", version: "1.0.0" }] }, "NODE_UNREACHABLE"],
  ])("rejects %s", async (_label, override, code) => {
    const engine = await loadEngine();
    expect(engine).not.toBeNull();
    if (!engine) return;
    const registry = new engine.NodeRegistry();
    registry.register(node({ id: "a", reads: { seed: "number@1" }, writes: { out: "number@1" }, execute: () => ({ out: 1 }) }));
    if (_label === "unreachable node") {
      registry.register(node({ id: "orphan", reads: {}, writes: { orphan: "number@1" }, execute: () => ({ orphan: 1 }) }));
    }

    const candidate = {
      workflowId: "invalid",
      version: "1.0.0",
      inputChannels: { seed: "number@1" },
      edges: [],
      parallelGroups: [],
      entryNodeId: "a",
      terminalNodeId: "a",
      budgets: { maxNodeExecutions: 4, maxParallelism: 2, maxDurationMs: 5_000 },
      ...override,
      nodes: override.nodes ?? [{ nodeId: "a", version: "1.0.0" }],
    };
    expect(() => engine.compileWorkflow(candidate, registry)).toThrow(expect.objectContaining({ code }));
  });

  it("rejects unbounded cycles, parallel write conflicts, incompatible channels, and multiple terminals", async () => {
    const engine = await loadEngine();
    expect(engine).not.toBeNull();
    if (!engine) return;

    const makeRegistry = () => {
      const registry = new engine.NodeRegistry();
      registry.register(node({ id: "a", reads: { seed: "number@1" }, writes: { shared: "number@1" }, execute: () => ({ shared: 1 }) }));
      registry.register(node({ id: "b", dependencies: ["a"], reads: { shared: "number@2" }, writes: { shared: "number@1" }, execute: () => ({ shared: 2 }) }));
      return registry;
    };
    const base = {
      workflowId: "invalid",
      version: "1.0.0",
      inputChannels: { seed: "number@1" },
      nodes: ["a", "b"].map((nodeId) => ({ nodeId, version: "1.0.0" })),
      edges: [{ from: "a", to: "b" }],
      parallelGroups: [],
      entryNodeId: "a",
      terminalNodeId: "b",
      budgets: { maxNodeExecutions: 4, maxParallelism: 2, maxDurationMs: 5_000 },
    };

    expect(() => engine.compileWorkflow({ ...base, edges: [...base.edges, { from: "b", to: "a" }] }, makeRegistry()))
      .toThrow(expect.objectContaining({ code: "UNBOUNDED_CYCLE" }));
    expect(() => engine.compileWorkflow(base, makeRegistry()))
      .toThrow(expect.objectContaining({ code: "SCHEMA_INCOMPATIBLE" }));

    const parallelRegistry = new engine.NodeRegistry();
    parallelRegistry.register(node({ id: "a", reads: { seed: "number@1" }, writes: { a: "number@1" }, execute: () => ({ a: 1 }) }));
    parallelRegistry.register(node({ id: "b", dependencies: ["a"], reads: { a: "number@1" }, writes: { shared: "number@1" }, execute: () => ({ shared: 1 }) }));
    parallelRegistry.register(node({ id: "c", dependencies: ["a"], reads: { a: "number@1" }, writes: { shared: "number@1" }, execute: () => ({ shared: 2 }) }));
    expect(() => engine.compileWorkflow({
      ...base,
      nodes: ["a", "b", "c"].map((nodeId) => ({ nodeId, version: "1.0.0" })),
      edges: [{ from: "a", to: "b" }, { from: "a", to: "c" }],
      parallelGroups: [{ groupId: "conflict", nodeIds: ["b", "c"] }],
      terminalNodeId: "b",
    }, parallelRegistry)).toThrow(expect.objectContaining({ code: "PARALLEL_WRITE_CONFLICT" }));

    expect(() => engine.compileWorkflow({
      ...base,
      nodes: ["a", "b", "c"].map((nodeId) => ({ nodeId, version: "1.0.0" })),
      edges: [{ from: "a", to: "b" }, { from: "a", to: "c" }],
      terminalNodeId: "b",
    }, parallelRegistry)).toThrow(expect.objectContaining({ code: "MULTIPLE_TERMINALS" }));
  });

  it("rejects a manifest dependency that is absent from the configured graph", async () => {
    const engine = await loadEngine();
    expect(engine).not.toBeNull();
    if (!engine) return;

    const registry = new engine.NodeRegistry();
    registry.register(node({
      id: "only",
      dependencies: ["missing"],
      reads: { seed: "number@1" },
      writes: { out: "number@1" },
      execute: () => ({ out: 1 }),
    }));
    expect(() => engine.compileWorkflow({
      workflowId: "missing-dependency",
      version: "1.0.0",
      inputChannels: { seed: "number@1" },
      nodes: [{ nodeId: "only", version: "1.0.0" }],
      edges: [],
      parallelGroups: [],
      entryNodeId: "only",
      terminalNodeId: "only",
      budgets: { maxNodeExecutions: 1, maxParallelism: 1, maxDurationMs: 5_000 },
    }, registry)).toThrow(expect.objectContaining({ code: "DEPENDENCY_NOT_CONFIGURED" }));
  });
});

describe("workflow execution", () => {
  it("creates a node-scoped semantic runtime for semantic nodes", async () => {
    const engine = await loadEngine();
    expect(engine).not.toBeNull();
    if (!engine) return;
    const registry = new engine.NodeRegistry();
    let observedScope: Record<string, unknown> | undefined;
    registry.register(engine.defineSemanticNode({
      manifest: { ...manifest("semantic"), kind: "semantic", outputSchema: "SemanticOutput@1" },
      inputSchema: z.object({ semanticPolicy: z.object({ version: z.string() }) }),
      outputSchema: z.object({ result: z.boolean() }),
      reads: { semanticPolicy: "SemanticPolicy@1" },
      writes: { result: "boolean@1" },
      execute: async (_input, context) => {
        expect(context.modelProvider).toBeUndefined();
        observedScope = { ...context.semanticRuntime!.scope };
        const client = context.semanticRuntime!.bind({
          modelSnapshot: "fixture-model-v1",
          policyVersion: "policy-v1",
          maximumModelCalls: 1,
          maximumConcurrentModelCalls: 1,
          maximumOutputTokensPerCall: 100,
          maximumNodeDurationMs: 1_000,
        });
        const response = await client.invoke({
          promptVersion: "semantic-prompt-v1",
          modelSnapshot: "fixture-model-v1",
          messages: [{ role: "user", content: "fixture" }],
          outputSchema: z.object({ ok: z.literal(true) }),
          maximumOutputTokens: 100,
          timeoutMs: 1_000,
        });
        return { result: response.output.ok };
      },
    }));
    const compiled = engine.compileWorkflow({
      workflowId: "scoped-semantic-runtime",
      version: "1.0.0",
      inputChannels: { semanticPolicy: "SemanticPolicy@1" },
      nodes: [{ nodeId: "semantic", version: "1.0.0" }],
      edges: [],
      parallelGroups: [],
      entryNodeId: "semantic",
      terminalNodeId: "semantic",
      budgets: { maxNodeExecutions: 1, maxParallelism: 1, maxDurationMs: 5_000 },
    }, registry);

    const result = await engine.executeWorkflow(compiled, {
      semanticPolicy: { version: "policy-v1" },
    }, {
      clock: new engine.FrozenClock("2026-08-28T00:00:00.000Z"),
      checkpoints: new engine.InMemoryCheckpointStore(),
      runs: new engine.InMemoryRunStore(),
      modelProvider: new MockModelProvider([{ kind: "response", rawOutput: { ok: true } }], "fixture-family"),
      modelProviderName: "openai-compatible",
    });

    expect(observedScope).toEqual({
      nodeId: "semantic",
      nodeVersion: "1.0.0",
      runId: result.runId,
      attempt: 1,
      providerName: "openai-compatible",
    });
  });

  it("persists a complete latest-success record after a semantic node succeeds", async () => {
    const engine = await loadEngine();
    expect(engine).not.toBeNull();
    if (!engine) return;
    const successes: Array<Record<string, unknown>> = [];
    const registry = new engine.NodeRegistry();
    registry.register(engine.defineSemanticNode({
      manifest: { ...manifest("semantic"), kind: "semantic", outputSchema: "SemanticOutput@1" },
      inputSchema: z.object({ seed: z.number(), semanticPolicy: z.object({ version: z.string() }) }),
      outputSchema: z.object({ result: z.object({
        evidence: z.array(z.object({ sourceId: z.string(), locator: z.string() })),
      }) }),
      reads: { seed: "number@1", semanticPolicy: "SemanticPolicy@1" },
      writes: { result: "SemanticResult@1" },
      execute: async (input, context) => {
        expect(context.modelProvider).toBeUndefined();
        const response = await context.semanticRuntime!.bind({
          modelSnapshot: "fixture-model-v1",
          policyVersion: "policy-v1",
          maximumModelCalls: 1,
          maximumConcurrentModelCalls: 1,
          maximumOutputTokensPerCall: 100,
          maximumNodeDurationMs: 1_000,
        }).invoke({
          promptVersion: "semantic-prompt-v1",
          modelSnapshot: "fixture-model-v1",
          messages: [{ role: "user", content: String(input.seed) }],
          outputSchema: z.object({ ok: z.literal(true) }),
          maximumOutputTokens: 100,
          timeoutMs: 1_000,
        });
        return {
          result: {
            ok: response.output.ok,
            evidence: [{ sourceId: "oracle-a", locator: "face[0].oracleText#line:1" }],
          },
        };
      },
    }));
    const compiled = engine.compileWorkflow({
      workflowId: "semantic-success-record",
      version: "1.0.0",
      inputChannels: { seed: "number@1", semanticPolicy: "SemanticPolicy@1" },
      nodes: [{ nodeId: "semantic", version: "1.0.0" }],
      edges: [],
      parallelGroups: [],
      entryNodeId: "semantic",
      terminalNodeId: "semantic",
      budgets: { maxNodeExecutions: 1, maxParallelism: 1, maxDurationMs: 5_000 },
    }, registry);
    const result = await engine.executeWorkflow(compiled, {
      seed: 1,
      semanticPolicy: { version: "policy-v1" },
    }, {
      clock: new engine.FrozenClock("2026-08-25T10:00:00.000Z"),
      checkpoints: new engine.InMemoryCheckpointStore(),
      runs: new engine.InMemoryRunStore(),
      modelProvider: new MockModelProvider([{
        kind: "response", rawOutput: { ok: true }, providerRequestId: "request-1",
      }], "fixture-family"),
      modelProviderName: "openai-compatible",
      semanticInvocations: {
        putSemanticSuccess: async (record) => { successes.push(record); },
        putSemanticFailure: async () => undefined,
        getLatestSemanticSuccess: async () => null,
        listSemanticFailures: async () => [],
      },
    });

    expect(successes).toEqual([expect.objectContaining({
      nodeId: "semantic",
      nodeVersion: "1.0.0",
      runId: result.runId,
      attempt: 1,
      input: { seed: 1, semanticPolicy: { version: "policy-v1" } },
      inputHash: result.nodeResults.semantic.inputHash,
      provider: "openai-compatible",
      modelFamily: "fixture-family",
      modelSnapshot: "fixture-model-v1",
      promptVersion: "semantic-prompt-v1",
      schemaVersion: "SemanticOutput@1",
      policyVersion: "policy-v1",
      rawOutputs: [{ ok: true }],
      parsedOutput: result.nodeResults.semantic.output,
      evidenceReferences: [{ sourceId: "oracle-a", locator: "face[0].oracleText#line:1" }],
      completedAt: "2026-08-25T10:00:00.000Z",
    })]);
  });

  it("persists a semantic failure diagnostic without creating a success record", async () => {
    const engine = await loadEngine();
    expect(engine).not.toBeNull();
    if (!engine) return;
    const successes: Array<Record<string, unknown>> = [];
    const failures: Array<Record<string, unknown>> = [];
    const registry = new engine.NodeRegistry();
    registry.register(engine.defineSemanticNode({
      manifest: { ...manifest("semantic"), kind: "semantic", outputSchema: "SemanticOutput@1" },
      inputSchema: z.object({ semanticPolicy: z.object({ version: z.string() }) }),
      outputSchema: z.object({ result: z.boolean() }),
      reads: { semanticPolicy: "SemanticPolicy@1" },
      writes: { result: "boolean@1" },
      execute: async (input, context) => {
        expect(context.modelProvider).toBeUndefined();
        await context.semanticRuntime!.bind({
          modelSnapshot: "fixture-model-v1",
          policyVersion: "policy-v1",
          maximumModelCalls: 1,
          maximumConcurrentModelCalls: 1,
          maximumOutputTokensPerCall: 100,
          maximumNodeDurationMs: 1_000,
        }).invoke({
          promptVersion: "semantic-prompt-v1",
          modelSnapshot: "fixture-model-v1",
          messages: [{ role: "user", content: "fixture" }],
          outputSchema: z.object({ ok: z.literal(true) }),
          maximumOutputTokens: 100,
          timeoutMs: 1_000,
        });
        return { result: true };
      },
    }));
    const compiled = engine.compileWorkflow({
      workflowId: "semantic-failure-record",
      version: "1.0.0",
      inputChannels: { semanticPolicy: "SemanticPolicy@1" },
      nodes: [{ nodeId: "semantic", version: "1.0.0" }],
      edges: [],
      parallelGroups: [],
      entryNodeId: "semantic",
      terminalNodeId: "semantic",
      budgets: { maxNodeExecutions: 1, maxParallelism: 1, maxDurationMs: 5_000 },
    }, registry);
    await expect(engine.executeWorkflow(compiled, {
      semanticPolicy: { version: "policy-v1" },
    }, {
      clock: new engine.FrozenClock("2026-08-25T10:01:00.000Z"),
      checkpoints: new engine.InMemoryCheckpointStore(),
      runs: new engine.InMemoryRunStore(),
      modelProvider: new MockModelProvider([{
        kind: "failure", code: "MODEL_TIMEOUT", message: "fixture timeout",
      }], "fixture-family"),
      modelProviderName: "openai-compatible",
      semanticInvocations: {
        putSemanticSuccess: async (record) => { successes.push(record); },
        putSemanticFailure: async (record) => { failures.push(record); },
        getLatestSemanticSuccess: async () => null,
        listSemanticFailures: async () => [],
      },
    })).rejects.toMatchObject({ issue: { code: "NODE_EXECUTION_FAILED" } });

    expect(successes).toEqual([]);
    expect(failures).toEqual([expect.objectContaining({
      nodeId: "semantic",
      nodeVersion: "1.0.0",
      provider: "openai-compatible",
      modelFamily: "fixture-family",
      modelSnapshot: "fixture-model-v1",
      promptVersion: "semantic-prompt-v1",
      schemaVersion: "SemanticOutput@1",
      policyVersion: "policy-v1",
      code: "NODE_EXECUTION_FAILED",
      message: "fixture timeout",
      failedAt: "2026-08-25T10:01:00.000Z",
    })]);
  });


  it("builds kind-safe deterministic, semantic, and routing node adapters", async () => {
    const engine = await loadEngine();
    expect(engine).not.toBeNull();
    if (!engine) return;

    const base = node({ id: "adapter", reads: {}, writes: { value: "number@1" }, execute: () => ({ value: 1 }) });
    const deterministic = engine.defineDeterministicNode?.(base);
    const semantic = engine.defineSemanticNode?.({
      ...base,
      manifest: { ...base.manifest, nodeId: "semantic", kind: "semantic" },
    });
    const routing = engine.defineRoutingNode?.({
      ...base,
      manifest: { ...base.manifest, nodeId: "routing", kind: "routing" },
    });

    expect(deterministic?.manifest.kind).toBe("deterministic");
    expect(semantic?.manifest.kind).toBe("semantic");
    expect(routing?.manifest.kind).toBe("routing");
    expect(() => engine.defineSemanticNode?.(base)).toThrow(expect.objectContaining({ code: "NODE_KIND_MISMATCH" }));
  });

  it("routes from structured state using only configured conditional edges", async () => {
    const engine = await loadEngine();
    expect(engine).not.toBeNull();
    if (!engine) return;

    let rightRuns = 0;
    const registry = new engine.NodeRegistry();
    registry.register(node({ id: "route", reads: { choice: "string@1" }, writes: { route: "string@1" }, execute: ({ choice }) => ({ route: choice }) }));
    registry.register(node({ id: "left", dependencies: ["route"], reads: { route: "string@1" }, writes: { branch: "string@1" }, execute: () => ({ branch: "left" }) }));
    registry.register(node({ id: "right", dependencies: ["route"], reads: { route: "string@1" }, writes: { branch: "string@1" }, execute: () => { rightRuns += 1; return { branch: "right" }; } }));
    registry.register(node({ id: "finish", dependencies: ["left", "right"], reads: { branch: "string@1" }, writes: { result: "string@1" }, execute: ({ branch }) => ({ result: branch }) }));
    const compiled = engine.compileWorkflow({
      workflowId: "routing",
      version: "1.0.0",
      inputChannels: { choice: "string@1" },
      nodes: ["route", "left", "right", "finish"].map((nodeId) => ({ nodeId, version: "1.0.0" })),
      edges: [
        { from: "route", to: "left", condition: { path: "route", operator: "equals", value: "left" } },
        { from: "route", to: "right", condition: { path: "route", operator: "equals", value: "right" } },
        { from: "left", to: "finish" },
        { from: "right", to: "finish" },
      ],
      parallelGroups: [],
      entryNodeId: "route",
      terminalNodeId: "finish",
      budgets: { maxNodeExecutions: 4, maxParallelism: 2, maxDurationMs: 5_000 },
    }, registry);
    const result = await engine.executeWorkflow(compiled, { choice: "left" }, {
      clock: new engine.FrozenClock("2026-08-18T00:00:00.000Z"),
      checkpoints: new engine.InMemoryCheckpointStore(),
      runs: new engine.InMemoryRunStore(),
    });

    expect(result.values.result).toBe("left");
    expect(result.nodeResults.right).toBeUndefined();
    expect(rightRuns).toBe(0);
  });

  it("checkpoints and aborts a semantic node when its required provider is unavailable", async () => {
    const engine = await loadEngine();
    expect(engine).not.toBeNull();
    if (!engine) return;

    const registry = new engine.NodeRegistry();
    registry.register(engine.defineSemanticNode({
      ...node({ id: "semantic", reads: { seed: "number@1" }, writes: { result: "number@1" }, execute: () => ({ result: 1 }) }),
      manifest: { ...manifest("semantic"), kind: "semantic" },
    }));
    const compiled = engine.compileWorkflow({
      workflowId: "semantic-failure",
      version: "1.0.0",
      inputChannels: { seed: "number@1" },
      nodes: [{ nodeId: "semantic", version: "1.0.0" }],
      edges: [],
      parallelGroups: [],
      entryNodeId: "semantic",
      terminalNodeId: "semantic",
      budgets: { maxNodeExecutions: 1, maxParallelism: 1, maxDurationMs: 5_000 },
    }, registry);
    const checkpoints = new engine.InMemoryCheckpointStore();
    let failedRunId = "";
    try {
      await engine.executeWorkflow(compiled, { seed: 1 }, {
        clock: new engine.FrozenClock("2026-08-18T00:00:00.000Z"),
        checkpoints,
        runs: new engine.InMemoryRunStore(),
      });
    } catch (error) {
      expect(error).toMatchObject({ nodeId: "semantic", issue: { code: "MODEL_PROVIDER_UNAVAILABLE" } });
      failedRunId = (error as { runId: string }).runId;
    }

    expect((await checkpoints.list(failedRunId)).map((entry: { result: { status: string } }) => entry.result.status)).toEqual(["failed"]);
  });

  it("rejects a non-JSON-serializable node output before checkpointing success", async () => {
    const engine = await loadEngine();
    expect(engine).not.toBeNull();
    if (!engine) return;

    const registry = new engine.NodeRegistry();
    registry.register(node({
      id: "bad-output",
      reads: { seed: "number@1" },
      writes: { result: "json@1" },
      execute: () => ({ result: BigInt(1) }),
    }));
    const compiled = engine.compileWorkflow({
      workflowId: "bad-output",
      version: "1.0.0",
      inputChannels: { seed: "number@1" },
      nodes: [{ nodeId: "bad-output", version: "1.0.0" }],
      edges: [],
      parallelGroups: [],
      entryNodeId: "bad-output",
      terminalNodeId: "bad-output",
      budgets: { maxNodeExecutions: 1, maxParallelism: 1, maxDurationMs: 5_000 },
    }, registry);

    await expect(engine.executeWorkflow(compiled, { seed: 1 }, {
      clock: new engine.FrozenClock("2026-08-18T00:00:00.000Z"),
      checkpoints: new engine.InMemoryCheckpointStore(),
      runs: new engine.InMemoryRunStore(),
    })).rejects.toMatchObject({ nodeId: "bad-output", issue: { code: "NODE_OUTPUT_NOT_SERIALIZABLE" } });
  });

  it("runs fan-out nodes concurrently and joins their state patches", async () => {
    const engine = await loadEngine();
    expect(engine).not.toBeNull();
    if (!engine) return;

    let parallelStarts = 0;
    let release!: () => void;
    const bothStarted = new Promise<void>((resolve) => { release = resolve; });
    const registry = new engine.NodeRegistry();
    registry.register(node({ id: "a", reads: { seed: "number@1" }, writes: { a: "number@1" }, execute: () => ({ a: 2 }) }));
    const parallel = (id: string, factor: number) => node({
      id,
      dependencies: ["a"],
      reads: { a: "number@1" },
      writes: { [id]: "number@1" },
      execute: async ({ a }) => {
        parallelStarts += 1;
        if (parallelStarts === 2) release();
        await bothStarted;
        return { [id]: Number(a) * factor };
      },
    });
    registry.register(parallel("b", 2));
    registry.register(parallel("c", 3));
    registry.register(node({ id: "d", dependencies: ["b", "c"], reads: { b: "number@1", c: "number@1" }, writes: { total: "number@1" }, execute: ({ b, c }) => ({ total: Number(b) + Number(c) }) }));
    const compiled = engine.compileWorkflow({
      workflowId: "fanout",
      version: "1.0.0",
      inputChannels: { seed: "number@1" },
      nodes: ["a", "b", "c", "d"].map((nodeId) => ({ nodeId, version: "1.0.0" })),
      edges: [{ from: "a", to: "b" }, { from: "a", to: "c" }, { from: "b", to: "d" }, { from: "c", to: "d" }],
      parallelGroups: [{ groupId: "fanout", nodeIds: ["b", "c"], joinNodeId: "d" }],
      entryNodeId: "a",
      terminalNodeId: "d",
      budgets: { maxNodeExecutions: 4, maxParallelism: 2, maxDurationMs: 5_000 },
    }, registry);
    const checkpoints = new engine.InMemoryCheckpointStore();
    const runs = new engine.InMemoryRunStore();
    const result = await engine.executeWorkflow(compiled, { seed: 1 }, {
      clock: new engine.FrozenClock("2026-08-18T00:00:00.000Z"),
      checkpoints,
      runs,
    });

    expect(result.status).toBe("success");
    expect(result.values).toMatchObject({ b: 4, c: 6, total: 10 });
    expect(parallelStarts).toBe(2);
    expect((await checkpoints.list(result.runId))).toHaveLength(4);
  });

  it("persists the failing node, aborts downstream work, and supports explicit replay", async () => {
    const engine = await loadEngine();
    expect(engine).not.toBeNull();
    if (!engine) return;

    let shouldFail = true;
    let firstRuns = 0;
    let downstreamRuns = 0;
    const registry = new engine.NodeRegistry();
    registry.register(node({ id: "a", reads: { seed: "number@1" }, writes: { a: "number@1" }, execute: () => { firstRuns += 1; return { a: 1 }; } }));
    registry.register(node({ id: "b", dependencies: ["a"], reads: { a: "number@1" }, writes: { b: "number@1" }, execute: () => {
      if (shouldFail) throw new Error("dependency unavailable");
      return { b: 2 };
    } }));
    registry.register(node({ id: "c", dependencies: ["b"], reads: { b: "number@1" }, writes: { c: "number@1" }, execute: () => { downstreamRuns += 1; return { c: 3 }; } }));
    const compiled = engine.compileWorkflow({
      workflowId: "replay",
      version: "1.0.0",
      inputChannels: { seed: "number@1" },
      nodes: ["a", "b", "c"].map((nodeId) => ({ nodeId, version: "1.0.0" })),
      edges: [{ from: "a", to: "b" }, { from: "b", to: "c" }],
      parallelGroups: [],
      entryNodeId: "a",
      terminalNodeId: "c",
      budgets: { maxNodeExecutions: 3, maxParallelism: 1, maxDurationMs: 5_000 },
    }, registry);
    const checkpoints = new engine.InMemoryCheckpointStore();
    const runs = new engine.InMemoryRunStore();
    const services = { clock: new engine.FrozenClock("2026-08-18T00:00:00.000Z"), checkpoints, runs };

    let failedRunId = "";
    try {
      await engine.executeWorkflow(compiled, { seed: 1 }, services);
    } catch (error) {
      expect(error).toMatchObject({ nodeId: "b", issue: { code: "NODE_EXECUTION_FAILED" } });
      failedRunId = (error as { runId: string }).runId;
    }
    expect(failedRunId).not.toBe("");
    expect(downstreamRuns).toBe(0);
    expect((await checkpoints.list(failedRunId)).map((checkpoint: { result: { status: string } }) => checkpoint.result.status)).toEqual(["success", "failed"]);

    shouldFail = false;
    const replay = await engine.executeWorkflow(compiled, { seed: 1 }, services, {
      replayFrom: { runId: failedRunId, nodeId: "b" },
    });
    expect(replay.status).toBe("success");
    expect(firstRuns).toBe(1);
    expect(downstreamRuns).toBe(1);

    let mismatchedRunId = "";
    try {
      await engine.executeWorkflow(compiled, { seed: 2 }, services, {
        replayFrom: { runId: failedRunId, nodeId: "b" },
      });
    } catch (error) {
      expect(error).toMatchObject({ nodeId: "a", issue: { code: "REPLAY_INPUT_MISMATCH" } });
      mismatchedRunId = (error as { runId: string }).runId;
    }
    expect((await checkpoints.list(mismatchedRunId)).map((entry: { result: { status: string } }) => entry.result.status)).toEqual(["failed"]);
  });

  it("creates stable cache keys that invalidate on node or dependency version changes", async () => {
    const engine = await loadEngine();
    expect(engine).not.toBeNull();
    if (!engine) return;

    const first = engine.createNodeCacheKey({
      nodeId: "D-10",
      nodeVersion: "1.0.0",
      input: { b: 2, a: 1 },
      dependencies: { cards: "2026-08-18" },
    });
    const reordered = engine.createNodeCacheKey({
      nodeId: "D-10",
      nodeVersion: "1.0.0",
      input: { a: 1, b: 2 },
      dependencies: { cards: "2026-08-18" },
    });
    const upgraded = engine.createNodeCacheKey({
      nodeId: "D-10",
      nodeVersion: "1.0.1",
      input: { a: 1, b: 2 },
      dependencies: { cards: "2026-08-18" },
    });

    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(reordered).toBe(first);
    expect(upgraded).not.toBe(first);
  });

  it("attributes checkpoint persistence failure to the active node and aborts the run", async () => {
    const engine = await loadEngine();
    expect(engine).not.toBeNull();
    if (!engine) return;
    const registry = new engine.NodeRegistry();
    registry.register(node({
      id: "persist-me",
      reads: { seed: "number@1" },
      writes: { value: "number@1" },
      execute: () => ({ value: 1 }),
    }));
    const compiled = engine.compileWorkflow({
      workflowId: "checkpoint-failure",
      version: "1.0.0",
      inputChannels: { seed: "number@1" },
      nodes: [{ nodeId: "persist-me", version: "1.0.0" }],
      edges: [],
      parallelGroups: [],
      entryNodeId: "persist-me",
      terminalNodeId: "persist-me",
      budgets: { maxNodeExecutions: 1, maxParallelism: 1, maxDurationMs: 5_000 },
    }, registry);
    const runs = new engine.InMemoryRunStore();
    let failedRunId = "";

    try {
      await engine.executeWorkflow(compiled, { seed: 1 }, {
        clock: new engine.FrozenClock("2026-08-19T00:00:00.000Z"),
        checkpoints: {
          put: async () => { throw new Error("disk unavailable"); },
          list: async () => [],
        },
        runs,
      });
    } catch (error) {
      expect(error).toMatchObject({
        nodeId: "persist-me",
        issue: { code: "CHECKPOINT_WRITE_FAILED" },
      });
      failedRunId = (error as { runId: string }).runId;
    }

    expect(await runs.get(failedRunId)).toMatchObject({ status: "failed", failedNodeId: "persist-me" });
  });
});
