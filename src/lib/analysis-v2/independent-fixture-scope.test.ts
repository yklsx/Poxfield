import { describe, expect, it } from "vitest";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import * as fixture from "./independent-fixture-scope";
const source = () => ({ schemaVersion: "IndependentAnalysisFixtureSource@1", fixtureId: "synthetic-plan-01", origin: { kind: "derived-mutation", purpose: "independent-node-development", realDeck: false, productionData: false }, nodeId: "S-24", nodeVersion: "2.0.0", input: { schemaVersion: "synthetic@1", value: "Synthetic only." }, inputHash: hash({ schemaVersion: "synthetic@1", value: "Synthetic only." }) });
describe("independent derived fixture Gate scope", () => {
  it("separates fixture/preflight file paths from the stricter model artifact namespace", () => {
    expect(fixture.independentFixtureDataPathSchema.parse(".runtime/analysis-v2/independent-fixtures/20261031-01/s-24-source.json")).toContain("analysis-v2");
    expect(fixture.independentFixtureDataPathSchema.parse(".runtime/analysis-v2-corpus-preflight-20261031.json")).toContain("preflight");
    expect(() => fixture.independentFixtureDataPathSchema.parse(".runtime/analysis-v2/../../data/key.json")).toThrow();
  });
  it("allows only the explicitly marked offline/minimal structural levels", () => {
    expect(fixture.validateIndependentFixtureScope(source(), "S-24", "2.0.0", 1).origin.kind).toBe("derived-mutation");
    expect(() => fixture.validateIndependentFixtureScope(source(), "S-24", "2.0.0", 2)).toThrow(/Gate|scope/i);
  });
  it.each(["identity", "hash", "real", "production"])("rejects misleading fixture provenance: %s", (kind) => {
    const changed = source();
    if (kind === "identity") changed.nodeId = "A-31";
    if (kind === "hash") changed.input.value = "changed";
    if (kind === "real") changed.origin.realDeck = true;
    if (kind === "production") changed.origin.productionData = true;
    expect(() => fixture.validateIndependentFixtureScope(changed, "S-24", "2.0.0", 1)).toThrow();
  });
});
