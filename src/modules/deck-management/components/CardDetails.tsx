"use client";
import { useEffect, useRef, useState } from "react";
import type { ResolvedCard } from "@/modules/deck-management/deck-card-contracts";
import { validateCardDetails, type CardDetailsData } from "@/modules/data-foundation/card-details";
import { ManaText } from "@/modules/data-foundation/components/ManaSymbols";
import CardPreview, { CardFaceDetails } from "@/modules/deck-management/components/CardPreview";

const labels: Record<string, string> = {
  oracle_id: "Oracle ID",
  cmc: "Mana value",
  edhrec_rank: "EDHREC rank",
  legal_commander: "Commander legal",
  default_printing_id: "Canonical printing ID",
  face_data: "Faces",
  normalized_name: "Normalized name",
  image_png: "PNG image",
  image_normal: "Normal image",
  image_small: "Small image",
  image_art_crop: "Art crop",
  selection_rank: "Stored selection rank",
};
const label = (key: string) =>
  labels[key] ??
  key
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replaceAll("_", " ")
    .replace(/^./, (char) => char.toUpperCase());
function FieldValue({ field, value }: { field: string; value: unknown }) {
  if (value == null || value === "")
    return <span className="wb-detail-missing">Not available</span>;
  if (typeof value === "boolean") return <span>{value ? "Yes" : "No"}</span>;
  if (Array.isArray(value))
    return value.length ? (
      <div className="wb-detail-values">
        {value.map((item, index) => (
          <div key={index}>
            <FieldValue field={field} value={item} />
          </div>
        ))}
      </div>
    ) : (
      <span className="wb-detail-missing">None</span>
    );
  if (typeof value === "object")
    return (
      <details className="wb-detail-object">
        <summary>{Object.keys(value).length} fields</summary>
        <RecordFields record={value as Record<string, unknown>} />
      </details>
    );
  const text = String(value);
  if (/^https:\/\/(cards\.scryfall\.io|c1\.scryfall\.com)\//.test(text))
    return (
      <a href={text} target="_blank" rel="noreferrer">
        {text}
      </a>
    );
  return ["mana_cost", "oracle_text"].includes(field) ? (
    <ManaText text={text} />
  ) : (
    <span>{text}</span>
  );
}
function RecordFields({ record }: { record: Record<string, unknown> }) {
  return (
    <dl className="wb-detail-fields">
      {Object.entries(record)
        .filter(([key]) => key !== "price_usd")
        .map(([key, value]) => (
          <div key={key}>
            <dt>{label(key)}</dt>
            <dd>
              <FieldValue field={key} value={value} />
            </dd>
          </div>
        ))}
    </dl>
  );
}

export function CardDetailsContent({
  card,
  data,
  faceIndex,
  onFaceChange,
}: {
  card: ResolvedCard;
  data: CardDetailsData;
  faceIndex: number;
  onFaceChange: (index: number) => void;
}) {
  return (
    <div className="wb-detail-layout">
      <aside>
        <CardPreview
          card={card}
          name={card.name}
          faceIndex={faceIndex}
          onFaceChange={onFaceChange}
        />
      </aside>
      <div className="wb-detail-content">
        <div className="wb-detail-chips">
          <span>{card.printing?.rarity}</span>
          <span>{card.printing?.lang?.toUpperCase()}</span>
          <span>{data.availability.paper ? "Paper available" : "Online only"}</span>
          <span>Released {data.availability.releasedAt ?? "date unknown"}</span>
        </div>
        <section className="wb-detail-summary">
          <CardFaceDetails card={card} name={card.name} faceIndex={faceIndex} showImage={false} />
        </section>
        <details className="wb-detail-records">
          <summary>Local database fields</summary>
          <section>
            <h3>Canonical card record</h3>
            <RecordFields record={data.canonical} />
          </section>
          <section>
            <h3>Selected printing record</h3>
            <RecordFields record={data.selectedPrinting} />
          </section>
          <section>
            <h3>Availability</h3>
            <RecordFields record={data.availability} />
          </section>
          <section>
            <h3>Names and aliases</h3>
            <FieldValue field="aliases" value={data.aliases} />
          </section>
          <section>
            <h3>Data snapshot</h3>
            <p className="wb-detail-version">{data.dataVersion}</p>
          </section>
        </details>
      </div>
    </div>
  );
}

export default function CardDetails({
  card,
  onClose,
}: {
  card: ResolvedCard;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [result, setResult] = useState<{ data?: CardDetailsData; error?: string }>({});
  const [faceIndex, setFaceIndex] = useState(0);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({
      oracleId: card.oracle_id,
      printingId: card.printing?.id ?? "",
      dataVersion: card.dataVersion ?? "",
    });
    fetch(`/api/cards/details?${params}`, { signal: controller.signal })
      .then(async (response) => {
        const raw = await response.json();
        if (!response.ok) throw new Error(raw.error ?? "Could not read local card details.");
        const data = validateCardDetails(raw, card);
        if (!controller.signal.aborted) setResult({ data });
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted)
          setResult({ error: cause instanceof Error ? cause.message : "Card details failed." });
      });
    return () => controller.abort();
  }, [card]);
  return (
    <dialog
      ref={dialog}
      className="wb-card-details-dialog"
      aria-labelledby="card-details-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header>
        <div>
          <span className="wb-detail-eyebrow">CARD DETAILS</span>
          <h2 id="card-details-title">{card.name}</h2>
        </div>
        <button type="button" className="wb-button" onClick={onClose}>
          Close
        </button>
      </header>
      {result.error ? (
        <p className="wb-error" role="alert">
          {result.error}
        </p>
      ) : result.data ? (
        <CardDetailsContent
          card={card}
          data={result.data}
          faceIndex={faceIndex}
          onFaceChange={setFaceIndex}
        />
      ) : (
        <p role="status">Loading local card details…</p>
      )}
    </dialog>
  );
}
