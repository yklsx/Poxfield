import { z } from "zod";
import { createLuna6GateRequestArtifact } from "@/lib/workflow/luna6-agent-artifacts";
import { validateAbilityInput, validateAbilityReferences } from "./ability-contracts";
import { ABILITY_EFFECT_METHODS, ABILITY_EFFECT_TAXONOMY } from "./ability-methods";
import { buildS20AbilityRequestsV2, createAbilityBatchSchemaV2, S20_ABILITY_MANIFEST_V2, S20_ABILITY_POLICY_V2 } from "./s20-abilities-v2";

export const S20_ABILITY_MANIFEST_V3 = { ...S20_ABILITY_MANIFEST_V2, version: "5.2.0", outputSchema: "S20AbilityOutput@3" } as const;
export const S20_ABILITY_POLICY_V3 = {
  ...S20_ABILITY_POLICY_V2, version: "s20-ability-policy@3", promptVersion: "s20-ability-prompt@3",
  taxonomyVersion: `roles@1.0.0+${ABILITY_EFFECT_TAXONOMY.version}:${ABILITY_EFFECT_TAXONOMY.contentHash}`,
} as const;
export const ABILITY_KEY_INVENTORY = Object.freeze(Array.from({ length: 32 }, (_, index) => `a${index}`));

export function createAbilityBatchSchemaV3(rawInput: unknown, expectedIds: string[]) {
  const previous = createAbilityBatchSchemaV2(rawInput, expectedIds);
  const oldProfile = previous.shape.cards.element;
  const oldAbility = oldProfile.shape.abilities.element;
  const abilityKey = z.enum(ABILITY_KEY_INVENTORY as readonly [string, ...string[]]);
  const effects = oldAbility.shape.outputs.element.extend({ method: z.enum(ABILITY_EFFECT_METHODS as [string, ...string[]]) });
  const ability = oldAbility.extend({ abilityKey, outputs: z.array(effects).min(1) });
  const described = oldProfile.shape.lineCoverage.element.options[0].extend({ abilityKeys: z.array(abilityKey).min(1) });
  const unmodeled = oldProfile.shape.lineCoverage.element.options[1];
  const commanderRole = oldProfile.shape.commanderRoles.element.extend({ abilityKeys: z.array(abilityKey) });
  const profile = oldProfile.extend({ abilities: z.array(ability).max(32), lineCoverage: z.array(z.discriminatedUnion("status", [described, unmodeled])).max(64), commanderRoles: z.array(commanderRole).max(6) });
  return z.object({ schemaVersion: z.literal("S20AbilityBatch@3"), cards: z.array(profile).min(1).max(6) }).strict();
}
export function createS20AbilityOutputV3Schema(rawInput: unknown) {
  const input = validateAbilityInput(rawInput);
  const profile = createAbilityBatchSchemaV3(input, input.facts.map((fact) => fact.oracleId)).shape.cards.element;
  return z.object({ schemaVersion: z.literal("S20AbilityOutput@3"), cards: z.array(profile).min(1) }).strict();
}
export function validateAbilityBatchV3(rawInput: unknown, rawOutput: unknown, expectedIds: string[]) {
  const output = createAbilityBatchSchemaV3(rawInput, expectedIds).parse(rawOutput);
  validateAbilityReferences(rawInput, output.cards, expectedIds);
  return output;
}
export function buildS20AbilityRequestsV3(rawInput: unknown, rawMetadata: unknown) {
  return buildS20AbilityRequestsV2(rawInput, rawMetadata).map(({ artifact }) => {
    const generated = new Set(["schemaVersion", "executionKind", "modelFamily", "modelSnapshot", "reasoningEffort", "expectedEntityCount"]);
    const fields = Object.fromEntries(Object.entries(artifact).filter(([key]) => !generated.has(key)));
    const task = JSON.parse(artifact.messages[1].content); task.schemaVersion = "S20AbilityTask@3"; task.effectMethodTaxonomy = ABILITY_EFFECT_TAXONOMY; task.abilityKeyInventory = ABILITY_KEY_INVENTORY;
    return createLuna6GateRequestArtifact({
      ...fields, nodeVersion: S20_ABILITY_MANIFEST_V3.version,
      promptVersion: S20_ABILITY_POLICY_V3.promptVersion, policyVersion: S20_ABILITY_POLICY_V3.version, taxonomyVersion: S20_ABILITY_POLICY_V3.taxonomyVersion,
      outputSchemaVersion: "S20AbilityBatch@3", outputJsonSchema: z.toJSONSchema(createAbilityBatchSchemaV3(rawInput, artifact.expectedEntityIds), { io: "input" }),
      messages: [{ role: "system", content: artifact.messages[0].content.replaceAll("S20AbilityBatch@2", "S20AbilityBatch@3") + "\nUse the supplied shared effectMethodTaxonomy and exported enum exactly. Semantic method labels are preserved; no alias rewriting occurs.\nAbility keys are card-local handles allocated by abilityKeyInventory (a0 through a31). Copy an unused handle exactly for each ability and use the same handle in lineCoverage/commanderRoles; never invent descriptive or globally prefixed identifiers. Stable global identity is assigned mechanically outside the model." }, { role: "user", content: JSON.stringify(task) }],
    });
  });
}
export function assembleS20AbilityOutputV3(rawInput: unknown, rawBatches: unknown[]) {
  const input = validateAbilityInput(rawInput);
  const ids = input.facts.map((fact) => fact.oracleId);
  const broadSchema = createAbilityBatchSchemaV3(input, ids);
  const cards = rawBatches.flatMap((raw) => {
    const batch = broadSchema.parse(raw);
    validateAbilityReferences(input, batch.cards, batch.cards.map((card) => card.oracleId));
    return batch.cards;
  });
  validateAbilityReferences(input, cards, ids);
  return createS20AbilityOutputV3Schema(input).parse({ schemaVersion: "S20AbilityOutput@3", cards: ids.map((id) => cards.find((card) => card.oracleId === id)!) });
}
