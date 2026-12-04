import { describe, expect, it } from "vitest";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import { captureComboSourceProcedure, validateComboSourceProcedure } from "./combo-source-procedure";
const provenance = { apiVersion: "7.3.4", apiSchemaSha256: "a".repeat(64), responseSha256: "b".repeat(64), responsePointer: "/results/included/0" };
function source() {
  return { id: "synthetic-only", description: "Synthetic action one.\nSynthetic optional action two.\nRepeat if the condition holds.", manaNeeded: "{2}", easyPrerequisites: "", notablePrerequisites: "Synthetic prerequisite.", notes: "Synthetic note.",
    uses: [{ card: { oracleId: "synthetic-a", name: "Synthetic A" }, quantity: 1, usedFace: null, zoneLocations: ["B"], mustBeCommander: false, battlefieldCardState: "Untapped", graveyardCardState: "", exileCardState: "", libraryCardState: "" }, { card: { oracleId: "synthetic-b", name: "Synthetic B" }, quantity: 1 }], requires: [], produces: [{ feature: { name: "Synthetic result" }, quantity: 1 }] };
}
describe("minimal original combo procedure transport", () => {
  it("preserves exact source text/conditions/results and raw state fields without declaring verified steps", () => {
    const raw = source(), captured = captureComboSourceProcedure(raw, provenance);
    expect(captured.description).toEqual({ status: "present", value: raw.description });
    expect(captured.manaNeeded).toEqual({ status: "present", value: "{2}" });
    expect(captured.uses[0].zoneLocations).toEqual({ status: "present", value: ["B"] });
    expect(captured.produces).toEqual({ status: "present", value: [{ name: "Synthetic result", quantity: 1 }] });
    expect(captured).not.toHaveProperty("verified"); expect(captured).not.toHaveProperty("steps");
    expect(validateComboSourceProcedure(captured)).toEqual(captured);
  });
  it("distinguishes an absent source field from an explicitly empty or null field", () => {
    const captured = captureComboSourceProcedure({ id: "synthetic", uses: [{ card: { name: "Synthetic" }, quantity: 1 }] }, provenance);
    expect(captured.description).toEqual({ status: "missing" });
    expect(captured.uses[0].usedFace).toEqual({ status: "missing" });
    const known = captureComboSourceProcedure(source(), provenance);
    expect(known.easyPrerequisites).toEqual({ status: "present", value: "" });
    expect(known.uses[0].usedFace).toEqual({ status: "present", value: null });
  });
  it("preserves source quantities, 1-based faces and template restrictions instead of dropping them", () => {
    const raw = source(); raw.uses[0].quantity = 2;
    const captured = captureComboSourceProcedure({ ...raw, requires: [{ template: { id: 42, name: "Synthetic template", scryfallQuery: "synthetic-query" }, quantity: 2, zoneLocations: ["H"], mustBeCommander: true }] }, provenance);
    expect(captured.uses[0].quantity).toBe(2);
    expect(captured.requires).toMatchObject({ status: "present", value: [{ templateId: 42, quantity: 2, zoneLocations: { status: "present", value: ["H"] } }] });
    expect(() => captureComboSourceProcedure({ ...source(), uses: [{ ...source().uses[0], usedFace: 0 }] }, provenance)).toThrow();
  });
  it("binds content/provenance hashes and ignores unrelated source images and prices", () => {
    const first = captureComboSourceProcedure(source(), provenance), second = captureComboSourceProcedure({ ...source(), prices: { value: 99 }, image: "https://example.invalid/image" }, provenance);
    expect(first.contentHash).toBe(second.contentHash);
    expect(first.recordContentHash).not.toBe(second.recordContentHash);
    const tampered = structuredClone(first); tampered.description = { status: "present", value: "Changed." };
    expect(() => validateComboSourceProcedure(tampered)).toThrow(/hash/i);
    expect(first.sourceEvidenceHash).toBe(hash({ apiVersion: provenance.apiVersion, apiSchemaSha256: provenance.apiSchemaSha256, responseSha256: provenance.responseSha256, responsePointer: provenance.responsePointer, recordContentHash: first.recordContentHash }));
  });
});
