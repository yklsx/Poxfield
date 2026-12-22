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
import { aggregateDeckFeaturesV2 } from "../evaluation/feature-aggregate-v2";
import {
  computePointEstimateV2,
  estimatePowerV2,
  R41_POWER_V2_VERSION,
} from "../evaluation/power-estimate-v2";
import { assessBracketV2 } from "../evaluation/bracket-policy-v2";
import { assessEvidenceConfidenceV2 } from "../evaluation/evidence-confidence-v2";
import { assertPlayerSafeProjection, buildReviewEvaluationHandoff } from "../handoff";
import { alignModule3Inputs } from "../workflow-v2";
import { powerEstimateV2Schema } from "../contracts";
import {
  computeStructuralIntervalV2,
  DEFAULT_STRUCTURAL_INTERVAL_POLICY_V1,
  selectGapAwareDrivers,
} from "../evaluation/structural-interval-v2";
import { buildValidReviewPackage, createModule3Fixture } from "./test-fixtures";

describe("Module 3: R-41@2.4.0 structural performance interval & gap-aware range drivers", () => {
  it("selects 1 driver when the top channel dominates, 2-3 when close, and fallback when all are mild", () => {
    const sel = DEFAULT_STRUCTURAL_INTERVAL_POLICY_V1.driverSelection;

    // All below minPrimaryScore (0.28) -> calm fallback
    expect(
      selectGapAwareDrivers(
        [
          { code: "a", score: 0.27 },
          { code: "b", score: 0.22 },
        ],
        sel,
        "mild",
      ),
    ).toEqual(["mild"]);

    // Clear dominant #1 (gap > 0.18 / ratio < 0.70) -> show #1 only
    expect(
      selectGapAwareDrivers(
        [
          { code: "fast", score: 0.75 },
          { code: "ceil", score: 0.42 },
          { code: "snow", score: 0.32 },
        ],
        sel,
        "mild",
      ),
    ).toEqual(["fast"]);

    // Close 2-way tie -> show 2, drop distant 3rd
    expect(
      selectGapAwareDrivers(
        [
          { code: "exec", score: 0.65 },
          { code: "def", score: 0.65 },
          { code: "cmd", score: 0.4 },
        ],
        sel,
        "mild",
      ),
    ).toEqual(["def", "exec"]);

    // Close 3-way tie -> show all 3
    expect(
      selectGapAwareDrivers(
        [
          { code: "ceil", score: 0.42 },
          { code: "snow", score: 0.39 },
          { code: "burst", score: 0.32 },
        ],
        sel,
        "mild",
      ),
    ).toEqual(["ceil", "snow", "burst"]);
  });

  it("preserves pointEstimate bit-for-bit between legacy symmetric mode and R-41@2.4.0 structural mode", () => {
    const { basic, advanced } = createModule3Fixture({
      includeCombo: true,
      includeCardScores: true,
    });
    const reviewPkg = buildValidReviewPackage(basic, advanced);
    const reviewResult = validateOnlineReviewV2(basic, advanced, reviewPkg);
    const ledger = buildFinalLedgerV2(advanced, reviewResult);
    const feasibility = analyzeJointFeasibility(basic, advanced, ledger, FEASIBILITY_POLICY_V1);
    const fv = aggregateDeckFeaturesV2(basic, advanced, ledger, feasibility, ATTRIBUTION_POLICY_V1);

    const legacy = estimatePowerV2(fv, ledger, HEURISTIC_POWER_POLICY_V2);
    const structural = estimatePowerV2(fv, ledger, HEURISTIC_POWER_POLICY_V2, {
      basic,
      advanced,
      feasibility,
    });
    const pointOnly = computePointEstimateV2(fv, HEURISTIC_POWER_POLICY_V2);

    expect(structural.nodeVersion).toBe(R41_POWER_V2_VERSION);
    expect(structural.pointEstimate).toBe(legacy.pointEstimate);
    expect(structural.pointEstimate).toBe(pointOnly.pointEstimate);
    expect(structural.interval.intervalKind).toBe("structural-asymmetric");
    expect(structural.rangeDrivers?.framing).toBe("structural-performance-envelope");
    expect(structural.internalBreakdown.structuralInterval?.policyVersion).toBe(
      "StructuralPerformanceEnvelope@1",
    );
    expect(structural.interval.low).toBeLessThanOrEqual(structural.pointEstimate);
    expect(structural.interval.high).toBeGreaterThanOrEqual(structural.pointEstimate);
  });

  it("fails fast if structuralContext is supplied without policy.structuralInterval or with invalid score bounds", () => {
    const { basic, advanced } = createModule3Fixture();
    const reviewResult = validateOnlineReviewV2(
      basic,
      advanced,
      buildValidReviewPackage(basic, advanced),
    );
    const ledger = buildFinalLedgerV2(advanced, reviewResult);
    const feasibility = analyzeJointFeasibility(basic, advanced, ledger, FEASIBILITY_POLICY_V1);
    const fv = aggregateDeckFeaturesV2(basic, advanced, ledger, feasibility, ATTRIBUTION_POLICY_V1);

    const policyWithoutStructural = { ...HEURISTIC_POWER_POLICY_V2, structuralInterval: undefined };
    expect(() =>
      estimatePowerV2(fv, ledger, policyWithoutStructural, { basic, advanced, feasibility }),
    ).toThrow(/requires policy\.structuralInterval/);

    expect(() =>
      computeStructuralIntervalV2({
        pointEstimate: Number.NaN,
        dimensions: {
          speed: 5,
          consistency: 5,
          interaction: 5,
          resilience: 5,
          winConditionQuality: 5,
          resourcePressure: 5,
        },
        structuralComposite: 5,
        cardScoreBaseline10: null,
        featureVector: fv,
        ledger,
        context: { basic, advanced, feasibility },
      }),
    ).toThrow(/invalid pointEstimate/);
  });

  it("excludes interaction counterspells/wipes from explosive fast-mana count and gates graveyard hate via M2 mechanisms", () => {
    const fx = createModule3Fixture({ includeCombo: false });
    const reviewResult = validateOnlineReviewV2(
      fx.basic,
      fx.advanced,
      buildValidReviewPackage(fx.basic, fx.advanced),
    );
    const ledger = buildFinalLedgerV2(fx.advanced, reviewResult);
    const feasibility = analyzeJointFeasibility(
      fx.basic,
      fx.advanced,
      ledger,
      FEASIBILITY_POLICY_V1,
    );
    const fv = aggregateDeckFeaturesV2(
      fx.basic,
      fx.advanced,
      ledger,
      feasibility,
      ATTRIBUTION_POLICY_V1,
    );

    // Add a 2-MV interaction producer (like Mana Drain) + a 4-MV interaction wipe producer (like Culling Ritual)
    // plus a genuine 0-MV fast mana piece (like Lotus Petal).
    const interactionProducerId = "inter-mana-drain";
    const wipeProducerId = "inter-culling-ritual";
    const trueFastManaId = "fast-lotus-petal";
    const basicWithProducers = {
      ...fx.basic,
      capabilityFeatures: {
        ...fx.basic.capabilityFeatures,
        roles: [
          ...fx.basic.capabilityFeatures.roles,
          {
            ...fx.basic.capabilityFeatures.roles[0],
            roleId: "a".repeat(63) + "1",
            oracleId: interactionProducerId,
            role: "interaction" as const,
            subRole: "counterspell" as const,
            status: "confirmed" as const,
          },
          {
            ...fx.basic.capabilityFeatures.roles[0],
            roleId: "a".repeat(63) + "2",
            oracleId: wipeProducerId,
            role: "interaction" as const,
            subRole: "board-wipe" as const,
            status: "confirmed" as const,
          },
        ],
        manaProducers: [
          {
            oracleId: interactionProducerId,
            zone: "main" as const,
            quantity: 1,
            manaValue: 2,
            isCreature: false,
            hasHaste: false,
            consumesSource: true,
            producedColors: ["C" as const],
            netManaAmount: 2,
          },
          {
            oracleId: wipeProducerId,
            zone: "main" as const,
            quantity: 1,
            manaValue: 4,
            isCreature: false,
            hasHaste: false,
            consumesSource: true,
            producedColors: ["B" as const, "G" as const],
            netManaAmount: 2,
          },
          {
            oracleId: trueFastManaId,
            zone: "main" as const,
            quantity: 1,
            manaValue: 0,
            isCreature: false,
            hasHaste: false,
            consumesSource: true,
            producedColors: ["U" as const],
            netManaAmount: 1,
          },
        ],
      },
    };

    const power = estimatePowerV2(fv, ledger, HEURISTIC_POWER_POLICY_V2, {
      basic: basicWithProducers,
      advanced: fx.advanced,
      feasibility,
    });
    // Only the genuine 0-MV fast mana piece is counted; Mana Drain & Culling Ritual are excluded.
    expect(power.internalBreakdown.structuralInterval?.explosiveFastManaCount).toBe(1);

    // Tag all accepted paths with graveyard while M2 has zero graveyard/death relations vs rich M2 graveyard relations.
    const gyLedger = {
      ...ledger,
      finalPlan: {
        ...ledger.finalPlan,
        paths: ledger.finalPlan.paths.map((p) => ({
          ...p,
          requiredZones: [...new Set([...p.requiredZones, "graveyard"])],
        })),
      },
    };
    const noGyMechAdvanced = {
      ...fx.advanced,
      mechanisms: {
        ...fx.advanced.mechanisms,
        equivalenceGroups: fx.advanced.mechanisms.equivalenceGroups.filter(
          (g) =>
            g.family !== "zone-supply" &&
            g.family !== "dies-trigger" &&
            g.family !== "shared-graveyard-card",
        ),
      },
    };
    const richGyMechAdvanced = {
      ...fx.advanced,
      mechanisms: {
        ...fx.advanced.mechanisms,
        equivalenceGroups: [
          ...noGyMechAdvanced.mechanisms.equivalenceGroups,
          {
            ...fx.advanced.mechanisms.equivalenceGroups[0],
            equivalenceKey: "f".repeat(64),
            family: "zone-supply" as const,
            polarity: "synergy" as const,
            relationCount: 60,
          },
        ],
      },
    };

    const lowGatePower = estimatePowerV2(fv, gyLedger, HEURISTIC_POWER_POLICY_V2, {
      basic: basicWithProducers,
      advanced: noGyMechAdvanced,
      feasibility,
    });
    const highGatePower = estimatePowerV2(fv, gyLedger, HEURISTIC_POWER_POLICY_V2, {
      basic: basicWithProducers,
      advanced: richGyMechAdvanced,
      feasibility,
    });
    expect(lowGatePower.internalBreakdown.structuralInterval!.gyMechanismGate).toBeLessThan(0.3);
    expect(highGatePower.internalBreakdown.structuralInterval!.gyMechanismGate).toBe(1);
    expect(
      highGatePower.internalBreakdown.structuralInterval!.downsideChannels.externalHate,
    ).toBeGreaterThan(
      lowGatePower.internalBreakdown.structuralInterval!.downsideChannels.externalHate,
    );
  });

  it("enforces player-safe privacy boundary on M3 handoff and keeps legacy 2.3.0 PowerEstimateV2 artifacts valid", () => {
    const { basic, advanced } = createModule3Fixture({
      includeCombo: true,
      includeCardScores: true,
    });
    const reviewPackage = buildValidReviewPackage(basic, advanced);
    const alignedInput = alignModule3Inputs({
      basic,
      advanced,
      policies: createDefaultModule3PolicyBundle(),
      reviewPackage,
      playerIntent: null,
    });
    const reviewResult = validateOnlineReviewV2(basic, advanced, reviewPackage);
    const finalLedger = buildFinalLedgerV2(advanced, reviewResult);
    const jointFeasibility = analyzeJointFeasibility(
      basic,
      advanced,
      finalLedger,
      FEASIBILITY_POLICY_V1,
    );
    const featureVector = aggregateDeckFeaturesV2(
      basic,
      advanced,
      finalLedger,
      jointFeasibility,
      ATTRIBUTION_POLICY_V1,
    );
    const powerEstimate = estimatePowerV2(featureVector, finalLedger, alignedInput.policies.power, {
      basic,
      advanced,
      feasibility: jointFeasibility,
    });
    const bracketAssessment = assessBracketV2(
      basic,
      finalLedger,
      jointFeasibility,
      BRACKET_RULE_POLICY_V2,
      COMMANDER_BRACKET_POLICY_SNAPSHOT,
      null,
    );
    const evidenceConfidence = assessEvidenceConfidenceV2({
      featureVector,
      ledger: finalLedger,
      feasibility: jointFeasibility,
      powerEstimate,
      confidencePolicy: EVIDENCE_CONFIDENCE_POLICY_V2,
      powerPolicy: alignedInput.policies.power,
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

    // Player-safe projection includes rangeDrivers and passes privacy assertion.
    expect(handoff.publicSummary.powerAssessment.rangeDrivers?.framing).toBe(
      "structural-performance-envelope",
    );
    expect(() => assertPlayerSafeProjection(handoff.publicSummary)).not.toThrow();

    // Injecting any internal structural-interval key must immediately trip the privacy guard.
    for (const forbiddenKey of [
      "structuralInterval",
      "upsideChannels",
      "downsideChannels",
      "disruptionMultiplier",
      "goodstuffFloor",
      "gyMechanismGate",
    ]) {
      expect(() =>
        assertPlayerSafeProjection({
          ...handoff.publicSummary,
          powerAssessment: {
            ...handoff.publicSummary.powerAssessment,
            [forbiddenKey]: 0.5,
          },
        }),
      ).toThrow(new RegExp(`forbidden internal key "${forbiddenKey}"`));
    }

    // Legacy 2.3.0 frozen artifact without new optional fields still validates cleanly.
    const legacyPayload = {
      schemaVersion: "PowerEstimateV2@1",
      nodeVersion: "2.3.0",
      policyVersion: "2.1.0",
      calibrationStatus: "uncalibrated",
      mode: "structural-with-card-baseline",
      pointEstimate: 5.1,
      interval: { low: 4.55, high: 5.65, halfWidth: 0.55 },
      dimensions: {
        speed: 5,
        consistency: 5,
        interaction: 5,
        resilience: 5,
        winConditionQuality: 5,
        resourcePressure: 5,
      },
      internalBreakdown: {
        visibility: "internal",
        structuralComposite: 5.0,
        cardScoreBaselineWeightApplied: 0.18,
        cardScoreBaseline10: 5.5,
        halfWidthComponents: {
          base: 0.55,
          missingCardScores: 0,
          unresolvedClaims: 0,
          blindSpots: 0,
          baselineDivergence: 0,
        },
      },
    };
    expect(() => powerEstimateV2Schema.parse(legacyPayload)).not.toThrow();
  });
});
