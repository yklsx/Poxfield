import { NextRequest, NextResponse } from "next/server";
import { getWorkbenchAnalysisService } from "@/modules/deck-analysis/04-report/workbench-analysis-runner";
import { toPlayerSafeWorkbenchRunView } from "@/modules/deck-analysis/04-report/workbench-analysis-store";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ runId: string }> },
) {
  const { runId } = await context.params;
  if (!runId || runId.length > 120) {
    return NextResponse.json({ error: "Invalid analysis run id." }, { status: 400 });
  }
  const run = getWorkbenchAnalysisService().getRun(runId);
  if (!run) {
    return NextResponse.json({ error: "Analysis run not found." }, { status: 404 });
  }
  return NextResponse.json(
    { run: toPlayerSafeWorkbenchRunView(run) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
