import { describe, it, expect } from "vitest";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { evaluateSeededPolicy, type LazyPolicyModel } from "../kernel/seeded-policy-evaluation";
import * as shared from "../kernel/shared-policy-kernel";
import { assertPlayerSafeProjection } from "../handoff";
const request = {
  schemaVersion: "SeededPolicyEvaluationInput@2",
  modelHash: hash("synthetic-graph"),
  policyHash: hash("synthetic-policy"),
  seed: "independent-trials",
  sampleCount: 64,
  confidenceLevel: 0.95,
  intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
  routeIds: ["ready"],
  objectiveRouteIds: ["ready"],
  budget: { maximumTransitions: 1000 },
};
function model(): LazyPolicyModel {
  return {
    modelHash: request.modelHash,
    policyHash: request.policyHash,
    root: "root",
    getNode: (id) =>
      id === "root"
        ? {
            id,
            kind: "chance",
            outcomes: [
              { target: "yes", weight: 1 },
              { target: "no", weight: 1 },
            ],
          }
        : { id, kind: "terminal", achievedRouteIds: id === "yes" ? ["ready"] : [] },
    selectAction: () => {
      throw Error("No decision");
    },
  };
}
describe("window-local reusable policy kernels", () => {
  it("keeps execution metadata out of nested and serialized player projections", () => {
    for (const key of [
      "maximumObservedNodes",
      "observedNodes",
      "executionHash",
      "evaluationInputHash",
    ])
      for (const value of [
        { nested: { [key]: "internal" } },
        { text: JSON.stringify({ [key]: "internal" }) },
        { text: "SharedPolicyKernelExecution@1" },
      ])
        expect(() => assertPlayerSafeProjection(value)).toThrow();
  });
  it("preserves independent counter draws and complete estimates while creating one kernel", () => {
    let creations = 0;
    const expected = evaluateSeededPolicy(request, model),
      result = shared.evaluateReusableSeededPolicy(
        request,
        () => {
          creations++;
          return model();
        },
        { maximumObservedNodes: 3 },
      );
    expect(creations).toBe(1);
    expect(result.estimate).toEqual(expected);
    expect(result.execution.observedNodes).toBe(3);
    expect(result.estimate.objective.successes).toBeGreaterThan(0);
    expect(result.estimate.objective.successes).toBeLessThan(64);
  });
  it("enforces a cumulative cache budget across trials with no partial estimate", () => {
    expect(() =>
      shared.evaluateReusableSeededPolicy(request, model, { maximumObservedNodes: 2 }),
    ).toThrow(/cache.*budget/i);
  });
  it("does not share caches or source identity between evaluations", () => {
    const a = shared.evaluateReusableSeededPolicy(request, model, { maximumObservedNodes: 3 }),
      other = { ...request, modelHash: hash("other-graph") };
    expect(() =>
      shared.evaluateReusableSeededPolicy(other, model, { maximumObservedNodes: 3 }),
    ).toThrow(/identity/i);
    expect(
      shared.evaluateReusableSeededPolicy(request, model, { maximumObservedNodes: 3 }),
    ).toEqual(a);
  });
  it("rejects a model whose node changes across trials", () => {
    let calls = 0;
    const changed = () => ({
      ...model(),
      getNode: (id: string) =>
        id === "root"
          ? {
              id,
              kind: "chance" as const,
              outcomes: [
                { target: "yes", weight: ++calls },
                { target: "no", weight: 1 },
              ],
            }
          : model().getNode(id),
    });
    expect(() =>
      shared.evaluateReusableSeededPolicy(request, changed, { maximumObservedNodes: 3 }),
    ).toThrow(/state changed/i);
  });
});
