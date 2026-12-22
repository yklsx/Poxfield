import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  reviewedContextInputSchema,
  reviewedContextReceiptSchema,
  verifyReviewedAnalysisContext,
} from "../audit/review-context";

type Endpoint = { oracleId: string; definitionId: string | null; pointer: string };
export type RoleContextSources = {
  commanderOracleIds: string[];
  activeOracleIds: string[];
  relations: Array<{
    relationId: string;
    polarity: string;
    reliabilityTier: string;
    from: Endpoint;
    to: Endpoint;
  }>;
  finalPaths: Array<{
    claimId: string;
    verdict: string;
    revisedByReview: boolean;
    keySlotOracleIds: string[];
    evidenceOracleIds: string[];
  }>;
  initialPaths: Array<{ claimId: string; evidence: Endpoint[] }>;
  planEntries: Array<{
    sourceId: string;
    kind: string;
    finalVerdict: string;
    dependencyBlocked: boolean;
  }>;
};
type RoleUse = {
  oracleId: string;
  definitionId: string;
  locator: string;
  channel: string;
  modeId?: string;
  instructionLocators?: string[];
};
type Binding = {
  status: "bound" | "unrelated" | "unquantified";
  sourceIds: string[];
  pendingSourceIds: string[];
  reasons: string[];
};
export const ROLE_CONTEXT_EVIDENCE_POLICY = Object.freeze({
  version: "RoleContextEvidencePolicy@1",
  scope: "structural-role-context-evidence",
  numericContribution: "unassigned",
  endpoint: "beneficiary-use",
  revisedPlanAbilityEvidence: "requires-new-binding",
});

function matchesUse(use: RoleUse, endpoint: Endpoint) {
  return (
    endpoint.oracleId === use.oracleId &&
    endpoint.definitionId === use.definitionId &&
    (endpoint.pointer === use.locator ||
      Boolean(use.instructionLocators?.includes(endpoint.pointer)))
  );
}
function binding(sourceIds: string[], pendingSourceIds: string[], reasons: string[]): Binding {
  const sorted = (values: string[]) => [...new Set(values)].sort();
  return {
    status: sourceIds.length ? "bound" : pendingSourceIds.length ? "unquantified" : "unrelated",
    sourceIds: sorted(sourceIds),
    pendingSourceIds: sorted(pendingSourceIds),
    reasons: sorted(reasons),
  };
}

/** Structural relevance only. This does not establish a payable turn window,
 * trigger frequency, increased output, or an additional scoring owner. */
export function bindRoleUseContext(use: RoleUse, sources: RoleContextSources) {
  const active = new Set(sources.activeOracleIds),
    commanders = new Set(sources.commanderOracleIds);
  const commanderIds: string[] = [],
    commanderPending: string[] = [],
    commanderReasons: string[] = [];
  for (const relation of sources.relations) {
    if (relation.polarity !== "synergy" || relation.to.oracleId !== use.oracleId) continue;
    if (!commanders.has(relation.from.oracleId) && !commanders.has(relation.to.oracleId)) continue;
    const reasons: string[] = [];
    if (!active.has(relation.from.oracleId) || !active.has(relation.to.oracleId))
      reasons.push("inactive-mechanism-member");
    if (!matchesUse(use, relation.to)) reasons.push("beneficiary-ability-or-instruction-not-bound");
    if (relation.reliabilityTier !== "unconditional")
      reasons.push("mechanism-conditions-not-resolved");
    if (reasons.length) {
      commanderPending.push(relation.relationId);
      commanderReasons.push(...reasons);
    } else commanderIds.push(relation.relationId);
  }
  const planIds: string[] = [],
    planPending: string[] = [],
    planReasons: string[] = [];
  for (const path of sources.finalPaths) {
    if (path.verdict !== "accepted" || !path.keySlotOracleIds.includes(use.oracleId)) continue;
    const entry = sources.planEntries.find(
      (entry) => entry.kind === "plan-path" && entry.sourceId === path.claimId,
    );
    const original = sources.initialPaths.find((original) => original.claimId === path.claimId);
    const reasons: string[] = [];
    if (!active.has(use.oracleId)) reasons.push("inactive-plan-member");
    if (!entry || entry.finalVerdict !== "accepted" || entry.dependencyBlocked)
      reasons.push("plan-dependency-not-accepted");
    if (path.revisedByReview || !original) reasons.push("final-plan-requires-ability-binding");
    if (
      !path.evidenceOracleIds.includes(use.oracleId) ||
      !original?.evidence.some((endpoint) => matchesUse(use, endpoint))
    ) {
      reasons.push("plan-ability-or-instruction-not-bound");
    }
    if (reasons.length) {
      planPending.push(path.claimId);
      planReasons.push(...reasons);
    } else planIds.push(path.claimId);
  }
  return {
    oracleId: use.oracleId,
    definitionId: use.definitionId,
    locator: use.locator,
    channel: use.channel,
    ...(use.modeId ? { modeId: use.modeId } : {}),
    commander: binding(commanderIds, commanderPending, commanderReasons),
    plan: binding(planIds, planPending, planReasons),
    contributionOwner: "unassigned" as const,
  };
}

const text = z.string().min(1),
  sha = z.string().regex(/^[a-f0-9]{64}$/);
const bindingSchema = z
  .strictObject({
    status: z.enum(["bound", "unrelated", "unquantified"]),
    sourceIds: z.array(text),
    pendingSourceIds: z.array(text),
    reasons: z.array(text),
  })
  .superRefine((value, context) => {
    const expected = value.sourceIds.length
      ? "bound"
      : value.pendingSourceIds.length
        ? "unquantified"
        : "unrelated";
    if (value.status !== expected)
      context.addIssue({
        code: "custom",
        message: "Role context binding status differs from its sources",
      });
  });
export const reviewedRoleContextEvidenceSchema = z
  .strictObject({
    schemaVersion: z.literal("ReviewedRoleContextEvidence@1"),
    visibility: z.literal("internal"),
    scope: z.literal("structural-role-context-evidence"),
    policyHash: sha,
    contextEvidenceHash: sha,
    reviewedContext: reviewedContextReceiptSchema,
    uses: z.array(
      z.strictObject({
        oracleId: text,
        definitionId: text,
        locator: text,
        channel: text,
        modeId: text.optional(),
        commander: bindingSchema,
        plan: bindingSchema,
        contributionOwner: z.literal("unassigned"),
      }),
    ),
  })
  .superRefine((value, context) => {
    const { contextEvidenceHash, ...body } = value;
    if (
      contextEvidenceHash !== hash(body) ||
      value.policyHash !== hash(ROLE_CONTEXT_EVIDENCE_POLICY)
    ) {
      context.addIssue({ code: "custom", message: "Role context evidence/policy hash mismatch" });
    }
  });

export function buildReviewedRoleContextEvidence(raw: unknown) {
  const input = reviewedContextInputSchema.parse(raw),
    reviewedContext = verifyReviewedAnalysisContext(input);
  const sources: RoleContextSources = {
    commanderOracleIds: input.basic.snapshot.commanders.map((card) => card.oracleId),
    activeOracleIds: input.basic.cardFacts
      .filter((card) => ["main", "command"].includes(card.zone))
      .map((card) => card.oracleId),
    relations: input.advanced.mechanisms.relations,
    initialPaths: input.advanced.initialPlan.paths,
    finalPaths: input.finalLedger.finalPlan.paths,
    planEntries: input.finalLedger.entries,
  };
  const uses = input.basic.roleEffectiveness.contributions.map((use) =>
    bindRoleUseContext(use, sources),
  );
  const body = {
    schemaVersion: "ReviewedRoleContextEvidence@1" as const,
    visibility: "internal" as const,
    scope: "structural-role-context-evidence" as const,
    policyHash: hash(ROLE_CONTEXT_EVIDENCE_POLICY),
    reviewedContext,
    uses,
  };
  return reviewedRoleContextEvidenceSchema.parse({ ...body, contextEvidenceHash: hash(body) });
}
