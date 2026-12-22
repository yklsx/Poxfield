import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type { RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../01-basic-analysis/basic-v2";
import { getCurveDisplayCost } from "../../01-basic-analysis/mana-v2";
import type { AdvancedAnalysisHandoffV6 } from "../../02-advanced-analysis/workflow-v2";
import {
  discoveredEngineAttributionSchema,
  discoveredEngineFeasibilitySchema,
  type AcceptedDiscoveredEngineRecord,
  type BracketAssessmentV2,
  type ComboOutletCategory,
  type DeckFeatureVectorV2,
  type DiscoveredEngineAttribution,
  type DiscoveredEngineFeasibility,
  type EvidenceConfidenceAssessmentV2,
  type FinalLedgerV2,
  type JointFeasibilityReport,
  type PlayerSafeDiscoveredEngineSummary,
} from "../contracts";

export const D14_DISCOVERED_ENGINE_VERSION = "2.68.0" as const;
export const R40_DISCOVERED_ENGINE_VERSION = "2.44.0" as const;
export const R41_DISCOVERED_ENGINE_VERSION = "2.13.0" as const;
export const R42_DISCOVERED_ENGINE_VERSION = "2.5.0" as const;
export const R43_DISCOVERED_ENGINE_VERSION = "2.42.0" as const;
export const M3_INPUT_DISCOVERED_ENGINE_VERSION = "1.24.0" as const;
export const M3_HANDOFF_DISCOVERED_ENGINE_VERSION = "1.41.0" as const;

export const DISCOVERED_ENGINE_FEASIBILITY_POLICY_V1 = {
  version: "DiscoveredEngineFeasibilityPolicy@1" as const,
  monteCarloTrials: 4000,
  openingHandSize: 7,
  turnDraws: { t5: 12, t7: 14, t10: 17 },
  exactHypergeometricMaxRequiredSlots: 2,
} as const;

export const DISCOVERED_ENGINE_CONTRIBUTION_POLICY_V1 = {
  version: "DiscoveredEngineContributionPolicy@1" as const,
  perEngineCap: 0.14,
  deckTotalCap: 0.24,
  commanderShareCap: 0.25,
  engineKindBaseWeights: {
    "commander-core-engine": 0.12,
    "deck-architecture-exploit": 0.13,
    "hidden-combo-line": 0.14,
    "multi-card-value-loop": 0.1,
    "combo-prerequisite-correction": 0.0,
  } as Record<AcceptedDiscoveredEngineRecord["engineKind"], number>,
  outletMultipliers: {
    "game-end": 1.0,
    "sustained-restriction": 0.9,
    "board-control": 0.85,
    "repeatable-resource": 0.8,
    "finite-benefit": 0.55,
  } as Record<AcceptedDiscoveredEngineRecord["outlet"]["kind"], number>,
  sharedResourcePenaltyPerCard: 0.22,
} as const;

function round4(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 10_000) / 10_000;
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

/** Deterministic Mulberry32 PRNG seeded from SHA-256 hex digest. */
function createSeededRng(seedHex: string): () => number {
  let state = Number.parseInt(seedHex.slice(0, 8), 16) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function logChoose(n: number, k: number): number {
  if (k < 0 || k > n) return -Infinity;
  if (k === 0 || k === n) return 0;
  let sum = 0;
  const m = Math.min(k, n - k);
  for (let i = 1; i <= m; i += 1) {
    sum += Math.log(n - m + i) - Math.log(i);
  }
  return sum;
}

/** Exact hypergeometric probability of drawing at least 1 card from a pool of size K in d draws from N. */
function probAtLeastOne(N: number, K: number, d: number): number {
  if (K <= 0) return 0;
  if (d >= N || K > N - d) return 1;
  if (d <= 0) return 0;
  const pZero = Math.exp(logChoose(N - K, d) - logChoose(N, d));
  return clamp01(1 - pZero);
}

/** Exact probability of drawing ALL k distinct singletons from deck size N in d draws. */
function probAllSingletons(N: number, k: number, d: number): number {
  if (k <= 0) return 1;
  if (d < k || k > N) return 0;
  if (d >= N) return 1;
  return clamp01(Math.exp(logChoose(N - k, d - k) - logChoose(N, d)));
}

function parseManaCostNumber(manaText: string | null | undefined): number | null {
  if (!manaText) return null;
  let total = 0;
  let matched = false;
  const matches = manaText.matchAll(/\{([^}]+)\}/g);
  for (const m of matches) {
    matched = true;
    const token = m[1].trim().toUpperCase();
    if (/^\d+$/.test(token)) total += Number.parseInt(token, 10);
    else if (token === "X" || token === "Y" || token === "Z") total += 2;
    else total += 1;
  }
  return matched ? total : null;
}

function mapOutletToComboCategory(
  kind: AcceptedDiscoveredEngineRecord["outlet"]["kind"],
): ComboOutletCategory {
  switch (kind) {
    case "game-end":
      return "direct-win";
    case "sustained-restriction":
      return "sustained-lock";
    case "board-control":
      return "sustained-lock";
    case "repeatable-resource":
      return "repeatable-resource-needs-outlet";
    case "finite-benefit":
      return "finite-benefit";
  }
}

/**
 * Estimate conditional mana availability at turn T using Module 1 manaAnalysis landDrop/producer profile.
 */
function estimateManaFactorAtTurn(
  basic: BasicAnalysisHandoffV7,
  manaNeeded: number,
  turn: number,
): number {
  if (manaNeeded <= 0) return 1;
  const landDrops = basic.manaAnalysis.landDrops;
  const dropEntry = landDrops.find(
    (l) => l.turn === Math.min(turn, landDrops[landDrops.length - 1]?.turn ?? turn),
  );
  const baseLandProb = dropEntry?.probability ?? 0.65;
  const rampCount =
    basic.capabilityFeatures.roleTotals.find((r) => r.role === "mana-acceleration")?.entities ?? 0;
  const expectedManaAtTurn =
    turn * Math.max(0.55, baseLandProb) + Math.min(2.5, rampCount * 0.12 * (turn / 5));
  if (expectedManaAtTurn >= manaNeeded + 1.5) return 0.96;
  if (expectedManaAtTurn >= manaNeeded)
    return clamp01(0.75 + 0.14 * (expectedManaAtTurn - manaNeeded));
  return clamp01(
    Math.max(0.08, 0.75 * Math.pow(expectedManaAtTurn / Math.max(1, manaNeeded), 1.6)),
  );
}

/**
 * Bounded reproducible Monte Carlo simulation over distinct physical library cards (zero physical card double-counting).
 */
function simulateDistinctSlotPools(params: {
  libraryCardIds: string[];
  requiredSingletonIds: string[];
  poolSlots: Array<{ candidateOracleIds: string[]; requiredDistinctCards: number }>;
  draws: number;
  trials: number;
  seedHex: string;
}): { probability: number; samplingErrorMargin: number } {
  const { libraryCardIds, requiredSingletonIds, poolSlots, draws, trials, seedHex } = params;
  const n = libraryCardIds.length;
  if (n === 0 || draws <= 0) return { probability: 0, samplingErrorMargin: 0 };
  const effectiveDraws = Math.min(n, draws);
  const rng = createSeededRng(seedHex);
  const reqSet = new Set(requiredSingletonIds);
  const poolSets = poolSlots.map((s) => ({
    candidates: new Set(s.candidateOracleIds),
    needed: s.requiredDistinctCards,
  }));

  let successes = 0;
  const indices = Array.from({ length: n }, (_, i) => i);

  for (let t = 0; t < trials; t += 1) {
    // Partial Fisher-Yates for exact without-replacement draw of `effectiveDraws` distinct physical cards
    for (let i = 0; i < effectiveDraws; i += 1) {
      const j = i + Math.floor(rng() * (n - i));
      const tmp = indices[i];
      indices[i] = indices[j];
      indices[j] = tmp;
    }

    const drawnPhysical = new Set<number>();
    const drawnOracles = new Map<string, number[]>();
    for (let i = 0; i < effectiveDraws; i += 1) {
      const physIdx = indices[i];
      const oid = libraryCardIds[physIdx];
      const arr = drawnOracles.get(oid) ?? [];
      arr.push(physIdx);
      drawnOracles.set(oid, arr);
    }

    // Assign required singletons first, consuming exact physical copies
    let ok = true;
    for (const reqId of reqSet) {
      const avail = drawnOracles.get(reqId);
      const unused = avail?.find((p) => !drawnPhysical.has(p));
      if (unused === undefined) {
        ok = false;
        break;
      }
      drawnPhysical.add(unused);
    }

    // Assign interchangeable pool slots greedily without reusing any physical card
    if (ok) {
      for (const pool of poolSets) {
        let filled = 0;
        for (let i = 0; i < effectiveDraws && filled < pool.needed; i += 1) {
          const physIdx = indices[i];
          if (drawnPhysical.has(physIdx)) continue;
          if (pool.candidates.has(libraryCardIds[physIdx])) {
            drawnPhysical.add(physIdx);
            filled += 1;
          }
        }
        if (filled < pool.needed) {
          ok = false;
          break;
        }
      }
    }

    if (ok) successes += 1;
  }

  const p = successes / trials;
  // 95% normal-approx margin of error (1.96 * sqrt(p(1-p)/N))
  const margin = 1.96 * Math.sqrt(Math.max(1e-6, p * (1 - p)) / trials);
  return { probability: clamp01(round4(p)), samplingErrorMargin: clamp01(round4(margin)) };
}

/**
 * Evaluate all A-32 accepted discovered engines and apply accepted combo prerequisite corrections
 * strictly inside the current D-14@2.68.0 JointFeasibilityReport (never mutating historical Spellbook source).
 */
export function evaluateDiscoveredEnginesInD14(params: {
  basic: BasicAnalysisHandoffV7;
  ledger: FinalLedgerV2;
  baseFeasibility: JointFeasibilityReport;
}): JointFeasibilityReport {
  const { basic, ledger, baseFeasibility } = params;
  const acceptedEngines = ledger.acceptedDiscoveredEngines ?? [];
  const corrections = ledger.comboPrerequisiteCorrections ?? [];

  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const commanderOracles = new Set(basic.snapshot.commanders.map((c) => c.oracleId));

  // Build exact physical mainboard library card array
  const libraryCardIds: string[] = [];
  for (const card of basic.snapshot.mainboard) {
    for (let q = 0; q < card.quantity; q += 1) {
      libraryCardIds.push(card.oracleId);
    }
  }
  const deckSize = libraryCardIds.length;
  const drawRoleCount =
    basic.capabilityFeatures.roleTotals.find((r) => r.role === "draw-selection")?.entities ?? 0;
  const extraDrawsByTurn = {
    t5: Math.min(3, Math.floor(drawRoleCount / 6)),
    t7: Math.min(5, Math.floor(drawRoleCount / 4)),
    t10: Math.min(8, Math.floor(drawRoleCount / 3)),
  };

  const discoveredEngineFeasibilities: DiscoveredEngineFeasibility[] = [];

  for (const engine of acceptedEngines) {
    const inputHash = hash({
      snapshotHash: basic.snapshot.contentHash,
      engineId: engine.engineId,
      members: engine.memberOracleIds,
      ...(engine.slotGroups ? { slotGroups: engine.slotGroups } : {}),
      payments: engine.payments,
      zones: engine.resourcesAndZones.requiredZones,
      policy: DISCOVERED_ENGINE_FEASIBILITY_POLICY_V1.version,
    });

    const cmdMembers = engine.memberOracleIds.filter((id) => commanderOracles.has(id));
    const mainMembers = engine.memberOracleIds.filter((id) => !commanderOracles.has(id));
    const startupMana =
      parseManaCostNumber(engine.payments.startupManaText) ??
      mainMembers.reduce((s, id) => {
        const fact = factByOracle.get(id);
        return s + (fact ? getCurveDisplayCost(fact).manaValue : 3);
      }, 0);
    const perCycleMana = parseManaCostNumber(engine.payments.perCycleManaText);

    const unsupportedMechanics: string[] = [];
    const modelSimplificationCaveats: string[] = [
      "Assumes uncontested setup window without opponent interaction distribution.",
      "Does not model stack priority battles or mulligan decisions specific to this engine.",
    ];

    // Check for mechanics that cannot enter a numerical draw/mana model honestly
    const requiresOpponentState = engine.startupConditions.some(
      (c) => /\bopponent(?:'s)?\b/i.test(c) && /\bcreature|permanent|graveyard|spell\b/i.test(c),
    );
    const hasUnmodeledDungeonOrReplacementChain =
      engine.ruleReferences.some((r) => r.crNumber.startsWith("309")) &&
      engine.sustainedConditions.length >= 2 &&
      engine.perTurnLimit.kind === "once-per-turn";

    if (requiresOpponentState) {
      unsupportedMechanics.push(
        "Requires specific opponent board/target state whose frequency is unknown.",
      );
    }
    if (hasUnmodeledDungeonOrReplacementChain) {
      unsupportedMechanics.push(
        "Multi-turn dungeon completion and once-per-turn trigger pacing depend on unmodeled board/discard cadence.",
      );
    }
    if (engine.payments.nonManaPayments.length >= 2) {
      modelSimplificationCaveats.push(
        `Non-mana payments (${engine.payments.nonManaPayments.join("; ")}) are treated as conditional prerequisites rather than simulated board states.`,
      );
    }

    const hasExplicitSlotGroups = Boolean(engine.slotGroups && engine.slotGroups.length > 0);
    const explicitRequiredMainIds: string[] = [];
    const interchangeableSlotPools: DiscoveredEngineFeasibility["interchangeableSlotPools"] = [];

    if (hasExplicitSlotGroups) {
      const seenReq = new Set<string>();
      for (const group of engine.slotGroups!) {
        if (group.mode === "all") {
          for (const oid of group.oracleIds) {
            if (!commanderOracles.has(oid) && !seenReq.has(oid)) {
              seenReq.add(oid);
              explicitRequiredMainIds.push(oid);
            }
          }
        } else {
          // mode === "any-one": command-zone members automatically satisfy 1 slot if present
          const cmdInPool = group.oracleIds.filter((oid) => commanderOracles.has(oid)).length;
          const remainingNeeded = Math.max(0, group.requiredDistinctCards - cmdInPool);
          const libraryCandidates = group.oracleIds.filter((oid) => !commanderOracles.has(oid));
          if (remainingNeeded > 0 && libraryCandidates.length > 0) {
            interchangeableSlotPools.push({
              slotLabel: group.slotLabel,
              candidateOracleIds: libraryCandidates,
              requiredDistinctCards: Math.min(remainingNeeded, libraryCandidates.length),
            });
          }
        }
      }
    }

    if (
      engine.prerequisiteCorrection &&
      engine.prerequisiteCorrection.missingSlotOracleIds.length > 0
    ) {
      interchangeableSlotPools.push({
        slotLabel: `corrected-enabler:${engine.prerequisiteCorrection.missingRequirementKind}`,
        candidateOracleIds: engine.prerequisiteCorrection.missingSlotOracleIds,
        requiredDistinctCards: 1,
      });
    }

    const effectiveRequiredMainIds = hasExplicitSlotGroups ? explicitRequiredMainIds : mainMembers;
    const totalRequiredSlotsForReport =
      effectiveRequiredMainIds.length +
      interchangeableSlotPools.reduce((s, p) => s + p.requiredDistinctCards, 0);

    // Shared physical card constraints: every required/pool slot consumes a distinct physical library copy
    const sharedPhysicalCardConstraints = hasExplicitSlotGroups
      ? [
          `Evaluated from declared AND/OR slotGroups: ${effectiveRequiredMainIds.length} mandatory mainboard card(s) plus ${interchangeableSlotPools.length} interchangeable pool(s) (each filled by a distinct physical library copy).`,
        ]
      : [
          `Each of the ${mainMembers.length} required mainboard member(s) occupies a distinct physical card copy (no single card fills two slots).`,
        ];

    // Decide evaluation method deterministically
    let evaluationMethod: DiscoveredEngineFeasibility["evaluationMethod"];
    let reproducibleSeed: string | null = null;
    let t5: number | null = null;
    let t7: number | null = null;
    let t10: number | null = null;
    let samplingErrorMargin: number | null = null;

    if (
      engine.engineKind === "combo-prerequisite-correction" &&
      effectiveRequiredMainIds.length === 0 &&
      interchangeableSlotPools.length === 0
    ) {
      evaluationMethod = "qualitative-unmodeled";
      unsupportedMechanics.push(
        "Prerequisite correction modifies a linked S-23 combo route rather than forming an independent numerical route.",
      );
    } else if (
      !hasExplicitSlotGroups &&
      mainMembers.length >= 4 &&
      engine.engineKind !== "hidden-combo-line"
    ) {
      evaluationMethod = "qualitative-unmodeled";
      unsupportedMechanics.push(
        "Multi-card package lists 4+ example members without declared AND/OR slotGroups; numeric assembly probability omitted rather than assuming simultaneous draw of all listed cards.",
      );
    } else if (unsupportedMechanics.length > 0 && effectiveRequiredMainIds.length > 4) {
      evaluationMethod = "qualitative-unmodeled";
    } else if (
      effectiveRequiredMainIds.length <=
        DISCOVERED_ENGINE_FEASIBILITY_POLICY_V1.exactHypergeometricMaxRequiredSlots &&
      interchangeableSlotPools.length === 0
    ) {
      evaluationMethod = "analytical-hypergeometric";
      const d5 = DISCOVERED_ENGINE_FEASIBILITY_POLICY_V1.turnDraws.t5 + extraDrawsByTurn.t5;
      const d7 = DISCOVERED_ENGINE_FEASIBILITY_POLICY_V1.turnDraws.t7 + extraDrawsByTurn.t7;
      const d10 = DISCOVERED_ENGINE_FEASIBILITY_POLICY_V1.turnDraws.t10 + extraDrawsByTurn.t10;
      const manaCost = startupMana ?? 4;
      t5 = round4(
        probAllSingletons(deckSize, effectiveRequiredMainIds.length, d5) *
          estimateManaFactorAtTurn(basic, manaCost, 5),
      );
      t7 = round4(
        probAllSingletons(deckSize, effectiveRequiredMainIds.length, d7) *
          estimateManaFactorAtTurn(basic, manaCost, 7),
      );
      t10 = round4(
        probAllSingletons(deckSize, effectiveRequiredMainIds.length, d10) *
          estimateManaFactorAtTurn(basic, manaCost, 10),
      );
    } else if (
      effectiveRequiredMainIds.length === 0 &&
      interchangeableSlotPools.length === 1 &&
      interchangeableSlotPools[0].requiredDistinctCards === 1
    ) {
      evaluationMethod = "analytical-hypergeometric";
      const poolSize = interchangeableSlotPools[0].candidateOracleIds.length;
      const d5 = DISCOVERED_ENGINE_FEASIBILITY_POLICY_V1.turnDraws.t5 + extraDrawsByTurn.t5;
      const d7 = DISCOVERED_ENGINE_FEASIBILITY_POLICY_V1.turnDraws.t7 + extraDrawsByTurn.t7;
      const d10 = DISCOVERED_ENGINE_FEASIBILITY_POLICY_V1.turnDraws.t10 + extraDrawsByTurn.t10;
      const manaCost = startupMana ?? 4;
      t5 = round4(
        probAtLeastOne(deckSize, poolSize, d5) * estimateManaFactorAtTurn(basic, manaCost, 5),
      );
      t7 = round4(
        probAtLeastOne(deckSize, poolSize, d7) * estimateManaFactorAtTurn(basic, manaCost, 7),
      );
      t10 = round4(
        probAtLeastOne(deckSize, poolSize, d10) * estimateManaFactorAtTurn(basic, manaCost, 10),
      );
    } else {
      evaluationMethod = "bounded-monte-carlo";
      reproducibleSeed = hash({
        seedNamespace: "D14-DiscoveredEngine-MC@2",
        snapshotHash: basic.snapshot.contentHash,
        engineId: engine.engineId,
        ...(engine.slotGroups ? { slotGroups: engine.slotGroups } : {}),
      }).slice(0, 16);
      const d5 = DISCOVERED_ENGINE_FEASIBILITY_POLICY_V1.turnDraws.t5 + extraDrawsByTurn.t5;
      const d7 = DISCOVERED_ENGINE_FEASIBILITY_POLICY_V1.turnDraws.t7 + extraDrawsByTurn.t7;
      const d10 = DISCOVERED_ENGINE_FEASIBILITY_POLICY_V1.turnDraws.t10 + extraDrawsByTurn.t10;
      const manaCost = startupMana ?? 5;

      const sim5 = simulateDistinctSlotPools({
        libraryCardIds,
        requiredSingletonIds: effectiveRequiredMainIds,
        poolSlots: interchangeableSlotPools,
        draws: d5,
        trials: DISCOVERED_ENGINE_FEASIBILITY_POLICY_V1.monteCarloTrials,
        seedHex: hash(`${reproducibleSeed}:t5`),
      });
      const sim7 = simulateDistinctSlotPools({
        libraryCardIds,
        requiredSingletonIds: effectiveRequiredMainIds,
        poolSlots: interchangeableSlotPools,
        draws: d7,
        trials: DISCOVERED_ENGINE_FEASIBILITY_POLICY_V1.monteCarloTrials,
        seedHex: hash(`${reproducibleSeed}:t7`),
      });
      const sim10 = simulateDistinctSlotPools({
        libraryCardIds,
        requiredSingletonIds: effectiveRequiredMainIds,
        poolSlots: interchangeableSlotPools,
        draws: d10,
        trials: DISCOVERED_ENGINE_FEASIBILITY_POLICY_V1.monteCarloTrials,
        seedHex: hash(`${reproducibleSeed}:t10`),
      });

      t5 = round4(sim5.probability * estimateManaFactorAtTurn(basic, manaCost, 5));
      t7 = round4(sim7.probability * estimateManaFactorAtTurn(basic, manaCost, 7));
      t10 = round4(sim10.probability * estimateManaFactorAtTurn(basic, manaCost, 10));
      samplingErrorMargin = round4(
        Math.max(sim5.samplingErrorMargin, sim7.samplingErrorMargin, sim10.samplingErrorMargin),
      );
    }

    const qualitativeSummary =
      evaluationMethod === "qualitative-unmodeled"
        ? `Qualitative assessment only (${engine.outlet.kind}): ${engine.outlet.detail} Unmodeled constraints prevent reliable numeric probability.`
        : `Under declared setup conditions (${evaluationMethod}), conditional assembly+mana estimate is T5=${((t5 ?? 0) * 100).toFixed(1)}%, T7=${((t7 ?? 0) * 100).toFixed(1)}%, T10=${((t10 ?? 0) * 100).toFixed(1)}% (${engine.outlet.kind}).`;

    discoveredEngineFeasibilities.push(
      discoveredEngineFeasibilitySchema.parse({
        schemaVersion: "DiscoveredEngineFeasibility@1",
        engineId: engine.engineId,
        title: engine.title,
        engineKind: engine.engineKind,
        outletKind: engine.outlet.kind,
        requiresSeparateWinOutlet: engine.outlet.requiresSeparateWinOutlet,
        evaluationMethod,
        methodPolicyVersion: DISCOVERED_ENGINE_FEASIBILITY_POLICY_V1.version,
        reproducibleSeed,
        inputHash,
        requiredSlotCount: totalRequiredSlotsForReport,
        interchangeableSlotPools,
        sharedPhysicalCardConstraints,
        commandZoneSlots: cmdMembers.length,
        startupManaEstimate: startupMana,
        perCycleManaEstimate: perCycleMana,
        turn5ConditionalReachability: t5,
        turn7ConditionalReachability: t7,
        turn10ConditionalReachability: t10,
        samplingErrorMargin,
        modelSimplificationCaveats,
        unsupportedMechanics,
        qualitativeSummary,
        conditionalStatement:
          "Conditional model result under declared setup assumptions; not a real-game win rate, observed match frequency, or guaranteed outcome.",
      }),
    );
  }

  // Apply accepted combo prerequisite corrections strictly to THIS evaluation's comboFeasibilities
  const correctionByRoute = new Map(corrections.map((c) => [c.targetRouteId, c]));
  const appliedPrerequisiteCorrections: NonNullable<
    JointFeasibilityReport["appliedPrerequisiteCorrections"]
  > = [];

  const updatedComboFeasibilities = baseFeasibility.comboFeasibilities.map((route) => {
    const corr = correctionByRoute.get(route.targetId);
    if (!corr) return route;

    const addedSlotCount = corr.missingRequirementKind === "missing-enabler-slot" ? 1 : 0;
    const poolSize = corr.missingSlotOracleIds.length;
    const factorT3 =
      addedSlotCount > 0 ? (poolSize > 0 ? probAtLeastOne(deckSize, poolSize, 10) : 0.18) : 1;
    const factorT5 =
      addedSlotCount > 0
        ? poolSize > 0
          ? probAtLeastOne(deckSize, poolSize, DISCOVERED_ENGINE_FEASIBILITY_POLICY_V1.turnDraws.t5)
          : 0.25
        : 1;
    const factorT7 =
      addedSlotCount > 0
        ? poolSize > 0
          ? probAtLeastOne(deckSize, poolSize, DISCOVERED_ENGINE_FEASIBILITY_POLICY_V1.turnDraws.t7)
          : 0.35
        : 1;
    const factorT10 =
      addedSlotCount > 0
        ? poolSize > 0
          ? probAtLeastOne(
              deckSize,
              poolSize,
              DISCOVERED_ENGINE_FEASIBILITY_POLICY_V1.turnDraws.t10,
            )
          : 0.45
        : 1;

    const correctedOutletCategory = mapOutletToComboCategory(corr.correctedOutletKind);
    appliedPrerequisiteCorrections.push({
      engineId: corr.engineId,
      targetRouteId: corr.targetRouteId,
      addedSlotCount,
      ...(route.outletCategory ? { previousOutletCategory: route.outletCategory } : {}),
      correctedOutletCategory,
      note: `Bound to current evaluation (${basic.snapshot.contentHash.slice(0, 12)}): ${corr.correctionRationale}`,
    });

    const newT5 = round4(route.turn5JointProbability * factorT5);
    const newT7 = round4(route.turn7JointProbability * factorT7);
    const newT10 = round4(route.turn10JointProbability * factorT10);

    const updatedRouteTimeline = route.timeline.map((pt) => {
      const f =
        pt.turn <= 3 ? factorT3 : pt.turn <= 5 ? factorT5 : pt.turn <= 7 ? factorT7 : factorT10;
      return {
        ...pt,
        acquisitionProbability: round4(pt.acquisitionProbability * f),
        jointProbability: round4(pt.jointProbability * f),
      };
    });

    const turnSamples: Array<[number, number]> =
      updatedRouteTimeline.length > 0
        ? updatedRouteTimeline.map((pt) => [pt.turn, pt.jointProbability] as [number, number])
        : [
            [5, newT5],
            [7, newT7],
            [10, newT10],
          ];
    const recomputedEarliest = turnSamples.find(([, p]) => p >= 0.25)?.[0] ?? null;
    const recomputedTypical = turnSamples.find(([, p]) => p >= 0.5)?.[0] ?? null;
    const recomputedStatus: typeof route.status =
      route.status === "inactive"
        ? "inactive"
        : newT7 >= 0.5 || newT10 >= 0.65
          ? "feasible"
          : newT10 >= 0.2
            ? "conditional-feasible"
            : "infeasible";

    return {
      ...route,
      slotCount: route.slotCount + addedSlotCount,
      outletCategory: correctedOutletCategory,
      status: recomputedStatus,
      turn5JointProbability: newT5,
      turn7JointProbability: newT7,
      turn10JointProbability: newT10,
      timeline: updatedRouteTimeline,
      earliestViableTurn: recomputedEarliest,
      typicalViableTurn: recomputedTypical,
      blockingFactors: [
        ...route.blockingFactors,
        `Prerequisite correction (${corr.missingRequirementKind}): ${corr.correctionRationale}`,
      ],
      resolutionNote: `${route.resolutionNote ? `${route.resolutionNote} ` : ""}[Evaluated with prerequisite correction: ${corr.missingRequirementKind}, outlet=${corr.correctedOutletKind}]`,
    };
  });

  // Synchronize deckWinLineReachability whenever prerequisite corrections changed combo route odds or outlets
  let synchronizedReachability = baseFeasibility.deckWinLineReachability;
  if (appliedPrerequisiteCorrections.length > 0 && synchronizedReachability) {
    const updatedComboById = new Map(updatedComboFeasibilities.map((c) => [c.targetId, c]));
    const probAtTurn = (r: (typeof updatedComboFeasibilities)[number], turn: number): number => {
      const fromTl = r.timeline.find((pt) => pt.turn === turn)?.jointProbability;
      if (fromTl !== undefined) return fromTl;
      if (turn <= 5) return r.turn5JointProbability;
      if (turn <= 7) return r.turn7JointProbability;
      return r.turn10JointProbability;
    };
    const unionProb = (vals: number[]): number =>
      clamp01(round4(1 - vals.reduce((acc, p) => acc * (1 - clamp01(p)), 1)));

    const isWinConvertedRoute = (r: (typeof updatedComboFeasibilities)[number]): boolean => {
      const corr = correctionByRoute.get(r.targetId);
      if (corr) return corr.correctedOutletKind === "game-end";
      return r.outletCategory === "direct-win" || r.outletCategory === "sustained-lock";
    };

    const updatedFamilies = synchronizedReachability.families.map((fam) => {
      const hasCorrected = fam.routeIds.some((rid) => correctionByRoute.has(rid));
      if (!hasCorrected) return fam;

      const familyRoutes = fam.routeIds
        .map((rid) => updatedComboById.get(rid))
        .filter((r): r is NonNullable<typeof r> => Boolean(r));
      if (familyRoutes.length === 0) return fam;

      const engT5 = unionProb(familyRoutes.map((r) => r.turn5JointProbability));
      const engT7 = unionProb(familyRoutes.map((r) => r.turn7JointProbability));
      const engT10 = unionProb(familyRoutes.map((r) => r.turn10JointProbability));

      const winRoutes = familyRoutes.filter(isWinConvertedRoute);
      const winT5 = unionProb(winRoutes.map((r) => r.turn5JointProbability));
      const winT7 = unionProb(winRoutes.map((r) => r.turn7JointProbability));
      const winT10 = unionProb(winRoutes.map((r) => r.turn10JointProbability));

      const primaryCorr = fam.routeIds.map((rid) => correctionByRoute.get(rid)).find(Boolean);
      const updatedOutletCategory = primaryCorr
        ? mapOutletToComboCategory(primaryCorr.correctedOutletKind)
        : fam.outletCategory;

      return {
        ...fam,
        outletCategory: updatedOutletCategory,
        requiresSeparateOutlet: winRoutes.length === 0 ? true : fam.requiresSeparateOutlet,
        turn5EngineProbability: engT5,
        turn7EngineProbability: engT7,
        turn10EngineProbability: engT10,
        turn5WinConvertedProbability: winT5,
        turn7WinConvertedProbability: winT7,
        turn10WinConvertedProbability: winT10,
      };
    });

    const combineAtTurn = (vals: number[]): { lower: number; est: number; upper: number } => {
      if (vals.length === 0) return { lower: 0, est: 0, upper: 0 };
      const maxVal = clamp01(round4(Math.max(...vals)));
      const indep = clamp01(round4(1 - vals.reduce((acc, p) => acc * (1 - clamp01(p)), 1)));
      const sumCap = clamp01(
        round4(
          Math.min(
            1,
            vals.reduce((acc, p) => acc + clamp01(p), 0),
          ),
        ),
      );
      return { lower: maxVal, est: indep, upper: sumCap };
    };

    const updatedTimeline = synchronizedReachability.timeline.map((pt) => {
      const engVals = updatedFamilies.map((f) => {
        if (pt.turn === 5) return f.turn5EngineProbability;
        if (pt.turn === 7) return f.turn7EngineProbability;
        if (pt.turn === 10) return f.turn10EngineProbability;
        const familyRoutes = f.routeIds
          .map((rid) => updatedComboById.get(rid))
          .filter((r): r is NonNullable<typeof r> => Boolean(r));
        return unionProb(familyRoutes.map((r) => probAtTurn(r, pt.turn)));
      });
      const winVals = updatedFamilies.map((f) => {
        if (pt.turn === 5) return f.turn5WinConvertedProbability;
        if (pt.turn === 7) return f.turn7WinConvertedProbability;
        if (pt.turn === 10) return f.turn10WinConvertedProbability;
        const familyRoutes = f.routeIds
          .map((rid) => updatedComboById.get(rid))
          .filter((r): r is NonNullable<typeof r> => Boolean(r))
          .filter(isWinConvertedRoute);
        return unionProb(familyRoutes.map((r) => probAtTurn(r, pt.turn)));
      });
      const eng = combineAtTurn(engVals);
      const win = combineAtTurn(winVals);
      return {
        ...pt,
        engineLowerBound: eng.lower,
        engineEstimate: eng.est,
        engineUpperBound: eng.upper,
        winConvertedLowerBound: win.lower,
        winConvertedEstimate: win.est,
        winConvertedUpperBound: win.upper,
      };
    });

    const firstTurnAt = (
      getter: (pt: (typeof updatedTimeline)[number]) => number,
      threshold: number,
    ): number | null => {
      const found = updatedTimeline.find((pt) => getter(pt) >= threshold);
      return found ? found.turn : null;
    };

    synchronizedReachability = {
      ...synchronizedReachability,
      families: updatedFamilies,
      timeline: updatedTimeline,
      earliestAnyEngineTurn: firstTurnAt((pt) => pt.engineEstimate, 0.25),
      typicalAnyEngineTurn: firstTurnAt((pt) => pt.engineEstimate, 0.5),
      earliestAnyWinLineTurn: firstTurnAt((pt) => pt.winConvertedEstimate, 0.25),
      typicalAnyWinLineTurn: firstTurnAt((pt) => pt.winConvertedEstimate, 0.5),
    };
  }

  // Synchronize projected S-25 discovered-engine plan-paths in `pathFeasibilities` with their exact
  // `discoveredEngineFeasibilities` timelines so Section 5 and `## Core Discovered Engines` never disagree.
  const engineFeasByClaimId = new Map(
    discoveredEngineFeasibilities.map((ef) => [`s25-plan:${ef.engineId}`, ef]),
  );
  const syncedPathFeasibilities = baseFeasibility.pathFeasibilities.map((pf) => {
    const ef = engineFeasByClaimId.get(pf.targetId);
    if (
      !ef ||
      ef.turn5ConditionalReachability === null ||
      ef.turn7ConditionalReachability === null ||
      ef.turn10ConditionalReachability === null
    ) {
      return pf;
    }
    const t5 = ef.turn5ConditionalReachability;
    const t7 = ef.turn7ConditionalReachability;
    const t10 = ef.turn10ConditionalReachability;
    const updatedTimeline = pf.timeline.map((pt) => {
      const targetProb =
        pt.turn <= 5
          ? round4(t5 * (pt.turn / 5))
          : pt.turn <= 7
            ? round4(t5 + ((t7 - t5) * (pt.turn - 5)) / 2)
            : round4(t7 + ((t10 - t7) * Math.min(3, pt.turn - 7)) / 3);
      return {
        ...pt,
        jointProbability: round4(clamp01(targetProb)),
      };
    });
    const exactT5 = round4(t5);
    const exactT7 = round4(t7);
    const exactT10 = round4(t10);
    for (const pt of updatedTimeline) {
      if (pt.turn === 5) pt.jointProbability = exactT5;
      if (pt.turn === 7) pt.jointProbability = exactT7;
      if (pt.turn === 10) pt.jointProbability = exactT10;
    }
    const earliest = updatedTimeline.find((pt) => pt.jointProbability >= 0.25)?.turn ?? null;
    const typical = updatedTimeline.find((pt) => pt.jointProbability >= 0.5)?.turn ?? null;
    const status: typeof pf.status =
      pf.status === "inactive"
        ? "inactive"
        : typical !== null
          ? "feasible"
          : earliest !== null || exactT10 >= 0.18
            ? "conditional-feasible"
            : "infeasible";
    return {
      ...pf,
      status,
      earliestViableTurn: earliest,
      typicalViableTurn: typical,
      turn5JointProbability: exactT5,
      turn7JointProbability: exactT7,
      turn10JointProbability: exactT10,
      timeline: updatedTimeline,
    };
  });

  return {
    ...baseFeasibility,
    nodeVersion: D14_DISCOVERED_ENGINE_VERSION,
    pathFeasibilities: syncedPathFeasibilities,
    comboFeasibilities: updatedComboFeasibilities,
    discoveredEngineFeasibilities,
    appliedPrerequisiteCorrections,
    ...(synchronizedReachability ? { deckWinLineReachability: synchronizedReachability } : {}),
  };
}

/**
 * R-40@2.44.0 deduplicated, policy-capped discovered-engine contribution attribution.
 * Member overlap is used ONLY to find candidate S-21/S-23 mechanisms for comparison —
 * actual overlap is evaluated by ability/event/condition/resource/outlet novelty, and
 * shared physical cards across discovered engines are deducted to prevent double-counting.
 */
export function applyDiscoveredEngineAttributionInR40(params: {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffV6;
  ledger: FinalLedgerV2;
  feasibility: JointFeasibilityReport;
  baseFeatureVector: DeckFeatureVectorV2;
}): DeckFeatureVectorV2 {
  const { basic, advanced, ledger, feasibility, baseFeatureVector } = params;
  const acceptedEngines = ledger.acceptedDiscoveredEngines ?? [];
  const feasByEngineId = new Map(
    (feasibility.discoveredEngineFeasibilities ?? []).map((f) => [f.engineId, f]),
  );
  const commanderOracles = new Set(basic.snapshot.commanders.map((c) => c.oracleId));

  // Track physical non-commander cards already credited by earlier accepted engines to prevent shared-card double-counting
  const creditedNonCommanderCards = new Set<string>();
  const entries: DiscoveredEngineAttribution["entries"] = [];
  let runningSynergyDelta = 0;
  let runningCommanderDelta = 0;

  const sortedAccepted = [...acceptedEngines].sort((a, b) => a.engineId.localeCompare(b.engineId));

  for (const engine of sortedAccepted) {
    const memberSet = new Set(engine.memberOracleIds);

    // 1. Find candidate S-21 relations sharing >= 2 members (used ONLY to select comparison targets)
    const candidateS21Rels = advanced.mechanisms.relations.filter(
      (r) =>
        r.polarity === "synergy" && memberSet.has(r.from.oracleId) && memberSet.has(r.to.oracleId),
    );
    const comparedS21Families = [
      ...new Set([
        ...candidateS21Rels.map((r) => r.family),
        ...engine.relationToS21.overlappingFamilies,
      ]),
    ].sort();

    // 2. Find candidate S-23 combo routes sharing >= 2 members or explicitly linked
    const candidateS23Routes = advanced.knownCombos.routeGroups.routes.filter(
      (r) =>
        engine.relationToS23.linkedComboRouteIds.includes(r.routeId) ||
        r.components.filter((cid) => memberSet.has(cid)).length >= 2,
    );
    const comparedS23RouteIds = [...new Set(candidateS23Routes.map((r) => r.routeId))].sort();

    if (engine.engineKind === "combo-prerequisite-correction") {
      entries.push({
        engineId: engine.engineId,
        title: engine.title,
        engineKind: engine.engineKind,
        comparisonStatus: "prerequisite-correction-only",
        comparedS21Families,
        comparedS23RouteIds,
        distinctMechanismEvidence: `Corrects prerequisite/outlet assumptions on S-23 route(s) [${comparedS23RouteIds.join(", ")}]; contributes zero positive synergy bonus.`,
        sharedResourceDeduction: 0,
        rawIncrementalCredit: 0,
        cappedSynergyCoreDelta: 0,
        cappedCommanderShareDelta: 0,
        uniqueOwnerKey: `discovered-engine:${engine.engineId}`,
      });
      continue;
    }

    // 3. Compare actual mechanism novelty (relationToS21 status + S-23 route overlap + causal chain beyond pairwise edges)
    let noveltyFactor = 1.0;
    let comparisonStatus: DiscoveredEngineAttribution["entries"][number]["comparisonStatus"] =
      "incremental-new";

    if (
      engine.relationToS23.status === "overlaps-s23-route" &&
      candidateS23Routes.length > 0 &&
      engine.outlet.kind === "game-end"
    ) {
      // Already represented as an active S-23 game-end combo route — zero duplicate combo credit
      noveltyFactor = 0.0;
      comparisonStatus = "fully-covered-no-increment";
    } else if (
      engine.relationToS21.status === "partially-covered" ||
      candidateS21Rels.length >= Math.max(2, engine.memberOracleIds.length)
    ) {
      // Partial overlap: only credit the unmapped multi-card/rule-chain increment
      noveltyFactor = 0.55;
      comparisonStatus = "partially-overlapping-s21-s23";
    } else if (engine.relationToS21.status === "extends-s21-hub") {
      noveltyFactor = 0.75;
      comparisonStatus = "partially-overlapping-s21-s23";
    }

    // 4. Shared physical card deduction across accepted engines (preventing double-counting shared pieces/resources)
    const nonCmdMembers = engine.memberOracleIds.filter((id) => !commanderOracles.has(id));
    const overlappingWithEarlier = nonCmdMembers.filter((id) => creditedNonCommanderCards.has(id));
    const sharedResourceDeduction = clamp01(
      round4(
        overlappingWithEarlier.length *
          DISCOVERED_ENGINE_CONTRIBUTION_POLICY_V1.sharedResourcePenaltyPerCard,
      ),
    );
    for (const id of nonCmdMembers) creditedNonCommanderCards.add(id);

    // 5. Reachability modulation from D-14 (if quantified; qualitative-unmodeled uses conservative 0.50 factor)
    const feas = feasByEngineId.get(engine.engineId);
    const reachFactor =
      feas?.turn7ConditionalReachability !== null &&
      feas?.turn7ConditionalReachability !== undefined
        ? clamp01(0.45 + 0.55 * feas.turn7ConditionalReachability)
        : 0.5;

    const baseWeight =
      DISCOVERED_ENGINE_CONTRIBUTION_POLICY_V1.engineKindBaseWeights[engine.engineKind];
    const outletMult =
      DISCOVERED_ENGINE_CONTRIBUTION_POLICY_V1.outletMultipliers[engine.outlet.kind];
    const rawIncrementalCredit = round4(
      clamp01(
        baseWeight * outletMult * noveltyFactor * (1 - sharedResourceDeduction) * reachFactor,
      ),
    );

    const remainingDeckCap = Math.max(
      0,
      DISCOVERED_ENGINE_CONTRIBUTION_POLICY_V1.deckTotalCap - runningSynergyDelta,
    );
    const cappedSynergyCoreDelta = round4(
      Math.min(
        rawIncrementalCredit,
        DISCOVERED_ENGINE_CONTRIBUTION_POLICY_V1.perEngineCap,
        remainingDeckCap,
      ),
    );
    runningSynergyDelta = round4(runningSynergyDelta + cappedSynergyCoreDelta);

    const touchesCommander =
      engine.memberOracleIds.some((id) => commanderOracles.has(id)) ||
      engine.commanderDependence === "required";
    const remainingCmdCap = Math.max(
      0,
      DISCOVERED_ENGINE_CONTRIBUTION_POLICY_V1.commanderShareCap - runningCommanderDelta,
    );
    const rawCmdDelta = touchesCommander ? round4(cappedSynergyCoreDelta * 1.15) : 0;
    const cappedCommanderShareDelta = round4(Math.min(rawCmdDelta, remainingCmdCap));
    runningCommanderDelta = round4(runningCommanderDelta + cappedCommanderShareDelta);

    entries.push({
      engineId: engine.engineId,
      title: engine.title,
      engineKind: engine.engineKind,
      comparisonStatus,
      comparedS21Families,
      comparedS23RouteIds,
      distinctMechanismEvidence: `${engine.relationToS21.noveltyClaim} [outlet=${engine.outlet.kind}, cap=${engine.perTurnLimit.kind}, sharedCardOverlap=${overlappingWithEarlier.length}]`,
      sharedResourceDeduction,
      rawIncrementalCredit,
      cappedSynergyCoreDelta,
      cappedCommanderShareDelta,
      uniqueOwnerKey: `discovered-engine:${engine.engineId}`,
    });
  }

  const attribution = discoveredEngineAttributionSchema.parse({
    schemaVersion: "DiscoveredEngineAttribution@1",
    policyVersion: DISCOVERED_ENGINE_CONTRIBUTION_POLICY_V1.version,
    perEngineCap: DISCOVERED_ENGINE_CONTRIBUTION_POLICY_V1.perEngineCap,
    deckTotalCap: DISCOVERED_ENGINE_CONTRIBUTION_POLICY_V1.deckTotalCap,
    commanderShareCap: DISCOVERED_ENGINE_CONTRIBUTION_POLICY_V1.commanderShareCap,
    entries,
    totalSynergyCoreDelta: runningSynergyDelta,
    totalCommanderShareDelta: runningCommanderDelta,
  });

  return {
    ...baseFeatureVector,
    nodeVersion: R40_DISCOVERED_ENGINE_VERSION,
    discoveredEngineAttribution: attribution,
    features: {
      ...baseFeatureVector.features,
      synergyCoreStrength: round4(
        clamp01(baseFeatureVector.features.synergyCoreStrength + runningSynergyDelta),
      ),
      commanderSynergyShare: round4(
        clamp01(baseFeatureVector.features.commanderSynergyShare + runningCommanderDelta),
      ),
    },
  };
}

/**
 * R-42@2.5.0 prerequisite-correction adjustment:
 * If an accepted `combo-prerequisite-correction` adds a required 3rd enabler slot OR demotes the outlet
 * from `game-end` to `board-control` / `sustained-restriction`, ensure that 2-card Spellbook route
 * does not falsely keep `two-card-combo-early` / `two-card-combo-late` floor hits active.
 */
export function applyPrerequisiteCorrectionsInR42(params: {
  ledger: FinalLedgerV2;
  feasibility: JointFeasibilityReport;
  baseBracket: BracketAssessmentV2;
}): BracketAssessmentV2 {
  const { ledger, feasibility, baseBracket } = params;
  const corrections = ledger.comboPrerequisiteCorrections ?? [];
  if (corrections.length === 0) {
    return { ...baseBracket, nodeVersion: R42_DISCOVERED_ENGINE_VERSION };
  }

  const demotedRouteIds = new Set(
    corrections
      .filter(
        (c) =>
          c.missingRequirementKind === "missing-enabler-slot" ||
          c.correctedOutletKind !== "game-end",
      )
      .map((c) => c.targetRouteId),
  );
  const nonWinningMultiCardRouteIds = new Set(
    corrections
      .filter(
        (c) =>
          c.missingRequirementKind === "missing-enabler-slot" &&
          (c.correctedOutletKind === "board-control" || c.correctedOutletKind === "finite-benefit"),
      )
      .map((c) => c.targetRouteId),
  );
  if (demotedRouteIds.size === 0) {
    return { ...baseBracket, nodeVersion: R42_DISCOVERED_ENGINE_VERSION };
  }

  const demotedComboOracles = new Set<string>();
  const nonWinningMultiCardOracles = new Set<string>();
  for (const status of ledger.comboStatuses) {
    if (status.routeId && demotedRouteIds.has(status.routeId)) {
      for (const oid of status.components) demotedComboOracles.add(oid);
    }
    if (status.routeId && nonWinningMultiCardRouteIds.has(status.routeId)) {
      for (const oid of status.components) nonWinningMultiCardOracles.add(oid);
    }
  }

  // Filter out 2-card combo hits whose affected cards are wholly explained by a demoted route,
  // and drop Bracket 3 multi-card Spellbook floor hits when a corrected route is proven to be a 3+ card board-control/finite engine rather than a winning combo.
  const remainingHits = baseBracket.hits.filter((hit) => {
    if (
      hit.rule === "two-card-combo" ||
      hit.rule === "two-card-combo-early" ||
      hit.rule === "two-card-combo-late" ||
      hit.rule === "two-card-combo-setup-early" ||
      hit.rule === "two-card-combo-window-unquantified"
    ) {
      const allDemoted =
        hit.oracleIds.length > 0 && hit.oracleIds.every((oid) => demotedComboOracles.has(oid));
      return !allDemoted;
    }
    if (hit.rule === "spellbook-combo-bracket-3" && nonWinningMultiCardOracles.size > 0) {
      const allNonWinning =
        hit.oracleIds.length > 0 &&
        hit.oracleIds.every((oid) => nonWinningMultiCardOracles.has(oid));
      return !allNonWinning;
    }
    return true;
  });

  const activeTwoCardAfter = feasibility.comboFeasibilities.filter((c) => {
    if (demotedRouteIds.has(c.targetId)) return false;
    return c.slotCount <= 2 && c.status !== "inactive" && c.comboDisposition === "confirmed-active";
  }).length;

  const newFloorBracket = Math.max(1, ...remainingHits.map((h) => h.minimumBracket));
  const gameplayBracket = baseBracket.gameplayBracket ?? baseBracket.recommendedBracket;
  const recommendedBracket = Math.max(1, Math.min(5, gameplayBracket));
  const ruleFloorMismatchNote =
    recommendedBracket < newFloorBracket ? baseBracket.ruleFloorMismatchNote : null;

  return {
    ...baseBracket,
    nodeVersion: R42_DISCOVERED_ENGINE_VERSION,
    floorBracket: newFloorBracket,
    recommendedBracket,
    ruleFloorMismatchNote,
    activeTwoCardComboCount: Math.min(baseBracket.activeTwoCardComboCount, activeTwoCardAfter),
    hits: remainingHits,
  };
}

/**
 * R-43@2.42.0 per-item delta explanation for accepted discovered engines, conditional reachability,
 * deduplication, policy caps, and prerequisite corrections.
 */
export function attachDiscoveredEngineDeltaNotesInR43(params: {
  snapshotHash: string;
  ledger: FinalLedgerV2;
  feasibility: JointFeasibilityReport;
  featureVector: DeckFeatureVectorV2;
  baseConfidence: EvidenceConfidenceAssessmentV2;
}): EvidenceConfidenceAssessmentV2 {
  const { snapshotHash, ledger, feasibility, featureVector, baseConfidence } = params;
  const notes: NonNullable<EvidenceConfidenceAssessmentV2["discoveredEngineDeltaNotes"]> = [];
  const feasByEngine = new Map(
    (feasibility.discoveredEngineFeasibilities ?? []).map((f) => [f.engineId, f]),
  );

  for (const entry of featureVector.discoveredEngineAttribution?.entries ?? []) {
    const feas = feasByEngine.get(entry.engineId);
    if (entry.comparisonStatus === "prerequisite-correction-only") {
      notes.push({
        engineId: entry.engineId,
        sourceKind: "prerequisite-correction",
        explanation: `${entry.title}: applied accepted prerequisite correction to current evaluation (${entry.distinctMechanismEvidence}). Historical Spellbook records remain unchanged.`,
        evaluationSnapshotHash: snapshotHash,
      });
      continue;
    }

    notes.push({
      engineId: entry.engineId,
      sourceKind: "accepted-engine",
      explanation: `${entry.title} (${entry.engineKind}) admitted via A-31/A-32 closure; ${entry.comparisonStatus} vs S-21/S-23.`,
      evaluationSnapshotHash: snapshotHash,
    });

    if (feas) {
      notes.push({
        engineId: entry.engineId,
        sourceKind: "conditional-reachability",
        explanation: `${entry.title}: D-14 evaluated via ${feas.evaluationMethod}${feas.reproducibleSeed ? ` (seed=${feas.reproducibleSeed})` : ""}; ${feas.qualitativeSummary}`,
        evaluationSnapshotHash: snapshotHash,
      });
    }

    if (entry.sharedResourceDeduction > 0 || entry.comparisonStatus !== "incremental-new") {
      notes.push({
        engineId: entry.engineId,
        sourceKind: "deduplication",
        explanation: `${entry.title}: deduplicated against S-21/S-23 (${entry.comparedS21Families.length} S-21 families, ${entry.comparedS23RouteIds.length} S-23 routes) and shared-card overlap (${(entry.sharedResourceDeduction * 100).toFixed(0)}% deduction).`,
        evaluationSnapshotHash: snapshotHash,
      });
    }

    if (
      entry.cappedSynergyCoreDelta < entry.rawIncrementalCredit ||
      entry.cappedSynergyCoreDelta > 0
    ) {
      notes.push({
        engineId: entry.engineId,
        sourceKind: "policy-cap",
        explanation: `${entry.title}: bounded under ${DISCOVERED_ENGINE_CONTRIBUTION_POLICY_V1.version} (per-engine cap ${DISCOVERED_ENGINE_CONTRIBUTION_POLICY_V1.perEngineCap}, deck cap ${DISCOVERED_ENGINE_CONTRIBUTION_POLICY_V1.deckTotalCap}).`,
        evaluationSnapshotHash: snapshotHash,
      });
    }
  }

  const rejectedOrUnresolved = (ledger.discoveredEngineAuditTrail ?? []).filter(
    (t) => t.finalVerdict !== "accepted",
  );
  const extraLimitations = [...baseConfidence.limitations];
  if (rejectedOrUnresolved.length > 0) {
    extraLimitations.push(
      `${rejectedOrUnresolved.length} candidate discovered engine(s) did not pass independent rules audit closure and were excluded from positive evaluation.`,
    );
  }
  if (
    (feasibility.discoveredEngineFeasibilities ?? []).some(
      (f) => f.evaluationMethod === "qualitative-unmodeled",
    )
  ) {
    extraLimitations.push(
      "One or more accepted discovered engines involve unmodeled rules interactions and carry qualitative notes rather than numeric probabilities.",
    );
  }

  return {
    ...baseConfidence,
    nodeVersion: R43_DISCOVERED_ENGINE_VERSION,
    discoveredEngineDeltaNotes: notes,
    limitations: extraLimitations,
  };
}

/**
 * Project strictly player-safe summary of accepted discovered engines for ReviewEvaluationPublicSummary@1.
 * Strips all internal scores, weights, caps, raw DTOs, raw model outputs, and audit hashes.
 */
export function projectPlayerSafeDiscoveredEngines(
  ledger: FinalLedgerV2,
  feasibility: JointFeasibilityReport,
): PlayerSafeDiscoveredEngineSummary[] {
  const accepted = ledger.acceptedDiscoveredEngines ?? [];
  const feasByEngine = new Map(
    (feasibility.discoveredEngineFeasibilities ?? []).map((f) => [f.engineId, f]),
  );

  return accepted.map((engine) => {
    const feas = feasByEngine.get(engine.engineId);
    const reachabilitySummary = feas
      ? feas.qualitativeSummary
      : "Conditional setup model not quantified; evaluate setup conditions directly.";
    const conditionalCaveat =
      feas?.conditionalStatement ??
      "Conditional model result under declared setup assumptions; not a real-game win rate or guaranteed outcome.";

    return {
      engineId: engine.engineId,
      title: engine.title,
      engineKind: engine.engineKind,
      memberOracleIds: [...engine.memberOracleIds],
      enablingConditions: [...engine.startupConditions],
      payoffSummary: engine.outlet.detail,
      outletKind: engine.outlet.kind,
      requiresSeparateWinOutlet: engine.outlet.requiresSeparateWinOutlet,
      interruptionPoints: [...engine.interruptionPoints],
      reachabilitySummary,
      conditionalCaveat,
    };
  });
}
