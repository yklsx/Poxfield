"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Deck } from "@/lib/deck";
import type { ResolutionMap } from "@/modules/deck-management/deck-cards";
import { cardForEntry } from "@/modules/deck-management/card-resolution-cache";
import {
  listDeckVersions,
  restoreDeckVersion,
  type DeckVersionSnapshot,
} from "@/modules/deck-management/deck-version-store";
import type { PlayerSafeWorkbenchRunView } from "@/modules/deck-analysis/04-report/workbench-analysis-store";
import { executeAssistantApplyCommand } from "../apply-command";
import {
  AssistantBanCategory,
  AssistantBudgetConstraint,
  AssistantChatTurnResult,
  AssistantDeterministicDelta,
  AssistantGoalTag,
  AssistantProposalSet,
  AssistantSwapQuantityItem,
  AssistantValidationResult,
  DeckDecisionDossier,
  DossierRejectionReason,
} from "../contracts";
import {
  appendAppliedVersionToDossier,
  clearAssistantSession,
  clearDeckDecisionDossier,
  compactOverflowTurnsIntoSummary,
  loadAssistantSession,
  loadDeckDecisionDossier,
  makeAssistantSessionId,
  saveAssistantSession,
  saveDeckDecisionDossier,
  type LocalAssistantSession,
  type LocalChatMessage,
} from "../session-store";
import CardMentionText, { CardMentionChip, type CardPreviewHoverHandler } from "./CardMentionText";

const GOAL_OPTIONS: ReadonlyArray<{ id: AssistantGoalTag; label: string }> = [
  { id: "improve-consistency", label: "提升稳定性" },
  { id: "increase-resilience", label: "增强韧性与保护" },
  { id: "fix-structural-gaps", label: "补齐结构短板" },
  { id: "preserve-theme", label: "强化主题协同" },
  { id: "lower-bracket-or-power", label: "降低强度 / Bracket" },
  { id: "budget-control", label: "控制预算 (USD)" },
];

const BAN_CATEGORY_OPTIONS: ReadonlyArray<{ id: AssistantBanCategory; label: string }> = [
  { id: "game-changers", label: "禁用 Game Changers" },
  { id: "permanent-fast-mana", label: "禁用永久加速快法力" },
  { id: "extra-turns", label: "禁用额外回合" },
  { id: "mass-land-denial", label: "禁用大规模炸地" },
  { id: "tutors", label: "禁用导师" },
];

const DIRECTION_LABELS: Record<AssistantGoalTag, string> = {
  "improve-consistency": "稳定性",
  "lower-bracket-or-power": "降强度",
  "preserve-theme": "主题协同",
  "increase-resilience": "韧性保护",
  "budget-control": "预算控制",
  "fix-structural-gaps": "结构补短",
};

const STARTER_PROMPTS: ReadonlyArray<{ goal: AssistantGoalTag; label: string; prompt: string }> = [
  {
    goal: "improve-consistency",
    label: "实战打不过社群套牌，想整体优化",
    prompt: "实战感觉打不过社群里的套牌，想优化一下，你可以先结合分析帮我诊断并确认一下目标方向。",
  },
  {
    goal: "increase-resilience",
    label: "排查套牌中最弱/可疑的槽位",
    prompt: "帮我看看这套牌里目前哪些单卡在曲线、协同或展开上作用偏弱，我们可以先讨论再决定怎么换。",
  },
  {
    goal: "lower-bracket-or-power",
    label: "降低强度到休闲桌",
    prompt: "我希望把强度降到更适合休闲桌的水平，减少过于强势的通用单卡但保留套牌原本的玩法。",
  },
  {
    goal: "budget-control",
    label: "给出高性价比替换包",
    prompt: "帮我控制在 $30 美元以内，直接给出几个高性价比、低预算的换牌方案。",
  },
];

const REJECTION_REASON_LABELS: Record<DossierRejectionReason, string> = {
  budget: "太贵",
  "off-theme": "不合主题",
  "power-too-high": "太强了",
  "power-too-low": "强度不够",
  "user-likes-current": "舍不得切",
  "meta-need": "环境针对",
  other: "其他",
};

const STAGE_LABELS: Record<string, string> = {
  "hydrating-facts": "正在核验牌表与提取分析事实…",
  "advisor-streaming": "构筑顾问正在思考与回复…",
  "planning-search": "正在规划本地卡库检索…",
  "refiltering-pool": "正在复用候选池并按新约束重过滤…",
  "searching-candidates": "正在检索本地卡库并执行硬过滤…",
  "generating-proposals": "正在组装双层推荐与对称替换包…",
  "validating-proposals": "正在执行确定性合法性与预算校验…",
};

export type AssistantPanelProps = {
  deck: Deck;
  map: ResolutionMap;
  currentAnalysisDeckKey: string | null;
  analysisRun: PlayerSafeWorkbenchRunView | null;
  isAnalysisStale?: boolean;
  canReanalyze?: boolean;
  isReanalyzing?: boolean;
  onReanalyze?: () => void;
  onGoToAnalysisTab: () => void;
  onHoverPreview?: CardPreviewHoverHandler;
  onHoverDeckOracle?: (oracleId: string | null) => void;
  onSelectCard?: (oracleId: string) => void;
  flushAndPauseAutosave: () => Promise<void>;
  onCommittedDeck: (savedDeck: Deck) => void;
};

function mergeSwapItems(items: readonly AssistantSwapQuantityItem[]): AssistantSwapQuantityItem[] {
  const byOracle = new Map<string, AssistantSwapQuantityItem>();
  for (const item of items) {
    const prev = byOracle.get(item.oracleId);
    byOracle.set(item.oracleId, {
      oracleId: item.oracleId,
      name: item.name,
      quantity: (prev?.quantity ?? 0) + item.quantity,
    });
  }
  return [...byOracle.values()].filter((x) => x.quantity > 0);
}

function formatTimeShort(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatElapsedSec(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function hydrateLegacyMessages(session: LocalAssistantSession | null): LocalChatMessage[] {
  if (!session) return [];
  if (session.messages && session.messages.length > 0) return session.messages;
  const derived: LocalChatMessage[] = [];
  session.turns.forEach((turn, idx) => {
    if (turn.role === "user") {
      derived.push({
        id: `legacy-u-${idx}`,
        role: "user",
        text: turn.summary,
        goal: "improve-consistency",
        constraintTags: [],
        createdAt: turn.createdAt,
      });
    } else if (idx === session.turns.length - 1 && session.latestProposalSet) {
      derived.push({
        id: `legacy-a-${session.latestProposalSet.proposalSetId}`,
        role: "assistant",
        proposalSet: session.latestProposalSet,
        createdAt: turn.createdAt,
      });
    }
  });
  return derived;
}

export default function AssistantPanel({
  deck,
  map,
  currentAnalysisDeckKey,
  analysisRun,
  isAnalysisStale = false,
  canReanalyze = false,
  isReanalyzing = false,
  onReanalyze,
  onGoToAnalysisTab,
  onHoverPreview,
  onHoverDeckOracle,
  onSelectCard,
  flushAndPauseAutosave,
  onCommittedDeck,
}: AssistantPanelProps) {
  const hasBaselineAnalysis = Boolean(
    analysisRun && analysisRun.status === "complete" && analysisRun.assistantUnlocked,
  );

  // Composer & constraint state
  const [primaryGoal, setPrimaryGoal] = useState<AssistantGoalTag>("improve-consistency");
  const [userPrompt, setUserPrompt] = useState("");
  const [maxTotalUsdText, setMaxTotalUsdText] = useState("");
  const [maxPerCardUsdText, setMaxPerCardUsdText] = useState("");
  const [keepOracleIds, setKeepOracleIds] = useState<string[]>([]);
  const [banCategories, setBanCategories] = useState<AssistantBanCategory[]>([]);
  const [preferMaybeboard, setPreferMaybeboard] = useState(false);
  const [constraintsOpen, setConstraintsOpen] = useState(false);

  // Chat session, Deck Decision Dossier & active SSE request state
  const [session, setSession] = useState<LocalAssistantSession | null>(null);
  const [dossier, setDossier] = useState<DeckDecisionDossier | null>(null);
  const [dossierOpen, setDossierOpen] = useState(false);
  const [messages, setMessages] = useState<LocalChatMessage[]>([]);
  const [generating, setGenerating] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [activeStage, setActiveStage] = useState<string>("");
  const [genStartedAt, setGenStartedAt] = useState<number | null>(null);
  const [genNowMs, setGenNowMs] = useState(() => Date.now());
  const [errorText, setErrorText] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [rejectingCardKey, setRejectingCardKey] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);

  // Expanded Proposal Detail Drawer state (opened by clicking any assistant message bubble)
  const [inspectedMessageId, setInspectedMessageId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<"plans" | "pool">("plans");
  const [selectedPlanIds, setSelectedPlanIds] = useState<string[]>([]);
  const [customMode, setCustomMode] = useState(false);
  const [customCuts, setCustomCuts] = useState<AssistantSwapQuantityItem[]>([]);
  const [customAdds, setCustomAdds] = useState<AssistantSwapQuantityItem[]>([]);

  // Live-deck validation & review-before-apply state
  const [reviewOpen, setReviewOpen] = useState(false);
  const [validatingSelection, setValidatingSelection] = useState(false);
  const [compositeValidation, setCompositeValidation] = useState<AssistantValidationResult | null>(
    null,
  );
  const [compositeDelta, setCompositeDelta] = useState<AssistantDeterministicDelta | null>(null);
  const [applying, setApplying] = useState(false);
  const applyIdempotencyRef = useRef<string | null>(null);

  // Version history state
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [versions, setVersions] = useState<DeckVersionSnapshot[]>([]);
  const [restoringVersionId, setRestoringVersionId] = useState<string | null>(null);

  const loadVersions = useCallback(async () => {
    try {
      const list = await listDeckVersions(deck.id);
      setVersions(list);
    } catch {
      setVersions([]);
    }
  }, [deck.id]);

  useEffect(() => {
    void loadVersions();
  }, [loadVersions, deck.updatedAt]);

  // Load per-deck Decision Dossier (survives across re-analyses) & chat session
  useEffect(() => {
    let cancelled = false;
    void loadDeckDecisionDossier(deck.id).then((loadedDossier) => {
      if (cancelled) return;
      setDossier(loadedDossier);
      if (loadedDossier?.budget?.maxTotalAddedUsd !== undefined) {
        setMaxTotalUsdText(String(loadedDossier.budget.maxTotalAddedUsd));
      }
      if (loadedDossier?.budget?.maxPerCardUsd !== undefined) {
        setMaxPerCardUsdText(String(loadedDossier.budget.maxPerCardUsd));
      }
      if (loadedDossier?.banCategories?.length) {
        setBanCategories(loadedDossier.banCategories);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [deck.id]);

  useEffect(() => {
    let cancelled = false;
    if (!hasBaselineAnalysis || !analysisRun) {
      setSession(null);
      setMessages([]);
      setInspectedMessageId(null);
      return;
    }
    void loadAssistantSession(deck.id, analysisRun.analysisDeckKey, analysisRun.runId).then(
      (loaded) => {
        if (cancelled) return;
        setSession(loaded);
        setMessages(hydrateLegacyMessages(loaded));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [hasBaselineAnalysis, deck.id, analysisRun?.runId, analysisRun?.analysisDeckKey]);

  useEffect(() => {
    if (!generating) return;
    setGenNowMs(Date.now());
    const id = setInterval(() => setGenNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [generating]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, generating, streamingText]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const inspectedProposalSet = useMemo<AssistantProposalSet | null>(() => {
    if (!inspectedMessageId) return null;
    const msg = messages.find((m) => m.id === inspectedMessageId);
    return msg?.role === "assistant" && msg.proposalSet ? msg.proposalSet : null;
  }, [inspectedMessageId, messages]);

  const liveMainboardOracleCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of deck.mainboard) {
      const card = cardForEntry(map, entry);
      if (!card) continue;
      counts.set(card.oracle_id, (counts.get(card.oracle_id) ?? 0) + entry.quantity);
    }
    return counts;
  }, [deck.mainboard, map]);

  const mainboardCardOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ oracleId: string; name: string }> = [];
    for (const entry of deck.mainboard) {
      const card = cardForEntry(map, entry);
      if (!card || seen.has(card.oracle_id)) continue;
      seen.add(card.oracle_id);
      list.push({ oracleId: card.oracle_id, name: card.name });
    }
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }, [deck.mainboard, map]);

  const parsedBudget = useMemo<AssistantBudgetConstraint | undefined>(() => {
    const totalNum = maxTotalUsdText.trim() ? Number(maxTotalUsdText.trim()) : undefined;
    const perCardNum = maxPerCardUsdText.trim() ? Number(maxPerCardUsdText.trim()) : undefined;
    const validTotal = totalNum !== undefined && Number.isFinite(totalNum) && totalNum > 0;
    const validPerCard = perCardNum !== undefined && Number.isFinite(perCardNum) && perCardNum > 0;
    if (!validTotal && !validPerCard) return undefined;
    if (validTotal && validPerCard) {
      return {
        currency: "USD",
        mode: "both",
        maxTotalAddedUsd: totalNum,
        maxPerCardUsd: perCardNum,
        strictUnknownPrice: true,
      };
    }
    if (validTotal) {
      return {
        currency: "USD",
        mode: "total-added-usd",
        maxTotalAddedUsd: totalNum,
        strictUnknownPrice: true,
      };
    }
    return {
      currency: "USD",
      mode: "per-card-usd",
      maxPerCardUsd: perCardNum,
      strictUnknownPrice: true,
    };
  }, [maxTotalUsdText, maxPerCardUsdText]);

  const activeConstraintSummary = useMemo(() => {
    const tags: string[] = [];
    if (parsedBudget?.maxTotalAddedUsd !== undefined) {
      tags.push(`总预算 ≤ $${parsedBudget.maxTotalAddedUsd}`);
    }
    if (parsedBudget?.maxPerCardUsd !== undefined) {
      tags.push(`单卡 ≤ $${parsedBudget.maxPerCardUsd}`);
    }
    if (banCategories.length > 0) {
      tags.push(`禁 ${banCategories.length} 类`);
    }
    if (keepOracleIds.length > 0) {
      tags.push(`锁定 ${keepOracleIds.length} 张`);
    }
    if (preferMaybeboard) tags.push("优先备选区");
    return tags;
  }, [parsedBudget, banCategories, keepOracleIds, preferMaybeboard]);

  const activeSelection = useMemo(() => {
    if (customMode) {
      return {
        cuts: mergeSwapItems(customCuts),
        adds: mergeSwapItems(customAdds),
        label: "自定义换牌组合",
      };
    }
    if (!inspectedProposalSet) return { cuts: [], adds: [], label: "" };
    const chosen = inspectedProposalSet.swapPlans.filter((p) => selectedPlanIds.includes(p.planId));
    return {
      cuts: mergeSwapItems(chosen.flatMap((p) => p.cuts)),
      adds: mergeSwapItems(chosen.flatMap((p) => p.adds)),
      label: chosen.map((p) => p.title).join(" + ") || "AI 推荐换牌",
    };
  }, [customMode, customCuts, customAdds, inspectedProposalSet, selectedPlanIds]);

  const openBubbleDetail = (msgId: string, initialTab: "plans" | "pool" = "plans") => {
    if (inspectedMessageId !== msgId) {
      setInspectedMessageId(msgId);
      setSelectedPlanIds([]);
      setCustomMode(false);
      setCustomCuts([]);
      setCustomAdds([]);
      setReviewOpen(false);
      setCompositeValidation(null);
      setCompositeDelta(null);
      applyIdempotencyRef.current = null;
    }
    setDetailTab(initialTab);
  };

  const handleTogglePlan = (planId: string) => {
    if (!inspectedProposalSet) return;
    const target = inspectedProposalSet.swapPlans.find((p) => p.planId === planId);
    if (!target) return;
    setCustomMode(false);
    setReviewOpen(false);
    applyIdempotencyRef.current = null;
    setSelectedPlanIds((prev) => {
      if (prev.includes(planId)) return prev.filter((id) => id !== planId);
      const filtered = target.mutuallyExclusiveGroup
        ? prev.filter((id) => {
            const other = inspectedProposalSet.swapPlans.find((p) => p.planId === id);
            return other?.mutuallyExclusiveGroup !== target.mutuallyExclusiveGroup;
          })
        : prev;
      return [...filtered, planId];
    });
  };

  const handleToggleCustomCut = (oracleId: string, name: string) => {
    setCustomMode(true);
    setSelectedPlanIds([]);
    setReviewOpen(false);
    applyIdempotencyRef.current = null;
    setCustomCuts((prev) => {
      const exists = prev.some((c) => c.oracleId === oracleId);
      return exists
        ? prev.filter((c) => c.oracleId !== oracleId)
        : [...prev, { oracleId, name, quantity: 1 }];
    });
  };

  const handleToggleCustomAdd = (oracleId: string, name: string) => {
    setCustomMode(true);
    setSelectedPlanIds([]);
    setReviewOpen(false);
    applyIdempotencyRef.current = null;
    setCustomAdds((prev) => {
      const exists = prev.some((a) => a.oracleId === oracleId);
      return exists
        ? prev.filter((a) => a.oracleId !== oracleId)
        : [...prev, { oracleId, name, quantity: 1 }];
    });
  };

  const ensureLocalDossier = useCallback((): DeckDecisionDossier => {
    if (dossier) return dossier;
    const now = new Date().toISOString();
    const cmdProtected = deck.commanders
      .map((entry) => {
        const card = cardForEntry(map, entry);
        return card
          ? {
              oracleId: card.oracle_id,
              name: card.name,
              reason: "commander" as const,
              confirmedAt: now,
            }
          : null;
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
    return {
      schemaVersion: "DeckDecisionDossier@1",
      deckId: deck.id,
      primaryGoals: [],
      banCategories: [...banCategories],
      preservedThemes: [],
      protectedCards: cmdProtected,
      rejectedCards: [],
      openQuestions: [],
      appliedVersionChain: [],
      rollingSummary: "",
      updatedAt: now,
    };
  }, [dossier, deck.id, deck.commanders, map, banCategories]);

  const handleRecordCardRejection = async (
    oracleId: string,
    name: string,
    scope: "add-rejected" | "cut-rejected",
    reasonCode: DossierRejectionReason,
  ) => {
    const base = ensureLocalDossier();
    const now = new Date().toISOString();
    const filteredRej = base.rejectedCards.filter(
      (r) => !(r.oracleId === oracleId && r.scope === scope),
    );
    const nextProtected = [...base.protectedCards];
    if (
      scope === "cut-rejected" &&
      !nextProtected.some((p) => p.oracleId === oracleId)
    ) {
      nextProtected.push({
        oracleId,
        name,
        reason: reasonCode === "meta-need" ? "meta-tech" : "pet-card",
        confirmedAt: now,
      });
    }
    const updatedDossier = await saveDeckDecisionDossier({
      ...base,
      protectedCards: nextProtected,
      rejectedCards: [
        ...filteredRej,
        { oracleId, name, scope, reasonCode, rejectedAt: now },
      ],
    });
    setDossier(updatedDossier);
    setRejectingCardKey(null);
    if (session && scope === "add-rejected") {
      const updatedSession = await saveAssistantSession({
        ...session,
        rejectedOracleIds: [...session.rejectedOracleIds, oracleId],
      });
      setSession(updatedSession);
    }
    setStatusNotice(
      scope === "add-rejected"
        ? `已记录排除「${name}」（原因：${REJECTION_REASON_LABELS[reasonCode]}），后续对话与提案将遵守此偏好。`
        : `已将「${name}」标为保留（原因：${REJECTION_REASON_LABELS[reasonCode]}），后续不再建议移出。`,
    );
  };

  const handleRemoveDossierItem = async (
    updater: (cur: DeckDecisionDossier) => DeckDecisionDossier,
  ) => {
    if (!dossier) return;
    const saved = await saveDeckDecisionDossier(updater(dossier));
    setDossier(saved);
    if (!saved.budget) {
      setMaxTotalUsdText("");
      setMaxPerCardUsdText("");
    }
  };

  const handleSendMessage = async (
    overridePrompt?: string,
    overrideGoal?: AssistantGoalTag,
    overrideMode: "auto" | "chat-only" | "force-proposal" = "auto",
  ) => {
    if (!hasBaselineAnalysis || !analysisRun || generating) return;
    const effectiveGoal = overrideGoal ?? primaryGoal;
    const textToSend = (overridePrompt ?? userPrompt).trim();
    const displayText =
      textToSend ||
      (overrideMode === "force-proposal"
        ? `请基于当前决策档案，按「${DIRECTION_LABELS[effectiveGoal]}」方向生成换牌方案。`
        : `请按「${DIRECTION_LABELS[effectiveGoal]}」方向一起聊聊这套牌的优化思路。`);

    setErrorText(null);
    setStatusNotice(null);
    setGenerating(true);
    setStreamingText("");
    setActiveStage("hydrating-facts");
    setGenStartedAt(Date.now());
    setConstraintsOpen(false);
    setReviewOpen(false);
    applyIdempotencyRef.current = null;

    const now = new Date().toISOString();
    const optimisticUserMsg: LocalChatMessage = {
      id: `u-${Date.now().toString(36)}`,
      role: "user",
      text: displayText,
      goal: effectiveGoal,
      constraintTags: [...activeConstraintSummary],
      createdAt: now,
    };
    const nextMessagesWithUser = [...messages, optimisticUserMsg];
    setMessages(nextMessagesWithUser);
    if (!overridePrompt) setUserPrompt("");

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const currentDossier = dossier ?? undefined;
      const res = await fetch("/api/assistant/chat?stream=1", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "text/event-stream",
        },
        signal: controller.signal,
        body: JSON.stringify({
          schemaVersion: "AssistantChatRequest@1",
          deckId: deck.id,
          analysisRunId: analysisRun.runId,
          deckName: deck.name,
          commanders: deck.commanders.map((e) => ({ name: e.name, quantity: e.quantity })),
          mainboard: deck.mainboard.map((e) => ({ name: e.name, quantity: e.quantity })),
          maybeboard: (deck.maybeboard ?? []).map((e) => ({ name: e.name, quantity: e.quantity })),
          companions: (deck.companions ?? []).map((e) => ({ name: e.name, quantity: e.quantity })),
          userMessage: textToSend || displayText,
          primaryGoal: effectiveGoal,
          mode: overrideMode,
          dossier: currentDossier,
          recentTurns: (session?.turns ?? []).slice(-20),
          cachedCandidatePool: session?.cachedCandidatePool ?? undefined,
          keepOracleIds,
          banCategories,
          budget: parsedBudget,
          maxSwapPlans: 4,
          maxTotalSwappedCards: 10,
          preferMaybeboard,
          allowStaleAnalysis: true,
        }),
      });

      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as
          | { error?: string; errorCode?: string }
          | null;
        setErrorText(
          data?.error
            ? `${data.errorCode ? `[${data.errorCode}] ` : ""}${data.error}`
            : `请求失败 (HTTP ${res.status})`,
        );
        setMessages(messages);
        if (!overridePrompt) setUserPrompt(textToSend);
        return;
      }

      if (!res.body) {
        setErrorText("服务器未返回可读事件流。");
        setMessages(messages);
        if (!overridePrompt) setUserPrompt(textToSend);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = "";
      let currentEvent = "";
      let finalResult: AssistantChatTurnResult | null = null;
      let sseError: { errorCode?: string; error?: string } | null = null;

      const handleSseBlock = (block: string) => {
        const lines = block.split(/\r?\n/);
        let eventName = currentEvent;
        const dataLines: string[] = [];
        for (const line of lines) {
          if (line.startsWith("event:")) eventName = line.slice(6).trim();
          else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
        }
        if (dataLines.length === 0) return;
        const payloadStr = dataLines.join("\n");
        let payload: Record<string, unknown>;
        try {
          payload = JSON.parse(payloadStr) as Record<string, unknown>;
        } catch {
          return;
        }
        if (eventName === "stage") {
          setActiveStage(String(payload.stage ?? ""));
        } else if (eventName === "text-delta") {
          const piece = String(payload.text ?? "");
          if (piece) setStreamingText((prev) => prev + piece);
        } else if (eventName === "dossier-update" && payload.dossier) {
          setDossier(payload.dossier as DeckDecisionDossier);
        } else if (eventName === "done" && payload.result) {
          finalResult = payload.result as AssistantChatTurnResult;
        } else if (eventName === "error") {
          sseError = {
            errorCode: typeof payload.errorCode === "string" ? payload.errorCode : undefined,
            error: typeof payload.error === "string" ? payload.error : "助手处理失败。",
          };
        }
        currentEvent = "";
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });
        const blocks = sseBuffer.split(/\r?\n\r?\n/);
        sseBuffer = blocks.pop() ?? "";
        for (const block of blocks) {
          if (block.trim()) handleSseBlock(block);
        }
      }
      sseBuffer += decoder.decode();
      if (sseBuffer.trim()) handleSseBlock(sseBuffer);

      if (sseError !== null) {
        const err = sseError as { errorCode?: string; error?: string };
        setErrorText(`${err.errorCode ? `[${err.errorCode}] ` : ""}${err.error ?? "请求失败"}`);
        setMessages(messages);
        if (!overridePrompt) setUserPrompt(textToSend);
        return;
      }

      if (finalResult === null) {
        setErrorText("对话流提前中断，未收到完整结果。");
        setMessages(messages);
        if (!overridePrompt) setUserPrompt(textToSend);
        return;
      }

      const completed: AssistantChatTurnResult = finalResult;
      const assistantMsg: LocalChatMessage = {
        id: `a-${completed.turnId}`,
        role: "assistant",
        replyText: completed.replyText,
        replySegments: completed.replySegments,
        cardPreviews: completed.cardPreviews,
        route: completed.route,
        proposalSet: completed.proposalSet,
        createdAt: completed.createdAt,
      };
      const updatedMessages = [...nextMessagesWithUser, assistantMsg];
      setMessages(updatedMessages);

      // Compress turns > 20 into dossier rollingSummary
      const allTurns = [
        ...(session?.turns ?? []),
        { role: "user" as const, summary: displayText.slice(0, 500), createdAt: now },
        {
          role: "assistant" as const,
          summary: (completed.replyText || completed.proposalSet?.overview || "").slice(0, 550),
          createdAt: completed.createdAt,
        },
      ];
      const { rollingSummary, activeTurns } = compactOverflowTurnsIntoSummary(
        completed.dossier.rollingSummary,
        allTurns,
      );
      const savedDossier = await saveDeckDecisionDossier({
        ...completed.dossier,
        rollingSummary,
      });
      setDossier(savedDossier);

      const sessionId = makeAssistantSessionId(
        deck.id,
        analysisRun.analysisDeckKey,
        analysisRun.runId,
      );
      const savedSession = await saveAssistantSession({
        sessionId,
        deckId: deck.id,
        analysisDeckKey: analysisRun.analysisDeckKey,
        analysisRunId: analysisRun.runId,
        cardDataVersion: analysisRun.cardDataVersion,
        turns: activeTurns,
        messages: updatedMessages,
        appliedEditsCount: session?.appliedEditsCount ?? 0,
        confirmedClarifications: session?.confirmedClarifications ?? [],
        rejectedOracleIds: savedDossier.rejectedCards
          .filter((r) => r.scope === "add-rejected")
          .map((r) => r.oracleId),
        latestProposalSet: completed.proposalSet ?? session?.latestProposalSet ?? null,
        cachedCandidatePool: completed.candidatePool ?? session?.cachedCandidatePool ?? null,
        updatedAt: completed.createdAt,
      });
      setSession(savedSession);

      if (completed.proposalSet && completed.proposalSet.swapPlans.length > 0) {
        openBubbleDetail(assistantMsg.id, "plans");
      }
    } catch (cause) {
      if ((cause as { name?: string })?.name === "AbortError") {
        setStatusNotice("已取消本次请求。");
      } else {
        setErrorText(cause instanceof Error ? cause.message : "无法连接到本地助手服务。");
      }
      setMessages(messages);
      if (!overridePrompt) setUserPrompt(textToSend);
    } finally {
      setGenerating(false);
      setStreamingText("");
      setActiveStage("");
      setGenStartedAt(null);
      abortRef.current = null;
    }
  };

  const handleReviewSelection = async () => {
    if (!analysisRun || !inspectedProposalSet) return;
    if (activeSelection.cuts.length === 0 && activeSelection.adds.length === 0) return;
    setErrorText(null);
    setValidatingSelection(true);
    setReviewOpen(true);
    applyIdempotencyRef.current = `apply-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

    try {
      const res = await fetch("/api/assistant/validate-selection", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          analysisRunId: analysisRun.runId,
          commanders: deck.commanders.map((e) => ({ name: e.name, quantity: e.quantity })),
          mainboard: deck.mainboard.map((e) => ({ name: e.name, quantity: e.quantity })),
          hasCompanions: (deck.companions?.length ?? 0) > 0,
          cuts: activeSelection.cuts,
          adds: activeSelection.adds,
          keepOracleIds,
          banCategories,
          budget: parsedBudget,
          preferredLang: inspectedProposalSet.responseLang,
          allowStaleAnalysis: true,
        }),
      });
      const data = (await res.json().catch(() => null)) as
        | {
            validation?: AssistantValidationResult;
            delta?: AssistantDeterministicDelta;
            error?: string;
          }
        | null;
      if (!res.ok || !data?.validation || !data.delta) {
        setErrorText(data?.error ?? `校验失败 (HTTP ${res.status})`);
        setReviewOpen(false);
        return;
      }
      setCompositeValidation(data.validation);
      setCompositeDelta(data.delta);
    } catch (cause) {
      setErrorText(cause instanceof Error ? cause.message : "无法校验所选换牌方案。");
      setReviewOpen(false);
    } finally {
      setValidatingSelection(false);
    }
  };

  const handleConfirmApply = async () => {
    if (
      !analysisRun ||
      !inspectedProposalSet ||
      !compositeValidation?.valid ||
      applying ||
      !applyIdempotencyRef.current
    ) {
      return;
    }
    setApplying(true);
    setErrorText(null);
    try {
      const result = await executeAssistantApplyCommand({
        deck,
        map,
        proposalSetId: inspectedProposalSet.proposalSetId,
        baseAnalysisDeckKey: currentAnalysisDeckKey ?? analysisRun.analysisDeckKey,
        baseAnalysisRunId: analysisRun.runId,
        cardDataVersion: analysisRun.cardDataVersion,
        commanderPolicyVersion: analysisRun.commanderPolicyVersion,
        idempotencyKey: applyIdempotencyRef.current,
        label: activeSelection.label,
        cuts: activeSelection.cuts,
        adds: activeSelection.adds,
        flushAndPauseAutosave,
      });
      onCommittedDeck(result.savedDeck);
      setReviewOpen(false);
      setSelectedPlanIds([]);
      setCustomMode(false);
      setCustomCuts([]);
      setCustomAdds([]);
      applyIdempotencyRef.current = null;

      const totalOut = activeSelection.cuts.reduce((s, c) => s + c.quantity, 0);
      const totalIn = activeSelection.adds.reduce((s, a) => s + a.quantity, 0);
      const eventMsg: LocalChatMessage = {
        id: `ev-${Date.now().toString(36)}`,
        role: "system-event",
        kind: "swap-applied",
        title: `已应用改动：${activeSelection.label}`,
        detail: `移出 ${totalOut} 张 · 加入 ${totalIn} 张（已自动保存版本快照，可随时回滚）`,
        createdAt: new Date().toISOString(),
      };
      const updatedMessages = [...messages, eventMsg];
      setMessages(updatedMessages);

      if (session) {
        const nextAppliedCount = (session.appliedEditsCount ?? 0) + 1;
        const saved = await saveAssistantSession({
          ...session,
          messages: updatedMessages,
          appliedEditsCount: nextAppliedCount,
        });
        setSession(saved);
      }

      const savedDossier = await appendAppliedVersionToDossier(ensureLocalDossier(), {
        versionId: result.newVersion.versionId,
        label: activeSelection.label,
        cuts: activeSelection.cuts,
        adds: activeSelection.adds,
        analysisRunIdAtApply: analysisRun.runId,
      });
      setDossier(savedDossier);

      setStatusNotice("改动已应用到当前套牌！你可以继续基于上一版分析微调，或随时点击重新分析。");
      await loadVersions();
    } catch (cause) {
      setErrorText(cause instanceof Error ? cause.message : "应用改动失败，原套牌未受影响。");
    } finally {
      setApplying(false);
    }
  };

  const handleRestoreVersion = async (versionId: string) => {
    if (restoringVersionId) return;
    setRestoringVersionId(versionId);
    setErrorText(null);
    try {
      await flushAndPauseAutosave();
      const restored = await restoreDeckVersion({
        deckId: deck.id,
        targetVersionId: versionId,
      });
      onCommittedDeck(restored.savedDeck);
      const eventMsg: LocalChatMessage = {
        id: `ev-restore-${Date.now().toString(36)}`,
        role: "system-event",
        kind: "version-restored",
        title: "已恢复历史套牌版本",
        detail: `已切回版本快照（当前改动未丢失，仍保留在历史记录中）`,
        createdAt: new Date().toISOString(),
      };
      const updatedMessages = [...messages, eventMsg];
      setMessages(updatedMessages);
      if (session) {
        const saved = await saveAssistantSession({
          ...session,
          messages: updatedMessages,
        });
        setSession(saved);
      }
      setVersionsOpen(false);
      setStatusNotice("已恢复选定历史版本。");
      await loadVersions();
    } catch (cause) {
      setErrorText(cause instanceof Error ? cause.message : "恢复历史版本失败。");
    } finally {
      setRestoringVersionId(null);
    }
  };

  const handleClearChat = async () => {
    if (session) await clearAssistantSession(session.sessionId);
    setSession(null);
    setMessages([]);
    setInspectedMessageId(null);
    setSelectedPlanIds([]);
    setCustomMode(false);
    setCustomCuts([]);
    setCustomAdds([]);
    setReviewOpen(false);
    setStatusNotice("已开启新对话（套牌版本历史与分析结果保留不变）。");
  };

  // Gate ONLY when the deck has never completed any analysis yet.
  if (!hasBaselineAnalysis || !analysisRun) {
    return (
      <section className="wb-chat-empty-gate" aria-label="AI Assistant locked">
        <div className="wb-analysis-empty-card">
          <p className="wb-eyebrow">AI DECK ASSISTANT</p>
          <h2>先完成一次套牌分析，再开启智能构筑对话</h2>
          <p>
            助手需要基于你这套牌的真实法术力结构、打法路径、引擎与组合技证据来给出建议，不会凭空编牌。
            完成首次分析后，即使你多次微调换牌，也可以持续在对话中继续优化。
          </p>
          <div className="wb-actions" style={{ marginTop: "1rem" }}>
            <button
              type="button"
              className="wb-primary"
              disabled={!canReanalyze || isReanalyzing}
              onClick={onReanalyze ?? onGoToAnalysisTab}
            >
              {isReanalyzing ? "分析进行中…前往查看" : "开始分析这套牌"}
            </button>
            <button type="button" className="wb-button" onClick={onGoToAnalysisTab}>
              查看分析页
            </button>
          </div>
        </div>
      </section>
    );
  }

  const totalSelectedCuts = activeSelection.cuts.reduce((s, c) => s + c.quantity, 0);
  const totalSelectedAdds = activeSelection.adds.reduce((s, a) => s + a.quantity, 0);
  const drawerOpen = Boolean(inspectedProposalSet);

  return (
    <section
      className={`wb-chat-workspace ${drawerOpen ? "has-drawer" : ""}`}
      aria-label="AI Deck Assistant workspace"
    >
      {/* Top status bar */}
      <header className="wb-chat-topbar">
        <div className="wb-chat-topbar-left">
          <h2>AI 构筑顾问</h2>
          <span className={`wb-status-chip ${isAnalysisStale ? "is-stale" : "is-synced"}`}>
            {isAnalysisStale ? "基于旧版分析" : "已同步最新分析"}
          </span>
        </div>
        <div className="wb-chat-topbar-actions">
          <button
            type="button"
            className={`wb-button ${dossierOpen ? "is-highlighted" : ""}`}
            onClick={() => setDossierOpen((v) => !v)}
          >
            决策档案
            {dossier
              ? ` (${(dossier.targetBracket ? 1 : 0) + (dossier.budget ? 1 : 0) + dossier.preservedThemes.length + dossier.rejectedCards.length})`
              : ""}
          </button>
          <button
            type="button"
            className="wb-button"
            onClick={() => setVersionsOpen((v) => !v)}
          >
            版本历史 ({versions.length})
          </button>
          {messages.length > 0 && (
            <button type="button" className="wb-button" onClick={() => void handleClearChat()}>
              新对话
            </button>
          )}
        </div>
      </header>

      {/* Deck Decision Dossier summary bar (editable confirmed constraints) */}
      {dossier && (
        <section className="wb-dossier-bar" aria-label="Deck Decision Dossier">
          <div className="wb-dossier-pills">
            {dossier.targetBracket && (
              <span className="wb-dossier-pill">
                目标 B{dossier.targetBracket.bracket}
                {dossier.targetBracket.note ? ` · ${dossier.targetBracket.note}` : ""}
                <button
                  type="button"
                  aria-label="移除目标档位"
                  onClick={() =>
                    void handleRemoveDossierItem((d) => ({ ...d, targetBracket: undefined }))
                  }
                >
                  ×
                </button>
              </span>
            )}
            {dossier.budget && (
              <span className="wb-dossier-pill">
                预算
                {dossier.budget.maxTotalAddedUsd !== undefined
                  ? ` 总≤$${dossier.budget.maxTotalAddedUsd}`
                  : ""}
                {dossier.budget.maxPerCardUsd !== undefined
                  ? ` 单≤$${dossier.budget.maxPerCardUsd}`
                  : ""}
                <button
                  type="button"
                  aria-label="移除预算"
                  onClick={() => void handleRemoveDossierItem((d) => ({ ...d, budget: undefined }))}
                >
                  ×
                </button>
              </span>
            )}
            {dossier.preservedThemes.map((theme) => (
              <span key={theme} className="wb-dossier-pill">
                保留主题：{theme}
                <button
                  type="button"
                  aria-label={`移除主题 ${theme}`}
                  onClick={() =>
                    void handleRemoveDossierItem((d) => ({
                      ...d,
                      preservedThemes: d.preservedThemes.filter((t) => t !== theme),
                    }))
                  }
                >
                  ×
                </button>
              </span>
            ))}
            {dossier.protectedCards
              .filter((c) => c.reason !== "commander")
              .slice(0, 6)
              .map((c) => (
                <span key={c.oracleId} className="wb-dossier-pill is-protect">
                  留：{c.name}
                  <button
                    type="button"
                    aria-label={`取消保留 ${c.name}`}
                    onClick={() =>
                      void handleRemoveDossierItem((d) => ({
                        ...d,
                        protectedCards: d.protectedCards.filter((x) => x.oracleId !== c.oracleId),
                      }))
                    }
                  >
                    ×
                  </button>
                </span>
              ))}
            {dossier.rejectedCards.slice(0, 6).map((r) => (
              <span key={`${r.scope}-${r.oracleId}`} className="wb-dossier-pill is-reject">
                {r.scope === "add-rejected" ? "不加" : "不切"}：{r.name} (
                {REJECTION_REASON_LABELS[r.reasonCode]})
                <button
                  type="button"
                  aria-label={`移除否决记录 ${r.name}`}
                  onClick={() =>
                    void handleRemoveDossierItem((d) => ({
                      ...d,
                      rejectedCards: d.rejectedCards.filter(
                        (x) => !(x.oracleId === r.oracleId && x.scope === r.scope),
                      ),
                    }))
                  }
                >
                  ×
                </button>
              </span>
            ))}
            {!dossier.targetBracket &&
              !dossier.budget &&
              dossier.preservedThemes.length === 0 &&
              dossier.rejectedCards.length === 0 && (
                <span className="wb-caption">
                  决策档案为空——随着对话推进，目标 Bracket、预算、保留主题与否决原因会自动沉淀于此。
                </span>
              )}
          </div>
          {dossierOpen && (
            <div className="wb-dossier-expanded">
              {dossier.openQuestions.filter((q) => q.status === "open").length > 0 && (
                <div className="wb-clarify-chips" style={{ marginBottom: "0.4rem" }}>
                  <span className="wb-caption">待确认问题（点击填入回复）：</span>
                  {dossier.openQuestions
                    .filter((q) => q.status === "open")
                    .map((q) => (
                      <button
                        key={q.id}
                        type="button"
                        className="wb-clarify-chip"
                        onClick={() =>
                          setUserPrompt((prev) => (prev ? `${prev}\n关于「${q.question}」：` : `关于「${q.question}」：`))
                        }
                      >
                        {q.question}
                      </button>
                    ))}
                </div>
              )}
              <div className="wb-actions">
                <button
                  type="button"
                  className="wb-primary"
                  disabled={generating}
                  onClick={() =>
                    void handleSendMessage(
                      "按当前决策档案，直接为我生成可勾选的改牌方案与单卡推荐池。",
                      primaryGoal,
                      "force-proposal",
                    )
                  }
                >
                  按当前档案生成换牌方案
                </button>
                <button
                  type="button"
                  className="wb-link"
                  onClick={() =>
                    void clearDeckDecisionDossier(deck.id).then(() => {
                      setDossier(null);
                      setDossierOpen(false);
                      setStatusNotice("已重置本套牌决策档案。");
                    })
                  }
                >
                  清空决策档案
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Non-blocking stale-analysis reminder banner */}
      {isAnalysisStale && (
        <div className="wb-stale-banner" role="status">
          <div>
            <strong>当前对话基于上一版套牌分析</strong>
            <span>
              你已对套牌做了修改
              {(session?.appliedEditsCount ?? 0) > 0
                ? `（本会话已应用 ${session?.appliedEditsCount} 次换牌）`
                : ""}
              。你可以继续对话与换牌，所有合法性、单张与预算校验均实时基于当前最新牌表；完成本轮调整后可重新分析。
            </span>
          </div>
          <div className="wb-actions">
            <button type="button" className="wb-button" onClick={onGoToAnalysisTab}>
              查看旧报告
            </button>
            {onReanalyze && (
              <button
                type="button"
                className="wb-primary"
                disabled={!canReanalyze || isReanalyzing}
                onClick={onReanalyze}
              >
                {isReanalyzing ? "重新分析中…" : "重新分析当前套牌"}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Collapsible Version History bar */}
      {versionsOpen && (
        <section className="wb-version-history-panel" aria-label="Deck version history">
          <div className="wb-version-history-head">
            <h3>套牌版本历史（本地快照）</h3>
            <button type="button" className="wb-link" onClick={() => setVersionsOpen(false)}>
              收起
            </button>
          </div>
          {versions.length === 0 ? (
            <p className="wb-caption">应用首次改牌后，这里会自动保留每一步可回滚的版本快照。</p>
          ) : (
            <ul className="wb-version-list">
              {versions.map((v) => (
                <li key={v.versionId} className="wb-version-item">
                  <div>
                    <strong>{v.label}</strong>
                    <span className="wb-caption">
                      {new Date(v.createdAt).toLocaleString()} · {v.source}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="wb-button"
                    disabled={restoringVersionId === v.versionId}
                    onClick={() => void handleRestoreVersion(v.versionId)}
                  >
                    {restoringVersionId === v.versionId ? "恢复中…" : "恢复此版本"}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {statusNotice && (
        <div className="wb-chat-toast" role="status">
          <span>{statusNotice}</span>
          <button type="button" className="wb-link" onClick={() => setStatusNotice(null)}>
            关闭
          </button>
        </div>
      )}
      {errorText && (
        <div className="wb-error" role="alert" style={{ margin: 0 }}>
          <p>{errorText}</p>
        </div>
      )}

      {/* Main split: Chat Window (primary) + Expandable Suggestion Detail Drawer (on bubble click) */}
      <div className="wb-chat-split">
        <div className="wb-chat-column">
          <div className="wb-chat-thread" role="log" aria-live="polite">
            {messages.length === 0 && !generating ? (
              <div className="wb-chat-welcome">
                <h3>你想怎么调整「{deck.name}」？</h3>
                <p className="wb-caption">
                  直接像聊天一样说出你的痛点或目标（如预算、卡地、强度、抗干扰）。助手回复会以精简气泡呈现，点击气泡即可展开完整建议与换牌编辑面板。
                </p>
                <div className="wb-starter-grid">
                  {STARTER_PROMPTS.map((starter) => (
                    <button
                      key={starter.label}
                      type="button"
                      className="wb-starter-card"
                      onClick={() => {
                        setPrimaryGoal(starter.goal);
                        setUserPrompt(starter.prompt);
                      }}
                    >
                      <strong>{starter.label}</strong>
                      <span>{starter.prompt}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => {
                if (msg.role === "system-event") {
                  return (
                    <div key={msg.id} className="wb-chat-event">
                      <button
                        type="button"
                        className="wb-chat-event-pill"
                        onClick={() => setVersionsOpen(true)}
                      >
                        <strong>{msg.title}</strong>
                        <span>{msg.detail}</span>
                        <time>{formatTimeShort(msg.createdAt)}</time>
                      </button>
                    </div>
                  );
                }

                if (msg.role === "user") {
                  return (
                    <div key={msg.id} className="wb-msg-row is-user">
                      <article className="wb-bubble is-user">
                        <p className="wb-bubble-text">{msg.text}</p>
                        <div className="wb-bubble-meta">
                          <span>{DIRECTION_LABELS[msg.goal]}</span>
                          {msg.constraintTags.map((tag) => (
                            <span key={tag}>{tag}</span>
                          ))}
                          <time>{formatTimeShort(msg.createdAt)}</time>
                        </div>
                      </article>
                    </div>
                  );
                }

                const ps = msg.proposalSet ?? null;
                const isInspected = inspectedMessageId === msg.id;
                const hasActionable = Boolean(
                  ps &&
                    (ps.swapPlans.length > 0 ||
                      ps.recommendedCuts.length > 0 ||
                      ps.recommendedAdds.length > 0),
                );
                const bubbleSegments =
                  msg.replySegments && msg.replySegments.length > 0
                    ? msg.replySegments
                    : ps?.overviewSegments ?? [{ type: "text" as const, text: msg.replyText ?? "" }];
                const bubblePreviews = msg.cardPreviews ?? ps?.cardPreviews ?? {};

                return (
                  <div key={msg.id} className="wb-msg-row is-assistant">
                    <article
                      className={`wb-bubble is-assistant ${isInspected ? "is-inspected" : ""}`}
                    >
                      <div className="wb-bubble-head">
                        <strong>pox Assistant</strong>
                        <div>
                          {ps?.analysisStale && (
                            <span className="wb-mini-badge is-stale">基于旧分析</span>
                          )}
                          <time>{formatTimeShort(msg.createdAt)}</time>
                        </div>
                      </div>

                      <div className="wb-bubble-overview" style={{ whiteSpace: "pre-wrap" }}>
                        <CardMentionText
                          segments={bubbleSegments}
                          cardPreviews={bubblePreviews}
                          onHoverPreview={onHoverPreview}
                          onSelectCard={onSelectCard}
                        />
                      </div>

                      {ps &&
                        ps.outcome === "needs-clarification" &&
                        ps.clarifyingQuestions.length > 0 && (
                          <div className="wb-clarify-box">
                            <p className="wb-caption">点击以下问题可直接填入回复框：</p>
                            <div className="wb-clarify-chips">
                              {ps.clarifyingQuestions.map((q, idx) => (
                                <button
                                  key={idx}
                                  type="button"
                                  className="wb-clarify-chip"
                                  onClick={() =>
                                    setUserPrompt((prev) => (prev ? `${prev}\n${q}` : q))
                                  }
                                >
                                  {q}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                      {ps && hasActionable && (
                        <button
                          type="button"
                          className={`wb-bubble-proposal-card ${isInspected ? "is-active" : ""}`}
                          onClick={() => openBubbleDetail(msg.id, "plans")}
                        >
                          <div className="wb-bubble-proposal-pills">
                            {ps.swapPlans.map((plan) => {
                              const swapQty = plan.cuts.reduce((s, c) => s + c.quantity, 0);
                              return (
                                <span key={plan.planId} className="wb-plan-summary-pill">
                                  <b>{DIRECTION_LABELS[plan.direction]}</b>
                                  {plan.title}
                                  <small>
                                    {swapQty}换{swapQty}
                                    {plan.deterministicDelta.totalAddedUsdKnown > 0
                                      ? ` · $${plan.deterministicDelta.totalAddedUsdKnown.toFixed(0)}`
                                      : ""}
                                  </small>
                                </span>
                              );
                            })}
                          </div>
                          <div className="wb-bubble-proposal-cta">
                            <span>
                              {ps.swapPlans.length} 套替换包 · 候选池 {ps.recommendedCuts.length}{" "}
                              删 / {ps.recommendedAdds.length} 加
                            </span>
                            <strong>
                              {isInspected ? "正在右侧编辑面板中查看 →" : "点击展开选择与编辑 →"}
                            </strong>
                          </div>
                        </button>
                      )}
                    </article>
                  </div>
                );
              })
            )}

            {generating && (
              <div className="wb-msg-row is-assistant">
                <article className="wb-bubble is-assistant is-loading" role="status">
                  <div className="wb-bubble-head">
                    <span className="wb-live-indicator">
                      <span className="wb-live-dot" aria-hidden="true" />
                      {STAGE_LABELS[activeStage] ?? "正在分析套牌并生成回复…"}
                    </span>
                    <span className="wb-elapsed-timer">
                      {genStartedAt ? formatElapsedSec(genNowMs - genStartedAt) : "00:00"}
                    </span>
                  </div>
                  {streamingText && (
                    <div className="wb-bubble-overview wb-streaming-prose">
                      {streamingText}
                      <span className="wb-stream-cursor" aria-hidden="true" />
                    </div>
                  )}
                  <div className="wb-actions" style={{ marginTop: "0.4rem" }}>
                    <span className="wb-caption">
                      {streamingText
                        ? "实时流式输出中，完成后将自动解析悬停卡图与决策档案…"
                        : "对话回合通常数秒内响应，生成完整替换包约需 15–50 秒，期间可随时取消。"}
                    </span>
                    <button
                      type="button"
                      className="wb-link"
                      onClick={() => abortRef.current?.abort()}
                    >
                      取消
                    </button>
                  </div>
                </article>
              </div>
            )}
            <div ref={threadEndRef} />
          </div>

          {/* Collapsible constraints popover right above composer */}
          {constraintsOpen && (
            <section className="wb-composer-constraints" aria-label="Constraints and budget">
              <div className="wb-composer-constraints-head">
                <strong>预算与构筑约束</strong>
                <button
                  type="button"
                  className="wb-link"
                  onClick={() => setConstraintsOpen(false)}
                >
                  完成
                </button>
              </div>
              <div className="wb-budget-row">
                <label className="wb-field">
                  新增总价上限 (USD)
                  <input
                    type="number"
                    min="1"
                    step="1"
                    placeholder="如 30"
                    value={maxTotalUsdText}
                    onChange={(e) => setMaxTotalUsdText(e.target.value)}
                  />
                </label>
                <label className="wb-field">
                  单卡上限 (USD，可选)
                  <input
                    type="number"
                    min="1"
                    step="1"
                    placeholder="如 10"
                    value={maxPerCardUsdText}
                    onChange={(e) => setMaxPerCardUsdText(e.target.value)}
                  />
                </label>
              </div>
              <div className="wb-ban-cats">
                {BAN_CATEGORY_OPTIONS.map((cat) => (
                  <label key={cat.id} className="wb-checkbox-inline">
                    <input
                      type="checkbox"
                      checked={banCategories.includes(cat.id)}
                      onChange={(e) =>
                        setBanCategories((prev) =>
                          e.target.checked
                            ? [...prev, cat.id]
                            : prev.filter((item) => item !== cat.id),
                        )
                      }
                    />
                    {cat.label}
                  </label>
                ))}
              </div>
              <label className="wb-checkbox-inline">
                <input
                  type="checkbox"
                  checked={preferMaybeboard}
                  onChange={(e) => setPreferMaybeboard(e.target.checked)}
                />
                优先从备选区（Maybeboard）挑牌
              </label>
              <label className="wb-field">
                锁定保留牌（不可被推荐移出，可按 Ctrl 多选）
                <select
                  multiple
                  size={4}
                  value={keepOracleIds}
                  onChange={(e) =>
                    setKeepOracleIds(Array.from(e.target.selectedOptions).map((o) => o.value))
                  }
                >
                  {mainboardCardOptions.map((c) => (
                    <option key={c.oracleId} value={c.oracleId}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            </section>
          )}

          {/* Chat Composer */}
          <form
            className="wb-chat-composer"
            onSubmit={(e) => {
              e.preventDefault();
              void handleSendMessage();
            }}
          >
            <textarea
              rows={2}
              value={userPrompt}
              onChange={(e) => setUserPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  void handleSendMessage();
                }
              }}
              placeholder="输入你想改进的方向、预算或疑问…（Enter 发送，Shift+Enter 换行）"
              disabled={generating}
            />
            <div className="wb-composer-bar">
              <div className="wb-composer-controls">
                <label className="wb-composer-goal">
                  <span className="wb-sr-only">优化目标</span>
                  <select
                    value={primaryGoal}
                    onChange={(e) => setPrimaryGoal(e.target.value as AssistantGoalTag)}
                    disabled={generating}
                  >
                    {GOAL_OPTIONS.map((g) => (
                      <option key={g.id} value={g.id}>
                        目标：{g.label}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className={`wb-button ${constraintsOpen || activeConstraintSummary.length > 0 ? "is-highlighted" : ""}`}
                  onClick={() => setConstraintsOpen((v) => !v)}
                >
                  约束与预算
                  {activeConstraintSummary.length > 0
                    ? ` (${activeConstraintSummary.length})`
                    : ""}
                </button>
              </div>
              <div className="wb-actions">
                <button
                  type="button"
                  className="wb-button"
                  disabled={generating}
                  onClick={() =>
                    void handleSendMessage(
                      userPrompt.trim() || "请基于当前决策档案，直接生成可勾选的改牌方案。",
                      primaryGoal,
                      "force-proposal",
                    )
                  }
                >
                  出改牌方案
                </button>
                <button type="submit" className="wb-primary" disabled={generating}>
                  {generating ? "回复中…" : "发送"}
                </button>
              </div>
            </div>
          </form>
        </div>

        {/* Expandable Proposal Detail & Edit Drawer */}
        {inspectedProposalSet && (
          <aside className="wb-proposal-drawer" aria-label="Proposal detail and edit panel">
            <header className="wb-proposal-drawer-head">
              <div>
                <p className="wb-eyebrow" style={{ marginBottom: "0.2rem" }}>
                  建议详情与改牌编辑
                </p>
                <h3>
                  {inspectedProposalSet.swapPlans.length} 套对称替换包 ·{" "}
                  {inspectedProposalSet.recommendedCuts.length} 删 /{" "}
                  {inspectedProposalSet.recommendedAdds.length} 加
                </h3>
              </div>
              <button
                type="button"
                className="wb-button"
                onClick={() => {
                  setInspectedMessageId(null);
                  setReviewOpen(false);
                }}
              >
                收起面板 ×
              </button>
            </header>

            <div className="wb-proposal-subtabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={detailTab === "plans"}
                className={detailTab === "plans" ? "is-active" : ""}
                onClick={() => setDetailTab("plans")}
              >
                推荐替换包 ({inspectedProposalSet.swapPlans.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={detailTab === "pool"}
                className={detailTab === "pool" ? "is-active" : ""}
                onClick={() => setDetailTab("pool")}
              >
                单卡池自由拼装 ({inspectedProposalSet.recommendedCuts.length}/
                {inspectedProposalSet.recommendedAdds.length})
              </button>
            </div>

            <div className="wb-proposal-drawer-body">
              {inspectedProposalSet.coverageNote && (
                <p className="wb-notice" style={{ marginTop: 0 }}>
                  {inspectedProposalSet.coverageNote}
                </p>
              )}

              {detailTab === "plans" ? (
                <div className="wb-swap-plans">
                  {inspectedProposalSet.swapPlans.length === 0 ? (
                    <p className="wb-caption">本次回复未包含替换包，可切换到单卡池查看建议。</p>
                  ) : (
                    inspectedProposalSet.swapPlans.map((plan) => {
                      const selected = !customMode && selectedPlanIds.includes(plan.planId);
                      const alreadyCutNames = plan.cuts
                        .filter((c) => (liveMainboardOracleCounts.get(c.oracleId) ?? 0) < c.quantity)
                        .map((c) => c.name);
                      return (
                        <article
                          key={plan.planId}
                          className={`wb-swap-plan-card ${selected ? "is-selected" : ""}`}
                        >
                          <div className="wb-swap-plan-header">
                            <label className="wb-checkbox-inline">
                              <input
                                type="checkbox"
                                checked={selected}
                                onChange={() => handleTogglePlan(plan.planId)}
                              />
                              <strong>{plan.title}</strong>
                            </label>
                            <span className="wb-direction-badge">
                              {DIRECTION_LABELS[plan.direction]}
                            </span>
                          </div>

                          {alreadyCutNames.length > 0 && (
                            <p className="wb-mini-stale-note">
                              提示：{alreadyCutNames.join("、")} 在当前牌表中已移出或张数不足，应用前会实时重新校验。
                            </p>
                          )}

                          <p className="wb-plan-rationale">
                            <CardMentionText
                              segments={plan.planRationaleSegments}
                              cardPreviews={inspectedProposalSet.cardPreviews}
                              onHoverPreview={onHoverPreview}
                                                            onSelectCard={onSelectCard}
                            />
                          </p>

                          <div className="wb-swap-columns">
                            <div className="wb-swap-col is-cut">
                              <strong>移出 ({plan.cuts.reduce((s, c) => s + c.quantity, 0)})</strong>
                              <ul>
                                {plan.cuts.map((c) => (
                                  <li key={c.oracleId}>
                                    <span className="wb-qty-badge is-cut">-{c.quantity}</span>
                                    <CardMentionChip
                                      oracleId={c.oracleId}
                                      displayText={c.name}
                                      zone="deck"
                                      preview={inspectedProposalSet.cardPreviews[c.oracleId]}
                                      onHoverPreview={onHoverPreview}
                                                                            onSelectCard={onSelectCard}
                                    />
                                  </li>
                                ))}
                              </ul>
                            </div>
                            <div className="wb-swap-col is-add">
                              <strong>加入 ({plan.adds.reduce((s, a) => s + a.quantity, 0)})</strong>
                              <ul>
                                {plan.adds.map((a) => (
                                  <li key={a.oracleId}>
                                    <span className="wb-qty-badge is-add">+{a.quantity}</span>
                                    <CardMentionChip
                                      oracleId={a.oracleId}
                                      displayText={a.name}
                                      zone="candidate"
                                      preview={inspectedProposalSet.cardPreviews[a.oracleId]}
                                      onHoverPreview={onHoverPreview}
                                                                            onSelectCard={onSelectCard}
                                    />
                                  </li>
                                ))}
                              </ul>
                            </div>
                          </div>

                          <div className="wb-delta-strip">
                            <span>
                              非地均费 {plan.deterministicDelta.averageNonlandMvBefore.toFixed(2)} →{" "}
                              {plan.deterministicDelta.averageNonlandMvAfter.toFixed(2)}
                            </span>
                            <span>
                              地牌 {plan.deterministicDelta.landCountBefore} →{" "}
                              {plan.deterministicDelta.landCountAfter}
                            </span>
                            <span>
                              GC {plan.deterministicDelta.gameChangerCountBefore} →{" "}
                              {plan.deterministicDelta.gameChangerCountAfter}
                            </span>
                            <span>
                              新增估价 ${plan.deterministicDelta.totalAddedUsdKnown.toFixed(2)}
                              {plan.deterministicDelta.unknownPriceAddOracleIds.length > 0
                                ? ` (+${plan.deterministicDelta.unknownPriceAddOracleIds.length} 未知)`
                                : ""}
                            </span>
                          </div>

                          {plan.validation.warnings.length > 0 && (
                            <ul className="wb-warning-list">
                              {plan.validation.warnings.map((w, idx) => (
                                <li key={`${w.code}-${idx}`} className={`wb-warn-${w.severity}`}>
                                  {w.message}
                                </li>
                              ))}
                            </ul>
                          )}
                        </article>
                      );
                    })
                  )}
                </div>
              ) : (
                <div className="wb-rec-pools">
                  <div className="wb-rec-pool-col">
                    <h4>建议移出池 ({inspectedProposalSet.recommendedCuts.length})</h4>
                    {inspectedProposalSet.recommendedCuts.map((c) => {
                      const checked =
                        customMode && customCuts.some((x) => x.oracleId === c.oracleId);
                      const inLiveDeck = (liveMainboardOracleCounts.get(c.oracleId) ?? 0) > 0;
                      return (
                        <div
                          key={c.oracleId}
                          className={`wb-rec-item ${checked ? "is-selected" : ""}`}
                        >
                          <div className="wb-rec-item-top">
                            <CardMentionChip
                              oracleId={c.oracleId}
                              displayText={c.name}
                              zone="deck"
                              preview={inspectedProposalSet.cardPreviews[c.oracleId]}
                              onHoverPreview={onHoverPreview}
                                                            onSelectCard={onSelectCard}
                            />
                            <div className="wb-rec-item-actions">
                              <button
                                type="button"
                                className="wb-link"
                                disabled={!inLiveDeck && !checked}
                                onClick={() => handleToggleCustomCut(c.oracleId, c.name)}
                              >
                                {!inLiveDeck && !checked
                                  ? "已移出"
                                  : checked
                                    ? "✓ 已选移出"
                                    : "+ 选为移出"}
                              </button>
                              <button
                                type="button"
                                className="wb-link wb-link-muted"
                                onClick={() =>
                                  setRejectingCardKey((prev) =>
                                    prev === `cut:${c.oracleId}` ? null : `cut:${c.oracleId}`,
                                  )
                                }
                              >
                                留着不切
                              </button>
                            </div>
                          </div>
                          {rejectingCardKey === `cut:${c.oracleId}` && (
                            <div className="wb-reject-reason-bar">
                              <span className="wb-caption">保留原因：</span>
                              {(["user-likes-current", "meta-need", "other"] as const).map(
                                (reason) => (
                                  <button
                                    key={reason}
                                    type="button"
                                    className="wb-clarify-chip"
                                    onClick={() =>
                                      void handleRecordCardRejection(
                                        c.oracleId,
                                        c.name,
                                        "cut-rejected",
                                        reason,
                                      )
                                    }
                                  >
                                    {REJECTION_REASON_LABELS[reason]}
                                  </button>
                                ),
                              )}
                            </div>
                          )}
                          <div className="wb-rec-tags">
                            {c.directions.map((d) => (
                              <span key={d} className="wb-direction-badge">
                                {DIRECTION_LABELS[d]}
                              </span>
                            ))}
                          </div>
                          <p className="wb-rec-reason">
                            <CardMentionText
                              segments={c.reasonSegments}
                              cardPreviews={inspectedProposalSet.cardPreviews}
                              onHoverPreview={onHoverPreview}
                                                            onSelectCard={onSelectCard}
                            />
                          </p>
                          {c.impactWarnings.length > 0 && (
                            <ul className="wb-warning-list">
                              {c.impactWarnings.map((w, i) => (
                                <li key={i} className={`wb-warn-${w.severity}`}>
                                  {w.message}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="wb-rec-pool-col">
                    <h4>建议加入池 ({inspectedProposalSet.recommendedAdds.length})</h4>
                    {inspectedProposalSet.recommendedAdds.map((a) => {
                      const checked =
                        customMode && customAdds.some((x) => x.oracleId === a.oracleId);
                      return (
                        <div
                          key={a.oracleId}
                          className={`wb-rec-item ${checked ? "is-selected" : ""}`}
                        >
                          <div className="wb-rec-item-top">
                            <div>
                              <CardMentionChip
                                oracleId={a.oracleId}
                                displayText={a.name}
                                zone="candidate"
                                preview={inspectedProposalSet.cardPreviews[a.oracleId]}
                                onHoverPreview={onHoverPreview}
                                                                onSelectCard={onSelectCard}
                              />
                              <span className="wb-price-pill">
                                {a.priceUsd !== null ? `$${a.priceUsd.toFixed(2)}` : "价格未知"}
                              </span>
                            </div>
                            <div className="wb-rec-item-actions">
                              <button
                                type="button"
                                className="wb-link"
                                onClick={() => handleToggleCustomAdd(a.oracleId, a.name)}
                              >
                                {checked ? "✓ 已选加入" : "+ 选为加入"}
                              </button>
                              <button
                                type="button"
                                className="wb-link wb-link-muted"
                                onClick={() =>
                                  setRejectingCardKey((prev) =>
                                    prev === `add:${a.oracleId}` ? null : `add:${a.oracleId}`,
                                  )
                                }
                              >
                                排除
                              </button>
                            </div>
                          </div>
                          {rejectingCardKey === `add:${a.oracleId}` && (
                            <div className="wb-reject-reason-bar">
                              <span className="wb-caption">排除原因：</span>
                              {(
                                ["budget", "off-theme", "power-too-high", "other"] as const
                              ).map((reason) => (
                                <button
                                  key={reason}
                                  type="button"
                                  className="wb-clarify-chip"
                                  onClick={() =>
                                    void handleRecordCardRejection(
                                      a.oracleId,
                                      a.name,
                                      "add-rejected",
                                      reason,
                                    )
                                  }
                                >
                                  {REJECTION_REASON_LABELS[reason]}
                                </button>
                              ))}
                            </div>
                          )}
                          <div className="wb-rec-tags">
                            {a.directions.map((d) => (
                              <span key={d} className="wb-direction-badge">
                                {DIRECTION_LABELS[d]}
                              </span>
                            ))}
                          </div>
                          <p className="wb-rec-reason">
                            <CardMentionText
                              segments={a.reasonSegments}
                              cardPreviews={inspectedProposalSet.cardPreviews}
                              onHoverPreview={onHoverPreview}
                                                            onSelectCard={onSelectCard}
                            />
                          </p>
                          <p className="wb-caption">
                            权衡：
                            <CardMentionText
                              segments={a.tradeoffSegments}
                              cardPreviews={inspectedProposalSet.cardPreviews}
                              onHoverPreview={onHoverPreview}
                                                            onSelectCard={onSelectCard}
                            />
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Review-Before-Apply confirmation block */}
              {reviewOpen && (
                <section className="wb-apply-review" aria-label="Review changes before applying">
                  <h4>确认应用以下改动到当前套牌</h4>
                  {validatingSelection ? (
                    <p className="wb-caption">正在基于当前实时牌表校验合法性、单张与预算…</p>
                  ) : compositeValidation && compositeDelta ? (
                    <>
                      <div className="wb-swap-columns">
                        <div className="wb-swap-col is-cut">
                          <strong>移出 ({totalSelectedCuts})</strong>
                          <ul>
                            {activeSelection.cuts.map((c) => (
                              <li key={c.oracleId}>
                                -{c.quantity} {c.name}
                              </li>
                            ))}
                          </ul>
                        </div>
                        <div className="wb-swap-col is-add">
                          <strong>加入 ({totalSelectedAdds})</strong>
                          <ul>
                            {activeSelection.adds.map((a) => (
                              <li key={a.oracleId}>
                                +{a.quantity} {a.name}
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>
                      <div className="wb-delta-strip">
                        <span>
                          非地均费 {compositeDelta.averageNonlandMvBefore.toFixed(2)} →{" "}
                          {compositeDelta.averageNonlandMvAfter.toFixed(2)}
                        </span>
                        <span>
                          地牌 {compositeDelta.landCountBefore} → {compositeDelta.landCountAfter}
                        </span>
                        <span>
                          GC {compositeDelta.gameChangerCountBefore} →{" "}
                          {compositeDelta.gameChangerCountAfter}
                        </span>
                        <span>新增估价 ${compositeDelta.totalAddedUsdKnown.toFixed(2)}</span>
                      </div>
                      {compositeValidation.errors.length > 0 && (
                        <div className="wb-error" role="alert">
                          {compositeValidation.errors.map((err, idx) => (
                            <p key={idx}>
                              [{err.code}] {err.message}
                            </p>
                          ))}
                        </div>
                      )}
                      {compositeValidation.warnings.length > 0 && (
                        <ul className="wb-warning-list">
                          {compositeValidation.warnings.map((w, idx) => (
                            <li key={idx} className={`wb-warn-${w.severity}`}>
                              {w.message}
                            </li>
                          ))}
                        </ul>
                      )}
                      <div className="wb-actions" style={{ marginTop: "0.5rem" }}>
                        <button
                          type="button"
                          className="wb-primary"
                          disabled={!compositeValidation.valid || applying}
                          onClick={() => void handleConfirmApply()}
                        >
                          {applying ? "应用中…" : "确认应用到套牌"}
                        </button>
                        <button
                          type="button"
                          className="wb-button"
                          disabled={applying}
                          onClick={() => setReviewOpen(false)}
                        >
                          取消
                        </button>
                      </div>
                    </>
                  ) : null}
                </section>
              )}
            </div>

            {/* Sticky footer apply bar */}
            <footer className="wb-proposal-drawer-foot">
              <div className="wb-selection-summary">
                <strong>
                  已选：移出 {totalSelectedCuts} / 加入 {totalSelectedAdds}
                </strong>
                {totalSelectedCuts !== totalSelectedAdds && (
                  <span className="wb-warn-critical">数量需相等才能应用</span>
                )}
              </div>
              <div className="wb-actions">
                {(totalSelectedCuts > 0 || totalSelectedAdds > 0) && (
                  <button
                    type="button"
                    className="wb-link"
                    onClick={() => {
                      setSelectedPlanIds([]);
                      setCustomCuts([]);
                      setCustomAdds([]);
                      setReviewOpen(false);
                    }}
                  >
                    清空选择
                  </button>
                )}
                <button
                  type="button"
                  className="wb-primary"
                  disabled={
                    validatingSelection ||
                    totalSelectedCuts === 0 ||
                    totalSelectedCuts !== totalSelectedAdds
                  }
                  onClick={() => void handleReviewSelection()}
                >
                  {validatingSelection ? "校验中…" : "核查并应用"}
                </button>
              </div>
            </footer>
          </aside>
        )}
      </div>
    </section>
  );
}
