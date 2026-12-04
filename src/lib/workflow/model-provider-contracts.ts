import { z } from "zod";

export type ModelProviderFailureCode =
  | "MODEL_PROVIDER_UNAVAILABLE"
  | "MODEL_CONFIGURATION_INVALID"
  | "MODEL_AUTH_FAILED"
  | "MODEL_HTTP_FAILED"
  | "MODEL_RESPONSE_INVALID"
  | "MODEL_TIMEOUT"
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

export type ModelGenerateRequest<T> = {
  promptVersion: string;
  modelSnapshot: string;
  messages: Array<{ role: "system" | "user"; content: string }>;
  outputSchema: z.ZodType<T>;
  maximumOutputTokens: number;
  timeoutMs: number;
  artifactBatch?: ModelArtifactBatch;
};

export type ModelGenerateResponse<T> = {
  output: T;
  rawOutput: unknown;
  modelFamily: string;
  modelSnapshot: string;
  promptVersion: string;
  providerRequestId: string;
  tokenUsage: { input: number; output: number };
  durationMs: number;
};

export interface ModelProvider {
  readonly modelFamily: string;
  generate<T>(request: ModelGenerateRequest<T>): Promise<ModelGenerateResponse<T>>;
}

type MockResponse = {
  kind: "response";
  rawOutput: unknown;
  providerRequestId?: string;
  tokenUsage?: { input: number; output: number };
  durationMs?: number;
};

type MockFailure = {
  kind: "failure";
  code: ModelProviderFailureCode;
  message: string;
};

export type MockModelQueueItem = MockResponse | MockFailure;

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
    this.#callCount += 1;
    const queued = this.#queue.shift();
    if (!queued) {
      throw new ModelProviderError("MODEL_PROVIDER_UNAVAILABLE", "Mock model response queue is empty.");
    }
    if (queued.kind === "failure") {
      throw new ModelProviderError(queued.code, queued.message);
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
}
