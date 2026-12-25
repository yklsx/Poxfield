import { describe, expect, it } from "vitest";
import {
  compileCardCostProfile,
  computeThreeTierManaValues,
  getEffectiveCastableCost,
  hasAltCostOrCyclingMode,
  isFreeAlternativeCostCard,
} from "../cr-107-118-costs";
import { buildCardRulesProfile, buildDeckRulesOverlay } from "../profile";

describe("CR 107.3 / 118.9 / 601.2f cost rules and unified profiles", () => {
  it("enforces positive-X floor on non-empty X target clauses while preserving Chalice of the Void X=0 exemption", () => {
    const exileXTarget = {
      name: "March of Otherworldly Light",
      manaCost: "{X}{W}",
      manaValue: 1,
      typeLine: "Instant",
      oracleText: "Exile target artifact, creature, or enchantment with mana value X or less.",
    };
    const destroyXTargets = {
      name: "Synthetic Shatter X",
      manaCost: "{X}{R}{R}",
      manaValue: 2,
      typeLine: "Sorcery",
      oracleText: "Destroy up to X target artifacts.",
    };
    const tapXTargets = {
      name: "Synthetic Freeze X",
      manaCost: "{X}{U}",
      manaValue: 1,
      typeLine: "Instant",
      oracleText: "Tap X target creatures.",
    };
    const chaliceOfTheVoid = {
      name: "Chalice of the Void",
      manaCost: "{X}{X}",
      manaValue: 0,
      typeLine: "Artifact",
      oracleText:
        "Chalice of the Void enters with X charge counters on it.\nWhenever a player casts a spell with mana value equal to the number of charge counters on Chalice of the Void, counter that spell.",
    };

    expect(getEffectiveCastableCost(exileXTarget)).toMatchObject({
      manaValue: 2,
      source: "x-spell-floor",
    });
    expect(getEffectiveCastableCost(destroyXTargets)).toMatchObject({
      manaValue: 3,
      source: "x-spell-floor",
    });
    expect(getEffectiveCastableCost(tapXTargets)).toMatchObject({
      manaValue: 2,
      source: "x-spell-floor",
    });
    // CRITICAL EXEMPTION: Chalice of the Void X=0 is legal & optimal in Commander
    expect(getEffectiveCastableCost(chaliceOfTheVoid)).toMatchObject({
      manaValue: 0,
      source: "front",
    });
  });

  it("computes 3-tier CR mana values for Split/Room, Fuse, Adventure, MDFC, Prototype, and free alt-costs", () => {
    const fuseSplit = {
      name: "Wear // Tear",
      layout: "split",
      manaCost: "{1}{R} // {W}",
      manaValue: 3,
      typeLine: "Instant // Instant",
      faceData: [
        { name: "Wear", manaCost: "{1}{R}", typeLine: "Instant", oracleText: "Destroy target artifact.\nFuse" },
        { name: "Tear", manaCost: "{W}", typeLine: "Instant", oracleText: "Destroy target enchantment.\nFuse" },
      ],
    };
    expect(computeThreeTierManaValues(fuseSplit)).toEqual({
      rulesManaValue: 3,
      spellStackManaValue: 1,
      spellStackManaValueMax: 3,
      effectiveManaSpentFloor: 1,
      canCastForZeroManaSpent: false,
    });

    const forceOfWill = {
      name: "Force of Will",
      manaCost: "{3}{U}{U}",
      manaValue: 5,
      typeLine: "Instant",
      oracleText:
        "You may pay 1 life and exile a blue card from your hand rather than pay this spell's mana cost.\nCounter target spell.",
    };
    expect(isFreeAlternativeCostCard(forceOfWill)).toBe(true);
    expect(hasAltCostOrCyclingMode(forceOfWill)).toBe(true);
    expect(computeThreeTierManaValues(forceOfWill)).toEqual({
      rulesManaValue: 5,
      spellStackManaValue: 5,
      spellStackManaValueMax: 5,
      effectiveManaSpentFloor: 0,
      canCastForZeroManaSpent: true,
    });

    const mizzixMastery = {
      name: "Mizzix's Mastery",
      manaCost: "{3}{R}",
      manaValue: 4,
      typeLine: "Sorcery",
      oracleText:
        "Exile target card that's an instant or sorcery from your graveyard. Copy it, and you may cast the copy without paying its mana cost.",
    };
    expect(isFreeAlternativeCostCard(mizzixMastery)).toBe(false);

    const profile = compileCardCostProfile(forceOfWill);
    expect(profile.isFreeAlternativeCost).toBe(true);
    expect(profile.threeTierManaValues.canCastForZeroManaSpent).toBe(true);
  });

  it("compiles unified CardRulesProfile@1 and DeckRulesOverlay@1 across all 6 CR modules", () => {
    const cards = [
      {
        oracleId: "cmd-omo",
        name: "Omo, Queen of Vesuva",
        zone: "command",
        typeLine: "Legendary Creature — Shapeshifter Noble",
        manaCost: "{2}{G/U}",
        manaValue: 3,
        oracleText:
          "Each land with an everything counter on it is every land type in addition to its other types.",
      },
      {
        oracleId: "gate-simic",
        name: "Simic Guildgate",
        zone: "main",
        typeLine: "Land — Gate",
        manaValue: 0,
        oracleText: "This land enters tapped.\n{T}: Add {G} or {U}.",
      },
      {
        oracleId: "locus-cloudpost",
        name: "Cloudpost",
        zone: "main",
        typeLine: "Land — Locus",
        manaValue: 0,
        oracleText: "This land enters tapped.\n{T}: Add {C} for each Locus on the battlefield.",
      },
    ];
    const overlay = buildDeckRulesOverlay(cards);
    expect(overlay.schemaVersion).toBe("DeckRulesOverlay@1");
    expect(overlay.landSubtypeThemes.universalOverlayOracleIds).toEqual(["cmd-omo"]);
    expect(overlay.landTempoByOracleId["gate-simic"]).toBe("synergy-tapped");
    expect(overlay.landTempoByOracleId["locus-cloudpost"]).toBe("utility-tapped");

    const omoProfile = buildCardRulesProfile(cards[0], {
      deckThemes: overlay.landSubtypeThemes,
    });
    expect(omoProfile.schemaVersion).toBe("CardRulesProfile@1");
    expect(omoProfile.commander.eligible).toBe(true);
    expect(omoProfile.landTypeOverlay?.kind).toBe("all-land-types");
  });
});
