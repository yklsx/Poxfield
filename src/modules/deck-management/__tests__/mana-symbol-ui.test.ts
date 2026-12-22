import { describe, expect, it } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ManaText } from "@/modules/data-foundation/components/ManaSymbols";
describe("mana symbol display", () => {
  it("uses the archived Scryfall symbol URLs and accessible names for hybrid costs", () => {
    const html = renderToStaticMarkup(
      React.createElement(ManaText, { text: "{2}{W/B}: Add {R}." }),
    );
    expect(html).toContain("https://svgs.scryfall.io/card-symbols/WB.svg");
    expect(html).toContain("https://svgs.scryfall.io/card-symbols/R.svg");
    expect(html).toContain("alt=");
    expect(html).toContain(": Add ");
  });
});
