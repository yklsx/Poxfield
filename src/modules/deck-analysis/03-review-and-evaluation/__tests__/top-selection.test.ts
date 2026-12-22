import { evaluateReusableSeededPolicy } from "../kernel/shared-policy-kernel";
import { describe, it, expect } from "vitest";
import fixture from "../__fixtures__/top-selection-fixture.json";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import * as top from "../access/top-selection-access";
import { compileBoundSelectionAccessProgramV2 } from "../access/modal-selection-access";
import { assertPlayerSafeProjection } from "../handoff";
import {
  createSourceBoundTurnAccessTopSelectionKernelFactory,
  createSourceBoundTurnAccessEquipmentProtectionKernelFactory,
} from "../access/source-bound-access";
import { solveSourceBoundDecision } from "@/lib/analysis-feasibility/finite-decision";
import {
  createPinnedRulesReference,
  createWorkspaceArtifactReader,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
const basic = {
  ...fixture.basic,
  cardFacts: fixture.basic.cardFacts.map((f) => ({ ...f, quantity: 1 })),
} as unknown as Parameters<typeof compileBoundSelectionAccessProgramV2>[0];
const fact = basic.cardFacts.find((f) => f.name === "Stock Up")!,
  card = basic.intrinsicCapabilities.cards.find((c) => c.oracleId === fact.oracleId)!,
  ref = { oracleId: fact.oracleId, definitionId: card.abilities[0].definitionId };
function initial() {
  const cards = basic.cardFacts.map((f, i) => ({ physicalId: "p" + i, oracleId: f.oracleId })),
    source = cards.find((c) => c.oracleId === ref.oracleId)!.physicalId;
  return {
    cards,
    hand: [source],
    library: cards.filter((c) => c.physicalId !== source).map((c) => c.physicalId),
    battlefield: [] as string[],
    graveyard: [] as string[],
    exile: [] as string[],
    command: [] as string[],
    knownPhysicalIds: [source],
    phase: "main" as const,
    life: 40,
    mana: { W: 0, U: 1, B: 0, R: 0, G: 0, C: 2 },
  };
}
describe("fixed top-card selection distinct from drawing", () => {
  it("blocks internal selection receipts and contract names from player outputs", () => {
    for (const value of [
      { nested: { topSelectionReceipts: {} } },
      { note: "BoundTopSelectionProgram@1" },
      { note: "BoundTopSelectionPolicy@1" },
    ])
      expect(() => assertPlayerSafeProjection(value)).toThrow();
  });
  it("binds the complete source and keeps the previous compiler rejection", () => {
    expect(compileBoundSelectionAccessProgramV2(basic, ref).supported).toBe(false);
    const c = top.compileBoundTopSelection(basic, ref);
    expect(c.supported).toBe(true);
    if (!c.supported) throw Error(c.reason);
    expect(c.program.lookCount).toBe(5);
    expect(c.program.keepCount).toBe(2);
  });
  it("pays before observing, moves selected objects to hand and retains ordered bottom knowledge", () => {
    const state = initial(),
      before = hash(state),
      api = top.createBoundTopSelectionExecutor(basic, [ref]),
      use = { physicalId: state.hand[0], definitionId: ref.definitionId },
      paid = api.beginUse(state, use).transitions[0].state;
    expect(paid.mana.U).toBe(0);
    const observed = paid.library.slice(0, 5);
    expect(() =>
      api.resolve(paid, use, {
        knownTopCount: 5,
        selected: observed.slice(0, 2),
        remainder: observed.slice(2),
      }),
    ).toThrow();
    paid.knownPhysicalIds.push(...observed);
    const next = api.resolve(paid, use, {
      knownTopCount: 5,
      selected: observed.slice(0, 2),
      remainder: observed.slice(2).reverse(),
    });
    expect(next.state.hand).toEqual(observed.slice(0, 2));
    expect(next.state.graveyard).toContain(use.physicalId);
    expect(next.state.selectionBottomPhysicalIds).toEqual(observed.slice(2).reverse());
    expect(next.drawnPhysicalIds).toEqual([]);
    expect(hash(state)).toBe(before);
    expect(() =>
      api.resolve(next.state, use, { knownTopCount: 0, selected: [], remainder: [] }),
    ).toThrow();
  });
  it("enumerates legal choices completely or fails capacity without partial results", () => {
    expect(top.enumerateTopSelectionChoices(["a", "b", "c"], 1, 20)).toHaveLength(6);
    expect(() => top.enumerateTopSelectionChoices(["a", "b", "c"], 1, 5)).toThrow(/budget/);
  });
  it("does not turn a short library into a failed mandatory draw", () => {
    const state = initial(),
      api = top.createBoundTopSelectionExecutor(basic, [ref]),
      use = { physicalId: state.hand[0], definitionId: ref.definitionId };
    state.exile = state.library.slice(1);
    state.library = state.library.slice(0, 1);
    const paid = api.beginUse(state, use).transitions[0].state;
    paid.knownPhysicalIds.push(...paid.library);
    const next = api.resolve(paid, use, {
      knownTopCount: 1,
      selected: paid.library,
      remainder: [],
    });
    expect(next.state.library).toEqual([]);
    expect(next.state.hand).toHaveLength(1);
    expect(next.lost).toBe(false);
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
function kernelBasic() {
  return {
    ...basic,
    cardFacts: basic.cardFacts.map((f) => ({
      ...f,
      quantity: f.name === "Island" ? 3 : f.name === "Opt" ? 4 : 1,
    })),
  };
}
function model() {
  const state = initial(),
    b = kernelBasic();
  state.cards = b.cardFacts.flatMap((f, i) =>
    Array.from({ length: f.quantity }, (_, j) => ({
      physicalId: "k" + i + ":" + j,
      oracleId: f.oracleId,
    })),
  );
  const sourceId = state.cards.find((c) => c.oracleId === ref.oracleId)!.physicalId,
    lands = state.cards
      .filter((c) => c.oracleId === b.cardFacts.find((f) => f.name === "Island")!.oracleId)
      .map((c) => c.physicalId);
  state.hand = [sourceId, ...lands];
  state.library = state.cards
    .filter((c) => !state.hand.includes(c.physicalId))
    .map((c) => c.physicalId);
  state.knownPhysicalIds = [...state.hand];
  state.mana = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
  const target = state.cards.find(
    (c) => c.oracleId === basic.cardFacts.find((f) => f.name === "Regrowth")!.oracleId,
  )!.physicalId;
  return {
    schemaVersion: "SourceBoundTurnAccessModel@24",
    knownTopCount: 0,
    naturalDraws: 0,
    state,
    sources: [],
    selectionSources: [],
    topSelectionSources: [{ physicalId: state.hand[0], definitionId: ref.definitionId }],
    topSelectionPolicy: "BoundTopSelectionPolicy@1",
    selectionAccessPolicy: "BoundSelectionAccessPolicy@2",
    scheduledDrawPolicy: "BoundScheduledDrawPolicy@1",
    scheduledSources: [],
    attachmentDrawPolicy: "BoundAttachmentDrawPolicy@1",
    attachmentSources: [],
    equipmentProtectionPolicy: "BoundEquipmentProtectionPolicy@1",
    equipmentProtectionSources: [],
    manaSources: lands.map((physicalId) => ({ physicalId, faceIndex: 0 })),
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
      { eventId: "target", slots: [{ zone: "hand", physicalIds: [target] }], manaCosts: ["{0}"] },
    ],
    objectiveEventIds: ["target"],
    turnWindow: { byTurn: 3, drawRule: "duel-starting-player" },
    budget: {
      maximumStates: 10000,
      maximumEdges: 50000,
      maximumCompilerOperations: 1000000,
      maximumArithmeticOperations: 1000000,
      maximumIntegerBits: 4096,
    },
  };
}
function fixed(input: ReturnType<typeof model>) {
  const create = createSourceBoundTurnAccessTopSelectionKernelFactory(
      { ...kernelBasic(), snapshot: { contentHash: hash(kernelBasic().cardFacts) } },
      input,
      rules,
    ),
    m = create(),
    queue = [m.root],
    nodes = new Map();
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    if (nodes.has(id)) continue;
    const raw = m.getNode(id),
      node =
        raw.kind === "decision"
          ? {
              ...raw,
              actions: raw.actions.filter((a) => a.actionId === m.selectAction(id, raw.actions)),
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
    compilerVersion: "top-selection-test@1",
    compilerInputHash: m.modelHash,
    programHashes: m.programHashes,
    root: m.root,
    routeIds: m.routeIds,
    objectiveRouteIds: m.objectiveRouteIds,
    nodes: [...nodes.values()],
    budget: {
      maximumStates: 10000,
      maximumEdges: 50000,
      maximumArithmeticOperations: 1000000,
      maximumIntegerBits: 4096,
    },
  });
}
describe("explicit observed top-selection kernel", () => {
  it("matches a finite without-replacement reference and preserves hidden-order invariance", () => {
    const input = model(),
      before = hash(input),
      a = sampled(input);
    expect(a.objective.interval.low).toBeLessThanOrEqual(7 / 8);
    expect(a.objective.interval.high).toBeGreaterThanOrEqual(7 / 8);
    expect(hash(input)).toBe(before);
    input.state.library.reverse();
    expect(sampled(input)).toEqual(a);
  }, 30000);
  it("rejects the new model in the old factory and cannot spend casting mana twice", () => {
    const input = model();
    expect(() =>
      createSourceBoundTurnAccessEquipmentProtectionKernelFactory(
        { ...kernelBasic(), snapshot: { contentHash: hash(kernelBasic().cardFacts) } },
        input,
        rules,
      ),
    ).toThrow();
    input.knownTopCount = input.state.library.length;
    input.state.knownPhysicalIds.push(...input.state.library);
    expect(fixed(input).objectiveProbability.value).toBe(1);
    input.events[0].manaCosts = ["{U}"];
    expect(fixed(input).objectiveProbability.value).toBe(0);
  }, 30000);
});

function sampled(input: ReturnType<typeof model>) {
  const create = createSourceBoundTurnAccessTopSelectionKernelFactory(
      { ...kernelBasic(), snapshot: { contentHash: hash(kernelBasic().cardFacts) } },
      input,
      rules,
    ),
    m = create();
  return evaluateReusableSeededPolicy(
    {
      schemaVersion: "SeededPolicyEvaluationInput@2",
      modelHash: m.modelHash,
      policyHash: m.policyHash,
      seed: "top-selection-reference",
      sampleCount: 64,
      confidenceLevel: 0.95,
      intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
      routeIds: m.routeIds,
      objectiveRouteIds: m.objectiveRouteIds,
      budget: { maximumTransitions: 100000 },
    },
    create,
    { maximumObservedNodes: 10000 },
  ).estimate;
}
