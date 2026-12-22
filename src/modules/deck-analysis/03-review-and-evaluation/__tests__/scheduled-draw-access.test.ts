import * as readiness from "../feasibility/d14-readiness-evaluation";
import readinessFixture from "../__fixtures__/readiness-window-fixture.json";
import { describe, expect, it } from "vitest";
import * as scheduled from "../access/scheduled-draw-access";
import fixture from "../__fixtures__/scheduled-draw-fixture.json";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { validatePhysicalAccessState } from "../access/access-window";
import type { ManaWindowState } from "../access/mana-window";
import { createBoundManaExecutor } from "../access/mana-window";
import * as source from "../access/source-bound-access";
import {
  createPinnedRulesReference,
  createWorkspaceArtifactReader,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
import { solveSourceBoundDecision } from "@/lib/analysis-feasibility/finite-decision";
import { assertPlayerSafeProjection } from "../handoff";
type Basic = Parameters<typeof scheduled.compileBoundScheduledDrawProgram>[0];
const all = fixture.basic as unknown as Basic;
function subset(names: string[]) {
  const facts = all.cardFacts.filter((f) => names.includes(f.name)),
    ids = new Set(facts.map((f) => f.oracleId));
  return {
    cardFacts: facts,
    intrinsicCapabilities: {
      cards: all.intrinsicCapabilities.cards.filter((c) => ids.has(c.oracleId)),
    },
  };
}
function ref(name: string, b = all) {
  const f = b.cardFacts.find((f) => f.name === name)!,
    c = b.intrinsicCapabilities.cards.find((c) => c.oracleId === f.oracleId)!;
  return { oracleId: f.oracleId, definitionId: c.abilities[0].definitionId };
}
function compile(name: string, b = all) {
  expect(scheduled).toHaveProperty("compileBoundScheduledDrawProgram");
  return Reflect.get(scheduled, "compileBoundScheduledDrawProgram")(b, ref(name, b));
}
function program(name: string, b = all) {
  const result = compile(name, b);
  if (!result.supported) throw Error(result.reason);
  return result.program;
}
function api(name: string, b: Basic) {
  expect(scheduled).toHaveProperty("createBoundScheduledDrawExecutor");
  return Reflect.get(scheduled, "createBoundScheduledDrawExecutor")(b, [ref(name, b)]);
}
function state(name: string, b: Basic): ManaWindowState {
  const cards = b.cardFacts.map((f, i) => ({ physicalId: "scheduled:" + i, oracleId: f.oracleId })),
    source = cards.find((c) => c.oracleId === ref(name, b).oracleId)!.physicalId;
  return {
    cards,
    hand: [source],
    library: cards.filter((c) => c.physicalId !== source).map((c) => c.physicalId),
    battlefield: [],
    graveyard: [],
    exile: [],
    command: [],
    knownPhysicalIds: [source],
    phase: "main",
    life: 40,
    mana: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
    turn: 2,
    landsPlayedThisTurn: 0,
    permanents: {},
    drawRule: "multiplayer",
  };
}
describe("bound persistent scheduled draw sources", () => {
  it("binds complete upkeep, draw-step and selected first-main source modes", () => {
    const arena = program("Phyrexian Arena"),
      library = program("Sylvan Library"),
      market = program("Black Market Connections");
    expect(arena.schemaVersion).toBe("BoundScheduledDrawProgram@1");
    expect(arena.stage).toBe("upkeep");
    expect(arena.instructions.map((i: any) => i.operation)).toEqual(["draw", "lose-life"]);
    expect(library.stage).toBe("draw-step");
    expect(library.perCardProgram!.additionalDraws).toBe(2);
    expect(market.stage).toBe("first-main");
    expect(market.modal!.selectedLabel).toBe("Buy Information");
    expect(market.instructions.map((i: any) => i.count)).toEqual([1, 2]);
    expect(market.modal!.uncreditedLabels).toHaveLength(2);
  });
  it("checks declared amounts against the printed clause rather than trusting a rebound declaration", () => {
    const b = structuredClone(subset(["Phyrexian Arena"])),
      c = b.intrinsicCapabilities.cards[0],
      a = c.profile.abilities[0];
    if (!("quantities" in a)) throw Error("Missing source grammar");
    for (const q of a.quantities) if (q.kind === "constant") q.value = 2;
    for (const i of a.instructions)
      i.statement = i.statement.replace("a card", "two cards").replace("1 life", "2 life");
    c.profileHash = hash(c.profile);
    for (const binding of c.abilities)
      binding.definitionId =
        "intrinsic:" +
        hash({
          semanticKey: c.semanticKey,
          profileHash: c.profileHash,
          key: binding.key,
          pointer: binding.pointer,
        });
    expect(compile("Phyrexian Arena", b).supported).toBe(false);
  });
  it("pays the real deployment once and cannot retroactively trigger an elapsed stage", () => {
    const b = subset(["Phyrexian Arena", "Regrowth", "Dispel"]),
      initial = state("Phyrexian Arena", b),
      executor = api("Phyrexian Arena", b),
      use = { physicalId: initial.hand[0], definitionId: ref("Phyrexian Arena", b).definitionId };
    initial.mana = { W: 0, U: 0, B: 2, R: 0, G: 0, C: 1 };
    const before = hash(initial),
      deployed = executor.deploy(initial, use).transitions;
    expect(deployed).toHaveLength(1);
    expect(deployed[0].state.hand).not.toContain(use.physicalId);
    expect(deployed[0].state.battlefield).toContain(use.physicalId);
    expect(deployed[0].state.mana).toEqual({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
    expect(
      executor.beginTrigger(deployed[0].state, use, { stage: "upkeep", turn: 2 }).transitions,
    ).toHaveLength(0);
    const next = structuredClone(deployed[0].state);
    next.turn = 3;
    expect(executor.beginTrigger(next, use, { stage: "upkeep", turn: 3 }).transitions).toHaveLength(
      1,
    );
    expect(hash(initial)).toBe(before);
    validatePhysicalAccessState(b, deployed[0].state);
  });
  it("keeps actual draw and mandatory life loss in order and prevents replaying a trigger", () => {
    const b = subset(["Phyrexian Arena", "Regrowth", "Dispel"]),
      initial = state("Phyrexian Arena", b),
      executor = api("Phyrexian Arena", b),
      use = { physicalId: initial.hand[0], definitionId: ref("Phyrexian Arena", b).definitionId };
    initial.mana = { W: 0, U: 0, B: 2, R: 0, G: 0, C: 1 };
    const deployed = executor.deploy(initial, use).transitions[0].state;
    deployed.turn = 3;
    const pending = executor.beginTrigger(deployed, use, { stage: "upkeep", turn: 3 })
      .transitions[0].state;
    pending.knownPhysicalIds.push(pending.library[0]);
    expect(() => executor.applyKnownStep(pending, use, 1, { knownTopCount: 1 })).toThrow();
    const drawn = executor.applyKnownStep(pending, use, 0, { knownTopCount: 1 });
    expect(drawn.state.hand).toContain(pending.library[0]);
    expect(drawn.state.scheduledDrawHistory).toContain(pending.library[0]);
    const lost = executor.applyKnownStep(drawn.state, use, 1, { knownTopCount: 0 }),
      done = executor.finishTrigger(lost.state, use);
    expect(done.state.life).toBe(39);
    expect(
      executor.beginTrigger(done.state, use, { stage: "upkeep", turn: 3 }).transitions,
    ).toHaveLength(0);
    expect(() => executor.finishTrigger(done.state, use)).toThrow();
  });
  it("applies the draw mode loss rather than other modal fees, including a lethal loss", () => {
    const b = subset(["Black Market Connections", "Regrowth", "Dispel"]),
      initial = state("Black Market Connections", b),
      executor = api("Black Market Connections", b),
      use = {
        physicalId: initial.hand[0],
        definitionId: ref("Black Market Connections", b).definitionId,
      };
    initial.mana = { W: 0, U: 0, B: 1, R: 0, G: 0, C: 2 };
    const deployed = executor.deploy(initial, use).transitions[0].state;
    deployed.turn = 3;
    deployed.life = 1;
    const pending = executor.beginTrigger(deployed, use, { stage: "first-main", turn: 3 })
      .transitions[0].state;
    pending.knownPhysicalIds.push(pending.library[0]);
    const drawn = executor.applyKnownStep(pending, use, 0, { knownTopCount: 1 }),
      lost = executor.applyKnownStep(drawn.state, use, 1, { knownTopCount: 0 }),
      done = executor.finishTrigger(lost.state, use);
    expect(done.state.life).toBe(-1);
    expect(done.lostAfterResolution).toBe(true);
    expect(done.state.hand).toHaveLength(1);
  });
  it("resolves actual natural/upkeep draw eligibility through per-card life or return choices", () => {
    const b = subset(["Sylvan Library", "Regrowth", "Dispel", "Forest"]),
      initial = state("Sylvan Library", b),
      executor = api("Sylvan Library", b),
      use = { physicalId: initial.hand[0], definitionId: ref("Sylvan Library", b).definitionId };
    initial.mana = { W: 0, U: 0, B: 0, R: 0, G: 1, C: 1 };
    const deployed = executor.deploy(initial, use).transitions[0].state;
    deployed.turn = 3;
    const natural = deployed.library.shift()!;
    deployed.hand.push(natural);
    deployed.knownPhysicalIds.push(natural);
    deployed.scheduledDrawHistory = [natural];
    deployed.scheduledHistoryTurn = 3;
    const pending = executor.beginTrigger(deployed, use, { stage: "draw-step", turn: 3 })
      .transitions[0].state;
    pending.knownPhysicalIds.push(...pending.library);
    const result = executor.resolvePerCardChoice(pending, use, {
      knownTopCount: 2,
      choice: {
        draw: true,
        cards: [
          { physicalId: natural, action: "return-top" },
          { physicalId: pending.library[1], action: "pay-life" },
        ],
      },
    });
    expect(result.state.life).toBe(36);
    expect(result.state.hand).toHaveLength(2);
    expect(result.state.library).toEqual([natural]);
    expect(result.knownTopCount).toBe(1);
    expect(executor.finishTrigger(result.state, use).lostAfterResolution).toBe(false);
  });
});

const reader = createWorkspaceArtifactReader(process.cwd()),
  rules = {
    reader,
    reference: createPinnedRulesReference({
      reader,
      manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
    }).reference,
    sourcePolicy: "BoundManaSourcePolicy@3" as const,
  };
function model(name: string, byTurn = 3, life = 40) {
  const b = structuredClone(all),
    land = name === "Sylvan Library" ? "Forest" : "Swamp";
  b.cardFacts = b.cardFacts.filter((f) =>
    [
      name,
      land,
      "Sol Ring",
      "Regrowth",
      "Dispel",
      "Island",
      ...(land === "Swamp" ? ["Forest"] : ["Swamp"]),
    ].includes(f.name),
  );
  b.cardFacts.find((f) => f.name === land)!.quantity = 2;
  const ids = new Set(b.cardFacts.map((f) => f.oracleId));
  b.intrinsicCapabilities.cards = b.intrinsicCapabilities.cards.filter((c) => ids.has(c.oracleId));
  const cards = b.cardFacts.flatMap((f) =>
      Array.from({ length: f.quantity }, (_, i) => ({
        physicalId: "clock:" + f.oracleId + ":" + i,
        oracleId: f.oracleId,
      })),
    ),
    named = (n: string) =>
      cards
        .filter((c) => c.oracleId === b.cardFacts.find((f) => f.name === n)!.oracleId)
        .map((c) => c.physicalId),
    hand = [
      ...named(name),
      ...named(land),
      ...(name === "Sylvan Library" ? [] : named("Sol Ring")),
    ],
    manaSources = cards
      .filter((c) => hand.includes(c.physicalId) && !named(name).includes(c.physicalId))
      .map((c) => ({ physicalId: c.physicalId, faceIndex: 0 }));
  const input = {
    schemaVersion: "SourceBoundTurnAccessModel@21",
    knownTopCount: 0,
    naturalDraws: 0,
    state: {
      cards,
      hand,
      library: cards.filter((c) => !hand.includes(c.physicalId)).map((c) => c.physicalId),
      battlefield: [],
      graveyard: [],
      exile: [],
      command: [],
      knownPhysicalIds: [...hand],
      phase: "main",
      life,
      mana: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
    },
    sources: [],
    selectionSources: [],
    selectionAccessPolicy: "BoundSelectionAccessPolicy@2",
    scheduledDrawPolicy: "BoundScheduledDrawPolicy@1",
    scheduledSources: [{ physicalId: named(name)[0], definitionId: ref(name, b).definitionId }],
    manaSources,
    permissionSources: [],
    tutorSources: [],
    permanentTutorSources: [],
    componentSources: [],
    dynamicTutorSources: [],
    additionalTutorSources: [],
    startingFrames: [],
    permanentTutorPolicy: "BoundPermanentTutorPolicy@2",
    dynamicTutorPolicy: "BoundDynamicTutorExecutionPolicy@1",
    ordinaryTutorPolicy: "BoundTutorStatePolicy@3",
    additionalTutorPolicy: "BoundAdditionalTutorPolicy@1",
    recoveryModel: "physical-bound-restoration@1",
    sharedSupportModel: "physical-cost-objects@1",
    componentModel: "source-bound-inactive-bodies@2",
    componentSupportModel: "source-bound-components-with-physical-support@1",
    policyEvaluation: "sampled-chance-demand@1",
    chanceEquivalence: "oracle-classes@1",
    events: [
      {
        eventId: "component",
        slots: [{ zone: "hand", physicalIds: named("Regrowth") }],
        manaCosts: ["{0}"],
      },
    ],
    objectiveEventIds: ["component"],
    turnWindow: { byTurn, drawRule: "multiplayer" },
    budget: {
      maximumStates: 10000,
      maximumEdges: 50000,
      maximumCompilerOperations: 1000000,
      maximumArithmeticOperations: 1000000,
      maximumIntegerBits: 4096,
    },
  };
  return { basic: { ...b, snapshot: { contentHash: hash(b.cardFacts) } }, input, named };
}
function fixed(
  create: ReturnType<typeof source.createSourceBoundTurnAccessModalSelectionKernelFactory>,
) {
  const model = create(),
    queue = [model.root],
    nodes = new Map();
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    if (nodes.has(id)) continue;
    const raw = model.getNode(id),
      node =
        raw.kind === "decision"
          ? {
              ...raw,
              actions: raw.actions.filter(
                (a) => a.actionId === model.selectAction(id, raw.actions),
              ),
            }
          : raw;
    nodes.set(id, node);
    queue.push(
      ...(node.kind === "chance"
        ? node.outcomes.map((e) => e.target)
        : node.kind === "decision"
          ? node.actions.map((e) => e.target)
          : []),
    );
  }
  return solveSourceBoundDecision({
    schemaVersion: "FiniteObservedDecision@2",
    origin: "source-bound-compiler",
    semantics: "observed-state-chance-dag",
    compilerVersion: "scheduled-kernel-unit@1",
    compilerInputHash: model.modelHash,
    programHashes: model.programHashes,
    root: model.root,
    routeIds: model.routeIds,
    objectiveRouteIds: model.objectiveRouteIds,
    nodes: [...nodes.values()],
    budget: {
      maximumStates: 10000,
      maximumEdges: 50000,
      maximumArithmeticOperations: 1000000,
      maximumIntegerBits: 4096,
    },
  });
}
describe("scheduled draws in the shared observed turn clock", () => {
  const make = (b: ReturnType<typeof model>["basic"], input: unknown) => {
    expect(source).toHaveProperty("createSourceBoundTurnAccessScheduledDrawKernelFactory");
    return Reflect.get(source, "createSourceBoundTurnAccessScheduledDrawKernelFactory")(
      b,
      input,
      rules,
    );
  };
  it("supports a declared passive body only under its explicit resource policy", () => {
    const b = subset(["Phyrexian Arena", "Regrowth"]),
      initial = state("Phyrexian Arena", b),
      executor = api("Phyrexian Arena", b),
      use = { physicalId: initial.hand[0], definitionId: ref("Phyrexian Arena", b).definitionId };
    initial.mana = { W: 0, U: 0, B: 2, R: 0, G: 0, C: 1 };
    const deployed = executor.deploy(initial, use).transitions[0].state,
      old = createBoundManaExecutor({ basic: b, ...rules });
    expect(old.validateBattlefield(deployed).supported).toBe(false);
    const current = Reflect.apply(createBoundManaExecutor, undefined, [
      {
        basic: b,
        ...rules,
        scheduledDrawPolicy: "BoundScheduledDrawPolicy@1",
        scheduledDrawSources: [ref("Phyrexian Arena", b)],
      },
    ]);
    expect(current.validateBattlefield(deployed).supported).toBe(true);
  });
  it("waits for the next upkeep rather than drawing when the body is deployed", () => {
    for (const [turn, expected] of [
      [2, 1 / 2],
      [3, 1],
    ] as const) {
      const { basic, input } = model("Phyrexian Arena", turn),
        before = hash(input);
      expect(fixed(make(basic, input)).objectiveProbability.value).toBeCloseTo(expected, 12);
      expect(hash(input)).toBe(before);
    }
  });
  it("runs a first-main trigger after the draw step and never retroactively on deployment", () => {
    for (const [turn, expected] of [
      [2, 1 / 2],
      [3, 1],
    ] as const) {
      const { basic, input } = model("Black Market Connections", turn);
      expect(fixed(make(basic, input)).objectiveProbability.value).toBeCloseTo(expected, 12);
    }
  });
  it("uses the natural draw plus actual per-card choices and changes joint retention with available life", () => {
    for (const [life, expected] of [
      [40, 1],
      [1, 7 / 10],
    ] as const) {
      const { basic, input, named } = model("Sylvan Library", 3, life);
      input.events[0].slots.push({ zone: "hand", physicalIds: named("Dispel") });
      expect(fixed(make(basic, input)).objectiveProbability.value).toBeCloseTo(expected, 12);
    }
  });
  it("retains the old schema rejection boundary and forbids overlapping utility roles", () => {
    const { basic, input } = model("Phyrexian Arena");
    expect(() =>
      source.createSourceBoundTurnAccessModalSelectionKernelFactory(basic, input, rules),
    ).toThrow();
    expect(() => make(basic, { ...input, selectionSources: input.scheduledSources })).toThrow();
  });
  it("does not spend the same life again for a retained component and a starting-frame payment", () => {
    for (const [life, expected] of [
      [5, 7 / 10],
      [7, 1],
    ] as const) {
      const { basic, input, named } = model("Sylvan Library", 3, life);
      input.events[0].slots.push({ zone: "hand", physicalIds: named("Dispel") });
      input.events[0].manaCosts = ["{B/P}"];
      expect(fixed(make(basic, input)).objectiveProbability.value).toBeCloseTo(expected, 12);
    }
  });
  it("keeps persistent source programs, turn histories and staged receipts private", () => {
    for (const key of [
      "scheduledSources",
      "scheduledDrawPolicy",
      "scheduledDrawHistory",
      "scheduledHistoryTurn",
      "scheduledFiredEvents",
      "scheduledDrawReceipt",
      "scheduledPhase",
    ])
      for (const value of [
        { nested: { [key]: "internal" } },
        { text: JSON.stringify({ [key]: "internal" }) },
      ])
        expect(() => assertPlayerSafeProjection(value)).toThrow();
    for (const schema of [
      "BoundScheduledDrawProgram@1",
      "BoundScheduledDrawReceipt@1",
      "BoundScheduledDrawPolicy@1",
    ])
      expect(() => assertPlayerSafeProjection({ text: schema })).toThrow();
  });
});

describe("normal readiness projection for scheduled source programs", () => {
  it("projects bound persistent programs without treating their source body as a one-shot draw", () => {
    expect(readiness).toHaveProperty("prepareD14ScheduledDrawReadiness");
    const f = structuredClone(readinessFixture),
      basic = f.basic,
      used = new Set(basic.cardFacts.map((c) => c.oracleId));
    for (const name of ["Phyrexian Arena", "Sylvan Library", "Black Market Connections"]) {
      const fact = all.cardFacts.find((c) => c.name === name)!;
      if (!used.has(fact.oracleId)) {
        basic.cardFacts.push(structuredClone(fact) as never);
        basic.intrinsicCapabilities.cards.push(
          structuredClone(
            all.intrinsicCapabilities.cards.find((c) => c.oracleId === fact.oracleId)!,
          ) as never,
        );
      }
    }
    const required = JSON.stringify([f.knownCombos, f.ledger]),
      drop = new Set(
        basic.cardFacts
          .filter(
            (c) =>
              c.zone !== "command" &&
              !required.includes(c.oracleId) &&
              !["Phyrexian Arena", "Sylvan Library", "Black Market Connections"].includes(c.name),
          )
          .slice(-3)
          .map((c) => c.oracleId),
      );
    basic.cardFacts = basic.cardFacts.filter((c) => !drop.has(c.oracleId));
    basic.intrinsicCapabilities.cards = basic.intrinsicCapabilities.cards.filter(
      (c) => !drop.has(c.oracleId),
    );
    const request = {
      basic,
      ledger: f.ledger,
      reference: rules.reference,
      knownComboInput: {
        schemaVersion: "KnownComboWindowInput@1",
        snapshotHash: basic.snapshot.contentHash,
        cardFactsHash: hash(basic.cardFacts),
        sourceHandoffHash: f.sourceHandoffHash,
        evaluationMode: f.knownCombos.evaluationMode,
        retrieval: f.knownCombos.retrieval,
        routeGroups: f.knownCombos.routeGroups,
      },
      turns: [3],
      openingDraws: 7,
    };
    const setup = Reflect.get(readiness, "prepareD14ScheduledDrawReadiness")(
      request as unknown as readiness.D14ReadinessRequest,
      reader,
    );
    for (const name of ["Phyrexian Arena", "Sylvan Library", "Black Market Connections"]) {
      const id = basic.cardFacts.find((c) => c.name === name)!.oracleId,
        selected = setup.scheduledSources.filter(
          (c: { physicalId: string }) =>
            setup.cards.find((p: { physicalId: string }) => p.physicalId === c.physicalId)!
              .oracleId === id,
        );
      expect(selected).toHaveLength(1);
      expect(
        setup.sources.some((c: { physicalId: string }) => c.physicalId === selected[0].physicalId),
      ).toBe(false);
      expect(
        setup.actionCatalog.some(
          (c: { oracleId: string; useId: string; selectedForExecution: boolean }) =>
            c.oracleId === id && c.useId.startsWith("scheduled:") && c.selectedForExecution,
        ),
      ).toBe(true);
    }
  });
});
