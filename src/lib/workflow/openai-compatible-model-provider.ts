import { z } from "zod";
import {
  ModelProviderError,
  type ModelGenerateRequest,
  type ModelGenerateResponse,
  type ModelProvider,
} from "@/lib/workflow/model-provider-contracts";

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

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), request.timeoutMs);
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
          [this.#config.tokenLimitParameter]: request.maximumOutputTokens,
          ...(this.#config.reasoningSplit ? { reasoning_split: true } : {}),
          ...(this.#config.jsonMode ? { response_format: { type: "json_object" } } : {}),
          ...(structuredTool ? { tools: [structuredTool], tool_choice: "auto" } : {}),
        }),
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted) {
        throw new ModelProviderError("MODEL_TIMEOUT", `Model request exceeded ${request.timeoutMs}ms.`);
      }
      throw new ModelProviderError("MODEL_PROVIDER_UNAVAILABLE", "The configured model endpoint is unavailable.", {
        cause: error instanceof Error ? error.message : String(error),
      });
    } finally {
      clearTimeout(timeout);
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
    try {
      decoded = JSON.parse(serialized);
    } catch (error) {
      const reasonSuffix = choice.finish_reason === "length"
        ? " (truncated at max_tokens; thinking tokens may have exhausted the budget)"
        : "";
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
      throw new ModelProviderError("MODEL_SCHEMA_INVALID", "Model content failed local schema validation.", {
        issues: output.error.issues,
        providerRequestId: envelope.data.id,
        promptTokens: envelope.data.usage.prompt_tokens,
        completionTokens: envelope.data.usage.completion_tokens,
        rawContent: serialized,
      });
    }

    return {
      output: output.data,
      rawOutput: structuredClone(decoded),
      modelFamily: this.modelFamily,
      modelSnapshot: envelope.data.model ?? this.#config.model,
      promptVersion: request.promptVersion,
      providerRequestId: envelope.data.id,
      tokenUsage: {
        input: envelope.data.usage.prompt_tokens,
        output: envelope.data.usage.completion_tokens,
      },
      durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
    };
  }
}
