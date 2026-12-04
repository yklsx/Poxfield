import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CardFaceDetails } from "@/modules/deck-management/components/CardPreview";
import type { ResolvedCard } from "@/modules/deck-management/deck-card-contracts";
import { storedPrintingPng } from "@/modules/data-foundation/printing-selection";

const face = { mana_cost: "", type_line: "Land", oracle_text: "{T}: Add {U}.", colors: [], color_source: "source", power: null, toughness: null, loyalty: null, image_small: null, image_png: null, image_art_crop: null };
const card = { name: "Front // Back", layout: "modal_dfc", image_normal: "https://cards.scryfall.io/normal/front/test.jpg", faces: [{ ...face, name: "Front", type_line: "Creature — Wizard", power: "2", toughness: "4", image_normal: "https://cards.scryfall.io/normal/front/test.jpg" }, { ...face, name: "Back", image_normal: "https://cards.scryfall.io/normal/back/test.jpg" }], printing: { setCode: "tst", setName: "Test Set", collectorNumber: "42", lang: "en" } } as unknown as ResolvedCard;
describe("printing-bound card face preview", () => {
  it("never uses another edition's canonical PNG for the selected printing", () => {
    const printing = { id: "selected", faces: [{ image_png: null }] };
    const canonical = { default_printing_id: "canonical", image_png: "https://cards.scryfall.io/png/front/canonical.png" };
    expect(storedPrintingPng(printing, canonical)).toBeNull();
    expect(storedPrintingPng({ ...printing, id: "canonical" }, canonical)).toBe(canonical.image_png);
  });
  it("explains when PLIST uses the latest local version instead of an exact collector-number match", () => {
    const mapped = { ...card, printingResolution: { policyVersion: "source-printing@2", profileId: "set-code-alias", profileVersion: "plist@1", sourceSet: "PLIST", sourceCollectorNumber: "789", rule: "latest-english-oracle-in-set", candidateCount: 2 } } as ResolvedCard;
    const html = renderToStaticMarkup(React.createElement(CardFaceDetails, { card: mapped, name: card.name }));
    expect(html).toContain("Source PLIST #789");
    expect(html).toContain("Collector number not matched; latest released English printing in The List selected");
    expect(html).not.toContain("unique local version");
  });
  it("uses the selected face's PNG link, without leaking the front PNG when flipped", () => {
    const highResolution = { ...card, image_png: "https://cards.scryfall.io/png/front/test.png", faces: [{ ...card.faces![0], image_png: "https://cards.scryfall.io/png/front/test.png" }, { ...card.faces![1], image_png: "https://cards.scryfall.io/png/back/test.png" }] };
    const html = renderToStaticMarkup(React.createElement(CardFaceDetails, { card: highResolution, name: card.name, faceIndex: 1 }));
    expect(html).toContain('src="https://cards.scryfall.io/png/back/test.png"');
    expect(html).not.toContain('src="https://cards.scryfall.io/png/front/test.png"');
  });
  it("shows the back image, text and printing metadata without front-only stats", () => {
    const html = renderToStaticMarkup(React.createElement(CardFaceDetails, { card, name: card.name, faceIndex: 1 }));
    expect(html).toContain(card.faces![1].image_normal);
    expect(html).toContain("Test Set (TST)"); expect(html).toContain("#42");
    expect(html).not.toContain("Power / Toughness"); expect(html).not.toContain("Creature — Wizard");
  });
  it("shows printed creature stats on the front face", () => {
    expect(renderToStaticMarkup(React.createElement(CardFaceDetails, { card, name: card.name }))).toContain("Power / Toughness: 2 / 4");
  });
  it("does not show front art as a missing reverse-face image", () => {
    const missing = { ...card, faces: [card.faces![0], { ...card.faces![1], image_normal: null }] };
    const html = renderToStaticMarkup(React.createElement(CardFaceDetails, { card: missing, name: card.name, faceIndex: 1 }));
    expect(html).toContain("No card image available"); expect(html).not.toContain('src="https://cards.scryfall.io/normal/front');
  });
});
