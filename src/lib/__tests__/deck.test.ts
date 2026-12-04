import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  cleanCardName,
  computeDeckStats,
  parseDeckText,
} from "@/lib/deck";

describe("cleanCardName", () => {
  it("strips set codes and foil markers", () => {
    expect(cleanCardName("Sol Ring (C18)")).toBe("Sol Ring");
    expect(cleanCardName("Kess, Dissident Mage *C*")).toBe("Kess, Dissident Mage");
    expect(cleanCardName("Sol Ring [2ED]")).toBe("Sol Ring");
    expect(cleanCardName("Rhystic Study #45")).toBe("Rhystic Study");
  });

  it("keeps real names with parentheses and numbers", () => {
    expect(cleanCardName("Aetherflux Reservoir")).toBe("Aetherflux Reservoir");
    expect(cleanCardName("Chapter of the Tale of the Bamboo Cutter")).toBe(
      "Chapter of the Tale of the Bamboo Cutter"
    );
    expect(cleanCardName("Overseer of Vault 76")).toBe("Overseer of Vault 76");
  });
});

describe("parseDeckText", () => {
  it("parses plain quantity formats", () => {
    const r = parseDeckText("1 Sol Ring\n2x Counterspell\n3 Island");
    expect(r.mainboard).toEqual([
      { name: "Sol Ring", quantity: 1 },
      { name: "Counterspell", quantity: 2 },
      { name: "Island", quantity: 3 },
    ]);
    expect(r.unparsed).toEqual([]);
  });

  it("parses reverse 'Name xN' format", () => {
    const r = parseDeckText("Sol Ring x2\nBrainstorm x1");
    expect(r.mainboard).toEqual([
      { name: "Sol Ring", quantity: 2 },
      { name: "Brainstorm", quantity: 1 },
    ]);
  });

  it("handles section headers and commander markers", () => {
    const text = [
      "Commander",
      "1 Kess, Dissident Mage *C*",
      "Deck",
      "1 Sol Ring",
      "38 Island",
      "Sideboard",
      "1 Red Elemental Blast",
    ].join("\n");
    const r = parseDeckText(text);
    expect(r.commanders).toEqual([{ name: "Kess, Dissident Mage", quantity: 1 }]);
    expect(r.mainboard).toHaveLength(2);
  });

  it("treats [Commander]/[Deck] bracket headers as sections", () => {
    const r = parseDeckText("[Commander]\n1 Edgar Markov\n[Deck]\n1 Sol Ring");
    expect(r.commanders).toEqual([{ name: "Edgar Markov", quantity: 1 }]);
    expect(r.mainboard).toEqual([{ name: "Sol Ring", quantity: 1 }]);
  });

  it("commander section persists until the next header (moxfield style)", () => {
    const r = parseDeckText("Commander\n1 Kess, Dissident Mage\nDeck\n1 Sol Ring");
    expect(r.commanders).toEqual([{ name: "Kess, Dissident Mage", quantity: 1 }]);
    expect(r.mainboard).toEqual([{ name: "Sol Ring", quantity: 1 }]);
  });

  it("skips SB: lines as sideboard", () => {
    const r = parseDeckText("1 Sol Ring\nSB: 1 Red Elemental Blast");
    expect(r.mainboard).toEqual([{ name: "Sol Ring", quantity: 1 }]);
    expect(r.sideboard).toEqual([{ name: "Red Elemental Blast", quantity: 1 }]);
  });

  it("preserves sideboard and maybeboard zones without using blank lines as section switches", () => {
    const r = parseDeckText([
      "Commander",
      "1 Kess, Dissident Mage",
      "Deck",
      "1 Sol Ring",
      "1 Island",
      "Sideboard:",
      "1 Pyroblast",
      "",
      "1 Red Elemental Blast",
      "Maybeboard:",
      "1 Brainstorm",
      "1 Ponder",
    ].join("\n"));

    expect(r.mainboard).toEqual([
      { name: "Sol Ring", quantity: 1 },
      { name: "Island", quantity: 1 },
    ]);
    expect(r.sideboard).toEqual([
      { name: "Pyroblast", quantity: 1 },
      { name: "Red Elemental Blast", quantity: 1 },
    ]);
    expect(r.maybeboard).toEqual([
      { name: "Brainstorm", quantity: 1 },
      { name: "Ponder", quantity: 1 },
    ]);
  });

  it("recognizes export section headers with card counts", () => {
    const r = parseDeckText([
      "Commander (2)",
      "1 Tymna the Weaver",
      "1 Kraum, Ludevic's Opus",
      "Deck (98)",
      "1 Sol Ring",
      "Sideboard (1)",
      "1 Pyroblast",
      "Maybeboard (1)",
      "1 Brainstorm",
    ].join("\n"));

    expect(r.unparsed).toEqual([]);
    expect(r.commanders).toHaveLength(2);
    expect(r.mainboard).toEqual([{ name: "Sol Ring", quantity: 1 }]);
    expect(r.sideboard).toEqual([{ name: "Pyroblast", quantity: 1 }]);
    expect(r.maybeboard).toEqual([{ name: "Brainstorm", quantity: 1 }]);
  });

  it("ignores comments and blank lines", () => {
    const r = parseDeckText("// my deck\n# comment\n\n1 Sol Ring");
    expect(r.mainboard).toEqual([{ name: "Sol Ring", quantity: 1 }]);
    expect(r.unparsed).toEqual([]);
  });

  it("collects unparsable lines instead of crashing", () => {
    const r = parseDeckText("totally not a card line");
    expect(r.unparsed).toEqual(["totally not a card line"]);
  });

  it("strips annotations from names", () => {
    const r = parseDeckText("1 Rhystic Study (PC2) *F*");
    expect(r.mainboard[0].name).toBe("Rhystic Study");
  });

  it("strips alphanumeric and long collector numbers", () => {
    const r = parseDeckText([
      "1 Arcane Signet (P30M) 1F",
      "1 Eternal Witness (PRM) 102273",
      "1 Underworld Breach (PTHB) 161p",
    ].join("\n"));
    expect(r.mainboard.map((entry) => entry.name)).toEqual([
      "Arcane Signet",
      "Eternal Witness",
      "Underworld Breach",
    ]);
  });

  it("preserves printed flavor names for database-backed alias resolution", () => {
    const r = parseDeckText([
      "1 Balin's Tomb (LTC) 357",
      "1 Glittering Caves of Aglarond (LTC) 364",
      "1 Volcano of Roku's Island",
      "1 Garnet Til Alexandros 17th (FCA) 24",
    ].join("\n"));
    expect(r.mainboard.map((entry) => entry.name)).toEqual([
      "Balin's Tomb",
      "Glittering Caves of Aglarond",
      "Volcano of Roku's Island",
      "Garnet Til Alexandros 17th",
    ]);
  });

  it("merges duplicate entries of the same card", () => {
    const r = parseDeckText("2 Sol Ring\n1 Sol Ring");
    expect(r.mainboard).toEqual([{ name: "Sol Ring", quantity: 3 }]);
  });

  it("supports chinese section headers", () => {
    const r = parseDeckText("指挥官\n1 Kess, Dissident Mage\n主牌\n1 Sol Ring");
    expect(r.commanders).toHaveLength(1);
    expect(r.mainboard).toHaveLength(1);
  });

  it("keeps double-faced card names intact", () => {
    const r = parseDeckText("1 Delver of Secrets // Insectile Aberration");
    expect(r.mainboard[0].name).toBe("Delver of Secrets // Insectile Aberration");
  });

  it("normalizes compact split-card separators to the Scryfall name", () => {
    const r = parseDeckText("1 Dazzling Theater/Prop Room\n1 Wear/Tear");
    expect(r.mainboard).toEqual([
      { name: "Dazzling Theater // Prop Room", quantity: 1 },
      { name: "Wear // Tear", quantity: 1 },
    ]);
  });

  it("keeps an unheaded trailing block in the active sideboard zone", () => {
    const fixture = fs.readFileSync(
      path.join(process.cwd(), "src", "lib", "__tests__", "fixtures", "plain-text-sample.txt"),
      "utf8"
    );

    const r = parseDeckText(fixture);

    expect(r.unparsed).toEqual([]);
    expect(r.mainboard.reduce((total, entry) => total + entry.quantity, 0)).toBe(99);
    expect(r.sideboard).toContainEqual({ name: "Nine-Fingers Keene", quantity: 1 });
    expect(r.mainboard.some((entry) => entry.name === "Dauthi Voidwalker")).toBe(false);
  });

  it("normalizes collector annotations and double-faced names in the real Moxfield fixture", () => {
    const fixture = fs.readFileSync(
      path.join(process.cwd(), "src", "lib", "__tests__", "fixtures", "moxfield-sample.txt"),
      "utf8"
    );

    const r = parseDeckText(fixture);

    expect(r.unparsed).toEqual([]);
    expect(r.mainboard.reduce((total, entry) => total + entry.quantity, 0)).toBe(100);
    expect(r.mainboard).toContainEqual({ name: "Vilis, Broker of Blood", quantity: 1 });
    expect(r.mainboard).toContainEqual({
      name: "Boggart Trawler // Boggart Bog",
      quantity: 1,
    });
    expect(r.mainboard.some((entry) => entry.name === "Dauthi Voidwalker")).toBe(false);
  });
});

describe("computeDeckStats", () => {
  const solRing = {
    name: "Sol Ring",
    quantity: 1,
    cmc: 1,
    colors: [],
    color_identity: [],
    type_line: "Artifact",
    mana_cost: "{1}",
  };
  const kess = {
    name: "Kess, Dissident Mage",
    quantity: 1,
    cmc: 4,
    colors: ["U", "B", "R"],
    color_identity: ["U", "B", "R"],
    type_line: "Legendary Creature — Human Wizard",
    mana_cost: "{1}{U}{B}{R}",
  };
  const island = {
    name: "Island",
    quantity: 30,
    cmc: 0,
    colors: ["U"],
    color_identity: ["U"],
    type_line: "Basic Land — Island",
    mana_cost: null,
  };
  const shivan = {
    name: "Shivan Reef",
    quantity: 4,
    cmc: 0,
    colors: [],
    color_identity: ["U", "R"],
    type_line: "Land",
    mana_cost: null,
  };

  it("computes totals, curve and colors", () => {
    const stats = computeDeckStats([kess], [solRing, island, shivan]);
    expect(stats.totalCards).toBe(36);
    expect(stats.uniqueCards).toBe(4);
    expect(stats.landCount).toBe(34);
    expect(stats.creatureCount).toBe(1);
    expect(stats.colorCounts).toEqual({ W: 0, U: 35, B: 1, R: 5, G: 0, C: 1 });
    // nonland curve: Sol Ring cmc1, Kess cmc4
    expect(stats.manaCurve.find((b) => b.cmc === 1)?.count).toBe(1);
    expect(stats.manaCurve.find((b) => b.cmc === 4)?.count).toBe(1);
    expect(stats.avgCmc).toBe(2.5);
  });

  it("handles empty deck", () => {
    const stats = computeDeckStats([], []);
    expect(stats.totalCards).toBe(0);
    expect(stats.avgCmc).toBeNull();
    expect(stats.manaCurve.every((b) => b.count === 0)).toBe(true);
  });

  it("bins cmc 7+ into the 6+ bucket", () => {
    const draco = {
      name: "Draco",
      quantity: 2,
      cmc: 16,
      colors: [],
      color_identity: ["C"],
      type_line: "Artifact Creature — Dragon",
      mana_cost: "{16}",
    };
    const stats = computeDeckStats([], [draco]);
    expect(stats.manaCurve.find((b) => b.cmc === 6)?.count).toBe(2);
    expect(stats.avgCmc).toBe(16);
  });
});
