import { describe, expect, it } from "vitest";
import { analyzeCardFaces } from "../cr-709-712-715-multiface";

describe("CR 709 / 712 / 715 multiface card analysis", () => {
  it("handles CR 709 Split / Room / Fuse / Aftermath cards accurately", () => {
    const room = analyzeCardFaces({
      name: "Funeral Room // Awakening Hall",
      layout: "split",
      manaCost: "{2}{B} // {6}{B}{B}",
      manaValue: 11,
      typeLine: "Enchantment — Room // Enchantment — Room",
      faceData: [
        { name: "Funeral Room", manaCost: "{2}{B}", typeLine: "Enchantment — Room", oracleText: "Drain." },
        { name: "Awakening Hall", manaCost: "{6}{B}{B}", typeLine: "Enchantment — Room", oracleText: "Reanimate." },
      ],
    });
    expect(room.isSplitLike).toBe(true);
    expect(room.hasFuse).toBe(false);
    expect(room.cheapestFromHandCastFace?.name).toBe("Funeral Room");
    expect(room.cheapestFromHandCastFace?.manaValue).toBe(3);

    const aftermath = analyzeCardFaces({
      name: "Commit // Memory",
      layout: "split",
      manaCost: "{3}{U} // {1}{U}",
      manaValue: 6,
      typeLine: "Instant // Sorcery",
      faceData: [
        { name: "Commit", manaCost: "{3}{U}", typeLine: "Instant", oracleText: "Tuck." },
        { name: "Memory", manaCost: "{1}{U}", typeLine: "Sorcery", oracleText: "Aftermath\nWheel." },
      ],
    });
    expect(aftermath.faces[1].isAftermathOnly).toBe(true);
    expect(aftermath.faces[1].fromHandCastable).toBe(false);
    expect(aftermath.cheapestFromHandCastFace?.name).toBe("Commit");
    expect(aftermath.cheapestFromHandCastFace?.manaValue).toBe(4);

    const fuse = analyzeCardFaces({
      name: "Wear // Tear",
      layout: "split",
      faceData: [
        { name: "Wear", manaCost: "{1}{R}", typeLine: "Instant", oracleText: "Destroy artifact.\nFuse" },
        { name: "Tear", manaCost: "{W}", typeLine: "Instant", oracleText: "Destroy enchantment.\nFuse" },
      ],
    });
    expect(fuse.hasFuse).toBe(true);
    expect(fuse.cheapestFromHandCastFace?.name).toBe("Tear");
  });

  it("handles CR 712 MDFC spell-lands, transform DFCs, and raw SQLite '//' fallback", () => {
    const mdfc = analyzeCardFaces({
      name: "Sink into Stupor // Soporific Springs",
      layout: "modal_dfc",
      manaValue: 3,
      typeLine: "Instant // Land",
      faceData: [
        { name: "Sink into Stupor", manaCost: "{1}{U}{U}", typeLine: "Instant", oracleText: "Bounce." },
        { name: "Soporific Springs", manaCost: "", typeLine: "Land", oracleText: "Pay 3 life or enters tapped." },
      ],
    });
    expect(mdfc.isModalDfc).toBe(true);
    expect(mdfc.frontIsLand).toBe(false);
    expect(mdfc.backIsLand).toBe(true);
    expect(mdfc.isMdfcBackLand).toBe(true);
    expect(mdfc.isModalSpellLand).toBe(true);
    expect(mdfc.landFace?.name).toBe("Soporific Springs");
    expect(mdfc.cheapestFromHandCastFace?.name).toBe("Sink into Stupor");

    const transform = analyzeCardFaces({
      name: "Delver of Secrets // Insectile Aberration",
      layout: "transform",
      faceData: [
        { name: "Delver of Secrets", manaCost: "{U}", typeLine: "Creature — Human Wizard", oracleText: "Transform." },
        { name: "Insectile Aberration", manaCost: null, typeLine: "Creature — Human Insect", oracleText: "Flying" },
      ],
    });
    expect(transform.isTransformDfc).toBe(true);
    expect(transform.faces[1].fromHandCastable).toBe(false);
    expect(transform.isMdfcBackLand).toBe(false);

    // Raw SQLite row without hydrated faceData
    const rawMdfc = analyzeCardFaces({
      name: "Malakir Rebirth // Malakir Mire",
      layout: "modal_dfc",
      type_line: "Instant // Land",
      oracle_text: "Choose target creature.\n//\nThis land enters tapped.\n{T}: Add {B}.",
    });
    expect(rawMdfc.isMdfcBackLand).toBe(true);
    expect(rawMdfc.landFace?.oracleText).toContain("enters tapped");
  });

  it("handles CR 715 Adventure cards", () => {
    const adventure = analyzeCardFaces({
      name: "Brazen Borrower // Petty Theft",
      layout: "adventure",
      manaValue: 3,
      faceData: [
        { name: "Brazen Borrower", manaCost: "{1}{U}{U}", typeLine: "Creature — Faerie Rogue", oracleText: "Flash\nFlying" },
        { name: "Petty Theft", manaCost: "{1}{U}", typeLine: "Instant — Adventure", oracleText: "Return target nonland permanent." },
      ],
    });
    expect(adventure.isAdventure).toBe(true);
    expect(adventure.castableFaces).toHaveLength(2);
    expect(adventure.cheapestFromHandCastFace?.name).toBe("Petty Theft");
    expect(adventure.cheapestFromHandCastFace?.manaValue).toBe(2);
  });
});
