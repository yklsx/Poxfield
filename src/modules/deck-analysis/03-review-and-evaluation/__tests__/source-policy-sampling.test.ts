import { describe, expect, it } from "vitest";
import * as source from "../access/source-bound-access";
import fixture from "../__fixtures__/mana-source-fixture.json";
import {
  createPinnedRulesReference,
  createWorkspaceArtifactReader,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
import { solveSourceBoundDecision } from "@/lib/analysis-feasibility/finite-decision";
import permissionFixture from "../../01-basic-analysis/__fixtures__/role-mislabel-fixture.json";
import { projectResourceAccessModes } from "../../01-basic-analysis/roles/modes/resource-access-modes";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { executeResourceAccessGrantV2 } from "../access/resource-permission-window";

type Basic = Parameters<typeof source.compileSourceBoundAccess>[0];
const prepared = Object.values(fixture.cases) as unknown as Basic[];
const names = ["Island", "Forest", "Birds of Paradise"];
const facts = prepared
  .flatMap((input) => input.cardFacts)
  .filter((card) => names.includes(card.name));
const basic: Basic = {
  cardFacts: facts,
  intrinsicCapabilities: {
    cards: prepared
      .flatMap((input) => input.intrinsicCapabilities.cards)
      .filter((card) => facts.some((fact) => fact.oracleId === card.oracleId)),
  },
};
const id = (name: string) => "instance:" + facts.find((fact) => fact.name === name)!.oracleId;
const reader = createWorkspaceArtifactReader(process.cwd());
const rules = {
  reader,
  reference: createPinnedRulesReference({
    reader,
    manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
  }).reference,
};
function model() {
  return {
    schemaVersion: "SourceBoundTurnAccessModel@2",
    knownTopCount: 0,
    naturalDraws: 0,
    state: {
      cards: facts.map((card) => ({ physicalId: id(card.name), oracleId: card.oracleId })),
      hand: [] as string[],
      library: facts.map((card) => id(card.name)),
      battlefield: [],
      graveyard: [],
      exile: [],
      command: [],
      knownPhysicalIds: [],
      phase: "main",
      life: 40,
      mana: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
    },
    sources: [],
    manaSources: facts.map((card) => ({ physicalId: id(card.name), faceIndex: 0 })),
    events: [
      {
        eventId: "ready",
        slots: [{ zone: "hand", physicalIds: [id("Birds of Paradise")] }],
        manaCosts: ["{G}"],
      },
    ],
    objectiveEventIds: ["ready"],
    turnWindow: { byTurn: 2, drawRule: "multiplayer" },
    budget: {
      maximumStates: 10000,
      maximumEdges: 50000,
      maximumCompilerOperations: 1000000,
      maximumArithmeticOperations: 1000000,
      maximumIntegerBits: 4096,
    },
  };
}
const sampling = () => ({
  schemaVersion: "SourceBoundTurnSampling@1",
  seed: "source-unit",
  sampleCount: 128,
  confidenceLevel: 0.95,
  budget: { maximumTransitions: 100000, maximumTotalCompilerOperations: 1000000 },
});

describe("sampling the same source-bound legal transition model", () => {
  it("expands the source model on demand rather than compiling the whole chance tree first", () => {
    const input = model(),
      eager = source.compileSourceBoundTurnAccessV2(basic, input, rules);
    const lazy = source.createSourceBoundTurnAccessKernel(basic, input, rules);
    expect(lazy.statistics().completedStates).toBeLessThan(eager.graph.nodes.length);
    const pending = [lazy.root],
      nodes = new Map();
    for (let index = 0; index < pending.length; index++) {
      if (nodes.has(pending[index])) continue;
      const node = lazy.getNode(pending[index]);
      nodes.set(node.id, node);
      pending.push(
        ...(node.kind === "chance"
          ? node.outcomes.map((edge) => edge.target)
          : node.kind === "decision"
            ? node.actions.map((edge) => edge.target)
            : []),
      );
    }
    const exactLazy = solveSourceBoundDecision({
      ...eager.graph,
      root: lazy.root,
      nodes: [...nodes.values()],
      compilerVersion: "SourceBoundTurnAccessKernel@1",
      compilerInputHash: lazy.modelHash,
    });
    expect(exactLazy.objectiveProbability).toEqual(
      solveSourceBoundDecision(eager.graph).objectiveProbability,
    );
  });
  it("measures the declared policy against an exact small-world reference", () => {
    const input = model(),
      exact = source.analyzeSourceBoundTurnAccessV2(basic, input, rules);
    const result = source.analyzeSourceBoundTurnAccessSampled(basic, input, rules, sampling());
    expect(result.schemaVersion).toBe("SourceBoundTurnPolicyEstimate@1");
    expect(result.estimate.objective.interval.low).toBeLessThanOrEqual(
      exact.objectiveProbability.value,
    );
    expect(result.estimate.objective.interval.high).toBeGreaterThanOrEqual(
      exact.objectiveProbability.value,
    );
    expect(result.estimate.completedSamples).toBe(128);
    expect(result).toEqual(
      source.analyzeSourceBoundTurnAccessSampled(basic, input, rules, sampling()),
    );
  });
  it("does not pay two required costs with one physical mana source", () => {
    const input = model();
    input.events[0].manaCosts = ["{G}", "{G}"];
    expect(
      source.analyzeSourceBoundTurnAccessV2(basic, input, rules).objectiveProbability.value,
    ).toBe(0);
    expect(
      source.analyzeSourceBoundTurnAccessSampled(basic, input, rules, sampling()).estimate.objective
        .successes,
    ).toBe(0);
  });
  it("does not use a single physical component in two required slots", () => {
    const input = model();
    input.events[0].slots.push({ ...input.events[0].slots[0] });
    expect(
      source.analyzeSourceBoundTurnAccessSampled(basic, input, rules, sampling()).estimate.objective
        .successes,
    ).toBe(0);
  });
  it("keeps correlated routes under one policy rather than multiplying marginal events", () => {
    const input = model();
    input.events.push({ ...structuredClone(input.events[0]), eventId: "same-readiness" });
    input.objectiveEventIds.push("same-readiness");
    const result = source.analyzeSourceBoundTurnAccessSampled(
      basic,
      input,
      rules,
      sampling(),
    ).estimate;
    expect(result.routes[0].successes).toBe(result.routes[1].successes);
    expect(result.objective.successes).toBe(result.routes[0].successes);
  });
  it("selects the rare-event interval explicitly with the same source model and sample paths", () => {
    const old = source.analyzeSourceBoundTurnAccessSampled(basic, model(), rules, sampling());
    const next = source.analyzeSourceBoundTurnAccessSampled(basic, model(), rules, {
      ...sampling(),
      schemaVersion: "SourceBoundTurnSampling@2",
      intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
    });
    expect(next.estimate.objective.successes).toBe(old.estimate.objective.successes);
    expect(next.estimate.seedIdentity).toBe(old.estimate.seedIdentity);
    expect(next.requestHash).not.toBe(old.requestHash);
    expect(next.estimate.intervalMethod).toBe("simultaneous-Chernoff-KL-Bernoulli@1");
  });
  it("fails an explicit aggregate compiler budget without emitting partial estimates", () => {
    const request = sampling();
    request.budget.maximumTotalCompilerOperations = 1;
    expect(() =>
      source.analyzeSourceBoundTurnAccessSampled(basic, model(), rules, request),
    ).toThrow(/budget/i);
  });
});

it("retains the model factory for shared-family evaluation without rebuilding source programs", () => {
  expect(source).toHaveProperty("createSourceBoundTurnAccessKernelFactory");
});

it("provides an explicit shared-turn permission kernel without changing the prior model selection", () => {
  expect(source).toHaveProperty("createSourceBoundTurnAccessPermissionKernelFactory");
});

function permissionTurn() {
  const spell = structuredClone(permissionFixture.cases["Jeska's Will"].input) as unknown as Basic;
  // Synthetic casting-cost counterfactual to isolate the access transition.
  spell.cardFacts[0].faces[0].manaCost = "{0}";
  const selected = Object.values(fixture.cases) as unknown as Basic[];
  const names = ["Island", "Forest", "Birds of Paradise", "Sol Ring", "Arcane Signet"];
  const others = selected.filter((input) => names.includes(input.cardFacts[0].name));
  const basis: Basic = {
    cardFacts: [...spell.cardFacts, ...others.flatMap((input) => input.cardFacts)],
    intrinsicCapabilities: {
      cards: [
        ...spell.intrinsicCapabilities.cards,
        ...others.flatMap((input) => input.intrinsicCapabilities.cards),
      ],
    },
  };
  const physical = (name: string) =>
    "permission-turn:" + basis.cardFacts.find((card) => card.name === name)!.oracleId;
  const [mode] = projectResourceAccessModes(basis),
    sourceId = "permission-turn:" + mode.oracleId;
  const input = {
    ...model(),
    schemaVersion: "SourceBoundTurnAccessModel@3",
    naturalDraws: 0,
    state: {
      ...model().state,
      cards: basis.cardFacts.map((card) => ({
        physicalId: "permission-turn:" + card.oracleId,
        oracleId: card.oracleId,
      })),
      hand: [sourceId, physical("Island")],
      library: names.filter((name) => name !== "Island").map(physical),
      knownPhysicalIds: [],
    },
    manaSources: names.map((name) => ({ physicalId: physical(name), faceIndex: 0 })),
    permissionSources: [
      { physicalId: sourceId, definitionId: mode.definitionId, locator: mode.locator },
    ],
    events: [
      {
        eventId: "ready",
        slots: [{ zone: "battlefield", physicalIds: [physical("Sol Ring")] }],
        manaCosts: ["{2}"],
      },
    ],
    turnWindow: { byTurn: 1, drawRule: "multiplayer" },
  };
  return { basis, input };
}
function fixedKernelProbability(
  create: ReturnType<typeof source.createSourceBoundTurnAccessKernelFactory>,
) {
  const kernel = create(),
    pending = [kernel.root],
    nodes = new Map();
  for (let index = 0; index < pending.length; index++) {
    const id = pending[index];
    if (nodes.has(id)) continue;
    const raw = kernel.getNode(id),
      node =
        raw.kind === "decision"
          ? {
              ...raw,
              actions: raw.actions.filter(
                (row) => row.actionId === kernel.selectAction(id, raw.actions),
              ),
            }
          : raw;
    nodes.set(id, node);
    pending.push(
      ...(node.kind === "chance"
        ? node.outcomes.map((row) => row.target)
        : node.kind === "decision"
          ? node.actions.map((row) => row.target)
          : []),
    );
  }
  return solveSourceBoundDecision({
    schemaVersion: "FiniteObservedDecision@2",
    origin: "source-bound-compiler",
    semantics: "observed-state-chance-dag",
    compilerVersion: "SourceBoundTurnAccessPermissionKernel@1",
    compilerInputHash: kernel.modelHash,
    programHashes: kernel.programHashes,
    root: kernel.root,
    routeIds: kernel.routeIds,
    objectiveRouteIds: kernel.objectiveRouteIds,
    nodes: [...nodes.values()],
    budget: {
      maximumStates: 10000,
      maximumEdges: 50000,
      maximumArithmeticOperations: 1000000,
      maximumIntegerBits: 4096,
    },
  });
}
it("combines natural arrival, source casting, actual exile use and readiness in one physical turn model", () => {
  const { basis, input } = permissionTurn();
  const create = source.createSourceBoundTurnAccessPermissionKernelFactory(basis, input, {
    ...rules,
    sourcePolicy: "BoundManaSourcePolicy@3",
  });
  expect(fixedKernelProbability(create).objectiveProbability.value).toBe(1);
  const { permissionSources: _permissions, ...old } = input;
  const prior = source.createSourceBoundTurnAccessKernelFactory(
    basis,
    { ...old, schemaVersion: "SourceBoundTurnAccessModel@2" },
    rules,
  );
  expect(fixedKernelProbability(prior).objectiveProbability.value).toBe(0.25);
});

it("retains an inspectable decision witness for source-bound turn choices", () => {
  const { basis, input } = permissionTurn();
  expect(
    source.createSourceBoundTurnAccessPermissionKernelFactory(basis, input, {
      ...rules,
      sourcePolicy: "BoundManaSourcePolicy@3",
    })(),
  ).toHaveProperty("inspectDecision");
});
it("preserves the exact shared-turn exile-permission result when chance successors are demanded", () => {
  const { basis, input } = permissionTurn(),
    common = {
      ...input,
      turnWindow: { byTurn: 1, drawRule: "duel-starting-player" },
      permanentTutorPolicy: "BoundPermanentTutorPolicy@2",
      dynamicTutorPolicy: "BoundDynamicTutorExecutionPolicy@1",
      dynamicTutorSources: [],
      tutorSources: [],
      permanentTutorSources: [],
      startingFrames: [],
      componentSources: [],
      componentModel: "source-bound-inactive-bodies@2",
      componentSupportModel: "source-bound-components-with-physical-support@1",
      recoveryModel: "physical-bound-restoration@1",
      sharedSupportModel: "physical-cost-objects@1",
      chanceEquivalence: "oracle-classes@1",
    },
    bound = { ...basis, snapshot: { contentHash: hash(basis.cardFacts) } },
    old = source.createSourceBoundTurnAccessPermissionKernelFactory(
      bound,
      {
        ...input,
        turnWindow: { byTurn: 1, drawRule: "duel-starting-player" },
        schemaVersion: "SourceBoundTurnAccessModel@3",
      },
      { ...rules, sourcePolicy: "BoundManaSourcePolicy@3" },
    ),
    now = source.createSourceBoundTurnAccessDemandedDynamicTutorKernelFactory(
      bound,
      {
        ...common,
        schemaVersion: "SourceBoundTurnAccessModel@17",
        policyEvaluation: "sampled-chance-demand@1",
      },
      { ...rules, sourcePolicy: "BoundManaSourcePolicy@3" },
    );
  expect(fixedKernelProbability(old).objectiveProbability.value).toBe(0.75);
  expect(fixedKernelProbability(now).objectiveProbability.value).toBe(0.75);
});
it("binds a shared resource grant to its controller turn even with an empty battlefield", () => {
  const { basis, input } = permissionTurn(),
    state = {
      ...input.state,
      phase: "main" as const,
      turn: 1,
      landsPlayedThisTurn: 0,
      permanents: {},
      drawRule: "multiplayer" as const,
    },
    ref = input.permissionSources[0];
  expect(() =>
    executeResourceAccessGrantV2(
      basis,
      state,
      ref,
      { turn: 2, controllerTurn: true, stackEmpty: true, hasPriority: true },
      null,
      { ...rules, sourcePolicy: "BoundManaSourcePolicy@3" },
    ),
  ).toThrow(/turn.*mismatch/i);
});
it("does not use the permission source's spent mana again or put an exiled card into two plan slots", () => {
  const { basis, input } = permissionTurn();
  basis.cardFacts.find((card) => card.name === "Jeska's Will")!.faces[0].manaCost = "{3}";
  const calculate = () =>
    fixedKernelProbability(
      source.createSourceBoundTurnAccessPermissionKernelFactory(basis, input, {
        ...rules,
        sourcePolicy: "BoundManaSourcePolicy@3",
      }),
    );
  expect(calculate().objectiveProbability.value).toBe(0.25);
  input.events[0].slots.push(structuredClone(input.events[0].slots[0]));
  expect(calculate().objectiveProbability.value).toBe(0);
});

function permissionExpiration(nextTurn: boolean) {
  const { basis, input } = permissionTurn();
  basis.cardFacts = basis.cardFacts.filter((card) =>
    ["Island", "Forest", "Sol Ring", "Jeska's Will"].includes(card.name),
  );
  basis.intrinsicCapabilities.cards = basis.intrinsicCapabilities.cards.filter((card) =>
    basis.cardFacts.some((fact) => fact.oracleId === card.oracleId),
  );
  const island = basis.cardFacts.find((card) => card.name === "Island")!,
    forest = basis.cardFacts.find((card) => card.name === "Forest")!;
  island.quantity = 2;
  forest.quantity = 7;
  basis.cardFacts.find((card) => card.name === "Sol Ring")!.faces[0].manaCost = "{2}";
  input.state.cards = basis.cardFacts.flatMap((card) =>
    Array.from({ length: card.quantity }, (_, index) => ({
      physicalId: "expiry:" + card.oracleId + ":" + index,
      oracleId: card.oracleId,
    })),
  );
  const copies = (name: string) =>
    input.state.cards
      .filter(
        (card) => card.oracleId === basis.cardFacts.find((fact) => fact.name === name)!.oracleId,
      )
      .map((card) => card.physicalId);
  const spell = basis.intrinsicCapabilities.cards.find(
    (card) =>
      card.oracleId === basis.cardFacts.find((fact) => fact.name === "Jeska's Will")!.oracleId,
  )!;
  const original = input.permissionSources[0],
    index = Number(original.locator.split("/")[2]);
  if (nextTurn) {
    const ability = spell.profile.abilities[index];
    if (!("instructions" in ability)) throw Error("Missing permission clause");
    const permission =
      "Until the end of your next turn, you may play the cards exiled this way from exile.";
    Object.assign(ability.instructions[1], { operation: "play-permission", statement: permission });
    const face = basis.cardFacts.find((card) => card.oracleId === spell.oracleId)!.faces[0],
      line = face.abilityLines[2];
    line.text = "• Exile the top three cards of your library. " + permission;
    line.evidence.excerpt = line.text;
    face.oracleText = face.abilityLines.map((line) => line.text).join("\n");
    spell.semanticKey = hash({ original: spell.semanticKey, syntheticDuration: "next-turn" });
    spell.profileHash = hash(spell.profile);
    for (const binding of spell.abilities)
      binding.definitionId =
        "intrinsic:" +
        hash({
          semanticKey: spell.semanticKey,
          profileHash: spell.profileHash,
          key: binding.key,
          pointer: binding.pointer,
        });
    original.definitionId = spell.abilities.find(
      (binding) => binding.pointer === "/abilities/" + index,
    )!.definitionId;
  }
  const lands = copies("Forest"),
    target = copies("Sol Ring")[0];
  input.state.hand = [...copies("Island"), ...copies("Jeska's Will")];
  input.state.library = [lands[0], target, ...lands.slice(1)];
  input.knownTopCount = input.state.library.length;
  input.permissionSources[0].physicalId = copies("Jeska's Will")[0];
  input.manaSources = input.state.cards
    .filter((card) => card.physicalId !== input.permissionSources[0].physicalId)
    .map((card) => ({ physicalId: card.physicalId, faceIndex: 0 }));
  input.events = [
    {
      eventId: "ready",
      slots: [{ zone: "battlefield", physicalIds: [target] }],
      manaCosts: ["{0}"],
    },
  ];
  input.turnWindow.byTurn = 2;
  return { basis, input };
}
it("expires a current-turn permission while retaining a proven next-controller-turn permission", () => {
  const probability = (nextTurn: boolean) => {
    const { basis, input } = permissionExpiration(nextTurn);
    return fixedKernelProbability(
      source.createSourceBoundTurnAccessPermissionKernelFactory(basis, input, {
        ...rules,
        sourcePolicy: "BoundManaSourcePolicy@3",
      }),
    ).objectiveProbability.value;
  };
  expect(probability(false)).toBe(0);
  expect(probability(true)).toBe(1);
});

it("retains mana activations needed to acquire a permission even when its target and readiness budget are free", () => {
  const { basis, input } = permissionExpiration(false),
    island = basis.cardFacts.find((card) => card.name === "Island")!;
  island.quantity = 3;
  const extra = { physicalId: "third-starting-island", oracleId: island.oracleId };
  input.state.cards.push(extra);
  input.state.hand.push(extra.physicalId);
  input.manaSources.push({ physicalId: extra.physicalId, faceIndex: 0 });
  basis.cardFacts.find((card) => card.name === "Jeska's Will")!.faces[0].manaCost = "{3}";
  basis.cardFacts.find((card) => card.name === "Sol Ring")!.faces[0].manaCost = "{0}";
  const target = input.events[0].slots[0].physicalIds[0],
    lands = input.state.library.filter((id) => id !== target);
  input.state.library = [...lands.slice(0, 3), target, ...lands.slice(3)];
  input.turnWindow.byTurn = 3;
  const kernel = source.createSourceBoundTurnAccessPermissionKernelFactory(basis, input, {
    ...rules,
    sourcePolicy: "BoundManaSourcePolicy@3",
  });
  expect(fixedKernelProbability(kernel).objectiveProbability.value).toBe(1);
});

// Independent conditional threat declarations are not opponent-frequency models.
import supportFixture from "../__fixtures__/route-support-fixture.json";
import { evaluateSeededPolicy } from "../kernel/seeded-policy-evaluation";
function sharedCounterModel(byTurn: number) {
  const inputs = [basic, supportFixture as unknown as Basic];
  const byOracle = new Map(
    inputs
      .flatMap((value) => value.cardFacts)
      .map((card) => [card.oracleId, structuredClone(card)]),
  );
  const profiles = new Map(
    inputs
      .flatMap((value) => value.intrinsicCapabilities.cards)
      .map((card) => [card.oracleId, structuredClone(card)]),
  );
  const sourceBasic: Basic = {
    cardFacts: [...byOracle.values()].filter((card) =>
      ["Island", "Forest", "Dispel", "Counterspell"].includes(card.name),
    ),
    intrinsicCapabilities: {
      cards: [...profiles.values()].filter((card) =>
        [...byOracle.values()].some(
          (fact) =>
            fact.oracleId === card.oracleId &&
            ["Island", "Forest", "Dispel", "Counterspell"].includes(fact.name),
        ),
      ),
    },
  };
  for (const card of sourceBasic.cardFacts) card.quantity = 1;
  const island = sourceBasic.cardFacts.find((card) => card.name === "Island")!;
  island.quantity = 2;
  const dispel = sourceBasic.cardFacts.find((card) => card.name === "Dispel")!,
    threat = sourceBasic.cardFacts.find((card) => card.name === "Counterspell")!;
  threat.quantity = 3;
  const profile = sourceBasic.intrinsicCapabilities.cards.find(
    (card) => card.oracleId === dispel.oracleId,
  )!;
  const ability = profile.abilities.find((binding) => {
    const value = profile.profile.abilities[Number(binding.pointer.split("/")[2])];
    return (
      "instructions" in value &&
      value.instructions.some(
        (instruction) => "operation" in instruction && instruction.operation === "counter",
      )
    );
  })!;
  const cards = [
    { physicalId: "land-a", oracleId: island.oracleId },
    { physicalId: "land-b", oracleId: island.oracleId },
    { physicalId: "support", oracleId: dispel.oracleId },
    {
      physicalId: "component",
      oracleId: sourceBasic.cardFacts.find((card) => card.name === "Forest")!.oracleId,
    },
  ];
  const input = {
    ...model(),
    schemaVersion: "SourceBoundTurnAccessModel@4",
    naturalDraws: 0,
    state: {
      ...model().state,
      cards: [
        ...cards,
        ...["threat-reference", "filler-a", "filler-b"].map((physicalId) => ({
          physicalId,
          oracleId: threat.oracleId,
        })),
      ],
      hand: cards.map((card) => card.physicalId),
      library: ["threat-reference", "filler-a", "filler-b"],
      exile: [] as string[],
    },
    turnWindow: { byTurn, drawRule: "multiplayer" },
    sources: [],
    permissionSources: [],
    manaSources: cards.slice(0, 2).map((card) => ({ physicalId: card.physicalId, faceIndex: 0 })),
    events: [
      {
        eventId: "ready",
        slots: [{ zone: "hand", physicalIds: ["component"] }],
        manaCosts: ["{U}"],
      },
    ],
    supportScenarios: [
      {
        eventId: "ready",
        sourcePhysicalId: "support",
        definitionId: ability.definitionId,
        scenario: { kind: "counter", threatOracleId: threat.oracleId },
      },
    ],
    objectiveEventIds: ["ready"],
  };
  return { basic: sourceBasic, input };
}
function supportEstimate(selected: { basic: Basic; input: unknown }, sampleCount = 8) {
  const create = source.createSourceBoundTurnAccessSupportKernelFactory(
    selected.basic,
    selected.input,
    { ...rules, sourcePolicy: "BoundManaSourcePolicy@3" },
  );
  const initial = create();
  return evaluateSeededPolicy(
    {
      schemaVersion: "SeededPolicyEvaluationInput@2",
      modelHash: initial.modelHash,
      policyHash: initial.policyHash,
      seed: "shared-support-unit",
      sampleCount,
      confidenceLevel: 0.95,
      intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
      routeIds: initial.routeIds,
      objectiveRouteIds: initial.objectiveRouteIds,
      budget: { maximumTransitions: 10000 },
    },
    create,
  );
}
describe("source-bound support after startup payment", () => {
  it("holds the support card and pays startup and counter protection from one actual turn state", () => {
    const one = sharedCounterModel(1),
      two = sharedCounterModel(2),
      before = hash(two);
    expect(supportEstimate(one).objective.successes).toBe(0);
    expect(supportEstimate(two).objective.successes).toBe(8);
    expect(hash(two)).toBe(before);
  });
  it("requires the support physical card to arrive instead of only matching its Oracle in the deck", () => {
    const selected = sharedCounterModel(2);
    selected.input.state.hand = selected.input.state.hand.filter((id) => id !== "support");
    selected.input.state.exile.push("support");
    expect(supportEstimate(selected).objective.successes).toBe(0);
  });
  it("rejects unknown event, wrong source binding and incomplete support declarations", () => {
    const selected = sharedCounterModel(2);
    selected.input.supportScenarios[0].eventId = "foreign";
    expect(() => supportEstimate(selected)).toThrow(/event/i);
    const wrong = sharedCounterModel(2);
    wrong.input.supportScenarios[0].definitionId = "intrinsic:wrong";
    expect(() => supportEstimate(wrong)).toThrow(/bound|binding/i);
  });
});

function sharedPermanentSupportModel(
  kind: "protect" | "recover",
  byTurn: number,
  restartFee = "{0}",
  recast = true,
) {
  const supportName = kind === "protect" ? "Heroic Intervention" : "Eternal Witness",
    targetName = kind === "protect" ? "Forest" : "Birds of Paradise";
  const all = [basic, supportFixture as unknown as Basic];
  const selectedFacts = [
    ...new Map(
      all
        .flatMap((value) => value.cardFacts)
        .filter((card) => ["Forest", targetName, supportName, "Counterspell"].includes(card.name))
        .map((card) => [card.oracleId, structuredClone(card)]),
    ).values(),
  ];
  const selected: Basic = {
    cardFacts: selectedFacts,
    intrinsicCapabilities: {
      cards: [
        ...new Map(
          all
            .flatMap((value) => value.intrinsicCapabilities.cards)
            .filter((card) => selectedFacts.some((fact) => fact.oracleId === card.oracleId))
            .map((card) => [card.oracleId, structuredClone(card)]),
        ).values(),
      ],
    },
  };
  for (const card of selected.cardFacts)
    card.quantity =
      card.name === "Forest" ? (kind === "protect" ? 3 : 3) : card.name === "Counterspell" ? 6 : 1;
  const fact = (name: string) => selected.cardFacts.find((card) => card.name === name)!;
  const profile = selected.intrinsicCapabilities.cards.find(
    (card) => card.oracleId === fact(supportName).oracleId,
  )!;
  const binding = profile.abilities.find((binding) => {
    const ability = profile.profile.abilities[Number(binding.pointer.split("/")[2])];
    return (
      "instructions" in ability &&
      ability.instructions.some(
        (instruction) =>
          "operation" in instruction &&
          instruction.operation === (kind === "protect" ? "grant-keyword" : "move-zone"),
      )
    );
  })!;
  const lands = ["land-a", "land-b", "land-c"].map((physicalId) => ({
    physicalId,
    oracleId: fact("Forest").oracleId,
  }));
  const target =
    kind === "protect" ? lands[0] : { physicalId: "creature", oracleId: fact(targetName).oracleId };
  const held = [
    ...lands,
    { physicalId: "support", oracleId: fact(supportName).oracleId },
    ...(kind === "recover" ? [target] : []),
  ];
  const filler = Array.from({ length: 6 }, (_, index) => ({
    physicalId: "filler:" + index,
    oracleId: fact("Counterspell").oracleId,
  }));
  const input = {
    ...model(),
    schemaVersion: "SourceBoundTurnAccessModel@4",
    naturalDraws: 0,
    state: {
      ...model().state,
      cards: [...held, ...filler],
      hand: held.map((card) => card.physicalId),
      library: filler.map((card) => card.physicalId),
    },
    turnWindow: { byTurn, drawRule: "multiplayer" },
    sources: [],
    permissionSources: [],
    manaSources: [...lands, ...(kind === "recover" ? [target] : [])].map((card) => ({
      physicalId: card.physicalId,
      faceIndex: 0,
    })),
    events: [
      {
        eventId: "ready",
        slots: [{ zone: "battlefield", physicalIds: [target.physicalId] }],
        manaCosts: [restartFee],
      },
    ],
    supportScenarios: [
      {
        eventId: "ready",
        sourcePhysicalId: "support",
        definitionId: binding.definitionId,
        scenario:
          kind === "protect"
            ? {
                kind: "protect",
                targetPhysicalId: target.physicalId,
                threatRemoval: "destroy",
                threatIsTargeted: true,
              }
            : {
                kind: "recover",
                targetPhysicalId: target.physicalId,
                threatRemoval: "destroy",
                recastToBattlefield: recast,
              },
      },
    ],
    objectiveEventIds: ["ready"],
  };
  return { basic: selected, input };
}
it("competes with startup for protection mana and requires the actual protected component in play", () => {
  expect(
    supportEstimate(sharedPermanentSupportModel("protect", 2, "{G}")).objective.successes,
  ).toBe(0);
  expect(
    supportEstimate(sharedPermanentSupportModel("protect", 3, "{G}")).objective.successes,
  ).toBe(8);
});
it("recovers a genuinely removed component, pays its recast and reserves startup again", () => {
  expect(supportEstimate(sharedPermanentSupportModel("recover", 4)).objective.successes).toBe(8);
  expect(
    supportEstimate(sharedPermanentSupportModel("recover", 4, "{G}")).objective.successes,
  ).toBe(0);
  expect(
    supportEstimate(sharedPermanentSupportModel("recover", 4, "{0}", false)).objective.successes,
  ).toBe(0);
});

it("matches an exact small observed-policy graph when support arrival is uncertain", () => {
  const selected = sharedCounterModel(2);
  selected.input.state.hand = selected.input.state.hand.filter((id) => id !== "support");
  selected.input.state.library.unshift("support");
  const kernel = source.createSourceBoundTurnAccessSupportKernelFactory(
    selected.basic,
    selected.input,
    { ...rules, sourcePolicy: "BoundManaSourcePolicy@3" },
  )();
  const pending = [kernel.root],
    nodes = new Map<string, ReturnType<typeof kernel.getNode>>();
  for (let index = 0; index < pending.length; index++) {
    if (nodes.has(pending[index])) continue;
    const raw = kernel.getNode(pending[index]);
    const node =
      raw.kind === "decision"
        ? {
            ...raw,
            actions: raw.actions.filter(
              (action) => action.actionId === kernel.selectAction(raw.id, raw.actions),
            ),
          }
        : raw;
    nodes.set(node.id, node);
    pending.push(
      ...(node.kind === "chance"
        ? node.outcomes.map((edge) => edge.target)
        : node.kind === "decision"
          ? node.actions.map((edge) => edge.target)
          : []),
    );
  }
  const { maximumCompilerOperations: _compiler, ...budget } = selected.input.budget;
  const exact = solveSourceBoundDecision({
    schemaVersion: "FiniteObservedDecision@2",
    origin: "source-bound-compiler",
    semantics: "observed-state-chance-dag",
    root: kernel.root,
    routeIds: kernel.routeIds,
    objectiveRouteIds: kernel.objectiveRouteIds,
    nodes: [...nodes.values()],
    budget,
    compilerInputHash: kernel.modelHash,
    compilerVersion: "SourceBoundTurnAccessSupportKernel@1",
    programHashes: kernel.programHashes,
  });
  expect(exact.objectiveProbability.value).toBe(0.5);
  const sampled = supportEstimate(selected, 128);
  expect(sampled.objective.interval.low).toBeLessThanOrEqual(exact.objectiveProbability.value);
  expect(sampled.objective.interval.high).toBeGreaterThanOrEqual(exact.objectiveProbability.value);
  expect(sampled).toEqual(supportEstimate(selected, 128));
});
it("fails an exhausted support compiler budget without returning partial successes", () => {
  const selected = sharedCounterModel(2);
  selected.input.budget.maximumCompilerOperations = 1;
  expect(() => supportEstimate(selected)).toThrow(/budget|capacity/i);
});

import tutorSourceFixture from "../__fixtures__/tutor-access-fixture.json";
function sharedTutorModel(name: "Demonic Tutor" | "Vampiric Tutor" | "Entomb", byTurn = 1) {
  const selected = [
    tutorSourceFixture as unknown as Basic,
    ...["Forest", "Island", "Lotus Petal"].map(
      (name) => fixture.cases[name as keyof typeof fixture.cases] as unknown as Basic,
    ),
  ];
  const sourceBasic: Basic = {
    cardFacts: selected.flatMap((input) => structuredClone(input.cardFacts)),
    intrinsicCapabilities: {
      cards: selected.flatMap((input) => structuredClone(input.intrinsicCapabilities.cards)),
    },
  };
  for (const fact of sourceBasic.cardFacts) fact.quantity = 1;
  const fact = (name: string) => sourceBasic.cardFacts.find((card) => card.name === name)!,
    physical = (name: string) => "search-instance:" + fact(name).oracleId;
  const cards = sourceBasic.cardFacts.map((card) => ({
    physicalId: physical(card.name),
    oracleId: card.oracleId,
  }));
  const input = {
    ...model(),
    schemaVersion: "SourceBoundTurnAccessModel@5",
    knownTopCount: 1,
    naturalDraws: 0,
    state: {
      ...model().state,
      cards,
      hand: [physical(name), physical("Forest"), physical("Lotus Petal")],
      library: [
        physical("Island"),
        ...["Demonic Tutor", "Vampiric Tutor", "Entomb"]
          .filter((value) => value !== name)
          .map(physical),
      ],
    },
    turnWindow: { byTurn, drawRule: "multiplayer" },
    sources: [],
    permissionSources: [],
    manaSources: ["Forest", "Island", "Lotus Petal"].map((name) => ({
      physicalId: physical(name),
      faceIndex: 0,
    })),
    tutorSources: ["Demonic Tutor", "Vampiric Tutor", "Entomb"].map((name) => ({
      physicalId: physical(name),
      definitionId: sourceBasic.intrinsicCapabilities.cards.find(
        (card) => card.oracleId === fact(name).oracleId,
      )!.abilities[0].definitionId,
    })),
    events: [
      {
        eventId: "ready",
        slots: [
          {
            zone: name === "Entomb" ? "graveyard" : "hand",
            physicalIds: [physical(name === "Entomb" ? "Vampiric Tutor" : "Entomb")],
          },
        ],
        manaCosts: ["{0}"],
      },
    ],
    objectiveEventIds: ["ready"],
  };
  return { basic: sourceBasic, input, physical };
}
function tutorEstimate(selected: ReturnType<typeof sharedTutorModel>) {
  const create = source.createSourceBoundTurnAccessTutorKernelFactory(
      selected.basic,
      selected.input,
      { ...rules, sourcePolicy: "BoundManaSourcePolicy@3" },
    ),
    initial = create();
  return evaluateSeededPolicy(
    {
      schemaVersion: "SeededPolicyEvaluationInput@2",
      modelHash: initial.modelHash,
      policyHash: initial.policyHash,
      seed: "tutor-state-unit",
      sampleCount: 8,
      confidenceLevel: 0.95,
      intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
      routeIds: initial.routeIds,
      objectiveRouteIds: initial.objectiveRouteIds,
      budget: { maximumTransitions: 10000 },
    },
    create,
  );
}
describe("source-bound tutor arrival and payment timeline", () => {
  it("reaches a component by a paid search and cannot spend that payment again for startup", () => {
    const selected = sharedTutorModel("Demonic Tutor"),
      before = hash(selected.input);
    expect(tutorEstimate(selected).objective.successes).toBe(8);
    selected.input.events[0].manaCosts = ["{B}"];
    expect(tutorEstimate(selected).objective.successes).toBe(0);
    selected.input.events[0].manaCosts = ["{0}"];
    expect(hash(selected.input)).toBe(before);
  });
  it("never fills two absent required slots using one consumed tutor", () => {
    const selected = sharedTutorModel("Demonic Tutor");
    selected.input.events[0].slots.push({
      zone: "hand",
      physicalIds: [selected.physical("Vampiric Tutor")],
    });
    expect(tutorEstimate(selected).objective.successes).toBe(0);
  });
  it("requires a later real draw for a top tutor and keeps Entomb's destination in the graveyard", () => {
    expect(tutorEstimate(sharedTutorModel("Vampiric Tutor", 1)).objective.successes).toBe(0);
    expect(tutorEstimate(sharedTutorModel("Vampiric Tutor", 2)).objective.successes).toBe(8);
    const selected = sharedTutorModel("Entomb");
    expect(tutorEstimate(selected).objective.successes).toBe(8);
    selected.input.events[0].slots[0].zone = "hand";
    expect(tutorEstimate(selected).objective.successes).toBe(0);
  });
});

it("rejects a support declaration whose bound ability performs a different operation before sampling", () => {
  const selected = sharedPermanentSupportModel("recover", 4),
    threat = selected.basic.cardFacts.find((card) => card.name === "Counterspell")!;
  const input = {
    ...selected.input,
    supportScenarios: [
      {
        ...selected.input.supportScenarios[0],
        scenario: { kind: "counter", threatOracleId: threat.oracleId },
      },
    ],
  };
  expect(() =>
    source.createSourceBoundTurnAccessSupportKernelFactory(selected.basic, input, {
      ...rules,
      sourcePolicy: "BoundManaSourcePolicy@3",
    }),
  ).toThrow(/declared.*operation|does not.*counter|support.*kind/i);
});
it("preserves an explicit tutor model identity and rejects forged references before any trial", () => {
  const selected = sharedTutorModel("Demonic Tutor");
  selected.input.tutorSources[0].definitionId = "intrinsic:forged";
  expect(() =>
    source.createSourceBoundTurnAccessTutorKernelFactory(selected.basic, selected.input, {
      ...rules,
      sourcePolicy: "BoundManaSourcePolicy@3",
    }),
  ).toThrow(/bound|binding/i);
});

it("checks tutor sampling against an exact small observed-policy graph without reusing the startup budget", () => {
  const selected = sharedTutorModel("Demonic Tutor");
  selected.input.knownTopCount = 0;
  selected.input.events[0].manaCosts = ["{B}"];
  const create = source.createSourceBoundTurnAccessTutorKernelFactory(
      selected.basic,
      selected.input,
      { ...rules, sourcePolicy: "BoundManaSourcePolicy@3" },
    ),
    kernel = create();
  const pending = [kernel.root],
    nodes = new Map<string, ReturnType<typeof kernel.getNode>>();
  for (let index = 0; index < pending.length; index++) {
    if (nodes.has(pending[index])) continue;
    const raw = kernel.getNode(pending[index]);
    const node =
      raw.kind === "decision"
        ? {
            ...raw,
            actions: raw.actions.filter(
              (action) => action.actionId === kernel.selectAction(raw.id, raw.actions),
            ),
          }
        : raw;
    nodes.set(node.id, node);
    pending.push(
      ...(node.kind === "chance"
        ? node.outcomes.map((edge) => edge.target)
        : node.kind === "decision"
          ? node.actions.map((edge) => edge.target)
          : []),
    );
  }
  const { maximumCompilerOperations: _compiler, ...budget } = selected.input.budget;
  const exact = solveSourceBoundDecision({
    schemaVersion: "FiniteObservedDecision@2",
    origin: "source-bound-compiler",
    semantics: "observed-state-chance-dag",
    root: kernel.root,
    routeIds: kernel.routeIds,
    objectiveRouteIds: kernel.objectiveRouteIds,
    nodes: [...nodes.values()],
    budget,
    compilerInputHash: kernel.modelHash,
    compilerVersion: "SourceBoundTurnAccessTutorKernel@1",
    programHashes: kernel.programHashes,
  });
  expect(exact.objectiveProbability.value).toBeCloseTo(1 / 3, 14);
  const sampled = evaluateSeededPolicy(
    {
      schemaVersion: "SeededPolicyEvaluationInput@2",
      modelHash: kernel.modelHash,
      policyHash: kernel.policyHash,
      seed: "tutor-exact-unit",
      sampleCount: 128,
      confidenceLevel: 0.95,
      intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
      routeIds: kernel.routeIds,
      objectiveRouteIds: kernel.objectiveRouteIds,
      budget: { maximumTransitions: 100000 },
    },
    create,
  );
  expect(sampled.objective.interval.low).toBeLessThanOrEqual(exact.objectiveProbability.value);
  expect(sampled.objective.interval.high).toBeGreaterThanOrEqual(exact.objectiveProbability.value);
});

it("can search for the declared support card and shares tutor, startup and response mana", () => {
  const selected = sharedCounterModel(2);
  for (const prepared of [
    tutorSourceFixture as unknown as Basic,
    fixture.cases["Lotus Petal"] as unknown as Basic,
  ]) {
    const fact = structuredClone(
      prepared.cardFacts.find(
        (card) => card.name === (prepared === tutorSourceFixture ? "Demonic Tutor" : "Lotus Petal"),
      )!,
    );
    fact.quantity = 1;
    selected.basic.cardFacts.push(fact);
    selected.basic.intrinsicCapabilities.cards.push(
      structuredClone(
        prepared.intrinsicCapabilities.cards.find((card) => card.oracleId === fact.oracleId)!,
      ),
    );
    selected.input.state.cards.push({ physicalId: fact.name, oracleId: fact.oracleId });
    selected.input.state.hand.push(fact.name);
  }
  selected.input.state.hand = selected.input.state.hand.filter((id) => id !== "support");
  selected.input.state.library.push("support");
  selected.input.knownTopCount = 1;
  selected.input.manaSources.push({ physicalId: "Lotus Petal", faceIndex: 0 });
  const tutor = selected.basic.cardFacts.find((card) => card.name === "Demonic Tutor")!,
    ability = selected.basic.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === tutor.oracleId,
    )!.abilities[0];
  const input = {
    ...selected.input,
    schemaVersion: "SourceBoundTurnAccessModel@5",
    tutorSources: [{ physicalId: "Demonic Tutor", definitionId: ability.definitionId }],
  };
  function estimate() {
    const create = source.createSourceBoundTurnAccessTutorKernelFactory(selected.basic, input, {
        ...rules,
        sourcePolicy: "BoundManaSourcePolicy@3",
      }),
      kernel = create();
    return evaluateSeededPolicy(
      {
        schemaVersion: "SeededPolicyEvaluationInput@2",
        modelHash: kernel.modelHash,
        policyHash: kernel.policyHash,
        seed: "tutor-for-support-unit",
        sampleCount: 8,
        confidenceLevel: 0.95,
        intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
        routeIds: kernel.routeIds,
        objectiveRouteIds: kernel.objectiveRouteIds,
        budget: { maximumTransitions: 10000 },
      },
      create,
    );
  }
  expect(estimate().objective.successes).toBe(8);
  input.events[0].manaCosts = ["{U}{U}{U}"];
  expect(estimate().objective.successes).toBe(0);
}, 60000);

import singleSearchTurnFixture from "../__fixtures__/single-search-v2-fixture.json";
it("selects the extended single-search grammar explicitly in the turn kernel", () => {
  const bases = [
    singleSearchTurnFixture as unknown as Basic,
    ...["Forest", "Island", "Lotus Petal"].map(
      (name) => fixture.cases[name as keyof typeof fixture.cases] as unknown as Basic,
    ),
  ];
  const selected: Basic = {
    cardFacts: [
      ...new Map(
        bases
          .flatMap((input) => structuredClone(input.cardFacts))
          .map((card) => [card.oracleId, card]),
      ).values(),
    ],
    intrinsicCapabilities: {
      cards: [
        ...new Map(
          bases
            .flatMap((input) => structuredClone(input.intrinsicCapabilities.cards))
            .map((card) => [card.oracleId, card]),
        ).values(),
      ],
    },
  };
  for (const fact of selected.cardFacts) fact.quantity = 1;
  const id = (name: string) => selected.cardFacts.find((card) => card.name === name)!.oracleId,
    tutor = id("Worldly Tutor"),
    ability = selected.intrinsicCapabilities.cards.find((card) => card.oracleId === tutor)!
      .abilities[0];
  const hand = [tutor, id("Forest"), id("Lotus Petal")],
    rest = selected.cardFacts
      .map((card) => card.oracleId)
      .filter((oracleId) => !hand.includes(oracleId) && oracleId !== id("Island"));
  const input = {
    ...model(),
    schemaVersion: "SourceBoundTurnAccessModel@6",
    knownTopCount: 1,
    naturalDraws: 0,
    state: {
      ...model().state,
      cards: selected.cardFacts.map((card) => ({
        physicalId: card.oracleId,
        oracleId: card.oracleId,
      })),
      hand,
      library: [id("Island"), ...rest],
    },
    sources: [],
    permissionSources: [],
    manaSources: ["Forest", "Island", "Lotus Petal"].map((name) => ({
      physicalId: id(name),
      faceIndex: 0,
    })),
    tutorSources: [{ physicalId: tutor, definitionId: ability.definitionId }],
    events: [
      {
        eventId: "ready",
        slots: [{ zone: "hand", physicalIds: [id("Spellseeker")] }],
        manaCosts: ["{0}"],
      },
    ],
    turnWindow: { byTurn: 1, drawRule: "multiplayer" },
  };
  const evaluate = () => {
    const create = source.createSourceBoundTurnAccessTutorV2KernelFactory(selected, input, {
        ...rules,
        sourcePolicy: "BoundManaSourcePolicy@3",
      }),
      kernel = create();
    return evaluateSeededPolicy(
      {
        schemaVersion: "SeededPolicyEvaluationInput@2",
        modelHash: kernel.modelHash,
        policyHash: kernel.policyHash,
        seed: "narrow-tutor-turn-unit",
        sampleCount: 8,
        confidenceLevel: 0.95,
        intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
        routeIds: kernel.routeIds,
        objectiveRouteIds: kernel.objectiveRouteIds,
        budget: { maximumTransitions: 10000 },
      },
      create,
    );
  };
  expect(evaluate().objective.successes).toBe(0);
  input.turnWindow.byTurn = 2;
  expect(evaluate().objective.successes).toBe(8);
  expect(() =>
    source.createSourceBoundTurnAccessTutorKernelFactory(selected, input, {
      ...rules,
      sourcePolicy: "BoundManaSourcePolicy@3",
    }),
  ).toThrow();
}, 60000);

import permanentTurnFixture from "../__fixtures__/permanent-search-fixture.json";
function permanentTurnModel(
  name: "Spellseeker" | "Expedition Map" | "Artificer's Intuition",
  byTurn: number,
) {
  const selected = structuredClone(permanentTurnFixture) as unknown as Basic;
  const id = (name: string) => selected.cardFacts.find((card) => card.name === name)!.oracleId;
  const sourceId = id(name),
    ref = selected.intrinsicCapabilities.cards.find((card) => card.oracleId === sourceId)!
      .abilities[0];
  const cards = selected.cardFacts.map((card) => ({
    physicalId: card.oracleId,
    oracleId: card.oracleId,
  }));
  const engine = name === "Artificer's Intuition",
    manaNames = engine
      ? ["Island"]
      : name === "Expedition Map"
        ? ["Forest", "Sol Ring"]
        : ["Island", "Sol Ring"],
    hand = [
      sourceId,
      ...manaNames.map(id),
      ...(engine ? [id("Arcane Signet"), id("Lightning Greaves")] : []),
    ];
  if (engine) {
    selected.cardFacts.find((card) => card.oracleId === id("Island"))!.quantity = 2;
    cards.push({ physicalId: "second-island", oracleId: id("Island") });
  }
  const targets = engine
    ? [id("Sol Ring"), id("Expedition Map")]
    : [id(name === "Expedition Map" ? "Island" : "Demonic Tutor")];
  const rest = cards
    .map((card) => card.physicalId)
    .filter(
      (physicalId) =>
        !hand.includes(physicalId) &&
        !targets.includes(physicalId) &&
        physicalId !== "second-island",
    );
  const library = [...(engine ? ["second-island"] : []), ...rest, ...targets];
  const input = {
    ...model(),
    schemaVersion: "SourceBoundTurnAccessModel@7",
    knownTopCount: library.length,
    naturalDraws: 0,
    state: {
      ...model().state,
      cards,
      hand,
      library,
      command: [] as string[],
      exile: [] as string[],
    },
    sources: [],
    permissionSources: [],
    tutorSources: [],
    permanentTutorSources: [{ physicalId: sourceId, definitionId: ref.definitionId }],
    manaSources: engine
      ? [
          { physicalId: id("Island"), faceIndex: 0 },
          { physicalId: "second-island", faceIndex: 0 },
        ]
      : manaNames.map((name) => ({ physicalId: id(name), faceIndex: 0 })),
    events: [
      {
        eventId: "ready",
        slots: targets.map((physicalId) => ({ zone: "hand", physicalIds: [physicalId] })),
        manaCosts: ["{0}"],
      },
    ],
    turnWindow: { byTurn, drawRule: "multiplayer" },
  };
  return { basic: selected, input, id };
}
function permanentEstimate(selected: ReturnType<typeof permanentTurnModel>) {
  const create = source.createSourceBoundTurnAccessPermanentTutorKernelFactory(
      selected.basic,
      selected.input,
      { ...rules, sourcePolicy: "BoundManaSourcePolicy@3" },
    ),
    kernel = create();
  return evaluateSeededPolicy(
    {
      schemaVersion: "SeededPolicyEvaluationInput@2",
      modelHash: kernel.modelHash,
      policyHash: kernel.policyHash,
      seed: "permanent-tutor-unit",
      sampleCount: 8,
      confidenceLevel: 0.95,
      intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
      routeIds: kernel.routeIds,
      objectiveRouteIds: kernel.objectiveRouteIds,
      budget: { maximumTransitions: 10000 },
    },
    create,
  );
}
it("deploys entry and activated tutors through real resource turns before searching", () => {
  expect(source).toHaveProperty("createSourceBoundTurnAccessPermanentTutorKernelFactory");
  expect(permanentEstimate(permanentTurnModel("Spellseeker", 1)).objective.successes).toBe(0);
  expect(permanentEstimate(permanentTurnModel("Spellseeker", 2)).objective.successes).toBe(8);
  expect(permanentEstimate(permanentTurnModel("Expedition Map", 1)).objective.successes).toBe(0);
  expect(permanentEstimate(permanentTurnModel("Expedition Map", 2)).objective.successes).toBe(8);
}, 60000);
it("uses a repeatable tutor twice without reusing a discarded card or its mana", () => {
  const selected = permanentTurnModel("Artificer's Intuition", 3);
  expect(permanentEstimate(selected).objective.successes).toBe(8);
  selected.input.state.hand = selected.input.state.hand.filter(
    (physicalId) => physicalId !== selected.id("Lightning Greaves"),
  );
  selected.input.state.exile = [selected.id("Lightning Greaves")];
  expect(permanentEstimate(selected).objective.successes).toBe(0);
}, 60000);

it("casts a declared commander tutor from the actual command zone and rejects a forged fresh-deck zone", () => {
  const selected = permanentTurnModel("Spellseeker", 2),
    sourceId = selected.id("Spellseeker");
  selected.basic.cardFacts.find((card) => card.oracleId === sourceId)!.zone = "command";
  selected.input.state.hand = selected.input.state.hand.filter((id) => id !== sourceId);
  selected.input.state.command = [sourceId];
  expect(permanentEstimate(selected).objective.successes).toBe(8);
  selected.basic.cardFacts.find((card) => card.oracleId === sourceId)!.zone = "main";
  expect(() => permanentEstimate(selected)).toThrow(
    /command.*zone|fresh.*command|commander.*identity/i,
  );
}, 60000);
it("matches an exact small permanent-tutor policy before comparing the sampled interval", () => {
  const selected = permanentTurnModel("Expedition Map", 1);
  selected.input.knownTopCount = 0;
  const create = source.createSourceBoundTurnAccessPermanentTutorKernelFactory(
      selected.basic,
      selected.input,
      { ...rules, sourcePolicy: "BoundManaSourcePolicy@3" },
    ),
    kernel = create(),
    pending = [kernel.root],
    nodes = new Map<string, ReturnType<typeof kernel.getNode>>();
  for (let index = 0; index < pending.length; index++) {
    if (nodes.has(pending[index])) continue;
    const raw = kernel.getNode(pending[index]),
      node =
        raw.kind === "decision"
          ? {
              ...raw,
              actions: raw.actions.filter(
                (action) => action.actionId === kernel.selectAction(raw.id, raw.actions),
              ),
            }
          : raw;
    nodes.set(node.id, node);
    pending.push(
      ...(node.kind === "chance"
        ? node.outcomes.map((edge) => edge.target)
        : node.kind === "decision"
          ? node.actions.map((edge) => edge.target)
          : []),
    );
  }
  const { maximumCompilerOperations: _ops, ...budget } = selected.input.budget;
  const exact = solveSourceBoundDecision({
    schemaVersion: "FiniteObservedDecision@2",
    origin: "source-bound-compiler",
    semantics: "observed-state-chance-dag",
    root: kernel.root,
    routeIds: kernel.routeIds,
    objectiveRouteIds: kernel.objectiveRouteIds,
    nodes: [...nodes.values()],
    budget,
    compilerInputHash: kernel.modelHash,
    compilerVersion: "SourceBoundTurnAccessPermanentTutorKernel@1",
    programHashes: kernel.programHashes,
  });
  expect(exact.objectiveProbability.value).toBeCloseTo(1 / 7, 14);
  const estimate = evaluateSeededPolicy(
    {
      schemaVersion: "SeededPolicyEvaluationInput@2",
      modelHash: kernel.modelHash,
      policyHash: kernel.policyHash,
      seed: "permanent-exact-unit",
      sampleCount: 128,
      confidenceLevel: 0.95,
      intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
      routeIds: kernel.routeIds,
      objectiveRouteIds: kernel.objectiveRouteIds,
      budget: { maximumTransitions: 10000 },
    },
    create,
  );
  expect(estimate.objective.interval.low).toBeLessThanOrEqual(exact.objectiveProbability.value);
  expect(estimate.objective.interval.high).toBeGreaterThanOrEqual(exact.objectiveProbability.value);
}, 60000);

import comboFrameFixture from "../__fixtures__/combo-readiness-fixture.json";
import startingFrameSource from "../__fixtures__/starting-frame-fixture.json";
import { createSemanticArtifactHash as frameSourceHash } from "@/lib/workflow/semantic-cache";
import { compileComboReadiness } from "../access/combo-readiness";
import freePaymentFixture from "../__fixtures__/free-payment-fixture.json";
import componentFixture from "../__fixtures__/component-deploy-fixture.json";

function physicalCounterWindow(spare = false) {
  const basic = structuredClone(freePaymentFixture) as unknown as Basic,
    force = basic.cardFacts.find((fact) => fact.name === "Force of Will")!,
    blue = basic.cardFacts.find((fact) => fact.name === "Fierce Guardianship")!,
    commander = basic.cardFacts.find((fact) => fact.zone === "command")!,
    profile = basic.intrinsicCapabilities.cards.find((card) => card.oracleId === force.oracleId)!,
    spell = profile.abilities.find(
      (binding) =>
        profile.profile.abilities[Number(binding.pointer.split("/")[2])].kind === "spell",
    )!,
    alternative = profile.abilities.find(
      (binding) =>
        profile.profile.abilities[Number(binding.pointer.split("/")[2])].kind === "static",
    )!;
  blue.quantity = spare ? 2 : 1;
  const cards = [
      { physicalId: "support", oracleId: force.oracleId },
      { physicalId: "required", oracleId: blue.oracleId },
      { physicalId: "commander", oracleId: commander.oracleId },
      ...(spare ? [{ physicalId: "spare", oracleId: blue.oracleId }] : []),
    ],
    hand = ["support", "required", ...(spare ? ["spare"] : [])];
  return {
    basic,
    state: {
      cards,
      hand,
      library: [],
      battlefield: [],
      graveyard: [],
      exile: [],
      command: ["commander"],
      knownPhysicalIds: hand,
      phase: "response" as const,
      life: 40,
      mana: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
      permanents: {},
      turn: 1,
      landsPlayedThisTurn: 0,
      drawRule: "multiplayer" as const,
    },
    declaration: {
      eventId: "ready",
      sourcePhysicalId: "support",
      definitionId: spell.definitionId,
      alternativeDefinitionId: alternative.definitionId,
      scenario: { kind: "counter", threatOracleId: force.oracleId },
    },
    event: {
      eventId: "ready",
      slots: [{ zone: "hand", physicalIds: ["required"] }],
      manaCosts: ["{0}"],
    },
  };
}

it("does not count the required physical component again after pitching it to a response", () => {
  expect(source).toHaveProperty("createBoundPhysicalSupportExecutor");
  const selected = physicalCounterWindow(),
    before = hash(selected),
    receipt = source
      .createBoundPhysicalSupportExecutor(selected.basic, {
        ...rules,
        declaration: selected.declaration,
        event: selected.event,
        population: selected.state.cards,
      })
      .execute(selected.state);
  expect(receipt.status).toBe("not-ready");
  expect(receipt.resolutions).toHaveLength(1);
  expect(receipt.resolutions[0].state.exile).toEqual(["required"]);
  expect(receipt.transitions).toEqual([]);
  expect(hash(selected)).toBe(before);
});

it("chooses a spare physical copy as a response payment while preserving the required copy", () => {
  expect(source).toHaveProperty("createBoundPhysicalSupportExecutor");
  const selected = physicalCounterWindow(true),
    receipt = source
      .createBoundPhysicalSupportExecutor(selected.basic, {
        ...rules,
        declaration: selected.declaration,
        event: selected.event,
        population: selected.state.cards,
      })
      .execute(selected.state);
  expect(receipt.status).toBe("ready");
  expect(receipt.resolutions).toHaveLength(2);
  expect(receipt.transitions).toHaveLength(1);
  expect(receipt.transitions[0].state.hand).toEqual(["required"]);
  expect(receipt.transitions[0].state.exile).toEqual(["spare"]);
  expect(receipt.transitions[0].state.graveyard).toEqual(["support"]);
  expect(receipt.transitions[0].state.life).toBe(39);
});
it("checks bound source starting zones in the turn kernel without projecting a graveyard or commander into hand", () => {
  expect(source).toHaveProperty("createSourceBoundTurnAccessStartingFrameKernelFactory");
  const bound = structuredClone(
      comboFrameFixture.cases["oracle-consultation"],
    ) as unknown as Parameters<typeof compileComboReadiness>[0],
    snapshot = bound.basic.snapshot.contentHash;
  const prepared = startingFrameSource.basic;
  expect(prepared.snapshot.contentHash).toBe(snapshot);
  const basic = structuredClone(prepared) as unknown as Basic & {
    snapshot: { contentHash: string };
  };
  bound.basic.cardFacts = basic.cardFacts;
  const procedure = bound.candidate.sourceProcedure;
  procedure.uses[0].zoneLocations = { status: "present", value: ["G"] };
  procedure.uses[1].zoneLocations = { status: "present", value: ["C"] };
  procedure.uses[1].mustBeCommander = { status: "present", value: true };
  procedure.manaNeeded = { status: "present", value: "" };
  basic.cardFacts.find((fact) => fact.oracleId === bound.candidate.components[1].oracleId)!.zone =
    "command";
  const {
    provenance,
    recordContentHash,
    sourceEvidenceHash: _e,
    contentHash: _c,
    ...body
  } = procedure;
  procedure.contentHash = frameSourceHash(body);
  procedure.sourceEvidenceHash = frameSourceHash({ ...provenance, recordContentHash });
  bound.candidate.components.forEach((component, index) => {
    component.sourceZoneLocations = procedure.uses[index].zoneLocations;
    component.sourceMustBeCommander = procedure.uses[index].mustBeCommander;
  });
  const old = bound.candidate.candidateId;
  bound.candidate.candidateId =
    "combo-candidate:" +
    frameSourceHash({
      deckSnapshotHash: bound.candidate.deckSnapshotHash,
      sourceContentHash: bound.candidate.sourceContentHash,
      sourceRecordId: procedure.recordId,
      procedureContentHash: procedure.contentHash,
      componentOracleIds: bound.candidate.components.map((c) => c.oracleId),
      templateBindings: bound.candidate.templateBindings,
    });
  bound.route.candidateIds = bound.route.candidateIds.map((id) =>
    id === old ? bound.candidate.candidateId : id,
  );
  bound.ledger.comboStatuses.find((status) => status.candidateId === old)!.candidateId =
    bound.candidate.candidateId;
  const program = compileComboReadiness(bound),
    cards = basic.cardFacts.flatMap((fact) =>
      Array.from({ length: fact.quantity }, (_, index) => ({
        physicalId: fact.oracleId + ":" + index,
        oracleId: fact.oracleId,
      })),
    ),
    physical = (oracleId: string) => cards.find((card) => card.oracleId === oracleId)!.physicalId,
    graveyard = [physical(bound.candidate.components[0].oracleId)],
    command = cards
      .filter(
        (card) =>
          basic.cardFacts.find((fact) => fact.oracleId === card.oracleId)!.zone === "command",
      )
      .map((card) => card.physicalId),
    input = {
      ...model(),
      schemaVersion: "SourceBoundTurnAccessModel@8",
      knownTopCount: 0,
      naturalDraws: 0,
      state: {
        ...model().state,
        cards,
        hand: [] as string[],
        library: cards
          .map((card) => card.physicalId)
          .filter((id) => !graveyard.includes(id) && !command.includes(id)),
        graveyard,
        command,
      },
      sources: [],
      manaSources: [],
      permissionSources: [],
      tutorSources: [],
      permanentTutorSources: [],
      startingFrames: [{ eventId: "ready", input: bound, program }],
      events: [
        {
          eventId: "ready",
          slots: program.slots.map((slot) => ({
            zone: slot.zones[0],
            physicalIds: slot.oracleIds.flatMap((oracleId) =>
              cards.filter((card) => card.oracleId === oracleId).map((card) => card.physicalId),
            ),
          })),
          manaCosts: ["{0}"],
        },
      ],
      turnWindow: { byTurn: 1, drawRule: "multiplayer" },
    };
  const evaluate = () => {
    const create = source.createSourceBoundTurnAccessStartingFrameKernelFactory(basic, input, {
        ...rules,
        sourcePolicy: "BoundManaSourcePolicy@3",
      }),
      kernel = create();
    return evaluateSeededPolicy(
      {
        schemaVersion: "SeededPolicyEvaluationInput@2",
        modelHash: kernel.modelHash,
        policyHash: kernel.policyHash,
        seed: "starting-zone-unit",
        sampleCount: 8,
        confidenceLevel: 0.95,
        intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
        routeIds: kernel.routeIds,
        objectiveRouteIds: kernel.objectiveRouteIds,
        budget: { maximumTransitions: 10000 },
      },
      create,
    );
  };
  expect(evaluate().objective.successes).toBe(8);
  input.state.hand = graveyard;
  input.state.graveyard = [];
  expect(evaluate().objective.successes).toBe(0);
  const wrong = structuredClone(input);
  wrong.events[0].manaCosts = ["{1}"];
  expect(() =>
    source.createSourceBoundTurnAccessStartingFrameKernelFactory(basic, wrong, {
      ...rules,
      sourcePolicy: "BoundManaSourcePolicy@3",
    }),
  ).toThrow(/starting.*payment|source.*payment/i);
}, 60000);

import type { ManaWindowState } from "../access/mana-window";
import { createBoundManaExecutor } from "../access/mana-window";
function physicalRecoveryState() {
  const selected = sharedPermanentSupportModel("recover", 3),
    state = structuredClone(selected.input.state) as unknown as ManaWindowState;
  state.hand = ["support"];
  state.battlefield = ["land-a", "land-b", "land-c", "creature"];
  Object.assign(state, {
    turn: 3,
    landsPlayedThisTurn: 0,
    drawRule: "multiplayer",
    permanents: Object.fromEntries(
      state.battlefield.map((id) => [
        id,
        { faceIndex: 0, enteredTurn: 1, controllerSinceTurn: 1, tapped: false },
      ]),
    ),
  });
  state.mana.G = 6;
  return { basic: selected.basic, state, declaration: selected.input.supportScenarios[0] };
}
it("physically pays startup, restores the chosen card, and pays restart without reusing mana", () => {
  expect(source).toHaveProperty("createBoundPhysicalRecoveryExecutor");
  const selected = physicalRecoveryState(),
    before = hash(selected.state),
    executor = source.createBoundPhysicalRecoveryExecutor(selected.basic, {
      ...rules,
      declaration: selected.declaration,
      population: selected.state.cards,
    });
  const result = executor.execute(selected.state, ["{G}"]);
  expect(result.status).toBe("ready");
  expect(result.transitions.length).toBeGreaterThan(0);
  const after = result.transitions[0].state;
  expect(after.mana.G).toBe(0);
  expect(after.battlefield).toContain("support");
  expect(after.battlefield).toContain("creature");
  expect(after.permanents.creature.controllerSinceTurn).toBe(3);
  expect(after.permanents.support.enteredTurn).toBe(3);
  expect(hash(selected.state)).toBe(before);
  const resource = createBoundManaExecutor({
      basic: selected.basic,
      ...rules,
      sourcePolicy: "BoundManaSourcePolicy@3",
    }),
    program = resource.compile({
      oracleId: after.cards.find((card) => card.physicalId === "creature")!.oracleId,
      faceIndex: 0,
    });
  if (!program.supported) throw Error(program.reason);
  expect(
    resource.execute(after, {
      kind: "activate",
      physicalId: "creature",
      modeId: program.program.modes[0].modeId,
    }).transitions,
  ).toEqual([]);
  selected.state.mana.G = 5;
  expect(executor.execute(selected.state, ["{G}"]).status).toBe("not-ready");
});
it("does not recover another copy when the declared removed physical card was exiled", () => {
  const selected = physicalRecoveryState(),
    creature = selected.state.cards.find((card) => card.physicalId === "creature")!;
  selected.basic.cardFacts.find((card) => card.oracleId === creature.oracleId)!.quantity++;
  selected.state.cards.push({ physicalId: "other-creature", oracleId: creature.oracleId });
  selected.state.graveyard.push("other-creature");
  selected.declaration.scenario = {
    kind: "recover",
    targetPhysicalId: "creature",
    threatRemoval: "exile",
    recastToBattlefield: true,
  };
  const executor = source.createBoundPhysicalRecoveryExecutor(selected.basic, {
      ...rules,
      declaration: selected.declaration,
      population: selected.state.cards,
    }),
    result = executor.execute(selected.state, ["{G}"]);
  expect(result.status).toBe("not-ready");
  expect(result.transitions).toEqual([]);
  expect(selected.state.graveyard).toEqual(["other-creature"]);
});
it("keeps a return-to-hand resolution separate from restoring a battlefield slot", () => {
  const selected = physicalRecoveryState();
  selected.declaration.scenario = {
    kind: "recover",
    targetPhysicalId: "creature",
    threatRemoval: "destroy",
    recastToBattlefield: false,
  };
  const executor = source.createBoundPhysicalRecoveryExecutor(selected.basic, {
      ...rules,
      declaration: selected.declaration,
      population: selected.state.cards,
    }),
    result = executor.execute(selected.state, ["{G}"]);
  expect(result.status).toBe("not-ready");
  expect(result.resolutions.some((row) => row.state.hand.includes("creature"))).toBe(true);
  expect(result.transitions).toEqual([]);
});

import {
  createComboStartingFrameExecutor,
  type ComboReadinessInput,
} from "../access/combo-readiness";
/** Source-schema fuzz only; no new product route or semantic acceptance. */
function physicalRecoveryFrameProgram(
  selected: { basic: Basic; state: { cards: Array<{ physicalId: string; oracleId: string }> } },
  stateText = "without summoning sickness",
  lifeMinimum?: number,
  startup = "{G}",
  zone = "B",
  physicalId = "creature",
) {
  const input = structuredClone(
      comboFrameFixture.cases["oracle-consultation"],
    ) as unknown as ComboReadinessInput,
    target = selected.basic.cardFacts.find(
      (fact) =>
        fact.oracleId ===
        selected.state.cards.find((card) => card.physicalId === physicalId)!.oracleId,
    )!,
    candidate = input.candidate,
    procedure = candidate.sourceProcedure,
    old = candidate.candidateId;
  input.basic.cardFacts = selected.basic.cardFacts;
  const use = structuredClone(procedure.uses[0]);
  use.name = target.name;
  use.oracleId = { status: "present", value: target.oracleId };
  use.zoneLocations = { status: "present", value: [zone] };
  use.battlefieldCardState = { status: "present", value: stateText };
  procedure.uses = [use];
  procedure.manaNeeded = { status: "present", value: startup };
  procedure.easyPrerequisites = { status: "present", value: "" };
  procedure.notablePrerequisites = {
    status: "present",
    value: lifeMinimum === undefined ? "" : "Your life total is at least " + lifeMinimum + ".",
  };
  procedure.description = { status: "present", value: "Declared starting-state schema fixture." };
  procedure.requires = { status: "present", value: [] };
  candidate.templateBindings = [];
  candidate.components = [
    {
      ...candidate.components[0],
      oracleId: target.oracleId,
      name: target.name,
      sourceName: target.name,
      sourceZoneLocations: use.zoneLocations,
      sourceUsedFace: use.usedFace,
      sourceMustBeCommander: use.mustBeCommander,
    },
  ];
  const {
    provenance,
    recordContentHash,
    sourceEvidenceHash: _e,
    contentHash: _c,
    ...body
  } = procedure;
  procedure.contentHash = frameSourceHash(body);
  procedure.sourceEvidenceHash = frameSourceHash({ ...provenance, recordContentHash });
  candidate.candidateId =
    "combo-candidate:" +
    frameSourceHash({
      deckSnapshotHash: candidate.deckSnapshotHash,
      sourceContentHash: candidate.sourceContentHash,
      sourceRecordId: procedure.recordId,
      procedureContentHash: procedure.contentHash,
      componentOracleIds: [target.oracleId],
      templateBindings: [],
    });
  input.route.components = [target.oracleId];
  input.route.templateOracleIds = [];
  input.route.candidateIds = [candidate.candidateId];
  const status = input.ledger.comboStatuses.find((status) => status.candidateId === old)!;
  status.candidateId = candidate.candidateId;
  status.components = [target.oracleId];
  input.ledger.comboStatuses = [status];
  return { input, program: compileComboReadiness(input) };
}
function physicalRecoveryFrame(
  selected: ReturnType<typeof physicalRecoveryState>,
  stateText = "without summoning sickness",
  lifeMinimum?: number,
) {
  const bound = physicalRecoveryFrameProgram(selected, stateText, lifeMinimum);
  return createComboStartingFrameExecutor(bound.input, bound.program);
}
it("rechecks the bound frame's real control timing and rejects a substituted startup fee", () => {
  const selected = physicalRecoveryState(),
    frame = physicalRecoveryFrame(selected),
    executor = source.createBoundPhysicalRecoveryExecutor(selected.basic, {
      ...rules,
      declaration: selected.declaration,
      population: selected.state.cards,
    }),
    result = executor.execute(selected.state, ["{G}"], frame);
  expect(result.status).toBe("not-ready");
  expect(result.resolutions.length).toBeGreaterThan(0);
  expect(result.transitions).toEqual([]);
  expect(
    executor.execute(selected.state, ["{G}"], physicalRecoveryFrame(selected, "")).status,
  ).toBe("ready");
  expect(() => executor.execute(selected.state, ["{0}"], frame)).toThrow(
    /startup.*binding|startup.*payment/i,
  );
});
it("spends a reanimation's actual life loss before rechecking the restart life premise", () => {
  const selected = physicalRecoveryState(),
    sourceFact = structuredClone(
      supportFixture.cardFacts.find((fact) => fact.name === "Reanimate")!,
    ) as Basic["cardFacts"][number],
    sourceProfile = structuredClone(
      supportFixture.intrinsicCapabilities.cards.find(
        (card) => card.oracleId === sourceFact.oracleId,
      )!,
    ) as Basic["intrinsicCapabilities"]["cards"][number];
  selected.basic.cardFacts.push(sourceFact);
  selected.basic.intrinsicCapabilities.cards.push(sourceProfile);
  selected.state.cards.push({ physicalId: "reanimation", oracleId: sourceFact.oracleId });
  selected.state.hand = ["reanimation"];
  selected.state.library.push("support");
  selected.state.mana = { W: 0, U: 0, B: 1, R: 0, G: 2, C: 0 };
  selected.declaration.sourcePhysicalId = "reanimation";
  selected.declaration.definitionId = sourceProfile.abilities[0].definitionId;
  selected.declaration.scenario = {
    kind: "recover",
    targetPhysicalId: "creature",
    threatRemoval: "destroy",
    recastToBattlefield: false,
  };
  const executor = source.createBoundPhysicalRecoveryExecutor(selected.basic, {
    ...rules,
    declaration: selected.declaration,
    population: selected.state.cards,
  });
  const result = executor.execute(selected.state, ["{G}"], physicalRecoveryFrame(selected, "", 40));
  expect(result.status).toBe("not-ready");
  expect(result.resolutions[0].state.life).toBe(39);
  const ready = executor.execute(selected.state, ["{G}"], physicalRecoveryFrame(selected, "", 39));
  expect(ready.status).toBe("ready");
  expect(ready.transitions[0].state.mana).toEqual({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
});

it("keeps the printed tapped entry when a legal optional recovery returns a land directly", () => {
  const selected = physicalRecoveryState(),
    land = structuredClone(fixture.cases["Irrigated Farmland"]) as unknown as Basic,
    titan = supportFixture.cardFacts.find((fact) => fact.name === "Sun Titan")!,
    titanProfile = supportFixture.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === titan.oracleId,
    )!,
    old = selected.state.cards.find((card) => card.physicalId === "creature")!.oracleId;
  selected.basic.cardFacts = selected.basic.cardFacts.filter((fact) => fact.oracleId !== old);
  selected.basic.intrinsicCapabilities.cards = selected.basic.intrinsicCapabilities.cards.filter(
    (card) => card.oracleId !== old,
  );
  selected.basic.cardFacts.push(...land.cardFacts);
  selected.basic.intrinsicCapabilities.cards.push(...land.intrinsicCapabilities.cards);
  selected.state.cards.find((card) => card.physicalId === "creature")!.oracleId =
    land.cardFacts[0].oracleId;
  selected.basic.cardFacts.push(structuredClone(titan) as Basic["cardFacts"][number]);
  selected.basic.intrinsicCapabilities.cards.push(
    structuredClone(titanProfile) as Basic["intrinsicCapabilities"]["cards"][number],
  );
  selected.state.cards.push({ physicalId: "titan", oracleId: titan.oracleId });
  selected.state.hand = ["titan"];
  selected.state.library.push("support");
  selected.state.mana = { W: 2, U: 0, B: 0, R: 0, G: 0, C: 4 };
  selected.declaration.sourcePhysicalId = "titan";
  selected.declaration.definitionId = titanProfile.abilities.find(
    (binding) => binding.pointer === "/abilities/1",
  )!.definitionId;
  selected.declaration.scenario = {
    kind: "recover",
    targetPhysicalId: "creature",
    threatRemoval: "destroy",
    recastToBattlefield: false,
  };
  const executor = source.createBoundPhysicalRecoveryExecutor(selected.basic, {
      ...rules,
      declaration: selected.declaration,
      population: selected.state.cards,
    }),
    result = executor.execute(selected.state, ["{0}"]);
  expect(result.status).toBe("ready");
  expect(result.transitions[0].state.permanents.creature.tapped).toBe(true);
  expect(result.transitions[0].state.permanents.creature.controllerSinceTurn).toBe(3);
  expect(result.transitions[0].state.battlefield).toContain("titan");
});

it("samples physical restoration in the source-bound turn kernel and retains the old rejection boundary", () => {
  expect(source).toHaveProperty("createSourceBoundTurnAccessPhysicalRecoveryKernelFactory");
  const selected = sharedPermanentSupportModel("recover", 3),
    bound = physicalRecoveryFrameProgram(physicalRecoveryState(), "", undefined, "{0}"),
    basic = { ...selected.basic, snapshot: bound.input.basic.snapshot },
    input = {
      ...selected.input,
      schemaVersion: "SourceBoundTurnAccessModel@10",
      permissionSources: [],
      tutorSources: [],
      permanentTutorSources: [],
      chanceEquivalence: "source-predicate-classes@1",
      recoveryModel: "physical-bound-restoration@1",
      startingFrames: [{ eventId: "ready", ...bound }],
    };
  const evaluate = () => {
    const create = source.createSourceBoundTurnAccessPhysicalRecoveryKernelFactory(basic, input, {
        ...rules,
        sourcePolicy: "BoundManaSourcePolicy@3",
      }),
      kernel = create();
    return evaluateSeededPolicy(
      {
        schemaVersion: "SeededPolicyEvaluationInput@2",
        modelHash: kernel.modelHash,
        policyHash: kernel.policyHash,
        seed: "physical-recovery-turn-unit",
        sampleCount: 8,
        confidenceLevel: 0.95,
        intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
        routeIds: kernel.routeIds,
        objectiveRouteIds: kernel.objectiveRouteIds,
        budget: { maximumTransitions: 100000 },
      },
      create,
    );
  };
  expect(evaluate().objective.successes).toBe(8);
  input.startingFrames = [
    {
      eventId: "ready",
      ...physicalRecoveryFrameProgram(
        physicalRecoveryState(),
        "without summoning sickness",
        undefined,
        "{0}",
      ),
    },
  ];
  expect(evaluate().objective.successes).toBe(0);
  const { recoveryModel: _m, ...legacy } = input;
  expect(() =>
    source.createSourceBoundTurnAccessStartingFrameV2KernelFactory(
      basic,
      { ...legacy, schemaVersion: "SourceBoundTurnAccessModel@9" },
      { ...rules, sourcePolicy: "BoundManaSourcePolicy@3" },
    ),
  ).toThrow(/recovery.*physical.*revalidation/i);
}, 60000);

it("rejects a recovery window with a battlefield object whose ongoing effects are not represented", () => {
  const selected = physicalRecoveryState(),
    fact = structuredClone(
      supportFixture.cardFacts.find((fact) => fact.name === "Lightning Greaves")!,
    ) as Basic["cardFacts"][number],
    profile = structuredClone(
      supportFixture.intrinsicCapabilities.cards.find((card) => card.oracleId === fact.oracleId)!,
    ) as Basic["intrinsicCapabilities"]["cards"][number];
  selected.basic.cardFacts.push(fact);
  selected.basic.intrinsicCapabilities.cards.push(profile);
  selected.state.cards.push({ physicalId: "equipment", oracleId: fact.oracleId });
  selected.state.battlefield.push("equipment");
  selected.state.permanents.equipment = {
    faceIndex: 0,
    enteredTurn: 1,
    controllerSinceTurn: 1,
    tapped: false,
  };
  const result = source
    .createBoundPhysicalRecoveryExecutor(selected.basic, {
      ...rules,
      declaration: selected.declaration,
      population: selected.state.cards,
    })
    .execute(selected.state, ["{G}"]);
  expect(result.status).toBe("unsupported");
  expect(result.transitions).toEqual([]);
  expect(result.resolutions).toEqual([]);
});

it("rechecks source-frame life after an actual alternative response payment", () => {
  const selected = physicalCounterWindow(true),
    bound = physicalRecoveryFrameProgram(selected, "", 40, "{0}", "H", "required"),
    frame = createComboStartingFrameExecutor(bound.input, bound.program);
  expect(frame).toHaveProperty("inspect");
  const executor = source.createBoundPhysicalSupportExecutor(selected.basic, {
    ...rules,
    declaration: selected.declaration,
    event: selected.event,
    population: selected.state.cards,
  });
  expect(executor.execute(selected.state, frame).status).toBe("not-ready");
  const allowed = physicalRecoveryFrameProgram(selected, "", 39, "{0}", "H", "required");
  expect(
    executor.execute(
      selected.state,
      createComboStartingFrameExecutor(allowed.input, allowed.program),
    ).status,
  ).toBe("ready");
});

it("inspects remaining source conditions without charging the already-paid startup twice", () => {
  const selected = physicalCounterWindow(true);
  selected.state.mana.U = 1;
  selected.event.manaCosts = ["{U}"];
  const bound = physicalRecoveryFrameProgram(selected, "", undefined, "{U}", "H", "required"),
    frame = createComboStartingFrameExecutor(bound.input, bound.program);
  expect(frame).toHaveProperty("inspect");
  const receipt = source
    .createBoundPhysicalSupportExecutor(selected.basic, {
      ...rules,
      declaration: selected.declaration,
      event: selected.event,
      population: selected.state.cards,
    })
    .execute(selected.state, frame);
  expect(receipt.status).toBe("ready");
  expect(receipt.transitions[0].state.mana.U).toBe(0);
  expect(frame.execute(receipt.transitions[0].state).status).toBe("not-ready");
  expect(frame.inspect(receipt.transitions[0].state).status).toBe("ready");
});

it("uses physical response payments in the observed turn kernel under a new explicit method", () => {
  expect(source).toHaveProperty("createSourceBoundTurnAccessPhysicalSupportKernelFactory");
  function evaluate(spare: boolean, legacy = false) {
    const selected = physicalCounterWindow(spare),
      filler = structuredClone(facts.find((fact) => fact.name === "Forest")!);
    filler.quantity = 6;
    selected.basic.cardFacts.push(filler);
    selected.basic.intrinsicCapabilities.cards.push(
      structuredClone(
        basic.intrinsicCapabilities.cards.find((card) => card.oracleId === filler.oracleId)!,
      ),
    );
    const fillerCards = Array.from({ length: 6 }, (_, i) => ({
        physicalId: "filler:" + i,
        oracleId: filler.oracleId,
      })),
      sourceBasic = {
        ...selected.basic,
        snapshot: comboFrameFixture.cases["oracle-consultation"].basic.snapshot,
      },
      input = {
        schemaVersion: legacy ? "SourceBoundTurnAccessModel@10" : "SourceBoundTurnAccessModel@11",
        knownTopCount: 0,
        naturalDraws: 0,
        state: {
          cards: [...selected.state.cards, ...fillerCards],
          hand: selected.state.hand,
          library: fillerCards.map((card) => card.physicalId),
          battlefield: selected.state.battlefield,
          graveyard: selected.state.graveyard,
          exile: selected.state.exile,
          command: selected.state.command,
          knownPhysicalIds: selected.state.knownPhysicalIds,
          phase: "main",
          life: selected.state.life,
          mana: selected.state.mana,
        },
        sources: [],
        manaSources: [],
        permissionSources: [],
        tutorSources: [],
        permanentTutorSources: [],
        startingFrames: [],
        chanceEquivalence: "source-predicate-classes@1",
        recoveryModel: "physical-bound-restoration@1",
        ...(legacy ? {} : { sharedSupportModel: "physical-cost-objects@1" }),
        events: [selected.event],
        supportScenarios: [selected.declaration],
        objectiveEventIds: ["ready"],
        turnWindow: { byTurn: 1, drawRule: "multiplayer" },
        budget: model().budget,
      },
      create = (
        legacy
          ? source.createSourceBoundTurnAccessPhysicalRecoveryKernelFactory
          : source.createSourceBoundTurnAccessPhysicalSupportKernelFactory
      )(sourceBasic, input, { ...rules, sourcePolicy: "BoundManaSourcePolicy@3" }),
      kernel = create();
    return evaluateSeededPolicy(
      {
        schemaVersion: "SeededPolicyEvaluationInput@2",
        modelHash: kernel.modelHash,
        policyHash: kernel.policyHash,
        seed: "physical-counter-turn-unit",
        sampleCount: 8,
        confidenceLevel: 0.95,
        intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
        routeIds: kernel.routeIds,
        objectiveRouteIds: kernel.objectiveRouteIds,
        budget: { maximumTransitions: 10000 },
      },
      create,
    );
  }
  expect(evaluate(false).objective.successes).toBe(0);
  expect(evaluate(true).objective.successes).toBe(8);
  expect(evaluate(false, true).modelHash).not.toBe(evaluate(false).modelHash);
});

it("does not ignore an unmodeled battlefield effect while checking physical response payments", () => {
  const selected = physicalCounterWindow(true),
    fact = structuredClone(
      supportFixture.cardFacts.find((fact) => fact.name === "Lightning Greaves")!,
    ) as Basic["cardFacts"][number],
    profile = structuredClone(
      supportFixture.intrinsicCapabilities.cards.find((card) => card.oracleId === fact.oracleId)!,
    ) as Basic["intrinsicCapabilities"]["cards"][number];
  selected.basic.cardFacts.push(fact);
  selected.basic.intrinsicCapabilities.cards.push(profile);
  const state = {
      ...selected.state,
      cards: [...selected.state.cards, { physicalId: "equipment", oracleId: fact.oracleId }],
      battlefield: ["equipment"],
      permanents: {
        equipment: { faceIndex: 0, enteredTurn: 1, controllerSinceTurn: 1, tapped: false },
      },
    },
    receipt = source
      .createBoundPhysicalSupportExecutor(selected.basic, {
        ...rules,
        declaration: selected.declaration,
        event: selected.event,
        population: state.cards,
      })
      .execute(state);
  expect(receipt.status).toBe("unsupported");
  expect(receipt.resolutions).toEqual([]);
  expect(receipt.transitions).toEqual([]);
});

it("preserves alternative hand-payment eligibility in chance equivalence classes", () => {
  const selected = physicalCounterWindow(),
    filler = structuredClone(facts.find((fact) => fact.name === "Forest")!),
    blue = structuredClone(
      supportFixture.cardFacts.find((fact) => fact.name === "Counterspell")!,
    ) as Basic["cardFacts"][number];
  filler.quantity = 1;
  blue.quantity = 1;
  selected.basic.cardFacts.push(filler, blue);
  selected.basic.intrinsicCapabilities.cards.push(
    structuredClone(
      basic.intrinsicCapabilities.cards.find((card) => card.oracleId === filler.oracleId)!,
    ),
    structuredClone(
      supportFixture.intrinsicCapabilities.cards.find((card) => card.oracleId === blue.oracleId)!,
    ) as Basic["intrinsicCapabilities"]["cards"][number],
  );
  const library = [
      { physicalId: "spare-blue", oracleId: blue.oracleId },
      ...Array.from({ length: 1 }, (_, i) => ({
        physicalId: "inert:" + i,
        oracleId: filler.oracleId,
      })),
    ],
    sourceBasic = {
      ...selected.basic,
      snapshot: comboFrameFixture.cases["oracle-consultation"].basic.snapshot,
    };
  function exact(chanceEquivalence: string) {
    const input = {
        schemaVersion: "SourceBoundTurnAccessModel@11",
        knownTopCount: 0,
        naturalDraws: 0,
        state: {
          cards: [...selected.state.cards, ...library],
          hand: selected.state.hand,
          library: library.map((card) => card.physicalId),
          battlefield: [],
          graveyard: [],
          exile: [],
          command: selected.state.command,
          knownPhysicalIds: selected.state.hand,
          phase: "main",
          life: 40,
          mana: selected.state.mana,
        },
        sources: [],
        manaSources: [],
        permissionSources: [],
        tutorSources: [],
        permanentTutorSources: [],
        startingFrames: [],
        chanceEquivalence,
        recoveryModel: "physical-bound-restoration@1",
        sharedSupportModel: "physical-cost-objects@1",
        events: [selected.event],
        supportScenarios: [selected.declaration],
        objectiveEventIds: ["ready"],
        turnWindow: { byTurn: 1, drawRule: "multiplayer" },
        budget: model().budget,
      },
      create = source.createSourceBoundTurnAccessPhysicalSupportKernelFactory(sourceBasic, input, {
        ...rules,
        sourcePolicy: "BoundManaSourcePolicy@3",
      }),
      kernel = create(),
      pending = [kernel.root],
      nodes = new Map<string, ReturnType<typeof kernel.getNode>>();
    for (let index = 0; index < pending.length; index++) {
      if (nodes.has(pending[index])) continue;
      const raw = kernel.getNode(pending[index]),
        node =
          raw.kind === "decision"
            ? {
                ...raw,
                actions: raw.actions.filter(
                  (action) => action.actionId === kernel.selectAction(raw.id, raw.actions),
                ),
              }
            : raw;
      nodes.set(node.id, node);
      pending.push(
        ...(node.kind === "chance"
          ? node.outcomes.map((edge) => edge.target)
          : node.kind === "decision"
            ? node.actions.map((edge) => edge.target)
            : []),
      );
    }
    const { maximumCompilerOperations: _ops, ...budget } = input.budget;
    return solveSourceBoundDecision({
      schemaVersion: "FiniteObservedDecision@2",
      origin: "source-bound-compiler",
      semantics: "observed-state-chance-dag",
      root: kernel.root,
      routeIds: kernel.routeIds,
      objectiveRouteIds: kernel.objectiveRouteIds,
      nodes: [...nodes.values()],
      budget,
      compilerInputHash: kernel.modelHash,
      compilerVersion: "SourceBoundTurnAccessPhysicalSupportKernel@1",
      programHashes: kernel.programHashes,
    }).objectiveProbability;
  }
  expect(exact("oracle-classes@1").value).toBeCloseTo(1 / 2, 14);
  expect(exact("source-predicate-classes@1").value).toBeCloseTo(1 / 2, 14);
});

it("pays physical protection and startup from the same available mana in the new method", () => {
  function evaluate(turn: number) {
    const selected = sharedPermanentSupportModel("protect", turn, "{G}"),
      basic = {
        ...selected.basic,
        snapshot: comboFrameFixture.cases["oracle-consultation"].basic.snapshot,
      },
      input = {
        ...selected.input,
        schemaVersion: "SourceBoundTurnAccessModel@11",
        permissionSources: [],
        tutorSources: [],
        permanentTutorSources: [],
        startingFrames: [],
        chanceEquivalence: "source-predicate-classes@1",
        recoveryModel: "physical-bound-restoration@1",
        sharedSupportModel: "physical-cost-objects@1",
      },
      create = source.createSourceBoundTurnAccessPhysicalSupportKernelFactory(basic, input, {
        ...rules,
        sourcePolicy: "BoundManaSourcePolicy@3",
      }),
      kernel = create();
    return evaluateSeededPolicy(
      {
        schemaVersion: "SeededPolicyEvaluationInput@2",
        modelHash: kernel.modelHash,
        policyHash: kernel.policyHash,
        seed: "physical-protect-turn-unit",
        sampleCount: 8,
        confidenceLevel: 0.95,
        intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
        routeIds: kernel.routeIds,
        objectiveRouteIds: kernel.objectiveRouteIds,
        budget: { maximumTransitions: 10000 },
      },
      create,
    );
  }
  expect(evaluate(2).objective.successes).toBe(0);
  expect(evaluate(3).objective.successes).toBe(8);
});

it("reaches a commander battlefield component through actual land plays and casting before paying startup", () => {
  expect(source).toHaveProperty("createSourceBoundTurnAccessComponentKernelFactory");
  const body = componentFixture.cardFacts.find((fact) => fact.name === "Thrasios, Triton Hero")!,
    inert = supportFixture.cardFacts.find((fact) => fact.name === "Counterspell")!,
    cardFacts = [
      { ...body, quantity: 1 },
      ...facts
        .filter((fact) => ["Forest", "Island"].includes(fact.name))
        .map((fact) => ({ ...fact, quantity: 2 })),
      { ...inert, quantity: 4 },
    ],
    profiles = [
      ...componentFixture.intrinsicCapabilities.cards,
      ...basic.intrinsicCapabilities.cards,
      ...supportFixture.intrinsicCapabilities.cards,
    ],
    sourceBasic = {
      cardFacts,
      intrinsicCapabilities: {
        cards: cardFacts.map((fact) => profiles.find((card) => card.oracleId === fact.oracleId)!),
      },
      snapshot: comboFrameFixture.cases["oracle-consultation"].basic.snapshot,
    } as unknown as Basic & { snapshot: { contentHash: string } },
    cards = cardFacts.flatMap((fact) =>
      Array.from({ length: fact.quantity }, (_, i) => ({
        physicalId: fact.oracleId + ":" + i,
        oracleId: fact.oracleId,
      })),
    ),
    commander = cards.find((card) => card.oracleId === body.oracleId)!,
    lands = cards.filter((card) =>
      cardFacts
        .find((fact) => fact.oracleId === card.oracleId)!
        .faces[0].cardTypes.includes("Land"),
    );
  function estimate(byTurn: number, startup = "{0}") {
    const input = {
        schemaVersion: "SourceBoundTurnAccessModel@12",
        knownTopCount: 0,
        naturalDraws: 0,
        state: {
          cards,
          hand: lands.map((card) => card.physicalId),
          library: cards
            .filter((card) => card.oracleId === inert.oracleId)
            .map((card) => card.physicalId),
          command: [commander.physicalId],
          battlefield: [],
          graveyard: [],
          exile: [],
          knownPhysicalIds: lands.map((card) => card.physicalId),
          phase: "main",
          life: 40,
          mana: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
        },
        sources: [],
        manaSources: lands.map((card) => ({ physicalId: card.physicalId, faceIndex: 0 })),
        permissionSources: [],
        tutorSources: [],
        permanentTutorSources: [],
        startingFrames: [],
        componentSources: [{ physicalId: commander.physicalId, faceIndex: 0 }],
        componentModel: "source-bound-inactive-bodies@1",
        chanceEquivalence: "source-predicate-classes@1",
        recoveryModel: "physical-bound-restoration@1",
        sharedSupportModel: "physical-cost-objects@1",
        events: [
          {
            eventId: "ready",
            slots: [{ zone: "battlefield", physicalIds: [commander.physicalId] }],
            manaCosts: [startup],
          },
        ],
        objectiveEventIds: ["ready"],
        turnWindow: { byTurn, drawRule: "multiplayer" },
        budget: model().budget,
      },
      create = source.createSourceBoundTurnAccessComponentKernelFactory(sourceBasic, input, {
        ...rules,
        sourcePolicy: "BoundManaSourcePolicy@3",
      }),
      kernel = create();
    return evaluateSeededPolicy(
      {
        schemaVersion: "SeededPolicyEvaluationInput@2",
        modelHash: kernel.modelHash,
        policyHash: kernel.policyHash,
        seed: "component-deployment-turn-unit",
        sampleCount: 8,
        confidenceLevel: 0.95,
        intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
        routeIds: kernel.routeIds,
        objectiveRouteIds: kernel.objectiveRouteIds,
        budget: { maximumTransitions: 100000 },
      },
      create,
    );
  }
  expect(estimate(1).objective.successes).toBe(0);
  expect(estimate(2).objective.successes).toBe(8);
  expect(estimate(2, "{G}{U}").objective.successes).toBe(0);
  expect(estimate(4, "{G}{U}").objective.successes).toBe(8);
}, 60000);

it("validates a response while a declared inactive component remains on the battlefield", () => {
  expect(source).toHaveProperty("createBoundComponentPhysicalSupportExecutor");
  const selected = physicalCounterWindow(true);
  selected.state.command = [];
  const state = {
    ...selected.state,
    battlefield: ["commander"],
    permanents: {
      commander: { faceIndex: 0, enteredTurn: 1, controllerSinceTurn: 1, tapped: false },
    },
  };
  const result = source
    .createBoundComponentPhysicalSupportExecutor(selected.basic, {
      ...rules,
      event: selected.event,
      declaration: selected.declaration,
      population: state.cards,
    })
    .execute(state);
  expect(result.schemaVersion).toBe("BoundPhysicalSupportWindow@2");
  expect(result.status).toBe("ready");
  expect(result.transitions[0].state.battlefield).toContain("commander");
  expect(result.transitions[0].state.exile).toEqual(["spare"]);
});

it("restores an inactive component with actual life and entry timing before checking restart", () => {
  expect(source).toHaveProperty("createBoundComponentPhysicalRecoveryExecutor");
  const selected = physicalRecoveryState(),
    body = structuredClone(
      componentFixture.cardFacts.find((fact) => fact.name === "Thrasios, Triton Hero")!,
    ) as Basic["cardFacts"][number],
    bodyProfile = structuredClone(
      componentFixture.intrinsicCapabilities.cards.find((card) => card.oracleId === body.oracleId)!,
    ) as Basic["intrinsicCapabilities"]["cards"][number],
    old = selected.state.cards.find((card) => card.physicalId === "creature")!.oracleId;
  selected.basic.cardFacts = selected.basic.cardFacts.filter((fact) => fact.oracleId !== old);
  selected.basic.intrinsicCapabilities.cards = selected.basic.intrinsicCapabilities.cards.filter(
    (card) => card.oracleId !== old,
  );
  selected.basic.cardFacts.push(body);
  selected.basic.intrinsicCapabilities.cards.push(bodyProfile);
  selected.state.cards.find((card) => card.physicalId === "creature")!.oracleId = body.oracleId;
  const reanimate = structuredClone(
      supportFixture.cardFacts.find((fact) => fact.name === "Reanimate")!,
    ) as Basic["cardFacts"][number],
    profile = structuredClone(
      supportFixture.intrinsicCapabilities.cards.find(
        (card) => card.oracleId === reanimate.oracleId,
      )!,
    ) as Basic["intrinsicCapabilities"]["cards"][number];
  selected.basic.cardFacts.push(reanimate);
  selected.basic.intrinsicCapabilities.cards.push(profile);
  selected.state.cards.push({ physicalId: "reanimate", oracleId: reanimate.oracleId });
  selected.state.hand = ["reanimate"];
  selected.state.library.push("support");
  selected.state.mana = { W: 0, U: 0, B: 1, R: 0, G: 2, C: 0 };
  selected.declaration.sourcePhysicalId = "reanimate";
  selected.declaration.definitionId = profile.abilities[0].definitionId;
  selected.declaration.scenario = {
    kind: "recover",
    targetPhysicalId: "creature",
    threatRemoval: "destroy",
    recastToBattlefield: false,
  };
  const executor = source.createBoundComponentPhysicalRecoveryExecutor(selected.basic, {
      ...rules,
      population: selected.state.cards,
      declaration: selected.declaration,
    }),
    ready = executor.execute(selected.state, ["{G}"]);
  expect(ready.schemaVersion).toBe("BoundPhysicalRecoveryWindow@2");
  expect(ready.status).toBe("ready");
  expect(ready.transitions[0].state.life).toBe(38);
  expect(ready.transitions[0].state.permanents.creature.controllerSinceTurn).toBe(3);
  expect(executor.execute(selected.state, ["{G}"], physicalRecoveryFrame(selected)).status).toBe(
    "not-ready",
  );
});
