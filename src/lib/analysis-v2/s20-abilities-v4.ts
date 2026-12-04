import { createLuna6GateRequestArtifact } from "@/lib/workflow/luna6-agent-artifacts";
import { AGENT_RESPONSE_WRITER_POLICY } from "./agent-response-writer";
import { buildS20AbilityRequestsV3, S20_ABILITY_MANIFEST_V3, S20_ABILITY_POLICY_V3 } from "./s20-abilities-v3";
export { assembleS20AbilityOutputV3 as assembleS20AbilityOutputV4, createAbilityBatchSchemaV3 as createAbilityBatchSchemaV4, createS20AbilityOutputV3Schema as createS20AbilityOutputV4Schema, validateAbilityBatchV3 as validateAbilityBatchV4 } from "./s20-abilities-v3";

export const S20_ABILITY_MANIFEST_V4 = { ...S20_ABILITY_MANIFEST_V3, version: "5.3.0" } as const;
export const S20_ABILITY_POLICY_V4 = { ...S20_ABILITY_POLICY_V3, version: "s20-ability-policy@4", promptVersion: "s20-ability-prompt@4", generationProtocol: AGENT_RESPONSE_WRITER_POLICY.version } as const;

/** A new generation protocol; old raw output is neither repaired nor promoted to this track. */
export function buildS20AbilityRequestsV4(rawInput: unknown, metadata: unknown) {
  return buildS20AbilityRequestsV3(rawInput, metadata).map(({ artifact }) => {
    const generated = new Set(["schemaVersion", "executionKind", "modelFamily", "modelSnapshot", "reasoningEffort", "expectedEntityCount"]);
    const fields = Object.fromEntries(Object.entries(artifact).filter(([key]) => !generated.has(key)));
    const task = JSON.parse(artifact.messages[1].content); task.generationProtocol = AGENT_RESPONSE_WRITER_POLICY;
    return createLuna6GateRequestArtifact({
      ...fields, nodeVersion: S20_ABILITY_MANIFEST_V4.version, promptVersion: S20_ABILITY_POLICY_V4.promptVersion, policyVersion: S20_ABILITY_POLICY_V4.version,
      messages: [{ role: "system", content: artifact.messages[0].content + "\n" + AGENT_RESPONSE_WRITER_POLICY.instruction + "\nRead the exact immutable request from your generation script. Assign each card oracleId by request.expectedEntityIds[index] or the matching supplied fact object; never retype, splice or reconstruct UUIDs. Use existing inventory values for all identity references. Effects outside the declared method vocabulary remain explicit other/unmodeled descriptions under the existing schema; never add enum values." }, { role: "user", content: JSON.stringify(task) }],
    });
  });
}
