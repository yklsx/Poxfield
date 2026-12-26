import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type { RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../01-basic-analysis/basic-v2";
import type {
  AdvancedAnalysisHandoffAny,
  AdvancedAnalysisHandoffV4,
} from "../../02-advanced-analysis/workflow-v2";
import type {
  ReviewEvaluationHandoff,
  StructuralDiagnostic,
} from "../../03-review-and-evaluation/contracts";
import {
  bracketAdjustmentLeverSchema,
  dimensionExplanationSchema,
  enrichedDiagnosticSchema,
  enrichedGamePlanPathSchema,
  enrichedGamePlanPhaseSchema,
  reportAntiSynergyHighlightSchema,
  rule0BriefSchema,
  type BracketAdjustmentLever,
  type DimensionExplanation,
  type EnrichedDiagnostic,
  type EnrichedGamePlanPath,
  type EnrichedGamePlanPhase,
  type FunctionalRoleBreakdown,
  type ManaBaseDeepDive,
  type PlayerAnalysisReportV2,
  type ReportAntiSynergyHighlight,
  type ReportComboEntry,
  type ReportDeckWinLineReachability,
  type ReportExcludedCombo,
  type ResolvedCardRef,
  type Rule0Brief,
} from "../contracts";
import {
  formatBracketRuleLabel,
  formatDimensionLabel,
  formatFeasibilityStatusLabel,
  formatGoalLabel,
  formatLeverCategoryLabel,
  formatSubRoleLabel,
  reportedPercent,
  round2,
  round4,
  sanitizePlayerProse,
} from "./report-labels";

export function mapDiagnosticGoalTags(
  category: StructuralDiagnostic["category"],
): EnrichedDiagnostic["goalFocusTags"] {
  switch (category) {
    case "mana-bottleneck":
      return ["mana-tempo", "improve-consistency"];
    case "commander-fragility":
      return ["increase-resilience", "improve-consistency"];
    case "role-adequacy":
      return ["improve-consistency"];
    case "target-scarcity":
      return ["improve-consistency"];
    case "anti-synergy-exposure":
      return ["increase-resilience", "preserve-theme"];
    case "zone-supply-gap":
      return ["improve-consistency", "combo-reliability"];
    case "combo-feasibility-gap":
      return ["combo-reliability", "improve-consistency"];
    case "board-dependency":
      return ["preserve-theme", "increase-resilience"];
  }
}

export function enrichDiagnostics(
  diagnostics: readonly StructuralDiagnostic[],
  resolveMany: (oracleIds: readonly string[], contextLabel: string) => ResolvedCardRef[],
): EnrichedDiagnostic[] {
  return diagnostics.map((diag) => {
    const affectedCards = resolveMany(diag.affectedOracleIds, `diagnostic:${diag.diagnosticId}`);
    const cardLabel = affectedCards.map((c) => c.name).join(" + ");
    const rawTitle =
      diag.category === "combo-feasibility-gap" && cardLabel.length > 0
        ? diag.title.replace(/combo-route-v2:[a-f0-9]+/g, cardLabel)
        : diag.title;
    const rawSummary =
      diag.category === "combo-feasibility-gap" && cardLabel.length > 0
        ? diag.summary.replace(/combo-route-v2:[a-f0-9]+/g, cardLabel)
        : diag.summary;
    return enrichedDiagnosticSchema.parse({
      diagnosticId: diag.diagnosticId,
      category: diag.category,
      severity: diag.severity,
      title: sanitizePlayerProse(rawTitle),
      summary: sanitizePlayerProse(rawSummary),
      affectedCards,
      goalFocusTags: mapDiagnosticGoalTags(diag.category),
    });
  });
}

export function buildEnrichedGamePlanPaths(
  reviewHandoff: ReviewEvaluationHandoff,
  resolveMany: (oracleIds: readonly string[], contextLabel: string) => ResolvedCardRef[],
): EnrichedGamePlanPath[] {
  const conditionalSetup = Boolean(reviewHandoff.internal.featureVector.readinessConsumption);
  const feasById = new Map(
    reviewHandoff.internal.jointFeasibility.pathFeasibilities.map((p) => [p.targetId, p]),
  );
  return reviewHandoff.publicSummary.finalPlan.paths
    .filter((p) => p.verdict !== "rejected")
    .map((path) => {
      const feas = feasById.get(path.claimId);
      if (!feas) {
        throw new Error(
          `P-51@2.0.0 missing D-14 feasibility record for plan path "${path.claimId}".`,
        );
      }
      return enrichedGamePlanPathSchema.parse({
        claimId: path.claimId,
        summary: sanitizePlayerProse(path.description),
        verdict: path.verdict as "accepted" | "unresolved",
        commanderDependence: path.commanderDependence,
        requiredZones: [...path.requiredZones],
        actions: [...path.actions],
        interruptions: [...path.interruptions],
        recovery: path.recovery,
        manaThreshold: path.manaThreshold,
        keySlots: resolveMany(path.keySlotOracleIds, `plan-path:keySlots:${path.claimId}`),
        evidenceCards: resolveMany(path.evidenceOracleIds, `plan-path:evidence:${path.claimId}`),
        feasibility: {
          status: conditionalSetup
            ? path.verdict === "accepted"
              ? "conditional-feasible"
              : "inactive"
            : feas.status,
          earliestViableTurn: conditionalSetup ? null : feas.earliestViableTurn,
          typicalViableTurn: conditionalSetup ? null : feas.typicalViableTurn,
          turn5JointProbability: conditionalSetup ? null : feas.turn5JointProbability,
          turn7JointProbability: conditionalSetup ? null : feas.turn7JointProbability,
          turn10JointProbability: conditionalSetup ? null : feas.turn10JointProbability,
          commanderTaxFragility: conditionalSetup ? null : feas.commanderTaxImpact.fragilityScore,
          commanderTaxBaseline: conditionalSetup
            ? null
            : feas.commanderTaxImpact.baselineTurnOnCurve,
          commanderTaxAfterOneRemoval: conditionalSetup
            ? null
            : feas.commanderTaxImpact.afterOneRemoval,
          commanderTaxAfterTwoRemovals: conditionalSetup
            ? null
            : feas.commanderTaxImpact.afterTwoRemovals,
          blockingFactors: conditionalSetup
            ? [
                "Setup access is assessed conditionally; full route execution and disruption frequency are not quantified.",
              ]
            : [...feas.blockingFactors],
          timeline: conditionalSetup
            ? []
            : feas.timeline.map((pt) => ({
                turn: pt.turn,
                acquisitionProbability: pt.acquisitionProbability,
                manaProbability: pt.manaProbability,
                zoneTimingFactor: pt.zoneTimingFactor,
                jointProbability: pt.jointProbability,
              })),
        },
      });
    });
}

export function computeBracketAdjustmentLevers(
  reviewHandoff: ReviewEvaluationHandoff,
  resolveMany: (oracleIds: readonly string[], contextLabel: string) => ResolvedCardRef[],
): BracketAdjustmentLever[] {
  const bracket = reviewHandoff.publicSummary.bracketAssessment;
  const objectiveHits = bracket.hits.filter((h) => h.rule !== "player-intent-declared");
  if (objectiveHits.length === 0) return [];

  const currentFloor = bracket.floorBracket;
  const levers: BracketAdjustmentLever[] = [];

  type LeverGroup = {
    category: BracketAdjustmentLever["category"];
    rules: readonly string[];
    label: string;
  };
  const hasEarlyTwoCardRule = objectiveHits.some(
    (h) =>
      h.rule === "two-card-combo" ||
      h.rule === "two-card-combo-early" ||
      h.rule === "two-card-combo-setup-early",
  );
  const hasLateTwoCardRule = objectiveHits.some((h) => h.rule === "two-card-combo-late");
  const groups: LeverGroup[] = [
    {
      category: "game-changers",
      rules: [
        "game-changers-1-to-3",
        "game-changers-4-plus",
        "game-changers-4-to-6",
        "game-changers-7-plus",
      ],
      label: "Game Changer(s)",
    },
    {
      category: "permanent-fast-mana",
      rules: ["permanent-fast-mana-1-to-3", "permanent-fast-mana-4-plus"],
      label: "Permanent Fast Mana Game Changer(s)",
    },
    {
      category: hasEarlyTwoCardRule ? "early-two-card-combos" : "bracket-4-combos",
      rules: [
        "two-card-combo",
        "two-card-combo-early",
        "two-card-combo-setup-early",
        "spellbook-combo-bracket-4",
      ],
      label: hasEarlyTwoCardRule
        ? "Bracket 4 combo piece(s)"
        : "Bracket 4 multi-card combo piece(s)",
    },
    {
      category: hasLateTwoCardRule ? "late-two-card-combos" : "bracket-3-combos",
      rules: ["two-card-combo-late", "spellbook-combo-bracket-3"],
      label: hasLateTwoCardRule
        ? "Bracket 3 combo piece(s)"
        : "Bracket 3 multi-card combo piece(s)",
    },
    ...(objectiveHits.some((hit) => hit.rule === "two-card-combo-window-unquantified")
      ? [
          {
            category: (objectiveHits.some(
              (hit) => hit.rule === "two-card-combo-window-unquantified" && hit.minimumBracket >= 4,
            )
              ? "bracket-4-combos"
              : "bracket-3-combos") as LeverGroup["category"],
            rules: ["two-card-combo-window-unquantified"],
            label: "classified combo piece(s); completion timing unquantified",
          },
        ]
      : []),
    {
      category: "extra-turns",
      rules: ["extra-turn", "extra-turn-chaining"],
      label: "extra-turn card(s)",
    },
    {
      category: "mass-land-denial",
      rules: ["mass-land-denial"],
      label: "mass land denial card(s)",
    },
    {
      category: "cedh-metagame-profile",
      rules: ["cedh-metagame-profile"],
      label: "cEDH fast-mana / Game Changer core",
    },
  ];

  for (const group of groups) {
    const matching = objectiveHits.filter((h) => group.rules.includes(h.rule));
    if (matching.length === 0) continue;
    if (
      group.category === "cedh-metagame-profile" &&
      objectiveHits.some(
        (h) =>
          h.rule === "game-changers-4-plus" ||
          h.rule === "game-changers-4-to-6" ||
          h.rule === "game-changers-7-plus" ||
          h.rule === "game-changers-1-to-3",
      )
    ) {
      continue;
    }
    const affectedIds = [...new Set(matching.flatMap((h) => h.oracleIds))];
    if (affectedIds.length === 0) continue;

    const remainingHits = objectiveHits.filter((h) => {
      if (group.rules.includes(h.rule)) return false;
      if (
        group.category === "game-changers" &&
        (h.rule === "permanent-fast-mana-1-to-3" || h.rule === "permanent-fast-mana-4-plus")
      ) {
        return false;
      }
      if (
        (group.category === "game-changers" || group.category === "early-two-card-combos") &&
        h.rule === "cedh-metagame-profile"
      ) {
        return false;
      }
      return true;
    });
    const projectedFloor = remainingHits.reduce((mx, h) => Math.max(mx, h.minimumBracket), 1);
    const tiesForCurrentFloor = matching.some((h) => h.minimumBracket === currentFloor);
    if (
      projectedFloor >= currentFloor &&
      !tiesForCurrentFloor &&
      group.category !== "game-changers" &&
      group.category !== "early-two-card-combos"
    ) {
      continue;
    }

    const affectedCards = resolveMany(affectedIds, `bracket-lever:${group.category}`);
    const previewNames = affectedCards
      .slice(0, 4)
      .map((c) => c.name)
      .join(", ");
    const suffix = affectedCards.length > 4 ? ` (+${affectedCards.length - 4} more)` : "";
    const floorImpact =
      projectedFloor < currentFloor
        ? `lowers the objective Bracket floor from ${currentFloor} to ${projectedFloor}`
        : `reduces Bracket ${currentFloor} triggers (other rules still hold the floor at ${projectedFloor})`;

    levers.push(
      bracketAdjustmentLeverSchema.parse({
        schemaVersion: "BracketAdjustmentLever@1",
        leverId: `lever:${group.category}:${hash({ category: group.category, affectedIds }).slice(0, 12)}`,
        category: group.category,
        currentFloorBracket: currentFloor,
        projectedFloorIfRemoved: projectedFloor,
        affectedCards,
        summary: `Removing ${affectedCards.length} ${group.label} (${previewNames}${suffix}) ${floorImpact}.`,
      }),
    );
  }

  return levers.sort(
    (a, b) =>
      b.currentFloorBracket -
        b.projectedFloorIfRemoved -
        (a.currentFloorBracket - a.projectedFloorIfRemoved) ||
      a.affectedCards.length - b.affectedCards.length ||
      a.leverId.localeCompare(b.leverId),
  );
}

export function buildAntiSynergyHighlights(
  advanced: AdvancedAnalysisHandoffV4,
  reviewHandoff: ReviewEvaluationHandoff,
  resolve: (oracleId: string, contextLabel: string) => ResolvedCardRef,
  resolveMany: (oracleIds: readonly string[], contextLabel: string) => ResolvedCardRef[],
  maxSampleMembers: number,
): ReportAntiSynergyHighlight[] {
  const verdictByClusterId = new Map<string, "accepted" | "rejected" | "unresolved">();
  for (const entry of reviewHandoff.internal.finalLedger.entries) {
    if (entry.kind === "anti-synergy-cluster") {
      verdictByClusterId.set(entry.sourceId, entry.finalVerdict);
    }
  }

  const clusters = new Map<
    string,
    {
      family: AdvancedAnalysisHandoffV4["mechanisms"]["relations"][number]["family"];
      sourceOracleId: string | null;
      affectedOracleIds: Set<string>;
      relationCount: number;
    }
  >();

  for (const rel of advanced.mechanisms.relations) {
    if (rel.polarity !== "anti-synergy") continue;
    const isClique = rel.family === "shared-graveyard-card";
    const clusterKey = isClique ? `${rel.family}::clique` : `${rel.family}::${rel.from.oracleId}`;
    const existing = clusters.get(clusterKey) ?? {
      family: rel.family,
      sourceOracleId: isClique ? null : rel.from.oracleId,
      affectedOracleIds: new Set<string>(),
      relationCount: 0,
    };
    existing.affectedOracleIds.add(rel.from.oracleId);
    existing.affectedOracleIds.add(rel.to.oracleId);
    existing.relationCount += 1;
    clusters.set(clusterKey, existing);
  }

  const highlights: ReportAntiSynergyHighlight[] = [];
  for (const [clusterKey, cluster] of clusters.entries()) {
    const clusterHash = hash({
      clusterKey,
      family: cluster.family,
      sourceOracleId: cluster.sourceOracleId,
    });
    const verdict = verdictByClusterId.get(clusterHash) ?? "unresolved";
    if (verdict === "rejected") continue;

    const allAffected = resolveMany([...cluster.affectedOracleIds], `anti-synergy:${clusterHash}`);
    highlights.push(
      reportAntiSynergyHighlightSchema.parse({
        family: cluster.family,
        source: cluster.sourceOracleId
          ? resolve(cluster.sourceOracleId, `anti-synergy-source:${clusterHash}`)
          : null,
        affectedCardCount: allAffected.length,
        relationCount: cluster.relationCount,
        verdict,
        sampleAffectedCards: allAffected.slice(0, maxSampleMembers),
      }),
    );
  }

  return highlights.sort(
    (a, b) => b.relationCount - a.relationCount || a.family.localeCompare(b.family),
  );
}

export interface ManaHorizonReportContext {
  effectiveCurveMv: number;
  expectedManaT2: number;
  expectedManaT3: number;
  expectedManaT4: number;
  expectedManaT5: number;
  earliestTurnFor5Mana: number | null;
  typicalTurnFor4Mana: number | null;
  typicalTurnFor6Mana: number | null;
  manaGatedEarliestWinTurn: number | null;
  manaGatedTypicalWinTurn: number | null;
  distinctWinFamilyCount: number;
}

export function buildDimensionExplanations(
  reviewHandoff: ReviewEvaluationHandoff,
  manaBase: ManaBaseDeepDive,
  roles: FunctionalRoleBreakdown,
  confirmedCombosCount: number,
  roleAware: boolean,
  manaHorizonContext?: ManaHorizonReportContext,
): DimensionExplanation[] {
  const f = reviewHandoff.internal.featureVector.features;
  const dims = reviewHandoff.publicSummary.powerAssessment.dimensions;
  const protectionCardCount = roles.interaction.cards.filter(
    (c) => c.subRoles.includes("counterspell") || c.subRoles.includes("protection"),
  ).length;
  const reach = reviewHandoff.internal.featureVector.readinessConsumption
    ? undefined
    : reviewHandoff.internal.jointFeasibility.deckWinLineReachability;
  const reachDriver =
    reach && reach.mergedFamilyCount > 0
      ? `; whole-deck verified win-line reachability: ${reach.earliestAnyWinLineTurn ? `earliest T${reach.earliestAnyWinLineTurn}` : "late"}${reach.typicalAnyWinLineTurn ? ` / typical T${reach.typicalAnyWinLineTurn}` : ""} across ${reach.mergedFamilyCount} merged family/families`
      : "";

  const list: DimensionExplanation[] = [
    {
      dimension: "speed",
      label: "Speed",
      score: dims.speed,
      drivers: [
        `Average nonland mana value: ${f.averageNonlandManaValue.toFixed(2)} (median ${manaBase.medianNonlandManaValue.toFixed(2)})`,
        `Early spell density (<=2 MV or free): ${(f.earlySpellDensity * 100).toFixed(1)}%`,
        `Fast mana / acceleration: ${manaBase.accelerationProfile.fastManaZeroOneMvCount} card(s), effective tapped-land share: ${(f.tappedLandShare * 100).toFixed(1)}%`,
        `Fastest viable clock: plan typical ${f.bestPlanTypicalTurn ? `T${f.bestPlanTypicalTurn}` : "late"}, combo earliest ${f.bestComboEarliestTurn ? `T${f.bestComboEarliestTurn}` : "none"}${f.bestComboTypicalTurn ? ` / typical T${f.bestComboTypicalTurn}` : ""}`,
      ],
    },
    {
      dimension: "consistency",
      label: "Consistency",
      score: dims.consistency,
      drivers: [
        `Curve mana readiness: ${(f.curveManaReadiness * 100).toFixed(1)}% (color stability ${(f.manaColorStability * 100).toFixed(1)}%, T4 land drop ${(f.landDropTurn4Probability * 100).toFixed(1)}%)`,
        `Card draw/selection suite: ${roles.drawAndAdvantage.totalOracles} cards (${roles.drawAndAdvantage.repeatableOracles} repeatable, ${roles.drawAndAdvantage.commandZoneDrawEngines.length} in command zone)`,
        `Flexible tutors: ${f.flexibleTutorCount}${f.utilityLandTutorCount > 0 ? ` (includes discounted share of ${f.utilityLandTutorCount} utility-land tutor(s))` : ""} (exact/typed search pools: ${f.exactTutorPoolCount})`,
        `Best plan Turn-7 joint probability: ${(f.bestPlanTurn7JointProbability * 100).toFixed(1)}%`,
      ],
    },
    {
      dimension: "interaction",
      label: "Interaction",
      score: dims.interaction,
      drivers: [
        `Total interaction cards: ${roles.interaction.totalOracles} (average effective MV ${roles.interaction.averageEffectiveManaValue.toFixed(2)})`,
        `Instant / Flash ratio: ${(roles.interaction.instantOrFlashRatio * 100).toFixed(1)}% (${roles.interaction.freeInteractionCards.length} free alt-cost piece(s))`,
        `Covered interaction axes (${roles.interaction.coveredAxes.length}): ${roles.interaction.coveredAxes.map(formatSubRoleLabel).join(", ") || "none"}`,
      ],
    },
    {
      dimension: "resilience",
      label: "Resilience",
      score: dims.resilience,
      drivers: [
        `Commander resilience: ${(f.commanderResilience * 100).toFixed(1)}% (overall recast fragility ${(reviewHandoff.internal.jointFeasibility.commanderFragilityOverall * 100).toFixed(1)}%)`,
        `Counterspell / protection suite: ${protectionCardCount} card(s) (${(f.protectionCounterDensity * 100).toFixed(0)}% coverage index)`,
        `Recursion & tutor recovery pool: ${roles.tutorsAndRecursion.totalRoleOracles} card(s)`,
        `Self-conflict / anti-synergy exposure: ${(f.antiSynergyExposure * 100).toFixed(1)}%`,
      ],
    },
    {
      dimension: "winConditionQuality",
      label: "Win Condition Quality",
      score: dims.winConditionQuality,
      drivers: [
        `Confirmed active combos: ${confirmedCombosCount} (earliest ${f.bestComboEarliestTurn ? `T${f.bestComboEarliestTurn}` : "n/a"}, typical ${f.bestComboTypicalTurn ? `T${f.bestComboTypicalTurn}` : "n/a"})${reachDriver}`,
        `Decisive non-combo closers: ${roles.decisiveNonComboClosers.length > 0 ? roles.decisiveNonComboClosers.map((c) => c.card.name).join(", ") : "none detected"}`,
        `Synergy engine profile: ${(f.deduplicatedSynergyDensity * 100).toFixed(1)}% deck density, ${(f.synergyCoreStrength * 100).toFixed(1)}% core engine strength (${(f.synergyParticipationRatio * 100).toFixed(0)}% nonland participation)`,
      ],
    },
    {
      dimension: "resourcePressure",
      label: "Resource Pressure",
      score: dims.resourcePressure,
      drivers: [
        `Draw efficiency score: ${(f.drawEfficiencyScore * 100).toFixed(1)}% (${roles.drawAndAdvantage.repeatableOracles} repeatable engines)`,
        `Early mana acceleration density: ${(f.earlyRampDensity * 100).toFixed(1)}% (${manaBase.landSummary.nonlandProducers} nonland mana producers)`,
        `Resource conversion: ${(f.deduplicatedSynergyDensity * 100).toFixed(1)}% synergy density / ${(f.synergyCoreStrength * 100).toFixed(1)}% core strength + ${f.flexibleTutorCount} flexible tutor(s) at ${f.averageNonlandManaValue.toFixed(2)} avg MV`,
      ],
    },
  ];

  if (roleAware) {
    const protectionNeedsContext =
      reviewHandoff.internal.featureVector.roleSummary?.roleCoverage?.uses.some(
        (use) => use.kind === "protection-mode" && !use.quantified,
      ) ?? true;
    const trimmedMvNote =
      manaHorizonContext &&
      Math.abs(manaBase.averageNonlandManaValue - manaHorizonContext.effectiveCurveMv) >= 0.25
        ? `; outlier-trimmed curve MV ${manaHorizonContext.effectiveCurveMv.toFixed(2)}`
        : "";
    const manaTimelineDriver = manaHorizonContext
      ? `Expected available mana by turn (distinct from turn count): T2 ${manaHorizonContext.expectedManaT2.toFixed(1)} / T3 ${manaHorizonContext.expectedManaT3.toFixed(1)} / T5 ${manaHorizonContext.expectedManaT5.toFixed(1)}${manaHorizonContext.earliestTurnFor5Mana !== null ? ` (5+ mana reachable around Turn ${manaHorizonContext.earliestTurnFor5Mana})` : ""}`
      : null;
    const manaGatedClockDriver =
      manaHorizonContext &&
      manaHorizonContext.distinctWinFamilyCount > 0 &&
      manaHorizonContext.manaGatedEarliestWinTurn !== null
        ? `Mana-gated verified closing lines across ${manaHorizonContext.distinctWinFamilyCount} distinct family/families: earliest T${manaHorizonContext.manaGatedEarliestWinTurn}${manaHorizonContext.manaGatedTypicalWinTurn !== null ? ` / typical T${manaHorizonContext.manaGatedTypicalWinTurn}` : ""}`
        : null;
    const playerDrivers: Record<DimensionExplanation["dimension"], string[]> = {
      speed: [
        `Average nonland mana value: ${manaBase.averageNonlandManaValue.toFixed(2)} (median ${manaBase.medianNonlandManaValue.toFixed(2)}${trimmedMvNote})`,
        `Fast mana / acceleration: ${manaBase.accelerationProfile.fastManaZeroOneMvCount} card(s)`,
        ...(manaTimelineDriver ? [manaTimelineDriver] : []),
      ],
      consistency: [
        `Card draw/selection suite: ${roles.drawAndAdvantage.totalOracles} cards (${roles.drawAndAdvantage.repeatableOracles} repeatable, ${roles.drawAndAdvantage.commandZoneDrawEngines.length} in command zone)`,
        `Tutor and recovery cards: ${roles.tutorsAndRecursion.totalRoleOracles}; each ability retains its target, cost and destination requirements.`,
      ],
      interaction: [
        `Interaction cards: ${roles.interaction.totalOracles}`,
        `Identified interaction types: ${roles.interaction.coveredAxes.map(formatSubRoleLabel).join(", ") || "none identified"}`,
      ],
      resilience: [
        `Counterspell / protection suite: ${protectionCardCount} card(s)`,
        `Recursion & tutor recovery pool: ${roles.tutorsAndRecursion.totalRoleOracles} card(s)`,
        ...(protectionNeedsContext
          ? [
              "Some protection abilities require target or battlefield context before their benefit can be assessed; this does not establish an absence of protection.",
            ]
          : []),
      ],
      winConditionQuality: [
        `Confirmed active combos: ${confirmedCombosCount}${reachDriver}`,
        ...(manaGatedClockDriver ? [manaGatedClockDriver] : []),
        `Decisive non-combo closers: ${roles.decisiveNonComboClosers.map((card) => card.card.name).join(", ") || "none detected"}`,
      ],
      resourcePressure: [
        `Repeatable draw/selection cards: ${roles.drawAndAdvantage.repeatableOracles}; repeated benefits still depend on their costs and trigger conditions.`,
        `Nonland mana producers: ${manaBase.landSummary.nonlandProducers}; one-shot and ongoing resources have different uses.`,
      ],
    };
    return list.map((d) =>
      dimensionExplanationSchema.parse({ ...d, drivers: playerDrivers[d.dimension] }),
    );
  }
  return list.map((d) => dimensionExplanationSchema.parse(d));
}

export function buildRule0Brief(params: {
  deckName: string;
  commanders: ResolvedCardRef[];
  planSpeedTier: "fast" | "midrange" | "late";
  paths: EnrichedGamePlanPath[];
  confirmedCombos: ReportComboEntry[];
  infeasibleOrExcludedCombos: ReportExcludedCombo[];
  deckWinLineReachability?: ReportDeckWinLineReachability;
  bracket: PlayerAnalysisReportV2["assessments"]["bracket"];
  power: PlayerAnalysisReportV2["assessments"]["power"];
  diagnostics: EnrichedDiagnostic[];
  maxWatchouts: number;
  conditionalSetup?: boolean;
  manaHorizonContext?: ManaHorizonReportContext;
}): Rule0Brief {
  const {
    deckName,
    commanders,
    planSpeedTier,
    paths,
    confirmedCombos,
    infeasibleOrExcludedCombos,
    deckWinLineReachability,
    bracket,
    power,
    diagnostics,
    maxWatchouts,
  } = params;
  const cmdLabel = commanders.map((c) => c.name).join(" & ");
  const headline = `${deckName} (${cmdLabel}) — ${planSpeedTier} cadence, Bracket ${bracket.recommendedBracket} (floor ${bracket.floorBracket}), heuristic power ${power.pointEstimate.toFixed(2)} (${power.interval.low.toFixed(2)}–${power.interval.high.toFixed(2)}).`;

  const viablePathTurns = paths
    .map((p) => p.feasibility.typicalViableTurn ?? p.feasibility.earliestViableTurn)
    .filter((t): t is number => t !== null);
  const viableComboTurns = confirmedCombos
    .map((c) => c.earliestViableTurn)
    .filter((t): t is number => t !== null);
  if (deckWinLineReachability?.earliestAnyWinLineTurn != null) {
    viableComboTurns.push(deckWinLineReachability.earliestAnyWinLineTurn);
  }

  const fastestPlanTurn = viablePathTurns.length > 0 ? Math.min(...viablePathTurns) : null;
  const fastestComboTurn = viableComboTurns.length > 0 ? Math.min(...viableComboTurns) : null;
  const effectiveOnlineTurn =
    fastestPlanTurn !== null && fastestComboTurn !== null
      ? Math.min(fastestPlanTurn, fastestComboTurn)
      : (fastestComboTurn ?? fastestPlanTurn);

  const planTurnText =
    effectiveOnlineTurn !== null
      ? `primary game-plan / closing window comes online around Turn ${effectiveOnlineTurn}`
      : "primary game plan builds gradually across the mid-to-late game";
  const reachTurnNote =
    deckWinLineReachability &&
    deckWinLineReachability.mergedFamilyCount > 0 &&
    deckWinLineReachability.earliestAnyWinLineTurn !== null
      ? ` (whole-deck winning-line reachability crosses 25% by T${deckWinLineReachability.earliestAnyWinLineTurn}${deckWinLineReachability.typicalAnyWinLineTurn ? ` and 50% by T${deckWinLineReachability.typicalAnyWinLineTurn}` : ""})`
      : "";
  const comboTurnText =
    confirmedCombos.length > 0 ||
    (deckWinLineReachability && deckWinLineReachability.uniqueVerifiedRouteCount > 0)
      ? viableComboTurns.length > 0
        ? `with ${confirmedCombos.length} individually active combo route(s) and ${deckWinLineReachability?.uniqueVerifiedRouteCount ?? confirmedCombos.length} total rules-verified route(s)${reachTurnNote}`
        : `with ${confirmedCombos.length} individually active combo route(s)`
      : "with no active infinite/deterministic combo routes";
  const mh = params.manaHorizonContext;
  const manaPaceNote =
    mh && mh.expectedManaT3 >= 3.8
      ? ` Available mana outpaces turn count (~${mh.expectedManaT3.toFixed(1)} mana by Turn 3${mh.earliestTurnFor5Mana !== null ? `, 5+ mana reachable around Turn ${mh.earliestTurnFor5Mana}` : ""}${mh.manaGatedEarliestWinTurn !== null ? `, mana-gated win line earliest T${mh.manaGatedEarliestWinTurn}` : ""}).`
      : "";
  const winWindowSummary = params.conditionalSetup
    ? `Setup access is assessed conditionally; full route completion timing and game-win odds are unquantified.${manaPaceNote}`
    : `${planSpeedTier[0].toUpperCase()}${planSpeedTier.slice(1)} deck pace: ${planTurnText}, ${comboTurnText}.${manaPaceNote}`;

  const primaryPlanSummaries = paths.slice(0, 3).map((p) => {
    const turnNote =
      p.feasibility.typicalViableTurn !== null
        ? `typical T${p.feasibility.typicalViableTurn}`
        : p.feasibility.earliestViableTurn !== null
          ? `earliest T${p.feasibility.earliestViableTurn}`
          : `T7 ${reportedPercent(p.feasibility.turn7JointProbability, 0)}`;
    return `${p.summary} [${formatFeasibilityStatusLabel(p.feasibility.status)}, ${turnNote}]`;
  });

  const bracketReasons = bracket.hits.map((h) => {
    const cardSample = h.cards
      .slice(0, 3)
      .map((c) => c.name)
      .join(", ");
    const cardSuffix = h.cards.length > 3 ? ` (+${h.cards.length - 3} more)` : "";
    const ruleLabel = formatBracketRuleLabel(h.rule);
    return cardSample ? `${ruleLabel} (${cardSample}${cardSuffix})` : ruleLabel;
  });
  const mismatchSuffix = bracket.ruleFloorMismatchNote
    ? ` Rule 0 note: ${bracket.ruleFloorMismatchNote}`
    : bracket.recommendedBracket > bracket.floorBracket && bracket.floorBracket >= 2
      ? ` Elevated above technical floor (${bracket.floorBracket}) by objective gameplay performance.`
      : "";
  const bracketSummary =
    bracketReasons.length > 0
      ? `Recommended Bracket ${bracket.recommendedBracket} (objective rule floor ${bracket.floorBracket}; ${bracket.gameChangerCount} Game Changer(s), ${bracket.activeTwoCardComboCount} active 2-card combo(s)): ${bracketReasons.join("; ")}.${mismatchSuffix}`
      : `Recommended Bracket ${bracket.recommendedBracket} (objective rule floor ${bracket.floorBracket}): no Game Changers, active 2-card combos, extra turns, or mass land denial detected.${mismatchSuffix}`;

  const confirmedComboSummaries = confirmedCombos.map((c) => {
    const names = c.components.map((x) => x.name).join(" + ");
    const window =
      c.earliestViableTurn !== null
        ? c.typicalViableTurn !== null
          ? `earliest T${c.earliestViableTurn} / typical T${c.typicalViableTurn}`
          : `earliest T${c.earliestViableTurn}`
        : `T10 ${reportedPercent(c.turn10JointProbability, 0)}`;
    const outletTag =
      c.outletCategory === "repeatable-resource-needs-outlet"
        ? ", resource loop — needs outlet"
        : "";
    return `${names} (${formatFeasibilityStatusLabel(c.feasibilityStatus)}, ${window}${outletTag})`;
  });

  const sortedDims = Object.entries(power.dimensions)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2);
  const keyStrengths = sortedDims.map(
    ([key, val]) => `${formatDimensionLabel(key)}: ${val.toFixed(2)}/10`,
  );

  const severityRank: Record<EnrichedDiagnostic["severity"], number> = {
    critical: 0,
    warning: 1,
    info: 2,
  };
  const nonComboGaps = diagnostics.filter((d) => d.category !== "combo-feasibility-gap");
  const keyWatchouts = [
    ...new Set(
      [...nonComboGaps]
        .sort(
          (a, b) =>
            severityRank[a.severity] - severityRank[b.severity] || a.title.localeCompare(b.title),
        )
        .map((d) => `[${d.severity}] ${d.title}: ${d.summary}`),
    ),
  ];

  // Exact route-level summary matching Section 6 counts (no discrepancy with diagnostic rollup counts).
  const lowProbRoutes = infeasibleOrExcludedCombos.filter(
    (c) =>
      c.comboDisposition === "low-probability-in-window" ||
      c.exclusionReason === "low-probability-in-window" ||
      c.exclusionReason === "infeasible-in-feasibility",
  );
  const unresolvedRoutes = infeasibleOrExcludedCombos.filter(
    (c) =>
      c.comboDisposition === "unresolved-condition" ||
      c.exclusionReason === "unresolved-condition" ||
      c.exclusionReason === "unresolved-outside-module3",
  );
  const rejectedRoutes = infeasibleOrExcludedCombos.filter(
    (c) => c.comboDisposition === "rules-rejected" || c.exclusionReason === "rejected-in-review",
  );
  if (lowProbRoutes.length > 0) {
    keyWatchouts.push(
      `[info] ${lowProbRoutes.length} additional rules-verified combo route(s) have low isolated single-route probability (see Section 6 for per-route details and whole-deck reachability).`,
    );
  }
  if (unresolvedRoutes.length > 0) {
    const incompleteLoopCount = unresolvedRoutes.filter((r) =>
      Boolean(r.resolutionNote && /incomplete mandatory loop/i.test(r.resolutionNote)),
    ).length;
    const oppCount = unresolvedRoutes.length - incompleteLoopCount;
    const parts: string[] = [];
    if (oppCount > 0)
      parts.push(`${oppCount} combo route(s) depend on unresolved external/opponent prerequisites`);
    if (incompleteLoopCount > 0)
      parts.push(
        `${incompleteLoopCount} mandatory loop route(s) require an additional in-deck outlet or instant-speed loop-breaker`,
      );
    keyWatchouts.push(
      `[info] ${parts.join(" and ")} and are not counted as unconditional active combos (see Section 6).`,
    );
  }
  if (rejectedRoutes.length > 0) {
    keyWatchouts.push(
      `[info] ${rejectedRoutes.length} candidate combo route(s) were rejected in rules review (see Section 6).`,
    );
  }
  const trimmedWatchouts = keyWatchouts.slice(0, maxWatchouts);

  return rule0BriefSchema.parse({
    schemaVersion: "Rule0Brief@1",
    headline,
    planSpeedTier,
    winWindowSummary,
    primaryPlanSummaries,
    bracketSummary,
    confirmedComboSummaries,
    keyStrengths,
    keyWatchouts: trimmedWatchouts,
    caveat:
      "Heuristic, uncalibrated power estimate for pre-game Rule 0 discussion; Bracket is evaluated independently from objective deck rules and feasibility.",
  });
}
