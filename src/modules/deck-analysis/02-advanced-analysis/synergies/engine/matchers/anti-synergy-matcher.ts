/**
 * Native Forge anti-synergy matcher: shared-graveyard-card, stax-self-conflict, symmetric-wipe-exposure.
 */
import { evaluateForgeSelectorPool } from "@/modules/data-foundation/forge-compiler/forge-selector-evaluator";
import { isOpponentOnlySelector, type ForgeMatcherContext } from "../forge-signal-index";

export function runAntiSynergyMatcher(ctx: ForgeMatcherContext): void {
  const { forgeCardsByOracle, index, addRelation, cardEnd, abEnd } = ctx;
  const {
    factById,
    permanentCards,
    creatureCards,
    records,
    gyConsumers,
    castTriggers,
    drawTriggers,
    tapManaProducers,
  } = index;

  for (const rec of records) {
    const frontText = rec.fact.faces[0]?.oracleText ?? "";
    const bulkOwnGyReset =
      /\bshuffle (?:your|all cards from your) graveyard into your library\b|\bexile all cards from your graveyard\b/i.test(
        frontText,
      );
    if (bulkOwnGyReset) {
      for (const cons of gyConsumers) {
        addRelation({
          family: "shared-graveyard-card",
          polarity: "anti-synergy",
          reliabilityTier: "contested",
          from: abEnd(rec, "instructions/0"),
          to: abEnd(cons.rec, cons.suffix),
          objectOracleIds: [rec.fact.oracleId, cons.rec.fact.oracleId],
          conditions: [
            "Bulk graveyard shuffle/exile empties your graveyard needed by recursion/graveyard payoffs.",
          ],
          event: "competing-graveyard-access",
        });
      }
    }

    for (let opIdx = 0; opIdx < rec.ops.length; opIdx += 1) {
      const op = rec.ops[opIdx];

      // 3.1 Symmetric global graveyard exile replacement (`Rest in Peace`, `Leyline` if symmetric) vs gyConsumers
      if (
        op.op === "replacement-skip-or-modify" &&
        /\bgraveyard\b.*\bexile\b/i.test(op.statement) &&
        !/\bopponent/i.test(op.statement)
      ) {
        for (const cons of gyConsumers) {
          addRelation({
            family: "shared-graveyard-card",
            polarity: "anti-synergy",
            reliabilityTier: "contested",
            from: abEnd(rec, `instructions/${opIdx}`),
            to: abEnd(cons.rec, cons.suffix),
            objectOracleIds: [rec.fact.oracleId, cons.rec.fact.oracleId],
            conditions: ["Global graveyard-exile replacement disables your graveyard recursion."],
            event: "gy-exile-replacement-conflict",
          });
        }
      }

      // 3.2 Symmetric Stax locks (`S:CantActivate` like Collector Ouphe / Null Rod, symmetric spell caps like Rule of Law / Archon of Emeria, `Skip your draw step`)
      if (
        op.op === "stax-restriction" &&
        !isOpponentOnlySelector(op.selector) &&
        !/\bopponent/i.test(op.statement)
      ) {
        if (op.forgeVerb === "S:CantActivate" && op.selector) {
          const affectedPermanents = evaluateForgeSelectorPool(op.selector, permanentCards, {
            sourceOracleId: rec.fact.oracleId,
            zone: "battlefield",
          }).matchingOracleIds;
          for (const id of affectedPermanents) {
            const targetIr = forgeCardsByOracle.get(id);
            const targetFact = factById.get(id);
            if (!targetIr || !targetFact) continue;
            // CR 113.6: battlefield activation locks ignore hand-only discard/cycling abilities
            const hasBattlefieldActivated = targetIr.faces.some((f) =>
              f.abilities.some(
                (a) =>
                  a.kind === "activated" &&
                  !(
                    a.costs?.items.some((c) => c.kind === "discard" && c.isSelf) &&
                    !a.costs.tapsSelf &&
                    !a.costs.sacrificesSelf
                  ),
              ),
            );
            if (!hasBattlefieldActivated) continue;
            addRelation({
              family: "stax-self-conflict",
              polarity: "anti-synergy",
              reliabilityTier: "contested",
              from: abEnd(rec, `instructions/${opIdx}`),
              to: cardEnd(targetFact),
              objectOracleIds: [rec.fact.oracleId, targetFact.oracleId],
              conditions: [op.statement],
              event: "stax-locks-own-activated",
            });
          }
        }
        const isSymmetricSpellCap =
          (op.forgeVerb === "S:CantBeCast" ||
            op.forgeVerb === "S:CastLimit" ||
            /\beach player.*can't cast more than one\b/i.test(`${op.statement} ${frontText}`)) &&
          !/\b(?:each|your)\s+opponents?\s+can't\b/i.test(frontText);
        if (isSymmetricSpellCap) {
          for (const trig of castTriggers) {
            addRelation({
              family: "stax-self-conflict",
              polarity: "anti-synergy",
              reliabilityTier: "contested",
              from: abEnd(rec, `instructions/${opIdx}`),
              to: abEnd(trig.rec, "events/0"),
              objectOracleIds: [rec.fact.oracleId, trig.rec.fact.oracleId],
              conditions: [
                "Symmetric spell-per-turn cap restricts multi-spell cast-trigger engines.",
              ],
              event: "spell-cap-vs-cast-engine",
            });
          }
        }
      }

      if (
        op.op === "replacement-skip-or-modify" &&
        /\bskip your draw step\b/i.test(`${op.statement} ${frontText}`)
      ) {
        for (const dt of drawTriggers) {
          addRelation({
            family: "stax-self-conflict",
            polarity: "anti-synergy",
            reliabilityTier: "contested",
            from: abEnd(rec, `instructions/${opIdx}`),
            to: abEnd(dt.rec, "events/0"),
            objectOracleIds: [rec.fact.oracleId, dt.rec.fact.oracleId],
            conditions: ["Skipping your draw step reduces natural draw-trigger velocity."],
            event: "draw-step-skip-conflict",
          });
        }
      }

      // 3.3 Symmetric `R:Untap` / untap-step locks freezing own engines (`Back to Basics`, `Stasis`, `Winter Orb`, `Static Orb`) — Stage 4e
      const isSymmetricUntapLock =
        ((op.forgeVerb === "R:Untap" &&
          !isOpponentOnlySelector(op.selector) &&
          !/\bopponent/i.test(`${op.statement} ${frontText}`)) ||
          (op.forgeVerb === "R:BeginPhase" &&
            /\bplayers skip their untap steps\b/i.test(`${op.statement} ${frontText}`)) ||
          (op.forgeVerb === "S:Continuous:AddKeyword" &&
            /\bplayers can't untap more than (?:one|two)\b/i.test(
              `${op.statement} ${frontText}`,
            ))) &&
        !/\b(?:each|your)\s+opponents?\b[^.\n]*\bdon't untap\b/i.test(frontText);

      if (isSymmetricUntapLock) {
        if (op.forgeVerb === "R:Untap" && op.selector) {
          const lockedIds = evaluateForgeSelectorPool(op.selector, permanentCards, {
            sourceOracleId: rec.fact.oracleId,
            zone: "battlefield",
            mode: "strict-synergy",
          }).matchingOracleIds;
          for (const id of lockedIds.slice(0, 15)) {
            const victim = factById.get(id);
            if (!victim) continue;
            addRelation({
              family: "stax-self-conflict",
              polarity: "anti-synergy",
              reliabilityTier: "contested",
              from: abEnd(rec, `instructions/${opIdx}`),
              to: cardEnd(victim),
              objectOracleIds: [rec.fact.oracleId, victim.oracleId],
              conditions: [op.statement],
              event: "untap-lock",
            });
          }
        } else {
          // Stasis / Winter Orb / Static Orb / Smoke -> scope lock to matching permanent class!
          const lockStmt = `${op.statement} ${frontText}`.toLowerCase();
          const creaturesOnly = /\bmore than (?:one|two) creatures?\b/.test(lockStmt);
          const landsOnly = /\bmore than (?:one|two) lands?\b/.test(lockStmt);
          const targets = tapManaProducers.filter((prod) => {
            const types = prod.rec.fact.faces[0]?.cardTypes ?? [];
            if (creaturesOnly) return types.includes("Creature");
            if (landsOnly) return types.includes("Land");
            return true;
          });
          for (const prod of targets.slice(0, 15)) {
            addRelation({
              family: "stax-self-conflict",
              polarity: "anti-synergy",
              reliabilityTier: "contested",
              from: abEnd(rec, `instructions/${opIdx}`),
              to: abEnd(prod.rec, `instructions/${prod.opIdx}`),
              objectOracleIds: [rec.fact.oracleId, prod.rec.fact.oracleId],
              conditions: [op.statement],
              event: "untap-lock",
            });
          }
        }
      }

      // 3.4 Symmetric mass board wipes vs own matching permanent density (>= 12 matching permanents)
      if (
        (op.op === "interaction-destroy-removal" ||
          op.op === "interaction-exile-removal" ||
          (op.op === "pump-modify-pt" && Boolean(op.toughnessDelta?.trim().startsWith("-")))) &&
        op.isMassEffect &&
        !isOpponentOnlySelector(op.selector)
      ) {
        const affected = op.selector
          ? evaluateForgeSelectorPool(op.selector, permanentCards, {
              sourceOracleId: rec.fact.oracleId,
              zone: "battlefield",
            }).matchingOracleIds
          : creatureCards.map((c) => c.oracleId);
        if (affected.length >= 12) {
          for (const id of affected.slice(0, 15)) {
            const victim = factById.get(id);
            if (!victim) continue;
            addRelation({
              family: "symmetric-wipe-exposure",
              polarity: "anti-synergy",
              reliabilityTier: "contested",
              from: abEnd(rec, `instructions/${opIdx}`),
              to: cardEnd(victim),
              objectOracleIds: [rec.fact.oracleId, victim.oracleId],
              conditions: [op.statement],
              event: "symmetric-wipe-exposes-own-board",
            });
          }
        }
      }
    }
  }

  // 3.5 Stage 4e: Competing graveyard-exile costs (`shared-graveyard-card`, `event: "gy-exile-cost"`)
  const gyExileCostConsumers = gyConsumers.filter((c) => c.kind === "gy-exile-cost");
  if (gyExileCostConsumers.length >= 2) {
    for (let i = 0; i < gyExileCostConsumers.length; i += 1) {
      const a = gyExileCostConsumers[i];
      for (let j = i + 1; j < gyExileCostConsumers.length; j += 1) {
        const b = gyExileCostConsumers[j];
        if (a.rec.fact.oracleId === b.rec.fact.oracleId) continue;
        addRelation({
          family: "shared-graveyard-card",
          polarity: "anti-synergy",
          reliabilityTier: "contested",
          from: abEnd(a.rec, a.suffix),
          to: abEnd(b.rec, b.suffix),
          objectOracleIds: [a.rec.fact.oracleId, b.rec.fact.oracleId],
          conditions: [
            "Multiple graveyard-exile costs compete for the same graveyard fuel.",
            a.statement,
            b.statement,
          ],
          event: "gy-exile-cost",
        });
      }
    }
  }
}
