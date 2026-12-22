import { describe, expect, it } from "vitest";
import * as readiness from "../access/combo-readiness";
import fixture from "../__fixtures__/combo-readiness-fixture.json";
import { createSemanticArtifactHash as semanticHash } from "@/lib/workflow/semantic-cache";

type Input = Parameters<typeof readiness.compileComboReadiness>[0];
function input(name = "oracle-consultation"): Input {
  return structuredClone(fixture.cases[name as keyof typeof fixture.cases]) as unknown as Input;
}
/** Schema fuzzing only; no product semantic output or frozen artifact is written. */
function rebind(request: Input) {
  const candidate = request.candidate,
    procedure = candidate.sourceProcedure;
  const {
    provenance,
    recordContentHash,
    sourceEvidenceHash: _evidence,
    contentHash: _content,
    ...body
  } = procedure;
  procedure.contentHash = semanticHash(body);
  procedure.sourceEvidenceHash = semanticHash({ ...provenance, recordContentHash });
  candidate.components.forEach((component, index) => {
    const use = procedure.uses[index];
    component.sourceUsedFace = use.usedFace;
    component.sourceZoneLocations = use.zoneLocations;
    component.sourceMustBeCommander = use.mustBeCommander;
    component.requiredQuantity = use.quantity;
  });
  const oldId = candidate.candidateId;
  candidate.candidateId =
    "combo-candidate:" +
    semanticHash({
      deckSnapshotHash: candidate.deckSnapshotHash,
      sourceContentHash: candidate.sourceContentHash,
      sourceRecordId: procedure.recordId,
      procedureContentHash: procedure.contentHash,
      componentOracleIds: candidate.components.map((component) => component.oracleId),
      templateBindings: candidate.templateBindings,
    });
  request.route.candidateIds = request.route.candidateIds.map((id) =>
    id === oldId ? candidate.candidateId : id,
  );
  const status = request.ledger.comboStatuses.find((status) => status.candidateId === oldId)!;
  status.candidateId = candidate.candidateId;
  return request;
}

describe("source-bound known combo readiness requirements", () => {
  it("binds exact per-card zones, whole-card face semantics, colored startup payment and step evidence", () => {
    expect(readiness).toHaveProperty("compileComboReadiness");
    const request = input(),
      result = readiness.compileComboReadiness(request);
    expect(result.schemaVersion).toBe("ComboReadinessProgram@1");
    expect(result.rulesVerdict).toBe("accepted");
    expect(result.slots.map((slot) => slot.zones)).toEqual([["hand"], ["hand"]]);
    expect(result.slots.every((slot) => slot.face.kind === "whole-card")).toBe(true);
    expect(result.startupPayment).toMatchObject({
      status: "known",
      expression: "{U}{U}{B}",
      isZero: false,
    });
    expect(result.steps.map((step) => step.statement).join("\n")).toBe(
      request.candidate.sourceProcedure.description.status === "present"
        ? request.candidate.sourceProcedure.description.value
        : "",
    );
    expect(result.steps.every((step) => step.sourceLocator && step.statementHash)).toBe(true);
    expect(result.sourceProcedure.contentHash).toBe(request.candidate.sourceProcedure.contentHash);
    expect(readiness.compileHandReadinessEvent(request, result).status).toBe("supported");
  });
  it("retains present empty startup as known zero and never substitutes deployment MV", () => {
    const result = readiness.compileComboReadiness(input("empty-startup-board"));
    expect(result.startupPayment).toMatchObject({
      status: "known",
      expression: "{0}",
      isZero: true,
      originalValue: "",
    });
    expect(result.slots.every((slot) => slot.zones[0] === "battlefield")).toBe(true);
    expect(
      result.conditions.some((condition) => condition.predicate?.kind === "battlefield-count"),
    ).toBe(true);
    expect(readiness.compileHandReadinessEvent(input("empty-startup-board"), result).status).toBe(
      "unsupported",
    );
  });
  it("distinguishes missing or variable startup payments from known zero", () => {
    const missing = input();
    missing.candidate.sourceProcedure.manaNeeded = { status: "missing" };
    rebind(missing);
    const result = readiness.compileComboReadiness(missing);
    expect(result.startupPayment.status).toBe("missing");
    expect(result.startupPayment.expression).toBeNull();
    expect(readiness.compileHandReadinessEvent(missing, result).status).toBe("unsupported");
    const variable = input();
    variable.candidate.sourceProcedure.manaNeeded = { status: "present", value: "{X}{U}" };
    rebind(variable);
    expect(readiness.compileComboReadiness(variable).startupPayment.status).toBe("unsupported");
  });
  it("preserves template pools as alternative slots rather than requiring every matching card", () => {
    const request = input("template-loop"),
      result = readiness.compileComboReadiness(request);
    const template = result.slots.find((slot) => slot.kind === "template")!;
    expect(template.oracleIds).toEqual(
      [...request.candidate.templateBindings[0].matchedOracleIds].sort(),
    );
    expect(template.quantity).toBe(request.candidate.templateBindings[0].requiredQuantity);
    expect(result.slots).toHaveLength(
      request.candidate.components.length + request.candidate.templateBindings.length,
    );
    expect(result.slots.some((slot) => slot.zones.includes("graveyard"))).toBe(true);
  });
  it("does not erase summoning readiness, copied identity or external target premises", () => {
    const ready = readiness.compileComboReadiness(input("summoning-ready"));
    expect(
      ready.slots.some((slot) =>
        slot.zoneStates.some((state) =>
          state.predicates.some((predicate) => predicate.kind === "ready-to-tap"),
        ),
      ),
    ).toBe(true);
    const copied = readiness.compileComboReadiness(input("copied-state"));
    expect(
      copied.slots.some((slot) =>
        slot.zoneStates.some(
          (state) => state.status === "unparsed" && state.originalValue?.includes("as a copy"),
        ),
      ),
    ).toBe(true);
    const external = input("external-target"),
      program = readiness.compileComboReadiness(external);
    expect(
      program.conditions.some(
        (condition) =>
          condition.status === "unparsed" && condition.originalValue.includes("legal target"),
      ),
    ).toBe(true);
    expect(readiness.compileHandReadinessEvent(external, program).status).toBe("unsupported");
  });
  it("checks the library-name prerequisite with actual quantities and keeps a dynamic gap explicit", () => {
    const request = input("tainted-oracle"),
      program = readiness.compileComboReadiness(request);
    expect(
      program.conditions.some((condition) => condition.predicate?.kind === "library-names-unique"),
    ).toBe(true);
    expect(readiness.compileHandReadinessEvent(request, program).status).toBe("supported");
    const land = request.basic.cardFacts.find(
      (fact) => fact.zone === "main" && fact.faces[0].cardTypes.includes("Land"),
    )!;
    land.quantity++;
    const repeated = readiness.compileComboReadiness(request);
    const result = readiness.compileHandReadinessEvent(request, repeated);
    expect(result.status).toBe("unsupported");
    expect(result.reasonCodes).toContain("library-name-prerequisite-needs-dynamic-state");
  });
  it("binds actual source names, faces, quantities, snapshot and candidate/route identities", () => {
    const source = input();
    source.candidate.sourceProcedure.contentHash = "0".repeat(64);
    expect(() => readiness.compileComboReadiness(source)).toThrow(/hash|binding/i);
    const route = input();
    route.route.candidateIds = [];
    expect(() => readiness.compileComboReadiness(route)).toThrow(/route|binding/i);
    const quantity = input();
    quantity.candidate.sourceProcedure.uses[0].quantity = 2;
    rebind(quantity);
    expect(() => readiness.compileComboReadiness(quantity)).toThrow(/quantity|copies/i);
    const face = input();
    face.candidate.sourceProcedure.uses[0].usedFace = { status: "present", value: 2 };
    rebind(face);
    expect(() => readiness.compileComboReadiness(face)).toThrow(/face/i);
    const snapshot = input();
    snapshot.ledger.snapshotHash = "0".repeat(64);
    expect(() => readiness.compileComboReadiness(snapshot)).toThrow(/snapshot/i);
  });
  it("records specific faces without turning a whole-card null into face zero", () => {
    const request = input();
    request.candidate.sourceProcedure.uses[0].usedFace = { status: "present", value: 1 };
    rebind(request);
    const result = readiness.compileComboReadiness(request);
    expect(result.slots[0].face).toEqual({ kind: "specific", faceIndex: 0 });
    expect(result.slots[1].face).toEqual({ kind: "whole-card" });
  });
  it("never emits positive readiness from rejected or unresolved ledger candidates", () => {
    for (const verdict of ["rejected", "unresolved"] as const) {
      const request = input();
      request.ledger.comboStatuses.find(
        (status) => status.candidateId === request.candidate.candidateId,
      )!.finalVerdict = verdict;
      const result = readiness.compileComboReadiness(request);
      expect(result.rulesVerdict).toBe(verdict);
      expect(readiness.compileHandReadinessEvent(request, result).status).toBe("not-accepted");
    }
  });
});

import type { ManaWindowState } from "../access/mana-window";
function frame(request: Input): ManaWindowState {
  const cards = request.basic.cardFacts.flatMap((fact) =>
    Array.from({ length: fact.quantity }, (_, index) => ({
      physicalId: fact.oracleId + ":" + index,
      oracleId: fact.oracleId,
    })),
  );
  return {
    cards,
    hand: [],
    library: cards
      .filter(
        (card) =>
          request.basic.cardFacts.find((fact) => fact.oracleId === card.oracleId)!.zone !==
          "command",
      )
      .map((card) => card.physicalId),
    command: cards
      .filter(
        (card) =>
          request.basic.cardFacts.find((fact) => fact.oracleId === card.oracleId)!.zone ===
          "command",
      )
      .map((card) => card.physicalId),
    battlefield: [],
    graveyard: [],
    exile: [],
    knownPhysicalIds: [],
    phase: "main",
    mana: { W: 0, U: 2, B: 1, R: 0, G: 0, C: 0 },
    life: 40,
    turn: 2,
    landsPlayedThisTurn: 0,
    drawRule: "multiplayer",
    permanents: {},
  };
}
function locate(
  request: Input,
  state: ManaWindowState,
  oracleId: string,
  zone: "hand" | "battlefield" | "graveyard" | "command" | "exile",
) {
  const id = state.cards.find((card) => card.oracleId === oracleId)!.physicalId;
  for (const key of ["hand", "library", "battlefield", "graveyard", "exile", "command"] as const)
    state[key] = state[key].filter((card) => card !== id);
  state[zone].push(id);
  delete state.permanents[id];
  if (zone === "battlefield")
    state.permanents[id] = { faceIndex: 0, enteredTurn: 1, controllerSinceTurn: 1, tapped: false };
  return id;
}
it("consumes temporary haste only through the explicitly selected dynamic starting-frame method", () => {
  const request = input("summoning-ready"),
    program = readiness.compileComboReadiness(request),
    state = frame(request);
  for (const slot of program.slots) locate(request, state, slot.oracleIds[0], "battlefield");
  state.mana = { W: 10, U: 10, B: 10, R: 10, G: 10, C: 10 };
  const slot = program.slots.find((s) =>
      s.zoneStates.some((z) => z.predicates.some((p) => p.kind === "ready-to-tap")),
    )!,
    id = state.cards.find((c) => c.oracleId === slot.oracleIds[0])!.physicalId;
  state.permanents[id].controllerSinceTurn = state.turn;
  const dynamic: any = {
    ...state,
    dynamicEntryReceipts: {},
    tutorContinuousEffects: [
      {
        sourceDefinitionId: "schema-test-effect",
        creaturePhysicalIds: [id],
        powerDelta: 10,
        toughnessDelta: 10,
        haste: true,
        expiresTurn: state.turn,
      },
    ],
  };
  const executor = (readiness.createComboStartingFrameExecutor as any)(request, program, {
    dynamicTutorPolicy: "BoundDynamicTutorExecutionPolicy@1",
    sourceBasic: { ...request.basic, intrinsicCapabilities: { cards: [] } },
  });
  expect(executor.execute(dynamic).status).toBe("ready");
  expect(() =>
    readiness.createComboStartingFrameExecutor(request, program).execute(dynamic),
  ).toThrow(/dynamic.*explicit|explicit.*dynamic/i);
  dynamic.tutorContinuousEffects[0].expiresTurn--;
  expect(executor.execute(dynamic).status).toBe("not-ready");
});
it("checks literal graveyard and command starting slots and spends only the remaining startup pool", () => {
  expect(readiness).toHaveProperty("executeComboStartingFrame");
  const request = input();
  request.candidate.sourceProcedure.uses[0].zoneLocations = { status: "present", value: ["G"] };
  request.candidate.sourceProcedure.uses[1].zoneLocations = { status: "present", value: ["C"] };
  request.candidate.sourceProcedure.uses[1].mustBeCommander = { status: "present", value: true };
  request.basic.cardFacts.find(
    (fact) => fact.oracleId === request.candidate.components[1].oracleId,
  )!.zone = "command";
  rebind(request);
  const program = readiness.compileComboReadiness(request),
    state = frame(request),
    first = request.candidate.components[0].oracleId;
  locate(request, state, first, "graveyard");
  const result = readiness.executeComboStartingFrame(request, program, state);
  expect(result.status).toBe("ready");
  expect(result.transitions).toHaveLength(1);
  expect(result.transitions[0].state.mana).toEqual({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
  expect(state.mana.U).toBe(2);
  expect(
    readiness.executeComboStartingFrame(request, program, result.transitions[0].state).status,
  ).toBe("not-ready");
  locate(request, state, first, "hand");
  expect(readiness.executeComboStartingFrame(request, program, state).status).toBe("not-ready");
});
it("checks the real battlefield, controller timing and source count conditions before startup", () => {
  const request = input("summoning-ready"),
    program = readiness.compileComboReadiness(request),
    state = frame(request);
  for (const slot of program.slots) locate(request, state, slot.oracleIds[0], "battlefield");
  state.mana.G = 10;
  state.mana.W = 10;
  state.mana.U = 10;
  state.mana.C = 10;
  expect(readiness.executeComboStartingFrame(request, program, state).status).toBe("ready");
  const source = state.cards.find(
    (card) =>
      card.oracleId ===
      program.slots.find((slot) =>
        slot.zoneStates.some((zone) => zone.predicates.some((p) => p.kind === "ready-to-tap")),
      )!.oracleIds[0],
  )!.physicalId;
  state.permanents[source].controllerSinceTurn = state.turn;
  expect(readiness.executeComboStartingFrame(request, program, state).status).toBe("not-ready");
  const countRequest = input("empty-startup-board"),
    countProgram = readiness.compileComboReadiness(countRequest),
    countState = frame(countRequest);
  for (const slot of countProgram.slots)
    locate(countRequest, countState, slot.oracleIds[0], "battlefield");
  expect(readiness.executeComboStartingFrame(countRequest, countProgram, countState).status).toBe(
    "not-ready",
  );
  const creatures = countRequest.basic.cardFacts
    .filter(
      (fact) =>
        fact.faces[0].cardTypes.includes("Creature") &&
        !countProgram.slots.some((slot) => slot.oracleIds.includes(fact.oracleId)),
    )
    .slice(0, 4);
  for (const fact of creatures) locate(countRequest, countState, fact.oracleId, "battlefield");
  expect(readiness.executeComboStartingFrame(countRequest, countProgram, countState).status).toBe(
    "ready",
  );
});
it("checks current library names and rejects forged or multiply located physical copies", () => {
  const request = input("tainted-oracle"),
    land = request.basic.cardFacts.find(
      (fact) => fact.zone === "main" && fact.faces[0].cardTypes.includes("Land"),
    )!;
  land.quantity++;
  const program = readiness.compileComboReadiness(request),
    state = frame(request);
  state.mana.C = 1;
  for (const slot of program.slots) locate(request, state, slot.oracleIds[0], "hand");
  expect(readiness.executeComboStartingFrame(request, program, state).status).toBe("not-ready");
  locate(request, state, land.oracleId, "exile");
  expect(readiness.executeComboStartingFrame(request, program, state).status).toBe("ready");
  state.hand.push(state.exile[0]);
  expect(() => readiness.executeComboStartingFrame(request, program, state)).toThrow(
    /physical|population/i,
  );
  const valid = frame(request),
    forged = structuredClone(program);
  forged.startupPayment.expression = "{0}";
  expect(() => readiness.executeComboStartingFrame(request, forged, valid)).toThrow(
    /binding|bound/i,
  );
  const unsupported = input("copied-state");
  expect(
    readiness.executeComboStartingFrame(
      unsupported,
      readiness.compileComboReadiness(unsupported),
      frame(unsupported),
    ).status,
  ).toBe("unsupported");
});
it("consumes an explicit equipment readiness binding without silently applying it to older frames", () => {
  const request = input("summoning-ready"),
    program = readiness.compileComboReadiness(request),
    state = frame(request);
  for (const slot of program.slots) locate(request, state, slot.oracleIds[0], "battlefield");
  state.mana.G = 10;
  state.mana.W = 10;
  state.mana.U = 10;
  state.mana.C = 10;
  const target = state.cards.find(
    (card) =>
      card.oracleId ===
      program.slots.find((slot) =>
        slot.zoneStates.some((zone) => zone.predicates.some((p) => p.kind === "ready-to-tap")),
      )!.oracleIds[0],
  )!.physicalId;
  state.permanents[target].controllerSinceTurn = state.turn;
  expect(readiness.executeComboStartingFrame(request, program, state).status).toBe("not-ready");
  // Synthetic constructor-context test only. Source-kernel tests bind real equipment separately.
  const context = {
    bindingHash: semanticHash("synthetic-equipment-readiness-context"),
    hasteFor: (_state: unknown, id: string) => id === target,
  };
  expect(
    Reflect.apply(readiness.createComboStartingFrameExecutor, null, [
      request,
      program,
      { equipment: context },
    ]).execute(state).status,
  ).toBe("ready");
  const marked = { ...state, protectionAttachments: {} };
  expect(() => readiness.executeComboStartingFrame(request, program, marked)).toThrow(/equipment/i);
});
