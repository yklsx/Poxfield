import {
  normalizeRulesPunctuation,
  stripQuotedText,
  stripReminderText,
} from "./cr-text-utils";

export type CrMechanicRuleKind =
  | "keyword-ability-702"
  | "keyword-action-701"
  | "ability-word-207.2c";

export type CrMechanicAbilityLineKind =
  | "activated"
  | "triggered"
  | "alternative-cost"
  | "static"
  | "none";

export type CrMechanicEntry = {
  /** Canonical lowercase mechanic identifier (e.g. "cycling", "impending", "channel", "surveil"). */
  id: string;
  /** Official display name (matches Scryfall `cards.keywords` entry when applicable). */
  name: string;
  /** Exact MTG Comprehensive Rules taxonomy classification. */
  ruleKind: CrMechanicRuleKind;
  /** Authoritative CR rule number (e.g. "702.29", "701.42", "207.2c"). */
  ruleNumber: string;
  /** How a standalone line starting with this mechanic classifies in D-10 (`AbilityLineFact.kind`). */
  d10LineKind: CrMechanicAbilityLineKind;
  /** Regex matching a standalone oracle line starting with this mechanic (used by D-10 & extraction). */
  lineStartPattern?: RegExp;
  /** Regex matching a parameterized mana/life cost or value for this mechanic on a line. */
  parameterPattern?: RegExp;
  /** True when the mechanic represents an alternative casting cost or cheap mode relevant to CR 118.9 / Assistant tags. */
  isAlternativeCostMode?: boolean;
  /** True when the mechanic can reduce or pay the spell's own casting cost (CR 601.2f). */
  isSelfCostReduction?: boolean;
  /** True when presence on a land indicates functional non-vanilla utility. */
  isLandUtilityMechanic?: boolean;
};

/**
 * Single declarative registry of MTG static mechanics grouped strictly by CR 702 (keyword abilities),
 * CR 701 (keyword actions), and CR 207.2c (ability words).
 */
export const CR_MECHANICS_REGISTRY: readonly CrMechanicEntry[] = [
  // --- Core Keyword Abilities (CR 702) ---
  {
    id: "cycling",
    name: "Cycling",
    ruleKind: "keyword-ability-702",
    ruleNumber: "702.29",
    d10LineKind: "activated",
    lineStartPattern: /^(?:Basic\s+landcycling|[A-Za-z]*cycling)\b/i,
    parameterPattern:
      /\b(?:basic\s+landcycling|[a-z]*cycling)(?:\s*[—–-]\s*|\s+)((?:\{[^}]+\})+|pay\s+\d+\s+life|0\b)/i,
    isAlternativeCostMode: true,
    isLandUtilityMechanic: true,
  },
  {
    id: "evoke",
    name: "Evoke",
    ruleKind: "keyword-ability-702",
    ruleNumber: "702.74",
    d10LineKind: "alternative-cost",
    lineStartPattern: /^Evoke\b/i,
    parameterPattern:
      /\bevoke(?:\s*[—–-]\s*|\s+)((?:\{[^}]+\})+|(?:exile|discard|sacrifice)\s+[^.\n]+|pay\s+\d+\s+life)/i,
    isAlternativeCostMode: true,
  },
  {
    id: "impending",
    name: "Impending",
    ruleKind: "keyword-ability-702",
    ruleNumber: "702.176",
    d10LineKind: "alternative-cost",
    lineStartPattern: /^Impending\b/i,
    parameterPattern: /\bimpending\s+\d+\s*[—–-]\s*((?:\{[^}]+\})+)/i,
    isAlternativeCostMode: true,
  },
  {
    id: "spree",
    name: "Spree",
    ruleKind: "keyword-ability-702",
    ruleNumber: "702.172",
    d10LineKind: "static",
    lineStartPattern: /^Spree\b/i,
    parameterPattern: /^\s*\+\s*((?:\{[^}]+\})+)\s*[—–-]/im,
  },
  {
    id: "ninjutsu",
    name: "Ninjutsu",
    ruleKind: "keyword-ability-702",
    ruleNumber: "702.49",
    d10LineKind: "activated",
    lineStartPattern: /^(?:Commander\s+)?Ninjutsu\b/i,
    parameterPattern: /\b(?:commander\s+)?ninjutsu\s+((?:\{[^}]+\})+)/i,
    isAlternativeCostMode: true,
  },
  {
    id: "dash",
    name: "Dash",
    ruleKind: "keyword-ability-702",
    ruleNumber: "702.109",
    d10LineKind: "alternative-cost",
    lineStartPattern: /^Dash\b/i,
    parameterPattern: /\bdash\s+((?:\{[^}]+\})+)/i,
    isAlternativeCostMode: true,
  },
  {
    id: "blitz",
    name: "Blitz",
    ruleKind: "keyword-ability-702",
    ruleNumber: "702.152",
    d10LineKind: "alternative-cost",
    lineStartPattern: /^Blitz\b/i,
    parameterPattern: /\bblitz\s+((?:\{[^}]+\})+)/i,
    isAlternativeCostMode: true,
  },
  {
    id: "foretell",
    name: "Foretell",
    ruleKind: "keyword-ability-702",
    ruleNumber: "702.143",
    d10LineKind: "alternative-cost",
    lineStartPattern: /^Foretell\b/i,
    parameterPattern: /\bforetell\s+((?:\{[^}]+\})+)/i,
    isAlternativeCostMode: true,
  },
  {
    id: "plot",
    name: "Plot",
    ruleKind: "keyword-ability-702",
    ruleNumber: "702.170",
    d10LineKind: "alternative-cost",
    lineStartPattern: /^Plot\b/i,
    parameterPattern: /\bplot\s+((?:\{[^}]+\})+)/i,
    isAlternativeCostMode: true,
  },
  {
    id: "suspend",
    name: "Suspend",
    ruleKind: "keyword-ability-702",
    ruleNumber: "702.62",
    d10LineKind: "static",
    lineStartPattern: /^Suspend\b/i,
    parameterPattern: /\bsuspend\s+\d+\s*[—–-]\s*((?:\{[^}]+\})+)/i,
    isAlternativeCostMode: true,
  },
  {
    id: "delve",
    name: "Delve",
    ruleKind: "keyword-ability-702",
    ruleNumber: "702.66",
    d10LineKind: "static",
    lineStartPattern: /^Delve\b/i,
    isAlternativeCostMode: true,
    isSelfCostReduction: true,
  },
  {
    id: "convoke",
    name: "Convoke",
    ruleKind: "keyword-ability-702",
    ruleNumber: "702.51",
    d10LineKind: "static",
    lineStartPattern: /^Convoke\b/i,
    isAlternativeCostMode: true,
    isSelfCostReduction: true,
  },
  {
    id: "affinity",
    name: "Affinity",
    ruleKind: "keyword-ability-702",
    ruleNumber: "702.41",
    d10LineKind: "static",
    lineStartPattern: /^Affinity\b/i,
    parameterPattern: /\baffinity\s+for\s+([a-z\s-]+)/i,
    isSelfCostReduction: true,
  },
  {
    id: "improvise",
    name: "Improvise",
    ruleKind: "keyword-ability-702",
    ruleNumber: "702.126",
    d10LineKind: "static",
    lineStartPattern: /^Improvise\b/i,
    isSelfCostReduction: true,
  },
  {
    id: "undaunted",
    name: "Undaunted",
    ruleKind: "keyword-ability-702",
    ruleNumber: "702.125",
    d10LineKind: "static",
    lineStartPattern: /^Undaunted\b/i,
    isSelfCostReduction: true,
  },
  {
    id: "escape",
    name: "Escape",
    ruleKind: "keyword-ability-702",
    ruleNumber: "702.138",
    d10LineKind: "alternative-cost",
    lineStartPattern: /^Escape\b/i,
    parameterPattern: /\bescape\s*[—–-]\s*((?:\{[^}]+\})+)/i,
    isAlternativeCostMode: true,
  },
  {
    id: "flashback",
    name: "Flashback",
    ruleKind: "keyword-ability-702",
    ruleNumber: "702.34",
    d10LineKind: "alternative-cost",
    lineStartPattern: /^Flashback\b/i,
    parameterPattern: /\bflashback(?:\s*[—–-]\s*|\s+)((?:\{[^}]+\})+)/i,
    isAlternativeCostMode: true,
  },
  {
    id: "unearth",
    name: "Unearth",
    ruleKind: "keyword-ability-702",
    ruleNumber: "702.84",
    d10LineKind: "activated",
    lineStartPattern: /^Unearth\b/i,
    parameterPattern: /\bunearth\s+((?:\{[^}]+\})+)/i,
    isAlternativeCostMode: true,
  },
  {
    id: "prototype",
    name: "Prototype",
    ruleKind: "keyword-ability-702",
    ruleNumber: "702.160",
    d10LineKind: "alternative-cost",
    lineStartPattern: /^Prototype\b/i,
    parameterPattern: /\bprototype\s+((?:\{[^}]+\})+)/i,
    isAlternativeCostMode: true,
  },
  {
    id: "indestructible",
    name: "Indestructible",
    ruleKind: "keyword-ability-702",
    ruleNumber: "702.12",
    d10LineKind: "static",
    isLandUtilityMechanic: true,
  },
  {
    id: "hexproof",
    name: "Hexproof",
    ruleKind: "keyword-ability-702",
    ruleNumber: "702.11",
    d10LineKind: "static",
    isLandUtilityMechanic: true,
  },
  {
    id: "hideaway",
    name: "Hideaway",
    ruleKind: "keyword-ability-702",
    ruleNumber: "702.75",
    d10LineKind: "triggered",
    isLandUtilityMechanic: true,
  },
  // Additional activated keyword abilities (CR 702) used by D-10 & companion checks
  { id: "crew", name: "Crew", ruleKind: "keyword-ability-702", ruleNumber: "702.122", d10LineKind: "activated", lineStartPattern: /^Crew\b/i },
  { id: "equip", name: "Equip", ruleKind: "keyword-ability-702", ruleNumber: "702.6", d10LineKind: "activated", lineStartPattern: /^Equip\b/i },
  { id: "forecast", name: "Forecast", ruleKind: "keyword-ability-702", ruleNumber: "702.57", d10LineKind: "activated", lineStartPattern: /^Forecast\b/i },
  { id: "level-up", name: "Level up", ruleKind: "keyword-ability-702", ruleNumber: "702.87", d10LineKind: "activated", lineStartPattern: /^Level\s+up\b/i },
  { id: "reconfigure", name: "Reconfigure", ruleKind: "keyword-ability-702", ruleNumber: "702.151", d10LineKind: "activated", lineStartPattern: /^Reconfigure\b/i },
  { id: "reinforce", name: "Reinforce", ruleKind: "keyword-ability-702", ruleNumber: "702.77", d10LineKind: "activated", lineStartPattern: /^Reinforce\b/i },
  { id: "scavenge", name: "Scavenge", ruleKind: "keyword-ability-702", ruleNumber: "702.97", d10LineKind: "activated", lineStartPattern: /^Scavenge\b/i },
  { id: "transmute", name: "Transmute", ruleKind: "keyword-ability-702", ruleNumber: "702.53", d10LineKind: "activated", lineStartPattern: /^Transmute\b/i },
  { id: "transfigure", name: "Transfigure", ruleKind: "keyword-ability-702", ruleNumber: "702.71", d10LineKind: "activated", lineStartPattern: /^Transfigure\b/i },
  { id: "encore", name: "Encore", ruleKind: "keyword-ability-702", ruleNumber: "702.141", d10LineKind: "activated", lineStartPattern: /^Encore\b/i },
  { id: "embalm", name: "Embalm", ruleKind: "keyword-ability-702", ruleNumber: "702.128", d10LineKind: "activated", lineStartPattern: /^Embalm\b/i },
  { id: "eternalize", name: "Eternalize", ruleKind: "keyword-ability-702", ruleNumber: "702.129", d10LineKind: "activated", lineStartPattern: /^Eternalize\b/i },
  { id: "outlast", name: "Outlast", ruleKind: "keyword-ability-702", ruleNumber: "702.107", d10LineKind: "activated", lineStartPattern: /^Outlast\b/i },
  { id: "fortify", name: "Fortify", ruleKind: "keyword-ability-702", ruleNumber: "702.67", d10LineKind: "activated", lineStartPattern: /^Fortify\b/i },
  { id: "saddle", name: "Saddle", ruleKind: "keyword-ability-702", ruleNumber: "702.171", d10LineKind: "activated", lineStartPattern: /^Saddle\b/i },
  { id: "station", name: "Station", ruleKind: "keyword-ability-702", ruleNumber: "702.184", d10LineKind: "activated", lineStartPattern: /^Station\b/i },
  { id: "boast", name: "Boast", ruleKind: "keyword-ability-702", ruleNumber: "702.142", d10LineKind: "activated", lineStartPattern: /^Boast\b/i },
  { id: "exhaust", name: "Exhaust", ruleKind: "keyword-ability-702", ruleNumber: "702.177", d10LineKind: "activated", lineStartPattern: /^Exhaust\b/i },
  // Additional alternative-cost keyword abilities (CR 702)
  { id: "bestow", name: "Bestow", ruleKind: "keyword-ability-702", ruleNumber: "702.103", d10LineKind: "alternative-cost", lineStartPattern: /^Bestow\b/i, isAlternativeCostMode: true },
  { id: "cleave", name: "Cleave", ruleKind: "keyword-ability-702", ruleNumber: "702.148", d10LineKind: "alternative-cost", lineStartPattern: /^Cleave\b/i, isAlternativeCostMode: true },
  { id: "disturb", name: "Disturb", ruleKind: "keyword-ability-702", ruleNumber: "702.146", d10LineKind: "alternative-cost", lineStartPattern: /^Disturb\b/i, isAlternativeCostMode: true },
  { id: "emerge", name: "Emerge", ruleKind: "keyword-ability-702", ruleNumber: "702.119", d10LineKind: "alternative-cost", lineStartPattern: /^Emerge\b/i, isAlternativeCostMode: true },
  { id: "freerunning", name: "Freerunning", ruleKind: "keyword-ability-702", ruleNumber: "702.173", d10LineKind: "alternative-cost", lineStartPattern: /^Freerunning\b/i, isAlternativeCostMode: true },
  { id: "madness", name: "Madness", ruleKind: "keyword-ability-702", ruleNumber: "702.35", d10LineKind: "alternative-cost", lineStartPattern: /^Madness\b/i, isAlternativeCostMode: true },
  { id: "miracle", name: "Miracle", ruleKind: "keyword-ability-702", ruleNumber: "702.94", d10LineKind: "alternative-cost", lineStartPattern: /^Miracle\b/i, isAlternativeCostMode: true },
  { id: "mutate", name: "Mutate", ruleKind: "keyword-ability-702", ruleNumber: "702.140", d10LineKind: "alternative-cost", lineStartPattern: /^Mutate\b/i, isAlternativeCostMode: true },
  { id: "overload", name: "Overload", ruleKind: "keyword-ability-702", ruleNumber: "702.96", d10LineKind: "alternative-cost", lineStartPattern: /^Overload\b/i, isAlternativeCostMode: true },
  { id: "prowl", name: "Prowl", ruleKind: "keyword-ability-702", ruleNumber: "702.76", d10LineKind: "alternative-cost", lineStartPattern: /^Prowl\b/i, isAlternativeCostMode: true },
  { id: "spectacle", name: "Spectacle", ruleKind: "keyword-ability-702", ruleNumber: "702.137", d10LineKind: "alternative-cost", lineStartPattern: /^Spectacle\b/i, isAlternativeCostMode: true },
  { id: "surge", name: "Surge", ruleKind: "keyword-ability-702", ruleNumber: "702.117", d10LineKind: "alternative-cost", lineStartPattern: /^Surge\b/i, isAlternativeCostMode: true },
  { id: "warp", name: "Warp", ruleKind: "keyword-ability-702", ruleNumber: "702.185", d10LineKind: "alternative-cost", lineStartPattern: /^Warp\b/i, isAlternativeCostMode: true },
  { id: "web-slinging", name: "Web-slinging", ruleKind: "keyword-ability-702", ruleNumber: "702.186", d10LineKind: "alternative-cost", lineStartPattern: /^Web-slinging\b/i, isAlternativeCostMode: true },
  // Static casting modifiers (CR 702)
  { id: "kicker", name: "Kicker", ruleKind: "keyword-ability-702", ruleNumber: "702.33", d10LineKind: "static", lineStartPattern: /^Kicker\b/i },
  { id: "multikicker", name: "Multikicker", ruleKind: "keyword-ability-702", ruleNumber: "702.33c", d10LineKind: "static", lineStartPattern: /^Multikicker\b/i },
  { id: "buyback", name: "Buyback", ruleKind: "keyword-ability-702", ruleNumber: "702.27", d10LineKind: "static", lineStartPattern: /^Buyback\b/i },
  { id: "entwine", name: "Entwine", ruleKind: "keyword-ability-702", ruleNumber: "702.42", d10LineKind: "static", lineStartPattern: /^Entwine\b/i },
  { id: "bargain", name: "Bargain", ruleKind: "keyword-ability-702", ruleNumber: "702.166", d10LineKind: "static", lineStartPattern: /^Bargain\b/i },
  { id: "squad", name: "Squad", ruleKind: "keyword-ability-702", ruleNumber: "702.157", d10LineKind: "static", lineStartPattern: /^Squad\b/i },
  { id: "offspring", name: "Offspring", ruleKind: "keyword-ability-702", ruleNumber: "702.175", d10LineKind: "static", lineStartPattern: /^Offspring\b/i },
  { id: "escalate", name: "Escalate", ruleKind: "keyword-ability-702", ruleNumber: "702.120", d10LineKind: "static", lineStartPattern: /^Escalate\b/i },
  { id: "strive", name: "Strive", ruleKind: "keyword-ability-702", ruleNumber: "702.104", d10LineKind: "static", lineStartPattern: /^Strive\b/i },
  { id: "tiered", name: "Tiered", ruleKind: "keyword-ability-702", ruleNumber: "702.182", d10LineKind: "static", lineStartPattern: /^Tiered\b/i },
  { id: "gift", name: "Gift", ruleKind: "keyword-ability-702", ruleNumber: "702.174", d10LineKind: "static", lineStartPattern: /^Gift\b/i },
  { id: "assist", name: "Assist", ruleKind: "keyword-ability-702", ruleNumber: "702.132", d10LineKind: "static", lineStartPattern: /^Assist\b/i },

  // --- Keyword Actions (CR 701) ---
  {
    id: "discover",
    name: "Discover",
    ruleKind: "keyword-action-701",
    ruleNumber: "701.57",
    d10LineKind: "none",
    parameterPattern: /\bdiscover\s+(\d+|x)\b/i,
    isLandUtilityMechanic: true,
  },
  {
    id: "surveil",
    name: "Surveil",
    ruleKind: "keyword-action-701",
    ruleNumber: "701.42",
    d10LineKind: "none",
    parameterPattern: /\bsurveil\s+(\d+|x)\b/i,
    isLandUtilityMechanic: true,
  },
  {
    id: "scry",
    name: "Scry",
    ruleKind: "keyword-action-701",
    ruleNumber: "701.18",
    d10LineKind: "none",
    parameterPattern: /\bscry\s+(\d+|x)\b/i,
    isLandUtilityMechanic: true,
  },
  {
    id: "proliferate",
    name: "Proliferate",
    ruleKind: "keyword-action-701",
    ruleNumber: "701.27",
    d10LineKind: "none",
    parameterPattern: /\b(proliferate)\b/i,
    isLandUtilityMechanic: true,
  },
  {
    id: "adapt",
    name: "Adapt",
    ruleKind: "keyword-action-701",
    ruleNumber: "701.46",
    d10LineKind: "activated",
    lineStartPattern: /^Adapt\b/i,
  },

  // --- Ability Words (CR 207.2c) ---
  {
    id: "channel",
    name: "Channel",
    ruleKind: "ability-word-207.2c",
    ruleNumber: "207.2c",
    d10LineKind: "activated",
    lineStartPattern: /^Channel\b/i,
    parameterPattern: /\bchannel\s*[—–-]\s*((?:\{[^}]+\})+)/i,
    isAlternativeCostMode: true,
    isLandUtilityMechanic: true,
  },
  {
    id: "bloodrush",
    name: "Bloodrush",
    ruleKind: "ability-word-207.2c",
    ruleNumber: "207.2c",
    d10LineKind: "activated",
    lineStartPattern: /^Bloodrush\b/i,
    parameterPattern: /\bbloodrush\s*[—–-]\s*((?:\{[^}]+\})+)/i,
  },
] as const;

const REGISTRY_BY_ID = new Map<string, CrMechanicEntry>(
  CR_MECHANICS_REGISTRY.map((entry) => [entry.id, entry]),
);
const REGISTRY_BY_LOWER_NAME = new Map<string, CrMechanicEntry>(
  CR_MECHANICS_REGISTRY.map((entry) => [entry.name.toLowerCase(), entry]),
);

export function lookupCrMechanic(idOrName: string): CrMechanicEntry | null {
  const key = idOrName.trim().toLowerCase();
  return REGISTRY_BY_ID.get(key) ?? REGISTRY_BY_LOWER_NAME.get(key) ?? null;
}

/** Check whether a trimmed oracle text line matches a registered D-10 line kind (without changing D-10's 5-enum contract). */
export function matchRegisteredMechanicLineKind(
  trimmedLine: string,
  targetKind: Exclude<CrMechanicAbilityLineKind, "none">,
): boolean {
  for (const entry of CR_MECHANICS_REGISTRY) {
    if (entry.d10LineKind === targetKind && entry.lineStartPattern?.test(trimmedLine)) {
      return true;
    }
  }
  return false;
}

export type ExtractedCardMechanic = {
  id: string;
  name: string;
  ruleKind: CrMechanicRuleKind;
  ruleNumber: string;
  source: "card-keywords" | "ability-line" | "both";
  parameter: string | null;
};

export type MechanicsExtractionCardInput = {
  keywords?: readonly string[] | null;
  oracleText?: string | null;
  oracle_text?: string | null;
  faces?: ReadonlyArray<{
    oracleText?: string | null;
    abilityLines?: ReadonlyArray<{ text: string; kind: string }>;
  }>;
  faceData?: ReadonlyArray<{
    oracleText?: string | null;
  }>;
};

function normalizeKeywordToRegistryId(rawKeyword: string): CrMechanicEntry | null {
  const lower = rawKeyword.trim().toLowerCase();
  const direct = REGISTRY_BY_LOWER_NAME.get(lower) ?? REGISTRY_BY_ID.get(lower);
  if (direct) return direct;
  // Typecycling variants in Scryfall keywords (e.g. "Basic landcycling", "Plainscycling", "Wizardcycling")
  if (/cycling$/i.test(lower)) return REGISTRY_BY_ID.get("cycling") ?? null;
  if (/ninjutsu$/i.test(lower)) return REGISTRY_BY_ID.get("ninjutsu") ?? null;
  if (lower.startsWith("affinity")) return REGISTRY_BY_ID.get("affinity") ?? null;
  return null;
}

/**
 * Extract structured CR 702 / 701 / 207.2c mechanics for a card:
 * 1. Prioritizes the structured `card.keywords` column first (matching Scryfall's curated keyword list),
 * 2. Augments with parameter extraction (costs/values) and ability-line scanning from `AbilityLineFact` / oracle text.
 * Guards against false positives from static abilities granting a keyword to OTHER spells
 * (e.g. "Creature spells you cast have convoke").
 */
export function extractCardMechanics(
  card: MechanicsExtractionCardInput,
  faceFacts?: ReadonlyArray<{
    oracleText?: string | null;
    abilityLines?: ReadonlyArray<{ text: string; kind: string }>;
  }>,
): ExtractedCardMechanic[] {
  const faces = faceFacts ?? card.faces;
  const rawLines: string[] = [];
  if (faces && faces.length > 0) {
    for (const f of faces) {
      if (f.abilityLines && f.abilityLines.length > 0) {
        for (const al of f.abilityLines) rawLines.push(al.text);
      } else if (f.oracleText) {
        rawLines.push(...f.oracleText.split(/\r?\n/));
      }
    }
  } else if (card.faceData && card.faceData.length > 0) {
    for (const f of card.faceData) {
      if (f.oracleText) rawLines.push(...f.oracleText.split(/\r?\n/));
    }
  } else {
    const raw = card.oracleText ?? card.oracle_text ?? "";
    if (raw) rawLines.push(...raw.split(/\r?\n/));
  }

  const cleanedLines = rawLines
    .map((l) => normalizeRulesPunctuation(stripQuotedText(stripReminderText(l))).trim())
    .filter(Boolean);
  const cleanedFullText = cleanedLines.join("\n");

  const found = new Map<string, ExtractedCardMechanic>();

  // Step 1: Prioritize structured `card.keywords`
  for (const kw of card.keywords ?? []) {
    const entry = normalizeKeywordToRegistryId(kw);
    if (!entry) continue;
    const param = entry.parameterPattern?.exec(cleanedFullText)?.[1]?.trim() ?? null;
    found.set(entry.id, {
      id: entry.id,
      name: entry.name,
      ruleKind: entry.ruleKind,
      ruleNumber: entry.ruleNumber,
      source: "card-keywords",
      parameter: param,
    });
  }

  // Step 2: Scan ability lines for mechanics not in `card.keywords` or to attach parameters
  for (const entry of CR_MECHANICS_REGISTRY) {
    let matchedLine = false;
    let param: string | null = null;

    for (const line of cleanedLines) {
      if (entry.lineStartPattern?.test(line)) {
        matchedLine = true;
      }
      if (entry.parameterPattern) {
        const m = entry.parameterPattern.exec(line);
        if (m?.[1]) {
          // For keyword abilities (CR 702), skip granted-to-other-spells clauses unless line-started
          if (
            entry.ruleKind === "keyword-ability-702" &&
            !matchedLine &&
            /\b(?:spells?|cards?|creatures?)\s+[^.\n]*\b(?:have|has|gain|gains)\b/i.test(line)
          ) {
            continue;
          }
          matchedLine = true;
          if (param === null) param = m[1].trim();
        }
      }
    }

    if (matchedLine) {
      const existing = found.get(entry.id);
      if (existing) {
        existing.source = "both";
        if (existing.parameter === null && param !== null) existing.parameter = param;
      } else {
        found.set(entry.id, {
          id: entry.id,
          name: entry.name,
          ruleKind: entry.ruleKind,
          ruleNumber: entry.ruleNumber,
          source: "ability-line",
          parameter: param,
        });
      }
    }
  }

  return [...found.values()].sort((a, b) => a.id.localeCompare(b.id));
}
