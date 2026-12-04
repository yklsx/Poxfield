import { describe, expect, it } from "vitest";
import * as s20 from "./s20-abilities";
import { hashLuna6Bytes } from "@/lib/workflow/luna6-agent-artifacts";
import { createSemanticArtifactHash } from "@/lib/workflow/semantic-cache";

function card(id: string, quantity = 1) {
  const locator = "face[0].oracleText#line:1";
  return { oracleId: id, name: `Synthetic ${id}`, quantity, zone: "main", layout: "normal", manaValue: 1, colorIdentity: [], producedMana: [], keywords: [], extractorVersion: "test", cardDataVersion: "test",
    faces: [{ faceIndex: 0, name: `Synthetic ${id}`, manaCost: "{1}", typeLine: "Artifact", oracleText: "Synthetic action.", colors: [], power: null, toughness: null, loyalty: null, supertypes: [], cardTypes: ["Artifact"], subtypes: [], manaSymbols: [], hasVariableMana: false, hasPhyrexianMana: false,
      abilityLines: [{ lineIndex: 0, text: "Synthetic action.", kind: "activated", evidence: { evidenceId: `${id}:${locator}`, sourceType: "oracle_text", sourceId: id, locator, excerpt: "Synthetic action.", relation: "supports" } }],
    }],
  };
}
function input(count = 2) { return { schemaVersion: "S20AbilityInput@1", snapshotHash: "a".repeat(64), cardDataVersion: "test", facts: Array.from({ length: count }, (_, i) => card(`card-${i}`)), rules: { version: "test", sourceSha256: "b".repeat(64), evidence: [] } }; }
function profile(id: string) { return { oracleId: id, roles: [{ role: "utility.other", importance: "primary", evidenceLocators: ["face[0].typeLine"] }], abilities: [], commanderRoles: [], lineCoverage: [{ faceIndex: 0, lineIndex: 0, status: "unmodeled", abilityKeys: [], reason: "Synthetic contract fixture." }] }; }
const metadata = { runId: "test-s20-v5", attempt: 1, gateLevel: 1, corpusVersion: "synthetic", corpusEntryId: "synthetic", workflowVersion: "analysis-v2@1", createdAt: "2026-10-29T06:00:00.000Z" };
const api = s20;

describe("S-20 ability task generation", () => {
  it("has an independent versioned manifest without changing historical S-20", () => {
    expect(api.S20_ABILITY_MANIFEST).toMatchObject({ nodeId: "S-20", version: "5.0.0", kind: "semantic", inputSchema: "S20AbilityInput@1", outputSchema: "S20AbilityOutput@1", failurePolicy: "abort-workflow" });
  });
  it("exports one exact node/batch request rather than generating semantic output", () => {
    const requests = api.buildS20AbilityRequests?.(input(), metadata);
    expect(requests).toHaveLength(1);
    expect(requests?.[0].artifact).toMatchObject({ schemaVersion: "2.0.0", nodeId: "S-20", nodeVersion: "5.0.0", modelSnapshot: "gpt-6-luna", reasoningEffort: "high", batchCount: 1, expectedEntityIds: ["card-0", "card-1"], nodeInputHash: createSemanticArtifactHash(input()) });
    expect(requests?.[0].artifactHash).toBe(hashLuna6Bytes(requests![0].serialized));
  });
  it("exports every Gate 2 batch with the same full input and disjoint identity lists", () => {
    const requests = api.buildS20AbilityRequests?.(input(20), { ...metadata, gateLevel: 2 });
    expect(requests).toHaveLength(5);
    expect(requests?.map((r) => r.artifact)).toEqual(Array.from({ length: 5 }, (_, i) => expect.objectContaining({ batchIndex: i, batchCount: 5, sampleSize: 20, nodeInputHash: createSemanticArtifactHash(input(20)), expectedEntityCount: 4 })));
  });
  it("validates Gate sample size and physical full-deck counts", () => {
    expect(() => api.buildS20AbilityRequests?.(input(19), { ...metadata, gateLevel: 2 })).toThrow(/20|sample/i);
    const full = input(2); full.facts[0].quantity = 99;
    expect(api.buildS20AbilityRequests?.(full, { ...metadata, gateLevel: 4 })).toHaveLength(1);
    expect(() => api.buildS20AbilityRequests?.(input(2), { ...metadata, gateLevel: 4 })).toThrow(/100|deck/i);
  });
  it("assembles complete validated profiles in input order, with no missing-card fill", () => {
    expect(api.assembleS20AbilityOutput?.(input(), [{ schemaVersion: "S20AbilityBatch@1", cards: [profile("card-1"), profile("card-0")] }]))
      .toEqual({ schemaVersion: "S20AbilityOutput@1", cards: [profile("card-0"), profile("card-1")] });
    expect(() => api.assembleS20AbilityOutput?.(input(), [{ schemaVersion: "S20AbilityBatch@1", cards: [profile("card-0")] }])).toThrow(/complete|missing|identit/i);
    expect(() => api.assembleS20AbilityOutput?.(input(), [{ schemaVersion: "S20AbilityBatch@1", cards: [profile("card-0"), profile("card-0")] }])).toThrow(/duplicate/i);
  });
  it("keeps prompt instructions fact-only and explicit about unsupported mechanisms", () => {
    const request = api.buildS20AbilityRequests?.(input(), metadata)?.[0];
    const messages = JSON.stringify(request?.artifact.messages);
    expect(messages).toMatch(/unmodeled/);
    expect(messages).toMatch(/score/i);
    expect(messages).toMatch(/condition/i);
    expect(messages).toMatch(/oracleId/);
  });
  it("does not count a companion as part of the physical 100-card deck", () => {
    const full = input(2); full.facts[0].quantity = 99;
    const companion = { ...card("companion"), zone: "companion" };
    expect(api.buildS20AbilityRequests?.({ ...full, facts: [...full.facts, companion] }, { ...metadata, gateLevel: 4 }))
      .toHaveLength(1);
  });
});
