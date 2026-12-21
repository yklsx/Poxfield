import { describe, expect, it } from "vitest";
import * as families from "./finite-event-families";
import { solveSourceBoundDecision } from "./finite-decision";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
function graph() {
  return { schemaVersion: "FiniteObservedDecision@2", origin: "source-bound-compiler", semantics: "observed-state-chance-dag",
    compilerVersion: "SyntheticSourceCompiler@1", compilerInputHash: hash("input"), programHashes: [hash("program")],
    root: "r", routeIds: ["a", "b"], objectiveRouteIds: ["a", "b"], nodes: [
      { id: "r", kind: "chance", outcomes: [{ target: "yes", weight: 1 }, { target: "no", weight: 1 }] },
      { id: "yes", kind: "terminal", achievedRouteIds: ["a", "b"] }, { id: "no", kind: "terminal", achievedRouteIds: [] },
    ], budget: { maximumStates: 10, maximumEdges: 10, maximumArithmeticOperations: 1000, maximumIntegerBits: 128 } };
}
const group = (eventId = "family", memberEventIds = ["a", "b"]) => ({ eventId, memberEventIds, requirementHashes: [hash(eventId)] });
describe("exact event-family projection", () => {
  it("preserves correlation when several members succeed in the same world", () => {
    expect(families).toHaveProperty("compileObservedEventFamilies");
    const expanded = families.compileObservedEventFamilies(graph(), [group()]);
    const result = solveSourceBoundDecision(expanded);
    expect(result.objectiveProbability.value).toBe(0.5);
    expect(result.routeProbabilities.find(row => row.routeId === "family")!.probability.value).toBe(0.5);
    expect(result.routeProbabilities.filter(row => row.routeId !== "family").map(row => row.probability.value)).toEqual([0.5, 0.5]);
  });
  it("keeps one policy for all family and member marginals", () => {
    const input = { ...graph(), nodes: [
      { id: "r", kind: "decision", actions: [{ actionId: "keep-a", target: "a-only" }, { actionId: "keep-b", target: "b-only" }] },
      { id: "a-only", kind: "terminal", achievedRouteIds: ["a"] }, { id: "b-only", kind: "terminal", achievedRouteIds: ["b"] },
    ] };
    const result = solveSourceBoundDecision(families.compileObservedEventFamilies(input, [group("fa", ["a"]), group("fb", ["b"])]));
    expect(result.objectiveProbability.value).toBe(1);
    expect(result.routeProbabilities.filter(row => ["fa", "fb"].includes(row.routeId)).reduce((sum, row) => sum + row.probability.value, 0)).toBe(1);
    expect(result.policy).toHaveLength(1);
  });
  it("rejects changed objectives, missing members, collisions and duplicated identities", () => {
    expect(() => families.compileObservedEventFamilies(graph(), [group("family", ["a"])] )).toThrow(/objective|cover/i);
    expect(() => families.compileObservedEventFamilies(graph(), [group("family", ["a", "forged"])] )).toThrow(/member|event/i);
    expect(() => families.compileObservedEventFamilies(graph(), [group("a")] )).toThrow(/identity|collision/i);
    expect(() => families.compileObservedEventFamilies(graph(), [group(), group()] )).toThrow(/duplicat|identity/i);
  });
  it("binds canonical membership and requirement hashes without mutating the source graph", () => {
    const input = graph(), before = structuredClone(input);
    const a = families.compileObservedEventFamilies(input, [group("fa", ["a"]), group("fb", ["b"])]);
    const b = families.compileObservedEventFamilies(input, [group("fb", ["b"]), group("fa", ["a"])]);
    expect(a).toEqual(b); expect(input).toEqual(before);
    expect(a.compilerInputHash).not.toBe(input.compilerInputHash);
    expect(a.programHashes).toContain(hash("fa"));
    expect(a.compilerVersion).toBe("ObservedEventFamilyCompiler@1");
  });
});
