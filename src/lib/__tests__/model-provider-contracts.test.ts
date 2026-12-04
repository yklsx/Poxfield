import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  MockModelProvider,
  ModelProviderError,
} from "@/lib/workflow/model-provider-contracts";

const outputSchema = z.object({ role: z.literal("ramp") }).strict();

function request() {
  return {
    promptVersion: "s20-intrinsic-prompt-v1",
    modelSnapshot: "fixture-v1",
    messages: [
      { role: "system" as const, content: "Return structured card semantics." },
      { role: "user" as const, content: "Sol Ring" },
    ],
    outputSchema,
    maximumOutputTokens: 100,
    timeoutMs: 1_000,
  };
}

describe("typed model provider boundary", () => {
  it("locally parses one response and records immutable metadata", async () => {
    const provider = new MockModelProvider([{
      kind: "response",
      rawOutput: { role: "ramp" },
      providerRequestId: "fixture-request-1",
      tokenUsage: { input: 20, output: 4 },
      durationMs: 12,
    }], "fixture");

    await expect(provider.generate(request())).resolves.toEqual({
      output: { role: "ramp" },
      rawOutput: { role: "ramp" },
      modelFamily: "fixture",
      modelSnapshot: "fixture-v1",
      promptVersion: "s20-intrinsic-prompt-v1",
      providerRequestId: "fixture-request-1",
      tokenUsage: { input: 20, output: 4 },
      durationMs: 12,
    });
    expect(provider.callCount).toBe(1);
  });

  it("fails once on schema-invalid output without consuming a fallback", async () => {
    const provider = new MockModelProvider([
      { kind: "response", rawOutput: { role: "not-a-role" } },
      { kind: "response", rawOutput: { role: "ramp" } },
    ]);

    await expect(provider.generate(request())).rejects.toEqual(
      expect.objectContaining<Partial<ModelProviderError>>({ code: "MODEL_SCHEMA_INVALID" }),
    );
    expect(provider.callCount).toBe(1);
    expect(provider.remainingResponses).toBe(1);
  });

  it("maps malformed JSON to a typed failure without retry", async () => {
    const provider = new MockModelProvider([{ kind: "response", rawOutput: "{" }]);

    await expect(provider.generate(request())).rejects.toEqual(
      expect.objectContaining<Partial<ModelProviderError>>({ code: "MODEL_JSON_INVALID" }),
    );
    expect(provider.callCount).toBe(1);
  });

  it("propagates unavailable, timeout, and policy failures exactly once", async () => {
    for (const code of [
      "MODEL_PROVIDER_UNAVAILABLE",
      "MODEL_TIMEOUT",
      "MODEL_POLICY_DISABLED",
    ] as const) {
      const provider = new MockModelProvider([{ kind: "failure", code, message: code }]);

      await expect(provider.generate(request())).rejects.toEqual(
        expect.objectContaining<Partial<ModelProviderError>>({ code }),
      );
      expect(provider.callCount).toBe(1);
    }
  });
});
