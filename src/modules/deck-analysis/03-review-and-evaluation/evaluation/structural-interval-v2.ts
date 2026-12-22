import type { RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../01-basic-analysis/basic-v2";
import type { AdvancedAnalysisHandoffV4 } from "../../02-advanced-analysis/workflow-v2";
import type {
  DeckFeatureVectorV2,
  FinalLedgerV2,
  JointFeasibilityReport,
  PowerEstimateV2,
  PowerRangeDrivers,
  StructuralIntervalBreakdown,
  StructuralIntervalPolicyV1,
} from "../contracts";

export const STRUCTURAL_INTERVAL_POLICY_VERSION = "StructuralPerformanceEnvelope@1" as const;

export const DEFAULT_STRUCTURAL_INTERVAL_POLICY_V1: StructuralIntervalPolicyV1 = {
  version: STRUCTURAL_INTERVAL_POLICY_VERSION,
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
};

export type StructuralIntervalContext = {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffV4;
  feasibility: JointFeasibilityReport;
};

export type StructuralIntervalComputation = {
  low: number;
  high: number;
  halfWidth: number;
  upsideMargin: number;
  downsideMargin: number;
  rangeDrivers: PowerRangeDrivers;
  internalBreakdown: StructuralIntervalBreakdown;
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function assertBoundedScore(name: string, value: number): void {
  if (!Number.isFinite(value) || value < 0 || value > 10) {
    throw new Error(
      `StructuralInterval@${STRUCTURAL_INTERVAL_POLICY_VERSION} invalid ${name}: ${value}.`,
    );
  }
}

type UpsideChannelCode = PowerRangeDrivers["upside"][number]["code"];
type DownsideChannelCode = PowerRangeDrivers["downside"][number]["code"];

const UPSIDE_SUMMARIES: Record<UpsideChannelCode, string> = {
  "fast-mana-clock-burst":
    "Explosive early mana acceleration or fast opening draws can advance the deck's clock ahead of its typical pace.",
  "lethality-ceiling-headroom":
    "High closing lethality gives strong opening sequences meaningful upside when key finishers or combo pieces align early.",
  "uncontested-engine-snowball":
    "If its value and synergy engines stick uncontested, resource accumulation can snowball well above an average game.",
  "modest-upside":
    "Upside above typical performance is modest and comes mainly from smooth curve draws rather than explosive high-roll bursts.",
};

const DOWNSIDE_SUMMARIES: Record<DownsideChannelCode, string> = {
  "mana-and-execution-friction":
    "Opening mana pressure, color demands, tapped lands, or internal sequencing friction can stall early development.",
  "commander-single-point-dependence":
    "Heavy reliance on the commander without equally reliable independent backups creates real vulnerability to early removal.",
  "external-hate-and-bottleneck":
    "Concentration around graveyard reliance or narrow shared combo bottlenecks increases exposure to targeted hate pieces.",
  "defense-and-recovery-deficit":
    "Limited defensive protection, interaction breadth, or rebuild tools reduce recovery margin when opponents disrupt the board.",
  "modest-downside":
    "Downside risk is relatively contained by balanced mana, defensive interaction, or redundant game-plan options.",
};

/**
 * Gap-aware deterministic driver selector:
 * - If the leading channel stays below minPrimaryScore, emit a single calm fallback driver.
 * - Always include the leading channel when >= minPrimaryScore.
 * - Include 2nd/3rd channels only when they remain genuinely significant AND close to the leading channel
 *   (so a dominant single bottleneck is shown cleanly on its own, while close multi-factor decks surface 2-3 drivers).
 */
export function selectGapAwareDrivers<TCode extends string>(
  ranked: ReadonlyArray<{ code: TCode; score: number }>,
  selection: StructuralIntervalPolicyV1["driverSelection"],
  fallbackCode: TCode,
): TCode[] {
  const sorted = [...ranked].sort((a, b) => b.score - a.score || a.code.localeCompare(b.code));
  if (sorted.length === 0 || sorted[0].score < selection.minPrimaryScore) {
    return [fallbackCode];
  }
  const top = sorted[0];
  const picked: TCode[] = [top.code];
  for (let i = 1; i < sorted.length && picked.length < selection.maxDrivers; i += 1) {
    const candidate = sorted[i];
    if (
      candidate.score >= selection.minSecondaryScore &&
      top.score - candidate.score <= selection.maxGapFromTop &&
      candidate.score >= top.score * selection.minRatioToTop
    ) {
      picked.push(candidate.code);
    }
  }
  return picked;
}

/**
 * Compute anchored asymmetric structural performance interval (v2.3 model) from existing M1-M3 deterministic signals.
 * Zero LLM calls, zero Monte Carlo simulation, and zero player-facing exposure of internal weights or card scores.
 */
export function computeStructuralIntervalV2(params: {
  pointEstimate: number;
  dimensions: PowerEstimateV2["dimensions"];
  structuralComposite: number;
  cardScoreBaseline10: number | null;
  featureVector: DeckFeatureVectorV2;
  ledger: FinalLedgerV2;
  context: StructuralIntervalContext;
  policy?: StructuralIntervalPolicyV1;
}): StructuralIntervalComputation {
  const {
    pointEstimate,
    dimensions,
    structuralComposite,
    cardScoreBaseline10,
    featureVector,
    ledger,
    context,
  } = params;
  const policy = params.policy ?? DEFAULT_STRUCTURAL_INTERVAL_POLICY_V1;

  assertBoundedScore("pointEstimate", pointEstimate);
  assertBoundedScore("dimensions.speed", dimensions.speed);
  assertBoundedScore("dimensions.consistency", dimensions.consistency);
  assertBoundedScore("dimensions.interaction", dimensions.interaction);
  assertBoundedScore("dimensions.resilience", dimensions.resilience);
  assertBoundedScore("dimensions.winConditionQuality", dimensions.winConditionQuality);
  assertBoundedScore("dimensions.resourcePressure", dimensions.resourcePressure);
  assertBoundedScore("structuralComposite", structuralComposite);
  if (cardScoreBaseline10 !== null) {
    assertBoundedScore("cardScoreBaseline10", cardScoreBaseline10);
  }

  const { basic, advanced, feasibility } = context;
  const f = featureVector.features;
  const cmdIds = new Set(basic.snapshot.commanders.map((c) => c.oracleId));

  // Accepted, active, zone-satisfied game-plan paths
  const acceptedPaths = ledger.finalPlan.paths.filter((p) => p.verdict === "accepted");
  const usablePaths = acceptedPaths.flatMap((p) => {
    const pf = feasibility.pathFeasibilities.find((r) => r.targetId === p.claimId);
    const measured = featureVector.readinessConsumption?.plans.find(
      (row) => row.claimId === p.claimId,
    );
    if (measured)
      return [
        {
          dep: p.commanderDependence,
          zones: p.requiredZones,
          early: null,
          typ: measured.referenceTurn,
          t7: measured.availabilityScore,
        },
      ];
    if (!pf || pf.status === "inactive" || !pf.zoneSupplySatisfied) return [];
    return [
      {
        dep: p.commanderDependence,
        zones: p.requiredZones,
        early: pf.earliestViableTurn,
        typ: pf.typicalViableTurn,
        t7: pf.turn7JointProbability,
      },
    ];
  });

  const bestT7 = Math.max(0, ...usablePaths.map((p) => p.t7));
  const bestIndepT7 = Math.max(
    0,
    ...usablePaths.filter((p) => p.dep !== "required").map((p) => p.t7),
  );
  const routeGap = usablePaths.length > 0 ? Math.max(0, bestT7 - bestIndepT7) : 0;

  const gyPaths = usablePaths.filter((p) => p.zones.includes("graveyard"));
  const gyShare = usablePaths.length > 0 ? gyPaths.length / usablePaths.length : 0;
  const bestNoGyT7 = Math.max(
    0,
    ...usablePaths.filter((p) => !p.zones.includes("graveyard")).map((p) => p.t7),
  );
  const gyGap = usablePaths.length > 0 ? Math.max(0, bestT7 - bestNoGyT7) : 0;
  const gyRelLoss = bestT7 > 0.05 ? clamp01(gyGap / bestT7) : 0;

  // Deterministic M2 graveyard/death mechanism gate to filter loose S-24 graveyard zone tags
  const famCounts: Record<string, number> = {};
  let totalSyn = 0;
  for (const g of advanced.mechanisms.equivalenceGroups) {
    if (g.polarity !== "synergy") continue;
    famCounts[g.family] = (famCounts[g.family] ?? 0) + g.relationCount;
    totalSyn += g.relationCount;
  }
  const gyMechCount =
    (famCounts["zone-supply"] ?? 0) +
    (famCounts["dies-trigger"] ?? 0) +
    (famCounts["shared-graveyard-card"] ?? 0) +
    0.5 * (famCounts["token-to-sacrifice"] ?? 0);
  const gyMechShare = totalSyn > 0 ? gyMechCount / totalSyn : 0;
  const gyMechanismGate = clamp01(
    0.15 + 0.85 * Math.max(clamp01(gyMechCount / 35), clamp01(gyMechShare / 0.08)),
  );

  // Strict explosive fast-mana filter (excludes interaction counterspells/board wipes like Mana Drain / Culling Ritual)
  const interactionOracles = new Set(
    basic.capabilityFeatures.roles
      .filter((r) => r.role === "interaction" && r.status === "confirmed")
      .map((r) => r.oracleId),
  );
  const explosiveFastManaCount = basic.capabilityFeatures.manaProducers
    .filter(
      (p) =>
        (p.manaValue === 0 && p.netManaAmount >= 1) ||
        (p.manaValue <= 1 && p.netManaAmount >= 2) ||
        (p.consumesSource &&
          p.manaValue <= 3 &&
          p.netManaAmount >= 2 &&
          !interactionOracles.has(p.oracleId)),
    )
    .reduce((sum, p) => sum + p.quantity, 0);

  const weightedFast = feasibility.manaScrewProfile?.weightedFastManaSources ?? 0;
  const closerMax = Math.max(f.effectiveComboPressure, f.decisiveNonComboCloserScore * 0.9);

  // ==================== UPSIDE CHANNELS ====================
  const fastSpike =
    0.65 * (1 - Math.exp(-explosiveFastManaCount / 4.0)) +
    0.35 * (1 - Math.exp(-weightedFast / 4.5));

  const wEarly = featureVector.readinessConsumption
    ? null
    : (feasibility.deckWinLineReachability?.earliestAnyWinLineTurn ?? f.bestComboEarliestTurn);
  const wTyp = featureVector.readinessConsumption
    ? featureVector.readinessConsumption.comboReferenceTurn
    : (feasibility.deckWinLineReachability?.typicalAnyWinLineTurn ?? f.bestComboTypicalTurn);
  const eEarly = featureVector.readinessConsumption
    ? null
    : (feasibility.deckWinLineReachability?.earliestAnyEngineTurn ?? null);
  const eTyp = featureVector.readinessConsumption
    ? null
    : (feasibility.deckWinLineReachability?.typicalAnyEngineTurn ?? null);
  const pEarlies = usablePaths.map((p) => p.early).filter((x): x is number => x !== null);
  const pEarly = pEarlies.length > 0 ? Math.min(...pEarlies) : null;
  const pTyp = featureVector.readinessConsumption
    ? featureVector.readinessConsumption.planReferenceTurn
    : f.bestPlanTypicalTurn;

  const comboClockJump =
    wEarly !== null
      ? clamp01(((wTyp ?? 11) - wEarly) / 3.5) * (0.45 + 0.55 * clamp01((10 - wEarly) / 6))
      : eEarly !== null
        ? 0.6 * clamp01(((eTyp ?? 11) - eEarly) / 3.5)
        : 0;
  const planClockJump =
    pEarly !== null ? clamp01(((pTyp ?? 11) - pEarly) / 4.0) * (0.3 + 0.7 * closerMax) : 0;
  const clockJump = Math.max(comboClockJump, 0.75 * planClockJump);
  const fastBurst = clamp01(0.55 * fastSpike + 0.45 * clockJump);

  const lethality = Math.sqrt((dimensions.speed / 10) * (dimensions.winConditionQuality / 10));
  const ceilingBase = 0.5 * lethality + 0.5 * closerMax;
  const headroom = 0.55 + 0.45 * (1 - dimensions.consistency / 10);
  const lethalityCeiling = clamp01(ceilingBase * headroom);

  const engineCore =
    0.48 * (dimensions.resourcePressure / 10) +
    0.37 * f.synergyCoreStrength +
    0.15 * clamp01((f.effectiveDrawEngineUnits ?? f.repeatableDrawEntities) / 8);
  const excessEngine = clamp01((engineCore - 0.38) / 0.5);
  const engineSnowball = clamp01(
    0.72 * excessEngine * (0.45 + 0.55 * Math.max(closerMax, dimensions.winConditionQuality / 10)),
  );

  const uWeightedAvg = 0.42 * fastBurst + 0.4 * lethalityCeiling + 0.18 * engineSnowball;
  const uPeak = Math.max(fastBurst, lethalityCeiling, engineSnowball);
  const upsideNorm = clamp01(policy.meanWeight * uWeightedAvg + policy.peakWeight * uPeak);
  const upsideRawPts = upsideNorm * policy.maxUpsidePoints;

  // ==================== DOWNSIDE CHANNELS ====================
  const effScrew = feasibility.manaScrewProfile?.effectiveScrewRisk ?? 0;
  const unkeep = feasibility.manaScrewProfile?.mulliganAdjustedUnkeepableProb ?? 0;
  const screwTerm = clamp01(effScrew / 0.1);
  const unkeepTerm = clamp01((unkeep - 0.02) / 0.1);
  const curveColorGap =
    0.45 * (1 - f.curveManaReadiness) +
    0.35 * (1 - f.manaColorStability) +
    0.2 * clamp01(f.tappedLandShare / 0.4);
  const selfFriction = clamp01(f.antiSynergyExposure / 0.4);
  const executionRaw = clamp01(
    0.32 * screwTerm + 0.22 * unkeepTerm + 0.34 * curveColorGap + 0.12 * selfFriction,
  );

  const relRouteGap = bestT7 > 0.1 ? clamp01(routeGap / bestT7) : 0;
  const backupExposure = clamp01(0.5 * clamp01(routeGap / 0.25) + 0.5 * relRouteGap);
  const hubDependence =
    0.55 * clamp01(feasibility.commanderFragilityOverall / 0.4) +
    0.45 * clamp01(f.commanderSynergyShare / 0.4);
  const strongBackupDiscount = 1 - 0.35 * clamp01(bestIndepT7 / 0.65) * (1 - relRouteGap);
  const commanderRaw = clamp01(0.5 * hubDependence * strongBackupDiscount + 0.5 * backupExposure);

  const gyExposureRaw =
    usablePaths.length > 0
      ? 0.85 * clamp01(0.55 * (gyShare * gyRelLoss) + 0.45 * clamp01(gyGap / 0.55))
      : 0;
  const gyExposure = gyExposureRaw * gyMechanismGate;

  const reach = feasibility.deckWinLineReachability;
  let maxNonCommanderFamilyShare = 0;
  if (reach && reach.families.length > 0) {
    const counts = new Map<string, number>();
    for (const fam of reach.families) {
      for (const oid of new Set(fam.coreOracleIds)) {
        if (cmdIds.has(oid)) continue;
        counts.set(oid, (counts.get(oid) ?? 0) + 1);
      }
    }
    const maxCnt = counts.size > 0 ? Math.max(...counts.values()) : 0;
    maxNonCommanderFamilyShare = maxCnt / reach.families.length;
  }
  const comboBottleneck =
    f.effectiveComboPressure * clamp01((maxNonCommanderFamilyShare - 0.35) / 0.65);
  const externalHateRaw = clamp01(
    Math.max(gyExposure, 0.7 * comboBottleneck) + 0.15 * Math.min(gyExposure, comboBottleneck),
  );

  const resDeficit = 1 - dimensions.resilience / 10;
  const defDeficit =
    1 -
    (0.45 * f.protectionCounterDensity +
      0.35 * f.interactionEfficiency +
      0.2 * clamp01((f.recoveryEfficiencyFactor ?? 0.9) / 1.25));
  const defenseDeficit = clamp01(0.5 * resDeficit + 0.5 * defDeficit);

  // Defense & internal goodstuff cushion (attenuates opponent disruption; barely cushions opening mana screw)
  const defShield = clamp01(
    0.55 * (dimensions.resilience / 10) +
      0.45 * (dimensions.interaction / 10) * f.interactionSubRoleBreadth,
  );
  const goodstuffFloor =
    cardScoreBaseline10 !== null ? clamp01((cardScoreBaseline10 - structuralComposite) / 3.0) : 0;
  const disruptionMultiplier = 1 - 0.25 * defShield - 0.12 * goodstuffFloor;

  const executionStability = executionRaw * (1 - 0.08 * goodstuffFloor);
  const commanderDependence = commanderRaw * disruptionMultiplier;
  const externalHate = externalHateRaw * disruptionMultiplier;

  const dWeightedAvg =
    0.3 * executionStability +
    0.28 * commanderDependence +
    0.22 * externalHate +
    0.2 * defenseDeficit;
  const dPeak = Math.max(executionStability, commanderDependence, externalHate, defenseDeficit);
  const downsideNorm = clamp01(policy.meanWeight * dWeightedAvg + policy.peakWeight * dPeak);
  const downsideRawPts = downsideNorm * policy.maxDownsidePoints;

  const low = round2(Math.max(0, pointEstimate - downsideRawPts));
  const high = round2(Math.min(10, pointEstimate + upsideRawPts));
  const upsideMargin = round2(Math.max(0, high - pointEstimate));
  const downsideMargin = round2(Math.max(0, pointEstimate - low));
  const halfWidth = round2((high - low) / 2);

  const upsideCodes = selectGapAwareDrivers<UpsideChannelCode>(
    [
      { code: "fast-mana-clock-burst", score: fastBurst },
      { code: "lethality-ceiling-headroom", score: lethalityCeiling },
      { code: "uncontested-engine-snowball", score: engineSnowball },
    ],
    policy.driverSelection,
    "modest-upside",
  );
  const downsideCodes = selectGapAwareDrivers<DownsideChannelCode>(
    [
      { code: "mana-and-execution-friction", score: executionStability },
      { code: "commander-single-point-dependence", score: commanderDependence },
      { code: "external-hate-and-bottleneck", score: externalHate },
      { code: "defense-and-recovery-deficit", score: defenseDeficit },
    ],
    policy.driverSelection,
    "modest-downside",
  );

  const rangeDrivers: PowerRangeDrivers = {
    framing: "structural-performance-envelope",
    upside: upsideCodes.map((code) => ({ code, summary: UPSIDE_SUMMARIES[code] })),
    downside: downsideCodes.map((code) => ({ code, summary: DOWNSIDE_SUMMARIES[code] })),
  };

  const internalBreakdown: StructuralIntervalBreakdown = {
    policyVersion: policy.version,
    upsideChannels: {
      fastBurst: round4(fastBurst),
      lethalityCeiling: round4(lethalityCeiling),
      engineSnowball: round4(engineSnowball),
    },
    downsideChannels: {
      executionStability: round4(executionStability),
      commanderDependence: round4(commanderDependence),
      externalHate: round4(externalHate),
      defenseDeficit: round4(defenseDeficit),
    },
    disruptionMultiplier: round4(disruptionMultiplier),
    goodstuffFloor: round4(goodstuffFloor),
    gyMechanismGate: round4(gyMechanismGate),
    explosiveFastManaCount,
    maxNonCommanderFamilyShare: round4(maxNonCommanderFamilyShare),
    upsideMargin,
    downsideMargin,
  };

  return {
    low,
    high,
    halfWidth,
    upsideMargin,
    downsideMargin,
    rangeDrivers,
    internalBreakdown,
  };
}
