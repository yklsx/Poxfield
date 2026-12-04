import { z } from "zod";
import { createLuna6GateRequestArtifact } from "@/lib/workflow/luna6-agent-artifacts";
import {
  abilityDescriptionSchema, cardAbilityProfileSchema, validateAbilityInput, validateAbilityBatch,
} from "./ability-contracts";
import { assembleS20AbilityOutput, buildS20AbilityRequests, S20_ABILITY_MANIFEST, S20_ABILITY_POLICY, S20_ABILITY_PROMPT } from "./s20-abilities";

export const S20_ABILITY_MANIFEST_V2 = { ...S20_ABILITY_MANIFEST, version: "5.1.0", outputSchema: "S20AbilityOutput@2" } as const;
export const S20_ABILITY_POLICY_V2 = { ...S20_ABILITY_POLICY, version: "s20-ability-policy@2", promptVersion: "s20-ability-prompt@2" } as const;
export const s20AbilityOutputV2Schema = z.object({ schemaVersion: z.literal("S20AbilityOutput@2"), cards: z.array(cardAbilityProfileSchema).min(1) }).strict();
const unconstrainedBatch = z.object({ schemaVersion: z.literal("S20AbilityBatch@2"), cards: z.array(cardAbilityProfileSchema).min(1).max(6) }).strict();

export function abilityLocatorInventory(rawInput: unknown, expectedIds: string[]) {
  const input = validateAbilityInput(rawInput);
  if (!expectedIds.length || new Set(expectedIds).size !== expectedIds.length) throw new Error("A batch needs distinct declared identities.");
  return expectedIds.map((oracleId) => {
    const fact = input.facts.find((fact) => fact.oracleId === oracleId);
    if (!fact) throw new Error("Cannot create a schema for an unknown batch identity.");
    return { oracleId, allowedLocators: [...new Set(fact.faces.flatMap((face) =>
      ["typeLine", "manaCost", "power", "toughness", "loyalty"].map((field) => `face[${face.faceIndex}].${field}`).concat(face.abilityLines.map((line) => line.evidence.locator)),
    ))].sort() };
  });
}

/** Identity-domain constraints are exported in JSON Schema, not inferred from free-form strings. */
export function createAbilityBatchSchemaV2(rawInput: unknown, expectedIds: string[]) {
  const input = validateAbilityInput(rawInput);
  const inventory = abilityLocatorInventory(input, expectedIds);
  const allowedLocators = [...new Set(inventory.flatMap((entry) => entry.allowedLocators))].sort();
  const locators = z.array(z.enum(allowedLocators as [string, ...string[]])).min(1);
  const numbers = input.rules.evidence.map((rule) => rule.ruleNumber);
  const ruleNumbers = numbers.length ? z.array(z.enum(numbers as [string, ...string[]])) : z.array(z.never()).max(0);
  const roles = cardAbilityProfileSchema.shape.roles.element.extend({ evidenceLocators: locators });
  const commanderRoles = cardAbilityProfileSchema.shape.commanderRoles.element.extend({ evidenceLocators: locators });
  const abilities = abilityDescriptionSchema.extend({ evidenceLocators: locators, ruleNumbers });
  const profile = cardAbilityProfileSchema.extend({
    oracleId: z.enum(expectedIds as [string, ...string[]]), roles: z.array(roles).min(1).max(4),
    abilities: z.array(abilities).max(32), commanderRoles: z.array(commanderRoles).max(6),
  });
  return z.object({ schemaVersion: z.literal("S20AbilityBatch@2"), cards: z.array(profile).min(1).max(6) }).strict();
}

export function validateAbilityBatchV2(rawInput: unknown, rawOutput: unknown, expectedIds: string[]) {
  const output = createAbilityBatchSchemaV2(rawInput, expectedIds).parse(rawOutput);
  // Only the envelope version is adapted to reuse unchanged identity/evidence invariants.
  // No semantic value or reference is repaired, aliased, removed, or filled.
  validateAbilityBatch(rawInput, { schemaVersion: "S20AbilityBatch@1", cards: output.cards }, expectedIds);
  return output;
}

export function buildS20AbilityRequestsV2(rawInput: unknown, rawMetadata: unknown) {
  return buildS20AbilityRequests(rawInput, rawMetadata).map(({ artifact }) => {
    const generated = new Set(["schemaVersion", "executionKind", "modelFamily", "modelSnapshot", "reasoningEffort", "expectedEntityCount"]);
    const fields = Object.fromEntries(Object.entries(artifact).filter(([key]) => !generated.has(key)));
    const task = JSON.parse(artifact.messages[1].content);
    task.schemaVersion = "S20AbilityTask@2";
    task.evidenceLocatorInventory = abilityLocatorInventory(rawInput, artifact.expectedEntityIds);
    const prompt = `${S20_ABILITY_PROMPT.replaceAll("S20AbilityBatch@1", "S20AbilityBatch@2")}\n${[
      "Evidence identity domains are distinct: evidenceId includes an oracleId prefix; evidenceLocators must contain only an exact local locator from evidenceLocatorInventory for that card.",
      "Copy these allowed locator strings exactly. Never prepend oracleId, substitute evidenceId, translate a locator, or synthesize a line number.",
      "The exported outputJsonSchema enumerates canonical locators, rule numbers and batch oracleId values; the formal validator also checks each reference belongs to its own card.",
    ].join("\n")}`;
    return createLuna6GateRequestArtifact({
      ...fields, nodeVersion: S20_ABILITY_MANIFEST_V2.version,
      promptVersion: S20_ABILITY_POLICY_V2.promptVersion, policyVersion: S20_ABILITY_POLICY_V2.version,
      outputSchemaVersion: "S20AbilityBatch@2", outputJsonSchema: z.toJSONSchema(createAbilityBatchSchemaV2(rawInput, artifact.expectedEntityIds), { io: "input" }),
      messages: [{ role: "system", content: prompt }, { role: "user", content: JSON.stringify(task) }],
    });
  });
}

export function assembleS20AbilityOutputV2(rawInput: unknown, rawBatches: unknown[]) {
  const batches = rawBatches.map((raw) => {
    const batch = unconstrainedBatch.parse(raw);
    return validateAbilityBatchV2(rawInput, batch, batch.cards.map((card) => card.oracleId));
  });
  const original = assembleS20AbilityOutput(rawInput, batches.map((batch) => ({ schemaVersion: "S20AbilityBatch@1", cards: batch.cards })));
  return s20AbilityOutputV2Schema.parse({ schemaVersion: "S20AbilityOutput@2", cards: original.cards });
}
