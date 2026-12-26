import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  conditionalSupportReadinessSchema,
  conditionalSupportCoverageSchema,
} from "../feasibility/d14-sampled-contracts";
import type { NodeManifest } from "@/lib/workflow/contracts";
import {
  CALCULATION_COVERAGE_POLICY_VERSION,
  calculationCoverageSchema,
  summarizeConditionalWindowCoverage,
} from "../kernel/calculation-coverage";
import {
  evidenceConfidenceAssessmentV2Schema,
  type DeckFeatureVectorV2,
  type EvidenceConfidenceAssessmentV2,
  type EvidenceConfidencePolicyV2,
  type FinalLedgerV2,
  type HeuristicPowerPolicyAny,
  type JointFeasibilityReport,
  type PowerEstimateV2,
} from "../contracts";
import { computePointEstimateV2 } from "./power-estimate-v2";
import { aggregateDimensionsToPowerV3 } from "./structural-power/power-estimate";

export const R43_CONFIDENCE_V2_VERSION = "2.3.0";
export const R43_ROLE_AWARE_VERSION = "2.4.0";
export const R43_ROLE_CONTEXT_VERSION = "2.5.0";
export const ROLE_CONTEXT_COVERAGE_POLICY = Object.freeze({
  version: "RoleContextCoveragePolicy@1",
  unresolvedUses: "explicit-limitations",
  unquantifiedIsKnownZero: false,
});

export const R43_CONFIDENCE_V2_MANIFEST: NodeManifest = {
  nodeId: "R-43",
  version: R43_CONFIDENCE_V2_VERSION,
  kind: "deterministic",
  responsibility:
    "Compute uncalibrated evidence completeness and feature-perturbation stability score (never implying statistical calibration).",
  inputSchema:
    "DeckFeatureVector@2 + FinalLedgerV2@1 + JointFeasibilityReport@1 + PowerEstimateV2@1 + EvidenceConfidencePolicy@2 + HeuristicPowerPolicy@2",
  outputSchema: "EvidenceConfidenceAssessmentV2@1",
  dependencies: ["M3-INPUT", "A-32", "D-14", "R-40", "R-41", "R-42"],
  cachePolicy:
    "feature-vector-hash + ledger-hash + power-estimate-hash + confidence-policy-version + node-version",
  timeoutMs: 10_000,
  failurePolicy: "abort-workflow",
  owner: "review-and-evaluation",
};
export const R43_ROLE_AWARE_MANIFEST: NodeManifest = {
  ...R43_CONFIDENCE_V2_MANIFEST,
  version: R43_ROLE_AWARE_VERSION,
  responsibility:
    "Separate intrinsic expression projection, quantified role uses and conditional-window coverage; fail on missing required coverage and report supported negative conclusions distinctly from unsupported rules.",
};
export const R43_ROLE_CONTEXT_MANIFEST: NodeManifest = {
  ...R43_ROLE_AWARE_MANIFEST,
  version: R43_ROLE_CONTEXT_VERSION,
  responsibility:
    "Preserve role and conditional-window coverage, and report unresolved reviewed role-context evidence without interpreting missing support as known zero.",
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
  | "commanderResilience"
  | "combinedResourceAvailabilityScore"
  | "combinedResourcePressureScore"
  | "ownedResourceAvailabilityScore";

const CORRELATED_PERTURBATION_GROUPS: ReadonlyArray<{
  groupKey: string;
  keys: readonly NumericUnitFeatureKey[];
}> = [
  {
    groupKey: "group:mana-and-velocity",
    keys: [
      "earlySpellDensity",
      "earlyRampDensity",
      "landDropTurn4Probability",
      "curveManaReadiness",
      "manaColorStability",
      "drawEfficiencyScore",
    ],
  },
  {
    groupKey: "group:interaction-and-resilience",
    keys: [
      "interactionEfficiency",
      "interactionSubRoleBreadth",
      "protectionCounterDensity",
      "commanderResilience",
    ],
  },
  {
    groupKey: "group:wincon-and-synergy",
    keys: [
      "bestPlanTurn7JointProbability",
      "effectiveComboPressure",
      "decisiveNonComboCloserScore",
      "deduplicatedSynergyDensity",
      "synergyCoreStrength",
    ],
  },
];

function perturbFeatureGroup(
  base: DeckFeatureVectorV2,
  keys: readonly NumericUnitFeatureKey[],
  delta: number,
): DeckFeatureVectorV2 {
  const nextFeatures = { ...base.features };
  for (const key of keys) {
    const value = base.features[key];
    if (value === undefined) throw new Error("Missing consumed channel for sensitivity check");
    nextFeatures[key] = clamp01(value + delta);
  }
  if (base.features.manaRolePolicyVersion && keys.includes("earlyRampDensity")) {
    if (
      base.features.sustainedRampDensity === undefined ||
      base.features.explosiveBurstDensity === undefined
    ) {
      throw new Error("Missing role-aware mana channels for sensitivity check");
    }
    nextFeatures.sustainedRampDensity = clamp01(base.features.sustainedRampDensity + delta);
    nextFeatures.explosiveBurstDensity = clamp01(base.features.explosiveBurstDensity + delta);
  }
  if (base.readinessConsumption && keys.includes("bestPlanTurn7JointProbability")) {
    if (base.features.planAvailabilityReferenceScore === undefined)
      throw new Error("Missing numeric plan reference");
    nextFeatures.planAvailabilityReferenceScore = clamp01(
      base.features.planAvailabilityReferenceScore + delta,
    );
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
  powerPolicy: HeuristicPowerPolicyAny;
}): EvidenceConfidenceAssessmentV2 {
  const { featureVector, ledger, feasibility, powerEstimate, confidencePolicy, powerPolicy } =
    params;

  if (
    !(confidencePolicy.maxExpectedDrift > 0) ||
    !Number.isFinite(confidencePolicy.maxExpectedDrift)
  ) {
    throw new Error(`R-43@2.1.0 invalid maxExpectedDrift: ${confidencePolicy.maxExpectedDrift}.`);
  }
  const w = confidencePolicy.weights;
  const wSum =
    w.auditResolution +
    w.projectionCoverage +
    w.feasibilitySupport +
    w.cardScoreAvailability +
    w.perturbationStability;
  if (!(wSum > 0) || !Number.isFinite(wSum)) {
    throw new Error(`R-43@2.1.0 invalid confidencePolicy.weights sum: ${wSum}.`);
  }

  // Criticality-weighted audit resolution: unresolved combos/plan paths weigh more heavily than secondary clusters.
  let totalAuditWeight = 0;
  let unresolvedAuditWeight = 0;
  for (const entry of ledger.entries) {
    const entryW =
      entry.kind === "combo-candidate" || entry.kind === "plan-path" || entry.kind === "plan-phase"
        ? 2.0
        : 0.75;
    totalAuditWeight += entryW;
    if (entry.finalVerdict === "unresolved") {
      unresolvedAuditWeight += entryW;
    }
  }
  const weightedUnresolvedRatio =
    totalAuditWeight > 0 ? unresolvedAuditWeight / totalAuditWeight : 0;
  const auditResolution = clamp01(1 - weightedUnresolvedRatio * 1.25);

  const intrinsicProjectionCoverage = clamp01(
    1 - featureVector.features.unprojectedCapabilityRatio,
  );
  let calculationCoverage: EvidenceConfidenceAssessmentV2["calculationCoverage"];
  if (confidencePolicy.calculationCoverage) {
    if (!featureVector.roleSummary?.roleCoverage)
      throw new Error("R-43 missing required role evaluation coverage");
    if (!feasibility.supportWindowAnalysis)
      throw new Error("R-43 missing required conditional window coverage");
    calculationCoverage = calculationCoverageSchema.parse({
      policyVersion: CALCULATION_COVERAGE_POLICY_VERSION,
      intrinsicProjectionCoverage,
      roleEvaluation: featureVector.roleSummary.roleCoverage,
      conditionalWindows: summarizeConditionalWindowCoverage(feasibility.supportWindowAnalysis),
    });
  }
  const projectionCoverage = calculationCoverage
    ? Math.min(
        intrinsicProjectionCoverage,
        calculationCoverage.roleEvaluation.quantificationCoverage,
      )
    : intrinsicProjectionCoverage;
  // Strictly measures system blind spots (unsupported search pools), NOT confirmed deck weaknesses (infeasible combos/paths).
  const feasibilitySupport = clamp01(1 - feasibility.unsupportedMechanismRatio);
  const isPureStructuralV3 =
    powerPolicy.schemaVersion === "HeuristicPowerPolicy@3" ||
    powerEstimate.mode === "pure-structural";
  const cardScoreAvailability = isPureStructuralV3
    ? 1
    : featureVector.internalCardScoreBaseline.available
      ? 1
      : 0.35;

  // Uncertainty-scaled correlated group perturbation: larger blind spots across projection, review, and feasibility
  // produce proportionally wider correlated stress tests.
  const effectiveStep = Math.min(
    0.35,
    Math.max(
      confidencePolicy.perturbationRatio,
      confidencePolicy.perturbationRatio +
        0.22 *
          (calculationCoverage
            ? 1 - projectionCoverage
            : featureVector.features.unprojectedCapabilityRatio) +
        0.18 * weightedUnresolvedRatio +
        0.16 * feasibility.unsupportedMechanismRatio,
    ),
  );
  const perturbationDeltas: EvidenceConfidenceAssessmentV2["perturbationDeltas"] = [];
  let maxPowerShift = 0;

  if (powerPolicy.schemaVersion === "HeuristicPowerPolicy@3") {
    // Perturb correlated V3 six-dimension groups through V3's own nonlinear aggregator so stability
    // reflects V3 sensitivity rather than comparing V3 against legacy V2.
    const v3DimGroups: ReadonlyArray<{
      groupKey: string;
      dims: ReadonlyArray<keyof PowerEstimateV2["dimensions"]>;
    }> = [
      { groupKey: "group:mana-and-velocity", dims: ["speed", "consistency"] },
      { groupKey: "group:interaction-and-resilience", dims: ["interaction", "resilience"] },
      { groupKey: "group:wincon-and-synergy", dims: ["winConditionQuality", "resourcePressure"] },
    ];
    const dimDelta = effectiveStep * 10;
    for (const group of v3DimGroups) {
      const upDims = { ...powerEstimate.dimensions };
      const downDims = { ...powerEstimate.dimensions };
      for (const dk of group.dims) {
        upDims[dk] = Math.min(10, upDims[dk] + dimDelta);
        downDims[dk] = Math.max(0, downDims[dk] - dimDelta);
      }
      const upPower = aggregateDimensionsToPowerV3(upDims, powerPolicy).pointEstimate;
      const downPower = aggregateDimensionsToPowerV3(downDims, powerPolicy).pointEstimate;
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
  } else {
    const perturbationGroups = ["2.40.0", "2.41.0", "2.42.0"].includes(featureVector.nodeVersion)
      ? [
          ...CORRELATED_PERTURBATION_GROUPS,
          {
            groupKey: "group:offhand-resource-and-owned-filtering",
            keys: [
              "combinedResourceAvailabilityScore",
              "combinedResourcePressureScore",
              "ownedResourceAvailabilityScore",
            ] as const,
          },
        ]
      : featureVector.resourceAccessReference
        ? [
            ...CORRELATED_PERTURBATION_GROUPS,
            {
              groupKey: "group:offhand-resource",
              keys: ["combinedResourceAvailabilityScore", "combinedResourcePressureScore"] as const,
            },
          ]
        : CORRELATED_PERTURBATION_GROUPS;
    for (const group of perturbationGroups) {
      const upPower = computePointEstimateV2(
        perturbFeatureGroup(featureVector, group.keys, effectiveStep),
        powerPolicy,
      ).pointEstimate;
      const downPower = computePointEstimateV2(
        perturbFeatureGroup(featureVector, group.keys, -effectiveStep),
        powerPolicy,
      ).pointEstimate;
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
  }

  const perturbationStability = clamp01(1 - maxPowerShift / confidencePolicy.maxExpectedDrift);

  const score = round4(
    (auditResolution * w.auditResolution +
      projectionCoverage * w.projectionCoverage +
      feasibilitySupport * w.feasibilitySupport +
      cardScoreAvailability * w.cardScoreAvailability +
      perturbationStability * w.perturbationStability) /
      wSum,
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
  const provisionalRoleCount = featureVector.numericRoleEvaluation?.coverage.provisional ?? 0;
  if (provisionalRoleCount > 0)
    limitations.push(
      "Some card-role contributions use provisional references from printed text; this does not confirm game-state conditions or actual trigger frequency.",
    );
  if (!isPureStructuralV3 && !featureVector.internalCardScoreBaseline.available) {
    limitations.push(
      "Internal card-score baseline was absent; power estimate used structural-only degraded mode (reflected in evidence confidence).",
    );
  }
  if (ledger.unresolvedItemIds.length > 0) {
    limitations.push(
      `${ledger.unresolvedItemIds.length} review item(s) remained unresolved in FinalLedgerV2@1.`,
    );
  }
  if (featureVector.features.acceptedPlanPathCount === 0) {
    limitations.push(
      "No game-plan path was accepted in FinalLedgerV2@1; plan-based feasibility and timing signals fell back to conservative defaults.",
    );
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
  const hasOpenRoleUses = Boolean(calculationCoverage?.roleEvaluation.unquantifiedUseCount);
  const hasOpenWindows = Boolean(calculationCoverage?.conditionalWindows.unsupportedProbeCount);
  if (hasOpenRoleUses)
    limitations.push(
      "Some conditional card functions still need game-state inputs or additional rule support before their contribution can be quantified.",
    );
  if (hasOpenWindows)
    limitations.push(
      "Some conditional protection and recovery cases remain outside the evaluated game-state support.",
    );
  const hasOpenContexts = Boolean(featureVector.roleContextEvaluation?.unquantifiedContexts.length);
  if (hasOpenContexts)
    limitations.push(
      "Some card interactions need more precise rule evidence or game-state conditions before their benefits can be confirmed.",
    );
  if (featureVector.roleModeAllocation?.unquantifiedUses.length)
    limitations.push(
      "Some alternative card modes could not be allocated to a proven legal combination; those uses remain unquantified.",
    );
  if (featureVector.roleModeAllocation?.groups.some((group) => group.conditionalExpansion))
    limitations.push(
      "Additional modal choices that require a game-state condition were not assumed available.",
    );

  if (featureVector.sampledReadiness) {
    const sample = featureVector.sampledReadiness;
    limitations.push(
      sample.eventFamilies.length
        ? "Starting requirements were estimated under a declared action policy. Unsupported actions and full route execution remain outside that estimate."
        : "No accepted starting requirement could be estimated in the supported action model; this does not establish a zero chance of executing a plan.",
    );
  }
  if (featureVector.resourceAccessReference?.rows.length)
    limitations.push(
      "Access outside the hand was evaluated under a declared resource window and conditional ability use; targets, triggers, colours and opponents may change the realized benefit.",
    );
  if (featureVector.resourceAccessReference?.rows.some((row) => row.status === "unquantified"))
    limitations.push(
      "Some permissions outside the hand still require additional rule or game-state support; they were not treated as absent capabilities.",
    );
  if (
    featureVector.resourceAccessReference?.schemaVersion ===
      "ResourceAccessReferenceEvaluation@2" &&
    featureVector.resourceAccessReference.rows.some(
      (row) => row.reference?.schemaVersion === "OrderedLibraryBudgetReference@1",
    )
  )
    limitations.push(
      "Top-card access follows a declared ordered cost policy. Its sampling intervals do not measure trigger frequency, full spell outcomes, or real-game performance.",
    );
  // G6: Plain-English player summary (strictly about analysis coverage & stability, never win-rate or statistical calibration).
  const hasOpenSampledActions = Boolean(
    featureVector.sampledReadiness &&
    (featureVector.sampledReadiness.routes.some(
      (route) => route.rulesVerdict === "accepted" && route.status !== "estimated",
    ) ||
      featureVector.sampledReadiness.actionCatalog.some(
        (use) => use.status === "unsupported" && !use.reason?.startsWith("optional-"),
      )),
  );
  const levelLead =
    hasOpenRoleUses || hasOpenWindows || hasOpenContexts || hasOpenSampledActions
      ? "Card rules and recorded plans were checked; some conditional card functions remain only partly quantified."
      : level === "high"
        ? "High evidence coverage across card rules, mana modeling, and game-plan verification."
        : level === "medium"
          ? "Moderate evidence coverage; core deck structure is modeled, though some conditional lines or edge interactions remain partially open."
          : "Limited evidence coverage; several key rules or deck-plan interactions could not be fully verified automatically.";
  const stabilityTail =
    maxPowerShift <= 0.45
      ? "The overall power estimate stays tightly stable under stress-testing."
      : "The overall power estimate shows moderate sensitivity to key feature assumptions under stress-testing.";
  const selectionNote =
    featureVector.features.filteringRolePolicyVersion &&
    (featureVector.features.filteringUnits ?? 0) > 0
      ? " Selection effects improve card choice and are assessed separately from gaining cards."
      : "";
  const resourceNote = featureVector.resourceAccessReference?.rows.some(
    (row) => row.totalUnits !== null && row.totalUnits > 0,
  )
    ? " Access outside the hand provides conditional opportunities and is assessed separately from refilling the hand."
    : "";
  const support = featureVector.supportReadiness
    ? conditionalSupportReadinessSchema.parse(featureVector.supportReadiness)
    : null;
  if (
    support &&
    (support.snapshotHash !== featureVector.snapshotHash || support.ledgerHash !== hash(ledger))
  )
    throw new Error("R-43 shared support source identity mismatch");
  const supportCoverage = support
    ? conditionalSupportCoverageSchema.parse({
        scope: "declared-single-threat-support",
        sourceReportHash: hash(support),
        sourceInputHash: support.inputHash,
        selectionHash: hash(support.selection),
        scenarioKinds: [
          ...new Set(support.selection.supportScenarios.map((row) => row.scenario.kind)),
        ].sort(),
        eventCount: support.eventBindings.length,
        windowCount: support.windows.length,
        opponentFrequency: "not-modeled",
        routeExecution: "not-modeled",
      })
    : null;
  const supportHasRecovery = supportCoverage?.scenarioKinds.includes("recover"),
    supportHasProtection = supportCoverage?.scenarioKinds.some((kind) => kind !== "recover");
  const supportSubject =
    supportHasRecovery && supportHasProtection
      ? "Protection and recovery are"
      : supportHasRecovery
        ? "Recovery is"
        : "Protection is";
  const supportNote = supportCoverage
    ? " " +
      supportSubject +
      " checked against a declared interruption and share" +
      (supportHasRecovery && supportHasProtection ? "" : "s") +
      " resources with starting the plan" +
      (supportHasRecovery ? " again" : "") +
      ". These conditional checks do not predict how often opponents interfere or guarantee that the full route resolves."
    : "";
  if (supportCoverage)
    limitations.push(
      "Support checks cover the declared interruption only; full route execution and opposing interference frequency remain unmodeled.",
    );
  const tutorNote = [
    "JointFeasibilityReport@6",
    "JointFeasibilityReport@7",
    "JointFeasibilityReport@8",
    "JointFeasibilityReport@9",
    "JointFeasibilityReport@10",
    "JointFeasibilityReport@11",
    "JointFeasibilityReport@12",
    "JointFeasibilityReport@13",
    "JointFeasibilityReport@14",
    "JointFeasibilityReport@15",
    "JointFeasibilityReport@16",
    "JointFeasibilityReport@17",
    "JointFeasibilityReport@18",
    "JointFeasibilityReport@19",
    "JointFeasibilityReport@20",
  ].includes(featureVector.sampledReadiness?.schemaVersion ?? "")
    ? " Library searches use actual remaining targets, destination zones and shared payment; cards placed on top still require a draw. These checks cover supported search modes only."
    : "";
  const startingFrameNote = [
    "JointFeasibilityReport@9",
    "JointFeasibilityReport@10",
    "JointFeasibilityReport@11",
    "JointFeasibilityReport@12",
    "JointFeasibilityReport@13",
    "JointFeasibilityReport@14",
    "JointFeasibilityReport@15",
    "JointFeasibilityReport@16",
    "JointFeasibilityReport@17",
    "JointFeasibilityReport@18",
    "JointFeasibilityReport@19",
    "JointFeasibilityReport@20",
  ].includes(featureVector.sampledReadiness?.schemaVersion ?? "")
    ? " Starting requirements are checked in the zones stated by each supported route; setup steps outside the model remain separate."
    : "";
  const permanentTutorNote =
    [
      "JointFeasibilityReport@8",
      "JointFeasibilityReport@9",
      "JointFeasibilityReport@10",
      "JointFeasibilityReport@11",
      "JointFeasibilityReport@12",
      "JointFeasibilityReport@13",
      "JointFeasibilityReport@14",
      "JointFeasibilityReport@15",
      "JointFeasibilityReport@16",
      "JointFeasibilityReport@17",
      "JointFeasibilityReport@18",
      "JointFeasibilityReport@19",
      "JointFeasibilityReport@20",
    ].includes(featureVector.sampledReadiness?.schemaVersion ?? "") &&
    featureVector.sampledReadiness &&
    featureVector.sampledReadiness.actionCatalog.some(
      (row) => row.useId.startsWith("permanent-tutor:") && row.selectedForExecution,
    )
      ? " Permanent tutors enter play and pay their activation or discard costs before searching; repeated searches cannot reuse a spent card or payment."
      : "";
  const physicalRecoveryNote =
    (featureVector.supportReadiness?.schemaVersion === "ConditionalSupportReadiness@6" ||
      [
        "ConditionalSupportReadiness@7",
        "ConditionalSupportReadiness@8",
        "ConditionalSupportReadiness@9",
        "ConditionalSupportReadiness@10",
        "ConditionalSupportReadiness@11",
        "ConditionalSupportReadiness@12",
        "ConditionalSupportReadiness@13",
        "ConditionalSupportReadiness@14",
        "ConditionalSupportReadiness@15",
        "ConditionalSupportReadiness@16",
        "ConditionalSupportReadiness@17",
        "ConditionalSupportReadiness@18",
      ].includes(featureVector.supportReadiness?.schemaVersion ?? "")) &&
    supportHasRecovery
      ? " Recovery is checked again after the card returns, including whether it can act immediately and whether resources remain to restart the route."
      : "";
  const provisionalRoleNote =
    provisionalRoleCount > 0
      ? " Some card-role contributions use provisional text-based references; they do not confirm actual game-state conditions or trigger frequency."
      : "";
  const playerSummary = `${featureVector.nodeVersion === "2.35.0" ? "Spell-based and restricted draw triggers use different activity references; actual opposing activity remains unknown. " : ""}${["2.27.0", "2.28.0", "2.29.0", "2.30.0", "2.31.0", "2.32.0", "2.33.0", "2.34.0", "2.35.0", "2.36.0", "2.37.0", "2.38.0", "2.39.0", "2.40.0"].includes(featureVector.nodeVersion) ? "Tutor access follows bound destinations; extra payments and variable costs require separate supported state evaluation. " : ""}${["2.26.0", "2.27.0", "2.28.0", "2.29.0", "2.30.0", "2.31.0", "2.32.0", "2.33.0", "2.34.0", "2.35.0", "2.36.0", "2.37.0", "2.38.0", "2.39.0", "2.40.0"].includes(featureVector.nodeVersion) ? "Draw trigger conditions, stated limits and source upkeep obligations affect structural capacity; these factors do not predict opponent actions. " : ""}${["2.25.0", "2.26.0", "2.27.0", "2.28.0", "2.29.0", "2.30.0", "2.31.0", "2.32.0", "2.33.0", "2.34.0", "2.35.0", "2.36.0", "2.37.0", "2.38.0", "2.39.0", "2.40.0"].includes(featureVector.nodeVersion) ? "Growing draw engines use a limited conditional capacity reference; actual access, survival and repeated activation counts remain uncertain. " : ""}${featureVector.readinessConsumption ? "Supported setup and declared response checks contribute to the assessment; unmodeled setup remains a structural reference. " : ""}${levelLead}${selectionNote}${resourceNote}${tutorNote}${permanentTutorNote}${startingFrameNote}${supportNote}${physicalRecoveryNote}${provisionalRoleNote}${["ConditionalSupportReadiness@7", "ConditionalSupportReadiness@8", "ConditionalSupportReadiness@9", "ConditionalSupportReadiness@10", "ConditionalSupportReadiness@11", "ConditionalSupportReadiness@12", "ConditionalSupportReadiness@13", "ConditionalSupportReadiness@14", "ConditionalSupportReadiness@15", "ConditionalSupportReadiness@16", "ConditionalSupportReadiness@17", "ConditionalSupportReadiness@18"].includes(featureVector.supportReadiness?.schemaVersion ?? "") ? " Response costs reserve their actual payment cards before checking which route components and conditions remain." : ""} ${stabilityTail} This indicator reflects analysis completeness and stability rather than statistical win-rate calibration.`;

  return evidenceConfidenceAssessmentV2Schema.parse({
    schemaVersion: "EvidenceConfidenceAssessmentV2@1",
    nodeVersion: featureVector.numericRoleEvaluation
      ? "2.41.0"
      : ["2.41.0", "2.42.0"].includes(featureVector.nodeVersion)
        ? "2.40.0"
        : featureVector.nodeVersion === "2.40.0"
          ? "2.39.0"
          : featureVector.nodeVersion === "2.39.0"
            ? "2.38.0"
            : featureVector.nodeVersion === "2.38.0"
              ? "2.37.0"
              : featureVector.nodeVersion === "2.37.0"
                ? "2.36.0"
                : featureVector.nodeVersion === "2.36.0"
                  ? "2.35.0"
                  : featureVector.nodeVersion === "2.35.0"
                    ? "2.34.0"
                    : featureVector.nodeVersion === "2.34.0"
                      ? "2.33.0"
                      : featureVector.nodeVersion === "2.33.0"
                        ? "2.32.0"
                        : featureVector.nodeVersion === "2.32.0"
                          ? "2.31.0"
                          : featureVector.nodeVersion === "2.31.0"
                            ? "2.30.0"
                            : featureVector.nodeVersion === "2.30.0"
                              ? "2.29.0"
                              : featureVector.nodeVersion === "2.29.0"
                                ? "2.28.0"
                                : featureVector.nodeVersion === "2.28.0"
                                  ? "2.27.0"
                                  : featureVector.nodeVersion === "2.27.0"
                                    ? "2.26.0"
                                    : featureVector.nodeVersion === "2.26.0"
                                      ? "2.25.0"
                                      : featureVector.nodeVersion === "2.25.0"
                                        ? "2.24.0"
                                        : featureVector.nodeVersion === "2.24.0"
                                          ? "2.23.0"
                                          : featureVector.nodeVersion === "2.23.0"
                                            ? "2.22.0"
                                            : featureVector.nodeVersion === "2.22.0"
                                              ? "2.21.0"
                                              : featureVector.nodeVersion === "2.21.0"
                                                ? "2.20.0"
                                                : featureVector.sampledReadiness?.schemaVersion ===
                                                    "JointFeasibilityReport@10"
                                                  ? "2.19.0"
                                                  : featureVector.supportReadiness
                                                        ?.schemaVersion ===
                                                      "ConditionalSupportReadiness@7"
                                                    ? "2.18.0"
                                                    : featureVector.supportReadiness
                                                          ?.schemaVersion ===
                                                        "ConditionalSupportReadiness@6"
                                                      ? "2.17.0"
                                                      : [
                                                            "JointFeasibilityReport@9",
                                                            "JointFeasibilityReport@10",
                                                            "JointFeasibilityReport@11",
                                                            "JointFeasibilityReport@12",
                                                            "JointFeasibilityReport@13",
                                                            "JointFeasibilityReport@14",
                                                            "JointFeasibilityReport@15",
                                                            "JointFeasibilityReport@16",
                                                            "JointFeasibilityReport@17",
                                                            "JointFeasibilityReport@18",
                                                            "JointFeasibilityReport@19",
                                                            "JointFeasibilityReport@20",
                                                          ].includes(
                                                            featureVector.sampledReadiness
                                                              ?.schemaVersion ?? "",
                                                          )
                                                        ? "2.16.0"
                                                        : featureVector.sampledReadiness
                                                              ?.schemaVersion ===
                                                            "JointFeasibilityReport@8"
                                                          ? "2.15.0"
                                                          : featureVector.sampledReadiness
                                                                ?.schemaVersion ===
                                                              "JointFeasibilityReport@7"
                                                            ? "2.14.0"
                                                            : featureVector.sampledReadiness
                                                                  ?.schemaVersion ===
                                                                "JointFeasibilityReport@6"
                                                              ? "2.13.0"
                                                              : supportCoverage
                                                                ? "2.12.0"
                                                                : featureVector
                                                                      .resourceAccessReference
                                                                      ?.schemaVersion ===
                                                                    "ResourceAccessReferenceEvaluation@2"
                                                                  ? "2.11.0"
                                                                  : featureVector.resourceAccessReference
                                                                    ? "2.10.0"
                                                                    : featureVector.sampledReadiness
                                                                          ?.schemaVersion ===
                                                                        "JointFeasibilityReport@5"
                                                                      ? "2.9.0"
                                                                      : featureVector.features
                                                                            .filteringRolePolicyVersion
                                                                        ? "2.8.0"
                                                                        : featureVector.sampledReadiness
                                                                          ? "2.7.0"
                                                                          : featureVector.roleModeAllocation
                                                                            ? "2.6.0"
                                                                            : featureVector.roleContextEvaluation
                                                                              ? R43_ROLE_CONTEXT_VERSION
                                                                              : calculationCoverage
                                                                                ? R43_ROLE_AWARE_VERSION
                                                                                : R43_CONFIDENCE_V2_VERSION,
    ...(calculationCoverage ? { calculationCoverage } : {}),
    ...(supportCoverage ? { supportCoverage } : {}),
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
