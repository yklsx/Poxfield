import { describe, expect, it } from "vitest";
import { createCandidatePlanFixture } from "./__fixtures__/candidate-plan-fixture";
import { assembleCandidatePlanOutput } from "./candidate-plan";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import * as audit from "./online-audit-catalog";
import { collectAnalysisCandidatePool } from "./analysis-candidate-pool";
import { freezeComboProcedureSnapshot } from "./combo-retrieval-v2";
import { assembleKnownComboOutput } from "./known-combo-analysis";

function fixture() {
  const sample = createCandidatePlanFixture(), planOutput = assembleCandidatePlanOutput(sample.input, [sample.batch]);
  return { schemaVersion: "CompleteOnlineAuditSource@1", planInput: sample.input, planOutput, planOutputHash: hash(planOutput) };
}
describe("deterministic complete online audit catalog", () => {
  it("includes the original empty combo source when auditing its zero-inventory obligation", () => {
    const sample = createCandidatePlanFixture(), previous = sample.input.sources.combo.input.source;
    const emptySource = freezeComboProcedureSnapshot({ sourceSnapshotVersion: previous.sourceSnapshotVersion, sourceDeckSnapshotHash: previous.sourceDeckSnapshotHash, capturedAt: previous.capturedAt, apiSchemaSha256: previous.apiSchemaSha256, sourceQuery: previous.sourceQuery, license: previous.license, procedures: [] });
    const comboInput = { ...sample.input.sources.combo.input, source: emptySource, candidates: [], candidateOutputHash: hash([]), componentSemantics: null }, comboOutput = assembleKnownComboOutput(comboInput, []);
    const sources = { ...sample.input.sources, combo: { input: comboInput, output: comboOutput, outputHash: hash(comboOutput) } }, planInput = { ...sample.input, sources, poolHash: collectAnalysisCandidatePool(sources).poolHash }, planOutput = assembleCandidatePlanOutput(planInput, [sample.batch]);
    const construction = audit.buildCompleteOnlineAuditCatalog({ schemaVersion: "CompleteOnlineAuditSource@1", planInput, planOutput, planOutputHash: hash(planOutput) });
    expect(construction.sourceInventories.find((item) => item.nodeId === "S-23")!.claimIds).toEqual([]);
    const check = construction.catalog.claims.find((claim) => claim.kind === "consistency" && claim.statement.kind === "source-inventory" && (claim.statement.source as { nodeId: string }).nodeId === "S-23")!;
    const packet = audit.buildOnlineAuditPackets(construction, { maximumReviewsPerBatch: 2, maximumBatches: 128, maximumPacketBytes: 2_000_000 }).find((packet) => packet.reviewClaimIds.includes(check.claimId))!;
    expect(packet.comboSource?.contentHash).toBe(emptySource.contentHash);
    expect(packet.comboSource?.procedures).toEqual([]);
  });
  it("rejects packet count and evidence-size overflow without trimming required context", () => {
    const construction = audit.buildCompleteOnlineAuditCatalog(fixture());
    expect(() => audit.buildOnlineAuditPackets(construction, { maximumReviewsPerBatch: 1, maximumBatches: 1, maximumPacketBytes: 2_000_000 })).toThrow(/budget/i);
    expect(() => audit.buildOnlineAuditPackets(construction, { maximumReviewsPerBatch: 12, maximumBatches: 128, maximumPacketBytes: 1 })).toThrow(/budget/i);
  });
  it("requires all four source inventories and preserves every original statement and verdict", () => {
    const source = fixture(), before = hash(source), result = audit.buildCompleteOnlineAuditCatalog(source);
    expect(result.sourceInventories.map((item) => item.nodeId)).toEqual(["S-20", "S-22", "S-23", "S-24"]);
    const originalCount = result.sourceInventories.reduce((sum, item) => sum + item.claimIds.length, 0);
    expect(result.origins.filter((origin) => origin.kind === "producer")).toHaveLength(originalCount);
    expect(result.catalog.claims.filter((claim) => claim.producerVerdict === "rejected")).toHaveLength(source.planInput.sources.mechanism.output.evaluations.length + source.planInput.sources.combo.output.evaluations.length);
    expect(result.catalog.obligations.every((item) => item.required)).toBe(true);
    for (const claim of result.catalog.claims) expect(claim.statementHash).toBe(hash(claim.statement));
    expect(hash(source)).toBe(before); expect(result).toEqual(audit.buildCompleteOnlineAuditCatalog(structuredClone(source)));
  });
  it("makes each plan depend on its exact source claims and an independent joint-consistency check", () => {
    const source = fixture(), result = audit.buildCompleteOnlineAuditCatalog(source);
    const plan = source.planOutput.claims[0], joint = result.relations.find((item) => item.kind === "plan-dependencies" && item.claimIds.includes(plan.claimId))!;
    expect(joint).toBeDefined();
    expect(result.catalog.claims.find((claim) => claim.claimId === plan.claimId)!.dependencyIds).toEqual([...source.planOutput.phases[0].sourceClaimIds, joint.reviewClaimId].sort());
    expect(joint.claimIds).toEqual([plan.claimId, ...source.planOutput.phases[0].sourceClaimIds].sort());
    expect(result.relations.some((item) => item.kind === "shared-components")).toBe(true);
  });
  it("materializes all relationship endpoints and their raw evidence even when reviews cross batch boundaries", () => {
    const result = audit.buildCompleteOnlineAuditCatalog(fixture()), packets = audit.buildOnlineAuditPackets(result, { maximumReviewsPerBatch: 2, maximumBatches: 128, maximumPacketBytes: 2_000_000 });
    expect(packets.flatMap((packet) => packet.reviewClaimIds)).toEqual(result.catalog.claims.map((claim) => claim.claimId));
    const relation = result.relations.find((item) => item.kind === "shared-components")!, packet = packets.find((item) => item.reviewClaimIds.includes(relation.reviewClaimId))!;
    expect(packet.contextClaims.map((claim) => claim.claimId)).toEqual(expect.arrayContaining(relation.claimIds));
    for (const id of relation.claimIds) {
      const claim = packet.contextClaims.find((claim) => claim.claimId === id)!;
      for (const subject of claim.subjectIds) expect(packet.evidence.some((item) => item.subjectId === subject && item.valueHash === hash(item.value))).toBe(true);
    }
    expect(packet.catalogHash).toBe(result.catalogHash);
  });
  it("fails missing source output, changed plan dependencies and exceeded relation budgets without sampling", () => {
    const missing = fixture(); missing.planInput.sources.combo.output.evaluations.pop(); missing.planInput.sources.combo.outputHash = hash(missing.planInput.sources.combo.output);
    expect(() => audit.buildCompleteOnlineAuditCatalog(missing)).toThrow();
    const changed = fixture(); changed.planOutput.phases[0].sourceClaimIds = []; changed.planOutputHash = hash(changed.planOutput);
    expect(() => audit.buildCompleteOnlineAuditCatalog(changed)).toThrow(/assembly|claims|identity/i);
    expect(() => audit.buildCompleteOnlineAuditCatalog(fixture(), { ...audit.ONLINE_AUDIT_CATALOG_POLICY, maximumRelations: 1 })).toThrow(/budget/i);
  });
});
