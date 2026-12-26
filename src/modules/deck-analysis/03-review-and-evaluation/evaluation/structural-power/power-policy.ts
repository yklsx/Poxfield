import {
  heuristicPowerPolicyV3Schema,
  hillCurveSchema,
  type HeuristicPowerPolicyV3,
  type HillCurveParams,
} from "../../contracts";

export {
  heuristicPowerPolicyV3Schema,
  hillCurveSchema,
  type HeuristicPowerPolicyV3,
  type HillCurveParams,
};

export const HEURISTIC_POWER_POLICY_V3_VERSION = "3.0.0" as const;

/**
 * Initial V3 pure-structural heuristic power policy (zero card-score baseline, Hill de-saturation curves,
 * dual-archetype nonlinear aggregation). Strictly uncalibrated and decoupled from R-42 Brackets.
 */
export const HEURISTIC_POWER_POLICY_V3: HeuristicPowerPolicyV3 = Object.freeze(
  heuristicPowerPolicyV3Schema.parse({
    schemaVersion: "HeuristicPowerPolicy@3",
    version: HEURISTIC_POWER_POLICY_V3_VERSION,
    calibrationStatus: "uncalibrated",
    cardScoreBaselineWeight: 0,
    dimensionWeights: {
      speed: 0.21,
      consistency: 0.2,
      interaction: 0.15,
      resilience: 0.1,
      winConditionQuality: 0.21,
      resourcePressure: 0.13,
    },
    aggregation: {
      arithmeticWeight: 0.48,
      powerMeanWeight: 0.28,
      archetypeCouplingWeight: 0.24,
      powerMeanP: 1.75,
      controlCouplingScale: 0.92,
      contrastAlpha: 1.32,
      contrastGamma: 0.93,
    },
    curves: {
      fastManaBurst: { k50: 5.8, gamma: 1.6 },
      sustainedRamp: { k50: 13.5, gamma: 1.5 },
      interactionVolume: { k50: 11.5, gamma: 1.45 },
      freeOneMvInteraction: { k50: 6.0, gamma: 1.45 },
      counterspellStack: { k50: 5.0, gamma: 1.45 },
      stackProtection: { k50: 5.5, gamma: 1.5 },
      permanentProtection: { k50: 7.0, gamma: 1.35 },
      trueRecovery: { k50: 5.2, gamma: 1.45 },
      trueTutor: { k50: 4.2, gamma: 1.5 },
      netDraw: { k50: 11.0, gamma: 1.45 },
      repeatableDraw: { k50: 7.5, gamma: 1.45 },
      filtering: { k50: 5.5, gamma: 1.35 },
    },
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

export function hill(value: number, params: HillCurveParams): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  const x = Math.pow(value, params.gamma);
  const k = Math.pow(params.k50, params.gamma);
  return Math.max(0, Math.min(1, x / (x + k)));
}

/** Endpoint-preserving smooth S-contrast mapping on [0, 1] with optional inflection gamma: g(0)=0, g(1)=1. */
export function smoothContrast(unitValue: number, alpha: number, gamma = 1): number {
  const raw = Math.max(0, Math.min(1, Number.isFinite(unitValue) ? unitValue : 0));
  if (raw <= 0 || raw >= 1) return raw;
  const x = gamma === 1 ? raw : Math.pow(raw, gamma);
  if (alpha <= 1) return x;
  const xa = Math.pow(x, alpha);
  const oma = Math.pow(1 - x, alpha);
  return xa / (xa + oma);
}
