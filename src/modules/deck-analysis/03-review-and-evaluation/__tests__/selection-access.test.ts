import { describe, expect, it } from "vitest";
import * as selection from "../access/selection-access";
import * as modalSelection from "../access/modal-selection-access";
import { compileBoundAccessProgram, validatePhysicalAccessState } from "../access/access-window";
import fixture from "../__fixtures__/selection-access-fixture.json";
import manaSourceFixture from "../__fixtures__/mana-source-fixture.json";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import * as source from "../access/source-bound-access";
import {
  createPinnedRulesReference,
  createWorkspaceArtifactReader,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
import { solveSourceBoundDecision } from "@/lib/analysis-feasibility/finite-decision";
import { assertPlayerSafeProjection } from "../handoff";
import readinessFixture from "../__fixtures__/selection-readiness-fixture.json";
import * as readiness from "../feasibility/d14-readiness-evaluation";
import {
  d14SamplingSelectionSchema,
  d14SupportSelectionSchema,
} from "../feasibility/d14-sampled-contracts";
import { createD14SampledReadinessNode } from "../feasibility/d14-window-node";
import * as reviewWorkflow from "../workflow-v2";
import { compileWorkflow } from "@/lib/workflow/engine";
import * as reportWorkflow from "../../04-report/workflow-v2";
type Basic = Parameters<typeof compileBoundAccessProgram>[0];
const all = fixture.basic as unknown as Basic;
function only(names: string[]) {
  const ids = new Set(all.cardFacts.filter((c) => names.includes(c.name)).map((c) => c.oracleId));
  return {
    ...all,
    cardFacts: all.cardFacts.filter((c) => ids.has(c.oracleId)),
    intrinsicCapabilities: {
      ...all.intrinsicCapabilities,
      cards: all.intrinsicCapabilities.cards.filter((c) => ids.has(c.oracleId)),
    },
  };
}
function ref(name: string, basic = all) {
  const f = basic.cardFacts.find((f) => f.name === name)!,
    card = basic.intrinsicCapabilities.cards.find((c) => c.oracleId === f.oracleId)!,
    a = card.profile.abilities.find(
      (a) =>
        a.kind === "spell" &&
        "instructions" in a &&
        a.instructions.some(
          (i) => "operation" in i && ["scry", "look-select"].includes(i.operation),
        ),
    )!;
  return {
    oracleId: f.oracleId,
    definitionId: card.abilities.find((b) => b.key === a.abilityKey)!.definitionId,
  };
}
function compile(name: string, basic = all) {
  expect(selection).toHaveProperty("compileBoundSelectionAccessProgram");
  return Reflect.get(selection, "compileBoundSelectionAccessProgram")(basic, ref(name, basic));
}
function bound(name: string, basic = all) {
  const result = compile(name, basic);
  if (!result.supported) throw Error(result.reason);
  return result.program;
}
function executor(basic: Basic, name: string) {
  expect(selection).toHaveProperty("createBoundSelectionAccessExecutor");
  return Reflect.get(selection, "createBoundSelectionAccessExecutor")(basic, [ref(name, basic)]);
}
function state(
  basic: Basic,
  source: string,
  library: string[],
  mana = { W: 0, U: 1, B: 0, R: 0, G: 0, C: 0 },
) {
  const cards = basic.cardFacts.map((c, i) => ({
      physicalId: "selection:" + i,
      oracleId: c.oracleId,
    })),
    id = (name: string) =>
      cards.find((c) => c.oracleId === basic.cardFacts.find((f) => f.name === name)!.oracleId)!
        .physicalId;
  return {
    cards,
    hand: [id(source)],
    library: library.map(id),
    battlefield: [] as string[],
    graveyard: [] as string[],
    exile: [] as string[],
    command: [] as string[],
    knownPhysicalIds: [id(source)],
    phase: "main" as const,
    life: 40,
    mana,
  };
}
describe("source-bound selection and library-end knowledge", () => {
  it("compiles the complete ordered face through a separate grammar and keeps prior rejection", () => {
    for (const name of [
      "Opt",
      "Preordain",
      "Serum Visions",
      "Foresee",
      "Tamiyo's Epiphany",
      "Ponder",
      "Mystic Speculation",
    ]) {
      const before = hash(all),
        old = compileBoundAccessProgram(all, ref(name)),
        current = compile(name);
      expect(old.supported).toBe(false);
      expect(current.supported).toBe(true);
      if (!current.supported) throw Error(current.reason);
      expect(current.program.schemaVersion).toBe("BoundSelectionAccessProgram@1");
      expect(current.program.evidenceIds.length).toBeGreaterThan(0);
      expect(hash(all)).toBe(before);
    }
    expect(bound("Opt").instructions.map((i: { operation: string }) => i.operation)).toEqual([
      "scry",
      "draw",
    ]);
    expect(
      bound("Serum Visions").instructions.map((i: { operation: string }) => i.operation),
    ).toEqual(["draw", "scry"]);
    expect(bound("Ponder").instructions.map((i: { operation: string }) => i.operation)).toEqual([
      "look-order",
      "shuffle",
      "draw",
    ]);
  });
  it("pays the physical source once, bottoms a known card, and retains knowledge of the new top", () => {
    const b = only(["Preordain", "Island", "Regrowth", "Dispel"]),
      initial = state(b, "Preordain", ["Island", "Regrowth", "Dispel"]),
      api = executor(b, "Preordain"),
      definitionId = ref("Preordain", b).definitionId,
      source = initial.hand[0],
      before = hash(initial),
      begun = api.beginUse(initial, { physicalId: source, definitionId, buyback: false });
    expect(begun.transitions).toHaveLength(1);
    const paid = begun.transitions[0].state;
    expect(paid.mana.U).toBe(0);
    expect(paid.hand).not.toContain(source);
    const known = structuredClone(paid);
    known.knownPhysicalIds.push(...known.library.slice(0, 2));
    const applied = api.applyKnownStep(known, { physicalId: source, definitionId }, 0, {
      knownTopCount: 2,
      top: [known.library[1]],
      moved: [known.library[0]],
    });
    expect(applied.knownTopCount).toBe(1);
    expect(applied.state.library).toEqual([known.library[1], known.library[2], known.library[0]]);
    expect(applied.state.selectionBottomPhysicalIds).toEqual([known.library[0]]);
    const drawn = api.applyKnownStep(applied.state, { physicalId: source, definitionId }, 1, {
      knownTopCount: 1,
    });
    expect(drawn.state.hand).toContain(known.library[1]);
    expect(drawn.state.library).toEqual([known.library[2], known.library[0]]);
    const finished = api.finishUse(drawn.state, { physicalId: source, definitionId });
    expect(finished.state.graveyard).toContain(source);
    validatePhysicalAccessState(b, finished.state);
    expect(hash(initial)).toBe(before);
  });
  it("refuses duplicate or unobserved choices and does not let a bottom card become an unknown top draw", () => {
    const b = only(["Opt", "Island", "Regrowth"]),
      initial = state(b, "Opt", ["Island", "Regrowth"]),
      api = executor(b, "Opt"),
      source = initial.hand[0],
      definitionId = ref("Opt", b).definitionId,
      paid = api.beginUse(initial, { physicalId: source, definitionId, buyback: false })
        .transitions[0].state;
    expect(() =>
      api.applyKnownStep(paid, { physicalId: source, definitionId }, 0, {
        knownTopCount: 0,
        top: [],
        moved: [paid.library[0]],
      }),
    ).toThrow(/observ|known/i);
    paid.knownPhysicalIds.push(paid.library[0]);
    expect(() =>
      api.applyKnownStep(paid, { physicalId: source, definitionId }, 0, {
        knownTopCount: 1,
        top: [paid.library[0]],
        moved: [paid.library[0]],
      }),
    ).toThrow(/partition|duplicate/i);
    const bottomed = api.applyKnownStep(paid, { physicalId: source, definitionId }, 0, {
      knownTopCount: 1,
      top: [],
      moved: [paid.library[0]],
    });
    expect(bottomed.state.selectionBottomPhysicalIds).toEqual([paid.library[0]]);
    const view = api.libraryView(bottomed.state, bottomed.knownTopCount);
    expect(view.unknownPhysicalIds).toEqual([paid.library[1]]);
    expect(view.knownBottomPhysicalIds).toEqual([paid.library[0]]);
  });
  it("clears top and bottom position knowledge only when the optional shuffle is chosen", () => {
    const b = only(["Ponder", "Island", "Regrowth", "Dispel"]),
      initial = state(b, "Ponder", ["Island", "Regrowth", "Dispel"]),
      api = executor(b, "Ponder"),
      source = initial.hand[0],
      definitionId = ref("Ponder", b).definitionId,
      paid = api.beginUse(initial, { physicalId: source, definitionId, buyback: false })
        .transitions[0].state;
    paid.knownPhysicalIds.push(...paid.library);
    const ordered = api.applyKnownStep(paid, { physicalId: source, definitionId }, 0, {
      knownTopCount: 3,
      top: [...paid.library].reverse(),
      moved: [],
    });
    const kept = api.applyKnownStep(ordered.state, { physicalId: source, definitionId }, 1, {
        knownTopCount: 3,
        shuffle: false,
      }),
      shuffled = api.applyKnownStep(ordered.state, { physicalId: source, definitionId }, 1, {
        knownTopCount: 3,
        shuffle: true,
      });
    expect(kept.knownTopCount).toBe(3);
    expect(shuffled.knownTopCount).toBe(0);
    expect(api.libraryView(shuffled.state, 0).unknownPhysicalIds).toHaveLength(3);
  });
  it("retains pure scry and pays optional buyback rather than making repeated uses free", () => {
    const b = only(["Mystic Speculation", "Island", "Regrowth"]),
      initial = state(b, "Mystic Speculation", ["Island", "Regrowth"], {
        W: 0,
        U: 1,
        B: 0,
        R: 0,
        G: 0,
        C: 2,
      }),
      api = executor(b, "Mystic Speculation"),
      source = initial.hand[0],
      definitionId = ref("Mystic Speculation", b).definitionId;
    expect(bound("Mystic Speculation", b).buybackCost).toBe("{2}");
    const paid = api.beginUse(initial, { physicalId: source, definitionId, buyback: true })
      .transitions[0].state;
    expect(paid.mana).toEqual({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
    paid.knownPhysicalIds.push(...paid.library);
    const chosen = api.applyKnownStep(paid, { physicalId: source, definitionId }, 0, {
        knownTopCount: 2,
        top: paid.library,
        moved: [],
      }),
      finished = api.finishUse(chosen.state, { physicalId: source, definitionId });
    expect(finished.state.hand).toContain(source);
    expect(finished.state.graveyard).not.toContain(source);
    expect(
      api.beginUse(finished.state, { physicalId: source, definitionId, buyback: true }).transitions,
    ).toHaveLength(0);
  });
  it("keeps variable modal sources explicit and rejects detached source bindings", () => {
    const current = compile("Kozilek's Command");
    expect(current.supported).toBe(false);
    if (current.supported) throw Error("Variable source was accepted");
    expect(current.reason).toMatch(/variable|modal|operation/i);
    const bad = structuredClone(all),
      card = bad.intrinsicCapabilities.cards.find((c) => c.oracleId === ref("Opt").oracleId)!;
    card.profileHash = hash("forged");
    expect(() => compile("Opt", bad)).toThrow(/binding|profile|source/i);
  });
  it("does not skip a mandatory step, finish early, or resolve the same step twice", () => {
    const b = only(["Opt", "Island", "Regrowth"]),
      initial = state(b, "Opt", ["Island", "Regrowth"]),
      api = executor(b, "Opt"),
      source = initial.hand[0],
      definitionId = ref("Opt", b).definitionId,
      paid = api.beginUse(initial, { physicalId: source, definitionId, buyback: false })
        .transitions[0].state;
    expect(() => api.finishUse(paid, { physicalId: source, definitionId })).toThrow(
      /step|complet|order/i,
    );
    paid.knownPhysicalIds.push(...paid.library);
    expect(() =>
      api.applyKnownStep(paid, { physicalId: source, definitionId }, 1, { knownTopCount: 2 }),
    ).toThrow(/step|order/i);
    const chosen = api.applyKnownStep(paid, { physicalId: source, definitionId }, 0, {
      knownTopCount: 2,
      top: [paid.library[0]],
      moved: [],
    });
    expect(() =>
      api.applyKnownStep(chosen.state, { physicalId: source, definitionId }, 0, {
        knownTopCount: 2,
        top: [paid.library[0]],
        moved: [],
      }),
    ).toThrow(/step|order/i);
  });
  it("moves the available cards before a mandatory draw fails on the empty library", () => {
    const b = only(["Foresee", "Island"]),
      initial = state(b, "Foresee", ["Island"], { W: 0, U: 1, B: 0, R: 0, G: 0, C: 3 }),
      api = executor(b, "Foresee"),
      source = initial.hand[0],
      definitionId = ref("Foresee", b).definitionId,
      paid = api.beginUse(initial, { physicalId: source, definitionId, buyback: false })
        .transitions[0].state;
    paid.knownPhysicalIds.push(...paid.library);
    const chosen = api.applyKnownStep(paid, { physicalId: source, definitionId }, 0, {
        knownTopCount: 1,
        top: paid.library,
        moved: [],
      }),
      drawn = api.applyKnownStep(chosen.state, { physicalId: source, definitionId }, 1, {
        knownTopCount: 1,
      });
    expect(drawn.lost).toBe(true);
    expect(drawn.state.library).toHaveLength(0);
    expect(drawn.state.hand).toEqual(paid.library);
  });
  it("enumerates legal observed choices and fails a declared budget without returning a partial set", () => {
    expect(selection).toHaveProperty("enumerateBoundSelectionChoices");
    const choices = Reflect.get(selection, "enumerateBoundSelectionChoices");
    expect(choices(["one", "two"], "scry", 20)).toHaveLength(6);
    expect(choices(["one", "two"], "look-order", 20)).toHaveLength(2);
    expect(() => choices(["one", "two"], "scry", 5)).toThrow(/budget|capacity/i);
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
function sourceModel(name: string, library: string[]) {
  const b = only([name, "Island", ...library]),
    initial = state(b, name, library, { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 }),
    island = initial.cards.find(
      (c) => c.oracleId === b.cardFacts.find((f) => f.name === "Island")!.oracleId,
    )!.physicalId;
  initial.hand.push(island);
  initial.knownPhysicalIds.push(island);
  const target = initial.cards.find(
    (c) => c.oracleId === b.cardFacts.find((f) => f.name === "Regrowth")!.oracleId,
  )!.physicalId;
  return {
    basic: { ...b, snapshot: { contentHash: hash(b.cardFacts) } },
    input: {
      schemaVersion: "SourceBoundTurnAccessModel@19",
      knownTopCount: 0,
      naturalDraws: 0,
      state: initial,
      sources: [],
      selectionSources: [{ physicalId: initial.hand[0], definitionId: ref(name, b).definitionId }],
      selectionAccessPolicy: "BoundSelectionAccessPolicy@1",
      manaSources: [{ physicalId: island, faceIndex: 0 }],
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
          eventId: "target-hand",
          slots: [{ zone: "hand", physicalIds: [target] }],
          manaCosts: ["{0}"],
        },
      ],
      objectiveEventIds: ["target-hand"],
      turnWindow: { byTurn: 1, drawRule: "duel-starting-player" },
      budget: {
        maximumStates: 10000,
        maximumEdges: 50000,
        maximumCompilerOperations: 1000000,
        maximumArithmeticOperations: 1000000,
        maximumIntegerBits: 4096,
      },
    },
  };
}
function fixed(
  create: ReturnType<typeof source.createSourceBoundTurnAccessAdditionalTutorKernelFactory>,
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
    compilerVersion: "selection-kernel-unit@1",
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
describe("selection within the paid observed turn model", () => {
  it("blocks nested and serialized internal selection state in every player projection", () => {
    for (const key of [
      "selectionSources",
      "selectionAccessPolicy",
      "selectionBottomPhysicalIds",
      "selectionUseReceipts",
      "selectionResolutions",
      "knownBottom",
      "BoundSelectionAccessProgram",
      "BoundSelectionUseReceipt",
    ])
      for (const value of [
        { nested: { [key]: "internal" } },
        { text: JSON.stringify({ [key]: "internal" }) },
      ])
        expect(() => assertPlayerSafeProjection(value)).toThrow();
    for (const schema of [
      "BoundSelectionAccessProgram@1",
      "BoundSelectionUseReceipt@1",
      "BoundSelectionAccessPolicy@1",
    ])
      expect(() => assertPlayerSafeProjection({ text: schema })).toThrow();
  });
  it("matches the exact small scry-and-draw probability without drawing the bottomed card again", () => {
    expect(source).toHaveProperty("createSourceBoundTurnAccessSelectionKernelFactory");
    const { basic, input } = sourceModel("Opt", ["Regrowth", "Dispel", "Foresee"]),
      before = hash(input),
      create = Reflect.get(source, "createSourceBoundTurnAccessSelectionKernelFactory")(
        basic,
        input,
        rules,
      );
    expect(fixed(create).objectiveProbability.value).toBeCloseTo(2 / 3, 12);
    expect(hash(input)).toBe(before);
  });
  it("keeps the optional shuffle observed and matches a reorder-then-shuffle reference", () => {
    expect(source).toHaveProperty("createSourceBoundTurnAccessSelectionKernelFactory");
    const { basic, input } = sourceModel("Ponder", [
        "Regrowth",
        "Dispel",
        "Foresee",
        "Mystic Speculation",
      ]),
      create = Reflect.get(source, "createSourceBoundTurnAccessSelectionKernelFactory")(
        basic,
        input,
        rules,
      );
    expect(fixed(create).objectiveProbability.value).toBeCloseTo(13 / 16, 12);
  });
  it("retains distinct physical slots, actual payment and the previous model rejection boundary", () => {
    expect(source).toHaveProperty("createSourceBoundTurnAccessSelectionKernelFactory");
    const { basic, input } = sourceModel("Opt", ["Regrowth", "Dispel", "Foresee"]),
      make = Reflect.get(source, "createSourceBoundTurnAccessSelectionKernelFactory");
    expect(() =>
      source.createSourceBoundTurnAccessAdditionalTutorKernelFactory(basic, input, rules),
    ).toThrow();
    input.events[0].slots.push({ ...input.events[0].slots[0] });
    expect(fixed(make(basic, input, rules)).objectiveProbability.value).toBe(0);
    input.events[0].slots.pop();
    input.events[0].manaCosts = ["{U}"];
    expect(fixed(make(basic, input, rules)).objectiveProbability.value).toBe(0);
  });
  it("does not move a later selection before a mandatory draw or treat pure selection as a draw", () => {
    const make = Reflect.get(source, "createSourceBoundTurnAccessSelectionKernelFactory");
    for (const [name, expected] of [
      ["Serum Visions", 1 / 3],
      ["Preordain", 1],
      ["Mystic Speculation", 0],
    ] as const) {
      const { basic, input } = sourceModel(name, ["Regrowth", "Dispel", "Foresee"]);
      expect(fixed(make(basic, input, rules)).objectiveProbability.value).toBeCloseTo(expected, 12);
    }
  });
  it("preserves a selected top card until the next natural draw and ignores hidden suffix order", () => {
    const make = Reflect.get(source, "createSourceBoundTurnAccessSelectionKernelFactory"),
      { basic, input } = sourceModel("Mystic Speculation", ["Regrowth", "Dispel", "Foresee"]);
    input.turnWindow.byTurn = 2;
    expect(fixed(make(basic, input, rules)).objectiveProbability.value).toBe(1);
    input.state.library.reverse();
    expect(fixed(make(basic, input, rules)).objectiveProbability.value).toBe(1);
  });
});

describe("explicit selection readiness consumption", () => {
  const previous = {
    schemaVersion: "D14SamplingSelection@12",
    method: "declared-policy-sampling",
    seed: "selection-readiness-unit",
    sampleCount: 8,
    confidenceLevel: 0.95,
    intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
    manaSourcePolicy: "BoundManaSourcePolicy@3",
    permissionModel: "source-bound-shared-turn@1",
    tutorModel: "source-bound-permanent-and-spell@2",
    startingFrameModel: "source-bound-starting-frame@2",
    componentModel: "source-bound-inactive-bodies@2",
    permanentTutorPolicy: "BoundPermanentTutorPolicy@2",
    dynamicTutorPolicy: "BoundDynamicTutorExecutionPolicy@1",
    dynamicTutorModel: "bound-X-sacrifice-entry@1",
    policyEvaluation: "sampled-chance-demand@1",
    chanceClassPolicy: "supported-predicates-without-dynamic@1",
    ordinaryTutorPolicy: "BoundTutorStatePolicy@3",
    additionalTutorPolicy: "BoundAdditionalTutorPolicy@1",
    budget: { perWindowMaximumTransitions: 100000, perWindowMaximumCompilerOperations: 1000000 },
  };
  const selected = {
    ...previous,
    schemaVersion: "D14SamplingSelection@13",
    selectionAccessPolicy: "BoundSelectionAccessPolicy@1",
  };
  it("declares a separate sampling/report identity and rejects mixing old and new selections", () => {
    expect(d14SamplingSelectionSchema.safeParse(selected).success).toBe(true);
    expect(
      d14SamplingSelectionSchema.safeParse({
        ...selected,
        schemaVersion: "D14SamplingSelection@12",
      }).success,
    ).toBe(false);
    const node = createD14SampledReadinessNode({
      reader,
      reference: rules.reference,
      sampling: selected,
    });
    expect(node.manifest.version).toBe("2.50.0");
    expect(node.writes.sampledReadiness).toBe("JointFeasibilityReport@16");
    expect(
      createD14SampledReadinessNode({ reader, reference: rules.reference, sampling: previous })
        .manifest.version,
    ).toBe("2.46.0");
    expect(
      d14SupportSelectionSchema.safeParse({
        schemaVersion: "D14SupportSelection@13",
        sampling: selected,
        supportScenarios: [],
        turns: [5],
      }).success,
    ).toBe(false);
  });
  it("includes pure selection once and replaces the whole source face rather than doubling its draw clause", () => {
    expect(readiness).toHaveProperty("prepareD14SelectionReadiness");
    const request = readinessFixture.request as unknown as readiness.D14ReadinessRequest,
      before = hash(request),
      setup = Reflect.get(readiness, "prepareD14SelectionReadiness")(request, reader);
    for (const name of [
      "Foresee",
      "Tamiyo's Epiphany",
      "Serum Visions",
      "Mystic Speculation",
      "Preordain",
    ]) {
      const oracleId = request.basic.cardFacts.find((c) => c.name === name)!.oracleId,
        rows = setup.actionCatalog.filter(
          (r: { oracleId: string; selectedForExecution: boolean }) =>
            r.oracleId === oracleId && r.selectedForExecution,
        ),
        refs = setup.selectionSources.filter(
          (r: { physicalId: string }) =>
            setup.cards.find(
              (c: { physicalId: string; oracleId: string }) => c.physicalId === r.physicalId,
            )?.oracleId === oracleId,
        );
      expect(rows).toHaveLength(1);
      expect(rows[0].useId).toMatch(/^selection:/);
      expect(refs).toHaveLength(1);
      expect(
        setup.sources.some((r: { physicalId: string }) => r.physicalId === refs[0].physicalId),
      ).toBe(false);
    }
    expect(hash(request)).toBe(before);
  });
  it("requires an explicit current review workflow and binds its node versions and policies", () => {
    expect(reviewWorkflow).toHaveProperty("REVIEW_WORKFLOW_V34");
    const options = {
      roleAware: true,
      roleContext: true,
      abilityScope: true,
      modeAllocation: true,
      filteringConsumption: true,
      permissionWindows: true,
      resourceConsumption: true,
      topLibraryConsumption: true,
      tutorWindows: true,
      tutorGrammarV2: true,
      permanentTutorWindows: true,
      startingFrameWindows: true,
      componentWindows: true,
      stackInteractions: true,
      lifecycleRoles: true,
      conditionalRoleReferences: true,
      readinessConsumption: true,
      bracketEvidence: true,
      drawScalingReferences: true,
      drawTriggerFactors: true,
      tutorUseFacts: true,
      boundedTutorGrammar: true,
      dynamicTutors: true,
      deferredPolicyEvaluation: true,
      sampledChanceDemand: true,
      additionalTutorWindows: true,
      drawPaymentScopes: true,
      selectionAccessWindows: true,
      sampledWindows: { reader, reference: rules.reference, selection: selected },
    };
    const registry = Reflect.get(reviewWorkflow, "createReviewWorkflowV2Registry")(options);
    expect(registry.get("D-14")!.manifest.version).toBe("2.52.0");
    expect(registry.get("R-40")!.manifest.version).toBe("2.34.0");
    expect(registry.get("R-43")!.manifest.version).toBe("2.33.0");
    expect(() =>
      compileWorkflow(Reflect.get(reviewWorkflow, "REVIEW_WORKFLOW_V34"), registry),
    ).not.toThrow();
    expect(() =>
      Reflect.get(
        reviewWorkflow,
        "createReviewWorkflowV2Registry",
      )({ ...options, selectionAccessWindows: false }),
    ).toThrow();
  });
  it("declares the matching report consumer without changing the preceding report workflow", () => {
    expect(reportWorkflow).toHaveProperty("REPORT_WORKFLOW_V26");
    const registry = Reflect.get(reportWorkflow, "createReportWorkflowV2Registry")(
      true,
      "selection-access",
    );
    expect(registry.get("P-52")!.manifest.version).toBe("1.27.0");
    expect(() =>
      compileWorkflow(Reflect.get(reportWorkflow, "REPORT_WORKFLOW_V26"), registry),
    ).not.toThrow();
    expect(reportWorkflow.REPORT_WORKFLOW_V25.version).toBe("25.0.0");
  });
});

describe("declared X and modal selection", () => {
  function basic() {
    return only(["Kozilek's Command", "Island", "Regrowth", "Dispel"]);
  }
  function program(b = basic()) {
    expect(modalSelection).toHaveProperty("compileBoundSelectionAccessProgramV2");
    const result = modalSelection.compileBoundSelectionAccessProgramV2(
      b,
      ref("Kozilek's Command", b),
    );
    if (!result.supported) throw Error(result.reason);
    if (result.program.schemaVersion !== "BoundSelectionAccessProgram@2")
      throw Error("Expected modal source");
    return result.program;
  }
  function api(b = basic()) {
    expect(modalSelection).toHaveProperty("createBoundSelectionAccessExecutorV2");
    return Reflect.get(modalSelection, "createBoundSelectionAccessExecutorV2")(b, [
      ref("Kozilek's Command", b),
    ]);
  }
  function choice(
    b: ReturnType<typeof basic>,
    physicalId: string,
    chosenX: number,
  ): {
    physicalId: string;
    definitionId: string;
    buyback: boolean;
    modalChoice: modalSelection.ModalSelectionChoice;
  } {
    return {
      physicalId,
      definitionId: ref("Kozilek's Command", b).definitionId,
      buyback: false,
      modalChoice: {
        chosenX,
        selectedOptionLines: [2, 4],
        beneficiary: "you",
        graveyardTargets: [],
      },
    };
  }
  it("binds a complete legal pair and retains the preceding compiler boundary", () => {
    const b = basic(),
      before = hash(b),
      p = program(b);
    expect(p.schemaVersion).toBe("BoundSelectionAccessProgram@2");
    expect(p.modal.requiredChoices).toBe(2);
    expect(p.modal.selectedOptionLines).toEqual([2, 4]);
    expect(p.instructions.map((s: { operation: string }) => s.operation)).toEqual([
      "scry",
      "draw",
      "exile-graveyard-targets",
    ]);
    expect(p.instructions[0].count).toBe("X");
    expect(p.modal.outsideDeclaredPolicyLines).toEqual([1, 3]);
    expect(
      selection.compileBoundSelectionAccessProgram(b, ref("Kozilek's Command", b)).supported,
    ).toBe(false);
    expect(hash(b)).toBe(before);
  });
  it("pays the chosen X and the actual colorless symbols before observing cards", () => {
    const b = basic(),
      initial = state(b, "Kozilek's Command", ["Island", "Regrowth", "Dispel"], {
        W: 0,
        U: 2,
        B: 0,
        R: 0,
        G: 0,
        C: 2,
      }),
      executor = api(b),
      use = choice(b, initial.hand[0], 2),
      paid = executor.beginUse(initial, use);
    expect(paid.transitions).toHaveLength(1);
    expect(paid.transitions[0].state.mana).toEqual({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
    expect(executor.resolutionSteps(paid.transitions[0].state, use)[0].count).toBe(2);
    const colored = structuredClone(initial);
    colored.mana = { W: 0, U: 4, B: 0, R: 0, G: 0, C: 0 };
    expect(executor.beginUse(colored, use).transitions).toHaveLength(0);
    expect(
      executor.beginUse(initial, { ...use, modalChoice: { ...use.modalChoice, chosenX: 3 } })
        .transitions,
    ).toHaveLength(0);
  });
  it("requires explicit distinct modes and target choices while accepting a known zero X", () => {
    const b = basic(),
      initial = state(b, "Kozilek's Command", ["Island", "Regrowth", "Dispel"], {
        W: 0,
        U: 0,
        B: 0,
        R: 0,
        G: 0,
        C: 2,
      }),
      executor = api(b),
      use = choice(b, initial.hand[0], 0);
    expect(executor.beginUse(initial, use).transitions).toHaveLength(1);
    for (const selectedOptionLines of [[2], [2, 2], [1, 2], [2, 3, 4]])
      expect(() =>
        executor.beginUse(initial, {
          ...use,
          modalChoice: { ...use.modalChoice, selectedOptionLines },
        }),
      ).toThrow();
    expect(() =>
      executor.beginUse(initial, {
        ...use,
        modalChoice: {
          chosenX: 0,
          selectedOptionLines: [2, 4],
          beneficiary: "you",
        } as modalSelection.ModalSelectionChoice,
      }),
    ).toThrow();
    expect(() =>
      executor.beginUse(initial, {
        ...use,
        modalChoice: { ...use.modalChoice, graveyardTargets: [initial.library[0]] },
      }),
    ).toThrow();
  });
  it("resolves the paid selection, draw and graveyard mode once in printed order", () => {
    const b = basic(),
      initial = state(b, "Kozilek's Command", ["Island", "Regrowth", "Dispel"], {
        W: 0,
        U: 2,
        B: 0,
        R: 0,
        G: 0,
        C: 2,
      }),
      target = initial.library.pop()!;
    initial.graveyard.push(target);
    initial.knownPhysicalIds.push(target);
    const executor = api(b),
      use = choice(b, initial.hand[0], 2);
    use.modalChoice.graveyardTargets.push(target);
    const paid = executor.beginUse(initial, use).transitions[0].state;
    paid.knownPhysicalIds.push(...paid.library);
    expect(() => executor.applyKnownStep(paid, use, 2, { knownTopCount: 2 })).toThrow();
    const selected = executor.applyKnownStep(paid, use, 0, {
        knownTopCount: 2,
        top: paid.library,
        moved: [],
      }),
      drawn = executor.applyKnownStep(selected.state, use, 1, { knownTopCount: 2 }),
      exiled = executor.applyKnownStep(drawn.state, use, 2, { knownTopCount: 1 }),
      done = executor.finishUse(exiled.state, use);
    expect(done.state.exile).toContain(target);
    expect(done.state.graveyard).toContain(use.physicalId);
    expect(done.state.hand).toHaveLength(1);
    validatePhysicalAccessState(b, done.state);
    expect(() => executor.finishUse(done.state, use)).toThrow();
  });
});

describe("paid modal selection in the observed turn model", () => {
  function modalModel(extra: number) {
    const result = sourceModel("Kozilek's Command", ["Regrowth", "Dispel", "Foresee"]),
      ring = manaSourceFixture.cases["Sol Ring"] as unknown as Basic,
      copies = extra + 1;
    result.basic.cardFacts.push({ ...ring.cardFacts[0], quantity: copies });
    result.basic.intrinsicCapabilities.cards.push(ring.intrinsicCapabilities.cards[0]);
    const objects = Array.from({ length: copies }, (_, i) => ({
      physicalId: "synthetic-repeat-resource:" + i,
      oracleId: ring.cardFacts[0].oracleId,
    }));
    result.input.state.cards.push(...objects);
    result.input.state.hand.push(...objects.map((c) => c.physicalId));
    result.input.state.knownPhysicalIds.push(...objects.map((c) => c.physicalId));
    result.input.manaSources.push(
      ...objects.map((c) => ({ physicalId: c.physicalId, faceIndex: 0 })),
    );
    return {
      ...result,
      input: {
        ...result.input,
        schemaVersion: "SourceBoundTurnAccessModel@20",
        selectionAccessPolicy: "BoundSelectionAccessPolicy@2",
      },
    };
  }
  const make = (b: ReturnType<typeof modalModel>["basic"], input: unknown) => {
    expect(source).toHaveProperty("createSourceBoundTurnAccessModalSelectionKernelFactory");
    return Reflect.get(source, "createSourceBoundTurnAccessModalSelectionKernelFactory")(
      b,
      input,
      rules,
    );
  };
  it("uses real casting X and matches exact small observable references", () => {
    for (const [extra, expected] of [
      [0, 1 / 3],
      [1, 2 / 3],
      [2, 1],
    ] as const) {
      const { basic, input } = modalModel(extra),
        before = hash(input);
      expect(fixed(make(basic, input)).objectiveProbability.value).toBeCloseTo(expected, 12);
      expect(hash(input)).toBe(before);
    }
  });
  it("reserves the event payment and cannot turn colored mana into colorless", () => {
    const { basic, input } = modalModel(2);
    input.events[0].manaCosts = ["{2}"];
    expect(fixed(make(basic, input)).objectiveProbability.value).toBeCloseTo(1 / 3, 12);
    input.events[0].manaCosts = ["{0}"];
    input.manaSources = input.manaSources.filter(
      (s) => !s.physicalId.startsWith("synthetic-repeat-resource:"),
    );
    expect(fixed(make(basic, input)).objectiveProbability.value).toBe(0);
  });
  it("retains physical slot exclusivity, observation symmetry and the old model boundary", () => {
    const { basic, input } = modalModel(2);
    expect(() =>
      source.createSourceBoundTurnAccessSelectionKernelFactory(basic, input, rules),
    ).toThrow();
    const original = fixed(make(basic, input)).objectiveProbability.value;
    input.state.library.reverse();
    expect(fixed(make(basic, input)).objectiveProbability.value).toBe(original);
    input.events[0].slots.push({ ...input.events[0].slots[0] });
    expect(fixed(make(basic, input)).objectiveProbability.value).toBe(0);
  });
  it("uses a bounded declared observed proposal policy instead of factorial enumeration", () => {
    expect(modalSelection).toHaveProperty("enumerateDeclaredModalSelectionChoices");
    const ids = Array.from({ length: 40 }, (_, i) => "observed:" + i),
      choices = Reflect.get(modalSelection, "enumerateDeclaredModalSelectionChoices")(
        ids,
        (id: string) => (id === ids[32] ? 2 : id === ids[12] ? 1 : 0),
      );
    expect(choices.length).toBeLessThanOrEqual(4);
    expect(choices.some((c: { top: string[] }) => c.top[0] === ids[32])).toBe(true);
    for (const c of choices) expect([...c.top, ...c.moved].sort()).toEqual([...ids].sort());
  });
  it("blocks modal payment, choice and target receipts in every player projection", () => {
    for (const key of [
      "modalSelectionReceipts",
      "modalChoice",
      "selectedOptionLines",
      "chosenX",
      "graveyardTargets",
      "outsideDeclaredPolicyLines",
    ])
      for (const value of [
        { nested: { [key]: "internal" } },
        { text: JSON.stringify({ [key]: "internal" }) },
      ])
        expect(() => assertPlayerSafeProjection(value)).toThrow();
  });
});

describe("declared modal readiness consumption", () => {
  const previous = {
    schemaVersion: "D14SamplingSelection@13",
    selectionAccessPolicy: "BoundSelectionAccessPolicy@1",
    method: "declared-policy-sampling",
    seed: "modal-readiness-unit",
    sampleCount: 8,
    confidenceLevel: 0.95,
    intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
    manaSourcePolicy: "BoundManaSourcePolicy@3",
    permissionModel: "source-bound-shared-turn@1",
    tutorModel: "source-bound-permanent-and-spell@2",
    startingFrameModel: "source-bound-starting-frame@2",
    componentModel: "source-bound-inactive-bodies@2",
    permanentTutorPolicy: "BoundPermanentTutorPolicy@2",
    dynamicTutorPolicy: "BoundDynamicTutorExecutionPolicy@1",
    dynamicTutorModel: "bound-X-sacrifice-entry@1",
    policyEvaluation: "sampled-chance-demand@1",
    chanceClassPolicy: "supported-predicates-without-dynamic@1",
    ordinaryTutorPolicy: "BoundTutorStatePolicy@3",
    additionalTutorPolicy: "BoundAdditionalTutorPolicy@1",
    budget: { perWindowMaximumTransitions: 100000, perWindowMaximumCompilerOperations: 1000000 },
  };
  const selected = {
    ...previous,
    schemaVersion: "D14SamplingSelection@14",
    selectionAccessPolicy: "BoundSelectionAccessPolicy@2",
  };
  it("declares new sampling, support and report identities without accepting a mixed method", () => {
    expect(d14SamplingSelectionSchema.safeParse(selected).success).toBe(true);
    expect(
      d14SamplingSelectionSchema.safeParse({
        ...selected,
        schemaVersion: "D14SamplingSelection@13",
      }).success,
    ).toBe(false);
    const node = createD14SampledReadinessNode({
      reader,
      reference: rules.reference,
      sampling: selected,
    });
    expect(node.manifest.version).toBe("2.54.0");
    expect(node.writes.sampledReadiness).toBe("JointFeasibilityReport@17");
    expect(
      createD14SampledReadinessNode({ reader, reference: rules.reference, sampling: previous })
        .manifest.version,
    ).toBe("2.50.0");
    expect(
      d14SupportSelectionSchema.safeParse({
        schemaVersion: "D14SupportSelection@14",
        sampling: selected,
        supportScenarios: [],
        turns: [5],
      }).success,
    ).toBe(false);
  });
  it("requires explicit normal review and report consumers for the new method", () => {
    expect(reviewWorkflow).toHaveProperty("REVIEW_WORKFLOW_V36");
    const options = {
      roleAware: true,
      roleContext: true,
      abilityScope: true,
      modeAllocation: true,
      filteringConsumption: true,
      permissionWindows: true,
      resourceConsumption: true,
      topLibraryConsumption: true,
      tutorWindows: true,
      tutorGrammarV2: true,
      permanentTutorWindows: true,
      startingFrameWindows: true,
      componentWindows: true,
      stackInteractions: true,
      lifecycleRoles: true,
      conditionalRoleReferences: true,
      readinessConsumption: true,
      bracketEvidence: true,
      drawScalingReferences: true,
      drawTriggerFactors: true,
      tutorUseFacts: true,
      boundedTutorGrammar: true,
      dynamicTutors: true,
      deferredPolicyEvaluation: true,
      sampledChanceDemand: true,
      additionalTutorWindows: true,
      drawPaymentScopes: true,
      selectionAccessWindows: true,
      drawTriggerOpportunities: true,
      modalSelectionWindows: true,
      sampledWindows: { reader, reference: rules.reference, selection: selected },
    };
    const registry = Reflect.get(reviewWorkflow, "createReviewWorkflowV2Registry")(options);
    expect(registry.get("D-14")!.manifest.version).toBe("2.56.0");
    expect(registry.get("R-40")!.manifest.version).toBe("2.36.0");
    expect(() =>
      compileWorkflow(Reflect.get(reviewWorkflow, "REVIEW_WORKFLOW_V36"), registry),
    ).not.toThrow();
    expect(() =>
      Reflect.get(
        reviewWorkflow,
        "createReviewWorkflowV2Registry",
      )({ ...options, modalSelectionWindows: false }),
    ).toThrow();
    const reports = Reflect.get(reportWorkflow, "createReportWorkflowV2Registry")(
      true,
      "modal-selection",
    );
    expect(reports.get("P-52")!.manifest.version).toBe("1.29.0");
    expect(() =>
      compileWorkflow(Reflect.get(reportWorkflow, "REPORT_WORKFLOW_V28"), reports),
    ).not.toThrow();
  });
});
