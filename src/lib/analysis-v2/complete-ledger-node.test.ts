import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import { createWorkflowContentHash } from "@/lib/workflow/content-hash";
import {
  FrozenClock, InMemoryCheckpointStore, InMemoryRunStore, NodeRegistry,
  compileWorkflow, createNodeCacheKey, executeWorkflow, type NodeCheckpoint, type NodeDefinition,
} from "@/lib/workflow/engine";
import { createCandidatePlanFixture } from "./__fixtures__/candidate-plan-fixture";
import { assembleCandidatePlanOutput } from "./candidate-plan";
import { buildCompleteOnlineAuditCatalog } from "./online-audit-catalog";
import { A31_ONLINE_AUDIT_POLICY, assembleOnlineAuditOutput, buildCompleteOnlineLedger } from "./online-audit";
import * as ledgerNode from "./complete-ledger-node";

function implementation() { return ledgerNode; }
function fixture() {
  const sample = createCandidatePlanFixture(), planOutput = assembleCandidatePlanOutput(sample.input, [sample.batch]);
  const source = { schemaVersion: "CompleteOnlineAuditSource@1", planInput: sample.input, planOutput, planOutputHash: hash(planOutput) };
  const construction = buildCompleteOnlineAuditCatalog(source);
  const rows = construction.catalog.claims.map((claim) => ({ claimId: claim.claimId, statementHash: claim.statementHash, verdict: "accepted", reason: "Explicit derived-mutation mock, not a model audit.", evidenceIds: claim.evidenceIds }));
  const size = A31_ONLINE_AUDIT_POLICY.maximumReviewsPerBatch;
  const batches = Array.from({ length: Math.ceil(rows.length / size) }, (_, index) => ({ schemaVersion: "A31OnlineAuditBatch@1", reviews: rows.slice(index * size, (index + 1) * size) }));
  const audit = assembleOnlineAuditOutput(source, batches);
  return { schemaVersion: "A32CompleteLedgerInput@1", source, catalog: construction.catalog, catalogHash: construction.catalogHash, audit, auditOutputHash: hash(audit) };
}
function reseal(input: ReturnType<typeof fixture>) {
  input.catalogHash = hash(input.catalog); input.audit.catalogHash = input.catalogHash; input.auditOutputHash = hash(input.audit);
}
function syntheticGraph(ledger: NodeDefinition, terminal = false) {
  let consumers = 0;
  const producer: NodeDefinition = {
    manifest: { ...ledger.manifest, nodeId: "A-31", version: "0.0.1", dependencies: [], responsibility: "Test-only mock carrier. No model or accepted semantic data." },
    reads: { fixture: "DerivedMutationLedgerFixture@1" }, writes: ledger.reads,
    inputSchema: z.object({ fixture: z.unknown() }).strict(), outputSchema: z.object({ completeLedgerInput: z.unknown() }).strict(),
    execute: ({ fixture }) => ({ completeLedgerInput: fixture }),
  };
  const consumer: NodeDefinition = {
    manifest: { ...ledger.manifest, nodeId: "mock-consumer", version: "0.0.1", dependencies: ["A-32"], responsibility: "Test-only terminal, never a scoring/report node." },
    reads: ledger.writes, writes: { mockDone: "MockDone@1" }, inputSchema: z.object({ completeFinalLedger: z.unknown() }).strict(), outputSchema: z.object({ mockDone: z.literal(true) }).strict(),
    execute: () => { consumers++; return { mockDone: true }; },
  };
  const registry = new NodeRegistry().register(producer).register(ledger);
  if (terminal) registry.register(consumer);
  const compiled = compileWorkflow({ workflowId: "independent-a32-derived-mutation", version: "1.0.0", inputChannels: { fixture: "DerivedMutationLedgerFixture@1" },
    nodes: [producer, ledger, ...(terminal ? [consumer] : [])].map((node) => ({ nodeId: node.manifest.nodeId, version: node.manifest.version })),
    edges: [{ from: "A-31", to: "A-32" }, ...(terminal ? [{ from: "A-32", to: "mock-consumer" }] : [])], parallelGroups: [], entryNodeId: "A-31", terminalNodeId: terminal ? "mock-consumer" : "A-32",
    budgets: { maxNodeExecutions: 3, maxParallelism: 1, maxDurationMs: 30000 } }, registry);
  return { compiled, consumers: () => consumers, services: { clock: new FrozenClock("2026-11-01T00:00:00.000Z"), checkpoints: new InMemoryCheckpointStore(), runs: new InMemoryRunStore() } };
}

describe("A-32 complete-source registered candidate", () => {
  it("binds the node contract to complete sources and preserves the historical kernel identity", async () => {
    const candidate = await implementation(), node = candidate.createCompleteLedgerNode(), input = fixture();
    expect(node.manifest).toMatchObject({ nodeId: "A-32", version: "3.1.0", kind: "deterministic", dependencies: ["A-31"], inputSchema: "A32CompleteLedgerNodeInput@1", outputSchema: "A32CompleteLedgerNodeOutput@1" });
    expect(node.reads).toEqual({ completeLedgerInput: "A32CompleteLedgerInput@1" });
    expect(node.inputSchema.safeParse({ completeLedgerInput: { schemaVersion: "A32LedgerInput@3", catalog: input.catalog, catalogHash: input.catalogHash, audit: input.audit, auditOutputHash: input.auditOutputHash } }).success).toBe(false);
    const output = candidate.buildSourceBoundFinalLedger(input), repeated = candidate.buildSourceBoundFinalLedger(structuredClone(input));
    expect(output).toEqual(repeated);
    expect(output).toMatchObject({ schemaVersion: "A32SourceBoundFinalLedger@1", node: { nodeId: "A-32", nodeVersion: "3.1.0" }, completeInputHash: hash(input), sourceBinding: { scope: "validated-dto-content", sourceHash: hash(input.source), catalogHash: input.catalogHash, auditOutputHash: input.auditOutputHash }, ledger: buildCompleteOnlineLedger(input) });
    expect(output.ledger).toMatchObject({ node: { nodeVersion: "3.0.0" } });
    expect(() => candidate.validateSourceBoundFinalLedger(input, output)).not.toThrow();
  });

  it.each(["obligation", "claim", "joint-dependency"] as const)("rejects caller deletion of %s even after rehashing", async (kind) => {
    const candidate = await implementation(), input = fixture();
    if (kind === "obligation") input.catalog.obligations.pop();
    if (kind === "claim") { const removed = input.catalog.claims.pop()!; input.audit.reviews = input.audit.reviews.filter((row) => row.claimId !== removed.claimId); }
    if (kind === "joint-dependency") input.catalog.claims.find((claim) => claim.kind === "plan")!.dependencyIds.pop();
    reseal(input);
    expect(() => candidate.buildSourceBoundFinalLedger(input)).toThrow(/complete|source|construction|catalog/i);
  });

  it("rejects source-mixed outputs and critical unresolved decisions", async () => {
    const candidate = await implementation(), input = fixture(), other = fixture();
    other.audit.reviews[0].reason = "A different explicitly supplied audit content."; other.auditOutputHash = hash(other.audit);
    const output = candidate.buildSourceBoundFinalLedger(other);
    expect(() => candidate.validateSourceBoundFinalLedger(input, output)).toThrow(/source|input|output/i);
    input.audit.reviews[0].verdict = "unresolved"; input.auditOutputHash = hash(input.audit);
    expect(() => candidate.buildSourceBoundFinalLedger(input)).toThrow(/obligation|dependenc/i);
  });

  it("runs through the existing declarative engine with complete output and no model service", async () => {
    const candidate = await implementation(), input = fixture(), graph = syntheticGraph(candidate.createCompleteLedgerNode());
    const result = await executeWorkflow(graph.compiled, { fixture: input }, graph.services);
    expect(result.nodeResults["A-32"].status).toBe("success");
    expect(result.values.completeFinalLedger).toEqual(candidate.buildSourceBoundFinalLedger(input));
    expect((await graph.services.checkpoints.list(result.runId)).map((item) => item.result.nodeId)).toEqual(["A-31", "A-32"]);
  });

  it("persists a source-guard failure with input and dependency identities and no ledger/report", async () => {
    const candidate = await implementation(), input = fixture(); input.catalog.obligations.pop(); reseal(input);
    const graph = syntheticGraph(candidate.createCompleteLedgerNode(), true);
    let failedRun = "";
    try { await executeWorkflow(graph.compiled, { fixture: input }, graph.services); }
    catch (error) { expect(error).toMatchObject({ nodeId: "A-32", issue: { code: "A32_COMPLETE_SOURCE_INVALID", details: { completeInputHash: hash(input) } } }); failedRun = (error as { runId: string }).runId; }
    expect(failedRun).not.toBe(""); expect(graph.consumers()).toBe(0);
    const failed = (await graph.services.checkpoints.list(failedRun)).at(-1)!.result;
    expect(failed).toMatchObject({ nodeId: "A-32", status: "failed", inputHash: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(failed).not.toHaveProperty("output");
    expect((await graph.services.runs.get(failedRun))?.status).toBe("failed");
  });

  it("revalidates a replayed ledger and rejects a resealed false usable set before its consumer", async () => {
    const candidate = await implementation(), input = fixture(), graph = syntheticGraph(candidate.createCompleteLedgerNode(), true);
    const original = await executeWorkflow(graph.compiled, { fixture: input }, graph.services);
    const valid = await executeWorkflow(graph.compiled, { fixture: input }, graph.services, { replayFrom: { runId: original.runId, nodeId: "mock-consumer" } });
    expect(valid.nodeResults["A-32"].metrics.cache).toBe("hit");
    const records = await graph.services.checkpoints.list(original.runId), altered = structuredClone(records);
    const result = altered.find((item) => item.result.nodeId === "A-32")!.result;
    if (result.status !== "success") throw new Error("Fixture requires success.");
    const ledger = result.output.completeFinalLedger as { ledger: { usableClaimIds: string[]; ledgerHash: string }; contentHash: string };
    ledger.ledger.usableClaimIds = [];
    ledger.ledger.ledgerHash = hash(Object.fromEntries(Object.entries(ledger.ledger).filter(([key]) => key !== "ledgerHash")));
    ledger.contentHash = hash(Object.fromEntries(Object.entries(ledger).filter(([key]) => key !== "contentHash")));
    result.outputHash = createWorkflowContentHash(result.output);
    const written: NodeCheckpoint[] = [];
    const services = { ...graph.services, checkpoints: { list: async () => structuredClone(altered), put: async (item: NodeCheckpoint) => { written.push(item); } } };
    await expect(executeWorkflow(graph.compiled, { fixture: input }, services, { replayFrom: { runId: original.runId, nodeId: "mock-consumer" } })).rejects.toMatchObject({ nodeId: "A-32", issue: { code: "A32_OUTPUT_SOURCE_MISMATCH" } });
    expect(graph.consumers()).toBe(2); expect(written.at(-1)?.result.status).toBe("failed");
    expect(await graph.services.checkpoints.list(original.runId)).toEqual(records);
  });

  it("includes exact source and audit content in the content-addressed cache identity", async () => {
    const candidate = await implementation(), node = candidate.createCompleteLedgerNode(), input = fixture();
    const key = (value: unknown) => createNodeCacheKey({ nodeId: "A-32", nodeVersion: node.manifest.version, input: { completeLedgerInput: value }, dependencies: { policy: "a32-complete-source-bound-ledger@1" } });
    const before = key(input); input.audit.reviews[0].reason += " Additional supplied evidence context."; input.auditOutputHash = hash(input.audit);
    expect(key(input)).not.toBe(before);
    expect(key(structuredClone(input))).toBe(key(input));
  });
});
