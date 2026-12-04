import { describe, expect, it } from "vitest";
import { ModelProviderError } from "@/lib/workflow/model-provider-contracts";
import {
  createConfiguredModelProvider,
  inspectModelProviderEnvironment,
} from "@/lib/workflow/model-provider-config";

const configuredEnvironment = {
  POX_LLM_ENABLED: "1",
  POX_LLM_PROVIDER: "openai-compatible",
  POX_LLM_CHAT_COMPLETIONS_URL: "https://models.example.test/v1/chat/completions",
  POX_LLM_API_KEY: "local-secret",
  POX_LLM_MODEL: "pinned-model-v1",
  POX_LLM_MODEL_FAMILY: "fixture-family",
  POX_LLM_JSON_MODE: "1",
  POX_LLM_TOKEN_LIMIT_PARAMETER: "max_tokens",
  POX_LLM_REASONING_SPLIT: "0",
};

describe("model provider environment", () => {
  it("keeps the provider disabled unless explicitly enabled", () => {
    expect(createConfiguredModelProvider({})).toBeUndefined();
    expect(inspectModelProviderEnvironment({})).toEqual({
      enabled: false,
      ready: false,
      reason: "POX_LLM_ENABLED is not 1.",
    });
  });

  it("reports readiness without returning or exposing the API key", () => {
    const readiness = inspectModelProviderEnvironment(configuredEnvironment);

    expect(readiness).toEqual({
      enabled: true,
      ready: true,
      provider: "openai-compatible",
      endpointHost: "models.example.test",
      model: "pinned-model-v1",
      modelFamily: "fixture-family",
      configuration: {
        jsonMode: true,
        toolMode: false,
        tokenLimitParameter: "max_tokens",
        reasoningSplit: false,
      },
      configurationHash: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(JSON.stringify(readiness)).not.toContain("local-secret");
    expect(inspectModelProviderEnvironment({
      ...configuredEnvironment,
      POX_LLM_API_KEY: "another-secret",
    }).configurationHash).toBe(readiness.configurationHash);
    expect(inspectModelProviderEnvironment({
      ...configuredEnvironment,
      POX_LLM_TOOL_MODE: "1",
      POX_LLM_JSON_MODE: "0",
    }).configurationHash).not.toBe(readiness.configurationHash);
    expect(createConfiguredModelProvider(configuredEnvironment)?.modelFamily).toBe("fixture-family");
  });

  it("fails fast when an enabled provider is incomplete", () => {
    const incomplete = { ...configuredEnvironment, POX_LLM_API_KEY: undefined };

    expect(inspectModelProviderEnvironment(incomplete)).toMatchObject({ enabled: true, ready: false });
    expect(() => createConfiguredModelProvider(incomplete)).toThrow(
      expect.objectContaining<Partial<ModelProviderError>>({ code: "MODEL_CONFIGURATION_INVALID" }),
    );
  });

  it("rejects plaintext non-local endpoints", () => {
    const insecure = {
      ...configuredEnvironment,
      POX_LLM_CHAT_COMPLETIONS_URL: "http://models.example.test/v1/chat/completions",
    };

    expect(inspectModelProviderEnvironment(insecure)).toMatchObject({ enabled: true, ready: false });
    expect(() => createConfiguredModelProvider(insecure)).toThrow(
      expect.objectContaining<Partial<ModelProviderError>>({ code: "MODEL_CONFIGURATION_INVALID" }),
    );
  });
});
