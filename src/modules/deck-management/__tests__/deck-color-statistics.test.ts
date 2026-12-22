import { describe, expect, it } from "vitest";
import { computeColorStatistics } from "@/modules/deck-management/deck-color-statistics";
import type { ResolvedCard } from "@/modules/deck-management/deck-cards";

const card = (name: string, values: Partial<ResolvedCard>): ResolvedCard =>
  ({
    name,
    cmc: 2,
    type_line: "Creature",
    colors: [],
    color_identity: [],
    mana_cost: null,
    produced_mana: [],
    oracle_text: "",
    ...values,
  }) as ResolvedCard;
describe("deck color statistics", () => {
  it("separates actual card colors, fractional hybrid pip demand and land text from production", () => {
    const cards = [
      {
        card: card("Hybrid", {
          colors: ["W", "B"],
          color_identity: ["W", "B", "R"],
          mana_cost: "{2}{W/B}{W}",
          cmc: 4,
        }),
        quantity: 2,
      },
      { card: card("Rock", { type_line: "Artifact", oracle_text: "{T}: Add {R}." }), quantity: 1 },
      {
        card: card("Land", {
          type_line: "Land",
          produced_mana: ["W", "B"],
          oracle_text: "{T}: Add {W} or {B}.",
        }),
        quantity: 3,
      },
      {
        card: card("Fetch", {
          type_line: "Land",
          oracle_text: "{R}, {T}: Search your library for a land.",
        }),
        quantity: 1,
      },
    ];
    const stats = computeColorStatistics(cards);
    expect(stats.nonlandCount).toBe(3);
    expect(stats.landCount).toBe(4);
    expect(stats.colors.W.cardCount).toBe(2);
    expect(stats.colors.R.cardCount).toBe(0);
    expect(stats.colors.W.pips).toBe(3);
    expect(stats.colors.B.pips).toBe(1);
    expect(stats.colors.W.producingLands).toBe(3);
    expect(stats.colors.R.producingLands).toBe(0);
    expect(stats.colors.R.symbolLands).toBe(1);
    expect(stats.colors.W.curve.find((point) => point.manaValue === 4)?.count).toBe(2);
  });
  it("handles empty decks and treats MDFCs by the front face", () => {
    const empty = computeColorStatistics([]);
    expect(empty.colors.W.cardShare).toBe(0);
    const stats = computeColorStatistics([
      {
        card: card("Modal", {
          type_line: "Creature — Goblin // Land",
          colors: ["B"],
          mana_cost: "{2}{B}",
        }),
        quantity: 1,
      },
    ]);
    expect(stats.landCount).toBe(0);
    expect(stats.nonlandCount).toBe(1);
  });
});
