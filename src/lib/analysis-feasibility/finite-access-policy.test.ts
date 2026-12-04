import { describe, expect, it } from "vitest";
import * as feasibility from "./finite-access-policy";

type Card = { id: string; library: number; hand: number; command: number; liquidationCredits: number };
type Slot = { cardIds: string[]; zone: "hand" | "command" };
type Event = { kind: "draw"; count: number } | { kind: "select"; look: number; keep: number }
  | { kind: "tutor"; sourceCardIds: string[]; targetCardIds: string[]; costCredits: number }
  | { kind: "convert"; cardIds: string[] };
function card(id: string, library = 1, liquidationCredits = 0, hand = 0, command = 0): Card { return { id, library, hand, command, liquidationCredits }; }
function route(id: string, cardIds: string[], requiredCredits = 0) {
  return { id, slots: cardIds.map((id): Slot => ({ cardIds: [id], zone: "hand" })), requiredCredits };
}
function fixture(cards = [card("engine"), card("coupon", 1, 1)], openingHandSize = 1) {
  return { schemaVersion: "FiniteAccessPolicy@1", origin: "derived-mutation", semantics: "observed-access-credit-model", cards, openingHandSize, initialCredits: 0,
    events: [] as Event[], routes: [route("joint", ["engine"], 1)], unsupportedMechanisms: [] as string[],
    budget: { maximumStates: 10000, maximumEdges: 50000, maximumCompilerOperations: 1000000, maximumArithmeticOperations: 1000000, maximumIntegerBits: 32768 } };
}
function analyze(input: unknown) {
  return feasibility.analyzeFiniteAccessPolicy(input);
}

describe("finite observed access choices with correlated abstract resources", () => {
  it("retains anti-correlation rather than multiplying component and resource marginals", () => {
    const result = analyze(fixture());
    expect(result.routes[0].components.value).toBe(0.5); expect(result.routes[0].resources.value).toBe(0.5);
    expect(result.routes[0].ready.value).toBe(0); expect(result.objectiveProbability.value).toBe(0);
    expect(result.ruleExecutionVerified).toBe(false); expect(result.isWorkflowNodePass).toBe(false);
  });
  it("cannot reserve and liquidate the same physical copy for a terminal requirement", () => {
    const input = fixture([card("engine", 1, 1)], 1);
    expect(analyze(input).routes[0]).toMatchObject({ components: { value: 1 }, resources: { value: 1 }, ready: { value: 0 } });
    input.cards[0].library = 2; input.openingHandSize = 2;
    expect(analyze(input).routes[0].ready.value).toBe(1);
  });
  it("consumes a tutor source once and assigns overlapping target choices jointly", () => {
    const input = fixture([card("broad", 0, 0, 1), card("narrow", 0, 0, 1), card("first"), card("second")], 0);
    input.routes = [route("pair", ["first", "second"])];
    input.events = [{ kind: "tutor", sourceCardIds: ["broad"], targetCardIds: ["first", "second"], costCredits: 0 }, { kind: "tutor", sourceCardIds: ["narrow"], targetCardIds: ["first"], costCredits: 0 }];
    const result = analyze(input); expect(result.objectiveProbability.value).toBe(1);
    expect(result.policy[0].observation.hand).toMatchObject({ broad: 1, narrow: 1 });
    input.events[1] = { ...input.events[0] };
    expect(analyze(input).objectiveProbability.value).toBe(0);
  });
  it("chooses before future random draws and uses one policy for every reported marginal", () => {
    const input = fixture([card("source", 0, 0, 1), card("first", 2), card("second", 2)], 0);
    input.events = [{ kind: "tutor", sourceCardIds: ["source"], targetCardIds: ["first", "second"], costCredits: 0 }, { kind: "draw", count: 1 }];
    input.routes = [route("first-pair", ["first", "first"]), route("second-pair", ["second", "second"])];
    const result = analyze(input);
    expect(result.objectiveProbability).toMatchObject({ numerator: "1", denominator: "3" });
    expect(result.routes.map((item) => item.ready.value).sort()).toEqual([0, 1 / 3]);
    expect(result.policy[0].observation.library).toMatchObject({ first: 2, second: 2 });
    expect(result.policy[0].observation.hand).toMatchObject({ first: 0, second: 0, source: 1 });
  });
  it("selects only after observation and keeps unselected cards outside the remaining library", () => {
    const input = fixture([card("engine"), card("first-filler"), card("second-filler")], 0);
    input.events = [{ kind: "select", look: 2, keep: 1 }]; input.routes = [route("find", ["engine"])];
    const result = analyze(input);
    expect(result.objectiveProbability).toMatchObject({ numerator: "2", denominator: "3" });
    expect(result.policy).toEqual(expect.arrayContaining([expect.objectContaining({ observation: expect.objectContaining({ revealed: expect.objectContaining({ engine: 1 }) }) })]));
    const pair = fixture([card("engine"), card("coupon")], 0);
    pair.events = [{ kind: "select", look: 2, keep: 1 }, { kind: "draw", count: 1 }]; pair.routes = [route("both", ["engine", "coupon"])];
    expect(analyze(pair).objectiveProbability.value).toBe(0);
  });
  it("pays access costs from already converted credits without reusing the source", () => {
    const input = fixture([card("source", 0, 0, 1), card("coupon", 0, 1, 1), card("engine")], 0);
    input.events = [{ kind: "convert", cardIds: ["coupon"] }, { kind: "tutor", sourceCardIds: ["source"], targetCardIds: ["engine"], costCredits: 1 }];
    input.routes = [route("find", ["engine"])];
    expect(analyze(input).objectiveProbability.value).toBe(1);
    input.events.shift(); expect(analyze(input).objectiveProbability.value).toBe(0);
    input.cards[0].liquidationCredits = 1; input.events.unshift({ kind: "convert", cardIds: ["source"] });
    expect(analyze(input).objectiveProbability.value).toBe(0);
  });
  it("handles a declared 100-card population with exact physical-copy mass", () => {
    const input = fixture([card("engine"), card("filler", 99)], 7); input.routes = [route("find", ["engine"])];
    expect(analyze(input).objectiveProbability).toMatchObject({ numerator: "7", denominator: "100" });
  });
  it("keeps guaranteed command access separate from draws and physical hand resources", () => {
    const input = fixture([card("commander", 0, 0, 0, 1), card("coupon", 1, 1)], 1);
    input.routes = [{ id: "command", slots: [{ cardIds: ["commander"], zone: "command" }], requiredCredits: 1 }];
    expect(analyze(input).objectiveProbability.value).toBe(1);
    input.routes[0].slots.push({ cardIds: ["commander"], zone: "hand" });
    expect(analyze(input).objectiveProbability.value).toBe(0);
  });
  it("deduplicates route aliases and preserves outcomes under input ordering", () => {
    const input = fixture(); input.routes = [route("one", ["engine"]), route("two", ["engine"])];
    const result = analyze(input), before = JSON.stringify(input);
    expect(result.routes).toHaveLength(1); expect(result.routes[0].aliases).toEqual(["one", "two"]);
    const reordered = structuredClone(input); reordered.cards.reverse(); reordered.routes.reverse();
    expect(analyze(reordered)).toEqual(result); expect(JSON.stringify(input)).toBe(before);
  });
  it.each(["states", "edges", "compiler", "arithmetic", "integer", "unsupported", "identity", "unknown-operation"] as const)("fails closed on %s errors without a weaker estimate", (kind) => {
    const input = fixture();
    if (kind === "states") input.budget.maximumStates = 1;
    if (kind === "edges") input.budget.maximumEdges = 1;
    if (kind === "compiler") input.budget.maximumCompilerOperations = 1;
    if (kind === "arithmetic") input.budget.maximumArithmeticOperations = 1;
    if (kind === "integer") input.budget.maximumIntegerBits = 1;
    if (kind === "unsupported") input.unsupportedMechanisms = ["bottom-order-oracle-rules"];
    if (kind === "identity") input.cards[1].id = input.cards[0].id;
    if (kind === "unknown-operation") return expect(() => analyze({ ...input, events: [{ kind: "implicit-fallback" }] })).toThrow(/ACCESS_/);
    expect(() => analyze(input)).toThrow(/ACCESS_|DECISION_/);
  });

  it("agrees with independent physical permutation and assignment enumeration for all small fixed-draw cases", () => {
    for (const copies of [1, 2]) for (const opening of [1, 2, 3]) {
      const input = fixture([card("engine", copies, 2), card("coupon", 1, 1), card("filler")], opening);
      input.routes = [{ id: "overlap", slots: [{ cardIds: ["engine", "coupon"], zone: "hand" }, { cardIds: ["engine"], zone: "hand" }], requiredCredits: 1 }];
      const physical = input.cards.flatMap((item) => Array.from({ length: item.library }, (_, copy) => ({ id: `${item.id}:${copy}`, cardId: item.id, credits: item.liquidationCredits })));
      let total = 0, access = 0, resource = 0, joint = 0;
      function enumerate(prefix: typeof physical, rest: typeof physical) {
        if (prefix.length < opening) { rest.forEach((item, index) => enumerate([...prefix, item], rest.filter((_, other) => index !== other))); return; }
        total++;
        const credits = prefix.reduce((sum, item) => sum + item.credits, 0); if (credits >= 1) resource++;
        let accessible = false, executable = false;
        for (const first of prefix) for (const second of prefix) {
          if (first.id === second.id || !["engine", "coupon"].includes(first.cardId) || second.cardId !== "engine") continue;
          accessible = true; if (credits - first.credits - second.credits >= 1) executable = true;
        }
        if (accessible) access++; if (executable) joint++;
      }
      enumerate([], physical);
      const result = analyze(input).routes[0];
      expect(result.components.value).toBeCloseTo(access / total, 14); expect(result.resources.value).toBeCloseTo(resource / total, 14); expect(result.ready.value).toBeCloseTo(joint / total, 14);
    }
  });
});
