import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DeckImportPreview } from "@/modules/deck-management/components/DeckImportPreview";
import { parseDeckInput } from "@/modules/deck-management/import/deck-input";
describe("input review before saving", () => {
  it("counts commanders in the main deck while preserving separate sideboard counts", () => {
    const markup = renderToStaticMarkup(
      React.createElement(DeckImportPreview, {
        input: parseDeckInput(
          "Commander\n1 Atraxa, Praetors' Voice\nDeck\n98 Forest\n1 Sol Ring\nSideboard\n2 Plains",
        ),
      }),
    );
    expect(markup).toContain("100 cards in deck");
    expect(markup).toContain("2 sideboard");
    expect(markup).toContain("Commander");
  });
  it("displays original row errors and does not call them a successful import", () => {
    const markup = renderToStaticMarkup(
      React.createElement(DeckImportPreview, {
        input: parseDeckInput("Deck\n1 Sol Ring\n0 Forest"),
      }),
    );
    expect(markup).toContain("Line 3");
    expect(markup).toContain("0 Forest");
    expect(markup).toContain('role="alert"');
  });
  it("keeps later errors available in an expandable list", () => {
    const text = ["Deck", ...Array.from({ length: 21 }, () => "0 Forest")].join("\n");
    const markup = renderToStaticMarkup(
      React.createElement(DeckImportPreview, { input: parseDeckInput(text) }),
    );
    expect(markup).toContain("<summary>Show 1 more error</summary>");
    expect(markup).toContain("Line 22:");
  });
});
