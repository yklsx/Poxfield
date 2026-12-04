import { createSemanticArtifactHash } from "@/lib/workflow/semantic-cache";

// Derived-mutation mathematical channels, not real card semantics or Corpus entries.
export function createMechanismFixture() {
  const ids = ["maker", "sacrifice", "payoff"], locator = "face[0].oracleText#line:1";
  const facts = ids.map((oracleId) => ({ oracleId, name: `Synthetic ${oracleId}`, quantity: 1, zone: "main", layout: "normal", manaValue: 0, colorIdentity: [], producedMana: [], keywords: [], extractorVersion: "test", cardDataVersion: "test", faces: [{ faceIndex: 0, name: `Synthetic ${oracleId}`, manaCost: "{0}", typeLine: "Artifact", oracleText: "Synthetic channel.", colors: [], power: null, toughness: null, loyalty: null, supertypes: [], cardTypes: ["Artifact"], subtypes: [], manaSymbols: [], hasVariableMana: false, hasPhyrexianMana: false, abilityLines: [{ lineIndex: 0, text: "Synthetic channel.", kind: "spell", evidence: { evidenceId: `${oracleId}:${locator}`, sourceType: "oracle_text", sourceId: oracleId, locator, excerpt: "Synthetic channel.", relation: "supports" } }] }] }));
  const cards = ids.map((oracleId, i) => ({ oracleId, roles: [{ role: "utility.other", importance: "primary", evidenceLocators: [locator] }], commanderRoles: [], lineCoverage: [{ faceIndex: 0, lineIndex: 0, status: "described", abilityKeys: ["a0"], reason: null }], abilities: [{ abilityKey: "a0", faceIndex: 0, lineIndexes: [0], kind: i === 2 ? "triggered" : "activated", actor: "source-controller", sourceZones: ["battlefield"], targets: [], costs: { mana: null, additional: i === 1 ? [{ kind: "sacrifice", description: "Synthetic cost." }] : [], optional: [] }, conditions: [], timing: { windows: ["priority"], delay: "immediate", description: "Synthetic timing." }, outputs: [{ method: ["create-token", "draw", "deal-damage"][i], resource: ["tokens", "cards", "life"][i], amount: { kind: "fixed", value: 1 }, recipient: "source-controller", object: "synthetic", fromZone: null, toZone: null, netChange: "gain" }], frequency: { kind: "repeatable", restriction: null }, modeGroup: null, evidenceLocators: [locator], ruleNumbers: [] }] }));
  const s20Input = { schemaVersion: "S20AbilityInput@1", snapshotHash: "a".repeat(64), cardDataVersion: "test", facts, rules: { version: "test", sourceSha256: "b".repeat(64), evidence: [] } };
  const s20Output = { schemaVersion: "S20AbilityOutput@3", cards };
  const policy = { version: "synthetic-mechanism-policy@1", maximumPairs: 32, maximumPackages: 16, maximumPackageParticipants: 4, maximumSearchOperations: 10000, commanderPriorityBonus: 1,
    rules: [
      { ruleId: "tokens-to-cost", producerMethod: "create-token", producerResource: "tokens", producerRecipient: "source-controller", consumerCost: "sacrifice", consumerKind: null, consumerRolePrefix: null, priority: 10 },
      { ruleId: "cards-to-trigger", producerMethod: "draw", producerResource: "cards", producerRecipient: "source-controller", consumerCost: null, consumerKind: "triggered", consumerRolePrefix: null, priority: 10 },
    ],
  };
  return { schemaVersion: "S21MechanismInput@1", s20Input, s20Output, s20OutputHash: createSemanticArtifactHash(s20Output), policy };
}
