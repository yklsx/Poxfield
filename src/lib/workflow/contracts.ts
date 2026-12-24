import { z } from "zod";

const versionSchema = z.string().min(1);
const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);
const isoDateSchema = z.string().datetime({ offset: true });

/** Internal policy content identity. Omitted on historical manifests/results. */
export const nodeCacheDependenciesSchema = z.strictObject({
  schemaVersion: z.literal("NodeCacheDependencies@1"),
  contentHashes: z.record(z.string().min(1), sha256Schema)
    .refine(value => Object.keys(value).length > 0, "At least one declared content hash is required."),
});

export const nodeManifestSchema = z.object({
  nodeId: z.string().min(1),
  version: versionSchema,
  kind: z.enum(["deterministic", "semantic", "routing"]),
  responsibility: z.string().min(1),
  inputSchema: z.string().min(1),
  outputSchema: z.string().min(1),
  dependencies: z.array(z.string().min(1)),
  cachePolicy: z.string().min(1),
  cacheDependencies: nodeCacheDependenciesSchema.optional(),
  timeoutMs: z.number().int().positive(),
  failurePolicy: z.literal("abort-workflow"),
  owner: z.string().min(1),
});

export type NodeManifest = z.infer<typeof nodeManifestSchema>;

export const analysisIssueSchema = z.object({
  nodeId: z.string().min(1),
  code: z.string().min(1),
  severity: z.enum(["error", "warning"]),
  message: z.string().min(1),
  path: z.string().min(1).optional(),
  cardOracleId: z.string().min(1).optional(),
  policyVersion: z.string().min(1).optional(),
  details: z.record(z.string(), z.unknown()).optional(),
});

export type AnalysisIssue = z.infer<typeof analysisIssueSchema>;

export class NodeExecutionError extends Error {
  readonly issue: AnalysisIssue;

  constructor(issue: AnalysisIssue) {
    const parsed = analysisIssueSchema.parse(issue);
    super(`${parsed.nodeId}:${parsed.code}: ${parsed.message}`);
    this.name = "NodeExecutionError";
    this.issue = parsed;
  }
}

export const analysisRunRequestSchema = z.object({
  deckId: z.string().min(1),
  sourceRevision: z.string().min(1),
  workflowId: z.string().min(1),
  workflowVersion: versionSchema,
  requestedAt: isoDateSchema,
  locale: z.enum(["zh-CN", "en"]),
  llmPolicy: z.enum(["allowed", "cache-only", "disabled"]),
});

export type AnalysisRunRequest = z.infer<typeof analysisRunRequestSchema>;

export const playerIntentSchema = z.object({
  schemaVersion: z.literal("PlayerIntent@1"),
  declaredBracket: z.number().int().min(1).max(5).optional(),
  gameIntent: z.enum(["exhibition", "social", "optimized", "competitive"]).optional(),
  notes: z.string().trim().min(1).max(2_000).optional(),
}).strict().refine(
  (value) => value.declaredBracket !== undefined || value.gameIntent !== undefined || value.notes !== undefined,
  { message: "PlayerIntent@1 requires at least one declared intent field." },
);

export type PlayerIntent = z.infer<typeof playerIntentSchema>;

export const cardFaceFactSchema = z.object({
  name: z.string().min(1),
  manaCost: z.string().nullable(),
  typeLine: z.string(),
  oracleText: z.string().nullable(),
  colors: z.array(z.string()),
  power: z.string().nullable(),
  toughness: z.string().nullable(),
  loyalty: z.string().nullable(),
});

export type CardFaceFact = z.infer<typeof cardFaceFactSchema>;

export const resolvedDeckCardSchema = z.object({
  oracleId: z.string().min(1),
  name: z.string().min(1),
  quantity: z.number().int().positive(),
  manaValue: z.number().nonnegative(),
  manaCost: z.string().nullable(),
  colors: z.array(z.string()),
  colorIdentity: z.array(z.string()),
  producedMana: z.array(z.string()),
  typeLine: z.string(),
  oracleText: z.string().nullable(),
  keywords: z.array(z.string()),
  layout: z.string(),
  power: z.string().nullable(),
  toughness: z.string().nullable(),
  loyalty: z.string().nullable(),
  legalities: z.record(z.string(), z.string()),
  faceData: z.array(cardFaceFactSchema),
});

export type ResolvedDeckCard = z.infer<typeof resolvedDeckCardSchema>;

export const deckEntrySchema = z.object({
  name: z.string().min(1),
  quantity: z.number().int().positive(),
});

export const deckDraftSchema = z.object({
  name: z.string().min(1),
  commanders: z.array(deckEntrySchema),
  mainboard: z.array(deckEntrySchema),
  sideboard: z.array(deckEntrySchema),
  maybeboard: z.array(deckEntrySchema),
  source: z.object({
    kind: z.enum(["text", "moxfield", "manual"]),
    reference: z.string().min(1).optional(),
  }),
  parseIssues: z.array(z.string()),
});

export type DeckDraft = z.infer<typeof deckDraftSchema>;

export const resolvedDeckDraftSchema = z.object({
  name: z.string().min(1),
  commanders: z.array(resolvedDeckCardSchema),
  mainboard: z.array(resolvedDeckCardSchema),
  unresolvedCardNames: z.array(z.string()),
  ambiguousCardNames: z.array(z.string()),
  source: deckDraftSchema.shape.source,
});

export type ResolvedDeckDraft = z.infer<typeof resolvedDeckDraftSchema>;

export const commanderPolicySchema = z.object({
  version: versionSchema,
  format: z.literal("commander"),
  effectiveFrom: isoDateSchema,
  effectiveThrough: isoDateSchema.nullable(),
  deckSize: z.number().int().positive(),
  maximumCommanders: z.number().int().positive(),
  bannedOracleIds: z.array(z.string()),
});

export type CommanderPolicy = z.infer<typeof commanderPolicySchema>;

export const deckValidationResultSchema = z.object({
  validForAnalysis: z.boolean(),
  errors: z.array(analysisIssueSchema),
  warnings: z.array(analysisIssueSchema),
  policyVersion: versionSchema,
});

export type DeckValidationResult = z.infer<typeof deckValidationResultSchema>;

export const snapshotCardSchema = resolvedDeckCardSchema.extend({
  zone: z.enum(["command", "main"]),
});

export type SnapshotCard = z.infer<typeof snapshotCardSchema>;

export const resolvedDeckSnapshotSchema = z.object({
  snapshotId: z.string().min(1),
  contentHash: sha256Schema,
  name: z.string().min(1),
  commanders: z.array(snapshotCardSchema),
  mainboard: z.array(snapshotCardSchema),
  source: deckDraftSchema.shape.source,
  cardDataVersion: versionSchema,
  policyVersion: versionSchema,
  dataVersions: z.record(z.string(), z.string().min(1)),
  createdAt: isoDateSchema,
});

export type ResolvedDeckSnapshot = z.infer<typeof resolvedDeckSnapshotSchema>;

export const evidenceRefSchema = z.object({
  evidenceId: z.string().min(1),
  sourceType: z.enum([
    "oracle_text",
    "card_field",
    "scryfall_oracle_tag",
    "spellbook",
    "external_data",
    "policy",
    "calculation",
    "user_input",
  ]),
  sourceId: z.string().min(1),
  locator: z.string().min(1),
  excerpt: z.string().optional(),
  relation: z.enum(["supports", "contradicts", "context"]),
});

export type EvidenceRef = z.infer<typeof evidenceRefSchema>;

export const analysisClaimSchema = z.object({
  claimId: z.string().min(1),
  kind: z.enum(["card_role", "synergy", "combo", "game_plan", "risk", "recommendation_context"]),
  subjectIds: z.array(z.string().min(1)).min(1),
  predicate: z.string().min(1),
  object: z.unknown(),
  evidence: z.array(evidenceRefSchema).min(1),
  assumptions: z.array(z.string()),
  uncertaintyReasons: z.array(z.string()),
  source: z.object({
    nodeId: z.string().min(1),
    nodeVersion: versionSchema,
    method: z.enum(["rule", "database", "calculation", "llm"]),
  }),
  review: z.enum(["unreviewed", "supported", "disputed", "rejected"]),
});

export type AnalysisClaim = z.infer<typeof analysisClaimSchema>;

export const abilityLineFactSchema = z.object({
  lineIndex: z.number().int().nonnegative(),
  text: z.string().min(1),
  kind: z.enum(["activated", "triggered", "alternative-cost", "static", "spell"]),
  evidence: evidenceRefSchema,
});

export type AbilityLineFact = z.infer<typeof abilityLineFactSchema>;

export const cardFaceProfileSchema = cardFaceFactSchema.extend({
  faceIndex: z.number().int().nonnegative(),
  supertypes: z.array(z.string()),
  cardTypes: z.array(z.string()),
  subtypes: z.array(z.string()),
  manaSymbols: z.array(z.string()),
  hasVariableMana: z.boolean(),
  hasPhyrexianMana: z.boolean(),
  abilityLines: z.array(abilityLineFactSchema),
});

export type CardFaceProfile = z.infer<typeof cardFaceProfileSchema>;

export const cardFactProfileSchema = z.object({
  oracleId: z.string().min(1),
  name: z.string().min(1),
  quantity: z.number().int().positive(),
  zone: z.enum(["command", "main"]),
  layout: z.string(),
  manaValue: z.number().nonnegative(),
  colorIdentity: z.array(z.string()),
  producedMana: z.array(z.string()),
  keywords: z.array(z.string()),
  extractorVersion: versionSchema,
  cardDataVersion: versionSchema,
  faces: z.array(cardFaceProfileSchema).min(1),
});

export type CardFactProfile = z.infer<typeof cardFactProfileSchema>;

export const nodeMetricsSchema = z.object({
  startedAt: isoDateSchema,
  finishedAt: isoDateSchema,
  durationMs: z.number().nonnegative(),
  cache: z.enum(["hit", "miss", "bypass"]),
  model: z.string().min(1).optional(),
  promptVersion: z.string().min(1).optional(),
  tokenUsage: z
    .object({
      input: z.number().int().nonnegative(),
      output: z.number().int().nonnegative(),
      reasoning: z.number().int().nonnegative().optional(),
      cachedInput: z.number().int().nonnegative().optional(),
    })
    .optional(),
});

const nodeResultBaseSchema = z.object({
  nodeId: z.string().min(1),
  nodeVersion: versionSchema,
  runId: z.string().min(1),
  attempt: z.number().int().positive(),
  inputHash: sha256Schema,
  claims: z.array(analysisClaimSchema),
  issues: z.array(analysisIssueSchema),
  metrics: nodeMetricsSchema,
  dependencies: z.record(z.string(), z.string()),
  contentDependencies: nodeCacheDependenciesSchema.optional(),
});

export function nodeResultSchema<T extends z.ZodType>(outputSchema: T) {
  return z.discriminatedUnion("status", [
    nodeResultBaseSchema.extend({
      status: z.literal("success"),
      outputHash: sha256Schema,
      output: outputSchema,
    }),
    nodeResultBaseSchema.extend({
      status: z.literal("failed"),
      outputHash: z.never().optional(),
      output: z.never().optional(),
      issues: z.array(analysisIssueSchema).min(1),
    }),
  ]);
}

type NodeResultBase = z.infer<typeof nodeResultBaseSchema>;

export type NodeResult<T> = NodeResultBase & (
  | { status: "success"; outputHash: string; output: T }
  | { status: "failed"; outputHash?: never; output?: never }
);

export const featureProvenanceSchema = z.object({
  nodeId: z.string().min(1),
  nodeVersion: versionSchema,
  outputHash: sha256Schema,
  claimIds: z.array(z.string()),
  evidenceIds: z.array(z.string().min(1)),
  locators: z.array(z.string().min(1)).min(1),
}).strict().refine(
  (value) => new Set(value.claimIds).size === value.claimIds.length
    && new Set(value.evidenceIds).size === value.evidenceIds.length
    && new Set(value.locators).size === value.locators.length,
  { message: "Feature provenance references must be unique." },
);

export const deckFeatureSchema = z.object({
  featureId: z.string().regex(/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/),
  value: z.number().finite(),
  unit: z.enum(["count", "ratio", "probability", "turns", "mana_value", "score", "boolean"]),
  status: z.enum(["observed", "derived", "unknown"]),
  purpose: z.enum(["scoring", "diagnostic"]),
  formulaVersion: versionSchema,
  policyVersion: versionSchema.optional(),
  provenance: z.array(featureProvenanceSchema).min(1),
}).strict();

export const deckFeatureVectorSchema = z.object({
  schemaVersion: z.literal("DeckFeatureVector@1"),
  featureCatalogVersion: versionSchema,
  features: z.array(deckFeatureSchema),
  coverage: z.object({
    totalClaims: z.number().int().nonnegative(),
    includedClaims: z.number().int().nonnegative(),
    rejectedClaims: z.number().int().nonnegative(),
    unresolvedClaims: z.number().int().nonnegative(),
    missingEvidenceClaims: z.number().int().nonnegative(),
  }).strict(),
}).strict().superRefine((value, context) => {
  const featureIds = value.features.map(({ featureId }) => featureId);
  if (new Set(featureIds).size !== featureIds.length) {
    context.addIssue({ code: "custom", message: "Feature IDs must be unique.", path: ["features"] });
  }
  if (value.coverage.includedClaims > value.coverage.totalClaims) {
    context.addIssue({
      code: "custom",
      message: "Included claim count cannot exceed total claim count.",
      path: ["coverage", "includedClaims"],
    });
  }
});

export type DeckFeatureVector = z.infer<typeof deckFeatureVectorSchema>;

const powerDimensionsSchema = z.object({
  speed: z.number().finite(),
  consistency: z.number().finite(),
  interaction: z.number().finite(),
  resilience: z.number().finite(),
  winConditionQuality: z.number().finite(),
  resourcePressure: z.number().finite(),
}).strict();

export const heuristicPowerEstimateSchema = z.object({
  schemaVersion: z.literal("HeuristicPowerEstimate@1"),
  method: z.literal("heuristic"),
  calibrationStatus: z.literal("uncalibrated"),
  scoringPolicyVersion: versionSchema,
  scale: z.object({ min: z.number().finite(), max: z.number().finite() }).strict(),
  pointEstimate: z.number().finite(),
  interval: z.object({ low: z.number().finite(), high: z.number().finite() }).strict(),
  dimensions: powerDimensionsSchema,
  sourceFeatureIds: z.array(z.string().min(1)).min(1),
}).strict().superRefine((value, context) => {
  const { min, max } = value.scale;
  if (min >= max) {
    context.addIssue({ code: "custom", message: "Power scale min must be lower than max.", path: ["scale"] });
    return;
  }
  if (value.interval.low > value.interval.high) {
    context.addIssue({ code: "custom", message: "Power interval low must not exceed high.", path: ["interval"] });
  }
  if (value.pointEstimate < value.interval.low || value.pointEstimate > value.interval.high) {
    context.addIssue({ code: "custom", message: "Point estimate must lie inside its interval.", path: ["pointEstimate"] });
  }
  const boundedValues: Array<{ path: string[]; value: number }> = [
    { path: ["pointEstimate"], value: value.pointEstimate },
    { path: ["interval", "low"], value: value.interval.low },
    { path: ["interval", "high"], value: value.interval.high },
    ...Object.entries(value.dimensions).map(([key, child]) => ({ path: ["dimensions", key], value: child })),
  ];
  for (const candidate of boundedValues) {
    if (candidate.value < min || candidate.value > max) {
      context.addIssue({
        code: "custom",
        message: `Power value must be within the declared ${min}–${max} scale.`,
        path: candidate.path,
      });
    }
  }
});

export const powerEstimateSchema = heuristicPowerEstimateSchema;
export type HeuristicPowerEstimate = z.infer<typeof heuristicPowerEstimateSchema>;
export type PowerEstimate = HeuristicPowerEstimate;

export const bracketPolicyHitSchema = z.object({
  hitId: z.string().min(1),
  kind: z.enum(["game-changer", "two-card-combo", "extra-turns", "mass-land-denial", "intent"]),
  policyRuleId: z.string().min(1),
  subjectIds: z.array(z.string().min(1)),
  evidence: z.array(evidenceRefSchema).min(1),
}).strict();

export const bracketAssessmentSchema = z.object({
  schemaVersion: z.literal("BracketAssessment@1"),
  policySnapshotId: z.string().min(1),
  policyVersion: versionSchema,
  minimumBracket: z.number().int().min(1).max(5),
  eligibleBrackets: z.array(z.number().int().min(1).max(5)).min(1),
  recommendedBracket: z.number().int().min(1).max(5).nullable(),
  requiresPlayerIntent: z.boolean(),
  policyHits: z.array(bracketPolicyHitSchema),
}).strict().superRefine((value, context) => {
  if (!value.eligibleBrackets.includes(value.minimumBracket)) {
    context.addIssue({ code: "custom", message: "Eligible brackets must include the minimum bracket.", path: ["eligibleBrackets"] });
  }
  if (new Set(value.eligibleBrackets).size !== value.eligibleBrackets.length) {
    context.addIssue({ code: "custom", message: "Eligible brackets must be unique.", path: ["eligibleBrackets"] });
  }
  if (value.requiresPlayerIntent && value.recommendedBracket !== null) {
    context.addIssue({
      code: "custom",
      message: "A bracket cannot be recommended while player intent is required.",
      path: ["recommendedBracket"],
    });
  }
  if (value.recommendedBracket !== null && !value.eligibleBrackets.includes(value.recommendedBracket)) {
    context.addIssue({ code: "custom", message: "Recommended bracket must be eligible.", path: ["recommendedBracket"] });
  }
});

export const bracketEstimateSchema = bracketAssessmentSchema;
export type BracketAssessment = z.infer<typeof bracketAssessmentSchema>;
export type BracketEstimate = BracketAssessment;

export const evidenceConfidenceAssessmentSchema = z.object({
  schemaVersion: z.literal("EvidenceConfidenceAssessment@1"),
  level: z.enum(["low", "medium", "high"]),
  calibrationStatus: z.literal("uncalibrated"),
  powerInterval: z.object({ low: z.number().finite(), high: z.number().finite() }).strict(),
  diagnostics: z.object({
    evidenceCoverage: z.number().min(0).max(1),
    unresolvedConflicts: z.number().int().nonnegative(),
    stability: z.enum(["unstable", "mixed", "stable"]),
    sensitivity: z.enum(["low", "moderate", "high"]),
  }).strict(),
  reasons: z.array(z.string().min(1)),
}).strict().refine((value) => value.powerInterval.low <= value.powerInterval.high, {
  message: "Power interval low must not exceed high.",
  path: ["powerInterval"],
});

export const confidenceEstimateSchema = evidenceConfidenceAssessmentSchema;
export type EvidenceConfidenceAssessment = z.infer<typeof evidenceConfidenceAssessmentSchema>;
export type ConfidenceEstimate = EvidenceConfidenceAssessment;

const bracketBarometerSchema = z.object({
  bracket: z.number().int().min(1).max(5),
  name: z.string().min(1),
  intent: z.string().min(1),
  expectedMinimumTurns: z.number().int().positive().nullable(),
  gameChangers: z.enum(["excluded", "up-to-three", "up-to-six", "unlimited"]),
  permanentFastMana: z.enum(["excluded", "up-to-three", "unlimited"]).optional(),
  twoCardCombos: z.enum(["excluded", "no-early-game-ending", "unrestricted"]),
  extraTurns: z.enum(["excluded", "max-one-no-chaining", "no-chaining", "unrestricted"]),
  massLandDenial: z.enum(["excluded", "unrestricted"]),
}).strict();

export const commanderBracketPolicySnapshotSchema = z.object({
  schemaVersion: z.literal("CommanderBracketPolicySnapshot@1"),
  snapshotId: z.string().min(1),
  policyVersion: versionSchema,
  status: z.literal("beta"),
  effectiveFrom: z.string().date(),
  capturedAt: isoDateSchema,
  updateMode: z.literal("manual-only"),
  sourceDocument: z.string().min(1),
  sourceDocumentSha256: sha256Schema,
  sources: z.array(z.object({
    title: z.string().min(1),
    url: z.string().url(),
    publishedAt: z.string().date().nullable(),
  }).strict()).min(1),
  brackets: z.array(bracketBarometerSchema).length(5),
  gameChangers: z.array(z.string().min(1)),
  permanentFastManaGameChangers: z.array(z.string().min(1)).optional(),
}).strict().superRefine((value, context) => {
  const brackets = value.brackets.map(({ bracket }) => bracket);
  if (brackets.join(",") !== "1,2,3,4,5") {
    context.addIssue({ code: "custom", message: "Bracket snapshot must contain ordered brackets 1 through 5.", path: ["brackets"] });
  }
  if (new Set(value.gameChangers).size !== value.gameChangers.length) {
    context.addIssue({ code: "custom", message: "Game Changer names must be unique.", path: ["gameChangers"] });
  }
  if (value.permanentFastManaGameChangers) {
    if (new Set(value.permanentFastManaGameChangers).size !== value.permanentFastManaGameChangers.length) {
      context.addIssue({ code: "custom", message: "Permanent Fast Mana Game Changer names must be unique.", path: ["permanentFastManaGameChangers"] });
    }
    const gcSet = new Set(value.gameChangers.map((name) => name.trim().toLowerCase()));
    for (const pfm of value.permanentFastManaGameChangers) {
      if (!gcSet.has(pfm.trim().toLowerCase())) {
        context.addIssue({ code: "custom", message: `Permanent Fast Mana entry "${pfm}" must also appear in gameChangers.`, path: ["permanentFastManaGameChangers"] });
      }
    }
  }
});

export type CommanderBracketPolicySnapshot = z.infer<typeof commanderBracketPolicySnapshotSchema>;

export const analysisReportSchema = z.object({
  reportVersion: versionSchema,
  runId: z.string().min(1),
  snapshotId: z.string().min(1),
  power: powerEstimateSchema,
  bracket: bracketEstimateSchema,
  confidence: confidenceEstimateSchema,
  claims: z.array(analysisClaimSchema),
  recommendations: z.array(z.object({
    recommendationId: z.string().min(1),
    summary: z.string().min(1),
    claimIds: z.array(z.string()).min(1),
  })),
});

export type AnalysisReport = z.infer<typeof analysisReportSchema>;

export const deckAnalysisStateSchema = z.object({
  request: analysisRunRequestSchema,
  snapshot: resolvedDeckSnapshotSchema.optional(),
  nodeResults: z.record(z.string(), nodeResultSchema(z.unknown())),
  acceptedClaims: z.array(analysisClaimSchema),
  rejectedClaims: z.array(analysisClaimSchema),
  features: deckFeatureVectorSchema.optional(),
  estimate: powerEstimateSchema.optional(),
  bracket: bracketEstimateSchema.optional(),
  confidence: confidenceEstimateSchema.optional(),
  report: analysisReportSchema.optional(),
});

export type DeckAnalysisState = z.infer<typeof deckAnalysisStateSchema>;
