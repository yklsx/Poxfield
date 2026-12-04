import { describe, expect, it } from "vitest";
import { analyzeManaBase, type ManaCard } from "@/lib/tier0/mana";

function card(overrides: Partial<ManaCard>): ManaCard {
  return {
    name: "Test Card",
    quantity: 1,
    cmc: 0,
    mana_cost: null,
    color_identity: ["G"],
    type_line: "Land",
    oracle_text: null,
    produced_mana: ["G"],
    ...overrides,
  };
}

describe("D-12 land-face classification", () => {
  it("does not count a transformed back face as a land available in the library", () => {
    const result = analyzeManaBase([], [card({
      name: "Growing Rites of Itlimoc // Itlimoc, Cradle of the Sun",
      layout: "transform",
      cmc: 3,
      mana_cost: "{2}{G}",
      type_line: "Legendary Enchantment // Legendary Land",
      oracle_text: "When Growing Rites enters, look at cards. // {T}: Add {G}.",
    })]);

    expect(result.landCount).toBe(0);
    expect(result.landSources.G).toBe(0);
    expect(result.pipDemand.G).toBe(1);
  });

  it("continues to count the land face of a modal double-faced card", () => {
    const result = analyzeManaBase([], [card({
      name: "Bala Ged Recovery // Bala Ged Sanctuary",
      layout: "modal_dfc",
      cmc: 3,
      mana_cost: "{2}{G}",
      type_line: "Sorcery // Land",
      oracle_text: "Return target card. // Bala Ged Sanctuary enters tapped.",
    })]);

    expect(result.landCount).toBe(1);
    expect(result.landSources.G).toBe(1);
  });
});
