import {
  COMMANDER_BRACKET_POLICY_SNAPSHOT,
  COMMANDER_BRACKET_POLICY_SNAPSHOT_2026_12_14,
} from "@/lib/workflow/phase5-policy";
import {
  attributionPolicySchema,
  bracketRulePolicyV2Schema,
  evidenceConfidencePolicyV2Schema,
  feasibilityPolicySchema,
  heuristicPowerPolicyV2Schema,
  module3PolicyBundleSchema,
  type AttributionPolicy,
  type BracketRulePolicyV2,
  type EvidenceConfidencePolicyV2,
  type FeasibilityPolicy,
  type HeuristicPowerPolicyV2,
  type Module3PolicyBundle,
} from "./contracts";
import { HEURISTIC_POWER_POLICY_V3 } from "./evaluation/structural-power/power-policy";

export { HEURISTIC_POWER_POLICY_V3 };

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

export const FEASIBILITY_POLICY_V1: FeasibilityPolicy = deepFreeze(
  feasibilityPolicySchema.parse({
    schemaVersion: "FeasibilityPolicy@1",
    version: "1.0.0",
    maxTurnHorizon: 10,
    openingHandSize: 7,
    typicalSuccessThreshold: 0.5,
    earlySuccessThreshold: 0.25,
    tutorAccessDiscount: 0.72,
    maxFiniteCrossCheckSlots: 4,
    maxFiniteCrossCheckDraws: 12,
    zoneSupplyUnmetFactor: 0.45,
    staxConflictPenaltyPerHit: 0.12,
    wipeExposurePenaltyPerHit: 0.08,
    roleTargetsBySpeed: {
      fast: { draw: 10, ramp: 12, interaction: 10 },
      midrange: { draw: 10, ramp: 10, interaction: 9 },
      late: { draw: 11, ramp: 11, interaction: 8 },
    },
  }),
);

export const ATTRIBUTION_POLICY_V1: AttributionPolicy = deepFreeze(
  attributionPolicySchema.parse({
    schemaVersion: "AttributionPolicy@1",
    version: "1.0.0",
    reliabilityWeights: {
      unconditional: 1.0,
      conditional: 0.7,
      contested: 0.35,
    },
    antiSynergyWeight: 0.65,
    comboOverlapDiscounts: {
      coreComponent: 0.45,
      templateOrMana: 0.8,
      independent: 1.0,
    },
    conditionalComboFeasibilityFactor: 0.65,
    chainBonusPerChain: 0.18,
    chainBonusCap: 2.0,
  }),
);

export const HEURISTIC_POWER_POLICY_V2: HeuristicPowerPolicyV2 = deepFreeze(
  heuristicPowerPolicyV2Schema.parse({
    schemaVersion: "HeuristicPowerPolicy@2",
    version: "2.2.0",
    calibrationStatus: "uncalibrated",
    dimensionWeights: {
      speed: 0.19,
      consistency: 0.19,
      interaction: 0.16,
      resilience: 0.14,
      winConditionQuality: 0.18,
      resourcePressure: 0.14,
    },
    cardScoreBaselineWeight: 0.18,
    baseHalfWidth: 0.55,
    missingCardScoresHalfWidthPenalty: 0.35,
    unresolvedClaimHalfWidthPenalty: 0.45,
    lowConfidenceHalfWidthPenalty: 0.45,
    maxHalfWidth: 1.85,
    structuralInterval: {
      version: "StructuralPerformanceEnvelope@1",
      maxUpsidePoints: 0.95,
      maxDownsidePoints: 0.95,
      meanWeight: 0.58,
      peakWeight: 0.42,
      driverSelection: {
        minPrimaryScore: 0.28,
        minSecondaryScore: 0.25,
        maxGapFromTop: 0.18,
        minRatioToTop: 0.7,
        maxDrivers: 3,
      },
    },
  }),
);

export const BRACKET_RULE_POLICY_V2: BracketRulePolicyV2 = deepFreeze(
  bracketRulePolicyV2Schema.parse({
    schemaVersion: "BracketRulePolicy@2",
    version: "2.3.0",
    policySnapshotId: COMMANDER_BRACKET_POLICY_SNAPSHOT.snapshotId,
    minimumBrackets: {
      oneToThreeGameChangers: 3,
      fourOrMoreGameChangers: 4,
      lateTwoCardCombo: 3,
      earlyTwoCardCombo: 4,
      extraTurn: 2,
      extraTurnChaining: 4,
      massLandDenial: 4,
      cedhMetagameProfile: 5,
    },
    cedhProfileThresholds: {
      minGameChangers: 8,
      maxAverageNonlandManaValue: 2.3,
      minFastManaProducers: 6,
      minCheapInteraction: 10,
    },
    earlyComboTurnCutoff: 6,
    gameIntentBrackets: {
      exhibition: 1,
      social: 2,
      upgraded: 3,
      optimized: 4,
      competitive: 5,
    },
    oracleTextPatterns: {
      extraTurn: ["\\btakes? an extra turn\\b"],
      massLandDenial: [
        "\\b(?:destroy|exile)\\s+all\\s+(?:[^.\\n]*,\\s*and\\s+)?(?:basic\\s+|nonbasic\\s+)?lands\\b",
        "\\breturn\\s+all\\s+(?:basic\\s+|nonbasic\\s+)?lands\\s+to\\s+their\\s+owners['’]\\s+hands\\b",
        "\\beach\\s+player\\s+sacrifices?\\s+(?:all\\s+|half\\s+(?:the\\s+|of\\s+the\\s+)?|(?:four|five|six|seven|eight|nine|ten|\\d{2,})\\s+)(?:basic\\s+|nonbasic\\s+)?lands?\\b",
        "\\b(?:basic\\s+|nonbasic\\s+)?lands\\s+don['’]t\\s+untap\\s+during\\s+their\\s+controllers['’]\\s+untap\\s+steps\\b",
        "\\bnonbasic\\s+lands\\s+are\\s+(?:plains|islands|swamps|mountains|forests)(?!\\s+in\\s+addition)\\b",
        "\\bplayers\\s+can['’]t\\s+untap\\s+more\\s+than\\s+(?:one|two)\\s+lands?\\s+during\\s+their\\s+untap\\s+steps\\b",
        "\\bplayers\\s+skip\\s+their\\s+untap\\s+steps\\b",
      ],
    },
  }),
);

export const BRACKET_RULE_POLICY_2026_12_14: BracketRulePolicyV2 = deepFreeze(
  bracketRulePolicyV2Schema.parse({
    schemaVersion: "BracketRulePolicy@2",
    version: "2.4.0",
    policySnapshotId: COMMANDER_BRACKET_POLICY_SNAPSHOT_2026_12_14.snapshotId,
    minimumBrackets: {
      oneToThreeGameChangers: 3,
      fourOrMoreGameChangers: 4,
      fourToSixGameChangers: 4,
      sevenOrMoreGameChangers: 5,
      permanentFastManaOneToThree: 4,
      permanentFastManaFourOrMore: 5,
      anyTwoCardCombo: 4,
      lateTwoCardCombo: 4,
      earlyTwoCardCombo: 4,
      extraTurn: 1,
      extraTurnChaining: 4,
      massLandDenial: 5,
      cedhMetagameProfile: 5,
    },
    cedhProfileThresholds: {
      minGameChangers: 7,
      maxAverageNonlandManaValue: 2.3,
      minFastManaProducers: 6,
      minCheapInteraction: 10,
    },
    earlyComboTurnCutoff: 6,
    gameIntentBrackets: {
      exhibition: 1,
      social: 2,
      upgraded: 3,
      optimized: 4,
      competitive: 5,
    },
    oracleTextPatterns: BRACKET_RULE_POLICY_V2.oracleTextPatterns,
  }),
);

export const EVIDENCE_CONFIDENCE_POLICY_V2: EvidenceConfidencePolicyV2 = deepFreeze(
  evidenceConfidencePolicyV2Schema.parse({
    schemaVersion: "EvidenceConfidencePolicy@2",
    version: "2.0.0",
    calibrationStatus: "uncalibrated",
    weights: {
      auditResolution: 0.28,
      projectionCoverage: 0.22,
      feasibilitySupport: 0.2,
      cardScoreAvailability: 0.1,
      perturbationStability: 0.2,
    },
    perturbationRatio: 0.1,
    maxExpectedDrift: 1.5,
    thresholds: {
      high: 0.78,
      medium: 0.55,
    },
  }),
);

export const EVIDENCE_CONFIDENCE_ROLE_AWARE_POLICY: EvidenceConfidencePolicyV2 = deepFreeze(
  evidenceConfidencePolicyV2Schema.parse({
    ...EVIDENCE_CONFIDENCE_POLICY_V2,
    version: "2.1.0",
    calculationCoverage: {
      policyVersion: "CalculationCoveragePolicy@1",
      projectionAggregation: "minimum",
    },
  }),
);

export function createDefaultModule3PolicyBundle(
  roleAware = false,
): Module3PolicyBundle & { power: HeuristicPowerPolicyV2 } {
  return module3PolicyBundleSchema.parse({
    schemaVersion: "Module3PolicyBundle@1",
    feasibility: FEASIBILITY_POLICY_V1,
    attribution: ATTRIBUTION_POLICY_V1,
    power: HEURISTIC_POWER_POLICY_V2,
    bracket: BRACKET_RULE_POLICY_V2,
    bracketSnapshot: structuredClone(COMMANDER_BRACKET_POLICY_SNAPSHOT),
    confidence: roleAware ? EVIDENCE_CONFIDENCE_ROLE_AWARE_POLICY : EVIDENCE_CONFIDENCE_POLICY_V2,
  }) as Module3PolicyBundle & { power: HeuristicPowerPolicyV2 };
}

export function createModule3PolicyBundle20261214(roleAware = true): Module3PolicyBundle {
  return module3PolicyBundleSchema.parse({
    schemaVersion: "Module3PolicyBundle@1",
    feasibility: FEASIBILITY_POLICY_V1,
    attribution: ATTRIBUTION_POLICY_V1,
    power: HEURISTIC_POWER_POLICY_V3,
    bracket: BRACKET_RULE_POLICY_2026_12_14,
    bracketSnapshot: structuredClone(COMMANDER_BRACKET_POLICY_SNAPSHOT_2026_12_14),
    confidence: roleAware ? EVIDENCE_CONFIDENCE_ROLE_AWARE_POLICY : EVIDENCE_CONFIDENCE_POLICY_V2,
  });
}
