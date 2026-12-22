import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  ROLE_ABILITY_SCOPE_POLICY,
  roleAbilityScopeSchema,
  roleScopeRefinementSchema,
  hasInvalidRoleScopeRefinements,
} from "./role-ability-scope-contracts";

const sha = z.string().regex(/^[a-f0-9]{64}$/),
  text = z.string().min(1),
  positive = z.number().finite().positive();
export const roleBenefitOwnerSchema = z.strictObject({ relationId: text, useKey: sha });
export const roleContextCreditSchema = z.strictObject({
  useKey: sha,
  oracleId: text,
  definitionId: text,
  locator: text,
  channel: text,
  modeId: text.optional(),
  intrinsicBaseEffectiveness: z.number().finite().nonnegative(),
  contextualBaseEffectiveness: positive,
  incrementPerCopy: positive,
  commanderAffinity: z.number().min(0).max(1),
  planAlignment: z.number().min(0).max(1),
  commanderRelationIds: z.array(text),
  contextPlanClaimIds: z.array(text),
  contributionOwner: z.literal("role-context"),
});
export const roleContextEvaluationSchema = z
  .strictObject({
    schemaVersion: z.enum(["RoleContextEvaluation@1", "RoleContextEvaluation@2"]),
    visibility: z.literal("internal"),
    scope: z.literal("structural-affinity-adjustment"),
    policyVersion: text,
    policyHash: sha,
    contextEvidenceHash: sha,
    reviewedContextHash: sha,
    credits: z.array(roleContextCreditSchema),
    relationOwners: z.array(roleBenefitOwnerSchema),
    evidenceSchemaVersion: z.literal("ReviewedRoleContextEvidence@2").optional(),
    abilityScopePolicyHash: sha.optional(),
    roleAbilityScopes: z.array(roleAbilityScopeSchema).optional(),
    roleScopeRefinements: z.array(roleScopeRefinementSchema.extend({ useKey: sha })).optional(),
    unquantifiedContexts: z.array(
      z.strictObject({
        useKey: sha,
        oracleId: text,
        definitionId: text,
        locator: text,
        channel: text,
        pendingContextSourceIds: z.array(text).min(1),
        contextReasonCodes: z.array(text).min(1),
      }),
    ),
  })
  .superRefine((value, context) => {
    const scoped = value.schemaVersion === "RoleContextEvaluation@2";
    if (
      (scoped &&
        (!value.evidenceSchemaVersion ||
          !value.roleAbilityScopes ||
          !value.roleScopeRefinements ||
          value.abilityScopePolicyHash !== hash(ROLE_ABILITY_SCOPE_POLICY) ||
          hasInvalidRoleScopeRefinements(value.roleAbilityScopes, value.roleScopeRefinements))) ||
      (!scoped &&
        (value.evidenceSchemaVersion ||
          value.roleAbilityScopes ||
          value.roleScopeRefinements ||
          value.abilityScopePolicyHash))
    ) {
      context.addIssue({
        code: "custom",
        message: "Context version and source-proven ability scopes do not match",
      });
    }
    const keys = new Set(value.credits.map((credit) => credit.useKey));
    const expected = value.credits.flatMap((credit) =>
      credit.commanderRelationIds.map((relationId) => ({ relationId, useKey: credit.useKey })),
    );
    const signature = (owner: { relationId: string; useKey: string }) =>
      JSON.stringify([owner.relationId, owner.useKey]);
    if (
      keys.size !== value.credits.length ||
      new Set(value.relationOwners.map((owner) => owner.relationId)).size !==
        value.relationOwners.length ||
      JSON.stringify(expected.map(signature).sort()) !==
        JSON.stringify(value.relationOwners.map(signature).sort()) ||
      value.credits.some(
        (credit) =>
          Math.abs(
            credit.contextualBaseEffectiveness -
              credit.intrinsicBaseEffectiveness -
              credit.incrementPerCopy,
          ) > 1e-10,
      )
    ) {
      context.addIssue({
        code: "custom",
        message: "Role context increments or unique benefit owners do not match their evidence",
      });
    }
  });
