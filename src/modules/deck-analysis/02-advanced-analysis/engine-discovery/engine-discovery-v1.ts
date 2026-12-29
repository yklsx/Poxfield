import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type { NodeManifest } from "@/lib/workflow/contracts";
import type { ForgeCardIR } from "@/modules/data-foundation/forge-compiler/contracts";
import type { ModelGenerateResponse, ModelProvider } from "@/lib/workflow/model-provider-contracts";
import type { RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../01-basic-analysis/basic-v2";
import { getCurveDisplayCost } from "../../01-basic-analysis/mana-v2";
import { findMissingNamedEvidenceV2 } from "../initial-plan/plan-v2";
import type { mechanismsV2Schema } from "../synergies/mechanism-engine-v2";
import type { d13RetrievalV3ResultSchema } from "../combos/combo-v2";

export const S25_ENGINE_DISCOVERY_V1_VERSION = "1.0.0" as const;
export const S25_PROMPT_VERSION = "s25-engine-discovery-v1@1.1.0" as const;
export const S25_RULE_REFERENCE_VERSION = "ComprehensiveRulesRef@2026-09-25" as const;

export const S25_ENGINE_DISCOVERY_V1_SEMANTIC_MANIFEST: NodeManifest = {
  nodeId: "S-25",
  version: S25_ENGINE_DISCOVERY_V1_VERSION,
  kind: "semantic",
  responsibility:
    "Discover 0..6 bounded deck-level candidate engines, hidden combo lines, architecture exploits, multi-card value loops, and known-combo prerequisite corrections from deck facts, S-21 mechanisms, S-23 known combos, and traceable anomaly signals without accessing offline card scores or producing numeric ratings.",
  inputSchema: "BasicAnalysisHandoff@7|9 + MechanismsV2@1 + KnownCombosV2@1",
  outputSchema: "S25EngineDiscoveryResult@1",
  dependencies: ["M2-INPUT", "S-21", "S-23"],
  cachePolicy:
    "snapshot-hash + basic-without-scores-hash + s21-hash + s23-hash + prompt-version + model-snapshot + node-version",
  timeoutMs: 90_000,
  failurePolicy: "abort-workflow",
  owner: "advanced-analysis",
};

export const S25_ENGINE_DISCOVERY_V1_IMPORT_MANIFEST: NodeManifest = {
  ...S25_ENGINE_DISCOVERY_V1_SEMANTIC_MANIFEST,
  kind: "deterministic",
  responsibility:
    "Deterministically validate and bind an explicitly supplied S-25 engine discovery draft or package (Hydrogen subagent simulation fixture or offline fixture) against S25EngineDiscoveryRequest@1 with zero card-score bias.",
};

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);
const text = z.string().trim().min(1);
const shortCardRefSchema = z.string().regex(/^C[1-9]\d*$/);
const nonNegInt = z.number().int().nonnegative();
const positiveInt = z.number().int().positive();

export const s25ZoneSchema = z.enum([
  "library",
  "hand",
  "battlefield",
  "graveyard",
  "exile",
  "command",
  "stack",
  "outside-game",
]);
export type S25Zone = z.infer<typeof s25ZoneSchema>;

export const discoveredEngineKindSchema = z.enum([
  "commander-core-engine",
  "hidden-combo-line",
  "deck-architecture-exploit",
  "multi-card-value-loop",
  "combo-prerequisite-correction",
]);
export type DiscoveredEngineKind = z.infer<typeof discoveredEngineKindSchema>;

export const engineOutletKindSchema = z.enum([
  "game-end",
  "board-control",
  "sustained-restriction",
  "repeatable-resource",
  "finite-benefit",
]);
export type EngineOutletKind = z.infer<typeof engineOutletKindSchema>;

export const enginePerTurnLimitKindSchema = z.enum([
  "unlimited",
  "once-per-turn",
  "n-per-turn",
  "finite-pool",
]);

export const s25AnomalySignalKindSchema = z.enum([
  "low-mainboard-creatures",
  "rules-vs-cast-mv-gap",
  "special-cost-distribution",
  "low-commander-s21-coverage",
  "unexplained-key-abilities",
  "known-combo-prerequisite-audit",
]);

export const s25AnomalySignalSchema = z.strictObject({
  schemaVersion: z.literal("S25AnomalySignal@1"),
  signalId: text,
  kind: s25AnomalySignalKindSchema,
  numerator: z.number().finite().nonnegative(),
  denominator: z.number().finite().positive(),
  ratio: z.number().finite().min(0),
  source: text,
  summary: text.max(600),
  relatedOracleIds: z.array(text).max(32),
});
export type S25AnomalySignal = z.infer<typeof s25AnomalySignalSchema>;

export const s25RuleReferenceSchema = z.strictObject({
  crNumber: z.string().regex(/^\d{3}(?:\.\d+[a-z]?)?$/),
  ruleVersion: z.literal(S25_RULE_REFERENCE_VERSION),
  applicability: text.max(400),
});
export type S25RuleReference = z.infer<typeof s25RuleReferenceSchema>;

export const s25EvidenceBindingSchema = z.strictObject({
  oracleId: text,
  faceIndex: nonNegInt,
  abilityRef: text.max(120).optional(),
  exactOracleExcerpt: text.max(700),
  supportsClaim: text.max(600),
});
export type S25EvidenceBinding = z.infer<typeof s25EvidenceBindingSchema>;

export const s25CausalStepSchema = z.strictObject({
  stepOrder: positiveInt,
  actorOracleId: text,
  faceIndex: nonNegInt,
  abilityRef: text.max(120).optional(),
  action: text.max(800),
  resourceDelta: text.max(500),
  zoneTransition: text.max(500),
  ruleBasis: text.max(500).optional(),
});
export type S25CausalStep = z.infer<typeof s25CausalStepSchema>;

export const s25SlotGroupSchema = z
  .strictObject({
    slotLabel: text.max(80),
    mode: z.enum(["all", "any-one"]),
    requiredDistinctCards: positiveInt.max(8).default(1),
    oracleIds: z.array(text).min(1).max(8),
  })
  .refine((g) => g.mode === "all" || g.requiredDistinctCards <= g.oracleIds.length, {
    message: "slotGroup.requiredDistinctCards cannot exceed oracleIds.length for any-one mode.",
  });
export type S25SlotGroup = z.infer<typeof s25SlotGroupSchema>;

export const s25PrerequisiteCorrectionSchema = z.strictObject({
  targetRouteId: text,
  missingRequirementKind: z.enum([
    "missing-enabler-slot",
    "missing-outlet-not-game-ending",
    "missing-target-pool",
    "missing-zone-or-timing",
    "legend-or-replacement-rule",
  ]),
  missingSlotOracleIds: z.array(text).max(16),
  correctedOutletKind: engineOutletKindSchema,
  correctionRationale: text.max(800),
});
export type S25PrerequisiteCorrection = z.infer<typeof s25PrerequisiteCorrectionSchema>;

export const discoveredEnginePackageSchema = z
  .strictObject({
    schemaVersion: z.literal("DiscoveredEnginePackage@1"),
    engineId: z.string().regex(/^s25-engine:[a-f0-9]{16}$/),
    title: text.max(240),
    engineKind: discoveredEngineKindSchema,
    summary: text.max(2000),
    memberOracleIds: z.array(text).min(2).max(8),
    members: z
      .array(
        z.strictObject({
          oracleId: text,
          cardName: text,
          faceIndex: nonNegInt,
          abilityRefs: z.array(text.max(120)).max(8),
          oracleExcerpts: z.array(text.max(600)).min(1).max(4),
          roleInEngine: text.max(400),
        }),
      )
      .min(2)
      .max(8),
    causalSteps: z.array(s25CausalStepSchema).min(1).max(10),
    resourcesAndZones: z.strictObject({
      requiredZones: z.array(s25ZoneSchema).min(1).max(8),
      resourceInputs: z.array(text.max(400)).min(1).max(8),
      resourceOutputs: z.array(text.max(400)).min(1).max(8),
    }),
    startupConditions: z.array(text.max(600)).min(1).max(8),
    sustainedConditions: z.array(text.max(600)).max(8),
    payments: z.strictObject({
      startupManaText: text.max(400).nullable(),
      perCycleManaText: text.max(400).nullable(),
      nonManaPayments: z.array(text.max(400)).max(8),
    }),
    perTurnLimit: z.strictObject({
      kind: enginePerTurnLimitKindSchema,
      detail: text.max(600),
      maxPerTurn: positiveInt.optional(),
    }),
    outlet: z.strictObject({
      kind: engineOutletKindSchema,
      detail: text.max(600),
      requiresSeparateWinOutlet: z.boolean(),
    }),
    commanderDependence: z.enum(["required", "helps", "independent"]),
    candidateTurnWindow: z
      .strictObject({
        earliestTurn: z.number().int().min(1).max(20),
        typicalTurn: z.number().int().min(1).max(20),
        status: z.literal("candidate-unverified-by-d14"),
      })
      .refine((w) => w.earliestTurn <= w.typicalTurn, {
        message: "candidateTurnWindow.earliestTurn must not exceed typicalTurn.",
      }),
    interruptionPoints: z.array(text.max(600)).min(1).max(8),
    relationToS21: z.strictObject({
      status: z.enum(["unmapped-by-s21", "partially-covered", "extends-s21-hub"]),
      overlappingFamilies: z.array(text.max(120)).max(12),
      relatedRelationIds: z.array(text.max(120)).max(16),
      noveltyClaim: text.max(800),
    }),
    relationToS23: z.strictObject({
      status: z.enum(["distinct-from-s23", "prerequisite-correction", "overlaps-s23-route"]),
      linkedComboRouteIds: z.array(text.max(120)).max(8),
      correctionNote: text.max(800).optional(),
    }),
    ruleReferences: z.array(s25RuleReferenceSchema).max(8).default([]),
    evidenceBindings: z.array(s25EvidenceBindingSchema).min(1).max(24),
    slotGroups: z.array(s25SlotGroupSchema).max(6).optional(),
    prerequisiteCorrection: s25PrerequisiteCorrectionSchema.optional(),
    status: z.literal("candidate"),
  })
  .superRefine((pkg, ctx) => {
    if (new Set(pkg.memberOracleIds).size !== pkg.memberOracleIds.length) {
      ctx.addIssue({ code: "custom", message: `Duplicate memberOracleIds in ${pkg.engineId}.` });
    }
    const memberSet = new Set(pkg.memberOracleIds);
    if (
      pkg.members.length !== pkg.memberOracleIds.length ||
      pkg.members.some((m) => !memberSet.has(m.oracleId))
    ) {
      ctx.addIssue({
        code: "custom",
        message: `members array must match memberOracleIds 1:1 in ${pkg.engineId}.`,
      });
    }
    if (pkg.engineKind === "combo-prerequisite-correction") {
      if (!pkg.prerequisiteCorrection) {
        ctx.addIssue({
          code: "custom",
          message: `combo-prerequisite-correction engine ${pkg.engineId} requires prerequisiteCorrection.`,
        });
      }
      if (
        pkg.relationToS23.status !== "prerequisite-correction" ||
        pkg.relationToS23.linkedComboRouteIds.length === 0
      ) {
        ctx.addIssue({
          code: "custom",
          message: `combo-prerequisite-correction engine ${pkg.engineId} must link target S-23 routeId.`,
        });
      }
    }
  });
export type DiscoveredEnginePackage = z.infer<typeof discoveredEnginePackageSchema>;

export const s25ProvenanceSchema = z.strictObject({
  executionKind: z.enum(["agent-simulated-discovery", "offline-fixture", "provider-api"]),
  agentId: text,
  modelLabel: text,
  executionProof: z.boolean().default(false),
  productionPublished: z.boolean().default(false),
  completedAt: z.string().datetime({ offset: true }),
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
});
export type S25Provenance = z.infer<typeof s25ProvenanceSchema>;

export const s25BindingRecordSchema = z.strictObject({
  schemaVersion: z.literal("S25BindingRecord@1"),
  requestHash: sha256Schema,
  promptVersion: z.enum(["s25-engine-discovery-v1@1.0.0", S25_PROMPT_VERSION]),
  ruleReferenceVersion: z.literal(S25_RULE_REFERENCE_VERSION),
  rawResponseSha256: sha256Schema,
  boundAt: z.string().datetime({ offset: true }),
  validationChecks: z.array(text).min(1),
});
export type S25BindingRecord = z.infer<typeof s25BindingRecordSchema>;

export const s25ArchetypeHintSchema = z.strictObject({
  suggestedSubTheme: text.max(120),
  rationale: text.max(600),
  evidenceOracleIds: z.array(text).min(1).max(12),
});

export const s25EngineDiscoveryResultSchema = z.strictObject({
  schemaVersion: z.literal("S25EngineDiscoveryResult@1"),
  nodeVersion: z.literal(S25_ENGINE_DISCOVERY_V1_VERSION),
  snapshotHash: sha256Schema,
  basicHandoffHash: sha256Schema,
  s21Hash: sha256Schema,
  s23Hash: sha256Schema,
  requestHash: sha256Schema,
  resultHash: sha256Schema,
  provenance: s25ProvenanceSchema,
  anomalySignals: z.array(s25AnomalySignalSchema),
  packages: z.array(discoveredEnginePackageSchema).min(0).max(6),
  archetypeHint: s25ArchetypeHintSchema.optional(),
  bindingRecord: s25BindingRecordSchema,
});
export type S25EngineDiscoveryResult = z.infer<typeof s25EngineDiscoveryResultSchema>;

export const s25RefMapSchema = z.strictObject({
  schemaVersion: z.literal("S25RefMap@1"),
  snapshotHash: sha256Schema,
  cardRefToOracleId: z.record(shortCardRefSchema, text),
  oracleIdToCardRef: z.record(text, shortCardRefSchema),
  abilityRefToPointer: z.record(
    text,
    z.strictObject({
      oracleId: text,
      faceIndex: nonNegInt,
      pointer: text,
    }),
  ),
});
export type S25RefMap = z.infer<typeof s25RefMapSchema>;

/** Short-ref model draft schema submitted by Hydrogen subagent or provider before deterministic binding. */
const shortCardRefDraftSchema = z.string().regex(/^C?[1-9]\d*(?:\.(?:a|r)\d+)?$/);
export const s25ModelDraftSchema = z.strictObject({
  packages: z
    .array(
      z.strictObject({
        title: text.max(240),
        engineKind: discoveredEngineKindSchema,
        summary: text.max(2000),
        members: z
          .array(
            z.strictObject({
              cardRef: shortCardRefDraftSchema,
              faceIndex: nonNegInt.default(0),
              abilityRefs: z.array(text.max(120)).max(8).default([]),
              oracleExcerpts: z.array(text.max(600)).min(1).max(4),
              roleInEngine: text.max(400),
            }),
          )
          .min(2)
          .max(8),
        causalSteps: z
          .array(
            z.strictObject({
              stepOrder: positiveInt,
              actorCardRef: shortCardRefDraftSchema,
              faceIndex: nonNegInt.default(0),
              abilityRef: z.string().trim().max(120).nullable().optional(),
              action: text.max(800),
              resourceDelta: text.max(500),
              zoneTransition: z.string().trim().max(500).nullable().optional(),
              ruleBasis: z.string().trim().max(500).nullable().optional(),
            }),
          )
          .min(1)
          .max(10),
        resourcesAndZones: z.strictObject({
          requiredZones: z.array(s25ZoneSchema).min(1).max(8),
          resourceInputs: z.array(text.max(400)).min(1).max(8),
          resourceOutputs: z.array(text.max(400)).min(1).max(8),
        }),
        startupConditions: z.array(text.max(600)).min(1).max(8),
        sustainedConditions: z.array(text.max(600)).max(8).default([]),
        payments: z.strictObject({
          startupManaText: z.string().trim().max(400).nullable().default(null),
          perCycleManaText: z.string().trim().max(400).nullable().default(null),
          nonManaPayments: z.array(text.max(400)).max(8).default([]),
        }),
        perTurnLimit: z.strictObject({
          kind: enginePerTurnLimitKindSchema,
          detail: text.max(600),
          maxPerTurn: positiveInt.optional(),
        }),
        outlet: z.strictObject({
          kind: engineOutletKindSchema,
          detail: text.max(600),
          requiresSeparateWinOutlet: z.boolean(),
        }),
        commanderDependence: z.enum(["required", "helps", "independent"]),
        candidateTurnWindow: z
          .strictObject({
            earliestTurn: z.number().int().min(1).max(20),
            typicalTurn: z.number().int().min(1).max(20),
          })
          .refine((w) => w.earliestTurn <= w.typicalTurn, {
            message: "candidateTurnWindow.earliestTurn must not exceed typicalTurn.",
          }),
        interruptionPoints: z.array(text.max(600)).min(1).max(8),
        relationToS21: z.strictObject({
          status: z.enum(["unmapped-by-s21", "partially-covered", "extends-s21-hub"]),
          overlappingFamilies: z.array(text.max(120)).max(12).default([]),
          relatedRelationIds: z.array(text.max(120)).max(16).default([]),
          noveltyClaim: text.max(800),
        }),
        relationToS23: z.strictObject({
          status: z.enum(["distinct-from-s23", "prerequisite-correction", "overlaps-s23-route"]),
          linkedComboRouteIds: z.array(text.max(120)).max(8).default([]),
          correctionNote: z.string().trim().max(800).nullable().optional(),
        }),
        ruleReferences: z
          .array(
            z.strictObject({
              crNumber: z.string().regex(/^\d{3}(?:\.\d+[a-z]?)?$/),
              applicability: text.max(500),
            }),
          )
          .max(8)
          .default([]),
        evidenceBindings: z
          .array(
            z.strictObject({
              cardRef: shortCardRefDraftSchema,
              faceIndex: nonNegInt.default(0),
              abilityRef: z.string().trim().max(120).nullable().optional(),
              exactOracleExcerpt: text.max(700),
              supportsClaim: text.max(600),
            }),
          )
          .min(1)
          .max(24),
        slotGroups: z
          .array(
            z.strictObject({
              slotLabel: text.max(80),
              mode: z.enum(["all", "any-one"]),
              requiredDistinctCards: positiveInt.max(8).default(1),
              cardRefs: z.array(shortCardRefDraftSchema).min(1).max(8),
            }),
          )
          .max(6)
          .optional(),
        prerequisiteCorrection: z
          .strictObject({
            targetRouteId: text,
            missingRequirementKind: z.enum([
              "missing-enabler-slot",
              "missing-outlet-not-game-ending",
              "missing-target-pool",
              "missing-zone-or-timing",
              "legend-or-replacement-rule",
            ]),
            missingSlotCardRefs: z.array(shortCardRefDraftSchema).max(16).default([]),
            correctedOutletKind: engineOutletKindSchema,
            correctionRationale: text.max(800),
          })
          .optional(),
      }),
    )
    .min(0)
    .max(6),
  archetypeHint: z
    .strictObject({
      suggestedSubTheme: text.max(120),
      rationale: text.max(600),
      evidenceCardRefs: z.array(shortCardRefSchema).min(1).max(12),
    })
    .optional(),
});
export type S25ModelDraft = z.infer<typeof s25ModelDraftSchema>;

export const s25DraftPackageEnvelopeSchema = z.strictObject({
  schemaVersion: z.literal("S25DevDraftPackage@1"),
  requestHash: sha256Schema,
  provenance: s25ProvenanceSchema,
  rawResponseText: z.string().min(2).optional(),
  draft: s25ModelDraftSchema,
});
export type S25DraftPackageEnvelope = z.infer<typeof s25DraftPackageEnvelopeSchema>;

const FORBIDDEN_S25_KEYS = new Set([
  "cardScores",
  "powerScore",
  "powerEstimate",
  "pointEstimate",
  "bracket",
  "recommendedBracket",
  "floorBracket",
  "weightedTotal",
  "subtotals",
  "weights",
  "candidateScore",
  "candidatePenalty",
  "featureScore",
  "scoreBreakdown",
  "baseScore",
  "winRate",
]);

const FORBIDDEN_S25_PROSE_PATTERNS: ReadonlyArray<{ label: string; rx: RegExp }> = [
  { label: "Commander Bracket number", rx: /\bBracket\s*[1-5]\b/i },
  {
    label: "numeric power score",
    rx: /\bpower\s*(?:level|score|rating|estimate)?\s*(?:of\s*)?(?:\d+(?:\.\d+)?\s*\/\s*10|\d+\.\d+)\b/i,
  },
  {
    label: "internal score identifier",
    rx: /\b(?:cardScore|weightedTotal|candidateScore|featureScore|SynergyBaseScorePolicy|ComboFeatureScorePolicy)\b/,
  },
  { label: "real win-rate claim", rx: /\b\d+(?:\.\d+)?%\s*win\s*rate\b/i },
];

function assertNoForbiddenS25Fields(raw: unknown, path = "$"): void {
  if (raw === null || typeof raw !== "object") return;
  if (Array.isArray(raw)) {
    raw.forEach((item, idx) => assertNoForbiddenS25Fields(item, `${path}[${idx}]`));
    return;
  }
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (FORBIDDEN_S25_KEYS.has(key)) {
      throw new Error(
        `S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} forbidden scoring/rating field "${key}" at ${path}.${key}.`,
      );
    }
    assertNoForbiddenS25Fields(value, `${path}.${key}`);
  }
}

function assertNoForbiddenS25Prose(prose: string, label: string): void {
  for (const { label: patternLabel, rx } of FORBIDDEN_S25_PROSE_PATTERNS) {
    if (rx.test(prose)) {
      throw new Error(
        `S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} ${label} violates no-scoring/no-winrate boundary (${patternLabel}).`,
      );
    }
  }
}

function normalizeForExcerptMatch(input: string): string {
  return input
    .replaceAll("’", "'")
    .replaceAll("“", '"')
    .replaceAll("”", '"')
    .replaceAll("—", "-")
    .replaceAll("–", "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function buildBasicHashWithoutCardScores(basic: BasicAnalysisHandoffV7): string {
  const clone = { ...basic } as Record<string, unknown>;
  delete clone.cardScores;
  return hash(clone);
}

export type S25KnownCombosInput = {
  retrieval: z.infer<typeof d13RetrievalV3ResultSchema>;
  assessments: Array<{
    candidateId: string;
    verdict: "supported" | "rejected" | "unresolved";
    gaps: string[];
    gapSeverity: "none" | "resolvable-in-module3" | "blocking";
    prerequisiteBucket?: string;
    outletKinds?: string[];
    helperOnly?: boolean;
  }>;
  routeGroups: {
    routes: Array<{
      routeId: string;
      components: string[];
      templateOracleIds: string[];
      candidateIds: string[];
    }>;
  };
};

export type S25MechanismsInput = z.infer<typeof mechanismsV2Schema>;

/**
 * Compute deterministic, traceable structural anomaly signals with explicit numerator/denominator/source.
 * Strictly zero access to `basic.cardScores`.
 */
export function computeS25AnomalySignals(
  basic: BasicAnalysisHandoffV7,
  mechanisms: S25MechanismsInput,
  knownCombos: S25KnownCombosInput,
): S25AnomalySignal[] {
  const signals: S25AnomalySignal[] = [];

  const mainboardCards = basic.cardFacts.filter((c) => c.zone === "main");
  const totalMainboard = Math.max(
    1,
    mainboardCards.reduce((sum, c) => sum + c.quantity, 0),
  );
  const mainboardCreatures = mainboardCards.filter((c) =>
    (c.faces[0]?.cardTypes ?? []).includes("Creature"),
  );
  const mainboardCreatureQty = mainboardCreatures.reduce((sum, c) => sum + c.quantity, 0);

  if (mainboardCreatureQty <= 12) {
    signals.push(
      s25AnomalySignalSchema.parse({
        schemaVersion: "S25AnomalySignal@1",
        signalId: "anomaly:low-mainboard-creatures",
        kind: "low-mainboard-creatures",
        numerator: mainboardCreatureQty,
        denominator: totalMainboard,
        ratio: Math.round((mainboardCreatureQty / totalMainboard) * 10_000) / 10_000,
        source: "basic.cardFacts[zone=main,frontFace.cardTypes includes Creature]",
        summary: `Only ${mainboardCreatureQty}/${totalMainboard} mainboard cards are creatures; inspect library-flip, Polymorph, blink, or constrained creature-pool engines.`,
        relatedOracleIds: mainboardCreatures.map((c) => c.oracleId).slice(0, 32),
      }),
    );
  }

  let nonlandQty = 0;
  let rulesMvSum = 0;
  let castMvSum = 0;
  const mvGapOracles: string[] = [];
  const highMvOracles: string[] = [];

  for (const card of basic.cardFacts) {
    const frontTypes = card.faces[0]?.cardTypes ?? [];
    if (frontTypes.includes("Land")) continue;
    const castMv = getCurveDisplayCost(card).manaValue;
    nonlandQty += card.quantity;
    rulesMvSum += card.manaValue * card.quantity;
    castMvSum += castMv * card.quantity;
    if (card.manaValue - castMv >= 2 || card.manaValue >= 7) {
      mvGapOracles.push(card.oracleId);
    }
    if (card.manaValue >= 7) {
      highMvOracles.push(card.oracleId);
    }
  }

  const denomNonland = Math.max(1, nonlandQty);
  const avgRulesMv = rulesMvSum / denomNonland;
  const avgCastMv = castMvSum / denomNonland;
  const mvGap = Math.max(0, Math.round((avgRulesMv - avgCastMv) * 1000) / 1000);

  if (mvGap >= 0.15 || highMvOracles.length >= 3) {
    signals.push(
      s25AnomalySignalSchema.parse({
        schemaVersion: "S25AnomalySignal@1",
        signalId: "anomaly:rules-vs-cast-mv-gap",
        kind: "rules-vs-cast-mv-gap",
        numerator: mvGapOracles.length,
        denominator: denomNonland,
        ratio: Math.round((mvGapOracles.length / denomNonland) * 10_000) / 10_000,
        source: "basic.cardFacts[nonland].manaValue vs getCurveDisplayCost().manaValue",
        summary: `${mvGapOracles.length}/${denomNonland} nonland spells have MV>=7 or rules-vs-castable MV gap >=2 (avg rules MV ${avgRulesMv.toFixed(2)} vs castable ${avgCastMv.toFixed(2)}); inspect top-deck MV payoffs, cost-cheating, or alternate-cost engines.`,
        relatedOracleIds: [...new Set(mvGapOracles)].slice(0, 32),
      }),
    );
  }

  const specialCostCards = basic.cardFacts.filter((card) => {
    const frontTypes = card.faces[0]?.cardTypes ?? [];
    if (frontTypes.includes("Land")) return false;
    const castMv = getCurveDisplayCost(card).manaValue;
    return castMv < card.manaValue || card.faces.length > 1;
  });
  if (specialCostCards.length >= 4) {
    signals.push(
      s25AnomalySignalSchema.parse({
        schemaVersion: "S25AnomalySignal@1",
        signalId: "anomaly:special-cost-distribution",
        kind: "special-cost-distribution",
        numerator: specialCostCards.length,
        denominator: denomNonland,
        ratio: Math.round((specialCostCards.length / denomNonland) * 10_000) / 10_000,
        source: "basic.cardFacts[nonland: castableMV < rulesMV or multi-face]",
        summary: `${specialCostCards.length}/${denomNonland} nonland cards use alternate/split/multi-face costs; verify exact face texts and casting vs rules MV interactions.`,
        relatedOracleIds: specialCostCards.map((c) => c.oracleId).slice(0, 32),
      }),
    );
  }

  const commanderIds = new Set(basic.snapshot.commanders.map((c) => c.oracleId));
  const totalS21Synergies = mechanisms.relations.filter((r) => r.polarity === "synergy").length;
  const commanderS21Edges = mechanisms.relations.filter(
    (r) =>
      r.polarity === "synergy" &&
      (commanderIds.has(r.from.oracleId) || commanderIds.has(r.to.oracleId)),
  ).length;
  const commanderShare = totalS21Synergies > 0 ? commanderS21Edges / totalS21Synergies : 0;
  const commanderInTopAnchors = (mechanisms.anchors ?? [])
    .slice(0, 5)
    .some((a) => commanderIds.has(a.oracleId));

  if (commanderS21Edges <= 6 || (commanderShare < 0.1 && !commanderInTopAnchors)) {
    signals.push(
      s25AnomalySignalSchema.parse({
        schemaVersion: "S25AnomalySignal@1",
        signalId: "anomaly:low-commander-s21-coverage",
        kind: "low-commander-s21-coverage",
        numerator: commanderS21Edges,
        denominator: Math.max(1, totalS21Synergies),
        ratio: Math.round(commanderShare * 10_000) / 10_000,
        source: "mechanisms.relations[polarity=synergy, touches commander]",
        summary: `Commander participates in only ${commanderS21Edges}/${totalS21Synergies} deterministic S-21 synergy edges; inspect unmodeled commander-centric engines.`,
        relatedOracleIds: [...commanderIds],
      }),
    );
  }

  const s21Touched = new Set<string>();
  for (const rel of mechanisms.relations) {
    s21Touched.add(rel.from.oracleId);
    s21Touched.add(rel.to.oracleId);
  }
  const s23Touched = new Set<string>();
  for (const route of knownCombos.routeGroups.routes) {
    for (const id of route.components) s23Touched.add(id);
  }
  const capByOracle = new Map(basic.intrinsicCapabilities.cards.map((c) => [c.oracleId, c]));
  const unexplainedCards = basic.cardFacts.filter((card) => {
    const frontTypes = card.faces[0]?.cardTypes ?? [];
    if (frontTypes.includes("Land")) return false;
    const cap = capByOracle.get(card.oracleId);
    const unmodeled = Array.isArray(
      (cap?.profile as { unmodeledLines?: unknown[] } | undefined)?.unmodeledLines,
    )
      ? (cap!.profile as { unmodeledLines: unknown[] }).unmodeledLines.length
      : 0;
    const hasSignificantText = card.faces.some((f) => (f.oracleText ?? "").trim().length >= 80);
    return (
      !s21Touched.has(card.oracleId) &&
      !s23Touched.has(card.oracleId) &&
      (unmodeled > 0 || hasSignificantText)
    );
  });

  if (unexplainedCards.length > 0) {
    signals.push(
      s25AnomalySignalSchema.parse({
        schemaVersion: "S25AnomalySignal@1",
        signalId: "anomaly:unexplained-key-abilities",
        kind: "unexplained-key-abilities",
        numerator: unexplainedCards.length,
        denominator: denomNonland,
        ratio: Math.round((unexplainedCards.length / denomNonland) * 10_000) / 10_000,
        source:
          "basic.cardFacts[nonland] not in S-21 relations or S-23 routes with unmodeledLines or substantial oracleText",
        summary: `${unexplainedCards.length}/${denomNonland} nonland cards with substantial rules text or unmodeled lines have zero S-21/S-23 links.`,
        relatedOracleIds: unexplainedCards.map((c) => c.oracleId).slice(0, 32),
      }),
    );
  }

  if (knownCombos.routeGroups.routes.length > 0) {
    const comboCardIds = new Set<string>();
    for (const route of knownCombos.routeGroups.routes) {
      for (const id of route.components) comboCardIds.add(id);
    }
    signals.push(
      s25AnomalySignalSchema.parse({
        schemaVersion: "S25AnomalySignal@1",
        signalId: "anomaly:known-combo-prerequisite-audit",
        kind: "known-combo-prerequisite-audit",
        numerator: knownCombos.routeGroups.routes.length,
        denominator: Math.max(1, knownCombos.retrieval.candidates.length),
        ratio:
          Math.round(
            (knownCombos.routeGroups.routes.length /
              Math.max(1, knownCombos.retrieval.candidates.length)) *
              10_000,
          ) / 10_000,
        source: "knownCombos.routeGroups.routes vs knownCombos.retrieval.candidates",
        summary: `${knownCombos.routeGroups.routes.length} Spellbook route(s) present; check whether any route has unstated third-card enablers (e.g., deathtouch/target-pool) or non-game-ending outlets.`,
        relatedOracleIds: [...comboCardIds].slice(0, 32),
      }),
    );
  }

  return signals;
}

export const S25_SYSTEM_PROMPT = [
  "You are the bounded deck-level engine discovery node (S-25@1.0.0) in a Commander deck analysis pipeline.",
  "Your job is to examine the pinned deck snapshot (commanders, full dual-face Oracle texts, structural anomaly signals, role/mana facts, S-21 synergy summary, and S-23 known combo routes) and propose 0 to 6 grounded candidate DiscoveredEnginePackage entries (each with 2 to 8 participating deck cards).",
  "ZERO FINDINGS (`packages: []`) IS A VALID, NORMAL SUCCESS when S-21 and S-23 already capture the deck's real engines or no multi-card engine is genuinely supported by Oracle text.",
  "STRICT BOUNDARIES:",
  "- NEVER fabricate cards, abilities, or Oracle text outside the provided deck snapshot.",
  "- NEVER output power scores, card scores, numeric ratings, win-rate claims, or Commander Bracket numbers (e.g., do NOT write 'Bracket 4', 'Power 7.5', or '80% win rate').",
  "- Candidate packages are UNVERIFIED CLAIMS for independent A-31 rules audit and deterministic D-14 reachability calculation. State exact startup/sustained conditions, mana and non-mana payments, per-turn caps, target legality, legend/replacement rule dependencies (with CR numbers), outlet kind (distinguishing 'board-control' vs 'game-end'), and concrete interruption points.",
  "- Every evidenceBinding.exactOracleExcerpt MUST be a verbatim substring from the cited card's exact faceIndex oracleText (or typeLine for type/legendary facts).",
  "- For dual-face/MDFC/split/adventure cards, cite the exact faceIndex (0 = front face, 1 = back/second face).",
  "- In human-readable prose fields (title, summary, action, startupConditions, sustainedConditions, interruptionPoints, detail, rationale), ALWAYS use exact English card names and NEVER write raw short refs like C1 or C93 (put C# refs ONLY inside cardRef, actorCardRef, cardRefs, and missingSlotCardRefs). NEVER mention any other deck card's proper name in title/summary/causalSteps/startupConditions/outlet.detail unless that card is included in members or evidenceBindings (refer to external separate payoffs generically, e.g. 'separate X-spell or Gate finishers').",
  "- For `combo-prerequisite-correction`, target an exact `routeId` from `knownComboRoutes`, explain the missing enabler/outlet/rule condition, and specify `prerequisiteCorrection`.",
  '- IMPORTANT FOR REACHABILITY (`slotGroups`): Whenever an engine works with interchangeable functional pools (e.g., Commander + ANY 1 deathtouch enabler + ANY 1 untapper, or 1 core piece + ANY 1 equip-cost reducer), ALWAYS emit `slotGroups` separating mandatory singletons (`mode: "all"`) from interchangeable card pools (`mode: "any-one"`, `requiredDistinctCards: 1`) so D-14 computes true AND-of-ORs probability instead of assuming all listed member cards must be drawn simultaneously.',
  '- CONCISENESS & JSON BUDGET: Focus on the 1 to 3 highest-impact genuinely distinct engines or combo prerequisite corrections (or `[]` if none; do NOT pad to 6). Keep reasoning concise and emit compact single-line JSON (no pretty indentation). Keep every prose field brief (1–2 short sentences, 2–4 causalSteps, 2–4 interruptionPoints, 1 short verbatim excerpt per card, brief mana text like "{R}{W}{B} + {2}"). Escape any double quotes inside JSON strings properly.',
  "- S-21@7.0.0 COVERAGE: `s21Summary.topAnchors` and `s21Summary.topEquivalenceGroups` already reflect deterministic ForgeCardIR detection (including top-deck/scry/miracle, opponent-action, static lords, damage/mana/trigger multipliers, counter types, discard/cycling, and LTB/blink). Do NOT waste package slots duplicating pairwise synergies already captured there; prioritize multi-card non-obvious engines, `unmappedCardHints`, and S-23 combo prerequisite corrections.",
  '- REQUIRED SCHEMA FIELDS: Every package MUST populate every required field from S25ModelDraft with zero omissions — in particular, `outlet` MUST ALWAYS include boolean `requiresSeparateWinOutlet` (`false` only when `outlet.kind` is `"game-end"`, and `true` for `"board-control"`, `"sustained-restriction"`, `"repeatable-resource"`, and `"finite-benefit"` engines).',
  "Return strict compact JSON matching S25ModelDraft (no markdown fences, no extra keys).",
].join("\n");

export const S25_MODEL_DRAFT_SCHEMA_HINT = {
  packages: [
    {
      title: "concise engine name (exact card names, zero scores/Brackets)",
      engineKind:
        "commander-core-engine | hidden-combo-line | deck-architecture-exploit | multi-card-value-loop | combo-prerequisite-correction",
      summary: "concise grounded explanation of how the engine operates",
      members: [
        {
          cardRef: "C1",
          faceIndex: 0,
          abilityRefs: [],
          oracleExcerpts: ["short verbatim substring from face 0 oracleText"],
          roleInEngine:
            "short free-text role description (e.g. commander enabler, untap engine, payoff)",
        },
      ],
      causalSteps: [
        {
          stepOrder: 1,
          actorCardRef: "C1",
          faceIndex: 0,
          abilityRef: "C1.a1",
          action: "what happens step-by-step",
          resourceDelta: "mana/cards/tokens/life change",
          zoneTransition: "e.g., library -> battlefield -> graveyard",
          ruleBasis: "optional CR citation e.g. CR 704.5j Legend Rule",
        },
      ],
      resourcesAndZones: {
        requiredZones: ["command", "battlefield", "library"],
        resourceInputs: ["e.g., 4 mana and a legal creature target"],
        resourceOutputs: ["e.g., repeatable ETB triggers or board wipe"],
      },
      startupConditions: ["explicit setup prerequisite"],
      sustainedConditions: ["ongoing condition per cycle"],
      payments: {
        startupManaText: "{2}{U}{R}",
        perCycleManaText: "{0}",
        nonManaPayments: ["e.g., tap commander, sacrifice creature"],
      },
      perTurnLimit: {
        kind: "unlimited | once-per-turn | n-per-turn | finite-pool",
        detail: "explicit trigger/activation cap or finite target pool note",
      },
      outlet: {
        kind: "game-end | board-control | sustained-restriction | repeatable-resource | finite-benefit",
        detail: "what the engine actually achieves — do NOT call board control a game-end win",
        requiresSeparateWinOutlet: true,
      },
      commanderDependence: "required | helps | independent",
      candidateTurnWindow: { earliestTurn: 4, typicalTurn: 6 },
      interruptionPoints: ["concrete interaction/hate/target-pool failure branch"],
      relationToS21: {
        status: "unmapped-by-s21 | partially-covered | extends-s21-hub",
        overlappingFamilies: [],
        relatedRelationIds: [],
        noveltyClaim: "what S-21 missed or only partially saw",
      },
      relationToS23: {
        status: "distinct-from-s23 | prerequisite-correction | overlaps-s23-route",
        linkedComboRouteIds: [],
        correctionNote: "optional note on how this relates to or corrects an S-23 route",
      },
      ruleReferences: [
        { crNumber: "704.5j", applicability: "legend rule state-based action on clone entry" },
      ],
      evidenceBindings: [
        {
          cardRef: "C1",
          faceIndex: 0,
          abilityRef: "C1.a1",
          exactOracleExcerpt: "verbatim substring from face 0 oracleText",
          supportsClaim: "which step or prerequisite this text proves",
        },
      ],
      slotGroups: [
        {
          slotLabel: "mandatory-core (or interchangeable-enabler-pool)",
          mode: "all | any-one",
          requiredDistinctCards: 1,
          cardRefs: ["C1", "C2"],
        },
      ],
      prerequisiteCorrection: {
        targetRouteId:
          "ONLY when engineKind is combo-prerequisite-correction: exact routeId from s23KnownComboRoutes",
        missingRequirementKind:
          "missing-enabler-slot | missing-outlet-not-game-ending | missing-target-pool | missing-zone-or-timing | legend-or-replacement-rule",
        missingSlotCardRefs: ["C12"],
        correctedOutletKind:
          "game-end | board-control | sustained-restriction | repeatable-resource | finite-benefit",
        correctionRationale: "concise rules rationale <= 800 chars",
      },
    },
  ],
} as const;

export type S25EngineDiscoveryRequestBundle = {
  schemaVersion: "S25EngineDiscoveryRequest@1";
  nodeId: "S-25";
  nodeVersion: typeof S25_ENGINE_DISCOVERY_V1_VERSION;
  promptVersion: typeof S25_PROMPT_VERSION;
  ruleReferenceVersion: typeof S25_RULE_REFERENCE_VERSION;
  snapshotHash: string;
  basicHandoffHash: string;
  s21Hash: string;
  s23Hash: string;
  requestHash: string;
  anomalySignals: S25AnomalySignal[];
  refMap: S25RefMap;
  promptPacket: {
    schemaVersion: "S25PromptPacket@1";
    deckName: string;
    commanders: Array<{ cardRef: string; name: string }>;
    staticFacts: {
      totalCards: number;
      cardTypeCounts: Record<string, number>;
      mainboardCreatures: number;
      averageRulesManaValue: number;
      averageCastableManaValue: number;
      roleTotals: Record<string, number>;
    };
    anomalySignals: Array<{
      signalId: string;
      kind: string;
      numerator: number;
      denominator: number;
      ratio: number;
      source: string;
      summary: string;
      relatedCardRefs: string[];
    }>;
    s21Summary: {
      totalSynergyRelations: number;
      totalAntiSynergyRelations: number;
      totalChains: number;
      commanderS21EdgeCount: number;
      topAnchors: Array<{
        cardRef: string;
        anchorRole: "payoff-hub" | "engine-multiplier" | "hybrid-anchor";
        activeEdgeCount: number;
        weightedSupportCopies: number;
        topFamilies: string[];
      }>;
      topEquivalenceGroups: Array<{
        family: string;
        polarity: string;
        targetCardRef: string;
        event: string;
        relationCount: number;
        memberCardRefs: string[];
      }>;
    };
    s23KnownComboRoutes: Array<{
      routeId: string;
      componentCardRefs: string[];
      componentNames: string[];
      templateCardCount: number;
      verdicts: string[];
      gaps: string[];
      outletKinds: string[];
      helperOnly: boolean;
      stepsSnippet?: string;
    }>;
    cards: Array<{
      cardRef: string;
      name: string;
      zone: "command" | "main";
      quantity: number;
      manaValue: number;
      castableManaValue?: number;
      roles: string[];
      faces: Array<{
        faceIndex: number;
        name: string;
        typeLine: string;
        manaCost: string | null;
        oracleText: string;
      }>;
      abilityRefs: Array<{ abilityRef: string; faceIndex: number; pointer: string }>;
    }>;
    rules: {
      maxPackages: 6;
      minMembersPerPackage: 2;
      maxMembersPerPackage: 8;
      zeroFindingsAllowed: true;
      forbidCardScoresAccess: true;
      forbidScoringOrBracketOutput: true;
    };
  };
};

/**
 * Build deterministic, card-score-free S-25@1.0.0 discovery request bundle and lossless refMap.
 */
export function buildS25DiscoveryRequest(
  basic: BasicAnalysisHandoffV7,
  mechanisms: S25MechanismsInput,
  knownCombos: S25KnownCombosInput,
): S25EngineDiscoveryRequestBundle {
  const basicHandoffHash = buildBasicHashWithoutCardScores(basic);
  const s21Hash = hash(mechanisms);
  const s23Hash = hash(knownCombos);

  const sortedFacts = [...basic.cardFacts].sort(
    (a, b) =>
      a.zone.localeCompare(b.zone) ||
      a.name.localeCompare(b.name) ||
      a.oracleId.localeCompare(b.oracleId),
  );
  const cardRefToOracleId: Record<string, string> = {};
  const oracleIdToCardRef: Record<string, string> = {};
  sortedFacts.forEach((card, index) => {
    const ref = `C${index + 1}`;
    cardRefToOracleId[ref] = card.oracleId;
    oracleIdToCardRef[card.oracleId] = ref;
  });

  const requireRef = (oracleId: string) => {
    const ref = oracleIdToCardRef[oracleId];
    if (!ref)
      throw new Error(
        `S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} missing cardRef for oracleId ${oracleId}.`,
      );
    return ref;
  };

  const capByOracle = new Map(basic.intrinsicCapabilities.cards.map((c) => [c.oracleId, c]));
  const rolesByOracle = new Map<string, string[]>();
  for (const r of basic.capabilityFeatures.roles) {
    const arr = rolesByOracle.get(r.oracleId) ?? [];
    const tag = `${r.role}${r.subRole ? `/${r.subRole}` : ""}`;
    if (!arr.includes(tag)) arr.push(tag);
    rolesByOracle.set(r.oracleId, arr);
  }

  const abilityRefToPointer: S25RefMap["abilityRefToPointer"] = {};
  const cardTypeCounts: Record<string, number> = {};
  let mainboardCreatures = 0;
  let nonlandQty = 0;
  let rulesMvSum = 0;
  let castMvSum = 0;

  const cards = sortedFacts.map((card) => {
    const cardRef = requireRef(card.oracleId);
    const frontTypes = card.faces[0]?.cardTypes ?? [];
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
        cardTypeCounts[ct] = (cardTypeCounts[ct] ?? 0) + card.quantity;
      }
    }
    if (card.zone === "main" && frontTypes.includes("Creature")) {
      mainboardCreatures += card.quantity;
    }
    const isLand = frontTypes.includes("Land");
    const castableManaValue = isLand ? 0 : getCurveDisplayCost(card).manaValue;
    if (!isLand) {
      nonlandQty += card.quantity;
      rulesMvSum += card.manaValue * card.quantity;
      castMvSum += castableManaValue * card.quantity;
    }

    const cap = capByOracle.get(card.oracleId);
    const abilityRefs: Array<{ abilityRef: string; faceIndex: number; pointer: string }> = [];
    let aIdx = 1;
    for (const entry of cap?.abilities ?? []) {
      const abilityRef = `${cardRef}.a${aIdx++}`;
      const faceIndex = 0;
      abilityRefToPointer[abilityRef] = {
        oracleId: card.oracleId,
        faceIndex,
        pointer: entry.pointer,
      };
      abilityRefs.push({ abilityRef, faceIndex, pointer: entry.pointer });
    }
    for (const entry of cap?.ruleProcedures ?? []) {
      const abilityRef = `${cardRef}.p${aIdx++}`;
      const faceIndex = 0;
      abilityRefToPointer[abilityRef] = {
        oracleId: card.oracleId,
        faceIndex,
        pointer: entry.pointer,
      };
      abilityRefs.push({ abilityRef, faceIndex, pointer: entry.pointer });
    }

    return {
      cardRef,
      name: card.name,
      zone: card.zone,
      quantity: card.quantity,
      manaValue: card.manaValue,
      ...(castableManaValue !== card.manaValue ? { castableManaValue } : {}),
      roles: rolesByOracle.get(card.oracleId) ?? [],
      faces: card.faces.map((face) => ({
        faceIndex: face.faceIndex,
        name: face.name,
        typeLine: face.typeLine,
        manaCost: face.manaCost ?? null,
        oracleText: face.oracleText ?? "",
      })),
      abilityRefs,
    };
  });

  const anomalySignals = computeS25AnomalySignals(basic, mechanisms, knownCombos);

  const commanderIds = new Set(basic.snapshot.commanders.map((c) => c.oracleId));
  const commanderS21EdgeCount = mechanisms.relations.filter(
    (r) =>
      r.polarity === "synergy" &&
      (commanderIds.has(r.from.oracleId) || commanderIds.has(r.to.oracleId)),
  ).length;

  const nameByOracle = new Map(basic.cardFacts.map((c) => [c.oracleId, c.name]));
  const assessmentByCand = new Map(knownCombos.assessments.map((a) => [a.candidateId, a]));
  const candById = new Map(knownCombos.retrieval.candidates.map((c) => [c.candidateId, c]));

  const s23KnownComboRoutes = knownCombos.routeGroups.routes.map((route) => {
    const assessments = route.candidateIds.map((cid) => assessmentByCand.get(cid)).filter(Boolean);
    const repCand = route.candidateIds.map((cid) => candById.get(cid)).find(Boolean);
    const rawSteps =
      repCand?.sourceProcedure.description.status === "present"
        ? repCand.sourceProcedure.description.value.replace(/\s+/g, " ").trim()
        : "";
    return {
      routeId: route.routeId,
      componentCardRefs: route.components.map(requireRef),
      componentNames: route.components.map((id) => nameByOracle.get(id) ?? id),
      templateCardCount: route.templateOracleIds.length,
      verdicts: [...new Set(assessments.map((a) => a!.verdict))].sort(),
      gaps: [...new Set(assessments.flatMap((a) => a!.gaps))].slice(0, 6),
      outletKinds: [...new Set(assessments.flatMap((a) => a!.outletKinds ?? []))].sort(),
      helperOnly: assessments.length > 0 && assessments.every((a) => Boolean(a!.helperOnly)),
      ...(rawSteps
        ? { stepsSnippet: rawSteps.length > 360 ? `${rawSteps.slice(0, 357)}...` : rawSteps }
        : {}),
    };
  });

  const promptPacket: S25EngineDiscoveryRequestBundle["promptPacket"] = {
    schemaVersion: "S25PromptPacket@1",
    deckName: basic.snapshot.name,
    commanders: basic.snapshot.commanders.map((c) => ({
      cardRef: requireRef(c.oracleId),
      name: c.name,
    })),
    staticFacts: {
      totalCards: basic.cardFacts.reduce((s, c) => s + c.quantity, 0),
      cardTypeCounts,
      mainboardCreatures,
      averageRulesManaValue: nonlandQty > 0 ? Math.round((rulesMvSum / nonlandQty) * 100) / 100 : 0,
      averageCastableManaValue:
        nonlandQty > 0 ? Math.round((castMvSum / nonlandQty) * 100) / 100 : 0,
      roleTotals: Object.fromEntries(
        basic.capabilityFeatures.roleTotals.map((r) => [r.role, r.entities]),
      ),
    },
    anomalySignals: anomalySignals.map((sig) => ({
      signalId: sig.signalId,
      kind: sig.kind,
      numerator: sig.numerator,
      denominator: sig.denominator,
      ratio: sig.ratio,
      source: sig.source,
      summary: sig.summary,
      relatedCardRefs: sig.relatedOracleIds.map(requireRef),
    })),
    s21Summary: (() => {
      const topAnchors = (mechanisms.anchors ?? []).slice(0, 10).map((a) => ({
        cardRef: requireRef(a.oracleId),
        anchorRole: a.anchorRole,
        activeEdgeCount: a.activeEdgeCount,
        weightedSupportCopies: a.weightedSupportCopies,
        topFamilies: [...a.topFamilies],
      }));
      const anchorOracleSet = new Set((mechanisms.anchors ?? []).slice(0, 10).map((a) => a.oracleId));
      const FODDER_FAMILIES = new Set(["payment-support", "count-support"]);

      // Merge sub-event equivalenceGroups sharing (family, polarity, to.oracleId) so fine-grained events
      // never crowd out other hubs, then diversify across families (max 4 per family in pass 1).
      const mergedByFamTarget = new Map<
        string,
        {
          family: string;
          polarity: string;
          targetOracleId: string;
          targetCardRef: string;
          events: string[];
          relationCount: number;
          memberOracleIds: Set<string>;
          isAnchor: boolean;
          isFodder: boolean;
        }
      >();
      for (const g of mechanisms.equivalenceGroups) {
        const key = `${g.family}|${g.polarity}|${g.to.oracleId}`;
        const existing = mergedByFamTarget.get(key);
        if (existing) {
          existing.relationCount += g.relationCount;
          if (!existing.events.includes(g.event)) existing.events.push(g.event);
          for (const id of g.memberOracleIds) existing.memberOracleIds.add(id);
        } else {
          mergedByFamTarget.set(key, {
            family: g.family,
            polarity: g.polarity,
            targetOracleId: g.to.oracleId,
            targetCardRef: requireRef(g.to.oracleId),
            events: [g.event],
            relationCount: g.relationCount,
            memberOracleIds: new Set(g.memberOracleIds),
            isAnchor: anchorOracleSet.has(g.to.oracleId),
            isFodder: FODDER_FAMILIES.has(g.family),
          });
        }
      }
      const rankedMerged = [...mergedByFamTarget.values()].sort((a, b) => {
        const aNonFodder = Number(!a.isFodder || a.isAnchor);
        const bNonFodder = Number(!b.isFodder || b.isAnchor);
        if (aNonFodder !== bNonFodder) return bNonFodder - aNonFodder;
        if (a.isAnchor !== b.isAnchor) return Number(b.isAnchor) - Number(a.isAnchor);
        if (b.relationCount !== a.relationCount) return b.relationCount - a.relationCount;
        return (
          a.family.localeCompare(b.family) || a.targetCardRef.localeCompare(b.targetCardRef)
        );
      });
      const selected: typeof rankedMerged = [];
      const selectedKeys = new Set<string>();
      const perFamilyCount = new Map<string, number>();
      const MAX_PER_FAMILY_PASS1 = 4;
      for (const item of rankedMerged) {
        if (selected.length >= 20) break;
        const used = perFamilyCount.get(item.family) ?? 0;
        if (used >= MAX_PER_FAMILY_PASS1) continue;
        perFamilyCount.set(item.family, used + 1);
        selected.push(item);
        selectedKeys.add(`${item.family}|${item.polarity}|${item.targetOracleId}`);
      }
      if (selected.length < 20) {
        for (const item of rankedMerged) {
          if (selected.length >= 20) break;
          const k = `${item.family}|${item.polarity}|${item.targetOracleId}`;
          if (selectedKeys.has(k)) continue;
          selected.push(item);
          selectedKeys.add(k);
        }
      }

      return {
        totalSynergyRelations: mechanisms.relations.filter((r) => r.polarity === "synergy").length,
        totalAntiSynergyRelations: mechanisms.relations.filter((r) => r.polarity === "anti-synergy")
          .length,
        totalChains: mechanisms.chains.length,
        commanderS21EdgeCount,
        topAnchors,
        topEquivalenceGroups: selected.map((g) => ({
          family: g.family,
          polarity: g.polarity,
          targetCardRef: g.targetCardRef,
          event: [...g.events].sort().slice(0, 3).join(", "),
          relationCount: g.relationCount,
          memberCardRefs: [...g.memberOracleIds].sort().slice(0, 12).map(requireRef),
        })),
      };
    })(),
    s23KnownComboRoutes,
    cards,
    rules: {
      maxPackages: 6,
      minMembersPerPackage: 2,
      maxMembersPerPackage: 8,
      zeroFindingsAllowed: true,
      forbidCardScoresAccess: true,
      forbidScoringOrBracketOutput: true,
    },
  };

  const refMap = s25RefMapSchema.parse({
    schemaVersion: "S25RefMap@1",
    snapshotHash: basic.snapshot.contentHash,
    cardRefToOracleId,
    oracleIdToCardRef,
    abilityRefToPointer,
  });

  const requestHash = hash({
    schemaVersion: "S25EngineDiscoveryRequest@1",
    nodeVersion: S25_ENGINE_DISCOVERY_V1_VERSION,
    promptVersion: S25_PROMPT_VERSION,
    ruleReferenceVersion: S25_RULE_REFERENCE_VERSION,
    snapshotHash: basic.snapshot.contentHash,
    basicHandoffHash,
    s21Hash,
    s23Hash,
    promptPacket,
  });

  return {
    schemaVersion: "S25EngineDiscoveryRequest@1",
    nodeId: "S-25",
    nodeVersion: S25_ENGINE_DISCOVERY_V1_VERSION,
    promptVersion: S25_PROMPT_VERSION,
    ruleReferenceVersion: S25_RULE_REFERENCE_VERSION,
    snapshotHash: basic.snapshot.contentHash,
    basicHandoffHash,
    s21Hash,
    s23Hash,
    requestHash,
    anomalySignals,
    refMap,
    promptPacket,
  };
}

/**
 * Deterministically validate and bind an S-25 short-ref draft (from Hydrogen subagent fixture or provider)
 * to a content-addressed `S25EngineDiscoveryResult@1`.
 * Fails fast on any hallucinated card/face/excerpt, uncited deck card mention, forbidden scoring/Bracket content,
 * invalid S-23 route reference, or 0..6 / 2..8 boundary violation.
 */
export function bindS25DraftToDiscoveryResult(params: {
  basic: BasicAnalysisHandoffV7;
  mechanisms: S25MechanismsInput;
  knownCombos: S25KnownCombosInput;
  request: S25EngineDiscoveryRequestBundle;
  rawDraft: unknown;
  provenance: S25Provenance;
  rawResponseText?: string;
  boundAt?: string;
}): S25EngineDiscoveryResult {
  const { basic, mechanisms, knownCombos, request, rawDraft, provenance } = params;
  assertNoForbiddenS25Fields(rawDraft);

  const expectedRequest = buildS25DiscoveryRequest(basic, mechanisms, knownCombos);
  if (request.requestHash !== expectedRequest.requestHash) {
    throw new Error(
      `S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} requestHash mismatch: expected ${expectedRequest.requestHash}, received ${request.requestHash}.`,
    );
  }

  const parsedDraft = s25ModelDraftSchema.parse(rawDraft);
  const parsedProvenance = s25ProvenanceSchema.parse(provenance);
  const rawText = params.rawResponseText ?? JSON.stringify(rawDraft);
  if (!rawText || rawText.trim().length < 2) {
    throw new Error(`S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} empty or truncated rawResponseText.`);
  }

  const factByOracle = new Map(basic.cardFacts.map((c) => [c.oracleId, c]));
  const knownRouteIds = new Set(knownCombos.routeGroups.routes.map((r) => r.routeId));
  const knownRelationIds = new Set(mechanisms.relations.map((r) => r.relationId));
  const nonBasicDeckCards = basic.cardFacts.filter(
    (c) => !(c.faces[0]?.supertypes ?? []).includes("Basic"),
  );

  const normalizeShortCardRef = (rawRef: string): string => {
    const base = rawRef.trim().split(".")[0] ?? "";
    return base.startsWith("C") ? base : `C${base}`;
  };

  const resolveCardRef = (cardRef: string, context: string): string => {
    const normalized = normalizeShortCardRef(cardRef);
    const oracleId = request.refMap.cardRefToOracleId[normalized];
    if (!oracleId || !factByOracle.has(oracleId)) {
      throw new Error(
        `S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} unknown cardRef "${cardRef}" in ${context}.`,
      );
    }
    return oracleId;
  };

  const verifyFaceAndExcerpt = (
    oracleId: string,
    faceIndex: number,
    excerpt: string,
    context: string,
  ): void => {
    const fact = factByOracle.get(oracleId);
    if (!fact) {
      throw new Error(
        `S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} oracleId ${oracleId} outside snapshot in ${context}.`,
      );
    }
    const face = fact.faces.find((f) => f.faceIndex === faceIndex) ?? fact.faces[faceIndex];
    if (!face) {
      throw new Error(
        `S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} invalid faceIndex ${faceIndex} for ${fact.name} (${fact.faces.length} face(s)) in ${context}.`,
      );
    }
    const hay = normalizeForExcerptMatch(
      `${face.name} ${face.typeLine} ${face.manaCost ?? ""} ${face.oracleText}`,
    );
    const needle = normalizeForExcerptMatch(excerpt);
    if (needle.length < 3 || !hay.includes(needle)) {
      throw new Error(
        `S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} oracleExcerpt mismatch for ${fact.name}[face=${faceIndex}] in ${context}: "${excerpt}" not found in face text.`,
      );
    }
  };

  const verifyAbilityRef = (
    oracleId: string,
    abilityRef: string | undefined,
    context: string,
  ): void => {
    if (!abilityRef) return;
    const entry = request.refMap.abilityRefToPointer[abilityRef];
    if (!entry || entry.oracleId !== oracleId) {
      throw new Error(
        `S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} invalid abilityRef "${abilityRef}" for ${oracleId} in ${context}.`,
      );
    }
  };

  const seenEngineIds = new Set<string>();
  const boundPackages: DiscoveredEnginePackage[] = parsedDraft.packages.map((draftPkg, pkgIdx) => {
    const ctxLabel = `packages[${pkgIdx}]`;

    // Resolve and validate members (2..8 unique cards in snapshot)
    const seenMembers = new Set<string>();
    const boundMembers = draftPkg.members.map((m, mIdx) => {
      const oracleId = resolveCardRef(m.cardRef, `${ctxLabel}.members[${mIdx}]`);
      if (seenMembers.has(oracleId)) {
        throw new Error(
          `S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} duplicate member ${m.cardRef} (${oracleId}) in ${ctxLabel}.`,
        );
      }
      seenMembers.add(oracleId);
      const fact = factByOracle.get(oracleId)!;
      for (const aRef of m.abilityRefs) {
        verifyAbilityRef(oracleId, aRef, `${ctxLabel}.members[${mIdx}]`);
      }
      for (const excerpt of m.oracleExcerpts) {
        verifyFaceAndExcerpt(oracleId, m.faceIndex, excerpt, `${ctxLabel}.members[${mIdx}]`);
      }
      return {
        oracleId,
        cardName: fact.name,
        faceIndex: m.faceIndex,
        abilityRefs: [...m.abilityRefs],
        oracleExcerpts: [...m.oracleExcerpts],
        roleInEngine: m.roleInEngine,
      };
    });

    const memberOracleIds = boundMembers.map((m) => m.oracleId);

    // Resolve and validate causalSteps
    const boundSteps = draftPkg.causalSteps.map((step, sIdx) => {
      const actorOracleId = resolveCardRef(step.actorCardRef, `${ctxLabel}.causalSteps[${sIdx}]`);
      const fact = factByOracle.get(actorOracleId)!;
      if (!fact.faces.some((f) => f.faceIndex === step.faceIndex) && !fact.faces[step.faceIndex]) {
        throw new Error(
          `S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} invalid faceIndex ${step.faceIndex} for ${fact.name} in ${ctxLabel}.causalSteps[${sIdx}].`,
        );
      }
      const normalizedAbilityRef = step.abilityRef?.trim() || undefined;
      const normalizedRuleBasis = step.ruleBasis?.trim() || undefined;
      verifyAbilityRef(actorOracleId, normalizedAbilityRef, `${ctxLabel}.causalSteps[${sIdx}]`);
      return {
        stepOrder: step.stepOrder,
        actorOracleId,
        faceIndex: step.faceIndex,
        ...(normalizedAbilityRef ? { abilityRef: normalizedAbilityRef } : {}),
        action: step.action,
        resourceDelta: step.resourceDelta,
        zoneTransition: step.zoneTransition?.trim() || "none",
        ...(normalizedRuleBasis ? { ruleBasis: normalizedRuleBasis } : {}),
      };
    });

    // Resolve and validate evidenceBindings
    const boundEvidence = draftPkg.evidenceBindings.map((ev, eIdx) => {
      const oracleId = resolveCardRef(ev.cardRef, `${ctxLabel}.evidenceBindings[${eIdx}]`);
      const normalizedEvAbilityRef = ev.abilityRef?.trim() || undefined;
      verifyAbilityRef(oracleId, normalizedEvAbilityRef, `${ctxLabel}.evidenceBindings[${eIdx}]`);
      verifyFaceAndExcerpt(
        oracleId,
        ev.faceIndex,
        ev.exactOracleExcerpt,
        `${ctxLabel}.evidenceBindings[${eIdx}]`,
      );
      return {
        oracleId,
        faceIndex: ev.faceIndex,
        ...(normalizedEvAbilityRef ? { abilityRef: normalizedEvAbilityRef } : {}),
        exactOracleExcerpt: ev.exactOracleExcerpt,
        supportsClaim: ev.supportsClaim,
      };
    });

    // Ensure every member has at least one bound evidence entry or verified member excerpt
    const allCitedOracles = new Set<string>([
      ...memberOracleIds,
      ...boundSteps.map((s) => s.actorOracleId),
      ...boundEvidence.map((e) => e.oracleId),
    ]);

    // Validate S-21 and S-23 links
    for (const relId of draftPkg.relationToS21.relatedRelationIds) {
      if (!knownRelationIds.has(relId)) {
        throw new Error(
          `S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} unknown S-21 relationId "${relId}" in ${ctxLabel}.`,
        );
      }
    }
    for (const routeId of draftPkg.relationToS23.linkedComboRouteIds) {
      if (!knownRouteIds.has(routeId)) {
        throw new Error(
          `S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} unknown S-23 linkedComboRouteId "${routeId}" in ${ctxLabel}.`,
        );
      }
    }

    let boundSlotGroups: S25SlotGroup[] | undefined;
    if (draftPkg.slotGroups && draftPkg.slotGroups.length > 0) {
      boundSlotGroups = draftPkg.slotGroups.map((sg, sgIdx) => {
        const oracleIds = [
          ...new Set(
            sg.cardRefs.map((ref, refIdx) => {
              const oid = resolveCardRef(
                ref,
                `${ctxLabel}.slotGroups[${sgIdx}].cardRefs[${refIdx}]`,
              );
              allCitedOracles.add(oid);
              return oid;
            }),
          ),
        ];
        if (sg.mode === "any-one" && sg.requiredDistinctCards > oracleIds.length) {
          throw new Error(
            `S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} slotGroups[${sgIdx}] (${sg.slotLabel}) requires ${sg.requiredDistinctCards} distinct cards from only ${oracleIds.length} unique card(s) in ${ctxLabel}.`,
          );
        }
        return s25SlotGroupSchema.parse({
          slotLabel: sg.slotLabel,
          mode: sg.mode,
          requiredDistinctCards: sg.requiredDistinctCards,
          oracleIds,
        });
      });
    }

    let boundCorrection: S25PrerequisiteCorrection | undefined;
    if (draftPkg.prerequisiteCorrection) {
      if (!knownRouteIds.has(draftPkg.prerequisiteCorrection.targetRouteId)) {
        throw new Error(
          `S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} prerequisiteCorrection references unknown S-23 routeId "${draftPkg.prerequisiteCorrection.targetRouteId}" in ${ctxLabel}.`,
        );
      }
      const missingSlotOracleIds = draftPkg.prerequisiteCorrection.missingSlotCardRefs.map(
        (ref, idx) => {
          const oid = resolveCardRef(
            ref,
            `${ctxLabel}.prerequisiteCorrection.missingSlotCardRefs[${idx}]`,
          );
          allCitedOracles.add(oid);
          return oid;
        },
      );
      boundCorrection = {
        targetRouteId: draftPkg.prerequisiteCorrection.targetRouteId,
        missingRequirementKind: draftPkg.prerequisiteCorrection.missingRequirementKind,
        missingSlotOracleIds,
        correctedOutletKind: draftPkg.prerequisiteCorrection.correctedOutletKind,
        correctionRationale: draftPkg.prerequisiteCorrection.correctionRationale,
      };
    }

    // Prose anti-scoring + named-card evidence grounding checks
    const engineClaimSegments = [
      draftPkg.title,
      draftPkg.summary,
      ...boundMembers.map((m) => m.roleInEngine),
      ...boundSteps.flatMap((s) => [
        s.action,
        s.resourceDelta,
        s.zoneTransition,
        s.ruleBasis ?? "",
      ]),
      ...draftPkg.startupConditions,
      ...draftPkg.sustainedConditions,
      draftPkg.perTurnLimit.detail,
      draftPkg.outlet.detail,
      boundCorrection?.correctionRationale ?? "",
    ].filter((s) => s.length > 0);
    const allProseSegments = [
      ...engineClaimSegments,
      ...draftPkg.interruptionPoints,
      draftPkg.relationToS21.noveltyClaim,
      draftPkg.relationToS23.correctionNote ?? "",
    ].filter((s) => s.length > 0);

    for (const seg of allProseSegments) {
      assertNoForbiddenS25Prose(seg, `${ctxLabel}`);
      if (/\bC[1-9]\d*\b/.test(seg)) {
        throw new Error(
          `S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} raw short cardRef leaked in prose in ${ctxLabel}: "${seg.slice(0, 120)}".`,
        );
      }
    }

    const missingNamed = findMissingNamedEvidenceV2(nonBasicDeckCards, engineClaimSegments, [
      ...allCitedOracles,
    ]);
    if (missingNamed.length > 0) {
      throw new Error(
        `S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} uncited deck card name(s) in ${ctxLabel}: ${missingNamed.join(", ")}.`,
      );
    }

    const engineIdHash = hash({
      engineKind: draftPkg.engineKind,
      members: [...memberOracleIds].sort(),
      title: draftPkg.title.trim().toLowerCase(),
    }).slice(0, 16);
    const engineId = `s25-engine:${engineIdHash}`;
    if (seenEngineIds.has(engineId)) {
      throw new Error(`S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} duplicate engineId ${engineId}.`);
    }
    seenEngineIds.add(engineId);

    return discoveredEnginePackageSchema.parse({
      schemaVersion: "DiscoveredEnginePackage@1",
      engineId,
      title: draftPkg.title,
      engineKind: draftPkg.engineKind,
      summary: draftPkg.summary,
      memberOracleIds,
      members: boundMembers,
      causalSteps: boundSteps,
      resourcesAndZones: draftPkg.resourcesAndZones,
      startupConditions: draftPkg.startupConditions,
      sustainedConditions: draftPkg.sustainedConditions,
      payments: {
        startupManaText: draftPkg.payments.startupManaText?.trim() || null,
        perCycleManaText: draftPkg.payments.perCycleManaText?.trim() || null,
        nonManaPayments: draftPkg.payments.nonManaPayments,
      },
      perTurnLimit: draftPkg.perTurnLimit,
      outlet: draftPkg.outlet,
      commanderDependence: draftPkg.commanderDependence,
      candidateTurnWindow: {
        ...draftPkg.candidateTurnWindow,
        status: "candidate-unverified-by-d14",
      },
      interruptionPoints: draftPkg.interruptionPoints,
      relationToS21: draftPkg.relationToS21,
      relationToS23: {
        status: draftPkg.relationToS23.status,
        linkedComboRouteIds: draftPkg.relationToS23.linkedComboRouteIds,
        ...(draftPkg.relationToS23.correctionNote?.trim()
          ? { correctionNote: draftPkg.relationToS23.correctionNote.trim() }
          : {}),
      },
      ruleReferences: draftPkg.ruleReferences.map((r) => ({
        crNumber: r.crNumber,
        ruleVersion: S25_RULE_REFERENCE_VERSION,
        applicability: r.applicability,
      })),
      evidenceBindings: boundEvidence,
      ...(boundSlotGroups ? { slotGroups: boundSlotGroups } : {}),
      ...(boundCorrection ? { prerequisiteCorrection: boundCorrection } : {}),
      status: "candidate",
    });
  });

  let boundArchetypeHint: z.infer<typeof s25ArchetypeHintSchema> | undefined;
  if (parsedDraft.archetypeHint) {
    assertNoForbiddenS25Prose(
      parsedDraft.archetypeHint.suggestedSubTheme,
      "archetypeHint.suggestedSubTheme",
    );
    assertNoForbiddenS25Prose(parsedDraft.archetypeHint.rationale, "archetypeHint.rationale");
    const evidenceOracleIds = parsedDraft.archetypeHint.evidenceCardRefs.map((ref, idx) =>
      resolveCardRef(ref, `archetypeHint.evidenceCardRefs[${idx}]`),
    );
    const missingHintNamed = findMissingNamedEvidenceV2(
      nonBasicDeckCards,
      [parsedDraft.archetypeHint.suggestedSubTheme, parsedDraft.archetypeHint.rationale],
      evidenceOracleIds,
    );
    if (missingHintNamed.length > 0) {
      throw new Error(
        `S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} uncited card(s) in archetypeHint: ${missingHintNamed.join(", ")}.`,
      );
    }
    boundArchetypeHint = {
      suggestedSubTheme: parsedDraft.archetypeHint.suggestedSubTheme,
      rationale: parsedDraft.archetypeHint.rationale,
      evidenceOracleIds,
    };
  }

  const bindingRecord = s25BindingRecordSchema.parse({
    schemaVersion: "S25BindingRecord@1",
    requestHash: request.requestHash,
    promptVersion: S25_PROMPT_VERSION,
    ruleReferenceVersion: S25_RULE_REFERENCE_VERSION,
    rawResponseSha256: hash(rawText),
    boundAt: params.boundAt ?? parsedProvenance.completedAt,
    validationChecks: [
      "no-card-score-input-bias",
      "no-scoring-or-bracket-output",
      "bounds-0-to-6-packages-and-2-to-8-members",
      "snapshot-membership-and-face-excerpt-grounding",
      "no-uncited-deck-card-names",
      "s21-and-s23-reference-integrity",
    ],
  });

  const body = {
    schemaVersion: "S25EngineDiscoveryResult@1" as const,
    nodeVersion: S25_ENGINE_DISCOVERY_V1_VERSION,
    snapshotHash: basic.snapshot.contentHash,
    basicHandoffHash: request.basicHandoffHash,
    s21Hash: request.s21Hash,
    s23Hash: request.s23Hash,
    requestHash: request.requestHash,
    provenance: parsedProvenance,
    anomalySignals: request.anomalySignals,
    packages: boundPackages,
    ...(boundArchetypeHint ? { archetypeHint: boundArchetypeHint } : {}),
    bindingRecord,
  };

  return s25EngineDiscoveryResultSchema.parse({
    ...body,
    resultHash: hash(body),
  });
}

/**
 * Validate an already-bound `S25EngineDiscoveryResult@1` against current upstream M1/S-21/S-23 inputs.
 * Prevents stale, tampered, or mismatched-parent discovery results from entering M2-HANDOFF.
 */
export function verifyS25DiscoveryResultIntegrity(
  basic: BasicAnalysisHandoffV7,
  mechanisms: S25MechanismsInput,
  knownCombos: S25KnownCombosInput,
  rawResult: unknown,
): S25EngineDiscoveryResult {
  assertNoForbiddenS25Fields(rawResult);
  const parsed = s25EngineDiscoveryResultSchema.parse(rawResult);
  const expectedRequest = buildS25DiscoveryRequest(basic, mechanisms, knownCombos);

  if (parsed.snapshotHash !== basic.snapshot.contentHash) {
    throw new Error(`S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} snapshotHash mismatch.`);
  }
  if (parsed.basicHandoffHash !== expectedRequest.basicHandoffHash) {
    throw new Error(`S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} basicHandoffHash mismatch.`);
  }
  if (parsed.s21Hash !== expectedRequest.s21Hash) {
    throw new Error(`S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} s21Hash mismatch.`);
  }
  if (parsed.s23Hash !== expectedRequest.s23Hash) {
    throw new Error(`S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} s23Hash mismatch.`);
  }
  if (
    parsed.requestHash !== expectedRequest.requestHash ||
    parsed.bindingRecord.requestHash !== expectedRequest.requestHash
  ) {
    throw new Error(
      `S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} requestHash mismatch against current snapshot/S-21/S-23 inputs.`,
    );
  }

  const { resultHash, ...body } = parsed;
  const recomputed = hash(body);
  if (resultHash !== recomputed) {
    throw new Error(
      `S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} resultHash verification failed: payload was modified.`,
    );
  }

  const snapshotOracles = new Set([
    ...basic.snapshot.commanders.map((c) => c.oracleId),
    ...basic.snapshot.mainboard.map((c) => c.oracleId),
  ]);
  const knownRouteIds = new Set(knownCombos.routeGroups.routes.map((r) => r.routeId));
  for (const pkg of parsed.packages) {
    for (const oid of pkg.memberOracleIds) {
      if (!snapshotOracles.has(oid)) {
        throw new Error(
          `S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} package ${pkg.engineId} references oracleId ${oid} outside snapshot.`,
        );
      }
    }
    for (const rid of pkg.relationToS23.linkedComboRouteIds) {
      if (!knownRouteIds.has(rid)) {
        throw new Error(
          `S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} package ${pkg.engineId} references unknown S-23 route ${rid}.`,
        );
      }
    }
    if (
      pkg.prerequisiteCorrection &&
      !knownRouteIds.has(pkg.prerequisiteCorrection.targetRouteId)
    ) {
      throw new Error(
        `S-25@${S25_ENGINE_DISCOVERY_V1_VERSION} package ${pkg.engineId} prerequisiteCorrection targets unknown route ${pkg.prerequisiteCorrection.targetRouteId}.`,
      );
    }
  }

  return parsed;
}

/**
 * Optional provider-api execution adapter for S-25@1.0.0.
 * Strictly fail-fast: no automatic retry, no model/provider switching, no fallback to empty or cached results.
 */
export async function executeS25WithModelProvider(params: {
  basic: BasicAnalysisHandoffV7;
  mechanisms: S25MechanismsInput;
  knownCombos: S25KnownCombosInput;
  provider: ModelProvider;
  modelSnapshot: string;
  maximumOutputTokens?: number;
  timeoutMs?: number;
  reasoningEffort?: import("@/lib/workflow/model-provider-contracts").ModelReasoningEffort;
  forgeCardsByOracle?: ReadonlyMap<string, ForgeCardIR>;
}): Promise<{
  request: S25EngineDiscoveryRequestBundle;
  discovery: S25EngineDiscoveryResult;
  modelResponse: ModelGenerateResponse<S25ModelDraft>;
}> {
  const request = buildS25DiscoveryRequest(params.basic, params.mechanisms, params.knownCombos);
  const unmappedHints = params.forgeCardsByOracle
    ? collectForgeUnmappedOracleHints(params.basic.cardFacts, params.forgeCardsByOracle)
    : [];
  const userContent = [
    "REQUIRED JSON SCHEMA HINT:",
    JSON.stringify(S25_MODEL_DRAFT_SCHEMA_HINT, null, 2),
    "",
    "S25PromptPacket@1:",
    JSON.stringify(request.promptPacket),
    ...(unmappedHints.length > 0
      ? [
          "",
          "UNMAPPED_ORACLE_HINTS (cards with partial/unmapped Forge verbs — read raw Oracle text carefully):",
          JSON.stringify(unmappedHints),
        ]
      : []),
  ].join("\n");

  const modelResponse = await params.provider.generate<S25ModelDraft>({
    promptVersion: S25_PROMPT_VERSION,
    modelSnapshot: params.modelSnapshot,
    messages: [
      { role: "system", content: S25_SYSTEM_PROMPT },
      { role: "user", content: userContent },
    ],
    outputSchema: s25ModelDraftSchema,
    maximumOutputTokens: params.maximumOutputTokens ?? 12_000,
    timeoutMs: params.timeoutMs ?? 90_000,
    ...(params.reasoningEffort !== undefined ? { reasoningEffort: params.reasoningEffort } : {}),
  });

  const rawText =
    typeof modelResponse.rawOutput === "string"
      ? modelResponse.rawOutput
      : JSON.stringify(modelResponse.rawOutput ?? modelResponse.output);

  const completedAt = new Date().toISOString();
  const discovery = bindS25DraftToDiscoveryResult({
    basic: params.basic,
    mechanisms: params.mechanisms,
    knownCombos: params.knownCombos,
    request,
    rawDraft: modelResponse.output,
    rawResponseText: rawText,
    boundAt: completedAt,
    provenance: {
      executionKind: "provider-api",
      agentId: `provider:${params.provider.modelFamily}`,
      modelLabel: modelResponse.modelSnapshot,
      executionProof: true,
      productionPublished: false,
      completedAt,
      providerRequestId: modelResponse.providerRequestId,
      tokenUsage: modelResponse.tokenUsage,
      durationMs: modelResponse.durationMs,
    },
  });

  return { request, discovery, modelResponse };
}

export type ForgeUnmappedOracleHint = {
  oracleId: string;
  cardName: string;
  missingFromForgeCatalog: boolean;
  unmappedAbilityCount: number;
  unmappedVerbs: string[];
  rawOracleText: string;
};

/**
 * Collect deck-level Oracle text hints for cards whose Forge IR has unmapped abilities (~1%)
 * or that fell back outside the Forge catalog, ensuring deck-level LLM nodes (S-24/S-25/A-31)
 * always retain verbatim Oracle text visibility for niche rules.
 */
export function collectForgeUnmappedOracleHints(
  cardFacts: BasicAnalysisHandoffV7["cardFacts"],
  forgeCardsByOracle: ReadonlyMap<string, ForgeCardIR>,
): ForgeUnmappedOracleHint[] {
  const hints: ForgeUnmappedOracleHint[] = [];
  for (const fact of cardFacts) {
    const ir = forgeCardsByOracle.get(fact.oracleId);
    const rawOracleText = fact.faces
      .map((f) => (f.oracleText ?? "").trim())
      .filter(Boolean)
      .join("\n//\n");
    if (!ir) {
      hints.push({
        oracleId: fact.oracleId,
        cardName: fact.name,
        missingFromForgeCatalog: true,
        unmappedAbilityCount: 0,
        unmappedVerbs: [],
        rawOracleText,
      });
      continue;
    }
    const unmappedVerbs: string[] = [];
    let unmappedAbilityCount = 0;
    for (const face of ir.faces) {
      for (const ab of face.abilities) {
        if (!ab.fullyMapped) {
          unmappedAbilityCount += 1;
          for (const op of ab.operations) {
            if (op.op === "unmapped" && op.forgeVerb) unmappedVerbs.push(op.forgeVerb);
          }
        }
      }
      for (const u of face.unmappedAbilities) {
        unmappedAbilityCount += 1;
        unmappedVerbs.push(u.forgeVerb);
      }
    }
    if (unmappedAbilityCount > 0) {
      hints.push({
        oracleId: fact.oracleId,
        cardName: fact.name,
        missingFromForgeCatalog: false,
        unmappedAbilityCount,
        unmappedVerbs: [...new Set(unmappedVerbs)].sort(),
        rawOracleText,
      });
    }
  }
  return hints;
}
