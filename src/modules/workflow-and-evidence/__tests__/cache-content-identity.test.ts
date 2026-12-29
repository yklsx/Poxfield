import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { nodeManifestSchema } from "@/lib/workflow/contracts";
import {
  createBasicV2Registry,
  createBasicV9Registry,
} from "@/modules/deck-analysis/01-basic-analysis/workflow-v2";
import {
  compileWorkflow,
  createNodeCacheKey,
  defineDeterministicNode,
  executeWorkflow,
  FrozenClock,
  InMemoryCheckpointStore,
  InMemoryRunStore,
  NodeRegistry,
  type WorkflowDefinition,
} from "@/lib/workflow/engine";

const binding = (weight: number) => ({
  schemaVersion: "NodeCacheDependencies@1" as const,
  contentHashes: { "FixturePolicy@1": hash({ version: "FixturePolicy@1", weight }) },
});
const manifest = {
  nodeId: "source",
  version: "1.0.0",
  kind: "deterministic" as const,
  responsibility: "Exercise declared policy identity without semantic calls.",
  inputSchema: "FixtureInput@1",
  outputSchema: "FixtureValue@1",
  dependencies: [],
  cachePolicy: "content-addressed",
  timeoutMs: 1000,
  failurePolicy: "abort-workflow" as const,
  owner: "workflow",
};

const definition: WorkflowDefinition = {
  workflowId: "cache-policy-fixture",
  version: "1.0.0",
  inputChannels: { value: "FixtureValue@1" },
  nodes: [
    { nodeId: "source", version: "1.0.0" },
    { nodeId: "sink", version: "1.0.0" },
  ],
  edges: [{ from: "source", to: "sink" }],
  parallelGroups: [],
  entryNodeId: "source",
  terminalNodeId: "sink",
  budgets: { maxNodeExecutions: 2, maxParallelism: 1, maxDurationMs: 10_000 },
};
function compile(weight?: number) {
  const registry = new NodeRegistry();
  registry.register(
    defineDeterministicNode({
      manifest: {
        ...manifest,
        ...(weight === undefined ? {} : { cacheDependencies: binding(weight) }),
      },
      reads: { value: "FixtureValue@1" },
      writes: { projected: "FixtureValue@1" },
      inputSchema: z.object({ value: z.number() }),
      outputSchema: z.object({ projected: z.number() }),
      execute: (raw) => ({ projected: raw.value }),
    }),
  );
  registry.register(
    defineDeterministicNode({
      manifest: { ...manifest, nodeId: "sink", dependencies: ["source"] },
      reads: { projected: "FixtureValue@1" },
      writes: { result: "FixtureValue@1" },
      inputSchema: z.object({ projected: z.number() }),
      outputSchema: z.object({ result: z.number() }),
      execute: (raw) => ({ result: raw.projected }),
    }),
  );
  return compileWorkflow(definition, registry);
}
const services = () => ({
  clock: new FrozenClock("2026-12-04T00:00:00Z"),
  checkpoints: new InMemoryCheckpointStore(),
  runs: new InMemoryRunStore(),
  dependencyVersions: { cardData: "fixture" },
});

describe("declared policy content identity", () => {
  it("versions Basic@9 producers distinctly from legacy Basic@8", () => {
    const current = createBasicV9Registry();
    const legacy = createBasicV2Registry();
    for (const nodeId of ["B-01", "B-02"]) {
      expect(current.get(nodeId)!.manifest.version).toBe("3.0.0");
      expect(legacy.get(nodeId)!.manifest.version).toBe("2.2.0");
    }
  });

  it("retains and strictly validates versioned content hashes in a manifest", () => {
    expect(nodeManifestSchema.parse({ ...manifest, cacheDependencies: binding(1) })).toHaveProperty(
      "cacheDependencies",
      binding(1),
    );
    expect(
      nodeManifestSchema.safeParse({
        ...manifest,
        cacheDependencies: {
          schemaVersion: "NodeCacheDependencies@1",
          contentHashes: { policy: "forged" },
        },
      }).success,
    ).toBe(false);
    expect(
      nodeManifestSchema.safeParse({
        ...manifest,
        cacheDependencies: {
          schemaVersion: "NodeCacheDependencies@1",
          contentHashes: {},
        },
      }).success,
    ).toBe(false);
  });

  it("keeps legacy keys byte-identical and binds new policy bodies independently", () => {
    const legacy = {
      nodeId: "source",
      nodeVersion: "1.0.0",
      input: { value: 7 },
      dependencies: { cards: "v1" },
    };
    expect(createNodeCacheKey(legacy)).toBe(hash(legacy));
    expect(createNodeCacheKey({ ...legacy, contentDependencies: binding(1) })).not.toBe(
      createNodeCacheKey({ ...legacy, contentDependencies: binding(2) }),
    );
  });

  it("rejects explicit ancestor replay after a policy-only change", async () => {
    const runtime = services();
    const first = await executeWorkflow(compile(1), { value: 7 }, runtime);
    await expect(
      executeWorkflow(compile(2), { value: 7 }, runtime, {
        replayFrom: { runId: first.runId, nodeId: "sink" },
      }),
    ).rejects.toThrow(/REPLAY_INPUT_MISMATCH/);
  });

  it("allows matching new and legacy replay and preserves legacy input hashes", async () => {
    for (const weight of [undefined, 1]) {
      const runtime = services();
      const first = await executeWorkflow(compile(weight), { value: 7 }, runtime);
      const second = await executeWorkflow(compile(weight), { value: 7 }, runtime, {
        replayFrom: { runId: first.runId, nodeId: "sink" },
      });
      expect(second.nodeResults.source.metrics.cache).toBe("hit");
      expect(second.values.result).toBe(7);
      if (weight !== undefined)
        expect(second.nodeResults.source).toHaveProperty("contentDependencies", binding(weight));
      if (weight === undefined)
        expect(first.nodeResults.source.inputHash).toBe(
          hash({
            nodeId: "source",
            nodeVersion: "1.0.0",
            input: { value: 7 },
            dependencies: runtime.dependencyVersions,
          }),
        );
    }
  });

  it("cannot override declared content hashes with service dependency names", async () => {
    const runtime = {
      ...services(),
      dependencyVersions: { "FixturePolicy@1": hash({ version: "FixturePolicy@1", weight: 1 }) },
    };
    const first = await executeWorkflow(compile(1), { value: 7 }, runtime);
    const second = await executeWorkflow(compile(2), { value: 7 }, runtime);
    expect(first.nodeResults.source.inputHash).not.toBe(second.nodeResults.source.inputHash);
  });

  it("rejects a checkpoint whose content dependency receipt was changed", async () => {
    const runtime = services();
    const first = await executeWorkflow(compile(1), { value: 7 }, runtime);
    const checkpoints = await runtime.checkpoints.list(first.runId);
    const source = checkpoints.find((checkpoint) => checkpoint.result.nodeId === "source")!;
    Object.assign(source.result, { contentDependencies: binding(2) });
    const altered = {
      ...runtime,
      checkpoints: {
        put: runtime.checkpoints.put.bind(runtime.checkpoints),
        list: async () => checkpoints,
      },
    };
    await expect(
      executeWorkflow(compile(1), { value: 7 }, altered, {
        replayFrom: { runId: first.runId, nodeId: "sink" },
      }),
    ).rejects.toThrow(/REPLAY_POLICY_IDENTITY_MISMATCH/);
  });
});
