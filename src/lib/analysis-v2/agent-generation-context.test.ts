import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createLuna6GateRequestArtifact } from "@/lib/workflow/luna6-agent-artifacts";
import { createSemanticArtifactHash } from "@/lib/workflow/semantic-cache";
import * as context from "./agent-generation-context";
function request() {
  const input = { schemaVersion: "SyntheticInput@1", facts: [{ oracleId: "x" }] };
  return createLuna6GateRequestArtifact({ nodeId: "S-20", nodeVersion: "5.3.0", runId: "synthetic", attempt: 1, gateLevel: 1, sampleSize: null, corpusVersion: "synthetic", corpusEntryId: "synthetic", nodeInput: input, nodeInputHash: createSemanticArtifactHash(input), cardDataVersion: "test", rulesVersion: "test", workflowVersion: "test", promptVersion: "test", outputSchemaVersion: "test", outputJsonSchema: z.toJSONSchema(z.object({ test: z.string() })), policyVersion: "test", taxonomyVersion: "test", batchIndex: 0, batchCount: 1, expectedEntityIds: ["x"], messages: [{ role: "system", content: "test" }, { role: "user", content: JSON.stringify({ cards: input.facts, evidenceInventory: [] }) }], maximumOutputTokens: 1000, createdAt: "2026-10-29T06:00:00.000Z" });
}
const file = ".runtime/agent-gates/S-20/5.3.0/synthetic/attempt-1/requests/0.json";
describe("request-derived generation context", () => {
  it("derives output and generator paths from immutable request identity instead of agent-transcribed strings", () => {
    const result = context.createAgentGenerationContext(file, request().serialized);
    expect(result).toMatchObject({ requestPath: file, responsePath: file.replace("/requests/", "/responses/"), generatorPath: file.replace("/requests/", "/generation/").replace(".json", ".ts"), task: { cards: [{ oracleId: "x" }] } });
    expect(result.request.nodeInput.facts).toEqual([{ oracleId: "x" }]);
  });
  it("rejects wrong request file identity and multiple user-task payloads", () => {
    expect(() => context.createAgentGenerationContext(file.replace("synthetic/", "other/"), request().serialized)).toThrow(/path|identity/i);
    const original = request().artifact;
    const generated = new Set(["schemaVersion", "executionKind", "modelFamily", "modelSnapshot", "reasoningEffort", "expectedEntityCount"]);
    const fields = Object.fromEntries(Object.entries(original).filter(([key]) => !generated.has(key)));
    const ambiguous = createLuna6GateRequestArtifact({ ...fields, messages: [...original.messages, { role: "user", content: "{}" }] });
    expect(() => context.createAgentGenerationContext(file, ambiguous.serialized)).toThrow(/one|task/i);
  });
  it("freezes request and task data before passing them to semantic generation", () => {
    const result = context.createAgentGenerationContext(file, request().serialized);
    expect(Object.isFrozen(result.request.expectedEntityIds)).toBe(true);
    expect(Object.isFrozen(result.task.cards)).toBe(true);
    expect(() => { result.request.expectedEntityIds[0] = "other"; }).toThrow();
  });
});
