import type { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { collectIntrinsicFacts } from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import type { CardFactProfile } from "@/lib/workflow/contracts";
import type { ForgeCardIR } from "@/modules/data-foundation/forge-compiler/contracts";
import { projectCardCapabilitiesV2 } from "@/modules/data-foundation/semantics/capability-projection-v2";
import type { RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../01-basic-analysis/basic-v2";
import {
  MECHANISM_ENGINE_V2_VERSION,
  MECHANISM_POLICY_V2,
  candidateLoopSchema,
  endpointSchema,
  equivalenceGroupSchema,
  mechanismChainV2Schema,
  mechanismFamilyV2,
  mechanismRelationV2Schema,
  mechanismsV2Schema,
  synergyAnchorSchema,
  type AbilityDecl,
  type IndexedAbility,
  type MechanismEngineContext,
  type MechanismFamilyV2,
  type MechanismsV2,
  type SacConsumer,
  type SynergyAnchorV2,
} from "./engine/mechanism-contracts";
import {
  frontOracleText,
  hasFrontSubtype,
  hasFrontType,
  isOneShotAbility,
  isPermanentCard,
  isSelfOnlyQuery,
  isSelfOnlySacrificeAbility,
  isSelfSacrificeDownsideTrigger,
  queryZones,
  stripReminder,
} from "./engine/selector-predicates";
import { detectCoreSynergyFamilies } from "./engine/core-synergy-detectors";
import { detectExtendedSynergyFamilies } from "./engine/extended-synergy-detectors";
import { detectAntiSynergyFamilies } from "./engine/anti-synergy-detector";
import { synthesizeChainsAndAnchors } from "./engine/chain-and-anchor-synthesis";
import { buildMechanismsFromForgeIR } from "./engine/forge-synergy-engine";

export type BuildMechanismsOptions = {
  forgeCardsByOracle?: ReadonlyMap<string, ForgeCardIR>;
};

export {
  MECHANISM_ENGINE_V2_VERSION,
  MECHANISM_POLICY_V2,
  candidateLoopSchema,
  equivalenceGroupSchema,
  mechanismChainV2Schema,
  mechanismFamilyV2,
  mechanismRelationV2Schema,
  mechanismsV2Schema,
  synergyAnchorSchema,
  type MechanismFamilyV2,
  type MechanismsV2,
  type SynergyAnchorV2,
};

export function buildMechanismsV2(
  basic: BasicAnalysisHandoffV7,
  options?: BuildMechanismsOptions,
): MechanismsV2 {
  if (options?.forgeCardsByOracle && options.forgeCardsByOracle.size > 0) {
    return buildMechanismsFromForgeIR(basic, options.forgeCardsByOracle);
  }
  // Legacy path frozen (S-21@7.0.0 D1): retained exclusively for frozen legacy tests.
  // Production entrypoints (`workflow-v2`, `workbench-analysis-runner`) fail-fast when Forge data is missing.
  const effectiveFacts = basic.cardFacts.map((fact) => {
    const intrinsicRow = basic.staticCharacteristics.intrinsic.cards.find(
      (r) => r.oracleId === fact.oracleId && r.zone === fact.zone,
    );
    if (!intrinsicRow) return fact;
    return {
      ...fact,
      faces: fact.faces.map((face) =>
        face.faceIndex === 0 ? { ...face, subtypes: [...intrinsicRow.subtypes] } : face,
      ),
    };
  });
  const factById = new Map(effectiveFacts.map((f) => [f.oracleId, f]));
  const commanderFacts = effectiveFacts.filter((f) => f.zone === "command");
  const commanderMaxManaValue =
    commanderFacts.length > 0 ? Math.max(...commanderFacts.map((f) => f.manaValue)) : undefined;

  const cardsByType = new Map<string, CardFactProfile[]>();
  const permanentCards: CardFactProfile[] = [];
  const spellCards: CardFactProfile[] = [];
  const planeswalkerCards: CardFactProfile[] = [];
  const sagaCards: CardFactProfile[] = [];
  for (const fact of effectiveFacts) {
    if (isPermanentCard(fact)) permanentCards.push(fact);
    if (!hasFrontType(fact, "Land")) spellCards.push(fact);
    if (hasFrontType(fact, "Planeswalker")) planeswalkerCards.push(fact);
    if (hasFrontSubtype(fact, "Saga")) sagaCards.push(fact);
    for (const face of fact.faces) {
      for (const type of face.cardTypes) {
        const list = cardsByType.get(type) ?? [];
        if (!list.includes(fact)) list.push(fact);
        cardsByType.set(type, list);
      }
    }
  }

  const intrinsicFactsById = new Map(
    collectIntrinsicFacts(basic.cardFacts).map((f) => [f.oracleId, f]),
  );
  const projections = basic.intrinsicCapabilities.cards.map((card) => {
    const intrinsic = intrinsicFactsById.get(card.oracleId);
    if (!intrinsic)
      throw new Error(`Missing intrinsic facts for mechanism capability ${card.oracleId}.`);
    return projectCardCapabilitiesV2({ facts: intrinsic, card });
  });

  const entries: IndexedAbility[] = [];
  const entriesByOracle = new Map<string, IndexedAbility[]>();
  const byOp = new Map<
    string,
    Array<{ item: IndexedAbility; clauseIdx: number; clause: AbilityDecl["instructions"][number] }>
  >();
  const triggers: Array<{
    item: IndexedAbility;
    eventIdx: number;
    event: NonNullable<AbilityDecl["events"]>[number];
  }> = [];
  const castHistoryGuardedDefs = new Set<string>();
  const oneShotDefIds = new Set<string>();

  for (const [cardIdx, card] of basic.intrinsicCapabilities.cards.entries()) {
    const fact = factById.get(card.oracleId);
    if (!fact) continue;
    for (const expr of projections[cardIdx].expressions) {
      if (expr.kind === "cast-history-condition")
        castHistoryGuardedDefs.add(expr.evidence.definitionId);
    }

    for (const [abIdx, rawAb] of card.profile.abilities.entries()) {
      if (!("instructions" in rawAb)) continue;
      const ability = rawAb as unknown as AbilityDecl;
      const def = card.abilities[abIdx];
      const item: IndexedAbility = {
        fact,
        definitionId: def.definitionId,
        pointer: def.pointer,
        ability,
      };
      entries.push(item);
      const oList = entriesByOracle.get(fact.oracleId) ?? [];
      oList.push(item);
      entriesByOracle.set(fact.oracleId, oList);
      if (isOneShotAbility(item)) oneShotDefIds.add(item.definitionId);

      ability.instructions.forEach((clause, clauseIdx) => {
        const list = byOp.get(clause.operation) ?? [];
        list.push({ item, clauseIdx, clause });
        byOp.set(clause.operation, list);
      });
      if (ability.kind === "triggered" && ability.events) {
        ability.events.forEach((event, eventIdx) => triggers.push({ item, eventIdx, event }));
      }
    }
  }

  let comparisons = 0;
  const spend = () => {
    if (++comparisons > MECHANISM_POLICY_V2.comparisons)
      throw new Error("Mechanism v2 comparison budget exceeded.");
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
  const addRelation = (params: {
    family: MechanismFamilyV2;
    polarity: "synergy" | "anti-synergy";
    reliabilityTier: "unconditional" | "conditional" | "contested";
    from: z.infer<typeof endpointSchema>;
    to: z.infer<typeof endpointSchema>;
    objectOracleIds: string[];
    conditions: string[];
    event: string;
  }) => {
    spend();
    if (params.from.oracleId === params.to.oracleId) return;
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
    if (relationsByPair.size > MECHANISM_POLICY_V2.relations)
      throw new Error("Mechanism v2 relation budget exceeded.");
  };

  const cardEnd = (fact: CardFactProfile) => ({
    oracleId: fact.oracleId,
    definitionId: null,
    pointer: "/faces/0/typeLine",
  });
  const abEnd = (item: IndexedAbility, suffix: string) => ({
    oracleId: item.fact.oracleId,
    definitionId: item.definitionId,
    pointer: `${item.pointer}/${suffix}`,
  });
  const cardTextEnd = (fact: CardFactProfile, suffix: string) => ({
    oracleId: fact.oracleId,
    definitionId: null,
    pointer: `/faces/0/${suffix}`,
  });

  // ---------- Indexed Operators ----------
  // Controller-owned token creation ONLY (exclude opponent-gifted tokens like Beast Within, Generous Gift,
  // Rapid Hybridization, Swan Song, Strix Serenade, An Offer You Can't Refuse, Slaughter Specialist, Forbidden Orchard).
  const OPP_TOKEN_CREATOR_RX =
    /\b(?:an\s+opponent|each\s+opponent|target\s+opponent|that\s+player|its\s+controller|that\s+(?:spell|creature|permanent)['’]s\s+controller)\s+creates?\b/i;
  const tokenCreators = (byOp.get("create-token") ?? []).filter(({ item, clause }) => {
    const pQueries = item.ability.queries.filter(
      (q) => clause.queryKeys.includes(q.queryKey) && q.kind === "players",
    );
    if (
      pQueries.length > 0 &&
      pQueries.every(
        (q) =>
          q.players === "opponent" ||
          q.players === "each-opponent" ||
          q.players === "target-opponent" ||
          q.players === "target-controller",
      )
    ) {
      return false;
    }
    if (OPP_TOKEN_CREATOR_RX.test(stripReminder(clause.statement))) return false;
    return true;
  });

  // Sacrifice consumers: BOTH activated outlets AND spell additional/bargain/alternative sacrifice costs!
  const sacConsumers: SacConsumer[] = [];
  const sacConsumerOracles = new Set<string>();
  for (const e of entries) {
    if (
      (e.ability.costs ?? []).some((c) => c.kind === "sacrifice") &&
      !isSelfOnlySacrificeAbility(e)
    ) {
      const costIdx = (e.ability.costs ?? []).findIndex((c) => c.kind === "sacrifice");
      const cost = e.ability.costs?.[costIdx];
      const query = cost?.queryKey
        ? e.ability.queries.find((q) => q.queryKey === cost.queryKey && q.kind === "objects")
        : undefined;
      // Scope hint strictly to the sacrifice cost / query qualifier (NEVER leak unrelated abilities from frontOracleText!).
      const costRecord = cost as unknown as { statement?: unknown } | undefined;
      const costStmt = typeof costRecord?.statement === "string" ? costRecord.statement : "";
      sacConsumers.push({
        item: e,
        fact: e.fact,
        endpoint: abEnd(e, `costs/${Math.max(0, costIdx)}`),
        selector: query?.objects,
        hint: `${query?.qualifier ?? ""} ${costStmt}`.trim(),
        isRepeatable: e.ability.kind === "activated",
      });
      sacConsumerOracles.add(e.fact.oracleId);
    }
  }
  // Spell sacrifice costs not modeled as ability.costs (e.g., Diabolic Intent, Culling the Weak, Beseech the Mirror Bargain, Victimize, Flare of Denial)
  for (const fact of effectiveFacts) {
    if (sacConsumerOracles.has(fact.oracleId) || hasFrontType(fact, "Land")) continue;
    const textClean = stripReminder(frontOracleText(fact));
    const spellSacMatch =
      /(?:as an additional cost to cast this spell|you may)\s*,?\s*sacrifice\s+([^.,;]+)/i.exec(
        textClean,
      ) ??
      /\bbargain\b/i.exec(textClean) ??
      (hasFrontType(fact, "Sorcery") || hasFrontType(fact, "Instant")
        ? /\bsacrifice\s+(a\s+(?:creature|artifact|enchantment|permanent|nontoken\s+[a-z]+\s+creature))/i.exec(
            textClean,
          )
        : null);
    if (!spellSacMatch) continue;
    const hint = /\bbargain\b/i.test(spellSacMatch[0])
      ? "an artifact, enchantment, or token"
      : (spellSacMatch[1] ?? spellSacMatch[0]);
    if (/\bthis\b|\bit\b/i.test(hint)) continue;
    const firstAb = entriesByOracle.get(fact.oracleId)?.[0] ?? null;
    sacConsumers.push({
      item: firstAb,
      fact,
      endpoint: firstAb ? abEnd(firstAb, "costs/0") : cardTextEnd(fact, "oracleText"),
      selector: undefined,
      hint,
      isRepeatable: false,
    });
    sacConsumerOracles.add(fact.oracleId);
  }

  // Controller-affecting destroy/sacrifice effects (exclude opponent-only removal, symmetric board wipes, and self-sacrifice downsides like Draco upkeep!)
  const destroyOps = [...(byOp.get("destroy") ?? []), ...(byOp.get("sacrifice") ?? [])].filter(
    ({ item, clause }) => {
      const opQueries = item.ability.queries.filter(
        (q) => clause.queryKeys.includes(q.queryKey) && q.kind === "objects",
      );
      if (
        opQueries.length > 0 &&
        opQueries.every(
          (q) =>
            q.perspective === "opponent" ||
            q.perspective === "each-opponent" ||
            q.relation === "not-controlled-by",
        )
      ) {
        return false;
      }
      if (
        /\ban opponent controls\b|\beach opponent sacrifices\b|\btarget opponent sacrifices\b/i.test(
          clause.statement,
        )
      ) {
        return false;
      }
      // Exclude symmetric board wipes (Supreme Verdict, Austere Command, Dusk // Dawn, Restricted Office, Winnowing)
      // — wiping your own board is an anti-synergy, NOT a positive death-trigger enabler!
      if (
        /\bdestroy\s+(?:all|each)\b|\beach\s+player\s+sacrifices\b|\bexile\s+all\b/i.test(
          clause.statement,
        )
      ) {
        return false;
      }
      // Exclude self-sacrifice upkeep/downside triggers (e.g. Draco: "At the beginning of your upkeep, sacrifice this creature unless you pay...")
      if (
        clause.operation === "sacrifice" &&
        (isSelfOnlySacrificeAbility(item) ||
          isSelfSacrificeDownsideTrigger(item) ||
          (opQueries.length > 0 && opQueries.every((q) => isSelfOnlyQuery(item, q))) ||
          /\bsacrifice\s+(?:this(?:\s+[a-z]+)?|it|~)\b/i.test(clause.statement))
      ) {
        return false;
      }
      // Exclude narrow single-target spell removal (e.g. Pyroblast/REB) that isn't a self-sacrifice/wipe engine
      if (
        clause.operation === "destroy" &&
        /\bdestroy target\b/i.test(clause.statement) &&
        !/\byou control\b/i.test(clause.statement)
      ) {
        return false;
      }
      return true;
    },
  );

  // Permanent-copy operations ONLY (strictly exclude stack spell/ability copy like Storm, Flusterstorm, Brain Freeze, Repeated Reverberation, Chain of Vapor!)
  const copyPermanentOps = (byOp.get("copy-token") ?? []).filter(({ item, clause }) => {
    const stmt = stripReminder(clause.statement);
    const full = stripReminder(frontOracleText(item.fact));
    if (
      /\bstorm\b|\bcopy (?:it|target (?:instant|sorcery|spell|activated|triggered)|the next)\b/i.test(
        `${stmt} ${full}`,
      ) &&
      !/\b(?:token(?:s)? that(?:'s| is| are) (?:a )?cop(?:y|ies)|enter(?:s)? (?:the battlefield )?as a copy)\b/i.test(
        `${stmt} ${full}`,
      )
    ) {
      return false;
    }
    const qList = item.ability.queries.filter(
      (q) => clause.queryKeys.includes(q.queryKey) && q.kind === "objects",
    );
    if (
      qList.length > 0 &&
      qList.every(
        (q) =>
          queryZones(q).includes("stack") &&
          !queryZones(q).includes("battlefield") &&
          !queryZones(q).includes("graveyard"),
      )
    ) {
      return false;
    }
    return true;
  });

  // Graveyard return / reanimation ops (match BOTH modern "to the battlefield" AND older "onto the battlefield")
  const gyReturnOps = (byOp.get("move-zone") ?? []).filter(
    ({ item, clause }) =>
      item.ability.queries.some(
        (q) => clause.queryKeys.includes(q.queryKey) && queryZones(q).includes("graveyard"),
      ) &&
      /\b(?:to|into) (?:your|its owner['’]s) hand|\b(?:to|onto) the battlefield\b/i.test(
        clause.statement,
      ),
  );

  const ctx: MechanismEngineContext = {
    basic,
    effectiveFacts,
    factById,
    commanderFacts,
    commanderMaxManaValue,
    cardsByType,
    permanentCards,
    spellCards,
    planeswalkerCards,
    sagaCards,
    projections,
    entries,
    entriesByOracle,
    byOp,
    triggers,
    castHistoryGuardedDefs,
    oneShotDefIds,
    tokenCreators,
    sacConsumers,
    destroyOps,
    copyPermanentOps,
    gyReturnOps,
    relationsByPair,
    spend,
    getComparisons: () => comparisons,
    addRelation,
    cardEnd,
    abEnd,
    cardTextEnd,
  };

  const { controllerEtbTriggers, gyConsumers } = detectCoreSynergyFamilies(ctx);
  detectExtendedSynergyFamilies(ctx, controllerEtbTriggers);
  detectAntiSynergyFamilies(ctx, gyConsumers);
  return synthesizeChainsAndAnchors(ctx);
}
