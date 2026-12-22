import { describe, expect, it } from "vitest";
import * as access from "../access/source-bound-access";
import fixture from "../__fixtures__/mana-source-fixture.json";
import drawFixture from "../../01-basic-analysis/__fixtures__/draw-hand-fixture.json";
import { createBoundManaExecutor, type ManaWindowState } from "../access/mana-window";
import {
  createPinnedRulesReference,
  createWorkspaceArtifactReader,
} from "@/modules/data-foundation/semantics/compact-rules-reference";

type Basic = Parameters<typeof access.compileSourceBoundAccess>[0];
const cases = Object.values(fixture.cases) as unknown as Basic[];
const basic: Basic = {
  cardFacts: cases
    .flatMap((value) => value.cardFacts)
    .filter((card) => ["Island", "Forest", "Birds of Paradise"].includes(card.name)),
  intrinsicCapabilities: {
    cards: cases
      .flatMap((value) => value.intrinsicCapabilities.cards)
      .filter((card) =>
        cases
          .flatMap((value) => value.cardFacts)
          .some(
            (fact) =>
              fact.oracleId === card.oracleId &&
              ["Island", "Forest", "Birds of Paradise"].includes(fact.name),
          ),
      ),
  },
};
const id = (name: string) =>
  "instance:" + basic.cardFacts.find((card) => card.name === name)!.oracleId;
const reader = createWorkspaceArtifactReader(process.cwd());
const rules = {
  reader,
  reference: createPinnedRulesReference({
    reader,
    manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
  }).reference,
};
function model(byTurn = 2) {
  return {
    schemaVersion: "SourceBoundTurnAccessModel@1",
    knownTopCount: 0,
    naturalDraws: 0,
    state: {
      cards: basic.cardFacts.map((card) => ({
        physicalId: id(card.name),
        oracleId: card.oracleId,
      })),
      hand: [] as string[],
      library: basic.cardFacts.map((card) => id(card.name)),
      battlefield: [],
      graveyard: [],
      command: [],
      exile: [],
      knownPhysicalIds: [],
      phase: "main",
      life: 40,
      mana: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
    },
    turnWindow: { byTurn, drawRule: "multiplayer" },
    manaSources: basic.cardFacts.map((card) => ({ physicalId: id(card.name), faceIndex: 0 })),
    sources: [],
    events: [
      {
        eventId: "component-and-payment",
        slots: [{ zone: "hand", physicalIds: [id("Birds of Paradise")] }],
        manaCosts: ["{G}"],
      },
    ],
    objectiveEventIds: ["component-and-payment"],
    budget: {
      maximumStates: 10000,
      maximumEdges: 50000,
      maximumCompilerOperations: 1000000,
      maximumArithmeticOperations: 1000000,
      maximumIntegerBits: 4096,
    },
  };
}
describe("joint source arrival, land plays and payment by turn", () => {
  it("merges impossible opening observations without enumerating the remaining draws", () => {
    const input = { ...model(1), schemaVersion: "SourceBoundTurnAccessModel@2", naturalDraws: 2 };
    input.events[0].manaCosts = ["{10}"];
    const reference = access.analyzeSourceBoundTurnAccess(
      basic,
      { ...input, schemaVersion: "SourceBoundTurnAccessModel@1" },
      rules,
    );
    input.budget = { ...input.budget, maximumStates: 1 };
    const result = access.analyzeSourceBoundTurnAccessV2(basic, input, rules);
    expect(result.objectiveProbability).toEqual(reference.objectiveProbability);
    expect(result.statistics.states).toBe(1);
  });
  it("preserves an auxiliary event during otherwise impossible opening observations", () => {
    const input = { ...model(1), schemaVersion: "SourceBoundTurnAccessModel@2", naturalDraws: 2 };
    input.events[0].manaCosts = ["{10}"];
    input.events.push({
      eventId: "observed-component",
      slots: [{ zone: "hand", physicalIds: [id("Birds of Paradise")] }],
      manaCosts: ["{0}"],
    });
    const reference = access.analyzeSourceBoundTurnAccess(
      basic,
      { ...input, schemaVersion: "SourceBoundTurnAccessModel@1" },
      rules,
    );
    expect(
      reference.routeProbabilities.find((row) => row.routeId === "observed-component")!.probability
        .value,
    ).toBe(1);
    expect(access.analyzeSourceBoundTurnAccessV2(basic, input, rules).routeProbabilities).toEqual(
      reference.routeProbabilities,
    );
  });
  it("rejects an unaffordable total requirement before expanding resource histories", () => {
    const input = { ...model(3), schemaVersion: "SourceBoundTurnAccessModel@2" };
    input.events[0].manaCosts = ["{10}"];
    const reference = access.analyzeSourceBoundTurnAccess(
      basic,
      { ...input, schemaVersion: "SourceBoundTurnAccessModel@1" },
      rules,
    );
    expect(reference.objectiveProbability.value).toBe(0);
    input.budget = { ...input.budget, maximumStates: 2 };
    expect(access.analyzeSourceBoundTurnAccessV2(basic, input, rules).objectiveProbability).toEqual(
      reference.objectiveProbability,
    );
  });
  it("keeps the literal finite-world result across total fees, hybrid payments and component zones", () => {
    for (const turn of [1, 2, 3])
      for (const cost of ["{0}", "{1}", "{2}", "{3}", "{G}", "{U/P}", "{2/U}"]) {
        for (const battlefieldSlot of [false, true])
          for (const held of [0, 1, 2, 3])
            for (const opening of [...new Set([0, Math.max(0, 2 - held)])]) {
              const input = { ...model(turn), schemaVersion: "SourceBoundTurnAccessModel@2" };
              input.naturalDraws = opening;
              input.state.hand = ["Forest", "Island", "Birds of Paradise"].slice(0, held).map(id);
              input.state.library = input.state.library.filter(
                (source) => !input.state.hand.includes(source),
              );
              input.events[0].manaCosts = [cost];
              if (battlefieldSlot)
                input.events[0].slots.push({ zone: "battlefield", physicalIds: [id("Island")] });
              const literal = access.analyzeSourceBoundTurnAccess(
                basic,
                { ...input, schemaVersion: "SourceBoundTurnAccessModel@1" },
                rules,
              );
              expect(
                access.analyzeSourceBoundTurnAccessV2(basic, input, rules).objectiveProbability,
              ).toEqual(literal.objectiveProbability);
            }
      }
  });
  it.each([
    ["z-forest", "a-ring", "{2}"],
    ["a-forest", "z-ring", "{2}"],
    ["z-forest", "a-ring", "{3}"],
    ["a-forest", "z-ring", "{3}"],
  ])(
    "preserves auxiliary rewards with sources %s / %s and objective %s",
    (forestId, ringId, cost) => {
      const selected = ["Forest", "Sol Ring", "Birds of Paradise", "Island"].map(
        (name) => fixture.cases[name as keyof typeof fixture.cases] as unknown as Basic,
      );
      const changed: Basic = {
        cardFacts: selected.flatMap((source) => structuredClone(source.cardFacts)),
        intrinsicCapabilities: {
          cards: selected.flatMap((source) => structuredClone(source.intrinsicCapabilities.cards)),
        },
      };
      const cards = ["Forest", "Sol Ring", "Birds of Paradise", "Island"].map((name, index) => ({
        physicalId: [forestId, ringId, "component", "filler"][index],
        oracleId: changed.cardFacts.find((card) => card.name === name)!.oracleId,
      }));
      const input = {
        ...model(2),
        schemaVersion: "SourceBoundTurnAccessModel@2",
        state: {
          ...model(2).state,
          cards,
          hand: cards.slice(0, 2).map((card) => card.physicalId),
          library: cards.slice(2).map((card) => card.physicalId),
        },
        manaSources: cards
          .slice(0, 2)
          .map((card) => ({ physicalId: card.physicalId, faceIndex: 0 })),
        events: [
          {
            eventId: "objective",
            slots: [{ zone: "hand", physicalIds: ["component"] }],
            manaCosts: [cost],
          },
          {
            eventId: "green-auxiliary",
            slots: [{ zone: "hand", physicalIds: ["component"] }],
            manaCosts: ["{G}"],
          },
        ],
        objectiveEventIds: ["objective"],
      };
      const rewards = (compiled: ReturnType<typeof access.compileSourceBoundTurnAccess>) =>
        [
          ...new Set(
            compiled.graph.nodes.flatMap((node) =>
              node.kind === "terminal" ? [[...node.achievedRouteIds].sort().join("|")] : [],
            ),
          ),
        ].sort();
      const reference = access.compileSourceBoundTurnAccess(
        changed,
        { ...input, schemaVersion: "SourceBoundTurnAccessModel@1" },
        rules,
      );
      expect(rewards(reference)).toContain("green-auxiliary|objective");
      expect(rewards(access.compileSourceBoundTurnAccessV2(changed, input, rules))).toEqual(
        rewards(reference),
      );
    },
  );
  it("fits commuting free mana blocks into a bounded compile without losing the reference result", () => {
    const selected = ["Island", "Forest", "Sol Ring", "Birds of Paradise", "Lotus Petal"].map(
      (name) => fixture.cases[name as keyof typeof fixture.cases] as unknown as Basic,
    );
    const changed: Basic = {
      cardFacts: selected.flatMap((source) => structuredClone(source.cardFacts)),
      intrinsicCapabilities: {
        cards: selected.flatMap((source) => structuredClone(source.intrinsicCapabilities.cards)),
      },
    };
    const names = [
      "Island",
      "Forest",
      "Sol Ring",
      "Birds of Paradise",
      "Lotus Petal",
      "Island",
      "Forest",
    ];
    const cards = names.map((name, index) => ({
      physicalId: "physical:" + index,
      oracleId: changed.cardFacts.find((card) => card.name === name)!.oracleId,
    }));
    for (const fact of changed.cardFacts)
      fact.quantity = cards.filter((card) => card.oracleId === fact.oracleId).length;
    const input = {
      ...model(2),
      schemaVersion: "SourceBoundTurnAccessModel@2",
      state: {
        ...model(2).state,
        cards,
        hand: cards.slice(0, 5).map((card) => card.physicalId),
        library: cards.slice(5).map((card) => card.physicalId),
      },
      manaSources: cards.slice(0, 5).map((card) => ({ physicalId: card.physicalId, faceIndex: 0 })),
      events: [
        {
          eventId: "future-component-and-payment",
          slots: [{ zone: "hand", physicalIds: [cards[5].physicalId] }],
          manaCosts: ["{5}"],
        },
      ],
      objectiveEventIds: ["future-component-and-payment"],
    };
    const reference = access.analyzeSourceBoundTurnAccess(
      changed,
      { ...input, schemaVersion: "SourceBoundTurnAccessModel@1" },
      rules,
    );
    input.budget = { ...input.budget, maximumCompilerOperations: 2500 };
    const result = access.analyzeSourceBoundTurnAccessV2(changed, input, rules);
    expect(result.objectiveProbability).toEqual(reference.objectiveProbability);
    expect(result.objectiveProbability.value).toBe(1);
  });
  it("uses an explicit new compiler for exact irrelevant-color equivalence and impossible payment pruning", () => {
    expect(access).toHaveProperty("analyzeSourceBoundTurnAccessV2");
    const input = { ...model(2), schemaVersion: "SourceBoundTurnAccessModel@2" };
    input.events[0].manaCosts = ["{B}"];
    input.manaSources = input.manaSources.filter(
      (source) => source.physicalId !== id("Birds of Paradise"),
    );
    const result = access.analyzeSourceBoundTurnAccessV2(basic, input, rules);
    expect(result.objectiveProbability.value).toBe(0);
    expect(result.compilerVersion).toBe("SourceBoundTurnAccessCompiler@2");
    expect(result.statistics.states).toBeLessThan(20);
    const colored = { ...model(3), schemaVersion: "SourceBoundTurnAccessModel@2" };
    expect(
      access.analyzeSourceBoundTurnAccessV2(basic, colored, rules).objectiveProbability,
    ).toEqual(access.analyzeSourceBoundTurnAccess(basic, model(3), rules).objectiveProbability);
    const compiled = access.compileSourceBoundTurnAccessV2(basic, colored, rules);
    expect(
      [...compiled.observations.values()].some((observation) => "manaEquivalence" in observation),
    ).toBe(true);
  });
  it("merges only identical absorbing reward vectors, keeping distinct event outcomes", () => {
    const changed = structuredClone(basic),
      input = { ...model(3), schemaVersion: "SourceBoundTurnAccessModel@2" };
    const island = changed.cardFacts.find((fact) => fact.name === "Island")!;
    island.quantity++;
    input.state.cards.push({ physicalId: "extra-island", oracleId: island.oracleId });
    input.state.library.push("extra-island");
    input.manaSources.push({ physicalId: "extra-island", faceIndex: 0 });
    input.naturalDraws = 1;
    input.events[0].manaCosts = ["{0}"];
    input.events.push({
      eventId: "forest-hand",
      slots: [{ zone: "hand", physicalIds: [id("Forest")] }],
      manaCosts: ["{0}"],
    });
    input.objectiveEventIds.push("forest-hand");
    const compiled = access.compileSourceBoundTurnAccessV2(changed, input, rules);
    const rewards = compiled.graph.nodes.flatMap((node) =>
      node.kind === "terminal" ? [[...node.achievedRouteIds].sort().join("|")] : [],
    );
    expect(rewards.length).toBe(new Set(rewards).size);
    expect(rewards.length).toBeGreaterThan(1);
  });
  it("retains equivalent land ordering for a unique legendary source in the closed grammar", () => {
    const changed = structuredClone(basic);
    const input = { ...model(4), schemaVersion: "SourceBoundTurnAccessModel@2" };
    const ordinary = access.analyzeSourceBoundTurnAccessV2(changed, input, rules);
    changed.cardFacts.find((card) => card.name === "Island")!.faces[0].supertypes.push("Legendary");
    const unique = access.analyzeSourceBoundTurnAccessV2(changed, input, rules);
    expect(unique.objectiveProbability).toEqual(ordinary.objectiveProbability);
    expect(unique.statistics.states).toBe(ordinary.statistics.states);
  });
  it("does not float mana for unavailable cards when the pool must empty before their arrival", () => {
    const compiled = access.compileSourceBoundTurnAccessV2(
      basic,
      { ...model(3), schemaVersion: "SourceBoundTurnAccessModel@2" },
      rules,
    );
    const firstTurn = [...compiled.observations.values()].filter(
      (observation) => observation.turn === 1,
    );
    expect(firstTurn.length).toBeGreaterThan(0);
    expect(
      firstTurn.every((observation) => {
        if (!("manaEquivalence" in observation)) return false;
        const pool = observation.manaEquivalence;
        return (
          pool.genericOnly + Object.values(pool.fixed).reduce((sum, value) => sum + value, 0) === 0
        );
      }),
    ).toBe(true);
  });
  it("folds a deterministic final-turn suffix without enlarging the graph budget", () => {
    const input = { ...model(1), schemaVersion: "SourceBoundTurnAccessModel@2" };
    input.state.hand = [id("Island"), id("Forest")];
    input.state.library = [id("Birds of Paradise")];
    const reference = access.analyzeSourceBoundTurnAccess(
      basic,
      { ...input, schemaVersion: "SourceBoundTurnAccessModel@1" },
      rules,
    );
    input.budget.maximumStates = 4;
    const result = access.analyzeSourceBoundTurnAccessV2(basic, input, rules);
    expect(result.objectiveProbability).toEqual(reference.objectiveProbability);
    expect(result.objectiveProbability.value).toBe(1);
    const compiled = access.compileSourceBoundTurnAccessV2(basic, input, rules);
    expect(
      [...compiled.actionDetails.values()].some((action) => action.kind === "deterministic-suffix"),
    ).toBe(true);
  });
  it("keeps incompatible mana choices as distinct witnessed suffix actions", () => {
    const selected = (Object.values(fixture.cases) as unknown as Basic[]).filter((value) =>
      ["Lotus Petal", "Island"].includes(value.cardFacts[0].name),
    );
    const changed: Basic = {
      cardFacts: selected.flatMap((value) => value.cardFacts),
      intrinsicCapabilities: {
        cards: selected.flatMap((value) => value.intrinsicCapabilities.cards),
      },
    };
    const petalId =
      "instance:" + changed.cardFacts.find((card) => card.name === "Lotus Petal")!.oracleId;
    const input = { ...model(1), schemaVersion: "SourceBoundTurnAccessModel@2" };
    input.state.cards = changed.cardFacts.map((card) => ({
      physicalId: "instance:" + card.oracleId,
      oracleId: card.oracleId,
    }));
    input.state.hand = [petalId];
    input.state.library = [id("Island")];
    input.manaSources = [{ physicalId: petalId, faceIndex: 0 }];
    input.events = ["U", "B"].map((color) => ({
      eventId: color,
      slots: [{ zone: "hand", physicalIds: [id("Island")] }],
      manaCosts: ["{" + color + "}"],
    }));
    input.objectiveEventIds = ["U", "B"];
    const result = access.analyzeSourceBoundTurnAccessV2(changed, input, rules);
    expect(result.objectiveProbability.value).toBe(1);
    expect(result.routeProbabilities.reduce((sum, route) => sum + route.probability.value, 0)).toBe(
      1,
    );
    const compiled = access.compileSourceBoundTurnAccessV2(changed, input, rules);
    expect(
      compiled.graph.nodes
        .filter((node) => node.kind === "terminal")
        .every((node) => node.achievedRouteIds.length <= 1),
    ).toBe(true);
    const executor = createBoundManaExecutor({ basic: changed, ...rules });
    for (const witness of compiled.actionDetails.values()) {
      if (witness.kind !== "deterministic-suffix") continue;
      let states: ManaWindowState[] = [
        {
          ...structuredClone(input.state),
          hand: [petalId, id("Island")],
          library: [],
          knownPhysicalIds: [petalId, id("Island")],
          phase: "main",
          turn: 1,
          landsPlayedThisTurn: 0,
          permanents: {},
          drawRule: "multiplayer",
        },
      ];
      for (const step of witness.uses) {
        states = states
          .flatMap((state) => executor.execute(state, step.action).transitions)
          .filter(
            (state) =>
              state.life === step.life &&
              Object.entries(step.remainingMana).every(
                ([color, amount]) => state.mana[color as keyof typeof state.mana] === amount,
              ),
          );
        expect(states.length).toBeGreaterThan(0);
      }
      expect(
        states.every((state) => state.graveyard.includes(petalId) && !state.hand.includes(petalId)),
      ).toBe(true);
    }
  });
  it("folds deterministic resource actions up to the next observation without inspecting that draw", () => {
    const input = { ...model(3), schemaVersion: "SourceBoundTurnAccessModel@2" };
    const compiled = access.compileSourceBoundTurnAccessV2(basic, input, rules);
    expect(
      [...compiled.actionDetails.values()].some(
        (action) =>
          action.kind === "deterministic-suffix" &&
          action.uses.some((step) => step.action.kind === "begin-next-turn"),
      ),
    ).toBe(true);
    const reference = access.analyzeSourceBoundTurnAccess(
      basic,
      { ...input, schemaVersion: "SourceBoundTurnAccessModel@1" },
      rules,
    );
    expect(access.analyzeSourceBoundTurnAccessV2(basic, input, rules).objectiveProbability).toEqual(
      reference.objectiveProbability,
    );
  });
  it("does not keep an unseen library component reachable after the last possible observation", () => {
    const input = { ...model(1), schemaVersion: "SourceBoundTurnAccessModel@2" };
    input.state.hand = [id("Forest")];
    input.state.library = [id("Island"), id("Birds of Paradise")];
    input.budget.maximumStates = 4;
    expect(access.analyzeSourceBoundTurnAccessV2(basic, input, rules).objectiveProbability).toEqual(
      { numerator: "1", denominator: "2", value: 0.5 },
    );
  });
  it("bounds distinct missing components by the remaining natural observations", () => {
    const input = { ...model(2), schemaVersion: "SourceBoundTurnAccessModel@2" };
    input.manaSources = [];
    input.events[0] = {
      ...input.events[0],
      manaCosts: ["{0}"],
      slots: ["Island", "Birds of Paradise"].map((name) => ({
        zone: "hand",
        physicalIds: [id(name)],
      })),
    };
    input.budget.maximumStates = 7;
    expect(access.analyzeSourceBoundTurnAccessV2(basic, input, rules).objectiveProbability).toEqual(
      { numerator: "1", denominator: "3", value: 1 / 3 },
    );
  });
  it("preserves a shared pool when one existing card and one future card can fill its distinct slots", () => {
    const input = { ...model(2), schemaVersion: "SourceBoundTurnAccessModel@2" };
    input.manaSources = [];
    input.state.hand = [id("Island")];
    input.state.library = [id("Forest"), id("Birds of Paradise")];
    input.events[0] = {
      ...input.events[0],
      manaCosts: ["{0}"],
      slots: [0, 1].map(() => ({
        zone: "hand",
        physicalIds: [id("Island"), id("Birds of Paradise")],
      })),
    };
    expect(
      access.analyzeSourceBoundTurnAccessV2(basic, input, rules).objectiveProbability.value,
    ).toBe(1);
  });
  it("omits a dominated phase boundary when an unused free land play is harmless to every event", () => {
    const input = { ...model(3), schemaVersion: "SourceBoundTurnAccessModel@2" };
    input.state.hand = [id("Island")];
    input.state.library = [id("Forest"), id("Birds of Paradise")];
    const compiled = access.compileSourceBoundTurnAccessV2(basic, input, rules);
    const boundaries = [...compiled.actionDetails.values()].filter(
      (action) =>
        action.kind === "deterministic-suffix" &&
        action.uses.some((step) => step.action.kind === "begin-next-turn"),
    );
    expect(boundaries.length).toBeGreaterThan(0);
    expect(
      boundaries.every(
        (action) =>
          action.kind === "deterministic-suffix" &&
          action.uses.some(
            (step) =>
              step.action.kind === "deploy" &&
              [id("Island"), id("Forest")].includes(step.action.physicalId),
          ),
      ),
    ).toBe(true);
    expect(access.analyzeSourceBoundTurnAccessV2(basic, input, rules).objectiveProbability).toEqual(
      access.analyzeSourceBoundTurnAccess(
        basic,
        { ...input, schemaVersion: "SourceBoundTurnAccessModel@1" },
        rules,
      ).objectiveProbability,
    );
  });
  it("deploys a harmless zero-cost mana permanent before the next-turn boundary", () => {
    const selected = (Object.values(fixture.cases) as unknown as Basic[]).filter((value) =>
      ["Lotus Petal", "Island", "Forest"].includes(value.cardFacts[0].name),
    );
    const changed: Basic = {
      cardFacts: selected.flatMap((value) => value.cardFacts),
      intrinsicCapabilities: {
        cards: selected.flatMap((value) => value.intrinsicCapabilities.cards),
      },
    };
    const petalId =
      "instance:" + changed.cardFacts.find((card) => card.name === "Lotus Petal")!.oracleId;
    const input = { ...model(2), schemaVersion: "SourceBoundTurnAccessModel@2" };
    input.state.cards = changed.cardFacts.map((card) => ({
      physicalId: "instance:" + card.oracleId,
      oracleId: card.oracleId,
    }));
    input.state.hand = [petalId];
    input.state.library = [id("Island"), id("Forest")];
    input.manaSources = [{ physicalId: petalId, faceIndex: 0 }];
    input.events = [
      {
        eventId: "island-and-color",
        slots: [id("Island"), id("Forest")].map((physicalId) => ({
          zone: "hand",
          physicalIds: [physicalId],
        })),
        manaCosts: ["{U}"],
      },
    ];
    input.objectiveEventIds = ["island-and-color"];
    const compiled = access.compileSourceBoundTurnAccessV2(changed, input, rules);
    const boundaries = [...compiled.actionDetails.values()].filter(
      (action) =>
        action.kind === "deterministic-suffix" &&
        action.uses.some((step) => step.action.kind === "begin-next-turn"),
    );
    expect(boundaries.length).toBeGreaterThan(0);
    expect(
      boundaries.every(
        (action) =>
          action.kind === "deterministic-suffix" &&
          action.uses.some(
            (step) => step.action.kind === "deploy" && step.action.physicalId === petalId,
          ),
      ),
    ).toBe(true);
  });
  it("does not force a free source out of a required hand slot", () => {
    const selected = (Object.values(fixture.cases) as unknown as Basic[]).filter((value) =>
      ["Lotus Petal", "Island", "Forest"].includes(value.cardFacts[0].name),
    );
    const changed: Basic = {
      cardFacts: selected.flatMap((value) => value.cardFacts),
      intrinsicCapabilities: {
        cards: selected.flatMap((value) => value.intrinsicCapabilities.cards),
      },
    };
    const petalId =
      "instance:" + changed.cardFacts.find((card) => card.name === "Lotus Petal")!.oracleId;
    const input = { ...model(2), schemaVersion: "SourceBoundTurnAccessModel@2" };
    input.state.cards = changed.cardFacts.map((card) => ({
      physicalId: "instance:" + card.oracleId,
      oracleId: card.oracleId,
    }));
    input.state.hand = [petalId];
    input.state.library = [id("Island"), id("Forest")];
    input.manaSources = [{ physicalId: petalId, faceIndex: 0 }];
    input.events = [
      {
        eventId: "two-hand-slots",
        slots: [petalId, id("Island")].map((physicalId) => ({
          zone: "hand",
          physicalIds: [physicalId],
        })),
        manaCosts: ["{0}"],
      },
    ];
    input.objectiveEventIds = ["two-hand-slots"];
    expect(
      access.analyzeSourceBoundTurnAccessV2(changed, input, rules).objectiveProbability.value,
    ).toBe(1);
  });
  it("discards inert filler before a useful component when no supported action can use the filler", () => {
    const changed = structuredClone(basic),
      input = { ...model(3), schemaVersion: "SourceBoundTurnAccessModel@2" };
    const island = changed.cardFacts.find((card) => card.name === "Island")!;
    island.quantity = 9;
    const islands = [
      id("Island"),
      ...Array.from({ length: 8 }, (_, index) => "inert-island-" + index),
    ];
    input.state.cards = [
      ...islands.map((physicalId) => ({ physicalId, oracleId: island.oracleId })),
      ...input.state.cards.filter((card) => card.oracleId !== island.oracleId),
    ];
    input.state.hand = [id("Birds of Paradise"), ...islands.slice(0, 5)];
    input.state.library = [id("Forest"), ...islands.slice(5)];
    input.manaSources = [];
    input.events[0] = {
      ...input.events[0],
      manaCosts: ["{0}"],
      slots: ["Birds of Paradise", "Forest"].map((name) => ({
        zone: "hand",
        physicalIds: [id(name)],
      })),
    };
    const compiled = access.compileSourceBoundTurnAccessV2(changed, input, rules);
    const discards = [...compiled.actionDetails.values()].flatMap((action) =>
      action.kind === "deterministic-suffix"
        ? action.uses.flatMap((step) =>
            step.action.kind === "begin-next-turn" ? step.action.discardPhysicalIds : [],
          )
        : [],
    );
    expect(discards.length).toBeGreaterThan(0);
    expect(discards).not.toContain(id("Birds of Paradise"));
    expect(
      access.analyzeSourceBoundTurnAccessV2(changed, input, rules).objectiveProbability,
    ).toEqual({ numerator: "3", denominator: "5", value: 0.6 });
  });
  it("retains the better persistent resource frame when a renewable payment has no future cost", () => {
    const selected = (Object.values(fixture.cases) as unknown as Basic[]).filter((value) =>
      ["Sol Ring", "Island", "Forest", "Birds of Paradise"].includes(value.cardFacts[0].name),
    );
    const changed: Basic = structuredClone({
      cardFacts: selected.flatMap((value) => value.cardFacts),
      intrinsicCapabilities: {
        cards: selected.flatMap((value) => value.intrinsicCapabilities.cards),
      },
    });
    const ringId =
      "instance:" + changed.cardFacts.find((card) => card.name === "Sol Ring")!.oracleId;
    const input = { ...model(2), schemaVersion: "SourceBoundTurnAccessModel@2" };
    changed.cardFacts.find((card) => card.name === "Island")!.quantity = 2;
    input.state.cards = changed.cardFacts.map((card) => ({
      physicalId: "instance:" + card.oracleId,
      oracleId: card.oracleId,
    }));
    input.state.cards.push({
      physicalId: "later-island",
      oracleId: changed.cardFacts.find((card) => card.name === "Island")!.oracleId,
    });
    input.state.hand = [ringId, id("Island"), id("Forest")];
    input.state.library = [id("Birds of Paradise"), "later-island"];
    input.manaSources = input.state.cards
      .filter((card) => card.physicalId !== id("Birds of Paradise"))
      .map((card) => ({ physicalId: card.physicalId, faceIndex: 0 }));
    input.events[0].manaCosts = ["{2}{G}"];
    const compiled = access.compileSourceBoundTurnAccessV2(changed, input, rules);
    const boundaries = [...compiled.actionDetails.values()].filter(
      (action) =>
        action.kind === "deterministic-suffix" &&
        action.uses.some((step) => step.action.kind === "begin-next-turn"),
    );
    expect(boundaries.length).toBeGreaterThan(0);
    expect(
      boundaries.every(
        (action) =>
          action.kind === "deterministic-suffix" &&
          action.uses.some(
            (step) => step.action.kind === "deploy" && step.action.physicalId === ringId,
          ),
      ),
    ).toBe(true);
    expect(
      access.analyzeSourceBoundTurnAccessV2(changed, input, rules).objectiveProbability.value,
    ).toBe(1);
  });
  it("preserves a real tradeoff when deploying a source consumes another finite source", () => {
    const selected = (Object.values(fixture.cases) as unknown as Basic[]).filter((value) =>
      ["Sol Ring", "Lotus Petal", "Island", "Forest"].includes(value.cardFacts[0].name),
    );
    const changed: Basic = {
      cardFacts: selected.flatMap((value) => value.cardFacts),
      intrinsicCapabilities: {
        cards: selected.flatMap((value) => value.intrinsicCapabilities.cards),
      },
    };
    const physical = (name: string) =>
      "instance:" + changed.cardFacts.find((card) => card.name === name)!.oracleId;
    const ringId = physical("Sol Ring"),
      petalId = physical("Lotus Petal");
    const input = { ...model(2), schemaVersion: "SourceBoundTurnAccessModel@2" };
    input.state.cards = changed.cardFacts.map((card) => ({
      physicalId: "instance:" + card.oracleId,
      oracleId: card.oracleId,
    }));
    input.state.hand = [ringId, petalId];
    input.state.library = [id("Island"), id("Forest")];
    input.manaSources = [ringId, petalId].map((physicalId) => ({ physicalId, faceIndex: 0 }));
    input.events = [
      {
        eventId: "blue-payment",
        slots: [id("Island"), id("Forest")].map((physicalId) => ({
          zone: "hand",
          physicalIds: [physicalId],
        })),
        manaCosts: ["{U}"],
      },
    ];
    input.objectiveEventIds = ["blue-payment"];
    const compiled = access.compileSourceBoundTurnAccessV2(changed, input, rules);
    const boundaries = [...compiled.actionDetails.values()].filter(
      (action) =>
        action.kind === "deterministic-suffix" &&
        action.uses.some((step) => step.action.kind === "begin-next-turn"),
    );
    const deploysRing = boundaries.map(
      (action) =>
        action.kind === "deterministic-suffix" &&
        action.uses.some(
          (step) => step.action.kind === "deploy" && step.action.physicalId === ringId,
        ),
    );
    expect(deploysRing).toContain(true);
    expect(deploysRing).toContain(false);
    expect(
      access.analyzeSourceBoundTurnAccessV2(changed, input, rules).objectiveProbability.value,
    ).toBe(1);
  });
  it("reuses only the resource closure while keeping each future draw distribution separate", () => {
    const changed = structuredClone(basic),
      input = { ...model(4), schemaVersion: "SourceBoundTurnAccessModel@2" };
    const island = changed.cardFacts.find((card) => card.name === "Island")!;
    island.quantity = 5;
    const islands = [
      id("Island"),
      ...Array.from({ length: 4 }, (_, index) => "closure-filler-" + index),
    ];
    input.state.cards = [
      ...input.state.cards.filter((card) => card.oracleId !== island.oracleId),
      ...islands.map((physicalId) => ({ physicalId, oracleId: island.oracleId })),
    ];
    input.state.hand = [id("Forest")];
    input.state.library = [id("Birds of Paradise"), ...islands];
    input.manaSources = [{ physicalId: id("Forest"), faceIndex: 0 }];
    const compiled = access.compileSourceBoundTurnAccessV2(changed, input, rules);
    expect(compiled).toHaveProperty("resourceClosureCache");
    expect(
      (compiled as typeof compiled & { resourceClosureCache: { hits: number } })
        .resourceClosureCache.hits,
    ).toBeGreaterThan(0);
    expect(
      access.analyzeSourceBoundTurnAccessV2(changed, input, rules).objectiveProbability,
    ).toEqual({ numerator: "2", denominator: "3", value: 2 / 3 });
  });
  it("reserves a separate observation for a required color source outside the component pool", () => {
    const input = { ...model(1), schemaVersion: "SourceBoundTurnAccessModel@2" };
    input.manaSources = input.manaSources.filter(
      (source) => source.physicalId !== id("Birds of Paradise"),
    );
    input.budget.maximumStates = 2;
    expect(
      access.analyzeSourceBoundTurnAccessV2(basic, input, rules).objectiveProbability.value,
    ).toBe(0);
  });
  it("does not count a shared component/source acquisition twice", () => {
    const input = { ...model(2), schemaVersion: "SourceBoundTurnAccessModel@2" };
    input.manaSources = [{ physicalId: id("Forest"), faceIndex: 0 }];
    input.events = [
      {
        eventId: "forest-in-play",
        slots: [{ zone: "battlefield", physicalIds: [id("Forest")] }],
        manaCosts: ["{G}"],
      },
    ];
    input.objectiveEventIds = ["forest-in-play"];
    expect(access.analyzeSourceBoundTurnAccessV2(basic, input, rules).objectiveProbability).toEqual(
      { numerator: "2", denominator: "3", value: 2 / 3 },
    );
  });
  it("does not bootstrap a ritual from the mana that its own casting cost still requires", () => {
    const selected = (Object.values(fixture.cases) as unknown as Basic[]).filter((value) =>
      ["Dark Ritual", "Island", "Forest", "Birds of Paradise"].includes(value.cardFacts[0].name),
    );
    const changed: Basic = {
      cardFacts: selected.flatMap((value) => value.cardFacts),
      intrinsicCapabilities: {
        cards: selected.flatMap((value) => value.intrinsicCapabilities.cards),
      },
    };
    const ritualId =
      "instance:" + changed.cardFacts.find((card) => card.name === "Dark Ritual")!.oracleId;
    const input = { ...model(1), schemaVersion: "SourceBoundTurnAccessModel@2" };
    input.state.cards = changed.cardFacts.map((card) => ({
      physicalId: "instance:" + card.oracleId,
      oracleId: card.oracleId,
    }));
    input.state.hand = [ritualId, id("Birds of Paradise")];
    input.state.library = [id("Island"), id("Forest")];
    input.manaSources = [{ physicalId: ritualId, faceIndex: 0 }];
    input.events[0].manaCosts = ["{B}"];
    input.budget.maximumStates = 2;
    expect(
      access.analyzeSourceBoundTurnAccessV2(changed, input, rules).objectiveProbability.value,
    ).toBe(0);
  });
  it("allows a ritual once an independent source can pay its startup color", () => {
    const selected = (Object.values(fixture.cases) as unknown as Basic[]).filter((value) =>
      ["Dark Ritual", "Lotus Petal", "Island", "Birds of Paradise"].includes(
        value.cardFacts[0].name,
      ),
    );
    const changed: Basic = {
      cardFacts: selected.flatMap((value) => value.cardFacts),
      intrinsicCapabilities: {
        cards: selected.flatMap((value) => value.intrinsicCapabilities.cards),
      },
    };
    const physical = (name: string) =>
      "instance:" + changed.cardFacts.find((card) => card.name === name)!.oracleId;
    const ritualId = physical("Dark Ritual"),
      petalId = physical("Lotus Petal");
    const input = { ...model(1), schemaVersion: "SourceBoundTurnAccessModel@2" };
    input.state.cards = changed.cardFacts.map((card) => ({
      physicalId: "instance:" + card.oracleId,
      oracleId: card.oracleId,
    }));
    input.state.hand = [ritualId, petalId, id("Birds of Paradise")];
    input.state.library = [id("Island")];
    input.manaSources = [ritualId, petalId].map((physicalId) => ({ physicalId, faceIndex: 0 }));
    input.events[0].manaCosts = ["{B}{B}"];
    expect(
      access.analyzeSourceBoundTurnAccessV2(changed, input, rules).objectiveProbability.value,
    ).toBe(1);
  });
  it("stops future expansion when a legal local sequence already guarantees the objective", () => {
    const changed = structuredClone(basic),
      input = { ...model(3), schemaVersion: "SourceBoundTurnAccessModel@2" };
    const island = changed.cardFacts.find((card) => card.name === "Island")!;
    island.quantity = 2;
    input.state.cards.push({ physicalId: "unneeded-future-island", oracleId: island.oracleId });
    input.state.hand = [id("Forest"), id("Birds of Paradise")];
    input.state.library = [id("Island"), "unneeded-future-island"];
    input.manaSources = [{ physicalId: id("Forest"), faceIndex: 0 }];
    input.budget.maximumStates = 4;
    const compiled = access.compileSourceBoundTurnAccessV2(changed, input, rules);
    expect(
      [...compiled.actionDetails.values()].every(
        (action) =>
          action.kind !== "deterministic-suffix" ||
          action.uses.every((step) => step.action.kind !== "begin-next-turn"),
      ),
    ).toBe(true);
    expect(
      access.analyzeSourceBoundTurnAccessV2(changed, input, rules).objectiveProbability.value,
    ).toBe(1);
  });
  it("sums chance weights only when the complete successor node is identical", () => {
    const input = { ...model(1), schemaVersion: "SourceBoundTurnAccessModel@2" };
    const compiled = access.compileSourceBoundTurnAccessV2(basic, input, rules);
    for (const node of compiled.graph.nodes)
      if (node.kind === "chance") {
        expect(node.outcomes.length).toBe(
          new Set(node.outcomes.map((outcome) => outcome.target)).size,
        );
      }
    expect(
      access.analyzeSourceBoundTurnAccessV2(basic, input, rules).objectiveProbability.value,
    ).toBe(0);
  });
  it("can measure a zero-budget hand event with no declared mana sources", () => {
    const input = model(1);
    input.manaSources = [];
    input.events[0].manaCosts = ["{0}"];
    expect(
      access.analyzeSourceBoundTurnAccess(basic, input, rules).objectiveProbability.value,
    ).toBeCloseTo(1 / 3);
  });
  it("requires component and payable color in the same draw history", () => {
    expect(access).toHaveProperty("analyzeSourceBoundTurnAccess");
    const result = access.analyzeSourceBoundTurnAccess(basic, model(), rules);
    expect(result.objectiveProbability).toEqual({ numerator: "1", denominator: "3", value: 1 / 3 });
    expect(result.scope).toBe("source-bound-access-and-payment-by-turn");
    expect(result.compilerVersion).toBe("SourceBoundTurnAccessCompiler@1");
    expect(
      access.analyzeSourceBoundTurnAccess(basic, model(1), rules).objectiveProbability.value,
    ).toBe(0);
  });
  it("never uses future draw order to choose deployment or mana color", () => {
    const input = model(),
      reverse = structuredClone(input);
    reverse.state.library.reverse();
    const a = access.compileSourceBoundTurnAccess(basic, input, rules),
      b = access.compileSourceBoundTurnAccess(basic, reverse, rules);
    expect(a.graph).toEqual(b.graph);
    expect([...a.observations.values()].every((observation) => !("library" in observation))).toBe(
      true,
    );
    expect([...a.actionDetails.values()].some((action) => action.kind === "mana-resource")).toBe(
      true,
    );
  });
  it("applies summoning sickness after the creature's actual deployment turn", () => {
    const input = model();
    input.events[0].slots[0].zone = "battlefield";
    input.events[0].manaCosts = ["{U}"];
    expect(
      access.analyzeSourceBoundTurnAccess(basic, input, rules).objectiveProbability.value,
    ).toBe(0);
    input.turnWindow.byTurn = 3;
    expect(
      access.analyzeSourceBoundTurnAccess(basic, input, rules).objectiveProbability.value,
    ).toBe(1);
  });
  it("groups identical land copies but cannot use one copy as two sources", () => {
    const changed = structuredClone(basic),
      input = model();
    const island = changed.cardFacts.find((card) => card.name === "Island")!;
    island.quantity++;
    input.state.cards.push({ physicalId: "second-island", oracleId: island.oracleId });
    input.state.library.push("second-island");
    input.manaSources.push({ physicalId: "second-island", faceIndex: 0 });
    input.events[0].manaCosts = ["{U}{U}"];
    expect(
      access.analyzeSourceBoundTurnAccess(changed, input, rules).objectiveProbability.value,
    ).toBe(0);
    input.turnWindow.byTurn = 3;
    const result = access.analyzeSourceBoundTurnAccess(changed, input, rules);
    expect(result.objectiveProbability.value).toBe(0.25);
    expect(result.statistics.cardClasses).toBe(3);
  });
  it("distinguishes ordinary multiplayer from the explicit duel starting-player rule", () => {
    const input = model();
    input.turnWindow.drawRule = "duel-starting-player";
    expect(
      access.analyzeSourceBoundTurnAccess(basic, input, rules).objectiveProbability.value,
    ).toBe(0);
    input.turnWindow.byTurn = 3;
    expect(
      access.analyzeSourceBoundTurnAccess(basic, input, rules).objectiveProbability.value,
    ).toBeCloseTo(1 / 3);
  });
  it("uses the same mana for a draw spell and the terminal route payment", () => {
    const selected = Object.values(drawFixture.cases) as unknown as Basic[];
    const extra = selected.filter((value) =>
      ["Brainstorm", "Ponder", "Big Score", "Frantic Search"].includes(value.cardFacts[0].name),
    );
    const changed: Basic = {
      cardFacts: [...basic.cardFacts, ...extra.flatMap((value) => value.cardFacts)],
      intrinsicCapabilities: {
        cards: [
          ...basic.intrinsicCapabilities.cards,
          ...extra.flatMap((value) => value.intrinsicCapabilities.cards),
        ],
      },
    };
    const physical = (name: string) =>
      "instance:" + changed.cardFacts.find((card) => card.name === name)!.oracleId;
    const brainstorm = changed.intrinsicCapabilities.cards.find(
      (card) =>
        card.oracleId === changed.cardFacts.find((fact) => fact.name === "Brainstorm")!.oracleId,
    )!;
    const input = {
      ...model(1),
      sources: [
        { physicalId: physical("Brainstorm"), definitionId: brainstorm.abilities[0].definitionId },
      ],
    };
    input.state.cards = changed.cardFacts.map((card) => ({
      physicalId: physical(card.name),
      oracleId: card.oracleId,
    }));
    input.state.hand = [physical("Island"), physical("Brainstorm")];
    input.state.library = changed.cardFacts
      .filter((card) => !["Island", "Brainstorm"].includes(card.name))
      .map((card) => physical(card.name));
    input.events[0].manaCosts = ["{0}"];
    expect(
      access.analyzeSourceBoundTurnAccess(changed, input, rules).objectiveProbability.value,
    ).toBe(0.8);
    expect(
      access.analyzeSourceBoundTurnAccessV2(
        changed,
        { ...input, schemaVersion: "SourceBoundTurnAccessModel@2" },
        rules,
      ).objectiveProbability.value,
    ).toBe(0.8);
    expect(
      [
        ...access
          .compileSourceBoundTurnAccessV2(
            changed,
            { ...input, schemaVersion: "SourceBoundTurnAccessModel@2" },
            rules,
          )
          .actionDetails.values(),
      ].every((action) => action.kind !== "deterministic-suffix"),
    ).toBe(true);
    input.events[0].manaCosts = ["{U}"];
    expect(
      access.analyzeSourceBoundTurnAccess(changed, input, rules).objectiveProbability.value,
    ).toBe(0.2);
    expect(
      access.analyzeSourceBoundTurnAccessV2(
        changed,
        { ...input, schemaVersion: "SourceBoundTurnAccessModel@2" },
        rules,
      ).objectiveProbability.value,
    ).toBe(0.2);
  });
  it("rejects supplied floating mana, undeclared sources, unsupported costs and exhausted budgets", () => {
    const input = model();
    input.state.mana.G = 1;
    expect(() => access.analyzeSourceBoundTurnAccess(basic, input, rules)).toThrow(
      /initial|resource/i,
    );
    input.state.mana.G = 0;
    input.manaSources[0].physicalId = "forged";
    expect(() => access.analyzeSourceBoundTurnAccess(basic, input, rules)).toThrow(/source/i);
    const badCost = model();
    badCost.events[0].manaCosts = ["{X}"];
    expect(() => access.analyzeSourceBoundTurnAccess(basic, badCost, rules)).toThrow(
      /cost|payment/i,
    );
    const small = model();
    small.budget.maximumStates = 1;
    expect(() => access.analyzeSourceBoundTurnAccess(basic, small, rules)).toThrow(/budget/i);
  });
  it("bounds irrelevant mana actions without enlarging the declared graph budget", () => {
    const changed = structuredClone(basic),
      input = model(10);
    const island = changed.cardFacts.find((card) => card.name === "Island")!;
    island.quantity = 97;
    for (let index = 1; index < 97; index++) {
      const physicalId = "synthetic-island-" + index;
      input.state.cards.push({ physicalId, oracleId: island.oracleId });
      input.state.library.push(physicalId);
      input.manaSources.push({ physicalId, faceIndex: 0 });
    }
    input.naturalDraws = 7;
    const result = access.analyzeSourceBoundTurnAccess(changed, input, rules);
    expect(result.objectiveProbability).toEqual({
      numerator: "136",
      denominator: "4851",
      value: 136 / 4851,
    });
    expect(result.statistics.states).toBeLessThan(input.budget.maximumStates);
    expect(result.statistics.cardClasses).toBe(3);
  }, 20000);
  it("retains bounded allocation diagnostics when an exact graph exceeds its declared capacity", () => {
    const input = { ...model(3), schemaVersion: "SourceBoundTurnAccessModel@2" };
    input.budget.maximumStates = 2;
    let caught: unknown;
    try {
      access.compileSourceBoundTurnAccessV2(basic, input, rules);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(access.SourceBoundAccessError);
    expect(caught).toHaveProperty("diagnostics.resource", "states");
    expect(caught).toHaveProperty("diagnostics.allocatedStates", 2);
    const diagnostic = (
      caught as Error & { diagnostics: { stageAllocations: Record<string, number> } }
    ).diagnostics;
    expect(Object.values(diagnostic.stageAllocations).reduce((sum, value) => sum + value, 0)).toBe(
      2,
    );
  });
  it("retains a sacrifice that establishes a required graveyard slot even when its mana is unnecessary", () => {
    const cases = Object.values(fixture.cases) as unknown as Basic[];
    const selected = cases.filter((value) =>
      ["Lotus Petal", "Island"].includes(value.cardFacts[0].name),
    );
    const changed: Basic = {
      cardFacts: selected.flatMap((value) => value.cardFacts),
      intrinsicCapabilities: {
        cards: selected.flatMap((value) => value.intrinsicCapabilities.cards),
      },
    };
    const petal = changed.cardFacts.find((card) => card.name === "Lotus Petal")!;
    const input = model(1);
    input.state.cards = changed.cardFacts.map((card) => ({
      physicalId: "instance:" + card.oracleId,
      oracleId: card.oracleId,
    }));
    const petalId = "instance:" + petal.oracleId;
    input.state.hand = [petalId];
    input.state.library = [id("Island")];
    input.manaSources = input.state.cards.map((card) => ({
      physicalId: card.physicalId,
      faceIndex: 0,
    }));
    input.events[0] = {
      ...input.events[0],
      slots: [{ zone: "graveyard", physicalIds: [petalId] }],
      manaCosts: ["{0}"],
    };
    expect(
      access.analyzeSourceBoundTurnAccess(changed, input, rules).objectiveProbability.value,
    ).toBe(1);
    expect(
      access.analyzeSourceBoundTurnAccessV2(
        changed,
        { ...input, schemaVersion: "SourceBoundTurnAccessModel@2" },
        rules,
      ).objectiveProbability.value,
    ).toBe(1);
  });
});
