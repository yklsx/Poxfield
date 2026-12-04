import { describe, expect, it } from "vitest";
import { convertPrivateDeckBundle } from "@/lib/private-deck-corpus";

describe("private player deck bundle conversion", () => {
  it("normalizes a partner deck without importing its sideboard", () => {
    const source = [
      "Private deck bundle",
      "————————————",
      "1 Sol Ring (CMM) 396",
      "97 Island",
      "",
      "SIDEBOARD:",
      "1 Red Elemental Blast",
      "",
      "1 Kraum, Ludevic's Opus",
      "1 Tymna the Weaver",
    ].join("\n");

    const [deck] = convertPrivateDeckBundle(source, [
      {
        id: "partner-fixture",
        name: "Private partner fixture",
        commanderNames: ["Kraum, Ludevic's Opus", "Tymna the Weaver"],
        split: "holdout",
        tags: ["partner"],
      },
    ]);

    expect(deck.commanderNames).toEqual([
      "Kraum, Ludevic's Opus",
      "Tymna the Weaver",
    ]);
    expect(deck.commanderCount).toBe(2);
    expect(deck.totalCardCount).toBe(100);
    expect(deck.text).toContain("Commander\n1 Kraum, Ludevic's Opus\n1 Tymna the Weaver");
    expect(deck.sideboardCount).toBe(1);
    expect(deck.text).toContain("Sideboard\n1 Red Elemental Blast");
  });

  it("fails instead of guessing when a declared commander is absent", () => {
    const source = ["————————————", "1 Sol Ring", "99 Island"].join("\n");

    expect(() => convertPrivateDeckBundle(source, [
      {
        id: "missing-commander",
        name: "Missing commander",
        commanderNames: ["Kraum, Ludevic's Opus"],
        split: "development",
        tags: [],
      },
    ])).toThrowError(/Declared commander was not found/);
  });
});
