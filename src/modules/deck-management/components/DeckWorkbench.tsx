"use client";

import {
  GuardedLink as Link,
  useUnsavedDeckGuard,
} from "@/modules/deck-management/components/NavigationGuard";
import { get, set } from "idb-keyval";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  addCardToZone,
  computeDeckStats,
  normalizeName,
  type Deck,
  type DeckEntry,
} from "@/lib/deck";
import { useResolvedCards } from "@/modules/deck-management/deck-cards";
import { getDeck, saveDeck } from "@/modules/deck-management/deck-store";
import { DeckAutosave, type AutosaveState } from "@/modules/deck-management/deck-autosave";
import {
  applyZoneText,
  replaceEntryPrinting,
  matchesEntry,
  serializeEntry,
  DECK_ZONES,
  groupEntries,
  moveEntry,
  serializeDeck,
  ZONE_LABELS,
  type DeckGrouping,
  type DeckSorting,
  type DeckView,
  type DeckZone,
} from "@/modules/deck-management/deck-workbench";
import DeckCards from "@/modules/deck-management/components/DeckCards";
import CardPreview from "@/modules/deck-management/components/CardPreview";
import PrintingPicker from "@/modules/deck-management/components/PrintingPicker";
import CardDetails from "@/modules/deck-management/components/CardDetails";
import type { ResolvedCard } from "@/modules/deck-management/deck-card-contracts";
import { type PrintingOption } from "@/modules/data-foundation/printing-selection";
import DeckStatistics, { statsCards } from "@/modules/deck-management/components/DeckStatistics";
import DeckSearch from "@/modules/deck-management/components/DeckSearch";
import DeckStatus from "@/modules/deck-management/components/DeckStatus";
import AnalysisReportView from "@/modules/deck-analysis/04-report/components/AnalysisReportView";
import VersionDiffView from "@/modules/deck-analysis/04-report/components/VersionDiffView";
import AssistantPanel from "@/modules/assistant/components/AssistantPanel";
import type { LocalizedCardPreview } from "@/modules/assistant/contracts";
import { cardForEntry, resolutionIdentity } from "@/modules/deck-management/card-resolution-cache";
import { Icon } from "@/modules/data-foundation/components/ManaSymbols";
import { computeAnalysisDeckKey } from "@/modules/deck-analysis/01-basic-analysis/analysis-deck-key";
import type { PlayerAnalysisReportV2 } from "@/modules/deck-analysis/04-report/contracts";
import type { PlayerSafeWorkbenchRunView } from "@/modules/deck-analysis/04-report/workbench-analysis-store";
import { checkDeckConstruction } from "@/modules/deck-management/deck-construction";

const EMPTY: DeckEntry[] = [];
const VIEWS: { value: DeckView; label: string }[] = [
  { value: "text", label: "Text" },
  { value: "condensed", label: "Condensed Text" },
  { value: "grid", label: "Visual Grid" },
  { value: "stacks", label: "Visual Stacks" },
  { value: "split", label: "Visual Stacks (Split)" },
  { value: "spoiler", label: "Visual Spoiler" },
];
const GROUPS: { value: DeckGrouping; label: string }[] = [
  { value: "type", label: "Type" },
  { value: "subtype", label: "SubType" },
  { value: "type-tag", label: "Type & Tag" },
  { value: "tag", label: "Tag" },
  { value: "color", label: "Color" },
  { value: "identity", label: "Color Identity" },
  { value: "mana", label: "Mana Value" },
  { value: "set", label: "Set" },
  { value: "none", label: "No Grouping" },
];
const zoneText = (deck: Deck, zone: DeckZone) => (deck[zone] ?? []).map(serializeEntry).join("\n");
const quantity = (entries: DeckEntry[]) => entries.reduce((sum, entry) => sum + entry.quantity, 0);

type WorkspaceMode = "deck" | "analysis" | "assistant";

const ANALYSIS_STAGE_LABELS: Record<string, string> = {
  queued: "Queued for analysis…",
  resolving: "Step 1/5 · Resolving cards & canonical deck identity…",
  basic: "Step 2/5 · Running basic analysis (mana, roles, construction)…",
  advanced: "Step 3/5 · Running game plan (S-24), engine discovery (S-25), combos & synergies…",
  review: "Step 4/5 · Running rules audit (A-31), feasibility & bracket evaluation…",
  report: "Step 5/5 · Assembling player report & assistant pack…",
  complete: "Complete",
  failed: "Failed",
};

const ANALYSIS_STAGE_STEPS: ReadonlyArray<{ id: string; label: string }> = [
  { id: "resolving", label: "Resolve" },
  { id: "basic", label: "Basic" },
  { id: "advanced", label: "Plan & Engines" },
  { id: "review", label: "Audit & Eval" },
  { id: "report", label: "Report" },
];

function formatElapsedMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function baselineRunStorageKey(deckId: string): string {
  return `pox/deck-baseline-run/${deckId}`;
}

export default function DeckWorkbench({
  deckId,
  analysisReport = null,
}: {
  deckId: string;
  analysisReport?: PlayerAnalysisReportV2 | null;
}) {
  const [deck, setDeck] = useState<Deck | null>(null);
  const [loadError, setLoadError] = useState("");
  const [notFound, setNotFound] = useState(false);
  const [saveState, setSaveState] = useState<AutosaveState>({ status: "saved", error: null });
  const autosave = useRef<DeckAutosave | null>(null);
  const [view, setView] = useState<DeckView>("text");
  const [group, setGroup] = useState<DeckGrouping>("type");
  const [sort, setSort] = useState<DeckSorting>("name");
  const [zone, setZone] = useState<DeckZone>("mainboard");
  const [selectedName, setSelectedName] = useState("");
  const [previewFaceIndex, setPreviewFaceIndex] = useState(0);
  const [detailsCard, setDetailsCard] = useState<ResolvedCard | null>(null);
  const [showMobileCard, setShowMobileCard] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [showMana, setShowMana] = useState(false);
  const [showSet, setShowSet] = useState(false);
  const [printingTarget, setPrintingTarget] = useState<{ zone: DeckZone; key: string } | null>(
    null,
  );
  const [printingError, setPrintingError] = useState("");
  const printingFocus = useRef<string | null>(null);
  const [preferenceError, setPreferenceError] = useState("");
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>("deck");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [reportPreviewOracleId, setReportPreviewOracleId] = useState<string | null>(null);
  const [hoverHighlight, setHoverHighlight] = useState<{
    oracleIds: ReadonlySet<string>;
    label: string;
  } | null>(null);
  const [pinnedHighlight, setPinnedHighlight] = useState<{
    oracleIds: ReadonlySet<string>;
    label: string;
  } | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkZone, setBulkZone] = useState<DeckZone>("mainboard");
  const [bulkDrafts, setBulkDrafts] = useState<Record<DeckZone, string>>({
    commanders: "",
    mainboard: "",
    sideboard: "",
    maybeboard: "",
    companions: "",
  });
  const [bulkError, setBulkError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [analysisRun, setAnalysisRun] = useState<PlayerSafeWorkbenchRunView | null>(null);
  const [baselineAnalysisRun, setBaselineAnalysisRun] = useState<PlayerSafeWorkbenchRunView | null>(
    null,
  );
  const [lastCompletedRunId, setLastCompletedRunId] = useState<string | null>(null);
  const [analysisLookupLoading, setAnalysisLookupLoading] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [assistantPreviewCard, setAssistantPreviewCard] = useState<LocalizedCardPreview | null>(
    null,
  );

  // Restore last completed baseline analysis run for this deck so edits never lock Assistant.
  useEffect(() => {
    if (analysisReport) return;
    let cancelled = false;
    setBaselineAnalysisRun(null);
    setLastCompletedRunId(null);
    void get<string>(baselineRunStorageKey(deckId))
      .then(async (savedRunId) => {
        if (cancelled || !savedRunId) return;
        const res = await fetch(`/api/decks/analyze/${encodeURIComponent(savedRunId)}`, {
          cache: "no-store",
        });
        if (cancelled || !res.ok) return;
        const data = (await res.json()) as { run?: PlayerSafeWorkbenchRunView };
        if (cancelled || !data.run) return;
        if (data.run.status === "complete" && data.run.report) {
          setBaselineAnalysisRun(data.run);
          setLastCompletedRunId(data.run.runId);
        }
      })
      .catch(() => {
        // Non-fatal: exact lookup below will still find any analyzed version.
      });
    return () => {
      cancelled = true;
    };
  }, [deckId, analysisReport]);

  const rememberBaselineRun = useCallback(
    (run: PlayerSafeWorkbenchRunView) => {
      if (run.status === "complete" && run.report) {
        setBaselineAnalysisRun(run);
        setLastCompletedRunId(run.runId);
        void set(baselineRunStorageKey(deckId), run.runId).catch(() => {
          // Non-fatal storage error.
        });
      }
    },
    [deckId],
  );

  useEffect(() => {
    let cancelled = false;
    getDeck(deckId)
      .then((stored) => {
        if (cancelled) return;
        if (!stored) setNotFound(true);
        else {
          autosave.current?.dispose();
          autosave.current = new DeckAutosave(stored, saveDeck, setSaveState);
          setSaveState(autosave.current.state);
          setDeck(stored);
          setBulkOpen(false);
          setBulkError("");
        }
      })
      .catch(() => {
        if (!cancelled)
          setLoadError(
            "Could not read this deck. Check browser storage permissions and reopen it.",
          );
      });
    get<{
      view?: DeckView;
      group?: DeckGrouping;
      sort?: DeckSorting;
      showMana?: boolean;
      showSetV2?: boolean;
    }>("pox/workbench-view")
      .then((prefs) => {
        if (!prefs || cancelled) return;
        if (VIEWS.some(({ value }) => value === prefs.view)) setView(prefs.view!);
        if (GROUPS.some(({ value }) => value === prefs.group)) setGroup(prefs.group!);
        if (["name", "mana", "color"].includes(prefs.sort ?? "")) setSort(prefs.sort!);
        if (typeof prefs.showMana === "boolean") setShowMana(prefs.showMana);
        if (typeof prefs.showSetV2 === "boolean") setShowSet(prefs.showSetV2);
      })
      .catch(() => {
        if (!cancelled)
          setPreferenceError("View preferences could not be loaded. You can still change views.");
      });
    return () => {
      cancelled = true;
      autosave.current?.dispose();
      autosave.current = null;
    };
  }, [deckId]);

  useLayoutEffect(() => {
    if (deck) autosave.current?.update(deck);
  }, [deck]);

  const commanders = deck?.commanders ?? EMPTY,
    mainboard = deck?.mainboard ?? EMPTY,
    sideboard = deck?.sideboard ?? EMPTY,
    maybeboard = deck?.maybeboard ?? EMPTY,
    companions = deck?.companions ?? EMPTY;
  const {
    map,
    missing,
    loading,
    error: resolveError,
    dataStale,
    versionError,
    reload,
  } = useResolvedCards(commanders, mainboard, sideboard, maybeboard, companions);
  useEffect(() => {
    if (!printingTarget && !detailsCard && !loading && printingFocus.current) {
      const key = printingFocus.current;
      // A newly selected printing can move from Unresolved back into its resolved group.
      // Wait for that render and native dialog.close() before restoring focus.
      const frame = requestAnimationFrame(() => {
        document
          .querySelector<HTMLButtonElement>(
            `[data-entry-key="${CSS.escape(key)}"] .wb-entry-trigger`,
          )
          ?.focus();
        printingFocus.current = null;
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [printingTarget, detailsCard, loading]);
  const bulkDirty = Boolean(
    deck &&
    bulkOpen &&
    !exporting &&
    DECK_ZONES.some((value) => bulkDrafts[value] !== zoneText(deck, value)),
  );
  const saving = saveState.status === "pending" || saveState.status === "saving";
  const saveError =
    saveState.status === "failed"
      ? `Automatic save failed. Your changes remain on this page. ${saveState.error} Select the save status to retry.`
      : "";
  useUnsavedDeckGuard(saveState.status !== "saved" || bulkDirty);
  const statsReady = [...commanders, ...mainboard].every((entry) =>
    Boolean(cardForEntry(map, entry)),
  );
  const construction = useMemo(
    () => (deck && statsReady ? checkDeckConstruction(deck, map) : null),
    [deck, map, statsReady],
  );
  const resolvedDataVersion = useMemo(() => {
    const first = [...commanders, ...mainboard]
      .map((entry) => cardForEntry(map, entry))
      .find(Boolean);
    return first?.dataVersion ?? null;
  }, [commanders, mainboard, map]);
  const currentAnalysisDeckKey = useMemo(() => {
    if (!statsReady || !resolvedDataVersion || commanders.length === 0 || mainboard.length === 0) {
      return null;
    }
    try {
      return computeAnalysisDeckKey({
        commanders: commanders.map((entry) => ({
          oracleId: cardForEntry(map, entry)!.oracle_id,
          quantity: entry.quantity,
        })),
        mainboard: mainboard.map((entry) => ({
          oracleId: cardForEntry(map, entry)!.oracle_id,
          quantity: entry.quantity,
        })),
        cardDataVersion: resolvedDataVersion,
      }).analysisDeckKey;
    } catch {
      return null;
    }
  }, [statsReady, resolvedDataVersion, commanders, mainboard, map]);

  // Read-only lookup when canonical analysisDeckKey changes; never starts analysis automatically.
  useEffect(() => {
    if (analysisReport) return;
    if (!currentAnalysisDeckKey) {
      setAnalysisRun(null);
      return;
    }
    let cancelled = false;
    setAnalysisLookupLoading(true);
    setAnalysisError(null);
    void fetch("/api/decks/analyze/lookup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        commanders: commanders.map((e) => ({ name: e.name, quantity: e.quantity })),
        mainboard: mainboard.map((e) => ({ name: e.name, quantity: e.quantity })),
      }),
    })
      .then(async (res) => {
        if (cancelled) return;
        if (!res.ok) {
          const data = (await res.json().catch(() => null)) as { error?: string } | null;
          setAnalysisError(data?.error ?? null);
          setAnalysisRun(null);
          return;
        }
        const data = (await res.json()) as { run: PlayerSafeWorkbenchRunView | null };
        if (data.run?.status === "complete" && data.run.report) {
          rememberBaselineRun(data.run);
        }
        setAnalysisRun(data.run);
      })
      .catch(() => {
        if (!cancelled) setAnalysisRun(null);
      })
      .finally(() => {
        if (!cancelled) setAnalysisLookupLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // Keyed strictly on currentAnalysisDeckKey so printing switches, flavor aliases (Zethi/Chun-Li),
    // deck renames, or maybeboard edits do not re-fetch or invalidate the current analysis.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentAnalysisDeckKey, analysisReport]);

  // Poll active analysis run until terminal status (complete or failed).
  const isAnalysisRunning =
    analysisRun?.status === "queued" || analysisRun?.status === "running";
  useEffect(() => {
    if (!isAnalysisRunning) return;
    setNowMs(Date.now());
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [isAnalysisRunning]);

  useEffect(() => {
    if (!analysisRun || (analysisRun.status !== "queued" && analysisRun.status !== "running")) {
      return;
    }
    let cancelled = false;
    const runId = analysisRun.runId;
    const timer = setInterval(() => {
      void fetch(`/api/decks/analyze/${encodeURIComponent(runId)}`, { cache: "no-store" })
        .then(async (res) => {
          if (cancelled || !res.ok) return;
          const data = (await res.json()) as { run: PlayerSafeWorkbenchRunView };
          if (cancelled) return;
          setAnalysisRun(data.run);
          if (data.run.status === "complete" && data.run.report) {
            rememberBaselineRun(data.run);
          }
        })
        .catch(() => {
          // Keep polling on transient local hiccup; server remains source of truth.
        });
    }, 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [analysisRun?.runId, analysisRun?.status, rememberBaselineRun]);

  // Effective baseline analysis run: exact match first, otherwise last completed baseline for this deck.
  const exactCurrentRun =
    analysisRun && analysisRun.analysisDeckKey === currentAnalysisDeckKey ? analysisRun : null;
  const effectiveBaselineRun =
    exactCurrentRun?.status === "complete" && exactCurrentRun.report
      ? exactCurrentRun
      : baselineAnalysisRun;
  const isAnalysisStale = Boolean(
    effectiveBaselineRun &&
      currentAnalysisDeckKey &&
      effectiveBaselineRun.analysisDeckKey !== currentAnalysisDeckKey,
  );

  const canAnalyze = Boolean(
    deck &&
      statsReady &&
      construction &&
      (construction.status === "legal" || construction.status === "review") &&
      currentAnalysisDeckKey,
  );
  const analyzeDisabledReason = !statsReady
    ? "Wait for all cards to resolve before running analysis."
    : construction && construction.status === "invalid"
      ? `Fix Commander construction errors first (${construction.errors[0] ?? "invalid deck"}).`
      : null;

  const handleStartAnalysis = useCallback(() => {
    if (!deck || !canAnalyze) return;
    setAnalysisError(null);
    setWorkspaceMode("analysis");
    const parentRunId =
      lastCompletedRunId && analysisRun?.analysisDeckKey !== currentAnalysisDeckKey
        ? lastCompletedRunId
        : null;
    void fetch("/api/decks/analyze", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        deckName: deck.name,
        commanders: deck.commanders.map((e) => ({ name: e.name, quantity: e.quantity })),
        mainboard: deck.mainboard.map((e) => ({ name: e.name, quantity: e.quantity })),
        parentRunId,
      }),
    })
      .then(async (res) => {
        const data = (await res.json().catch(() => null)) as
          | { run?: PlayerSafeWorkbenchRunView; error?: string }
          | null;
        if (!res.ok || !data?.run) {
          setAnalysisError(data?.error ?? `Failed to start analysis (HTTP ${res.status}).`);
          return;
        }
        setAnalysisRun(data.run);
        if (data.run.status === "complete" && data.run.report) {
          rememberBaselineRun(data.run);
        }
      })
      .catch((cause) => {
        setAnalysisError(
          cause instanceof Error ? cause.message : "Could not reach local analysis endpoint.",
        );
      });
  }, [
    deck,
    canAnalyze,
    lastCompletedRunId,
    analysisRun?.analysisDeckKey,
    currentAnalysisDeckKey,
    rememberBaselineRun,
  ]);
  const stats = useMemo(
    () => computeDeckStats(statsCards(commanders, map), statsCards(mainboard, map)),
    [commanders, mainboard, map],
  );
  const total = quantity(commanders) + quantity(mainboard);
  const entries = deck?.[zone] ?? EMPTY;
  const groups = useMemo(
    () => groupEntries(entries, map, { group, sort, query: "" }),
    [entries, map, group, sort],
  );
  const commanderGroups = useMemo(
    () => groupEntries(commanders, map, { group: "none", sort: "name", query: "" }),
    [commanders, map],
  );
  const commanderIdentity =
    commanders.length && commanders.every((entry) => cardForEntry(map, entry))
      ? [...new Set(commanders.flatMap((entry) => cardForEntry(map, entry)!.color_identity))]
      : undefined;
  const printingEntry = printingTarget
    ? (deck?.[printingTarget.zone] ?? []).find((entry) => matchesEntry(entry, printingTarget.key))
    : undefined;
  const printingCard = printingEntry ? cardForEntry(map, printingEntry) : undefined;
  const cardByOracleId = useMemo(() => {
    const index = new Map<string, ResolvedCard>();
    for (const card of Object.values(map)) {
      if (card?.oracle_id && !index.has(card.oracle_id)) index.set(card.oracle_id, card);
    }
    return index;
  }, [map]);
  const activeHighlight = hoverHighlight ?? pinnedHighlight;
  const defaultEntry = commanders[0] ?? mainboard[0];
  const reportPreviewCard = reportPreviewOracleId
    ? cardByOracleId.get(reportPreviewOracleId)
    : undefined;
  const previewCard =
    reportPreviewCard ??
    (selectedName
      ? (map[selectedName] ?? map[normalizeName(selectedName)])
      : defaultEntry
        ? cardForEntry(map, defaultEntry)
        : undefined);
  const previewName = previewCard?.name || selectedName.split("|")[0] || defaultEntry?.name || "";
  const flushAndPauseAutosave = useCallback(async () => {
    await autosave.current?.flushAndPause();
  }, []);
  const handleCommittedDeck = useCallback((savedDeck: Deck) => {
    autosave.current?.resume(savedDeck);
    setDeck(savedDeck);
  }, []);
  const effectivePreviewCard = useMemo<ResolvedCard | undefined>(() => {
    if (assistantPreviewCard) {
      const existing = cardByOracleId.get(assistantPreviewCard.oracleId);
      if (existing) {
        return {
          ...existing,
          image_normal: assistantPreviewCard.imageUrl ?? existing.image_normal,
        };
      }
      return {
        oracle_id: assistantPreviewCard.oracleId,
        name: assistantPreviewCard.canonicalName,
        mana_cost: assistantPreviewCard.manaCost,
        cmc: assistantPreviewCard.manaValue,
        colors: [],
        color_identity: [],
        produced_mana: [],
        type_line: assistantPreviewCard.typeLine,
        oracle_text: null,
        keywords: [],
        power: null,
        toughness: null,
        loyalty: null,
        layout: "normal",
        edhrec_rank: null,
        image_small: assistantPreviewCard.imageUrl,
        image_normal: assistantPreviewCard.imageUrl,
        image_png: null,
        image_art_crop: null,
        price_usd:
          assistantPreviewCard.priceUsd !== null ? String(assistantPreviewCard.priceUsd) : null,
        legal_commander: true,
        released_at: null,
        data_updated_at: assistantPreviewCard.priceSnapshotDate ?? "",
        dataVersion: resolvedDataVersion ?? "",
        faces: [],
      };
    }
    return previewCard;
  }, [assistantPreviewCard, cardByOracleId, previewCard, resolvedDataVersion]);
  const effectivePreviewName = assistantPreviewCard?.canonicalName || previewName;
  const cover = commanders[0] ? cardForEntry(map, commanders[0]) : undefined;
  const coverUrl = cover?.image_art_crop || cover?.image_normal;

  const update = useCallback((updater: (current: Deck) => Deck) => {
    setDeck((current) => (current ? updater(current) : current));
  }, []);
  function preference(next: {
    view?: DeckView;
    group?: DeckGrouping;
    sort?: DeckSorting;
    showMana?: boolean;
    showSet?: boolean;
  }) {
    const nextShowSet = typeof next.showSet === "boolean" ? next.showSet : showSet;
    void set("pox/workbench-view", {
      view,
      group,
      sort,
      showMana,
      ...next,
      showSetV2: nextShowSet,
    }).catch(() =>
      setPreferenceError("Display preferences could not be saved. Deck contents are unaffected."),
    );
  }
  function changeQuantity(target: DeckZone, name: string, amount: number) {
    update((current) => ({
      ...current,
      [target]: (current[target] ?? []).flatMap((entry) =>
        !matchesEntry(entry, name)
          ? [entry]
          : amount > 0
            ? [{ ...entry, quantity: Math.floor(amount) }]
            : [],
      ),
    }));
  }
  function move(from: DeckZone, to: DeckZone, name: string) {
    update((current) => moveEntry(current, from, to, name));
  }
  function tags(target: DeckZone, name: string, categories: string[]) {
    update((current) => ({
      ...current,
      [target]: (current[target] ?? []).map((entry) =>
        matchesEntry(entry, name) ? { ...entry, categories } : entry,
      ),
    }));
  }
  function openBulk(asExport = false) {
    if (!deck) return;
    setBulkDrafts(
      Object.fromEntries(DECK_ZONES.map((value) => [value, zoneText(deck, value)])) as Record<
        DeckZone,
        string
      >,
    );
    setBulkZone(zone);
    setBulkError("");
    setExporting(asExport);
    setBulkOpen(true);
  }
  function applyBulk(keepEditing: boolean) {
    if (!deck) return;
    try {
      let next = deck;
      for (const target of DECK_ZONES) next = applyZoneText(next, target, bulkDrafts[target]);
      update(() => next);
      setBulkDrafts(
        Object.fromEntries(DECK_ZONES.map((value) => [value, zoneText(next, value)])) as Record<
          DeckZone,
          string
        >,
      );
      setBulkOpen(keepEditing);
      setBulkError("");
    } catch (cause) {
      setBulkError(
        cause instanceof Error
          ? cause.message
          : "The decklist could not be parsed. Correct it before saving.",
      );
    }
  }
  function closePrinting() {
    printingFocus.current = printingTarget?.key ?? null;
    setPrintingTarget(null);
  }
  function choosePrinting(printing: PrintingOption) {
    if (!deck || !printingTarget || !printingCard || !printingEntry) return;
    try {
      const next = replaceEntryPrinting(
        deck,
        printingTarget.zone,
        printingTarget.key,
        printingCard.oracle_id,
        printing,
      );
      update(() => next);
      const key = resolutionIdentity({
        ...printingEntry,
        printingSource: undefined,
        printingId: printing.id,
        setCode: printing.setCode,
        collectorNumber: printing.collectorNumber,
      });
      setSelectedName(key);
      setPreviewFaceIndex(0);
      printingFocus.current = key;
      setPrintingError("");
      setPrintingTarget(null);
    } catch (cause) {
      setPrintingError(cause instanceof Error ? cause.message : "Could not select the printing.");
    }
  }
  function preview(name: string, faceIndex = 0) {
    setSelectedName(name);
    setPreviewFaceIndex(faceIndex);
    setReportPreviewOracleId(null);
  }
  const handleReportHoverCard = useCallback((oracleId: string | null) => {
    if (!oracleId) return;
    setReportPreviewOracleId(oracleId);
    setPreviewFaceIndex(0);
  }, []);
  const handleReportSelectCard = useCallback(
    (oracleId: string) => {
      const match = [...commanders, ...mainboard].find(
        (entry) => cardForEntry(map, entry)?.oracle_id === oracleId,
      );
      if (match) {
        setSelectedName(resolutionIdentity(match));
        setPreviewFaceIndex(0);
      }
      if (typeof document !== "undefined") {
        document
          .querySelector<HTMLElement>(`[data-oracle-id="${CSS.escape(oracleId)}"]`)
          ?.scrollIntoView?.({ behavior: "smooth", block: "center" });
      }
    },
    [commanders, mainboard, map],
  );
  const handleReportHighlightGroup = useCallback(
    (oracleIds: readonly string[], label: string | null) => {
      if (!label || oracleIds.length === 0) {
        setHoverHighlight(null);
        return;
      }
      setHoverHighlight({ oracleIds: new Set(oracleIds), label });
    },
    [],
  );
  const handleTogglePinHighlight = useCallback((oracleIds: readonly string[], label: string) => {
    setPinnedHighlight((current) =>
      current && current.label === label
        ? null
        : oracleIds.length > 0
          ? { oracleIds: new Set(oracleIds), label }
          : null,
    );
  }, []);
  const cardProps = {
    map,
    view,
    showMana,
    showSet,
    highlightedOracleIds: activeHighlight?.oracleIds ?? null,
    onPreview: preview,
    onQuantity: changeQuantity,
    onMove: move,
    onTags: tags,
    onPrinting: (zone: DeckZone, key: string) => {
      setPrintingError("");
      setPrintingTarget({ zone, key });
    },
    onDetails: (target: DeckZone, key: string) => {
      const entry = (deck?.[target] ?? []).find((entry) => matchesEntry(entry, key));
      const card = entry ? cardForEntry(map, entry) : undefined;
      if (card) {
        printingFocus.current = key;
        setDetailsCard(card);
      }
    },
  };

  if (loadError || notFound)
    return (
      <main className="workbench wb-load-state">
        <h1>{loadError || "This deck is not stored in this browser."}</h1>
        <Link href="/" className="wb-button">
          Back to my decks
        </Link>
      </main>
    );
  if (!deck)
    return (
      <main className="workbench wb-load-state" aria-busy="true">
        Opening deck…
      </main>
    );

  return (
    <main className="workbench wb-deck-page">
      <header
        className="wb-deck-hero"
        style={
          coverUrl
            ? {
                backgroundImage: `linear-gradient(90deg, #401358 0%, #7622a5bb 45%, #44125b22 100%), url("${coverUrl}")`,
              }
            : undefined
        }
      >
        <Link href="/" className="wb-back">
          ← My decks
        </Link>
        <label className="wb-sr-only" htmlFor="wb-deck-name">
          Deck name
        </label>
        <input
          id="wb-deck-name"
          className="wb-deck-name"
          value={deck.name}
          onChange={(event) => update((current) => ({ ...current, name: event.target.value }))}
        />
        <div className="wb-hero-badges">
          <span>COMMANDER</span>
          <span>{total} / 100 cards</span>
          <span>{deck.source.toUpperCase()}</span>
        </div>
        <p>{commanders.map((entry) => entry.name).join(" · ") || "No commander selected"}</p>
      </header>
      <div className="wb-toolbar">
        <div className="wb-mode-switcher" role="tablist" aria-label="Workspace mode">
          <button
            type="button"
            role="tab"
            aria-selected={workspaceMode === "deck"}
            className={workspaceMode === "deck" ? "is-active" : ""}
            onClick={() => setWorkspaceMode("deck")}
          >
            Deck Editor
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={workspaceMode === "analysis"}
            className={workspaceMode === "analysis" ? "is-active" : ""}
            onClick={() => setWorkspaceMode("analysis")}
          >
            Analysis
            {isAnalysisRunning ? (
              <span className="wb-mode-pill is-running">
                <span className="wb-live-dot" aria-hidden="true" />
                {formatElapsedMs(
                  nowMs - Date.parse(analysisRun?.startedAt ?? new Date().toISOString()),
                )}
              </span>
            ) : effectiveBaselineRun ? (
              <span className={`wb-mode-pill ${isAnalysisStale ? "is-stale" : "is-ready"}`}>
                {isAnalysisStale ? "Outdated" : "Ready"}
              </span>
            ) : null}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={workspaceMode === "assistant"}
            className={workspaceMode === "assistant" ? "is-active" : ""}
            onClick={() => setWorkspaceMode("assistant")}
          >
            AI Assistant
            {effectiveBaselineRun && isAnalysisStale ? (
              <span className="wb-mode-pill is-stale">Old analysis</span>
            ) : null}
          </button>
        </div>

        {workspaceMode === "deck" && (
          <>
            <div className="wb-actions">
              <button
                type="button"
                className="wb-link"
                disabled={bulkOpen}
                onClick={() => openBulk()}
              >
                Bulk Edit
              </button>
              <button
                type="button"
                className="wb-link"
                disabled={bulkOpen}
                onClick={() =>
                  document
                    .getElementById("deck-statistics")
                    ?.scrollIntoView({ behavior: "smooth", block: "start" })
                }
              >
                <Icon name="stats" /> Statistics
              </button>
              <details className="wb-more">
                <summary>More ▾</summary>
                <div>
                  <button type="button" disabled={bulkOpen} onClick={() => openBulk()}>
                    Edit / import text
                  </button>
                  <button type="button" disabled={bulkOpen} onClick={() => openBulk(true)}>
                    Export decklist
                  </button>
                </div>
              </details>
            </div>
            <DeckSearch
              disabled={bulkOpen}
              commanderIdentity={commanderIdentity}
              onAdd={(name) => update((current) => addCardToZone(current, "mainboard", name))}
            />
          </>
        )}

        <div className="wb-actions">
          <span className="wb-save-state" role="status" aria-live="polite" aria-atomic="true">
            {saveError ? (
              <button
                type="button"
                className="wb-link"
                aria-label="Retry autosave"
                onClick={() => autosave.current?.retry()}
              >
                Save failed · Retry
              </button>
            ) : saving ? (
              `Saving…${bulkDirty ? " · Unapplied edits" : ""}`
            ) : bulkDirty ? (
              "Unapplied edits"
            ) : (
              "Saved"
            )}
          </span>
          {isAnalysisRunning ? (
            <button
              type="button"
              className="wb-primary"
              onClick={() => setWorkspaceMode("analysis")}
            >
              Analyzing…{" "}
              {formatElapsedMs(
                nowMs - Date.parse(analysisRun?.startedAt ?? new Date().toISOString()),
              )}
            </button>
          ) : exactCurrentRun?.status === "complete" && exactCurrentRun.report ? (
            <button
              type="button"
              className="wb-button"
              onClick={() =>
                setWorkspaceMode(workspaceMode === "assistant" ? "analysis" : "assistant")
              }
            >
              {workspaceMode === "assistant" ? "View Analysis" : "Open AI Assistant"}
            </button>
          ) : (
            <button
              type="button"
              className="wb-primary"
              disabled={!canAnalyze}
              title={analyzeDisabledReason ?? "Run full M1–M4 deck analysis"}
              onClick={handleStartAnalysis}
            >
              {isAnalysisStale ? "Re-analyze deck" : "Analyze deck"}
            </button>
          )}
        </div>
      </div>
      {saveError && (
        <p className="wb-error wb-global-message" role="alert">
          {saveError}
        </p>
      )}
      <div className="wb-layout wb-layout--full">
        <div className="wb-content">
          {workspaceMode === "assistant" ? (
            <AssistantPanel
              deck={deck}
              map={map}
              currentAnalysisDeckKey={currentAnalysisDeckKey}
              analysisRun={effectiveBaselineRun}
              isAnalysisStale={isAnalysisStale}
              canReanalyze={canAnalyze}
              isReanalyzing={isAnalysisRunning}
              onReanalyze={handleStartAnalysis}
              onGoToAnalysisTab={() => setWorkspaceMode("analysis")}
              onHoverPreview={setAssistantPreviewCard}
              onHoverDeckOracle={handleReportHoverCard}
              onSelectCard={(oracleId) => {
                handleReportSelectCard(oracleId);
              }}
              flushAndPauseAutosave={flushAndPauseAutosave}
              onCommittedDeck={handleCommittedDeck}
            />
          ) : workspaceMode === "analysis" ? (
            <section className="wb-analysis-workspace" aria-label="Deck analysis workspace">
              <aside className="wb-card-preview" aria-label="Card preview">
                {previewName && (
                  <CardPreview
                    key={effectivePreviewCard?.printing?.id ?? effectivePreviewName}
                    card={effectivePreviewCard}
                    name={effectivePreviewName}
                    faceIndex={previewFaceIndex}
                    onFaceChange={setPreviewFaceIndex}
                  />
                )}
              </aside>
              <div className="wb-analysis-main">
                {isAnalysisRunning && (
                  <div className="wb-analysis-progress" role="status" aria-busy="true">
                    <div className="wb-analysis-progress-top">
                      <span className="wb-live-indicator">
                        <span className="wb-live-dot" aria-hidden="true" />
                        Running normally
                      </span>
                      <span className="wb-elapsed-timer">
                        Elapsed{" "}
                        <strong>
                          {formatElapsedMs(
                            nowMs - Date.parse(analysisRun?.startedAt ?? new Date().toISOString()),
                          )}
                        </strong>
                      </span>
                    </div>
                    <p className="wb-analysis-stage-text">
                      {ANALYSIS_STAGE_LABELS[analysisRun?.stage ?? "running"] ??
                        "Running deck analysis…"}
                    </p>
                    <ol className="wb-stage-steps">
                      {ANALYSIS_STAGE_STEPS.map((s, idx) => {
                        const activeIdx = ANALYSIS_STAGE_STEPS.findIndex(
                          (x) => x.id === analysisRun?.stage,
                        );
                        const stateClass =
                          activeIdx === -1
                            ? ""
                            : idx < activeIdx
                              ? "is-done"
                              : idx === activeIdx
                                ? "is-active"
                                : "";
                        return (
                          <li key={s.id} className={stateClass}>
                            {s.label}
                          </li>
                        );
                      })}
                    </ol>
                    <p className="wb-caption">
                      Last server heartbeat:{" "}
                      {Math.max(
                        0,
                        Math.floor(
                          (nowMs - Date.parse(analysisRun?.updatedAt ?? new Date().toISOString())) /
                            1000,
                        ),
                      )}
                      s ago · Thinking models typically take 2–4 minutes for full M1–M4 analysis.
                    </p>
                  </div>
                )}

                {!isAnalysisRunning && analysisLookupLoading && (
                  <p className="wb-notice" role="status">
                    Checking saved analysis for this deck version…
                  </p>
                )}

                {(analysisError || exactCurrentRun?.status === "failed") && (
                  <div className="wb-error" role="alert">
                    <p>
                      Analysis failed:{" "}
                      {analysisError ??
                        (exactCurrentRun?.status === "failed" ? exactCurrentRun.errorMessage : "")}
                    </p>
                  </div>
                )}

                {(() => {
                  const activeReport = analysisReport ?? effectiveBaselineRun?.report ?? null;
                  if (!activeReport) {
                    return (
                      <div className="wb-analysis-empty-card">
                        <p className="wb-eyebrow">DECK ANALYSIS</p>
                        <h2>Understand your deck before tuning</h2>
                        <p>
                          Run full M1–M4 analysis to inspect mana reliability, game plans,
                          discovered engines, confirmed combos, synergy anchors, and bracket
                          evidence — and unlock the AI Assistant.
                        </p>
                        <p className="wb-caption">
                          Switching printings or flavor-name aliases (e.g. Zethi / Chun-Li) keeps
                          your existing analysis valid without re-running.
                        </p>
                        <div className="wb-actions" style={{ marginTop: "1rem" }}>
                          <button
                            type="button"
                            className="wb-primary"
                            disabled={!canAnalyze || isAnalysisRunning}
                            title={analyzeDisabledReason ?? undefined}
                            onClick={handleStartAnalysis}
                          >
                            Analyze deck
                          </button>
                          {analyzeDisabledReason && (
                            <span className="wb-caption">{analyzeDisabledReason}</span>
                          )}
                        </div>
                      </div>
                    );
                  }
                  return (
                    <>
                      {isAnalysisStale && (
                        <div className="wb-stale-banner" role="status">
                          <div>
                            <strong>Viewing previous baseline analysis</strong>
                            <span>
                              This deck has been edited since the report below was generated. You
                              can keep tuning in AI Assistant or re-analyze to refresh metrics.
                            </span>
                          </div>
                          <div className="wb-actions">
                            <button
                              type="button"
                              className="wb-button"
                              onClick={() => setWorkspaceMode("assistant")}
                            >
                              Continue in Assistant
                            </button>
                            <button
                              type="button"
                              className="wb-primary"
                              disabled={!canAnalyze || isAnalysisRunning}
                              onClick={handleStartAnalysis}
                            >
                              Re-analyze current deck
                            </button>
                          </div>
                        </div>
                      )}
                      {!isAnalysisStale && (
                        <div className="wb-analysis-top-bar">
                          <div>
                            <p className="wb-eyebrow">ANALYSIS COMPLETE</p>
                            <h2>{deck.name}</h2>
                          </div>
                          <button
                            type="button"
                            className="wb-primary"
                            onClick={() => setWorkspaceMode("assistant")}
                          >
                            Open AI Assistant →
                          </button>
                        </div>
                      )}
                      {effectiveBaselineRun?.versionDiff && (
                        <VersionDiffView
                          diff={effectiveBaselineRun.versionDiff}
                          onHoverCard={handleReportHoverCard}
                          onSelectCard={handleReportSelectCard}
                        />
                      )}
                      <AnalysisReportView
                        report={activeReport}
                        onHoverCard={handleReportHoverCard}
                        onSelectCard={handleReportSelectCard}
                        onHighlightGroup={handleReportHighlightGroup}
                        onTogglePinHighlight={handleTogglePinHighlight}
                        pinnedHighlightLabel={pinnedHighlight?.label ?? null}
                      />
                    </>
                  );
                })()}
              </div>
            </section>
          ) : bulkOpen ? (
            <section className="wb-bulk" aria-label={exporting ? "Export decklist" : "Bulk edit"}>
              <h1>
                {exporting ? "Export" : "Bulk Edit"} » {deck.name}
              </h1>
              {!exporting && (
                <div className="wb-zone-tabs">
                  {DECK_ZONES.map((value) => (
                    <button
                      type="button"
                      key={value}
                      aria-pressed={bulkZone === value}
                      onClick={() => setBulkZone(value)}
                    >
                      {ZONE_LABELS[value]}
                    </button>
                  ))}
                </div>
              )}
              <label className="wb-field">
                {exporting
                  ? "Full decklist"
                  : `${ZONE_LABELS[bulkZone]} (${quantity(deck[bulkZone] ?? [])})`}
                <textarea
                  aria-label="Section decklist"
                  value={exporting ? serializeDeck(deck) : bulkDrafts[bulkZone]}
                  readOnly={exporting}
                  spellCheck={false}
                  rows={16}
                  onChange={(event) =>
                    setBulkDrafts((current) => ({ ...current, [bulkZone]: event.target.value }))
                  }
                />
              </label>
              {bulkError && (
                <p className="wb-error" role="alert">
                  {bulkError}
                </p>
              )}
              <div className="wb-bulk-actions">
                <button
                  type="button"
                  className="wb-button"
                  onClick={() => {
                    if (bulkDirty && !window.confirm("Discard unsaved changes in Bulk Edit?"))
                      return;
                    setBulkOpen(false);
                    setBulkError("");
                  }}
                >
                  Cancel
                </button>
                {!exporting && (
                  <>
                    <button type="button" className="wb-button" onClick={() => applyBulk(false)}>
                      Apply changes
                    </button>
                    <button type="button" className="wb-primary" onClick={() => applyBulk(true)}>
                      Apply &amp; Continue Editing
                    </button>
                  </>
                )}
              </div>
              <p className="wb-caption">
                Use a quantity and card name on each line. All sections must parse before changes
                are applied. Applied changes save automatically. Unresolved names stay in your
                draft.
              </p>
            </section>
          ) : (
            <>
              <div className="wb-deck-layout">
                <aside
                  className={`wb-card-preview ${showMobileCard ? "mobile-visible" : ""}`}
                  aria-label="Card preview"
                >
                  {previewName && (
                    <>
                      <button
                        type="button"
                        className="wb-link wb-mobile-card-close"
                        onClick={() => setShowMobileCard(false)}
                      >
                        Close card preview
                      </button>
                      <CardPreview
                        key={effectivePreviewCard?.printing?.id ?? effectivePreviewName}
                        card={effectivePreviewCard}
                        name={effectivePreviewName}
                        faceIndex={previewFaceIndex}
                        onFaceChange={setPreviewFaceIndex}
                      />
                    </>
                  )}
                </aside>
                <section className="wb-card-canvas" aria-label="Decklist">
                  <div className="wb-viewbar">
                    <label>
                      View
                      <select
                        aria-label="View"
                        value={view}
                        onChange={(event) => {
                          const value = event.target.value as DeckView;
                          setView(value);
                          preference({ view: value });
                        }}
                      >
                        {VIEWS.map((value) => (
                          <option value={value.value} key={value.value}>
                            {value.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Group
                      <select
                        aria-label="Group"
                        value={group}
                        onChange={(event) => {
                          const value = event.target.value as DeckGrouping;
                          setGroup(value);
                          preference({ group: value });
                        }}
                      >
                        {GROUPS.map((value) => (
                          <option value={value.value} key={value.value}>
                            {value.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Sort
                      <select
                        aria-label="Sort"
                        value={sort}
                        onChange={(event) => {
                          const value = event.target.value as DeckSorting;
                          setSort(value);
                          preference({ sort: value });
                        }}
                      >
                        <option value="name">Name</option>
                        <option value="mana">Mana Value</option>
                        <option value="color">Color Identity</option>
                      </select>
                    </label>
                    <button
                      type="button"
                      className="wb-link"
                      onClick={() => setAdvanced(!advanced)}
                      aria-expanded={advanced}
                    >
                      Advanced
                    </button>
                  </div>
                  {advanced && (
                    <section className="wb-advanced" aria-label="Advanced view settings">
                      <h2>Customize View</h2>
                      <label>
                        <input
                          type="checkbox"
                          checked={showMana}
                          onChange={(event) => {
                            setShowMana(event.target.checked);
                            preference({ showMana: event.target.checked });
                          }}
                        />
                        Show mana cost
                      </label>
                      <label>
                        <input
                          type="checkbox"
                          checked={showSet}
                          onChange={(event) => {
                            setShowSet(event.target.checked);
                            preference({ showSet: event.target.checked });
                          }}
                        />
                        Show printing set
                      </label>
                      <p className="wb-caption">Display settings do not change deck contents.</p>
                    </section>
                  )}
                  <div className="wb-canvas-navigation">
                    <div className="wb-zone-tabs">
                      {(["mainboard", "sideboard", "maybeboard", "companions"] as const).map(
                        (value) => (
                          <button
                            type="button"
                            key={value}
                            aria-pressed={zone === value}
                            onClick={() => setZone(value)}
                          >
                            {ZONE_LABELS[value]} (
                            {value === "mainboard" ? total : quantity(deck[value] ?? [])})
                          </button>
                        ),
                      )}
                    </div>
                  </div>
                  {preferenceError && (
                    <p className="wb-caption" role="status">
                      {preferenceError}
                    </p>
                  )}
                  {loading && (
                    <p className="wb-notice" role="status">
                      Resolving cards…
                    </p>
                  )}
                  {resolveError && (
                    <div className="wb-error" role="alert">
                      <p>Card resolution failed: {resolveError}</p>
                      <button type="button" className="wb-button" onClick={reload}>
                        Resolve cards again
                      </button>
                    </div>
                  )}
                  {dataStale && (
                    <div className="wb-notice" role="status">
                      <p>A new card data snapshot is available. Your draft is preserved.</p>
                      <button type="button" className="wb-link" onClick={reload}>
                        Refresh card data
                      </button>
                    </div>
                  )}
                  {versionError && (
                    <div className="wb-notice" role="status">
                      {versionError}
                    </div>
                  )}
                  {missing.length > 0 && (
                    <div className="wb-notice" role="alert">
                      <p>
                        {missing.length} unresolved names: {missing.join(", ")}. These cards remain
                        in the draft. Correct them in Bulk Edit.
                      </p>
                      <button type="button" className="wb-link" onClick={reload}>
                        Resolve cards again
                      </button>
                    </div>
                  )}
                  {activeHighlight && (
                    <div className="wb-highlight-banner" role="status">
                      <span>
                        Highlighting <strong>{activeHighlight.label}</strong> (
                        {activeHighlight.oracleIds.size} card
                        {activeHighlight.oracleIds.size === 1 ? "" : "s"})
                      </span>
                      {pinnedHighlight && (
                        <button
                          type="button"
                          className="wb-link"
                          onClick={() => setPinnedHighlight(null)}
                        >
                          Clear highlight
                        </button>
                      )}
                    </div>
                  )}
                  <button
                    type="button"
                    className="wb-link wb-mobile-preview-trigger"
                    onClick={() => setShowMobileCard(!showMobileCard)}
                  >
                    View current card
                  </button>
                  {zone === "mainboard" && (
                    <section className="wb-commanders">
                      <div className="wb-section-title">
                        <h2>Commander ({quantity(commanders)})</h2>
                        <button
                          type="button"
                          className="wb-link"
                          onClick={() => {
                            openBulk();
                            setBulkZone("commanders");
                          }}
                        >
                          Change
                        </button>
                      </div>
                      {commanders.length ? (
                        <DeckCards
                          zone="commanders"
                          groups={commanderGroups.map((value) => ({
                            ...value,
                            label: "Command Zone",
                          }))}
                          {...cardProps}
                        />
                      ) : (
                        <p className="wb-caption">
                          Use an eligible card menu to set a commander, or select the Commander
                          section in Bulk Edit.
                        </p>
                      )}
                    </section>
                  )}
                  <DeckCards zone={zone} groups={groups} {...cardProps} />
                </section>
              </div>
              <DeckStatistics
                commanders={commanders}
                mainboard={mainboard}
                map={map}
                ready={statsReady}
                onPreview={preview}
              />
            </>
          )}
        </div>
      </div>
      <div className="wb-bottom-status" aria-label="Deck status bar">
        <div className="wb-bottom-primary">
          <span>
            {total} main deck / {quantity(sideboard)} sideboard
          </span>
          <DeckStatus deck={deck} map={map} ready={statsReady} />
        </div>
        <div>
          {statsReady ? (
            Object.entries(stats.typeCounts).map(([label, count]) => (
              <span key={label}>
                {label} {count}
              </span>
            ))
          ) : (
            <span>{loading ? "Resolving cards" : "Statistics pending"}</span>
          )}
        </div>
      </div>
      {printingTarget && printingCard && (
        <PrintingPicker
          key={`${printingTarget.zone}/${printingTarget.key}`}
          card={printingCard}
          onSelect={choosePrinting}
          onClose={closePrinting}
          error={printingError}
        />
      )}
      {detailsCard && (
        <CardDetails
          key={`${detailsCard.oracle_id}/${detailsCard.printing?.id}/${detailsCard.dataVersion}`}
          card={detailsCard}
          onClose={() => setDetailsCard(null)}
        />
      )}
    </main>
  );
}
