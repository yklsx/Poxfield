import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AnalysisDeckResolutionError } from "@/modules/deck-analysis/01-basic-analysis/analysis-deck-key-server";
import { getWorkbenchAnalysisService } from "@/modules/deck-analysis/04-report/workbench-analysis-runner";
import { toPlayerSafeWorkbenchRunView } from "@/modules/deck-analysis/04-report/workbench-analysis-store";

const entrySchema = z.strictObject({
  name: z.string().trim().min(1).max(300),
  quantity: z.number().int().positive().max(100),
});

const bodySchema = z.strictObject({
  commanders: z.array(entrySchema).min(1).max(2),
  mainboard: z.array(entrySchema).min(1).max(250),
});

/** Read-only lookup for an existing analysis run matching the deck's canonical analysisDeckKey. Never triggers analysis. */
export async function POST(request: NextRequest) {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "),
      },
      { status: 400 },
    );
  }
  try {
    const service = getWorkbenchAnalysisService();
    const { resolution, run } = service.lookupByDeck({
      commanders: parsed.data.commanders,
      mainboard: parsed.data.mainboard,
    });
    return NextResponse.json(
      {
        analysisDeckKey: resolution.analysisDeckKey,
        cardDataVersion: resolution.cardDataVersion,
        commanderPolicyVersion: resolution.commanderPolicyVersion,
        bracketPolicyVersion: resolution.bracketPolicyVersion,
        run: run ? toPlayerSafeWorkbenchRunView(run) : null,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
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
    return NextResponse.json(
      {
        errorCode: "ANALYSIS_LOOKUP_FAILED",
        error: error instanceof Error ? error.message : "Failed to inspect analysis state.",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
