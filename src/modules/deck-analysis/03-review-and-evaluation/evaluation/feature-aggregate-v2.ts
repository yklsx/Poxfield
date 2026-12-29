import { hypergeometricAtLeast } from "@/lib/tier0/mana";
import { type NodeManifest } from "@/lib/workflow/contracts";
import { type RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../01-basic-analysis/basic-v2";
import { classifyFastManaLand, getCurveDisplayCost } from "../../01-basic-analysis/mana-v2";
import { computeSelectionQualityMultiplier } from "../../01-basic-analysis/roles/role-taxonomy-v3";
import { type AdvancedAnalysisHandoffV4 } from "../../02-advanced-analysis/workflow-v2";
import {
  deckFeatureVectorV2Schema,
  type AttributionPolicy,
  type DeckFeatureVectorV2,
  type FinalLedgerV2,
  type JointFeasibilityReport,
} from "../contracts";
import {
  clamp01,
  round4,
  computeContributionAttribution,
} from "./aggregate/contribution-attribution";
import {
  detectDecisiveNonComboClosers,
  isFreeAlternativeCostCard,
} from "./aggregate/non-combo-closers";
import { computeManaHorizonV2 } from "./structural-power/mana-horizon";
import { extractCleanedRoleSignals } from "./structural-power/role-signal-cleanup";

export { computeContributionAttribution } from "./aggregate/contribution-attribution";
export {
  detectDecisiveNonComboClosers,
  isFreeAlternativeCostCard,
  type DecisiveNonComboCloserCategory,
  type DetectedNonComboCloser,
} from "./aggregate/non-combo-closers";

export const R40_FEATURE_V2_VERSION = "2.3.0";

export const R40_FEATURE_V2_MANIFEST: NodeManifest = {
  nodeId: "R-40",
  version: R40_FEATURE_V2_VERSION,
  kind: "deterministic",
  responsibility:
    "Compute strictly separate combo (feasibility/speed/slot-compactness modulated) and synergy (S-21 harmonic-decayed edge scores, absorbed-by-combo dedup, A-32-aware anti-synergy penalty, web topology) channels and unified CleanedRoleSignals into DeckFeatureVector@2.",
  inputSchema:
    "BasicAnalysisHandoff@7|9 + AdvancedAnalysisHandoff@4|6 + FinalLedgerV2@1 + JointFeasibilityReport@1 + AttributionPolicy@1",
  outputSchema: "DeckFeatureVector@2",
  dependencies: ["M3-INPUT", "A-32", "D-14"],
  cachePolicy:
    "snapshot-hash + ledger-hash + feasibility-policy + attribution-policy + node-version",
  timeoutMs: 10_000,
  failurePolicy: "abort-workflow",
  owner: "review-and-evaluation",
};

export function aggregateDeckFeaturesV2(
  basic: BasicAnalysisHandoffV7,
  advanced: AdvancedAnalysisHandoffV4,
  ledger: FinalLedgerV2,
  feasibility: JointFeasibilityReport,
  attributionPolicy: AttributionPolicy,
): DeckFeatureVectorV2 {
  const manaHorizon = computeManaHorizonV2(basic);
  const cleanedRoles = extractCleanedRoleSignals(basic, manaHorizon);

  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const nonlands = basic.cardFacts.filter(
    (f) => !(f.faces[0]?.typeLine ?? "").toLowerCase().includes("land"),
  );
  const nonlandCopies = nonlands.reduce((sum, f) => sum + f.quantity, 0);
  const castableMvOf = (f: BasicAnalysisHandoffV7["cardFacts"][number]) =>
    getCurveDisplayCost(f).manaValue;
  const averageNonlandManaValue =
    nonlandCopies > 0
      ? nonlands.reduce((sum, f) => sum + castableMvOf(f) * f.quantity, 0) / nonlandCopies
      : 0;
  const earlyNonlandCopies = nonlands
    .filter((f) => castableMvOf(f) <= 2 || isFreeAlternativeCostCard(f))
    .reduce((sum, f) => sum + f.quantity, 0);
  const earlySpellDensity = nonlandCopies > 0 ? clamp01(earlyNonlandCopies / nonlandCopies) : 0;

  const landDropTurn4Probability =
    basic.manaAnalysis.landDrops.find((l) => l.turn === 4)?.probability ?? 0;
  const totalLands = Math.max(1, basic.manaAnalysis.quantities.totalLandSources);
  const tappedLandShare = clamp01(
    (basic.manaAnalysis.quantities.alwaysTappedLands +
      0.5 * basic.manaAnalysis.quantities.conditionalTappedLands) /
      totalLands,
  );

  // Mana color stability: average producerAwareOnCurve across castable nonlands (excluding free 4+ MV alt-cost spells
  // and high-MV situational self-cost-reduction spells whose unreduced printed MV is not their real cast cost),
  // normalized against the realizable un-mulliganed 100-card ceiling (~0.88).
  const castableCards = basic.manaAnalysis.cards.filter((c) => {
    const fact = factByOracle.get(c.oracleId);
    if (fact && isFreeAlternativeCostCard(fact) && fact.manaValue >= 4) return false;
    if (c.situationalCost && fact && fact.manaValue >= 5) return false;
    return c.producerAwareOnCurve > 0 || c.targetTurn > 0;
  });
  const rawManaColorStability =
    castableCards.length > 0
      ? castableCards.reduce((sum, c) => sum + c.producerAwareOnCurve, 0) / castableCards.length
      : 0.5;
  const manaColorStability = clamp01(rawManaColorStability / 0.88);

  const producerCount = basic.capabilityFeatures.manaProducers.reduce(
    (sum, p) => sum + p.quantity,
    0,
  );
  const producerAccelerationDensity = clamp01(1 - Math.exp(-producerCount / 14));

  // Early & explosive ramp density: distinguish 0-1 MV fast mana & multi-mana rituals/producers from slow 3-4+ MV ramp.
  const rampOracleIds = new Set(
    basic.capabilityFeatures.roles
      .filter((r) => r.role === "mana-acceleration")
      .map((r) => r.oracleId),
  );
  let weightedRampScore = 0;
  for (const producer of basic.capabilityFeatures.manaProducers) {
    const mvWeight =
      producer.manaValue === 0
        ? 1.65
        : producer.manaValue <= 1
          ? 1.35
          : producer.manaValue <= 2
            ? 1.0
            : producer.manaValue <= 3
              ? 0.5
              : 0.25;
    const netBonus = producer.netManaAmount >= 2 ? 1.45 : 1.0;
    weightedRampScore += producer.quantity * mvWeight * netBonus;
    rampOracleIds.delete(producer.oracleId);
  }
  for (const oracleId of rampOracleIds) {
    const fact = factByOracle.get(oracleId);
    if (!fact) continue;
    const mvWeight =
      fact.manaValue <= 1 ? 1.2 : fact.manaValue <= 2 ? 1.0 : fact.manaValue <= 3 ? 0.55 : 0.25;
    weightedRampScore += fact.quantity * mvWeight;
  }
  for (const fact of basic.cardFacts) {
    if (!fact.faces[0]?.cardTypes.includes("Land")) continue;
    const fml = classifyFastManaLand(fact);
    if (fml) {
      weightedRampScore += fact.quantity * (fml.kind === "pregame-acceleration" ? 1.35 : 1.55);
    }
  }
  const earlyRampDensity = clamp01(1 - Math.exp(-weightedRampScore / 13));

  // Curve-appropriate total mana readiness: evaluates expected lands (exact tail-sum) + fast mana lands + usable fast-mana producers
  // at the deck's OWN curve target turn, blended with color stability.
  const curveTargetTurn = Math.max(2, Math.min(5, Math.round(averageNonlandManaValue) + 1));
  const librarySize = Math.max(1, 100 - basic.snapshot.commanders.length);
  const drawsAtCurve = Math.min(librarySize, 7 + Math.max(0, curveTargetTurn - 1));
  let expectedLandsAtCurve = 0;
  for (let k = 1; k <= curveTargetTurn; k += 1) {
    expectedLandsAtCurve += hypergeometricAtLeast(
      librarySize,
      Math.min(librarySize, totalLands),
      drawsAtCurve,
      k,
    );
  }
  let fastManaLandBonusAtCurve = 0;
  for (const fact of basic.cardFacts) {
    if (fact.zone !== "main" || !fact.faces[0]?.cardTypes.includes("Land")) continue;
    const fml = classifyFastManaLand(fact);
    if (!fml) continue;
    if (fml.kind === "pregame-acceleration") {
      fastManaLandBonusAtCurve +=
        hypergeometricAtLeast(librarySize, fact.quantity, 7, 1) * fml.extraManaBonus;
    } else {
      const reliability = fml.oneShotSacrifice ? 0.7 : 0.9;
      fastManaLandBonusAtCurve +=
        hypergeometricAtLeast(librarySize, fact.quantity, drawsAtCurve, 1) *
        fml.extraManaBonus *
        reliability;
    }
  }
  let producerManaAtCurve = 0;
  for (const producer of basic.capabilityFeatures.manaProducers) {
    const usable =
      producer.manaValue === 0 || producer.consumesSource
        ? producer.manaValue < curveTargetTurn
        : producer.manaValue <= Math.max(0, curveTargetTurn - 1);
    if (!usable) continue;
    const draws =
      producer.manaValue === 0 || producer.consumesSource
        ? drawsAtCurve
        : Math.min(librarySize, 7 + Math.max(0, curveTargetTurn - 2));
    const accessProb =
      producer.zone === "command"
        ? 1
        : hypergeometricAtLeast(librarySize, producer.quantity, draws, 1);
    const reliability = producer.consumesSource ? 0.6 : producer.manaValue <= 1 ? 0.9 : 0.78;
    producerManaAtCurve += accessProb * producer.netManaAmount * reliability;
  }
  const expectedTotalManaAtCurve =
    expectedLandsAtCurve * (1 - 0.22 * tappedLandShare) +
    fastManaLandBonusAtCurve +
    Math.min(curveTargetTurn * 2.0, producerManaAtCurve);
  const curveManaCapacity = clamp01(
    1 / (1 + Math.exp(-2.8 * (expectedTotalManaAtCurve / curveTargetTurn - 0.8))),
  );
  const curveManaReadiness = clamp01(0.65 * curveManaCapacity + 0.35 * manaColorStability);

  const roleMap = new Map(basic.capabilityFeatures.roleTotals.map((r) => [r.role, r]));
  const drawRole = roleMap.get("draw-selection");
  const tutorOrRecursionEntities = (() => {
    const seen = new Map<string, number>();
    for (const r of basic.capabilityFeatures.roles) {
      if (r.status === "confirmed" && (r.role === "tutor" || r.role === "recursion")) {
        seen.set(r.oracleId, r.quantity);
      }
    }
    if (seen.size > 0) return [...seen.values()].reduce((s, q) => s + q, 0);
    return (roleMap.get("tutor")?.entities ?? 0) + (roleMap.get("recursion")?.entities ?? 0);
  })();
  const interactionRole = roleMap.get("interaction");

  const commanderOracleIds = new Set(basic.snapshot.commanders.map((c) => c.oracleId));
  const fineRolesList = basic.capabilityFeatures.fineRoles ?? [];
  const manaCardByOracle = new Map(basic.manaAnalysis.cards.map((c) => [c.oracleId, c]));

  // Draw efficiency: derived from objective Module 1 structuralTraits (BasicRolePolicy@4):
  // - selection+draw (Ponder, Dig Through Time, Sylvan Library) receives logarithmic information-gain boost (>1.0 over blind draw)
  // - opponent-driven repeatable engines (Mystic Remora, Rhystic Study) receive 4-player frequency bonus (never penalized)
  // - pure topdeck selection (0 cards to hand, e.g. Jace's Sanctum / Victor) adds small velocity smoothing, never full draw replenishment.
  let weightedDrawScore = 0;
  if (fineRolesList.length > 0) {
    const drawEntriesByOracle = new Map<string, typeof fineRolesList>();
    for (const fr of fineRolesList) {
      if (fr.majorCategory !== "draw-selection") continue;
      const arr = drawEntriesByOracle.get(fr.oracleId) ?? [];
      arr.push(fr);
      drawEntriesByOracle.set(fr.oracleId, arr);
    }
    for (const [oracleId, entries] of drawEntriesByOracle.entries()) {
      const fact = factByOracle.get(oracleId);
      if (!fact) continue;
      const drawMv = manaCardByOracle.get(oracleId)?.effectiveManaSpentFloor ?? castableMvOf(fact);
      const mvWeight =
        drawMv <= 1 ? 1.45 : drawMv <= 2 ? 1.2 : drawMv <= 3 ? 0.95 : drawMv <= 4 ? 0.65 : 0.45;
      const cmdBonus = commanderOracleIds.has(oracleId) ? 1.65 : 1.0;

      let bestEntryScore = 0;
      for (const fr of entries) {
        const traits = fr.structuralTraits;
        if (traits?.drawQuality === "pure-topdeck-selection") {
          bestEntryScore = Math.max(bestEntryScore, mvWeight * (fr.repeatable ? 0.35 : 0.2));
          continue;
        }
        const selBoost =
          traits?.drawQuality === "selection-plus-draw"
            ? computeSelectionQualityMultiplier(traits.lookDepth ?? 0, traits.cardsToHand ?? 0)
            : 1.0;
        const oppBonus = traits?.agency === "opponent-driven" && fr.repeatable ? 1.25 : 1.0;
        const repeatBonus = fr.repeatable ? 1.35 : 0.8;
        bestEntryScore = Math.max(bestEntryScore, mvWeight * repeatBonus * selBoost * oppBonus);
      }
      weightedDrawScore += fact.quantity * bestEntryScore * cmdBonus;
    }
  } else {
    const drawOracles = new Map<string, { repeatable: boolean }>();
    for (const r of basic.capabilityFeatures.roles) {
      if (r.role !== "draw-selection") continue;
      const prev = drawOracles.get(r.oracleId);
      drawOracles.set(r.oracleId, { repeatable: Boolean(prev?.repeatable || r.repeatable) });
    }
    for (const [oracleId, info] of drawOracles.entries()) {
      const fact = factByOracle.get(oracleId);
      if (!fact) continue;
      const drawMv = castableMvOf(fact);
      const mvWeight =
        drawMv <= 1 ? 1.45 : drawMv <= 2 ? 1.2 : drawMv <= 3 ? 0.95 : drawMv <= 4 ? 0.65 : 0.45;
      const repeatBonus = info.repeatable ? 1.35 : 0.8;
      const cmdBonus = commanderOracleIds.has(oracleId) ? 1.65 : 1.0;
      weightedDrawScore += fact.quantity * mvWeight * repeatBonus * cmdBonus;
    }
  }
  const drawEfficiencyScore = clamp01(1 - Math.exp(-weightedDrawScore / 10.5));
  const effectiveDrawEngineUnits = round4(
    cleanedRoles.repeatableDrawUnits + cleanedRoles.commanderZoneDrawUnits,
  );

  // Interaction quality: derived objectively from effective MV (spent floor) x timing x self-contained agency.
  const fineInteractionByOracle = new Map<string, typeof fineRolesList>();
  for (const fr of fineRolesList) {
    if (fr.majorCategory !== "interaction") continue;
    const arr = fineInteractionByOracle.get(fr.oracleId) ?? [];
    arr.push(fr);
    fineInteractionByOracle.set(fr.oracleId, arr);
  }
  const interactionOracles = new Set<string>([
    ...basic.capabilityFeatures.roles
      .filter((r) => r.role === "interaction")
      .map((r) => r.oracleId),
    ...fineInteractionByOracle.keys(),
  ]);
  const interactionSubRoles = new Set<string>(
    basic.capabilityFeatures.roles
      .filter((r) => r.role === "interaction" && r.subRole !== null)
      .map((r) => r.subRole!),
  );
  for (const fr of fineRolesList) {
    if (fr.majorCategory === "interaction" && fr.efficiencyHint !== "passive-engine") {
      if (fr.fineRole === "stack-redirect" || fr.fineRole === "protection-evasion")
        interactionSubRoles.add("protection");
      else if (fr.fineRole === "spot-removal" || fr.fineRole === "edict")
        interactionSubRoles.add("single-removal");
      else if (fr.fineRole === "counterspell") interactionSubRoles.add("counterspell");
      else if (fr.fineRole === "board-wipe") interactionSubRoles.add("board-wipe");
      else if (fr.fineRole === "graveyard-hate") interactionSubRoles.add("graveyard-hate");
      else if (fr.fineRole === "stax" || fr.fineRole === "taxes")
        interactionSubRoles.add("stax-lock");
    }
  }
  const interactionSubRoleBreadth = clamp01(interactionSubRoles.size / 3.0);

  let interactionMvSum = 0;
  let interactionInstantCount = 0;
  let interactionWeightedCount = 0;
  let interactionCardCopies = 0;
  for (const oracleId of interactionOracles) {
    const fact = factByOracle.get(oracleId);
    if (!fact) continue;
    const fineEntries = fineInteractionByOracle.get(oracleId) ?? [];
    const isInstantOrFlash =
      fineEntries.some((fr) => fr.structuralTraits?.timing === "instant-speed") ||
      fact.faces.some(
        (face) => face.cardTypes.includes("Instant") || /\bflash\b/i.test(face.oracleText ?? ""),
      );
    const isFree = isFreeAlternativeCostCard(fact);
    const castMv = manaCardByOracle.get(oracleId)?.effectiveManaSpentFloor ?? castableMvOf(fact);
    const effectiveMv = isFree ? Math.min(castMv, 0.75) : castMv;
    const hasCounterspell =
      basic.capabilityFeatures.roles.some(
        (r) => r.oracleId === oracleId && r.subRole === "counterspell",
      ) || fineEntries.some((fr) => fr.fineRole === "counterspell");
    const hasSelfContained =
      fineEntries.length === 0 ||
      fineEntries.some(
        (fr) =>
          fr.efficiencyHint !== "passive-engine" &&
          fr.structuralTraits?.agency !== "setup-dependent",
      );
    const agencyFactor = hasSelfContained ? 1.0 : 0.35;
    const mvEfficiency = Math.max(0.12, clamp01((5.5 - effectiveMv) / 4.5));
    const speedFactor = isInstantOrFlash ? 1.3 : 0.72;
    const stackBonus = hasCounterspell ? 1.15 : 1.0;

    interactionCardCopies += fact.quantity;
    interactionMvSum += effectiveMv * fact.quantity;
    if (isInstantOrFlash) interactionInstantCount += fact.quantity;
    interactionWeightedCount +=
      fact.quantity * mvEfficiency * speedFactor * stackBonus * agencyFactor;
  }
  const interactionAvgManaValue =
    interactionCardCopies > 0 ? interactionMvSum / interactionCardCopies : 5;
  const interactionInstantRatio =
    interactionCardCopies > 0 ? clamp01(interactionInstantCount / interactionCardCopies) : 0;
  const interactionEfficiency = clamp01(1 - Math.exp(-interactionWeightedCount / 9.5));

  const protectionCounterOracles = new Set<string>([
    ...basic.capabilityFeatures.roles
      .filter(
        (r) =>
          r.role === "interaction" && (r.subRole === "counterspell" || r.subRole === "protection"),
      )
      .map((r) => r.oracleId),
    ...fineRolesList
      .filter(
        (fr) =>
          fr.fineRole === "counterspell" ||
          fr.fineRole === "protection-evasion" ||
          fr.fineRole === "stack-redirect",
      )
      .map((fr) => fr.oracleId),
  ]);
  let weightedProtectionScore = 0;
  for (const oracleId of protectionCounterOracles) {
    const fact = factByOracle.get(oracleId);
    if (!fact) {
      weightedProtectionScore += 0.85;
      continue;
    }
    const fineEntries = fineInteractionByOracle.get(oracleId) ?? [];
    const isLandSource = fact.faces.some((face) => face.cardTypes.includes("Land"));
    const isInstantOrFlash =
      isLandSource ||
      fineEntries.some((fr) => fr.structuralTraits?.timing === "instant-speed") ||
      fact.faces.some(
        (face) => face.cardTypes.includes("Instant") || /\bflash\b/i.test(face.oracleText ?? ""),
      );
    const isFree = isFreeAlternativeCostCard(fact);
    const castMv = isLandSource
      ? 0
      : (manaCardByOracle.get(oracleId)?.effectiveManaSpentFloor ?? castableMvOf(fact));
    const effectiveMv = isFree ? Math.min(castMv, 0.75) : castMv;
    const mvWeight =
      effectiveMv <= 1 ? 1.35 : effectiveMv <= 2 ? 1.0 : effectiveMv <= 3 ? 0.72 : 0.48;
    const timingWeight = isInstantOrFlash ? 1.15 : 0.7;
    weightedProtectionScore += fact.quantity * mvWeight * timingWeight;
  }
  const protectionCounterDensity = clamp01(1 - Math.exp(-weightedProtectionScore / 7.0));

  const attribution = computeContributionAttribution(
    advanced,
    ledger,
    feasibility,
    attributionPolicy,
    protectionCounterDensity,
  );

  // Distinguish true nonland tutors from utility-land-only search (e.g., Gate/Coffers search) and basic-land ramp/fetches.
  const exactTutorPoolCount = basic.staticSearchPools.filter(
    (p) => (p.status === "exact" || p.status === "typed-upper-bound") && (p.count ?? 0) > 0,
  ).length;
  const nonlandTutorOracles = new Set<string>();
  const utilityLandOnlyTutorOracles = new Set<string>();
  const tutorableOracleSet = new Set<string>();
  for (const pool of basic.staticSearchPools) {
    if (
      (pool.status !== "exact" && pool.status !== "typed-upper-bound") ||
      !pool.candidateOracleIds?.length
    )
      continue;
    const sourceFact = factByOracle.get(pool.oracleId);
    const qual = (pool.qualifier ?? "").toLowerCase();
    // Skip opponent-only search effects (e.g., Assassin's Trophy, Path to Exile).
    if (/\btargeted permanent controller|opponent's library\b/i.test(qual)) continue;
    const candidates = pool.candidateOracleIds
      .map((id) => factByOracle.get(id))
      .filter((f): f is NonNullable<typeof f> => Boolean(f));
    const hasNonlandTarget = candidates.some((c) => !c.faces[0]?.cardTypes.includes("Land"));
    const isLandSource = Boolean(sourceFact?.faces[0]?.cardTypes.includes("Land"));
    const isBasicFetchland =
      isLandSource &&
      /\b(?:plains|island|swamp|mountain|forest)\b/i.test(sourceFact?.faces[0]?.oracleText ?? "") &&
      !hasNonlandTarget;
    if (isBasicFetchland) continue;
    const hasUtilityNonBasicLandTarget = candidates.some(
      (c) =>
        c.faces[0]?.cardTypes.includes("Land") &&
        !c.faces[0]?.supertypes.includes("Basic") &&
        !(c.faces[0]?.subtypes ?? []).every((st) =>
          ["Plains", "Island", "Swamp", "Mountain", "Forest"].includes(st),
        ),
    );
    if (hasNonlandTarget) {
      nonlandTutorOracles.add(pool.oracleId);
      utilityLandOnlyTutorOracles.delete(pool.oracleId);
      for (const id of pool.candidateOracleIds) tutorableOracleSet.add(id);
    } else if (hasUtilityNonBasicLandTarget) {
      if (!nonlandTutorOracles.has(pool.oracleId)) {
        utilityLandOnlyTutorOracles.add(pool.oracleId);
      }
      for (const id of pool.candidateOracleIds) tutorableOracleSet.add(id);
    }
  }
  const utilityLandTutorCount = utilityLandOnlyTutorOracles.size;
  const flexibleTutorCount =
    nonlandTutorOracles.size + Math.min(3, Math.round(utilityLandTutorCount * 0.3));

  // MV-weighted recovery efficiency factor for Resilience:
  // Distinguishes low-MV recursion & tutors (e.g., 1–2 MV Mystical Tutor / Underworld Breach / Reanimate)
  // from slow 5–8 MV recursion doors/permanents, using the specific face MV on multi-face Split/Room cards.
  const parseManaCostMv = (cost: string | null | undefined): number | null => {
    if (!cost) return null;
    const tokens = cost.match(/\{[^}]+\}/g);
    if (!tokens || tokens.length === 0) return null;
    let total = 0;
    for (const tok of tokens) {
      const inner = tok.slice(1, -1).trim();
      if (/^\d+$/.test(inner)) total += Number(inner);
      else if (/^[XYZ]$/i.test(inner)) total += 0;
      else if (inner.includes("/")) {
        const parts = inner.split("/");
        const num = parts.find((p) => /^\d+$/.test(p));
        total += num ? Number(num) : 1;
      } else {
        total += 1;
      }
    }
    return total;
  };
  const recoveryMvWeight = (mv: number): number =>
    mv <= 1 ? 1.45 : mv <= 2 ? 1.2 : mv <= 3 ? 0.9 : mv <= 4 ? 0.65 : mv <= 5 ? 0.45 : 0.3;
  const RECOVERY_FACE_RX =
    /\b(?:graveyard|flashback|escape|return .* from your graveyard|cast .* from your graveyard|search your library)\b/i;

  const confirmedRecursionOracles = new Set<string>(
    basic.capabilityFeatures.roles
      .filter((r) => r.status === "confirmed" && r.role === "recursion")
      .map((r) => r.oracleId),
  );
  let weightedRecoveryUnits = 0;
  let unweightedRecoveryUnits = 0;
  const recoveryTracked = new Set<string>([...confirmedRecursionOracles, ...nonlandTutorOracles]);
  for (const oracleId of recoveryTracked) {
    const fact = factByOracle.get(oracleId);
    const isRec = confirmedRecursionOracles.has(oracleId);
    const isNonlandTut = nonlandTutorOracles.has(oracleId);
    const roleFactor = isRec ? 1.0 : isNonlandTut ? 0.65 : 0;
    if (roleFactor <= 0) continue;
    const qty = fact?.quantity ?? 1;
    unweightedRecoveryUnits += qty * roleFactor;
    if (!fact) {
      weightedRecoveryUnits += qty * roleFactor;
      continue;
    }
    const isLand = fact.faces.some((face) => face.cardTypes.includes("Land"));
    let effMv: number;
    if (isLand) {
      effMv = 1;
    } else if (fact.faces.length >= 2) {
      const matchingFaces = fact.faces.filter((face) =>
        RECOVERY_FACE_RX.test(face.oracleText ?? ""),
      );
      const faceMvs = matchingFaces
        .map((face) => parseManaCostMv(face.manaCost))
        .filter((v): v is number => v !== null);
      effMv =
        faceMvs.length > 0
          ? Math.min(...faceMvs)
          : (manaCardByOracle.get(oracleId)?.effectiveManaSpentFloor ?? castableMvOf(fact));
    } else {
      const isFree = isFreeAlternativeCostCard(fact);
      const baseMv = manaCardByOracle.get(oracleId)?.effectiveManaSpentFloor ?? castableMvOf(fact);
      effMv = isFree ? Math.min(baseMv, 1) : baseMv;
    }
    weightedRecoveryUnits += qty * roleFactor * recoveryMvWeight(effMv);
  }
  const recoveryEfficiencyFactor =
    unweightedRecoveryUnits > 0
      ? Math.max(0.35, Math.min(1.5, weightedRecoveryUnits / unweightedRecoveryUnits))
      : 1.0;

  // General decisive non-combo closers: alt-win effects, scalable {X} game-ending spells,
  // extra-turn haymakers, mass-overrun finishers, and Storm-engine-modulated finishers — boosted when directly tutorable in-deck.
  const stormSupportOracles = new Set<string>();
  for (const fr of fineRolesList) {
    if (
      fr.fineRole === "ritual-burst" ||
      fr.fineRole === "cost-reduction" ||
      fr.fineRole === "spell-copy" ||
      fr.fineRole === "fast-mana"
    ) {
      stormSupportOracles.add(fr.oracleId);
    }
  }
  for (const mp of basic.capabilityFeatures.manaProducers) {
    const f = factByOracle.get(mp.oracleId);
    if (f && !f.faces[0]?.cardTypes.includes("Land") && castableMvOf(f) <= 1) {
      stormSupportOracles.add(mp.oracleId);
    }
  }
  const stormSupportCount = [...stormSupportOracles].reduce(
    (sum, oid) => sum + (factByOracle.get(oid)?.quantity ?? 1),
    0,
  );
  const stormEngineMultiplier = Math.max(
    0.65,
    Math.min(1.85, 0.65 + (stormSupportCount / 14) * 1.2),
  );

  let closerRawScore = 0;
  const detectedClosers = detectDecisiveNonComboClosers(basic.cardFacts);
  for (const closer of detectedClosers) {
    const tutorBoost = tutorableOracleSet.has(closer.oracleId) ? 1.3 : 1.0;
    switch (closer.category) {
      case "alternate-win":
        closerRawScore += 1.75 * tutorBoost;
        break;
      case "scalable-x-finisher": {
        const rampScale = 0.65 + 0.65 * earlyRampDensity;
        closerRawScore += 1.25 * rampScale * tutorBoost;
        break;
      }
      case "extra-turn-haymaker":
        closerRawScore += 0.95 * tutorBoost;
        break;
      case "mass-overrun":
        closerRawScore += 1.05 * tutorBoost;
        break;
      case "storm-finisher":
        closerRawScore += 0.95 * stormEngineMultiplier * tutorBoost;
        break;
      case "polymorph-cheat-finisher": {
        const polymorphScale = Math.min(1.5, 0.8 + (closer.polymorphEngineCount ?? 2) * 0.175);
        closerRawScore += 1.15 * polymorphScale * tutorBoost;
        break;
      }
      case "asymmetric-reset-closer":
        closerRawScore += 1.1 * tutorBoost;
        break;
    }
  }
  const decisiveNonComboCloserScore = clamp01(1 - Math.exp(-closerRawScore / 4.2));

  const activePaths = feasibility.pathFeasibilities.filter((p) => p.status !== "inactive");
  const typicalPlanTurns = activePaths
    .map((p) => p.typicalViableTurn)
    .filter((t): t is number => t !== null);
  const bestPlanTypicalTurn = typicalPlanTurns.length > 0 ? Math.min(...typicalPlanTurns) : null;
  const bestPlanTurn7JointProbability =
    activePaths.length > 0 ? Math.max(...activePaths.map((p) => p.turn7JointProbability)) : 0;

  const attributedByRouteId = new Map(attribution.activeComboRoutes.map((r) => [r.routeId, r]));
  const feasibleCombos = feasibility.comboFeasibilities.filter((c) => {
    if (c.comboDisposition === "unresolved-condition" || c.comboDisposition === "rules-rejected")
      return false;
    if (c.status === "feasible" || c.status === "conditional-feasible") return true;
    const attr = attributedByRouteId.get(c.targetId);
    return Boolean(attr && attr.effectiveContribution >= 0.15);
  });
  const comboEarliestTurns = feasibleCombos
    .map((c) => c.earliestViableTurn)
    .filter((t): t is number => t !== null);
  const comboTypicalTurns = feasibleCombos
    .map((c) => c.typicalViableTurn)
    .filter((t): t is number => t !== null);
  const reachability = feasibility.deckWinLineReachability;
  if (reachability?.earliestAnyWinLineTurn != null) {
    comboEarliestTurns.push(reachability.earliestAnyWinLineTurn);
  }
  if (reachability?.typicalAnyWinLineTurn != null) {
    comboTypicalTurns.push(reachability.typicalAnyWinLineTurn);
  }
  const bestComboEarliestTurn =
    comboEarliestTurns.length > 0 ? Math.min(...comboEarliestTurns) : null;
  const bestComboTypicalTurn = comboTypicalTurns.length > 0 ? Math.min(...comboTypicalTurns) : null;

  // Synergy web topology (computed strictly over non-absorbed synergy edges; numeric edge scores stay internal).
  const absorbedSet = new Set(attribution.absorbedSynergyRelations.map((r) => r.relationId));
  const activeSynergyEdges = advanced.mechanisms.relations.filter(
    (r) =>
      r.polarity === "synergy" &&
      !absorbedSet.has(r.relationId) &&
      !attribution.roleOwnedSynergyRelations?.some((owner) => owner.relationId === r.relationId),
  );
  const hasScoredSynergies =
    advanced.mechanisms.scoringPolicyVersion === "SynergyBaseScorePolicy@1" ||
    activeSynergyEdges.some((r) => typeof r.candidateScore === "number");
  const hasScoredAnti =
    advanced.mechanisms.scoringPolicyVersion === "SynergyBaseScorePolicy@1" ||
    advanced.mechanisms.relations.some(
      (r) => r.polarity === "anti-synergy" && typeof r.candidatePenalty === "number",
    );

  const topEdgeScores = activeSynergyEdges.map((r) => r.candidateScore ?? 0).sort((a, b) => b - a);
  const synergyCoreStrength = hasScoredSynergies
    ? topEdgeScores.length > 0
      ? clamp01(
          topEdgeScores.slice(0, 5).reduce((s, v) => s + v, 0) / Math.min(5, topEdgeScores.length),
        )
      : 0
    : clamp01((attribution.synergyGroupCredits[0]?.reliabilityWeightedCredit ?? 0) / 3.0);

  const nonlandOracleSet = new Set(nonlands.map((f) => f.oracleId));
  const participatingNonlands = new Set<string>();
  const hubWeightByOracle = new Map<string, number>();
  let totalEdgeWeight = 0;
  let commanderEdgeWeight = 0;

  for (const rel of activeSynergyEdges) {
    const w = hasScoredSynergies ? (rel.candidateScore ?? 0.05) : 1;
    totalEdgeWeight += w;
    if (commanderOracleIds.has(rel.from.oracleId) || commanderOracleIds.has(rel.to.oracleId)) {
      commanderEdgeWeight += w;
    }
    hubWeightByOracle.set(rel.from.oracleId, (hubWeightByOracle.get(rel.from.oracleId) ?? 0) + w);
    hubWeightByOracle.set(rel.to.oracleId, (hubWeightByOracle.get(rel.to.oracleId) ?? 0) + w);
    if (!hasScoredSynergies || (rel.candidateScore ?? 0) >= 0.08) {
      if (nonlandOracleSet.has(rel.from.oracleId)) participatingNonlands.add(rel.from.oracleId);
      if (nonlandOracleSet.has(rel.to.oracleId)) participatingNonlands.add(rel.to.oracleId);
    }
  }

  const synergyParticipationRatio =
    nonlandOracleSet.size > 0 ? clamp01(participatingNonlands.size / nonlandOracleSet.size) : 0;
  const commanderSynergyShare =
    totalEdgeWeight > 0 ? clamp01(commanderEdgeWeight / totalEdgeWeight) : 0;
  const anchorIds = (advanced.mechanisms.anchors ?? []).map((a) => a.oracleId);
  const edgeHubIds = [...hubWeightByOracle.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([oracleId]) => oracleId);
  const topSynergyHubOracleIds = [...new Set([...anchorIds, ...edgeHubIds])].slice(0, 8);

  // Separate Synergy Channel density vs Combo Channel pressure (NEVER mixed or compared 1:1).
  const curveSynergyFactor = 0.65 + 0.35 * clamp01((4.5 - averageNonlandManaValue) / 2.3);
  const deduplicatedSynergyDensity = hasScoredSynergies
    ? clamp01(
        (0.55 * (1 - Math.exp(-attribution.totals.netSynergyScore / 26)) +
          0.3 * synergyCoreStrength +
          0.15 * synergyParticipationRatio) *
          (0.75 + 0.25 * clamp01((4.5 - averageNonlandManaValue) / 2.3)),
      )
    : clamp01((1 - Math.exp(-attribution.totals.netSynergyScore / 180)) * curveSynergyFactor);
  const unionWinT5 = reachability?.timeline.find((pt) => pt.turn === 5)?.winConvertedEstimate ?? 0;
  const unionWinT7 = reachability?.timeline.find((pt) => pt.turn === 7)?.winConvertedEstimate ?? 0;
  const unionWinT10 =
    reachability?.timeline.find((pt) => pt.turn === 10)?.winConvertedEstimate ?? 0;
  const unionWinQuality = clamp01(0.4 * unionWinT5 + 0.38 * unionWinT7 + 0.22 * unionWinT10);
  const unionComboPressure = clamp01(1 - Math.exp(-unionWinQuality * 3.8));
  const attributionComboPressure = clamp01(
    1 - Math.exp(-attribution.totals.effectiveComboContribution / 3.2),
  );
  const effectiveComboPressure = Math.max(attributionComboPressure, unionComboPressure);
  const antiSynergyExposure = clamp01(
    attribution.totals.antiSynergyPenalty / (hasScoredAnti ? 6 : 12),
  );
  const commanderResilience = clamp01(1 - feasibility.commanderFragilityOverall);

  const totalExpressions =
    basic.capabilityFeatures.expressionsCount + basic.capabilityFeatures.unprojectedCount;
  const unprojectedCapabilityRatio =
    totalExpressions > 0
      ? clamp01(basic.capabilityFeatures.unprojectedCount / totalExpressions)
      : 0;

  // Pure-structural V3 retired static per-card scores; baseline remains absent.
  const internalCardScoreBaseline: DeckFeatureVectorV2["internalCardScoreBaseline"] = {
    visibility: "internal",
    available: false,
    scorePackageHash: null,
    weightedAverage10: null,
    normalized01: null,
  };

  return deckFeatureVectorV2Schema.parse({
    schemaVersion: "DeckFeatureVector@2",
    nodeVersion: R40_FEATURE_V2_VERSION,
    featureCatalogVersion: "FeatureCatalog@2",
    snapshotHash: basic.snapshot.contentHash,
    attribution,
    features: {
      averageNonlandManaValue: round4(averageNonlandManaValue),
      earlySpellDensity: round4(earlySpellDensity),
      earlyRampDensity: round4(earlyRampDensity),
      landDropTurn4Probability: round4(landDropTurn4Probability),
      curveManaReadiness: round4(curveManaReadiness),
      tappedLandShare: round4(tappedLandShare),
      manaColorStability: round4(manaColorStability),
      producerAccelerationDensity: round4(producerAccelerationDensity),
      drawRoleEntities: drawRole?.entities ?? 0,
      repeatableDrawEntities: drawRole?.repeatableEntities ?? 0,
      effectiveDrawEngineUnits,
      drawEfficiencyScore: round4(drawEfficiencyScore),
      tutorRecursionEntities: tutorOrRecursionEntities,
      recoveryEfficiencyFactor: round4(recoveryEfficiencyFactor),
      exactTutorPoolCount,
      flexibleTutorCount,
      utilityLandTutorCount,
      interactionEntities: interactionRole?.entities ?? 0,
      interactionEfficiency: round4(interactionEfficiency),
      interactionInstantRatio: round4(interactionInstantRatio),
      interactionAvgManaValue: round4(interactionAvgManaValue),
      interactionSubRoleBreadth: round4(interactionSubRoleBreadth),
      protectionCounterDensity: round4(protectionCounterDensity),
      bestPlanTypicalTurn,
      bestPlanTurn7JointProbability: round4(bestPlanTurn7JointProbability),
      bestComboEarliestTurn,
      bestComboTypicalTurn,
      activeFeasibleComboCount: feasibleCombos.length,
      effectiveComboPressure: round4(effectiveComboPressure),
      decisiveNonComboCloserScore: round4(decisiveNonComboCloserScore),
      deduplicatedSynergyDensity: round4(deduplicatedSynergyDensity),
      synergyCoreStrength: round4(synergyCoreStrength),
      synergyParticipationRatio: round4(synergyParticipationRatio),
      commanderSynergyShare: round4(commanderSynergyShare),
      topSynergyHubOracleIds,
      antiSynergyExposure: round4(antiSynergyExposure),
      commanderResilience: round4(commanderResilience),
      acceptedPlanPathCount: ledger.finalPlan.acceptedPathCount,
      candidateLoopDiagnosticCount: advanced.mechanisms.candidateLoops.length,
      unprojectedCapabilityRatio: round4(unprojectedCapabilityRatio),
    },
    internalCardScoreBaseline,
  });
}
