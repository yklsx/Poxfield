import { describe, expect, it } from "vitest";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { COMMANDER_BRACKET_POLICY_SNAPSHOT } from "@/lib/workflow/phase5-policy";
import { buildA31ReviewRequestPacket, validateOnlineReviewV2 } from "../audit/review-audit";
import { buildFinalLedgerV2 } from "../audit/final-ledger-v2";
import { analyzeJointFeasibility } from "../feasibility/joint-feasibility";
import { aggregateDeckFeaturesV2 } from "../evaluation/feature-aggregate-v2";
import { assessBracketV2 } from "../evaluation/bracket-policy-v2";
import { assessEvidenceConfidenceV2 } from "../evaluation/evidence-confidence-v2";
import { evaluatePowerV3 } from "../evaluation/structural-power/power-estimate";
import {
  ATTRIBUTION_POLICY_V1,
  BRACKET_RULE_POLICY_V2,
  EVIDENCE_CONFIDENCE_POLICY_V2,
  FEASIBILITY_POLICY_V1,
  HEURISTIC_POWER_POLICY_V3,
} from "../policies";
import { buildValidReviewPackage, createModule3Fixture } from "./test-fixtures";

describe("Module 3 V2 Node Optimizations (A1/A2-b, G1, Mana-Screw+M1, G2, G3+E1, Structural Roles, G4, G6)", () => {
  it("A1 & A2-b: retires boardTemplates from JointFeasibilityReport and strips boardTemplates pointer from board-dependency diagnostic", () => {
    const { basic, advanced } = createModule3Fixture({ includeCombo: false });
    // Add 2 count-support groups to trigger board-dependency diagnostic
    const oA = basic.cardFacts[1].oracleId;
    const oB = basic.cardFacts[2].oracleId;
    advanced.mechanisms.equivalenceGroups.push(
      {
        equivalenceKey: hash("eq-cs-1"),
        family: "count-support",
        polarity: "synergy",
        event: "count-support",
        to: { oracleId: oA, definitionId: null, pointer: "/abilities/0" },
        memberOracleIds: [oB],
        relationIds: [],
        relationCount: 5,
      },
      {
        equivalenceKey: hash("eq-cs-2"),
        family: "count-support",
        polarity: "synergy",
        event: "count-support",
        to: { oracleId: oB, definitionId: null, pointer: "/abilities/0" },
        memberOracleIds: [oA],
        relationIds: [],
        relationCount: 5,
      },
    );
    advanced.basicHandoffHash = hash(basic);
    const ledger = buildFinalLedgerV2(
      advanced,
      validateOnlineReviewV2(basic, advanced, buildValidReviewPackage(basic, advanced)),
    );
    const feas = analyzeJointFeasibility(basic, advanced, ledger, FEASIBILITY_POLICY_V1);

    expect(feas.boardTemplates).toBeUndefined();
    const bd = feas.diagnostics.find((d) => d.category === "board-dependency");
    expect(bd).toBeDefined();
    expect(bd!.evidencePointers).not.toContain("boardTemplates");
  });

  it("G1: A-31@3.2.0 embeds rulesAuditChecklist & Option A archetypeContext, and A-32@4.2.0 decouples plan-path from single unresolved phase", () => {
    const { basic, advanced } = createModule3Fixture({ includeCombo: false });
    advanced.archetypeClassification = {
      schemaVersion: "ArchetypeClassification@2",
      primaryStyle: "Engine",
      primaryTheme: "enchantress",
      primaryLabel: "Enchantress / Rooms",
      runnerUpStyle: "Engine",
      runnerUpTheme: "rooms",
      runnerUpLabel: "Rooms",
      clarity: "strong",
      styleShares: { Aggro: 0.05, Engine: 0.85, Control: 0.05, Combo: 0.05 },
      dominantCreatureType: null,
      topThemes: [
        {
          style: "Engine",
          theme: "enchantress",
          label: "Enchantress",
          points: 100,
          supportingOracleIds: [basic.cardFacts[0].oracleId],
        },
      ],
    };
    advanced.basicHandoffHash = hash(basic);

    const packet = buildA31ReviewRequestPacket(basic, advanced);
    expect(packet.nodeVersion).toBe("3.5.0");
    expect(packet.archetypeContext?.primaryLabel).toBe("Enchantress / Rooms");
    expect(packet.rulesAuditChecklist?.some((c) => c.includes("CR 707.12"))).toBe(true);
    expect(
      packet.rulesAuditChecklist?.some((c) =>
        c.includes("Surgical revisions over wholesale rejection"),
      ),
    ).toBe(true);

    // Mark 1 phase unresolved while other phases stay accepted -> plan paths MUST stay accepted!
    const latePhase = packet.catalog.items.find((i) => i.kind === "plan-phase")!;
    const pkg = buildValidReviewPackage(basic, advanced, {
      verdictOverride: { [latePhase.itemId]: "unresolved" },
    });
    const ledger = buildFinalLedgerV2(advanced, validateOnlineReviewV2(basic, advanced, pkg));
    expect(ledger.nodeVersion).toBe("4.4.0");
    expect(ledger.finalPlan.acceptedPathCount).toBe(advanced.initialPlan.paths.length);
  });

  it("Mana-Screw + M1: distinguishes 21-land dense-fast-mana cEDH (contained) vs 15-land light-fast-mana (critical) vs 30-land 0-fast-mana 3.4 MV (warning)", () => {
    const runScenario = (opts: {
      lands: number;
      weightedFast: number;
      m1UnderTwo: number;
      avgMv: number;
      t4Drop: number;
    }) => {
      const { basic, advanced } = createModule3Fixture({ includeCombo: false });
      basic.manaAnalysis.quantities.totalLandSources = opts.lands;
      basic.manaAnalysis.quantities.frontLandCount = opts.lands;
      basic.manaAnalysis.quantities.alwaysTappedLands = 0;
      basic.manaAnalysis.quantities.untappedLands = opts.lands;
      basic.manaAnalysis.landDrops[3].probability = opts.t4Drop;
      basic.manaAnalysis.openingManaProfile = {
        librarySize: 99,
        totalLandSources: opts.lands,
        weightedFastManaSources: opts.weightedFast,
        effectiveOpeningManaSources: opts.lands + opts.weightedFast,
        conditionalFastMana: [],
        landDiscardFrictionOracleIds: [],
        raw7Card: {
          zeroLandProbability: 0.17,
          zeroToOneLandProbability: 0.48,
          underTwoManaProbability: Math.sqrt(opts.m1UnderTwo),
          keepableOpeningProbability: 1 - Math.sqrt(opts.m1UnderTwo),
        },
        withOneFreeMulligan: {
          zeroLandProbability: 0.05,
          zeroToOneLandProbability: 0.15,
          underTwoManaProbability: opts.m1UnderTwo,
          keepableOpeningProbability: 1 - opts.m1UnderTwo,
        },
      };
      for (const f of basic.cardFacts) {
        if (!(f.faces[0]?.typeLine ?? "").toLowerCase().includes("land")) {
          f.manaValue = opts.avgMv;
        }
      }
      // Give fast-mana producers matching weightedFast so expectedManaAtTurn reflects it
      basic.capabilityFeatures.manaProducers =
        opts.weightedFast > 0
          ? Array.from({ length: Math.round(opts.weightedFast) }, (_, i) => ({
              oracleId: `fm-${i}`,
              zone: "main" as const,
              quantity: 1,
              manaValue: 0,
              isCreature: false,
              hasHaste: true,
              consumesSource: false,
              producedColors: ["R"],
              netManaAmount: 1,
            }))
          : [];
      advanced.basicHandoffHash = hash(basic);
      const ledger = buildFinalLedgerV2(
        advanced,
        validateOnlineReviewV2(basic, advanced, buildValidReviewPackage(basic, advanced)),
      );
      return analyzeJointFeasibility(basic, advanced, ledger, FEASIBILITY_POLICY_V1);
    };

    // 1. 21-land cEDH with 8.64 weighted fast mana, 2.0 MV -> NO critical mana-screw alarm!
    const cedh = runScenario({
      lands: 21,
      weightedFast: 8.64,
      m1UnderTwo: 0.08,
      avgMv: 2.0,
      t4Drop: 0.25,
    });
    expect(cedh.manaScrewProfile?.riskLevel).toBe("none");
    expect(
      cedh.diagnostics.some((d) => d.category === "mana-bottleneck" && d.severity === "critical"),
    ).toBe(false);

    // 2. 15-land light fast mana -> CRITICAL mana-screw risk!
    const extreme15 = runScenario({
      lands: 15,
      weightedFast: 3.0,
      m1UnderTwo: 0.24,
      avgMv: 2.3,
      t4Drop: 0.1,
    });
    expect(extreme15.manaScrewProfile?.riskLevel).toBe("critical");
    expect(
      extreme15.diagnostics.some(
        (d) => d.category === "mana-bottleneck" && d.severity === "critical",
      ),
    ).toBe(true);

    // 3. 30-land 0-fast-mana 3.4 MV non-cEDH -> WARNING mana-screw risk!
    const greedy30 = runScenario({
      lands: 30,
      weightedFast: 0,
      m1UnderTwo: 0.15,
      avgMv: 3.4,
      t4Drop: 0.62,
    });
    expect(greedy30.manaScrewProfile?.riskLevel).toBe("warning");
    expect(
      greedy30.diagnostics.some(
        (d) => d.category === "mana-bottleneck" && d.severity === "warning",
      ),
    ).toBe(true);
  });

  it("G2: classifies low-curve fast-mana Turbo-Storm as 'fast' and counts commander-gated support cards in commanderFragilityOverall", () => {
    const { basic, advanced } = createModule3Fixture({ includeCombo: false });
    for (const f of basic.cardFacts) {
      if (!(f.faces[0]?.typeLine ?? "").toLowerCase().includes("land")) {
        f.manaValue = 1.8;
      }
    }
    basic.manaAnalysis.openingManaProfile = {
      librarySize: 99,
      totalLandSources: 21,
      weightedFastManaSources: 8.5,
      effectiveOpeningManaSources: 29.5,
      conditionalFastMana: [],
      landDiscardFrictionOracleIds: [],
      raw7Card: {
        zeroLandProbability: 0.18,
        zeroToOneLandProbability: 0.45,
        underTwoManaProbability: 0.22,
        keepableOpeningProbability: 0.68,
      },
      withOneFreeMulligan: {
        zeroLandProbability: 0.06,
        zeroToOneLandProbability: 0.15,
        underTwoManaProbability: 0.08,
        keepableOpeningProbability: 0.89,
      },
    };
    const baseLedger = buildFinalLedgerV2(
      advanced,
      validateOnlineReviewV2(basic, advanced, buildValidReviewPackage(basic, advanced)),
    );
    const baseFeas = analyzeJointFeasibility(basic, advanced, baseLedger, FEASIBILITY_POLICY_V1);
    expect(baseFeas.planSpeedTier).toBe("fast");

    // Add 3 commander-gated support spells (Fierce Guardianship / Deflecting Swat / Jeska's Will pattern)
    basic.cardFacts[2].faces[0].oracleText =
      "If you control a commander, you may cast this spell without paying its mana cost. Counter target noncreature spell.";
    basic.cardFacts[3].faces[0].oracleText =
      "If you control a commander, you may cast this spell without paying its mana cost. You may choose new targets for target spell or ability.";
    basic.cardFacts[4].faces[0].oracleText =
      "Choose one. If you control a commander as you cast this spell, you may choose both.";
    advanced.basicHandoffHash = hash(basic);
    const gatedLedger = buildFinalLedgerV2(
      advanced,
      validateOnlineReviewV2(basic, advanced, buildValidReviewPackage(basic, advanced)),
    );
    const gatedFeas = analyzeJointFeasibility(basic, advanced, gatedLedger, FEASIBILITY_POLICY_V1);
    expect(gatedFeas.commanderFragilityOverall).toBeGreaterThan(
      baseFeas.commanderFragilityOverall + 0.1,
    );
  });

  it("G3 & E1 & G4: computes exact Room-face combo startup mana (10), records prerequisiteBucket, and blocks incomplete-loop Bracket promotion", () => {
    const { basic, advanced } = createModule3Fixture({ includeCombo: true });
    const route = advanced.knownCombos.routeGroups.routes[0];
    const [idA, idB] = route.components;
    const fA = basic.cardFacts.find((f) => f.oracleId === idA)!;
    const fB = basic.cardFacts.find((f) => f.oracleId === idB)!;

    // Ghostly Dancers (5) + Secret Arcade // Dusty Parlor (5 on Secret Arcade, 3 on Dusty Parlor)
    fA.name = "Ghostly Dancers";
    fA.manaValue = 5;
    fA.faces[0].manaCost = "{3}{W}{W}";
    fB.name = "Secret Arcade // Dusty Parlor";
    fB.layout = "split";
    fB.manaValue = 8;
    fB.faces = [
      {
        ...fB.faces[0],
        faceIndex: 0,
        name: "Secret Arcade",
        manaCost: "{3}{W}{W}",
        typeLine: "Enchantment — Room",
        oracleText: "Permanents you control are enchantments.",
      },
      {
        ...fB.faces[0],
        faceIndex: 1,
        name: "Dusty Parlor",
        manaCost: "{2}{W}",
        typeLine: "Enchantment — Room",
        oracleText: "Put a +1/+1 counter on target creature.",
      },
    ];
    const cand = advanced.knownCombos.retrieval.candidates[0];
    cand.sourceProcedure.manaNeeded = { status: "missing" };
    cand.sourceProcedure.description = {
      status: "present",
      value:
        "Cast Ghostly Dancers with Secret Arcade unlocked to infinitely trigger enchantment ETBs.",
    };
    const assm = advanced.knownCombos.assessments[0];
    assm.verdict = "unresolved";
    assm.gapSeverity = "resolvable-in-module3";
    assm.prerequisiteBucket = "incomplete-loop-needs-in-deck-outlet";
    assm.gaps = [
      "Mandatory infinite loop under CR 104.4b; requires an additional in-deck outlet or loop-breaker.",
    ];
    advanced.basicHandoffHash = hash(basic);

    const ledger = buildFinalLedgerV2(
      advanced,
      validateOnlineReviewV2(basic, advanced, buildValidReviewPackage(basic, advanced)),
    );
    const feas = analyzeJointFeasibility(basic, advanced, ledger, FEASIBILITY_POLICY_V1);
    const combo = feas.comboFeasibilities[0];
    expect(combo.manaThreshold).toBe(10);
    expect(combo.prerequisiteBucket).toBe("incomplete-loop-needs-in-deck-outlet");
    expect(combo.comboDisposition).toBe("unresolved-condition");

    // G4: R-42 MUST NOT promote incomplete-loop-needs-in-deck-outlet to active 2-card combo Bracket hit!
    const bracket = assessBracketV2(
      basic,
      ledger,
      feas,
      BRACKET_RULE_POLICY_V2,
      COMMANDER_BRACKET_POLICY_SNAPSHOT,
      null,
    );
    expect(bracket.activeTwoCardComboCount).toBe(0);
    expect(
      bracket.hits.some(
        (h) => h.rule === "two-card-combo-early" || h.rule === "two-card-combo-late",
      ),
    ).toBe(false);
  });

  it("Structural Roles (R-40 & R-43): opponent-driven Mystic Remora & selection+draw Ponder outscore blind draw/pure scry; setup-dependent Warstorm Surge scores low vs Swords; R-43 emits plain-English playerSummary", () => {
    const buildDeckWithRole = (
      fineRoles: NonNullable<
        ReturnType<typeof createModule3Fixture>["basic"]["capabilityFeatures"]["fineRoles"]
      >,
      mvOverride = 1,
    ) => {
      const { basic, advanced } = createModule3Fixture({ includeCombo: false });
      basic.capabilityFeatures.roles = [];
      basic.capabilityFeatures.fineRoles = fineRoles;
      for (const fr of fineRoles) {
        const f = basic.cardFacts.find((c) => c.oracleId === fr.oracleId);
        if (f) f.manaValue = mvOverride;
      }
      advanced.basicHandoffHash = hash(basic);
      const ledger = buildFinalLedgerV2(
        advanced,
        validateOnlineReviewV2(basic, advanced, buildValidReviewPackage(basic, advanced)),
      );
      const feas = analyzeJointFeasibility(basic, advanced, ledger, FEASIBILITY_POLICY_V1);
      const fv = aggregateDeckFeaturesV2(basic, advanced, ledger, feas, ATTRIBUTION_POLICY_V1);
      return { basic, advanced, fv, feas, ledger };
    };

    const sampleIds = createModule3Fixture({ includeCombo: false })
      .basic.cardFacts.slice(1, 5)
      .map((f) => f.oracleId);
    const mkFine = (
      oracleId: string,
      majorCategory: "draw-selection" | "interaction",
      fineRole: "card-draw" | "cantrip" | "card-selection" | "spot-removal",
      repeatable: boolean,
      efficiencyHint: "active" | "passive-engine",
      structuralTraits: {
        agency: "self-contained" | "opponent-driven" | "setup-dependent";
        timing: "instant-speed" | "sorcery-speed" | "static-or-triggered";
        drawQuality?: "selection-plus-draw" | "blind-draw" | "pure-topdeck-selection";
        lookDepth?: number;
        cardsToHand?: number;
      },
    ) => ({
      entryId: hash({ oracleId, fineRole }),
      oracleId,
      zone: "main" as const,
      quantity: 1,
      majorCategory,
      fineRole,
      repeatable,
      efficiencyHint,
      structuralTraits,
      evidenceSource: "rule-pattern" as const,
    });

    // 1. Selection+Draw (Ponder: look 3 take 1) MUST outscore identical-cost Blind Draw (look 1 take 1) and Pure Scry (cardsToHand=0)
    const selPlusDraw = buildDeckWithRole(
      sampleIds.map((id) =>
        mkFine(id, "draw-selection", "cantrip", false, "active", {
          agency: "self-contained",
          timing: "sorcery-speed",
          drawQuality: "selection-plus-draw",
          lookDepth: 3,
          cardsToHand: 1,
        }),
      ),
      1,
    );
    const blindDraw = buildDeckWithRole(
      sampleIds.map((id) =>
        mkFine(id, "draw-selection", "cantrip", false, "active", {
          agency: "self-contained",
          timing: "sorcery-speed",
          drawQuality: "blind-draw",
          lookDepth: 1,
          cardsToHand: 1,
        }),
      ),
      1,
    );
    const pureScry = buildDeckWithRole(
      sampleIds.map((id) =>
        mkFine(id, "draw-selection", "card-selection", true, "active", {
          agency: "setup-dependent",
          timing: "static-or-triggered",
          drawQuality: "pure-topdeck-selection",
          lookDepth: 1,
          cardsToHand: 0,
        }),
      ),
      1,
    );
    const oppRemora = buildDeckWithRole(
      sampleIds.map((id) =>
        mkFine(id, "draw-selection", "card-draw", true, "active", {
          agency: "opponent-driven",
          timing: "static-or-triggered",
          drawQuality: "blind-draw",
          lookDepth: 1,
          cardsToHand: 1,
        }),
      ),
      1,
    );
    expect(selPlusDraw.fv.features.drawEfficiencyScore).toBeGreaterThan(
      blindDraw.fv.features.drawEfficiencyScore,
    );
    expect(blindDraw.fv.features.drawEfficiencyScore).toBeGreaterThan(
      pureScry.fv.features.drawEfficiencyScore,
    );
    expect(oppRemora.fv.features.drawEfficiencyScore).toBeGreaterThan(
      selPlusDraw.fv.features.drawEfficiencyScore,
    );

    // 2. Active instant spot-removal (1 MV Swords) MUST vastly outscore 6 MV setup-dependent Warstorm Surge in R-40
    const activeRemoval = buildDeckWithRole(
      sampleIds.map((id) =>
        mkFine(id, "interaction", "spot-removal", false, "active", {
          agency: "self-contained",
          timing: "instant-speed",
        }),
      ),
      1,
    );
    const passiveRemoval = buildDeckWithRole(
      sampleIds.map((id) =>
        mkFine(id, "interaction", "spot-removal", true, "passive-engine", {
          agency: "setup-dependent",
          timing: "static-or-triggered",
        }),
      ),
      6,
    );
    expect(activeRemoval.fv.features.interactionEfficiency).toBeGreaterThan(
      passiveRemoval.fv.features.interactionEfficiency * 4,
    );

    // 3. G6: R-43 emits plain-English playerSummary without claiming win-rate calibration
    const power = evaluatePowerV3({
      basic: activeRemoval.basic,
      advanced: activeRemoval.advanced,
      ledger: activeRemoval.ledger,
      feasibility: activeRemoval.feas,
      featureVector: activeRemoval.fv,
      policy: HEURISTIC_POWER_POLICY_V3,
    }).powerEstimate;
    const conf = assessEvidenceConfidenceV2({
      featureVector: activeRemoval.fv,
      ledger: activeRemoval.ledger,
      feasibility: activeRemoval.feas,
      powerEstimate: power,
      confidencePolicy: EVIDENCE_CONFIDENCE_POLICY_V2,
      powerPolicy: HEURISTIC_POWER_POLICY_V3,
    });
    expect(conf.nodeVersion).toBe("2.3.0");
    expect(conf.playerSummary).toBeDefined();
    expect(conf.playerSummary).toContain("completeness and stability");
  });

  it("Combo Fix 3: multi-card pile tutor + 1-step tutor chaining boosts 3-card graveyard combo reachability, while respecting zone compatibility", () => {
    const setupComboDeck = (opts: { includePileAndChain: boolean; graveyardEnabled: boolean }) => {
      const { basic, advanced } = createModule3Fixture({ includeCombo: true });
      const route = advanced.knownCombos.routeGroups.routes[0];
      const [c1, c2] = route.components;
      // Make it a 3-card mainboard combo using 3 distinct nonland cards
      const c3 = basic.cardFacts.find(
        (f) =>
          f.oracleId !== c1 &&
          f.oracleId !== c2 &&
          !f.faces[0].cardTypes.includes("Land") &&
          !basic.snapshot.commanders.some((cm) => cm.oracleId === f.oracleId),
      )!.oracleId;
      route.components = [c1, c2, c3];

      const f1 = basic.cardFacts.find((f) => f.oracleId === c1)!;
      const f2 = basic.cardFacts.find((f) => f.oracleId === c2)!;
      const f3 = basic.cardFacts.find((f) => f.oracleId === c3)!;
      f1.manaValue = 2;
      f1.faces[0].manaCost = "{1}{R}";
      f1.faces[0].oracleText = opts.graveyardEnabled
        ? "Each nonland card in your graveyard has escape. The escape cost is equal to the card's mana cost plus exile three other cards from your graveyard."
        : "Whenever you cast a spell, untap target permanent.";
      f2.manaValue = 0;
      f2.faces[0].manaCost = "{0}";
      f2.faces[0].oracleText =
        "Discard your hand, Sacrifice this artifact: Add three mana of any one color.";
      f3.manaValue = 2;
      f3.faces[0].manaCost = "{1}{U}";
      f3.faces[0].oracleText = "Target player mills three cards. Storm.";

      // Ensure retrieval candidate reflects 3 components and direct-win produces
      const cand = advanced.knownCombos.retrieval.candidates[0];
      const mkComp = (f: typeof f1, zone: string) => ({
        oracleId: f.oracleId,
        name: f.name,
        sourceName: f.name,
        requiredQuantity: 1,
        sourceUsedFace: { status: "missing" as const },
        sourceZoneLocations: { status: "present" as const, value: [zone] },
        sourceMustBeCommander: { status: "present" as const, value: false },
      });
      cand.components = [
        mkComp(f1, "B"),
        mkComp(f2, opts.graveyardEnabled ? "G" : "H"),
        mkComp(f3, "H"),
      ];
      cand.sourceProcedure.manaNeeded = { status: "present", value: "{2}{U}{R}" };
      cand.sourceProcedure.produces = {
        status: "present",
        value: [{ name: "Near-infinite mill", quantity: 1 }],
      };
      const baseUse = cand.sourceProcedure.uses[0];
      cand.sourceProcedure.uses = [
        { ...baseUse, zoneLocations: { status: "present", value: ["B"] } },
        {
          ...baseUse,
          zoneLocations: { status: "present", value: [opts.graveyardEnabled ? "G" : "H"] },
        },
        { ...baseUse, zoneLocations: { status: "present", value: ["H"] } },
      ];
      advanced.knownCombos.assessments[0].verdict = "supported";
      advanced.knownCombos.assessments[0].gaps = [];
      advanced.knownCombos.assessments[0].prerequisiteBucket = "none";

      // Clear any pre-existing tutors so baseline is pure natural draw
      basic.staticSearchPools = [];

      if (opts.includePileAndChain) {
        const pileCard = basic.cardFacts.find(
          (f) =>
            ![c1, c2, c3].includes(f.oracleId) &&
            !f.faces[0].cardTypes.includes("Land") &&
            !basic.snapshot.commanders.some((cm) => cm.oracleId === f.oracleId),
        )!;
        const chainCard = basic.cardFacts.find(
          (f) =>
            ![c1, c2, c3, pileCard.oracleId].includes(f.oracleId) &&
            !f.faces[0].cardTypes.includes("Land") &&
            !basic.snapshot.commanders.some((cm) => cm.oracleId === f.oracleId),
        )!;
        pileCard.manaValue = 4;
        pileCard.faces[0].manaCost = "{3}{U}";
        pileCard.faces[0].oracleText =
          "Search your library for up to four cards with different names and reveal them. Target opponent chooses two of those cards. Put the chosen cards into your graveyard and the rest into your hand.";
        chainCard.manaValue = 1;
        chainCard.faces[0].manaCost = "{U}";
        chainCard.faces[0].oracleText =
          "Search your library for an instant or sorcery card, reveal it, then shuffle and put that card on top.";

        basic.staticSearchPools.push(
          {
            oracleId: pileCard.oracleId,
            zone: "main",
            status: "exact",
            qualifier: "up to four cards with different names",
            count: 3,
            candidateOracleIds: [c1, c2, c3],
          },
          {
            oracleId: chainCard.oracleId,
            zone: "main",
            status: "exact",
            qualifier: "instant or sorcery card",
            count: 1,
            candidateOracleIds: [pileCard.oracleId],
          },
        );
      }

      advanced.basicHandoffHash = hash(basic);
      const ledger = buildFinalLedgerV2(
        advanced,
        validateOnlineReviewV2(basic, advanced, buildValidReviewPackage(basic, advanced)),
      );
      const feas = analyzeJointFeasibility(basic, advanced, ledger, FEASIBILITY_POLICY_V1);
      return feas.comboFeasibilities[0];
    };

    const gyNoPile = setupComboDeck({ includePileAndChain: false, graveyardEnabled: true });
    const gyWithPile = setupComboDeck({ includePileAndChain: true, graveyardEnabled: true });
    const nonGyNoPile = setupComboDeck({ includePileAndChain: false, graveyardEnabled: false });
    const nonGyWithPile = setupComboDeck({ includePileAndChain: true, graveyardEnabled: false });

    // Opponent-split hand+gy pile tutor + 1-step chain dramatically boosts 3-card graveyard combo at T5 & T7
    expect(gyWithPile.turn5JointProbability).toBeGreaterThan(gyNoPile.turn5JointProbability * 3);
    expect(gyWithPile.turn7JointProbability).toBeGreaterThan(gyNoPile.turn7JointProbability * 3);

    // Non-graveyard combo does NOT receive full-pile assembly boost from an opponent-split hand+gy tutor
    expect(nonGyWithPile.turn7JointProbability).toBeLessThan(0.05);
    expect(gyWithPile.turn7JointProbability).toBeGreaterThan(
      nonGyWithPile.turn7JointProbability * 3,
    );
  });

  it("Combo Fix 4 (Zero-Cliff Cumulative Union Probability): accumulates multiple low-prob rules-verified combos smoothly while keeping 1% jank near zero and bounding shared-bottleneck variants", () => {
    const buildMultiRouteScenario = (opts: {
      routeCount: number;
      sharedBottleneck: boolean;
      t5: number;
      t7: number;
      t10: number;
      unionT5: number;
      unionT7: number;
      unionT10: number;
    }) => {
      const { basic, advanced } = createModule3Fixture({ includeCombo: true });
      advanced.basicHandoffHash = hash(basic);
      const ledger = buildFinalLedgerV2(
        advanced,
        validateOnlineReviewV2(basic, advanced, buildValidReviewPackage(basic, advanced)),
      );
      const feas = analyzeJointFeasibility(basic, advanced, ledger, FEASIBILITY_POLICY_V1);

      const baseComboFeas = feas.comboFeasibilities[0];
      const nonlands = basic.cardFacts.filter((f) => !f.faces[0].cardTypes.includes("Land"));
      const sharedCore = nonlands[0].oracleId;
      advanced.knownCombos.routeGroups.routes = [];
      advanced.knownCombos.routeGroups.overlaps = [];
      ledger.comboStatuses = [];
      feas.comboFeasibilities = [];

      const routeIds: string[] = [];
      for (let i = 0; i < opts.routeCount; i += 1) {
        const rid = `route-cum-${i}`;
        routeIds.push(rid);
        const a = opts.sharedBottleneck ? sharedCore : nonlands[(i * 2) % nonlands.length].oracleId;
        const b = nonlands[(i * 2 + 1) % nonlands.length].oracleId;
        const comps = a === b ? [a, nonlands[(i * 2 + 2) % nonlands.length].oracleId] : [a, b];

        advanced.knownCombos.routeGroups.routes.push({
          routeId: rid,
          components: comps,
          templateOracleIds: [],
          candidateIds: [`cand-${i}`],
          maxConditionalValue: 4,
        });
        ledger.comboStatuses.push({
          candidateId: `cand-${i}`,
          routeId: rid,
          priorVerdict: "supported",
          finalVerdict: "accepted",
          gapSeverity: "none",
          baseValue: 4,
          conditionalBaseValue: 4,
          components: comps,
          templateOracleIds: [],
          outletKinds: ["game-end"],
        });
        feas.comboFeasibilities.push({
          ...baseComboFeas,
          targetId: rid,
          targetKind: "combo-route",
          status: "infeasible",
          comboDisposition: "low-probability-in-window",
          outletCategory: "direct-win",
          prerequisiteBucket: "none",
          slotCount: 3,
          commandZoneSlots: 0,
          tutorAssistedSlots: 0,
          manaThreshold: 5,
          earliestViableTurn: null,
          typicalViableTurn: null,
          turn5JointProbability: opts.t5,
          turn7JointProbability: opts.t7,
          turn10JointProbability: opts.t10,
          zoneSupplySatisfied: true,
          blockingFactors: [],
          timeline: Array.from({ length: 10 }, (_, idx) => {
            const t = idx + 1;
            const p = t <= 5 ? opts.t5 : t <= 7 ? opts.t7 : opts.t10;
            return {
              turn: t,
              acquisitionProbability: p,
              manaProbability: 1,
              zoneTimingFactor: 1,
              jointProbability: p,
            };
          }),
        });
      }

      if (opts.sharedBottleneck) {
        for (let i = 0; i < routeIds.length; i += 1) {
          for (let j = i + 1; j < routeIds.length; j += 1) {
            advanced.knownCombos.routeGroups.overlaps.push({
              routes: [routeIds[i], routeIds[j]],
              sharedOracleIds: [sharedCore],
              sharedRole: "core-component",
            });
          }
        }
      }

      feas.deckWinLineReachability = {
        schemaVersion: "DeckWinLineReachability@1",
        evaluationMethod: "deduplicated-family-inclusion-exclusion-bounds",
        precisionNote: "test",
        uniqueVerifiedRouteCount: opts.routeCount,
        mergedFamilyCount: opts.sharedBottleneck ? 1 : opts.routeCount,
        sharedBottleneckOracleIds: opts.sharedBottleneck ? [sharedCore] : [],
        deckOutletOracleIds: [],
        families: [],
        timeline: Array.from({ length: 10 }, (_, idx) => {
          const t = idx + 1;
          const p = t <= 5 ? opts.unionT5 : t <= 7 ? opts.unionT7 : opts.unionT10;
          return {
            turn: t,
            engineLowerBound: p,
            engineEstimate: p,
            engineUpperBound: p,
            winConvertedLowerBound: p,
            winConvertedEstimate: p,
            winConvertedUpperBound: p,
          };
        }),
        earliestAnyEngineTurn: opts.unionT7 >= 0.25 ? 7 : null,
        typicalAnyEngineTurn: opts.unionT10 >= 0.5 ? 10 : null,
        earliestAnyWinLineTurn: opts.unionT7 >= 0.25 ? 7 : null,
        typicalAnyWinLineTurn: opts.unionT10 >= 0.5 ? 10 : null,
      };

      return aggregateDeckFeaturesV2(basic, advanced, ledger, feas, ATTRIBUTION_POLICY_V1);
    };

    // 1. Six independent 12% T10 rules-verified lines accumulate smoothly (ZERO 18% cliff!)
    const sixIndep = buildMultiRouteScenario({
      routeCount: 6,
      sharedBottleneck: false,
      t5: 0.04,
      t7: 0.08,
      t10: 0.12,
      unionT5: 0.22,
      unionT7: 0.39,
      unionT10: 0.54,
    });
    expect(sixIndep.attribution.totals.effectiveComboContribution).toBeGreaterThan(1.0);
    expect(sixIndep.features.effectiveComboPressure).toBeGreaterThan(0.5);

    // 2. Single 1% T10 jank combo stays near zero (no casual inflation!)
    const singleJank = buildMultiRouteScenario({
      routeCount: 1,
      sharedBottleneck: false,
      t5: 0.002,
      t7: 0.005,
      t10: 0.01,
      unionT5: 0.002,
      unionT7: 0.005,
      unionT10: 0.01,
    });
    expect(singleJank.features.effectiveComboPressure).toBeLessThan(0.05);

    // 3. Six overlapping routes sharing 1 bottleneck stay strictly below 6 independent routes
    const sixShared = buildMultiRouteScenario({
      routeCount: 6,
      sharedBottleneck: true,
      t5: 0.04,
      t7: 0.08,
      t10: 0.12,
      unionT5: 0.06,
      unionT7: 0.11,
      unionT10: 0.16,
    });
    expect(sixShared.attribution.totals.effectiveComboContribution).toBeLessThan(
      sixIndep.attribution.totals.effectiveComboContribution,
    );
    expect(sixShared.features.effectiveComboPressure).toBeLessThan(
      sixIndep.features.effectiveComboPressure,
    );
  });

  it("Combo Fix 2 & 5: upgrades direct-win legacy finite-benefit combos to baseValue 4 in R-40 and scales Storm closer score by Storm engine density", () => {
    const buildStormDeck = (stormSupportCount: number) => {
      const { basic, advanced } = createModule3Fixture({ includeCombo: true });
      const nonlands = basic.cardFacts.filter((f) => !f.faces[0].cardTypes.includes("Land"));
      nonlands[0].faces[0].oracleText = "Target player mills three cards. Storm.";
      basic.capabilityFeatures.fineRoles = nonlands
        .slice(1, 1 + stormSupportCount)
        .map((f, idx) => ({
          entryId: `storm-sup-${idx}`,
          oracleId: f.oracleId,
          zone: "main" as const,
          quantity: 1,
          majorCategory: "mana-acceleration" as const,
          fineRole: "ritual-burst" as const,
          repeatable: false,
          efficiencyHint: "active" as const,
          evidenceSource: "rule-pattern" as const,
        }));

      // Simulate legacy S-23 artifact that labeled a direct-win route as finite-benefit (conditionalBaseValue = 1)
      const cand = advanced.knownCombos.retrieval.candidates[0];
      cand.sourceProcedure.produces = {
        status: "present",
        value: [{ name: "Near-infinite mill", quantity: 1 }],
      };
      advanced.basicHandoffHash = hash(basic);
      const ledger = buildFinalLedgerV2(
        advanced,
        validateOnlineReviewV2(basic, advanced, buildValidReviewPackage(basic, advanced)),
      );
      ledger.comboStatuses[0].baseValue = 1;
      ledger.comboStatuses[0].conditionalBaseValue = 1;

      const feas = analyzeJointFeasibility(basic, advanced, ledger, FEASIBILITY_POLICY_V1);
      const fv = aggregateDeckFeaturesV2(basic, advanced, ledger, feas, ATTRIBUTION_POLICY_V1);
      return { feas, fv };
    };

    const lowStorm = buildStormDeck(0);
    const highStorm = buildStormDeck(14);

    // Direct-win Spellbook output gets baseValue = 4 even when legacy ledger had 1 (rawValue > 1.0 proves upgrade since max feasibilityFactor <= 1.0)
    expect(lowStorm.feas.comboFeasibilities[0].outletCategory).toBe("direct-win");
    expect(lowStorm.fv.attribution.activeComboRoutes[0].rawValue).toBeGreaterThan(1.0);

    // Storm closer scales strictly higher in a real Storm engine deck than in a zero-support deck
    expect(highStorm.fv.features.decisiveNonComboCloserScore).toBeGreaterThan(
      lowStorm.fv.features.decisiveNonComboCloserScore,
    );
  });

  it("R-40 & R-41@2.2.0 Resilience fix: weights protectionCounterDensity by MV & timing and removes the 4.8/10 free additive floor", () => {
    const buildProtectionDeck = (kind: "free-instant" | "slow-permanent") => {
      const { basic, advanced } = createModule3Fixture({ includeCombo: false });
      const nonlands = basic.cardFacts.filter((f) => !f.faces[0].cardTypes.includes("Land"));
      const targets = nonlands.slice(0, 3);
      basic.capabilityFeatures.roles = [];
      basic.capabilityFeatures.fineRoles = targets.map((f, idx) => {
        if (kind === "free-instant") {
          f.manaValue = 1;
          f.faces[0].cardTypes = ["Instant"];
          f.faces[0].typeLine = "Instant";
          f.faces[0].manaCost = "{U}";
          f.faces[0].oracleText = "Counter target noncreature spell.";
        } else {
          f.manaValue = 4;
          f.faces[0].cardTypes = ["Enchantment"];
          f.faces[0].typeLine = "Enchantment";
          f.faces[0].manaCost = "{3}{W}";
          f.faces[0].oracleText = "Enchantments you control have hexproof.";
        }
        return {
          entryId: `prot-${kind}-${idx}`,
          oracleId: f.oracleId,
          zone: "main" as const,
          quantity: 1,
          majorCategory: "interaction" as const,
          fineRole:
            kind === "free-instant" ? ("counterspell" as const) : ("protection-evasion" as const),
          repeatable: kind === "slow-permanent",
          efficiencyHint:
            kind === "free-instant" ? ("active" as const) : ("passive-engine" as const),
          structuralTraits: {
            timing:
              kind === "free-instant"
                ? ("instant-speed" as const)
                : ("static-or-triggered" as const),
            agency: "self-contained" as const,
          },
          evidenceSource: "rule-pattern" as const,
        };
      });
      advanced.basicHandoffHash = hash(basic);
      const ledger = buildFinalLedgerV2(
        advanced,
        validateOnlineReviewV2(basic, advanced, buildValidReviewPackage(basic, advanced)),
      );
      const feas = analyzeJointFeasibility(basic, advanced, ledger, FEASIBILITY_POLICY_V1);
      const fv = aggregateDeckFeaturesV2(basic, advanced, ledger, feas, ATTRIBUTION_POLICY_V1);
      return { fv, ledger };
    };

    const fastProt = buildProtectionDeck("free-instant");
    const slowProt = buildProtectionDeck("slow-permanent");
    expect(fastProt.fv.features.protectionCounterDensity).toBeGreaterThan(
      slowProt.fv.features.protectionCounterDensity * 1.8,
    );
  });

  it("R-40 MV-weighted recovery: differentiates fast vs slow recursion", () => {
    const buildRecDeck = (mv: number, manaCost: string) => {
      const { basic, advanced } = createModule3Fixture({ includeCombo: false });
      const nonlands = basic.cardFacts.filter((f) => !f.faces[0].cardTypes.includes("Land"));
      const targets = nonlands.slice(0, 4);
      const targetIds = new Set(targets.map((f) => f.oracleId));
      basic.staticSearchPools = [];
      for (const mc of basic.manaAnalysis.cards) {
        if (targetIds.has(mc.oracleId)) {
          mc.effectiveManaSpentFloor = mv;
          mc.castableManaValue = mv;
        }
      }
      basic.capabilityFeatures.roles = targets.map((f, idx) => {
        f.manaValue = mv;
        f.faces[0].manaCost = manaCost;
        f.faces[0].oracleText = "Return target card from your graveyard to your hand.";
        return {
          roleId: hash(`rec-${mv}-${idx}`),
          oracleId: f.oracleId,
          zone: "main" as const,
          quantity: 1,
          faceIndex: 0,
          definitionId: `def-rec-${idx}`,
          locator: "face[0].oracleText",
          role: "recursion" as const,
          subRole: null,
          operation: "return_from_graveyard",
          subject: "controller" as const,
          pattern: "consumes-source" as const,
          repeatable: false,
          status: "confirmed" as const,
        };
      });
      advanced.basicHandoffHash = hash(basic);
      const ledger = buildFinalLedgerV2(
        advanced,
        validateOnlineReviewV2(basic, advanced, buildValidReviewPackage(basic, advanced)),
      );
      const feas = analyzeJointFeasibility(basic, advanced, ledger, FEASIBILITY_POLICY_V1);
      const fv = aggregateDeckFeaturesV2(basic, advanced, ledger, feas, ATTRIBUTION_POLICY_V1);
      return { fv, ledger };
    };

    const fastRec = buildRecDeck(2, "{1}{G}");
    const slowRec = buildRecDeck(7, "{5}{B}{B}");
    expect(fastRec.fv.features.recoveryEfficiencyFactor!).toBeGreaterThan(
      slowRec.fv.features.recoveryEfficiencyFactor! * 2.5,
    );
  });

  it("R-42@2.2.0 Option A: separates gameplay-performance Bracket from official rule floor (CS036 B2 w/ Floor 3 notice; 0-GC strong control B3 w/ Floor 1/2)", () => {
    // 1. Casual slow deck with 1 isolated Game Changer (Underworld Breach) and 0 combos -> plays like B2, Floor 3 + Rule 0 mismatch note
    const casualGc = createModule3Fixture({
      includeCombo: false,
      includeGameChanger: false,
      includeExtraTurn: false,
    });
    casualGc.basic.cardFacts[1] = {
      ...casualGc.basic.cardFacts[1],
      name: "Underworld Breach",
      manaValue: 2,
      faces: [{ ...casualGc.basic.cardFacts[1].faces[0], name: "Underworld Breach" }],
    };
    const cgLedger = buildFinalLedgerV2(
      casualGc.advanced,
      validateOnlineReviewV2(
        casualGc.basic,
        casualGc.advanced,
        buildValidReviewPackage(casualGc.basic, casualGc.advanced),
      ),
    );
    const cgFeas = analyzeJointFeasibility(
      casualGc.basic,
      casualGc.advanced,
      cgLedger,
      FEASIBILITY_POLICY_V1,
    );
    const cgFv = aggregateDeckFeaturesV2(
      casualGc.basic,
      casualGc.advanced,
      cgLedger,
      cgFeas,
      ATTRIBUTION_POLICY_V1,
    );
    const slowCasualFv = {
      ...cgFv,
      features: {
        ...cgFv.features,
        averageNonlandManaValue: 3.31,
        tappedLandShare: 0.2,
        flexibleTutorCount: 0,
        interactionEfficiency: 0.22,
        effectiveComboPressure: 0,
        decisiveNonComboCloserScore: 0,
        bestPlanTypicalTurn: 10,
        bestPlanTurn7JointProbability: 0.31,
      },
    };
    const cgBracket = assessBracketV2(
      casualGc.basic,
      cgLedger,
      { ...cgFeas, planSpeedTier: "midrange" },
      BRACKET_RULE_POLICY_V2,
      COMMANDER_BRACKET_POLICY_SNAPSHOT,
      null,
      slowCasualFv,
    );
    expect(cgBracket.nodeVersion).toBe("2.3.0");
    expect(cgBracket.floorBracket).toBe(3);
    expect(cgBracket.gameplayBracket).toBe(2);
    expect(cgBracket.recommendedBracket).toBe(2);
    expect(cgBracket.ruleFloorMismatchNote).toContain("Underworld Breach");
    expect(cgBracket.ruleFloorMismatchNote).toContain("Bracket 2");

    // 2. Strong 0-GC control/tutor deck (Keene profile) -> Floor 1, gameplay B3 -> recommendedBracket 3 (no pubstomp in B2)
    const strongCtrl = createModule3Fixture({
      includeCombo: false,
      includeGameChanger: false,
      includeExtraTurn: false,
    });
    const scLedger = buildFinalLedgerV2(
      strongCtrl.advanced,
      validateOnlineReviewV2(
        strongCtrl.basic,
        strongCtrl.advanced,
        buildValidReviewPackage(strongCtrl.basic, strongCtrl.advanced),
      ),
    );
    const scFeas = analyzeJointFeasibility(
      strongCtrl.basic,
      strongCtrl.advanced,
      scLedger,
      FEASIBILITY_POLICY_V1,
    );
    const scFv = aggregateDeckFeaturesV2(
      strongCtrl.basic,
      strongCtrl.advanced,
      scLedger,
      scFeas,
      ATTRIBUTION_POLICY_V1,
    );
    const strongCtrlFv = {
      ...scFv,
      features: {
        ...scFv.features,
        averageNonlandManaValue: 3.31,
        tappedLandShare: 0.43,
        flexibleTutorCount: 6,
        interactionEfficiency: 0.92,
        effectiveComboPressure: 0,
        decisiveNonComboCloserScore: 0.8,
        bestPlanTypicalTurn: 6,
        bestPlanTurn7JointProbability: 0.6,
      },
    };
    const scBracket = assessBracketV2(
      strongCtrl.basic,
      scLedger,
      { ...scFeas, planSpeedTier: "midrange" },
      BRACKET_RULE_POLICY_V2,
      COMMANDER_BRACKET_POLICY_SNAPSHOT,
      null,
      strongCtrlFv,
    );
    expect(scBracket.floorBracket).toBe(1);
    expect(scBracket.gameplayBracket).toBe(3);
    expect(scBracket.recommendedBracket).toBe(3);
    expect(scBracket.ruleFloorMismatchNote).toBeNull();
  });

  it("P2-1: detectDecisiveNonComboClosers excludes self-lose extra turns and detects constrained polymorph & asymmetric reset closers", async () => {
    const { detectDecisiveNonComboClosers } = await import("../evaluation/feature-aggregate-v2");
    const mkFact = (
      oracleId: string,
      name: string,
      zone: "command" | "main",
      manaValue: number,
      cardTypes: string[],
      oracleText: string,
    ) =>
      ({
        oracleId,
        name,
        zone,
        quantity: 1,
        manaValue,
        faces: [
          {
            faceIndex: 0,
            name,
            manaCost: "{R}{R}",
            typeLine: cardTypes.join(" "),
            cardTypes,
            subtypes: [],
            supertypes: [],
            oracleText,
            colors: ["R"],
            power: null,
            toughness: null,
            loyalty: null,
            abilityLines: [],
          },
        ],
      }) as unknown as Parameters<typeof detectDecisiveNonComboClosers>[0][number];

    const facts = [
      mkFact(
        "cmd-pw",
        "Tevesh Szat, Doom of Fools",
        "command",
        5,
        ["Planeswalker"],
        "Create two 0/1 black Thrull creature tokens.",
      ),
      mkFact(
        "ff",
        "Final Fortune",
        "main",
        2,
        ["Instant"],
        "Take an extra turn after this one. At the beginning of that turn's end step, you lose the game.",
      ),
      mkFact(
        "lc",
        "Last Chance",
        "main",
        2,
        ["Sorcery"],
        "Take an extra turn after this one. At the beginning of that turn's end step, you lose the game.",
      ),
      mkFact(
        "tw",
        "Time Warp",
        "main",
        5,
        ["Sorcery"],
        "Target player takes an extra turn after this one.",
      ),
      mkFact(
        "poly1",
        "Transmogrify",
        "main",
        4,
        ["Sorcery"],
        "Exile target creature. Its controller reveals cards from the top of their library until they reveal a creature card, puts that card onto the battlefield, then shuffles.",
      ),
      mkFact(
        "poly2",
        "Divergent Transformations",
        "main",
        7,
        ["Instant"],
        "Exile two target creatures. For each of those creatures, its controller reveals cards from the top of their library until they reveal a creature card, puts that card onto the battlefield, then shuffles.",
      ),
      mkFact(
        "pay1",
        "Razaketh, the Foulblooded",
        "main",
        8,
        ["Creature"],
        "Flying, trample. Pay 2 life, Sacrifice another creature: Search your library for a card.",
      ),
      mkFact("pay2", "Valgavoth, Terror Eater", "main", 9, ["Creature"], "Flying, lifelink."),
      mkFact(
        "oblit",
        "Obliterate",
        "main",
        8,
        ["Sorcery"],
        "This spell can't be countered. Destroy all artifacts, creatures, and lands. They can't be regenerated.",
      ),
    ];

    const detected = detectDecisiveNonComboClosers(facts);
    const byId = new Map(detected.map((d) => [d.oracleId, d.category]));
    expect(byId.has("ff")).toBe(false);
    expect(byId.has("lc")).toBe(false);
    expect(byId.get("tw")).toBe("extra-turn-haymaker");
    expect(byId.get("pay1")).toBe("polymorph-cheat-finisher");
    expect(byId.get("pay2")).toBe("polymorph-cheat-finisher");
    expect(byId.get("oblit")).toBe("asymmetric-reset-closer");

    // Overrun closers with "gain <keyword> and get +X/+X" (Craterhoof / Moonshaker) detected; minor +1/+1 Landfall pump excluded
    const overrunDetected = detectDecisiveNonComboClosers([
      mkFact(
        "hoof",
        "Craterhoof Behemoth",
        "main",
        8,
        ["Creature"],
        "Haste\nWhen this creature enters, creatures you control gain trample and get +X/+X until end of turn, where X is the number of creatures you control.",
      ),
      mkFact(
        "moon",
        "Moonshaker Cavalry",
        "main",
        8,
        ["Creature"],
        "Flying\nWhen this creature enters, creatures you control gain flying and get +X/+X until end of turn, where X is the number of creatures you control.",
      ),
      mkFact(
        "godmaw",
        "Glacier Godmaw",
        "main",
        7,
        ["Creature"],
        "Trample\nLandfall — Whenever a land you control enters, creatures you control get +1/+1 and gain vigilance and haste until end of turn.",
      ),
    ]);
    const overrunMap = new Map(overrunDetected.map((d) => [d.oracleId, d.category]));
    expect(overrunMap.get("hoof")).toBe("mass-overrun");
    expect(overrunMap.get("moon")).toBe("mass-overrun");
    expect(overrunMap.has("godmaw")).toBe(false);
  });

  it("P1-2 regression: D-14 preserves S-23 external-opponent-dependent prerequisiteBucket even when A-31 accepts the combo, preventing false R-42 two-card-combo hits", () => {
    const { basic, advanced } = createModule3Fixture({ includeCombo: true });
    // S-23 marks the 2-card combo rules-valid ("supported") with external-opponent-dependent prerequisiteBucket
    advanced.knownCombos.assessments[0].verdict = "supported";
    advanced.knownCombos.assessments[0].gaps = [];
    advanced.knownCombos.assessments[0].prerequisiteBucket = "external-opponent-dependent";

    const validated = validateOnlineReviewV2(
      basic,
      advanced,
      buildValidReviewPackage(basic, advanced),
    );
    const ledger = buildFinalLedgerV2(advanced, validated);
    expect(ledger.comboStatuses[0]?.finalVerdict).toBe("accepted");

    const feas = analyzeJointFeasibility(basic, advanced, ledger, FEASIBILITY_POLICY_V1);
    expect(feas.comboFeasibilities[0]?.prerequisiteBucket).toBe("external-opponent-dependent");

    const bracket = assessBracketV2(
      basic,
      ledger,
      feas,
      BRACKET_RULE_POLICY_V2,
      COMMANDER_BRACKET_POLICY_SNAPSHOT,
      null,
    );
    expect(
      bracket.hits.some(
        (h) => h.rule === "two-card-combo-late" || h.rule === "two-card-combo-early",
      ),
    ).toBe(false);
  });

  it("R-40 S-21@7.0.0 convergence: prevents sub-event fragmentation inflation on (family, target) and applies within-family hub saturation", () => {
    const { basic, advanced } = createModule3Fixture({ includeCombo: false });
    const cmdId = basic.snapshot.commanders[0].oracleId;
    const mainIds = basic.snapshot.mainboard.map((c) => c.oracleId);

    const buildScoredMech = (splitEvents: boolean, hubCount: number) => {
      const relations: typeof advanced.mechanisms.relations = [];
      const equivalenceGroups: typeof advanced.mechanisms.equivalenceGroups = [];
      let edgeSeq = 1;
      for (let h = 0; h < hubCount; h += 1) {
        const targetId = h === 0 ? cmdId : mainIds[h - 1];
        const sources = mainIds.slice(10, 16); // 6 sources per hub
        const groupsForHub = splitEvents
          ? [
              { event: "gy:surveil-supplies-graveyard", srcs: sources.slice(0, 2) },
              { event: "gy:mill-supplies-graveyard", srcs: sources.slice(2, 4) },
              { event: "gy:discard-supplies-graveyard", srcs: sources.slice(4, 6) },
            ]
          : [{ event: "gy:supplies-graveyard", srcs: sources }];

        groupsForHub.forEach((grp, gIdx) => {
          const eqKey = (h * 10 + gIdx + 1).toString(16).padStart(64, "0");
          const relIds: string[] = [];
          for (const srcId of grp.srcs) {
            const relId = `mechanism-edge-v2:${(edgeSeq++).toString(16).padStart(64, "0")}`;
            relIds.push(relId);
            relations.push({
              relationId: relId,
              family: "zone-supply",
              polarity: "synergy",
              reliabilityTier: "unconditional",
              from: { oracleId: srcId, definitionId: null, pointer: "/faces/0/typeLine" },
              to: { oracleId: targetId, definitionId: null, pointer: "/faces/0/typeLine" },
              objectOracleIds: [srcId, targetId],
              conditions: ["gy supply"],
              event: grp.event,
              equivalenceKey: eqKey,
              candidateScore: 0.4,
            });
          }
          equivalenceGroups.push({
            equivalenceKey: eqKey,
            family: "zone-supply",
            polarity: "synergy",
            to: { oracleId: targetId, definitionId: null, pointer: "/faces/0/typeLine" },
            event: grp.event,
            relationCount: relIds.length,
            memberOracleIds: grp.srcs,
            relationIds: relIds,
          });
        });
      }
      return {
        ...advanced.mechanisms,
        scoringPolicyVersion: "SynergyBaseScorePolicy@1" as const,
        relations,
        equivalenceGroups,
        chains: [],
      };
    };

    const runAttr = (splitEvents: boolean, hubCount: number) => {
      const adv = { ...advanced, mechanisms: buildScoredMech(splitEvents, hubCount) };
      const validated = validateOnlineReviewV2(basic, adv, buildValidReviewPackage(basic, adv));
      const ledger = buildFinalLedgerV2(adv, validated);
      const feas = analyzeJointFeasibility(basic, adv, ledger, FEASIBILITY_POLICY_V1);
      return aggregateDeckFeaturesV2(basic, adv, ledger, feas, ATTRIBUTION_POLICY_V1);
    };

    // 1. Splitting 6 edges on 1 hub across 3 sub-events MUST yield the exact same activeSynergyCredit
    const unified1 = runAttr(false, 1);
    const fragmented1 = runAttr(true, 1);
    expect(fragmented1.attribution.synergyGroupCredits).toHaveLength(3);
    expect(fragmented1.attribution.totals.activeSynergyCredit).toBeCloseTo(
      unified1.attribution.totals.activeSynergyCredit,
      3,
    );

    // 2. Scaling to 6 redundant hubs in the same family grows sub-linearly (1 / rank^0.25)
    const unified6 = runAttr(false, 6);
    expect(unified6.attribution.totals.activeSynergyCredit).toBeGreaterThan(
      unified1.attribution.totals.activeSynergyCredit,
    );
    expect(unified6.attribution.totals.activeSynergyCredit).toBeLessThan(
      unified1.attribution.totals.activeSynergyCredit * 5.0,
    );
  });
});
