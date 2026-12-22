import { describe, expect, it } from "vitest";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  evaluateSeededPolicy,
  seededPolicyEstimateSchema,
  calculatePolicySamplingInterval,
  type LazyPolicyModel,
  type PolicyModelNode,
} from "../kernel/seeded-policy-evaluation";

const modelHash = hash("synthetic-conditional-model"),
  policyHash = hash("synthetic-declared-policy");
function input() {
  return {
    schemaVersion: "SeededPolicyEvaluationInput@1" as const,
    modelHash,
    policyHash,
    seed: "fixed-unit-seed",
    sampleCount: 512,
    confidenceLevel: 0.95,
    routeIds: ["a"],
    objectiveRouteIds: ["a"],
    budget: { maximumTransitions: 100000 },
  };
}
const terminal = (id: string, achievedRouteIds: string[]): PolicyModelNode => ({
  id,
  kind: "terminal",
  achievedRouteIds,
});
function factory(
  nodes: PolicyModelNode[],
  select = (_id: string, ids: readonly string[]) => ids[0],
): () => LazyPolicyModel {
  return () => ({
    modelHash,
    policyHash,
    root: "root",
    getNode: (id) => {
      const node = nodes.find((node) => node.id === id);
      if (!node) throw new Error("Missing node");
      return node;
    },
    selectAction: (id, actions) =>
      select(
        id,
        actions.map((action) => action.actionId),
      ),
  });
}
const coin = () =>
  factory([
    {
      id: "root",
      kind: "chance",
      outcomes: [
        { target: "yes", weight: 1 },
        { target: "no", weight: 1 },
      ],
    },
    terminal("yes", ["a"]),
    terminal("no", []),
  ]);

describe("reproducible evaluation of a declared observed-state policy", () => {
  it("estimates a known conditional probability with explicit sampling error and replay identity", () => {
    const options = input(),
      before = hash(options),
      result = evaluateSeededPolicy(options, coin());
    expect(result.schemaVersion).toBe("SeededPolicyEstimate@1");
    expect(result.objective.interval.low).toBeLessThanOrEqual(0.5);
    expect(result.objective.interval.high).toBeGreaterThanOrEqual(0.5);
    expect(result.completedSamples).toBe(options.sampleCount);
    expect(result.objective.estimate).toBe(result.objective.successes / options.sampleCount);
    expect(result).toEqual(evaluateSeededPolicy(options, coin()));
    expect(hash(options)).toBe(before);
  });
  it("chooses before unknown chance outcomes and does not report clairvoyant success", () => {
    const source = factory([
      {
        id: "root",
        kind: "decision",
        actions: [
          { actionId: "choose-a", target: "a" },
          { actionId: "choose-b", target: "b" },
        ],
      },
      {
        id: "a",
        kind: "chance",
        outcomes: [
          { target: "yes", weight: 1 },
          { target: "no", weight: 1 },
        ],
      },
      {
        id: "b",
        kind: "chance",
        outcomes: [
          { target: "no", weight: 1 },
          { target: "yes", weight: 1 },
        ],
      },
      terminal("yes", ["a"]),
      terminal("no", []),
    ]);
    expect(evaluateSeededPolicy(input(), source).objective.interval.high).toBeLessThan(1);
  });
  it("permits reacting only after an outcome was observed", () => {
    const source = factory(
      [
        {
          id: "root",
          kind: "chance",
          outcomes: [
            { target: "observed-a", weight: 1 },
            { target: "observed-b", weight: 1 },
          ],
        },
        {
          id: "observed-a",
          kind: "decision",
          actions: [
            { actionId: "a", target: "yes" },
            { actionId: "b", target: "no" },
          ],
        },
        {
          id: "observed-b",
          kind: "decision",
          actions: [
            { actionId: "a", target: "no" },
            { actionId: "b", target: "yes" },
          ],
        },
        terminal("yes", ["a"]),
        terminal("no", []),
      ],
      (id) => (id === "observed-a" ? "a" : "b"),
    );
    expect(evaluateSeededPolicy(input(), source).objective.successes).toBe(512);
  });
  it("retains correlated route events under one policy and one sampled world", () => {
    const source = factory([
      {
        id: "root",
        kind: "chance",
        outcomes: [
          { target: "both", weight: 1 },
          { target: "neither", weight: 1 },
        ],
      },
      terminal("both", ["a", "b"]),
      terminal("neither", []),
    ]);
    const result = evaluateSeededPolicy(
      { ...input(), routeIds: ["a", "b"], objectiveRouteIds: ["a", "b"] },
      source,
    );
    expect(result.routes[0].successes).toBe(result.routes[1].successes);
    expect(result.objective.successes).toBe(result.routes[0].successes);
  });
  it("keeps policy approximation separate from the sampling interval", () => {
    const source = factory([
      {
        id: "root",
        kind: "decision",
        actions: [
          { actionId: "declared", target: "weak" },
          { actionId: "other", target: "strong" },
        ],
      },
      {
        id: "weak",
        kind: "chance",
        outcomes: [
          { target: "yes", weight: 1 },
          { target: "no", weight: 3 },
        ],
      },
      {
        id: "strong",
        kind: "chance",
        outcomes: [
          { target: "yes", weight: 3 },
          { target: "no", weight: 1 },
        ],
      },
      terminal("yes", ["a"]),
      terminal("no", []),
    ]);
    const result = evaluateSeededPolicy(input(), source);
    expect(result.objective.interval.low).toBeLessThanOrEqual(0.25);
    expect(result.objective.interval.high).toBeLessThan(0.75);
    expect(result.optimizationGap).toBe("not-quantified");
    expect(result.scope).toBe("conditional-probability-under-declared-policy");
  });
  it("reports a smaller declared sampling error at a larger fixed sample count", () => {
    const small = evaluateSeededPolicy({ ...input(), sampleCount: 128 }, coin());
    const large = evaluateSeededPolicy({ ...input(), sampleCount: 512 }, coin());
    expect(large.maximumSamplingError * 2).toBeCloseTo(small.maximumSamplingError, 12);
  });
  it("selects a separately declared rare-event interval without changing sampled worlds", () => {
    const old = evaluateSeededPolicy(input(), coin());
    const next = evaluateSeededPolicy(
      {
        ...input(),
        schemaVersion: "SeededPolicyEvaluationInput@2",
        intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
      },
      coin(),
    );
    expect(next.objective.successes).toBe(old.objective.successes);
    expect(next.seedIdentity).toBe(old.seedIdentity);
    expect(next.intervalMethod).toBe("simultaneous-Chernoff-KL-Bernoulli@1");
    expect(next.inputHash).not.toBe(old.inputHash);
  });
  it("does not turn zero hits into a zero upper bound and uses the exact zero-hit KL endpoint", () => {
    const result = calculatePolicySamplingInterval({
      successes: 0,
      sampleCount: 1024,
      confidenceLevel: 0.95,
      intervalCount: 3,
      intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
    });
    const expected = -Math.expm1(-Math.log((2 * 3) / 0.05) / 1024);
    expect(result.low).toBe(0);
    expect(result.high).toBeGreaterThan(0);
    expect(result.high).toBeCloseTo(expected, 10);
  });
  it("checks finite binomial coverage across small exact worlds and interior counts", () => {
    for (const sampleCount of [1, 2, 4, 8, 16])
      for (let numerator = 0; numerator <= 20; numerator++) {
        const p = numerator / 20;
        let coverage = 0,
          coefficient = 1;
        for (let successes = 0; successes <= sampleCount; successes++) {
          if (successes) coefficient = (coefficient * (sampleCount - successes + 1)) / successes;
          const interval = calculatePolicySamplingInterval({
            successes,
            sampleCount,
            confidenceLevel: 0.95,
            intervalCount: 1,
            intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
          });
          if (p >= interval.low && p <= interval.high)
            coverage += coefficient * p ** successes * (1 - p) ** (sampleCount - successes);
        }
        expect(coverage).toBeGreaterThanOrEqual(0.95 - 1e-12);
      }
  });
  it("is invariant to the declaration order of equivalent chance outcomes", () => {
    const a = [
      { target: "yes", weight: 1 },
      { target: "no", weight: 3 },
    ];
    const first = factory([
      { id: "root", kind: "chance", outcomes: a },
      terminal("yes", ["a"]),
      terminal("no", []),
    ]);
    const second = factory([
      { id: "root", kind: "chance", outcomes: [...a].reverse() },
      terminal("yes", ["a"]),
      terminal("no", []),
    ]);
    expect(evaluateSeededPolicy(input(), first)).toEqual(evaluateSeededPolicy(input(), second));
  });
  it("rejects foreign model and policy identities", () => {
    for (const field of ["modelHash", "policyHash"])
      expect(() => evaluateSeededPolicy({ ...input(), [field]: hash("foreign") }, coin())).toThrow(
        /identity/i,
      );
  });
  it("fails on an invalid policy action instead of choosing a default", () => {
    const source = factory(
      [
        { id: "root", kind: "decision", actions: [{ actionId: "only", target: "yes" }] },
        terminal("yes", ["a"]),
      ],
      () => "foreign",
    );
    expect(() => evaluateSeededPolicy(input(), source)).toThrow(/policy action/i);
  });
  it("rejects a policy or transition model that changes across trials under the same identity", () => {
    let trial = 0;
    const nodes: PolicyModelNode[] = [
      {
        id: "root",
        kind: "decision",
        actions: [
          { actionId: "a", target: "yes" },
          { actionId: "b", target: "no" },
        ],
      },
      terminal("yes", ["a"]),
      terminal("no", []),
    ];
    expect(() =>
      evaluateSeededPolicy(input(), () => factory(nodes, () => (++trial % 2 ? "a" : "b"))()),
    ).toThrow(/policy.*changed|policy.*inconsisten/i);
    let modelTrial = 0;
    expect(() =>
      evaluateSeededPolicy(input(), () =>
        factory([terminal("root", ++modelTrial % 2 ? ["a"] : [])])(),
      ),
    ).toThrow(/model.*changed|model.*inconsisten/i);
    let roots = 0;
    expect(() =>
      evaluateSeededPolicy(input(), () => ({
        ...factory([terminal("a", ["a"]), terminal("b", [])])(),
        root: ++roots % 2 ? "a" : "b",
      })),
    ).toThrow(/root|model.*changed/i);
  });
  it("does not turn an incomplete trial budget into a partial probability", () => {
    expect(() =>
      evaluateSeededPolicy({ ...input(), budget: { maximumTransitions: 1 } }, coin()),
    ).toThrow(/budget/i);
  });
  it("rejects cycles, bad chance mass and unbound terminal events", () => {
    expect(() =>
      evaluateSeededPolicy(
        input(),
        factory([{ id: "root", kind: "chance", outcomes: [{ target: "root", weight: 1 }] }]),
      ),
    ).toThrow(/cycle/i);
    for (const weight of [0, -1, 0.5, Number.MAX_SAFE_INTEGER + 1])
      expect(() =>
        evaluateSeededPolicy(
          input(),
          factory([
            { id: "root", kind: "chance", outcomes: [{ target: "yes", weight }] },
            terminal("yes", ["a"]),
          ]),
        ),
      ).toThrow(/weight|mass/i);
    expect(() => evaluateSeededPolicy(input(), factory([terminal("root", ["foreign"])]))).toThrow(
      /terminal|event/i,
    );
  });
  it("validates parameters before creating any model instances", () => {
    let calls = 0;
    const source = () => {
      calls++;
      return coin()();
    };
    for (const change of [{ sampleCount: 0 }, { confidenceLevel: 1 }, { seed: "" }])
      expect(() => evaluateSeededPolicy({ ...input(), ...change }, source)).toThrow();
    expect(calls).toBe(0);
  });
});

it.each(["narrow-interval", "false-error", "confidence-endpoint", "padding", "changed-count"])(
  "rejects %s in a retained estimate",
  (mutation) => {
    const result = evaluateSeededPolicy(
      {
        ...input(),
        schemaVersion: "SeededPolicyEvaluationInput@2",
        intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
      },
      coin(),
    );
    if (mutation === "narrow-interval")
      result.objective.interval = {
        low: result.objective.estimate,
        high: result.objective.estimate,
      };
    if (mutation === "false-error") result.maximumSamplingError = 0;
    if (mutation === "confidence-endpoint") result.confidenceLevel = 1;
    if (mutation === "padding") result.intervalNumericalPadding = 0;
    if (mutation === "changed-count") {
      result.objective.successes = 0;
      result.objective.estimate = 0;
      result.objective.interval.low = 0;
    }
    expect(seededPolicyEstimateSchema.safeParse(result).success).toBe(false);
  },
);
