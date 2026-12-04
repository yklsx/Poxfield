import type {
  ModelGenerateRequest,
  ModelGenerateResponse,
  ModelProvider,
} from "@/lib/workflow/model-provider-contracts";
import { ModelProviderError } from "@/lib/workflow/model-provider-contracts";

export type SemanticInvocationScope = {
  nodeId: string;
  nodeVersion: string;
  runId: string;
  attempt: number;
  providerName: string;
};

export type SemanticInvocationBudget = {
  modelSnapshot: string;
  policyVersion: string;
  maximumModelCalls: number;
  maximumConcurrentModelCalls: number;
  maximumOutputTokensPerCall: number;
  maximumNodeDurationMs: number;
};

export type SemanticInvocationTrace = {
  sequence: number;
  status: "success" | "failed";
  scope: SemanticInvocationScope;
  request: {
    promptVersion: string;
    modelSnapshot: string;
    policyVersion: string;
    maximumOutputTokens: number;
    timeoutMs: number;
    artifactBatch?: ModelGenerateRequest<unknown>["artifactBatch"];
  };
  response?: {
    rawOutput: unknown;
    parsedOutput: unknown;
    modelFamily: string;
    modelSnapshot: string;
    providerRequestId: string;
    tokenUsage: { input: number; output: number };
    durationMs: number;
  };
  error?: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
};

export type SemanticInvocationRuntimeFailureCode =
  | "SEMANTIC_MODEL_MISMATCH"
  | "SEMANTIC_MODEL_CALL_BUDGET_EXCEEDED"
  | "SEMANTIC_OUTPUT_TOKEN_BUDGET_EXCEEDED"
  | "SEMANTIC_NODE_DEADLINE_EXCEEDED"
  | "SEMANTIC_INVOCATION_FAILED";

export class SemanticInvocationRuntimeError extends Error {
  constructor(
    readonly code: SemanticInvocationRuntimeFailureCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "SemanticInvocationRuntimeError";
  }
}

export interface SemanticInvocationClient {
  readonly modelFamily: string;
  invoke<T>(request: ModelGenerateRequest<T>): Promise<ModelGenerateResponse<T>>;
}

export interface SemanticInvocationRuntime {
  readonly scope: SemanticInvocationScope;
  bind(budget: SemanticInvocationBudget): SemanticInvocationClient;
  snapshot(): readonly SemanticInvocationTrace[];
}

type RuntimeOptions = {
  scope: SemanticInvocationScope;
  provider: ModelProvider;
};

function requestTrace<T>(
  request: ModelGenerateRequest<T>,
  budget: SemanticInvocationBudget,
): SemanticInvocationTrace["request"] {
  return {
    promptVersion: request.promptVersion,
    modelSnapshot: request.modelSnapshot,
    policyVersion: budget.policyVersion,
    maximumOutputTokens: request.maximumOutputTokens,
    timeoutMs: request.timeoutMs,
    ...(request.artifactBatch ? { artifactBatch: structuredClone(request.artifactBatch) } : {}),
  };
}

function errorTrace(error: unknown): NonNullable<SemanticInvocationTrace["error"]> {
  if (error instanceof SemanticInvocationRuntimeError || error instanceof ModelProviderError) {
    return {
      code: error.code,
      message: error.message,
      ...(error.details ? { details: structuredClone(error.details) } : {}),
    };
  }
  return {
    code: "SEMANTIC_INVOCATION_FAILED",
    message: error instanceof Error ? error.message : String(error),
  };
}

export class ScopedSemanticInvocationRuntime implements SemanticInvocationRuntime {
  readonly scope: SemanticInvocationScope;
  readonly #provider: ModelProvider;
  readonly #traces: SemanticInvocationTrace[] = [];
  #sequence = 0;

  constructor(options: RuntimeOptions) {
    this.scope = structuredClone(options.scope);
    this.#provider = options.provider;
  }

  bind(budget: SemanticInvocationBudget): SemanticInvocationClient {
    let modelCalls = 0;
    let activeCalls = 0;
    const deadline = Date.now() + budget.maximumNodeDurationMs;
    const deadlineError = (): SemanticInvocationRuntimeError => new SemanticInvocationRuntimeError(
      "SEMANTIC_NODE_DEADLINE_EXCEEDED",
      "Semantic invocation exceeded the bound node deadline.",
      { maximumNodeDurationMs: budget.maximumNodeDurationMs },
    );
    const remainingMs = (): number => Math.floor(deadline - Date.now());
    type Waiter = { resolve: () => void; reject: (error: Error) => void; timeout: ReturnType<typeof setTimeout> };
    const waiters: Waiter[] = [];
    const acquire = async (): Promise<void> => {
      if (activeCalls < budget.maximumConcurrentModelCalls) {
        activeCalls += 1;
        return;
      }
      const remaining = remainingMs();
      if (remaining <= 0) throw deadlineError();
      await new Promise<void>((resolve, reject) => {
        const waiter: Waiter = {
          resolve,
          reject,
          timeout: setTimeout(() => {
            const index = waiters.indexOf(waiter);
            if (index >= 0) waiters.splice(index, 1);
            reject(deadlineError());
          }, remaining),
        };
        waiters.push(waiter);
      });
    };
    const release = (): void => {
      const next = waiters.shift();
      if (next) {
        clearTimeout(next.timeout);
        next.resolve();
      }
      else activeCalls -= 1;
    };
    return {
      modelFamily: this.#provider.modelFamily,
      invoke: async <T>(request: ModelGenerateRequest<T>) => {
        const sequence = ++this.#sequence;
        try {
          if (request.modelSnapshot !== budget.modelSnapshot) {
            throw new SemanticInvocationRuntimeError(
              "SEMANTIC_MODEL_MISMATCH",
              "Semantic invocation request model does not match the bound model snapshot.",
              { expected: budget.modelSnapshot, actual: request.modelSnapshot },
            );
          }
          if (request.maximumOutputTokens > budget.maximumOutputTokensPerCall) {
            throw new SemanticInvocationRuntimeError(
              "SEMANTIC_OUTPUT_TOKEN_BUDGET_EXCEEDED",
              "Semantic invocation output token request exceeds the per-call budget.",
              { maximum: budget.maximumOutputTokensPerCall, requested: request.maximumOutputTokens },
            );
          }
          if (remainingMs() <= 0) throw deadlineError();
          if (modelCalls >= budget.maximumModelCalls) {
            throw new SemanticInvocationRuntimeError(
              "SEMANTIC_MODEL_CALL_BUDGET_EXCEEDED",
              "Semantic invocation exceeded the bound model-call budget.",
              { maximum: budget.maximumModelCalls, requestedCall: modelCalls + 1 },
            );
          }
          modelCalls += 1;
          await acquire();
          const remaining = remainingMs();
          if (remaining <= 0) {
            release();
            throw deadlineError();
          }
          const effectiveRequest = {
            ...request,
            timeoutMs: Math.min(request.timeoutMs, remaining),
          };
          let operation: Promise<ModelGenerateResponse<T>>;
          try {
            operation = Promise.resolve(this.#provider.generate(effectiveRequest));
          } catch (error) {
            release();
            throw error;
          }
          operation.then(release, release);
          let timeout: ReturnType<typeof setTimeout> | undefined;
          const deadlinePromise = new Promise<never>((_, reject) => {
            timeout = setTimeout(() => reject(deadlineError()), remaining);
          });
          let response: ModelGenerateResponse<T>;
          try {
            response = await Promise.race([operation, deadlinePromise]);
          } finally {
            if (timeout) clearTimeout(timeout);
          }
          if (
            response.modelSnapshot !== budget.modelSnapshot
            || response.modelFamily !== this.#provider.modelFamily
          ) {
            throw new SemanticInvocationRuntimeError(
              "SEMANTIC_MODEL_MISMATCH",
              "Semantic invocation response model identity does not match the bound provider and model.",
              {
                expectedModelFamily: this.#provider.modelFamily,
                actualModelFamily: response.modelFamily,
                expectedModelSnapshot: budget.modelSnapshot,
                actualModelSnapshot: response.modelSnapshot,
              },
            );
          }
          this.#traces.push({
            sequence,
            status: "success",
            scope: structuredClone(this.scope),
            request: requestTrace(request, budget),
            response: {
              rawOutput: structuredClone(response.rawOutput),
              parsedOutput: structuredClone(response.output),
              modelFamily: response.modelFamily,
              modelSnapshot: response.modelSnapshot,
              providerRequestId: response.providerRequestId,
              tokenUsage: { ...response.tokenUsage },
              durationMs: response.durationMs,
            },
          });
          return response;
        } catch (error) {
          this.#traces.push({
            sequence,
            status: "failed",
            scope: structuredClone(this.scope),
            request: requestTrace(request, budget),
            error: errorTrace(error),
          });
          throw error;
        }
      },
    };
  }

  snapshot(): readonly SemanticInvocationTrace[] {
    return structuredClone(this.#traces).sort((left, right) => left.sequence - right.sequence);
  }
}
