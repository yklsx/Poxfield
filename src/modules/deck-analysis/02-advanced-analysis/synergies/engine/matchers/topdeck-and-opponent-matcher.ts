/**
 * Stage 3 Matcher: `flash-or-topdeck-synergy` (`topdeck:*`) and `opponent-action-enabler` (`opponent:*`).
 */
import type { ForgeMatcherContext } from "../forge-signal-index";

export function runTopdeckAndOpponentMatcher(ctx: ForgeMatcherContext): void {
  const { index, addRelation, cardEnd, abEnd } = ctx;
  const {
    spellCards,
    scryProducers,
    surveilProducers,
    topdeckManipulators,
    topdeckCastPermissions,
    miracleCards,
    topdeckCmcPayoffs,
    scryTriggers,
    surveilTriggers,
    flashGranters,
    flashPayoffs,
    oppDrawEnablers,
    oppSearchEnablers,
    oppDiscardEnablers,
    oppDrawPayoffs,
    oppSearchPayoffs,
    oppDiscardPayoffs,
  } = index;

  // ---------- 1. flash-or-topdeck-synergy (`topdeck:*`) ----------

  // 1a. Topdeck manipulators -> Play/Cast from top of library permissions (`Bolas's Citadel`, `Future Sight`, etc.)
  // Note: Ordinary hand spells NEVER link to topdeck cast permissions.
  for (const man of topdeckManipulators) {
    for (const perm of topdeckCastPermissions) {
      addRelation({
        family: "flash-or-topdeck-synergy",
        polarity: "synergy",
        reliabilityTier: man.kind === "scry" || man.kind === "surveil" ? "unconditional" : "conditional",
        from: abEnd(man.rec, `instructions/${man.opIdx}`),
        to: abEnd(perm.rec, `instructions/${perm.opIdx}`),
        objectOracleIds: [man.rec.fact.oracleId, perm.rec.fact.oracleId],
        conditions: [man.statement, perm.statement],
        event: "topdeck:filter-for-cast-permission",
      });
    }
  }

  // 1b. Topdeck manipulators (hand-to-top / topdeck-tutor / scry) -> Miracle cards
  for (const man of topdeckManipulators) {
    if (man.kind === "surveil") continue; // surveil sends to GY or leaves on top; setting up Miracle needs scry/hand-to-top/tutor
    for (const miracle of miracleCards) {
      addRelation({
        family: "flash-or-topdeck-synergy",
        polarity: "synergy",
        reliabilityTier: man.kind === "hand-to-top" || man.kind === "topdeck-tutor" ? "unconditional" : "conditional",
        from: abEnd(man.rec, `instructions/${man.opIdx}`),
        to: cardEnd(miracle),
        objectOracleIds: [man.rec.fact.oracleId, miracle.oracleId],
        conditions: [man.statement, "Sets up Miracle card on top of library."],
        event: "topdeck:miracle-setup",
      });
    }
  }

  // 1c. Topdeck `remembered.cmc` payoffs (Elminster, Twilight Prophet, Yuriko) <- topdeck manipulators + MV >= 6 nonland carriers
  if (topdeckCmcPayoffs.length > 0) {
    const highMvCarriers = spellCards.filter((c) => c.manaValue >= 6);
    for (const pay of topdeckCmcPayoffs) {
      for (const man of topdeckManipulators) {
        if (man.kind === "surveil") continue;
        addRelation({
          family: "flash-or-topdeck-synergy",
          polarity: "synergy",
          reliabilityTier: "unconditional",
          from: abEnd(man.rec, `instructions/${man.opIdx}`),
          to: abEnd(pay.rec, `instructions/${pay.opIdx}`),
          objectOracleIds: [man.rec.fact.oracleId, pay.rec.fact.oracleId],
          conditions: [man.statement, pay.statement],
          event: "topdeck:mv-setup",
        });
      }
      for (const carrier of highMvCarriers) {
        addRelation({
          family: "flash-or-topdeck-synergy",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from: cardEnd(carrier),
          to: abEnd(pay.rec, `instructions/${pay.opIdx}`),
          objectOracleIds: [carrier.oracleId, pay.rec.fact.oracleId],
          conditions: [`High mana value (MV ${carrier.manaValue}) maximizes topdeck-MV payoff.`],
          event: "topdeck:mv-payoff",
        });
      }
    }
  }

  // 1e. `T:Scry` <- `scry` & `T:Surveil` <- `surveil`
  for (const scry of scryProducers) {
    for (const trig of scryTriggers) {
      addRelation({
        family: "flash-or-topdeck-synergy",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from: abEnd(scry.rec, `instructions/${scry.opIdx}`),
        to: abEnd(trig.rec, "events/0"),
        objectOracleIds: [scry.rec.fact.oracleId, trig.rec.fact.oracleId],
        conditions: [scry.op.statement, trig.statement],
        event: "topdeck:scry-trigger",
      });
    }
  }
  for (const surv of surveilProducers) {
    for (const trig of surveilTriggers) {
      addRelation({
        family: "flash-or-topdeck-synergy",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from: abEnd(surv.rec, `instructions/${surv.opIdx}`),
        to: abEnd(trig.rec, "events/0"),
        objectOracleIds: [surv.rec.fact.oracleId, trig.rec.fact.oracleId],
        conditions: [surv.op.statement, trig.statement],
        event: "topdeck:surveil-trigger",
      });
    }
  }

  // 1f. `S:CastWithFlash` -> instant-speed / end-step burst payoffs (`topdeck:flash`)
  for (const fl of flashGranters) {
    for (const pay of flashPayoffs) {
      addRelation({
        family: "flash-or-topdeck-synergy",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(fl.rec, `instructions/${fl.opIdx}`),
        to: abEnd(pay.rec, `instructions/${pay.opIdx}`),
        objectOracleIds: [fl.rec.fact.oracleId, pay.rec.fact.oracleId],
        conditions: [fl.statement, pay.statement],
        event: "topdeck:flash",
      });
    }
  }

  // ---------- 2. opponent-action-enabler (`opponent:*`) ----------

  // 2a. Forced opponent draw -> opponent-draw triggers & opponent draw locks (`Narset`, `Notion Thief`, `Smothering Tithe`, `Bowmasters`)
  for (const en of oppDrawEnablers) {
    for (const pay of oppDrawPayoffs) {
      addRelation({
        family: "opponent-action-enabler",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(en.rec, `instructions/${en.opIdx}`),
        to: abEnd(pay.rec, pay.suffix),
        objectOracleIds: [en.rec.fact.oracleId, pay.rec.fact.oracleId],
        conditions: [en.statement, pay.statement],
        event: "opponent:forced-draw",
      });
    }
  }

  // 2b. Forced opponent search -> opponent-search punishers/hijackers (`Opposition Agent`, `Archivist of Oghma`)
  for (const en of oppSearchEnablers) {
    for (const pay of oppSearchPayoffs) {
      addRelation({
        family: "opponent-action-enabler",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(en.rec, `instructions/${en.opIdx}`),
        to: abEnd(pay.rec, pay.suffix),
        objectOracleIds: [en.rec.fact.oracleId, pay.rec.fact.oracleId],
        conditions: [en.statement, pay.statement],
        event: "opponent:forced-search",
      });
    }
  }

  // 2c. Forced opponent discard -> opponent-discard triggers (`Waste Not`, `Tergrid`, etc.)
  for (const en of oppDiscardEnablers) {
    for (const pay of oppDiscardPayoffs) {
      addRelation({
        family: "opponent-action-enabler",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(en.rec, `instructions/${en.opIdx}`),
        to: abEnd(pay.rec, pay.suffix),
        objectOracleIds: [en.rec.fact.oracleId, pay.rec.fact.oracleId],
        conditions: [en.statement, pay.statement],
        event: "opponent:forced-discard",
      });
    }
  }
}
