/**
 * Exact `ForgeTokenSpec` vs `ForgeSelectorAst` matching (zero English regex guessing).
 *
 * Supports `token`, `object-kind`, `card-type`, `supertype`, `subtype` (with CR 702.73a Changeling),
 * `color`, `keyword`, and `numeric` (`power` and `toughness`).
 */
import type {
  ForgeSelectorAst,
  ForgeTokenSpec,
} from "@/modules/data-foundation/forge-compiler/contracts";

const NON_CREATURE_SUBTYPES = new Set([
  // Land subtypes
  "plains",
  "island",
  "swamp",
  "mountain",
  "forest",
  "gate",
  "desert",
  "lair",
  "locus",
  "mine",
  "power-plant",
  "sphere",
  "tower",
  "urza's",
  "cave",
  "town",
  // Artifact / Enchantment / Spell subtypes
  "equipment",
  "vehicle",
  "treasure",
  "food",
  "clue",
  "blood",
  "powerstone",
  "map",
  "junk",
  "incubator",
  "aura",
  "saga",
  "shrine",
  "curse",
  "cartouche",
  "class",
  "case",
  "room",
  "role",
  "background",
  "rune",
  "arcane",
  "lesson",
  "trap",
  "adventure",
]);

const NONTOKEN_RAW_QUALIFIER_RX = /^(?:!token|nontoken)$/i;
const CHOSEN_TYPE_RAW_QUALIFIER_RX = /^ChosenType$/i;

function compareInt(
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

export type TokenMatchOptions = {
  /** When true, reject bare `any-object` branches or branches with unresolved `rawQualifiers`. */
  strict?: boolean;
  /** Lowercased dominant creature subtypes for evaluating `ChosenType` selectors. */
  dominantCreatureSubtypes?: ReadonlySet<string>;
};

/**
 * Check whether a `ForgeTokenSpec` matches a `ForgeSelectorAst`.
 */
export function tokenSpecMatchesSelector(
  spec: ForgeTokenSpec,
  selector: ForgeSelectorAst | undefined,
  options?: TokenMatchOptions,
): boolean {
  if (!selector || selector.anyOf.length === 0) return !options?.strict;
  const hasChangeling = spec.keywords.some((k) => k.toLowerCase().trim() === "changeling");

  for (const branch of selector.anyOf) {
    if (branch.perspective === "opponent") continue;
    // A token never satisfies `!token` / `nonToken`
    if (branch.rawQualifiers.some((q) => NONTOKEN_RAW_QUALIFIER_RX.test(q.trim()))) continue;
    const hasChosenType = branch.rawQualifiers.some((q) =>
      CHOSEN_TYPE_RAW_QUALIFIER_RX.test(q.trim()),
    );
    if (hasChosenType) {
      const dom = options?.dominantCreatureSubtypes;
      if (!dom || dom.size === 0) continue;
      const matchesChosen =
        hasChangeling || spec.subtypes.some((s) => dom.has(s.toLowerCase()));
      if (!matchesChosen) continue;
    }
    if (options?.strict) {
      const unresolvedRaw = branch.rawQualifiers.filter(
        (q) => !CHOSEN_TYPE_RAW_QUALIFIER_RX.test(q.trim()),
      );
      if (unresolvedRaw.length > 0) continue;
      const hasSubstantive =
        hasChosenType ||
        branch.allOf.some(
          (p) =>
            p.kind !== "any-object" &&
            p.kind !== "source-relation" &&
            !(p.kind === "object-kind" && p.operator === "is" && p.value === "card"),
        );
      if (!hasSubstantive) continue;
    }

    let branchOk = true;
    for (const pred of branch.allOf) {
      if (pred.kind === "any-object") continue;
      if (pred.kind === "token") {
        if (!pred.value) {
          branchOk = false;
          break;
        }
      } else if (pred.kind === "object-kind") {
        const isPerm = spec.cardTypes.some((t) =>
          ["Artifact", "Creature", "Enchantment", "Land", "Planeswalker", "Battle"].includes(t),
        );
        const match = pred.value === "permanent" ? isPerm : pred.value === "card";
        if (pred.operator === "is" ? !match : match) {
          branchOk = false;
          break;
        }
      } else if (pred.kind === "card-type") {
        const has = spec.cardTypes.includes(pred.value);
        if (pred.operator === "is" ? !has : has) {
          branchOk = false;
          break;
        }
      } else if (pred.kind === "supertype") {
        const has = spec.supertypes.includes(pred.value);
        if (pred.operator === "is" ? !has : has) {
          branchOk = false;
          break;
        }
      } else if (pred.kind === "subtype") {
        const target = pred.value.toLowerCase();
        const has =
          spec.subtypes.some((s) => s.toLowerCase() === target) ||
          (hasChangeling && !NON_CREATURE_SUBTYPES.has(target));
        if (pred.operator === "is" ? !has : has) {
          branchOk = false;
          break;
        }
      } else if (pred.kind === "keyword") {
        const target = pred.value.toLowerCase().replace(/\s+/g, "");
        const has = spec.keywords.some((k) => k.toLowerCase().replace(/\s+/g, "") === target);
        if (pred.operator === "is" ? !has : has) {
          branchOk = false;
          break;
        }
      } else if (pred.kind === "color") {
        const has =
          pred.value === "C"
            ? spec.colors.length === 0
            : pred.value === "Multi"
              ? spec.colors.length >= 2
              : spec.colors.includes(pred.value);
        if (pred.operator === "is" ? !has : has) {
          branchOk = false;
          break;
        }
      } else if (pred.kind === "numeric") {
        if (pred.field === "power") {
          if (spec.power !== null && /^-?\d+$/.test(spec.power)) {
            if (!compareInt(Number.parseInt(spec.power, 10), pred.comparison, pred.value)) {
              branchOk = false;
              break;
            }
          } else if (options?.strict) {
            branchOk = false;
            break;
          }
        } else if (pred.field === "toughness") {
          if (spec.toughness !== null && /^-?\d+$/.test(spec.toughness)) {
            if (!compareInt(Number.parseInt(spec.toughness, 10), pred.comparison, pred.value)) {
              branchOk = false;
              break;
            }
          } else if (options?.strict) {
            branchOk = false;
            break;
          }
        }
      }
    }
    if (branchOk) return true;
  }
  return false;
}
