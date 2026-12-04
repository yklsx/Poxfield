import { describe, expect, it } from "vitest";
import * as v2 from "./s20-abilities-v2";
import { buildS20AbilityRequests } from "./s20-abilities";
import { abilityBatchSchema } from "./ability-contracts";

const locator = "face[0].oracleText#line:1", oracleId = "synthetic-a";
const fact = { oracleId, name: "Synthetic A", quantity: 100, zone: "main", layout: "normal", manaValue: 1, colorIdentity: [], producedMana: [], keywords: [], extractorVersion: "test", cardDataVersion: "test",
  faces: [{ faceIndex: 0, name: "Synthetic A", manaCost: "{1}", typeLine: "Artifact", oracleText: "Synthetic action.", colors: [], power: null, toughness: null, loyalty: null, supertypes: [], cardTypes: ["Artifact"], subtypes: [], manaSymbols: [], hasVariableMana: false, hasPhyrexianMana: false,
    abilityLines: [{ lineIndex: 0, text: "Synthetic action.", kind: "activated", evidence: { evidenceId: `${oracleId}:${locator}`, sourceType: "oracle_text", sourceId: oracleId, locator, excerpt: "Synthetic action.", relation: "supports" } }],
  }],
};
const input = { schemaVersion: "S20AbilityInput@1", snapshotHash: "a".repeat(64), cardDataVersion: "test", facts: [fact], rules: { version: "test", sourceSha256: "b".repeat(64), evidence: [] } };
const profile = { oracleId, roles: [{ role: "utility.other", importance: "primary", evidenceLocators: [locator] }], abilities: [], commanderRoles: [], lineCoverage: [{ faceIndex: 0, lineIndex: 0, status: "unmodeled", abilityKeys: [], reason: "Synthetic contract fixture." }] };
const batch = { schemaVersion: "S20AbilityBatch@2", cards: [profile] };
const metadata = { runId: "test-s20-v51", attempt: 1, gateLevel: 1, corpusVersion: "synthetic", corpusEntryId: "synthetic", workflowVersion: "analysis-v2@1", createdAt: "2026-10-29T06:00:00.000Z" };
const api = v2;

describe("explicit S-20 evidence identity domains", () => {
  it("exports a new node/prompt/schema version with a canonical locator inventory", () => {
    const request = api.buildS20AbilityRequestsV2?.(input, metadata)?.[0];
    expect(request?.artifact).toMatchObject({ nodeVersion: "5.1.0", promptVersion: "s20-ability-prompt@2", outputSchemaVersion: "S20AbilityBatch@2" });
    const task = JSON.parse(request!.artifact.messages[1].content);
    expect(task.evidenceLocatorInventory).toEqual([{ oracleId, allowedLocators: expect.arrayContaining([locator, "face[0].typeLine"]) }]);
  });
  it("uses a JSON-schema enum that cannot confuse evidenceId with locator", () => {
    const schema = api.createAbilityBatchSchemaV2?.(input, [oracleId]);
    expect(schema?.safeParse(batch).success).toBe(true);
    expect(schema?.safeParse({ ...batch, cards: [{ ...profile, roles: [{ ...profile.roles[0], evidenceLocators: [`${oracleId}:${locator}`] }] }] }).success).toBe(false);
    const jsonSchema = JSON.stringify(api.buildS20AbilityRequestsV2?.(input, metadata)?.[0].artifact.outputJsonSchema);
    expect(jsonSchema).toContain(locator);
    expect(jsonSchema).not.toContain(`${oracleId}:${locator}`);
  });
  it("does not repair a prefixed ID into a locator", () => {
    expect(() => api.validateAbilityBatchV2?.(input, { ...batch, cards: [{ ...profile, roles: [{ ...profile.roles[0], evidenceLocators: [`${oracleId}:${locator}`] }] }] }, [oracleId])).toThrow();
  });
  it("preserves semantic values during versioned assembly and keeps v1 readable", () => {
    expect(api.assembleS20AbilityOutputV2?.(input, [batch])).toEqual({ schemaVersion: "S20AbilityOutput@2", cards: [profile] });
    expect(abilityBatchSchema.safeParse({ ...batch, schemaVersion: "S20AbilityBatch@1" }).success).toBe(true);
    expect(buildS20AbilityRequests(input, metadata)[0].artifact.nodeVersion).toBe("5.0.0");
  });
  it("cannot build a schema for unknown or duplicate batch identities", () => {
    expect(() => api.createAbilityBatchSchemaV2?.(input, ["other"])).toThrow();
    expect(() => api.createAbilityBatchSchemaV2?.(input, [oracleId, oracleId])).toThrow();
  });
});
