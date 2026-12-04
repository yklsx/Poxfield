import type { NodeManifest } from "@/lib/workflow/contracts";
import {
  evidenceConfidenceAssessmentV2Schema,
  type DeckFeatureVectorV2,
  type EvidenceConfidenceAssessmentV2,
  type EvidenceConfidencePolicyV2,
  type FinalLedgerV2,
  type HeuristicPowerPolicyV2,
  type JointFeasibilityReport,
  type PowerEstimateV2,
} from "./contracts";
import { computePointEstimateV2 } from "./power-estimate-v2";

export const R43_CONFIDENCE_V2_VERSION = "2.3.0";

export const R43_CONFIDENCE_V2_MANIFEST: NodeManifest = {
  nodeId: "R-43",
  version: R43_CONFIDENCE_V2_VERSION,
  kind: "deterministic",
  responsibility:
    "Compute uncalibrated evidence completeness and feature-perturbation stability score (never implying statistical calibration).",
  inputSchema: "DeckFeatureVector@2 + FinalLedgerV2@1 + JointFeasibilityReport@1 + PowerEstimateV2@1 + EvidenceConfidencePolicy@2 + HeuristicPowerPolicy@2",
  outputSchema: "EvidenceConfidenceAssessmentV2@1",
  dependencies: ["M3-INPUT", "A-32", "D-14", "R-40", "R-41", "R-42"],
  cachePolicy: "feature-vector-hash + ledger-hash + power-estimate-hash + confidence-policy-version + node-version",
  timeoutMs: 10_000,
  failurePolicy: "abort-workflow",
  owner: "review-and-evaluation",
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function round4(value: number): number {
  return Math.round(clamp01(value) * 10_000) / 10_000;
}

type NumericUnitFeatureKey =
  | "earlySpellDensity"
  | "earlyRampDensity"
  | "landDropTurn4Probability"
  | "curveManaReadiness"
  | "manaColorStability"
  | "drawEfficiencyScore"
  | "interactionEfficiency"
  | "interactionSubRoleBreadth"
  | "protectionCounterDensity"
  | "bestPlanTurn7JointProbability"
  | "effectiveComboPressure"
  | "decisiveNonComboCloserScore"
  | "deduplicatedSynergyDensity"
  | "synergyCoreStrength"
  | "commanderResilience";

const CORRELATED_PERTURBATION_GROUPS: ReadonlyArray<{
  groupKey: string;
  keys: readonly NumericUnitFeatureKey[];
}> = [
  {
    groupKey: "group:mana-and-velocity",
    keys: ["earlySpellDensity", "earlyRampDensity", "landDropTurn4Probability", "curveManaReadiness", "manaColorStability", "drawEfficiencyScore"],
  },
  {
    groupKey: "group:interaction-and-resilience",
    keys: ["interactionEfficiency", "interactionSubRoleBreadth", "protectionCounterDensity", "commanderResilience"],
  },
  {
    groupKey: "group:wincon-and-synergy",
    keys: ["bestPlanTurn7JointProbability", "effectiveComboPressure", "decisiveNonComboCloserScore", "deduplicatedSynergyDensity", "synergyCoreStrength"],
  },
];

function perturbFeatureGroup(
  base: DeckFeatureVectorV2,
  keys: readonly NumericUnitFeatureKey[],
  delta: number,
): DeckFeatureVectorV2 {
  const nextFeatures = { ...base.features };
  for (const key of keys) {
    nextFeatures[key] = clamp01(base.features[key] + delta);
  }
  return {
    ...base,
    features: nextFeatures,
  };
}

export function assessEvidenceConfidenceV2(params: {
  featureVector: DeckFeatureVectorV2;
  ledger: FinalLedgerV2;
  feasibility: JointFeasibilityReport;
  powerEstimate: PowerEstimateV2;
  confidencePolicy: EvidenceConfidencePolicyV2;
  powerPolicy: HeuristicPowerPolicyV2;
}): EvidenceConfidenceAssessmentV2 {
  const { featureVector, ledger, feasibility, powerEstimate, confidencePolicy, powerPolicy } = params;

  if (!(confidencePolicy.maxExpectedDrift > 0) || !Number.isFinite(confidencePolicy.maxExpectedDrift)) {
    throw new Error(`R-43@2.1.0 invalid maxExpectedDrift: ${confidencePolicy.maxExpectedDrift}.`);
  }
  const w = confidencePolicy.weights;
  const wSum = w.auditResolution + w.projectionCoverage + w.feasibilitySupport + w.cardScoreAvailability + w.perturbationStability;
  if (!(wSum > 0) || !Number.isFinite(wSum)) {
    throw new Error(`R-43@2.1.0 invalid confidencePolicy.weights sum: ${wSum}.`);
  }

  // Criticality-weighted audit resolution: unresolved combos/plan paths weigh more heavily than secondary clusters.
  let totalAuditWeight = 0;
  let unresolvedAuditWeight = 0;
  for (const entry of ledger.entries) {
    const entryW = entry.kind === "combo-candidate" || entry.kind === "plan-path" || entry.kind === "plan-phase" ? 2.0 : 0.75;
    totalAuditWeight += entryW;
    if (entry.finalVerdict === "unresolved") {
      unresolvedAuditWeight += entryW;
    }
  }
  const weightedUnresolvedRatio = totalAuditWeight > 0 ? unresolvedAuditWeight / totalAuditWeight : 0;
  const auditResolution = clamp01(1 - weightedUnresolvedRatio * 1.25);

  const projectionCoverage = clamp01(1 - featureVector.features.unprojectedCapabilityRatio);
  // Strictly measures system blind spots (unsupported search pools), NOT confirmed deck weaknesses (infeasible combos/paths).
  const feasibilitySupport = clamp01(1 - feasibility.unsupportedMechanismRatio);
  const cardScoreAvailability = featureVector.internalCardScoreBaseline.available ? 1 : 0.35;

  // Uncertainty-scaled correlated group perturbation: larger blind spots across projection, review, and feasibility
  // produce proportionally wider correlated stress tests.
  const effectiveStep = Math.min(
    0.35,
    Math.max(
      confidencePolicy.perturbationRatio,
      confidencePolicy.perturbationRatio +
        0.22 * featureVector.features.unprojectedCapabilityRatio +
        0.18 * weightedUnresolvedRatio +
        0.16 * feasibility.unsupportedMechanismRatio,
    ),
  );
  const perturbationDeltas: EvidenceConfidenceAssessmentV2["perturbationDeltas"] = [];
  let maxPowerShift = 0;

  for (const group of CORRELATED_PERTURBATION_GROUPS) {
    const upPower = computePointEstimateV2(perturbFeatureGroup(featureVector, group.keys, effectiveStep), powerPolicy).pointEstimate;
    const downPower = computePointEstimateV2(perturbFeatureGroup(featureVector, group.keys, -effectiveStep), powerPolicy).pointEstimate;
    const deltaUp = Math.round((upPower - powerEstimate.pointEstimate) * 1000) / 1000;
    const deltaDown = Math.round((downPower - powerEstimate.pointEstimate) * 1000) / 1000;
    const maxAbsoluteShift = Math.max(Math.abs(deltaUp), Math.abs(deltaDown));
    if (maxAbsoluteShift > maxPowerShift) {
      maxPowerShift = maxAbsoluteShift;
    }
    perturbationDeltas.push({
      featureKey: group.groupKey,
      deltaUp,
      deltaDown,
      maxAbsoluteShift: Math.round(maxAbsoluteShift * 1000) / 1000,
    });
  }

  const perturbationStability = clamp01(1 - maxPowerShift / confidencePolicy.maxExpectedDrift);

  const score = round4(
    (
      auditResolution * w.auditResolution +
      projectionCoverage * w.projectionCoverage +
      feasibilitySupport * w.feasibilitySupport +
      cardScoreAvailability * w.cardScoreAvailability +
      perturbationStability * w.perturbationStability
    ) / wSum,
  );

  const level: EvidenceConfidenceAssessmentV2["level"] =
    score >= confidencePolicy.thresholds.high
      ? "high"
      : score >= confidencePolicy.thresholds.medium
        ? "medium"
        : "low";

  const limitations: string[] = [
    "Uncalibrated heuristic evidence completeness and perturbation stability indicator (not a statistical confidence probability).",
  ];
  if (!featureVector.internalCardScoreBaseline.available) {
    limitations.push("Internal card-score baseline was absent; power estimate used structural-only degraded mode (reflected in evidence confidence).");
  }
  if (ledger.unresolvedItemIds.length > 0) {
    limitations.push(`${ledger.unresolvedItemIds.length} review item(s) remained unresolved in FinalLedgerV2@1.`);
  }
  if (featureVector.features.acceptedPlanPathCount === 0) {
    limitations.push("No game-plan path was accepted in FinalLedgerV2@1; plan-based feasibility and timing signals fell back to conservative defaults.");
  }
  if (featureVector.features.unprojectedCapabilityRatio > 0.1) {
    limitations.push(
      `${(featureVector.features.unprojectedCapabilityRatio * 100).toFixed(1)}% of intrinsic capability expressions were not projected into structured features.`,
    );
  }
  if (feasibility.unsupportedMechanismRatio > 0.15) {
    limitations.push(
      `Feasibility engine flagged ${(feasibility.unsupportedMechanismRatio * 100).toFixed(1)}% unsupported search-pool / mechanism blind-spot ratio.`,
    );
  }

  // G6: Plain-English player summary (strictly about analysis coverage & stability, never win-rate or statistical calibration).
  const levelLead =
    level === "high"
      ? "High evidence coverage across card rules, mana modeling, and game-plan verification."
      : level === "medium"
        ? "Moderate evidence coverage; core deck structure is modeled, though some conditional lines or edge interactions remain partially open."
        : "Limited evidence coverage; several key rules or deck-plan interactions could not be fully verified automatically.";
  const stabilityTail =
    maxPowerShift <= 0.45
      ? "The overall power estimate stays tightly stable under stress-testing."
      : "The overall power estimate shows moderate sensitivity to key feature assumptions under stress-testing.";
  const playerSummary = `${levelLead} ${stabilityTail} This indicator reflects analysis completeness and stability rather than statistical win-rate calibration.`;

  return evidenceConfidenceAssessmentV2Schema.parse({
    schemaVersion: "EvidenceConfidenceAssessmentV2@1",
    nodeVersion: R43_CONFIDENCE_V2_VERSION,
    policyVersion: confidencePolicy.version,
    calibrationStatus: "uncalibrated",
    score,
    level,
    components: {
      auditResolution: round4(auditResolution),
      projectionCoverage: round4(projectionCoverage),
      feasibilitySupport: round4(feasibilitySupport),
      cardScoreAvailability: round4(cardScoreAvailability),
      perturbationStability: round4(perturbationStability),
    },
    perturbationDeltas,
    maxPowerShift: Math.round(maxPowerShift * 1000) / 1000,
    playerSummary,
    limitations,
  });
}
