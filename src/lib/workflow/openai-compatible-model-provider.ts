import { z } from "zod";
import {
  ModelProviderError,
  type ModelGenerateRequest,
  type ModelGenerateResponse,
  type ModelProvider,
  type ModelTextStreamEvent,
  type ModelTextStreamRequest,
  type ModelTokenUsage,
} from "@/lib/workflow/model-provider-contracts";
import { recordLocalFeedback } from "@/lib/workflow/feedback-recorder";

const providerConfigSchema = z.object({
  endpoint: z.string().url(),
  apiKey: z.string().min(1),
  model: z.string().min(1),
  modelFamily: z.string().min(1),
  jsonMode: z.boolean(),
  toolMode: z.boolean(),
  tokenLimitParameter: z.enum(["max_tokens", "max_completion_tokens"]),
  reasoningSplit: z.boolean(),
}).strict().superRefine((config, context) => {
  const url = new URL(config.endpoint);
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "::1";
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    context.addIssue({
      code: "custom",
      path: ["endpoint"],
      message: "The model endpoint must use HTTPS, except for a localhost test server.",
    });
  }
  if (config.jsonMode && config.toolMode) {
    context.addIssue({
      code: "custom",
      path: ["toolMode"],
      message: "Native JSON mode and tool mode are mutually exclusive.",
    });
  }
});

const responseEnvelopeSchema = z.object({
  id: z.string().min(1),
  model: z.string().min(1).optional(),
  choices: z.array(z.object({
    finish_reason: z.string().nullable().optional(),
    message: z.object({
      content: z.string().nullable().optional(),
      reasoning_content: z.string().nullable().optional(),
      tool_calls: z.array(z.object({
        type: z.literal("function"),
        function: z.object({
          name: z.string().min(1),
          arguments: z.string(),
        }).passthrough(),
      }).passthrough()).optional(),
    }).passthrough(),
  }).passthrough()).min(1),
  usage: z.object({
    prompt_tokens: z.number().int().nonnegative(),
    completion_tokens: z.number().int().nonnegative(),
  }).passthrough(),
}).passthrough();

export type OpenAICompatibleModelProviderConfig = z.infer<typeof providerConfigSchema>;

export class OpenAICompatibleModelProvider implements ModelProvider {
  readonly modelFamily: string;
  readonly #config: OpenAICompatibleModelProviderConfig;
  readonly #fetch: typeof fetch;

  constructor(config: OpenAICompatibleModelProviderConfig, fetchImpl: typeof fetch = fetch) {
    const parsed = providerConfigSchema.safeParse(config);
    if (!parsed.success) {
      throw new ModelProviderError(
        "MODEL_CONFIGURATION_INVALID",
        "The OpenAI-compatible model provider configuration is invalid.",
        { issues: parsed.error.issues },
      );
    }
    this.#config = parsed.data;
    this.modelFamily = parsed.data.modelFamily;
    this.#fetch = fetchImpl;
  }

  async generate<T>(request: ModelGenerateRequest<T>): Promise<ModelGenerateResponse<T>> {
    if (request.modelSnapshot !== this.#config.model) {
      throw new ModelProviderError(
        "MODEL_POLICY_DISABLED",
        `Requested model ${request.modelSnapshot} does not match the configured pinned model.`,
        { requestedModel: request.modelSnapshot, configuredModel: this.#config.model },
      );
    }

    if (request.signal?.aborted) {
      throw new ModelProviderError("MODEL_CANCELLED", "Model request was cancelled.");
    }

    const controller = new AbortController();
    let externalAborted = false;
    let timedOut = false;
    const onExternalAbort = () => {
      externalAborted = true;
      controller.abort();
    };
    request.signal?.addEventListener("abort", onExternalAbort, { once: true });
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, request.timeoutMs);
    const startedAt = performance.now();
    const structuredTool = this.#config.toolMode ? {
      type: "function" as const,
      function: {
        name: "submit_structured_result",
        description: "Submit the final structured result exactly once with no prose response.",
        parameters: z.toJSONSchema(request.outputSchema, {
          io: "input",
          target: "draft-07",
          unrepresentable: "any",
        }),
      },
    } : undefined;
    let response: Response;
    try {
      response = await this.#fetch(this.#config.endpoint, {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.#config.apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: this.#config.model,
          messages: structuredTool
            ? [
              ...request.messages,
              {
                role: "system",
                content: "Call submit_structured_result exactly once for the final answer. Do not return the result as text.",
              },
            ]
            : request.messages,
          temperature: 0,
          ...(request.maximumOutputTokens > 0
            ? { [this.#config.tokenLimitParameter]: request.maximumOutputTokens }
            : {}),
          ...(request.reasoningEffort !== undefined ? { reasoning_effort: request.reasoningEffort } : {}),
          ...(request.thinking !== undefined ? { thinking: request.thinking } : {}),
          ...(this.#config.reasoningSplit ? { reasoning_split: true } : {}),
          ...(this.#config.jsonMode ? { response_format: { type: "json_object" } } : {}),
          ...(structuredTool ? { tools: [structuredTool], tool_choice: "auto" } : {}),
        }),
        signal: controller.signal,
      });
    } catch (error) {
      const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
      if (externalAborted || request.signal?.aborted) {
        recordLocalFeedback(
          "llm-calls",
          `${request.promptVersion}-cancelled`,
          {
            status: "error",
            errorCode: "MODEL_CANCELLED",
            promptVersion: request.promptVersion,
            modelSnapshot: request.modelSnapshot,
            durationMs,
            messages: request.messages,
          },
          { status: "error", errorCode: "MODEL_CANCELLED", durationMs },
        );
        throw new ModelProviderError("MODEL_CANCELLED", "Model request was cancelled by caller.");
      }
      if (timedOut || controller.signal.aborted) {
        recordLocalFeedback(
          "llm-calls",
          `${request.promptVersion}-timeout`,
          {
            status: "error",
            errorCode: "MODEL_TIMEOUT",
            promptVersion: request.promptVersion,
            modelSnapshot: request.modelSnapshot,
            durationMs,
            timeoutMs: request.timeoutMs,
            messages: request.messages,
          },
          { status: "error", errorCode: "MODEL_TIMEOUT", durationMs },
        );
        throw new ModelProviderError("MODEL_TIMEOUT", `Model request exceeded ${request.timeoutMs}ms.`);
      }
      recordLocalFeedback(
        "llm-calls",
        `${request.promptVersion}-unavailable`,
        {
          status: "error",
          errorCode: "MODEL_PROVIDER_UNAVAILABLE",
          promptVersion: request.promptVersion,
          modelSnapshot: request.modelSnapshot,
          durationMs,
          cause: error instanceof Error ? error.message : String(error),
        },
        { status: "error", errorCode: "MODEL_PROVIDER_UNAVAILABLE", durationMs },
      );
      throw new ModelProviderError("MODEL_PROVIDER_UNAVAILABLE", "The configured model endpoint is unavailable.", {
        cause: error instanceof Error ? error.message : String(error),
      });
    } finally {
      clearTimeout(timeout);
      request.signal?.removeEventListener("abort", onExternalAbort);
    }

    if (!response.ok) {
      const code = response.status === 401 || response.status === 403
        ? "MODEL_AUTH_FAILED"
        : "MODEL_HTTP_FAILED";
      throw new ModelProviderError(code, `Model endpoint returned HTTP ${response.status}.`, {
        status: response.status,
        providerRequestId: response.headers.get("x-request-id") ?? undefined,
      });
    }

    let envelopeInput: unknown;
    try {
      envelopeInput = await response.json();
    } catch (error) {
      throw new ModelProviderError("MODEL_RESPONSE_INVALID", "Model endpoint returned a non-JSON response envelope.", {
        cause: error instanceof Error ? error.message : String(error),
      });
    }
    const envelope = responseEnvelopeSchema.safeParse(envelopeInput);
    if (!envelope.success) {
      throw new ModelProviderError("MODEL_RESPONSE_INVALID", "Model endpoint response metadata is incomplete.", {
        issues: envelope.error.issues,
      });
    }

    const choice = envelope.data.choices[0];
    const message = choice.message;
    let serialized: string;
    if (structuredTool) {
      const toolCalls = message.tool_calls ?? [];
      if (toolCalls.length !== 1 || toolCalls[0].function.name !== structuredTool.function.name) {
        throw new ModelProviderError("MODEL_RESPONSE_INVALID", "Model did not return exactly one structured result tool call.", {
          providerRequestId: envelope.data.id,
          finishReason: choice.finish_reason ?? undefined,
          toolCallCount: toolCalls.length,
        });
      }
      serialized = toolCalls[0].function.arguments;
    } else if (typeof message.content === "string") {
      serialized = message.content;
    } else {
      throw new ModelProviderError("MODEL_RESPONSE_INVALID", "Model response has no text content.", {
        providerRequestId: envelope.data.id,
        finishReason: choice.finish_reason ?? undefined,
      });
    }
    let decoded: unknown;
    const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
    try {
      decoded = JSON.parse(serialized);
    } catch (error) {
      const reasonSuffix = choice.finish_reason === "length"
        ? " (truncated at max_tokens; thinking tokens may have exhausted the budget)"
        : "";
      recordLocalFeedback(
        "llm-calls",
        `${request.promptVersion}-json-invalid`,
        {
          status: "error",
          errorCode: "MODEL_JSON_INVALID",
          promptVersion: request.promptVersion,
          modelSnapshot: envelope.data.model ?? this.#config.model,
          providerRequestId: envelope.data.id,
          finishReason: choice.finish_reason ?? null,
          durationMs,
          usage: envelope.data.usage,
          reasoningContent: typeof message.reasoning_content === "string" ? message.reasoning_content : null,
          rawContent: serialized,
          messages: request.messages,
          cause: error instanceof Error ? error.message : String(error),
        },
        {
          status: "error",
          errorCode: "MODEL_JSON_INVALID",
          finishReason: choice.finish_reason ?? null,
          durationMs,
          inputTokens: envelope.data.usage.prompt_tokens,
          outputTokens: envelope.data.usage.completion_tokens,
        },
      );
      throw new ModelProviderError("MODEL_JSON_INVALID", `Model content is not strict JSON${reasonSuffix}.`, {
        cause: error instanceof Error ? error.message : String(error),
        providerRequestId: envelope.data.id,
        finishReason: choice.finish_reason ?? undefined,
        reasoningLength: typeof message.reasoning_content === "string" ? message.reasoning_content.length : 0,
        promptTokens: envelope.data.usage.prompt_tokens,
        completionTokens: envelope.data.usage.completion_tokens,
        rawContent: serialized,
      });
    }
    const output = request.outputSchema.safeParse(decoded);
    if (!output.success) {
      recordLocalFeedback(
        "llm-calls",
        `${request.promptVersion}-schema-invalid`,
        {
          status: "error",
          errorCode: "MODEL_SCHEMA_INVALID",
          promptVersion: request.promptVersion,
          modelSnapshot: envelope.data.model ?? this.#config.model,
          providerRequestId: envelope.data.id,
          finishReason: choice.finish_reason ?? null,
          durationMs,
          usage: envelope.data.usage,
          reasoningContent: typeof message.reasoning_content === "string" ? message.reasoning_content : null,
          rawOutput: decoded,
          issues: output.error.issues,
          messages: request.messages,
        },
        {
          status: "error",
          errorCode: "MODEL_SCHEMA_INVALID",
          durationMs,
          inputTokens: envelope.data.usage.prompt_tokens,
          outputTokens: envelope.data.usage.completion_tokens,
          issueCount: output.error.issues.length,
        },
      );
      throw new ModelProviderError("MODEL_SCHEMA_INVALID", "Model content failed local schema validation.", {
        issues: output.error.issues,
        providerRequestId: envelope.data.id,
        promptTokens: envelope.data.usage.prompt_tokens,
        completionTokens: envelope.data.usage.completion_tokens,
        rawContent: serialized,
      });
    }

    const rawUsage = envelope.data.usage as {
      prompt_tokens: number;
      completion_tokens: number;
      prompt_tokens_details?: { cached_tokens?: number };
      completion_tokens_details?: { reasoning_tokens?: number };
      prompt_cache_hit_tokens?: number;
    };
    const cachedInput =
      typeof rawUsage.prompt_tokens_details?.cached_tokens === "number"
        ? rawUsage.prompt_tokens_details.cached_tokens
        : typeof rawUsage.prompt_cache_hit_tokens === "number"
          ? rawUsage.prompt_cache_hit_tokens
          : undefined;
    const reasoning =
      typeof rawUsage.completion_tokens_details?.reasoning_tokens === "number"
        ? rawUsage.completion_tokens_details.reasoning_tokens
        : undefined;

    const tokenUsage = {
      input: envelope.data.usage.prompt_tokens,
      output: envelope.data.usage.completion_tokens,
      ...(reasoning !== undefined ? { reasoning } : {}),
      ...(cachedInput !== undefined ? { cachedInput } : {}),
    };

    recordLocalFeedback(
      "llm-calls",
      `${request.promptVersion}-ok`,
      {
        status: "success",
        promptVersion: request.promptVersion,
        modelFamily: this.modelFamily,
        modelSnapshot: envelope.data.model ?? this.#config.model,
        providerRequestId: envelope.data.id,
        finishReason: choice.finish_reason ?? null,
        durationMs,
        tokenUsage,
        reasoningContent: typeof message.reasoning_content === "string" ? message.reasoning_content : null,
        output: output.data,
        messages: request.messages,
      },
      {
        status: "success",
        model: envelope.data.model ?? this.#config.model,
        durationMs,
        ...tokenUsage,
      },
    );

    return {
      output: output.data,
      rawOutput: structuredClone(decoded),
      modelFamily: this.modelFamily,
      modelSnapshot: envelope.data.model ?? this.#config.model,
      promptVersion: request.promptVersion,
      providerRequestId: envelope.data.id,
      tokenUsage,
      durationMs,
    };
  }

  async *generateTextStream(
    request: ModelTextStreamRequest,
  ): AsyncIterable<ModelTextStreamEvent> {
    if (request.modelSnapshot !== this.#config.model) {
      throw new ModelProviderError(
        "MODEL_POLICY_DISABLED",
        `Requested model ${request.modelSnapshot} does not match the configured pinned model.`,
        { requestedModel: request.modelSnapshot, configuredModel: this.#config.model },
      );
    }

    if (request.signal?.aborted) {
      throw new ModelProviderError("MODEL_CANCELLED", "Model request was cancelled.");
    }

    const controller = new AbortController();
    let externalAborted = false;
    let timedOut = false;
    const onExternalAbort = () => {
      externalAborted = true;
      controller.abort();
    };
    request.signal?.addEventListener("abort", onExternalAbort, { once: true });
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, request.timeoutMs);
    const startedAt = performance.now();

    let response: Response;
    try {
      response = await this.#fetch(this.#config.endpoint, {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.#config.apiKey}`,
          "content-type": "application/json",
          accept: "text/event-stream",
        },
        body: JSON.stringify({
          model: this.#config.model,
          messages: request.messages,
          temperature: request.temperature ?? 0.3,
          stream: true,
          stream_options: { include_usage: true },
          ...(request.maximumOutputTokens > 0
            ? { [this.#config.tokenLimitParameter]: request.maximumOutputTokens }
            : {}),
          ...(request.reasoningEffort !== undefined ? { reasoning_effort: request.reasoningEffort } : {}),
          ...(request.thinking !== undefined ? { thinking: request.thinking } : {}),
          ...(this.#config.reasoningSplit ? { reasoning_split: true } : {}),
        }),
        signal: controller.signal,
      });
    } catch (error) {
      clearTimeout(timeout);
      request.signal?.removeEventListener("abort", onExternalAbort);
      const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
      if (externalAborted || request.signal?.aborted) {
        throw new ModelProviderError("MODEL_CANCELLED", "Model stream request was cancelled by caller.");
      }
      if (timedOut || controller.signal.aborted) {
        throw new ModelProviderError("MODEL_TIMEOUT", `Model stream request exceeded ${request.timeoutMs}ms.`);
      }
      recordLocalFeedback(
        "llm-calls",
        `${request.promptVersion}-stream-unavailable`,
        {
          status: "error",
          errorCode: "MODEL_PROVIDER_UNAVAILABLE",
          promptVersion: request.promptVersion,
          modelSnapshot: request.modelSnapshot,
          durationMs,
          cause: error instanceof Error ? error.message : String(error),
        },
        { status: "error", errorCode: "MODEL_PROVIDER_UNAVAILABLE", durationMs },
      );
      throw new ModelProviderError("MODEL_PROVIDER_UNAVAILABLE", "The configured model endpoint is unavailable.", {
        cause: error instanceof Error ? error.message : String(error),
      });
    }

    if (!response.ok) {
      clearTimeout(timeout);
      request.signal?.removeEventListener("abort", onExternalAbort);
      const code = response.status === 401 || response.status === 403
        ? "MODEL_AUTH_FAILED"
        : "MODEL_HTTP_FAILED";
      throw new ModelProviderError(code, `Model endpoint returned HTTP ${response.status}.`, {
        status: response.status,
        providerRequestId: response.headers.get("x-request-id") ?? undefined,
      });
    }

    if (!response.body) {
      clearTimeout(timeout);
      request.signal?.removeEventListener("abort", onExternalAbort);
      throw new ModelProviderError("MODEL_RESPONSE_INVALID", "Model stream response has no readable body.");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let fullText = "";
    let fullReasoning = "";
    let providerRequestId = response.headers.get("x-request-id") ?? `stream-${Date.now().toString(36)}`;
    let resolvedModel = this.#config.model;
    let finishReason: string | null = null;
    let ttftMs: number | null = null;
    let tokenUsage: ModelTokenUsage = { input: 0, output: 0 };

    const processSseLine = (rawLine: string): ModelTextStreamEvent[] => {
      const line = rawLine.trim();
      if (!line || line.startsWith(":") || !line.startsWith("data:")) return [];
      const payloadStr = line.slice(5).trim();
      if (!payloadStr || payloadStr === "[DONE]") return [];
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(payloadStr) as Record<string, unknown>;
      } catch {
        return [];
      }
      if (typeof parsed.id === "string" && parsed.id.length > 0) {
        providerRequestId = parsed.id;
      }
      if (typeof parsed.model === "string" && parsed.model.length > 0) {
        resolvedModel = parsed.model;
      }

      const rawUsage = parsed.usage as
        | {
            prompt_tokens?: number;
            completion_tokens?: number;
            prompt_tokens_details?: { cached_tokens?: number };
            completion_tokens_details?: { reasoning_tokens?: number };
            prompt_cache_hit_tokens?: number;
          }
        | null
        | undefined;
      if (
        rawUsage &&
        typeof rawUsage.prompt_tokens === "number" &&
        typeof rawUsage.completion_tokens === "number"
      ) {
        const cachedInput =
          typeof rawUsage.prompt_tokens_details?.cached_tokens === "number"
            ? rawUsage.prompt_tokens_details.cached_tokens
            : typeof rawUsage.prompt_cache_hit_tokens === "number"
              ? rawUsage.prompt_cache_hit_tokens
              : undefined;
        const reasoning =
          typeof rawUsage.completion_tokens_details?.reasoning_tokens === "number"
            ? rawUsage.completion_tokens_details.reasoning_tokens
            : undefined;
        tokenUsage = {
          input: rawUsage.prompt_tokens,
          output: rawUsage.completion_tokens,
          ...(reasoning !== undefined ? { reasoning } : {}),
          ...(cachedInput !== undefined ? { cachedInput } : {}),
        };
      }

      const emitted: ModelTextStreamEvent[] = [];
      const choices = Array.isArray(parsed.choices) ? parsed.choices : [];
      const choice = choices[0] as
        | {
            finish_reason?: string | null;
            delta?: { content?: string | null; reasoning_content?: string | null };
          }
        | undefined;
      if (choice?.finish_reason) {
        finishReason = choice.finish_reason;
      }
      const reasoningPiece = choice?.delta?.reasoning_content;
      if (typeof reasoningPiece === "string" && reasoningPiece.length > 0) {
        fullReasoning += reasoningPiece;
        emitted.push({ type: "reasoning-delta", text: reasoningPiece });
      }
      const contentPiece = choice?.delta?.content;
      if (typeof contentPiece === "string" && contentPiece.length > 0) {
        if (ttftMs === null) {
          ttftMs = Math.max(0, Math.round(performance.now() - startedAt));
        }
        fullText += contentPiece;
        emitted.push({ type: "delta", text: contentPiece });
      }
      return emitted;
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          for (const ev of processSseLine(line)) {
            yield ev;
          }
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) {
        for (const line of buffer.split(/\r?\n/)) {
          for (const ev of processSseLine(line)) {
            yield ev;
          }
        }
      }
    } catch (error) {
      if (externalAborted || request.signal?.aborted) {
        throw new ModelProviderError("MODEL_CANCELLED", "Model stream was cancelled by caller.");
      }
      if (timedOut || controller.signal.aborted) {
        throw new ModelProviderError("MODEL_TIMEOUT", `Model stream exceeded ${request.timeoutMs}ms.`);
      }
      throw new ModelProviderError("MODEL_HTTP_FAILED", "Model stream read failed.", {
        cause: error instanceof Error ? error.message : String(error),
      });
    } finally {
      clearTimeout(timeout);
      request.signal?.removeEventListener("abort", onExternalAbort);
      try {
        reader.releaseLock();
      } catch {
        // Ignore lock release errors on already-closed readers.
      }
    }

    const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
    recordLocalFeedback(
      "llm-calls",
      `${request.promptVersion}-stream-ok`,
      {
        status: "success",
        stream: true,
        promptVersion: request.promptVersion,
        modelFamily: this.modelFamily,
        modelSnapshot: resolvedModel,
        providerRequestId,
        finishReason,
        durationMs,
        ttftMs,
        reasoningEffort: request.reasoningEffort ?? null,
        tokenUsage,
        reasoningContent: fullReasoning.length > 0 ? fullReasoning : null,
        outputText: fullText,
        messages: request.messages,
      },
      {
        status: "success",
        stream: true,
        model: resolvedModel,
        durationMs,
        ttftMs,
        reasoningEffort: request.reasoningEffort ?? null,
        ...tokenUsage,
      },
    );

    yield {
      type: "done",
      text: fullText,
      reasoningContent: fullReasoning.length > 0 ? fullReasoning : null,
      modelFamily: this.modelFamily,
      modelSnapshot: resolvedModel,
      promptVersion: request.promptVersion,
      providerRequestId,
      finishReason,
      tokenUsage,
      durationMs,
      ttftMs,
    };
  }
}
