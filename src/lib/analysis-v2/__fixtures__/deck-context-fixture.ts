import { createMechanismFixture } from "./mechanism-fixture";
import {
  createIntrinsicDependencies,
  intrinsicSemanticKey,
  projectIntrinsicFacts,
} from "../intrinsic-semantics/contracts";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import { assembleDeckContextOutput } from "../deck-context";

/** Derived-mutation contract data only, never real card interpretations or model evidence. */
export function createDeckContextFixture() {
  const sample = createMechanismFixture(),
    facts = [...sample.s20Input.facts].sort((a, b) => a.oracleId.localeCompare(b.oracleId));
  facts[0].zone = "command";
  const dependencies = createIntrinsicDependencies({
    rulesVersion: sample.s20Input.rules.version,
    rulesSha256: sample.s20Input.rules.sourceSha256,
    extractorVersion: facts[0].extractorVersion,
  });
  const binding = {
    schemaVersion: "S20AuditedIntrinsicBinding@1",
    runId: "synthetic-context-fragment",
    snapshotHash: "a".repeat(64),
    cardDataVersion: "test",
    semanticSnapshotId: "b".repeat(64),
    dataKind: "agent-fixture",
    label: "Agent Fixture",
    dependenciesHash: hash(dependencies),
    offlineAuditReceiptHash: "c".repeat(64),
    offlineAuditOutputHash: "d".repeat(64),
    auditedSemanticManifestSha256: "e".repeat(64),
    cards: facts.map((fact) => {
      const projected = projectIntrinsicFacts(fact);
      const source = sample.s20Output.cards.find((card) => card.oracleId === fact.oracleId)!;
      const profile = {
        oracleId: fact.oracleId,
        abilities: source.abilities,
        lineCoverage: source.lineCoverage,
        potentialCommanderFunctions: [],
      };
      return {
        oracleId: fact.oracleId,
        quantity: fact.quantity,
        zone: fact.zone,
        factsHash: hash(projected),
        semanticKey: intrinsicSemanticKey(projected, dependencies),
        profileHash: hash(profile),
        proofHash: "f".repeat(64),
        profile,
      };
    }),
  };
  const input = {
    schemaVersion: "S20DeckContextInput@1",
    binding,
    bindingHash: hash(binding),
    intrinsicDependencies: dependencies,
    facts,
    rules: sample.s20Input.rules,
  };
  const output = assembleDeckContextOutput(input, [
    {
      schemaVersion: "S20DeckContextBatch@1",
      cards: facts.map((fact) => ({
        oracleId: fact.oracleId,
        roles: [
          {
            role: "utility.other",
            importance: "primary",
            explanation: "Derived mutation, not a real contextual assessment.",
            commanderDependencies: [],
            alternativeAbilityIds: [],
            evidence: [{ oracleId: fact.oracleId, abilityIds: [], locators: ["face[0].typeLine"], ruleNumbers: [] }],
          },
        ],
        commanderRoles:
          fact.zone === "command"
            ? [
                {
                  function: "fixed-entry",
                  abilityIds: [],
                  explanation: "Synthetic designation only.",
                  evidence: [
                    { oracleId: fact.oracleId, abilityIds: [], locators: ["face[0].typeLine"], ruleNumbers: [] },
                  ],
                },
              ]
            : [],
      })),
    },
  ]);
  return { input, output, outputHash: hash(output) };
}
