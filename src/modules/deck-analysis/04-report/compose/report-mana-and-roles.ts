import type { RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../01-basic-analysis/basic-v2";
import {
  classifyFastManaLand,
  computeManaCostMv,
  getCurveDisplayCost,
  getEffectiveCastableCost,
  isAlwaysTappedLandCard,
  isTrueFastManaProducer,
} from "../../01-basic-analysis/mana-v2";
import { computeMoxfieldCardTypeBreakdown } from "../../01-basic-analysis/roles/role-taxonomy-v3";
import type { ReviewEvaluationHandoff } from "../../03-review-and-evaluation/contracts";
import {
  detectDecisiveNonComboClosers,
  isFreeAlternativeCostCard,
} from "../../03-review-and-evaluation/evaluation/feature-aggregate-v2";
import {
  fineRoleSummaryEntrySchema,
  functionalRoleBreakdownSchema,
  manaBaseDeepDiveSchema,
  situationalCostSpellReportSchema,
  type FineRoleSummaryEntry,
  type FunctionalRoleBreakdown,
  type FunctionalRoleCardEntry,
  type ManaBaseDeepDive,
  type ReportPolicyV2,
  type ResolvedCardRef,
  type SituationalCostSpellReport,
  type TutorSearchPoolEntry,
} from "../contracts";
import {
  COLOR_ORDER,
  MANA_COLOR_ORDER,
  formatFineRoleLabel,
  formatMajorCategoryLabel,
  formatSearchStatusLabel,
  formatSituationalScopeLabel,
  formatSubRoleLabel,
  isFreeAltCost,
  round2,
  round4,
  sanitizePlayerProse,
} from "./report-labels";

export function buildManaBaseDeepDive(
  basic: BasicAnalysisHandoffV7,
  reviewHandoff: ReviewEvaluationHandoff,
  policy: ReportPolicyV2,
  resolve: (oracleId: string, contextLabel: string) => ResolvedCardRef,
  resolveMany: (oracleIds: readonly string[], contextLabel: string) => ResolvedCardRef[],
): ManaBaseDeepDive {
  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const allCards = [...basic.snapshot.commanders, ...basic.snapshot.mainboard];
  const totalDeckCards = allCards.reduce((sum, c) => sum + c.quantity, 0);

  // Mana curve histogram (nonlands) + median MV + free alt-cost spells.
  const buckets = new Map<ManaBaseDeepDive["manaCurve"][number]["bucket"], number>([
    ["0", 0],
    ["1", 0],
    ["2", 0],
    ["3", 0],
    ["4", 0],
    ["5", 0],
    ["6", 0],
    ["7+", 0],
  ]);
  const nonlandMvs: number[] = [];
  const freeSpellIds: string[] = [];
  const typeCounts = new Map<string, number>();
  const primaryTypeOrder = [
    "Creature",
    "Instant",
    "Sorcery",
    "Artifact",
    "Enchantment",
    "Planeswalker",
    "Battle",
    "Land",
  ];

  for (const card of allCards) {
    const fact = factByOracle.get(card.oracleId);
    const frontTypes =
      fact?.faces[0]?.cardTypes ??
      (card.faceData[0]?.typeLine ?? card.typeLine).split("—")[0].split(/\s+/);
    const isLand = frontTypes.includes("Land");

    for (const t of primaryTypeOrder) {
      if (frontTypes.includes(t)) {
        typeCounts.set(t, (typeCounts.get(t) ?? 0) + card.quantity);
      }
    }

    if (!isLand) {
      const castMv = getCurveDisplayCost(fact ?? card).manaValue;
      const mv = Math.max(0, Math.round(castMv));
      const key = (mv >= 7 ? "7+" : String(mv)) as ManaBaseDeepDive["manaCurve"][number]["bucket"];
      buckets.set(key, (buckets.get(key) ?? 0) + card.quantity);
      for (let i = 0; i < card.quantity; i += 1) nonlandMvs.push(castMv);
      if (fact && isFreeAltCost(fact)) freeSpellIds.push(card.oracleId);
    }
  }

  nonlandMvs.sort((a, b) => a - b);
  const nonlandTotal = Math.max(1, nonlandMvs.length);
  const medianNonlandManaValue =
    nonlandMvs.length === 0
      ? 0
      : nonlandMvs.length % 2 === 1
        ? nonlandMvs[(nonlandMvs.length - 1) / 2]
        : (nonlandMvs[nonlandMvs.length / 2 - 1] + nonlandMvs[nonlandMvs.length / 2]) / 2;

  const manaCurve = [...buckets.entries()].map(([bucket, count]) => ({
    bucket,
    count,
    share: round4(count / nonlandTotal),
  }));

  const moxTypes = computeMoxfieldCardTypeBreakdown(basic.cardFacts);
  const typeBreakdown = primaryTypeOrder
    .filter((t) => (moxTypes.counts[t] ?? typeCounts.get(t) ?? 0) > 0)
    .map((cardType) => {
      const count = moxTypes.counts[cardType] ?? typeCounts.get(cardType) ?? 0;
      return { cardType, count, share: round4(count / Math.max(1, totalDeckCards)) };
    });

  // Color pip demand vs. source supply.
  const totalPips = MANA_COLOR_ORDER.reduce(
    (sum, c) => sum + (basic.manaAnalysis.pipDemand[c] ?? 0),
    0,
  );
  const identitySet = new Set(basic.snapshot.commanders.flatMap((c) => c.colorIdentity));
  const colorBreakdown = MANA_COLOR_ORDER.filter(
    (c) =>
      identitySet.has(c) ||
      (basic.manaAnalysis.pipDemand[c] ?? 0) > 0 ||
      (basic.manaAnalysis.landSources[c] ?? 0) > 0,
  ).map((color) => {
    const pipDemand = round2(basic.manaAnalysis.pipDemand[color] ?? 0);
    const landSources = Math.round(basic.manaAnalysis.landSources[color] ?? 0);
    const producerSources = Math.round(basic.manaAnalysis.producerSources[color] ?? 0);
    return {
      color,
      pipDemand,
      pipShare: totalPips > 0 ? round4(pipDemand / totalPips) : 0,
      landSources,
      producerSources,
      totalSources: landSources + producerSources,
    };
  });

  // Always-tapped land cards (unified with D-12 classifyLandEntryProfile so summary count and card list always match).
  const alwaysTappedIds = basic.snapshot.mainboard
    .filter((card) => isAlwaysTappedLandCard(card))
    .map((c) => c.oracleId);

  const untapperIds = basic.capabilityFeatures.entryUntappers.map((u) => u.oracleId);
  const battlefieldLandGrants = basic.staticCharacteristics.battlefieldContinuousGrants.map(
    (g) => ({
      source: resolve(g.sourceOracleId, "manaBase.battlefieldLandGrants"),
      effectKind: g.effectKind,
      grantedSubtypes: [...g.grantedSubtypes],
      statement: g.statement,
    }),
  );

  // Situational self-cost-reduction spells (e.g. Blasphemous Act, Treasure Cruise, The Great Henge)
  // analyzed across empty / moderate / crowded scenarios with colored-pip floors preserved.
  const situationalCostSpells: SituationalCostSpellReport[] = basic.manaAnalysis.cards
    .filter((c) => Boolean(c.situationalCost))
    .map((c) => {
      const fact = factByOracle.get(c.oracleId);
      const sit = c.situationalCost!;
      return situationalCostSpellReportSchema.parse({
        card: resolve(c.oracleId, "manaBase.situationalCostSpells"),
        printedCost: fact?.faces[0]?.manaCost ?? null,
        printedManaValue: sit.printedManaValue,
        scope: sit.scope,
        scopeLabel: formatSituationalScopeLabel(sit.scope),
        reductionTarget: sit.ruleSnippet,
        minColoredMana: sit.minColoredMana,
        unconditionalOnCurveProbability: round4(c.producerAwareOnCurve),
        scenarios: sit.examples.map((s) => ({
          label: s.label,
          assumedCount: s.assumedUnits,
          effectiveManaCost: s.effectiveManaCostLabel,
          effectiveManaValue: Math.round(s.effectiveManaValue),
          targetTurn: s.targetTurn,
          producerAwareProbability: round4(s.producerAwareProbability),
        })),
      });
    })
    .sort(
      (a, b) => b.printedManaValue - a.printedManaValue || a.card.name.localeCompare(b.card.name),
    );

  // Castability bottlenecks (lowest producerAwareOnCurve non-free castable spells).
  // Exclude high-MV self-cost-reduction spells (e.g. Vanquish the Horde, Blasphemous Act, Treasure Cruise)
  // whose reduced floor is significantly cheaper than printed MV — they are shown in the dedicated Situational Cost table instead.
  const castabilityBottlenecks = basic.manaAnalysis.cards
    .filter((c) => {
      const fact = factByOracle.get(c.oracleId);
      if (fact && isFreeAltCost(fact) && fact.manaValue >= 3) return false;
      if (
        c.situationalCost &&
        c.situationalCost.printedManaValue >= 5 &&
        (c.situationalCost.examples.some(
          (s) => s.assumedUnits > 0 && s.producerAwareProbability >= 0.7,
        ) ||
          c.situationalCost.minColoredMana <= c.situationalCost.printedManaValue - 3)
      ) {
        return false;
      }
      return c.targetTurn >= 2 && c.producerAwareOnCurve < 0.85;
    })
    .sort((a, b) => a.producerAwareOnCurve - b.producerAwareOnCurve || a.name.localeCompare(b.name))
    .slice(0, policy.maxCastabilityBottlenecks)
    .map((c) => {
      const fact = factByOracle.get(c.oracleId);
      const effCast = fact ? getEffectiveCastableCost(fact) : null;
      return {
        card: resolve(c.oracleId, "manaBase.castabilityBottlenecks"),
        manaCost: effCast?.manaCost ?? fact?.faces[0]?.manaCost ?? null,
        targetTurn: c.targetTurn,
        landOnlyOnCurve: round4(c.landOnlyOnCurve),
        tappedAdjustedOnCurve: round4(c.tappedAdjustedOnCurve),
        producerAwareOnCurve: round4(c.producerAwareOnCurve),
      };
    });

  // Acceleration profile — unified Fast Mana (mana-positive or 0-MV immediate spells/rocks/rituals of any MV + Fast Mana Lands).
  const fastManaProducers = basic.capabilityFeatures.manaProducers.filter((p) => {
    const fact = factByOracle.get(p.oracleId);
    return fact ? isTrueFastManaProducer(p, fact) : p.manaValue <= 1;
  });
  const fastManaLandFacts = basic.cardFacts.filter(
    (f) => f.faces[0]?.cardTypes.includes("Land") && classifyFastManaLand(f) !== null,
  );
  const fastManaOracleSet = new Set([
    ...fastManaProducers.map((p) => p.oracleId),
    ...fastManaLandFacts.map((f) => f.oracleId),
  ]);
  const twoMvProducers = basic.capabilityFeatures.manaProducers.filter(
    (p) => !fastManaOracleSet.has(p.oracleId) && p.manaValue > 1 && p.manaValue <= 2,
  );
  const threePlusProducers = basic.capabilityFeatures.manaProducers.filter(
    (p) => !fastManaOracleSet.has(p.oracleId) && p.manaValue > 2,
  );
  const rituals = basic.capabilityFeatures.manaProducers.filter((p) => p.consumesSource);
  const turn4Drop = basic.manaAnalysis.landDrops.find((l) => l.turn === 4)?.probability ?? 0;

  // M1 opening-hand & mana-screw profile (combining D-12 openingManaProfile + D-14 manaScrewProfile).
  const rawOpen = basic.manaAnalysis.openingManaProfile;
  const screw = reviewHandoff.internal.jointFeasibility.manaScrewProfile;
  const openingManaProfile =
    rawOpen || screw
      ? {
          totalLandSources: screw?.totalLandSources ?? rawOpen!.totalLandSources,
          weightedFastManaSources: round2(
            screw?.weightedFastManaSources ?? rawOpen!.weightedFastManaSources,
          ),
          effectiveOpeningManaSources: round2(
            screw?.effectiveOpeningManaSources ?? rawOpen!.effectiveOpeningManaSources,
          ),
          mulliganAdjustedUnkeepableProb: round4(
            screw?.mulliganAdjustedUnkeepableProb ??
              rawOpen!.withOneFreeMulligan.underTwoManaProbability,
          ),
          mulliganAdjustedZeroLandProb: round4(
            screw?.mulliganAdjustedZeroLandProb ?? rawOpen!.withOneFreeMulligan.zeroLandProbability,
          ),
          screwRiskLevel: screw?.riskLevel ?? "none",
          effectiveScrewRisk: round4(
            screw?.effectiveScrewRisk ?? rawOpen!.withOneFreeMulligan.underTwoManaProbability,
          ),
          landDiscardFrictionCards: resolveMany(
            screw?.landDiscardFrictionOracleIds ?? rawOpen?.landDiscardFrictionOracleIds ?? [],
            "manaBase.landDiscardFriction",
          ),
        }
      : undefined;

  // 3-tier CR Mana Value profile (Non-Stack Rules MV / Spell Stack MV / Actual Mana Spent Floor).
  const rawMvProf = basic.manaAnalysis.manaValueProfile;
  let manaValueProfile: ManaBaseDeepDive["manaValueProfile"];
  if (rawMvProf) {
    const nonlandManaCards = basic.manaAnalysis.cards.filter((c) => {
      const f = factByOracle.get(c.oracleId);
      return Boolean(f && !f.faces[0]?.cardTypes.includes("Land"));
    });
    const nlCopies = Math.max(
      1,
      nonlandManaCards.reduce((s, c) => s + c.quantity, 0),
    );
    const spellStackAvgMv = round2(
      nonlandManaCards.reduce(
        (s, c) => s + (c.spellStackManaValue ?? c.castableManaValue ?? 0) * c.quantity,
        0,
      ) / nlCopies,
    );
    const effectiveSpentAvgMv = round2(
      nonlandManaCards.reduce(
        (s, c) => s + (c.effectiveManaSpentFloor ?? c.castableManaValue ?? 0) * c.quantity,
        0,
      ) / nlCopies,
    );
    manaValueProfile = {
      castableAvgMv: round2(rawMvProf.averageCastableNonlandMv),
      rulesAvgMv: round2(rawMvProf.averageRulesNonlandMv),
      spellStackAvgMv,
      effectiveSpentAvgMv,
      highRulesMvCount: rawMvProf.highRulesMvCardCount,
      zeroSpentSpellCount: rawMvProf.freeOrZeroManaSpentSpellCount,
      caresAboutCardRulesMvCards: resolveMany(
        rawMvProf.caresAboutCardRulesMvOracleIds,
        "manaBase.caresRulesMv",
      ),
      caresAboutSpellStackMvCards: resolveMany(
        rawMvProf.caresAboutSpellStackMvOracleIds,
        "manaBase.caresStackMv",
      ),
      caresAboutManaSpentCards: resolveMany(
        rawMvProf.caresAboutManaSpentOracleIds,
        "manaBase.caresSpentMv",
      ),
    };
  }

  return manaBaseDeepDiveSchema.parse({
    manaCurve,
    averageNonlandManaValue: reviewHandoff.internal.featureVector.features.averageNonlandManaValue,
    medianNonlandManaValue: round2(medianNonlandManaValue),
    earlySpellDensity: reviewHandoff.internal.featureVector.features.earlySpellDensity,
    freeAlternativeCostSpells: resolveMany(freeSpellIds, "manaBase.freeAlternativeCostSpells"),
    typeBreakdown,
    landDropTimeline: basic.manaAnalysis.landDrops.map((l) => ({
      turn: l.turn,
      probability: round4(l.probability),
    })),
    colorBreakdown,
    landSummary: {
      totalLandSources: basic.manaAnalysis.quantities.totalLandSources,
      frontLandCount: basic.manaAnalysis.quantities.frontLandCount,
      mdfcBackLandCount: basic.manaAnalysis.quantities.mdfcBackLandCount,
      untappedLands: basic.manaAnalysis.quantities.untappedLands,
      conditionalTappedLands: basic.manaAnalysis.quantities.conditionalTappedLands,
      alwaysTappedLands: basic.manaAnalysis.quantities.alwaysTappedLands,
      bounceLands: basic.manaAnalysis.quantities.bounceLands,
      fetchLands: basic.manaAnalysis.quantities.fetchLands,
      nonlandProducers: basic.manaAnalysis.quantities.nonlandProducers,
      turn4LandDropProbability: round4(turn4Drop),
      alwaysTappedLandCards: resolveMany(alwaysTappedIds, "manaBase.alwaysTappedLandCards"),
      entryUntappers: resolveMany(untapperIds, "manaBase.entryUntappers"),
      battlefieldLandGrants,
    },
    castabilityBottlenecks,
    ...(situationalCostSpells.length > 0 ? { situationalCostSpells } : {}),
    ...(openingManaProfile ? { openingManaProfile } : {}),
    ...(manaValueProfile ? { manaValueProfile } : {}),
    accelerationProfile: {
      fastManaZeroOneMvCount:
        fastManaProducers.reduce((sum, p) => sum + p.quantity, 0) +
        fastManaLandFacts.reduce((sum, f) => sum + f.quantity, 0),
      twoMvRampCount: twoMvProducers.reduce((sum, p) => sum + p.quantity, 0),
      threePlusMvRampCount: threePlusProducers.reduce((sum, p) => sum + p.quantity, 0),
      ritualBurstCount: rituals.reduce((sum, p) => sum + p.quantity, 0),
      costReductionCount: basic.capabilityFeatures.costReductions.reduce(
        (sum, c) => sum + c.quantity,
        0,
      ),
      fastManaCards: resolveMany([...fastManaOracleSet], "manaBase.fastManaCards"),
      costReductionSummaries: basic.capabilityFeatures.costReductions.map((cr) => {
        const matchingCopyCount = cr.matchingOracleIds.reduce(
          (sum, id) => sum + (factByOracle.get(id)?.quantity ?? 1),
          0,
        );
        return {
          card: resolve(cr.oracleId, "manaBase.costReductions"),
          genericAmount: cr.genericAmount,
          matchingCardCount: cr.matchingOracleIds.length,
          matchingCopyCount,
          statement: sanitizePlayerProse(cr.statement),
        };
      }),
    },
  });
}

export function buildFunctionalRoles(
  basic: BasicAnalysisHandoffV7,
  reviewHandoff: ReviewEvaluationHandoff,
  resolve: (oracleId: string, contextLabel: string) => ResolvedCardRef,
  resolveMany: (oracleIds: readonly string[], contextLabel: string) => ResolvedCardRef[],
): FunctionalRoleBreakdown {
  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const commanderIds = new Set(basic.snapshot.commanders.map((c) => c.oracleId));
  const fineRolesRaw = basic.capabilityFeatures.fineRoles ?? [];

  const fineEntriesByRoleAndOracle = new Map<string, typeof fineRolesRaw>();
  for (const fr of fineRolesRaw) {
    const k = `${fr.majorCategory}::${fr.oracleId}`;
    const arr = fineEntriesByRoleAndOracle.get(k) ?? [];
    arr.push(fr);
    fineEntriesByRoleAndOracle.set(k, arr);
  }

  const buildRoleCards = (
    roleName: "draw-selection" | "mana-acceleration" | "interaction" | "tutor" | "recursion",
  ): FunctionalRoleCardEntry[] => {
    const byOracle = new Map<
      string,
      {
        repeatable: boolean;
        subRoles: Set<string>;
        fineRoles: Set<string>;
        agency?: "self-contained" | "opponent-driven" | "setup-dependent";
        drawQuality?:
          | "selection-plus-draw"
          | "blind-draw"
          | "pure-topdeck-selection"
          | "impulse-or-topdeck-play";
      }
    >();
    for (const r of basic.capabilityFeatures.roles) {
      if (r.role !== roleName) continue;
      if (r.status === "unresolved") continue;
      const prev = byOracle.get(r.oracleId) ?? {
        repeatable: false,
        subRoles: new Set<string>(),
        fineRoles: new Set<string>(),
      };
      // For draw-selection, mark repeatable ★ strictly for repeatable hand-replenishing draw (not pure topdeck scry/surveil).
      const fineForCard = fineEntriesByRoleAndOracle.get(`${roleName}::${r.oracleId}`) ?? [];
      const isPureTopdeckOnly =
        roleName === "draw-selection" &&
        fineForCard.length > 0 &&
        fineForCard.every((fr) => fr.structuralTraits?.drawQuality === "pure-topdeck-selection");
      const countsAsRepeatable =
        roleName === "draw-selection"
          ? r.repeatable && r.subRole === "card-advantage" && !isPureTopdeckOnly
          : r.repeatable;
      prev.repeatable = prev.repeatable || countsAsRepeatable;
      if (r.subRole) prev.subRoles.add(r.subRole);
      byOracle.set(r.oracleId, prev);
    }
    for (const fr of fineRolesRaw) {
      if (fr.majorCategory !== roleName) continue;
      // Keep dual/fixing lands in Detailed Role Breakdown ("Mana Fixing") rather than bloating Mana Acceleration.
      if (roleName === "mana-acceleration" && fr.fineRole === "mana-fixing") continue;
      const prev = byOracle.get(fr.oracleId) ?? {
        repeatable: false,
        subRoles: new Set<string>(),
        fineRoles: new Set<string>(),
      };
      prev.fineRoles.add(fr.fineRole);
      if (roleName === "draw-selection") {
        if (fr.repeatable && fr.structuralTraits?.drawQuality !== "pure-topdeck-selection") {
          prev.repeatable = true;
        }
        const dq = fr.structuralTraits?.drawQuality;
        if (dq) {
          // Prefer hand-replenishing quality over pure-topdeck if a card has both.
          if (!prev.drawQuality || prev.drawQuality === "pure-topdeck-selection") {
            prev.drawQuality = dq;
          }
        }
      } else if (fr.repeatable) {
        prev.repeatable = true;
      }
      const ag = fr.structuralTraits?.agency;
      if (ag) {
        if (!prev.agency || prev.agency === "setup-dependent" || ag === "opponent-driven") {
          prev.agency = ag;
        }
      }
      byOracle.set(fr.oracleId, prev);
    }

    return [...byOracle.entries()]
      .filter(([, info]) => {
        if (roleName !== "draw-selection") return true;
        // Pure topdeck scry/surveil cards with 0 cards drawn (e.g. Twilight Diviner, Crystal Ball, Faerie Seer)
        // belong in Detailed Functional Role Breakdown ("Card Selection"), not "Card Draw & Advantage".
        if (
          info.drawQuality === "pure-topdeck-selection" &&
          !info.subRoles.has("card-advantage") &&
          ![...info.fineRoles].some((fr) => fr !== "card-selection")
        ) {
          return false;
        }
        return true;
      })
      .map(([oracleId, info]) => {
        const fact = factByOracle.get(oracleId);
        const displayCost =
          fact && !fact.faces[0]?.cardTypes.includes("Land") ? getCurveDisplayCost(fact) : null;
        const isInstantOrFlash = Boolean(
          fact?.faces.some(
            (face) =>
              face.cardTypes.includes("Instant") || /\bflash\b/i.test(face.oracleText ?? ""),
          ),
        );
        return {
          card: resolve(oracleId, `functionalRoles:${roleName}`),
          manaValue: displayCost ? displayCost.manaValue : (fact?.manaValue ?? 0),
          manaCost: displayCost?.manaCost ?? fact?.faces[0]?.manaCost ?? null,
          repeatable: info.repeatable,
          isCommander: commanderIds.has(oracleId),
          isInstantOrFlash,
          isFreeAltCost: Boolean(fact && isFreeAltCost(fact)),
          subRoles: [...info.subRoles].sort(),
          ...(info.fineRoles.size > 0 ? { fineRoles: [...info.fineRoles].sort() } : {}),
          ...(info.agency ? { agency: info.agency } : {}),
          ...(info.drawQuality ? { drawQuality: info.drawQuality } : {}),
        };
      })
      .sort((a, b) => a.manaValue - b.manaValue || a.card.name.localeCompare(b.card.name));
  };

  const drawCards = buildRoleCards("draw-selection");
  const rampCards = buildRoleCards("mana-acceleration");
  const interactionCards = buildRoleCards("interaction");
  const tutorCards = buildRoleCards("tutor");
  const recursionCards = buildRoleCards("recursion");

  const subRoleMap = new Map<string, Set<string>>();
  for (const r of basic.capabilityFeatures.roles) {
    if (r.role === "interaction" && r.subRole) {
      const set = subRoleMap.get(r.subRole) ?? new Set<string>();
      set.add(r.oracleId);
      subRoleMap.set(r.subRole, set);
    }
  }
  for (const fr of fineRolesRaw) {
    if (fr.majorCategory !== "interaction") continue;
    const mapped =
      fr.fineRole === "stack-redirect" || fr.fineRole === "protection-evasion"
        ? "protection"
        : fr.fineRole === "spot-removal" || fr.fineRole === "edict"
          ? "single-removal"
          : fr.fineRole === "board-wipe"
            ? "board-wipe"
            : fr.fineRole === "counterspell"
              ? "counterspell"
              : fr.fineRole === "graveyard-hate"
                ? "graveyard-hate"
                : fr.fineRole === "stax" || fr.fineRole === "taxes" || fr.fineRole === "mld"
                  ? "stax-lock"
                  : fr.fineRole === "theft"
                    ? "theft-control"
                    : null;
    if (mapped) {
      const set = subRoleMap.get(mapped) ?? new Set<string>();
      set.add(fr.oracleId);
      subRoleMap.set(mapped, set);
    }
  }
  const bySubRole = [...subRoleMap.entries()]
    .map(([subRole, ids]) => ({
      subRole,
      count: ids.size,
      cards: resolveMany([...ids], `interaction-subrole:${subRole}`),
    }))
    .sort((a, b) => b.count - a.count || a.subRole.localeCompare(b.subRole));

  // Build 8x56 structured fine-role summary for Section 4 & P-52 Assistant Pack.
  const fineGroupMap = new Map<
    string,
    {
      majorCategory: FineRoleSummaryEntry["majorCategory"];
      fineRole: string;
      oracleIds: Set<string>;
      repeatableIds: Set<string>;
      setupDependentCount: number;
      opponentDrivenCount: number;
      selectionPlusDrawCount: number;
      pureTopdeckCount: number;
    }
  >();
  for (const fr of fineRolesRaw) {
    const key = `${fr.majorCategory}::${fr.fineRole}`;
    const entry = fineGroupMap.get(key) ?? {
      majorCategory: fr.majorCategory,
      fineRole: fr.fineRole,
      oracleIds: new Set<string>(),
      repeatableIds: new Set<string>(),
      setupDependentCount: 0,
      opponentDrivenCount: 0,
      selectionPlusDrawCount: 0,
      pureTopdeckCount: 0,
    };
    const isNewOracle = !entry.oracleIds.has(fr.oracleId);
    entry.oracleIds.add(fr.oracleId);
    if (fr.repeatable && fr.structuralTraits?.drawQuality !== "pure-topdeck-selection") {
      entry.repeatableIds.add(fr.oracleId);
    }
    if (isNewOracle) {
      if (
        fr.structuralTraits?.agency === "setup-dependent" ||
        fr.efficiencyHint === "passive-engine"
      )
        entry.setupDependentCount += 1;
      if (fr.structuralTraits?.agency === "opponent-driven" && fr.repeatable)
        entry.opponentDrivenCount += 1;
      if (fr.structuralTraits?.drawQuality === "selection-plus-draw")
        entry.selectionPlusDrawCount += 1;
      if (fr.structuralTraits?.drawQuality === "pure-topdeck-selection")
        entry.pureTopdeckCount += 1;
    }
    fineGroupMap.set(key, entry);
  }
  const majorOrder: Record<FineRoleSummaryEntry["majorCategory"], number> = {
    "mana-acceleration": 0,
    "draw-selection": 1,
    tutor: 2,
    recursion: 3,
    interaction: 4,
    "win-condition": 5,
    "engine-synergy": 6,
    "utility-tempo": 7,
  };
  const fineRoleSummary: FineRoleSummaryEntry[] = [...fineGroupMap.values()]
    .map((g) => {
      const notes: string[] = [];
      if (g.opponentDrivenCount > 0)
        notes.push(`${g.opponentDrivenCount} opponent-driven repeatable engine(s)`);
      if (g.selectionPlusDrawCount > 0) notes.push(`${g.selectionPlusDrawCount} selection+draw`);
      if (g.pureTopdeckCount > 0)
        notes.push(`${g.pureTopdeckCount} topdeck-only (not hand replenishment)`);
      if (g.majorCategory === "interaction" && g.setupDependentCount > 0) {
        notes.push(`${g.setupDependentCount} setup-dependent incidental trigger(s)`);
      }
      return fineRoleSummaryEntrySchema.parse({
        majorCategory: g.majorCategory,
        majorLabel: formatMajorCategoryLabel(g.majorCategory),
        fineRole: g.fineRole,
        fineLabel: formatFineRoleLabel(g.fineRole),
        count: g.oracleIds.size,
        repeatableCount: g.repeatableIds.size,
        cards: resolveMany([...g.oracleIds], `fineRole:${g.fineRole}`),
        ...(notes.length > 0 ? { traitsNote: notes.join("; ") } : {}),
      });
    })
    .sort(
      (a, b) =>
        majorOrder[a.majorCategory] - majorOrder[b.majorCategory] ||
        b.count - a.count ||
        a.fineLabel.localeCompare(b.fineLabel),
    );

  // Tutor / search pools with flexible flag, activation cost (for land tutors), multi-ability labels, and sample targets.
  const searchPoolOracleIds = new Set<string>();
  const tutorableOracleSet = new Set<string>();
  const searchPools: TutorSearchPoolEntry[] = [];
  const poolCountByOracle = new Map<string, number>();
  for (const pool of basic.staticSearchPools) {
    poolCountByOracle.set(pool.oracleId, (poolCountByOracle.get(pool.oracleId) ?? 0) + 1);
  }
  const seenMultiPoolIndex = new Map<string, number>();

  const extractLandSearchActivationCost = (oracleText: string): number | undefined => {
    for (const line of oracleText.split(/\r?\n/)) {
      const colonIdx = line.indexOf(":");
      if (colonIdx <= 0) continue;
      const effectPart = line.slice(colonIdx + 1);
      if (!/\bsearch\s+your\s+library\b/i.test(effectPart)) continue;
      const costPart = line.slice(0, colonIdx);
      const manaTokens =
        costPart.match(/\{[^}]+\}/g)?.filter((tok) => !/^\{[TQ]\}$/i.test(tok)) ?? [];
      if (manaTokens.length === 0) return 0;
      return Math.round(computeManaCostMv(manaTokens.join("")));
    }
    return undefined;
  };

  const deriveMultiSearchAbilityLabel = (
    pool: BasicAnalysisHandoffV7["staticSearchPools"][number],
    candidates: ReadonlyArray<BasicAnalysisHandoffV7["cardFacts"][number]>,
    idx: number,
  ): string => {
    const q = (pool.qualifier ?? "").trim();
    if (q.length > 0) {
      const clean = q
        .replace(/^search\s+(?:your\s+)?library\s+for\s+(?:up\s+to\s+\w+\s+|a|an)?\s*/i, "")
        .replace(/\s+cards?$/i, "")
        .trim();
      if (clean.length > 0 && clean.length <= 36) {
        return clean.charAt(0).toUpperCase() + clean.slice(1);
      }
    }
    if (candidates.length > 0) {
      const allLands = candidates.every((c) => c.faces[0]?.cardTypes.includes("Land"));
      if (allLands) {
        const allBasicOrPlanet = candidates.every(
          (c) =>
            c.faces[0]?.supertypes.includes("Basic") ||
            (c.faces[0]?.subtypes ?? []).includes("Planet"),
        );
        const hasPlanet = candidates.some((c) => (c.faces[0]?.subtypes ?? []).includes("Planet"));
        const allGates = candidates.every((c) => (c.faces[0]?.subtypes ?? []).includes("Gate"));
        if (allGates) return "Gate";
        if (allBasicOrPlanet && hasPlanet) return "Basic / Planet";
        if (allBasicOrPlanet) return "Basic Land";
        return "Any Land";
      }
      const sharedTypes = [
        "Creature",
        "Artifact",
        "Enchantment",
        "Instant",
        "Sorcery",
        "Planeswalker",
      ].filter((t) => candidates.every((c) => c.faces[0]?.cardTypes.includes(t)));
      if (sharedTypes.length > 0) return sharedTypes.join(" / ");
    }
    return `Ability ${idx + 1}`;
  };

  for (const pool of basic.staticSearchPools) {
    const sourceFact = factByOracle.get(pool.oracleId);
    const qual = (pool.qualifier ?? "").toLowerCase();
    const combinedOracleText = (sourceFact?.faces ?? []).map((f) => f.oracleText ?? "").join("\n");
    const hasOwnLibrarySearch = /\bsearch(?:es)?\s+your\s+library\b/i.test(combinedOracleText);
    const hasOpponentCompensationSearch =
      /\btargeted permanent controller|opponent's library\b/i.test(qual) ||
      (!hasOwnLibrarySearch &&
        /\b(?:its\s+controller|that\s+player|that\s+(?:creature|permanent|land)'s\s+controller|each\s+player\s+(?:whose|who\s+controlled)|an\s+opponent)\b[^.\n]*\bsearch(?:es)?\s+their\s+library\b/i.test(
          combinedOracleText,
        )) ||
      (!hasOwnLibrarySearch &&
        pool.status === "depends-on-target" &&
        /\b(?:destroy|exile)\s+target\b/i.test(combinedOracleText) &&
        /\bsearch(?:es)?\s+their\s+library\b/i.test(combinedOracleText));
    // Opponent-compensation removal spells (e.g. Assassin's Trophy, Boseiju, Who Endures, Path to Exile,
    // Sundering Eruption) give the targeted permanent's controller a land search — never list them as player tutors.
    if (hasOpponentCompensationSearch) continue;
    searchPoolOracleIds.add(pool.oracleId);
    const isOpponentOnly = false;
    const candidateIds = pool.candidateOracleIds ?? [];
    const candidates = candidateIds
      .map((id) => factByOracle.get(id))
      .filter((f): f is NonNullable<typeof f> => Boolean(f));
    const hasNonlandTarget = candidates.some((c) => !c.faces[0]?.cardTypes.includes("Land"));
    const isLandSource = Boolean(sourceFact?.faces[0]?.cardTypes.includes("Land"));
    const isBasicFetchland =
      isLandSource &&
      /\b(?:plains|island|swamp|mountain|forest)\b/i.test(sourceFact?.faces[0]?.oracleText ?? "") &&
      !hasNonlandTarget;
    const hasUtilityNonBasicLand = candidates.some(
      (c) =>
        c.faces[0]?.cardTypes.includes("Land") &&
        !c.faces[0]?.supertypes.includes("Basic") &&
        !(c.faces[0]?.subtypes ?? []).every((st) =>
          ["Plains", "Island", "Swamp", "Mountain", "Forest"].includes(st),
        ),
    );
    const isFlexibleTutor =
      (pool.status === "exact" || pool.status === "typed-upper-bound") &&
      candidateIds.length > 0 &&
      !isOpponentOnly &&
      !isBasicFetchland &&
      (hasNonlandTarget || hasUtilityNonBasicLand);
    if (isFlexibleTutor) {
      for (const id of candidateIds) tutorableOracleSet.add(id);
    }
    const poolDisplayMv =
      sourceFact && !isLandSource
        ? getEffectiveCastableCost(sourceFact).manaValue
        : (sourceFact?.manaValue ?? 0);
    const activationManaCost =
      isLandSource && sourceFact
        ? extractLandSearchActivationCost(
            sourceFact.faces.map((f) => f.oracleText ?? "").join("\n"),
          )
        : undefined;
    let abilityLabel: string | undefined;
    if ((poolCountByOracle.get(pool.oracleId) ?? 0) > 1) {
      const idx = seenMultiPoolIndex.get(pool.oracleId) ?? 0;
      seenMultiPoolIndex.set(pool.oracleId, idx + 1);
      abilityLabel = deriveMultiSearchAbilityLabel(pool, candidates, idx);
    }
    searchPools.push({
      card: resolve(pool.oracleId, `searchPool:${pool.oracleId}`),
      manaValue: poolDisplayMv,
      ...(activationManaCost !== undefined ? { activationManaCost } : {}),
      ...(abilityLabel ? { abilityLabel } : {}),
      qualifier: pool.qualifier,
      status: pool.status,
      targetCount: pool.count,
      isFlexibleTutor,
      sampleTargets: resolveMany(candidateIds, `searchPool-targets:${pool.oracleId}`).slice(0, 6),
    });
  }
  searchPools.sort(
    (a, b) =>
      Number(b.isFlexibleTutor) - Number(a.isFlexibleTutor) ||
      a.manaValue + (a.activationManaCost ?? 0) - (b.manaValue + (b.activationManaCost ?? 0)) ||
      a.card.name.localeCompare(b.card.name) ||
      (a.abilityLabel ?? "").localeCompare(b.abilityLabel ?? ""),
  );

  const tutorAndRecursionOracleCount = new Set([
    ...tutorCards.map((c) => c.card.oracleId),
    ...recursionCards.map((c) => c.card.oracleId),
  ]).size;

  // Decisive non-combo closers (shared deterministic detector with R-40, exposed transparently by card name).
  const factByOracleId = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const decisiveNonComboClosers: FunctionalRoleBreakdown["decisiveNonComboClosers"] =
    detectDecisiveNonComboClosers(basic.cardFacts).map((closer) => ({
      card: resolve(closer.oracleId, "closers"),
      category: closer.category,
      manaCost: factByOracleId.get(closer.oracleId)?.faces[0]?.manaCost ?? null,
      tutorableInDeck: tutorableOracleSet.has(closer.oracleId),
    }));
  decisiveNonComboClosers.sort((a, b) => a.card.name.localeCompare(b.card.name));

  const freeInteractionMap = new Map<string, ResolvedCardRef>();
  for (const c of interactionCards) {
    if (c.isFreeAltCost) freeInteractionMap.set(c.card.oracleId, c.card);
  }
  for (const fr of fineRolesRaw) {
    if (fr.fineRole !== "spell-copy" && fr.fineRole !== "stack-redirect") continue;
    const fact = factByOracle.get(fr.oracleId);
    if (!fact || !isFreeAlternativeCostCard(fact)) continue;
    const isInstantOrFlash =
      fact.faces[0]?.cardTypes.includes("Instant") ||
      fact.keywords.some((k) => k.toLowerCase() === "flash");
    if (isInstantOrFlash) {
      freeInteractionMap.set(fr.oracleId, resolve(fr.oracleId, "interaction.freeInteractionCards"));
    }
  }
  const freeInteractionCards = [...freeInteractionMap.values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );

  const features = reviewHandoff.internal.featureVector.features;
  return functionalRoleBreakdownSchema.parse({
    drawAndAdvantage: {
      totalOracles: drawCards.length,
      repeatableOracles: drawCards.filter((c) => c.repeatable).length,
      oneShotOracles: drawCards.filter((c) => !c.repeatable).length,
      commandZoneDrawEngines: drawCards.filter((c) => c.isCommander).map((c) => c.card),
      cards: drawCards,
    },
    manaAcceleration: {
      totalOracles: rampCards.length,
      cards: rampCards,
    },
    interaction: {
      totalOracles: interactionCards.length,
      instantOrFlashRatio: features.interactionInstantRatio,
      averageEffectiveManaValue: round2(features.interactionAvgManaValue),
      coveredAxes: bySubRole.map((s) => s.subRole),
      bySubRole,
      freeInteractionCards,
      cards: interactionCards,
    },
    tutorsAndRecursion: {
      totalRoleOracles: tutorAndRecursionOracleCount,
      flexibleTutorCount: features.flexibleTutorCount,
      exactSearchPoolCount: features.exactTutorPoolCount,
      searchPools,
      recursionCards,
    },
    decisiveNonComboClosers,
    ...(fineRoleSummary.length > 0 ? { fineRoleSummary } : {}),
  });
}
