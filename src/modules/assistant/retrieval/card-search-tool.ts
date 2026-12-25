import type Database from "better-sqlite3";
import { resolveCardNames, type CardRow } from "@/lib/cards";
import { isGameChangerName, isPermanentFastManaGameChangerName } from "@/lib/game-changers";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { cardDatasetVersion } from "@/modules/data-foundation/scryfall-card-data";
import {
  assistantCandidatePoolSchema,
  assistantRoleFilterTagSchema,
  type AssistantBanCategory,
  type AssistantBudgetConstraint,
  type AssistantCandidateCard,
  type AssistantCandidatePool,
  type AssistantCandidateSubQuery,
  type AssistantGoalTag,
  type AssistantRoleFilterTag,
} from "../contracts";
import {
  classifyDeterministicRoleTags,
  ensureDerivedAssistantIndex,
  isCardAlwaysTappedLand,
} from "./derived-index";

const COSMETIC_ORACLE_TAG_SLUGS = new Set([
  "alliteration",
  "single-english-word-name",
  "unique-type-line",
  "virtual-vanilla",
  "french-vanilla",
  "virtual-french-vanilla",
  "namesake-spell",
  "activated-ability",
  "triggered-ability",
  "single-target-instant-sorcery",
  "intervening-if-clause",
  "multiple-targets",
  "drawback",
  "repeatable-crime",
  "cycle",
  "mega-cycle",
]);

const ORACLE_TAG_SYNONYMS: Record<string, string[]> = {
  "etb-drain": ["drain-life", "drain-creature"],
  "death-drain": ["drain-life", "death-trigger"],
  "drain-outlet": ["drain-life", "death-trigger"],
  aristocrats: ["death-trigger", "drain-life"],
  blink: ["flicker-creature", "flicker-slow"],
  flicker: ["flicker-creature", "flicker-slow"],
  "graveyard-enabler": ["graveyard-fuel", "graveyard-fuel-creature", "mill-self", "surveil"],
  "self-mill": ["mill-self", "surveil", "repeatable-surveil"],
  reanimate: ["reanimate-creature", "reanimate-from-any"],
  reanimation: ["reanimate-creature", "reanimate-from-any"],
  "board-wipe": ["sweeper", "sweeper-one-sided"],
  "graveyard-hate": ["hate-graveyard"],
  "card-draw": ["draw-engine", "repeatable-pure-draw", "pure-draw"],
  "mana-ramp": ["ramp", "land-ramp"],
  protection: ["gives-protection"],
  tutor: ["tutor-to-hand", "tutor-creature", "tutor-card"],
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
 * Detect single-subtype creature-only mana lands (e.g., Unclaimed Territory, Secluded Courtyard)
 * that perform poorly unless the deck has dense tribal support (>= 20 creatures of one subtype).
 */
export function isRestrictedTribalOnlyLand(typeLine: string, oracleText: string): boolean {
  const frontType = (typeLine.split("//")[0] ?? typeLine).split("—")[0] ?? "";
  if (!/\bLand\b/.test(frontType)) return false;
  return /spend this mana only to cast a creature spell of the chosen type/i.test(oracleText);
}

function sanitizeFtsTerm(term: string): string {
  const cleaned = term.replace(/["*^():\\]/g, " ").trim();
  if (!cleaned) return "";
  return `"${cleaned}"`;
}

function hasOracleTagsTables(db: Database.Database): boolean {
  try {
    const row = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='card_oracle_tags'")
      .get();
    return Boolean(row);
  } catch {
    return false;
  }
}

/**
 * Resolve requested Scryfall oracle tag slugs / aliases against the active local `cards.sqlite`
 * (`oracle_tags` + `oracle_tag_aliases`). Returns deduplicated tag_ids.
 */
export function resolveOracleTagIds(
  db: Database.Database,
  rawTags: readonly string[],
): { tagIds: string[]; resolvedSlugs: string[] } {
  if (rawTags.length === 0 || !hasOracleTagsTables(db)) {
    return { tagIds: [], resolvedSlugs: [] };
  }
  const expandedSlugs = new Set<string>();
  for (const raw of rawTags) {
    const norm = raw.trim().toLowerCase().replace(/[\s_]+/g, "-");
    if (!norm) continue;
    expandedSlugs.add(norm);
    const syns = ORACLE_TAG_SYNONYMS[norm];
    if (syns) {
      for (const s of syns) expandedSlugs.add(s);
    }
  }
  const list = [...expandedSlugs];
  if (list.length === 0) return { tagIds: [], resolvedSlugs: [] };

  const placeholders = list.map(() => "?").join(",");
  const tagIds = new Set<string>();
  const resolvedSlugs = new Set<string>();

  const directRows = db
    .prepare(`SELECT id, slug FROM oracle_tags WHERE slug IN (${placeholders})`)
    .all(...list) as Array<{ id: string; slug: string }>;
  for (const r of directRows) {
    tagIds.add(r.id);
    resolvedSlugs.add(r.slug);
  }

  try {
    const aliasRows = db
      .prepare(
        `SELECT ot.id, ot.slug FROM oracle_tag_aliases a
         JOIN oracle_tags ot ON ot.id = a.tag_id
         WHERE lower(a.alias) IN (${placeholders})`,
      )
      .all(...list) as Array<{ id: string; slug: string }>;
    for (const r of aliasRows) {
      tagIds.add(r.id);
      resolvedSlugs.add(r.slug);
    }
  } catch {
    // Optional alias table
  }

  return { tagIds: [...tagIds], resolvedSlugs: [...resolvedSlugs] };
}

/**
 * Query top non-cosmetic Scryfall `oracle_tags` for a set of deck cards so A-03 can expose
 * the exact high-precision `otag:` vocabulary of the deck to A-04 and C-03 (0 LLM, <5ms).
 */
export function queryDeckTopOracleTags(
  db: Database.Database,
  deckOracleIds: readonly string[],
  limit = 16,
): Array<{ slug: string; count: number }> {
  if (deckOracleIds.length === 0 || !hasOracleTagsTables(db)) return [];
  const unique = [...new Set(deckOracleIds)];
  const placeholders = unique.map(() => "?").join(",");
  try {
    const rows = db
      .prepare(
        `SELECT ot.slug, COUNT(DISTINCT cot.oracle_id) AS cnt
         FROM card_oracle_tags cot
         JOIN oracle_tags ot ON ot.id = cot.tag_id
         WHERE cot.oracle_id IN (${placeholders})
         GROUP BY ot.id
         HAVING cnt >= 3
         ORDER BY cnt DESC, ot.slug ASC
         LIMIT 60`,
      )
      .all(...unique) as Array<{ slug: string; cnt: number }>;
    return rows
      .filter((r) => !COSMETIC_ORACLE_TAG_SLUGS.has(r.slug))
      .slice(0, limit)
      .map((r) => ({ slug: r.slug, count: r.cnt }));
  } catch {
    return [];
  }
}

/**
 * Query Scryfall `oracle_tags` specifically for alternative-cost / cheaper-than-MV / cycling /
 * utility signals across deck cards so A-03 never mistakes free-cycling cards (e.g., Street Wraith)
 * or Evoke/Pitch spells for clunky high-MV hardcasts.
 */
export function queryDeckAltCostOracleIds(
  db: Database.Database,
  deckOracleIds: readonly string[],
): Set<string> {
  const result = new Set<string>();
  if (deckOracleIds.length === 0 || !hasOracleTagsTables(db)) return result;
  const unique = [...new Set(deckOracleIds)];
  const placeholders = unique.map(() => "?").join(",");
  try {
    const rows = db
      .prepare(
        `SELECT DISTINCT cot.oracle_id
         FROM card_oracle_tags cot
         JOIN oracle_tags ot ON ot.id = cot.tag_id
         WHERE cot.oracle_id IN (${placeholders})
           AND ot.slug IN ('alternative-cost', 'cheaper-than-mv', 'free-cast', 'pitch-spell', 'evoke')`,
      )
      .all(...unique) as Array<{ oracle_id: string }>;
    for (const r of rows) result.add(r.oracle_id);
  } catch {
    // Optional table in synthetic tests
  }
  return result;
}

export type DeckForgeHintProfile = {
  /** Normalized `facet:value` keys needed/hinted by the deck's commander(s) (excluding color/name). */
  commanderNeeds: string[];
  /** Bare lowercase value slugs for commander needs (player/prompt-safe, e.g. `counters`, `graveyard`). */
  commanderNeedSlugs: string[];
  /** Normalized `facet:value` keys needed/hinted by >= 2 cards in the deck. */
  deckTopNeeds: string[];
  /** Supply counts per `facet:value` across the deck (from `DeckHas` + card type/subtype composition). */
  deckSupplyCounts: Record<string, number>;
  /** Top player-safe supply summaries (e.g., `[{ slug: "counters", count: 14 }]`). */
  topSupplies: Array<{ slug: string; count: number }>;
};

function hasDerivedTable(derivedDb: Database.Database, tableName: string): boolean {
  try {
    const row = derivedDb
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = ?")
      .get(tableName);
    return Boolean(row);
  } catch {
    return false;
  }
}

/**
 * Compute deterministic Forge `DeckHas`/`DeckNeeds`/`DeckHints` bidirectional synergy profile
 * for the current deck from `AssistantDerivedIndex@5` (<3ms, 0-LLM, 0 offline card scores).
 */
export function queryDeckForgeHintProfile(
  derivedIndexDb: Database.Database,
  cardsDb: Database.Database,
  commanderOracleIds: readonly string[],
  deckOracleIds: readonly string[],
): DeckForgeHintProfile {
  const empty: DeckForgeHintProfile = {
    commanderNeeds: [],
    commanderNeedSlugs: [],
    deckTopNeeds: [],
    deckSupplyCounts: {},
    topSupplies: [],
  };
  if (deckOracleIds.length === 0 || !hasDerivedTable(derivedIndexDb, "card_forge_hints")) {
    return empty;
  }

  const deckSupplyCounts: Record<string, number> = {};
  const incSupply = (key: string, amount = 1) => {
    deckSupplyCounts[key] = (deckSupplyCounts[key] ?? 0) + amount;
  };

  const uniqueDeck = [...new Set(deckOracleIds)];
  const deckPh = uniqueDeck.map(() => "?").join(",");

  // 1. Commander Needs & Hints (`needs` + `hints`, excluding color/name)
  const commanderNeedSet = new Set<string>();
  const commanderSlugSet = new Set<string>();
  const uniqueCmd = [...new Set(commanderOracleIds)];
  if (uniqueCmd.length > 0) {
    const cmdPh = uniqueCmd.map(() => "?").join(",");
    const cmdRows = derivedIndexDb
      .prepare(
        `SELECT DISTINCT facet, value FROM card_forge_hints
         WHERE oracle_id IN (${cmdPh})
           AND hint_kind IN ('needs', 'hints')
           AND facet NOT IN ('color', 'name')`,
      )
      .all(...uniqueCmd) as Array<{ facet: string; value: string }>;
    for (const r of cmdRows) {
      commanderNeedSet.add(`${r.facet}:${r.value}`);
      commanderSlugSet.add(r.value);
    }
  }

  // 2. Deck-wide Needs & Hints appearing on >= 2 distinct cards
  const deckNeedRows = derivedIndexDb
    .prepare(
      `SELECT facet, value, COUNT(DISTINCT oracle_id) AS cnt
       FROM card_forge_hints
       WHERE oracle_id IN (${deckPh})
         AND hint_kind IN ('needs', 'hints')
         AND facet NOT IN ('color', 'name')
       GROUP BY facet, value
       HAVING cnt >= 2
       ORDER BY cnt DESC, facet ASC, value ASC
       LIMIT 24`,
    )
    .all(...uniqueDeck) as Array<{ facet: string; value: string; cnt: number }>;
  const deckTopNeeds = deckNeedRows.map((r) => `${r.facet}:${r.value}`);

  // 3. Deck-wide `DeckHas` supply counts
  const deckHasRows = derivedIndexDb
    .prepare(
      `SELECT facet, value, COUNT(DISTINCT oracle_id) AS cnt
       FROM card_forge_hints
       WHERE oracle_id IN (${deckPh})
         AND hint_kind = 'has'
         AND facet NOT IN ('color', 'name')
       GROUP BY facet, value
       ORDER BY cnt DESC, facet ASC, value ASC`,
    )
    .all(...uniqueDeck) as Array<{ facet: string; value: string; cnt: number }>;
  for (const r of deckHasRows) {
    incSupply(`${r.facet}:${r.value}`, r.cnt);
  }

  // 4. Deck-wide card type & subtype composition so `Type$Artifact`, `Type$Snow`, `Type$Dragon`, etc. match accurately
  try {
    const typeRows = cardsDb
      .prepare(`SELECT type_line FROM cards WHERE oracle_id IN (${deckPh})`)
      .all(...uniqueDeck) as Array<{ type_line: string | null }>;
    for (const row of typeRows) {
      const tl = row.type_line ?? "";
      const seenTypes = new Set<string>();
      for (const facePart of tl.split("//")) {
        for (const token of facePart.replace(/—/g, " ").split(/\s+/)) {
          const clean = token.trim().toLowerCase().replace(/[^a-z0-9-]/g, "");
          if (clean.length >= 2) seenTypes.add(clean);
        }
      }
      for (const t of seenTypes) {
        incSupply(`type:${t}`, 1);
      }
    }
  } catch {
    // Optional in minimal tests
  }

  const topSupplies = deckHasRows
    .filter((r) => r.cnt >= 3)
    .slice(0, 10)
    .map((r) => ({ slug: r.value, count: r.cnt }));

  return {
    commanderNeeds: [...commanderNeedSet].sort(),
    commanderNeedSlugs: [...commanderSlugSet].sort(),
    deckTopNeeds,
    deckSupplyCounts,
    topSupplies,
  };
}

export type DeckSearchAffinity = {
  /** True for creature-heavy / reanimator / ETB / blink decks where creature-based tools shine. */
  preferCreatureUtility?: boolean;
  /** Count of cards sharing the deck's dominant creature subtype (suppresses tribal-only lands if < 20). */
  dominantSubtypeCount?: number;
  /** True when analysis flagged an infinite/loop engine missing a game-ending outlet. */
  needsLoopOutlet?: boolean;
  /** Deck's top functional Scryfall oracle_tags for light deterministic relevance tie-breaking. */
  deckTopOracleTagSlugs?: ReadonlySet<string>;
  /** Bidirectional Forge `DeckHas`/`DeckNeeds`/`DeckHints` synergy profile for deterministic ranking & parasitic filtering. */
  forgeHintProfile?: DeckForgeHintProfile;
};

export type SearchLocalCardsInput = {
  db: Database.Database;
  derivedIndexDb?: Database.Database;
  allowedColorIdentity: readonly ("W" | "U" | "B" | "R" | "G")[];
  existingDeckOracleIds: ReadonlySet<string>;
  banOracleIds: ReadonlySet<string>;
  banCategories: ReadonlySet<AssistantBanCategory>;
  primaryGoal: AssistantGoalTag;
  budget?: AssistantBudgetConstraint;
  queries: readonly AssistantCandidateSubQuery[];
  maybeboardNames?: readonly string[];
  preferMaybeboard?: boolean;
  requestedAddNames?: readonly string[];
  commanderPolicyVersion: string;
  bracketPolicyVersion: string;
  deckAffinity?: DeckSearchAffinity;
  maxPoolSize?: number;
};

/**
 * Unified, 100% deterministic local Card Search Tool (`searchLocalCards`).
 * Exploits ALL legal local database dimensions:
 *   - Scryfall official `oracle_tags` + `oracle_tag_aliases` + `card_oracle_tags` (241k mappings)
 *   - Derived FTS5 + 32,642-card ForgeCardIR role, signal, and `DeckHas`/`DeckNeeds`/`DeckHints`
 *     bidirectional synergy index (`AssistantDerivedIndex@5`)
 *   - `cards` table structured fields: `cmc`, `type_line`, `produced_mana`, `keywords`,
 *     `price_usd`, `edhrec_rank`, `power`, `toughness`, `layout` (MDFC), `oracle_text`
 *   - Built-in hard filters (Commander legality, color identity, singleton, bans, 2026-12-14
 *     Bracket filters, closed-world USD budget, and non-tribal restricted land suppression).
 * Never consumes offline card scores.
 */
export function searchLocalCards(input: SearchLocalCardsInput): AssistantCandidatePool {
  const { db } = input;
  const cardDataVersion = cardDatasetVersion(db);
  const priceDateRow = db
    .prepare("SELECT value FROM meta WHERE key = 'bulk_updated_at'")
    .get() as { value?: string } | undefined;
  const priceSnapshotDate = priceDateRow?.value ?? null;
  const allowedSet = new Set<string>(input.allowedColorIdentity);
  const maxPoolSize = Math.min(Math.max(input.maxPoolSize ?? 36, 1), 60);
  const allowRestrictedTribalLands = (input.deckAffinity?.dominantSubtypeCount ?? 0) >= 20;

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

  const derivedDb = input.derivedIndexDb ?? ensureDerivedAssistantIndex(db);
  const ownsDerivedDb = !input.derivedIndexDb;
  const hasOtags = hasOracleTagsTables(db);
  const hasForgeHints = hasDerivedTable(derivedDb, "card_forge_hints");
  const hasForgeSignals = hasDerivedTable(derivedDb, "card_forge_signals");
  const forgeProfile = input.deckAffinity?.forgeHintProfile;
  const commanderNeedSet = new Set(forgeProfile?.commanderNeeds ?? []);
  const deckTopNeedSet = new Set(forgeProfile?.deckTopNeeds ?? []);
  const deckSupplyCounts = forgeProfile?.deckSupplyCounts ?? {};

  const getForgeSignalStmt = hasForgeSignals
    ? derivedDb.prepare(
        "SELECT enters_tapped, has_extra_turn, has_tutor, has_mass_land_denial FROM card_forge_signals WHERE oracle_id = ?",
      )
    : null;
  const getForgeHintsStmt = hasForgeHints
    ? derivedDb.prepare(
        "SELECT hint_kind, facet, value FROM card_forge_hints WHERE oracle_id = ?",
      )
    : null;
  const getIndexedRolesStmt = derivedDb.prepare(
    "SELECT role_tag FROM card_role_tags WHERE oracle_id = ?",
  );

  try {
    const passesHardFilters = (
      row: CardRow,
      allowTribalOverride = false,
    ): boolean => {
      if (row.legal_commander !== 1) return false;
      if (row.layout === "art_series" || row.layout === "token" || row.layout === "emblem") {
        return false;
      }
      if (input.banOracleIds.has(row.oracle_id)) return false;

      const identity = parseJsonArray(row.color_identity);
      if (identity.some((c) => !allowedSet.has(c))) return false;

      const typeLine = row.type_line ?? "";
      const oracleText = row.oracle_text ?? "";
      if (
        input.existingDeckOracleIds.has(row.oracle_id) &&
        !isUnlimitedCopyCard(typeLine, oracleText)
      ) {
        return false;
      }

      if (
        !allowRestrictedTribalLands &&
        !allowTribalOverride &&
        isRestrictedTribalOnlyLand(typeLine, oracleText)
      ) {
        return false;
      }

      if (effectiveBanCategories.has("game-changers") && isGameChangerName(row.name)) return false;
      if (
        effectiveBanCategories.has("permanent-fast-mana") &&
        isPermanentFastManaGameChangerName(row.name)
      ) {
        return false;
      }
      const forgeSig = getForgeSignalStmt
        ? (getForgeSignalStmt.get(row.oracle_id) as
            | {
                enters_tapped: number;
                has_extra_turn: number;
                has_tutor: number;
                has_mass_land_denial: number;
              }
            | undefined)
        : undefined;
      if (
        effectiveBanCategories.has("extra-turns") &&
        (forgeSig?.has_extra_turn === 1 || isExtraTurnCard(oracleText))
      ) {
        return false;
      }
      if (
        effectiveBanCategories.has("mass-land-denial") &&
        (forgeSig?.has_mass_land_denial === 1 || isMassLandDenialCard(oracleText))
      ) {
        return false;
      }
      if (
        effectiveBanCategories.has("tutors") &&
        (forgeSig?.has_tutor === 1 || isTutorCard(oracleText))
      ) {
        return false;
      }

      if (singleCardPriceCeiling !== null) {
        const price = parsePriceUsd(row.price_usd);
        if (price === null || price > singleCardPriceCeiling) return false;
      }
      return true;
    };

    const collected = new Map<
      string,
      {
        row: CardRow;
        matchedQueryIds: Set<string>;
        source: "local-db" | "maybeboard" | "user-requested";
        priorityBoost: number;
      }
    >();

    const addCandidate = (
      row: CardRow,
      queryId: string,
      source: "local-db" | "maybeboard" | "user-requested",
      priorityBoost = 0,
      allowTribalOverride = false,
    ) => {
      if (!passesHardFilters(row, allowTribalOverride)) return;
      const frontType = (row.type_line ?? "").split("//")[0] ?? "";
      let affinityBoost = priorityBoost;
      if (
        input.deckAffinity?.preferCreatureUtility &&
        /\bCreature\b/.test(frontType) &&
        row.cmc <= 4
      ) {
        affinityBoost += 4;
      }

      // Deterministic bidirectional Forge `DeckHas`/`DeckNeeds`/`DeckHints` synergy scoring & parasitic suppression
      if (source === "local-db" && getForgeHintsStmt && forgeProfile) {
        const hintRows = getForgeHintsStmt.all(row.oracle_id) as Array<{
          hint_kind: "has" | "needs" | "hints";
          facet: string;
          value: string;
        }>;
        if (hintRows.length > 0) {
          let forgeBoost = 0;
          let matchedCmdNeed = false;
          let matchedDeckNeed = false;
          let matchedDeckSupply = false;
          const hardNonColorNeeds: string[] = [];

          for (const hr of hintRows) {
            if (hr.facet === "color" || hr.facet === "name") continue;
            const key = `${hr.facet}:${hr.value}`;
            if (hr.hint_kind === "has") {
              if (!matchedCmdNeed && commanderNeedSet.has(key)) {
                forgeBoost += 5;
                matchedCmdNeed = true;
              } else if (!matchedDeckNeed && deckTopNeedSet.has(key)) {
                forgeBoost += 3;
                matchedDeckNeed = true;
              }
            } else {
              if (hr.hint_kind === "needs") hardNonColorNeeds.push(key);
              if (!matchedDeckSupply && (deckSupplyCounts[key] ?? 0) >= 8) {
                forgeBoost += 2;
                matchedDeckSupply = true;
              }
            }
          }
          if (forgeBoost > 0) {
            affinityBoost += Math.min(8, forgeBoost);
          }
          // Suppress parasitic cards whose hard `DeckNeeds` have practically zero support (< 3) in this deck
          if (
            hardNonColorNeeds.length > 0 &&
            hardNonColorNeeds.every((k) => (deckSupplyCounts[k] ?? 0) < 3)
          ) {
            affinityBoost -= 6;
          }
        }
      }

      const prev = collected.get(row.oracle_id);
      if (prev) {
        prev.matchedQueryIds.add(queryId);
        if (source === "user-requested") prev.source = "user-requested";
        else if (source === "maybeboard" && prev.source === "local-db") prev.source = "maybeboard";
        prev.priorityBoost = Math.max(prev.priorityBoost, affinityBoost);
      } else {
        collected.set(row.oracle_id, {
          row,
          matchedQueryIds: new Set([queryId]),
          source,
          priorityBoost: affinityBoost,
        });
      }
    };

    // 1. User explicitly requested add cards (highest priority)
    if (input.requestedAddNames && input.requestedAddNames.length > 0) {
      const resolved = resolveCardNames([...input.requestedAddNames], db);
      for (const item of resolved) {
        if (!item.card) continue;
        const row = db
          .prepare("SELECT * FROM cards WHERE oracle_id = ?")
          .get(item.card.oracle_id) as CardRow | undefined;
        if (row) addCandidate(row, "user-requested", "user-requested", 100, true);
      }
    }

    // 2. Maybeboard pool
    if (input.maybeboardNames && input.maybeboardNames.length > 0 && input.preferMaybeboard) {
      const resolved = resolveCardNames([...input.maybeboardNames], db);
      for (const item of resolved) {
        if (!item.card) continue;
        const row = db
          .prepare("SELECT * FROM cards WHERE oracle_id = ?")
          .get(item.card.oracle_id) as CardRow | undefined;
        if (row) addCandidate(row, "maybeboard", "maybeboard", 50, true);
      }
    }

    // 3. Execute whitelisted structured tool queries
    const colorIdentityStr = input.allowedColorIdentity.join("");
    for (const q of input.queries) {
      // 3a. Named cards inside query
      if (q.namedCards && q.namedCards.length > 0) {
        const resolved = resolveCardNames(q.namedCards, db);
        for (const item of resolved) {
          if (!item.card) continue;
          const row = db
            .prepare("SELECT * FROM cards WHERE oracle_id = ?")
            .get(item.card.oracle_id) as CardRow | undefined;
          if (row) addCandidate(row, q.queryId, "local-db", 30, true);
        }
      }

      let candidateIds: Set<string> | null = null;
      let otagBoost = 0;

      // 3b. Official Scryfall `oracle_tags` resolved tag_ids (applied directly in SQL via EXISTS
      //     so color_identity, price_usd, and edhrec_rank ordering NEVER suffer arbitrary LIMIT truncation!)
      let resolvedOtagIds: string[] = [];
      if (q.oracleTags && q.oracleTags.length > 0 && hasOtags) {
        resolvedOtagIds = resolveOracleTagIds(db, q.oracleTags).tagIds;
        if (resolvedOtagIds.length > 0) otagBoost = 8;
      }

      // 3c. Derived role tags (enriched across 32,642 cards from ForgeCardIR@1).
      //     Only apply roleTags as a filter if oracleTags didn't already resolve OR if user didn't pass oracleTags,
      //     preventing overly strict empty intersections between Scryfall otags and role tags.
      if (q.roleTags && q.roleTags.length > 0 && resolvedOtagIds.length === 0) {
        const placeholders = q.roleTags.map(() => "?").join(",");
        const tagRows = derivedDb
          .prepare(
            `SELECT DISTINCT oracle_id FROM card_role_tags WHERE role_tag IN (${placeholders})`,
          )
          .all(...q.roleTags) as Array<{ oracle_id: string }>;
        candidateIds = new Set(tagRows.map((r) => r.oracle_id));
      }

      // 3c-2. Forge `DeckHas` / `DeckHints` bidirectional synergy tags (`forgeSynergyTags`)
      if (q.forgeSynergyTags && q.forgeSynergyTags.length > 0 && hasForgeHints) {
        const normVals = [
          ...new Set(
            q.forgeSynergyTags
              .map((t) =>
                t
                  .trim()
                  .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
                  .replace(/[._\s]+/g, "-")
                  .toLowerCase(),
              )
              .filter(Boolean),
          ),
        ];
        if (normVals.length > 0) {
          const ph = normVals.map(() => "?").join(",");
          const hintMatchRows = derivedDb
            .prepare(
              `SELECT DISTINCT oracle_id FROM card_forge_hints
               WHERE hint_kind IN ('has', 'hints') AND value IN (${ph})`,
            )
            .all(...normVals) as Array<{ oracle_id: string }>;
          const hintSet = new Set(hintMatchRows.map((r) => r.oracle_id));
          if (hintSet.size > 0) {
            otagBoost = Math.max(otagBoost, 6);
            candidateIds =
              candidateIds === null
                ? hintSet
                : new Set([...candidateIds].filter((id) => hintSet.has(id)));
          } else {
            candidateIds = new Set();
          }
        }
      }

      // 3d. FTS5 oracle_text search
      if (q.oracleTerms && q.oracleTerms.length > 0) {
        const ftsExpr = q.oracleTerms.map(sanitizeFtsTerm).filter(Boolean).join(" AND ");
        if (ftsExpr) {
          try {
            const ftsRows = derivedDb
              .prepare("SELECT oracle_id FROM card_fts WHERE card_fts MATCH ? LIMIT 400")
              .all(ftsExpr) as Array<{ oracle_id: string }>;
            const ftsSet = new Set(ftsRows.map((r) => r.oracle_id));
            candidateIds =
              candidateIds === null
                ? ftsSet
                : new Set([...candidateIds].filter((id) => ftsSet.has(id)));
          } catch {
            // Fall back to parameterized LIKE below
          }
        }
      }

      const where: string[] = [
        "cards.legal_commander = 1",
        "NOT EXISTS (SELECT 1 FROM json_each(cards.color_identity) c WHERE instr(?, c.value) = 0)",
      ];
      const args: Array<string | number> = [colorIdentityStr];

      if (resolvedOtagIds.length > 0) {
        const ph = resolvedOtagIds.map(() => "?").join(",");
        if (q.oracleTagMatchMode === "all" && resolvedOtagIds.length > 1) {
          where.push(
            `(SELECT COUNT(DISTINCT cot.tag_id) FROM card_oracle_tags cot WHERE cot.oracle_id = cards.oracle_id AND cot.tag_id IN (${ph})) >= ?`,
          );
          args.push(...resolvedOtagIds, Math.min(resolvedOtagIds.length, 2));
        } else {
          where.push(
            `EXISTS (SELECT 1 FROM card_oracle_tags cot WHERE cot.oracle_id = cards.oracle_id AND cot.tag_id IN (${ph}))`,
          );
          args.push(...resolvedOtagIds);
        }
      }

      if (candidateIds !== null) {
        if (candidateIds.size === 0) continue;
        const limitedIds = [...candidateIds].slice(0, 1200);
        where.push(`cards.oracle_id IN (${limitedIds.map(() => "?").join(",")})`);
        args.push(...limitedIds);
      }

      if (q.isMdfcLand === true) {
        where.push("cards.layout = 'modal_dfc' AND lower(coalesce(cards.type_line,'')) LIKE '%land%'");
      } else if (q.isLand === true) {
        where.push("lower(coalesce(cards.type_line,'')) LIKE '%land%'");
      } else if (q.isLand === false) {
        where.push("lower(coalesce(cards.type_line,'')) NOT LIKE '%land%'");
      }

      if (q.types && q.types.length > 0) {
        const typeClauses = q.types.map(() => "lower(coalesce(cards.type_line,'')) LIKE ?");
        where.push(`(${typeClauses.join(" OR ")})`);
        for (const t of q.types) args.push(`%${t.toLowerCase()}%`);
      }

      if (q.subtypes && q.subtypes.length > 0) {
        const subClauses = q.subtypes.map(() => "lower(coalesce(cards.type_line,'')) LIKE ?");
        where.push(`(${subClauses.join(" OR ")})`);
        for (const st of q.subtypes) args.push(`%${st.toLowerCase()}%`);
      }

      if (q.excludeTypes && q.excludeTypes.length > 0) {
        for (const ex of q.excludeTypes) {
          where.push("lower(coalesce(cards.type_line,'')) NOT LIKE ?");
          args.push(`%${ex.toLowerCase()}%`);
        }
      }

      if (q.manaValueMin !== undefined) {
        where.push("cards.cmc >= ?");
        args.push(q.manaValueMin);
      }
      if (q.manaValueMax !== undefined) {
        where.push("cards.cmc <= ?");
        args.push(q.manaValueMax);
      }

      // Query-level price bounds combined with global hard budget cap
      const effectiveQueryPriceMax =
        singleCardPriceCeiling !== null && q.priceUsdMax !== undefined
          ? Math.min(singleCardPriceCeiling, q.priceUsdMax)
          : singleCardPriceCeiling ?? q.priceUsdMax ?? null;
      if (effectiveQueryPriceMax !== null) {
        where.push("cards.price_usd IS NOT NULL AND CAST(cards.price_usd AS REAL) <= ?");
        args.push(effectiveQueryPriceMax);
      }
      if (q.priceUsdMin !== undefined) {
        where.push("cards.price_usd IS NOT NULL AND CAST(cards.price_usd AS REAL) >= ?");
        args.push(q.priceUsdMin);
      }

      if (q.edhrecRankMax !== undefined) {
        where.push("cards.edhrec_rank IS NOT NULL AND cards.edhrec_rank <= ?");
        args.push(q.edhrecRankMax);
      }
      if (q.powerMax !== undefined) {
        where.push(
          "cards.power IS NOT NULL AND cards.power GLOB '[0-9]*' AND CAST(cards.power AS INTEGER) <= ?",
        );
        args.push(q.powerMax);
      }
      if (q.toughnessMax !== undefined) {
        where.push(
          "cards.toughness IS NOT NULL AND cards.toughness GLOB '[0-9]*' AND CAST(cards.toughness AS INTEGER) <= ?",
        );
        args.push(q.toughnessMax);
      }

      if (q.producedMana && q.producedMana.length > 0) {
        for (const color of q.producedMana) {
          where.push(
            "EXISTS (SELECT 1 FROM json_each(coalesce(cards.produced_mana,'[]')) pm WHERE pm.value = ?)",
          );
          args.push(color);
        }
      }

      if (q.keywords && q.keywords.length > 0) {
        const kwClauses = q.keywords.map(
          () =>
            "EXISTS (SELECT 1 FROM json_each(coalesce(cards.keywords,'[]')) kw WHERE lower(kw.value) = ?)",
        );
        where.push(`(${kwClauses.join(" OR ")})`);
        for (const kw of q.keywords) args.push(kw.toLowerCase());
      }

      if (q.oracleTerms && q.oracleTerms.length > 0 && candidateIds === null) {
        for (const term of q.oracleTerms) {
          where.push("lower(coalesce(cards.oracle_text,'')) LIKE ?");
          args.push(`%${term.toLowerCase()}%`);
        }
      }

      // NEVER sort raw price_usd ASC ahead of edhrec_rank ASC — doing so surfaces $0.05 unplayable
      // Limited draft chaff! Instead, "budget-first" prioritizes playable staples under $5 by edhrec_rank.
      let orderBySql =
        "cards.edhrec_rank IS NULL, cards.edhrec_rank ASC, cards.name ASC, cards.oracle_id ASC";
      if (q.sortBy === "budget-first") {
        orderBySql =
          "CASE WHEN cards.price_usd IS NOT NULL AND CAST(cards.price_usd AS REAL) <= 5 THEN 0 ELSE 1 END ASC, cards.edhrec_rank IS NULL, cards.edhrec_rank ASC, cards.name ASC";
      } else if (q.sortBy === "low-mv") {
        orderBySql =
          "cards.cmc ASC, cards.edhrec_rank IS NULL, cards.edhrec_rank ASC, cards.name ASC";
      }

      const fetchLimit = Math.min(q.limit * 3, 60);
      const rows = db
        .prepare(
          `SELECT cards.* FROM cards
           WHERE ${where.join(" AND ")}
           ORDER BY ${orderBySql}
           LIMIT ?`,
        )
        .all(...args, fetchLimit) as CardRow[];

      let keptForQuery = 0;
      for (const row of rows) {
        if (q.untappedLandOnly && isCardAlwaysTappedLand(row.type_line ?? "", row.oracle_text ?? "")) {
          continue;
        }
        if (!passesHardFilters(row)) continue;
        addCandidate(row, q.queryId, "local-db", otagBoost);
        keptForQuery += 1;
        if (keptForQuery >= q.limit) break;
      }
    }

    // Deterministic ranking: priorityBoost desc -> matchedQueryCount desc -> edhrec_rank asc -> name asc -> oracle_id asc
    const ranked = [...collected.values()]
      .sort((a, b) => {
        if (b.priorityBoost !== a.priorityBoost) return b.priorityBoost - a.priorityBoost;
        if (b.matchedQueryIds.size !== a.matchedQueryIds.size) {
          return b.matchedQueryIds.size - a.matchedQueryIds.size;
        }
        const ra = a.row.edhrec_rank ?? Number.MAX_SAFE_INTEGER;
        const rb = b.row.edhrec_rank ?? Number.MAX_SAFE_INTEGER;
        if (ra !== rb) return ra - rb;
        return (
          a.row.name.localeCompare(b.row.name) ||
          a.row.oracle_id.localeCompare(b.row.oracle_id)
        );
      })
      .slice(0, maxPoolSize);

    const candidates: AssistantCandidateCard[] = ranked.map((item, idx) => {
      const row = item.row;
      const typeLine = row.type_line ?? "Card";
      const oracleText = row.oracle_text ?? "";
      const keywords = parseJsonArray(row.keywords);
      const producedMana = parseJsonArray(row.produced_mana).filter(
        (c): c is "W" | "U" | "B" | "R" | "G" | "C" => ["W", "U", "B", "R", "G", "C"].includes(c),
      );
      const colorIdentity = parseJsonArray(row.color_identity).filter(
        (c): c is "W" | "U" | "B" | "R" | "G" => ["W", "U", "B", "R", "G"].includes(c),
      );
      const frontType = typeLine.split("//")[0] ?? typeLine;
      const isLand = /\bLand\b/.test(frontType.split("—")[0] ?? frontType);
      const indexedRoleRows = getIndexedRolesStmt.all(row.oracle_id) as Array<{ role_tag: string }>;
      const mergedRoleTags = new Set<AssistantRoleFilterTag>(
        classifyDeterministicRoleTags({
          typeLine,
          oracleText,
          keywords,
          producedMana,
          cmc: row.cmc,
        }),
      );
      for (const r of indexedRoleRows) {
        const parsed = assistantRoleFilterTagSchema.safeParse(r.role_tag);
        if (parsed.success) mergedRoleTags.add(parsed.data);
      }
      return {
        shortRef: `k${idx + 1}`,
        oracleId: row.oracle_id,
        name: row.name,
        manaCost: row.mana_cost ?? null,
        manaValue: row.cmc,
        typeLine,
        oracleText: row.oracle_text ?? null,
        colorIdentity,
        producedMana,
        keywords,
        isLand,
        isAlwaysTappedLand: isCardAlwaysTappedLand(typeLine, oracleText),
        priceUsd: parsePriceUsd(row.price_usd),
        edhrecRank: row.edhrec_rank ?? null,
        roleTags: [...mergedRoleTags].sort(),
        matchedQueryIds: [...item.matchedQueryIds].sort(),
        source: item.source,
        isGameChanger: isGameChangerName(row.name),
        isPermanentFastManaGc: isPermanentFastManaGameChangerName(row.name),
      };
    });

    const poolHash = hash({
      cardDataVersion,
      commanderPolicyVersion: input.commanderPolicyVersion,
      bracketPolicyVersion: input.bracketPolicyVersion,
      oracleIds: candidates.map((c) => c.oracleId),
    });

    return assistantCandidatePoolSchema.parse({
      schemaVersion: "AssistantCandidatePool@1",
      cardDataVersion,
      commanderPolicyVersion: input.commanderPolicyVersion,
      bracketPolicyVersion: input.bracketPolicyVersion,
      priceSnapshotDate,
      poolHash,
      candidates,
    });
  } finally {
    if (ownsDerivedDb) derivedDb.close();
  }
}
