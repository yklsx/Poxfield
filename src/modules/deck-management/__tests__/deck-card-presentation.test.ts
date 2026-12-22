import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import DeckCards, { CardEntryFace } from "@/modules/deck-management/components/DeckCards";
import CardPreview from "@/modules/deck-management/components/CardPreview";
import type { ResolvedCard } from "@/modules/deck-management/deck-card-contracts";

const face = {
  mana_cost: "",
  type_line: "Land",
  oracle_text: "Secret rules text",
  colors: [],
  color_source: "scryfall",
  power: null,
  toughness: null,
  loyalty: null,
  image_small: null,
  image_png: null,
  image_art_crop: null,
};
const card = {
  name: "Front // Back",
  layout: "modal_dfc",
  image_normal: "https://cards.scryfall.io/normal/front/test.jpg",
  faces: [
    { ...face, name: "Front", image_normal: "https://cards.scryfall.io/normal/front/test.jpg" },
    { ...face, name: "Back", image_normal: "https://cards.scryfall.io/normal/back/test.jpg" },
  ],
  printing: { setName: "Private edition", setCode: "tst", collectorNumber: "1" },
} as unknown as ResolvedCard;
describe("compact card presentation", () => {
  it.each(["text", "condensed", "grid", "stacks", "split", "spoiler"] as const)(
    "offers a separate accessible flip button in %s",
    (view) => {
      const html = renderToStaticMarkup(
        React.createElement(DeckCards, {
          zone: "mainboard",
          groups: [{ label: "Cards", quantity: 1, entries: [{ name: card.name, quantity: 1 }] }],
          map: { "front // back": card },
          view,
          showMana: false,
          showSet: false,
          onPreview() {},
          onQuantity() {},
          onMove() {},
          onTags() {},
        }),
      );
      expect(html).toContain('aria-label="Flip Front // Back"');
      expect(html).toContain('aria-pressed="false"');
    },
  );
  it("shows the large preview with accessible flip control and card details below", () => {
    const html = renderToStaticMarkup(React.createElement(CardPreview, { card, name: card.name }));
    expect(html).toContain('src="https://cards.scryfall.io/normal/front/test.jpg"');
    expect(html).toContain('aria-label="Flip Front // Back"');
    expect(html).toContain("wb-preview-details");
    expect(html).toContain("Secret rules text");
    expect(html).toContain("Private edition");
  });
  it.each([false, true])("shows the actual reverse face in a row when visual=%s", (visual) => {
    const html = renderToStaticMarkup(
      React.createElement(CardEntryFace, {
        entry: { name: card.name, quantity: 1 },
        card,
        faceIndex: 1,
        visual,
        showMana: true,
        showSet: false,
        onPreview() {},
        onFlip() {},
      }),
    );
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain(
      visual ? 'src="https://cards.scryfall.io/normal/back/test.jpg"' : ">Back</button>",
    );
    expect(html).not.toContain('src="https://cards.scryfall.io/normal/front/test.jpg"');
  });
  it("does not offer a reverse-face control for split/adventure cards sharing one image", () => {
    const shared = {
      ...card,
      layout: "adventure",
      faces: card.faces!.map((face) => ({ ...face, image_normal: null })),
    };
    const html = renderToStaticMarkup(
      React.createElement(CardPreview, { card: shared, name: shared.name }),
    );
    expect(html).not.toContain('aria-label="Flip');
    expect(html).toContain('src="https://cards.scryfall.io/normal/front/test.jpg"');
  });
});
