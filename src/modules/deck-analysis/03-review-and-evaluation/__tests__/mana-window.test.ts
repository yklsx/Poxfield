import { describe, expect, it } from "vitest";
import * as windows from "../access/mana-window";
import fixture from "../__fixtures__/mana-source-fixture.json";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  createPinnedRulesReference,
  createWorkspaceArtifactReader,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
import * as access from "../access/access-window";
import * as source from "../access/source-bound-access";
import componentFixture from "../__fixtures__/component-deploy-fixture.json";
import permanentComponentFixture from "../__fixtures__/permanent-search-fixture.json";

type Basic = Parameters<typeof windows.createBoundManaExecutor>[0]["basic"];
const cases = Object.values(fixture.cases) as unknown as Basic[];
const basic = {
  cardFacts: cases.flatMap((value) => value.cardFacts),
  intrinsicCapabilities: { cards: cases.flatMap((value) => value.intrinsicCapabilities.cards) },
} as unknown as Parameters<typeof windows.createBoundManaExecutor>[0]["basic"];
const reader = createWorkspaceArtifactReader(process.cwd());
const { reference } = createPinnedRulesReference({
  reader,
  manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
});

function componentCase(name = "Thrasios, Triton Hero") {
  const selected = componentFixture as unknown as Basic,
    body = structuredClone(selected.cardFacts.find((fact) => fact.name === name)!),
    lands = basic.cardFacts
      .filter((fact) => ["Forest", "Island"].includes(fact.name))
      .map((fact) => ({ ...structuredClone(fact), quantity: 1 })),
    cardFacts = [{ ...body, quantity: 1 }, ...lands],
    profiles = [...selected.intrinsicCapabilities.cards, ...basic.intrinsicCapabilities.cards],
    input: Basic = {
      cardFacts,
      intrinsicCapabilities: {
        cards: cardFacts.map((fact) =>
          structuredClone(profiles.find((profile) => profile.oracleId === fact.oracleId)!),
        ),
      },
    },
    cards = cardFacts.map((fact) => ({ physicalId: fact.oracleId, oracleId: fact.oracleId }));
  const state: windows.ManaWindowState & { commanderCasts?: Record<string, number> } = {
    cards,
    hand: cards.filter((card) => card.oracleId !== body.oracleId).map((card) => card.physicalId),
    command: body.zone === "command" ? [body.oracleId] : [],
    battlefield: [],
    graveyard: [],
    exile: [],
    library: [],
    knownPhysicalIds: cards.map((card) => card.physicalId),
    phase: "main",
    life: 40,
    mana: { W: 0, U: 1, B: 0, R: 0, G: 1, C: 0 },
    turn: 2,
    landsPlayedThisTurn: 0,
    drawRule: "multiplayer",
    permanents: {},
    commanderCasts: { [body.oracleId]: 0 },
  };
  if (body.zone !== "command") state.hand.push(body.oracleId);
  return {
    basic: input,
    body,
    state,
    componentSources: [{ oracleId: body.oracleId, faceIndex: 0 }],
  };
}

describe("bound deployment of an otherwise inactive component", () => {
  it("binds companion lifecycle declarations into the new component executor identity", () => {
    expect(source).toHaveProperty("createBoundComponentExecutorV2");
    const selected = componentCase(),
      fact = structuredClone(
        permanentComponentFixture.cardFacts.find((fact) => fact.name === "Spellseeker")!,
      ) as Basic["cardFacts"][number],
      profile = structuredClone(
        permanentComponentFixture.intrinsicCapabilities.cards.find(
          (card) => card.oracleId === fact.oracleId,
        )!,
      ) as Basic["intrinsicCapabilities"]["cards"][number];
    fact.quantity = 1;
    selected.basic.cardFacts.push(fact);
    selected.basic.intrinsicCapabilities.cards.push(profile);
    selected.state.cards.push({ physicalId: "prior-tutor", oracleId: fact.oracleId });
    selected.state.battlefield.push("prior-tutor");
    selected.state.permanents["prior-tutor"] = {
      faceIndex: 0,
      enteredTurn: 1,
      controllerSinceTurn: 1,
      tapped: false,
    };
    const ref = { oracleId: fact.oracleId, definitionId: profile.abilities[0].definitionId },
      plain = source.createBoundComponentExecutorV2(selected.basic, {
        reader,
        reference,
        componentSources: selected.componentSources,
      }),
      bound = source.createBoundComponentExecutorV2(selected.basic, {
        reader,
        reference,
        componentSources: selected.componentSources,
        permanentTutorSources: [ref],
      }),
      action = { physicalId: selected.body.oracleId, faceIndex: 0 };
    expect(bound.bindingHash).not.toBe(plain.bindingHash);
    expect(plain.execute(selected.state, action).unsupported).toBe(true);
    const result = bound.execute(selected.state, action);
    expect(result.schemaVersion).toBe("BoundComponentDeployment@2");
    expect(result.unsupported).toBe(false);
    expect(result.transitions).toHaveLength(1);
  });
  it.each([
    "Thrasios, Triton Hero",
    "Spellskite",
    "Scroll Rack",
    "Ioreth of the Healing House",
    "Rograkh, Son of Rohgahh",
  ])("compiles %s without pretending its unactivated abilities have resolved", (name) => {
    expect(access).toHaveProperty("compileBoundComponentProgram");
    const selected = componentCase(name),
      compiled = access.compileBoundComponentProgram(selected.basic, selected.componentSources[0]);
    expect(compiled.supported).toBe(true);
    if (!compiled.supported) throw Error(compiled.reason);
    expect(compiled.program.evidenceIds.length).toBeGreaterThan(0);
    expect(compiled.program.scope).toContain("deployment");
  });
  it.each([
    "Eternal Witness",
    "Sefris of the Hidden Ways",
    "Phantasmal Image",
    "Lightning Greaves",
  ])("requires additional lifecycle semantics for %s", (name) => {
    expect(access).toHaveProperty("compileBoundComponentProgram");
    const selected = componentCase(name);
    expect(
      access.compileBoundComponentProgram(selected.basic, selected.componentSources[0]).supported,
    ).toBe(false);
  });
  it.each(["additional permanent type", "world rule"])(
    "keeps %s outside the simple component state-action model",
    (kind) => {
      // Fact-shape counterfactual: no new product intrinsic semantics are generated.
      const selected = componentCase(),
        face = selected.basic.cardFacts.find((fact) => fact.oracleId === selected.body.oracleId)!
          .faces[0];
      if (kind === "world rule") face.supertypes.push("World");
      else face.cardTypes.push("Planeswalker");
      expect(
        access.compileBoundComponentProgram(selected.basic, selected.componentSources[0]).supported,
      ).toBe(false);
    },
  );
  it("casts the actual commander with payment and fresh control history", () => {
    expect(source).toHaveProperty("createBoundComponentExecutor");
    const selected = componentCase(),
      before = hash(selected),
      executor = source.createBoundComponentExecutor(selected.basic, {
        reader,
        reference,
        componentSources: selected.componentSources,
      }),
      result = executor.execute(selected.state, {
        physicalId: selected.body.oracleId,
        faceIndex: 0,
      });
    expect(result.unsupported).toBe(false);
    expect(result.transitions).toHaveLength(1);
    const next = result.transitions[0];
    expect(next.command).toEqual([]);
    expect(next.battlefield).toEqual([selected.body.oracleId]);
    expect(next.commanderCasts![selected.body.oracleId]).toBe(1);
    expect(next.permanents[selected.body.oracleId]).toEqual({
      faceIndex: 0,
      enteredTurn: 2,
      controllerSinceTurn: 2,
      tapped: false,
    });
    expect(next.mana).toEqual({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
    expect(hash(selected)).toBe(before);
  });
  it("pays prior commander tax, rejects unknown history, and preserves the hand-cast history", () => {
    expect(source).toHaveProperty("createBoundComponentExecutor");
    const selected = componentCase(),
      executor = source.createBoundComponentExecutor(selected.basic, {
        reader,
        reference,
        componentSources: selected.componentSources,
      }),
      action = { physicalId: selected.body.oracleId, faceIndex: 0 };
    delete selected.state.commanderCasts;
    expect(executor.execute(selected.state, action).unsupported).toBe(true);
    selected.state.commanderCasts = { [selected.body.oracleId]: 2 };
    expect(executor.execute(selected.state, action).transitions).toEqual([]);
    selected.state.mana.C = 4;
    expect(
      executor.execute(selected.state, action).transitions[0].commanderCasts![
        selected.body.oracleId
      ],
    ).toBe(3);
    selected.state.command = [];
    selected.state.hand.push(selected.body.oracleId);
    selected.state.mana.C = 0;
    expect(
      executor.execute(selected.state, action).transitions[0].commanderCasts![
        selected.body.oracleId
      ],
    ).toBe(2);
  });
  it("treats a printed zero casting cost as known and still pays commander tax", () => {
    expect(source).toHaveProperty("createBoundComponentExecutor");
    const selected = componentCase("Rograkh, Son of Rohgahh"),
      executor = source.createBoundComponentExecutor(selected.basic, {
        reader,
        reference,
        componentSources: selected.componentSources,
      });
    selected.state.mana = zero();
    expect(
      executor.execute(selected.state, { physicalId: selected.body.oracleId, faceIndex: 0 })
        .transitions,
    ).toHaveLength(1);
    selected.state.commanderCasts![selected.body.oracleId] = 1;
    expect(
      executor.execute(selected.state, { physicalId: selected.body.oracleId, faceIndex: 0 })
        .transitions,
    ).toHaveLength(0);
  });
  it("registers the complete inactive lifecycle for later ordinary mana steps only when explicitly selected", () => {
    expect(source).toHaveProperty("createBoundComponentExecutor");
    const selected = componentCase(),
      deployed = source
        .createBoundComponentExecutor(selected.basic, {
          reader,
          reference,
          componentSources: selected.componentSources,
        })
        .execute(selected.state, { physicalId: selected.body.oracleId, faceIndex: 0 })
        .transitions[0];
    deployed.library.push(deployed.hand.shift()!);
    const action = { kind: "begin-next-turn" as const, discardPhysicalIds: [] };
    expect(
      windows
        .createBoundManaExecutor({
          basic: selected.basic,
          reader,
          reference,
          sourcePolicy: "BoundManaSourcePolicy@3",
        })
        .execute(deployed, action).unsupported,
    ).toBe(true);
    const result = windows
      .createBoundManaExecutor({
        basic: selected.basic,
        reader,
        reference,
        sourcePolicy: "BoundManaSourcePolicy@3",
        componentSources: selected.componentSources,
      })
      .execute(deployed, action);
    expect(result.unsupported).toBe(false);
    expect(result.transitions[0].turn).toBe(3);
    expect(result.transitions[0].permanents[selected.body.oracleId].controllerSinceTurn).toBe(2);
  });
});
const fact = (name: string) => basic.cardFacts.find((card) => card.name === name)!;
const id = (name: string) => "instance:" + fact(name).oracleId;
const zero = () => ({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
function executor(input = basic) {
  return windows.createBoundManaExecutor({ basic: input, reference, reader });
}
function initial(): windows.ManaWindowState {
  return {
    cards: basic.cardFacts.map((card) => ({ physicalId: id(card.name), oracleId: card.oracleId })),
    hand: [] as string[],
    library: [] as string[],
    battlefield: [] as string[],
    graveyard: [] as string[],
    exile: basic.cardFacts.map((card) => id(card.name)),
    command: [] as string[],
    knownPhysicalIds: [] as string[],
    mana: zero(),
    life: 40,
    phase: "main" as const,
    turn: 1,
    landsPlayedThisTurn: 0,
    permanents: {} as Record<
      string,
      { faceIndex: number; enteredTurn: number; controllerSinceTurn: number; tapped: boolean }
    >,
    drawRule: "multiplayer" as const,
  };
}
function put(
  state: ReturnType<typeof initial>,
  name: string,
  zone: "hand" | "battlefield" | "library",
) {
  state.exile = state.exile.filter((value) => value !== id(name));
  state[zone].push(id(name));
  if (zone === "battlefield")
    state.permanents[id(name)] = {
      faceIndex: 0,
      enteredTurn: 1,
      controllerSinceTurn: 1,
      tapped: false,
    };
  return state;
}
function manaMode(name: string, index = 0) {
  const result = executor().compile({ oracleId: fact(name).oracleId, faceIndex: 0 });
  if (!result.supported) throw new Error(result.reason);
  return result.program.modes[index].modeId;
}
function activate(state: ReturnType<typeof initial>, name: string, modeIndex = 0) {
  return executor().execute(state, {
    kind: "activate",
    physicalId: id(name),
    modeId: manaMode(name, modeIndex),
  });
}

describe("source-bound mana, deployment and turn resources", () => {
  it("binds a compiled source to its exact face, abilities, evidence and pinned rules", () => {
    expect(windows).toHaveProperty("createBoundManaExecutor");
    const result = executor().compile({ oracleId: fact("Sol Ring").oracleId, faceIndex: 0 });
    expect(result.supported).toBe(true);
    if (!result.supported) throw new Error(result.reason);
    expect(result.program.deploymentCost).toBe(fact("Sol Ring").faces[0].manaCost);
    expect(result.program.rules.sourceSha256).toBe(reference.sourceSha256);
    expect(result.program.modes[0].definitionId).toBeTruthy();
    expect(result.program.modes[0].evidenceIds.length).toBeGreaterThan(0);
    expect(result.program.modes[0].production).toEqual([{ ...zero(), C: 2 }]);
    const invalid = structuredClone(basic);
    invalid.intrinsicCapabilities.cards[0].profileHash = "0".repeat(64);
    expect(() =>
      executor(invalid).compile({ oracleId: invalid.cardFacts[0].oracleId, faceIndex: 0 }),
    ).toThrow(/binding/i);
  });
  it("pays deployment before activation and does not conjure Sol Ring's casting mana", () => {
    const state = put(initial(), "Sol Ring", "hand");
    expect(
      executor().execute(state, { kind: "deploy", physicalId: id("Sol Ring"), faceIndex: 0 })
        .transitions,
    ).toHaveLength(0);
    state.mana.U = 1;
    const deployed = executor().execute(state, {
      kind: "deploy",
      physicalId: id("Sol Ring"),
      faceIndex: 0,
    }).transitions[0];
    expect(deployed.mana).toEqual(zero());
    const active = activate(deployed, "Sol Ring").transitions[0];
    expect(active.mana).toEqual({ ...zero(), C: 2 });
    expect(activate(active, "Sol Ring").transitions).toHaveLength(0);
    expect(state.hand).toContain(id("Sol Ring"));
  });
  it("charges Signet's activation from another available resource before producing both colors", () => {
    const state = put(initial(), "Simic Signet", "battlefield");
    expect(activate(state, "Simic Signet").transitions).toHaveLength(0);
    state.mana.R = 1;
    expect(activate(state, "Simic Signet").transitions[0].mana).toEqual({ ...zero(), G: 1, U: 1 });
  });
  it("checks creature control time rather than mana value or land type", () => {
    const state = put(initial(), "Birds of Paradise", "battlefield");
    expect(activate(state, "Birds of Paradise").transitions).toHaveLength(0);
    state.turn = 2;
    const result = activate(state, "Birds of Paradise");
    expect(result.transitions).toHaveLength(5);
    expect(
      result.transitions.every((next) => Object.values(next.mana).reduce((a, b) => a + b, 0) === 1),
    ).toBe(true);
    expect(result.transitions.every((next) => next.mana.C === 0)).toBe(true);
  });
  it("applies the same readiness rule to another independently bound creature source", () => {
    const state = put(initial(), "Elvish Mystic", "battlefield");
    expect(activate(state, "Elvish Mystic").transitions).toHaveLength(0);
    state.turn++;
    expect(activate(state, "Elvish Mystic").transitions.map((next) => next.mana)).toEqual([
      { ...zero(), G: 1 },
    ]);
  });
  it("has one land play per turn and derives separate intrinsic dual-land abilities", () => {
    const state = put(put(initial(), "Irrigated Farmland", "hand"), "Island", "hand");
    const deployed = executor().execute(state, {
      kind: "deploy",
      physicalId: id("Irrigated Farmland"),
      faceIndex: 0,
    }).transitions[0];
    expect(deployed.permanents[id("Irrigated Farmland")].tapped).toBe(true);
    expect(deployed.landsPlayedThisTurn).toBe(1);
    expect(
      executor().execute(deployed, { kind: "deploy", physicalId: id("Island"), faceIndex: 0 })
        .transitions,
    ).toHaveLength(0);
    expect(activate(deployed, "Irrigated Farmland").transitions).toHaveLength(0);
    const result = executor().compile({
      oracleId: fact("Irrigated Farmland").oracleId,
      faceIndex: 0,
    });
    if (!result.supported) throw new Error(result.reason);
    expect(result.program.modes).toHaveLength(2);
    expect(result.program.modes.every((mode) => mode.ruleNumbers.includes("305.6"))).toBe(true);
    expect(result.program.excludedAlternatives.length).toBe(1);
    deployed.turn = 2;
    deployed.permanents[id("Irrigated Farmland")].tapped = false;
    const white = activate(deployed, "Irrigated Farmland", 0).transitions[0];
    expect(white.mana).toEqual({ ...zero(), W: 1 });
    expect(activate(white, "Irrigated Farmland", 1).transitions).toHaveLength(0);
  });
  it("consumes a Petal physical source rather than treating it as recurring production", () => {
    const state = put(initial(), "Lotus Petal", "hand");
    const deployed = executor().execute(state, {
      kind: "deploy",
      physicalId: id("Lotus Petal"),
      faceIndex: 0,
    }).transitions[0];
    const result = activate(deployed, "Lotus Petal");
    expect(result.transitions).toHaveLength(5);
    expect(
      result.transitions.every(
        (next) => next.graveyard.includes(id("Lotus Petal")) && !next.permanents[id("Lotus Petal")],
      ),
    ).toBe(true);
    expect(activate(result.transitions[0], "Lotus Petal").transitions).toHaveLength(0);
  });
  it("pays a ritual before resolving its gross production and consumes the card", () => {
    const state = put(initial(), "Dark Ritual", "hand");
    expect(
      executor().execute(state, {
        kind: "cast-ritual",
        physicalId: id("Dark Ritual"),
        faceIndex: 0,
      }).transitions,
    ).toHaveLength(0);
    state.mana.B = 1;
    const next = executor().execute(state, {
      kind: "cast-ritual",
      physicalId: id("Dark Ritual"),
      faceIndex: 0,
    }).transitions[0];
    expect(next.mana).toEqual({ ...zero(), B: 3 });
    expect(next.graveyard).toContain(id("Dark Ritual"));
    expect(
      executor().execute(next, { kind: "cast-ritual", physicalId: id("Dark Ritual"), faceIndex: 0 })
        .transitions,
    ).toHaveLength(0);
  });
  it("uses the actual command role for Signet color choices, including known zero", () => {
    const state = put(initial(), "Arcane Signet", "battlefield");
    expect(activate(state, "Arcane Signet").transitions[0].mana).toEqual(zero());
    const changed = structuredClone(basic);
    const commander = changed.cardFacts.find((card) => card.name === "Birds of Paradise")!;
    commander.zone = "command";
    const engine = executor(changed);
    const compiled = engine.compile({ oracleId: fact("Arcane Signet").oracleId, faceIndex: 0 });
    if (!compiled.supported) throw new Error(compiled.reason);
    const result = engine.execute(state, {
      kind: "activate",
      physicalId: id("Arcane Signet"),
      modeId: compiled.program.modes[0].modeId,
    });
    expect(result.transitions.map((next) => next.mana)).toEqual([{ ...zero(), G: 1 }]);
  });
  it("rejects unsupported entry costs and untap/upkeep obligations instead of ignoring them", () => {
    for (const name of ["Mox Diamond", "Mana Vault"]) {
      const result = executor().compile({ oracleId: fact(name).oracleId, faceIndex: 0 });
      expect(result.supported).toBe(false);
      expect(
        executor().execute(put(initial(), name, "hand"), {
          kind: "deploy",
          physicalId: id(name),
          faceIndex: 0,
        }).unsupported,
      ).toBe(true);
    }
  });
  it("empties floating mana, untaps, resets land usage and draws on ordinary multiplayer turn one", () => {
    const state = put(put(initial(), "Island", "library"), "Forest", "library");
    state.turn = 0;
    state.mana.B = 3;
    const first = executor().execute(state, { kind: "begin-next-turn", discardPhysicalIds: [] })
      .transitions[0];
    expect(first.turn).toBe(1);
    expect(first.hand).toEqual([id("Island")]);
    expect(first.mana).toEqual(zero());
    const played = executor().execute(first, {
      kind: "deploy",
      physicalId: id("Island"),
      faceIndex: 0,
    }).transitions[0];
    const tapped = activate(played, "Island").transitions[0];
    const second = executor().execute(tapped, { kind: "begin-next-turn", discardPhysicalIds: [] })
      .transitions[0];
    expect(second.turn).toBe(2);
    expect(second.hand).toContain(id("Forest"));
    expect(second.landsPlayedThisTurn).toBe(0);
    expect(second.mana).toEqual(zero());
    expect(second.permanents[id("Island")].tapped).toBe(false);
  });
  it("makes duel starting-player first-draw skipping explicit rather than applying it to Commander", () => {
    const state = {
      ...put(initial(), "Island", "library"),
      turn: 0,
      drawRule: "duel-starting-player" as const,
    };
    const first = executor().execute(state, { kind: "begin-next-turn", discardPhysicalIds: [] })
      .transitions[0];
    expect(first.hand).toEqual([]);
    expect(first.library).toHaveLength(1);
    expect(
      executor().execute(first, { kind: "begin-next-turn", discardPhysicalIds: [] }).transitions[0]
        .hand,
    ).toEqual([id("Island")]);
  });
  it("cannot skip cleanup, draw from an empty library, or act before turn one", () => {
    const state = initial();
    state.turn = 0;
    put(state, "Island", "hand");
    expect(
      executor().execute(state, { kind: "deploy", physicalId: id("Island"), faceIndex: 0 })
        .transitions,
    ).toHaveLength(0);
    expect(
      executor().execute(state, { kind: "begin-next-turn", discardPhysicalIds: [] }).transitions,
    ).toHaveLength(0);
    for (const card of basic.cardFacts.slice(0, 8))
      if (!state.hand.includes(id(card.name))) put(state, card.name, "hand");
    state.turn = 1;
    const nextCard = basic.cardFacts.find((card) => state.exile.includes(id(card.name)))!;
    put(state, nextCard.name, "library");
    expect(
      executor().execute(state, { kind: "begin-next-turn", discardPhysicalIds: [] }).unsupported,
    ).toBe(true);
    const result = executor().execute(state, {
      kind: "begin-next-turn",
      discardPhysicalIds: [state.hand[0]],
    });
    expect(result.transitions[0].graveyard).toContain(state.hand[0]);
    expect(result.transitions[0].hand).toHaveLength(8);
  });
  it("rejects forged modes, future control times, mismatched battlefield objects and altered rules", () => {
    const state = put(initial(), "Sol Ring", "battlefield");
    expect(() =>
      executor().execute(state, { kind: "activate", physicalId: id("Sol Ring"), modeId: "forged" }),
    ).toThrow(/mode/i);
    state.permanents[id("Sol Ring")].controllerSinceTurn = 2;
    expect(() => activate(state, "Sol Ring")).toThrow(/state/i);
    delete state.permanents[id("Sol Ring")];
    expect(() => activate(state, "Sol Ring")).toThrow(/state/i);
    expect(() =>
      windows.createBoundManaExecutor({
        basic,
        reference: { ...reference, sourceSha256: hash("tampered") },
        reader,
      }),
    ).toThrow();
  });
});

// Synthetic rule-equivalent source; no player list or generated score values.
function intrinsicDual() {
  const input = structuredClone(basic);
  const source = input.cardFacts.find((card) => card.name === "Island")!;
  const face = source.faces[0];
  face.subtypes = ["Island", "Swamp"];
  face.typeLine = "Land — Island Swamp";
  face.oracleText = "({T}: Add {U} or {B}.)";
  face.abilityLines = [
    {
      ...face.abilityLines[0],
      text: face.oracleText,
      evidence: { ...face.abilityLines[0].evidence, excerpt: face.oracleText },
    },
  ];
  const card = input.intrinsicCapabilities.cards.find((card) => card.oracleId === source.oracleId)!;
  const template = JSON.parse(
    JSON.stringify(card.profile.abilities.find((ability) => ability.kind === "activated")),
  );
  card.profile.abilities = ["U", "B"].map((color, index) => ({
    ...structuredClone(template),
    abilityKey: "dual" + index,
    ruleNumbers: ["305.6"],
    origin: { faceIndex: 0, lineIndexes: [0] },
    instructions: [
      {
        ...template.instructions[0],
        production: { kind: "fixed", mana: { ...zero(), [color]: 1 } },
      },
    ],
  }));
  function rebind() {
    card.profileHash = hash(card.profile);
    card.abilities = card.profile.abilities.map((ability, index) => {
      const pointer = "/abilities/" + index;
      return {
        key: ability.abilityKey,
        pointer,
        definitionId:
          "intrinsic:" +
          hash({
            semanticKey: card.semanticKey,
            profileHash: card.profileHash,
            key: ability.abilityKey,
            pointer,
          }),
      };
    });
  }
  rebind();
  return { input, source, card, face, rebind };
}
describe("explicit intrinsic-subtype source policy upgrade", () => {
  it("supports each rule-granted color from one shared tapped physical land without changing legacy compilation", () => {
    const { input, source } = intrinsicDual(),
      ref = { oracleId: source.oracleId, faceIndex: 0 };
    expect(executor(input).compile(ref).supported).toBe(false);
    const engine = windows.createBoundManaExecutor({
      basic: input,
      reference,
      reader,
      ...({ sourcePolicy: "BoundManaSourcePolicy@2" } as object),
    });
    const compiled = engine.compile(ref);
    expect(compiled.supported).toBe(true);
    if (!compiled.supported) throw Error(compiled.reason);
    expect(compiled.program.schemaVersion).toBe("BoundManaSourceProgram@2");
    expect(compiled.program.modes).toHaveLength(2);
    const state = put(initial(), "Island", "battlefield");
    for (const mode of compiled.program.modes) {
      const next = engine.execute(state, {
        kind: "activate",
        physicalId: id("Island"),
        modeId: mode.modeId,
      }).transitions;
      expect(next).toHaveLength(1);
      expect(Object.values(next[0].mana).reduce((a, b) => a + b, 0)).toBe(1);
      for (const other of compiled.program.modes)
        expect(
          engine.execute(next[0], {
            kind: "activate",
            physicalId: id("Island"),
            modeId: other.modeId,
          }).transitions,
        ).toHaveLength(0);
    }
  });
  it.each(["extra-effect", "mismatched-types", "forged-production", "extra-cost"])(
    "rejects %s instead of treating printed alternatives as unrestricted mana",
    (mutation) => {
      const value = intrinsicDual();
      if (mutation === "extra-effect") value.face.abilityLines[0].text += " You lose 1 life.";
      if (mutation === "mismatched-types") value.face.subtypes = ["Island"];
      const ability = value.card.profile.abilities[0];
      if (mutation === "forged-production" && "instructions" in ability)
        Object.assign(ability.instructions[0], {
          production: { kind: "fixed", mana: { ...zero(), R: 1 } },
        });
      if (mutation === "extra-cost" && "costs" in ability)
        ability.costs.push({ kind: "mana", generic: 1, pips: zero() });
      value.rebind();
      const engine = windows.createBoundManaExecutor({
        basic: value.input,
        reference,
        reader,
        ...({ sourcePolicy: "BoundManaSourcePolicy@2" } as object),
      });
      expect(engine.compile({ oracleId: value.source.oracleId, faceIndex: 0 }).supported).toBe(
        false,
      );
    },
  );
});

it("binds a single choose-one intrinsic instruction to the exact printed subtype colors", () => {
  const value = intrinsicDual(),
    ability = value.card.profile.abilities[0];
  if (!("instructions" in ability)) throw Error("Missing synthetic instruction");
  const instruction = ability.instructions[0];
  Object.assign(instruction, {
    production: {
      kind: "choose-one",
      options: [
        { ...zero(), U: 1 },
        { ...zero(), B: 1 },
      ],
    },
  });
  value.card.profile.abilities.splice(1);
  value.rebind();
  const engine = () =>
    windows.createBoundManaExecutor({
      basic: value.input,
      reference,
      reader,
      ...({ sourcePolicy: "BoundManaSourcePolicy@2" } as object),
    });
  const compiled = engine().compile({ oracleId: value.source.oracleId, faceIndex: 0 });
  expect(compiled.supported).toBe(true);
  if (!compiled.supported) throw Error(compiled.reason);
  expect(compiled.program.modes).toHaveLength(2);
  Object.assign(instruction, {
    production: {
      kind: "choose-one",
      options: [
        { ...zero(), U: 1 },
        { ...zero(), R: 1 },
      ],
    },
  });
  value.rebind();
  expect(engine().compile({ oracleId: value.source.oracleId, faceIndex: 0 }).supported).toBe(false);
});

it("offers an explicit permission casting channel instead of waiving activation costs", () => {
  expect(executor()).toHaveProperty("executeWithCastingPermission");
});

it("casts under an explicit free permission while keeping activated mana fees payable", () => {
  const engine = windows.createBoundManaExecutor({
    basic,
    reference,
    reader,
    sourcePolicy: "BoundManaSourcePolicy@3",
  });
  const state = put(initial(), "Simic Signet", "hand"),
    action = { kind: "deploy" as const, physicalId: id("Simic Signet"), faceIndex: 0 };
  expect(engine.execute(state, action).transitions).toEqual([]);
  const result = engine.executeWithCastingPermission(state, action, {
    withoutManaCost: true,
    spendAsAnyColor: false,
  });
  expect(result.schemaVersion).toBe("BoundManaResolution@2");
  expect(result.transitions).toHaveLength(1);
  const compiled = engine.compile({ oracleId: fact("Simic Signet").oracleId, faceIndex: 0 });
  if (!compiled.supported) throw Error(compiled.reason);
  expect(compiled.program.schemaVersion).toBe("BoundManaSourceProgram@3");
  const activation = {
    kind: "activate" as const,
    physicalId: id("Simic Signet"),
    modeId: compiled.program.modes[0].modeId,
  };
  expect(engine.execute(result.transitions[0], activation).transitions).toEqual([]);
  expect(() =>
    engine.executeWithCastingPermission(result.transitions[0], activation, {
      withoutManaCost: true,
      spendAsAnyColor: true,
    }),
  ).toThrow(/activation/i);
  expect(() =>
    executor().executeWithCastingPermission(state, action, {
      withoutManaCost: true,
      spendAsAnyColor: false,
    }),
  ).toThrow(/policy/i);
});

import permanentManaFixture from "../__fixtures__/permanent-search-fixture.json";
it("keeps an explicitly verified permanent tutor in the shared resource turn state", () => {
  const input = permanentManaFixture as unknown as Basic,
    map = input.cardFacts.find((card) => card.name === "Expedition Map")!,
    land = input.cardFacts.find((card) => card.name === "Island")!,
    ref = input.intrinsicCapabilities.cards.find((card) => card.oracleId === map.oracleId)!
      .abilities[0];
  const state: windows.ManaWindowState = {
    cards: input.cardFacts.map((card) => ({ physicalId: card.oracleId, oracleId: card.oracleId })),
    hand: [land.oracleId],
    library: input.cardFacts
      .filter((card) => ![map.oracleId, land.oracleId].includes(card.oracleId))
      .map((card) => card.oracleId),
    battlefield: [map.oracleId],
    graveyard: [],
    exile: [],
    command: [],
    knownPhysicalIds: [map.oracleId],
    phase: "main",
    life: 40,
    mana: zero(),
    turn: 1,
    landsPlayedThisTurn: 0,
    permanents: {
      [map.oracleId]: { faceIndex: 0, enteredTurn: 1, controllerSinceTurn: 1, tapped: true },
    },
    drawRule: "multiplayer",
  };
  const declared = windows.createBoundManaExecutor({
    basic: input,
    reference,
    reader,
    sourcePolicy: "BoundManaSourcePolicy@3",
    permanentTutorSources: [{ oracleId: map.oracleId, definitionId: ref.definitionId }],
  });
  const next = declared.prepareNextTurn(state, []);
  expect(next.unsupported).toBe(false);
  expect(next.transitions[0].battlefield).toContain(map.oracleId);
  expect(next.transitions[0].permanents[map.oracleId].tapped).toBe(false);
  const undeclared = windows.createBoundManaExecutor({
    basic: input,
    reference,
    reader,
    sourcePolicy: "BoundManaSourcePolicy@3",
  });
  expect(undeclared.prepareNextTurn(state, []).unsupported).toBe(true);
  expect(() =>
    windows.createBoundManaExecutor({
      basic: input,
      reference,
      reader,
      sourcePolicy: "BoundManaSourcePolicy@3",
      permanentTutorSources: [{ oracleId: map.oracleId, definitionId: "intrinsic:forged" }],
    }),
  ).toThrow(/binding|bound|source/i);
});
