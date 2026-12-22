import type { CardFaceProfile, CardFactProfile } from "@/lib/workflow/contracts";

export type SelectorPredicate = {
  kind: string;
  operator?: string;
  value?: string | number | boolean;
  field?: string;
  comparison?: string;
};

export type SelectorAst = {
  anyOf: Array<{ allOf: SelectorPredicate[] }>;
};

export type SelectorEvalContext = {
  sourceOracleId?: string;
  zone?: "library" | "hand" | "battlefield" | "graveyard" | "exile" | "command" | "stack" | string;
  layout?: string;
  manaValue?: number;
  keywords?: readonly string[];
  commanderMaxManaValue?: number;
};

function manaValueFromCost(manaCost: string | null | undefined): number | null {
  if (!manaCost) return null;
  const symbols = manaCost.match(/\{([^}]+)\}/g);
  if (!symbols || symbols.length === 0) return null;
  let total = 0;
  for (const wrapped of symbols) {
    const sym = wrapped.slice(1, -1).toUpperCase();
    if (/^\d+$/.test(sym)) {
      total += Number(sym);
    } else if (sym === "X" || sym === "Y" || sym === "Z") {
      total += 0;
    } else if (/^2\/[WUBRG]$/.test(sym) || /^[WUBRG]\/2$/.test(sym)) {
      total += 2;
    } else {
      total += 1;
    }
  }
  return total;
}

function parseNumeric(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  return Number(trimmed);
}

function compareNumeric(actual: number, comparison: string, expected: number): boolean | null {
  switch (comparison) {
    case "eq":
      return actual === expected;
    case "lt":
      return actual < expected;
    case "lte":
      return actual <= expected;
    case "gt":
      return actual > expected;
    case "gte":
      return actual >= expected;
    default:
      return null;
  }
}

const TYPE_FIELDS = {
  "card-type": "cardTypes",
  supertype: "supertypes",
  subtype: "subtypes",
  color: "colors",
} as const;

/**
 * Evaluate a single declaration predicate against a card face and card-level context.
 * Returns `null` when the predicate kind or operator is outside deterministic support.
 */
export function evaluatePredicate(
  predicate: SelectorPredicate,
  face: CardFaceProfile,
  cardOracleId: string,
  context: SelectorEvalContext = {},
): boolean | null {
  const { kind } = predicate;
  if (kind === "any-object") return true;

  if (kind === "object-kind") {
    const val = String(predicate.value ?? "");
    if (val === "card") return true;
    if (val === "permanent") {
      return ["Artifact", "Battle", "Creature", "Enchantment", "Land", "Planeswalker"].some((t) =>
        face.cardTypes.includes(t),
      );
    }
    if (val === "spell") return !face.cardTypes.includes("Land");
    return null;
  }

  if (kind === "token") {
    // Printed deck cards in library/hand/battlefield candidate pools are nontoken objects.
    return predicate.value === false;
  }

  if (kind === "source-relation") {
    if (predicate.value === "source")
      return context.sourceOracleId ? cardOracleId === context.sourceOracleId : null;
    if (predicate.value === "other-than-source")
      return context.sourceOracleId ? cardOracleId !== context.sourceOracleId : null;
    if (predicate.value === "event-object") return true;
    return null;
  }

  if (
    kind === "numeric" &&
    typeof predicate.value === "number" &&
    predicate.field &&
    predicate.comparison
  ) {
    let actual: number | null = null;
    if (predicate.field === "mana-value") {
      actual = context.manaValue ?? null;
    } else if (predicate.field === "power") {
      if (!face.cardTypes.includes("Creature")) return false;
      actual = parseNumeric(face.power);
    } else if (predicate.field === "toughness") {
      if (!face.cardTypes.includes("Creature")) return false;
      actual = parseNumeric(face.toughness);
    }
    if (actual === null) return null;
    return compareNumeric(actual, predicate.comparison, predicate.value);
  }

  if (kind === "keyword" && typeof predicate.value === "string") {
    if (!context.keywords) return null;
    const operator = predicate.operator ?? "is";
    if (operator !== "is" && operator !== "is-not") return null;
    const target = predicate.value.toLowerCase();
    const present = context.keywords.some((k) => k.toLowerCase() === target);
    return operator === "is" ? present : !present;
  }

  // @35 card-part predicate (CR 715.2 / 715.4: cards with an Adventure part in any zone).
  if (kind === "card-part" && predicate.value === "adventure") {
    if (!context.layout) return null;
    const operator = predicate.operator ?? "is";
    if (operator !== "is" && operator !== "is-not") return null;
    const present = context.layout === "adventure";
    return operator === "is" ? present : !present;
  }

  // @31 numeric-quantity predicate against commander maximum mana value when supplied.
  if (
    kind === "numeric-quantity" &&
    predicate.field &&
    predicate.comparison &&
    typeof context.commanderMaxManaValue === "number"
  ) {
    let actual: number | null = null;
    if (predicate.field === "mana-value") actual = context.manaValue ?? null;
    else if (predicate.field === "power") actual = parseNumeric(face.power);
    else if (predicate.field === "toughness") actual = parseNumeric(face.toughness);
    if (actual === null) return null;
    return compareNumeric(actual, predicate.comparison, context.commanderMaxManaValue);
  }

  const field = TYPE_FIELDS[kind as keyof typeof TYPE_FIELDS];
  if (!field || typeof predicate.value !== "string") return null;
  const operator = predicate.operator ?? "is";
  if (operator !== "is" && operator !== "is-not") return null;
  const present = face[field].includes(predicate.value);
  return operator === "is" ? present : !present;
}

/**
 * Evaluate a disjunctive-normal selector (`anyOf` of `allOf`) against one face.
 * Returns `null` if any branch contains an unsupported predicate and no branch deterministically passed.
 */
export function matchesSelectorOnFace(
  selector: SelectorAst,
  face: CardFaceProfile,
  cardOracleId: string,
  context: SelectorEvalContext = {},
): boolean | null {
  let hasUnsupported = false;
  for (const branch of selector.anyOf) {
    let branchFalse = false;
    let branchUnknown = false;
    for (const predicate of branch.allOf) {
      const verdict = evaluatePredicate(predicate, face, cardOracleId, context);
      if (verdict === false) {
        branchFalse = true;
        break;
      }
      if (verdict === null) {
        branchUnknown = true;
      }
    }
    if (!branchFalse && !branchUnknown) return true;
    if (!branchFalse && branchUnknown) hasUnsupported = true;
  }
  return hasUnsupported ? null : false;
}

/**
 * Determine which faces of a card can be queried in a given zone.
 * - `modal_dfc` (CR 712.8a): in `library`/`graveyard`/`exile`/`command`, a double-faced card has ONLY its
 *   front face characteristics (so library land-searches cannot match a spell-front/land-back MDFC);
 *   in `hand`/`stack`/`battlefield` (or unspecified play-ability checks) both faces are queryable.
 * - `adventure` (CR 715.4): only on `stack` or in `hand` (castable face selection) is the Adventure face
 *   queryable; in `library`/`graveyard`/`exile`/`command`/`battlefield` only face 0 exists.
 * - `split` (CR 709.4): both halves exist in every non-battlefield zone; on `battlefield` only face 0 applies.
 * - `transform` / `meld`: only face 0 exists off-battlefield; on battlefield front/transformed may exist,
 *   defaulting to face 0 for static deck pools.
 */
const FRONT_FACE_ONLY_NON_PLAY_ZONES = new Set(["library", "graveyard", "exile", "command"]);

export function queryableFacesForZone(
  card: Pick<CardFactProfile, "layout" | "faces">,
  zone?: string,
): CardFaceProfile[] {
  const front = card.faces.find((face) => face.faceIndex === 0);
  if (!front) return [];
  if (card.layout === "modal_dfc") {
    return zone && FRONT_FACE_ONLY_NON_PLAY_ZONES.has(zone) ? [front] : card.faces;
  }
  if (card.layout === "adventure") {
    return zone && (FRONT_FACE_ONLY_NON_PLAY_ZONES.has(zone) || zone === "battlefield")
      ? [front]
      : card.faces;
  }
  if (card.layout === "split" && zone !== "battlefield") {
    return card.faces;
  }
  return [front];
}

/**
 * Evaluate a selector across the zone-appropriate faces of a card.
 */
export function matchesSelectorOnCard(
  selector: SelectorAst,
  card: Pick<CardFactProfile, "oracleId" | "layout" | "manaValue" | "faces"> & {
    keywords?: readonly string[];
  },
  context: SelectorEvalContext = {},
): boolean | null {
  const faces = queryableFacesForZone(card, context.zone);
  if (faces.length === 0) return null;
  const useFaceMvOnStack =
    context.zone === "stack" &&
    (card.layout === "split" || card.layout === "adventure" || card.layout === "modal_dfc");
  let hasUnsupported = false;
  for (const face of faces) {
    const faceMv = useFaceMvOnStack ? manaValueFromCost(face.manaCost) : null;
    const verdict = matchesSelectorOnFace(selector, face, card.oracleId, {
      ...context,
      layout: card.layout,
      manaValue: faceMv ?? card.manaValue,
      keywords: context.keywords ?? card.keywords,
    });
    if (verdict === true) return true;
    if (verdict === null) hasUnsupported = true;
  }
  return hasUnsupported ? null : false;
}
