import { describe, expect, it } from "vitest";
import {
  checkDeckConstruction,
  bracketCardFloor,
  commanderEligible,
} from "@/modules/deck-management/deck-construction";
import type { Deck } from "@/lib/deck";
import type { ResolvedCard } from "@/modules/deck-management/deck-cards";
const card = (name: string, values: Partial<ResolvedCard> = {}): ResolvedCard =>
  ({
    name,
    oracle_id: name,
    legal_commander: true,
    type_line: "Artifact",
    color_identity: [],
    keywords: [],
    oracle_text: "",
    ...values,
  }) as ResolvedCard;
const deck = (mainboard: Deck["mainboard"]): Deck => ({
  id: "test",
  name: "Test",
  source: "text",
  createdAt: "",
  updatedAt: "",
  commanders: [{ name: "Commander", quantity: 1 }],
  mainboard,
  sideboard: [],
  maybeboard: [],
});
const commander = card("Commander", {
  type_line: "Legendary Creature — Human",
  color_identity: ["W"],
});
describe("management construction checks", () => {
  it("requires a printed power and toughness box for legendary Vehicle and Spacecraft commanders", () => {
    expect(
      commanderEligible(
        card("Ship", { type_line: "Legendary Artifact — Spacecraft", power: "5", toughness: "5" }),
      ),
    ).toBe(true);
    expect(
      commanderEligible(
        card("Ship", { type_line: "Legendary Artifact — Spacecraft", power: "5", toughness: null }),
      ),
    ).toBe(false);
  });
  it("checks deck size, color identity, singleton aliases and format legality independently", () => {
    const value = deck([
      { name: "Plains", quantity: 97 },
      { name: "Ring", quantity: 1 },
      { name: "Alias", quantity: 1 },
    ]);
    const map = {
      commander,
      plains: card("Plains", { type_line: "Basic Land — Plains", color_identity: ["W"] }),
      ring: card("Ring", { oracle_id: "same" }),
      alias: card("Alias", { oracle_id: "same", color_identity: ["B"], legal_commander: false }),
    };
    const result = checkDeckConstruction(value, map);
    expect(result.errors.join(" ")).toMatch(/singleton/i);
    expect(result.errors.join(" ")).toMatch(/color identity/i);
    expect(result.errors.join(" ")).toMatch(/not legal/i);
  });
  it("accepts basic lands and keeps missing facts in a pending state", () => {
    const value = deck([{ name: "Plains", quantity: 99 }]);
    expect(
      checkDeckConstruction(value, {
        commander,
        plains: card("Plains", { type_line: "Basic Land — Plains", color_identity: ["W"] }),
      }).status,
    ).toBe("legal");
    expect(checkDeckConstruction(value, { commander }).status).toBe("pending");
  });
  it("checks bounded copy exceptions and does not certify unsupported companion restrictions", () => {
    const value = deck([
      { name: "Nazgûl", quantity: 10 },
      { name: "Plains", quantity: 89 },
    ]);
    const map = {
      commander,
      plains: card("Plains", { type_line: "Basic Land — Plains" }),
      nazgul: card("Nazgûl", { oracle_text: "A deck can have up to nine cards named Nazgûl." }),
    };
    expect(checkDeckConstruction(value, map).errors.join(" ")).toMatch(/nine|9/);
    expect(
      checkDeckConstruction(
        {
          ...deck([{ name: "Plains", quantity: 99 }]),
          companions: [{ name: "Companion", quantity: 1 }],
        },
        { ...map, companion: card("Companion") },
      ).status,
    ).toBe("review");
  });
  it("supports compatible partners and rejects arbitrary pairs", () => {
    const value = {
      ...deck([{ name: "Plains", quantity: 98 }]),
      commanders: [
        { name: "Commander", quantity: 1 },
        { name: "Partner", quantity: 1 },
      ],
    };
    const map = {
      commander: { ...commander, keywords: ["Partner"] },
      partner: card("Partner", { type_line: "Legendary Creature — Human", keywords: ["Partner"] }),
      plains: card("Plains", { type_line: "Basic Land — Plains" }),
    };
    expect(checkDeckConstruction(value, map).status).toBe("legal");
    expect(
      checkDeckConstruction(value, {
        ...map,
        partner: { ...map.partner, keywords: [] },
      }).errors.join(" "),
    ).toMatch(/pair/i);
  });
});
describe("card-based official bracket floor", () => {
  it("counts known Game Changers without inferring combos or player intent", () => {
    expect(bracketCardFloor([{ card: card("Sol Ring"), quantity: 1 }]).minimum).toBe(1);
    expect(bracketCardFloor([{ card: card("Smothering Tithe"), quantity: 1 }]).minimum).toBe(3);
    expect(
      bracketCardFloor([{ card: card("Tergrid, God of Fright // Tergrid's Lantern"), quantity: 1 }])
        .minimum,
    ).toBe(3);
    expect(
      bracketCardFloor(
        ["Smothering Tithe", "Rhystic Study", "Demonic Tutor", "Ancient Tomb"].map((name) => ({
          card: card(name),
          quantity: 1,
        })),
      ).minimum,
    ).toBe(4);
  });
  it("keeps independently identifiable extra-turn and mass-land-denial rules separate", () => {
    expect(
      bracketCardFloor([
        {
          card: card("Time Warp", {
            oracle_text: "Target player takes an extra turn after this one.",
          }),
          quantity: 1,
        },
      ]).minimum,
    ).toBe(2);
    expect(
      bracketCardFloor([
        {
          card: card("Savor the Moment", {
            oracle_text: "Take an extra turn after this one. Skip the untap step of that turn.",
          }),
          quantity: 1,
        },
      ]).minimum,
    ).toBe(2);
    expect(
      bracketCardFloor([
        { card: card("Armageddon", { oracle_text: "Destroy all lands." }), quantity: 1 },
      ]).minimum,
    ).toBe(4);
  });
});
