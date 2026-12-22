"use client";

import { useEffect, useMemo, useState } from "react";
import type { DeckEntry } from "@/lib/deck";
import { normalizeName } from "@/lib/deck";
import {
  resolutionResponseSchema,
  type ResolvedCard,
} from "@/modules/deck-management/deck-card-contracts";
import {
  CardResolutionCache,
  resolutionIdentity,
} from "@/modules/deck-management/card-resolution-cache";
export type { ResolvedCard } from "@/modules/deck-management/deck-card-contracts";

export type ResolutionMap = Record<string, ResolvedCard>;

/** Resolve deck entries against the card DB in one batch call. */
export async function resolveEntries(
  entries: DeckEntry[],
): Promise<{ map: ResolutionMap; missing: string[]; dataVersion?: string }> {
  const uniqueEntries = [
    ...new Map(entries.map((entry) => [resolutionIdentity(entry), entry])).values(),
  ];
  if (uniqueEntries.length === 0) return { map: {}, missing: [] };

  const map: ResolutionMap = {};
  const missing: string[] = [];
  let dataVersion: string | undefined;
  for (let i = 0; i < uniqueEntries.length; i += 75) {
    const chunk = uniqueEntries.slice(i, i + 75);
    const res = await fetch("/api/decks/resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        names: chunk.map((entry) => entry.name),
        printings: chunk.map(({ name, setCode, collectorNumber, printingId, printingSource }) => ({
          name,
          setCode,
          collectorNumber,
          printingId,
          printingSource,
        })),
      }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      throw new Error(
        typeof body?.error === "string" ? body.error : `Card resolution failed (${res.status}).`,
      );
    }
    const parsed = resolutionResponseSchema.safeParse(await res.json());
    if (
      !parsed.success ||
      parsed.data.schemaVersion !== "DeckCardResolution@3" ||
      !parsed.data.dataVersion ||
      parsed.data.resolved.length !== chunk.length
    )
      throw new Error("Card data is incomplete or has an invalid format. Resolve cards again.");
    const data = parsed.data;
    if (dataVersion && dataVersion !== data.dataVersion)
      throw new Error("Card data version changed during resolution. Resolve cards again.");
    dataVersion = data.dataVersion;
    chunk.forEach((entry, idx) => {
      const name = entry.name;
      const r = data.resolved[idx];
      if (
        r.inputName !== name ||
        r.inputKey !== resolutionIdentity(entry) ||
        (r.found && (!r.card.printing || r.card.dataVersion !== dataVersion))
      )
        throw new Error(
          "The card identity returned does not match the request or has no verified printing.",
        );
      if (r.found) {
        map[resolutionIdentity(entry)] = r.card;
        map[normalizeName(name)] = r.card;
      } else missing.push(name);
    });
  }
  return { map, missing, dataVersion };
}

/** Client hook: resolve a deck's entries once, track loading state. */
export function useResolvedCards(
  commanders: DeckEntry[],
  mainboard: DeckEntry[],
  sideboard: DeckEntry[] = [],
  maybeboard: DeckEntry[] = [],
  companions: DeckEntry[] = [],
) {
  const allEntries = [...commanders, ...mainboard, ...sideboard, ...maybeboard, ...companions];
  const key = [...new Set(allEntries.map(resolutionIdentity))].sort().join("\n");
  const [cache] = useState(() => new CardResolutionCache(resolveEntries));
  const [attempt, setAttempt] = useState(0);
  const [latestVersion, setLatestVersion] = useState<string | null>(null);
  const [versionError, setVersionError] = useState<string | null>(null);
  const requestKey = `${key}#${attempt}`;
  const [result, setResult] = useState<{
    key: string;
    error: string | null;
  }>({ key: "", error: null });

  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      try {
        const response = await fetch("/api/cards/version", { cache: "no-store" });
        if (!response.ok) throw new Error("Unable to check the current card data version.");
        const value = await response.json();
        if (value.schemaVersion !== "CardDataVersion@1" || typeof value.dataVersion !== "string")
          throw new Error("Invalid card data version response.");
        if (!cancelled) {
          setLatestVersion(value.dataVersion);
          setVersionError(null);
        }
      } catch (cause) {
        if (!cancelled)
          setVersionError(
            cause instanceof Error ? cause.message : "Card data version check failed.",
          );
      }
    };
    const visible = () => {
      if (document.visibilityState === "visible") void check();
    };
    void check();
    window.addEventListener("focus", visible);
    document.addEventListener("visibilitychange", visible);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", visible);
      document.removeEventListener("visibilitychange", visible);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    cache
      .resolve(allEntries)
      .then(() => {
        if (cancelled) return;
        setResult({ key: requestKey, error: null });
      })
      .catch((cause: unknown) => {
        if (!cancelled)
          setResult({
            key: requestKey,
            error:
              cause instanceof Error
                ? cause.message
                : "Card resolution failed. Resolve cards again.",
          });
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);

  // The identity key deliberately excludes quantities and zones; result changes after loading.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const snapshot = useMemo(() => cache.read(allEntries), [cache, requestKey, result]);
  return {
    map: snapshot.map,
    missing: snapshot.missing,
    loading: !snapshot.complete && !(result.key === requestKey && result.error),
    error: result.key === requestKey ? result.error : null,
    dataStale: !!(latestVersion && cache.dataVersion && latestVersion !== cache.dataVersion),
    versionError,
    reload: () => {
      cache.reset();
      setAttempt((value) => value + 1);
    },
  };
}
