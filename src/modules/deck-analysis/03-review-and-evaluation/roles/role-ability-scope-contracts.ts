import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
export const ROLE_ABILITY_SCOPE_POLICY = Object.freeze({
  version: "RoleAbilityScopePolicy@1",
  rootRefinement: "one-atomic-instruction-one-role-mode",
  preserveConditions: true,
  revalidateIntrinsicSource: true,
  manaColorChoiceIsEffectMode: false,
});
export const ROLE_CONTEXT_EVIDENCE_V2_POLICY = Object.freeze({
  version: "RoleContextEvidencePolicy@2",
  scope: "structural-role-context-evidence",
  numericContribution: "unassigned",
  endpoint: "beneficiary-use",
  revisedPlanAbilityEvidence: "requires-new-binding",
  abilityScopePolicy: ROLE_ABILITY_SCOPE_POLICY.version,
});
const text = z.string().min(1),
  sha = z.string().regex(/^[a-f0-9]{64}$/);
export const roleAbilityScopeSchema = z
  .strictObject({
    schemaVersion: z.literal("RoleAbilityScope@1"),
    scopeId: sha,
    policyHash: sha,
    oracleId: text,
    definitionId: text,
    abilityPointer: text,
    factsHash: sha,
    semanticKey: sha,
    profileHash: sha,
    abilityHash: sha,
    roleModeInputHash: sha,
    faceIndex: z.number().int().nonnegative(),
    lineEvidenceIds: z.array(text).min(1),
    instructionPointers: z.array(text),
    eligibleForRefinement: z.boolean(),
    reasonCodes: z.array(text),
  })
  .superRefine((value, context) => {
    const { scopeId, ...body } = value;
    if (
      scopeId !== hash(body) ||
      value.policyHash !== hash(ROLE_ABILITY_SCOPE_POLICY) ||
      value.eligibleForRefinement !== (value.reasonCodes.length === 0) ||
      (value.eligibleForRefinement &&
        (value.instructionPointers.length !== 1 ||
          value.instructionPointers[0] !== value.abilityPointer + "/instructions/0"))
    ) {
      context.addIssue({
        code: "custom",
        message: "Ability scope proof content or policy mismatch",
      });
    }
  });
export const roleScopeRefinementSchema = z.strictObject({
  scopeId: sha,
  sourceKind: z.enum(["commander-relation", "initial-plan-path"]),
  sourceId: text,
  oracleId: text,
  definitionId: text,
  originalPointer: text,
  resolvedPointer: text,
});

export function hasInvalidRoleScopeRefinements(
  scopes: z.infer<typeof roleAbilityScopeSchema>[],
  refinements: z.infer<typeof roleScopeRefinementSchema>[],
) {
  const byId = new Map(scopes.map((scope) => [scope.scopeId, scope]));
  return (
    byId.size !== scopes.length ||
    refinements.some((refinement) => {
      const scope = byId.get(refinement.scopeId);
      return (
        !scope?.eligibleForRefinement ||
        scope.oracleId !== refinement.oracleId ||
        scope.definitionId !== refinement.definitionId ||
        scope.abilityPointer !== refinement.originalPointer ||
        scope.instructionPointers[0] !== refinement.resolvedPointer
      );
    })
  );
}
