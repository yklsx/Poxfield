import { describe, expect, it } from "vitest";
import { z } from "zod";
import * as d14 from "../feasibility/d14-window-node";
import fixture from "../__fixtures__/readiness-window-fixture.json";
import advancedFixture from "../__fixtures__/readiness-node-fixture.json";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  createPinnedRulesReference,
  createWorkspaceArtifactReader,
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
import { basicAnalysisHandoffV9Schema } from "../../01-basic-analysis/basic-v2";

const reader = createWorkspaceArtifactReader(process.cwd());
const reference = createPinnedRulesReference({
  reader,
  manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
}).reference;
// Isolated contract counterfactual. Rebinding this historical branch in memory
// does not represent a compatible semantic replay or a new end-to-end run.
function input() {
  const basic = rebuildRoleAwareFixture(fixture.basic),
    advanced = structuredClone(advancedFixture) as Record<string, unknown>;
  delete advanced.cardScores;
  delete advanced.cardScoreLinks;
  advanced.basicHandoffHash = hash(basic);
  const finalLedger = structuredClone(fixture.ledger);
  finalLedger.comboStatuses.forEach((status) => {
    status.finalVerdict = "rejected";
  });
  finalLedger.finalPlan.paths.forEach((path) => {
    path.verdict = "rejected";
  });
  const { ledgerHash: _old, ...body } = finalLedger;
  finalLedger.ledgerHash = hash(body);
  return { basic, advanced, finalLedger, ruleReference: structuredClone(reference) };
}
const sampling = {
  schemaVersion: "D14SamplingSelection@1",
  method: "declared-policy-sampling",
  seed: "configured-node-unit",
  sampleCount: 32,
  confidenceLevel: 0.95,
  intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
  manaSourcePolicy: "BoundManaSourcePolicy@2",
  budget: { perWindowMaximumTransitions: 100000, perWindowMaximumCompilerOperations: 1000000 },
};
function workflow(
  sampled = false,
  selectedNode?:
    | ReturnType<typeof d14.createD14SupportReadinessNode>
    | ReturnType<typeof d14.createD14SampledReadinessNode>,
) {
  const node =
    selectedNode ??
    (sampled
      ? d14.createD14SampledReadinessNode({ reader, reference, sampling })
      : d14.createD14ReadinessNode({ reader, reference }));
  const registry = new NodeRegistry();
  for (const nodeId of ["M3-INPUT", "A-32"])
    registry.register(
      defineDeterministicNode({
        manifest: {
          ...node.manifest,
          nodeId,
          version: "1.0.0",
          dependencies: nodeId === "A-32" ? ["M3-INPUT"] : [],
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
    workflowId: "d14-readiness-contract-counterfactual",
    version: "1.0.0",
    inputChannels: {
      basic: "BasicAnalysisHandoff@9",
      advanced: "AdvancedAnalysisHandoff@4",
      finalLedger: "FinalLedgerV2@1",
      ruleReference: "PinnedRulesReference@1",
    },
    nodes: [
      { nodeId: "M3-INPUT", version: "1.0.0" },
      { nodeId: "A-32", version: "1.0.0" },
      { nodeId: "D-14", version: node.manifest.version },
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
describe("D-14 source-readiness node contract", () => {
  it("keeps a stale role projection invalid and rebuilds only the explicit isolated fixture", () => {
    const originalHash = hash(fixture);
    expect(basicAnalysisHandoffV9Schema.safeParse(fixture.basic).success).toBe(false);
    expect(
      basicAnalysisHandoffV9Schema.safeParse(rebuildRoleAwareFixture(fixture.basic)).success,
    ).toBe(true);
    expect(hash(fixture)).toBe(originalHash);
  });
  it("binds the complete advanced input and preserves rejected routes through configured execution", async () => {
    expect(d14).toHaveProperty("createD14ReadinessNode");
    const request = input(),
      result = await executeWorkflow(workflow(), request, services());
    const report = result.values.jointWindows as z.infer<
      typeof import("../feasibility/d14-readiness-contracts").jointReadinessEvaluationSchema
    >;
    expect(report.nodeVersion).toBe("2.1.0");
    expect(report.modeledEventIds).toEqual([]);
    expect(report.readinessPrograms.length).toBeGreaterThan(0);
    expect(report.readinessPrograms.every((program) => program.rulesVerdict === "rejected")).toBe(
      true,
    );
    expect(result.nodeResults["D-14"].contentDependencies?.contentHashes).toHaveProperty(
      "D14ReadinessPolicy@1",
    );
  });
  it("rejects stale advanced parent identity and an unchanged historical basic binding", async () => {
    const stale = input();
    stale.advanced.basicHandoffHash = hash("stale");
    await expect(executeWorkflow(workflow(), stale, services())).rejects.toThrow(
      /advanced|handoff|identity/i,
    );
    const historical = input();
    historical.advanced = structuredClone(advancedFixture);
    await expect(executeWorkflow(workflow(), historical, services())).rejects.toThrow(
      /advanced|handoff|identity/i,
    );
  });
  it("checks retained source programs again when validating a replayed output", async () => {
    const request = input(),
      result = await executeWorkflow(workflow(), request, services());
    const output = { jointWindows: structuredClone(result.values.jointWindows) } as {
      jointWindows: z.infer<
        typeof import("../feasibility/d14-readiness-contracts").jointReadinessEvaluationSchema
      >;
    };
    output.jointWindows.readinessPrograms[0].startupPayment.expression = "{99}";
    expect(() =>
      d14.createD14ReadinessNode({ reader, reference }).validateOutput!(request, output),
    ).toThrow(/source|program|binding/i);
  });
  it("binds the output fingerprint to the complete selected input and policy body", async () => {
    const request = input(),
      result = await executeWorkflow(workflow(), request, services());
    const output = { jointWindows: structuredClone(result.values.jointWindows) } as {
      jointWindows: z.infer<
        typeof import("../feasibility/d14-readiness-contracts").jointReadinessEvaluationSchema
      >;
    };
    output.jointWindows.inputHash = hash("stale-policy-or-input");
    expect(() =>
      d14.createD14ReadinessNode({ reader, reference }).validateOutput!(request, output),
    ).toThrow(/input|policy|provenance/i);
  });
  it("rejects a consistent but shorter window set than the configured node requires", async () => {
    const request = input(),
      result = await executeWorkflow(workflow(), request, services());
    const output = { jointWindows: structuredClone(result.values.jointWindows) } as {
      jointWindows: z.infer<
        typeof import("../feasibility/d14-readiness-contracts").jointReadinessEvaluationSchema
      >;
    };
    output.jointWindows.sharedTimeline = output.jointWindows.sharedTimeline.slice(0, 1);
    output.jointWindows.routes.forEach((route) => {
      route.windows = route.windows.slice(0, 1);
    });
    expect(() =>
      d14.createD14ReadinessNode({ reader, reference }).validateOutput!(request, output),
    ).toThrow(/window|policy|provenance/i);
  });
});

it("offers a separate explicitly selected sampling node without replacing the exact node", () => {
  expect(d14).toHaveProperty("createD14SampledReadinessNode");
});

it("registers the permission report under its own node and cache policy identity", () => {
  const node = d14.createD14SampledReadinessNode({
    reader,
    reference,
    sampling: {
      ...sampling,
      schemaVersion: "D14SamplingSelection@2",
      manaSourcePolicy: "BoundManaSourcePolicy@3",
      permissionModel: "source-bound-shared-turn@1",
    },
  });
  expect(node.manifest.version).toBe("2.5.0");
  expect(node.manifest.outputSchema).toBe("JointFeasibilityReport@5");
  expect(node.writes.sampledReadiness).toBe("JointFeasibilityReport@5");
});

it("executes the sampling contract through a declared workflow and retains all rejected decisions", async () => {
  const request = input(),
    result = await executeWorkflow(workflow(true), request, services());
  const report = result.values.sampledReadiness as import("zod").infer<
    typeof import("../feasibility/d14-sampled-contracts").sampledReadinessSchema
  >;
  expect(report.nodeVersion).toBe("2.3.0");
  expect(report.eventFamilies).toEqual([]);
  expect(report.windows.map((row) => row.turn)).toEqual([5, 7, 10]);
  expect(report.windows.every((row) => row.estimate === null && row.compilerOperations === 0)).toBe(
    true,
  );
  expect(result.nodeResults["D-14"].contentDependencies?.contentHashes).toHaveProperty(
    "SamplingSelection",
  );
  const output = { sampledReadiness: structuredClone(report) };
  output.sampledReadiness.inputHash = hash("foreign");
  expect(() =>
    d14.createD14SampledReadinessNode({ reader, reference, sampling }).validateOutput!(
      request,
      output,
    ),
  ).toThrow(/binding/i);
});
it("rejects stale advanced parents before any sampled evaluation", async () => {
  const request = input();
  request.advanced.basicHandoffHash = hash("old");
  await expect(executeWorkflow(workflow(true), request, services())).rejects.toThrow(
    /parent|identity/i,
  );
});

it("carries nonempty accepted source families through configured sampling execution", async () => {
  // Explicit isolated deterministic contract input, not a new independent audit.
  const request = input();
  request.finalLedger.comboStatuses = structuredClone(fixture.ledger.comboStatuses);
  const { ledgerHash: _old, ...body } = request.finalLedger;
  request.finalLedger.ledgerHash = hash(body);
  const result = await executeWorkflow(workflow(true), request, services());
  const report = result.values.sampledReadiness as import("zod").infer<
    typeof import("../feasibility/d14-sampled-contracts").sampledReadinessSchema
  >;
  expect(report.eventFamilies.length).toBeGreaterThan(0);
  expect(
    report.windows.every((row) => row.estimate?.completedSamples === sampling.sampleCount),
  ).toBe(true);
  expect(report.routes.some((row) => row.status === "estimated")).toBe(true);
  expect(report.coverageScope).toBe("declared-supported-actions");
  const altered = { sampledReadiness: structuredClone(report) };
  altered.sampledReadiness.windows[0].programHashes = [hash("forged-source-program")];
  expect(() =>
    d14.createD14SampledReadinessNode({ reader, reference, sampling }).validateOutput!(
      request,
      altered,
    ),
  ).toThrow(/source|binding/i);
}, 30000);

it("has an independently declared source-bound support node instead of relabeling the starting-frame estimate", () => {
  expect(d14).toHaveProperty("createD14SupportReadinessNode");
  expect(() =>
    d14.createD14SupportReadinessNode({ reader, reference, sampling, supportScenarios: [] }),
  ).toThrow(/support|permission|selection|scenario/i);
});

import { createReviewedContextFixture } from "./review-context-fixtures";
import { buildValidReviewPackage, TEST_ORACLES } from "./test-fixtures";
import { validateOnlineReviewV2 } from "../audit/review-audit";
import { buildFinalLedgerV2 } from "../audit/final-ledger-v2";
function supportNodeInput() {
  const fixture = createReviewedContextFixture({ withSupportRole: "Dispel" });
  Object.assign(fixture.advanced.initialPlan.paths[0], {
    commanderDependence: "independent",
    requiredZones: ["hand"],
    manaThreshold: 0,
    keySlotOracleIds: [TEST_ORACLES.forest],
  });
  const review = validateOnlineReviewV2(
    fixture.basic,
    fixture.advanced,
    buildValidReviewPackage(fixture.basic, fixture.advanced),
  );
  const source = fixture.basic.cardFacts.find((card) => card.name === "Dispel")!,
    threat = fixture.basic.cardFacts.find((card) => card.name === "Counterspell");
  // Use a concrete supplied deck spell as the declared hypothetical threat.
  const declaredThreat =
    threat ??
    fixture.basic.cardFacts.find((card) =>
      card.faces.some((face) => face.cardTypes.includes("Instant")),
    )!;
  const capability = fixture.basic.intrinsicCapabilities.cards.find(
    (card) => card.oracleId === source.oracleId,
  )!;
  const declaration = {
    eventId: "component:plan:" + fixture.advanced.initialPlan.paths[0].claimId,
    sourcePhysicalId: "deck-copy:" + source.oracleId + ":0",
    definitionId: capability.abilities[0].definitionId,
    scenario: { kind: "counter", threatOracleId: declaredThreat.oracleId },
  };
  return {
    request: {
      basic: fixture.basic,
      advanced: fixture.advanced,
      finalLedger: buildFinalLedgerV2(fixture.advanced, review),
      ruleReference: reference,
    },
    declaration,
  };
}
const supportSampling = {
  ...sampling,
  schemaVersion: "D14SamplingSelection@2",
  manaSourcePolicy: "BoundManaSourcePolicy@3",
  permissionModel: "source-bound-shared-turn@1",
  sampleCount: 8,
};
it("runs accepted conditional support through the configured node and rejects stale parents or altered declarations", async () => {
  const { request, declaration } = supportNodeInput(),
    before = hash(request);
  const node = d14.createD14SupportReadinessNode({
    reader,
    reference,
    sampling: supportSampling,
    supportScenarios: [declaration],
    turns: [1],
  });
  const result = await executeWorkflow(workflow(false, node), request, services());
  const report = result.values.supportReadiness as import("zod").infer<
    typeof import("../feasibility/d14-sampled-contracts").conditionalSupportReadinessSchema
  >;
  expect(report.schemaVersion).toBe("ConditionalSupportReadiness@1");
  expect(result.nodeResults["D-14"].contentDependencies?.contentHashes).toHaveProperty(
    "SharedSupportTransitionPolicy@1",
  );
  expect(report.eventBindings[0].eventId).toBe(declaration.eventId);
  expect(report.windows[0].estimate.completedSamples).toBe(8);
  expect(report.windows[0].sourceModelHash).toMatch(/^[a-f0-9]{64}$/);
  expect(hash(request)).toBe(before);
  const swappedSeed = structuredClone(report);
  swappedSeed.windows[0].estimate.seedIdentity = hash("foreign-support-seed");
  expect(() => node.validateOutput!(request, { supportReadiness: swappedSeed })).toThrow(
    /seed|estimate|source/i,
  );
  const forged = structuredClone(report);
  forged.selection.supportScenarios[0].definitionId = "intrinsic:forged";
  expect(() => node.validateOutput!(request, { supportReadiness: forged })).toThrow(
    /declaration|binding/i,
  );
  const stale = structuredClone(request);
  stale.advanced.basicHandoffHash = hash("stale");
  await expect(executeWorkflow(workflow(false, node), stale, services())).rejects.toThrow(
    /parent|identity|handoff/i,
  );
});
it("does not turn a rejected or foreign source event into a support estimate", async () => {
  const { request, declaration } = supportNodeInput();
  declaration.eventId = "component:plan:foreign";
  const node = d14.createD14SupportReadinessNode({
    reader,
    reference,
    sampling: supportSampling,
    supportScenarios: [declaration],
    turns: [1],
  });
  await expect(executeWorkflow(workflow(false, node), request, services())).rejects.toThrow(
    /accepted|event/i,
  );
});

it("keeps the tutor-aware estimator in an explicit independent node contract", async () => {
  const sampling = {
    ...supportSampling,
    schemaVersion: "D14SamplingSelection@3",
    tutorModel: "source-bound-single-search@1",
  };
  const node = d14.createD14SampledReadinessNode({ reader, reference, sampling });
  expect(node.manifest.version).toBe("2.9.0");
  expect(node.manifest.outputSchema).toBe("JointFeasibilityReport@6");
  const request = input(),
    result = await executeWorkflow(workflow(true, node), request, services());
  const report = result.values.sampledReadiness as import("zod").infer<
    typeof import("../feasibility/d14-sampled-contracts").sampledReadinessSchema
  >;
  expect(report.schemaVersion).toBe("JointFeasibilityReport@6");
  expect(report.eventFamilies).toEqual([]);
});

it("projects a real tutor binding and complete static target facts into a nonempty independent node run", async () => {
  const f = createReviewedContextFixture({ withTutorRole: "Demonic Tutor" }),
    source = f.basic.cardFacts.find((card) => card.name === "Demonic Tutor");
  expect(source).toBeDefined();
  expect(
    f.basic.staticSearchPools.some(
      (pool) => pool.oracleId === source!.oracleId && (pool.count ?? 0) > 1,
    ),
  ).toBe(true);
  Object.assign(f.advanced.initialPlan.paths[0], {
    commanderDependence: "independent",
    requiredZones: ["hand"],
    manaThreshold: 0,
    keySlotOracleIds: [TEST_ORACLES.forest],
  });
  const review = validateOnlineReviewV2(
    f.basic,
    f.advanced,
    buildValidReviewPackage(f.basic, f.advanced),
  );
  const request = {
    basic: f.basic,
    advanced: f.advanced,
    finalLedger: buildFinalLedgerV2(f.advanced, review),
    ruleReference: reference,
  };
  const sampling = {
    ...supportSampling,
    schemaVersion: "D14SamplingSelection@3",
    tutorModel: "source-bound-single-search@1",
  };
  const node = d14.createD14SampledReadinessNode({ reader, reference, sampling }),
    result = await executeWorkflow(workflow(true, node), request, services());
  const report = result.values.sampledReadiness as import("zod").infer<
    typeof import("../feasibility/d14-sampled-contracts").sampledReadinessSchema
  >;
  expect(report.schemaVersion).toBe("JointFeasibilityReport@6");
  expect(
    report.actionCatalog.some(
      (row) =>
        row.kind === "tutor" &&
        row.oracleId === source!.oracleId &&
        row.status === "supported" &&
        row.selectedForExecution,
    ),
  ).toBe(true);
  expect(report.eventFamilies.length).toBeGreaterThan(0);
  expect(
    report.windows.every((row) => row.estimate?.completedSamples === sampling.sampleCount),
  ).toBe(true);
  const forged = structuredClone(report);
  forged.inputHash = hash("foreign-tutor-readiness");
  expect(() => node.validateOutput!(request, { sampledReadiness: forged })).toThrow(
    /binding|input|source/i,
  );
}, 60000);
