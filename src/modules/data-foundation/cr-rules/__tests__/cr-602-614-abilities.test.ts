import { describe, expect, it } from "vitest";
import { detectActiveLandSubtypeThemes } from "../cr-205-types";
import {
  classifyLandEntryProfile,
  classifyLandTempoRole,
  hasCr6141cEntryModification,
  isAlwaysTappedLand,
  isSimpleSingleManaAbility,
  isUtilityAlwaysTappedLand,
} from "../cr-602-614-abilities";

describe("CR 602 / 605 / 614.1c / 614.1d land ability & tempo classification", () => {
  it("distinguishes CR 605.1a fixed single-mana abilities from scaling, multi-mana, and paid activations", () => {
    expect(isSimpleSingleManaAbility("{T}: Add {C}.")).toBe(true);
    expect(isSimpleSingleManaAbility("{T}: Add {U} or {B}.")).toBe(true);
    expect(isSimpleSingleManaAbility("{T}: Add {W}, {U}, or {B}.")).toBe(true);
    expect(isSimpleSingleManaAbility("{T}: Add one mana of any color.")).toBe(true);

    // Exclusions: scaling (Cloudpost), multi-mana (Simic Growth Chamber), extra cost, bonus riders
    expect(isSimpleSingleManaAbility("{T}: Add {C} for each Locus on the battlefield.")).toBe(false);
    expect(isSimpleSingleManaAbility("{T}: Add {G}{U}.")).toBe(false);
    expect(isSimpleSingleManaAbility("{T}, Sacrifice this land: Add {W}{B}.")).toBe(false);
    expect(isSimpleSingleManaAbility("{1}, {T}: Add one mana of any color.")).toBe(false);
    expect(isSimpleSingleManaAbility("{T}: Add {U}. If you control a Gate, scry 1.")).toBe(false);
  });

  it("distinguishes CR 614.1c (counters / copy / choice on entry) from CR 614.1d (enters tapped)", () => {
    expect(hasCr6141cEntryModification("This land enters tapped.")).toBe(false);
    expect(hasCr6141cEntryModification("This land enters tapped with two depletion counters on it.")).toBe(true);
    expect(hasCr6141cEntryModification("As this land enters, choose a color.\nThis land enters tapped.")).toBe(true);
    expect(hasCr6141cEntryModification("You may have this land enter tapped as a copy of any land on the battlefield.")).toBe(true);
  });

  it("classifies vanilla taplands vs all 8+ categories of functional utility tapped lands via structural exclusion", () => {
    // Vanilla taplands (Guildgate, Gainland, Pure-drawback Rupture Spire, Vanilla Town)
    const vanillaCases = [
      {
        name: "Azorius Guildgate",
        typeLine: "Land — Gate",
        oracleText: "This land enters tapped.\n{T}: Add {W} or {U}.",
      },
      {
        name: "Tranquil Cove",
        typeLine: "Land",
        oracleText: "This land enters tapped.\nWhen this land enters, you gain 1 life.\n{T}: Add {W} or {U}.",
      },
      {
        name: "Public Thoroughfare",
        typeLine: "Land",
        oracleText:
          "This land enters tapped.\nWhen this land enters, sacrifice it unless you tap an untapped artifact or land you control.\n{T}: Add one mana of any color.",
      },
      {
        name: "Snow Dual",
        typeLine: "Snow Land — Island Forest",
        oracleText: "({T}: Add {U} or {G}.)\nThis land enters tapped.",
      },
    ];
    for (const c of vanillaCases) {
      expect(isAlwaysTappedLand(c), c.name).toBe(true);
      expect(classifyLandTempoRole(c), c.name).toBe("vanilla-tapped");
      expect(isUtilityAlwaysTappedLand(c), c.name).toBe(false);
    }

    // 8+ categories of utility tapped lands (all detected WITHOUT any keyword allowlist!)
    const utilityCases = [
      {
        name: "Sacrifice draw (The Fair Basilica)",
        typeLine: "Land — Sphere",
        oracleText: "This land enters tapped.\n{T}: Add {W}.\n{1}{W}, {T}, Sacrifice this land: Draw a card.",
      },
      {
        name: "ETB ping (Abraded Bluffs)",
        typeLine: "Land — Desert",
        oracleText: "This land enters tapped.\nWhen this land enters, it deals 1 damage to target opponent.\n{T}: Add {R} or {W}.",
      },
      {
        name: "Manland animation (Celestial Colonnade)",
        typeLine: "Land",
        oracleText:
          "This land enters tapped.\n{T}: Add {W} or {U}.\n{3}{W}{U}: Until end of turn, this land becomes a 4/4 white and blue Elemental creature with flying and vigilance. It's still a land.",
      },
      {
        name: "CR 614.1c choose color (Thriving Isle)",
        typeLine: "Land",
        oracleText:
          "This land enters tapped.\nAs this land enters, choose a color other than blue.\n{T}: Add {U} or one mana of the chosen color.",
      },
      {
        name: "CR 614.1c enters with counters (Remote Farm)",
        typeLine: "Land",
        oracleText:
          "This land enters tapped with two depletion counters on it.\n{T}, Remove a depletion counter from this land: Add {W}{W}. If there are no depletion counters on this land, sacrifice it.",
      },
      {
        name: "Indestructible artifact bridge (Mistvault Bridge)",
        typeLine: "Artifact Land",
        oracleText: "Indestructible\nThis land enters tapped.\n{T}: Add {U} or {B}.",
        keywords: ["Indestructible"],
      },
      {
        name: "Scaling Locus (Cloudpost)",
        typeLine: "Land — Locus",
        oracleText: "This land enters tapped.\n{T}: Add {C} for each Locus on the battlefield.",
      },
      {
        name: "Bounce land (Simic Growth Chamber)",
        typeLine: "Land",
        oracleText:
          "This land enters tapped.\nWhen this land enters, return a land you control to its owner's hand.\n{T}: Add {G}{U}.",
      },
      {
        name: "MDFC spell-land (Malakir Rebirth // Malakir Mire)",
        layout: "modal_dfc",
        typeLine: "Instant // Land",
        faceData: [
          { name: "Malakir Rebirth", typeLine: "Instant", manaCost: "{B}", oracleText: "Choose target creature." },
          { name: "Malakir Mire", typeLine: "Land", manaCost: "", oracleText: "This land enters tapped.\n{T}: Add {B}." },
        ],
      },
      {
        name: "Hideaway land (Mosswort Bridge)",
        typeLine: "Land",
        oracleText:
          "Hideaway 4\nThis land enters tapped.\n{T}: Add {G}.\n{G}, {T}: You may play the exiled card without paying its mana cost if creatures you control have total power 10 or greater.",
        keywords: ["Hideaway"],
      },
    ];
    for (const c of utilityCases) {
      expect(isAlwaysTappedLand(c), c.name).toBe(true);
      expect(classifyLandTempoRole(c), c.name).toBe("utility-tapped");
      expect(isUtilityAlwaysTappedLand(c), c.name).toBe(true);
    }
  });

  it("upgrades vanilla-tapped lands to synergy-tapped when protected by a CR 205.3i deck theme or focused synergy", () => {
    const gate = {
      oracleId: "g1",
      name: "Simic Guildgate",
      typeLine: "Land — Gate",
      oracleText: "This land enters tapped.\n{T}: Add {G} or {U}.",
    };
    const themes = detectActiveLandSubtypeThemes([
      { ...gate, quantity: 8 },
      { oracleId: "p1", typeLine: "Land", oracleText: "If you control ten or more Gates with different names, you win the game." },
    ]);
    expect(classifyLandTempoRole(gate)).toBe("vanilla-tapped");
    expect(classifyLandTempoRole(gate, { deckThemes: themes })).toBe("synergy-tapped");
    expect(classifyLandTempoRole(gate, { isFocusedSynergyFuel: true })).toBe("synergy-tapped");
  });

  it("preserves Crowd land untapped and Shock/Check conditional-tapped entry speeds", () => {
    expect(
      classifyLandEntryProfile({
        typeLine: "Land",
        oracleText: "This land enters tapped unless you have two or more opponents.\n{T}: Add {U} or {B}.",
      }).speed,
    ).toBe("untapped");
    expect(
      classifyLandEntryProfile({
        typeLine: "Land — Island Swamp",
        oracleText: "As this land enters, you may pay 2 life. If you don't, it enters tapped.",
      }).speed,
    ).toBe("conditional-tapped");
  });
});
