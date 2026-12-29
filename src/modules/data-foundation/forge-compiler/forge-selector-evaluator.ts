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
  /**
   * - `"upper-bound"` (default, used by M1 B-01 tutor search pools): `null` counts as a match (`typed-upper-bound`).
   * - `"strict-synergy"` (used by M2 S-21): three-state evaluation returning `"unconditional"`,
   *   `"conditional"` (static predicates match, only dynamic board-state predicates remain), or rejected.
   */
  mode?: "upper-bound" | "strict-synergy";
  /**
   * Lowercased dominant creature subtypes inferred for the current deck (e.g., `"zombie"`, `"elf"`).
   * Used in `"strict-synergy"` mode to evaluate `"Choose a creature type"` (`ChosenType`) selectors
   * as `"conditional"` matches rather than rejecting all tribal payoffs.
   */
  dominantCreatureSubtypes?: ReadonlySet<string>;
};

export type ForgeSelectorStrictMatch = {
  oracleId: string;
  tier: "unconditional" | "conditional";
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

const NONTOKEN_RAW_QUALIFIER_RX = /^(?:!token|nontoken)$/i;
const CHOSEN_TYPE_RAW_QUALIFIER_RX = /^ChosenType$/i;

function isDynamicBoardStatePredicate(predicate: ForgeSelectorPredicate): boolean {
  if (predicate.kind === "state") return true;
  if (predicate.kind === "numeric") {
    return (
      predicate.field === "counters" ||
      predicate.field === "power" ||
      predicate.field === "toughness"
    );
  }
  return false;
}

function branchHasSubstantivePredicate(allOf: readonly ForgeSelectorPredicate[]): boolean {
  return allOf.some((p) => {
    if (p.kind === "any-object" || p.kind === "source-relation") return false;
    if (p.kind === "object-kind" && p.operator === "is" && p.value === "card") return false;
    return true;
  });
}

/**
 * Three-state strict evaluation for S-21 synergy detection:
 * - `"unconditional"`: all predicates on at least one branch evaluate to `true` (no unresolved qualifiers, not bare `any-object`).
 * - `"conditional"`: static predicates all match, no unresolved `rawQualifiers`, only dynamic board-state predicates (`attacking`, `tapped`, `counters`, `*` P/T) are unknown.
 * - `null`: rejected (false, unresolved `rawQualifiers`, hand self-selection, or bare `any-object`).
 */
export function evaluateForgeSelectorStrictOnCard(
  selector: ForgeSelectorAst,
  card: Pick<CardFactProfile, "oracleId" | "layout" | "manaValue" | "keywords" | "faces">,
  context: ForgeSelectorEvalContext = {},
): "unconditional" | "conditional" | null {
  if (selector.isPlayerSelector || selector.anyOf.length === 0) return null;
  const faces = queryableForgeFacesForZone(card, context.zone);
  if (faces.length === 0) return null;

  let best: "unconditional" | "conditional" | null = null;
  for (const face of faces) {
    for (const branch of selector.anyOf) {
      const hasChosenType = branch.rawQualifiers.some((q) =>
        CHOSEN_TYPE_RAW_QUALIFIER_RX.test(q.trim()),
      );
      // Reject branches with unresolved rawQualifiers (excluding `!token`/`nonToken`, and `ChosenType` when dominant subtypes exist)
      const unresolvedRaw = branch.rawQualifiers.filter(
        (q) =>
          !NONTOKEN_RAW_QUALIFIER_RX.test(q.trim()) &&
          !CHOSEN_TYPE_RAW_QUALIFIER_RX.test(q.trim()),
      );
      if (unresolvedRaw.length > 0) continue;
      if (hasChosenType) {
        const dom = context.dominantCreatureSubtypes;
        if (!dom || dom.size === 0) continue;
        const isChangeling = card.keywords.some((k) => k.toLowerCase().trim() === "changeling");
        const matchesChosen =
          isChangeling || face.subtypes.some((s) => dom.has(s.toLowerCase()));
        if (!matchesChosen) continue;
      }
      // Reject bare `any-object` / unconstrained `Card` branches (e.g., Scroll Rack `Card.YouOwn`)
      if (!hasChosenType && !branchHasSubstantivePredicate(branch.allOf)) continue;

      let branchFalse = false;
      let branchRejected = false;
      let branchDynamic = hasChosenType;
      for (const pred of branch.allOf) {
        const v = evaluateForgePredicate(pred, face, card, context);
        if (v === false) {
          branchFalse = true;
          break;
        }
        if (v === null) {
          if (isDynamicBoardStatePredicate(pred)) {
            branchDynamic = true;
          } else {
            branchRejected = true;
            break;
          }
        }
      }
      if (branchFalse || branchRejected) continue;
      if (!branchDynamic) return "unconditional";
      best = "conditional";
    }
  }
  return best;
}

/**
 * Evaluate a `ForgeSelectorAst@1` across an entire deck pool, returning matching oracle IDs,
 * per-card match tiers, and whether the evaluation is `exact` vs `typed-upper-bound`.
 */
export function evaluateForgeSelectorPool(
  selector: ForgeSelectorAst,
  candidates: readonly CardFactProfile[],
  context: ForgeSelectorEvalContext = {},
): {
  matchingOracleIds: string[];
  matches: ForgeSelectorStrictMatch[];
  status: "exact" | "typed-upper-bound";
} {
  const matchingOracleIds: string[] = [];
  const matches: ForgeSelectorStrictMatch[] = [];
  let hasUnknown = false;

  if (context.mode === "strict-synergy") {
    for (const card of candidates) {
      const tier = evaluateForgeSelectorStrictOnCard(selector, card, context);
      if (tier !== null) {
        matchingOracleIds.push(card.oracleId);
        matches.push({ oracleId: card.oracleId, tier });
        if (tier === "conditional") hasUnknown = true;
      }
    }
    return {
      matchingOracleIds,
      matches,
      status: hasUnknown ? "typed-upper-bound" : "exact",
    };
  }

  for (const card of candidates) {
    const verdict = matchesForgeSelectorOnCard(selector, card, context);
    if (verdict === true) {
      matchingOracleIds.push(card.oracleId);
      matches.push({ oracleId: card.oracleId, tier: "unconditional" });
    } else if (verdict === null) {
      hasUnknown = true;
      matchingOracleIds.push(card.oracleId);
      matches.push({ oracleId: card.oracleId, tier: "conditional" });
    }
  }

  return {
    matchingOracleIds,
    matches,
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
