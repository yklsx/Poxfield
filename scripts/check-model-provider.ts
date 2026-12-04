import { z } from "zod";
import { ModelProviderError } from "../src/lib/workflow/model-provider-contracts";
import {
  createConfiguredModelProvider,
  inspectModelProviderEnvironment,
} from "../src/lib/workflow/model-provider-config";

async function main(): Promise<void> {
  const readiness = inspectModelProviderEnvironment();
  if (!readiness.ready || !readiness.model) {
    console.error(`LLM provider is not ready: ${readiness.reason ?? "unknown configuration error"}`);
    process.exitCode = 1;
    return;
  }
  const provider = createConfiguredModelProvider();
  if (!provider) {
    console.error("LLM provider is disabled.");
    process.exitCode = 1;
    return;
  }
  try {
    const result = await provider.generate({
      promptVersion: "provider-readiness-v1",
      modelSnapshot: readiness.model,
      messages: [
        {
          role: "system",
          content: "Return one strict JSON object matching the requested shape. Do not use Markdown fences.",
        },
        { role: "user", content: "Return exactly this semantic value: {\"status\":\"ok\"}." },
      ],
      outputSchema: z.object({ status: z.literal("ok") }).strict(),
      maximumOutputTokens: 512,
      timeoutMs: 30_000,
    });
    console.log(JSON.stringify({
      status: "ok",
      provider: readiness.provider,
      endpointHost: readiness.endpointHost,
      configuredModel: readiness.model,
      responseModel: result.modelSnapshot,
      modelFamily: result.modelFamily,
      providerRequestId: result.providerRequestId,
      tokenUsage: result.tokenUsage,
      durationMs: result.durationMs,
    }, null, 2));
  } catch (error) {
    if (error instanceof ModelProviderError) {
      console.error(`${error.code}: ${error.message}`);
      if (error.details) console.error(JSON.stringify(error.details, null, 2));
    } else {
      console.error(error instanceof Error ? error.message : String(error));
    }
    process.exitCode = 1;
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
