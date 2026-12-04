import { describe, expect, it } from "vitest";
import * as abilities from "./ability-contracts";
import type { CardFactProfile } from "@/lib/workflow/contracts";

const locator = "face[0].oracleText#line:1";
const fact: CardFactProfile = {
  oracleId: "synthetic-a", name: "Synthetic A", quantity: 1, zone: "command", layout: "normal", manaValue: 1,
  colorIdentity: [], producedMana: ["C"], keywords: [], extractorVersion: "test", cardDataVersion: "test",
  faces: [{ faceIndex: 0, name: "Synthetic A", manaCost: "{1}", typeLine: "Artifact", oracleText: "Synthetic resource action.", colors: [], power: null, toughness: null, loyalty: null,
    supertypes: [], cardTypes: ["Artifact"], subtypes: [], manaSymbols: ["{1}"], hasVariableMana: false, hasPhyrexianMana: false,
    abilityLines: [{ lineIndex: 0, text: "Synthetic resource action.", kind: "activated", evidence: { evidenceId: `synthetic-a:${locator}`, sourceType: "oracle_text", sourceId: "synthetic-a", locator, excerpt: "Synthetic resource action.", relation: "supports" } }],
  }],
};
const input = { schemaVersion: "S20AbilityInput@1", snapshotHash: "a".repeat(64), cardDataVersion: "test", facts: [fact], rules: { version: "test", sourceSha256: "b".repeat(64), evidence: [] } };
const ability = {
  abilityKey: "a0", faceIndex: 0, lineIndexes: [0], kind: "activated", actor: "source-controller", sourceZones: ["battlefield"],
  targets: [{ controller: "source-controller", selector: "self", required: false }],
  costs: { mana: null, additional: [{ kind: "tap-source", description: "Synthetic tap cost." }], optional: [] },
  conditions: [], timing: { windows: ["priority"], delay: "immediate", description: "Synthetic activation window." },
  outputs: [{ method: "add-mana", resource: "mana", amount: { kind: "fixed", value: 1 }, recipient: "source-controller", object: "C", fromZone: null, toZone: null, netChange: "gain" }],
  frequency: { kind: "repeatable", restriction: null }, modeGroup: null, evidenceLocators: [locator], ruleNumbers: [],
};
const profile = {
  oracleId: "synthetic-a", roles: [{ role: "mana.ramp.rock", importance: "primary", evidenceLocators: [locator] }],
  abilities: [ability], lineCoverage: [{ faceIndex: 0, lineIndex: 0, status: "described", abilityKeys: ["a0"], reason: null }],
  commanderRoles: [{ role: "resource-engine", abilityKeys: ["a0"], evidenceLocators: [locator] }],
};
const output = { schemaVersion: "S20AbilityBatch@1", cards: [profile] };
const api = abilities;

describe("ability-level semantic contracts", () => {
  it("retains conditions, costs, effects, timing and commander context as facts", () => {
    expect(api.validateAbilityBatch?.(input, output, ["synthetic-a"])).toEqual(output);
  });
  it.each([
    { cards: [] }, { cards: [profile, profile] }, { cards: [{ ...profile, oracleId: "unknown" }] },
    { cards: [{ ...profile, power: 9 }] },
    { cards: [{ ...profile, abilities: [{ ...ability, strength: 9 }] }] },
    { cards: [{ ...profile, abilities: [{ ...ability, evidenceLocators: ["invented"] }] }] },
    { cards: [{ ...profile, abilities: [{ ...ability, faceIndex: 1 }] }] },
    { cards: [{ ...profile, abilities: [{ ...ability, lineIndexes: [4] }] }] },
    { cards: [{ ...profile, abilities: [{ ...ability, ruleNumbers: ["118.9"] }] }] },
    { cards: [{ ...profile, abilities: [ability, ability] }] },
    { cards: [{ ...profile, lineCoverage: [] }] },
    { cards: [{ ...profile, commanderRoles: [{ ...profile.commanderRoles[0], abilityKeys: ["missing"] }] }] },
    { cards: [{ ...profile, roles: [{ ...profile.roles[0], importance: "secondary" }] }] },
  ])("rejects identities, unsupported scores or invalid references %#", (change) => {
    expect(() => api.validateAbilityBatch?.(input, { ...output, ...change }, ["synthetic-a"])).toThrow();
  });
  it("keeps an unmodeled line explicit rather than inventing an empty capability", () => {
    const unresolved = { ...profile, abilities: [], commanderRoles: [{ role: "color-identity", abilityKeys: [], evidenceLocators: ["face[0].typeLine"] }], lineCoverage: [{ faceIndex: 0, lineIndex: 0, status: "unmodeled", abilityKeys: [], reason: "Synthetic mechanism is not described." }] };
    expect(api.validateAbilityBatch?.(input, { ...output, cards: [unresolved] }, ["synthetic-a"]))
      .toMatchObject({ cards: [{ lineCoverage: [{ status: "unmodeled" }] }] });
  });
  it("cannot attach commander roles to a main-deck card", () => {
    expect(() => api.validateAbilityBatch?.({ ...input, facts: [{ ...fact, zone: "main" }] }, output, ["synthetic-a"])).toThrow(/commander/i);
  });
  it("preserves a companion as a distinct input zone", () => {
    expect(api.validateAbilityBatch({ ...input, facts: [{ ...fact, zone: "companion" }] }, { ...output, cards: [{ ...profile, commanderRoles: [] }] }, ["synthetic-a"]))
      .toMatchObject({ cards: [{ oracleId: "synthetic-a", commanderRoles: [] }] });
  });
  it("does not confuse full-deck identity with a subset batch", () => {
    const second = { ...fact, oracleId: "synthetic-b", name: "Synthetic B", zone: "main", faces: fact.faces.map((face) => ({ ...face, abilityLines: face.abilityLines.map((line) => ({ ...line, evidence: { ...line.evidence, sourceId: "synthetic-b", evidenceId: `synthetic-b:${locator}` } })) })) };
    expect(api.validateAbilityBatch?.({ ...input, facts: [fact, second] }, output, ["synthetic-a"]))
      .toMatchObject({ cards: [{ oracleId: "synthetic-a" }] });
    expect(() => api.validateAbilityBatch?.({ ...input, facts: [fact, second] }, output, ["synthetic-a", "synthetic-b"])).toThrow();
  });
});
