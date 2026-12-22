"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ManaText } from "@/modules/data-foundation/components/ManaSymbols";
import { parseCardQuery } from "@/modules/data-foundation/card-query";
import { z } from "zod";

const resultSchema = z.object({
  query: z.string(),
  queryVersion: z.literal("CardQuery@1"),
  dataVersion: z.string().min(1),
  offset: z.number().int(),
  nextOffset: z.number().int().nullable(),
  cards: z.array(
    z.object({
      name: z.string(),
      oracle_id: z.string(),
      type_line: z.string().nullable(),
      mana_cost: z.string().nullable(),
    }),
  ),
});
export const CARD_SEARCH_HELP =
  'Combine terms with AND: o:"draw a card" t:creature st:angel mv<=3 c=W id<=WUB. Use -t:land to exclude. C means colorless.';
const phrase = (value: string) => `"${value}"`;
const INITIAL_FILTERS = {
  oracle: "",
  type: "",
  subtype: "",
  mana: "",
  operator: "<=",
  color: "",
  within: false,
};

export default function DeckSearch({
  onAdd,
  disabled = false,
  commanderIdentity,
}: {
  onAdd: (name: string) => void;
  disabled?: boolean;
  commanderIdentity?: string[];
}) {
  const root = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState(""),
    [open, setOpen] = useState(false),
    [advanced, setAdvanced] = useState(false);
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const { oracle, type, subtype, mana, operator, color, within } = filters;
  const [page, setPage] = useState({ query: "", offset: 0, dataVersion: "" });
  const [result, setResult] = useState<{
    query: string;
    dataVersion: string;
    offset: number;
    nextOffset: number | null;
    cards: z.infer<typeof resultSchema>["cards"];
    error: string;
  }>({ query: "", dataVersion: "", offset: -1, nextOffset: null, cards: [], error: "" });
  const compiled = [
    query.trim(),
    oracle.trim() && `o:${phrase(oracle.trim())}`,
    type.trim() && `t:${phrase(type.trim())}`,
    subtype.trim() && `st:${phrase(subtype.trim())}`,
    mana && `mv${operator}${mana}`,
    color && `c:${color}`,
    within && commanderIdentity && `id<=${commanderIdentity.join("") || "C"}`,
  ]
    .filter(Boolean)
    .join(" ");
  const validation = useMemo(() => {
    if (within && !commanderIdentity)
      return "Choose and resolve a commander, or clear the identity filter.";
    try {
      parseCardQuery(compiled);
      return "";
    } catch (cause) {
      return cause instanceof Error ? cause.message : "Invalid search query.";
    }
  }, [compiled, within, commanderIdentity]);
  const offset = page.query === compiled ? page.offset : 0;
  const expectedVersion = page.query === compiled && offset > 0 ? page.dataVersion : "";
  function editFilter<K extends keyof typeof INITIAL_FILTERS>(
    key: K,
    value: (typeof INITIAL_FILTERS)[K],
  ) {
    setFilters((previous) => ({ ...previous, [key]: value }));
    setPage({ query: "", offset: 0, dataVersion: "" });
  }
  useEffect(() => {
    if (disabled || !open || compiled.length < 2 || validation) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(
        `/api/cards/search?q=${encodeURIComponent(compiled)}&limit=20&offset=${offset}&dataVersion=${encodeURIComponent(expectedVersion)}`,
        { signal: controller.signal },
      )
        .then(async (response) => {
          const raw = await response.json();
          if (!response.ok) throw new Error(raw.error ?? `Search failed (${response.status}).`);
          const parsed = resultSchema.parse(raw);
          if (
            parsed.query !== compiled ||
            parsed.offset !== offset ||
            (expectedVersion && parsed.dataVersion !== expectedVersion) ||
            (parsed.nextOffset !== null && parsed.nextOffset <= offset)
          )
            throw new Error("The search response does not match this query or card snapshot.");
          if (!controller.signal.aborted)
            setResult((previous) => ({
              query: compiled,
              dataVersion: parsed.dataVersion,
              offset,
              nextOffset: parsed.nextOffset,
              cards:
                offset && previous.query === compiled
                  ? [...previous.cards, ...parsed.cards]
                  : parsed.cards,
              error: "",
            }));
        })
        .catch((cause: unknown) => {
          if (!controller.signal.aborted)
            setResult({
              query: compiled,
              dataVersion: expectedVersion,
              offset,
              nextOffset: null,
              cards: [],
              error: cause instanceof Error ? cause.message : "Card search failed.",
            });
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [compiled, offset, expectedVersion, validation, disabled, open]);
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, []);
  const pending = result.query !== compiled || result.offset !== offset;
  return (
    <div
      className="wb-search"
      ref={root}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          root.current?.querySelector("input")?.focus();
          setOpen(false);
        }
      }}
    >
      <div className="wb-search-input">
        <label className="wb-sr-only" htmlFor="wb-add-search">
          Find and add cards
        </label>
        <input
          type="search"
          id="wb-add-search"
          disabled={disabled}
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            setQuery(event.target.value);
            setPage({ query: "", offset: 0, dataVersion: "" });
            setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              const first = root.current?.querySelector<HTMLButtonElement>("[data-search-card]");
              if (first) {
                event.preventDefault();
                first.focus();
              }
            }
          }}
          placeholder="Find and add cards to main deck…"
          autoComplete="off"
        />
        <button
          className="wb-link"
          type="button"
          disabled={disabled}
          aria-expanded={open && advanced}
          onClick={() => {
            setAdvanced(!advanced);
            setOpen(true);
          }}
        >
          Filters
        </button>
      </div>
      {!disabled && open && (advanced || compiled.length >= 2) && (
        <div className="wb-search-results" aria-label="Card search results">
          <div className="wb-section-title">
            <strong>Add cards</strong>
            <button className="wb-link" type="button" onClick={() => setOpen(false)}>
              Close
            </button>
          </div>
          {advanced && (
            <>
              <div className="wb-search-filters">
                <label>
                  Oracle text
                  <input
                    value={oracle}
                    onChange={(event) => editFilter("oracle", event.target.value)}
                    placeholder="draw a card"
                  />
                </label>
                <label>
                  Type
                  <input
                    value={type}
                    onChange={(event) => editFilter("type", event.target.value)}
                    placeholder="Creature"
                  />
                </label>
                <label>
                  Subtype
                  <input
                    value={subtype}
                    onChange={(event) => editFilter("subtype", event.target.value)}
                    placeholder="Angel"
                  />
                </label>
                <label>
                  Mana value
                  <span className="wb-search-mana">
                    <select
                      aria-label="Mana value comparison"
                      value={operator}
                      onChange={(event) => editFilter("operator", event.target.value)}
                    >
                      {["<=", "=", ">=", "<", ">"].map((value) => (
                        <option key={value}>{value}</option>
                      ))}
                    </select>
                    <input
                      aria-label="Mana value"
                      type="number"
                      min={0}
                      max={999}
                      step="any"
                      value={mana}
                      onChange={(event) => editFilter("mana", event.target.value)}
                    />
                  </span>
                </label>
                <label>
                  Card color
                  <select
                    value={color}
                    onChange={(event) => editFilter("color", event.target.value)}
                  >
                    <option value="">Any</option>
                    {["W", "U", "B", "R", "G", "C"].map((value) => (
                      <option key={value}>{value}</option>
                    ))}
                  </select>
                </label>
                <label className="wb-check-label">
                  <input
                    type="checkbox"
                    checked={within}
                    disabled={!commanderIdentity}
                    onChange={(event) => editFilter("within", event.target.checked)}
                  />
                  Within commander identity
                  {!commanderIdentity && <small>Resolve a commander first</small>}
                </label>
              </div>
              <p className="wb-caption">{CARD_SEARCH_HELP}</p>
              <button
                type="button"
                className="wb-link"
                onClick={() => {
                  setFilters(INITIAL_FILTERS);
                  setPage({ query: "", offset: 0, dataVersion: "" });
                }}
              >
                Clear filters
              </button>
            </>
          )}
          {validation ? (
            <p role="alert">{validation}</p>
          ) : compiled.length < 2 ? (
            <p>Enter a name or choose filters to search the local card database.</p>
          ) : pending ? (
            <p role="status">Searching…</p>
          ) : result.error ? (
            <p role="alert">{result.error}</p>
          ) : (
            <>
              {result.cards.length === 0 && <p>No matching cards.</p>}
              {result.cards.map((card, index) => (
                <button
                  type="button"
                  data-search-card
                  key={card.oracle_id}
                  onKeyDown={(event) => {
                    const next =
                      event.key === "ArrowDown"
                        ? index + 1
                        : event.key === "ArrowUp"
                          ? index - 1
                          : -2;
                    if (next >= -1) {
                      event.preventDefault();
                      const buttons =
                        root.current?.querySelectorAll<HTMLButtonElement>("[data-search-card]");
                      if (next === -1) root.current?.querySelector("input")?.focus();
                      else buttons?.[next]?.focus();
                    }
                  }}
                  onClick={() => {
                    onAdd(card.name);
                    setQuery("");
                    setOpen(false);
                  }}
                >
                  <strong>{card.name}</strong>
                  <small>
                    <ManaText text={card.mana_cost} /> · {card.type_line}
                  </small>
                  <span>Add to main deck +</span>
                </button>
              ))}
              {result.nextOffset !== null && (
                <button
                  type="button"
                  onClick={() =>
                    setPage({
                      query: compiled,
                      offset: result.nextOffset!,
                      dataVersion: result.dataVersion,
                    })
                  }
                >
                  Load more cards
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
