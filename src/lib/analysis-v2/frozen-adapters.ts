import { validateAbilityInput, validateAbilityReferences } from "./ability-contracts";
import { assembleS20AbilityOutputV3, createAbilityBatchSchemaV3, createS20AbilityOutputV3Schema, S20_ABILITY_MANIFEST_V3, validateAbilityBatchV3 } from "./s20-abilities-v3";
import { assembleS22MechanismOutput, createMechanismBatchSchema, createMechanismOutputSchema, S22_MECHANISM_MANIFEST, validateMechanismBatch, validateMechanismInput, validateMechanismOutput } from "./mechanism-analysis";
import { assembleS20AbilityOutputV5, createAbilityBatchSchemaV5, validateAbilityBatchV5 } from "./s20-abilities-v5";
import type { FrozenNodeAdapter } from "./frozen-node";

export const s20FrozenAdapter = {
  nodeId: S20_ABILITY_MANIFEST_V3.nodeId, nodeVersion: S20_ABILITY_MANIFEST_V3.version,
  parseInput: validateAbilityInput, batchSchema: createAbilityBatchSchemaV3, nodeSchema: createS20AbilityOutputV3Schema,
  validateBatch: validateAbilityBatchV3, assemble: assembleS20AbilityOutputV3,
  validateNode: (input: ReturnType<typeof validateAbilityInput>, output: ReturnType<typeof assembleS20AbilityOutputV3>) => { validateAbilityReferences(input, output.cards, input.facts.map((fact) => fact.oracleId)); },
};
/** Explicit declared versions share DTO @3. Selection never looks up a latest artifact. */
export function selectS20FrozenAdapter(nodeVersion: string): FrozenNodeAdapter<ReturnType<typeof validateAbilityInput>, unknown, ReturnType<typeof assembleS20AbilityOutputV3>> {
  if (nodeVersion === "5.2.0") return s20FrozenAdapter;
  if (nodeVersion === "5.3.0") return { ...s20FrozenAdapter, nodeVersion: "5.3.0" };
  if (nodeVersion === "5.4.0") return { ...s20FrozenAdapter, nodeVersion: "5.4.0", batchSchema: createAbilityBatchSchemaV5, validateBatch: validateAbilityBatchV5, assemble: assembleS20AbilityOutputV5 };
  throw new Error(`Unsupported declared S-20 frozen node version: ${nodeVersion}`);
}
export const s22FrozenAdapter = {
  nodeId: S22_MECHANISM_MANIFEST.nodeId, nodeVersion: S22_MECHANISM_MANIFEST.version,
  parseInput: (raw: unknown) => validateMechanismInput(raw).input,
  batchSchema: createMechanismBatchSchema, nodeSchema: createMechanismOutputSchema,
  validateBatch: validateMechanismBatch, assemble: assembleS22MechanismOutput, validateNode: validateMechanismOutput,
};
