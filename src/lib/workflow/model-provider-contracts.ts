import { z } from "zod";

export type ModelProviderFailureCode =
  | "MODEL_PROVIDER_UNAVAILABLE"
  | "MODEL_CONFIGURATION_INVALID"
  | "MODEL_AUTH_FAILED"
  | "MODEL_HTTP_FAILED"
  | "MODEL_RESPONSE_INVALID"
  | "MODEL_TIMEOUT"
  | "MODEL_CANCELLED"
  | "MODEL_JSON_INVALID"
  | "MODEL_SCHEMA_INVALID"
  | "MODEL_POLICY_DISABLED"
  | "AGENT_RESPONSE_REQUIRED"
  | "AGENT_RESPONSE_BINDING_REQUIRED";

export class ModelProviderError extends Error {
  readonly code: ModelProviderFailureCode;
  readonly details?: Record<string, unknown>;

  constructor(code: ModelProviderFailureCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "ModelProviderError";
    this.code = code;
    this.details = details;
  }
}

export type ModelArtifactBatch = {
  stage: string;
  batchIndex: number;
  entityKind: string;
  expectedEntityIds: string[];
  outputSchemaVersion: string;
  taxonomyVersion?: string;
};

export type ModelMessageRole = "system" | "user" | "assistant";

export type ModelChatMessage = {
  role: ModelMessageRole;
  content: string;
};

export type ModelReasoningEffort = "none" | "low" | "medium" | "high" | "max";

export type ModelThinkingControl = {
  type: "enabled" | "disabled";
};

export type ModelTokenUsage = {
  input: number;
  output: number;
  reasoning?: number;
  cachedInput?: number;
};

export type ModelGenerateRequest<T> = {
  promptVersion: string;
  modelSnapshot: string;
  messages: Array<ModelChatMessage>;
  outputSchema: z.ZodType<T>;
  maximumOutputTokens: number;
  timeoutMs: number;
  signal?: AbortSignal;
  reasoningEffort?: ModelReasoningEffort;
  thinking?: ModelThinkingControl;
  artifactBatch?: ModelArtifactBatch;
};

export type ModelGenerateResponse<T> = {
  output: T;
  rawOutput: unknown;
  modelFamily: string;
  modelSnapshot: string;
  promptVersion: string;
  providerRequestId: string;
  tokenUsage: ModelTokenUsage;
  durationMs: number;
};

export type ModelTextStreamRequest = {
  promptVersion: string;
  modelSnapshot: string;
  messages: Array<ModelChatMessage>;
  maximumOutputTokens: number;
  timeoutMs: number;
  temperature?: number;
  signal?: AbortSignal;
  reasoningEffort?: ModelReasoningEffort;
  thinking?: ModelThinkingControl;
};

export type ModelTextStreamEvent =
  | { type: "delta"; text: string }
  | { type: "reasoning-delta"; text: string }
  | {
      type: "done";
      text: string;
      reasoningContent: string | null;
      modelFamily: string;
      modelSnapshot: string;
      promptVersion: string;
      providerRequestId: string;
      finishReason: string | null;
      tokenUsage: ModelTokenUsage;
      durationMs: number;
      ttftMs: number | null;
    };

export interface ModelProvider {
  readonly modelFamily: string;
  generate<T>(request: ModelGenerateRequest<T>): Promise<ModelGenerateResponse<T>>;
  generateTextStream?(request: ModelTextStreamRequest): AsyncIterable<ModelTextStreamEvent>;
}

type MockResponse = {
  kind: "response";
  rawOutput: unknown;
  providerRequestId?: string;
  tokenUsage?: ModelTokenUsage;
  durationMs?: number;
};

type MockTextStream = {
  kind: "text-stream";
  chunks: string[];
  reasoningContent?: string | null;
  providerRequestId?: string;
  finishReason?: string | null;
  tokenUsage?: ModelTokenUsage;
  durationMs?: number;
  ttftMs?: number | null;
};

type MockFailure = {
  kind: "failure";
  code: ModelProviderFailureCode;
  message: string;
};

export type MockModelQueueItem = MockResponse | MockTextStream | MockFailure;

export class MockModelProvider implements ModelProvider {
  readonly modelFamily: string;
  readonly #queue: MockModelQueueItem[];
  #callCount = 0;

  constructor(queue: MockModelQueueItem[], modelFamily = "mock") {
    this.#queue = [...queue];
    this.modelFamily = modelFamily;
  }

  get callCount(): number {
    return this.#callCount;
  }

  get remainingResponses(): number {
    return this.#queue.length;
  }

  async generate<T>(request: ModelGenerateRequest<T>): Promise<ModelGenerateResponse<T>> {
    if (request.signal?.aborted) {
      throw new ModelProviderError("MODEL_CANCELLED", "Model request was cancelled.");
    }
    this.#callCount += 1;
    const queued = this.#queue.shift();
    if (!queued) {
      throw new ModelProviderError("MODEL_PROVIDER_UNAVAILABLE", "Mock model response queue is empty.");
    }
    if (queued.kind === "failure") {
      throw new ModelProviderError(queued.code, queued.message);
    }
    if (queued.kind === "text-stream") {
      throw new ModelProviderError(
        "MODEL_RESPONSE_INVALID",
        "Queued mock item is a text-stream but generate() was called.",
      );
    }

    let decoded: unknown = queued.rawOutput;
    if (typeof decoded === "string") {
      try {
        decoded = JSON.parse(decoded);
      } catch (error) {
        throw new ModelProviderError("MODEL_JSON_INVALID", "Model response is not valid JSON.", {
          cause: error instanceof Error ? error.message : String(error),
        });
      }
    }
    const parsed = request.outputSchema.safeParse(decoded);
    if (!parsed.success) {
      throw new ModelProviderError("MODEL_SCHEMA_INVALID", "Model response failed local schema validation.", {
        issues: parsed.error.issues,
      });
    }

    return {
      output: parsed.data,
      rawOutput: structuredClone(queued.rawOutput),
      modelFamily: this.modelFamily,
      modelSnapshot: request.modelSnapshot,
      promptVersion: request.promptVersion,
      providerRequestId: queued.providerRequestId ?? `mock-request-${this.#callCount}`,
      tokenUsage: queued.tokenUsage ?? { input: 0, output: 0 },
      durationMs: queued.durationMs ?? 0,
    };
  }

  async *generateTextStream(
    request: ModelTextStreamRequest,
  ): AsyncIterable<ModelTextStreamEvent> {
    if (request.signal?.aborted) {
      throw new ModelProviderError("MODEL_CANCELLED", "Model request was cancelled.");
    }
    this.#callCount += 1;
    const queued = this.#queue.shift();
    if (!queued) {
      throw new ModelProviderError("MODEL_PROVIDER_UNAVAILABLE", "Mock model response queue is empty.");
    }
    if (queued.kind === "failure") {
      throw new ModelProviderError(queued.code, queued.message);
    }
    if (queued.kind === "response") {
      const text =
        typeof queued.rawOutput === "string"
          ? queued.rawOutput
          : JSON.stringify(queued.rawOutput);
      yield { type: "delta", text };
      yield {
        type: "done",
        text,
        reasoningContent: null,
        modelFamily: this.modelFamily,
        modelSnapshot: request.modelSnapshot,
        promptVersion: request.promptVersion,
        providerRequestId: queued.providerRequestId ?? `mock-stream-${this.#callCount}`,
        finishReason: "stop",
        tokenUsage: queued.tokenUsage ?? { input: 0, output: 0 },
        durationMs: queued.durationMs ?? 0,
        ttftMs: 0,
      };
      return;
    }

    let fullText = "";
    for (const chunk of queued.chunks) {
      if (request.signal?.aborted) {
        throw new ModelProviderError("MODEL_CANCELLED", "Model request was cancelled.");
      }
      fullText += chunk;
      yield { type: "delta", text: chunk };
    }
    yield {
      type: "done",
      text: fullText,
      reasoningContent: queued.reasoningContent ?? null,
      modelFamily: this.modelFamily,
      modelSnapshot: request.modelSnapshot,
      promptVersion: request.promptVersion,
      providerRequestId: queued.providerRequestId ?? `mock-stream-${this.#callCount}`,
      finishReason: queued.finishReason ?? "stop",
      tokenUsage: queued.tokenUsage ?? { input: 0, output: 0 },
      durationMs: queued.durationMs ?? 0,
      ttftMs: queued.ttftMs ?? 0,
    };
  }
}
