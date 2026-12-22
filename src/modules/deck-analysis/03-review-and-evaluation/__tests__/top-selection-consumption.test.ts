import { describe, it, expect } from "vitest";
import fixture from "../__fixtures__/reusable-support-fixture.json";
import {
  d14SamplingSelectionSchema,
  d14SupportSelectionSchema,
} from "../feasibility/d14-sampled-contracts";
import {
  createD14SampledReadinessNode,
  createD14SupportReadinessNode,
} from "../feasibility/d14-window-node";
import { createD14ReusableReadinessNode } from "../feasibility/d14-reusable-node";
import { createD14ReusableSupportNode } from "../feasibility/d14-reusable-support-node";
import { createReusableReviewRegistry } from "../reusable-workflow-v1";
import { createWorkspaceArtifactReader } from "@/modules/data-foundation/semantics/compact-rules-reference";
const sampling = {
    ...fixture.selection.sampling,
    schemaVersion: "D14SamplingSelection@18",
    topSelectionPolicy: "BoundTopSelectionPolicy@1",
  },
  selection = { ...fixture.selection, schemaVersion: "D14SupportSelection@19", sampling },
  reader = createWorkspaceArtifactReader(process.cwd());
describe("explicit top selection readiness contracts and nodes", () => {
  it("versions reusable producers and blocks consumption by the earlier complete workflow", () => {
    const execution = {
      policyVersion: "SharedPolicyKernelExecution@1",
      maximumObservedNodes: 10000,
    };
    expect(
      createD14ReusableReadinessNode({
        reader,
        reference: fixture.reference as never,
        sampling,
        execution,
      }).manifest.version,
    ).toBe("2.73.0");
    expect(
      createD14ReusableSupportNode({
        reader,
        reference: fixture.reference as never,
        selection,
        execution,
      }).manifest.version,
    ).toBe("2.74.0");
    expect(() =>
      createReusableReviewRegistry({ sampledWindows: { selection: sampling } } as never),
    ).toThrow(/separately versioned/);
  });
  it("requires the new method identity and rejects new fields on old selections", () => {
    expect(d14SamplingSelectionSchema.safeParse(sampling).success).toBe(true);
    expect(d14SupportSelectionSchema.safeParse(selection).success).toBe(true);
    expect(
      d14SamplingSelectionSchema.safeParse({
        ...sampling,
        schemaVersion: "D14SamplingSelection@17",
      }).success,
    ).toBe(false);
    expect(
      d14SamplingSelectionSchema.safeParse({ ...sampling, topSelectionPolicy: undefined }).success,
    ).toBe(false);
  });
  it("declares and validates the independent primary calculation", async () => {
    const node = createD14SampledReadinessNode({
      reader,
      reference: fixture.reference as never,
      sampling,
    });
    expect(node.manifest.version).toBe("2.70.0");
    expect(node.writes.sampledReadiness).toBe("JointFeasibilityReport@21");
    const result = await node.execute(fixture.input, {} as never);
    expect(() => node.validateOutput!(fixture.input, result)).not.toThrow();
  }, 120000);
  it("declares and validates the independent shared-resource calculation", async () => {
    const node = createD14SupportReadinessNode({
      reader,
      reference: fixture.reference as never,
      sampling,
      supportScenarios: selection.supportScenarios,
      turns: selection.turns,
      recoveryModel: "physical-bound-restoration@1",
      sharedSupportModel: "physical-cost-objects@1",
      componentSupportModel: "source-bound-components-with-physical-support@1",
    });
    expect(node.manifest.version).toBe("2.71.0");
    expect(node.writes.supportReadiness).toBe("ConditionalSupportReadiness@19");
    const result = await node.execute(fixture.input, {} as never);
    expect(() => node.validateOutput!(fixture.input, result)).not.toThrow();
  }, 120000);
});
