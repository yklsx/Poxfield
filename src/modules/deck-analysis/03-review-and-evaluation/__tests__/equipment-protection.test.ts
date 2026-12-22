import { describe, expect, it } from "vitest";
import * as source from "../access/source-bound-access";
import fixture from "../__fixtures__/equipment-protection-fixture.json";
import componentFixture from "../__fixtures__/component-deploy-fixture.json";
import protectionFixture from "../../01-basic-analysis/__fixtures__/protection-fixture.json";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  createPinnedRulesReference,
  createWorkspaceArtifactReader,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
import type { ManaWindowState } from "../access/mana-window";
import { assertPlayerSafeProjection } from "../handoff";

type Basic = Parameters<typeof source.compileSourceBoundAccess>[0];
const basic = fixture as unknown as Basic;
const fact = (name: string) => basic.cardFacts.find((f) => f.name === name)!;
const ref = (name: string) => {
  const p = basic.intrinsicCapabilities.cards.find((c) => c.oracleId === fact(name).oracleId)!;
  return {
    oracleId: p.oracleId,
    definitionId: p.abilities.find(
      (b) => p.profile.abilities[Number(b.pointer.split("/")[2])].kind === "static",
    )!.definitionId,
  };
};
const reader = createWorkspaceArtifactReader(process.cwd());
const rules = {
  reader,
  reference: createPinnedRulesReference({
    reader,
    manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
  }).reference,
};
function create(input = basic) {
  expect(source).toHaveProperty("createBoundEquipmentProtectionExecutor");
  return Reflect.get(source, "createBoundEquipmentProtectionExecutor")(
    input,
    [ref("Lightning Greaves"), ref("Swiftfoot Boots")],
    rules,
  );
}
function initial() {
  const cards = basic.cardFacts.map((f) => ({ physicalId: f.name, oracleId: f.oracleId }));
  return {
    cards,
    hand: ["Lightning Greaves", "Swiftfoot Boots"],
    library: [],
    battlefield: ["Llanowar Elves", "Birds of Paradise"],
    graveyard: [],
    exile: [],
    command: [],
    knownPhysicalIds: cards.map((c) => c.physicalId),
    phase: "main",
    mana: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 5 },
    life: 40,
    turn: 2,
    landsPlayedThisTurn: 0,
    drawRule: "multiplayer",
    permanents: {
      "Llanowar Elves": { faceIndex: 0, enteredTurn: 1, controllerSinceTurn: 1, tapped: false },
      "Birds of Paradise": { faceIndex: 0, enteredTurn: 1, controllerSinceTurn: 1, tapped: false },
    },
    protectionAttachments: {},
  } as ManaWindowState & { protectionAttachments: Record<string, string> };
}
function deploy(ex: ReturnType<typeof create>, state = initial()) {
  for (const name of ["Lightning Greaves", "Swiftfoot Boots"])
    state = ex.deploy(state, { physicalId: name }).transitions[0].state;
  return state;
}
describe("bound protection equipment lifecycle", () => {
  it("compiles complete printed protection and equip evidence for both linked-object declarations", () => {
    const ex = create();
    expect(ex.programs).toHaveLength(2);
    expect(
      ex.programs.find(
        (p: { source: { oracleId: string } }) =>
          p.source.oracleId === fact("Lightning Greaves").oracleId,
      ),
    ).toMatchObject({ equipCosts: ["{0}"], keywords: ["haste", "shroud"] });
    expect(
      ex.programs.find(
        (p: { source: { oracleId: string } }) =>
          p.source.oracleId === fact("Swiftfoot Boots").oracleId,
      ),
    ).toMatchObject({ equipCosts: ["{1}"], keywords: ["haste", "hexproof"] });
    expect(
      ex.programs.every((p: { sourceBindings: unknown[] }) => p.sourceBindings.length === 2),
    ).toBe(true);
  });
  it("pays deployment and equip from one pool without attaching on entry", () => {
    const ex = create(),
      state = initial(),
      before = hash(state),
      paid = deploy(ex, state);
    expect(paid.mana.C).toBe(1);
    expect(paid.protectionAttachments).toEqual({});
    const next = ex.equip(paid, {
      physicalId: "Swiftfoot Boots",
      targetPhysicalId: "Llanowar Elves",
    }).transitions[0].state;
    expect(next.mana.C).toBe(0);
    expect(next.protectionAttachments).toEqual({ "Swiftfoot Boots": "Llanowar Elves" });
    expect(
      ex.equip(next, { physicalId: "Swiftfoot Boots", targetPhysicalId: "Birds of Paradise" })
        .transitions,
    ).toEqual([]);
    expect(hash(state)).toBe(before);
  });
  it("keeps zero equip legal while shroud forbids targeting the currently equipped creature", () => {
    const ex = create(),
      state = deploy(ex),
      equipped = ex.equip(state, {
        physicalId: "Lightning Greaves",
        targetPhysicalId: "Llanowar Elves",
      }).transitions[0].state;
    expect(
      ex.equip(equipped, { physicalId: "Swiftfoot Boots", targetPhysicalId: "Llanowar Elves" })
        .transitions,
    ).toEqual([]);
    expect(
      ex.equip(equipped, { physicalId: "Lightning Greaves", targetPhysicalId: "Llanowar Elves" })
        .transitions,
    ).toEqual([]);
    const moved = ex.equip(equipped, {
      physicalId: "Lightning Greaves",
      targetPhysicalId: "Birds of Paradise",
    }).transitions[0].state;
    expect(moved.mana.C).toBe(state.mana.C);
    expect(moved.protectionAttachments).toEqual({ "Lightning Greaves": "Birds of Paradise" });
    expect(
      ex.equip(moved, { physicalId: "Swiftfoot Boots", targetPhysicalId: "Llanowar Elves" })
        .transitions,
    ).toHaveLength(1);
  });
  it("cannot transfer in response but retains established protection during the response", () => {
    const ex = create(),
      equipped = ex.equip(deploy(ex), {
        physicalId: "Lightning Greaves",
        targetPhysicalId: "Llanowar Elves",
      }).transitions[0].state;
    equipped.phase = "response";
    expect(
      ex.equip(equipped, { physicalId: "Lightning Greaves", targetPhysicalId: "Birds of Paradise" })
        .transitions,
    ).toEqual([]);
    expect(
      ex.inspectProtection(equipped, {
        targetPhysicalId: "Llanowar Elves",
        threatIsTargeted: true,
        threatController: "opponent",
      }).protected,
    ).toBe(true);
    expect(
      ex.inspectProtection(equipped, {
        targetPhysicalId: "Birds of Paradise",
        threatIsTargeted: true,
        threatController: "opponent",
      }).protected,
    ).toBe(false);
  });
  it("distinguishes hexproof, shroud, own targeting and untargeted removal", () => {
    const ex = create(),
      first = ex.equip(deploy(ex), {
        physicalId: "Swiftfoot Boots",
        targetPhysicalId: "Llanowar Elves",
      }).transitions[0].state;
    expect(
      ex.inspectProtection(first, {
        targetPhysicalId: "Llanowar Elves",
        threatIsTargeted: true,
        threatController: "you",
      }).protected,
    ).toBe(false);
    expect(
      ex.inspectProtection(first, {
        targetPhysicalId: "Llanowar Elves",
        threatIsTargeted: true,
        threatController: "opponent",
      }).protected,
    ).toBe(true);
    expect(
      ex.inspectProtection(first, {
        targetPhysicalId: "Llanowar Elves",
        threatIsTargeted: false,
        threatController: "opponent",
      }).protected,
    ).toBe(false);
    const second = ex.equip(first, {
      physicalId: "Lightning Greaves",
      targetPhysicalId: "Llanowar Elves",
    }).transitions[0].state;
    expect(
      ex.inspectProtection(second, {
        targetPhysicalId: "Llanowar Elves",
        threatIsTargeted: true,
        threatController: "you",
      }).protected,
    ).toBe(true);
  });
  it("settles attachments when either physical object leaves and rejects noncreature targets", () => {
    const ex = create(),
      state = ex.equip(deploy(ex), {
        physicalId: "Lightning Greaves",
        targetPhysicalId: "Llanowar Elves",
      }).transitions[0].state;
    expect(
      ex.equip(state, { physicalId: "Swiftfoot Boots", targetPhysicalId: "Lightning Greaves" })
        .transitions,
    ).toEqual([]);
    state.battlefield = state.battlefield.filter((id) => id !== "Llanowar Elves");
    state.graveyard.push("Llanowar Elves");
    delete state.permanents["Llanowar Elves"];
    expect(ex.settleAttachments(state).protectionAttachments).toEqual({});
    expect(
      ex.inspectProtection(state, {
        targetPhysicalId: "Birds of Paradise",
        threatIsTargeted: true,
        threatController: "opponent",
      }).protected,
    ).toBe(false);
  });
  it("rejects forged source bindings and printed cost evidence without matching by card name", () => {
    const changed = structuredClone(basic),
      p = changed.intrinsicCapabilities.cards.find(
        (p) => p.oracleId === ref("Lightning Greaves").oracleId,
      )!;
    p.abilities[1].definitionId = "forged-equip";
    expect(() => create(changed)).toThrow(/bind/i);
    const renamed = structuredClone(basic);
    renamed.cardFacts.forEach((f) => {
      f.name = "Mechanism alias";
    });
    expect(create(renamed).programs.map((p: { programHash: string }) => p.programHash)).toEqual(
      create().programs.map((p: { programHash: string }) => p.programHash),
    );
    const printed = structuredClone(basic);
    printed.cardFacts.find(
      (f) => f.oracleId === ref("Swiftfoot Boots").oracleId,
    )!.faces[0].abilityLines[1].text = "Equip {0}";
    expect(() => create(printed)).toThrow(/evidence|printed|line/i);
  });
  it("blocks nested and serialized equipment state and receipts from player outputs", () => {
    for (const key of [
      "protectionAttachments",
      "equipmentProtectionSources",
      "equipmentProtectionReceipt",
    ])
      for (const value of [
        { nested: { [key]: "private" } },
        { text: JSON.stringify({ [key]: "private" }) },
      ])
        expect(() => assertPlayerSafeProjection(value)).toThrow();
    for (const schema of [
      "BoundEquipmentProtectionProgram@1",
      "BoundEquipmentProtectionReceipt@1",
      "BoundEquipmentProtectionPolicy@1",
    ])
      expect(() => assertPlayerSafeProjection({ text: schema })).toThrow();
  });
  it("requires an already established target protection and pays startup from the remaining shared pool", () => {
    const ex = create(),
      request = {
        slots: [{ zone: "battlefield" as const, physicalIds: ["Llanowar Elves"] }],
        manaCosts: ["{1}"],
        threat: {
          targetPhysicalId: "Llanowar Elves",
          threatIsTargeted: true,
          threatController: "opponent" as const,
        },
      };
    expect(ex).toHaveProperty("checkStartupProtection");
    const state = deploy(ex),
      equipped = ex.equip(state, {
        physicalId: "Swiftfoot Boots",
        targetPhysicalId: "Llanowar Elves",
      }).transitions[0].state;
    expect(ex.checkStartupProtection(equipped, request).status).toBe("not-ready");
    expect(ex.checkStartupProtection(state, request).status).toBe("not-ready");
    const free = ex.equip(state, {
      physicalId: "Lightning Greaves",
      targetPhysicalId: "Llanowar Elves",
    }).transitions[0].state;
    const ready = ex.checkStartupProtection(free, request);
    expect(ready.status).toBe("ready");
    expect(ready.transitions[0].state.mana.C).toBe(0);
    expect(
      ex.checkStartupProtection(free, { ...request, slots: [...request.slots, ...request.slots] })
        .status,
    ).toBe("not-ready");
    expect(() =>
      ex.checkStartupProtection(free, {
        ...request,
        threat: { ...request.threat, targetPhysicalId: "Birds of Paradise" },
      }),
    ).toThrow(/component|slot/i);
  });
  it("refuses an unresolved outside battlefield effect instead of assuming that its target restrictions are absent", () => {
    const changed = structuredClone(basic),
      other = changed.cardFacts.find((f) => f.name === "Birds of Paradise")!;
    other.faces[0].cardTypes = ["Enchantment"];
    const profile = changed.intrinsicCapabilities.cards.find((c) => c.oracleId === other.oracleId)!;
    (profile.profile.unmodeledLines as unknown[]).push({
      reason: "synthetic unresolved global target restriction",
    });
    profile.profileHash = hash(profile.profile);
    profile.abilities.forEach((b) => {
      b.definitionId =
        "intrinsic:" +
        hash({
          semanticKey: profile.semanticKey,
          profileHash: profile.profileHash,
          key: b.key,
          pointer: b.pointer,
        });
    });
    const ex = create(changed);
    expect(() =>
      ex.inspectProtection(initial(), {
        targetPhysicalId: "Llanowar Elves",
        threatIsTargeted: true,
        threatController: "opponent",
      }),
    ).toThrow(/battlefield|continuous|unresolved/i);
  });
  it("protects a bound inactive commander body without executing its optional activation", () => {
    const changed = structuredClone(basic),
      f = componentFixture.cardFacts.find((f) => f.name === "Thrasios, Triton Hero")!;
    const p = componentFixture.intrinsicCapabilities.cards.find((p) => p.oracleId === f.oracleId)!;
    changed.cardFacts.push(structuredClone(f) as never);
    changed.intrinsicCapabilities.cards.push(structuredClone(p) as never);
    const ex = create(changed),
      state = initial();
    state.cards.push({ physicalId: "commander", oracleId: f.oracleId });
    state.knownPhysicalIds.push("commander");
    state.battlefield.push("commander");
    state.permanents.commander = {
      faceIndex: 0,
      enteredTurn: 1,
      controllerSinceTurn: 1,
      tapped: false,
    };
    const equipped = ex.equip(deploy(ex, state), {
      physicalId: "Lightning Greaves",
      targetPhysicalId: "commander",
    }).transitions[0].state;
    expect(
      ex.inspectProtection(equipped, {
        targetPhysicalId: "commander",
        threatIsTargeted: true,
        threatController: "opponent",
      }).protected,
    ).toBe(true);
    expect(equipped.hand).toEqual([]);
    expect(equipped.library).toEqual([]);
    expect(equipped.mana.C).toBe(1);
  });
  it("enforces shroud on the normal physical protection response before paying its cost", () => {
    const changed = structuredClone(basic),
      extra = protectionFixture.cases["Snakeskin Veil"].input as unknown as Basic;
    changed.cardFacts.push(...structuredClone(extra.cardFacts));
    changed.intrinsicCapabilities.cards.push(...structuredClone(extra.intrinsicCapabilities.cards));
    const ex = create(changed),
      start = initial(),
      card = extra.cardFacts[0],
      ability = extra.intrinsicCapabilities.cards[0].abilities[0];
    start.cards.push({ physicalId: "veil", oracleId: card.oracleId });
    start.hand.push("veil");
    start.knownPhysicalIds.push("veil");
    const equipped = ex.equip(deploy(ex, start), {
      physicalId: "Lightning Greaves",
      targetPhysicalId: "Llanowar Elves",
    }).transitions[0].state;
    equipped.mana = { W: 0, U: 0, B: 0, R: 0, G: 1, C: 0 };
    const event = {
        eventId: "protect",
        slots: [{ zone: "battlefield", physicalIds: ["Llanowar Elves"] }],
        manaCosts: ["{0}"],
      },
      declaration = {
        eventId: "protect",
        sourcePhysicalId: "veil",
        definitionId: ability.definitionId,
        scenario: {
          kind: "protect",
          targetPhysicalId: "Llanowar Elves",
          threatRemoval: "exile",
          threatIsTargeted: true,
        },
      };
    const response = source.createBoundComponentPhysicalSupportExecutor(changed, {
      ...rules,
      event,
      declaration,
      population: equipped.cards,
      equipmentProtectionPolicy: "BoundEquipmentProtectionPolicy@1",
      equipmentProtectionSources: [ref("Lightning Greaves"), ref("Swiftfoot Boots")],
    });
    const blocked = response.execute(equipped);
    expect(blocked.status).toBe("not-ready");
    expect(blocked.reasonCodes).toContain("controller-target-blocked-by-shroud");
    expect(blocked.resolutions).toEqual([]);
    const moved = ex.equip(equipped, {
      physicalId: "Lightning Greaves",
      targetPhysicalId: "Birds of Paradise",
    }).transitions[0].state;
    const ready = response.execute(moved);
    expect(ready.schemaVersion).toBe("BoundPhysicalSupportWindow@4");
    expect(ready.status).toBe("ready");
    expect(ready.transitions[0].state.graveyard).toContain("veil");
    expect(ready.transitions[0].state.mana.G).toBe(0);
    const state = ready.transitions[0].state as typeof moved & {
      physicalProtectionCounters: Record<string, number>;
      physicalProtectionHexproofUntilTurn: Record<string, number>;
    };
    expect(state.physicalProtectionCounters["Llanowar Elves"]).toBe(1);
    expect(state.physicalProtectionHexproofUntilTurn["Llanowar Elves"]).toBe(state.turn);
    const persisted = source.createBoundEquipmentProtectionExecutor(
      changed,
      [ref("Lightning Greaves"), ref("Swiftfoot Boots")],
      { ...rules, sourceRuntime: "SourceEquipmentProtectionRuntime@1" },
    );
    const threat = {
      targetPhysicalId: "Llanowar Elves",
      threatIsTargeted: true,
      threatController: "opponent" as const,
    };
    expect(persisted.inspectProtection(state, threat).protected).toBe(true);
    const expired = structuredClone(state);
    expired.turn++;
    expect(persisted.inspectProtection(expired, threat).protected).toBe(false);
    expect(expired.physicalProtectionCounters["Llanowar Elves"]).toBe(1);
    for (const key of ["physicalProtectionCounters", "physicalProtectionHexproofUntilTurn"])
      for (const value of [{ [key]: "internal" }, { text: JSON.stringify({ [key]: "internal" }) }])
        expect(() => assertPlayerSafeProjection(value)).toThrow();
    expect(() =>
      assertPlayerSafeProjection({ text: "BoundTargetedCounterProtectionProgram@1" }),
    ).toThrow();
  });
});
