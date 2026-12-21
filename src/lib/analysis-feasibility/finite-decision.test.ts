import { describe, expect, it } from "vitest";
import * as decision from "./finite-decision";
const terminal = (id: string, achievedRouteIds: string[]) => ({ id, kind: "terminal", achievedRouteIds });
const chance = (id: string, targets: string[]) => ({ id, kind: "chance", outcomes: targets.map((target) => ({ target, weight: 1 })) });
const choice = (id: string, actions: Array<[string, string]>) => ({ id, kind: "decision", actions: actions.map(([actionId, target]) => ({ actionId, target })) });
function model(nodes: unknown[], root = "root", routes = ["win"]) { return { schemaVersion: "FiniteObservedDecision@1", origin: "derived-mutation", semantics: "observed-state-chance-dag", root, routeIds: routes, objectiveRouteIds: [routes[0]], nodes, budget: { maximumStates: 100, maximumEdges: 100, maximumArithmeticOperations: 10000, maximumIntegerBits: 4096 } }; }
describe("exact decisions without seeing future chance outcomes", () => {
  it("accepts a separately versioned compiler-bound graph without relabeling research results", () => {
    expect(decision).toHaveProperty("solveSourceBoundDecision");
    const legacy = model([chance("root", ["yes", "no"]), terminal("yes", ["win"]), terminal("no", [])]);
    const bound = { ...legacy, schemaVersion: "FiniteObservedDecision@2", origin: "source-bound-compiler",
      compilerInputHash: "a".repeat(64), compilerVersion: "synthetic-compiler@1", programHashes: ["b".repeat(64)] };
    const actual = decision.solveSourceBoundDecision(bound);
    expect(actual.schemaVersion).toBe("SourceBoundDecisionResult@1");
    expect(actual.objectiveProbability).toEqual({ numerator: "1", denominator: "2", value: 0.5 });
    expect(actual.compilerInputHash).toBe(bound.compilerInputHash);
    expect(decision.solveFiniteDecision(legacy).origin).toBe("derived-mutation");
    expect(() => decision.solveSourceBoundDecision(legacy)).toThrow();
    expect(() => decision.solveFiniteDecision(bound)).toThrow();
    expect(() => decision.solveSourceBoundDecision({ ...bound, programHashes: ["forged"] })).toThrow();
  });
  it("chooses one action before the unknown draw instead of choosing separately in each future world", () => {
    const input = model([choice("root", [["choose-a", "draw-a"], ["choose-b", "draw-b"]]), chance("draw-a", ["yes", "no"]), chance("draw-b", ["no", "yes"]), terminal("yes", ["win"]), terminal("no", [])]);
    const result = decision.solveFiniteDecision(input);
    expect(result.objectiveProbability).toMatchObject({ numerator: "1", denominator: "2" });
    expect(result.policy).toContainEqual({ nodeId: "root", actionId: "choose-a" });
    // A clairvoyant choice after reading the future would incorrectly return one.
    expect(result.objectiveProbability.value).not.toBe(1);
  });
  it("allows the decision to depend on an outcome only after it is observed", () => {
    const result = decision.solveFiniteDecision(model([chance("root", ["observed-a", "observed-b"]), choice("observed-a", [["choose-a", "yes"], ["choose-b", "no"]]), choice("observed-b", [["choose-a", "no"], ["choose-b", "yes"]]), terminal("yes", ["win"]), terminal("no", [])]));
    expect(result.objectiveProbability).toMatchObject({ numerator: "1", denominator: "1" });
  });
  it("computes union and per-route events under the same selected policy", () => {
    const input = model([choice("root", [["a", "branch-a"], ["b", "branch-b"]]), chance("branch-a", ["a-only", "none"]), chance("branch-b", ["b-only", "both"]), terminal("a-only", ["a"]), terminal("b-only", ["b"]), terminal("both", ["a", "b"]), terminal("none", [])], "root", ["a", "b"]);
    input.objectiveRouteIds = ["a", "b"];
    const result = decision.solveFiniteDecision(input);
    expect(result.objectiveProbability.value).toBe(1);
    expect(result.routeProbabilities).toEqual([{ routeId: "a", probability: { numerator: "1", denominator: "2", value: 0.5 } }, { routeId: "b", probability: { numerator: "1", denominator: "1", value: 1 } }]);
    expect(result.policy).toEqual([{ nodeId: "root", actionId: "b" }]);
  });
  it("preserves correlated access and resources as one event instead of multiplying marginals", () => {
    const result = decision.solveFiniteDecision(model([chance("root", ["both", "access", "access", "mana", "mana", "neither"]), terminal("both", ["access", "mana", "joint"]), terminal("access", ["access"]), terminal("mana", ["mana"]), terminal("neither", [])], "root", ["joint", "access", "mana"]));
    expect(result.objectiveProbability).toMatchObject({ numerator: "1", denominator: "6" });
    expect(result.routeProbabilities.find((item) => item.routeId === "access")?.probability.value).toBe(0.5);
    expect(result.routeProbabilities.find((item) => item.routeId === "mana")?.probability.value).toBe(0.5);
  });
  it("is independent of node and action enumeration order", () => {
    const input = model([choice("root", [["z", "no"], ["a", "yes"]]), terminal("yes", ["win"]), terminal("no", [])]);
    expect(decision.solveFiniteDecision({ ...input, nodes: [...input.nodes].reverse() })).toEqual(decision.solveFiniteDecision(input));
  });
  it("retains exact large rational masses while keeping the display approximation finite", () => {
    const nodes = [terminal("yes", ["win"]), terminal("no", [])];
    const chain: unknown[] = [...nodes];
    for (let i = 0; i < 1100; i++) chain.push(chance(`draw-${i}`, ["yes", i === 1099 ? "no" : `draw-${i + 1}`]));
    const input = model(chain, "draw-0"); input.budget.maximumStates = 1500; input.budget.maximumEdges = 3000;
    input.budget.maximumArithmeticOperations = 100000;
    const result = decision.solveFiniteDecision(input), denominator = BigInt(2) ** BigInt(1100);
    expect(result.objectiveProbability).toEqual({ numerator: String(denominator - BigInt(1)), denominator: String(denominator), value: 1 });
  });
  it("keeps representable subnormal probabilities instead of rounding all small events to zero", () => {
    const chain: unknown[] = [terminal("yes", ["win"]), terminal("no", [])];
    for (let i = 0; i < 1050; i++) chain.push(chance(`draw-${i}`, ["no", i === 1049 ? "yes" : `draw-${i + 1}`]));
    const input = model(chain, "draw-0"); input.budget.maximumStates = 1500; input.budget.maximumEdges = 3000; input.budget.maximumArithmeticOperations = 100000;
    expect(decision.solveFiniteDecision(input).objectiveProbability).toEqual({ numerator: "1", denominator: String(BigInt(2) ** BigInt(1050)), value: 2 ** -1050 });
  });
  it.each(["cycle", "unreachable", "unknown", "empty", "duplicate"])("refuses a %s graph rather than solving a weaker graph", (kind) => {
    const input = model([choice("root", [["a", "yes"]]), terminal("yes", ["win"])]);
    if (kind === "cycle") input.nodes = [choice("root", [["a", "root"]])];
    if (kind === "unreachable") input.nodes.push(terminal("unused", []));
    if (kind === "unknown") input.nodes = [choice("root", [["a", "missing"]])];
    if (kind === "empty") input.nodes = [choice("root", [])];
    if (kind === "duplicate") input.nodes.push(terminal("yes", []));
    expect(() => decision.solveFiniteDecision(input)).toThrow();
  });
  it.each(["maximumStates", "maximumEdges", "maximumArithmeticOperations", "maximumIntegerBits"])("fails explicitly when %s is exceeded", (field) => {
    const input = model([chance("root", ["yes", "no", "no"]), terminal("yes", ["win"]), terminal("no", [])]);
    Object.assign(input.budget, { [field]: 1 });
    expect(() => decision.solveFiniteDecision(input)).toThrow(/budget/i);
  });
});
