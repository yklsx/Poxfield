"use client";

import { useEffect, useState } from "react";
import { type DeckEntry } from "@/lib/deck";
import type { ResolutionMap, ResolvedCard } from "@/modules/deck-management/deck-cards";
import {
  canLeadDeck,
  ZONE_LABELS,
  type DeckView,
  type DeckZone,
} from "@/modules/deck-management/deck-workbench";
import { cardForEntry, resolutionIdentity } from "@/modules/deck-management/card-resolution-cache";
import { ManaText } from "@/modules/data-foundation/components/ManaSymbols";
import { isGameChangerName } from "@/lib/game-changers";
import { cardAtFace, hasReversibleFaces } from "@/modules/data-foundation/card-faces";
import { CardImage } from "@/modules/deck-management/components/CardImage";
import CardFlipButton from "@/modules/deck-management/components/CardFlipButton";
import VisualGrid from "@/modules/deck-management/components/VisualGrid";
import GameChangerBadge from "@/modules/deck-management/components/GameChangerBadge";
export { CardImage } from "@/modules/deck-management/components/CardImage";

type Props = {
  zone: DeckZone;
  groups: { label: string; entries: DeckEntry[]; quantity: number }[];
  map: ResolutionMap;
  view: DeckView;
  showMana: boolean;
  showSet: boolean;
  onPreview: (name: string, faceIndex?: number) => void;
  onQuantity: (zone: DeckZone, name: string, quantity: number) => void;
  onMove: (from: DeckZone, to: DeckZone, name: string) => void;
  onTags: (zone: DeckZone, name: string, tags: string[]) => void;
  onPrinting?: (zone: DeckZone, key: string) => void;
  onDetails?: (zone: DeckZone, key: string) => void;
  highlightedOracleIds?: ReadonlySet<string> | null;
};

export function CardEntryFace({
  entry,
  card,
  visual,
  faceIndex,
  showMana,
  showSet,
  onPreview,
  onFlip,
}: {
  entry: DeckEntry;
  card?: ResolvedCard;
  visual: boolean;
  faceIndex: number;
  showMana: boolean;
  showSet: boolean;
  onPreview: () => void;
  onFlip: () => void;
}) {
  const face = cardAtFace(card, faceIndex);
  const name = faceIndex > 0 ? (face?.name ?? entry.name) : (card?.name ?? entry.name);
  return (
    <>
      {visual ? (
        <button
          type="button"
          className="wb-card-visual"
          aria-label={`View ${name}`}
          onClick={onPreview}
        >
          <CardImage card={face} name={name} />
          <span className="wb-visual-quantity">×{entry.quantity}</span>
        </button>
      ) : (
        <div className="wb-entry-main">
          <span className="wb-entry-quantity">{entry.quantity}</span>
          <button type="button" className="wb-entry-name" onClick={onPreview}>
            {name}
          </button>
          {showMana && face?.mana_cost && (
            <span className="wb-entry-mana">
              <ManaText text={face.mana_cost} />
            </span>
          )}
          {showSet && card?.printing && (
            <span
              className="wb-entry-set"
              title={`${card.printing.setName} · #${card.printing.collectorNumber}`}
            >
              {card.printing.setCode.toUpperCase()} #{card.printing.collectorNumber}
            </span>
          )}
        </div>
      )}
      {hasReversibleFaces(card) && (
        <CardFlipButton name={card?.name ?? entry.name} faceIndex={faceIndex} onClick={onFlip} />
      )}
    </>
  );
}

function TagEditor({ entry, apply }: { entry: DeckEntry; apply: (tags: string[]) => void }) {
  const [text, setText] = useState(entry.categories?.join(", ") ?? "");
  return (
    <div className="wb-tag-editor">
      <label>
        Card tags
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="e.g. Ramp, Draw"
        />
      </label>
      <button
        type="button"
        onClick={() =>
          apply([
            ...new Set(
              text
                .split(/[,，]/)
                .map((value) => value.trim())
                .filter(Boolean),
            ),
          ])
        }
      >
        Apply tags
      </button>
    </div>
  );
}

export default function DeckCards(props: Props) {
  const [menu, setMenu] = useState<string | null>(null);
  const [faces, setFaces] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!menu) return;
    const outside = (event: PointerEvent) => {
      if (!(event.target as Element).closest("[data-card-menu]")) setMenu(null);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [menu]);
  const visual = !["text", "condensed"].includes(props.view);

  function renderEntry(entry: DeckEntry) {
    const card = cardForEntry(props.map, entry);
    const gameChanger = card && isGameChangerName(card.name);
    const key = `${props.zone}/${resolutionIdentity(entry)}`;
    const faceKey = `${key}/${card?.printing?.id ?? ""}`;
    const faceIndex = faces[faceKey] ?? 0;
    const preview = () => props.onPreview(resolutionIdentity(entry), faceIndex);
    const hasHighlight = Boolean(props.highlightedOracleIds && props.highlightedOracleIds.size > 0);
    const isHighlighted = Boolean(
      hasHighlight && card && props.highlightedOracleIds!.has(card.oracle_id),
    );
    const isDimmed = Boolean(hasHighlight && !isHighlighted);
    function run(action: () => void) {
      action();
      setMenu(null);
    }
    return (
      <article
        key={key}
        className={`wb-entry ${menu === key ? "menu-open" : ""} ${visual && gameChanger ? "wb-visual-game-changer" : ""} ${isHighlighted ? "is-report-highlighted" : ""} ${isDimmed ? "is-report-dimmed" : ""}`}
        data-card-menu
        data-entry-key={resolutionIdentity(entry)}
        data-oracle-id={card?.oracle_id ?? undefined}
        onMouseEnter={preview}
        onFocus={preview}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setMenu(null);
            (
              event.currentTarget.querySelector(".wb-entry-trigger") as HTMLButtonElement | null
            )?.focus();
          }
        }}
      >
        <CardEntryFace
          entry={entry}
          card={card}
          visual={visual}
          faceIndex={faceIndex}
          showMana={props.showMana}
          showSet={props.showSet}
          onPreview={preview}
          onFlip={() => {
            const next = faceIndex ? 0 : 1;
            setFaces((current) => ({ ...current, [faceKey]: next }));
            props.onPreview(resolutionIdentity(entry), next);
          }}
        />
        <button
          type="button"
          className="wb-entry-trigger"
          aria-label={`Edit ${entry.name}`}
          aria-expanded={menu === key}
          onClick={() => setMenu(menu === key ? null : key)}
        >
          ⋮
        </button>
        {gameChanger && <GameChangerBadge />}
        {menu === key && (
          <div className="wb-entry-menu" role="group" aria-label={`${entry.name} actions`}>
            {card && props.onDetails && (
              <button
                type="button"
                onClick={() => run(() => props.onDetails?.(props.zone, resolutionIdentity(entry)))}
              >
                Card details
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                run(() =>
                  props.onQuantity(props.zone, resolutionIdentity(entry), entry.quantity + 1),
                )
              }
            >
              Add One
            </button>
            <button
              type="button"
              onClick={() =>
                run(() =>
                  props.onQuantity(props.zone, resolutionIdentity(entry), entry.quantity - 1),
                )
              }
            >
              Remove One
            </button>
            {card && props.onPrinting && (
              <button
                type="button"
                onClick={() => run(() => props.onPrinting?.(props.zone, resolutionIdentity(entry)))}
              >
                Change printing / artwork
              </button>
            )}
            {(["mainboard", "sideboard", "maybeboard", "companions"] as const)
              .filter((zone) => zone !== props.zone)
              .map((zone) => (
                <button
                  type="button"
                  key={zone}
                  onClick={() =>
                    run(() => props.onMove(props.zone, zone, resolutionIdentity(entry)))
                  }
                >
                  Move to {ZONE_LABELS[zone]}
                </button>
              ))}
            {props.zone !== "commanders" && card && canLeadDeck(card) && (
              <button
                type="button"
                disabled={entry.quantity !== 1}
                onClick={() =>
                  run(() => props.onMove(props.zone, "commanders", resolutionIdentity(entry)))
                }
              >
                Set as commander{entry.quantity !== 1 ? " (requires quantity 1)" : ""}
              </button>
            )}
            <TagEditor
              entry={entry}
              apply={(tags) => run(() => props.onTags(props.zone, resolutionIdentity(entry), tags))}
            />
            <button
              type="button"
              className="wb-remove"
              onClick={() => run(() => props.onQuantity(props.zone, resolutionIdentity(entry), 0))}
            >
              Remove entry
            </button>
          </div>
        )}
      </article>
    );
  }

  return (
    <div className={`wb-card-groups view-${props.view}`}>
      {props.groups.length === 0 ? (
        <p className="wb-empty">No cards in this section.</p>
      ) : (
        props.groups.map((group) => (
          <details className="wb-card-group" open key={group.label}>
            <summary>
              {group.label} ({group.quantity})
            </summary>
            {props.view === "stacks" || props.view === "split" ? (
              <div className="wb-stack-lanes">
                {Array.from(
                  { length: Math.min(props.view === "split" ? 2 : 3, group.entries.length) },
                  (_, index) => (
                    <div className="wb-stack" key={index}>
                      {group.entries
                        .filter(
                          (_, position) =>
                            position %
                              Math.min(props.view === "split" ? 2 : 3, group.entries.length) ===
                            index,
                        )
                        .map(renderEntry)}
                    </div>
                  ),
                )}
              </div>
            ) : props.view === "grid" ? (
              <VisualGrid cards={group.entries.map(renderEntry)} />
            ) : (
              <div className="wb-group-entries">{group.entries.map(renderEntry)}</div>
            )}
          </details>
        ))
      )}
    </div>
  );
}
