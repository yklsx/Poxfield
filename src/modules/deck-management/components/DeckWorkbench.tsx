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
import DeckToolsDrawer from "@/modules/deck-management/components/DeckToolsDrawer";
import DeckStatus from "@/modules/deck-management/components/DeckStatus";
import { cardForEntry, resolutionIdentity } from "@/modules/deck-management/card-resolution-cache";
import { Icon } from "@/modules/data-foundation/components/ManaSymbols";
import type { PlayerAnalysisReportV2 } from "@/modules/deck-analysis/04-report/contracts";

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
  const [toolsOpen, setToolsOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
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
        <div className="wb-actions">
          <button type="button" className="wb-link" disabled={bulkOpen} onClick={() => openBulk()}>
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
          <button
            type="button"
            className="wb-primary"
            disabled
            title="Deck analysis is not available yet"
          >
            Analyze deck
          </button>
        </div>
      </div>
      {saveError && (
        <p className="wb-error wb-global-message" role="alert">
          {saveError}
        </p>
      )}
      <div className="wb-layout" data-pinned={pinned && toolsOpen}>
        <div className="wb-content">
          {bulkOpen ? (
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
                        key={previewCard?.printing?.id ?? previewName}
                        card={previewCard}
                        name={previewName}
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
        <DeckToolsDrawer
          open={toolsOpen}
          onOpenChange={setToolsOpen}
          onPinnedChange={setPinned}
          report={analysisReport}
          onHoverCard={handleReportHoverCard}
          onSelectCard={handleReportSelectCard}
          onHighlightGroup={handleReportHighlightGroup}
          onTogglePinHighlight={handleTogglePinHighlight}
          pinnedHighlightLabel={pinnedHighlight?.label ?? null}
        />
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
