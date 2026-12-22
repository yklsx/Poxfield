import React from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import DeckCards from "@/modules/deck-management/components/DeckCards";
import DeckStatistics from "@/modules/deck-management/components/DeckStatistics";
import DeckStatus from "@/modules/deck-management/components/DeckStatus";
import type { ResolvedCard } from "@/modules/deck-management/deck-cards";
import type { Deck } from "@/lib/deck";
const card: ResolvedCard = {
  name: "Sol Ring",
  oracle_id: "sol",
  type_line: "Artifact",
  mana_cost: "{1}",
  cmc: 1,
  oracle_text: "Unique spoiler description",
  colors: [],
  color_identity: [],
  produced_mana: ["C"],
  keywords: [],
  power: null,
  toughness: null,
  loyalty: null,
  image_small: "https://cards.scryfall.io/small/a.jpg",
  image_normal: "https://cards.scryfall.io/normal/a.jpg",
  price_usd: null,
  edhrec_rank: null,
  legal_commander: true,
  printing: {
    id: "sol-print",
    setCode: "cmm",
    setName: "Commander Masters",
    collectorNumber: "410",
    rarity: "uncommon",
    artist: null,
    fetchedAt: "2026-10-27T00:00:00Z",
  },
};
const entry = { name: "Sol Ring", quantity: 1 },
  map = { "sol ring": card };
describe("management component rendering", () => {
  it("renders spoiler images without extra Oracle text and binds displayed set to the image record", () => {
    const html = renderToStaticMarkup(
      React.createElement(DeckCards, {
        zone: "mainboard",
        groups: [{ label: "Artifact", entries: [entry], quantity: 1 }],
        map,
        view: "spoiler",
        showSet: true,
        showMana: true,
        onPreview: () => {},
        onMove: () => {},
        onTags: () => {},
        onQuantity: () => {},
      }),
    );
    expect(html).toContain(card.image_normal);
    expect(html).not.toContain("Unique spoiler description");
    const text = renderToStaticMarkup(
      React.createElement(DeckCards, {
        zone: "mainboard",
        groups: [{ label: "Artifact", entries: [entry], quantity: 1 }],
        map,
        view: "text",
        showSet: true,
        showMana: true,
        onPreview: () => {},
        onMove: () => {},
        onTags: () => {},
        onQuantity: () => {},
      }),
    );
    expect(text).toContain("Commander Masters · #410");
    expect(text).toContain("CMM");
    expect(text).toContain("card-symbols/1.svg");
  });
  it("keeps source and probability details collapsed and exposes color statistics inline", () => {
    const html = renderToStaticMarkup(
      React.createElement(DeckStatistics, {
        commanders: [],
        mainboard: [entry],
        map,
        ready: true,
        onPreview: () => {},
      }),
    );
    expect(html).toContain("Color Distribution");
    expect(html).toContain("Land Color Analysis");
    expect(html).toContain("Mana Base Details");
    expect(html).not.toContain("Mana Runway");
    expect(html).not.toMatch(/[\p{Script=Han}]/u);
  });
  it("shows a lower bound without a full bracket assignment or player-intent controls", () => {
    const deck: Deck = {
      id: "test",
      name: "Test",
      source: "manual",
      createdAt: "",
      updatedAt: "",
      commanders: [],
      mainboard: [entry],
      sideboard: [],
      maybeboard: [],
    };
    const html = renderToStaticMarkup(React.createElement(DeckStatus, { deck, map, ready: true }));
    expect(html).toContain("Bracket ≥ 1");
    expect(html).toContain("not a full bracket assignment");
    expect(html).not.toContain("<select");
  });
});
