/**
 * Event-bus matcher: cast-trigger, enter-trigger, dies-trigger, and draw/life payoffs.
 */
import {
  evaluateForgeSelectorPool,
  evaluateForgeSelectorStrictOnCard,
} from "@/modules/data-foundation/forge-compiler/forge-selector-evaluator";
import type { ForgeMatcherContext } from "../forge-signal-index";
import { tokenSpecMatchesSelector } from "../forge-token-matcher";

export function runEventBusMatcher(ctx: ForgeMatcherContext): void {
  const { index, addRelation, cardEnd, abEnd } = ctx;
  const {
    factById,
    permanentCards,
    spellCards,
    creatureCards,
    castTriggers,
    exileCastEnablers,
    gyCastEnablers,
    topdeckCastPermissions,
    etbTriggers,
    diesTriggers,
    tokenProducers,
    sacOutlets,
    drawOps,
    drawTriggers,
    lifeGainers,
    lifeLossSources,
    lifeGainedTriggers,
    lifeLostTriggers,
    discardEnablers,
    discardTriggers,
    cyclingCards,
    cycledTriggers,
    dominantCreatureSubtypes,
  } = index;

  const EXILE_CAST_KEYWORDS = new Set([
    "cascade",
    "discover",
    "suspend",
    "foretell",
    "plot",
    "madness",
    "rebound",
    "adventure",
    "airbend",
    "warp",
  ]);
  const GY_CAST_KEYWORDS = new Set([
    "flashback",
    "escape",
    "disturb",
    "jump-start",
    "retrace",
    "aftermath",
    "harmonize",
  ]);
  const cardHasAnyKeyword = (keywords: readonly string[], set: ReadonlySet<string>): boolean =>
    keywords.some((k) => set.has(k.toLowerCase()));

  // 2.1 Cast triggers -> matching spell cards (strict-synergy three-state + Stage 4a originZone split)
  for (const trig of castTriggers) {
    if (trig.originZone !== null) {
      // Stage 4a denoise rule: cast-from-exile / graveyard / library / nonhand triggers NEVER link to ordinary hand spells!
      if (trig.originZone === "exile" || trig.originZone === "nonhand") {
        for (const en of exileCastEnablers) {
          addRelation({
            family: "cast-trigger",
            polarity: "synergy",
            reliabilityTier: "unconditional",
            from: abEnd(en.rec, en.suffix),
            to: abEnd(trig.rec, "events/0"),
            objectOracleIds: [en.rec.fact.oracleId, trig.rec.fact.oracleId],
            conditions: [en.statement, trig.statement],
            event: "cast-from:exile",
          });
        }
        for (const sp of spellCards) {
          if (sp.layout === "adventure" || cardHasAnyKeyword(sp.keywords, EXILE_CAST_KEYWORDS)) {
            addRelation({
              family: "cast-trigger",
              polarity: "synergy",
              reliabilityTier: "conditional",
              from: cardEnd(sp),
              to: abEnd(trig.rec, "events/0"),
              objectOracleIds: [sp.oracleId, trig.rec.fact.oracleId],
              conditions: [trig.statement],
              event: "cast-from:exile",
            });
          }
        }
      }
      if (trig.originZone === "graveyard" || trig.originZone === "nonhand") {
        for (const en of gyCastEnablers) {
          addRelation({
            family: "cast-trigger",
            polarity: "synergy",
            reliabilityTier: "unconditional",
            from: abEnd(en.rec, en.suffix),
            to: abEnd(trig.rec, "events/0"),
            objectOracleIds: [en.rec.fact.oracleId, trig.rec.fact.oracleId],
            conditions: [en.statement, trig.statement],
            event: "cast-from:graveyard",
          });
        }
        for (const sp of spellCards) {
          if (cardHasAnyKeyword(sp.keywords, GY_CAST_KEYWORDS)) {
            addRelation({
              family: "cast-trigger",
              polarity: "synergy",
              reliabilityTier: "conditional",
              from: cardEnd(sp),
              to: abEnd(trig.rec, "events/0"),
              objectOracleIds: [sp.oracleId, trig.rec.fact.oracleId],
              conditions: [trig.statement],
              event: "cast-from:graveyard",
            });
          }
        }
      }
      if (trig.originZone === "library" || trig.originZone === "nonhand") {
        for (const perm of topdeckCastPermissions) {
          addRelation({
            family: "cast-trigger",
            polarity: "synergy",
            reliabilityTier: "unconditional",
            from: abEnd(perm.rec, `instructions/${perm.opIdx}`),
            to: abEnd(trig.rec, "events/0"),
            objectOracleIds: [perm.rec.fact.oracleId, trig.rec.fact.oracleId],
            conditions: [perm.statement, trig.statement],
            event: "cast-from:library",
          });
        }
      }
      continue;
    }

    if (!trig.selector) continue;
    const matched = evaluateForgeSelectorPool(trig.selector, spellCards, {
      sourceOracleId: trig.rec.fact.oracleId,
      zone: "stack",
      mode: "strict-synergy",
      dominantCreatureSubtypes,
    }).matches;
    for (const m of matched) {
      const target = factById.get(m.oracleId);
      if (!target) continue;
      addRelation({
        family: "cast-trigger",
        polarity: "synergy",
        reliabilityTier: m.tier,
        from: cardEnd(target),
        to: abEnd(trig.rec, "events/0"),
        objectOracleIds: [target.oracleId, trig.rec.fact.oracleId],
        conditions: [trig.statement],
        event: "spell-cast",
      });
    }
  }

  // 2.2 ETB triggers & K:ETBReplacement (e.g. Tayam!) -> matching permanent cards + matching ForgeTokenSpec producers!
  for (const trig of etbTriggers) {
    const matched = trig.selector
      ? evaluateForgeSelectorPool(trig.selector, permanentCards, {
          sourceOracleId: trig.rec.fact.oracleId,
          zone: "battlefield",
          mode: "strict-synergy",
          dominantCreatureSubtypes,
        }).matches
      : [];
    for (const m of matched) {
      const target = factById.get(m.oracleId);
      if (!target) continue;
      addRelation({
        family: "enter-trigger",
        polarity: "synergy",
        reliabilityTier: m.tier,
        from: cardEnd(target),
        to: abEnd(trig.rec, "events/0"),
        objectOracleIds: [target.oracleId, trig.rec.fact.oracleId],
        conditions: [trig.statement],
        event: "enter-battlefield",
      });
    }
    // Native ForgeTokenSpec -> ETB payoff (`token-to-payoff`)!
    for (const tp of tokenProducers) {
      if (
        tp.specs.some((spec) =>
          tokenSpecMatchesSelector(spec, trig.selector, { dominantCreatureSubtypes }),
        )
      ) {
        addRelation({
          family: "token-to-payoff",
          polarity: "synergy",
          reliabilityTier: trig.selector?.rawQualifiers.some((q) => /^ChosenType$/i.test(q.trim()))
            ? "conditional"
            : "unconditional",
          from: abEnd(tp.rec, `instructions/${tp.opIdx}`),
          to: abEnd(trig.rec, "events/0"),
          objectOracleIds: [tp.rec.fact.oracleId, trig.rec.fact.oracleId],
          conditions: [
            `Tokens (${tp.specs.map((s) => s.name).join(", ")}) trigger ${trig.statement}`,
          ],
          event: "token-enters-battlefield",
        });
      }
    }
  }

  // 2.3 Dies triggers -> matching permanents + sacrifice outlets + matching ForgeTokenSpec producers!
  for (const trig of diesTriggers) {
    const matching = trig.selector
      ? evaluateForgeSelectorPool(trig.selector, permanentCards, {
          sourceOracleId: trig.rec.fact.oracleId,
          zone: "battlefield",
        }).matchingOracleIds
      : creatureCards.map((c) => c.oracleId);
    for (const targetId of matching.slice(0, 45)) {
      const target = factById.get(targetId);
      if (!target) continue;
      addRelation({
        family: "dies-trigger",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: cardEnd(target),
        to: abEnd(trig.rec, "events/0"),
        objectOracleIds: [target.oracleId, trig.rec.fact.oracleId],
        conditions: [trig.statement],
        event: "dies",
      });
    }
    for (const sac of sacOutlets) {
      addRelation({
        family: "dies-trigger",
        polarity: "synergy",
        reliabilityTier: sac.isFreeRepeatable ? "unconditional" : "conditional",
        from: abEnd(sac.rec, `costs/${sac.costIdx}`),
        to: abEnd(trig.rec, "events/0"),
        objectOracleIds: [sac.rec.fact.oracleId, trig.rec.fact.oracleId],
        conditions: [trig.statement],
        event: "sacrifice-triggers-dies",
      });
    }
    for (const tp of tokenProducers) {
      if (tp.specs.some((spec) => tokenSpecMatchesSelector(spec, trig.selector))) {
        addRelation({
          family: "token-to-payoff",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from: abEnd(tp.rec, `instructions/${tp.opIdx}`),
          to: abEnd(trig.rec, "events/0"),
          objectOracleIds: [tp.rec.fact.oracleId, trig.rec.fact.oracleId],
          conditions: [
            `Tokens (${tp.specs.map((s) => s.name).join(", ")}) feed ${trig.statement}`,
          ],
          event: "token-triggers-dies",
        });
      }
    }
  }

  // Draw & life triggers (from 2.12)
  for (const d of drawOps) {
    for (const dt of drawTriggers) {
      addRelation({
        family: "draw-or-life-payoff",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(d.rec, `instructions/${d.opIdx}`),
        to: abEnd(dt.rec, "events/0"),
        objectOracleIds: [d.rec.fact.oracleId, dt.rec.fact.oracleId],
        conditions: [dt.statement],
        event: "draw-triggers-payoff",
      });
    }
  }
  for (const lg of lifeGainers) {
    for (const lt of lifeGainedTriggers) {
      addRelation({
        family: "draw-or-life-payoff",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(lg.rec, `instructions/${lg.opIdx}`),
        to: abEnd(lt.rec, "events/0"),
        objectOracleIds: [lg.rec.fact.oracleId, lt.rec.fact.oracleId],
        conditions: [lt.statement],
        event: "life-triggers-payoff",
      });
    }
  }

  // Stage 4b: life-lost <- pay-life / lose-life
  for (const ll of lifeLossSources) {
    for (const lt of lifeLostTriggers) {
      addRelation({
        family: "draw-or-life-payoff",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(ll.rec, ll.suffix),
        to: abEnd(lt.rec, "events/0"),
        objectOracleIds: [ll.rec.fact.oracleId, lt.rec.fact.oracleId],
        conditions: [ll.statement, lt.statement],
        event: "life-lost:pay-or-lose",
      });
    }
  }

  // Stage 4b: discarded <- discard ops / discard costs / Cycling
  for (const dt of discardTriggers) {
    for (const de of discardEnablers) {
      addRelation({
        family: "draw-or-life-payoff",
        polarity: "synergy",
        reliabilityTier: de.kind === "cost" || de.kind === "discard" ? "unconditional" : "conditional",
        from: abEnd(de.rec, de.suffix),
        to: abEnd(dt.rec, "events/0"),
        objectOracleIds: [de.rec.fact.oracleId, dt.rec.fact.oracleId],
        conditions: [de.statement, dt.statement],
        event: `discard:${de.kind}`,
      });
    }
    const hasDiscardTypeFilter = Boolean(
      dt.selector &&
        dt.selector.anyOf.some((b) =>
          b.allOf.some(
            (p) =>
              p.kind !== "any-object" &&
              p.kind !== "source-relation" &&
              !(p.kind === "object-kind" && p.operator === "is" && p.value === "card"),
          ),
        ),
    );
    for (const cyc of cyclingCards) {
      if (hasDiscardTypeFilter && dt.selector) {
        const matchTier = evaluateForgeSelectorStrictOnCard(dt.selector, cyc, {
          sourceOracleId: dt.rec.fact.oracleId,
          zone: "hand",
          dominantCreatureSubtypes,
        });
        if (matchTier === null) continue;
      }
      addRelation({
        family: "draw-or-life-payoff",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: cardEnd(cyc),
        to: abEnd(dt.rec, "events/0"),
        objectOracleIds: [cyc.oracleId, dt.rec.fact.oracleId],
        conditions: ["Cycling discards this card to trigger discard payoff.", dt.statement],
        event: "discard:cycling",
      });
    }
  }

  // Stage 4b: Cycled <- Cycling
  for (const ct of cycledTriggers) {
    for (const cyc of cyclingCards) {
      addRelation({
        family: "draw-or-life-payoff",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from: cardEnd(cyc),
        to: abEnd(ct.rec, "events/0"),
        objectOracleIds: [cyc.oracleId, ct.rec.fact.oracleId],
        conditions: ["Cycling triggers cycling payoff.", ct.statement],
        event: "cycled:trigger",
      });
    }
  }
}
