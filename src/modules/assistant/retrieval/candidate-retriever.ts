import type Database from "better-sqlite3";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  assistantCandidatePoolSchema,
  type AssistantBanCategory,
  type AssistantBudgetConstraint,
  type AssistantCandidateCard,
  type AssistantCandidatePool,
  type AssistantCandidateSubQuery,
  type AssistantGoalTag,
} from "../contracts";
import {
  searchLocalCards,
  type DeckSearchAffinity,
  type SearchLocalCardsInput,
} from "./card-search-tool";

export type CandidateRetrievalInput = SearchLocalCardsInput;

/**
 * Deterministic multi-source candidate retriever bound to the active local SQLite snapshot.
 * Delegates to the unified `searchLocalCards` tool (Scryfall oracle_tags + derived FTS5/role
 * + 32,642-card ForgeCardIR hints index + full `cards` fields). Never consumes offline card scores.
 */
export function retrieveAssistantCandidates(
  input: CandidateRetrievalInput,
): AssistantCandidatePool {
  return searchLocalCards(input);
}

function isUnlimitedCopyCard(typeLine: string, oracleText: string): boolean {
  const frontType = typeLine.split("//")[0] ?? typeLine;
  if (/\bBasic\b/.test(frontType)) return true;
  if (/A deck can have any number of cards named/i.test(oracleText)) return true;
  return false;
}

function isExtraTurnCard(oracleText: string): boolean {
  return /\btakes? (?:an?|one|two|three) extra turns? after this one\b/i.test(oracleText);
}

function isMassLandDenialCard(oracleText: string): boolean {
  return /(?:^|\n|\.\s)(?:Destroy|Exile) all (?:basic |nonbasic )?lands\b|\b(?:basic |nonbasic )?lands don't untap during their controllers' untap steps\b/i.test(
    oracleText,
  );
}

function isTutorCard(oracleText: string): boolean {
  return /search your library for a (?:card|creature|artifact|enchantment|instant|sorcery|planeswalker)/i.test(
    oracleText,
  );
}

/**
 * Build deterministic baseline queries from AssistantAnalysisPack goal targets so common
 * requests (e.g., mana-base cleanup, missing loop outlets, or direct user-named swaps)
 * reinforce candidate recall cleanly with zero extra LLM calls.
 */
export function buildDeterministicBaselineQueries(input: {
  primaryGoal: AssistantGoalTag;
  allowedColorIdentity: readonly ("W" | "U" | "B" | "R" | "G")[];
  missingInteractionAxes: readonly string[];
  hasAlwaysTappedLands: boolean;
  hasNonUtilityAlwaysTappedLands?: boolean;
  dominantSubtype?: string | null;
  dominantSubtypeCount?: number;
  needsLoopOutlet?: boolean;
  commanderForgeNeedSlugs?: readonly string[];
  requestedAddNames?: readonly string[];
}): AssistantCandidateSubQuery[] {
  const queries: AssistantCandidateSubQuery[] = [];
  if (input.requestedAddNames && input.requestedAddNames.length > 0) {
    queries.push({
      queryId: "q-user-named",
      purpose: "Resolve user-specified candidate cards",
      targetGoal: input.primaryGoal,
      namedCards: [...input.requestedAddNames].slice(0, 8),
      limit: 8,
    });
  }

  // If the deck has an accepted infinite/blink/ETB loop with no outlet, always include a
  // high-precision query for ETB/death drain & mill win outlets (e.g., Corpse Knight, Elas il-Kor, Altar of the Brood, Syr Konrad)!
  if (input.needsLoopOutlet && input.primaryGoal !== "lower-bracket-or-power") {
    queries.push({
      queryId: "q-loop-outlets",
      purpose: "ETB/death drain and mill win outlets to convert infinite loops into wins",
      targetGoal: "fix-structural-gaps",
      roleTags: ["etb-death-outlet"],
      manaValueMax: 5,
      limit: 10,
    });
  }

  const shouldSuggestUntappedFixing =
    input.hasNonUtilityAlwaysTappedLands !== undefined
      ? input.hasNonUtilityAlwaysTappedLands
      : input.hasAlwaysTappedLands;
  if (
    (input.primaryGoal === "improve-consistency" || input.primaryGoal === "fix-structural-gaps") &&
    shouldSuggestUntappedFixing &&
    input.allowedColorIdentity.length >= 2
  ) {
    queries.push({
      queryId: "q-untapped-fixing",
      purpose: "Untapped or conditional-untap color-fixing lands",
      targetGoal: input.primaryGoal,
      isLand: true,
      untappedLandOnly: true,
      roleTags: ["untapped-land", "fixing-land"],
      limit: 10,
    });
  }

  if (input.primaryGoal === "improve-consistency" || input.primaryGoal === "budget-control") {
    queries.push({
      queryId: "q-low-mv-draw-ramp",
      purpose: "Low-MV card draw and mana acceleration",
      targetGoal: input.primaryGoal,
      isLand: false,
      manaValueMax: 3,
      roleTags: ["card-draw", "ramp"],
      sortBy: input.primaryGoal === "budget-control" ? "budget-first" : "edhrec-popular",
      limit: 10,
    });
  }

  if (input.primaryGoal === "increase-resilience") {
    const roleTags: AssistantCandidateSubQuery["roleTags"] = ["protection", "removal"];
    if (input.missingInteractionAxes.some((a) => /graveyard/i.test(a))) {
      roleTags.push("graveyard-hate");
    }
    queries.push({
      queryId: "q-resilience-interaction",
      purpose: "Protection and missing interaction coverage",
      targetGoal: "increase-resilience",
      isLand: false,
      manaValueMax: 4,
      roleTags: roleTags.slice(0, 3),
      limit: 10,
    });
  }

  // Only fire subtype baseline query when subtype is genuinely dense (>= 18 cards)
  if (
    input.primaryGoal === "preserve-theme" &&
    input.dominantSubtype &&
    (input.dominantSubtypeCount ?? 0) >= 18
  ) {
    queries.push({
      queryId: "q-theme-subtype",
      purpose: `On-theme ${input.dominantSubtype} support cards`,
      targetGoal: "preserve-theme",
      subtypes: [input.dominantSubtype],
      manaValueMax: 5,
      limit: 10,
    });
  }

  if (input.primaryGoal === "lower-bracket-or-power") {
    queries.push({
      queryId: "q-fair-replacements",
      purpose: "Fair non-Game-Changer draw, ramp, and interactive replacements",
      targetGoal: "lower-bracket-or-power",
      isLand: false,
      manaValueMax: 4,
      roleTags: ["card-draw", "ramp", "removal"],
      limit: 12,
    });
  }

  // Commander Forge `DeckNeeds`/`DeckHints` bidirectional synergy query (0-LLM, 32k catalog)
  if (
    input.commanderForgeNeedSlugs &&
    input.commanderForgeNeedSlugs.length > 0 &&
    (input.primaryGoal === "preserve-theme" ||
      input.primaryGoal === "fix-structural-gaps" ||
      input.primaryGoal === "improve-consistency")
  ) {
    queries.push({
      queryId: "q-commander-forge-synergy",
      purpose: `Cards supplying commander mechanics (${input.commanderForgeNeedSlugs.slice(0, 3).join(", ")})`,
      targetGoal: input.primaryGoal,
      isLand: false,
      forgeSynergyTags: input.commanderForgeNeedSlugs.slice(0, 3),
      manaValueMax: 4,
      limit: 10,
    });
  }

  return queries.slice(0, 8);
}

/**
 * Deterministically re-filter a previously retrieved candidate pool when the player
 * tightens USD budget, rejects cards, adds ban categories, or applies edits to the deck.
 * Allows skipping A-04 and full DB retrieval when enough legal candidates remain (>= minRemaining).
 */
export function refilterCachedCandidatePool(input: {
  cachedPool: AssistantCandidatePool;
  cardDataVersion: string;
  commanderPolicyVersion: string;
  bracketPolicyVersion: string;
  allowedColorIdentity: readonly ("W" | "U" | "B" | "R" | "G")[];
  existingDeckOracleIds: ReadonlySet<string>;
  banOracleIds: ReadonlySet<string>;
  banCategories: ReadonlySet<AssistantBanCategory>;
  primaryGoal: AssistantGoalTag;
  budget?: AssistantBudgetConstraint;
  minRemaining?: number;
}): { pool: AssistantCandidatePool; reusable: boolean } {
  const { cachedPool } = input;
  const minRemaining = input.minRemaining ?? 12;

  if (
    cachedPool.cardDataVersion !== input.cardDataVersion ||
    cachedPool.commanderPolicyVersion !== input.commanderPolicyVersion ||
    cachedPool.bracketPolicyVersion !== input.bracketPolicyVersion
  ) {
    return { pool: cachedPool, reusable: false };
  }

  const allowedSet = new Set<string>(input.allowedColorIdentity);
  const effectiveBanCategories = new Set<AssistantBanCategory>(input.banCategories);
  if (input.primaryGoal === "lower-bracket-or-power") {
    effectiveBanCategories.add("game-changers");
    effectiveBanCategories.add("permanent-fast-mana");
    effectiveBanCategories.add("extra-turns");
    effectiveBanCategories.add("mass-land-denial");
  }

  const singleCardPriceCeiling = (() => {
    if (!input.budget) return null;
    const caps = [input.budget.maxPerCardUsd, input.budget.maxTotalAddedUsd].filter(
      (n): n is number => typeof n === "number" && Number.isFinite(n),
    );
    return caps.length > 0 ? Math.min(...caps) : null;
  })();

  const surviving = cachedPool.candidates.filter((c) => {
    if (input.banOracleIds.has(c.oracleId)) return false;
    if (c.colorIdentity.some((col) => !allowedSet.has(col))) return false;
    const oracleText = c.oracleText ?? "";
    if (input.existingDeckOracleIds.has(c.oracleId) && !isUnlimitedCopyCard(c.typeLine, oracleText)) {
      return false;
    }
    if (effectiveBanCategories.has("game-changers") && c.isGameChanger) return false;
    if (effectiveBanCategories.has("permanent-fast-mana") && c.isPermanentFastManaGc) return false;
    if (effectiveBanCategories.has("extra-turns") && isExtraTurnCard(oracleText)) return false;
    if (effectiveBanCategories.has("mass-land-denial") && isMassLandDenialCard(oracleText)) {
      return false;
    }
    if (effectiveBanCategories.has("tutors") && isTutorCard(oracleText)) return false;
    if (singleCardPriceCeiling !== null) {
      if (c.priceUsd === null || c.priceUsd > singleCardPriceCeiling) return false;
    }
    return true;
  });

  const reindexed: AssistantCandidateCard[] = surviving.map((c, idx) => ({
    ...c,
    shortRef: `k${idx + 1}`,
  }));

  const poolHash = hash({
    cardDataVersion: input.cardDataVersion,
    commanderPolicyVersion: input.commanderPolicyVersion,
    bracketPolicyVersion: input.bracketPolicyVersion,
    oracleIds: reindexed.map((c) => c.oracleId),
  });

  const pool = assistantCandidatePoolSchema.parse({
    ...cachedPool,
    poolHash,
    candidates: reindexed,
  });

  return {
    pool,
    reusable: reindexed.length >= minRemaining,
  };
}

export type { DeckForgeHintProfile, DeckSearchAffinity } from "./card-search-tool";
export {
  isRestrictedTribalOnlyLand,
  queryDeckAltCostOracleIds,
  queryDeckForgeHintProfile,
  queryDeckTopOracleTags,
  resolveOracleTagIds,
  searchLocalCards,
} from "./card-search-tool";
