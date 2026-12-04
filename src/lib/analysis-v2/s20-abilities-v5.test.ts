import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createMechanismFixture } from "./__fixtures__/mechanism-fixture";
import { createAbilityBatchSchemaV3 } from "./s20-abilities-v3";
import * as bound from "./s20-abilities-v5";
function fixture() {
  const { s20Input, s20Output } = createMechanismFixture();
  for (let index = 1; index < 3; index++) {
    const face = s20Input.facts[1].faces[0], locator = `face[0].oracleText#line:${index + 1}`;
    face.oracleText += "\nSynthetic extra line.";
    face.abilityLines.push({ lineIndex: index, text: "Synthetic extra line.", kind: "spell", evidence: { ...face.abilityLines[0].evidence, evidenceId: `sacrifice:${locator}`, locator, excerpt: "Synthetic extra line." } });
    s20Output.cards[1].lineCoverage.push({ faceIndex: 0, lineIndex: index, status: "unmodeled", abilityKeys: [], reason: "Synthetic unmodeled line." } as unknown as typeof s20Output.cards[1]["lineCoverage"][number]);
  }
  return { input: s20Input, cards: s20Output.cards, ids: s20Input.facts.map((fact) => fact.oracleId) };
}
describe("per-card and per-face S-20 source identity schemas", () => {
  it("accepts exact request order and preserves the final DTO ABI", () => {
    const { input, cards, ids } = fixture(), raw = { schemaVersion: "S20AbilityBatch@4", cards };
    expect(bound.validateAbilityBatchV5(input, raw, ids)).toEqual(raw);
    expect(bound.assembleS20AbilityOutputV5(input, [raw])).toEqual({ schemaVersion: "S20AbilityOutput@3", cards });
  });
  it.each(["card-locator", "face", "line", "coverage-line", "coverage-count", "card-order"])("rejects wrong %s identity in the exported schema before runtime invariants", (kind) => {
    const { input, cards, ids } = fixture(), changed = structuredClone(cards);
    if (kind === "card-locator") changed[0].abilities[0].evidenceLocators = ["face[0].oracleText#line:3"];
    if (kind === "face") changed[0].abilities[0].faceIndex = 1;
    if (kind === "line") changed[0].abilities[0].lineIndexes = [2];
    if (kind === "coverage-line") changed[0].lineCoverage[0].lineIndex = 2;
    if (kind === "coverage-count") changed[0].lineCoverage.push({ ...changed[0].lineCoverage[0] });
    if (kind === "card-order") [changed[0], changed[1]] = [changed[1], changed[0]];
    expect(bound.createAbilityBatchSchemaV5(input, ids).safeParse({ schemaVersion: "S20AbilityBatch@4", cards: changed }).success).toBe(false);
    // Historical broad schema is retained; it never silently acquires the new constraints.
    expect(createAbilityBatchSchemaV3(input, ids).safeParse({ schemaVersion: "S20AbilityBatch@3", cards: changed }).success).toBe(true);
  });
  it("exports face-specific literal domains rather than a batch-wide union of source lines", () => {
    const { input, ids } = fixture();
    const schema = JSON.parse(JSON.stringify(z.toJSONSchema(bound.createAbilityBatchSchemaV5(input, ids), { io: "input" })));
    const items = schema.properties.cards.prefixItems;
    expect(items[0].properties.oracleId.const).toBe(ids[0]);
    expect(items[0].properties.lineCoverage.prefixItems).toHaveLength(1);
    expect(items[1].properties.lineCoverage.prefixItems).toHaveLength(3);
  });
  it("starts a separate request track with exact ordered card and line obligations", () => {
    const { input } = fixture();
    const request = bound.buildS20AbilityRequestsV5(input, { runId: "synthetic-v54", attempt: 1, gateLevel: 1, corpusVersion: "synthetic", corpusEntryId: "synthetic", workflowVersion: "test", createdAt: "2026-10-30T00:00:00.000Z" })[0].artifact;
    expect(request).toMatchObject({ nodeVersion: "5.4.0", outputSchemaVersion: "S20AbilityBatch@4", promptVersion: "s20-ability-prompt@5", policyVersion: "s20-ability-policy@5" });
  });
});
