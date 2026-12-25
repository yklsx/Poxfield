import { describe, expect, it } from "vitest";
import { calculateLandReadiness, MANA_COLOR_BITS } from "@/lib/tier0/mana";
import type { CardFactProfile } from "@/lib/workflow/contracts";
import {
  compileForgeCardAstToIR,
  evaluateForgeSelectorPool,
  forgeSelectorTargetsLandsOnly,
  lexForgeCardScript,
  parseForgeSelector,
} from "@/modules/data-foundation/forge-compiler";

function makeFace(overrides: Partial<CardFactProfile["faces"][number]> & { name: string }): CardFactProfile["faces"][number] {
  return {
    faceIndex: overrides.faceIndex ?? 0,
    name: overrides.name,
    manaCost: overrides.manaCost !== undefined ? overrides.manaCost : "{1}",
    manaSymbols: overrides.manaSymbols ?? [],
    hasVariableMana: overrides.hasVariableMana ?? false,
    hasPhyrexianMana: overrides.hasPhyrexianMana ?? false,
    typeLine: overrides.typeLine ?? "Artifact",
    supertypes: overrides.supertypes ?? [],
    cardTypes: overrides.cardTypes ?? ["Artifact"],
    subtypes: overrides.subtypes ?? [],
    colors: overrides.colors ?? [],
    oracleText: overrides.oracleText ?? "",
    power: overrides.power ?? null,
    toughness: overrides.toughness ?? null,
    loyalty: overrides.loyalty ?? null,
    abilityLines: overrides.abilityLines ?? [],
  };
}

function makeSyntheticFact(overrides: Partial<CardFactProfile> & { oracleId: string; name: string }): CardFactProfile {
  return {
    oracleId: overrides.oracleId,
    name: overrides.name,
    zone: overrides.zone ?? "main",
    quantity: overrides.quantity ?? 1,
    layout: overrides.layout ?? "normal",
    manaValue: overrides.manaValue ?? 1,
    colorIdentity: overrides.colorIdentity ?? [],
    producedMana: overrides.producedMana ?? [],
    keywords: overrides.keywords ?? [],
    extractorVersion: "1.3.0",
    cardDataVersion: "test-data-v1",
    faces: overrides.faces ?? [makeFace({ name: overrides.name })],
  };
}

describe("Wave 1 — ForgeSelectorAst native evaluator", () => {
  it("distinguishes printed-mana-cost {0}/{1} from {X} and {W} (Urza's Saga precision)", () => {
    const sagaSelector = parseForgeSelector("Artifact.ManaCost0,Artifact.ManaCost1");
    const candidates: CardFactProfile[] = [
      makeSyntheticFact({
        oracleId: "sol-ring",
        name: "Synthetic Ring",
        manaValue: 1,
        faces: [makeFace({ name: "Synthetic Ring", manaCost: "{1}", oracleText: "{T}: Add {C}{C}." })],
      }),
      makeSyntheticFact({
        oracleId: "mox-zero",
        name: "Synthetic Mox",
        manaValue: 0,
        faces: [makeFace({ name: "Synthetic Mox", manaCost: "{0}" })],
      }),
      makeSyntheticFact({
        oracleId: "x-ballista",
        name: "Synthetic X Construct",
        manaValue: 0,
        faces: [
          makeFace({
            name: "Synthetic X Construct",
            manaCost: "{X}{X}",
            hasVariableMana: true,
            typeLine: "Artifact Creature — Construct",
            cardTypes: ["Artifact", "Creature"],
            subtypes: ["Construct"],
            power: "0",
            toughness: "0",
          }),
        ],
      }),
      makeSyntheticFact({
        oracleId: "colored-artifact",
        name: "Synthetic White Relic",
        manaValue: 1,
        faces: [makeFace({ name: "Synthetic White Relic", manaCost: "{W}", colors: ["W"] })],
      }),
    ];

    const pool = evaluateForgeSelectorPool(sagaSelector, candidates, { zone: "library" });
    expect(pool.status).toBe("exact");
    expect(pool.matchingOracleIds).toEqual(["sol-ring", "mox-zero"]);
    expect(forgeSelectorTargetsLandsOnly(sagaSelector)).toBe(false);
    expect(forgeSelectorTargetsLandsOnly(parseForgeSelector("Land.Basic,Plains,Forest"))).toBe(true);
  });

  it("enforces CR 712.8a MDFC front-face-only visibility in library searches", () => {
    const landSel = parseForgeSelector("Land");
    const mdfcSpellFrontLandBack = makeSyntheticFact({
      oracleId: "mdfc-1",
      name: "Synthetic Bolt // Synthetic Mountain",
      layout: "modal_dfc",
      manaValue: 1,
      faces: [
        makeFace({
          faceIndex: 0,
          name: "Synthetic Bolt",
          manaCost: "{R}",
          typeLine: "Sorcery",
          cardTypes: ["Sorcery"],
          colors: ["R"],
        }),
        makeFace({
          faceIndex: 1,
          name: "Synthetic Mountain",
          manaCost: null,
          typeLine: "Land",
          cardTypes: ["Land"],
        }),
      ],
    });

    const libPool = evaluateForgeSelectorPool(landSel, [mdfcSpellFrontLandBack], { zone: "library" });
    expect(libPool.matchingOracleIds).toEqual([]);
    const handPool = evaluateForgeSelectorPool(landSel, [mdfcSpellFrontLandBack], { zone: "hand" });
    expect(handPool.matchingOracleIds).toEqual(["mdfc-1"]);
  });
});

describe("Wave 1 — Forge compiler Wave 1 signals", () => {
  it("distinguishes opponent-benefiting search, blink return Origin$ All, protection PumpAll, and AddsNoCounter mana", () => {
    const pathAst = lexForgeCardScript(
      [
        "Name:Synthetic Path",
        "ManaCost:W",
        "Types:Instant",
        "A:SP$ ChangeZone | Origin$ Battlefield | Destination$ Exile | ValidTgts$ Creature | SubAbility$ DBSearch | SpellDescription$ Exile target creature.",
        "SVar:DBSearch:DB$ ChangeZone | Defined$ TargetedController | Origin$ Library | Destination$ Battlefield | ChangeType$ Land.Basic | Tapped$ True",
      ].join("\n"),
      "s/synthetic_path.txt",
    );
    const pathIr = compileForgeCardAstToIR({
      oracleId: "path-1",
      cardName: "Synthetic Path",
      layout: "normal",
      forgeCommitSha: "test",
      ast: pathAst,
    });
    expect(pathIr.summary.hasInteraction).toBe(true);
    expect(pathIr.summary.hasTutor).toBe(false);
    expect(pathIr.faces[0].abilities[0].operations[1].affectedPlayer).toBe("targeted-controller");

    const closetAst = lexForgeCardScript(
      [
        "Name:Synthetic Closet",
        "ManaCost:5",
        "Types:Artifact",
        "T:Mode$ Phase | Phase$ End of Turn | Execute$ BlinkExile | TriggerDescription$ Exile target creature you control, then return it.",
        "SVar:BlinkExile:DB$ ChangeZone | ValidTgts$ Creature.YouCtrl | Origin$ Battlefield | Destination$ Exile | SubAbility$ BlinkBack",
        "SVar:BlinkBack:DB$ ChangeZone | Defined$ Remembered | Origin$ All | Destination$ Battlefield",
      ].join("\n"),
      "s/synthetic_closet.txt",
    );
    const closetIr = compileForgeCardAstToIR({
      oracleId: "closet-1",
      cardName: "Synthetic Closet",
      layout: "normal",
      forgeCommitSha: "test",
      ast: closetAst,
    });
    expect(closetIr.summary.hasBlink).toBe(true);
    expect(closetIr.summary.hasInteraction).toBe(false);

    const protectAst = lexForgeCardScript(
      [
        "Name:Synthetic Intervention",
        "ManaCost:1 G",
        "Types:Instant",
        "A:SP$ PumpAll | ValidCards$ Permanent.YouCtrl | KW$ Hexproof & Indestructible | SpellDescription$ Permanents you control gain hexproof and indestructible.",
      ].join("\n"),
      "s/synthetic_intervention.txt",
    );
    const protectIr = compileForgeCardAstToIR({
      oracleId: "protect-1",
      cardName: "Synthetic Intervention",
      layout: "normal",
      forgeCommitSha: "test",
      ast: protectAst,
    });
    expect(protectIr.summary.hasProtection).toBe(true);

    const cavernAst = lexForgeCardScript(
      [
        "Name:Synthetic Cavern",
        "ManaCost:no cost",
        "Types:Land",
        "A:AB$ Mana | Cost$ T | Produced$ Any | AddsNoCounter$ True | SpellDescription$ Add one mana of any color. That spell can't be countered.",
      ].join("\n"),
      "s/synthetic_cavern.txt",
    );
    const cavernIr = compileForgeCardAstToIR({
      oracleId: "cavern-1",
      cardName: "Synthetic Cavern",
      layout: "normal",
      forgeCommitSha: "test",
      ast: cavernAst,
    });
    expect(cavernIr.summary.hasProtection).toBe(true);
    expect(cavernIr.faces[0].abilities[0].operations[0].manaProduction?.addsNoCounter).toBe(true);
  });
});

describe("Wave 1 — tier0/mana 10-pip Progenitus solver", () => {
  it("evaluates 10-pip WWUUBBRRGG deterministically in milliseconds without exponential blowup", () => {
    const fiveColorMask =
      MANA_COLOR_BITS.W |
      MANA_COLOR_BITS.U |
      MANA_COLOR_BITS.B |
      MANA_COLOR_BITS.R |
      MANA_COLOR_BITS.G;
    const landMasks = [
      ...Array.from({ length: 12 }, () => fiveColorMask),
      ...Array.from({ length: 6 }, () => MANA_COLOR_BITS.W | MANA_COLOR_BITS.U),
      ...Array.from({ length: 6 }, () => MANA_COLOR_BITS.B | MANA_COLOR_BITS.R),
      ...Array.from({ length: 6 }, () => MANA_COLOR_BITS.G | MANA_COLOR_BITS.W),
      ...Array.from({ length: 6 }, () => MANA_COLOR_BITS.U | MANA_COLOR_BITS.G),
    ];
    const progenitusPips = [
      MANA_COLOR_BITS.W,
      MANA_COLOR_BITS.W,
      MANA_COLOR_BITS.U,
      MANA_COLOR_BITS.U,
      MANA_COLOR_BITS.B,
      MANA_COLOR_BITS.B,
      MANA_COLOR_BITS.R,
      MANA_COLOR_BITS.R,
      MANA_COLOR_BITS.G,
      MANA_COLOR_BITS.G,
    ];

    const t0 = performance.now();
    const p1 = calculateLandReadiness({
      populationSize: 99,
      drawCount: 22,
      landMasks,
      manaValue: 10,
      pipRequirements: progenitusPips,
    });
    const elapsed = performance.now() - t0;
    const p2 = calculateLandReadiness({
      populationSize: 99,
      drawCount: 22,
      landMasks,
      manaValue: 10,
      pipRequirements: progenitusPips,
    });

    expect(elapsed).toBeLessThan(150);
    expect(p1).toBe(p2);
    expect(p1).toBeGreaterThan(0);
    expect(p1).toBeLessThanOrEqual(1);
  });
});
