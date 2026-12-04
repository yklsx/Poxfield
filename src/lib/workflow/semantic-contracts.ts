import { z } from "zod";
import { analysisClaimSchema, evidenceRefSchema } from "@/lib/workflow/contracts";
import {
  getRoleAncestors,
  semanticCardRoleSchema,
} from "@/lib/workflow/role-taxonomy";

export { semanticCardRoleSchema } from "@/lib/workflow/role-taxonomy";

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);

export const ROLE_FACET_TARGETS = [
  "self", "controller", "opponent", "each-opponent", "player", "spell", "ability",
  "permanent", "creature", "artifact", "enchantment", "planeswalker", "land",
  "graveyard", "card", "token", "commander", "other",
] as const;
export const ROLE_FACET_METHODS = [
  "add-mana", "search", "draw", "select", "counter", "destroy", "exile", "bounce",
  "sacrifice", "damage", "prevent", "protect", "create", "copy", "mill", "discard",
  "reanimate", "cast", "cost-reduce", "tap", "untap", "replace", "other",
  "enable", "amplify", "restrict", "grant", "transform", "put", "return", "reveal",
  "play", "attack", "block", "gain-life", "lose-life", "modify", "double", "proliferate",
] as const;
export const ROLE_FACET_SCOPES = [
  "self", "single", "multiple", "all", "asymmetric", "each-opponent",
] as const;
export const ROLE_FACET_TIMINGS = [
  "spell", "activated", "triggered", "static", "replacement", "special-action",
] as const;

export const semanticRoleFacetsSchema = z.object({
  targets: z.array(z.enum(ROLE_FACET_TARGETS)).max(8),
  methods: z.array(z.enum(ROLE_FACET_METHODS)).max(8),
  scopes: z.array(z.enum(ROLE_FACET_SCOPES)).max(4),
  timings: z.array(z.enum(ROLE_FACET_TIMINGS)).max(4),
}).strict();

export const semanticRoleAssignmentSchema = z.object({
  role: semanticCardRoleSchema,
  ancestors: z.array(z.string().min(1)),
  importance: z.enum(["primary", "secondary"]),
  facets: semanticRoleFacetsSchema,
  conditions: z.array(z.string()),
  claim: analysisClaimSchema,
}).strict().superRefine((assignment, context) => {
  if (JSON.stringify(assignment.ancestors) !== JSON.stringify(getRoleAncestors(assignment.role))) {
    context.addIssue({
      code: "custom",
      path: ["ancestors"],
      message: "Role ancestors must exactly match the deterministic taxonomy path.",
    });
  }
});

export const semanticResourceRelationSchema = z.object({
  resource: z.string().min(1),
  direction: z.enum(["provides", "wants"]),
  scope: z.enum(["self-only", "own-effect-only", "external-compatible"]),
  frequency: z.enum(["once", "repeatable", "conditional"]),
  zones: z.array(z.string().min(1)),
  conditions: z.array(z.string().min(1)),
  evidenceLocators: z.array(z.string().min(1)).min(1),
}).strict();

export const deckWantSchema = z.object({
  predicate: z.string().min(1),
  object: z.record(z.string(), z.unknown()),
  conditions: z.array(z.string().min(1)),
  evidenceLocators: z.array(z.string().min(1)).min(1),
}).strict();

export type SemanticResourceRelation = z.infer<typeof semanticResourceRelationSchema>;

function validateResourceRelations(
  relations: SemanticResourceRelation[],
  context: z.RefinementCtx,
): void {
  const byIdentity = new Map<string, SemanticResourceRelation>();
  for (const relation of relations) {
    const identity = [relation.resource, relation.direction, relation.scope].join("\0");
    const previous = byIdentity.get(identity);
    if (!previous) {
      byIdentity.set(identity, relation);
      continue;
    }
    if (previous.frequency !== relation.frequency) {
      context.addIssue({
        code: "custom",
        message: "Resource relations with the same resource, direction, and scope cannot contradict frequency.",
      });
    } else if (JSON.stringify(previous) === JSON.stringify(relation)) {
      context.addIssue({ code: "custom", message: "Resource relations cannot contain exact duplicates." });
    }
  }
}

function validateRoleClaims(
  oracleId: string,
  roles: Array<z.infer<typeof semanticRoleAssignmentSchema>>,
  context: z.RefinementCtx,
): void {
  const primaryCount = roles.filter((role) => role.importance === "primary").length;
  const secondaryCount = roles.filter((role) => role.importance === "secondary").length;
  if (primaryCount !== 1) {
    context.addIssue({ code: "custom", message: "Semantic roles require exactly one primary role." });
  }
  if (secondaryCount > 3) {
    context.addIssue({ code: "custom", message: "Semantic roles allow at most three secondary roles." });
  }
  for (const role of roles) {
    if (role.claim.kind !== "card_role") {
      context.addIssue({ code: "custom", message: "Semantic roles require card_role claims." });
    }
    if (!role.claim.subjectIds.includes(oracleId)) {
      context.addIssue({ code: "custom", message: "Role claims must include the profile oracleId." });
    }
    if (!role.claim.evidence.some((item) => item.sourceId === oracleId)) {
      context.addIssue({ code: "custom", message: "Every role must cite evidence from its subject card." });
    }
  }
}

export const intrinsicCardSemanticsSchema = z.object({
  schemaVersion: z.literal("1.0.0"),
  semanticSchemaVersion: z.literal("3.0.0"),
  roleTaxonomyVersion: z.literal("1.0.0"),
  oracleId: z.string().min(1),
  cardDataVersion: z.string().min(1),
  profileVersion: z.string().min(1),
  promptVersion: z.string().min(1),
  modelFamily: z.string().min(1),
  modelSnapshot: z.string().min(1),
  roles: z.array(semanticRoleAssignmentSchema).min(1).max(4),
  mechanics: z.array(z.string().min(1)),
  resourcesIn: z.array(z.string().min(1)),
  resourcesOut: z.array(z.string().min(1)),
  zones: z.array(z.enum([
    "command",
    "library",
    "hand",
    "battlefield",
    "graveyard",
    "exile",
    "stack",
  ])),
  timing: z.array(z.string().min(1)),
  constraints: z.array(z.string().min(1)),
  unresolvedQuestions: z.array(z.string().min(1)),
  relations: z.array(semanticResourceRelationSchema),
  deckWants: z.array(deckWantSchema),
}).strict().superRefine((profile, context) => {
  validateRoleClaims(profile.oracleId, profile.roles, context);
  validateResourceRelations(profile.relations, context);
});

export const contextualCardRoleSchema = z.object({
  schemaVersion: z.literal("1.0.0"),
  roleTaxonomyVersion: z.literal("1.0.0"),
  oracleId: z.string().min(1),
  intrinsicOutputHash: sha256Schema,
  snapshotContextHash: sha256Schema,
  profileVersion: z.string().min(1),
  promptVersion: z.string().min(1),
  modelFamily: z.string().min(1),
  modelSnapshot: z.string().min(1),
  roles: z.array(semanticRoleAssignmentSchema).min(1).max(4),
  commanderRelevance: z.array(z.string().min(1)),
  unresolvedQuestions: z.array(z.string().min(1)),
}).strict().superRefine((profile, context) => {
  validateRoleClaims(profile.oracleId, profile.roles, context);
});

export const cardSemanticProfileSchema = z.object({
  schemaVersion: z.literal("1.0.0"),
  profileVersion: z.string().min(1),
  intrinsic: intrinsicCardSemanticsSchema,
  contextual: contextualCardRoleSchema,
}).strict().superRefine((profile, context) => {
  if (profile.intrinsic.oracleId !== profile.contextual.oracleId) {
    context.addIssue({ code: "custom", message: "Intrinsic and contextual artifacts must describe the same card." });
  }
});

export const synergyCandidateSchema = z.object({
  schemaVersion: z.literal("1.0.0"),
  candidateId: z.string().min(1),
  oracleIds: z.tuple([z.string().min(1), z.string().min(1)]),
  direction: z.enum(["a-to-b", "b-to-a", "bidirectional", "undetermined"]),
  reasons: z.array(z.string().min(1)).min(1),
  upstreamHashes: z.array(sha256Schema).min(1),
}).strict().superRefine((candidate, context) => {
  if (candidate.oracleIds[0] === candidate.oracleIds[1]) {
    context.addIssue({ code: "custom", message: "A candidate requires two distinct cards." });
  }
});

export const synergyRelationKindSchema = z.enum([
  "resource-flow",
  "cost-reduction",
  "trigger-amplification",
  "zone-enablement",
  "protection",
  "redundancy",
  "commander-dependency",
  "anti-synergy",
]);

export const synergyEdgeSchema = z.object({
  schemaVersion: z.literal("2.0.0"),
  edgeId: z.string().min(1),
  oracleIds: z.tuple([z.string().min(1), z.string().min(1)]),
  direction: z.enum(["a-to-b", "b-to-a", "bidirectional"]),
  relation: synergyRelationKindSchema,
  conditions: z.array(z.string()),
  claim: analysisClaimSchema,
}).strict().superRefine((edge, context) => {
  const [first, second] = edge.oracleIds;
  if (first === second) {
    context.addIssue({ code: "custom", message: "A synergy edge requires two distinct cards." });
  }
  if (edge.claim.kind !== "synergy") {
    context.addIssue({ code: "custom", message: "A synergy edge requires a synergy claim." });
  }
  if (!edge.claim.subjectIds.includes(first) || !edge.claim.subjectIds.includes(second)) {
    context.addIssue({ code: "custom", message: "The synergy claim must name both endpoints." });
  }
  const evidenceSources = new Set(edge.claim.evidence.map((item) => item.sourceId));
  if (!evidenceSources.has(first) || !evidenceSources.has(second)) {
    context.addIssue({ code: "custom", message: "A synergy edge requires evidence from both endpoints." });
  }
});

export const rejectedSynergyCandidateSchema = z.object({
  candidateId: z.string().min(1),
  reasons: z.array(z.string().min(1)).min(1),
}).strict();

export const synergyAnalysisResultSchema = z.object({
  schemaVersion: z.literal("2.0.0"),
  edges: z.array(synergyEdgeSchema),
  rejectedCandidates: z.array(rejectedSynergyCandidateSchema),
}).strict();

export const reviewedClaimSchema = z.object({
  claim: analysisClaimSchema,
  verdict: z.enum(["supported", "disputed", "rejected"]),
  reasons: z.array(z.string().min(1)).min(1),
  reviewEvidence: z.array(evidenceRefSchema),
  reviewer: z.object({
    nodeId: z.literal("A-30"),
    nodeVersion: z.string().min(1),
  }).strict(),
}).strict();

export const evidenceCoverageSchema = z.object({
  total: z.number().int().nonnegative(),
  supported: z.number().int().nonnegative(),
  disputed: z.number().int().nonnegative(),
  rejected: z.number().int().nonnegative(),
}).strict().superRefine((coverage, context) => {
  if (coverage.supported + coverage.disputed + coverage.rejected !== coverage.total) {
    context.addIssue({ code: "custom", message: "Evidence coverage verdict counts must equal total." });
  }
});

export const evidenceReviewResultSchema = z.object({
  schemaVersion: z.literal("1.0.0"),
  reviewedClaims: z.array(reviewedClaimSchema),
  coverage: evidenceCoverageSchema,
}).strict();

export const semanticBudgetPolicySchema = z.object({
  version: z.string().min(1),
  maximumClaimsPerCard: z.number().int().positive().max(12),
  maximumEvidenceRefsPerClaim: z.number().int().positive().max(4),
  maximumExcerptCharacters: z.number().int().positive().max(280),
  maximumCardsPerModelCall: z.number().int().positive().max(12),
  maximumModelCallsPerDeck: z.number().int().positive().max(48),
  maximumConcurrentModelCalls: z.number().int().positive().max(6),
  maximumNodeDurationMs: z.number().int().positive().max(300_000),
  maximumOutputTokensPerCall: z.number().int().positive().max(6_000),
}).strict();

export type IntrinsicCardSemantics = z.infer<typeof intrinsicCardSemanticsSchema>;
export type DeckWant = z.infer<typeof deckWantSchema>;
export type ContextualCardRole = z.infer<typeof contextualCardRoleSchema>;
export type CardSemanticProfile = z.infer<typeof cardSemanticProfileSchema>;
export type SynergyCandidate = z.infer<typeof synergyCandidateSchema>;
export type SynergyRelationKind = z.infer<typeof synergyRelationKindSchema>;
export type SynergyEdge = z.infer<typeof synergyEdgeSchema>;
export type SynergyAnalysisResult = z.infer<typeof synergyAnalysisResultSchema>;
export type ReviewedClaim = z.infer<typeof reviewedClaimSchema>;
export type EvidenceReviewResult = z.infer<typeof evidenceReviewResultSchema>;
export type SemanticBudgetPolicy = z.infer<typeof semanticBudgetPolicySchema>;
