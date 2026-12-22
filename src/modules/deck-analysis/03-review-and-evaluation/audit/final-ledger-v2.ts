import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type { NodeManifest } from "@/lib/workflow/contracts";
import type { AdvancedAnalysisHandoffV4 } from "../../02-advanced-analysis/workflow-v2";
import {
  finalLedgerV2Schema,
  type FinalGamePlan,
  type FinalLedgerV2,
  type FinalPlanPath,
  type LedgerClaimEntry,
  type OnlineReviewCatalogItemV2,
  type OnlineReviewResultV2,
} from "../contracts";

export const A32_LEDGER_V4_VERSION = "4.4.0";

export const A32_LEDGER_V4_MANIFEST: NodeManifest = {
  nodeId: "A-32",
  version: A32_LEDGER_V4_VERSION,
  kind: "deterministic",
  responsibility:
    "Deterministically verify A-31@3.1.0 review and catalog/handoff integrity, enforce full-graph acyclic dependencies and strict no negative-to-positive promotion, apply threshold combo-overlap propagation, and assemble FinalLedgerV2@1 + FinalGamePlan@1.",
  inputSchema: "OnlineReviewResultV2@1 + AdvancedAnalysisHandoff@4",
  outputSchema: "FinalLedgerV2@1",
  dependencies: ["A-31"],
  cachePolicy: "audit-hash + advanced-handoff-hash + node-version",
  timeoutMs: 10_000,
  failurePolicy: "abort-workflow",
  owner: "review-and-evaluation",
};

function uniqueSorted(values: Iterable<string>): string[] {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}

function assertAcyclicDependencies(
  items: OnlineReviewCatalogItemV2[],
  decisionByItemId: ReadonlyMap<string, OnlineReviewResultV2["decisions"][number]>,
): void {
  const byId = new Map(items.map((item) => [item.itemId, item]));
  const state = new Map<string, "visiting" | "visited">();

  const visit = (itemId: string) => {
    const current = state.get(itemId);
    if (current === "visited") return;
    if (current === "visiting") {
      throw new Error(
        `A-32@${A32_LEDGER_V4_VERSION} dependency cycle detected at itemId: ${itemId}.`,
      );
    }
    state.set(itemId, "visiting");
    const item = byId.get(itemId);
    if (!item) {
      throw new Error(`A-32@${A32_LEDGER_V4_VERSION} missing dependency itemId: ${itemId}.`);
    }
    const decision = decisionByItemId.get(itemId);
    const deps = uniqueSorted([...item.dependsOnItemIds, ...(decision?.dependencyBlockers ?? [])]);
    for (const depId of deps) {
      visit(depId);
    }
    state.set(itemId, "visited");
  };

  for (const item of items) {
    visit(item.itemId);
  }
}

/**
 * Deterministic final ledger builder (A-32@4.1.0).
 * Rules enforced:
 * 1. Exact auditHash / catalogHash / advancedHandoffHash / statementHash / 1:1 decision coverage verification (fail-fast).
 * 2. Full-graph acyclic dependency verification across BOTH catalog dependsOnItemIds AND decision dependencyBlockers.
 * 3. No negative-to-positive promotion:
 *    - Prior "rejected" combos, blocking-gap combos, or value-less combos cannot become "accepted".
 *    - Unverified candidate loops ("candidate-loop-unverified") cannot become "accepted".
 * 4. Dependency propagation:
 *    - Standard items depending on any non-accepted dependency cannot remain "accepted".
 *    - Shared-bottleneck combo-overlap items remain valid whenever >= 2 dependent combo candidates are accepted,
 *      become unresolved when < 2 are accepted but >= 2 remain non-rejected, and become rejected when < 2 remain non-rejected.
 * 5. Plan revisions cannot link combo routes whose candidates are all inactive/rejected.
 */
export function buildFinalLedgerV2(
  advanced: AdvancedAnalysisHandoffV4,
  review: OnlineReviewResultV2,
): FinalLedgerV2 {
  const expectedAuditHash = hash({
    requestPacketHash: review.requestPacketHash,
    catalogHash: review.catalogHash,
    provenance: review.provenance,
    decisions: review.decisions,
    planRevisions: review.planRevisions,
    ...(review.phaseRevisions && review.phaseRevisions.length > 0
      ? { phaseRevisions: review.phaseRevisions }
      : {}),
    ...(review.supplementalPaths && review.supplementalPaths.length > 0
      ? { supplementalPaths: review.supplementalPaths }
      : {}),
    ...(review.deckPlaystyleSummary ? { deckPlaystyleSummary: review.deckPlaystyleSummary } : {}),
    ...(review.actionableWatchouts && review.actionableWatchouts.length > 0
      ? { actionableWatchouts: review.actionableWatchouts }
      : {}),
    crossBranchNotes: review.crossBranchNotes,
  });
  if (review.auditHash !== expectedAuditHash) {
    throw new Error(
      `A-32@${A32_LEDGER_V4_VERSION} auditHash verification failed: review payload was modified.`,
    );
  }
  const { catalogHash: recordedCatalogHash, ...catalogBody } = review.catalog;
  const expectedCatalogHash = hash(catalogBody);
  if (recordedCatalogHash !== expectedCatalogHash || review.catalogHash !== expectedCatalogHash) {
    throw new Error(
      `A-32@${A32_LEDGER_V4_VERSION} catalogHash verification failed: review catalog was modified.`,
    );
  }
  if (review.catalog.snapshotHash !== advanced.snapshotHash) {
    throw new Error(
      `A-32@${A32_LEDGER_V4_VERSION} snapshotHash mismatch between review catalog and Module 2 handoff.`,
    );
  }
  const expectedAdvancedHash = hash(advanced);
  if (review.catalog.advancedHandoffHash !== expectedAdvancedHash) {
    throw new Error(
      `A-32@${A32_LEDGER_V4_VERSION} advancedHandoffHash mismatch: expected ${expectedAdvancedHash}, review catalog recorded ${review.catalog.advancedHandoffHash}.`,
    );
  }

  const itemById = new Map<string, OnlineReviewCatalogItemV2>();
  for (const item of review.catalog.items) {
    if (itemById.has(item.itemId)) {
      throw new Error(`A-32@${A32_LEDGER_V4_VERSION} duplicate catalog itemId: ${item.itemId}.`);
    }
    itemById.set(item.itemId, item);
  }

  const decisionByItemId = new Map<string, OnlineReviewResultV2["decisions"][number]>();
  for (const decision of review.decisions) {
    if (decisionByItemId.has(decision.itemId)) {
      throw new Error(
        `A-32@${A32_LEDGER_V4_VERSION} duplicate review decision for itemId: ${decision.itemId}.`,
      );
    }
    if (!itemById.has(decision.itemId)) {
      throw new Error(
        `A-32@${A32_LEDGER_V4_VERSION} review decision references unknown catalog itemId: ${decision.itemId}.`,
      );
    }
    decisionByItemId.set(decision.itemId, decision);
  }
  if (decisionByItemId.size !== itemById.size) {
    throw new Error(
      `A-32@${A32_LEDGER_V4_VERSION} decision/catalog count mismatch: catalog=${itemById.size}, decisions=${decisionByItemId.size}.`,
    );
  }

  assertAcyclicDependencies(review.catalog.items, decisionByItemId);

  // Verify complete coverage and exact statementHash binding before resolution.
  for (const item of review.catalog.items) {
    const decision = decisionByItemId.get(item.itemId);
    if (!decision) {
      throw new Error(
        `A-32@${A32_LEDGER_V4_VERSION} missing explicit decision for item: ${item.itemId}.`,
      );
    }
    if (decision.statementHash !== item.statementHash) {
      throw new Error(
        `A-32@${A32_LEDGER_V4_VERSION} statementHash mismatch for item: ${item.itemId}.`,
      );
    }
    const fulfilled = new Set(decision.fulfilledObligations);
    for (const required of item.requiredObligations) {
      if (!fulfilled.has(required)) {
        throw new Error(
          `A-32@${A32_LEDGER_V4_VERSION} item ${item.itemId} lacks required obligation ${required}.`,
        );
      }
    }
  }

  // Enforce no negative-to-positive promotion on rejected/blocking combos and unverified loops.
  const assessmentByCandidateId = new Map(
    advanced.knownCombos.assessments.map((a) => [a.candidateId, a]),
  );
  for (const item of review.catalog.items) {
    const decision = decisionByItemId.get(item.itemId)!;
    if (item.kind === "combo-candidate" && decision.verdict === "accepted") {
      const assessment = assessmentByCandidateId.get(item.sourceId);
      if (
        item.priorVerdict === "rejected" ||
        assessment?.gapSeverity === "blocking" ||
        (assessment && assessment.baseValue === null && assessment.conditionalBaseValue === null)
      ) {
        throw new Error(
          `A-32@${A32_LEDGER_V4_VERSION} forbidden negative-to-positive promotion for rejected/blocking combo ${item.itemId}.`,
        );
      }
    }
    if (item.kind === "candidate-loop" && decision.verdict === "accepted") {
      throw new Error(
        `A-32@${A32_LEDGER_V4_VERSION} forbidden promotion of unverified candidate loop ${item.itemId} to accepted; candidate loops must remain unresolved or rejected.`,
      );
    }
  }

  // Resolve final verdicts in topological order with strict dependency propagation.
  const finalVerdictByItemId = new Map<string, "accepted" | "rejected" | "unresolved">();
  const entryByItemId = new Map<string, LedgerClaimEntry>();

  const resolveItem = (itemId: string): "accepted" | "rejected" | "unresolved" => {
    const existing = finalVerdictByItemId.get(itemId);
    if (existing) return existing;

    const item = itemById.get(itemId)!;
    const decision = decisionByItemId.get(itemId)!;

    const explicitBlockingIds: string[] = [];
    for (const depId of uniqueSorted(decision.dependencyBlockers)) {
      const depVerdict = resolveItem(depId);
      if (depVerdict !== "accepted") {
        explicitBlockingIds.push(depId);
      }
    }

    const catalogDeps = uniqueSorted(item.dependsOnItemIds);
    const catalogDepVerdicts = catalogDeps.map((depId) => ({ depId, verdict: resolveItem(depId) }));

    let finalVerdict = decision.verdict;
    let dependencyBlocked = false;
    let blockingItemIds: string[] = [];

    if (item.kind === "combo-overlap") {
      const acceptedDeps = catalogDepVerdicts.filter((d) => d.verdict === "accepted").length;
      const nonRejectedDeps = catalogDepVerdicts.filter((d) => d.verdict !== "rejected").length;
      const nonAcceptedCatalogIds = catalogDepVerdicts
        .filter((d) => d.verdict !== "accepted")
        .map((d) => d.depId);

      if (explicitBlockingIds.length > 0) {
        blockingItemIds = uniqueSorted([
          ...explicitBlockingIds,
          ...(acceptedDeps < 2 ? nonAcceptedCatalogIds : []),
        ]);
        if (finalVerdict === "accepted") {
          finalVerdict =
            explicitBlockingIds.some((id) => finalVerdictByItemId.get(id) === "rejected") ||
            nonRejectedDeps < 2
              ? "rejected"
              : "unresolved";
          dependencyBlocked = true;
        }
      } else if (acceptedDeps < 2) {
        blockingItemIds = nonAcceptedCatalogIds;
        if (finalVerdict === "accepted") {
          finalVerdict = nonRejectedDeps >= 2 ? "unresolved" : "rejected";
          dependencyBlocked = true;
        }
      }
    } else if (item.kind === "plan-path") {
      // G1: Decouple plan-path from all-4-phases hard veto. Explicit dependencyBlockers still block strictly;
      // catalog plan-phase links only block a plan-path when ZERO supporting phases are accepted.
      const acceptedPhases = catalogDepVerdicts.filter((d) => d.verdict === "accepted").length;
      const nonRejectedPhases = catalogDepVerdicts.filter((d) => d.verdict !== "rejected").length;
      if (explicitBlockingIds.length > 0) {
        blockingItemIds = uniqueSorted([
          ...explicitBlockingIds,
          ...(acceptedPhases === 0
            ? catalogDepVerdicts.filter((d) => d.verdict !== "accepted").map((d) => d.depId)
            : []),
        ]);
        if (finalVerdict === "accepted") {
          finalVerdict = explicitBlockingIds.some(
            (id) => finalVerdictByItemId.get(id) === "rejected",
          )
            ? "rejected"
            : "unresolved";
          dependencyBlocked = true;
        }
      } else if (catalogDepVerdicts.length > 0 && acceptedPhases === 0) {
        blockingItemIds = catalogDepVerdicts.map((d) => d.depId);
        if (finalVerdict === "accepted") {
          finalVerdict = nonRejectedPhases === 0 ? "rejected" : "unresolved";
          dependencyBlocked = true;
        }
      }
    } else {
      blockingItemIds = uniqueSorted([
        ...explicitBlockingIds,
        ...catalogDepVerdicts.filter((d) => d.verdict !== "accepted").map((d) => d.depId),
      ]);
      if (finalVerdict === "accepted" && blockingItemIds.length > 0) {
        finalVerdict = blockingItemIds.some((id) => finalVerdictByItemId.get(id) === "rejected")
          ? "rejected"
          : "unresolved";
        dependencyBlocked = true;
      }
    }

    finalVerdictByItemId.set(itemId, finalVerdict);
    entryByItemId.set(itemId, {
      itemId: item.itemId,
      kind: item.kind,
      sourceNodeId: item.sourceNodeId,
      sourceId: item.sourceId,
      statementHash: item.statementHash,
      priorVerdict: item.priorVerdict,
      reviewVerdict: decision.verdict,
      finalVerdict,
      dependencyBlocked,
      blockingItemIds,
      rationale: decision.rationale,
      evidenceOracleIds: uniqueSorted(decision.evidenceOracleIds),
    });
    return finalVerdict;
  };

  for (const item of review.catalog.items) {
    resolveItem(item.itemId);
  }

  const entries = [...entryByItemId.values()].sort((a, b) => a.itemId.localeCompare(b.itemId));
  const acceptedItemIds = entries.filter((e) => e.finalVerdict === "accepted").map((e) => e.itemId);
  const rejectedItemIds = entries.filter((e) => e.finalVerdict === "rejected").map((e) => e.itemId);
  const unresolvedItemIds = entries
    .filter((e) => e.finalVerdict === "unresolved")
    .map((e) => e.itemId);

  // Build combo status table (combining S-23 prior status + A-32 final verdict + route mapping + templates/outlets).
  // In deterministic Spellbook mode (S-23@5.0.0+), Spellbook combo validity is deterministically verified upstream
  // and omitted from the A-31 LLM catalog; A-32 derives finalVerdict directly while strictly enforcing no negative-to-positive promotion.
  const candidateById = new Map(
    advanced.knownCombos.retrieval.candidates.map((c) => [c.candidateId, c]),
  );
  const routeByCandidateId = new Map<string, string>();
  for (const route of advanced.knownCombos.routeGroups.routes) {
    for (const candidateId of route.candidateIds) {
      routeByCandidateId.set(candidateId, route.routeId);
    }
  }
  const hasComboCatalogEntries = entries.some((e) => e.kind === "combo-candidate");
  const isDeterministicComboMode =
    advanced.knownCombos.evaluationMode === "deterministic-spellbook-v1" && !hasComboCatalogEntries;

  const comboStatuses = advanced.knownCombos.assessments.map((assessment) => {
    const entry = entries.find(
      (e) => e.kind === "combo-candidate" && e.sourceId === assessment.candidateId,
    );
    let finalVerdict: "accepted" | "rejected" | "unresolved";
    if (entry) {
      finalVerdict = entry.finalVerdict;
    } else if (isDeterministicComboMode) {
      if (
        assessment.verdict === "supported" &&
        assessment.gapSeverity !== "blocking" &&
        assessment.baseValue !== null
      ) {
        finalVerdict = "accepted";
      } else if (assessment.verdict === "rejected" || assessment.gapSeverity === "blocking") {
        finalVerdict = "rejected";
      } else {
        finalVerdict = "unresolved";
      }
    } else {
      throw new Error(
        `A-32@${A32_LEDGER_V4_VERSION} missing ledger entry for combo candidate ${assessment.candidateId}.`,
      );
    }
    const candidate = candidateById.get(assessment.candidateId)!;
    const templateOracleIds = uniqueSorted(
      candidate.templateBindings.flatMap((tb) => tb.matchedOracleIds),
    );
    return {
      candidateId: assessment.candidateId,
      routeId: routeByCandidateId.get(assessment.candidateId) ?? null,
      priorVerdict: assessment.verdict,
      finalVerdict,
      gapSeverity: assessment.gapSeverity,
      baseValue: assessment.baseValue,
      conditionalBaseValue: assessment.conditionalBaseValue,
      components: uniqueSorted(candidate.components.map((c) => c.oracleId)),
      ...(templateOracleIds.length > 0 ? { templateOracleIds } : {}),
      ...(assessment.outletKinds && assessment.outletKinds.length > 0
        ? { outletKinds: [...assessment.outletKinds] }
        : {}),
      ...(assessment.bracketTag !== undefined ? { bracketTag: assessment.bracketTag } : {}),
      ...(assessment.manaValueNeeded !== undefined
        ? { manaValueNeeded: assessment.manaValueNeeded }
        : {}),
      ...(assessment.helperOnly !== undefined ? { helperOnly: assessment.helperOnly } : {}),
      ...(assessment.mandatoryDraw !== undefined
        ? { mandatoryDraw: assessment.mandatoryDraw }
        : {}),
      ...(assessment.helperTriggerKinds && assessment.helperTriggerKinds.length > 0
        ? { helperTriggerKinds: [...assessment.helperTriggerKinds] }
        : {}),
      ...(advanced.knownCombos.evaluationMode
        ? { evaluationMode: advanced.knownCombos.evaluationMode }
        : {}),
    };
  });

  const activeComboRouteIds = uniqueSorted(
    comboStatuses
      .filter(
        (c) =>
          c.routeId !== null &&
          (c.finalVerdict === "accepted" ||
            (c.finalVerdict === "unresolved" && c.gapSeverity === "resolvable-in-module3")),
      )
      .map((c) => c.routeId!),
  );
  const activeComboRouteSet = new Set(activeComboRouteIds);

  // Assemble FinalGamePlan@1 without mutating original InitialPlanCandidates@2.
  const revisionByClaimId = new Map(review.planRevisions.map((r) => [r.claimId, r]));
  const phaseRevisionByClaimId = new Map((review.phaseRevisions ?? []).map((r) => [r.claimId, r]));
  const phases = advanced.initialPlan.phases.map((phase) => {
    const entry = entries.find((e) => e.kind === "plan-phase" && e.sourceId === phase.claimId);
    if (!entry)
      throw new Error(
        `A-32@${A32_LEDGER_V4_VERSION} missing ledger entry for plan phase ${phase.claimId}.`,
      );
    const pRev = phaseRevisionByClaimId.get(phase.claimId);
    const applyPhaseRev = Boolean(pRev && entry.finalVerdict !== "rejected");
    return {
      claimId: phase.claimId,
      phase: phase.phase,
      description: applyPhaseRev && pRev ? pRev.adjustedDescription : phase.description,
      verdict: entry.finalVerdict,
      evidenceOracleIds: uniqueSorted([
        ...phase.evidence.map((e) => e.oracleId),
        ...(applyPhaseRev && pRev ? pRev.evidenceOracleIds : []),
      ]),
    };
  });

  const paths: FinalPlanPath[] = advanced.initialPlan.paths.map((path) => {
    const entry = entries.find((e) => e.kind === "plan-path" && e.sourceId === path.claimId);
    if (!entry)
      throw new Error(
        `A-32@${A32_LEDGER_V4_VERSION} missing ledger entry for plan path ${path.claimId}.`,
      );
    const revision = revisionByClaimId.get(path.claimId);
    const applyRevision = Boolean(revision && entry.finalVerdict !== "rejected");
    const mergedTags = uniqueSorted([
      ...(path.mechanismTags ?? []),
      ...(applyRevision && revision?.addedMechanismTags ? revision.addedMechanismTags : []),
    ]);
    const linkedComboRouteIds = uniqueSorted(
      applyRevision && revision?.linkedComboRouteIds ? revision.linkedComboRouteIds : [],
    );
    for (const routeId of linkedComboRouteIds) {
      if (!activeComboRouteSet.has(routeId)) {
        throw new Error(
          `A-32@${A32_LEDGER_V4_VERSION} planRevision ${path.claimId} links inactive/rejected combo route: ${routeId}.`,
        );
      }
    }
    const evidenceOracleIds = uniqueSorted([
      ...path.evidence.map((e) => e.oracleId),
      ...(applyRevision && revision ? revision.evidenceOracleIds : []),
    ]);

    return {
      claimId: path.claimId,
      description: (applyRevision && revision?.adjustedDescription) || path.description,
      verdict: entry.finalVerdict,
      commanderDependence:
        (applyRevision && revision?.adjustedCommanderDependence) || path.commanderDependence,
      requiredZones: [...path.requiredZones],
      actions: [...path.actions],
      interruptions: [...path.interruptions],
      recovery: path.recovery,
      targetTurnWindow:
        (applyRevision && revision?.adjustedTargetTurnWindow) || path.targetTurnWindow || null,
      manaThreshold:
        applyRevision && revision?.adjustedManaThreshold !== undefined
          ? revision.adjustedManaThreshold
          : (path.manaThreshold ?? null),
      mechanismTags: mergedTags,
      keySlotOracleIds: uniqueSorted(
        path.keySlotOracleIds ?? path.evidence.slice(0, 4).map((e) => e.oracleId),
      ),
      linkedComboRouteIds,
      evidenceOracleIds,
      revisedByReview: applyRevision,
      revisionRationale: applyRevision && revision ? revision.rationale : null,
    };
  });

  const supplementalPlanPaths: FinalPlanPath[] = (review.supplementalPaths ?? []).map((sp) => {
    const linkedComboRouteIds = uniqueSorted(sp.linkedComboRouteIds ?? []);
    for (const routeId of linkedComboRouteIds) {
      if (!activeComboRouteSet.has(routeId)) {
        throw new Error(
          `A-32@${A32_LEDGER_V4_VERSION} supplementalPath links inactive/rejected combo route: ${routeId}.`,
        );
      }
    }
    return {
      claimId: `a31-supplemental:${hash({ snapshotHash: advanced.snapshotHash, description: sp.description, keySlotOracleIds: sp.keySlotOracleIds })}`,
      source: "a31-supplemental" as const,
      description: sp.description,
      verdict: "accepted" as const,
      commanderDependence: sp.commanderDependence,
      requiredZones: [...sp.requiredZones],
      actions: [...sp.actions],
      interruptions: [...sp.interruptions],
      recovery: sp.recovery,
      targetTurnWindow: sp.targetTurnWindow ?? null,
      manaThreshold: sp.manaThreshold ?? null,
      mechanismTags: uniqueSorted(sp.mechanismTags ?? []),
      keySlotOracleIds: uniqueSorted(sp.keySlotOracleIds),
      linkedComboRouteIds,
      evidenceOracleIds: uniqueSorted(sp.evidenceOracleIds),
      revisedByReview: true,
      revisionRationale: sp.rationale,
    };
  });

  const allPaths: FinalPlanPath[] = [...paths, ...supplementalPlanPaths];

  const mulliganGuide = advanced.initialPlan.mulliganGuide
    ? {
        keepCriteria: [...advanced.initialPlan.mulliganGuide.keepCriteria],
        shipCriteria: [...advanced.initialPlan.mulliganGuide.shipCriteria],
        evidenceOracleIds: uniqueSorted(
          advanced.initialPlan.mulliganGuide.evidence.map((e) => e.oracleId),
        ),
      }
    : undefined;

  const sequencingTips =
    advanced.initialPlan.sequencingTips && advanced.initialPlan.sequencingTips.length > 0
      ? advanced.initialPlan.sequencingTips.map((t) => ({
          tip: t.tip,
          evidenceOracleIds: uniqueSorted(t.evidence.map((e) => e.oracleId)),
        }))
      : undefined;

  const finalPlan: FinalGamePlan = {
    schemaVersion: "FinalGamePlan@1",
    phases,
    paths: allPaths,
    acceptedPathCount: allPaths.filter((p) => p.verdict === "accepted").length,
    activeComboRouteIds,
    ...(mulliganGuide ? { mulliganGuide } : {}),
    ...(sequencingTips ? { sequencingTips } : {}),
    ...(review.deckPlaystyleSummary ? { deckPlaystyleSummary: review.deckPlaystyleSummary } : {}),
    ...(review.actionableWatchouts && review.actionableWatchouts.length > 0
      ? { actionableWatchouts: review.actionableWatchouts }
      : {}),
  };

  const consistencyFindings = entries
    .filter(
      (
        e,
      ): e is LedgerClaimEntry & {
        kind: "anti-synergy-cluster" | "candidate-loop" | "combo-overlap";
      } =>
        e.kind === "anti-synergy-cluster" ||
        e.kind === "candidate-loop" ||
        e.kind === "combo-overlap",
    )
    .map((e) => {
      const catalogItem = itemById.get(e.itemId)!;
      return {
        itemId: e.itemId,
        kind: e.kind,
        finalVerdict: e.finalVerdict,
        summary: catalogItem.summary,
        participatingOracleIds: catalogItem.participatingOracleIds,
      };
    });

  const ledgerBody = {
    schemaVersion: "FinalLedgerV2@1" as const,
    nodeVersion: A32_LEDGER_V4_VERSION,
    snapshotHash: advanced.snapshotHash,
    catalogHash: review.catalogHash,
    auditHash: review.auditHash,
    entries,
    acceptedItemIds,
    rejectedItemIds,
    unresolvedItemIds,
    finalPlan,
    comboStatuses,
    consistencyFindings,
  };

  return finalLedgerV2Schema.parse({
    ...ledgerBody,
    ledgerHash: hash(ledgerBody),
  });
}
