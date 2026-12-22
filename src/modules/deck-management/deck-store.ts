"use client";

/**
 * Local-first deck storage on IndexedDB via idb-keyval.
 * The key set "pox/decks" holds the full deck list; each mutation rewrites it.
 * Deck payloads stay small (<100KB), so this is fine for MVP scale (dozens of decks).
 */
import { get, update } from "idb-keyval";
import type { Deck, DeckEntry } from "@/lib/deck";
import { importZonesSchema } from "@/modules/deck-management/import/deck-import-contracts";
import type { ImportZones } from "@/modules/deck-management/import/deck-input";

const DECKS_KEY = "pox/decks";

function normalizeStoredDeck(deck: Deck): Deck {
  return {
    ...deck,
    sideboard: Array.isArray(deck.sideboard) ? deck.sideboard : [],
    maybeboard: Array.isArray(deck.maybeboard) ? deck.maybeboard : [],
    companions: Array.isArray(deck.companions) ? deck.companions : [],
  };
}

export async function listDecks(): Promise<Deck[]> {
  const decks = ((await get<Deck[]>(DECKS_KEY)) ?? []).map(normalizeStoredDeck);
  return decks.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getDeck(id: string): Promise<Deck | undefined> {
  const decks = (await get<Deck[]>(DECKS_KEY)) ?? [];
  const deck = decks.find((d) => d.id === id);
  return deck ? normalizeStoredDeck(deck) : undefined;
}

export async function saveDeck(deck: Deck): Promise<Deck> {
  const updated = { ...normalizeStoredDeck(deck), updatedAt: new Date().toISOString() };
  await update<Deck[]>(DECKS_KEY, (stored = []) => {
    const exists = stored.some((value) => value.id === deck.id);
    return exists
      ? stored.map((value) => (value.id === deck.id ? updated : value))
      : [...stored, updated];
  });
  return updated;
}

export async function deleteDeck(id: string): Promise<void> {
  await update<Deck[]>(DECKS_KEY, (stored = []) => stored.filter((deck) => deck.id !== id));
}

export function newDeckId(): string {
  return `deck-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createEmptyDeck(name: string): Deck {
  const now = new Date().toISOString();
  return {
    id: newDeckId(),
    name,
    createdAt: now,
    updatedAt: now,
    commanders: [],
    mainboard: [],
    sideboard: [],
    maybeboard: [],
    companions: [],
    source: "manual",
  };
}

/** Only a fully parsed import can cross the local-save boundary. Draft legality is checked later. */
export function createImportedDeck(
  input: {
    name?: string;
    zones: ImportZones;
    issues?: unknown[];
    warnings?: string[];
    provider?: string;
    url?: string;
    format?: string;
    fetchedAt?: string;
    contentHash?: string;
    sourcePolicyVersion?: string;
    exportProfile?: NonNullable<Deck["importSource"]>["exportProfile"];
  },
  options: { name?: string; source?: string; fileName?: string } = {},
): Deck {
  if (input.issues?.length) throw new Error("Correct every import error before creating the deck.");
  const zones = importZonesSchema.parse(input.zones),
    entries = Object.values(zones).flat();
  if (!entries.length || entries.length > 2000)
    throw new Error("An import must contain 1–2,000 card entries.");
  return {
    ...createEmptyDeck(options.name?.trim() || input.name?.trim() || "Imported deck"),
    ...zones,
    source: options.source ?? input.provider ?? "text",
    importSource: {
      url: input.url,
      format: input.format ?? (input.provider ? "url" : undefined),
      fileName: options.fileName,
      fetchedAt: input.fetchedAt,
      contentHash: input.contentHash,
      sourcePolicyVersion: input.sourcePolicyVersion,
      exportProfile: input.exportProfile,
      warnings: [...(input.warnings ?? [])],
    },
  };
}

export type MoxfieldDeckImport = {
  name: string;
  commanders: DeckEntry[];
  mainboard: DeckEntry[];
  sideboard: DeckEntry[];
  maybeboard: DeckEntry[];
  companions: DeckEntry[];
};

export function createMoxfieldDeck(input: MoxfieldDeckImport): Deck {
  return {
    ...createEmptyDeck(input.name),
    commanders: input.commanders,
    mainboard: input.mainboard,
    sideboard: input.sideboard,
    maybeboard: input.maybeboard,
    companions: input.companions,
    source: "moxfield",
  };
}
