import type { Deck } from "@/lib/deck";
import type { ResolutionMap, ResolvedCard } from "@/modules/deck-management/deck-cards";
import { cardForEntry } from "@/modules/deck-management/card-resolution-cache";
import policy from "../../../config/policies/commander-brackets-2026-12-14.json";
import { isGameChangerName, isPermanentFastManaGameChangerName } from "@/lib/game-changers";

export const MANAGEMENT_RULE_VERSION = "commander-construction-ui@1";
export const BRACKET_POLICY_VERSION = policy.policyVersion;
export const BRACKET_POLICY_URL = policy.sources[1].url;
const frontType = (card: ResolvedCard) => card.type_line.split("//")[0];
export function commanderEligible(
  card: Pick<ResolvedCard, "type_line" | "oracle_text" | "power" | "toughness">,
): boolean {
  const type = card.type_line.split("//")[0];
  return (
    (/\bLegendary\b/.test(type) &&
      (/\bCreature\b/.test(type) ||
        (/\b(?:Vehicle|Spacecraft)\b/.test(type) &&
          card.power != null &&
          card.toughness != null))) ||
    /can be your commander/i.test(card.oracle_text ?? "")
  );
}
function pairAllowed(a: ResolvedCard, b: ResolvedCard): boolean {
  const has = (card: ResolvedCard, keyword: string) =>
    card.keywords.some((value) => value.toLowerCase() === keyword.toLowerCase());
  if (["Partner", "Friends forever"].some((keyword) => has(a, keyword) && has(b, keyword)))
    return true;
  const withName = (card: ResolvedCard) =>
    card.oracle_text
      ?.match(/Partner with ([^\n(]+)/i)?.[1]
      .trim()
      .toLowerCase();
  if (withName(a) === b.name.toLowerCase() && withName(b) === a.name.toLowerCase()) return true;
  if (
    (has(a, "Choose a Background") && /Legendary Enchantment — Background/.test(frontType(b))) ||
    (has(b, "Choose a Background") && /Legendary Enchantment — Background/.test(frontType(a)))
  )
    return true;
  const doctor = (card: ResolvedCard) =>
    /Legendary Creature — Time Lord Doctor\s*$/.test(frontType(card));
  return (has(a, "Doctor's companion") && doctor(b)) || (has(b, "Doctor's companion") && doctor(a));
}
const NUMBERS: Record<string, number> = {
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
  twenty: 20,
};

/** Editor checks stay separate from the immutable workflow's versioned I-03 acceptance. */
export function checkDeckConstruction(
  deck: Deck,
  map: ResolutionMap,
): {
  status: "legal" | "invalid" | "pending" | "review";
  errors: string[];
  warnings: string[];
  version: string;
  dates: string[];
} {
  const entries = [...deck.commanders, ...deck.mainboard],
    companions = deck.companions ?? [],
    errors: string[] = [],
    warnings: string[] = [];
  const all = [...entries, ...companions];
  if (all.some((entry) => !cardForEntry(map, entry)))
    return {
      status: "pending",
      errors: [],
      warnings: ["Resolve every active card before checking construction."],
      version: MANAGEMENT_RULE_VERSION,
      dates: [],
    };
  const cards = entries.map((entry) => ({ entry, card: cardForEntry(map, entry)! }));
  const leaders = deck.commanders.map((entry) => cardForEntry(map, entry)!);
  const total = entries.reduce((sum, entry) => sum + entry.quantity, 0);
  if (total !== 100)
    errors.push(
      `The main deck has ${total} cards including commanders; Commander requires exactly 100.`,
    );
  if (!leaders.length || leaders.length > 2)
    errors.push("Choose one commander or a permitted pair of two commanders.");
  const pair = leaders.length === 2 && pairAllowed(leaders[0], leaders[1]);
  if (leaders.length === 2 && !pair)
    errors.push("The selected commanders do not form a permitted pair.");
  for (const entry of deck.commanders) {
    const card = cardForEntry(map, entry)!;
    if (entry.quantity !== 1)
      errors.push(`${card.name} must appear exactly once in the command zone.`);
    if (
      !commanderEligible(card) &&
      !(pair && /Legendary Enchantment — Background/.test(frontType(card)))
    )
      errors.push(`${card.name} is not an eligible commander.`);
  }
  const identity = new Set(leaders.flatMap((card) => card.color_identity));
  for (const entry of all) {
    const card = cardForEntry(map, entry)!;
    if (!Number.isSafeInteger(entry.quantity) || entry.quantity < 1)
      errors.push(`${entry.name} has an invalid quantity.`);
    if (!card.legal_commander)
      errors.push(`${card.name} is not legal in Commander in the loaded Scryfall data.`);
    if (card.color_identity.some((color) => !identity.has(color)))
      errors.push(`${card.name} has a color identity outside its commanders' colors.`);
  }
  const totals = new Map<string, { card: ResolvedCard; count: number }>();
  for (const { entry, card } of cards) {
    const previous = totals.get(card.oracle_id);
    totals.set(card.oracle_id, { card, count: (previous?.count ?? 0) + entry.quantity });
  }
  for (const { card, count } of totals.values()) {
    if (
      count <= 1 ||
      /\bBasic\b/.test(frontType(card)) ||
      /A deck can have any number of cards named/i.test(card.oracle_text ?? "")
    )
      continue;
    const bounded = card.oracle_text?.match(/A deck can have up to (\d+|[a-z]+) cards named/i)?.[1];
    const limit = bounded ? (NUMBERS[bounded.toLowerCase()] ?? Number(bounded)) : 1;
    if (!Number.isFinite(limit))
      warnings.push(`${card.name}: review its special deck-construction restriction.`);
    else if (count > limit)
      errors.push(`${card.name} appears ${count} times; its singleton/copy limit is ${limit}.`);
  }
  if (companions.length > 1 || companions.some((entry) => entry.quantity !== 1))
    errors.push("Only one companion, with quantity one, can be designated.");
  if (companions.length)
    warnings.push("Companion deck-building restrictions require a separate review.");
  const dates = [
    ...new Set(
      all
        .map((entry) => {
          const card = cardForEntry(map, entry)!;
          return card.printing?.fetchedAt ?? card.data_updated_at;
        })
        .filter((date): date is string => Boolean(date)),
    ),
  ].sort();
  return {
    status: errors.length ? "invalid" : warnings.length ? "review" : "legal",
    errors: [...new Set(errors)],
    warnings,
    version: MANAGEMENT_RULE_VERSION,
    dates,
  };
}

/** A lower bound from identified card facts only; never infers an absence of combos or player intent. */
export function bracketCardFloor(cards: { card: ResolvedCard; quantity: number }[]) {
  const changers = cards.filter(({ card }) => isGameChangerName(card.name));
  const permanentFastMana = cards.filter(({ card }) =>
    isPermanentFastManaGameChangerName(card.name),
  );
  const count = changers.reduce((sum, { quantity }) => sum + quantity, 0),
    fastManaCount = permanentFastMana.reduce((sum, { quantity }) => sum + quantity, 0),
    reasons: string[] = [];
  let minimum = fastManaCount > 0 || count > 3 ? 4 : count ? 3 : 1;
  if (count)
    reasons.push(
      `${count} Game Changer${count === 1 ? "" : "s"}: ${changers.map(({ card }) => card.name).join(", ")}.`,
    );
  if (fastManaCount)
    reasons.push(
      `${fastManaCount} Permanent Fast Mana Game Changer${fastManaCount === 1 ? "" : "s"}: ${permanentFastMana.map(({ card }) => card.name).join(", ")}.`,
    );
  for (const { card } of cards) {
    const text = card.oracle_text ?? "";
    if (/\btakes? (?:an?|one|two|three) extra turns? after this one\b/i.test(text)) {
      minimum = Math.max(minimum, 2);
      reasons.push(`${card.name}: extra-turn instruction.`);
    }
    if (
      /(?:^|\n|\.\s)(?:Destroy|Exile) all (?:basic |nonbasic )?lands\b|\b(?:basic |nonbasic )?lands don't untap during their controllers' untap steps\b/i.test(
        text,
      )
    ) {
      minimum = 4;
      reasons.push(`${card.name}: mass land-denial instruction.`);
    }
  }
  return { minimum, reasons, count, policyVersion: BRACKET_POLICY_VERSION };
}
