import { describe, expect, it } from "vitest";
import { buildValidReviewPackage, createModule3Fixture } from "./test-fixtures";
import { validateOnlineReviewV2 } from "../audit/review-audit";
import { buildFinalLedgerV2 } from "../audit/final-ledger-v2";
import { analyzeJointFeasibility } from "../feasibility/joint-feasibility";
import { aggregateDeckFeaturesV2 } from "../evaluation/feature-aggregate-v2";
import { createModule3PolicyBundle20261214 } from "../policies";
import {
  computeManaHorizonV2,
  extractCleanedRoleSignals,
  evaluateManaGatedComboClocksV3,
  evaluatePowerV3,
  HEURISTIC_POWER_POLICY_V3,
  hill,
  smoothContrast,
} from "../evaluation/structural-power";

function createSyntheticDeckFixture() {
  const { basic, advanced } = createModule3Fixture();
  const ledger = buildFinalLedgerV2(
    advanced,
    validateOnlineReviewV2(basic, advanced, buildValidReviewPackage(basic, advanced)),
  );
  return { basic, advanced, ledger };
}

describe("Module 3 V3 Pure-Structural Power & Mana Horizon", () => {
  it("keeps Hill and smoothContrast strictly monotonic and bounded on [0, 1]", () => {
    expect(hill(0, { k50: 5, gamma: 1.5 })).toBe(0);
    expect(hill(5, { k50: 5, gamma: 1.5 })).toBeCloseTo(0.5, 6);
    expect(hill(15, { k50: 5, gamma: 1.5 })).toBeGreaterThan(0.8);
    expect(hill(100, { k50: 5, gamma: 1.5 })).toBeLessThan(1);

    expect(smoothContrast(0, 1.2)).toBe(0);
    expect(smoothContrast(0.5, 1.2)).toBeCloseTo(0.5, 6);
    expect(smoothContrast(1, 1.2)).toBe(1);
    expect(smoothContrast(0.25, 1.2)).toBeLessThan(0.25);
    expect(smoothContrast(0.75, 1.2)).toBeGreaterThan(0.75);
  });

  it("separates Turn Number from Available Mana: fast-mana decks reach 4-5 mana turns earlier than slow decks", () => {
    const slowFixture = createSyntheticDeckFixture();
    const fastFixture = createSyntheticDeckFixture();

    // Inject synthetic 0-MV fast mana rocks & fast-mana land into fastFixture
    fastFixture.basic.capabilityFeatures.manaProducers.push(
      {
        oracleId: "syn-mox-1",
        zone: "main",
        quantity: 4,
        manaValue: 0,
        netManaAmount: 1,
        consumesSource: false,
        isCreature: false,
        hasHaste: false,
        producedColors: ["U", "G"],
      } as any,
      {
        oracleId: "syn-sol-ring",
        zone: "main",
        quantity: 2,
        manaValue: 1,
        netManaAmount: 2,
        consumesSource: false,
        isCreature: false,
        hasHaste: false,
        producedColors: ["C"],
      } as any,
    );
    fastFixture.basic.cardFacts.push(
      {
        ...fastFixture.basic.cardFacts[0],
        oracleId: "syn-mox-1",
        name: "Synthetic Zero Rock",
        zone: "main",
        quantity: 4,
        manaValue: 0,
        faces: [
          {
            ...fastFixture.basic.cardFacts[0].faces[0],
            name: "Synthetic Zero Rock",
            manaCost: "{0}",
            cardTypes: ["Artifact"],
            typeLine: "Artifact",
            oracleText: "{T}: Add {U}.",
          },
        ],
      },
      {
        ...fastFixture.basic.cardFacts[0],
        oracleId: "syn-sol-ring",
        name: "Synthetic Sol Rock",
        zone: "main",
        quantity: 2,
        manaValue: 1,
        faces: [
          {
            ...fastFixture.basic.cardFacts[0].faces[0],
            name: "Synthetic Sol Rock",
            manaCost: "{1}",
            cardTypes: ["Artifact"],
            typeLine: "Artifact",
            oracleText: "{T}: Add {C}{C}.",
          },
        ],
      },
    );

    const slowHorizon = computeManaHorizonV2(slowFixture.basic);
    const fastHorizon = computeManaHorizonV2(fastFixture.basic);

    expect(fastHorizon.turns[0].expectedMana).toBeGreaterThan(slowHorizon.turns[0].expectedMana);
    expect(fastHorizon.turns[1].expectedMana).toBeGreaterThan(slowHorizon.turns[1].expectedMana);
    expect(fastHorizon.turns[2].expectedMana).toBeGreaterThan(slowHorizon.turns[2].expectedMana);
    expect(fastHorizon.probManaAtLeast(2, 4)).toBeGreaterThan(slowHorizon.probManaAtLeast(2, 4));
    expect(fastHorizon.probManaAtLeast(3, 5)).toBeGreaterThan(slowHorizon.probManaAtLeast(3, 5));
    expect(fastHorizon.fastManaWeightedScore).toBeGreaterThan(slowHorizon.fastManaWeightedScore);
  });

  it("cleans Layer A role misclassifications and values free alternative-cost counters above slow counters", () => {
    const fixture = createSyntheticDeckFixture();
    const baseFace = fixture.basic.cardFacts[0].faces[0];

    // Add a free pitch counter (printed MV 5), a self-exile rock, a cycling land, and a deathtouch equipment
    fixture.basic.cardFacts.push(
      {
        ...fixture.basic.cardFacts[0],
        oracleId: "syn-free-counter",
        name: "Synthetic Free Counter",
        zone: "main",
        quantity: 1,
        manaValue: 5,
        faces: [
          {
            ...baseFace,
            name: "Synthetic Free Counter",
            manaCost: "{3}{U}{U}",
            cardTypes: ["Instant"],
            typeLine: "Instant",
            oracleText:
              "You may pay 1 life and exile a blue card from your hand rather than pay this spell's mana cost.\nCounter target spell.",
          },
        ],
      },
      {
        ...fixture.basic.cardFacts[0],
        oracleId: "syn-slow-counter",
        name: "Synthetic Slow Counter",
        zone: "main",
        quantity: 1,
        manaValue: 4,
        faces: [
          {
            ...baseFace,
            name: "Synthetic Slow Counter",
            manaCost: "{2}{U}{U}",
            cardTypes: ["Instant"],
            typeLine: "Instant",
            oracleText: "Counter target spell.",
          },
        ],
      },
      {
        ...fixture.basic.cardFacts[0],
        oracleId: "syn-imprint-rock",
        name: "Synthetic Imprint Rock",
        zone: "main",
        quantity: 1,
        manaValue: 0,
        faces: [
          {
            ...baseFace,
            name: "Synthetic Imprint Rock",
            manaCost: "{0}",
            cardTypes: ["Artifact"],
            typeLine: "Artifact",
            oracleText:
              "Imprint — When this enters, you may exile a nonartifact, nonland card from your hand.\n{T}: Add one mana of any color.",
          },
        ],
      },
      {
        ...fixture.basic.cardFacts[0],
        oracleId: "syn-deathtouch-equip",
        name: "Synthetic Deathtouch Equip",
        zone: "main",
        quantity: 1,
        manaValue: 1,
        faces: [
          {
            ...baseFace,
            name: "Synthetic Deathtouch Equip",
            manaCost: "{1}",
            cardTypes: ["Artifact"],
            typeLine: "Artifact — Equipment",
            oracleText: "Equipped creature has deathtouch and lifelink.\nEquip {2}",
          },
        ],
      },
    );

    const horizon = computeManaHorizonV2(fixture.basic);
    const cleaned = extractCleanedRoleSignals(fixture.basic, horizon);

    // Free pitch counter should be credited in freeAndOneMvInteractionUnits, while imprint rock & deathtouch equip are NOT removal/protection
    expect(cleaned.freeAndOneMvInteractionUnits).toBeGreaterThan(0);
    expect(cleaned.counterspellCount).toBeGreaterThanOrEqual(2);
    // Verify free counter contributes more than slow 4-MV counter by checking deck with only free vs only slow
    const onlyFree = createSyntheticDeckFixture();
    const onlySlow = createSyntheticDeckFixture();
    onlyFree.basic.cardFacts = [fixture.basic.cardFacts.find((c) => c.oracleId === "syn-free-counter")!];
    onlySlow.basic.cardFacts = [fixture.basic.cardFacts.find((c) => c.oracleId === "syn-slow-counter")!];
    const rFree = extractCleanedRoleSignals(onlyFree.basic, computeManaHorizonV2(onlyFree.basic));
    const rSlow = extractCleanedRoleSignals(onlySlow.basic, computeManaHorizonV2(onlySlow.basic));
    expect(rFree.counterspellUnits).toBeGreaterThan(rSlow.counterspellUnits * 2);
    expect(rFree.interactionEffectiveAvgMv).toBeLessThan(1.0);
    expect(rSlow.interactionEffectiveAvgMv).toBeGreaterThanOrEqual(4.0);
  });

  it("evaluates pure-structural V3 Power with zero cardScoreBaselineWeight and uncalibrated status", () => {
    const fixture = createSyntheticDeckFixture();
    const policies = createModule3PolicyBundle20261214(false);
    const feas = analyzeJointFeasibility(
      fixture.basic,
      fixture.advanced,
      fixture.ledger,
      policies.feasibility,
    );
    const fv = aggregateDeckFeaturesV2(
      fixture.basic,
      fixture.advanced,
      fixture.ledger,
      feas,
      policies.attribution,
    );

    const result = evaluatePowerV3({
      basic: fixture.basic,
      advanced: fixture.advanced,
      ledger: fixture.ledger,
      feasibility: feas,
      featureVector: fv,
      policy: HEURISTIC_POWER_POLICY_V3,
    });

    expect(result.powerEstimate.nodeVersion).toBe("3.0.0");
    expect(result.powerEstimate.policyVersion).toBe(HEURISTIC_POWER_POLICY_V3.version);
    expect(result.powerEstimate.calibrationStatus).toBe("uncalibrated");
    expect(result.powerEstimate.mode).toBe("pure-structural");
    expect(result.powerEstimate.internalBreakdown.cardScoreBaselineWeightApplied).toBe(0);
    expect(result.powerEstimate.internalBreakdown.cardScoreBaseline10).toBeNull();
    expect(result.powerEstimate.pointEstimate).toBeGreaterThanOrEqual(0);
    expect(result.powerEstimate.pointEstimate).toBeLessThanOrEqual(10);
    expect(result.powerEstimate.interval.low).toBeLessThanOrEqual(result.powerEstimate.pointEstimate);
    expect(result.powerEstimate.interval.high).toBeGreaterThanOrEqual(result.powerEstimate.pointEstimate);
  });

  it("recognizes command-zone unbounded mana-sink outlets cleanly without card-name hardcoding", () => {
    const fixture = createSyntheticDeckFixture();
    const cmd = fixture.basic.cardFacts.find((f) => f.zone === "command");
    expect(cmd).toBeDefined();
    cmd!.faces[0].oracleText = "{4}: Scry 1, then reveal the top card of your library. If it's a land card, put it onto the battlefield tapped. Otherwise, draw a card.";

    const horizon = computeManaHorizonV2(fixture.basic);
    const roles = extractCleanedRoleSignals(fixture.basic, horizon);
    expect(roles.hasCommandZoneManaSinkOutlet).toBe(true);
    expect(roles.commanderZoneDrawUnits).toBeGreaterThan(0);

    const policies = createModule3PolicyBundle20261214(false);
    const feas = analyzeJointFeasibility(
      fixture.basic,
      fixture.advanced,
      fixture.ledger,
      policies.feasibility,
    );
    const clocks = evaluateManaGatedComboClocksV3({
      basic: fixture.basic,
      advanced: fixture.advanced,
      ledger: fixture.ledger,
      baseFeasibility: feas,
      horizon,
      roles,
    });
    expect(clocks.policyVersion).toBe("ManaGatedComboClockPolicy@3");
  });

  it("verifies in-deck win payoffs before promoting infinite-draw or infinite-mana loops (and checks colorless vs colored pip constraints)", () => {
    const runScenario = (params: {
      matchedFeatures: Array<{ name: string; family: string; score: number }>;
      extraCards?: Array<{ oracleId: string; name: string; manaCost: string; manaValue: number; oracleText: string }>;
    }) => {
      const fixture = createSyntheticDeckFixture();
      const baseFace = fixture.basic.cardFacts[0].faces[0];
      const compA = {
        ...fixture.basic.cardFacts[0],
        oracleId: "syn-loop-a",
        name: "Synthetic Loop A",
        zone: "main" as const,
        quantity: 1,
        manaValue: 2,
        faces: [{ ...baseFace, name: "Synthetic Loop A", manaCost: "{2}", cardTypes: ["Artifact"], typeLine: "Artifact", oracleText: "{T}: Add {C}{C}." }],
      };
      const compB = {
        ...fixture.basic.cardFacts[0],
        oracleId: "syn-loop-b",
        name: "Synthetic Loop B",
        zone: "main" as const,
        quantity: 1,
        manaValue: 2,
        faces: [{ ...baseFace, name: "Synthetic Loop B", manaCost: "{2}", cardTypes: ["Artifact"], typeLine: "Artifact", oracleText: "{1}: Untap target artifact." }],
      };
      fixture.basic.cardFacts.push(compA, compB);
      for (const ec of params.extraCards ?? []) {
        fixture.basic.cardFacts.push({
          ...fixture.basic.cardFacts[0],
          oracleId: ec.oracleId,
          name: ec.name,
          zone: "main",
          quantity: 1,
          manaValue: ec.manaValue,
          faces: [{ ...baseFace, name: ec.name, manaCost: ec.manaCost, cardTypes: ["Creature"], typeLine: "Creature", oracleText: ec.oracleText }],
        });
      }

      const routeId = "combo-route-v2:syn-test";
      const candidateId = "combo-candidate:syn-test";
      const advanced = {
        ...fixture.advanced,
        knownCombos: {
          ...fixture.advanced.knownCombos,
          assessments: [
            {
              candidateId,
              verdict: "supported",
              gaps: [],
              baseValue: 3.35,
              conditionalBaseValue: 3.35,
              gapSeverity: "none",
              prerequisiteBucket: "none",
              outletKinds: ["repeatable-resource"],
              bracketTag: "P",
              manaValueNeeded: 4,
              helperOnly: false,
              mandatoryDraw: false,
              helperTriggerKinds: [],
              featureScoreBreakdown: {
                visibility: "internal",
                policyVersion: "ComboFeatureScorePolicy@1",
                baseScore: 3.35,
                helperOnly: false,
                mandatoryDraw: false,
                helperTriggerKinds: [],
                matchedFeatures: params.matchedFeatures.map((mf) => ({
                  ...mf,
                  helperOnly: false,
                  source: "pilot-table",
                })),
              },
            },
          ],
          routeGroups: {
            ...fixture.advanced.knownCombos.routeGroups,
            routes: [
              {
                routeId,
                components: [compA.oracleId, compB.oracleId],
                templateOracleIds: [],
                candidateIds: [candidateId],
                maxConditionalBaseValue: 3.35,
              },
            ],
          },
        },
      } as unknown as typeof fixture.advanced;
      const ledger = {
        ...fixture.ledger,
        comboStatuses: [
          {
            candidateId,
            routeId,
            priorVerdict: "supported",
            finalVerdict: "accepted",
            gapSeverity: "none",
            baseValue: 3.35,
            conditionalBaseValue: 3.35,
            components: [compA.oracleId, compB.oracleId],
            outletKinds: ["repeatable-resource"],
            bracketTag: "P",
            manaValueNeeded: 4,
            helperOnly: false,
            mandatoryDraw: false,
            helperTriggerKinds: [],
          },
        ],
      } as unknown as typeof fixture.ledger;
      const feas = {
        comboFeasibilities: [
          {
            targetId: routeId,
            comboDisposition: "confirmed-active",
            outletCategory: "repeatable-resource-needs-outlet",
            manaThreshold: 4,
            zoneSupplySatisfied: true,
          },
        ],
      } as unknown as ReturnType<typeof analyzeJointFeasibility>;

      const horizon = computeManaHorizonV2(fixture.basic);
      const roles = extractCleanedRoleSignals(fixture.basic, horizon);
      return evaluateManaGatedComboClocksV3({
        basic: fixture.basic,
        advanced,
        ledger,
        baseFeasibility: feas,
        horizon,
        roles,
      });
    };

    // 1. Infinite card draw + infinite mana WITHOUT any in-deck win payoff must NOT be promoted
    const noPayoff = runScenario({
      matchedFeatures: [
        { name: "Infinite card draw", family: "card-draw", score: 3.3 },
        { name: "Infinite colored mana", family: "mana", score: 3.0 },
      ],
    });
    expect(noPayoff.routes[0].outletMultiplier).toBe(0);

    // 2. Infinite card draw + infinite mana WITH an empty-library win payoff promotes cleanly (Tier A1 = 0.90)
    const withOracle = runScenario({
      matchedFeatures: [
        { name: "Infinite card draw", family: "card-draw", score: 3.3 },
        { name: "Infinite colored mana", family: "mana", score: 3.0 },
      ],
      extraCards: [
        {
          oracleId: "syn-oracle",
          name: "Synthetic Oracle",
          manaCost: "{U}{U}",
          manaValue: 2,
          oracleText:
            "When this enters, if your devotion to blue is greater than or equal to the number of cards in your library, you win the game.",
        },
      ],
    });
    expect(withOracle.routes[0].outletMultiplier).toBe(0.9);

    // 3. Colorless-only infinite mana must NOT accept a colored-pip-only draw sink, but DOES accept a colorless X-kill
    const colorlessBadSink = runScenario({
      matchedFeatures: [{ name: "Infinite colorless mana", family: "mana", score: 2.55 }],
      extraCards: [
        {
          oracleId: "syn-colored-sink",
          name: "Synthetic White Draw Sink",
          manaCost: "{1}{W}",
          manaValue: 2,
          oracleText: "{2}{W}: Draw a card.",
        },
      ],
    });
    expect(colorlessBadSink.routes[0].outletMultiplier).toBe(0);

    const colorlessGoodSink = runScenario({
      matchedFeatures: [{ name: "Infinite colorless mana", family: "mana", score: 2.55 }],
      extraCards: [
        {
          oracleId: "syn-ballista",
          name: "Synthetic Ballista",
          manaCost: "{X}{X}",
          manaValue: 0,
          oracleText:
            "This creature enters with X +1/+1 counters on it.\n{4}: Put a +1/+1 counter on this creature.\nRemove a +1/+1 counter from this creature: It deals 1 damage to any target.",
        },
      ],
    });
    expect(colorlessGoodSink.routes[0].outletMultiplier).toBe(0.74);
  });
});
