import { describe, expect, it } from "vitest";
import { createCandidatePlanFixture } from "./__fixtures__/candidate-plan-fixture";
import { assembleCandidatePlanOutput } from "./candidate-plan";
import { buildCompleteOnlineAuditCatalog } from "./online-audit-catalog";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import * as review from "./online-audit";

function fixture() {
  const sample = createCandidatePlanFixture(), planOutput = assembleCandidatePlanOutput(sample.input, [sample.batch]);
  const source = { schemaVersion: "CompleteOnlineAuditSource@1", planInput: sample.input, planOutput, planOutputHash: hash(planOutput) }, construction = buildCompleteOnlineAuditCatalog(source);
  const rows = construction.catalog.claims.map((claim) => ({ claimId: claim.claimId, statementHash: claim.statementHash, verdict: "accepted" as "accepted" | "rejected" | "unresolved", reason: "Derived-mutation contract decision, not a model audit.", evidenceIds: claim.evidenceIds }));
  const batches = Array.from({ length: Math.ceil(rows.length / review.A31_ONLINE_AUDIT_POLICY.maximumReviewsPerBatch) }, (_, index) => ({ schemaVersion: "A31OnlineAuditBatch@1", reviews: rows.slice(index * review.A31_ONLINE_AUDIT_POLICY.maximumReviewsPerBatch, (index + 1) * review.A31_ONLINE_AUDIT_POLICY.maximumReviewsPerBatch) }));
  return { source, construction, rows, batches };
}
function ledgerInput(sample: ReturnType<typeof fixture>, audit = review.assembleOnlineAuditOutput(sample.source, sample.batches)) {
  return { schemaVersion: "A32CompleteLedgerInput@1", source: sample.source, catalog: sample.construction.catalog, catalogHash: sample.construction.catalogHash, audit, auditOutputHash: hash(audit) };
}
describe("A-31 complete decisions to A-32 deterministic ledger", () => {
  it("preserves every negative producer without promotion and consumes an explicitly audited plan", () => {
    const sample = fixture(), output = review.assembleOnlineAuditOutput(sample.source, sample.batches), ledger = review.buildCompleteOnlineLedger(ledgerInput(sample, output));
    expect(output.reviews).toHaveLength(sample.construction.catalog.claims.length);
    expect(ledger.schemaVersion).toBe("A32FinalLedger@3");
    expect(ledger.claims.filter((claim) => claim.producerVerdict === "rejected").every((claim) => claim.disposition === "producer-negative")).toBe(true);
    expect(sample.source.planOutput.claims.every((claim) => ledger.usableClaimIds.includes(claim.claimId))).toBe(true);
  });
  it.each(["missing-batch", "missing-review", "duplicate", "extra", "stale-statement", "missing-participant"])("rejects incomplete or foreign audit structure: %s", (kind) => {
    const sample = fixture();
    if (kind === "missing-batch") sample.batches.pop();
    if (kind === "missing-review") sample.batches[0].reviews.pop();
    if (kind === "duplicate") sample.batches[0].reviews[1] = sample.batches[0].reviews[0];
    if (kind === "extra") sample.batches[0].reviews.push({ ...sample.rows[0], claimId: "invented" });
    if (kind === "stale-statement") sample.batches[0].reviews[0].statementHash = "0".repeat(64);
    if (kind === "missing-participant") sample.batches[0].reviews[0].evidenceIds = [];
    expect(() => review.assembleOnlineAuditOutput(sample.source, sample.batches)).toThrow();
  });
  it("rejects a deleted required obligation even after all caller hashes are recomputed", () => {
    const sample = fixture(), input = ledgerInput(sample); input.catalog.obligations.pop(); input.catalogHash = hash(input.catalog); input.audit.catalogHash = input.catalogHash; input.auditOutputHash = hash(input.audit);
    expect(() => review.buildCompleteOnlineLedger(input)).toThrow(/complete|construction|catalog/i);
  });
  it("keeps semantic unresolved decisions valid at A-31 structure while failing required final obligations", () => {
    const sample = fixture(); sample.batches[0].reviews[0].verdict = "unresolved";
    const output = review.assembleOnlineAuditOutput(sample.source, sample.batches);
    expect(output.reviews[0].verdict).toBe("unresolved");
    expect(() => review.buildCompleteOnlineLedger(ledgerInput(sample, output))).toThrow(/obligation|dependenc/i);
  });
  it("fails accepted plans with rejected source premises or rejected joint-consistency reviews", () => {
    for (const kind of ["source", "joint"]) {
      const sample = fixture(), plan = sample.source.planOutput.claims[0];
      const id = kind === "source" ? sample.source.planOutput.phases[0].sourceClaimIds[0] : sample.construction.relations.find((relation) => relation.kind === "plan-dependencies" && relation.claimIds.includes(plan.claimId))!.reviewClaimId;
      for (const batch of sample.batches) for (const row of batch.reviews) if (row.claimId === id) row.verdict = "rejected";
      expect(() => review.buildCompleteOnlineLedger(ledgerInput(sample))).toThrow(/dependenc/i);
    }
  });
  it("accepts justified rejection of a dependent plan rather than rewriting its premises", () => {
    const sample = fixture(), rejectedSource = sample.source.planOutput.phases[0].sourceClaimIds[0];
    const dependents = sample.construction.catalog.claims.filter((claim) => claim.kind === "plan" && claim.dependencyIds.includes(rejectedSource)).map((claim) => claim.claimId);
    for (const batch of sample.batches) for (const row of batch.reviews) if (row.claimId === rejectedSource || dependents.includes(row.claimId)) row.verdict = "rejected";
    const ledger = review.buildCompleteOnlineLedger(ledgerInput(sample));
    expect(ledger.usableClaimIds).not.toContain(rejectedSource); expect(ledger.usableClaimIds.filter((id) => dependents.includes(id))).toEqual([]);
  });
  it("exports exact independent packet identities and no scoring or repair instruction", () => {
    const sample = fixture(), requests = review.buildOnlineAuditRequests(sample.source, { runId: "synthetic-a31", attempt: 1, gateLevel: 1, corpusVersion: "derived-mutation", corpusEntryId: "synthetic", workflowVersion: "independent-audit@1", createdAt: "2026-10-31T00:00:00.000Z" });
    expect(requests.flatMap((request) => request.artifact.expectedEntityIds)).toEqual(sample.construction.catalog.claims.map((claim) => claim.claimId));
    const task = JSON.parse(requests[0].artifact.messages[1].content);
    expect(task.packetHash).toMatch(/^[a-f0-9]{64}$/); expect(task.contextClaims.length).toBeGreaterThan(0);
    expect(requests.every((request) => request.artifact.nodeId === "A-31" && request.artifact.modelSnapshot === "gpt-6-luna")).toBe(true);
  });
});
