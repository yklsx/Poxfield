"use client";

import { useEffect, useRef, useState } from "react";
import { ManaText } from "@/modules/data-foundation/components/ManaSymbols";

type Card = {
  oracle_id: string;
  name: string;
  mana_cost: string | null;
  cmc: number;
  type_line: string | null;
  image_small: string | null;
  edhrec_rank: number | null;
  price_usd: string | null;
};

export default function CardSearch() {
  const [query, setQuery] = useState("");
  const [cards, setCards] = useState<Card[]>([]);
  const [durationMs, setDurationMs] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const trimmed = query.trim();
  const searchActive = trimmed.length >= 2;
  const visibleCards = searchActive ? cards : [];
  const visibleDuration = searchActive ? durationMs : null;

  useEffect(() => {
    if (!searchActive) return;
    const timer = setTimeout(async () => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      try {
        const res = await fetch(`/api/cards/search?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        const data = (await res.json()) as {
          cards: Card[];
          durationMs: number;
        };
        setCards(data.cards);
        setDurationMs(data.durationMs);
      } catch (err) {
        if ((err as Error).name !== "AbortError") throw err;
      } finally {
        setLoading(false);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [searchActive, trimmed]);

  return (
    <div className="space-y-6">
      <div className="relative">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search cards by name… (e.g. Lightning Bolt)"
          className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-3 text-zinc-100 placeholder-zinc-500 focus:border-amber-500 focus:outline-none"
          autoFocus
        />
        {loading && (
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-zinc-500">…</span>
        )}
      </div>

      {visibleDuration !== null && (
        <p className="text-sm text-zinc-500">
          {visibleCards.length} result{visibleCards.length === 1 ? "" : "s"} · {visibleDuration}ms
        </p>
      )}

      <ul className="divide-y divide-zinc-800">
        {visibleCards.map((card) => (
          <li key={card.oracle_id} className="flex items-center gap-4 py-3">
            {card.image_small ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={card.image_small}
                alt={card.name}
                className="h-16 w-16 rounded-md object-cover object-left-top"
                loading="lazy"
              />
            ) : (
              <div className="h-16 w-16 rounded-md bg-zinc-800" />
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium text-zinc-100">{card.name}</p>
              <p className="truncate text-sm text-zinc-400">
                {card.type_line} · MV {card.cmc}
                {card.mana_cost ? (
                  <>
                    {" "}
                    · <ManaText text={card.mana_cost} />
                  </>
                ) : (
                  ""
                )}
              </p>
            </div>
            <div className="text-right text-sm text-zinc-500">
              {card.edhrec_rank !== null && <p>EDHREC #{card.edhrec_rank}</p>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
