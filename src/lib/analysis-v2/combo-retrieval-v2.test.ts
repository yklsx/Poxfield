import { describe, expect, it } from "vitest";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import { captureComboSourceProcedure } from "./combo-source-procedure";
import * as retrieval from "./combo-retrieval-v2";
function procedure() {
  return captureComboSourceProcedure({ id: "synthetic", description: "Synthetic source procedure, not real card semantics.", uses: [{ card: { oracleId: "a", name: "Source A" }, quantity: 1 }, { card: { oracleId: "b", name: "Source B" }, quantity: 2 }], requires: [], produces: [{ feature: { name: "Synthetic output" }, quantity: 1 }] }, { apiVersion: "7.3.4", apiSchemaSha256: "c".repeat(64), responseSha256: "d".repeat(64), responsePointer: "/results/included/0" });
}
function fixture() {
  const deck = { schemaVersion: "D13DeckIdentityInput@1", snapshotHash: "a".repeat(64), cards: [{ oracleId: "a", name: "Local A", quantity: 1, zone: "command" }, { oracleId: "b", name: "Local B", quantity: 2, zone: "main" }] };
  const source = retrieval.freezeComboProcedureSnapshot({ sourceSnapshotVersion: "synthetic@1", sourceDeckSnapshotHash: deck.snapshotHash, capturedAt: "2026-10-30T00:00:00.000Z", sourceQuery: { endpoint: "https://backend.commanderspellbook.com/find-my-combos", requestHash: "b".repeat(64), responseHash: "d".repeat(64) },
    apiSchemaSha256: "c".repeat(64), license: { kind: "synthetic-fixture", artifactPath: "derived-mutation", attribution: "Synthetic source only", redistribution: "allowed" }, procedures: [procedure()] });
  return { deck, source };
}
describe("D-13 v2 minimal original-procedure candidate contract", () => {
  it("keeps original conditions and source result separate from local identities and later verification", () => {
    const { deck, source } = fixture(), result = retrieval.retrieveComboCandidatesV2(deck, source);
    expect(result).toHaveLength(1); expect(result[0].components).toMatchObject([{ oracleId: "a", name: "Local A", sourceName: "Source A", requiredQuantity: 1 }, { oracleId: "b", name: "Local B", sourceName: "Source B", requiredQuantity: 2 }]);
    expect(result[0].sourceProcedure.description).toEqual(procedure().description);
    expect(result[0].verification).toBe("candidate-not-rule-verified");
    expect(result[0].sourceProcedure.manaNeeded).toEqual({ status: "missing" });
  });
  it("accepts zero candidates without manufacturing a source record or model call", () => {
    const { deck, source } = fixture(); source.procedures = []; source.contentHash = hash([]);
    expect(retrieval.retrieveComboCandidatesV2(deck, source)).toEqual([]);
  });
  it.each(["deck", "response", "content", "quantity", "identity"])("fails mismatched %s before downstream semantic use", (kind) => {
    const { deck, source } = fixture();
    if (kind === "deck") deck.snapshotHash = "e".repeat(64);
    if (kind === "response") source.sourceQuery.responseHash = "e".repeat(64);
    if (kind === "content") source.contentHash = "e".repeat(64);
    if (kind === "quantity") deck.cards[1].quantity = 1;
    if (kind === "identity") deck.cards[1].oracleId = "wrong";
    expect(() => retrieval.retrieveComboCandidatesV2(deck, source)).toThrow();
  });
  it("fails unresolved templates explicitly instead of inventing source bindings or deleting a candidate", () => {
    const { deck, source } = fixture();
    const withTemplate = captureComboSourceProcedure({ id: "template", uses: [{ card: { oracleId: "a", name: "A" }, quantity: 1 }], requires: [{ template: { id: 42, name: "Synthetic template" }, quantity: 1 }] }, procedure().provenance);
    source.procedures = [withTemplate]; source.contentHash = hash(source.procedures);
    expect(() => retrieval.retrieveComboCandidatesV2(deck, source)).toThrow(/template.*unsupported|binding/i);
  });
});
