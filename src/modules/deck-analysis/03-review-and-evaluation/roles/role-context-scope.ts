import { bindRoleUseContext } from "./role-context-evidence";
import type { RoleContextSources } from "./role-context-evidence";
import type { BasicAnalysisHandoffV9 } from "../../01-basic-analysis/basic-v2";
import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { collectIntrinsicFacts } from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import { projectCardCapabilitiesV2 } from "@/modules/data-foundation/semantics/capability-projection-v2";
type Use = Parameters<typeof bindRoleUseContext>[0];
import {
  ROLE_ABILITY_SCOPE_POLICY,
  roleAbilityScopeSchema,
  roleScopeRefinementSchema,
} from "./role-ability-scope-contracts";
type Scope = z.infer<typeof roleAbilityScopeSchema>;
const controlFlow =
  /^(?:choose|choice|modal|sequence|if|unless|conditional|branch|repeat|for-each|do-while)(?:-|$)/;
function hasControlFlow(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasControlFlow);
  if (!value || typeof value !== "object") return false;
  return Object.entries(value).some(
    ([key, child]) =>
      ["instructions", "effects", "modes", "branches", "then", "otherwise"].includes(key) ||
      (["kind", "operation"].includes(key) &&
        typeof child === "string" &&
        child !== "choose-color" &&
        controlFlow.test(child)) ||
      (typeof child === "object" && hasControlFlow(child)),
  );
}

/** Reuse the strict intrinsic source validator. Empty synthetic profiles cannot
 * create a scope and are not promoted to reviewed card abilities. */
export function collectRoleAbilityScopes(
  basic: Pick<BasicAnalysisHandoffV9, "cardFacts" | "intrinsicCapabilities" | "roleEffectiveness">,
): Scope[] {
  const facts = new Map(
    collectIntrinsicFacts(basic.cardFacts).map((fact) => [fact.oracleId, fact]),
  );
  const output: Scope[] = [];
  for (const card of basic.intrinsicCapabilities.cards) {
    if (!card.profile.abilities.length) continue;
    const intrinsic = facts.get(card.oracleId);
    if (!intrinsic) throw new Error("Ability scope has no intrinsic source facts");
    projectCardCapabilitiesV2({ facts: intrinsic, card });
    for (const [index, ability] of card.profile.abilities.entries()) {
      const ref = card.abilities[index],
        instructions = "instructions" in ability ? ability.instructions : [];
      const rows = [
        ...basic.roleEffectiveness.contributions,
        ...basic.roleEffectiveness.conditionalContributions,
      ].filter((row) => row.oracleId === card.oracleId && row.definitionId === ref.definitionId);
      const reasons: string[] = [];
      if (instructions.length !== 1) reasons.push("ability-does-not-have-one-instruction");
      if (instructions.some(hasControlFlow)) reasons.push("instruction-contains-control-flow");
      if (new Set(rows.map((row) => row.modeId ?? "printed")).size > 1)
        reasons.push("ability-has-competing-role-modes");
      if (
        basic.roleEffectiveness.conditionalContributions.some(
          (row) => row.oracleId === card.oracleId && row.definitionId === ref.definitionId,
        )
      )
        reasons.push("ability-has-conditional-role-mode");
      if ("conditions" in ability && ability.conditions.length)
        reasons.push("ability-conditions-not-resolved");
      if (card.profile.unmodeledLines.length) reasons.push("profile-has-unmodeled-lines");
      const face = basic.cardFacts
        .find((fact) => fact.oracleId === card.oracleId)!
        .faces.find((face) => face.faceIndex === ability.origin.faceIndex)!;
      const lineEvidenceIds = ability.origin.lineIndexes.map((index) => {
        const line = face.abilityLines.find((line) => line.lineIndex === index);
        if (!line) throw new Error("Ability scope has no bound source line");
        return line.evidence.evidenceId;
      });
      const body = {
        schemaVersion: "RoleAbilityScope@1" as const,
        policyHash: hash(ROLE_ABILITY_SCOPE_POLICY),
        oracleId: card.oracleId,
        definitionId: ref.definitionId,
        abilityPointer: ref.pointer,
        factsHash: card.factsHash,
        semanticKey: card.semanticKey,
        profileHash: card.profileHash,
        abilityHash: hash(ability),
        roleModeInputHash: hash(rows),
        faceIndex: ability.origin.faceIndex,
        lineEvidenceIds,
        instructionPointers: instructions.map((_, i) => ref.pointer + "/instructions/" + i),
        eligibleForRefinement: reasons.length === 0,
        reasonCodes: reasons,
      };
      output.push(roleAbilityScopeSchema.parse({ ...body, scopeId: hash(body) }));
    }
  }
  return output.sort((a, b) => a.scopeId.localeCompare(b.scopeId));
}

/** Derive references without changing S-21, S-24, ledger or historical data.
 * These pure proofs alone do not authorize consuming an unaudited context. */
export function bindRoleUseContextV2(use: Use, sources: RoleContextSources, rawScopes: Scope[]) {
  const scopes = rawScopes.map((scope) => roleAbilityScopeSchema.parse(scope));
  const refinements: z.infer<typeof roleScopeRefinementSchema>[] = [];
  function resolve(
    endpoint: RoleContextSources["relations"][number]["to"],
    kind: "commander-relation" | "initial-plan-path",
    sourceId: string,
  ) {
    if (endpoint.oracleId !== use.oracleId || endpoint.definitionId !== use.definitionId)
      return endpoint;
    const scope = scopes.find(
      (scope) =>
        scope.oracleId === endpoint.oracleId &&
        scope.definitionId === endpoint.definitionId &&
        scope.abilityPointer === endpoint.pointer,
    );
    if (!scope?.eligibleForRefinement) return endpoint;
    const resolvedPointer = scope.instructionPointers[0];
    if (resolvedPointer !== use.locator && !use.instructionLocators?.includes(resolvedPointer))
      return endpoint;
    refinements.push({
      scopeId: scope.scopeId,
      sourceKind: kind,
      sourceId,
      oracleId: endpoint.oracleId,
      definitionId: use.definitionId,
      originalPointer: endpoint.pointer,
      resolvedPointer,
    });
    return { ...endpoint, pointer: resolvedPointer };
  }
  const result = bindRoleUseContext(use, {
    ...sources,
    relations: sources.relations.map((relation) => ({
      ...relation,
      to: resolve(relation.to, "commander-relation", relation.relationId),
    })),
    initialPaths: sources.initialPaths.map((path) => ({
      ...path,
      evidence: path.evidence.map((endpoint) =>
        resolve(endpoint, "initial-plan-path", path.claimId),
      ),
    })),
  });
  const used = new Set([
    ...result.commander.sourceIds,
    ...result.commander.pendingSourceIds,
    ...result.plan.sourceIds,
    ...result.plan.pendingSourceIds,
  ]);
  const unique = new Map(
    refinements.filter((row) => used.has(row.sourceId)).map((row) => [hash(row), row]),
  );
  return {
    ...result,
    scopeRefinements: [...unique.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, row]) => row),
  };
}
