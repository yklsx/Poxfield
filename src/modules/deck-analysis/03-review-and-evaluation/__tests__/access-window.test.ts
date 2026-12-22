import * as permissionContracts from "../access/resource-permission-contracts";
import * as manaWindows from "../access/mana-window";
import permissionFixture from "../../01-basic-analysis/__fixtures__/role-mislabel-fixture.json";
import manaSourceFixture from "../__fixtures__/mana-source-fixture.json";
import modalPermissionFixture from "../__fixtures__/modal-source-fixture.json";
import { projectResourceAccessModes } from "../../01-basic-analysis/roles/modes/resource-access-modes";
import {
  createPinnedRulesReference,
  createWorkspaceArtifactReader,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
import { describe, expect, it } from "vitest";
import * as windows from "../access/access-window";
import drawFixture from "../../01-basic-analysis/__fixtures__/draw-hand-fixture.json";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { evaluateSeededPolicy, type LazyPolicyModel } from "../kernel/seeded-policy-evaluation";
import { solveSourceBoundDecision } from "@/lib/analysis-feasibility/finite-decision";

const cases = Object.values(drawFixture.cases) as unknown as Parameters<
  typeof windows.executeBoundAccessSpell
>[0][];
const basic = {
  cardFacts: cases.flatMap((value) => value.cardFacts),
  intrinsicCapabilities: { cards: cases.flatMap((value) => value.intrinsicCapabilities.cards) },
} as unknown as Parameters<typeof windows.executeBoundAccessSpell>[0];
const fact = (name: string) => basic.cardFacts.find((card) => card.name === name)!;
const id = (name: string) => "physical:" + fact(name).oracleId;
function state() {
  return {
    cards: basic.cardFacts.map((card) => ({ physicalId: id(card.name), oracleId: card.oracleId })),
    hand: [id("Brainstorm"), id("Brainsurge")],
    library: [id("Ponder"), id("Faithless Looting"), id("Frantic Search"), id("Big Score")],
    battlefield: [],
    graveyard: [],
    exile: basic.cardFacts
      .map((card) => id(card.name))
      .filter(
        (card) =>
          ![
            "Brainstorm",
            "Brainsurge",
            "Ponder",
            "Faithless Looting",
            "Frantic Search",
            "Big Score",
          ].some((name) => id(name) === card),
      ),
    command: [],
    mana: { W: 0, U: 4, B: 0, R: 1, G: 0, C: 0 },
    life: 40,
    knownPhysicalIds: [id("Brainstorm"), id("Brainsurge")],
    phase: "main" as const,
  };
}
function ref(name: string) {
  const card = basic.intrinsicCapabilities.cards.find(
    (card) => card.oracleId === fact(name).oracleId,
  )!;
  const index = card.profile.abilities.findIndex((ability) => ability.kind === "spell");
  return {
    physicalId: id(name),
    definitionId: card.abilities.find((binding) => binding.pointer === "/abilities/" + index)!
      .definitionId,
  };
}
const choices = () => ({ "/abilities/0/instructions/1": [id("Ponder"), id("Faithless Looting")] });

describe("bound access resolution and shared physical resources", () => {
  it("compiles a reusable bound program without supplying a library order or resolution choice", () => {
    expect(windows).toHaveProperty("compileBoundAccessProgram");
    const result = windows.compileBoundAccessProgram(basic, {
      oracleId: fact("Brainstorm").oracleId,
      definitionId: ref("Brainstorm").definitionId,
    });
    expect(result.supported).toBe(true);
    if (!result.supported) throw new Error(result.reason);
    expect(result.program.printedManaCost).toBe(fact("Brainstorm").faces[0].manaCost);
    expect(result.program.instructions.map((step) => step.operation)).toEqual([
      "draw",
      "move-zone",
    ]);
    expect(result.program.instructions.map((step) => step.count)).toEqual([3, 2]);
    expect(
      result.program.instructions.every(
        (step) => step.definitionId && step.locator && step.evidenceIds.length,
      ),
    ).toBe(true);
    expect(result.program.source.profileHash).toBe(
      basic.intrinsicCapabilities.cards.find(
        (card) => card.oracleId === fact("Brainstorm").oracleId,
      )!.profileHash,
    );
    expect(
      windows.compileBoundAccessProgram(basic, {
        oracleId: fact("Ponder").oracleId,
        definitionId: ref("Ponder").definitionId,
      }).supported,
    ).toBe(false);
  });
  it("does not combine two individually payable spells when their shared mana is insufficient", () => {
    expect(windows).toHaveProperty("executeBoundAccessSequence");
    const input = state();
    input.library.push(id("Demand Answers"));
    input.exile = input.exile.filter((id) => id !== input.library.at(-1));
    input.mana.U = 2;
    expect(
      windows.executeBoundAccessSpell(basic, input, ref("Brainstorm"), choices()).transitions
        .length,
    ).toBeGreaterThan(0);
    expect(
      windows.executeBoundAccessSpell(basic, input, ref("Brainsurge"), choices()).transitions
        .length,
    ).toBeGreaterThan(0);
    const result = windows.executeBoundAccessSequence(basic, input, [
      { ref: ref("Brainstorm"), choices: choices() },
      { ref: ref("Brainsurge"), choices: choices() },
    ]);
    expect(result.unsupported).toBe(false);
    expect(result.transitions).toHaveLength(0);
  });
  it("keeps alternative generic payments that preserve a later required color", () => {
    const input = state();
    input.library.push(id("Demand Answers"));
    input.exile = input.exile.filter((id) => id !== input.library.at(-1));
    input.mana.U = 2;
    input.mana.R = 2;
    const result = windows.executeBoundAccessSequence(basic, input, [
      { ref: ref("Brainsurge"), choices: choices() },
      { ref: ref("Brainstorm"), choices: choices() },
    ]);
    expect(result.unsupported).toBe(false);
    expect(result.transitions).toHaveLength(1);
    expect(
      Object.values(result.transitions[0].state.mana).reduce((sum, value) => sum + value, 0),
    ).toBe(0);
    expect(result.transitions[0].newDistinctObservations).toBe(5);
    expect(result.transitions[0].handNet).toBe(1);
    expect(result.transitions[0].trace).toHaveLength(4);
  });
  it("exposes a source-bound access executor", () => {
    expect(windows).toHaveProperty("executeBoundAccessSpell");
  });
  it("pays the selected printed cost and returns chosen physical cards in order", () => {
    const before = state();
    const result = windows.executeBoundAccessSpell(basic, before, ref("Brainstorm"), choices());
    expect(result.unsupported).toBe(false);
    expect(result.transitions).toHaveLength(1);
    const next = result.transitions[0];
    expect(next.state.mana.U).toBe(before.mana.U - 1);
    expect(next.state.hand).toEqual([id("Brainsurge"), id("Frantic Search")]);
    expect(next.state.library).toEqual([id("Ponder"), id("Faithless Looting"), id("Big Score")]);
    expect(next.state.graveyard).toContain(id("Brainstorm"));
    expect(next.newDistinctObservations).toBe(3);
    expect(next.handNet).toBe(0);
    expect(before).toEqual(state());
    expect(
      windows.executeBoundAccessSpell(basic, next.state, ref("Brainstorm"), choices()).transitions,
    ).toHaveLength(0);
  });
  it("does not count returned cards as newly seen when another spell draws them", () => {
    const first = windows.executeBoundAccessSpell(basic, state(), ref("Brainstorm"), choices())
      .transitions[0];
    const second = windows.executeBoundAccessSpell(basic, first.state, ref("Brainsurge"), {
      "/abilities/0/instructions/1": [id("Ponder"), id("Faithless Looting")],
    });
    // Four draws need four physical cards; a repeated observation cannot conjure a missing card.
    expect(second.transitions).toHaveLength(0);
    const extended = state();
    extended.library.push(id("Demand Answers"));
    extended.exile = extended.exile.filter((card) => card !== id("Demand Answers"));
    const paid = windows.executeBoundAccessSpell(basic, extended, ref("Brainstorm"), choices())
      .transitions[0];
    const resolved = windows.executeBoundAccessSpell(basic, paid.state, ref("Brainsurge"), {
      "/abilities/0/instructions/1": [id("Ponder"), id("Faithless Looting")],
    }).transitions[0];
    expect(resolved.newDistinctObservations).toBe(2);
    expect(resolved.handNet).toBe(1);
    expect(Object.values(resolved.state.mana).reduce((sum, value) => sum + value, 0)).toBe(1);
  });
  it("cannot reuse spent mana or the casting physical card as a return choice", () => {
    const input = state();
    input.mana.U = 0;
    expect(
      windows.executeBoundAccessSpell(basic, input, ref("Brainstorm"), choices()).transitions,
    ).toHaveLength(0);
    expect(
      windows.executeBoundAccessSpell(basic, state(), ref("Brainstorm"), {
        "/abilities/0/instructions/1": [id("Brainstorm"), id("Faithless Looting")],
      }).transitions,
    ).toHaveLength(0);
  });
  it("distinguishes unresolved choices and unsupported shuffled effects from known failure", () => {
    expect(windows.executeBoundAccessSpell(basic, state(), ref("Brainstorm"), {}).unsupported).toBe(
      true,
    );
    const input = state();
    input.hand.push(input.library.shift()!);
    expect(windows.executeBoundAccessSpell(basic, input, ref("Ponder"), {}).unsupported).toBe(true);
  });
  it("honors sorcery timing and discards selected hand cards to the graveyard", () => {
    const input = state();
    input.hand.push(id("Faithless Looting"));
    input.library = input.library.filter((card) => card !== id("Faithless Looting"));
    const selected = { "/abilities/0/instructions/1": [id("Ponder"), id("Frantic Search")] };
    const result = windows.executeBoundAccessSpell(
      basic,
      input,
      ref("Faithless Looting"),
      selected,
    );
    expect(result.transitions[0].handNet).toBe(-1);
    expect(result.transitions[0].state.graveyard).toEqual(
      expect.arrayContaining([id("Faithless Looting"), id("Ponder"), id("Frantic Search")]),
    );
    expect(
      windows.executeBoundAccessSpell(
        basic,
        { ...input, phase: "response" },
        ref("Faithless Looting"),
        selected,
      ).transitions,
    ).toHaveLength(0);
  });
  it("rejects duplicate physical locations and forged ability bindings", () => {
    const duplicate = state();
    duplicate.library.push(id("Brainstorm"));
    expect(() =>
      windows.executeBoundAccessSpell(basic, duplicate, ref("Brainstorm"), choices()),
    ).toThrow(/physical/i);
    expect(() =>
      windows.executeBoundAccessSpell(
        basic,
        state(),
        { ...ref("Brainstorm"), definitionId: "forged" },
        choices(),
      ),
    ).toThrow(/binding/i);
  });
  it("does not erase a state-dependent hand qualifier", () => {
    // Runtime-only AST counterfactual; not stored as source semantics.
    const changed = structuredClone(basic);
    const card = changed.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === fact("Brainstorm").oracleId,
    )!;
    const ability = card.profile.abilities[0];
    if (!("queries" in ability)) throw new Error("Fixture must bind queries");
    const query = ability.queries.find((query) => query.kind === "objects")!;
    if (query.kind !== "objects") throw new Error("Fixture must select hand objects");
    query.qualifier = "cards drawn this turn";
    card.profileHash = hash(card.profile);
    for (const binding of card.abilities)
      binding.definitionId =
        "intrinsic:" +
        hash({
          semanticKey: card.semanticKey,
          profileHash: card.profileHash,
          key: binding.key,
          pointer: binding.pointer,
        });
    const result = windows.executeBoundAccessSpell(
      changed,
      state(),
      {
        physicalId: id("Brainstorm"),
        definitionId: card.abilities[0].definitionId,
      },
      choices(),
    );
    expect(result.unsupported).toBe(true);
    expect(result.transitions).toHaveLength(0);
  });
  it("keeps different physical copies of the same Oracle distinct", () => {
    const changed = structuredClone(basic);
    changed.cardFacts.find((card) => card.oracleId === fact("Brainstorm").oracleId)!.quantity += 1;
    const input = state(),
      secondId = "synthetic-second-copy";
    input.cards.push({ physicalId: secondId, oracleId: fact("Brainstorm").oracleId });
    input.hand.push(secondId);
    const first = windows.executeBoundAccessSpell(changed, input, ref("Brainstorm"), choices())
      .transitions[0];
    const next = windows.executeBoundAccessSpell(
      changed,
      first.state,
      { ...ref("Brainstorm"), physicalId: secondId },
      choices(),
    ).transitions[0];
    expect(next.newDistinctObservations).toBe(1);
    expect(next.state.graveyard).toEqual(expect.arrayContaining([id("Brainstorm"), secondId]));
  });
  it("rejects a phase outside the declared timing contract", () => {
    const input = { ...state(), phase: "undeclared" } as unknown as Parameters<
      typeof windows.executeBoundAccessSpell
    >[1];
    expect(() =>
      windows.executeBoundAccessSpell(basic, input, ref("Brainstorm"), choices()),
    ).toThrow(/timing|phase/i);
  });
  it("does not postpone casting-time targets until after unknown cards are drawn", () => {
    const changed = structuredClone(basic);
    const card = changed.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === fact("Brainstorm").oracleId,
    )!;
    const ability = card.profile.abilities[0];
    if (!("queries" in ability)) throw new Error("Fixture must bind queries");
    const query = ability.queries.find((query) => query.kind === "objects")!;
    if (query.kind !== "objects") throw new Error("Fixture must select hand objects");
    query.selection = "target";
    card.profileHash = hash(card.profile);
    for (const binding of card.abilities)
      binding.definitionId =
        "intrinsic:" +
        hash({
          semanticKey: card.semanticKey,
          profileHash: card.profileHash,
          key: binding.key,
          pointer: binding.pointer,
        });
    expect(
      windows.compileBoundAccessProgram(changed, {
        oracleId: card.oracleId,
        definitionId: card.abilities[0].definitionId,
      }).supported,
    ).toBe(false);
  });
  it("performs as much of a non-targeted resolution hand movement as possible", () => {
    // Synthetic quantity counterfactual, not a claim about the printed source card.
    const changed = structuredClone(basic);
    const card = changed.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === fact("Brainstorm").oracleId,
    )!;
    const ability = card.profile.abilities[0];
    if (!("quantities" in ability) || ability.quantities[0].kind !== "constant")
      throw new Error("Fixture must bind a fixed draw");
    ability.quantities[0].value = 1;
    card.profileHash = hash(card.profile);
    for (const binding of card.abilities)
      binding.definitionId =
        "intrinsic:" +
        hash({
          semanticKey: card.semanticKey,
          profileHash: card.profileHash,
          key: binding.key,
          pointer: binding.pointer,
        });
    const input = state();
    input.hand = [id("Brainstorm")];
    input.exile.push(id("Brainsurge"));
    const result = windows.executeBoundAccessSpell(
      changed,
      input,
      { physicalId: id("Brainstorm"), definitionId: card.abilities[0].definitionId },
      {
        "/abilities/0/instructions/1": [id("Ponder")],
      },
    );
    expect(result.transitions).toHaveLength(1);
    expect(result.transitions[0].state.hand).toHaveLength(0);
  });
  it("distinguishes the casting object from another copy when selecting hand cards", () => {
    const changed = structuredClone(basic);
    changed.cardFacts.find((card) => card.oracleId === fact("Brainstorm").oracleId)!.quantity++;
    const card = changed.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === fact("Brainstorm").oracleId,
    )!;
    const ability = card.profile.abilities[0];
    if (!("queries" in ability)) throw new Error("Fixture must bind queries");
    const query = ability.queries.find((query) => query.kind === "objects")!;
    if (query.kind !== "objects") throw new Error("Fixture must select hand objects");
    query.objects.anyOf[0].allOf.push({ kind: "source-relation", value: "other-than-source" });
    card.profileHash = hash(card.profile);
    for (const binding of card.abilities)
      binding.definitionId =
        "intrinsic:" +
        hash({
          semanticKey: card.semanticKey,
          profileHash: card.profileHash,
          key: binding.key,
          pointer: binding.pointer,
        });
    const input = state(),
      other = "synthetic-second-copy";
    input.cards.push({ physicalId: other, oracleId: card.oracleId });
    input.hand.push(other);
    const result = windows.executeBoundAccessSpell(
      changed,
      input,
      { physicalId: id("Brainstorm"), definitionId: card.abilities[0].definitionId },
      {
        "/abilities/0/instructions/1": [other, id("Ponder")],
      },
    );
    expect(result.transitions).toHaveLength(1);
  });
  it("does not compile an unsupported variable mana payment as an executable program", () => {
    const changed = structuredClone(basic);
    changed.cardFacts.find(
      (card) => card.oracleId === fact("Brainstorm").oracleId,
    )!.faces[0].manaCost = "{X}{U}";
    expect(
      windows.compileBoundAccessProgram(changed, {
        oracleId: fact("Brainstorm").oracleId,
        definitionId: ref("Brainstorm").definitionId,
      }).supported,
    ).toBe(false);
  });
  it("does not silently make an optional draw mandatory", () => {
    const changed = structuredClone(basic);
    const card = changed.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === fact("Brainstorm").oracleId,
    )!;
    const ability = card.profile.abilities[0];
    if (!("instructions" in ability)) throw new Error("Fixture must bind instructions");
    const instruction = ability.instructions[0];
    if (!("statement" in instruction)) throw new Error("Fixture must bind a statement");
    instruction.statement = "You may draw three cards.";
    card.profileHash = hash(card.profile);
    for (const binding of card.abilities)
      binding.definitionId =
        "intrinsic:" +
        hash({
          semanticKey: card.semanticKey,
          profileHash: card.profileHash,
          key: binding.key,
          pointer: binding.pointer,
        });
    expect(
      windows.compileBoundAccessProgram(changed, {
        oracleId: card.oracleId,
        definitionId: card.abilities[0].definitionId,
      }).supported,
    ).toBe(false);
  });
});

it("offers a separate source-bound resource permission resolution", () => {
  expect(windows).toHaveProperty("compileResourceAccessGrantProgram");
  expect(windows).toHaveProperty("executeResourceAccessGrant");
});

function resourceInput() {
  const source = permissionFixture.cases["Jeska's Will"].input as unknown as Parameters<
    typeof windows.executeBoundAccessSpell
  >[0];
  const others = [
    manaSourceFixture.cases.Island,
    manaSourceFixture.cases["Sol Ring"],
    manaSourceFixture.cases["Arcane Signet"],
  ] as unknown as (typeof source)[];
  const input = structuredClone({
    cardFacts: [...source.cardFacts, ...others.flatMap((row) => row.cardFacts)],
    intrinsicCapabilities: {
      cards: [
        ...source.intrinsicCapabilities.cards,
        ...others.flatMap((row) => row.intrinsicCapabilities.cards),
      ],
    },
  });
  const [mode] = projectResourceAccessModes(input);
  const physical = (oracleId: string) => "grant-instance:" + oracleId;
  const sourcePhysicalId = physical(mode.oracleId);
  const frame: windows.AccessWindowState = {
    cards: input.cardFacts.map((card) => ({
      physicalId: physical(card.oracleId),
      oracleId: card.oracleId,
    })),
    hand: [sourcePhysicalId],
    library: input.cardFacts
      .filter((card) => card.oracleId !== mode.oracleId)
      .map((card) => physical(card.oracleId)),
    battlefield: [],
    graveyard: [],
    exile: [],
    command: [],
    knownPhysicalIds: [],
    phase: "main",
    life: 40,
    mana: { W: 0, U: 0, B: 0, R: 1, G: 0, C: 2 },
  };
  const ref = {
    physicalId: sourcePhysicalId,
    definitionId: mode.definitionId,
    locator: mode.locator,
  };
  return { input, mode, frame, ref };
}
const resourceReader = createWorkspaceArtifactReader(process.cwd());
const resourceRules = {
  reader: resourceReader,
  reference: createPinnedRulesReference({
    reader: resourceReader,
    manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
  }).reference,
};
const resourceContext = () => ({
  turn: 3,
  controllerTurn: true,
  stackEmpty: true,
  hasPriority: true,
});
it("pays a selected resource mode, exiles actual library objects and grants only that physical set", () => {
  const { input, mode, frame, ref } = resourceInput(),
    before = hash(frame);
  const compiled = windows.compileResourceAccessGrantProgram(input, mode);
  expect(compiled.supported).toBe(true);
  if (!compiled.supported) throw Error(compiled.reason);
  expect(compiled.program.permissionDeadline).toBe("current-turn-end");
  expect(compiled.program.sourceModeReceipt.groups[0].selectedOptionLines).toEqual([2]);
  const result = windows.executeResourceAccessGrant(
    input,
    frame,
    ref,
    resourceContext(),
    null,
    resourceRules,
  );
  expect(result.unsupported).toBe(false);
  expect(result.transitions).toHaveLength(1);
  const next = result.transitions[0];
  expect(next.state.exile).toEqual(frame.library);
  expect(next.state.library).toHaveLength(0);
  expect(next.state.hand).toHaveLength(0);
  expect(next.state.graveyard).toEqual([ref.physicalId]);
  expect(next.grant.grantedPhysicalIds).toEqual(frame.library);
  expect(next.grant.castingPayment).toBe("normal-cost");
  expect(Object.values(next.state.mana).reduce((a, b) => a + b, 0)).toBe(0);
  expect(hash(frame)).toBe(before);
});
it("does not grant resources when casting payment, source or sorcery timing is unavailable", () => {
  const { input, frame, ref } = resourceInput();
  for (const changed of [
    { ...resourceContext(), controllerTurn: false },
    { ...resourceContext(), stackEmpty: false },
    { ...resourceContext(), hasPriority: false },
  ])
    expect(
      windows.executeResourceAccessGrant(input, frame, ref, changed, null, resourceRules)
        .transitions,
    ).toEqual([]);
  frame.mana.R = 0;
  frame.mana.C = 3;
  expect(
    windows.executeResourceAccessGrant(input, frame, ref, resourceContext(), null, resourceRules)
      .transitions,
  ).toEqual([]);
});
it("retains exact permission terms for the opponent-library mode without inventing opponent contents", () => {
  const input = modalPermissionFixture as unknown as Parameters<
    typeof windows.executeBoundAccessSpell
  >[0];
  const [mode] = projectResourceAccessModes(input),
    compiled = windows.compileResourceAccessGrantProgram(input, mode);
  expect(compiled.supported).toBe(true);
  if (!compiled.supported) throw Error(compiled.reason);
  expect(compiled.program.permissionDeadline).toBe("next-controller-turn-end");
  expect(compiled.program.manaSpendingPermission).toBe("any-color");
  expect(compiled.program.nominalGrantCount).toBeLessThan(compiled.program.nominalExileCount);
  expect(compiled.program.sourceOwner).toBe("target-opponent");
});

it("rejects an extra printed clause instead of silently resolving only the recognized exile effect", () => {
  const { input, mode } = resourceInput();
  const fact = input.cardFacts.find((card) => card.oracleId === mode.oracleId)!;
  const line = fact.faces[0].abilityLines[2];
  line.text += " You lose 5 life.";
  line.evidence.excerpt = line.text;
  expect(windows.compileResourceAccessGrantProgram(input, mode).supported).toBe(false);
});

it("resolves the available part of a short library and cannot pay or consume the same source twice", () => {
  const { input, frame, ref } = resourceInput();
  frame.graveyard.push(...frame.library.splice(2));
  const first = windows.executeResourceAccessGrant(
    input,
    frame,
    ref,
    resourceContext(),
    null,
    resourceRules,
  );
  expect(first.transitions).toHaveLength(1);
  const next = first.transitions[0];
  expect(next.grant.grantedPhysicalIds).toHaveLength(2);
  expect(
    windows.executeResourceAccessGrant(
      input,
      next.state,
      ref,
      resourceContext(),
      null,
      resourceRules,
    ).transitions,
  ).toEqual([]);
  expect(() =>
    windows.executeResourceAccessGrant(
      input,
      frame,
      ref,
      resourceContext(),
      [frame.library[0]],
      resourceRules,
    ),
  ).toThrow(/choice/i);
});
it("does not ignore unmodeled battlefield effects while resolving a source spell", () => {
  const { input, frame, ref } = resourceInput();
  const external = permissionFixture.cases["Collector Ouphe"].input as unknown as typeof input;
  input.cardFacts.push(...structuredClone(external.cardFacts));
  input.intrinsicCapabilities.cards.push(...structuredClone(external.intrinsicCapabilities.cards));
  const card = external.cardFacts[0],
    physicalId = "grant-instance:" + card.oracleId;
  frame.cards.push({ physicalId, oracleId: card.oracleId });
  frame.battlefield.push(physicalId);
  expect(
    windows.executeResourceAccessGrant(input, frame, ref, resourceContext(), null, resourceRules)
      .unsupported,
  ).toBe(true);
});

it("offers source-to-use permission sequences sharing one physical and payment state", () => {
  expect(windows).toHaveProperty("executeResourcePermissionSequence");
});

function permissionEpisode(
  sourcePolicy: "BoundManaSourcePolicy@2" | "BoundManaSourcePolicy@3" = "BoundManaSourcePolicy@2",
) {
  const { input, frame, ref } = resourceInput();
  const initial = {
    ...frame,
    turn: 3,
    landsPlayedThisTurn: 0,
    permanents: {},
    drawRule: "multiplayer" as const,
  };
  const physical = (name: string) =>
    initial.cards.find(
      (card) => card.oracleId === input.cardFacts.find((fact) => fact.name === name)!.oracleId,
    )!.physicalId;
  const engine = manaWindows.createBoundManaExecutor({
    basic: input,
    ...resourceRules,
    sourcePolicy,
  });
  const activate = (name: string) => {
    const oracleId = input.cardFacts.find((fact) => fact.name === name)!.oracleId,
      compiled = engine.compile({ oracleId, faceIndex: 0 });
    if (!compiled.supported) throw Error(compiled.reason);
    return {
      kind: "activate-mana",
      physicalId: physical(name),
      modeId: compiled.program.modes[0].modeId,
    };
  };
  const play = (name: string) => ({
    kind: "use-permitted",
    physicalId: physical(name),
    faceIndex: 0,
  });
  return { input, initial, ref, physical, play, activate };
}
it("converts permitted land and rocks through one paid state chain without putting them in hand", () => {
  const f = permissionEpisode(),
    before = hash(f.initial);
  const result = windows.executeResourcePermissionSequence(
    f.input,
    f.initial,
    f.ref,
    resourceContext(),
    null,
    [
      f.play("Island"),
      f.activate("Island"),
      f.play("Sol Ring"),
      f.activate("Sol Ring"),
      f.play("Arcane Signet"),
    ],
    resourceRules,
  );
  expect(result.unsupported).toBe(false);
  expect(result.transitions).toHaveLength(1);
  const end = result.transitions[0];
  expect(end.usedPhysicalIds).toHaveLength(3);
  expect(new Set(end.usedPhysicalIds).size).toBe(3);
  expect(end.state.hand).toHaveLength(0);
  expect(end.state.exile).toHaveLength(0);
  expect(end.state.battlefield).toHaveLength(3);
  expect(end.state.landsPlayedThisTurn).toBe(1);
  expect(end.permissionUseTrace).toHaveLength(5);
  expect(Object.values(end.state.mana).reduce((a, b) => a + b, 0)).toBe(0);
  expect(hash(f.initial)).toBe(before);
  const invalid = structuredClone(result);
  invalid.transitions[0].usedPhysicalIds.push(end.usedPhysicalIds[0]);
  expect(permissionContracts.resourcePermissionSequenceSchema.safeParse(invalid).success).toBe(
    false,
  );
  const altered = structuredClone(result);
  altered.transitions[0].permissionUseTrace[0].stateBeforeHash = hash("foreign-state");
  expect(permissionContracts.resourcePermissionSequenceSchema.safeParse(altered).success).toBe(
    false,
  );
});
it("does not turn a play permission into an extra land drop or duplicate a spent physical card", () => {
  const f = permissionEpisode();
  f.initial.landsPlayedThisTurn = 1;
  expect(
    windows.executeResourcePermissionSequence(
      f.input,
      f.initial,
      f.ref,
      resourceContext(),
      null,
      [f.play("Island")],
      resourceRules,
    ).transitions,
  ).toEqual([]);
  f.initial.landsPlayedThisTurn = 0;
  expect(
    windows.executeResourcePermissionSequence(
      f.input,
      f.initial,
      f.ref,
      resourceContext(),
      null,
      [f.play("Island"), f.activate("Island"), f.play("Sol Ring"), f.play("Sol Ring")],
      resourceRules,
    ).transitions,
  ).toEqual([]);
  expect(
    windows.executeResourcePermissionSequence(
      f.input,
      f.initial,
      f.ref,
      resourceContext(),
      null,
      [f.play("Sol Ring")],
      resourceRules,
    ).transitions,
  ).toEqual([]);
});
it("binds the turn and refuses an action outside the generated permission set", () => {
  const f = permissionEpisode();
  expect(() =>
    windows.executeResourcePermissionSequence(
      f.input,
      f.initial,
      f.ref,
      { ...resourceContext(), turn: 4 },
      null,
      [],
      resourceRules,
    ),
  ).toThrow(/turn identity/i);
  expect(
    windows.executeResourcePermissionSequence(
      f.input,
      f.initial,
      f.ref,
      resourceContext(),
      null,
      [{ kind: "use-permitted", physicalId: f.ref.physicalId, faceIndex: 0 }],
      resourceRules,
    ).transitions,
  ).toEqual([]);
});

it("provides a strict replayable permission sequence output contract", () => {
  expect(permissionContracts).toHaveProperty("resourcePermissionSequenceSchema");
});

it("binds permission replay identity to the source and permitted card facts", () => {
  const f = permissionEpisode(),
    actions = [
      f.play("Island"),
      f.activate("Island"),
      f.play("Sol Ring"),
      f.activate("Sol Ring"),
      f.play("Arcane Signet"),
    ];
  const before = windows.executeResourcePermissionSequence(
    f.input,
    f.initial,
    f.ref,
    resourceContext(),
    null,
    actions,
    resourceRules,
  );
  const changed = structuredClone(f.input);
  changed.cardFacts.find((card) => card.name === "Arcane Signet")!.faces[0].manaCost = "{3}";
  const after = windows.executeResourcePermissionSequence(
    changed,
    f.initial,
    f.ref,
    resourceContext(),
    null,
    actions,
    resourceRules,
  );
  expect(after.inputHash).not.toBe(before.inputHash);
});

it("does not leave duplicate legendary names on the battlefield in a quantity counterfactual", () => {
  const f = permissionEpisode(),
    island = f.input.cardFacts.find((card) => card.name === "Island")!;
  island.quantity = 2;
  island.faces[0].supertypes = ["Legendary"];
  f.initial.cards.push({ physicalId: "earlier-legendary-land", oracleId: island.oracleId });
  f.initial.battlefield.push("earlier-legendary-land");
  const state: manaWindows.ManaWindowState = {
    ...f.initial,
    permanents: {
      "earlier-legendary-land": {
        faceIndex: 0,
        enteredTurn: 2,
        controllerSinceTurn: 2,
        tapped: false,
      },
    },
  };
  const result = windows.executeResourcePermissionSequence(
    f.input,
    state,
    f.ref,
    resourceContext(),
    null,
    [f.play("Island")],
    resourceRules,
  );
  expect(result.unsupported).toBe(true);
  expect(result.transitions).toEqual([]);
});

it("offers a separately selected permission-payment sequence version", () => {
  expect(windows).toHaveProperty("executeResourcePermissionSequenceV2");
});

function changePermissionPayment(
  f: ReturnType<typeof permissionEpisode>,
  kind: "free" | "any-color",
) {
  // Synthetic rule-equivalent payment scenario, never new product semantics or a model Gate.
  const fact = f.input.cardFacts.find(
    (card) =>
      card.oracleId ===
      f.initial.cards.find((card) => card.physicalId === f.ref.physicalId)!.oracleId,
  )!;
  const card = f.input.intrinsicCapabilities.cards.find((card) => card.oracleId === fact.oracleId)!;
  const index = Number(f.ref.locator.split("/")[2]),
    ability = card.profile.abilities[index];
  if (!("instructions" in ability)) throw Error("Missing permission instruction");
  const text =
    kind === "free"
      ? "Until end of turn, you may cast the cards exiled this way from exile without paying their mana costs."
      : "Until end of turn, you may play the cards exiled this way from exile, and you may spend mana as though it were mana of any color to cast them.";
  Object.assign(ability.instructions[1], {
    operation: kind === "free" ? "cast-permission" : "play-permission",
    statement: text,
  });
  const line = fact.faces[0].abilityLines[2];
  line.text = "• Exile the top three cards of your library. " + text;
  line.evidence.excerpt = line.text;
  fact.faces[0].oracleText = fact.faces[0].abilityLines.map((line) => line.text).join("\n");
  card.semanticKey = hash({ original: card.semanticKey, syntheticPayment: kind });
  card.profileHash = hash(card.profile);
  for (const binding of card.abilities)
    binding.definitionId =
      "intrinsic:" +
      hash({
        semanticKey: card.semanticKey,
        profileHash: card.profileHash,
        key: binding.key,
        pointer: binding.pointer,
      });
  f.ref.definitionId = card.abilities.find(
    (binding) => binding.pointer === "/abilities/" + index,
  )!.definitionId;
}
it("uses a bound free casting permission without waiving the source spell or permitting a land cast", () => {
  const f = permissionEpisode("BoundManaSourcePolicy@3");
  changePermissionPayment(f, "free");
  const result = windows.executeResourcePermissionSequenceV2(
    f.input,
    f.initial,
    f.ref,
    resourceContext(),
    null,
    [f.play("Sol Ring"), f.play("Arcane Signet")],
    resourceRules,
  );
  expect(result.schemaVersion).toBe("ResourcePermissionSequence@2");
  expect(result.transitions).toHaveLength(1);
  expect(result.transitions[0].usedPhysicalIds).toHaveLength(2);
  expect(Object.values(result.transitions[0].state.mana).reduce((a, b) => a + b, 0)).toBe(0);
  expect(
    windows.executeResourcePermissionSequenceV2(
      f.input,
      f.initial,
      f.ref,
      resourceContext(),
      null,
      [f.play("Island")],
      resourceRules,
    ).transitions,
  ).toEqual([]);
  expect(
    windows.executeResourcePermissionSequence(
      f.input,
      f.initial,
      f.ref,
      resourceContext(),
      null,
      [f.play("Sol Ring")],
      resourceRules,
    ).unsupported,
  ).toBe(true);
});
it("uses a bound any-color spending permission and still consumes the shared mana", () => {
  const f = permissionEpisode("BoundManaSourcePolicy@3");
  f.input.cardFacts.find((card) => card.name === "Arcane Signet")!.faces[0].manaCost = "{U}{U}";
  f.initial.mana.C = 4;
  const ordinary = windows.executeResourcePermissionSequenceV2(
    f.input,
    f.initial,
    f.ref,
    resourceContext(),
    null,
    [f.play("Arcane Signet")],
    resourceRules,
  );
  expect(ordinary.unsupported).toBe(false);
  expect(ordinary.transitions).toEqual([]);
  changePermissionPayment(f, "any-color");
  const result = windows.executeResourcePermissionSequenceV2(
    f.input,
    f.initial,
    f.ref,
    resourceContext(),
    null,
    [f.play("Arcane Signet")],
    resourceRules,
  );
  expect(result.transitions).toHaveLength(1);
  expect(result.transitions[0].usedPhysicalIds).toHaveLength(1);
  expect(Object.values(result.transitions[0].state.mana).reduce((a, b) => a + b, 0)).toBe(0);
  expect(result.transitions[0].grant.manaSpendingPermission).toBe("any-color");
});

it("offers a source-bound permission policy kernel for exact and sampled shared-world checks", () => {
  expect(windows).toHaveProperty("createResourcePermissionPolicyKernelFactory");
});

function permissionPolicyInput() {
  const f = permissionEpisode("BoundManaSourcePolicy@3");
  const forest = structuredClone(manaSourceFixture.cases.Forest) as unknown as typeof f.input;
  f.input.cardFacts.push(...forest.cardFacts);
  f.input.intrinsicCapabilities.cards.push(...forest.intrinsicCapabilities.cards);
  const forestId = "grant-instance:" + forest.cardFacts[0].oracleId;
  f.initial.cards.push({ physicalId: forestId, oracleId: forest.cardFacts[0].oracleId });
  f.initial.library.push(forestId);
  const policy = {
    schemaVersion: "ResourcePermissionPolicyModel@1",
    knownTopCount: 0,
    useOrder: [f.physical("Island"), forestId, f.physical("Sol Ring"), f.physical("Arcane Signet")],
    events: [1, 2, 3].map((amount) => ({
      eventId: "used-" + amount,
      minimumPermissionUses: amount,
      slots: [],
      manaCosts: [] as string[],
    })),
    objectiveEventIds: ["used-3"],
    budget: { maximumNodes: 10000, maximumReplayCalls: 10000, maximumActions: 10 },
  };
  return { f, policy };
}
function exactPermissionPolicy(
  create: () => LazyPolicyModel,
  routeIds = ["used-1", "used-2", "used-3"],
  objectiveRouteIds = ["used-3"],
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
                (action) => action.actionId === kernel.selectAction(id, raw.actions),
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
    compilerVersion: "ResourcePermissionPolicyKernel@1",
    compilerInputHash: kernel.modelHash,
    programHashes: [kernel.modelHash],
    root: kernel.root,
    routeIds,
    objectiveRouteIds,
    nodes: [...nodes.values()],
    budget: {
      maximumStates: 10000,
      maximumEdges: 50000,
      maximumArithmeticOperations: 1000000,
      maximumIntegerBits: 4096,
    },
  });
}
it("estimates actual permission uses on random physical exile worlds with an exact small reference", () => {
  const { f, policy } = permissionPolicyInput();
  const create = windows.createResourcePermissionPolicyKernelFactory(
    f.input,
    f.initial,
    f.ref,
    resourceContext(),
    policy,
    resourceRules,
  );
  const exact = exactPermissionPolicy(create);
  expect(exact.objectiveProbability.value).toBe(0.5);
  expect(exact.routeProbabilities.find((row) => row.routeId === "used-1")!.probability.value).toBe(
    1,
  );
  const kernel = create(),
    sampled = evaluateSeededPolicy(
      {
        schemaVersion: "SeededPolicyEvaluationInput@2",
        modelHash: kernel.modelHash,
        policyHash: kernel.policyHash,
        seed: "permission-shared-world",
        sampleCount: 256,
        confidenceLevel: 0.95,
        intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
        routeIds: ["used-1", "used-2", "used-3"],
        objectiveRouteIds: ["used-3"],
        budget: { maximumTransitions: 100000 },
      },
      create,
    );
  expect(sampled.objective.interval.low).toBeLessThanOrEqual(0.5);
  expect(sampled.objective.interval.high).toBeGreaterThanOrEqual(0.5);
  expect(sampled.objective.successes).toBe(
    sampled.routes.find((row) => row.routeId === "used-3")!.successes,
  );
  const reordered = structuredClone(f.initial);
  reordered.library.reverse();
  expect(
    windows.createResourcePermissionPolicyKernelFactory(
      f.input,
      reordered,
      f.ref,
      resourceContext(),
      policy,
      resourceRules,
    )().modelHash,
  ).toBe(kernel.modelHash);
});
it("keeps known top information, shared land drops and the source payment inside the same permission model", () => {
  const { f, policy } = permissionPolicyInput();
  f.initial.library = [
    f.physical("Sol Ring"),
    ...f.initial.library.filter((id) => id !== f.physical("Sol Ring")),
  ];
  policy.knownTopCount = 1;
  const exact = () =>
    exactPermissionPolicy(
      windows.createResourcePermissionPolicyKernelFactory(
        f.input,
        f.initial,
        f.ref,
        resourceContext(),
        policy,
        resourceRules,
      ),
    );
  expect(exact().objectiveProbability.value).toBeCloseTo(2 / 3, 12);
  f.initial.landsPlayedThisTurn = 1;
  expect(exact().routeProbabilities.every((row) => row.probability.value === 0)).toBe(true);
  f.initial.landsPlayedThisTurn = 0;
  f.initial.mana.R = 0;
  expect(exact().routeProbabilities.every((row) => row.probability.value === 0)).toBe(true);
});

it("retains inspectable actual payment witnesses for each permission decision", () => {
  const { f, policy } = permissionPolicyInput();
  expect(
    windows.createResourcePermissionPolicyKernelFactory(
      f.input,
      f.initial,
      f.ref,
      resourceContext(),
      policy,
      resourceRules,
    )(),
  ).toHaveProperty("getWitness");
});

it("cannot revise an earlier payment when expanding any legal continuation", () => {
  const { f, policy } = permissionPolicyInput();
  policy.knownTopCount = 3;
  policy.budget.maximumReplayCalls = 100000;
  f.initial.mana.C = 5;
  f.initial.mana.U = 5;
  // Synthetic fixed-color source cost isolates later generic payment choices.
  f.input.cardFacts.find(
    (card) =>
      card.oracleId ===
      f.initial.cards.find((card) => card.physicalId === f.ref.physicalId)!.oracleId,
  )!.faces[0].manaCost = "{R}";
  const kernel = windows.createResourcePermissionPolicyKernelFactory(
    f.input,
    f.initial,
    f.ref,
    resourceContext(),
    policy,
    resourceRules,
  )();
  const pending = [kernel.root],
    visited = new Set<string>();
  let comparisons = 0;
  for (let index = 0; index < pending.length; index++) {
    const id = pending[index];
    if (visited.has(id)) continue;
    visited.add(id);
    const node = kernel.getNode(id),
      before = kernel.getWitness(id);
    for (const target of node.kind === "chance"
      ? node.outcomes.map((row) => row.target)
      : node.kind === "decision"
        ? node.actions.map((row) => row.target)
        : []) {
      const after = kernel.getWitness(target);
      if (before && after) {
        expect(
          after.frame.permissionUseTrace.slice(0, before.frame.permissionUseTrace.length),
        ).toEqual(before.frame.permissionUseTrace);
        comparisons++;
      }
      pending.push(target);
    }
  }
  expect(comparisons).toBeGreaterThan(1);
});

it("keeps payment histories with the same final inventory distinct for permission-policy replay", () => {
  const f = permissionEpisode("BoundManaSourcePolicy@3");
  f.initial.mana.C = 5;
  f.initial.mana.U = 5;
  f.input.cardFacts.find(
    (card) =>
      card.oracleId ===
      f.initial.cards.find((card) => card.physicalId === f.ref.physicalId)!.oracleId,
  )!.faces[0].manaCost = "{R}";
  const first = windows.executeResourcePermissionSequenceV2(
    f.input,
    f.initial,
    f.ref,
    resourceContext(),
    null,
    [f.play("Sol Ring")],
    resourceRules,
  );
  const second = windows.executeResourcePermissionSequenceV2(
    f.input,
    f.initial,
    f.ref,
    resourceContext(),
    null,
    [f.play("Sol Ring"), f.play("Arcane Signet")],
    resourceRules,
  );
  expect(first.transitions.length).toBeGreaterThan(1);
  for (const before of first.transitions)
    expect(
      second.transitions.some(
        (after) =>
          hash(after.grant) === hash(before.grant) &&
          hash(after.permissionUseTrace.slice(0, 1)) === hash(before.permissionUseTrace),
      ),
    ).toBe(true);
});

it("checks readiness slots and all required payments against one actually reached permission state", () => {
  const { f, policy } = permissionPolicyInput();
  const slot = { zone: "battlefield" as const, physicalIds: [f.physical("Sol Ring")] };
  const events = [
    { eventId: "one-funded-slot", minimumPermissionUses: 2, slots: [slot], manaCosts: ["{2}"] },
    {
      eventId: "shared-mana-twice",
      minimumPermissionUses: 2,
      slots: [slot],
      manaCosts: ["{2}", "{2}"],
    },
    {
      eventId: "shared-component-twice",
      minimumPermissionUses: 2,
      slots: [slot, slot],
      manaCosts: [],
    },
  ];
  const create = windows.createResourcePermissionPolicyKernelFactory(
    f.input,
    f.initial,
    f.ref,
    resourceContext(),
    { ...policy, events, objectiveEventIds: events.map((event) => event.eventId) },
    resourceRules,
  );
  const result = exactPermissionPolicy(
    create,
    events.map((event) => event.eventId),
    events.map((event) => event.eventId),
  );
  expect(result.objectiveProbability.value).toBe(0.75);
  expect(
    result.routeProbabilities
      .filter((row) => row.routeId !== "one-funded-slot")
      .every((row) => row.probability.value === 0),
  ).toBe(true);
});
it("declares the action horizon and fails capacity overruns without returning a partial probability", () => {
  const { f, policy } = permissionPolicyInput();
  policy.knownTopCount = 3;
  policy.budget.maximumActions = 1;
  const kernel = windows.createResourcePermissionPolicyKernelFactory(
    f.input,
    f.initial,
    f.ref,
    resourceContext(),
    policy,
    resourceRules,
  )();
  let id = kernel.root,
    reachedHorizon = false;
  for (let step = 0; step < 20; step++) {
    const node = kernel.getNode(id),
      witness = kernel.getWitness(id);
    if (witness) reachedHorizon ||= witness.actionHorizonReached;
    if (node.kind === "terminal") {
      expect(node.achievedRouteIds).not.toContain("used-2");
      break;
    }
    if (node.kind !== "decision") throw Error("Known top fixture cannot have hidden observations");
    id = node.actions.find(
      (action) => action.actionId === kernel.selectAction(id, node.actions),
    )!.target;
  }
  expect(reachedHorizon).toBe(true);
  policy.budget.maximumReplayCalls = 1;
  expect(() =>
    exactPermissionPolicy(
      windows.createResourcePermissionPolicyKernelFactory(
        f.input,
        f.initial,
        f.ref,
        resourceContext(),
        policy,
        resourceRules,
      ),
    ),
  ).toThrow(/budget/i);
});

it("explicitly groups interchangeable physical draws without changing exact policy probabilities", () => {
  const { f, policy } = permissionPolicyInput(),
    forest = f.input.cardFacts.find((card) => card.name === "Forest")!;
  forest.quantity = 3;
  const copies = ["forest-copy-2", "forest-copy-3"];
  f.initial.cards.push(...copies.map((physicalId) => ({ physicalId, oracleId: forest.oracleId })));
  f.initial.library.push(...copies);
  policy.useOrder.splice(2, 0, ...copies);
  const raw = windows.createResourcePermissionPolicyKernelFactory(
    f.input,
    f.initial,
    f.ref,
    resourceContext(),
    policy,
    resourceRules,
  );
  const grouped = windows.createResourcePermissionPolicyKernelFactory(
    f.input,
    f.initial,
    f.ref,
    resourceContext(),
    {
      ...policy,
      schemaVersion: "ResourcePermissionPolicyModel@2",
      chanceEquivalence: "same-oracle-slot-and-priority-block@1",
    },
    resourceRules,
  );
  expect(grouped().modelHash).not.toBe(raw().modelHash);
  const node = grouped().getNode(grouped().root);
  if (node.kind !== "chance") throw Error("Expected physical reveal");
  expect(node.outcomes).toHaveLength(4);
  expect(node.outcomes.reduce((total, row) => total + row.weight, 0)).toBe(6);
  const expected = exactPermissionPolicy(raw),
    actual = exactPermissionPolicy(grouped);
  expect(actual.objectiveProbability.value).toBe(0.2);
  expect(actual.routeProbabilities).toEqual(expected.routeProbabilities);
  const changed = structuredClone(policy);
  const forestId = f.initial.cards.find((card) => card.oracleId === forest.oracleId)!.physicalId;
  const scoped = {
    ...changed,
    events: [
      ...changed.events,
      {
        eventId: "specific-copy",
        minimumPermissionUses: 1,
        slots: [{ zone: "battlefield", physicalIds: [forestId] }],
        manaCosts: [],
      },
    ],
  };
  const distinct = windows.createResourcePermissionPolicyKernelFactory(
    f.input,
    f.initial,
    f.ref,
    resourceContext(),
    {
      ...scoped,
      schemaVersion: "ResourcePermissionPolicyModel@2",
      chanceEquivalence: "same-oracle-slot-and-priority-block@1",
    },
    resourceRules,
  )();
  const distinctRoot = distinct.getNode(distinct.root);
  if (distinctRoot.kind !== "chance") throw Error("Expected physical reveal");
  expect(distinctRoot.outcomes).toHaveLength(5);
});

it("freezes the source snapshot before deferred policy expansion", () => {
  const { f, policy } = permissionPolicyInput();
  policy.knownTopCount = 3;
  const create = windows.createResourcePermissionPolicyKernelFactory(
    f.input,
    f.initial,
    f.ref,
    resourceContext(),
    policy,
    resourceRules,
  );
  f.input.cardFacts.find((card) => card.name === "Sol Ring")!.faces[0].manaCost = "{99}";
  expect(exactPermissionPolicy(create).objectiveProbability.value).toBe(1);
});

import tutorStateFixture from "../__fixtures__/tutor-access-fixture.json";
const tutorBasic = tutorStateFixture as unknown as Parameters<
  typeof windows.executeBoundAccessSpell
>[0];
const tutorFact = (name: string) => tutorBasic.cardFacts.find((card) => card.name === name)!;
const tutorId = (name: string) => "tutor-instance:" + tutorFact(name).oracleId;
function tutorRef(name: string) {
  return {
    physicalId: tutorId(name),
    definitionId: tutorBasic.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === tutorFact(name).oracleId,
    )!.abilities[0].definitionId,
  };
}
function tutorState(name: string) {
  return {
    cards: tutorBasic.cardFacts.map((card) => ({
      physicalId: tutorId(card.name),
      oracleId: card.oracleId,
    })),
    hand: [tutorId(name)],
    library: tutorBasic.cardFacts
      .filter((card) => card.name !== name)
      .map((card) => tutorId(card.name)),
    battlefield: [],
    graveyard: [],
    exile: [],
    command: [],
    knownPhysicalIds: [tutorId(name)],
    phase: "main" as const,
    life: 40,
    mana: { W: 0, U: 0, B: 1, R: 0, G: 0, C: 1 },
  };
}
describe("source-bound tutor payment and actual destination", () => {
  it("derives legal targets from the actual bound selector and spends the tutor only once", () => {
    const input = tutorState("Demonic Tutor"),
      before = hash(input);
    const result = windows.executeBoundTutorUse(
      tutorBasic,
      input,
      tutorRef("Demonic Tutor"),
      tutorId("Entomb"),
    );
    expect(result.unsupported).toBe(false);
    expect(result.transitions.length).toBeGreaterThan(0);
    for (const transition of result.transitions) {
      expect(transition.state.hand).toEqual([tutorId("Entomb")]);
      expect(transition.state.graveyard).toEqual([tutorId("Demonic Tutor")]);
      expect(transition.state.library).not.toContain(tutorId("Entomb"));
      expect(transition.knownTopCount).toBe(0);
      expect(
        windows.executeBoundTutorUse(
          tutorBasic,
          transition.state,
          tutorRef("Demonic Tutor"),
          tutorId("Vampiric Tutor"),
        ).transitions,
      ).toEqual([]);
    }
    expect(hash(input)).toBe(before);
  });
  it("puts a top tutor's selected physical card outside the shuffle and retains its real life loss", () => {
    const result = windows.executeBoundTutorUse(
      tutorBasic,
      tutorState("Vampiric Tutor"),
      tutorRef("Vampiric Tutor"),
      tutorId("Entomb"),
    );
    expect(result.transitions.length).toBeGreaterThan(0);
    for (const transition of result.transitions) {
      expect(transition.state.library[0]).toBe(tutorId("Entomb"));
      expect(transition.state.hand).not.toContain(tutorId("Entomb"));
      expect(transition.state.life).toBe(38);
      expect(transition.knownTopCount).toBe(1);
    }
  });
  it("puts an Entomb target into the graveyard without treating it as an available hand component", () => {
    const result = windows.executeBoundTutorUse(
      tutorBasic,
      tutorState("Entomb"),
      tutorRef("Entomb"),
      tutorId("Vampiric Tutor"),
    );
    expect(result.transitions.length).toBeGreaterThan(0);
    for (const transition of result.transitions) {
      expect(transition.state.graveyard).toContain(tutorId("Vampiric Tutor"));
      expect(transition.state.hand).not.toContain(tutorId("Vampiric Tutor"));
      expect(transition.state.library).not.toContain(tutorId("Vampiric Tutor"));
    }
  });
  it("shares the colored budget across successive searches and does not fail an unrestricted search while cards remain", () => {
    const input = tutorState("Demonic Tutor");
    expect(
      windows.executeBoundTutorUse(tutorBasic, input, tutorRef("Demonic Tutor"), null).transitions,
    ).toEqual([]);
    const first = windows.executeBoundTutorUse(
      tutorBasic,
      input,
      tutorRef("Demonic Tutor"),
      tutorId("Vampiric Tutor"),
    );
    expect(
      first.transitions.every(
        (transition) =>
          windows.executeBoundTutorUse(
            tutorBasic,
            transition.state,
            tutorRef("Vampiric Tutor"),
            tutorId("Entomb"),
          ).transitions.length === 0,
      ),
    ).toBe(true);
    input.mana.B = 2;
    const funded = windows.executeBoundTutorUse(
      tutorBasic,
      input,
      tutorRef("Demonic Tutor"),
      tutorId("Vampiric Tutor"),
    );
    expect(
      funded.transitions.some(
        (transition) =>
          windows.executeBoundTutorUse(
            tutorBasic,
            transition.state,
            tutorRef("Vampiric Tutor"),
            tutorId("Entomb"),
          ).transitions.length > 0,
      ),
    ).toBe(true);
  });
});

it("rejects omitted mandatory tutor payments instead of pricing them as free", () => {
  const changed = structuredClone(tutorBasic),
    card = changed.cardFacts.find((card) => card.name === "Demonic Tutor")!;
  card.faces[0].oracleText =
    "As an additional cost to cast this spell, sacrifice a creature.\n" + card.faces[0].oracleText;
  expect(
    windows.compileBoundTutorProgram(changed, {
      oracleId: card.oracleId,
      definitionId: tutorRef("Demonic Tutor").definitionId,
    }).supported,
  ).toBe(false);
});
it("rejects contradictory fixed printed life loss rather than silently reducing it", () => {
  const mismatch = structuredClone(tutorBasic),
    profile = mismatch.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === tutorFact("Vampiric Tutor").oracleId,
    )!;
  const ability = profile.profile.abilities[0];
  if (!("quantities" in ability)) throw Error("Synthetic tutor grammar mismatch");
  const loss = ability.quantities.find((quantity) => quantity.quantityKey === "v1");
  if (!loss || loss.kind !== "constant") throw Error("Synthetic loss fixture mismatch");
  loss.value = 1;
  profile.profileHash = hash(profile.profile);
  for (const binding of profile.abilities)
    binding.definitionId =
      "intrinsic:" +
      hash({
        semanticKey: profile.semanticKey,
        profileHash: profile.profileHash,
        key: binding.key,
        pointer: binding.pointer,
      });
  expect(
    windows.compileBoundTutorProgram(mismatch, {
      oracleId: profile.oracleId,
      definitionId: profile.abilities[0].definitionId,
    }).supported,
  ).toBe(false);
});

import singleSearchFixture from "../__fixtures__/single-search-v2-fixture.json";
const singleSearchBasic = singleSearchFixture as unknown as Parameters<
  typeof windows.executeBoundAccessSpell
>[0];
const singleSearchNames = [
  "Worldly Tutor",
  "Enlightened Tutor",
  "Mystical Tutor",
  "Sylvan Scrying",
  "Imperial Seal",
  "Idyllic Tutor",
  "Solve the Equation",
  "Steelshaper's Gift",
];
function searchV2Ref(basic: typeof singleSearchBasic, name: string) {
  const fact = basic.cardFacts.find((card) => card.name === name)!;
  return {
    oracleId: fact.oracleId,
    definitionId: basic.intrinsicCapabilities.cards.find((card) => card.oracleId === fact.oracleId)!
      .abilities[0].definitionId,
  };
}
function searchV2State(name: string) {
  const fact = singleSearchBasic.cardFacts.find((card) => card.name === name)!;
  return {
    cards: singleSearchBasic.cardFacts.map((card) => ({
      physicalId: card.oracleId,
      oracleId: card.oracleId,
    })),
    hand: [fact.oracleId],
    library: singleSearchBasic.cardFacts
      .filter((card) => card.oracleId !== fact.oracleId)
      .map((card) => card.oracleId),
    battlefield: [],
    graveyard: [],
    exile: [],
    command: [],
    knownPhysicalIds: [fact.oracleId],
    phase: "main" as const,
    life: 40,
    mana: { W: 3, U: 3, B: 3, R: 3, G: 3, C: 10 },
  };
}
it.each(singleSearchNames)(
  "binds the printed single-card search and its real selector for %s",
  (name) => {
    expect(windows).toHaveProperty("compileBoundTutorProgramV2");
    const ref = searchV2Ref(singleSearchBasic, name),
      result = windows.compileBoundTutorProgramV2(singleSearchBasic, ref);
    expect(result.supported).toBe(true);
    if (!result.supported) throw Error(result.reason);
    expect(result.program.schemaVersion).toBe("BoundTutorProgram@2");
    const chosen = result.program.candidateOracleIds.find((id) => id !== ref.oracleId)!;
    expect(chosen).toBeDefined();
    const before = hash(singleSearchBasic),
      state = searchV2State(name),
      resolution = windows.executeBoundTutorUseV2(
        singleSearchBasic,
        state,
        { physicalId: ref.oracleId, definitionId: ref.definitionId },
        chosen,
      );
    expect(resolution.schemaVersion).toBe("BoundTutorResolution@2");
    expect(resolution.unsupported).toBe(false);
    expect(resolution.transitions.length).toBeGreaterThan(0);
    for (const transition of resolution.transitions) {
      expect(transition.state.graveyard).toContain(ref.oracleId);
      expect(transition.state.hand).not.toContain(ref.oracleId);
      if (result.program.destination === "hand") expect(transition.state.hand).toContain(chosen);
      else {
        expect(transition.knownTopCount).toBe(1);
        expect(transition.state.library[0]).toBe(chosen);
        expect(transition.state.hand).not.toContain(chosen);
      }
      expect(transition.state.life).toBe(name === "Imperial Seal" ? 38 : 40);
    }
    expect(hash(singleSearchBasic)).toBe(before);
    expect(windows.compileBoundTutorProgram(singleSearchBasic, ref).supported).toBe(false);
  },
);
it("retains exact narrow target pools and permits fail-to-find only under a stated quality", () => {
  const forest = singleSearchBasic.cardFacts.find((card) => card.name === "Forest")!.oracleId,
    ring = singleSearchBasic.cardFacts.find((card) => card.name === "Sol Ring")!.oracleId;
  for (const [name, target] of [
    ["Sylvan Scrying", forest],
    ["Enlightened Tutor", ring],
  ]) {
    const ref = searchV2Ref(singleSearchBasic, name),
      compiled = windows.compileBoundTutorProgramV2(singleSearchBasic, ref);
    if (!compiled.supported) throw Error(compiled.reason);
    expect(compiled.program.candidateOracleIds).toContain(target);
    expect(
      windows.executeBoundTutorUseV2(
        singleSearchBasic,
        searchV2State(name),
        { physicalId: ref.oracleId, definitionId: ref.definitionId },
        null,
      ).transitions.length,
    ).toBeGreaterThan(0);
  }
  const ref = searchV2Ref(singleSearchBasic, "Imperial Seal");
  expect(
    windows.executeBoundTutorUseV2(
      singleSearchBasic,
      searchV2State("Imperial Seal"),
      { physicalId: ref.oracleId, definitionId: ref.definitionId },
      null,
    ).transitions,
  ).toEqual([]);
  const narrow = searchV2Ref(singleSearchBasic, "Sylvan Scrying");
  expect(
    windows.executeBoundTutorUseV2(
      singleSearchBasic,
      searchV2State("Sylvan Scrying"),
      { physicalId: narrow.oracleId, definitionId: narrow.definitionId },
      ring,
    ).transitions,
  ).toEqual([]);
});
it("rejects a broadened selector even when the forged semantic binding is internally consistent", () => {
  const input = structuredClone(singleSearchBasic),
    ref = searchV2Ref(input, "Worldly Tutor"),
    card = input.intrinsicCapabilities.cards.find((card) => card.oracleId === ref.oracleId)!;
  const ability = card.profile.abilities[0];
  if (!("queries" in ability)) throw Error("Fixture");
  const query = ability.queries.find((q) => q.kind === "objects");
  if (!query || query.kind !== "objects") throw Error("Fixture");
  query.objects = { anyOf: [{ allOf: [{ kind: "object-kind", value: "card" }] }] };
  card.profileHash = hash(card.profile);
  for (const binding of card.abilities)
    binding.definitionId =
      "intrinsic:" +
      hash({
        semanticKey: card.semanticKey,
        profileHash: card.profileHash,
        key: binding.key,
        pointer: binding.pointer,
      });
  const result = windows.compileBoundTutorProgramV2(input, {
    oracleId: ref.oracleId,
    definitionId: card.abilities[0].definitionId,
  });
  expect(result.supported).toBe(false);
});

it("rejects a target placement quantity that contradicts a printed singular search", () => {
  const input = structuredClone(singleSearchBasic),
    ref = searchV2Ref(input, "Worldly Tutor"),
    card = input.intrinsicCapabilities.cards.find((card) => card.oracleId === ref.oracleId)!;
  const ability = card.profile.abilities[0];
  if (!("quantities" in ability)) throw Error("Fixture");
  ability.quantities.push({ quantityKey: "v99", kind: "constant", value: 2 });
  const move = ability.instructions.find((i) => i.operation === "move-zone")!;
  move.quantityKeys = ["v99"];
  card.profileHash = hash(card.profile);
  for (const binding of card.abilities)
    binding.definitionId =
      "intrinsic:" +
      hash({
        semanticKey: card.semanticKey,
        profileHash: card.profileHash,
        key: binding.key,
        pointer: binding.pointer,
      });
  expect(
    windows.compileBoundTutorProgramV2(input, {
      oracleId: ref.oracleId,
      definitionId: card.abilities[0].definitionId,
    }).supported,
  ).toBe(false);
});

it("reuses an immutable prepared tutor source without changing any resolution field or input hash", () => {
  expect(windows).toHaveProperty("createBoundTutorExecutorV2");
  const ref = searchV2Ref(singleSearchBasic, "Enlightened Tutor"),
    source = { physicalId: ref.oracleId, definitionId: ref.definitionId },
    state = searchV2State("Enlightened Tutor"),
    target = singleSearchBasic.cardFacts.find((card) => card.name === "Sol Ring")!.oracleId;
  const prepared = windows.createBoundTutorExecutorV2(singleSearchBasic, [ref]),
    before = hash(state),
    expected = windows.executeBoundTutorUseV2(singleSearchBasic, state, source, target);
  expect(prepared.execute(state, source, target)).toEqual(expected);
  expect(prepared.execute(state, source, null)).toEqual(
    windows.executeBoundTutorUseV2(singleSearchBasic, state, source, null),
  );
  const result = prepared.execute(state, source, target);
  result.transitions[0].evidenceIds.push("foreign-mutated-output");
  expect(prepared.execute(state, source, target)).toEqual(expected);
  expect(hash(state)).toBe(before);
  const mutable = structuredClone(singleSearchBasic),
    snapshot = windows.createBoundTutorExecutorV2(mutable, [ref]);
  mutable.cardFacts.find((card) => card.oracleId === ref.oracleId)!.faces[0].manaCost = "{99}";
  expect(snapshot.execute(state, source, target)).toEqual(expected);
  expect(() =>
    prepared.execute(state, { ...source, definitionId: "intrinsic:foreign" }, target),
  ).toThrow(/declar|bound|source|binding/i);
});
it("preserves prepared tutor payment failures, life loss and source consumption", () => {
  const ref = searchV2Ref(singleSearchBasic, "Imperial Seal"),
    source = { physicalId: ref.oracleId, definitionId: ref.definitionId },
    target = singleSearchBasic.cardFacts.find((card) => card.name === "Sol Ring")!.oracleId,
    state = searchV2State("Imperial Seal"),
    executor = windows.createBoundTutorExecutorV2(singleSearchBasic, [ref]);
  for (const life of [2, 3, 40]) {
    state.life = life;
    expect(executor.execute(state, source, target)).toEqual(
      windows.executeBoundTutorUseV2(singleSearchBasic, state, source, target),
    );
  }
  state.mana = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 10 };
  expect(executor.execute(state, source, target)).toEqual(
    windows.executeBoundTutorUseV2(singleSearchBasic, state, source, target),
  );
});

import permanentSearchFixture from "../__fixtures__/permanent-search-fixture.json";
const permanentSearchBasic = permanentSearchFixture as unknown as Parameters<
  typeof windows.executeBoundAccessSpell
>[0];
const permanentId = (name: string) =>
  permanentSearchBasic.cardFacts.find((card) => card.name === name)!.oracleId;
function permanentRef(name: string) {
  const oracleId = permanentId(name);
  return {
    oracleId,
    definitionId: permanentSearchBasic.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === oracleId,
    )!.abilities[0].definitionId,
  };
}
function permanentState(name: string, held: string[] = []) {
  const ids = [permanentId(name), ...held.map(permanentId)];
  return {
    cards: permanentSearchBasic.cardFacts.map((card) => ({
      physicalId: card.oracleId,
      oracleId: card.oracleId,
    })),
    hand: ids,
    library: permanentSearchBasic.cardFacts
      .map((card) => card.oracleId)
      .filter((id) => !ids.includes(id)),
    battlefield: [] as string[],
    graveyard: [] as string[],
    exile: [] as string[],
    command: [] as string[],
    knownPhysicalIds: ids,
    phase: "main" as const,
    life: 40,
    mana: { W: 0, U: 4, B: 0, R: 0, G: 0, C: 10 },
    turn: 1,
    landsPlayedThisTurn: 0,
    permanents: {},
    drawRule: "multiplayer" as const,
    commanderCasts: {} as Record<string, number>,
  };
}
it("pays a permanent tutor's deployment and activation before sacrificing it for one legal search", () => {
  expect(windows).toHaveProperty("createBoundPermanentTutorExecutor");
  const ref = permanentRef("Expedition Map"),
    executor = windows.createBoundPermanentTutorExecutor(permanentSearchBasic, [ref]),
    initial = permanentState("Expedition Map");
  initial.mana = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 3 };
  const deploy = executor.execute(
    initial,
    { kind: "deploy", physicalId: ref.oracleId, definitionId: ref.definitionId },
    { targetPhysicalId: null },
  );
  expect(deploy.unsupported).toBe(false);
  expect(deploy.transitions).toHaveLength(1);
  const battlefield = deploy.transitions[0].state;
  expect(battlefield.mana.C).toBe(2);
  expect(battlefield.battlefield).toContain(ref.oracleId);
  const search = executor.execute(
    battlefield,
    { kind: "activate", physicalId: ref.oracleId, definitionId: ref.definitionId },
    { targetPhysicalId: permanentId("Forest") },
  );
  expect(search.transitions.length).toBeGreaterThan(0);
  for (const row of search.transitions) {
    expect(row.state.hand).toContain(permanentId("Forest"));
    expect(row.state.graveyard).toContain(ref.oracleId);
    expect(row.state.battlefield).not.toContain(ref.oracleId);
    expect(row.state.mana.C).toBe(0);
    expect(
      executor.execute(
        row.state,
        { kind: "activate", physicalId: ref.oracleId, definitionId: ref.definitionId },
        { targetPhysicalId: permanentId("Island") },
      ).transitions,
    ).toEqual([]);
  }
  const poor = structuredClone(battlefield);
  poor.mana.C = 1;
  expect(
    executor.execute(
      poor,
      { kind: "activate", physicalId: ref.oracleId, definitionId: ref.definitionId },
      { targetPhysicalId: permanentId("Forest") },
    ).transitions,
  ).toEqual([]);
});
it("binds a single entry trigger to the paid creature deployment and respects optional-search shuffle choice", () => {
  const ref = permanentRef("Spellseeker"),
    executor = windows.createBoundPermanentTutorExecutor(permanentSearchBasic, [ref]),
    initial = permanentState("Spellseeker");
  initial.mana.U = 1;
  initial.mana.C = 2;
  const found = executor.execute(
    initial,
    { kind: "deploy", physicalId: ref.oracleId, definitionId: ref.definitionId },
    { targetPhysicalId: permanentId("Demonic Tutor") },
  );
  expect(found.transitions.length).toBeGreaterThan(0);
  for (const row of found.transitions) {
    expect(row.state.battlefield).toContain(ref.oracleId);
    expect(row.state.hand).toContain(permanentId("Demonic Tutor"));
    expect(row.knownTopCount).toBe(0);
    expect(
      executor.execute(
        row.state,
        { kind: "deploy", physicalId: ref.oracleId, definitionId: ref.definitionId },
        { targetPhysicalId: null },
      ).transitions,
    ).toEqual([]);
  }
  expect(
    executor.execute(
      initial,
      { kind: "deploy", physicalId: ref.oracleId, definitionId: ref.definitionId },
      { targetPhysicalId: permanentId("Idyllic Tutor") },
    ).transitions,
  ).toEqual([]);
  const declined = executor.execute(
    initial,
    { kind: "deploy", physicalId: ref.oracleId, definitionId: ref.definitionId },
    { targetPhysicalId: null, performSearch: false },
  );
  expect(declined.transitions[0].knownTopCount).toBe(null);
  expect(declined.transitions[0].state.library).toEqual(initial.library);
  expect(
    executor.execute(
      initial,
      { kind: "deploy", physicalId: ref.oracleId, definitionId: ref.definitionId },
      { targetPhysicalId: null },
    ).transitions[0].knownTopCount,
  ).toBe(0);
});
it("charges a fresh colored payment and a distinct discarded artifact for each repeatable search", () => {
  const ref = permanentRef("Artificer's Intuition"),
    executor = windows.createBoundPermanentTutorExecutor(permanentSearchBasic, [ref]),
    initial = permanentState("Artificer's Intuition", ["Arcane Signet", "Lightning Greaves"]);
  initial.mana.U = 3;
  initial.mana.C = 1;
  const deployed = executor.execute(
    initial,
    { kind: "deploy", physicalId: ref.oracleId, definitionId: ref.definitionId },
    { targetPhysicalId: null },
  ).transitions[0].state;
  const first = executor.execute(
    deployed,
    {
      kind: "activate",
      physicalId: ref.oracleId,
      definitionId: ref.definitionId,
      discardPhysicalId: permanentId("Arcane Signet"),
    },
    { targetPhysicalId: permanentId("Sol Ring") },
  );
  expect(first.transitions.length).toBeGreaterThan(0);
  const one = first.transitions[0].state;
  expect(one.graveyard).toContain(permanentId("Arcane Signet"));
  expect(one.hand).toContain(permanentId("Sol Ring"));
  expect(
    executor.execute(
      one,
      {
        kind: "activate",
        physicalId: ref.oracleId,
        definitionId: ref.definitionId,
        discardPhysicalId: permanentId("Arcane Signet"),
      },
      { targetPhysicalId: permanentId("Expedition Map") },
    ).transitions,
  ).toEqual([]);
  const second = executor.execute(
    one,
    {
      kind: "activate",
      physicalId: ref.oracleId,
      definitionId: ref.definitionId,
      discardPhysicalId: permanentId("Lightning Greaves"),
    },
    { targetPhysicalId: permanentId("Expedition Map") },
  );
  expect(second.transitions.length).toBeGreaterThan(0);
  expect(second.transitions[0].state.mana.U).toBe(0);
  expect(second.transitions[0].state.hand).toEqual(
    expect.arrayContaining([permanentId("Sol Ring"), permanentId("Expedition Map")]),
  );
  const noFee = structuredClone(one);
  noFee.mana.U = 0;
  expect(
    executor.execute(
      noFee,
      {
        kind: "activate",
        physicalId: ref.oracleId,
        definitionId: ref.definitionId,
        discardPhysicalId: permanentId("Lightning Greaves"),
      },
      { targetPhysicalId: permanentId("Expedition Map") },
    ).transitions,
  ).toEqual([]);
});

it("binds permanent tutor sacrifice to the pinned sacrifice rule", () => {
  expect(windows.BOUND_PERMANENT_TUTOR_POLICY.rules).toContain("701.21a");
});
it("does not activate a newly controlled creature tutor's tap cost", () => {
  // Structural counterfactual, not a regenerated semantic or Commander deck.
  const input = structuredClone(permanentSearchBasic),
    ref = permanentRef("Expedition Map"),
    fact = input.cardFacts.find((card) => card.oracleId === ref.oracleId)!;
  fact.faces[0].cardTypes.push("Creature");
  fact.faces[0].typeLine = "Artifact Creature — Construct";
  const executor = windows.createBoundPermanentTutorExecutor(input, [ref]),
    initial = permanentState("Expedition Map");
  initial.mana.U = 0;
  initial.mana.C = 3;
  const deployed = executor.execute(
    initial,
    { kind: "deploy", physicalId: ref.oracleId, definitionId: ref.definitionId },
    { targetPhysicalId: null },
  ).transitions[0].state;
  expect(
    executor.execute(
      deployed,
      { kind: "activate", physicalId: ref.oracleId, definitionId: ref.definitionId },
      { targetPhysicalId: permanentId("Forest") },
    ).transitions,
  ).toEqual([]);
  deployed.turn = 2;
  expect(
    executor.execute(
      deployed,
      { kind: "activate", physicalId: ref.oracleId, definitionId: ref.definitionId },
      { targetPhysicalId: permanentId("Forest") },
    ).transitions.length,
  ).toBeGreaterThan(0);
});
it("uses explicit command-zone cast history and pays the next commander tax", () => {
  // Synthetic role/zone contract only; Commander legality is checked upstream.
  const input = structuredClone(permanentSearchBasic),
    ref = permanentRef("Spellseeker");
  input.cardFacts.find((card) => card.oracleId === ref.oracleId)!.zone = "command";
  const executor = windows.createBoundPermanentTutorExecutor(input, [ref]),
    initial = permanentState("Spellseeker");
  initial.hand = [];
  initial.command = [ref.oracleId];
  initial.commanderCasts[ref.oracleId] = 1;
  initial.mana.U = 1;
  initial.mana.C = 2;
  expect(
    executor.execute(
      initial,
      { kind: "deploy", physicalId: ref.oracleId, definitionId: ref.definitionId },
      { targetPhysicalId: null, performSearch: false },
    ).transitions,
  ).toEqual([]);
  initial.mana.C = 4;
  const funded = executor.execute(
    initial,
    { kind: "deploy", physicalId: ref.oracleId, definitionId: ref.definitionId },
    { targetPhysicalId: null, performSearch: false },
  );
  expect(funded.transitions[0].state.commanderCasts![ref.oracleId]).toBe(2);
  expect(funded.transitions[0].state.mana.C).toBe(0);
  delete initial.commanderCasts[ref.oracleId];
  expect(
    executor.execute(
      initial,
      { kind: "deploy", physicalId: ref.oracleId, definitionId: ref.definitionId },
      { targetPhysicalId: null, performSearch: false },
    ).unsupported,
  ).toBe(true);
});
