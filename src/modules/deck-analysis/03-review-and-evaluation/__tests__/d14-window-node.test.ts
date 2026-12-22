import { describe, expect, it } from "vitest";
import { z } from "zod";
import * as d14 from "../feasibility/d14-window-node";
import upstreamFixture from "../__fixtures__/d14-node-fixture.json";
import { basicAnalysisHandoffV9Schema } from "../../01-basic-analysis/basic-v2";
import { finalLedgerV2Schema } from "../contracts";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  createPinnedRulesReference,
  createWorkspaceArtifactReader,
  pinnedRulesReferenceSchema,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
import {
  compileWorkflow,
  executeWorkflow,
  defineDeterministicNode,
  NodeRegistry,
  FrozenClock,
  InMemoryCheckpointStore,
  InMemoryRunStore,
  type WorkflowDefinition,
} from "@/lib/workflow/engine";
import { rebuildRoleAwareFixture } from "./role-fixture-rebuild";

const reader = createWorkspaceArtifactReader(process.cwd());
const reference = createPinnedRulesReference({
  reader,
  manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
}).reference;
function fixture() {
  const value = structuredClone(upstreamFixture);
  // Explicit deterministic counterfactual; the frozen semantic source and
  // historical artifact keep their original identity and bytes.
  const basic = rebuildRoleAwareFixture(value.basic9);
  const ledger = finalLedgerV2Schema.parse(value.ledger);
  return { rawBasic: basic, rawLedger: ledger, rawRules: structuredClone(reference) };
}
function workflow() {
  const node = d14.createD14WindowNode({ reader, reference });
  const registry = new NodeRegistry();
  const adapter = { ...node.manifest, nodeId: "M3-INPUT", version: "1.0.0", dependencies: [] };
  registry.register(
    defineDeterministicNode({
      manifest: adapter,
      inputSchema: z.object({
        rawBasic: basicAnalysisHandoffV9Schema,
        rawRules: pinnedRulesReferenceSchema,
      }),
      outputSchema: z.object({
        basic: basicAnalysisHandoffV9Schema,
        ruleReference: pinnedRulesReferenceSchema,
      }),
      reads: { rawBasic: "BasicAnalysisHandoff@9", rawRules: "PinnedRulesReference@1" },
      writes: { basic: "BasicAnalysisHandoff@9", ruleReference: "PinnedRulesReference@1" },
      execute: (raw) => ({ basic: raw.rawBasic, ruleReference: raw.rawRules }),
    }),
  );
  registry.register(
    defineDeterministicNode({
      manifest: { ...adapter, nodeId: "A-32", dependencies: ["M3-INPUT"] },
      inputSchema: z.object({ rawLedger: finalLedgerV2Schema }),
      outputSchema: z.object({ finalLedger: finalLedgerV2Schema }),
      reads: { rawLedger: "FinalLedgerV2@1" },
      writes: { finalLedger: "FinalLedgerV2@1" },
      execute: (raw) => ({ finalLedger: raw.rawLedger }),
    }),
  );
  registry.register(node);
  const definition: WorkflowDefinition = {
    workflowId: "d14-window-contract-fixture",
    version: "1.0.0",
    inputChannels: {
      rawBasic: "BasicAnalysisHandoff@9",
      rawLedger: "FinalLedgerV2@1",
      rawRules: "PinnedRulesReference@1",
    },
    nodes: [
      { nodeId: "M3-INPUT", version: "1.0.0" },
      { nodeId: "A-32", version: "1.0.0" },
      { nodeId: "D-14", version: "2.0.0" },
    ],
    edges: [
      { from: "M3-INPUT", to: "A-32" },
      { from: "A-32", to: "D-14" },
    ],
    parallelGroups: [],
    entryNodeId: "M3-INPUT",
    terminalNodeId: "D-14",
    budgets: { maxNodeExecutions: 3, maxParallelism: 1, maxDurationMs: 60000 },
  };
  return compileWorkflow(definition, registry);
}
const services = () => ({
  clock: new FrozenClock("2026-12-05T00:00:00Z"),
  checkpoints: new InMemoryCheckpointStore(),
  runs: new InMemoryRunStore(),
});
describe("D-14 breaking contract execution", () => {
  it("executes the new deterministic node through configured upstream channels and preserves unknown results", async () => {
    expect(d14).toHaveProperty("createD14WindowNode");
    const result = await executeWorkflow(workflow(), fixture(), services());
    const report = result.values.jointWindows as z.infer<
      typeof import("../feasibility/joint-window-contracts").jointWindowEvaluationSchema
    >;
    expect(report.schemaVersion).toBe("JointFeasibilityReport@2");
    expect(report.nodeVersion).toBe("2.0.0");
    expect(report.routes.length).toBeGreaterThan(0);
    expect(report.routes.every((route) => route.executionProbability === null)).toBe(true);
    expect(d14.createD14WindowNode({ reader, reference }).manifest.kind).toBe("deterministic");
    expect(result.nodeResults["D-14"].contentDependencies?.contentHashes).toHaveProperty(
      "D14WindowPolicy@2",
    );
    expect(result.values).not.toHaveProperty("jointFeasibility");
  });
  it("rejects stale A-32 body hashes, source identity changes and rule selection mismatch", async () => {
    const stale = fixture();
    stale.rawLedger.finalPlan.paths[0].manaThreshold = 0;
    await expect(executeWorkflow(workflow(), stale, services())).rejects.toThrow(/ledger|hash/i);
    const wrongRules = fixture();
    wrongRules.rawRules.sourceSha256 = hash("changed");
    await expect(executeWorkflow(workflow(), wrongRules, services())).rejects.toThrow(
      /rule|selection/i,
    );
    const wrongPopulation = fixture();
    wrongPopulation.rawBasic.snapshot.mainboard[0].quantity++;
    await expect(executeWorkflow(workflow(), wrongPopulation, services())).rejects.toThrow(
      /population|snapshot|quantity/i,
    );
  });
});
