/**
 * Native Wave 2 `S-21` deterministic synergy & anti-synergy engine consuming `ForgeCardIR@1`.
 *
 * Orchestrates:
 * 1. Single-pass `ForgeCardIR@1` signal indexing (`buildForgeSignalIndex`)
 * 2. Modular deterministic matchers (`matchers/*`)
 * 3. Chain, candidate-loop, anchor, and internal scoring synthesis (`synthesizeChainsAndAnchors`)
 */
import type { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type { CardFactProfile } from "@/lib/workflow/contracts";
import type { ForgeCardIR } from "@/modules/data-foundation/forge-compiler/contracts";
import type { RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../../01-basic-analysis/basic-v2";
import {
  MECHANISM_POLICY_V2,
  endpointSchema,
  mechanismRelationV2Schema,
  type AddRelationParams,
  type MechanismEngineContext,
  type MechanismsV2,
} from "./mechanism-contracts";
import { synthesizeChainsAndAnchors } from "./chain-and-anchor-synthesis";
import {
  buildForgeSignalIndex,
  type ForgeAbilityRecord,
  type ForgeMatcherContext,
} from "./forge-signal-index";
import { runEventBusMatcher } from "./matchers/event-bus-matcher";
import { runZoneAndTopdeckMatcher } from "./matchers/zone-and-topdeck-matcher";
import { runResourceAndScalingMatcher } from "./matchers/resource-and-scaling-matcher";
import { runMultiplierMatcher } from "./matchers/multiplier-matcher";
import { runTopdeckAndOpponentMatcher } from "./matchers/topdeck-and-opponent-matcher";
import { runAntiSynergyMatcher } from "./matchers/anti-synergy-matcher";

/**
 * Build `MechanismsV2@1` natively from `ForgeCardIR@1` + `BasicAnalysisHandoff@9`.
 */
export function buildMechanismsFromForgeIR(
  basic: BasicAnalysisHandoffV7,
  forgeCardsByOracle: ReadonlyMap<string, ForgeCardIR>,
): MechanismsV2 {
  const index = buildForgeSignalIndex(basic, forgeCardsByOracle);

  // Comparison & relation budgets + deduplication (identical contract to legacy engine)
  let comparisons = 0;
  const spend = () => {
    if (++comparisons > MECHANISM_POLICY_V2.comparisons) {
      throw new Error("Mechanism v2 comparison budget exceeded.");
    }
  };

  const TIER_RANK: Record<"unconditional" | "conditional" | "contested", number> = {
    unconditional: 3,
    conditional: 2,
    contested: 1,
  };
  const endpointRichness = (
    from: z.infer<typeof endpointSchema>,
    to: z.infer<typeof endpointSchema>,
  ): number => (from.definitionId !== null ? 2 : 0) + (to.definitionId !== null ? 2 : 0);

  const relationsByPair = new Map<string, z.infer<typeof mechanismRelationV2Schema>>();
  const addRelation = (params: AddRelationParams) => {
    spend();
    if (params.from.oracleId === params.to.oracleId) return;
    if (relationsByPair.size >= MECHANISM_POLICY_V2.relations) return;
    const pairKey = `${params.family}|${params.polarity}|${params.from.oracleId}|${params.to.oracleId}`;
    const existing = relationsByPair.get(pairKey);

    let chosenTier = params.reliabilityTier;
    let chosenFrom = params.from;
    let chosenTo = params.to;
    let chosenEvent = params.event;
    let mergedObjects = params.objectOracleIds;
    let mergedConditions = params.conditions;

    if (existing) {
      mergedObjects = [...existing.objectOracleIds, ...params.objectOracleIds];
      mergedConditions = [...existing.conditions, ...params.conditions];
      const existingTierRank = TIER_RANK[existing.reliabilityTier];
      const incomingTierRank = TIER_RANK[params.reliabilityTier];
      const existingRich = endpointRichness(existing.from, existing.to);
      const incomingRich = endpointRichness(params.from, params.to);
      let keepExisting = true;
      if (incomingTierRank !== existingTierRank) {
        keepExisting = existingTierRank > incomingTierRank;
      } else if (incomingRich !== existingRich) {
        keepExisting = existingRich > incomingRich;
      } else {
        const existingTie = `${existing.event}|${existing.from.pointer}|${existing.to.pointer}`;
        const incomingTie = `${params.event}|${params.from.pointer}|${params.to.pointer}`;
        keepExisting = existingTie.localeCompare(incomingTie) <= 0;
      }
      if (keepExisting) {
        chosenTier = existing.reliabilityTier;
        chosenFrom = existing.from;
        chosenTo = existing.to;
        chosenEvent = existing.event;
      }
    }

    const objectOracleIds = [...new Set(mergedObjects)].sort();
    const conditions = [...new Set(mergedConditions)].sort();
    const equivalenceKey = hash({
      family: params.family,
      polarity: params.polarity,
      to: chosenTo,
      event: chosenEvent,
    });
    const relationId = `mechanism-edge-v2:${hash({
      family: params.family,
      polarity: params.polarity,
      from: chosenFrom,
      to: chosenTo,
      objectOracleIds,
      event: chosenEvent,
    })}`;
    relationsByPair.set(pairKey, {
      relationId,
      family: params.family,
      polarity: params.polarity,
      reliabilityTier: chosenTier,
      from: chosenFrom,
      to: chosenTo,
      objectOracleIds,
      conditions,
      event: chosenEvent,
      equivalenceKey,
    });
  };

  const cardEnd = (fact: CardFactProfile) => ({
    oracleId: fact.oracleId,
    definitionId: null,
    pointer: "/faces/0/typeLine",
  });
  const abEnd = (rec: ForgeAbilityRecord, suffix: string) => ({
    oracleId: rec.fact.oracleId,
    definitionId: rec.definitionId,
    pointer: `${rec.pointer}/${suffix}`,
  });

  const matcherCtx: ForgeMatcherContext = {
    basic,
    forgeCardsByOracle,
    index,
    addRelation,
    cardEnd,
    abEnd,
  };

  // Run matchers in deterministic canonical order
  runEventBusMatcher(matcherCtx);
  runZoneAndTopdeckMatcher(matcherCtx);
  runResourceAndScalingMatcher(matcherCtx);
  runMultiplierMatcher(matcherCtx);
  runTopdeckAndOpponentMatcher(matcherCtx);
  runAntiSynergyMatcher(matcherCtx);

  // Reuse existing deterministic Chain, Loop, Anchor & Scoring Synthesis
  const commanderFacts = index.effectiveFacts.filter((f) => f.zone === "command");
  const commanderMaxManaValue =
    commanderFacts.length > 0 ? Math.max(...commanderFacts.map((f) => f.manaValue)) : undefined;
  const synthCtx: MechanismEngineContext = {
    basic,
    effectiveFacts: index.effectiveFacts,
    factById: index.factById,
    commanderFacts,
    commanderMaxManaValue,
    cardsByType: new Map(),
    permanentCards: index.permanentCards,
    spellCards: index.spellCards,
    planeswalkerCards: index.planeswalkerCards,
    sagaCards: [],
    projections: [],
    entries: index.synthEntries,
    entriesByOracle: new Map(),
    byOp: new Map(),
    triggers: [],
    castHistoryGuardedDefs: new Set(),
    oneShotDefIds: index.oneShotDefIds,
    oncePerTurnDefIds: index.oncePerTurnDefIds,
    forgeCardsByOracle,
    tokenCreators: [],
    sacConsumers: [],
    destroyOps: [],
    copyPermanentOps: [],
    gyReturnOps: [],
    relationsByPair,
    spend,
    getComparisons: () => comparisons,
    addRelation,
    cardEnd,
    abEnd: (item, suffix) => ({
      oracleId: item.fact.oracleId,
      definitionId: item.definitionId,
      pointer: `${item.pointer}/${suffix}`,
    }),
    cardTextEnd: (fact, suffix) => ({
      oracleId: fact.oracleId,
      definitionId: null,
      pointer: `/faces/0/${suffix}`,
    }),
  };

  return synthesizeChainsAndAnchors(synthCtx);
}
