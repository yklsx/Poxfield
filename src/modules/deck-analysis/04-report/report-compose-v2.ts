import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type { NodeManifest } from "@/lib/workflow/contracts";
import {
  classifyLandTempoRole,
  detectActiveLandSubtypeThemes,
  isProtectedThemeLand,
} from "@/modules/data-foundation/cr-rules";
import type { RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../01-basic-analysis/basic-v2";
import type {
  AdvancedAnalysisHandoffV4,
  AdvancedAnalysisHandoffAny,
} from "../02-advanced-analysis/workflow-v2";
import type { ReviewEvaluationHandoff } from "../03-review-and-evaluation/contracts";
import { detectDecisiveNonComboClosers } from "../03-review-and-evaluation/evaluation/feature-aggregate-v2";
import {
  computeManaHorizonV2,
  evaluateManaGatedComboClocksV3,
  extractCleanedRoleSignals,
} from "../03-review-and-evaluation/evaluation/structural-power";
import { assertPlayerSafeProjection } from "../03-review-and-evaluation/handoff";
import {
  enrichedGamePlanPhaseSchema,
  playerAnalysisReportV2Schema,
  reportCandidateLoopSchema,
  reportComboEntrySchema,
  reportDeckWinLineReachabilitySchema,
  reportExcludedComboSchema,
  reportSynergyAnchorSchema,
  reportSynergyChainSchema,
  reportSynergyThemeSchema,
  type EnrichedGamePlanPhase,
  type PlayerAnalysisReportV2,
  type ReportCandidateLoop,
  type ReportComboEntry,
  type ReportDeckWinLineReachability,
  type ReportExcludedCombo,
  type ReportNarrativePackage,
  type ReportPolicyV2,
  type ReportSynergyAnchor,
  type ReportSynergyChain,
  type ReportSynergyTheme,
} from "./contracts";
import {
  buildArchetypeProfile,
  buildCardDirectoryAndHighlights,
  buildOpeningHandProfile,
  buildPlayExperienceProfile,
  buildVelocityProfile,
  buildVulnerabilityProfile,
} from "./report-enrichers-v2";
import {
  COLOR_ORDER,
  buildCardRefResolver,
  formatCloserCategoryLabel,
  formatFamilyLabel,
  formatLeverCategoryLabel,
  formatOutletCategoryLabel,
  formatPrerequisiteBucketLabel,
  normalizeComboStepPrintedCosts,
  reportedPercent,
  round2,
  round4,
  sanitizePlayerProse,
  splitNonEmptyLines,
  validateGroundedNarrative,
} from "./compose/report-labels";
import { buildFunctionalRoles, buildManaBaseDeepDive } from "./compose/report-mana-and-roles";
import {
  buildAntiSynergyHighlights,
  buildDimensionExplanations,
  buildEnrichedGamePlanPaths,
  buildRule0Brief,
  computeBracketAdjustmentLevers,
  enrichDiagnostics,
  mapDiagnosticGoalTags,
} from "./compose/report-sections";
import { renderReportMarkdownV2 } from "./compose/report-markdown";

export {
  buildAntiSynergyHighlights,
  buildCardRefResolver,
  buildEnrichedGamePlanPaths,
  buildFunctionalRoles,
  buildManaBaseDeepDive,
  computeBracketAdjustmentLevers,
  enrichDiagnostics,
  mapDiagnosticGoalTags,
  normalizeComboStepPrintedCosts,
  renderReportMarkdownV2,
  validateGroundedNarrative,
};

export const P51_REPORT_V2_VERSION = "2.3.0";

export const P51_REPORT_V2_MANIFEST: NodeManifest = {
  nodeId: "P-51",
  version: P51_REPORT_V2_VERSION,
  kind: "deterministic",
  responsibility:
    "Compose comprehensive, player-safe PlayerAnalysisReportV2@1 (Option A archetype, Moxfield multi-type counts, merged T1-T6 mana timeline & M1 opening-hand risk, 3-tier CR MV profile, 8x56 fine roles, 3-bucket combos with collapsed Spellbook steps, bidirectional synergy anchors, 6-dimension rationales, Bracket levers, diagnostics, protected card directory, and zero-jargon English Markdown export) without mutating scores or leaking internal data.",
  inputSchema:
    "Module4AlignedInput@1 + BasicAnalysisHandoff@7|8 + AdvancedAnalysisHandoff@4|5 + ReviewEvaluationHandoff@1 + ReportPolicyV2@1",
  outputSchema: "PlayerAnalysisReportV2@1",
  dependencies: ["M4-INPUT"],
  cachePolicy:
    "snapshot-hash + review-handoff-hash + report-policy-version + optional-narrative-hash + node-version",
  timeoutMs: 10_000,
  failurePolicy: "abort-workflow",
  owner: "report",
};

export function composePlayerReportV2(params: {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffAny;
  reviewHandoff: ReviewEvaluationHandoff;
  policy: ReportPolicyV2;
  optionalNarrative?: ReportNarrativePackage | null;
}): PlayerAnalysisReportV2 {
  const { basic, advanced, reviewHandoff, policy, optionalNarrative } = params;
  const { resolve, resolveMany, deckOracleIds } = buildCardRefResolver(basic);
  const pub = reviewHandoff.publicSummary;
  const internal = reviewHandoff.internal;
  const conditionalSetup = Boolean(internal.featureVector.readinessConsumption);

  const commanders = pub.commanders.map((c) => resolve(c.oracleId, "deckOverview.commanders"));
  const colorSet = new Set<string>();
  for (const cmd of basic.snapshot.commanders) {
    for (const c of cmd.colorIdentity) colorSet.add(c);
  }
  const colorIdentity = COLOR_ORDER.filter((c) => colorSet.has(c));

  const totalCards =
    basic.snapshot.commanders.reduce((sum, c) => sum + c.quantity, 0) +
    basic.snapshot.mainboard.reduce((sum, c) => sum + c.quantity, 0);

  const roleTotalsByRole = new Map(
    basic.capabilityFeatures.roleTotals.map((r) => [r.role, r.oracles]),
  );
  const turn4Drop = basic.manaAnalysis.landDrops.find((l) => l.turn === 4)?.probability ?? 0;

  const manaBaseAnalysis = buildManaBaseDeepDive(
    basic,
    reviewHandoff,
    policy,
    resolve,
    resolveMany,
  );
  const functionalRoles = buildFunctionalRoles(basic, reviewHandoff, resolve, resolveMany);

  const phases: EnrichedGamePlanPhase[] = pub.finalPlan.phases.map((p) =>
    enrichedGamePlanPhaseSchema.parse({
      claimId: p.claimId,
      phase: p.phase,
      description: sanitizePlayerProse(p.description),
      verdict: p.verdict,
      evidenceCards: resolveMany(p.evidenceOracleIds, `plan-phase:${p.phase}`),
    }),
  );
  const paths = buildEnrichedGamePlanPaths(reviewHandoff, resolveMany);
  const diagnostics = enrichDiagnostics(
    basic.schemaVersion === "BasicAnalysisHandoff@9"
      ? pub.diagnostics
      : internal.jointFeasibility.diagnostics,
    resolveMany,
  );

  // Index D-13 procedure details & overlap bottlenecks per route.
  const candidateById = new Map(
    advanced.knownCombos.retrieval.candidates.map((c) => [c.candidateId, c]),
  );
  const overlapByRouteId = new Map<string, Set<string>>();
  for (const ov of advanced.knownCombos.routeGroups.overlaps) {
    const [leftRouteId, rightRouteId] = ov.routes;
    const leftSet = overlapByRouteId.get(leftRouteId) ?? new Set<string>();
    const rightSet = overlapByRouteId.get(rightRouteId) ?? new Set<string>();
    for (const oid of ov.sharedOracleIds) {
      leftSet.add(oid);
      rightSet.add(oid);
    }
    overlapByRouteId.set(leftRouteId, leftSet);
    overlapByRouteId.set(rightRouteId, rightSet);
  }

  const comboFeasById = new Map(
    internal.jointFeasibility.comboFeasibilities.map((c) => [c.targetId, c]),
  );
  const statusByRouteId = new Map<string, (typeof internal.finalLedger.comboStatuses)[number]>();
  for (const st of internal.finalLedger.comboStatuses) {
    if (st.routeId) statusByRouteId.set(st.routeId, st);
  }

  const confirmedCombos: ReportComboEntry[] = [];
  const infeasibleOrExcludedCombos: ReportExcludedCombo[] = [];

  for (const route of advanced.knownCombos.routeGroups.routes) {
    const components = resolveMany(route.components, `combo-route:${route.routeId}`);
    const feas = comboFeasById.get(route.routeId);
    const status = statusByRouteId.get(route.routeId);
    const repCandidate = route.candidateIds
      .map((id) => candidateById.get(id))
      .find((c): c is NonNullable<typeof c> => Boolean(c));
    const proc = repCandidate?.sourceProcedure;
    const manaNeededText =
      proc?.manaNeeded.status === "present" && proc.manaNeeded.value.trim().length > 0
        ? proc.manaNeeded.value.trim()
        : null;
    const prerequisites = [
      ...(proc?.easyPrerequisites.status === "present"
        ? splitNonEmptyLines(proc.easyPrerequisites.value)
        : []),
      ...(proc?.notablePrerequisites.status === "present"
        ? splitNonEmptyLines(proc.notablePrerequisites.value)
        : []),
    ];
    const steps =
      proc?.description.status === "present"
        ? splitNonEmptyLines(proc.description.value).map((s) =>
            normalizeComboStepPrintedCosts(s, basic.cardFacts),
          )
        : [];
    const results =
      proc?.produces.status === "present" ? proc.produces.value.map((p) => p.name) : [];
    const isTrueTwoCard = Boolean(
      !status?.helperOnly &&
      !status?.mandatoryDraw &&
      (feas ? feas.slotCount === 2 : true) &&
      route.components.length === 2 &&
      route.templateOracleIds.length === 0,
    );
    const disposition = feas?.comboDisposition;
    const outletCategory = feas?.outletCategory;
    const prerequisiteBucket = feas?.prerequisiteBucket;

    if (
      status?.finalVerdict !== "rejected" &&
      (conditionalSetup || disposition !== "unresolved-condition") &&
      disposition !== "rules-rejected" &&
      feas &&
      (conditionalSetup
        ? status?.finalVerdict === "accepted"
        : feas.status === "feasible" || feas.status === "conditional-feasible")
    ) {
      const t3 = feas.timeline.find((pt) => pt.turn === 3)?.jointProbability ?? 0;
      const sharedIds = [...(overlapByRouteId.get(route.routeId) ?? [])];
      confirmedCombos.push(
        reportComboEntrySchema.parse({
          routeId: route.routeId,
          components,
          isTwoCardCombo: isTrueTwoCard,
          ...(disposition ? { comboDisposition: disposition } : {}),
          ...(outletCategory ? { outletCategory } : {}),
          ...(prerequisiteBucket ? { prerequisiteBucket } : {}),
          ...(feas.resolutionNote
            ? { resolutionNote: sanitizePlayerProse(feas.resolutionNote) }
            : {}),
          manaThreshold: feas.manaThreshold,
          tutorAssistedSlots: feas.tutorAssistedSlots,
          manaNeededText,
          prerequisites,
          steps,
          results,
          sharedBottleneckCards: resolveMany(sharedIds, `combo-bottlenecks:${route.routeId}`),
          feasibilityStatus: conditionalSetup ? "conditional-feasible" : feas.status,
          earliestViableTurn: conditionalSetup ? null : feas.earliestViableTurn,
          typicalViableTurn: conditionalSetup ? null : feas.typicalViableTurn,
          turn3JointProbability: conditionalSetup ? null : round4(t3),
          turn5JointProbability: conditionalSetup ? null : feas.turn5JointProbability,
          turn7JointProbability: conditionalSetup ? null : feas.turn7JointProbability,
          turn10JointProbability: conditionalSetup ? null : feas.turn10JointProbability,
          blockingFactors: conditionalSetup
            ? [
                "Rules are accepted; setup access does not establish a route execution probability or completion turn.",
              ]
            : feas.blockingFactors.map(sanitizePlayerProse),
          timeline: conditionalSetup
            ? []
            : feas.timeline.map((pt) => ({
                turn: pt.turn,
                acquisitionProbability: pt.acquisitionProbability,
                manaProbability: pt.manaProbability,
                zoneTimingFactor: pt.zoneTimingFactor,
                jointProbability: pt.jointProbability,
              })),
        }),
      );
    } else {
      const exclusionReason: ReportExcludedCombo["exclusionReason"] =
        status?.finalVerdict === "rejected" || disposition === "rules-rejected"
          ? "rejected-in-review"
          : disposition === "unresolved-condition"
            ? "unresolved-condition"
            : disposition === "low-probability-in-window" || feas?.status === "infeasible"
              ? "low-probability-in-window"
              : "unresolved-outside-module3";
      const unresolvedGaps = (feas?.unresolvedGaps ?? []).map(sanitizePlayerProse);
      const detail = conditionalSetup
        ? "The route is not accepted as a positive mechanism; no route execution odds are assigned."
        : exclusionReason === "rejected-in-review"
          ? "Rejected during rules and consistency review; excluded from active win lines."
          : exclusionReason === "unresolved-condition"
            ? sanitizePlayerProse(
                feas?.resolutionNote ??
                  "Depends on opponent-controlled or external table-state prerequisite(s) that cannot be proven from the 100-card decklist alone.",
              )
            : exclusionReason === "low-probability-in-window"
              ? `Rules interaction is verified, but isolated single-route draw and mana probability is ${((feas?.turn7JointProbability ?? 0) * 100).toFixed(1)}% by T7 and ${((feas?.turn10JointProbability ?? 0) * 100).toFixed(1)}% by T10 (still contributes to whole-deck winning-line reachability across shared pieces).`
              : "Remained unresolved outside deterministic verification scope; not counted as an active combo.";
      infeasibleOrExcludedCombos.push(
        reportExcludedComboSchema.parse({
          routeId: route.routeId,
          components,
          exclusionReason,
          ...(disposition ? { comboDisposition: disposition } : {}),
          ...(outletCategory ? { outletCategory } : {}),
          ...(prerequisiteBucket ? { prerequisiteBucket } : {}),
          isTwoCardCombo: isTrueTwoCard,
          ...(feas ? { manaThreshold: feas.manaThreshold } : {}),
          manaNeededText,
          ...(feas
            ? {
                earliestViableTurn: conditionalSetup ? null : feas.earliestViableTurn,
                typicalViableTurn: conditionalSetup ? null : feas.typicalViableTurn,
              }
            : {}),
          prerequisites,
          steps,
          results,
          ...(unresolvedGaps.length > 0 ? { unresolvedGaps } : {}),
          ...(feas?.resolutionNote
            ? { resolutionNote: sanitizePlayerProse(feas.resolutionNote) }
            : {}),
          turn7JointProbability: !conditionalSetup && feas ? feas.turn7JointProbability : null,
          turn10JointProbability: !conditionalSetup && feas ? feas.turn10JointProbability : null,
          blockingFactors: feas ? feas.blockingFactors.map(sanitizePlayerProse) : [],
          detail,
        }),
      );
    }
  }

  // Resolve whole-deck winning-line reachability into player-safe card names.
  const rawReachability = conditionalSetup
    ? undefined
    : internal.jointFeasibility.deckWinLineReachability;
  const deckWinLineReachability: ReportDeckWinLineReachability | undefined = rawReachability
    ? reportDeckWinLineReachabilitySchema.parse({
        precisionNote: rawReachability.precisionNote,
        uniqueVerifiedRouteCount: rawReachability.uniqueVerifiedRouteCount,
        mergedFamilyCount: rawReachability.mergedFamilyCount,
        sharedBottleneckCards: resolveMany(
          rawReachability.sharedBottleneckOracleIds,
          "reachability:bottlenecks",
        ),
        deckOutletCards: resolveMany(rawReachability.deckOutletOracleIds, "reachability:outlets"),
        families: rawReachability.families.map((fam) => ({
          familyId: fam.familyId,
          outletCategory: fam.outletCategory,
          routeCount: fam.routeIds.length,
          coreCards: resolveMany(fam.coreOracleIds, `reachability:family:${fam.familyId}:core`),
          interchangeableSlots: fam.interchangeableSlotGroups.map((slot, idx) =>
            resolveMany(slot, `reachability:family:${fam.familyId}:slot:${idx}`),
          ),
          needsOutletToWin: fam.requiresSeparateOutlet,
          manaThreshold: fam.manaThreshold,
          turn5EngineProbability: fam.turn5EngineProbability,
          turn7EngineProbability: fam.turn7EngineProbability,
          turn10EngineProbability: fam.turn10EngineProbability,
          turn5WinProbability: fam.turn5WinConvertedProbability,
          turn7WinProbability: fam.turn7WinConvertedProbability,
          turn10WinProbability: fam.turn10WinConvertedProbability,
        })),
        timeline: rawReachability.timeline.map((pt) => ({
          turn: pt.turn,
          anyEngineLowerBound: pt.engineLowerBound,
          anyEngineEstimate: pt.engineEstimate,
          anyEngineUpperBound: pt.engineUpperBound,
          anyWinLineLowerBound: pt.winConvertedLowerBound,
          anyWinLineEstimate: pt.winConvertedEstimate,
          anyWinLineUpperBound: pt.winConvertedUpperBound,
        })),
        earliestAnyEngineTurn: rawReachability.earliestAnyEngineTurn,
        typicalAnyEngineTurn: rawReachability.typicalAnyEngineTurn,
        earliestAnyWinLineTurn: rawReachability.earliestAnyWinLineTurn,
        typicalAnyWinLineTurn: rawReachability.typicalAnyWinLineTurn,
      })
    : undefined;

  // Exclude candidate loops already rejected during consistency review (prevents Section 5 vs Section 6 contradiction).
  const rejectedCandidateLoopIds = new Set(
    internal.finalLedger.entries
      .filter((e) => e.kind === "candidate-loop" && e.finalVerdict === "rejected")
      .map((e) => e.sourceId),
  );
  const unverifiedCandidateLoops: ReportCandidateLoop[] = advanced.mechanisms.candidateLoops
    .filter((loop) => !rejectedCandidateLoopIds.has(loop.loopId))
    .map((loop) =>
      reportCandidateLoopSchema.parse({
        loopId: loop.loopId,
        cards: resolveMany(loop.oracleIds, `candidate-loop:${loop.loopId}`),
        families: [...loop.families],
        status: "candidate-loop-unverified",
        reason: sanitizePlayerProse(loop.reason),
      }),
    );

  // Mechanism summary & family distribution breakdown.
  const familyCounts = new Map<
    string,
    {
      family: AdvancedAnalysisHandoffV4["mechanisms"]["relations"][number]["family"];
      polarity: "synergy" | "anti-synergy";
      relationCount: number;
    }
  >();
  for (const rel of advanced.mechanisms.relations) {
    const key = `${rel.polarity}:${rel.family}`;
    const existing = familyCounts.get(key) ?? {
      family: rel.family,
      polarity: rel.polarity,
      relationCount: 0,
    };
    existing.relationCount += 1;
    familyCounts.set(key, existing);
  }
  const familyBreakdown = [...familyCounts.values()].sort(
    (a, b) => b.relationCount - a.relationCount || a.family.localeCompare(b.family),
  );

  // Enrich top deduplicated active synergy themes (1 primary row per hub card, merging same-(family, target)
  // sub-event groups from S-21@7.0.0 so activeSupportCount & sampleMembers reflect full hub support),
  // strictly excluding self-references from sampleMembers and prioritizing nonland/distinctive partners.
  const eqGroupByKey = new Map(
    advanced.mechanisms.equivalenceGroups.map((g) => [g.equivalenceKey, g]),
  );
  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));

  type MergedHubCredit = {
    primaryEquivalenceKey: string;
    family: (typeof internal.featureVector.attribution.synergyGroupCredits)[number]["family"];
    targetOracleId: string;
    primaryEvent: string;
    primarySubEventCount: number;
    activeRelations: number;
    absorbedRelations: number;
    totalCredit: number;
    memberOracleIds: Set<string>;
  };
  const mergedByFamTarget = new Map<string, MergedHubCredit>();
  for (const credit of internal.featureVector.attribution.synergyGroupCredits) {
    if (credit.activeRelations <= 0) continue;
    const rawGroup = eqGroupByKey.get(credit.equivalenceKey);
    const key = `${credit.family}|${credit.targetOracleId}`;
    const existing = mergedByFamTarget.get(key);
    const groupEvent = rawGroup?.event ?? "mechanism-support";
    if (existing) {
      existing.activeRelations += credit.activeRelations;
      existing.absorbedRelations += credit.absorbedRelations;
      existing.totalCredit += credit.reliabilityWeightedCredit;
      if (credit.activeRelations > existing.primarySubEventCount) {
        existing.primarySubEventCount = credit.activeRelations;
        existing.primaryEvent = groupEvent;
      }
      if (rawGroup) {
        for (const id of rawGroup.memberOracleIds) {
          if (id !== credit.targetOracleId) existing.memberOracleIds.add(id);
        }
      }
    } else {
      const members = new Set<string>();
      if (rawGroup) {
        for (const id of rawGroup.memberOracleIds) {
          if (id !== credit.targetOracleId) members.add(id);
        }
      }
      mergedByFamTarget.set(key, {
        primaryEquivalenceKey: credit.equivalenceKey,
        family: credit.family,
        targetOracleId: credit.targetOracleId,
        primaryEvent: groupEvent,
        primarySubEventCount: credit.activeRelations,
        activeRelations: credit.activeRelations,
        absorbedRelations: credit.absorbedRelations,
        totalCredit: credit.reliabilityWeightedCredit,
        memberOracleIds: members,
      });
    }
  }

  const seenHubOracles = new Set<string>();
  const activeSynergyHubs = [...mergedByFamTarget.values()]
    .sort(
      (a, b) =>
        b.totalCredit - a.totalCredit ||
        b.activeRelations - a.activeRelations ||
        a.primaryEquivalenceKey.localeCompare(b.primaryEquivalenceKey),
    )
    .filter((hub) => {
      if (seenHubOracles.has(hub.targetOracleId)) return false;
      seenHubOracles.add(hub.targetOracleId);
      return true;
    });

  const memberFreq = new Map<string, number>();
  for (const hub of activeSynergyHubs.slice(0, policy.maxSynergyThemesInReport)) {
    for (const id of hub.memberOracleIds) {
      memberFreq.set(id, (memberFreq.get(id) ?? 0) + 1);
    }
  }
  const synergyThemes: ReportSynergyTheme[] = activeSynergyHubs
    .slice(0, policy.maxSynergyThemesInReport)
    .map((hub) => {
      const partnerIds = [...hub.memberOracleIds];
      const rawMembers =
        partnerIds.length > 0
          ? resolveMany(partnerIds, `synergy-theme:${hub.primaryEquivalenceKey}`)
          : [];
      const sortedMembers = [...rawMembers].sort((a, b) => {
        const fa = factByOracle.get(a.oracleId);
        const fb = factByOracle.get(b.oracleId);
        const aLand = Number(Boolean(fa?.faces[0]?.cardTypes.includes("Land")));
        const bLand = Number(Boolean(fb?.faces[0]?.cardTypes.includes("Land")));
        if (aLand !== bLand) return aLand - bLand;
        const aFreq = memberFreq.get(a.oracleId) ?? 0;
        const bFreq = memberFreq.get(b.oracleId) ?? 0;
        if (aFreq !== bFreq) return aFreq - bFreq;
        return a.name.localeCompare(b.name);
      });
      return reportSynergyThemeSchema.parse({
        family: hub.family,
        target: resolve(hub.targetOracleId, `synergy-target:${hub.primaryEquivalenceKey}`),
        event: hub.primaryEvent,
        activeSupportCount: hub.activeRelations,
        absorbedIntoComboCount: hub.absorbedRelations,
        sampleMembers: sortedMembers.slice(0, policy.maxSampleMembersPerTheme),
      });
    });

  // Featured diverse multi-hop synergy chains: exclude chains containing combo-absorbed edges and rank internally
  // by mean edge candidateScore (without exposing any numeric score to the player report).
  const absorbedRelationIds = new Set(
    internal.featureVector.attribution.absorbedSynergyRelations.map((r) => r.relationId),
  );
  const relScoreById = new Map(
    advanced.mechanisms.relations.map((r) => [r.relationId, r.candidateScore ?? 0]),
  );
  const rankedChains = advanced.mechanisms.chains
    .filter((chain) => !chain.relationIds.some((rid) => absorbedRelationIds.has(rid)))
    .map((chain) => {
      const meanEdgeScore =
        chain.relationIds.length > 0
          ? chain.relationIds.reduce((s, rid) => s + (relScoreById.get(rid) ?? 0), 0) /
            chain.relationIds.length
          : 0;
      return { chain, meanEdgeScore };
    })
    .sort(
      (a, b) =>
        b.meanEdgeScore - a.meanEdgeScore || a.chain.mechanismId.localeCompare(b.chain.mechanismId),
    );

  const seenChainSignatures = new Set<string>();
  const seenCoreMid = new Set<string>();
  const topSynergyChains: ReportSynergyChain[] = [];
  for (const { chain } of rankedChains) {
    const sig = `${chain.families.join(">")}:${chain.oracleIds[0]}:${chain.oracleIds[chain.oracleIds.length - 1]}`;
    const coreKey = `${chain.families.join(">")}:${chain.oracleIds[Math.floor(chain.oracleIds.length / 2)]}`;
    if (seenChainSignatures.has(sig) || seenCoreMid.has(coreKey)) continue;
    seenChainSignatures.add(sig);
    seenCoreMid.add(coreKey);
    topSynergyChains.push(
      reportSynergyChainSchema.parse({
        mechanismId: chain.mechanismId,
        cards: chain.oracleIds.map((oid) => resolve(oid, `synergy-chain:${chain.mechanismId}`)),
        families: [...chain.families],
      }),
    );
    if (topSynergyChains.length >= Math.min(5, policy.maxSynergyChainsInReport)) break;
  }

  // D1: Player-safe bidirectional synergy anchors (strictly zero internal edge scores).
  const synergyAnchors: ReportSynergyAnchor[] = (advanced.mechanisms.anchors ?? [])
    .slice(0, 10)
    .map((a) =>
      reportSynergyAnchorSchema.parse({
        card: resolve(a.oracleId, `synergy-anchor:${a.oracleId}`),
        anchorRole: a.anchorRole,
        activeEdgeCount: a.activeEdgeCount,
        weightedSupportCopies: a.weightedSupportCopies,
        topFamilies: [...a.topFamilies],
      }),
    );

  const antiSynergyHighlights = buildAntiSynergyHighlights(
    advanced,
    reviewHandoff,
    resolve,
    resolveMany,
    policy.maxSampleMembersPerTheme,
  );

  // Full Bracket audit with complete Game Changer list & cEDH profile criteria.
  const adjustmentLevers = computeBracketAdjustmentLevers(reviewHandoff, resolveMany);
  const gameChangerCards = resolveMany(
    internal.bracketAssessment.gameChangerOracleIds,
    "bracket.gameChangerCards",
  );
  const cheapOrFreeInteractionCount = functionalRoles.interaction.cards.filter(
    (c) => c.manaValue <= 2 || c.isFreeAltCost,
  ).length;
  const hasFastWinClock =
    internal.jointFeasibility.planSpeedTier === "fast" ||
    pub.bracketAssessment.hits.some(
      (h) =>
        h.rule === "two-card-combo" ||
        h.rule === "two-card-combo-early" ||
        h.rule === "two-card-combo-setup-early",
    );

  const bracketAssessment: PlayerAnalysisReportV2["assessments"]["bracket"] = {
    policySnapshotId: pub.bracketAssessment.policySnapshotId,
    floorBracket: pub.bracketAssessment.floorBracket,
    ...(pub.bracketAssessment.gameplayBracket !== undefined
      ? { gameplayBracket: pub.bracketAssessment.gameplayBracket }
      : {}),
    recommendedBracket: pub.bracketAssessment.recommendedBracket,
    ...(pub.bracketAssessment.ruleFloorMismatchNote !== undefined
      ? { ruleFloorMismatchNote: pub.bracketAssessment.ruleFloorMismatchNote }
      : {}),
    gameChangerCount: pub.bracketAssessment.gameChangerCount,
    gameChangerCards,
    activeTwoCardComboCount: pub.bracketAssessment.activeTwoCardComboCount,
    cedhProfileMetrics: {
      qualified: pub.bracketAssessment.hits.some((h) => h.rule === "cedh-metagame-profile"),
      gameChangers: pub.bracketAssessment.gameChangerCount,
      averageNonlandManaValue: manaBaseAnalysis.averageNonlandManaValue,
      fastManaZeroOneMvCount: manaBaseAnalysis.accelerationProfile.fastManaZeroOneMvCount,
      cheapOrFreeInteractionCount,
      hasFastWinClock,
    },
    hits: pub.bracketAssessment.hits.map((h) => {
      const cards = resolveMany(h.oracleIds, `bracket-hit:${h.rule}`);
      const cardLabel = cards.map((c) => c.name).join(" + ");
      const description =
        cardLabel.length > 0
          ? h.description.replace(/combo-route-v2:[a-f0-9]+/g, cardLabel)
          : h.description;
      return {
        rule: h.rule,
        minimumBracket: h.minimumBracket,
        description,
        cards,
      };
    }),
    playerIntentNote: pub.bracketAssessment.playerIntentNote,
    adjustmentLevers,
  };

  const manaHorizon = computeManaHorizonV2(basic);
  const v3Roles = extractCleanedRoleSignals(basic, manaHorizon);
  const v3Clocks = evaluateManaGatedComboClocksV3({
    basic,
    advanced: advanced as AdvancedAnalysisHandoffV4,
    ledger: internal.finalLedger,
    baseFeasibility: internal.jointFeasibility,
    horizon: manaHorizon,
    roles: v3Roles,
  });
  const manaHorizonContext = {
    effectiveCurveMv: manaHorizon.effectiveCurveMv,
    expectedManaT2: manaHorizon.turns[1]?.expectedMana ?? 2,
    expectedManaT3: manaHorizon.turns[2]?.expectedMana ?? 3,
    expectedManaT4: manaHorizon.turns[3]?.expectedMana ?? 4,
    expectedManaT5: manaHorizon.turns[4]?.expectedMana ?? 5,
    earliestTurnFor5Mana: v3Clocks.earliestTurnFor5Mana,
    typicalTurnFor4Mana: v3Clocks.typicalTurnFor4Mana,
    typicalTurnFor6Mana: v3Clocks.typicalTurnFor6Mana,
    manaGatedEarliestWinTurn: v3Clocks.earliestAnyWinTurn,
    manaGatedTypicalWinTurn: v3Clocks.typicalAnyWinTurn,
    distinctWinFamilyCount: v3Clocks.distinctWinFamilyCount,
  };

  const dimensionExplanations = buildDimensionExplanations(
    reviewHandoff,
    manaBaseAnalysis,
    functionalRoles,
    confirmedCombos.length,
    basic.schemaVersion === "BasicAnalysisHandoff@9",
    manaHorizonContext,
  );

  const powerAssessment: PlayerAnalysisReportV2["assessments"]["power"] = {
    calibrationStatus: "uncalibrated",
    evaluationMode:
      internal.powerEstimate.mode === "structural-only-degraded"
        ? "structural-only-degraded"
        : "full-evaluation",
    pointEstimate: pub.powerAssessment.pointEstimate,
    interval: { ...pub.powerAssessment.interval },
    ...(pub.powerAssessment.rangeDrivers
      ? {
          rangeDrivers: {
            framing: pub.powerAssessment.rangeDrivers.framing,
            upside: pub.powerAssessment.rangeDrivers.upside.map((d) => ({
              code: d.code,
              summary: sanitizePlayerProse(d.summary),
            })),
            downside: pub.powerAssessment.rangeDrivers.downside.map((d) => ({
              code: d.code,
              summary: sanitizePlayerProse(d.summary),
            })),
          },
        }
      : {}),
    dimensions: { ...pub.powerAssessment.dimensions },
    dimensionExplanations,
  };

  const confComp = internal.evidenceConfidence.components;
  const confPlayerSummary = internal.evidenceConfidence.playerSummary
    ? sanitizePlayerProse(internal.evidenceConfidence.playerSummary)
    : undefined;
  const confidenceAssessment: PlayerAnalysisReportV2["assessments"]["confidence"] = {
    calibrationStatus: "uncalibrated",
    level: pub.evidenceConfidence.level,
    score: pub.evidenceConfidence.score,
    ...(confPlayerSummary ? { playerSummary: confPlayerSummary } : {}),
    pillars: {
      auditResolution: confComp.auditResolution,
      projectionCoverage: confComp.projectionCoverage,
      feasibilitySupport: confComp.feasibilitySupport,
      perturbationStability: confComp.perturbationStability,
    },
    auditCounts: {
      totalItems: internal.finalLedger.entries.length,
      accepted: internal.finalLedger.acceptedItemIds.length,
      rejected: internal.finalLedger.rejectedItemIds.length,
      unresolved: internal.finalLedger.unresolvedItemIds.length,
    },
    limitations: pub.evidenceConfidence.limitations.map(sanitizePlayerProse),
  };

  const rule0Brief = buildRule0Brief({
    conditionalSetup,
    deckName: pub.deckName,
    commanders,
    planSpeedTier: internal.jointFeasibility.planSpeedTier,
    paths,
    confirmedCombos,
    infeasibleOrExcludedCombos,
    deckWinLineReachability,
    bracket: bracketAssessment,
    power: powerAssessment,
    diagnostics,
    maxWatchouts: policy.maxRule0Watchouts,
    manaHorizonContext,
  });

  // Player-readable tuning highlights preview (strictly structural — zero card scores).
  const tuningHighlights: PlayerAnalysisReportV2["tuningHighlights"] = [];
  if (
    manaBaseAnalysis.landSummary.totalLandSources < 34 &&
    manaBaseAnalysis.landSummary.turn4LandDropProbability < 0.65 &&
    manaBaseAnalysis.averageNonlandManaValue >= 2.5
  ) {
    tuningHighlights.push({
      goal: "mana-tempo",
      title: `Strengthen early mana consistency (${manaBaseAnalysis.landSummary.totalLandSources} lands for ${manaBaseAnalysis.averageNonlandManaValue.toFixed(2)} avg MV)`,
      detail: `Turn-4 land-drop probability is ${(manaBaseAnalysis.landSummary.turn4LandDropProbability * 100).toFixed(1)}%. Adding untapped lands or cheap ramp will smooth mid-curve deployment.`,
      cards: commanders,
    });
  }
  const snapshotByOracle = new Map(
    [...basic.snapshot.commanders, ...basic.snapshot.mainboard].map((c) => [c.oracleId, c]),
  );
  const landThemes = detectActiveLandSubtypeThemes(basic.cardFacts);
  const primaryLandTheme = landThemes.activeThemes[0];
  const isDedicatedLandThemeWithUntappers =
    Boolean(primaryLandTheme && primaryLandTheme.landCount >= 6) &&
    manaBaseAnalysis.landSummary.entryUntappers.length > 0;
  if (manaBaseAnalysis.landSummary.alwaysTappedLandCards.length >= 3) {
    if (isDedicatedLandThemeWithUntappers && primaryLandTheme) {
      const themeLabel = primaryLandTheme.subtype;
      tuningHighlights.push({
        goal: "preserve-theme",
        title: `Protect land/${themeLabel} entry untappers (${manaBaseAnalysis.landSummary.entryUntappers.map((u) => u.name).join(", ")})`,
        detail: `This ${themeLabel} mana base runs ${primaryLandTheme.landCount} ${themeLabel}s (${manaBaseAnalysis.landSummary.alwaysTappedLands} always-tapped); prioritize finding ${manaBaseAnalysis.landSummary.entryUntappers.map((u) => u.name).join(" / ")} early rather than cutting core ${themeLabel} payoffs.`,
        cards: manaBaseAnalysis.landSummary.entryUntappers.slice(0, 6),
      });
    } else {
      const utilityAlwaysTappedCards: typeof manaBaseAnalysis.landSummary.alwaysTappedLandCards =
        [];
      const synergyAlwaysTappedCards: typeof manaBaseAnalysis.landSummary.alwaysTappedLandCards =
        [];
      const vanillaAlwaysTappedCards: typeof manaBaseAnalysis.landSummary.alwaysTappedLandCards =
        [];
      for (const c of manaBaseAnalysis.landSummary.alwaysTappedLandCards) {
        const snap = snapshotByOracle.get(c.oracleId);
        const fact = factByOracle.get(c.oracleId);
        const role = snap
          ? classifyLandTempoRole(snap, {
              deckThemes: landThemes,
              isFocusedSynergyFuel: fact ? isProtectedThemeLand(fact, landThemes) : false,
            })
          : "vanilla-tapped";
        if (role === "utility-tapped") utilityAlwaysTappedCards.push(c);
        else if (role === "synergy-tapped") synergyAlwaysTappedCards.push(c);
        else vanillaAlwaysTappedCards.push(c);
      }
      if (vanillaAlwaysTappedCards.length >= 3) {
        tuningHighlights.push({
          goal: "mana-tempo",
          title: `Trim ${vanillaAlwaysTappedCards.length} non-utility always-tapped lands to speed up curve`,
          detail: `${vanillaAlwaysTappedCards.length} non-utility always-tapped land(s) (${manaBaseAnalysis.landSummary.alwaysTappedLands} total always-tapped, ${((manaBaseAnalysis.landSummary.alwaysTappedLands / Math.max(1, manaBaseAnalysis.landSummary.totalLandSources)) * 100).toFixed(1)}% of the mana base) slow early curve deployment without adding spell or engine utility.`,
          cards: vanillaAlwaysTappedCards.slice(0, 6),
        });
      }
      if (synergyAlwaysTappedCards.length >= 3 && primaryLandTheme) {
        tuningHighlights.push({
          goal: "preserve-theme",
          title: `Protect ${synergyAlwaysTappedCards.length} theme-synergy tapped ${primaryLandTheme.subtype} lands`,
          detail: `These tapped lands support the deck's active ${primaryLandTheme.subtype} theme (${primaryLandTheme.landCount} lands${primaryLandTheme.supportedByUniversalOverlay ? " + universal land-type overlay" : ""}); consider entry untappers rather than replacing core theme lands.`,
          cards: synergyAlwaysTappedCards.slice(0, 6),
        });
      }
      if (utilityAlwaysTappedCards.length >= 3) {
        tuningHighlights.push({
          goal: "preserve-theme",
          title: `Evaluate ${utilityAlwaysTappedCards.length} functional tapped utility lands (Surveil/utility) vs tempo`,
          detail: `These tapped lands provide spell/graveyard/modal utility rather than being vanilla taplands; weigh their synergy value against early-turn tempo before cutting them.`,
          cards: utilityAlwaysTappedCards.slice(0, 6),
        });
      }
    }
  }
  for (const lever of adjustmentLevers.slice(0, 2)) {
    tuningHighlights.push({
      goal: "lower-bracket-or-power",
      title: `Bracket adjustment option (${formatLeverCategoryLabel(lever.category)})`,
      detail: lever.summary,
      cards: lever.affectedCards.slice(0, 6),
    });
  }
  if (synergyThemes.length > 0) {
    tuningHighlights.push({
      goal: "preserve-theme",
      title: "Protect core deck synergy anchors when making cuts",
      detail: `Top mechanical hubs drive the deck's primary synergy density (${synergyThemes
        .slice(0, 4)
        .map((t) => t.target.name)
        .join(", ")}).`,
      cards: synergyThemes.slice(0, 4).map((t) => t.target),
    });
  }
  if (antiSynergyHighlights.length > 0) {
    const topAnti = antiSynergyHighlights[0];
    tuningHighlights.push({
      goal: "increase-resilience",
      title: `Watch self-conflict exposure (${formatFamilyLabel(topAnti.family)})`,
      detail: `${topAnti.source ? topAnti.source.name : "Shared graveyard consumers"} interacts negatively with ${topAnti.affectedCardCount} deck card(s) across ${topAnti.relationCount} interaction(s).`,
      cards: topAnti.source
        ? [topAnti.source, ...topAnti.sampleAffectedCards.slice(0, 4)]
        : topAnti.sampleAffectedCards.slice(0, 5),
    });
  }
  if (manaBaseAnalysis.castabilityBottlenecks.length > 0) {
    const hardest = manaBaseAnalysis.castabilityBottlenecks.slice(0, 4);
    tuningHighlights.push({
      goal: "improve-consistency",
      title: "Address hardest-to-cast on-curve color bottlenecks",
      detail: `Lowest on-curve producer-aware castability: ${hardest.map((b) => `${b.card.name} (${(b.producerAwareOnCurve * 100).toFixed(0)}%)`).join(", ")}.`,
      cards: hardest.map((b) => b.card),
    });
  }

  const archetypeProfile = buildArchetypeProfile({
    basic,
    advanced,
    reviewHandoff,
    manaBase: manaBaseAnalysis,
    functionalRoles,
    confirmedCombos,
  });

  const playExperienceProfile = buildPlayExperienceProfile({
    basic,
    reviewHandoff,
    manaBase: manaBaseAnalysis,
    functionalRoles,
    confirmedCombos,
    resolveMany,
  });

  const openingHandProfile = buildOpeningHandProfile({
    basic,
    manaBase: manaBaseAnalysis,
    functionalRoles,
    resolve,
  });

  const velocityProfile = buildVelocityProfile(basic);

  const vulnerabilityProfile = buildVulnerabilityProfile({
    basic,
    advanced,
    reviewHandoff,
    functionalRoles,
    confirmedCombos,
    resolveMany,
  });

  const { cardDirectory, highlightGroups } = buildCardDirectoryAndHighlights({
    basic,
    advanced,
    reviewHandoff,
    manaBase: manaBaseAnalysis,
    functionalRoles,
    confirmedCombos,
    synergyThemes,
    playExperience: playExperienceProfile,
    vulnerability: vulnerabilityProfile,
    bracketAssessment,
    resolve,
  });

  const crossBranchCaveats = (internal.reviewResult.crossBranchNotes ?? [])
    .map((note) => sanitizePlayerProse(`${note.topic}: ${note.finding}`))
    .filter((note) => note.length > 0);
  const revisionNotes = pub.finalPlan.paths
    .map((p) =>
      typeof p.revisionRationale === "string" ? sanitizePlayerProse(p.revisionRationale) : null,
    )
    .filter((r): r is string => Boolean(r && r.length > 0));

  const playstyleSummary = pub.finalPlan.deckPlaystyleSummary
    ? sanitizePlayerProse(pub.finalPlan.deckPlaystyleSummary)
    : undefined;
  const mulliganGuide = pub.finalPlan.mulliganGuide
    ? {
        keepCriteria: pub.finalPlan.mulliganGuide.keepCriteria.map(sanitizePlayerProse),
        shipCriteria: pub.finalPlan.mulliganGuide.shipCriteria.map(sanitizePlayerProse),
        evidenceCards: resolveMany(
          pub.finalPlan.mulliganGuide.evidenceOracleIds,
          "gamePlan.mulliganGuide",
        ),
      }
    : undefined;
  const sequencingTips =
    pub.finalPlan.sequencingTips && pub.finalPlan.sequencingTips.length > 0
      ? pub.finalPlan.sequencingTips.map((t, idx) => ({
          tip: sanitizePlayerProse(t.tip),
          evidenceCards: resolveMany(t.evidenceOracleIds, `gamePlan.sequencingTips[${idx}]`),
        }))
      : undefined;
  const actionableWatchouts =
    pub.finalPlan.actionableWatchouts && pub.finalPlan.actionableWatchouts.length > 0
      ? pub.finalPlan.actionableWatchouts.map((w, idx) => ({
          title: sanitizePlayerProse(w.title),
          detail: sanitizePlayerProse(w.detail),
          category: w.category,
          severity: w.severity,
          cards: resolveMany(w.evidenceOracleIds, `gamePlan.actionableWatchouts[${idx}]`),
        }))
      : undefined;

  const hasDiscoveredEnginesSection = pub.acceptedDiscoveredEngines !== undefined;
  const discoveredEngines = hasDiscoveredEnginesSection
    ? (pub.acceptedDiscoveredEngines ?? []).map((eng) => ({
        engineId: eng.engineId,
        title: sanitizePlayerProse(eng.title),
        engineKind: eng.engineKind,
        members: resolveMany(eng.memberOracleIds, `report-discovered-engine:${eng.engineId}`),
        enablingConditions: eng.enablingConditions.map(sanitizePlayerProse),
        payoffSummary: sanitizePlayerProse(eng.payoffSummary),
        outletKind: eng.outletKind,
        requiresSeparateWinOutlet: eng.requiresSeparateWinOutlet,
        interruptionPoints: eng.interruptionPoints.map(sanitizePlayerProse),
        reachabilitySummary: sanitizePlayerProse(eng.reachabilitySummary),
        conditionalCaveat: sanitizePlayerProse(eng.conditionalCaveat),
      }))
    : undefined;

  const baseReport: Omit<PlayerAnalysisReportV2, "optionalNarrative"> = {
    schemaVersion: "PlayerAnalysisReportV2@1",
    nodeVersion: hasDiscoveredEnginesSection
      ? "2.6.0"
      : conditionalSetup
        ? "2.5.0"
        : basic.schemaVersion === "BasicAnalysisHandoff@9"
          ? "2.4.0"
          : P51_REPORT_V2_VERSION,
    reportVersion: hasDiscoveredEnginesSection
      ? "2.6.0"
      : conditionalSetup
        ? "2.5.0"
        : basic.schemaVersion === "BasicAnalysisHandoff@9"
          ? "2.4.0"
          : "2.3.0",
    visibility: "player-safe",
    locale: policy.locale,
    deckOverview: {
      snapshotId: basic.snapshot.snapshotId,
      snapshotHash: basic.snapshot.contentHash,
      deckName: pub.deckName,
      commanders,
      colorIdentity,
      totalCards,
      landSummary: {
        totalLandSources: basic.manaAnalysis.quantities.totalLandSources,
        frontLandCount: basic.manaAnalysis.quantities.frontLandCount,
        mdfcBackLandCount: basic.manaAnalysis.quantities.mdfcBackLandCount,
        untappedLands: basic.manaAnalysis.quantities.untappedLands,
        conditionalTappedLands: basic.manaAnalysis.quantities.conditionalTappedLands,
        alwaysTappedLands: basic.manaAnalysis.quantities.alwaysTappedLands,
        fetchLands: basic.manaAnalysis.quantities.fetchLands,
        nonlandProducers: basic.manaAnalysis.quantities.nonlandProducers,
        turn4LandDropProbability: round4(turn4Drop),
      },
      averageNonlandManaValue: internal.featureVector.features.averageNonlandManaValue,
      roleCounts: {
        drawSelection: roleTotalsByRole.get("draw-selection") ?? 0,
        manaAcceleration: roleTotalsByRole.get("mana-acceleration") ?? 0,
        interaction: roleTotalsByRole.get("interaction") ?? 0,
        tutorRecursion:
          (roleTotalsByRole.get("tutor") ?? 0) + (roleTotalsByRole.get("recursion") ?? 0),
      },
    },
    archetypeProfile,
    playExperienceProfile,
    rule0Brief,
    manaBaseAnalysis,
    openingHandProfile,
    velocityProfile,
    functionalRoles,
    gamePlan: {
      planSpeedTier: internal.jointFeasibility.planSpeedTier,
      commanderFragilityOverall: internal.jointFeasibility.commanderFragilityOverall,
      acceptedPathCount: pub.finalPlan.acceptedPathCount,
      ...(playstyleSummary ? { playstyleSummary } : {}),
      phases,
      paths,
      ...(mulliganGuide ? { mulliganGuide } : {}),
      ...(sequencingTips ? { sequencingTips } : {}),
      ...(actionableWatchouts ? { actionableWatchouts } : {}),
      revisionNotes,
      ...(crossBranchCaveats.length > 0 ? { crossBranchCaveats } : {}),
    },
    mechanismsAndCombos: {
      summary: {
        totalSynergyRelations: internal.featureVector.attribution.totals.rawSynergyRelationCount,
        absorbedSynergyRelations:
          internal.featureVector.attribution.totals.absorbedSynergyRelationCount,
        totalAntiSynergyRelations: advanced.mechanisms.relations.filter(
          (r) => r.polarity === "anti-synergy",
        ).length,
        totalEquivalenceGroups: advanced.mechanisms.equivalenceGroups.length,
        totalMultiHopChains: advanced.mechanisms.chains.length,
        familyBreakdown,
      },
      ...(deckWinLineReachability ? { deckWinLineReachability } : {}),
      confirmedCombos,
      infeasibleOrExcludedCombos,
      unverifiedCandidateLoops,
      ...(synergyAnchors.length > 0 ? { synergyAnchors } : {}),
      synergyThemes,
      topSynergyChains,
      antiSynergyHighlights,
    },
    vulnerabilityProfile,
    assessments: {
      power: powerAssessment,
      bracket: bracketAssessment,
      confidence: confidenceAssessment,
    },
    diagnostics,
    tuningHighlights,
    cardDirectory,
    highlightGroups,
    ...(discoveredEngines !== undefined ? { discoveredEngines } : {}),
    evidenceIndex: {
      deckOracleIds: [...deckOracleIds].sort((a, b) => a.localeCompare(b)),
      confirmedComboRouteIds: confirmedCombos
        .map((c) => c.routeId)
        .sort((a, b) => a.localeCompare(b)),
      excludedComboRouteIds: infeasibleOrExcludedCombos
        .map((c) => c.routeId)
        .sort((a, b) => a.localeCompare(b)),
      planClaimIds: paths.map((p) => p.claimId).sort((a, b) => a.localeCompare(b)),
      diagnosticIds: diagnostics.map((d) => d.diagnosticId).sort((a, b) => a.localeCompare(b)),
      versions: pub.versions,
      reportPolicyVersion: policy.version,
    },
    limitations: {
      powerIsHeuristic: true,
      confidenceIsUncalibrated: true,
      modificationsRequireReanalysis: true,
      notes: pub.evidenceConfidence.limitations.map(sanitizePlayerProse),
    },
  };

  let narrativeSection: PlayerAnalysisReportV2["optionalNarrative"] = {
    mode: "deterministic-structured",
    executiveSummary: null,
    playPatternNotes: [],
    authorLabel: null,
  };

  if (optionalNarrative) {
    validateGroundedNarrative(baseReport, optionalNarrative);
    narrativeSection = {
      mode: "grounded-narrative",
      executiveSummary: optionalNarrative.executiveSummary,
      playPatternNotes: [...optionalNarrative.playPatternNotes],
      authorLabel: `${optionalNarrative.provenance.modelLabel} (${optionalNarrative.provenance.executionKind})`,
    };
  }

  const parsed = playerAnalysisReportV2Schema.parse({
    ...baseReport,
    optionalNarrative: narrativeSection,
  });

  assertPlayerSafeProjection(JSON.parse(JSON.stringify(parsed)));
  return parsed;
}
