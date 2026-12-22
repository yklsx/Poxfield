"use client";

import { get, set } from "idb-keyval";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import AnalysisReportView from "@/modules/deck-analysis/04-report/components/AnalysisReportView";
import type { PlayerAnalysisReportV2 } from "@/modules/deck-analysis/04-report/contracts";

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
  onHoverCard,
  onSelectCard,
  onHighlightGroup,
  onTogglePinHighlight,
  pinnedHighlightLabel = null,
}: DeckToolsDrawerProps) {
  const [pinned, setPinned] = useState(false);
  const [tab, setTab] = useState<"analysis" | "agent">("analysis");
  const [prefError, setPrefError] = useState("");
  const drawer = useRef<HTMLElement>(null);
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
          {report ? (
            <AnalysisReportView
              report={report}
              onHoverCard={onHoverCard}
              onSelectCard={onSelectCard}
              onHighlightGroup={onHighlightGroup}
              onTogglePinHighlight={onTogglePinHighlight}
              pinnedHighlightLabel={pinnedHighlightLabel}
            />
          ) : (
            <>
              <p className="wb-eyebrow">This version has not been analyzed</p>
              <h2>Understand, then adjust</h2>
              <p>
                Deck analysis is not available yet. You can edit your deck and explore its mana
                statistics.
              </p>
              <p className="wb-caption">
                Analysis will show an estimated power range, bracket evidence and game plan.
              </p>
              <button type="button" className="wb-primary" disabled>
                Analyze deck
              </button>
            </>
          )}
        </section>
        <section
          role="tabpanel"
          id="deck-agent-panel"
          aria-labelledby="deck-agent-tab"
          hidden={tab !== "agent"}
          className="wb-tool-content"
        >
          <div className="wb-locked">
            <h2>Complete analysis to unlock the assistant</h2>
            <p>
              Suggestions will apply to the analyzed deck version. Card changes require a new
              analysis.
            </p>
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
          <p className="wb-caption">The assistant is not available yet.</p>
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
