import type { NodeManifest } from "@/lib/workflow/contracts";
import { type RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../../01-basic-analysis/basic-v2";
import { type AdvancedAnalysisHandoffV4 } from "../../../02-advanced-analysis/workflow-v2";
import {
  powerEstimateV2Schema,
  type DeckFeatureVectorV2,
  type FinalLedgerV2,
  type JointFeasibilityReport,
  type PowerEstimateV2,
} from "../../contracts";
import { computeStructuralIntervalV2 } from "../structural-interval-v2";
import { computeManaHorizonV2, type DeckManaHorizonV2 } from "./mana-horizon";
import { extractCleanedRoleSignals, type CleanedRoleSignals } from "./role-signal-cleanup";
import { evaluateManaGatedComboClocksV3, type DeckClockSummaryV3 } from "./combo-clock";
import {
  HEURISTIC_POWER_POLICY_V3,
  hill,
  smoothContrast,
  type HeuristicPowerPolicyV3,
} from "./power-policy";

export const R41_POWER_V3_VERSION = "3.0.0" as const;

export const R41_POWER_V3_MANIFEST: NodeManifest = {
  nodeId: "R-41",
  version: R41_POWER_V3_VERSION,
  kind: "deterministic",
  responsibility:
    "Compute pure-structural six-dimension heuristic power score and asymmetric structural performance interval (uncalibrated, zero static per-card score dependency).",
  inputSchema:
    "BasicAnalysisHandoff@7|9 + AdvancedAnalysisHandoff@5|6 + DeckFeatureVector@2 + FinalLedgerV2@1 + JointFeasibilityReport@1 + HeuristicPowerPolicy@3",
  outputSchema: "PowerEstimateV2@1",
  dependencies: ["M3-INPUT", "A-32", "D-14", "R-40"],
  cachePolicy: "feature-vector-hash + ledger-hash + power-policy-version + node-version",
  timeoutMs: 5_000,
  failurePolicy: "abort-workflow",
  owner: "review-and-evaluation",
};

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function clamp10(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(10, v));
}

function round2(v: number): number {
  return Math.round(clamp10(v) * 100) / 100;
}

function round4(v: number): number {
  return Math.round(v * 10_000) / 10_000;
}

export interface PowerEstimateV3Diagnostic {
  horizon: DeckManaHorizonV2;
  roles: CleanedRoleSignals;
  clocks: DeckClockSummaryV3;
  subFactors: {
    speed: Record<string, number>;
    consistency: Record<string, number>;
    interaction: Record<string, number>;
    resilience: Record<string, number>;
    winConditionQuality: Record<string, number>;
    resourcePressure: Record<string, number>;
  };
  aggregation: {
    arithmetic: number;
    powerMean: number;
    speedWinCoupling: number;
    controlCoupling: number;
    archetypeCoupling: number;
    preStretchComposite: number;
    finalScore: number;
  };
}

export interface PowerEstimateV3Result {
  powerEstimate: PowerEstimateV2;
  diagnostic: PowerEstimateV3Diagnostic;
}

/**
 * Pure-structural V3 six-dimension & nonlinear Power evaluator.
 * - Zero dependency on static per-card score database (`cardScoreBaselineWeight = 0`).
 * - Consumes `DeckManaHorizonV2` (Turn <-> Available Mana separation), Layer A cleaned role signals
 *   (free alt-cost effective MV, stratified tutor breadth, commander-zone engines, fast mana burst),
 *   and mana-gated `{X}`-tutor-aware combo clocks.
 * - Strictly uncalibrated (`calibrationStatus: "uncalibrated"`) and decoupled from R-42 Brackets.
 */
/**
 * Pure deterministic six-dimension nonlinear aggregation for HeuristicPowerPolicy@3.
 * Reused by R-43 perturbation stability checks so V3 confidence perturbs V3 itself rather than legacy V2.
 */
export function aggregateDimensionsToPowerV3(
  dimensions: PowerEstimateV2["dimensions"],
  policy: HeuristicPowerPolicyV3 = HEURISTIC_POWER_POLICY_V3,
): {
  arithmetic: number;
  powerMean: number;
  speedWinCoupling: number;
  controlCoupling: number;
  archetypeCoupling: number;
  preStretchComposite: number;
  pointEstimate: number;
} {
  const w = policy.dimensionWeights;
  const agg = policy.aggregation;
  const s = clamp10(dimensions.speed);
  const c = clamp10(dimensions.consistency);
  const i = clamp10(dimensions.interaction);
  const r = clamp10(dimensions.resilience);
  const wn = clamp10(dimensions.winConditionQuality);
  const rp = clamp10(dimensions.resourcePressure);

  const arithmetic = s * w.speed + c * w.consistency + i * w.interaction + r * w.resilience + wn * w.winConditionQuality + rp * w.resourcePressure;
  const p = agg.powerMeanP;
  const powerMean =
    Math.pow(
      Math.pow(s / 10, p) * w.speed +
        Math.pow(c / 10, p) * w.consistency +
        Math.pow(i / 10, p) * w.interaction +
        Math.pow(r / 10, p) * w.resilience +
        Math.pow(wn / 10, p) * w.winConditionQuality +
        Math.pow(rp / 10, p) * w.resourcePressure,
      1 / p,
    ) * 10;

  // Dual-archetype coupling: rewards BOTH proactive Speed x WinCon AND reactive Control (Interaction x max(WinCon, ResPress))
  const speedWinCoupling = Math.sqrt((s / 10) * (wn / 10)) * 10;
  const controlCoupling =
    agg.controlCouplingScale * Math.sqrt((i / 10) * (Math.max(wn, rp) / 10)) * 10;
  const archetypeCoupling = Math.max(speedWinCoupling, controlCoupling);

  const preStretchComposite = clamp10(
    agg.arithmeticWeight * arithmetic +
      agg.powerMeanWeight * powerMean +
      agg.archetypeCouplingWeight * archetypeCoupling,
  );
  const stretched =
    smoothContrast(preStretchComposite / 10, agg.contrastAlpha, agg.contrastGamma) * 10;

  return {
    arithmetic,
    powerMean,
    speedWinCoupling,
    controlCoupling,
    archetypeCoupling,
    preStretchComposite,
    pointEstimate: round2(stretched),
  };
}

export function evaluatePowerV3(params: {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffV4;
  ledger: FinalLedgerV2;
  feasibility: JointFeasibilityReport;
  featureVector: DeckFeatureVectorV2;
  policy?: HeuristicPowerPolicyV3;
}): PowerEstimateV3Result {
  const { basic, advanced, ledger, feasibility, featureVector } = params;
  const policy = params.policy ?? HEURISTIC_POWER_POLICY_V3;
  const f = featureVector.features;

  const horizon = computeManaHorizonV2(basic);
  const roles = extractCleanedRoleSignals(basic, horizon);
  const clocks = evaluateManaGatedComboClocksV3({
    basic,
    advanced,
    ledger,
    baseFeasibility: feasibility,
    horizon,
    roles,
  });

  // Core synergy & accepted discovered-engine signals
  const synergyEngineQuality = clamp01(
    0.55 * f.deduplicatedSynergyDensity + 0.45 * f.synergyCoreStrength,
  );
  const acceptedEngines = ledger.acceptedDiscoveredEngines ?? [];
  const hasGameEndOrLockEngine = acceptedEngines.some(
    (e) =>
      e.engineKind !== "combo-prerequisite-correction" &&
      (e.outlet.kind === "game-end" ||
        e.outlet.kind === "sustained-restriction" ||
        e.outlet.kind === "board-control"),
  );
  const hasRepeatableValueEngine = acceptedEngines.some(
    (e) => e.engineKind !== "combo-prerequisite-correction" && e.outlet.kind === "repeatable-resource",
  );
  const discoveredEngineWinBoost = hasGameEndOrLockEngine
    ? 0.14
    : hasRepeatableValueEngine
      ? 0.07
      : 0;

  // Shared derived primitives (Hill de-saturated)
  const fastManaScore = hill(roles.fastManaBurstUnits, policy.curves.fastManaBurst);
  const sustainedRampScore = hill(roles.sustainedRampUnits, policy.curves.sustainedRamp);
  const tutorScore = hill(roles.weightedTrueTutorUnits, policy.curves.trueTutor);
  const netDrawScore = hill(roles.netDrawUnits, policy.curves.netDraw);
  const repeatableDrawScore = hill(roles.repeatableDrawUnits, policy.curves.repeatableDraw);
  const filteringScore = hill(roles.filteringSelectionUnits, policy.curves.filtering);
  const earlySpellScore = clamp01(f.earlySpellDensity / 0.78);

  // Command-zone engine bonus (guaranteed 100% access every game)
  const cmdEngineScore = clamp01(
    (roles.commanderZoneDrawUnits > 0
      ? 0.55 * hill(roles.commanderZoneDrawUnits, { k50: 2.2, gamma: 1.25 })
      : 0) +
      (roles.hasCommandZoneManaSinkOutlet ? 0.35 : 0) +
      (roles.hasCommandZoneCheatEngine ? 0.22 : 0) +
      (roles.hasZeroMvCommander ? 0.22 : 0),
  );

  // =========================================================================
  // 1. SPEED (0..10): Trimmed curve velocity, fast mana burst, sustained ramp
  //    tempo, mana-horizon acceleration, effective clock, and untapped mana.
  // =========================================================================
  // Uses split-safe, outlier-resilient trimmed curve MV (resilient to Elminster/Reanimator MV=10-16 fodder),
  // with mild discount when the commander itself cheats creatures/spells onto the battlefield.
  const adjustedCurveMv = roles.hasCommandZoneCheatEngine
    ? Math.max(1.2, horizon.effectiveCurveMv - 0.3)
    : horizon.effectiveCurveMv;
  const mvScore = clamp01((4.1 - adjustedCurveMv) / 2.65);
  const curveVelocity = 0.55 * mvScore + 0.45 * earlySpellScore;

  // Mana-horizon acceleration: how much earlier than Turn T does the deck generate mana?
  // Compare T2 & T3 expected+burst mana against baseline 1 land/turn (precon T3 ~2.8, cEDH T3 ~5.3+).
  const t2Mana = horizon.turns[1]?.expectedMana ?? 1.8;
  const t3Mana = horizon.turns[2]?.expectedMana ?? 2.7;
  const t3Burst = horizon.turns[2]?.burstManaP80 ?? 3.4;
  const manaAccelerationIndex = clamp01(
    0.4 * clamp01((t2Mana - 1.65) / 1.95) +
      0.35 * clamp01((t3Mana - 2.65) / 2.65) +
      0.25 * clamp01((t3Burst - 3.35) / 3.35),
  );
  // Blend fast-mana burst density with actual mana-horizon acceleration and a modest sustained-ramp floor
  // so high-ramp mid/casual shells (Pantlaza/Bello/Keene) aren't crushed to zero while fast mana still dominates cEDH.
  const fastBurstComponent = clamp01(
    0.52 * fastManaScore + 0.36 * manaAccelerationIndex + 0.12 * sustainedRampScore,
  );

  // Effective clock: combines mana-gated combo clock (anchored to real 100-card singleton physics:
  // T4.5-5.0 un-mulliganed mathematical median IS T2-T3 cEDH speed!), fast-mana+tutor+cmd-outlet threat clock, and closer speed.
  const primaryThreatPotency = clamp01(
    Math.max(
      clocks.effectiveComboPotency,
      f.decisiveNonComboCloserScore * 0.85,
      synergyEngineQuality * 0.6 + discoveredEngineWinBoost,
      roles.hasCommandZoneManaSinkOutlet && tutorScore >= 0.45 && fastManaScore >= 0.45
        ? 0.6 + 0.35 * Math.min(tutorScore, fastManaScore)
        : 0,
    ),
  );
  const comboClockScore =
    clocks.effectiveComboClock !== null
      ? clamp01((9.8 - clocks.effectiveComboClock) / 4.8)
      : 0;
  // Threat-gated mana-deployment clock (when can the deck deploy 5 mana + tutors/closers?)
  const t5ManaTurn = clocks.earliestTurnFor5Mana ?? 7;
  const deploymentClockScore =
    clamp01((7.5 - t5ManaTurn) / 4.8) * (0.2 + 0.8 * primaryThreatPotency);
  const effectiveClock = Math.max(
    comboClockScore * (0.4 + 0.6 * primaryThreatPotency),
    deploymentClockScore,
  );

  const tempoScore = clamp01(1 - horizon.effectiveTappedShare * 1.55);
  // Low-curve fast-mana turbo shells (like Grixis Kefka/Kraum) don't require casting a 5-MV commander early;
  // use max(commander cast tempo, fast-curve independence).
  const rawCmdTempo = roles.minCommanderMv <= 1 ? 1.0 : roles.minCommanderMv <= 2 ? 0.78 : roles.minCommanderMv <= 3 ? 0.5 : roles.minCommanderMv <= 4 ? 0.28 : 0.12;
  const cmdTempoBonus = Math.max(rawCmdTempo, 0.9 * Math.min(curveVelocity, fastBurstComponent));

  const speed = clamp10(
    10 *
      (0.25 * curveVelocity +
        0.28 * fastBurstComponent +
        0.3 * effectiveClock +
        0.1 * tempoScore +
        0.07 * cmdTempoBonus),
  );

  // =========================================================================
  // 2. CONSISTENCY (0..10): Mana base reliability, stratified true tutors,
  //    card selection/draw/command-zone engines, and deck plan cohesion.
  // =========================================================================
  const manaReadinessRaw = clamp01(
    0.55 * f.curveManaReadiness +
      0.45 * f.manaColorStability -
      0.25 * (feasibility.manaScrewProfile?.effectiveScrewRisk ?? 0),
  );
  const manaReliability = clamp01(Math.pow(manaReadinessRaw, 1.4));

  // Elite pod draw engines (Rhystic/Remora/Ad Naus/Necro) + dense tutors act as virtual extra copies of draw engines!
  const oppEngineScore = hill(roles.opponentDrivenDrawUnits, { k50: 3.2, gamma: 1.35 });
  const tutorBackedDraw = clamp01(
    0.45 * oppEngineScore + 0.35 * tutorScore + 0.2 * Math.max(cmdEngineScore, repeatableDrawScore),
  );
  const drawAndSelection = clamp01(
    Math.max(
      0.5 * netDrawScore + 0.28 * filteringScore + 0.22 * cmdEngineScore,
      0.4 * repeatableDrawScore + 0.35 * cmdEngineScore + 0.25 * tutorScore,
      tutorBackedDraw,
    ),
  );

  // Plan cohesion: seen-card depth by T5 + synergy participation + combo/plan reliability + tutor cohesion
  const seenT5 = horizon.turns[4]?.effectiveSeenCards ?? 11;
  const velocityDepth = clamp01((seenT5 - 10.5) / 6.5);
  const planCohesion = clamp01(
    0.34 * Math.max(f.bestPlanTurn7JointProbability, clocks.anyWinLineT7, tutorScore * 0.85) +
      0.28 * f.synergyParticipationRatio +
      0.2 * velocityDepth +
      0.18 * earlySpellScore,
  );

  const consistency = clamp10(
    10 *
      (0.26 * manaReliability +
        0.32 * tutorScore +
        0.24 * drawAndSelection +
        0.18 * planCohesion),
  );

  // =========================================================================
  // 3. INTERACTION (0..10): Efficiency x Volume (active disruption ONLY — no
  //    permanent-protection equipment bloat, no early saturation on slow wipes!)
  // =========================================================================
  const interactionVolume = hill(roles.activeInteractionUnits, policy.curves.interactionVolume);
  const freeOneMvDensity = hill(
    roles.freeAndOneMvInteractionUnits,
    policy.curves.freeOneMvInteraction,
  );
  // Effective MV efficiency: 3.6 MV -> 0.04, 2.5 MV -> 0.44, 1.2 MV -> 0.92, <=1.0 MV -> 1.00
  const interactionMvEfficiency = clamp01((3.7 - roles.interactionEffectiveAvgMv) / 2.7);
  // Stack control includes BOTH reactive counterspells AND proactive stack locks (Silence, Orim's Chant,
  // Grand Abolisher, Ranger-Captain of Eos, Rule of Law) so non-blue cEDH / Stax decks are scored fairly.
  const stackControl = hill(
    roles.counterspellUnits + 0.92 * roles.stackLockUnits,
    policy.curves.counterspellStack,
  );
  const instantSpeedScore = clamp01(roles.interactionInstantRatio / 0.78);
  // Active disruption breadth saturates at 3 distinct active axes (e.g. counterspell + spot-removal + stax/wipe/gy-hate)
  // so cEDH decks are not penalized for omitting slow sorcery board wipes.
  const axisBreadth = clamp01(roles.activeDisruptionAxes / 3.0);

  // Presence gate prevents 1-3 cheap interaction cards from scoring high on avgMV/instantRatio alone,
  // without double-damping 18-24 card cEDH interaction suites.
  const presenceGate = clamp01(roles.activeInteractionCount / 9.0);
  const efficiencyCore = 0.48 * interactionMvEfficiency + 0.52 * freeOneMvDensity;
  const timingAndStack = 0.45 * instantSpeedScore + 0.55 * stackControl;

  const interaction = clamp10(
    10 *
      (0.38 * efficiencyCore * presenceGate +
        0.24 * interactionVolume +
        0.26 * timingAndStack * presenceGate +
        0.12 * axisBreadth * presenceGate),
  );

  // =========================================================================
  // 4. RESILIENCE (0..10): Stack protection, true permanent protection,
  //    true recursion + nonland tutor rebuild, and structural/commander redundancy.
  // =========================================================================
  const stackProtScore = hill(roles.stackProtectionUnits, policy.curves.stackProtection);
  const permProtScore = hill(roles.permanentProtectionUnits, policy.curves.permanentProtection);
  // Elite stack protection (free counterspells/redirects/silence) covers both board & stack threats;
  // permanent protection is an alternative defense channel (for non-blue decks), never a penalty on blue cEDH.
  const activeDefense = clamp01(
    Math.max(stackProtScore, 0.74 * permProtScore) +
      0.14 * Math.min(stackProtScore, permProtScore),
  );

  const recoveryUnits = roles.trueRecursionUnits + roles.nonlandTutorRecoveryUnits;
  const trueRecoveryScore = hill(recoveryUnits, policy.curves.trueRecovery);

  // Low-MV commanders (0-2 MV) are dramatically easier to recast through commander tax than 5-7 MV commanders.
  const recastEase = clamp01((6.5 - roles.minCommanderMv) / 5.5);
  const planRedundancy = clamp01(
    Math.max(
      clocks.distinctWinFamilyCount >= 2 ? 0.72 + 0.14 * Math.min(2, clocks.distinctWinFamilyCount - 2) : 0,
      f.acceptedPlanPathCount >= 3 ? 0.55 : f.acceptedPlanPathCount === 2 ? 0.35 : 0.15,
    ),
  );
  const structuralRedundancy = clamp01(
    0.42 * f.commanderResilience + 0.28 * recastEase + 0.3 * planRedundancy,
  );

  const cmdFragility = clamp01(1 - f.commanderResilience);
  const mitigatedFragility = cmdFragility * (1 - 0.6 * activeDefense);
  const vulnerabilityMult = clamp01(1 - 0.3 * mitigatedFragility - 0.22 * f.antiSynergyExposure);

  const resilience = clamp10(
    10 * (0.46 * activeDefense + 0.3 * trueRecoveryScore + 0.24 * structuralRedundancy) * vulnerabilityMult,
  );

  // =========================================================================
  // 5. WIN CONDITION QUALITY (0..10): Primary win potency, mana-gated win speed,
  //    line redundancy & tutor folding, and stack escort protection.
  // =========================================================================
  // Command-zone infinite-mana/cheat/ETB outlet + dense tutors + fast mana forms a genuine high-tier win architecture
  // even when only a subset of lines appear as fixed-name Spellbook entries.
  const tutorFoldedEngineWin =
    roles.hasCommandZoneManaSinkOutlet || roles.hasCommandZoneEtbOutlet || roles.hasCommandZoneCheatEngine
      ? clamp01(
          0.32 * fastManaScore +
            0.34 * tutorScore +
            0.34 * Math.max(synergyEngineQuality, clocks.effectiveComboPotency, f.decisiveNonComboCloserScore),
        ) * (roles.hasCommandZoneManaSinkOutlet ? 0.96 : 0.84)
      : 0;
  const nonComboCloserPotency = clamp01(
    f.decisiveNonComboCloserScore * 0.86 +
      (roles.hasCommandZoneCheatEngine ? 0.1 : 0) +
      (hasGameEndOrLockEngine ? 0.12 : 0),
  );
  const engineWinPotency = clamp01(
    synergyEngineQuality * 0.72 +
      (roles.hasCommandZoneCheatEngine ? 0.12 : 0) +
      discoveredEngineWinBoost,
  );

  const primaryWinPotency = Math.max(
    clocks.effectiveComboPotency,
    tutorFoldedEngineWin,
    nonComboCloserPotency,
    engineWinPotency,
  );

  // Win speed: smooth combination of mana-gated combo clock and deployment clock
  const winSpeedScore = clamp01(
    Math.max(
      comboClockScore * (0.5 + 0.5 * primaryWinPotency),
      clamp01((8.0 - (clocks.earliestTurnFor5Mana ?? 7)) / 5.0) * primaryWinPotency * 0.88,
    ),
  );

  // Redundancy & tutor folding: multiple distinct lines, backup closers, or high tutor density folding the deck into its win lines
  const multiLineRedundancy =
    clocks.distinctWinFamilyCount >= 2
      ? clamp01(0.68 + 0.16 * Math.min(2, clocks.distinctWinFamilyCount - 2))
      : clocks.viableWinRouteCount >= 2
        ? 0.52
        : 0;
  const backupLineCross = Math.max(
    Math.min(clocks.effectiveComboPotency, f.decisiveNonComboCloserScore),
    Math.min(primaryWinPotency, synergyEngineQuality * 0.85),
    multiLineRedundancy * primaryWinPotency,
  );
  const tutorFolding = tutorScore * (0.4 + 0.6 * primaryWinPotency);
  const redundancyAndFolding = clamp01(0.48 * backupLineCross + 0.52 * tutorFolding);

  // Escort protection: winning through interaction with free/cheap stack protection
  const winEscort = stackProtScore * (0.35 + 0.65 * primaryWinPotency);

  const winConditionQuality = clamp10(
    10 *
      (0.42 * primaryWinPotency +
        0.24 * winSpeedScore +
        0.21 * redundancyAndFolding +
        0.13 * winEscort),
  );

  // =========================================================================
  // 6. RESOURCE PRESSURE (0..10): Fast + sustained mana pressure, repeatable &
  //    command-zone card advantage snowball, and low-curve conversion velocity.
  // =========================================================================
  const manaPressure = clamp01(
    0.5 * fastManaScore + 0.32 * sustainedRampScore + 0.18 * manaAccelerationIndex,
  );
  const cardAdvantageSnowball = clamp01(
    Math.max(
      0.48 * repeatableDrawScore + 0.3 * netDrawScore + 0.22 * cmdEngineScore,
      0.45 * oppEngineScore + 0.32 * Math.max(cmdEngineScore, tutorScore) + 0.23 * repeatableDrawScore,
    ),
  );
  const conversionVelocity = clamp01(
    Math.max(
      Math.pow(synergyEngineQuality, 1.15),
      0.45 * tutorScore + 0.38 * earlySpellScore + 0.17 * filteringScore,
    ),
  );

  const resourcePressure = clamp10(
    10 *
      (0.36 * manaPressure +
        0.34 * cardAdvantageSnowball +
        0.3 * conversionVelocity),
  );

  const dimensions: PowerEstimateV2["dimensions"] = {
    speed: round2(speed),
    consistency: round2(consistency),
    interaction: round2(interaction),
    resilience: round2(resilience),
    winConditionQuality: round2(winConditionQuality),
    resourcePressure: round2(resourcePressure),
  };

  // =========================================================================
  // NONLINEAR DUAL-ARCHETYPE AGGREGATION (zero cardScoreBaselineWeight!)
  // =========================================================================
  const w = policy.dimensionWeights;
  const agg = policy.aggregation;
  const arithmetic =
    dimensions.speed * w.speed +
    dimensions.consistency * w.consistency +
    dimensions.interaction * w.interaction +
    dimensions.resilience * w.resilience +
    dimensions.winConditionQuality * w.winConditionQuality +
    dimensions.resourcePressure * w.resourcePressure;

  const p = agg.powerMeanP;
  const powerMean =
    Math.pow(
      Math.pow(dimensions.speed / 10, p) * w.speed +
        Math.pow(dimensions.consistency / 10, p) * w.consistency +
        Math.pow(dimensions.interaction / 10, p) * w.interaction +
        Math.pow(dimensions.resilience / 10, p) * w.resilience +
        Math.pow(dimensions.winConditionQuality / 10, p) * w.winConditionQuality +
        Math.pow(dimensions.resourcePressure / 10, p) * w.resourcePressure,
      1 / p,
    ) * 10;

  // Dual-archetype coupling: rewards BOTH proactive Speed x WinCon AND reactive Control (Interaction x max(WinCon, ResPress))
  const speedWinCoupling =
    Math.sqrt((dimensions.speed / 10) * (dimensions.winConditionQuality / 10)) * 10;
  const controlCoupling =
    agg.controlCouplingScale *
    Math.sqrt(
      (dimensions.interaction / 10) *
        (Math.max(dimensions.winConditionQuality, dimensions.resourcePressure) / 10),
    ) *
    10;
  const archetypeCoupling = Math.max(speedWinCoupling, controlCoupling);

  const preStretchComposite = clamp10(
    agg.arithmeticWeight * arithmetic +
      agg.powerMeanWeight * powerMean +
      agg.archetypeCouplingWeight * archetypeCoupling,
  );
  const stretched =
    smoothContrast(preStretchComposite / 10, agg.contrastAlpha, agg.contrastGamma) * 10;
  const pointEstimate = round2(stretched);

  const envelope = computeStructuralIntervalV2({
    pointEstimate,
    dimensions,
    structuralComposite: round2(stretched),
    cardScoreBaseline10: null,
    featureVector,
    ledger,
    context: { basic, advanced, feasibility },
    policy: policy.structuralInterval,
  });

  const powerEstimate = powerEstimateV2Schema.parse({
    schemaVersion: "PowerEstimateV2@1",
    nodeVersion: R41_POWER_V3_VERSION,
    policyVersion: policy.version,
    calibrationStatus: "uncalibrated",
    mode: "pure-structural",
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
      structuralComposite: round2(stretched),
      cardScoreBaselineWeightApplied: 0,
      cardScoreBaseline10: null,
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

  return {
    powerEstimate,
    diagnostic: {
      horizon,
      roles,
      clocks,
      subFactors: {
        speed: {
          curveVelocity: round4(curveVelocity),
          fastBurstComponent: round4(fastBurstComponent),
          effectiveClock: round4(effectiveClock),
          tempoScore: round4(tempoScore),
          cmdTempoBonus: round4(cmdTempoBonus),
        },
        consistency: {
          manaReliability: round4(manaReliability),
          tutorScore: round4(tutorScore),
          drawAndSelection: round4(drawAndSelection),
          planCohesion: round4(planCohesion),
        },
        interaction: {
          efficiencyCore: round4(efficiencyCore),
          interactionVolume: round4(interactionVolume),
          timingAndStack: round4(timingAndStack),
          axisBreadth: round4(axisBreadth),
          effAvgMv: roles.interactionEffectiveAvgMv,
        },
        resilience: {
          activeDefense: round4(activeDefense),
          trueRecoveryScore: round4(trueRecoveryScore),
          structuralRedundancy: round4(structuralRedundancy),
          vulnerabilityMult: round4(vulnerabilityMult),
        },
        winConditionQuality: {
          primaryWinPotency: round4(primaryWinPotency),
          winSpeedScore: round4(winSpeedScore),
          redundancyAndFolding: round4(redundancyAndFolding),
          winEscort: round4(winEscort),
        },
        resourcePressure: {
          manaPressure: round4(manaPressure),
          cardAdvantageSnowball: round4(cardAdvantageSnowball),
          conversionVelocity: round4(conversionVelocity),
        },
      },
      aggregation: {
        arithmetic: round4(arithmetic),
        powerMean: round4(powerMean),
        speedWinCoupling: round4(speedWinCoupling),
        controlCoupling: round4(controlCoupling),
        archetypeCoupling: round4(archetypeCoupling),
        preStretchComposite: round4(preStretchComposite),
        finalScore: pointEstimate,
      },
    },
  };
}
