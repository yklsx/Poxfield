import { describe, expect, it } from "vitest";
import { createDeckContextFixture } from "./__fixtures__/deck-context-fixture";
import { captureComboSourceProcedure } from "./combo-source-procedure";
import { freezeComboProcedureSnapshot, retrieveComboCandidatesV2 } from "./combo-retrieval-v2";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import * as combo from "./known-combo-analysis";
function fixture(empty = false) {
  const intrinsic = createDeckContextFixture().input, deck = { schemaVersion: "D13DeckIdentityInput@1", snapshotHash: intrinsic.binding.snapshotHash, cards: intrinsic.facts.map((fact) => ({ oracleId: fact.oracleId, name: fact.name, quantity: fact.quantity, zone: fact.zone })) };
  const procedures = empty ? [] : [captureComboSourceProcedure({ id: "synthetic", description: "Derived-mutation source procedure only.", manaNeeded: "", easyPrerequisites: "", notablePrerequisites: "", notes: "", requires: [], produces: [], uses: intrinsic.facts.slice(0, 2).map((fact) => ({ card: { oracleId: fact.oracleId, name: fact.name }, quantity: fact.quantity, zoneLocations: ["B"], mustBeCommander: false, usedFace: 1 })) }, { apiVersion: "7.3.4", apiSchemaSha256: "c".repeat(64), responseSha256: "d".repeat(64), responsePointer: "/results/included/0" })];
  const source = freezeComboProcedureSnapshot({ sourceSnapshotVersion: "synthetic@1", sourceDeckSnapshotHash: deck.snapshotHash, capturedAt: "2026-10-30T00:00:00.000Z", apiSchemaSha256: "c".repeat(64), sourceQuery: { endpoint: "https://backend.commanderspellbook.com/find-my-combos", requestHash: "e".repeat(64), responseHash: "d".repeat(64) }, license: { kind: "synthetic-fixture", artifactPath: "derived-mutation", attribution: "Synthetic only", redistribution: "allowed" }, procedures });
  const candidates = retrieveComboCandidatesV2(deck, source);
  return { schemaVersion: "S23KnownComboInput@1", deck, source, candidates, candidateOutputHash: hash(candidates), cardDataVersion: "test", facts: intrinsic.facts, rules: intrinsic.rules, componentSemantics: empty ? null : { binding: intrinsic.binding, dependencies: intrinsic.intrinsicDependencies } };
}
function negative(input: ReturnType<typeof fixture>) {
  const candidate = input.candidates[0];
  return { candidateId: candidate.candidateId, verdict: "rejected", explanation: "Derived mutation; not a real combo result.", componentStates: candidate.components.map((component) => ({ oracleId: component.oracleId, requiredQuantity: component.requiredQuantity, requiredZones: ["battlefield"], conditions: [] })),
    startingRequirements: [], steps: [], loop: { kind: "none", repeatStepKeys: [], resetRequirements: [], netResourceChanges: [], restrictions: [] }, outlet: { kind: "none", abilityIds: [], description: "No derived terminal claim." }, gaps: ["Synthetic unsupported execution."],
    evidence: candidate.components.map((component) => ({ oracleId: component.oracleId, abilityIds: [], locators: ["face[0].typeLine"], ruleNumbers: [] })), ruleNumbers: [],
  };
}
describe("independent known-combo execution candidates", () => {
  it("returns a source-bound empty result with zero requests only for an actually empty complete inventory", () => {
    const input = fixture(true), result = combo.assembleKnownComboOutput(input, []);
    expect(result.evaluations).toEqual([]); expect(result.requiresGeneration).toBe(false);
    expect(result.sourceContentHash).toBe(input.source.contentHash);
    expect(result.deterministicVerification.ruleExecutionVerified).toBe(false);
    expect(combo.buildKnownComboRequests(input, { runId: "synthetic-empty", attempt: 1, gateLevel: 1, corpusVersion: "derived-mutation", corpusEntryId: "synthetic", workflowVersion: "analysis@2", createdAt: "2026-10-30T00:00:00.000Z" })).toEqual([]);
  });
  it("preserves explicit negative decisions and never promotes a source claim to verified combo", () => {
    const input = fixture(), raw = { schemaVersion: "S23KnownComboBatch@1", evaluations: [negative(input)] }, result = combo.assembleKnownComboOutput(input, [raw]);
    expect(result.evaluations[0].verdict).toBe("rejected");
    expect(result.deterministicVerification.kind).toBe("identity-and-reference-only");
    expect("verifiedComboCount" in result).toBe(false);
  });
  it("requires exact source candidates and accepted component semantics before a nonempty semantic call", () => {
    const input = fixture(); input.componentSemantics = null;
    expect(() => combo.validateKnownComboInput(input)).toThrow(/component.*semantic|intrinsic/i);
    const changed = fixture(); changed.candidateOutputHash = "0".repeat(64);
    expect(() => combo.validateKnownComboInput(changed)).toThrow(/candidate.*hash/i);
    expect(() => combo.assembleKnownComboOutput(fixture(), [])).toThrow(/complete/i);
  });
  it("requires all participant evidence and supported candidates' execution steps", () => {
    const input = fixture(), row = negative(input); row.verdict = "supported";
    expect(() => combo.validateKnownComboBatch(input, { schemaVersion: "S23KnownComboBatch@1", evaluations: [row] }, [row.candidateId])).toThrow(/step/i);
    row.verdict = "rejected"; row.evidence.pop();
    expect(() => combo.validateKnownComboBatch(input, { schemaVersion: "S23KnownComboBatch@1", evaluations: [row] }, [row.candidateId])).toThrow(/participant|evidence/i);
  });
});
