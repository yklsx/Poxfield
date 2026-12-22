import { normalizeName, parseDeckText, type Deck, type DeckEntry } from "@/lib/deck";
import type { ResolutionMap, ResolvedCard } from "@/modules/deck-management/deck-cards";
import { cardForEntry, resolutionIdentity } from "@/modules/deck-management/card-resolution-cache";
import { commanderEligible } from "@/modules/deck-management/deck-construction";
import {
  matchesCardQuery,
  parseCardQuery,
  cardSubtypes,
} from "@/modules/data-foundation/card-query";
import {
  selectEntryPrinting,
  type PrintingOption,
} from "@/modules/data-foundation/printing-selection";

export const DECK_ZONES = [
  "commanders",
  "mainboard",
  "sideboard",
  "maybeboard",
  "companions",
] as const;
export type DeckZone = (typeof DECK_ZONES)[number];
export type DeckView = "text" | "condensed" | "grid" | "stacks" | "split" | "spoiler";
export type DeckGrouping =
  "type" | "mana" | "color" | "identity" | "subtype" | "tag" | "type-tag" | "set" | "none";
export type DeckSorting = "name" | "mana" | "color";
export const ZONE_LABELS: Record<DeckZone, string> = {
  commanders: "Commander",
  mainboard: "Main Deck",
  sideboard: "Sideboard",
  maybeboard: "Considering",
  companions: "Companion",
};
export const TYPE_ORDER = [
  "Creature",
  "Planeswalker",
  "Battle",
  "Sorcery",
  "Instant",
  "Artifact",
  "Enchantment",
  "Land",
  "Other",
  "Unresolved",
];
const HEADERS: Record<string, DeckZone> = {
  commander: "commanders",
  commanders: "commanders",
  指挥官: "commanders",
  deck: "mainboard",
  main: "mainboard",
  mainboard: "mainboard",
  maindeck: "mainboard",
  "main deck": "mainboard",
  主牌: "mainboard",
  主牌库: "mainboard",
  sideboard: "sideboard",
  side: "sideboard",
  sb: "sideboard",
  备牌: "sideboard",
  considering: "maybeboard",
  maybeboard: "maybeboard",
  maybe: "maybeboard",
  备选: "maybeboard",
  companion: "companions",
  companions: "companions",
  行侣: "companions",
};
export type TextIssue = { line: number; text: string };

/** UI draft import preserves all five zones; workflow ingestion remains a separate strict boundary. */
export function parseWorkbenchText(text: string) {
  const zones: Record<DeckZone, DeckEntry[]> = {
    commanders: [],
    mainboard: [],
    sideboard: [],
    maybeboard: [],
    companions: [],
  };
  const issues: TextIssue[] = [];
  let zone: DeckZone = "mainboard";
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith("//") || line.startsWith("#")) return;
    const header = line
      .replace(/^\[|\]$/g, "")
      .replace(/[:：]\s*$/, "")
      .replace(/\s*\(\d+\)$/, "")
      .trim()
      .toLowerCase();
    if (HEADERS[header]) {
      zone = HEADERS[header];
      return;
    }
    const parsed = parseDeckText(line);
    const entry = [
      ...parsed.commanders,
      ...parsed.mainboard,
      ...parsed.sideboard,
      ...parsed.maybeboard,
    ][0];
    if (!entry || parsed.unparsed.length) {
      issues.push({ line: index + 1, text: raw });
      return;
    }
    const printing = line.match(
      /\(([A-Za-z0-9]{2,10})\)(?:\s+(?!\*)([A-Za-z0-9★†-]+))?(?:\s+\*[A-Za-z]+\*)*\s*$/,
    );
    if (printing) {
      entry.setCode = printing[1].toLowerCase();
      if (printing[2]) entry.collectorNumber = printing[2];
      if (/\*F\*/i.test(line)) entry.foil = true;
    }
    const target = parsed.commanders.length
      ? "commanders"
      : /^sb:/i.test(line)
        ? "sideboard"
        : zone;
    const existing = zones[target].find(
      (value) => resolutionIdentity(value) === resolutionIdentity(entry),
    );
    if (existing) existing.quantity += entry.quantity;
    else zones[target].push(entry);
  });
  return { zones, issues };
}

export function serializeDeck(deck: Deck): string {
  return DECK_ZONES.map(
    (zone) => `${ZONE_LABELS[zone]}\n${(deck[zone] ?? []).map(serializeEntry).join("\n")}`,
  ).join("\n\n");
}
export function serializeEntry(entry: DeckEntry): string {
  return `${entry.quantity} ${entry.name}${entry.setCode ? ` (${entry.setCode.toUpperCase()})${entry.collectorNumber ? ` ${entry.collectorNumber}` : ""}` : ""}${entry.foil ? " *F*" : ""}`;
}
export function matchesEntry(entry: DeckEntry, key: string): boolean {
  return key.includes("|")
    ? resolutionIdentity(entry) === key
    : normalizeName(entry.name) === normalizeName(key);
}

export function applyZoneText(deck: Deck, zone: DeckZone, text: string): Deck {
  const parsed = parseWorkbenchText(`${ZONE_LABELS[zone]}\n${text}`);
  if (parsed.issues.length)
    throw new Error(
      parsed.issues
        .map((issue) => `Line ${issue.line - 1} could not be parsed: ${issue.text}`)
        .join("；"),
    );
  if (DECK_ZONES.some((other) => other !== zone && parsed.zones[other].length))
    throw new Error(
      "Edit only this section here. Switch sections to enter cards for a different zone.",
    );
  const previous = deck[zone] ?? [];
  return {
    ...deck,
    [zone]: parsed.zones[zone].map((entry) => {
      const sameName = previous.filter(
        (old) => normalizeName(old.name) === normalizeName(entry.name),
      );
      const samePrinting = previous.filter(
        (old) =>
          resolutionIdentity({ ...old, printingId: undefined, printingSource: undefined }) ===
          resolutionIdentity(entry),
      );
      if (samePrinting.length > 1)
        throw new Error(
          `Multiple exact printings of ${entry.name} share this set and collector number. Edit their quantities in the card menu.`,
        );
      const old =
        previous.find((old) => resolutionIdentity(old) === resolutionIdentity(entry)) ??
        samePrinting[0] ??
        (!entry.setCode && sameName.length === 1 ? sameName[0] : undefined);
      return { ...old, ...entry };
    }),
  };
}

export function moveEntry(deck: Deck, from: DeckZone, to: DeckZone, name: string): Deck {
  if (from === to) return deck;
  const entry = (deck[from] ?? []).find((value) => matchesEntry(value, name));
  if (!entry) return deck;
  const destination = deck[to] ?? [];
  const existing = destination.find(
    (value) => resolutionIdentity(value) === resolutionIdentity(entry),
  );
  return {
    ...deck,
    [from]: (deck[from] ?? []).filter((value) => value !== entry),
    [to]: existing
      ? destination.map((value) =>
          value === existing ? { ...value, quantity: value.quantity + entry.quantity } : value,
        )
      : [...destination, { ...entry }],
  };
}

export function replaceEntryPrinting(
  deck: Deck,
  zone: DeckZone,
  key: string,
  oracleId: string,
  printing: PrintingOption,
): Deck {
  const entries = deck[zone] ?? [],
    old = entries.find((entry) => matchesEntry(entry, key));
  if (!old) throw new Error("The selected card is no longer in this section.");
  const next = selectEntryPrinting(old, oracleId, printing);
  const existing = entries.find(
    (entry) => entry !== old && resolutionIdentity(entry) === resolutionIdentity(next),
  );
  if (existing && !!existing.foil !== !!next.foil)
    throw new Error(
      "This printing already has a different finish. Keep separate finishes by choosing another printing.",
    );
  return {
    ...deck,
    [zone]: existing
      ? entries
          .filter((entry) => entry !== old)
          .map((entry) =>
            entry === existing
              ? {
                  ...existing,
                  quantity: existing.quantity + next.quantity,
                  categories: [
                    ...new Set([...(existing.categories ?? []), ...(next.categories ?? [])]),
                  ],
                }
              : entry,
          )
      : entries.map((entry) => (entry === old ? next : entry)),
  };
}

/** Editor eligibility includes printed-power Vehicles/Spacecraft; the workflow keeps its own policy version. */
export function canLeadDeck(
  card: Pick<ResolvedCard, "legal_commander" | "type_line" | "oracle_text"> & {
    power?: string | null;
    toughness?: string | null;
  },
): boolean {
  return (
    card.legal_commander &&
    commanderEligible({ ...card, power: card.power ?? null, toughness: card.toughness ?? null })
  );
}

export function cardType(card?: Pick<ResolvedCard, "type_line">): string {
  if (!card) return "Unresolved";
  const front = card.type_line.split("//")[0];
  return (
    [
      "Creature",
      "Planeswalker",
      "Battle",
      "Land",
      "Artifact",
      "Enchantment",
      "Instant",
      "Sorcery",
    ].find((type) => new RegExp(`\\b${type}\\b`, "i").test(front)) ?? "Other"
  );
}

export function groupEntries(
  entries: DeckEntry[],
  map: ResolutionMap,
  options: { group: DeckGrouping; sort: DeckSorting; query: string },
) {
  const groups = new Map<string, DeckEntry[]>();
  const query = parseCardQuery(options.query);
  entries
    .filter((entry) => matchesCardQuery(query, cardForEntry(map, entry) ?? { name: entry.name }))
    .sort((a, b) => {
      const ca = cardForEntry(map, a),
        cb = cardForEntry(map, b);
      if (options.sort === "mana") {
        const diff = (ca?.cmc ?? Infinity) - (cb?.cmc ?? Infinity);
        if (Number.isFinite(diff) && diff) return diff;
      }
      if (options.sort === "color") {
        const diff = (ca?.color_identity.join("") ?? "~").localeCompare(
          cb?.color_identity.join("") ?? "~",
        );
        if (diff) return diff;
      }
      return a.name.localeCompare(b.name);
    })
    .forEach((entry) => {
      const card = cardForEntry(map, entry);
      const type = cardType(card);
      let label: string;
      switch (options.group) {
        case "mana":
          label = card ? `Mana Value ${card.cmc}` : "Unresolved";
          break;
        case "color":
          label = card ? card.colors.join(" / ") || "Colorless" : "Unresolved";
          break;
        case "identity":
          label = card ? card.color_identity.join(" / ") || "Colorless" : "Unresolved";
          break;
        case "subtype":
          label = "";
          break;
        case "tag":
          label = entry.categories?.join(" / ") || "Untagged";
          break;
        case "type-tag":
          label = `${type} · ${entry.categories?.join(" / ") || "Untagged"}`;
          break;
        case "set":
          label =
            card?.printing?.setCode.toUpperCase() || entry.setCode?.toUpperCase() || "Unknown Set";
          break;
        case "none":
          label = "Cards";
          break;
        default:
          label = type;
      }
      const subtypes = cardSubtypes(card?.type_line ?? "");
      const labels =
        options.group === "subtype" ? (subtypes.length ? subtypes : ["No Subtype"]) : [label];
      for (const groupLabel of labels)
        groups.set(groupLabel, [...(groups.get(groupLabel) ?? []), entry]);
    });
  return [...groups]
    .sort(([a], [b]) => {
      if (options.group === "type") return TYPE_ORDER.indexOf(a) - TYPE_ORDER.indexOf(b);
      if (options.group === "mana")
        return Number(a.replace("Mana Value ", "")) - Number(b.replace("Mana Value ", ""));
      return a.localeCompare(b);
    })
    .map(([label, values]) => ({
      label,
      entries: values,
      quantity: values.reduce((sum, entry) => sum + entry.quantity, 0),
    }));
}
