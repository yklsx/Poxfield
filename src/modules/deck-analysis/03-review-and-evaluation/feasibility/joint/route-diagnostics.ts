import { type RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../../01-basic-analysis/basic-v2";
import { getEffectiveCastableCost } from "../../../01-basic-analysis/mana-v2";
import { computeSelectionQualityMultiplier } from "../../../01-basic-analysis/roles/role-taxonomy-v3";
import { assertWorkflowNumericRoleEvaluation } from "../../../01-basic-analysis/roles/provisional-role-evaluation";
import { type ComboPrerequisiteBucket } from "../../../02-advanced-analysis/combos/combo-v2";
import { type AdvancedAnalysisHandoffV4 } from "../../../02-advanced-analysis/workflow-v2";
import { boundDependentAccessUnion } from "../../kernel/slot-acquisition";
import { summarizeRoleEffectiveness } from "../../roles/role-effectiveness";
import {
  consumeWorkflowNumericRoles,
  type WorkflowNumericRoles,
} from "../../roles/numeric-role-consumption";
import {
  type ComboDisposition,
  type ComboOutletCategory,
  type FeasibilityPolicy,
  type FinalLedgerV2,
  type ManaScrewProfile,
  type RouteFeasibility,
  type StructuralDiagnostic,
} from "../../contracts";
import { hypergeometricAtLeast } from "@/lib/tier0/mana";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  clamp01,
  round4,
  calculateRoleAwareAcquisition,
  calculateRouteSlotsAcquisition,
  tryFiniteCrossCheck,
  expectedManaAtTurn,
  estimateManaPaymentProbability,
  evaluateCommanderTaxImpact,
  buildSlotsForRoute,
} from "./slot-probability";
import {
  type PileTutorProfile,
  evaluatePileTutorAssemblyAtTurn,
  antiSynergyClusterHash,
  getRejectedAntiClusterHashes,
  computeLibraryZoneStayFactor,
  deckHasLibraryReturner,
} from "./combo-requirements";

export function evaluateSingleRoute(params: {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffV4;
  policy: FeasibilityPolicy;
  rejectedAntiClusterHashes: ReadonlySet<string>;
  targetId: string;
  targetKind: "plan-path" | "combo-route";
  active: boolean;
  computeConditionalTimelineWhenInactive?: boolean;
  comboDispositionHint?: ComboDisposition;
  outletCategory?: ComboOutletCategory;
  prerequisiteBucket?: ComboPrerequisiteBucket;
  unresolvedGaps?: string[];
  resolutionNote?: string | null;
  slotOracleIds: string[];
  libraryZoneOracleIds?: string[];
  optionalLibraryStackerOracleIds?: string[];
  templatePools?: Array<{ templateId: number; matchedOracleIds: string[] }>;
  manaThreshold: number;
  fullDeploymentMana?: number;
  battlefieldSumMv?: number;
  maxBattlefieldMv?: number;
  explicitTurnMana?: number;
  helperPayoffOracleIds?: string[];
  helperPayoffTier?: "win-payoff" | "value-payoff" | "minor-payoff" | "none";
  requiredZones: string[];
  commanderDependence: "required" | "helps" | "independent";
  declaredEarliestTurn?: number | null;
  extraDrawPerTurn: number;
  graveyardSupplied: boolean;
  pileTutors?: readonly PileTutorProfile[];
}): RouteFeasibility {
  const {
    basic,
    advanced,
    policy,
    rejectedAntiClusterHashes,
    targetId,
    targetKind,
    active,
    computeConditionalTimelineWhenInactive = false,
    comboDispositionHint,
    outletCategory,
    prerequisiteBucket,
    unresolvedGaps = [],
    resolutionNote = null,
    slotOracleIds,
    libraryZoneOracleIds = [],
    optionalLibraryStackerOracleIds = [],
    templatePools = [],
    manaThreshold,
    fullDeploymentMana,
    battlefieldSumMv = 0,
    maxBattlefieldMv = 0,
    explicitTurnMana = 0,
    helperPayoffOracleIds,
    helperPayoffTier,
    requiredZones,
    commanderDependence,
    declaredEarliestTurn = null,
    extraDrawPerTurn,
    graveyardSupplied,
    pileTutors = [],
  } = params;

  const librarySize = Math.max(1, 100 - basic.snapshot.commanders.length);
  const uniqueSlots = [...new Set(slotOracleIds)].sort((a, b) => a.localeCompare(b));
  const libraryZoneSet = new Set(libraryZoneOracleIds);
  const optionalStackerSet = new Set(optionalLibraryStackerOracleIds);
  const drawSlotOracleIds = uniqueSlots.filter(
    (id) => !libraryZoneSet.has(id) && !optionalStackerSet.has(id),
  );
  const castableColorSlots = drawSlotOracleIds.length > 0 ? drawSlotOracleIds : uniqueSlots;
  const hasLibReturner = libraryZoneSet.size > 0 ? deckHasLibraryReturner(basic) : false;
  const slotSet = new Set(uniqueSlots);
  const blockingFactors: string[] = [];

  if (!active) {
    if (comboDispositionHint === "unresolved-condition") {
      blockingFactors.push(
        resolutionNote ??
          "Unresolved external or opponent-dependent prerequisite cannot be proven from the 100-card decklist alone.",
      );
    } else if (comboDispositionHint === "rules-rejected") {
      blockingFactors.push("Rejected during rules and consistency audit.");
    } else {
      blockingFactors.push("Route is inactive after review.");
    }
  }

  const requiresGraveyard = requiredZones.includes("graveyard");
  const zoneSupplySatisfied = !requiresGraveyard || graveyardSupplied;
  if (!zoneSupplySatisfied) {
    blockingFactors.push(
      "Route requires graveyard access without sufficient deterministic graveyard supply.",
    );
  }

  const activeAntiRelations = advanced.mechanisms.relations.filter(
    (r) =>
      r.polarity === "anti-synergy" &&
      !rejectedAntiClusterHashes.has(antiSynergyClusterHash(r.family, r.from.oracleId)),
  );
  // Count unique anti-synergy source cards (never multiply 2 wipes x 4 creatures into 8 hits).
  // For same-turn combo routes that deploy and win without requiring creatures to sit exposed across turns
  // (battlefieldSumMv === 0), your own sorcery-speed board wipes do not disrupt the combo turn.
  const uniqueStaxSources = new Set(
    activeAntiRelations
      .filter(
        (r) =>
          r.family === "stax-self-conflict" &&
          (slotSet.has(r.from.oracleId) || slotSet.has(r.to.oracleId)),
      )
      .map((r) => r.from.oracleId),
  );
  const uniqueWipeSources =
    targetKind === "combo-route" && battlefieldSumMv === 0
      ? new Set<string>()
      : new Set(
          activeAntiRelations
            .filter(
              (r) =>
                r.family === "symmetric-wipe-exposure" &&
                (slotSet.has(r.from.oracleId) || slotSet.has(r.to.oracleId)),
            )
            .map((r) => r.from.oracleId),
        );
  const staxHits = uniqueStaxSources.size;
  const wipeHits = uniqueWipeSources.size;

  if (staxHits > 0) {
    blockingFactors.push(`Route participates in ${staxHits} active stax self-conflict edge(s).`);
  }
  if (wipeHits > 0) {
    blockingFactors.push(
      `Route exposes participants to ${wipeHits} active symmetric wipe edge(s).`,
    );
  }

  const zoneTimingFactorBase = clamp01(
    (zoneSupplySatisfied ? 1 : policy.zoneSupplyUnmetFactor) *
      Math.max(
        0.25,
        1 -
          staxHits * policy.staxConflictPenaltyPerHit -
          wipeHits * policy.wipeExposurePenaltyPerHit,
      ),
  );

  const shouldEvaluateTimeline = active || computeConditionalTimelineWhenInactive;
  const timeline: RouteFeasibility["timeline"] = [];
  let earliestViableTurn: number | null = null;
  let typicalViableTurn: number | null = null;
  let manaCapableTurn: number | null = null;
  let fullDeploymentTurn: number | null = null;
  const effectiveFullMana = fullDeploymentMana ?? manaThreshold;

  for (let turn = 1; turn <= policy.maxTurnHorizon; turn += 1) {
    const draws = Math.min(
      librarySize,
      Math.round(policy.openingHandSize + (turn - 1) + Math.max(0, turn - 2) * extraDrawPerTurn),
    );
    const slots = buildSlotsForRoute(
      basic,
      advanced,
      drawSlotOracleIds,
      targetKind,
      turn,
      policy.openingHandSize,
      templatePools,
    );
    const mainboardSlots = slots.filter((s) => !s.inCommandZone);

    const accessBounds =
      shouldEvaluateTimeline && basic.schemaVersion === "BasicAnalysisHandoff@9"
        ? calculateRoleAwareAcquisition(
            basic,
            librarySize,
            draws,
            mainboardSlots,
            policy.tutorAccessDiscount,
          )
        : null;
    const naturalAcq = shouldEvaluateTimeline
      ? (accessBounds?.estimate ??
        calculateRouteSlotsAcquisition(
          librarySize,
          draws,
          mainboardSlots,
          policy.tutorAccessDiscount,
          basic,
        ))
      : 0;
    const pileAcq =
      shouldEvaluateTimeline &&
      targetKind === "combo-route" &&
      pileTutors.length > 0 &&
      mainboardSlots.length > 0
        ? evaluatePileTutorAssemblyAtTurn({
            basic,
            pileTutors,
            mainboardSlots,
            allRouteOracleIds: drawSlotOracleIds,
            requiredZones,
            librarySize,
            draws,
            turn,
            policy,
          }).pileAssemblyProb
        : 0;
    const rawAcquisition =
      basic.schemaVersion === "BasicAnalysisHandoff@9"
        ? boundDependentAccessUnion(naturalAcq, pileAcq).estimate
        : clamp01(1 - (1 - naturalAcq) * (1 - pileAcq));
    const libStayFactor = shouldEvaluateTimeline
      ? computeLibraryZoneStayFactor({
          librarySize,
          draws,
          libraryZoneCount: libraryZoneSet.size,
          hasLibraryReturner: hasLibReturner,
        })
      : 0;
    const acquisitionProbability = clamp01(rawAcquisition * libStayFactor);
    const manaProbability = shouldEvaluateTimeline
      ? estimateManaPaymentProbability(
          basic,
          castableColorSlots,
          manaThreshold,
          turn,
          policy.openingHandSize,
          targetKind === "plan-path",
        )
      : 0;
    // Respect declared multi-turn scenario setup horizons for plan-paths (e.g. assembling 9-10 Gates for Maze's End
    // or accumulating graveyard/board density): turns earlier than declaredEarliestTurn are damped smoothly.
    const setupHorizonFactor =
      targetKind === "plan-path" &&
      declaredEarliestTurn &&
      declaredEarliestTurn > 1 &&
      turn < declaredEarliestTurn
        ? clamp01(Math.pow(turn / declaredEarliestTurn, 2.5))
        : 1;
    const zoneTimingFactor = shouldEvaluateTimeline
      ? clamp01(zoneTimingFactorBase * setupHorizonFactor)
      : 0;
    const jointProbability = clamp01(acquisitionProbability * manaProbability * zoneTimingFactor);

    if (
      shouldEvaluateTimeline &&
      earliestViableTurn === null &&
      jointProbability >= policy.earlySuccessThreshold
    ) {
      earliestViableTurn = turn;
    }
    if (
      shouldEvaluateTimeline &&
      typicalViableTurn === null &&
      jointProbability >= policy.typicalSuccessThreshold
    ) {
      typicalViableTurn = turn;
    }
    if (
      shouldEvaluateTimeline &&
      targetKind === "combo-route" &&
      manaCapableTurn === null &&
      manaProbability >= 0.45 &&
      jointProbability >= 0.02
    ) {
      manaCapableTurn = turn;
    }
    if (
      shouldEvaluateTimeline &&
      targetKind === "combo-route" &&
      fullDeploymentTurn === null &&
      (jointProbability >= 0.02 || acquisitionProbability >= 0.08)
    ) {
      const singleTurnFullProb = estimateManaPaymentProbability(
        basic,
        castableColorSlots,
        effectiveFullMana,
        turn,
        policy.openingHandSize,
      );
      let canDeployByThisTurn = singleTurnFullProb >= 0.45;
      if (!canDeployByThisTurn && battlefieldSumMv > 0 && turn >= 2 && manaProbability >= 0.45) {
        const expPrev = expectedManaAtTurn(basic, turn - 1, policy.openingHandSize);
        const expCurr = expectedManaAtTurn(basic, turn, policy.openingHandSize);
        const prevNeed =
          explicitTurnMana > 0
            ? battlefieldSumMv
            : Math.max(maxBattlefieldMv, battlefieldSumMv - maxBattlefieldMv);
        const currNeed =
          explicitTurnMana > 0 ? explicitTurnMana : Math.max(1, battlefieldSumMv - prevNeed);
        if (
          expPrev >= prevNeed * 0.9 &&
          expCurr >= currNeed * 0.9 &&
          expPrev + expCurr >= effectiveFullMana * 1.05
        ) {
          canDeployByThisTurn = true;
        }
      }
      if (canDeployByThisTurn) {
        fullDeploymentTurn = turn;
      }
    }

    timeline.push({
      turn,
      ...(accessBounds
        ? {
            acquisitionBounds: {
              lower: round4(Math.max(accessBounds.lowerBound, pileAcq) * libStayFactor),
              upper: round4(Math.min(1, accessBounds.upperBound + pileAcq) * libStayFactor),
              estimateKind: accessBounds.estimateKind,
            },
          }
        : {}),
      acquisitionProbability: round4(acquisitionProbability),
      manaProbability: round4(manaProbability),
      zoneTimingFactor: round4(zoneTimingFactor),
      jointProbability: round4(jointProbability),
    });
  }

  const turn5 =
    timeline.find((p) => p.turn === 5)?.jointProbability ??
    timeline[timeline.length - 1].jointProbability;
  const turn7 =
    timeline.find((p) => p.turn === 7)?.jointProbability ??
    timeline[timeline.length - 1].jointProbability;
  const turn10 = timeline[timeline.length - 1].jointProbability;

  const finalSlotsAtT6 = buildSlotsForRoute(
    basic,
    advanced,
    drawSlotOracleIds,
    targetKind,
    6,
    policy.openingHandSize,
    templatePools,
  );
  const commandZoneSlots = finalSlotsAtT6.filter((s) => s.inCommandZone).length;
  const tutorAssistedSlots = finalSlotsAtT6.filter(
    (s) => !s.inCommandZone && s.tutorCopies > 0,
  ).length;
  const finiteCrossCheck = tryFiniteCrossCheck(
    librarySize,
    finalSlotsAtT6.filter((s) => !s.inCommandZone),
    policy,
  );

  let status: RouteFeasibility["status"];
  let comboDisposition: ComboDisposition | undefined = comboDispositionHint;
  if (!active) {
    status = "inactive";
  } else if (typicalViableTurn !== null && zoneSupplySatisfied) {
    status = "feasible";
    if (targetKind === "combo-route") comboDisposition = "confirmed-active";
  } else if (earliestViableTurn !== null || turn10 >= 0.18) {
    status = "conditional-feasible";
    if (targetKind === "combo-route") comboDisposition = "confirmed-active";
  } else {
    status = "infeasible";
    if (targetKind === "combo-route") {
      comboDisposition = "low-probability-in-window";
      blockingFactors.push(
        `Isolated single-route draw and mana probability remains below the active turn-window threshold through turn ${policy.maxTurnHorizon} (${(turn10 * 100).toFixed(1)}% by T${policy.maxTurnHorizon}); rules interaction itself is verified and contributes to whole-deck winning-line reachability.`,
      );
    } else {
      blockingFactors.push(
        `Joint probability remains below viability threshold through turn ${policy.maxTurnHorizon} (max=${(turn10 * 100).toFixed(1)}%).`,
      );
    }
  }

  const commanderTaxImpact = evaluateCommanderTaxImpact(
    basic,
    commanderDependence,
    typicalViableTurn ?? earliestViableTurn ?? 6,
    uniqueSlots,
    policy.openingHandSize,
  );

  return {
    targetId,
    targetKind,
    status,
    ...(targetKind === "combo-route" && comboDisposition ? { comboDisposition } : {}),
    ...(targetKind === "combo-route" && outletCategory ? { outletCategory } : {}),
    ...(targetKind === "combo-route" && prerequisiteBucket ? { prerequisiteBucket } : {}),
    ...(targetKind === "combo-route" && unresolvedGaps.length > 0 ? { unresolvedGaps } : {}),
    ...(targetKind === "combo-route" && resolutionNote ? { resolutionNote } : {}),
    ...(targetKind === "combo-route" && helperPayoffOracleIds && helperPayoffOracleIds.length > 0
      ? { helperPayoffOracleIds }
      : {}),
    ...(targetKind === "combo-route" && helperPayoffTier ? { helperPayoffTier } : {}),
    slotCount: finalSlotsAtT6.length,
    commandZoneSlots,
    tutorAssistedSlots,
    manaThreshold,
    ...(targetKind === "combo-route" && fullDeploymentMana !== undefined
      ? { fullDeploymentMana }
      : {}),
    earliestViableTurn,
    typicalViableTurn,
    ...(targetKind === "combo-route" ? { manaCapableTurn } : {}),
    ...(targetKind === "combo-route" ? { fullDeploymentTurn } : {}),
    turn5JointProbability: round4(turn5),
    turn7JointProbability: round4(turn7),
    turn10JointProbability: round4(turn10),
    timeline,
    commanderTaxImpact,
    zoneSupplySatisfied,
    blockingFactors,
    finiteCrossCheck,
  };
}

/**
 * Mana-Screw Risk (M1 free mulligan + deck-density weighted conditional 0-1 MV fast mana + early draw recovery + curve ratio).
 * Replaces naive raw-land-count alarms so 21-land cEDH decks with dense weighted fast mana aren't false-flagged as critical land-screw,
 * while genuine extreme low-mana decks (e.g. 15-land light-fast-mana or 30-land 0-fast-mana 3.3+ MV non-cEDH) trigger appropriately.
 */
export function computeManaScrewProfile(
  basic: BasicAnalysisHandoffV7,
  policy: FeasibilityPolicy,
): ManaScrewProfile {
  const totalLandSources = basic.manaAnalysis.quantities.totalLandSources;
  const librarySize = Math.max(1, 100 - basic.snapshot.commanders.length);
  const nonlands = basic.cardFacts.filter(
    (f) => !(f.faces[0]?.typeLine ?? "").toLowerCase().includes("land"),
  );
  const nonlandCopies = nonlands.reduce((sum, f) => sum + f.quantity, 0);
  const avgNonlandMv =
    nonlandCopies > 0
      ? nonlands.reduce((sum, f) => sum + getEffectiveCastableCost(f).manaValue * f.quantity, 0) /
        nonlandCopies
      : 3.0;
  const curveTargetTurn = Math.max(2, Math.min(5, Math.round(avgNonlandMv) + 1));
  const expectedTotalManaAtCurve = expectedManaAtTurn(
    basic,
    curveTargetTurn,
    policy.openingHandSize,
  );
  const effectiveManaRatio =
    Math.round((expectedTotalManaAtCurve / curveTargetTurn) * 10_000) / 10_000;

  const omp = basic.manaAnalysis.openingManaProfile;
  const fallbackFastMana = basic.capabilityFeatures.manaProducers
    .filter((p) => p.zone === "main" && p.manaValue <= 1)
    .reduce(
      (sum, p) =>
        sum + p.quantity * (p.consumesSource ? 0.5 : p.isCreature && !p.hasHaste ? 0.75 : 0.85),
      0,
    );
  const weightedFastManaSources = omp
    ? omp.weightedFastManaSources
    : Math.round(fallbackFastMana * 100) / 100;
  const effectiveOpeningManaSources = omp
    ? omp.effectiveOpeningManaSources
    : Math.round((totalLandSources + weightedFastManaSources) * 100) / 100;
  const rawZeroLand = clamp01(
    1 - hypergeometricAtLeast(librarySize, Math.min(librarySize, totalLandSources), 7, 1),
  );
  const rawUnderTwo = clamp01(
    1 -
      hypergeometricAtLeast(
        librarySize,
        Math.min(librarySize, Math.round(effectiveOpeningManaSources)),
        7,
        2,
      ),
  );
  const mulliganAdjustedUnkeepableProb = omp
    ? clamp01(omp.withOneFreeMulligan.underTwoManaProbability)
    : round4(rawUnderTwo * rawUnderTwo);
  const mulliganAdjustedZeroLandProb = omp
    ? clamp01(omp.withOneFreeMulligan.zeroLandProbability)
    : round4(rawUnderTwo * rawZeroLand);
  const landDiscardFrictionOracleIds = omp
    ? [...omp.landDiscardFrictionOracleIds]
    : basic.cardFacts
        .filter((f) =>
          f.faces.some((fc) => /\bdiscard\s+a\s+land\s+card\b/i.test(fc.oracleText ?? "")),
        )
        .map((f) => f.oracleId);

  // Early draw recovery: <= 2 MV real draw / cantrip / selection+draw (pure topdeck selection counts at half velocity smoothing).
  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const manaCardByOracle = new Map(basic.manaAnalysis.cards.map((c) => [c.oracleId, c]));
  let earlyDrawWeight = 0;
  const fineRoles = basic.capabilityFeatures.fineRoles ?? [];
  if (fineRoles.length > 0) {
    const seen = new Set<string>();
    for (const fr of fineRoles) {
      if (fr.majorCategory !== "draw-selection" || seen.has(fr.oracleId)) continue;
      const fact = factByOracle.get(fr.oracleId);
      if (!fact) continue;
      const spentMv =
        manaCardByOracle.get(fr.oracleId)?.effectiveManaSpentFloor ??
        getEffectiveCastableCost(fact).manaValue;
      if (spentMv > 2) continue;
      seen.add(fr.oracleId);
      const dq = fr.structuralTraits?.drawQuality;
      earlyDrawWeight += fact.quantity * (dq === "pure-topdeck-selection" ? 0.45 : 1.0);
    }
  } else {
    const seen = new Set<string>();
    for (const r of basic.capabilityFeatures.roles) {
      if (r.role !== "draw-selection" || seen.has(r.oracleId)) continue;
      const fact = factByOracle.get(r.oracleId);
      if (!fact || getEffectiveCastableCost(fact).manaValue > 2) continue;
      seen.add(r.oracleId);
      earlyDrawWeight += fact.quantity * (r.subRole === "card-selection" ? 0.45 : 1.0);
    }
  }
  const earlyDrawRecovery = round4(Math.min(0.06, earlyDrawWeight * 0.006));
  const effectiveScrewRisk = round4(
    Math.max(0, mulliganAdjustedUnkeepableProb - earlyDrawRecovery),
  );

  let riskLevel: ManaScrewProfile["riskLevel"] = "none";
  if (
    (effectiveOpeningManaSources < 25 && avgNonlandMv >= 2.2) ||
    effectiveScrewRisk >= 0.18 ||
    (totalLandSources <= 17 && effectiveManaRatio < 0.85)
  ) {
    riskLevel = "critical";
  } else if (
    (effectiveScrewRisk >= 0.11 && effectiveManaRatio < 0.92) ||
    (totalLandSources <= 22 && effectiveOpeningManaSources < 28)
  ) {
    riskLevel = "warning";
  }

  return {
    riskLevel,
    totalLandSources,
    weightedFastManaSources,
    effectiveOpeningManaSources,
    mulliganAdjustedUnkeepableProb: round4(mulliganAdjustedUnkeepableProb),
    mulliganAdjustedZeroLandProb: round4(mulliganAdjustedZeroLandProb),
    earlyDrawRecovery,
    effectiveScrewRisk,
    effectiveManaRatio,
    landDiscardFrictionOracleIds,
  };
}

/**
 * Principled structural role adequacy counts derived from Module 1 `structuralTraits`
 * (never relying on raw card counts alone):
 * - Draw: `selection-plus-draw` gets logarithmic information-gain bonus (>1.0); `opponent-driven` repeatable engines
 *   (Mystic Remora / Rhystic Study) get 4-player frequency bonus (1.25x); `pure-topdeck-selection` (0 cards to hand)
 *   does NOT inflate hand-replenishment adequacy.
 * - Interaction: derived from `effectiveManaSpentFloor` efficiency x `timing` x `agency` so high-MV setup-dependent
 *   incidental damage engines (Warstorm Surge / All Will Be One) contribute very little and never mask removal gaps.
 */
export function computeEffectiveRoleAdequacy(
  basic: BasicAnalysisHandoffV7,
  numericRoles?: WorkflowNumericRoles,
): {
  effectiveDraw: number;
  effectiveRamp: number;
  effectiveInteraction: number;
} {
  if (numericRoles) {
    assertWorkflowNumericRoleEvaluation(basic, numericRoles);
    const roleBasic =
      basic.schemaVersion === "BasicAnalysisHandoff@9"
        ? basic
        : ({
            ...basic,
            roleEffectiveness: numericRoles.sourceEvidence,
          } as unknown as import("../../../01-basic-analysis/basic-v2").BasicAnalysisHandoffV9);
    const summary = consumeWorkflowNumericRoles(
      roleBasic,
      summarizeRoleEffectiveness(roleBasic),
      numericRoles,
      basic,
    );
    return {
      effectiveDraw: summary.units["hand-replenishment"],
      effectiveRamp: summary.units["sustained-ramp"],
      effectiveInteraction: summary.interactionUnits,
    };
  }
  if (basic.schemaVersion === "BasicAnalysisHandoff@9") {
    const summary = summarizeRoleEffectiveness(basic);
    return {
      effectiveDraw: summary.units["hand-replenishment"],
      effectiveRamp: summary.units["sustained-ramp"],
      effectiveInteraction: summary.interactionUnits,
    };
  }
  const fineRoles = basic.capabilityFeatures.fineRoles ?? [];
  if (fineRoles.length === 0) {
    const roleOracles = new Map(
      basic.capabilityFeatures.roleTotals.map((r) => [r.role, r.oracles]),
    );
    return {
      effectiveDraw: roleOracles.get("draw-selection") ?? 0,
      effectiveRamp: roleOracles.get("mana-acceleration") ?? 0,
      effectiveInteraction: roleOracles.get("interaction") ?? 0,
    };
  }

  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const manaCardByOracle = new Map(basic.manaAnalysis.cards.map((c) => [c.oracleId, c]));

  const drawBestByOracle = new Map<string, number>();
  const rampBestByOracle = new Map<string, number>();
  const interBestByOracle = new Map<string, number>();

  for (const fr of fineRoles) {
    const fact = factByOracle.get(fr.oracleId);
    if (!fact) continue;
    const spentMv =
      manaCardByOracle.get(fr.oracleId)?.effectiveManaSpentFloor ??
      getEffectiveCastableCost(fact).manaValue;
    const traits = fr.structuralTraits;

    if (fr.majorCategory === "draw-selection") {
      let score = 0;
      if (traits?.drawQuality === "pure-topdeck-selection") {
        // Pure scry/surveil (0 net cards to hand) aids consistency, not hand replenishment.
        score = 0;
      } else {
        const mvFactor = spentMv <= 2 ? 1.05 : spentMv <= 3 ? 1.0 : spentMv <= 4 ? 0.85 : 0.7;
        const selBoost =
          traits?.drawQuality === "selection-plus-draw"
            ? computeSelectionQualityMultiplier(traits.lookDepth ?? 0, traits.cardsToHand ?? 0)
            : 1.0;
        const oppBonus = traits?.agency === "opponent-driven" && fr.repeatable ? 1.25 : 1.0;
        const repBonus = fr.repeatable ? 1.15 : 0.9;
        // Command-zone draw/impulse engines are guaranteed access every game (e.g. Etali, Tymna, Elminster).
        const commanderAccessMultiplier = fact.zone === "command" ? 2.5 : 1.0;
        score = mvFactor * selBoost * oppBonus * repBonus * commanderAccessMultiplier;
      }
      drawBestByOracle.set(fr.oracleId, Math.max(drawBestByOracle.get(fr.oracleId) ?? 0, score));
    } else if (fr.majorCategory === "mana-acceleration") {
      if (fr.fineRole === "mana-fixing") continue;
      const mvFactor = spentMv <= 1 ? 1.15 : spentMv <= 2 ? 1.0 : spentMv <= 3 ? 0.85 : 0.65;
      rampBestByOracle.set(fr.oracleId, Math.max(rampBestByOracle.get(fr.oracleId) ?? 0, mvFactor));
    } else if (fr.majorCategory === "interaction") {
      const mvFactor =
        spentMv <= 1 ? 1.1 : spentMv <= 2 ? 1.0 : spentMv <= 3 ? 0.9 : spentMv <= 4 ? 0.72 : 0.5;
      const timingFactor = traits?.timing === "instant-speed" ? 1.1 : 0.75;
      const agencyFactor =
        traits?.agency === "setup-dependent" || fr.efficiencyHint === "passive-engine"
          ? 0.35
          : traits?.agency === "opponent-driven"
            ? 0.95
            : 1.0;
      const score = mvFactor * timingFactor * agencyFactor;
      interBestByOracle.set(fr.oracleId, Math.max(interBestByOracle.get(fr.oracleId) ?? 0, score));
    }
  }

  const sumValues = (m: Map<string, number>) =>
    Math.round([...m.values()].reduce((s, v) => s + v, 0) * 10) / 10;
  return {
    effectiveDraw: sumValues(drawBestByOracle),
    effectiveRamp: sumValues(rampBestByOracle),
    effectiveInteraction: sumValues(interBestByOracle),
  };
}

export function buildDiagnostics(params: {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffV4;
  ledger: FinalLedgerV2;
  policy: FeasibilityPolicy;
  planSpeedTier: "fast" | "midrange" | "late";
  pathFeasibilities: RouteFeasibility[];
  comboFeasibilities: RouteFeasibility[];
  commanderFragilityOverall: number;
  manaScrewProfile: ManaScrewProfile;
  numericRoles?: WorkflowNumericRoles;
}): StructuralDiagnostic[] {
  const {
    basic,
    advanced,
    ledger,
    policy,
    planSpeedTier,
    pathFeasibilities,
    comboFeasibilities,
    commanderFragilityOverall,
    manaScrewProfile,
    numericRoles,
  } = params;
  const diagnostics: StructuralDiagnostic[] = [];
  const push = (diag: Omit<StructuralDiagnostic, "schemaVersion" | "diagnosticId">) => {
    diagnostics.push({
      schemaVersion: "StructuralDiagnostic@1",
      diagnosticId: `diag:${hash({ category: diag.category, title: diag.title, affectedOracleIds: diag.affectedOracleIds }).slice(0, 16)}`,
      ...diag,
    });
  };

  // 1. Mana bottlenecks: curve-aware M1 Mana-Screw Risk (lands + weighted conditional fast mana + early draw + M1 free mulligan)
  //    AND always-tapped land tempo share. Only genuine extreme low-mana decks trigger severe mana-screw warnings.
  const turn4Drop = basic.manaAnalysis.landDrops.find((l) => l.turn === 4)?.probability ?? 0;
  const totalLands = Math.max(1, basic.manaAnalysis.quantities.totalLandSources);
  const rawTappedShare = basic.manaAnalysis.quantities.alwaysTappedLands / totalLands;
  const entryUntapperCount = (basic.capabilityFeatures.entryUntappers ?? []).length;
  // When dedicated land/gate entry untappers (e.g. Gond Gate, Warp Speed, Spelunking) are present,
  // discount always-tapped land tempo drag proportionally rather than flagging false critical mana bottlenecks.
  const tappedShare =
    entryUntapperCount > 0
      ? rawTappedShare * Math.max(0.45, 1 - Math.min(0.55, entryUntapperCount * 0.25))
      : rawTappedShare;
  const nonlands = basic.cardFacts.filter(
    (f) => !(f.faces[0]?.typeLine ?? "").toLowerCase().includes("land"),
  );
  const nonlandCopies = nonlands.reduce((sum, f) => sum + f.quantity, 0);
  const avgNonlandMv =
    nonlandCopies > 0
      ? nonlands.reduce((sum, f) => sum + getEffectiveCastableCost(f).manaValue * f.quantity, 0) /
        nonlandCopies
      : 3.0;
  const curveTargetTurn = Math.max(2, Math.min(5, Math.round(avgNonlandMv) + 1));
  const expectedTotalManaAtCurve = expectedManaAtTurn(
    basic,
    curveTargetTurn,
    policy.openingHandSize,
  );
  const effectiveManaRatio = manaScrewProfile.effectiveManaRatio;
  const hasTappedTempoBottleneck = tappedShare > 0.25;
  const hasFastManaLowCurveCoverage =
    avgNonlandMv <= 2.35 &&
    manaScrewProfile.weightedFastManaSources >= 5.0 &&
    manaScrewProfile.effectiveOpeningManaSources >= 28;
  const hasLandDropBottleneck =
    turn4Drop < 0.72 &&
    effectiveManaRatio < 0.92 &&
    (!hasFastManaLowCurveCoverage || effectiveManaRatio < 0.75);
  const landDiscardCards = basic.cardFacts.filter((f) =>
    manaScrewProfile.landDiscardFrictionOracleIds.includes(f.oracleId),
  );
  const landDiscardNote =
    landDiscardCards.length > 0
      ? ` Also note opening-hand land-discard friction for ${landDiscardCards.map((c) => c.name).join(", ")}.`
      : "";

  if (manaScrewProfile.riskLevel === "critical" || manaScrewProfile.riskLevel === "warning") {
    const isCritical = manaScrewProfile.riskLevel === "critical";
    push({
      category: "mana-bottleneck",
      severity: isCritical ? "critical" : "warning",
      title: isCritical
        ? "High opening-hand mana-screw risk"
        : "Elevated opening-hand mana-screw risk",
      summary: `${manaScrewProfile.totalLandSources} land source(s) + ${manaScrewProfile.weightedFastManaSources.toFixed(2)} weighted fast-mana equivalent (${manaScrewProfile.effectiveOpeningManaSources.toFixed(1)} effective opening sources) yield a ${(manaScrewProfile.mulliganAdjustedUnkeepableProb * 100).toFixed(1)}% under-2-mana rate after 1 free Commander mulligan (effective risk ${(manaScrewProfile.effectiveScrewRisk * 100).toFixed(1)}% after early draw smoothing; T${curveTargetTurn} mana ratio ${effectiveManaRatio.toFixed(2)}).${landDiscardNote}`,
      affectedOracleIds: [
        ...basic.snapshot.commanders.map((c) => c.oracleId),
        ...landDiscardCards.map((c) => c.oracleId),
      ],
      evidencePointers: [
        "manaAnalysis.openingManaProfile",
        "manaAnalysis.quantities.totalLandSources",
        "manaAnalysis.landDrops[3]",
      ],
    });
  } else if (hasTappedTempoBottleneck || hasLandDropBottleneck) {
    const isCritical =
      (tappedShare > 0.35 && entryUntapperCount === 0) ||
      (hasLandDropBottleneck &&
        (effectiveManaRatio < 0.78 || (turn4Drop < 0.62 && effectiveManaRatio < 0.85)));
    const untapperNote =
      entryUntapperCount > 0
        ? ` (${entryUntapperCount} entry-untapper card(s) partially mitigate tapped-land tempo)`
        : "";
    push({
      category: "mana-bottleneck",
      severity: isCritical ? "critical" : "warning",
      title: "Mana base tempo or land-drop bottleneck",
      summary: `Turn-4 land drop probability is ${(turn4Drop * 100).toFixed(1)}% (expected ${expectedTotalManaAtCurve.toFixed(2)} total mana vs T${curveTargetTurn} curve target) with ${(rawTappedShare * 100).toFixed(1)}% always-tapped lands (${basic.manaAnalysis.quantities.alwaysTappedLands}/${totalLands})${untapperNote}.`,
      affectedOracleIds: basic.snapshot.commanders.map((c) => c.oracleId),
      evidencePointers: ["manaAnalysis.landDrops[3]", "manaAnalysis.quantities.alwaysTappedLands"],
    });
  } else if (landDiscardCards.length > 0 && manaScrewProfile.totalLandSources <= 23) {
    push({
      category: "mana-bottleneck",
      severity: "info",
      title: "Low-land friction for land-discard fast mana",
      summary: `With ${manaScrewProfile.totalLandSources} lands + ${manaScrewProfile.weightedFastManaSources.toFixed(2)} weighted fast-mana sources, overall M1 mana-screw risk stays contained (${(manaScrewProfile.effectiveScrewRisk * 100).toFixed(1)}%), but land-discard rocks (${landDiscardCards.map((c) => c.name).join(", ")}) still experience opening-hand discard friction.`,
      affectedOracleIds: landDiscardCards.map((c) => c.oracleId),
      evidencePointers: ["manaAnalysis.openingManaProfile"],
    });
  }

  // 2. Commander fragility.
  if (commanderFragilityOverall >= 0.45) {
    push({
      category: "commander-fragility",
      severity: commanderFragilityOverall >= 0.65 ? "critical" : "warning",
      title: "High commander tax and dependency fragility on active game plan",
      summary: `Commander-dependent paths, synergy share, and commander-gated cards combine to ${(commanderFragilityOverall * 100).toFixed(0)}% commander fragility after 1-2 removals.`,
      affectedOracleIds: basic.snapshot.commanders.map((c) => c.oracleId),
      evidencePointers: ["finalPlan.paths", "manaAnalysis.cards"],
    });
  }

  // 3. Plan-aware structural role adequacy (derived from objective structuralTraits rather than raw card counts).
  const roleTargets = policy.roleTargetsBySpeed[planSpeedTier];
  const { effectiveDraw, effectiveRamp, effectiveInteraction } = computeEffectiveRoleAdequacy(
    basic,
    numericRoles,
  );

  if (effectiveDraw < roleTargets.draw) {
    push({
      category: "role-adequacy",
      severity: effectiveDraw < roleTargets.draw - 3 ? "critical" : "warning",
      title: "Effective card draw below plan speed target",
      summary: `Effective hand-replenishing draw contribution is ${effectiveDraw.toFixed(1)} vs ${roleTargets.draw} target for ${planSpeedTier} plan cadence (pure topdeck scry/surveil excluded from replenishment; selection+draw and opponent-driven engines weighted by structure).`,
      affectedOracleIds: [],
      evidencePointers: ["capabilityFeatures.fineRoles[draw-selection]"],
    });
  }
  if (effectiveRamp < roleTargets.ramp) {
    push({
      category: "role-adequacy",
      severity: effectiveRamp < roleTargets.ramp - 3 ? "critical" : "warning",
      title: "Effective mana acceleration below plan speed target",
      summary: `Effective mana-acceleration contribution is ${effectiveRamp.toFixed(1)} vs ${roleTargets.ramp} target for ${planSpeedTier} plan cadence.`,
      affectedOracleIds: [],
      evidencePointers: ["capabilityFeatures.fineRoles[mana-acceleration]"],
    });
  }
  if (effectiveInteraction < roleTargets.interaction) {
    push({
      category: "role-adequacy",
      severity: effectiveInteraction < roleTargets.interaction - 3 ? "warning" : "info",
      title: "Effective interaction density below plan speed target",
      summary: `Effective interaction contribution is ${effectiveInteraction.toFixed(1)} vs ${roleTargets.interaction} target for ${planSpeedTier} plan cadence (weighted by cost efficiency, instant timing, and self-contained agency).`,
      affectedOracleIds: [],
      evidencePointers: ["capabilityFeatures.fineRoles[interaction]"],
    });
  }

  // 4. Target scarcity (tutors with 0 matches or very narrow pools).
  const emptyPools = basic.staticSearchPools.filter(
    (p) => p.status === "exact" && (p.count ?? 0) === 0,
  );
  if (emptyPools.length > 0) {
    push({
      category: "target-scarcity",
      severity: "warning",
      title: "Search effects with zero valid library targets",
      summary: `${emptyPools.length} search ability/abilities have zero matching library candidates in the current deck.`,
      affectedOracleIds: [...new Set(emptyPools.map((p) => p.oracleId))],
      evidencePointers: ["staticSearchPools"],
    });
  }

  // 5. Anti-synergy exposure (respecting A-32 rejected anti-synergy cluster verdicts).
  const rejectedAntiClusters = getRejectedAntiClusterHashes(ledger);
  const activeAntiRelations = advanced.mechanisms.relations.filter(
    (r) =>
      r.polarity === "anti-synergy" &&
      !rejectedAntiClusters.has(antiSynergyClusterHash(r.family, r.from.oracleId)),
  );
  const activeAntiClusterKeys = new Set(
    activeAntiRelations.map((r) => antiSynergyClusterHash(r.family, r.from.oracleId)),
  );
  if (activeAntiRelations.length > 0) {
    const affected = [
      ...new Set(activeAntiRelations.flatMap((r) => [r.from.oracleId, r.to.oracleId])),
    ];
    const totalAntiEdges = activeAntiRelations.length;
    push({
      category: "anti-synergy-exposure",
      severity: totalAntiEdges >= 10 ? "warning" : "info",
      title: "Self-conflict or symmetric wipe exposure detected",
      summary: `${activeAntiClusterKeys.size} active self-conflict group(s) spanning ${totalAntiEdges} interaction(s) across ${affected.length} card(s).`,
      affectedOracleIds: affected.slice(0, 12),
      evidencePointers: [
        "mechanisms.relations[anti-synergy]",
        "finalLedger.entries[anti-synergy-cluster]",
      ],
    });
  }

  // 6. Zone supply gaps on active paths.
  const unmetZonePaths = pathFeasibilities.filter(
    (p) => p.status !== "inactive" && !p.zoneSupplySatisfied,
  );
  if (unmetZonePaths.length > 0) {
    push({
      category: "zone-supply-gap",
      severity: "warning",
      title: "Required zone lacks sufficient setup supply",
      summary: `${unmetZonePaths.length} active plan path(s) require graveyard access without strong deterministic graveyard supply.`,
      affectedOracleIds: [],
      evidencePointers: unmetZonePaths.map((p) => `pathFeasibilities[${p.targetId}]`),
    });
  }

  // 7. Combo route caveats: cleanly distinguish opponent/table-state prerequisites, incomplete mandatory loops, vs. low single-route probability.
  const unresolvedConditionalCombos = comboFeasibilities.filter(
    (c) => c.comboDisposition === "unresolved-condition",
  );
  for (const combo of unresolvedConditionalCombos.slice(0, 3)) {
    const statusEntry = ledger.comboStatuses.find((c) => c.routeId === combo.targetId);
    const isIncompleteLoop =
      combo.prerequisiteBucket === "incomplete-loop-needs-in-deck-outlet" ||
      Boolean(combo.resolutionNote && /incomplete mandatory loop/i.test(combo.resolutionNote));
    const gapSummary =
      (combo.unresolvedGaps ?? []).slice(0, 2).join(" ") ||
      combo.resolutionNote ||
      "External table-state prerequisite cannot be proven from the decklist alone.";
    push({
      category: "combo-feasibility-gap",
      severity: "info",
      title: isIncompleteLoop
        ? `Combo route ${combo.targetId} is an incomplete mandatory loop requiring an additional outlet or loop-breaker`
        : `Combo route ${combo.targetId} depends on an unresolved external or opponent prerequisite`,
      summary: `${gapSummary} Not counted as an unconditional active combo.`,
      affectedOracleIds: statusEntry?.components ?? [],
      evidencePointers: [`comboFeasibilities[${combo.targetId}]`],
    });
  }

  const lowProbCombos = comboFeasibilities
    .filter((c) => c.comboDisposition === "low-probability-in-window")
    .sort(
      (a, b) =>
        b.turn10JointProbability - a.turn10JointProbability || a.targetId.localeCompare(b.targetId),
    );
  if (lowProbCombos.length > 0 && lowProbCombos.length <= 3) {
    for (const combo of lowProbCombos) {
      const statusEntry = ledger.comboStatuses.find((c) => c.routeId === combo.targetId);
      push({
        category: "combo-feasibility-gap",
        severity: "info",
        title: `Combo route ${combo.targetId} has low isolated single-route probability`,
        summary: `Rules-verified route reaches ${(combo.turn7JointProbability * 100).toFixed(1)}% by T7 and ${(combo.turn10JointProbability * 100).toFixed(1)}% by T10 on its own; see whole-deck winning-line reachability in Section 6 for combined odds across shared pieces.`,
        affectedOracleIds: statusEntry?.components ?? [],
        evidencePointers: [`comboFeasibilities[${combo.targetId}]`],
      });
    }
  } else if (lowProbCombos.length > 3) {
    const affectedOracles = [
      ...new Set(
        lowProbCombos.flatMap(
          (c) => ledger.comboStatuses.find((s) => s.routeId === c.targetId)?.components ?? [],
        ),
      ),
    ].slice(0, 12);
    push({
      category: "combo-feasibility-gap",
      severity: "info",
      title: `${lowProbCombos.length} rules-verified combo routes have low isolated single-route probability`,
      summary: `Individually, ${lowProbCombos.length} rules-verified multi-card combo routes stay below the isolated T10 threshold when evaluated one route at a time, even though overlapping pieces contribute to whole-deck winning-line reachability (see Section 6).`,
      affectedOracleIds: affectedOracles,
      evidencePointers: lowProbCombos.slice(0, 8).map((c) => `comboFeasibilities[${c.targetId}]`),
    });
  }

  // 8. Board dependency notice when count-support cards are prominent (A2-b: boardTemplates pointer removed).
  const countSupportGroups = advanced.mechanisms.equivalenceGroups.filter(
    (g) => g.family === "count-support",
  );
  if (countSupportGroups.length >= 2) {
    push({
      category: "board-dependency",
      severity: "info",
      title: "Board-state dependent scaling cards present",
      summary: `${countSupportGroups.length} board-scaling payoff group(s) depend on battlefield permanent density; actual payoff varies with board count.`,
      affectedOracleIds: [...new Set(countSupportGroups.map((g) => g.to.oracleId))].slice(0, 10),
      evidencePointers: ["mechanisms.equivalenceGroups[count-support]"],
    });
  }

  return diagnostics;
}
