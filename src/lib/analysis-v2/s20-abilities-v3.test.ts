import { describe, expect, it } from "vitest";
import { ROLE_FACET_METHODS } from "@/lib/workflow/semantic-contracts";
import * as v3 from "./s20-abilities-v3";
import { createAbilityBatchSchemaV2 } from "./s20-abilities-v2";

const locator = "face[0].oracleText#line:1", oracleId = "synthetic-a";
const input = { schemaVersion: "S20AbilityInput@1", snapshotHash: "a".repeat(64), cardDataVersion: "test", rules: { version: "test", sourceSha256: "b".repeat(64), evidence: [] }, facts: [{ oracleId, name: "Synthetic A", quantity: 100, zone: "main", layout: "normal", manaValue: 1, colorIdentity: [], producedMana: [], keywords: [], extractorVersion: "test", cardDataVersion: "test",
  faces: [{ faceIndex: 0, name: "Synthetic A", manaCost: "{1}", typeLine: "Artifact", oracleText: "Synthetic action.", colors: [], power: null, toughness: null, loyalty: null, supertypes: [], cardTypes: ["Artifact"], subtypes: [], manaSymbols: [], hasVariableMana: false, hasPhyrexianMana: false, abilityLines: [{ lineIndex: 0, text: "Synthetic action.", kind: "spell", evidence: { evidenceId: `${oracleId}:${locator}`, sourceType: "oracle_text", sourceId: oracleId, locator, excerpt: "Synthetic action.", relation: "supports" } }] }],
}] };
const profile = { oracleId, roles: [{ role: "utility.other", importance: "primary", evidenceLocators: [locator] }], commanderRoles: [], lineCoverage: [{ faceIndex: 0, lineIndex: 0, status: "described", abilityKeys: ["a0"], reason: null }], abilities: [{ abilityKey: "a0", faceIndex: 0, lineIndexes: [0], kind: "spell", actor: "source-controller", sourceZones: ["hand"], targets: [], costs: { mana: null, additional: [], optional: [] }, conditions: [], timing: { windows: ["priority"], delay: "immediate", description: "Synthetic timing" }, outputs: [{ method: "put", resource: "cards", amount: { kind: "fixed", value: 1 }, recipient: "source-controller", object: "synthetic", fromZone: null, toZone: null, netChange: "transfer" }], frequency: { kind: "once", restriction: null }, modeGroup: null, evidenceLocators: [locator], ruleNumbers: [] }] };
const metadata = { runId: "test-s20-v52", attempt: 1, gateLevel: 1, corpusVersion: "synthetic", corpusEntryId: "synthetic", workflowVersion: "analysis-v2@1", createdAt: "2026-10-29T06:00:00.000Z" };
const api = v3;

describe("one shared versioned effect method taxonomy", () => {
  it("accepts every existing semantic method without rewriting or adding only one lucky label", () => {
    for (const method of ROLE_FACET_METHODS) {
      const raw = { schemaVersion: "S20AbilityBatch@3", cards: [{ ...profile, abilities: [{ ...profile.abilities[0], outputs: [{ ...profile.abilities[0].outputs[0], method }] }] }] };
      expect(api.validateAbilityBatchV3?.(input, raw, [oracleId])).toEqual(raw);
    }
  });
  it("keeps unknown methods and identity-domain errors fatal", () => {
    const raw = { schemaVersion: "S20AbilityBatch@3", cards: [profile] };
    expect(api.createAbilityBatchSchemaV3?.(input, [oracleId])?.safeParse(raw).success).toBe(true);
    for (const changed of [{ ...profile, abilities: [{ ...profile.abilities[0], outputs: [{ ...profile.abilities[0].outputs[0], method: "invented-method" }] }] }, { ...profile, roles: [{ ...profile.roles[0], evidenceLocators: [`${oracleId}:${locator}`] }] }]) {
      expect(() => api.validateAbilityBatchV3?.(input, { ...raw, cards: [changed] }, [oracleId])).toThrow();
    }
  });
  it("creates a new node/schema/policy track and leaves the old schema unchanged", () => {
    expect(api.buildS20AbilityRequestsV3?.(input, metadata)?.[0].artifact).toMatchObject({ nodeVersion: "5.2.0", outputSchemaVersion: "S20AbilityBatch@3", promptVersion: "s20-ability-prompt@3", policyVersion: "s20-ability-policy@3" });
    expect(createAbilityBatchSchemaV2(input, [oracleId]).safeParse({ schemaVersion: "S20AbilityBatch@2", cards: [profile] }).success).toBe(false);
  });
  it("allocates card-local ability keys in the request and schema rather than asking the model to invent identifiers", () => {
    const request = api.buildS20AbilityRequestsV3(input, metadata)[0].artifact;
    const task = JSON.parse(request.messages[1].content);
    expect(task.abilityKeyInventory).toEqual(Array.from({ length: 32 }, (_, i) => `a${i}`));
    const schema = JSON.stringify(request.outputJsonSchema);
    expect(schema).toContain('"a31"');
  });
});
