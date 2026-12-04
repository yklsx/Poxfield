import { z } from "zod";
import { analysisClaimSchema, evidenceRefSchema } from "@/lib/workflow/contracts";

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);
const isoDateSchema = z.string().datetime({ offset: true });

export const externalDataLicenseSchema = z.object({
  kind: z.enum([
    "synthetic-fixture",
    "data-license",
    "written-permission",
    "public-api-terms",
  ]),
  artifactPath: z.string().min(1),
  attribution: z.string().min(1),
  redistribution: z.enum(["allowed", "restricted", "prohibited"]),
}).strict();

export const externalComboComponentSchema = z.object({
  canonicalName: z.string().min(1),
  aliases: z.array(z.string().min(1)),
}).strict();

export const comboTemplateBindingSchema = z.object({
  templateId: z.number().int().positive(),
  templateName: z.string().min(1),
  oracleId: z.string().min(1),
  cardName: z.string().min(1),
}).strict();

export const externalComboRecordSchema = z.object({
  recordId: z.string().min(1),
  components: z.array(externalComboComponentSchema).min(2),
  templateBindings: z.array(comboTemplateBindingSchema).optional(),
  result: z.string().min(1),
  prerequisites: z.array(z.string().min(1)),
}).strict();

export const externalDataBindingQuerySchema = z.object({
  sourceId: z.string().min(1),
  templateId: z.number().int().positive(),
  endpoint: z.string().url(),
  requestHash: sha256Schema,
  responseHash: sha256Schema,
}).strict();

export const externalDataSnapshotSchema = z.object({
  schemaVersion: z.literal("1.0.0"),
  sourceId: z.string().min(1),
  snapshotVersion: z.string().min(1),
  recordSchemaVersion: z.literal("1.0.0"),
  capturedAt: isoDateSchema,
  contentHash: sha256Schema,
  recordCount: z.number().int().nonnegative(),
  sourceQuery: z.object({
    endpoint: z.string().url(),
    requestHash: sha256Schema,
    responseHash: sha256Schema,
  }).strict().optional(),
  bindingQueries: z.array(externalDataBindingQuerySchema).optional(),
  license: externalDataLicenseSchema,
  records: z.array(externalComboRecordSchema),
}).strict();

export const comboCandidateSchema = z.object({
  schemaVersion: z.literal("1.0.0"),
  candidateId: z.string().regex(/^combo-candidate:[a-f0-9]{64}$/),
  sourceId: z.string().min(1),
  sourceSnapshotVersion: z.string().min(1),
  sourceContentHash: sha256Schema,
  sourceRecordId: z.string().min(1),
  sourceLicense: externalDataLicenseSchema,
  componentOracleIds: z.array(z.string().min(1)).min(2),
  componentNames: z.array(z.string().min(1)).min(2),
  templateBindings: z.array(comboTemplateBindingSchema).optional(),
  result: z.string().min(1),
  prerequisites: z.array(z.string().min(1)),
  evidence: evidenceRefSchema,
}).strict().superRefine((candidate, context) => {
  if (candidate.componentOracleIds.length !== candidate.componentNames.length) {
    context.addIssue({
      code: "custom",
      message: "Combo candidate component identities and names must have equal length.",
    });
  }
  if (new Set(candidate.componentOracleIds).size !== candidate.componentOracleIds.length) {
    context.addIssue({
      code: "custom",
      message: "A combo candidate cannot reuse one deck card for multiple components.",
    });
  }
});

export const comboZoneSchema = z.enum([
  "command",
  "library",
  "hand",
  "battlefield",
  "graveyard",
  "exile",
  "stack",
]);

export const comboFeasibilityEvaluationSchema = z.object({
  schemaVersion: z.literal("1.0.0"),
  candidateId: z.string().regex(/^combo-candidate:[a-f0-9]{64}$/),
  sourceMatch: z.object({
    status: z.literal("matched"),
    sourceId: z.string().min(1),
    sourceSnapshotVersion: z.string().min(1),
    sourceContentHash: sha256Schema,
    sourceRecordId: z.string().min(1),
  }).strict(),
  verdict: z.enum(["verified", "rejected", "unresolved"]),
  requiredZones: z.array(z.object({
    oracleId: z.string().min(1),
    zone: comboZoneSchema,
  }).strict()),
  prerequisites: z.array(z.string()),
  costs: z.array(z.string()),
  steps: z.array(z.object({
    sequence: z.number().int().positive(),
    instruction: z.string().min(1),
  }).strict()),
  result: z.string(),
  interactionPoints: z.array(z.string()),
  reasons: z.array(z.string()),
  claim: analysisClaimSchema,
}).strict();

export const comboFeasibilityResultSchema = z.object({
  schemaVersion: z.literal("1.0.0"),
  evaluations: z.array(comboFeasibilityEvaluationSchema),
  coverage: z.object({
    total: z.number().int().nonnegative(),
    verified: z.number().int().nonnegative(),
    rejected: z.number().int().nonnegative(),
    unresolved: z.number().int().nonnegative(),
  }).strict(),
}).strict();

export const gamePlanStageNameSchema = z.enum([
  "opening",
  "development",
  "win",
  "recovery",
]);

export const gamePlanStageSchema = z.object({
  stage: gamePlanStageNameSchema,
  summary: z.string().min(1),
  actions: z.array(z.string().min(1)).min(1),
  supportIds: z.array(z.string().min(1)).min(1),
  claim: analysisClaimSchema,
}).strict();

export const gamePlanDependencySchema = z.object({
  dependencyId: z.string().regex(/^S-24:dependency:\d+$/),
  description: z.string().min(1),
  supportIds: z.array(z.string().min(1)).min(1),
  claim: analysisClaimSchema,
}).strict();

export const gamePlanBottleneckSchema = z.object({
  bottleneckId: z.string().regex(/^S-24:bottleneck:\d+$/),
  description: z.string().min(1),
  mitigation: z.string().min(1),
  supportIds: z.array(z.string().min(1)).min(1),
  claim: analysisClaimSchema,
}).strict();

export const gamePlanGraphSchema = z.object({
  schemaVersion: z.literal("1.0.0"),
  stages: z.array(gamePlanStageSchema).length(4),
  keyDependencies: z.array(gamePlanDependencySchema).min(1),
  bottlenecks: z.array(gamePlanBottleneckSchema).min(1),
  coverage: z.object({
    supportedPhase3Claims: z.number().int().nonnegative(),
    verifiedCombos: z.number().int().nonnegative(),
    availableSupportUnits: z.number().int().positive(),
    usedSupportUnits: z.number().int().positive(),
  }).strict(),
}).strict().superRefine((graph, context) => {
  const expectedStages = gamePlanStageNameSchema.options;
  const actualStages = graph.stages.map((stage) => stage.stage);
  if (new Set(actualStages).size !== expectedStages.length
    || expectedStages.some((stage) => !actualStages.includes(stage))) {
    context.addIssue({ code: "custom", message: "Game plan must contain every required stage exactly once." });
  }
  if (graph.coverage.usedSupportUnits > graph.coverage.availableSupportUnits) {
    context.addIssue({ code: "custom", message: "Used support count cannot exceed available support count." });
  }
});

export const criticClaimOriginSchema = z.enum([
  "phase3-reviewed",
  "combo-feasibility",
  "game-plan",
]);

export const criticPriorDispositionSchema = z.enum([
  "supported",
  "disputed",
  "rejected",
  "verified",
  "unresolved",
  "unreviewed",
]);

export const criticClaimInventoryItemSchema = z.object({
  origin: criticClaimOriginSchema,
  priorDisposition: criticPriorDispositionSchema,
  claim: analysisClaimSchema,
}).strict();

export const criticFindingKindSchema = z.enum([
  "omission",
  "contradiction",
  "overstatement",
]);

export const criticFindingSchema = z.object({
  findingId: z.string().regex(/^A-31:finding:\d+$/),
  kind: criticFindingKindSchema,
  severity: z.enum(["warning", "critical"]),
  claimIds: z.array(z.string().min(1)).min(1),
  evidenceIds: z.array(z.string().min(1)).min(1),
  rationale: z.string().min(1),
}).strict();

export const criticConflictPacketSchema = z.object({
  packetId: z.string().regex(/^A-31:packet:\d+$/),
  findingId: z.string().regex(/^A-31:finding:\d+$/),
  kind: criticFindingKindSchema,
  severity: z.enum(["warning", "critical"]),
  claimIds: z.array(z.string().min(1)).min(1),
  claims: z.array(analysisClaimSchema).min(1),
  evidence: z.array(evidenceRefSchema).min(1),
  rationale: z.string().min(1),
}).strict();

export const criticResultSchema = z.object({
  schemaVersion: z.literal("1.0.0"),
  claimInventory: z.array(criticClaimInventoryItemSchema).min(1),
  findings: z.array(criticFindingSchema),
  conflictPackets: z.array(criticConflictPacketSchema),
  coverage: z.object({
    total: z.number().int().positive(),
    clear: z.number().int().nonnegative(),
    flagged: z.number().int().nonnegative(),
    phase3: z.number().int().nonnegative(),
    comboFeasibility: z.number().int().nonnegative(),
    gamePlan: z.number().int().nonnegative(),
  }).strict(),
}).strict().superRefine((result, context) => {
  if (result.coverage.clear + result.coverage.flagged !== result.coverage.total) {
    context.addIssue({ code: "custom", message: "Critic clear and flagged coverage must equal total." });
  }
  if (result.coverage.phase3 + result.coverage.comboFeasibility + result.coverage.gamePlan !== result.coverage.total) {
    context.addIssue({ code: "custom", message: "Critic origin coverage must equal total." });
  }
  if (result.claimInventory.length !== result.coverage.total) {
    context.addIssue({ code: "custom", message: "Critic inventory length must equal total coverage." });
  }
  if (result.findings.length !== result.conflictPackets.length) {
    context.addIssue({ code: "custom", message: "Every critic finding must have one conflict packet." });
  }
});

export const finalClaimDispositionSchema = z.enum([
  "supported",
  "resolved",
  "rejected",
  "unresolved",
]);

export const conflictResolutionDecisionSchema = z.object({
  claimId: z.string().min(1),
  disposition: z.enum(["uphold", "reject", "unresolved"]),
  evidenceIds: z.array(z.string().min(1)).min(1),
  rationale: z.string().min(1),
}).strict();

export const conflictResolutionSchema = z.object({
  resolutionId: z.string().regex(/^A-32:resolution:\d+$/),
  packetId: z.string().regex(/^A-31:packet:\d+$/),
  decisions: z.array(conflictResolutionDecisionSchema).min(1),
  rationale: z.string().min(1),
}).strict();

export const claimDispositionLedgerEntrySchema = z.object({
  claimId: z.string().min(1),
  claim: analysisClaimSchema,
  disposition: finalClaimDispositionSchema,
  source: z.enum(["prior-review", "critic-clear", "conflict-resolution"]),
  resolutionIds: z.array(z.string().regex(/^A-32:resolution:\d+$/)),
  evidenceIds: z.array(z.string().min(1)).min(1),
}).strict();

export const claimDispositionLedgerSchema = z.object({
  schemaVersion: z.literal("1.0.0"),
  entries: z.array(claimDispositionLedgerEntrySchema).min(1),
  coverage: z.object({
    total: z.number().int().positive(),
    supported: z.number().int().nonnegative(),
    resolved: z.number().int().nonnegative(),
    rejected: z.number().int().nonnegative(),
    unresolved: z.number().int().nonnegative(),
  }).strict(),
}).strict().superRefine((ledger, context) => {
  const coverageTotal = ledger.coverage.supported + ledger.coverage.resolved
    + ledger.coverage.rejected + ledger.coverage.unresolved;
  if (coverageTotal !== ledger.coverage.total || ledger.entries.length !== ledger.coverage.total) {
    context.addIssue({ code: "custom", message: "Claim disposition coverage must equal the ledger inventory." });
  }
});

export const conflictResolutionResultSchema = z.object({
  schemaVersion: z.literal("1.0.0"),
  resolutions: z.array(conflictResolutionSchema),
  ledger: claimDispositionLedgerSchema,
  coverage: z.object({
    packets: z.number().int().nonnegative(),
    resolvedPackets: z.number().int().nonnegative(),
    modelCalls: z.union([z.literal(0), z.literal(1)]),
  }).strict(),
}).strict().superRefine((result, context) => {
  if (result.resolutions.length !== result.coverage.packets
    || result.coverage.resolvedPackets !== result.coverage.packets) {
    context.addIssue({ code: "custom", message: "Every conflict packet must have exactly one resolution." });
  }
  if ((result.coverage.packets === 0 && result.coverage.modelCalls !== 0)
    || (result.coverage.packets > 0 && result.coverage.modelCalls !== 1)) {
    context.addIssue({ code: "custom", message: "Conflict resolution model calls must match the no-conflict fast path." });
  }
});

export type ExternalDataLicense = z.infer<typeof externalDataLicenseSchema>;
export type ExternalComboRecord = z.infer<typeof externalComboRecordSchema>;
export type ExternalDataSnapshot = z.infer<typeof externalDataSnapshotSchema>;
export type ComboCandidate = z.infer<typeof comboCandidateSchema>;
export type ComboZone = z.infer<typeof comboZoneSchema>;
export type ComboFeasibilityEvaluation = z.infer<typeof comboFeasibilityEvaluationSchema>;
export type ComboFeasibilityResult = z.infer<typeof comboFeasibilityResultSchema>;
export type GamePlanStageName = z.infer<typeof gamePlanStageNameSchema>;
export type GamePlanStage = z.infer<typeof gamePlanStageSchema>;
export type GamePlanDependency = z.infer<typeof gamePlanDependencySchema>;
export type GamePlanBottleneck = z.infer<typeof gamePlanBottleneckSchema>;
export type GamePlanGraph = z.infer<typeof gamePlanGraphSchema>;
export type CriticClaimOrigin = z.infer<typeof criticClaimOriginSchema>;
export type CriticPriorDisposition = z.infer<typeof criticPriorDispositionSchema>;
export type CriticClaimInventoryItem = z.infer<typeof criticClaimInventoryItemSchema>;
export type CriticFindingKind = z.infer<typeof criticFindingKindSchema>;
export type CriticFinding = z.infer<typeof criticFindingSchema>;
export type CriticConflictPacket = z.infer<typeof criticConflictPacketSchema>;
export type CriticResult = z.infer<typeof criticResultSchema>;
export type FinalClaimDisposition = z.infer<typeof finalClaimDispositionSchema>;
export type ConflictResolutionDecision = z.infer<typeof conflictResolutionDecisionSchema>;
export type ConflictResolution = z.infer<typeof conflictResolutionSchema>;
export type ClaimDispositionLedgerEntry = z.infer<typeof claimDispositionLedgerEntrySchema>;
export type ClaimDispositionLedger = z.infer<typeof claimDispositionLedgerSchema>;
export type ConflictResolutionResult = z.infer<typeof conflictResolutionResultSchema>;
