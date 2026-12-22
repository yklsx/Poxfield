import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  reviewedRoleContextEvidenceSchema,
  type RoleContextSources,
} from "./role-context-evidence";
import {
  reviewedContextInputSchema,
  reviewedContextReceiptSchema,
  verifyReviewedAnalysisContext,
} from "../audit/review-context";
import { bindRoleUseContextV2, collectRoleAbilityScopes } from "./role-context-scope";
import {
  ROLE_CONTEXT_EVIDENCE_V2_POLICY,
  ROLE_ABILITY_SCOPE_POLICY,
  roleAbilityScopeSchema,
  roleScopeRefinementSchema,
  hasInvalidRoleScopeRefinements,
} from "./role-ability-scope-contracts";

const sha = z.string().regex(/^[a-f0-9]{64}$/);
export const reviewedRoleContextEvidenceV2Schema = z
  .strictObject({
    schemaVersion: z.literal("ReviewedRoleContextEvidence@2"),
    visibility: z.literal("internal"),
    scope: z.literal("structural-role-context-evidence"),
    policyHash: sha,
    abilityScopePolicyHash: sha,
    contextEvidenceHash: sha,
    reviewedContext: reviewedContextReceiptSchema,
    roleAbilityScopes: z.array(roleAbilityScopeSchema),
    uses: z.array(
      reviewedRoleContextEvidenceSchema.shape.uses.element.extend({
        scopeRefinements: z.array(roleScopeRefinementSchema),
      }),
    ),
  })
  .superRefine((value, context) => {
    const { contextEvidenceHash, ...body } = value;
    if (
      contextEvidenceHash !== hash(body) ||
      value.policyHash !== hash(ROLE_CONTEXT_EVIDENCE_V2_POLICY) ||
      value.abilityScopePolicyHash !== hash(ROLE_ABILITY_SCOPE_POLICY) ||
      hasInvalidRoleScopeRefinements(
        value.roleAbilityScopes,
        value.uses.flatMap((use) => use.scopeRefinements),
      ) ||
      value.uses.some((use) =>
        use.scopeRefinements.some((refinement) => {
          const binding = refinement.sourceKind === "commander-relation" ? use.commander : use.plan;
          return (
            use.oracleId !== refinement.oracleId ||
            use.definitionId !== refinement.definitionId ||
            ![...binding.sourceIds, ...binding.pendingSourceIds].includes(refinement.sourceId)
          );
        }),
      )
    )
      context.addIssue({
        code: "custom",
        message: "Scoped role evidence or refinement binding mismatch",
      });
  });

export function buildReviewedRoleContextEvidenceV2(raw: unknown) {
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
  const roleAbilityScopes = collectRoleAbilityScopes(input.basic);
  const uses = input.basic.roleEffectiveness.contributions.map((use) =>
    bindRoleUseContextV2(use, sources, roleAbilityScopes),
  );
  const body = {
    schemaVersion: "ReviewedRoleContextEvidence@2" as const,
    visibility: "internal" as const,
    scope: "structural-role-context-evidence" as const,
    policyHash: hash(ROLE_CONTEXT_EVIDENCE_V2_POLICY),
    abilityScopePolicyHash: hash(ROLE_ABILITY_SCOPE_POLICY),
    reviewedContext,
    roleAbilityScopes,
    uses,
  };
  return reviewedRoleContextEvidenceV2Schema.parse({ ...body, contextEvidenceHash: hash(body) });
}
