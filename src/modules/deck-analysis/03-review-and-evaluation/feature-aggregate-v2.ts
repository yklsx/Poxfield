import { hypergeometricAtLeast } from "@/lib/tier0/mana";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type { NodeManifest } from "@/lib/workflow/contracts";
import type { BasicAnalysisHandoffV7 } from "../01-basic-analysis/basic-v2";
import { classifyFastManaLand, getCurveDisplayCost } from "../01-basic-analysis/mana-v2";
import { computeSelectionQualityMultiplier } from "../01-basic-analysis/role-taxonomy-v3";
import type { AdvancedAnalysisHandoffV4 } from "../02-advanced-analysis/workflow-v2";
import {
  contributionAttributionSchema,
  deckFeatureVectorV2Schema,
  type AttributionPolicy,
  type ContributionAttribution,
  type DeckFeatureVectorV2,
  type FinalLedgerV2,
  type JointFeasibilityReport,
} from "./contracts";

export const R40_FEATURE_V2_VERSION = "2.3.0";

export const R40_FEATURE_V2_MANIFEST: NodeManifest = {
  nodeId: "R-40",
  version: R40_FEATURE_V2_VERSION,
  kind: "deterministic",
  responsibility:
    "Compute strictly separate combo (feasibility/speed/slot-compactness modulated) and synergy (S-21@6.2.0 harmonic-decayed edge scores, absorbed-by-combo dedup, A-32-aware anti-synergy penalty, web topology) channels and aggregate DeckFeatureVector@2.",
  inputSchema: "BasicAnalysisHandoff@7 + AdvancedAnalysisHandoff@4 + FinalLedgerV2@1 + JointFeasibilityReport@1 + AttributionPolicy@1",
  outputSchema: "DeckFeatureVector@2",
  dependencies: ["M3-INPUT", "A-32", "D-14"],
  cachePolicy: "snapshot-hash + ledger-hash + feasibility-policy + attribution-policy + node-version",
  timeoutMs: 10_000,
  failurePolicy: "abort-workflow",
  owner: "review-and-evaluation",
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function harmonicPowerSum(sortedDescendingValues: readonly number[], power = 0.75): number {
  let sum = 0;
  for (let i = 0; i < sortedDescendingValues.length; i += 1) {
    sum += sortedDescendingValues[i] / Math.pow(i + 1, power);
  }
  return sum;
}

export function computeContributionAttribution(
  advanced: AdvancedAnalysisHandoffV4,
  ledger: FinalLedgerV2,
  feasibility: JointFeasibilityReport,
  policy: AttributionPolicy,
  protectionCounterDensity = 0,
): ContributionAttribution {
  const feasByRouteId = new Map(feasibility.comboFeasibilities.map((f) => [f.targetId, f]));

  // 1. Combo Channel (independent from synergy): score ALL rules-verified combo routes continuously with ZERO probability cliff,
  //    consuming continuous 0.000-4.000 `ComboFeatureScorePolicy@1` values (and D-14 discovered helper payoff tiers for
  //    helper-only loops) modulated by D-14 continuous feasibility, merged family probability & clock, slot compactness,
  //    protection/counterspell escort multiplier, and overlap diminishing returns.
  //    Strictly excludes unresolved external-condition / incomplete-loop / rules-rejected routes.
  const familyInfoByRouteId = new Map<string, { turn5: number; turn7: number; turn10: number; turnRef: number }>();
  for (const fam of feasibility.deckWinLineReachability?.families ?? []) {
    const t5 = fam.turn5EngineProbability;
    const t7 = fam.turn7EngineProbability;
    const t10 = fam.turn10EngineProbability;
    const famTurnRef = t5 >= 0.25 ? 5 : t7 >= 0.25 ? 7 : t10 >= 0.25 ? 9 : 10;
    for (const rid of fam.routeIds) {
      const prev = familyInfoByRouteId.get(rid);
      if (!prev || t10 > prev.turn10 || (t10 === prev.turn10 && famTurnRef < prev.turnRef)) {
        familyInfoByRouteId.set(rid, { turn5: t5, turn7: t7, turn10: t10, turnRef: famTurnRef });
      }
    }
  }

  const routeCandidates = advanced.knownCombos.routeGroups.routes
    .map((route) => {
      const feas = feasByRouteId.get(route.routeId);
      const matchingStatuses = ledger.comboStatuses.filter((c) => c.routeId === route.routeId);
      const isUnresolvedExternal = feas?.comboDisposition === "unresolved-condition";
      const isRulesRejected = feas?.comboDisposition === "rules-rejected";
      const isDeterministicCombo = matchingStatuses.some((s) => s.evaluationMode === "deterministic-spellbook-v1");
      const isHelperOnly = matchingStatuses.length > 0 && matchingStatuses.every((s) => Boolean(s.helperOnly));

      const ledgerBaseValue = (isUnresolvedExternal || isRulesRejected)
        ? 0
        : matchingStatuses.reduce((max, s) => {
          const val = s.finalVerdict === "accepted"
            ? (s.baseValue ?? s.conditionalBaseValue ?? 0)
            : (s.gapSeverity === "resolvable-in-module3" ? (s.conditionalBaseValue ?? 0) : 0);
          return Math.max(max, val);
        }, 0);

      let bestBaseValue = 0;
      if (!isUnresolvedExternal && !isRulesRejected) {
        if (isDeterministicCombo) {
          if (isHelperOnly) {
            if (feas?.helperPayoffTier === "win-payoff") {
              bestBaseValue = 3.45;
            } else if (feas?.helperPayoffTier === "value-payoff") {
              bestBaseValue = 2.25;
            } else if (feas?.helperPayoffTier === "minor-payoff") {
              bestBaseValue = 1.00;
            } else {
              bestBaseValue = ledgerBaseValue;
            }
          } else {
            bestBaseValue = ledgerBaseValue;
          }
        } else {
          // Legacy LLM S-23 fixtures: preserve direct-win floor 4 upgrade.
          bestBaseValue = feas?.outletCategory === "direct-win" ? Math.max(ledgerBaseValue, 4) : ledgerBaseValue;
        }
      }

      const famBoost = familyInfoByRouteId.get(route.routeId);
      const effectiveStatus = (isUnresolvedExternal || isRulesRejected)
        ? "inactive"
        : (feas?.status === "infeasible" && famBoost && famBoost.turn10 >= 0.18 && feas.comboDisposition === "low-probability-in-window")
          ? "conditional-feasible"
          : (feas?.status ?? "inactive");

      let feasibilityFactor = 0;
      if (feas && !isUnresolvedExternal && !isRulesRejected && effectiveStatus !== "inactive" && bestBaseValue > 0) {
        const t5 = famBoost ? Math.max(feas.turn5JointProbability, famBoost.turn5) : feas.turn5JointProbability;
        const t7 = famBoost ? Math.max(feas.turn7JointProbability, famBoost.turn7) : feas.turn7JointProbability;
        const t10 = famBoost ? Math.max(feas.turn10JointProbability, famBoost.turn10) : feas.turn10JointProbability;
        const probQuality = clamp01(0.35 * t5 + 0.40 * t7 + 0.25 * t10);
        const routeTurnRef = feas.typicalViableTurn
          ?? (feas.earliestViableTurn !== null ? Math.min(10, feas.earliestViableTurn + 2) : 10);
        const turnRef = famBoost ? Math.min(routeTurnRef, famBoost.turnRef) : routeTurnRef;
        const speedWeight = clamp01((11.5 - turnRef) / 6.5);
        const slotCompactness = feas.slotCount <= 2 ? 1.0 : feas.slotCount === 3 ? 0.86 : 0.72;
        const baseFeas = effectiveStatus === "feasible"
          ? Math.max(0.55, Math.min(1.0, 0.45 + 0.35 * probQuality + 0.25 * speedWeight))
          : effectiveStatus === "conditional-feasible"
            ? Math.max(0.25, Math.min(policy.conditionalComboFeasibilityFactor, 0.22 + 0.45 * probQuality + 0.20 * speedWeight))
            : Math.min(0.45, probQuality * 1.45 * (0.55 + 0.45 * speedWeight));
        feasibilityFactor = baseFeas * slotCompactness;
      }
      const escortMultiplier =
        protectionCounterDensity > 0 && bestBaseValue >= 1.5 && feasibilityFactor > 0
          ? round4(0.94 + 0.14 * clamp01(protectionCounterDensity))
          : 1.0;
      const rawValue = bestBaseValue * feasibilityFactor * escortMultiplier;
      return {
        routeId: route.routeId,
        components: [...new Set(route.components)].sort((a, b) => a.localeCompare(b)),
        feasibilityStatus: effectiveStatus,
        rawValue,
        escortMultiplier,
      };
    })
    .sort((a, b) => b.rawValue - a.rawValue || a.routeId.localeCompare(b.routeId));

  const overlapMap = new Map<string, "core-component" | "template-or-mana">();
  for (const overlap of advanced.knownCombos.routeGroups.overlaps) {
    const [a, b] = overlap.routes;
    overlapMap.set(`${a}::${b}`, overlap.sharedRole);
    overlapMap.set(`${b}::${a}`, overlap.sharedRole);
  }

  const creditedRouteIds: string[] = [];
  const activeComboRoutes: ContributionAttribution["activeComboRoutes"] = [];

  for (const candidate of routeCandidates) {
    if (candidate.rawValue <= 0 || candidate.feasibilityStatus === "inactive") {
      activeComboRoutes.push({
        routeId: candidate.routeId,
        components: candidate.components,
        feasibilityStatus: candidate.feasibilityStatus,
        rawValue: round4(candidate.rawValue),
        overlapRole: "independent",
        overlapMultiplier: 0,
        effectiveContribution: 0,
      });
      continue;
    }

    let overlapRole: "primary" | "core-component" | "template-or-mana" | "independent" =
      creditedRouteIds.length === 0 ? "primary" : "independent";
    let overlapMultiplier = 1.0;

    if (creditedRouteIds.length > 0) {
      let hasCoreOverlap = false;
      let hasTemplateOverlap = false;
      for (const priorId of creditedRouteIds) {
        const sharedRole = overlapMap.get(`${candidate.routeId}::${priorId}`);
        if (sharedRole === "core-component") hasCoreOverlap = true;
        else if (sharedRole === "template-or-mana") hasTemplateOverlap = true;
      }
      if (hasCoreOverlap) {
        overlapRole = "core-component";
        overlapMultiplier = policy.comboOverlapDiscounts.coreComponent;
      } else if (hasTemplateOverlap) {
        overlapRole = "template-or-mana";
        overlapMultiplier = policy.comboOverlapDiscounts.templateOrMana;
      } else {
        overlapRole = "independent";
        overlapMultiplier = policy.comboOverlapDiscounts.independent;
      }
    }

    creditedRouteIds.push(candidate.routeId);
    activeComboRoutes.push({
      routeId: candidate.routeId,
      components: candidate.components,
      feasibilityStatus: candidate.feasibilityStatus,
      rawValue: round4(candidate.rawValue),
      ...(candidate.escortMultiplier !== 1.0 ? { escortMultiplier: candidate.escortMultiplier } : {}),
      overlapRole,
      overlapMultiplier: round4(overlapMultiplier),
      effectiveContribution: round4(candidate.rawValue * overlapMultiplier),
    });
  }

  // 2. Absorb synergy edges covered by substantive active combo routes' core components (zero double-counting).
  const activeRouteComponentSets = activeComboRoutes
    .filter(
      (r) =>
        r.components.length >= 2 &&
        (r.feasibilityStatus === "feasible" ||
          r.feasibilityStatus === "conditional-feasible" ||
          r.effectiveContribution >= 0.25),
    )
    .map((r) => ({ routeId: r.routeId, set: new Set(r.components) }));

  const absorbedByRelationId = new Map<string, string[]>();
  const absorbedSynergyRelations: ContributionAttribution["absorbedSynergyRelations"] = [];

  for (const rel of advanced.mechanisms.relations) {
    if (rel.polarity !== "synergy") continue;
    const absorbingRoutes = activeRouteComponentSets
      .filter(({ set }) => set.has(rel.from.oracleId) && set.has(rel.to.oracleId))
      .map(({ routeId }) => routeId);
    if (absorbingRoutes.length > 0) {
      absorbedByRelationId.set(rel.relationId, absorbingRoutes);
      absorbedSynergyRelations.push({
        relationId: rel.relationId,
        family: rel.family,
        attribution: "absorbed-by-combo",
        absorbedByRouteIds: absorbingRoutes,
      });
    }
  }

  // 3. Synergy Channel (independent from combo): aggregate non-absorbed synergy relations by equivalenceGroups.
  //    When S-21@6.2.0 supplies edge-level candidateScore (SynergyBaseScorePolicy@1), use harmonic-power decay
  //    sum_{j=1..k} (s_j / j^0.75) so high-impact engines outrank piles of trivial low-score edges.
  //    Falls back cleanly to legacy log2(1 + members) * meanReliability when legacy fixtures omit candidateScore.
  const relationById = new Map(advanced.mechanisms.relations.map((r) => [r.relationId, r]));
  const hasScoredSynergies =
    advanced.mechanisms.scoringPolicyVersion === "SynergyBaseScorePolicy@1"
    || advanced.mechanisms.relations.some((r) => r.polarity === "synergy" && typeof r.candidateScore === "number");
  const hasScoredAnti =
    advanced.mechanisms.scoringPolicyVersion === "SynergyBaseScorePolicy@1"
    || advanced.mechanisms.relations.some((r) => r.polarity === "anti-synergy" && typeof r.candidatePenalty === "number");
  const synergyGroupCredits: ContributionAttribution["synergyGroupCredits"] = [];
  const antiSynergyDeductions: ContributionAttribution["antiSynergyDeductions"] = [];

  for (const group of advanced.mechanisms.equivalenceGroups) {
    if (group.polarity !== "synergy") continue;
    const activeRels = group.relationIds
      .map((id) => relationById.get(id))
      .filter((rel): rel is NonNullable<typeof rel> => rel !== undefined && !absorbedByRelationId.has(rel.relationId));
    const absorbedCount = group.relationCount - activeRels.length;
    const activeMembers = new Set(activeRels.map((r) => r.from.oracleId));
    const saturatedMemberWeight = activeMembers.size > 0 ? Math.log2(1 + activeMembers.size) : 0;

    let groupCredit = 0;
    if (activeRels.length > 0) {
      if (hasScoredSynergies) {
        const sortedScores = activeRels
          .map((rel) => rel.candidateScore ?? (0.25 * policy.reliabilityWeights[rel.reliabilityTier]))
          .sort((a, b) => b - a);
        groupCredit = harmonicPowerSum(sortedScores, 0.75);
      } else {
        const meanReliability = activeRels.reduce((sum, rel) => sum + policy.reliabilityWeights[rel.reliabilityTier], 0) / activeRels.length;
        groupCredit = saturatedMemberWeight * meanReliability;
      }
    }

    synergyGroupCredits.push({
      equivalenceKey: group.equivalenceKey,
      family: group.family,
      targetOracleId: group.to.oracleId,
      totalRelations: group.relationCount,
      activeRelations: activeRels.length,
      absorbedRelations: absorbedCount,
      saturatedMemberWeight: round4(saturatedMemberWeight),
      reliabilityWeightedCredit: round4(groupCredit),
    });
  }

  // Source-centered saturation for anti-synergies, respecting A-32 final verdicts
  // (rejected false-positive anti-synergy clusters incur zero deduction; unresolved clusters scale conservatively).
  const antiVerdictBySourceId = new Map(
    ledger.entries
      .filter((e) => e.kind === "anti-synergy-cluster")
      .map((e) => [e.sourceId, e.finalVerdict]),
  );
  const antiByCluster = new Map<string, {
    family: typeof advanced.mechanisms.relations[number]["family"];
    sourceOracleId: string | null;
    targets: Set<string>;
    relationCount: number;
    edgePenalties: number[];
  }>();
  for (const rel of advanced.mechanisms.relations) {
    if (rel.polarity !== "anti-synergy") continue;
    const isClique = rel.family === "shared-graveyard-card";
    const key = isClique ? `${rel.family}::clique` : `${rel.family}::${rel.from.oracleId}`;
    const existing = antiByCluster.get(key) ?? {
      family: rel.family,
      sourceOracleId: isClique ? null : rel.from.oracleId,
      targets: new Set<string>(),
      relationCount: 0,
      edgePenalties: [],
    };
    existing.targets.add(rel.to.oracleId);
    if (isClique) existing.targets.add(rel.from.oracleId);
    existing.relationCount += 1;
    if (typeof rel.candidatePenalty === "number") {
      existing.edgePenalties.push(rel.candidatePenalty);
    }
    antiByCluster.set(key, existing);
  }
  for (const [clusterKey, cluster] of antiByCluster.entries()) {
    const clusterHash = hash({ clusterKey, family: cluster.family, sourceOracleId: cluster.sourceOracleId });
    const verdict = antiVerdictBySourceId.get(clusterHash) ?? "accepted";
    if (verdict === "rejected") continue;
    const verdictScale = verdict === "unresolved" ? 0.5 : 1.0;
    let penalty: number;
    if (hasScoredAnti && cluster.edgePenalties.length > 0) {
      const sortedPenalties = [...cluster.edgePenalties].sort((a, b) => b - a);
      penalty = harmonicPowerSum(sortedPenalties, 0.75) * policy.antiSynergyWeight * verdictScale;
    } else {
      const familyWeight = cluster.family === "shared-graveyard-card"
        ? policy.antiSynergyWeight * 0.45
        : cluster.family === "symmetric-wipe-exposure"
          ? policy.antiSynergyWeight * 0.7
          : policy.antiSynergyWeight;
      penalty = Math.log2(1 + cluster.targets.size) * familyWeight * verdictScale;
    }
    antiSynergyDeductions.push({
      equivalenceKey: clusterHash,
      family: cluster.family,
      relationCount: cluster.relationCount,
      penalty: round4(penalty),
    });
  }

  synergyGroupCredits.sort(
    (a, b) => b.reliabilityWeightedCredit - a.reliabilityWeightedCredit || a.equivalenceKey.localeCompare(b.equivalenceKey),
  );
  antiSynergyDeductions.sort((a, b) => b.penalty - a.penalty || a.equivalenceKey.localeCompare(b.equivalenceKey));

  // Count strictly non-absorbed chains (excluding any chain containing an absorbed combo edge).
  const survivingChains = advanced.mechanisms.chains.filter(
    (chain) => !chain.relationIds.some((id) => absorbedByRelationId.has(id)),
  );
  let chainBonus: number;
  if (hasScoredSynergies && survivingChains.length > 0) {
    const chainStrengths = survivingChains
      .map((chain) => {
        const edgeScores = chain.relationIds.map((id) => relationById.get(id)?.candidateScore ?? 0.1);
        return edgeScores.reduce((s, v) => s + v, 0) / Math.max(1, edgeScores.length);
      })
      .sort((a, b) => b - a);
    chainBonus = Math.min(policy.chainBonusCap, harmonicPowerSum(chainStrengths, 0.65) * policy.chainBonusPerChain);
  } else {
    chainBonus = Math.min(policy.chainBonusCap, survivingChains.length * policy.chainBonusPerChain);
  }

  const rawSynergyRelationCount = advanced.mechanisms.relations.filter((r) => r.polarity === "synergy").length;
  const activeSynergyCredit = synergyGroupCredits.reduce((sum, g) => sum + g.reliabilityWeightedCredit, 0);
  const antiSynergyPenalty = antiSynergyDeductions.reduce((sum, d) => sum + d.penalty, 0);
  const netSynergyScore = Math.max(0, activeSynergyCredit + chainBonus - antiSynergyPenalty);
  const effectiveComboContribution = activeComboRoutes.reduce((sum, r) => sum + r.effectiveContribution, 0);

  return contributionAttributionSchema.parse({
    schemaVersion: "ContributionAttribution@1",
    policyVersion: policy.version,
    activeComboRoutes,
    absorbedSynergyRelations,
    synergyGroupCredits,
    antiSynergyDeductions,
    totals: {
      rawSynergyRelationCount,
      absorbedSynergyRelationCount: absorbedSynergyRelations.length,
      activeSynergyCredit: round4(activeSynergyCredit),
      chainBonus: round4(chainBonus),
      antiSynergyPenalty: round4(antiSynergyPenalty),
      netSynergyScore: round4(netSynergyScore),
      effectiveComboContribution: round4(effectiveComboContribution),
    },
  });
}

export type DecisiveNonComboCloserCategory =
  | "alternate-win"
  | "scalable-x-finisher"
  | "extra-turn-haymaker"
  | "mass-overrun"
  | "storm-finisher"
  | "polymorph-cheat-finisher"
  | "asymmetric-reset-closer";

export interface DetectedNonComboCloser {
  oracleId: string;
  category: DecisiveNonComboCloserCategory;
  polymorphEngineCount?: number;
}

const LOSE_AT_EXTRA_TURN_END_RX =
  /\b(?:at\s+the\s+beginning\s+of\s+)?that\s+turn['’]s\s+end\s+step,\s*you\s+lose\s+the\s+game\b|\byou\s+lose\s+the\s+game\s+at\s+the\s+beginning\s+of\s+that\s+turn['’]s\s+end\s+step\b/i;
const OPPONENT_ONLY_EXTRA_TURN_RX =
  /\b(?:target\s+opponent|an\s+opponent|each\s+opponent|its\s+controller|defending\s+player|that\s+player)\b[^.\n]*\btakes?\s+an\s+extra\s+turn\b/i;
const SELF_OR_CHOICE_EXTRA_TURN_RX =
  /\b(?:you|target\s+player|chosen\s+player|its\s+owner)\s+(?:may\s+)?takes?\s+an\s+extra\s+turn\b|\btake\s+an\s+extra\s+turn\b/i;
const POLYMORPH_CHEAT_RX =
  /\b(?:reveals?|exiles?)\s+cards?\s+from\s+the\s+top\s+of\s+(?:your|their)\s+library\s+until\s+(?:you|they)\s+(?:reveal|exile)\s+(?:a|an|\d+)\s+creature\s+cards?\b[^.\n]*(?:\bputs?\b|\bonto\s+the\s+battlefield\b)|\b(?:exile|destroy)\s+(?:another\s+|up\s+to\s+two\s+)?target\s+[^.\n]*\bcreatures?\b[^.\n]*\breveals?\s+cards\s+from\s+the\s+top\s+of\s+(?:your|their)\s+library\s+until\b[^.\n]*\bcreature\b/i;
const MASS_RESET_CLAUSE_RX =
  /(?:destroy|exile)\s+all\s+[^.\n]*(?:\blands\b[^.\n]*\bcreatures\b|\bcreatures\b[^.\n]*\blands\b)[^.\n]*/i;

/**
 * Shared deterministic detector for decisive non-combo closers used by both R-40 (scoring)
 * and P-51 (player-safe functional role breakdown) so both nodes stay 100% aligned.
 * - Excludes self-lose delayed extra-turn spells (Final Fortune / Last Chance / Warrior's Oath / Chance for Glory / Alchemist's Gambit)
 *   and opponent-only extra-turn effects.
 * - Detects constrained polymorph/cheat-to-battlefield big-threat packages and asymmetric mass-reset lock closers
 *   purely from deck structure and official Oracle text (zero card-name hardcoding).
 */
export function detectDecisiveNonComboClosers(
  cardFacts: BasicAnalysisHandoffV7["cardFacts"],
): DetectedNonComboCloser[] {
  const results: DetectedNonComboCloser[] = [];
  const seen = new Set<string>();

  let polymorphEngineCount = 0;
  let mainCreatureCount = 0;
  let highMvMainCreatureCount = 0;
  const highMvMainCreatureIds = new Set<string>();
  let commanderIsPlaneswalker = false;
  let commanderIsEnchantment = false;
  let planeswalkerCount = 0;
  let enchantmentCount = 0;

  for (const fact of cardFacts) {
    const fullText = stripReminderParens(fact.faces.map((f) => f.oracleText ?? "").join("\n"));
    const frontTypes = fact.faces[0]?.cardTypes ?? [];
    if (POLYMORPH_CHEAT_RX.test(fullText)) {
      polymorphEngineCount += fact.quantity;
    }
    if (fact.zone === "command") {
      if (frontTypes.includes("Planeswalker")) commanderIsPlaneswalker = true;
      if (frontTypes.includes("Enchantment")) commanderIsEnchantment = true;
    } else if (frontTypes.includes("Creature")) {
      mainCreatureCount += fact.quantity;
      if (fact.manaValue >= 6) {
        highMvMainCreatureCount += fact.quantity;
        highMvMainCreatureIds.add(fact.oracleId);
      }
    }
    if (frontTypes.includes("Planeswalker")) planeswalkerCount += fact.quantity;
    if (frontTypes.includes("Enchantment")) enchantmentCount += fact.quantity;
  }

  const hasPolymorphPackage =
    polymorphEngineCount >= 2 &&
    mainCreatureCount >= 1 &&
    mainCreatureCount <= 6 &&
    (highMvMainCreatureCount >= 2 || highMvMainCreatureCount / mainCreatureCount >= 0.5);

  const pushUnique = (entry: DetectedNonComboCloser) => {
    if (seen.has(entry.oracleId)) return;
    seen.add(entry.oracleId);
    results.push(entry);
  };

  for (const fact of cardFacts) {
    const fullText = stripReminderParens(fact.faces.map((f) => f.oracleText ?? "").join("\n"));
    const manaCost = fact.faces.map((f) => f.manaCost ?? "").join("");

    // 1. Alternate win condition ("you win the game")
    if (/\byou win the game\b/i.test(fullText)) {
      pushUnique({ oracleId: fact.oracleId, category: "alternate-win" });
      continue;
    }
    // 2. Scalable {X} big-mana table-ending spells (exclude single-target clones)
    if (
      /\{X\}/i.test(manaCost) &&
      !/\benter(?:s)? as a copy\b/i.test(fullText) &&
      /\b(each opponent|target opponent|create x|copy [^.\n]* x times|loses? (?:three|\d+|x) life|sacrifices? a nonland|deals? x damage to each)\b/i.test(fullText)
    ) {
      pushUnique({ oracleId: fact.oracleId, category: "scalable-x-finisher" });
      continue;
    }
    // 3. Extra turn haymaker (excluding prevention, opponent-only, and self-lose end-step spells)
    if (
      /\btakes? an extra turn\b/i.test(fullText) &&
      !/\bwould\s+take\s+an\s+extra\s+turn\b|\bcan['’]t\s+take\s+extra\s+turns?\b/i.test(fullText) &&
      !(OPPONENT_ONLY_EXTRA_TURN_RX.test(fullText) && !SELF_OR_CHOICE_EXTRA_TURN_RX.test(fullText)) &&
      !LOSE_AT_EXTRA_TURN_END_RX.test(fullText)
    ) {
      pushUnique({ oracleId: fact.oracleId, category: "extra-turn-haymaker" });
      continue;
    }
    // 4. Mass overrun / lethal combat multiplier (handles both "creatures you control get +X/+X"
    // and "creatures you control gain trample/flying and get +X/+X" e.g. Craterhoof Behemoth, Moonshaker Cavalry,
    // Overwhelming Stampede, End-Raze Forerunners, Finale of Devastation).
    if (
      /\bcreatures you control\s+(?:(?:gain\s+[^,.\n]{1,40}\s+and\s+)?get\s+\+(?:x|[3-9]|\d{2,})\/\+(?:x|[3-9]|\d{2,})|get\s+\+2\/\+2\s+and\s+gain\s+[^.\n]*(?:trample|flying|double strike)|gain\s+[^,.\n]*(?:trample|flying|double strike)[^,.\n]*\s+and\s+get\s+\+2\/\+2)\b|\bgain infect\b|\bgain control of all creatures\b/i.test(fullText)
    ) {
      pushUnique({ oracleId: fact.oracleId, category: "mass-overrun" });
      continue;
    }
    // 5. Storm table finishers
    if (
      /\bstorm\b/i.test(fullText) &&
      /\b(deals? \d+ damage|mills? (?:three|\d+) cards|loses? \d+ life|exile the top card of your library)\b/i.test(fullText)
    ) {
      pushUnique({ oracleId: fact.oracleId, category: "storm-finisher" });
      continue;
    }
    // 6. Constrained Polymorph / library-to-battlefield creature-cheat high-MV payoffs
    if (hasPolymorphPackage && highMvMainCreatureIds.has(fact.oracleId)) {
      pushUnique({ oracleId: fact.oracleId, category: "polymorph-cheat-finisher", polymorphEngineCount });
      continue;
    }
    // 7. Asymmetric mass-reset lock closer (wipes lands + creatures while sparing surviving commander/planeswalker/enchantment core)
    const resetMatch = MASS_RESET_CLAUSE_RX.exec(fullText);
    if (resetMatch) {
      const resetClause = resetMatch[0];
      const sparesPlaneswalkers = !/\bplaneswalkers?\b|\bpermanents\b/i.test(resetClause);
      const sparesEnchantments = !/\benchantments?\b|\bpermanents\b/i.test(resetClause);
      if (
        (sparesPlaneswalkers && (commanderIsPlaneswalker || planeswalkerCount >= 4)) ||
        (sparesEnchantments && (commanderIsEnchantment || enchantmentCount >= 8))
      ) {
        pushUnique({ oracleId: fact.oracleId, category: "asymmetric-reset-closer" });
      }
    }
  }

  return results;
}

function stripReminderParens(text: string): string {
  let out = text;
  let prev = "";
  while (out !== prev) {
    prev = out;
    out = out.replace(/\([^()]*\)/g, " ");
  }
  return out;
}

const SELF_FREE_ALT_COST_RX =
  /\byou\s+may\s+cast\s+this\s+spell\s+without\s+paying\s+its\s+mana\s+cost\b|\byou\s+may\s+pay\s+(?:0|\{0\}|\d+\s+life)\s+rather\s+than\s+pay\s+this\s+spell['’]s\s+mana\s+cost\b|\b(?:exile|discard|sacrifice|return)\s+(?:a|an|one|two)\s+[^.\n]{1,65}\brather\s+than\s+pay\s+this\s+spell['’]s\s+mana\s+cost\b|\bevoke\s*[—–-]\s*(?:exile|discard|sacrifice|pay\s+\d+\s+life|\{0\})\b/i;

export function isFreeAlternativeCostCard(fact: {
  manaValue?: number;
  faces: ReadonlyArray<{ oracleText?: string | null; cardTypes?: readonly string[]; manaCost?: string | null }>;
}): boolean {
  const frontTypes = fact.faces[0]?.cardTypes ?? [];
  if (frontTypes.includes("Land")) return false;
  const frontCost = (fact.faces[0]?.manaCost ?? "").trim();
  // Pure Phyrexian-mana spells (e.g. Mental Misstep {U/P}, Gitaxian Probe {U/P}, Gut Shot {R/P}) or 0-MV Instants/Sorceries (Pact of Negation {0})
  if ((frontTypes.includes("Instant") || frontTypes.includes("Sorcery")) && fact.manaValue === 0 && frontCost === "{0}") {
    return true;
  }
  if (/^(?:\{[WUBRGC]\/P\})+$/i.test(frontCost)) {
    return true;
  }
  return fact.faces.some((face) => SELF_FREE_ALT_COST_RX.test(stripReminderParens(face.oracleText ?? "")));
}

export function aggregateDeckFeaturesV2(
  basic: BasicAnalysisHandoffV7,
  advanced: AdvancedAnalysisHandoffV4,
  ledger: FinalLedgerV2,
  feasibility: JointFeasibilityReport,
  attributionPolicy: AttributionPolicy,
): DeckFeatureVectorV2 {
  // Average nonland MV & early-game spell velocity (CR 709.3a castable single-half MV for split/Room cards,
  // Impending cast cost, and treating free alternative-cost spells as early-castable).
  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const nonlands = basic.cardFacts.filter((f) => !(f.faces[0]?.typeLine ?? "").toLowerCase().includes("land"));
  const nonlandCopies = nonlands.reduce((sum, f) => sum + f.quantity, 0);
  const castableMvOf = (f: BasicAnalysisHandoffV7["cardFacts"][number]) => getCurveDisplayCost(f).manaValue;
  const averageNonlandManaValue = nonlandCopies > 0
    ? nonlands.reduce((sum, f) => sum + castableMvOf(f) * f.quantity, 0) / nonlandCopies
    : 0;
  const earlyNonlandCopies = nonlands
    .filter((f) => castableMvOf(f) <= 2 || isFreeAlternativeCostCard(f))
    .reduce((sum, f) => sum + f.quantity, 0);
  const earlySpellDensity = nonlandCopies > 0 ? clamp01(earlyNonlandCopies / nonlandCopies) : 0;

  const landDropTurn4Probability = basic.manaAnalysis.landDrops.find((l) => l.turn === 4)?.probability ?? 0;
  const totalLands = Math.max(1, basic.manaAnalysis.quantities.totalLandSources);
  const tappedLandShare = clamp01(
    (basic.manaAnalysis.quantities.alwaysTappedLands + 0.5 * basic.manaAnalysis.quantities.conditionalTappedLands) / totalLands,
  );

  // Mana color stability: average producerAwareOnCurve across castable nonlands (excluding free 4+ MV alt-cost spells
  // and high-MV situational self-cost-reduction spells whose unreduced printed MV is not their real cast cost),
  // normalized against the realizable un-mulliganed 100-card ceiling (~0.88).
  const castableCards = basic.manaAnalysis.cards.filter((c) => {
    const fact = factByOracle.get(c.oracleId);
    if (fact && isFreeAlternativeCostCard(fact) && fact.manaValue >= 4) return false;
    if (c.situationalCost && fact && fact.manaValue >= 5) return false;
    return c.producerAwareOnCurve > 0 || c.targetTurn > 0;
  });
  const rawManaColorStability = castableCards.length > 0
    ? castableCards.reduce((sum, c) => sum + c.producerAwareOnCurve, 0) / castableCards.length
    : 0.5;
  const manaColorStability = clamp01(rawManaColorStability / 0.88);

  const producerCount = basic.capabilityFeatures.manaProducers.reduce((sum, p) => sum + p.quantity, 0);
  const producerAccelerationDensity = clamp01(1 - Math.exp(-producerCount / 14));

  // Early & explosive ramp density: distinguish 0-1 MV fast mana & multi-mana rituals/producers from slow 3-4+ MV ramp.
  const rampOracleIds = new Set(
    basic.capabilityFeatures.roles
      .filter((r) => r.role === "mana-acceleration")
      .map((r) => r.oracleId),
  );
  let weightedRampScore = 0;
  for (const producer of basic.capabilityFeatures.manaProducers) {
    const mvWeight = producer.manaValue === 0 ? 1.65 : producer.manaValue <= 1 ? 1.35 : producer.manaValue <= 2 ? 1.0 : producer.manaValue <= 3 ? 0.5 : 0.25;
    const netBonus = producer.netManaAmount >= 2 ? 1.45 : 1.0;
    weightedRampScore += producer.quantity * mvWeight * netBonus;
    rampOracleIds.delete(producer.oracleId);
  }
  for (const oracleId of rampOracleIds) {
    const fact = factByOracle.get(oracleId);
    if (!fact) continue;
    const mvWeight = fact.manaValue <= 1 ? 1.2 : fact.manaValue <= 2 ? 1.0 : fact.manaValue <= 3 ? 0.55 : 0.25;
    weightedRampScore += fact.quantity * mvWeight;
  }
  for (const fact of basic.cardFacts) {
    if (!fact.faces[0]?.cardTypes.includes("Land")) continue;
    const fml = classifyFastManaLand(fact);
    if (fml) {
      weightedRampScore += fact.quantity * (fml.kind === "pregame-acceleration" ? 1.35 : 1.55);
    }
  }
  const earlyRampDensity = clamp01(1 - Math.exp(-weightedRampScore / 13));

  // Curve-appropriate total mana readiness: evaluates expected lands (exact tail-sum) + fast mana lands + usable fast-mana producers
  // at the deck's OWN curve target turn, blended with color stability.
  const curveTargetTurn = Math.max(2, Math.min(5, Math.round(averageNonlandManaValue) + 1));
  const librarySize = Math.max(1, 100 - basic.snapshot.commanders.length);
  const drawsAtCurve = Math.min(librarySize, 7 + Math.max(0, curveTargetTurn - 1));
  let expectedLandsAtCurve = 0;
  for (let k = 1; k <= curveTargetTurn; k += 1) {
    expectedLandsAtCurve += hypergeometricAtLeast(librarySize, Math.min(librarySize, totalLands), drawsAtCurve, k);
  }
  let fastManaLandBonusAtCurve = 0;
  for (const fact of basic.cardFacts) {
    if (fact.zone !== "main" || !fact.faces[0]?.cardTypes.includes("Land")) continue;
    const fml = classifyFastManaLand(fact);
    if (!fml) continue;
    if (fml.kind === "pregame-acceleration") {
      fastManaLandBonusAtCurve += hypergeometricAtLeast(librarySize, fact.quantity, 7, 1) * fml.extraManaBonus;
    } else {
      const reliability = fml.oneShotSacrifice ? 0.70 : 0.90;
      fastManaLandBonusAtCurve += hypergeometricAtLeast(librarySize, fact.quantity, drawsAtCurve, 1) * fml.extraManaBonus * reliability;
    }
  }
  let producerManaAtCurve = 0;
  for (const producer of basic.capabilityFeatures.manaProducers) {
    const usable = producer.manaValue === 0 || producer.consumesSource
      ? producer.manaValue < curveTargetTurn
      : producer.manaValue <= Math.max(0, curveTargetTurn - 1);
    if (!usable) continue;
    const draws = producer.manaValue === 0 || producer.consumesSource
      ? drawsAtCurve
      : Math.min(librarySize, 7 + Math.max(0, curveTargetTurn - 2));
    const accessProb = producer.zone === "command" ? 1 : hypergeometricAtLeast(librarySize, producer.quantity, draws, 1);
    const reliability = producer.consumesSource ? 0.6 : producer.manaValue <= 1 ? 0.9 : 0.78;
    producerManaAtCurve += accessProb * producer.netManaAmount * reliability;
  }
  const expectedTotalManaAtCurve =
    expectedLandsAtCurve * (1 - 0.22 * tappedLandShare)
    + fastManaLandBonusAtCurve
    + Math.min(curveTargetTurn * 2.0, producerManaAtCurve);
  const curveManaCapacity = clamp01(1 / (1 + Math.exp(-2.8 * (expectedTotalManaAtCurve / curveTargetTurn - 0.80))));
  const curveManaReadiness = clamp01(0.65 * curveManaCapacity + 0.35 * manaColorStability);

  const roleMap = new Map(basic.capabilityFeatures.roleTotals.map((r) => [r.role, r]));
  const drawRole = roleMap.get("draw-selection");
  const tutorOrRecursionEntities = (() => {
    const seen = new Map<string, number>();
    for (const r of basic.capabilityFeatures.roles) {
      if (r.status === "confirmed" && (r.role === "tutor" || r.role === "recursion")) {
        seen.set(r.oracleId, r.quantity);
      }
    }
    if (seen.size > 0) return [...seen.values()].reduce((s, q) => s + q, 0);
    return (roleMap.get("tutor")?.entities ?? 0) + (roleMap.get("recursion")?.entities ?? 0);
  })();
  const interactionRole = roleMap.get("interaction");

  // Draw efficiency: derived from objective Module 1 structuralTraits (when present):
  // - selection+draw (Ponder, Dig Through Time, Sylvan Library) receives logarithmic information-gain boost (>1.0 over blind draw)
  // - opponent-driven repeatable engines (Mystic Remora, Rhystic Study) receive 4-player frequency bonus (never penalized)
  // - pure topdeck selection (0 cards to hand, e.g. Jace's Sanctum / Victor) adds small velocity smoothing, never full draw replenishment.
  const commanderOracleIds = new Set(basic.snapshot.commanders.map((c) => c.oracleId));
  const fineRolesList = basic.capabilityFeatures.fineRoles ?? [];
  const manaCardByOracle = new Map(basic.manaAnalysis.cards.map((c) => [c.oracleId, c]));
  let weightedDrawScore = 0;

  if (fineRolesList.length > 0) {
    const drawEntriesByOracle = new Map<string, typeof fineRolesList>();
    for (const fr of fineRolesList) {
      if (fr.majorCategory !== "draw-selection") continue;
      const arr = drawEntriesByOracle.get(fr.oracleId) ?? [];
      arr.push(fr);
      drawEntriesByOracle.set(fr.oracleId, arr);
    }
    for (const [oracleId, entries] of drawEntriesByOracle.entries()) {
      const fact = factByOracle.get(oracleId);
      if (!fact) continue;
      const drawMv = manaCardByOracle.get(oracleId)?.effectiveManaSpentFloor ?? castableMvOf(fact);
      const mvWeight = drawMv <= 1 ? 1.45 : drawMv <= 2 ? 1.2 : drawMv <= 3 ? 0.95 : drawMv <= 4 ? 0.65 : 0.45;
      const cmdBonus = commanderOracleIds.has(oracleId) ? 1.65 : 1.0;

      let bestEntryScore = 0;
      for (const fr of entries) {
        const traits = fr.structuralTraits;
        if (traits?.drawQuality === "pure-topdeck-selection") {
          // Pure scry/surveil (0 net cards to hand): modest velocity smoothing, not card replenishment.
          bestEntryScore = Math.max(bestEntryScore, mvWeight * (fr.repeatable ? 0.35 : 0.2));
          continue;
        }
        const selBoost = traits?.drawQuality === "selection-plus-draw"
          ? computeSelectionQualityMultiplier(traits.lookDepth ?? 0, traits.cardsToHand ?? 0)
          : 1.0;
        const oppBonus = traits?.agency === "opponent-driven" && fr.repeatable ? 1.25 : 1.0;
        const repeatBonus = fr.repeatable ? 1.35 : 0.8;
        bestEntryScore = Math.max(bestEntryScore, mvWeight * repeatBonus * selBoost * oppBonus);
      }
      weightedDrawScore += fact.quantity * bestEntryScore * cmdBonus;
    }
  } else {
    const drawOracles = new Map<string, { repeatable: boolean }>();
    for (const r of basic.capabilityFeatures.roles) {
      if (r.role !== "draw-selection") continue;
      const prev = drawOracles.get(r.oracleId);
      drawOracles.set(r.oracleId, { repeatable: Boolean(prev?.repeatable || r.repeatable) });
    }
    for (const [oracleId, info] of drawOracles.entries()) {
      const fact = factByOracle.get(oracleId);
      if (!fact) continue;
      const drawMv = castableMvOf(fact);
      const mvWeight = drawMv <= 1 ? 1.45 : drawMv <= 2 ? 1.2 : drawMv <= 3 ? 0.95 : drawMv <= 4 ? 0.65 : 0.45;
      const repeatBonus = info.repeatable ? 1.35 : 0.8;
      const cmdBonus = commanderOracleIds.has(oracleId) ? 1.65 : 1.0;
      weightedDrawScore += fact.quantity * mvWeight * repeatBonus * cmdBonus;
    }
  }
  const drawEfficiencyScore = clamp01(1 - Math.exp(-weightedDrawScore / 10.5));

  // Interaction quality: derived objectively from effective MV (spent floor) x timing x self-contained agency.
  // Setup-dependent incidental damage engines (e.g. Warstorm Surge, All Will Be One) naturally score very low
  // on interactionEfficiency because they are high MV, non-instant, and setup-dependent.
  const fineInteractionByOracle = new Map<string, typeof fineRolesList>();
  for (const fr of fineRolesList) {
    if (fr.majorCategory !== "interaction") continue;
    const arr = fineInteractionByOracle.get(fr.oracleId) ?? [];
    arr.push(fr);
    fineInteractionByOracle.set(fr.oracleId, arr);
  }

  const interactionOracles = new Set<string>([
    ...basic.capabilityFeatures.roles
      .filter((r) => r.role === "interaction")
      .map((r) => r.oracleId),
    ...fineInteractionByOracle.keys(),
  ]);
  const interactionSubRoles = new Set<string>(
    basic.capabilityFeatures.roles
      .filter((r) => r.role === "interaction" && r.subRole !== null)
      .map((r) => r.subRole!),
  );
  for (const fr of fineRolesList) {
    if (fr.majorCategory === "interaction" && fr.efficiencyHint !== "passive-engine") {
      if (fr.fineRole === "stack-redirect" || fr.fineRole === "protection-evasion") interactionSubRoles.add("protection");
      else if (fr.fineRole === "spot-removal" || fr.fineRole === "edict") interactionSubRoles.add("single-removal");
      else if (fr.fineRole === "counterspell") interactionSubRoles.add("counterspell");
      else if (fr.fineRole === "board-wipe") interactionSubRoles.add("board-wipe");
      else if (fr.fineRole === "graveyard-hate") interactionSubRoles.add("graveyard-hate");
      else if (fr.fineRole === "stax" || fr.fineRole === "taxes") interactionSubRoles.add("stax-lock");
    }
  }
  // Saturate interaction breadth at 3 core axes (e.g. counterspell + spot removal + protection/stax/wipe/graveyard).
  const interactionSubRoleBreadth = clamp01(interactionSubRoles.size / 3.0);

  let interactionMvSum = 0;
  let interactionInstantCount = 0;
  let interactionWeightedCount = 0;
  let interactionCardCopies = 0;
  for (const oracleId of interactionOracles) {
    const fact = factByOracle.get(oracleId);
    if (!fact) continue;
    const fineEntries = fineInteractionByOracle.get(oracleId) ?? [];
    const isInstantOrFlash =
      fineEntries.some((fr) => fr.structuralTraits?.timing === "instant-speed") ||
      fact.faces.some(
        (face) => face.cardTypes.includes("Instant") || /\bflash\b/i.test(face.oracleText ?? ""),
      );
    const isFree = isFreeAlternativeCostCard(fact);
    const castMv = manaCardByOracle.get(oracleId)?.effectiveManaSpentFloor ?? castableMvOf(fact);
    const effectiveMv = isFree ? Math.min(castMv, 0.75) : castMv;
    const hasCounterspell =
      basic.capabilityFeatures.roles.some((r) => r.oracleId === oracleId && r.subRole === "counterspell") ||
      fineEntries.some((fr) => fr.fineRole === "counterspell");
    const hasSelfContained =
      fineEntries.length === 0 ||
      fineEntries.some((fr) => fr.efficiencyHint !== "passive-engine" && fr.structuralTraits?.agency !== "setup-dependent");
    const agencyFactor = hasSelfContained ? 1.0 : 0.35;
    const mvEfficiency = Math.max(0.12, clamp01((5.5 - effectiveMv) / 4.5));
    const speedFactor = isInstantOrFlash ? 1.3 : 0.72;
    const stackBonus = hasCounterspell ? 1.15 : 1.0;

    interactionCardCopies += fact.quantity;
    interactionMvSum += effectiveMv * fact.quantity;
    if (isInstantOrFlash) interactionInstantCount += fact.quantity;
    interactionWeightedCount += fact.quantity * mvEfficiency * speedFactor * stackBonus * agencyFactor;
  }
  const interactionAvgManaValue = interactionCardCopies > 0 ? interactionMvSum / interactionCardCopies : 5;
  const interactionInstantRatio = interactionCardCopies > 0 ? clamp01(interactionInstantCount / interactionCardCopies) : 0;
  const interactionEfficiency = clamp01(1 - Math.exp(-interactionWeightedCount / 9.5));

  const protectionCounterOracles = new Set<string>([
    ...basic.capabilityFeatures.roles
      .filter((r) => r.role === "interaction" && (r.subRole === "counterspell" || r.subRole === "protection"))
      .map((r) => r.oracleId),
    ...fineRolesList
      .filter((fr) => fr.fineRole === "counterspell" || fr.fineRole === "protection-evasion" || fr.fineRole === "stack-redirect")
      .map((fr) => fr.oracleId),
  ]);
  // Weight stack/permanent protection by effective castable MV and timing (instant/flash/land vs sorcery-speed permanent)
  // so 3 slow 3–4 MV enchantments do not saturate protection density like 0–1 MV free counterspells/redirects.
  let weightedProtectionScore = 0;
  for (const oracleId of protectionCounterOracles) {
    const fact = factByOracle.get(oracleId);
    if (!fact) {
      weightedProtectionScore += 0.85;
      continue;
    }
    const fineEntries = fineInteractionByOracle.get(oracleId) ?? [];
    const isLandSource = fact.faces.some((face) => face.cardTypes.includes("Land"));
    const isInstantOrFlash =
      isLandSource ||
      fineEntries.some((fr) => fr.structuralTraits?.timing === "instant-speed") ||
      fact.faces.some(
        (face) => face.cardTypes.includes("Instant") || /\bflash\b/i.test(face.oracleText ?? ""),
      );
    const isFree = isFreeAlternativeCostCard(fact);
    const castMv = isLandSource ? 0 : (manaCardByOracle.get(oracleId)?.effectiveManaSpentFloor ?? castableMvOf(fact));
    const effectiveMv = isFree ? Math.min(castMv, 0.75) : castMv;
    const mvWeight = effectiveMv <= 1 ? 1.35 : effectiveMv <= 2 ? 1.0 : effectiveMv <= 3 ? 0.72 : 0.48;
    const timingWeight = isInstantOrFlash ? 1.15 : 0.70;
    weightedProtectionScore += fact.quantity * mvWeight * timingWeight;
  }
  const protectionCounterDensity = clamp01(1 - Math.exp(-weightedProtectionScore / 7.0));
  const attribution = computeContributionAttribution(
    advanced,
    ledger,
    feasibility,
    attributionPolicy,
    protectionCounterDensity,
  );

  // Distinguish true nonland tutors from utility-land-only search (e.g., Gate/Coffers search) and basic-land ramp/fetches.
  const exactTutorPoolCount = basic.staticSearchPools.filter(
    (p) => (p.status === "exact" || p.status === "typed-upper-bound") && (p.count ?? 0) > 0,
  ).length;
  const nonlandTutorOracles = new Set<string>();
  const utilityLandOnlyTutorOracles = new Set<string>();
  const tutorableOracleSet = new Set<string>();
  for (const pool of basic.staticSearchPools) {
    if ((pool.status !== "exact" && pool.status !== "typed-upper-bound") || !pool.candidateOracleIds?.length) continue;
    const sourceFact = factByOracle.get(pool.oracleId);
    const qual = (pool.qualifier ?? "").toLowerCase();
    // Skip opponent-only search effects (e.g., Assassin's Trophy, Path to Exile).
    if (/\btargeted permanent controller|opponent's library\b/i.test(qual)) continue;
    const candidates = pool.candidateOracleIds
      .map((id) => factByOracle.get(id))
      .filter((f): f is NonNullable<typeof f> => Boolean(f));
    const hasNonlandTarget = candidates.some((c) => !c.faces[0]?.cardTypes.includes("Land"));
    const isLandSource = Boolean(sourceFact?.faces[0]?.cardTypes.includes("Land"));
    const isBasicFetchland =
      isLandSource &&
      /\b(?:plains|island|swamp|mountain|forest)\b/i.test(sourceFact?.faces[0]?.oracleText ?? "") &&
      !hasNonlandTarget;
    if (isBasicFetchland) continue;
    const hasUtilityNonBasicLandTarget = candidates.some(
      (c) =>
        c.faces[0]?.cardTypes.includes("Land") &&
        !c.faces[0]?.supertypes.includes("Basic") &&
        !(c.faces[0]?.subtypes ?? []).every((st) => ["Plains", "Island", "Swamp", "Mountain", "Forest"].includes(st)),
    );
    if (hasNonlandTarget) {
      nonlandTutorOracles.add(pool.oracleId);
      utilityLandOnlyTutorOracles.delete(pool.oracleId);
      for (const id of pool.candidateOracleIds) tutorableOracleSet.add(id);
    } else if (hasUtilityNonBasicLandTarget) {
      if (!nonlandTutorOracles.has(pool.oracleId)) {
        utilityLandOnlyTutorOracles.add(pool.oracleId);
      }
      for (const id of pool.candidateOracleIds) tutorableOracleSet.add(id);
    }
  }
  const utilityLandTutorCount = utilityLandOnlyTutorOracles.size;
  const flexibleTutorCount = nonlandTutorOracles.size + Math.min(3, Math.round(utilityLandTutorCount * 0.30));

  // MV-weighted recovery efficiency factor for Resilience:
  // Distinguishes low-MV recursion & tutors (e.g., 1–2 MV Mystical Tutor / Underworld Breach / Reanimate)
  // from slow 5–8 MV recursion doors/permanents, using the specific face MV on multi-face Split/Room cards.
  const parseManaCostMv = (cost: string | null | undefined): number | null => {
    if (!cost) return null;
    const tokens = cost.match(/\{[^}]+\}/g);
    if (!tokens || tokens.length === 0) return null;
    let total = 0;
    for (const tok of tokens) {
      const inner = tok.slice(1, -1).trim();
      if (/^\d+$/.test(inner)) total += Number(inner);
      else if (/^[XYZ]$/i.test(inner)) total += 0;
      else if (inner.includes("/")) {
        const parts = inner.split("/");
        const num = parts.find((p) => /^\d+$/.test(p));
        total += num ? Number(num) : 1;
      } else {
        total += 1;
      }
    }
    return total;
  };
  const recoveryMvWeight = (mv: number): number =>
    mv <= 1 ? 1.45 : mv <= 2 ? 1.2 : mv <= 3 ? 0.9 : mv <= 4 ? 0.65 : mv <= 5 ? 0.45 : 0.3;
  const RECOVERY_FACE_RX = /\b(?:graveyard|flashback|escape|return .* from your graveyard|cast .* from your graveyard|search your library)\b/i;

  const confirmedRecursionOracles = new Set<string>(
    basic.capabilityFeatures.roles
      .filter((r) => r.status === "confirmed" && r.role === "recursion")
      .map((r) => r.oracleId),
  );
  let weightedRecoveryUnits = 0;
  let unweightedRecoveryUnits = 0;
  const recoveryTracked = new Set<string>([...confirmedRecursionOracles, ...nonlandTutorOracles]);
  for (const oracleId of recoveryTracked) {
    const fact = factByOracle.get(oracleId);
    const isRec = confirmedRecursionOracles.has(oracleId);
    const isNonlandTut = nonlandTutorOracles.has(oracleId);
    const roleFactor = isRec ? 1.0 : isNonlandTut ? 0.65 : 0;
    if (roleFactor <= 0) continue;
    const qty = fact?.quantity ?? 1;
    unweightedRecoveryUnits += qty * roleFactor;
    if (!fact) {
      weightedRecoveryUnits += qty * roleFactor;
      continue;
    }
    const isLand = fact.faces.some((face) => face.cardTypes.includes("Land"));
    let effMv: number;
    if (isLand) {
      effMv = 1;
    } else if (fact.faces.length >= 2) {
      const matchingFaces = fact.faces.filter((face) => RECOVERY_FACE_RX.test(face.oracleText ?? ""));
      const faceMvs = matchingFaces
        .map((face) => parseManaCostMv(face.manaCost))
        .filter((v): v is number => v !== null);
      effMv = faceMvs.length > 0
        ? Math.min(...faceMvs)
        : (manaCardByOracle.get(oracleId)?.effectiveManaSpentFloor ?? castableMvOf(fact));
    } else {
      const isFree = isFreeAlternativeCostCard(fact);
      const baseMv = manaCardByOracle.get(oracleId)?.effectiveManaSpentFloor ?? castableMvOf(fact);
      effMv = isFree ? Math.min(baseMv, 1) : baseMv;
    }
    weightedRecoveryUnits += qty * roleFactor * recoveryMvWeight(effMv);
  }
  const recoveryEfficiencyFactor = unweightedRecoveryUnits > 0
    ? Math.max(0.35, Math.min(1.5, weightedRecoveryUnits / unweightedRecoveryUnits))
    : 1.0;

  // General decisive non-combo closers: alt-win effects, scalable {X} game-ending spells,
  // extra-turn haymakers, mass-overrun finishers, and Storm-engine-modulated finishers — boosted when directly tutorable in-deck.
  const stormSupportOracles = new Set<string>();
  for (const fr of fineRolesList) {
    if (
      fr.fineRole === "ritual-burst" ||
      fr.fineRole === "cost-reduction" ||
      fr.fineRole === "spell-copy" ||
      fr.fineRole === "fast-mana"
    ) {
      stormSupportOracles.add(fr.oracleId);
    }
  }
  for (const mp of basic.capabilityFeatures.manaProducers) {
    const f = factByOracle.get(mp.oracleId);
    if (f && !f.faces[0]?.cardTypes.includes("Land") && castableMvOf(f) <= 1) {
      stormSupportOracles.add(mp.oracleId);
    }
  }
  const stormSupportCount = [...stormSupportOracles].reduce((sum, oid) => sum + (factByOracle.get(oid)?.quantity ?? 1), 0);
  const stormEngineMultiplier = Math.max(0.65, Math.min(1.85, 0.65 + (stormSupportCount / 14) * 1.2));

  let closerRawScore = 0;
  const detectedClosers = detectDecisiveNonComboClosers(basic.cardFacts);
  for (const closer of detectedClosers) {
    const tutorBoost = tutorableOracleSet.has(closer.oracleId) ? 1.3 : 1.0;
    switch (closer.category) {
      case "alternate-win":
        closerRawScore += 1.75 * tutorBoost;
        break;
      case "scalable-x-finisher": {
        const rampScale = 0.65 + 0.65 * earlyRampDensity;
        closerRawScore += 1.25 * rampScale * tutorBoost;
        break;
      }
      case "extra-turn-haymaker":
        closerRawScore += 0.95 * tutorBoost;
        break;
      case "mass-overrun":
        closerRawScore += 1.05 * tutorBoost;
        break;
      case "storm-finisher":
        closerRawScore += 0.95 * stormEngineMultiplier * tutorBoost;
        break;
      case "polymorph-cheat-finisher": {
        const polymorphScale = Math.min(1.5, 0.8 + (closer.polymorphEngineCount ?? 2) * 0.175);
        closerRawScore += 1.15 * polymorphScale * tutorBoost;
        break;
      }
      case "asymmetric-reset-closer":
        closerRawScore += 1.10 * tutorBoost;
        break;
    }
  }
  const decisiveNonComboCloserScore = clamp01(1 - Math.exp(-closerRawScore / 4.2));

  const activePaths = feasibility.pathFeasibilities.filter((p) => p.status !== "inactive");
  const typicalPlanTurns = activePaths.map((p) => p.typicalViableTurn).filter((t): t is number => t !== null);
  const bestPlanTypicalTurn = typicalPlanTurns.length > 0 ? Math.min(...typicalPlanTurns) : null;
  const bestPlanTurn7JointProbability = activePaths.length > 0
    ? Math.max(...activePaths.map((p) => p.turn7JointProbability))
    : 0;

  const attributedByRouteId = new Map(attribution.activeComboRoutes.map((r) => [r.routeId, r]));
  const feasibleCombos = feasibility.comboFeasibilities.filter((c) => {
    if (c.comboDisposition === "unresolved-condition" || c.comboDisposition === "rules-rejected") return false;
    if (c.status === "feasible" || c.status === "conditional-feasible") return true;
    const attr = attributedByRouteId.get(c.targetId);
    return Boolean(attr && attr.effectiveContribution >= 0.15);
  });
  const comboEarliestTurns = feasibleCombos.map((c) => c.earliestViableTurn).filter((t): t is number => t !== null);
  const comboTypicalTurns = feasibleCombos.map((c) => c.typicalViableTurn).filter((t): t is number => t !== null);
  const reachability = feasibility.deckWinLineReachability;
  if (reachability?.earliestAnyWinLineTurn != null) {
    comboEarliestTurns.push(reachability.earliestAnyWinLineTurn);
  }
  if (reachability?.typicalAnyWinLineTurn != null) {
    comboTypicalTurns.push(reachability.typicalAnyWinLineTurn);
  }
  const bestComboEarliestTurn = comboEarliestTurns.length > 0 ? Math.min(...comboEarliestTurns) : null;
  const bestComboTypicalTurn = comboTypicalTurns.length > 0 ? Math.min(...comboTypicalTurns) : null;

  // Synergy web topology (computed strictly over non-absorbed synergy edges; numeric edge scores stay internal).
  const absorbedSet = new Set(attribution.absorbedSynergyRelations.map((r) => r.relationId));
  const activeSynergyEdges = advanced.mechanisms.relations.filter(
    (r) => r.polarity === "synergy" && !absorbedSet.has(r.relationId),
  );
  const hasScoredSynergies =
    advanced.mechanisms.scoringPolicyVersion === "SynergyBaseScorePolicy@1"
    || activeSynergyEdges.some((r) => typeof r.candidateScore === "number");
  const hasScoredAnti =
    advanced.mechanisms.scoringPolicyVersion === "SynergyBaseScorePolicy@1"
    || advanced.mechanisms.relations.some((r) => r.polarity === "anti-synergy" && typeof r.candidatePenalty === "number");

  const topEdgeScores = activeSynergyEdges
    .map((r) => r.candidateScore ?? 0)
    .sort((a, b) => b - a);
  const synergyCoreStrength = hasScoredSynergies
    ? (topEdgeScores.length > 0
      ? clamp01(topEdgeScores.slice(0, 5).reduce((s, v) => s + v, 0) / Math.min(5, topEdgeScores.length))
      : 0)
    : clamp01((attribution.synergyGroupCredits[0]?.reliabilityWeightedCredit ?? 0) / 3.0);

  const nonlandOracleSet = new Set(nonlands.map((f) => f.oracleId));
  const participatingNonlands = new Set<string>();
  const hubWeightByOracle = new Map<string, number>();
  let totalEdgeWeight = 0;
  let commanderEdgeWeight = 0;

  for (const rel of activeSynergyEdges) {
    const w = hasScoredSynergies ? (rel.candidateScore ?? 0.05) : 1;
    totalEdgeWeight += w;
    if (commanderOracleIds.has(rel.from.oracleId) || commanderOracleIds.has(rel.to.oracleId)) {
      commanderEdgeWeight += w;
    }
    hubWeightByOracle.set(rel.from.oracleId, (hubWeightByOracle.get(rel.from.oracleId) ?? 0) + w);
    hubWeightByOracle.set(rel.to.oracleId, (hubWeightByOracle.get(rel.to.oracleId) ?? 0) + w);
    if (!hasScoredSynergies || (rel.candidateScore ?? 0) >= 0.08) {
      if (nonlandOracleSet.has(rel.from.oracleId)) participatingNonlands.add(rel.from.oracleId);
      if (nonlandOracleSet.has(rel.to.oracleId)) participatingNonlands.add(rel.to.oracleId);
    }
  }

  const synergyParticipationRatio = nonlandOracleSet.size > 0
    ? clamp01(participatingNonlands.size / nonlandOracleSet.size)
    : 0;
  const commanderSynergyShare = totalEdgeWeight > 0
    ? clamp01(commanderEdgeWeight / totalEdgeWeight)
    : 0;
  const anchorIds = (advanced.mechanisms.anchors ?? []).map((a) => a.oracleId);
  const edgeHubIds = [...hubWeightByOracle.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([oracleId]) => oracleId);
  const topSynergyHubOracleIds = [...new Set([...anchorIds, ...edgeHubIds])].slice(0, 8);

  // Separate Synergy Channel density vs Combo Channel pressure (NEVER mixed or compared 1:1).
  const curveSynergyFactor = 0.65 + 0.35 * clamp01((4.5 - averageNonlandManaValue) / 2.3);
  const deduplicatedSynergyDensity = hasScoredSynergies
    ? clamp01(
      (
        0.55 * (1 - Math.exp(-attribution.totals.netSynergyScore / 32)) +
        0.30 * synergyCoreStrength +
        0.15 * synergyParticipationRatio
      ) * (0.75 + 0.25 * clamp01((4.5 - averageNonlandManaValue) / 2.3)),
    )
    : clamp01((1 - Math.exp(-attribution.totals.netSynergyScore / 180)) * curveSynergyFactor);
  const unionWinT5 = reachability?.timeline.find((pt) => pt.turn === 5)?.winConvertedEstimate ?? 0;
  const unionWinT7 = reachability?.timeline.find((pt) => pt.turn === 7)?.winConvertedEstimate ?? 0;
  const unionWinT10 = reachability?.timeline.find((pt) => pt.turn === 10)?.winConvertedEstimate ?? 0;
  const unionWinQuality = clamp01(0.40 * unionWinT5 + 0.38 * unionWinT7 + 0.22 * unionWinT10);
  const unionComboPressure = clamp01(1 - Math.exp(-unionWinQuality * 3.8));
  const attributionComboPressure = clamp01(1 - Math.exp(-attribution.totals.effectiveComboContribution / 3.2));
  const effectiveComboPressure = Math.max(attributionComboPressure, unionComboPressure);
  const antiSynergyExposure = clamp01(attribution.totals.antiSynergyPenalty / (hasScoredAnti ? 6 : 12));
  const commanderResilience = clamp01(1 - feasibility.commanderFragilityOverall);

  const totalExpressions = basic.capabilityFeatures.expressionsCount + basic.capabilityFeatures.unprojectedCount;
  const unprojectedCapabilityRatio = totalExpressions > 0
    ? clamp01(basic.capabilityFeatures.unprojectedCount / totalExpressions)
    : 0;

  // Strictly internal card score baseline (never exposed in public summary).
  let internalCardScoreBaseline: DeckFeatureVectorV2["internalCardScoreBaseline"] = {
    visibility: "internal",
    available: false,
    scorePackageHash: null,
    weightedAverage10: null,
    normalized01: null,
  };

  if (basic.cardScores) {
    const { categories, weightedTotal } = basic.cardScores.result;
    const totalWeightUnits =
      categories.land.count * categories.land.weight +
      categories.nonland.count * categories.nonland.weight +
      categories.commander.count * categories.commander.weight;
    const weightedAverage10 = totalWeightUnits > 0 ? Math.max(1, Math.min(10, weightedTotal / totalWeightUnits)) : 5;
    internalCardScoreBaseline = {
      visibility: "internal",
      available: true,
      scorePackageHash: hash(basic.cardScores),
      weightedAverage10: round4(weightedAverage10),
      // Real 100-card Commander decks physically span ~[2.4, 7.1] on weighted single-card averages
      // (jank ~2.5, precons ~3.6, focused casual ~4.5–5.0, cEDH ~6.4–7.1); align directly to [0, 1].
      normalized01: round4(clamp01((weightedAverage10 - 2.4) / 4.7)),
    };
  }

  return deckFeatureVectorV2Schema.parse({
    schemaVersion: "DeckFeatureVector@2",
    nodeVersion: R40_FEATURE_V2_VERSION,
    featureCatalogVersion: "FeatureCatalog@2",
    snapshotHash: basic.snapshot.contentHash,
    attribution,
    features: {
      averageNonlandManaValue: round4(averageNonlandManaValue),
      earlySpellDensity: round4(earlySpellDensity),
      earlyRampDensity: round4(earlyRampDensity),
      landDropTurn4Probability: round4(landDropTurn4Probability),
      curveManaReadiness: round4(curveManaReadiness),
      tappedLandShare: round4(tappedLandShare),
      manaColorStability: round4(manaColorStability),
      producerAccelerationDensity: round4(producerAccelerationDensity),
      drawRoleEntities: drawRole?.entities ?? 0,
      repeatableDrawEntities: drawRole?.repeatableEntities ?? 0,
      drawEfficiencyScore: round4(drawEfficiencyScore),
      tutorRecursionEntities: tutorOrRecursionEntities,
      recoveryEfficiencyFactor: round4(recoveryEfficiencyFactor),
      exactTutorPoolCount,
      flexibleTutorCount,
      utilityLandTutorCount,
      interactionEntities: interactionRole?.entities ?? 0,
      interactionEfficiency: round4(interactionEfficiency),
      interactionInstantRatio: round4(interactionInstantRatio),
      interactionAvgManaValue: round4(interactionAvgManaValue),
      interactionSubRoleBreadth: round4(interactionSubRoleBreadth),
      protectionCounterDensity: round4(protectionCounterDensity),
      bestPlanTypicalTurn,
      bestPlanTurn7JointProbability: round4(bestPlanTurn7JointProbability),
      bestComboEarliestTurn,
      bestComboTypicalTurn,
      activeFeasibleComboCount: feasibleCombos.length,
      effectiveComboPressure: round4(effectiveComboPressure),
      decisiveNonComboCloserScore: round4(decisiveNonComboCloserScore),
      deduplicatedSynergyDensity: round4(deduplicatedSynergyDensity),
      synergyCoreStrength: round4(synergyCoreStrength),
      synergyParticipationRatio: round4(synergyParticipationRatio),
      commanderSynergyShare: round4(commanderSynergyShare),
      topSynergyHubOracleIds,
      antiSynergyExposure: round4(antiSynergyExposure),
      commanderResilience: round4(commanderResilience),
      acceptedPlanPathCount: ledger.finalPlan.acceptedPathCount,
      candidateLoopDiagnosticCount: advanced.mechanisms.candidateLoops.length,
      unprojectedCapabilityRatio: round4(unprojectedCapabilityRatio),
    },
    internalCardScoreBaseline,
  });
}
