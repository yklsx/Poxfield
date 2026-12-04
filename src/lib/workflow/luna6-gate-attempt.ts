import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  createLuna6ResponseBinding, hashLuna6Bytes, importLuna6Response, luna6ArtifactPathSchema,
  parseLuna6GateRequestArtifact, type Luna6GateRequest,
} from "@/lib/workflow/luna6-agent-artifacts";
import { createSemanticArtifactHash } from "@/lib/workflow/semantic-cache";
import { semanticInvocationFailureSchema, semanticInvocationSuccessSchema, type SemanticInvocationStore } from "@/lib/workflow/semantic-invocation-records";

const batchSchema = z.object({
  index: z.number().int().nonnegative(), requestPath: luna6ArtifactPathSchema,
  requestSha256: z.string().regex(/^[a-f0-9]{64}$/), responsePath: luna6ArtifactPathSchema, bindingPath: luna6ArtifactPathSchema,
}).strict();
const manifestSchema = z.object({
  schemaVersion: z.literal("Luna6GateAttempt@1"), executionKind: z.literal("codex-agent-fixture"),
  manifestPath: luna6ArtifactPathSchema, fixturePath: luna6ArtifactPathSchema, failurePath: luna6ArtifactPathSchema,
  provenance: z.object({
    nodeId: z.string().min(1), nodeVersion: z.string().min(1), runId: z.string().min(1), attempt: z.number().int().positive(),
    inputHash: z.string().regex(/^[a-f0-9]{64}$/), promptVersion: z.string().min(1), schemaVersion: z.string().min(1), policyVersion: z.string().min(1),
  }).strict(),
  batches: z.array(batchSchema).min(1),
}).strict();
export type Luna6AttemptManifest = z.infer<typeof manifestSchema>;

function file(root: string, relative: string): string {
  luna6ArtifactPathSchema.parse(relative);
  return path.resolve(root, ...relative.split("/"));
}
function writeImmutable(target: string, bytes: string): void {
  if (fs.existsSync(target)) {
    if (fs.readFileSync(target, "utf8") !== bytes) throw new Error(`Immutable artifact already exists: ${target}`);
    return;
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, bytes, { encoding: "utf8", flag: "wx" });
}
function serialize(value: unknown): string { return `${JSON.stringify(value, null, 2)}\n`; }
function packet(requestBytes: string[]): { manifest: Luna6AttemptManifest; requests: ReturnType<typeof parseLuna6GateRequestArtifact>[] } {
  if (!requestBytes.length) throw new Error("An attempt requires every declared request batch.");
  const requests = requestBytes.map(parseLuna6GateRequestArtifact).sort((a, b) => a.artifact.batchIndex - b.artifact.batchIndex);
  const first = requests[0].artifact;
  const { batchIndex: _index, expectedEntityCount: _count, expectedEntityIds: _ids, messages: _messages, outputJsonSchema: _schema, ...same } = first;
  void _index; void _count; void _ids; void _messages; void _schema;
  const identities = new Set<string>();
  requests.forEach(({ artifact: request }, index) => {
    const { batchIndex, expectedEntityCount: _count, expectedEntityIds, messages: _messages, outputJsonSchema: _schema, ...common } = request;
    void _count; void _messages; void _schema;
    if (batchIndex !== index || request.batchCount !== requests.length || createSemanticArtifactHash(common) !== createSemanticArtifactHash(same)) throw new Error("Attempt batches must be complete, ordered, unique, and have identical node/run/input/version provenance.");
    for (const id of expectedEntityIds) {
      if (identities.has(id)) throw new Error("Entities cannot be duplicated between batches of one node task.");
      identities.add(id);
    }
  });
  const base = `.runtime/agent-gates/${first.nodeId}/${first.nodeVersion}/${first.runId}/attempt-${first.attempt}`;
  return {
    requests,
    manifest: manifestSchema.parse({
      schemaVersion: "Luna6GateAttempt@1", executionKind: "codex-agent-fixture",
      manifestPath: `${base}/manifest.json`, fixturePath: `${base}/validated-fixture.json`, failurePath: `${base}/failure.json`,
      provenance: { nodeId: first.nodeId, nodeVersion: first.nodeVersion, runId: first.runId, attempt: first.attempt, inputHash: first.nodeInputHash, promptVersion: first.promptVersion, schemaVersion: first.outputSchemaVersion, policyVersion: first.policyVersion },
      batches: requests.map(({ artifact: request, artifactHash }) => ({ index: request.batchIndex, requestPath: `${base}/requests/${request.batchIndex}.json`, requestSha256: artifactHash, responsePath: `${base}/responses/${request.batchIndex}.json`, bindingPath: `${base}/responses/${request.batchIndex}.json.binding.json` })),
    }),
  };
}

/** All requests are compiled before any file is written. Missing responses remain explicit. */
export function exportLuna6Attempt(input: { workspaceRoot: string; requestBytes: string[] }): Luna6AttemptManifest {
  const { manifest, requests } = packet(input.requestBytes);
  for (const batch of manifest.batches) writeImmutable(file(input.workspaceRoot, batch.requestPath), requests[batch.index].serialized);
  writeImmutable(file(input.workspaceRoot, manifest.manifestPath), serialize(manifest));
  return manifest;
}

export function bindLuna6ResponseFiles(input: {
  workspaceRoot: string; requestPath: string; responsePath: string; agentTaskId: string; agentId: string; completedAt: string;
}) {
  const binding = createLuna6ResponseBinding({
    ...input, requestSerialized: fs.readFileSync(file(input.workspaceRoot, input.requestPath), "utf8"),
    responseSerialized: fs.readFileSync(file(input.workspaceRoot, input.responsePath), "utf8"),
  });
  const bindingPath = `${input.responsePath}.binding.json`;
  writeImmutable(file(input.workspaceRoot, bindingPath), binding.serialized);
  return { bindingPath, bindingSha256: binding.artifactHash, responseSha256: binding.artifact.responseArtifactHash };
}

/** Gate import is an explicit development operation, never a production model or fallback. */
export async function importLuna6Attempt<B, N>(input: {
  workspaceRoot: string; manifestPath: string; store: SemanticInvocationStore;
  batchSchema: z.ZodType<B> | ((request: Luna6GateRequest) => z.ZodType<B>); nodeSchema: z.ZodType<N>;
  validateBatch: (output: B, request: Luna6GateRequest) => void;
  assemble: (outputs: B[]) => N; validateNode: (output: N) => void;
  evidenceReferences: Array<{ sourceId: string; locator: string }>; completedAt: string;
}): Promise<{ status: "awaiting-responses"; pendingResponsePaths: string[] } | { status: "success"; fixturePath: string }> {
  const manifest = manifestSchema.parse(JSON.parse(fs.readFileSync(file(input.workspaceRoot, input.manifestPath), "utf8")));
  if (manifest.manifestPath !== input.manifestPath) throw new Error("Manifest path identity mismatch.");
  if (fs.existsSync(file(input.workspaceRoot, manifest.failurePath)) || fs.existsSync(file(input.workspaceRoot, manifest.fixturePath))) throw new Error("Attempt is terminal or interrupted after validation; create a new explicit run after fixing its cause.");
  const pendingResponsePaths = manifest.batches.filter((batch) => !fs.existsSync(file(input.workspaceRoot, batch.responsePath)) || !fs.existsSync(file(input.workspaceRoot, batch.bindingPath))).map((batch) => batch.responsePath);
  const common = { ...manifest.provenance, executionKind: "codex-agent-fixture" as const, provider: "codex-subagent", modelFamily: "gpt-6", modelSnapshot: "gpt-6-luna", reasoningEffort: "high" as const };
  const agentArtifacts = manifest.batches.map((batch) => ({ batchIndex: batch.index, requestPath: batch.requestPath, requestSha256: batch.requestSha256 }));
  try {
    const requestBytes = manifest.batches.map((batch) => {
      const bytes = fs.readFileSync(file(input.workspaceRoot, batch.requestPath), "utf8");
      if (hashLuna6Bytes(bytes) !== batch.requestSha256) throw new Error("Request bytes do not match the exported hash.");
      return bytes;
    });
    if (createSemanticArtifactHash(packet(requestBytes).manifest) !== createSemanticArtifactHash(manifest)) throw new Error("Attempt manifest does not match its complete request set.");
    if (pendingResponsePaths.length) {
      for (const batch of manifest.batches) {
        if (!fs.existsSync(file(input.workspaceRoot, batch.responsePath)) || !fs.existsSync(file(input.workspaceRoot, batch.bindingPath))) continue;
        const request = parseLuna6GateRequestArtifact(requestBytes[batch.index]).artifact;
        const outputSchema = typeof input.batchSchema === "function" ? input.batchSchema(request) : input.batchSchema;
        importLuna6Response({ requestSerialized: requestBytes[batch.index], requestPath: batch.requestPath, responsePath: batch.responsePath,
          responseSerialized: fs.readFileSync(file(input.workspaceRoot, batch.responsePath), "utf8"), bindingSerialized: fs.readFileSync(file(input.workspaceRoot, batch.bindingPath), "utf8"), outputSchema, validateOutput: input.validateBatch });
      }
      return { status: "awaiting-responses", pendingResponsePaths };
    }
    const responseBytes = manifest.batches.map((batch) => fs.readFileSync(file(input.workspaceRoot, batch.responsePath), "utf8"));
    const imported = manifest.batches.map((batch, index) => {
      const request = parseLuna6GateRequestArtifact(requestBytes[index]).artifact;
      const outputSchema = typeof input.batchSchema === "function" ? input.batchSchema(request) : input.batchSchema;
      return importLuna6Response({
        requestSerialized: requestBytes[index], requestPath: batch.requestPath, responsePath: batch.responsePath,
        responseSerialized: responseBytes[index], bindingSerialized: fs.readFileSync(file(input.workspaceRoot, batch.bindingPath), "utf8"),
        outputSchema, validateOutput: input.validateBatch,
      });
    });
    const parsedOutput = input.nodeSchema.parse(input.assemble(imported.map((result) => result.parsedOutput)));
    input.validateNode(parsedOutput);
    const nodeOutputVersion = z.object({ schemaVersion: z.string().min(1) }).passthrough().parse(parsedOutput).schemaVersion;
    if (Date.parse(input.completedAt) < Math.max(...imported.map((result) => Date.parse(result.binding.completedAt)))) throw new Error("Node completion cannot predate its batches.");
    const record = semanticInvocationSuccessSchema.parse({
      ...common, schemaVersion: nodeOutputVersion, input: imported[0].request.nodeInput,
      rawOutputs: responseBytes, parsedOutput,
      agentArtifacts: manifest.batches.map((batch, index) => ({
        ...agentArtifacts[index], agentTaskId: imported[index].binding.agentTaskId, agentId: imported[index].binding.agentId,
        responsePath: batch.responsePath, responseSha256: imported[index].responseArtifactHash,
        bindingPath: batch.bindingPath, bindingSha256: imported[index].bindingArtifactHash,
      })), evidenceReferences: input.evidenceReferences, completedAt: input.completedAt,
    });
    // The immutable validated fixture precedes the atomic SQLite latest-success write.
    // A crash here is terminal, never silently resumed or treated as a completed call.
    writeImmutable(file(input.workspaceRoot, manifest.fixturePath), serialize({
      schemaVersion: "Luna6ValidatedFixture@1", status: "validated", manifestSha256: hashLuna6Bytes(serialize(manifest)),
      invocation: record, nodeOutputHash: createSemanticArtifactHash(parsedOutput),
    }));
    await input.store.putSemanticSuccess(record);
    return { status: "success", fixturePath: manifest.fixturePath };
  } catch (error) {
    const failure = semanticInvocationFailureSchema.parse({
      ...common, agentArtifacts, code: "LUNA6_ATTEMPT_FAILED", message: error instanceof Error ? error.message : String(error), failedAt: input.completedAt,
    });
    writeImmutable(file(input.workspaceRoot, manifest.failurePath), serialize(failure));
    await input.store.putSemanticFailure(failure);
    throw error;
  }
}
