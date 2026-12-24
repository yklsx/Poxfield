import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import {
  createConfiguredModelProvider,
  inspectModelProviderEnvironment,
} from "@/lib/workflow/model-provider-config";
import {
  ModelProviderError,
  type ModelReasoningEffort,
} from "@/lib/workflow/model-provider-contracts";
import { recordLocalFeedback } from "@/lib/workflow/feedback-recorder";
import { AnalysisDeckResolutionError } from "@/modules/deck-analysis/01-basic-analysis/analysis-deck-key-server";
import {
  assistantReasoningEffortSchema,
  type AssistantReasoningProfile,
} from "@/modules/assistant/contracts";
import { executeAssistantChatWorkflow } from "@/modules/assistant/chat-workflow";
import { AssistantPrivacyViolationError } from "@/modules/assistant/privacy-gate";
import { AssistantWorkflowError } from "@/modules/assistant/workflow";

function parseEnvReasoningEffort(raw: string | undefined): ModelReasoningEffort | undefined {
  if (!raw) return undefined;
  const parsed = assistantReasoningEffortSchema.safeParse(raw.trim().toLowerCase());
  return parsed.success ? parsed.data : undefined;
}

function readEnvReasoningProfile(): AssistantReasoningProfile | undefined {
  const chat = parseEnvReasoningEffort(process.env.POX_ASSISTANT_CHAT_REASONING);
  const searchPlan = parseEnvReasoningEffort(process.env.POX_ASSISTANT_SEARCH_REASONING);
  const proposal = parseEnvReasoningEffort(process.env.POX_ASSISTANT_PROPOSAL_REASONING);
  if (!chat && !searchPlan && !proposal) return undefined;
  return {
    ...(chat ? { chat } : {}),
    ...(searchPlan ? { searchPlan } : {}),
    ...(proposal ? { proposal } : {}),
  };
}

function mapErrorToPayload(error: unknown): {
  status: number;
  errorCode: string;
  error: string;
  details?: Record<string, unknown>;
} {
  if (error instanceof ZodError) {
    return {
      status: 400,
      errorCode: "SCHEMA_INVALID",
      error: error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "),
    };
  }
  if (error instanceof AssistantWorkflowError) {
    return {
      status: error.statusCode,
      errorCode: error.code,
      error: error.message,
      details: error.details,
    };
  }
  if (error instanceof AnalysisDeckResolutionError) {
    const status =
      error.code === "CARD_DATABASE_UNAVAILABLE" || error.code === "CARD_SCHEMA_UNSUPPORTED"
        ? 503
        : 422;
    return {
      status,
      errorCode: error.code,
      error: error.message,
      details: error.details,
    };
  }
  if (error instanceof AssistantPrivacyViolationError) {
    return {
      status: 500,
      errorCode: "PRIVACY_VIOLATION",
      error: "Assistant output blocked by privacy safety gate.",
    };
  }
  if (error instanceof ModelProviderError) {
    const status =
      error.code === "MODEL_CANCELLED"
        ? 499
        : error.code === "MODEL_TIMEOUT"
          ? 504
          : error.code === "MODEL_PROVIDER_UNAVAILABLE" || error.code === "MODEL_POLICY_DISABLED"
            ? 503
            : 502;
    return {
      status,
      errorCode: error.code,
      error: error.message,
    };
  }
  return {
    status: 500,
    errorCode: "ASSISTANT_FAILED",
    error: error instanceof Error ? error.message : "Assistant chat turn failed.",
  };
}

export async function POST(request: NextRequest) {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json(
      { errorCode: "INVALID_JSON", error: "Invalid JSON body." },
      { status: 400 },
    );
  }

  const readiness = inspectModelProviderEnvironment(process.env);
  let provider = undefined;
  if (readiness.enabled && readiness.ready) {
    try {
      provider = createConfiguredModelProvider(process.env);
    } catch (error) {
      if (error instanceof ModelProviderError) {
        return NextResponse.json(
          { errorCode: error.code, error: error.message },
          { status: 503, headers: { "Cache-Control": "no-store" } },
        );
      }
      throw error;
    }
  }

  const reasoningProfile = readEnvReasoningProfile();
  const wantsSse =
    request.headers.get("accept")?.includes("text/event-stream") ||
    request.nextUrl.searchParams.get("stream") === "1";

  if (!wantsSse) {
    try {
      const result = await executeAssistantChatWorkflow(raw, {
        provider,
        modelSnapshot: readiness.model ?? "unconfigured",
        executionKind: "provider-api",
        signal: request.signal,
        reasoningProfile,
      });
      recordLocalFeedback(
        "assistant-turns",
        `v2-${result.route}-${result.turnId}`,
        { request: raw, result },
        {
          route: result.route,
          responseLang: result.responseLang,
          telemetry: result.telemetry,
          hasProposals: Boolean(result.proposalSet),
        },
      );
      return NextResponse.json(
        { result },
        { status: 200, headers: { "Cache-Control": "no-store" } },
      );
    } catch (error) {
      const mapped = mapErrorToPayload(error);
      recordLocalFeedback(
        "assistant-turns",
        "v2-error",
        { request: raw, ...mapped },
        { status: "error", errorCode: mapped.errorCode, error: mapped.error },
      );
      return NextResponse.json(
        { errorCode: mapped.errorCode, error: mapped.error, details: mapped.details },
        { status: mapped.status, headers: { "Cache-Control": "no-store" } },
      );
    }
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const sendEvent = (eventName: string, payload: unknown) => {
        try {
          controller.enqueue(
            encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`),
          );
        } catch {
          // Stream may already be closed by client abort.
        }
      };

      try {
        const result = await executeAssistantChatWorkflow(raw, {
          provider,
          modelSnapshot: readiness.model ?? "unconfigured",
          executionKind: "provider-api",
          signal: request.signal,
          reasoningProfile,
          onEvent: (ev) => {
            if (ev.type === "stage") sendEvent("stage", { stage: ev.stage, message: ev.message });
            else if (ev.type === "text-delta") sendEvent("text-delta", { text: ev.text });
            else if (ev.type === "dossier-update") sendEvent("dossier-update", { dossier: ev.dossier });
            else if (ev.type === "proposal-ready")
              sendEvent("proposal-ready", { proposalSet: ev.proposalSet });
            else if (ev.type === "done") sendEvent("done", { result: ev.result });
          },
        });

        recordLocalFeedback(
          "assistant-turns",
          `v2-sse-${result.route}-${result.turnId}`,
          { request: raw, result },
          {
            route: result.route,
            responseLang: result.responseLang,
            telemetry: result.telemetry,
            hasProposals: Boolean(result.proposalSet),
          },
        );
      } catch (error) {
        const mapped = mapErrorToPayload(error);
        recordLocalFeedback(
          "assistant-turns",
          "v2-sse-error",
          { request: raw, ...mapped },
          { status: "error", errorCode: mapped.errorCode, error: mapped.error },
        );
        sendEvent("error", {
          errorCode: mapped.errorCode,
          error: mapped.error,
          details: mapped.details,
        });
      } finally {
        try {
          controller.close();
        } catch {
          // Ignore double-close.
        }
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
