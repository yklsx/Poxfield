import { z } from "zod";
import { type CardFactProfile } from "@/lib/workflow/contracts";
import {
  endpointSchema,
  type ControllerEtbTrigger,
  type IndexedAbility,
  type MechanismEngineContext,
} from "./mechanism-contracts";
import {
  hasFrontType,
  fullOracleText,
  frontOracleText,
  isOwnObjectQuery,
  stripReminder,
  extractTextFilterConstraints,
  cardSatisfiesConstraints,
  isOpponentOnlyTrigger,
  isSelfEtbTrigger,
  extractCounterKind,
  NEGATIVE_OR_EXILE_COUNTERS,
} from "./selector-predicates";
export function detectExtendedSynergyFamilies(
  ctx: MechanismEngineContext,
  controllerEtbTriggers: ControllerEtbTrigger[],
): void {
  const {
    basic,
    effectiveFacts,
    factById,
    planeswalkerCards,
    entries,
    entriesByOracle,
    byOp,
    triggers,
    castHistoryGuardedDefs,
    tokenCreators,
    gyReturnOps,
    addRelation,
    cardEnd,
    abEnd,
    cardTextEnd,
  } = ctx;

  // ---------- 7c. Draw Replacement ----------
  for (const rep of byOp.get("replacement-effect") ?? []) {
    if (!/^If you would draw a card, you may instead\b/i.test(rep.clause.statement)) continue;
    for (const draw of byOp.get("draw") ?? []) {
      addRelation({
        family: "draw-replacement",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(draw.item, `instructions/${draw.clauseIdx}`),
        to: abEnd(rep.item, `instructions/${rep.clauseIdx}`),
        objectOracleIds: [draw.item.fact.oracleId, rep.item.fact.oracleId],
        conditions: [rep.clause.statement],
        event: "would-draw",
      });
    }
  }

  // ---------- 7d. Landfall Supply (excludes self-ETB lands like Temple of Silence / Orzhov Basilica!) ----------
  const landfallTriggers = triggers.filter(({ item, event }) => {
    if (event.kind !== "zone-change" || !/\benters?\b/i.test(event.statement)) return false;
    if (isOpponentOnlyTrigger(item, event) || isSelfEtbTrigger(item, event)) return false;
    const tQueries = item.ability.queries.filter(
      (q) => event.queryKeys.includes(q.queryKey) && isOwnObjectQuery(q),
    );
    return tQueries.some(
      (q) =>
        q.objects?.anyOf.some((b) =>
          b.allOf.some((p) => p.kind === "card-type" && p.value === "Land"),
        ) || /\ba land\b/i.test(`${q.qualifier ?? ""} ${event.statement}`),
    );
  });
  const landRampSupplyOps = [
    ...(byOp.get("additional-land-play") ?? []),
    ...(byOp.get("search") ?? []).filter(
      ({ clause }) =>
        clause.placements?.some((p) => p.to === "battlefield") ||
        /\bland\b.*\bonto the battlefield\b/i.test(clause.statement),
    ),
  ];
  for (const sup of landRampSupplyOps) {
    for (const trig of landfallTriggers) {
      addRelation({
        family: "landfall-supply",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(sup.item, `instructions/${sup.clauseIdx}`),
        to: abEnd(trig.item, `events/${trig.eventIdx}`),
        objectOracleIds: [sup.item.fact.oracleId, trig.item.fact.oracleId],
        conditions: [sup.clause.statement, trig.event.statement],
        event: "land-ramp-supply",
      });
    }
  }

  // ---------- 7e. Counter & Planeswalker Loyalty Synergy (type-matched; excludes proliferate false loops!) ----------
  type CounterProducer = {
    fact: CardFactProfile;
    endpoint: z.infer<typeof endpointSchema>;
    statement: string;
    counterKind: string | null; // null = wildcard (proliferate / double counters)
    isProliferateOrDoubler: boolean;
  };
  const counterProducers: CounterProducer[] = [];
  const cpByKey = new Map<string, CounterProducer>();
  const addCounterProd = (cp: CounterProducer) => {
    const k = `${cp.fact.oracleId}|${cp.endpoint.pointer}|${cp.counterKind ?? "*"}`;
    const prev = cpByKey.get(k);
    if (prev) {
      if (cp.isProliferateOrDoubler) prev.isProliferateOrDoubler = true;
      return;
    }
    cpByKey.set(k, cp);
    counterProducers.push(cp);
  };

  for (const op of byOp.get("put-counter") ?? []) {
    const combined = `${op.clause.statement} ${frontOracleText(op.item.fact)}`;
    const isProlifOrDouble = /\bproliferate\b|\bdouble the number of each kind of counter\b/i.test(
      combined,
    );
    const kind = isProlifOrDouble ? null : extractCounterKind(combined);
    if (kind && NEGATIVE_OR_EXILE_COUNTERS.has(kind)) continue;
    addCounterProd({
      fact: op.item.fact,
      endpoint: abEnd(op.item, `instructions/${op.clauseIdx}`),
      statement: op.clause.statement,
      counterKind: kind,
      isProliferateOrDoubler: isProlifOrDouble,
    });
  }
  for (const fact of effectiveFacts) {
    const textClean = stripReminder(frontOracleText(fact));
    const firstAb = entriesByOracle.get(fact.oracleId)?.[0];
    if (/\bproliferate\b/i.test(textClean)) {
      addCounterProd({
        fact,
        endpoint: firstAb ? abEnd(firstAb, "instructions/0") : cardTextEnd(fact, "oracleText"),
        statement: "Proliferate adds another counter of each kind already on chosen permanents.",
        counterKind: null,
        isProliferateOrDoubler: true,
      });
    }
    if (/\bdouble the number of each kind of counter\b/i.test(textClean)) {
      addCounterProd({
        fact,
        endpoint: firstAb ? abEnd(firstAb, "instructions/0") : cardTextEnd(fact, "oracleText"),
        statement: "Doubles each kind of counter on target permanents.",
        counterKind: null,
        isProliferateOrDoubler: true,
      });
    }
    if (
      /\b(?:each planeswalker you control enters with an additional loyalty counter|put a loyalty counter on (?:another |each )?(?:target )?(?:planeswalker|commander))\b/i.test(
        textClean,
      )
    ) {
      addCounterProd({
        fact,
        endpoint: firstAb ? abEnd(firstAb, "instructions/0") : cardTextEnd(fact, "oracleText"),
        statement: "Adds loyalty counter(s) to planeswalkers.",
        counterKind: "loyalty",
        isProliferateOrDoubler: false,
      });
    }
  }

  // Only genuine "when a counter is placed / when you proliferate / modified" triggers — NEVER "when deals combat damage, proliferate"!
  const counterTriggerPayoffs = triggers.filter(({ event }) =>
    /\bwhenever\b[^.]*(?:\bcounter\b[^.]*\b(?:put|placed)\b|\byou\s+proliferate\b|\bmodified\b)/i.test(
      event.statement,
    ),
  );
  const counterCostPayoffs = entries
    .filter((e) => (e.ability.costs ?? []).some((c) => /counter/i.test(c.kind)))
    .map((e) => ({
      item: e,
      counterKind: extractCounterKind(frontOracleText(e.fact)),
    }))
    .filter((c) => !c.counterKind || !NEGATIVE_OR_EXILE_COUNTERS.has(c.counterKind));

  const counterKindsCompatible = (
    prodKind: string | null,
    consumerKind: string | null,
  ): boolean => {
    if (prodKind === null) return true; // Proliferate / counter doubler works on any positive counter!
    if (consumerKind === null) return true;
    return prodKind === consumerKind;
  };

  for (const prod of counterProducers) {
    for (const trig of counterTriggerPayoffs) {
      const trigKind = extractCounterKind(
        `${trig.event.statement} ${frontOracleText(trig.item.fact)}`,
      );
      if (!counterKindsCompatible(prod.counterKind, trigKind)) continue;
      addRelation({
        family: "counter-synergy",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: prod.endpoint,
        to: abEnd(trig.item, `events/${trig.eventIdx}`),
        objectOracleIds: [prod.fact.oracleId, trig.item.fact.oracleId],
        conditions: [prod.statement, trig.event.statement],
        event: "counter-placed",
      });
    }
    for (const consumer of counterCostPayoffs) {
      if (!counterKindsCompatible(prod.counterKind, consumer.counterKind)) continue;
      // Skip self-only counter producers (e.g. Dethrone: "put a +1/+1 counter on this creature") when matching another card's counter-removal cost!
      const prodTextClean = stripReminder(`${prod.statement} ${frontOracleText(prod.fact)}`);
      const isSelfOnlyCounterProd =
        !prod.isProliferateOrDoubler &&
        prod.fact.oracleId !== consumer.item.fact.oracleId &&
        /\b(?:dethrone|on\s+(?:this\s+(?:creature|permanent|artifact|enchantment)|it|~))\b/i.test(
          prodTextClean,
        ) &&
        !/\b(?:target|another|each|any\s+number\s+of)\s+(?:other\s+)?(?:creature|permanent)/i.test(
          prodTextClean,
        );
      if (isSelfOnlyCounterProd) continue;
      addRelation({
        family: "counter-synergy",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: prod.endpoint,
        to: abEnd(consumer.item, "costs/0"),
        objectOracleIds: [prod.fact.oracleId, consumer.item.fact.oracleId],
        conditions: [
          prod.statement,
          `Compatible ${consumer.counterKind ?? "counter"} resource fuels activation.`,
        ],
        event: "counter-resource",
      });
    }
    // Proliferate / counter doublers / loyalty providers -> Planeswalkers!
    if (prod.isProliferateOrDoubler || prod.counterKind === "loyalty") {
      for (const pw of planeswalkerCards) {
        if (pw.oracleId === prod.fact.oracleId) continue;
        addRelation({
          family: "counter-synergy",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from: prod.endpoint,
          to: cardEnd(pw),
          objectOracleIds: [prod.fact.oracleId, pw.oracleId],
          conditions: [
            prod.statement,
            "Increases planeswalker loyalty toward ultimates/extra activations.",
          ],
          event: "planeswalker-loyalty-support",
        });
      }
    }
  }

  // ---------- 7f. Draw-or-Life Payoffs ----------
  const drawTriggers = triggers.filter(
    ({ item, event }) =>
      !isOpponentOnlyTrigger(item, event) &&
      /\bwhenever (?:you|a player) draws?\b|\bdraw your second card\b/i.test(event.statement),
  );
  for (const draw of byOp.get("draw") ?? []) {
    for (const trig of drawTriggers) {
      addRelation({
        family: "draw-or-life-payoff",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(draw.item, `instructions/${draw.clauseIdx}`),
        to: abEnd(trig.item, `events/${trig.eventIdx}`),
        objectOracleIds: [draw.item.fact.oracleId, trig.item.fact.oracleId],
        conditions: [draw.clause.statement, trig.event.statement],
        event: "draw-payoff",
      });
    }
  }

  const lifePayTriggers = triggers.filter(
    ({ item, event }) =>
      !isOpponentOnlyTrigger(item, event) &&
      /\bwhenever you (?:gain|lose|pay) life\b/i.test(event.statement),
  );
  const lifeSources = [
    ...(byOp.get("gain-life") ?? []),
    ...(byOp.get("lose-life") ?? []),
    ...(byOp.get("pay-life") ?? []),
  ];
  const lifeSourceAffectsController = (src: (typeof lifeSources)[number]): boolean => {
    const stmt = stripReminder(src.clause.statement);
    if (
      /\b(?:each\s+opponent|an\s+opponent|target\s+opponent|defending\s+player|that\s+player|its\s+controller)\s+(?:loses?|gains?|pays?)\b/i.test(
        stmt,
      ) &&
      !/\byou\s+(?:lose|gain|pay)\b|\beach\s+player\b/i.test(stmt)
    ) {
      return false;
    }
    const pQueries = src.item.ability.queries.filter(
      (q) => src.clause.queryKeys.includes(q.queryKey) && q.kind === "players",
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
    return true;
  };
  const isNegativeControllerTrigger = (item: IndexedAbility): boolean => {
    const insts = item.ability.instructions;
    if (insts.length === 0) return false;
    const hasPositiveReward = insts.some((ins) =>
      [
        "draw",
        "add-mana",
        "create-token",
        "search",
        "gain-life",
        "put-counter",
        "copy-spell",
        "copy-token",
      ].includes(ins.operation),
    );
    if (hasPositiveReward) return false;
    return insts.some(
      (ins) =>
        ins.operation === "lose-game" ||
        /\byou\s+lose\s+the\s+game\b/i.test(ins.statement) ||
        (ins.operation === "discard" && !/\bopponent\b/i.test(ins.statement)) ||
        (ins.operation === "sacrifice" && !/\bopponent\b/i.test(ins.statement)),
    );
  };
  for (const src of lifeSources) {
    if (!lifeSourceAffectsController(src)) continue;
    const srcIsGain = src.clause.operation === "gain-life";
    const srcIsLose = src.clause.operation === "lose-life" || src.clause.operation === "pay-life";
    for (const trig of lifePayTriggers) {
      const trigIsGain = /\bgain\s+life\b/i.test(trig.event.statement);
      const trigIsLose = /\b(?:lose|pay)\s+life\b/i.test(trig.event.statement);
      if (!((srcIsGain && trigIsGain) || (srcIsLose && trigIsLose))) continue;
      if (isNegativeControllerTrigger(trig.item)) {
        addRelation({
          family: "stax-self-conflict",
          polarity: "anti-synergy",
          reliabilityTier: "contested",
          from: abEnd(src.item, `instructions/${src.clauseIdx}`),
          to: abEnd(trig.item, `events/${trig.eventIdx}`),
          objectOracleIds: [src.item.fact.oracleId, trig.item.fact.oracleId],
          conditions: [src.clause.statement, trig.event.statement],
          event: "self-pain-downside-trigger",
        });
      } else {
        addRelation({
          family: "draw-or-life-payoff",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from: abEnd(src.item, `instructions/${src.clauseIdx}`),
          to: abEnd(trig.item, `events/${trig.eventIdx}`),
          objectOracleIds: [src.item.fact.oracleId, trig.item.fact.oracleId],
          conditions: [src.clause.statement, trig.event.statement],
          event: "life-payoff",
        });
      }
    }
  }

  // ---------- 7g. Cost-Reduction Synergy (reducer is the hub `to`, discounted spell is the supported `from`) ----------
  for (const red of basic.capabilityFeatures.costReductions) {
    const redFact = factById.get(red.oracleId);
    if (!redFact) continue;
    for (const targetOracleId of red.matchingOracleIds) {
      const targetFact = factById.get(targetOracleId);
      if (!targetFact) continue;
      addRelation({
        family: "cost-reduction-synergy",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from: cardEnd(targetFact),
        to: {
          oracleId: redFact.oracleId,
          definitionId: null,
          pointer: "/abilities/cost-reduction",
        },
        objectOracleIds: [targetFact.oracleId],
        conditions: [red.statement],
        event: "cost-reduction",
      });
    }
  }

  // ---------- 7h. NEW: Flicker / Self-Bounce -> ETB Payoffs, Planeswalker Reset & Landfall ----------
  for (const fact of effectiveFacts) {
    const textClean = stripReminder(frontOracleText(fact));
    const firstAb = entriesByOracle.get(fact.oracleId)?.[0];
    const from = firstAb ? abEnd(firstAb, "instructions/0") : cardTextEnd(fact, "oracleText");

    // Flicker / Blink own permanents (Felidar Guardian, Oath of Teferi, Semester's End, etc.)
    const flickerMatch =
      /\bexile\s+([^.;]*?you\s+control)[^.;]*\.\s*(?:return|at the beginning of the next end step,\s*return)\b|\bexile\s+([^.;]*?you\s+control)[^.;]*then\s+return\b/i.exec(
        textClean,
      );
    if (flickerMatch) {
      const targetPhrase = flickerMatch[1] ?? flickerMatch[2] ?? "permanent";
      const constraints = extractTextFilterConstraints(targetPhrase);
      // Link to permanents with ETB triggers (self-ETB or broad ETB) and Planeswalkers!
      for (const etb of controllerEtbTriggers) {
        if (etb.item.fact.oracleId === fact.oracleId) continue;
        if (!cardSatisfiesConstraints(etb.item.fact, constraints)) continue;
        addRelation({
          family: "flicker-etb-synergy",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from,
          to: abEnd(etb.item, `events/${etb.eventIdx}`),
          objectOracleIds: [fact.oracleId, etb.item.fact.oracleId],
          conditions: ["Flicker/blink re-triggers permanent ETB ability."],
          event: "flicker-etb-retrigger",
        });
      }
      for (const pw of planeswalkerCards) {
        if (pw.oracleId === fact.oracleId) continue;
        if (!cardSatisfiesConstraints(pw, constraints)) continue;
        addRelation({
          family: "flicker-etb-synergy",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from,
          to: cardEnd(pw),
          objectOracleIds: [fact.oracleId, pw.oracleId],
          conditions: [
            "Flicker/blink resets planeswalker loyalty and enables a second loyalty activation.",
          ],
          event: "flicker-planeswalker-reset",
        });
      }
    }

    // Bounce lands / self-bounce land (Selesnya Sanctuary, Golgari Rot Farm, Orzhov Basilica, Maze's End) -> Landfall triggers
    if (
      hasFrontType(fact, "Land") &&
      /\breturn\s+(?:a\s+land\s+you\s+control|this\s+land)\s+to\s+its\s+owner['’]s\s+hand\b/i.test(
        textClean,
      )
    ) {
      for (const lf of landfallTriggers) {
        if (lf.item.fact.oracleId === fact.oracleId) continue;
        addRelation({
          family: "landfall-supply",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from,
          to: abEnd(lf.item, `events/${lf.eventIdx}`),
          objectOracleIds: [fact.oracleId, lf.item.fact.oracleId],
          conditions: ["Land bounce re-supplies guaranteed land drops for Landfall."],
          event: "bounce-landfall-retrigger",
        });
      }
    }
  }

  // ---------- 7i. NEW: Trigger / Activation / Non-Cast-ETB Multipliers ----------
  for (const fact of effectiveFacts) {
    const textClean = stripReminder(frontOracleText(fact));
    const firstAb = entriesByOracle.get(fact.oracleId)?.[0];
    const from = firstAb ? abEnd(firstAb, "instructions/0") : cardTextEnd(fact, "oracleText");

    // 1. Panharmonicon-class ETB trigger doublers (Elesh Norn MoM, Starfield Vocalist, etc.)
    if (
      /\bif\s+a\s+(?:permanent|creature|artifact|enchantment)\s+entering\b[^.]*\btriggers?\s+an\s+additional\s+time\b/i.test(
        textClean,
      )
    ) {
      for (const etb of controllerEtbTriggers) {
        if (etb.item.fact.oracleId === fact.oracleId) continue;
        addRelation({
          family: "trigger-or-activation-multiplier",
          polarity: "synergy",
          reliabilityTier: "unconditional",
          from,
          to: abEnd(etb.item, `events/${etb.eventIdx}`),
          objectOracleIds: [fact.oracleId, etb.item.fact.oracleId],
          conditions: ["Doubles permanent ETB triggered ability."],
          event: "etb-trigger-doubler",
        });
      }
    }

    // 2. Non-cast & graveyard-entry creature ETB copiers (Preston, the Vanisher; Twilight Diviner) -> Reanimation & Flicker!
    const isNonCastEtbCopier =
      /\bwhenever\b[^.]*\benters\b[^.]*\bif it wasn't cast\b[^.]*\bcreate a token\b/i.test(
        textClean,
      );
    const isGraveyardEtbCopier =
      /\bwhenever\b[^.]*\benters?\b[^.]*\bfrom\s+a\s+graveyard\b[^.]*\bcreate\s+a\s+token\s+that['’]s\s+a\s+copy\b/i.test(
        textClean,
      );
    if (isNonCastEtbCopier || isGraveyardEtbCopier) {
      for (const reanim of gyReturnOps) {
        if (reanim.item.fact.oracleId === fact.oracleId) continue;
        if (!/\b(?:to|onto) the battlefield\b/i.test(reanim.clause.statement)) continue;
        addRelation({
          family: "trigger-or-activation-multiplier",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from: abEnd(reanim.item, `instructions/${reanim.clauseIdx}`),
          to: from,
          objectOracleIds: [reanim.item.fact.oracleId, fact.oracleId],
          conditions: [
            isGraveyardEtbCopier
              ? "Reanimation puts creature from graveyard to battlefield, triggering graveyard-entry copier."
              : "Reanimation puts creature onto battlefield without casting, triggering non-cast ETB copier.",
          ],
          event: "reanimate-noncast-copy",
        });
      }
      if (isNonCastEtbCopier) {
        for (const blinker of effectiveFacts) {
          if (blinker.oracleId === fact.oracleId) continue;
          if (
            /\bexile\s+[^.;]*you\s+control[^.;]*(?:then\s+return|return\s+(?:it|each|that))/i.test(
              stripReminder(frontOracleText(blinker)),
            )
          ) {
            const bAb = entriesByOracle.get(blinker.oracleId)?.[0];
            addRelation({
              family: "trigger-or-activation-multiplier",
              polarity: "synergy",
              reliabilityTier: "conditional",
              from: bAb ? abEnd(bAb, "instructions/0") : cardTextEnd(blinker, "oracleText"),
              to: from,
              objectOracleIds: [blinker.oracleId, fact.oracleId],
              conditions: [
                "Blink returns creature without casting, triggering non-cast ETB copier.",
              ],
              event: "blink-noncast-copy",
            });
          }
        }
      }
    }

    // 3. Extra loyalty activation / loyalty ability copy (Oath of Teferi, The Chain Veil, Repeated Reverberation, Jaya's Phoenix, Leori)
    const loyaltyMultRx =
      /\b(?:activate (?:the )?loyalty abilities of planeswalkers you control twice|activate (?:one of its|a) loyalty abilit(?:y|ies)[^.]*(?:additional time|as though none of its loyalty abilities have been activated)|copy (?:the next |that )?(?:spell or )?loyalty ability|whenever you activate an ability of a planeswalker[^.]*copy that ability)\b/i;
    if (loyaltyMultRx.test(textClean)) {
      const cardAbs = entriesByOracle.get(fact.oracleId) ?? [];
      const matchingAb = cardAbs.find((ab) => {
        const abText = [
          ...(ab.ability.events ?? []).map((e) => e.statement),
          ...ab.ability.instructions.map((ins) => ins.statement),
        ].join(" ");
        return loyaltyMultRx.test(stripReminder(abText));
      });
      const multFrom = matchingAb ? abEnd(matchingAb, "instructions/0") : from;
      const isStaticUnconditional =
        matchingAb?.ability.kind === "static" ||
        /\byou may activate the loyalty abilities of planeswalkers you control twice each turn\b/i.test(
          textClean,
        );
      for (const pw of planeswalkerCards) {
        if (pw.oracleId === fact.oracleId) continue;
        addRelation({
          family: "trigger-or-activation-multiplier",
          polarity: "synergy",
          reliabilityTier: isStaticUnconditional ? "unconditional" : "conditional",
          from: multFrom,
          to: cardEnd(pw),
          objectOracleIds: [fact.oracleId, pw.oracleId],
          conditions: ["Multiplies or copies planeswalker loyalty ability activations."],
          event: "loyalty-activation-multiplier",
        });
      }
    }
  }

  // ---------- 7j. NEW: Opponent-Action Active Enablers (Forced Draw -> Punisher/Narset; Forced Search -> Opposition Agent) ----------
  const forcedOppDrawSources = effectiveFacts.filter((f) => {
    const t = stripReminder(frontOracleText(f));
    return /\b(?:each player draws|you and target opponent each draw|two target players each draw|target opponent may draw)\b/i.test(
      t,
    );
  });
  const oppDrawPunishers = effectiveFacts.filter((f) => {
    const t = stripReminder(frontOracleText(f));
    return /\bwhenever an opponent draws\b|\beach opponent can't draw more than one card each turn\b/i.test(
      t,
    );
  });
  for (const src of forcedOppDrawSources) {
    const srcAb = entriesByOracle.get(src.oracleId)?.[0];
    const from = srcAb ? abEnd(srcAb, "instructions/0") : cardTextEnd(src, "oracleText");
    for (const pay of oppDrawPunishers) {
      if (src.oracleId === pay.oracleId) continue;
      const payAb = entriesByOracle.get(pay.oracleId)?.[0];
      addRelation({
        family: "opponent-action-enabler",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from,
        to: payAb ? abEnd(payAb, "events/0") : cardTextEnd(pay, "oracleText"),
        objectOracleIds: [src.oracleId, pay.oracleId],
        conditions: [
          "Controller-initiated opponent draw triggers opponent-draw payoff or becomes asymmetric under draw lock.",
        ],
        event: "forced-opponent-draw-payoff",
      });
    }
  }

  const oppSearchSources = effectiveFacts.filter((f) => {
    const t = stripReminder(frontOracleText(f));
    return /\b(?:each of them searches their library|its controller may search their library|target opponent gains control of this artifact)\b/i.test(
      t,
    );
  });
  const oppSearchPunishers = effectiveFacts.filter((f) => {
    const t = stripReminder(frontOracleText(f));
    return /\bcontrol your opponents while they're searching their libraries\b|\bwhenever one or more lands enter under an opponent's control without being played\b/i.test(
      t,
    );
  });
  for (const src of oppSearchSources) {
    const srcAb = entriesByOracle.get(src.oracleId)?.[0];
    const from = srcAb ? abEnd(srcAb, "instructions/0") : cardTextEnd(src, "oracleText");
    for (const pay of oppSearchPunishers) {
      if (src.oracleId === pay.oracleId) continue;
      const payAb = entriesByOracle.get(pay.oracleId)?.[0];
      addRelation({
        family: "opponent-action-enabler",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from,
        to: payAb ? abEnd(payAb, "instructions/0") : cardTextEnd(pay, "oracleText"),
        objectOracleIds: [src.oracleId, pay.oracleId],
        conditions: [
          "Opponent library search enables search-hijack or non-play landfall punishment.",
        ],
        event: "opponent-search-punisher",
      });
    }
  }

  // ---------- 7k. NEW: Flash-Window & Top-of-Library Synergy ----------
  const flashGrantSources = effectiveFacts.filter((f) =>
    /\byou may cast (?:noncreature )?spells (?:this turn )?as though they had flash\b/i.test(
      stripReminder(frontOracleText(f)),
    ),
  );
  const endStepBurstPayoffs = effectiveFacts.filter((f) => {
    const t = stripReminder(frontOracleText(f));
    return /\bput that card into your hand at the beginning of your next end step\b|\bat the beginning of that turn's end step, you lose the game\b/i.test(
      t,
    );
  });
  for (const fl of flashGrantSources) {
    const flAb = entriesByOracle.get(fl.oracleId)?.[0];
    const from = flAb ? abEnd(flAb, "instructions/0") : cardTextEnd(fl, "oracleText");
    for (const burst of endStepBurstPayoffs) {
      if (fl.oracleId === burst.oracleId) continue;
      const bAb = entriesByOracle.get(burst.oracleId)?.[0];
      addRelation({
        family: "flash-or-topdeck-synergy",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from,
        to: bAb ? abEnd(bAb, "instructions/0") : cardTextEnd(burst, "oracleText"),
        objectOracleIds: [fl.oracleId, burst.oracleId],
        conditions: [
          "Flash window lets you win at instant speed during end step before discard/loss trigger.",
        ],
        event: "flash-endstep-window",
      });
    }
  }

  const topDeckTutors = effectiveFacts.filter((f) =>
    /\bsearch your library for [^.]*put (?:that card|it) on top\b/i.test(
      stripReminder(frontOracleText(f)),
    ),
  );
  const instantDrawEngines = effectiveFacts.filter((f) => {
    if (hasFrontType(f, "Land")) return false;
    // Check each line/sentence independently so separate abilities (e.g. Vexing Bauble's cast-counter + sac-to-draw)
    // NEVER cross-match `whenever a player ... draw a card`.
    const lines = frontOracleText(f)
      .split(/\r?\n/)
      .map((line) => stripReminder(line))
      .filter(Boolean);
    return lines.some((t) => {
      if (
        /\bwhenever\s+an\s+opponent\b/i.test(t) &&
        !/\bwhenever\s+you\b|\bpostcombat\s+main\s+phase\b/i.test(t)
      )
        return false;
      return /\b(?:whenever (?:you|a player) [^.\n]*\bdraw a card|postcombat main phases[^.\n]*draw x cards|reveal the top card of your library and put that card into your hand)\b/i.test(
        t,
      );
    });
  });
  for (const tut of topDeckTutors) {
    const tAb = entriesByOracle.get(tut.oracleId)?.[0];
    const from = tAb ? abEnd(tAb, "instructions/0") : cardTextEnd(tut, "oracleText");
    for (const eng of instantDrawEngines) {
      if (tut.oracleId === eng.oracleId) continue;
      const eAb = entriesByOracle.get(eng.oracleId)?.[0];
      addRelation({
        family: "flash-or-topdeck-synergy",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from,
        to: eAb ? abEnd(eAb, "instructions/0") : cardTextEnd(eng, "oracleText"),
        objectOracleIds: [tut.oracleId, eng.oracleId],
        conditions: [
          "Top-of-library tutor pairs with immediate draw engine to access the tutored card same turn.",
        ],
        event: "topdeck-tutor-to-draw",
      });
    }
  }

  const playFromTopEngines = effectiveFacts.filter((f) =>
    /\bplay lands from the top of your library\b|\bcast spells from the top of your library\b/i.test(
      stripReminder(frontOracleText(f)),
    ),
  );
  const topManipulators = effectiveFacts.filter((f) => {
    const t = stripReminder(frontOracleText(f));
    return /\bscry\s+\d+\b|\bsurveil\s+\d+\b|\bif you would draw a card, you may instead choose land or nonland\b/i.test(
      t,
    );
  });
  for (const man of topManipulators) {
    const mAb = entriesByOracle.get(man.oracleId)?.[0];
    const from = mAb ? abEnd(mAb, "instructions/0") : cardTextEnd(man, "oracleText");
    for (const pft of playFromTopEngines) {
      if (man.oracleId === pft.oracleId) continue;
      const pAb = entriesByOracle.get(pft.oracleId)?.[0];
      addRelation({
        family: "flash-or-topdeck-synergy",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from,
        to: pAb ? abEnd(pAb, "instructions/0") : cardTextEnd(pft, "oracleText"),
        objectOracleIds: [man.oracleId, pft.oracleId],
        conditions: ["Top-deck filtering clears unwanted top cards for play-from-top engine."],
        event: "topdeck-filter-synergy",
      });
    }
  }

  // ---------- 7l. Scry / Surveil Trigger Payoffs (Elminster, Denzilore Fatehold, Planetarium of Wan Shi Tong, etc.) ----------
  const scryTriggers = effectiveFacts.filter((f) =>
    /\bwhenever\s+you\s+scry\b/i.test(stripReminder(fullOracleText(f))),
  );
  const surveilTriggers = effectiveFacts.filter((f) =>
    /\bwhenever\s+you\s+(?:scry\s+or\s+)?surveil\b/i.test(stripReminder(fullOracleText(f))),
  );
  const scryEnablers = effectiveFacts.filter((f) =>
    /\bscry\s+\d+\b/i.test(stripReminder(fullOracleText(f))),
  );
  const surveilEnablers = effectiveFacts.filter((f) =>
    /\bsurveil\s+\d+\b/i.test(stripReminder(fullOracleText(f))),
  );
  for (const pay of scryTriggers) {
    const pAb = entriesByOracle.get(pay.oracleId)?.[0];
    const to = pAb ? abEnd(pAb, "events/0") : cardTextEnd(pay, "oracleText");
    for (const en of scryEnablers) {
      if (en.oracleId === pay.oracleId) continue;
      const eAb = entriesByOracle.get(en.oracleId)?.[0];
      addRelation({
        family: "flash-or-topdeck-synergy",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from: eAb ? abEnd(eAb, "instructions/0") : cardTextEnd(en, "oracleText"),
        to,
        objectOracleIds: [en.oracleId, pay.oracleId],
        conditions: ["Scry enabler directly triggers scry payoff engine."],
        event: "scry-trigger-synergy",
      });
    }
  }
  for (const pay of surveilTriggers) {
    const pAb = entriesByOracle.get(pay.oracleId)?.[0];
    const to = pAb ? abEnd(pAb, "events/0") : cardTextEnd(pay, "oracleText");
    for (const en of surveilEnablers) {
      if (en.oracleId === pay.oracleId) continue;
      const eAb = entriesByOracle.get(en.oracleId)?.[0];
      addRelation({
        family: "flash-or-topdeck-synergy",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from: eAb ? abEnd(eAb, "instructions/0") : cardTextEnd(en, "oracleText"),
        to,
        objectOracleIds: [en.oracleId, pay.oracleId],
        conditions: ["Surveil enabler directly triggers surveil payoff engine."],
        event: "surveil-trigger-synergy",
      });
    }
  }

  // ---------- 7m. High-MV Topdeck Payoffs (Elminster -3, Yuriko, Jace Mirror Mage) + Hand-to-Top Stackers + High-MV Spells ----------
  const topdeckMvPayoffs = effectiveFacts.filter((f) => {
    const t = stripReminder(fullOracleText(f));
    return (
      /\b(?:exile|reveal)\s+the\s+top\s+card\s+of\s+your\s+library\b/i.test(t) &&
      /\bmana\s+value\b/i.test(t)
    );
  });
  if (topdeckMvPayoffs.length > 0) {
    const handToTopStackers = effectiveFacts.filter((f) => {
      const t = stripReminder(fullOracleText(f));
      return (
        /\bput\s+[^.\n]*on\s+top\s+of\s+your\s+library\b/i.test(t) ||
        /\bscry\s+(?:[2-9]|\d{2,})\b/i.test(t)
      );
    });
    const highMvFodder = effectiveFacts.filter((f) => !hasFrontType(f, "Land") && f.manaValue >= 7);
    for (const pay of topdeckMvPayoffs) {
      const pAb = entriesByOracle.get(pay.oracleId)?.[0];
      const to = pAb ? abEnd(pAb, "instructions/0") : cardTextEnd(pay, "oracleText");
      for (const stacker of handToTopStackers) {
        if (stacker.oracleId === pay.oracleId) continue;
        const sAb = entriesByOracle.get(stacker.oracleId)?.[0];
        addRelation({
          family: "flash-or-topdeck-synergy",
          polarity: "synergy",
          reliabilityTier: "unconditional",
          from: sAb ? abEnd(sAb, "instructions/0") : cardTextEnd(stacker, "oracleText"),
          to,
          objectOracleIds: [stacker.oracleId, pay.oracleId],
          conditions: [
            "Topdeck manipulation places high-mana-value cards on top for topdeck-MV payoff.",
          ],
          event: "topdeck-mv-setup",
        });
      }
      for (const big of highMvFodder) {
        if (big.oracleId === pay.oracleId) continue;
        addRelation({
          family: "flash-or-topdeck-synergy",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from: cardEnd(big),
          to,
          objectOracleIds: [big.oracleId, pay.oracleId],
          conditions: [`High mana value (MV ${big.manaValue}) maximizes topdeck-MV payoff output.`],
          event: "high-mv-topdeck-payoff",
        });
      }
    }
  }

  // ---------- 7n. Tap-Pinger + Deathtouch + Non-Mana Creature Tap Untappers + Experience Counters ----------
  const tapPingers = effectiveFacts.filter((f) => {
    const t = stripReminder(frontOracleText(f));
    return (
      hasFrontType(f, "Creature") &&
      /\{T\}[^:\n]*:\s*[^.\n]*deals?\s+\d+\s+damage\s+to\s+target\s+(?:creature|any\s+target)/i.test(
        t,
      )
    );
  });
  if (tapPingers.length > 0) {
    const deathtouchGranters = effectiveFacts.filter((f) => {
      const t = stripReminder(frontOracleText(f));
      return /\b(?:equipped\s+creature|enchanted\s+creature|commanders?\s+you\s+control|creatures?\s+you\s+control|assassins?[^.\n]*you\s+control|target\s+creature)\b[^.\n]*\b(?:has|have|gains?)\b[^.\n]*\bdeathtouch\b|\bdeathtouch\s+counter\b/i.test(
        t,
      );
    });
    const creatureUntappers = effectiveFacts.filter((f) => {
      const t = stripReminder(fullOracleText(f));
      return (
        /\buntap\s+(?:all\s+|each\s+|a\s+|equipped\s+|this\s+)?creatures?(?:\s+you\s+control)?\b/i.test(
          t,
        ) &&
        /\beach\s+(?:other\s+player['’]s|opponent['’]s)\s+(?:untap\s+step|upkeep)|each\s+combat|whenever\s+a\s+creature\s+dies,\s*untap\b/i.test(
          t,
        )
      );
    });
    for (const pinger of tapPingers) {
      const pAb = entriesByOracle.get(pinger.oracleId)?.[0];
      const to = pAb ? abEnd(pAb, "instructions/0") : cardTextEnd(pinger, "oracleText");
      for (const dt of deathtouchGranters) {
        if (dt.oracleId === pinger.oracleId) continue;
        const dAb = entriesByOracle.get(dt.oracleId)?.[0];
        addRelation({
          family: "trigger-or-activation-multiplier",
          polarity: "synergy",
          reliabilityTier: "unconditional",
          from: dAb ? abEnd(dAb, "instructions/0") : cardTextEnd(dt, "oracleText"),
          to,
          objectOracleIds: [dt.oracleId, pinger.oracleId],
          conditions: ["Deathtouch turns repeatable tap-ping damage into lethal creature removal."],
          event: "deathtouch-pinger-synergy",
        });
      }
      for (const unt of creatureUntappers) {
        if (unt.oracleId === pinger.oracleId) continue;
        const uAb = entriesByOracle.get(unt.oracleId)?.[0];
        addRelation({
          family: "trigger-or-activation-multiplier",
          polarity: "synergy",
          reliabilityTier: "unconditional",
          from: uAb ? abEnd(uAb, "instructions/0") : cardTextEnd(unt, "oracleText"),
          to,
          objectOracleIds: [unt.oracleId, pinger.oracleId],
          conditions: [
            "Repeatable creature untap multiplies tap-ability activations across turns.",
          ],
          event: "untap-activated-ability",
        });
      }
    }
  }
  const expProducers = effectiveFacts.filter((f) =>
    /\byou\s+get\s+(?:an?|one|\d+)\s+experience\s+counters?\b/i.test(
      stripReminder(fullOracleText(f)),
    ),
  );
  const expPayoffs = effectiveFacts.filter((f) =>
    /\bfor\s+each\s+experience\s+counter\s+you\s+have\b/i.test(stripReminder(fullOracleText(f))),
  );
  for (const prod of expProducers) {
    const pAb = entriesByOracle.get(prod.oracleId)?.[0];
    const from = pAb ? abEnd(pAb, "instructions/0") : cardTextEnd(prod, "oracleText");
    for (const pay of expPayoffs) {
      if (prod.oracleId === pay.oracleId) continue;
      const yAb = entriesByOracle.get(pay.oracleId)?.[0];
      addRelation({
        family: "counter-synergy",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from,
        to: yAb ? abEnd(yAb, "instructions/0") : cardTextEnd(pay, "oracleText"),
        objectOracleIds: [prod.oracleId, pay.oracleId],
        conditions: ["Shared player experience counters scale payoff across cards."],
        event: "experience-counter-synergy",
      });
    }
  }

  // ---------- 7o. Dungeon / Venture / Initiative + Non-Token Clones ("enter as a copy") -> ETB Creatures ----------
  const dungeonAdvancers = effectiveFacts.filter((f) =>
    /\b(?:venture\s+into\s+the\s+dungeon|take\s+the\s+initiative)\b/i.test(
      stripReminder(fullOracleText(f)),
    ),
  );
  const dungeonPayoffs = effectiveFacts.filter((f) =>
    /\b(?:whenever\s+you\s+complete\s+a\s+dungeon|if\s+you['’]ve\s+completed\s+a\s+dungeon|as\s+long\s+as\s+you['’]ve\s+completed\s+a\s+dungeon)\b/i.test(
      stripReminder(fullOracleText(f)),
    ),
  );
  for (const adv of dungeonAdvancers) {
    const aAb = entriesByOracle.get(adv.oracleId)?.[0];
    const from = aAb ? abEnd(aAb, "instructions/0") : cardTextEnd(adv, "oracleText");
    for (const pay of dungeonPayoffs) {
      if (adv.oracleId === pay.oracleId) continue;
      const pAb = entriesByOracle.get(pay.oracleId)?.[0];
      addRelation({
        family: "trigger-or-activation-multiplier",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from,
        to: pAb ? abEnd(pAb, "instructions/0") : cardTextEnd(pay, "oracleText"),
        objectOracleIds: [adv.oracleId, pay.oracleId],
        conditions: ["Venture / Initiative rooms advance dungeon completion for dungeon payoff."],
        event: "dungeon-completion-synergy",
      });
    }
  }
  const cloneCreatures = effectiveFacts.filter((f) => {
    const t = stripReminder(frontOracleText(f));
    return (
      hasFrontType(f, "Creature") &&
      /\benter(?:s)?\s+(?:the\s+battlefield\s+)?as\s+a\s+copy\s+of\b/i.test(t)
    );
  });
  if (cloneCreatures.length > 0) {
    const highValueEtbCreatures = new Set<string>();
    for (const etb of controllerEtbTriggers) {
      if (hasFrontType(etb.item.fact, "Creature") && !hasFrontType(etb.item.fact, "Land")) {
        highValueEtbCreatures.add(etb.item.fact.oracleId);
      }
    }
    for (const clone of cloneCreatures) {
      const cAb = entriesByOracle.get(clone.oracleId)?.[0];
      const from = cAb ? abEnd(cAb, "instructions/0") : cardTextEnd(clone, "oracleText");
      for (const etb of controllerEtbTriggers) {
        if (!highValueEtbCreatures.has(etb.item.fact.oracleId)) continue;
        if (etb.item.fact.oracleId === clone.oracleId) continue;
        if (castHistoryGuardedDefs.has(etb.item.definitionId)) continue;
        // Skip Legendary self-ETB creatures unless clone bypasses legend rule ("except its name is...").
        const isLeg = etb.item.fact.faces[0]?.supertypes.includes("Legendary") ?? false;
        const bypassesLegend =
          /\bexcept\s+(?:its|his|her)\s+name\s+is\b|\bisn['’]t\s+legendary\b/i.test(
            stripReminder(frontOracleText(clone)),
          );
        if (isLeg && !bypassesLegend && !etb.isSelf) continue;
        addRelation({
          family: "copy-enter",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from,
          to: abEnd(etb.item, `events/${etb.eventIdx}`),
          objectOracleIds: [etb.item.fact.oracleId],
          conditions: [
            "Clone entering as a copy of ETB creature duplicates its enter-the-battlefield trigger.",
          ],
          event: "clone-copy-etb",
        });
      }
    }
  }

  // ---------- 7p. Token & Flying Anthems / Protection / Token-Count Payoffs ----------
  const tokenAnthemOrPayoffs = effectiveFacts.filter((f) => {
    const t = stripReminder(fullOracleText(f));
    return (
      !hasFrontType(f, "Instant") &&
      !hasFrontType(f, "Sorcery") &&
      (/\b(?:creature\s+)?tokens?\s+you\s+control\s+(?:get\s+\+|have\s+)/i.test(t) ||
        /\bfor\s+each\s+token\s+you\s+control\b/i.test(t) ||
        /\bcreatures?\s+you\s+control\s+with\s+flying\s+(?:get\s+\+|have\s+indestructible)/i.test(
          t,
        ) ||
        /\btap\s+(?:four|three|\d+)\s+untapped\s+creatures\s+you\s+control\s+with\s+flying\b/i.test(
          t,
        ))
    );
  });
  for (const pay of tokenAnthemOrPayoffs) {
    const payText = stripReminder(fullOracleText(pay));
    const requiresFlying = /\bwith\s+flying\b/i.test(payText);
    const pAb = entriesByOracle.get(pay.oracleId)?.[0];
    const to = pAb ? abEnd(pAb, "instructions/0") : cardTextEnd(pay, "oracleText");
    for (const tok of tokenCreators) {
      if (tok.item.fact.oracleId === pay.oracleId) continue;
      if (!/\bcreature\s+token/i.test(tok.clause.statement)) continue;
      if (
        requiresFlying &&
        !/\bflying\b/i.test(`${tok.clause.statement} ${fullOracleText(tok.item.fact)}`)
      )
        continue;
      addRelation({
        family: "token-to-payoff",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from: abEnd(tok.item, `instructions/${tok.clauseIdx}`),
        to,
        objectOracleIds: [tok.item.fact.oracleId, pay.oracleId],
        conditions: [
          requiresFlying
            ? "Flying creature tokens scale flying anthem/payoff."
            : "Creature tokens scale token anthem/payoff.",
        ],
        event: "token-anthem-payoff",
      });
    }
    if (requiresFlying) {
      for (const flier of effectiveFacts) {
        if (flier.oracleId === pay.oracleId || !hasFrontType(flier, "Creature")) continue;
        if (!flier.keywords.some((k) => k.toLowerCase() === "flying")) continue;
        addRelation({
          family: "count-support",
          polarity: "synergy",
          reliabilityTier: "unconditional",
          from: cardEnd(flier),
          to,
          objectOracleIds: [flier.oracleId, pay.oracleId],
          conditions: ["Flying creature scales flying anthem/protection payoff."],
          event: "flying-payoff",
        });
      }
    }
  }
}
