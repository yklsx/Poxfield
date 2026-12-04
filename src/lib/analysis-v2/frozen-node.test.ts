import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createSemanticArtifactHash } from "@/lib/workflow/semantic-cache";
import { createLuna6GateRequestArtifact, createLuna6ResponseBinding, hashLuna6Bytes } from "@/lib/workflow/luna6-agent-artifacts";
import * as frozen from "./frozen-node";

const batchSchema = z.object({ schemaVersion: z.literal("SyntheticBatch@1"), entities: z.array(z.object({ id: z.string(), evidence: z.string() }).strict()) }).strict();
const nodeSchema = batchSchema.extend({ schemaVersion: z.literal("SyntheticOutput@1") });
const base = ".runtime/agent-gates/S-22/4.0.0/synthetic/attempt-1";
function setup() {
  const nodeInput = { schemaVersion: "SyntheticInput@1", ids: ["x"] };
  const request = createLuna6GateRequestArtifact({ nodeId: "S-22", nodeVersion: "4.0.0", runId: "synthetic", attempt: 1, gateLevel: 1, sampleSize: null,
    corpusVersion: "synthetic", corpusEntryId: "synthetic-deck", nodeInput, nodeInputHash: createSemanticArtifactHash(nodeInput), cardDataVersion: "test", rulesVersion: "test", workflowVersion: "test", promptVersion: "test", outputSchemaVersion: "SyntheticBatch@1", outputJsonSchema: z.toJSONSchema(batchSchema, { io: "input" }), policyVersion: "test", taxonomyVersion: "test", batchIndex: 0, batchCount: 1, expectedEntityIds: ["x"], messages: [{ role: "user", content: "synthetic" }], maximumOutputTokens: 1000, createdAt: "2026-10-29T06:00:00.000Z" });
  const raw = JSON.stringify({ schemaVersion: "SyntheticBatch@1", entities: [{ id: "x", evidence: "ref:x" }] });
  const requestPath = `${base}/requests/0.json`, responsePath = `${base}/responses/0.json`;
  const binding = createLuna6ResponseBinding({ requestSerialized: request.serialized, responseSerialized: raw, requestPath, responsePath, agentTaskId: "synthetic-task", agentId: "synthetic-agent", completedAt: "2026-10-29T06:01:00.000Z" });
  const output = { schemaVersion: "SyntheticOutput@1", entities: [{ id: "x", evidence: "ref:x" }] };
  const manifest = { schemaVersion: "Luna6GateAttempt@1", executionKind: "codex-agent-fixture", manifestPath: `${base}/manifest.json`, fixturePath: `${base}/validated-fixture.json`, failurePath: `${base}/failure.json`, provenance: { nodeId: "S-22", nodeVersion: "4.0.0", runId: "synthetic", attempt: 1, inputHash: request.artifact.nodeInputHash, promptVersion: "test", schemaVersion: "SyntheticBatch@1", policyVersion: "test" }, batches: [{ index: 0, requestPath, requestSha256: request.artifactHash, responsePath, bindingPath: `${responsePath}.binding.json` }] };
  const manifestBytes = `${JSON.stringify(manifest, null, 2)}\n`;
  const invocation = { ...manifest.provenance, schemaVersion: "SyntheticOutput@1", executionKind: "codex-agent-fixture", provider: "codex-subagent", modelFamily: "gpt-6", modelSnapshot: "gpt-6-luna", reasoningEffort: "high", input: nodeInput, rawOutputs: [raw], parsedOutput: output,
    agentArtifacts: [{ batchIndex: 0, requestPath, requestSha256: request.artifactHash, responsePath, responseSha256: hashLuna6Bytes(raw), bindingPath: `${responsePath}.binding.json`, bindingSha256: binding.artifactHash, agentTaskId: "synthetic-task", agentId: "synthetic-agent" }], evidenceReferences: [{ sourceId: "x", locator: "ref:x" }], completedAt: "2026-10-29T06:02:00.000Z" };
  const fixture = { schemaVersion: "Luna6ValidatedFixture@1", status: "validated", manifestSha256: hashLuna6Bytes(manifestBytes), invocation, nodeOutputHash: createSemanticArtifactHash(output) };
  const files = new Map([[requestPath, request.serialized], [responsePath, raw], [`${responsePath}.binding.json`, binding.serialized], [manifest.manifestPath, manifestBytes], [manifest.fixturePath, JSON.stringify(fixture)]]);
  const receiptPath = ".runtime/agent-gates/S-22/4.0.0/gates/synthetic/gate-1.json";
  const receipt = { schemaVersion: "Luna6GateReceipt@1", gateLevel: 1, status: "passed", trackHash: "a".repeat(64), corpusEntryId: "synthetic-deck", evidencePath: manifest.fixturePath, evidenceSha256: hashLuna6Bytes(files.get(manifest.fixturePath)!) };
  files.set(receiptPath, JSON.stringify(receipt));
  return { files, fixture, manifest, receipt, receiptPath, options: {
    fixturePath: manifest.fixturePath, receiptPath,
    read: (name: string) => { const value = files.get(name); if (value === undefined) throw new Error(`Missing ${name}`); return value; }, exists: (name: string) => files.has(name),
    adapter: { nodeId: "S-22", nodeVersion: "4.0.0", parseInput: (raw: unknown) => z.object({ schemaVersion: z.literal("SyntheticInput@1"), ids: z.array(z.string()) }).strict().parse(raw),
      batchSchema: () => batchSchema, nodeSchema: () => nodeSchema,
      validateBatch: (input: { ids: string[] }, output: z.infer<typeof batchSchema>, ids: string[]) => { if (JSON.stringify(output.entities.map((entity) => entity.id)) !== JSON.stringify(ids) || ids.some((id) => !input.ids.includes(id)) || output.entities.some((entity) => entity.evidence !== `ref:${entity.id}`)) throw new Error("Synthetic evidence or identities invalid"); },
      assemble: (_input: unknown, batches: z.infer<typeof batchSchema>[]) => ({ schemaVersion: "SyntheticOutput@1" as const, entities: batches.flatMap((batch) => batch.entities) }), validateNode: () => {},
    },
  } };
}

function select(sample: ReturnType<typeof setup>) {
  return { schemaVersion: "ExplicitFrozenNodeSelection@1", purpose: "development-node-verification", nodeId: "S-22", nodeVersion: "4.0.0",
    fixturePath: sample.manifest.fixturePath, fixtureSha256: hashLuna6Bytes(sample.files.get(sample.manifest.fixturePath)!), receiptPath: sample.receiptPath,
    receiptSha256: hashLuna6Bytes(sample.files.get(sample.receiptPath)!), trackHash: sample.receipt.trackHash,
    inputHash: sample.fixture.invocation.inputHash, outputHash: sample.fixture.nodeOutputHash };
}
function canonicalRequests(nodeInput: unknown, metadata: { runId: string; attempt: number; gateLevel: number; corpusVersion: string; corpusEntryId: string; workflowVersion: string; createdAt: string }) {
  return [createLuna6GateRequestArtifact({ ...metadata, nodeId: "S-22", nodeVersion: "4.0.0", sampleSize: null,
    nodeInput, nodeInputHash: createSemanticArtifactHash(nodeInput), cardDataVersion: "test", rulesVersion: "test", promptVersion: "test", outputSchemaVersion: "SyntheticBatch@1", outputJsonSchema: z.toJSONSchema(batchSchema, { io: "input" }), policyVersion: "test", taxonomyVersion: "test", batchIndex: 0, batchCount: 1, expectedEntityIds: ["x"], messages: [{ role: "user", content: "synthetic" }], maximumOutputTokens: 1000 })];
}
function selected(sample: ReturnType<typeof setup>, selection: unknown = select(sample)) {
  return frozen.readSelectedFrozenNode(selection, { ...sample.options, buildRequests: canonicalRequests });
}

/** Reseal a prompt-only change to reproduce why self-consistent file hashes alone
 * do not establish agreement with the declared node request template. */
function resealChangedPrompt(sample: ReturnType<typeof setup>) {
  const batch = sample.manifest.batches[0], request = JSON.parse(sample.files.get(batch.requestPath)!);
  request.messages[0].content = "An unrelated instruction under the same claimed prompt version.";
  const requestBytes = `${JSON.stringify(request, null, 2)}\n`, responseBytes = sample.files.get(batch.responsePath)!;
  sample.files.set(batch.requestPath, requestBytes); batch.requestSha256 = hashLuna6Bytes(requestBytes);
  const binding = createLuna6ResponseBinding({ requestSerialized: requestBytes, responseSerialized: responseBytes, requestPath: batch.requestPath, responsePath: batch.responsePath, agentTaskId: "synthetic-task", agentId: "synthetic-agent", completedAt: "2026-10-29T06:01:00.000Z" });
  sample.files.set(batch.bindingPath, binding.serialized);
  sample.fixture.invocation.agentArtifacts[0].requestSha256 = batch.requestSha256; sample.fixture.invocation.agentArtifacts[0].bindingSha256 = binding.artifactHash;
  const manifestBytes = `${JSON.stringify(sample.manifest, null, 2)}\n`; sample.files.set(sample.manifest.manifestPath, manifestBytes); sample.fixture.manifestSha256 = hashLuna6Bytes(manifestBytes);
  const fixtureBytes = JSON.stringify(sample.fixture); sample.files.set(sample.manifest.fixturePath, fixtureBytes); sample.receipt.evidenceSha256 = hashLuna6Bytes(fixtureBytes);
  sample.files.set(sample.receiptPath, JSON.stringify(sample.receipt));
}
describe("explicit frozen node source integrity", () => {
  it("revalidates every raw batch and deterministic assembly without a new semantic call", () => {
    const sample = setup();
    expect(frozen.readFrozenNode(sample.options)).toMatchObject({ input: sample.fixture.invocation.input, output: sample.fixture.invocation.parsedOutput, receipt: { gateLevel: 1 }, invocation: { modelSnapshot: "gpt-6-luna" } });
  });
  it.each(["request", "response", "binding", "manifest", "fixture", "receipt", "failed", "missing"])("rejects %s corruption or missing provenance", (kind) => {
    const sample = setup(), batch = sample.manifest.batches[0];
    if (kind === "request") sample.files.set(batch.requestPath, sample.files.get(batch.requestPath)! + " ");
    if (kind === "response") sample.files.set(batch.responsePath, sample.files.get(batch.responsePath)! + " ");
    if (kind === "binding") sample.files.set(batch.bindingPath, sample.files.get(batch.bindingPath)! + " ");
    if (kind === "manifest") sample.files.set(sample.manifest.manifestPath, sample.files.get(sample.manifest.manifestPath)! + " ");
    if (kind === "fixture") sample.files.set(sample.manifest.fixturePath, sample.files.get(sample.manifest.fixturePath)! + " ");
    if (kind === "receipt") sample.files.set(sample.receiptPath, JSON.stringify({ ...sample.receipt, corpusEntryId: "other" }));
    if (kind === "failed") sample.files.set(sample.manifest.failurePath, "failure");
    if (kind === "missing") sample.files.delete(batch.bindingPath);
    expect(() => frozen.readFrozenNode(sample.options)).toThrow();
  });
  it("rejects an assembly hash even if the enclosing artifact hash was refreshed", () => {
    const sample = setup(); sample.fixture.nodeOutputHash = "f".repeat(64);
    const bytes = JSON.stringify(sample.fixture); sample.files.set(sample.manifest.fixturePath, bytes);
    sample.files.set(sample.receiptPath, JSON.stringify({ ...sample.receipt, evidenceSha256: hashLuna6Bytes(bytes) }));
    expect(() => frozen.readFrozenNode(sample.options)).toThrow(/assembly|output.*hash/i);
  });
  it("requires an explicit receipt and never selects a latest success", () => {
    const sample = setup(); sample.files.delete(sample.receiptPath);
    expect(() => frozen.readFrozenNode(sample.options)).toThrow(/missing/i);
  });
});

describe("explicit frozen selection pins and canonical request verification", () => {
  it("verifies the entire selected artifact chain against the current declared request builder", () => {
    const sample = setup(), result = selected(sample);
    expect(result.output).toEqual(sample.fixture.invocation.parsedOutput);
    expect(result.verification).toMatchObject({ verificationKind: "frozen-artifact-integrity-and-request-contract", modelCalls: 0, isNewGatePass: false, productionPublished: false });
    expect(result.verification.files).toHaveLength(6);
    expect(result.verification.files.every((item) => hashLuna6Bytes(sample.files.get(item.path)!) === item.sha256)).toBe(true);
  });
  it.each(["fixture", "receipt", "input", "output", "track", "node", "version"] as const)("rejects a different explicit %s identity", (kind) => {
    const sample = setup(), selection = select(sample);
    if (kind === "fixture") selection.fixtureSha256 = "0".repeat(64);
    if (kind === "receipt") selection.receiptSha256 = "0".repeat(64);
    if (kind === "input") selection.inputHash = "0".repeat(64);
    if (kind === "output") selection.outputHash = "0".repeat(64);
    if (kind === "track") selection.trackHash = "0".repeat(64);
    if (kind === "node") selection.nodeId = "S-24";
    if (kind === "version") selection.nodeVersion = "99.0.0";
    expect(() => selected(sample, selection)).toThrow(/FROZEN_SELECTION_/);
  });
  it("rejects a self-consistently resealed request whose prompt bytes differ from its declared template", () => {
    const sample = setup(); resealChangedPrompt(sample);
    expect(() => frozen.readFrozenNode(sample.options)).not.toThrow();
    expect(() => selected(sample)).toThrow(/FROZEN_SELECTION_REQUEST_CONTRACT/);
  });
  it.each(["missing-raw", "terminal-failure", "changed-between-reads", "outside-root", "oversized"] as const)("fails closed on %s without alternate source lookup", (kind) => {
    const sample = setup(), selection = select(sample);
    if (kind === "missing-raw") sample.files.delete(sample.manifest.batches[0].responsePath);
    if (kind === "terminal-failure") sample.files.set(sample.manifest.failurePath, "failed");
    if (kind === "outside-root") selection.fixturePath = ".runtime/agent-gates/../latest.json";
    if (kind === "oversized") { const bytes = " ".repeat(8_000_001); sample.files.set(sample.manifest.fixturePath, bytes); selection.fixtureSha256 = hashLuna6Bytes(bytes); }
    if (kind === "changed-between-reads") {
      const read = sample.options.read; let reads = 0;
      sample.options.read = (name) => name === sample.manifest.fixturePath && ++reads > 1 ? `${read(name)} ` : read(name);
    }
    expect(() => selected(sample, selection)).toThrow(/FROZEN_SELECTION_/);
  });
});
