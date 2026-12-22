"use client";
/* eslint-disable @next/next/no-img-element -- Images remain direct Scryfall links. */
import { useEffect, useRef, useState } from "react";
import type { ResolvedCard } from "@/modules/deck-management/deck-card-contracts";
import {
  printingPageSchema,
  type PrintingOption,
} from "@/modules/data-foundation/printing-selection";

export default function PrintingPicker({
  card,
  onSelect,
  onClose,
  error,
}: {
  card: ResolvedCard;
  onSelect: (printing: PrintingOption) => void;
  onClose: () => void;
  error?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [language, setLanguage] = useState("en"),
    [offset, setOffset] = useState(0);
  const [result, setResult] = useState<{
    language: string;
    offset: number;
    items: PrintingOption[];
    nextOffset: number | null;
    error: string;
  }>({ language: "", offset: -1, items: [], nextOffset: null, error: "" });
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({
      oracleId: card.oracle_id,
      dataVersion: card.dataVersion ?? "",
      language,
      offset: String(offset),
    });
    fetch(`/api/cards/printings?${params}`, { signal: controller.signal })
      .then(async (response) => {
        const raw = await response.json();
        if (!response.ok) throw new Error(raw.error ?? "Could not load local printings.");
        const value = printingPageSchema.parse(raw);
        if (
          value.oracleId !== card.oracle_id ||
          value.dataVersion !== card.dataVersion ||
          value.language !== language ||
          value.offset !== offset ||
          value.items.some(
            (item) =>
              item.oracleId !== card.oracle_id || (language !== "all" && item.lang !== language),
          ) ||
          (value.nextOffset !== null && value.nextOffset <= offset)
        )
          throw new Error("Printing response does not match the selected card or data snapshot.");
        if (!controller.signal.aborted)
          setResult((previous) => ({
            language,
            offset,
            items:
              offset && previous.language === language
                ? [...previous.items, ...value.items]
                : value.items,
            nextOffset: value.nextOffset,
            error: "",
          }));
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted)
          setResult({
            language,
            offset,
            items: [],
            nextOffset: null,
            error: cause instanceof Error ? cause.message : "Printing request failed.",
          });
      });
    return () => controller.abort();
  }, [card.oracle_id, card.dataVersion, language, offset]);
  const pending = result.language !== language || result.offset !== offset;
  return (
    <dialog
      ref={dialog}
      className="wb-printing-dialog"
      aria-labelledby="printing-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header>
        <h2 id="printing-title">Choose printing · {card.name}</h2>
        <button className="wb-button" type="button" onClick={onClose}>
          Close
        </button>
      </header>
      <label>
        Printing language
        <select
          value={language}
          onChange={(event) => {
            setLanguage(event.target.value);
            setOffset(0);
          }}
        >
          <option value="en">English</option>
          <option value="all">All languages</option>
        </select>
      </label>
      <p className="wb-caption">
        Local card snapshot · selecting a printing preserves quantity, tags and finish. Images link
        to Scryfall.
      </p>
      {(result.error || error) && !pending && (
        <p className="wb-error" role="alert">
          {result.error || error}
        </p>
      )}
      {pending && <p role="status">Loading printings…</p>}
      <div className="wb-printing-grid">
        {result.language === language &&
          result.items.map((printing) => (
            <button
              type="button"
              key={printing.id}
              aria-pressed={printing.id === card.printing?.id}
              disabled={pending || !!result.error}
              onClick={() => onSelect(printing)}
            >
              {(printing.image_png ?? printing.image_normal) ? (
                <img
                  src={printing.image_png ?? printing.image_normal!}
                  alt={`${printing.setName} #${printing.collectorNumber}`}
                  width={180}
                  height={251}
                  loading="lazy"
                />
              ) : (
                <span>No image available</span>
              )}
              <strong>{printing.setName}</strong>
              <span>
                {printing.setCode.toUpperCase()} · #{printing.collectorNumber} ·{" "}
                {printing.lang.toUpperCase()}
              </span>
              <small>
                {printing.rarity}
                {printing.artist ? ` · ${printing.artist}` : ""}
                {printing.id === card.printing?.id ? " · Selected" : ""}
              </small>
            </button>
          ))}
      </div>
      {!pending && !result.error && result.items.length === 0 && (
        <p>No printings in this language. Try All languages.</p>
      )}
      {!pending && !result.error && result.nextOffset !== null && (
        <button type="button" className="wb-button" onClick={() => setOffset(result.nextOffset!)}>
          Load more printings
        </button>
      )}
    </dialog>
  );
}
