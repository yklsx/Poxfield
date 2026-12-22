"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Deck } from "@/lib/deck";
import {
  createEmptyDeck,
  createImportedDeck,
  deleteDeck,
  listDecks,
  saveDeck,
} from "@/modules/deck-management/deck-store";
import {
  parseDeckInput,
  type InputFormat,
  type DeckInputResult,
} from "@/modules/deck-management/import/deck-input";
import { readDeckFile } from "@/modules/deck-management/import/deck-file";
import { parseDeckLink, DECK_SOURCE_ACCESS } from "@/modules/deck-management/import/deck-link";
import {
  deckUrlImportSchema,
  type DeckUrlImport,
} from "@/modules/deck-management/import/deck-import-contracts";
import { DeckImportPreview } from "@/modules/deck-management/components/DeckImportPreview";
import {
  EXPORT_PROFILES,
  type ExportProfileId,
} from "@/modules/deck-management/import/deck-export-profiles";
type ImportMode = "text" | "file" | "url";
const methods: {
  id: ImportMode;
  label: string;
}[] = [
  { id: "text", label: "Paste text" },
  { id: "file", label: "Upload file" },
  { id: "url", label: "Deck URL" },
];
const formats: {
  id: InputFormat;
  label: string;
}[] = [
  { id: "auto", label: "Auto-detect" },
  { id: "text", label: "Text / Arena / Moxfield / Archidekt" },
  { id: "mtgo", label: "MTGO text (blank line starts sideboard)" },
  { id: "names", label: "Card names only (one copy each)" },
  { id: "csv", label: "CSV" },
  { id: "dek", label: "Magic Online XML (.dek)" },
  { id: "cod", label: "Cockatrice XML (.cod)" },
];
export default function DeckImport({ dbReady }: { dbReady: boolean }) {
  const router = useRouter();
  const [mode, setMode] = useState<ImportMode>("text");
  const [format, setFormat] = useState<InputFormat>("auto");
  const [profile, setProfile] = useState<ExportProfileId>("generic");
  const [commanderCount, setCommanderCount] = useState<1 | 2>(1);
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileResult, setFileResult] = useState<DeckInputResult | null>(null);
  const [fileBusy, setFileBusy] = useState(false);
  const fileSequence = useRef(0);
  const [remote, setRemote] = useState<DeckUrlImport | null>(null);
  const [linkBusy, setLinkBusy] = useState(false);
  const [decks, setDecks] = useState<Deck[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [libraryError, setLibraryError] = useState("");
  const locked = busy || linkBusy || fileBusy;
  const textResult = useMemo(
    () => (text.trim() ? parseDeckInput(text, { format, profile, commanderCount }) : null),
    [text, format, profile, commanderCount],
  );
  const preview = mode === "text" ? textResult : mode === "file" ? fileResult : remote;
  const canImport = !!preview && !("issues" in preview && preview.issues.length);
  const source = useMemo(() => {
    try {
      return parseDeckLink(url).provider;
    } catch {
      return null;
    }
  }, [url]);
  useEffect(() => {
    let cancelled = false;
    listDecks()
      .then((stored) => {
        if (!cancelled) setDecks(stored);
      })
      .catch(() => {
        if (!cancelled)
          setLibraryError(
            "Could not read local decks. Check browser storage permissions and refresh.",
          );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  async function chooseFile(
    selected: File | null,
    selectedFormat = format,
    selectedProfile = profile,
    selectedCount = commanderCount,
  ) {
    const sequence = ++fileSequence.current;
    setFile(selected);
    setFileResult(null);
    setError("");
    if (!selected) return;
    setFileBusy(true);
    try {
      const result = await readDeckFile(selected, selectedFormat, selectedProfile, selectedCount);
      if (sequence === fileSequence.current) setFileResult(result);
    } catch (cause) {
      if (sequence === fileSequence.current)
        setError(cause instanceof Error ? cause.message : "Could not read this file.");
    } finally {
      if (sequence === fileSequence.current) setFileBusy(false);
    }
  }
  async function loadLink() {
    if (locked) return;
    setError("");
    setRemote(null);
    try {
      const requested = parseDeckLink(url);
      if (DECK_SOURCE_ACCESS[requested.provider].mode !== "direct")
        throw new Error(DECK_SOURCE_ACCESS[requested.provider].message);
      setLinkBusy(true);
      const response = await fetch("/api/decks/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: url.trim() }),
        signal: AbortSignal.timeout(20000),
      });
      const payload = await response.json();
      if (!response.ok)
        throw new Error(
          typeof payload.error === "string" ? payload.error : "The source could not be imported.",
        );
      const parsed = deckUrlImportSchema.safeParse(payload);
      if (!parsed.success) throw new Error("The import response is incomplete. No deck was saved.");
      if (parsed.data.url !== requested.url || parsed.data.provider !== requested.provider)
        throw new Error("The returned deck source does not match this URL. No deck was saved.");
      setRemote(parsed.data);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not load the source. You can import its exported file instead.",
      );
    } finally {
      setLinkBusy(false);
    }
  }
  async function create(blank = false) {
    if (locked) return;
    setError("");
    setBusy(true);
    try {
      if (!blank && !preview)
        throw new Error("Paste a decklist, choose a file or load a deck URL first.");
      const deck = blank
        ? createEmptyDeck(name.trim() || "Untitled deck")
        : createImportedDeck(preview!, {
            name:
              name.trim() ||
              (mode === "file" && !preview!.name ? file?.name.replace(/\.[^.]+$/, "") : undefined),
            source: mode === "url" ? undefined : mode,
            ...(mode === "file" && file ? { fileName: file.name } : {}),
          });
      const saved = await saveDeck(deck);
      router.push(`/decks/${saved.id}`);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not create the deck. Check local storage and try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function remove(deck: Deck) {
    if (!window.confirm(`Delete "${deck.name}"? This cannot be undone.`)) return;
    try {
      await deleteDeck(deck.id);
      setDecks((current) => current.filter((value) => value.id !== deck.id));
    } catch {
      setLibraryError("Could not delete the deck. Check local storage and try again.");
    }
  }
  function methodKey(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    const next =
      event.key === "ArrowRight"
        ? (index + 1) % methods.length
        : event.key === "ArrowLeft"
          ? (index + methods.length - 1) % methods.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? methods.length - 1
              : -1;
    if (next < 0) return;
    event.preventDefault();
    setMode(methods[next].id);
    setError("");
    document.getElementById(`import-${methods[next].id}-tab`)?.focus();
  }
  return (
    <main className="workbench workbench-home">
      <header className="wb-home-heading">
        <p className="wb-eyebrow">COMMANDER DECK WORKSPACE</p>
        <h1>Bring your deck</h1>
        <p>Your hundred cards, ready to view, edit and explore. Start with a decklist.</p>
      </header>
      <section className="wb-import" aria-label="Import a deck">
        <div className="wb-tabs" role="tablist" aria-label="Import method">
          {methods.map((method, index) => (
            <button
              key={method.id}
              type="button"
              role="tab"
              disabled={locked}
              tabIndex={mode === method.id ? 0 : -1}
              aria-selected={mode === method.id}
              aria-controls={`import-${method.id}`}
              id={`import-${method.id}-tab`}
              onKeyDown={(event) => methodKey(event, index)}
              onClick={() => {
                setMode(method.id);
                setError("");
              }}
            >
              {method.label}
            </button>
          ))}
        </div>
        <div className="wb-form">
          <label>
            Deck name (optional)
            <input
              maxLength={500}
              value={name}
              disabled={locked}
              onChange={(event) => setName(event.target.value)}
              placeholder="Use the source name, or enter your own"
            />
          </label>
          {mode !== "url" && (
            <>
              <label>
                Export source
                <select
                  disabled={locked}
                  value={profile}
                  onChange={(event) => {
                    const value = event.target.value as ExportProfileId;
                    setProfile(value);
                    const nextFormat = value !== "generic" ? "text" : format;
                    setFormat(nextFormat);
                    if (file && mode === "file") void chooseFile(file, nextFormat, value);
                  }}
                >
                  {EXPORT_PROFILES.map((value) => (
                    <option key={value.id} value={value.id}>
                      {value.label}
                    </option>
                  ))}
                </select>
              </label>
              {profile === "moxfield-copy" && (
                <label>
                  Cards in the command zone
                  <select
                    value={commanderCount}
                    disabled={locked}
                    onChange={(event) => {
                      const value = Number(event.target.value) as 1 | 2;
                      setCommanderCount(value);
                      if (file && mode === "file") void chooseFile(file, format, profile, value);
                    }}
                  >
                    <option value={1}>1 commander (first card)</option>
                    <option value={2}>2 commanders (first two cards)</option>
                  </select>
                </label>
              )}
              {["moxfield-plain", "mtgch-english", "mtgso-text"].includes(profile) && (
                <p className="wb-caption">
                  Keep the original blank line between the deck and command zone. One or two
                  commanders are read automatically from the source’s command-zone block.
                </p>
              )}
            </>
          )}
          {mode !== "url" && (
            <label>
              Input format
              <select
                value={format}
                disabled={locked}
                onChange={(event) => {
                  const value = event.target.value as InputFormat;
                  setFormat(value);
                  setError("");
                  if (mode === "file" && file) void chooseFile(file, value);
                }}
              >
                {formats.map((value) => (
                  <option key={value.id} value={value.id}>
                    {value.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div role="tabpanel" id={`import-${mode}`} aria-labelledby={`import-${mode}-tab`}>
            {mode === "text" ? (
              <label className="wb-field">
                Decklist text
                <textarea
                  aria-label="Decklist text"
                  disabled={locked}
                  value={text}
                  onChange={(event) => {
                    setText(event.target.value);
                    setError("");
                  }}
                  spellCheck={false}
                  rows={12}
                  placeholder={
                    "Commander\n1 Anikthea, Hand of Erebos\n\nDeck\n1 Sol Ring (CMM) 410\n1 Arcane Signet\n..."
                  }
                />
              </label>
            ) : mode === "file" ? (
              <label className="wb-field">
                Decklist file
                <input
                  type="file"
                  disabled={locked}
                  accept=".txt,.dec,.dck,.csv,.dek,.cod,text/plain,text/csv,application/xml,text/xml"
                  onChange={(event) => void chooseFile(event.target.files?.[0] ?? null)}
                />
                <span className="wb-caption">
                  {fileBusy
                    ? "Reading file…"
                    : (file?.name ??
                      "TXT, DEC, DCK, CSV, MTGO DEK or Cockatrice COD · up to 2 MB. Files are read in this browser.")}
                </span>
              </label>
            ) : (
              <div className="wb-link-import">
                <label className="wb-field">
                  Deck URL
                  <input
                    disabled={locked}
                    value={url}
                    onChange={(event) => {
                      setUrl(event.target.value);
                      setRemote(null);
                      setError("");
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void loadLink();
                      }
                    }}
                    placeholder="https://archidekt.com/decks/…"
                  />
                </label>
                <p className="wb-caption">
                  Moxfield · Archidekt · MTGGoldfish · TappedOut · Deckstats. Public decks only;
                  access depends on the source site.
                </p>
                {source && <p className="wb-caption">Source: {source}</p>}
                {source && (
                  <p
                    className={
                      DECK_SOURCE_ACCESS[source].mode === "manual" ? "wb-notice" : "wb-caption"
                    }
                  >
                    {DECK_SOURCE_ACCESS[source].message}
                  </p>
                )}
                {source && DECK_SOURCE_ACCESS[source].mode === "manual" && (
                  <a
                    className="wb-button"
                    href={parseDeckLink(url).url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open source deck
                  </a>
                )}
                <button
                  type="button"
                  className="wb-button"
                  disabled={
                    locked ||
                    !url.trim() ||
                    !!(source && DECK_SOURCE_ACCESS[source].mode === "manual")
                  }
                  onClick={() => void loadLink()}
                >
                  {linkBusy ? "Loading deck…" : remote ? "Load again" : "Load deck"}
                </button>
              </div>
            )}
          </div>
          {mode !== "url" && (
            <p className="wb-caption">
              Arena, Moxfield, Archidekt, ManaBox and MTGO text; CSV exports with Name and
              Quantity/Count columns; MTGO and Cockatrice files. Explicit commander, sideboard,
              Considering and companion sections are preserved. Choose MTGO text for an unlabelled
              sideboard after a blank line.
            </p>
          )}
          {error && (
            <p className="wb-error" role="alert">
              {error}
            </p>
          )}
          {preview && <DeckImportPreview input={preview} />}
          <div className="wb-actions">
            <button
              type="button"
              className="wb-primary"
              disabled={locked || !canImport}
              onClick={() => void create()}
            >
              {busy ? "Creating…" : "Import deck"}
            </button>
            <button
              type="button"
              className="wb-button"
              disabled={locked}
              onClick={() => void create(true)}
            >
              Create empty deck
            </button>
          </div>
          {!dbReady && (
            <p className="wb-notice">
              The local card database is not ready. You can save a draft, then resolve cards after
              initialization.
            </p>
          )}
        </div>
      </section>
      <section className="wb-library" aria-labelledby="local-library-title">
        <div className="wb-section-title">
          <h2 id="local-library-title">My decks</h2>
          <span>{decks.length} decks · stored in this browser</span>
        </div>
        {libraryError && (
          <p className="wb-error" role="alert">
            {libraryError}
          </p>
        )}
        {loading ? (
          <p className="wb-caption">Loading decks…</p>
        ) : decks.length === 0 ? (
          <p className="wb-empty">No local decks yet. Import a list to start editing.</p>
        ) : (
          <ul className="wb-library-grid">
            {decks.map((deck) => (
              <li key={deck.id}>
                <Link href={`/decks/${deck.id}`}>
                  <span className="wb-caption">
                    Commander ·{" "}
                    {[...deck.commanders, ...deck.mainboard].reduce(
                      (sum, entry) => sum + entry.quantity,
                      0,
                    )}{" "}
                    cards
                  </span>
                  <h3>{deck.name}</h3>
                  <p>
                    {deck.commanders.map((entry) => entry.name).join(" · ") ||
                      "No commander selected"}
                  </p>
                </Link>
                <button
                  type="button"
                  className="wb-link"
                  aria-label={`Delete ${deck.name}`}
                  onClick={() => void remove(deck)}
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
