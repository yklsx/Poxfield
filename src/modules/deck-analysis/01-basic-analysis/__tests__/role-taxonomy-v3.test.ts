import { describe, expect, it } from "vitest";
import type { CardFactProfile, ResolvedDeckSnapshot, SnapshotCard } from "@/lib/workflow/contracts";
import { analyzeManaV2, computeThreeTierManaValues } from "../mana-v2";
import {
  ALL_FINE_ROLES,
  MAJOR_ROLE_CATEGORIES,
  computeMoxfieldCardTypeBreakdown,
  computeSelectionQualityMultiplier,
  extractFineRolesV3,
} from "../roles/role-taxonomy-v3";

type SimpleFace = {
  faceIndex: number;
  name: string;
  manaCost: string | null;
  typeLine: string;
  supertypes: string[];
  cardTypes: string[];
  subtypes: string[];
  oracleText: string | null;
  abilityLines: CardFactProfile["faces"][number]["abilityLines"];
  colors?: string[];
};

function makeCardFact(overrides: {
  oracleId: string;
  name: string;
  zone?: "command" | "main";
  quantity?: number;
  layout?: string;
  manaValue?: number;
  colorIdentity?: string[];
  keywords?: string[];
  producedMana?: string[];
  faces?: SimpleFace[];
}): CardFactProfile {
  const rawFaces: SimpleFace[] = overrides.faces ?? [
    {
      faceIndex: 0,
      name: overrides.name,
      manaCost: "{2}",
      typeLine: "Sorcery",
      supertypes: [],
      cardTypes: ["Sorcery"],
      subtypes: [],
      oracleText: "",
      abilityLines: [],
    },
  ];
  return {
    oracleId: overrides.oracleId,
    name: overrides.name,
    zone: overrides.zone ?? "main",
    quantity: overrides.quantity ?? 1,
    layout: overrides.layout ?? "normal",
    manaValue: overrides.manaValue ?? 2,
    colorIdentity: overrides.colorIdentity ?? [],
    keywords: overrides.keywords ?? [],
    producedMana: overrides.producedMana ?? [],
    extractorVersion: "1.3.0",
    cardDataVersion: "cards-test",
    faces: rawFaces.map((f) => ({
      ...f,
      colors: f.colors ?? [],
      power: null,
      toughness: null,
      loyalty: null,
      extractedKeywords: [],
      manaSymbols: [],
      hasVariableMana: false,
      hasPhyrexianMana: false,
      isManaAbilityPresent: false,
      isCommanderEligibleText: false,
    })),
  };
}

function makeSnapshotCard(
  overrides: Partial<Omit<SnapshotCard, "faceData">> & {
    oracleId: string;
    name: string;
    faceData?: Array<{
      name: string;
      typeLine: string;
      manaCost: string | null;
      oracleText: string | null;
      colors: string[];
    }>;
  },
): SnapshotCard {
  const typeLine = overrides.typeLine ?? "Sorcery";
  const manaCost = overrides.manaCost ?? "{2}";
  const oracleText = overrides.oracleText ?? "";
  const rawFaceData = overrides.faceData ?? [
    {
      name: overrides.name,
      typeLine,
      manaCost,
      oracleText,
      colors: overrides.colors ?? [],
    },
  ];
  return {
    oracleId: overrides.oracleId,
    name: overrides.name,
    zone: overrides.zone ?? "main",
    quantity: overrides.quantity ?? 1,
    layout: overrides.layout ?? "normal",
    typeLine,
    manaCost,
    manaValue: overrides.manaValue ?? 2,
    colors: overrides.colors ?? [],
    colorIdentity: overrides.colorIdentity ?? [],
    keywords: overrides.keywords ?? [],
    producedMana: overrides.producedMana ?? [],
    oracleText,
    power: null,
    toughness: null,
    loyalty: null,
    legalities: overrides.legalities ?? { commander: "legal" },
    faceData: rawFaceData.map((f) => ({
      ...f,
      power: null,
      toughness: null,
      loyalty: null,
    })),
  };
}

function makeSnapshot(commanders: SnapshotCard[], mainboard: SnapshotCard[]): ResolvedDeckSnapshot {
  return {
    snapshotId: "snap-m1-test",
    name: "M1 Test Deck",
    contentHash: "a".repeat(64),
    source: { kind: "text" },
    policyVersion: "commander-2026-02-09",
    cardDataVersion: "cards-test",
    dataVersions: { cardDataVersion: "cards-test", policyVersion: "commander-2026-02-09" },
    createdAt: "2026-11-30T00:00:00.000Z",
    commanders,
    mainboard,
  };
}

describe("Module 1: 8x56 Role Taxonomy, Moxfield Types, CR 709.4/709.3a & M1 Opening Mana", () => {
  it("defines exactly 8 major categories and 56 unique fine-grained roles", () => {
    expect(MAJOR_ROLE_CATEGORIES).toHaveLength(8);
    expect(ALL_FINE_ROLES).toHaveLength(56);
    expect(new Set(ALL_FINE_ROLES).size).toBe(56);
  });

  it("classifies owner-reviewed cards accurately and respects passive-engine spot-removal hints", () => {
    const cards: CardFactProfile[] = [
      makeCardFact({
        oracleId: "swat",
        name: "Deflecting Swat",
        manaValue: 3,
        faces: [
          {
            faceIndex: 0,
            name: "Deflecting Swat",
            manaCost: "{2}{R}",
            typeLine: "Instant",
            supertypes: [],
            cardTypes: ["Instant"],
            subtypes: [],
            oracleText:
              "If you control a commander, you may cast this spell without paying its mana cost.\nYou may choose new targets for target spell or ability.",
            abilityLines: [],
          },
        ],
      }),
      makeCardFact({
        oracleId: "reiterate",
        name: "Reiterate",
        manaValue: 3,
        faces: [
          {
            faceIndex: 0,
            name: "Reiterate",
            manaCost: "{1}{R}{R}",
            typeLine: "Instant",
            supertypes: [],
            cardTypes: ["Instant"],
            subtypes: [],
            oracleText:
              "Buyback {3}\nCopy target instant or sorcery spell. You may choose new targets for the copy.",
            abilityLines: [],
          },
        ],
      }),
      makeCardFact({
        oracleId: "warstorm",
        name: "Warstorm Surge",
        manaValue: 6,
        faces: [
          {
            faceIndex: 0,
            name: "Warstorm Surge",
            manaCost: "{5}{R}",
            typeLine: "Enchantment",
            supertypes: [],
            cardTypes: ["Enchantment"],
            subtypes: [],
            oracleText:
              "Whenever a creature you control enters, it deals damage equal to its power to any target.",
            abilityLines: [],
          },
        ],
      }),
      makeCardFact({
        oracleId: "all-will-be-one",
        name: "All Will Be One",
        manaValue: 5,
        faces: [
          {
            faceIndex: 0,
            name: "All Will Be One",
            manaCost: "{3}{R}{R}",
            typeLine: "Enchantment",
            supertypes: [],
            cardTypes: ["Enchantment"],
            subtypes: [],
            oracleText:
              "Whenever you put one or more counters on a permanent or player, All Will Be One deals that much damage to target opponent, creature an opponent controls, or planeswalker an opponent controls.",
            abilityLines: [],
          },
        ],
      }),
      makeCardFact({
        oracleId: "swords",
        name: "Swords to Plowshares",
        manaValue: 1,
        faces: [
          {
            faceIndex: 0,
            name: "Swords to Plowshares",
            manaCost: "{W}",
            typeLine: "Instant",
            supertypes: [],
            cardTypes: ["Instant"],
            subtypes: [],
            oracleText: "Exile target creature. Its controller gains life equal to its power.",
            abilityLines: [],
          },
        ],
      }),
      makeCardFact({
        oracleId: "fomo",
        name: "Fear of Missing Out",
        manaValue: 2,
        faces: [
          {
            faceIndex: 0,
            name: "Fear of Missing Out",
            manaCost: "{1}{R}",
            typeLine: "Enchantment Creature — Nightmare",
            supertypes: [],
            cardTypes: ["Enchantment", "Creature"],
            subtypes: ["Nightmare"],
            oracleText:
              "When Fear of Missing Out enters, discard a card, then draw a card.\nDelirium — Whenever Fear of Missing Out attacks for the first time each turn, if there are four or more card types among cards in your graveyard, untap target creature. After this phase, there is an additional combat phase.",
            abilityLines: [],
          },
        ],
      }),
      makeCardFact({
        oracleId: "brain-freeze",
        name: "Brain Freeze",
        manaValue: 2,
        faces: [
          {
            faceIndex: 0,
            name: "Brain Freeze",
            manaCost: "{1}{U}",
            typeLine: "Instant",
            supertypes: [],
            cardTypes: ["Instant"],
            subtypes: [],
            oracleText: "Target player mills three cards.\nStorm",
            abilityLines: [],
          },
        ],
      }),
      makeCardFact({
        oracleId: "parallel-lives",
        name: "Parallel Lives",
        manaValue: 4,
        faces: [
          {
            faceIndex: 0,
            name: "Parallel Lives",
            manaCost: "{3}{G}",
            typeLine: "Enchantment",
            supertypes: [],
            cardTypes: ["Enchantment"],
            subtypes: [],
            oracleText:
              "If an effect would create one or more tokens under your control, it creates twice that many of those tokens instead.",
            abilityLines: [],
          },
        ],
      }),
      makeCardFact({
        oracleId: "leyline-void",
        name: "Leyline of the Void",
        manaValue: 4,
        faces: [
          {
            faceIndex: 0,
            name: "Leyline of the Void",
            manaCost: "{2}{B}{B}",
            typeLine: "Enchantment",
            supertypes: [],
            cardTypes: ["Enchantment"],
            subtypes: [],
            oracleText:
              "If Leyline of the Void is in your opening hand, you may begin the game with it on the battlefield.\nIf a card would be put into an opponent's graveyard from anywhere, exile it instead.",
            abilityLines: [],
          },
        ],
      }),
      makeCardFact({
        oracleId: "slime",
        name: "Slime Against Humanity",
        quantity: 22,
        manaValue: 3,
        faces: [
          {
            faceIndex: 0,
            name: "Slime Against Humanity",
            manaCost: "{2}{G}",
            typeLine: "Sorcery",
            supertypes: [],
            cardTypes: ["Sorcery"],
            subtypes: [],
            oracleText:
              "Create a 0/0 green Ooze creature token with trample. Put X +1/+1 counters on it, where X is two plus the total number of cards you own in exile and in your graveyard that are Oozes or are named Slime Against Humanity.\nA deck can have any number of cards named Slime Against Humanity.",
            abilityLines: [],
          },
        ],
      }),
    ];

    const out = extractFineRolesV3({
      cardFacts: cards,
      legacyRoles: [
        {
          oracleId: "swat",
          zone: "main",
          quantity: 1,
          role: "interaction",
          subRole: "protection",
          operation: "choice",
          subject: "controller",
          pattern: "per-cast",
          repeatable: false,
          status: "confirmed",
        },
        {
          oracleId: "swords",
          zone: "main",
          quantity: 1,
          role: "interaction",
          subRole: "single-removal",
          operation: "move-zone",
          subject: "opponent",
          pattern: "per-cast",
          repeatable: false,
          status: "confirmed",
        },
        {
          oracleId: "leyline-void",
          zone: "main",
          quantity: 1,
          role: "interaction",
          subRole: "graveyard-hate",
          operation: "replacement-effect",
          subject: "opponent",
          pattern: "continuous",
          repeatable: true,
          status: "confirmed",
        },
      ],
      manaProducers: [],
      costReductions: [],
    });

    const finesOf = (id: string) => out.fineRoles.filter((r) => r.oracleId === id);
    const fineNames = (id: string) => finesOf(id).map((r) => r.fineRole);

    expect(fineNames("swat")).toContain("stack-redirect");
    expect(fineNames("swat")).toContain("protection-evasion");
    expect(fineNames("swat")).not.toContain("counterspell");

    expect(fineNames("reiterate")).toContain("spell-copy");
    expect(fineNames("reiterate")).not.toContain("stack-redirect");
    expect(fineNames("reiterate")).not.toContain("protection-evasion");

    // Warstorm Surge & All Will Be One: BOTH burn-drain AND passive-engine spot-removal.
    expect(fineNames("warstorm")).toContain("burn-drain");
    expect(finesOf("warstorm").find((r) => r.fineRole === "spot-removal")?.efficiencyHint).toBe(
      "passive-engine",
    );
    expect(fineNames("all-will-be-one")).toContain("burn-drain");
    expect(
      finesOf("all-will-be-one").find((r) => r.fineRole === "spot-removal")?.efficiencyHint,
    ).toBe("passive-engine");
    expect(finesOf("swords").find((r) => r.fineRole === "spot-removal")?.efficiencyHint).toBe(
      "active",
    );

    expect(fineNames("fomo")).toContain("extra-combats");
    expect(fineNames("fomo")).not.toContain("extra-turns");

    expect(fineNames("brain-freeze")).toContain("mill");
    expect(fineNames("brain-freeze")).toContain("alt-wincon");

    expect(fineNames("parallel-lives")).toContain("multipliers");
    expect(fineNames("parallel-lives")).toContain("tokens");

    expect(out.cardAttributes.find((a) => a.oracleId === "leyline-void")?.attributes).toContain(
      "pregame",
    );
    expect(out.cardAttributes.find((a) => a.oracleId === "slime")?.attributes).toContain(
      "any-number-of",
    );
    expect(out.cardAttributes.find((a) => a.oracleId === "swat")?.attributes).toContain(
      "free-alt-cost",
    );
  });

  it("computes Moxfield-style multi-type card counts while keeping Artifact Lands as Lands in D-12", () => {
    const greatFurnaceFact = makeCardFact({
      oracleId: "furnace",
      name: "Great Furnace",
      manaValue: 0,
      producedMana: ["R"],
      faces: [
        {
          faceIndex: 0,
          name: "Great Furnace",
          manaCost: "",
          typeLine: "Artifact Land",
          supertypes: [],
          cardTypes: ["Artifact", "Land"],
          subtypes: [],
          oracleText: "{T}: Add {R}.",
          abilityLines: [],
        },
      ],
    });
    const boltFact = makeCardFact({
      oracleId: "bolt",
      name: "Lightning Bolt",
      manaValue: 1,
      faces: [
        {
          faceIndex: 0,
          name: "Lightning Bolt",
          manaCost: "{R}",
          typeLine: "Instant",
          supertypes: [],
          cardTypes: ["Instant"],
          subtypes: [],
          oracleText: "Lightning Bolt deals 3 damage to any target.",
          abilityLines: [],
        },
      ],
    });
    const breakdown = computeMoxfieldCardTypeBreakdown([greatFurnaceFact, boltFact]);
    expect(breakdown.totalCardCopies).toBe(2);
    expect(breakdown.multiTypeCardCopies).toBe(1);
    expect(breakdown.counts.Artifact).toBe(1);
    expect(breakdown.counts.Land).toBe(1);
    expect(breakdown.counts.Instant).toBe(1);
  });

  it("preserves CR 709.4 rules MV vs CR 709.3a castable MV, dual-door Split/Room pipDemand, and B4-a lean ManaAnalysisV2@2", () => {
    const cmd = makeSnapshotCard({
      oracleId: "cmd",
      name: "Marina Vendrell",
      zone: "command",
      typeLine: "Legendary Creature — Human Warlock",
      manaCost: "{W}{U}{B}{R}{G}",
      manaValue: 5,
      colors: ["W", "U", "B", "R", "G"],
      colorIdentity: ["W", "U", "B", "R", "G"],
    });
    const funeralRoom = makeSnapshotCard({
      oracleId: "funeral-room",
      name: "Funeral Room // Awakening Hall",
      layout: "split",
      typeLine: "Enchantment — Room // Enchantment — Room",
      manaCost: "{2}{B} // {6}{W}{W}",
      manaValue: 11,
      colors: ["B", "W"],
      colorIdentity: ["B", "W"],
      faceData: [
        {
          name: "Funeral Room",
          typeLine: "Enchantment — Room",
          manaCost: "{2}{B}",
          oracleText:
            "Whenever a creature you control dies, each opponent loses 1 life and you gain 1 life.",
          colors: ["B"],
        },
        {
          name: "Awakening Hall",
          typeLine: "Enchantment — Room",
          manaCost: "{6}{W}{W}",
          oracleText:
            "When you unlock this door, return all creature cards from your graveyard to the battlefield.",
          colors: ["W"],
        },
      ],
    });
    const plains = makeSnapshotCard({
      oracleId: "plains",
      name: "Plains",
      quantity: 18,
      typeLine: "Basic Land — Plains",
      manaCost: "",
      manaValue: 0,
      producedMana: ["W"],
      oracleText: "({T}: Add {W}.)",
    });
    const swamp = makeSnapshotCard({
      oracleId: "swamp",
      name: "Swamp",
      quantity: 18,
      typeLine: "Basic Land — Swamp",
      manaCost: "",
      manaValue: 0,
      producedMana: ["B"],
      oracleText: "({T}: Add {B}.)",
    });
    const filler = makeSnapshotCard({
      oracleId: "filler",
      name: "Filler Spell",
      quantity: 62,
      typeLine: "Sorcery",
      manaCost: "{2}",
      manaValue: 2,
    });

    const mana = analyzeManaV2(makeSnapshot([cmd], [funeralRoom, plains, swamp, filler]), {
      policyVersion: "mana-v2@2.2.0",
      model: "producer-aware",
    });

    expect(mana.schemaVersion).toBe("ManaAnalysisV2@2");
    const row = mana.cards.find((c) => c.oracleId === "funeral-room")!;
    // CR 709.4 (Elminster -3, Yuriko, etc.) preserves summed rules MV = 11; CR 709.3a castable door MV = 3!
    expect(row.rulesManaValue).toBe(11);
    expect(row.castableManaValue).toBe(3);
    expect(row.targetTurn).toBe(3);
    // B4-a: dropped unused intermediate timeline arrays, kept scalar onCurve & producerAwareTimeline.
    expect(row.landOnlyTimeline).toBeUndefined();
    expect(row.tappedAdjustedTimeline).toBeUndefined();
    expect(row.producerAwareTimeline.length).toBeGreaterThan(5);
    // B2-a: Funeral Room ({2}{B} = 1.0x) + Awakening Hall ({6}{W}{W} = 0.5x -> +1.0 W) + cmd ({W}{U}{B}{R}{G}).
    expect(mana.pipDemand.B).toBeCloseTo(2.0, 5);
    expect(mana.pipDemand.W).toBeCloseTo(2.0, 5);
  });

  it("weights conditional 0-1 MV fast mana by deck support density and computes M1 1-free-mulligan opening odds", () => {
    const buildDeck = (landQty: number, artifactQty: number, cmdMv: number) => {
      const cmd = makeSnapshotCard({
        oracleId: "cmd",
        name: "Test Commander",
        zone: "command",
        typeLine: "Legendary Creature — Wizard",
        manaCost: cmdMv === 1 ? "{R}" : "{3}{R}{R}",
        manaValue: cmdMv,
        colors: ["R"],
        colorIdentity: ["R"],
      });
      const moxDiamond = makeSnapshotCard({
        oracleId: "mox-diamond",
        name: "Mox Diamond",
        typeLine: "Artifact",
        manaCost: "{0}",
        manaValue: 0,
        producedMana: ["W", "U", "B", "R", "G"],
        oracleText:
          "If Mox Diamond would enter, you may discard a land card instead. If you do, put Mox Diamond onto the battlefield. If you don't, put it into its owner's graveyard.\n{T}: Add one mana of any color.",
      });
      const moxOpal = makeSnapshotCard({
        oracleId: "mox-opal",
        name: "Mox Opal",
        typeLine: "Legendary Artifact",
        manaCost: "{0}",
        manaValue: 0,
        producedMana: ["W", "U", "B", "R", "G"],
        oracleText:
          "Metalcraft — {T}: Add one mana of any color. Activate only if you control three or more artifacts.",
      });
      const moxAmber = makeSnapshotCard({
        oracleId: "mox-amber",
        name: "Mox Amber",
        typeLine: "Legendary Artifact",
        manaCost: "{0}",
        manaValue: 0,
        producedMana: ["R"],
        oracleText:
          "{T}: Add one mana of any color among legendary creatures and planeswalkers you control.",
      });
      const drum = makeSnapshotCard({
        oracleId: "drum",
        name: "Springleaf Drum",
        typeLine: "Artifact",
        manaCost: "{1}",
        manaValue: 1,
        producedMana: ["W", "U", "B", "R", "G"],
        oracleText: "{1}, {T}, Tap an untapped creature you control: Add one mana of any color.",
      });
      const cheapArt = makeSnapshotCard({
        oracleId: "cheap-art",
        name: "Cheap Artifact",
        quantity: artifactQty,
        typeLine: "Artifact",
        manaCost: "{1}",
        manaValue: 1,
      });
      const mountain = makeSnapshotCard({
        oracleId: "mountain",
        name: "Mountain",
        quantity: landQty,
        typeLine: "Basic Land — Mountain",
        manaCost: "",
        manaValue: 0,
        producedMana: ["R"],
        oracleText: "({T}: Add {R}.)",
      });
      const fillerQty = 99 - landQty - artifactQty - 4;
      const filler = makeSnapshotCard({
        oracleId: "filler",
        name: "Red Spell",
        quantity: fillerQty,
        typeLine: "Sorcery",
        manaCost: "{1}{R}",
        manaValue: 2,
        colors: ["R"],
      });
      return analyzeManaV2(
        makeSnapshot([cmd], [moxDiamond, moxOpal, moxAmber, drum, cheapArt, mountain, filler]),
        {
          policyVersion: "mana-v2@2.2.0",
          model: "producer-aware",
          producers: [
            {
              oracleId: "mox-diamond",
              zone: "main",
              quantity: 1,
              manaValue: 0,
              manaCost: "{0}",
              isCreature: false,
              hasHaste: true,
              producedColors: ["R"],
              netManaAmount: 1,
              consumesSource: false,
            },
            {
              oracleId: "mox-opal",
              zone: "main",
              quantity: 1,
              manaValue: 0,
              manaCost: "{0}",
              isCreature: false,
              hasHaste: true,
              producedColors: ["R"],
              netManaAmount: 1,
              consumesSource: false,
            },
            {
              oracleId: "mox-amber",
              zone: "main",
              quantity: 1,
              manaValue: 0,
              manaCost: "{0}",
              isCreature: false,
              hasHaste: true,
              producedColors: ["R"],
              netManaAmount: 1,
              consumesSource: false,
            },
            {
              oracleId: "drum",
              zone: "main",
              quantity: 1,
              manaValue: 1,
              manaCost: "{1}",
              isCreature: false,
              hasHaste: true,
              producedColors: ["R"],
              netManaAmount: 1,
              consumesSource: false,
            },
          ],
        },
      );
    };

    const lowSupport = buildDeck(21, 2, 5);
    const highSupport = buildDeck(35, 16, 1);

    const pLow = lowSupport.openingManaProfile!;
    const pHigh = highSupport.openingManaProfile!;

    const wOf = (p: typeof pLow, id: string) =>
      p.conditionalFastMana.find((c) => c.oracleId === id)!.weight;

    // Never ignored (all > 0), and monotonically responsive to real deck support density!
    expect(wOf(pLow, "mox-diamond")).toBeGreaterThan(0.5);
    expect(wOf(pHigh, "mox-diamond")).toBeGreaterThan(wOf(pLow, "mox-diamond"));
    expect(pLow.landDiscardFrictionOracleIds).toContain("mox-diamond");

    expect(wOf(pHigh, "mox-opal")).toBeGreaterThan(wOf(pLow, "mox-opal"));
    expect(wOf(pHigh, "mox-amber")).toBeGreaterThan(wOf(pLow, "mox-amber"));
    expect(wOf(pHigh, "drum")).toBeGreaterThan(wOf(pLow, "drum"));

    // M1 1-free-mulligan strictly reduces zero-land & under-two-mana screw and raises keepable rate.
    expect(pLow.withOneFreeMulligan.zeroLandProbability).toBeLessThan(
      pLow.raw7Card.zeroLandProbability,
    );
    expect(pLow.withOneFreeMulligan.underTwoManaProbability).toBeLessThan(
      pLow.raw7Card.underTwoManaProbability,
    );
    expect(pLow.withOneFreeMulligan.keepableOpeningProbability).toBeGreaterThan(
      pLow.raw7Card.keepableOpeningProbability,
    );
  });

  it("derives principled structural role traits: opponent-driven Mystic Remora is active (never penalized), selection+draw outscores blind draw, and pure scry stays separate", () => {
    const cards: CardFactProfile[] = [
      makeCardFact({
        oracleId: "mystic-remora",
        name: "Mystic Remora",
        manaValue: 1,
        faces: [
          {
            faceIndex: 0,
            name: "Mystic Remora",
            manaCost: "{U}",
            typeLine: "Enchantment",
            supertypes: [],
            cardTypes: ["Enchantment"],
            subtypes: [],
            oracleText:
              "Cumulative upkeep {1}\nWhenever an opponent casts a noncreature spell, you may draw a card unless that player pays {4}.",
            abilityLines: [],
          },
        ],
      }),
      makeCardFact({
        oracleId: "ponder",
        name: "Ponder",
        manaValue: 1,
        faces: [
          {
            faceIndex: 0,
            name: "Ponder",
            manaCost: "{U}",
            typeLine: "Sorcery",
            supertypes: [],
            cardTypes: ["Sorcery"],
            subtypes: [],
            oracleText:
              "Look at the top three cards of your library, then put them back in any order. You may shuffle. Draw a card.",
            abilityLines: [],
          },
        ],
      }),
      makeCardFact({
        oracleId: "dig-through-time",
        name: "Dig Through Time",
        manaValue: 8,
        faces: [
          {
            faceIndex: 0,
            name: "Dig Through Time",
            manaCost: "{6}{U}{U}",
            typeLine: "Instant",
            supertypes: [],
            cardTypes: ["Instant"],
            subtypes: [],
            oracleText:
              "Delve\nLook at the top seven cards of your library. Put two of them into your hand and the rest on the bottom of your library in any order.",
            abilityLines: [],
          },
        ],
      }),
      makeCardFact({
        oracleId: "jaces-sanctum",
        name: "Jace's Sanctum",
        manaValue: 4,
        faces: [
          {
            faceIndex: 0,
            name: "Jace's Sanctum",
            manaCost: "{3}{U}",
            typeLine: "Enchantment",
            supertypes: [],
            cardTypes: ["Enchantment"],
            subtypes: [],
            oracleText:
              "Instant and sorcery spells you cast cost {1} less to cast.\nWhenever you cast an instant or sorcery spell, scry 1.",
            abilityLines: [],
          },
        ],
      }),
      makeCardFact({
        oracleId: "warstorm-surge",
        name: "Warstorm Surge",
        manaValue: 6,
        faces: [
          {
            faceIndex: 0,
            name: "Warstorm Surge",
            manaCost: "{5}{R}",
            typeLine: "Enchantment",
            supertypes: [],
            cardTypes: ["Enchantment"],
            subtypes: [],
            oracleText:
              "Whenever a creature you control enters, it deals damage equal to its power to any target.",
            abilityLines: [],
          },
        ],
      }),
      makeCardFact({
        oracleId: "swords",
        name: "Swords to Plowshares",
        manaValue: 1,
        faces: [
          {
            faceIndex: 0,
            name: "Swords to Plowshares",
            manaCost: "{W}",
            typeLine: "Instant",
            supertypes: [],
            cardTypes: ["Instant"],
            subtypes: [],
            oracleText: "Exile target creature. Its controller gains life equal to its power.",
            abilityLines: [],
          },
        ],
      }),
    ];

    const out = extractFineRolesV3({
      cardFacts: cards,
      legacyRoles: [
        {
          oracleId: "mystic-remora",
          zone: "main",
          quantity: 1,
          role: "draw-selection",
          subRole: null,
          operation: "draw",
          subject: "controller",
          pattern: "per-trigger",
          repeatable: true,
          status: "confirmed",
        },
        {
          oracleId: "ponder",
          zone: "main",
          quantity: 1,
          role: "draw-selection",
          subRole: null,
          operation: "draw",
          subject: "controller",
          pattern: "per-cast",
          repeatable: false,
          status: "confirmed",
        },
        {
          oracleId: "dig-through-time",
          zone: "main",
          quantity: 1,
          role: "draw-selection",
          subRole: null,
          operation: "move-zone",
          subject: "controller",
          pattern: "per-cast",
          repeatable: false,
          status: "confirmed",
        },
        {
          oracleId: "jaces-sanctum",
          zone: "main",
          quantity: 1,
          role: "draw-selection",
          subRole: "card-selection",
          operation: "choice",
          subject: "controller",
          pattern: "per-trigger",
          repeatable: true,
          status: "confirmed",
        },
        {
          oracleId: "swords",
          zone: "main",
          quantity: 1,
          role: "interaction",
          subRole: "single-removal",
          operation: "move-zone",
          subject: "opponent",
          pattern: "per-cast",
          repeatable: false,
          status: "confirmed",
        },
      ],
      manaProducers: [],
      costReductions: [],
    });

    const remora = out.fineRoles.find(
      (r) => r.oracleId === "mystic-remora" && r.fineRole === "card-draw",
    );
    expect(remora?.efficiencyHint).toBe("active");
    expect(remora?.structuralTraits?.agency).toBe("opponent-driven");
    expect(remora?.structuralTraits?.drawQuality).toBe("blind-draw");

    const ponder = out.fineRoles.find((r) => r.oracleId === "ponder" && r.fineRole === "cantrip");
    expect(ponder?.structuralTraits?.drawQuality).toBe("selection-plus-draw");
    expect(ponder?.structuralTraits?.lookDepth).toBe(3);
    expect(ponder?.structuralTraits?.cardsToHand).toBe(1);
    expect(computeSelectionQualityMultiplier(3, 1)).toBeGreaterThan(
      computeSelectionQualityMultiplier(1, 1),
    );

    const dig = out.fineRoles.find(
      (r) => r.oracleId === "dig-through-time" && r.fineRole === "card-draw",
    );
    expect(dig?.structuralTraits?.drawQuality).toBe("selection-plus-draw");
    expect(dig?.structuralTraits?.lookDepth).toBe(7);
    expect(dig?.structuralTraits?.cardsToHand).toBe(2);
    expect(computeSelectionQualityMultiplier(7, 2)).toBeGreaterThan(1.25);

    const sanctum = out.fineRoles.find(
      (r) => r.oracleId === "jaces-sanctum" && r.fineRole === "card-selection",
    );
    expect(sanctum?.structuralTraits?.drawQuality).toBe("pure-topdeck-selection");
    expect(sanctum?.structuralTraits?.cardsToHand).toBe(0);

    const warstorm = out.fineRoles.find(
      (r) => r.oracleId === "warstorm-surge" && r.fineRole === "spot-removal",
    );
    const swords = out.fineRoles.find(
      (r) => r.oracleId === "swords" && r.fineRole === "spot-removal",
    );
    expect(warstorm?.structuralTraits?.agency).toBe("setup-dependent");
    expect(warstorm?.structuralTraits?.timing).toBe("static-or-triggered");
    expect(swords?.structuralTraits?.agency).toBe("self-contained");
    expect(swords?.structuralTraits?.timing).toBe("instant-speed");
  });

  it("distinguishes all three MTG CR mana-value tiers (non-stack card MV vs on-stack spell MV vs actual mana spent) and deck sensitivities", () => {
    // 1. Room/Split (CR 709.4 = 8; CR 709.3b stack = 3..5; spent = 3)
    const room = computeThreeTierManaValues({
      layout: "split",
      manaValue: 8,
      faceData: [
        {
          manaCost: "{3}{W}{W}",
          typeLine: "Enchantment — Room",
          oracleText: "Permanents are enchantments.",
        },
        { manaCost: "{2}{W}", typeLine: "Enchantment — Room", oracleText: "Put a +1/+1 counter." },
      ],
    });
    expect(room.rulesManaValue).toBe(8);
    expect(room.spellStackManaValue).toBe(3);
    expect(room.spellStackManaValueMax).toBe(5);
    expect(room.effectiveManaSpentFloor).toBe(3);

    // 2. Adventure (CR 715.4 non-stack = 3 front creature ONLY; CR 715.3 stack = 2..3)
    const adventure = computeThreeTierManaValues({
      layout: "adventure",
      manaValue: 3,
      faceData: [
        {
          manaCost: "{2}{R}",
          typeLine: "Creature — Giant",
          oracleText: "Whenever Bonecrusher Giant becomes targeted...",
        },
        {
          manaCost: "{1}{R}",
          typeLine: "Instant — Adventure",
          oracleText: "Stomp deals 2 damage to any target.",
        },
      ],
    });
    expect(adventure.rulesManaValue).toBe(3);
    expect(adventure.spellStackManaValue).toBe(2);
    expect(adventure.spellStackManaValueMax).toBe(3);

    // 3. Delve / Cost Reduction (CR 202.3: stack MV stays 8 -> triggers Up the Beanstalk; mana spent floor = 1)
    const cruise = computeThreeTierManaValues(
      {
        layout: "normal",
        manaValue: 8,
        manaCost: "{7}{U}",
        oracleText: "Delve\nDraw three cards.",
      },
      { situationalMinColoredMana: 1 },
    );
    expect(cruise.rulesManaValue).toBe(8);
    expect(cruise.spellStackManaValue).toBe(8);
    expect(cruise.effectiveManaSpentFloor).toBe(1);

    // 4. Free alt-cost Force of Will (stack MV = 5, actual mana spent floor = 0)
    const fow = computeThreeTierManaValues({
      layout: "normal",
      manaValue: 5,
      manaCost: "{3}{U}{U}",
      oracleText:
        "You may pay 1 life and exile a blue card from your hand rather than pay this spell's mana cost.\nCounter target spell.",
    });
    expect(fow.rulesManaValue).toBe(5);
    expect(fow.spellStackManaValue).toBe(5);
    expect(fow.effectiveManaSpentFloor).toBe(0);
    expect(fow.canCastForZeroManaSpent).toBe(true);

    // 5. Impending (CR 702.176 / 118.9c: alternative cost does NOT change stack MV = 5, spent = 3)
    const overlord = computeThreeTierManaValues({
      layout: "normal",
      manaValue: 5,
      manaCost: "{3}{G}{G}",
      oracleText:
        "Impending 4—{1}{G}{G}\nWhenever Overlord enters or attacks, create a tapped Everywhere land token.",
    });
    expect(overlord.rulesManaValue).toBe(5);
    expect(overlord.spellStackManaValue).toBe(5);
    expect(overlord.effectiveManaSpentFloor).toBe(3);

    // 6. Prototype (CR 718.3b: DOES change stack MV to 3..7, non-stack rules MV = 7)
    const proto = computeThreeTierManaValues({
      layout: "normal",
      manaValue: 7,
      manaCost: "{7}",
      oracleText: "Prototype {1}{B}{B} — 3/3\nMenace, lifelink.",
    });
    expect(proto.rulesManaValue).toBe(7);
    expect(proto.spellStackManaValue).toBe(3);
    expect(proto.spellStackManaValueMax).toBe(7);
    expect(proto.effectiveManaSpentFloor).toBe(3);

    // 7. Deck-level manaValueProfile sensitivity detection across all 3 axes
    const elminster = makeSnapshotCard({
      oracleId: "elminster",
      name: "Elminster",
      zone: "command",
      manaCost: "{3}{W}{U}",
      manaValue: 5,
      typeLine: "Legendary Planeswalker — Elminster",
      oracleText:
        "-3: Exile the top card of your library. Create a number of 1/1 blue Faerie Dragon creature tokens with flying equal to that card's mana value.",
    });
    const beanstalk = makeSnapshotCard({
      oracleId: "beanstalk",
      name: "Up the Beanstalk",
      manaCost: "{1}{G}",
      manaValue: 2,
      typeLine: "Enchantment",
      oracleText: "Whenever you cast a spell with mana value 5 or greater, draw a card.",
    });
    const vortex = makeSnapshotCard({
      oracleId: "vortex",
      name: "Roiling Vortex",
      manaCost: "{1}{R}",
      manaValue: 2,
      typeLine: "Enchantment",
      oracleText:
        "Whenever a player casts a spell, if no mana was spent to cast that spell, Roiling Vortex deals 5 damage to that player.",
    });
    const secretArcade = makeSnapshotCard({
      oracleId: "secret-arcade",
      name: "Secret Arcade // Dusty Parlor",
      layout: "split",
      manaCost: "{3}{W}{W} // {2}{W}",
      manaValue: 8,
      typeLine: "Enchantment — Room // Enchantment — Room",
      faceData: [
        {
          name: "Secret Arcade",
          manaCost: "{3}{W}{W}",
          typeLine: "Enchantment — Room",
          oracleText: "Permanents are enchantments.",
          colors: ["W"],
        },
        {
          name: "Dusty Parlor",
          manaCost: "{2}{W}",
          typeLine: "Enchantment — Room",
          oracleText: "Put a +1/+1 counter.",
          colors: ["W"],
        },
      ],
    });
    const island = makeSnapshotCard({
      oracleId: "island",
      name: "Island",
      quantity: 96,
      manaCost: null,
      manaValue: 0,
      typeLine: "Basic Land — Island",
      producedMana: ["U"],
    });

    const mana = analyzeManaV2(
      makeSnapshot([elminster], [beanstalk, vortex, secretArcade, island]),
      {
        policyVersion: "mana-v2@2.2.0",
        model: "producer-aware",
      },
    );

    expect(mana.manaValueProfile?.caresAboutCardRulesMvOracleIds).toContain("elminster");
    expect(mana.manaValueProfile?.caresAboutSpellStackMvOracleIds).toContain("beanstalk");
    expect(mana.manaValueProfile?.caresAboutManaSpentOracleIds).toContain("vortex");
    expect(mana.manaValueProfile!.averageRulesNonlandMv).toBeGreaterThan(
      mana.manaValueProfile!.averageCastableNonlandMv,
    );
  });
});

it("uses bound v4 instruction effects for reanimation, selection, and optional draw taxes", () => {
  const reanimate = makeCardFact({ oracleId: "r", name: "Return" });
  const select = makeCardFact({ oracleId: "s", name: "Selection" });
  const tax = makeCardFact({ oracleId: "t", name: "Optional" });
  tax.faces[0].oracleText =
    "Whenever an opponent casts a spell, you may draw a card unless that player pays {1}.";
  const mandatory = makeCardFact({ oracleId: "m", name: "Additional cost" });
  mandatory.faces[0].oracleText = "Spells your opponents cast cost {1} more to cast.";
  const { fineRoles } = extractFineRolesV3({
    cardFacts: [reanimate, select, tax, mandatory],
    legacyRoles: [],
    manaProducers: [],
    costReductions: [],
    boundEffects: [
      {
        oracleId: "r",
        definitionId: "r0",
        locator: "/abilities/0/instructions/0",
        effect: "reanimation",
        repeatable: false,
      },
      {
        oracleId: "s",
        definitionId: "s0",
        locator: "/abilities/0/instructions/0",
        effect: "selection",
        repeatable: true,
      },
      {
        oracleId: "s",
        definitionId: "s1",
        locator: "/abilities/1/instructions/0",
        effect: "player-protection",
        repeatable: false,
      },
    ],
  });
  expect(fineRoles.filter((r) => r.oracleId === "r").map((r) => r.fineRole)).toContain(
    "reanimator",
  );
  expect(fineRoles.filter((r) => r.oracleId === "s").map((r) => r.fineRole)).toContain(
    "card-selection",
  );
  expect(fineRoles.filter((r) => r.oracleId === "s").map((r) => r.fineRole)).toContain(
    "protection-evasion",
  );
  expect(fineRoles.filter((r) => r.oracleId === "t").map((r) => r.fineRole)).not.toContain("taxes");
  expect(fineRoles.filter((r) => r.oracleId === "m").map((r) => r.fineRole)).toContain("taxes");
});

describe("role effectiveness policy", () => {
  it("keeps clean removal, broad wipes, hard counters, and multi-object protection distinct", async () => {
    const { evaluateRoleUnits } = await import("../roles/role-effectiveness-policy");
    const units = (
      channel: Parameters<typeof evaluateRoleUnits>[0],
      mana: number,
      scope: number,
      quality: number,
    ) => evaluateRoleUnits(channel, { mana, scope, quality, repeatable: false, instant: true });
    expect(units("spot-removal", 1, 1, 1.2)).toBeGreaterThan(units("spot-removal", 1, 1, 0.55));
    expect(units("board-wipe", 5, 1, 1)).toBeGreaterThan(units("spot-removal", 5, 1, 1));
    expect(units("counterspell", 2, 1, 1)).toBeGreaterThan(units("counterspell", 2, 0.65, 0.7));
    expect(units("protection", 3, 1.5, 1)).toBeGreaterThan(units("protection", 1, 0.65, 1));
  });
  it("preserves tutor scope, recurrence and persistent locks", async () => {
    const { evaluateRoleUnits } = await import("../roles/role-effectiveness-policy");
    const base = { mana: 2, scope: 1, quality: 1, repeatable: false, instant: false };
    expect(evaluateRoleUnits("tutor", base)).toBeGreaterThan(
      evaluateRoleUnits("tutor", { ...base, mana: 4 }),
    );
    expect(evaluateRoleUnits("recursion", { ...base, repeatable: true })).toBeGreaterThan(
      evaluateRoleUnits("recursion", base),
    );
    expect(evaluateRoleUnits("stax", base)).toBe(
      evaluateRoleUnits("stax", { ...base, instant: true }),
    );
    expect(evaluateRoleUnits("hand-replenishment", { ...base, quality: 0 })).toBe(0);
  });
});
