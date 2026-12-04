import { normalizeName, parseDeckText, type DeckEntry } from "@/lib/deck";
import type { DeckCorpusSplit } from "@/lib/deck-corpus";

export type PrivateDeckBundleSpec = {
  id: string;
  name: string;
  commanderNames: string[];
  split: DeckCorpusSplit;
  tags: string[];
};

export type ConvertedPrivateDeck = PrivateDeckBundleSpec & {
  text: string;
  commanderCount: number;
  totalCardCount: number;
  sideboardCount: number;
  maybeboardCount: number;
};

function splitBundle(source: string): string[] {
  const segments: string[][] = [];
  let current: string[] | null = null;

  for (const line of source.split(/\r?\n/)) {
    if (/^—{8,}\s*$/.test(line)) {
      if (current) segments.push(current);
      current = [];
      continue;
    }
    if (current) current.push(line);
  }
  if (current) segments.push(current);

  return segments.map((lines) => lines.join("\n").trim()).filter(Boolean);
}

type ParsedDeckZones = {
  mainboard: DeckEntry[];
  sideboard: DeckEntry[];
  maybeboard: DeckEntry[];
};

function parseSegment(segment: string): ParsedDeckZones {
  const normalizedSource = segment
    .split(/\r?\n/)
    .filter((rawLine) => {
      const line = rawLine.trim();
      return line === "" || /^SIDEBOARD\s*[:：]?$/i.test(line) || /^\d{1,3}\s/.test(line);
    })
    .join("\n");
  const parsed = parseDeckText(normalizedSource);
  if (parsed.unparsed.length > 0 || parsed.commanders.length > 0) {
    throw new Error(`Private deck segment could not be normalized: ${parsed.unparsed.join(" | ")}`);
  }
  return {
    mainboard: parsed.mainboard,
    sideboard: parsed.sideboard,
    maybeboard: parsed.maybeboard,
  };
}

function removeEntry(entries: DeckEntry[], normalizedName: string): { entries: DeckEntry[]; found: boolean } {
  const match = entries.find((entry) => normalizeName(entry.name) === normalizedName);
  if (!match) return { entries, found: false };
  return {
    found: true,
    entries: entries.flatMap((entry) => {
      if (normalizeName(entry.name) !== normalizedName) return [entry];
      return entry.quantity > 1 ? [{ ...entry, quantity: entry.quantity - 1 }] : [];
    }),
  };
}

function removeCommander(zones: ParsedDeckZones, commanderName: string, id: string): ParsedDeckZones {
  const normalizedCommander = normalizeName(commanderName);
  for (const zone of ["mainboard", "sideboard", "maybeboard"] as const) {
    const removed = removeEntry(zones[zone], normalizedCommander);
    if (removed.found) return { ...zones, [zone]: removed.entries };
  }
  throw new Error(`Declared commander was not found in ${id}: ${commanderName}`);
}

function formatDeck(commanders: string[], zones: ParsedDeckZones): string {
  return [
    "Commander",
    ...commanders.map((name) => `1 ${name}`),
    "",
    "Deck",
    ...zones.mainboard.map((entry) => `${entry.quantity} ${entry.name}`),
    ...(zones.sideboard.length > 0
      ? ["", "Sideboard", ...zones.sideboard.map((entry) => `${entry.quantity} ${entry.name}`)]
      : []),
    ...(zones.maybeboard.length > 0
      ? ["", "Maybeboard", ...zones.maybeboard.map((entry) => `${entry.quantity} ${entry.name}`)]
      : []),
    "",
  ].join("\n");
}

export function convertPrivateDeckBundle(
  source: string,
  specs: PrivateDeckBundleSpec[]
): ConvertedPrivateDeck[] {
  const segments = splitBundle(source);
  if (segments.length !== specs.length) {
    throw new Error(`Expected ${specs.length} private deck segment(s), received ${segments.length}`);
  }

  return segments.map((segment, index) => {
    const spec = specs[index];
    if (spec.commanderNames.length < 1 || spec.commanderNames.length > 2) {
      throw new Error(`${spec.id} must declare one or two commanders`);
    }
    let zones = parseSegment(segment);
    for (const commanderName of spec.commanderNames) {
      zones = removeCommander(zones, commanderName, spec.id);
    }
    const totalCardCount = spec.commanderNames.length
      + zones.mainboard.reduce((total, entry) => total + entry.quantity, 0);
    if (totalCardCount !== 100) {
      throw new Error(`${spec.id} must contain exactly 100 cards, received ${totalCardCount}`);
    }

    return {
      ...spec,
      text: formatDeck(spec.commanderNames, zones),
      commanderCount: spec.commanderNames.length,
      totalCardCount,
      sideboardCount: zones.sideboard.reduce((total, entry) => total + entry.quantity, 0),
      maybeboardCount: zones.maybeboard.reduce((total, entry) => total + entry.quantity, 0),
    };
  });
}
