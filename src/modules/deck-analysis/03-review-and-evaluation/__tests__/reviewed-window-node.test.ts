import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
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
import {
  createPinnedRulesReference,
  createWorkspaceArtifactReader,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
import {
  createReviewedD14Node,
  hashReviewedWindowInput,
  reviewedJointFeasibilitySchema,
} from "../feasibility/reviewed-window-node";
import { alignModule3Inputs } from "../workflow-v2";
import { createDefaultModule3PolicyBundle } from "../policies";
import { createReviewedContextFixture } from "./review-context-fixtures";

const reader = createWorkspaceArtifactReader(process.cwd());
const reference = createPinnedRulesReference({
  reader,
  manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
}).reference;
function input() {
  const source = createReviewedContextFixture();
  return {
    alignedInput: alignModule3Inputs({
      basic: source.basic,
      advanced: source.advanced,
      policies: createDefaultModule3PolicyBundle(true),
      reviewPackage: null,
      playerIntent: null,
    }),
    reviewResult: source.reviewResult,
    finalLedger: source.finalLedger,
    ruleReference: structuredClone(reference),
  };
}
function workflow() {
  const node = createReviewedD14Node({ reader, reference }),
    registry = new NodeRegistry();
  const upstream = ["M3-INPUT", "A-31", "A-32"];
  for (const [index, nodeId] of upstream.entries())
    registry.register(
      defineDeterministicNode({
        manifest: {
          ...node.manifest,
          nodeId,
          version: "1.0.0",
          dependencies: index ? [upstream[index - 1]] : [],
        },
        inputSchema: z.object({}),
        outputSchema: z.object({}),
        reads: {},
        writes: {},
        execute: () => ({}),
      }),
    );
  registry.register(node);
  const definition: WorkflowDefinition = {
    workflowId: "reviewed-readiness-contract-fixture",
    version: "1.0.0",
    inputChannels: {
      alignedInput: "Module3AlignedInput@2",
      reviewResult: "OnlineReviewResultV2@1",
      finalLedger: "FinalLedgerV2@1",
      ruleReference: "PinnedRulesReference@1",
    },
    nodes: [
      ...upstream.map((nodeId) => ({ nodeId, version: "1.0.0" })),
      { nodeId: "D-14", version: "2.2.0" },
    ],
    edges: [
      { from: "M3-INPUT", to: "A-31" },
      { from: "A-31", to: "A-32" },
      { from: "A-32", to: "D-14" },
    ],
    parallelGroups: [],
    entryNodeId: "M3-INPUT",
    terminalNodeId: "D-14",
    budgets: { maxNodeExecutions: 4, maxParallelism: 1, maxDurationMs: 60000 },
  };
  return compileWorkflow(definition, registry);
}
const services = () => ({
  clock: new FrozenClock("2026-12-05T00:00:00Z"),
  checkpoints: new InMemoryCheckpointStore(),
  runs: new InMemoryRunStore(),
});
describe("D-14 reviewed parent input", () => {
  it("executes the explicit node with the current audited context and separate calculation identity", async () => {
    const request = input(),
      result = await executeWorkflow(workflow(), request, services());
    expect(result.values.reviewedJointWindows).toMatchObject({
      schemaVersion: "ReviewedJointFeasibilityReport@1",
      nodeVersion: "2.2.0",
      reviewedContext: {
        auditHash: request.reviewResult.auditHash,
        ledgerContentHash: hash(request.finalLedger),
      },
      readinessCalculation: { schemaVersion: "JointFeasibilityReport@3", nodeVersion: "2.1.0" },
    });
    expect(result.nodeResults["D-14"].contentDependencies?.contentHashes).toHaveProperty(
      "ReviewedContextVerifier@1",
    );
  });
  it("rejects a rehashed foreign ledger before calculating any window", async () => {
    const request = input();
    request.finalLedger.finalPlan.paths[0].description += " changed";
    const { ledgerHash: _old, ...body } = request.finalLedger;
    request.finalLedger.ledgerHash = hash(body);
    await expect(executeWorkflow(workflow(), request, services())).rejects.toThrow(
      /ledger|audit|context/i,
    );
  });
  it("rejects forged aligned headers even if their nested handoffs are individually valid", async () => {
    const request = input();
    request.alignedInput.advancedHandoffHash = hash("foreign-header");
    await expect(executeWorkflow(workflow(), request, services())).rejects.toThrow(
      /aligned|header|context/i,
    );
  });
  it("does not trust a self-consistent receipt without the original audited parents", async () => {
    const request = input(),
      result = await executeWorkflow(workflow(), request, services());
    const report = reviewedJointFeasibilitySchema.parse(result.values.reviewedJointWindows);
    report.reviewedContext.ledgerBodyHash = hash("foreign-ledger-body");
    const { reviewedContextHash: _old, ...body } = report.reviewedContext;
    report.reviewedContext.reviewedContextHash = hash(body);
    report.inputHash = hashReviewedWindowInput(
      report.reviewedContext.reviewedContextHash,
      report.readinessCalculation.inputHash,
    );
    expect(() => reviewedJointFeasibilitySchema.parse(report)).not.toThrow();
    expect(() =>
      createReviewedD14Node({ reader, reference }).validateOutput!(request, {
        reviewedJointWindows: report,
      }),
    ).toThrow(/current reviewed context/i);
  });
});
