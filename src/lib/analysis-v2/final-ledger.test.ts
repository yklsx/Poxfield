import { describe, expect, it } from "vitest";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import { buildFinalLedger, buildContextAwareFinalLedger } from "./final-ledger";
function fixture() {
  const claims = [
    { claimId: "mechanism", kind: "mechanism", producerVerdict: "supported", statement: { synthetic: "Derived mutation mechanism, not real card semantics." }, statementHash: "", dependencyIds: [], subjectIds: ["source"], evidenceIds: ["source-line"] },
    { claimId: "plan", kind: "plan", producerVerdict: "supported", statement: { synthetic: "Derived dependent plan." }, statementHash: "", dependencyIds: ["mechanism"], subjectIds: ["source"], evidenceIds: ["source-line"] },
  ].map((claim) => ({ ...claim, statementHash: hash(claim.statement) }));
  const catalog = { schemaVersion: "OnlineAuditCatalog@1", sourceHashes: ["a".repeat(64)], claims,
    obligations: [{ obligationId: "all-assessed", kind: "assessed", required: true, claimIds: ["mechanism", "plan"] }],
    evidence: [{ evidenceId: "source-line", subjectId: "source", sourceHash: "b".repeat(64) }],
  };
  const catalogHash = hash(catalog), reviews = claims.map((claim) => ({ claimId: claim.claimId, statementHash: claim.statementHash, verdict: "accepted", reason: "Synthetic evidence-only test.", evidenceIds: ["source-line"] }));
  return { schemaVersion: "A32LedgerInput@2", catalog, catalogHash, audit: { schemaVersion: "A31OnlineAuditOutput@1", catalogHash, reviews }, auditOutputHash: hash({ schemaVersion: "A31OnlineAuditOutput@1", catalogHash, reviews }) };
}
function reseal(input: ReturnType<typeof fixture>) { input.catalogHash = hash(input.catalog); input.audit.catalogHash = input.catalogHash; input.auditOutputHash = hash(input.audit); return input; }
describe("deterministic final ledger after one online semantic audit", () => {
  it("requires explicit review of contextual claims under a new catalog/ledger identity", () => {
    const original = fixture(); original.catalog.claims[0].kind = "context";
    original.catalog.sourceHashes.push("b".repeat(64));
    const catalog = { ...original.catalog, schemaVersion: "OnlineAuditCatalog@2" }, catalogHash = hash(catalog);
    const audit = { ...original.audit, schemaVersion: "A31OnlineAuditOutput@2", catalogHash };
    const input = { schemaVersion: "A32LedgerInput@3", catalog, catalogHash, audit, auditOutputHash: hash(audit) };
    const result = buildContextAwareFinalLedger(input);
    expect(result.schemaVersion).toBe("A32FinalLedger@3");
    expect(result.node.nodeVersion).toBe("3.0.0");
    expect(result.claims.find((claim) => claim.claimId === "mechanism")?.kind).toBe("context");
    input.audit.reviews.shift(); input.auditOutputHash = hash(input.audit);
    expect(() => buildContextAwareFinalLedger(input)).toThrow(/complete|exact/i);
    expect(() => buildFinalLedger(input)).toThrow();
  });
  it.each(["foreign-evidence-source", "uncovered-required-claim"])("rejects incomplete context-aware catalog authority: %s", (kind) => {
    const original = fixture(); original.catalog.sourceHashes.push("b".repeat(64));
    if (kind === "foreign-evidence-source") original.catalog.evidence[0].sourceHash = "f".repeat(64);
    if (kind === "uncovered-required-claim") original.catalog.obligations[0].claimIds.pop();
    const catalog = { ...original.catalog, schemaVersion: "OnlineAuditCatalog@2" }, catalogHash = hash(catalog), audit = { ...original.audit, schemaVersion: "A31OnlineAuditOutput@2", catalogHash };
    expect(() => buildContextAwareFinalLedger({ schemaVersion: "A32LedgerInput@3", catalog, catalogHash, audit, auditOutputHash: hash(audit) })).toThrow(/source|obligation|coverage/i);
  });
  it("preserves statements and produces a reproducible ledger without a model", () => {
    const input = fixture(), result = buildFinalLedger(input);
    expect(result.usableClaimIds).toEqual(["mechanism", "plan"]);
    expect(result.claims[0].statement).toEqual(input.catalog.claims[0].statement);
    expect(result).toEqual(buildFinalLedger(structuredClone(input)));
    expect(result.node).toMatchObject({ nodeId: "A-32", kind: "deterministic" });
  });
  it("never auto-accepts an unreviewed game plan merely because it is not flagged", () => {
    const input = fixture(); input.audit.reviews.pop(); reseal(input);
    expect(() => buildFinalLedger(input)).toThrow(/exact|missing|complete/i);
  });
  it.each(["missing", "duplicate", "extra", "unresolved", "stale-statement", "missing-evidence"])("fails an incomplete critical audit: %s", (kind) => {
    const input = fixture();
    if (kind === "missing") input.audit.reviews.pop();
    if (kind === "duplicate") input.audit.reviews.push(input.audit.reviews[0]);
    if (kind === "extra") input.audit.reviews.push({ ...input.audit.reviews[0], claimId: "invented" });
    if (kind === "unresolved") input.audit.reviews[1].verdict = "unresolved";
    if (kind === "stale-statement") input.audit.reviews[1].statementHash = "c".repeat(64);
    if (kind === "missing-evidence") input.audit.reviews[1].evidenceIds = [];
    reseal(input); expect(() => buildFinalLedger(input)).toThrow();
  });
  it("consumes justified rejection normally while refusing a dependent accepted assertion", () => {
    const input = fixture(); input.audit.reviews[0].verdict = "rejected"; reseal(input);
    expect(() => buildFinalLedger(input)).toThrow(/dependenc/i);
    input.audit.reviews[1].verdict = "rejected"; reseal(input);
    expect(buildFinalLedger(input).usableClaimIds).toEqual([]);
  });
  it.each(["rejected", "unresolved"])("an accepted review of an original %s assertion never makes a usable mechanism", (verdict) => {
    const input = fixture(); input.catalog.claims[0].producerVerdict = verdict; input.audit.reviews[1].verdict = "rejected"; reseal(input);
    expect(buildFinalLedger(input).usableClaimIds).toEqual([]);
    expect(buildFinalLedger(input).claims[0].disposition).toBe("producer-negative");
  });
  it("cannot satisfy a required usable-conclusion obligation with a rejected claim", () => {
    const input = fixture(); input.catalog.obligations[0].kind = "usable"; input.audit.reviews.forEach((review) => { review.verdict = "rejected"; }); reseal(input);
    expect(() => buildFinalLedger(input)).toThrow(/obligation/i);
  });
  it.each(["cycle", "unknown", "duplicate"])("refuses a malformed dependency graph: %s", (kind) => {
    const input = fixture();
    if (kind === "cycle") input.catalog.claims[0].dependencyIds = ["plan"];
    if (kind === "unknown") input.catalog.claims[0].dependencyIds = ["absent"];
    if (kind === "duplicate") input.catalog.claims[1].dependencyIds = ["mechanism", "mechanism"];
    reseal(input); expect(() => buildFinalLedger(input)).toThrow(/dependenc|cycle/i);
  });
  it("checks all participant evidence and exact catalog/audit byte identities", () => {
    const input = fixture(); input.catalog.claims[0].subjectIds.push("other"); reseal(input);
    expect(() => buildFinalLedger(input)).toThrow(/evidence|participant/i);
    const tampered = fixture(); tampered.catalog.claims[0].statement.synthetic = "Changed.";
    expect(() => buildFinalLedger(tampered)).toThrow(/hash|identity/i);
    const audit = fixture(); audit.auditOutputHash = "f".repeat(64); expect(() => buildFinalLedger(audit)).toThrow(/hash/i);
  });
});
