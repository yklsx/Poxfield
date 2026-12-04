import { describe, expect, it } from "vitest";
import { createOnlineSourceFixture } from "./__fixtures__/online-source-fixture";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import * as pool from "./analysis-candidate-pool";

describe("complete current-run candidates before plan generation and final audit", () => {
  it("enumerates every original context/mechanism/combo statement, preserving negative verdicts and pointers", () => {
    const source = createOnlineSourceFixture(), before = hash(source), result = pool.collectAnalysisCandidatePool(source);
    expect(result.claims).toHaveLength(source.context.output.claims.length + source.mechanism.output.evaluations.length + source.combo.output.evaluations.length);
    expect(result.claims.filter((claim) => claim.kind !== "context").every((claim) => claim.producerVerdict === "rejected")).toBe(true);
    for (const claim of result.claims) expect(claim.statementHash).toBe(hash(claim.statement));
    expect(result.origins).toHaveLength(result.claims.length);
    expect(result.sourceInventories.map((item) => item.nodeId)).toEqual(["S-20", "S-22", "S-23"]);
    expect(result.evidence.every((item) => result.sourceHashes.includes(item.sourceHash))).toBe(true);
    expect(hash(source)).toBe(before);
    expect(result).toEqual(pool.collectAnalysisCandidatePool(structuredClone(source)));
  });
  it("rejects shortened producer inventories even after the caller reseals the output hash", () => {
    const source = createOnlineSourceFixture(); source.mechanism.output.evaluations.pop(); source.mechanism.outputHash = hash(source.mechanism.output);
    expect(() => pool.collectAnalysisCandidatePool(source)).toThrow(/complete|batch|assembly/i);
  });
  it("refuses sources from different snapshots, facts or rule scopes", () => {
    const source = createOnlineSourceFixture(); source.combo.input.deck.snapshotHash = "0".repeat(64);
    expect(() => pool.collectAnalysisCandidatePool(source)).toThrow(/snapshot|identity|source/i);
    const changed = createOnlineSourceFixture(); changed.mechanism.input.source.facts[0].name = "different";
    expect(() => pool.collectAnalysisCandidatePool(changed)).toThrow(/hash|fact|binding/i);
  });
});
