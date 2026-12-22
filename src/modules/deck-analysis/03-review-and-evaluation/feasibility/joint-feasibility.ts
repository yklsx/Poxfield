import type { BoundSearchPoolInput, SearchPoolBinding } from "../../01-basic-analysis/basic-v2";
import { projectConditionalSupportWindows } from "../kernel/plan-window-state";
import {
  calculateSlotAccessBounds,
  calculateSlotAccessEvents,
  ACCESS_EVENT_POLICY,
  boundDependentAccessUnion,
  boundAccessEventUnion,
  tutorReadinessDiscount,
  SLOT_ACCESS_POLICY,
  TUTOR_ACCESS_POLICY,
} from "../kernel/slot-acquisition";
import { summarizeRoleEffectiveness } from "../roles/role-effectiveness";
import {
  consumeWorkflowNumericRoles,
  type WorkflowNumericRoles,
} from "../roles/numeric-role-consumption";
import { assertWorkflowNumericRoleEvaluation } from "../../01-basic-analysis/roles/provisional-role-evaluation";
import { hypergeometricAtLeast } from "@/lib/tier0/mana";
import { analyzeFiniteAccessPolicy } from "@/lib/analysis-feasibility/finite-access-policy";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type { NodeManifest } from "@/lib/workflow/contracts";
import type { RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../01-basic-analysis/basic-v2";
import {
  classifyFastManaLand,
  computeManaCostMv,
  getEffectiveCastableCost,
} from "../../01-basic-analysis/mana-v2";
import { computeSelectionQualityMultiplier } from "../../01-basic-analysis/roles/role-taxonomy-v3";
import {
  classifyComboPrerequisiteBucket,
  estimateComboComponentManaV2,
  type ComboPrerequisiteBucket,
} from "../../02-advanced-analysis/combos/combo-v2";
import type { HelperTriggerKind } from "../../02-advanced-analysis/combos/combo-feature-scoring";
import type { AdvancedAnalysisHandoffV4 } from "../../02-advanced-analysis/workflow-v2";
import {
  jointFeasibilityReportSchema,
  type ComboDisposition,
  type ComboOutletCategory,
  type DeckWinLineReachability,
  type FeasibilityPolicy,
  type FinalLedgerV2,
  type JointFeasibilityReport,
  type ManaScrewProfile,
  type RouteFeasibility,
  type StructuralDiagnostic,
} from "../contracts";

export const D14_FEASIBILITY_V1_VERSION = "1.3.0";

export const D14_FEASIBILITY_V1_MANIFEST: NodeManifest = {
  nodeId: "D-14",
  version: D14_FEASIBILITY_V1_VERSION,
  kind: "deterministic",
  responsibility:
    "Evaluate 100-card analytical joint feasibility (non-double-counted shared-tutor acquisition, explicit combo mana/template/zone requirements, A-32-filtered anti-synergy penalties, commander-gated fragility, M1 mana-screw profile, structural role adequacy) and emit bounded structural diagnostics.",
  inputSchema:
    "BasicAnalysisHandoff@7 + AdvancedAnalysisHandoff@4 + FinalLedgerV2@1 + FeasibilityPolicy@1",
  outputSchema: "JointFeasibilityReport@1",
  dependencies: ["M3-INPUT", "A-32"],
  cachePolicy: "snapshot-hash + ledger-hash + policy-version + node-version",
  timeoutMs: 15_000,
  failurePolicy: "abort-workflow",
  owner: "review-and-evaluation",
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function round4(value: number): number {
  return Math.round(clamp01(value) * 10_000) / 10_000;
}

function round2(value: number): number {
  return Math.round(Math.max(0, value) * 100) / 100;
}

type SlotSpec = {
  slotId: string;
  oracleIds: string[];
  inCommandZone: boolean;
  directCopies: number;
  tutorCopies: number;
  matchingTutorOracles: Array<{ oracleId: string; quantity: number; readinessDiscount?: number }>;
};

function hypergeometricExact(N: number, K: number, n: number, k: number): number {
  if (k < 0 || k > K || k > n || n - k > N - K) return 0;
  if (k === 0) return clamp01(1 - hypergeometricAtLeast(N, K, n, 1));
  return clamp01(hypergeometricAtLeast(N, K, n, k) - hypergeometricAtLeast(N, K, n, k + 1));
}

/**
 * Exact inclusion-exclusion acquisition probability for up to 4 distinct mainboard slots,
 * conditioning on the exact count of SHARED tutors drawn so a single tutor copy can NEVER
 * simultaneously satisfy two missing slots. Falls back to amortized sequential product for > 4 slots.
 */
function calculateMultiSlotAcquisition(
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

function projectTutorAccessModeForPool(basic: BasicAnalysisHandoffV7, pool: BoundSearchPoolInput) {
  return pool.searchBinding
    ? projectTutorAccessMode(basic, pool.oracleId, pool.searchBinding)
    : null;
}

function collectRoleAwareAccessSources(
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

function calculateRoleAwareAcquisition(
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

function calculateRouteSlotsAcquisition(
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

function tryFiniteCrossCheck(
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

function estimateManaPaymentProbability(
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

function evaluateCommanderTaxImpact(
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

function buildSlotsForRoute(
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

type PileTutorProfile = {
  oracleId: string;
  quantity: number;
  castableMv: number;
  fetchCount: number;
  mode:
    | "direct-hand-or-battlefield"
    | "direct-graveyard"
    | "opponent-split-hand-gy"
    | "self-split-hand-gy";
  candidateOracleIds: ReadonlySet<string>;
  hasRecursionTargetInPool: boolean;
};

const BASIC_LAND_ONLY_SEARCH_RX =
  /\bsearch\s+your\s+library\s+for\s+(?:up\s+to\s+)?(?:two|three|four|five|\d+)\s+basic\s+land\b/i;

const MULTI_SEARCH_COUNT_PATTERNS: Array<{ rx: RegExp; count: number }> = [
  { rx: /\bsearch\s+your\s+library\s+for\s+(?:up\s+to\s+)?(?:five|5)\b/i, count: 5 },
  { rx: /\bsearch\s+your\s+library\s+for\s+(?:up\s+to\s+)?(?:four|4)\b/i, count: 4 },
  { rx: /\bsearch\s+your\s+library\s+for\s+(?:up\s+to\s+)?(?:three|3)\b/i, count: 3 },
  { rx: /\bsearch\s+your\s+library\s+for\s+(?:up\s+to\s+)?(?:two|2)\b/i, count: 2 },
];

const RECURSION_ORACLE_RX =
  /\b(?:return\s+(?:up\s+to\s+\w+\s+)?target\s+[^.\n]*card\s+from\s+your\s+graveyard\s+to\s+(?:your\s+hand|the\s+battlefield|the\s+top\s+of\s+your\s+library)|put\s+target\s+[^.\n]*card\s+from\s+your\s+graveyard\s+onto\s+the\s+battlefield|you\s+may\s+cast\s+[^.\n]*from\s+your\s+graveyard|escape\b|flashback\b|unearth\b)\b/i;

const GRAVEYARD_COMBO_TEXT_RX =
  /\b(?:escape|flashback|unearth|reanimate|from\s+your\s+graveyard|put\s+[^.\n]*from\s+your\s+graveyard\s+onto\s+the\s+battlefield|return\s+[^.\n]*from\s+your\s+graveyard)\b/i;

/**
 * General MTG multi-card pile tutor detector (e.g., Gifts Ungiven, Intuition, Buried Alive,
 * Final Parting, Tooth and Nail, Shared Summons) derived purely from staticSearchPools + oracle text.
 * Zero card-name hardcoding.
 */
function detectPileTutors(basic: BasicAnalysisHandoffV7): PileTutorProfile[] {
  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const manaCardByOracle = new Map(basic.manaAnalysis.cards.map((c) => [c.oracleId, c]));
  const fineRoles = basic.capabilityFeatures.fineRoles ?? [];
  const recursionOracles = new Set<string>(
    fineRoles.filter((fr) => fr.majorCategory === "recursion").map((fr) => fr.oracleId),
  );
  for (const fact of basic.cardFacts) {
    const text = fact.faces.map((f) => f.oracleText ?? "").join("\n");
    if (RECURSION_ORACLE_RX.test(text)) recursionOracles.add(fact.oracleId);
  }

  const byOracle = new Map<string, PileTutorProfile>();
  for (const pool of basic.staticSearchPools) {
    if (pool.status !== "exact" && pool.status !== "typed-upper-bound") continue;
    if (!pool.candidateOracleIds?.length) continue;
    const fact = factByOracle.get(pool.oracleId);
    if (!fact) continue;

    // Require at least 2 nonland targets in the search pool.
    const nonlandTargets = pool.candidateOracleIds.filter((id) => {
      const f = factByOracle.get(id);
      return Boolean(f && !f.faces[0]?.cardTypes.includes("Land"));
    });
    if (nonlandTargets.length < 2) continue;

    const fullText = fact.faces.map((f) => f.oracleText ?? "").join("\n");
    if (BASIC_LAND_ONLY_SEARCH_RX.test(fullText)) continue;

    let fetchCount = 0;
    for (const pat of MULTI_SEARCH_COUNT_PATTERNS) {
      if (pat.rx.test(fullText)) {
        fetchCount = pat.count;
        break;
      }
    }
    if (fetchCount < 2) continue;

    const isOpponentSplit =
      /\bopponent\s+chooses\s+(?:one|two)\b/i.test(fullText) && /\bgraveyard\b/i.test(fullText);
    const isSelfSplit =
      !isOpponentSplit &&
      /\binto\s+your\s+hand\b/i.test(fullText) &&
      /\binto\s+your\s+graveyard\b/i.test(fullText);
    const isGraveyardOnly =
      !isOpponentSplit &&
      !isSelfSplit &&
      /\binto\s+your\s+graveyard\b/i.test(fullText) &&
      !/\binto\s+your\s+hand\b|\bonto\s+the\s+battlefield\b/i.test(fullText);

    const mode: PileTutorProfile["mode"] = isOpponentSplit
      ? "opponent-split-hand-gy"
      : isSelfSplit
        ? "self-split-hand-gy"
        : isGraveyardOnly
          ? "direct-graveyard"
          : "direct-hand-or-battlefield";

    const castableMv = Math.max(
      1,
      Math.round(
        manaCardByOracle.get(pool.oracleId)?.effectiveManaSpentFloor ??
          getEffectiveCastableCost(fact).manaValue,
      ),
    );
    const candidateSet = new Set(pool.candidateOracleIds);
    const existing = byOracle.get(pool.oracleId);
    if (existing) {
      for (const id of candidateSet) (existing.candidateOracleIds as Set<string>).add(id);
      existing.fetchCount = Math.max(existing.fetchCount, fetchCount);
      existing.hasRecursionTargetInPool =
        existing.hasRecursionTargetInPool ||
        [...candidateSet].some((id) => recursionOracles.has(id));
    } else {
      byOracle.set(pool.oracleId, {
        oracleId: pool.oracleId,
        quantity: fact.quantity,
        castableMv,
        fetchCount,
        mode,
        candidateOracleIds: candidateSet,
        hasRecursionTargetInPool: [...candidateSet].some((id) => recursionOracles.has(id)),
      });
    }
  }
  return [...byOracle.values()].sort((a, b) => a.oracleId.localeCompare(b.oracleId));
}

type PileTutorEvaluationResult = {
  pileAssemblyProb: number;
  lineProbByTutorOracle: Map<string, number>;
};

/**
 * Compute probability that a multi-card pile tutor (directly drawn OR accessed via 1-step tutor chaining,
 * e.g. Mystical Tutor / Solve the Equation -> Gifts Ungiven) assembles ALL mainboard combo slots by `turn`.
 * Strictly respects destination-zone compatibility (opponent-split hand+gy piles require graveyard-enabled
 * combos or recursion) and records per-tutor probabilities so pairwise intersection never double-counts shared pile tutors.
 */
function evaluatePileTutorAssemblyAtTurn(params: {
  basic: BasicAnalysisHandoffV7;
  pileTutors: readonly PileTutorProfile[];
  mainboardSlots: readonly SlotSpec[];
  allRouteOracleIds: readonly string[];
  requiredZones: readonly string[];
  librarySize: number;
  draws: number;
  turn: number;
  policy: FeasibilityPolicy;
}): PileTutorEvaluationResult {
  const {
    basic,
    pileTutors,
    mainboardSlots,
    allRouteOracleIds,
    requiredZones,
    librarySize,
    draws,
    turn,
    policy,
  } = params;
  const lineProbByTutorOracle = new Map<string, number>();
  if (pileTutors.length === 0 || mainboardSlots.length < 2 || librarySize <= 0 || draws <= 0) {
    return { pileAssemblyProb: 0, lineProbByTutorOracle };
  }

  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const manaCardByOracle = new Map(basic.manaAnalysis.cards.map((c) => [c.oracleId, c]));
  const comboIsGraveyardEnabled =
    requiredZones.includes("graveyard") ||
    allRouteOracleIds.some((oid) => {
      const f = factByOracle.get(oid);
      return Boolean(f && f.faces.some((fc) => GRAVEYARD_COMBO_TEXT_RX.test(fc.oracleText ?? "")));
    });

  const expectedManaNow = expectedManaAtTurn(basic, turn, policy.openingHandSize);
  let complement = 1;

  for (const pt of pileTutors) {
    if (pt.fetchCount < mainboardSlots.length) continue;
    // Every required mainboard slot must have at least one card inside this pile tutor's search pool.
    const coversAllSlots = mainboardSlots.every((slot) =>
      slot.oracleIds.some((oid) => pt.candidateOracleIds.has(oid)),
    );
    if (!coversAllSlots) continue;

    // Determine zone-compatibility assembly discount.
    let pileDiscount = 0;
    if (pt.mode === "direct-hand-or-battlefield") {
      pileDiscount = 0.88;
    } else if (pt.mode === "direct-graveyard" || pt.mode === "self-split-hand-gy") {
      pileDiscount = comboIsGraveyardEnabled ? 0.85 : 0;
    } else if (pt.mode === "opponent-split-hand-gy") {
      if (comboIsGraveyardEnabled) {
        // Opponent-split hand+graveyard (e.g. Gifts Ungiven / Intuition) into a graveyard-enabled combo
        // (e.g. Escape / Flashback / Reanimate): guaranteed if pool also includes recursion, still strong otherwise.
        pileDiscount = pt.hasRecursionTargetInPool ? 0.82 : 0.65;
      } else {
        pileDiscount = 0;
      }
    }
    if (pileDiscount <= 0) continue;

    // Gate pile tutor castability by turn and deck's real mana curve/fast mana.
    if (turn < Math.max(2, pt.castableMv - 2)) continue;
    const manaProbP = estimateManaPaymentProbability(
      basic,
      [pt.oracleId],
      pt.castableMv,
      turn,
      policy.openingHandSize,
    );
    if (manaProbP <= 0.02) continue;

    const pDrawP = hypergeometricAtLeast(librarySize, pt.quantity, draws, 1);

    // 1-step tutor chaining: find tutors T whose staticSearchPools include this pile tutor P.
    const seenChainTutors = new Set<string>();
    let chainCopies = 0;
    for (const pool of basic.staticSearchPools) {
      if (pool.status !== "exact" && pool.status !== "typed-upper-bound") continue;
      if (pool.oracleId === pt.oracleId || seenChainTutors.has(pool.oracleId)) continue;
      if (!pool.candidateOracleIds?.includes(pt.oracleId)) continue;
      const tFact = factByOracle.get(pool.oracleId);
      if (!tFact) continue;
      const tMv = Math.max(
        1,
        Math.round(
          manaCardByOracle.get(pool.oracleId)?.effectiveManaSpentFloor ??
            getEffectiveCastableCost(tFact).manaValue,
        ),
      );
      const castableEarlier = tMv <= Math.max(1, turn - 1);
      const castableSameTurn =
        tMv <= 2 && turn >= 2 && tMv + pt.castableMv <= expectedManaNow + 1.5;
      if (!castableEarlier && !castableSameTurn) continue;
      seenChainTutors.add(pool.oracleId);
      chainCopies += tFact.quantity;
    }

    const chainDraws = Math.max(policy.openingHandSize, draws - 1);
    const pChain =
      chainCopies > 0 ? hypergeometricAtLeast(librarySize, chainCopies, chainDraws, 1) : 0;
    const chainDiscount = policy.tutorAccessDiscount * 0.82;

    const pAccessP =
      basic.schemaVersion === "BasicAnalysisHandoff@9"
        ? boundDependentAccessUnion(pDrawP, pChain * chainDiscount).estimate
        : clamp01(pDrawP + (1 - pDrawP) * pChain * chainDiscount);
    const pLineP = clamp01(pAccessP * manaProbP * pileDiscount);
    if (pLineP > 0) {
      lineProbByTutorOracle.set(pt.oracleId, pLineP);
      complement *= 1 - pLineP;
    }
  }

  return {
    pileAssemblyProb:
      basic.schemaVersion === "BasicAnalysisHandoff@9"
        ? Math.max(0, ...lineProbByTutorOracle.values())
        : clamp01(1 - complement),
    lineProbByTutorOracle,
  };
}

function hasGraveyardSupply(
  basic: BasicAnalysisHandoffV7,
  advanced: AdvancedAnalysisHandoffV4,
): boolean {
  if (
    advanced.mechanisms.relations.some(
      (r) => r.family === "zone-supply" && r.polarity === "synergy",
    )
  ) {
    return true;
  }
  return basic.cardFacts.some((fact) =>
    fact.faces.some((face) =>
      /\b(mill|discard|sacrifice|entomb|surveil)\b/i.test(face.oracleText ?? ""),
    ),
  );
}

function antiSynergyClusterHash(family: string, fromOracleId: string): string {
  const isClique = family === "shared-graveyard-card";
  const clusterKey = isClique ? `${family}::clique` : `${family}::${fromOracleId}`;
  return hash({ clusterKey, family, sourceOracleId: isClique ? null : fromOracleId });
}

function getRejectedAntiClusterHashes(ledger: FinalLedgerV2): Set<string> {
  return new Set(
    ledger.entries
      .filter((e) => e.kind === "anti-synergy-cluster" && e.finalVerdict === "rejected")
      .map((e) => e.sourceId),
  );
}

function parseSpellbookManaNeeded(manaNeeded: string): number {
  const trimmed = manaNeeded.trim();
  if (!trimmed) return 0;
  let total = 0;
  const symbolRegex = /\{([^}]+)\}/g;
  let match: RegExpExecArray | null;
  while ((match = symbolRegex.exec(trimmed)) !== null) {
    const token = match[1].trim().toUpperCase();
    if (/^\d+$/.test(token)) {
      total += Number.parseInt(token, 10);
    } else if (token === "X") {
      total += 2;
    } else if (/^2\/[WUBRG]$/.test(token)) {
      total += 2;
    } else if (token.length > 0) {
      total += 1;
    }
  }
  return total;
}

const LIBRARY_CREATURE_CHEAT_ENABLER_RX =
  /\breveal\s+cards\s+from\s+the\s+top\s+of\s+your\s+library\s+until\s+you\s+reveal\b[^.\n]*\bcreature\b|\bsearch\s+your\s+library\s+for\s+[^.\n]*\bput\s+[^.\n]*\bonto\s+the\s+battlefield\b/i;

const LIBRARY_RETURN_HELPER_RX =
  /\bput\s+[^.\n]*\bfrom\s+your\s+hand\s+on\s+top\s+of\s+your\s+library\b|\bexile\s+[^.\n]*\bfrom\s+your\s+hand\b[\s\S]*\bput\s+(?:them|those\s+cards|it)\s+on\s+top\s+of\s+your\s+library\b|\bput\s+a\s+card\s+from\s+your\s+hand\s+on\s+top\s+of\s+your\s+library\b/i;

function computeLibraryZoneStayFactor(params: {
  librarySize: number;
  draws: number;
  libraryZoneCount: number;
  hasLibraryReturner: boolean;
}): number {
  const { librarySize, draws, libraryZoneCount, hasLibraryReturner } = params;
  if (libraryZoneCount <= 0) return 1;
  const effectiveDraws = Math.max(0, Math.min(librarySize, draws));
  if (effectiveDraws + libraryZoneCount > librarySize) return hasLibraryReturner ? 0.55 : 0.25;
  let pAllStillInLibrary = 1;
  for (let j = 0; j < libraryZoneCount; j += 1) {
    pAllStillInLibrary *= (librarySize - effectiveDraws - j) / Math.max(1, librarySize - j);
  }
  const recoveryShare = hasLibraryReturner ? 0.65 : 0.35;
  return clamp01(pAllStillInLibrary + (1 - pAllStillInLibrary) * recoveryShare);
}

function deckHasLibraryReturner(basic: BasicAnalysisHandoffV7): boolean {
  return basic.cardFacts.some((fact) =>
    fact.faces.some((fc) => LIBRARY_RETURN_HELPER_RX.test(fc.oracleText ?? "")),
  );
}

const EXTERNAL_ABILITY_GRANT_PREREQ_RX =
  /\byou\s+have\s+a\s+way\s+to\s+(?:give|grant)\b[^.\n]*\b(deathtouch|haste|lifelink|infect|trample|flying|indestructible|hexproof|vigilance|first\s+strike|double\s+strike)\b/i;

function findDeckAbilityGranters(
  keyword: string,
  factByOracle: ReadonlyMap<string, BasicAnalysisHandoffV7["cardFacts"][number]>,
  excludeOracleIds: ReadonlySet<string>,
): string[] {
  const kwEsc = keyword.toLowerCase().replace(/\s+/g, "\\s+");
  const grantRx = new RegExp(
    `(?:equipped\\s+creature|enchanted\\s+creature|(?:other\\s+|attacking\\s+)?creatures?\\s+you\\s+control|target\\s+(?:[^.\\n]{0,40}\\s+)?creature|(?:your\\s+)?commanders?\\s+you\\s+control)\\b[^.\\n]{0,120}\\b(?:has|have|gains?|gets?[^.\\n]{0,60}\\band\\s+(?:has|have|gains?))\\b[^.\\n]{0,80}\\b${kwEsc}\\b|\\bput\\s+(?:a|an)\\s+${kwEsc}\\s+counter\\s+on\\b|\\b${kwEsc}\\s+counter\\s+on\\s+(?:target|it|that|a)\\b`,
    "i",
  );
  const matched: string[] = [];
  for (const fact of factByOracle.values()) {
    if (excludeOracleIds.has(fact.oracleId)) continue;
    const cleaned = stripReminderParensLocal(fact.faces.map((f) => f.oracleText ?? "").join("\n"));
    if (grantRx.test(cleaned)) {
      matched.push(fact.oracleId);
    }
  }
  return [...new Set(matched)].sort((a, b) => a.localeCompare(b));
}

export function deriveComboRouteRequirements(
  route: AdvancedAnalysisHandoffV4["knownCombos"]["routeGroups"]["routes"][number],
  advanced: AdvancedAnalysisHandoffV4,
  factByOracle: ReadonlyMap<string, BasicAnalysisHandoffV7["cardFacts"][number]>,
  allowLegacyLibraryInference = true,
): {
  manaThreshold: number;
  fullDeploymentMana: number;
  battlefieldSumMv: number;
  maxBattlefieldMv: number;
  explicitTurnMana: number;
  requiredZones: string[];
  libraryZoneOracleIds: string[];
  optionalLibraryStackerOracleIds: string[];
  templatePools: Array<{ templateId: number; matchedOracleIds: string[] }>;
  externalAbilityGrantNote: string | null;
  missingExternalAbilityGrant: string | null;
} {
  const candidates = advanced.knownCombos.retrieval.candidates.filter((c) =>
    route.candidateIds.includes(c.candidateId),
  );
  const fallbackSum = Math.min(
    20,
    Math.max(
      2,
      route.components.reduce(
        (sum, id) => sum + Math.round(factByOracle.get(id)?.manaValue ?? 3),
        0,
      ),
    ),
  );
  if (candidates.length === 0) {
    return {
      manaThreshold: fallbackSum,
      fullDeploymentMana: fallbackSum,
      battlefieldSumMv: 0,
      maxBattlefieldMv: 0,
      explicitTurnMana: fallbackSum,
      requiredZones: [],
      libraryZoneOracleIds: [],
      optionalLibraryStackerOracleIds: [],
      templatePools: [],
      externalAbilityGrantNote: null,
      missingExternalAbilityGrant: null,
    };
  }

  let mainboardCreatureCount = 0;
  for (const f of factByOracle.values()) {
    if (f.zone === "main" && f.faces[0]?.cardTypes.includes("Creature")) {
      mainboardCreatureCount += f.quantity;
    }
  }

  let bestManaThreshold = Infinity;
  let bestFullDeploymentMana = fallbackSum;
  let bestBattlefieldSumMv = 0;
  let bestMaxBattlefieldMv = 0;
  let bestExplicitTurnMana = fallbackSum;
  let bestLibraryZoneOracleIds: string[] = [];
  let bestOptionalLibraryStackerOracleIds: string[] = [];
  let chosenCandidate = candidates[0];

  for (const cand of candidates) {
    const proc = cand.sourceProcedure;
    const explicitMana =
      proc.manaNeeded.status === "present" ? parseSpellbookManaNeeded(proc.manaNeeded.value) : 0;

    // Identify strictly Library-zone (L) components first so constrained library-creature-pile combos
    // (e.g. Dack Fayden, Polymorph, Oath of Druids, Godo, Protean Hulk) never demand drawing or casting L-zone pieces!
    const candLibraryZoneIds: string[] = [];
    const candNonLibraryComps: Array<{
      oracleId: string;
      fact?: BasicAnalysisHandoffV7["cardFacts"][number];
      zones: string[];
      mv: number;
      isLand: boolean;
    }> = [];

    for (let i = 0; i < cand.components.length; i += 1) {
      const comp = cand.components[i];
      const use = proc.uses[i];
      const fact = factByOracle.get(comp.oracleId);
      const isLand = Boolean(fact?.faces[0]?.cardTypes.includes("Land"));
      let mv = isLand ? 0 : Math.round(fact ? getEffectiveCastableCost(fact).manaValue : 3);
      if (!isLand && fact && fact.layout === "split" && fact.faces.length >= 2) {
        const stateHints = [
          use?.battlefieldCardState.status === "present" ? use.battlefieldCardState.value : "",
          use?.graveyardCardState.status === "present" ? use.graveyardCardState.value : "",
          proc.description.status === "present" ? proc.description.value : "",
        ].join(" ");
        const namedFace = fact.faces.find(
          (fc) =>
            fc.name &&
            new RegExp(`\\b${fc.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(
              stateHints,
            ),
        );
        if (namedFace?.manaCost) {
          mv = Math.round(computeManaCostMv(namedFace.manaCost));
        }
      }
      const zones =
        use?.zoneLocations.status === "present"
          ? use.zoneLocations.value.map((z) => z.toUpperCase())
          : [];
      const startsLibraryOnly =
        zones.includes("L") &&
        !zones.includes("H") &&
        !zones.includes("B") &&
        !zones.includes("C") &&
        !zones.includes("G");
      if (startsLibraryOnly) {
        candLibraryZoneIds.push(comp.oracleId);
      } else {
        candNonLibraryComps.push({ oracleId: comp.oracleId, fact, zones, mv, isLand });
      }
    }

    // In a constrained low-creature deck (<= 9 mainboard creatures) with a library-creature reveal/cheat enabler
    // (e.g., Dack Fayden, Polymorph, Oath), a pure topdeck-stacking helper (e.g. Scroll Rack) listed in Spellbook
    // to guard against arbitrary 30-creature decks is optional for library-stay recovery rather than a mandatory draw gate.
    // Note: Spellbook often encodes such combos with the creatures in `H` + Scroll Rack in `B` ("put them on top of
    // your library... Note: if those are the only creature cards in your library due to deck construction, omit this step").
    const descText = proc.description.status === "present" ? proc.description.value : "";
    const hasLibraryCreatureEnabler = candNonLibraryComps.some((c) =>
      c.fact?.faces.some((fc) => LIBRARY_CREATURE_CHEAT_ENABLER_RX.test(fc.oracleText ?? "")),
    );
    const hasTopdeckStackerComp = candNonLibraryComps.some((c) => {
      const isEnabler = Boolean(
        c.fact?.faces.some((fc) => LIBRARY_CREATURE_CHEAT_ENABLER_RX.test(fc.oracleText ?? "")),
      );
      const isCreature = Boolean(c.fact?.faces[0]?.cardTypes.includes("Creature"));
      return (
        !isEnabler &&
        !isCreature &&
        Boolean(c.fact?.faces.some((fc) => LIBRARY_RETURN_HELPER_RX.test(fc.oracleText ?? "")))
      );
    });
    const descMentionsLibraryReveal =
      /\b(?:top\s+of\s+your\s+library|due\s+to\s+deck\s+construction|encountered\s+by|reveal\s+cards?\s+from\s+the\s+top)\b/i.test(
        descText,
      );

    if (
      allowLegacyLibraryInference &&
      candLibraryZoneIds.length === 0 &&
      hasLibraryCreatureEnabler &&
      hasTopdeckStackerComp &&
      descMentionsLibraryReveal &&
      mainboardCreatureCount <= 9
    ) {
      // Promote non-enabler Creature components into library-zone targets revealed directly from library!
      for (let idx = candNonLibraryComps.length - 1; idx >= 0; idx -= 1) {
        const c = candNonLibraryComps[idx];
        const isEnabler = Boolean(
          c.fact?.faces.some((fc) => LIBRARY_CREATURE_CHEAT_ENABLER_RX.test(fc.oracleText ?? "")),
        );
        const isCreature = Boolean(c.fact?.faces[0]?.cardTypes.includes("Creature"));
        if (!isEnabler && isCreature) {
          candLibraryZoneIds.push(c.oracleId);
          candNonLibraryComps.splice(idx, 1);
        }
      }
    }

    const allLibraryPiecesAreCreatures =
      candLibraryZoneIds.length >= 2 &&
      candLibraryZoneIds.every((id) =>
        Boolean(factByOracle.get(id)?.faces[0]?.cardTypes.includes("Creature")),
      );
    const candOptionalStackerIds: string[] = [];
    if (
      allowLegacyLibraryInference &&
      allLibraryPiecesAreCreatures &&
      hasLibraryCreatureEnabler &&
      mainboardCreatureCount <= 9
    ) {
      for (const c of candNonLibraryComps) {
        const isEnabler = Boolean(
          c.fact?.faces.some((fc) => LIBRARY_CREATURE_CHEAT_ENABLER_RX.test(fc.oracleText ?? "")),
        );
        const isCreature = Boolean(c.fact?.faces[0]?.cardTypes.includes("Creature"));
        const isTopdeckStacker = Boolean(
          c.fact?.faces.some((fc) => LIBRARY_RETURN_HELPER_RX.test(fc.oracleText ?? "")),
        );
        if (!isEnabler && !isCreature && isTopdeckStacker) {
          candOptionalStackerIds.push(c.oracleId);
        }
      }
    }
    const optionalStackerSet = new Set(candOptionalStackerIds);

    let maxBattlefieldMv = 0;
    let battlefieldSumMv = 0;
    let handCastSumMv = 0;
    let graveyardNonlandSetupCount = 0;

    for (const c of candNonLibraryComps) {
      if (optionalStackerSet.has(c.oracleId)) continue;
      const startsBattlefield = c.zones.includes("B") && !c.zones.includes("H");
      const startsGraveyard =
        c.zones.includes("G") && !c.zones.includes("H") && !c.zones.includes("B");
      if (startsBattlefield) {
        maxBattlefieldMv = Math.max(maxBattlefieldMv, c.mv);
        battlefieldSumMv += c.mv;
      } else if (startsGraveyard) {
        if (!c.isLand) graveyardNonlandSetupCount += 1;
      } else {
        handCastSumMv += c.mv;
      }
    }

    const castableComponentFacts = candNonLibraryComps
      .filter((c) => !optionalStackerSet.has(c.oracleId))
      .map((c) => c.fact)
      .filter((f): f is NonNullable<typeof f> => Boolean(f));
    const exactComponentMana = estimateComboComponentManaV2(castableComponentFacts, {
      manaNeeded: proc.manaNeeded.status === "present" ? proc.manaNeeded.value : null,
      description: proc.description.status === "present" ? proc.description.value : null,
      uses: proc.uses.map((u) => ({
        cardName:
          u.battlefieldCardState.status === "present" ? u.battlefieldCardState.value : undefined,
      })),
    });

    const effectiveExplicitMana =
      candOptionalStackerIds.length > 0 && explicitMana > 0
        ? Math.max(handCastSumMv, maxBattlefieldMv, explicitMana - candOptionalStackerIds.length)
        : explicitMana;
    const peakTurnMana =
      effectiveExplicitMana > 0
        ? Math.min(20, Math.max(2, effectiveExplicitMana, maxBattlefieldMv))
        : Math.min(
            20,
            Math.max(
              2,
              exactComponentMana,
              handCastSumMv + battlefieldSumMv,
              handCastSumMv,
              maxBattlefieldMv,
            ),
          );

    // Full-component deployment cost explicitly accounts for B-zone permanent casting costs,
    // H/S/C-zone spell casting costs, plus a modest 1-mana graveyard setup increment per nonland G-zone piece
    // (strictly excluding L-zone library pieces cheated onto the battlefield).
    const effectiveHandOrActivationMana = Math.max(effectiveExplicitMana, handCastSumMv);
    const fullDeploymentMana = Math.min(
      24,
      Math.max(
        peakTurnMana,
        battlefieldSumMv + effectiveHandOrActivationMana + graveyardNonlandSetupCount,
      ),
    );
    const candMana = peakTurnMana;

    if (
      candMana < bestManaThreshold ||
      (candMana === bestManaThreshold && fullDeploymentMana < bestFullDeploymentMana)
    ) {
      bestManaThreshold = candMana;
      bestFullDeploymentMana = fullDeploymentMana;
      bestBattlefieldSumMv = battlefieldSumMv;
      bestMaxBattlefieldMv = maxBattlefieldMv;
      bestExplicitTurnMana = effectiveHandOrActivationMana;
      bestLibraryZoneOracleIds = candLibraryZoneIds;
      bestOptionalLibraryStackerOracleIds = candOptionalStackerIds;
      chosenCandidate = cand;
    }
  }

  const requiresGraveyard = chosenCandidate.sourceProcedure.uses.some(
    (u) =>
      u.zoneLocations.status === "present" &&
      u.zoneLocations.value.some((z) => z.toUpperCase() === "G" || z.toLowerCase() === "graveyard"),
  );
  const templatePools = chosenCandidate.templateBindings
    .filter((tb) => tb.bindingStatus === "matched" && tb.matchedOracleIds.length > 0)
    .flatMap((tb) =>
      Array.from({ length: Math.min(2, tb.requiredQuantity) }, (_, q) => ({
        templateId: tb.templateId * 10 + q,
        matchedOracleIds: tb.matchedOracleIds,
      })),
    );

  // Detect hidden external ability-grant prerequisites (e.g. "You have a way to give Kelsien deathtouch")
  // that Spellbook lists in notable/easy prerequisites rather than as a formal template slot.
  // Adding the matching in-deck granter pool as an explicit slot gives accurate 3-card probability
  // and prevents 3-card locks from being misclassified as unconditional 2-card combos.
  const prereqText = [
    chosenCandidate.sourceProcedure.notablePrerequisites.status === "present"
      ? chosenCandidate.sourceProcedure.notablePrerequisites.value
      : "",
    chosenCandidate.sourceProcedure.easyPrerequisites.status === "present"
      ? chosenCandidate.sourceProcedure.easyPrerequisites.value
      : "",
  ].join("\n");
  let externalAbilityGrantNote: string | null = null;
  let missingExternalAbilityGrant: string | null = null;
  const grantMatch = EXTERNAL_ABILITY_GRANT_PREREQ_RX.exec(prereqText);
  if (grantMatch) {
    const reqKeyword = grantMatch[1].toLowerCase().replace(/\s+/g, " ");
    const excludeIds = new Set(route.components);
    const granters = findDeckAbilityGranters(reqKeyword, factByOracle, excludeIds);
    if (granters.length > 0) {
      templatePools.push({ templateId: 998001, matchedOracleIds: granters });
      const minGranterMv = Math.min(
        ...granters.map((oid) =>
          Math.round(
            factByOracle.get(oid) ? getEffectiveCastableCost(factByOracle.get(oid)!).manaValue : 2,
          ),
        ),
      );
      bestFullDeploymentMana = Math.min(24, bestFullDeploymentMana + Math.max(0, minGranterMv));
      const sampleNames = granters.slice(0, 3).map((oid) => factByOracle.get(oid)?.name ?? oid);
      const extra = granters.length - sampleNames.length;
      externalAbilityGrantNote = `Requires external ${reqKeyword} granter slot (${sampleNames.join(", ")}${extra > 0 ? `, +${extra} more` : ""}).`;
    } else {
      missingExternalAbilityGrant = `Requires an external ${reqKeyword} granter not found in this decklist.`;
    }
  }

  return {
    manaThreshold: Number.isFinite(bestManaThreshold) ? bestManaThreshold : fallbackSum,
    fullDeploymentMana: bestFullDeploymentMana,
    battlefieldSumMv: bestBattlefieldSumMv,
    maxBattlefieldMv: bestMaxBattlefieldMv,
    explicitTurnMana: bestExplicitTurnMana,
    requiredZones: requiresGraveyard ? ["graveyard"] : [],
    libraryZoneOracleIds: [...new Set(bestLibraryZoneOracleIds)].sort(),
    optionalLibraryStackerOracleIds: [...new Set(bestOptionalLibraryStackerOracleIds)].sort(),
    templatePools,
    externalAbilityGrantNote,
    missingExternalAbilityGrant,
  };
}

function stripReminderParensLocal(textValue: string): string {
  let out = textValue;
  let prev = "";
  while (out !== prev) {
    prev = out;
    out = out.replace(/\([^()]*\)/g, " ");
  }
  return out;
}

const ONCE_PER_TURN_CAP_RX =
  /\b(?:triggers?\s+only\s+once\s+each\s+turn|only\s+once\s+each\s+turn|for\s+the\s+first\s+time\s+each\s+turn|do\s+this\s+only\s+once\s+each\s+turn)\b/i;

const HELPER_TRIGGER_PATTERNS: Record<HelperTriggerKind, RegExp> = {
  "creature-etb":
    /\b(?:whenever\s+(?:another|a|an|one\s+or\s+more|[^,\n.;]{1,50}\s+or\s+another)\s+(?:nontoken\s+|nonartifact\s+|other\s+)?creatures?\b[^.\n]*\benters\b|alliance\s*[—–-]\s*whenever\s+another\s+creature\s+enters)\b/i,
  "creature-ltb":
    /\bwhenever\s+(?:another|a|an|one\s+or\s+more|[^,\n.;]{1,50}\s+or\s+another)\s+(?:nontoken\s+)?creatures?\b[^.\n]*\bleaves\s+the\s+battlefield\b/i,
  "death-trigger":
    /\bwhenever\s+(?:another|a|an|one\s+or\s+more|[^,\n.;]{1,50}\s+or\s+another)\s+(?:nontoken\s+)?creatures?\b[^.\n]*\bdies\b/i,
  "creature-sac":
    /\bwhenever\s+you\s+sacrifice\s+(?:a|an|another|one\s+or\s+more)\s+[^.\n]*creatures?\b/i,
  "artifact-etb": /\bwhenever\s+(?:another|an?)\s+(?:nontoken\s+)?artifacts?\b[^.\n]*\benters\b/i,
  "artifact-ltb":
    /\bwhenever\s+(?:another|an?)\s+(?:nontoken\s+)?artifacts?\b[^.\n]*\b(?:leaves\s+the\s+battlefield|is\s+put\s+into\s+a\s+graveyard)\b/i,
  storm: /\bstorm\b/i,
  magecraft: /\b(?:magecraft\b|whenever\s+you\s+cast\s+or\s+copy\s+an?\s+(?:instant|sorcery))\b/i,
  landfall: /\b(?:landfall\b|whenever\s+a\s+land\b[^.\n]*\benters)\b/i,
  "draw-trigger": /\bwhenever\s+(?:you|a\s+player|an\s+opponent)\s+draws?\s+a\s+card\b/i,
  "discard-trigger": /\bwhenever\s+you\s+discard\s+a\s+card\b/i,
  "lifegain-trigger": /\bwhenever\s+you\s+gain\s+life\b/i,
};

const PAYOFF_WIN_EFFECT_RX =
  /\b(?:deals?\s+(?:\d+|x|damage)\b[^.\n]*\b(?:opponent|each\s+player|any\s+target)|(?:each\s+|target\s+)?opponents?\s+loses?\s+(?:\d+|x)\s+life|mills?\s+(?:a|two|three|\d+|x)\s+cards?\b[^.\n]*(?:opponent|target\s+player)|venture\s+into\s+the\s+dungeon|take\s+the\s+initiative|poison\s+counter|you\s+win\s+the\s+game)\b/i;

const PAYOFF_VALUE_EFFECT_RX =
  /\b(?:draw\s+(?:a|an|two|\d+)\s+cards?|create\s+(?:a|an|two|\d+|x)\s+[^.\n]*token|add\s+\{|exile\s+target\s+[^.\n]*opponent|destroy\s+target\s+[^.\n]*opponent|return\s+target\s+[^.\n]*from\s+your\s+graveyard)\b/i;

const PAYOFF_MINOR_EFFECT_RX =
  /\b(?:gain\s+\d+\s+life|scry\s+\d+|surveil\s+\d+|put\s+(?:a|\d+)\s+\+1\/\+1\s+counters?|untap\s+target)\b/i;

/**
 * General deterministic in-deck payoff discovery for pure helper/trigger loops
 * (e.g. `Infinite creature ETB` / `Infinite creature LTB` / `Infinite death triggers`).
 * Scans non-component deck cards via reminder-stripped Oracle trigger clauses, excluding
 * once-per-turn caps, with zero card-name hardcoding.
 */
export function discoverHelperComboPayoffs(
  basic: BasicAnalysisHandoffV7,
  triggerKinds: readonly HelperTriggerKind[],
  excludeOracleIds: ReadonlySet<string>,
): {
  tier: "win-payoff" | "value-payoff" | "minor-payoff" | "none";
  payoffOracleIds: string[];
  allMatchedOracleIds: string[];
} {
  if (triggerKinds.length === 0) {
    return { tier: "none", payoffOracleIds: [], allMatchedOracleIds: [] };
  }

  const winIds: string[] = [];
  const valueIds: string[] = [];
  const minorIds: string[] = [];

  for (const fact of basic.cardFacts) {
    if (excludeOracleIds.has(fact.oracleId)) continue;
    const rawText = fact.faces.map((f) => f.oracleText ?? "").join("\n");
    const cleaned = stripReminderParensLocal(rawText);
    const paragraphs = cleaned
      .split(/\r?\n/)
      .map((p) => p.trim())
      .filter((p) => p.length > 0);

    let cardBestTier: "win-payoff" | "value-payoff" | "minor-payoff" | null = null;
    for (const para of paragraphs) {
      if (ONCE_PER_TURN_CAP_RX.test(para)) continue;
      const matchesTrigger = triggerKinds.some((kind) => {
        if (kind === "storm") {
          return (
            fact.keywords.some((k) => k.toLowerCase() === "storm") ||
            HELPER_TRIGGER_PATTERNS.storm.test(para)
          );
        }
        return HELPER_TRIGGER_PATTERNS[kind].test(para);
      });
      if (!matchesTrigger) continue;

      if (PAYOFF_WIN_EFFECT_RX.test(para)) {
        cardBestTier = "win-payoff";
        break;
      } else if (PAYOFF_VALUE_EFFECT_RX.test(para)) {
        cardBestTier = "value-payoff";
      } else if (PAYOFF_MINOR_EFFECT_RX.test(para)) {
        if (cardBestTier === null) cardBestTier = "minor-payoff";
      }
    }

    if (cardBestTier === "win-payoff") winIds.push(fact.oracleId);
    else if (cardBestTier === "value-payoff") valueIds.push(fact.oracleId);
    else if (cardBestTier === "minor-payoff") minorIds.push(fact.oracleId);
  }

  const sortUniq = (arr: string[]) => [...new Set(arr)].sort((a, b) => a.localeCompare(b));
  const sortedWin = sortUniq(winIds);
  const sortedValue = sortUniq(valueIds);
  const sortedMinor = sortUniq(minorIds);
  const allMatchedOracleIds = sortUniq([...sortedWin, ...sortedValue, ...sortedMinor]);

  if (sortedWin.length > 0) {
    return { tier: "win-payoff", payoffOracleIds: sortedWin, allMatchedOracleIds };
  }
  if (sortedValue.length > 0) {
    return { tier: "value-payoff", payoffOracleIds: sortedValue, allMatchedOracleIds };
  }
  if (sortedMinor.length > 0) {
    return { tier: "minor-payoff", payoffOracleIds: sortedMinor, allMatchedOracleIds };
  }
  return { tier: "none", payoffOracleIds: [], allMatchedOracleIds: [] };
}

const OPPONENT_OR_TABLE_GAP_RX =
  /\b(?:opponent(?:['’]s|[\s-]+dependent|\s+(?:with|to\s+have|to\s+control|to\s+hold|controls?|has|have|holding|hand|must|owns?|casts?|plays?))|opponents?['’]?\s+(?:hand|board|battlefield|graveyard|creatures?|permanents?|artifacts?|enchantments?|life)|table[\s-]+dependent)\b/i;

const INCOMPLETE_MANDATORY_LOOP_GAP_RX =
  /\b(?:mandatory\s+(?:infinite\s+)?loop|loop[\s-]+breaker|ends?\s+the\s+game\s+in\s+a\s+draw|avoid\s+drawing\s+the\s+game|unstoppable\s+trigger\s+loop|CR\s*104\.4b|CR\s*729\.4|stack[\s-]+speed\s+payoff)\b/i;

const UNVERIFIED_EXTERNAL_GAP_RX =
  /\b(?:external\s+(?:condition|state)|missing\s+evidence|cannot\s+be\s+verified)\b/i;

function classifyComboOutletCategory(
  outletKinds: readonly string[],
  produces: readonly string[],
): ComboOutletCategory {
  if (outletKinds.includes("game-end")) return "direct-win";
  const producesText = produces.join(" ; ");
  // Direct opponent mill / damage / life-loss / explicit win (strictly excluding self-mill-only or storm-only loops)
  if (
    /\b(?:infinite|near-infinite)\s+(?:damage|life\s+loss|mill)\b(?!\s+self)/i.test(producesText) ||
    /\b(?:opponents?\s+lose|each\s+opponent\s+loses|you\s+win\s+the\s+game)\b/i.test(producesText)
  ) {
    return "direct-win";
  }
  if (outletKinds.includes("sustained-restriction")) return "sustained-lock";
  if (outletKinds.includes("repeatable-resource")) return "repeatable-resource-needs-outlet";
  if (outletKinds.includes("finite-benefit")) return "finite-benefit";
  return "unspecified";
}

function evaluateComboResolutionAndOutlet(
  route: AdvancedAnalysisHandoffV4["knownCombos"]["routeGroups"]["routes"][number],
  advanced: AdvancedAnalysisHandoffV4,
  ledger: FinalLedgerV2,
): {
  rulesAccepted: boolean;
  rulesRejected: boolean;
  resolvedInModule3: boolean;
  unresolvedGaps: string[];
  resolutionNote: string | null;
  outletCategory: ComboOutletCategory;
  prerequisiteBucket: ComboPrerequisiteBucket;
} {
  const matchingStatuses = ledger.comboStatuses.filter((c) => c.routeId === route.routeId);
  const assessments = advanced.knownCombos.assessments.filter((a) =>
    route.candidateIds.includes(a.candidateId),
  );
  const candidates = advanced.knownCombos.retrieval.candidates.filter((c) =>
    route.candidateIds.includes(c.candidateId),
  );
  const outletKinds = [...new Set(assessments.flatMap((a) => a.outletKinds ?? []))];
  const produces = candidates.flatMap((c) =>
    c.sourceProcedure.produces.status === "present"
      ? c.sourceProcedure.produces.value.map((p) => p.name)
      : [],
  );
  const outletCategory = classifyComboOutletCategory(outletKinds, produces);

  const upstreamBuckets = assessments
    .map((a) => a.prerequisiteBucket)
    .filter((b): b is ComboPrerequisiteBucket => Boolean(b && b !== "none"));
  const acceptedExternalBucket: ComboPrerequisiteBucket =
    outletCategory !== "direct-win" &&
    upstreamBuckets.includes("incomplete-loop-needs-in-deck-outlet")
      ? "incomplete-loop-needs-in-deck-outlet"
      : upstreamBuckets.includes("external-opponent-dependent")
        ? "external-opponent-dependent"
        : "none";

  if (matchingStatuses.some((c) => c.finalVerdict === "accepted")) {
    return {
      rulesAccepted: true,
      rulesRejected: false,
      resolvedInModule3: acceptedExternalBucket === "none",
      unresolvedGaps: [],
      resolutionNote:
        acceptedExternalBucket === "external-opponent-dependent"
          ? "External opponent or table-state prerequisite cannot be proven from the 100-card decklist alone."
          : acceptedExternalBucket === "incomplete-loop-needs-in-deck-outlet"
            ? "Incomplete mandatory loop: requires an additional in-deck win outlet or instant-speed loop-breaker to avoid drawing the game."
            : null,
      outletCategory,
      prerequisiteBucket: acceptedExternalBucket,
    };
  }
  if (matchingStatuses.length > 0 && matchingStatuses.every((c) => c.finalVerdict === "rejected")) {
    return {
      rulesAccepted: false,
      rulesRejected: true,
      resolvedInModule3: false,
      unresolvedGaps: [],
      resolutionNote: "Rejected during rules and consistency audit.",
      outletCategory,
      prerequisiteBucket: "none",
    };
  }

  // Unresolved upstream: consume unified E1 3-bucket classification from S-23 (or derive deterministically for @4 fixtures).
  const allGaps = [...new Set(assessments.flatMap((a) => a.gaps))];
  const derivedBucket = classifyComboPrerequisiteBucket({ gaps: allGaps, produces });
  const opponentGaps = allGaps.filter((g) => OPPONENT_OR_TABLE_GAP_RX.test(g));
  const incompleteLoopGaps = allGaps.filter((g) => INCOMPLETE_MANDATORY_LOOP_GAP_RX.test(g));
  const otherUnverifiedGaps = allGaps.filter((g) => UNVERIFIED_EXTERNAL_GAP_RX.test(g));

  const prerequisiteBucket: ComboPrerequisiteBucket =
    incompleteLoopGaps.length > 0 ||
    (outletCategory !== "direct-win" &&
      upstreamBuckets.includes("incomplete-loop-needs-in-deck-outlet"))
      ? "incomplete-loop-needs-in-deck-outlet"
      : upstreamBuckets.includes("external-opponent-dependent") || opponentGaps.length > 0
        ? "external-opponent-dependent"
        : derivedBucket;

  const hasResolvableSeverity = matchingStatuses.some(
    (c) => c.finalVerdict === "unresolved" && c.gapSeverity === "resolvable-in-module3",
  );
  if (
    hasResolvableSeverity &&
    prerequisiteBucket !== "external-opponent-dependent" &&
    prerequisiteBucket !== "incomplete-loop-needs-in-deck-outlet" &&
    otherUnverifiedGaps.length === 0
  ) {
    return {
      rulesAccepted: false,
      rulesRejected: false,
      resolvedInModule3: true,
      unresolvedGaps: [],
      resolutionNote:
        allGaps.length > 0
          ? "Deck-internal prerequisites evaluated by joint mana/zone feasibility."
          : null,
      outletCategory,
      prerequisiteBucket: allGaps.length > 0 ? "standard-resource-setup" : "none",
    };
  }
  const blockingGaps =
    prerequisiteBucket === "external-opponent-dependent"
      ? opponentGaps.length > 0
        ? opponentGaps
        : allGaps
      : prerequisiteBucket === "incomplete-loop-needs-in-deck-outlet"
        ? incompleteLoopGaps.length > 0
          ? incompleteLoopGaps
          : allGaps
        : otherUnverifiedGaps.length > 0
          ? otherUnverifiedGaps
          : allGaps;
  const resolutionNote =
    prerequisiteBucket === "external-opponent-dependent"
      ? "Depends on opponent-controlled or table-state condition(s) that cannot be proven from the 100-card decklist alone."
      : prerequisiteBucket === "incomplete-loop-needs-in-deck-outlet"
        ? "Incomplete mandatory loop: requires an additional in-deck win outlet or instant-speed loop-breaker to avoid drawing the game (not an opponent-controlled prerequisite)."
        : "Unresolved prerequisite(s) require manual or deck-specific rules verification before counting as an unconditional active combo.";
  return {
    rulesAccepted: false,
    rulesRejected: false,
    resolvedInModule3: false,
    unresolvedGaps: blockingGaps,
    resolutionNote,
    outletCategory,
    prerequisiteBucket,
  };
}

function detectDeckComboWinOutlets(basic: BasicAnalysisHandoffV7): string[] {
  const outlets: string[] = [];
  for (const fact of basic.cardFacts) {
    const fullText = fact.faces.map((f) => f.oracleText ?? "").join("\n");
    const manaCost = fact.faces.map((f) => f.manaCost ?? "").join("");
    const hasStorm =
      fact.keywords.some((k) => k.toLowerCase() === "storm") || /\bstorm\b/i.test(fullText);
    const stormCloser =
      hasStorm &&
      /\b(?:deals?\s+\d+\s+damage|mills?\s+(?:three|\d+)\s+cards?|loses?\s+\d+\s+life|exile\s+the\s+top\s+card\s+of\s+your\s+library[^.\n]*without\s+paying)\b/i.test(
        fullText,
      );
    const altWin = /\byou\s+win\s+the\s+game\b/i.test(fullText);
    const scalableBurn =
      /\{X\}/i.test(manaCost) &&
      /\b(?:each\s+opponent|target\s+opponent|any\s+target)\b/i.test(fullText) &&
      /\b(?:deals?\s+X\s+damage|loses?\s+X\s+life)\b/i.test(fullText);
    const castDamagePayoff =
      /\bwhenever\s+you\s+cast\s+(?:an?\s+(?:instant|sorcery|noncreature|spell)|a\s+spell)\b[^.\n]*\bdeals?\s+\d+\s+damage\s+to\s+each\s+opponent\b/i.test(
        fullText,
      );
    const commanderUltCastBurst =
      fact.zone === "command" &&
      (/\bexile\s+the\s+top\s+(?:eight|\d+)\s+cards?\s+of\s+your\s+library\b[^\n]{0,120}\bwithout\s+paying\b/i.test(
        fullText,
      ) ||
        /\beach\s+player\s+exiles?\s+cards?\s+from\s+the\s+top\s+of\s+their\s+library\b[^\n]{0,180}\byou\s+may\s+cast\b[^\n]{0,120}\bwithout\s+paying\b/i.test(
          fullText,
        ));
    if (stormCloser || altWin || scalableBurn || castDamagePayoff || commanderUltCastBurst) {
      outlets.push(fact.oracleId);
    }
  }
  return [...new Set(outlets)].sort((a, b) => a.localeCompare(b));
}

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

function evaluateSingleRoute(params: {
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
function computeManaScrewProfile(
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
function computeEffectiveRoleAdequacy(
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
          } as unknown as import("../../01-basic-analysis/basic-v2").BasicAnalysisHandoffV9);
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

function buildDiagnostics(params: {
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

export function analyzeJointFeasibility(
  basic: BasicAnalysisHandoffV7,
  advanced: AdvancedAnalysisHandoffV4,
  ledger: FinalLedgerV2,
  policy: FeasibilityPolicy,
  numericRoles?: WorkflowNumericRoles,
): JointFeasibilityReport {
  const commanderOracleIds = new Set(basic.snapshot.commanders.map((c) => c.oracleId));
  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const manaCardByOracle = new Map(basic.manaAnalysis.cards.map((c) => [c.oracleId, c]));
  const fineRolesList = basic.capabilityFeatures.fineRoles ?? [];

  let weightedDrawVelocity = 0;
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
      const drawMv =
        manaCardByOracle.get(oracleId)?.effectiveManaSpentFloor ??
        getEffectiveCastableCost(fact).manaValue;
      const mvWeight =
        drawMv <= 1 ? 1.5 : drawMv <= 2 ? 1.2 : drawMv <= 3 ? 0.95 : drawMv <= 4 ? 0.65 : 0.45;
      const cmdBonus = commanderOracleIds.has(oracleId) ? 1.75 : 1.0;

      let bestRate = 0;
      for (const fr of entries) {
        const traits = fr.structuralTraits;
        if (traits?.drawQuality === "pure-topdeck-selection") {
          bestRate = Math.max(bestRate, fr.repeatable ? 0.035 : 0.015);
        } else if (traits?.agency === "opponent-driven" && fr.repeatable) {
          // 4-player pod repeatable opponent-driven engines (e.g. Mystic Remora, Rhystic Study, Esper Sentinel).
          bestRate = Math.max(bestRate, 0.22);
        } else if (fr.fineRole === "wheel") {
          // Wheel effects refresh 7 cards deep into the library.
          bestRate = Math.max(bestRate, 0.13);
        } else if (traits?.drawQuality === "selection-plus-draw") {
          const selBoost = computeSelectionQualityMultiplier(
            traits.lookDepth ?? 0,
            traits.cardsToHand ?? 0,
          );
          bestRate = Math.max(bestRate, (fr.repeatable ? 0.095 : 0.04) * selBoost);
        } else {
          bestRate = Math.max(bestRate, fr.repeatable ? 0.09 : 0.032);
        }
      }
      weightedDrawVelocity += fact.quantity * bestRate * mvWeight * cmdBonus;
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
      const mvWeight =
        fact.manaValue <= 1 ? 1.45 : fact.manaValue <= 2 ? 1.15 : fact.manaValue <= 3 ? 0.9 : 0.55;
      const baseRate = info.repeatable ? 0.085 : 0.03;
      const cmdBonus = commanderOracleIds.has(oracleId) ? 1.75 : 1.0;
      weightedDrawVelocity += fact.quantity * baseRate * mvWeight * cmdBonus;
    }
  }
  const extraDrawPerTurn = Math.min(2.8, weightedDrawVelocity);
  const graveyardSupplied = hasGraveyardSupply(basic, advanced);
  const rejectedAntiClusterHashes = getRejectedAntiClusterHashes(ledger);
  const pileTutors = detectPileTutors(basic);

  // Evaluate each plan path.
  const pathFeasibilities: RouteFeasibility[] = ledger.finalPlan.paths.map((path) => {
    const slots =
      path.keySlotOracleIds.length > 0
        ? path.keySlotOracleIds.slice(0, 4)
        : path.evidenceOracleIds.slice(0, 3);
    const derivedMana = slots.reduce(
      (maxMv, id) => Math.max(maxMv, Math.round(factByOracle.get(id)?.manaValue ?? 3)),
      3,
    );
    const manaThreshold = path.manaThreshold ?? Math.min(12, Math.max(3, derivedMana + 1));
    return evaluateSingleRoute({
      basic,
      advanced,
      policy,
      rejectedAntiClusterHashes,
      targetId: path.claimId,
      targetKind: "plan-path",
      active: path.verdict !== "rejected",
      slotOracleIds: slots,
      manaThreshold,
      requiredZones: path.requiredZones,
      commanderDependence: path.commanderDependence,
      declaredEarliestTurn: path.targetTurnWindow?.earliestTurn ?? null,
      extraDrawPerTurn,
      graveyardSupplied,
    });
  });

  // Evaluate each combo route from Module 2 with strict Module-3 gap verification, full-component deployment cost,
  // and deterministic in-deck payoff discovery for helper-only trigger loops.
  const commanderIds = new Set(basic.snapshot.commanders.map((c) => c.oracleId));
  const verifiedReachabilityInputs: ReachabilityRouteInput[] = [];
  const comboFeasibilities: RouteFeasibility[] = advanced.knownCombos.routeGroups.routes.map(
    (route) => {
      const resolution = evaluateComboResolutionAndOutlet(route, advanced, ledger);
      const reqs = deriveComboRouteRequirements(
        route,
        advanced,
        factByOracle,
        basic.schemaVersion !== "BasicAnalysisHandoff@9",
      );
      const {
        manaThreshold,
        fullDeploymentMana,
        battlefieldSumMv,
        maxBattlefieldMv,
        explicitTurnMana,
        requiredZones,
        libraryZoneOracleIds,
        optionalLibraryStackerOracleIds,
        templatePools,
        externalAbilityGrantNote,
        missingExternalAbilityGrant,
      } = reqs;
      const active =
        (resolution.rulesAccepted || resolution.resolvedInModule3) && !missingExternalAbilityGrant;
      const usesCommander = route.components.some((id) => commanderIds.has(id));

      const matchingStatuses = ledger.comboStatuses.filter((c) => c.routeId === route.routeId);
      const isHelperOnly =
        matchingStatuses.length > 0 && matchingStatuses.every((s) => Boolean(s.helperOnly));
      const helperTriggerKinds = [
        ...new Set(matchingStatuses.flatMap((s) => s.helperTriggerKinds ?? [])),
      ] as HelperTriggerKind[];

      let effectiveTemplatePools = templatePools;
      let effectiveOutletCategory = resolution.outletCategory;
      let effectiveFullDeploymentMana = fullDeploymentMana;
      let effectiveResolutionNote =
        missingExternalAbilityGrant ?? externalAbilityGrantNote ?? resolution.resolutionNote;
      let helperPayoffOracleIds: string[] | undefined;
      let helperPayoffTier: "win-payoff" | "value-payoff" | "minor-payoff" | "none" | undefined;

      if (active && isHelperOnly) {
        const discovered = discoverHelperComboPayoffs(
          basic,
          helperTriggerKinds,
          new Set(route.components),
        );
        helperPayoffTier = discovered.tier;
        helperPayoffOracleIds = discovered.payoffOracleIds;
        if (discovered.tier !== "none" && discovered.payoffOracleIds.length > 0) {
          effectiveTemplatePools = [
            ...templatePools,
            { templateId: 999001, matchedOracleIds: discovered.payoffOracleIds },
          ];
          effectiveOutletCategory =
            discovered.tier === "win-payoff"
              ? "direct-win"
              : discovered.tier === "value-payoff"
                ? "repeatable-resource-needs-outlet"
                : "finite-benefit";
          const minPayoffMv = Math.min(
            ...discovered.payoffOracleIds.map((oid) =>
              Math.round(factByOracle.get(oid)?.manaValue ?? 3),
            ),
          );
          effectiveFullDeploymentMana = Math.min(24, fullDeploymentMana + Math.max(0, minPayoffMv));
          const payoffNames = discovered.payoffOracleIds
            .map((oid) => factByOracle.get(oid)?.name ?? oid)
            .slice(0, 3);
          const extraCount = discovered.payoffOracleIds.length - payoffNames.length;
          effectiveResolutionNote = `Trigger/helper loop evaluated with in-deck payoff slot (${payoffNames.join(", ")}${extraCount > 0 ? `, +${extraCount} more` : ""}).`;
        } else {
          effectiveOutletCategory = "finite-benefit";
          effectiveResolutionNote =
            effectiveResolutionNote ??
            "Trigger/helper loop without a detected standalone in-deck win payoff.";
        }
      }

      const includeInReachability =
        active &&
        (!isHelperOnly || helperPayoffTier === "win-payoff" || helperPayoffTier === "value-payoff");
      if (includeInReachability) {
        verifiedReachabilityInputs.push({
          routeId: route.routeId,
          components: [...route.components],
          libraryZoneOracleIds,
          optionalLibraryStackerOracleIds,
          templatePools: effectiveTemplatePools,
          manaThreshold,
          requiredZones,
          outletCategory: effectiveOutletCategory,
        });
      }
      const comboDispositionHint: ComboDisposition | undefined = resolution.rulesRejected
        ? "rules-rejected"
        : !active
          ? "unresolved-condition"
          : undefined;
      return evaluateSingleRoute({
        basic,
        advanced,
        policy,
        rejectedAntiClusterHashes,
        targetId: route.routeId,
        targetKind: "combo-route",
        active,
        computeConditionalTimelineWhenInactive: comboDispositionHint === "unresolved-condition",
        comboDispositionHint,
        outletCategory: effectiveOutletCategory,
        prerequisiteBucket: resolution.prerequisiteBucket,
        unresolvedGaps: resolution.unresolvedGaps,
        resolutionNote: effectiveResolutionNote,
        slotOracleIds: route.components,
        libraryZoneOracleIds,
        optionalLibraryStackerOracleIds,
        templatePools: effectiveTemplatePools,
        manaThreshold,
        fullDeploymentMana: effectiveFullDeploymentMana,
        battlefieldSumMv,
        maxBattlefieldMv,
        explicitTurnMana,
        helperPayoffOracleIds,
        helperPayoffTier,
        requiredZones,
        commanderDependence: usesCommander ? "required" : "independent",
        extraDrawPerTurn,
        graveyardSupplied,
        pileTutors,
      });
    },
  );

  const deckWinLineReachability = computeDeckWinLineReachability({
    basic,
    advanced,
    policy,
    verifiedRoutes: verifiedReachabilityInputs,
    rejectedAntiClusterHashes,
    extraDrawPerTurn,
    graveyardSupplied,
    pileTutors,
  });

  const manaScrewProfile = computeManaScrewProfile(basic, policy);

  // G2: Upgrade planSpeedTier to reflect low-curve fast-mana turbo decks & whole-deck reachability.
  const nonlandsForPace = basic.cardFacts.filter(
    (f) => !(f.faces[0]?.typeLine ?? "").toLowerCase().includes("land"),
  );
  const nonlandCopiesForPace = nonlandsForPace.reduce((s, f) => s + f.quantity, 0);
  const avgCastableMv =
    nonlandCopiesForPace > 0
      ? nonlandsForPace.reduce(
          (s, f) => s + getEffectiveCastableCost(f).manaValue * f.quantity,
          0,
        ) / nonlandCopiesForPace
      : 3.0;
  const earlySpellCopies = nonlandsForPace
    .filter((f) => getEffectiveCastableCost(f).manaValue <= 2)
    .reduce((s, f) => s + f.quantity, 0);
  const earlySpellDensity = nonlandCopiesForPace > 0 ? earlySpellCopies / nonlandCopiesForPace : 0;

  const activeTypicalTurns = [...pathFeasibilities, ...comboFeasibilities]
    .filter((r) => r.status === "feasible" || r.status === "conditional-feasible")
    .map(
      (r) =>
        r.typicalViableTurn ??
        (r.earliestViableTurn !== null ? Math.min(10, r.earliestViableTurn + 3) : 9),
    );
  if (deckWinLineReachability.typicalAnyWinLineTurn !== null) {
    activeTypicalTurns.push(deckWinLineReachability.typicalAnyWinLineTurn);
  } else if (deckWinLineReachability.earliestAnyWinLineTurn !== null) {
    activeTypicalTurns.push(Math.min(10, deckWinLineReachability.earliestAnyWinLineTurn + 3));
  }
  const fastestTurn = activeTypicalTurns.length > 0 ? Math.min(...activeTypicalTurns) : 8;
  const isTurboFastCurve =
    avgCastableMv <= 2.35 &&
    manaScrewProfile.weightedFastManaSources >= 5.0 &&
    earlySpellDensity >= 0.55;
  const planSpeedTier: "fast" | "midrange" | "late" =
    fastestTurn <= 5 || isTurboFastCurve
      ? "fast"
      : fastestTurn <= 7 || avgCastableMv <= 3.6
        ? "midrange"
        : "late";

  // G2: Upgrade commanderFragilityOverall to combine recast-tax fragility, commander synergy share,
  // and commander-gated support cards (e.g. Fierce Guardianship, Deflecting Swat, Jeska's Will, Mox Amber).
  const activePathList = pathFeasibilities.filter((p) => p.status !== "inactive");
  const commanderDependentFragilities = activePathList
    .filter((p) => p.commanderTaxImpact.commanderDependence !== "independent")
    .map((p) => p.commanderTaxImpact.fragilityScore);
  const dependentShare =
    activePathList.length > 0 ? commanderDependentFragilities.length / activePathList.length : 0;
  const recastTaxFragility =
    commanderDependentFragilities.length > 0
      ? (0.6 * Math.max(...commanderDependentFragilities) +
          0.4 *
            (commanderDependentFragilities.reduce((sum, f) => sum + f, 0) /
              commanderDependentFragilities.length)) *
        (0.35 + 0.65 * dependentShare)
      : 0;

  let totalSynergyWeight = 0;
  let commanderSynergyWeight = 0;
  for (const rel of advanced.mechanisms.relations) {
    if (rel.polarity !== "synergy") continue;
    const w = rel.candidateScore ?? 0.25;
    totalSynergyWeight += w;
    if (commanderIds.has(rel.from.oracleId) || commanderIds.has(rel.to.oracleId)) {
      commanderSynergyWeight += w;
    }
  }
  const commanderSynergyShare =
    totalSynergyWeight > 0 ? clamp01(commanderSynergyWeight / totalSynergyWeight) : 0;

  const cheapMainLegendaries = basic.cardFacts
    .filter(
      (f) =>
        f.zone === "main" &&
        /\bLegendary\b/.test(f.faces[0]?.typeLine ?? "") &&
        /\b(?:Creature|Planeswalker)\b/.test(f.faces[0]?.typeLine ?? "") &&
        getEffectiveCastableCost(f).manaValue <= 2,
    )
    .reduce((s, f) => s + f.quantity, 0);
  const hasCheapCommander = basic.snapshot.commanders.some(
    (c) => getEffectiveCastableCost(c).manaValue <= 2,
  );
  let commanderGatedCardCount = 0;
  for (const f of basic.cardFacts) {
    if (f.zone !== "main") continue;
    const txt = f.faces.map((fc) => fc.oracleText ?? "").join(" ");
    if (/\bif\s+you\s+control\s+a\s+commander\b|\bcontrol\s+a\s+commander\b/i.test(txt)) {
      commanderGatedCardCount += f.quantity;
    } else if (
      hasCheapCommander &&
      cheapMainLegendaries <= 3 &&
      /\blegendary\s+creatures?\s+and\s+planeswalkers?\s+you\s+control\b/i.test(txt)
    ) {
      commanderGatedCardCount += f.quantity;
    }
  }
  const gatedFragility = Math.min(0.25, commanderGatedCardCount * 0.045);

  const commanderFragilityOverall =
    commanderDependentFragilities.length === 0 &&
    commanderGatedCardCount === 0 &&
    commanderSynergyShare < 0.1
      ? 0
      : round4(
          clamp01(
            0.65 * recastTaxFragility +
              0.2 * Math.min(1, commanderSynergyShare * 1.6) +
              gatedFragility,
          ),
        );

  // Strictly measure system blind spots (unsupported search pools), NOT confirmed deck weaknesses (infeasible routes)
  // or opponent-library target-dependent searches (e.g. Path to Exile).
  const unsupportedPools = basic.staticSearchPools.filter((p) => p.status === "unsupported").length;
  const totalPools = basic.staticSearchPools.length;
  const unsupportedMechanismRatio = round4(
    clamp01(totalPools > 0 ? unsupportedPools / totalPools : 0),
  );

  const diagnostics = buildDiagnostics({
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
  });

  return jointFeasibilityReportSchema.parse({
    schemaVersion: "JointFeasibilityReport@1",
    nodeVersion: numericRoles
      ? "2.67.0"
      : basic.schemaVersion === "BasicAnalysisHandoff@9"
        ? basic.roleEffectiveness.schemaVersion === "RoleEvidence@12"
          ? "1.9.0"
          : basic.roleEffectiveness.schemaVersion === "RoleEvidence@11"
            ? "1.8.0"
            : basic.roleEffectiveness.schemaVersion === "RoleEvidence@10"
              ? "1.7.0"
              : basic.roleEffectiveness.schemaVersion === "RoleEvidence@9"
                ? "1.6.0"
                : basic.roleEffectiveness.schemaVersion === "RoleEvidence@8"
                  ? "1.5.0"
                  : "1.4.0"
        : D14_FEASIBILITY_V1_VERSION,
    ...(basic.schemaVersion === "BasicAnalysisHandoff@9"
      ? {
          supportWindowAnalysis: projectConditionalSupportWindows(basic, [
            ...new Set([
              ...ledger.finalPlan.paths
                .filter((path) => path.verdict === "accepted")
                .flatMap((path) => path.keySlotOracleIds),
              ...ledger.comboStatuses
                .filter((status) => status.finalVerdict === "accepted")
                .flatMap((status) => status.components),
            ]),
          ]),
          accessCoverage: {
            slotPolicyVersion: SLOT_ACCESS_POLICY.version,
            tutorPolicyVersion: TUTOR_ACCESS_POLICY.version,
            estimateKind: "uncalibrated-readiness-interpolation",
            excludedTutorOracleIds: [
              ...new Set(
                basic.staticSearchPools
                  .filter(
                    (pool) =>
                      pool.status !== "exact" || !projectTutorAccessModeForPool(basic, pool),
                  )
                  .map((pool) => pool.oracleId),
              ),
            ].sort(),
            assumptions: [
              "Uniform sampling without replacement; one physical source fills at most one required slot.",
              "Readiness interpolates between natural access and eligible-tutor access under a declared heuristic policy.",
              "Timing, colored payment, variable output, pile tutors and recovery require separate state evaluation.",
              "Overlapping pile-access alternatives use union bounds; the reported point selects a supported single-access estimate.",
            ],
          },
        }
      : {}),
    policyVersion: policy.version,
    snapshotHash: basic.snapshot.contentHash,
    planSpeedTier,
    pathFeasibilities,
    comboFeasibilities,
    deckWinLineReachability,
    manaScrewProfile,
    commanderFragilityOverall,
    unsupportedMechanismRatio,
    diagnostics,
  });
}
