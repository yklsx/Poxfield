import * as readiness from "../feasibility/d14-readiness-evaluation";
import readinessFixture from "../__fixtures__/readiness-window-fixture.json";
import { assertPlayerSafeProjection } from "../handoff";
import * as kernel from "../access/source-bound-access";
import { solveSourceBoundDecision } from "@/lib/analysis-feasibility/finite-decision";
import {
  createWorkspaceArtifactReader,
  createPinnedRulesReference,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
import { describe, it, expect } from "vitest";
import fixture from "../__fixtures__/attachment-draw-fixture.json";
import * as access from "../access/attachment-draw-access";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type { ManaWindowState } from "../access/mana-window";
const basic = fixture as unknown as Parameters<typeof access.compileBoundAttachmentDrawProgram>[0],
  fact = (name: string) => basic.cardFacts.find((f) => f.name === name)!,
  ref = (name: string) => {
    const c = basic.intrinsicCapabilities.cards.find((c) => c.oracleId === fact(name).oracleId)!;
    return {
      oracleId: c.oracleId,
      definitionId: c.abilities.find(
        (b) => c.profile.abilities[Number(b.pointer.split("/")[2])].kind === "triggered",
      )!.definitionId,
    };
  };
function state() {
  const names = ["Skullclamp", "Llanowar Elves", "Birds of Paradise", "Opt", "Ponder"],
    cards = basic.cardFacts.map((f) => ({ physicalId: f.name, oracleId: f.oracleId }));
  return {
    cards,
    hand: ["Skullclamp"],
    battlefield: ["Llanowar Elves"],
    graveyard: [],
    exile: cards.filter((c) => !names.includes(c.physicalId)).map((c) => c.physicalId),
    command: [],
    library: ["Birds of Paradise", "Opt", "Ponder"],
    knownPhysicalIds: ["Skullclamp", "Llanowar Elves", "Birds of Paradise", "Opt"],
    phase: "main",
    mana: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 2 },
    life: 40,
    turn: 2,
    landsPlayedThisTurn: 0,
    drawRule: "multiplayer",
    permanents: {
      "Llanowar Elves": { faceIndex: 0, enteredTurn: 1, controllerSinceTurn: 1, tapped: false },
    },
  } as ManaWindowState;
}
function executor() {
  return access.createBoundAttachmentDrawExecutor(basic, [ref("Skullclamp")]);
}
const use = { physicalId: "Skullclamp", definitionId: ref("Skullclamp").definitionId };
describe("bound equipment death draw execution", () => {
  it("binds deployment, equip and linked creature death to complete printed evidence", () => {
    const c = access.compileBoundAttachmentDrawProgram(basic, ref("Skullclamp"));
    expect(c.supported).toBe(true);
    if (!c.supported) throw Error(c.reason);
    expect(c.program.equipManaCost).toEqual(["{1}"]);
    expect(c.program.drawCount).toBe(2);
    expect(c.program.toughnessDelta).toBe(-1);
    expect(c.program.sourceBindings).toHaveLength(3);
  });
  it("pays deployment and equip from one resource pool and consumes the actual creature before the trigger draws", () => {
    const ex = executor(),
      initial = state(),
      before = hash(initial),
      deployed = ex.deploy(initial, use).transitions[0].state,
      prepared = ex.prepareDeathDraw(deployed, { ...use, targetPhysicalId: "Llanowar Elves" })
        .transitions[0].state;
    expect(prepared.mana.C).toBe(0);
    expect(prepared.graveyard).toContain("Llanowar Elves");
    expect(prepared.battlefield).toEqual(["Skullclamp"]);
    expect(prepared.permanents["Llanowar Elves"]).toBeUndefined();
    expect(prepared.hand).toEqual([]);
    const drawn = ex.resolveKnownDraw(prepared, use, { knownTopCount: 2 }),
      done = ex.finishUse(drawn.state, use);
    expect(done.state.hand).toEqual(["Birds of Paradise", "Opt"]);
    expect(done.state.library).toEqual(["Ponder"]);
    expect(done.state.battlefield).toEqual(["Skullclamp"]);
    expect(done.lostAfterResolution).toBe(false);
    expect(hash(initial)).toBe(before);
    expect(
      ex.prepareDeathDraw(done.state, { ...use, targetPhysicalId: "Llanowar Elves" }).transitions,
    ).toHaveLength(0);
  });
  it("does not borrow the equip payment or fabricate an unattached death", () => {
    const ex = executor(),
      initial = state();
    initial.mana.C = 1;
    const deployed = ex.deploy(initial, use).transitions[0].state;
    expect(
      ex.prepareDeathDraw(deployed, { ...use, targetPhysicalId: "Llanowar Elves" }).transitions,
    ).toHaveLength(0);
    expect(() => ex.resolveKnownDraw(deployed, use, { knownTopCount: 2 })).toThrow();
    deployed.mana.C = 1;
    deployed.battlefield = ["Skullclamp"];
    delete deployed.permanents["Llanowar Elves"];
    deployed.graveyard.push("Llanowar Elves");
    expect(
      ex.prepareDeathDraw(deployed, { ...use, targetPhysicalId: "Llanowar Elves" }).transitions,
    ).toHaveLength(0);
  });
  it("uses the whole draw instruction before marking empty-library loss and cannot replay the receipt", () => {
    const ex = executor(),
      deployed = ex.deploy(state(), use).transitions[0].state;
    deployed.library = deployed.library.slice(0, 1);
    deployed.exile.push("Opt", "Ponder");
    const p = ex.prepareDeathDraw(deployed, { ...use, targetPhysicalId: "Llanowar Elves" })
        .transitions[0].state,
      r = ex.resolveKnownDraw(p, use, { knownTopCount: 1 }),
      done = ex.finishUse(r.state, use);
    expect(done.state.hand).toHaveLength(1);
    expect(done.lostAfterResolution).toBe(true);
    expect(() => ex.finishUse(done.state, use)).toThrow();
  });
});

describe("equipment support and failure boundaries", () => {
  it("does not report an unsupported creature characteristic program as a known absence of a death draw", () => {
    const b = structuredClone(basic),
      id = fact("Llanowar Elves").oracleId,
      card = b.intrinsicCapabilities.cards.find((c) => c.oracleId === id)!;
    card.profile.unmodeledLines.push({
      faceIndex: 0,
      lineIndex: 1,
      text: "Unmodeled characteristic effect",
    } as never);
    card.profileHash = hash(card.profile);
    const ex = access.createBoundAttachmentDrawExecutor(b, [ref("Skullclamp")]),
      deployed = ex.deploy(state(), use).transitions[0].state;
    expect(() =>
      ex.prepareDeathDraw(deployed, { ...use, targetPhysicalId: "Llanowar Elves" }),
    ).toThrow();
  });
  it("requires actual draw observations and a source-bound unchanged creature profile", () => {
    const ex = executor(),
      deployed = ex.deploy(state(), use).transitions[0].state,
      pending = ex.prepareDeathDraw(deployed, { ...use, targetPhysicalId: "Llanowar Elves" })
        .transitions[0].state;
    expect(() => ex.resolveKnownDraw(pending, use, { knownTopCount: 0 })).toThrow();
    const b = structuredClone(basic),
      card = b.intrinsicCapabilities.cards.find(
        (c) => c.oracleId === fact("Llanowar Elves").oracleId,
      )!;
    card.profile.abilities[0].abilityKey += "-forged";
    const other = access.createBoundAttachmentDrawExecutor(b, [ref("Skullclamp")]);
    expect(() =>
      other.prepareDeathDraw(deployed, { ...use, targetPhysicalId: "Llanowar Elves" }),
    ).toThrow();
  });
});

function fixed(
  create: ReturnType<typeof kernel.createSourceBoundTurnAccessModalSelectionKernelFactory>,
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

const reader = createWorkspaceArtifactReader(process.cwd()),
  rules = {
    reader,
    reference: createPinnedRulesReference({
      reader,
      manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
    }).reference,
    sourcePolicy: "BoundManaSourcePolicy@3" as const,
  };
function windowModel(keepFuel = false) {
  const b = structuredClone(basic);
  b.cardFacts.find((f) => f.name === "Forest")!.quantity = 3;
  const cards = b.cardFacts.flatMap((f) =>
      Array.from({ length: f.quantity }, (_, i) => ({
        physicalId: f.name + ":" + i,
        oracleId: f.oracleId,
      })),
    ),
    named = (n: string) =>
      cards.filter((c) => c.oracleId === fact(n).oracleId).map((c) => c.physicalId),
    hand = [
      ...named("Skullclamp"),
      ...named("Llanowar Elves"),
      ...named("Sol Ring"),
      ...named("Forest").slice(0, 2),
    ];
  const input = {
    schemaVersion: "SourceBoundTurnAccessModel@22",
    attachmentDrawPolicy: "BoundAttachmentDrawPolicy@1",
    attachmentSources: [
      { physicalId: named("Skullclamp")[0], definitionId: ref("Skullclamp").definitionId },
    ],
    scheduledDrawPolicy: "BoundScheduledDrawPolicy@1",
    scheduledSources: [],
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
      life: 40,
      mana: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
    },
    sources: [],
    selectionSources: [],
    selectionAccessPolicy: "BoundSelectionAccessPolicy@2",
    manaSources: cards
      .filter((c) =>
        ["Forest", "Sol Ring", "Llanowar Elves", "Birds of Paradise"].includes(
          b.cardFacts.find((f) => f.oracleId === c.oracleId)!.name,
        ),
      )
      .map((c) => ({ physicalId: c.physicalId, faceIndex: 0 })),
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
        eventId: "draw-components",
        slots: [
          { zone: "hand", physicalIds: named("Opt") },
          { zone: "hand", physicalIds: named("Ponder") },
          ...(keepFuel ? [{ zone: "battlefield", physicalIds: named("Llanowar Elves") }] : []),
        ],
        manaCosts: ["{0}"],
      },
    ],
    objectiveEventIds: ["draw-components"],
    turnWindow: { byTurn: 2, drawRule: "multiplayer" },
    budget: {
      maximumStates: 10000,
      maximumEdges: 50000,
      maximumCompilerOperations: 1000000,
      maximumArithmeticOperations: 1000000,
      maximumIntegerBits: 4096,
    },
  };
  return { basic: { ...b, snapshot: { contentHash: hash(b.cardFacts) } }, input };
}
describe("equipment death draw on the shared observed timeline", () => {
  it("uses actual deployment, equip and draw opportunities in the finite source model", () => {
    expect(kernel).toHaveProperty("createSourceBoundTurnAccessAttachmentDrawKernelFactory");
    const { basic, input } = windowModel(),
      before = hash(input),
      make = Reflect.get(kernel, "createSourceBoundTurnAccessAttachmentDrawKernelFactory")(
        basic,
        input,
        rules,
      ),
      result = fixed(make);
    expect(result.objectiveProbability.value).toBeCloseTo(3 / 5, 12);
    expect(hash(input)).toBe(before);
  });
  it("cannot keep the same creature on the battlefield after using it as the death-draw fuel", () => {
    expect(kernel).toHaveProperty("createSourceBoundTurnAccessAttachmentDrawKernelFactory");
    const { basic, input } = windowModel(true),
      make = Reflect.get(kernel, "createSourceBoundTurnAccessAttachmentDrawKernelFactory")(
        basic,
        input,
        rules,
      );
    expect(fixed(make).objectiveProbability.value).toBeLessThanOrEqual(1 / 10 + 1e-12);
  });
});

describe("equipment source version and privacy boundaries", () => {
  it("rejects overlap, duplicate physical sources and the previous source consumer", () => {
    const { basic, input } = windowModel();
    expect(() =>
      kernel.createSourceBoundTurnAccessScheduledDrawKernelFactory(basic, input, rules),
    ).toThrow();
    const duplicate = structuredClone(input);
    duplicate.attachmentSources.push(duplicate.attachmentSources[0]);
    expect(() =>
      Reflect.get(kernel, "createSourceBoundTurnAccessAttachmentDrawKernelFactory")(
        basic,
        duplicate,
        rules,
      ),
    ).toThrow();
    const overlap = structuredClone(input);
    overlap.componentSources.push({
      physicalId: input.attachmentSources[0].physicalId,
      faceIndex: 0,
    } as never);
    expect(() =>
      Reflect.get(kernel, "createSourceBoundTurnAccessAttachmentDrawKernelFactory")(
        basic,
        overlap,
        rules,
      ),
    ).toThrow();
  });
  it("rejects nested and serialized equipment programs, receipts and source declarations in player projections", () => {
    for (const key of [
      "attachmentSources",
      "attachmentDrawSources",
      "attachmentDrawPolicy",
      "attachmentDrawReceipt",
    ])
      for (const value of [
        { nested: { [key]: "private" } },
        { text: JSON.stringify({ [key]: "private" }) },
      ])
        expect(() => assertPlayerSafeProjection(value)).toThrow();
    for (const schema of [
      "BoundAttachmentDrawProgram@1",
      "BoundAttachmentDrawReceipt@1",
      "BoundAttachmentDrawPolicy@1",
    ])
      expect(() => assertPlayerSafeProjection({ text: schema })).toThrow();
  });
});

describe("normal readiness projection for attachment draw", () => {
  it("selects the complete equipment program once without selecting its draw trigger as a spell", () => {
    expect(readiness).toHaveProperty("prepareD14AttachmentDrawReadiness");
    const f = structuredClone(readinessFixture),
      required = JSON.stringify([f.knownCombos, f.ledger]),
      drop = f.basic.cardFacts.find(
        (c) => c.zone !== "command" && !required.includes(c.oracleId),
      )!.oracleId;
    f.basic.cardFacts = f.basic.cardFacts.filter((c) => c.oracleId !== drop);
    f.basic.intrinsicCapabilities.cards = f.basic.intrinsicCapabilities.cards.filter(
      (c) => c.oracleId !== drop,
    );
    const source = fact("Skullclamp"),
      profile = basic.intrinsicCapabilities.cards.find((c) => c.oracleId === source.oracleId)!;
    f.basic.cardFacts.push(structuredClone(source) as never);
    f.basic.intrinsicCapabilities.cards.push(structuredClone(profile) as never);
    const request = {
        basic: f.basic,
        ledger: f.ledger,
        reference: rules.reference,
        knownComboInput: {
          schemaVersion: "KnownComboWindowInput@1",
          snapshotHash: f.basic.snapshot.contentHash,
          cardFactsHash: hash(f.basic.cardFacts),
          sourceHandoffHash: f.sourceHandoffHash,
          evaluationMode: f.knownCombos.evaluationMode,
          retrieval: f.knownCombos.retrieval,
          routeGroups: f.knownCombos.routeGroups,
        },
        turns: [3],
        openingDraws: 7,
      },
      setup = Reflect.get(readiness, "prepareD14AttachmentDrawReadiness")(
        request as unknown as readiness.D14ReadinessRequest,
        reader,
      );
    expect(setup.attachmentSources).toHaveLength(1);
    expect(
      setup.sources.some(
        (s: { physicalId: string }) => s.physicalId === setup.attachmentSources[0].physicalId,
      ),
    ).toBe(false);
    expect(
      setup.actionCatalog.some(
        (s: { useId: string; selectedForExecution: boolean }) =>
          s.useId.startsWith("attachment:") && s.selectedForExecution,
      ),
    ).toBe(true);
  });
});
