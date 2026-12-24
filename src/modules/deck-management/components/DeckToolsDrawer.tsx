"use client";

import { get, set } from "idb-keyval";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import AnalysisReportView from "@/modules/deck-analysis/04-report/components/AnalysisReportView";
import VersionDiffView from "@/modules/deck-analysis/04-report/components/VersionDiffView";
import type { PlayerAnalysisReportV2 } from "@/modules/deck-analysis/04-report/contracts";
import type { PlayerSafeWorkbenchRunView } from "@/modules/deck-analysis/04-report/workbench-analysis-store";

const STAGE_LABELS: Record<string, string> = {
  queued: "Queued for analysis…",
  resolving: "Step 1/5 · Resolving cards & canonical deck identity…",
  basic: "Step 2/5 · Running basic analysis (mana, roles, construction)…",
  advanced: "Step 3/5 · Running game plan (S-24), engine discovery (S-25), combos & synergies…",
  review: "Step 4/5 · Running rules audit (A-31), feasibility & bracket evaluation…",
  report: "Step 5/5 · Assembling player report & assistant pack…",
  complete: "Complete",
  failed: "Failed",
};

const STAGE_STEPS: ReadonlyArray<{ id: string; label: string }> = [
  { id: "resolving", label: "Resolve" },
  { id: "basic", label: "Basic" },
  { id: "advanced", label: "Plan & Engines" },
  { id: "review", label: "Audit & Eval" },
  { id: "report", label: "Report" },
];

function formatElapsed(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

const PREFS_KEY = "pox/workbench-tools";
const subscribe = (listener: () => void) => {
  const media = window.matchMedia("(max-width: 760px)");
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
};
const mobileSnapshot = () => window.matchMedia("(max-width: 760px)").matches;

export type DeckToolsDrawerProps = {
  open: boolean;
  onOpenChange: (value: boolean) => void;
  onPinnedChange: (value: boolean) => void;
  report?: PlayerAnalysisReportV2 | null;
  analysisRun?: PlayerSafeWorkbenchRunView | null;
  historicalReport?: PlayerAnalysisReportV2 | null;
  analysisLookupLoading?: boolean;
  analysisError?: string | null;
  canAnalyze?: boolean;
  analyzeDisabledReason?: string | null;
  onStartAnalysis?: () => void;
  renderAssistantPanel?: (goToAnalysisTab: () => void) => ReactNode;
  onHoverCard?: (oracleId: string | null) => void;
  onSelectCard?: (oracleId: string) => void;
  onHighlightGroup?: (oracleIds: readonly string[], label: string | null) => void;
  onTogglePinHighlight?: (oracleIds: readonly string[], label: string) => void;
  pinnedHighlightLabel?: string | null;
};

export default function DeckToolsDrawer({
  open,
  onOpenChange,
  onPinnedChange,
  report = null,
  analysisRun = null,
  historicalReport = null,
  analysisLookupLoading = false,
  analysisError = null,
  canAnalyze = false,
  analyzeDisabledReason = null,
  onStartAnalysis,
  renderAssistantPanel,
  onHoverCard,
  onSelectCard,
  onHighlightGroup,
  onTogglePinHighlight,
  pinnedHighlightLabel = null,
}: DeckToolsDrawerProps) {
  const [pinned, setPinned] = useState(false);
  const [tab, setTab] = useState<"analysis" | "agent">("analysis");
  const [prefError, setPrefError] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const drawer = useRef<HTMLElement>(null);

  const isAnalysisActive =
    analysisRun?.status === "queued" || analysisRun?.status === "running";

  useEffect(() => {
    if (!isAnalysisActive) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [isAnalysisActive]);
  const edge = useRef<HTMLButtonElement>(null);
  const analysisTab = useRef<HTMLButtonElement>(null);
  const agentTab = useRef<HTMLButtonElement>(null);
  const enterTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mobile = useSyncExternalStore(subscribe, mobileSnapshot, () => false);

  useEffect(() => {
    let cancelled = false;
    get<{ pinned?: boolean; tab?: string }>(PREFS_KEY)
      .then((prefs) => {
        if (cancelled || !prefs) return;
        if (typeof prefs.pinned === "boolean") {
          setPinned(prefs.pinned);
          onPinnedChange(prefs.pinned);
        }
        if (prefs.tab === "analysis" || prefs.tab === "agent") setTab(prefs.tab);
      })
      .catch(() => {
        if (!cancelled)
          setPrefError("Drawer preferences could not be loaded. You can still switch panels.");
      });
    return () => {
      cancelled = true;
      if (enterTimer.current) clearTimeout(enterTimer.current);
      if (leaveTimer.current) clearTimeout(leaveTimer.current);
    };
  }, [onPinnedChange]);

  useEffect(() => {
    if (!open || !mobile) return;
    (tab === "analysis" ? analysisTab.current : agentTab.current)?.focus();
    const trap = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const items = drawer.current?.querySelectorAll<HTMLElement>(
        "button:not(:disabled), textarea:not(:disabled), input:not(:disabled), a[href]",
      );
      if (!items?.length) return;
      const first = items[0],
        last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      }
      if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", trap);
    return () => document.removeEventListener("keydown", trap);
  }, [open, mobile, tab]);

  function savePrefs(nextPinned: boolean, nextTab: "analysis" | "agent") {
    void set(PREFS_KEY, { pinned: nextPinned, tab: nextTab }).catch(() =>
      setPrefError("Display preferences could not be saved. Deck contents are unaffected."),
    );
  }
  function close() {
    if (enterTimer.current) clearTimeout(enterTimer.current);
    if (leaveTimer.current) clearTimeout(leaveTimer.current);
    onOpenChange(false);
    requestAnimationFrame(() => edge.current?.focus());
  }
  function chooseTab(next: "analysis" | "agent") {
    setTab(next);
    savePrefs(pinned, next);
  }
  function maybeClose() {
    if (leaveTimer.current) clearTimeout(leaveTimer.current);
    leaveTimer.current = setTimeout(() => {
      if (
        !pinned &&
        !mobile &&
        !drawer.current?.matches(":hover") &&
        !drawer.current?.contains(document.activeElement)
      )
        onOpenChange(false);
    }, 300);
  }

  return (
    <>
      <button
        type="button"
        ref={edge}
        className="wb-drawer-edge"
        hidden={open}
        aria-label="Open analysis and assistant"
        aria-controls="deck-tools"
        aria-expanded={open}
        onClick={() => {
          onOpenChange(true);
          requestAnimationFrame(() =>
            (tab === "analysis" ? analysisTab.current : agentTab.current)?.focus(),
          );
        }}
        onPointerEnter={() => {
          if (!pinned && !mobile) enterTimer.current = setTimeout(() => onOpenChange(true), 180);
        }}
        onPointerLeave={() => {
          if (enterTimer.current) clearTimeout(enterTimer.current);
        }}
      >
        Analysis · Assistant
      </button>
      <aside
        ref={drawer}
        id="deck-tools"
        className={`wb-tools-drawer ${pinned ? "is-pinned" : "is-floating"}`}
        hidden={!open}
        role={mobile ? "dialog" : undefined}
        aria-modal={mobile || undefined}
        aria-label="Analysis and assistant"
        onPointerEnter={() => {
          if (leaveTimer.current) clearTimeout(leaveTimer.current);
        }}
        onPointerLeave={maybeClose}
        onBlur={maybeClose}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            close();
          }
        }}
      >
        <header>
          <div className="wb-drawer-controls">
            <span>{pinned ? "Pinned" : "Floating"}</span>
            <div>
              <button
                type="button"
                className="wb-link"
                aria-label={pinned ? "Unpin drawer" : "Pin drawer"}
                aria-pressed={pinned}
                onClick={() => {
                  const value = !pinned;
                  setPinned(value);
                  onPinnedChange(value);
                  savePrefs(value, tab);
                }}
              >
                {pinned ? "Unpin" : "Pin"}
              </button>
              <button type="button" className="wb-link" aria-label="Close drawer" onClick={close}>
                Close
              </button>
            </div>
          </div>
          <div
            className="wb-tabs"
            role="tablist"
            aria-label="Deck tools"
            onKeyDown={(event) => {
              if (["ArrowLeft", "ArrowRight"].includes(event.key)) {
                event.preventDefault();
                const next = tab === "analysis" ? "agent" : "analysis";
                chooseTab(next);
                (next === "analysis" ? analysisTab.current : agentTab.current)?.focus();
              }
            }}
          >
            <button
              ref={analysisTab}
              id="deck-analysis-tab"
              type="button"
              role="tab"
              aria-selected={tab === "analysis"}
              aria-controls="deck-analysis-panel"
              onClick={() => chooseTab("analysis")}
            >
              Analysis
            </button>
            <button
              ref={agentTab}
              id="deck-agent-tab"
              type="button"
              role="tab"
              aria-selected={tab === "agent"}
              aria-controls="deck-agent-panel"
              onClick={() => chooseTab("agent")}
            >
              Assistant
            </button>
          </div>
        </header>
        <section
          role="tabpanel"
          id="deck-analysis-panel"
          aria-labelledby="deck-analysis-tab"
          hidden={tab !== "analysis"}
          className="wb-tool-content"
        >
          {(() => {
            const activeReport =
              report ?? (analysisRun?.status === "complete" ? analysisRun.report : null);
            const isRunning =
              analysisRun?.status === "queued" || analysisRun?.status === "running";
            const errorText =
              analysisError ?? (analysisRun?.status === "failed" ? analysisRun.errorMessage : null);

            if (activeReport) {
              return (
                <>
                  {analysisRun?.versionDiff && (
                    <VersionDiffView
                      diff={analysisRun.versionDiff}
                      onHoverCard={onHoverCard}
                      onSelectCard={onSelectCard}
                    />
                  )}
                  <AnalysisReportView
                    report={activeReport}
                    onHoverCard={onHoverCard}
                    onSelectCard={onSelectCard}
                    onHighlightGroup={onHighlightGroup}
                    onTogglePinHighlight={onTogglePinHighlight}
                    pinnedHighlightLabel={pinnedHighlightLabel}
                  />
                </>
              );
            }

            return (
              <>
                <p className="wb-eyebrow">
                  {isRunning
                    ? "Analysis in progress"
                    : "This version has not been analyzed"}
                </p>
                <h2>Understand, then adjust</h2>
                {isRunning && (
                  <div className="wb-analysis-progress" role="status" aria-busy="true">
                    <div className="wb-analysis-progress-top">
                      <span className="wb-live-indicator">
                        <span className="wb-live-dot" aria-hidden="true" />
                        Running normally
                      </span>
                      <span className="wb-elapsed-timer">
                        Elapsed{" "}
                        <strong>
                          {formatElapsed(
                            nowMs - Date.parse(analysisRun?.startedAt ?? new Date().toISOString()),
                          )}
                        </strong>
                      </span>
                    </div>
                    <p className="wb-analysis-stage-text">
                      {STAGE_LABELS[analysisRun?.stage ?? "running"] ?? "Running deck analysis…"}
                    </p>
                    <ol className="wb-stage-steps">
                      {STAGE_STEPS.map((s, idx) => {
                        const activeIdx = STAGE_STEPS.findIndex(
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
                {!isRunning && analysisLookupLoading && (
                  <p className="wb-caption" role="status">
                    Checking saved analysis for this deck version…
                  </p>
                )}
                {errorText && (
                  <div className="wb-error" role="alert">
                    <p>Analysis failed: {errorText}</p>
                  </div>
                )}
                {!isRunning && (
                  <>
                    <p>
                      Run deck analysis to inspect mana reliability, game plans, combos, synergies,
                      bracket evidence, and unlock the Assistant for this exact deck version.
                    </p>
                    <p className="wb-caption">
                      Changing cards requires a new analysis. Switching printings or flavor-name
                      aliases for the same card keeps your existing analysis valid.
                    </p>
                  </>
                )}
                <button
                  type="button"
                  className="wb-primary"
                  disabled={!canAnalyze || isRunning || !onStartAnalysis}
                  onClick={() => onStartAnalysis?.()}
                >
                  {isRunning ? "Analyzing deck…" : "Analyze deck"}
                </button>
                {!isRunning && analyzeDisabledReason && (
                  <p className="wb-caption">{analyzeDisabledReason}</p>
                )}
                {historicalReport && (
                  <div className="wb-historical-report">
                    <div className="wb-notice" role="status">
                      <strong>Previous deck version report (read-only)</strong> — This report
                      belongs to an earlier version of the deck and does not unlock the Assistant
                      for the current list.
                    </div>
                    <AnalysisReportView
                      report={historicalReport}
                      onHoverCard={onHoverCard}
                      onSelectCard={onSelectCard}
                      onHighlightGroup={onHighlightGroup}
                      onTogglePinHighlight={onTogglePinHighlight}
                      pinnedHighlightLabel={pinnedHighlightLabel}
                    />
                  </div>
                )}
              </>
            );
          })()}
        </section>
        <section
          role="tabpanel"
          id="deck-agent-panel"
          aria-labelledby="deck-agent-tab"
          hidden={tab !== "agent"}
          className="wb-tool-content"
        >
          {renderAssistantPanel ? (
            renderAssistantPanel(() => chooseTab("analysis"))
          ) : (
            <>
              <div className="wb-locked">
                <h2>Complete analysis to unlock the assistant</h2>
                <p>
                  Suggestions apply only to the exact analyzed deck version. Card changes require a
                  new analysis.
                </p>
                <button
                  type="button"
                  className="wb-link"
                  onClick={() => chooseTab("analysis")}
                >
                  Go to Analysis tab
                </button>
              </div>
              <label className="wb-field">
                What would you like to change?
                <textarea
                  disabled
                  rows={5}
                  placeholder="For example: keep the enchantment theme and improve consistency."
                />
              </label>
              <button type="button" className="wb-primary" disabled>
                Generate suggestions
              </button>
            </>
          )}
        </section>
        {prefError && (
          <p className="wb-caption wb-preference-notice" role="status">
            {prefError}
          </p>
        )}
      </aside>
    </>
  );
}
