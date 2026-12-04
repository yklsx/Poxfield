import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ModelProviderError } from "@/lib/workflow/model-provider-contracts";
import { OpenAICompatibleModelProvider } from "@/lib/workflow/openai-compatible-model-provider";

const outputSchema = z.object({ ok: z.literal(true) }).strict();

function request(overrides: Partial<{
  modelSnapshot: string;
  timeoutMs: number;
}> = {}) {
  return {
    promptVersion: "provider-check-v1",
    modelSnapshot: overrides.modelSnapshot ?? "pinned-model-v1",
    messages: [
      { role: "system" as const, content: "Return JSON." },
      { role: "user" as const, content: "Health check." },
    ],
    outputSchema,
    maximumOutputTokens: 64,
    timeoutMs: overrides.timeoutMs ?? 1_000,
  };
}

function provider(fetchImpl: typeof fetch) {
  return new OpenAICompatibleModelProvider({
    endpoint: "https://models.example.test/v1/chat/completions",
    apiKey: "test-secret",
    model: "pinned-model-v1",
    modelFamily: "fixture-family",
    jsonMode: true,
    toolMode: false,
    tokenLimitParameter: "max_tokens",
    reasoningSplit: false,
  }, fetchImpl);
}

describe("OpenAI-compatible model provider", () => {
  it("sends one pinned JSON-mode request and validates the response locally", async () => {
    let calls = 0;
    let authorization = "";
    let requestBody: Record<string, unknown> = {};
    const fetchImpl = (async (_input, init) => {
      calls += 1;
      authorization = new Headers(init?.headers).get("authorization") ?? "";
      requestBody = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({
        id: "provider-request-1",
        model: "pinned-model-v1",
        choices: [{ message: { content: JSON.stringify({ ok: true }) } }],
        usage: { prompt_tokens: 12, completion_tokens: 4 },
      }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;

    await expect(provider(fetchImpl).generate(request())).resolves.toMatchObject({
      output: { ok: true },
      rawOutput: { ok: true },
      modelFamily: "fixture-family",
      modelSnapshot: "pinned-model-v1",
      providerRequestId: "provider-request-1",
      tokenUsage: { input: 12, output: 4 },
    });
    expect(calls).toBe(1);
    expect(authorization).toBe("Bearer test-secret");
    expect(requestBody).toMatchObject({
      model: "pinned-model-v1",
      temperature: 0,
      max_tokens: 64,
      response_format: { type: "json_object" },
    });
  });

  it("keeps provider-specific token and reasoning parameters configurable", async () => {
    let requestBody: Record<string, unknown> = {};
    const fetchImpl = (async (_input, init) => {
      requestBody = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({
        id: "minimax-request-1",
        model: "MiniMax-M2.7",
        choices: [{ message: { content: JSON.stringify({ ok: true }) } }],
        usage: { prompt_tokens: 10, completion_tokens: 3 },
      }), { status: 200 });
    }) as typeof fetch;
    const minimax = new OpenAICompatibleModelProvider({
      endpoint: "https://api.minimaxi.com/v1/chat/completions",
      apiKey: "test-secret",
      model: "MiniMax-M2.7",
      modelFamily: "minimax-m2",
      jsonMode: false,
      toolMode: false,
      tokenLimitParameter: "max_completion_tokens",
      reasoningSplit: true,
    }, fetchImpl);

    await minimax.generate(request({ modelSnapshot: "MiniMax-M2.7" }));
    expect(requestBody).toMatchObject({
      max_completion_tokens: 64,
      reasoning_split: true,
    });
    expect(requestBody).not.toHaveProperty("max_tokens");
    expect(requestBody).not.toHaveProperty("response_format");
  });

  it("uses one schema-backed tool call when native JSON mode is unavailable", async () => {
    let requestBody: Record<string, unknown> = {};
    const fetchImpl = (async (_input, init) => {
      requestBody = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({
        id: "minimax-tool-request-1",
        model: "MiniMax-M2.7",
        choices: [{
          message: {
            content: null,
            tool_calls: [{
              id: "call-1",
              type: "function",
              function: {
                name: "submit_structured_result",
                arguments: JSON.stringify({ ok: true }),
              },
            }],
          },
        }],
        usage: { prompt_tokens: 14, completion_tokens: 5 },
      }), { status: 200 });
    }) as typeof fetch;
    const minimax = new OpenAICompatibleModelProvider({
      endpoint: "https://api.minimaxi.com/v1/chat/completions",
      apiKey: "test-secret",
      model: "MiniMax-M2.7",
      modelFamily: "minimax-m2",
      jsonMode: false,
      toolMode: true,
      tokenLimitParameter: "max_completion_tokens",
      reasoningSplit: true,
    }, fetchImpl);

    await expect(minimax.generate(request({ modelSnapshot: "MiniMax-M2.7" }))).resolves.toMatchObject({
      output: { ok: true },
      providerRequestId: "minimax-tool-request-1",
    });
    expect(requestBody).toMatchObject({
      tool_choice: "auto",
      tools: [{
        type: "function",
        function: {
          name: "submit_structured_result",
          parameters: {
            type: "object",
            properties: { ok: { type: "boolean", const: true } },
            required: ["ok"],
            additionalProperties: false,
          },
        },
      }],
    });
    expect(requestBody).not.toHaveProperty("response_format");
  });

  it("maps authentication failure without retrying or exposing the key", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response("unauthorized", { status: 401 });
    }) as typeof fetch;

    let caught: unknown;
    try {
      await provider(fetchImpl).generate(request());
    } catch (error) {
      caught = error;
    }
    expect(caught).toEqual(expect.objectContaining<Partial<ModelProviderError>>({
      code: "MODEL_AUTH_FAILED",
    }));
    expect(JSON.stringify(caught)).not.toContain("test-secret");
    expect(calls).toBe(1);
  });

  it("fails on malformed model JSON without repairing or retrying", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response(JSON.stringify({
        id: "provider-request-bad-json",
        choices: [{ message: { content: "```json\n{}\n```" } }],
        usage: { prompt_tokens: 2, completion_tokens: 2 },
      }), { status: 200 });
    }) as typeof fetch;

    await expect(provider(fetchImpl).generate(request())).rejects.toEqual(
      expect.objectContaining<Partial<ModelProviderError>>({
        code: "MODEL_JSON_INVALID",
        details: expect.objectContaining({ rawContent: "```json\n{}\n```" }),
      }),
    );
    expect(calls).toBe(1);
  });

  it("aborts a timed-out request exactly once", async () => {
    let calls = 0;
    const fetchImpl = ((_input: URL | RequestInfo, init?: RequestInit) => {
      calls += 1;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      });
    }) as typeof fetch;

    await expect(provider(fetchImpl).generate(request({ timeoutMs: 5 }))).rejects.toEqual(
      expect.objectContaining<Partial<ModelProviderError>>({ code: "MODEL_TIMEOUT" }),
    );
    expect(calls).toBe(1);
  });

  it("refuses a model that differs from the configured snapshot before calling the network", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response();
    }) as typeof fetch;

    await expect(provider(fetchImpl).generate(request({ modelSnapshot: "another-model" }))).rejects.toEqual(
      expect.objectContaining<Partial<ModelProviderError>>({ code: "MODEL_POLICY_DISABLED" }),
    );
    expect(calls).toBe(0);
  });
});
