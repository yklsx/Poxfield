"use client";

import { Fragment, useState, type ReactNode } from "react";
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

type InlineMdState = {
  bold: boolean;
  atLineStart: boolean;
  inHeading: boolean;
};

/**
 * Lightweight, inline-safe Markdown formatter that operates across `RichTextSegment[]`
 * so `**bold**`, `` `code` ``, `### headings`, and `- ` / `* ` list markers render cleanly
 * even when inline `CardMentionChip` tokens appear inside bold spans or bullet items.
 */
function renderInlineTextWithMarkdown(
  raw: string,
  state: InlineMdState,
  keyPrefix: string,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  let cursor = 0;
  let tokenIdx = 0;

  const pushStyled = (text: string, extraCode = false) => {
    if (!text) return;
    const key = `${keyPrefix}-${tokenIdx++}`;
    if (extraCode) {
      nodes.push(
        <code key={key} className="wb-md-code">
          {text}
        </code>,
      );
      return;
    }
    if (state.inHeading) {
      nodes.push(
        <strong key={key} className="wb-md-heading">
          {text}
        </strong>,
      );
      return;
    }
    if (state.bold) {
      nodes.push(<strong key={key}>{text}</strong>);
      return;
    }
    nodes.push(<Fragment key={key}>{text}</Fragment>);
  };

  while (cursor < raw.length) {
    if (state.atLineStart) {
      // Handle leading spaces before list bullets or headings
      const headingMatch = raw.slice(cursor).match(/^#{1,4}[ \t]+/);
      if (headingMatch) {
        state.inHeading = true;
        state.atLineStart = false;
        cursor += headingMatch[0].length;
        continue;
      }
      const bulletMatch = raw.slice(cursor).match(/^([ \t]*)[-*][ \t]+/);
      if (bulletMatch) {
        if (bulletMatch[1]) {
          pushStyled(bulletMatch[1]);
        }
        nodes.push(
          <span key={`${keyPrefix}-b-${tokenIdx++}`} className="wb-md-bullet">
            •{" "}
          </span>,
        );
        state.atLineStart = false;
        cursor += bulletMatch[0].length;
        continue;
      }
      state.atLineStart = false;
    }

    const ch = raw[cursor];
    if (ch === "\n") {
      nodes.push(<Fragment key={`${keyPrefix}-nl-${tokenIdx++}`}>{"\n"}</Fragment>);
      state.atLineStart = true;
      state.inHeading = false;
      cursor += 1;
      continue;
    }

    if (raw.startsWith("**", cursor)) {
      state.bold = !state.bold;
      cursor += 2;
      continue;
    }

    if (ch === "`") {
      const endTick = raw.indexOf("`", cursor + 1);
      const nextNl = raw.indexOf("\n", cursor + 1);
      if (endTick !== -1 && (nextNl === -1 || endTick < nextNl)) {
        pushStyled(raw.slice(cursor + 1, endTick), true);
        cursor = endTick + 1;
        continue;
      }
    }

    // Scan until next newline, `**`, or `` ` ``
    let next = raw.length;
    const nlPos = raw.indexOf("\n", cursor);
    if (nlPos !== -1 && nlPos < next) next = nlPos;
    const boldPos = raw.indexOf("**", cursor);
    if (boldPos !== -1 && boldPos < next) next = boldPos;
    const tickPos = raw.indexOf("`", cursor);
    if (tickPos !== -1 && tickPos < next) next = tickPos;
    if (next === cursor) next = cursor + 1;

    pushStyled(raw.slice(cursor, next));
    cursor = next;
  }

  return nodes;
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
  const mdState: InlineMdState = { bold: false, atLineStart: true, inHeading: false };
  return (
    <>
      {segments.map((seg, idx) => {
        if (seg.type === "text") {
          return (
            <Fragment key={idx}>
              {renderInlineTextWithMarkdown(seg.text, mdState, `t-${idx}`)}
            </Fragment>
          );
        }
        mdState.atLineStart = false;
        const chip = (
          <CardMentionChip
            key={`${seg.oracleId}-${idx}`}
            oracleId={seg.oracleId}
            displayText={seg.displayText}
            zone={seg.zone}
            preview={cardPreviews[seg.oracleId]}
            onHoverPreview={onHoverPreview}
            onSelectCard={onSelectCard}
          />
        );
        if (mdState.inHeading) {
          return (
            <strong key={`h-${idx}`} className="wb-md-heading">
              {chip}
            </strong>
          );
        }
        if (mdState.bold) {
          return <strong key={`b-${idx}`}>{chip}</strong>;
        }
        return chip;
      })}
    </>
  );
}
