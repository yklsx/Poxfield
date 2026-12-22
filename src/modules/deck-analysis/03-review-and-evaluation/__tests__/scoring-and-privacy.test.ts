import benefitFixture from "../__fixtures__/benefit-consumption-fixture.json";
import { classifyFinalDeckArchetype } from "../audit/archetype-finalization";
import { summarizeRoleEffectiveness } from "../roles/role-effectiveness";
import { buildRoleEvidence } from "../../01-basic-analysis/roles/role-evidence";
import roleCostFixture from "../../01-basic-analysis/__fixtures__/role-cost-fixture.json";
import { describe, expect, it } from "vitest";
import { COMMANDER_BRACKET_POLICY_SNAPSHOT } from "@/lib/workflow/phase5-policy";
import {
  ATTRIBUTION_POLICY_V1,
  BRACKET_RULE_POLICY_V2,
  EVIDENCE_CONFIDENCE_POLICY_V2,
  FEASIBILITY_POLICY_V1,
  HEURISTIC_POWER_POLICY_V2,
  createDefaultModule3PolicyBundle,
} from "../policies";
import { validateOnlineReviewV2 } from "../audit/review-audit";
import { buildFinalLedgerV2 } from "../audit/final-ledger-v2";
import { analyzeJointFeasibility } from "../feasibility/joint-feasibility";
import {
  aggregateDeckFeaturesV2,
  computeContributionAttribution,
} from "../evaluation/feature-aggregate-v2";
import { estimatePowerV2, computePointEstimateV2 } from "../evaluation/power-estimate-v2";
import { assessBracketV2 } from "../evaluation/bracket-policy-v2";
import { assessEvidenceConfidenceV2 } from "../evaluation/evidence-confidence-v2";
import {
  FORBIDDEN_PUBLIC_SUMMARY_KEYS,
  assertPlayerSafeProjection,
  buildReviewEvaluationHandoff,
} from "../handoff";
import { alignModule3Inputs } from "../workflow-v2";
import { buildValidReviewPackage, createModule3Fixture } from "./test-fixtures";

describe("Module 3: R-40 deduplication, R-41 card-score baseline, R-42 independent Bracket, R-43 confidence, and M3-HANDOFF privacy", () => {
  it("counts only explicitly accepted self-conflicts in the lifecycle consumer and keeps the prior mode", () => {
    const { basic, advanced } = createModule3Fixture({ includeAntiSynergy: true });
    const ledger = buildFinalLedgerV2(
      advanced,
      validateOnlineReviewV2(basic, advanced, buildValidReviewPackage(basic, advanced)),
    );
    const feasibility = analyzeJointFeasibility(basic, advanced, ledger, FEASIBILITY_POLICY_V1);
    const evaluate = (selected: typeof ledger, strict = true) =>
      computeContributionAttribution(
        advanced,
        selected,
        feasibility,
        ATTRIBUTION_POLICY_V1,
        0,
        undefined,
        strict,
      ).antiSynergyDeductions.filter((row) => row.family === "stax-self-conflict");
    const accepted = structuredClone(ledger);
    for (const entry of accepted.entries)
      if (entry.kind === "anti-synergy-cluster") entry.finalVerdict = "accepted";
    expect(evaluate(accepted)).toHaveLength(1);
    for (const verdict of ["rejected", "unresolved"] as const) {
      const changed = structuredClone(accepted);
      for (const entry of changed.entries)
        if (entry.kind === "anti-synergy-cluster") entry.finalVerdict = verdict;
      expect(evaluate(changed)).toHaveLength(0);
    }
    const missing = structuredClone(accepted);
    missing.entries = missing.entries.filter((entry) => entry.kind !== "anti-synergy-cluster");
    expect(evaluate(missing)).toHaveLength(0);
    expect(evaluate(missing, false)).toHaveLength(1);
  });
  it("absorbs synergy edges covered by active combo routes (zero double-counting) and applies log2 saturation + anti-synergy deduction", () => {
    const { basic, advanced } = createModule3Fixture({
      includeCombo: true,
      includeAntiSynergy: true,
    });
    const ledger = buildFinalLedgerV2(
      advanced,
      validateOnlineReviewV2(basic, advanced, buildValidReviewPackage(basic, advanced)),
    );
    const feasibility = analyzeJointFeasibility(basic, advanced, ledger, FEASIBILITY_POLICY_V1);
    const features = aggregateDeckFeaturesV2(
      basic,
      advanced,
      ledger,
      feasibility,
      ATTRIBUTION_POLICY_V1,
    );

    // The synergy edge between comboA -> comboB must be marked absorbed-by-combo.
    expect(features.attribution.totals.absorbedSynergyRelationCount).toBe(1);
    expect(features.attribution.absorbedSynergyRelations[0].attribution).toBe("absorbed-by-combo");
    expect(features.attribution.absorbedSynergyRelations[0].absorbedByRouteIds).toContain(
      "route-alpha-beta",
    );

    // The 3-member enchantress group uses log2(1 + 3) = 2.0, weighted by mean reliability (1.0 + 0.7 + 0.35)/3.
    const engineGroup = features.attribution.synergyGroupCredits.find(
      (g) => g.family === "cast-trigger",
    )!;
    expect(engineGroup.activeRelations).toBe(3);
    expect(engineGroup.saturatedMemberWeight).toBeCloseTo(2.0, 3);
    expect(engineGroup.reliabilityWeightedCredit).toBeCloseTo(2.0 * ((1 + 0.7 + 0.35) / 3), 3);

    // Anti-synergy penalty is strictly positive and deducted from netSynergyScore.
    expect(features.attribution.totals.antiSynergyPenalty).toBeGreaterThan(0);
    expect(features.attribution.totals.netSynergyScore).toBeLessThan(
      features.attribution.totals.activeSynergyCredit + 0.001,
    );
  });

  it("discounts overlapping combos sharing core-component more heavily than template-or-mana overlaps", () => {
    const coreFixture = createModule3Fixture({
      includeCombo: true,
      includeSecondOverlappingCombo: true,
      overlapRole: "core-component",
    });
    const templateFixture = createModule3Fixture({
      includeCombo: true,
      includeSecondOverlappingCombo: true,
      overlapRole: "template-or-mana",
    });

    const evalContrib = (fx: ReturnType<typeof createModule3Fixture>) => {
      const ledger = buildFinalLedgerV2(
        fx.advanced,
        validateOnlineReviewV2(
          fx.basic,
          fx.advanced,
          buildValidReviewPackage(fx.basic, fx.advanced),
        ),
      );
      const feas = analyzeJointFeasibility(fx.basic, fx.advanced, ledger, FEASIBILITY_POLICY_V1);
      return aggregateDeckFeaturesV2(fx.basic, fx.advanced, ledger, feas, ATTRIBUTION_POLICY_V1)
        .attribution;
    };

    const coreAttr = evalContrib(coreFixture);
    const templateAttr = evalContrib(templateFixture);

    expect(coreAttr.totals.effectiveComboContribution).toBeLessThan(
      templateAttr.totals.effectiveComboContribution,
    );
  });

  it("integrates internal BasicCardScores@1 at 25% weight when present and explicitly degrades + widens interval when absent", () => {
    const highScores = createModule3Fixture({ includeCardScores: true, cardScoreValue: 9 });
    const lowScores = createModule3Fixture({ includeCardScores: true, cardScoreValue: 3 });
    const noScores = createModule3Fixture({ includeCardScores: false });

    const runPower = (fx: ReturnType<typeof createModule3Fixture>) => {
      const ledger = buildFinalLedgerV2(
        fx.advanced,
        validateOnlineReviewV2(
          fx.basic,
          fx.advanced,
          buildValidReviewPackage(fx.basic, fx.advanced),
        ),
      );
      const feas = analyzeJointFeasibility(fx.basic, fx.advanced, ledger, FEASIBILITY_POLICY_V1);
      const fv = aggregateDeckFeaturesV2(
        fx.basic,
        fx.advanced,
        ledger,
        feas,
        ATTRIBUTION_POLICY_V1,
      );
      return { fv, power: estimatePowerV2(fv, ledger, HEURISTIC_POWER_POLICY_V2), ledger, feas };
    };

    const high = runPower(highScores);
    const low = runPower(lowScores);
    const absent = runPower(noScores);

    expect(high.power.mode).toBe("structural-with-card-baseline");
    expect(high.power.pointEstimate).toBeGreaterThan(low.power.pointEstimate);
    expect(high.power.internalBreakdown.cardScoreBaselineWeightApplied).toBe(0.18);

    expect(absent.power.mode).toBe("structural-only-degraded");
    expect(absent.power.internalBreakdown.cardScoreBaselineWeightApplied).toBe(0);
    expect(absent.power.interval.halfWidth).toBeGreaterThan(high.power.interval.halfWidth);

    // R-43 confidence explicitly notes missing card scores.
    const confAbsent = assessEvidenceConfidenceV2({
      featureVector: absent.fv,
      ledger: absent.ledger,
      feasibility: absent.feas,
      powerEstimate: absent.power,
      confidencePolicy: EVIDENCE_CONFIDENCE_POLICY_V2,
      powerPolicy: HEURISTIC_POWER_POLICY_V2,
    });
    expect(confAbsent.limitations.some((l) => l.includes("degraded mode"))).toBe(true);
  });

  it("keeps R-42@2.0.0 Bracket completely independent from R-41 weights and respects Game Changers, combos, extra turns, and explicit PlayerIntent", () => {
    const { basic, advanced } = createModule3Fixture({
      includeCombo: true,
      includeGameChanger: true,
      includeExtraTurn: true,
    });
    const ledger = buildFinalLedgerV2(
      advanced,
      validateOnlineReviewV2(basic, advanced, buildValidReviewPackage(basic, advanced)),
    );
    const feas = analyzeJointFeasibility(basic, advanced, ledger, FEASIBILITY_POLICY_V1);

    const bracketNoIntent = assessBracketV2(
      basic,
      ledger,
      feas,
      BRACKET_RULE_POLICY_V2,
      COMMANDER_BRACKET_POLICY_SNAPSHOT,
      null,
    );
    expect(bracketNoIntent.independentFromPowerScore).toBe(true);
    expect(bracketNoIntent.gameChangerCount).toBe(1);
    expect(bracketNoIntent.activeTwoCardComboCount).toBe(1);
    expect(bracketNoIntent.floorBracket).toBeGreaterThanOrEqual(3);
    expect(bracketNoIntent.hits.some((h) => h.rule === "game-changers-1-to-3")).toBe(true);
    expect(bracketNoIntent.hits.some((h) => h.rule === "extra-turn")).toBe(true);
    expect(bracketNoIntent.playerIntent).toBeNull();

    // Explicit lower player intent cannot override objective rule floor.
    const bracketLowIntent = assessBracketV2(
      basic,
      ledger,
      feas,
      BRACKET_RULE_POLICY_V2,
      COMMANDER_BRACKET_POLICY_SNAPSHOT,
      { schemaVersion: "PlayerIntentDeclaration@1", declaredBy: "player", intent: "exhibition" },
    );
    expect(bracketLowIntent.recommendedBracket).toBe(bracketLowIntent.floorBracket);
    expect(bracketLowIntent.playerIntentNote).toContain("rule floor takes precedence");

    // Imperative extra-turn phrasing ("Take an extra turn after this one.") violates Bracket 1 (Floor >= 2),
    // while anti-extra-turn prevention text ("would take an extra turn ... instead") does NOT trigger extra-turn.
    const impFx = createModule3Fixture({
      includeCombo: false,
      includeGameChanger: false,
      includeExtraTurn: false,
    });
    impFx.basic.cardFacts[0].faces[0].oracleText =
      "Destroy target permanent. Take an extra turn after this one. Exile this spell.";
    const impLedger = buildFinalLedgerV2(
      impFx.advanced,
      validateOnlineReviewV2(
        impFx.basic,
        impFx.advanced,
        buildValidReviewPackage(impFx.basic, impFx.advanced),
      ),
    );
    const impFeas = analyzeJointFeasibility(
      impFx.basic,
      impFx.advanced,
      impLedger,
      FEASIBILITY_POLICY_V1,
    );
    const impBracket = assessBracketV2(
      impFx.basic,
      impLedger,
      impFeas,
      BRACKET_RULE_POLICY_V2,
      COMMANDER_BRACKET_POLICY_SNAPSHOT,
      null,
    );
    expect(impBracket.floorBracket).toBe(2);
    expect(impBracket.hits.some((h) => h.rule === "extra-turn")).toBe(true);
    expect(impBracket.hits.some((h) => h.rule === "extra-turn-chaining")).toBe(false);

    impFx.basic.cardFacts[0].faces[0].oracleText =
      "If an opponent would take an extra turn, that player skips that turn instead.";
    const prevBracket = assessBracketV2(
      impFx.basic,
      impLedger,
      impFeas,
      BRACKET_RULE_POLICY_V2,
      COMMANDER_BRACKET_POLICY_SNAPSHOT,
      null,
    );
    expect(prevBracket.floorBracket).toBe(1);
    expect(prevBracket.hits.some((h) => h.rule === "extra-turn")).toBe(false);

    // Objective cEDH (Bracket 5) profile triggers without reading R-41 when all structural cEDH criteria converge,
    // while high-MV casual/B4 decks with Game Changers stay at Bracket 4.
    const cedhFx = createModule3Fixture({
      includeCombo: true,
      includeGameChanger: false,
      includeExtraTurn: false,
    });
    const gcNames = COMMANDER_BRACKET_POLICY_SNAPSHOT.gameChangers.slice(0, 10);
    cedhFx.basic.cardFacts = cedhFx.basic.cardFacts.map((c, idx) => ({
      ...c,
      name: idx < gcNames.length ? gcNames[idx] : c.name,
      manaValue: idx === 0 ? 3 : 1,
    }));
    // Add 10 cheap interaction oracles and 8 fast-mana (<=1 MV) producers.
    const extraCheapOracles = Array.from({ length: 10 }, (_, i) => `cedh-inter-${i}`);
    for (const oid of extraCheapOracles) {
      cedhFx.basic.cardFacts.push({
        ...cedhFx.basic.cardFacts[1],
        oracleId: oid,
        name: `Cheap Counter ${oid}`,
        quantity: 1,
        manaValue: 1,
      });
      cedhFx.basic.capabilityFeatures.roles.push({
        ...cedhFx.basic.capabilityFeatures.roles[0],
        roleId: "e".repeat(62) + String(extraCheapOracles.indexOf(oid)).padStart(2, "0"),
        oracleId: oid,
        role: "interaction",
        subRole: "counterspell",
      });
    }
    cedhFx.basic.capabilityFeatures.manaProducers.push({
      oracleId: "cedh-fast-mana",
      zone: "main",
      quantity: 8,
      manaValue: 0,
      isCreature: false,
      hasHaste: false,
      consumesSource: false,
      producedColors: ["U", "B"],
      netManaAmount: 1,
    });
    const cedhLedger = buildFinalLedgerV2(
      cedhFx.advanced,
      validateOnlineReviewV2(
        cedhFx.basic,
        cedhFx.advanced,
        buildValidReviewPackage(cedhFx.basic, cedhFx.advanced),
      ),
    );
    const cedhFeas = {
      ...analyzeJointFeasibility(cedhFx.basic, cedhFx.advanced, cedhLedger, FEASIBILITY_POLICY_V1),
      planSpeedTier: "fast" as const,
    };
    const cedhBracket = assessBracketV2(
      cedhFx.basic,
      cedhLedger,
      cedhFeas,
      BRACKET_RULE_POLICY_V2,
      COMMANDER_BRACKET_POLICY_SNAPSHOT,
      null,
    );
    expect(cedhBracket.floorBracket).toBe(5);
    expect(cedhBracket.recommendedBracket).toBe(5);
    expect(cedhBracket.hits.some((h) => h.rule === "cedh-metagame-profile")).toBe(true);
    expect(cedhBracket.independentFromPowerScore).toBe(true);
  });

  it("strictly strips all card scores, subtotals, weights, and internal DTOs from ReviewEvaluationPublicSummary@1", () => {
    const { basic, advanced } = createModule3Fixture({
      includeCardScores: true,
      cardScoreValue: 8,
    });
    const policies = createDefaultModule3PolicyBundle();
    const reviewPackage = buildValidReviewPackage(basic, advanced);
    const alignedInput = alignModule3Inputs({
      basic,
      advanced,
      policies,
      reviewPackage,
      playerIntent: null,
    });
    const reviewResult = validateOnlineReviewV2(basic, advanced, reviewPackage);
    const finalLedger = buildFinalLedgerV2(advanced, reviewResult);
    const jointFeasibility = analyzeJointFeasibility(
      basic,
      advanced,
      finalLedger,
      policies.feasibility,
    );
    const featureVector = aggregateDeckFeaturesV2(
      basic,
      advanced,
      finalLedger,
      jointFeasibility,
      policies.attribution,
    );
    const powerEstimate = estimatePowerV2(featureVector, finalLedger, policies.power);
    const bracketAssessment = assessBracketV2(
      basic,
      finalLedger,
      jointFeasibility,
      policies.bracket,
      policies.bracketSnapshot,
      null,
    );
    const evidenceConfidence = assessEvidenceConfidenceV2({
      featureVector,
      ledger: finalLedger,
      feasibility: jointFeasibility,
      powerEstimate,
      confidencePolicy: policies.confidence,
      powerPolicy: policies.power,
    });

    const handoff = buildReviewEvaluationHandoff({
      alignedInput,
      reviewResult,
      finalLedger,
      jointFeasibility,
      featureVector,
      powerEstimate,
      bracketAssessment,
      evidenceConfidence,
    });

    // Internal partition retains complete card-score and breakdown provenance.
    expect(handoff.internal.visibility).toBe("internal");
    expect(handoff.internal.cardScorePackageHash).not.toBeNull();
    expect(handoff.internal.powerEstimate.internalBreakdown.cardScoreBaseline10).not.toBeNull();

    // Public summary passes recursive privacy scan & serialized JSON contains none of the forbidden keys.
    expect(handoff.publicSummary.visibility).toBe("player-safe");
    assertPlayerSafeProjection(handoff.publicSummary);
    const serialized = JSON.stringify(handoff.publicSummary);
    for (const forbiddenKey of FORBIDDEN_PUBLIC_SUMMARY_KEYS) {
      expect(serialized).not.toContain(`"${forbiddenKey}"`);
    }

    // Negative test: injecting a leaked key must immediately throw.
    expect(() =>
      assertPlayerSafeProjection({ ...handoff.publicSummary, nested: { weightedTotal: 123 } }),
    ).toThrow(/privacy boundary violation/i);
  });

  it("R-40@2.1.0 consumes S-21@6.2.0 edge scores with harmonic-power decay, differentiates 2-card fast vs 4-card slow combos, discounts utility-land-only tutors, and emits synergy topology", () => {
    // 1. S-21@6.2.0 edge-score harmonic decay: 1 powerhouse (0.95) edge beats 10 weak (0.04) edges
    const strongFx = createModule3Fixture({ includeCombo: false, includeAntiSynergy: true });
    const weakFx = createModule3Fixture({ includeCombo: false, includeAntiSynergy: false });

    strongFx.advanced.mechanisms.scoringPolicyVersion = "SynergyBaseScorePolicy@1";
    strongFx.advanced.mechanisms.relations = strongFx.advanced.mechanisms.relations.map((r) =>
      r.polarity === "synergy" ? { ...r, candidateScore: 0.95 } : { ...r, candidatePenalty: 0.6 },
    );
    weakFx.advanced.mechanisms.scoringPolicyVersion = "SynergyBaseScorePolicy@1";
    weakFx.advanced.mechanisms.relations = weakFx.advanced.mechanisms.relations.map((r) =>
      r.polarity === "synergy" ? { ...r, candidateScore: 0.04 } : r,
    );

    const runR40 = (fx: ReturnType<typeof createModule3Fixture>) => {
      const ledger = buildFinalLedgerV2(
        fx.advanced,
        validateOnlineReviewV2(
          fx.basic,
          fx.advanced,
          buildValidReviewPackage(fx.basic, fx.advanced),
        ),
      );
      const feas = analyzeJointFeasibility(fx.basic, fx.advanced, ledger, FEASIBILITY_POLICY_V1);
      return aggregateDeckFeaturesV2(fx.basic, fx.advanced, ledger, feas, ATTRIBUTION_POLICY_V1);
    };

    const strongFv = runR40(strongFx);
    const weakFv = runR40(weakFx);
    expect(strongFv.nodeVersion).toBe("2.3.0");
    expect(strongFv.attribution.totals.activeSynergyCredit).toBeGreaterThan(
      weakFv.attribution.totals.activeSynergyCredit * 10,
    );
    expect(strongFv.features.synergyCoreStrength).toBeCloseTo(0.95, 2);
    expect(weakFv.features.synergyCoreStrength).toBeCloseTo(0.04, 2);
    expect(strongFv.features.deduplicatedSynergyDensity).toBeGreaterThan(
      weakFv.features.deduplicatedSynergyDensity,
    );
    expect(strongFv.features.topSynergyHubOracleIds.length).toBeGreaterThan(0);

    // 2. Utility-land-only tutors (e.g. Gate search) are tracked separately and discounted vs true nonland tutors
    const landTutFx = createModule3Fixture({ includeCombo: false, includeTutorPool: false });
    const nonBasicLand = landTutFx.basic.cardFacts.find(
      (f) => f.faces[0]?.typeLine.includes("Land") && !f.faces[0]?.supertypes.includes("Basic"),
    )!;
    landTutFx.basic.staticSearchPools = Array.from({ length: 10 }, (_, idx) => ({
      oracleId: landTutFx.basic.cardFacts[idx + 1].oracleId,
      zone: "main" as const,
      qualifier: "Gate card",
      status: "exact" as const,
      count: 1,
      candidateOracleIds: [nonBasicLand.oracleId],
    }));
    const landTutFv = runR40(landTutFx);
    expect(landTutFv.features.utilityLandTutorCount).toBe(10);
    expect(landTutFv.features.flexibleTutorCount).toBeLessThanOrEqual(3);

    // 3. Fast 2-card combo outscores slow 4-card combo on effectiveComboContribution
    const fastComboFx = createModule3Fixture({ includeCombo: true, includeTutorPool: true });
    const slowComboFx = createModule3Fixture({ includeCombo: true, includeTutorPool: false });
    const fastLedger = buildFinalLedgerV2(
      fastComboFx.advanced,
      validateOnlineReviewV2(
        fastComboFx.basic,
        fastComboFx.advanced,
        buildValidReviewPackage(fastComboFx.basic, fastComboFx.advanced),
      ),
    );
    const slowLedger = buildFinalLedgerV2(
      slowComboFx.advanced,
      validateOnlineReviewV2(
        slowComboFx.basic,
        slowComboFx.advanced,
        buildValidReviewPackage(slowComboFx.basic, slowComboFx.advanced),
      ),
    );
    const fastFeas = analyzeJointFeasibility(
      fastComboFx.basic,
      fastComboFx.advanced,
      fastLedger,
      FEASIBILITY_POLICY_V1,
    );
    const slowFeas = analyzeJointFeasibility(
      slowComboFx.basic,
      slowComboFx.advanced,
      slowLedger,
      FEASIBILITY_POLICY_V1,
    );
    fastFeas.comboFeasibilities[0] = {
      ...fastFeas.comboFeasibilities[0],
      status: "feasible",
      slotCount: 2,
      earliestViableTurn: 4,
      typicalViableTurn: 5,
      turn5JointProbability: 0.55,
      turn7JointProbability: 0.78,
      turn10JointProbability: 0.9,
    };
    slowFeas.comboFeasibilities[0] = {
      ...slowFeas.comboFeasibilities[0],
      status: "conditional-feasible",
      slotCount: 4,
      earliestViableTurn: 9,
      typicalViableTurn: null,
      turn5JointProbability: 0.02,
      turn7JointProbability: 0.07,
      turn10JointProbability: 0.21,
    };
    const fastAttr = aggregateDeckFeaturesV2(
      fastComboFx.basic,
      fastComboFx.advanced,
      fastLedger,
      fastFeas,
      ATTRIBUTION_POLICY_V1,
    ).attribution;
    const slowAttr = aggregateDeckFeaturesV2(
      slowComboFx.basic,
      slowComboFx.advanced,
      slowLedger,
      slowFeas,
      ATTRIBUTION_POLICY_V1,
    ).attribution;
    expect(fastAttr.totals.effectiveComboContribution).toBeGreaterThan(
      slowAttr.totals.effectiveComboContribution * 2.5,
    );
  });

  it("R-41@2.1.0 blends combo typical/earliest clock, modulates multiComboBreadth by combo pressure, uses synergyCoreStrength, avoids tutor double-counting in resilience, and activates blind-spot/divergence halfWidth penalties", () => {
    const fx = createModule3Fixture({
      includeCombo: false,
      includeCardScores: true,
      cardScoreValue: 6,
    });
    const ledger = buildFinalLedgerV2(
      fx.advanced,
      validateOnlineReviewV2(fx.basic, fx.advanced, buildValidReviewPackage(fx.basic, fx.advanced)),
    );
    const feas = analyzeJointFeasibility(fx.basic, fx.advanced, ledger, FEASIBILITY_POLICY_V1);
    const baseFv = aggregateDeckFeaturesV2(
      fx.basic,
      fx.advanced,
      ledger,
      feas,
      ATTRIBUTION_POLICY_V1,
    );

    // 1. Combo typical turn genuinely matters (reliable T5 > fragile T5 earliest / T9 typical)
    const reliableCombo = estimatePowerV2(
      {
        ...baseFv,
        features: {
          ...baseFv.features,
          bestPlanTypicalTurn: 8,
          bestComboEarliestTurn: 5,
          bestComboTypicalTurn: 5,
        },
      },
      ledger,
      HEURISTIC_POWER_POLICY_V2,
    );
    const fragileCombo = estimatePowerV2(
      {
        ...baseFv,
        features: {
          ...baseFv.features,
          bestPlanTypicalTurn: 8,
          bestComboEarliestTurn: 5,
          bestComboTypicalTurn: 9,
        },
      },
      ledger,
      HEURISTIC_POWER_POLICY_V2,
    );
    expect(reliableCombo.nodeVersion).toBe("2.4.0");
    expect(reliableCombo.dimensions.speed).toBeGreaterThan(fragileCombo.dimensions.speed);
    expect(reliableCombo.dimensions.winConditionQuality).toBeGreaterThan(
      fragileCombo.dimensions.winConditionQuality,
    );

    // 2. Weak multi-combo piles cannot jump to full backup breadth; strong multi-combos outscore weak multi-combos cleanly
    const weakMulti = estimatePowerV2(
      {
        ...baseFv,
        features: { ...baseFv.features, activeFeasibleComboCount: 4, effectiveComboPressure: 0.25 },
      },
      ledger,
      HEURISTIC_POWER_POLICY_V2,
    );
    const strongMulti = estimatePowerV2(
      {
        ...baseFv,
        features: { ...baseFv.features, activeFeasibleComboCount: 4, effectiveComboPressure: 0.9 },
      },
      ledger,
      HEURISTIC_POWER_POLICY_V2,
    );
    expect(strongMulti.dimensions.winConditionQuality).toBeGreaterThan(
      weakMulti.dimensions.winConditionQuality + 3.0,
    );

    // 3. Higher synergyCoreStrength lifts non-combo winConditionQuality and resourcePressure
    const lowCore = estimatePowerV2(
      {
        ...baseFv,
        features: {
          ...baseFv.features,
          effectiveComboPressure: 0,
          decisiveNonComboCloserScore: 0,
          deduplicatedSynergyDensity: 0.55,
          synergyCoreStrength: 0.2,
        },
      },
      ledger,
      HEURISTIC_POWER_POLICY_V2,
    );
    const highCore = estimatePowerV2(
      {
        ...baseFv,
        features: {
          ...baseFv.features,
          effectiveComboPressure: 0,
          decisiveNonComboCloserScore: 0,
          deduplicatedSynergyDensity: 0.55,
          synergyCoreStrength: 0.85,
        },
      },
      ledger,
      HEURISTIC_POWER_POLICY_V2,
    );
    expect(highCore.dimensions.winConditionQuality).toBeGreaterThan(
      lowCore.dimensions.winConditionQuality,
    );
    expect(highCore.dimensions.resourcePressure).toBeGreaterThan(
      lowCore.dimensions.resourcePressure,
    );

    // 4. Utility-land tutors do not inflate resilience as if they were graveyard recursion
    const pureRecursion = estimatePowerV2(
      {
        ...baseFv,
        features: {
          ...baseFv.features,
          tutorRecursionEntities: 14,
          utilityLandTutorCount: 0,
          flexibleTutorCount: 2,
        },
      },
      ledger,
      HEURISTIC_POWER_POLICY_V2,
    );
    const landTutorHeavy = estimatePowerV2(
      {
        ...baseFv,
        features: {
          ...baseFv.features,
          tutorRecursionEntities: 14,
          utilityLandTutorCount: 12,
          flexibleTutorCount: 5,
        },
      },
      ledger,
      HEURISTIC_POWER_POLICY_V2,
    );
    expect(pureRecursion.dimensions.resilience).toBeGreaterThan(
      landTutorHeavy.dimensions.resilience,
    );

    // 5. Blind spots (unprojectedCapabilityRatio) and baseline divergence widen halfWidth
    const clean = estimatePowerV2(
      {
        ...baseFv,
        features: { ...baseFv.features, unprojectedCapabilityRatio: 0 },
      },
      ledger,
      HEURISTIC_POWER_POLICY_V2,
    );
    const blind = estimatePowerV2(
      {
        ...baseFv,
        features: { ...baseFv.features, unprojectedCapabilityRatio: 0.25 },
      },
      ledger,
      HEURISTIC_POWER_POLICY_V2,
    );
    expect(blind.interval.halfWidth).toBeGreaterThan(clean.interval.halfWidth);
    expect(blind.internalBreakdown.halfWidthComponents.blindSpots).toBeGreaterThan(0);

    const divergent = estimatePowerV2(
      {
        ...baseFv,
        features: { ...baseFv.features, unprojectedCapabilityRatio: 0 },
        internalCardScoreBaseline: {
          ...baseFv.internalCardScoreBaseline,
          available: true,
          normalized01: 0.99,
        },
      },
      ledger,
      HEURISTIC_POWER_POLICY_V2,
    );
    expect(divergent.internalBreakdown.halfWidthComponents.baselineDivergence).toBeGreaterThan(0);
  });

  it("R-42@2.1.0 matches DFC Game Changers by front face, requires true 2-slot decisive combos, refines extra-turn chaining, and detects Blood Moon / Winter Orb / Jokulhaups MLD", () => {
    const fx = createModule3Fixture({
      includeCombo: true,
      includeGameChanger: false,
      includeExtraTurn: false,
    });
    // 1. DFC Game Changer ("Tergrid, God of Fright // Tergrid's Lantern") matches official "Tergrid, God of Fright"
    fx.basic.cardFacts[0] = {
      ...fx.basic.cardFacts[0],
      name: "Tergrid, God of Fright // Tergrid's Lantern",
      layout: "modal_dfc",
      faces: [
        { ...fx.basic.cardFacts[0].faces[0], name: "Tergrid, God of Fright" },
        {
          ...fx.basic.cardFacts[0].faces[0],
          faceIndex: 1,
          name: "Tergrid's Lantern",
          cardTypes: ["Artifact"],
        },
      ],
    };
    const ledger = buildFinalLedgerV2(
      fx.advanced,
      validateOnlineReviewV2(fx.basic, fx.advanced, buildValidReviewPackage(fx.basic, fx.advanced)),
    );
    const feas = analyzeJointFeasibility(fx.basic, fx.advanced, ledger, FEASIBILITY_POLICY_V1);

    // 2. 2-core + 1-template (slotCount = 3) combo must NOT trigger 2-card combo rule
    const threeSlotLedger = {
      ...ledger,
      comboStatuses: ledger.comboStatuses.map((s) => ({ ...s, templateOracleIds: ["tpl-slot-1"] })),
    };
    const threeSlotFeas = {
      ...feas,
      comboFeasibilities: feas.comboFeasibilities.map((f) => ({ ...f, slotCount: 3 })),
    };
    const bThreeSlot = assessBracketV2(
      fx.basic,
      threeSlotLedger,
      threeSlotFeas,
      BRACKET_RULE_POLICY_V2,
      COMMANDER_BRACKET_POLICY_SNAPSHOT,
      null,
    );
    expect(bThreeSlot.nodeVersion).toBe("2.3.0");
    expect(bThreeSlot.gameChangerCount).toBe(1);
    expect(bThreeSlot.activeTwoCardComboCount).toBe(0);

    // 3. 2-slot combo with ONLY finite-benefit outlet must NOT trigger 2-card combo rule
    const finiteOnlyLedger = {
      ...ledger,
      comboStatuses: ledger.comboStatuses.map((s) => ({
        ...s,
        outletKinds: ["finite-benefit" as const],
      })),
    };
    const bFinite = assessBracketV2(
      fx.basic,
      finiteOnlyLedger,
      feas,
      BRACKET_RULE_POLICY_V2,
      COMMANDER_BRACKET_POLICY_SNAPSHOT,
      null,
    );
    expect(bFinite.activeTwoCardComboCount).toBe(0);

    // 4. Final Fortune ("you lose the game" at end step) + Emrakul opponent-only extra turn must NOT trigger chaining;
    //    creature-only recursion does NOT trigger spell recursion chaining.
    const etFx = createModule3Fixture({
      includeCombo: false,
      includeGameChanger: false,
      includeExtraTurn: false,
    });
    etFx.basic.cardFacts[1].faces[0].oracleText =
      "Take an extra turn after this one. At the beginning of that turn's end step, you lose the game.";
    etFx.basic.cardFacts[2].faces[0].oracleText =
      "You control target opponent during that player's next turn. After that turn, that player takes an extra turn.";
    etFx.basic.cardFacts[3].faces[0].oracleText = "Take an extra turn after this one.";
    etFx.basic.cardFacts[4].faces[0].oracleText = "Take an extra turn after this one.";
    etFx.basic.cardFacts[5].faces[0].oracleText =
      "Whenever you venture, return target creature card from your graveyard to the battlefield.";
    etFx.basic.capabilityFeatures.roles.push({
      ...etFx.basic.capabilityFeatures.roles[0],
      roleId: "d".repeat(64),
      oracleId: etFx.basic.cardFacts[5].oracleId,
      role: "recursion",
      subRole: null,
      repeatable: true,
    });
    const etLedger = buildFinalLedgerV2(
      etFx.advanced,
      validateOnlineReviewV2(
        etFx.basic,
        etFx.advanced,
        buildValidReviewPackage(etFx.basic, etFx.advanced),
      ),
    );
    const etFeas = analyzeJointFeasibility(
      etFx.basic,
      etFx.advanced,
      etLedger,
      FEASIBILITY_POLICY_V1,
    );
    const bEt = assessBracketV2(
      etFx.basic,
      etLedger,
      etFeas,
      BRACKET_RULE_POLICY_V2,
      COMMANDER_BRACKET_POLICY_SNAPSHOT,
      null,
    );
    expect(bEt.hits.some((h) => h.rule === "extra-turn")).toBe(true);
    expect(bEt.hits.some((h) => h.rule === "extra-turn-chaining")).toBe(false);
    // Emrakul opponent-only extra turn excluded -> only 3 extra-turn cards (indices 1, 3, 4), only 2 repeatable (3, 4)
    expect(bEt.hits.find((h) => h.rule === "extra-turn")?.oracleIds).toHaveLength(3);

    // 5. Blood Moon / Winter Orb / Jokulhaups trigger MLD (Bracket 4), while Urborg ("in addition") does NOT
    const mldTexts = [
      "Nonbasic lands are Mountains.",
      "As long as Winter Orb is untapped, players can't untap more than one land during their untap steps.",
      "Destroy all artifacts, creatures, and lands. They can't be regenerated.",
      "Return all lands to their owners' hands.",
    ];
    for (const txt of mldTexts) {
      const mldFx = createModule3Fixture({
        includeCombo: false,
        includeGameChanger: false,
        includeExtraTurn: false,
      });
      mldFx.basic.cardFacts[1].faces[0].oracleText = txt;
      const mldLedger = buildFinalLedgerV2(
        mldFx.advanced,
        validateOnlineReviewV2(
          mldFx.basic,
          mldFx.advanced,
          buildValidReviewPackage(mldFx.basic, mldFx.advanced),
        ),
      );
      const mldFeas = analyzeJointFeasibility(
        mldFx.basic,
        mldFx.advanced,
        mldLedger,
        FEASIBILITY_POLICY_V1,
      );
      const bMld = assessBracketV2(
        mldFx.basic,
        mldLedger,
        mldFeas,
        BRACKET_RULE_POLICY_V2,
        COMMANDER_BRACKET_POLICY_SNAPSHOT,
        null,
      );
      expect(bMld.floorBracket).toBe(4);
      expect(bMld.hits.some((h) => h.rule === "mass-land-denial")).toBe(true);
    }

    const urborgFx = createModule3Fixture({
      includeCombo: false,
      includeGameChanger: false,
      includeExtraTurn: false,
    });
    urborgFx.basic.cardFacts[1].faces[0].oracleText =
      "Each land is a Swamp in addition to its other land types.";
    const urborgLedger = buildFinalLedgerV2(
      urborgFx.advanced,
      validateOnlineReviewV2(
        urborgFx.basic,
        urborgFx.advanced,
        buildValidReviewPackage(urborgFx.basic, urborgFx.advanced),
      ),
    );
    const urborgFeas = analyzeJointFeasibility(
      urborgFx.basic,
      urborgFx.advanced,
      urborgLedger,
      FEASIBILITY_POLICY_V1,
    );
    const bUrborg = assessBracketV2(
      urborgFx.basic,
      urborgLedger,
      urborgFeas,
      BRACKET_RULE_POLICY_V2,
      COMMANDER_BRACKET_POLICY_SNAPSHOT,
      null,
    );
    expect(bUrborg.hits.some((h) => h.rule === "mass-land-denial")).toBe(false);
  });

  it("R-43@2.1.0 scales perturbation with feasibility blind spots, perturbs synergyCoreStrength, and M3-HANDOFF@1.1.0 blocks new internal scoring keys and cross-run hash mismatches", () => {
    const { basic, advanced } = createModule3Fixture({
      includeCombo: true,
      includeCardScores: true,
    });
    const policies = createDefaultModule3PolicyBundle();
    const reviewPackage = buildValidReviewPackage(basic, advanced);
    const alignedInput = alignModule3Inputs({
      basic,
      advanced,
      policies,
      reviewPackage,
      playerIntent: null,
    });
    const reviewResult = validateOnlineReviewV2(basic, advanced, reviewPackage);
    const finalLedger = buildFinalLedgerV2(advanced, reviewResult);
    const jointFeasibility = analyzeJointFeasibility(
      basic,
      advanced,
      finalLedger,
      policies.feasibility,
    );
    const featureVector = aggregateDeckFeaturesV2(
      basic,
      advanced,
      finalLedger,
      jointFeasibility,
      policies.attribution,
    );
    const powerEstimate = estimatePowerV2(featureVector, finalLedger, policies.power);
    const bracketAssessment = assessBracketV2(
      basic,
      finalLedger,
      jointFeasibility,
      policies.bracket,
      policies.bracketSnapshot,
      null,
    );

    // 1. R-43@2.1.0: higher unsupportedMechanismRatio increases perturbation shift & emits blind-spot limitation (never "infeasible")
    const lowBlindConf = assessEvidenceConfidenceV2({
      featureVector,
      ledger: finalLedger,
      feasibility: { ...jointFeasibility, unsupportedMechanismRatio: 0 },
      powerEstimate,
      confidencePolicy: policies.confidence,
      powerPolicy: policies.power,
    });
    const highBlindConf = assessEvidenceConfidenceV2({
      featureVector: {
        ...featureVector,
        features: { ...featureVector.features, acceptedPlanPathCount: 0 },
      },
      ledger: finalLedger,
      feasibility: { ...jointFeasibility, unsupportedMechanismRatio: 0.4 },
      powerEstimate,
      confidencePolicy: policies.confidence,
      powerPolicy: policies.power,
    });
    expect(lowBlindConf.nodeVersion).toBe("2.3.0");
    expect(highBlindConf.maxPowerShift).toBeGreaterThan(lowBlindConf.maxPowerShift);
    expect(highBlindConf.limitations.some((l) => l.includes("blind-spot ratio"))).toBe(true);
    expect(highBlindConf.limitations.some((l) => l.includes("or infeasible"))).toBe(false);
    expect(
      highBlindConf.limitations.some((l) => l.includes("No game-plan path was accepted")),
    ).toBe(true);

    // 2. M3-HANDOFF@1.1.0: rejects newly added S-21/R-40/R-41 internal scoring keys in player-safe projection
    for (const key of [
      "candidateScore",
      "candidatePenalty",
      "scoreBreakdown",
      "blindSpots",
      "reliabilityWeightedCredit",
      "effectiveContribution",
    ]) {
      expect(() => assertPlayerSafeProjection({ safe: true, leaked: { [key]: 0.5 } })).toThrow(
        /privacy boundary violation/i,
      );
    }

    // 3. M3-HANDOFF@1.1.0: rejects cross-run snapshotHash or auditHash mismatch
    expect(() =>
      buildReviewEvaluationHandoff({
        alignedInput,
        reviewResult,
        finalLedger: { ...finalLedger, auditHash: "f".repeat(64) },
        jointFeasibility,
        featureVector,
        powerEstimate,
        bracketAssessment,
        evidenceConfidence: lowBlindConf,
      }),
    ).toThrow(/mismatch between A-31 reviewResult and A-32 finalLedger/i);

    // 4. M3-HANDOFF@1.1.0: omits 100%-combo-absorbed groups (activeRelations === 0) from publicSummary.synergyThemes
    const handoff = buildReviewEvaluationHandoff({
      alignedInput,
      reviewResult,
      finalLedger,
      jointFeasibility,
      featureVector,
      powerEstimate,
      bracketAssessment,
      evidenceConfidence: lowBlindConf,
    });
    expect(handoff.publicSummary.synergyThemes.every((t) => t.activeSupportCount > 0)).toBe(true);
  });
});

describe("role effectiveness player projection", () => {
  it.each([
    "castingPaymentPolicyVersion",
    "permissionPaymentPolicyHash",
    "withoutManaCost",
    "spendAsAnyColor",
    "effectiveCostExpressions",
    "additionalManaCosts",
    "minimumPermissionUses",
    "useOrder",
    "knownTopCount",
    "maximumReplayCalls",
    "maximumActions",
    "actionHorizonReached",
    "chanceEquivalence",
    "permissionWindows",
    "permissionUseCounts",
    "permissionSources",
    "permissionModel",
    "consumedPhysicalIds",
    "expiresTurn",
    "resourceAccessGrants",
    "resourcePermissionSequence",
    "permissionGrantId",
    "sourceModeReceipt",
    "manaSpendingPermission",
    "permissionDeadline",
    "grantedPhysicalIds",
    "exiledPhysicalIds",
    "sourceBeforeHash",
    "stateAfterHash",
    "projectionPolicyHash",
    "nominalExileCount",
    "nominalGrantCount",
    "usedPhysicalIds",
    "permissionUseTrace",
    "sourcePhysicalId",
    "filteringRolePolicyVersion",
    "sampledReadiness",
    "sourceModelHash",
    "projectionHash",
    "coverageScope",
    "perWindowMaximumTransitions",
    "perWindowMaximumCompilerOperations",
    "seedIdentity",
    "completedSamples",
    "confidenceLevel",
    "intervalMethod",
    "intervalNumericalPadding",
    "maximumSamplingError",
    "optimizationGap",
    "modelSimplificationGap",
    "chanceSteps",
    "decisionSteps",
    "counterDraws",
    "compilerStatistics",
    "peakAllocatedStates",
    "peakExpandedStates",
    "totalCompilerOperations",
    "maximumTotalCompilerOperations",
    "maximumTransitions",
    "sampleCount",
    "sourcePolicy",
    "manaSourcePolicy",
    "successes",
    "referenceWindowSources",
    "windowContextHash",
    "topLibraryConsumption",
    "tailIntervals",
    "usesAtLeast",
    "meanInterval",
    "topLibraryAccessModes",
    "accessPattern",
    "maximumUsesPerResolution",
    "lookLocators",
    "paymentQuantityRefs",
    "topLibraryStatus",
    "topLibraryReasons",
    "resourceAccessReference",
    "resourceConsumption",
    "resourceRolePolicyVersion",
    "resourceNetOpportunityUnits",
    "resourceVelocityOpportunityUnits",
    "resourceEngineOpportunityUnits",
    "combinedResourceAvailabilityScore",
    "combinedResourcePressureScore",
    "netUnits",
    "velocityUnits",
    "engineUnits",
    "meanUses",
    "referenceTurn",
    "quantifiedUses",
    "unquantifiedUses",
    "referenceBounds",
    "lowerMeanUses",
    "upperMeanUses",
    "omittedTargetOracleIds",
    "referenceFactor",
    "sharedExpenseFactor",
    "referenceDraws",
    "referencePlayers",
    "netFactor",
    "velocityFactor",
    "engineFactor",
    "resourceAccessModes",
    "nominalCardsExiled",
    "nominalAccessibleCards",
    "cardinalityStatus",
    "perPlayerMaximum",
    "playerScope",
    "castingPayment",
    "paymentLocators",
    "selectionLocators",
    "sourceLocators",
    "quantityRefs",
    "selectorRefs",
    "timingPermission",
    "runtimePrerequisites",
    "conditionStatements",
    "conditionRefs",
    "costRefs",
    "eventRefs",
    "permissionStatement",
    "functionScope",
    "roleModeAllocation",
    "potentialUseKeys",
    "selectedUseKeys",
    "inactiveUseKeys",
    "unquantifiedUses",
    "contributionsHash",
    "headerEvidenceId",
    "optionLines",
    "selectedOptionLines",
    "conditionalExpansion",
    "consumedChannels",
    "numericConsumptionPolicy",
    "modeAllocationPolicy",
    "basisHash",
    "policyHash",
    "readinessPrograms",
    "knownComboInputHash",
    "eventFamilies",
    "auxiliaryEventIds",
    "memberEventIds",
    "requirementHashes",
    "stageAllocations",
    "allocatedStates",
    "completedStates",
    "completedEdges",
    "resourceClosureCache",
    "sourceZones",
    "storedShapes",
    "activationPartialOrder",
    "actionEligibility",
    "paymentPrecheck",
    "slotMatchingCache",
    "resourceFrontier",
    "totalManaAcquisitionBound",
    "pendingObservationPrune",
    "reviewedJointWindows",
    "reviewedContext",
    "reviewedContextHash",
    "ledgerBodyHash",
    "ledgerContentHash",
    "verifierPolicyHash",
    "readinessCalculation",
    "roleContextEvidence",
    "contextEvidenceHash",
    "pendingSourceIds",
    "contributionOwner",
    "contextualRoleSummary",
    "roleContextEvaluation",
    "incrementPerCopy",
    "intrinsicBaseEffectiveness",
    "contextualBaseEffectiveness",
    "commanderAffinity",
    "planAlignment",
    "commanderRelationIds",
    "contextPlanClaimIds",
    "relationOwners",
    "roleOwnedSynergyRelations",
    "roleOwnedRelations",
    "useKey",
    "commanderWeight",
    "planWeight",
    "multiplierCap",
    "unquantifiedContexts",
    "pendingContextSourceIds",
    "contextReasonCodes",
    "roleAbilityScopes",
    "roleScopeRefinements",
    "abilityScopePolicyHash",
    "scopeRefinements",
    "scopeId",
    "abilityPointer",
    "abilityHash",
    "roleModeInputHash",
    "instructionPointers",
    "eligibleForRefinement",
    "lineEvidenceIds",
    "originalPointer",
    "resolvedPointer",
    "startupPayment",
    "sourceZoneCodes",
    "commanderRequired",
    "zoneStates",
    "statementHash",
    "sourceProcedure",
    "manaEquivalence",
    "cacheDependencies",
    "contentDependencies",
    "contentHashes",
    "beneficiaryQualifier",
    "physicalId",
    "physicalIds",
    "knownPhysicalIds",
    "newDistinctObservations",
    "handNet",
    "profileHash",
    "semanticKey",
    "programHash",
    "programHashes",
    "compilerInputHash",
    "graphHash",
    "compilerVersion",
    "compilerOperations",
    "cardClasses",
    "unobservedByClass",
    "objectiveProbability",
    "routeProbabilities",
    "remainingMana",
    "actionDetails",
    "manaPrograms",
    "manaBehavior",
    "permanentResources",
    "landsPlayedThisTurn",
    "controllerSinceTurn",
    "enteredTurn",
    "pendingNaturalDraws",
    "discardedClasses",
    "factRefs",
    "excludedAlternatives",
    "sourceClass",
    "deploymentCost",
    "costStrings",
    "production",
    "manaCosts",
    "manaSources",
    "turnWindow",
    "drawRule",
    "readyToTap",
    "permanents",
    "sourceKind",
    "modeId",
    "factHash",
    "selectedRulesHash",
    "sourceSha256",
    "jointWindows",
    "actionCatalog",
    "modeledEventIds",
    "sharedTimeline",
    "rulesVerdict",
    "requirementHash",
    "declaredBudget",
    "executionProbability",
    "executionStatus",
    "selectedForExecution",
    "calculationResults",
    "alternativePaymentRefs",
    "activationPayments",
    "protectionModes",
    "coveredThreats",
    "requiredContext",
    "setupAssumptions",
    "canBeUsedInResponse",
    "protectsWhilePresent",
    "transferMana",
    "transferTiming",
    "transferDefinitionId",
    "expiresAt",
    "inhibitsControllerTargeting",
    "linkedReturnRefs",
    "usesSourceCard",
    "selectionDepth",
    "selectionStatement",
    "additionalCostCardsFromHand",
    "resolutionCardsFromHand",
    "minimumOtherHandCards",
    "handExpenseRefs",
    "handAccountingStatus",
    "handAccountingReasons",
    "postDrawSelectionDepth",
    "manaRolePolicyVersion",
    "productionKind",
    "producedColors",
    "grossMana",
    "activationMana",
    "deploymentMana",
    "netPerUse",
    "effectiveTutorContributions",
    "searchBinding",
    "queryPointer",
    "paymentDefinitionId",
    "paymentAbilityPointer",
    "alternativeDefinitionId",
    "declaredZones",
    "scenarioLabel",
    "calculationCoverage",
    "roleCoverage",
    "quantificationCoverage",
    "expectedUseCount",
    "quantifiedUseCount",
    "unquantifiedUseCount",
    "expectedProbeCount",
    "unsupportedProbeCount",
    "roleEffectiveness",
    "archetypeEvidence",
    "accessCoverage",
    "readinessDiscount",
    "slotPolicyVersion",
    "tutorPolicyVersion",
    "acquisitionBounds",
    "supportWindowAnalysis",
    "declaredMana",
    "declaredLife",
    "accessEventAnalysis",
    "naturalSourceUnion",
    "eligibleTutorSourceUnion",
    "interactionModes",
    "paymentEvidenceIds",
    "scopeFactor",
    "qualityFactor",
    "drawAccessModes",
    "deploymentCardsFromHand",
    "activationCardsFromHand",
    "firstResolutionHandNet",
    "perResolutionHandNet",
    "roleSummary",
    "effectiveDrawEngineUnits",
    "handReplenishmentUnits",
    "filteringUnits",
    "resourceAccessUnits",
    "sustainedRampUnits",
    "burstRampUnits",
    "graveyardRecoveryUnits",
    "repeatableDrawUnits",
    "interactionUnits",
    "tutorRecoveryWeight",
    "baseEffectiveness",
    "contextualEffectiveness",
    "effectiveRoleUnits",
    "handReplenishmentAdequacy",
    "velocityFilteringScore",
    "effectiveTutorUnits",
    "sustainedRampDensity",
    "explosiveBurstDensity",
    "roleUseFactors",
    "additionalRoleFacts",
    "fixedManaModes",
    "tutorCoverage",
    "netOnDeployment",
    "nextTurnMainPhase",
    "paybackTurns",
    "conditionalContributions",
    "drawScaling",
    "costReductionCoverage",
  ])("rejects nested %s", (key) => {
    expect(() => assertPlayerSafeProjection({ cards: [{ analysis: { [key]: 0 } }] })).toThrow(
      /privacy boundary violation/i,
    );
  });
});

describe("module-three role units", () => {
  it("uses each tutor ability's own breadth and selects the best realized alternative", () => {
    // Runtime-only aggregation counterfactual; never persisted as an intrinsic or Gate artifact.
    const input = roleCostFixture.CEDH01 as unknown as Parameters<typeof buildRoleEvidence>[0];
    const evidence = buildRoleEvidence(input);
    const seed = evidence.contributions[0];
    const narrow = {
      ...seed,
      channel: "tutor" as const,
      definitionId: "narrow",
      locator: "/abilities/0/instructions/0",
      baseEffectiveness: 2,
    };
    const wide = {
      ...seed,
      channel: "tutor" as const,
      definitionId: "wide",
      locator: "/abilities/1/instructions/0",
      baseEffectiveness: 1,
    };
    const coverage = [
      {
        oracleId: seed.oracleId,
        zone: "main" as const,
        definitionId: narrow.definitionId,
        locator: narrow.locator,
        complete: true,
        candidateOracleIds: ["a"],
        copies: 1,
        breadth: 0.1,
      },
      {
        oracleId: seed.oracleId,
        zone: "main" as const,
        definitionId: wide.definitionId,
        locator: wide.locator,
        complete: true,
        candidateOracleIds: ["a", "b"],
        copies: 2,
        breadth: 0.8,
      },
    ];
    const calculate = (rows: typeof coverage) =>
      summarizeRoleEffectiveness({
        cardFacts: input.cardFacts,
        roleEffectiveness: {
          ...evidence,
          contributions: [narrow, wide],
          conditionalContributions: [],
          tutorCoverage: rows,
        },
      });
    expect(calculate(coverage).effectiveTutorUnits).toBeCloseTo(0.8);
    expect(calculate([...coverage].reverse()).effectiveTutorUnits).toBeCloseTo(0.8);
    expect(
      calculate(coverage.filter((row) => row.definitionId === "wide")).effectiveTutorUnits,
    ).toBeCloseTo(0.8);
    expect(calculate([]).effectiveTutorUnits).toBe(0);
    expect(calculate(coverage).effectiveTutorContributions).toEqual([
      expect.objectContaining({
        definitionId: "wide",
        locator: wide.locator,
        breadth: 0.8,
        effectiveUnits: 0.8,
      }),
    ]);
  });
  it("counts copies, separates channels and never grants a conditional free mode automatically", () => {
    const input = roleCostFixture.CEDH01 as unknown as Parameters<typeof buildRoleEvidence>[0];
    const roleEffectiveness = buildRoleEvidence(input);
    const first = summarizeRoleEffectiveness({ cardFacts: input.cardFacts, roleEffectiveness });
    expect(first.units.counterspell).toBeCloseTo(
      roleEffectiveness.contributions.reduce((sum, c) => sum + c.baseEffectiveness, 0),
    );
    expect(first.excludedConditionalModes).toBe(2);
    const changed = structuredClone(input.cardFacts);
    changed[0].quantity += 1;
    const extra = summarizeRoleEffectiveness({ cardFacts: changed, roleEffectiveness });
    expect(extra.units.counterspell).toBeGreaterThan(first.units.counterspell);
    expect(first.units["hand-replenishment"]).toBe(0);
    expect(first.units.filtering).toBe(0);
  });
  it("deduplicates the same benefit and keeps distinct channels as separate evidence", () => {
    const input = roleCostFixture.CEDH01 as unknown as Parameters<typeof buildRoleEvidence>[0];
    const evidence = buildRoleEvidence(input);
    const first = summarizeRoleEffectiveness({
      cardFacts: input.cardFacts,
      roleEffectiveness: evidence,
    });
    evidence.contributions.push(...structuredClone(evidence.contributions));
    expect(
      summarizeRoleEffectiveness({ cardFacts: input.cardFacts, roleEffectiveness: evidence }).units,
    ).toEqual(first.units);
  });
});

describe("accepted-plan archetype finalization", () => {
  function fixture() {
    const { basic, advanced } = createModule3Fixture({ includeCombo: true });
    const ledger = buildFinalLedgerV2(
      advanced,
      validateOnlineReviewV2(basic, advanced, buildValidReviewPackage(basic, advanced)),
    );
    const feasibility = analyzeJointFeasibility(basic, advanced, ledger, FEASIBILITY_POLICY_V1);
    const route = advanced.knownCombos.routeGroups.routes[0];
    for (const path of ledger.finalPlan.paths) {
      path.verdict = "accepted";
      path.linkedComboRouteIds = [route.routeId];
      path.keySlotOracleIds = [...route.components];
    }
    return { basic, advanced, ledger, feasibility, route };
  }
  it("allows an accepted dedicated combo plan to stay primary at a slow clock", () => {
    const { basic, advanced, ledger, feasibility } = fixture();
    for (const row of feasibility.comboFeasibilities) {
      row.typicalViableTurn = 10;
      row.turn7JointProbability = 0.01;
    }
    const result = classifyFinalDeckArchetype(basic, advanced, ledger, feasibility);
    expect(result.classification.primaryStyle).toBe("Combo");
    expect(result.basis.acceptedDedicatedPathIds.length).toBeGreaterThan(0);
  });
  it("recognizes accepted component coverage even when the plan omitted a route link", () => {
    const { basic, advanced, ledger, feasibility } = fixture();
    for (const path of ledger.finalPlan.paths) path.linkedComboRouteIds = [];
    const result = classifyFinalDeckArchetype(basic, advanced, ledger, feasibility);
    expect(result.classification.primaryStyle).toBe("Combo");
  });
  it("keeps a rejected combo out of the final main and secondary combo labels", () => {
    const { basic, advanced, ledger, feasibility } = fixture();
    for (const status of ledger.comboStatuses) status.finalVerdict = "rejected";
    const result = classifyFinalDeckArchetype(basic, advanced, ledger, feasibility);
    expect(result.classification.primaryTheme).not.toBe("combo");
    expect(result.acceptedRouteFamilies).toHaveLength(0);
  });
  it("treats a route without an accepted dedicated path as a secondary line", () => {
    const { basic, advanced, ledger, feasibility } = fixture();
    for (const path of ledger.finalPlan.paths) {
      path.linkedComboRouteIds = [];
      path.keySlotOracleIds = [];
    }
    const result = classifyFinalDeckArchetype(basic, advanced, ledger, feasibility);
    expect(result.classification.primaryTheme).not.toBe("combo");
    expect(result.secondaryThemes.some((theme) => theme.theme === "combo")).toBe(true);
  });
});

describe("explicit consumption of role-aware mana channels", () => {
  it("separates ongoing capacity from a one-shot burst and replaces the old ramp count", () => {
    const { basic, advanced } = createModule3Fixture();
    const ledger = buildFinalLedgerV2(
      advanced,
      validateOnlineReviewV2(basic, advanced, buildValidReviewPackage(basic, advanced)),
    );
    const feasibility = analyzeJointFeasibility(basic, advanced, ledger, FEASIBILITY_POLICY_V1);
    const vector = aggregateDeckFeaturesV2(
      basic,
      advanced,
      ledger,
      feasibility,
      ATTRIBUTION_POLICY_V1,
    );
    const point = (sustained: number, burst: number, oldCount = 0) =>
      computePointEstimateV2(
        {
          ...vector,
          features: {
            ...vector.features,
            manaRolePolicyVersion: "RoleManaConsumptionPolicy@1",
            sustainedRampUnits: sustained,
            burstRampUnits: burst,
            sustainedRampDensity: sustained / 10,
            explosiveBurstDensity: burst / 10,
            earlyRampDensity: oldCount,
          },
        },
        HEURISTIC_POWER_POLICY_V2,
      );
    const zero = point(0, 0);
    const ritual = point(0, 5);
    const permanent = point(5, 0);
    expect(ritual.dimensions.speed).toBeGreaterThan(zero.dimensions.speed);
    expect(ritual.dimensions.resourcePressure).toBe(zero.dimensions.resourcePressure);
    expect(permanent.dimensions.resourcePressure).toBeGreaterThan(zero.dimensions.resourcePressure);
    expect(permanent.dimensions.speed).toBeGreaterThan(zero.dimensions.speed);
    expect(point(5, 0, 1)).toEqual(permanent);
    const malformed = {
      ...vector,
      features: {
        ...vector.features,
        manaRolePolicyVersion: "RoleManaConsumptionPolicy@1" as const,
      },
    };
    expect(() => computePointEstimateV2(malformed, HEURISTIC_POWER_POLICY_V2)).toThrow(
      /mana.*channel/i,
    );
    const legacyLow = computePointEstimateV2(
      { ...vector, features: { ...vector.features, earlyRampDensity: 0 } },
      HEURISTIC_POWER_POLICY_V2,
    );
    const legacyHigh = computePointEstimateV2(
      { ...vector, features: { ...vector.features, earlyRampDensity: 1 } },
      HEURISTIC_POWER_POLICY_V2,
    );
    expect(legacyHigh.dimensions.speed).toBeGreaterThan(legacyLow.dimensions.speed);
  });
});

describe("serialized internal calculation privacy", () => {
  it.each([
    { summary: JSON.stringify({ completedSamples: 8 }) },
    { markdown: '```json\n{"resourceAccessModes": []}\n```' },
    { text: "Internal SourceBoundTurnPolicyEstimate@1" },
    { nested: [{ text: "SeededPolicyEstimate@1" }] },
    { nested: [{ text: "ResourcePermissionPolicyWitness@1" }] },
    { nested: [{ text: "SourceTurnDecisionWitness@1" }] },
    { nested: [{ text: "SourceBoundPermissionTurnPolicy@1" }] },
    { nested: [{ text: "D14SampledReadinessPolicy@2" }] },
    { nested: [{ text: "ResourceAccessReferenceEvaluation@1" }] },
    { nested: [{ text: "BoundTutorProgram@1" }] },
    { nested: [{ text: "BoundTutorResolution@1" }] },
    { nested: [{ text: "BoundTutorStatePolicy@1" }] },
    { nested: [{ text: "D14TutorProjectionPolicy@1" }] },
    { nested: [{ text: "D14TutorSupportReadinessPolicy@1" }] },
    { nested: [{ text: "JointFeasibilityReport@6" }] },
    { text: JSON.stringify({ tutorModel: "synthetic-private-method" }) },
    { text: JSON.stringify({ tutorGrammarV2: true }) },
    {
      text: JSON.stringify({
        physicalRecoveryWindows: true,
        recoveryModel: "physical-bound-restoration@1",
      }),
    },
    {
      text: JSON.stringify({
        physicalRecoveryBindings: [],
        restartFrameHash: "private",
        startupPaymentHash: "private",
      }),
    },
    { nested: [{ text: "BoundPhysicalRecoveryWindow@1" }] },
    {
      text: JSON.stringify({
        sharedSupportModel: "physical-cost-objects@1",
        physicalSupportWindows: true,
      }),
    },
    {
      text: JSON.stringify({
        physicalSupportBindings: [],
        physicalSupportPolicy: "private",
        remainingFramePolicy: "private",
        inspectionPolicyHash: "private",
      }),
    },
    { nested: [{ text: "BoundPhysicalSupportWindow@1" }] },
    { nested: [{ text: "BoundPhysicalSupportPolicy@1" }] },
    { nested: [{ text: "ComboRemainingFramePolicy@1" }] },
    { nested: [{ text: "SourceBoundTurnAccessPhysicalSupportKernel@1" }] },
    { nested: [{ text: "D14PhysicalResponseSupportPolicy@1" }] },
    {
      text: JSON.stringify({
        componentSources: [],
        componentModel: "source-bound-inactive-bodies@1",
      }),
    },
    { text: JSON.stringify({ componentPolicy: "private", inactiveAbilityDefinitionIds: [] }) },
    { nested: [{ text: "BoundComponentProgram@1" }] },
    { text: JSON.stringify({ stackInteractionModes: [] }) },
    { nested: [{ text: "StackInteractionMode@1" }] },
    { nested: [{ text: "RoleUseCoverage@2" }] },
    { text: JSON.stringify({ conditionalRemovalReference: {} }) },
    { text: JSON.stringify({ quantityBindings: [], lifeAfterPayment: "private" }) },
    { text: JSON.stringify({ targetPoolBindings: [], queryPointer: "private" }) },
    { nested: [{ text: "ConditionalRemovalReference@1" }] },
    { nested: [{ text: "LifecycleRoleMode@2" }] },
    { nested: [{ text: "RoleEvidence@5" }] },
    { text: JSON.stringify({ resolutionReplacements: [] }) },
    { nested: [{ text: "RoleEffectivenessPolicy@2" }] },
    {
      text: JSON.stringify({
        componentSupportModel: "source-bound-components-with-physical-support@1",
      }),
    },
    { nested: [{ text: "BoundComponentExecutionPolicy@1" }] },
    { nested: [{ text: "D14ComponentSupportPolicy@1" }] },
    { nested: [{ text: "BoundComponentDeployment@1" }] },
    { nested: [{ text: "BoundComponentDeploymentPolicy@1" }] },
    { nested: [{ text: "SourceBoundTurnAccessComponentKernel@1" }] },
    { nested: [{ text: "BoundPhysicalRecoveryPolicy@1" }] },
    { nested: [{ text: "BoundSupportOperationPolicy@3" }] },
    { nested: [{ text: "SourceBoundTurnAccessPhysicalRecoveryKernel@1" }] },
    { text: JSON.stringify({ startingFrameClassPolicy: "source-predicate-classes@1" }) },
    { text: JSON.stringify({ startingFrames: [], startingFrameBindings: [] }) },
    { nested: [{ text: "ComboStartingFrameResolution@1" }] },
    { nested: [{ text: "ComboStartingFramePolicy@1" }] },
    { nested: [{ text: "SourceBoundTurnAccessStartingFrameKernel@1" }] },
    { text: JSON.stringify({ permanentTutorWindows: true }) },
    { text: JSON.stringify({ permanentTutorSources: [], commanderCasts: {} }) },
    { nested: [{ text: "BoundPermanentTutorProgram@1" }] },
    { nested: [{ text: "BoundPermanentTutorResolution@1" }] },
    { nested: [{ text: "BoundPermanentTutorPolicy@1" }] },
    { text: JSON.stringify({ tutorSources: [] }) },
    { nested: [{ text: "ConditionalSupportReadiness@1" }] },
    { nested: [{ text: "D14SupportSelection@1" }] },
    { nested: [{ text: "SharedSupportTransitionPolicy@1" }] },
    { nested: { supportReadiness: { value: 1 } } },
    ...[
      "sourceInputHash",
      "selectionHash",
      "scenarioKinds",
      "windowCount",
      "eventCount",
      "opponentFrequency",
      "routeExecution",
    ].map((key) => ({ text: JSON.stringify({ [key]: "internal-placeholder" }) })),
    { markdown: JSON.stringify({ supportScenarios: [] }) },
    { nested: { sourcePhysicalId: "synthetic-source", familyEventId: "synthetic-event" } },
    { nested: [{ text: "OrderedLibraryBudgetReference@1" }] },
    { nested: [{ text: "OrderedLibraryCostPolicy@1" }] },
    { nested: [{ text: "TopLibraryAccessMode@1" }] },
    { nested: [{ text: "TopLibraryAccessProjectionPolicy@1" }] },
    { nested: [{ text: "RoleEvidence@2" }] },
    { nested: [{ text: "FiniteAccessBudgetExpectation@1" }] },
    { nested: [{ text: "RoleResourceAccessReferencePolicy@1" }] },
  ])("rejects serialized calculation data through a string field", (value) => {
    expect(() => assertPlayerSafeProjection(value)).toThrow(/privacy boundary violation/i);
  });
  it("allows an ordinary evidence-based description", () => {
    expect(() =>
      assertPlayerSafeProjection({ assessmentSummary: { confidenceLevel: "medium" } }),
    ).not.toThrow();
    expect(() =>
      assertPlayerSafeProjection({
        summary: "Card selection is available, while sustained draw depends on your commander.",
      }),
    ).not.toThrow();
  });
});

it("consumes owned independent hand and filtering availability in consistency without raising pressure or speed", () => {
  const { basic, advanced } = createModule3Fixture({ includeCombo: false }),
    ledger = buildFinalLedgerV2(
      advanced,
      validateOnlineReviewV2(basic, advanced, buildValidReviewPackage(basic, advanced)),
    ),
    feasibility = analyzeJointFeasibility(basic, advanced, ledger, FEASIBILITY_POLICY_V1),
    old = aggregateDeckFeaturesV2(basic, advanced, ledger, feasibility, ATTRIBUTION_POLICY_V1);
  old.features.drawEfficiencyScore = 0;
  const next = structuredClone(old) as any;
  next.nodeVersion = "2.40.0";
  next.features.ownedResourceAvailabilityScore = 1;
  const before = computePointEstimateV2(old, HEURISTIC_POWER_POLICY_V2),
    after = computePointEstimateV2(next, HEURISTIC_POWER_POLICY_V2);
  expect(after.dimensions.consistency).toBeGreaterThan(before.dimensions.consistency);
  for (const dimension of [
    "speed",
    "resourcePressure",
    "interaction",
    "resilience",
    "winConditionQuality",
  ] as const)
    expect(after.dimensions[dimension]).toBe(before.dimensions[dimension]);
});

it("includes independently owned filtering availability in the declared confidence stress group", () => {
  const vector = structuredClone(benefitFixture.featureVector) as any,
    ledger = benefitFixture.ledger as any,
    feasibility = benefitFixture.feasibility as any,
    policies = createDefaultModule3PolicyBundle(true),
    power = estimatePowerV2(vector, ledger, policies.power),
    result = assessEvidenceConfidenceV2({
      featureVector: vector,
      ledger,
      feasibility,
      powerEstimate: power,
      confidencePolicy: policies.confidence,
      powerPolicy: policies.power,
    });
  expect(
    result.perturbationDeltas.some(
      (r) => r.featureKey === "group:offhand-resource-and-owned-filtering",
    ),
  ).toBe(true);
});
