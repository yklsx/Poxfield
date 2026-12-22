import { describe, it, expect, beforeAll } from "vitest";
import {
  createD14ReusableSupportNode,
  d14ReusableSupportSchema,
} from "../feasibility/d14-reusable-support-node";
import { conditionalSupportReadinessSchema } from "../feasibility/d14-sampled-contracts";
import {
  pinnedRulesReferenceSchema,
  createWorkspaceArtifactReader,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
import fixture from "../__fixtures__/reusable-support-fixture.json";
describe("explicit reusable shared support producer", () => {
  const node = createD14ReusableSupportNode({
    reference: pinnedRulesReferenceSchema.parse(fixture.reference),
    reader: createWorkspaceArtifactReader(process.cwd()),
    selection: fixture.selection,
    execution: { policyVersion: "SharedPolicyKernelExecution@1", maximumObservedNodes: 10000 },
  });
  let output: Record<string, unknown>;
  beforeAll(async () => {
    output = await node.execute(fixture.input, {} as never);
  }, 60000);
  it("preserves joint physical support estimates in a distinct execution contract", () => {
    const report = d14ReusableSupportSchema.parse(output.reusableSupport);
    expect(node.manifest.version).toBe("2.68.0");
    expect(report.readiness.windows.map((w) => w.estimate)).toEqual(
      fixture.expected.windows.map((w) => w.estimate),
    );
    expect(conditionalSupportReadinessSchema.safeParse(report).success).toBe(false);
  });
  it("validates all window receipts against a source recomputation", () => {
    expect(() => node.validateOutput!(fixture.input, output)).not.toThrow();
  }, 60000);
  it("rejects omitted support windows and a rebound execution budget", () => {
    const omitted = structuredClone(output);
    (omitted.reusableSupport as { windowExecutions: unknown[] }).windowExecutions.pop();
    expect(() => node.validateOutput!(fixture.input, omitted)).toThrow();
    const budget = structuredClone(output);
    (
      budget.reusableSupport as { execution: { maximumObservedNodes: number } }
    ).execution.maximumObservedNodes = 1;
    expect(() => node.validateOutput!(fixture.input, budget)).toThrow();
  });
});
