import {
  readinessValueEvaluationSchema,
  type ReadinessValueEvaluation,
} from "../../feasibility/readiness-value-contracts";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { type AdvancedAnalysisHandoffV4 } from "../../../02-advanced-analysis/workflow-v2";
import {
  contributionAttributionSchema,
  type AttributionPolicy,
  type ContributionAttribution,
  type FinalLedgerV2,
  type JointFeasibilityReport,
} from "../../contracts";

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

export function harmonicPowerSum(sortedDescendingValues: readonly number[], power = 0.75): number {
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
  roleOwners?: readonly { relationId: string; useKey: string }[],
  requireAcceptedSelfConflict = false,
  readinessValue?: ReadinessValueEvaluation,
): ContributionAttribution {
  if (
    readinessValue &&
    (readinessValueEvaluationSchema.parse(readinessValue).source.ledgerHash !== hash(ledger) ||
      hash(readinessValue.routes.map((row) => row.routeId).sort()) !==
        hash(advanced.knownCombos.routeGroups.routes.map((row) => row.routeId).sort()))
  )
    throw new Error("Readiness attribution source binding mismatch");
  const roleOwned = new Set(roleOwners?.map((owner) => owner.relationId));
  if (
    roleOwned.size !== (roleOwners?.length ?? 0) ||
    roleOwners?.some(
      (owner) =>
        !advanced.mechanisms.relations.some(
          (relation) => relation.relationId === owner.relationId && relation.polarity === "synergy",
        ),
    )
  ) {
    throw new Error("Role benefit owners are duplicated or refer to unknown synergy relations");
  }
  const feasByRouteId = new Map(feasibility.comboFeasibilities.map((f) => [f.targetId, f]));

  // 1. Combo Channel (independent from synergy): score ALL rules-verified combo routes continuously with ZERO probability cliff,
  //    consuming continuous 0.000-4.000 `ComboFeatureScorePolicy@1` values (and D-14 discovered helper payoff tiers for
  //    helper-only loops) modulated by D-14 continuous feasibility, merged family probability & clock, slot compactness,
  //    protection/counterspell escort multiplier, and overlap diminishing returns.
  //    Strictly excludes unresolved external-condition / incomplete-loop / rules-rejected routes.
  const familyInfoByRouteId = new Map<
    string,
    { turn5: number; turn7: number; turn10: number; turnRef: number }
  >();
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
      const readinessRow = readinessValue?.routes.find((row) => row.routeId === route.routeId);
      const feas = feasByRouteId.get(route.routeId);
      const matchingStatuses = ledger.comboStatuses.filter((c) => c.routeId === route.routeId);
      const isUnresolvedExternal =
        feas?.comboDisposition === "unresolved-condition" && readinessRow?.verdict !== "accepted";
      const isRulesRejected = feas?.comboDisposition === "rules-rejected";
      if (isRulesRejected && readinessRow?.verdict === "accepted")
        throw new Error("Readiness and rule rejection conflict");
      const isDeterministicCombo = matchingStatuses.some(
        (s) => s.evaluationMode === "deterministic-spellbook-v1",
      );
      const isHelperOnly =
        matchingStatuses.length > 0 && matchingStatuses.every((s) => Boolean(s.helperOnly));

      const ledgerBaseValue =
        isUnresolvedExternal || isRulesRejected
          ? 0
          : matchingStatuses.reduce((max, s) => {
              const val =
                s.finalVerdict === "accepted"
                  ? (s.baseValue ?? s.conditionalBaseValue ?? 0)
                  : s.gapSeverity === "resolvable-in-module3"
                    ? (s.conditionalBaseValue ?? 0)
                    : 0;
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
              bestBaseValue = 1.0;
            } else {
              bestBaseValue = ledgerBaseValue;
            }
          } else {
            bestBaseValue = ledgerBaseValue;
          }
        } else {
          // Legacy LLM S-23 fixtures: preserve direct-win floor 4 upgrade.
          bestBaseValue =
            feas?.outletCategory === "direct-win" ? Math.max(ledgerBaseValue, 4) : ledgerBaseValue;
        }

        // Respect accepted D-14/A-32 prerequisite corrections that demote a combo outlet away from game-end.
        const appliedCorrection = feasibility.appliedPrerequisiteCorrections?.find(
          (c) => c.targetRouteId === route.routeId,
        );
        if (appliedCorrection && appliedCorrection.correctedOutletCategory !== "direct-win") {
          const demotedCap =
            appliedCorrection.correctedOutletCategory === "finite-benefit" ? 1.25 : 2.1;
          bestBaseValue = Math.min(bestBaseValue, demotedCap);
        }
      }

      const famBoost = familyInfoByRouteId.get(route.routeId);
      const effectiveStatus =
        isUnresolvedExternal || isRulesRejected
          ? "inactive"
          : feas?.status === "infeasible" &&
              famBoost &&
              famBoost.turn10 >= 0.18 &&
              feas.comboDisposition === "low-probability-in-window"
            ? "conditional-feasible"
            : (feas?.status ?? "inactive");

      let feasibilityFactor = 0;
      if (
        feas &&
        !isUnresolvedExternal &&
        !isRulesRejected &&
        effectiveStatus !== "inactive" &&
        bestBaseValue > 0
      ) {
        const t5 = famBoost
          ? Math.max(feas.turn5JointProbability, famBoost.turn5)
          : feas.turn5JointProbability;
        const t7 = famBoost
          ? Math.max(feas.turn7JointProbability, famBoost.turn7)
          : feas.turn7JointProbability;
        const t10 = famBoost
          ? Math.max(feas.turn10JointProbability, famBoost.turn10)
          : feas.turn10JointProbability;
        const probQuality = clamp01(0.35 * t5 + 0.4 * t7 + 0.25 * t10);
        const routeTurnRef =
          feas.typicalViableTurn ??
          (feas.earliestViableTurn !== null ? Math.min(10, feas.earliestViableTurn + 2) : 10);
        const turnRef = famBoost ? Math.min(routeTurnRef, famBoost.turnRef) : routeTurnRef;
        const speedWeight = clamp01((11.5 - turnRef) / 6.5);
        const slotCompactness = feas.slotCount <= 2 ? 1.0 : feas.slotCount === 3 ? 0.86 : 0.72;
        const baseFeas =
          effectiveStatus === "feasible"
            ? Math.max(0.55, Math.min(1.0, 0.45 + 0.35 * probQuality + 0.25 * speedWeight))
            : effectiveStatus === "conditional-feasible"
              ? Math.max(
                  0.25,
                  Math.min(
                    policy.conditionalComboFeasibilityFactor,
                    0.22 + 0.45 * probQuality + 0.2 * speedWeight,
                  ),
                )
              : Math.min(0.45, probQuality * 1.45 * (0.55 + 0.45 * speedWeight));
        feasibilityFactor = baseFeas * slotCompactness;
      }
      const escortMultiplier =
        protectionCounterDensity > 0 && bestBaseValue >= 1.5 && feasibilityFactor > 0
          ? round4(0.94 + 0.14 * clamp01(protectionCounterDensity))
          : 1.0;
      const rawValue = readinessRow
        ? readinessRow.verdict === "accepted"
          ? bestBaseValue * readinessRow.valueFactor
          : 0
        : bestBaseValue * feasibilityFactor * escortMultiplier;
      return {
        routeId: route.routeId,
        components: [...new Set(route.components)].sort((a, b) => a.localeCompare(b)),
        feasibilityStatus: readinessRow
          ? readinessRow.verdict === "accepted"
            ? ("conditional-feasible" as const)
            : ("inactive" as const)
          : effectiveStatus,
        rawValue,
        escortMultiplier: readinessRow ? 1 : escortMultiplier,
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
      ...(candidate.escortMultiplier !== 1.0
        ? { escortMultiplier: candidate.escortMultiplier }
        : {}),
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
      if (roleOwned.has(rel.relationId))
        throw new Error("A role benefit cannot also be absorbed by a combo");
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
    advanced.mechanisms.scoringPolicyVersion === "SynergyBaseScorePolicy@1" ||
    advanced.mechanisms.relations.some(
      (r) => r.polarity === "synergy" && typeof r.candidateScore === "number",
    );
  const hasScoredAnti =
    advanced.mechanisms.scoringPolicyVersion === "SynergyBaseScorePolicy@1" ||
    advanced.mechanisms.relations.some(
      (r) => r.polarity === "anti-synergy" && typeof r.candidatePenalty === "number",
    );
  const synergyGroupCredits: ContributionAttribution["synergyGroupCredits"] = [];
  const antiSynergyDeductions: ContributionAttribution["antiSynergyDeductions"] = [];

  type PreparedSynergyGroup = {
    group: (typeof advanced.mechanisms.equivalenceGroups)[number];
    activeRels: Array<(typeof advanced.mechanisms.relations)[number]>;
    roleOwnedCount: number;
    absorbedCount: number;
    saturatedMemberWeight: number;
  };
  const preparedSynergyGroups: PreparedSynergyGroup[] = [];
  for (const group of advanced.mechanisms.equivalenceGroups) {
    if (group.polarity !== "synergy") continue;
    const activeRels = group.relationIds
      .map((id) => relationById.get(id))
      .filter(
        (rel): rel is NonNullable<typeof rel> =>
          rel !== undefined &&
          !absorbedByRelationId.has(rel.relationId) &&
          !roleOwned.has(rel.relationId),
      );
    const roleOwnedCount = group.relationIds.filter((id) => roleOwned.has(id)).length;
    const absorbedCount = group.relationCount - activeRels.length - roleOwnedCount;
    const activeMembers = new Set(activeRels.map((r) => r.from.oracleId));
    const saturatedMemberWeight = activeMembers.size > 0 ? Math.log2(1 + activeMembers.size) : 0;
    preparedSynergyGroups.push({
      group,
      activeRels,
      roleOwnedCount,
      absorbedCount,
      saturatedMemberWeight,
    });
  }

  if (hasScoredSynergies) {
    // Stage R-40 convergence for S-21@7.0.0:
    // 1) Fold sub-event equivalenceGroups sharing `(family, targetOracleId)` into a single joint harmonic
    //    decay rank `j = 1, 2, ...` so splitting fine-grained events (`gy:surveil`, `gy:mill`, etc.)
    //    never resets decay back to `j = 1`.
    // 2) Apply gentle within-family cross-hub diminishing returns (`1 / rank^0.25`) so redundant
    //    same-family hubs (e.g., 20 GY targets or 25 Sliver lords) saturate smoothly without crowding
    //    out multi-axis engines, while preserving 1:1 `equivalenceKey` alignment and exact credit sum.
    const FAMILY_HUB_HARMONIC_EXPONENT = 0.25;
    const rawGroupCredits = new Array<number>(preparedSynergyGroups.length).fill(0);
    const edgesByFamTarget = new Map<
      string,
      Array<{ groupIdx: number; relationId: string; score: number }>
    >();

    preparedSynergyGroups.forEach((prep, groupIdx) => {
      if (prep.activeRels.length === 0) return;
      const ftKey = `${prep.group.family}|${prep.group.to.oracleId}`;
      let list = edgesByFamTarget.get(ftKey);
      if (!list) {
        list = [];
        edgesByFamTarget.set(ftKey, list);
      }
      for (const rel of prep.activeRels) {
        list.push({
          groupIdx,
          relationId: rel.relationId,
          score: rel.candidateScore ?? 0.25 * policy.reliabilityWeights[rel.reliabilityTier],
        });
      }
    });

    const hubsByFamily = new Map<string, Array<{ ftKey: string; targetOracleId: string; rawCredit: number }>>();
    for (const [ftKey, entries] of edgesByFamTarget) {
      entries.sort((a, b) => b.score - a.score || a.relationId.localeCompare(b.relationId));
      let hubRaw = 0;
      for (let i = 0; i < entries.length; i += 1) {
        const contrib = entries[i].score / Math.pow(i + 1, 0.75);
        rawGroupCredits[entries[i].groupIdx] += contrib;
        hubRaw += contrib;
      }
      const sep = ftKey.indexOf("|");
      const family = ftKey.slice(0, sep);
      const targetOracleId = ftKey.slice(sep + 1);
      let famHubs = hubsByFamily.get(family);
      if (!famHubs) {
        famHubs = [];
        hubsByFamily.set(family, famHubs);
      }
      famHubs.push({ ftKey, targetOracleId, rawCredit: hubRaw });
    }

    const hubScaleByFtKey = new Map<string, number>();
    for (const famHubs of hubsByFamily.values()) {
      famHubs.sort(
        (a, b) => b.rawCredit - a.rawCredit || a.targetOracleId.localeCompare(b.targetOracleId),
      );
      famHubs.forEach((hub, rank) => {
        hubScaleByFtKey.set(hub.ftKey, 1 / Math.pow(rank + 1, FAMILY_HUB_HARMONIC_EXPONENT));
      });
    }

    preparedSynergyGroups.forEach((prep, groupIdx) => {
      const ftKey = `${prep.group.family}|${prep.group.to.oracleId}`;
      const scale = hubScaleByFtKey.get(ftKey) ?? 1;
      const groupCredit = rawGroupCredits[groupIdx] * scale;
      synergyGroupCredits.push({
        equivalenceKey: prep.group.equivalenceKey,
        family: prep.group.family,
        targetOracleId: prep.group.to.oracleId,
        totalRelations: prep.group.relationCount,
        activeRelations: prep.activeRels.length,
        absorbedRelations: prep.absorbedCount,
        ...(roleOwners ? { roleOwnedRelations: prep.roleOwnedCount } : {}),
        saturatedMemberWeight: round4(prep.saturatedMemberWeight),
        reliabilityWeightedCredit: round4(groupCredit),
      });
    });
  } else {
    for (const prep of preparedSynergyGroups) {
      let groupCredit = 0;
      if (prep.activeRels.length > 0) {
        const meanReliability =
          prep.activeRels.reduce(
            (sum, rel) => sum + policy.reliabilityWeights[rel.reliabilityTier],
            0,
          ) / prep.activeRels.length;
        groupCredit = prep.saturatedMemberWeight * meanReliability;
      }
      synergyGroupCredits.push({
        equivalenceKey: prep.group.equivalenceKey,
        family: prep.group.family,
        targetOracleId: prep.group.to.oracleId,
        totalRelations: prep.group.relationCount,
        activeRelations: prep.activeRels.length,
        absorbedRelations: prep.absorbedCount,
        ...(roleOwners ? { roleOwnedRelations: prep.roleOwnedCount } : {}),
        saturatedMemberWeight: round4(prep.saturatedMemberWeight),
        reliabilityWeightedCredit: round4(groupCredit),
      });
    }
  }

  // Source-centered saturation for anti-synergies, respecting A-32 final verdicts
  // (rejected false-positive anti-synergy clusters incur zero deduction; unresolved clusters scale conservatively).
  const antiVerdictBySourceId = new Map(
    ledger.entries
      .filter((e) => e.kind === "anti-synergy-cluster")
      .map((e) => [e.sourceId, e.finalVerdict]),
  );
  const antiByCluster = new Map<
    string,
    {
      family: (typeof advanced.mechanisms.relations)[number]["family"];
      sourceOracleId: string | null;
      targets: Set<string>;
      relationCount: number;
      edgePenalties: number[];
    }
  >();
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
    const clusterHash = hash({
      clusterKey,
      family: cluster.family,
      sourceOracleId: cluster.sourceOracleId,
    });
    if (
      requireAcceptedSelfConflict &&
      cluster.family === "stax-self-conflict" &&
      antiVerdictBySourceId.get(clusterHash) !== "accepted"
    )
      continue;
    const verdict = antiVerdictBySourceId.get(clusterHash) ?? "accepted";
    if (verdict === "rejected") continue;
    const verdictScale = verdict === "unresolved" ? 0.5 : 1.0;
    let penalty: number;
    if (hasScoredAnti && cluster.edgePenalties.length > 0) {
      const sortedPenalties = [...cluster.edgePenalties].sort((a, b) => b - a);
      penalty = harmonicPowerSum(sortedPenalties, 0.75) * policy.antiSynergyWeight * verdictScale;
    } else {
      const familyWeight =
        cluster.family === "shared-graveyard-card"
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
    (a, b) =>
      b.reliabilityWeightedCredit - a.reliabilityWeightedCredit ||
      a.equivalenceKey.localeCompare(b.equivalenceKey),
  );
  antiSynergyDeductions.sort(
    (a, b) => b.penalty - a.penalty || a.equivalenceKey.localeCompare(b.equivalenceKey),
  );

  // Count strictly non-absorbed chains (excluding any chain containing an absorbed combo edge).
  const survivingChains = advanced.mechanisms.chains.filter(
    (chain) => !chain.relationIds.some((id) => absorbedByRelationId.has(id) || roleOwned.has(id)),
  );
  let chainBonus: number;
  if (hasScoredSynergies && survivingChains.length > 0) {
    const chainStrengths = survivingChains
      .map((chain) => {
        const edgeScores = chain.relationIds.map(
          (id) => relationById.get(id)?.candidateScore ?? 0.1,
        );
        return edgeScores.reduce((s, v) => s + v, 0) / Math.max(1, edgeScores.length);
      })
      .sort((a, b) => b - a);
    chainBonus = Math.min(
      policy.chainBonusCap,
      harmonicPowerSum(chainStrengths, 0.65) * policy.chainBonusPerChain,
    );
  } else {
    chainBonus = Math.min(policy.chainBonusCap, survivingChains.length * policy.chainBonusPerChain);
  }

  const rawSynergyRelationCount = advanced.mechanisms.relations.filter(
    (r) => r.polarity === "synergy",
  ).length;
  const activeSynergyCredit = synergyGroupCredits.reduce(
    (sum, g) => sum + g.reliabilityWeightedCredit,
    0,
  );
  const antiSynergyPenalty = antiSynergyDeductions.reduce((sum, d) => sum + d.penalty, 0);
  const netSynergyScore = Math.max(0, activeSynergyCredit + chainBonus - antiSynergyPenalty);
  const effectiveComboContribution = activeComboRoutes.reduce(
    (sum, r) => sum + r.effectiveContribution,
    0,
  );

  return contributionAttributionSchema.parse({
    schemaVersion: roleOwners ? "ContributionAttribution@2" : "ContributionAttribution@1",
    policyVersion: policy.version,
    ...(roleOwners ? { roleOwnedSynergyRelations: [...roleOwners] } : {}),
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
