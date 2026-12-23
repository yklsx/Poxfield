import {
  type BoundSearchPoolInput,
  type SearchPoolBinding,
  type RoleAwareBasicHandoff as BasicAnalysisHandoffV7,
} from "../../../01-basic-analysis/basic-v2";
import {
  classifyFastManaLand,
  computeManaCostMv,
  getEffectiveCastableCost,
} from "../../../01-basic-analysis/mana-v2";
import { type AdvancedAnalysisHandoffV4 } from "../../../02-advanced-analysis/workflow-v2";
import { calculateSlotAccessBounds, tutorReadinessDiscount } from "../../kernel/slot-acquisition";
import { type FeasibilityPolicy, type RouteFeasibility } from "../../contracts";
import { hypergeometricAtLeast } from "@/lib/tier0/mana";
import { analyzeFiniteAccessPolicy } from "@/lib/analysis-feasibility/finite-access-policy";

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function round4(value: number): number {
  return Math.round(clamp01(value) * 10_000) / 10_000;
}

export function round2(value: number): number {
  return Math.round(Math.max(0, value) * 100) / 100;
}

export type SlotSpec = {
  slotId: string;
  oracleIds: string[];
  inCommandZone: boolean;
  directCopies: number;
  tutorCopies: number;
  matchingTutorOracles: Array<{ oracleId: string; quantity: number; readinessDiscount?: number }>;
};

export function hypergeometricExact(N: number, K: number, n: number, k: number): number {
  if (k < 0 || k > K || k > n || n - k > N - K) return 0;
  if (k === 0) return clamp01(1 - hypergeometricAtLeast(N, K, n, 1));
  return clamp01(hypergeometricAtLeast(N, K, n, k) - hypergeometricAtLeast(N, K, n, k + 1));
}

/**
 * Exact inclusion-exclusion acquisition probability for up to 4 distinct mainboard slots,
 * conditioning on the exact count of SHARED tutors drawn so a single tutor copy can NEVER
 * simultaneously satisfy two missing slots. Falls back to amortized sequential product for > 4 slots.
 */
export function calculateMultiSlotAcquisition(
  librarySize: number,
  draws: number,
  mainboardSlots: Array<{
    directCopies: number;
    exclusiveTutorCopies?: number;
    hasSharedTutor?: boolean;
  }>,
  sharedTutorEffectiveCopies = 0,
): number {
  const m = mainboardSlots.length;
  if (m === 0) return 1;
  if (librarySize <= 0 || draws <= 0) return 0;

  const effShared = Math.max(0, Math.min(librarySize, Math.round(sharedTutorEffectiveCopies)));
  const ownCopies = mainboardSlots.map((s) =>
    Math.max(0, Math.round(s.directCopies + (s.exclusiveTutorCopies ?? 0))),
  );
  const sumOwn = ownCopies.reduce((a, b) => a + b, 0);
  const boundedShared = Math.min(effShared, Math.max(0, librarySize - sumOwn));

  if (m <= 4) {
    const remN = Math.max(0, librarySize - boundedShared);
    const totalMasks = 1 << m;
    const maxT = Math.min(draws, boundedShared);

    // Precompute bitcounts and whether every slot in a miss-mask is coverable by the shared tutor pool.
    const bitCount = new Array<number>(totalMasks).fill(0);
    const maskCoverable = new Array<boolean>(totalMasks).fill(true);
    const maskCopies = new Array<number>(totalMasks).fill(0);
    for (let mask = 0; mask < totalMasks; mask += 1) {
      let bits = 0;
      let copies = 0;
      let coverable = true;
      for (let i = 0; i < m; i += 1) {
        if ((mask & (1 << i)) !== 0) {
          bits += 1;
          copies += ownCopies[i];
          if (!mainboardSlots[i].hasSharedTutor) coverable = false;
        }
      }
      bitCount[mask] = bits;
      maskCopies[mask] = copies;
      maskCoverable[mask] = coverable;
    }

    const probSuccessGivenSharedCount = (t: number): number => {
      const remDraws = draws - t;
      if (remDraws < 0) return 0;
      if (remN === 0) {
        return t >= m && maskCoverable[totalMasks - 1] ? 1 : 0;
      }

      // Compute P(miss ALL slots in A) for every subset A of [m]
      const probMissAll = new Array<number>(totalMasks).fill(0);
      const boundedDraws = Math.min(remDraws, remN);
      for (let mask = 0; mask < totalMasks; mask += 1) {
        const excluded = Math.min(remN, maskCopies[mask]);
        probMissAll[mask] =
          excluded === 0 ? 1 : clamp01(1 - hypergeometricAtLeast(remN, excluded, boundedDraws, 1));
      }

      // Sum exact probabilities P(exact missed set == M) over all coverable M with |M| <= t
      let condProb = 0;
      for (let M = 0; M < totalMasks; M += 1) {
        if (bitCount[M] > t || !maskCoverable[M]) continue;
        let exactM = 0;
        for (let A = M; A < totalMasks; A = (A + 1) | M) {
          const sign = (bitCount[A] - bitCount[M]) % 2 === 0 ? 1 : -1;
          exactM += sign * probMissAll[A];
        }
        condProb += Math.max(0, exactM);
      }
      return clamp01(condProb);
    };

    if (boundedShared === 0) {
      return probSuccessGivenSharedCount(0);
    }

    let totalProb = 0;
    const capT = Math.min(maxT, m);
    for (let t = 0; t < capT; t += 1) {
      const pT = hypergeometricExact(librarySize, boundedShared, Math.min(draws, librarySize), t);
      if (pT > 0) totalProb += pT * probSuccessGivenSharedCount(t);
    }
    // Group all t >= capT into one exact tail probability (since t >= m provides the same coverage as t = m)
    const pTail =
      capT === 0
        ? 1
        : hypergeometricAtLeast(librarySize, boundedShared, Math.min(draws, librarySize), capT);
    if (pTail > 0) {
      // When capT < m (i.e. maxT < m), pTail is just t = maxT; when capT == m, condition on t >= m (use capT)
      totalProb += pTail * probSuccessGivenSharedCount(capT);
    }
    return clamp01(totalProb);
  }

  // Fallback for > 4 slots: amortize shared tutors across slots instead of double-counting full pool per slot
  const amortizedSharedPerSlot = boundedShared / m;
  let product = 1;
  for (let i = 0; i < m; i += 1) {
    const remainingLib = Math.max(1, librarySize - i);
    const remainingDraws = Math.max(1, draws - i);
    const copies = ownCopies[i] + (mainboardSlots[i].hasSharedTutor ? amortizedSharedPerSlot : 0);
    const pSlot = hypergeometricAtLeast(
      remainingLib,
      Math.min(remainingLib, Math.max(1, Math.round(copies))),
      Math.min(remainingDraws, remainingLib),
      1,
    );
    product *= pSlot;
  }
  return clamp01(product);
}

export function projectTutorAccessMode(
  basic: BasicAnalysisHandoffV7,
  oracleId: string,
  search?: Pick<SearchPoolBinding, "definitionId" | "locator">,
) {
  if (basic.schemaVersion !== "BasicAnalysisHandoff@9") return null;
  const fact = basic.cardFacts.find((f) => f.oracleId === oracleId);
  if (!fact || fact.zone !== "main") return null;
  const roles = basic.roleEffectiveness.roles.filter(
    (r) =>
      r.oracleId === oracleId &&
      r.family === "tutor" &&
      r.operation === "search" &&
      r.status === "confirmed" &&
      (!search || (r.definitionId === search.definitionId && r.locator === search.locator)),
  );
  if (roles.length !== 1 || roles[0].amount !== 1) return null;
  const role = roles[0];
  const profile = basic.intrinsicCapabilities.cards.find((c) => c.oracleId === oracleId)!;
  const ability = profile.profile.abilities[Number(role.locator.split("/")[2])];
  if (
    !("instructions" in ability) ||
    !("queries" in ability) ||
    !("conditions" in ability) ||
    ability.conditions.length > 0
  )
    return null;
  if (
    ability.kind === "activated" &&
    (role.activationMana === null ||
      !("costs" in ability) ||
      ability.costs.some((c) => !["mana", "tap-source"].includes(c.kind)))
  )
    return null;
  if (!["spell", "triggered", "activated"].includes(ability.kind)) return null;
  if (["RoleEvidence@8", "RoleEvidence@9"].includes(basic.roleEffectiveness.schemaVersion)) {
    const bound = basic.roleEffectiveness.tutorUseFacts?.find(
      (use) =>
        use.oracleId === oracleId &&
        use.definitionId === role.definitionId &&
        use.locator === role.locator,
    );
    const ownEntry =
      ability.kind === "triggered" &&
      ability.events.length === 1 &&
      ability.events.every(
        (event) =>
          event.kind === "zone-change" &&
          /\benters(?: the battlefield)?\.?$/i.test(event.statement.trim()) &&
          event.queryKeys.length === 1 &&
          event.queryKeys.every((key) =>
            ability.queries.some(
              (query) =>
                query.queryKey === key &&
                query.kind === "objects" &&
                query.selection === "source" &&
                query.location.kind === "zone" &&
                query.location.zone === "battlefield",
            ),
          ),
      );
    if (
      !bound ||
      !bound.destination ||
      bound.destination === "graveyard" ||
      bound.castingManaStatus !== "fixed" ||
      bound.castingMana === null ||
      bound.activationManaStatus !== "fixed" ||
      bound.activationMana === null ||
      bound.additionalCastingPayments.length ||
      bound.activationPayments.some((payment) => !["mana", "tap-source"].includes(payment.kind)) ||
      (ability.kind === "triggered" && !ownEntry)
    )
      return null;
    const mana = bound.castingMana + bound.activationMana,
      instant = bound.timing === "priority";
    return {
      mana,
      destination: bound.destination,
      qualifiers: bound.targets.map((target) => target.qualifier),
      readinessDiscount: tutorReadinessDiscount({
        mana,
        destination: bound.destination,
        instant,
        repeatable: role.repeatable,
      }),
    };
  }
  const statements = ability.instructions
    .filter((i) => "operation" in i && i.operation === "move-zone")
    .map((i) => ("statement" in i ? i.statement : ""))
    .join(" ");
  const destinations: Array<"hand" | "battlefield" | "library-top"> = [];
  if (/\b(?:into|to) your hand\b/i.test(statements)) destinations.push("hand");
  if (/\bonto the battlefield\b/i.test(statements)) destinations.push("battlefield");
  if (/\btop of (?:your |the )?library\b/i.test(statements)) destinations.push("library-top");
  if (destinations.length !== 1 || /\bgraveyard\b/i.test(statements)) return null;
  const face = fact.faces.find((f) => f.faceIndex === role.faceIndex)!;
  if (!face.manaCost || face.hasVariableMana) return null;
  const mana =
    computeManaCostMv(face.manaCost) + (ability.kind === "activated" ? role.activationMana! : 0);
  const instant = face.cardTypes.includes("Instant") || fact.keywords.includes("Flash");
  const instruction = ability.instructions[Number(role.locator.split("/")[4])];
  const qualifiers = ability.queries
    .filter(
      (q) =>
        "queryKeys" in instruction &&
        instruction.queryKeys.includes(q.queryKey) &&
        q.kind === "objects" &&
        q.location.kind === "zone" &&
        q.location.zone === "library",
    )
    .map((q) => ("qualifier" in q ? (q.qualifier ?? null) : null));
  return {
    mana,
    destination: destinations[0],
    qualifiers,
    readinessDiscount: tutorReadinessDiscount({
      mana,
      destination: destinations[0],
      instant,
      repeatable: role.repeatable,
    }),
  };
}

export function projectTutorAccessModeForPool(
  basic: BasicAnalysisHandoffV7,
  pool: BoundSearchPoolInput,
) {
  return pool.searchBinding
    ? projectTutorAccessMode(basic, pool.oracleId, pool.searchBinding)
    : null;
}

export function collectRoleAwareAccessSources(
  basic: BasicAnalysisHandoffV7,
  slots: SlotSpec[],
  defaultDiscount: number,
) {
  const facts = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const direct = new Map<string, { oracleId: string; copies: number; slotMask: number }>();
  const tutors = new Map<
    string,
    { oracleId: string; copies: number; slotMask: number; discount: number }
  >();
  slots.forEach((slot, index) => {
    for (const oracleId of slot.oracleIds) {
      const fact = facts.get(oracleId);
      if (!fact || fact.zone !== "main")
        throw new Error("Unbound mainboard slot source: " + oracleId);
      const previous = direct.get(oracleId);
      direct.set(oracleId, {
        oracleId,
        copies: fact.quantity,
        slotMask: (previous?.slotMask ?? 0) | (1 << index),
      });
    }
    for (const source of slot.matchingTutorOracles) {
      const previous = tutors.get(source.oracleId);
      if (previous && previous.copies !== source.quantity)
        throw new Error("Inconsistent shared tutor copies");
      tutors.set(source.oracleId, {
        oracleId: source.oracleId,
        copies: source.quantity,
        slotMask: (previous?.slotMask ?? 0) | (1 << index),
        discount: source.readinessDiscount ?? defaultDiscount,
      });
    }
  });
  const copies = [...tutors.values()].reduce((sum, source) => sum + source.copies, 0);
  const readinessDiscount =
    copies > 0
      ? [...tutors.values()].reduce((sum, source) => sum + source.copies * source.discount, 0) /
        copies
      : 0;
  return { directCards: [...direct.values()], tutors: [...tutors.values()], readinessDiscount };
}

export function calculateRoleAwareAcquisition(
  basic: BasicAnalysisHandoffV7,
  librarySize: number,
  draws: number,
  slots: SlotSpec[],
  defaultDiscount: number,
) {
  return calculateSlotAccessBounds({
    librarySize,
    draws,
    slotCount: slots.length,
    ...collectRoleAwareAccessSources(basic, slots, defaultDiscount),
  });
}

export function calculateRouteSlotsAcquisition(
  librarySize: number,
  draws: number,
  mainboardSlots: SlotSpec[],
  tutorAccessDiscount: number,
  basic?: BasicAnalysisHandoffV7,
): number {
  if (basic?.schemaVersion === "BasicAnalysisHandoff@9")
    return calculateRoleAwareAcquisition(
      basic,
      librarySize,
      draws,
      mainboardSlots,
      tutorAccessDiscount,
    ).estimate;
  if (mainboardSlots.length === 0) return 1;
  const directOracleSet = new Set(mainboardSlots.flatMap((s) => s.oracleIds));
  const tutorSlotCount = new Map<string, { quantity: number; slotIndexes: number[] }>();
  for (let idx = 0; idx < mainboardSlots.length; idx += 1) {
    for (const tutor of mainboardSlots[idx].matchingTutorOracles) {
      // Do not double-count a card that is already a direct copy of one of the route's slots
      if (directOracleSet.has(tutor.oracleId)) continue;
      const entry = tutorSlotCount.get(tutor.oracleId) ?? {
        quantity: tutor.quantity,
        slotIndexes: [],
      };
      entry.slotIndexes.push(idx);
      tutorSlotCount.set(tutor.oracleId, entry);
    }
  }

  const exclusiveRaw = new Array<number>(mainboardSlots.length).fill(0);
  const hasSharedTutor = new Array<boolean>(mainboardSlots.length).fill(false);
  let sharedRaw = 0;

  for (const { quantity, slotIndexes } of tutorSlotCount.values()) {
    if (slotIndexes.length === 1) {
      exclusiveRaw[slotIndexes[0]] += quantity;
    } else if (slotIndexes.length >= 2) {
      sharedRaw += quantity;
      for (const idx of slotIndexes) hasSharedTutor[idx] = true;
    }
  }

  return calculateMultiSlotAcquisition(
    librarySize,
    draws,
    mainboardSlots.map((slot, idx) => ({
      directCopies: slot.directCopies,
      exclusiveTutorCopies: exclusiveRaw[idx] * tutorAccessDiscount,
      hasSharedTutor: hasSharedTutor[idx],
    })),
    sharedRaw * tutorAccessDiscount,
  );
}

export function tryFiniteCrossCheck(
  librarySize: number,
  mainboardSlots: SlotSpec[],
  policy: FeasibilityPolicy,
): RouteFeasibility["finiteCrossCheck"] {
  const checkTurn = 5;
  const draws = policy.openingHandSize + (checkTurn - 1);
  if (mainboardSlots.length === 0) {
    return {
      performed: false,
      reason: "Route has zero mainboard slots (command-zone only).",
      turn: null,
      analyticalAcquisition: null,
      exactFiniteAcquisition: null,
      absoluteDelta: null,
    };
  }
  if (mainboardSlots.length > Math.min(3, policy.maxFiniteCrossCheckSlots)) {
    return {
      performed: false,
      reason: `Route has ${mainboardSlots.length} mainboard slots (exceeds compact finite cross-check threshold of ${Math.min(3, policy.maxFiniteCrossCheckSlots)}).`,
      turn: null,
      analyticalAcquisition: null,
      exactFiniteAcquisition: null,
      absoluteDelta: null,
    };
  }
  if (draws > policy.maxFiniteCrossCheckDraws || librarySize > 99) {
    return {
      performed: false,
      reason: `Draw count (${draws}) or library size (${librarySize}) exceeds finite enumeration policy budget.`,
      turn: null,
      analyticalAcquisition: null,
      exactFiniteAcquisition: null,
      absoluteDelta: null,
    };
  }

  const slotCopiesTotal = mainboardSlots.reduce((sum, s) => sum + s.directCopies, 0);
  if (slotCopiesTotal <= 0 || slotCopiesTotal >= librarySize) {
    return {
      performed: false,
      reason: "Degenerate slot copy count for finite cross-check.",
      turn: null,
      analyticalAcquisition: null,
      exactFiniteAcquisition: null,
      absoluteDelta: null,
    };
  }

  try {
    const cards = [
      ...mainboardSlots.map((slot, idx) => ({
        id: `slot-${idx + 1}`,
        library: slot.directCopies,
        hand: 0,
        command: 0,
        liquidationCredits: 0,
      })),
      {
        id: "filler",
        library: librarySize - slotCopiesTotal,
        hand: 0,
        command: 0,
        liquidationCredits: 0,
      },
    ];
    const result = analyzeFiniteAccessPolicy({
      schemaVersion: "FiniteAccessPolicy@1",
      origin: "derived-mutation",
      semantics: "observed-access-credit-model",
      cards,
      openingHandSize: policy.openingHandSize,
      initialCredits: 0,
      events: [{ kind: "draw", count: checkTurn - 1 }],
      routes: [
        {
          id: "route-check",
          slots: mainboardSlots.map((_, idx) => ({
            cardIds: [`slot-${idx + 1}`],
            zone: "hand" as const,
          })),
          requiredCredits: 0,
        },
      ],
      unsupportedMechanisms: [],
      budget: {
        maximumStates: 5000,
        maximumEdges: 25000,
        maximumCompilerOperations: 500000,
        maximumArithmeticOperations: 500000,
        maximumIntegerBits: 8192,
      },
    });
    const exactProb = clamp01(result.routes[0]?.components.value ?? 0);
    const analyticalDirect = calculateMultiSlotAcquisition(
      librarySize,
      draws,
      mainboardSlots.map((slot) => ({ directCopies: slot.directCopies })),
      0,
    );
    return {
      performed: true,
      reason:
        "Direct acquisition cross-checked against FiniteAccessPolicy@1 exact rational enumeration.",
      turn: checkTurn,
      analyticalAcquisition: round4(analyticalDirect),
      exactFiniteAcquisition: round4(exactProb),
      absoluteDelta: round4(Math.abs(analyticalDirect - exactProb)),
    };
  } catch (error) {
    return {
      performed: false,
      reason: `Finite cross-check skipped cleanly: ${error instanceof Error ? error.message : String(error)}`,
      turn: null,
      analyticalAcquisition: null,
      exactFiniteAcquisition: null,
      absoluteDelta: null,
    };
  }
}

export function expectedManaAtTurn(
  basic: BasicAnalysisHandoffV7,
  turn: number,
  openingHandSize = 7,
): number {
  const librarySize = Math.max(1, 100 - basic.snapshot.commanders.length);
  const totalLands = basic.manaAnalysis.quantities.totalLandSources;
  const drawsAtTurn = Math.min(librarySize, openingHandSize + Math.max(0, turn - 1));
  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const producerOracleSet = new Set(basic.capabilityFeatures.manaProducers.map((p) => p.oracleId));

  // Count cheap (effective MV <= 2) nonland land-to-hand tutors (e.g. Open the Gates, Gatecreeper Vine,
  // Sylvan Scrying, Expedition Map) not already counted as battlefield manaProducers. They guarantee
  // hitting land drops on Turn 2+ without double-counting ramp spells.
  let cheapLandToHandTutorCopies = 0;
  const countedLandTutorOracles = new Set<string>();
  for (const pool of basic.staticSearchPools) {
    if (pool.status !== "exact" && pool.status !== "typed-upper-bound") continue;
    if (!pool.candidateOracleIds || pool.candidateOracleIds.length === 0) continue;
    if (countedLandTutorOracles.has(pool.oracleId) || producerOracleSet.has(pool.oracleId))
      continue;
    const tutorFact = factByOracle.get(pool.oracleId);
    if (!tutorFact || tutorFact.zone !== "main" || tutorFact.faces[0]?.cardTypes.includes("Land"))
      continue;
    if (getEffectiveCastableCost(tutorFact).manaValue > 2) continue;
    const landMatches = pool.candidateOracleIds.filter((id) =>
      factByOracle.get(id)?.faces[0]?.cardTypes.includes("Land"),
    ).length;
    if (landMatches / pool.candidateOracleIds.length >= 0.8) {
      countedLandTutorOracles.add(pool.oracleId);
      cheapLandToHandTutorCopies += tutorFact.quantity;
    }
  }
  const effectiveLandPoolForFollowup = Math.min(
    librarySize,
    totalLands + Math.min(8, Math.round(cheapLandToHandTutorCopies * 0.75)),
  );

  // Exact tail-sum expectation E[min(turn, LandsSeen)] = sum_{k=1..turn} P(LandsSeen >= k).
  // Unlike `turn * P(LandsSeen >= turn)`, this remains mathematically accurate for low-land (25-32 land) decks.
  let expectedLandsPlayed = 0;
  for (let k = 1; k <= turn; k += 1) {
    const landPool = k === 1 ? Math.min(librarySize, totalLands) : effectiveLandPoolForFollowup;
    expectedLandsPlayed += hypergeometricAtLeast(librarySize, landPool, drawsAtTurn, k);
  }
  const effectiveTappedLands =
    basic.manaAnalysis.quantities.alwaysTappedLands +
    0.5 * basic.manaAnalysis.quantities.conditionalTappedLands;
  const rawTappedShare = totalLands > 0 ? Math.min(1, effectiveTappedLands / totalLands) : 0;

  // Discount tapped-land tempo drag when entry untappers (e.g. Gond Gate, Warp Speed, Spelunking) are in the deck.
  const entryUntappers = basic.capabilityFeatures.entryUntappers ?? [];
  let untapperCopies = 0;
  let hasLandUntapper = false;
  for (const u of entryUntappers) {
    const f = factByOracle.get(u.oracleId);
    if (!f) continue;
    untapperCopies += f.quantity;
    if (f.faces[0]?.cardTypes.includes("Land")) hasLandUntapper = true;
  }
  const effectiveUntapperCopies =
    untapperCopies + (hasLandUntapper ? Math.round(cheapLandToHandTutorCopies * 0.5) : 0);
  const untapperActiveProb =
    effectiveUntapperCopies > 0
      ? hypergeometricAtLeast(
          librarySize,
          Math.min(librarySize, effectiveUntapperCopies),
          drawsAtTurn,
          1,
        )
      : 0;
  const tappedShare = rawTappedShare * (1 - 0.65 * untapperActiveProb);
  const effectiveLandMana = expectedLandsPlayed * (1 - 0.22 * tappedShare);

  // Credit unconditional multi-mana lands (Ancient Tomb, City of Traitors, Crystal Vein, Mishra's Workshop)
  // and pregame acceleration lands (Gemstone Caverns) above the base 1 mana per land.
  let fastManaLandBonus = 0;
  for (const fact of basic.cardFacts) {
    if (fact.zone !== "main" || !fact.faces[0]?.cardTypes.includes("Land")) continue;
    const fml = classifyFastManaLand(fact);
    if (!fml) continue;
    if (fml.kind === "pregame-acceleration") {
      // Going 2nd-4th in 4-player Commander (~75%) when drawn in opening hand provides +1 mana from Turn 1 onward.
      fastManaLandBonus +=
        hypergeometricAtLeast(librarySize, fact.quantity, openingHandSize, 1) * fml.extraManaBonus;
    } else {
      const reliability = fml.oneShotSacrifice ? 0.7 : 0.9;
      fastManaLandBonus +=
        hypergeometricAtLeast(librarySize, fact.quantity, drawsAtTurn, 1) *
        fml.extraManaBonus *
        reliability;
    }
  }

  // Add expected contribution from nonland mana producers:
  // - 0-MV fast mana is usable immediately on Turn `turn`.
  // - One-shot rituals/bursts (`consumesSource`) are usable on Turn `turn` if `manaValue <= turn`, contributing net gain (`netManaAmount - manaValue`).
  // - Positive-net non-summoning-sick producers (Sol Ring, Mana Vault, Grim Monolith, Carpet of Flowers, Treasonous Ogre)
  //   contribute full `netManaAmount` if deployed on a prior turn, plus same-turn net gain if drawn on Turn `turn`.
  // - Standard 1+ MV producers deployed on Turn <= `turn - 1` contribute `netManaAmount`.
  let producerBonus = 0;
  for (const producer of basic.capabilityFeatures.manaProducers) {
    const priorDraws = Math.min(librarySize, openingHandSize + Math.max(0, turn - 2));
    if (producer.consumesSource) {
      if (producer.manaValue > turn) continue;
      const sameTurnNet = Math.max(0, producer.netManaAmount - producer.manaValue);
      if (sameTurnNet <= 0) continue;
      const accessProb =
        producer.zone === "command"
          ? 1
          : hypergeometricAtLeast(librarySize, producer.quantity, drawsAtTurn, 1);
      producerBonus += accessProb * sameTurnNet * 0.68;
      continue;
    }
    if (producer.manaValue === 0) {
      const accessProb =
        producer.zone === "command"
          ? 1
          : hypergeometricAtLeast(librarySize, producer.quantity, drawsAtTurn, 1);
      producerBonus += accessProb * producer.netManaAmount * 0.9;
      continue;
    }
    const isPositiveNetImmediate =
      producer.netManaAmount > producer.manaValue && (!producer.isCreature || producer.hasHaste);
    const canDeployPrior = producer.manaValue <= Math.max(0, turn - 1);
    const canDeploySameTurn = isPositiveNetImmediate && producer.manaValue <= turn;
    if (!canDeployPrior && !canDeploySameTurn) continue;

    const reliability = producer.manaValue <= 1 ? 0.9 : 0.78;
    const priorProb = !canDeployPrior
      ? 0
      : producer.zone === "command"
        ? 1
        : hypergeometricAtLeast(librarySize, producer.quantity, priorDraws, 1);
    const totalNowProb = !canDeploySameTurn
      ? priorProb
      : producer.zone === "command"
        ? 1
        : hypergeometricAtLeast(librarySize, producer.quantity, drawsAtTurn, 1);
    const sameTurnOnlyProb = Math.max(0, totalNowProb - priorProb);
    const sameTurnNet = Math.max(0, producer.netManaAmount - producer.manaValue);
    producerBonus +=
      (priorProb * producer.netManaAmount + sameTurnOnlyProb * sameTurnNet) * reliability;
  }

  return effectiveLandMana + fastManaLandBonus + Math.min(turn * 3.0, producerBonus);
}

export function estimateManaPaymentProbability(
  basic: BasicAnalysisHandoffV7,
  slotOracleIds: string[],
  manaThreshold: number,
  turn: number,
  openingHandSize = 7,
  strictCapacity = false,
): number {
  if (manaThreshold <= 0) return 1;
  const cardByOracle = new Map(basic.manaAnalysis.cards.map((c) => [c.oracleId, c]));
  const costReductionBonus = basic.capabilityFeatures.costReductions
    .filter(
      (cr) => cr.manaValue < turn && cr.matchingOracleIds.some((id) => slotOracleIds.includes(id)),
    )
    .reduce((sum, cr) => sum + cr.genericAmount * 0.35, 0);
  const effectiveThreshold = Math.max(1, manaThreshold - costReductionBonus);

  // 1. Total mana capacity smoothness around `effectiveThreshold` using exact tail-sum lands + fast mana.
  const expectedMana = expectedManaAtTurn(basic, turn, openingHandSize);
  const manaRatio = expectedMana / effectiveThreshold;
  const capacityProb = strictCapacity
    ? manaRatio < 0.5
      ? clamp01(0.03 * (manaRatio / 0.5))
      : clamp01(1 / (1 + Math.exp(-6.0 * (manaRatio - 0.92))))
    : clamp01(1 / (1 + Math.exp(-3.0 * (manaRatio - 0.88))));

  // 2. Color castability across slot cards at turn `turn`, using producerAwareTimeline (with capacity floor for fast-mana decks).
  let colorBottleneck = 1;
  for (const oracleId of slotOracleIds) {
    const manaCard = cardByOracle.get(oracleId);
    if (!manaCard || manaCard.producerAwareTimeline.length === 0) continue;
    const idx = Math.min(turn - 1, manaCard.producerAwareTimeline.length - 1);
    colorBottleneck = Math.min(colorBottleneck, manaCard.producerAwareTimeline[idx]);
  }
  if (strictCapacity) {
    // Color availability for a cheap/0-MV piece (e.g. Maze's End or Vorpal Sword) can never raise mana probability
    // above total mana capacity needed to pay the full threshold.
    const colorAdjusted = Math.min(capacityProb, colorBottleneck);
    return clamp01(0.55 * capacityProb + 0.45 * colorAdjusted);
  }
  const colorAdjusted = Math.max(
    colorBottleneck,
    Math.min(capacityProb, colorBottleneck + 0.25 * (capacityProb - colorBottleneck)),
  );

  return clamp01(0.6 * capacityProb + 0.4 * colorAdjusted);
}

export function evaluateCommanderTaxImpact(
  basic: BasicAnalysisHandoffV7,
  commanderDependence: "required" | "helps" | "independent",
  typicalTurn: number,
  slotOracleIds: string[],
  openingHandSize = 7,
): RouteFeasibility["commanderTaxImpact"] {
  if (commanderDependence === "independent" || basic.snapshot.commanders.length === 0) {
    return {
      commanderDependence,
      baselineTurnOnCurve: 1,
      afterOneRemoval: 1,
      afterTwoRemovals: 1,
      fragilityScore: 0,
    };
  }

  // Evaluate commanders actually referenced by the route, or all commanders (including Partners) if unspecified.
  const slotSet = new Set(slotOracleIds);
  const referencedCommanders = basic.snapshot.commanders.filter((c) => slotSet.has(c.oracleId));
  const targetCommanders =
    referencedCommanders.length > 0 ? referencedCommanders : basic.snapshot.commanders;

  let baselineSum = 0;
  let afterOneSum = 0;
  let afterTwoSum = 0;
  let fragilitySum = 0;
  const dependenceWeight = commanderDependence === "required" ? 1.0 : 0.55;

  for (const commander of targetCommanders) {
    const commanderCardFact = basic.cardFacts.find((f) => f.oracleId === commander.oracleId);
    const commanderManaCard = basic.manaAnalysis.cards.find(
      (c) => c.oracleId === commander.oracleId,
    );
    const baseMv = Math.max(1, Math.round(commanderCardFact?.manaValue ?? 4));
    const evalTurn = Math.max(baseMv, Math.min(10, typicalTurn));

    const baseline = commanderManaCard
      ? (commanderManaCard.producerAwareTimeline[
          Math.min(evalTurn - 1, commanderManaCard.producerAwareTimeline.length - 1)
        ] ?? 0.7)
      : estimateManaPaymentProbability(
          basic,
          [commander.oracleId],
          baseMv,
          evalTurn,
          openingHandSize,
        );
    const afterOne = estimateManaPaymentProbability(
      basic,
      [commander.oracleId],
      baseMv + 2,
      Math.min(10, evalTurn + 1),
      openingHandSize,
    );
    const afterTwo = estimateManaPaymentProbability(
      basic,
      [commander.oracleId],
      baseMv + 4,
      Math.min(10, evalTurn + 2),
      openingHandSize,
    );

    const dropOne = Math.max(0, baseline - afterOne);
    const dropTwo = Math.max(0, baseline - afterTwo);
    const fragility = clamp01(
      dependenceWeight * (0.55 * dropOne + 0.45 * dropTwo + (1 - afterOne) * 0.35),
    );

    baselineSum += baseline;
    afterOneSum += afterOne;
    afterTwoSum += afterTwo;
    fragilitySum += fragility;
  }

  const count = targetCommanders.length;
  return {
    commanderDependence,
    baselineTurnOnCurve: round4(baselineSum / count),
    afterOneRemoval: round4(afterOneSum / count),
    afterTwoRemovals: round4(afterTwoSum / count),
    fragilityScore: round4(fragilitySum / count),
  };
}

export function buildSlotsForRoute(
  basic: BasicAnalysisHandoffV7,
  advanced: AdvancedAnalysisHandoffV4,
  slotOracleIds: string[],
  targetKind: "plan-path" | "combo-route",
  turn: number,
  openingHandSize = 7,
  templatePools: Array<{ templateId: number; matchedOracleIds: string[] }> = [],
): SlotSpec[] {
  const commanderIds = new Set(basic.snapshot.commanders.map((c) => c.oracleId));
  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));

  // For non-combo plan paths, evidence cards are representative examples of an engine/payoff role.
  // Expand each mainboard slot ONLY to functionally equivalent peers sharing the same enabler role
  // (g.memberOracleIds among themselves — NEVER mixing target payoff g.to into its enabler peer pool!).
  // Only narrow mechanical enabler equivalence families represent genuinely interchangeable peers for plan-path slots.
  // Broad hub families (etb-trigger, board-scaling, cast-trigger, graveyard-supply) lump unrelated cards together
  // (e.g., treating all 8 Equipment in a Puresteel Paladin deck as copies of Thornbite Staff).
  const NARROW_PLAN_PEER_FAMILIES = new Set([
    "trigger-multiplier",
    "cost-reduction",
    "untap-ramp",
    "copy-etb",
    "flicker-blink",
    "untapped-land-entry",
  ]);
  const UNIQUE_WINCON_FINE_ROLES = new Set(["alt-wincon", "overrun", "extra-turns"]);
  const uniqueWinconOracles = new Set<string>(
    (basic.capabilityFeatures.fineRoles ?? [])
      .filter((fr) => UNIQUE_WINCON_FINE_ROLES.has(fr.fineRole))
      .map((fr) => fr.oracleId),
  );
  const peerGroupsByOracle = new Map<string, Set<string>>();
  for (const g of advanced.mechanisms.equivalenceGroups) {
    if (g.polarity !== "synergy") continue;
    if (!NARROW_PLAN_PEER_FAMILIES.has(g.family)) continue;
    for (const id of g.memberOracleIds) {
      const peers = peerGroupsByOracle.get(id) ?? new Set<string>();
      for (const other of g.memberOracleIds) peers.add(other);
      peerGroupsByOracle.set(id, peers);
    }
  }

  const expectedManaNow = expectedManaAtTurn(basic, turn, openingHandSize);
  const expectedManaPrev = turn > 1 ? expectedManaAtTurn(basic, turn - 1, openingHandSize) : 0;
  const findMatchingTutors = (poolOracleIds: string[]): SlotSpec["matchingTutorOracles"] => {
    const tutors: SlotSpec["matchingTutorOracles"] = [];
    const seenTutorOracles = new Set<string>();
    for (const pool of basic.staticSearchPools) {
      if (pool.status !== "exact" && pool.status !== "typed-upper-bound") continue;
      if (!poolOracleIds.some((id) => pool.candidateOracleIds?.includes(id))) continue;
      if (seenTutorOracles.has(pool.oracleId)) continue;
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
      if (mode?.destination === "library-top" && !castableEarlier) continue;
      seenTutorOracles.add(pool.oracleId);
      tutors.push({
        oracleId: pool.oracleId,
        quantity: tutorFact.quantity,
        ...(mode ? { readinessDiscount: mode.readinessDiscount } : {}),
      });
    }
    return tutors;
  };

  // Track claimed mainboard oracles so plan-path peer expansion never assigns the same card to two slots simultaneously.
  const claimedMainboardOracles = new Set<string>(
    slotOracleIds.filter((id) => !commanderIds.has(id)),
  );

  const coreSlots: SlotSpec[] = slotOracleIds.map((oracleId, index) => {
    const inCommandZone = commanderIds.has(oracleId);
    let poolOracleIds = [oracleId];

    if (!inCommandZone && targetKind === "plan-path" && !uniqueWinconOracles.has(oracleId)) {
      const expanded = new Set<string>([oracleId]);
      const synergyPeers = peerGroupsByOracle.get(oracleId);
      const sourceTypes = new Set(factByOracle.get(oracleId)?.faces[0]?.cardTypes ?? []);
      if (synergyPeers && synergyPeers.size > 1) {
        for (const peerId of synergyPeers) {
          if (
            commanderIds.has(peerId) ||
            (peerId !== oracleId && claimedMainboardOracles.has(peerId))
          )
            continue;
          if (uniqueWinconOracles.has(peerId)) continue;
          const peerTypes = factByOracle.get(peerId)?.faces[0]?.cardTypes ?? [];
          if (sourceTypes.size > 0 && !peerTypes.some((t) => sourceTypes.has(t))) continue;
          expanded.add(peerId);
          claimedMainboardOracles.add(peerId);
          if (expanded.size >= 3) break;
        }
      }
      poolOracleIds = [...expanded];
    }

    const directCopies = inCommandZone
      ? 0
      : poolOracleIds.reduce((sum, id) => sum + (factByOracle.get(id)?.quantity ?? 1), 0);

    const matchingTutorOracles = inCommandZone ? [] : findMatchingTutors(poolOracleIds);
    const tutorCopies = matchingTutorOracles.reduce((sum, t) => sum + t.quantity, 0);

    return {
      slotId: `slot:${index}:${oracleId}`,
      oracleIds: poolOracleIds,
      inCommandZone,
      directCopies,
      tutorCopies,
      matchingTutorOracles,
    };
  });

  // Add matched Spellbook template pools as dedicated combo slots (excluding core components to remain disjoint).
  const templateSlots: SlotSpec[] = [];
  if (targetKind === "combo-route" && templatePools.length > 0) {
    const coreSet = new Set(slotOracleIds);
    for (let tIdx = 0; tIdx < templatePools.length; tIdx += 1) {
      const tpl = templatePools[tIdx];
      const eligible = tpl.matchedOracleIds.filter(
        (id) => !coreSet.has(id) && !claimedMainboardOracles.has(id),
      );
      const inCommandZone = eligible.some((id) => commanderIds.has(id));
      const mainEligible = eligible.filter((id) => !commanderIds.has(id));
      for (const id of mainEligible) claimedMainboardOracles.add(id);
      const directCopies = inCommandZone
        ? 0
        : mainEligible.reduce((sum, id) => sum + (factByOracle.get(id)?.quantity ?? 1), 0);
      const matchingTutorOracles =
        inCommandZone || mainEligible.length === 0 ? [] : findMatchingTutors(mainEligible);
      const tutorCopies = matchingTutorOracles.reduce((sum, t) => sum + t.quantity, 0);
      if (inCommandZone || directCopies > 0) {
        templateSlots.push({
          slotId: `template:${tIdx}:${tpl.templateId}`,
          oracleIds: inCommandZone ? eligible.filter((id) => commanderIds.has(id)) : mainEligible,
          inCommandZone,
          directCopies,
          tutorCopies,
          matchingTutorOracles,
        });
      }
    }
  }

  return [...coreSlots, ...templateSlots];
}
