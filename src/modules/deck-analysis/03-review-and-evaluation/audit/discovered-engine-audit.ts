import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type { NodeManifest } from "@/lib/workflow/contracts";
import type { ModelGenerateResponse, ModelProvider } from "@/lib/workflow/model-provider-contracts";
import type { RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../01-basic-analysis/basic-v2";
import type { AdvancedAnalysisHandoffV6 } from "../../02-advanced-analysis/workflow-v2";
import {
  discoveredEngineKindSchema,
  engineOutletKindSchema,
  s25PrerequisiteCorrectionSchema,
  s25RuleReferenceSchema,
  s25ZoneSchema,
  type DiscoveredEnginePackage,
} from "../../02-advanced-analysis/engine-discovery/engine-discovery-v1";
import {
  a31ReviewRequestPacketSchema,
  actionableWatchoutCategorySchema,
  finalLedgerV2Schema,
  onlineReviewCatalogItemV2Schema,
  onlineReviewCatalogV2Schema,
  onlineReviewPackageV2Schema,
  onlineReviewResultV2Schema,
  type A31ReviewProvenance,
  type A31ReviewRequestPacket,
  type FinalLedgerV2,
  type OnlineReviewCatalogItemV2,
  type OnlineReviewCatalogV2,
  type OnlineReviewPackageV2,
  type OnlineReviewResultV2,
  type ReviewObligation,
} from "../contracts";
import {
  A31_RULES_AUDIT_CHECKLIST,
  buildOnlineReviewCatalogV2,
  validateOnlineReviewV2,
} from "./review-audit";
import { buildFinalLedgerV2 } from "./final-ledger-v2";

export const A31_REVIEW_V36_VERSION = "3.6.0" as const;
export const A31_BATCH_PROMPT_VERSION = "a31-batched-audit-v1@3.6.0" as const;
export const A32_LEDGER_V45_VERSION = "4.5.0" as const;

export const DISCOVERED_ENGINE_REQUIRED_OBLIGATIONS: readonly ReviewObligation[] = [
  "evidence-binding",
  "zone-resource-sanity",
  "cross-branch-consistency",
  "target-and-timing-legality",
  "payment-and-cap-verification",
  "outlet-and-rule-verification",
] as const;

export const A31_V36_RULES_AUDIT_CHECKLIST: readonly string[] = [
  ...A31_RULES_AUDIT_CHECKLIST,
  "CR 704.5j Legend Rule & Clone interactions: Copying a legendary creature causes a state-based action choosing one to keep and putting the rest into the graveyard (dies trigger fires, NOT sacrifice). Verify the exact clone card face and whether it copies legendaries or creates non-legendary copies.",
  "CR 614 Replacement Effects vs Triggers: Distinguish replacement effects ('instead', 'as ~ enters') from triggered abilities ('when', 'whenever', 'at').",
  "CR 702.2 Deathtouch & Ping Outlets: Verify whether a pinger (e.g. Kelsien) actually has deathtouch from a card in the package, whether untap triggers require a creature dying, whether legal opponent creature targets exist, and distinguish 'clears creatures (board-control)' from 'ends the game (game-end)'.",
  "CR 309 Dungeons & Once-Per-Turn Caps: Verify venture/dungeon triggers (e.g. Sefris's 'This ability triggers only once each turn') and exact re-entry/restart costs; never treat single-card recursion alone as an infinite loop.",
  "Library-Flip / Polymorph Target Pools: Verify exact count and identity of eligible targets in the deck, blink target legality, and failure branches when target pools are drawn or exiled.",
  "Correlation vs Provable Synergy: Distinguish provable rules synergy (e.g. top-deck placement + MV-checking ability) from mere statistical coincidence.",
];

export const A31_REVIEW_V36_MANIFEST: NodeManifest = {
  nodeId: "A-31",
  version: A31_REVIEW_V36_VERSION,
  kind: "semantic",
  responsibility:
    "Deterministically partition the complete OnlineReviewCatalogV2 (including S-25 discovered-engine packages with full dual-face Oracle texts) into budgeted batches with explicit cross-batch obligations, mechanically verify 1:1 coverage and obligation closure, and emit bound OnlineReviewResultV2@1.",
  inputSchema: "Module3AlignedInput@3",
  outputSchema: "OnlineReviewResultV2@1",
  dependencies: ["M3-INPUT"],
  cachePolicy: "request-packet-hash + batch-plan-hash + review-package-hash + node-version",
  timeoutMs: 120_000,
  failurePolicy: "abort-workflow",
  owner: "review-and-evaluation",
};

export const A31_REVIEW_V36_IMPORT_MANIFEST: NodeManifest = {
  ...A31_REVIEW_V36_MANIFEST,
  kind: "deterministic",
  responsibility:
    "Deterministically validate and bind explicitly supplied A-31@3.6.0 batched audit drafts/packages (Hydrogen subagent simulation fixtures or offline fixtures) against A31BatchPlan@1 with full obligation and cross-batch closure verification.",
};

export const A32_LEDGER_V45_MANIFEST: NodeManifest = {
  nodeId: "A-32",
  version: A32_LEDGER_V45_VERSION,
  kind: "deterministic",
  responsibility:
    "Deterministically adjudicate A-31@3.6.0 batched review results and S-25 discovered engines; admit only accepted engines with closed evidence, dependencies, and cross-batch obligations into FinalLedgerV2@1 without promoting rejected/unresolved claims or mutating historical Spellbook records.",
  inputSchema: "OnlineReviewResultV2@1 + AdvancedAnalysisHandoff@6",
  outputSchema: "FinalLedgerV2@1",
  dependencies: ["A-31"],
  cachePolicy: "audit-hash + advanced-handoff-hash + node-version",
  timeoutMs: 10_000,
  failurePolicy: "abort-workflow",
  owner: "review-and-evaluation",
};

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);
const text = z.string().trim().min(1);
const shortCardRefSchema = z
  .string()
  .trim()
  .regex(/^C?[1-9]\d*(?:\.(?:a|r)\d+)?$/)
  .transform((value) => {
    const base = value.split(".")[0]!;
    return base.startsWith("C") ? base : `C${base}`;
  });
const optionalNullish = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((v) => (v === null || v === "" ? undefined : v), schema.optional());
const defaultedArray = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((v) => (v === null || v === undefined ? [] : v), schema);
const nonNegInt = z.number().int().nonnegative();
const positiveInt = z.number().int().positive();

export const a31BatchBudgetSchema = z.strictObject({
  maxItemsPerBatch: positiveInt.max(20).default(8),
  maxEstimatedInputTokens: positiveInt.min(2000).max(64_000).default(16_000),
  maxObligationsPerBatch: positiveInt.min(4).max(120).default(48),
});
export type A31BatchBudget = z.infer<typeof a31BatchBudgetSchema>;

export const a31CrossBatchObligationSchema = z.strictObject({
  schemaVersion: z.literal("A31CrossBatchObligation@1"),
  obligationId: z.string().regex(/^xbatch:[a-f0-9]{12}$/),
  fromBatchId: text,
  toBatchId: text,
  sourceItemId: text,
  targetItemId: text,
  relationKind: z.enum([
    "dependency-edge",
    "shared-combo-route",
    "shared-card-conflict-check",
    "plan-vs-engine-consistency",
  ]),
  sharedOracleIds: z.array(text),
  description: text.max(600),
});
export type A31CrossBatchObligation = z.infer<typeof a31CrossBatchObligationSchema>;

export const a31PlannedBatchSchema = z.strictObject({
  batchId: text,
  batchIndex: nonNegInt,
  batchCategory: z.enum(["plan-core", "discovered-engines", "consistency-and-conflicts", "mixed"]),
  itemIds: z.array(text).min(1),
  referencedOracleIds: z.array(text).min(1),
  requiredObligationCount: positiveInt,
  estimatedInputTokens: positiveInt,
  assignedCrossBatchObligations: z.array(a31CrossBatchObligationSchema),
});
export type A31PlannedBatch = z.infer<typeof a31PlannedBatchSchema>;

export const a31BatchPlanSchema = z.strictObject({
  schemaVersion: z.literal("A31BatchPlan@1"),
  nodeVersion: z.literal(A31_REVIEW_V36_VERSION),
  requestPacketHash: sha256Schema,
  catalogHash: sha256Schema,
  budget: a31BatchBudgetSchema,
  batches: z.array(a31PlannedBatchSchema).min(1),
  crossBatchObligations: z.array(a31CrossBatchObligationSchema),
  batchPlanHash: sha256Schema,
});
export type A31BatchPlan = z.infer<typeof a31BatchPlanSchema>;

export const a31CrossBatchResolutionSchema = z.strictObject({
  obligationId: z.string().regex(/^xbatch:[a-f0-9]{12}$/),
  status: z.enum(["satisfied", "conflict", "unresolved"]),
  resolutionNote: text.max(800),
  evidenceCardRefs: z.array(shortCardRefSchema).min(1).max(16),
});
export type A31CrossBatchResolution = z.infer<typeof a31CrossBatchResolutionSchema>;

export const a31BatchModelDraftSchema = z.strictObject({
  batchId: text,
  decisions: z
    .array(
      z.strictObject({
        itemId: text,
        verdict: z.enum(["accepted", "rejected", "unresolved"]),
        fulfilledObligations: z.preprocess(
          (v) => (v === null || (Array.isArray(v) && v.length === 0) ? undefined : v),
          z
            .array(
              z.enum([
                "evidence-binding",
                "cross-branch-consistency",
                "zone-resource-sanity",
                "plan-alignment",
                "target-and-timing-legality",
                "payment-and-cap-verification",
                "outlet-and-rule-verification",
              ]),
            )
            .min(1)
            .optional(),
        ),
        rationale: text.max(1500),
        evidenceCardRefs: z.array(shortCardRefSchema).min(1).max(32),
        dependencyBlockers: defaultedArray(z.array(text)),
      }),
    )
    .min(1),
  crossBatchResolutions: defaultedArray(z.array(a31CrossBatchResolutionSchema)),
  planRevisions: defaultedArray(
    z.array(
      z.strictObject({
        claimId: text,
        adjustedDescription: optionalNullish(text.max(1200)),
        adjustedCommanderDependence: optionalNullish(
          z.enum(["required", "helps", "independent"]),
        ),
        adjustedTargetTurnWindow: optionalNullish(
          z
            .strictObject({
              earliestTurn: z.number().int().min(1).max(20),
              typicalTurn: z.number().int().min(1).max(20),
            })
            .refine((w) => w.earliestTurn <= w.typicalTurn, "earliestTurn must be <= typicalTurn."),
        ),
        adjustedManaThreshold: optionalNullish(z.number().int().min(0).max(30)),
        addedMechanismTags: optionalNullish(z.array(text).max(8)),
        linkedComboRouteIds: optionalNullish(z.array(text).max(8)),
        rationale: text.max(1200),
        evidenceCardRefs: z.array(shortCardRefSchema).min(1).max(20),
      }),
    ),
  ),
  phaseRevisions: defaultedArray(
    z.array(
      z.strictObject({
        claimId: text,
        adjustedDescription: text.max(1200),
        rationale: text.max(1200),
        evidenceCardRefs: z.array(shortCardRefSchema).min(1).max(20),
      }),
    ),
  ),
  supplementalPaths: defaultedArray(
    z
      .array(
        z.strictObject({
          description: text.max(1200),
          commanderDependence: z.enum(["required", "helps", "independent"]),
          requiredZones: z.array(text).max(8),
          actions: z.array(text.max(450)).min(1).max(8),
          interruptions: z.array(text.max(450)).min(1).max(6),
          recovery: text.max(600),
          targetTurnWindow: optionalNullish(
            z
              .strictObject({
                earliestTurn: z.number().int().min(1).max(20),
                typicalTurn: z.number().int().min(1).max(20),
              })
              .refine(
                (w) => w.earliestTurn <= w.typicalTurn,
                "earliestTurn must be <= typicalTurn.",
              ),
          ),
          manaThreshold: optionalNullish(z.number().int().min(0).max(30)),
          mechanismTags: optionalNullish(z.array(text).max(8)),
          keySlotCardRefs: z.array(shortCardRefSchema).min(1).max(4),
          linkedComboRouteIds: optionalNullish(z.array(text).max(8)),
          evidenceCardRefs: z.array(shortCardRefSchema).min(1).max(20),
          rationale: text.max(800),
        }),
      )
      .max(2),
  ),
  deckPlaystyleSummary: optionalNullish(text.max(1000)),
  actionableWatchouts: defaultedArray(
    z
      .array(
        z.strictObject({
          title: text.max(160),
          detail: text.max(800),
          category: actionableWatchoutCategorySchema,
          severity: z.enum(["info", "warning", "critical"]),
          evidenceCardRefs: z.array(shortCardRefSchema).min(1).max(16),
        }),
      )
      .max(4),
  ),
  crossBranchNotes: defaultedArray(
    z.array(
      z.strictObject({
        topic: text.max(200),
        finding: text.max(1500),
        affectedItemIds: z.array(text).min(1),
        severity: z.enum(["info", "warning", "critical"]),
      }),
    ),
  ),
});
export type A31BatchModelDraft = z.infer<typeof a31BatchModelDraftSchema>;

export const a31BatchResponsePackageSchema = z.strictObject({
  schemaVersion: z.literal("A31BatchResponsePackage@1"),
  batchPlanHash: sha256Schema,
  batchId: text,
  provenance: z.strictObject({
    executionKind: z.enum(["agent-simulated-review", "offline-fixture", "provider-api"]),
    reviewerId: text,
    modelLabel: text,
    executionProof: z.boolean().default(false),
    productionPublished: z.boolean().default(false),
    reviewedAt: z.string().datetime({ offset: true }),
    providerRequestId: text.optional(),
    tokenUsage: z
      .strictObject({
        input: nonNegInt,
        output: nonNegInt,
        reasoning: nonNegInt.optional(),
        cachedInput: nonNegInt.optional(),
      })
      .optional(),
    durationMs: z.number().nonnegative().optional(),
  }),
  rawResponseText: z.string().min(2).optional(),
  draft: a31BatchModelDraftSchema,
});
export type A31BatchResponsePackage = z.infer<typeof a31BatchResponsePackageSchema>;

export const a31BatchedReviewSubmissionSchema = z.strictObject({
  schemaVersion: z.literal("A31BatchedReviewSubmission@1"),
  requestPacketHash: sha256Schema,
  batchPlanHash: sha256Schema,
  batchPackages: z.array(a31BatchResponsePackageSchema).min(1),
});
export type A31BatchedReviewSubmission = z.infer<typeof a31BatchedReviewSubmissionSchema>;

export class A31BatchBudgetExceededError extends Error {
  readonly diagnostics: {
    itemId: string;
    estimatedTokens: number;
    maxEstimatedInputTokens: number;
    requiredObligationCount: number;
    maxObligationsPerBatch: number;
  };

  constructor(diagnostics: A31BatchBudgetExceededError["diagnostics"]) {
    super(
      `A-31@${A31_REVIEW_V36_VERSION} batch budget exceeded for item ${diagnostics.itemId}: ` +
        `estimatedTokens=${diagnostics.estimatedTokens}/${diagnostics.maxEstimatedInputTokens}, ` +
        `obligations=${diagnostics.requiredObligationCount}/${diagnostics.maxObligationsPerBatch}. ` +
        "Required obligations and full Oracle texts cannot be dropped to fit budget.",
    );
    this.name = "A31BatchBudgetExceededError";
    this.diagnostics = diagnostics;
  }
}

const FORBIDDEN_BATCH_KEYS = new Set([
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
  "baseScore",
  "winRate",
]);

const FORBIDDEN_BATCH_PROSE: ReadonlyArray<{ label: string; rx: RegExp }> = [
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

function assertNoForbiddenBatchFields(raw: unknown, path = "$"): void {
  if (raw === null || typeof raw !== "object") return;
  if (Array.isArray(raw)) {
    raw.forEach((v, idx) => assertNoForbiddenBatchFields(v, `${path}[${idx}]`));
    return;
  }
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (FORBIDDEN_BATCH_KEYS.has(k)) {
      throw new Error(
        `A-31@${A31_REVIEW_V36_VERSION} forbidden scoring/bracket key "${k}" at ${path}.${k}.`,
      );
    }
    assertNoForbiddenBatchFields(v, `${path}.${k}`);
  }
}

function assertNoForbiddenBatchProse(prose: string, label: string): void {
  for (const { label: patternLabel, rx } of FORBIDDEN_BATCH_PROSE) {
    if (rx.test(prose)) {
      throw new Error(
        `A-31@${A31_REVIEW_V36_VERSION} ${label} violates score/bracket boundary (${patternLabel}).`,
      );
    }
  }
}

function estimateTokens(value: unknown): number {
  const serialized = typeof value === "string" ? value : JSON.stringify(value);
  return Math.max(1, Math.ceil(serialized.length / 3.5));
}

function uniqueSorted(values: Iterable<string>): string[] {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}

/**
 * Build complete A-31@3.6.0 review catalog incorporating S-25 `discovered-engine` items.
 */
export function buildOnlineReviewCatalogV3(
  basic: BasicAnalysisHandoffV7,
  advanced: AdvancedAnalysisHandoffV6,
): OnlineReviewCatalogV2 {
  const baseCatalog = buildOnlineReviewCatalogV2(basic, advanced);
  const items: OnlineReviewCatalogItemV2[] = [...baseCatalog.items];

  const comboItemByCandidateId = new Map(
    items.filter((i) => i.kind === "combo-candidate").map((i) => [i.sourceId, i.itemId]),
  );
  const routeById = new Map(advanced.knownCombos.routeGroups.routes.map((r) => [r.routeId, r]));

  const sortedPackages = [...advanced.discoveredEngines.packages].sort((a, b) =>
    a.engineId.localeCompare(b.engineId),
  );

  for (const pkg of sortedPackages) {
    const dependsOn: string[] = [];
    for (const rid of pkg.relationToS23.linkedComboRouteIds) {
      const route = routeById.get(rid);
      if (!route) continue;
      for (const cid of route.candidateIds) {
        const depItemId = comboItemByCandidateId.get(cid);
        if (depItemId) dependsOn.push(depItemId);
      }
    }

    const summaryText = [
      `[${pkg.engineKind}] ${pkg.title}: ${pkg.summary}`,
      `Outlet=${pkg.outlet.kind} (requiresSeparateWinOutlet=${pkg.outlet.requiresSeparateWinOutlet});`,
      `Cap=${pkg.perTurnLimit.kind} (${pkg.perTurnLimit.detail});`,
      `Zones=[${pkg.resourcesAndZones.requiredZones.join(",")}];`,
      `Startup=[${pkg.startupConditions.slice(0, 3).join("; ")}].`,
      ...(pkg.slotGroups && pkg.slotGroups.length > 0
        ? [
            `SlotGroups=[${pkg.slotGroups.map((g) => `${g.slotLabel}(${g.mode}${g.mode === "any-one" ? `:${g.requiredDistinctCards}` : ""}:${g.oracleIds.length})`).join(", ")}].`,
          ]
        : []),
    ].join(" ");
    const truncatedSummary =
      summaryText.length <= 1480 ? summaryText : `${summaryText.slice(0, 1477)}...`;

    const statementHash = hash({
      engineId: pkg.engineId,
      engineKind: pkg.engineKind,
      title: pkg.title,
      memberOracleIds: [...pkg.memberOracleIds].sort(),
      causalSteps: pkg.causalSteps,
      payments: pkg.payments,
      perTurnLimit: pkg.perTurnLimit,
      outlet: pkg.outlet,
      startupConditions: pkg.startupConditions,
      sustainedConditions: pkg.sustainedConditions,
      relationToS23: pkg.relationToS23,
      evidenceBindings: pkg.evidenceBindings,
      ...(pkg.slotGroups ? { slotGroups: pkg.slotGroups } : {}),
      ...(pkg.prerequisiteCorrection ? { prerequisiteCorrection: pkg.prerequisiteCorrection } : {}),
    });

    const participatingOracleIds = uniqueSorted([
      ...pkg.memberOracleIds,
      ...pkg.evidenceBindings.map((e) => e.oracleId),
      ...(pkg.slotGroups?.flatMap((g) => g.oracleIds) ?? []),
      ...(pkg.prerequisiteCorrection?.missingSlotOracleIds ?? []),
    ]);

    const reviewQuestions: string[] = [
      `Verify exact dual-face Oracle text for all ${pkg.memberOracleIds.length} member(s) and confirm every causal step is rules-legal.`,
      `Verify target legality, priority/timing, mana/non-mana payments, per-turn caps (${pkg.perTurnLimit.kind}), and legend/replacement rules.`,
      `Verify outlet classification (${pkg.outlet.kind}, requiresSeparateWinOutlet=${pkg.outlet.requiresSeparateWinOutlet}) is not overstated.`,
    ];
    if (pkg.slotGroups && pkg.slotGroups.length > 0) {
      reviewQuestions.push(
        `Verify declared slotGroups (${pkg.slotGroups.map((g) => `${g.slotLabel}:${g.mode}`).join(", ")}): confirm every card in each any-one pool genuinely fulfills that functional slot.`,
      );
    }
    if (pkg.prerequisiteCorrection) {
      reviewQuestions.push(
        `Verify prerequisite correction on route ${pkg.prerequisiteCorrection.targetRouteId}: ${pkg.prerequisiteCorrection.missingRequirementKind} -> ${pkg.prerequisiteCorrection.correctedOutletKind}.`,
      );
    }

    items.push(
      onlineReviewCatalogItemV2Schema.parse({
        itemId: `review:discovered-engine:${pkg.engineId}`,
        kind: "discovered-engine",
        sourceNodeId: "S-25",
        sourceId: pkg.engineId,
        statementHash,
        summary: truncatedSummary,
        participatingOracleIds,
        dependsOnItemIds: uniqueSorted(dependsOn),
        priorVerdict: "candidate",
        requiredObligations: [...DISCOVERED_ENGINE_REQUIRED_OBLIGATIONS],
        reviewQuestions,
      }),
    );
  }

  const catalogBody = {
    schemaVersion: "OnlineReviewCatalogV2@1" as const,
    snapshotHash: basic.snapshot.contentHash,
    basicHandoffHash: hash(basic),
    advancedHandoffHash: hash(advanced),
    items,
    ...(baseCatalog.readOnlyComboSummary
      ? { readOnlyComboSummary: baseCatalog.readOnlyComboSummary }
      : {}),
    readOnlySynergySummary: baseCatalog.readOnlySynergySummary,
  };

  return onlineReviewCatalogV2Schema.parse({
    ...catalogBody,
    catalogHash: hash(catalogBody),
  });
}

/**
 * Build A-31@3.6.0 request packet (including discovered-engine items and expanded CR checklist).
 */
export function buildA31ReviewRequestPacketV36(
  basic: BasicAnalysisHandoffV7,
  advanced: AdvancedAnalysisHandoffV6,
): A31ReviewRequestPacket {
  const catalog = buildOnlineReviewCatalogV3(basic, advanced);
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
    nodeVersion: A31_REVIEW_V36_VERSION,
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
    rulesAuditChecklist: [...A31_V36_RULES_AUDIT_CHECKLIST],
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
 * Deterministically partition the A-31@3.6.0 catalog into budgeted batches and synthesize explicit
 * cross-batch obligations whenever related items land in different batches.
 * Fails fast with `A31BatchBudgetExceededError` if any single item + its full dual-face Oracle texts
 * + mandatory obligations exceeds budget — never drops obligations or truncates texts.
 */
export function planA31DeterministicBatches(params: {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffV6;
  requestPacket?: A31ReviewRequestPacket;
  budget?: Partial<A31BatchBudget>;
}): {
  requestPacket: A31ReviewRequestPacket;
  batchPlan: A31BatchPlan;
  cardRefToOracleId: Record<string, string>;
  oracleIdToCardRef: Record<string, string>;
} {
  const requestPacket =
    params.requestPacket ?? buildA31ReviewRequestPacketV36(params.basic, params.advanced);
  const budget = a31BatchBudgetSchema.parse(params.budget ?? {});
  const factByOracle = new Map(params.basic.cardFacts.map((f) => [f.oracleId, f]));
  const pkgByEngineId = new Map(
    params.advanced.discoveredEngines.packages.map((p) => [p.engineId, p]),
  );
  const routeById = new Map(
    params.advanced.knownCombos.routeGroups.routes.map((r) => [r.routeId, r]),
  );

  const sortedFacts = [...params.basic.cardFacts].sort(
    (a, b) =>
      a.zone.localeCompare(b.zone) ||
      a.name.localeCompare(b.name) ||
      a.oracleId.localeCompare(b.oracleId),
  );
  const cardRefToOracleId: Record<string, string> = {};
  const oracleIdToCardRef: Record<string, string> = {};
  sortedFacts.forEach((f, idx) => {
    const ref = `C${idx + 1}`;
    cardRefToOracleId[ref] = f.oracleId;
    oracleIdToCardRef[f.oracleId] = ref;
  });

  const commanderOracles = params.basic.snapshot.commanders.map((c) => c.oracleId);
  const baseOverheadTokens = estimateTokens({
    deckName: requestPacket.deckName,
    commanders: requestPacket.commanders,
    checklist: A31_V36_RULES_AUDIT_CHECKLIST,
  });

  const getItemOracleIds = (item: OnlineReviewCatalogItemV2): string[] => {
    const oracles = new Set<string>([...commanderOracles, ...item.participatingOracleIds]);
    if (item.kind === "discovered-engine") {
      const pkg = pkgByEngineId.get(item.sourceId);
      if (pkg) {
        for (const oid of pkg.memberOracleIds) oracles.add(oid);
        for (const ev of pkg.evidenceBindings) oracles.add(ev.oracleId);
        for (const rid of pkg.relationToS23.linkedComboRouteIds) {
          const route = routeById.get(rid);
          if (route) {
            for (const cid of route.components) oracles.add(cid);
          }
        }
      }
    }
    return uniqueSorted(oracles);
  };

  const estimateBatchTokens = (items: OnlineReviewCatalogItemV2[]): number => {
    const allOracles = new Set<string>(commanderOracles);
    for (const it of items) {
      for (const oid of getItemOracleIds(it)) allOracles.add(oid);
    }
    const cardPayload = [...allOracles].map((oid) => {
      const f = factByOracle.get(oid);
      if (!f) return { oid };
      return {
        name: f.name,
        mv: f.manaValue,
        faces: f.faces.map((fc) => ({ t: fc.typeLine, m: fc.manaCost, o: fc.oracleText })),
      };
    });
    const engineDetails = items
      .filter((i) => i.kind === "discovered-engine")
      .map((i) => pkgByEngineId.get(i.sourceId))
      .filter(Boolean);
    return (
      baseOverheadTokens +
      estimateTokens(items) +
      estimateTokens(cardPayload) +
      estimateTokens(engineDetails)
    );
  };

  // Partition deterministically by category: plan-core, discovered-engines, consistency-and-conflicts
  const planItems = requestPacket.catalog.items.filter(
    (i) => i.kind === "plan-phase" || i.kind === "plan-path",
  );
  const engineItems = requestPacket.catalog.items.filter((i) => i.kind === "discovered-engine");
  const otherItems = requestPacket.catalog.items.filter(
    (i) => i.kind !== "plan-phase" && i.kind !== "plan-path" && i.kind !== "discovered-engine",
  );

  const groupedInputs: Array<{
    category: A31PlannedBatch["batchCategory"];
    items: OnlineReviewCatalogItemV2[];
  }> = (
    [
      { category: "plan-core" as const, items: planItems },
      { category: "discovered-engines" as const, items: engineItems },
      { category: "consistency-and-conflicts" as const, items: otherItems },
    ] as Array<{ category: A31PlannedBatch["batchCategory"]; items: OnlineReviewCatalogItemV2[] }>
  ).filter((g) => g.items.length > 0);

  const rawBatches: Array<{
    category: A31PlannedBatch["batchCategory"];
    items: OnlineReviewCatalogItemV2[];
    estimatedTokens: number;
    obligationCount: number;
  }> = [];

  for (const group of groupedInputs) {
    let currentItems: OnlineReviewCatalogItemV2[] = [];
    for (const item of group.items) {
      const soloTokens = estimateBatchTokens([item]);
      const soloObligations = item.requiredObligations.length;
      if (
        soloTokens > budget.maxEstimatedInputTokens ||
        soloObligations > budget.maxObligationsPerBatch
      ) {
        throw new A31BatchBudgetExceededError({
          itemId: item.itemId,
          estimatedTokens: soloTokens,
          maxEstimatedInputTokens: budget.maxEstimatedInputTokens,
          requiredObligationCount: soloObligations,
          maxObligationsPerBatch: budget.maxObligationsPerBatch,
        });
      }

      const candidateItems = [...currentItems, item];
      const candidateTokens = estimateBatchTokens(candidateItems);
      const candidateObligations = candidateItems.reduce(
        (s, it) => s + it.requiredObligations.length,
        0,
      );

      if (
        currentItems.length > 0 &&
        (candidateItems.length > budget.maxItemsPerBatch ||
          candidateTokens > budget.maxEstimatedInputTokens ||
          candidateObligations > budget.maxObligationsPerBatch)
      ) {
        rawBatches.push({
          category: group.category,
          items: currentItems,
          estimatedTokens: estimateBatchTokens(currentItems),
          obligationCount: currentItems.reduce((s, it) => s + it.requiredObligations.length, 0),
        });
        currentItems = [item];
      } else {
        currentItems = candidateItems;
      }
    }
    if (currentItems.length > 0) {
      rawBatches.push({
        category: group.category,
        items: currentItems,
        estimatedTokens: estimateBatchTokens(currentItems),
        obligationCount: currentItems.reduce((s, it) => s + it.requiredObligations.length, 0),
      });
    }
  }

  // Assign deterministic batch IDs and index item -> batchIndex
  const itemBatchIndex = new Map<string, number>();
  const batchIds = rawBatches.map((b, idx) => `batch-${idx + 1}-${b.category}`);
  rawBatches.forEach((b, idx) => {
    for (const it of b.items) itemBatchIndex.set(it.itemId, idx);
  });

  // Synthesize explicit cross-batch obligations
  const crossBatchObligations: A31CrossBatchObligation[] = [];
  const seenObligKeys = new Set<string>();
  const allItems = requestPacket.catalog.items;
  const landOracles = new Set(
    params.basic.cardFacts
      .filter((f) => (f.faces[0]?.cardTypes ?? []).includes("Land"))
      .map((f) => f.oracleId),
  );

  const pushCrossBatch = (
    entry: Omit<A31CrossBatchObligation, "schemaVersion" | "obligationId">,
  ) => {
    const dedupKey = `${entry.fromBatchId}|${entry.toBatchId}|${entry.sourceItemId}|${entry.targetItemId}|${entry.relationKind}`;
    if (seenObligKeys.has(dedupKey)) return;
    seenObligKeys.add(dedupKey);
    const obligationId = `xbatch:${hash(dedupKey).slice(0, 12)}`;
    crossBatchObligations.push(
      a31CrossBatchObligationSchema.parse({
        schemaVersion: "A31CrossBatchObligation@1",
        obligationId,
        ...entry,
      }),
    );
  };

  for (const item of allItems) {
    const idxA = itemBatchIndex.get(item.itemId)!;
    // 1. Explicit dependency edges crossing batch boundaries
    for (const depId of item.dependsOnItemIds) {
      const idxB = itemBatchIndex.get(depId);
      if (idxB !== undefined && idxB !== idxA) {
        const earlier = Math.min(idxA, idxB);
        const later = Math.max(idxA, idxB);
        pushCrossBatch({
          fromBatchId: batchIds[earlier],
          toBatchId: batchIds[later],
          sourceItemId: depId,
          targetItemId: item.itemId,
          relationKind: "dependency-edge",
          sharedOracleIds: uniqueSorted(item.participatingOracleIds),
          description: `Item ${item.itemId} depends on ${depId} audited in ${batchIds[earlier]}; verify verdict consistency and dependency closure.`,
        });
      }
    }
  }

  // 2. Discovered-engine cross-batch consistency against plan-path, anti-synergy-cluster, candidate-loop, and other discovered-engines
  const nonLandSet = (ids: string[]) => new Set(ids.filter((id) => !landOracles.has(id)));
  for (let i = 0; i < allItems.length; i += 1) {
    for (let j = i + 1; j < allItems.length; j += 1) {
      const a = allItems[i];
      const b = allItems[j];
      const bIdxA = itemBatchIndex.get(a.itemId)!;
      const bIdxB = itemBatchIndex.get(b.itemId)!;
      if (bIdxA === bIdxB) continue;
      if (a.kind !== "discovered-engine" && b.kind !== "discovered-engine") continue;

      const setA = nonLandSet(a.participatingOracleIds);
      const setB = nonLandSet(b.participatingOracleIds);
      const shared = [...setA].filter((id) => setB.has(id)).sort();

      const earlier = Math.min(bIdxA, bIdxB);
      const later = Math.max(bIdxA, bIdxB);
      const earlierItem = bIdxA < bIdxB ? a : b;
      const laterItem = bIdxA < bIdxB ? b : a;

      if (shared.length >= 2 && (a.kind === "plan-path" || b.kind === "plan-path")) {
        pushCrossBatch({
          fromBatchId: batchIds[earlier],
          toBatchId: batchIds[later],
          sourceItemId: earlierItem.itemId,
          targetItemId: laterItem.itemId,
          relationKind: "plan-vs-engine-consistency",
          sharedOracleIds: shared,
          description: `Cross-check ${laterItem.itemId} against ${earlierItem.itemId} (${shared.length} shared nonland card(s)): confirm no contradictory rules verdict or duplicate payoff claim.`,
        });
      } else if (
        shared.length >= 1 &&
        (a.kind === "anti-synergy-cluster" ||
          b.kind === "anti-synergy-cluster" ||
          a.kind === "candidate-loop" ||
          b.kind === "candidate-loop")
      ) {
        pushCrossBatch({
          fromBatchId: batchIds[earlier],
          toBatchId: batchIds[later],
          sourceItemId: earlierItem.itemId,
          targetItemId: laterItem.itemId,
          relationKind: "shared-card-conflict-check",
          sharedOracleIds: shared,
          description: `Cross-check shared card(s) between ${earlierItem.itemId} and ${laterItem.itemId} to verify no anti-synergy self-lock or unverified-loop promotion.`,
        });
      } else if (
        shared.length >= 2 &&
        a.kind === "discovered-engine" &&
        b.kind === "discovered-engine"
      ) {
        pushCrossBatch({
          fromBatchId: batchIds[earlier],
          toBatchId: batchIds[later],
          sourceItemId: earlierItem.itemId,
          targetItemId: laterItem.itemId,
          relationKind: "shared-card-conflict-check",
          sharedOracleIds: shared,
          description: `Cross-check shared physical card(s) between discovered engines ${earlierItem.itemId} and ${laterItem.itemId} for resource competition or duplicate payoff.`,
        });
      }
    }
  }

  // Re-check per-batch obligation budget after assigning cross-batch obligations
  const plannedBatches: A31PlannedBatch[] = rawBatches.map((b, idx) => {
    const batchId = batchIds[idx];
    const assigned = crossBatchObligations.filter((o) => o.toBatchId === batchId);
    const totalObligations = b.obligationCount + assigned.length;
    if (totalObligations > budget.maxObligationsPerBatch) {
      throw new A31BatchBudgetExceededError({
        itemId: b.items[0].itemId,
        estimatedTokens: b.estimatedTokens,
        maxEstimatedInputTokens: budget.maxEstimatedInputTokens,
        requiredObligationCount: totalObligations,
        maxObligationsPerBatch: budget.maxObligationsPerBatch,
      });
    }
    const referencedOracleIds = uniqueSorted(b.items.flatMap((it) => getItemOracleIds(it)));
    return a31PlannedBatchSchema.parse({
      batchId,
      batchIndex: idx,
      batchCategory: b.category,
      itemIds: b.items.map((it) => it.itemId),
      referencedOracleIds,
      requiredObligationCount: totalObligations,
      estimatedInputTokens: b.estimatedTokens,
      assignedCrossBatchObligations: assigned,
    });
  });

  const planBody = {
    schemaVersion: "A31BatchPlan@1" as const,
    nodeVersion: A31_REVIEW_V36_VERSION,
    requestPacketHash: requestPacket.requestPacketHash,
    catalogHash: requestPacket.catalog.catalogHash,
    budget,
    batches: plannedBatches,
    crossBatchObligations,
  };

  const batchPlan = a31BatchPlanSchema.parse({
    ...planBody,
    batchPlanHash: hash(planBody),
  });

  return { requestPacket, batchPlan, cardRefToOracleId, oracleIdToCardRef };
}

/**
 * Build a self-contained batch prompt packet (`A31BatchPromptPacket@1`) with full dual-face Oracle texts
 * for EVERY participating card of EVERY item in that batch plus assigned cross-batch obligations.
 */
export function buildA31BatchPromptPacket(params: {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffV6;
  requestPacket: A31ReviewRequestPacket;
  batchPlan: A31BatchPlan;
  batchId: string;
  oracleIdToCardRef: Record<string, string>;
  priorBatchVerdicts?: Array<{
    itemId: string;
    verdict: "accepted" | "rejected" | "unresolved";
    rationale: string;
  }>;
}) {
  const batch = params.batchPlan.batches.find((b) => b.batchId === params.batchId);
  if (!batch) {
    throw new Error(`A-31@${A31_REVIEW_V36_VERSION} unknown batchId: ${params.batchId}.`);
  }

  const factByOracle = new Map(params.basic.cardFacts.map((f) => [f.oracleId, f]));
  const itemById = new Map(params.requestPacket.catalog.items.map((i) => [i.itemId, i]));
  const pkgByEngineId = new Map(
    params.advanced.discoveredEngines.packages.map((p) => [p.engineId, p]),
  );
  const requireRef = (oid: string) => {
    const ref = params.oracleIdToCardRef[oid];
    if (!ref) throw new Error(`A-31@${A31_REVIEW_V36_VERSION} missing cardRef for ${oid}.`);
    return ref;
  };

  const referencedCards = batch.referencedOracleIds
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
        faceIndex: face.faceIndex,
        name: face.name,
        typeLine: face.typeLine,
        ...(face.manaCost ? { manaCost: face.manaCost } : {}),
        oracleText: face.oracleText,
      })),
    }));

  const batchItems = batch.itemIds.map((id) => {
    const item = itemById.get(id)!;
    const enginePkg =
      item.kind === "discovered-engine" ? pkgByEngineId.get(item.sourceId) : undefined;
    return {
      itemId: item.itemId,
      kind: item.kind,
      sourceNodeId: item.sourceNodeId,
      summary: item.summary,
      cardRefs: item.participatingOracleIds.map(requireRef),
      dependsOnItemIds: item.dependsOnItemIds,
      priorVerdict: item.priorVerdict,
      requiredObligations: item.requiredObligations,
      ...(item.reviewQuestions ? { reviewQuestions: item.reviewQuestions } : {}),
      ...(enginePkg
        ? {
            discoveredEngineSpec: {
              engineId: enginePkg.engineId,
              title: enginePkg.title,
              engineKind: enginePkg.engineKind,
              memberCardRefs: enginePkg.memberOracleIds.map(requireRef),
              causalSteps: enginePkg.causalSteps.map((s) => ({
                stepOrder: s.stepOrder,
                actorCardRef: requireRef(s.actorOracleId),
                faceIndex: s.faceIndex,
                action: s.action,
                resourceDelta: s.resourceDelta,
                zoneTransition: s.zoneTransition,
                ...(s.ruleBasis ? { ruleBasis: s.ruleBasis } : {}),
              })),
              resourcesAndZones: enginePkg.resourcesAndZones,
              startupConditions: enginePkg.startupConditions,
              sustainedConditions: enginePkg.sustainedConditions,
              payments: enginePkg.payments,
              perTurnLimit: enginePkg.perTurnLimit,
              outlet: enginePkg.outlet,
              commanderDependence: enginePkg.commanderDependence,
              candidateTurnWindow: enginePkg.candidateTurnWindow,
              interruptionPoints: enginePkg.interruptionPoints,
              relationToS21: enginePkg.relationToS21,
              relationToS23: enginePkg.relationToS23,
              ruleReferences: enginePkg.ruleReferences,
              evidenceBindings: enginePkg.evidenceBindings.map((e) => ({
                cardRef: requireRef(e.oracleId),
                faceIndex: e.faceIndex,
                exactOracleExcerpt: e.exactOracleExcerpt,
                supportsClaim: e.supportsClaim,
              })),
              ...(enginePkg.prerequisiteCorrection
                ? {
                    prerequisiteCorrection: {
                      ...enginePkg.prerequisiteCorrection,
                      missingSlotCardRefs:
                        enginePkg.prerequisiteCorrection.missingSlotOracleIds.map(requireRef),
                    },
                  }
                : {}),
            },
          }
        : {}),
    };
  });

  const mainboardCreatures = params.basic.cardFacts
    .filter((f) => f.zone === "main" && (f.faces[0]?.cardTypes ?? []).includes("Creature"))
    .reduce((s, f) => s + f.quantity, 0);

  return {
    schemaVersion: "A31BatchPromptPacket@1" as const,
    promptVersion: A31_BATCH_PROMPT_VERSION,
    nodeVersion: A31_REVIEW_V36_VERSION,
    batchPlanHash: params.batchPlan.batchPlanHash,
    batchId: batch.batchId,
    batchIndex: batch.batchIndex,
    totalBatches: params.batchPlan.batches.length,
    deckName: params.requestPacket.deckName,
    commanders: params.requestPacket.commanders.map((c) => ({
      cardRef: requireRef(c.oracleId),
      name: c.name,
    })),
    mainboardCreatures,
    rulesAuditChecklist: [...A31_V36_RULES_AUDIT_CHECKLIST],
    items: batchItems,
    assignedCrossBatchObligations: batch.assignedCrossBatchObligations.map((o) => ({
      obligationId: o.obligationId,
      fromBatchId: o.fromBatchId,
      sourceItemId: o.sourceItemId,
      targetItemId: o.targetItemId,
      relationKind: o.relationKind,
      sharedCardRefs: o.sharedOracleIds.map(requireRef),
      description: o.description,
    })),
    ...(params.priorBatchVerdicts && params.priorBatchVerdicts.length > 0
      ? { priorBatchVerdicts: params.priorBatchVerdicts }
      : {}),
    referencedCards,
    readOnlyComboRoutes:
      params.requestPacket.catalog.readOnlyComboSummary?.routes.map((r) => ({
        routeId: r.routeId,
        componentCardRefs: r.componentOracleIds.map(requireRef),
        componentNames: r.componentNames,
        produces: r.produces.slice(0, 6),
        bracketTag: r.bracketTag,
        helperOnly: r.helperOnly,
      })) ?? [],
  };
}

/**
 * Mechanically verify all batch responses against `A31BatchPlan@1`, reject any missing item,
 * missing obligation, verdict conflict, forbidden score/Bracket field, or truncation, and merge
 * into bound `OnlineReviewPackageV2@1` + `OnlineReviewResultV2@1` (`nodeVersion: "3.6.0"`).
 */
export function bindAndMergeA31BatchedSubmission(params: {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffV6;
  submission: unknown;
  budget?: Partial<A31BatchBudget>;
}): {
  requestPacket: A31ReviewRequestPacket;
  batchPlan: A31BatchPlan;
  reviewPackage: OnlineReviewPackageV2;
  reviewResult: OnlineReviewResultV2;
  crossBatchResolutions: Array<
    A31CrossBatchResolution & { batchId: string; evidenceOracleIds: string[] }
  >;
} {
  assertNoForbiddenBatchFields(params.submission);
  const parsedSub = a31BatchedReviewSubmissionSchema.parse(params.submission);
  const { requestPacket, batchPlan, cardRefToOracleId } = planA31DeterministicBatches({
    basic: params.basic,
    advanced: params.advanced,
    budget: params.budget,
  });

  if (parsedSub.requestPacketHash !== requestPacket.requestPacketHash) {
    throw new Error(
      `A-31@${A31_REVIEW_V36_VERSION} batched submission requestPacketHash mismatch: expected ${requestPacket.requestPacketHash}, received ${parsedSub.requestPacketHash}.`,
    );
  }
  if (parsedSub.batchPlanHash !== batchPlan.batchPlanHash) {
    throw new Error(
      `A-31@${A31_REVIEW_V36_VERSION} batched submission batchPlanHash mismatch: expected ${batchPlan.batchPlanHash}, received ${parsedSub.batchPlanHash}.`,
    );
  }
  if (parsedSub.batchPackages.length !== batchPlan.batches.length) {
    throw new Error(
      `A-31@${A31_REVIEW_V36_VERSION} batch count mismatch: expected ${batchPlan.batches.length}, received ${parsedSub.batchPackages.length}.`,
    );
  }

  const factByOracle = new Map(params.basic.cardFacts.map((f) => [f.oracleId, f]));
  const itemById = new Map(requestPacket.catalog.items.map((i) => [i.itemId, i]));
  const resolveRef = (cardRef: string, ctx: string): string => {
    const oid = cardRefToOracleId[cardRef];
    if (!oid || !factByOracle.has(oid)) {
      throw new Error(`A-31@${A31_REVIEW_V36_VERSION} unknown cardRef "${cardRef}" in ${ctx}.`);
    }
    return oid;
  };

  const batchPkgById = new Map<string, A31BatchResponsePackage>();
  for (const pkg of parsedSub.batchPackages) {
    if (pkg.batchPlanHash !== batchPlan.batchPlanHash) {
      throw new Error(
        `A-31@${A31_REVIEW_V36_VERSION} batch ${pkg.batchId} batchPlanHash mismatch.`,
      );
    }
    if (pkg.draft.batchId !== pkg.batchId) {
      throw new Error(
        `A-31@${A31_REVIEW_V36_VERSION} batchId mismatch between envelope (${pkg.batchId}) and draft (${pkg.draft.batchId}).`,
      );
    }
    if (batchPkgById.has(pkg.batchId)) {
      throw new Error(`A-31@${A31_REVIEW_V36_VERSION} duplicate batch package for ${pkg.batchId}.`);
    }
    batchPkgById.set(pkg.batchId, pkg);
  }

  // Build plan alias lookup for planRevisions / phaseRevisions
  const planPathClaimByAlias = new Map<string, string>();
  const planPhaseClaimByAlias = new Map<string, string>();
  for (const item of requestPacket.catalog.items) {
    if (item.kind === "plan-path") {
      planPathClaimByAlias.set(item.sourceId, item.sourceId);
      planPathClaimByAlias.set(item.itemId, item.sourceId);
      const m = /^review:plan-path:(\d+):/.exec(item.itemId);
      if (m) planPathClaimByAlias.set(`review:plan-path:${m[1]}`, item.sourceId);
    } else if (item.kind === "plan-phase") {
      planPhaseClaimByAlias.set(item.sourceId, item.sourceId);
      planPhaseClaimByAlias.set(item.itemId, item.sourceId);
      const m = /^review:plan-phase:([a-z-]+)$/.exec(item.itemId);
      if (m) planPhaseClaimByAlias.set(m[1], item.sourceId);
    }
  }

  const mergedDecisions: OnlineReviewPackageV2["response"]["decisions"] = [];
  const seenItemDecisions = new Map<string, { verdict: string; batchId: string }>();
  const mergedCrossBatchResolutions: Array<
    A31CrossBatchResolution & { batchId: string; evidenceOracleIds: string[] }
  > = [];
  const seenObligationIds = new Set<string>();
  const mergedPlanRevisions: OnlineReviewPackageV2["response"]["planRevisions"] = [];
  const mergedPhaseRevisions: NonNullable<OnlineReviewPackageV2["response"]["phaseRevisions"]> = [];
  const mergedSupplementalPaths: NonNullable<
    OnlineReviewPackageV2["response"]["supplementalPaths"]
  > = [];
  const mergedWatchouts: NonNullable<OnlineReviewPackageV2["response"]["actionableWatchouts"]> = [];
  const mergedCrossBranchNotes: OnlineReviewPackageV2["response"]["crossBranchNotes"] = [];
  let deckPlaystyleSummary: string | undefined;

  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let hasTokenUsage = false;
  let totalDurationMs = 0;
  let hasDuration = false;

  const batchSummaryEntries: NonNullable<OnlineReviewResultV2["batchAuditSummary"]>["batches"] = [];

  for (const plannedBatch of batchPlan.batches) {
    const pkg = batchPkgById.get(plannedBatch.batchId);
    if (!pkg) {
      throw new Error(
        `A-31@${A31_REVIEW_V36_VERSION} missing batch response for planned batch ${plannedBatch.batchId}.`,
      );
    }

    const expectedItemSet = new Set(plannedBatch.itemIds);
    const seenInBatch = new Set<string>();

    for (const dec of pkg.draft.decisions) {
      assertNoForbiddenBatchProse(
        dec.rationale,
        `${plannedBatch.batchId}.decision(${dec.itemId}).rationale`,
      );
      if (!expectedItemSet.has(dec.itemId)) {
        const existing = seenItemDecisions.get(dec.itemId);
        if (existing && existing.verdict !== dec.verdict) {
          throw new Error(
            `A-31@${A31_REVIEW_V36_VERSION} verdict conflict across batches for ${dec.itemId}: ${existing.batchId}=${existing.verdict} vs ${plannedBatch.batchId}=${dec.verdict}.`,
          );
        }
        throw new Error(
          `A-31@${A31_REVIEW_V36_VERSION} batch ${plannedBatch.batchId} returned decision for item ${dec.itemId} outside its assigned scope.`,
        );
      }
      if (seenInBatch.has(dec.itemId)) {
        throw new Error(
          `A-31@${A31_REVIEW_V36_VERSION} duplicate decision for ${dec.itemId} inside ${plannedBatch.batchId}.`,
        );
      }
      seenInBatch.add(dec.itemId);
      seenItemDecisions.set(dec.itemId, { verdict: dec.verdict, batchId: plannedBatch.batchId });

      const catalogItem = itemById.get(dec.itemId)!;
      const fulfilled = dec.fulfilledObligations ?? [...catalogItem.requiredObligations];
      const fulfilledSet = new Set(fulfilled);
      for (const reqOb of catalogItem.requiredObligations) {
        if (!fulfilledSet.has(reqOb)) {
          throw new Error(
            `A-31@${A31_REVIEW_V36_VERSION} batch ${plannedBatch.batchId} item ${dec.itemId} missing required obligation ${reqOb}.`,
          );
        }
      }

      const evidenceOracleIds = uniqueSorted(
        dec.evidenceCardRefs.map((r, i) =>
          resolveRef(r, `${plannedBatch.batchId}.decision(${dec.itemId}).evidenceCardRefs[${i}]`),
        ),
      );
      mergedDecisions.push({
        itemId: dec.itemId,
        statementHash: catalogItem.statementHash,
        verdict: dec.verdict,
        fulfilledObligations: [...fulfilled],
        rationale: dec.rationale,
        evidenceOracleIds,
        dependencyBlockers: uniqueSorted(dec.dependencyBlockers),
      });
    }

    for (const expectedId of plannedBatch.itemIds) {
      if (!seenInBatch.has(expectedId)) {
        throw new Error(
          `A-31@${A31_REVIEW_V36_VERSION} batch ${plannedBatch.batchId} omitted mandatory catalog item ${expectedId}.`,
        );
      }
    }

    // Verify 1:1 coverage of assigned cross-batch obligations
    const expectedObligs = new Map(
      plannedBatch.assignedCrossBatchObligations.map((o) => [o.obligationId, o]),
    );
    const seenBatchObligs = new Set<string>();
    for (const res of pkg.draft.crossBatchResolutions) {
      assertNoForbiddenBatchProse(
        res.resolutionNote,
        `${plannedBatch.batchId}.crossBatch(${res.obligationId})`,
      );
      if (!expectedObligs.has(res.obligationId)) {
        throw new Error(
          `A-31@${A31_REVIEW_V36_VERSION} batch ${plannedBatch.batchId} reported unknown cross-batch obligation ${res.obligationId}.`,
        );
      }
      if (seenBatchObligs.has(res.obligationId)) {
        throw new Error(
          `A-31@${A31_REVIEW_V36_VERSION} duplicate cross-batch resolution ${res.obligationId}.`,
        );
      }
      seenBatchObligs.add(res.obligationId);
      seenObligationIds.add(res.obligationId);
      const evidenceOracleIds = uniqueSorted(
        res.evidenceCardRefs.map((r, i) =>
          resolveRef(r, `${plannedBatch.batchId}.crossBatch(${res.obligationId})[${i}]`),
        ),
      );
      mergedCrossBatchResolutions.push({
        ...res,
        batchId: plannedBatch.batchId,
        evidenceOracleIds,
      });
    }
    for (const reqOblig of plannedBatch.assignedCrossBatchObligations) {
      if (!seenBatchObligs.has(reqOblig.obligationId)) {
        throw new Error(
          `A-31@${A31_REVIEW_V36_VERSION} batch ${plannedBatch.batchId} omitted mandatory cross-batch obligation ${reqOblig.obligationId} (${reqOblig.sourceItemId} -> ${reqOblig.targetItemId}).`,
        );
      }
    }

    // Merge revisions, watchouts, playstyle summary, notes
    for (const rev of pkg.draft.planRevisions) {
      const resolvedClaimId = planPathClaimByAlias.get(rev.claimId);
      if (!resolvedClaimId) {
        throw new Error(
          `A-31@${A31_REVIEW_V36_VERSION} batch ${plannedBatch.batchId} planRevision targets unknown claimId ${rev.claimId}.`,
        );
      }
      assertNoForbiddenBatchProse(
        rev.rationale,
        `${plannedBatch.batchId}.planRevision(${rev.claimId})`,
      );
      if (rev.adjustedDescription)
        assertNoForbiddenBatchProse(
          rev.adjustedDescription,
          `${plannedBatch.batchId}.planRevision(${rev.claimId}).desc`,
        );
      const { evidenceCardRefs, addedMechanismTags, linkedComboRouteIds, ...rest } = rev;
      mergedPlanRevisions.push({
        ...rest,
        ...(addedMechanismTags ? { addedMechanismTags: uniqueSorted(addedMechanismTags) } : {}),
        ...(linkedComboRouteIds ? { linkedComboRouteIds: uniqueSorted(linkedComboRouteIds) } : {}),
        claimId: resolvedClaimId,
        evidenceOracleIds: uniqueSorted(
          evidenceCardRefs.map((r, i) =>
            resolveRef(r, `${plannedBatch.batchId}.planRevision[${i}]`),
          ),
        ),
      });
    }
    for (const pRev of pkg.draft.phaseRevisions) {
      const resolvedClaimId = planPhaseClaimByAlias.get(pRev.claimId);
      if (!resolvedClaimId) {
        throw new Error(
          `A-31@${A31_REVIEW_V36_VERSION} batch ${plannedBatch.batchId} phaseRevision targets unknown claimId ${pRev.claimId}.`,
        );
      }
      assertNoForbiddenBatchProse(
        pRev.adjustedDescription,
        `${plannedBatch.batchId}.phaseRevision(${pRev.claimId}).desc`,
      );
      assertNoForbiddenBatchProse(
        pRev.rationale,
        `${plannedBatch.batchId}.phaseRevision(${pRev.claimId}).rationale`,
      );
      const { evidenceCardRefs, ...rest } = pRev;
      mergedPhaseRevisions.push({
        ...rest,
        claimId: resolvedClaimId,
        evidenceOracleIds: uniqueSorted(
          evidenceCardRefs.map((r, i) =>
            resolveRef(r, `${plannedBatch.batchId}.phaseRevision[${i}]`),
          ),
        ),
      });
    }
    for (const sp of pkg.draft.supplementalPaths) {
      assertNoForbiddenBatchProse(sp.description, `${plannedBatch.batchId}.supplementalPath.desc`);
      assertNoForbiddenBatchProse(
        sp.rationale,
        `${plannedBatch.batchId}.supplementalPath.rationale`,
      );
      const {
        keySlotCardRefs,
        evidenceCardRefs,
        requiredZones,
        mechanismTags,
        linkedComboRouteIds,
        ...rest
      } = sp;
      mergedSupplementalPaths.push({
        ...rest,
        requiredZones: uniqueSorted(requiredZones),
        ...(mechanismTags ? { mechanismTags: uniqueSorted(mechanismTags) } : {}),
        ...(linkedComboRouteIds ? { linkedComboRouteIds: uniqueSorted(linkedComboRouteIds) } : {}),
        keySlotOracleIds: uniqueSorted(
          keySlotCardRefs.map((r, i) =>
            resolveRef(r, `${plannedBatch.batchId}.supplementalPath.keySlot[${i}]`),
          ),
        ),
        evidenceOracleIds: uniqueSorted(
          evidenceCardRefs.map((r, i) =>
            resolveRef(r, `${plannedBatch.batchId}.supplementalPath.ev[${i}]`),
          ),
        ),
      });
    }
    for (const w of pkg.draft.actionableWatchouts) {
      assertNoForbiddenBatchProse(`${w.title} ${w.detail}`, `${plannedBatch.batchId}.watchout`);
      const { evidenceCardRefs, ...rest } = w;
      mergedWatchouts.push({
        ...rest,
        evidenceOracleIds: uniqueSorted(
          evidenceCardRefs.map((r, i) => resolveRef(r, `${plannedBatch.batchId}.watchout[${i}]`)),
        ),
      });
    }
    for (const note of pkg.draft.crossBranchNotes) {
      assertNoForbiddenBatchProse(
        `${note.topic} ${note.finding}`,
        `${plannedBatch.batchId}.crossBranchNote`,
      );
      mergedCrossBranchNotes.push({
        ...note,
        affectedItemIds: uniqueSorted(note.affectedItemIds),
      });
    }
    if (pkg.draft.deckPlaystyleSummary && !deckPlaystyleSummary) {
      assertNoForbiddenBatchProse(
        pkg.draft.deckPlaystyleSummary,
        `${plannedBatch.batchId}.deckPlaystyleSummary`,
      );
      deckPlaystyleSummary = pkg.draft.deckPlaystyleSummary;
    }

    if (pkg.provenance.tokenUsage) {
      hasTokenUsage = true;
      totalInputTokens += pkg.provenance.tokenUsage.input;
      totalOutputTokens += pkg.provenance.tokenUsage.output;
    }
    if (pkg.provenance.durationMs !== undefined) {
      hasDuration = true;
      totalDurationMs += pkg.provenance.durationMs;
    }

    const rawText = pkg.rawResponseText ?? JSON.stringify(pkg.draft);
    batchSummaryEntries.push({
      batchId: plannedBatch.batchId,
      itemIds: [...plannedBatch.itemIds],
      estimatedInputTokens: plannedBatch.estimatedInputTokens,
      rawResponseSha256: hash(rawText),
      modelLabel: pkg.provenance.modelLabel,
      ...(pkg.provenance.tokenUsage ? { tokenUsage: pkg.provenance.tokenUsage } : {}),
      ...(pkg.provenance.durationMs !== undefined ? { durationMs: pkg.provenance.durationMs } : {}),
    });
  }

  // Verify ALL cross-batch obligations across the entire plan were resolved
  for (const ob of batchPlan.crossBatchObligations) {
    if (!seenObligationIds.has(ob.obligationId)) {
      throw new Error(
        `A-31@${A31_REVIEW_V36_VERSION} unaddressed cross-batch obligation ${ob.obligationId}.`,
      );
    }
  }

  // Record cross-batch conflict/unresolved findings into crossBranchNotes so A-32 can mechanically inspect them
  for (const res of mergedCrossBatchResolutions) {
    const ob = batchPlan.crossBatchObligations.find((o) => o.obligationId === res.obligationId)!;
    if (res.status !== "satisfied") {
      mergedCrossBranchNotes.push({
        topic: `cross-batch-obligation:${res.obligationId}:${res.status}`,
        finding: `[${ob.relationKind}] ${res.resolutionNote}`,
        affectedItemIds: [ob.sourceItemId, ob.targetItemId],
        severity: res.status === "conflict" ? "critical" : "warning",
      });
    }
  }

  const firstProv = parsedSub.batchPackages[0].provenance;
  const mergedProvenance: A31ReviewProvenance = {
    executionKind: firstProv.executionKind,
    reviewerId: firstProv.reviewerId,
    modelLabel: firstProv.modelLabel,
    executionProof: parsedSub.batchPackages.every((b) => b.provenance.executionProof),
    productionPublished: false,
    reviewedAt: firstProv.reviewedAt,
    ...(hasTokenUsage
      ? { tokenUsage: { input: totalInputTokens, output: totalOutputTokens } }
      : {}),
    ...(hasDuration ? { durationMs: totalDurationMs } : {}),
  };

  const reviewPackage = onlineReviewPackageV2Schema.parse({
    schemaVersion: "OnlineReviewPackageV2@1",
    provenance: mergedProvenance,
    response: {
      schemaVersion: "A31ReviewResponseV2@1",
      requestPacketHash: requestPacket.requestPacketHash,
      catalogHash: requestPacket.catalog.catalogHash,
      decisions: mergedDecisions,
      planRevisions: mergedPlanRevisions,
      ...(mergedPhaseRevisions.length > 0 ? { phaseRevisions: mergedPhaseRevisions } : {}),
      ...(mergedSupplementalPaths.length > 0
        ? { supplementalPaths: mergedSupplementalPaths.slice(0, 2) }
        : {}),
      ...(deckPlaystyleSummary ? { deckPlaystyleSummary } : {}),
      ...(mergedWatchouts.length > 0 ? { actionableWatchouts: mergedWatchouts.slice(0, 4) } : {}),
      crossBranchNotes: mergedCrossBranchNotes,
    },
  });

  // Run standard V2 validation against the V36 request packet (validates 1:1 coverage, obligations, no promotion, oracle domain)
  const baseValidated = validateOnlineReviewV2(
    params.basic,
    params.advanced,
    reviewPackage,
    requestPacket,
  );

  const reviewResult = onlineReviewResultV2Schema.parse({
    ...baseValidated,
    nodeVersion: A31_REVIEW_V36_VERSION,
    batchAuditSummary: {
      schemaVersion: "A31BatchAuditSummary@1",
      batchPlanHash: batchPlan.batchPlanHash,
      batchCount: batchPlan.batches.length,
      crossBatchObligationsTotal: batchPlan.crossBatchObligations.length,
      crossBatchObligationsFulfilled: mergedCrossBatchResolutions.filter(
        (r) => r.status === "satisfied",
      ).length,
      crossBatchObligationsConflicted: mergedCrossBatchResolutions.filter(
        (r) => r.status === "conflict",
      ).length,
      crossBatchObligationsUnresolved: mergedCrossBatchResolutions.filter(
        (r) => r.status === "unresolved",
      ).length,
      crossBatchResolutions: mergedCrossBatchResolutions.map((r) => {
        const ob = batchPlan.crossBatchObligations.find((o) => o.obligationId === r.obligationId)!;
        return {
          obligationId: r.obligationId,
          sourceItemId: ob.sourceItemId,
          targetItemId: ob.targetItemId,
          relationKind: ob.relationKind,
          status: r.status,
          resolutionNote: r.resolutionNote,
        };
      }),
      batches: batchSummaryEntries,
    },
  });

  return {
    requestPacket,
    batchPlan,
    reviewPackage,
    reviewResult,
    crossBatchResolutions: mergedCrossBatchResolutions,
  };
}

export const A31_BATCH_MODEL_DRAFT_SCHEMA_HINT = {
  batchId: "exact promptPacket.batchId string",
  decisions: [
    {
      itemId: "exact promptPacket.items[].itemId (1:1 coverage, ONLY items from this batch)",
      verdict: "accepted | rejected | unresolved (NEVER accepted_with_revision)",
      fulfilledObligations: [
        "copy ALL strings from this item's requiredObligations after verifying each one",
      ],
      rationale:
        "1-3 concise rules-grounded sentences (<=1200 chars; exact English card names, NEVER C# codes)",
      evidenceCardRefs: ["C1", "C14"],
      dependencyBlockers: [
        "ONLY exact catalog itemIds that block this item; MUST be [] when verdict is accepted; NEVER prose",
      ],
    },
  ],
  crossBatchResolutions: [
    {
      obligationId:
        "exact promptPacket.assignedCrossBatchObligations[].obligationId (1:1 coverage; [] if none assigned)",
      status: "satisfied | conflict | unresolved",
      resolutionNote:
        "1-2 concise sentences (<=700 chars; exact English card names, NEVER C# codes)",
      evidenceCardRefs: ["C1"],
    },
  ],
  planRevisions: [
    {
      claimId:
        "exact review:plan-path:... itemId FROM THIS BATCH ONLY (at most 1 per claimId; [] if this batch has no plan-path items)",
      adjustedDescription: "optional concise corrected description (<=1000 chars)",
      linkedComboRouteIds: ["optional valid routeId from readOnlyComboRoutes"],
      rationale: "1-2 concise sentences explaining the revision (<=1000 chars)",
      evidenceCardRefs: ["C1"],
    },
  ],
  phaseRevisions: [
    {
      claimId:
        "exact review:plan-phase:... itemId FROM THIS BATCH ONLY (at most 1 per claimId; [] if this batch has no plan-phase items)",
      adjustedDescription: "concise corrected phase summary (<=1000 chars)",
      rationale: "1-2 concise sentences explaining the revision (<=1000 chars)",
      evidenceCardRefs: ["C1"],
    },
  ],
  supplementalPaths: [],
  deckPlaystyleSummary:
    "ONLY include in batchIndex === 0 (omit in later batches): 3-4 crisp English sentences describing true strategy, engine tension, and win pace (ZERO power scores or Bracket numbers).",
  actionableWatchouts: [
    {
      title: "short watchout headline (<=140 chars)",
      detail:
        "1-2 concise sentences grounded in exact deck cards (<=700 chars; exact card names, NEVER C# codes)",
      category:
        "consistency | resilience | mana-tempo | synergy-trap | combo-risk | commander-reliance",
      severity: "info | warning | critical",
      evidenceCardRefs: ["C1"],
    },
  ],
  crossBranchNotes: [
    {
      topic: "short topic (<=160 chars)",
      finding: "concise rules/consistency note (<=1200 chars; exact card names, NEVER C# codes)",
      affectedItemIds: [
        "ONLY valid itemIds from promptPacket.items, priorBatchVerdicts, or assignedCrossBatchObligations",
      ],
      severity: "info | warning | critical",
    },
  ],
} as const;

export const A31_BATCH_MODEL_DRAFT_SYSTEM_PROMPT = [
  "You are the independent rules auditor (A-31@3.6.0) auditing ONE deterministic batch of a Commander deck analysis catalog.",
  "Verify EVERY item in promptPacket.items 1:1 against exact dual-face Oracle texts in referencedCards and rulesAuditChecklist.",
  "Address EVERY obligation in promptPacket.assignedCrossBatchObligations 1:1 inside crossBatchResolutions (pass [] if assignedCrossBatchObligations is empty).",
  "STRICT RULES & BOUNDARIES:",
  "- NEVER output power scores, point estimates, numeric ratings, or Commander Bracket numbers anywhere (e.g. NEVER write 'Bracket 3' or 'Power 7.5').",
  '- verdict MUST be strictly one of: "accepted", "rejected", or "unresolved". NEVER invent values like "accepted_with_revision".',
  '- Surgical revisions over wholesale rejection: if a plan-phase or plan-path core line is valid with minor inaccuracies, set verdict="accepted" and put the surgical correction in phaseRevisions / planRevisions (ONLY for plan-phase / plan-path items inside THIS batch; leave planRevisions=[] and phaseRevisions=[] in batches that have no plan items).',
  '- For discovered-engine items (item.kind === "discovered-engine", including combo-prerequisite-correction, commander-core-engine, hidden-combo-line, deck-architecture-exploit): audit ALL 6 requiredObligations rigorously against exact Oracle text (target legality, basic vs nonbasic land wording, summoning sickness on blink/reanimation, once-per-turn caps, payment costs, outlet win vs board-control). Set verdict="accepted" whenever the engine\'s rules mechanics, costs, target legality, and outlet classification verify accurately against Oracle text — do NOT mark a rules-valid discovered-engine "unresolved" solely because it requires a separate win outlet or because candidateTurnWindow needs probabilistic verification (downstream D-14 computes reachability/turns). Reject or mark unresolved ONLY when the core rules claim, target legality, or arithmetic genuinely fails.',
  '- NEVER promote an unverified S-21 candidate-loop item (strictly item.kind === "candidate-loop" ONLY) to accepted (candidate-loop items MUST be "unresolved" or "rejected").',
  '- dependencyBlockers MUST contain ONLY exact catalog itemIds (NEVER free-text prose) and MUST be [] whenever verdict === "accepted".',
  "- Emit deckPlaystyleSummary ONLY when promptPacket.batchIndex === 0 (omit the key in later batches). Emit 2-3 actionableWatchouts in batchIndex === 0 (0-1 in later batches only for critical newly discovered traps).",
  '- Cite cards by short cardRef ("C1", "C14") ONLY inside evidenceCardRefs / keySlotCardRefs arrays using cardRefs from referencedCards. In ALL human-readable prose fields (rationale, resolutionNote, adjustedDescription, deckPlaystyleSummary, actionableWatchouts, crossBranchNotes), ALWAYS write exact English card names and NEVER write raw short refs like "C14" or "(C14)".',
  "STRICT JSON CONTRACT:",
  "- Return ONE compact, single-line valid JSON object conforming strictly to A31BatchModelDraft (no markdown fences, no trailing text, no extra keys).",
  "- ALLOWED top-level keys ONLY: batchId, decisions, crossBatchResolutions, planRevisions, phaseRevisions, supplementalPaths, deckPlaystyleSummary (batchIndex 0 only), actionableWatchouts, crossBranchNotes.",
  "- FORBIDDEN top-level keys: schemaVersion, nodeVersion, batchIndex, batchPlanHash, items, itemVerdicts, provenance.",
  "- Keep every rationale, resolutionNote, and finding crisp (1-3 concise sentences) so the entire JSON fits comfortably within 3,000-5,000 tokens.",
].join("\n");

/**
 * Optional provider-api executor for A-31@3.6.0 batched review.
 * Strictly fail-fast: zero automatic retry, zero provider switching, zero obligation dropping.
 */
export async function executeA31BatchedWithModelProvider(params: {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffV6;
  provider: ModelProvider;
  modelSnapshot: string;
  budget?: Partial<A31BatchBudget>;
  maximumOutputTokens?: number;
  timeoutMs?: number;
  reasoningEffort?: import("@/lib/workflow/model-provider-contracts").ModelReasoningEffort;
  cachedBatches?: A31BatchResponsePackage[];
  onBatchComplete?: (info: {
    batchIndex: number;
    totalBatches: number;
    batchId: string;
    batchPlanHash: string;
    requestPacketHash: string;
    resumed: boolean;
    pkg: A31BatchResponsePackage;
  }) => void;
}): Promise<{
  requestPacket: A31ReviewRequestPacket;
  batchPlan: A31BatchPlan;
  submission: A31BatchedReviewSubmission;
  reviewPackage: OnlineReviewPackageV2;
  reviewResult: OnlineReviewResultV2;
  modelResponses: Array<ModelGenerateResponse<A31BatchModelDraft>>;
}> {
  const { requestPacket, batchPlan, oracleIdToCardRef } = planA31DeterministicBatches({
    basic: params.basic,
    advanced: params.advanced,
    budget: params.budget,
  });

  const cachedByBatchId = new Map<string, A31BatchResponsePackage>();
  for (const cached of params.cachedBatches ?? []) {
    if (cached.batchPlanHash === batchPlan.batchPlanHash) {
      cachedByBatchId.set(cached.batchId, cached);
    }
  }

  const batchPackages: A31BatchResponsePackage[] = [];
  const priorBatchVerdicts: Array<{
    itemId: string;
    verdict: "accepted" | "rejected" | "unresolved";
    rationale: string;
  }> = [];
  const modelResponses: Array<ModelGenerateResponse<A31BatchModelDraft>> = [];

  for (const plannedBatch of batchPlan.batches) {
    const cachedPkg = cachedByBatchId.get(plannedBatch.batchId);
    if (cachedPkg) {
      const validatedDraft = a31BatchModelDraftSchema.parse(cachedPkg.draft);
      for (const d of validatedDraft.decisions) {
        priorBatchVerdicts.push({
          itemId: d.itemId,
          verdict: d.verdict,
          rationale: d.rationale.slice(0, 260),
        });
      }
      batchPackages.push(cachedPkg);
      params.onBatchComplete?.({
        batchIndex: plannedBatch.batchIndex,
        totalBatches: batchPlan.batches.length,
        batchId: plannedBatch.batchId,
        batchPlanHash: batchPlan.batchPlanHash,
        requestPacketHash: requestPacket.requestPacketHash,
        resumed: true,
        pkg: cachedPkg,
      });
      continue;
    }

    const promptPacket = buildA31BatchPromptPacket({
      basic: params.basic,
      advanced: params.advanced,
      requestPacket,
      batchPlan,
      batchId: plannedBatch.batchId,
      oracleIdToCardRef,
      priorBatchVerdicts,
    });

    const userContent = [
      `A31BatchPromptPacket@1:\n${JSON.stringify(promptPacket)}`,
      `Required output JSON shape (A31BatchModelDraft, strict keys ONLY, compact single-line JSON):\n${JSON.stringify(A31_BATCH_MODEL_DRAFT_SCHEMA_HINT)}`,
    ].join("\n\n");

    const response = await params.provider.generate<A31BatchModelDraft>({
      promptVersion: A31_BATCH_PROMPT_VERSION,
      modelSnapshot: params.modelSnapshot,
      messages: [
        { role: "system", content: A31_BATCH_MODEL_DRAFT_SYSTEM_PROMPT },
        { role: "user", content: userContent },
      ],
      outputSchema: a31BatchModelDraftSchema,
      maximumOutputTokens: params.maximumOutputTokens ?? 16_000,
      timeoutMs: params.timeoutMs ?? 90_000,
      ...(params.reasoningEffort !== undefined ? { reasoningEffort: params.reasoningEffort } : {}),
    });
    modelResponses.push(response);

    const validatedDraft = a31BatchModelDraftSchema.parse(response.output);
    for (const d of validatedDraft.decisions) {
      priorBatchVerdicts.push({
        itemId: d.itemId,
        verdict: d.verdict,
        rationale: d.rationale.slice(0, 260),
      });
    }

    const rawText =
      typeof response.rawOutput === "string"
        ? response.rawOutput
        : JSON.stringify(response.rawOutput ?? response.output);

    const batchPkg: A31BatchResponsePackage = {
      schemaVersion: "A31BatchResponsePackage@1",
      batchPlanHash: batchPlan.batchPlanHash,
      batchId: plannedBatch.batchId,
      provenance: {
        executionKind: "provider-api",
        reviewerId: `provider:${params.provider.modelFamily}`,
        modelLabel: response.modelSnapshot,
        executionProof: true,
        productionPublished: false,
        reviewedAt: new Date().toISOString(),
        providerRequestId: response.providerRequestId,
        tokenUsage: response.tokenUsage,
        durationMs: response.durationMs,
      },
      rawResponseText: rawText,
      draft: validatedDraft,
    };
    batchPackages.push(batchPkg);
    params.onBatchComplete?.({
      batchIndex: plannedBatch.batchIndex,
      totalBatches: batchPlan.batches.length,
      batchId: plannedBatch.batchId,
      batchPlanHash: batchPlan.batchPlanHash,
      requestPacketHash: requestPacket.requestPacketHash,
      resumed: false,
      pkg: batchPkg,
    });
  }

  const submission: A31BatchedReviewSubmission = {
    schemaVersion: "A31BatchedReviewSubmission@1",
    requestPacketHash: requestPacket.requestPacketHash,
    batchPlanHash: batchPlan.batchPlanHash,
    batchPackages,
  };
  const merged = bindAndMergeA31BatchedSubmission({
    basic: params.basic,
    advanced: params.advanced,
    budget: params.budget,
    submission,
  });

  return {
    requestPacket: merged.requestPacket,
    batchPlan: merged.batchPlan,
    submission,
    reviewPackage: merged.reviewPackage,
    reviewResult: merged.reviewResult,
    modelResponses,
  };
}

/**
 * A-32@4.5.0 deterministic adjudication with strict discovered-engine closure:
 * - Only engines with `finalVerdict === "accepted"`, zero dependency blockers, all 6 required obligations,
 *   all touching cross-batch obligations satisfied (zero conflict/unresolved), and complete evidence bindings
 *   enter `acceptedDiscoveredEngines`.
 * - Accepted `hidden-combo-line` / `deck-architecture-exploit` engines are projected into `finalPlan.paths`
 *   with `source: "s25-discovered-engine"` so D-14 computes reachability deterministically.
 * - Accepted `combo-prerequisite-correction` engines write into `comboPrerequisiteCorrections` bound strictly
 *   to the current snapshot evaluation (never mutating historical Spellbook source).
 * - Rejected, unresolved, conflicted, or unclosed engines NEVER become positive mechanisms.
 */
export function buildFinalLedgerV3(
  advanced: AdvancedAnalysisHandoffV6,
  review: OnlineReviewResultV2,
): FinalLedgerV2 {
  const baseLedger = buildFinalLedgerV2(advanced, review);

  const pkgByEngineId = new Map<string, DiscoveredEnginePackage>(
    advanced.discoveredEngines.packages.map((p) => [p.engineId, p]),
  );
  const decisionByItemId = new Map(review.decisions.map((d) => [d.itemId, d]));
  const crossBatchResolutions = review.batchAuditSummary?.crossBatchResolutions ?? [];

  const acceptedDiscoveredEngines: NonNullable<FinalLedgerV2["acceptedDiscoveredEngines"]> = [];
  const discoveredEngineAuditTrail: NonNullable<FinalLedgerV2["discoveredEngineAuditTrail"]> = [];
  const comboPrerequisiteCorrections: NonNullable<FinalLedgerV2["comboPrerequisiteCorrections"]> =
    [];
  const projectedPaths = [...baseLedger.finalPlan.paths];
  const updatedEntries = [...baseLedger.entries];
  const acceptedSet = new Set(baseLedger.acceptedItemIds);
  const rejectedSet = new Set(baseLedger.rejectedItemIds);
  const unresolvedSet = new Set(baseLedger.unresolvedItemIds);

  for (let idx = 0; idx < updatedEntries.length; idx += 1) {
    const entry = updatedEntries[idx];
    if (entry.kind !== "discovered-engine") continue;

    const pkg = pkgByEngineId.get(entry.sourceId);
    const decision = decisionByItemId.get(entry.itemId);
    if (!pkg || !decision) {
      throw new Error(
        `A-32@${A32_LEDGER_V45_VERSION} discovered-engine item ${entry.itemId} missing S-25 package or A-31 decision.`,
      );
    }

    const unclosedObligations: string[] = [];
    const fulfilledSet = new Set(decision.fulfilledObligations);
    for (const reqOb of DISCOVERED_ENGINE_REQUIRED_OBLIGATIONS) {
      if (!fulfilledSet.has(reqOb)) unclosedObligations.push(`missing-obligation:${reqOb}`);
    }

    // Check cross-batch obligations touching this item
    const touchingCrossBatch = crossBatchResolutions.filter(
      (r) => r.sourceItemId === entry.itemId || r.targetItemId === entry.itemId,
    );
    let hasCrossBatchConflict = false;
    for (const cb of touchingCrossBatch) {
      if (cb.status !== "satisfied") {
        unclosedObligations.push(`cross-batch:${cb.obligationId}:${cb.status}`);
        if (cb.status === "conflict") hasCrossBatchConflict = true;
      }
    }

    // Verify evidence covers at least 2 member cards of the engine
    const memberSet = new Set(pkg.memberOracleIds);
    const coveredMembers = decision.evidenceOracleIds.filter((oid) => memberSet.has(oid));
    if (coveredMembers.length < 2) {
      unclosedObligations.push(`insufficient-member-evidence:${coveredMembers.length}/2`);
    }

    let effectiveFinalVerdict = entry.finalVerdict;
    if (effectiveFinalVerdict === "accepted" && unclosedObligations.length > 0) {
      effectiveFinalVerdict = hasCrossBatchConflict ? "rejected" : "unresolved";
      updatedEntries[idx] = {
        ...entry,
        finalVerdict: effectiveFinalVerdict,
        dependencyBlocked: true,
        rationale: `${entry.rationale} [A-32 closure gate blocked acceptance: ${unclosedObligations.join(", ")}]`,
      };
      acceptedSet.delete(entry.itemId);
      if (effectiveFinalVerdict === "rejected") rejectedSet.add(entry.itemId);
      else unresolvedSet.add(entry.itemId);
    }

    discoveredEngineAuditTrail.push({
      engineId: pkg.engineId,
      itemId: entry.itemId,
      engineKind: pkg.engineKind,
      title: pkg.title,
      finalVerdict: effectiveFinalVerdict,
      dependencyBlocked: updatedEntries[idx].dependencyBlocked,
      blockingItemIds: updatedEntries[idx].blockingItemIds,
      unclosedObligations,
      rationale: updatedEntries[idx].rationale,
    });

    if (effectiveFinalVerdict !== "accepted") {
      continue;
    }

    acceptedDiscoveredEngines.push({
      engineId: pkg.engineId,
      itemId: entry.itemId,
      engineKind: pkg.engineKind,
      title: pkg.title,
      summary: pkg.summary,
      memberOracleIds: [...pkg.memberOracleIds],
      resourcesAndZones: pkg.resourcesAndZones,
      startupConditions: [...pkg.startupConditions],
      sustainedConditions: [...pkg.sustainedConditions],
      payments: pkg.payments,
      perTurnLimit: pkg.perTurnLimit,
      outlet: pkg.outlet,
      commanderDependence: pkg.commanderDependence,
      candidateTurnWindow: pkg.candidateTurnWindow,
      interruptionPoints: [...pkg.interruptionPoints],
      relationToS21: pkg.relationToS21,
      relationToS23: pkg.relationToS23,
      ruleReferences: [...pkg.ruleReferences],
      evidenceOracleIds: uniqueSorted([...decision.evidenceOracleIds, ...pkg.memberOracleIds]),
      auditStatementHash: entry.statementHash,
      auditRationale: entry.rationale,
      ...(pkg.slotGroups ? { slotGroups: pkg.slotGroups } : {}),
      ...(pkg.prerequisiteCorrection ? { prerequisiteCorrection: pkg.prerequisiteCorrection } : {}),
    });

    if (pkg.engineKind === "combo-prerequisite-correction" && pkg.prerequisiteCorrection) {
      comboPrerequisiteCorrections.push({
        engineId: pkg.engineId,
        targetRouteId: pkg.prerequisiteCorrection.targetRouteId,
        missingRequirementKind: pkg.prerequisiteCorrection.missingRequirementKind,
        missingSlotOracleIds: [...pkg.prerequisiteCorrection.missingSlotOracleIds],
        correctedOutletKind: pkg.prerequisiteCorrection.correctedOutletKind,
        correctionRationale: pkg.prerequisiteCorrection.correctionRationale,
        boundEvaluationSnapshotHash: advanced.snapshotHash,
      });
    }

    if (pkg.engineKind === "hidden-combo-line" || pkg.engineKind === "deck-architecture-exploit") {
      projectedPaths.push({
        claimId: `s25-engine-path:${pkg.engineId}`,
        source: "s25-discovered-engine",
        description: `${pkg.title}: ${pkg.summary}`,
        verdict: "accepted",
        commanderDependence: pkg.commanderDependence,
        requiredZones: [...pkg.resourcesAndZones.requiredZones],
        actions: pkg.causalSteps.map((s) => s.action),
        interruptions: [...pkg.interruptionPoints],
        recovery: pkg.sustainedConditions[0] ?? "Re-assemble engine pieces after interaction.",
        targetTurnWindow: {
          earliestTurn: pkg.candidateTurnWindow.earliestTurn,
          typicalTurn: pkg.candidateTurnWindow.typicalTurn,
        },
        manaThreshold: null,
        mechanismTags: [
          pkg.engineKind,
          pkg.outlet.kind,
          ...pkg.relationToS21.overlappingFamilies,
        ].slice(0, 8),
        keySlotOracleIds: pkg.memberOracleIds.slice(0, 4),
        linkedComboRouteIds: [...pkg.relationToS23.linkedComboRouteIds],
        evidenceOracleIds: uniqueSorted([...pkg.memberOracleIds, ...decision.evidenceOracleIds]),
        revisedByReview: true,
        revisionRationale:
          "Verified multi-card deck engine admitted after independent rules and consistency audit.",
      });
    }
  }

  const finalPlan = {
    ...baseLedger.finalPlan,
    paths: projectedPaths,
    acceptedPathCount: projectedPaths.filter((p) => p.verdict === "accepted").length,
  };

  const ledgerBody = {
    schemaVersion: "FinalLedgerV2@1" as const,
    nodeVersion: A32_LEDGER_V45_VERSION,
    snapshotHash: baseLedger.snapshotHash,
    catalogHash: baseLedger.catalogHash,
    auditHash: baseLedger.auditHash,
    entries: updatedEntries,
    acceptedItemIds: [...acceptedSet].sort(),
    rejectedItemIds: [...rejectedSet].sort(),
    unresolvedItemIds: [...unresolvedSet].sort(),
    finalPlan,
    comboStatuses: baseLedger.comboStatuses,
    consistencyFindings: baseLedger.consistencyFindings,
    acceptedDiscoveredEngines,
    discoveredEngineAuditTrail,
    comboPrerequisiteCorrections,
  };

  return finalLedgerV2Schema.parse({
    ...ledgerBody,
    ledgerHash: hash(ledgerBody),
  });
}
