import { describe, it, expect, beforeAll } from "vitest";
import {
  createD14ReusableReadinessNode,
  d14ReusableReadinessSchema,
} from "../feasibility/d14-reusable-node";
import { createD14SampledReadinessNode } from "../feasibility/d14-window-node";
import {
  pinnedRulesReferenceSchema,
  createWorkspaceArtifactReader,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
import fixture from "../__fixtures__/reusable-d14-fixture.json";
import { assertPlayerSafeProjection } from "../handoff";
const options = {
    reference: pinnedRulesReferenceSchema.parse(fixture.reference),
    reader: createWorkspaceArtifactReader(process.cwd()),
    sampling: fixture.selection,
  },
  execution = { policyVersion: "SharedPolicyKernelExecution@1", maximumObservedNodes: 10000 };
describe("explicit reusable D14 producer", () => {
  const node = createD14ReusableReadinessNode({ ...options, execution });
  let result: Record<string, unknown>;
  beforeAll(async () => {
    result = await node.execute(fixture.input, {} as never);
  }, 60000);
  it("has a distinct manifest and retains identical probability estimates", () => {
    const report = d14ReusableReadinessSchema.parse(result.reusableReadiness);
    expect(node.manifest.version).toBe("2.67.0");
    expect(node.writes).toEqual({ reusableReadiness: "D14ReusableReadinessReport@1" });
    expect(report.readiness.windows.map((w) => w.estimate)).toEqual(
      fixture.expected.windows.map((w) => w.estimate),
    );
    expect(report.windowExecutions.every((w) => w.receipt !== null)).toBe(true);
  });
  it("revalidates sources and complete execution receipts", () => {
    expect(() => node.validateOutput!(fixture.input, result)).not.toThrow();
  }, 60000);
  it("rejects forged execution metadata and omission of a window", () => {
    const forged = structuredClone(result);
    (forged.reusableReadiness as { bindingHash: string }).bindingHash = "0".repeat(64);
    expect(() => node.validateOutput!(fixture.input, forged)).toThrow();
    const omitted = structuredClone(result);
    (omitted.reusableReadiness as { windowExecutions: unknown[] }).windowExecutions.pop();
    expect(d14ReusableReadinessSchema.safeParse(omitted.reusableReadiness).success).toBe(false);
  });
  it("keeps old output contracts isolated and budget choice in cache identity", () => {
    expect(() => createD14SampledReadinessNode(options).outputSchema.parse(result)).toThrow();
    expect(
      createD14ReusableReadinessNode({
        ...options,
        execution: { ...execution, maximumObservedNodes: 1 },
      }).manifest.cacheDependencies,
    ).not.toEqual(node.manifest.cacheDependencies);
  });
  it("rejects parent mismatch before estimating and blocks execution metadata in player output", () => {
    expect(() =>
      node.execute(
        {
          ...fixture.input,
          advanced: { ...fixture.input.advanced, basicHandoffHash: "0".repeat(64) },
        },
        {} as never,
      ),
    ).toThrow(/parent identity/);
    for (const key of ["windowExecutions", "reusableReadiness", "D14ReusableReadinessReport"])
      for (const value of [
        { nested: { [key]: "internal" } },
        { text: JSON.stringify({ [key]: "internal" }) },
        { text: "D14ReusableReadinessReport@1" },
      ])
        expect(() => assertPlayerSafeProjection(value)).toThrow();
  });
});
