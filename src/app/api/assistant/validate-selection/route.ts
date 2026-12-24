import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/cards";
import {
  DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
  DEFAULT_ANALYSIS_COMMANDER_POLICY_VERSION,
} from "@/modules/deck-analysis/01-basic-analysis/analysis-deck-key";
import { resolveAndComputeAnalysisDeckKey } from "@/modules/deck-analysis/01-basic-analysis/analysis-deck-key-server";
import { getWorkbenchAnalysisStore } from "@/modules/deck-analysis/04-report/workbench-analysis-store";
import {
  assistantBanCategorySchema,
  assistantBudgetConstraintSchema,
  assistantDeckEntryInputSchema,
  assistantSwapQuantityItemSchema,
} from "@/modules/assistant/contracts";
import { resolveLocalizedCardPreviews } from "@/modules/assistant/card-preview";
import { validateSwapSelection } from "@/modules/assistant/validator";

const bodySchema = z.strictObject({
  analysisRunId: z.string().min(1).max(120),
  commanders: z.array(assistantDeckEntryInputSchema).min(1).max(2),
  mainboard: z.array(assistantDeckEntryInputSchema).min(1).max(250),
  hasCompanions: z.boolean().optional(),
  cuts: z.array(assistantSwapQuantityItemSchema),
  adds: z.array(assistantSwapQuantityItemSchema),
  keepOracleIds: z.array(z.string().min(1)).optional(),
  banOracleIds: z.array(z.string().min(1)).optional(),
  banCategories: z.array(assistantBanCategorySchema).optional(),
  budget: assistantBudgetConstraintSchema.optional(),
  preferredLang: z.string().min(2).max(8).optional(),
  allowStaleAnalysis: z.boolean().default(false),
});

/**
 * Authoritative deterministic validation + structural impact delta for any multi-plan
 * selection or custom user Cut/Add edit before applying to local IndexedDB.
 */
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
      { error: parsed.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ") },
      { status: 400 },
    );
  }
  const db = getDb();
  if (!db) {
    return NextResponse.json({ error: "The local card database is unavailable." }, { status: 503 });
  }

  const run = getWorkbenchAnalysisStore().getByRunId(parsed.data.analysisRunId);
  if (!run || run.status !== "complete" || !run.handoff) {
    return NextResponse.json(
      { errorCode: "ANALYSIS_NOT_COMPLETE", error: "Complete analysis is required before validating swaps." },
      { status: 409 },
    );
  }

  const resolved = resolveAndComputeAnalysisDeckKey(
    {
      commanders: parsed.data.commanders,
      mainboard: parsed.data.mainboard,
      commanderPolicyVersion: DEFAULT_ANALYSIS_COMMANDER_POLICY_VERSION,
      bracketPolicyVersion: DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
    },
    db,
  );
  const isStale = resolved.analysisDeckKey !== run.analysisDeckKey;
  if (isStale && !parsed.data.allowStaleAnalysis) {
    return NextResponse.json(
      {
        errorCode: "SNAPSHOT_MISMATCH",
        error: "This deck changed since the analysis ran. Refresh or re-analyze before applying.",
      },
      { status: 409 },
    );
  }

  let liveDeckCounts: { commanders: Map<string, number>; mainboard: Map<string, number> } | undefined;
  if (isStale) {
    const liveCmdMap = new Map<string, number>();
    for (const c of resolved.resolvedCommanders) {
      liveCmdMap.set(c.card.oracle_id, (liveCmdMap.get(c.card.oracle_id) ?? 0) + c.quantity);
    }
    const baseCmdIds = new Set(
      run.handoff.assistantPack.deckIdentity.commanders.map((c) => c.oracleId),
    );
    const sameCommanders =
      baseCmdIds.size === liveCmdMap.size &&
      [...liveCmdMap.keys()].every((oid) => baseCmdIds.has(oid));
    if (!sameCommanders) {
      return NextResponse.json(
        {
          errorCode: "SNAPSHOT_MISMATCH",
          error: "Commanders changed since the baseline analysis. Re-analyze before applying.",
        },
        { status: 409 },
      );
    }
    const liveMainMap = new Map<string, number>();
    for (const c of resolved.resolvedMainboard) {
      liveMainMap.set(c.card.oracle_id, (liveMainMap.get(c.card.oracle_id) ?? 0) + c.quantity);
    }
    liveDeckCounts = { commanders: liveCmdMap, mainboard: liveMainMap };
  }

  const commanderIds = run.handoff.assistantPack.deckIdentity.commanders.map((c) => c.oracleId);
  const { validation, delta } = validateSwapSelection({
    db,
    pack: run.handoff.assistantPack,
    cuts: parsed.data.cuts,
    adds: parsed.data.adds,
    keepOracleIds: new Set([...commanderIds, ...(parsed.data.keepOracleIds ?? [])]),
    banOracleIds: new Set(parsed.data.banOracleIds ?? []),
    banCategories: new Set(parsed.data.banCategories ?? []),
    budget: parsed.data.budget,
    hasCompanions: parsed.data.hasCompanions,
    bracketPolicyVersion: run.bracketPolicyVersion,
    liveDeckCounts,
  });

  const previews = resolveLocalizedCardPreviews(
    db,
    [...parsed.data.cuts.map((c) => c.oracleId), ...parsed.data.adds.map((a) => a.oracleId)],
    parsed.data.preferredLang ?? "en",
    delta.priceSnapshotDate,
  );

  return NextResponse.json(
    {
      validation,
      delta,
      cardPreviews: previews,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
