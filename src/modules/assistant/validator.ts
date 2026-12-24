import type Database from "better-sqlite3";
import type { CardRow } from "@/lib/cards";
import { isGameChangerName, isPermanentFastManaGameChangerName } from "@/lib/game-changers";
import type { AssistantAnalysisPack } from "@/modules/deck-analysis/04-report/contracts";
import {
  assistantDeterministicDeltaSchema,
  assistantValidationResultSchema,
  type AssistantBanCategory,
  type AssistantBudgetConstraint,
  type AssistantDeterministicDelta,
  type AssistantImpactWarning,
  type AssistantSwapQuantityItem,
  type AssistantValidationIssue,
  type AssistantValidationResult,
} from "./contracts";
import { isCardAlwaysTappedLand, isCardUtilityTappedLand } from "./retrieval/derived-index";

const WORD_NUMBERS: Record<string, number> = {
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

function parseJsonArray(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const val = JSON.parse(raw);
    return Array.isArray(val) ? val : [];
  } catch {
    return [];
  }
}

function parsePriceUsd(raw: string | null): number | null {
  if (raw === null || raw === undefined || raw.trim() === "") return null;
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? Math.round(num * 100) / 100 : null;
}

function copyLimitForCard(typeLine: string, oracleText: string): number {
  const frontType = typeLine.split("//")[0] ?? typeLine;
  if (/\bBasic\b/.test(frontType)) return Infinity;
  if (/A deck can have any number of cards named/i.test(oracleText)) return Infinity;
  const bounded = oracleText.match(/A deck can have up to (\d+|[a-z]+) cards named/i)?.[1];
  if (bounded) {
    const parsed = WORD_NUMBERS[bounded.toLowerCase()] ?? Number(bounded);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 1;
}

/**
 * Compute deterministic risk warnings for cutting a card from the analyzed deck
 * (combos, discovered engines, synergy anchors, and core game plan paths).
 */
export function computeCutImpactWarnings(
  oracleId: string,
  pack: AssistantAnalysisPack,
  localCard?: { typeLine?: string | null; oracleText?: string | null },
): AssistantImpactWarning[] {
  const warnings: AssistantImpactWarning[] = [];
  const rosterCard = pack.deckRoster.find((c) => c.oracleId === oracleId);
  if (!rosterCard) return warnings;

  if (rosterCard.confirmedComboRouteIds.length > 0) {
    warnings.push({
      severity: "critical",
      code: "AFFECTS_CONFIRMED_COMBO",
      message: `Cutting ${rosterCard.name} disrupts ${rosterCard.confirmedComboRouteIds.length} confirmed combo route(s).`,
      oracleIds: [oracleId],
    });
  }

  const engines = (pack.retainedMechanisms.discoveredEngines ?? []).filter((eng) =>
    eng.members.some((m) => m.oracleId === oracleId),
  );
  if (engines.length > 0) {
    warnings.push({
      severity: "warning",
      code: "AFFECTS_DISCOVERED_ENGINE",
      message: `Cutting ${rosterCard.name} affects accepted engine(s): ${engines.map((e) => e.title).join(", ")}.`,
      oracleIds: [oracleId],
    });
  }

  const isAnchor = (pack.retainedMechanisms.synergyAnchors ?? []).some(
    (a) => a.card.oracleId === oracleId,
  );
  if (isAnchor || rosterCard.synergyHubSupportCount >= 4) {
    warnings.push({
      severity: "warning",
      code: "AFFECTS_SYNERGY_ANCHOR",
      message: `${rosterCard.name} is a synergy hub supporting ${rosterCard.synergyHubSupportCount} active synergy relation(s).`,
      oracleIds: [oracleId],
    });
  }

  // Only warn for focused synergy groups or functional utility lands;
  // deck-wide generic triggers (50-70 cards) would otherwise spam every cut with noise.
  const supportedGroups = pack.retainedMechanisms.synergyGroups.filter((g) => {
    const isFocused = g.specificity ? g.specificity === "focused" : g.memberCards.length <= 16;
    return (
      g.activeSupportCount > 0 &&
      isFocused &&
      g.memberCards.some((m) => m.oracleId === oracleId)
    );
  });
  const isUtilityLand =
    rosterCard.isAlwaysTappedLand &&
    localCard?.oracleText &&
    isCardUtilityTappedLand(localCard.typeLine ?? rosterCard.typeLine, localCard.oracleText);
  if (supportedGroups.length > 0 || isUtilityLand) {
    const groupTargets = [...new Set(supportedGroups.map((g) => g.target.name))].slice(0, 3);
    warnings.push({
      severity: "warning",
      code: "AFFECTS_SYNERGY_FUEL",
      message: isUtilityLand
        ? `${rosterCard.name} is a functional utility land (not a vanilla tapland)${groupTargets.length > 0 ? ` fueling ${groupTargets.join(", ")}` : ""}.`
        : `${rosterCard.name} actively fuels ${supportedGroups.length} synergy group(s) (supporting ${groupTargets.join(", ")}).`,
      oracleIds: [oracleId],
    });
  }

  if (rosterCard.planPathIds.length > 0) {
    warnings.push({
      severity: "info",
      code: "AFFECTS_GAME_PLAN",
      message: `${rosterCard.name} is referenced by ${rosterCard.planPathIds.length} game-plan path(s).`,
      oracleIds: [oracleId],
    });
  }

  return warnings;
}

export type SwapValidationInput = {
  db: Database.Database;
  pack: AssistantAnalysisPack;
  cuts: readonly AssistantSwapQuantityItem[];
  adds: readonly AssistantSwapQuantityItem[];
  keepOracleIds: ReadonlySet<string>;
  banOracleIds: ReadonlySet<string>;
  banCategories?: ReadonlySet<AssistantBanCategory>;
  budget?: AssistantBudgetConstraint;
  hasCompanions?: boolean;
  bracketPolicyVersion: string;
  /** Optional current live deck counts when validating edits on top of a stale baseline analysis. */
  liveDeckCounts?: {
    commanders: ReadonlyMap<string, number>;
    mainboard: ReadonlyMap<string, number>;
  };
};

/**
 * Deterministic Commander construction, policy, singleton/copy-limit, keep/ban,
 * and closed-world USD budget validator + structural delta calculator.
 * Works identically for a single SwapPlan, a multi-plan selection, or a custom user edit.
 */
export function validateSwapSelection(input: SwapValidationInput): {
  validation: AssistantValidationResult;
  delta: AssistantDeterministicDelta;
} {
  const { db, pack, cuts, adds, keepOracleIds, banOracleIds, budget, hasCompanions } = input;
  const errors: AssistantValidationIssue[] = [];
  const warnings: AssistantImpactWarning[] = [];

  const priceDateRow = db
    .prepare("SELECT value FROM meta WHERE key = 'bulk_updated_at'")
    .get() as { value?: string } | undefined;
  const priceSnapshotDate = priceDateRow?.value ?? null;

  const allowedColors = new Set<string>(pack.assistantConstraints.allowedColorIdentity);
  const commanderIds = new Set<string>(pack.deckIdentity.commanders.map((c) => c.oracleId));

  // Build current counts by oracleId (commanders vs mainboard), preferring live deck counts when provided.
  const cmdQty = new Map<string, number>();
  const mainQty = new Map<string, number>();
  if (input.liveDeckCounts) {
    for (const [oid, qty] of input.liveDeckCounts.commanders) {
      if (qty > 0) cmdQty.set(oid, (cmdQty.get(oid) ?? 0) + qty);
    }
    for (const [oid, qty] of input.liveDeckCounts.mainboard) {
      if (qty > 0) mainQty.set(oid, (mainQty.get(oid) ?? 0) + qty);
    }
  } else {
    for (const card of pack.deckRoster) {
      if (card.zone === "command") {
        cmdQty.set(card.oracleId, (cmdQty.get(card.oracleId) ?? 0) + card.quantity);
      } else {
        mainQty.set(card.oracleId, (mainQty.get(card.oracleId) ?? 0) + card.quantity);
      }
    }
  }

  // Load local SQLite facts for every card involved (live deck + baseline roster + cuts + adds)
  const allOracleIds = [
    ...new Set([
      ...cmdQty.keys(),
      ...mainQty.keys(),
      ...pack.deckRoster.map((c) => c.oracleId),
      ...cuts.map((c) => c.oracleId),
      ...adds.map((c) => c.oracleId),
    ]),
  ];
  const placeholders = allOracleIds.map(() => "?").join(",");
  const cardRows =
    allOracleIds.length > 0
      ? (db
          .prepare(`SELECT * FROM cards WHERE oracle_id IN (${placeholders})`)
          .all(...allOracleIds) as CardRow[])
      : [];
  const cardByOracle = new Map(cardRows.map((row) => [row.oracle_id, row]));

  // Aggregate cuts and adds
  const aggCuts = new Map<string, { name: string; quantity: number }>();
  for (const item of cuts) {
    const prev = aggCuts.get(item.oracleId);
    aggCuts.set(item.oracleId, {
      name: item.name,
      quantity: (prev?.quantity ?? 0) + item.quantity,
    });
  }
  const aggAdds = new Map<string, { name: string; quantity: number }>();
  for (const item of adds) {
    const prev = aggAdds.get(item.oracleId);
    aggAdds.set(item.oracleId, {
      name: item.name,
      quantity: (prev?.quantity ?? 0) + item.quantity,
    });
  }

  const totalCutQuantity = [...aggCuts.values()].reduce((s, x) => s + x.quantity, 0);
  const totalAddQuantity = [...aggAdds.values()].reduce((s, x) => s + x.quantity, 0);

  if (totalCutQuantity !== totalAddQuantity) {
    errors.push({
      code: "SWAP_COUNT_IMBALANCE",
      message: `Selected cuts (${totalCutQuantity}) must equal selected additions (${totalAddQuantity}) to preserve deck size.`,
      oracleIds: [],
    });
  }

  // Check cuts against commanders, keepOracleIds, and mainboard stock
  const nextMainQty = new Map(mainQty);
  for (const [oracleId, cut] of aggCuts) {
    if (commanderIds.has(oracleId)) {
      errors.push({
        code: "COMMANDER_PROTECTED",
        message: `Commander ${cut.name} cannot be removed by Assistant swaps.`,
        oracleIds: [oracleId],
      });
      continue;
    }
    if (keepOracleIds.has(oracleId)) {
      errors.push({
        code: "KEEP_CARD_PROTECTED",
        message: `${cut.name} is locked in your Keep list and cannot be removed.`,
        oracleIds: [oracleId],
      });
    }
    const available = nextMainQty.get(oracleId) ?? 0;
    if (cut.quantity > available) {
      errors.push({
        code: "CUT_EXCEEDS_STOCK",
        message: `Cannot cut ${cut.quantity}x ${cut.name}; only ${available} copy/copies exist in mainboard.`,
        oracleIds: [oracleId],
      });
    } else {
      const remaining = available - cut.quantity;
      if (remaining <= 0) nextMainQty.delete(oracleId);
      else nextMainQty.set(oracleId, remaining);
    }
    const cutRow = cardByOracle.get(oracleId);
    warnings.push(
      ...computeCutImpactWarnings(oracleId, pack, {
        typeLine: cutRow?.type_line,
        oracleText: cutRow?.oracle_text,
      }),
    );
  }

  // Check adds against local DB resolution, Commander legality, color identity, bans, budget, and copy limits
  let totalAddedUsdKnown = 0;
  let maxSingleAddedUsd: number | null = null;
  const unknownPriceAddOracleIds: string[] = [];

  for (const [oracleId, add] of aggAdds) {
    const row = cardByOracle.get(oracleId);
    if (!row) {
      errors.push({
        code: "UNRESOLVED_ADD_CARD",
        message: `Card ${add.name} (${oracleId}) could not be resolved in the active local card database.`,
        oracleIds: [oracleId],
      });
      continue;
    }
    if (row.legal_commander !== 1) {
      errors.push({
        code: "NOT_COMMANDER_LEGAL",
        message: `${row.name} is not legal in Commander in the active local snapshot.`,
        oracleIds: [oracleId],
      });
    }
    const identity = parseJsonArray(row.color_identity);
    if (identity.some((c) => !allowedColors.has(c))) {
      errors.push({
        code: "COLOR_IDENTITY_VIOLATION",
        message: `${row.name} (${identity.join("")}) is outside your commander's color identity (${pack.assistantConstraints.allowedColorIdentity.join("") || "C"}).`,
        oracleIds: [oracleId],
      });
    }
    if (banOracleIds.has(oracleId)) {
      errors.push({
        code: "BANNED_BY_USER",
        message: `${row.name} is on your user ban list.`,
        oracleIds: [oracleId],
      });
    }
    const isGc = isGameChangerName(row.name);
    const isFastManaGc = isPermanentFastManaGameChangerName(row.name);
    if (input.banCategories?.has("game-changers") && isGc) {
      errors.push({
        code: "BANNED_CATEGORY_GAME_CHANGER",
        message: `${row.name} is a 2026-12-14 Game Changer and disallowed by current constraints.`,
        oracleIds: [oracleId],
      });
    }
    if (input.banCategories?.has("permanent-fast-mana") && isFastManaGc) {
      errors.push({
        code: "BANNED_CATEGORY_FAST_MANA",
        message: `${row.name} is a Permanent Fast Mana Game Changer and disallowed by current constraints.`,
        oracleIds: [oracleId],
      });
    }
    if (isFastManaGc) {
      warnings.push({
        severity: "warning",
        code: "ADDS_PERMANENT_FAST_MANA",
        message: `Adding ${row.name} introduces a Permanent Fast Mana Game Changer (Bracket 4+ floor under 2026-12-14 rules).`,
        oracleIds: [oracleId],
      });
    } else if (isGc) {
      warnings.push({
        severity: "info",
        code: "ADDS_GAME_CHANGER",
        message: `Adding ${row.name} introduces a Game Changer under 2026-12-14 Bracket rules.`,
        oracleIds: [oracleId],
      });
    }

    const price = parsePriceUsd(row.price_usd);
    if (price === null) {
      unknownPriceAddOracleIds.push(oracleId);
      warnings.push({
        severity: budget ? "critical" : "info",
        code: "UNKNOWN_CARD_PRICE",
        message: `${row.name} has no USD price in the current local snapshot.`,
        oracleIds: [oracleId],
      });
    } else {
      totalAddedUsdKnown = Math.round((totalAddedUsdKnown + price * add.quantity) * 100) / 100;
      maxSingleAddedUsd = maxSingleAddedUsd === null ? price : Math.max(maxSingleAddedUsd, price);
      if (
        budget &&
        (budget.mode === "per-card-usd" || budget.mode === "both") &&
        budget.maxPerCardUsd !== undefined &&
        price > budget.maxPerCardUsd
      ) {
        errors.push({
          code: "PER_CARD_BUDGET_EXCEEDED",
          message: `${row.name} ($${price.toFixed(2)}) exceeds the per-card USD cap ($${budget.maxPerCardUsd.toFixed(2)}).`,
          oracleIds: [oracleId],
        });
      }
    }

    nextMainQty.set(oracleId, (nextMainQty.get(oracleId) ?? 0) + add.quantity);
  }

  // Closed-world USD hard budget verification
  if (budget) {
    if (unknownPriceAddOracleIds.length > 0) {
      errors.push({
        code: "BUDGET_UNKNOWN_PRICE",
        message: `${unknownPriceAddOracleIds.length} added card(s) have unknown USD snapshot prices and cannot pass a hard budget limit.`,
        oracleIds: unknownPriceAddOracleIds,
      });
    }
    if (
      (budget.mode === "total-added-usd" || budget.mode === "both") &&
      budget.maxTotalAddedUsd !== undefined &&
      totalAddedUsdKnown > budget.maxTotalAddedUsd
    ) {
      errors.push({
        code: "TOTAL_BUDGET_EXCEEDED",
        message: `Total added card cost ($${totalAddedUsdKnown.toFixed(2)}) exceeds your USD budget cap ($${budget.maxTotalAddedUsd.toFixed(2)}).`,
        oracleIds: [...aggAdds.keys()],
      });
    }
  }

  // Final total deck size & singleton/special copy-limit checks
  const combinedFinal = new Map<string, number>();
  for (const [oid, qty] of cmdQty) combinedFinal.set(oid, (combinedFinal.get(oid) ?? 0) + qty);
  for (const [oid, qty] of nextMainQty) combinedFinal.set(oid, (combinedFinal.get(oid) ?? 0) + qty);

  const finalTotalCards = [...combinedFinal.values()].reduce((s, q) => s + q, 0);
  if (finalTotalCards !== 100) {
    errors.push({
      code: "DECK_SIZE_NOT_100",
      message: `Resulting deck has ${finalTotalCards} cards; Commander requires exactly 100.`,
      oracleIds: [],
    });
  }

  for (const [oid, qty] of combinedFinal) {
    if (qty <= 1) continue;
    const row = cardByOracle.get(oid);
    const limit = row ? copyLimitForCard(row.type_line ?? "", row.oracle_text ?? "") : 1;
    if (qty > limit) {
      errors.push({
        code: "SINGLETON_VIOLATION",
        message: `${row?.name ?? oid} appears ${qty} times; its copy limit is ${limit}.`,
        oracleIds: [oid],
      });
    }
  }

  if (hasCompanions && aggAdds.size > 0) {
    warnings.push({
      severity: "warning",
      code: "COMPANION_REVIEW_REQUIRED",
      message: "This deck designates a Companion. Verify that added cards still satisfy your companion's deckbuilding restriction.",
      oracleIds: [...aggAdds.keys()],
    });
  }

  // Deterministic structural stats before vs after (NEVER predicts Power Score or full Bracket!)
  const computeStats = (entries: Map<string, number>) => {
    let landCount = 0;
    let alwaysTapped = 0;
    let nonlandCount = 0;
    let nonlandMvSum = 0;
    let gcCount = 0;
    let fastManaGcCount = 0;
    for (const [oid, qty] of entries) {
      const row = cardByOracle.get(oid);
      const roster = pack.deckRoster.find((c) => c.oracleId === oid);
      const typeLine = row?.type_line ?? roster?.typeLine ?? "";
      const oracleText = row?.oracle_text ?? "";
      const name = row?.name ?? roster?.name ?? "";
      const mv = row?.cmc ?? roster?.manaValue ?? 0;
      const frontType = typeLine.split("//")[0] ?? typeLine;
      const isLand = /\bLand\b/.test(frontType.split("—")[0] ?? frontType);
      if (isLand) {
        landCount += qty;
        if (row ? isCardAlwaysTappedLand(typeLine, oracleText) : roster?.isAlwaysTappedLand) {
          alwaysTapped += qty;
        }
      } else {
        nonlandCount += qty;
        nonlandMvSum += mv * qty;
      }
      if (isGameChangerName(name)) gcCount += qty;
      if (isPermanentFastManaGameChangerName(name)) fastManaGcCount += qty;
    }
    return {
      landCount,
      alwaysTapped,
      avgNonlandMv:
        nonlandCount > 0 ? Math.round((nonlandMvSum / nonlandCount) * 100) / 100 : 0,
      gcCount,
      fastManaGcCount,
    };
  };

  const beforeMap = new Map<string, number>();
  for (const [oid, qty] of cmdQty) beforeMap.set(oid, (beforeMap.get(oid) ?? 0) + qty);
  for (const [oid, qty] of mainQty) beforeMap.set(oid, (beforeMap.get(oid) ?? 0) + qty);

  const before = computeStats(beforeMap);
  const after = computeStats(combinedFinal);

  const delta = assistantDeterministicDeltaSchema.parse({
    totalCutQuantity,
    totalAddQuantity,
    averageNonlandMvBefore: before.avgNonlandMv,
    averageNonlandMvAfter: after.avgNonlandMv,
    landCountBefore: before.landCount,
    landCountAfter: after.landCount,
    alwaysTappedLandCountBefore: before.alwaysTapped,
    alwaysTappedLandCountAfter: after.alwaysTapped,
    gameChangerCountBefore: before.gcCount,
    gameChangerCountAfter: after.gcCount,
    permanentFastManaGcBefore: before.fastManaGcCount,
    permanentFastManaGcAfter: after.fastManaGcCount,
    totalAddedUsdKnown,
    unknownPriceAddOracleIds,
    maxSingleAddedUsd,
    priceSnapshotDate,
    bracketPolicyVersion: input.bracketPolicyVersion,
  });

  const validation = assistantValidationResultSchema.parse({
    valid: errors.length === 0,
    errors,
    warnings,
  });

  return { validation, delta };
}
