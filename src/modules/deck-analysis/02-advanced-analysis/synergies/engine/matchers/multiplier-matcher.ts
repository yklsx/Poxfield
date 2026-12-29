/**
 * Multiplier, doubler, copy, and draw-replacement matcher (Stage 4d).
 */
import { evaluateForgeSelectorStrictOnCard } from "@/modules/data-foundation/forge-compiler/forge-selector-evaluator";
import type { ForgeMatcherContext } from "../forge-signal-index";

export function runMultiplierMatcher(ctx: ForgeMatcherContext): void {
  const { index, addRelation, cardEnd, abEnd } = ctx;
  const {
    effectiveFacts,
    spellCards,
    selfEtbPermanents,
    selfDiesPermanents,
    etbTriggers,
    diesTriggers,
    attackTriggers,
    castTriggers,
    copyPermanentOps,
    copySpellOps,
    doublers,
    tokenProducers,
    counterProducers,
    damageMultipliers,
    repeatableDamageSources,
    manaMultipliers,
    tapManaProducers,
    drawOps,
    drawReplacements,
  } = index;

  // 2.9 Copy Permanent -> self-ETB permanents; Copy Spell -> Instants/Sorceries
  for (const cp of copyPermanentOps) {
    for (const etbPerm of selfEtbPermanents) {
      addRelation({
        family: "copy-enter",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(cp.rec, `instructions/${cp.opIdx}`),
        to: abEnd(etbPerm, "events/0"),
        objectOracleIds: [cp.rec.fact.oracleId, etbPerm.fact.oracleId],
        conditions: [cp.op.statement],
        event: "copy-triggers-etb",
      });
    }
  }
  const instantSorceryCards = spellCards.filter(
    (f) => f.faces[0]?.cardTypes.includes("Instant") || f.faces[0]?.cardTypes.includes("Sorcery"),
  );
  for (const cs of copySpellOps) {
    for (const sp of instantSorceryCards.slice(0, 30)) {
      addRelation({
        family: "copy-recovery",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(cs.rec, `instructions/${cs.opIdx}`),
        to: cardEnd(sp),
        objectOracleIds: [cs.rec.fact.oracleId, sp.oracleId],
        conditions: [cs.op.statement],
        event: "copy-spell",
      });
    }
  }

  // 2.10 Doublers (`Panharmonicon`, `Doubling Season`, `Anointed Procession`, `Isshin`, `Teysa Karlov`, `Veyran`)
  for (const dbl of doublers) {
    // Damage/Mana replacement doublers are handled natively in 2.10b/2.10c below
    if (dbl.op.forgeVerb === "R:DamageDone" || dbl.op.forgeVerb === "R:ProduceMana") continue;
    const stmt = `${dbl.op.statement} ${dbl.rec.ab.description ?? ""}`.toLowerCase();
    if (/token/.test(stmt)) {
      for (const tp of tokenProducers) {
        addRelation({
          family: "multiplier-synergy",
          polarity: "synergy",
          reliabilityTier: "unconditional",
          from: abEnd(tp.rec, `instructions/${tp.opIdx}`),
          to: abEnd(dbl.rec, `instructions/${dbl.opIdx}`),
          objectOracleIds: [tp.rec.fact.oracleId, dbl.rec.fact.oracleId],
          conditions: [dbl.op.statement],
          event: "doubles-tokens",
        });
      }
    } else if (/counter/.test(stmt)) {
      for (const cp of counterProducers) {
        addRelation({
          family: "multiplier-synergy",
          polarity: "synergy",
          reliabilityTier: "unconditional",
          from: abEnd(cp.rec, `instructions/${cp.opIdx}`),
          to: abEnd(dbl.rec, `instructions/${dbl.opIdx}`),
          objectOracleIds: [cp.rec.fact.oracleId, dbl.rec.fact.oracleId],
          conditions: [dbl.op.statement],
          event: "doubles-counters",
        });
      }
    } else if (
      /trigger|additional time|panharmonicon/.test(stmt) ||
      dbl.op.forgeVerb === "S:Panharmonicon"
    ) {
      // Stage 4d: Dispatch trigger multipliers by their actual trigger event (attacks / dies / spell-cast / etb)
      const targetsAttacks = /\battacking\b|\battacks?\b/.test(stmt);
      const targetsDies = /\bdying\b|\bdies\b/.test(stmt);
      const targetsCast = /\bcasting\b|\bcasts?\b/.test(stmt);
      const targetsEtb =
        /\benters?\b|\bentering\b|\bpanharmonicon\b/.test(stmt) ||
        (!targetsAttacks && !targetsDies && !targetsCast);

      if (targetsAttacks) {
        for (const atk of attackTriggers) {
          addRelation({
            family: "trigger-or-activation-multiplier",
            polarity: "synergy",
            reliabilityTier: "unconditional",
            from: abEnd(atk.rec, "events/0"),
            to: abEnd(dbl.rec, `instructions/${dbl.opIdx}`),
            objectOracleIds: [atk.rec.fact.oracleId, dbl.rec.fact.oracleId],
            conditions: [dbl.op.statement, atk.statement],
            event: "trigger-x:attacks",
          });
        }
      }
      if (targetsDies) {
        for (const dt of diesTriggers) {
          addRelation({
            family: "trigger-or-activation-multiplier",
            polarity: "synergy",
            reliabilityTier: "unconditional",
            from: abEnd(dt.rec, "events/0"),
            to: abEnd(dbl.rec, `instructions/${dbl.opIdx}`),
            objectOracleIds: [dt.rec.fact.oracleId, dbl.rec.fact.oracleId],
            conditions: [dbl.op.statement, dt.statement],
            event: "trigger-x:dies",
          });
        }
        for (const sd of selfDiesPermanents) {
          addRelation({
            family: "trigger-or-activation-multiplier",
            polarity: "synergy",
            reliabilityTier: "unconditional",
            from: abEnd(sd, "events/0"),
            to: abEnd(dbl.rec, `instructions/${dbl.opIdx}`),
            objectOracleIds: [sd.fact.oracleId, dbl.rec.fact.oracleId],
            conditions: [dbl.op.statement],
            event: "trigger-x:dies",
          });
        }
      }
      if (targetsCast) {
        for (const ct of castTriggers) {
          addRelation({
            family: "trigger-or-activation-multiplier",
            polarity: "synergy",
            reliabilityTier: "unconditional",
            from: abEnd(ct.rec, "events/0"),
            to: abEnd(dbl.rec, `instructions/${dbl.opIdx}`),
            objectOracleIds: [ct.rec.fact.oracleId, dbl.rec.fact.oracleId],
            conditions: [dbl.op.statement, ct.statement],
            event: "trigger-x:spell-cast",
          });
        }
      }
      if (targetsEtb) {
        for (const etbPerm of selfEtbPermanents) {
          addRelation({
            family: "trigger-or-activation-multiplier",
            polarity: "synergy",
            reliabilityTier: "unconditional",
            from: abEnd(etbPerm, "events/0"),
            to: abEnd(dbl.rec, `instructions/${dbl.opIdx}`),
            objectOracleIds: [etbPerm.fact.oracleId, dbl.rec.fact.oracleId],
            conditions: [dbl.op.statement],
            event: "trigger-x:etb",
          });
        }
        for (const et of etbTriggers) {
          addRelation({
            family: "trigger-or-activation-multiplier",
            polarity: "synergy",
            reliabilityTier: "unconditional",
            from: abEnd(et.rec, "events/0"),
            to: abEnd(dbl.rec, `instructions/${dbl.opIdx}`),
            objectOracleIds: [et.rec.fact.oracleId, dbl.rec.fact.oracleId],
            conditions: [dbl.op.statement, et.statement],
            event: "trigger-x:etb",
          });
        }
      }
    }
  }

  // 2.10b Stage 4d: Damage multipliers (`R:DamageDone`) -> repeatable damage sources ONLY (one-shot removal excluded!)
  for (const dm of damageMultipliers) {
    for (const src of repeatableDamageSources) {
      addRelation({
        family: "multiplier-synergy",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from: abEnd(src.rec, `instructions/${src.opIdx}`),
        to: abEnd(dm.rec, `instructions/${dm.opIdx}`),
        objectOracleIds: [src.rec.fact.oracleId, dm.rec.fact.oracleId],
        conditions: [src.statement, dm.statement],
        event: "damage-x",
      });
    }
  }

  // 2.10c Stage 4d: Mana multipliers (`R:ProduceMana` / `T:TapsForMana`+`add-mana`) -> matching tap-mana producers & matching mana lands
  if (manaMultipliers.length > 0) {
    const manaLands = effectiveFacts.filter(
      (f) => f.faces[0]?.cardTypes.includes("Land") && f.producedMana.length > 0,
    );
    for (const mm of manaMultipliers) {
      for (const prod of tapManaProducers) {
        if (mm.selector) {
          const tier = evaluateForgeSelectorStrictOnCard(mm.selector, prod.rec.fact, {
            zone: "battlefield",
            sourceOracleId: mm.rec.fact.oracleId,
          });
          if (tier === null) continue;
        }
        addRelation({
          family: "multiplier-synergy",
          polarity: "synergy",
          reliabilityTier: "unconditional",
          from: abEnd(prod.rec, `instructions/${prod.opIdx}`),
          to: abEnd(mm.rec, mm.suffix),
          objectOracleIds: [prod.rec.fact.oracleId, mm.rec.fact.oracleId],
          conditions: [prod.op.statement, mm.statement],
          event: "mana-x",
        });
      }
      if (mm.selector) {
        for (const land of manaLands) {
          const tier = evaluateForgeSelectorStrictOnCard(mm.selector, land, {
            zone: "battlefield",
            sourceOracleId: mm.rec.fact.oracleId,
          });
          if (tier === null) continue;
          addRelation({
            family: "multiplier-synergy",
            polarity: "synergy",
            reliabilityTier: tier,
            from: cardEnd(land),
            to: abEnd(mm.rec, mm.suffix),
            objectOracleIds: [land.oracleId, mm.rec.fact.oracleId],
            conditions: [mm.statement],
            event: "mana-x",
          });
        }
      }
    }
  }

  // Draw replacements (from 2.12)
  for (const d of drawOps) {
    for (const dr of drawReplacements) {
      addRelation({
        family: "draw-replacement",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(d.rec, `instructions/${d.opIdx}`),
        to: abEnd(dr.rec, `instructions/${dr.opIdx}`),
        objectOracleIds: [d.rec.fact.oracleId, dr.rec.fact.oracleId],
        conditions: [dr.op.statement],
        event: "would-draw",
      });
    }
  }
}
