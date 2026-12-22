/* eslint-disable @next/next/no-img-element -- Scryfall symbols remain direct external links. */
import React from "react";
import catalog from "@/lib/mana-symbol-catalog.json";
const symbols: Record<string, { url: string; name: string }> = catalog.symbols;
export function ManaSymbol({ symbol }: { symbol: string }) {
  const value = symbols[symbol];
  return value ? (
    <img
      className="mana-symbol"
      src={value.url}
      alt={value.name}
      title={`${symbol} — ${value.name}`}
      width={16}
      height={16}
      loading="lazy"
    />
  ) : (
    <span>{symbol}</span>
  );
}
export function ManaText({ text }: { text: string | null | undefined }) {
  return (
    <>
      {(text ?? "")
        .split(/(\{[^{}]+\})/g)
        .map((part, index) =>
          part.startsWith("{") && part.endsWith("}") ? (
            <ManaSymbol key={index} symbol={part} />
          ) : (
            part
          ),
        )}
    </>
  );
}
const paths = {
  check: "m5 12 4 4L19 6",
  cross: "m6 6 12 12M6 18 18 6",
  clock: "M12 8v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
  save: "M5 3h12l4 4v14H3V3h2m2 0v6h10V3M7 21v-8h10v8",
  stats: "M4 20V10m8 10V4m8 16v-7",
  cards: "m5 2 14 3-4 17-14-3L5 2m3 0 12 1 3 17-5 1",
  info: "M12 11v6m0-10v1M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
};
export function Icon({ name }: { name: keyof typeof paths | "flip" }) {
  return (
    <svg
      className="wb-icon"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={name === "flip" ? "M4 8h15l-4-4m4 12H4l4 4M4 8v5m15 3v-5" : paths[name]} />
    </svg>
  );
}
