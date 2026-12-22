import { normalizeName } from "@/lib/deck";
export const CARD_QUERY_VERSION = "CardQuery@1";
export class CardQueryError extends Error {}
type Operator = ":" | "=" | "<=" | ">=" | "<" | ">";
export type QueryTerm = {
  field: "name" | "oracle" | "type" | "subtype" | "color" | "identity" | "mana";
  operator: Operator;
  value: string;
  negative: boolean;
};
export type CardQuery = { version: typeof CARD_QUERY_VERSION; terms: QueryTerm[] };
const FIELDS: Record<string, QueryTerm["field"]> = {
  n: "name",
  name: "name",
  o: "oracle",
  oracle: "oracle",
  t: "type",
  type: "type",
  st: "subtype",
  subtype: "subtype",
  c: "color",
  color: "color",
  id: "identity",
  identity: "identity",
  mv: "mana",
  cmc: "mana",
};
export function parseCardQuery(input: string): CardQuery {
  if (input.length > 1000) throw new CardQueryError("Search query exceeds 1,000 characters.");
  const tokens: string[] = [];
  let token = "",
    quoted = false;
  for (const ch of input.trim()) {
    if (ch === '"') {
      quoted = !quoted;
      token += ch;
    } else if (/\s/.test(ch) && !quoted) {
      if (token) tokens.push(token);
      token = "";
    } else token += ch;
  }
  if (quoted) throw new CardQueryError("Close the quoted search phrase.");
  if (token) tokens.push(token);
  if (tokens.length > 24) throw new CardQueryError("Use at most 24 search terms.");
  const terms = tokens.map((raw) => {
    const negative = raw.startsWith("-");
    if (negative) raw = raw.slice(1);
    if (/^(OR|AND|\(|\))$/.test(raw))
      throw new CardQueryError(
        "Terms are combined with AND. Boolean operators and parentheses are not supported.",
      );
    const match = raw.match(/^([a-z]+)(:|<=|>=|=|<|>)(.*)$/i);
    const field = match ? FIELDS[match[1].toLowerCase()] : "name",
      operator = (match?.[2] ?? ":") as Operator;
    if (!field) throw new CardQueryError(`Unknown search field: ${match![1]}.`);
    let value = match?.[3] ?? raw;
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    if (!value || value.includes('"'))
      throw new CardQueryError("Each search field needs a value or one quoted phrase.");
    if (field === "mana") {
      if (!/^\d+(?:\.\d+)?$/.test(value) || Number(value) > 999)
        throw new CardQueryError("Mana value must be a number between 0 and 999.");
    } else if (field === "color" || field === "identity") {
      value = value.toUpperCase();
      if (
        !/^(?:C|[WUBRG]+)$/.test(value) ||
        new Set(value).size !== value.length ||
        operator === "<" ||
        operator === ">"
      )
        throw new CardQueryError("Use WUBRG or C with :, =, <= or >= for colors.");
      value = value === "C" ? "" : value;
    } else if (operator !== ":" && operator !== "=")
      throw new CardQueryError("Text fields support : (contains) or = (exact).");
    return { field, operator, value, negative };
  });
  return { version: CARD_QUERY_VERSION, terms };
}
type SearchableCard = {
  name: string;
  oracle_text?: string | null;
  type_line?: string | null;
  colors?: string[];
  color_identity?: string[];
  cmc?: number;
};
export function cardSubtypes(type: string): string[] {
  return [
    ...new Set(
      type.split("//").flatMap(
        (face) =>
          face
            .split("—")[1]
            ?.trim()
            .replace(/Time Lord/g, "Time_Lord")
            .split(/\s+/)
            .filter(Boolean)
            .map((value) => value.replace(/_/g, " ")) ?? [],
      ),
    ),
  ];
}
export function matchesCardQuery(query: CardQuery, card: SearchableCard): boolean {
  return query.terms.every((term) => {
    const { field, operator, value } = term;
    const actual =
      field === "name"
        ? card.name
        : field === "oracle"
          ? card.oracle_text
          : field === "type" || field === "subtype"
            ? card.type_line
            : field === "mana"
              ? card.cmc
              : field === "color"
                ? card.colors
                : card.color_identity;
    if (actual === undefined) return false;
    let matches: boolean;
    if (field === "mana") {
      const number = actual as number,
        wanted = Number(value);
      matches =
        operator === "<="
          ? number <= wanted
          : operator === ">="
            ? number >= wanted
            : operator === "<"
              ? number < wanted
              : operator === ">"
                ? number > wanted
                : number === wanted;
    } else if (field === "color" || field === "identity") {
      const colors = actual as string[],
        wanted = [...value];
      matches =
        operator === "<="
          ? colors.every((color) => wanted.includes(color))
          : operator === "=" || !value
            ? colors.length === wanted.length && wanted.every((color) => colors.includes(color))
            : wanted.every((color) => colors.includes(color));
    } else if (field === "subtype")
      matches = cardSubtypes(String(actual ?? "")).some(
        (subtype) => normalizeName(subtype) === normalizeName(value),
      );
    else {
      const text = normalizeName(String(actual ?? "")),
        wanted = normalizeName(value);
      matches = operator === "=" ? text === wanted : text.includes(wanted);
    }
    return term.negative ? !matches : matches;
  });
}
