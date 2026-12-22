"use client";
import { useState } from "react";
import type { ResolvedCard } from "@/modules/deck-management/deck-card-contracts";
import { ManaText } from "@/modules/data-foundation/components/ManaSymbols";
import { CardImage } from "@/modules/deck-management/components/CardImage";
import { cardAtFace, hasReversibleFaces } from "@/modules/data-foundation/card-faces";
import CardFlipButton from "@/modules/deck-management/components/CardFlipButton";
import { isGameChangerName } from "@/lib/game-changers";
import GameChangerBadge from "@/modules/deck-management/components/GameChangerBadge";

export function CardFaceDetails({
  card,
  name,
  faceIndex = 0,
  showImage = true,
}: {
  card?: ResolvedCard;
  name: string;
  faceIndex?: number;
  showImage?: boolean;
}) {
  const face = card?.faces?.[faceIndex];
  const display = face ?? card;
  // Split and adventure faces share the printing's image; reversible faces supply their own.
  const imageCard = cardAtFace(card, faceIndex);
  const sourceResolution = card?.printingResolution;
  const sourceMessage =
    sourceResolution?.rule === "exact-set-alias"
      ? "Set alias PLIST → PLST; collector number matched exactly."
      : sourceResolution?.rule === "latest-english-oracle-in-set"
        ? "Collector number not matched; latest released English printing in The List selected."
        : "Collector number not matched; unique English printing in The List selected.";
  const latestLabel =
    sourceResolution?.rule === "latest-english-oracle-in-set"
      ? "Latest released English printing in The List"
      : card?.printingSelection?.policyVersion === "latest-released-english-paper@1"
        ? "Latest released English paper printing"
        : "Latest released English printing";
  return (
    <>
      {showImage && <CardImage card={imageCard} name={display?.name ?? name} large />}
      <h2>{display?.name ?? name}</h2>
      {card && isGameChangerName(card.name) && (
        <p>
          <GameChangerBadge /> Official Game Changer
        </p>
      )}
      <p>
        <ManaText text={display?.mana_cost} />
      </p>
      <p>{display?.type_line}</p>
      {card?.printing && (
        <p className="wb-printing-label">
          {card.printing.setName} ({card.printing.setCode.toUpperCase()}) · #
          {card.printing.collectorNumber} · {card.printing.lang?.toUpperCase() ?? "EN"}
        </p>
      )}
      {card?.printingSelection && (
        <p className="wb-caption">
          {latestLabel} · released {card.printingSelection.releasedAt} · snapshot{" "}
          {card.printingSelection.asOfDate}
        </p>
      )}
      {card?.printingResolution && (
        <p className="wb-caption">
          Source {card.printingResolution.sourceSet.toUpperCase()} #
          {card.printingResolution.sourceCollectorNumber} → {sourceMessage}
        </p>
      )}
      <p className="wb-preview-oracle">
        <ManaText text={display?.oracle_text} />
      </p>
      {display?.power != null && display?.toughness != null && (
        <p>
          Power / Toughness: {display.power} / {display.toughness}
        </p>
      )}
      {display?.loyalty != null && <p>Loyalty: {display.loyalty}</p>}
    </>
  );
}
export default function CardPreview({
  card,
  name,
  faceIndex: selectedFace,
  onFaceChange,
}: {
  card?: ResolvedCard;
  name: string;
  faceIndex?: number;
  onFaceChange?: (index: number) => void;
}) {
  const [localFace, setLocalFace] = useState(0);
  const faceIndex = selectedFace ?? localFace;
  const face = cardAtFace(card, faceIndex);
  return (
    <>
      <div className="wb-preview-image">
        <CardImage card={face} name={face?.name ?? name} large />
        {hasReversibleFaces(card) && (
          <CardFlipButton
            name={card?.name ?? name}
            faceIndex={faceIndex}
            onClick={() => {
              const next = faceIndex ? 0 : 1;
              setLocalFace(next);
              onFaceChange?.(next);
            }}
          />
        )}
      </div>
      {card && (
        <div className="wb-preview-details">
          <CardFaceDetails card={card} name={name} faceIndex={faceIndex} showImage={false} />
        </div>
      )}
    </>
  );
}
