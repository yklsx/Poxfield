/**
 * Native deterministic evaluator for `ForgeSelectorAst@1` against `CardFactProfile`.
 *
 * Shared across M1 (`B-01` tutor search pools & cost reductions), M2 (`S-21` synergy targets),
 * and M3 (`access/` tutor acquisition windows).
 *
 * Key advantages over the legacy selector evaluator:
 * - First-class distinction between `printed-mana-cost` (`ManaCost0` / `ManaCost1` -> exact `{0}` / `{1}`
 *   matching for Urza's Saga!) and `mana-value` (`cmcLE3` / `cmcEQ0`).
 * - Respects CR 709 (Split), CR 712 (MDFC/Transform), and CR 715 (Adventure) zone-face visibility.
 * - Handles `object-kind`, `card-type`, `supertype`, `subtype`, `color` (including `C` and `Multi`),
 *   `token`, `keyword`, `numeric`, and `source-relation` natively.
 */
import type { CardFaceProfile, CardFactProfile } from "@/lib/workflow/contracts";
import type { ForgeSelectorAst, ForgeSelectorPredicate } from "./contracts";

export type ForgeSelectorEvalContext = {
  sourceOracleId?: string;
  zone?: "library" | "hand" | "battlefield" | "graveyard" | "exile" | "command" | "stack" | string;
  commanderMaxManaValue?: number;
};

const PERMANENT_TYPES = new Set([
  "Artifact",
  "Battle",
  "Creature",
  "Enchantment",
  "Land",
  "Planeswalker",
]);

const FRONT_FACE_ONLY_NON_PLAY_ZONES = new Set(["library", "graveyard", "exile", "command"]);

function parseInteger(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  return Number.parseInt(trimmed, 10);
}

function compareNum(
  actual: number,
  cmp: "eq" | "lt" | "lte" | "gt" | "gte",
  expected: number,
): boolean {
  switch (cmp) {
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
  }
}

/**
 * Check exact printed mana cost matching Forge's `ManaCost0`, `ManaCost1`, `ManaCost2`
 * (e.g., Urza's Saga searches for artifacts with mana cost `{0}` or `{1}`, NOT `{X}` or `{W}`!).
 */
function matchesPrintedManaCost(
  faceManaCost: string | null | undefined,
  expectedGeneric: number,
): boolean {
  if (!faceManaCost) return false;
  return faceManaCost.trim() === `{${expectedGeneric}}`;
}

export function queryableForgeFacesForZone(
  card: Pick<CardFactProfile, "layout" | "faces">,
  zone?: string,
): CardFaceProfile[] {
  const front = card.faces.find((f) => f.faceIndex === 0) ?? card.faces[0];
  if (!front) return [];
  if (card.layout === "modal_dfc") {
    return zone && FRONT_FACE_ONLY_NON_PLAY_ZONES.has(zone) ? [front] : [...card.faces];
  }
  if (card.layout === "adventure") {
    return zone && (FRONT_FACE_ONLY_NON_PLAY_ZONES.has(zone) || zone === "battlefield")
      ? [front]
      : [...card.faces];
  }
  if (card.layout === "split" && zone !== "battlefield") {
    return [...card.faces];
  }
  return [front];
}

export function evaluateForgePredicate(
  predicate: ForgeSelectorPredicate,
  face: CardFaceProfile,
  card: Pick<CardFactProfile, "oracleId" | "layout" | "manaValue" | "keywords">,
  context: ForgeSelectorEvalContext = {},
): boolean | null {
  switch (predicate.kind) {
    case "any-object":
      return true;

    case "object-kind": {
      let match = false;
      if (predicate.value === "card") match = true;
      else if (predicate.value === "permanent") {
        match = face.cardTypes.some((t) => PERMANENT_TYPES.has(t));
      } else if (predicate.value === "spell") {
        match = !face.cardTypes.includes("Land");
      }
      return predicate.operator === "is" ? match : !match;
    }

    case "card-type": {
      const present = face.cardTypes.includes(predicate.value);
      return predicate.operator === "is" ? present : !present;
    }

    case "supertype": {
      const present = face.supertypes.includes(predicate.value);
      return predicate.operator === "is" ? present : !present;
    }

    case "subtype": {
      const target = predicate.value.toLowerCase();
      const present = face.subtypes.some((s) => s.toLowerCase() === target);
      return predicate.operator === "is" ? present : !present;
    }

    case "color": {
      let present = false;
      if (predicate.value === "C") present = face.colors.length === 0;
      else if (predicate.value === "Multi") present = face.colors.length >= 2;
      else present = face.colors.includes(predicate.value);
      return predicate.operator === "is" ? present : !present;
    }

    case "token":
      // Printed deck cards are nontoken objects.
      return predicate.value === false;

    case "source-relation":
      if (predicate.value === "source") {
        return context.sourceOracleId ? card.oracleId === context.sourceOracleId : null;
      }
      if (predicate.value === "other-than-source") {
        return context.sourceOracleId ? card.oracleId !== context.sourceOracleId : null;
      }
      return null;

    case "numeric": {
      if (predicate.field === "printed-mana-cost") {
        return predicate.comparison === "eq"
          ? matchesPrintedManaCost(face.manaCost, predicate.value)
          : null;
      }
      if (predicate.field === "mana-value") {
        return compareNum(card.manaValue, predicate.comparison, predicate.value);
      }
      if (predicate.field === "power") {
        if (!face.cardTypes.includes("Creature")) return false;
        const p = parseInteger(face.power);
        return p === null ? null : compareNum(p, predicate.comparison, predicate.value);
      }
      if (predicate.field === "toughness") {
        if (!face.cardTypes.includes("Creature")) return false;
        const t = parseInteger(face.toughness);
        return t === null ? null : compareNum(t, predicate.comparison, predicate.value);
      }
      // `counters` is runtime board state, unknown statically in decklist pool
      return null;
    }

    case "keyword": {
      const target = predicate.value.toLowerCase();
      const present = card.keywords.some((k) => k.toLowerCase().replace(/\s+/g, "") === target);
      return predicate.operator === "is" ? present : !present;
    }

    case "state":
      if (predicate.value === "historic") {
        const isHist =
          face.supertypes.includes("Legendary") ||
          face.cardTypes.includes("Artifact") ||
          face.subtypes.includes("Saga");
        return predicate.operator === "is" ? isHist : !isHist;
      }
      // Board states like `tapped` / `attacking` are dynamic
      return null;
  }
}

/**
 * Evaluate a `ForgeSelectorAst@1` against a card in the specified zone.
 * Returns `true` if guaranteed match, `false` if guaranteed non-match, or `null` if runtime/unknown qualifiers remain.
 */
export function matchesForgeSelectorOnCard(
  selector: ForgeSelectorAst,
  card: Pick<CardFactProfile, "oracleId" | "layout" | "manaValue" | "keywords" | "faces">,
  context: ForgeSelectorEvalContext = {},
): boolean | null {
  if (selector.isPlayerSelector || selector.anyOf.length === 0) return false;
  const faces = queryableForgeFacesForZone(card, context.zone);
  if (faces.length === 0) return false;

  let hasUnknown = false;
  for (const face of faces) {
    for (const branch of selector.anyOf) {
      let branchFalse = false;
      let branchUnknown = branch.rawQualifiers.length > 0;
      for (const pred of branch.allOf) {
        const v = evaluateForgePredicate(pred, face, card, context);
        if (v === false) {
          branchFalse = true;
          break;
        }
        if (v === null) branchUnknown = true;
      }
      if (!branchFalse && !branchUnknown) return true;
      if (!branchFalse && branchUnknown) hasUnknown = true;
    }
  }
  return hasUnknown ? null : false;
}

/**
 * Evaluate a `ForgeSelectorAst@1` across an entire deck pool, returning matching oracle IDs
 * and whether the evaluation is `exact` vs `typed-upper-bound` (when dynamic/unknown qualifiers remain).
 */
export function evaluateForgeSelectorPool(
  selector: ForgeSelectorAst,
  candidates: readonly CardFactProfile[],
  context: ForgeSelectorEvalContext = {},
): { matchingOracleIds: string[]; status: "exact" | "typed-upper-bound" } {
  const matchingOracleIds: string[] = [];
  let hasUnknown = false;

  for (const card of candidates) {
    const verdict = matchesForgeSelectorOnCard(selector, card, context);
    if (verdict === true) {
      matchingOracleIds.push(card.oracleId);
    } else if (verdict === null) {
      hasUnknown = true;
      matchingOracleIds.push(card.oracleId);
    }
  }

  return {
    matchingOracleIds,
    status: hasUnknown ? "typed-upper-bound" : "exact",
  };
}

/**
 * Quick structural check: does a `ForgeSelectorAst@1` only match Lands (or basic land subtypes)?
 */
export function forgeSelectorTargetsLandsOnly(selector: ForgeSelectorAst | undefined): boolean {
  if (!selector || selector.anyOf.length === 0) return false;
  const landSubtypes = new Set([
    "Plains",
    "Island",
    "Swamp",
    "Mountain",
    "Forest",
    "Gate",
    "Desert",
    "Locus",
    "Cave",
    "Town",
    "Sphere",
    "Lair",
    "Urza's",
  ]);
  return selector.anyOf.every((br) =>
    br.allOf.some(
      (p) =>
        (p.kind === "card-type" && p.operator === "is" && p.value === "Land") ||
        (p.kind === "subtype" && p.operator === "is" && landSubtypes.has(p.value)),
    ),
  );
}
