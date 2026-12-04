import { z } from "zod";
import { createSemanticArtifactHash } from "@/lib/workflow/semantic-cache";
import { hashLuna6Bytes, importLuna6Response, luna6ArtifactPathSchema, parseLuna6GateRequestArtifact, type Luna6GateRequest } from "@/lib/workflow/luna6-agent-artifacts";
import { semanticInvocationSuccessSchema } from "@/lib/workflow/semantic-invocation-records";
import { luna6GateReceiptSchema } from "./gate-progression";

export interface FrozenNodeAdapter<I, B, N> {
  nodeId: string; nodeVersion: string;
  parseInput: (raw: unknown) => I;
  batchSchema: (input: I, ids: string[]) => z.ZodType<B>;
  nodeSchema: (input: I) => z.ZodType<N>;
  validateBatch: (input: I, output: B, ids: string[]) => void;
  assemble: (input: I, outputs: B[]) => N;
  validateNode: (input: I, output: N) => void;
}
const manifestSchema = z.object({
  schemaVersion: z.literal("Luna6GateAttempt@1"), executionKind: z.literal("codex-agent-fixture"),
  manifestPath: luna6ArtifactPathSchema, fixturePath: luna6ArtifactPathSchema, failurePath: luna6ArtifactPathSchema,
  provenance: z.object({ nodeId: z.string(), nodeVersion: z.string(), runId: z.string(), attempt: z.number(), inputHash: z.string(), promptVersion: z.string(), schemaVersion: z.string(), policyVersion: z.string() }).strict(),
  batches: z.array(z.object({ index: z.number().int().nonnegative(), requestPath: luna6ArtifactPathSchema, requestSha256: z.string(), responsePath: luna6ArtifactPathSchema, bindingPath: luna6ArtifactPathSchema }).strict()).min(1),
}).strict();

function common(request: Luna6GateRequest) {
  const { batchIndex: _index, expectedEntityCount: _count, expectedEntityIds: _ids, messages: _messages, outputJsonSchema: _schema, ...same } = request;
  void _index; void _count; void _ids; void _messages; void _schema;
  return same;
}

/** Explicit immutable development input. No database lookup, model call, repair or fallback. */
export function readFrozenNode<I, B, N>(options: {
  fixturePath: string; receiptPath: string; read: (path: string) => string; exists: (path: string) => boolean;
  adapter: FrozenNodeAdapter<I, B, N>;
}) {
  const { adapter } = options;
  const read = (name: string) => options.read(luna6ArtifactPathSchema.parse(name));
  const fixtureBytes = read(options.fixturePath);
  const receipt = luna6GateReceiptSchema.parse(JSON.parse(read(options.receiptPath)));
  if (receipt.gateLevel === 0 || receipt.evidencePath !== options.fixturePath || receipt.evidenceSha256 !== hashLuna6Bytes(fixtureBytes)) throw new Error("Explicit Gate receipt does not match frozen source bytes.");
  const frozen = z.object({ schemaVersion: z.literal("Luna6ValidatedFixture@1"), status: z.literal("validated"), manifestSha256: z.string(), invocation: semanticInvocationSuccessSchema, nodeOutputHash: z.string() }).strict().parse(JSON.parse(fixtureBytes));
  const invocation = frozen.invocation;
  if (invocation.executionKind !== "codex-agent-fixture" || invocation.provider !== "codex-subagent" || invocation.nodeId !== adapter.nodeId || invocation.nodeVersion !== adapter.nodeVersion || invocation.modelFamily !== "gpt-6" || invocation.modelSnapshot !== "gpt-6-luna" || invocation.reasoningEffort !== "high") throw new Error("Frozen invocation node/model identity mismatch.");
  const input = adapter.parseInput(invocation.input);
  if (createSemanticArtifactHash(input) !== invocation.inputHash) throw new Error("Frozen node input hash mismatch.");
  const base = `.runtime/agent-gates/${invocation.nodeId}/${invocation.nodeVersion}/${invocation.runId}/attempt-${invocation.attempt}`;
  const manifestPath = `${base}/manifest.json`, manifestBytes = read(manifestPath);
  if (hashLuna6Bytes(manifestBytes) !== frozen.manifestSha256) throw new Error("Frozen manifest hash mismatch.");
  const manifest = manifestSchema.parse(JSON.parse(manifestBytes));
  if (manifest.manifestPath !== manifestPath || manifest.fixturePath !== options.fixturePath || manifest.failurePath !== `${base}/failure.json` || options.exists(manifest.failurePath)) throw new Error("Frozen attempt path mismatch or failed attempt.");
  const provenance = manifest.provenance;
  for (const key of ["nodeId", "nodeVersion", "runId", "attempt", "inputHash", "promptVersion", "policyVersion"] as const) if (provenance[key] !== invocation[key]) throw new Error(`Frozen manifest provenance mismatch: ${key}`);
  const artifacts = invocation.agentArtifacts!;
  if (artifacts.length !== manifest.batches.length || invocation.rawOutputs.length !== manifest.batches.length) throw new Error("Incomplete frozen batch records.");
  const identities = new Set<string>();
  const requests: Luna6GateRequest[] = [];
  const outputs = manifest.batches.map((batch, index) => {
    const artifact = artifacts[index];
    if (batch.index !== index || artifact.batchIndex !== index || batch.requestPath !== `${base}/requests/${index}.json` || batch.responsePath !== `${base}/responses/${index}.json` || batch.bindingPath !== `${batch.responsePath}.binding.json`) throw new Error("Frozen batch paths/index mismatch.");
    if (artifact.requestPath !== batch.requestPath || artifact.requestSha256 !== batch.requestSha256 || artifact.responsePath !== batch.responsePath || artifact.bindingPath !== batch.bindingPath) throw new Error("Frozen artifact identity mismatch.");
    const requestBytes = read(batch.requestPath), responseBytes = read(batch.responsePath), bindingBytes = read(batch.bindingPath);
    if (hashLuna6Bytes(requestBytes) !== artifact.requestSha256 || hashLuna6Bytes(responseBytes) !== artifact.responseSha256 || hashLuna6Bytes(bindingBytes) !== artifact.bindingSha256 || responseBytes !== invocation.rawOutputs[index]) throw new Error("Frozen request/raw/binding hash mismatch.");
    const request = parseLuna6GateRequestArtifact(requestBytes).artifact;
    if (request.batchIndex !== index || request.batchCount !== manifest.batches.length || request.gateLevel !== receipt.gateLevel || request.corpusEntryId !== receipt.corpusEntryId || request.nodeInputHash !== invocation.inputHash || request.outputSchemaVersion !== provenance.schemaVersion) throw new Error("Frozen Gate/deck/input/batch binding mismatch.");
    for (const key of ["nodeId", "nodeVersion", "runId", "attempt", "promptVersion", "policyVersion"] as const) if (request[key] !== invocation[key]) throw new Error(`Frozen request provenance mismatch: ${key}`);
    if (requests.length && createSemanticArtifactHash(common(request)) !== createSemanticArtifactHash(common(requests[0]))) throw new Error("Frozen batches do not share one full input and provenance.");
    requests.push(request);
    for (const id of request.expectedEntityIds) { if (identities.has(id)) throw new Error("Duplicate frozen entity identity."); identities.add(id); }
    const imported = importLuna6Response({ requestSerialized: requestBytes, responseSerialized: responseBytes, bindingSerialized: bindingBytes, requestPath: batch.requestPath, responsePath: batch.responsePath, outputSchema: adapter.batchSchema(input, request.expectedEntityIds), validateOutput: (output) => adapter.validateBatch(input, output, request.expectedEntityIds) });
    if (imported.binding.agentId !== artifact.agentId || imported.binding.agentTaskId !== artifact.agentTaskId || Date.parse(imported.binding.completedAt) > Date.parse(invocation.completedAt)) throw new Error("Frozen agent identity/completion mismatch.");
    return imported.parsedOutput;
  });
  const schema = adapter.nodeSchema(input), output = schema.parse(adapter.assemble(input, outputs));
  adapter.validateNode(input, output);
  if (createSemanticArtifactHash(output) !== frozen.nodeOutputHash || createSemanticArtifactHash(schema.parse(invocation.parsedOutput)) !== frozen.nodeOutputHash) throw new Error("Frozen output assembly hash mismatch.");
  return { input, output, outputHash: frozen.nodeOutputHash, invocation, receipt, requests, fixtureSha256: hashLuna6Bytes(fixtureBytes) };
}

const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
export const explicitFrozenNodeSelectionSchema = z.object({
  schemaVersion: z.literal("ExplicitFrozenNodeSelection@1"), purpose: z.literal("development-node-verification"),
  nodeId: z.string().min(1), nodeVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  fixturePath: luna6ArtifactPathSchema, fixtureSha256: sha256, receiptPath: luna6ArtifactPathSchema, receiptSha256: sha256,
  trackHash: sha256, inputHash: sha256, outputHash: sha256,
}).strict();
export const FROZEN_SELECTION_POLICY = { version: "explicit-frozen-node-verification@1", maximumFiles: 1024, maximumFileBytes: 8_000_000, maximumTotalBytes: 128_000_000 } as const;
export type FrozenRequestMetadata = Pick<Luna6GateRequest, "runId" | "attempt" | "gateLevel" | "corpusVersion" | "corpusEntryId" | "workflowVersion" | "createdAt">;
export class FrozenSelectionError extends Error {
  constructor(readonly code: string, message: string) { super(`${code}: ${message}`); this.name = "FrozenSelectionError"; }
}

/** Explicit development verification only. Pins selected file bytes and regenerates
 * every original request with a registered builder. This is artifact integrity and
 * contract provenance, not an attestation that a remote model produced the bytes. */
export function readSelectedFrozenNode<I, B, N>(rawSelection: unknown, options: {
  read: (path: string) => string; exists: (path: string) => boolean; adapter: FrozenNodeAdapter<I, B, N>;
  buildRequests: (input: I, metadata: FrozenRequestMetadata) => Array<{ serialized: string }>;
}) {
  const fail = (code: string, message: string): never => { throw new FrozenSelectionError(code, message); };
  try {
    const selection = explicitFrozenNodeSelectionSchema.parse(rawSelection), policy = FROZEN_SELECTION_POLICY;
    if (selection.nodeId !== options.adapter.nodeId || selection.nodeVersion !== options.adapter.nodeVersion) fail("FROZEN_SELECTION_NODE_MISMATCH", "Selected node/version has no matching explicit adapter.");
    const files = new Map<string, { path: string; sha256: string; byteLength: number; bytes: string }>();
    let totalBytes = 0;
    const read = (rawPath: string) => {
      const name = luna6ArtifactPathSchema.parse(rawPath), bytes = options.read(name), byteLength = Buffer.byteLength(bytes, "utf8");
      if (byteLength > policy.maximumFileBytes) fail("FROZEN_SELECTION_BYTE_BUDGET", `Artifact exceeds the fixed file byte budget: ${name}.`);
      const sha256 = hashLuna6Bytes(bytes), previous = files.get(name);
      if (previous && previous.sha256 !== sha256) fail("FROZEN_SELECTION_CHANGED_DURING_READ", `Artifact changed within one explicit verification: ${name}.`);
      if (!previous) {
        if (files.size >= policy.maximumFiles || totalBytes + byteLength > policy.maximumTotalBytes) fail("FROZEN_SELECTION_BYTE_BUDGET", "Complete artifact set exceeds fixed file/byte budgets; no partial verification.");
        totalBytes += byteLength; files.set(name, { path: name, sha256, byteLength, bytes });
      }
      return bytes;
    };
    if (hashLuna6Bytes(read(selection.fixturePath)) !== selection.fixtureSha256 || hashLuna6Bytes(read(selection.receiptPath)) !== selection.receiptSha256) fail("FROZEN_SELECTION_HASH_MISMATCH", "Selected fixture/receipt bytes differ from explicit pinned hashes.");
    const frozen = readFrozenNode({ ...options, fixturePath: selection.fixturePath, receiptPath: selection.receiptPath, read });
    if (frozen.receipt.trackHash !== selection.trackHash || frozen.invocation.inputHash !== selection.inputHash || frozen.outputHash !== selection.outputHash) fail("FROZEN_SELECTION_IDENTITY_MISMATCH", "Selected track/input/output differs from the complete validated frozen source.");
    const first = frozen.requests[0];
    const expected = options.buildRequests(frozen.input, { runId: first.runId, attempt: first.attempt, gateLevel: first.gateLevel, corpusVersion: first.corpusVersion, corpusEntryId: first.corpusEntryId, workflowVersion: first.workflowVersion, createdAt: first.createdAt });
    if (expected.length !== frozen.requests.length || expected.some((request, index) => request.serialized !== files.get(frozen.invocation.agentArtifacts![index].requestPath)!.bytes)) fail("FROZEN_SELECTION_REQUEST_CONTRACT", "Frozen request bytes do not match the exact declared node builder; no template substitution or provenance relabeling.");
    // Detect a marker or content change while verifying the selected set. No file
    // is rewritten, repaired or replaced with a previous read after a mismatch.
    for (const name of files.keys()) read(name);
    const failurePath = `.runtime/agent-gates/${frozen.invocation.nodeId}/${frozen.invocation.nodeVersion}/${frozen.invocation.runId}/attempt-${frozen.invocation.attempt}/failure.json`;
    if (options.exists(failurePath)) fail("FROZEN_SELECTION_FAILED_ATTEMPT", "A terminal failure marker prevents selected-source verification.");
    const verification = {
      schemaVersion: "FrozenNodeVerification@1" as const, verificationKind: "frozen-artifact-integrity-and-request-contract" as const,
      policyVersion: policy.version, selection: structuredClone(selection), selectionHash: createSemanticArtifactHash(selection),
      nodeId: selection.nodeId, nodeVersion: selection.nodeVersion, inputHash: selection.inputHash, outputHash: selection.outputHash,
      runId: frozen.invocation.runId, attempt: frozen.invocation.attempt, gateLevel: frozen.receipt.gateLevel,
      executionKind: "codex-agent-fixture" as const, modelSnapshot: "gpt-6-luna" as const, reasoningEffort: "high" as const,
      files: [...files.values()].map(({ path, sha256, byteLength }) => ({ path, sha256, byteLength })).sort((a, b) => a.path.localeCompare(b.path)), totalBytes,
      modelCalls: 0, isNewGatePass: false as const, realDeckGatePass: false as const, productionPublished: false as const,
      limitations: ["Verifies explicitly selected original artifact bytes, model/task bindings, current node contracts and request templates; it does not authenticate a remote model service.", "No new model call, Gate advancement, semantic acceptance, production publication or cross-node/full-deck provenance is established."],
    };
    return { ...frozen, verification: { ...verification, verificationHash: createSemanticArtifactHash(verification) } };
  } catch (error) {
    if (error instanceof FrozenSelectionError) throw error;
    return fail("FROZEN_SELECTION_INVALID", error instanceof Error ? error.message : String(error));
  }
}
