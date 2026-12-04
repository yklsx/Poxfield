import type { NodeManifest } from "@/lib/workflow/contracts";
import {
  reviewEvaluationHandoffSchema,
  reviewEvaluationPublicSummarySchema,
  type BracketAssessmentV2,
  type DeckFeatureVectorV2,
  type EvidenceConfidenceAssessmentV2,
  type FinalLedgerV2,
  type JointFeasibilityReport,
  type Module3AlignedInput,
  type OnlineReviewResultV2,
  type PowerEstimateV2,
  type ReviewEvaluationHandoff,
  type ReviewEvaluationPublicSummary,
} from "./contracts";

export const M3_HANDOFF_V1_VERSION = "1.1.0";

export const M3_HANDOFF_V1_MANIFEST: NodeManifest = {
  nodeId: "M3-HANDOFF",
  version: M3_HANDOFF_V1_VERSION,
  kind: "deterministic",
  responsibility:
    "Assemble ReviewEvaluationHandoff@1 separating visibility=internal full audit bundle from strictly player-safe ReviewEvaluationPublicSummary@1 with cross-node alignment and zero card-score/weight/edge-score/DTO leakage.",
  inputSchema: "Module3AlignedInput@1 + OnlineReviewResultV2@1 + FinalLedgerV2@1 + JointFeasibilityReport@1 + DeckFeatureVector@2 + PowerEstimateV2@1 + BracketAssessmentV2@1 + EvidenceConfidenceAssessmentV2@1",
  outputSchema: "ReviewEvaluationHandoff@1",
  dependencies: ["M3-INPUT", "A-31", "A-32", "D-14", "R-40", "R-41", "R-42", "R-43"],
  cachePolicy: "snapshot-hash + audit-hash + ledger-hash + node-version",
  timeoutMs: 10_000,
  failurePolicy: "abort-workflow",
  owner: "review-and-evaluation",
};

/**
 * Forbidden keys that MUST NEVER appear anywhere inside ReviewEvaluationPublicSummary@1 (or Module 4 reports).
 * Enforces owner constraint: players never see card scores, category subtotals, weighted base scores,
 * synergy edge scores/credits, weights, raw intermediate node DTOs, or internal audit credentials.
 */
export const FORBIDDEN_PUBLIC_SUMMARY_KEYS = new Set([
  "cardScores",
  "cardScoreLinks",
  "cardScorePackageHash",
  "scorePackageHash",
  "internalCardScoreBaseline",
  "cardScoreBaseline10",
  "cardScoreBaselineWeightApplied",
  "weightedTotal",
  "weightedAverage10",
  "weightedContribution",
  "rawContribution",
  "rawAverage",
  "rawTotal",
  "landRaw",
  "nonlandRaw",
  "commanderRaw",
  "dimensionWeights",
  "reliabilityWeights",
  "internalBreakdown",
  "structuralComposite",
  "halfWidthComponents",
  "structuralInterval",
  "upsideChannels",
  "downsideChannels",
  "disruptionMultiplier",
  "goodstuffFloor",
  "gyMechanismGate",
  "explosiveFastManaCount",
  "maxNonCommanderFamilyShare",
  "blindSpots",
  "baselineDivergence",
  "candidateScore",
  "candidatePenalty",
  "scoreBreakdown",
  "scoringPolicyVersion",
  "featureScoreBreakdown",
  "baseScore",
  "escortMultiplier",
  "helperPayoffScore",
  "unscoredFeatures",
  "dedupedFamilyCount",
  "matchedFeatures",
  "reliabilityWeightedCredit",
  "effectiveContribution",
  "rawValue",
  "overlapMultiplier",
  "activeSynergyCredit",
  "antiSynergyPenalty",
  "netSynergyScore",
  "auditHash",
  "ledgerHash",
  "catalogHash",
  "requestPacketHash",
  "perturbationDeltas",
  "reviewResult",
  "finalLedger",
  "featureVector",
]);

/**
 * Deeply verify that a serialized player-safe object contains zero forbidden internal keys.
 */
export function assertPlayerSafeProjection(value: unknown, currentPath = "$"): void {
  if (value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertPlayerSafeProjection(item, `${currentPath}[${index}]`));
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_PUBLIC_SUMMARY_KEYS.has(key)) {
      throw new Error(`Player-safe privacy boundary violation: forbidden internal key "${key}" found at ${currentPath}.${key}.`);
    }
    assertPlayerSafeProjection(child, `${currentPath}.${key}`);
  }
}

export function buildReviewEvaluationHandoff(params: {
  alignedInput: Module3AlignedInput;
  reviewResult: OnlineReviewResultV2;
  finalLedger: FinalLedgerV2;
  jointFeasibility: JointFeasibilityReport;
  featureVector: DeckFeatureVectorV2;
  powerEstimate: PowerEstimateV2;
  bracketAssessment: BracketAssessmentV2;
  evidenceConfidence: EvidenceConfidenceAssessmentV2;
}): ReviewEvaluationHandoff {
  const {
    alignedInput,
    reviewResult,
    finalLedger,
    jointFeasibility,
    featureVector,
    powerEstimate,
    bracketAssessment,
    evidenceConfidence,
  } = params;

  // Enforce cross-node identity alignment before publishing handoff.
  const snap = alignedInput.snapshotHash;
  if (
    reviewResult.catalog.snapshotHash !== snap ||
    finalLedger.snapshotHash !== snap ||
    jointFeasibility.snapshotHash !== snap ||
    featureVector.snapshotHash !== snap
  ) {
    throw new Error(
      `M3-HANDOFF@1.1.0 snapshotHash mismatch across Module 3 nodes (expected ${snap}).`,
    );
  }
  if (reviewResult.auditHash !== finalLedger.auditHash || reviewResult.catalog.catalogHash !== finalLedger.catalogHash) {
    throw new Error("M3-HANDOFF@1.1.0 mismatch between A-31 reviewResult and A-32 finalLedger hashes.");
  }

  const feasByRouteId = new Map(jointFeasibility.comboFeasibilities.map((f) => [f.targetId, f]));

  const confirmedCombos = featureVector.attribution.activeComboRoutes
    .filter((r) => r.feasibilityStatus === "feasible" || r.feasibilityStatus === "conditional-feasible")
    .map((route) => {
      const feas = feasByRouteId.get(route.routeId);
      return {
        routeId: route.routeId,
        components: [...route.components],
        feasibilityStatus: route.feasibilityStatus,
        earliestViableTurn: feas?.earliestViableTurn ?? null,
        typicalViableTurn: feas?.typicalViableTurn ?? null,
      };
    });

  // Only surface synergy themes with active non-absorbed support so 100%-combo-absorbed pairs do not occupy player theme slots.
  const synergyThemes = featureVector.attribution.synergyGroupCredits
    .filter((group) => group.activeRelations > 0)
    .slice(0, 12)
    .map((group) => ({
      family: group.family,
      targetOracleId: group.targetOracleId,
      activeSupportCount: group.activeRelations,
      absorbedIntoComboCount: group.absorbedRelations,
    }));

  const publicSummary: ReviewEvaluationPublicSummary = reviewEvaluationPublicSummarySchema.parse({
    schemaVersion: "ReviewEvaluationPublicSummary@1",
    visibility: "player-safe",
    snapshotHash: alignedInput.snapshotHash,
    deckName: alignedInput.basic.snapshot.name,
    commanders: alignedInput.basic.snapshot.commanders.map(({ oracleId, name }) => ({ oracleId, name })),
    calibrationStatus: "uncalibrated",
    finalPlan: finalLedger.finalPlan,
    confirmedCombos,
    synergyThemes,
    diagnostics: jointFeasibility.diagnostics,
    powerAssessment: {
      calibrationStatus: "uncalibrated",
      pointEstimate: powerEstimate.pointEstimate,
      interval: {
        low: powerEstimate.interval.low,
        high: powerEstimate.interval.high,
      },
      ...(powerEstimate.rangeDrivers
        ? {
            rangeDrivers: {
              framing: powerEstimate.rangeDrivers.framing,
              upside: powerEstimate.rangeDrivers.upside.map((d) => ({ ...d })),
              downside: powerEstimate.rangeDrivers.downside.map((d) => ({ ...d })),
            },
          }
        : {}),
      dimensions: powerEstimate.dimensions,
    },
    bracketAssessment: {
      policySnapshotId: bracketAssessment.policySnapshotId,
      floorBracket: bracketAssessment.floorBracket,
      ...(bracketAssessment.gameplayBracket !== undefined ? { gameplayBracket: bracketAssessment.gameplayBracket } : {}),
      recommendedBracket: bracketAssessment.recommendedBracket,
      ...(bracketAssessment.ruleFloorMismatchNote !== undefined ? { ruleFloorMismatchNote: bracketAssessment.ruleFloorMismatchNote } : {}),
      gameChangerCount: bracketAssessment.gameChangerCount,
      activeTwoCardComboCount: bracketAssessment.activeTwoCardComboCount,
      hits: bracketAssessment.hits.map(({ rule, minimumBracket, description, oracleIds }) => ({
        rule,
        minimumBracket,
        description,
        oracleIds: [...oracleIds],
      })),
      playerIntentNote: bracketAssessment.playerIntentNote,
    },
    evidenceConfidence: {
      calibrationStatus: "uncalibrated",
      level: evidenceConfidence.level,
      score: evidenceConfidence.score,
      ...(evidenceConfidence.playerSummary ? { playerSummary: evidenceConfidence.playerSummary } : {}),
      limitations: [...evidenceConfidence.limitations],
    },
    versions: {
      workflowVersion: "2.1.0",
      reviewNodeVersion: reviewResult.nodeVersion,
      ledgerNodeVersion: finalLedger.nodeVersion,
      feasibilityNodeVersion: jointFeasibility.nodeVersion,
      featureNodeVersion: featureVector.nodeVersion,
      powerNodeVersion: powerEstimate.nodeVersion,
      bracketNodeVersion: bracketAssessment.nodeVersion,
      confidenceNodeVersion: evidenceConfidence.nodeVersion,
      reviewExecutionKind: reviewResult.provenance.executionKind,
      productionPublished: false,
    },
  });

  // Strict runtime check guaranteeing zero leaked internal keys in serialized player-safe view.
  assertPlayerSafeProjection(JSON.parse(JSON.stringify(publicSummary)));

  return reviewEvaluationHandoffSchema.parse({
    schemaVersion: "ReviewEvaluationHandoff@1",
    internal: {
      visibility: "internal",
      snapshotHash: alignedInput.snapshotHash,
      basicHandoffHash: alignedInput.basicHandoffHash,
      advancedHandoffHash: alignedInput.advancedHandoffHash,
      cardScorePackageHash: alignedInput.cardScorePackageHash,
      reviewResult,
      finalLedger,
      jointFeasibility,
      featureVector,
      powerEstimate,
      bracketAssessment,
      evidenceConfidence,
    },
    publicSummary,
  });
}
