import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import {
  createConfiguredModelProvider,
  inspectModelProviderEnvironment,
} from "@/lib/workflow/model-provider-config";
import { ModelProviderError } from "@/lib/workflow/model-provider-contracts";
import { recordLocalFeedback } from "@/lib/workflow/feedback-recorder";
import { AnalysisDeckResolutionError } from "@/modules/deck-analysis/01-basic-analysis/analysis-deck-key-server";
import { AssistantPrivacyViolationError } from "@/modules/assistant/privacy-gate";
import {
  AssistantWorkflowError,
  executeAssistantProposalWorkflow,
} from "@/modules/assistant/workflow";

export async function POST(request: NextRequest) {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ errorCode: "INVALID_JSON", error: "Invalid JSON body." }, { status: 400 });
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

  try {
    const { proposalSet, telemetry } = await executeAssistantProposalWorkflow(raw, {
      provider,
      modelSnapshot: readiness.model ?? "unconfigured",
      executionKind: "provider-api",
      signal: request.signal,
    });
    recordLocalFeedback(
      "assistant-turns",
      `${proposalSet.outcome}-${proposalSet.proposalSetId}`,
      {
        request: raw,
        telemetry,
        proposalSet,
      },
      {
        outcome: proposalSet.outcome,
        responseLang: proposalSet.responseLang,
        llmCalls: telemetry.llmCalls,
        durationMs: telemetry.durationMs,
        cuts: proposalSet.recommendedCuts.length,
        adds: proposalSet.recommendedAdds.length,
        swapPlans: proposalSet.swapPlans.length,
        searchPlanTokens: telemetry.searchPlanTokens ?? null,
        proposalTokens: telemetry.proposalTokens ?? null,
      },
    );
    return NextResponse.json(
      { proposalSet },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    recordLocalFeedback(
      "assistant-turns",
      "error",
      {
        request: raw,
        errorName: error instanceof Error ? error.name : typeof error,
        errorCode:
          error instanceof AssistantWorkflowError ||
          error instanceof ModelProviderError ||
          error instanceof AnalysisDeckResolutionError
            ? error.code
            : "ASSISTANT_FAILED",
        errorMessage: error instanceof Error ? error.message : String(error),
        details:
          error instanceof AssistantWorkflowError || error instanceof AnalysisDeckResolutionError
            ? error.details
            : undefined,
      },
      {
        status: "error",
        errorMessage: error instanceof Error ? error.message : String(error),
      },
    );
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          errorCode: "SCHEMA_INVALID",
          error: error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "),
        },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }
    if (error instanceof AssistantWorkflowError) {
      return NextResponse.json(
        { errorCode: error.code, error: error.message, details: error.details },
        { status: error.statusCode, headers: { "Cache-Control": "no-store" } },
      );
    }
    if (error instanceof AnalysisDeckResolutionError) {
      const status =
        error.code === "CARD_DATABASE_UNAVAILABLE" || error.code === "CARD_SCHEMA_UNSUPPORTED"
          ? 503
          : 422;
      return NextResponse.json(
        { errorCode: error.code, error: error.message, details: error.details },
        { status, headers: { "Cache-Control": "no-store" } },
      );
    }
    if (error instanceof AssistantPrivacyViolationError) {
      return NextResponse.json(
        { errorCode: "PRIVACY_VIOLATION", error: "Assistant output blocked by privacy safety gate." },
        { status: 500, headers: { "Cache-Control": "no-store" } },
      );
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
      return NextResponse.json(
        { errorCode: error.code, error: error.message },
        { status, headers: { "Cache-Control": "no-store" } },
      );
    }
    return NextResponse.json(
      {
        errorCode: "ASSISTANT_FAILED",
        error: error instanceof Error ? error.message : "Assistant proposal generation failed.",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
