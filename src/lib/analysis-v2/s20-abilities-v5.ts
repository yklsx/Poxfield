import { z } from "zod";
import { createLuna6GateRequestArtifact } from "@/lib/workflow/luna6-agent-artifacts";
import { validateAbilityInput, validateAbilityReferences } from "./ability-contracts";
import { abilityLocatorInventory } from "./s20-abilities-v2";
import { assembleS20AbilityOutputV3, createAbilityBatchSchemaV3, createS20AbilityOutputV3Schema } from "./s20-abilities-v3";
import { buildS20AbilityRequestsV4, S20_ABILITY_MANIFEST_V4, S20_ABILITY_POLICY_V4 } from "./s20-abilities-v4";
import { AGENT_RESPONSE_WRITER_POLICY } from "./agent-response-writer";
import { REQUEST_BOUND_GENERATION_PROTOCOL } from "./request-static-contract";

export const S20_ABILITY_MANIFEST_V5 = { ...S20_ABILITY_MANIFEST_V4, version: "5.4.0" } as const;
export const S20_ABILITY_POLICY_V5 = { ...S20_ABILITY_POLICY_V4, version: "s20-ability-policy@5", promptVersion: "s20-ability-prompt@5", generationProtocol: REQUEST_BOUND_GENERATION_PROTOCOL.version } as const;
export { createS20AbilityOutputV3Schema as createS20AbilityOutputV5Schema } from "./s20-abilities-v3";

/** Known source identities belong to one card/face, never a union borrowed from another card. */
export function createAbilityBatchSchemaV5(rawInput: unknown, expectedIds: string[]) {
  const input = validateAbilityInput(rawInput);
  if (!expectedIds.length || expectedIds.length > S20_ABILITY_POLICY_V5.maximumCardsPerBatch || new Set(expectedIds).size !== expectedIds.length) throw new Error("A source-bound batch needs distinct declared card identities within budget.");
  const base = createAbilityBatchSchemaV3(input, expectedIds).shape.cards.element;
  const profiles = expectedIds.map((oracleId) => {
    const fact = input.facts.find((fact) => fact.oracleId === oracleId);
    if (!fact) throw new Error("Cannot bind an unknown card identity.");
    const inventory = abilityLocatorInventory(input, [oracleId])[0], locators = z.array(z.enum(inventory.allowedLocators as [string, ...string[]])).min(1);
    const role = base.shape.roles.element.extend({ evidenceLocators: locators }), primary = role.extend({ importance: z.literal("primary") }), secondary = role.extend({ importance: z.literal("secondary") });
    const roles = z.union([z.tuple([primary]), z.tuple([primary, secondary]), z.tuple([primary, secondary, secondary]), z.tuple([primary, secondary, secondary, secondary])]);
    const faces = fact.faces.filter((face) => face.abilityLines.length).map((face) => {
      const numbers = face.abilityLines.map((line) => z.literal(line.lineIndex));
      const lineIndex = numbers.length === 1 ? numbers[0] : z.union(numbers as [typeof numbers[number], typeof numbers[number], ...Array<typeof numbers[number]>]);
      const faceLocators = inventory.allowedLocators.filter((locator) => locator.startsWith(`face[${face.faceIndex}].`));
      return base.shape.abilities.element.extend({ faceIndex: z.literal(face.faceIndex), lineIndexes: z.array(lineIndex).min(1).max(numbers.length), evidenceLocators: z.array(z.enum(faceLocators as [string, ...string[]])).min(1) });
    });
    const ability = faces.length === 1 ? faces[0] : faces.length > 1 ? z.discriminatedUnion("faceIndex", faces as [typeof faces[number], ...Array<typeof faces[number]>]) : z.never();
    const coverage = fact.faces.flatMap((face) => face.abilityLines.map((line) => {
      const source = { faceIndex: z.literal(face.faceIndex), lineIndex: z.literal(line.lineIndex) };
      return z.discriminatedUnion("status", [base.shape.lineCoverage.element.options[0].extend(source), base.shape.lineCoverage.element.options[1].extend(source)]);
    }));
    const lineCoverage = coverage.length ? z.tuple(coverage as [typeof coverage[number], ...Array<typeof coverage[number]>]) : z.tuple([]);
    return base.extend({ oracleId: z.literal(oracleId), roles, abilities: z.array(ability).max(faces.length ? 32 : 0), lineCoverage,
      commanderRoles: fact.zone === "command" ? z.array(base.shape.commanderRoles.element.extend({ evidenceLocators: locators })).min(1).max(6) : z.tuple([]),
    });
  });
  return z.object({ schemaVersion: z.literal("S20AbilityBatch@4"), cards: z.tuple(profiles as [typeof profiles[number], ...Array<typeof profiles[number]>]) }).strict();
}
export function validateAbilityBatchV5(rawInput: unknown, rawOutput: unknown, expectedIds: string[]) {
  const output = createAbilityBatchSchemaV5(rawInput, expectedIds).parse(rawOutput);
  validateAbilityReferences(rawInput, output.cards, expectedIds);
  return output;
}
export function assembleS20AbilityOutputV5(rawInput: unknown, rawBatches: unknown[]) {
  const input = validateAbilityInput(rawInput), size = S20_ABILITY_POLICY_V5.maximumCardsPerBatch;
  if (rawBatches.length !== Math.ceil(input.facts.length / size)) throw new Error("S-20 assembly requires the complete declared batch set.");
  const batches = rawBatches.map((raw, index) => {
    const expected = input.facts.slice(index * size, (index + 1) * size).map((fact) => fact.oracleId);
    const batch = validateAbilityBatchV5(input, raw, expected);
    // Versioned envelope assembly only. Every model field and source identity is preserved.
    return { schemaVersion: "S20AbilityBatch@3", cards: batch.cards };
  });
  return createS20AbilityOutputV3Schema(input).parse(assembleS20AbilityOutputV3(input, batches));
}
export function buildS20AbilityRequestsV5(rawInput: unknown, metadata: unknown) {
  return buildS20AbilityRequestsV4(rawInput, metadata).map(({ artifact }) => {
    const generated = new Set(["schemaVersion", "executionKind", "modelFamily", "modelSnapshot", "reasoningEffort", "expectedEntityCount"]);
    const fields = Object.fromEntries(Object.entries(artifact).filter(([key]) => !generated.has(key)));
    const task = JSON.parse(artifact.messages[1].content); task.schemaVersion = "S20AbilityTask@4"; task.generationProtocol = REQUEST_BOUND_GENERATION_PROTOCOL;
    return createLuna6GateRequestArtifact({
      ...fields, nodeVersion: S20_ABILITY_MANIFEST_V5.version, promptVersion: S20_ABILITY_POLICY_V5.promptVersion, policyVersion: S20_ABILITY_POLICY_V5.version,
      outputSchemaVersion: "S20AbilityBatch@4", outputJsonSchema: z.toJSONSchema(createAbilityBatchSchemaV5(rawInput, artifact.expectedEntityIds), { io: "input" }),
      messages: [{ role: "system", content: artifact.messages[0].content.replaceAll("S20AbilityBatch@3", "S20AbilityBatch@4").replace(AGENT_RESPONSE_WRITER_POLICY.instruction, REQUEST_BOUND_GENERATION_PROTOCOL.instruction) + "\nCards must use exact request order. Roles start with the one primary role, followed only by secondary roles. lineCoverage is an exact source-ordered tuple, one record per supplied line. Ability face/line indexes and evidence locators must belong to that exact card and face. Never borrow another card's longer line inventory or invent a source line. Use the request-bound generated static contract for task and response authoring before the sole raw serialization." }, { role: "user", content: JSON.stringify(task) }],
    });
  });
}
