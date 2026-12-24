import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type { NodeManifest } from "@/lib/workflow/contracts";
import type { RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../01-basic-analysis/basic-v2";
import {
  isAlwaysTappedLandCard,
  isUtilityAlwaysTappedLandCard,
} from "../01-basic-analysis/mana-v2";
import type { AdvancedAnalysisHandoffAny } from "../02-advanced-analysis/workflow-v2";
import type { ReviewEvaluationHandoff } from "../03-review-and-evaluation/contracts";
import { isFreeAlternativeCostCard } from "../03-review-and-evaluation/evaluation/feature-aggregate-v2";
import { assertPlayerSafeProjection } from "../03-review-and-evaluation/handoff";
import {
  assistantAnalysisPackSchema,
  assistantExcludedDiagnosticSchema,
  assistantGoalTargetSchema,
  assistantRosterCardSchema,
  type AssistantAnalysisPack,
  type AssistantExcludedDiagnostic,
  type AssistantGoalTarget,
  type AssistantRosterCard,
  type ReportPolicyV2,
} from "./contracts";
import {
  buildAntiSynergyHighlights,
  buildCardRefResolver,
  buildEnrichedGamePlanPaths,
  buildFunctionalRoles,
  buildManaBaseDeepDive,
  computeBracketAdjustmentLevers,
  enrichDiagnostics,
} from "./report-compose-v2";
import { buildArchetypeProfile, buildVulnerabilityProfile } from "./report-enrichers-v2";

export const P52_ASSISTANT_PACK_V1_VERSION = "1.3.0";

export const P52_ASSISTANT_PACK_V1_MANIFEST: NodeManifest = {
  nodeId: "P-52",
  version: P52_ASSISTANT_PACK_V1_VERSION,
  kind: "deterministic",
  responsibility:
    "Assemble machine-consumable, player-safe AssistantAnalysisPack@1 retaining Option A archetype, 8x56 fine roles, bidirectional synergy anchors, combo prerequisite buckets & bottlenecks, M1 mana-screw profile, excluded diagnostic provenance, goal-conditioned leverage catalogs, and exact snapshot unlock guard.",
  inputSchema:
    "Module4AlignedInput@1 + BasicAnalysisHandoff@7|8 + AdvancedAnalysisHandoff@4|5 + ReviewEvaluationHandoff@1 + ReportPolicyV2@1",
  outputSchema: "AssistantAnalysisPack@1",
  dependencies: ["M4-INPUT"],
  cachePolicy: "snapshot-hash + review-handoff-hash + report-policy-version + node-version",
  timeoutMs: 10_000,
  failurePolicy: "abort-workflow",
  owner: "report",
};

const COLOR_ORDER = ["W", "U", "B", "R", "G"] as const;

export function buildAssistantAnalysisPackV2(params: {
  supportConsumer?:
    | boolean
    | "tutor"
    | "single-search"
    | "permanent-tutor"
    | "source-frame"
    | "physical-recovery"
    | "physical-response"
    | "components"
    | "stack-interactions"
    | "lifecycle-roles"
    | "conditional-roles"
    | "readiness-values"
    | "bracket-evidence"
    | "draw-scaling"
    | "draw-triggers"
    | "tutor-facts"
    | "bounded-tutors"
    | "dynamic-tutors"
    | "deferred-policy"
    | "sampled-chance"
    | "additional-tutors"
    | "draw-payments"
    | "selection-access"
    | "draw-opportunities"
    | "modal-selection"
    | "draw-choices"
    | "scheduled-draw"
    | "attachment-draw"
    | "benefit-ownership"
    | "equipment-protection"
    | "numeric-roles"
    | "numeric-roles-basic7"
    | "discovered-engines";
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffAny;
  reviewHandoff: ReviewEvaluationHandoff;
  policy: ReportPolicyV2;
}): AssistantAnalysisPack {
  const { basic, advanced, reviewHandoff, policy } = params;
  const { resolve, resolveMany } = buildCardRefResolver(basic);
  const pub = reviewHandoff.publicSummary;
  const internal = reviewHandoff.internal;
  if (params.supportConsumer === "discovered-engines") {
    if (!["45.0.0", "46.0.0"].includes(pub.versions.workflowVersion)) {
      throw new Error(
        "Assistant discovered-engines consumer requires Review workflow 45.0.0 or 46.0.0.",
      );
    }
  } else if (
    Boolean(params.supportConsumer) !==
      [
        "12.0.0",
        "13.0.0",
        "14.0.0",
        "15.0.0",
        "16.0.0",
        "17.0.0",
        "18.0.0",
        "19.0.0",
        "20.0.0",
        "21.0.0",
        "22.0.0",
        "23.0.0",
        "24.0.0",
        "25.0.0",
        "26.0.0",
        "27.0.0",
        "28.0.0",
        "29.0.0",
        "30.0.0",
        "31.0.0",
        "32.0.0",
        "33.0.0",
        "34.0.0",
        "35.0.0",
        "36.0.0",
        "37.0.0",
        "38.0.0",
        "39.0.0",
        "40.0.0",
        "41.0.0",
        "43.0.0",
        "44.0.0",
      ].includes(pub.versions.workflowVersion) ||
    Boolean(params.supportConsumer === "tutor") !== (pub.versions.workflowVersion === "13.0.0") ||
    Boolean(params.supportConsumer === "single-search") !==
      (pub.versions.workflowVersion === "14.0.0") ||
    Boolean(params.supportConsumer === "permanent-tutor") !==
      (pub.versions.workflowVersion === "15.0.0") ||
    Boolean(params.supportConsumer === "source-frame") !==
      (pub.versions.workflowVersion === "16.0.0") ||
    Boolean(params.supportConsumer === "physical-recovery") !==
      (pub.versions.workflowVersion === "17.0.0") ||
    Boolean(params.supportConsumer === "physical-response") !==
      (pub.versions.workflowVersion === "18.0.0") ||
    Boolean(params.supportConsumer === "components") !==
      (pub.versions.workflowVersion === "19.0.0") ||
    Boolean(params.supportConsumer === "stack-interactions") !==
      (pub.versions.workflowVersion === "20.0.0") ||
    Boolean(params.supportConsumer === "lifecycle-roles") !==
      (pub.versions.workflowVersion === "21.0.0") ||
    Boolean(params.supportConsumer === "conditional-roles") !==
      (pub.versions.workflowVersion === "22.0.0") ||
    Boolean(params.supportConsumer === "numeric-roles") !==
      (pub.versions.workflowVersion === "43.0.0") ||
    Boolean(params.supportConsumer === "numeric-roles-basic7") !==
      (pub.versions.workflowVersion === "44.0.0") ||
    Boolean(params.supportConsumer === "equipment-protection") !==
      (pub.versions.workflowVersion === "41.0.0") ||
    Boolean(
      ["benefit-ownership", "equipment-protection"].includes(String(params.supportConsumer)),
    ) !== ["40.0.0", "41.0.0"].includes(pub.versions.workflowVersion) ||
    Boolean(params.supportConsumer === "attachment-draw") !==
      (pub.versions.workflowVersion === "39.0.0") ||
    Boolean(params.supportConsumer === "scheduled-draw") !==
      (pub.versions.workflowVersion === "38.0.0") ||
    Boolean(params.supportConsumer === "draw-choices") !==
      (pub.versions.workflowVersion === "37.0.0") ||
    Boolean(params.supportConsumer === "modal-selection") !==
      (pub.versions.workflowVersion === "36.0.0") ||
    Boolean(params.supportConsumer === "draw-opportunities") !==
      (pub.versions.workflowVersion === "35.0.0") ||
    Boolean(params.supportConsumer === "selection-access") !==
      (pub.versions.workflowVersion === "34.0.0") ||
    Boolean(params.supportConsumer === "draw-payments") !==
      (pub.versions.workflowVersion === "33.0.0") ||
    Boolean(params.supportConsumer === "additional-tutors") !==
      (pub.versions.workflowVersion === "32.0.0") ||
    Boolean(params.supportConsumer === "sampled-chance") !==
      (pub.versions.workflowVersion === "31.0.0") ||
    Boolean(params.supportConsumer === "deferred-policy") !==
      (pub.versions.workflowVersion === "30.0.0") ||
    Boolean(params.supportConsumer === "dynamic-tutors") !==
      (pub.versions.workflowVersion === "29.0.0") ||
    Boolean(params.supportConsumer === "bounded-tutors") !==
      (pub.versions.workflowVersion === "28.0.0") ||
    Boolean(params.supportConsumer === "tutor-facts") !==
      (pub.versions.workflowVersion === "27.0.0") ||
    Boolean(params.supportConsumer === "draw-triggers") !==
      (pub.versions.workflowVersion === "26.0.0") ||
    Boolean(params.supportConsumer === "draw-scaling") !==
      (pub.versions.workflowVersion === "25.0.0") ||
    Boolean(params.supportConsumer === "bracket-evidence") !==
      (pub.versions.workflowVersion === "24.0.0") ||
    Boolean(params.supportConsumer === "readiness-values") !==
      (pub.versions.workflowVersion === "23.0.0")
  )
    throw new Error("Assistant support output requires its explicit consumer workflow");
  if (
    params.supportConsumer &&
    params.supportConsumer !== "discovered-engines" &&
    !pub.evidenceConfidence.playerSummary
  )
    throw new Error("Assistant support output lacks the current player-safe confidence summary");

  const commanders = pub.commanders.map((c) => resolve(c.oracleId, "assistantPack.commanders"));
  const colorSet = new Set<string>();
  for (const cmd of basic.snapshot.commanders) {
    for (const c of cmd.colorIdentity) colorSet.add(c);
  }
  const colorIdentity = COLOR_ORDER.filter((c) => colorSet.has(c));
  const totalCards =
    basic.snapshot.commanders.reduce((sum, c) => sum + c.quantity, 0) +
    basic.snapshot.mainboard.reduce((sum, c) => sum + c.quantity, 0);

  // Index roles, bracket flags, plan paths, combo routes, synergy hubs, and anti-synergy exposure by oracleId.
  const rolesByOracle = new Map<string, Set<AssistantRosterCard["roles"][number]>>();
  const fineRolesByOracle = new Map<string, Set<string>>();
  const subRolesByOracle = new Map<
    string,
    Set<AssistantRosterCard["interactionSubRoles"][number]>
  >();
  const INTERACTION_SUBROLES = new Set<string>([
    "single-removal",
    "board-wipe",
    "counterspell",
    "graveyard-hate",
    "stax-lock",
    "protection",
    "theft-control",
  ]);
  for (const r of basic.capabilityFeatures.roles) {
    const rSet = rolesByOracle.get(r.oracleId) ?? new Set();
    rSet.add(r.role);
    rolesByOracle.set(r.oracleId, rSet);
    if (r.role === "interaction" && r.subRole && INTERACTION_SUBROLES.has(r.subRole)) {
      const sSet = subRolesByOracle.get(r.oracleId) ?? new Set();
      sSet.add(r.subRole as AssistantRosterCard["interactionSubRoles"][number]);
      subRolesByOracle.set(r.oracleId, sSet);
    }
  }
  for (const fr of basic.capabilityFeatures.fineRoles ?? []) {
    const fSet = fineRolesByOracle.get(fr.oracleId) ?? new Set<string>();
    fSet.add(fr.fineRole);
    fineRolesByOracle.set(fr.oracleId, fSet);
  }

  const bracketFlagsByOracle = new Map<string, Set<AssistantRosterCard["bracketFlags"][number]>>();
  const addBracketFlag = (oracleId: string, flag: AssistantRosterCard["bracketFlags"][number]) => {
    const set = bracketFlagsByOracle.get(oracleId) ?? new Set();
    set.add(flag);
    bracketFlagsByOracle.set(oracleId, set);
  };
  for (const hit of pub.bracketAssessment.hits) {
    if (
      hit.rule === "game-changers-1-to-3" ||
      hit.rule === "game-changers-4-plus" ||
      hit.rule === "game-changers-4-to-6" ||
      hit.rule === "game-changers-7-plus" ||
      hit.rule === "permanent-fast-mana-1-to-3" ||
      hit.rule === "permanent-fast-mana-4-plus"
    ) {
      for (const oid of hit.oracleIds) addBracketFlag(oid, "game-changer");
    } else if (hit.rule === "extra-turn" || hit.rule === "extra-turn-chaining") {
      for (const oid of hit.oracleIds) addBracketFlag(oid, "extra-turn");
    } else if (hit.rule === "mass-land-denial") {
      for (const oid of hit.oracleIds) addBracketFlag(oid, "mass-land-denial");
    } else if (
      hit.rule === "two-card-combo" ||
      hit.rule === "two-card-combo-early" ||
      hit.rule === "two-card-combo-late" ||
      hit.rule === "two-card-combo-window-unquantified" ||
      hit.rule === "two-card-combo-setup-early"
    ) {
      for (const oid of hit.oracleIds) addBracketFlag(oid, "active-two-card-combo");
    }
  }

  const paths = buildEnrichedGamePlanPaths(reviewHandoff, resolveMany);
  const planPathsByOracle = new Map<string, Set<string>>();
  for (const path of paths) {
    for (const ref of [...path.keySlots, ...path.evidenceCards]) {
      const set = planPathsByOracle.get(ref.oracleId) ?? new Set<string>();
      set.add(path.claimId);
      planPathsByOracle.set(ref.oracleId, set);
    }
  }

  const conditionalSetup = Boolean(internal.featureVector.readinessConsumption);
  const comboFeasById = new Map(
    internal.jointFeasibility.comboFeasibilities.map((c) => [c.targetId, c]),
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

  const confirmedComboRoutesByOracle = new Map<string, Set<string>>();
  const confirmedCombos: AssistantAnalysisPack["retainedMechanisms"]["confirmedCombos"] = [];
  const excludedOrUnverifiedDiagnostics: AssistantExcludedDiagnostic[] = [];
  const statusByRouteId = new Map(
    internal.finalLedger.comboStatuses.filter((s) => s.routeId).map((s) => [s.routeId!, s]),
  );

  for (const route of advanced.knownCombos.routeGroups.routes) {
    const feas = comboFeasById.get(route.routeId);
    const status = statusByRouteId.get(route.routeId);
    const components = resolveMany(route.components, `assistant-combo:${route.routeId}`);

    if (
      status?.finalVerdict !== "rejected" &&
      feas &&
      (conditionalSetup || feas.comboDisposition !== "unresolved-condition") &&
      feas.comboDisposition !== "rules-rejected" &&
      (conditionalSetup
        ? status?.finalVerdict === "accepted"
        : feas.status === "feasible" || feas.status === "conditional-feasible")
    ) {
      for (const oid of route.components) {
        const set = confirmedComboRoutesByOracle.get(oid) ?? new Set<string>();
        set.add(route.routeId);
        confirmedComboRoutesByOracle.set(oid, set);
      }
      const sharedIds = [...(overlapByRouteId.get(route.routeId) ?? [])];
      confirmedCombos.push({
        routeId: route.routeId,
        components,
        feasibilityStatus:
          feas.status === "feasible" && !conditionalSetup ? "feasible" : "conditional-feasible",
        ...(feas.prerequisiteBucket ? { prerequisiteBucket: feas.prerequisiteBucket } : {}),
        earliestViableTurn: conditionalSetup ? null : feas.earliestViableTurn,
        typicalViableTurn: conditionalSetup ? null : feas.typicalViableTurn,
        turn7JointProbability: conditionalSetup ? null : feas.turn7JointProbability,
        sharedBottleneckCards: resolveMany(
          sharedIds,
          `assistant-combo-bottlenecks:${route.routeId}`,
        ),
      });
    } else {
      const kind: AssistantExcludedDiagnostic["kind"] =
        status?.finalVerdict === "rejected" || feas?.comboDisposition === "rules-rejected"
          ? "rejected-combo"
          : "infeasible-combo";
      const reason = conditionalSetup
        ? "The route is not accepted as a positive mechanism; no route execution odds are assigned."
        : kind === "rejected-combo"
          ? "Rejected during rules and consistency review."
          : feas?.comboDisposition === "unresolved-condition"
            ? (feas.resolutionNote ??
              "Depends on an unresolved external prerequisite that cannot be proven from the decklist alone.")
            : `Rules-verified route with low isolated single-route probability in window (T7 ${((feas?.turn7JointProbability ?? 0) * 100).toFixed(1)}%, T10 ${((feas?.turn10JointProbability ?? 0) * 100).toFixed(1)}%).`;
      excludedOrUnverifiedDiagnostics.push(
        assistantExcludedDiagnosticSchema.parse({
          kind,
          sourceId: route.routeId,
          usableAsActiveFact: false,
          cards: components,
          reason,
        }),
      );
    }
  }

  // Record unverified candidate loops and rejected anti-synergies as explicit non-usable diagnostics.
  for (const loop of advanced.mechanisms.candidateLoops) {
    excludedOrUnverifiedDiagnostics.push(
      assistantExcludedDiagnosticSchema.parse({
        kind: "unverified-candidate-loop",
        sourceId: loop.loopId,
        usableAsActiveFact: false,
        cards: resolveMany(loop.oracleIds, `candidate-loop:${loop.loopId}`),
        reason: `Unverified candidate loop [${loop.families.join(" -> ")}]: ${loop.reason}`,
      }),
    );
  }
  const rejectedAntiClusterIds = new Set<string>();
  for (const entry of internal.finalLedger.entries) {
    if (entry.kind === "anti-synergy-cluster" && entry.finalVerdict === "rejected") {
      rejectedAntiClusterIds.add(entry.sourceId);
      excludedOrUnverifiedDiagnostics.push(
        assistantExcludedDiagnosticSchema.parse({
          kind: "rejected-anti-synergy",
          sourceId: entry.sourceId,
          usableAsActiveFact: false,
          cards: resolveMany(entry.evidenceOracleIds, `rejected-anti-synergy:${entry.sourceId}`),
          reason: `Anti-synergy cluster dismissed during A-31/A-32 review (${entry.rationale}).`,
        }),
      );
    }
  }

  // Record rejected/unresolved discovered engines as non-usable diagnostics (never promoted to active facts)
  const discoveredPkgById = new Map(
    advanced.schemaVersion === "AdvancedAnalysisHandoff@6"
      ? advanced.discoveredEngines.packages.map((p) => [p.engineId, p])
      : [],
  );
  for (const trail of internal.finalLedger.discoveredEngineAuditTrail ?? []) {
    if (trail.finalVerdict === "accepted") continue;
    const pkg = discoveredPkgById.get(trail.engineId);
    excludedOrUnverifiedDiagnostics.push(
      assistantExcludedDiagnosticSchema.parse({
        kind:
          trail.finalVerdict === "rejected"
            ? "rejected-discovered-engine"
            : "unresolved-discovered-engine",
        sourceId: trail.engineId,
        usableAsActiveFact: false,
        cards: pkg
          ? resolveMany(pkg.memberOracleIds, `excluded-discovered-engine:${trail.engineId}`)
          : [],
        reason: `Candidate engine "${trail.title}" was ${trail.finalVerdict} during rules audit and excluded from positive mechanisms.`,
      }),
    );
  }

  const retainedDiscoveredEngines =
    pub.acceptedDiscoveredEngines !== undefined
      ? pub.acceptedDiscoveredEngines.map((eng) => ({
          engineId: eng.engineId,
          title: eng.title,
          engineKind: eng.engineKind,
          members: resolveMany(eng.memberOracleIds, `assistant-discovered-engine:${eng.engineId}`),
          enablingConditions: [...eng.enablingConditions],
          payoffSummary: eng.payoffSummary,
          outletKind: eng.outletKind,
          requiresSeparateWinOutlet: eng.requiresSeparateWinOutlet,
          interruptionPoints: [...eng.interruptionPoints],
          reachabilitySummary: eng.reachabilitySummary,
          conditionalCaveat: eng.conditionalCaveat,
        }))
      : undefined;

  // Full deduplicated synergy groups (all active non-combo-absorbed groups, machine-readable).
  const eqGroupByKey = new Map(
    advanced.mechanisms.equivalenceGroups.map((g) => [g.equivalenceKey, g]),
  );
  const synergyHubCountByOracle = new Map<string, number>();
  const synergyGroups = internal.featureVector.attribution.synergyGroupCredits
    .filter((credit) => credit.activeRelations > 0)
    .map((credit) => {
      const rawGroup = eqGroupByKey.get(credit.equivalenceKey);
      synergyHubCountByOracle.set(
        credit.targetOracleId,
        (synergyHubCountByOracle.get(credit.targetOracleId) ?? 0) + credit.activeRelations,
      );
      const memberCards = rawGroup
        ? resolveMany(
            rawGroup.memberOracleIds,
            `assistant-synergy-members:${credit.equivalenceKey}`,
          )
        : [];
      return {
        equivalenceKey: credit.equivalenceKey,
        family: credit.family,
        target: resolve(credit.targetOracleId, `assistant-synergy-target:${credit.equivalenceKey}`),
        event: rawGroup?.event ?? "mechanism-support",
        activeSupportCount: credit.activeRelations,
        absorbedIntoComboCount: credit.absorbedRelations,
        specificity: (memberCards.length <= 16 ? "focused" : "deck-wide") as
          | "focused"
          | "deck-wide",
        memberCards,
      };
    });

  const antiSynergyClusters = buildAntiSynergyHighlights(
    advanced,
    reviewHandoff,
    resolve,
    resolveMany,
    policy.maxSampleMembersPerTheme,
  );
  // Count only non-rejected anti-synergy clusters so roster exposure matches A-32 final ledger.
  const antiExposureByOracle = new Map<string, number>();
  for (const rel of advanced.mechanisms.relations) {
    if (rel.polarity !== "anti-synergy") continue;
    const isClique = rel.family === "shared-graveyard-card";
    const clusterKey = isClique ? `${rel.family}::clique` : `${rel.family}::${rel.from.oracleId}`;
    const clusterHash = hash({
      clusterKey,
      family: rel.family,
      sourceOracleId: isClique ? null : rel.from.oracleId,
    });
    if (rejectedAntiClusterIds.has(clusterHash)) continue;
    antiExposureByOracle.set(
      rel.from.oracleId,
      (antiExposureByOracle.get(rel.from.oracleId) ?? 0) + 1,
    );
    antiExposureByOracle.set(rel.to.oracleId, (antiExposureByOracle.get(rel.to.oracleId) ?? 0) + 1);
  }

  // Build full 100-card roster (strictly zero card scores!).
  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const deckRoster: AssistantRosterCard[] = [
    ...basic.snapshot.commanders,
    ...basic.snapshot.mainboard,
  ]
    .map((card) => {
      const fact = factByOracle.get(card.oracleId);
      const frontType = card.faceData[0]?.typeLine ?? card.typeLine;
      const isLand = /\bLand\b/.test(frontType.split("—")[0]);
      const isAlwaysTappedLand = isAlwaysTappedLandCard(card);
      const colors = COLOR_ORDER.filter((c) => card.colorIdentity.includes(c));
      return assistantRosterCardSchema.parse({
        oracleId: card.oracleId,
        name: card.name,
        quantity: card.quantity,
        zone: card.zone,
        manaCost: card.faceData[0]?.manaCost ?? card.manaCost ?? null,
        manaValue: fact?.manaValue ?? card.manaValue,
        typeLine: card.typeLine,
        colorIdentity: colors,
        isLand,
        isAlwaysTappedLand,
        roles: [...(rolesByOracle.get(card.oracleId) ?? [])].sort(),
        ...(fineRolesByOracle.has(card.oracleId)
          ? { fineRoles: [...(fineRolesByOracle.get(card.oracleId) ?? [])].sort() }
          : {}),
        interactionSubRoles: [...(subRolesByOracle.get(card.oracleId) ?? [])].sort(),
        bracketFlags: [...(bracketFlagsByOracle.get(card.oracleId) ?? [])].sort(),
        confirmedComboRouteIds: [...(confirmedComboRoutesByOracle.get(card.oracleId) ?? [])].sort(),
        planPathIds: [...(planPathsByOracle.get(card.oracleId) ?? [])].sort(),
        synergyHubSupportCount: synergyHubCountByOracle.get(card.oracleId) ?? 0,
        antiSynergyExposureCount: antiExposureByOracle.get(card.oracleId) ?? 0,
      });
    })
    .sort(
      (a, b) =>
        a.zone.localeCompare(b.zone) ||
        a.name.localeCompare(b.name) ||
        a.oracleId.localeCompare(b.oracleId),
    );

  const diagnostics = enrichDiagnostics(
    basic.schemaVersion === "BasicAnalysisHandoff@9"
      ? pub.diagnostics
      : internal.jointFeasibility.diagnostics,
    resolveMany,
  );
  const adjustmentLevers = computeBracketAdjustmentLevers(reviewHandoff, resolveMany);

  // Build deterministic goal-conditioned action catalog (strictly from structural evidence — NEVER internal card scores).
  // Filter out empty internal-state placeholders ("Additional role modes require state evaluation" with no affected cards).
  const improveConsistency: AssistantGoalTarget[] = diagnostics
    .filter(
      (d) =>
        (d.goalFocusTags.includes("improve-consistency") ||
          d.goalFocusTags.includes("mana-tempo")) &&
        !(d.affectedCards.length === 0 && /require state evaluation/i.test(d.title)),
    )
    .slice(0, policy.maxGoalTargetsPerCategory)
    .map((d) =>
      assistantGoalTargetSchema.parse({
        targetId: `goal:consistency:${d.diagnosticId}`,
        actionHint: d.title,
        rationale: d.summary,
        cards: d.affectedCards,
        evidencePointers: [d.diagnosticId],
      }),
    );

  const lowerBracketOrPower: AssistantGoalTarget[] = adjustmentLevers
    .slice(0, policy.maxGoalTargetsPerCategory)
    .map((lever) =>
      assistantGoalTargetSchema.parse({
        targetId: `goal:bracket:${lever.leverId}`,
        actionHint: `Review ${lever.category} for Bracket adjustment (${lever.currentFloorBracket} -> ${lever.projectedFloorIfRemoved})`,
        rationale: lever.summary,
        cards: lever.affectedCards,
        evidencePointers: [lever.leverId],
      }),
    );

  const preserveTheme: AssistantGoalTarget[] = synergyGroups
    .slice(0, Math.min(8, policy.maxGoalTargetsPerCategory))
    .map((g) =>
      assistantGoalTargetSchema.parse({
        targetId: `goal:theme:${g.equivalenceKey.slice(0, 12)}`,
        actionHint: `Preserve core ${g.family} hub: ${g.target.name}`,
        rationale: `${g.target.name} anchors ${g.activeSupportCount} active ${g.family} support relation(s).`,
        cards: [g.target, ...g.memberCards.slice(0, 3)],
        evidencePointers: [`synergy:${g.equivalenceKey.slice(0, 12)}`],
      }),
    );

  const increaseResilience: AssistantGoalTarget[] = [
    ...diagnostics
      .filter((d) => d.goalFocusTags.includes("increase-resilience"))
      .map((d) =>
        assistantGoalTargetSchema.parse({
          targetId: `goal:resilience:${d.diagnosticId}`,
          actionHint: d.title,
          rationale: d.summary,
          cards: d.affectedCards,
          evidencePointers: [d.diagnosticId],
        }),
      ),
    ...antiSynergyClusters.slice(0, 4).map((cl) =>
      assistantGoalTargetSchema.parse({
        targetId: `goal:resilience:anti:${hash({ family: cl.family, source: cl.source?.oracleId ?? null }).slice(0, 12)}`,
        actionHint: `Mitigate ${cl.family} exposure${cl.source ? ` from ${cl.source.name}` : ""}`,
        rationale: `Affects ${cl.affectedCardCount} card(s) across ${cl.relationCount} anti-synergy edge(s).`,
        cards: cl.source
          ? [cl.source, ...cl.sampleAffectedCards.slice(0, 3)]
          : cl.sampleAffectedCards.slice(0, 4),
        evidencePointers: [`anti-synergy:${cl.family}`],
      }),
    ),
  ].slice(0, policy.maxGoalTargetsPerCategory);

  // Structural swap candidates: non-utility always-tapped lands (excluding Surveil/utility tapped lands,
  // Gates in dedicated Gate decks, and focused synergy-group fuel lands) and high-MV mainboard nonlands
  // (excluding free alternative-cost / 0-mana cycling cards) with no confirmed combo, plan anchor, synergy hub, or role.
  const structuralSwapCandidates: AssistantGoalTarget[] = [];
  const mainSnapshotByOracle = new Map(basic.snapshot.mainboard.map((c) => [c.oracleId, c]));
  const gateLandCount = basic.cardFacts
    .filter(
      (f) =>
        f.faces[0]?.cardTypes.includes("Land") && (f.faces[0]?.subtypes ?? []).includes("Gate"),
    )
    .reduce((sum, f) => sum + f.quantity, 0);
  const focusedSynergyMemberOracles = new Set<string>();
  for (const grp of synergyGroups) {
    if (grp.specificity === "focused") {
      for (const m of grp.memberCards) focusedSynergyMemberOracles.add(m.oracleId);
    }
  }
  const vanillaAlwaysTappedLands = deckRoster.filter((c) => {
    if (c.zone !== "main" || !c.isAlwaysTappedLand) return false;
    const snapCard = mainSnapshotByOracle.get(c.oracleId);
    if (snapCard && isUtilityAlwaysTappedLandCard(snapCard)) return false;
    if (focusedSynergyMemberOracles.has(c.oracleId)) return false;
    const fact = factByOracle.get(c.oracleId);
    if (gateLandCount >= 6 && (fact?.faces[0]?.subtypes ?? []).includes("Gate")) return false;
    return true;
  });
  if (vanillaAlwaysTappedLands.length > 0) {
    structuralSwapCandidates.push(
      assistantGoalTargetSchema.parse({
        targetId: `goal:swap:always-tapped-lands`,
        actionHint: `Consider upgrading ${vanillaAlwaysTappedLands.length} always-tapped land(s) to improve tempo`,
        rationale: "Vanilla always-tapped lands delay curve execution without adding spell or engine utility.",
        cards: vanillaAlwaysTappedLands
          .slice(0, 8)
          .map(({ oracleId, name }) => ({ oracleId, name })),
        evidencePointers: ["manaAnalysis.quantities.alwaysTappedLands"],
      }),
    );
  }
  const protectedMultiplierOrComboOracles = new Set<string>();
  for (const rel of advanced.mechanisms.relations) {
    if (
      rel.polarity === "synergy" &&
      (rel.family === "multiplier-synergy" || rel.family === "trigger-or-activation-multiplier")
    ) {
      protectedMultiplierOrComboOracles.add(rel.from.oracleId);
    }
  }
  for (const anchor of advanced.mechanisms.anchors ?? []) {
    protectedMultiplierOrComboOracles.add(anchor.oracleId);
  }
  for (const fam of internal.jointFeasibility.deckWinLineReachability?.families ?? []) {
    for (const id of fam.coreOracleIds) protectedMultiplierOrComboOracles.add(id);
    for (const slot of fam.interchangeableSlotGroups) {
      for (const id of slot) protectedMultiplierOrComboOracles.add(id);
    }
  }
  const lowRoleOffPlanCards = deckRoster
    .filter((c) => {
      if (
        c.zone !== "main" ||
        c.isLand ||
        c.quantity >= 4 ||
        c.manaValue < 4 ||
        c.roles.length > 0 ||
        c.confirmedComboRouteIds.length > 0 ||
        c.planPathIds.length > 0 ||
        c.synergyHubSupportCount > 0 ||
        protectedMultiplierOrComboOracles.has(c.oracleId)
      ) {
        return false;
      }
      const fact = factByOracle.get(c.oracleId);
      if (fact && isFreeAlternativeCostCard(fact)) return false;
      return true;
    })
    .sort((a, b) => b.manaValue - a.manaValue || a.name.localeCompare(b.name))
    .slice(0, 8);
  if (lowRoleOffPlanCards.length > 0) {
    structuralSwapCandidates.push(
      assistantGoalTargetSchema.parse({
        targetId: `goal:swap:off-plan-high-mv`,
        actionHint: `Evaluate ${lowRoleOffPlanCards.length} high-MV non-role, off-plan mainboard slot(s) as potential cut candidates`,
        rationale:
          "Identified strictly by high mana value (>=4) with no core role, combo, plan-path, or synergy-hub binding.",
        cards: lowRoleOffPlanCards.map(({ oracleId, name }) => ({ oracleId, name })),
        evidencePointers: ["capabilityFeatures.roles", "finalPlan.paths"],
      }),
    );
  }

  const manaBase = buildManaBaseDeepDive(basic, reviewHandoff, policy, resolve, resolveMany);
  const functionalRoles = buildFunctionalRoles(basic, reviewHandoff, resolve, resolveMany);
  const routeById = new Map(advanced.knownCombos.routeGroups.routes.map((r) => [r.routeId, r]));
  const comboEntriesForProfiles = confirmedCombos.map((c) => {
    const feas = comboFeasById.get(c.routeId);
    const route = routeById.get(c.routeId);
    const isTrueTwoCard = Boolean(
      c.components.length === 2 &&
      (feas ? feas.slotCount === 2 : true) &&
      (route ? route.templateOracleIds.length === 0 : true),
    );
    return {
      ...c,
      isTwoCardCombo: isTrueTwoCard,
      manaThreshold: feas?.manaThreshold ?? 0,
      tutorAssistedSlots: feas?.tutorAssistedSlots ?? 0,
      manaNeededText: null,
      prerequisites: [] as string[],
      steps: [] as string[],
      results: [] as string[],
      turn3JointProbability: 0,
      turn5JointProbability: feas?.turn5JointProbability ?? 0,
      turn10JointProbability: feas?.turn10JointProbability ?? c.turn7JointProbability,
      blockingFactors: feas ? [...feas.blockingFactors] : ([] as string[]),
      timeline: [],
    };
  });
  const archetypeProfile = buildArchetypeProfile({
    basic,
    advanced,
    reviewHandoff,
    manaBase,
    functionalRoles,
    confirmedCombos: comboEntriesForProfiles,
  });
  const vulnerabilityProfile = buildVulnerabilityProfile({
    basic,
    advanced,
    reviewHandoff,
    functionalRoles,
    confirmedCombos: comboEntriesForProfiles,
    resolveMany,
  });

  const synergyAnchors = (advanced.mechanisms.anchors ?? []).slice(0, 10).map((a) => ({
    card: resolve(a.oracleId, `assistant-anchor:${a.oracleId}`),
    anchorRole: a.anchorRole,
    activeEdgeCount: a.activeEdgeCount,
    weightedSupportCopies: a.weightedSupportCopies,
    topFamilies: [...a.topFamilies],
  }));

  const mulliganGuide = pub.finalPlan.mulliganGuide
    ? {
        keepCriteria: [...pub.finalPlan.mulliganGuide.keepCriteria],
        shipCriteria: [...pub.finalPlan.mulliganGuide.shipCriteria],
        evidenceCards: resolveMany(
          pub.finalPlan.mulliganGuide.evidenceOracleIds,
          "assistant-pack:mulliganGuide",
        ),
      }
    : undefined;

  const sequencingTips =
    pub.finalPlan.sequencingTips && pub.finalPlan.sequencingTips.length > 0
      ? pub.finalPlan.sequencingTips.map((t, idx) => ({
          tip: t.tip,
          evidenceCards: resolveMany(t.evidenceOracleIds, `assistant-pack:sequencingTips[${idx}]`),
        }))
      : undefined;

  const semanticWatchouts: AssistantGoalTarget[] = (pub.finalPlan.actionableWatchouts ?? []).map(
    (w, idx) =>
      assistantGoalTargetSchema.parse({
        targetId: `goal:watchout:${w.category}:${idx + 1}`,
        actionHint: `[${w.severity}] ${w.title}`,
        rationale: w.detail,
        cards: resolveMany(w.evidenceOracleIds, `assistant-pack:watchout:${idx}`),
        evidencePointers: [`a31:watchout:${w.category}:${idx + 1}`],
      }),
  );

  const pack = assistantAnalysisPackSchema.parse({
    schemaVersion: "AssistantAnalysisPack@1",
    nodeVersion:
      params.supportConsumer === "discovered-engines"
        ? "1.37.0"
        : params.supportConsumer === "numeric-roles"
          ? "1.35.0"
          : params.supportConsumer === "equipment-protection"
            ? "1.34.0"
            : params.supportConsumer === "benefit-ownership"
              ? "1.33.0"
              : params.supportConsumer === "attachment-draw"
                ? "1.32.0"
                : params.supportConsumer === "scheduled-draw"
                  ? "1.31.0"
                  : params.supportConsumer === "draw-choices"
                    ? "1.30.0"
                    : params.supportConsumer === "modal-selection"
                      ? "1.29.0"
                      : params.supportConsumer === "draw-opportunities"
                        ? "1.28.0"
                        : params.supportConsumer === "selection-access"
                          ? "1.27.0"
                          : params.supportConsumer === "draw-payments"
                            ? "1.26.0"
                            : params.supportConsumer === "additional-tutors"
                              ? "1.25.0"
                              : params.supportConsumer === "sampled-chance"
                                ? "1.24.0"
                                : params.supportConsumer === "deferred-policy"
                                  ? "1.23.0"
                                  : params.supportConsumer === "dynamic-tutors"
                                    ? "1.22.0"
                                    : params.supportConsumer === "bounded-tutors"
                                      ? "1.21.0"
                                      : params.supportConsumer === "tutor-facts"
                                        ? "1.20.0"
                                        : params.supportConsumer === "draw-triggers"
                                          ? "1.19.0"
                                          : params.supportConsumer === "draw-scaling"
                                            ? "1.18.0"
                                            : params.supportConsumer === "bracket-evidence"
                                              ? "1.17.0"
                                              : params.supportConsumer === "readiness-values"
                                                ? "1.16.0"
                                                : params.supportConsumer === "conditional-roles"
                                                  ? "1.15.0"
                                                  : params.supportConsumer === "lifecycle-roles"
                                                    ? "1.14.0"
                                                    : params.supportConsumer ===
                                                        "stack-interactions"
                                                      ? "1.13.0"
                                                      : params.supportConsumer === "components"
                                                        ? "1.12.0"
                                                        : params.supportConsumer ===
                                                            "physical-response"
                                                          ? "1.11.0"
                                                          : params.supportConsumer ===
                                                              "physical-recovery"
                                                            ? "1.10.0"
                                                            : params.supportConsumer ===
                                                                "source-frame"
                                                              ? "1.9.0"
                                                              : params.supportConsumer ===
                                                                  "permanent-tutor"
                                                                ? "1.8.0"
                                                                : params.supportConsumer ===
                                                                    "single-search"
                                                                  ? "1.7.0"
                                                                  : params.supportConsumer ===
                                                                      "tutor"
                                                                    ? "1.6.0"
                                                                    : params.supportConsumer
                                                                      ? "1.5.0"
                                                                      : basic.schemaVersion ===
                                                                          "BasicAnalysisHandoff@9"
                                                                        ? "1.4.0"
                                                                        : P52_ASSISTANT_PACK_V1_VERSION,
    visibility: "player-safe",
    unlockGuard: {
      snapshotId: basic.snapshot.snapshotId,
      snapshotHash: basic.snapshot.contentHash,
      reportStatus: "complete",
      unlocksAssistantForExactSnapshotOnly: true,
    },
    deckIdentity: {
      deckName: pub.deckName,
      commanders,
      colorIdentity,
      totalCards,
      commanderPolicyVersion: basic.snapshot.policyVersion,
      cardDataVersion: basic.snapshot.cardDataVersion,
      archetypeProfile,
      ...(pub.finalPlan.deckPlaystyleSummary
        ? { playstyleSummary: pub.finalPlan.deckPlaystyleSummary }
        : {}),
    },
    deckRoster,
    vulnerabilityProfile,
    assessmentSummary: {
      powerPointEstimate: pub.powerAssessment.pointEstimate,
      powerInterval: { ...pub.powerAssessment.interval },
      ...(pub.powerAssessment.rangeDrivers
        ? {
            powerRangeDrivers: {
              framing: pub.powerAssessment.rangeDrivers.framing,
              upside: pub.powerAssessment.rangeDrivers.upside.map((d) => ({ ...d })),
              downside: pub.powerAssessment.rangeDrivers.downside.map((d) => ({ ...d })),
            },
          }
        : {}),
      dimensions: { ...pub.powerAssessment.dimensions },
      bracketFloor: pub.bracketAssessment.floorBracket,
      bracketRecommended: pub.bracketAssessment.recommendedBracket,
      gameChangerCount: pub.bracketAssessment.gameChangerCount,
      activeTwoCardComboCount: pub.bracketAssessment.activeTwoCardComboCount,
      confidenceLevel: pub.evidenceConfidence.level,
      confidenceScore: pub.evidenceConfidence.score,
      ...(params.supportConsumer && params.supportConsumer !== "discovered-engines"
        ? { confidenceSummary: pub.evidenceConfidence.playerSummary }
        : {}),
    },
    retainedMechanisms: {
      roleTotals: basic.capabilityFeatures.roleTotals.map((r) => ({
        role: r.role,
        entities: r.entities,
        oracles: r.oracles,
        repeatableEntities: r.repeatableEntities,
        oneShotEntities: r.oneShotEntities,
      })),
      ...(functionalRoles.fineRoleSummary && functionalRoles.fineRoleSummary.length > 0
        ? { fineRoleSummary: functionalRoles.fineRoleSummary }
        : {}),
      ...(synergyAnchors.length > 0 ? { synergyAnchors } : {}),
      synergyGroups,
      confirmedCombos,
      antiSynergyClusters,
      ...(retainedDiscoveredEngines !== undefined
        ? { discoveredEngines: retainedDiscoveredEngines }
        : {}),
      excludedOrUnverifiedDiagnostics,
    },
    feasibilityProfile: {
      planSpeedTier: internal.jointFeasibility.planSpeedTier,
      commanderFragilityOverall: internal.jointFeasibility.commanderFragilityOverall,
      ...(internal.jointFeasibility.manaScrewProfile
        ? { manaScrewProfile: internal.jointFeasibility.manaScrewProfile }
        : {}),
      paths,
      diagnostics,
      ...(mulliganGuide ? { mulliganGuide } : {}),
      ...(sequencingTips ? { sequencingTips } : {}),
    },
    goalActionCatalog: {
      improveConsistency,
      lowerBracketOrPower,
      preserveTheme,
      increaseResilience,
      structuralSwapCandidates,
      ...(semanticWatchouts.length > 0 ? { semanticWatchouts } : {}),
    },
    assistantConstraints: {
      allowedColorIdentity: colorIdentity,
      singletonEnforced: true,
      noPrePromisedScoreOrBracket: true,
      modificationsRequireReanalysis: true,
      forbidInternalScoreReferences: true,
    },
    versions: pub.versions,
  });

  assertPlayerSafeProjection(JSON.parse(JSON.stringify(pack)));
  return pack;
}

export function verifyAssistantPackUnlock(
  pack: AssistantAnalysisPack,
  currentDeckSnapshotHash: string,
): { unlocked: true } | { unlocked: false; reason: "snapshot-mismatch" | "incomplete-report" } {
  if (pack.unlockGuard.reportStatus !== "complete") {
    return { unlocked: false, reason: "incomplete-report" };
  }
  if (pack.unlockGuard.snapshotHash !== currentDeckSnapshotHash) {
    return { unlocked: false, reason: "snapshot-mismatch" };
  }
  return { unlocked: true };
}
