import { describe, expect, it } from "vitest";
import type { ResolvedDeckSnapshot, SnapshotCard } from "@/lib/workflow/contracts";
import { extractCardFacts } from "@/lib/workflow/nodes/d10-card-facts";

function card(overrides: Partial<SnapshotCard>): SnapshotCard {
  return {
    oracleId: "fixture-card",
    name: "Fixture Card",
    quantity: 1,
    zone: "main",
    manaValue: 1,
    manaCost: "{U}",
    colors: ["U"],
    colorIdentity: ["U"],
    producedMana: [],
    typeLine: "Instant",
    oracleText: "Draw a card.",
    keywords: [],
    layout: "normal",
    power: null,
    toughness: null,
    loyalty: null,
    legalities: { commander: "legal" },
    faceData: [],
    ...overrides,
  };
}

function snapshot(cards: SnapshotCard[]): ResolvedDeckSnapshot {
  return {
    snapshotId: "snapshot:d10-upgrade",
    contentHash: "a".repeat(64),
    name: "D-10 upgrade fixtures",
    commanders: [],
    mainboard: cards,
    source: { kind: "manual" },
    cardDataVersion: "scryfall-2026-08-24",
    policyVersion: "commander-2026-08-24",
    dataVersions: {
      cardData: "scryfall-2026-08-24",
      commanderPolicy: "commander-2026-08-24",
    },
    createdAt: "2026-08-24T00:00:00.000Z",
  };
}

describe("D-10 typed literal facts upgrade", () => {
  it("recovers each split face's printed cost and Oracle text from legacy combined fields", () => {
    const facts = extractCardFacts(snapshot([card({
      oracleId: "split-fixture",
      name: "Fire // Ice",
      manaValue: 4,
      manaCost: "{1}{R} // {1}{U}",
      colors: ["R", "U"],
      colorIdentity: ["R", "U"],
      typeLine: "Instant // Instant",
      oracleText: "Fire deals 2 damage divided as you choose among one or two targets.\n//\nTap target permanent.\nDraw a card.",
      layout: "split",
      faceData: [],
    })]), "card-facts-v2");

    expect(facts[0].faces).toHaveLength(2);
    expect(facts[0].faces[0]).toMatchObject({
      name: "Fire",
      manaCost: "{1}{R}",
      oracleText: "Fire deals 2 damage divided as you choose among one or two targets.",
      manaSymbols: ["{1}", "{R}"],
    });
    expect(facts[0].faces[1]).toMatchObject({
      name: "Ice",
      manaCost: "{1}{U}",
      oracleText: "Tap target permanent.\nDraw a card.",
      manaSymbols: ["{1}", "{U}"],
    });
    expect(facts[0].faces[1].abilityLines[1].evidence).toMatchObject({
      sourceType: "oracle_text",
      locator: "face[1].oracleText#line:2",
      excerpt: "Draw a card.",
    });
  });

  it("classifies named alternative costs and keyword activated abilities literally", () => {
    const facts = extractCardFacts(snapshot([card({
      oracleId: "ability-fixture",
      name: "Ability Fixture",
      oracleText: "Overload {4}{U}{U}\nCycling {2}\nLandfall — Whenever a land enters, draw a card.\nKicker {1}\nDraw a card.",
      keywords: ["Overload", "Cycling", "Kicker"],
    })]), "card-facts-v2");

    expect(facts[0].faces[0].abilityLines.map(({ kind }) => kind)).toEqual([
      "alternative-cost",
      "activated",
      "triggered",
      "spell",
      "spell",
    ]);
  });
});
