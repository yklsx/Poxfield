import {
  frontTypeLineOf,
  hasSubtypeInTypeLine,
  parsePositiveIntegerToken,
  stripQuotedText,
  stripReminderText,
} from "./cr-text-utils";

/** CR 205.3i / 305.6 basic land subtypes. */
export const BASIC_LAND_SUBTYPES = ["Plains", "Island", "Swamp", "Mountain", "Forest"] as const;
export type BasicLandSubtype = (typeof BASIC_LAND_SUBTYPES)[number];

const BASIC_LAND_SUBTYPE_SET = new Set<string>(BASIC_LAND_SUBTYPES.map((s) => s.toLowerCase()));

/** Check whether a subtype is one of the 5 basic land types (CR 205.3i / 305.6). */
export function isBasicLandSubtype(subtype: string): boolean {
  return BASIC_LAND_SUBTYPE_SET.has(subtype.trim().toLowerCase());
}

export type CommanderRuleFaceInput = {
  name?: string | null;
  typeLine?: string | null;
  type_line?: string | null;
  oracleText?: string | null;
  oracle_text?: string | null;
  power?: string | null;
  toughness?: string | null;
  loyalty?: string | null;
  manaCost?: string | null;
  mana_cost?: string | null;
};

export type CommanderRuleCardInput = {
  name?: string | null;
  typeLine?: string | null;
  type_line?: string | null;
  oracleText?: string | null;
  oracle_text?: string | null;
  keywords?: readonly string[] | null;
  power?: string | null;
  toughness?: string | null;
  faceData?: ReadonlyArray<CommanderRuleFaceInput>;
  faces?: ReadonlyArray<CommanderRuleFaceInput>;
};

export type NormalizedCommanderFrontFace = {
  name: string;
  typeLine: string;
  oracleText: string;
  power: string | null;
  toughness: string | null;
};

export function getNormalizedFrontFace(card: CommanderRuleCardInput): NormalizedCommanderFrontFace {
  const first = card.faceData?.[0] ?? card.faces?.[0];
  const rawName = first?.name ?? card.name ?? "";
  const rawType = first?.typeLine ?? first?.type_line ?? card.typeLine ?? card.type_line ?? "";
  const rawOracle =
    first?.oracleText ?? first?.oracle_text ?? card.oracleText ?? card.oracle_text ?? "";
  const power = first?.power !== undefined ? first.power : (card.power ?? null);
  const toughness = first?.toughness !== undefined ? first.toughness : (card.toughness ?? null);
  return {
    name: rawName.split(" // ")[0].trim(),
    typeLine: frontTypeLineOf(rawType),
    oracleText: rawOracle ?? "",
    power: power ?? null,
    toughness: toughness ?? null,
  };
}

function frontOracleLines(card: CommanderRuleCardInput): string[] {
  const front = getNormalizedFrontFace(card);
  return stripReminderText(front.oracleText)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function hasExactKeyword(card: CommanderRuleCardInput, keyword: string): boolean {
  const lower = keyword.toLowerCase();
  return (card.keywords ?? []).some((value) => value.toLowerCase() === lower);
}

export type CommanderCopyLimitDetail =
  | { kind: "basic-land"; limit: number; ruleRef: "CR 903.5b" }
  | { kind: "unlimited-card-text"; limit: number; ruleRef: "CR 101.1 / CR 903.5b" }
  | { kind: "bounded-card-text"; limit: number; ruleRef: "CR 101.1 / CR 903.5b" }
  | { kind: "unparsed-bounded-text"; limit: null; rawToken: string; ruleRef: "CR 101.1" }
  | { kind: "singleton"; limit: 1; ruleRef: "CR 903.5b" };

/**
 * Detailed Commander deck copy-limit resolution per CR 903.5b & CR 101.1 (Golden Rule):
 * - Front-face Basic supertype: unlimited (`Infinity`)
 * - "A deck can have any number of cards named ...": unlimited (`Infinity`)
 * - "A deck can have up to <N> cards named ...": parsed positive integer (e.g. Seven Dwarves = 7, Nazgûl = 9)
 * - Unrecognized bounded text token: `kind: "unparsed-bounded-text"` (`limit: null`) so UI editors can surface a review warning
 * - Default: singleton (`1`)
 */
export function getCommanderCopyLimitDetail(
  card: CommanderRuleCardInput,
): CommanderCopyLimitDetail {
  const front = getNormalizedFrontFace(card);
  if (/\bBasic\b/i.test(front.typeLine)) {
    return { kind: "basic-land", limit: Number.POSITIVE_INFINITY, ruleRef: "CR 903.5b" };
  }
  const fallbackOracle = card.oracleText ?? card.oracle_text ?? "";
  const text = stripReminderText(front.oracleText || fallbackOracle);
  if (/A deck can have any number of cards named/i.test(text)) {
    return {
      kind: "unlimited-card-text",
      limit: Number.POSITIVE_INFINITY,
      ruleRef: "CR 101.1 / CR 903.5b",
    };
  }
  const capped = /A deck can have up to ([a-z0-9-]+(?:\s+[a-z]+)?) cards named/i.exec(text);
  if (capped) {
    const parsed = parsePositiveIntegerToken(capped[1]);
    if (parsed !== null) {
      return { kind: "bounded-card-text", limit: parsed, ruleRef: "CR 101.1 / CR 903.5b" };
    }
    return {
      kind: "unparsed-bounded-text",
      limit: null,
      rawToken: capped[1],
      ruleRef: "CR 101.1",
    };
  }
  return { kind: "singleton", limit: 1, ruleRef: "CR 903.5b" };
}

/**
 * Determine the maximum allowed physical copies of a card in a Commander deck (CR 903.5b / CR 101.1).
 * Returns `Infinity` for basic lands / unlimited cards, positive integer for bounded exceptions, or `1`.
 */
export function getCommanderCopyLimit(card: CommanderRuleCardInput): number {
  const detail = getCommanderCopyLimitDetail(card);
  return detail.limit ?? 1;
}

/**
 * Extract exact "Partner with <Name>" from front-face reminder-stripped text (CR 702.124f).
 * Preserves internal punctuation while stripping trailing sentence periods and quoted text.
 */
export function extractPartnerWithName(card: CommanderRuleCardInput): string | null {
  const front = getNormalizedFrontFace(card);
  const raw = front.oracleText || card.oracleText || card.oracle_text || "";
  const lines = stripReminderText(raw)
    .split(/\r?\n/)
    .map((line) => stripQuotedText(line).trim())
    .filter(Boolean);
  for (const line of lines) {
    const match = /\bPartner with\s+([^\n—;()]+)/i.exec(line);
    if (match?.[1]) {
      const cleaned = match[1].trim().replace(/\.+$/, "").trim();
      if (cleaned.length > 0) return cleaned;
    }
  }
  return null;
}

/**
 * Extract typed Partner variant label (CR 702.124f), e.g. "Partner—Character select",
 * "Partner — Survivors", "Partner—Father & son". Returns normalized lowercase label or null.
 */
export function extractPartnerVariant(card: CommanderRuleCardInput): string | null {
  const front = getNormalizedFrontFace(card);
  const raw = front.oracleText || card.oracleText || card.oracle_text || "";
  const lines = stripReminderText(raw)
    .split(/\r?\n/)
    .map((line) => stripQuotedText(line).trim())
    .filter(Boolean);
  for (const line of lines) {
    const match = /^Partner\s*[—–-]\s*([^\n;()]+)$/i.exec(line);
    if (match?.[1]) {
      const label = match[1].trim().replace(/\.+$/, "").replace(/\s+/g, " ").toLowerCase();
      if (label.length > 0) return label;
    }
  }
  return null;
}

export function hasGenericPartner(card: CommanderRuleCardInput): boolean {
  if (extractPartnerWithName(card) !== null || extractPartnerVariant(card) !== null) return false;
  const lines = frontOracleLines(card).map((line) => stripQuotedText(line));
  if (lines.some((line) => /(?:^|,\s*)Partner(?:\s*,|$)/i.test(line))) return true;
  return hasExactKeyword(card, "Partner");
}

export function hasFriendsForever(card: CommanderRuleCardInput): boolean {
  const lines = frontOracleLines(card).map((line) => stripQuotedText(line));
  return (
    lines.some((line) => /(?:^|,\s*)Friends forever(?:\s*,|$)/i.test(line)) ||
    hasExactKeyword(card, "Friends forever")
  );
}

export function hasChooseBackground(card: CommanderRuleCardInput): boolean {
  const lines = frontOracleLines(card).map((line) => stripQuotedText(line));
  return (
    lines.some((line) => /\bChoose a Background\b/i.test(line)) ||
    hasExactKeyword(card, "Choose a Background")
  );
}

export function hasDoctorsCompanion(card: CommanderRuleCardInput): boolean {
  const lines = frontOracleLines(card).map((line) => stripQuotedText(line));
  return (
    lines.some((line) => /\bDoctor's companion\b/i.test(line)) ||
    hasExactKeyword(card, "Doctor's companion")
  );
}

export function hasChangeling(card: CommanderRuleCardInput): boolean {
  const lines = frontOracleLines(card).map((line) => stripQuotedText(line));
  return (
    lines.some(
      (line) =>
        /(?:^|,\s*)Changeling(?:\s*,|$)/i.test(line) || /\bis every creature type\b/i.test(line),
    ) || hasExactKeyword(card, "Changeling")
  );
}

/** CR 702.124k: Legendary Enchantment — Background front face check. */
export function isLegendaryBackground(card: CommanderRuleCardInput): boolean {
  const frontType = getNormalizedFrontFace(card).typeLine;
  return (
    /\bLegendary\b/i.test(frontType) &&
    /\bEnchantment\b/i.test(frontType) &&
    hasSubtypeInTypeLine(frontType, "Background")
  );
}

/**
 * CR 702.124m: Doctor's companion pairs ONLY with a Legendary Creature that is a Doctor
 * and has no creature types other than Time Lord and Doctor (excluding Changeling or 3rd types).
 */
export function isExactTimeLordDoctor(card: CommanderRuleCardInput): boolean {
  const front = getNormalizedFrontFace(card);
  if (!/\bLegendary\b/i.test(front.typeLine) || !/\bCreature\b/i.test(front.typeLine)) return false;
  if (hasChangeling(card)) return false;
  const parts = front.typeLine.split("—");
  if (parts.length !== 2) return false;
  const normalizedSubtypes = parts[1].trim().replace(/\s+/g, " ").toLowerCase();
  return normalizedSubtypes === "time lord doctor" || normalizedSubtypes === "doctor time lord";
}

/**
 * CR 903.3 front-face Commander eligibility:
 * - Front face is Legendary Creature
 * - Front face is Legendary Vehicle or Legendary Spacecraft with printed power and toughness
 * - Front face static ability (outside reminder text & quotes) explicitly states "... can be your commander"
 */
export function isCommanderEligible(card: CommanderRuleCardInput): boolean {
  const front = getNormalizedFrontFace(card);
  const frontType = front.typeLine;
  if (/\bLegendary\b/i.test(frontType) && /\bCreature\b/i.test(frontType)) return true;
  if (
    /\bLegendary\b/i.test(frontType) &&
    /\b(?:Vehicle|Spacecraft)\b/i.test(frontType) &&
    front.power !== null &&
    front.power.trim() !== "" &&
    front.toughness !== null &&
    front.toughness.trim() !== ""
  ) {
    return true;
  }
  const lines = frontOracleLines(card).map((line) => stripQuotedText(line));
  return lines.some((line) => /\bcan be your commander\.?$/i.test(line));
}

function matchesCardName(targetName: string, card: CommanderRuleCardInput): boolean {
  const normTarget = targetName.trim().toLowerCase();
  const fullName = (card.name ?? "").trim().toLowerCase();
  const frontName = getNormalizedFrontFace(card).name.trim().toLowerCase();
  return (fullName.length > 0 && normTarget === fullName) || (frontName.length > 0 && normTarget === frontName);
}

/**
 * CR 702.124 / CR 903.3 unified Commander pairing rule verifier:
 * Partner with, Partner — <Label>, generic Partner, Friends forever,
 * Choose a Background + Legendary Background, and Doctor's companion + Time Lord Doctor.
 */
export function isValidCommanderPair(
  first: CommanderRuleCardInput,
  second: CommanderRuleCardInput,
): boolean {
  const firstPartnerWith = extractPartnerWithName(first);
  const secondPartnerWith = extractPartnerWithName(second);
  if (firstPartnerWith !== null || secondPartnerWith !== null) {
    return (
      firstPartnerWith !== null &&
      secondPartnerWith !== null &&
      matchesCardName(firstPartnerWith, second) &&
      matchesCardName(secondPartnerWith, first)
    );
  }

  const firstVariant = extractPartnerVariant(first);
  const secondVariant = extractPartnerVariant(second);
  if (firstVariant !== null || secondVariant !== null) {
    return firstVariant !== null && secondVariant !== null && firstVariant === secondVariant;
  }

  if (hasGenericPartner(first) && hasGenericPartner(second)) return true;
  if (hasFriendsForever(first) && hasFriendsForever(second)) return true;

  if (
    (hasChooseBackground(first) && isLegendaryBackground(second)) ||
    (hasChooseBackground(second) && isLegendaryBackground(first))
  ) {
    return true;
  }

  return (
    (hasDoctorsCompanion(first) && isExactTimeLordDoctor(second)) ||
    (hasDoctorsCompanion(second) && isExactTimeLordDoctor(first))
  );
}

/** CR 702.139: Check whether a card declares a Companion ability on its front face. */
export function hasCompanionAbility(card: CommanderRuleCardInput): boolean {
  const lines = frontOracleLines(card).map((line) => stripQuotedText(line));
  return (
    lines.some((line) => /^Companion\s*[—–-]/i.test(line)) || hasExactKeyword(card, "Companion")
  );
}
