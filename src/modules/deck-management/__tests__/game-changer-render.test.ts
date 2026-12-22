import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import DeckCards from "@/modules/deck-management/components/DeckCards";
import type { ResolvedCard } from "@/modules/deck-management/deck-card-contracts";
import type { DeckView } from "@/modules/deck-management/deck-workbench";
import policy from "../../../../config/policies/commander-brackets-2026-02-09.json";
import verification from "../../../../config/policies/game-changers-2026-10-28-verification.json";

const entry = { name: "Fierce Guardianship", quantity: 1 };
const card = {
  name: entry.name,
  image_normal: "https://cards.scryfall.io/normal/front/gc.jpg",
  type_line: "Instant",
  color_identity: ["U"],
  colors: ["U"],
} as ResolvedCard;
const render = (view: DeckView, name = entry.name) =>
  renderToStaticMarkup(
    React.createElement(DeckCards, {
      zone: "mainboard",
      groups: [{ label: "Cards", quantity: 1, entries: [{ ...entry, name }] }],
      map: { [name.toLowerCase()]: { ...card, name } },
      view,
      showSet: false,
      showMana: false,
      onPreview: () => {},
      onQuantity: () => {},
      onMove: () => {},
      onTags: () => {},
    }),
  );
describe("official Game Changer deck markers", () => {
  it("binds displayed membership to the separately verified current official list", () => {
    expect(verification.policyVersion).toBe(policy.policyVersion);
    expect(verification.count).toBe(53);
    expect([...verification.names].sort()).toEqual([...policy.gameChangers].sort());
    expect(verification.sourceHtmlSha256).toMatch(/^[a-f0-9]{64}$/);
  });
  it.each(["text", "condensed", "grid", "stacks", "split", "spoiler"] as const)(
    "marks a Game Changer accessibly in %s",
    (view) => {
      const html = render(view);
      expect(html).toContain('aria-label="Game Changer"');
      expect(html).toContain('href="https://magic.wizards.com/en/formats/commander#gamechangers"');
      expect(html).toContain("2026-10-28");
      expect(html).toContain("GC");
    },
  );
  it("uses official membership, including a DFC front name, and never guesses from power", () => {
    expect(render("text", "Tergrid, God of Fright // Tergrid's Lantern")).toContain(
      'aria-label="Game Changer"',
    );
    expect(render("text", "Sol Ring")).not.toContain('aria-label="Game Changer"');
    expect(render("text", "Lutri, the Spellchaser")).not.toContain('aria-label="Game Changer"');
  });
});
