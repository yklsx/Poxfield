import * as permissionPayments from "../kernel/plan-window-state";
import { describe, expect, it } from "vitest";
import fixture from "../__fixtures__/route-support-fixture.json";
import {
  compileWindowPaymentCheck,
  payWindowCosts,
  executeBoundSupportUse,
  projectConditionalSupportWindows,
  type PlanWindowState,
} from "../kernel/plan-window-state";

it("does not silently use an activation when an inapplicable alternative spell payment was selected", () => {
  const input = state();
  input.battlefield[fact("Spellskite").oracleId] = 1;
  input.mana.U = 1;
  const result = executeBoundSupportUse(
    basic,
    input,
    { ...ref("Spellskite", "change-target"), alternativeDefinitionId: "intrinsic:wrong" },
    {
      kind: "redirect",
      threatTargetZone: "battlefield",
      controllerRestriction: "any",
      threatTargetSelector: {
        anyOf: [{ allOf: [{ kind: "card-type", operator: "is", value: "Creature" }] }],
      },
    },
  );
  expect(result.transitions).toHaveLength(0);
  expect(result.unsupported).toBe(true);
});

const basic = fixture as unknown as Parameters<typeof executeBoundSupportUse>[0];
const fact = (name: string) => basic.cardFacts.find((card) => card.name === name)!;
function ref(name: string, operation: string) {
  const card = basic.intrinsicCapabilities.cards.find(
    (card) => card.oracleId === fact(name).oracleId,
  )!;
  const index = card.profile.abilities.findIndex(
    (ability) =>
      "instructions" in ability &&
      ability.instructions.some((i) => ("operation" in i ? i.operation : i.kind) === operation),
  );
  return {
    oracleId: card.oracleId,
    definitionId: card.abilities.find((a) => a.pointer === "/abilities/" + index)!.definitionId,
  };
}
function state(): PlanWindowState {
  return {
    hand: {},
    battlefield: {},
    graveyard: {},
    command: {},
    tapped: {},
    mana: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
    life: 40,
  };
}

describe("joint payment and bounded support windows", () => {
  it("checks exact payment feasibility before enumerating the remaining colored pools", () => {
    const fees = [
      ["{0}"],
      ["{2}"],
      ["{U}"],
      ["{U/B}"],
      ["{2/U}"],
      ["{U/P}"],
      ["{U/P}", "{B}", "{1}"],
    ];
    for (const costs of fees) {
      const check = compileWindowPaymentCheck(costs);
      for (let blue = 0; blue <= 2; blue++)
        for (let black = 0; black <= 2; black++)
          for (let generic = 0; generic <= 2; generic++) {
            for (const life of [1, 2, 3, 4]) {
              const input = state();
              Object.assign(input.mana, { U: blue, B: black, C: generic });
              input.life = life;
              const original = structuredClone(input);
              expect(check(input)).toBe(payWindowCosts(input, costs).length > 0);
              expect(input).toEqual(original);
            }
          }
    }
  });
  it("does not reinterpret unsupported or invalid payment inputs as an unpayable known cost", () => {
    for (const cost of ["{X}", "{S}"])
      expect(() => compileWindowPaymentCheck([cost])).toThrow(/unsupported|variable/i);
    const check = compileWindowPaymentCheck(["{0}"]);
    expect(() => check({ ...state(), life: 0 })).toThrow(/resources/i);
    const input = state();
    input.mana.U = -1;
    expect(() => check(input)).toThrow(/resources/i);
  });
  it("preserves alternative generic payments and applies Phyrexian life costs", () => {
    const pool = state();
    pool.mana.U = 1;
    pool.mana.G = 1;
    expect(payWindowCosts(pool, ["{1}"])).toHaveLength(2);
    expect(payWindowCosts(pool, ["{U}", "{G}"])).toHaveLength(1);
    expect(payWindowCosts(pool, ["{U}", "{G}", "{1}"])).toHaveLength(0);
    const phyrexian = state();
    phyrexian.life = 3;
    expect(payWindowCosts(phyrexian, ["{U/P}"])[0].life).toBe(1);
    phyrexian.life = 2;
    expect(payWindowCosts(phyrexian, ["{U/P}"])).toHaveLength(0);
  });
  it("uses shared colored resources and only legal stack targets for counter protection", () => {
    const input = state();
    input.hand[fact("Dispel").oracleId] = 1;
    input.mana.U = 1;
    const good = executeBoundSupportUse(basic, input, ref("Dispel", "counter"), {
      kind: "counter",
      threat: fact("Counterspell"),
    });
    expect(good.transitions).toHaveLength(1);
    expect(good.transitions[0].state.hand[fact("Dispel").oracleId] ?? 0).toBe(0);
    expect(good.transitions[0].state.graveyard[fact("Dispel").oracleId]).toBe(1);
    const wrongColor = structuredClone(input);
    wrongColor.mana.U = 0;
    wrongColor.mana.G = 1;
    expect(
      executeBoundSupportUse(basic, wrongColor, ref("Dispel", "counter"), {
        kind: "counter",
        threat: fact("Counterspell"),
      }).transitions,
    ).toHaveLength(0);
    expect(
      executeBoundSupportUse(basic, input, ref("Dispel", "counter"), {
        kind: "counter",
        threat: {
          ...fact("Counterspell"),
          faces: fact("Counterspell").faces.map((face) => ({ ...face, cardTypes: ["Sorcery"] })),
        },
      }).transitions,
    ).toHaveLength(0);
  });
  it("requires a legal target after redirection and a battlefield source", () => {
    const input = state();
    input.battlefield[fact("Spellskite").oracleId] = 1;
    input.mana.U = 1;
    const creature = {
      anyOf: [{ allOf: [{ kind: "card-type", operator: "is", value: "Creature" }] }],
    };
    const nonartifact = {
      anyOf: [
        {
          allOf: [
            ...creature.anyOf[0].allOf,
            { kind: "card-type", operator: "is-not", value: "Artifact" },
          ],
        },
      ],
    };
    const redirected = executeBoundSupportUse(basic, input, ref("Spellskite", "change-target"), {
      kind: "redirect",
      threatTargetZone: "battlefield",
      controllerRestriction: "any",
      threatTargetSelector: creature,
    });
    expect(redirected.transitions).toHaveLength(2);
    expect(redirected.transitions.some((t) => t.state.mana.U === 0 && t.state.life === 40)).toBe(
      true,
    );
    expect(redirected.transitions.some((t) => t.state.mana.U === 1 && t.state.life === 38)).toBe(
      true,
    );
    expect(
      executeBoundSupportUse(basic, input, ref("Spellskite", "change-target"), {
        kind: "redirect",
        threatTargetZone: "stack",
        controllerRestriction: "any",
        threatTargetSelector: creature,
      }).transitions,
    ).toHaveLength(0);
    expect(
      executeBoundSupportUse(basic, input, ref("Spellskite", "change-target"), {
        kind: "redirect",
        threatTargetZone: "battlefield",
        controllerRestriction: "any",
        threatTargetSelector: nonartifact,
      }).transitions,
    ).toHaveLength(0);
    input.battlefield = {};
    input.hand[fact("Spellskite").oracleId] = 1;
    expect(
      executeBoundSupportUse(basic, input, ref("Spellskite", "change-target"), {
        kind: "redirect",
        threatTargetZone: "battlefield",
        controllerRestriction: "any",
        threatTargetSelector: creature,
      }).transitions,
    ).toHaveLength(0);
  });
  it("keeps recovery in the graveyard state and accounts for life loss", () => {
    const input = state();
    input.hand[fact("Reanimate").oracleId] = 1;
    input.graveyard[fact("Spellskite").oracleId] = 1;
    input.mana.B = 1;
    input.life = 3;
    const result = executeBoundSupportUse(basic, input, ref("Reanimate", "move-zone"), {
      kind: "recover",
      targetOracleId: fact("Spellskite").oracleId,
    });
    expect(result.transitions).toHaveLength(1);
    expect(result.transitions[0].state.battlefield[fact("Spellskite").oracleId]).toBe(1);
    expect(result.transitions[0].state.life).toBe(1);
    const absent = structuredClone(input);
    absent.graveyard = {};
    expect(
      executeBoundSupportUse(basic, absent, ref("Reanimate", "move-zone"), {
        kind: "recover",
        targetOracleId: fact("Spellskite").oracleId,
      }).transitions,
    ).toHaveLength(0);
    input.life = 2;
    expect(
      executeBoundSupportUse(basic, input, ref("Reanimate", "move-zone"), {
        kind: "recover",
        targetOracleId: fact("Spellskite").oracleId,
      }).transitions,
    ).toHaveLength(0);
  });
  it("pays for an ETB recovery source and can reserve the target's recast cost jointly", () => {
    const input = state();
    input.hand[fact("Eternal Witness").oracleId] = 1;
    input.graveyard[fact("Spellskite").oracleId] = 1;
    input.mana.G = 2;
    input.mana.C = 2;
    const use = ref("Eternal Witness", "move-zone");
    expect(
      executeBoundSupportUse(basic, input, use, {
        kind: "recover",
        targetOracleId: fact("Spellskite").oracleId,
      }).transitions,
    ).toHaveLength(1);
    expect(
      executeBoundSupportUse(basic, input, use, {
        kind: "recover",
        targetOracleId: fact("Spellskite").oracleId,
        recastToBattlefield: true,
      }).transitions,
    ).toHaveLength(0);
    input.mana.C = 3;
    expect(
      executeBoundSupportUse(basic, input, use, {
        kind: "recover",
        targetOracleId: fact("Spellskite").oracleId,
        recastToBattlefield: true,
      }).transitions,
    ).toHaveLength(1);
  });
});

it("rejects a nonpermanent recast destination and a forged source binding", () => {
  const input = state();
  input.hand[fact("Eternal Witness").oracleId] = 1;
  input.graveyard[fact("Counterspell").oracleId] = 1;
  input.mana.G = 2;
  input.mana.C = 10;
  input.mana.U = 2;
  expect(
    executeBoundSupportUse(basic, input, ref("Eternal Witness", "move-zone"), {
      kind: "recover",
      targetOracleId: fact("Counterspell").oracleId,
      recastToBattlefield: true,
    }).transitions,
  ).toHaveLength(0);
  expect(() =>
    executeBoundSupportUse(
      basic,
      input,
      {
        oracleId: fact("Eternal Witness").oracleId,
        definitionId: "intrinsic:forged",
      },
      { kind: "recover", targetOracleId: fact("Counterspell").oracleId },
    ),
  ).toThrow(/binding|bound/i);
  const duplicated = structuredClone(input);
  duplicated.battlefield[fact("Eternal Witness").oracleId] = 1;
  expect(() =>
    executeBoundSupportUse(basic, duplicated, ref("Eternal Witness", "move-zone"), {
      kind: "recover",
      targetOracleId: fact("Counterspell").oracleId,
    }),
  ).toThrow(/physical/i);
});

it("projects source-bound conditional windows for normal D-14 consumption", () => {
  const result = projectConditionalSupportWindows(basic, [fact("Spellskite").oracleId]);
  expect(result.scope).toBe("single-ability-under-declared-resources");
  expect(
    result.frames.some(
      (frame) =>
        frame.sourceOracleId === fact("Counterspell").oracleId &&
        frame.kind === "counter" &&
        frame.supported,
    ),
  ).toBe(true);
  expect(
    result.frames.some(
      (frame) =>
        frame.sourceOracleId === fact("Eternal Witness").oracleId &&
        frame.kind === "recover" &&
        frame.supported,
    ),
  ).toBe(true);
  expect(
    result.frames.filter((frame) => frame.supported).every((frame) => frame.evidenceIds.length > 0),
  ).toBe(true);
});

it("keeps permanent protection separate from stack protection and checks scope", () => {
  const input = state();
  input.hand[fact("Heroic Intervention").oracleId] = 1;
  input.battlefield[fact("Spellskite").oracleId] = 1;
  input.mana.G = 1;
  input.mana.C = 1;
  const use = ref("Heroic Intervention", "grant-keyword");
  const guarded = executeBoundSupportUse(basic, input, use, {
    kind: "protect",
    targetOracleId: fact("Spellskite").oracleId,
    threatRemoval: "destroy",
    threatIsTargeted: true,
  });
  expect(guarded.transitions).toHaveLength(1);
  expect(
    guarded.transitions[0].state.protections?.[fact("Spellskite").oracleId].map((p) => p.kind),
  ).toContain("hexproof");
  expect(
    executeBoundSupportUse(basic, input, use, {
      kind: "counter",
      threat: fact("Counterspell"),
    }).transitions,
  ).toHaveLength(0);
  const absent = structuredClone(input);
  absent.battlefield = {};
  expect(
    executeBoundSupportUse(basic, absent, use, {
      kind: "protect",
      targetOracleId: fact("Spellskite").oracleId,
      threatRemoval: "destroy",
      threatIsTargeted: true,
    }).transitions,
  ).toHaveLength(0);
});

it("honors a printed uncounterable threat and handles oversized unaffordable costs finitely", () => {
  const input = state();
  input.hand[fact("Counterspell").oracleId] = 1;
  input.mana.U = 2;
  const threat = {
    ...fact("Counterspell"),
    faces: fact("Counterspell").faces.map((face) => ({
      ...face,
      oracleText: "This spell can't be countered.",
    })),
  };
  expect(
    executeBoundSupportUse(basic, input, ref("Counterspell", "counter"), {
      kind: "counter",
      threat,
    }).transitions,
  ).toHaveLength(0);
  expect(payWindowCosts(input, ["{999999}"])).toHaveLength(0);
});

it("does not treat hexproof as protection against untargeted exile", () => {
  const input = state();
  input.hand[fact("Heroic Intervention").oracleId] = 1;
  input.battlefield[fact("Spellskite").oracleId] = 1;
  input.mana.G = 1;
  input.mana.C = 1;
  const use = ref("Heroic Intervention", "grant-keyword");
  expect(
    executeBoundSupportUse(basic, input, use, {
      kind: "protect",
      targetOracleId: fact("Spellskite").oracleId,
      threatRemoval: "exile",
      threatIsTargeted: false,
    }).transitions,
  ).toHaveLength(0);
  expect(
    executeBoundSupportUse(basic, input, use, {
      kind: "protect",
      targetOracleId: fact("Spellskite").oracleId,
      threatRemoval: "destroy",
      threatIsTargeted: false,
    }).transitions,
  ).toHaveLength(1);
});
it("rejects readiness and protection identities outside the battlefield", () => {
  const input = state();
  input.hand[fact("Counterspell").oracleId] = 1;
  input.mana.U = 2;
  const use = ref("Counterspell", "counter");
  const readiness = structuredClone(input);
  readiness.readyToTap = { [fact("Spellskite").oracleId]: 1 };
  expect(() =>
    executeBoundSupportUse(basic, readiness, use, { kind: "counter", threat: fact("Dispel") }),
  ).toThrow(/readiness/i);
  const protection = structuredClone(input);
  protection.protections = {
    [fact("Spellskite").oracleId]: [{ kind: "hexproof", duration: "until-end-of-turn" }],
  };
  expect(() =>
    executeBoundSupportUse(basic, protection, use, { kind: "counter", threat: fact("Dispel") }),
  ).toThrow(/protection/i);
});

it("does not resolve conditional counter restrictions without their state", () => {
  const input = state();
  input.hand[fact("Counterspell").oracleId] = 1;
  input.mana.U = 2;
  const threat = {
    ...fact("Dispel"),
    faces: fact("Dispel").faces.map((face) => ({
      ...face,
      oracleText: "If you control a creature, this spell can't be countered.",
    })),
  };
  const result = executeBoundSupportUse(basic, input, ref("Counterspell", "counter"), {
    kind: "counter",
    threat,
  });
  expect(result.unsupported).toBe(true);
  expect(result.transitions).toHaveLength(0);
});
it("cannot spend a tapped ready copy to activate an unready copy", () => {
  const input = state();
  input.hand[fact("Counterspell").oracleId] = 1;
  input.mana.U = 2;
  input.battlefield[fact("Spellskite").oracleId] = 1;
  input.tapped[fact("Spellskite").oracleId] = 1;
  input.readyToTap = { [fact("Spellskite").oracleId]: 1 };
  expect(() =>
    executeBoundSupportUse(basic, input, ref("Counterspell", "counter"), {
      kind: "counter",
      threat: fact("Dispel"),
    }),
  ).toThrow(/readiness/i);
});

it("offers explicit permission casting payments separate from ordinary mana payment", () => {
  expect(permissionPayments).toHaveProperty("payPermissionCastingCost");
});

it("waives only a printed cost and still pays declared additional costs", () => {
  const frame = state(),
    flags = { withoutManaCost: true, spendAsAnyColor: false };
  expect(
    permissionPayments.payPermissionCastingCost(frame, "{5}{U}", ["{1}"], flags).states,
  ).toEqual([]);
  frame.mana.C = 1;
  const paid = permissionPayments.payPermissionCastingCost(frame, "{5}{U}", ["{1}"], flags);
  expect(paid.states).toHaveLength(1);
  expect(paid.states[0].mana.C).toBe(0);
  expect(paid.printedManaCost).toBe("{5}{U}");
  expect(frame.mana.C).toBe(1);
  expect(() => permissionPayments.payPermissionCastingCost(frame, "{X}", [], flags)).toThrow(
    /unsupported/i,
  );
});
it("spends any color without creating mana or bypassing explicit colorless requirements", () => {
  const frame = state(),
    flags = { withoutManaCost: false, spendAsAnyColor: true };
  frame.mana.R = 1;
  frame.mana.G = 1;
  const paid = permissionPayments.payPermissionCastingCost(frame, "{U}{U}", [], flags);
  expect(paid.states).toHaveLength(1);
  expect(Object.values(paid.states[0].mana).reduce((a, b) => a + b, 0)).toBe(0);
  expect(permissionPayments.payPermissionCastingCost(frame, "{C}", [], flags).states).toEqual([]);
  frame.mana.C = 1;
  expect(permissionPayments.payPermissionCastingCost(frame, "{C}", [], flags).states).toHaveLength(
    1,
  );
});
it("preserves hybrid and Phyrexian choices while interpreting a spending permission", () => {
  const frame = state(),
    flags = { withoutManaCost: false, spendAsAnyColor: true };
  frame.mana.R = 1;
  const paid = permissionPayments.payPermissionCastingCost(frame, "{U/P}", [], flags);
  expect(paid.states.some((next) => next.mana.R === 0 && next.life === frame.life)).toBe(true);
  expect(paid.states.some((next) => next.mana.R === 1 && next.life === frame.life - 2)).toBe(true);
  const free = permissionPayments.payPermissionCastingCost(frame, "{U/P}", [], {
    withoutManaCost: true,
    spendAsAnyColor: true,
  });
  expect(free.states).toHaveLength(1);
  expect(free.states[0].life).toBe(frame.life);
  expect(free.states[0].mana.R).toBe(1);
});
