import crypto from "node:crypto";
import type Database from "better-sqlite3";
import { z } from "zod";
import { getDb } from "@/lib/cards";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  InMemoryCheckpointStore,
  InMemoryRunStore,
  NodeRegistry,
  SystemClock,
  compileWorkflow,
  defineDeterministicNode,
  executeWorkflow,
  type NodeDefinition,
  type WorkflowDefinition,
} from "@/lib/workflow/engine";
import {
  ModelProviderError,
  type ModelProvider,
} from "@/lib/workflow/model-provider-contracts";
import {
  DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
  DEFAULT_ANALYSIS_COMMANDER_POLICY_VERSION,
} from "@/modules/deck-analysis/01-basic-analysis/analysis-deck-key";
import { resolveAndComputeAnalysisDeckKey } from "@/modules/deck-analysis/01-basic-analysis/analysis-deck-key-server";
import type { Module4Handoff } from "@/modules/deck-analysis/04-report/contracts";
import {
  getWorkbenchAnalysisStore,
  type WorkbenchAnalysisStore,
} from "@/modules/deck-analysis/04-report/workbench-analysis-store";
import { resolveLocalizedCardPreviews } from "./card-preview";
import {
  buildCompactAssistantContext,
  formatCompactCandidatePool,
  type LiveDeckContextOverlay,
} from "./context-builder";
import {
  ASSISTANT_WORKFLOW_ID,
  ASSISTANT_WORKFLOW_VERSION,
  assistantCandidatePoolSchema,
  assistantCandidateSearchPlanSchema,
  assistantDraftOutputSchema,
  assistantProposalRequestSchema,
  assistantProposalSetSchema,
  type AssistantBanCategory,
  type AssistantCandidatePool,
  type AssistantCandidateSearchPlan,
  type AssistantConversationTurn,
  type AssistantDraftOutput,
  type AssistantProposalRequest,
  type AssistantProposalSet,
  type AssistantReasoningProfile,
  type AssistantRecommendedAdd,
  type AssistantRecommendedCut,
  type AssistantSwapPlan,
  type DeckDecisionDossier,
} from "./contracts";
import { runAssistantPreflight } from "./preflight";
import {
  assertInboundProposalSetPrivacySafe,
  assertOutboundPromptPrivacySafe,
} from "./privacy-gate";
import {
  ASSISTANT_PROPOSAL_PROMPT_VERSION,
  ASSISTANT_SEARCH_PLAN_PROMPT_VERSION,
  buildProposalMessages,
  buildSearchPlanMessages,
} from "./prompts";
import {
  buildDeterministicBaselineQueries,
  refilterCachedCandidatePool,
  retrieveAssistantCandidates,
} from "./retrieval/candidate-retriever";
import {
  detectPreferredLanguage,
  parseRichCardMentions,
  type ShortRefEntry,
} from "./rich-text";
import { computeCutImpactWarnings, validateSwapSelection } from "./validator";

export class AssistantWorkflowError extends Error {
  constructor(
    public readonly code:
      | "ANALYSIS_NOT_FOUND"
      | "ANALYSIS_NOT_COMPLETE"
      | "SNAPSHOT_MISMATCH"
      | "DATA_VERSION_MISMATCH"
      | "MODEL_REFERENCE_INVALID"
      | "MODEL_SWAP_INVALID"
      | "MODEL_PROVIDER_UNAVAILABLE",
    message: string,
    public readonly statusCode: number = 409,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AssistantWorkflowError";
  }
}

/**
 * Declarative LangGraph.js workflow definition for Assistant v1.
 * All routing is expressed declaratively via WorkflowDefinition edges — zero hardcoded nodeId routing.
 */
export const ASSISTANT_WORKFLOW_V1: WorkflowDefinition = {
  workflowId: ASSISTANT_WORKFLOW_ID,
  version: ASSISTANT_WORKFLOW_VERSION,
  inputChannels: {
    request: "AssistantProposalRequest@1",
  },
  nodes: [
    { nodeId: "A-01", version: "1.0.0" },
    { nodeId: "A-02", version: "1.0.0" },
    { nodeId: "A-03", version: "1.0.0" },
    { nodeId: "A-04", version: "1.0.0" },
    { nodeId: "A-05", version: "1.0.0" },
    { nodeId: "A-06", version: "1.0.0" },
    { nodeId: "A-07", version: "1.0.0" },
  ],
  edges: [
    { from: "A-01", to: "A-02" },
    {
      from: "A-02",
      to: "A-07",
      condition: { path: "preflightRoute", operator: "equals", value: "clarify" },
    },
    {
      from: "A-02",
      to: "A-03",
      condition: { path: "preflightRoute", operator: "equals", value: "continue" },
    },
    {
      from: "A-03",
      to: "A-05",
      condition: { path: "searchRoute", operator: "equals", value: "skip-plan" },
    },
    {
      from: "A-03",
      to: "A-04",
      condition: { path: "searchRoute", operator: "equals", value: "llm-plan" },
    },
    {
      from: "A-04",
      to: "A-07",
      condition: { path: "planRoute", operator: "equals", value: "clarify" },
    },
    {
      from: "A-04",
      to: "A-05",
      condition: { path: "planRoute", operator: "equals", value: "retrieve" },
    },
    {
      from: "A-05",
      to: "A-07",
      condition: { path: "poolRoute", operator: "equals", value: "empty" },
    },
    {
      from: "A-05",
      to: "A-06",
      condition: { path: "poolRoute", operator: "equals", value: "generate" },
    },
    { from: "A-06", to: "A-07" },
  ],
  parallelGroups: [],
  entryNodeId: "A-01",
  terminalNodeId: "A-07",
  terminalNodeIds: ["A-07"],
  budgets: {
    maxNodeExecutions: 7,
    maxParallelism: 1,
    maxDurationMs: 180_000,
  },
};

export type AssistantTelemetry = {
  llmCalls: number;
  reusedCachedPool?: boolean;
  skippedSearchPlan?: boolean;
  searchPlanTokens?: { input: number; output: number; reasoning?: number; cachedInput?: number };
  proposalTokens?: { input: number; output: number; reasoning?: number; cachedInput?: number };
  durationMs: number;
};

export type AssistantExecutionDeps = {
  db?: Database.Database;
  derivedIndexDb?: Database.Database;
  analysisStore?: WorkbenchAnalysisStore;
  provider?: ModelProvider;
  modelSnapshot: string;
  executionKind: "provider-api" | "deterministic-mock" | "authorized-dev-subagent";
  signal?: AbortSignal;
  reasoningProfile?: AssistantReasoningProfile;
  dossier?: DeckDecisionDossier;
  cachedCandidatePool?: AssistantCandidatePool | null;
  recentTurns?: readonly AssistantConversationTurn[];
  onStage?: (stage: string, message?: string) => void;
  searchPlanMaxOutputTokens?: number;
  searchPlanTimeoutMs?: number;
  proposalMaxOutputTokens?: number;
  proposalTimeoutMs?: number;
  /** Optional explicit handoff injection for isolated tests without SQLite run table. */
  authoritativeRunOverride?: {
    runId: string;
    analysisDeckKey: string;
    snapshotHash: string;
    cardDataVersion: string;
    commanderPolicyVersion: string;
    bracketPolicyVersion: string;
    handoff: Module4Handoff;
  };
};

export async function executeAssistantProposalWorkflow(
  rawRequest: unknown,
  deps: AssistantExecutionDeps,
): Promise<{
  proposalSet: AssistantProposalSet;
  telemetry: AssistantTelemetry;
  candidatePool: AssistantCandidatePool | null;
}> {
  const startedAt = performance.now();
  const request = assistantProposalRequestSchema.parse(rawRequest);
  const db = deps.db ?? getDb();
  if (!db) {
    throw new AssistantWorkflowError(
      "DATA_VERSION_MISMATCH",
      "The local card database is unavailable.",
      503,
    );
  }

  const telemetry: AssistantTelemetry = {
    llmCalls: 0,
    reusedCachedPool: false,
    skippedSearchPlan: false,
    durationMs: 0,
  };
  const requestHash = hash(request);
  const effectiveBudget = request.budget ?? deps.dossier?.budget;
  const effectiveBanCategoriesList: AssistantBanCategory[] = [
    ...new Set([...(request.banCategories ?? []), ...(deps.dossier?.banCategories ?? [])]),
  ];
  let reusedPoolCandidate: AssistantCandidatePool | null = null;

  // Shared per-execution context closures (strictly scoped to this single workflow run)
  let verifiedRun: {
    runId: string;
    analysisDeckKey: string;
    snapshotHash: string;
    cardDataVersion: string;
    commanderPolicyVersion: string;
    bracketPolicyVersion: string;
    handoff: Module4Handoff;
  } | null = null;
  let preferredLang = "en";
  let currentAnalysisDeckKey = "";
  let analysisStale = false;
  let liveDeckCounts: {
    commanders: Map<string, number>;
    mainboard: Map<string, number>;
  } | null = null;
  let liveDeckOverlay: LiveDeckContextOverlay | null = null;
  let keepOracleIds = new Set<string>();
  let banOracleIds = new Set<string>();
  let clarifyingQuestions: string[] = [];
  let clarifySummary = "";
  let hydratedContext: ReturnType<typeof buildCompactAssistantContext> | null = null;
  let searchPlan: AssistantCandidateSearchPlan | null = null;
  let candidatePool: AssistantCandidatePool | null = null;
  let draftOutput: AssistantDraftOutput | null = null;
  let lastDomainError: unknown = null;
  const captureError = <T>(fn: () => T): T => {
    try {
      return fn();
    } catch (error) {
      lastDomainError = error;
      throw error;
    }
  };
  const captureAsyncError = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (error) {
      lastDomainError = error;
      throw error;
    }
  };

  const registry = new NodeRegistry();

  // A-01: Authoritative server-side snapshot/analysisDeckKey verification & language detection
  registry.register(
    defineDeterministicNode({
      manifest: {
        nodeId: "A-01",
        version: "1.0.0",
        kind: "deterministic",
        responsibility: "Authoritatively verify analysisDeckKey, Module4Handoff unlock guard, and cardDataVersion.",
        inputSchema: "AssistantProposalRequest@1",
        outputSchema: "A01VerifiedInput@1",
        dependencies: [],
        cachePolicy: "none",
        timeoutMs: 5_000,
        failurePolicy: "abort-workflow",
        owner: "assistant",
      },
      inputSchema: z.object({ request: assistantProposalRequestSchema }),
      outputSchema: z.object({
        verifiedAnalysisDeckKey: z.string(),
        preferredLang: z.string(),
      }),
      reads: { request: "AssistantProposalRequest@1" },
      writes: {
        verifiedAnalysisDeckKey: "Sha256@1",
        preferredLang: "LangCode@1",
      },
      execute: () => captureError(() => {
        if (deps.signal?.aborted) {
          throw new ModelProviderError("MODEL_CANCELLED", "Assistant request was cancelled.");
        }
        const resolved = resolveAndComputeAnalysisDeckKey(
          {
            commanders: request.commanders,
            mainboard: request.mainboard,
            commanderPolicyVersion: DEFAULT_ANALYSIS_COMMANDER_POLICY_VERSION,
            bracketPolicyVersion: DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
          },
          db,
        );

        let authoritative = deps.authoritativeRunOverride ?? null;
        if (!authoritative) {
          const store = deps.analysisStore ?? getWorkbenchAnalysisStore();
          const row = store.getByRunId(request.analysisRunId);
          if (!row) {
            throw new AssistantWorkflowError(
              "ANALYSIS_NOT_FOUND",
              "The referenced analysis run could not be found on the local server.",
              404,
            );
          }
          if (row.status !== "complete" || !row.handoff || !row.snapshotHash) {
            throw new AssistantWorkflowError(
              "ANALYSIS_NOT_COMPLETE",
              `Analysis run ${row.runId} is not complete (status: ${row.status}). Complete analysis to unlock Assistant.`,
              409,
            );
          }
          authoritative = {
            runId: row.runId,
            analysisDeckKey: row.analysisDeckKey,
            snapshotHash: row.snapshotHash,
            cardDataVersion: row.cardDataVersion,
            commanderPolicyVersion: row.commanderPolicyVersion,
            bracketPolicyVersion: row.bracketPolicyVersion,
            handoff: row.handoff,
          };
        }

        if (authoritative.cardDataVersion !== resolved.cardDataVersion) {
          throw new AssistantWorkflowError(
            "DATA_VERSION_MISMATCH",
            "Local card database version changed after analysis. Re-analyze this deck on the current card snapshot.",
            409,
          );
        }
        const isStale = authoritative.analysisDeckKey !== resolved.analysisDeckKey;
        if (isStale && !request.allowStaleAnalysis) {
          throw new AssistantWorkflowError(
            "SNAPSHOT_MISMATCH",
            "Current deck cards do not match the analyzed snapshot. Re-analyze the current version to unlock Assistant.",
            409,
          );
        }
        if (
          authoritative.handoff.assistantPack.unlockGuard.snapshotHash !==
            authoritative.snapshotHash ||
          authoritative.handoff.report.deckOverview.snapshotHash !== authoritative.snapshotHash ||
          authoritative.handoff.assistantPack.unlockGuard.reportStatus !== "complete"
        ) {
          throw new AssistantWorkflowError(
            "SNAPSHOT_MISMATCH",
            "Analysis pack unlock guard failed alignment verification.",
            409,
          );
        }

        const liveCmdMap = new Map<string, number>();
        for (const c of resolved.resolvedCommanders) {
          liveCmdMap.set(c.card.oracle_id, (liveCmdMap.get(c.card.oracle_id) ?? 0) + c.quantity);
        }
        const liveMainMap = new Map<string, number>();
        for (const c of resolved.resolvedMainboard) {
          liveMainMap.set(c.card.oracle_id, (liveMainMap.get(c.card.oracle_id) ?? 0) + c.quantity);
        }

        if (isStale) {
          const baseCmdIds = new Set(
            authoritative.handoff.assistantPack.deckIdentity.commanders.map((c) => c.oracleId),
          );
          const sameCommanders =
            baseCmdIds.size === liveCmdMap.size &&
            [...liveCmdMap.keys()].every((oid) => baseCmdIds.has(oid));
          if (!sameCommanders) {
            throw new AssistantWorkflowError(
              "SNAPSHOT_MISMATCH",
              "Commanders changed since the baseline analysis. Re-analyze the deck after changing commanders.",
              409,
            );
          }

          const baseMainMap = new Map<string, { name: string; quantity: number }>();
          for (const card of authoritative.handoff.assistantPack.deckRoster) {
            if (card.zone !== "main") continue;
            const prev = baseMainMap.get(card.oracleId);
            baseMainMap.set(card.oracleId, {
              name: card.name,
              quantity: (prev?.quantity ?? 0) + card.quantity,
            });
          }

          const removedSinceAnalysis: Array<{ oracleId: string; name: string; quantity: number }> = [];
          const addedSinceAnalysis: Array<{ oracleId: string; name: string; quantity: number }> = [];
          for (const [oid, base] of baseMainMap) {
            const curQty = liveMainMap.get(oid) ?? 0;
            if (curQty < base.quantity) {
              removedSinceAnalysis.push({
                oracleId: oid,
                name: base.name,
                quantity: base.quantity - curQty,
              });
            }
          }
          const addedOracleIds: string[] = [];
          for (const [oid, curQty] of liveMainMap) {
            const baseQty = baseMainMap.get(oid)?.quantity ?? 0;
            if (curQty > baseQty) addedOracleIds.push(oid);
          }
          const addedNamesByOracle = new Map<string, string>();
          if (addedOracleIds.length > 0) {
            const placeholders = addedOracleIds.map(() => "?").join(",");
            const rows = db
              .prepare(`SELECT oracle_id, name FROM cards WHERE oracle_id IN (${placeholders})`)
              .all(...addedOracleIds) as Array<{ oracle_id: string; name: string }>;
            for (const row of rows) addedNamesByOracle.set(row.oracle_id, row.name);
          }
          for (const oid of addedOracleIds) {
            const curQty = liveMainMap.get(oid) ?? 0;
            const baseQty = baseMainMap.get(oid)?.quantity ?? 0;
            addedSinceAnalysis.push({
              oracleId: oid,
              name: addedNamesByOracle.get(oid) ?? baseMainMap.get(oid)?.name ?? oid,
              quantity: curQty - baseQty,
            });
          }

          liveDeckCounts = { commanders: liveCmdMap, mainboard: liveMainMap };
          liveDeckOverlay = {
            commanders: [...liveCmdMap.entries()].map(([oracleId, quantity]) => ({
              oracleId,
              quantity,
            })),
            mainboard: [...liveMainMap.entries()].map(([oracleId, quantity]) => ({
              oracleId,
              quantity,
            })),
            removedSinceAnalysis,
            addedSinceAnalysis,
          };
        }

        verifiedRun = authoritative;
        currentAnalysisDeckKey = resolved.analysisDeckKey;
        analysisStale = isStale;
        preferredLang = detectPreferredLanguage(request.userPrompt, request.preferredLangOverride);
        return {
          verifiedAnalysisDeckKey: resolved.analysisDeckKey,
          preferredLang,
        };
      }),
    }),
  );

  // A-02: 0-LLM deterministic preflight & conflict check
  registry.register(
    defineDeterministicNode({
      manifest: {
        nodeId: "A-02",
        version: "1.0.0",
        kind: "deterministic",
        responsibility: "Validate explicit constraints and catch mechanical conflicts in 0 LLM calls.",
        inputSchema: "A01VerifiedInput@1",
        outputSchema: "A02PreflightResult@1",
        dependencies: ["A-01"],
        cachePolicy: "none",
        timeoutMs: 3_000,
        failurePolicy: "abort-workflow",
        owner: "assistant",
      },
      inputSchema: z.object({ preferredLang: z.string() }),
      outputSchema: z.object({
        preflightRoute: z.enum(["clarify", "continue"]),
        skipLlmSearchPlan: z.boolean(),
      }),
      reads: { preferredLang: "LangCode@1" },
      writes: {
        preflightRoute: "RouteToken@1",
        skipLlmSearchPlan: "Boolean@1",
      },
      execute: () => {
        const pre = runAssistantPreflight({
          request,
          pack: verifiedRun!.handoff.assistantPack,
          db,
          preferredLang,
          liveMainboardOracleIds: liveDeckCounts
            ? new Set(liveDeckCounts.mainboard.keys())
            : undefined,
        });
        if (!pre.ok) {
          clarifyingQuestions = pre.clarifyingQuestions;
          clarifySummary = pre.summary;
          return { preflightRoute: "clarify", skipLlmSearchPlan: false };
        }
        keepOracleIds = pre.keepOracleIds;
        banOracleIds = pre.banOracleIds;
        // Merge DeckDecisionDossier protections & structured rejections deterministically
        if (deps.dossier) {
          for (const prot of deps.dossier.protectedCards) {
            keepOracleIds.add(prot.oracleId);
          }
          for (const rej of deps.dossier.rejectedCards) {
            if (rej.scope === "cut-rejected") {
              keepOracleIds.add(rej.oracleId);
            } else if (rej.scope === "add-rejected") {
              banOracleIds.add(rej.oracleId);
            }
          }
        }

        // Check whether a full cached candidate pool (>= 20 cards) from an earlier proposal turn
        // can be deterministically re-filtered (e.g. budget tightened / card rejected) to skip A-04.
        let canReuseCachedPool = false;
        if (
          deps.cachedCandidatePool &&
          deps.cachedCandidatePool.candidates.length >= 20 &&
          (!request.requestedAddNames || request.requestedAddNames.length === 0)
        ) {
          const pack = verifiedRun!.handoff.assistantPack;
          const existingDeckOracleIds = liveDeckCounts
            ? new Set<string>([
                ...liveDeckCounts.commanders.keys(),
                ...liveDeckCounts.mainboard.keys(),
              ])
            : new Set(pack.deckRoster.map((c) => c.oracleId));
          const rejectedIds = request.conversationContext?.rejectedOracleIds ?? [];
          const effectiveBans = new Set<string>([...banOracleIds, ...rejectedIds]);
          const refiltered = refilterCachedCandidatePool({
            cachedPool: deps.cachedCandidatePool,
            cardDataVersion: verifiedRun!.cardDataVersion,
            commanderPolicyVersion: verifiedRun!.commanderPolicyVersion,
            bracketPolicyVersion: verifiedRun!.bracketPolicyVersion,
            allowedColorIdentity: pack.assistantConstraints.allowedColorIdentity,
            existingDeckOracleIds,
            banOracleIds: effectiveBans,
            banCategories: new Set(effectiveBanCategoriesList),
            primaryGoal: request.primaryGoal,
            budget: effectiveBudget,
            minRemaining: 12,
          });
          if (refiltered.reusable) {
            reusedPoolCandidate = refiltered.pool;
            canReuseCachedPool = true;
            telemetry.reusedCachedPool = true;
          }
        }

        const skipPlan = pre.skipLlmSearchPlan || canReuseCachedPool;
        telemetry.skippedSearchPlan = skipPlan;
        return { preflightRoute: "continue", skipLlmSearchPlan: skipPlan };
      },
    }),
  );

  // A-03: Goal-scoped compact context builder + outbound privacy gate
  registry.register(
    defineDeterministicNode({
      manifest: {
        nodeId: "A-03",
        version: "1.0.0",
        kind: "deterministic",
        responsibility: "Build goal-scoped compact player-safe context with short refs and enforce outbound privacy gate.",
        inputSchema: "A02PreflightResult@1",
        outputSchema: "A03ContextResult@1",
        dependencies: ["A-02"],
        cachePolicy: "none",
        timeoutMs: 5_000,
        failurePolicy: "abort-workflow",
        owner: "assistant",
      },
      inputSchema: z.object({ skipLlmSearchPlan: z.boolean() }),
      outputSchema: z.object({
        searchRoute: z.enum(["skip-plan", "llm-plan"]),
      }),
      reads: { skipLlmSearchPlan: "Boolean@1" },
      writes: { searchRoute: "RouteToken@1" },
      execute: (input) => captureError(() => {
        hydratedContext = buildCompactAssistantContext({
          pack: verifiedRun!.handoff.assistantPack,
          report: verifiedRun!.handoff.report,
          request: {
            ...request,
            budget: effectiveBudget,
            banCategories: effectiveBanCategoriesList,
          },
          dossier: deps.dossier,
          keepOracleIds,
          banOracleIds,
          db,
          derivedIndexDb: deps.derivedIndexDb,
          liveDeckOverlay,
        });
        return {
          searchRoute: input.skipLlmSearchPlan ? "skip-plan" : "llm-plan",
        };
      }),
    }),
  );

  // A-04: Bounded LLM Call #1 — Candidate Search Plan & Semantic Clarification
  const a04Node: NodeDefinition = {
    manifest: {
      nodeId: "A-04",
      version: "1.0.0",
      kind: "semantic",
      responsibility: "Plan 1-6 whitelisted local card searches or identify semantic goal contradictions.",
      inputSchema: "A03ContextResult@1",
      outputSchema: "AssistantCandidateSearchPlan@1",
      dependencies: ["A-03"],
      cachePolicy: "none",
      timeoutMs: deps.searchPlanTimeoutMs ?? 120_000,
      failurePolicy: "abort-workflow",
      owner: "assistant",
    },
    inputSchema: z.object({ searchRoute: z.string() }),
    outputSchema: z.object({
      planRoute: z.enum(["clarify", "retrieve"]),
    }),
    reads: { searchRoute: "RouteToken@1" },
    writes: { planRoute: "RouteToken@1" },
    execute: async (_input, context) => captureAsyncError(async () => {
      const provider = deps.provider ?? context.modelProvider;
      if (!provider) {
        throw new AssistantWorkflowError(
          "MODEL_PROVIDER_UNAVAILABLE",
          "No LLM provider is configured on the server.",
          503,
        );
      }
      deps.onStage?.("planning-search", "Planning targeted local card database queries...");
      const messages = buildSearchPlanMessages({
        stableDeckSummaryText: hydratedContext!.stableDeckSummaryText,
        goalContextText: hydratedContext!.goalContextText,
        userConstraintText: hydratedContext!.userConstraintText,
        preferredLang,
        recentTurns: deps.recentTurns,
      });
      assertOutboundPromptPrivacySafe(messages);

      const response = await provider.generate({
        promptVersion: ASSISTANT_SEARCH_PLAN_PROMPT_VERSION,
        modelSnapshot: deps.modelSnapshot,
        messages,
        outputSchema: assistantCandidateSearchPlanSchema,
        maximumOutputTokens: deps.searchPlanMaxOutputTokens ?? 8_000,
        timeoutMs: deps.searchPlanTimeoutMs ?? 120_000,
        reasoningEffort: deps.reasoningProfile?.searchPlan,
        signal: deps.signal,
      });
      telemetry.llmCalls += 1;
      telemetry.searchPlanTokens = response.tokenUsage;
      searchPlan = response.output;

      if (searchPlan.outcome === "needs-clarification") {
        clarifyingQuestions =
          searchPlan.clarifyingQuestions.length > 0
            ? searchPlan.clarifyingQuestions
            : [
                preferredLang === "zhs" || preferredLang === "zht"
                  ? "请明确本次优先保留的策略方向与取舍条件。"
                  : "Please clarify which goal should take priority if your constraints conflict.",
              ];
        clarifySummary =
          preferredLang === "zhs" || preferredLang === "zht"
            ? "你的目标存在需要进一步确认的取舍，请先补充以下信息："
            : "Your request has a trade-off that needs clarification before selecting swaps:";
        return { planRoute: "clarify" };
      }

      return { planRoute: "retrieve" };
    }),
  };
  registry.register(a04Node);

  // A-05: Deterministic multi-source local candidate retrieval with hard filters
  registry.register(
    defineDeterministicNode({
      manifest: {
        nodeId: "A-05",
        version: "1.0.0",
        kind: "deterministic",
        responsibility: "Execute whitelisted local candidate search with Commander, color, ban, policy, and USD budget hard filters.",
        inputSchema: "A04SearchInput@1",
        outputSchema: "A05PoolResult@1",
        dependencies: ["A-03", "A-04"],
        cachePolicy: "none",
        timeoutMs: 10_000,
        failurePolicy: "abort-workflow",
        owner: "assistant",
      },
      inputSchema: z.object({}),
      outputSchema: z.object({
        poolRoute: z.enum(["empty", "generate"]),
      }),
      reads: {},
      writes: { poolRoute: "RouteToken@1" },
      execute: () => captureError(() => {
        if (deps.signal?.aborted) {
          throw new ModelProviderError("MODEL_CANCELLED", "Assistant request was cancelled.");
        }
        if (reusedPoolCandidate) {
          deps.onStage?.("refiltering-pool", "Re-filtering cached legal candidate pool...");
          candidatePool = reusedPoolCandidate;
          return {
            poolRoute: candidatePool.candidates.length === 0 ? "empty" : "generate",
          };
        }

        deps.onStage?.("searching-candidates", "Searching local card snapshot with hard filters...");
        const pack = verifiedRun!.handoff.assistantPack;
        const baselineQueries = buildDeterministicBaselineQueries({
          primaryGoal: request.primaryGoal,
          allowedColorIdentity: pack.assistantConstraints.allowedColorIdentity,
          missingInteractionAxes: pack.vulnerabilityProfile.missingInteractionAxes,
          hasAlwaysTappedLands: pack.deckRoster.some((c) => c.zone === "main" && c.isAlwaysTappedLand),
          hasNonUtilityAlwaysTappedLands: hydratedContext!.hasNonUtilityAlwaysTappedLands,
          dominantSubtype: pack.deckIdentity.archetypeProfile.dominantSubtype?.subtype ?? null,
          dominantSubtypeCount: pack.deckIdentity.archetypeProfile.dominantSubtype?.count ?? 0,
          needsLoopOutlet: hydratedContext!.deckAffinity.needsLoopOutlet,
          commanderForgeNeedSlugs:
            hydratedContext!.deckAffinity.forgeHintProfile?.commanderNeedSlugs.length
              ? hydratedContext!.deckAffinity.forgeHintProfile.commanderNeedSlugs
              : hydratedContext!.deckAffinity.forgeHintProfile?.deckTopNeeds
                  .filter((k) => k.startsWith("ability:"))
                  .map((k) => k.slice("ability:".length))
                  .slice(0, 3),
          requestedAddNames: request.requestedAddNames,
        });
        const mergedQueries = [
          ...(searchPlan?.queries ?? []),
          ...baselineQueries.filter(
            (bq) => !(searchPlan?.queries ?? []).some((sq) => sq.queryId === bq.queryId),
          ),
        ].slice(0, 8);

        const existingDeckOracleIds = liveDeckCounts
          ? new Set<string>([
              ...liveDeckCounts.commanders.keys(),
              ...liveDeckCounts.mainboard.keys(),
            ])
          : new Set(pack.deckRoster.map((c) => c.oracleId));
        const rejectedIds = request.conversationContext?.rejectedOracleIds ?? [];
        const effectiveBans = new Set<string>([...banOracleIds, ...rejectedIds]);
        const banCategories = new Set<AssistantBanCategory>(effectiveBanCategoriesList);

        candidatePool = assistantCandidatePoolSchema.parse(
          retrieveAssistantCandidates({
            db,
            derivedIndexDb: deps.derivedIndexDb,
            allowedColorIdentity: pack.assistantConstraints.allowedColorIdentity,
            existingDeckOracleIds,
            banOracleIds: effectiveBans,
            banCategories,
            primaryGoal: request.primaryGoal,
            budget: effectiveBudget,
            queries: mergedQueries,
            maybeboardNames: request.maybeboard?.map((e) => e.name),
            preferMaybeboard: request.preferMaybeboard,
            requestedAddNames: request.requestedAddNames,
            commanderPolicyVersion: verifiedRun!.commanderPolicyVersion,
            bracketPolicyVersion: verifiedRun!.bracketPolicyVersion,
            deckAffinity: hydratedContext!.deckAffinity,
            maxPoolSize: 36,
          }),
        );

        return {
          poolRoute: candidatePool.candidates.length === 0 ? "empty" : "generate",
        };
      }),
    }),
  );

  // A-06: Bounded LLM Call #2 — Two-layer Recommendation Pool + Symmetric Direction-Tagged Swap Plans
  const a06Node: NodeDefinition = {
    manifest: {
      nodeId: "A-06",
      version: "1.0.0",
      kind: "semantic",
      responsibility: "Generate grounded asymmetric Cut/Add recommendation pools and symmetric direction-tagged swap plans using short refs.",
      inputSchema: "A05PoolResult@1",
      outputSchema: "AssistantDraftOutput@1",
      dependencies: ["A-05"],
      cachePolicy: "none",
      timeoutMs: deps.proposalTimeoutMs ?? 180_000,
      failurePolicy: "abort-workflow",
      owner: "assistant",
    },
    inputSchema: z.object({ poolRoute: z.string() }),
    outputSchema: z.object({ draftReady: z.literal(true) }),
    reads: { poolRoute: "RouteToken@1" },
    writes: { draftReady: "Boolean@1" },
    execute: async (_input, context) => captureAsyncError(async () => {
      const provider = deps.provider ?? context.modelProvider;
      if (!provider) {
        throw new AssistantWorkflowError(
          "MODEL_PROVIDER_UNAVAILABLE",
          "No LLM provider is configured on the server.",
          503,
        );
      }
      deps.onStage?.("generating-proposals", "Generating grounded swap plans and recommendation pool...");
      const candidatePoolText = formatCompactCandidatePool(candidatePool!);
      const messages = buildProposalMessages({
        stableDeckSummaryText: hydratedContext!.stableDeckSummaryText,
        goalContextText: hydratedContext!.goalContextText,
        userConstraintText: hydratedContext!.userConstraintText,
        candidatePoolText,
        preferredLang,
        maxSwapPlans: request.maxSwapPlans,
        recentTurns: deps.recentTurns,
      });
      assertOutboundPromptPrivacySafe(messages);

      const response = await provider.generate({
        promptVersion: ASSISTANT_PROPOSAL_PROMPT_VERSION,
        modelSnapshot: deps.modelSnapshot,
        messages,
        outputSchema: assistantDraftOutputSchema,
        maximumOutputTokens: deps.proposalMaxOutputTokens ?? 16_000,
        timeoutMs: deps.proposalTimeoutMs ?? 180_000,
        reasoningEffort: deps.reasoningProfile?.proposal,
        signal: deps.signal,
      });
      telemetry.llmCalls += 1;
      telemetry.proposalTokens = response.tokenUsage;
      draftOutput = response.output;
      return { draftReady: true };
    }),
  };
  registry.register(a06Node);

  // A-07: Deterministic short-ref resolution, strict validation, localized preview hydration, & inbound privacy gate
  registry.register(
    defineDeterministicNode({
      manifest: {
        nodeId: "A-07",
        version: "1.0.0",
        kind: "deterministic",
        responsibility: "Validate references/rules/budget, hydrate localized card previews & rich text links, and enforce inbound privacy gate.",
        inputSchema: "AssistantDraftOutput@1",
        outputSchema: "AssistantProposalSet@1",
        dependencies: ["A-02", "A-04", "A-05", "A-06"],
        cachePolicy: "none",
        timeoutMs: 10_000,
        failurePolicy: "abort-workflow",
        owner: "assistant",
      },
      inputSchema: z.object({}).passthrough(),
      outputSchema: z.object({ proposalSet: assistantProposalSetSchema }),
      reads: {},
      writes: { proposalSet: "AssistantProposalSet@1" },
      execute: () => captureError(() => {
        const run = verifiedRun!;
        const pack = run.handoff.assistantPack;
        const proposalSetId = `pset-${Date.now().toString(36)}-${crypto.randomBytes(6).toString("hex")}`;
        const createdAt = new Date().toISOString();

        const baseMeta = {
          schemaVersion: "AssistantProposalSet@1" as const,
          proposalSetId,
          responseLang: preferredLang,
          baseAnalysisDeckKey: run.analysisDeckKey,
          currentAnalysisDeckKey,
          analysisStale,
          baseSnapshotHash: run.snapshotHash,
          analysisRunId: run.runId,
          assistantPackHash: run.handoff.assistantPackHash,
          cardDataVersion: run.cardDataVersion,
          commanderPolicyVersion: run.commanderPolicyVersion,
          bracketPolicyVersion: run.bracketPolicyVersion,
          requestHash,
          poolHash: candidatePool?.poolHash ?? null,
          workflowVersion: ASSISTANT_WORKFLOW_VERSION,
          executionKind: deps.executionKind,
          privacyVerifiedZeroLeaks: true as const,
          createdAt,
        };

        // Branch 1: Needs Clarification (from A-02 or A-04)
        if (clarifyingQuestions.length > 0 && !draftOutput) {
          const out = assistantProposalSetSchema.parse({
            ...baseMeta,
            outcome: "needs-clarification",
            overview: clarifySummary,
            overviewSegments: [{ type: "text", text: clarifySummary }],
            clarifyingQuestions,
            noCandidateReason: null,
            coverageNote: null,
            recommendedCuts: [],
            recommendedAdds: [],
            swapPlans: [],
            cardPreviews: {},
          });
          assertInboundProposalSetPrivacySafe(out);
          return { proposalSet: out };
        }

        // Branch 2: No Candidates (from A-05)
        if (candidatePool && candidatePool.candidates.length === 0 && !draftOutput) {
          const isZh = preferredLang === "zhs" || preferredLang === "zht";
          const reason = isZh
            ? "在当前颜色身份、Commander 合法性、禁牌与硬预算限制下，本地卡库未找到符合条件的候选牌。建议适当放宽预算或调整查询约束。"
            : "No local cards satisfied all hard constraints (Commander legality, color identity, bans, policy filters, and USD budget). Consider relaxing budget or narrowing restrictions.";
          const out = assistantProposalSetSchema.parse({
            ...baseMeta,
            outcome: "no-candidates",
            overview: reason,
            overviewSegments: [{ type: "text", text: reason }],
            clarifyingQuestions: [],
            noCandidateReason: reason,
            coverageNote: null,
            recommendedCuts: [],
            recommendedAdds: [],
            swapPlans: [],
            cardPreviews: {},
          });
          assertInboundProposalSetPrivacySafe(out);
          return { proposalSet: out };
        }

        // Branch 3: Hydrate & strictly validate Draft Output (from A-06)
        const draft = draftOutput!;
        const refMap = new Map<string, ShortRefEntry>(hydratedContext!.deckShortRefMap);
        const candByRef = new Map(candidatePool!.candidates.map((c) => [c.shortRef, c]));
        for (const cand of candidatePool!.candidates) {
          refMap.set(cand.shortRef, {
            shortRef: cand.shortRef,
            oracleId: cand.oracleId,
            canonicalName: cand.name,
            zone: "candidate",
          });
        }

        const allMentionedOracles = new Set<string>();
        const parseAndVerifyMentions = (text: string) => {
          const parsed = parseRichCardMentions(text, refMap);
          if (parsed.unknownRefs.length > 0) {
            throw new AssistantWorkflowError(
              "MODEL_REFERENCE_INVALID",
              `Model referenced unknown card short ref(s): ${parsed.unknownRefs.join(", ")}.`,
              422,
              { unknownRefs: parsed.unknownRefs },
            );
          }
          for (const oid of parsed.referencedOracleIds) allMentionedOracles.add(oid);
          return parsed.segments;
        };

        const resolveEvidence = (refs: readonly string[]) =>
          refs.map((eid) => {
            const found = hydratedContext!.evidenceRefMap.get(eid);
            if (!found) {
              throw new AssistantWorkflowError(
                "MODEL_REFERENCE_INVALID",
                `Model cited unknown or disallowed evidence reference "${eid}".`,
                422,
                { evidenceRef: eid },
              );
            }
            return found;
          });

        const overviewSegments = parseAndVerifyMentions(draft.overview);

        // Layer 1A: Recommended Cuts (asymmetric)
        const recommendedCuts: AssistantRecommendedCut[] = draft.recommendedCuts.map((item) => {
          const deckEntry = hydratedContext!.deckShortRefMap.get(item.ref);
          if (!deckEntry) {
            throw new AssistantWorkflowError(
              "MODEL_REFERENCE_INVALID",
              `Recommended cut ref "${item.ref}" does not exist in deck roster.`,
              422,
            );
          }
          if (keepOracleIds.has(deckEntry.oracleId)) {
            throw new AssistantWorkflowError(
              "MODEL_SWAP_INVALID",
              `Model recommended cutting protected card ${deckEntry.canonicalName}.`,
              422,
            );
          }
          allMentionedOracles.add(deckEntry.oracleId);
          return {
            oracleId: deckEntry.oracleId,
            name: deckEntry.canonicalName,
            maxCutQty: item.maxCutQty,
            directions: item.directions,
            reason: item.reason,
            reasonSegments: parseAndVerifyMentions(item.reason),
            evidenceRefs: resolveEvidence(item.evidenceRefs),
            impactWarnings: computeCutImpactWarnings(deckEntry.oracleId, pack),
          };
        });

        // Layer 1B: Recommended Adds (asymmetric)
        const recommendedAdds: AssistantRecommendedAdd[] = draft.recommendedAdds.map((item) => {
          const cand = candByRef.get(item.ref);
          if (!cand) {
            throw new AssistantWorkflowError(
              "MODEL_REFERENCE_INVALID",
              `Recommended add ref "${item.ref}" does not exist in filtered candidate pool.`,
              422,
            );
          }
          allMentionedOracles.add(cand.oracleId);
          const synergyWithOracleIds = item.synergyRefs.map((sRef) => {
            const deckRef = hydratedContext!.deckShortRefMap.get(sRef);
            if (!deckRef) {
              throw new AssistantWorkflowError(
                "MODEL_REFERENCE_INVALID",
                `Synergy ref "${sRef}" does not exist in deck roster.`,
                422,
              );
            }
            allMentionedOracles.add(deckRef.oracleId);
            return deckRef.oracleId;
          });
          return {
            oracleId: cand.oracleId,
            name: cand.name,
            directions: item.directions,
            reason: item.reason,
            reasonSegments: parseAndVerifyMentions(item.reason),
            synergyWithOracleIds,
            tradeoff: item.tradeoff,
            tradeoffSegments: parseAndVerifyMentions(item.tradeoff),
            evidenceRefs: resolveEvidence(item.evidenceRefs),
            source: cand.source,
            priceUsd: cand.priceUsd,
          };
        });

        // Layer 2: Strictly Symmetric Direction-Tagged Swap Plans
        const effectiveBanCategories = new Set<AssistantBanCategory>(effectiveBanCategoriesList);
        if (request.primaryGoal === "lower-bracket-or-power") {
          effectiveBanCategories.add("game-changers");
          effectiveBanCategories.add("permanent-fast-mana");
          effectiveBanCategories.add("extra-turns");
          effectiveBanCategories.add("mass-land-denial");
        }

        deps.onStage?.("validating-proposals", "Running deterministic legality, budget, and preview checks...");

        const swapPlans: AssistantSwapPlan[] = draft.swapPlans.map((plan, idx) => {
          const cuts = plan.cuts.map((c) => {
            const deckRef = hydratedContext!.deckShortRefMap.get(c.ref);
            if (!deckRef) {
              throw new AssistantWorkflowError(
                "MODEL_REFERENCE_INVALID",
                `Swap plan "${plan.planKey}" cut ref "${c.ref}" not found in deck roster.`,
                422,
              );
            }
            allMentionedOracles.add(deckRef.oracleId);
            return { oracleId: deckRef.oracleId, name: deckRef.canonicalName, quantity: c.quantity };
          });
          const adds = plan.adds.map((a) => {
            const cand = candByRef.get(a.ref);
            if (!cand) {
              throw new AssistantWorkflowError(
                "MODEL_REFERENCE_INVALID",
                `Swap plan "${plan.planKey}" add ref "${a.ref}" not found in filtered candidate pool.`,
                422,
              );
            }
            allMentionedOracles.add(cand.oracleId);
            return { oracleId: cand.oracleId, name: cand.name, quantity: a.quantity };
          });

          const { validation, delta } = validateSwapSelection({
            db,
            pack,
            cuts,
            adds,
            keepOracleIds,
            banOracleIds,
            banCategories: effectiveBanCategories,
            budget: effectiveBudget,
            hasCompanions: (request.companions?.length ?? 0) > 0,
            bracketPolicyVersion: run.bracketPolicyVersion,
            liveDeckCounts: liveDeckCounts ?? undefined,
          });

          // Fail-fast during development: any invalid swap plan fails the run explicitly.
          if (!validation.valid) {
            throw new AssistantWorkflowError(
              "MODEL_SWAP_INVALID",
              `Swap plan "${plan.title}" failed deterministic validation: ${validation.errors.map((e) => `${e.code}: ${e.message}`).join("; ")}`,
              422,
              { planKey: plan.planKey, errors: validation.errors },
            );
          }

          return {
            planId: `${proposalSetId}:plan:${idx + 1}:${plan.planKey}`,
            title: plan.title,
            direction: plan.direction,
            mutuallyExclusiveGroup: plan.mutuallyExclusiveGroup ?? null,
            cuts,
            adds,
            planRationale: plan.planRationale,
            planRationaleSegments: parseAndVerifyMentions(plan.planRationale),
            caveats: plan.caveats,
            deterministicDelta: delta,
            validation,
          };
        });

        const cardPreviews = resolveLocalizedCardPreviews(
          db,
          [...allMentionedOracles],
          preferredLang,
          candidatePool!.priceSnapshotDate,
        );

        const out = assistantProposalSetSchema.parse({
          ...baseMeta,
          outcome: draft.outcome,
          responseLang: draft.responseLang || preferredLang,
          overview: draft.overview,
          overviewSegments,
          clarifyingQuestions: [],
          noCandidateReason: null,
          coverageNote: draft.coverageNote ?? null,
          recommendedCuts,
          recommendedAdds,
          swapPlans,
          cardPreviews,
        });

        assertInboundProposalSetPrivacySafe(out);
        return { proposalSet: out };
      }),
    }),
  );

  const compiled = compileWorkflow(ASSISTANT_WORKFLOW_V1, registry);
  let exec;
  try {
    exec = await executeWorkflow(
      compiled,
      { request },
      {
        clock: new SystemClock(),
        checkpoints: new InMemoryCheckpointStore(),
        runs: new InMemoryRunStore(),
        modelProvider: deps.provider,
      },
    );
  } catch (error) {
    if (lastDomainError) throw lastDomainError;
    throw error;
  }
  telemetry.durationMs = Math.max(0, Math.round(performance.now() - startedAt));
  return {
    proposalSet: assistantProposalSetSchema.parse(exec.values.proposalSet),
    telemetry,
    candidatePool,
  };
}
