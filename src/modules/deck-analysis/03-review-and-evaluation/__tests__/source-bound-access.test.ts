import { describe, expect, it } from "vitest";
import fixture from "../../01-basic-analysis/__fixtures__/draw-hand-fixture.json";
import type { compileBoundAccessProgram } from "../access/access-window";
import { executeBoundAccessSpell } from "../access/access-window";

type Basic = Parameters<typeof compileBoundAccessProgram>[0];
const cases = Object.values(fixture.cases) as unknown as Basic[];
const basic: Basic = {
  cardFacts: cases.flatMap((value) => value.cardFacts),
  intrinsicCapabilities: { cards: cases.flatMap((value) => value.intrinsicCapabilities.cards) },
};
const fact = (name: string) => basic.cardFacts.find((card) => card.name === name)!;
const id = (name: string) => "physical:" + fact(name).oracleId;
const source = (name: string) => {
  const card = basic.intrinsicCapabilities.cards.find(
    (card) => card.oracleId === fact(name).oracleId,
  )!;
  const index = card.profile.abilities.findIndex((ability) => ability.kind === "spell");
  return {
    physicalId: id(name),
    definitionId: card.abilities.find((binding) => binding.pointer === "/abilities/" + index)!
      .definitionId,
  };
};
function model(
  hand = ["Brainstorm"],
  library = ["Ponder", "Faithless Looting", "Frantic Search", "Big Score"],
) {
  return {
    schemaVersion: "SourceBoundAccessModel@1",
    knownTopCount: 0,
    naturalDraws: 0,
    state: {
      cards: basic.cardFacts.map((card) => ({
        physicalId: id(card.name),
        oracleId: card.oracleId,
      })),
      hand: hand.map(id),
      library: library.map(id),
      battlefield: [],
      graveyard: [],
      command: [],
      exile: basic.cardFacts
        .map((card) => id(card.name))
        .filter((card) => ![...hand, ...library].map(id).includes(card)),
      knownPhysicalIds: hand.map(id),
      phase: "main",
      life: 40,
      mana: { W: 0, U: 1, B: 0, R: 0, G: 0, C: 0 },
    },
    sources: [source("Brainstorm")],
    events: [{ eventId: "a", slots: [{ zone: "hand", physicalIds: [id("Ponder")] }] }],
    objectiveEventIds: ["a"],
    budget: {
      maximumStates: 10000,
      maximumEdges: 50000,
      maximumCompilerOperations: 1000000,
      maximumArithmeticOperations: 1000000,
      maximumIntegerBits: 4096,
    },
  };
}
async function api() {
  const module = await import("../access/source-bound-access").catch((error) => {
    if (/Cannot find module|Failed to load url/.test(String(error))) return undefined;
    throw error;
  });
  expect(module).toBeDefined();
  return module!;
}

describe("exact source-bound access under declared resources", () => {
  it("draws without replacement and chooses the return cards only after observing them", async () => {
    const result = (await api()).analyzeSourceBoundAccess(basic, model());
    expect(result.objectiveProbability).toEqual({ numerator: "3", denominator: "4", value: 0.75 });
    expect(result.scope).toBe("conditional-access-under-declared-resources");
  });
  it("includes source availability in the natural draw instead of assuming the source is in hand", async () => {
    const input = model(
      [],
      ["Brainstorm", "Ponder", "Faithless Looting", "Frantic Search", "Big Score"],
    );
    input.naturalDraws = 1;
    const result = (await api()).analyzeSourceBoundAccess(basic, input);
    expect(result.objectiveProbability).toEqual({ numerator: "7", denominator: "20", value: 0.35 });
  });
  it("computes alternative events under one policy, without duplicating the retained physical card", async () => {
    const input = model();
    input.events.push({
      eventId: "b",
      slots: [{ zone: "hand", physicalIds: [id("Faithless Looting")] }],
    });
    input.events.push({
      eventId: "both",
      slots: [...input.events[0].slots, ...input.events[1].slots],
    });
    input.objectiveEventIds = ["a", "b"];
    const result = (await api()).analyzeSourceBoundAccess(basic, input);
    expect(result.objectiveProbability.value).toBe(1);
    expect(
      result.routeProbabilities.find((event) => event.routeId === "both")!.probability.value,
    ).toBe(0);
    expect(
      result.routeProbabilities
        .filter((event) => event.routeId !== "both")
        .reduce((sum, event) => sum + event.probability.value, 0),
    ).toBe(1);
  });
  it("makes payments before chance and does not expose an arbitrary unknown library order", async () => {
    const input = model(),
      lib = input.state.library;
    const compiler = await api(),
      compiled = compiler.compileSourceBoundAccess(basic, input);
    const root = compiled.graph.nodes.find((node) => node.id === compiled.graph.root)!;
    expect(root.kind).toBe("decision");
    if (root.kind !== "decision") throw new Error("Expected a pre-draw decision");
    const cast = root.actions.filter(
      (action) => compiled.actionDetails.get(action.actionId)!.kind === "cast",
    );
    expect(cast.length).toBeGreaterThan(0);
    expect(
      cast.every(
        (action) =>
          compiled.graph.nodes.find((node) => node.id === action.target)!.kind === "chance",
      ),
    ).toBe(true);
    expect(compiled.observations.get(root.id)).not.toHaveProperty("library");
    const reversed = { ...input, state: { ...input.state, library: [...lib].reverse() } };
    expect(compiler.analyzeSourceBoundAccess(basic, reversed).graphHash).toBe(
      compiler.analyzeSourceBoundAccess(basic, input).graphHash,
    );
  });
  it("compresses exchangeable fillers without rounding the exact probability", async () => {
    // Quantity and physical-population counterfactual only; no semantic artifact is written.
    const changed = structuredClone(basic),
      input = model();
    changed.cardFacts.find((card) => card.oracleId === fact("Big Score").oracleId)!.quantity += 88;
    for (let index = 0; index < 88; index++)
      input.state.cards.push({
        physicalId: "synthetic-copy-" + index,
        oracleId: fact("Big Score").oracleId,
      });
    input.state.library = input.state.cards
      .map((card) => card.physicalId)
      .filter((card) => !input.state.hand.includes(card));
    input.state.exile = [];
    const result = (await api()).analyzeSourceBoundAccess(changed, input);
    expect(result.objectiveProbability).toEqual({
      numerator: "3",
      denominator: "98",
      value: 3 / 98,
    });
    expect(result.statistics.cardClasses).toBe(3);
    expect(result.statistics.states).toBeLessThan(1000);
  });
  it("refuses unsupported rules, forged bindings and exhausted compilation budgets", async () => {
    const compiler = await api(),
      unsupported = model();
    unsupported.sources.push(source("Ponder"));
    expect(() => compiler.analyzeSourceBoundAccess(basic, unsupported)).toThrow(/unsupported/i);
    const forged = model();
    forged.sources[0].definitionId = "forged";
    expect(() => compiler.analyzeSourceBoundAccess(basic, forged)).toThrow(/binding/i);
    const limited = model();
    limited.budget.maximumCompilerOperations = 1;
    expect(() => compiler.analyzeSourceBoundAccess(basic, limited)).toThrow(/budget/i);
  });
  it("uses one resource state for optional access spells", async () => {
    const input = model(
      ["Brainstorm", "Brainsurge"],
      ["Ponder", "Faithless Looting", "Frantic Search", "Big Score", "Demand Answers"],
    );
    input.sources.push(source("Brainsurge"));
    input.state.mana.U = 2;
    input.state.mana.R = 1;
    input.events[0].slots.push({ zone: "hand", physicalIds: [id("Faithless Looting")] });
    const compiler = await api();
    expect(compiler.analyzeSourceBoundAccess(basic, input).objectiveProbability).toEqual({
      numerator: "3",
      denominator: "5",
      value: 0.6,
    });
    input.state.mana.U++;
    expect(compiler.analyzeSourceBoundAccess(basic, input).objectiveProbability.value).toBe(1);
    const reversed = {
      ...input,
      sources: [...input.sources].reverse(),
      events: input.events.map((event) => ({ ...event, slots: [...event.slots].reverse() })),
    };
    expect(compiler.analyzeSourceBoundAccess(basic, reversed).graphHash).toBe(
      compiler.analyzeSourceBoundAccess(basic, input).graphHash,
    );
  });
  it("handles a 99-card population with an uncertain source in the opening observations", async () => {
    const changed = structuredClone(basic),
      input = model([], []);
    changed.cardFacts.find((card) => card.oracleId === fact("Big Score").oracleId)!.quantity += 88;
    for (let index = 0; index < 88; index++)
      input.state.cards.push({
        physicalId: "synthetic-copy-" + index,
        oracleId: fact("Big Score").oracleId,
      });
    input.state.library = input.state.cards.map((card) => card.physicalId);
    input.state.exile = [];
    input.naturalDraws = 7;
    expect((await api()).analyzeSourceBoundAccess(changed, input).objectiveProbability).toEqual({
      numerator: "101",
      denominator: "1386",
      value: 101 / 1386,
    });
  });
  it("keeps identical alternative events correlated and reserves distinct copies within one event", async () => {
    const input = model();
    input.events.push({ eventId: "b", slots: structuredClone(input.events[0].slots) });
    input.objectiveEventIds = ["a", "b"];
    const compiler = await api(),
      result = compiler.analyzeSourceBoundAccess(basic, input);
    expect(result.objectiveProbability.value).toBe(0.75);
    expect(result.routeProbabilities.every((event) => event.probability.value === 0.75)).toBe(true);
    const duplicate = model();
    duplicate.events[0].slots.push(structuredClone(duplicate.events[0].slots[0]));
    expect(compiler.analyzeSourceBoundAccess(basic, duplicate).objectiveProbability.value).toBe(0);
  });
  it("cannot both spend an access source and retain that physical source as a required hand component", async () => {
    const input = model();
    input.events[0].slots.push({ zone: "hand", physicalIds: [id("Brainstorm")] });
    expect((await api()).analyzeSourceBoundAccess(basic, input).objectiveProbability.value).toBe(0);
  });
  it("does not truncate a mandatory draw from an empty library into a successful event", async () => {
    const input = model(["Brainstorm", "Ponder"], []);
    input.naturalDraws = 1;
    expect((await api()).analyzeSourceBoundAccess(basic, input).objectiveProbability.value).toBe(0);
  });
  it("matches exhaustive ordered execution when post-draw choices are the only decisions", async () => {
    const input = model();
    const permutations = (items: string[]): string[][] =>
      items.length
        ? items.flatMap((item, index) =>
            permutations(items.filter((_, j) => index !== j)).map((rest) => [item, ...rest]),
          )
        : [[]];
    let successes = 0;
    for (const library of permutations(input.state.library)) {
      const observed = library.slice(0, 3);
      // Choices use just the observed prefix, never the unknown tail.
      const success = permutations(observed).some((order) =>
        executeBoundAccessSpell(
          basic,
          { ...input.state, phase: "main", library },
          source("Brainstorm"),
          { "/abilities/0/instructions/1": order.slice(0, 2) },
        ).transitions.some((transition) => transition.state.hand.includes(id("Ponder"))),
      );
      if (success) successes++;
    }
    expect(successes).toBe(18);
    expect((await api()).analyzeSourceBoundAccess(basic, input).objectiveProbability.value).toBe(
      successes / 24,
    );
  });
  it("treats the declared top prefix as known while the remaining tail stays shuffled", async () => {
    const input = model(),
      compiler = await api();
    input.knownTopCount = 1;
    expect(compiler.analyzeSourceBoundAccess(basic, input).objectiveProbability.value).toBe(1);
    input.state.library = [
      id("Faithless Looting"),
      id("Ponder"),
      id("Frantic Search"),
      id("Big Score"),
    ];
    expect(compiler.analyzeSourceBoundAccess(basic, input).objectiveProbability).toEqual({
      numerator: "2",
      denominator: "3",
      value: 2 / 3,
    });
  });
  it("does not cast a sorcery in a response window", async () => {
    const input = model(
      ["Faithless Looting", "Brainsurge"],
      ["Ponder", "Frantic Search", "Big Score", "Demand Answers"],
    );
    input.sources = [source("Faithless Looting")];
    input.state.mana.U = 0;
    input.state.mana.R = 1;
    const compiler = await api();
    expect(compiler.analyzeSourceBoundAccess(basic, input).objectiveProbability.value).toBe(0.5);
    expect(
      compiler.analyzeSourceBoundAccess(basic, {
        ...input,
        state: { ...input.state, phase: "response" },
      }).objectiveProbability.value,
    ).toBe(0);
  });
  it("binds consumed rule facts and programs without consuming unrelated score data", async () => {
    const compiler = await api();
    const first = { ...basic, unrelatedScoreInput: { syntheticValue: 1 } };
    const second = { ...basic, unrelatedScoreInput: { syntheticValue: 2 } };
    expect(compiler.analyzeSourceBoundAccess(first, model()).compilerInputHash).toBe(
      compiler.analyzeSourceBoundAccess(second, model()).compilerInputHash,
    );
  });
});
