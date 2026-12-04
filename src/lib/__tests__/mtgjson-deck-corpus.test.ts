import { describe, expect, it } from "vitest";
import {
  convertMtgjsonCommanderDeck,
  type MtgjsonDeckFile,
} from "@/lib/mtgjson-deck-corpus";

function officialDeck(overrides: Partial<MtgjsonDeckFile["data"]> = {}): MtgjsonDeckFile {
  return {
    meta: { date: "2026-08-17", version: "5.3.0+20260817" },
    data: {
      code: "TST",
      name: "Official Fixture",
      releaseDate: "2026-01-01",
      type: "Commander Deck",
      commander: [{ count: 1, name: "Kess, Dissident Mage" }],
      mainBoard: [
        { count: 98, name: "Island" },
        { count: 1, name: "Sol Ring" },
      ],
      sideBoard: [],
      ...overrides,
    },
  };
}

describe("MTGJSON Commander deck conversion", () => {
  it("creates a stable import text with separate commander and mainboard sections", () => {
    const converted = convertMtgjsonCommanderDeck(officialDeck(), "OfficialFixture_TST");

    expect(converted).toEqual({
      name: "Official Fixture",
      fileName: "official-fixture-tst.txt",
      text: [
        "Commander",
        "1 Kess, Dissident Mage",
        "",
        "Deck",
        "98 Island",
        "1 Sol Ring",
        "",
      ].join("\n"),
      commanderCount: 1,
      totalCardCount: 100,
      dataVersion: "5.3.0+20260817",
      sourceUrl: "https://mtgjson.com/api/v5/decks/OfficialFixture_TST.json",
    });
  });

  it("rejects non-Commander products instead of importing a plausible-looking deck", () => {
    expect(() => convertMtgjsonCommanderDeck(
      officialDeck({ type: "Theme Deck" }),
      "OfficialFixture_TST"
    )).toThrowError(/must be Commander Deck/);
  });

  it("rejects malformed products that are not exactly one hundred cards", () => {
    expect(() => convertMtgjsonCommanderDeck(
      officialDeck({ mainBoard: [{ count: 98, name: "Island" }] }),
      "OfficialFixture_TST"
    )).toThrowError(/must contain exactly 100 cards/);
  });
});
