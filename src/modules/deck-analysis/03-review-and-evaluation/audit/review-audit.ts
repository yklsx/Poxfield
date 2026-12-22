import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type { NodeManifest } from "@/lib/workflow/contracts";
import type { ModelGenerateResponse, ModelProvider } from "@/lib/workflow/model-provider-contracts";
import type { RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../01-basic-analysis/basic-v2";
import type { AdvancedAnalysisHandoffV4 } from "../../02-advanced-analysis/workflow-v2";
import {
  a31ModelDraftV2Schema,
  a31RefMapSchema,
  a31ReviewDraftPackageV1Schema,
  a31ReviewProvenanceSchema,
  a31ReviewRequestPacketSchema,
  onlineReviewCatalogV2Schema,
  onlineReviewPackageV2Schema,
  onlineReviewResultV2Schema,
  type A31ModelDraftV2,
  type A31RefMap,
  type A31ReviewDraftPackageV1,
  type A31ReviewProvenance,
  type A31ReviewRequestPacket,
  type OnlineReviewCatalogItemV2,
  type OnlineReviewCatalogV2,
  type OnlineReviewPackageV2,
  type OnlineReviewResultV2,
  type ReviewObligation,
} from "../contracts";

export const A31_REVIEW_V3_VERSION = "3.5.0";
export const A31_PROMPT_VERSION = "a31-bounded-review-v2@3.5.0" as const;

export const A31_RULES_AUDIT_CHECKLIST: readonly string[] = [
  "CR 707.12: Distinguish copying a card/permanent vs copying a spell on the stack; spell copies are not cast unless the effect explicitly says 'cast the copy'.",
  "Per-turn trigger caps: Verify 'first/second/third time each turn' and 'triggers only once each turn' caps before accepting repeatable value or loop claims.",
  "Symmetric wipes & commander self-conflict: Check whether symmetric board wipes, stax locks, or graveyard exilers disable your own commander or primary win line.",
  "Surgical revisions over wholesale rejection: When a plan phase or path describes a genuine core line but overstates a secondary synergy or rules interaction (e.g., CR 603.6a/b ETB power check on 0/0 tokens with counters), record the exact correction in phaseRevisions/planRevisions and crossBranchNotes while keeping the valid core phase/path accepted rather than rejecting the entire phase and cascading all valid paths to unresolved. Reserve rejected/unresolved for items whose core premise or loop genuinely fails.",
];

export const A31_MODEL_DRAFT_V2_SYSTEM_PROMPT = [
  "You are the independent rules auditor and cross-branch strategy synthesizer (A-31) for a Commander deck analysis pipeline.",
  "Verify every item in catalog.items 1-to-1 against the supplied referencedCards Oracle texts, rulesAuditChecklist, readOnlyComboSummary, and readOnlySynergySummary. NEVER omit, merge, or mutate any catalog itemId.",
  "STRICT BOUNDARIES:",
  "- NEVER output power scores, point estimates, numeric ratings, or Commander Bracket numbers (e.g. do NOT write 'Bracket 3' or 'Power 7.5' anywhere, including deckPlaystyleSummary or actionableWatchouts). Scoring and Bracket calculation are strictly downstream deterministic steps.",
  "- NEVER promote an unverified candidate-loop to accepted (candidate-loop items MUST be unresolved or rejected).",
  "- NEVER audit individual synergy edges outside the catalog.",
  "- dependencyBlockers MUST contain ONLY exact catalog.items[].itemId values that block this item — NEVER free-text explanations (put missing pieces or explanations in rationale, and pass [] when no other catalog item blocks it).",
  "- Check each item's requiredObligations and answer any reviewQuestions listed on plan-path items inside your decision rationale or crossBranchNotes.",
  "HIGH-SIGNAL SYNTHESIS:",
  "- Use planRevisions / phaseRevisions for surgical fixes to S-24 lines (and attach linkedComboRouteIds when a plan path corresponds to an active route in readOnlyComboSummary). Emit AT MOST ONE planRevision per unique plan-path claimId and AT MOST ONE phaseRevision per unique phase claimId (merge multiple corrections for the same path into a single entry).",
  "- Use supplementalPaths (0-2 entries) ONLY when S-24 missed a major active combo route from readOnlyComboSummary or a major primary engine from readOnlySynergySummary due to parallel isolation; keep keySlotCardRefs tight (1-3 truly required pieces).",
  "- LIBRARY-ZONE COMBOS & LOW-CREATURE PILES: Inspect deckTypeCounts (especially mainboardCreatures) and readOnlyComboSummary.routes[].componentZones. When a commander or spell reveals/cheats creatures from library ([L]) into play in a constrained low-creature deck, ensure planRevisions/phaseRevisions/supplementalPaths and deckPlaystyleSummary accurately explain that library-reveal combo engine (and revise any S-24 claims that misread it as generic combat, theft, or value).",
  "- Write a crisp 3-4 sentence deckPlaystyleSummary capturing the deck's real strategic identity, core engine/win tension, and game pace across all three branches (zero scores/Brackets).",
  "- Provide 2-4 concrete, card-grounded actionableWatchouts (real deckbuilding traps, structural bottlenecks, commander tax cliffs, or anti-synergy risks useful to both the player report and deck-tuning assistant).",
  'Cite cards strictly by short cardRef (e.g. "C1", "C14") ONLY inside evidenceCardRefs / keySlotCardRefs arrays. In ALL human-readable prose fields (deckPlaystyleSummary, actionableWatchouts, planRevisions, phaseRevisions, supplementalPaths, rationale, crossBranchNotes), ALWAYS write exact English card names and NEVER write raw short refs like "C14" or "(C14)". Return valid JSON conforming strictly to A31ModelDraftV2 (no extra keys, no markdown fences, no provenance/hashes).',
].join("\n");

export const A31_MODEL_DRAFT_V2_SCHEMA_HINT = {
  decisions: [
    {
      itemId: "exact catalog.items[].itemId (1:1 coverage)",
      verdict: "accepted | rejected | unresolved",
      rationale:
        "concise rules-grounded explanation addressing requiredObligations and any reviewQuestions (use exact English card names, NEVER Cxx codes)",
      dependencyBlockers: [
        "ONLY exact catalog.items[].itemId strings (NEVER prose); use [] if no other catalog item blocks this",
      ],
      evidenceCardRefs: ["C1", "C14"],
    },
  ],
  planRevisions: [
    {
      claimId: "plan-path itemId (e.g. review:plan-path:1:...)",
      adjustedDescription: "optional surgical correction",
      linkedComboRouteIds: ["optional active routeId from readOnlyComboSummary"],
      rationale: "why revised",
      evidenceCardRefs: ["C1"],
    },
  ],
  phaseRevisions: [
    {
      claimId:
        "plan-phase itemId (e.g. review:plan-phase:conversion) — NO linkedComboRouteIds key here",
      adjustedDescription: "corrected phase summary",
      rationale: "why revised",
      evidenceCardRefs: ["C1"],
    },
  ],
  supplementalPaths: [
    {
      description:
        "ONLY if S-24 missed a genuine major combo/engine win line (0-2 entries; usually [])",
      commanderDependence: "required | helps | independent",
      requiredZones: ["battlefield", "graveyard"],
      actions: ["2-4 concise concrete steps"],
      interruptions: ["1-3 key disruption points"],
      recovery: "1 sentence rebuild/backup",
      keySlotCardRefs: ["C1", "C25"],
      linkedComboRouteIds: ["optional routeId"],
      rationale: "why S-24 missed this and what branch evidenced it",
      evidenceCardRefs: ["C1", "C25"],
    },
  ],
  deckPlaystyleSummary:
    "3-4 crisp English sentences describing true strategy, tension, and win pace (ZERO power scores or Bracket numbers).",
  actionableWatchouts: [
    {
      title: "short watchout headline",
      detail:
        "1-2 concise sentences grounded in exact deck cards (use card names, NEVER Cxx codes)",
      category:
        "consistency | resilience | mana-tempo | synergy-trap | combo-risk | commander-reliance",
      severity: "info | warning | critical",
      evidenceCardRefs: ["C1", "C14"],
    },
  ],
  crossBranchNotes: [
    {
      topic: "short topic",
      finding: "cross-branch rules/consistency note",
      affectedItemIds: ["valid catalog itemIds"],
      severity: "info | warning | critical",
    },
  ],
} as const;

export const A31_DRAFT_FORMAT_NOTE =
  "Return valid 2-space indented JSON (no extra keys, no markdown fences) matching draftOutputSchemaHint exactly. planRevisions[].claimId and phaseRevisions[].claimId accept hash-free catalog itemIds (e.g. review:plan-path:1:... or review:plan-phase:conversion).";

export const A31_DRAFT_OUTPUT_SCHEMA_HINT = {
  schemaVersion: "A31ReviewDraftPackageV1@1",
  provenance: {
    executionKind: "agent-simulated-review",
    reviewerId: "subagent-flash-a31-<sampleId>",
    modelLabel: "subagent-flash",
    executionProof: false,
    productionPublished: false,
    reviewedAt: "<ISO-8601 with offset>",
  },
  draft: {
    schemaVersion: "A31ReviewDraftV1@1",
    decisions: [
      {
        itemId: "exact catalog.items[].itemId (1:1 coverage, no statementHash needed)",
        verdict: "accepted | rejected | unresolved",
        fulfilledObligations: ["all requiredObligations for this item"],
        rationale: "concise rules-grounded explanation",
        evidenceOracleIds: ["1..32 valid deck oracleIds"],
        dependencyBlockers: [],
      },
    ],
    planRevisions: [
      {
        claimId:
          "plan-path itemId (e.g. review:plan-path:1:...) or exact sourceId (no 64-hex copying required)",
        adjustedDescription: "optional corrected path summary",
        rationale: "why revised",
        evidenceOracleIds: ["valid deck oracleIds"],
      },
    ],
    phaseRevisions: [
      {
        claimId: "plan-phase itemId (e.g. review:plan-phase:conversion) or exact sourceId",
        adjustedDescription: "corrected phase summary",
        rationale: "why revised",
        evidenceOracleIds: ["valid deck oracleIds"],
      },
    ],
    crossBranchNotes: [
      {
        topic: "short topic",
        finding: "cross-branch rules/consistency note",
        affectedItemIds: ["valid catalog itemIds"],
        severity: "info | warning | critical",
      },
    ],
  },
} as const;

export const A31_REVIEW_V3_MANIFEST: NodeManifest = {
  nodeId: "A-31",
  version: A31_REVIEW_V3_VERSION,
  kind: "semantic",
  responsibility:
    "Execute bounded cross-branch semantic review over initial plans, combo candidates, and high-level conflicts without auditing individual deterministic synergy edges.",
  inputSchema: "Module3AlignedInput@1",
  outputSchema: "OnlineReviewResultV2@1",
  dependencies: ["M3-INPUT"],
  cachePolicy: "request-packet-hash + review-package-hash + node-version",
  timeoutMs: 60_000,
  failurePolicy: "abort-workflow",
  owner: "review-and-evaluation",
};

export const A31_REVIEW_V3_IMPORT_MANIFEST: NodeManifest = {
  ...A31_REVIEW_V3_MANIFEST,
  kind: "deterministic",
  responsibility:
    "Deterministically validate and bind an explicitly supplied OnlineReviewPackageV2@1 (subagent-simulated review or offline fixture) against A31ReviewRequestPacket@1.",
};

const FORBIDDEN_SCORING_KEYS = new Set([
  "powerScore",
  "powerEstimate",
  "pointEstimate",
  "bracket",
  "recommendedBracket",
  "floorBracket",
  "cardScores",
  "weightedTotal",
  "subtotals",
  "weights",
  "candidateScore",
  "candidatePenalty",
  "scoreBreakdown",
  "featureScore",
  "featureScoreBreakdown",
  "baseScore",
  "helperPayoffScore",
  "escortMultiplier",
]);

function uniqueSorted(values: Iterable<string>): string[] {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}

function truncateSummary(text: string, maxLen = 1480): string {
  return text.length <= maxLen ? text : `${text.slice(0, maxLen - 3)}...`;
}

function assertUniqueStrings(values: readonly string[], label: string): void {
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) {
      throw new Error(`A-31@${A31_REVIEW_V3_VERSION} duplicate entry "${value}" in ${label}.`);
    }
    seen.add(value);
  }
}

const FORBIDDEN_PROSE_SCORING_PATTERNS: ReadonlyArray<{ label: string; rx: RegExp }> = [
  { label: "Commander Bracket number", rx: /\bBracket\s*[1-5]\b/i },
  {
    label: "numeric power rating",
    rx: /\bpower\s*(?:level|score|rating|estimate)?\s*(?:of\s*)?(?:\d+(?:\.\d+)?\s*\/\s*10|\d+\.\d+)\b/i,
  },
  {
    label: "internal score identifier",
    rx: /\b(?:cardScore|weightedTotal|candidateScore|featureScore|SynergyBaseScorePolicy|ComboFeatureScorePolicy)\b/,
  },
];

function assertNoScoreOrBracketProse(textValue: string, label: string): void {
  for (const { label: patternLabel, rx } of FORBIDDEN_PROSE_SCORING_PATTERNS) {
    if (rx.test(textValue)) {
      throw new Error(
        `A-31@${A31_REVIEW_V3_VERSION} ${label} violates score/bracket decoupling boundary (${patternLabel}).`,
      );
    }
  }
}

function assertNoForbiddenScoringFields(raw: unknown, path = "$"): void {
  if (raw === null || typeof raw !== "object") return;
  if (Array.isArray(raw)) {
    raw.forEach((entry, index) => assertNoForbiddenScoringFields(entry, `${path}[${index}]`));
    return;
  }
  for (const [key, value] of Object.entries(raw)) {
    if (FORBIDDEN_SCORING_KEYS.has(key)) {
      throw new Error(
        `A-31@${A31_REVIEW_V3_VERSION} review response contains forbidden scoring/bracket field at ${path}.${key}.`,
      );
    }
    assertNoForbiddenScoringFields(value, `${path}.${key}`);
  }
}

/**
 * Deterministically build the bounded review catalog for A-31@3.0.0.
 * Strictly excludes individual S-21 synergy edges; only includes plans, combos (if any),
 * clustered anti-synergies, candidate loops, and combo overlaps, plus read-only equivalenceGroup summaries.
 */
export function buildOnlineReviewCatalogV2(
  basic: BasicAnalysisHandoffV7,
  advanced: AdvancedAnalysisHandoffV4,
): OnlineReviewCatalogV2 {
  const basicHandoffHash = hash(basic);
  const advancedHandoffHash = hash(advanced);
  if (advanced.snapshotHash !== basic.snapshot.contentHash) {
    throw new Error(
      "Cannot build A-31@3.0.0 catalog: snapshotHash mismatch between Module 1 and Module 2.",
    );
  }

  const items: OnlineReviewCatalogItemV2[] = [];

  for (const phase of advanced.initialPlan.phases) {
    const participatingOracleIds = uniqueSorted(phase.evidence.map((e) => e.oracleId));
    const statementPayload = {
      kind: "plan-phase",
      claimId: phase.claimId,
      phase: phase.phase,
      description: phase.description,
      participatingOracleIds,
    };
    items.push({
      itemId: `review:plan-phase:${phase.phase}`,
      kind: "plan-phase",
      sourceNodeId: "S-24",
      sourceId: phase.claimId,
      statementHash: hash(statementPayload),
      summary: truncateSummary(`[${phase.phase}] ${phase.description}`),
      participatingOracleIds,
      dependsOnItemIds: [],
      priorVerdict: "candidate",
      requiredObligations: ["evidence-binding", "plan-alignment"],
    });
  }

  const phaseItemIds = items.map((item) => item.itemId);

  for (let index = 0; index < advanced.initialPlan.paths.length; index += 1) {
    const path = advanced.initialPlan.paths[index];
    const participatingOracleIds = uniqueSorted([
      ...path.evidence.map((e) => e.oracleId),
      ...(path.keySlotOracleIds ?? []),
    ]);
    const statementPayload = {
      kind: "plan-path",
      claimId: path.claimId,
      description: path.description,
      commanderDependence: path.commanderDependence,
      requiredZones: path.requiredZones,
      actions: path.actions,
      participatingOracleIds,
    };
    items.push({
      itemId: `review:plan-path:${index + 1}:${path.claimId.slice(-12)}`,
      kind: "plan-path",
      sourceNodeId: "S-24",
      sourceId: path.claimId,
      statementHash: hash(statementPayload),
      summary: truncateSummary(
        `${path.description} (commander=${path.commanderDependence}, zones=[${path.requiredZones.join(",")}])`,
      ),
      participatingOracleIds,
      dependsOnItemIds: phaseItemIds,
      priorVerdict: "candidate",
      requiredObligations: ["evidence-binding", "zone-resource-sanity", "plan-alignment"],
      ...(path.reviewQuestions && path.reviewQuestions.length > 0
        ? { reviewQuestions: [...path.reviewQuestions] }
        : {}),
    });
  }

  const cardNameByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f.name]));

  // Known combos:
  // - In deterministic Spellbook mode (S-23@5.0.0+), omit Spellbook `combo-candidate` and `combo-overlap` items
  //   from the LLM review catalog (A-31 does NOT waste tokens re-auditing Spellbook rules validity) and pass
  //   concise score-free `readOnlyComboSummary` for game-plan alignment checks.
  // - In legacy LLM-reviewed mode, preserve exact 1-to-1 `combo-candidate` and `combo-overlap` items.
  const isDeterministicComboMode =
    advanced.knownCombos.evaluationMode === "deterministic-spellbook-v1";
  const comboItemIdByCandidate = new Map<string, string>();
  const candidatesById = new Map(
    advanced.knownCombos.retrieval.candidates.map((c) => [c.candidateId, c]),
  );
  const assessmentByCandidate = new Map(
    advanced.knownCombos.assessments.map((a) => [a.candidateId, a]),
  );

  if (!isDeterministicComboMode) {
    const seenComboAssessments = new Set<string>();
    for (const assessment of advanced.knownCombos.assessments) {
      if (seenComboAssessments.has(assessment.candidateId)) {
        throw new Error(`Duplicate combo assessment in A-31 catalog: ${assessment.candidateId}.`);
      }
      seenComboAssessments.add(assessment.candidateId);
      const candidate = candidatesById.get(assessment.candidateId);
      if (!candidate) {
        throw new Error(
          `Combo assessment references unknown candidateId: ${assessment.candidateId}.`,
        );
      }
      const participatingOracleIds = uniqueSorted([
        ...candidate.components.map((c) => c.oracleId),
        ...candidate.templateBindings.flatMap((t) => t.matchedOracleIds),
      ]);
      const itemId = `review:combo:${assessment.candidateId}`;
      comboItemIdByCandidate.set(assessment.candidateId, itemId);
      const coreNames = candidate.components.map((c) => cardNameByOracle.get(c.oracleId) ?? c.name);
      const templateNotes = candidate.templateBindings.map(
        (t) => `${t.templateName}[${t.matchedOracleIds.length}]`,
      );
      const manaNeeded =
        candidate.sourceProcedure.manaNeeded.status === "present" &&
        candidate.sourceProcedure.manaNeeded.value.trim()
          ? candidate.sourceProcedure.manaNeeded.value.trim()
          : null;
      const produces =
        candidate.sourceProcedure.produces.status === "present"
          ? candidate.sourceProcedure.produces.value.map((p) => p.name)
          : [];
      const outletKinds = assessment.outletKinds ?? [];
      const detailParts = [
        `cards=[${coreNames.join(" + ")}${templateNotes.length > 0 ? ` + ${templateNotes.join(", ")}` : ""}]`,
        ...(manaNeeded ? [`mana=${manaNeeded}`] : []),
        ...(produces.length > 0 ? [`produces=[${produces.slice(0, 4).join("; ")}]`] : []),
        ...(outletKinds.length > 0 ? [`outlets=[${outletKinds.join(",")}]`] : []),
        `prior=${assessment.verdict}`,
        `gapSeverity=${assessment.gapSeverity}`,
        ...(assessment.prerequisiteBucket && assessment.prerequisiteBucket !== "none"
          ? [`bucket=${assessment.prerequisiteBucket}`]
          : []),
        ...(assessment.gaps.length > 0
          ? [`gaps=[${assessment.gaps.slice(0, 3).join("; ")}]`]
          : ["gaps=none"]),
      ];
      const statementPayload = {
        kind: "combo-candidate",
        candidateId: assessment.candidateId,
        verdict: assessment.verdict,
        gapSeverity: assessment.gapSeverity,
        gaps: assessment.gaps,
        outletKinds,
        conditionalBaseValue: assessment.conditionalBaseValue,
        participatingOracleIds,
      };
      items.push({
        itemId,
        kind: "combo-candidate",
        sourceNodeId: "S-23",
        sourceId: assessment.candidateId,
        statementHash: hash(statementPayload),
        summary: truncateSummary(`Combo ${candidate.sourceRecordId}: ${detailParts.join(" | ")}`),
        participatingOracleIds,
        dependsOnItemIds: [],
        priorVerdict: assessment.verdict,
        requiredObligations: [
          "evidence-binding",
          "zone-resource-sanity",
          "cross-branch-consistency",
        ],
      });
    }
    if (seenComboAssessments.size !== candidatesById.size) {
      throw new Error(
        `A-31 catalog combo candidate/assessment mismatch: candidates=${candidatesById.size}, assessments=${seenComboAssessments.size}.`,
      );
    }
  }

  // Source-centered anti-synergy clusters (never individual synergy edges, never exploding by victim count).
  const antiByCluster = new Map<
    string,
    {
      family: string;
      sourceOracleId: string | null;
      affectedOracleIds: Set<string>;
      relationCount: number;
    }
  >();

  for (const rel of advanced.mechanisms.relations) {
    if (rel.polarity !== "anti-synergy") continue;
    const isClique = rel.family === "shared-graveyard-card";
    const clusterKey = isClique ? `${rel.family}::clique` : `${rel.family}::${rel.from.oracleId}`;
    const existing = antiByCluster.get(clusterKey) ?? {
      family: rel.family,
      sourceOracleId: isClique ? null : rel.from.oracleId,
      affectedOracleIds: new Set<string>(),
      relationCount: 0,
    };
    existing.affectedOracleIds.add(rel.from.oracleId);
    existing.affectedOracleIds.add(rel.to.oracleId);
    existing.relationCount += 1;
    antiByCluster.set(clusterKey, existing);
  }

  const sortedAntiClusters = [...antiByCluster.entries()]
    .map(([clusterKey, cluster]) => ({
      clusterHash: hash({
        clusterKey,
        family: cluster.family,
        sourceOracleId: cluster.sourceOracleId,
      }),
      ...cluster,
    }))
    .sort(
      (a, b) => b.relationCount - a.relationCount || a.clusterHash.localeCompare(b.clusterHash),
    );

  for (const cluster of sortedAntiClusters) {
    const participatingOracleIds = uniqueSorted(cluster.affectedOracleIds);
    const sourceLabel = cluster.sourceOracleId
      ? `${cardNameByOracle.get(cluster.sourceOracleId) ?? cluster.sourceOracleId}`
      : "multiple graveyard consumers";
    const affectedNames = participatingOracleIds
      .filter((id) => id !== cluster.sourceOracleId)
      .map((id) => cardNameByOracle.get(id) ?? id);
    const affectedPreview =
      affectedNames.length > 0
        ? ` [${affectedNames.slice(0, 6).join(", ")}${affectedNames.length > 6 ? `, +${affectedNames.length - 6} more` : ""}]`
        : "";
    const statementPayload = {
      kind: "anti-synergy-cluster",
      clusterHash: cluster.clusterHash,
      family: cluster.family,
      sourceOracleId: cluster.sourceOracleId,
      relationCount: cluster.relationCount,
      participatingOracleIds,
    };
    items.push({
      itemId: `review:anti-synergy:${cluster.clusterHash.slice(0, 16)}`,
      kind: "anti-synergy-cluster",
      sourceNodeId: "S-21",
      sourceId: cluster.clusterHash,
      statementHash: hash(statementPayload),
      summary: truncateSummary(
        `Anti-synergy cluster ${cluster.family} from ${sourceLabel} affecting ${participatingOracleIds.length} card(s) (${cluster.relationCount} edge(s))${affectedPreview}`,
      ),
      participatingOracleIds,
      dependsOnItemIds: [],
      priorVerdict: "contested",
      requiredObligations: ["evidence-binding", "cross-branch-consistency"],
    });
  }

  // Unverified candidate loops (strictly never promoted to verified combos).
  for (const loop of advanced.mechanisms.candidateLoops) {
    const participatingOracleIds = uniqueSorted(loop.oracleIds);
    const statementPayload = {
      kind: "candidate-loop",
      loopId: loop.loopId,
      families: loop.families,
      participatingOracleIds,
      reason: loop.reason,
    };
    items.push({
      itemId: `review:candidate-loop:${loop.loopId.slice(-16)}`,
      kind: "candidate-loop",
      sourceNodeId: "S-21",
      sourceId: loop.loopId,
      statementHash: hash(statementPayload),
      summary: `Unverified candidate loop [${loop.families.join(" -> ")}]: ${loop.reason}`,
      participatingOracleIds,
      dependsOnItemIds: [],
      priorVerdict: "candidate-loop-unverified",
      requiredObligations: ["evidence-binding", "cross-branch-consistency"],
    });
  }

  // Bottleneck-centered combo route overlaps (legacy mode only; in deterministic Spellbook mode, overlaps are handled deterministically in R-40/D-14).
  if (!isDeterministicComboMode) {
    const routeById = new Map(advanced.knownCombos.routeGroups.routes.map((r) => [r.routeId, r]));
    const overlapClusters = new Map<
      string,
      {
        sharedRole: "core-component" | "template-or-mana";
        sharedOracleId: string;
        routeIds: Set<string>;
        candidateDeps: Set<string>;
        pairCount: number;
      }
    >();
    for (const overlap of advanced.knownCombos.routeGroups.overlaps) {
      const [routeA, routeB] = overlap.routes;
      const deps = [
        ...(routeById.get(routeA)?.candidateIds ?? []),
        ...(routeById.get(routeB)?.candidateIds ?? []),
      ]
        .map((candidateId) => comboItemIdByCandidate.get(candidateId))
        .filter((id): id is string => Boolean(id));
      for (const sharedOracleId of overlap.sharedOracleIds) {
        const clusterKey = `${overlap.sharedRole}::${sharedOracleId}`;
        const existing = overlapClusters.get(clusterKey) ?? {
          sharedRole: overlap.sharedRole,
          sharedOracleId,
          routeIds: new Set<string>(),
          candidateDeps: new Set<string>(),
          pairCount: 0,
        };
        existing.routeIds.add(routeA);
        existing.routeIds.add(routeB);
        for (const dep of deps) existing.candidateDeps.add(dep);
        existing.pairCount += 1;
        overlapClusters.set(clusterKey, existing);
      }
    }

    const sortedOverlapClusters = [...overlapClusters.entries()]
      .map(([clusterKey, cluster]) => ({
        clusterHash: hash({
          clusterKey,
          sharedRole: cluster.sharedRole,
          sharedOracleId: cluster.sharedOracleId,
          routeIds: uniqueSorted(cluster.routeIds),
        }),
        ...cluster,
      }))
      .sort(
        (a, b) => b.routeIds.size - a.routeIds.size || a.clusterHash.localeCompare(b.clusterHash),
      );

    for (const cluster of sortedOverlapClusters) {
      const cardLabel = cardNameByOracle.get(cluster.sharedOracleId) ?? cluster.sharedOracleId;
      items.push({
        itemId: `review:combo-overlap:${cluster.clusterHash.slice(0, 16)}`,
        kind: "combo-overlap",
        sourceNodeId: "S-23",
        sourceId: `${cluster.sharedRole}:${cluster.sharedOracleId}`,
        statementHash: cluster.clusterHash,
        summary: `Shared ${cluster.sharedRole} bottleneck ${cardLabel} across ${cluster.routeIds.size} combo route(s) (${cluster.pairCount} pairwise overlap(s))`,
        participatingOracleIds: [cluster.sharedOracleId],
        dependsOnItemIds: uniqueSorted(cluster.candidateDeps),
        priorVerdict: "candidate",
        requiredObligations: ["evidence-binding", "cross-branch-consistency"],
      });
    }
  }

  const readOnlyComboSummary = isDeterministicComboMode
    ? {
        readOnlyContext: true as const,
        evaluationMode: "deterministic-spellbook-v1" as const,
        totalCandidates: advanced.knownCombos.retrieval.candidates.length,
        routes: advanced.knownCombos.routeGroups.routes.map((route) => {
          const repCand = route.candidateIds
            .map((cid) => candidatesById.get(cid))
            .find((c): c is NonNullable<typeof c> => Boolean(c));
          const assessments = route.candidateIds
            .map((cid) => assessmentByCandidate.get(cid))
            .filter((a): a is NonNullable<typeof a> => Boolean(a));
          const produces = uniqueSorted(
            route.candidateIds.flatMap((cid) => {
              const cand = candidatesById.get(cid);
              return cand?.sourceProcedure.produces.status === "present"
                ? cand.sourceProcedure.produces.value.map((p) => p.name)
                : [];
            }),
          );
          const bracketTag = assessments.find((a) => a.bracketTag)?.bracketTag ?? null;
          const helperOnly =
            assessments.length > 0 && assessments.every((a) => Boolean(a.helperOnly));
          const mandatoryDraw = assessments.some((a) => Boolean(a.mandatoryDraw));
          const prerequisiteBucket =
            assessments.find((a) => a.prerequisiteBucket && a.prerequisiteBucket !== "none")
              ?.prerequisiteBucket ?? "none";
          return {
            routeId: route.routeId,
            componentOracleIds: uniqueSorted(route.components),
            componentNames: uniqueSorted(route.components).map(
              (oid) =>
                cardNameByOracle.get(oid) ??
                repCand?.components.find((c) => c.oracleId === oid)?.name ??
                oid,
            ),
            templateOracleIds: uniqueSorted(route.templateOracleIds),
            produces,
            bracketTag,
            helperOnly,
            mandatoryDraw,
            prerequisiteBucket,
          };
        }),
      }
    : undefined;

  assertUniqueStrings(
    items.map((item) => item.itemId),
    "catalog.items.itemId",
  );

  // Internal-only ranking signal for selecting the top-40 read-only synergy equivalence groups:
  // combines top internal edge strength with log2(1 + relationCount) so high-impact low-count engines
  // are never evicted by noisy high-count groups. Numeric scores are strictly NEVER emitted into the packet.
  const relationScoreById = new Map<string, number>();
  for (const rel of advanced.mechanisms.relations) {
    if (rel.polarity === "synergy" && typeof rel.candidateScore === "number") {
      relationScoreById.set(rel.relationId, rel.candidateScore);
    }
  }
  const groupRankPriority = (
    group: AdvancedAnalysisHandoffV4["mechanisms"]["equivalenceGroups"][number],
  ): number => {
    let maxScore = 0;
    for (const relId of group.relationIds) {
      const s = relationScoreById.get(relId) ?? 0;
      if (s > maxScore) maxScore = s;
    }
    return maxScore > 0
      ? maxScore * (1 + 0.35 * Math.log2(1 + group.relationCount))
      : Math.log2(1 + group.relationCount) * 0.1;
  };

  const synergyGroups = advanced.mechanisms.equivalenceGroups
    .filter((group) => group.polarity === "synergy")
    .sort(
      (a, b) =>
        groupRankPriority(b) - groupRankPriority(a) ||
        b.relationCount - a.relationCount ||
        a.equivalenceKey.localeCompare(b.equivalenceKey),
    );

  const readOnlySynergySummary = {
    readOnlyContext: true as const,
    totalSynergyRelations: advanced.mechanisms.relations.filter((r) => r.polarity === "synergy")
      .length,
    totalAntiSynergyRelations: advanced.mechanisms.relations.filter(
      (r) => r.polarity === "anti-synergy",
    ).length,
    totalChains: advanced.mechanisms.chains.length,
    equivalenceGroups: synergyGroups.slice(0, 40).map((group) => ({
      equivalenceKey: group.equivalenceKey,
      family: group.family,
      polarity: group.polarity,
      targetOracleId: group.to.oracleId,
      event: group.event,
      relationCount: group.relationCount,
      memberOracleIds: uniqueSorted(group.memberOracleIds),
    })),
  };

  const catalogBody = {
    schemaVersion: "OnlineReviewCatalogV2@1" as const,
    snapshotHash: basic.snapshot.contentHash,
    basicHandoffHash,
    advancedHandoffHash,
    items,
    ...(readOnlyComboSummary ? { readOnlyComboSummary } : {}),
    readOnlySynergySummary,
  };

  return onlineReviewCatalogV2Schema.parse({
    ...catalogBody,
    catalogHash: hash(catalogBody),
  });
}

/**
 * Build a deterministic, hash-bound request packet for subagent-simulated or offline A-31@3.0.0 review.
 */
export function buildA31ReviewRequestPacket(
  basic: BasicAnalysisHandoffV7,
  advanced: AdvancedAnalysisHandoffV4,
): A31ReviewRequestPacket {
  const catalog = buildOnlineReviewCatalogV2(basic, advanced);
  const cardIndex = basic.cardFacts
    .map((fact) => ({
      oracleId: fact.oracleId,
      name: fact.name,
      zone: fact.zone,
      quantity: fact.quantity,
      manaValue: fact.manaValue,
      typeLine: fact.faces[0]?.typeLine ?? "Unknown",
    }))
    .sort(
      (a, b) =>
        a.zone.localeCompare(b.zone) ||
        a.name.localeCompare(b.name) ||
        a.oracleId.localeCompare(b.oracleId),
    );

  const arch = advanced.archetypeClassification;
  const packetBody = {
    schemaVersion: "A31ReviewRequestPacket@1" as const,
    nodeId: "A-31" as const,
    nodeVersion: A31_REVIEW_V3_VERSION,
    deckName: basic.snapshot.name,
    commanders: basic.snapshot.commanders.map(({ oracleId, name }) => ({ oracleId, name })),
    ...(arch
      ? {
          archetypeContext: {
            primaryLabel: arch.primaryLabel,
            primaryStyle: arch.primaryStyle,
            clarity: arch.clarity,
            topThemes: arch.topThemes.map((t) => `${t.label} (${t.points})`),
          },
        }
      : {}),
    rulesAuditChecklist: [...A31_RULES_AUDIT_CHECKLIST],
    catalog,
    cardIndex,
    rules: {
      forbidIndividualSynergyAudit: true as const,
      forbidScoringOrBracketOutput: true as const,
      forbidItemOmissionOrMutation: true as const,
      forbidNegativeToPositivePromotion: true as const,
    },
  };

  return a31ReviewRequestPacketSchema.parse({
    ...packetBody,
    requestPacketHash: hash(packetBody),
  });
}

/**
 * Deterministically bind a hash-free `A31ReviewDraftPackageV1@1` against the exact read-only
 * `A31ReviewRequestPacket@1` to produce an immutable `OnlineReviewPackageV2@1`.
 * - Rejects forbidden scoring/bracket keys.
 * - Enforces exact 1:1 `itemId` coverage (no unknown, duplicate, or omitted items).
 * - If a draft decision explicitly includes `statementHash`, it MUST match the catalog item's hash
 *   (never silently overwritten). Otherwise, mechanically binds `requestPacketHash`, `catalogHash`,
 *   and every `statementHash` from `requestPacket`.
 */
export function bindA31ReviewDraftToPackageV2(
  requestPacket: A31ReviewRequestPacket,
  rawDraftPackage: unknown,
): OnlineReviewPackageV2 {
  assertNoForbiddenScoringFields(rawDraftPackage);
  const parsedRequest = a31ReviewRequestPacketSchema.parse(requestPacket);
  const draftPkg: A31ReviewDraftPackageV1 = a31ReviewDraftPackageV1Schema.parse(rawDraftPackage);

  const catalogById = new Map(parsedRequest.catalog.items.map((item) => [item.itemId, item]));
  const seenIds = new Set<string>();

  const boundDecisions = draftPkg.draft.decisions.map((decision) => {
    if (seenIds.has(decision.itemId)) {
      throw new Error(
        `A-31@${A31_REVIEW_V3_VERSION} draft duplicate decision for itemId: ${decision.itemId}.`,
      );
    }
    seenIds.add(decision.itemId);
    const catalogItem = catalogById.get(decision.itemId);
    if (!catalogItem) {
      throw new Error(
        `A-31@${A31_REVIEW_V3_VERSION} draft decision references unknown catalog itemId: ${decision.itemId}.`,
      );
    }
    if (
      decision.statementHash !== undefined &&
      decision.statementHash !== catalogItem.statementHash
    ) {
      throw new Error(
        `A-31@${A31_REVIEW_V3_VERSION} draft statementHash mismatch for itemId ${decision.itemId}: expected ${catalogItem.statementHash}, received ${decision.statementHash}.`,
      );
    }
    return {
      ...decision,
      statementHash: catalogItem.statementHash,
    };
  });

  for (const item of parsedRequest.catalog.items) {
    if (!seenIds.has(item.itemId)) {
      throw new Error(
        `A-31@${A31_REVIEW_V3_VERSION} draft omitted mandatory catalog item: ${item.itemId}.`,
      );
    }
  }

  // Build deterministic alias maps so planRevisions/phaseRevisions can cite hash-free itemIds
  // (e.g. `review:plan-path:2:<short>` / `review:plan-path:2` / `review:plan-phase:conversion`)
  // as well as canonical `sourceId`, resolving strictly to canonical `sourceId` with zero guessing.
  const planPathClaimByAlias = new Map<string, string>();
  const planPhaseClaimByAlias = new Map<string, string>();
  for (const item of parsedRequest.catalog.items) {
    if (item.kind === "plan-path") {
      planPathClaimByAlias.set(item.sourceId, item.sourceId);
      planPathClaimByAlias.set(item.itemId, item.sourceId);
      const shortPrefix = /^review:plan-path:(\d+):/.exec(item.itemId);
      if (shortPrefix) {
        planPathClaimByAlias.set(`review:plan-path:${shortPrefix[1]}`, item.sourceId);
      }
    } else if (item.kind === "plan-phase") {
      planPhaseClaimByAlias.set(item.sourceId, item.sourceId);
      planPhaseClaimByAlias.set(item.itemId, item.sourceId);
      const phaseName = /^review:plan-phase:([a-z-]+)$/.exec(item.itemId);
      if (phaseName) {
        planPhaseClaimByAlias.set(phaseName[1], item.sourceId);
      }
    }
  }

  const boundPlanRevisions = draftPkg.draft.planRevisions.map((rev) => {
    const resolvedClaimId = planPathClaimByAlias.get(rev.claimId);
    if (!resolvedClaimId) {
      throw new Error(
        `A-31@${A31_REVIEW_V3_VERSION} draft planRevision targets unknown plan path claimId/itemId: ${rev.claimId}.`,
      );
    }
    return { ...rev, claimId: resolvedClaimId };
  });

  const boundPhaseRevisions = draftPkg.draft.phaseRevisions?.map((pRev) => {
    const resolvedClaimId = planPhaseClaimByAlias.get(pRev.claimId);
    if (!resolvedClaimId) {
      throw new Error(
        `A-31@${A31_REVIEW_V3_VERSION} draft phaseRevision targets unknown plan phase claimId/itemId: ${pRev.claimId}.`,
      );
    }
    return { ...pRev, claimId: resolvedClaimId };
  });

  return onlineReviewPackageV2Schema.parse({
    schemaVersion: "OnlineReviewPackageV2@1",
    provenance: draftPkg.provenance,
    response: {
      schemaVersion: "A31ReviewResponseV2@1",
      requestPacketHash: parsedRequest.requestPacketHash,
      catalogHash: parsedRequest.catalog.catalogHash,
      decisions: boundDecisions,
      planRevisions: boundPlanRevisions,
      ...(boundPhaseRevisions !== undefined ? { phaseRevisions: boundPhaseRevisions } : {}),
      ...(draftPkg.draft.supplementalPaths !== undefined
        ? { supplementalPaths: draftPkg.draft.supplementalPaths }
        : {}),
      ...(draftPkg.draft.deckPlaystyleSummary !== undefined
        ? { deckPlaystyleSummary: draftPkg.draft.deckPlaystyleSummary }
        : {}),
      ...(draftPkg.draft.actionableWatchouts !== undefined
        ? { actionableWatchouts: draftPkg.draft.actionableWatchouts }
        : {}),
      crossBranchNotes: draftPkg.draft.crossBranchNotes,
    },
  });
}

/**
 * Build A-31@3.5.0 compact, zero-UUID, zero-hash LLM prompt packet (`A31PromptPacket@2`)
 * plus external lossless `A31RefMap@1` and canonical `A31ReviewRequestPacket@1`:
 * - Maps every deck card to short refs (`C1..C100`) to cut ~24KB of UUID noise and prevent UUID typos.
 * - Injects exact `oracleText` ONLY for involved cards (catalog participants, commanders, combo components,
 *   and top synergy hub targets), eliminating blind rules auditing on real APIs without sending all 100 card texts.
 * - Keeps all non-involved cards in a compact `otherDeckCards` index so A-31 can still cite any deck card.
 * - Preserves `reviewQuestions` from S-24 paths directly on catalog items.
 */
export function buildA31CompactPromptPacket(
  basic: BasicAnalysisHandoffV7,
  advanced: AdvancedAnalysisHandoffV4,
) {
  const requestPacket = buildA31ReviewRequestPacket(basic, advanced);
  const { catalog } = requestPacket;

  const cardRefToOracleId: Record<string, string> = {};
  const oracleIdToCardRef: Record<string, string> = {};
  basic.cardFacts.forEach((card, index) => {
    const ref = `C${index + 1}`;
    cardRefToOracleId[ref] = card.oracleId;
    oracleIdToCardRef[card.oracleId] = ref;
  });

  const requireRef = (oracleId: string) => {
    const ref = oracleIdToCardRef[oracleId];
    if (!ref)
      throw new Error(`A-31@${A31_REVIEW_V3_VERSION} missing cardRef for oracleId: ${oracleId}.`);
    return ref;
  };

  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const involvedOracles = new Set<string>();
  for (const cmd of basic.snapshot.commanders) involvedOracles.add(cmd.oracleId);
  for (const item of catalog.items) {
    for (const oid of item.participatingOracleIds) involvedOracles.add(oid);
  }
  for (const route of catalog.readOnlyComboSummary?.routes ?? []) {
    for (const oid of route.componentOracleIds) involvedOracles.add(oid);
  }
  for (const grp of catalog.readOnlySynergySummary.equivalenceGroups.slice(0, 10)) {
    involvedOracles.add(grp.targetOracleId);
  }

  const referencedCards = [...involvedOracles]
    .map((oid) => factByOracle.get(oid))
    .filter((f): f is NonNullable<typeof f> => Boolean(f))
    .sort((a, b) => a.zone.localeCompare(b.zone) || a.name.localeCompare(b.name))
    .map((fact) => ({
      cardRef: requireRef(fact.oracleId),
      name: fact.name,
      zone: fact.zone,
      ...(fact.quantity > 1 ? { quantity: fact.quantity } : {}),
      manaValue: fact.manaValue,
      faces: fact.faces.map((face) => ({
        typeLine: face.typeLine,
        ...(face.manaCost ? { manaCost: face.manaCost } : {}),
        oracleText: face.oracleText,
      })),
    }));

  const otherDeckCards = basic.cardFacts
    .filter((f) => !involvedOracles.has(f.oracleId))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(
      (f) =>
        `${requireRef(f.oracleId)}:${f.name}${f.quantity > 1 ? ` x${f.quantity}` : ""} (${f.manaValue}MV)`,
    );

  const cardTypeCounts: Record<string, number> = {};
  let mainboardCreatures = 0;
  for (const fact of basic.cardFacts) {
    const frontTypes = fact.faces[0]?.cardTypes ?? [];
    for (const ct of frontTypes) {
      if (
        [
          "Creature",
          "Instant",
          "Sorcery",
          "Artifact",
          "Enchantment",
          "Planeswalker",
          "Battle",
          "Land",
        ].includes(ct)
      ) {
        cardTypeCounts[ct] = (cardTypeCounts[ct] ?? 0) + fact.quantity;
      }
    }
    if (fact.zone === "main" && frontTypes.includes("Creature")) {
      mainboardCreatures += fact.quantity;
    }
  }
  const routeCandById = new Map(
    advanced.knownCombos.retrieval.candidates.map((c) => [c.candidateId, c]),
  );
  const routeByRouteId = new Map(
    advanced.knownCombos.routeGroups.routes.map((r) => [r.routeId, r]),
  );

  const promptPacket = {
    schemaVersion: "A31PromptPacket@2" as const,
    deckName: requestPacket.deckName,
    commanders: requestPacket.commanders.map(({ oracleId, name }) => ({
      cardRef: requireRef(oracleId),
      name,
    })),
    deckTypeCounts: { ...cardTypeCounts, mainboardCreatures },
    ...(requestPacket.archetypeContext ? { archetypeContext: requestPacket.archetypeContext } : {}),
    rulesAuditChecklist: requestPacket.rulesAuditChecklist,
    catalog: {
      items: catalog.items.map((item) => ({
        itemId: item.itemId,
        kind: item.kind,
        sourceNodeId: item.sourceNodeId,
        summary: item.summary,
        cardRefs: item.participatingOracleIds.map(requireRef),
        ...(item.dependsOnItemIds.length > 0 ? { dependsOnItemIds: item.dependsOnItemIds } : {}),
        priorVerdict: item.priorVerdict,
        requiredObligations: item.requiredObligations,
        ...(item.reviewQuestions && item.reviewQuestions.length > 0
          ? { reviewQuestions: item.reviewQuestions }
          : {}),
      })),
      ...(catalog.readOnlyComboSummary
        ? {
            readOnlyComboSummary: {
              totalCandidates: catalog.readOnlyComboSummary.totalCandidates,
              routes: catalog.readOnlyComboSummary.routes.map((r) => {
                const rawRoute = routeByRouteId.get(r.routeId);
                const repCand = rawRoute?.candidateIds
                  .map((cid) => routeCandById.get(cid))
                  .find((c): c is NonNullable<typeof c> => Boolean(c));
                const componentZones = repCand
                  ? repCand.components.map((comp, idx) => {
                      const use = repCand.sourceProcedure.uses[idx];
                      const zones =
                        use?.zoneLocations.status === "present"
                          ? use.zoneLocations.value.join("/")
                          : "?";
                      const cName = factByOracle.get(comp.oracleId)?.name ?? comp.name;
                      return `${cName} [${zones}]`;
                    })
                  : undefined;
                const rawSteps =
                  repCand?.sourceProcedure.description.status === "present"
                    ? repCand.sourceProcedure.description.value.replace(/\s+/g, " ").trim()
                    : "";
                const stepsSnippet =
                  rawSteps.length > 320 ? `${rawSteps.slice(0, 317)}...` : rawSteps || undefined;
                return {
                  routeId: r.routeId,
                  componentRefs: r.componentOracleIds.map(requireRef),
                  componentNames: r.componentNames,
                  ...(componentZones && componentZones.length > 0 ? { componentZones } : {}),
                  ...(stepsSnippet ? { stepsSnippet } : {}),
                  ...(r.templateOracleIds.length > 0
                    ? { templateCardCount: r.templateOracleIds.length }
                    : {}),
                  produces: r.produces.slice(0, 6),
                  bracketTag: r.bracketTag,
                  helperOnly: r.helperOnly,
                  mandatoryDraw: r.mandatoryDraw,
                  prerequisiteBucket: r.prerequisiteBucket,
                };
              }),
            },
          }
        : {}),
      readOnlySynergySummary: {
        totalSynergyRelations: catalog.readOnlySynergySummary.totalSynergyRelations,
        totalAntiSynergyRelations: catalog.readOnlySynergySummary.totalAntiSynergyRelations,
        totalChains: catalog.readOnlySynergySummary.totalChains,
        topGroups: catalog.readOnlySynergySummary.equivalenceGroups.slice(0, 20).map((g) => ({
          family: g.family,
          targetRef: requireRef(g.targetOracleId),
          targetName: factByOracle.get(g.targetOracleId)?.name ?? g.targetOracleId,
          event: g.event,
          relationCount: g.relationCount,
          sampleMemberRefs: g.memberOracleIds.slice(0, 8).map(requireRef),
        })),
      },
    },
    referencedCards,
    ...(otherDeckCards.length > 0 ? { otherDeckCards } : {}),
  };

  const refMap: A31RefMap = a31RefMapSchema.parse({
    schemaVersion: "A31RefMap@1",
    snapshotHash: basic.snapshot.contentHash,
    cardRefToOracleId,
    oracleIdToCardRef,
  });

  return {
    requestPacket,
    promptPacket,
    refMap,
    promptVersion: A31_PROMPT_VERSION,
    systemPrompt: A31_MODEL_DRAFT_V2_SYSTEM_PROMPT,
    outputSchemaHint: A31_MODEL_DRAFT_V2_SCHEMA_HINT,
  };
}

/**
 * Deterministically bind a provenance-free, short-ref `A31ModelDraftV2` against the canonical
 * `A31ReviewRequestPacket@1` and `A31RefMap@1`, injecting caller-owned `provenance` to build
 * an immutable `OnlineReviewPackageV2@1`.
 */
export function bindA31ModelDraftV2ToPackage(params: {
  requestPacket: A31ReviewRequestPacket;
  refMap: A31RefMap;
  rawModelDraft: unknown;
  provenance: A31ReviewProvenance;
}): OnlineReviewPackageV2 {
  assertNoForbiddenScoringFields(params.rawModelDraft);
  const parsedRequest = a31ReviewRequestPacketSchema.parse(params.requestPacket);
  const parsedMap = a31RefMapSchema.parse(params.refMap);
  const parsedProvenance = a31ReviewProvenanceSchema.parse(params.provenance);
  const draft: A31ModelDraftV2 = a31ModelDraftV2Schema.parse(params.rawModelDraft);

  if (parsedMap.snapshotHash !== parsedRequest.catalog.snapshotHash) {
    throw new Error(
      `A-31@${A31_REVIEW_V3_VERSION} refMap snapshotHash mismatch with requestPacket.`,
    );
  }

  const resolveCardRefs = (refs: readonly string[], label: string): string[] => {
    const seen = new Set<string>();
    return refs.map((ref) => {
      if (seen.has(ref)) {
        throw new Error(`A-31@${A31_REVIEW_V3_VERSION} duplicate cardRef "${ref}" in ${label}.`);
      }
      seen.add(ref);
      const oid = parsedMap.cardRefToOracleId[ref];
      if (!oid) {
        throw new Error(`A-31@${A31_REVIEW_V3_VERSION} unknown cardRef "${ref}" in ${label}.`);
      }
      return oid;
    });
  };

  // Deterministically clean any accidental inline short refs like "(C28)" or standalone "C54"
  // in prose using cardIndex names so player-facing text never shows internal C-codes.
  const cardNameByOracle = new Map(parsedRequest.cardIndex.map((c) => [c.oracleId, c.name]));
  const cardNameByRef = new Map<string, string>();
  for (const [ref, oid] of Object.entries(parsedMap.cardRefToOracleId)) {
    const name = cardNameByOracle.get(oid);
    if (name) cardNameByRef.set(ref, name);
  }
  const cleanInlineCardRefs = (raw: string): string => {
    // 1. Remove parenthetical ref-lists following a card name or phrase, e.g. "Marina Vendrell (C28)" or "(C43, C45)"
    let out = raw.replace(/\s*\((?:C[1-9]\d*(?:\s*,\s*C[1-9]\d*)*)\)/g, (match) => {
      // If preceded by a generic noun like "fast mana (C43, C45)", expand to names; if preceded by the exact card name, drop duplicate.
      const refs = match.match(/C[1-9]\d*/g) ?? [];
      const names = refs.map((r) => cardNameByRef.get(r)).filter((n): n is string => Boolean(n));
      return names.length === refs.length && refs.length > 1 ? ` (${names.join(", ")})` : "";
    });
    // 2. Replace any remaining standalone short ref tokens like "C54" with exact card names.
    out = out.replace(/\b(C[1-9]\d*)\b/g, (m) => cardNameByRef.get(m) ?? m);
    return out.replace(/\s+/g, " ").trim();
  };

  const catalogById = new Map(parsedRequest.catalog.items.map((item) => [item.itemId, item]));
  const seenIds = new Set<string>();

  const boundDecisions = draft.decisions.map((decision) => {
    if (seenIds.has(decision.itemId)) {
      throw new Error(
        `A-31@${A31_REVIEW_V3_VERSION} duplicate decision for itemId: ${decision.itemId}.`,
      );
    }
    seenIds.add(decision.itemId);
    const catalogItem = catalogById.get(decision.itemId);
    if (!catalogItem) {
      throw new Error(
        `A-31@${A31_REVIEW_V3_VERSION} decision references unknown catalog itemId: ${decision.itemId}.`,
      );
    }
    return {
      itemId: decision.itemId,
      statementHash: catalogItem.statementHash,
      verdict: decision.verdict,
      fulfilledObligations: [...catalogItem.requiredObligations],
      rationale: decision.rationale,
      evidenceOracleIds: resolveCardRefs(
        decision.evidenceCardRefs,
        `decision(${decision.itemId}).evidenceCardRefs`,
      ),
      dependencyBlockers: decision.dependencyBlockers,
    };
  });

  for (const item of parsedRequest.catalog.items) {
    if (!seenIds.has(item.itemId)) {
      throw new Error(
        `A-31@${A31_REVIEW_V3_VERSION} model draft omitted mandatory catalog item: ${item.itemId}.`,
      );
    }
  }

  const planPathClaimByAlias = new Map<string, string>();
  const planPhaseClaimByAlias = new Map<string, string>();
  for (const item of parsedRequest.catalog.items) {
    if (item.kind === "plan-path") {
      planPathClaimByAlias.set(item.sourceId, item.sourceId);
      planPathClaimByAlias.set(item.itemId, item.sourceId);
      const shortPrefix = /^review:plan-path:(\d+):/.exec(item.itemId);
      if (shortPrefix)
        planPathClaimByAlias.set(`review:plan-path:${shortPrefix[1]}`, item.sourceId);
    } else if (item.kind === "plan-phase") {
      planPhaseClaimByAlias.set(item.sourceId, item.sourceId);
      planPhaseClaimByAlias.set(item.itemId, item.sourceId);
      const phaseName = /^review:plan-phase:([a-z-]+)$/.exec(item.itemId);
      if (phaseName) planPhaseClaimByAlias.set(phaseName[1], item.sourceId);
    }
  }

  const boundPlanRevisions = draft.planRevisions.map(
    ({ evidenceCardRefs, claimId, adjustedDescription, rationale, ...rest }) => {
      const resolvedClaimId = planPathClaimByAlias.get(claimId);
      if (!resolvedClaimId) {
        throw new Error(
          `A-31@${A31_REVIEW_V3_VERSION} planRevision targets unknown plan path claimId/itemId: ${claimId}.`,
        );
      }
      return {
        ...rest,
        claimId: resolvedClaimId,
        ...(adjustedDescription !== undefined
          ? { adjustedDescription: cleanInlineCardRefs(adjustedDescription) }
          : {}),
        rationale: cleanInlineCardRefs(rationale),
        evidenceOracleIds: resolveCardRefs(
          evidenceCardRefs,
          `planRevision(${claimId}).evidenceCardRefs`,
        ),
      };
    },
  );

  const boundPhaseRevisions =
    draft.phaseRevisions.length > 0
      ? draft.phaseRevisions.map(
          ({ evidenceCardRefs, claimId, adjustedDescription, rationale }) => {
            const resolvedClaimId = planPhaseClaimByAlias.get(claimId);
            if (!resolvedClaimId) {
              throw new Error(
                `A-31@${A31_REVIEW_V3_VERSION} phaseRevision targets unknown plan phase claimId/itemId: ${claimId}.`,
              );
            }
            return {
              claimId: resolvedClaimId,
              adjustedDescription: cleanInlineCardRefs(adjustedDescription),
              rationale: cleanInlineCardRefs(rationale),
              evidenceOracleIds: resolveCardRefs(
                evidenceCardRefs,
                `phaseRevision(${claimId}).evidenceCardRefs`,
              ),
            };
          },
        )
      : undefined;

  const boundSupplementalPaths =
    draft.supplementalPaths.length > 0
      ? draft.supplementalPaths.map(
          (
            {
              keySlotCardRefs,
              evidenceCardRefs,
              description,
              actions,
              interruptions,
              recovery,
              rationale,
              ...rest
            },
            idx,
          ) => ({
            ...rest,
            description: cleanInlineCardRefs(description),
            actions: actions.map(cleanInlineCardRefs),
            interruptions: interruptions.map(cleanInlineCardRefs),
            recovery: cleanInlineCardRefs(recovery),
            rationale: cleanInlineCardRefs(rationale),
            keySlotOracleIds: resolveCardRefs(
              keySlotCardRefs,
              `supplementalPaths[${idx}].keySlotCardRefs`,
            ),
            evidenceOracleIds: resolveCardRefs(
              evidenceCardRefs,
              `supplementalPaths[${idx}].evidenceCardRefs`,
            ),
          }),
        )
      : undefined;

  const boundActionableWatchouts =
    draft.actionableWatchouts.length > 0
      ? draft.actionableWatchouts.map(({ evidenceCardRefs, title, detail, ...rest }, idx) => ({
          ...rest,
          title: cleanInlineCardRefs(title),
          detail: cleanInlineCardRefs(detail),
          evidenceOracleIds: resolveCardRefs(
            evidenceCardRefs,
            `actionableWatchouts[${idx}].evidenceCardRefs`,
          ),
        }))
      : undefined;

  const cleanedCrossBranchNotes = draft.crossBranchNotes.map((note) => ({
    ...note,
    topic: cleanInlineCardRefs(note.topic),
    finding: cleanInlineCardRefs(note.finding),
  }));

  return onlineReviewPackageV2Schema.parse({
    schemaVersion: "OnlineReviewPackageV2@1",
    provenance: parsedProvenance,
    response: {
      schemaVersion: "A31ReviewResponseV2@1",
      requestPacketHash: parsedRequest.requestPacketHash,
      catalogHash: parsedRequest.catalog.catalogHash,
      decisions: boundDecisions,
      planRevisions: boundPlanRevisions,
      ...(boundPhaseRevisions ? { phaseRevisions: boundPhaseRevisions } : {}),
      ...(boundSupplementalPaths ? { supplementalPaths: boundSupplementalPaths } : {}),
      deckPlaystyleSummary: cleanInlineCardRefs(draft.deckPlaystyleSummary),
      ...(boundActionableWatchouts ? { actionableWatchouts: boundActionableWatchouts } : {}),
      crossBranchNotes: cleanedCrossBranchNotes,
    },
  });
}

/**
 * Validate and bind an imported or provider-generated A-31 review package
 * against the deterministic request packet and deck evidence universe.
 */
export function validateOnlineReviewV2(
  basic: BasicAnalysisHandoffV7,
  advanced: AdvancedAnalysisHandoffV4,
  rawReviewPackage: unknown,
  precomputedRequestPacket?: A31ReviewRequestPacket,
): OnlineReviewResultV2 {
  assertNoForbiddenScoringFields(rawReviewPackage);
  const pkg: OnlineReviewPackageV2 = onlineReviewPackageV2Schema.parse(rawReviewPackage);
  const requestPacket = precomputedRequestPacket ?? buildA31ReviewRequestPacket(basic, advanced);
  const { catalog } = requestPacket;
  const { response } = pkg;

  if (response.requestPacketHash !== requestPacket.requestPacketHash) {
    throw new Error(
      `A-31@3.0.0 requestPacketHash mismatch: expected ${requestPacket.requestPacketHash}, received ${response.requestPacketHash}.`,
    );
  }
  if (response.catalogHash !== catalog.catalogHash) {
    throw new Error(
      `A-31@3.0.0 catalogHash mismatch: expected ${catalog.catalogHash}, received ${response.catalogHash}.`,
    );
  }

  const validOracleIds = new Set(basic.cardFacts.map((card) => card.oracleId));
  const commanderOracleIds = new Set(basic.snapshot.commanders.map((c) => c.oracleId));
  const catalogById = new Map(catalog.items.map((item) => [item.itemId, item]));
  const seenDecisionIds = new Set<string>();

  for (const decision of response.decisions) {
    if (seenDecisionIds.has(decision.itemId)) {
      throw new Error(`A-31@3.0.0 duplicate decision for itemId: ${decision.itemId}.`);
    }
    seenDecisionIds.add(decision.itemId);

    const catalogItem = catalogById.get(decision.itemId);
    if (!catalogItem) {
      throw new Error(`A-31@3.0.0 decision references unknown catalog itemId: ${decision.itemId}.`);
    }
    if (decision.statementHash !== catalogItem.statementHash) {
      throw new Error(`A-31@3.0.0 statementHash mismatch for itemId: ${decision.itemId}.`);
    }

    const fulfilledSet = new Set<ReviewObligation>(decision.fulfilledObligations);
    assertUniqueStrings(
      decision.fulfilledObligations,
      `decision(${decision.itemId}).fulfilledObligations`,
    );
    for (const obligation of catalogItem.requiredObligations) {
      if (!fulfilledSet.has(obligation)) {
        throw new Error(
          `A-31@${A31_REVIEW_V3_VERSION} item ${decision.itemId} omitted required obligation: ${obligation}.`,
        );
      }
    }

    assertUniqueStrings(
      decision.evidenceOracleIds,
      `decision(${decision.itemId}).evidenceOracleIds`,
    );
    for (const oracleId of decision.evidenceOracleIds) {
      if (!validOracleIds.has(oracleId)) {
        throw new Error(
          `A-31@${A31_REVIEW_V3_VERSION} decision ${decision.itemId} references foreign oracleId: ${oracleId}.`,
        );
      }
    }
    assertUniqueStrings(
      decision.dependencyBlockers,
      `decision(${decision.itemId}).dependencyBlockers`,
    );
    for (const blockerId of decision.dependencyBlockers) {
      if (blockerId === decision.itemId) {
        throw new Error(
          `A-31@${A31_REVIEW_V3_VERSION} decision ${decision.itemId} cannot self-block.`,
        );
      }
      if (!catalogById.has(blockerId)) {
        throw new Error(
          `A-31@${A31_REVIEW_V3_VERSION} decision ${decision.itemId} references unknown dependencyBlocker: ${blockerId}.`,
        );
      }
    }
    if (decision.verdict === "accepted" && decision.dependencyBlockers.length > 0) {
      throw new Error(
        `A-31@${A31_REVIEW_V3_VERSION} decision ${decision.itemId} cannot be accepted while declaring dependencyBlockers.`,
      );
    }
  }

  for (const item of catalog.items) {
    if (!seenDecisionIds.has(item.itemId)) {
      throw new Error(
        `A-31@${A31_REVIEW_V3_VERSION} omitted mandatory catalog item: ${item.itemId}.`,
      );
    }
  }

  const validPlanPathIds = new Set(advanced.initialPlan.paths.map((p) => p.claimId));
  const validPlanPhaseIds = new Set(advanced.initialPlan.phases.map((p) => p.claimId));
  const validComboRouteIds = new Set(advanced.knownCombos.routeGroups.routes.map((r) => r.routeId));
  const seenRevisionClaimIds = new Set<string>();
  const seenPhaseRevisionClaimIds = new Set<string>();

  for (const pRev of response.phaseRevisions ?? []) {
    if (!validPlanPhaseIds.has(pRev.claimId)) {
      throw new Error(
        `A-31@${A31_REVIEW_V3_VERSION} phaseRevision targets unknown plan phase claimId: ${pRev.claimId}.`,
      );
    }
    if (seenPhaseRevisionClaimIds.has(pRev.claimId)) {
      throw new Error(
        `A-31@${A31_REVIEW_V3_VERSION} duplicate phaseRevision for claimId: ${pRev.claimId}.`,
      );
    }
    seenPhaseRevisionClaimIds.add(pRev.claimId);
    assertUniqueStrings(pRev.evidenceOracleIds, `phaseRevision(${pRev.claimId}).evidenceOracleIds`);
    for (const oracleId of pRev.evidenceOracleIds) {
      if (!validOracleIds.has(oracleId)) {
        throw new Error(
          `A-31@${A31_REVIEW_V3_VERSION} phaseRevision ${pRev.claimId} references foreign oracleId: ${oracleId}.`,
        );
      }
    }
  }

  for (const revision of response.planRevisions) {
    if (!validPlanPathIds.has(revision.claimId)) {
      throw new Error(
        `A-31@${A31_REVIEW_V3_VERSION} planRevision targets unknown plan path claimId: ${revision.claimId}.`,
      );
    }
    if (seenRevisionClaimIds.has(revision.claimId)) {
      throw new Error(
        `A-31@${A31_REVIEW_V3_VERSION} duplicate planRevision for claimId: ${revision.claimId}.`,
      );
    }
    seenRevisionClaimIds.add(revision.claimId);
    assertUniqueStrings(
      revision.evidenceOracleIds,
      `planRevision(${revision.claimId}).evidenceOracleIds`,
    );
    for (const oracleId of revision.evidenceOracleIds) {
      if (!validOracleIds.has(oracleId)) {
        throw new Error(
          `A-31@${A31_REVIEW_V3_VERSION} planRevision ${revision.claimId} references foreign oracleId: ${oracleId}.`,
        );
      }
    }
    if (revision.addedMechanismTags) {
      assertUniqueStrings(
        revision.addedMechanismTags,
        `planRevision(${revision.claimId}).addedMechanismTags`,
      );
    }
    if (revision.linkedComboRouteIds) {
      assertUniqueStrings(
        revision.linkedComboRouteIds,
        `planRevision(${revision.claimId}).linkedComboRouteIds`,
      );
    }
    for (const routeId of revision.linkedComboRouteIds ?? []) {
      if (!validComboRouteIds.has(routeId)) {
        throw new Error(
          `A-31@${A31_REVIEW_V3_VERSION} planRevision ${revision.claimId} links unknown combo routeId: ${routeId}.`,
        );
      }
    }
  }

  for (let idx = 0; idx < (response.supplementalPaths?.length ?? 0); idx += 1) {
    const sp = response.supplementalPaths![idx];
    assertUniqueStrings(sp.requiredZones, `supplementalPaths[${idx}].requiredZones`);
    assertUniqueStrings(sp.keySlotOracleIds, `supplementalPaths[${idx}].keySlotOracleIds`);
    assertUniqueStrings(sp.evidenceOracleIds, `supplementalPaths[${idx}].evidenceOracleIds`);
    for (const oid of [...sp.keySlotOracleIds, ...sp.evidenceOracleIds]) {
      if (!validOracleIds.has(oid)) {
        throw new Error(
          `A-31@${A31_REVIEW_V3_VERSION} supplementalPaths[${idx}] references foreign oracleId: ${oid}.`,
        );
      }
    }
    if (
      sp.commanderDependence !== "independent" &&
      !sp.evidenceOracleIds.some((oid) => commanderOracleIds.has(oid))
    ) {
      throw new Error(
        `A-31@${A31_REVIEW_V3_VERSION} commander-dependent supplementalPaths[${idx}] requires commander evidence.`,
      );
    }
    if (sp.mechanismTags) {
      assertUniqueStrings(sp.mechanismTags, `supplementalPaths[${idx}].mechanismTags`);
    }
    if (sp.linkedComboRouteIds) {
      assertUniqueStrings(sp.linkedComboRouteIds, `supplementalPaths[${idx}].linkedComboRouteIds`);
      for (const routeId of sp.linkedComboRouteIds) {
        if (!validComboRouteIds.has(routeId)) {
          throw new Error(
            `A-31@${A31_REVIEW_V3_VERSION} supplementalPaths[${idx}] links unknown combo routeId: ${routeId}.`,
          );
        }
      }
    }
  }

  if (response.deckPlaystyleSummary) {
    assertNoScoreOrBracketProse(response.deckPlaystyleSummary, "deckPlaystyleSummary");
  }

  for (let idx = 0; idx < (response.actionableWatchouts?.length ?? 0); idx += 1) {
    const w = response.actionableWatchouts![idx];
    assertNoScoreOrBracketProse(`${w.title} ${w.detail}`, `actionableWatchouts[${idx}]`);
    assertUniqueStrings(w.evidenceOracleIds, `actionableWatchouts[${idx}].evidenceOracleIds`);
    for (const oid of w.evidenceOracleIds) {
      if (!validOracleIds.has(oid)) {
        throw new Error(
          `A-31@${A31_REVIEW_V3_VERSION} actionableWatchouts[${idx}] references foreign oracleId: ${oid}.`,
        );
      }
    }
  }

  for (const note of response.crossBranchNotes) {
    assertUniqueStrings(note.affectedItemIds, `crossBranchNote(${note.topic}).affectedItemIds`);
    for (const itemId of note.affectedItemIds) {
      if (!catalogById.has(itemId)) {
        throw new Error(
          `A-31@${A31_REVIEW_V3_VERSION} crossBranchNote references unknown itemId: ${itemId}.`,
        );
      }
    }
  }

  const sortedDecisions = [...response.decisions].sort((a, b) => a.itemId.localeCompare(b.itemId));
  const sortedPlanRevisions = [...response.planRevisions].sort((a, b) =>
    a.claimId.localeCompare(b.claimId),
  );
  const sortedPhaseRevisions =
    response.phaseRevisions && response.phaseRevisions.length > 0
      ? [...response.phaseRevisions].sort((a, b) => a.claimId.localeCompare(b.claimId))
      : undefined;
  const sortedSupplementalPaths =
    response.supplementalPaths && response.supplementalPaths.length > 0
      ? [...response.supplementalPaths].sort((a, b) => a.description.localeCompare(b.description))
      : undefined;
  const sortedWatchouts =
    response.actionableWatchouts && response.actionableWatchouts.length > 0
      ? [...response.actionableWatchouts].sort(
          (a, b) => a.title.localeCompare(b.title) || a.category.localeCompare(b.category),
        )
      : undefined;
  const sortedCrossBranchNotes = [...response.crossBranchNotes].sort(
    (a, b) =>
      a.topic.localeCompare(b.topic) ||
      a.severity.localeCompare(b.severity) ||
      a.finding.localeCompare(b.finding),
  );
  const accepted = sortedDecisions.filter((d) => d.verdict === "accepted").length;
  const rejected = sortedDecisions.filter((d) => d.verdict === "rejected").length;
  const unresolved = sortedDecisions.filter((d) => d.verdict === "unresolved").length;

  const auditHash = hash({
    requestPacketHash: requestPacket.requestPacketHash,
    catalogHash: catalog.catalogHash,
    provenance: pkg.provenance,
    decisions: sortedDecisions,
    planRevisions: sortedPlanRevisions,
    ...(sortedPhaseRevisions ? { phaseRevisions: sortedPhaseRevisions } : {}),
    ...(sortedSupplementalPaths ? { supplementalPaths: sortedSupplementalPaths } : {}),
    ...(response.deckPlaystyleSummary
      ? { deckPlaystyleSummary: response.deckPlaystyleSummary }
      : {}),
    ...(sortedWatchouts ? { actionableWatchouts: sortedWatchouts } : {}),
    crossBranchNotes: sortedCrossBranchNotes,
  });

  return onlineReviewResultV2Schema.parse({
    schemaVersion: "OnlineReviewResultV2@1",
    nodeVersion: A31_REVIEW_V3_VERSION,
    requestPacketHash: requestPacket.requestPacketHash,
    catalogHash: catalog.catalogHash,
    auditHash,
    provenance: pkg.provenance,
    catalog,
    decisions: sortedDecisions,
    planRevisions: sortedPlanRevisions,
    ...(sortedPhaseRevisions ? { phaseRevisions: sortedPhaseRevisions } : {}),
    ...(sortedSupplementalPaths ? { supplementalPaths: sortedSupplementalPaths } : {}),
    ...(response.deckPlaystyleSummary
      ? { deckPlaystyleSummary: response.deckPlaystyleSummary }
      : {}),
    ...(sortedWatchouts ? { actionableWatchouts: sortedWatchouts } : {}),
    crossBranchNotes: sortedCrossBranchNotes,
    summary: {
      totalItems: sortedDecisions.length,
      accepted,
      rejected,
      unresolved,
      planRevisionsCount:
        sortedPlanRevisions.length +
        (sortedPhaseRevisions?.length ?? 0) +
        (sortedSupplementalPaths?.length ?? 0),
    },
  });
}

export type A31ProviderExecutionResult = {
  reviewPackage: OnlineReviewPackageV2;
  reviewResult: OnlineReviewResultV2;
  refMap: A31RefMap;
  draftOutput: A31ModelDraftV2;
  providerResponse: Omit<ModelGenerateResponse<A31ModelDraftV2>, "output" | "rawOutput">;
};

/**
 * Direct `provider-api` execution adapter for A-31@3.5.0 using `ModelProvider`
 * (e.g. `OpenAICompatibleModelProvider` or `MockModelProvider`).
 * Strictly fail-fast: zero retries, zero markdown stripping, caller-owned provenance.
 */
export async function executeA31WithModelProvider(params: {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffV4;
  provider: ModelProvider;
  modelSnapshot: string;
  maximumOutputTokens?: number;
  timeoutMs?: number;
  reviewedAt?: string;
}): Promise<A31ProviderExecutionResult> {
  const { requestPacket, promptPacket, refMap, promptVersion, systemPrompt, outputSchemaHint } =
    buildA31CompactPromptPacket(params.basic, params.advanced);
  const commanderRefList = promptPacket.commanders
    .map((c) => `${c.cardRef} (${c.name})`)
    .join(", ");
  const fullSystemPrompt = [
    systemPrompt,
    `COMMANDER REQUIREMENT: This deck's commander(s) are: ${commanderRefList}. Any supplementalPath with commanderDependence "required" or "helps" MUST include a commander cardRef in evidenceCardRefs.`,
    "CONCISENESS & STRICT JSON: Return compact, single-object valid JSON (no markdown fences, no trailing text, no extra keys, NO provenance/schemaVersion/hashes). Keep each decision rationale crisp (1-2 sentences) so the full JSON fits comfortably within 3,000-4,000 tokens.",
    JSON.stringify(outputSchemaHint),
  ].join("\n\n");
  const response = await params.provider.generate<A31ModelDraftV2>({
    promptVersion,
    modelSnapshot: params.modelSnapshot,
    messages: [
      { role: "system", content: fullSystemPrompt },
      { role: "user", content: JSON.stringify(promptPacket) },
    ],
    outputSchema: a31ModelDraftV2Schema,
    maximumOutputTokens: params.maximumOutputTokens ?? 32_000,
    timeoutMs: params.timeoutMs ?? 300_000,
  });

  const provenance: A31ReviewProvenance = a31ReviewProvenanceSchema.parse({
    executionKind: "provider-api",
    reviewerId: response.providerRequestId,
    modelLabel: response.modelSnapshot,
    executionProof: false,
    productionPublished: false,
    reviewedAt: params.reviewedAt ?? new Date().toISOString(),
    providerRequestId: response.providerRequestId,
    tokenUsage: response.tokenUsage,
    durationMs: response.durationMs,
  });

  const reviewPackage = bindA31ModelDraftV2ToPackage({
    requestPacket,
    refMap,
    rawModelDraft: response.output,
    provenance,
  });
  const reviewResult = validateOnlineReviewV2(params.basic, params.advanced, reviewPackage);

  return {
    reviewPackage,
    reviewResult,
    refMap,
    draftOutput: response.output,
    providerResponse: {
      modelFamily: response.modelFamily,
      modelSnapshot: response.modelSnapshot,
      promptVersion: response.promptVersion,
      providerRequestId: response.providerRequestId,
      tokenUsage: response.tokenUsage,
      durationMs: response.durationMs,
    },
  };
}
