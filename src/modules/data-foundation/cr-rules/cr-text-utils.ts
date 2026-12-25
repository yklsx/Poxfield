const ONES_WORDS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
};

const TENS_WORDS: Readonly<Record<string, number>> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

/** Normalize Unicode apostrophes/quotes to ASCII for consistent CR pattern matching. */
export function normalizeRulesPunctuation(text: string): string {
  return text.replace(/[’‘]/g, "'").replace(/[“”]/g, '"');
}

/** Remove parenthetical reminder text cleanly (including nested parentheses). */
export function stripReminderText(text: string): string {
  let result = text;
  let prev = "";
  while (result !== prev) {
    prev = result;
    result = result.replace(/\([^()]*\)/g, " ");
  }
  return result;
}

/** Strip quoted granted ability text so inner keywords/colons do not masquerade as innate abilities. */
export function stripQuotedText(text: string): string {
  return text.replace(/"[^"\n]*"/g, '""').replace(/“[^”\n]*”/g, '""');
}

/** Remove nested reminder parens and collapse whitespace for clause-level checks. */
export function stripReminderAndCollapse(text: string): string {
  return stripReminderText(text).replace(/\s+/g, " ").trim();
}

/** Parse positive integer or English number words (1..99), returning null if unrecognized. */
export function parsePositiveIntegerToken(raw: string): number | null {
  const token = raw.trim().toLowerCase();
  if (/^\d+$/.test(token)) {
    const parsed = Number(token);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  if (token in ONES_WORDS) return ONES_WORDS[token];
  if (token in TENS_WORDS) return TENS_WORDS[token];
  const parts = token.split(/[-\s]+/).filter(Boolean);
  if (
    parts.length === 2 &&
    parts[0] in TENS_WORDS &&
    parts[1] in ONES_WORDS &&
    ONES_WORDS[parts[1]] < 10
  ) {
    return TENS_WORDS[parts[0]] + ONES_WORDS[parts[1]];
  }
  return null;
}

/** Extract front-face type line segment (before "//"). */
export function frontTypeLineOf(typeLine: string | null | undefined): string {
  return (typeLine ?? "").split("//")[0]?.trim() ?? "";
}

/** Check whether a type line's subtype section (after "—") contains an exact subtype token. */
export function hasSubtypeInTypeLine(typeLine: string, subtype: string): boolean {
  const parts = typeLine.split("—");
  if (parts.length < 2) return false;
  const subSection = normalizeRulesPunctuation(parts.slice(1).join(" "));
  const escaped = normalizeRulesPunctuation(subtype).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|\\s)${escaped}(?=\\s|$)`, "i").test(subSection);
}

/** Parse subtypes from a single face's type line, preserving multi-word subtypes like "Time Lord". */
export function extractSubtypesFromTypeLine(typeLine: string): string[] {
  const parts = typeLine.split(/\s*—\s*/);
  if (parts.length < 2) return [];
  const right = normalizeRulesPunctuation(parts.slice(1).join(" ")).trim();
  if (!right) return [];
  const protectedRight = right.replace(/\bTime Lord\b/g, "Time\u0000Lord");
  return protectedRight
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => token.replace(/\u0000/g, " "));
}
