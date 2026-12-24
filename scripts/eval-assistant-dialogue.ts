/**
 * Public-safe multi-turn dialogue evaluation harness for Assistant V2.
 *
 * Reuses any completed analysis run persisted in local `data/workflow-runs.sqlite`
 * without re-running M1-M4. Private deck scenario JSON files and evaluation transcripts
 * must remain under git-ignored directories (e.g. `.runtime/live-feedback/`).
 *
 * Usage:
 *   npx tsx scripts/eval-assistant-dialogue.ts \
 *     --run-id <workbench-run-id> \
 *     --scenarios <path-to-scenarios.json> \
 *     --profiles none:none:none,none:none:low,low:none:low \
 *     --out-dir <path-to-output-dir>
 */
import fs from "node:fs";
import path from "node:path";
import { loadEnvConfig } from "@next/env";
import { getDb } from "@/lib/cards";
import {
  createConfiguredModelProvider,
  inspectModelProviderEnvironment,
} from "@/lib/workflow/model-provider-config";
import type { ModelReasoningEffort } from "@/lib/workflow/model-provider-contracts";
import {
  DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
  DEFAULT_ANALYSIS_COMMANDER_POLICY_VERSION,
} from "@/modules/deck-analysis/01-basic-analysis/analysis-deck-key";
import { resolveAndComputeAnalysisDeckKey } from "@/modules/deck-analysis/01-basic-analysis/analysis-deck-key-server";
import type { Module4Handoff } from "@/modules/deck-analysis/04-report/contracts";
import { getWorkbenchAnalysisStore } from "@/modules/deck-analysis/04-report/workbench-analysis-store";
import { executeAssistantChatWorkflow } from "@/modules/assistant/chat-workflow";
import { createInitialDecisionDossier } from "@/modules/assistant/card-facts";
import type {
  AssistantCandidatePool,
  AssistantConversationTurn,
  AssistantGoalTag,
  AssistantReasoningProfile,
  DeckDecisionDossier,
} from "@/modules/assistant/contracts";

type EvalTurnSpec = {
  userMessage: string;
  mode?: "auto" | "chat-only" | "force-proposal";
  primaryGoal?: AssistantGoalTag;
  /** Optional simulated swap application before sending this turn (tests stale live overlay). */
  simulateDeckEdit?: {
    removeNames?: string[];
    addNames?: string[];
  };
  /** Optional automated assertions evaluated against the real turn result. */
  expect?: {
    route?: "conversational" | "proposal-direct" | "chat-then-proposal" | "any-proposal";
    maxLlmCalls?: number;
    expectReusedPool?: boolean;
    expectSkipSearchPlan?: boolean;
    mustNotCutNames?: string[];
    mustNotAddNames?: string[];
    mustMentionNames?: string[];
    maxTotalAddedUsd?: number;
    mustHaveNoGameChangersInAdds?: boolean;
    expectDossierTargetBracket?: number;
    expectDossierBudgetMax?: number;
    expectDossierRejectionReason?: string;
    /** Quality checks (high-bar Commander advisor standards) */
    expectCleanPlayerText?: boolean;
    expectNoRestrictedTribalLands?: boolean;
    expectQuickSearchTriggered?: boolean;
    expectClosedTopics?: Array<"bracket" | "budget" | "theme" | "suspect-card">;
    maxOpenQuestions?: number;
  };
};

const BARE_INTERNAL_REF_RE = /(?:\b[ek]\d+\b|\(\s*e\d+(?:\s*[,/、]\s*e\d+)*\s*\)|<[dk]\d+>)/;
const RESTRICTED_TRIBAL_LANDS = new Set(["secluded courtyard", "unclaimed territory"]);

function inspectPlayerTextHygiene(texts: readonly string[]): string[] {
  const hits: string[] = [];
  for (const t of texts) {
    // Strip valid [[Display|d#]] / [[Display|k#]] before scanning for leaked bare internal refs
    const stripped = t.replace(/\[\[[^[\]|]+\|[dk]\d+\]\]/g, "[CARD]");
    const match = stripped.match(BARE_INTERNAL_REF_RE);
    if (match) hits.push(match[0]);
  }
  return [...new Set(hits)];
}

type EvalScenarioSpec = {
  id: string;
  title: string;
  turns: EvalTurnSpec[];
};

type EvalTurnReport = {
  turnIndex: number;
  userMessage: string;
  route: string;
  llmCalls: number;
  reusedCachedPool: boolean;
  skippedSearchPlan: boolean;
  durationMs: number;
  ttftMs: number | null;
  promptTokens: number;
  cachedPromptTokens: number;
  cacheHitPct: number | null;
  outputTokens: number;
  reasoningTokens: number;
  reasoningSharePct: number | null;
  hasProposals: boolean;
  swapPlanCount: number;
  replyExcerpt: string;
  dossierSnapshot: {
    targetBracket: number | null;
    budgetMaxTotal: number | null;
    preservedThemes: string[];
    protectedCount: number;
    rejectedCount: number;
    openQuestionsCount: number;
  };
  checksPassed: string[];
  checksFailed: string[];
  error?: string;
};

type EvalScenarioReport = {
  scenarioId: string;
  title: string;
  profileLabel: string;
  turns: EvalTurnReport[];
  totalDurationMs: number;
  totalPromptTokens: number;
  totalCachedTokens: number;
  totalOutputTokens: number;
  totalReasoningTokens: number;
  passedChecks: number;
  failedChecks: number;
};

function parseArgs(argv: string[]) {
  const args = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const val = argv[i + 1];
      if (val && !val.startsWith("--")) {
        args.set(key, val);
        i += 1;
      } else {
        args.set(key, "1");
      }
    }
  }
  return args;
}

function parseReasoningProfile(spec: string): {
  label: string;
  profile: AssistantReasoningProfile | undefined;
} {
  const trimmed = spec.trim();
  if (!trimmed || trimmed === "default") {
    return { label: "default", profile: undefined };
  }
  const parts = trimmed.split(":").map((p) => p.trim().toLowerCase());
  const valid = new Set(["none", "low", "medium", "high", "max"]);
  const pick = (v: string | undefined): ModelReasoningEffort | undefined =>
    v && valid.has(v) ? (v as ModelReasoningEffort) : undefined;
  const chat = pick(parts[0]);
  const searchPlan = pick(parts[1] ?? parts[0]);
  const proposal = pick(parts[2] ?? parts[1] ?? parts[0]);
  return {
    label: `${chat ?? "def"}:${searchPlan ?? "def"}:${proposal ?? "def"}`,
    profile: {
      ...(chat ? { chat } : {}),
      ...(searchPlan ? { searchPlan } : {}),
      ...(proposal ? { proposal } : {}),
    },
  };
}

function sumTokenBuckets(
  telemetry: {
    chatTokens?: { input: number; output: number; reasoning?: number; cachedInput?: number };
    searchPlanTokens?: { input: number; output: number; reasoning?: number; cachedInput?: number };
    proposalTokens?: { input: number; output: number; reasoning?: number; cachedInput?: number };
  },
) {
  const buckets = [
    telemetry.chatTokens,
    telemetry.searchPlanTokens,
    telemetry.proposalTokens,
  ].filter((x): x is NonNullable<typeof x> => Boolean(x));
  const input = buckets.reduce((s, b) => s + b.input, 0);
  const cached = buckets.reduce((s, b) => s + (b.cachedInput ?? 0), 0);
  const output = buckets.reduce((s, b) => s + b.output, 0);
  const reasoning = buckets.reduce((s, b) => s + (b.reasoning ?? 0), 0);
  return { input, cached, output, reasoning };
}

async function runScenario(input: {
  scenario: EvalScenarioSpec;
  runId: string;
  profileLabel: string;
  reasoningProfile: AssistantReasoningProfile | undefined;
  provider: ReturnType<typeof createConfiguredModelProvider>;
  modelSnapshot: string;
  commanders: Array<{ name: string; quantity: number }>;
  baseMainboard: Array<{ name: string; quantity: number }>;
  deckName: string;
  commanderEntries: Array<{ oracleId: string; name: string }>;
  authoritativeRunOverride?: {
    runId: string;
    analysisDeckKey: string;
    snapshotHash: string;
    cardDataVersion: string;
    commanderPolicyVersion: string;
    bracketPolicyVersion: string;
    handoff: Module4Handoff;
  };
}): Promise<{ report: EvalScenarioReport; transcripts: unknown[] }> {
  const { scenario } = input;
  let mainboard = input.baseMainboard.map((e) => ({ ...e }));
  let dossier: DeckDecisionDossier = createInitialDecisionDossier(
    `eval-${scenario.id}`,
    input.commanderEntries,
  );
  let recentTurns: AssistantConversationTurn[] = [];
  let cachedPool: AssistantCandidatePool | null = null;

  const turnReports: EvalTurnReport[] = [];
  const transcripts: unknown[] = [];

  for (let idx = 0; idx < scenario.turns.length; idx += 1) {
    const turnSpec = scenario.turns[idx];
    if (turnSpec.simulateDeckEdit) {
      for (const rm of turnSpec.simulateDeckEdit.removeNames ?? []) {
        const targetIdx = mainboard.findIndex((c) => c.name.toLowerCase() === rm.toLowerCase());
        if (targetIdx >= 0) {
          if (mainboard[targetIdx].quantity > 1) mainboard[targetIdx].quantity -= 1;
          else mainboard.splice(targetIdx, 1);
        }
      }
      for (const ad of turnSpec.simulateDeckEdit.addNames ?? []) {
        const existing = mainboard.find((c) => c.name.toLowerCase() === ad.toLowerCase());
        if (existing) existing.quantity += 1;
        else mainboard.push({ name: ad, quantity: 1 });
      }
    }

    const checksPassed: string[] = [];
    const checksFailed: string[] = [];

    try {
      const result = await executeAssistantChatWorkflow(
        {
          schemaVersion: "AssistantChatRequest@1",
          deckId: `eval-${scenario.id}`,
          analysisRunId: input.runId,
          deckName: input.deckName,
          commanders: input.commanders,
          mainboard,
          userMessage: turnSpec.userMessage,
          mode: turnSpec.mode ?? "auto",
          primaryGoal: turnSpec.primaryGoal,
          dossier,
          recentTurns,
          cachedCandidatePool: cachedPool ?? undefined,
          allowStaleAnalysis: true,
        },
        {
          provider: input.provider,
          modelSnapshot: input.modelSnapshot,
          executionKind: "provider-api",
          reasoningProfile: input.reasoningProfile,
          authoritativeRunOverride: input.authoritativeRunOverride,
        },
      );

      dossier = result.dossier;
      if (result.proposalSet && result.candidatePool) cachedPool = result.candidatePool;
      recentTurns = [
        ...recentTurns,
        {
          role: "user" as const,
          summary: turnSpec.userMessage.slice(0, 500),
          createdAt: new Date().toISOString(),
        },
        {
          role: "assistant" as const,
          summary: (result.replyText || result.proposalSet?.overview || "").slice(0, 550),
          createdAt: result.createdAt,
        },
      ].slice(-20);

      // Universal automatic quality checks on every turn (player text hygiene + dossier cleanliness)
      const playerVisibleTexts = [
        result.replyText,
        ...(result.proposalSet
          ? [
              result.proposalSet.overview,
              ...result.proposalSet.recommendedCuts.map((c) => c.reason),
              ...result.proposalSet.recommendedAdds.flatMap((a) => [a.reason, a.tradeoff]),
              ...result.proposalSet.swapPlans.map((p) => p.planRationale),
            ]
          : []),
      ].filter(Boolean);
      const leakedRefs = inspectPlayerTextHygiene(playerVisibleTexts);
      if (leakedRefs.length === 0) checksPassed.push("clean-player-text:no-bare-internal-refs");
      else checksFailed.push(`leaked-internal-refs:${leakedRefs.join(",")}`);

      const tok = sumTokenBuckets(result.telemetry);
      const exp = turnSpec.expect;
      if (exp) {
        const check = (ok: boolean, label: string) => {
          if (ok) checksPassed.push(label);
          else checksFailed.push(label);
        };
        if (exp.expectNoRestrictedTribalLands && result.proposalSet) {
          const bad = result.proposalSet.recommendedAdds
            .map((a) => a.name.toLowerCase())
            .filter((n) => RESTRICTED_TRIBAL_LANDS.has(n));
          check(bad.length === 0, "no-restricted-tribal-lands-in-adds");
        }
        if (exp.expectQuickSearchTriggered) {
          check(
            Boolean(result.candidatePool && result.candidatePool.candidates.length > 0 && result.route === "conversational"),
            `quick-search-pool=${result.candidatePool?.candidates.length ?? 0}`,
          );
        }
        if (exp.expectClosedTopics) {
          for (const topic of exp.expectClosedTopics) {
            const stillOpen = result.dossier.openQuestions.some(
              (q) => q.status === "open" && q.topic === topic,
            );
            check(!stillOpen, `topic-closed:${topic}`);
          }
        }
        if (exp.maxOpenQuestions !== undefined) {
          const openCnt = result.dossier.openQuestions.filter((q) => q.status === "open").length;
          check(openCnt <= exp.maxOpenQuestions, `openQuestions=${openCnt}<=${exp.maxOpenQuestions}`);
        }
        if (exp.route === "any-proposal") {
          check(
            result.route === "proposal-direct" || result.route === "chat-then-proposal",
            `route=${result.route} (expected proposal)`,
          );
        } else if (exp.route) {
          check(result.route === exp.route, `route=${result.route} (expected ${exp.route})`);
        }
        if (exp.maxLlmCalls !== undefined) {
          check(
            result.telemetry.llmCalls <= exp.maxLlmCalls,
            `llmCalls=${result.telemetry.llmCalls} <= ${exp.maxLlmCalls}`,
          );
        }
        if (exp.expectReusedPool !== undefined) {
          check(
            result.telemetry.reusedCachedPool === exp.expectReusedPool,
            `reusedCachedPool=${result.telemetry.reusedCachedPool}`,
          );
        }
        if (exp.expectSkipSearchPlan !== undefined) {
          check(
            result.telemetry.skippedSearchPlan === exp.expectSkipSearchPlan,
            `skippedSearchPlan=${result.telemetry.skippedSearchPlan}`,
          );
        }
        if (exp.mustNotCutNames && result.proposalSet) {
          const cutNames = new Set([
            ...result.proposalSet.recommendedCuts.map((c) => c.name.toLowerCase()),
            ...result.proposalSet.swapPlans.flatMap((p) => p.cuts.map((c) => c.name.toLowerCase())),
          ]);
          for (const forbidden of exp.mustNotCutNames) {
            check(!cutNames.has(forbidden.toLowerCase()), `did-not-cut:${forbidden}`);
          }
        }
        if (exp.mustNotAddNames && result.proposalSet) {
          const addNames = new Set([
            ...result.proposalSet.recommendedAdds.map((a) => a.name.toLowerCase()),
            ...result.proposalSet.swapPlans.flatMap((p) => p.adds.map((a) => a.name.toLowerCase())),
          ]);
          for (const forbidden of exp.mustNotAddNames) {
            check(!addNames.has(forbidden.toLowerCase()), `did-not-add:${forbidden}`);
          }
        }
        if (exp.mustMentionNames) {
          const haystack = `${result.replyText} ${result.proposalSet?.overview ?? ""}`.toLowerCase();
          for (const needle of exp.mustMentionNames) {
            check(haystack.includes(needle.toLowerCase()), `mentioned:${needle}`);
          }
        }
        if (exp.maxTotalAddedUsd !== undefined && result.proposalSet) {
          const over = result.proposalSet.swapPlans.filter(
            (p) => p.deterministicDelta.totalAddedUsdKnown > exp.maxTotalAddedUsd!,
          );
          check(over.length === 0, `all-plans-within-$${exp.maxTotalAddedUsd}`);
        }
        if (exp.mustHaveNoGameChangersInAdds && result.proposalSet) {
          const gcAdds = result.proposalSet.swapPlans.filter(
            (p) =>
              p.deterministicDelta.gameChangerCountAfter >
              p.deterministicDelta.gameChangerCountBefore,
          );
          check(gcAdds.length === 0, "no-game-changers-added");
        }
        if (exp.expectDossierTargetBracket !== undefined) {
          check(
            result.dossier.targetBracket?.bracket === exp.expectDossierTargetBracket,
            `dossier.targetBracket=${result.dossier.targetBracket?.bracket ?? "none"}`,
          );
        }
        if (exp.expectDossierBudgetMax !== undefined) {
          check(
            result.dossier.budget?.maxTotalAddedUsd === exp.expectDossierBudgetMax,
            `dossier.budgetMax=${result.dossier.budget?.maxTotalAddedUsd ?? "none"}`,
          );
        }
        if (exp.expectDossierRejectionReason) {
          const hit = result.dossier.rejectedCards.some(
            (r) => r.reasonCode === exp.expectDossierRejectionReason,
          );
          check(hit, `dossier.rejectionReason:${exp.expectDossierRejectionReason}`);
        }
      }

      turnReports.push({
        turnIndex: idx + 1,
        userMessage: turnSpec.userMessage,
        route: result.route,
        llmCalls: result.telemetry.llmCalls,
        reusedCachedPool: result.telemetry.reusedCachedPool,
        skippedSearchPlan: result.telemetry.skippedSearchPlan,
        durationMs: result.telemetry.durationMs,
        ttftMs: result.telemetry.ttftMs,
        promptTokens: tok.input,
        cachedPromptTokens: tok.cached,
        cacheHitPct: tok.input > 0 ? Math.round((tok.cached / tok.input) * 1000) / 10 : null,
        outputTokens: tok.output,
        reasoningTokens: tok.reasoning,
        reasoningSharePct:
          tok.output > 0 ? Math.round((tok.reasoning / tok.output) * 1000) / 10 : null,
        hasProposals: Boolean(result.proposalSet),
        swapPlanCount: result.proposalSet?.swapPlans.length ?? 0,
        replyExcerpt: result.replyText.slice(0, 220),
        dossierSnapshot: {
          targetBracket: result.dossier.targetBracket?.bracket ?? null,
          budgetMaxTotal: result.dossier.budget?.maxTotalAddedUsd ?? null,
          preservedThemes: result.dossier.preservedThemes,
          protectedCount: result.dossier.protectedCards.length,
          rejectedCount: result.dossier.rejectedCards.length,
          openQuestionsCount: result.dossier.openQuestions.filter((q) => q.status === "open").length,
        },
        checksPassed,
        checksFailed,
      });

      transcripts.push({
        turnIndex: idx + 1,
        userMessage: turnSpec.userMessage,
        result,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const details =
        error && typeof error === "object" && "details" in error
          ? (error as { details?: unknown }).details
          : undefined;
      turnReports.push({
        turnIndex: idx + 1,
        userMessage: turnSpec.userMessage,
        route: "error",
        llmCalls: 0,
        reusedCachedPool: false,
        skippedSearchPlan: false,
        durationMs: 0,
        ttftMs: null,
        promptTokens: 0,
        cachedPromptTokens: 0,
        cacheHitPct: null,
        outputTokens: 0,
        reasoningTokens: 0,
        reasoningSharePct: null,
        hasProposals: false,
        swapPlanCount: 0,
        replyExcerpt: "",
        dossierSnapshot: {
          targetBracket: dossier.targetBracket?.bracket ?? null,
          budgetMaxTotal: dossier.budget?.maxTotalAddedUsd ?? null,
          preservedThemes: dossier.preservedThemes,
          protectedCount: dossier.protectedCards.length,
          rejectedCount: dossier.rejectedCards.length,
          openQuestionsCount: dossier.openQuestions.filter((q) => q.status === "open").length,
        },
        checksPassed,
        checksFailed: [...checksFailed, `EXCEPTION:${msg}`],
        error: msg,
      });
      transcripts.push({ turnIndex: idx + 1, userMessage: turnSpec.userMessage, error: msg, details });
      break;
    }
  }

  return {
    report: {
      scenarioId: scenario.id,
      title: scenario.title,
      profileLabel: input.profileLabel,
      turns: turnReports,
      totalDurationMs: turnReports.reduce((s, t) => s + t.durationMs, 0),
      totalPromptTokens: turnReports.reduce((s, t) => s + t.promptTokens, 0),
      totalCachedTokens: turnReports.reduce((s, t) => s + t.cachedPromptTokens, 0),
      totalOutputTokens: turnReports.reduce((s, t) => s + t.outputTokens, 0),
      totalReasoningTokens: turnReports.reduce((s, t) => s + t.reasoningTokens, 0),
      passedChecks: turnReports.reduce((s, t) => s + t.checksPassed.length, 0),
      failedChecks: turnReports.reduce((s, t) => s + t.checksFailed.length, 0),
    },
    transcripts,
  };
}

async function main() {
  loadEnvConfig(process.cwd());
  const args = parseArgs(process.argv.slice(2));
  const runIdArg = args.get("run-id");
  const handoffPath = args.get("handoff");
  const scenariosPath = args.get("scenarios");
  const profilesArg = args.get("profiles") ?? "none:none:low";
  const outDir =
    args.get("out-dir") ??
    path.join(
      process.cwd(),
      ".runtime",
      "live-feedback",
      "eval-runs",
      new Date().toISOString().replace(/[:.]/g, "-"),
    );

  if ((!runIdArg && !handoffPath) || !scenariosPath) {
    console.error(
      "Usage: npx tsx scripts/eval-assistant-dialogue.ts (--run-id <runId> | --handoff <m4-handoff.json>) --scenarios <jsonPath> [--profiles none:none:low] [--out-dir <dir>]",
    );
    process.exit(1);
  }

  const readiness = inspectModelProviderEnvironment(process.env);
  if (!readiness.enabled || !readiness.ready || !readiness.model) {
    console.error(`LLM provider is not ready: ${readiness.reason ?? "check .env.local"}`);
    process.exit(1);
  }
  const provider = createConfiguredModelProvider(process.env);
  if (!provider) {
    console.error("Failed to create configured model provider.");
    process.exit(1);
  }

  let runId = runIdArg ?? "file-handoff";
  let handoff: Module4Handoff;
  let authoritativeRunOverride:
    | {
        runId: string;
        analysisDeckKey: string;
        snapshotHash: string;
        cardDataVersion: string;
        commanderPolicyVersion: string;
        bracketPolicyVersion: string;
        handoff: Module4Handoff;
      }
    | undefined = undefined;

  if (handoffPath) {
    handoff = JSON.parse(fs.readFileSync(handoffPath, "utf8")) as Module4Handoff;
    runId = `file-${path.basename(path.dirname(handoffPath))}`;
    const db = getDb();
    if (!db) {
      console.error("Local card database unavailable.");
      process.exit(1);
    }
    const commanders = handoff.assistantPack.deckRoster
      .filter((c) => c.zone === "command")
      .map((c) => ({ name: c.name, quantity: c.quantity }));
    const mainboard = handoff.assistantPack.deckRoster
      .filter((c) => c.zone === "main")
      .map((c) => ({ name: c.name, quantity: c.quantity }));
    const resolved = resolveAndComputeAnalysisDeckKey(
      {
        commanders,
        mainboard,
        commanderPolicyVersion: DEFAULT_ANALYSIS_COMMANDER_POLICY_VERSION,
        bracketPolicyVersion: DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
      },
      db,
    );
    authoritativeRunOverride = {
      runId,
      analysisDeckKey: resolved.analysisDeckKey,
      snapshotHash: handoff.snapshotHash,
      cardDataVersion: resolved.cardDataVersion,
      commanderPolicyVersion: DEFAULT_ANALYSIS_COMMANDER_POLICY_VERSION,
      bracketPolicyVersion: DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
      handoff,
    };
  } else {
    const store = getWorkbenchAnalysisStore();
    const run = store.getByRunId(runIdArg!);
    if (!run || run.status !== "complete" || !run.handoff) {
      console.error(`Run ${runIdArg} not found or not complete in data/workflow-runs.sqlite.`);
      process.exit(1);
    }
    handoff = run.handoff;
  }

  const scenarios = JSON.parse(fs.readFileSync(scenariosPath, "utf8")) as EvalScenarioSpec[];
  const pack = handoff.assistantPack;
  const commanders = pack.deckRoster
    .filter((c) => c.zone === "command")
    .map((c) => ({ name: c.name, quantity: c.quantity }));
  const baseMainboard = pack.deckRoster
    .filter((c) => c.zone === "main")
    .map((c) => ({ name: c.name, quantity: c.quantity }));

  const profiles = profilesArg.split(",").map(parseReasoningProfile);
  fs.mkdirSync(outDir, { recursive: true });

  const allReports: EvalScenarioReport[] = [];

  for (const { label, profile } of profiles) {
    console.log(`\n=== Evaluating reasoning profile: ${label} (model: ${readiness.model}, source: ${runId}) ===`);
    for (const scenario of scenarios) {
      console.log(`  -> [${scenario.id}] ${scenario.title} (${scenario.turns.length} turns)...`);
      const { report, transcripts } = await runScenario({
        scenario,
        runId,
        profileLabel: label,
        reasoningProfile: profile,
        provider,
        modelSnapshot: readiness.model,
        commanders,
        baseMainboard,
        deckName: pack.deckIdentity.deckName,
        commanderEntries: pack.deckIdentity.commanders,
        authoritativeRunOverride,
      });
      allReports.push(report);
      const cachePct =
        report.totalPromptTokens > 0
          ? ((report.totalCachedTokens / report.totalPromptTokens) * 100).toFixed(1)
          : "0.0";
      const reasonPct =
        report.totalOutputTokens > 0
          ? ((report.totalReasoningTokens / report.totalOutputTokens) * 100).toFixed(1)
          : "0.0";
      console.log(
        `     done in ${(report.totalDurationMs / 1000).toFixed(1)}s | prompt=${report.totalPromptTokens} (cache ${cachePct}%) | out=${report.totalOutputTokens} (reason ${reasonPct}%) | checks=${report.passedChecks} pass / ${report.failedChecks} fail`,
      );
      fs.writeFileSync(
        path.join(outDir, `${label.replace(/:/g, "-")}_${scenario.id}.json`),
        JSON.stringify({ report, transcripts }, null, 2),
      );
    }
  }

  // Write consolidated Markdown comparison report
  const mdLines: string[] = [
    `# Assistant V2 Multi-Turn Dialogue Evaluation Report`,
    ``,
    `- **Model**: \`${readiness.model}\``,
    `- **Run ID**: \`${runId}\``,
    `- **Timestamp**: ${new Date().toISOString()}`,
    ``,
    `## Profile Comparison Summary`,
    ``,
    `| Profile (chat:search:prop) | Scenarios | Total Time | Prompt Tokens | Cache Hit % | Output Tokens | Reasoning % | Checks Passed | Checks Failed |`,
    `| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |`,
  ];

  for (const { label } of profiles) {
    const group = allReports.filter((r) => r.profileLabel === label);
    const totalMs = group.reduce((s, r) => s + r.totalDurationMs, 0);
    const totalIn = group.reduce((s, r) => s + r.totalPromptTokens, 0);
    const totalCached = group.reduce((s, r) => s + r.totalCachedTokens, 0);
    const totalOut = group.reduce((s, r) => s + r.totalOutputTokens, 0);
    const totalReason = group.reduce((s, r) => s + r.totalReasoningTokens, 0);
    const passed = group.reduce((s, r) => s + r.passedChecks, 0);
    const failed = group.reduce((s, r) => s + r.failedChecks, 0);
    const cachePct = totalIn > 0 ? `${((totalCached / totalIn) * 100).toFixed(1)}%` : "-";
    const reasonPct = totalOut > 0 ? `${((totalReason / totalOut) * 100).toFixed(1)}%` : "-";
    mdLines.push(
      `| \`${label}\` | ${group.length} | ${(totalMs / 1000).toFixed(1)}s | ${totalIn} | ${cachePct} | ${totalOut} | ${reasonPct} | ${passed} | ${failed} |`,
    );
  }

  mdLines.push("", "## Per-Scenario Turn Details", "");
  for (const r of allReports) {
    mdLines.push(`### [${r.profileLabel}] ${r.scenarioId}: ${r.title}`, "");
    mdLines.push(
      "| Turn | Route | Calls | PoolReuse | Time | TTFT | Prompt (Cache%) | Out (Reason%) | Plans | Checks |",
      "| ---: | --- | ---: | --- | ---: | ---: | --- | --- | ---: | --- |",
    );
    for (const t of r.turns) {
      const checkSummary =
        t.checksFailed.length === 0
          ? `PASS (${t.checksPassed.length})`
          : `FAIL: ${t.checksFailed.join("; ")}`;
      mdLines.push(
        `| ${t.turnIndex} | \`${t.route}\` | ${t.llmCalls} | ${t.reusedCachedPool ? "yes" : "no"} | ${(t.durationMs / 1000).toFixed(1)}s | ${t.ttftMs !== null ? `${t.ttftMs}ms` : "-"} | ${t.promptTokens} (${t.cacheHitPct ?? 0}%) | ${t.outputTokens} (${t.reasoningSharePct ?? 0}%) | ${t.swapPlanCount} | ${checkSummary} |`,
      );
    }
    mdLines.push("");
  }

  const summaryPath = path.join(outDir, "SUMMARY.md");
  fs.writeFileSync(summaryPath, mdLines.join("\n"));
  console.log(`\nEvaluation complete. Summary written to: ${summaryPath}`);
}

void main();
