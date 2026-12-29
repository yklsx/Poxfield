/**
 * Zone-supply and flicker/LTB matcher.
 */
import { matchesForgeSelectorOnCard } from "@/modules/data-foundation/forge-compiler/forge-selector-evaluator";
import type { ForgeMatcherContext } from "../forge-signal-index";

export function runZoneAndTopdeckMatcher(ctx: ForgeMatcherContext): void {
  const { index, addRelation, abEnd } = ctx;
  const {
    gySuppliers,
    gyConsumers,
    blinkEngines,
    selfEtbPermanents,
    ltbTriggers,
    selfBounceEngines,
  } = index;

  // 2.5 Zone-Supply (mill / surveil / discard / entomb / sac -> recursion / gy-exile-cost / gy-cast-permission)
  for (const sup of gySuppliers) {
    for (const cons of gyConsumers) {
      addRelation({
        family: "zone-supply",
        polarity: "synergy",
        reliabilityTier:
          sup.kind === "mill" || sup.kind === "entomb"
            ? "unconditional"
            : "conditional",
        from: abEnd(sup.rec, sup.suffix),
        to: abEnd(cons.rec, cons.suffix),
        objectOracleIds: [sup.rec.fact.oracleId, cons.rec.fact.oracleId],
        conditions: [sup.statement, cons.statement],
        event:
          cons.kind === "recursion"
            ? `gy:${sup.kind}-supplies-graveyard`
            : `gy:${sup.kind}-feeds-${cons.kind}`,
      });
    }
  }

  // 2.8 Flicker / Blink -> self-ETB permanents & LTB triggers (Stage 4a)
  for (const blink of blinkEngines) {
    for (const etbPerm of selfEtbPermanents) {
      if (blink.op.selector) {
        const match = matchesForgeSelectorOnCard(blink.op.selector, etbPerm.fact, {
          zone: "battlefield",
          sourceOracleId: blink.rec.fact.oracleId,
        });
        if (match === false) continue;
      }
      addRelation({
        family: "flicker-etb-synergy",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from: abEnd(blink.rec, `instructions/${blink.opIdx}`),
        to: abEnd(etbPerm, "events/0"),
        objectOracleIds: [blink.rec.fact.oracleId, etbPerm.fact.oracleId],
        conditions: [blink.op.statement, etbPerm.ab.description ?? "Self ETB trigger"],
        event: "flicker-retriggers-etb",
      });
    }

    for (const ltb of ltbTriggers) {
      if (ltb.isSelfOnly && blink.op.selector) {
        const match = matchesForgeSelectorOnCard(blink.op.selector, ltb.rec.fact, {
          zone: "battlefield",
          sourceOracleId: blink.rec.fact.oracleId,
        });
        if (match === false) continue;
      }
      addRelation({
        family: "flicker-etb-synergy",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from: abEnd(blink.rec, `instructions/${blink.opIdx}`),
        to: abEnd(ltb.rec, "events/0"),
        objectOracleIds: [blink.rec.fact.oracleId, ltb.rec.fact.oracleId],
        conditions: [blink.op.statement, ltb.statement],
        event: "ltb:blink",
      });
    }
  }

  // Stage 4a: Self-bounce / return-to-hand cost -> LTB triggers
  for (const bounce of selfBounceEngines) {
    for (const ltb of ltbTriggers) {
      if (ltb.isSelfOnly && bounce.selector) {
        const match = matchesForgeSelectorOnCard(bounce.selector, ltb.rec.fact, {
          zone: "battlefield",
          sourceOracleId: bounce.rec.fact.oracleId,
        });
        if (match === false) continue;
      }
      addRelation({
        family: "flicker-etb-synergy",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(bounce.rec, bounce.suffix),
        to: abEnd(ltb.rec, "events/0"),
        objectOracleIds: [bounce.rec.fact.oracleId, ltb.rec.fact.oracleId],
        conditions: [bounce.statement, ltb.statement],
        event: `ltb:${bounce.kind}`,
      });
    }
  }
}
