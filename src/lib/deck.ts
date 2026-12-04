/**
 * Deck domain types + text import parsing + basic statistics.
 * All functions here are pure and framework-free (Tier 0 foundation for P2/P3).
 */

export type DeckEntry = {
  /** Card name as written on import; resolution against the DB happens later. */
  name: string;
  quantity: number;
  /** Optional source printing metadata; semantic resolution still uses the card name. */
  setCode?: string | null;
  collectorNumber?: string | null;
  printingId?: string;
  printingSource?: { profileId: string; profileVersion: string };
  foil?: boolean;
  categories?: string[];
};

export type Deck = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  /** Commander card names (usually 1, up to 2 for partners). */
  commanders: DeckEntry[];
  mainboard: DeckEntry[];
  sideboard: DeckEntry[];
  maybeboard: DeckEntry[];
  /** Optional for backward compatibility with decks saved before companion import support. */
  companions?: DeckEntry[];
  /** Input method or explicitly selected deck provider. */
  source: string;
  importSource?: {url?:string;format?:string;fileName?:string;fetchedAt?:string;contentHash?:string;sourcePolicyVersion?:string;exportProfile?:import("./import/deck-export-profiles").ExportProfileSelection;warnings:string[]};
};

export type ParsedImport = {
  commanders: DeckEntry[];
  mainboard: DeckEntry[];
  sideboard: DeckEntry[];
  maybeboard: DeckEntry[];
  /** Names we could not attribute a quantity to; surfaced to the user. */
  unparsed: string[];
};

type Section = "commander" | "mainboard" | "sideboard" | "maybeboard";

const SECTION_HEADERS: Record<string, Section> = {
  commander: "commander",
  commanders: "commander",
  deck: "mainboard",
  mainboard: "mainboard",
  main: "mainboard",
  maindeck: "mainboard",
  sideboard: "sideboard",
  side: "sideboard",
  sideboard1: "sideboard",
  sb: "sideboard",
  maybeboard: "maybeboard",
  maybe: "maybeboard",
  // Chinese headers, common when pasting from Chinese deck sites.
  指挥官: "commander",
  主牌: "mainboard",
  主牌库: "mainboard",
  备牌: "sideboard",
};

/** Strip set codes, collector numbers and print annotations from a card name. */
export function cleanCardName(raw: string): string {
  let name = raw.trim();
  // Trailing annotations, applied repeatedly: "MH1-208" / "SCG-79" collector
  // numbers, explicit "#43", "(C18) 43", "[2ED] 43", set codes and print
  // markers. A bare number is preserved because it may be part of the card name.
  for (let i = 0; i < 8; i++) {
    const next = name
      .replace(/\s+\([A-Z0-9]{2,10}\)\s+#?[A-Za-z0-9-]{1,16}$/, "")
      .replace(/\s+\[[A-Z0-9]{2,10}\]\s+#?[A-Za-z0-9-]{1,16}$/, "")
      .replace(/\s+[A-Z0-9]{2,12}-\d{1,4}$/, "")
      .replace(/\s+#\d{1,4}$/, "")
      .replace(/\s*\([^()]{1,10}\)\s*$/, "")
      .replace(/\s*\[[^\[\]]{1,10}\]\s*$/, "")
      .replace(/\s*\*[A-Za-z0-9]{1,4}\*\s*$/, "");
    if (next === name) break;
    name = next.trim();
  }
  return name.replace(/\s*\/{1,2}\s*/g, " // ");
}

const COMMANDER_TAG = /\*\s*(C|CMDR|Commander)\s*\*/i;

/**
 * Parse a pasted deck list (Moxfield / Archidekt / generic "N Name" formats).
 *
 * Supported per line:
 *   1 Sol Ring / 1x Sol Ring / 2 Sol Ring (2ED) *F* / Sol Ring x2
 *   [Commander] or *C* marker forces the card into the commander section
 *   "SB:" prefix → sideboard; section headers switch the active section
 */
export function parseDeckText(text: string): ParsedImport {
  const result: ParsedImport = {
    commanders: [],
    mainboard: [],
    sideboard: [],
    maybeboard: [],
    unparsed: [],
  };
  const byName = new Map<string, DeckEntry>();
  let section: Section = "mainboard";

  const push = (section: Section, name: string, quantity: number) => {
    const key = `${section}:${name.toLowerCase()}`;
    const existing = byName.get(key);
    if (existing) {
      existing.quantity += quantity;
    } else {
      const entry: DeckEntry = { name, quantity };
      byName.set(key, entry);
      if (section === "commander") result.commanders.push(entry);
      else if (section === "mainboard") result.mainboard.push(entry);
      else if (section === "sideboard") result.sideboard.push(entry);
      else result.maybeboard.push(entry);
    }
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("//") || line.startsWith("#")) continue;

    const header = line
      .replace(/^\[|\]$/g, "")
      .replace(/[:：]\s*$/, "")
      .replace(/\s*\(\d+\)\s*$/, "")
      .trim();
    if (SECTION_HEADERS[header.toLowerCase()]) {
      section = SECTION_HEADERS[header.toLowerCase()];
      continue;
    }

    const forcedCommander = COMMANDER_TAG.test(line);
    let working = line.replace(COMMANDER_TAG, "").trim();
    if (/^sb:/i.test(working)) {
      section = "sideboard";
      working = working.replace(/^sb:/i, "").trim();
    }

    let quantity = 0;
    let name = "";

    // Pattern 1: "1 Name" / "1x Name" / "1 Name (SET)"
    const m1 = working.match(/^(\d{1,3})\s*[xX]?\s*[:.]?\s+(.+)$/);
    // Pattern 2: "Name x2" / "Name x 2"
    const m2 = m1 ? null : working.match(/^(.+?)\s+[xX]\s*(\d{1,3})$/);

    if (m1) {
      quantity = Number(m1[1]);
      name = m1[2];
    } else if (m2) {
      quantity = Number(m2[2]);
      name = m2[1];
    } else {
      result.unparsed.push(line);
      continue;
    }

    name = cleanCardName(name);
    if (!name || quantity < 1) {
      result.unparsed.push(line);
      continue;
    }
    push(forcedCommander ? "commander" : section, name, quantity);
  }

  return result;
}

/* ------------------------------------------------------------------ */
/* Statistics (Tier 0 foundation)                                      */
/* ------------------------------------------------------------------ */

export type ResolvedCard = {
  name: string;
  quantity: number;
  cmc: number;
  colors: string[];
  color_identity: string[];
  type_line: string;
  mana_cost: string | null;
};

export type DeckStats = {
  totalCards: number;
  uniqueCards: number;
  landCount: number;
  creatureCount: number;
  colorCounts: Record<string, number>; // W U B R G C identity histogram over all cards
  manaCurve: { cmc: number; count: number }[]; // nonland, 0..6+
  typeCounts: Record<string, number>;
  avgCmc: number | null; // nonland, null when no nonland cards
};

function primaryType(typeLine: string): string {
  const t = typeLine.split("//")[0].toLowerCase();
  if (t.includes("creature")) return "Creature";
  if (t.includes("planeswalker")) return "Planeswalker";
  if (t.includes("battle")) return "Battle";
  if (t.includes("land")) return "Land";
  if (t.includes("artifact")) return "Artifact";
  if (t.includes("enchantment")) return "Enchantment";
  if (t.includes("instant")) return "Instant";
  if (t.includes("sorcery")) return "Sorcery";
  return "Other";
}

export function computeDeckStats(
  commanders: ResolvedCard[],
  mainboard: ResolvedCard[]
): DeckStats {
  const all = [...commanders, ...mainboard];
  const colorCounts: Record<string, number> = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
  const typeCounts: Record<string, number> = {};
  const curveBins = new Map<number, number>();
  let totalCards = 0;
  let nonlandCount = 0;
  let cmcSum = 0;

  for (const card of all) {
    totalCards += card.quantity;
    const type = primaryType(card.type_line);
    typeCounts[type] = (typeCounts[type] ?? 0) + card.quantity;

    const identity = card.color_identity.length > 0 ? card.color_identity : ["C"];
    for (const c of identity) {
      colorCounts[c] = (colorCounts[c] ?? 0) + card.quantity;
    }

    if (type !== "Land") {
      nonlandCount += card.quantity;
      cmcSum += card.cmc * card.quantity;
      const bin = Math.min(6, Math.floor(card.cmc));
      curveBins.set(bin, (curveBins.get(bin) ?? 0) + card.quantity);
    }
  }

  const manaCurve = Array.from({ length: 7 }, (_, cmc) => ({
    cmc,
    count: curveBins.get(cmc) ?? 0,
  }));

  return {
    totalCards,
    uniqueCards: all.length,
    landCount: typeCounts["Land"] ?? 0,
    creatureCount: typeCounts["Creature"] ?? 0,
    colorCounts,
    manaCurve,
    typeCounts,
    avgCmc: nonlandCount > 0 ? Math.round((cmcSum / nonlandCount) * 100) / 100 : null,
  };
}

/** Normalize a user-typed card name for DB lookup (must match fetch script). */
export function normalizeName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/Æ/g, "Ae")
    .toLowerCase()
    .trim();
}

export {
  MANA_COLOR_BITS,
  analyzeManaBase,
  calculateLandReadiness,
  hypergeometricAtLeast,
  parseManaCost,
} from "@/lib/tier0/mana";
export type { ManaAnalysis, ManaCard, ManaColor } from "@/lib/tier0/mana";

/* ------------------------------------------------------------------ */
/* Deck editing                                                        */
/* ------------------------------------------------------------------ */

function addEntry(entries: DeckEntry[], name: string, quantity = 1): DeckEntry[] {
  const normalized = normalizeName(name);
  const existing = entries.find((entry) => normalizeName(entry.name) === normalized);
  if (!existing) return [...entries, { name: name.trim(), quantity }];
  return entries.map((entry) =>
    entry === existing
      ? { ...entry, quantity: entry.quantity + quantity }
      : entry
  );
}

export function addCardToZone(
  deck: Deck,
  zone: "mainboard" | "sideboard" | "maybeboard",
  name: string
): Deck {
  const trimmed = name.trim();
  if (!trimmed) return deck;
  return { ...deck, [zone]: addEntry(deck[zone], trimmed) };
}

export function addMainboardCard(deck: Deck, name: string): Deck {
  return addCardToZone(deck, "mainboard", name);
}

export function moveToCommandZone(deck: Deck, name: string): Deck {
  const normalized = normalizeName(name);
  const entry = deck.mainboard.find((card) => normalizeName(card.name) === normalized);
  if (!entry || deck.commanders.some((card) => normalizeName(card.name) === normalized)) {
    return deck;
  }

  const mainboard = deck.mainboard.flatMap((card) => {
    if (normalizeName(card.name) !== normalized) return [card];
    return card.quantity > 1 ? [{ ...card, quantity: card.quantity - 1 }] : [];
  });

  return {
    ...deck,
    commanders: addEntry(deck.commanders, entry.name),
    mainboard,
  };
}

export function moveToMainboard(deck: Deck, name: string): Deck {
  const normalized = normalizeName(name);
  const entry = deck.commanders.find((card) => normalizeName(card.name) === normalized);
  if (!entry) return deck;

  return {
    ...deck,
    commanders: deck.commanders.filter((card) => normalizeName(card.name) !== normalized),
    mainboard: addEntry(deck.mainboard, entry.name, entry.quantity),
  };
}

export function setEntryQuantity(
  deck: Deck,
  zone: "commanders" | "mainboard" | "sideboard" | "maybeboard",
  name: string,
  quantity: number
): Deck {
  const normalized = normalizeName(name);
  const nextQuantity = Math.max(0, Math.floor(quantity));
  const entries = deck[zone].flatMap((entry) => {
    if (normalizeName(entry.name) !== normalized) return [entry];
    return nextQuantity > 0 ? [{ ...entry, quantity: nextQuantity }] : [];
  });
  return { ...deck, [zone]: entries };
}
