"use client";

import { get, update } from "idb-keyval";
import type {
  AssistantCandidatePool,
  AssistantConversationContext,
  AssistantConversationTurn,
  AssistantGoalTag,
  AssistantProposalSet,
  AssistantSwapQuantityItem,
  DeckDecisionDossier,
  LocalizedCardPreview,
  RichTextSegment,
} from "./contracts";

const ASSISTANT_SESSIONS_KEY = "pox/assistant-sessions";
const DECK_DOSSIERS_KEY = "pox/deck-dossiers";
const MAX_ACTIVE_TURNS = 20;

export type LocalChatMessage =
  | {
      id: string;
      role: "user";
      text: string;
      goal: AssistantGoalTag;
      constraintTags: string[];
      createdAt: string;
    }
  | {
      id: string;
      role: "assistant";
      /** Conversational reply fields (present for V2 chat & hybrid turns). */
      replyText?: string;
      replySegments?: RichTextSegment[];
      cardPreviews?: Record<string, LocalizedCardPreview>;
      route?: "conversational" | "proposal-direct" | "chat-then-proposal";
      /** Optional actionable swap proposal set attached to this bubble. */
      proposalSet?: AssistantProposalSet | null;
      createdAt: string;
    }
  | {
      id: string;
      role: "system-event";
      kind: "swap-applied" | "version-restored";
      title: string;
      detail: string;
      createdAt: string;
    };

export type LocalAssistantSession = {
  sessionId: string;
  deckId: string;
  analysisDeckKey: string;
  analysisRunId: string;
  cardDataVersion: string;
  turns: AssistantConversationTurn[];
  messages?: LocalChatMessage[];
  appliedEditsCount?: number;
  confirmedClarifications: string[];
  rejectedOracleIds: string[];
  latestProposalSet: AssistantProposalSet | null;
  cachedCandidatePool?: AssistantCandidatePool | null;
  updatedAt: string;
};

/**
 * Key chat thread sessions by (deckId, analysisRunId) so applying swaps on top of a baseline
 * analysis preserves the live chat thread instead of resetting or locking the conversation.
 */
export function makeAssistantSessionId(
  deckId: string,
  _analysisDeckKey: string,
  analysisRunId: string,
): string {
  return `${deckId}::run::${analysisRunId}`;
}

export async function loadAssistantSession(
  deckId: string,
  analysisDeckKey: string,
  analysisRunId: string,
): Promise<LocalAssistantSession | null> {
  const sessionId = makeAssistantSessionId(deckId, analysisDeckKey, analysisRunId);
  const legacyId = `${deckId}::${analysisDeckKey.slice(0, 16)}::${analysisRunId}`;
  const all = (await get<Record<string, LocalAssistantSession>>(ASSISTANT_SESSIONS_KEY)) ?? {};
  return all[sessionId] ?? all[legacyId] ?? null;
}

export async function saveAssistantSession(
  session: LocalAssistantSession,
): Promise<LocalAssistantSession> {
  const bounded: LocalAssistantSession = {
    ...session,
    turns: session.turns.slice(-MAX_ACTIVE_TURNS),
    messages: session.messages ? session.messages.slice(-60) : undefined,
    appliedEditsCount: session.appliedEditsCount ?? 0,
    confirmedClarifications: session.confirmedClarifications.slice(-20),
    rejectedOracleIds: [...new Set(session.rejectedOracleIds)].slice(-100),
    updatedAt: new Date().toISOString(),
  };
  await update<Record<string, LocalAssistantSession>>(ASSISTANT_SESSIONS_KEY, (stored = {}) => ({
    ...stored,
    [bounded.sessionId]: bounded,
  }));
  return bounded;
}

/** Clearing an Assistant session NEVER deletes deck version history or server analysis artifacts. */
export async function clearAssistantSession(sessionId: string): Promise<void> {
  await update<Record<string, LocalAssistantSession>>(ASSISTANT_SESSIONS_KEY, (stored = {}) => {
    const next = { ...stored };
    delete next[sessionId];
    return next;
  });
}

/**
 * Compress turns overflowing the 20-turn active window deterministically into `rollingSummary`
 * so long deck-tuning conversations stay bounded without losing key user decisions.
 */
export function compactOverflowTurnsIntoSummary(
  existingSummary: string,
  allTurns: readonly AssistantConversationTurn[],
): { rollingSummary: string; activeTurns: AssistantConversationTurn[] } {
  if (allTurns.length <= MAX_ACTIVE_TURNS) {
    return { rollingSummary: existingSummary, activeTurns: [...allTurns] };
  }
  const overflow = allTurns.slice(0, allTurns.length - MAX_ACTIVE_TURNS);
  const activeTurns = allTurns.slice(-MAX_ACTIVE_TURNS);
  const digestLines = overflow.map(
    (t) => `[${t.role === "user" ? "U" : "A"}] ${t.summary.replace(/\s+/g, " ").slice(0, 140)}`,
  );
  const combined = [existingSummary.trim(), ...digestLines].filter(Boolean).join(" | ");
  const boundedSummary = combined.length > 2400 ? combined.slice(-2400) : combined;
  return { rollingSummary: boundedSummary, activeTurns };
}

// ──────────────────────────────────────────────────────────────────────────────
// Per-deck DeckDecisionDossier@1 storage (survives across re-analyses)
// ──────────────────────────────────────────────────────────────────────────────

export async function loadDeckDecisionDossier(
  deckId: string,
): Promise<DeckDecisionDossier | null> {
  const all = (await get<Record<string, DeckDecisionDossier>>(DECK_DOSSIERS_KEY)) ?? {};
  return all[deckId] ?? null;
}

export async function saveDeckDecisionDossier(
  dossier: DeckDecisionDossier,
): Promise<DeckDecisionDossier> {
  const bounded: DeckDecisionDossier = {
    ...dossier,
    preservedThemes: dossier.preservedThemes.slice(-12),
    protectedCards: dossier.protectedCards.slice(0, 100),
    rejectedCards: dossier.rejectedCards.slice(-150),
    openQuestions: dossier.openQuestions.slice(-24),
    appliedVersionChain: dossier.appliedVersionChain.slice(-30),
    rollingSummary: dossier.rollingSummary.slice(-2400),
    updatedAt: new Date().toISOString(),
  };
  await update<Record<string, DeckDecisionDossier>>(DECK_DOSSIERS_KEY, (stored = {}) => ({
    ...stored,
    [bounded.deckId]: bounded,
  }));
  return bounded;
}

export async function clearDeckDecisionDossier(deckId: string): Promise<void> {
  await update<Record<string, DeckDecisionDossier>>(DECK_DOSSIERS_KEY, (stored = {}) => {
    const next = { ...stored };
    delete next[deckId];
    return next;
  });
}

export async function appendAppliedVersionToDossier(
  dossier: DeckDecisionDossier,
  entry: {
    versionId: string;
    label: string;
    cuts: AssistantSwapQuantityItem[];
    adds: AssistantSwapQuantityItem[];
    analysisRunIdAtApply: string;
  },
): Promise<DeckDecisionDossier> {
  const updated: DeckDecisionDossier = {
    ...dossier,
    appliedVersionChain: [
      ...dossier.appliedVersionChain,
      {
        ...entry,
        appliedAt: new Date().toISOString(),
      },
    ].slice(-30),
    updatedAt: new Date().toISOString(),
  };
  return saveDeckDecisionDossier(updated);
}

export function toConversationContext(
  session: LocalAssistantSession | null,
): AssistantConversationContext | undefined {
  if (!session) return undefined;
  return {
    schemaVersion: "AssistantConversationContext@1",
    sessionId: session.sessionId,
    baseAnalysisDeckKey: session.analysisDeckKey,
    recentTurns: session.turns.slice(-MAX_ACTIVE_TURNS),
    confirmedClarifications: session.confirmedClarifications.slice(-20),
    rejectedOracleIds: session.rejectedOracleIds.slice(-100),
  };
}
