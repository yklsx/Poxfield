import { type RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../../01-basic-analysis/basic-v2";

export type DecisiveNonComboCloserCategory =
  | "alternate-win"
  | "scalable-x-finisher"
  | "extra-turn-haymaker"
  | "mass-overrun"
  | "storm-finisher"
  | "polymorph-cheat-finisher"
  | "asymmetric-reset-closer";

export interface DetectedNonComboCloser {
  oracleId: string;
  category: DecisiveNonComboCloserCategory;
  polymorphEngineCount?: number;
}

export const LOSE_AT_EXTRA_TURN_END_RX =
  /\b(?:at\s+the\s+beginning\s+of\s+)?that\s+turn['’]s\s+end\s+step,\s*you\s+lose\s+the\s+game\b|\byou\s+lose\s+the\s+game\s+at\s+the\s+beginning\s+of\s+that\s+turn['’]s\s+end\s+step\b/i;
export const OPPONENT_ONLY_EXTRA_TURN_RX =
  /\b(?:target\s+opponent|an\s+opponent|each\s+opponent|its\s+controller|defending\s+player|that\s+player)\b[^.\n]*\btakes?\s+an\s+extra\s+turn\b/i;
export const SELF_OR_CHOICE_EXTRA_TURN_RX =
  /\b(?:you|target\s+player|chosen\s+player|its\s+owner)\s+(?:may\s+)?takes?\s+an\s+extra\s+turn\b|\btake\s+an\s+extra\s+turn\b/i;
export const POLYMORPH_CHEAT_RX =
  /\b(?:reveals?|exiles?)\s+cards?\s+from\s+the\s+top\s+of\s+(?:your|their)\s+library\s+until\s+(?:you|they)\s+(?:reveal|exile)\s+(?:a|an|\d+)\s+creature\s+cards?\b[^.\n]*(?:\bputs?\b|\bonto\s+the\s+battlefield\b)|\b(?:exile|destroy)\s+(?:another\s+|up\s+to\s+two\s+)?target\s+[^.\n]*\bcreatures?\b[^.\n]*\breveals?\s+cards\s+from\s+the\s+top\s+of\s+(?:your|their)\s+library\s+until\b[^.\n]*\bcreature\b/i;
export const MASS_RESET_CLAUSE_RX =
  /(?:destroy|exile)\s+all\s+[^.\n]*(?:\blands\b[^.\n]*\bcreatures\b|\bcreatures\b[^.\n]*\blands\b)[^.\n]*/i;

/**
 * Shared deterministic detector for decisive non-combo closers used by both R-40 (scoring)
 * and P-51 (player-safe functional role breakdown) so both nodes stay 100% aligned.
 * - Excludes self-lose delayed extra-turn spells (Final Fortune / Last Chance / Warrior's Oath / Chance for Glory / Alchemist's Gambit)
 *   and opponent-only extra-turn effects.
 * - Detects constrained polymorph/cheat-to-battlefield big-threat packages and asymmetric mass-reset lock closers
 *   purely from deck structure and official Oracle text (zero card-name hardcoding).
 */
export function detectDecisiveNonComboClosers(
  cardFacts: BasicAnalysisHandoffV7["cardFacts"],
): DetectedNonComboCloser[] {
  const results: DetectedNonComboCloser[] = [];
  const seen = new Set<string>();

  let polymorphEngineCount = 0;
  let mainCreatureCount = 0;
  let highMvMainCreatureCount = 0;
  const highMvMainCreatureIds = new Set<string>();
  let commanderIsPlaneswalker = false;
  let commanderIsEnchantment = false;
  let planeswalkerCount = 0;
  let enchantmentCount = 0;

  for (const fact of cardFacts) {
    const fullText = stripReminderParens(fact.faces.map((f) => f.oracleText ?? "").join("\n"));
    const frontTypes = fact.faces[0]?.cardTypes ?? [];
    if (POLYMORPH_CHEAT_RX.test(fullText)) {
      polymorphEngineCount += fact.quantity;
    }
    if (fact.zone === "command") {
      if (frontTypes.includes("Planeswalker")) commanderIsPlaneswalker = true;
      if (frontTypes.includes("Enchantment")) commanderIsEnchantment = true;
    } else if (frontTypes.includes("Creature")) {
      mainCreatureCount += fact.quantity;
      if (fact.manaValue >= 6) {
        highMvMainCreatureCount += fact.quantity;
        highMvMainCreatureIds.add(fact.oracleId);
      }
    }
    if (frontTypes.includes("Planeswalker")) planeswalkerCount += fact.quantity;
    if (frontTypes.includes("Enchantment")) enchantmentCount += fact.quantity;
  }

  const hasPolymorphPackage =
    polymorphEngineCount >= 2 &&
    mainCreatureCount >= 1 &&
    mainCreatureCount <= 6 &&
    (highMvMainCreatureCount >= 2 || highMvMainCreatureCount / mainCreatureCount >= 0.5);

  const pushUnique = (entry: DetectedNonComboCloser) => {
    if (seen.has(entry.oracleId)) return;
    seen.add(entry.oracleId);
    results.push(entry);
  };

  for (const fact of cardFacts) {
    const fullText = stripReminderParens(fact.faces.map((f) => f.oracleText ?? "").join("\n"));
    const manaCost = fact.faces.map((f) => f.manaCost ?? "").join("");

    // 1. Alternate win condition ("you win the game")
    if (/\byou win the game\b/i.test(fullText)) {
      pushUnique({ oracleId: fact.oracleId, category: "alternate-win" });
      continue;
    }
    // 2. Scalable {X} big-mana table-ending spells (exclude single-target clones)
    if (
      /\{X\}/i.test(manaCost) &&
      !/\benter(?:s)? as a copy\b/i.test(fullText) &&
      /\b(each opponent|target opponent|create x|copy [^.\n]* x times|loses? (?:three|\d+|x) life|sacrifices? a nonland|deals? x damage to each)\b/i.test(
        fullText,
      )
    ) {
      pushUnique({ oracleId: fact.oracleId, category: "scalable-x-finisher" });
      continue;
    }
    // 3. Extra turn haymaker (excluding prevention, opponent-only, and self-lose end-step spells)
    if (
      /\btakes? an extra turn\b/i.test(fullText) &&
      !/\bwould\s+take\s+an\s+extra\s+turn\b|\bcan['’]t\s+take\s+extra\s+turns?\b/i.test(
        fullText,
      ) &&
      !(
        OPPONENT_ONLY_EXTRA_TURN_RX.test(fullText) && !SELF_OR_CHOICE_EXTRA_TURN_RX.test(fullText)
      ) &&
      !LOSE_AT_EXTRA_TURN_END_RX.test(fullText)
    ) {
      pushUnique({ oracleId: fact.oracleId, category: "extra-turn-haymaker" });
      continue;
    }
    // 4. Mass overrun / lethal combat multiplier (handles both "creatures you control get +X/+X"
    // and "creatures you control gain trample/flying and get +X/+X" e.g. Craterhoof Behemoth, Moonshaker Cavalry,
    // Overwhelming Stampede, End-Raze Forerunners, Finale of Devastation).
    if (
      /\bcreatures you control\s+(?:(?:gain\s+[^,.\n]{1,40}\s+and\s+)?get\s+\+(?:x|[3-9]|\d{2,})\/\+(?:x|[3-9]|\d{2,})|get\s+\+2\/\+2\s+and\s+gain\s+[^.\n]*(?:trample|flying|double strike)|gain\s+[^,.\n]*(?:trample|flying|double strike)[^,.\n]*\s+and\s+get\s+\+2\/\+2)\b|\bgain infect\b|\bgain control of all creatures\b/i.test(
        fullText,
      )
    ) {
      pushUnique({ oracleId: fact.oracleId, category: "mass-overrun" });
      continue;
    }
    // 5. Storm table finishers
    if (
      /\bstorm\b/i.test(fullText) &&
      /\b(deals? \d+ damage|mills? (?:three|\d+) cards|loses? \d+ life|exile the top card of your library)\b/i.test(
        fullText,
      )
    ) {
      pushUnique({ oracleId: fact.oracleId, category: "storm-finisher" });
      continue;
    }
    // 6. Constrained Polymorph / library-to-battlefield creature-cheat high-MV payoffs
    if (hasPolymorphPackage && highMvMainCreatureIds.has(fact.oracleId)) {
      pushUnique({
        oracleId: fact.oracleId,
        category: "polymorph-cheat-finisher",
        polymorphEngineCount,
      });
      continue;
    }
    // 7. Asymmetric mass-reset lock closer (wipes lands + creatures while sparing surviving commander/planeswalker/enchantment core)
    const resetMatch = MASS_RESET_CLAUSE_RX.exec(fullText);
    if (resetMatch) {
      const resetClause = resetMatch[0];
      const sparesPlaneswalkers = !/\bplaneswalkers?\b|\bpermanents\b/i.test(resetClause);
      const sparesEnchantments = !/\benchantments?\b|\bpermanents\b/i.test(resetClause);
      if (
        (sparesPlaneswalkers && (commanderIsPlaneswalker || planeswalkerCount >= 4)) ||
        (sparesEnchantments && (commanderIsEnchantment || enchantmentCount >= 8))
      ) {
        pushUnique({ oracleId: fact.oracleId, category: "asymmetric-reset-closer" });
      }
    }
  }

  return results;
}

export function stripReminderParens(text: string): string {
  let out = text;
  let prev = "";
  while (out !== prev) {
    prev = out;
    out = out.replace(/\([^()]*\)/g, " ");
  }
  return out;
}

export const SELF_FREE_ALT_COST_RX =
  /\byou\s+may\s+cast\s+this\s+spell\s+without\s+paying\s+its\s+mana\s+cost\b|\byou\s+may\s+pay\s+(?:0|\{0\}|\d+\s+life)\s+rather\s+than\s+pay\s+this\s+spell['’]s\s+mana\s+cost\b|\b(?:exile|discard|sacrifice|return)\s+(?:a|an|one|two)\s+[^.\n]{1,65}\brather\s+than\s+pay\s+this\s+spell['’]s\s+mana\s+cost\b|\bevoke(?:\s*[—–-]\s*|\s+)(?:exile\b|discard\b|sacrifice\b|pay\s+\d+\s+life\b|\{0\})|\bcycling(?:\s*[—–-]\s*|\s+)(?:pay\s+\d+\s+life\b|\{0\}|0\b)/i;

export function isFreeAlternativeCostCard(fact: {
  manaValue?: number;
  faces: ReadonlyArray<{
    oracleText?: string | null;
    cardTypes?: readonly string[];
    manaCost?: string | null;
  }>;
}): boolean {
  const frontTypes = fact.faces[0]?.cardTypes ?? [];
  if (frontTypes.includes("Land")) return false;
  const frontCost = (fact.faces[0]?.manaCost ?? "").trim();
  // Pure Phyrexian-mana spells (e.g. Mental Misstep {U/P}, Gitaxian Probe {U/P}, Gut Shot {R/P}) or 0-MV Instants/Sorceries (Pact of Negation {0})
  if (
    (frontTypes.includes("Instant") || frontTypes.includes("Sorcery")) &&
    fact.manaValue === 0 &&
    frontCost === "{0}"
  ) {
    return true;
  }
  if (/^(?:\{[WUBRGC]\/P\})+$/i.test(frontCost)) {
    return true;
  }
  return fact.faces.some((face) =>
    SELF_FREE_ALT_COST_RX.test(stripReminderParens(face.oracleText ?? "")),
  );
}
