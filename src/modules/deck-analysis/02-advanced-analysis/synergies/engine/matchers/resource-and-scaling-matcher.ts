/**
 * Resource, scaling, token-sacrifice, counter, untap-ramp, landfall, cost-reduction,
 * entry-replacement, and payment-support matcher.
 */
import type { CardFactProfile } from "@/lib/workflow/contracts";
import {
  evaluateForgeSelectorPool,
  evaluateForgeSelectorStrictOnCard,
  matchesForgeSelectorOnCard,
} from "@/modules/data-foundation/forge-compiler/forge-selector-evaluator";
import { parseForgeSelector } from "@/modules/data-foundation/forge-compiler/selector-parser";
import type { ForgeMatcherContext } from "../forge-signal-index";
import { tokenSpecMatchesSelector } from "../forge-token-matcher";

type ParsedManaRestriction = {
  spellMatchers: Array<(card: CardFactProfile, sourceOracleId: string) => boolean>;
  activatedMatchers: Array<(card: CardFactProfile, sourceOracleId: string) => boolean>;
};

function hasParseableStrictBranch(
  selector: ReturnType<typeof parseForgeSelector>,
  dominantCreatureSubtypes?: ReadonlySet<string>,
): boolean {
  if (selector.isPlayerSelector || selector.anyOf.length === 0) return false;
  return selector.anyOf.some((branch) => {
    const hasChosenType = branch.rawQualifiers.some((q) => /^ChosenType$/i.test(q.trim()));
    const unresolved = branch.rawQualifiers.filter(
      (q) => !/^(?:!token|nontoken|ChosenType)$/i.test(q.trim()),
    );
    if (unresolved.length > 0) return false;
    if (hasChosenType && (!dominantCreatureSubtypes || dominantCreatureSubtypes.size === 0)) {
      return false;
    }
    return (
      hasChosenType ||
      branch.allOf.some(
        (p) =>
          p.kind !== "any-object" &&
          p.kind !== "source-relation" &&
          !(p.kind === "object-kind" && p.operator === "is" && p.value === "card"),
      )
    );
  });
}

function parseManaRestriction(
  restrictValid: string,
  dominantCreatureSubtypes?: ReadonlySet<string>,
): ParsedManaRestriction {
  const spellMatchers: ParsedManaRestriction["spellMatchers"] = [];
  const activatedMatchers: ParsedManaRestriction["activatedMatchers"] = [];

  for (const rawBranch of restrictValid.split(",")) {
    const branch = rawBranch.trim();
    if (!branch) continue;

    if (branch === "CantCastNonArtifactSpells") {
      spellMatchers.push((card) => card.faces[0]?.cardTypes.includes("Artifact") ?? false);
      activatedMatchers.push(() => true);
      continue;
    }
    if (branch === "CostContainsX") {
      spellMatchers.push((card) => card.faces.some((f) => f.hasVariableMana));
      activatedMatchers.push((card) => card.faces.some((f) => f.hasVariableMana || /\{X\}/i.test(f.oracleText ?? "")));
      continue;
    }
    if (branch === "CantCastSpellFromHand") {
      spellMatchers.push(
        (card) =>
          card.layout === "adventure" ||
          card.keywords.some((k) =>
            /^(?:flashback|escape|foretell|plot|suspend|madness|jump-start|retrace|aftermath|disturb|unearth|encore|harmonize|warp)$/i.test(
              k.trim(),
            ),
          ),
      );
      activatedMatchers.push(() => true);
      continue;
    }
    if (branch === "Spell") {
      spellMatchers.push(() => true);
      continue;
    }
    if (branch === "Activated") {
      activatedMatchers.push(() => true);
      continue;
    }
    if (branch.startsWith("Spell.")) {
      const qual = branch
        .slice("Spell.".length)
        .replace(/\+?inZone[A-Za-z]+/g, "")
        .replace(/^\+|\+$/g, "")
        .trim();
      if (!qual) {
        spellMatchers.push(() => true);
        continue;
      }
      const ast = parseForgeSelector(qual);
      if (hasParseableStrictBranch(ast, dominantCreatureSubtypes)) {
        spellMatchers.push(
          (card, sourceOracleId) =>
            evaluateForgeSelectorStrictOnCard(ast, card, {
              zone: "stack",
              sourceOracleId,
              dominantCreatureSubtypes,
            }) !== null,
        );
      }
      continue;
    }
    if (branch.startsWith("Activated.")) {
      const qual = branch
        .slice("Activated.".length)
        .replace(/\+?inZone[A-Za-z]+/g, "")
        .replace(/^\+|\+$/g, "")
        .trim();
      if (!qual) {
        activatedMatchers.push(() => true);
        continue;
      }
      const ast = parseForgeSelector(qual);
      if (hasParseableStrictBranch(ast, dominantCreatureSubtypes)) {
        activatedMatchers.push(
          (card, sourceOracleId) =>
            evaluateForgeSelectorStrictOnCard(ast, card, {
              zone: "battlefield",
              sourceOracleId,
              dominantCreatureSubtypes,
            }) !== null,
        );
      }
      continue;
    }
    // Unrecognized restriction branch -> rejected per Stage 2d fail-closed rule.
  }

  return { spellMatchers, activatedMatchers };
}

export function runResourceAndScalingMatcher(ctx: ForgeMatcherContext): void {
  const { basic, index, addRelation, cardEnd, abEnd } = ctx;
  const {
    effectiveFacts,
    factById,
    permanentCards,
    spellCards,
    creatureCards,
    planeswalkerCards,
    sagaCards,
    tappedLands,
    records,
    tokenProducers,
    sacOutlets,
    counterProducers,
    counterPayoffs,
    counterRemovers,
    countPayoffs,
    untappers,
    tapManaProducers,
    landRampSuppliers,
    landfallTriggers,
    costReducers,
    entryUntappers,
    staticLords,
    dominantCreatureSubtypes,
  } = index;

  // 2.4 Token-to-Sacrifice (exact ForgeTokenSpec matching -> sacrifice outlets!)
  for (const tp of tokenProducers) {
    for (const sac of sacOutlets) {
      if (tp.specs.some((spec) => tokenSpecMatchesSelector(spec, sac.selector))) {
        addRelation({
          family: "token-to-sacrifice",
          polarity: "synergy",
          reliabilityTier: sac.isFreeRepeatable ? "unconditional" : "conditional",
          from: abEnd(tp.rec, `instructions/${tp.opIdx}`),
          to: abEnd(sac.rec, `costs/${sac.costIdx}`),
          objectOracleIds: [tp.rec.fact.oracleId, sac.rec.fact.oracleId],
          conditions: [
            `Token fodder (${tp.specs.map((s) => s.name).join(", ")}) feeds sacrifice outlet`,
          ],
          event: "token-feeds-sacrifice",
        });
      }
    }
  }

  // 2.4b Stage 4c: Specific persistent static lords <-> matching tokens & matching creatures (`token-to-payoff`, `lord:*`)
  for (const lord of staticLords) {
    for (const tp of tokenProducers) {
      if (
        tp.specs.some((spec) =>
          tokenSpecMatchesSelector(spec, lord.selector, {
            strict: true,
            dominantCreatureSubtypes,
          }),
        )
      ) {
        addRelation({
          family: "token-to-payoff",
          polarity: "synergy",
          reliabilityTier: lord.isConditional ? "conditional" : "unconditional",
          from: abEnd(tp.rec, `instructions/${tp.opIdx}`),
          to: abEnd(lord.rec, `instructions/${lord.opIdx}`),
          objectOracleIds: [tp.rec.fact.oracleId, lord.rec.fact.oracleId],
          conditions: [
            `Tokens (${tp.specs.map((s) => s.name).join(", ")}) benefit from static lord: ${lord.statement}`,
          ],
          event: "lord:token-buff",
        });
      }
    }
    const matchedCreatures = evaluateForgeSelectorPool(lord.selector, creatureCards, {
      sourceOracleId: lord.rec.fact.oracleId,
      zone: "battlefield",
      mode: "strict-synergy",
      dominantCreatureSubtypes,
    }).matches;
    for (const m of matchedCreatures) {
      const target = factById.get(m.oracleId);
      if (!target) continue;
      addRelation({
        family: "token-to-payoff",
        polarity: "synergy",
        reliabilityTier: lord.isConditional ? "conditional" : m.tier,
        from: cardEnd(target),
        to: abEnd(lord.rec, `instructions/${lord.opIdx}`),
        objectOracleIds: [target.oracleId, lord.rec.fact.oracleId],
        conditions: [lord.statement],
        event: "lord:creature-buff",
      });
    }
  }
  // 2.6 Counter Synergy (Stage 4e: strict counter-type matching including ENERGY/OIL/M1M1/CHARGE/TIME/SHIELD, Saga chapters, remove-counter!)
  const SPECIALIZED_COUNTERS = new Set([
    "M1M1",
    "OIL",
    "STUN",
    "ENERGY",
    "CHARGE",
    "TIME",
    "SHIELD",
    "LORE",
    "POISON",
    "EXPERIENCE",
    "AGE",
    "FADE",
    "SLIME",
    "SPORE",
    "BRICK",
    "QUEST",
    "LEVEL",
  ]);
  for (const cp of counterProducers) {
    for (const payoff of counterPayoffs) {
      if (cp.rec.fact.oracleId === payoff.rec.fact.oracleId) continue;
      if (!cp.isWildcard) {
        if (cp.counterType && payoff.counterType && cp.counterType !== payoff.counterType) {
          continue;
        }
        // Denoise rule: specialized/negative counters only link when the payoff explicitly consumes that type OR is an explicit wildcard (`RemoveAnyCounter`).
        if (
          cp.counterType &&
          SPECIALIZED_COUNTERS.has(cp.counterType) &&
          payoff.counterType !== cp.counterType &&
          !payoff.isWildcard
        ) {
          continue;
        }
        // If payoff requires a specific counter type, producer must match it (unless proliferate)
        if (payoff.counterType && cp.counterType !== payoff.counterType) {
          continue;
        }
      }
      const typeTag = (payoff.counterType ?? cp.counterType ?? "proliferate").toLowerCase();
      addRelation({
        family: "counter-synergy",
        polarity: "synergy",
        reliabilityTier: payoff.isRepeatableCost ? "unconditional" : "conditional",
        from: abEnd(cp.rec, `instructions/${cp.opIdx}`),
        to: abEnd(payoff.rec, payoff.suffix),
        objectOracleIds: [cp.rec.fact.oracleId, payoff.rec.fact.oracleId],
        conditions: [cp.op.statement, payoff.statement],
        event: cp.isWildcard ? `counter:proliferate-${typeTag}` : `counter:${typeTag}`,
      });
    }
    if (cp.isWildcard) {
      for (const pw of planeswalkerCards) {
        addRelation({
          family: "counter-synergy",
          polarity: "synergy",
          reliabilityTier: "unconditional",
          from: abEnd(cp.rec, `instructions/${cp.opIdx}`),
          to: cardEnd(pw),
          objectOracleIds: [cp.rec.fact.oracleId, pw.oracleId],
          conditions: ["Proliferate increases planeswalker loyalty"],
          event: "counter:loyalty",
        });
      }
      for (const saga of sagaCards) {
        addRelation({
          family: "counter-synergy",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from: abEnd(cp.rec, `instructions/${cp.opIdx}`),
          to: cardEnd(saga),
          objectOracleIds: [cp.rec.fact.oracleId, saga.oracleId],
          conditions: ["Proliferate advances Saga lore counters."],
          event: "counter:lore",
        });
      }
    }
  }

  // Stage 4e: `remove-counter` -> Sagas (repeating Saga chapters by removing lore counters) & specialized counter producers
  for (const rem of counterRemovers) {
    if (rem.counterType === null || rem.counterType === "LORE") {
      for (const saga of sagaCards) {
        addRelation({
          family: "counter-synergy",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from: abEnd(rem.rec, `instructions/${rem.opIdx}`),
          to: cardEnd(saga),
          objectOracleIds: [rem.rec.fact.oracleId, saga.oracleId],
          conditions: [rem.statement, "Removing lore counters repeats Saga chapter triggers."],
          event: "counter:lore",
        });
      }
    }
    if (rem.counterType !== null) {
      for (const cp of counterProducers) {
        if (cp.counterType !== rem.counterType && !cp.isWildcard) continue;
        addRelation({
          family: "counter-synergy",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from: abEnd(cp.rec, `instructions/${cp.opIdx}`),
          to: abEnd(rem.rec, `instructions/${rem.opIdx}`),
          objectOracleIds: [cp.rec.fact.oracleId, rem.rec.fact.oracleId],
          conditions: [cp.op.statement, rem.statement],
          event: `counter:${rem.counterType.toLowerCase()}`,
        });
      }
    }
  }

  // 2.7 Count Support (native ForgeCountExpr `Count$Valid ...` -> matching deck cards, strict-synergy!)
  for (const cp of countPayoffs) {
    const matched = evaluateForgeSelectorPool(cp.selector, effectiveFacts, {
      sourceOracleId: cp.rec.fact.oracleId,
      zone: "battlefield",
      mode: "strict-synergy",
      dominantCreatureSubtypes,
    }).matches;
    for (const m of matched) {
      const target = factById.get(m.oracleId);
      if (!target) continue;
      addRelation({
        family: "count-support",
        polarity: "synergy",
        reliabilityTier: m.tier,
        from: cardEnd(target),
        to: abEnd(cp.rec, `instructions/${cp.opIdx}`),
        objectOracleIds: [target.oracleId, cp.rec.fact.oracleId],
        conditions: [cp.statement],
        event: "scales-object-count",
      });
    }
    // Native ForgeTokenSpec -> scaling count payoffs (`token-to-payoff`, e.g., token generators scaling creature/permanent counts)
    for (const tp of tokenProducers) {
      if (
        tp.specs.some((spec) =>
          tokenSpecMatchesSelector(spec, cp.selector, {
            strict: true,
            dominantCreatureSubtypes,
          }),
        )
      ) {
        addRelation({
          family: "token-to-payoff",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from: abEnd(tp.rec, `instructions/${tp.opIdx}`),
          to: abEnd(cp.rec, `instructions/${cp.opIdx}`),
          objectOracleIds: [tp.rec.fact.oracleId, cp.rec.fact.oracleId],
          conditions: [
            `Tokens (${tp.specs.map((s) => s.name).join(", ")}) scale ${cp.statement}`,
          ],
          event: "token-scales-count",
        });
      }
    }
  }

  // 2.11 Untap -> tap-activated mana producers (untap-ramp-synergy)
  for (const u of untappers) {
    const untapSel = u.op.selector ?? u.op.targetSelector;
    const untapText = `${u.op.statement} ${u.rec.ab.description ?? ""}`;
    const landsOnlyText =
      !untapSel &&
      /\buntap\s+(?:up to\s+\w+\s+|all\s+|each\s+|target\s+)?(?:tapped\s+)?lands?\b/i.test(
        untapText,
      ) &&
      !/\b(?:permanent|artifact|creature|nonland)\b/i.test(untapText);
    for (const prod of tapManaProducers) {
      if (landsOnlyText && !prod.rec.fact.faces[0]?.cardTypes.includes("Land")) continue;
      if (untapSel) {
        const match = matchesForgeSelectorOnCard(untapSel, prod.rec.fact, {
          zone: "battlefield",
          sourceOracleId: u.rec.fact.oracleId,
        });
        if (match === false) continue;
      }
      addRelation({
        family: "untap-ramp-synergy",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(u.rec, `instructions/${u.opIdx}`),
        to: abEnd(prod.rec, `instructions/${prod.opIdx}`),
        objectOracleIds: [u.rec.fact.oracleId, prod.rec.fact.oracleId],
        conditions: [u.op.statement, prod.op.statement],
        event: "untaps-mana-producer",
      });
    }
  }

  // 2.12 Landfall supply, Cost reductions, Entry untappers, Payment support
  for (const sup of landRampSuppliers) {
    for (const lf of landfallTriggers) {
      addRelation({
        family: "landfall-supply",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from: abEnd(sup.rec, `instructions/${sup.opIdx}`),
        to: abEnd(lf.rec, "events/0"),
        objectOracleIds: [sup.rec.fact.oracleId, lf.rec.fact.oracleId],
        conditions: [sup.op.statement, lf.statement],
        event: "land-ramp-supply",
      });
    }
  }
  for (const red of costReducers) {
    const hasChosenType = red.selector.rawQualifiers.some((q) => /^ChosenType$/i.test(q.trim()));
    const matched = hasChosenType
      ? evaluateForgeSelectorPool(red.selector, spellCards, {
          sourceOracleId: red.rec.fact.oracleId,
          zone: "stack",
          mode: "strict-synergy",
          dominantCreatureSubtypes,
        }).matches
      : evaluateForgeSelectorPool(red.selector, spellCards, {
          sourceOracleId: red.rec.fact.oracleId,
          zone: "stack",
        }).matchingOracleIds.map((oracleId) => ({ oracleId, tier: "unconditional" as const }));
    for (const m of matched) {
      const sp = factById.get(m.oracleId);
      if (!sp) continue;
      addRelation({
        family: "cost-reduction-synergy",
        polarity: "synergy",
        reliabilityTier: m.tier,
        from: abEnd(red.rec, `instructions/${red.opIdx}`),
        to: cardEnd(sp),
        objectOracleIds: [red.rec.fact.oracleId, sp.oracleId],
        conditions: [red.statement],
        event: "reduces-spell-cost",
      });
    }
  }
  for (const eu of entryUntappers) {
    for (const tl of tappedLands) {
      if (eu.selectorKind === "gate" && !tl.faces[0]?.subtypes.includes("Gate")) continue;
      addRelation({
        family: "entry-replacement",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from: abEnd(eu.rec, "instructions/0"),
        to: cardEnd(tl),
        objectOracleIds: [eu.rec.fact.oracleId, tl.oracleId],
        conditions: [eu.statement],
        event: "untaps-entering-land",
      });
    }
  }

  // Payment support:
  // (a) Eligible permanents feeding non-self sacrifice outlets (`sacrifice-payment`, strict-synergy)
  for (const sac of sacOutlets) {
    const matched = sac.selector
      ? evaluateForgeSelectorPool(sac.selector, permanentCards, {
          sourceOracleId: sac.rec.fact.oracleId,
          zone: "battlefield",
          mode: "strict-synergy",
        }).matches
      : creatureCards.map((c) => ({ oracleId: c.oracleId, tier: "conditional" as const }));
    for (const m of matched.slice(0, 40)) {
      const fodder = factById.get(m.oracleId);
      if (!fodder) continue;
      addRelation({
        family: "payment-support",
        polarity: "synergy",
        reliabilityTier: m.tier === "conditional" ? "conditional" : "conditional",
        from: cardEnd(fodder),
        to: abEnd(sac.rec, `costs/${sac.costIdx}`),
        objectOracleIds: [fodder.oracleId, sac.rec.fact.oracleId],
        conditions: [sac.rec.ab.description ?? "Eligible permanent feeds sacrifice cost"],
        event: "sacrifice-payment",
      });
    }
  }

  // (b) Strong mana producers (>=2 net mana or multi-color ramp) -> expensive spells (MV >= 5), X-spells, or repeatable mana-hungry activated outlets (>=3 mana)
  const heavySpells = spellCards.filter(
    (f) => f.manaValue >= 5 || f.faces.some((face) => face.hasVariableMana),
  );
  const manaHungryOutlets = records.filter(
    (rec) =>
      rec.ab.kind === "activated" &&
      !rec.ab.isManaAbility &&
      !rec.ab.costs?.sacrificesSelf &&
      ((rec.ab.costs?.totalManaValue ?? 0) >= 3 ||
        (rec.ab.costs?.items.some((c) => c.kind === "mana" && c.hasX) ?? false)),
  );
  for (const prod of basic.capabilityFeatures.manaProducers) {
    if (prod.netManaAmount < 2 && prod.producedColors.length < 2) continue;
    const prodFact = factById.get(prod.oracleId);
    if (!prodFact) continue;

    // Stage 2d: Check `manaProduction.restrictValid` on the producer's Forge mana ops.
    const prodIr = ctx.forgeCardsByOracle.get(prod.oracleId);
    let restriction: ParsedManaRestriction | null = null;
    if (prodIr) {
      let hasUnrestrictedQualifying = false;
      const restrictedStrings: string[] = [];
      for (const face of prodIr.faces) {
        for (const ab of face.abilities) {
          for (const op of ab.operations) {
            if (op.op !== "add-mana" || !op.manaProduction) continue;
            const mp = op.manaProduction;
            const qualifies =
              mp.colors.length >= 2 ||
              mp.kind === "any-color" ||
              mp.kind === "commander-colors" ||
              mp.amount.kind === "valid-count" ||
              mp.amount.kind === "devotion" ||
              (mp.amount.kind === "constant" && mp.amount.value >= 2);
            if (!qualifies) continue;
            if (!mp.restrictValid) {
              hasUnrestrictedQualifying = true;
            } else {
              restrictedStrings.push(mp.restrictValid);
            }
          }
        }
      }
      if (!hasUnrestrictedQualifying && restrictedStrings.length > 0) {
        const mergedSpell: ParsedManaRestriction["spellMatchers"] = [];
        const mergedAct: ParsedManaRestriction["activatedMatchers"] = [];
        for (const r of restrictedStrings) {
          const parsed = parseManaRestriction(r, dominantCreatureSubtypes);
          mergedSpell.push(...parsed.spellMatchers);
          mergedAct.push(...parsed.activatedMatchers);
        }
        restriction = { spellMatchers: mergedSpell, activatedMatchers: mergedAct };
      }
    }

    for (const sp of heavySpells) {
      if (
        restriction &&
        !restriction.spellMatchers.some((fn) => fn(sp, prodFact.oracleId))
      ) {
        continue;
      }
      addRelation({
        family: "payment-support",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: cardEnd(prodFact),
        to: cardEnd(sp),
        objectOracleIds: [prodFact.oracleId, sp.oracleId],
        conditions: [
          sp.faces.some((face) => face.hasVariableMana)
            ? "Ramp scales X-cost spell"
            : `Ramp accelerates high-MV spell (MV ${sp.manaValue})`,
        ],
        event: "accelerates-casting",
      });
    }
    for (const outlet of manaHungryOutlets) {
      if (
        restriction &&
        !restriction.activatedMatchers.some((fn) => fn(outlet.fact, prodFact.oracleId))
      ) {
        continue;
      }
      addRelation({
        family: "payment-support",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: cardEnd(prodFact),
        to: abEnd(outlet, "costs/0"),
        objectOracleIds: [prodFact.oracleId, outlet.fact.oracleId],
        conditions: [
          `Ramp funds repeatable activated ability (${outlet.ab.costs?.raw ?? "mana cost"})`,
        ],
        event: "accelerates-activation",
      });
    }
  }
}
