import { z } from "zod";
import { ModelProviderError, type ModelProvider } from "@/lib/workflow/model-provider-contracts";
import { OpenAICompatibleModelProvider } from "@/lib/workflow/openai-compatible-model-provider";
import { createSemanticArtifactHash } from "@/lib/workflow/semantic-cache";

const enabledProviderEnvironmentSchema = z.object({
  POX_LLM_ENABLED: z.literal("1"),
  POX_LLM_PROVIDER: z.literal("openai-compatible"),
  POX_LLM_CHAT_COMPLETIONS_URL: z.string().min(1),
  POX_LLM_API_KEY: z.string().min(1),
  POX_LLM_MODEL: z.string().min(1),
  POX_LLM_MODEL_FAMILY: z.string().min(1),
  POX_LLM_JSON_MODE: z.enum(["0", "1"]).default("1"),
  POX_LLM_TOOL_MODE: z.enum(["0", "1"]).default("0"),
  POX_LLM_TOKEN_LIMIT_PARAMETER: z.enum(["max_tokens", "max_completion_tokens"]).default("max_tokens"),
  POX_LLM_REASONING_SPLIT: z.enum(["0", "1"]).default("0"),
}).passthrough();

export type ModelProviderReadiness = {
  enabled: boolean;
  ready: boolean;
  provider?: string;
  endpointHost?: string;
  model?: string;
  modelFamily?: string;
  configuration?: {
    jsonMode: boolean;
    toolMode: boolean;
    tokenLimitParameter: "max_tokens" | "max_completion_tokens";
    reasoningSplit: boolean;
  };
  configurationHash?: string;
  reason?: string;
};

export type ModelProviderEnvironment = Record<string, string | undefined>;

export function inspectModelProviderEnvironment(
  environment: ModelProviderEnvironment = process.env,
): ModelProviderReadiness {
  if (environment.POX_LLM_ENABLED !== "1") {
    return { enabled: false, ready: false, reason: "POX_LLM_ENABLED is not 1." };
  }
  const parsed = enabledProviderEnvironmentSchema.safeParse(environment);
  if (!parsed.success) {
    return {
      enabled: true,
      ready: false,
      reason: parsed.error.issues.map((issue) => issue.path.join(".")).filter(Boolean).join(", "),
    };
  }
  let endpoint: URL;
  try {
    endpoint = new URL(parsed.data.POX_LLM_CHAT_COMPLETIONS_URL);
  } catch {
    return { enabled: true, ready: false, reason: "POX_LLM_CHAT_COMPLETIONS_URL is invalid." };
  }
  const local = endpoint.hostname === "localhost"
    || endpoint.hostname === "127.0.0.1"
    || endpoint.hostname === "::1";
  if (endpoint.protocol !== "https:" && !(local && endpoint.protocol === "http:")) {
    return { enabled: true, ready: false, reason: "The model endpoint must use HTTPS." };
  }
  const configuration = {
    jsonMode: parsed.data.POX_LLM_JSON_MODE === "1",
    toolMode: parsed.data.POX_LLM_TOOL_MODE === "1",
    tokenLimitParameter: parsed.data.POX_LLM_TOKEN_LIMIT_PARAMETER,
    reasoningSplit: parsed.data.POX_LLM_REASONING_SPLIT === "1",
  };
  const safeIdentity = {
    provider: parsed.data.POX_LLM_PROVIDER,
    endpoint: `${endpoint.protocol}//${endpoint.host}${endpoint.pathname}`,
    model: parsed.data.POX_LLM_MODEL,
    modelFamily: parsed.data.POX_LLM_MODEL_FAMILY,
    configuration,
  };
  return {
    enabled: true,
    ready: true,
    provider: parsed.data.POX_LLM_PROVIDER,
    endpointHost: endpoint.host,
    model: parsed.data.POX_LLM_MODEL,
    modelFamily: parsed.data.POX_LLM_MODEL_FAMILY,
    configuration,
    configurationHash: createSemanticArtifactHash(safeIdentity),
  };
}

export function createConfiguredModelProvider(
  environment: ModelProviderEnvironment = process.env,
  fetchImpl: typeof fetch = fetch,
): ModelProvider | undefined {
  if (environment.POX_LLM_ENABLED !== "1") return undefined;
  const parsed = enabledProviderEnvironmentSchema.safeParse(environment);
  if (!parsed.success) {
    throw new ModelProviderError(
      "MODEL_CONFIGURATION_INVALID",
      "The enabled model provider has missing or invalid environment variables.",
      { issues: parsed.error.issues },
    );
  }
  return new OpenAICompatibleModelProvider({
    endpoint: parsed.data.POX_LLM_CHAT_COMPLETIONS_URL,
    apiKey: parsed.data.POX_LLM_API_KEY,
    model: parsed.data.POX_LLM_MODEL,
    modelFamily: parsed.data.POX_LLM_MODEL_FAMILY,
    jsonMode: parsed.data.POX_LLM_JSON_MODE === "1",
    toolMode: parsed.data.POX_LLM_TOOL_MODE === "1",
    tokenLimitParameter: parsed.data.POX_LLM_TOKEN_LIMIT_PARAMETER,
    reasoningSplit: parsed.data.POX_LLM_REASONING_SPLIT === "1",
  }, fetchImpl);
}
