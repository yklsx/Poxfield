import { describe, expect, it } from "vitest";
import { createWorkflowContentHash } from "@/lib/workflow/content-hash";
import { createSemanticArtifactHash } from "@/lib/workflow/semantic-cache";
import { collectIntrinsicFacts } from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import {
  analyzeManaV2,
  classifyFastManaLand,
  detectSelfCostReduction,
  getCurveDisplayCost,
  getEffectiveCastableCost,
  isAlwaysTappedLandCard,
  isTrueFastManaProducer,
} from "../../01-basic-analysis/mana-v2";
import { classifyDeckArchetypeV2 } from "../../02-advanced-analysis/archetype-classifier-v2";
import { extractBasicStageV2 } from "../../01-basic-analysis/basic-v2";
import { buildMechanismsV2 } from "../../02-advanced-analysis/synergies/mechanism-engine-v2";
import {
  FEASIBILITY_POLICY_V1,
  computeDeckWinLineReachability,
  isFreeAlternativeCostCard,
  runReviewEvaluationWorkflowV2,
  type ReachabilityRouteInput,
} from "../index";
import { buildValidReviewPackage, createModule3Fixture } from "./test-fixtures";
import {
  REPORT_POLICY_V2,
  composePlayerReportV2,
  hypergeometricTwoGroupsAtLeast,
  normalizeComboStepPrintedCosts,
  renderReportMarkdownV2,
} from "../../04-report";
import type { ResolvedDeckSnapshot, SnapshotCard } from "@/lib/workflow/contracts";

function makeSnapshotCard(
  overrides: Partial<SnapshotCard> & { oracleId: string; name: string },
): SnapshotCard {
  const manaCost = overrides.manaCost !== undefined ? overrides.manaCost : "{1}";
  const manaValue = overrides.manaValue ?? 1;
  const typeLine = overrides.typeLine ?? "Sorcery";
  const oracleText = overrides.oracleText ?? "";
  const colors = overrides.colors ?? ["R"];
  return {
    quantity: 1,
    zone: "main",
    layout: "normal",
    manaCost,
    manaValue,
    typeLine,
    oracleText,
    power: null,
    toughness: null,
    loyalty: null,
    colorIdentity: ["R"],
    colors,
    producedMana: [],
    keywords: [],
    legalities: { commander: "legal" },
    faceData: [
      {
        name: overrides.name,
        manaCost,
        typeLine,
        oracleText,
        colors,
        power: null,
        toughness: null,
        loyalty: null,
      },
    ],
    ...overrides,
  };
}

function makeMinimalDeckSnapshot(extraCards: SnapshotCard[]): ResolvedDeckSnapshot {
  const commander = makeSnapshotCard({
    oracleId: "cmd-test-0001",
    name: "Test Red-Green Commander",
    zone: "command",
    manaCost: "{2}{R}{G}",
    manaValue: 4,
    typeLine: "Legendary Creature — Elemental",
    colorIdentity: ["R", "G"],
    colors: ["R", "G"],
  });
  const mountain = makeSnapshotCard({
    oracleId: "land-mountain-0001",
    name: "Mountain",
    quantity: 20,
    manaCost: null,
    manaValue: 0,
    typeLine: "Basic Land — Mountain",
    oracleText: "({T}: Add {R}.)",
    colorIdentity: ["R"],
    colors: [],
    producedMana: ["R"],
  });
  const forest = makeSnapshotCard({
    oracleId: "land-forest-0001",
    name: "Forest",
    quantity: 18,
    manaCost: null,
    manaValue: 0,
    typeLine: "Basic Land — Forest",
    oracleText: "({T}: Add {G}.)",
    colorIdentity: ["G"],
    colors: [],
    producedMana: ["G"],
  });
  const extraCount = extraCards.reduce((s, c) => s + c.quantity, 0);
  const fillerCount = Math.max(1, 99 - 38 - extraCount);
  const filler = makeSnapshotCard({
    oracleId: "filler-spell-0001",
    name: "Generic Filler Spell",
    quantity: fillerCount,
    manaCost: "{1}{G}",
    manaValue: 2,
    typeLine: "Sorcery",
    oracleText: "Draw a card.",
    colorIdentity: ["G"],
    colors: ["G"],
  });
  return {
    snapshotId: "snap-pilot-regression",
    name: "Pilot Regression Test Deck",
    contentHash: "a".repeat(64),
    cardDataVersion: "test-data-v1",
    policyVersion: "1.0.0",
    dataVersions: { cardData: "test-data-v1" },
    source: { kind: "text", reference: "pilot-regression-test" },
    createdAt: "2026-11-29T00:00:00+08:00",
    commanders: [commander],
    mainboard: [mountain, forest, ...extraCards, filler],
  };
}

describe("Pilot review regression tests (Tracks 1–5 & general rules)", () => {
  it("Track 4: analyzes Blasphemous Act and controller-only self-cost-reduction spells across board scenarios preserving colored floors", () => {
    const blasph = makeSnapshotCard({
      oracleId: "card-blasphemous-act",
      name: "Blasphemous Act",
      manaCost: "{8}{R}",
      manaValue: 9,
      typeLine: "Sorcery",
      oracleText:
        "This spell costs {1} less to cast for each creature on the battlefield.\nBlasphemous Act deals 13 damage to each creature.",
      colorIdentity: ["R"],
      colors: ["R"],
    });
    const controllerOnly = makeSnapshotCard({
      oracleId: "card-controller-discount",
      name: "Ghalta-Style Creature",
      manaCost: "{10}{G}{G}",
      manaValue: 12,
      typeLine: "Creature — Dinosaur",
      oracleText: "This spell costs {1} less to cast for each creature you control.",
      colorIdentity: ["G"],
      colors: ["G"],
    });
    const snap = makeMinimalDeckSnapshot([blasph, controllerOnly]);
    const mana = analyzeManaV2(snap, { policyVersion: "mana-v2@1", model: "producer-aware" });

    const bRow = mana.cards.find((c) => c.oracleId === "card-blasphemous-act");
    expect(bRow).toBeDefined();
    expect(bRow!.situationalCost).toBeDefined();
    expect(bRow!.situationalCost!.scope).toBe("all-players");
    expect(bRow!.situationalCost!.printedManaValue).toBe(9);
    expect(bRow!.situationalCost!.minColoredMana).toBe(1);

    // Empty board preserves printed cost {8}{R}; crowded board drops to {R} (never 0) with high probability!
    const emptyEx = bRow!.situationalCost!.examples[0];
    const crowdedEx = bRow!.situationalCost!.examples[bRow!.situationalCost!.examples.length - 1];
    expect(emptyEx.assumedUnits).toBe(0);
    expect(emptyEx.effectiveManaValue).toBe(9);
    expect(emptyEx.effectiveManaCostLabel).toBe("{8}{R}");
    expect(crowdedEx.effectiveManaValue).toBe(1);
    expect(crowdedEx.effectiveManaCostLabel).toBe("{R}");
    expect(crowdedEx.producerAwareProbability).toBeGreaterThan(0.8);

    // Controller-only reduction is distinguished from all-players scope and preserves {G}{G} floor!
    const cRow = mana.cards.find((c) => c.oracleId === "card-controller-discount");
    expect(cRow!.situationalCost).toBeDefined();
    expect(cRow!.situationalCost!.scope).toBe("controller");
    expect(cRow!.situationalCost!.minColoredMana).toBe(2);
    const cCrowded = cRow!.situationalCost!.examples[cRow!.situationalCost!.examples.length - 1];
    expect(cCrowded.effectiveManaValue).toBeGreaterThanOrEqual(2);
  });

  it("Track 2: whole-deck winning-line reachability obeys idempotence, interchangeable gain, shared bottleneck sensitivity, and exact bounds", () => {
    const { basic, advanced } = createModule3Fixture({ includeCombo: true });
    const alpha = basic.cardFacts.find((f) => f.name === "Combo Piece Alpha")!.oracleId;
    const beta = basic.cardFacts.find((f) => f.name === "Combo Piece Beta")!.oracleId;
    const gamma = basic.cardFacts.find((f) => f.name === "Combo Piece Gamma")!.oracleId;
    const ench1 = basic.cardFacts.find((f) => f.name === "Cheap Enchantment One")!.oracleId;

    const baseRoute: ReachabilityRouteInput = {
      routeId: "route-base",
      components: [alpha, beta],
      templatePools: [],
      manaThreshold: 5,
      requiredZones: [],
      outletCategory: "direct-win",
    };

    // 1. Single route baseline
    const single = computeDeckWinLineReachability({
      basic,
      advanced,
      policy: FEASIBILITY_POLICY_V1,
      verifiedRoutes: [baseRoute],
      rejectedAntiClusterHashes: new Set(),
      extraDrawPerTurn: 0.2,
      graveyardSupplied: true,
    });

    // 2. Duplicate route -> EXACT 0 change (idempotence; never naive summation!)
    const duplicated = computeDeckWinLineReachability({
      basic,
      advanced,
      policy: FEASIBILITY_POLICY_V1,
      verifiedRoutes: [baseRoute, { ...baseRoute, routeId: "route-duplicate" }],
      rejectedAntiClusterHashes: new Set(),
      extraDrawPerTurn: 0.2,
      graveyardSupplied: true,
    });
    expect(duplicated.uniqueVerifiedRouteCount).toBe(1);
    expect(duplicated.mergedFamilyCount).toBe(1);
    for (let i = 0; i < single.timeline.length; i += 1) {
      expect(duplicated.timeline[i].winConvertedEstimate).toBe(
        single.timeline[i].winConvertedEstimate,
      );
      expect(duplicated.timeline[i].winConvertedUpperBound).toBe(
        single.timeline[i].winConvertedUpperBound,
      );
    }

    // 3. Adding genuinely interchangeable partner (Alpha + Gamma alongside Alpha + Beta) -> merges into 1 family & strictly increases reachability!
    const withInterchangeable = computeDeckWinLineReachability({
      basic,
      advanced,
      policy: FEASIBILITY_POLICY_V1,
      verifiedRoutes: [
        baseRoute,
        {
          routeId: "route-alt-partner",
          components: [alpha, gamma],
          templatePools: [],
          manaThreshold: 5,
          requiredZones: [],
          outletCategory: "direct-win",
        },
      ],
      rejectedAntiClusterHashes: new Set(),
      extraDrawPerTurn: 0.2,
      graveyardSupplied: true,
    });
    expect(withInterchangeable.mergedFamilyCount).toBe(1);
    expect(withInterchangeable.families[0].coreOracleIds).toEqual([alpha]);
    expect(withInterchangeable.families[0].interchangeableSlotGroups.length).toBe(1);
    const t7Single = single.timeline.find((p) => p.turn === 7)!.winConvertedEstimate;
    const t7Interchangeable = withInterchangeable.timeline.find(
      (p) => p.turn === 7,
    )!.winConvertedEstimate;
    expect(t7Interchangeable).toBeGreaterThan(t7Single);

    // 4. Multiple distinct families with shared bottleneck -> bounds strictly ordered (0 <= lower <= est <= upper <= 1)
    const multiFamily = computeDeckWinLineReachability({
      basic,
      advanced,
      policy: FEASIBILITY_POLICY_V1,
      verifiedRoutes: [
        baseRoute,
        {
          routeId: "route-family-2",
          components: [alpha, gamma, ench1],
          templatePools: [],
          manaThreshold: 5,
          requiredZones: [],
          outletCategory: "direct-win",
        },
      ],
      rejectedAntiClusterHashes: new Set(),
      extraDrawPerTurn: 0.2,
      graveyardSupplied: true,
    });
    expect(multiFamily.sharedBottleneckOracleIds).toContain(alpha);
    for (const pt of multiFamily.timeline) {
      expect(pt.winConvertedLowerBound).toBeGreaterThanOrEqual(0);
      expect(pt.winConvertedEstimate).toBeGreaterThanOrEqual(pt.winConvertedLowerBound - 1e-4);
      expect(pt.winConvertedUpperBound).toBeGreaterThanOrEqual(pt.winConvertedEstimate - 1e-4);
      expect(pt.winConvertedUpperBound).toBeLessThanOrEqual(1);
    }

    // 5. Removing shared bottleneck (filtering out routes requiring alpha) severs ALL dependent lines simultaneously -> 0%
    const withoutBottleneck = computeDeckWinLineReachability({
      basic,
      advanced,
      policy: FEASIBILITY_POLICY_V1,
      verifiedRoutes: [],
      rejectedAntiClusterHashes: new Set(),
      extraDrawPerTurn: 0.2,
      graveyardSupplied: true,
    });
    expect(withoutBottleneck.uniqueVerifiedRouteCount).toBe(0);
    expect(withoutBottleneck.timeline.every((pt) => pt.winConvertedEstimate === 0)).toBe(true);
  });

  it("Track 1 & Track 5: blocks opponent-dependent unresolved combos from active/Bracket promotion and removes standalone T6 Board Presence table", async () => {
    const { basic, advanced } = createModule3Fixture({
      includeCombo: true,
      includeGameChanger: false,
    });
    // Convert the fixture combo assessment to unresolved with an opponent-controlled prerequisite (like Jeska's Will + Reiterate)
    const targetAssessment = advanced.knownCombos.assessments[0];
    targetAssessment.verdict = "unresolved";
    targetAssessment.gapSeverity = "resolvable-in-module3";
    targetAssessment.gaps = [
      "Opponent-dependent prerequisite: requires an opponent to have at least 7 cards in hand to loop net-positive red mana.",
    ];

    const reviewPackage = buildValidReviewPackage(basic, advanced);
    const { handoff: m3 } = await runReviewEvaluationWorkflowV2({ basic, advanced, reviewPackage });

    // D-14 must NOT promote opponent-dependent unresolved combo to active; R-42 must NOT fire two-card-combo trigger!
    const comboFeas = m3.internal.jointFeasibility.comboFeasibilities[0];
    expect(comboFeas.comboDisposition).toBe("unresolved-condition");
    expect(comboFeas.status).toBe("inactive");
    expect(comboFeas.unresolvedGaps?.[0]).toContain("opponent to have at least 7 cards");
    expect(m3.publicSummary.bracketAssessment.activeTwoCardComboCount).toBe(0);
    expect(
      m3.publicSummary.bracketAssessment.hits.some((h) => h.rule.startsWith("two-card-combo")),
    ).toBe(false);

    // M4 report surfaces it clearly under Unresolved External Combos, omits standalone T6 Board Presence table, and leaks zero internal tokens!
    const report = composePlayerReportV2({
      basic,
      advanced,
      reviewHandoff: m3,
      policy: REPORT_POLICY_V2,
    });
    expect(report.mechanismsAndCombos.confirmedCombos.length).toBe(0);
    expect(report.mechanismsAndCombos.infeasibleOrExcludedCombos.length).toBe(1);
    expect(report.mechanismsAndCombos.infeasibleOrExcludedCombos[0].exclusionReason).toBe(
      "unresolved-condition",
    );

    const md = renderReportMarkdownV2(report);
    expect(md).toContain("### Unresolved External / Opponent-Dependent Combos");
    expect(md).toContain("opponent to have at least 7 cards");
    expect(md).not.toContain("### Expected Turn-6 Board Presence Templates");
    expect(md).not.toContain("FinalLedgerV2@1");
    expect(md).not.toContain("comboFeasibilities");
    expect(md).not.toContain("agent-simulated-review");
    expect(md).not.toContain("productionPublished");
  });

  it("distinguishes true self-free alternative-cost spells from cards that cast OTHER spells without paying mana", () => {
    const forceOfWill = {
      faces: [
        {
          oracleText:
            "You may pay 1 life and exile a blue card from your hand rather than pay this spell's mana cost.\nCounter target spell.",
        },
      ],
    };
    const fierceGuardianship = {
      faces: [
        {
          oracleText:
            "If you control a commander, you may cast this spell without paying its mana cost.\nCounter target noncreature spell.",
        },
      ],
    };
    const mizzixMastery = {
      faces: [
        {
          oracleText:
            "Exile target card that's an instant or sorcery from your graveyard. For each card exiled this way, copy it, and you may cast the copy without paying its mana cost.",
        },
      ],
    };
    const mindsDesire = {
      faces: [
        {
          oracleText:
            "Shuffle your library. Then exile the top card of your library. Until end of turn, you may play it without paying its mana cost.\nStorm",
        },
      ],
    };
    const spellweaverHelix = {
      faces: [
        {
          oracleText:
            "Whenever a player casts a card, if it has the same name as one of the exiled cards, you may copy the other. If you do, you may cast the copy without paying its mana cost.",
        },
      ],
    };

    expect(isFreeAlternativeCostCard(forceOfWill)).toBe(true);
    expect(isFreeAlternativeCostCard(fierceGuardianship)).toBe(true);
    expect(isFreeAlternativeCostCard(mizzixMastery)).toBe(false);
    expect(isFreeAlternativeCostCard(mindsDesire)).toBe(false);
    expect(isFreeAlternativeCostCard(spellweaverHelix)).toBe(false);
  });

  it("Group 2 (D-12): models split/Room single-door CR 709.3a MV, Aftermath front-only counterexample, Impending, X-spell floors, and granted-vs-innate Convoke", () => {
    const roomSplit = makeSnapshotCard({
      oracleId: "room-funeral",
      name: "Funeral Room // Awakening Hall",
      layout: "split",
      manaCost: "{2}{B} // {6}{B}{B}",
      manaValue: 11,
      typeLine: "Enchantment — Room // Enchantment — Room",
      colors: ["B"],
      colorIdentity: ["B"],
      faceData: [
        {
          name: "Funeral Room",
          manaCost: "{2}{B}",
          typeLine: "Enchantment — Room",
          oracleText:
            "Whenever a creature you control dies, each opponent loses 1 life and you gain 1 life.",
          colors: ["B"],
          power: null,
          toughness: null,
          loyalty: null,
        },
        {
          name: "Awakening Hall",
          manaCost: "{6}{B}{B}",
          typeLine: "Enchantment — Room",
          oracleText:
            "When you unlock this door, return all creature cards from your graveyard to the battlefield.",
          colors: ["B"],
          power: null,
          toughness: null,
          loyalty: null,
        },
      ],
    });
    const aftermathSplit = makeSnapshotCard({
      oracleId: "aftermath-commit",
      name: "Commit // Memory",
      layout: "split",
      manaCost: "{3}{U} // {1}{U}",
      manaValue: 6,
      typeLine: "Instant // Sorcery",
      colors: ["U"],
      colorIdentity: ["U"],
      faceData: [
        {
          name: "Commit",
          manaCost: "{3}{U}",
          typeLine: "Instant",
          oracleText:
            "Put target spell or nonland permanent into its owner's library second from the top.",
          colors: ["U"],
          power: null,
          toughness: null,
          loyalty: null,
        },
        {
          name: "Memory",
          manaCost: "{1}{U}",
          typeLine: "Sorcery",
          oracleText:
            "Aftermath (Cast this spell only from your graveyard. Then exile it.)\nEach player shuffles their hand and graveyard into their library, then draws seven cards.",
          colors: ["U"],
          power: null,
          toughness: null,
          loyalty: null,
        },
      ],
    });
    const impendingCreature = makeSnapshotCard({
      oracleId: "overlord-haunt",
      name: "Overlord of the Hauntwoods",
      manaCost: "{3}{G}{G}",
      manaValue: 5,
      typeLine: "Enchantment Creature — Avatar Horror",
      oracleText:
        "Impending 4—{1}{G}{G}\nWhenever this permanent enters or attacks, create a tapped colorless land token named Everywhere that is every basic land type.",
      colors: ["G"],
      colorIdentity: ["G"],
    });
    const xSpellNeedingPositiveX = makeSnapshotCard({
      oracleId: "finale-promise",
      name: "Finale of Promise",
      manaCost: "{X}{R}{R}",
      manaValue: 2,
      typeLine: "Sorcery",
      oracleText:
        "You may cast up to one target instant card and/or up to one target sorcery card from your graveyard each with mana value X or less without paying their mana costs.",
      colors: ["R"],
      colorIdentity: ["R"],
    });
    const xSpellZeroValid = makeSnapshotCard({
      oracleId: "chalice-void",
      name: "Chalice of the Void",
      manaCost: "{X}{X}",
      manaValue: 0,
      typeLine: "Artifact",
      oracleText:
        "Chalice of the Void enters with X charge counters on it.\nWhenever a player casts a spell with mana value equal to the number of charge counters on Chalice of the Void, counter that spell.",
      colors: [],
      colorIdentity: [],
    });
    const grantedConvokeRoom = makeSnapshotCard({
      oracleId: "dazzling-theater",
      name: "Dazzling Theater // Prop Room",
      layout: "split",
      manaCost: "{3}{W} // {2}{W}",
      manaValue: 7,
      typeLine: "Enchantment — Room // Enchantment — Room",
      oracleText: "Creature spells you cast have convoke.",
      colors: ["W"],
      colorIdentity: ["W"],
      faceData: [
        {
          name: "Dazzling Theater",
          manaCost: "{3}{W}",
          typeLine: "Enchantment — Room",
          oracleText: "Creature spells you cast have convoke.",
          colors: ["W"],
          power: null,
          toughness: null,
          loyalty: null,
        },
        {
          name: "Prop Room",
          manaCost: "{2}{W}",
          typeLine: "Enchantment — Room",
          oracleText: "Untap each creature you control during each other player's untap step.",
          colors: ["W"],
          power: null,
          toughness: null,
          loyalty: null,
        },
      ],
    });
    const innateConvokeSpell = makeSnapshotCard({
      oracleId: "chord-calling",
      name: "Chord of Calling",
      manaCost: "{X}{G}{G}{G}",
      manaValue: 3,
      typeLine: "Instant",
      oracleText:
        "Convoke\nSearch your library for a creature card with mana value X or less, put it onto the battlefield, then shuffle.",
      keywords: ["Convoke"],
      colors: ["G"],
      colorIdentity: ["G"],
    });
    const innateConvokeGeneric = makeSnapshotCard({
      oracleId: "stoke-flames",
      name: "Stoke the Flames",
      manaCost: "{2}{R}{R}",
      manaValue: 4,
      typeLine: "Instant",
      oracleText: "Convoke\nStoke the Flames deals 4 damage to any target.",
      keywords: ["Convoke"],
      colors: ["R"],
      colorIdentity: ["R"],
    });

    // CR 709.3a single-door vs Aftermath counterexample
    expect(getEffectiveCastableCost(roomSplit)).toEqual({
      manaCost: "{2}{B}",
      manaValue: 3,
      source: "split-cheapest-face",
    });
    expect(getEffectiveCastableCost(aftermathSplit)).toEqual({
      manaCost: "{3}{U}",
      manaValue: 4,
      source: "split-cheapest-face",
    });
    // Impending cast cost
    expect(getEffectiveCastableCost(impendingCreature)).toEqual({
      manaCost: "{1}{G}{G}",
      manaValue: 3,
      source: "impending",
    });
    // X-spell floor (Finale of Promise X>=1 -> MV 3) vs Chalice of the Void (X=0 valid -> MV 0)
    expect(
      getEffectiveCastableCost(xSpellNeedingPositiveX, { minInstantOrSorceryMv: 1 }).manaValue,
    ).toBe(3);
    expect(getEffectiveCastableCost(xSpellZeroValid).manaValue).toBe(0);
    // Granted convoke to other spells (Dazzling Theater) is NOT self-cost-reduction; innate Convoke IS!
    expect(detectSelfCostReduction(grantedConvokeRoom)).toBeNull();
    expect(detectSelfCostReduction(innateConvokeGeneric)).not.toBeNull();
    expect(innateConvokeSpell.keywords).toContain("Convoke");

    // Verify singular grammar ("1 qualifying permanent you control", never "1 qualifying permanents")
    const manaSnap: ResolvedDeckSnapshot = {
      snapshotId: "snapshot:group2",
      contentHash: "b".repeat(64),
      cardDataVersion: "test-card-data@1",
      policyVersion: "1.0.0",
      dataVersions: { cardData: "test-card-data@1" },
      source: { kind: "text", reference: "group2-d12-test" },
      createdAt: "2026-11-30T00:00:00Z",
      name: "Group 2 D-12 Test",
      commanders: [
        makeSnapshotCard({
          oracleId: "cmd-5c",
          name: "Five-Color Cmd",
          zone: "command",
          manaCost: "{W}{U}{B}{R}{G}",
          manaValue: 5,
          typeLine: "Legendary Creature — Human",
          colors: ["W", "U", "B", "R", "G"],
          colorIdentity: ["W", "U", "B", "R", "G"],
        }),
      ],
      mainboard: [
        roomSplit,
        grantedConvokeRoom,
        innateConvokeGeneric,
        xSpellNeedingPositiveX,
        makeSnapshotCard({
          oracleId: "bolt-1mv",
          name: "Lightning Bolt",
          manaCost: "{R}",
          manaValue: 1,
          typeLine: "Instant",
          oracleText: "Lightning Bolt deals 3 damage to any target.",
          colors: ["R"],
          colorIdentity: ["R"],
        }),
        makeSnapshotCard({
          oracleId: "land-terramorphic",
          name: "Terramorphic Expanse",
          manaCost: null,
          manaValue: 0,
          typeLine: "Land",
          oracleText:
            "{T}, Sacrifice Terramorphic Expanse: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.",
          colors: [],
          colorIdentity: [],
          producedMana: [],
        }),
        makeSnapshotCard({
          oracleId: "land-forest",
          name: "Forest",
          quantity: 93,
          manaCost: null,
          manaValue: 0,
          typeLine: "Basic Land — Forest",
          oracleText: "({T}: Add {G}.)",
          colors: [],
          colorIdentity: ["G"],
          producedMana: ["G"],
        }),
      ],
    };
    const manaRes = analyzeManaV2(manaSnap, {
      policyVersion: "mana-v2@2.1.0",
      model: "producer-aware",
    });
    const roomRow = manaRes.cards.find((c) => c.oracleId === "room-funeral")!;
    const theaterRow = manaRes.cards.find((c) => c.oracleId === "dazzling-theater")!;
    const stokeRow = manaRes.cards.find((c) => c.oracleId === "stoke-flames")!;
    const finaleRow = manaRes.cards.find((c) => c.oracleId === "finale-promise")!;
    expect(roomRow.targetTurn).toBe(3); // NOT 11!
    expect(theaterRow.targetTurn).toBe(3); // Prop Room {2}{W} = 3, NOT 7!
    expect(theaterRow.situationalCost).toBeUndefined();
    expect(finaleRow.targetTurn).toBe(3); // X>=1 (Lightning Bolt MV 1 -> 2+1=3), NOT 2!
    expect(
      stokeRow.situationalCost?.examples.some((ex) =>
        ex.label.includes("1 qualifying permanent you control"),
      ),
    ).toBe(true);
    expect(
      stokeRow.situationalCost?.examples.some((ex) => ex.label.includes("1 qualifying permanents")),
    ).toBe(false);
    // Unified Always-Tapped Land check (Terramorphic Expanse matches both D-12 count and helper)
    expect(manaRes.quantities.alwaysTappedLands).toBe(1);
    expect(isAlwaysTappedLandCard(manaSnap.mainboard[5])).toBe(true);
    expect(isAlwaysTappedLandCard(manaSnap.mainboard[6])).toBe(false);
  });

  it("Group 4 (R-42 & D-14): excludes additional combat phases from extra-turn Bracket floor, separates incomplete mandatory loops from opponent-dependent combos, and flags extreme low-land screw", async () => {
    // 1. Additional combat phase (Fear of Missing Out) even with S-20 operation="extra-turn" must NOT fire R-42 extra-turn!
    const { basic, advanced } = createModule3Fixture({
      includeCombo: false,
      includeGameChanger: false,
      includeExtraTurn: false,
    });
    const combatCard = basic.cardFacts[2];
    combatCard.name = "Fear of Missing Out";
    combatCard.faces[0].oracleText =
      "Delirium — Whenever this creature attacks for the first time each turn, if there are four or more card types among cards in your graveyard, untap target creature. After this phase, there is an additional combat phase.";
    const combatCap = basic.intrinsicCapabilities.cards.find(
      (c) => c.oracleId === combatCard.oracleId,
    )!;
    (combatCap.profile as { abilities: unknown[] }).abilities = [
      {
        abilityKey: "a0",
        origin: { faceIndex: 0, lineIndexes: [0] },
        kind: "triggered",
        functionScope: { kind: "battlefield" },
        ruleNumbers: ["500.8"],
        events: [
          {
            kind: "attack",
            statement: "Whenever this creature attacks for the first time each turn.",
            queryKeys: [],
          },
        ],
        instructions: [
          {
            clauseKey: "c0",
            operation: "extra-turn",
            statement:
              "After this phase, there is an additional combat phase (one additional combat phase added to the current turn, rule 500.8).",
            queryKeys: [],
            duration: "instantaneous",
          },
        ],
        queries: [],
        conditions: [],
      },
    ];
    advanced.basicHandoffHash = createWorkflowContentHash(basic);
    const { handoff: m3Combat } = await runReviewEvaluationWorkflowV2({
      basic,
      advanced,
      reviewPackage: buildValidReviewPackage(basic, advanced),
    });
    expect(m3Combat.publicSummary.bracketAssessment.hits.some((h) => h.rule === "extra-turn")).toBe(
      false,
    );
    expect(m3Combat.publicSummary.bracketAssessment.floorBracket).toBe(1);

    // Look-alike positive counterexample: genuine extra turn ("Take an extra turn after this one.") MUST fire Floor >= 2!
    const { basic: basicEt, advanced: advEt } = createModule3Fixture({
      includeCombo: false,
      includeGameChanger: false,
      includeExtraTurn: true,
    });
    const { handoff: m3Et } = await runReviewEvaluationWorkflowV2({
      basic: basicEt,
      advanced: advEt,
      reviewPackage: buildValidReviewPackage(basicEt, advEt),
    });
    expect(m3Et.publicSummary.bracketAssessment.hits.some((h) => h.rule === "extra-turn")).toBe(
      true,
    );
    expect(m3Et.publicSummary.bracketAssessment.floorBracket).toBeGreaterThanOrEqual(2);

    // 2. Incomplete mandatory loop (like Ghostly Dancers + Secret Arcade) vs Opponent-dependent combo
    const { basic: basicLoop, advanced: advLoop } = createModule3Fixture({
      includeCombo: true,
      includeCandidateLoop: true,
      includeGameChanger: false,
    });
    advLoop.knownCombos.assessments[0].verdict = "unresolved";
    advLoop.knownCombos.assessments[0].gapSeverity = "resolvable-in-module3";
    advLoop.knownCombos.assessments[0].gaps = [
      "Mandatory infinite loop: forces an unstoppable trigger loop that ends the game in a draw under CR 104.4b and CR 729.4 unless interrupted.",
      "External prerequisite required: needs an additional loop-breaker or stack-speed payoff.",
    ];
    // Also simulate 21-land extreme land-screw deck with Mox Diamond
    basicLoop.manaAnalysis.quantities.totalLandSources = 21;
    basicLoop.manaAnalysis.quantities.frontLandCount = 19;
    basicLoop.manaAnalysis.quantities.mdfcBackLandCount = 2;
    basicLoop.manaAnalysis.landDrops[3].probability = 0.177;
    basicLoop.cardFacts[3].name = "Mox Diamond";
    basicLoop.cardFacts[3].faces[0].oracleText =
      "If Mox Diamond would enter, you may discard a land card instead.";
    advLoop.basicHandoffHash = createWorkflowContentHash(basicLoop);

    const loopCandidateItemId = `review:candidate-loop:${advLoop.mechanisms.candidateLoops[0].loopId.slice(-16)}`;
    const reviewPkgLoop = buildValidReviewPackage(basicLoop, advLoop, {
      verdictOverride: { [loopCandidateItemId]: "rejected" },
    });
    const { handoff: m3Loop } = await runReviewEvaluationWorkflowV2({
      basic: basicLoop,
      advanced: advLoop,
      reviewPackage: reviewPkgLoop,
    });
    const loopFeas = m3Loop.internal.jointFeasibility.comboFeasibilities[0];
    expect(loopFeas.comboDisposition).toBe("unresolved-condition");
    expect(loopFeas.resolutionNote).toContain("Incomplete mandatory loop");
    expect(loopFeas.resolutionNote).not.toContain("Depends on opponent-controlled");
    // Extreme 21-land (no fast mana) warning must fire critical mana-bottleneck and mention Mox Diamond friction
    const lowLandDiag = m3Loop.internal.jointFeasibility.diagnostics.find((d) =>
      /mana-screw risk/i.test(d.title),
    );
    expect(lowLandDiag).toBeDefined();
    expect(lowLandDiag?.severity).toBe("critical");
    expect(lowLandDiag?.summary).toContain("Mox Diamond");

    // 3. Group 5 (M4): clean player Markdown (zero raw enum slugs / SHA / pipeline jargon), Qty column, accurate loop heading, and rejected loop filtering
    const reportLoop = composePlayerReportV2({
      basic: basicLoop,
      advanced: advLoop,
      reviewHandoff: m3Loop,
      policy: REPORT_POLICY_V2,
    });
    expect(reportLoop.mechanismsAndCombos.unverifiedCandidateLoops.length).toBe(0);
    const mdLoop = renderReportMarkdownV2(reportLoop);
    expect(mdLoop).toContain("### Incomplete / Conditional Mandatory Loop Combos");
    expect(mdLoop).not.toContain("### Unresolved External / Opponent-Dependent Combos");
    expect(mdLoop).toContain("| Card | Zone | Qty | Cost | MV |");
    expect(mdLoop).not.toContain("`full-evaluation`");
    expect(mdLoop).not.toContain("Snapshot: `snapshot:");
    expect(mdLoop).not.toContain("Review Audit Coverage:");
    expect(mdLoop).not.toContain("were not projected into structured features");
    expect(mdLoop).not.toContain("[`improve-consistency`]");
  });

  it("Group 1 & Group 3 (B-01 & S-21): verifies Ward exclusion, Room non-recursion, impulse draw, life-loss polarity, cost-reducer hub direction, Vexing Bauble isolation, and zero self-loops", () => {
    const { basic } = createModule3Fixture({ includeCombo: false, includeGameChanger: false });
    // Inject synthetic Ward (not counterspell), Room split reminder (not recursion), and Impulse draw (card-advantage)
    const mkLine = (
      oracleId: string,
      lineIndex: number,
      text: string,
      kind: "triggered" | "static",
    ) => ({
      lineIndex,
      text,
      kind,
      evidence: {
        evidenceId: `ev-${oracleId}-l${lineIndex}`,
        sourceType: "oracle_text" as const,
        sourceId: oracleId,
        locator: `face[0].oracleText#line:${lineIndex + 1}`,
        relation: "supports" as const,
        excerpt: text,
      },
    });
    const wardFact = basic.cardFacts[2];
    wardFact.name = "Ward Guide";
    wardFact.faces[0].oracleText =
      "Ward {2}\nAt the beginning of your upkeep, each player draws two cards.";
    wardFact.faces[0].abilityLines = [
      mkLine(wardFact.oracleId, 0, "Ward {2}", "triggered"),
      mkLine(
        wardFact.oracleId,
        1,
        "At the beginning of your upkeep, each player draws two cards.",
        "triggered",
      ),
    ];
    const wardCap = basic.intrinsicCapabilities.cards.find(
      (c) => c.oracleId === wardFact.oracleId,
    )!;
    (wardCap.profile as { abilities: unknown[] }).abilities = [
      {
        abilityKey: "a0",
        origin: { faceIndex: 0, lineIndexes: [0] },
        kind: "triggered",
        functionScope: { kind: "zones", zones: ["battlefield"] },
        ruleNumbers: ["702.21a"],
        events: [
          {
            kind: "becomes-target",
            statement:
              "Whenever this permanent becomes the target of a spell or ability an opponent controls",
            queryKeys: ["q0", "q1"],
          },
        ],
        instructions: [
          {
            clauseKey: "c0",
            operation: "counter",
            statement: "Counter that spell or ability unless that player pays {2}.",
            queryKeys: ["q1"],
            duration: "instantaneous",
          },
        ],
        queries: [
          {
            queryKey: "q0",
            kind: "objects",
            perspective: "you",
            relation: "controlled-by",
            location: { kind: "zone", zone: "battlefield" },
            selection: "source",
            qualifier: null,
          },
          {
            queryKey: "q1",
            kind: "objects",
            perspective: "opponent",
            relation: "controlled-by",
            location: { kind: "zone", zone: "stack" },
            selection: "event-object",
            qualifier: null,
          },
        ],
        conditions: [],
      },
    ];

    const roomFact = basic.cardFacts[3];
    roomFact.name = "Test Room // Other Door";
    roomFact.layout = "split";
    roomFact.faces[0].subtypes = ["Room"];
    roomFact.faces[0].oracleText =
      "When you unlock this door, exile the top two cards of your library. You may play them until the end of your next turn.\nRoom casting rule.";
    roomFact.faces[0].abilityLines = [
      mkLine(
        roomFact.oracleId,
        0,
        "When you unlock this door, exile the top two cards of your library. You may play them until the end of your next turn.",
        "triggered",
      ),
      mkLine(roomFact.oracleId, 1, "Room casting rule.", "static"),
    ];
    const roomCap = basic.intrinsicCapabilities.cards.find(
      (c) => c.oracleId === roomFact.oracleId,
    )!;
    (roomCap.profile as { abilities: unknown[] }).abilities = [
      {
        abilityKey: "a0",
        origin: { faceIndex: 0, lineIndexes: [0] },
        kind: "triggered",
        functionScope: { kind: "zones", zones: ["battlefield"] },
        ruleNumbers: ["709.5f"],
        events: [
          { kind: "rule-event", statement: "When you unlock this door.", queryKeys: ["q0"] },
        ],
        instructions: [
          {
            clauseKey: "c0",
            operation: "move-zone",
            statement: "Exile the top two cards of your library.",
            queryKeys: ["q1"],
            duration: "instantaneous",
          },
          {
            clauseKey: "c1",
            operation: "play-permission",
            statement: "You may play those exiled cards until the end of your next turn.",
            queryKeys: ["q2"],
            duration: "end-of-next-turn",
          },
        ],
        queries: [
          {
            queryKey: "q0",
            kind: "objects",
            perspective: "you",
            relation: "controlled-by",
            location: { kind: "zone", zone: "battlefield" },
            selection: "source",
            qualifier: null,
          },
          {
            queryKey: "q1",
            kind: "objects",
            perspective: "you",
            relation: "owned-by",
            location: { kind: "zone", zone: "library" },
            selection: "all",
            qualifier: null,
          },
          {
            queryKey: "q2",
            kind: "objects",
            perspective: "you",
            relation: "owned-by",
            location: { kind: "zone", zone: "exile" },
            selection: "referenced-object",
            qualifier: null,
          },
        ],
        conditions: [],
      },
      {
        abilityKey: "a1",
        origin: { faceIndex: 0, lineIndexes: [1] },
        kind: "static",
        functionScope: { kind: "zones", zones: ["hand", "graveyard", "exile"] },
        ruleNumbers: ["709.3a"],
        instructions: [
          {
            clauseKey: "c0",
            operation: "cast-permission",
            statement:
              "Room split-card casting rule (CR 709.3a): you may cast either half from any castable zone.",
            queryKeys: ["q0"],
            duration: "static",
          },
        ],
        queries: [
          {
            queryKey: "q0",
            kind: "objects",
            perspective: "you",
            relation: "any",
            location: { kind: "zones", zones: ["hand", "graveyard", "exile"] },
            selection: "source",
            qualifier: null,
          },
        ],
        conditions: [],
      },
    ];

    // Also test Leyline-style graveyard-hate replacement + negative life-loss risk + Vexing Bauble multi-line isolation + cost-reducer direction
    const leylineFact = basic.cardFacts[4];
    leylineFact.name = "Void Replacement";
    leylineFact.faces[0].oracleText =
      "If a card would be put into an opponent's graveyard from anywhere, exile it instead.";
    leylineFact.faces[0].abilityLines = [
      mkLine(
        leylineFact.oracleId,
        0,
        "If a card would be put into an opponent's graveyard from anywhere, exile it instead.",
        "static",
      ),
    ];
    const leylineCap = basic.intrinsicCapabilities.cards.find(
      (c) => c.oracleId === leylineFact.oracleId,
    )!;
    (leylineCap.profile as { abilities: unknown[] }).abilities = [
      {
        abilityKey: "a0",
        origin: { faceIndex: 0, lineIndexes: [0] },
        kind: "static",
        functionScope: { kind: "zones", zones: ["battlefield"] },
        ruleNumbers: ["614.1a"],
        instructions: [
          {
            clauseKey: "c0",
            operation: "replacement-effect",
            statement:
              "If a card would be put into an opponent's graveyard from anywhere, exile it instead.",
            queryKeys: [],
            duration: "static",
          },
        ],
        queries: [],
        conditions: [],
      },
    ];

    const baubleFact = basic.cardFacts[5];
    if (baubleFact) {
      baubleFact.name = "Bauble Counterexample";
      baubleFact.faces[0].cardTypes = ["Artifact"];
      baubleFact.faces[0].oracleText =
        "Whenever a player casts a spell, if no mana was spent to cast it, counter that spell.\n{1}, {T}, Sacrifice Bauble Counterexample: Draw a card.";
      baubleFact.faces[0].abilityLines = [
        mkLine(
          baubleFact.oracleId,
          0,
          "Whenever a player casts a spell, if no mana was spent to cast it, counter that spell.",
          "triggered",
        ),
        mkLine(
          baubleFact.oracleId,
          1,
          "{1}, {T}, Sacrifice Bauble Counterexample: Draw a card.",
          "static",
        ),
      ];
    }

    // Recompute factsHash, profileHash, and ability refs for all cards so projectCardCapabilitiesV2 integrity checks pass
    const intrinsicMap = new Map(
      collectIntrinsicFacts(basic.cardFacts).map((f) => [f.oracleId, f]),
    );
    for (const cap of basic.intrinsicCapabilities.cards) {
      const iFact = intrinsicMap.get(cap.oracleId)!;
      cap.factsHash = createSemanticArtifactHash(iFact);
      cap.profileHash = createSemanticArtifactHash(cap.profile);
      const abList = (cap.profile as { abilities: Array<{ abilityKey: string }> }).abilities;
      cap.abilities = abList.map((ab, idx) => {
        const pointer = `/abilities/${idx}`;
        return {
          key: ab.abilityKey,
          pointer,
          definitionId: `intrinsic:${createSemanticArtifactHash({ semanticKey: cap.semanticKey, profileHash: cap.profileHash, key: ab.abilityKey, pointer })}`,
        };
      });
    }

    const stage = extractBasicStageV2({
      snapshot: basic.snapshot,
      cardFacts: basic.cardFacts,
      intrinsicCapabilities: basic.intrinsicCapabilities,
      semanticDependenciesBySource: {},
    });
    const wardRoles = stage.capabilityFeatures.roles.filter(
      (r) => r.oracleId === wardFact.oracleId,
    );
    expect(wardRoles.some((r) => r.subRole === "counterspell")).toBe(false);

    const roomRoles = stage.capabilityFeatures.roles.filter(
      (r) => r.oracleId === roomFact.oracleId,
    );
    expect(roomRoles.some((r) => r.role === "recursion")).toBe(false);
    expect(
      roomRoles.some(
        (r) =>
          r.role === "draw-selection" && r.subRole === "card-advantage" && r.repeatable === false,
      ),
    ).toBe(true);

    const leylineRoles = stage.capabilityFeatures.roles.filter(
      (r) => r.oracleId === leylineFact.oracleId,
    );
    expect(
      leylineRoles.some((r) => r.role === "interaction" && r.subRole === "graveyard-hate"),
    ).toBe(true);

    // S-21: verify zero self-loops, cost-reducer hub direction (to = reducer, not discounted spell), and Vexing Bauble non-match
    const costRedOracle = basic.cardFacts[0].oracleId;
    const discountedOracle = basic.cardFacts[1].oracleId;
    stage.capabilityFeatures.costReductions.push({
      oracleId: costRedOracle,
      quantity: 1,
      manaValue: 2,
      genericAmount: 1,
      matchingOracleIds: [discountedOracle],
      statement: "Instant and sorcery spells you cast cost {1} less to cast.",
    });
    const mech = buildMechanismsV2({ ...basic, capabilityFeatures: stage.capabilityFeatures });
    expect(mech.equivalenceGroups.every((g) => !g.memberOracleIds.includes(g.to.oracleId))).toBe(
      true,
    );
    const costRedRel = mech.relations.find(
      (r) => r.family === "cost-reduction-synergy" && r.to.oracleId === costRedOracle,
    );
    expect(costRedRel).toBeDefined();
    expect(costRedRel?.from.oracleId).toBe(discountedOracle);
    expect(
      mech.relations.some(
        (r) => r.family === "cost-reduction-synergy" && r.to.oracleId === discountedOracle,
      ),
    ).toBe(false);
    if (baubleFact) {
      expect(
        mech.relations.some(
          (r) =>
            r.family === "flash-or-topdeck-synergy" &&
            (r.from.oracleId === baubleFact.oracleId || r.to.oracleId === baubleFact.oracleId),
        ),
      ).toBe(false);
    }
  });

  it("Bugs 1-7 residual closure: multivariate hypergeometric, keyword search precision, CR 202.3e display MV, one-shot/self-hexproof/reveal-until roles, Spellbook Buyback pip guard, and A-31 phase/path description revisions", async () => {
    // Bug 1: Exact multivariate hypergeometric for 2+ lands AND 1+ early play (disjoint vs MDFC overlap)
    const cs027Exact = hypergeometricTwoGroupsAtLeast(99, 34, 23, 0, 7, 2, 1);
    expect(cs027Exact).toBeGreaterThan(0.628);
    expect(cs027Exact).toBeLessThan(0.636); // exact 0.6320, NOT old 0.756
    const cs036Exact = hypergeometricTwoGroupsAtLeast(99, 30, 13, 0, 7, 2, 1);
    expect(cs036Exact).toBeGreaterThan(0.402);
    expect(cs036Exact).toBeLessThan(0.41); // exact 0.4059, NOT old 0.621
    const withMdfcOverlap = hypergeometricTwoGroupsAtLeast(99, 30, 13, 2, 7, 2, 1);
    expect(withMdfcOverlap).toBeGreaterThan(cs036Exact);

    // Bug 4: CR 202.3e printed MV for {X} & Impending vs single-door Room in getCurveDisplayCost
    const finaleCard = makeSnapshotCard({
      oracleId: "finale-x",
      name: "Finale of Promise",
      manaCost: "{X}{R}{R}",
      manaValue: 2,
      typeLine: "Sorcery",
      oracleText:
        "You may cast up to one target instant card and/or up to one target sorcery card from your graveyard each with mana value X or less without paying their mana costs.",
      colors: ["R"],
      colorIdentity: ["R"],
    });
    const overlordCard = makeSnapshotCard({
      oracleId: "overlord-imp",
      name: "Overlord of the Hauntwoods",
      manaCost: "{3}{G}{G}",
      manaValue: 5,
      typeLine: "Enchantment Creature — Avatar Horror",
      oracleText:
        "Impending 4—{1}{G}{G}\nWhenever this permanent enters or attacks, create a tapped colorless land token named Everywhere.",
      colors: ["G"],
      colorIdentity: ["G"],
    });
    expect(getCurveDisplayCost(finaleCard).manaValue).toBe(2); // CR 202.3e X=0 in curve/roster
    expect(getEffectiveCastableCost(finaleCard, { minInstantOrSorceryMv: 1 }).manaValue).toBe(3); // D-12 castability X>=1
    expect(getCurveDisplayCost(overlordCard)).toEqual({
      manaCost: "{3}{G}{G}",
      manaValue: 5,
      source: "front",
      impendingCost: "{1}{G}{G}",
    });

    // Bug 6: General Spellbook printed-cost Buyback pip guard (positive typo correction + negative legitimate 3-pip counterexample)
    const reiterFact = {
      name: "Reiterate",
      faces: [
        { manaCost: "{1}{R}{R}", oracleText: "Buyback {3}\nCopy target instant or sorcery spell." },
      ],
    };
    const legitThreeRedBuyback = {
      name: "Crimson Echo",
      faces: [
        {
          manaCost: "{1}{R}{R}",
          oracleText: "Buyback {2}{R}\nCopy target instant or sorcery spell.",
        },
      ],
    };
    const fixedStep1 = normalizeComboStepPrintedCosts(
      "Holding priority, cast Reiterate with buyback by paying {3}{R}{R}{R}, creating a copy of Desperate Ritual.",
      [reiterFact],
    );
    expect(fixedStep1).toContain("paying {3}{R}{R},");
    const fixedStep2 = normalizeComboStepPrintedCosts(
      "Holding priority, cast Reiterate with buyback by paying {4}{R}{R}{R}, creating a copy of Desperate Ritual.",
      [reiterFact],
    );
    expect(fixedStep2).toContain("paying {4}{R}{R},");
    const untouchedLegit = normalizeComboStepPrintedCosts(
      "Cast Crimson Echo with buyback by paying {3}{R}{R}{R}, copying the spell.",
      [legitThreeRedBuyback],
    );
    expect(untouchedLegit).toContain("paying {3}{R}{R}{R},");

    // Bug 2 & Bug 5: Quiet Speculation keyword search pool (excludes prose mentions), Silent Hallcreeper once-per-mode, Valgavoth's Lair self-hexproof, Illuna non-tutor vs Demonic Consultation tutor
    const { basic: basicB25 } = createModule3Fixture({
      includeCombo: false,
      includeGameChanger: false,
    });
    const mkLine = (
      oracleId: string,
      lineIndex: number,
      text: string,
      kind: "triggered" | "static" | "spell",
    ) => ({
      lineIndex,
      text,
      kind,
      evidence: {
        evidenceId: `ev-b25-${oracleId}-l${lineIndex}`,
        sourceType: "oracle_text" as const,
        sourceId: oracleId,
        locator: `face[0].oracleText#line:${lineIndex + 1}`,
        relation: "supports" as const,
        excerpt: text,
      },
    });

    // Card 2: Silent Hallcreeper (modal once-per-game draw -> repeatable=false)
    const creeper = basicB25.cardFacts[2];
    creeper.name = "Silent Hallcreeper";
    creeper.faces[0].oracleText =
      "Whenever Silent Hallcreeper deals combat damage to a player, choose one that hasn't been chosen — Put two +1/+1 counters on it; or draw a card.";
    creeper.faces[0].abilityLines = [
      mkLine(creeper.oracleId, 0, creeper.faces[0].oracleText, "triggered"),
    ];
    const creeperCap = basicB25.intrinsicCapabilities.cards.find(
      (c) => c.oracleId === creeper.oracleId,
    )!;
    (creeperCap.profile as { abilities: unknown[] }).abilities = [
      {
        abilityKey: "a0",
        origin: { faceIndex: 0, lineIndexes: [0] },
        kind: "triggered",
        functionScope: { kind: "zones", zones: ["battlefield"] },
        ruleNumbers: ["700.2"],
        events: [
          {
            kind: "damage",
            statement: "Whenever Silent Hallcreeper deals combat damage to a player",
            queryKeys: [],
          },
        ],
        instructions: [
          {
            clauseKey: "c0",
            operation: "draw",
            statement: "Draw a card.",
            queryKeys: [],
            duration: "instantaneous",
          },
        ],
        queries: [],
        conditions: [],
      },
    ];

    // Card 3: Valgavoth's Lair (land with standalone Hexproof -> NOT interaction/protection)
    const lair = basicB25.cardFacts[3];
    lair.name = "Valgavoth's Lair";
    lair.faces[0].cardTypes = ["Enchantment", "Land"];
    lair.faces[0].oracleText = "Hexproof\nValgavoth's Lair enters tapped.";
    lair.faces[0].abilityLines = [
      mkLine(lair.oracleId, 0, "Hexproof", "static"),
      mkLine(lair.oracleId, 1, "Valgavoth's Lair enters tapped.", "static"),
    ];
    const lairCap = basicB25.intrinsicCapabilities.cards.find((c) => c.oracleId === lair.oracleId)!;
    (lairCap.profile as { abilities: unknown[] }).abilities = [
      {
        abilityKey: "a0",
        origin: { faceIndex: 0, lineIndexes: [0] },
        kind: "static",
        functionScope: { kind: "zones", zones: ["battlefield"] },
        ruleNumbers: ["702.11a"],
        instructions: [
          {
            clauseKey: "c0",
            operation: "grant-keyword",
            statement: "Valgavoth's Lair has hexproof.",
            queryKeys: [],
            duration: "static",
          },
        ],
        queries: [],
        conditions: [],
      },
    ];

    // Card 4: Illuna-style random top-deck reveal-until -> NOT tutor
    const illunaLike = basicB25.cardFacts[4];
    illunaLike.name = "Random Polymorph Beast";
    illunaLike.faces[0].oracleText =
      "Whenever this creature mutates, exile cards from the top of your library until you exile a nonland permanent card. Put that card onto the battlefield or into your hand.";
    illunaLike.faces[0].abilityLines = [
      mkLine(illunaLike.oracleId, 0, illunaLike.faces[0].oracleText, "triggered"),
    ];
    const illunaCap = basicB25.intrinsicCapabilities.cards.find(
      (c) => c.oracleId === illunaLike.oracleId,
    )!;
    (illunaCap.profile as { abilities: unknown[] }).abilities = [
      {
        abilityKey: "a0",
        origin: { faceIndex: 0, lineIndexes: [0] },
        kind: "triggered",
        functionScope: { kind: "zones", zones: ["battlefield"] },
        ruleNumbers: ["702.140"],
        events: [
          { kind: "rule-event", statement: "Whenever this creature mutates", queryKeys: [] },
        ],
        instructions: [
          {
            clauseKey: "c0",
            operation: "reveal-until",
            statement:
              "Exile cards from the top of your library until you exile a nonland permanent card.",
            queryKeys: ["q0"],
            duration: "instantaneous",
          },
        ],
        queries: [
          {
            queryKey: "q0",
            kind: "objects",
            perspective: "you",
            relation: "owned-by",
            location: { kind: "zone", zone: "library" },
            selection: "all",
            qualifier: null,
          },
        ],
        conditions: [],
      },
    ];

    // Card 5: Quiet Speculation + Card 6: Will of the Jeskai (prose mentions "flashback", NO flashback keyword) + Card 7: Real Flashback spell
    const qsCard = basicB25.cardFacts[5];
    const jeskaiCard = basicB25.cardFacts[6];
    const realFbCard = basicB25.cardFacts[7];
    if (qsCard && jeskaiCard && realFbCard) {
      qsCard.name = "Quiet Speculation";
      qsCard.keywords = [];
      qsCard.faces[0].oracleText =
        "Search target player's library for up to three cards with flashback and put them into that player's graveyard.";
      qsCard.faces[0].abilityLines = [
        mkLine(qsCard.oracleId, 0, qsCard.faces[0].oracleText, "spell"),
      ];
      const qsCap = basicB25.intrinsicCapabilities.cards.find(
        (c) => c.oracleId === qsCard.oracleId,
      )!;
      (qsCap.profile as { abilities: unknown[] }).abilities = [
        {
          abilityKey: "a0",
          origin: { faceIndex: 0, lineIndexes: [0] },
          kind: "spell",
          functionScope: { kind: "zones", zones: ["stack"] },
          ruleNumbers: ["701.19"],
          instructions: [
            {
              clauseKey: "c0",
              operation: "search",
              statement: "Search target player's library for up to three cards with flashback.",
              queryKeys: ["q0"],
              duration: "instantaneous",
            },
          ],
          queries: [
            {
              queryKey: "q0",
              kind: "objects",
              perspective: "you",
              relation: "owned-by",
              location: { kind: "zone", zone: "library" },
              selection: "up-to",
              objects: { anyOf: [{ allOf: [] }] },
              qualifier: "cards with flashback",
            },
          ],
          conditions: [],
        },
      ];

      jeskaiCard.name = "Will of the Jeskai";
      jeskaiCard.keywords = [];
      jeskaiCard.faces[0].oracleText =
        "Instant and sorcery cards in your graveyard gain flashback until end of turn.";
      jeskaiCard.faces[0].abilityLines = [
        mkLine(jeskaiCard.oracleId, 0, jeskaiCard.faces[0].oracleText, "spell"),
      ];

      realFbCard.name = "Strike It Rich";
      realFbCard.keywords = ["Flashback"];
      realFbCard.faces[0].oracleText = "Create a Treasure token.\nFlashback {2}{R}";
      realFbCard.faces[0].abilityLines = [
        mkLine(realFbCard.oracleId, 0, "Create a Treasure token.", "spell"),
        mkLine(realFbCard.oracleId, 1, "Flashback {2}{R}", "static"),
      ];
    }

    const iMapB25 = new Map(collectIntrinsicFacts(basicB25.cardFacts).map((f) => [f.oracleId, f]));
    for (const cap of basicB25.intrinsicCapabilities.cards) {
      const iFact = iMapB25.get(cap.oracleId)!;
      cap.factsHash = createSemanticArtifactHash(iFact);
      cap.profileHash = createSemanticArtifactHash(cap.profile);
      const abList = (cap.profile as { abilities: Array<{ abilityKey: string }> }).abilities;
      cap.abilities = abList.map((ab, idx) => {
        const pointer = `/abilities/${idx}`;
        return {
          key: ab.abilityKey,
          pointer,
          definitionId: `intrinsic:${createSemanticArtifactHash({ semanticKey: cap.semanticKey, profileHash: cap.profileHash, key: ab.abilityKey, pointer })}`,
        };
      });
    }

    const stageB25 = extractBasicStageV2({
      snapshot: basicB25.snapshot,
      cardFacts: basicB25.cardFacts,
      intrinsicCapabilities: basicB25.intrinsicCapabilities,
      semanticDependenciesBySource: {},
    });
    const creeperDraw = stageB25.capabilityFeatures.roles.find(
      (r) => r.oracleId === creeper.oracleId && r.role === "draw-selection",
    );
    expect(creeperDraw?.repeatable).toBe(false);
    expect(
      stageB25.capabilityFeatures.roles.some(
        (r) => r.oracleId === lair.oracleId && r.role === "interaction",
      ),
    ).toBe(false);
    expect(
      stageB25.capabilityFeatures.roles.some(
        (r) => r.oracleId === illunaLike.oracleId && r.role === "tutor",
      ),
    ).toBe(false);
    if (qsCard && jeskaiCard && realFbCard) {
      const qsPool = stageB25.staticSearchPools.find((p) => p.oracleId === qsCard.oracleId);
      expect(qsPool?.candidateOracleIds).toContain(realFbCard.oracleId);
      expect(qsPool?.candidateOracleIds).not.toContain(qsCard.oracleId);
      expect(qsPool?.candidateOracleIds).not.toContain(jeskaiCard.oracleId);
    }

    // Bug 3 & Bug 7: A-31 phaseRevisions + planRevisions.adjustedDescription replace inaccurate S-24 prose AND zero internal slugs in M4 Markdown
    const { basic: basicB7, advanced: advB7 } = createModule3Fixture({
      includeCombo: false,
      includeGameChanger: true,
      includeAntiSynergy: true,
    });
    const phase0 = advB7.initialPlan.phases[0];
    const path0 = advB7.initialPlan.paths[0];
    phase0.description =
      "INACCURATE OLD PHASE CLAIM: Tribute places counters before Slime resolves.";
    path0.description = "INACCURATE OLD PATH CLAIM: Tribute places counters before Slime resolves.";
    advB7.basicHandoffHash = createWorkflowContentHash(basicB7);

    const revPkgB7 = buildValidReviewPackage(basicB7, advB7, {
      planRevisions: [
        {
          claimId: path0.claimId,
          adjustedDescription:
            "REVISED PATH CLAIM: Tribute checks creature power on resolution after Slime counters are placed.",
          rationale: "Corrected rules timing under CR 603.3.",
          evidenceOracleIds: [basicB7.cardFacts[0].oracleId],
        },
      ],
    });
    revPkgB7.response.phaseRevisions = [
      {
        claimId: phase0.claimId,
        adjustedDescription:
          "REVISED PHASE CLAIM: Tribute checks creature power on resolution after Slime counters are placed.",
        rationale: "Synchronized phase text with rules audit.",
        evidenceOracleIds: [basicB7.cardFacts[0].oracleId],
      },
    ];

    const { handoff: m3B7 } = await runReviewEvaluationWorkflowV2({
      basic: basicB7,
      advanced: advB7,
      reviewPackage: revPkgB7,
    });
    expect(m3B7.publicSummary.finalPlan.phases[0].description).toContain("REVISED PHASE CLAIM");
    expect(m3B7.publicSummary.finalPlan.phases[0].description).not.toContain(
      "INACCURATE OLD PHASE CLAIM",
    );
    expect(m3B7.publicSummary.finalPlan.paths[0].description).toContain("REVISED PATH CLAIM");
    expect(m3B7.publicSummary.finalPlan.paths[0].description).not.toContain(
      "INACCURATE OLD PATH CLAIM",
    );

    const repB7 = composePlayerReportV2({
      basic: basicB7,
      advanced: advB7,
      reviewHandoff: m3B7,
      policy: REPORT_POLICY_V2,
    });
    const mdB7 = renderReportMarkdownV2(repB7);
    expect(mdB7).toContain("REVISED PHASE CLAIM");
    expect(mdB7).toContain("REVISED PATH CLAIM");
    expect(mdB7).not.toContain("INACCURATE OLD");
    // Bug 3: zero internal slugs or graph terms in Markdown
    expect(mdB7).not.toContain("(game-changers)");
    expect(mdB7).not.toContain("(stax-self-conflict)");
    expect(mdB7).not.toContain("(symmetric-wipe-exposure)");
    expect(mdB7).not.toContain("(shared-graveyard-card)");
    expect(mdB7).not.toContain("edge(s)");
    expect(mdB7).not.toContain("interaction oracle(s)");
  });

  it("Owner 20-item remediation: principled fast mana (lands + any-MV mana-positive spells), excluding delayed/negative producers, and removing Spot Removal as standalone archetype", () => {
    // 1. Fast Mana Lands: Ancient Tomb, Crystal Vein, City of Traitors, Mishra's Workshop, Gemstone Caverns included;
    //    Temple of the False God, Azorius Chancery, Gaea's Cradle, Eldrazi Temple excluded.
    expect(
      classifyFastManaLand({
        typeLine: "Land",
        oracleText: "{T}: Add {C}{C}. Ancient Tomb deals 2 damage to you.",
      })?.kind,
    ).toBe("unconditional-multi-mana");
    expect(
      classifyFastManaLand({
        typeLine: "Land",
        oracleText: "{T}: Add {C}.\n{T}, Sacrifice this land: Add {C}{C}.",
      })?.oneShotSacrifice,
    ).toBe(true);
    expect(
      classifyFastManaLand({
        typeLine: "Land",
        oracleText:
          "If this card is in your opening hand and you're not the starting player, you may begin the game with Gemstone Caverns on the battlefield with a luck counter on it.",
      })?.kind,
    ).toBe("pregame-acceleration");
    expect(
      classifyFastManaLand({
        typeLine: "Land",
        oracleText: "{T}: Add {C}{C}. Activate only if you control five or more lands.",
      }),
    ).toBeNull();
    expect(
      classifyFastManaLand({
        typeLine: "Land",
        oracleText:
          "This land enters tapped.\nWhen this land enters, return a land you control to its owner's hand.\n{T}: Add {W}{U}.",
      }),
    ).toBeNull();
    expect(
      classifyFastManaLand({
        typeLine: "Land",
        oracleText: "{T}: Add {G} for each creature you control.",
      }),
    ).toBeNull();

    // 2. Nonland Fast Mana: mana-positive / 0-MV immediate spells of ANY MV included; delayed/net-negative excluded.
    expect(
      isTrueFastManaProducer(
        {
          manaValue: 2,
          isCreature: false,
          hasHaste: false,
          consumesSource: false,
          netManaAmount: 3,
        },
        { typeLine: "Artifact", oracleText: "{T}: Add {C}{C}{C}." },
      ),
    ).toBe(true); // Grim Monolith
    expect(
      isTrueFastManaProducer(
        {
          manaValue: 3,
          isCreature: false,
          hasHaste: false,
          consumesSource: true,
          netManaAmount: 5,
        },
        { typeLine: "Instant", oracleText: "Add {R}{R}{R}{R}{R}." },
      ),
    ).toBe(true); // Seething Song
    expect(
      isTrueFastManaProducer(
        { manaValue: 2, isCreature: true, hasHaste: true, consumesSource: false, netManaAmount: 1 },
        {
          typeLine: "Creature — Human Rogue",
          oracleText: "When this creature enters, create a Treasure token.",
        },
      ),
    ).toBe(false); // Charming Scoundrel / Wily Goblin (2 MV for 1 Treasure)
    expect(
      isTrueFastManaProducer(
        {
          manaValue: 1,
          isCreature: true,
          hasHaste: false,
          consumesSource: false,
          netManaAmount: 1,
        },
        {
          typeLine: "Legendary Creature — Monkey Pirate",
          oracleText: "Whenever Ragavan deals combat damage to a player, create a Treasure token.",
        },
      ),
    ).toBe(false); // Ragavan (combat-damage gated)
    expect(
      isTrueFastManaProducer(
        {
          manaValue: 1,
          isCreature: false,
          hasHaste: true,
          consumesSource: false,
          netManaAmount: 1,
        },
        {
          typeLine: "Artifact",
          oracleText:
            "{2}, {T}, Sacrifice Wayfarer's Bauble: Search your library for a basic land card, put it onto the battlefield tapped.",
        },
      ),
    ).toBe(false); // Wayfarer's Bauble (delayed land search)
    expect(
      isTrueFastManaProducer(
        {
          manaValue: 0,
          isCreature: false,
          hasHaste: false,
          consumesSource: false,
          netManaAmount: 1,
        },
        {
          typeLine: "Artifact",
          oracleText:
            "{1}, {T}: Put a charge counter on this artifact. Activate only if there are no charge counters.\n{T}, Remove a charge counter from this artifact: Add one mana.",
        },
      ),
    ).toBe(false); // Jeweled Amulet (charge-storage delay)

    // 3. Archetype classifier never emits "Spot Removal" as a standalone archetype label.
    const { basic } = createModule3Fixture();
    const arch = classifyDeckArchetypeV2({ basic });
    expect(arch.primaryLabel).not.toContain("Spot Removal");
    expect(arch.topThemes.some((t) => t.theme === "spot-removal")).toBe(false);
  });

  it("OWN03–OWN08 systemic remediation (M1): Q1 Option A fast mana, Spree min cost, Domain/Affinity/Undaunted caps, and unified free-alt-cost", () => {
    // 1. Q1 Option A: Phyrexian Tower (sacrifices another creature) excluded from fast mana lands;
    //    1-MV mana dorks & burst creatures included; Mana Drain / Ragavan / Deadly Dispute excluded.
    expect(
      classifyFastManaLand({
        oracleText: "{T}: Add {C}.\n{T}, Sacrifice a creature: Add {B}{B}.",
        typeLine: "Legendary Land",
      }),
    ).toBeNull();
    expect(
      isTrueFastManaProducer(
        {
          manaValue: 1,
          isCreature: true,
          hasHaste: false,
          consumesSource: false,
          netManaAmount: 1,
        },
        { typeLine: "Creature — Bird", oracleText: "Flying\n{T}: Add one mana of any color." },
      ),
    ).toBe(true); // Birds of Paradise
    expect(
      isTrueFastManaProducer(
        {
          manaValue: 1,
          isCreature: true,
          hasHaste: false,
          consumesSource: false,
          netManaAmount: 3,
        },
        {
          typeLine: "Creature — Orc",
          oracleText:
            "{T}, Sacrifice a Forest: Add three mana in any combination of {R} and/or {G}.",
        },
      ),
    ).toBe(true); // Orcish Lumberjack
    expect(
      isTrueFastManaProducer(
        {
          manaValue: 2,
          isCreature: false,
          hasHaste: false,
          consumesSource: true,
          netManaAmount: 3,
        },
        {
          typeLine: "Instant",
          oracleText:
            "Counter target spell. At the beginning of your next main phase, add an amount of {C} equal to that spell's mana value.",
        },
      ),
    ).toBe(false); // Mana Drain (delayed next-main-phase mana)

    // 2. Spree mandatory minimum additional cost (CR 702.172a): Insatiable Avarice {B} + min {2} = MV 3
    const insatiable = {
      name: "Insatiable Avarice",
      manaValue: 1,
      layout: "normal",
      faces: [
        {
          name: "Insatiable Avarice",
          manaCost: "{B}",
          typeLine: "Sorcery",
          oracleText:
            "Spree (Choose one or more additional costs.)\n+ {2} — Search your library for a card, then shuffle and put that card on top.\n+ {B}{B} — Target player draws three cards and loses 3 life.",
          cardTypes: ["Sorcery"],
          supertypes: [],
          subtypes: [],
        },
      ],
    };
    expect(getEffectiveCastableCost(insatiable).manaValue).toBe(3);

    // 3. Unified isFreeAlternativeCostCard: Subtlety (pitch-Evoke) & Flare of Duplication = true;
    //    Sephara ({W} + tap 4 flyers) & Blasphemous Edict ({B}) = false.
    expect(
      isFreeAlternativeCostCard({
        manaValue: 4,
        faces: [
          {
            cardTypes: ["Creature"],
            manaCost: "{2}{U}{U}",
            oracleText: "Flash\nFlying\nEvoke—Exile a blue card from your hand.",
          },
        ],
      }),
    ).toBe(true);
    expect(
      isFreeAlternativeCostCard({
        manaValue: 3,
        faces: [
          {
            cardTypes: ["Instant"],
            manaCost: "{1}{R}{R}",
            oracleText:
              "You may sacrifice a nontoken red creature rather than pay this spell's mana cost.\nCopy target instant or sorcery spell.",
          },
        ],
      }),
    ).toBe(true);
    expect(
      isFreeAlternativeCostCard({
        manaValue: 7,
        faces: [
          {
            cardTypes: ["Creature"],
            manaCost: "{4}{W}{W}{W}",
            oracleText:
              "You may pay {W} and tap four untapped creatures with flying you control rather than pay this spell's mana cost.\nFlying, lifelink",
          },
        ],
      }),
    ).toBe(false);
    expect(
      isFreeAlternativeCostCard({
        manaValue: 5,
        faces: [
          {
            cardTypes: ["Sorcery"],
            manaCost: "{3}{B}{B}",
            oracleText:
              "You may pay {B} rather than pay this spell's mana cost if there are thirteen or more creatures on the battlefield.\nEach player sacrifices thirteen creatures.",
          },
        ],
      }),
    ).toBe(false);

    // 4. Situational cost caps: Domain capped by deck's basic land types (Draco in WU -> {12}, not {0});
    //    Undaunted evaluates at 3 opponents on Turn 3 (Curtains' Call -> {2}{B} @ T3).
    const snapshot: ResolvedDeckSnapshot = {
      snapshotId: "snap:own03-08-sitcost",
      name: "Elminster Situational Cost Fixture",
      createdAt: "2026-12-03T00:00:00.000Z",
      cardDataVersion: "test",
      policyVersion: "1.0.0",
      dataVersions: { cardData: "test" },
      source: { kind: "text", reference: "own03-08-sitcost" },
      contentHash: createWorkflowContentHash({ test: "own03-08-sitcost" }),
      commanders: [
        makeSnapshotCard({
          oracleId: "cmd-wu",
          name: "Elminster",
          zone: "command",
          manaCost: "{3}{W}{U}",
          manaValue: 5,
          typeLine: "Legendary Planeswalker — Elminster",
          oracleText: "+2: Draw a card, then scry 2.",
          colors: ["W", "U"],
          colorIdentity: ["W", "U"],
        }),
      ],
      mainboard: [
        makeSnapshotCard({
          oracleId: "draco-id",
          name: "Draco",
          manaCost: "{16}",
          manaValue: 16,
          typeLine: "Artifact Creature — Dragon",
          oracleText:
            "Domain — This spell costs {2} less to cast for each basic land type among lands you control.",
          colors: [],
          colorIdentity: [],
        }),
        makeSnapshotCard({
          oracleId: "curtains-id",
          name: "Curtains' Call",
          manaCost: "{5}{B}",
          manaValue: 6,
          typeLine: "Instant",
          oracleText:
            "Undaunted (This spell costs {1} less to cast for each opponent.)\nDestroy two target creatures.",
          colors: ["B"],
          colorIdentity: ["B"],
        }),
        makeSnapshotCard({
          oracleId: "plains-id",
          name: "Plains",
          quantity: 18,
          manaCost: "",
          manaValue: 0,
          typeLine: "Basic Land — Plains",
          oracleText: "({T}: Add {W}.)",
          colors: [],
          colorIdentity: ["W"],
          producedMana: ["W"],
        }),
        makeSnapshotCard({
          oracleId: "island-id",
          name: "Island",
          quantity: 18,
          manaCost: "",
          manaValue: 0,
          typeLine: "Basic Land — Island",
          oracleText: "({T}: Add {U}.)",
          colors: [],
          colorIdentity: ["U"],
          producedMana: ["U"],
        }),
        makeSnapshotCard({
          oracleId: "filler-id",
          name: "Opt",
          quantity: 61,
          manaCost: "{U}",
          manaValue: 1,
          typeLine: "Instant",
          oracleText: "Scry 1. Draw a card.",
          colors: ["U"],
          colorIdentity: ["U"],
        }),
      ],
    };
    const mana = analyzeManaV2(snapshot, {
      policyVersion: "mana-v2@2.1.0",
      model: "producer-aware",
    });
    const dracoRow = mana.cards.find((c) => c.oracleId === "draco-id");
    expect(dracoRow?.situationalCost).toBeDefined();
    const dracoMinMv = Math.min(
      ...(dracoRow?.situationalCost?.examples ?? []).map((e) => e.effectiveManaValue),
    );
    expect(dracoMinMv).toBe(12); // Max 2 basic land types in WU (Plains + Island) -> 16 - 4 = 12, never 0!

    const curtainsRow = mana.cards.find((c) => c.oracleId === "curtains-id");
    const fourPlayerPod = curtainsRow?.situationalCost?.examples.find((e) => e.assumedUnits === 3);
    expect(fourPlayerPod?.effectiveManaValue).toBe(3);
    expect(fourPlayerPod?.targetTurn).toBe(3);
  });

  it("OWN03–OWN08 systemic remediation (M2–M4): MDFC CR 712.8 untap guard, Face-Breaker sac-type guard, external ability-grant 3rd slot, and commander byTurn timeline", async () => {
    const { basic, advanced } = createModule3Fixture();
    // 1. Add MDFC creature//land (Boggart Trawler // Boggart Bog) + untapper (Drumbellower) and verify NO false untap-mana-synergy.
    const templateFact = basic.cardFacts[0];
    const makeFace = (
      faceIndex: number,
      fields: {
        name: string;
        manaCost: string;
        typeLine: string;
        oracleText: string;
        colors: Array<"W" | "U" | "B" | "R" | "G">;
        cardTypes: string[];
        subtypes: string[];
        power?: string | null;
        toughness?: string | null;
      },
    ) => ({
      ...structuredClone(templateFact.faces[0]),
      faceIndex,
      name: fields.name,
      manaCost: fields.manaCost,
      manaSymbols: fields.manaCost.match(/\{[^}]+\}/g) ?? [],
      hasVariableMana: /\{X\}/i.test(fields.manaCost),
      hasPhyrexianMana: /\/P\}/i.test(fields.manaCost),
      typeLine: fields.typeLine,
      oracleText: fields.oracleText,
      abilityLines: [],
      colors: fields.colors,
      cardTypes: fields.cardTypes,
      supertypes: [],
      subtypes: fields.subtypes,
      power: fields.power ?? null,
      toughness: fields.toughness ?? null,
      loyalty: null,
    });

    const basicWithMdfc = structuredClone(basic);
    const f0 = basicWithMdfc.cardFacts[1];
    const f1 = basicWithMdfc.cardFacts[2];
    const f2 = basicWithMdfc.cardFacts[3];
    const f3 = basicWithMdfc.cardFacts[4];
    const mdfcId = f0.oracleId;
    const faceBreakerId = f2.oracleId;
    const deathTriggerId = f3.oracleId;

    Object.assign(f0, {
      name: "Boggart Trawler // Boggart Bog",
      layout: "modal_dfc",
      manaValue: 3,
      colorIdentity: ["B"],
      producedMana: ["B"],
      keywords: [],
      faces: [
        makeFace(0, {
          name: "Boggart Trawler",
          manaCost: "{2}{B}",
          typeLine: "Creature — Goblin",
          oracleText: "When Boggart Trawler enters, exile target player's graveyard.",
          colors: ["B"],
          cardTypes: ["Creature"],
          subtypes: ["Goblin"],
          power: "3",
          toughness: "1",
        }),
        makeFace(1, {
          name: "Boggart Bog",
          manaCost: "",
          typeLine: "Land",
          oracleText:
            "As Boggart Bog enters, you may pay 3 life. If you don't, it enters tapped.\n{T}: Add {B}.",
          colors: [],
          cardTypes: ["Land"],
          subtypes: [],
        }),
      ],
    });
    Object.assign(f1, {
      name: "Drumbellower",
      layout: "normal",
      manaValue: 3,
      colorIdentity: ["W"],
      producedMana: [],
      keywords: ["Flying"],
      faces: [
        makeFace(0, {
          name: "Drumbellower",
          manaCost: "{2}{W}",
          typeLine: "Creature — Spirit",
          oracleText:
            "Flying\nUntap all creatures you control during each other player's untap step.",
          colors: ["W"],
          cardTypes: ["Creature"],
          subtypes: ["Spirit"],
          power: "2",
          toughness: "1",
        }),
      ],
    });
    Object.assign(f2, {
      name: "Professional Face-Breaker",
      layout: "normal",
      manaValue: 3,
      colorIdentity: ["R"],
      producedMana: [],
      keywords: ["Menace"],
      faces: [
        makeFace(0, {
          name: "Professional Face-Breaker",
          manaCost: "{2}{R}",
          typeLine: "Creature — Human Warrior",
          oracleText:
            "Menace\nWhenever one or more creatures you control deal combat damage to a player, create a Treasure token.\nSacrifice a Treasure: Exile the top card of your library. You may play that card this turn.",
          colors: ["R"],
          cardTypes: ["Creature"],
          subtypes: ["Human", "Warrior"],
          power: "2",
          toughness: "3",
        }),
      ],
    });
    Object.assign(f3, {
      name: "Morbid Opportunist",
      layout: "normal",
      manaValue: 3,
      colorIdentity: ["B"],
      producedMana: [],
      keywords: [],
      faces: [
        makeFace(0, {
          name: "Morbid Opportunist",
          manaCost: "{2}{B}",
          typeLine: "Creature — Human Rogue",
          oracleText:
            "Whenever one or more other creatures die, draw a card. This ability triggers only once each turn.",
          colors: ["B"],
          cardTypes: ["Creature"],
          subtypes: ["Human", "Rogue"],
          power: "1",
          toughness: "3",
        }),
      ],
    });
    const intrinsicMap = new Map(
      collectIntrinsicFacts(basicWithMdfc.cardFacts).map((f) => [f.oracleId, f]),
    );
    for (const cap of basicWithMdfc.intrinsicCapabilities.cards) {
      const iFact = intrinsicMap.get(cap.oracleId);
      if (iFact) cap.factsHash = createSemanticArtifactHash(iFact);
    }
    const mechs = buildMechanismsV2(basicWithMdfc);
    expect(
      mechs.relations.some(
        (r) =>
          r.family === "untap-ramp-synergy" &&
          (r.from.oracleId === mdfcId || r.to.oracleId === mdfcId),
      ),
    ).toBe(false);
    expect(
      mechs.relations.some(
        (r) =>
          r.family === "dies-trigger" &&
          r.from.oracleId === faceBreakerId &&
          r.to.oracleId === deathTriggerId,
      ),
    ).toBe(false);

    // 2. Module 4 report populates commanderCastTurns.byTurn and never emits "0–1 MV Fast Mana" label.
    const reviewPackage = buildValidReviewPackage(basic, advanced);
    const { handoff: m3 } = await runReviewEvaluationWorkflowV2({ basic, advanced, reviewPackage });
    const report = composePlayerReportV2({
      basic,
      advanced,
      reviewHandoff: m3,
      policy: REPORT_POLICY_V2,
    });
    expect(report.openingHandProfile.commanderCastTurns[0]?.byTurn?.length).toBeGreaterThanOrEqual(
      4,
    );
    expect(report.highlightGroups.some((g) => g.label.includes("0–1 MV"))).toBe(false);
    const md = renderReportMarkdownV2(report);
    expect(md).toContain("Cast Probability by Turn:");
    expect(md).not.toContain("0–1 MV Fast Mana");
  });
});
