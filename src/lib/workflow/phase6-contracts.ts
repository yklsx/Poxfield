import { z } from "zod";
import {
  analysisClaimSchema,
  bracketAssessmentSchema,
  deckFeatureVectorSchema,
  evidenceConfidenceAssessmentSchema,
  heuristicPowerEstimateSchema,
} from "@/lib/workflow/contracts";
import {
  conflictResolutionResultSchema,
  gamePlanGraphSchema,
} from "@/lib/workflow/phase4-contracts";

export const recommendationCardCandidateSchema = z.object({
  oracleId: z.string().min(1),
  name: z.string().min(1),
  typeLine: z.string().min(1),
  oracleText: z.string().nullable(),
  colorIdentity: z.array(z.enum(["W", "U", "B", "R", "G"])),
  commanderLegal: z.boolean(),
  priceUsd: z.number().nonnegative().nullable(),
}).strict();

export const recommendationConstraintsRequestSchema = z.object({
  schemaVersion: z.literal("RecommendationConstraintsRequest@1"),
  maximumCardPriceUsd: z.number().nonnegative().nullable(),
  protectedOracleIds: z.array(z.string().min(1)),
  candidateAdditions: z.array(z.object({ name: z.string().trim().min(1) }).strict()).min(1),
}).strict().superRefine((value, context) => {
  if (new Set(value.protectedOracleIds).size !== value.protectedOracleIds.length) {
    context.addIssue({ code: "custom", message: "Protected Oracle IDs must be unique.", path: ["protectedOracleIds"] });
  }
  const candidateNames = value.candidateAdditions.map(({ name }) => name.toLocaleLowerCase("en-US"));
  if (new Set(candidateNames).size !== candidateNames.length) {
    context.addIssue({ code: "custom", message: "Candidate addition names must be unique.", path: ["candidateAdditions"] });
  }
});

export const recommendationConstraintsSchema = z.object({
  schemaVersion: z.literal("RecommendationConstraints@2"),
  maximumCardPriceUsd: z.number().nonnegative().nullable(),
  protectedOracleIds: z.array(z.string().min(1)),
  candidateAdditions: z.array(recommendationCardCandidateSchema).min(1),
}).strict().superRefine((value, context) => {
  if (new Set(value.protectedOracleIds).size !== value.protectedOracleIds.length) {
    context.addIssue({ code: "custom", message: "Protected Oracle IDs must be unique.", path: ["protectedOracleIds"] });
  }
  const candidateIds = value.candidateAdditions.map(({ oracleId }) => oracleId);
  if (new Set(candidateIds).size !== candidateIds.length) {
    context.addIssue({ code: "custom", message: "Candidate addition Oracle IDs must be unique.", path: ["candidateAdditions"] });
  }
});

export const deckRecommendationSchema = z.object({
  schemaVersion: z.literal("Recommendation@1"),
  recommendationId: z.string().regex(/^P-50:recommendation:\d+$/),
  summary: z.string().min(1),
  rationale: z.string().min(1),
  add: z.object({
    oracleId: z.string().min(1),
    name: z.string().min(1),
    priceUsd: z.number().nonnegative().nullable(),
  }).strict(),
  remove: z.object({
    oracleId: z.string().min(1),
    name: z.string().min(1),
  }).strict(),
  supportIds: z.array(z.string().min(1)).min(1),
  constraintChecks: z.object({
    colorIdentity: z.literal("passed"),
    commanderLegality: z.literal("passed"),
    budget: z.enum(["passed", "not-configured"]),
    keepList: z.literal("passed"),
  }).strict(),
  requiresNewAttempt: z.literal(true),
  claim: analysisClaimSchema,
}).strict();

export const recommendationSetSchema = z.object({
  schemaVersion: z.literal("RecommendationSet@1"),
  recommendations: z.array(deckRecommendationSchema),
  coverage: z.object({
    candidateAdditions: z.number().int().positive(),
    removableCards: z.number().int().positive(),
    recommendations: z.number().int().nonnegative(),
  }).strict(),
}).strict().superRefine((value, context) => {
  if (value.coverage.recommendations !== value.recommendations.length) {
    context.addIssue({ code: "custom", message: "Recommendation coverage must match the recommendation array." });
  }
});

const reportDeckCardSchema = z.object({
  oracleId: z.string().min(1),
  name: z.string().min(1),
  quantity: z.number().int().positive(),
  zone: z.enum(["command", "main"]),
}).strict();

export const phase6AnalysisReportSchema = z.object({
  schemaVersion: z.literal("AnalysisReport@1"),
  reportVersion: z.literal("1.0.0"),
  runId: z.string().min(1),
  deck: z.object({
    snapshotId: z.string().min(1),
    contentHash: z.string().regex(/^[a-f0-9]{64}$/),
    name: z.string().min(1),
    commanders: z.array(z.object({ oracleId: z.string().min(1), name: z.string().min(1) }).strict()).min(1),
    cards: z.array(reportDeckCardSchema).min(1),
    cardCount: z.number().int().positive(),
  }).strict(),
  gamePlan: gamePlanGraphSchema,
  features: deckFeatureVectorSchema,
  audit: conflictResolutionResultSchema.shape.ledger.shape.coverage,
  assessments: z.object({
    power: heuristicPowerEstimateSchema,
    bracket: bracketAssessmentSchema,
    confidence: evidenceConfidenceAssessmentSchema,
  }).strict(),
  recommendations: recommendationSetSchema,
  trace: z.object({
    claimIds: z.array(z.string().min(1)),
    evidenceIds: z.array(z.string().min(1)),
  }).strict(),
  limitations: z.object({
    powerIsHeuristic: z.literal(true),
    confidenceIsUncalibrated: z.literal(true),
    recommendationsRequireNewAttempt: z.literal(true),
  }).strict(),
}).strict().superRefine((value, context) => {
  if (new Set(value.trace.claimIds).size !== value.trace.claimIds.length) {
    context.addIssue({ code: "custom", message: "Report claim trace must be unique.", path: ["trace", "claimIds"] });
  }
  if (new Set(value.trace.evidenceIds).size !== value.trace.evidenceIds.length) {
    context.addIssue({ code: "custom", message: "Report evidence trace must be unique.", path: ["trace", "evidenceIds"] });
  }
  const cardCount = value.deck.cards.reduce((total, card) => total + card.quantity, 0);
  if (cardCount !== value.deck.cardCount) {
    context.addIssue({ code: "custom", message: "Report card count must equal the embedded deck cards.", path: ["deck", "cardCount"] });
  }
});

export const successfulAnalysisRunSchema = z.object({
  status: z.literal("success"),
  runId: z.string().min(1),
  report: phase6AnalysisReportSchema,
}).strict().superRefine((value, context) => {
  if (value.runId !== value.report.runId) {
    context.addIssue({ code: "custom", message: "Successful run ID must match its report run ID.", path: ["report", "runId"] });
  }
});

const diffCardSchema = z.object({
  oracleId: z.string().min(1),
  name: z.string().min(1),
  quantity: z.number().int().positive(),
}).strict();

export const deckVersionDiffSchema = z.object({
  schemaVersion: z.literal("DeckVersionDiff@1"),
  beforeRunId: z.string().min(1),
  afterRunId: z.string().min(1),
  beforeSnapshotId: z.string().min(1),
  afterSnapshotId: z.string().min(1),
  cards: z.object({
    added: z.array(diffCardSchema),
    removed: z.array(diffCardSchema),
    quantityChanged: z.array(z.object({
      oracleId: z.string().min(1),
      name: z.string().min(1),
      before: z.number().int().nonnegative(),
      after: z.number().int().nonnegative(),
    }).strict()),
  }).strict(),
  assessments: z.object({
    powerPointBefore: z.number().finite(),
    powerPointAfter: z.number().finite(),
    powerPointDelta: z.number().finite(),
    powerIntervalBefore: z.object({ low: z.number().finite(), high: z.number().finite() }).strict(),
    powerIntervalAfter: z.object({ low: z.number().finite(), high: z.number().finite() }).strict(),
    minimumBracketBefore: z.number().int().min(1).max(5),
    minimumBracketAfter: z.number().int().min(1).max(5),
    confidenceBefore: z.enum(["low", "medium", "high"]),
    confidenceAfter: z.enum(["low", "medium", "high"]),
  }).strict(),
}).strict();

export type RecommendationCardCandidate = z.infer<typeof recommendationCardCandidateSchema>;
export type RecommendationConstraintsRequest = z.infer<typeof recommendationConstraintsRequestSchema>;
export type RecommendationConstraints = z.infer<typeof recommendationConstraintsSchema>;
export type DeckRecommendation = z.infer<typeof deckRecommendationSchema>;
export type RecommendationSet = z.infer<typeof recommendationSetSchema>;
export type Phase6AnalysisReport = z.infer<typeof phase6AnalysisReportSchema>;
export type SuccessfulAnalysisRun = z.infer<typeof successfulAnalysisRunSchema>;
export type DeckVersionDiff = z.infer<typeof deckVersionDiffSchema>;
