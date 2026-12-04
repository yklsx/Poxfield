import fs from "node:fs";
import path from "node:path";
import { createSemanticArtifactHash as hash } from "../src/lib/workflow/semantic-cache";
import { hashLuna6Bytes } from "../src/lib/workflow/luna6-agent-artifacts";
import { createCandidatePlanFixture } from "../src/lib/analysis-v2/__fixtures__/candidate-plan-fixture";
import { assembleCandidatePlanOutput } from "../src/lib/analysis-v2/candidate-plan";
import { collectAnalysisCandidatePool } from "../src/lib/analysis-v2/analysis-candidate-pool";
import { buildCompleteOnlineAuditCatalog, buildOnlineAuditPackets } from "../src/lib/analysis-v2/online-audit-catalog";
import { assembleOnlineAuditOutput, buildCompleteOnlineLedger, A31_ONLINE_AUDIT_POLICY } from "../src/lib/analysis-v2/online-audit";
import { buildSourceBoundFinalLedger, validateSourceBoundFinalLedger } from "../src/lib/analysis-v2/complete-ledger-node";

/** Explicit offline mock integration only. Never writes a model success, Agent Fixture
 * binding, accepted semantic library, workflow run, production report or latest pointer. */
function main() {
  const args = process.argv.slice(2); if (args.length !== 2 || args[0] !== "--output") throw new Error("Use --output <new .runtime/analysis-v2 development evidence.json>.");
  const outputPath = path.resolve(args[1]); if (!outputPath.startsWith(path.resolve(".runtime/analysis-v2") + path.sep) || !outputPath.endsWith(".json") || fs.existsSync(outputPath)) throw new Error("Choose a new immutable development evidence JSON.");
  const sample = createCandidatePlanFixture(), pool = collectAnalysisCandidatePool(sample.input.sources), plan = assembleCandidatePlanOutput(sample.input, [sample.batch]);
  const source = { schemaVersion: "CompleteOnlineAuditSource@1", planInput: sample.input, planOutput: plan, planOutputHash: hash(plan) }, construction = buildCompleteOnlineAuditCatalog(source);
  const policy = A31_ONLINE_AUDIT_POLICY, packets = buildOnlineAuditPackets(construction, { maximumReviewsPerBatch: policy.maximumReviewsPerBatch, maximumBatches: policy.maximumBatches, maximumPacketBytes: policy.maximumPacketBytes });
  const decisions = construction.catalog.claims.map((claim) => ({ claimId: claim.claimId, statementHash: claim.statementHash, verdict: "accepted" as const, reason: "Fixed derived-mutation contract decision only, not a semantic/model audit.", evidenceIds: claim.evidenceIds }));
  const audit = assembleOnlineAuditOutput(source, packets.map((packet) => ({ schemaVersion: "A31OnlineAuditBatch@1", reviews: packet.reviewClaimIds.map((id) => decisions.find((row) => row.claimId === id)!) })));
  const input = { schemaVersion: "A32CompleteLedgerInput@1", source, catalog: construction.catalog, catalogHash: construction.catalogHash, audit, auditOutputHash: hash(audit) }, ledger = buildCompleteOnlineLedger(input);
  const boundLedger = buildSourceBoundFinalLedger(input); validateSourceBoundFinalLedger(input, boundLedger);
  const negativeCases = (["required-unresolved", "rejected-dependency", "removed-obligation", "removed-plan-joint-check"] as const).map((kind) => {
    const changed = structuredClone(input);
    if (kind === "required-unresolved") changed.audit.reviews[0].verdict = "unresolved";
    if (kind === "rejected-dependency") changed.audit.reviews.find((row) => row.claimId === plan.phases[0].sourceClaimIds[0])!.verdict = "rejected";
    if (kind === "removed-obligation") changed.catalog.obligations.pop();
    if (kind === "removed-plan-joint-check") changed.catalog.claims.find((claim) => claim.claimId === plan.claims[0].claimId)!.dependencyIds = [...plan.phases[0].sourceClaimIds];
    changed.catalogHash = hash(changed.catalog); changed.audit.catalogHash = changed.catalogHash; changed.auditOutputHash = hash(changed.audit);
    try { buildSourceBoundFinalLedger(changed); throw new Error(`Expected fail-fast rejection did not occur: ${kind}`); }
    catch (error) { const message = error instanceof Error ? error.message : String(error); if (message.startsWith("Expected fail-fast")) throw error; return { kind, status: "failed-as-required", error: message }; }
  });
  const nodes = { "S-20": { executionKind: "offline-mock", output: sample.input.sources.context.output }, "S-21": { executionKind: "deterministic", output: sample.input.sources.mechanism.input.candidates }, "S-22": { executionKind: "offline-mock", output: sample.input.sources.mechanism.output }, "S-23": { executionKind: "offline-mock", output: sample.input.sources.combo.output }, "D-12": { executionKind: "deterministic", output: sample.input.mana.output }, "S-24": { executionKind: "offline-mock", output: plan }, "A-31-catalog": { executionKind: "deterministic", output: construction }, "A-31": { executionKind: "offline-mock", output: audit }, "A-32-kernel": { executionKind: "deterministic", output: ledger }, "A-32": { executionKind: "deterministic", output: boundLedger } };
  const result = { schemaVersion: "IndependentAnalysisChainEvidence@2", origin: "derived-mutation", executionKind: "offline-mock-integration", createdAt: new Date().toISOString(), sourceHash: hash(sample.input), nodeOutputs: Object.entries(nodes).map(([nodeId, value]) => ({ nodeId, ...value, outputHash: hash(value.output) })),
    summary: { oracleCount: pool.facts.length, originalProducerClaims: construction.origins.filter((origin) => origin.kind === "producer").length, allAuditObjects: construction.catalog.claims.length, mandatoryObligations: construction.catalog.obligations.length, crossSourceRelations: construction.relations.length, auditBatches: packets.length, usableLedgerClaims: ledger.usableClaimIds.length, excludedProducerClaims: ledger.claims.filter((claim) => claim.disposition === "producer-negative").length },
    negativeCases, modelCalls: 0, realDeckGatePass: false, isSemanticGatePass: false, fullAnalysisReport: false, ownerAcceptance: "pending", productionPublished: false,
    limitations: ["All semantic statements and decisions are fixed synthetic test fixtures; no real deck or semantic-library acceptance is claimed.", "Independent Luna Gate artifacts are separate evidence and are not silently combined into this mock chain.", "A-32 source binding validates DTO content, not model invocation authentication. Its 3.0.0 kernel retains its historical identity inside the 3.1.0 wrapper.", "This script calls deterministic functions directly. Declarative engine execution and replay are separate contract tests, not a full runtime registration.", "D-14/D-15/D-16, scoring/report/UI and complete real-deck provenance are outside this evidence."],
  };
  const bytes = `${JSON.stringify(result, null, 2)}\n`; fs.mkdirSync(path.dirname(outputPath), { recursive: true }); fs.writeFileSync(outputPath, bytes, { encoding: "utf8", flag: "wx" });
  process.stdout.write(`${JSON.stringify({ outputPath: args[1], sha256: hashLuna6Bytes(bytes), ...result.summary, negativeCases: negativeCases.length, modelCalls: 0, realDeckGatePass: false }, null, 2)}\n`);
}
try { main(); } catch (error) { process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`); process.exitCode = 1; }
