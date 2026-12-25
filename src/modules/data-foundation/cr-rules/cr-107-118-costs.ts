import {
  normalizeRulesPunctuation,
  stripReminderAndCollapse,
  stripReminderText,
} from "./cr-text-utils";
import {
  analyzeCardFaces,
  computePrintedManaCostMv,
  type MultifaceCardInput,
} from "./cr-709-712-715-multiface";
import { extractCardMechanics, lookupCrMechanic } from "./cr-mechanics-registry";

export const computeManaCostMv = computePrintedManaCostMv;

export type CastableCostInput = MultifaceCardInput & {
  manaValue?: number;
  keywords?: readonly string[] | null;
};

export type EffectiveCastableCost = {
  manaCost: string | null;
  manaValue: number;
  source: "front" | "split-cheapest-face" | "impending" | "x-spell-floor" | "spree-min-mode";
};

export type ThreeTierManaValues = {
  /** Tier 1 (CR 709.4 / 715.4 / 712.8a): Card's official MV in non-stack zones (Library/Hand/GY/Exile). */
  rulesManaValue: number;
  /** Tier 2 (CR 202.3 / 709.3b / 715.3 / 718.3b): Spell's minimum MV on the stack when cast (unaffected by cost reduction / Delve / Impending / free alt-cost). */
  spellStackManaValue: number;
  /** Tier 2 max (for multi-face Split/Room/Fuse/Adventure/MDFC/Prototype offering multiple stack MVs). */
  spellStackManaValueMax: number;
  /** Tier 3 (CR 601.2f / 118): Minimum realistic mana actually spent to cast (0 for free alt-cost; colored floor for Delve/Affinity/cost reduction; cheapest door/Impending/Evoke). */
  effectiveManaSpentFloor: number;
  /** True when the spell can be cast spending 0 mana (relevant to Lavinia / Roiling Vortex / Vexing Bauble). */
  canCastForZeroManaSpent: boolean;
};

export type CurveDisplayCost = {
  manaCost: string | null;
  manaValue: number;
  source: "front" | "split-cheapest-face";
  impendingCost: string | null;
};

export type CardCostProfile = {
  effectiveCastableCost: EffectiveCastableCost;
  curveDisplayCost: CurveDisplayCost;
  threeTierManaValues: ThreeTierManaValues;
  isFreeAlternativeCost: boolean;
  hasAltCostOrCyclingMode: boolean;
};

export const SELF_FREE_ALT_COST_RX =
  /\byou\s+may\s+cast\s+this\s+spell\s+without\s+paying\s+its\s+mana\s+cost\b|\byou\s+may\s+pay\s+(?:0|\{0\}|\d+\s+life)\s+rather\s+than\s+pay\s+this\s+spell['’]s\s+mana\s+cost\b|\b(?:exile|discard|sacrifice|return)\s+(?:a|an|one|two)\s+[^.\n]{1,65}\brather\s+than\s+pay\s+this\s+spell['’]s\s+mana\s+cost\b|\bevoke(?:\s*[—–-]\s*|\s+)(?:exile\b|discard\b|sacrifice\b|pay\s+\d+\s+life\b|\{0\})|\bcycling(?:\s*[—–-]\s*|\s+)(?:pay\s+\d+\s+life\b|\{0\}|0\b)/i;

/**
 * CR 702.172a Spree minimum mandatory additional mode cost (`+ {cost} — ...`).
 */
export function extractMinSpreeModeCost(rawText: string): { cost: string; mv: number } | null {
  if (!/(?:^|\n)\s*Spree\b/i.test(rawText)) return null;
  let best: { cost: string; mv: number } | null = null;
  for (const line of rawText.split(/\r?\n/)) {
    const m = /^\s*\+\s*((?:\{[^}]+\})+)\s*[—–-]/i.exec(line);
    if (!m) continue;
    const cost = m[1];
    const mv = computeManaCostMv(cost);
    if (!best || mv < best.mv) {
      best = { cost, mv };
    }
  }
  return best;
}

/**
 * CR 107.3 realistic positive-X predicate:
 * Returns true ONLY when the spell's effect requires `X >= 1` to do anything meaningful on curve
 * (e.g. Finale of Promise, X damage/draw/token/counter/mill/drain spells, or non-empty X target
 * clauses like `exile/destroy/return/tap/untap [up to] X target ...`).
 *
 * Strictly preserves `X = 0` exemptions for spells where `X = 0` is legal and frequently optimal
 * (e.g. Chalice of the Void, Engineered Explosives, Walking Ballista/Hangarback Walker if not listed,
 * Everflowing Chalice, etc.).
 */
export function requiresPositiveXOnCurve(frontOracleText: string): {
  requiresPositiveX: boolean;
  targetsInstantSorceryX: boolean;
} {
  const cleaned = normalizeRulesPunctuation(stripReminderAndCollapse(frontOracleText));
  const targetsInstantSorceryX =
    /\b(?:instant|sorcery)\b[^.\n]*\bmana\s+value\s+x\s+or\s+less\b/i.test(cleaned);
  const requiresPositiveX =
    targetsInstantSorceryX ||
    /\b(?:deals?\s+x\s+damage|draw\s+x\s+cards?|create\s+x\b|x\s+\+1\/\+1\s+counters|mills?\s+x\s+cards?|loses?\s+x\s+life|mana\s+value\s+x\s+or\s+less|copy\s+[^.\n]*\bx\s+times|(?:exile|destroy|return|tap|untap)\s+(?:up\s+to\s+)?x\s+target\b)\b/i.test(
      cleaned,
    );
  return { requiresPositiveX, targetsInstantSorceryX };
}

/**
 * Determine the realistic on-curve castable mana cost & MV of a nonland spell under official MTG rules:
 * - Split / Room cards (CR 709.3a): cast ONE chosen half (cheapest from-hand castable face, excluding Aftermath back halves).
 * - Impending cards (CR 702.176a): castable on-curve for the printed Impending cost when cheaper than normal MV.
 * - Spree cards (CR 702.172a): must choose at least one mode and pay its `+ {cost}`.
 * - `{X}` spells (CR 107.3) whose effect explicitly requires positive X: enforce `X >= 1` (or deck min instant/sorcery MV)
 *   while strictly preserving legitimate `X = 0` cards such as Chalice of the Void.
 */
export function getEffectiveCastableCost(
  card: CastableCostInput,
  context?: { minInstantOrSorceryMv?: number },
): EffectiveCastableCost {
  const analysis = analyzeCardFaces(card);
  const frontCost = analysis.frontFace.manaCost;
  const frontRawText = analysis.frontFace.oracleText;
  const frontText = stripReminderAndCollapse(frontRawText);

  let bestCost: string | null = frontCost;
  let bestMv = Math.max(0, card.manaValue ?? card.cmc ?? analysis.frontFace.manaValue);
  let source: EffectiveCastableCost["source"] = "front";

  // 1. Split / Room cards (CR 709.3a): cheapest from-hand castable face (excludes Aftermath back halves).
  if (analysis.isSplitLike && analysis.faces.length >= 2 && analysis.cheapestFromHandCastFace) {
    bestCost = analysis.cheapestFromHandCastFace.manaCost;
    bestMv = analysis.cheapestFromHandCastFace.manaValue;
    source = "split-cheapest-face";
  }

  // 2. Impending (CR 702.176a): permanent enters immediately as an enchantment at the Impending cost.
  const impendingMatch = /\bimpending\s+\d+\s*[—–-]\s*((?:\{[^}]+\})+)/i.exec(frontText);
  if (impendingMatch) {
    const impCost = impendingMatch[1];
    const impMv = computeManaCostMv(impCost);
    if (impMv < bestMv) {
      bestCost = impCost;
      bestMv = impMv;
      source = "impending";
    }
  }

  // 3. Spree (CR 702.172a): must choose at least one mode and pay its `+ {cost}`.
  const minSpree = extractMinSpreeModeCost(frontRawText);
  if (minSpree && bestCost) {
    bestCost = `${bestCost}${minSpree.cost}`;
    bestMv = computeManaCostMv(bestCost);
    source = "spree-min-mode";
  }

  // 4. CR 107.3 `{X}` spells requiring positive X to function meaningfully on curve.
  if (bestCost && /\{X\}/i.test(bestCost)) {
    const xCount = (bestCost.match(/\{X\}/gi) ?? []).length;
    const { requiresPositiveX, targetsInstantSorceryX } = requiresPositiveXOnCurve(frontText);
    if (requiresPositiveX) {
      const minX =
        targetsInstantSorceryX && context?.minInstantOrSorceryMv !== undefined
          ? Math.max(1, context.minInstantOrSorceryMv)
          : 1;
      bestMv = Math.max(bestMv, computeManaCostMv(bestCost) + minX * xCount);
      source = "x-spell-floor";
    }
  }

  return { manaCost: bestCost, manaValue: Math.max(0, bestMv), source };
}

/**
 * Compute all three MTG Comprehensive Rules mana-value tiers for a nonland card:
 * 1. `rulesManaValue` (CR 709.4 / 715.4 / 712.8a: non-stack card MV)
 * 2. `spellStackManaValue` / `spellStackManaValueMax` (CR 202.3 / 709.3b / 715.3 / 712.8f / 718.3b)
 * 3. `effectiveManaSpentFloor` & `canCastForZeroManaSpent` (CR 601.2f / 118.9)
 */
export function computeThreeTierManaValues(
  card: CastableCostInput,
  opts?: { situationalMinColoredMana?: number },
): ThreeTierManaValues {
  const analysis = analyzeCardFaces(card);
  const frontCost = analysis.frontFace.manaCost;
  const fullText =
    analysis.faces.map((f) => stripReminderAndCollapse(f.oracleText)).join("\n") ||
    stripReminderAndCollapse(card.oracleText ?? card.oracle_text ?? "");

  // --- Tier 1: Non-stack Card Rules MV (CR 709.4 / 715.4 / 712.8a) ---
  let rulesManaValue = Math.max(0, card.manaValue ?? card.cmc ?? analysis.frontFace.manaValue);
  if (analysis.isSplitLike && analysis.faces.length >= 2) {
    const faceSum = analysis.faces.reduce((s, f) => s + computeManaCostMv(f.manaCost), 0);
    rulesManaValue = Math.max(rulesManaValue, faceSum);
  } else if (analysis.isAdventure && analysis.faces.length >= 2 && analysis.frontFace.manaCost) {
    rulesManaValue = computeManaCostMv(analysis.frontFace.manaCost);
  } else if (analysis.isModalDfc && analysis.faces.length >= 2 && analysis.frontFace.manaCost) {
    rulesManaValue = computeManaCostMv(analysis.frontFace.manaCost);
  }

  // --- Tier 2: On-Stack Spell MV (CR 202.3 / 709.3b / 715.3 / 712.8f / 718.3b) ---
  let spellStackMin = rulesManaValue;
  let spellStackMax = rulesManaValue;

  if (analysis.isSplitLike && analysis.faces.length >= 2) {
    const castableMvs = analysis.castableFaces.map((f) => f.manaValue);
    if (castableMvs.length > 0) {
      spellStackMin = Math.min(...castableMvs);
      spellStackMax = analysis.hasFuse ? rulesManaValue : Math.max(...castableMvs);
    }
  } else if (analysis.isAdventure && analysis.faces.length >= 2) {
    const faceMvs = analysis.castableFaces.map((f) => f.manaValue);
    if (faceMvs.length > 0) {
      spellStackMin = Math.min(...faceMvs);
      spellStackMax = Math.max(...faceMvs);
    }
  } else if (analysis.isModalDfc && analysis.faces.length >= 2) {
    const nonlandFaceMvs = analysis.castableFaces.map((f) => f.manaValue);
    if (nonlandFaceMvs.length > 0) {
      spellStackMin = Math.min(...nonlandFaceMvs);
      spellStackMax = Math.max(...nonlandFaceMvs);
    }
  } else {
    // CR 718.3b: Prototype changes the spell's MV on the stack.
    const protoMatch = /\bprototype\s+((?:\{[^}]+\})+)/i.exec(fullText);
    if (protoMatch) {
      const protoMv = computeManaCostMv(protoMatch[1]);
      spellStackMin = Math.min(spellStackMin, protoMv);
      spellStackMax = Math.max(spellStackMax, rulesManaValue);
    }
  }

  // --- Tier 3: Actual Minimum Mana Spent Floor (CR 601.2f / 118.9) ---
  const isFreeAltCost =
    (frontCost ?? "").trim() === "{0}" ||
    /^(?:\{[WUBRGC]\/P\})+$/i.test((frontCost ?? "").trim()) ||
    /\byou\s+may\s+cast\s+this\s+spell\s+without\s+paying\s+its\s+mana\s+cost\b/i.test(fullText) ||
    /\byou\s+may\s+(?:pay\s+(?:0|\{0\}|1\s+life)|exile\s+(?:a|an|one|two)\s+[a-z]+\s+cards?\s+from\s+your\s+hand|discard\s+[^.\n]+|sacrifice\s+[^.\n]+)\b[^.\n]*\brather\s+than\s+pay(?:ing)?\s+this\s+spell['’]s\s+mana\s+cost\b/i.test(
      fullText,
    );

  let spentFloor = isFreeAltCost
    ? 0
    : Math.min(spellStackMin, getEffectiveCastableCost(card).manaValue);

  const evokeMatch = /\bevoke\s+((?:\{[^}]+\})+)/i.exec(fullText);
  if (evokeMatch) {
    spentFloor = Math.min(spentFloor, computeManaCostMv(evokeMatch[1]));
  }
  const impendingMatch = /\bimpending\s+\d+\s*[—–-]\s*((?:\{[^}]+\})+)/i.exec(fullText);
  if (impendingMatch) {
    spentFloor = Math.min(spentFloor, computeManaCostMv(impendingMatch[1]));
  }
  if (typeof opts?.situationalMinColoredMana === "number") {
    spentFloor = Math.min(spentFloor, Math.max(0, opts.situationalMinColoredMana));
  }

  return {
    rulesManaValue: Math.max(0, rulesManaValue),
    spellStackManaValue: Math.max(0, spellStackMin),
    spellStackManaValueMax: Math.max(0, spellStackMax),
    effectiveManaSpentFloor: Math.max(0, spentFloor),
    canCastForZeroManaSpent: spentFloor === 0,
  };
}

/**
 * Rules-accurate curve & roster display cost/MV of a nonland spell:
 * - Split / Room cards (CR 709.3a): cheapest from-hand castable face (excluding Aftermath back halves).
 * - `{X}` spells (CR 202.3e): strictly preserve printed MV with X = 0.
 * - Impending spells (CR 702.176a): preserve printed MV & cost while surfacing Impending separately.
 */
export function getCurveDisplayCost(card: CastableCostInput): CurveDisplayCost {
  const analysis = analyzeCardFaces(card);
  const frontCost = analysis.frontFace.manaCost;
  const frontText = stripReminderAndCollapse(analysis.frontFace.oracleText);

  const impendingMatch = /\bimpending\s+\d+\s*[—–-]\s*((?:\{[^}]+\})+)/i.exec(frontText);
  const impendingCost = impendingMatch ? impendingMatch[1] : null;

  if (analysis.isSplitLike && analysis.faces.length >= 2 && analysis.cheapestFromHandCastFace) {
    return {
      manaCost: analysis.cheapestFromHandCastFace.manaCost,
      manaValue: Math.max(0, analysis.cheapestFromHandCastFace.manaValue),
      source: "split-cheapest-face",
      impendingCost,
    };
  }

  return {
    manaCost: frontCost,
    manaValue: Math.max(0, card.manaValue ?? card.cmc ?? analysis.frontFace.manaValue),
    source: "front",
    impendingCost,
  };
}

/**
 * Single source of truth for identifying true self-referential free alternative-cost spells
 * (Force of Will, Fierce Guardianship, Mental Misstep, Pact of Negation, Pitch Elementals, 0-mana Cycling),
 * strictly excluding cards that cast OTHER spells for free (Mizzix's Mastery, Mind's Desire, Spellweaver Helix).
 */
export function isFreeAlternativeCostCard(card: CastableCostInput): boolean {
  const analysis = analyzeCardFaces(card);
  if (analysis.frontIsLand) return false;
  const frontCost = (analysis.frontFace.manaCost ?? "").trim();
  const frontType = analysis.frontFace.typeLine;
  const isInstantOrSorcery =
    Boolean(card.faces?.[0]?.cardTypes?.some((t) => t === "Instant" || t === "Sorcery")) ||
    /\b(?:Instant|Sorcery)\b/i.test(frontType);
  const mv = card.manaValue ?? card.cmc;

  // Pure Phyrexian-mana spells (e.g. Mental Misstep {U/P}, Gitaxian Probe {U/P}, Gut Shot {R/P})
  // or 0-MV Instants/Sorceries (Pact of Negation {0})
  if (isInstantOrSorcery && mv === 0 && frontCost === "{0}") {
    return true;
  }
  if (/^(?:\{[WUBRGC]\/P\})+$/i.test(frontCost)) {
    return true;
  }
  return analysis.faces.some((face) => SELF_FREE_ALT_COST_RX.test(stripReminderText(face.oracleText)));
}

/**
 * Unified CR 118.9 / 702 / 207.2c check for whether a card has an alternative cost, cycling, channel,
 * evoke, delve, or convoke mode (replaces ad-hoc regexes in Assistant context-builder).
 */
export function hasAltCostOrCyclingMode(card: CastableCostInput): boolean {
  if (isFreeAlternativeCostCard(card)) return true;
  const mechanics = extractCardMechanics(card);
  if (mechanics.some((m) => lookupCrMechanic(m.id)?.isAlternativeCostMode)) {
    return true;
  }
  const analysis = analyzeCardFaces(card);
  return analysis.faces.some((f) =>
    /\brather\s+than\s+pay(?:ing)?\s+this\s+spell['’]s\s+mana\s+cost\b/i.test(
      stripReminderText(f.oracleText),
    ),
  );
}

/**
 * Compile the unified CR 107.3 / 118.9 / 601.2f cost profile for a card.
 */
export function compileCardCostProfile(
  card: CastableCostInput,
  context?: { minInstantOrSorceryMv?: number; situationalMinColoredMana?: number },
): CardCostProfile {
  return {
    effectiveCastableCost: getEffectiveCastableCost(card, context),
    curveDisplayCost: getCurveDisplayCost(card),
    threeTierManaValues: computeThreeTierManaValues(card, context),
    isFreeAlternativeCost: isFreeAlternativeCostCard(card),
    hasAltCostOrCyclingMode: hasAltCostOrCyclingMode(card),
  };
}
