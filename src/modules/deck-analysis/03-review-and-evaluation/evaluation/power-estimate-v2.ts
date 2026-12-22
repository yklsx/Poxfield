import { consumeOwnedResourceConsistency } from "../roles/role-benefit-ownership";
import { ROLE_FILTERING_CONSUMPTION_POLICY } from "../roles/role-effectiveness";
import { ROLE_AGGREGATION_POLICY, ROLE_MANA_CONSUMPTION_POLICY } from "../roles/role-effectiveness";
import type { NodeManifest } from "@/lib/workflow/contracts";
import {
  powerEstimateV2Schema,
  type DeckFeatureVectorV2,
  type FinalLedgerV2,
  type HeuristicPowerPolicyV2,
  type PowerEstimateV2,
} from "../contracts";
import {
  computeStructuralIntervalV2,
  type StructuralIntervalContext,
} from "./structural-interval-v2";

export const R41_POWER_V2_VERSION = "2.4.0";

export const R41_POWER_V2_MANIFEST: NodeManifest = {
  nodeId: "R-41",
  version: R41_POWER_V2_VERSION,
  kind: "deterministic",
  responsibility:
    "Compute uncalibrated 6-dimension heuristic power estimate and anchored asymmetric structural performance interval, integrating strictly internal BasicCardScores@1 baseline when present or degrading explicitly when absent.",
  inputSchema:
    "DeckFeatureVector@2 + FinalLedgerV2@1 + JointFeasibilityReport@1 + HeuristicPowerPolicy@2",
  outputSchema: "PowerEstimateV2@1",
  dependencies: ["R-40", "A-32", "D-14"],
  cachePolicy:
    "feature-vector-hash + ledger-hash + feasibility-hash + power-policy-version + node-version",
  timeoutMs: 10_000,
  failurePolicy: "abort-workflow",
  owner: "review-and-evaluation",
};

function clamp10(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(10, value));
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function round2(value: number): number {
  return Math.round(clamp10(value) * 100) / 100;
}

/**
 * Blend combo median (50%) and earliest (25% high-roll) viable turns into a single effective combo clock.
 * Prevents a low-probability T5 high-roll without median support from impersonating a consistent T5 win clock.
 */
function computeEffectiveComboClock(
  earliestTurn: number | null,
  typicalTurn: number | null,
): number | null {
  if (typicalTurn !== null && earliestTurn !== null) {
    return 0.65 * typicalTurn + 0.35 * earliestTurn;
  }
  if (typicalTurn !== null) return typicalTurn;
  if (earliestTurn !== null) return earliestTurn + 1.5;
  return null;
}

export function computePointEstimateV2(
  featureVector: DeckFeatureVectorV2,
  policy: HeuristicPowerPolicyV2,
): {
  dimensions: PowerEstimateV2["dimensions"];
  structuralComposite: number;
  cardWeightApplied: number;
  cardScore10: number | null;
  hasCardScores: boolean;
  mode: PowerEstimateV2["mode"];
  pointEstimate: number;
} {
  const f = featureVector.features;
  const readiness = featureVector.readinessConsumption;
  if (readiness && f.planAvailabilityReferenceScore === undefined)
    throw new Error("Numeric readiness score is missing");
  const planAvailability = readiness
    ? f.planAvailabilityReferenceScore!
    : f.bestPlanTurn7JointProbability;
  const planClock = readiness ? readiness.planReferenceTurn : f.bestPlanTypicalTurn;
  const effectiveComboClock = readiness
    ? readiness.comboReferenceTurn
    : computeEffectiveComboClock(f.bestComboEarliestTurn, f.bestComboTypicalTurn);
  // Synergy engine quality combines deck-wide density with R-40@2.1.0 core engine strength (kept strictly independent from combo channel).
  const synergyEngineQuality = clamp01(
    0.55 * f.deduplicatedSynergyDensity + 0.45 * f.synergyCoreStrength,
  );
  const primaryWinCeiling = Math.max(
    f.effectiveComboPressure,
    f.decisiveNonComboCloserScore * 0.88,
    synergyEngineQuality * 0.48,
  );
  // De-concave steep 1 - exp(-x/k) saturation curves so precons & casual decks do not compress toward cEDH baselines.
  const usesRoleMana = f.manaRolePolicyVersion === ROLE_MANA_CONSUMPTION_POLICY.version;
  if (
    usesRoleMana &&
    (f.sustainedRampDensity === undefined ||
      f.explosiveBurstDensity === undefined ||
      ![f.sustainedRampDensity, f.explosiveBurstDensity].every(
        (value) => Number.isFinite(value) && value >= 0 && value <= 1,
      ))
  ) {
    throw new Error("Missing or invalid role-aware mana channels");
  }
  const speedRampDensity = usesRoleMana
    ? ROLE_MANA_CONSUMPTION_POLICY.speedSustainedWeight * f.sustainedRampDensity! +
      ROLE_MANA_CONSUMPTION_POLICY.speedBurstWeight * f.explosiveBurstDensity!
    : f.earlyRampDensity;
  const rampScaled = clamp01(Math.pow(clamp01(speedRampDensity), 1.55));
  // A ritual can accelerate a window, but is not recurring resource production.
  const sustainedRampScaled = usesRoleMana
    ? clamp01(Math.pow(f.sustainedRampDensity!, 1.55))
    : rampScaled;
  const resource = Boolean(f.resourceRolePolicyVersion);
  if (
    resource &&
    (f.combinedResourceAvailabilityScore === undefined ||
      f.combinedResourcePressureScore === undefined ||
      ![f.combinedResourceAvailabilityScore, f.combinedResourcePressureScore].every(
        (value) => Number.isFinite(value) && value >= 0 && value <= 1,
      ))
  )
    throw new Error("Missing or invalid numeric resource opportunity channels");
  const drawScaled = clamp01(
    Math.pow(
      clamp01(resource ? f.combinedResourceAvailabilityScore! : f.drawEfficiencyScore),
      1.55,
    ),
  );
  const pressureResourceScore = resource
    ? Math.pow(f.combinedResourcePressureScore!, 1.55)
    : drawScaled;
  const filtering = f.filteringRolePolicyVersion === ROLE_FILTERING_CONSUMPTION_POLICY.version;
  if (
    filtering &&
    (f.velocityFilteringScore === undefined ||
      !Number.isFinite(f.velocityFilteringScore) ||
      f.velocityFilteringScore < 0 ||
      f.velocityFilteringScore > 1)
  )
    throw new Error("Missing or invalid numeric filtering channel");
  const consistencyResourceScore = consumeOwnedResourceConsistency(
    featureVector,
    filtering
      ? Math.max(
          drawScaled,
          Math.pow(f.velocityFilteringScore!, ROLE_FILTERING_CONSUMPTION_POLICY.responseExponent),
        )
      : drawScaled,
    ROLE_FILTERING_CONSUMPTION_POLICY.responseExponent,
  );
  const earlySpellScore = clamp01(f.earlySpellDensity / 0.78);

  // 1. Speed (0..10): curve velocity, realizable-ceiling early spells (<=2 MV or free), de-saturated fast ramp,
  // and win-ceiling-gated closing turn speed (so durdly T6 board assembly with zero closers is not a T6 kill clock).
  const mvScore = clamp01((4.2 - f.averageNonlandManaValue) / 2.4);
  const bestTurn = Math.min(planClock ?? 9, effectiveComboClock ?? 10);
  const turnScore = clamp01((9.5 - bestTurn) / 5.2) * (0.3 + 0.7 * primaryWinCeiling);
  const tempoScore = clamp01(1 - f.tappedLandShare * 1.6);
  const speed = clamp10(
    10 *
      (0.25 * mvScore +
        0.23 * earlySpellScore +
        0.22 * rampScaled +
        0.22 * turnScore +
        0.08 * tempoScore),
  );

  // 2. Consistency (0..10): de-saturated mana base readiness, de-saturated draw, TRUE flexible tutors, and plan reliability.
  const flexibleTutorScore = clamp01(
    1 - Math.exp(-(f.effectiveTutorUnits ?? f.flexibleTutorCount) / 4.0),
  );
  const manaBaseScore = clamp01(
    Math.pow(clamp01(0.55 * f.curveManaReadiness + 0.45 * f.manaColorStability), 1.6),
  );
  const consistency = clamp10(
    10 *
      (0.34 * manaBaseScore +
        0.24 * consistencyResourceScore +
        0.26 * flexibleTutorScore +
        0.16 * planAvailability),
  );

  // 3. Interaction (0..10): effective-MV & instant-weighted interaction, with instant-speed ratio and 3-axis breadth
  // modulated by actual interaction efficiency so a 2-card interaction suite cannot earn ~3.5+ free points.
  const instantSpeedScore = clamp01(f.interactionInstantRatio / 0.78);
  const interactionGate = 0.2 + 0.8 * f.interactionEfficiency;
  const interaction = clamp10(
    10 *
      (0.55 * f.interactionEfficiency +
        0.28 * instantSpeedScore * interactionGate +
        0.17 * f.interactionSubRoleBreadth * interactionGate),
  );

  // 4. Resilience (0..10): active defensive & recovery capability (effective-MV protection/counterspells +
  // MV-weighted non-double-counted recursion/tutor recovery), modulated by protection-mitigated commander fragility
  // and self-harm anti-synergy. Keeps only a modest structural independence floor (max 1.2/10).
  const discountedUtilityLandContrib = Math.min(3, Math.round(f.utilityLandTutorCount * 0.3));
  const nonlandTutorEstimate = Math.max(0, f.flexibleTutorCount - discountedUtilityLandContrib);
  const recursionEstimate = Math.max(
    0,
    f.tutorRecursionEntities - nonlandTutorEstimate - f.utilityLandTutorCount,
  );
  const rawRecoveryUnits =
    recursionEstimate * 1.0 +
    nonlandTutorEstimate * 0.65 +
    Math.min(2, f.utilityLandTutorCount * 0.12);
  const effectiveRecoveryUnits =
    f.graveyardRecoveryUnits !== undefined
      ? f.graveyardRecoveryUnits +
        (f.effectiveTutorUnits ?? 0) * ROLE_AGGREGATION_POLICY.tutorRecoveryWeight
      : rawRecoveryUnits * (f.recoveryEfficiencyFactor ?? 1.0);
  const recoveryScore = clamp01(1 - Math.exp(-effectiveRecoveryUnits / 6.5));
  const commanderFragility = clamp01(1 - f.commanderResilience);
  const activeResilience = clamp01(0.58 * f.protectionCounterDensity + 0.42 * recoveryScore);
  const mitigatedFragility = commanderFragility * (1 - 0.55 * f.protectionCounterDensity);
  const vulnerabilityMultiplier = clamp01(
    1 - 0.42 * mitigatedFragility - 0.24 * f.antiSynergyExposure,
  );
  const structuralIndependenceFloor = 0.12 * f.commanderResilience;
  const resilience = clamp10(
    10 * (structuralIndependenceFloor + 0.88 * activeResilience) * vulnerabilityMultiplier,
  );

  // 5. Win Condition Quality (0..10): primary win ceiling across combos, decisive non-combo closers, and synergy engines —
  // with smooth quality-modulated multi-combo backup breadth and win-ceiling-gated closing speed & T7 reliability.
  const multiComboBreadth =
    f.activeFeasibleComboCount >= 2
      ? clamp01((1 - Math.exp(-(f.activeFeasibleComboCount - 1) / 2.2)) * f.effectiveComboPressure)
      : 0;
  const backupWinBreadth = Math.max(
    Math.min(f.effectiveComboPressure, f.decisiveNonComboCloserScore),
    Math.min(f.effectiveComboPressure, synergyEngineQuality * 0.65),
    multiComboBreadth,
  );
  const winClockTurn = Math.min(planClock ?? 9, effectiveComboClock ?? 9);
  const closerSpeedFactor = clamp01((9 - winClockTurn) / 4.5);
  const winReliabilityGate = Math.min(1, primaryWinCeiling * 1.25);
  const winConditionQuality = clamp10(
    10 *
      (0.56 * primaryWinCeiling +
        0.18 * backupWinBreadth +
        (0.16 * closerSpeedFactor + 0.1 * planAvailability) * winReliabilityGate),
  );

  // 6. Resource Pressure (0..10): de-saturated card-advantage engines, de-saturated fast ramp,
  // and resource conversion (dense high-core synergy OR low-curve spell velocity + flexible tutor chaining).
  const engineConversion = Math.max(
    clamp01(Math.pow(synergyEngineQuality, 1.25)),
    0.55 * flexibleTutorScore + 0.45 * earlySpellScore,
  );
  const resourcePressure = clamp10(
    10 * (0.42 * pressureResourceScore + 0.34 * sustainedRampScaled + 0.24 * engineConversion),
  );

  const dimensions = {
    speed: round2(speed),
    consistency: round2(consistency),
    interaction: round2(interaction),
    resilience: round2(resilience),
    winConditionQuality: round2(winConditionQuality),
    resourcePressure: round2(resourcePressure),
  };

  const w = policy.dimensionWeights;
  const wSum =
    w.speed +
    w.consistency +
    w.interaction +
    w.resilience +
    w.winConditionQuality +
    w.resourcePressure;
  if (!(wSum > 0) || !Number.isFinite(wSum)) {
    throw new Error(`R-41@${R41_POWER_V2_VERSION} invalid dimensionWeights sum: ${wSum}.`);
  }
  const arithmeticComposite =
    (dimensions.speed * w.speed +
      dimensions.consistency * w.consistency +
      dimensions.interaction * w.interaction +
      dimensions.resilience * w.resilience +
      dimensions.winConditionQuality * w.winConditionQuality +
      dimensions.resourcePressure * w.resourcePressure) /
    wSum;
  // Smooth nonlinear structural aggregation (PowerScaleSpec §3.2):
  // Combines weighted arithmetic mean (55%) + weighted generalized power mean p=1.5 (23%) +
  // Speed x WinCondition lethality coupling (22%), stretching both ends naturally without hard caps.
  const powerMeanP = 1.5;
  const weightedPowerSum =
    (Math.pow(dimensions.speed / 10, powerMeanP) * w.speed +
      Math.pow(dimensions.consistency / 10, powerMeanP) * w.consistency +
      Math.pow(dimensions.interaction / 10, powerMeanP) * w.interaction +
      Math.pow(dimensions.resilience / 10, powerMeanP) * w.resilience +
      Math.pow(dimensions.winConditionQuality / 10, powerMeanP) * w.winConditionQuality +
      Math.pow(dimensions.resourcePressure / 10, powerMeanP) * w.resourcePressure) /
    wSum;
  const powerMeanComposite = Math.pow(Math.max(0, weightedPowerSum), 1 / powerMeanP) * 10;
  const lethalityCoupling =
    Math.sqrt((dimensions.speed / 10) * (dimensions.winConditionQuality / 10)) * 10;
  const structuralComposite = clamp10(
    0.55 * arithmeticComposite + 0.23 * powerMeanComposite + 0.22 * lethalityCoupling,
  );

  const hasCardScores =
    featureVector.internalCardScoreBaseline.available &&
    featureVector.internalCardScoreBaseline.normalized01 !== null;

  const cardWeightApplied = hasCardScores ? policy.cardScoreBaselineWeight : 0;
  // Map realizable 100-card Commander deck card-score mean (normalized01 over [2.4, 7.1]) onto full 0..10 scale.
  const cardScore10 = hasCardScores
    ? clamp10(10 * featureVector.internalCardScoreBaseline.normalized01!)
    : null;
  const mode: PowerEstimateV2["mode"] = hasCardScores
    ? "structural-with-card-baseline"
    : "structural-only-degraded";

  const pointEstimate = round2(
    hasCardScores && cardScore10 !== null
      ? (1 - cardWeightApplied) * structuralComposite + cardWeightApplied * cardScore10
      : structuralComposite,
  );

  return {
    dimensions,
    structuralComposite,
    cardWeightApplied,
    cardScore10,
    hasCardScores,
    mode,
    pointEstimate,
  };
}

export function estimatePowerV2(
  featureVector: DeckFeatureVectorV2,
  ledger: FinalLedgerV2,
  policy: HeuristicPowerPolicyV2,
  structuralContext?: StructuralIntervalContext,
): PowerEstimateV2 {
  const f = featureVector.features;
  const {
    dimensions,
    structuralComposite,
    cardWeightApplied,
    cardScore10,
    hasCardScores,
    mode,
    pointEstimate,
  } = computePointEstimateV2(featureVector, policy);

  const unresolvedRatio =
    ledger.entries.length > 0 ? ledger.unresolvedItemIds.length / ledger.entries.length : 0;
  const missingCardPenalty = hasCardScores ? 0 : policy.missingCardScoresHalfWidthPenalty;
  const unresolvedPenalty = unresolvedRatio * policy.unresolvedClaimHalfWidthPenalty;
  const blindSpotPenalty =
    Math.min(1, f.unprojectedCapabilityRatio * 3.0) * policy.lowConfidenceHalfWidthPenalty;
  const baselineDivergencePenalty =
    hasCardScores && cardScore10 !== null
      ? Math.min(0.2, Math.max(0, Math.abs(structuralComposite - cardScore10) - 1.5) * 0.08)
      : 0;

  if (structuralContext) {
    if (!policy.structuralInterval) {
      throw new Error(
        `R-41@${R41_POWER_V2_VERSION} requires policy.structuralInterval when structuralContext is supplied.`,
      );
    }
    const envelope = computeStructuralIntervalV2({
      pointEstimate,
      dimensions,
      structuralComposite: round2(structuralComposite),
      cardScoreBaseline10: cardScore10 !== null ? round2(cardScore10) : null,
      featureVector,
      ledger,
      context: structuralContext,
      policy: policy.structuralInterval,
    });
    return powerEstimateV2Schema.parse({
      schemaVersion: "PowerEstimateV2@1",
      nodeVersion: featureVector.numericRoleEvaluation
        ? "2.12.0"
        : ["2.41.0", "2.42.0"].includes(featureVector.nodeVersion)
          ? "2.11.0"
          : featureVector.nodeVersion === "2.40.0"
            ? "2.10.0"
            : featureVector.readinessConsumption
              ? "2.9.0"
              : featureVector.features.resourceRolePolicyVersion ===
                  "RoleResourceAccessReferencePolicy@2"
                ? "2.8.0"
                : featureVector.features.resourceRolePolicyVersion
                  ? "2.7.0"
                  : filteringPolicySelected(featureVector)
                    ? "2.6.0"
                    : featureVector.roleSummary
                      ? "2.5.0"
                      : R41_POWER_V2_VERSION,
      policyVersion: policy.version,
      calibrationStatus: "uncalibrated",
      mode,
      pointEstimate,
      interval: {
        low: envelope.low,
        high: envelope.high,
        halfWidth: envelope.halfWidth,
        upsideMargin: envelope.upsideMargin,
        downsideMargin: envelope.downsideMargin,
        intervalKind: "structural-asymmetric",
      },
      rangeDrivers: envelope.rangeDrivers,
      dimensions,
      internalBreakdown: {
        visibility: "internal",
        structuralComposite: round2(structuralComposite),
        cardScoreBaselineWeightApplied: cardWeightApplied,
        cardScoreBaseline10: cardScore10 !== null ? round2(cardScore10) : null,
        halfWidthComponents: {
          base: 0,
          missingCardScores: 0,
          unresolvedClaims: 0,
          blindSpots: 0,
          baselineDivergence: 0,
        },
        structuralInterval: envelope.internalBreakdown,
      },
    });
  }

  const halfWidth = Math.min(
    policy.maxHalfWidth,
    Math.round(
      (policy.baseHalfWidth +
        missingCardPenalty +
        unresolvedPenalty +
        blindSpotPenalty +
        baselineDivergencePenalty) *
        100,
    ) / 100,
  );

  const low = round2(Math.max(0, pointEstimate - halfWidth));
  const high = round2(Math.min(10, pointEstimate + halfWidth));

  return powerEstimateV2Schema.parse({
    schemaVersion: "PowerEstimateV2@1",
    nodeVersion: featureVector.numericRoleEvaluation
      ? "2.12.0"
      : ["2.41.0", "2.42.0"].includes(featureVector.nodeVersion)
        ? "2.11.0"
        : featureVector.nodeVersion === "2.40.0"
          ? "2.10.0"
          : featureVector.readinessConsumption
            ? "2.9.0"
            : featureVector.features.resourceRolePolicyVersion ===
                "RoleResourceAccessReferencePolicy@2"
              ? "2.8.0"
              : featureVector.features.resourceRolePolicyVersion
                ? "2.7.0"
                : filteringPolicySelected(featureVector)
                  ? "2.6.0"
                  : featureVector.roleSummary
                    ? "2.5.0"
                    : R41_POWER_V2_VERSION,
    policyVersion: policy.version,
    calibrationStatus: "uncalibrated",
    mode,
    pointEstimate,
    interval: {
      low,
      high,
      halfWidth,
      upsideMargin: round2(Math.max(0, high - pointEstimate)),
      downsideMargin: round2(Math.max(0, pointEstimate - low)),
      intervalKind: "evidence-symmetric",
    },
    dimensions,
    internalBreakdown: {
      visibility: "internal",
      structuralComposite: round2(structuralComposite),
      cardScoreBaselineWeightApplied: cardWeightApplied,
      cardScoreBaseline10: cardScore10 !== null ? round2(cardScore10) : null,
      halfWidthComponents: {
        base: policy.baseHalfWidth,
        missingCardScores: Math.round(missingCardPenalty * 100) / 100,
        unresolvedClaims: Math.round(unresolvedPenalty * 100) / 100,
        blindSpots: Math.round(blindSpotPenalty * 100) / 100,
        baselineDivergence: Math.round(baselineDivergencePenalty * 100) / 100,
      },
    },
  });
}

function filteringPolicySelected(vector: DeckFeatureVectorV2) {
  return vector.features.filteringRolePolicyVersion === ROLE_FILTERING_CONSUMPTION_POLICY.version;
}
