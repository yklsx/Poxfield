import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createMechanismFixture } from "./__fixtures__/mechanism-fixture";
import { createIntrinsicPreparation } from "./intrinsic-semantics/preparation";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import * as context from "./deck-context";

function fixture() {
  const synthetic = createMechanismFixture(), facts = synthetic.s20Input.facts.sort((a, b) => a.oracleId.localeCompare(b.oracleId));
  facts[0].zone = "command";
  const preparation = createIntrinsicPreparation({ facts, rules: synthetic.s20Input.rules, source: { relativePath: "data/synthetic.sqlite", sha256: "c".repeat(64), dataVersion: "test" } });
  const binding = { schemaVersion: "S20AuditedIntrinsicBinding@1", runId: "synthetic-context", snapshotHash: "a".repeat(64), cardDataVersion: "test", semanticSnapshotId: "b".repeat(64), dataKind: "agent-fixture", label: "Agent Fixture", dependenciesHash: hash(preparation.dependencies), offlineAuditReceiptHash: "c".repeat(64), offlineAuditOutputHash: "d".repeat(64), auditedSemanticManifestSha256: "e".repeat(64),
    cards: facts.map((fact) => {
      const card = preparation.cards.find((card) => card.facts.oracleId === fact.oracleId)!, output = synthetic.s20Output.cards.find((card) => card.oracleId === fact.oracleId)!;
      const profile = { oracleId: fact.oracleId, abilities: output.abilities, lineCoverage: output.lineCoverage, potentialCommanderFunctions: [] };
      return { oracleId: fact.oracleId, quantity: fact.quantity, zone: fact.zone, factsHash: card.factsHash, semanticKey: card.semanticKey, profileHash: hash(profile), proofHash: "f".repeat(64), profile };
    }),
  };
  const input = { schemaVersion: "S20DeckContextInput@1", binding, bindingHash: hash(binding), intrinsicDependencies: preparation.dependencies, facts, rules: synthetic.s20Input.rules };
  const cards: z.infer<typeof context.contextCardSchema>[] = facts.map((fact) => ({ oracleId: fact.oracleId, roles: [{ role: "utility.other", importance: "primary", explanation: "Derived-mutation role only.", commanderDependencies: [], alternativeAbilityIds: [], evidence: [{ oracleId: fact.oracleId, abilityIds: [], locators: ["face[0].typeLine"], ruleNumbers: [] }] }],
    commanderRoles: fact.zone === "command" ? [{ function: "color-identity", abilityIds: [], explanation: "Derived-mutation designation only.", evidence: [{ oracleId: fact.oracleId, abilityIds: [], locators: ["face[0].typeLine"], ruleNumbers: [] }] }] : [],
  }));
  return { input, raw: { schemaVersion: "S20DeckContextBatch@1", cards } };
}
describe("S-20 deck context with immutable intrinsic input", () => {
  it("assigns actual roles in a separate output without regenerating or rewriting intrinsic abilities", () => {
    const sample = fixture(), before = hash(sample.input.binding);
    const output = context.assembleDeckContextOutput(sample.input, [sample.raw]);
    expect(output.cards).toHaveLength(3);
    expect(output.claims.every((claim) => claim.status === "unreviewed")).toBe(true);
    expect(output.claims).toHaveLength(4);
    expect(hash(sample.input.binding)).toBe(before);
    expect("abilities" in output.cards[0]).toBe(false);
  });
  it("refuses stale facts, modified intrinsic profiles and a mismatched input binding", () => {
    const sample = fixture(); sample.input.facts[0].quantity++;
    expect(() => context.validateDeckContextInput(sample.input)).toThrow(/fact|quantity|binding/i);
    const changed = fixture(); changed.input.binding.cards[0].profile.abilities[0].outputs[0].object = "changed";
    changed.input.bindingHash = hash(changed.input.binding);
    expect(() => context.validateDeckContextInput(changed.input)).toThrow(/profile|hash/i);
  });
  it("requires every card and actual commander roles exactly once", () => {
    const sample = fixture(), ids = sample.input.facts.map((fact) => fact.oracleId);
    sample.raw.cards[0].commanderRoles = [];
    expect(() => context.validateDeckContextBatch(sample.input, sample.raw, ids)).toThrow(/commander/i);
    expect(() => context.assembleDeckContextOutput(sample.input, [{ ...sample.raw, cards: sample.raw.cards.slice(1) }])).toThrow();
  });
  it("rejects invented abilities, foreign evidence and dependencies on a noncommander", () => {
    const sample = fixture(), ids = sample.input.facts.map((fact) => fact.oracleId);
    sample.raw.cards[0].roles[0].alternativeAbilityIds.push("ability:" + "0".repeat(64));
    expect(() => context.validateDeckContextBatch(sample.input, sample.raw, ids)).toThrow(/ability/i);
    const foreign = fixture(); foreign.raw.cards[0].roles[0].evidence[0].locators = ["face[9].typeLine"];
    expect(() => context.validateDeckContextBatch(foreign.input, foreign.raw, ids)).toThrow(/evidence|locator/i);
    const invalid = fixture(); invalid.raw.cards[0].roles[0].commanderDependencies.push({ commanderOracleId: "payoff", abilityIds: [], condition: "Derived mutation." });
    expect(() => context.validateDeckContextBatch(invalid.input, invalid.raw, ids)).toThrow(/commander/i);
  });
  it("emits one independently typed semantic request per declared batch and no scoring fields", () => {
    const sample = fixture(), requests = context.buildDeckContextRequests(sample.input, { runId: "synthetic-context", attempt: 1, gateLevel: 1, corpusVersion: "derived-mutation", corpusEntryId: "synthetic", workflowVersion: "analysis-v2@2", createdAt: "2026-10-30T00:00:00.000Z" });
    expect(requests).toHaveLength(1);
    expect(requests[0].artifact.nodeId).toBe("S-20");
    expect(requests[0].artifact.nodeVersion).toBe("7.0.0");
    expect(requests[0].artifact.expectedEntityIds).toEqual(sample.input.facts.map((fact) => fact.oracleId).sort());
    expect(requests[0].artifact.messages[0].content).toMatch(/not rewrite|never rewrite/i);
  });
});
