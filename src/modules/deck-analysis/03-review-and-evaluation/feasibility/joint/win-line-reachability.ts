import { type RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../../01-basic-analysis/basic-v2";
import { getEffectiveCastableCost } from "../../../01-basic-analysis/mana-v2";
import { type AdvancedAnalysisHandoffV4 } from "../../../02-advanced-analysis/workflow-v2";
import {
  calculateSlotAccessEvents,
  ACCESS_EVENT_POLICY,
  boundDependentAccessUnion,
  boundAccessEventUnion,
} from "../../kernel/slot-acquisition";
import {
  type ComboOutletCategory,
  type DeckWinLineReachability,
  type FeasibilityPolicy,
} from "../../contracts";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  clamp01,
  round4,
  type SlotSpec,
  projectTutorAccessModeForPool,
  collectRoleAwareAccessSources,
  calculateRouteSlotsAcquisition,
  expectedManaAtTurn,
  estimateManaPaymentProbability,
} from "./slot-probability";
import {
  type PileTutorProfile,
  detectPileTutors,
  evaluatePileTutorAssemblyAtTurn,
  antiSynergyClusterHash,
  computeLibraryZoneStayFactor,
  deckHasLibraryReturner,
  detectDeckComboWinOutlets,
} from "./combo-requirements";

export type ReachabilityRouteInput = {
  routeId: string;
  components: string[];
  templatePools: Array<{ templateId: number; matchedOracleIds: string[] }>;
  manaThreshold: number;
  requiredZones: string[];
  libraryZoneOracleIds?: string[];
  optionalLibraryStackerOracleIds?: string[];
  outletCategory: ComboOutletCategory;
};

/**
 * Pure whole-deck "at least one winning line available" reachability calculator.
 * Guarantees:
 * 1. Idempotence: duplicating an identical route produces zero reachability change.
 * 2. Interchangeable-component gain: merging routes that share k-1 core components increases slot copy density.
 * 3. Shared-bottleneck sensitivity: removing a shared core component simultaneously zeroes every dependent family.
 * 4. Shared single-use tutor discipline: a single tutor cannot satisfy two missing slots or an engine slot + outlet simultaneously.
 * 5. Exact union bounds: reports Fréchet lower bound, 2nd-order inclusion-exclusion estimate (using exact intersection slots),
 *    and Bonferroni upper bound — never naively summing probabilities or assuming independence.
 */
export function computeDeckWinLineReachability(params: {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffV4;
  policy: FeasibilityPolicy;
  verifiedRoutes: readonly ReachabilityRouteInput[];
  extraDrawPerTurn: number;
  graveyardSupplied: boolean;
  rejectedAntiClusterHashes: ReadonlySet<string>;
  pileTutors?: readonly PileTutorProfile[];
}): DeckWinLineReachability {
  const {
    basic,
    advanced,
    policy,
    verifiedRoutes,
    extraDrawPerTurn,
    graveyardSupplied,
    rejectedAntiClusterHashes,
  } = params;
  const pileTutors = params.pileTutors ?? detectPileTutors(basic);
  const librarySize = Math.max(1, 100 - basic.snapshot.commanders.length);
  const commanderIds = new Set(basic.snapshot.commanders.map((c) => c.oracleId));
  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const deckOutletOracleIds = detectDeckComboWinOutlets(basic);
  const hasLibReturner = deckHasLibraryReturner(basic);

  // Step 1: Strict deduplication by canonical component + template multiset (identical routes never double-count).
  type CanonicalRoute = {
    canonicalKey: string;
    routeIds: string[];
    components: string[];
    libraryZoneOracleIds: string[];
    optionalLibraryStackerOracleIds: string[];
    templatePools: Array<{ templateId: number; matchedOracleIds: string[] }>;
    manaThreshold: number;
    requiredZones: string[];
    outletCategory: ComboOutletCategory;
  };
  const dedupMap = new Map<string, CanonicalRoute>();
  for (const r of verifiedRoutes) {
    const sortedComps = [...new Set(r.components)].sort((a, b) => a.localeCompare(b));
    if (sortedComps.length === 0) continue;
    const tplKey = r.templatePools
      .map((t) => [...new Set(t.matchedOracleIds)].sort().join(","))
      .sort()
      .join("|");
    const canonicalKey = `${sortedComps.join("+")}::${tplKey}`;
    const existing = dedupMap.get(canonicalKey);
    if (!existing) {
      dedupMap.set(canonicalKey, {
        canonicalKey,
        routeIds: [r.routeId],
        components: sortedComps,
        libraryZoneOracleIds: [...new Set(r.libraryZoneOracleIds ?? [])].sort(),
        optionalLibraryStackerOracleIds: [
          ...new Set(r.optionalLibraryStackerOracleIds ?? []),
        ].sort(),
        templatePools: r.templatePools,
        manaThreshold: r.manaThreshold,
        requiredZones: [...new Set(r.requiredZones)],
        outletCategory: r.outletCategory,
      });
    } else {
      if (!existing.routeIds.includes(r.routeId)) existing.routeIds.push(r.routeId);
      existing.manaThreshold = Math.min(existing.manaThreshold, r.manaThreshold);
      if (r.outletCategory === "direct-win") existing.outletCategory = "direct-win";
    }
  }
  const canonicalRoutes = [...dedupMap.values()].sort((a, b) =>
    a.canonicalKey.localeCompare(b.canonicalKey),
  );

  // Step 2: Merge routes of identical size k (no extra templates) that share k-1 core components into
  // interchangeable-component families (e.g., Breach + Brain Freeze + {LED | Lotus Petal}).
  type MergedFamily = {
    familyId: string;
    routeIds: string[];
    coreOracleIds: string[];
    libraryZoneOracleIds: string[];
    optionalLibraryStackerOracleIds: string[];
    interchangeableSlotGroups: string[][];
    templatePools: Array<{ templateId: number; matchedOracleIds: string[] }>;
    manaThreshold: number;
    requiredZones: string[];
    outletCategory: ComboOutletCategory;
  };
  const mergedFamilies: MergedFamily[] = [];
  const usedCanonical = new Set<string>();

  // Group candidate families by every (k-1)-subset core key to find largest interchangeable clusters first.
  const coreCandidates = new Map<string, { core: string[]; routes: CanonicalRoute[] }>();
  for (const r of canonicalRoutes) {
    if (r.templatePools.length > 0 || r.components.length < 2) continue;
    for (let dropIdx = 0; dropIdx < r.components.length; dropIdx += 1) {
      const core = r.components.filter((_, idx) => idx !== dropIdx);
      const key = `${r.components.length}|${core.join("+")}`;
      const entry = coreCandidates.get(key) ?? { core, routes: [] };
      entry.routes.push(r);
      coreCandidates.set(key, entry);
    }
  }
  const sortedCoreClusters = [...coreCandidates.values()]
    .filter((c) => c.routes.length >= 2)
    .sort(
      (a, b) =>
        b.routes.length - a.routes.length || a.core.join("+").localeCompare(b.core.join("+")),
    );

  for (const cluster of sortedCoreClusters) {
    const available = cluster.routes.filter((r) => !usedCanonical.has(r.canonicalKey));
    if (available.length < 2) continue;
    const coreSet = new Set(cluster.core);
    const flexCards = [
      ...new Set(available.flatMap((r) => r.components.filter((id) => !coreSet.has(id)))),
    ].sort();
    for (const r of available) usedCanonical.add(r.canonicalKey);
    const routeIds = [...new Set(available.flatMap((r) => r.routeIds))].sort();
    const outletCategory: ComboOutletCategory = available.some(
      (r) => r.outletCategory === "direct-win",
    )
      ? "direct-win"
      : available[0].outletCategory;
    const sharedLibIds = cluster.core.filter((id) =>
      available.every((r) => r.libraryZoneOracleIds.includes(id)),
    );
    const sharedOptStackerIds = cluster.core.filter((id) =>
      available.every((r) => r.optionalLibraryStackerOracleIds.includes(id)),
    );
    mergedFamilies.push({
      familyId: `win-family:${hash({ core: cluster.core, flex: flexCards }).slice(0, 14)}`,
      routeIds,
      coreOracleIds: [...cluster.core].sort(),
      libraryZoneOracleIds: sharedLibIds,
      optionalLibraryStackerOracleIds: sharedOptStackerIds,
      interchangeableSlotGroups: [flexCards],
      templatePools: [],
      manaThreshold: Math.min(...available.map((r) => r.manaThreshold)),
      requiredZones: available.every((r) => r.requiredZones.includes("graveyard"))
        ? ["graveyard"]
        : [],
      outletCategory,
    });
  }

  for (const r of canonicalRoutes) {
    if (usedCanonical.has(r.canonicalKey)) continue;
    mergedFamilies.push({
      familyId: `win-family:${hash({ core: r.components, routeIds: r.routeIds }).slice(0, 14)}`,
      routeIds: [...r.routeIds].sort(),
      coreOracleIds: [...r.components],
      libraryZoneOracleIds: r.libraryZoneOracleIds,
      optionalLibraryStackerOracleIds: r.optionalLibraryStackerOracleIds,
      interchangeableSlotGroups: [],
      templatePools: r.templatePools,
      manaThreshold: r.manaThreshold,
      requiredZones: r.requiredZones,
      outletCategory: r.outletCategory,
    });
  }

  // Shared bottlenecks: core oracleIds appearing in >= 2 merged families or >= 2 canonical routes.
  const routeCoreFreq = new Map<string, number>();
  for (const r of canonicalRoutes) {
    for (const oid of r.components) routeCoreFreq.set(oid, (routeCoreFreq.get(oid) ?? 0) + 1);
  }
  const sharedBottleneckOracleIds = [...routeCoreFreq.entries()]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([oid]) => oid);

  const activeAntiRelations = advanced.mechanisms.relations.filter(
    (r) =>
      r.polarity === "anti-synergy" &&
      !rejectedAntiClusterHashes.has(antiSynergyClusterHash(r.family, r.from.oracleId)),
  );

  const buildFamilySlotSpecsAtTurn = (
    fam: MergedFamily,
    turn: number,
    includeOutletSlot: boolean,
  ): { slots: SlotSpec[]; allOracleIds: string[]; zoneFactor: number; possible: boolean } => {
    const expectedManaNow = expectedManaAtTurn(basic, turn, policy.openingHandSize);
    const expectedManaPrev =
      turn > 1 ? expectedManaAtTurn(basic, turn - 1, policy.openingHandSize) : 0;
    const findTutors = (poolOracleIds: string[]): Array<{ oracleId: string; quantity: number }> => {
      const tutors: SlotSpec["matchingTutorOracles"] = [];
      const seen = new Set<string>();
      for (const pool of basic.staticSearchPools) {
        if (pool.status !== "exact" && pool.status !== "typed-upper-bound") continue;
        if (!poolOracleIds.some((id) => pool.candidateOracleIds?.includes(id))) continue;
        if (seen.has(pool.oracleId)) continue;
        const tutorFact = factByOracle.get(pool.oracleId);
        if (!tutorFact) continue;
        const mode =
          basic.schemaVersion === "BasicAnalysisHandoff@9"
            ? projectTutorAccessModeForPool(basic, pool)
            : null;
        if (
          basic.schemaVersion === "BasicAnalysisHandoff@9" &&
          (pool.status !== "exact" || !mode || !mode.qualifiers.includes(pool.qualifier))
        )
          continue;
        const tutorMv = mode?.mana ?? getEffectiveCastableCost(tutorFact).manaValue;
        const castableEarlier =
          turn > 1 && tutorMv <= Math.max(turn - 1, Math.floor(expectedManaPrev));
        const castableSameTurn =
          turn >= 2 &&
          tutorMv <= Math.floor(expectedManaNow) &&
          (tutorMv <= 2 || expectedManaNow >= tutorMv + 2);
        if (!castableEarlier && !castableSameTurn) continue;
        seen.add(pool.oracleId);
        if (mode?.destination === "library-top" && !castableEarlier) continue;
        tutors.push({
          oracleId: pool.oracleId,
          quantity: tutorFact.quantity,
          ...(mode ? { readinessDiscount: mode.readinessDiscount } : {}),
        });
      }
      return tutors;
    };

    const slots: SlotSpec[] = [];
    let possible = true;
    const claimed = new Set<string>();

    const pushGroupSlot = (slotId: string, oracleIds: string[]) => {
      const presentIds = oracleIds.filter((id) => factByOracle.has(id) && !claimed.has(id));
      const inCommandZone = presentIds.some((id) => commanderIds.has(id));
      const mainIds = presentIds.filter((id) => !commanderIds.has(id));
      for (const id of mainIds) claimed.add(id);
      const directCopies = inCommandZone
        ? 0
        : mainIds.reduce((sum, id) => sum + (factByOracle.get(id)?.quantity ?? 0), 0);
      if (!inCommandZone && directCopies <= 0) {
        possible = false;
        return;
      }
      const matchingTutorOracles = inCommandZone ? [] : findTutors(mainIds);
      slots.push({
        slotId,
        oracleIds: inCommandZone ? presentIds.filter((id) => commanderIds.has(id)) : mainIds,
        inCommandZone,
        directCopies,
        tutorCopies: matchingTutorOracles.reduce((s, t) => s + t.quantity, 0),
        matchingTutorOracles,
      });
    };

    for (let i = 0; i < fam.coreOracleIds.length; i += 1) {
      if (
        fam.libraryZoneOracleIds.includes(fam.coreOracleIds[i]) ||
        fam.optionalLibraryStackerOracleIds.includes(fam.coreOracleIds[i])
      ) {
        continue;
      }
      pushGroupSlot(`core:${i}:${fam.coreOracleIds[i]}`, [fam.coreOracleIds[i]]);
    }
    for (let i = 0; i < fam.interchangeableSlotGroups.length; i += 1) {
      pushGroupSlot(`flex:${i}`, fam.interchangeableSlotGroups[i]);
    }
    for (let i = 0; i < fam.templatePools.length; i += 1) {
      pushGroupSlot(
        `tpl:${i}:${fam.templatePools[i].templateId}`,
        fam.templatePools[i].matchedOracleIds,
      );
    }

    if (
      includeOutletSlot &&
      (fam.outletCategory === "repeatable-resource-needs-outlet" ||
        fam.outletCategory === "finite-benefit")
    ) {
      // If a participating card in the family is already an outlet, or commander is an outlet, no extra mainboard draw slot is needed.
      const famMemberSet = new Set([...fam.coreOracleIds, ...fam.interchangeableSlotGroups.flat()]);
      const alreadyHasOutlet = deckOutletOracleIds.some(
        (id) => famMemberSet.has(id) || commanderIds.has(id),
      );
      if (!alreadyHasOutlet) {
        if (deckOutletOracleIds.length === 0) {
          possible = false;
        } else {
          pushGroupSlot("win-outlet", deckOutletOracleIds);
        }
      }
    }

    const castableOracleIds = [
      ...new Set([...fam.coreOracleIds, ...fam.interchangeableSlotGroups.flat()]),
    ].filter(
      (id) =>
        !fam.libraryZoneOracleIds.includes(id) && !fam.optionalLibraryStackerOracleIds.includes(id),
    );
    const allOracleIds = [
      ...new Set([...fam.coreOracleIds, ...fam.interchangeableSlotGroups.flat()]),
    ];
    const slotSet = new Set(allOracleIds);
    const zoneSupplySatisfied = !fam.requiredZones.includes("graveyard") || graveyardSupplied;
    const staxHits = new Set(
      activeAntiRelations
        .filter(
          (r) =>
            r.family === "stax-self-conflict" &&
            (slotSet.has(r.from.oracleId) || slotSet.has(r.to.oracleId)),
        )
        .map((r) => r.from.oracleId),
    ).size;
    const isSameTurnLibraryCombo = fam.libraryZoneOracleIds.length > 0;
    const wipeHits = isSameTurnLibraryCombo
      ? 0
      : new Set(
          activeAntiRelations
            .filter(
              (r) =>
                r.family === "symmetric-wipe-exposure" &&
                (slotSet.has(r.from.oracleId) || slotSet.has(r.to.oracleId)),
            )
            .map((r) => r.from.oracleId),
        ).size;
    const zoneFactor = clamp01(
      (zoneSupplySatisfied ? 1 : policy.zoneSupplyUnmetFactor) *
        Math.max(
          0.25,
          1 -
            staxHits * policy.staxConflictPenaltyPerHit -
            wipeHits * policy.wipeExposurePenaltyPerHit,
        ),
    );
    return {
      slots,
      allOracleIds: castableOracleIds.length > 0 ? castableOracleIds : allOracleIds,
      zoneFactor,
      possible,
    };
  };

  // Deduplicate union of two families' slots to compute exact P(F_i ∩ F_j) (preserving shared cores, shared single-use tutors, and shared pile tutors).
  const evaluateIntersectionAtTurn = (
    a: {
      slots: SlotSpec[];
      allOracleIds: string[];
      zoneFactor: number;
      possible: boolean;
      manaProb: number;
      pileLineProbByTutor: ReadonlyMap<string, number>;
    },
    b: {
      slots: SlotSpec[];
      allOracleIds: string[];
      zoneFactor: number;
      possible: boolean;
      manaProb: number;
      pileLineProbByTutor: ReadonlyMap<string, number>;
    },
    draws: number,
  ): number => {
    if (!a.possible || !b.possible) return 0;
    const unionMainSlots: SlotSpec[] = [];
    const seenKeys = new Set<string>();
    for (const s of [...a.slots, ...b.slots]) {
      if (s.inCommandZone) continue;
      const key = [...s.oracleIds].sort().join(",");
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      unionMainSlots.push(s);
    }
    const naturalAcq = calculateRouteSlotsAcquisition(
      librarySize,
      draws,
      unionMainSlots,
      policy.tutorAccessDiscount,
      basic,
    );
    let sharedPileComplement = 1;
    let bestSharedPile = 0;
    for (const [tutorId, probA] of a.pileLineProbByTutor.entries()) {
      const probB = b.pileLineProbByTutor.get(tutorId);
      if (probB !== undefined && probB > 0) {
        sharedPileComplement *= 1 - Math.min(probA, probB);
        bestSharedPile = Math.max(bestSharedPile, Math.min(probA, probB));
      }
    }
    const sharedPileOverlap =
      basic.schemaVersion === "BasicAnalysisHandoff@9"
        ? bestSharedPile
        : clamp01(1 - sharedPileComplement);
    const acq =
      basic.schemaVersion === "BasicAnalysisHandoff@9"
        ? boundDependentAccessUnion(naturalAcq, sharedPileOverlap).estimate
        : clamp01(1 - (1 - naturalAcq) * (1 - sharedPileOverlap));
    return clamp01(acq * Math.min(a.manaProb, b.manaProb) * Math.min(a.zoneFactor, b.zoneFactor));
  };

  const famEngByTurn = mergedFamilies.map(() => new Map<number, number>());
  const famWinByTurn = mergedFamilies.map(() => new Map<number, number>());
  const timeline: DeckWinLineReachability["timeline"] = [];
  const accessEventTimeline: NonNullable<
    DeckWinLineReachability["accessEventAnalysis"]
  >["timeline"] = [];
  let earliestAnyEngineTurn: number | null = null;
  let typicalAnyEngineTurn: number | null = null;
  let earliestAnyWinLineTurn: number | null = null;
  let typicalAnyWinLineTurn: number | null = null;

  for (let turn = 1; turn <= policy.maxTurnHorizon; turn += 1) {
    const draws = Math.min(
      librarySize,
      Math.round(policy.openingHandSize + (turn - 1) + Math.max(0, turn - 2) * extraDrawPerTurn),
    );

    const engStates = mergedFamilies.map((fam, idx) => {
      const spec = buildFamilySlotSpecsAtTurn(fam, turn, false);
      const manaProb = spec.possible
        ? estimateManaPaymentProbability(
            basic,
            spec.allOracleIds,
            fam.manaThreshold,
            turn,
            policy.openingHandSize,
          )
        : 0;
      const mainSlots = spec.slots.filter((s) => !s.inCommandZone);
      const naturalAcq = spec.possible
        ? calculateRouteSlotsAcquisition(
            librarySize,
            draws,
            mainSlots,
            policy.tutorAccessDiscount,
            basic,
          )
        : 0;
      const pileEval = spec.possible
        ? evaluatePileTutorAssemblyAtTurn({
            basic,
            pileTutors,
            mainboardSlots: mainSlots,
            allRouteOracleIds: spec.allOracleIds,
            requiredZones: fam.requiredZones,
            librarySize,
            draws,
            turn,
            policy,
          })
        : { pileAssemblyProb: 0, lineProbByTutorOracle: new Map<string, number>() };
      const acq =
        basic.schemaVersion === "BasicAnalysisHandoff@9"
          ? boundDependentAccessUnion(naturalAcq, pileEval.pileAssemblyProb).estimate
          : clamp01(1 - (1 - naturalAcq) * (1 - pileEval.pileAssemblyProb));
      const libStay = computeLibraryZoneStayFactor({
        librarySize,
        draws,
        libraryZoneCount: fam.libraryZoneOracleIds.length,
        hasLibraryReturner: hasLibReturner,
      });
      const p = spec.possible ? clamp01(acq * libStay * manaProb * spec.zoneFactor) : 0;
      famEngByTurn[idx].set(turn, p);
      return { ...spec, manaProb, p, pileLineProbByTutor: pileEval.lineProbByTutorOracle };
    });

    const winStates = mergedFamilies.map((fam, idx) => {
      const spec = buildFamilySlotSpecsAtTurn(fam, turn, true);
      const manaProb = spec.possible
        ? estimateManaPaymentProbability(
            basic,
            spec.allOracleIds,
            fam.manaThreshold,
            turn,
            policy.openingHandSize,
          )
        : 0;
      const mainSlots = spec.slots.filter((s) => !s.inCommandZone);
      const naturalAcq = spec.possible
        ? calculateRouteSlotsAcquisition(
            librarySize,
            draws,
            mainSlots,
            policy.tutorAccessDiscount,
            basic,
          )
        : 0;
      const pileEval = spec.possible
        ? evaluatePileTutorAssemblyAtTurn({
            basic,
            pileTutors,
            mainboardSlots: mainSlots,
            allRouteOracleIds: spec.allOracleIds,
            requiredZones: fam.requiredZones,
            librarySize,
            draws,
            turn,
            policy,
          })
        : { pileAssemblyProb: 0, lineProbByTutorOracle: new Map<string, number>() };
      const acq =
        basic.schemaVersion === "BasicAnalysisHandoff@9"
          ? boundDependentAccessUnion(naturalAcq, pileEval.pileAssemblyProb).estimate
          : clamp01(1 - (1 - naturalAcq) * (1 - pileEval.pileAssemblyProb));
      const libStay = computeLibraryZoneStayFactor({
        librarySize,
        draws,
        libraryZoneCount: fam.libraryZoneOracleIds.length,
        hasLibraryReturner: hasLibReturner,
      });
      const p = spec.possible ? clamp01(acq * libStay * manaProb * spec.zoneFactor) : 0;
      famWinByTurn[idx].set(turn, p);
      return { ...spec, manaProb, p, pileLineProbByTutor: pileEval.lineProbByTutorOracle };
    });

    const aggregateUnion = (states: typeof engStates) => {
      if (basic.schemaVersion === "BasicAnalysisHandoff@9") {
        // A physical source may satisfy separate alternative-route events without
        // being spent twice within either route. Concatenating their slots is not
        // an intersection; payment and zone marginals also lack a joint state.
        const bounds = boundAccessEventUnion(states.map((state) => state.p));
        return {
          lower: round4(bounds.lower),
          est: round4(bounds.estimate),
          upper: round4(bounds.upper),
        };
      }
      if (states.length === 0) return { lower: 0, est: 0, upper: 0 };
      const lower = Math.max(...states.map((s) => s.p));
      const sum = states.reduce((acc, s) => acc + s.p, 0);
      const upper = clamp01(sum);
      if (states.length === 1) return { lower, est: lower, upper: lower };
      let pairwiseOverlap = 0;
      for (let i = 0; i < states.length; i += 1) {
        for (let j = i + 1; j < states.length; j += 1) {
          pairwiseOverlap += evaluateIntersectionAtTurn(states[i], states[j], draws);
        }
      }
      const est = Math.max(lower, Math.min(upper, sum - pairwiseOverlap));
      return { lower: round4(lower), est: round4(est), upper: round4(upper) };
    };

    if (basic.schemaVersion === "BasicAnalysisHandoff@9" && [5, 7, 10].includes(turn)) {
      const calculateEventUnion = (states: typeof engStates) => {
        const possible = states.filter((state) => state.possible);
        if (!possible.length)
          return {
            naturalSourceUnion: 0,
            eligibleTutorSourceUnion: 0,
            visitedStates: 0,
            transitions: 0,
          };
        const sources = possible.map((state, index) => {
          const slots = state.slots.filter((slot) => !slot.inCommandZone);
          return {
            eventId: "family:" + index,
            slotCount: slots.length,
            ...collectRoleAwareAccessSources(basic, slots, policy.tutorAccessDiscount),
          };
        });
        const natural = calculateSlotAccessEvents({
          librarySize,
          draws,
          combination: "any",
          events: sources.map((source) => ({ ...source, cards: source.directCards })),
        });
        const eligible = calculateSlotAccessEvents({
          librarySize,
          draws,
          combination: "any",
          events: sources.map((source) => {
            const cards = new Map(source.directCards.map((card) => [card.oracleId, card]));
            for (const tutor of source.tutors) {
              const previous = cards.get(tutor.oracleId);
              if (previous && previous.copies !== tutor.copies)
                throw new Error("Access event source quantity mismatch");
              cards.set(tutor.oracleId, {
                ...tutor,
                slotMask: tutor.slotMask | (previous?.slotMask ?? 0),
              });
            }
            return { ...source, cards: [...cards.values()] };
          }),
        });
        return {
          naturalSourceUnion: natural.probability,
          eligibleTutorSourceUnion: eligible.probability,
          visitedStates: natural.visitedStates + eligible.visitedStates,
          transitions: natural.transitions + eligible.transitions,
        };
      };
      accessEventTimeline.push({
        turn,
        draws,
        engine: calculateEventUnion(engStates),
        winConverted: calculateEventUnion(winStates),
      });
    }

    const engAgg = aggregateUnion(engStates);
    const winAgg = aggregateUnion(winStates);

    if (earliestAnyEngineTurn === null && engAgg.est >= policy.earlySuccessThreshold)
      earliestAnyEngineTurn = turn;
    if (typicalAnyEngineTurn === null && engAgg.est >= policy.typicalSuccessThreshold)
      typicalAnyEngineTurn = turn;
    if (earliestAnyWinLineTurn === null && winAgg.est >= policy.earlySuccessThreshold)
      earliestAnyWinLineTurn = turn;
    if (typicalAnyWinLineTurn === null && winAgg.est >= policy.typicalSuccessThreshold)
      typicalAnyWinLineTurn = turn;

    timeline.push({
      turn,
      engineLowerBound: engAgg.lower,
      engineEstimate: engAgg.est,
      engineUpperBound: engAgg.upper,
      winConvertedLowerBound: winAgg.lower,
      winConvertedEstimate: winAgg.est,
      winConvertedUpperBound: winAgg.upper,
    });
  }

  const familiesOut = mergedFamilies.map((fam, idx) => ({
    familyId: fam.familyId,
    routeIds: fam.routeIds,
    coreOracleIds: fam.coreOracleIds,
    interchangeableSlotGroups: fam.interchangeableSlotGroups,
    outletCategory: fam.outletCategory,
    requiresSeparateOutlet:
      fam.outletCategory === "repeatable-resource-needs-outlet" ||
      fam.outletCategory === "finite-benefit",
    manaThreshold: fam.manaThreshold,
    turn5EngineProbability: round4(famEngByTurn[idx].get(5) ?? 0),
    turn7EngineProbability: round4(famEngByTurn[idx].get(7) ?? 0),
    turn10EngineProbability: round4(famEngByTurn[idx].get(10) ?? 0),
    turn5WinConvertedProbability: round4(famWinByTurn[idx].get(5) ?? 0),
    turn7WinConvertedProbability: round4(famWinByTurn[idx].get(7) ?? 0),
    turn10WinConvertedProbability: round4(famWinByTurn[idx].get(10) ?? 0),
  }));

  const precisionNote =
    basic.schemaVersion === "BasicAnalysisHandoff@9"
      ? "Dependency bounds over model-estimated family marginals. The conservative estimate selects the strongest single family; joint payment, zones and overlapping alternatives need a shared state model before a tighter union can be asserted."
      : mergedFamilies.length === 0
        ? "No rules-verified combo families present in the deck."
        : mergedFamilies.length <= 2
          ? "Exact analytical hypergeometric union over deduplicated interchangeable-component families with shared single-use tutor constraints."
          : "Reported as exact Fréchet lower bound, pairwise inclusion-exclusion overlap-corrected estimate, and Bonferroni upper bound across merged families (never summing routes naively or assuming independence).";

  return {
    schemaVersion: "DeckWinLineReachability@1",
    ...(basic.schemaVersion === "BasicAnalysisHandoff@9"
      ? {
          accessEventAnalysis: {
            scope: "sampled-component-access" as const,
            policyVersion: ACCESS_EVENT_POLICY.version,
            assumptions: [
              "Each sampled physical source fills at most one required slot within a route event.",
              "Alternative route events are evaluated on the same hand; their witnesses do not represent simultaneous execution.",
              "The natural-source case excludes tutors; the eligible-source case assumes each selected supported tutor can supply its declared slot.",
              "Draw count is the declared D-14 opportunity estimate. Mana payment, command-zone deployment, library-stay constraints, zone transitions and opponent interference are outside these access events.",
            ],
            timeline: accessEventTimeline,
          },
        }
      : {}),
    evaluationMethod:
      basic.schemaVersion === "BasicAnalysisHandoff@9"
        ? "dependent-family-marginal-bounds"
        : "deduplicated-family-inclusion-exclusion-bounds",
    precisionNote,
    uniqueVerifiedRouteCount: canonicalRoutes.length,
    mergedFamilyCount: mergedFamilies.length,
    sharedBottleneckOracleIds,
    deckOutletOracleIds,
    families: familiesOut,
    timeline,
    earliestAnyEngineTurn,
    typicalAnyEngineTurn,
    earliestAnyWinLineTurn,
    typicalAnyWinLineTurn,
  };
}
