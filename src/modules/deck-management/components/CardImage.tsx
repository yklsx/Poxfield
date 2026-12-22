"use client";
/* eslint-disable @next/next/no-img-element -- Card images remain direct Scryfall links. */
import { useState } from "react";
import type { ResolvedCard } from "@/modules/deck-management/deck-card-contracts";

export function CardImage({
  card,
  name,
  large = false,
}: {
  card?: ResolvedCard;
  name: string;
  large?: boolean;
}) {
  const src = card?.image_png ?? card?.image_normal;
  return <CardImageAsset key={src ?? "missing"} src={src} name={name} large={large} />;
}
function CardImageAsset({
  src,
  name,
  large,
}: {
  src?: string | null;
  name: string;
  large: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  return src && !failed ? (
    <div className="wb-card-image">
      <img
        src={src}
        alt={name}
        width={244}
        height={340}
        loading={large ? "eager" : "lazy"}
        decoding="async"
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
      />
      {!loaded && <span className="wb-card-image-loading">Loading card image…</span>}
    </div>
  ) : (
    <div className="wb-image-empty">
      <strong>{name}</strong>
      <span>{failed ? "Card image failed to load" : "No card image available"}</span>
    </div>
  );
}
