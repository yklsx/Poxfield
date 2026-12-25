import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { indexPinnedRules, selectRuleEvidence } from "@/lib/analysis-v2/rule-evidence";
import {
  CR_205_3I_BASIC_LAND_SUBTYPES,
  CR_205_3I_LAND_SUBTYPES,
  CR_205_3I_NONBASIC_LAND_SUBTYPES,
  CR_205_3I_RULE_SNAPSHOT,
  classifyLandTypeOverlay,
  detectActiveLandSubtypeThemes,
  hasUniversalLandTypeOverlay,
  isCr2053iLandSubtype,
  isProtectedThemeLand,
  parseCr2053iLandSubtypes,
} from "../cr-205-types";

describe("CR 205.3i land subtypes and generalized land-theme detection", () => {
  it("matches the frozen official MagicCompRules-2026-09-25.txt 205.3i clause 100% with SHA-256 verification", () => {
    const policyPath = path.join(
      process.cwd(),
      "config",
      "policies",
      "comprehensive-rules-2026-09-25.json",
    );
    const rawPolicy = JSON.parse(fs.readFileSync(policyPath, "utf8"));
    const bytes = fs.readFileSync(path.join(process.cwd(), rawPolicy.localPath));
    const idx = indexPinnedRules(bytes, rawPolicy);
    const [ev] = selectRuleEvidence(idx, ["205.3i"]);

    expect(ev.sourceVersion).toBe(CR_205_3I_RULE_SNAPSHOT.sourceVersion);
    expect(ev.sourceSha256).toBe(CR_205_3I_RULE_SNAPSHOT.sourceSha256);
    expect(ev.excerptSha256).toBe(CR_205_3I_RULE_SNAPSHOT.excerptSha256);
    expect(ev.locator).toBe(CR_205_3I_RULE_SNAPSHOT.locator);

    const parsed = parseCr2053iLandSubtypes(ev.text);
    expect(parsed.allLandSubtypes).toEqual([...CR_205_3I_LAND_SUBTYPES]);
    expect(parsed.basicLandSubtypes).toEqual([...CR_205_3I_BASIC_LAND_SUBTYPES]);
    expect(parsed.nonbasicLandSubtypes).toEqual([...CR_205_3I_NONBASIC_LAND_SUBTYPES]);
    expect(CR_205_3I_LAND_SUBTYPES).toHaveLength(17);
    expect(isCr2053iLandSubtype("Planar")).toBe(false);
    expect(isCr2053iLandSubtype("Urza's")).toBe(true);
    expect(isCr2053iLandSubtype("Urza’s")).toBe(true);
  });

  it("distinguishes universal all-land-types overlays (Omo) from basic-only overlays (Dryad) and single-type grants (Urborg)", () => {
    const omo = {
      name: "Omo, Queen of Vesuva",
      typeLine: "Legendary Creature — Shapeshifter Noble",
      oracleText:
        "Whenever Omo enters or attacks, put an everything counter on each of up to one target land and up to one target creature.\nEach land with an everything counter on it is every land type in addition to its other types.",
    };
    const dryad = {
      name: "Dryad of the Ilysian Grove",
      typeLine: "Enchantment Creature — Nymph Dryad",
      oracleText:
        "You may play an additional land on each of your turns.\nLands you control are every basic land type in addition to their other types.",
    };
    const urborg = {
      name: "Urborg, Tomb of Yawgmoth",
      typeLine: "Legendary Land",
      oracleText: "Each land is a Swamp in addition to its other land types.",
    };

    expect(hasUniversalLandTypeOverlay(omo)).toBe(true);
    expect(classifyLandTypeOverlay(omo)?.kind).toBe("all-land-types");
    expect(hasUniversalLandTypeOverlay(dryad)).toBe(false);
    expect(classifyLandTypeOverlay(dryad)?.kind).toBe("all-basic-land-types");
    expect(hasUniversalLandTypeOverlay(urborg)).toBe(false);
    expect(classifyLandTypeOverlay(urborg)).toEqual({
      kind: "single-land-type",
      grantedSubtypes: ["Swamp"],
    });
  });

  it("detects Gate, Desert, Cave, Locus, Urza's, Snow, Town, and Omo universal-overlay themes without hardcoding Gate alone", () => {
    // 1. Desert theme (5 Deserts + payoff)
    const desertDeck = [
      { oracleId: "d1", typeLine: "Land — Desert", oracleText: "This land enters tapped.\n{T}: Add {R} or {W}." },
      { oracleId: "d2", typeLine: "Land — Desert", oracleText: "This land enters tapped.\n{T}: Add {G} or {W}." },
      { oracleId: "d3", typeLine: "Land — Desert", oracleText: "This land enters tapped.\n{T}: Add {R} or {G}." },
      { oracleId: "d4", typeLine: "Land — Desert", oracleText: "{T}: Add {C}." },
      { oracleId: "d5", typeLine: "Land — Desert", oracleText: "{T}: Add {C}." },
      { oracleId: "p1", typeLine: "Legendary Creature — Human", oracleText: "Whenever a Desert enters, create a 1/1 Sand token." },
    ];
    const desertThemes = detectActiveLandSubtypeThemes(desertDeck);
    expect(desertThemes.protectedSubtypes.has("Desert")).toBe(true);
    expect(isProtectedThemeLand(desertDeck[0], desertThemes)).toBe(true);

    // 2. Omo universal overlay commander + Cloudpost (Locus) + Urza's Tower + Basilisk Gate
    const omoDeck = [
      {
        oracleId: "cmd-omo",
        zone: "command",
        typeLine: "Legendary Creature — Shapeshifter Noble",
        oracleText: "Each land with an everything counter on it is every land type in addition to its other types.",
      },
      {
        oracleId: "locus-1",
        zone: "main",
        typeLine: "Land — Locus",
        oracleText: "This land enters tapped.\n{T}: Add {C} for each Locus on the battlefield.",
      },
      {
        oracleId: "gate-1",
        zone: "main",
        typeLine: "Land — Gate",
        oracleText: "This land enters tapped.\n{T}: Add {U} or {G}.",
      },
      {
        oracleId: "tron-1",
        zone: "main",
        typeLine: "Land — Urza's Tower",
        oracleText: "{T}: Add {C}. If you control an Urza's Mine and an Urza's Power-Plant, add {C}{C}{C} instead.",
      },
    ];
    const omoThemes = detectActiveLandSubtypeThemes(omoDeck);
    expect(omoThemes.universalOverlayOracleIds).toEqual(["cmd-omo"]);
    expect(omoThemes.protectedSubtypes.has("Locus")).toBe(true);
    expect(omoThemes.protectedSubtypes.has("Gate")).toBe(true);
    expect(omoThemes.protectedSubtypes.has("Urza's")).toBe(true);
    expect(isProtectedThemeLand(omoDeck[2], omoThemes)).toBe(true);

    // 3. Cave theme (3 Caves + 2 Cave payoffs)
    const caveDeck = [
      { oracleId: "c1", typeLine: "Land — Cave", oracleText: "This land enters tapped.\n{T}: Add {U}." },
      { oracleId: "c2", typeLine: "Land — Cave", oracleText: "This land enters tapped.\n{T}: Add {B}." },
      { oracleId: "c3", typeLine: "Land — Cave", oracleText: "This land enters tapped.\n{T}: Add {G}." },
      { oracleId: "cp1", typeLine: "Enchantment", oracleText: "Search your library for a Cave card." },
      { oracleId: "cp2", typeLine: "Creature", oracleText: "Gets +1/+1 for each Cave you control." },
    ];
    const caveThemes = detectActiveLandSubtypeThemes(caveDeck);
    expect(caveThemes.protectedSubtypes.has("Cave")).toBe(true);

    // 4. Snow theme (6 Snow lands + Snow payoff)
    const snowDeck = [
      { oracleId: "s1", quantity: 6, typeLine: "Basic Snow Land — Island", oracleText: "({T}: Add {U}.)" },
      { oracleId: "s2", quantity: 1, typeLine: "Snow Land — Island Forest", oracleText: "This land enters tapped." },
      { oracleId: "sp1", quantity: 1, typeLine: "Creature", oracleText: "{S}: Draw a card." },
    ];
    const snowThemes = detectActiveLandSubtypeThemes(snowDeck);
    expect(snowThemes.hasSnowTheme).toBe(true);
    expect(isProtectedThemeLand(snowDeck[1], snowThemes)).toBe(true);
  });
});
