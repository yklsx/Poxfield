import { describe, expect, it } from "vitest";
import { createMechanismFixture } from "./__fixtures__/mechanism-fixture";
import { AGENT_RESPONSE_WRITER_POLICY } from "./agent-response-writer";
import * as next from "./s20-abilities-v4";
const metadata = { runId: "synthetic-v53", attempt: 1, gateLevel: 1, corpusVersion: "synthetic", corpusEntryId: "synthetic", workflowVersion: "analysis-v2@1", createdAt: "2026-10-29T06:00:00.000Z" };
describe("structured object generation protocol", () => {
  it("binds one-shot encoding and programmatic input identity copying into a new prompt and node track", () => {
    const { s20Input } = createMechanismFixture();
    const request = next.buildS20AbilityRequestsV4(s20Input, metadata)[0].artifact;
    expect(request).toMatchObject({ nodeVersion: "5.3.0", promptVersion: "s20-ability-prompt@4", policyVersion: "s20-ability-policy@4", outputSchemaVersion: "S20AbilityBatch@3" });
    expect(request.messages[0].content).toContain(AGENT_RESPONSE_WRITER_POLICY.instruction);
    expect(request.messages[0].content).toContain("request.expectedEntityIds[index]");
    expect(JSON.parse(request.messages[1].content).generationProtocol).toEqual(AGENT_RESPONSE_WRITER_POLICY);
  });
  it("preserves the existing ability DTO, raw methods and identity validator", () => {
    const { s20Input, s20Output } = createMechanismFixture();
    expect(next.assembleS20AbilityOutputV4(s20Input, [{ schemaVersion: "S20AbilityBatch@3", cards: s20Output.cards }])).toEqual(s20Output);
    const changed = structuredClone(s20Output.cards); changed[0].oracleId = "invented";
    expect(() => next.validateAbilityBatchV4(s20Input, { schemaVersion: "S20AbilityBatch@3", cards: changed }, s20Input.facts.map((fact) => fact.oracleId))).toThrow();
  });
});
