import { describe, expect, it } from "vitest";
import fixture from "../__fixtures__/free-payment-fixture.json";
import recoveryFixture from "../__fixtures__/route-support-fixture.json";
import {
  conditionalSupportWindowsSchema,
  executeBoundSupportUse,
  projectConditionalSupportWindows,
  type PlanWindowState,
} from "../kernel/plan-window-state";
import { buildRoleEvidence } from "../../01-basic-analysis/roles/role-evidence";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";

const basic = fixture as unknown as Parameters<typeof buildRoleEvidence>[0];
const fact = (name: string) => basic.cardFacts.find((card) => card.name === name)!;
function ref(name: string, alternative = true) {
  const card = basic.intrinsicCapabilities.cards.find(
    (card) => card.oracleId === fact(name).oracleId,
  )!;
  const index = card.profile.abilities.findIndex((ability) => ability.kind === "spell");
  return {
    oracleId: card.oracleId,
    definitionId: card.abilities.find((binding) => binding.pointer === "/abilities/" + index)!
      .definitionId,
    ...(alternative
      ? {
          alternativeDefinitionId: card.abilities.find(
            (binding) => binding.pointer === "/abilities/0",
          )!.definitionId,
        }
      : {}),
  };
}
const empty = (): PlanWindowState => ({
  hand: {},
  battlefield: {},
  graveyard: {},
  command: {},
  tapped: {},
  mana: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
  life: 40,
});
const threat = () => ({ kind: "counter" as const, threat: fact("Force of Will") });

describe("explicitly selected free payments in a bound response window", () => {
  it("pays life and exiles a different physical blue card", () => {
    const state = empty();
    state.hand[fact("Force of Will").oracleId] = 1;
    state.hand[fact("Fierce Guardianship").oracleId] = 1;
    const result = executeBoundSupportUse(basic, state, ref("Force of Will"), threat());
    expect(result.transitions).toHaveLength(1);
    expect(result.transitions[0].state.life).toBe(39);
    expect(result.transitions[0].state.exile?.[fact("Fierce Guardianship").oracleId]).toBe(1);
    expect(result.transitions[0].state.graveyard[fact("Force of Will").oracleId]).toBe(1);
    expect(state.life).toBe(40);
    expect(state.hand[fact("Fierce Guardianship").oracleId]).toBe(1);
  });
  it("cannot spend the casting card as its own blue payment or reuse a card in another zone", () => {
    const state = empty();
    state.hand[fact("Force of Will").oracleId] = 1;
    expect(
      executeBoundSupportUse(basic, state, ref("Force of Will"), threat()).transitions,
    ).toHaveLength(0);
    state.graveyard[fact("Fierce Guardianship").oracleId] = 1;
    expect(
      executeBoundSupportUse(basic, state, ref("Force of Will"), threat()).transitions,
    ).toHaveLength(0);
    state.graveyard = {};
    state.hand[fact("Fierce Guardianship").oracleId] = 1;
    state.life = 1;
    expect(
      executeBoundSupportUse(basic, state, ref("Force of Will"), threat()).transitions,
    ).toHaveLength(0);
  });
  it("can spend another physical copy without spending the casting copy twice", () => {
    // Quantity-only counterfactual tests conservation independently of the separate Commander legality gate.
    const input = {
      ...basic,
      cardFacts: basic.cardFacts.map((card) =>
        card.oracleId === fact("Force of Will").oracleId ? { ...card, quantity: 2 } : card,
      ),
    };
    const state = empty();
    state.hand[fact("Force of Will").oracleId] = 2;
    const result = executeBoundSupportUse(input, state, ref("Force of Will"), threat());
    expect(result.transitions).toHaveLength(1);
    expect(result.transitions[0].state.hand[fact("Force of Will").oracleId]).toBe(0);
    expect(result.transitions[0].state.graveyard[fact("Force of Will").oracleId]).toBe(1);
    expect(result.transitions[0].state.exile?.[fact("Force of Will").oracleId]).toBe(1);
  });
  it("uses printed colors rather than color identity for a hand payment", () => {
    const spellskite = recoveryFixture.cardFacts.find(
      (card) => card.name === "Spellskite",
    )! as unknown as (typeof basic.cardFacts)[number];
    expect(spellskite.colorIdentity).toContain("U");
    expect(spellskite.faces[0].colors).not.toContain("U");
    const input = { ...basic, cardFacts: [...basic.cardFacts, spellskite] };
    const state = empty();
    state.hand[fact("Force of Will").oracleId] = 1;
    state.hand[spellskite.oracleId] = 1;
    expect(
      executeBoundSupportUse(input, state, ref("Force of Will"), threat()).transitions,
    ).toHaveLength(0);
  });
  it("requires a commander on the battlefield, then still enforces the noncreature target restriction", () => {
    const state = empty();
    state.hand[fact("Fierce Guardianship").oracleId] = 1;
    state.command[fact("Thrasios, Triton Hero").oracleId] = 1;
    expect(
      executeBoundSupportUse(basic, state, ref("Fierce Guardianship"), threat()).transitions,
    ).toHaveLength(0);
    state.command = {};
    state.battlefield[fact("Thrasios, Triton Hero").oracleId] = 1;
    expect(
      executeBoundSupportUse(basic, state, ref("Fierce Guardianship"), threat()).transitions,
    ).toHaveLength(1);
    expect(
      executeBoundSupportUse(basic, state, ref("Fierce Guardianship"), {
        kind: "counter",
        threat: fact("Thrasios, Triton Hero"),
      }).transitions,
    ).toHaveLength(0);
  });
  it("never chooses the free alternative implicitly and rejects a forged alternative binding", () => {
    const state = empty();
    state.hand[fact("Force of Will").oracleId] = 1;
    state.hand[fact("Fierce Guardianship").oracleId] = 1;
    expect(
      executeBoundSupportUse(basic, state, ref("Force of Will", false), threat()).transitions,
    ).toHaveLength(0);
    state.mana.U = 2;
    state.mana.C = 3;
    expect(
      executeBoundSupportUse(basic, state, ref("Force of Will", false), threat()).transitions,
    ).toHaveLength(1);
    expect(() =>
      executeBoundSupportUse(
        basic,
        state,
        { ...ref("Force of Will"), alternativeDefinitionId: "intrinsic:forged" },
        threat(),
      ),
    ).toThrow(/alternative.*bound|alternative.*binding/i);
  });
  it("binds a B-01 conditional mode to the exact alternative ability", () => {
    for (const mode of buildRoleEvidence(basic).conditionalContributions) {
      const card = basic.intrinsicCapabilities.cards.find(
        (card) => card.oracleId === mode.oracleId,
      )!;
      expect(
        card.abilities.some(
          (binding) =>
            binding.definitionId === mode.paymentDefinitionId &&
            binding.pointer === mode.paymentAbilityPointer,
        ),
      ).toBe(true);
    }
  });
  it("projects both missing-support and supplied-support alternatives through the normal D-14 producer", () => {
    const projected = projectConditionalSupportWindows(basic, []);
    const alternatives = projected.frames.filter((frame) => frame.paymentDefinitionId);
    expect(alternatives).toHaveLength(4);
    expect(
      alternatives
        .filter((frame) => frame.scenarioLabel === "alternative-missing-support")
        .every((frame) => !frame.supported && !frame.unsupported),
    ).toBe(true);
    expect(
      alternatives
        .filter((frame) => frame.scenarioLabel === "alternative-support-supplied")
        .every((frame) => frame.supported && !frame.unsupported),
    ).toBe(true);
    const force = alternatives.find(
      (frame) => frame.sourceOracleId === fact("Force of Will").oracleId && frame.supported,
    )!;
    expect(force.declaredZones?.hand[fact("Fierce Guardianship").oracleId]).toBe(1);
    expect(force.outcomes[0].zones?.exile[fact("Fierce Guardianship").oracleId]).toBe(1);
  });
  it("keeps physical distinctness consistent between the executor and the probe producer", () => {
    const input = structuredClone(basic);
    input.cardFacts = input.cardFacts
      .filter((card) => card.oracleId === fact("Force of Will").oracleId)
      .map((card) => ({ ...card, quantity: 2 }));
    input.intrinsicCapabilities.cards = input.intrinsicCapabilities.cards.filter(
      (card) => card.oracleId === fact("Force of Will").oracleId,
    );
    const card = input.intrinsicCapabilities.cards[0];
    const alternative = card.profile.abilities[0];
    if (!("queries" in alternative)) throw new Error("Missing alternative query");
    for (const query of alternative.queries)
      if (query.kind === "objects")
        for (const branch of query.objects.anyOf) {
          branch.allOf.push({ kind: "source-relation", value: "other-than-source" });
        }
    card.profileHash = hash(card.profile);
    card.semanticKey = hash({
      executionKind: "unit-test-counterfactual",
      profileHash: card.profileHash,
    });
    for (const binding of card.abilities)
      binding.definitionId =
        "intrinsic:" +
        hash({
          semanticKey: card.semanticKey,
          profileHash: card.profileHash,
          key: binding.key,
          pointer: binding.pointer,
        });
    const result = projectConditionalSupportWindows(input, []);
    expect(
      result.frames.some(
        (frame) => frame.scenarioLabel === "alternative-support-supplied" && frame.supported,
      ),
    ).toBe(true);
  });
  it("rejects partial alternative references and a computed v2 outcome without its declared zones", () => {
    const projected = projectConditionalSupportWindows(basic, []);
    const partial = structuredClone(projected);
    delete partial.frames.find((frame) => frame.paymentDefinitionId)!.paymentAbilityPointer;
    expect(conditionalSupportWindowsSchema.safeParse(partial).success).toBe(false);
    const missingState = structuredClone(projected);
    delete missingState.frames.find((frame) => frame.supported)!.declaredZones;
    expect(conditionalSupportWindowsSchema.safeParse(missingState).success).toBe(false);
  });
});
