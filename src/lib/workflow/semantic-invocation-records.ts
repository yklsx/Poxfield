import { z } from "zod";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  ModelGenerateRequest,
  ModelGenerateResponse,
  ModelProvider,
} from "@/lib/workflow/model-provider-contracts";
import { ModelProviderError } from "@/lib/workflow/model-provider-contracts";
import { createSemanticArtifactHash } from "@/lib/workflow/semantic-cache";

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);
const timestampSchema = z.string().datetime({ offset: true });
const agentArtifactPathSchema = z.string().min(1).refine((value) => {
  const normalized = value.replaceAll("\\", "/");
  return normalized.startsWith(".runtime/agent-gates/")
    && !normalized.startsWith("/")
    && !/^[a-zA-Z]:\//.test(normalized)
    && !normalized.split("/").includes("..");
}, "Agent artifact path must stay under .runtime/agent-gates.");

const agentInvocationArtifactSchema = z.object({
  batchIndex: z.number().int().nonnegative(),
  agentTaskId: z.string().min(1).optional(),
  agentId: z.string().min(1).optional(),
  requestPath: agentArtifactPathSchema,
  requestSha256: sha256Schema,
  responsePath: agentArtifactPathSchema.optional(),
  responseSha256: sha256Schema.optional(),
  bindingPath: agentArtifactPathSchema.optional(),
  bindingSha256: sha256Schema.optional(),
}).strict();

const agentGateRequestInputSchema = z.object({
  nodeId: z.string().min(1),
  nodeVersion: z.string().min(1),
  runId: z.string().min(1),
  attempt: z.number().int().positive(),
  gateLevel: z.number().int().min(1).max(5),
  sampleSize: z.number().int().positive().nullable(),
  corpusVersion: z.string().min(1),
  corpusEntryId: z.string().min(1),
  nodeInput: z.unknown(),
  nodeInputHash: sha256Schema,
  promptVersion: z.string().min(1),
  outputSchemaVersion: z.string().min(1),
  outputJsonSchema: z.record(z.string(), z.unknown()),
  policyVersion: z.string().min(1),
  taxonomyVersion: z.string().min(1),
  batchIndex: z.number().int().nonnegative(),
  expectedEntityIds: z.array(z.string().min(1)).min(1),
  messages: z.array(z.object({
    role: z.enum(["system", "user", "assistant"]),
    content: z.string(),
  }).strict()).min(1),
  maximumOutputTokens: z.number().int().positive(),
  createdAt: timestampSchema,
}).strict().superRefine((value, context) => {
  if (new Set(value.expectedEntityIds).size !== value.expectedEntityIds.length) {
    context.addIssue({
      code: "custom",
      path: ["expectedEntityIds"],
      message: "Agent gate request identities must be unique.",
    });
  }
});

export const agentGateRequestSchema = agentGateRequestInputSchema.transform((input) => ({
  schemaVersion: "1.0.0" as const,
  executionKind: "codex-agent-fixture" as const,
  modelFamily: "gpt-5.6" as const,
  modelSnapshot: "gpt-5.6-luna" as const,
  reasoningEffort: "high" as const,
  ...input,
}));

export type AgentGateRequest = z.output<typeof agentGateRequestSchema>;

export function createAgentGateRequestArtifact(input: z.input<typeof agentGateRequestSchema>): {
  artifact: AgentGateRequest;
  serialized: string;
  artifactHash: string;
} {
  const artifact = agentGateRequestSchema.parse(input);
  const serialized = `${JSON.stringify(artifact, null, 2)}\n`;
  return {
    artifact,
    serialized,
    artifactHash: createHash("sha256").update(serialized, "utf8").digest("hex"),
  };
}

type CreatedAgentGateRequestArtifact = ReturnType<typeof createAgentGateRequestArtifact>;

export function parseAgentGateRequestArtifact(serialized: string): CreatedAgentGateRequestArtifact {
  let decoded: unknown;
  try {
    decoded = JSON.parse(serialized);
  } catch (error) {
    throw new AgentGateArtifactError(
      "AGENT_GATE_BINDING_INVALID",
      "binding",
      `Agent gate request artifact is not JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const envelope = z.object({
    schemaVersion: z.literal("1.0.0"),
    executionKind: z.literal("codex-agent-fixture"),
    modelFamily: z.literal("gpt-5.6"),
    modelSnapshot: z.literal("gpt-5.6-luna"),
    reasoningEffort: z.literal("high"),
  }).passthrough().parse(decoded);
  const generatedEnvelopeKeys = new Set([
    "schemaVersion",
    "executionKind",
    "modelFamily",
    "modelSnapshot",
    "reasoningEffort",
  ]);
  const input = Object.fromEntries(
    Object.entries(envelope).filter(([key]) => !generatedEnvelopeKeys.has(key)),
  );
  const created = createAgentGateRequestArtifact(input as z.input<typeof agentGateRequestSchema>);
  if (created.serialized !== serialized) {
    throw new AgentGateArtifactError(
      "AGENT_GATE_ARTIFACT_IMMUTABLE",
      "immutable",
      "Agent gate request bytes are not the canonical immutable exporter output.",
    );
  }
  return created;
}

export const agentGateResponseSchema = z.object({
  schemaVersion: z.literal("1.0.0"),
  executionKind: z.literal("codex-agent-fixture"),
  requestArtifactHash: sha256Schema,
  nodeId: z.string().min(1),
  nodeVersion: z.string().min(1),
  runId: z.string().min(1),
  attempt: z.number().int().positive(),
  batchIndex: z.number().int().nonnegative(),
  modelFamily: z.literal("gpt-5.6"),
  modelSnapshot: z.literal("gpt-5.6-luna"),
  reasoningEffort: z.literal("high"),
  agentTaskId: z.string().min(1),
  agentId: z.string().min(1),
  rawOutput: z.unknown(),
  completedAt: timestampSchema,
}).strict();

export type AgentGateResponse = z.infer<typeof agentGateResponseSchema>;

export type AgentGateArtifactErrorCode =
  | "AGENT_GATE_BINDING_INVALID"
  | "AGENT_GATE_OUTPUT_SCHEMA_INVALID"
  | "AGENT_GATE_OUTPUT_JSON_INVALID"
  | "AGENT_GATE_ARTIFACT_IMMUTABLE";

export class AgentGateArtifactError extends Error {
  readonly code: AgentGateArtifactErrorCode;
  readonly category: "binding" | "schema" | "json" | "immutable";
  readonly details?: Record<string, unknown>;

  constructor(
    code: AgentGateArtifactErrorCode,
    category: AgentGateArtifactError["category"],
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AgentGateArtifactError";
    this.code = code;
    this.category = category;
    this.details = details;
  }
}

const agentGateResponseBindingSchema = z.object({
  schemaVersion: z.literal("2.0.0"),
  executionKind: z.literal("codex-agent-fixture"),
  requestArtifactHash: sha256Schema,
  responseArtifactHash: sha256Schema,
  requestPath: agentArtifactPathSchema,
  responsePath: agentArtifactPathSchema,
  nodeId: z.string().min(1),
  nodeVersion: z.string().min(1),
  runId: z.string().min(1),
  attempt: z.number().int().positive(),
  batchIndex: z.number().int().nonnegative(),
  modelFamily: z.literal("gpt-5.6"),
  modelSnapshot: z.literal("gpt-5.6-luna"),
  reasoningEffort: z.literal("high"),
  agentTaskId: z.string().min(1),
  agentId: z.string().min(1),
  completedAt: timestampSchema,
}).strict();

export type AgentGateResponseBinding = z.infer<typeof agentGateResponseBindingSchema>;

function sha256Bytes(serialized: string): string {
  return createHash("sha256").update(serialized, "utf8").digest("hex");
}

function assertCreatedRequestIntegrity(request: CreatedAgentGateRequestArtifact): void {
  if (sha256Bytes(request.serialized) !== request.artifactHash) {
    throw new AgentGateArtifactError(
      "AGENT_GATE_BINDING_INVALID",
      "binding",
      "Agent gate request bytes do not match their recorded hash.",
    );
  }
}

export function createAgentGateResponseBindingArtifact(input: {
  request: CreatedAgentGateRequestArtifact;
  requestPath: string;
  responsePath: string;
  responseSerialized: string;
  agentTaskId: string;
  agentId: string;
  completedAt: string;
}): {
  artifact: AgentGateResponseBinding;
  serialized: string;
  artifactHash: string;
} {
  assertCreatedRequestIntegrity(input.request);
  const request = input.request.artifact;
  const bindingResult = agentGateResponseBindingSchema.safeParse({
    schemaVersion: "2.0.0",
    executionKind: request.executionKind,
    requestArtifactHash: input.request.artifactHash,
    responseArtifactHash: sha256Bytes(input.responseSerialized),
    requestPath: input.requestPath,
    responsePath: input.responsePath,
    nodeId: request.nodeId,
    nodeVersion: request.nodeVersion,
    runId: request.runId,
    attempt: request.attempt,
    batchIndex: request.batchIndex,
    modelFamily: request.modelFamily,
    modelSnapshot: request.modelSnapshot,
    reasoningEffort: request.reasoningEffort,
    agentTaskId: input.agentTaskId,
    agentId: input.agentId,
    completedAt: input.completedAt,
  });
  if (!bindingResult.success) {
    throw new AgentGateArtifactError(
      "AGENT_GATE_BINDING_INVALID",
      "binding",
      `Agent gate response binding failed its schema: ${bindingResult.error.message}`,
      { issues: bindingResult.error.issues },
    );
  }
  const artifact = bindingResult.data;
  const serialized = `${JSON.stringify(artifact, null, 2)}\n`;
  return { artifact, serialized, artifactHash: sha256Bytes(serialized) };
}

export function parseAgentGateResponseV2Artifact<T>(
  responseSerialized: string,
  bindingSerialized: string,
  expected: {
    request: CreatedAgentGateRequestArtifact;
    requestPath: string;
    responsePath: string;
    outputSchema: z.ZodType<T>;
  },
): {
  binding: AgentGateResponseBinding;
  parsedOutput: T;
  rawOutput: unknown;
  responseArtifactHash: string;
  bindingArtifactHash: string;
  agentTaskId: string;
  agentId: string;
} {
  assertCreatedRequestIntegrity(expected.request);
  let decodedBinding: unknown;
  try {
    decodedBinding = JSON.parse(bindingSerialized);
  } catch (error) {
    throw new AgentGateArtifactError(
      "AGENT_GATE_BINDING_INVALID",
      "binding",
      `Agent gate response binding is not exact JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const bindingResult = agentGateResponseBindingSchema.safeParse(decodedBinding);
  if (!bindingResult.success) {
    throw new AgentGateArtifactError(
      "AGENT_GATE_BINDING_INVALID",
      "binding",
      `Agent gate response binding failed its schema: ${bindingResult.error.message}`,
    );
  }
  const binding = bindingResult.data;
  const request = expected.request.artifact;
  const bindings = [
    ["request artifact hash", binding.requestArtifactHash, expected.request.artifactHash],
    ["request path", binding.requestPath, expected.requestPath],
    ["response path", binding.responsePath, expected.responsePath],
    ["nodeId", binding.nodeId, request.nodeId],
    ["nodeVersion", binding.nodeVersion, request.nodeVersion],
    ["runId", binding.runId, request.runId],
    ["attempt", binding.attempt, request.attempt],
    ["batchIndex", binding.batchIndex, request.batchIndex],
    ["modelFamily", binding.modelFamily, request.modelFamily],
    ["modelSnapshot", binding.modelSnapshot, request.modelSnapshot],
    ["reasoningEffort", binding.reasoningEffort, request.reasoningEffort],
  ] as const;
  for (const [label, actual, wanted] of bindings) {
    if (actual !== wanted) {
      throw new AgentGateArtifactError(
        "AGENT_GATE_BINDING_INVALID",
        "binding",
        `Agent gate response binding ${label} does not match its request.`,
      );
    }
  }
  const responseArtifactHash = sha256Bytes(responseSerialized);
  if (responseArtifactHash !== binding.responseArtifactHash) {
    throw new AgentGateArtifactError(
      "AGENT_GATE_ARTIFACT_IMMUTABLE",
      "immutable",
      "Agent gate response bytes changed after the binding was created.",
      { expectedSha256: binding.responseArtifactHash, actualSha256: responseArtifactHash },
    );
  }
  let decodedResponse: unknown;
  try {
    decodedResponse = JSON.parse(responseSerialized);
  } catch (error) {
    throw new AgentGateArtifactError(
      "AGENT_GATE_OUTPUT_JSON_INVALID",
      "json",
      `Agent gate response is not exact JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const parsedOutput = expected.outputSchema.safeParse(decodedResponse);
  if (!parsedOutput.success) {
    throw new AgentGateArtifactError(
      "AGENT_GATE_OUTPUT_SCHEMA_INVALID",
      "schema",
      `Agent gate raw output failed the formal output schema: ${parsedOutput.error.message}`,
      { issues: parsedOutput.error.issues },
    );
  }
  return {
    binding,
    parsedOutput: parsedOutput.data,
    rawOutput: structuredClone(decodedResponse),
    responseArtifactHash,
    bindingArtifactHash: sha256Bytes(bindingSerialized),
    agentTaskId: binding.agentTaskId,
    agentId: binding.agentId,
  };
}

export function parseAgentGateResponseArtifact<T>(
  serialized: string,
  expected: {
    requestArtifactHash: string;
    nodeId: string;
    nodeVersion: string;
    runId: string;
    attempt: number;
    batchIndex: number;
    outputSchema: z.ZodType<T>;
  },
): {
  response: AgentGateResponse;
  parsedOutput: T;
  artifactHash: string;
  agentTaskId: string;
  agentId: string;
} {
  let decoded: unknown;
  try {
    decoded = JSON.parse(serialized);
  } catch (error) {
    throw new Error(`Agent gate response is not exact JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  const response = agentGateResponseSchema.parse(decoded);
  const bindings = [
    ["request artifact hash", response.requestArtifactHash, expected.requestArtifactHash],
    ["nodeId", response.nodeId, expected.nodeId],
    ["nodeVersion", response.nodeVersion, expected.nodeVersion],
    ["runId", response.runId, expected.runId],
    ["attempt", response.attempt, expected.attempt],
    ["batchIndex", response.batchIndex, expected.batchIndex],
  ] as const;
  for (const [label, actual, wanted] of bindings) {
    if (actual !== wanted) throw new Error(`Agent gate response ${label} does not match its request.`);
  }
  const parsedOutput = expected.outputSchema.safeParse(response.rawOutput);
  if (!parsedOutput.success) {
    throw new Error(`Agent gate raw output failed the formal output schema: ${parsedOutput.error.message}`);
  }
  return {
    response,
    parsedOutput: parsedOutput.data,
    artifactHash: createHash("sha256").update(serialized, "utf8").digest("hex"),
    agentTaskId: response.agentTaskId,
    agentId: response.agentId,
  };
}

const artifactSegmentSchema = z.string().min(1).regex(/^[A-Za-z0-9._-]+$/);
const agentGateProviderConfigurationSchema = z.object({
  workspaceRoot: z.string().min(1),
  nodeId: artifactSegmentSchema,
  nodeVersion: artifactSegmentSchema,
  runId: artifactSegmentSchema,
  attempt: z.number().int().positive(),
  gateLevel: z.number().int().min(1).max(5),
  sampleSize: z.number().int().positive().nullable(),
  corpusVersion: z.string().min(1),
  corpusEntryId: z.string().min(1),
  nodeInput: z.unknown(),
  nodeInputHash: sha256Schema,
  policyVersion: z.string().min(1),
  taxonomyVersion: z.string().min(1),
  createdAt: timestampSchema,
}).strict();

type AgentGateProviderConfiguration = z.infer<typeof agentGateProviderConfigurationSchema>;

export type AgentGateProviderArtifact = {
  batchIndex: number;
  agentTaskId?: string;
  agentId?: string;
  requestPath: string;
  requestSha256: string;
  responsePath?: string;
  responseSha256?: string;
  bindingPath?: string;
  bindingSha256?: string;
};

function writeImmutableArtifact(absolutePath: string, serialized: string): void {
  if (fs.existsSync(absolutePath)) {
    if (fs.readFileSync(absolutePath, "utf8") !== serialized) {
      throw new Error(`Agent gate artifact already exists with different bytes: ${absolutePath}`);
    }
    return;
  }
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  const temporaryPath = `${absolutePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temporaryPath, serialized, { encoding: "utf8", flag: "wx" });
  fs.renameSync(temporaryPath, absolutePath);
}

export class AgentGateModelProvider implements ModelProvider {
  readonly modelFamily = "gpt-5.6";
  readonly artifacts: AgentGateProviderArtifact[] = [];
  readonly #configuration: AgentGateProviderConfiguration;

  constructor(configuration: AgentGateProviderConfiguration) {
    this.#configuration = agentGateProviderConfigurationSchema.parse(configuration);
  }

  #prepare<T>(request: ModelGenerateRequest<T>): {
    artifact: AgentGateProviderArtifact;
    created: CreatedAgentGateRequestArtifact;
    responsePath: string;
    bindingPath: string;
  } {
    const batch = request.artifactBatch;
    if (!batch) {
      throw new ModelProviderError(
        "MODEL_CONFIGURATION_INVALID",
        "Luna agent gate requests require explicit artifact batch metadata.",
      );
    }
    artifactSegmentSchema.parse(batch.stage);
    const configuration = this.#configuration;
    const created = createAgentGateRequestArtifact({
      nodeId: configuration.nodeId,
      nodeVersion: configuration.nodeVersion,
      runId: configuration.runId,
      attempt: configuration.attempt,
      gateLevel: configuration.gateLevel,
      sampleSize: configuration.sampleSize,
      corpusVersion: configuration.corpusVersion,
      corpusEntryId: configuration.corpusEntryId,
      nodeInput: configuration.nodeInput,
      nodeInputHash: configuration.nodeInputHash,
      promptVersion: request.promptVersion,
      outputSchemaVersion: batch.outputSchemaVersion,
      outputJsonSchema: z.toJSONSchema(request.outputSchema, { io: "input" }),
      policyVersion: configuration.policyVersion,
      taxonomyVersion: batch.taxonomyVersion ?? configuration.taxonomyVersion,
      batchIndex: batch.batchIndex,
      expectedEntityIds: batch.expectedEntityIds,
      messages: request.messages,
      maximumOutputTokens: request.maximumOutputTokens,
      createdAt: configuration.createdAt,
    });
    const basePath = `.runtime/agent-gates/${configuration.nodeId}/${configuration.nodeVersion}/${configuration.runId}`;
    const requestPath = `${basePath}/requests/${batch.stage}-${batch.batchIndex}.json`;
    const responsePath = `${basePath}/responses/${batch.stage}-${batch.batchIndex}.json`;
    const bindingPath = `${responsePath}.binding.json`;
    writeImmutableArtifact(path.join(configuration.workspaceRoot, ...requestPath.split("/")), created.serialized);

    const existingIndex = this.artifacts.findIndex((artifact) =>
      artifact.batchIndex === batch.batchIndex && artifact.requestPath === requestPath);
    const pendingArtifact: AgentGateProviderArtifact = {
      batchIndex: batch.batchIndex,
      requestPath,
      requestSha256: created.artifactHash,
    };
    if (existingIndex < 0) this.artifacts.push(pendingArtifact);
    else this.artifacts[existingIndex] = pendingArtifact;

    return { artifact: pendingArtifact, created, responsePath, bindingPath };
  }

  prepare<T>(request: ModelGenerateRequest<T>): AgentGateProviderArtifact {
    return this.#prepare(request).artifact;
  }

  async generate<T>(request: ModelGenerateRequest<T>): Promise<ModelGenerateResponse<T>> {
    const batch = request.artifactBatch;
    if (!batch) {
      throw new ModelProviderError(
        "MODEL_CONFIGURATION_INVALID",
        "Luna agent gate requests require explicit artifact batch metadata.",
      );
    }
    const { artifact: pendingArtifact, created, responsePath, bindingPath } = this.#prepare(request);
    const configuration = this.#configuration;
    const requestPath = pendingArtifact.requestPath;

    const absoluteResponsePath = path.join(configuration.workspaceRoot, ...responsePath.split("/"));
    if (!fs.existsSync(absoluteResponsePath)) {
      throw new ModelProviderError(
        "AGENT_RESPONSE_REQUIRED",
        `Luna response artifact is required for ${batch.stage} batch ${batch.batchIndex}.`,
        { requestPath, requestSha256: created.artifactHash, responsePath },
      );
    }
    const responseBytes = fs.readFileSync(absoluteResponsePath, "utf8");
    const absoluteBindingPath = path.join(configuration.workspaceRoot, ...bindingPath.split("/"));
    if (!fs.existsSync(absoluteBindingPath)) {
      throw new ModelProviderError(
        "AGENT_RESPONSE_BINDING_REQUIRED",
        `Luna v2 response binding is required for ${batch.stage} batch ${batch.batchIndex}.`,
        { requestPath, responsePath, bindingPath },
      );
    }
    const v2BindingBytes = fs.readFileSync(absoluteBindingPath, "utf8");
    const v2Imported = parseAgentGateResponseV2Artifact(
      responseBytes,
      v2BindingBytes,
      {
        request: created,
        requestPath,
        responsePath,
        outputSchema: request.outputSchema,
      },
    );
    const completedArtifact: AgentGateProviderArtifact = {
      ...pendingArtifact,
      agentTaskId: v2Imported.agentTaskId,
      agentId: v2Imported.agentId,
      responsePath,
      responseSha256: v2Imported.responseArtifactHash,
      bindingPath,
      bindingSha256: v2Imported.bindingArtifactHash,
    };
    const completedIndex = this.artifacts.findIndex((artifact) =>
      artifact.batchIndex === batch.batchIndex && artifact.requestPath === requestPath);
    this.artifacts[completedIndex] = completedArtifact;
    return {
      output: v2Imported.parsedOutput,
      rawOutput: structuredClone(v2Imported.rawOutput),
      modelFamily: this.modelFamily,
      modelSnapshot: "gpt-5.6-luna",
      promptVersion: request.promptVersion,
      providerRequestId: `codex-subagent:${v2Imported.agentTaskId}`,
      tokenUsage: { input: 0, output: 0 },
      durationMs: 0,
    };
  }
}
const provenanceSchema = z.object({
  executionKind: z.enum(["provider-api", "codex-agent-fixture"]).default("provider-api"),
  nodeId: z.string().min(1),
  nodeVersion: z.string().min(1),
  runId: z.string().min(1),
  attempt: z.number().int().positive(),
  inputHash: sha256Schema,
  provider: z.string().min(1),
  modelFamily: z.string().min(1),
  modelSnapshot: z.string().min(1),
  promptVersion: z.string().min(1),
  schemaVersion: z.string().min(1),
  policyVersion: z.string().min(1),
  reasoningEffort: z.enum(["high", "medium"]).optional(),
  agentArtifacts: z.array(agentInvocationArtifactSchema).min(1).optional(),
}).strict();

function validateInvocationProvenance(
  value: z.output<typeof provenanceSchema>,
  context: z.RefinementCtx,
  requireAgentResponses: boolean,
): void {
  if (value.executionKind === "provider-api") {
    if (value.reasoningEffort !== undefined || value.agentArtifacts !== undefined) {
      context.addIssue({ code: "custom", message: "Provider API provenance cannot contain agent fields." });
    }
    return;
  }
  // Success records use the assembled output version, and failure records use the request's batch version.
  const isTerraHighTrack = value.nodeId === "S-20" && /^RuleAlignedIntrinsic(?:Batch|Output)@(?:4[4-8]|5[0-3])$/.test(value.schemaVersion)
    || value.nodeId === "A-30" && /^RuleAlignedAudit(?:Batch|Output)@(?:4[5-9]|5[1-4])$/.test(value.schemaVersion);
  const expectedEffort = value.modelSnapshot === "subagent-flash"
    || value.modelSnapshot === "gpt-6.1-terra" && !isTerraHighTrack ? "medium" : "high";
  if (
    value.provider !== "codex-subagent"
    || !(value.modelFamily === "gpt-5.6" && ["gpt-5.6-luna", "gpt-5.6-sol"].includes(value.modelSnapshot)
      || value.modelFamily === "gpt-6" && value.modelSnapshot === "gpt-6-luna"
      || value.modelFamily === "gpt-6.1" && value.modelSnapshot === "gpt-6.1-terra"
      || value.modelFamily === "subagent-flash" && value.modelSnapshot === "subagent-flash")
    || value.reasoningEffort !== expectedEffort
    || !value.agentArtifacts
  ) {
    context.addIssue({ code: "custom", message: "Luna agent provenance is incomplete or inconsistent." });
    return;
  }
  if (requireAgentResponses && value.agentArtifacts.some((artifact) =>
    artifact.agentTaskId === undefined
    || artifact.agentId === undefined
    || artifact.responsePath === undefined
    || artifact.responseSha256 === undefined)) {
    context.addIssue({ code: "custom", message: "Successful Luna provenance requires every response artifact." });
  }
  if (requireAgentResponses && (value.modelFamily === "gpt-6" || value.modelSnapshot === "gpt-5.6-sol" || value.modelSnapshot === "gpt-6.1-terra" || value.modelSnapshot === "subagent-flash") && value.agentArtifacts.some((artifact) =>
    artifact.bindingPath === undefined || artifact.bindingSha256 === undefined)) {
    context.addIssue({ code: "custom", message: "GPT-6 Luna success requires a version 2 raw-response binding for every batch." });
  }
}

export const semanticInvocationSuccessSchema = provenanceSchema.extend({
  input: z.unknown(),
  rawOutputs: z.array(z.unknown()).min(1),
  parsedOutput: z.unknown(),
  evidenceReferences: z.array(z.object({
    sourceId: z.string().min(1),
    locator: z.string().min(1),
  }).strict()),
  completedAt: timestampSchema,
}).strict().superRefine((value, context) => validateInvocationProvenance(value, context, true));

export const semanticInvocationFailureSchema = provenanceSchema.extend({
  code: z.string().min(1),
  message: z.string().min(1),
  details: z.record(z.string(), z.unknown()).optional(),
  failedAt: timestampSchema,
}).strict().superRefine((value, context) => validateInvocationProvenance(value, context, false));

export type SemanticInvocationSuccess = z.infer<typeof semanticInvocationSuccessSchema>;
export type SemanticInvocationFailure = z.infer<typeof semanticInvocationFailureSchema>;
export type SemanticExecutionKind = SemanticInvocationSuccess["executionKind"];

export const phase3GateFixtureSchema = z.object({
  schemaVersion: z.literal("1.0.0"),
  gate: z.union([z.literal(20), z.literal(50), z.literal(100)]),
  corpusVersion: z.string().min(1),
  corpusEntryId: z.string().min(1),
  createdAt: timestampSchema,
  invocation: semanticInvocationSuccessSchema,
}).strict();

export type Phase3GateFixture = z.infer<typeof phase3GateFixtureSchema>;

export const phase3Gate1FixtureSchema = z.object({
  schemaVersion: z.literal("1.0.0"),
  gateLevel: z.literal(1),
  sampleSize: z.null(),
  corpusVersion: z.string().min(1),
  corpusEntryId: z.string().min(1),
  createdAt: timestampSchema,
  invocation: semanticInvocationSuccessSchema,
}).strict();

export type Phase3Gate1Fixture = z.infer<typeof phase3Gate1FixtureSchema>;

export function createPhase3Gate1Fixture(
  record: SemanticInvocationSuccess,
  metadata: Pick<Phase3Gate1Fixture, "corpusVersion" | "corpusEntryId" | "createdAt">,
): Phase3Gate1Fixture {
  return phase3Gate1FixtureSchema.parse({
    schemaVersion: "1.0.0",
    gateLevel: 1,
    sampleSize: null,
    ...metadata,
    invocation: record,
  });
}

export function validatePhase3Gate1FixtureIntegrity(fixture: unknown): Phase3Gate1Fixture {
  const parsed = phase3Gate1FixtureSchema.parse(fixture);
  const calculatedInputHash = createSemanticArtifactHash(parsed.invocation.input);
  if (calculatedInputHash !== parsed.invocation.inputHash) {
    throw new Error("Phase 3 Gate 1 fixture input hash does not match its versioned input.");
  }
  return parsed;
}

const phase3GateFixtureExpectedProvenanceSchema = provenanceSchema.pick({
  executionKind: true,
  nodeId: true,
  nodeVersion: true,
  inputHash: true,
  modelSnapshot: true,
  promptVersion: true,
  schemaVersion: true,
  policyVersion: true,
});

export function createPhase3GateFixture(
  record: SemanticInvocationSuccess,
  metadata: Pick<Phase3GateFixture, "gate" | "corpusVersion" | "corpusEntryId" | "createdAt">,
): Phase3GateFixture {
  return phase3GateFixtureSchema.parse({
    schemaVersion: "1.0.0",
    ...metadata,
    invocation: record,
  });
}

export function validatePhase3GateFixtureIntegrity(fixture: unknown): Phase3GateFixture {
  const parsed = phase3GateFixtureSchema.parse(fixture);
  const calculatedInputHash = createSemanticArtifactHash(parsed.invocation.input);
  if (calculatedInputHash !== parsed.invocation.inputHash) {
    throw new Error("Phase 3 gate fixture input hash does not match its versioned input.");
  }
  return parsed;
}

export type Phase3GateFixtureSelection = {
  gate: 20 | 50 | 100;
  corpusEntryId: string;
  executionKind: SemanticExecutionKind;
  nodeId: string;
  nodeVersion: string;
  inputHash: string;
  modelSnapshot: string;
  promptVersion: string;
  schemaVersion: string;
  policyVersion: string;
};

export function selectPhase3GateFixture(
  fixture: unknown,
  expected: Phase3GateFixtureSelection,
): Phase3GateFixture {
  const parsed = validatePhase3GateFixtureIntegrity(fixture);
  const actual = {
    gate: parsed.gate,
    corpusEntryId: parsed.corpusEntryId,
    executionKind: parsed.invocation.executionKind,
    nodeId: parsed.invocation.nodeId,
    nodeVersion: parsed.invocation.nodeVersion,
    inputHash: parsed.invocation.inputHash,
    modelSnapshot: parsed.invocation.modelSnapshot,
    promptVersion: parsed.invocation.promptVersion,
    schemaVersion: parsed.invocation.schemaVersion,
    policyVersion: parsed.invocation.policyVersion,
  };
  for (const [key, value] of Object.entries(expected)) {
    if (actual[key as keyof typeof actual] !== value) {
      throw new Error(`Phase 3 gate fixture selection mismatch for ${key}.`);
    }
  }
  return parsed;
}

export function readPhase3GateFixture(
  fixture: unknown,
  expected: z.input<typeof phase3GateFixtureExpectedProvenanceSchema>,
): unknown {
  const parsed = phase3GateFixtureSchema.parse(fixture);
  const provenance = phase3GateFixtureExpectedProvenanceSchema.parse(expected);
  for (const [key, value] of Object.entries(provenance)) {
    if (parsed.invocation[key as keyof typeof provenance] !== value) {
      throw new Error(`Phase 3 gate fixture provenance mismatch for ${key}.`);
    }
  }
  return structuredClone(parsed.invocation.parsedOutput);
}

export interface SemanticInvocationStore {
  putSemanticSuccess(record: SemanticInvocationSuccess): Promise<void>;
  putSemanticFailure(record: SemanticInvocationFailure): Promise<void>;
  getLatestSemanticSuccess(
    nodeId: string,
    nodeVersion: string,
    executionKind?: SemanticExecutionKind,
  ): Promise<SemanticInvocationSuccess | null>;
  listSemanticFailures(
    nodeId: string,
    nodeVersion: string,
    executionKind?: SemanticExecutionKind,
  ): Promise<SemanticInvocationFailure[]>;
}

export type CapturedModelCall = {
  promptVersion: string;
  requestedModelSnapshot: string;
  modelFamily: string;
  modelSnapshot: string;
  providerRequestId: string;
  rawOutput: unknown;
  parsedOutput: unknown;
  tokenUsage: { input: number; output: number };
  durationMs: number;
};

export class CapturingModelProvider implements ModelProvider {
  readonly modelFamily: string;
  readonly requests: Array<{ promptVersion: string; modelSnapshot: string }> = [];
  readonly calls: CapturedModelCall[] = [];

  constructor(private readonly delegate: ModelProvider) {
    this.modelFamily = delegate.modelFamily;
  }

  async generate<T>(request: ModelGenerateRequest<T>): Promise<ModelGenerateResponse<T>> {
    this.requests.push({
      promptVersion: request.promptVersion,
      modelSnapshot: request.modelSnapshot,
    });
    const response = await this.delegate.generate(request);
    this.calls.push({
      promptVersion: request.promptVersion,
      requestedModelSnapshot: request.modelSnapshot,
      modelFamily: response.modelFamily,
      modelSnapshot: response.modelSnapshot,
      providerRequestId: response.providerRequestId,
      rawOutput: structuredClone(response.rawOutput),
      parsedOutput: structuredClone(response.output),
      tokenUsage: { ...response.tokenUsage },
      durationMs: response.durationMs,
    });
    return response;
  }
}
