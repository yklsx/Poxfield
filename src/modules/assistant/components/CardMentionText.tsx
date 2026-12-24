"use client";

import { useState } from "react";
import type { LocalizedCardPreview, RichTextSegment } from "../contracts";

export type CardPreviewHoverHandler = (preview: LocalizedCardPreview | null) => void;

export function CardMentionChip({
  oracleId,
  displayText,
  zone,
  preview,
  onHoverPreview,
  onSelectCard,
}: {
  oracleId: string;
  displayText: string;
  zone: "deck" | "candidate";
  preview?: LocalizedCardPreview;
  onHoverPreview?: CardPreviewHoverHandler;
  onSelectCard?: (oracleId: string) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [useFallback, setUseFallback] = useState(false);

  const imgSrc = useFallback
    ? (preview?.fallbackImageUrl ?? null)
    : (preview?.imageUrl ?? preview?.fallbackImageUrl ?? null);

  const handleEnter = () => {
    setHovered(true);
    if (preview) onHoverPreview?.(preview);
  };
  const handleLeave = () => {
    setHovered(false);
    onHoverPreview?.(null);
  };

  return (
    <span className="wb-card-mention-wrap" onMouseLeave={handleLeave}>
      <button
        type="button"
        className={`wb-card-mention wb-card-mention--${zone}`}
        data-oracle-id={oracleId}
        onMouseEnter={handleEnter}
        onFocus={handleEnter}
        onBlur={handleLeave}
        onClick={() => onSelectCard?.(oracleId)}
      >
        {displayText}
      </button>
      {hovered && preview && (
        <span className="wb-card-hover-popover" role="tooltip">
          {imgSrc ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={imgSrc}
              alt={preview.canonicalName}
              className="wb-card-hover-img"
              onError={() => {
                if (!useFallback && preview.fallbackImageUrl && imgSrc !== preview.fallbackImageUrl) {
                  setUseFallback(true);
                }
              }}
            />
          ) : (
            <span className="wb-card-hover-fallback">
              <strong>{preview.canonicalName}</strong>
              <span>{preview.typeLine}</span>
            </span>
          )}
          <span className="wb-card-hover-meta">
            <span>{preview.canonicalName}</span>
            <span>
              {preview.priceUsd !== null ? `$${preview.priceUsd.toFixed(2)} USD` : "Price unknown"}
              {preview.fellBackToEnglish ? " · EN fallback" : ` · ${preview.imageLang.toUpperCase()}`}
            </span>
          </span>
        </span>
      )}
    </span>
  );
}

export default function CardMentionText({
  segments,
  cardPreviews,
  onHoverPreview,
  onSelectCard,
}: {
  segments: readonly RichTextSegment[];
  cardPreviews: Readonly<Record<string, LocalizedCardPreview>>;
  onHoverPreview?: CardPreviewHoverHandler;
  onSelectCard?: (oracleId: string) => void;
}) {
  return (
    <>
      {segments.map((seg, idx) =>
        seg.type === "text" ? (
          <span key={idx}>{seg.text}</span>
        ) : (
          <CardMentionChip
            key={`${seg.oracleId}-${idx}`}
            oracleId={seg.oracleId}
            displayText={seg.displayText}
            zone={seg.zone}
            preview={cardPreviews[seg.oracleId]}
            onHoverPreview={onHoverPreview}
            onSelectCard={onSelectCard}
          />
        ),
      )}
    </>
  );
}
