import { projectDrawHandAccounting } from "../roles/draw/draw-hand-accounting";
import { describe, expect, it } from "vitest";
import fixture from "../__fixtures__/draw-hand-fixture.json";
import { buildRoleEvidence } from "../roles/role-evidence";

type Name = keyof typeof fixture.cases;
const input = (name: Name) =>
  fixture.cases[name] as unknown as Parameters<typeof buildRoleEvidence>[0];
const result = (name: Name) => buildRoleEvidence(input(name));
const draw = (name: Name) =>
  result(name).drawAccessModes.find((mode) => mode.operation === "draw")!;

describe("source-bound hand accounting for draw and filtering", () => {
  it("deducts required hand-to-library moves from draw without erasing filtering", () => {
    expect(draw("Brainstorm")).toMatchObject({
      cardsIntoHand: 3,
      resolutionCardsFromHand: 2,
      deploymentCardsFromHand: 1,
      firstResolutionHandNet: 0,
      perResolutionHandNet: 1,
      selectionDepth: 3,
      minimumOtherHandCards: 0,
      handAccountingStatus: "exact-as-printed",
    });
    expect(draw("Brainsurge")).toMatchObject({
      cardsIntoHand: 4,
      resolutionCardsFromHand: 2,
      firstResolutionHandNet: 1,
      perResolutionHandNet: 2,
      selectionDepth: 4,
    });
    const brainstorm = result("Brainstorm");
    expect(
      brainstorm.contributions.find((row) => row.channel === "hand-replenishment")
        ?.baseEffectiveness,
    ).toBe(0);
    expect(
      brainstorm.contributions.find((row) => row.channel === "filtering")?.baseEffectiveness,
    ).toBeGreaterThan(0);
    expect(
      result("Brainsurge").contributions.find((row) => row.channel === "hand-replenishment")
        ?.baseEffectiveness,
    ).toBeGreaterThan(0);
  });
  it("keeps net hand loss distinct from a filtering benefit", () => {
    for (const name of ["Faithless Looting", "Frantic Search"] as const) {
      expect(draw(name)).toMatchObject({
        cardsIntoHand: 2,
        resolutionCardsFromHand: 2,
        firstResolutionHandNet: -1,
        perResolutionHandNet: 0,
        selectionDepth: 2,
        minimumOtherHandCards: 0,
      });
      expect(
        result(name).contributions.find((row) => row.channel === "hand-replenishment")
          ?.baseEffectiveness,
      ).toBe(0);
      expect(
        result(name).contributions.find((row) => row.channel === "filtering")?.baseEffectiveness,
      ).toBeGreaterThan(0);
    }
  });
  it("binds a required sibling casting cost without counting created Treasures as hand cards", () => {
    const mode = draw("Big Score");
    expect(mode).toMatchObject({
      cardsIntoHand: 2,
      additionalCostCardsFromHand: 1,
      resolutionCardsFromHand: 0,
      firstResolutionHandNet: 0,
      minimumOtherHandCards: 1,
      handAccountingStatus: "exact-as-printed",
    });
    expect(mode.handExpenseRefs).toContainEqual(
      expect.objectContaining({
        kind: "additional-cost-discard",
        locator: "/abilities/0/instructions/0",
        cards: 1,
        timing: "cost",
      }),
    );
    expect(
      result("Big Score").contributions.find((row) => row.channel === "hand-replenishment")
        ?.baseEffectiveness,
    ).toBe(0);
  });
  it("records conditional ETB accounting while preserving optional payment and permanent body", () => {
    expect(draw("Bitter Reunion")).toMatchObject({
      cardsIntoHand: 2,
      resolutionCardsFromHand: 1,
      firstResolutionHandNet: 0,
      perResolutionHandNet: 1,
      minimumOtherHandCards: 1,
      leavesPermanent: true,
      selfEntryDraw: true,
      handAccountingStatus: "conditional-as-printed",
    });
  });
  it("does not pick a convenient branch or invent a constant for a wheel", () => {
    expect(draw("Demand Answers")).toMatchObject({
      additionalCostCardsFromHand: null,
      firstResolutionHandNet: null,
      handAccountingStatus: "requires-state",
    });
    expect(draw("Windfall")).toMatchObject({
      resolutionCardsFromHand: null,
      firstResolutionHandNet: null,
    });
    expect(
      result("Demand Answers").contributions.some((row) => row.channel === "hand-replenishment"),
    ).toBe(false);
  });
  it("is mechanism-based and keeps unrelated static permission out of spell hand expenses", () => {
    const original = input("Faithless Looting");
    const renamed = structuredClone(original);
    renamed.cardFacts[0].name = "Runtime renamed spell";
    expect(buildRoleEvidence(renamed).drawAccessModes).toEqual(
      buildRoleEvidence(original).drawAccessModes,
    );
    expect(draw("Ponder")).toMatchObject({
      resolutionCardsFromHand: 0,
      additionalCostCardsFromHand: 0,
      firstResolutionHandNet: 0,
      handAccountingStatus: "exact-as-printed",
    });
    for (const name of Object.keys(fixture.cases) as Name[]) {
      for (const expense of draw(name).handExpenseRefs) {
        expect(expense.definitionId).toBeTruthy();
        expect(expense.evidenceIds.length).toBeGreaterThan(0);
      }
    }
  });
});

it("rejects mismatched Oracle identity and missing draw instruction references", () => {
  const source = input("Brainstorm");
  const fact = source.cardFacts[0],
    card = source.intrinsicCapabilities.cards[0];
  expect(() => projectDrawHandAccounting(fact, { ...card, oracleId: "foreign" }, 0, 0)).toThrow(
    /identity/i,
  );
  expect(() => projectDrawHandAccounting(fact, card, 0, 99)).toThrow(/instruction/i);
});

it("keeps mandatory same-face spell clauses together when a profile splits their abilities", () => {
  // Runtime-only structural counterfactual, not a new semantic snapshot.
  const source = structuredClone(fixture.cases.Brainstorm);
  const card = source.intrinsicCapabilities.cards[0];
  const first = card.profile.abilities[0];
  if (!("instructions" in first)) throw new Error("Bad test source");
  const second = structuredClone(first);
  second.abilityKey = "runtime-split";
  second.instructions = [second.instructions[1]];
  first.instructions = [first.instructions[0]];
  card.profile.abilities.push(second);
  card.abilities.push({
    ...card.abilities[0],
    key: second.abilityKey,
    pointer: "/abilities/1",
    definitionId: "runtime-split-definition",
  });
  const mode = buildRoleEvidence(
    source as unknown as Parameters<typeof buildRoleEvidence>[0],
  ).drawAccessModes.find((mode) => mode.operation === "draw")!;
  expect(mode).toMatchObject({ resolutionCardsFromHand: 2, firstResolutionHandNet: 0 });
  expect(mode.handExpenseRefs).toContainEqual(
    expect.objectContaining({
      definitionId: "runtime-split-definition",
      locator: "/abilities/1/instructions/0",
    }),
  );
});

it("does not pool a different player's draw with the controller's draw", () => {
  expect(draw("Loran of the Third Path")).toMatchObject({
    perResolutionHandNet: 1,
    handAccountingStatus: "exact-as-printed",
  });
});
it("does not charge a land play to the mutually exclusive draw branch", () => {
  expect(draw("Hakbal of the Surging Soul")).toMatchObject({
    perResolutionHandNet: null,
    minimumOtherHandCards: null,
    handAccountingStatus: "requires-state",
  });
  expect(draw("Hakbal of the Surging Soul").handAccountingReasons).toContain(
    "conditional-hand-flow-branches-need-state",
  );
});
