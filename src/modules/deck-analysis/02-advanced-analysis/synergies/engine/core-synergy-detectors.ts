import { z } from "zod";
import { type CardFactProfile } from "@/lib/workflow/contracts";
import { isMultiManaProducerFact } from "../synergy-scoring-v2";
import {
  endpointSchema,
  type AbilityDecl,
  type ControllerEtbTrigger,
  type GyConsumer,
  type IndexedAbility,
  type MechanismEngineContext,
} from "./mechanism-contracts";
import {
  hasFrontType,
  hasFrontSupertype,
  hasFrontSubtype,
  fullOracleText,
  frontOracleText,
  isOwnObjectQuery,
  queryZones,
  stripReminder,
  selectCandidatePool,
  extractTextFilterConstraints,
  matchesRefinedCard,
  extractCreatedTokenTypes,
  extractCreatedTokenSubtypes,
  extractCreatedTokenBasePower,
  selectorAcceptsTokenTypes,
  selectorCardTypesOverlap,
  isOpponentOnlyTrigger,
  triggerOnlyBenefitsOtherPlayers,
  isSelfOnlyQuery,
  isSelfOnlySacrificeAbility,
  isSelfSacrificeDownsideTrigger,
  isSelfEtbTrigger,
  extractCounterKind,
} from "./selector-predicates";
export function detectCoreSynergyFamilies(ctx: MechanismEngineContext): {
  controllerEtbTriggers: ControllerEtbTrigger[];
  gyConsumers: GyConsumer[];
} {
  const {
    effectiveFacts,
    commanderMaxManaValue,
    cardsByType,
    permanentCards,
    spellCards,
    projections,
    entries,
    entriesByOracle,
    byOp,
    triggers,
    castHistoryGuardedDefs,
    tokenCreators,
    sacConsumers,
    destroyOps,
    copyPermanentOps,
    gyReturnOps,
    spend,
    addRelation,
    cardEnd,
    abEnd,
    cardTextEnd,
  } = ctx;

  // ---------- 1. Triggered Event Families: cast-trigger, enter-trigger, token-to-payoff, copy-enter, dies-trigger ----------
  // Compute deck's dominant creature subtype (including creature-token-creating spells like Slime Against Humanity -> Ooze)
  // so "chosen creature type" triggers (Kindred Discovery, Vanquisher's Banner, etc.) scope to the deck's actual tribe.
  const creatureSubtypeWeights = new Map<string, number>();
  for (const fact of effectiveFacts) {
    if (hasFrontType(fact, "Creature")) {
      for (const st of fact.faces[0]?.subtypes ?? []) {
        creatureSubtypeWeights.set(
          st.toLowerCase(),
          (creatureSubtypeWeights.get(st.toLowerCase()) ?? 0) + fact.quantity,
        );
      }
    }
    const text = stripReminder(fullOracleText(fact));
    const tokSubRx =
      /\b[Cc]reate(?:s)?\s+(?:a|an|one|two|three|four|[Xx]|\d+)\s+(?:\d+\/\d+|[Xx]\/[Xx])\s+(?:[a-z]+\s+){0,3}?([A-Z][a-z]+)\s+(?:enchantment\s+|artifact\s+)?creature\s+tokens?\b/g;
    let m: RegExpExecArray | null;
    while ((m = tokSubRx.exec(text)) !== null) {
      const sub = m[1].toLowerCase();
      if (
        ![
          "white",
          "blue",
          "black",
          "red",
          "green",
          "colorless",
          "tapped",
          "attacking",
          "legendary",
          "artifact",
          "enchantment",
        ].includes(sub)
      ) {
        creatureSubtypeWeights.set(sub, (creatureSubtypeWeights.get(sub) ?? 0) + fact.quantity);
      }
    }
  }
  const topCreatureSubEntry = [...creatureSubtypeWeights.entries()].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  )[0];
  const dominantCreatureSubtype =
    topCreatureSubEntry && topCreatureSubEntry[1] >= 2 ? topCreatureSubEntry[0] : null;

  const controllerEtbTriggers: Array<{
    item: IndexedAbility;
    eventIdx: number;
    event: NonNullable<AbilityDecl["events"]>[number];
    isSelf: boolean;
  }> = [];

  for (const { item, eventIdx, event } of triggers) {
    if (isOpponentOnlyTrigger(item, event)) continue;
    const tQueries = item.ability.queries.filter(
      (q) => event.queryKeys.includes(q.queryKey) && isOwnObjectQuery(q),
    );
    if (tQueries.length !== 1 || !tQueries[0].objects) continue;
    const query = tQueries[0];
    const zones = queryZones(query);
    const hasConditions = item.ability.conditions.length > 0;
    const tier = hasConditions ? ("conditional" as const) : ("unconditional" as const);
    const conds = [
      ...item.ability.conditions.map((c) => c.statement),
      event.statement,
      ...(query.qualifier ? [query.qualifier] : []),
    ];
    const to = abEnd(item, `events/${eventIdx}`);
    const refineHint = `${query.qualifier ?? ""} ${event.statement}`;
    const fullTriggerCardText = stripReminder(fullOracleText(item.fact));
    const requiresChosenCreatureType =
      Boolean(dominantCreatureSubtype) &&
      /\b(?:of\s+the\s+chosen\s+(?:creature\s+)?type|chosen\s+creature\s+type)\b/i.test(
        `${refineHint} ${fullTriggerCardText}`,
      );

    if (
      event.kind === "spell-cast" &&
      (zones.includes("stack") || query.location?.kind === "event-context")
    ) {
      const strippedEv = stripReminder(event.statement);
      const triggerHead = strippedEv.split(",")[0] ?? strippedEv;
      // Exclude negative cast-lock counter triggers (Vexing Bauble / Void Mirror) AND opponent-reward triggers
      // (Zenith Chronicler: "each other player draws a card") — never positive synergies for casting your own spells!
      const isNegativeCastCounterLock = item.ability.instructions.some(
        (ins) => ins.operation === "counter",
      );
      if (
        isNegativeCastCounterLock ||
        triggerOnlyBenefitsOtherPlayers(item) ||
        !/\bcasts?\b/i.test(triggerHead) ||
        /\bwasn't cast\b|\bfrom a graveyard\b/i.test(strippedEv)
      ) {
        continue;
      }
      const selector = query.objects!;
      const triggerCardText = stripReminder(frontOracleText(item.fact));
      const imprintSorceryOnly =
        /\bsame\s+name\s+as\b/i.test(triggerCardText) &&
        /\bexile\s+(?:up\s+to\s+)?(?:one|two|a|an|target)\s+(?:target\s+)?sorcery\s+cards?\b/i.test(
          triggerCardText,
        );
      const imprintInstantOnly =
        /\bsame\s+name\s+as\b/i.test(triggerCardText) &&
        /\bexile\s+(?:up\s+to\s+)?(?:one|two|a|an|target)\s+(?:target\s+)?instant\s+cards?\b/i.test(
          triggerCardText,
        );
      for (const card of selectCandidatePool(selector, spellCards, cardsByType)) {
        spend();
        if (imprintSorceryOnly && !hasFrontType(card, "Sorcery")) continue;
        if (imprintInstantOnly && !hasFrontType(card, "Instant")) continue;
        if (
          requiresChosenCreatureType &&
          dominantCreatureSubtype &&
          !hasFrontSubtype(card, dominantCreatureSubtype)
        )
          continue;
        if (
          matchesRefinedCard(card, selector, refineHint, {
            sourceOracleId: item.fact.oracleId,
            zone: "stack",
            commanderMaxManaValue,
          })
        ) {
          addRelation({
            family: "cast-trigger",
            polarity: "synergy",
            reliabilityTier: tier,
            from: cardEnd(card),
            to,
            objectOracleIds: [card.oracleId],
            conditions: conds,
            event: "spell-cast",
          });
        }
      }
    } else if (event.kind === "zone-change" && /\benters?\b/i.test(event.statement)) {
      const selector = query.objects!;
      const selfOnlyEtb = isSelfEtbTrigger(item, event);
      controllerEtbTriggers.push({ item, eventIdx, event, isSelf: selfOnlyEtb });

      if (!selfOnlyEtb && !triggerOnlyBenefitsOtherPlayers(item)) {
        for (const card of selectCandidatePool(selector, permanentCards, cardsByType)) {
          spend();
          if (
            requiresChosenCreatureType &&
            dominantCreatureSubtype &&
            !hasFrontSubtype(card, dominantCreatureSubtype)
          )
            continue;
          if (
            matchesRefinedCard(card, selector, refineHint, {
              sourceOracleId: item.fact.oracleId,
              zone: "battlefield",
              commanderMaxManaValue,
            })
          ) {
            addRelation({
              family: "enter-trigger",
              polarity: "synergy",
              reliabilityTier: tier,
              from: cardEnd(card),
              to,
              objectOracleIds: [card.oracleId],
              conditions: conds,
              event: "enter-battlefield",
            });
          }
        }
        // Token creation -> ETB payoff (strictly matching token types + subtypes + entering base power + qualifier + chosen creature type)
        for (const tok of tokenCreators) {
          const tokenTypes = extractCreatedTokenTypes(tok.clause.statement);
          const tokenSubtypes = extractCreatedTokenSubtypes(
            `${tok.clause.statement} ${frontOracleText(tok.item.fact)}`,
          );
          const tokenBasePower = extractCreatedTokenBasePower(tok.clause.statement);
          if (
            requiresChosenCreatureType &&
            dominantCreatureSubtype &&
            !new RegExp(`\\b${dominantCreatureSubtype}\\b`, "i").test(
              `${tok.clause.statement} ${frontOracleText(tok.item.fact)}`,
            )
          ) {
            continue;
          }
          if (
            tokenTypes.length > 0 &&
            selectorAcceptsTokenTypes(
              selector,
              refineHint,
              tokenTypes,
              tokenBasePower,
              tokenSubtypes,
            )
          ) {
            addRelation({
              family: "token-to-payoff",
              polarity: "synergy",
              reliabilityTier: "conditional",
              from: abEnd(tok.item, `instructions/${tok.clauseIdx}`),
              to,
              objectOracleIds: [tok.item.fact.oracleId],
              conditions: [...conds, tok.clause.statement],
              event: "token-enters-battlefield",
            });
          }
        }
      }
      // Permanent copy -> ETB trigger (respecting castHistoryGuards & copy source's target selector!)
      if (
        !castHistoryGuardedDefs.has(item.definitionId) &&
        !(selfOnlyEtb && hasFrontType(item.fact, "Land"))
      ) {
        for (const copy of copyPermanentOps) {
          if (copy.item.fact.oracleId === item.fact.oracleId) continue;
          const copyQuery = copy.item.ability.queries.find(
            (q) => copy.clause.queryKeys.includes(q.queryKey) && q.kind === "objects",
          );
          const copyHint = `${copyQuery?.qualifier ?? ""} ${copy.clause.statement} ${frontOracleText(copy.item.fact)}`;
          if (
            !matchesRefinedCard(item.fact, copyQuery?.objects, copyHint, {
              sourceOracleId: copy.item.fact.oracleId,
              zone: "battlefield",
              commanderMaxManaValue,
            })
          ) {
            continue;
          }
          if (
            matchesRefinedCard(item.fact, selector, refineHint, {
              sourceOracleId: item.fact.oracleId,
              zone: "battlefield",
              commanderMaxManaValue,
            })
          ) {
            addRelation({
              family: "copy-enter",
              polarity: "synergy",
              reliabilityTier: "conditional",
              from: abEnd(copy.item, `instructions/${copy.clauseIdx}`),
              to,
              objectOracleIds: [item.fact.oracleId],
              conditions: [...conds, copy.clause.statement],
              event: "copy-enters-battlefield",
            });
          }
        }
      }
    } else if (
      (event.kind === "zone-change" &&
        /\bdies\b|\bput into (?:a|your) graveyard from the battlefield\b/i.test(event.statement)) ||
      event.kind === "sacrifice"
    ) {
      if (
        isSelfSacrificeDownsideTrigger(item) ||
        /\bat the beginning of\b[^.]*\bsacrifice\s+(?:this|it|~)\b/i.test(event.statement)
      )
        continue;
      // Exclude self-only dies triggers ("When this creature dies...", e.g. Cavalier of Gales) from pairing with generic board wipes/sac outlets as primary hubs,
      // and exclude opponent-counter-gated triggers (e.g. Shay Cormac: "creature with a bounty counter on it dies").
      const isSelfOnlyDies = isSelfOnlyQuery(item, query);
      if (/\bbounty\s+counter\b/i.test(refineHint)) continue;
      const triggerSelector = query.objects;
      const isSacrificeOnly =
        event.kind === "sacrifice" || /\bwhenever\s+you\s+sacrifice\b/i.test(event.statement);

      for (const outlet of sacConsumers) {
        if (outlet.fact.oracleId === item.fact.oracleId) continue;
        if (!selectorCardTypesOverlap(triggerSelector, refineHint, outlet.selector, outlet.hint))
          continue;
        addRelation({
          family: "dies-trigger",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from: outlet.endpoint,
          to,
          objectOracleIds: [outlet.fact.oracleId],
          conditions: [
            ...conds,
            "Controller sacrifice outlet/cost triggers death or sacrifice payoff.",
          ],
          event: event.kind,
        });
      }
      if (!isSacrificeOnly && !isSelfOnlyDies) {
        for (const op of destroyOps) {
          if (op.item.fact.oracleId === item.fact.oracleId) continue;
          const opQuery = op.item.ability.queries.find(
            (q) => op.clause.queryKeys.includes(q.queryKey) && q.kind === "objects",
          );
          const opHint = `${opQuery?.qualifier ?? ""} ${op.clause.statement}`;
          if (!selectorCardTypesOverlap(triggerSelector, refineHint, opQuery?.objects, opHint))
            continue;
          addRelation({
            family: "dies-trigger",
            polarity: "synergy",
            reliabilityTier: "conditional",
            from: abEnd(op.item, `instructions/${op.clauseIdx}`),
            to,
            objectOracleIds: [op.item.fact.oracleId],
            conditions: [...conds, op.clause.statement],
            event: "destroy-or-sacrifice",
          });
        }
      }
    }
  }

  // ---------- 2. Token Creators -> Sacrifice Consumers & Permanent -> Sacrifice Payment Support ----------
  for (const outlet of sacConsumers) {
    for (const tok of tokenCreators) {
      if (tok.item.fact.oracleId === outlet.fact.oracleId) continue;
      const tokenTypes = extractCreatedTokenTypes(tok.clause.statement);
      const tokenSubtypes = extractCreatedTokenSubtypes(tok.clause.statement);
      const tokenBasePower = extractCreatedTokenBasePower(tok.clause.statement);
      if (
        tokenTypes.length === 0 ||
        !selectorAcceptsTokenTypes(
          outlet.selector,
          outlet.hint,
          tokenTypes,
          tokenBasePower,
          tokenSubtypes,
        )
      )
        continue;
      addRelation({
        family: "token-to-sacrifice",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(tok.item, `instructions/${tok.clauseIdx}`),
        to: outlet.endpoint,
        objectOracleIds: [tok.item.fact.oracleId],
        conditions: [
          tok.clause.statement,
          "Created tokens provide matching expendable sacrifice fodder.",
        ],
        event: "sacrifice-fodder",
      });
    }
    if (outlet.selector || outlet.hint.trim().length > 0) {
      const pool = outlet.selector
        ? selectCandidatePool(outlet.selector, permanentCards, cardsByType)
        : permanentCards;
      for (const card of pool) {
        spend();
        if (card.oracleId === outlet.fact.oracleId) continue;
        if (
          hasFrontType(card, "Land") &&
          !/\bland\b|\bpermanent\b/i.test(outlet.hint) &&
          !outlet.selector?.anyOf.some((b) => b.allOf.some((p) => p.value === "Land"))
        )
          continue;
        if (
          matchesRefinedCard(card, outlet.selector, outlet.hint, {
            sourceOracleId: outlet.fact.oracleId,
            zone: "battlefield",
          })
        ) {
          addRelation({
            family: "payment-support",
            polarity: "synergy",
            reliabilityTier: "conditional",
            from: cardEnd(card),
            to: outlet.endpoint,
            objectOracleIds: [card.oracleId],
            conditions: [outlet.hint.trim() || "Eligible permanent on battlefield"],
            event: "sacrifice-payment",
          });
        }
      }
    }
  }

  // ---------- 3. Full Graveyard Ecosystem (zone-supply): Mill/Discard/Entomb/Surveil/Cycling/Channel -> Recursion/GY-Trigger/GY-Cast ----------
  type GySupplier = {
    fact: CardFactProfile;
    endpoint: z.infer<typeof endpointSchema>;
    statement: string;
    suppliesCardTypes: string[] | null; // null = broad (mill/surveil/any discard)
  };
  const gySuppliers: GySupplier[] = [];
  const gySupplierSeen = new Set<string>();
  const addGySupplier = (s: GySupplier) => {
    const key = `${s.fact.oracleId}|${s.endpoint.pointer}`;
    if (gySupplierSeen.has(key)) return;
    gySupplierSeen.add(key);
    gySuppliers.push(s);
  };

  const isGraveyardExileCard = (fact: CardFactProfile): boolean => {
    const t = stripReminder(frontOracleText(fact));
    return /\bwhenever you discard a card,\s*exile that card\b|\bif a card\b[^.\n]*\bwould be put into a graveyard\b[^.\n]*\bexile it instead\b/i.test(
      t,
    );
  };
  const isDownsideEntryDiscardCost = (stmt: string): boolean =>
    /\bif\s+(?:this\s+[a-z]+|~)\s+would\s+enter\b[^.\n]*\bdiscard\b[^.\n]*\binstead\b/i.test(stmt);

  for (const op of [
    ...(byOp.get("mill") ?? []),
    ...(byOp.get("discard") ?? []),
    ...(byOp.get("surveil") ?? []),
  ]) {
    if (isGraveyardExileCard(op.item.fact)) continue;
    const stmt = stripReminder(op.clause.statement);
    if (isDownsideEntryDiscardCost(stmt)) continue;
    const pQueries = op.item.ability.queries.filter(
      (q) => op.clause.queryKeys.includes(q.queryKey) && q.kind === "players",
    );
    const isOpponentOnly =
      (pQueries.length > 0 &&
        pQueries.every(
          (q) =>
            q.players === "opponent" ||
            q.players === "each-opponent" ||
            q.players === "target-opponent",
        )) ||
      (/\b(?:each|an|target)\s+opponent\b[^.]*\b(?:discard|mill)/i.test(stmt) &&
        !/\byou\b|\beach player\b/i.test(stmt));
    if (isOpponentOnly) continue;
    if (
      op.clause.operation === "mill" ||
      op.clause.operation === "surveil" ||
      /\byour library into your graveyard\b|\bdiscard\b|\bsurveil\b/i.test(stmt)
    ) {
      addGySupplier({
        fact: op.item.fact,
        endpoint: abEnd(op.item, `instructions/${op.clauseIdx}`),
        statement: op.clause.statement,
        suppliesCardTypes: null,
      });
    }
  }
  // Entomb-type library-to-graveyard tutors, Cycling/Channel/Discard-cost, and Surveil lands/creatures
  for (const fact of effectiveFacts) {
    if (isGraveyardExileCard(fact)) continue;
    const textClean = stripReminder(frontOracleText(fact));
    const firstAb = entriesByOracle.get(fact.oracleId)?.[0];
    if (
      /\bsearch your library for (?:an? )?[^.]*put (?:that card|it) into your graveyard\b/i.test(
        textClean,
      )
    ) {
      addGySupplier({
        fact,
        endpoint: firstAb ? abEnd(firstAb, "instructions/0") : cardTextEnd(fact, "oracleText"),
        statement: "Library-to-graveyard entomb tutor supplies targeted graveyard card.",
        suppliesCardTypes: null,
      });
    }
    if (/\bsurveil\s+\d+\b/i.test(textClean)) {
      addGySupplier({
        fact,
        endpoint: firstAb ? abEnd(firstAb, "instructions/0") : cardTextEnd(fact, "oracleText"),
        statement: "Surveil selectively fills your graveyard.",
        suppliesCardTypes: null,
      });
    }
    if (
      /\b(?:cycling|channel)\b/i.test(textClean) ||
      /\bdiscard\s+(?:a\s+card|a\s+creature\s+card|your\s+hand)[^.\n]*:/i.test(textClean)
    ) {
      const isSelfCardDiscard = /\b(?:cycling|channel)\b/i.test(textClean);
      addGySupplier({
        fact,
        endpoint: firstAb ? abEnd(firstAb, "costs/0") : cardTextEnd(fact, "oracleText"),
        statement: isSelfCardDiscard
          ? `${fact.name} self-discards into your graveyard.`
          : "Discard cost/looting feeds your graveyard.",
        suppliesCardTypes: isSelfCardDiscard
          ? fact.faces[0].cardTypes
          : /\bdiscard a creature card\b/i.test(textClean)
            ? ["Creature"]
            : null,
      });
    }
  }

  const gyConsumers: GyConsumer[] = [];
  const gyConsumerSeen = new Set<string>();
  const addGyConsumer = (c: GyConsumer) => {
    const key = `${c.fact.oracleId}|${c.endpoint.pointer}`;
    if (gyConsumerSeen.has(key)) return;
    gyConsumerSeen.add(key);
    gyConsumers.push(c);
  };

  for (const consumer of [
    ...gyReturnOps,
    ...copyPermanentOps.filter(({ item, clause }) =>
      item.ability.queries.some(
        (q) => clause.queryKeys.includes(q.queryKey) && queryZones(q).includes("graveyard"),
      ),
    ),
  ]) {
    const q = consumer.item.ability.queries.find(
      (cand) =>
        consumer.clause.queryKeys.includes(cand.queryKey) && queryZones(cand).includes("graveyard"),
    );
    const c = extractTextFilterConstraints(`${q?.qualifier ?? ""} ${consumer.clause.statement}`);
    addGyConsumer({
      fact: consumer.item.fact,
      endpoint: abEnd(consumer.item, `instructions/${consumer.clauseIdx}`),
      statement: consumer.clause.statement,
      requiredTypes: c.requiredTypes,
    });
  }
  // Graveyard-entry triggers (e.g. Sefris: "Whenever one or more creature cards are put into your graveyard from anywhere")
  // and graveyard-cast / Escape / Threshold / Delirium / exile-from-GY consumers (Underworld Breach, Cabal Ritual, Uro, Shifting Woodland, Abhorrent Oculus)
  for (const fact of effectiveFacts) {
    const textClean = stripReminder(frontOracleText(fact));
    const firstAb = entriesByOracle.get(fact.oracleId)?.[0];
    const gyTrigMatch = /\bwhenever\b[^.]*\bput into your graveyard from anywhere\b/i.exec(
      textClean,
    );
    if (gyTrigMatch) {
      const c = extractTextFilterConstraints(gyTrigMatch[0]);
      addGyConsumer({
        fact,
        endpoint: firstAb ? abEnd(firstAb, "events/0") : cardTextEnd(fact, "oracleText"),
        statement: gyTrigMatch[0],
        requiredTypes: c.requiredTypes,
      });
    }
    if (
      /\bhas escape\b|\bescape\s*[—–-]|\bthreshold\s*[—–-]|\bdelirium\s*[—–-]|\bexile\s+(?:six|five|four|three|\d+)\s+cards?\s+from\s+your\s+graveyard\b/i.test(
        textClean,
      )
    ) {
      addGyConsumer({
        fact,
        endpoint: firstAb ? abEnd(firstAb, "instructions/0") : cardTextEnd(fact, "oracleText"),
        statement: "Graveyard-fueled escape/threshold/delirium/cast engine.",
        requiredTypes: [],
      });
    }
  }

  for (const supply of gySuppliers) {
    for (const consumer of gyConsumers) {
      if (supply.fact.oracleId === consumer.fact.oracleId) continue;
      if (
        supply.suppliesCardTypes &&
        consumer.requiredTypes.length > 0 &&
        !supply.suppliesCardTypes.some((t) => consumer.requiredTypes.includes(t))
      ) {
        continue;
      }
      addRelation({
        family: "zone-supply",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: supply.endpoint,
        to: consumer.endpoint,
        objectOracleIds: [supply.fact.oracleId, consumer.fact.oracleId],
        conditions: [supply.statement, consumer.statement],
        event: "supply-to-graveyard",
      });
    }
  }

  // ---------- 4. Copy -> ETB Graveyard Recovery (copy-recovery) ----------
  for (const copy of copyPermanentOps) {
    const copiesPerm = copy.item.ability.queries.some(
      (q) => copy.clause.queryKeys.includes(q.queryKey) && queryZones(q).includes("battlefield"),
    );
    if (!copiesPerm) continue;
    const copyQuery = copy.item.ability.queries.find(
      (q) => copy.clause.queryKeys.includes(q.queryKey) && q.kind === "objects",
    );
    const copyHint = `${copyQuery?.qualifier ?? ""} ${copy.clause.statement} ${frontOracleText(copy.item.fact)}`;
    for (const gy of gyReturnOps) {
      if (
        gy.item.ability.kind !== "triggered" ||
        !gy.item.ability.events?.some(
          (e) => e.kind === "zone-change" && /\benters?\b/i.test(e.statement),
        )
      )
        continue;
      if (
        !matchesRefinedCard(gy.item.fact, copyQuery?.objects, copyHint, {
          sourceOracleId: copy.item.fact.oracleId,
          zone: "battlefield",
        })
      )
        continue;
      addRelation({
        family: "copy-recovery",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(copy.item, `instructions/${copy.clauseIdx}`),
        to: abEnd(gy.item, `instructions/${gy.clauseIdx}`),
        objectOracleIds: [copy.item.fact.oracleId, gy.item.fact.oracleId],
        conditions: [copy.clause.statement, gy.clause.statement],
        event: "copy-etb-recovery",
      });
    }
  }

  // ---------- 5. Multiplier Replacements & Entry Replacements ----------
  for (const [cardIdx, proj] of projections.entries()) {
    const fact = effectiveFacts[cardIdx];
    for (const expr of proj.expressions) {
      if (expr.kind === "multiplier-replacement" && "target" in expr && "statement" in expr) {
        const targetOp =
          expr.target === "tokens"
            ? "create-token"
            : expr.target === "counters"
              ? "put-counter"
              : "add-mana";
        const multStmt = `${String(expr.statement)} ${frontOracleText(fact)}`;
        const multCounterKind = expr.target === "counters" ? extractCounterKind(multStmt) : null;
        const multRequiresCreature =
          expr.target === "counters" &&
          /\bon\s+(?:a|that|any)\s+creature\b|\bcreatures?\s+you\s+control\b/i.test(multStmt);
        for (const producer of byOp.get(targetOp) ?? []) {
          if (expr.target === "counters") {
            const prodCounterKind = extractCounterKind(
              `${producer.clause.statement} ${frontOracleText(producer.item.fact)}`,
            );
            if (multCounterKind && prodCounterKind && multCounterKind !== prodCounterKind) continue;
            if (multRequiresCreature) {
              const prodStmt = stripReminder(producer.clause.statement);
              const prodSelfOnlyNoncreature =
                !hasFrontType(producer.item.fact, "Creature") &&
                !/\b(?:creature|token)\b/i.test(prodStmt) &&
                (/\b(?:this\s+(?:enchantment|artifact|permanent|planeswalker|land)|~|it)\b/i.test(
                  prodStmt,
                ) ||
                  producer.clause.queryKeys.every((qk) =>
                    isSelfOnlyQuery(
                      producer.item,
                      producer.item.ability.queries.find((q) => q.queryKey === qk),
                    ),
                  ));
              if (prodSelfOnlyNoncreature) continue;
            }
          }
          addRelation({
            family: "multiplier-synergy",
            polarity: "synergy",
            reliabilityTier: "conditional",
            from: {
              oracleId: fact.oracleId,
              definitionId: expr.evidence.definitionId,
              pointer: expr.evidence.locator,
            },
            to: abEnd(producer.item, `instructions/${producer.clauseIdx}`),
            objectOracleIds: [fact.oracleId, producer.item.fact.oracleId],
            conditions: [String(expr.statement), producer.clause.statement],
            event: `multiply-${String(expr.target)}`,
          });
        }
      }
      if (
        expr.kind === "entry-replacement" &&
        "sourceWindow" in expr &&
        expr.sourceWindow === "already-on-battlefield"
      ) {
        const selKind = (expr.selector as { kind: "land" | "gate" }).kind;
        for (const tapOp of byOp.get("enter-tapped") ?? []) {
          const tFact = tapOp.item.fact;
          if (!hasFrontType(tFact, "Land")) continue;
          if (selKind === "gate" && !hasFrontSubtype(tFact, "Gate")) continue;
          addRelation({
            family: "entry-replacement",
            polarity: "synergy",
            reliabilityTier: "unconditional",
            from: {
              oracleId: fact.oracleId,
              definitionId: expr.evidence.definitionId,
              pointer: expr.evidence.locator,
            },
            to: abEnd(tapOp.item, `instructions/${tapOp.clauseIdx}`),
            objectOracleIds: [tFact.oracleId],
            conditions: ["Replacement source already on battlefield", tapOp.clause.statement],
            event: "untapped-land-entry",
          });
        }
      }
    }
  }

  // ---------- 6. Untap -> Mana Source (STRICTLY target-validated; excludes self-untappers & self-sac sources!) ----------
  for (const untap of byOp.get("untap") ?? []) {
    const untapQueries = untap.item.ability.queries.filter(
      (q) => untap.clause.queryKeys.includes(q.queryKey) && q.kind === "objects",
    );
    const stmt = stripReminder(untap.clause.statement);
    // Exclude self-untappers (Mana Vault, Honor-Worn Shaku, etc.)
    if (untapQueries.length > 0 && untapQueries.every((q) => isSelfOnlyQuery(untap.item, q)))
      continue;
    if (
      /\buntap\s+(?:this(?:\s+[a-z]+)?|it|~)\b/i.test(stmt) &&
      !/\banother\b|\btarget\b|\bup to\b|\beach\b|\ball\b/i.test(stmt)
    )
      continue;

    const untapQuery = untapQueries[0];
    const untapHint = `${untapQuery?.qualifier ?? ""} ${stmt}`;
    const untapText = stripReminder(frontOracleText(untap.item.fact));
    const untapperPaysMana =
      (untap.item.ability.costs ?? []).some((c) => c.kind === "mana") ||
      /\{[1-9WUBRGCX]\}\s*,\s*\{T\}/i.test(untapText) ||
      hasFrontType(untap.item.fact, "Instant") ||
      hasFrontType(untap.item.fact, "Sorcery");
    const untapperIsManaLand =
      hasFrontType(untap.item.fact, "Land") &&
      (untap.item.fact.producedMana.length > 0 || /\badd\b/i.test(untapText));

    const deckCardNamesLower = new Set(effectiveFacts.map((f) => f.name.toLowerCase()));
    const hasFullUrzaTron =
      deckCardNamesLower.has("urza's mine") && deckCardNamesLower.has("urza's power-plant");

    for (const manaOp of byOp.get("add-mana") ?? []) {
      if (manaOp.item.fact.oracleId === untap.item.fact.oracleId) continue;
      if (
        manaOp.item.ability.kind !== "activated" ||
        !manaOp.item.ability.costs?.some((c) => c.kind === "tap-source")
      )
        continue;
      // Exclude one-shot self-sacrificing mana sources (Lotus Petal, LED, etc.)
      if (
        (manaOp.item.ability.costs ?? []).some((c) => c.kind === "sacrifice") &&
        isSelfOnlySacrificeAbility(manaOp.item)
      )
        continue;
      // CR 712.8: An MDFC can only exist as ONE face at a time on the battlefield.
      // Check the specific face owning `manaOp` (e.g. Boggart Trawler // Boggart Bog face 1 is a Land, NOT a Creature —
      // creature untappers like Drumbellower / White Plume Adventurer cannot untap the land face!).
      const manaFaceIdx = manaOp.item.ability.origin.faceIndex ?? 0;
      const manaFace = manaOp.item.fact.faces[manaFaceIdx] ?? manaOp.item.fact.faces[0];
      const manaCardOnActiveFace: CardFactProfile =
        manaOp.item.fact.layout === "modal_dfc" && manaFaceIdx > 0 && manaFace
          ? { ...manaOp.item.fact, faces: [manaFace] }
          : manaOp.item.fact;
      // Urza's Tower only produces 3 mana when Urza's Mine + Urza's Power-Plant are also in the deck.
      const isIncompleteUrzaTower =
        manaOp.item.fact.name.toLowerCase() === "urza's tower" && !hasFullUrzaTron;
      // Require net-positive mana gain: mana-costing untappers, spell untappers (Snap), and mana-producing untap lands
      // (Deserted Temple) only form true untap-ramp synergy with multi-mana / scaling producers (Baldur's Gate, etc.).
      if (
        (untapperPaysMana || untapperIsManaLand) &&
        (isIncompleteUrzaTower || !isMultiManaProducerFact(manaCardOnActiveFace))
      )
        continue;
      // Validate that untap can actually target this mana source ON ITS ACTIVE FACE!
      if (
        !matchesRefinedCard(manaCardOnActiveFace, untapQuery?.objects, untapHint, {
          sourceOracleId: untap.item.fact.oracleId,
          zone: "battlefield",
        })
      ) {
        continue;
      }
      addRelation({
        family: "untap-ramp-synergy",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(untap.item, `instructions/${untap.clauseIdx}`),
        to: abEnd(manaOp.item, `instructions/${manaOp.clauseIdx}`),
        objectOracleIds: [untap.item.fact.oracleId, manaOp.item.fact.oracleId],
        conditions: [untap.clause.statement, manaOp.clause.statement],
        event: "untap-mana-source",
      });
    }
  }

  // ---------- 7. Count / Density / Threshold / Scaling Support (Mana AND Non-Mana Board Scaling!) ----------
  // 7a. Mana count-scaling (strictly board-count scaling; excludes Lotus Cobra trigger & Culling Ritual destroy-count!)
  for (const op of byOp.get("add-mana") ?? []) {
    const stmt = stripReminder(op.clause.statement);
    const hasDestroyInAbility = op.item.ability.instructions.some(
      (ins) => ins.operation === "destroy" || ins.operation === "exile-linked",
    );
    if (hasDestroyInAbility || /\bdestroyed this way\b/i.test(stmt)) continue;
    const isCountScaled =
      /\bfor each\b|\bnumber of\b|\bequal to\b/i.test(stmt) ||
      (op.item.ability.quantities ?? []).some(
        (q) => (op.clause.quantityKeys ?? []).includes(q.quantityKey) && q.kind === "count",
      );
    if (!isCountScaled) continue;

    for (const q of op.item.ability.queries) {
      if (
        q.kind !== "objects" ||
        !isOwnObjectQuery(q) ||
        !q.objects ||
        !queryZones(q).includes("battlefield")
      )
        continue;
      const hint = `${q.qualifier ?? ""} ${stmt}`;
      for (const card of selectCandidatePool(q.objects, permanentCards, cardsByType)) {
        spend();
        if (
          matchesRefinedCard(card, q.objects, hint, {
            sourceOracleId: op.item.fact.oracleId,
            zone: "battlefield",
          })
        ) {
          addRelation({
            family: "count-support",
            polarity: "synergy",
            reliabilityTier: "conditional",
            from: cardEnd(card),
            to: abEnd(op.item, `instructions/${op.clauseIdx}`),
            objectOracleIds: [card.oracleId],
            conditions: [op.clause.statement],
            event: "mana-object-count",
          });
        }
      }
    }
  }

  // 7b. General non-mana board-density / threshold / tribal / Saga / Metalcraft / Legendary scaling payoffs
  type DensityPayoffSpec = {
    fact: CardFactProfile;
    event: string;
    condition: string;
    match: (card: CardFactProfile) => boolean;
  };
  const densityPayoffs: DensityPayoffSpec[] = [];
  for (const fact of effectiveFacts) {
    const textClean = stripReminder(fullOracleText(fact));
    const lower = textClean.toLowerCase();

    // Gate density payoffs (Maze's End, Nine-Fingers Keene, Basilisk Gate, Guild Summit, Plaza of Harmony, Gond Gate, Sage of the Maze)
    if (
      /\b(?:number of (?:other )?gates|ten or more gates|nine or more gates|two or more gates|tap any number of untapped gates|each gate tapped)\b/i.test(
        lower,
      )
    ) {
      densityPayoffs.push({
        fact,
        event: "gate-density-support",
        condition: "Gate count/threshold payoff.",
        match: (c) => hasFrontSubtype(c, "Gate"),
      });
    }
    // Planeswalker density payoffs (Commodore Guff, Chandra Legacy of Fire, Oath of Jace, Sarkhan, Sparkshaper Visionary, Deploy the Gatewatch)
    if (
      /\b(?:number of planeswalkers you control|planeswalkers you control become|up to two planeswalker cards)\b/i.test(
        lower,
      )
    ) {
      densityPayoffs.push({
        fact,
        event: "planeswalker-density-support",
        condition: "Planeswalker count/group payoff.",
        match: (c) => hasFrontType(c, "Planeswalker"),
      });
    }
    // Enchantment density / threshold / dig / animation / static lord payoffs
    // (Starfield of Nyx, Composer of Spring, Destiny Spinner, Nyxborn Behemoth, Boon of the Spirit Realm, Marina Vendrell, Zur, Eternal Schemer)
    if (
      /\b(?:five or more (?:other )?non-aura enchantments|six or more enchantments|number of enchantments you control|total mana value of noncreature enchantments|put all enchantment cards from among them into your hand|target non-?aura enchantment you control becomes a creature|enchantment creatures you control have)\b/i.test(
        lower,
      )
    ) {
      const onlyEnchCreatures =
        /\benchantment creatures you control have\b/i.test(lower) &&
        !/\btarget non-?aura enchantment you control becomes a creature\b/i.test(lower) &&
        !/\bput all enchantment cards\b/i.test(lower);
      densityPayoffs.push({
        fact,
        event: "enchantment-density-support",
        condition: "Enchantment count, dig, animation, or threshold payoff.",
        match: (c) =>
          hasFrontType(c, "Enchantment") &&
          (!onlyEnchCreatures || hasFrontType(c, "Creature")) &&
          !(/\bnon-?aura\b/i.test(lower) && hasFrontSubtype(c, "Aura")) &&
          !(/\bnoncreature\b/i.test(lower) && hasFrontType(c, "Creature")),
      });
    }
    // Room / door-unlocking & unlocked-door count payoffs (Marina Vendrell, Ghostly Keybearer, Promising Stairs, Misty Salon, Smoky Lounge)
    if (
      /\b(?:lock or unlock a door of target room|unlock a locked door of|unlocked doors? (?:of|among) rooms you control|cast room spells and unlock doors)\b/i.test(
        lower,
      )
    ) {
      densityPayoffs.push({
        fact,
        event: "room-door-synergy",
        condition: "Room door-unlocking or unlocked-door density payoff.",
        match: (c) => c.faces.some((fc) => fc.subtypes.some((s) => s.toLowerCase() === "room")),
      });
    }
    // Saga final-chapter payoff (Narci, Fable Singer, etc.)
    if (/\bfinal chapter ability of a saga you control\b/i.test(lower)) {
      densityPayoffs.push({
        fact,
        event: "saga-chapter-payoff",
        condition: "Saga final chapter payoff.",
        match: (c) => hasFrontSubtype(c, "Saga"),
      });
    }
    // Metalcraft / Artifact threshold (Mox Opal, etc.)
    if (/\bmetalcraft\b|\bthree or more artifacts\b/i.test(lower)) {
      densityPayoffs.push({
        fact,
        event: "artifact-threshold-support",
        condition: "Artifact density enables Metalcraft threshold.",
        match: (c) => hasFrontType(c, "Artifact"),
      });
    }
    // Legendary permanent / legendary creature-or-planeswalker support (Mox Amber, Honor-Worn Shaku, Urza's Ruinous Blast)
    if (
      /\b(?:legendary creatures and planeswalkers you control|tap an untapped legendary permanent you control|only if you control a legendary creature or planeswalker)\b/i.test(
        lower,
      )
    ) {
      const creatureOrPwOnly = /\blegendary creature(?:s)? (?:and|or) planeswalker/i.test(lower);
      densityPayoffs.push({
        fact,
        event: "legendary-density-support",
        condition: "Legendary permanent/commander enables payoff.",
        match: (c) =>
          hasFrontSupertype(c, "Legendary") &&
          (!creatureOrPwOnly || hasFrontType(c, "Creature") || hasFrontType(c, "Planeswalker")),
      });
    }
    // Urza's Tower / Mine / Power-Plant (matches Planar Nexus or Urza lands via effective subtypes!)
    if (/\burza's mine\b.*\burza's power-plant\b/i.test(lower)) {
      densityPayoffs.push({
        fact,
        event: "urzatron-land-type-support",
        condition: "Supplies required Urza land subtypes.",
        match: (c) =>
          hasFrontSubtype(c, "Urza's") ||
          (hasFrontSubtype(c, "Mine") && hasFrontSubtype(c, "Power-Plant")),
      });
    }
    // Land copy -> scaling/big-mana lands (Thespian's Stage, Vesuva, Echoing Deeps)
    if (hasFrontType(fact, "Land") && /\bcopy of (?:target|any) land\b/i.test(lower)) {
      densityPayoffs.push({
        fact,
        event: "copy-high-value-land",
        condition: "Land copier duplicates high-value scaling or utility land.",
        match: (c) =>
          hasFrontType(c, "Land") &&
          /\b(?:for each|number of|urza's|add \{c\}\{c\}\{c\}|gates you control enter untapped)\b/i.test(
            frontOracleText(c),
          ),
      });
    }
  }
  for (const spec of densityPayoffs) {
    const firstAb = entriesByOracle.get(spec.fact.oracleId)?.[0];
    const to = firstAb ? abEnd(firstAb, "instructions/0") : cardTextEnd(spec.fact, "oracleText");
    for (const card of permanentCards) {
      spend();
      if (card.oracleId === spec.fact.oracleId) continue;
      if (spec.match(card)) {
        addRelation({
          family: "count-support",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from: cardEnd(card),
          to,
          objectOracleIds: [card.oracleId],
          conditions: [spec.condition],
          event: spec.event,
        });
      }
    }
  }

  return { controllerEtbTriggers, gyConsumers };
}
