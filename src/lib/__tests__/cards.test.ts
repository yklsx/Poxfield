import { describe, expect, it } from "vitest";
import { getCardsByNames, resolveCardNames, searchCards } from "@/lib/cards";

describe("getCardsByNames", () => {
  it("resolves a double-faced card when an imported list only includes its front face", () => {
    const cards = getCardsByNames([
      "Ojer Kaslem, Deepest Growth",
      "Sink into Stupor",
    ]);

    expect(cards.map((card) => card.name)).toEqual([
      "Ojer Kaslem, Deepest Growth // Temple of Cultivation",
      "Sink into Stupor // Soporific Springs",
    ]);
  });

  it("resolves flavor-print aliases through the card database", () => {
    const resolved = resolveCardNames([
      "Balin's Tomb",
      "Glittering Caves of Aglarond",
      "Garnet Til Alexandros 17th",
      "Volcano of Roku's Island",
    ]);

    expect(resolved.map((item) => item.card?.name)).toEqual([
      "Ancient Tomb",
      "Gemstone Caverns",
      "Loran of the Third Path",
      "Valakut, the Molten Pinnacle",
    ]);
  });

  it("finds a canonical card when search uses a print alias", () => {
    expect(searchCards("Balin's Tomb", 5)[0]?.name).toBe("Ancient Tomb");
  });
});
