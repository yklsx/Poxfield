import { createHash } from "node:crypto";
import { z } from "zod";
import { createSemanticArtifactHash } from "@/lib/workflow/semantic-cache";
import { AgentGateArtifactError } from "@/lib/workflow/semantic-invocation-records";

/** Independent development track. No ModelProvider, network call, retry or legacy rewriting. */
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const timestamp = z.string().datetime({ offset: true });
const segment = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/).max(160);
export const luna6ArtifactPathSchema = z.string().refine((value) =>
  /^\.runtime\/agent-gates\/(?:[A-Za-z0-9][A-Za-z0-9._-]*\/)*[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(value),
"Luna artifacts must use explicit JSON paths under .runtime/agent-gates without traversal.");

const requestInputSchema = z.object({
  nodeId: segment, nodeVersion: segment, runId: segment,
  attempt: z.number().int().positive(), gateLevel: z.number().int().min(1).max(5),
  sampleSize: z.number().int().positive().nullable(),
  corpusVersion: z.string().min(1), corpusEntryId: z.string().min(1),
  nodeInput: z.object({ schemaVersion: z.string().min(1) }).passthrough(), nodeInputHash: sha256,
  cardDataVersion: z.string().min(1), rulesVersion: z.string().min(1), workflowVersion: z.string().min(1),
  promptVersion: z.string().min(1), outputSchemaVersion: z.string().min(1),
  outputJsonSchema: z.record(z.string(), z.unknown()),
  policyVersion: z.string().min(1), taxonomyVersion: z.string().min(1),
  batchIndex: z.number().int().nonnegative(), batchCount: z.number().int().positive(),
  expectedEntityIds: z.array(z.string().min(1)).min(1),
  messages: z.array(z.object({ role: z.enum(["system", "user"]), content: z.string() }).strict()).min(1),
  maximumOutputTokens: z.number().int().positive(), createdAt: timestamp,
}).strict().superRefine((value, context) => {
  if (value.batchIndex >= value.batchCount) context.addIssue({ code: "custom", message: "Batch index must be below batch count." });
  if (new Set(value.expectedEntityIds).size !== value.expectedEntityIds.length) context.addIssue({ code: "custom", message: "Entity identities must be unique." });
  const expectedSize = value.gateLevel === 1 ? null : value.gateLevel === 2 ? 20 : value.gateLevel === 3 ? 50 : 100;
  if (value.sampleSize !== expectedSize) context.addIssue({ code: "custom", message: "Sample size must match the declared Gate." });
});

const identity = {
  schemaVersion: "2.0.0" as const, executionKind: "codex-agent-fixture" as const,
  modelFamily: "gpt-6" as const, modelSnapshot: "gpt-6-luna" as const, reasoningEffort: "high" as const,
};
export type Luna6GateRequest = typeof identity & z.infer<typeof requestInputSchema> & { expectedEntityCount: number };
export type Luna6Artifact<T> = { artifact: T; serialized: string; artifactHash: string };

function fail(message: string, category: "binding" | "schema" | "json" | "immutable" = "binding"): never {
  const code = { binding: "AGENT_GATE_BINDING_INVALID", schema: "AGENT_GATE_OUTPUT_SCHEMA_INVALID", json: "AGENT_GATE_OUTPUT_JSON_INVALID", immutable: "AGENT_GATE_ARTIFACT_IMMUTABLE" } as const;
  throw new AgentGateArtifactError(code[category], category, message);
}
export function hashLuna6Bytes(serialized: string): string { return createHash("sha256").update(serialized, "utf8").digest("hex"); }

/** Unknown inputs must remain exact JSON, rather than silently losing undefined/functions/NaN. */
function assertJsonData(value: unknown, ancestors = new Set<object>()): void {
  if (value === null || typeof value === "string" || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value)) return;
  if (typeof value !== "object" || ancestors.has(value)) fail("Artifact content must be finite, acyclic JSON.");
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) fail("Artifact content must use JSON objects.");
  ancestors.add(value);
  for (const child of Object.values(value)) assertJsonData(child, ancestors);
  ancestors.delete(value);
}
function artifact<T>(value: T): Luna6Artifact<T> {
  const serialized = `${JSON.stringify(value, null, 2)}\n`;
  return { artifact: value, serialized, artifactHash: hashLuna6Bytes(serialized) };
}
function decode(serialized: string, category: "binding" | "json"): unknown {
  try { return JSON.parse(serialized); }
  catch { fail("Artifact is not exact JSON; no repair is allowed.", category); }
}

export function createLuna6GateRequestArtifact(raw: unknown): Luna6Artifact<Luna6GateRequest> {
  assertJsonData(raw);
  const parsed = requestInputSchema.safeParse(raw);
  if (!parsed.success) fail(`Invalid Luna request: ${parsed.error.message}`);
  const input = parsed.data;
  if (createSemanticArtifactHash(input.nodeInput) !== input.nodeInputHash) fail("Full versioned input hash does not match the request input.");
  return artifact({ ...identity, ...input, expectedEntityCount: input.expectedEntityIds.length });
}

export function parseLuna6GateRequestArtifact(serialized: string): Luna6Artifact<Luna6GateRequest> {
  const envelope = z.object({
    schemaVersion: z.literal("2.0.0"), executionKind: z.literal("codex-agent-fixture"),
    modelFamily: z.literal("gpt-6"), modelSnapshot: z.literal("gpt-6-luna"), reasoningEffort: z.literal("high"),
    expectedEntityCount: z.number().int().positive(),
  }).passthrough().safeParse(decode(serialized, "binding"));
  if (!envelope.success) fail(`Invalid Luna request identity: ${envelope.error.message}`);
  const generatedKeys = new Set([...Object.keys(identity), "expectedEntityCount"]);
  const input = Object.fromEntries(Object.entries(envelope.data).filter(([key]) => !generatedKeys.has(key)));
  const created = createLuna6GateRequestArtifact(input);
  if (created.serialized !== serialized) fail("Request bytes are not the canonical immutable exporter output.", "immutable");
  return created;
}

const bindingSchema = z.object({
  schemaVersion: z.literal("2.0.0"), executionKind: z.literal("codex-agent-fixture"),
  requestArtifactHash: sha256, responseArtifactHash: sha256,
  requestPath: luna6ArtifactPathSchema, responsePath: luna6ArtifactPathSchema,
  nodeId: segment, nodeVersion: segment, runId: segment, attempt: z.number().int().positive(), batchIndex: z.number().int().nonnegative(),
  modelFamily: z.literal("gpt-6"), modelSnapshot: z.literal("gpt-6-luna"), reasoningEffort: z.literal("high"),
  agentTaskId: z.string().min(1), agentId: z.string().min(1), completedAt: timestamp,
}).strict();
export type Luna6ResponseBinding = z.infer<typeof bindingSchema>;

export function createLuna6ResponseBinding(input: {
  requestSerialized: string; responseSerialized: string; requestPath: string; responsePath: string;
  agentTaskId: string; agentId: string; completedAt: string;
}): Luna6Artifact<Luna6ResponseBinding> {
  const request = parseLuna6GateRequestArtifact(input.requestSerialized);
  const { nodeId, nodeVersion, runId, attempt, batchIndex, executionKind, modelFamily, modelSnapshot, reasoningEffort } = request.artifact;
  const parsed = bindingSchema.safeParse({
    schemaVersion: "2.0.0", nodeId, nodeVersion, runId, attempt, batchIndex, executionKind, modelFamily, modelSnapshot, reasoningEffort,
    requestArtifactHash: request.artifactHash, responseArtifactHash: hashLuna6Bytes(input.responseSerialized),
    requestPath: input.requestPath, responsePath: input.responsePath,
    agentTaskId: input.agentTaskId, agentId: input.agentId, completedAt: input.completedAt,
  });
  if (!parsed.success) fail(`Invalid response binding: ${parsed.error.message}`);
  if (input.requestPath === input.responsePath) fail("Request and response paths must be distinct.");
  if (Date.parse(parsed.data.completedAt) < Date.parse(request.artifact.createdAt)) fail("Response cannot predate its request.");
  return artifact(parsed.data);
}

export function importLuna6Response<T>(input: {
  requestSerialized: string; responseSerialized: string; bindingSerialized: string;
  requestPath: string; responsePath: string; outputSchema: z.ZodType<T>;
  validateOutput: (output: T, request: Luna6GateRequest) => void;
}) {
  if (typeof input.validateOutput !== "function") fail("A formal node identity/evidence/invariant validator is required.");
  const request = parseLuna6GateRequestArtifact(input.requestSerialized);
  const parsed = bindingSchema.safeParse(decode(input.bindingSerialized, "binding"));
  if (!parsed.success) fail(`Invalid response binding schema: ${parsed.error.message}`);
  const binding = parsed.data;
  const expected = {
    requestArtifactHash: request.artifactHash, requestPath: input.requestPath, responsePath: input.responsePath,
    ...Object.fromEntries(["nodeId", "nodeVersion", "runId", "attempt", "batchIndex", "modelFamily", "modelSnapshot", "reasoningEffort", "executionKind"].map((key) => [key, request.artifact[key as keyof Luna6GateRequest]])),
  };
  for (const [key, value] of Object.entries(expected)) if (binding[key as keyof Luna6ResponseBinding] !== value) fail(`Response binding ${key} does not match its request.`);
  if (binding.requestPath === binding.responsePath || Date.parse(binding.completedAt) < Date.parse(request.artifact.createdAt)) fail("Invalid response path or completion time.");
  const responseArtifactHash = hashLuna6Bytes(input.responseSerialized);
  if (responseArtifactHash !== binding.responseArtifactHash) fail("Response bytes do not match the bound hash.", "immutable");
  if (createSemanticArtifactHash(z.toJSONSchema(input.outputSchema, { io: "input" })) !== createSemanticArtifactHash(request.artifact.outputJsonSchema)) fail("Formal output schema differs from the exported request schema.", "schema");
  const rawOutput = decode(input.responseSerialized, "json");
  assertJsonData(rawOutput);
  const output = input.outputSchema.safeParse(rawOutput);
  if (!output.success) fail(`Formal output schema failed: ${output.error.message}`, "schema");
  input.validateOutput(output.data, request.artifact);
  return {
    parsedOutput: output.data, rawOutput, binding, request: request.artifact,
    responseArtifactHash, bindingArtifactHash: hashLuna6Bytes(input.bindingSerialized), requestArtifactHash: request.artifactHash,
  };
}
