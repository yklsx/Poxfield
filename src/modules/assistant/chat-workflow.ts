import crypto from "node:crypto";
import type Database from "better-sqlite3";
import { z } from "zod";
import { getDb } from "@/lib/cards";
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
  type ModelTokenUsage,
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
import {
  applyDossierPatchDeterministically,
  createInitialDecisionDossier,
  decideDeterministicTurnRoute,
  extractInlineConstraintsFromMessage,
  extractMentionedCardFacts,
  formatMentionedCardFacts,
  formatSuspectSlotsForPrompt,
  scanSuspectDeckSlots,
} from "./card-facts";
import { resolveLocalizedCardPreviews } from "./card-preview";
import {
  buildCompactAssistantContext,
  formatCompactCandidatePool,
  type LiveDeckContextOverlay,
} from "./context-builder";
import {
  ASSISTANT_CHAT_WORKFLOW_ID,
  ASSISTANT_CHAT_WORKFLOW_VERSION,
  advisorTurnMetadataSchema,
  assistantChatRequestSchema,
  assistantChatTurnResultSchema,
  type AdvisorTurnMetadata,
  type AssistantBanCategory,
  type AssistantCandidatePool,
  type AssistantChatRequest,
  type AssistantChatTurnResult,
  type AssistantGoalTag,
  type AssistantProposalSet,
  type AssistantReasoningProfile,
  type DeckDecisionDossier,
  type LocalizedCardPreview,
} from "./contracts";
import { searchLocalCards } from "./retrieval/card-search-tool";
import {
  assertInboundChatTurnPrivacySafe,
  assertOutboundPromptPrivacySafe,
  assertTextChunkPrivacySafe,
} from "./privacy-gate";
import {
  ADVISOR_METADATA_DELIMITER,
  ASSISTANT_ADVISOR_CHAT_PROMPT_VERSION,
  buildAdvisorChatMessages,
} from "./prompts";
import {
  detectPreferredLanguage,
  parseRichCardMentionsBestEffort,
  type ShortRefEntry,
} from "./rich-text";
import {
  AssistantWorkflowError,
  executeAssistantProposalWorkflow,
} from "./workflow";

export type AssistantChatStreamEvent =
  | { type: "stage"; stage: string; message: string }
  | { type: "text-delta"; text: string }
  | { type: "dossier-update"; dossier: DeckDecisionDossier }
  | { type: "proposal-ready"; proposalSet: AssistantProposalSet }
  | { type: "done"; result: AssistantChatTurnResult };

/**
 * Declarative LangGraph.js V2 Conversational Advisor Workflow (`ASSISTANT_WORKFLOW_V2`).
 * - C-01: Authoritative verification, soft-stale live deck overlay, dossier normalization.
 * - C-02: Deterministic pre-router + mentioned card facts + suspect slot scanner (<5ms, 0-LLM).
 * - C-03: Conversational Advisor Backbone (single lightweight streamed LLM turn).
 * - C-05: On-demand Proposal Channel (delegates to A-04 -> A-07 / cached pool reuse).
 * - C-04: Terminal best-effort card preview hydration & mandatory inbound privacy gate.
 */
export const ASSISTANT_WORKFLOW_V2: WorkflowDefinition = {
  workflowId: ASSISTANT_CHAT_WORKFLOW_ID,
  version: ASSISTANT_CHAT_WORKFLOW_VERSION,
  inputChannels: {
    request: "AssistantChatRequest@1",
  },
  nodes: [
    { nodeId: "C-01", version: "2.0.0" },
    { nodeId: "C-02", version: "2.0.0" },
    { nodeId: "C-03", version: "2.0.0" },
    { nodeId: "C-05", version: "2.0.0" },
    { nodeId: "C-04", version: "2.0.0" },
  ],
  edges: [
    { from: "C-01", to: "C-02" },
    {
      from: "C-02",
      to: "C-03",
      condition: { path: "entryRoute", operator: "equals", value: "conversational" },
    },
    {
      from: "C-02",
      to: "C-05",
      condition: { path: "entryRoute", operator: "equals", value: "proposal-direct" },
    },
    {
      from: "C-03",
      to: "C-04",
      condition: { path: "chatNextRoute", operator: "equals", value: "reply-only" },
    },
    {
      from: "C-03",
      to: "C-05",
      condition: { path: "chatNextRoute", operator: "equals", value: "invoke-proposal" },
    },
    { from: "C-05", to: "C-04" },
  ],
  parallelGroups: [],
  entryNodeId: "C-01",
  terminalNodeId: "C-04",
  terminalNodeIds: ["C-04"],
  budgets: {
    maxNodeExecutions: 6,
    maxParallelism: 1,
    maxDurationMs: 240_000,
  },
};

export type AssistantChatExecutionDeps = {
  db?: Database.Database;
  derivedIndexDb?: Database.Database;
  analysisStore?: WorkbenchAnalysisStore;
  provider?: ModelProvider;
  modelSnapshot: string;
  executionKind: "provider-api" | "deterministic-mock" | "authorized-dev-subagent";
  signal?: AbortSignal;
  reasoningProfile?: AssistantReasoningProfile;
  chatMaxOutputTokens?: number;
  chatTimeoutMs?: number;
  searchPlanMaxOutputTokens?: number;
  searchPlanTimeoutMs?: number;
  proposalMaxOutputTokens?: number;
  proposalTimeoutMs?: number;
  onEvent?: (event: AssistantChatStreamEvent) => void;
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

const INTERNAL_ROSTER_TAG_LEAK_RX =
  /\s*(?:\/?\s*\[(?:COMBO-CORE|LOOP-PIECE|ENGINE-MEMBER|ENGINE-FUEL|TAPPED-UTILITY|ALT-COST\/CYCLING|SYNERGY-ANCHOR|PLAN-KEY|BRACKET-LEVER|BOTTLENECK)\])+/g;

function sanitizeInternalRosterTagsForPlayer(text: string): string {
  return text
    .replace(INTERNAL_ROSTER_TAG_LEAK_RX, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([，。、；：！？,.!?;:])/g, "$1");
}

function parseAdvisorRawOutput(rawText: string): {
  replyText: string;
  metadata: AdvisorTurnMetadata | null;
} {
  const delimIdx = rawText.indexOf(ADVISOR_METADATA_DELIMITER);
  if (delimIdx === -1) {
    return { replyText: sanitizeInternalRosterTagsForPlayer(rawText.trim()), metadata: null };
  }
  const replyText = sanitizeInternalRosterTagsForPlayer(rawText.slice(0, delimIdx).trim());
  const metaRaw = rawText
    .slice(delimIdx + ADVISOR_METADATA_DELIMITER.length)
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  if (!metaRaw) return { replyText, metadata: null };

  // Extract the first balanced JSON object defensively
  const start = metaRaw.indexOf("{");
  const end = metaRaw.lastIndexOf("}");
  const jsonSlice = start >= 0 && end > start ? metaRaw.slice(start, end + 1) : metaRaw;
  try {
    const parsed = JSON.parse(jsonSlice);
    const validated = advisorTurnMetadataSchema.safeParse(parsed);
    if (validated.success) {
      return { replyText, metadata: validated.data };
    }
    return { replyText, metadata: null };
  } catch {
    return { replyText, metadata: null };
  }
}

function resolveEffectiveGoal(
  request: AssistantChatRequest,
  dossier: DeckDecisionDossier,
  inferredGoal?: AssistantGoalTag | null,
): AssistantGoalTag {
  if (request.primaryGoal) return request.primaryGoal;
  if (inferredGoal) return inferredGoal;
  if (dossier.primaryGoals.length > 0) return dossier.primaryGoals[0];
  if (dossier.targetBracket && dossier.targetBracket.bracket <= 2) return "lower-bracket-or-power";
  if (dossier.budget) return "budget-control";
  return "improve-consistency";
}

export async function executeAssistantChatWorkflow(
  rawRequest: unknown,
  deps: AssistantChatExecutionDeps,
): Promise<AssistantChatTurnResult> {
  const startedAt = performance.now();
  const request = assistantChatRequestSchema.parse(rawRequest);
  const db = deps.db ?? getDb();
  if (!db) {
    throw new AssistantWorkflowError(
      "DATA_VERSION_MISMATCH",
      "The local card database is unavailable.",
      503,
    );
  }

  let verifiedRun: {
    runId: string;
    analysisDeckKey: string;
    snapshotHash: string;
    cardDataVersion: string;
    commanderPolicyVersion: string;
    bracketPolicyVersion: string;
    handoff: Module4Handoff;
  } | null = null;
  let currentAnalysisDeckKey = "";
  let analysisStale = false;
  let preferredLang = "en";
  let liveMainboardOracles: Set<string> | undefined = undefined;
  let liveDeckOverlay: LiveDeckContextOverlay | null = null;
  let dossier: DeckDecisionDossier | null = null;
  let hydratedContext: ReturnType<typeof buildCompactAssistantContext> | null = null;
  let mentionedFactsText: string | null = null;
  let suspectSlotsText: string | null = null;
  let effectiveRoute: "conversational" | "proposal-direct" | "chat-then-proposal" = "conversational";
  let replyText = "";
  let inferredGoal: AssistantGoalTag | null = null;
  let proposalSet: AssistantProposalSet | null = null;
  let candidatePool: AssistantCandidatePool | null = request.cachedCandidatePool ?? null;
  let quickSearchPool: AssistantCandidatePool | null = null;
  let llmCalls = 0;
  let reusedCachedPool = false;
  let skippedSearchPlan = false;
  let ttftMs: number | null = null;
  let chatTokens: ModelTokenUsage | undefined = undefined;
  let searchPlanTokens: ModelTokenUsage | undefined = undefined;
  let proposalTokens: ModelTokenUsage | undefined = undefined;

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

  // C-01: Authoritative verification, soft-stale overlay, language & dossier normalization
  registry.register(
    defineDeterministicNode({
      manifest: {
        nodeId: "C-01",
        version: "2.0.0",
        kind: "deterministic",
        responsibility:
          "Verify analysis run, compute live deck overlay, detect language, and normalize DeckDecisionDossier@1.",
        inputSchema: "AssistantChatRequest@1",
        outputSchema: "C01VerifiedChat@1",
        dependencies: [],
        cachePolicy: "none",
        timeoutMs: 5_000,
        failurePolicy: "abort-workflow",
        owner: "assistant",
      },
      inputSchema: z.object({ request: assistantChatRequestSchema }),
      outputSchema: z.object({ preferredLang: z.string() }),
      reads: { request: "AssistantChatRequest@1" },
      writes: { preferredLang: "LangCode@1" },
      execute: () =>
        captureError(() => {
          if (deps.signal?.aborted) {
            throw new ModelProviderError("MODEL_CANCELLED", "Assistant request was cancelled.");
          }
          deps.onEvent?.({
            type: "stage",
            stage: "hydrating-facts",
            message: "Verifying deck snapshot and loading analysis facts...",
          });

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
                `Analysis run ${row.runId} is not complete (status: ${row.status}).`,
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
              "Current deck cards do not match the analyzed snapshot.",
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
          liveMainboardOracles = new Set(liveMainMap.keys());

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
              const rows = db
                .prepare(
                  `SELECT oracle_id, name FROM cards WHERE oracle_id IN (${addedOracleIds.map(() => "?").join(",")})`,
                )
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
          preferredLang = detectPreferredLanguage(
            request.userMessage || request.recentTurns[request.recentTurns.length - 1]?.summary || "",
            request.preferredLangOverride,
          );

          // Initialize or normalize DeckDecisionDossier@1 with current commanders,
          // explicit request overrides, AND deterministic inline constraints parsed from userMessage
          // (so even `proposal-direct` turns strictly enforce explicit "$15" / "Bracket 3" constraints!).
          const baseDossier = request.dossier
            ? structuredClone(request.dossier)
            : createInitialDecisionDossier(
                request.deckId,
                authoritative.handoff.assistantPack.deckIdentity.commanders,
              );
          const inlineConstraints = extractInlineConstraintsFromMessage(request.userMessage);
          if (request.budget) {
            baseDossier.budget = request.budget;
          } else if (inlineConstraints.budget) {
            baseDossier.budget = inlineConstraints.budget;
          }
          if (inlineConstraints.targetBracket !== undefined) {
            const nowIso = new Date().toISOString();
            baseDossier.targetBracket = {
              bracket: inlineConstraints.targetBracket,
              confirmedAt: nowIso,
            };
            for (const q of baseDossier.openQuestions) {
              if (q.status === "open" && q.topic === "bracket") {
                q.status = "answered";
                q.answerSummary = `Confirmed Bracket ${inlineConstraints.targetBracket}`;
                q.updatedAt = nowIso;
              }
            }
          }
          if (inlineConstraints.budget) {
            const nowIso = new Date().toISOString();
            for (const q of baseDossier.openQuestions) {
              if (q.status === "open" && q.topic === "budget") {
                q.status = "answered";
                q.answerSummary = `Confirmed USD cap`;
                q.updatedAt = nowIso;
              }
            }
          }
          if (request.banCategories && request.banCategories.length > 0) {
            baseDossier.banCategories = [
              ...new Set([...baseDossier.banCategories, ...request.banCategories]),
            ].slice(0, 5);
          }
          dossier = baseDossier;

          return { preferredLang };
        }),
    }),
  );

  // C-02: Deterministic pre-router + card fact extractor + suspect slot scanner (<5ms, 0-LLM)
  registry.register(
    defineDeterministicNode({
      manifest: {
        nodeId: "C-02",
        version: "2.0.0",
        kind: "deterministic",
        responsibility:
          "Extract mentioned card facts and suspect deck slots deterministically and route conversational vs direct proposal turns.",
        inputSchema: "C01VerifiedChat@1",
        outputSchema: "C02PreRouteResult@1",
        dependencies: ["C-01"],
        cachePolicy: "none",
        timeoutMs: 5_000,
        failurePolicy: "abort-workflow",
        owner: "assistant",
      },
      inputSchema: z.object({ preferredLang: z.string() }),
      outputSchema: z.object({
        entryRoute: z.enum(["conversational", "proposal-direct"]),
      }),
      reads: { preferredLang: "LangCode@1" },
      writes: { entryRoute: "RouteToken@1" },
      execute: () =>
        captureError(() => {
          const pack = verifiedRun!.handoff.assistantPack;
          const report = verifiedRun!.handoff.report;
          const activeGoal = resolveEffectiveGoal(request, dossier!);

          const keepSet = new Set<string>([
            ...pack.deckIdentity.commanders.map((c) => c.oracleId),
            ...(request.keepOracleIds ?? []),
            ...dossier!.protectedCards.map((c) => c.oracleId),
            ...dossier!.rejectedCards
              .filter((r) => r.scope === "cut-rejected")
              .map((r) => r.oracleId),
          ]);
          const banSet = new Set<string>([
            ...(request.banOracleIds ?? []),
            ...dossier!.rejectedCards
              .filter((r) => r.scope === "add-rejected")
              .map((r) => r.oracleId),
          ]);

          hydratedContext = buildCompactAssistantContext({
            pack,
            report,
            request: {
              primaryGoal: activeGoal,
              secondaryGoals: request.secondaryGoals,
              budget: request.budget ?? dossier!.budget,
              banCategories: [
                ...new Set([...(request.banCategories ?? []), ...dossier!.banCategories]),
              ],
              maxSwapPlans: request.maxSwapPlans,
              maxTotalSwappedCards: request.maxTotalSwappedCards,
              preferMaybeboard: request.preferMaybeboard,
              userPrompt: request.userMessage,
              conversationContext: undefined,
            },
            dossier: dossier!,
            keepOracleIds: keepSet,
            banOracleIds: banSet,
            db,
            derivedIndexDb: deps.derivedIndexDb,
            liveDeckOverlay,
          });

          const mentionedFacts = extractMentionedCardFacts({
            userMessage: request.userMessage,
            pack,
            report,
            db,
            deckShortRefMap: hydratedContext.deckShortRefMap,
            oracleToDeckRef: hydratedContext.oracleToDeckRef,
            functionalTagsByOracle: hydratedContext.functionalTagsByOracle,
          });
          mentionedFactsText = formatMentionedCardFacts(mentionedFacts);

          const suspectSlots = scanSuspectDeckSlots({
            pack,
            report,
            db,
            oracleToDeckRef: hydratedContext.oracleToDeckRef,
            functionalTagsByOracle: hydratedContext.functionalTagsByOracle,
            protectedOracleIds: keepSet,
            liveMainboardOracleIds: liveMainboardOracles,
            primaryGoal: activeGoal,
            targetBracket: dossier!.targetBracket?.bracket,
          });
          suspectSlotsText = formatSuspectSlotsForPrompt(suspectSlots);

          const route = decideDeterministicTurnRoute({
            request,
            dossier: dossier!,
          });
          effectiveRoute = route;
          return { entryRoute: route };
        }),
    }),
  );

  // C-03: Conversational Advisor Backbone (single lightweight streamed LLM turn)
  const c03Node: NodeDefinition = {
    manifest: {
      nodeId: "C-03",
      version: "2.0.0",
      kind: "semantic",
      responsibility:
        "Conduct bidirectional Commander advisor conversation (clarify, explain cards, challenge suspect slots, update Decision Dossier) with SSE streaming.",
      inputSchema: "C02PreRouteResult@1",
      outputSchema: "C03AdvisorResult@1",
      dependencies: ["C-02"],
      cachePolicy: "none",
      timeoutMs: deps.chatTimeoutMs ?? 90_000,
      failurePolicy: "abort-workflow",
      owner: "assistant",
    },
    inputSchema: z.object({ entryRoute: z.string() }),
    outputSchema: z.object({
      chatNextRoute: z.enum(["reply-only", "invoke-proposal"]),
    }),
    reads: { entryRoute: "RouteToken@1" },
    writes: { chatNextRoute: "RouteToken@1" },
    execute: async (_input, context) =>
      captureAsyncError(async () => {
        const provider = deps.provider ?? context.modelProvider;
        if (!provider) {
          throw new AssistantWorkflowError(
            "MODEL_PROVIDER_UNAVAILABLE",
            "No LLM provider is configured on the server.",
            503,
          );
        }
        deps.onEvent?.({
          type: "stage",
          stage: "advisor-streaming",
          message: "Advisor is analyzing your deck and replying...",
        });

        const runAdvisorCall = async (
          quickSearchResultsText?: string | null,
          priorSearchDraftText?: string | null,
        ) => {
          const messages = buildAdvisorChatMessages({
            stableDeckSummaryText: hydratedContext!.stableDeckSummaryText,
            recentTurns: request.recentTurns,
            dynamicTurnContextText: hydratedContext!.userConstraintText,
            mentionedCardFactsText: mentionedFactsText,
            suspectSlotsText: suspectSlotsText,
            preferredLang,
            canInvokeProposal: request.mode !== "chat-only",
            canQuickSearch: !quickSearchResultsText,
            quickSearchResultsText,
            priorSearchDraftText,
          });
          assertOutboundPromptPrivacySafe(messages);

          let rawOut = "";
          if (provider.generateTextStream) {
            const guardTailLen = ADVISOR_METADATA_DELIMITER.length + 28;
            let pending = "";
            let delimiterSeen = false;
            let emittedTailOverlap = "";

            const flushSafeProse = (textToEmit: string) => {
              if (!textToEmit) return;
              const cleaned = sanitizeInternalRosterTagsForPlayer(textToEmit);
              if (!cleaned) return;
              assertTextChunkPrivacySafe(emittedTailOverlap + cleaned, "inbound-ui");
              emittedTailOverlap = (emittedTailOverlap + cleaned).slice(-64);
              deps.onEvent?.({ type: "text-delta", text: cleaned });
            };

            for await (const ev of provider.generateTextStream({
              promptVersion: ASSISTANT_ADVISOR_CHAT_PROMPT_VERSION,
              modelSnapshot: deps.modelSnapshot,
              messages,
              maximumOutputTokens:
                deps.chatMaxOutputTokens ??
                (deps.reasoningProfile?.chat === "none" ? 2_400 : 6_000),
              timeoutMs: deps.chatTimeoutMs ?? 90_000,
              temperature: 0.3,
              reasoningEffort: deps.reasoningProfile?.chat,
              signal: deps.signal,
            })) {
              if (ev.type === "delta") {
                rawOut += ev.text;
                if (!delimiterSeen) {
                  pending += ev.text;
                  const dIdx = pending.indexOf(ADVISOR_METADATA_DELIMITER);
                  if (dIdx >= 0) {
                    delimiterSeen = true;
                    flushSafeProse(pending.slice(0, dIdx));
                    pending = "";
                  } else if (pending.length > guardTailLen) {
                    const safeChunk = pending.slice(0, pending.length - guardTailLen);
                    pending = pending.slice(pending.length - guardTailLen);
                    flushSafeProse(safeChunk);
                  }
                }
              } else if (ev.type === "done") {
                llmCalls += 1;
                chatTokens = chatTokens
                  ? {
                      input: chatTokens.input + ev.tokenUsage.input,
                      output: chatTokens.output + ev.tokenUsage.output,
                      ...(chatTokens.reasoning !== undefined || ev.tokenUsage.reasoning !== undefined
                        ? { reasoning: (chatTokens.reasoning ?? 0) + (ev.tokenUsage.reasoning ?? 0) }
                        : {}),
                      ...(chatTokens.cachedInput !== undefined || ev.tokenUsage.cachedInput !== undefined
                        ? { cachedInput: (chatTokens.cachedInput ?? 0) + (ev.tokenUsage.cachedInput ?? 0) }
                        : {}),
                    }
                  : ev.tokenUsage;
                if (ttftMs === null) ttftMs = ev.ttftMs;
                if (!delimiterSeen && pending.length > 0) {
                  const dIdx = pending.indexOf(ADVISOR_METADATA_DELIMITER);
                  flushSafeProse(dIdx >= 0 ? pending.slice(0, dIdx) : pending);
                  pending = "";
                }
              }
            }
          } else {
            const fallbackSchema = z.object({
              reply: z.string(),
              metadata: advisorTurnMetadataSchema.optional(),
            });
            const res = await provider.generate({
              promptVersion: ASSISTANT_ADVISOR_CHAT_PROMPT_VERSION,
              modelSnapshot: deps.modelSnapshot,
              messages,
              outputSchema: fallbackSchema,
              maximumOutputTokens:
                deps.chatMaxOutputTokens ??
                (deps.reasoningProfile?.chat === "none" ? 2_400 : 6_000),
              timeoutMs: deps.chatTimeoutMs ?? 90_000,
              reasoningEffort: deps.reasoningProfile?.chat,
              signal: deps.signal,
            });
            llmCalls += 1;
            chatTokens = res.tokenUsage;
            rawOut = res.output.metadata
              ? `${res.output.reply}\n${ADVISOR_METADATA_DELIMITER}\n${JSON.stringify(res.output.metadata)}`
              : res.output.reply;
            assertTextChunkPrivacySafe(res.output.reply, "inbound-ui");
            deps.onEvent?.({ type: "text-delta", text: res.output.reply });
          }
          return parseAdvisorRawOutput(rawOut);
        };

        let { replyText: parsedReply, metadata } = await runAdvisorCall(null);

        // Position 2: On-demand bounded 1-step deterministic local card lookup inside C-03 chat!
        // Runs in <25ms (0 extra latency from DB), grounds chat recommendations in real local
        // cards with exact USD prices & localized hover card previews.
        if (
          metadata?.nextAction === "search-cards" &&
          metadata.quickSearchQueries &&
          metadata.quickSearchQueries.length > 0
        ) {
          deps.onEvent?.({
            type: "stage",
            stage: "searching-candidates",
            message: "Searching local card database for grounded chat suggestions...",
          });
          const pack = verifiedRun!.handoff.assistantPack;
          const existingDeckOracleIds = liveMainboardOracles
            ? new Set<string>([
                ...pack.deckIdentity.commanders.map((c) => c.oracleId),
                ...liveMainboardOracles,
              ])
            : new Set(pack.deckRoster.map((c) => c.oracleId));
          const banIds = new Set<string>([
            ...(request.banOracleIds ?? []),
            ...dossier!.rejectedCards
              .filter((r) => r.scope === "add-rejected")
              .map((r) => r.oracleId),
          ]);
          const banCats = new Set<AssistantBanCategory>([
            ...(request.banCategories ?? []),
            ...dossier!.banCategories,
          ]);
          const quickPool = searchLocalCards({
            db,
            derivedIndexDb: deps.derivedIndexDb,
            allowedColorIdentity: pack.assistantConstraints.allowedColorIdentity,
            existingDeckOracleIds,
            banOracleIds: banIds,
            banCategories: banCats,
            primaryGoal: resolveEffectiveGoal(request, dossier!, metadata.inferredGoal),
            budget: request.budget ?? dossier!.budget,
            queries: metadata.quickSearchQueries,
            commanderPolicyVersion: verifiedRun!.commanderPolicyVersion,
            bracketPolicyVersion: verifiedRun!.bracketPolicyVersion,
            deckAffinity: hydratedContext!.deckAffinity,
            maxPoolSize: 14,
          });
          // Keep quickSearchPool separate from cachedCandidatePool so a narrow chat search
          // never hijacks a subsequent full swap proposal turn!
          quickSearchPool = quickPool;
          const quickBlock =
            quickPool.candidates.length > 0
              ? `QUICK SEARCH LOCAL CANDIDATES (100% legal filtered cards; cite as [[Name|k#]]):\n${formatCompactCandidatePool(quickPool)}`
              : "QUICK SEARCH LOCAL CANDIDATES: No local cards matched those exact filters; explain honestly and suggest relaxing price or criteria.";
          deps.onEvent?.({ type: "text-delta", text: "\n\n" });
          const secondPass = await runAdvisorCall(quickBlock, parsedReply);
          parsedReply = parsedReply
            ? `${parsedReply}\n\n${secondPass.replyText}`
            : secondPass.replyText;
          metadata = secondPass.metadata ?? metadata;
        }

        replyText = parsedReply;

        // Asymmetric guardrail: if metadata footer is valid, apply dossier patch deterministically;
        // if malformed, preserve the privacy-verified conversational reply gently.
        if (metadata?.inferredGoal) {
          inferredGoal = metadata.inferredGoal;
        }
        if (metadata?.dossierPatch) {
          const combinedRefMap = new Map<string, ShortRefEntry>(hydratedContext!.deckShortRefMap);
          for (const cand of candidatePool?.candidates ?? []) {
            combinedRefMap.set(cand.shortRef, {
              shortRef: cand.shortRef,
              oracleId: cand.oracleId,
              canonicalName: cand.name,
              zone: "candidate",
            });
          }
          dossier = applyDossierPatchDeterministically({
            baseDossier: dossier!,
            patch: metadata.dossierPatch,
            refMap: combinedRefMap,
            db,
          });
          deps.onEvent?.({ type: "dossier-update", dossier });
        }

        const shouldInvokeProposal =
          request.mode !== "chat-only" && metadata?.nextAction === "invoke-proposal";
        if (shouldInvokeProposal) {
          effectiveRoute = "chat-then-proposal";
          return { chatNextRoute: "invoke-proposal" };
        }
        return { chatNextRoute: "reply-only" };
      }),
  };
  registry.register(c03Node);

  // C-05: On-demand Proposal Channel (strict A-04 -> A-07 / cached pool reuse)
  const c05Node: NodeDefinition = {
    manifest: {
      nodeId: "C-05",
      version: "2.0.0",
      kind: "semantic",
      responsibility:
        "Invoke strict deterministic-validated two-layer proposal channel (reusing cached candidate pool when possible).",
      inputSchema: "C05ProposalTrigger@1",
      outputSchema: "C05ProposalOutput@1",
      dependencies: ["C-02", "C-03"],
      cachePolicy: "none",
      timeoutMs: (deps.searchPlanTimeoutMs ?? 120_000) + (deps.proposalTimeoutMs ?? 180_000),
      failurePolicy: "abort-workflow",
      owner: "assistant",
    },
    inputSchema: z.object({}).passthrough(),
    outputSchema: z.object({ proposalGenerated: z.literal(true) }),
    reads: {},
    writes: { proposalGenerated: "Boolean@1" },
    execute: async (_input, context) =>
      captureAsyncError(async () => {
        const provider = deps.provider ?? context.modelProvider;
        const activeGoal = resolveEffectiveGoal(request, dossier!, inferredGoal);
        const mergedKeepIds = [
          ...new Set([
            ...(request.keepOracleIds ?? []),
            ...dossier!.protectedCards.map((c) => c.oracleId),
            ...dossier!.rejectedCards
              .filter((r) => r.scope === "cut-rejected")
              .map((r) => r.oracleId),
          ]),
        ];
        const mergedBanIds = [
          ...new Set([
            ...(request.banOracleIds ?? []),
            ...dossier!.rejectedCards
              .filter((r) => r.scope === "add-rejected")
              .map((r) => r.oracleId),
          ]),
        ];
        const mergedBanCats = [
          ...new Set([...(request.banCategories ?? []), ...dossier!.banCategories]),
        ];

        const propOut = await executeAssistantProposalWorkflow(
          {
            schemaVersion: "AssistantProposalRequest@1",
            deckId: request.deckId,
            analysisRunId: request.analysisRunId,
            deckName: request.deckName,
            commanders: request.commanders,
            mainboard: request.mainboard,
            maybeboard: request.maybeboard,
            companions: request.companions,
            primaryGoal: activeGoal,
            secondaryGoals: request.secondaryGoals,
            userPrompt: request.userMessage,
            keepOracleIds: mergedKeepIds,
            banOracleIds: mergedBanIds,
            banCategories: mergedBanCats,
            requestedCutNames: request.requestedCutNames,
            requestedAddNames: request.requestedAddNames,
            budget: request.budget ?? dossier!.budget,
            maxSwapPlans: request.maxSwapPlans,
            maxTotalSwappedCards: request.maxTotalSwappedCards,
            preferMaybeboard: request.preferMaybeboard,
            preferredLangOverride: preferredLang,
            allowStaleAnalysis: request.allowStaleAnalysis,
          },
          {
            db,
            derivedIndexDb: deps.derivedIndexDb,
            analysisStore: deps.analysisStore,
            provider,
            modelSnapshot: deps.modelSnapshot,
            executionKind: deps.executionKind,
            signal: deps.signal,
            reasoningProfile: deps.reasoningProfile,
            dossier: dossier!,
            cachedCandidatePool: candidatePool,
            recentTurns: request.recentTurns,
            onStage: (stage, message) =>
              deps.onEvent?.({
                type: "stage",
                stage,
                message: message ?? stage,
              }),
            searchPlanMaxOutputTokens: deps.searchPlanMaxOutputTokens,
            searchPlanTimeoutMs: deps.searchPlanTimeoutMs,
            proposalMaxOutputTokens: deps.proposalMaxOutputTokens,
            proposalTimeoutMs: deps.proposalTimeoutMs,
            authoritativeRunOverride: deps.authoritativeRunOverride,
          },
        );

        proposalSet = propOut.proposalSet;
        if (propOut.candidatePool) {
          candidatePool = propOut.candidatePool;
        }
        llmCalls += propOut.telemetry.llmCalls;
        reusedCachedPool = Boolean(propOut.telemetry.reusedCachedPool);
        skippedSearchPlan = Boolean(propOut.telemetry.skippedSearchPlan);
        searchPlanTokens = propOut.telemetry.searchPlanTokens;
        proposalTokens = propOut.telemetry.proposalTokens;

        // If we went straight to proposal without C-03, use the proposal overview as replyText
        if (!replyText) {
          replyText = proposalSet.overview;
        }

        deps.onEvent?.({ type: "proposal-ready", proposalSet });
        return { proposalGenerated: true };
      }),
  };
  registry.register(c05Node);

  // C-04: Terminal best-effort card mention resolution, localized preview hydration & inbound privacy gate
  registry.register(
    defineDeterministicNode({
      manifest: {
        nodeId: "C-04",
        version: "2.0.0",
        kind: "deterministic",
        responsibility:
          "Resolve conversational card mentions (best-effort), hydrate localized card previews, and enforce inbound privacy gate.",
        inputSchema: "C04TerminalInput@1",
        outputSchema: "AssistantChatTurnResult@1",
        dependencies: ["C-03", "C-05"],
        cachePolicy: "none",
        timeoutMs: 8_000,
        failurePolicy: "abort-workflow",
        owner: "assistant",
      },
      inputSchema: z.object({}).passthrough(),
      outputSchema: z.object({ result: assistantChatTurnResultSchema }),
      reads: {},
      writes: { result: "AssistantChatTurnResult@1" },
      execute: () =>
        captureError(() => {
          const run = verifiedRun!;
          const turnId = `cturn-${Date.now().toString(36)}-${crypto.randomBytes(6).toString("hex")}`;
          const createdAt = new Date().toISOString();

          const refMap = new Map<string, ShortRefEntry>(hydratedContext!.deckShortRefMap);
          for (const cand of (quickSearchPool ?? candidatePool)?.candidates ?? []) {
            refMap.set(cand.shortRef, {
              shortRef: cand.shortRef,
              oracleId: cand.oracleId,
              canonicalName: cand.name,
              zone: "candidate",
            });
          }

          const parsedMentions = parseRichCardMentionsBestEffort(replyText, refMap, db);
          const priceDateRow = db
            .prepare("SELECT value FROM meta WHERE key = 'bulk_updated_at'")
            .get() as { value?: string } | undefined;
          const priceSnapshotDate = priceDateRow?.value ?? null;

          const chatPreviews = resolveLocalizedCardPreviews(
            db,
            parsedMentions.referencedOracleIds,
            preferredLang,
            priceSnapshotDate,
          );
          const mergedPreviews: Record<string, LocalizedCardPreview> = {
            ...(proposalSet?.cardPreviews ?? {}),
            ...chatPreviews,
          };

          const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
          const result = assistantChatTurnResultSchema.parse({
            schemaVersion: "AssistantChatTurnResult@1",
            turnId,
            route: effectiveRoute,
            responseLang: proposalSet?.responseLang || preferredLang,
            replyText,
            replySegments: parsedMentions.segments,
            cardPreviews: mergedPreviews,
            dossier: dossier!,
            proposalSet,
            candidatePool: proposalSet ? candidatePool : quickSearchPool ?? candidatePool,
            baseAnalysisDeckKey: run.analysisDeckKey,
            currentAnalysisDeckKey,
            analysisStale,
            executionKind: deps.executionKind,
            privacyVerifiedZeroLeaks: true,
            telemetry: {
              llmCalls,
              reusedCachedPool,
              skippedSearchPlan,
              durationMs,
              ttftMs,
              ...(chatTokens ? { chatTokens } : {}),
              ...(searchPlanTokens ? { searchPlanTokens } : {}),
              ...(proposalTokens ? { proposalTokens } : {}),
            },
            createdAt,
          });

          assertInboundChatTurnPrivacySafe(result);
          deps.onEvent?.({ type: "done", result });
          return { result };
        }),
    }),
  );

  const compiled = compileWorkflow(ASSISTANT_WORKFLOW_V2, registry);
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

  return assistantChatTurnResultSchema.parse(exec.values.result);
}
