import { createMechanismFixture } from "./mechanism-fixture";
import { createIntrinsicPreparation } from "../intrinsic-semantics/preparation";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import { assembleDeckContextOutput } from "../deck-context";

/** Derived-mutation contract data only, never real card interpretations or model evidence. */
export function createDeckContextFixture() {
  const sample = createMechanismFixture(), facts = [...sample.s20Input.facts].sort((a, b) => a.oracleId.localeCompare(b.oracleId)); facts[0].zone = "command";
  const prep = createIntrinsicPreparation({ facts, rules: sample.s20Input.rules, source: { relativePath: "data/synthetic.sqlite", sha256: "f".repeat(64), dataVersion: "test" } });
  const binding = { schemaVersion: "S20AuditedIntrinsicBinding@1", runId: "synthetic-context-fragment", snapshotHash: "a".repeat(64), cardDataVersion: "test", semanticSnapshotId: "b".repeat(64), dataKind: "agent-fixture", label: "Agent Fixture", dependenciesHash: hash(prep.dependencies), offlineAuditReceiptHash: "c".repeat(64), offlineAuditOutputHash: "d".repeat(64), auditedSemanticManifestSha256: "e".repeat(64),
    cards: facts.map((fact) => {
      const semantic = prep.cards.find((card) => card.facts.oracleId === fact.oracleId)!, source = sample.s20Output.cards.find((card) => card.oracleId === fact.oracleId)!;
      const profile = { oracleId: fact.oracleId, abilities: source.abilities, lineCoverage: source.lineCoverage, potentialCommanderFunctions: [] };
      return { oracleId: fact.oracleId, quantity: fact.quantity, zone: fact.zone, factsHash: semantic.factsHash, semanticKey: semantic.semanticKey, profileHash: hash(profile), proofHash: "f".repeat(64), profile };
    }),
  };
  const input = { schemaVersion: "S20DeckContextInput@1", binding, bindingHash: hash(binding), intrinsicDependencies: prep.dependencies, facts, rules: sample.s20Input.rules };
  const output = assembleDeckContextOutput(input, [{ schemaVersion: "S20DeckContextBatch@1", cards: facts.map((fact) => ({ oracleId: fact.oracleId,
    roles: [{ role: "utility.other", importance: "primary", explanation: "Derived mutation, not a real contextual assessment.", commanderDependencies: [], alternativeAbilityIds: [], evidence: [{ oracleId: fact.oracleId, abilityIds: [], locators: ["face[0].typeLine"], ruleNumbers: [] }] }],
    commanderRoles: fact.zone === "command" ? [{ function: "fixed-entry", abilityIds: [], explanation: "Synthetic designation only.", evidence: [{ oracleId: fact.oracleId, abilityIds: [], locators: ["face[0].typeLine"], ruleNumbers: [] }] }] : [],
  })) }]);
  return { input, output, outputHash: hash(output) };
}
