import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { sha256HexUtf8 } from "@/modules/deck-analysis/01-basic-analysis/analysis-deck-key";
import { cardDatasetVersion } from "@/modules/data-foundation/scryfall-card-data";
import type { AssistantRoleFilterTag } from "../contracts";

export const ASSISTANT_DERIVED_INDEX_SCHEMA_VERSION = "AssistantDerivedIndex@4" as const;

type IndexSourceCardRow = {
  oracle_id: string;
  name: string;
  type_line: string | null;
  oracle_text: string | null;
  keywords: string | null;
  produced_mana: string | null;
  cmc: number;
};

export function isCardAlwaysTappedLand(typeLine: string, oracleText: string): boolean {
  const frontType = typeLine.split("//")[0] ?? typeLine;
  if (!/\bLand\b/.test(frontType.split("—")[0] ?? frontType)) return false;
  const text = oracleText.toLowerCase();
  if (!/enters(?: the battlefield)? tapped/.test(text)) return false;
  // Exclude conditional untap lands ("unless", "as it enters, you may pay", "if you control")
  if (/(?:unless|you may pay|if you control|if you have|as long as)/.test(text)) return false;
  return true;
}

/**
 * Identify lands that enter tapped intentionally because they provide real functional utility
 * (Surveil, Channel, Cycling, MDFC spell front/back, graveyard hate, recursion, draw, or tutoring),
 * so Assistant does not naively lump them with vanilla Guildgates/taplands.
 */
export function isCardUtilityTappedLand(typeLine: string, oracleText: string): boolean {
  const frontType = typeLine.split("//")[0] ?? typeLine;
  const isDoubleFaced = typeLine.includes("//");
  if (!/\bLand\b/.test(frontType.split("—")[0] ?? frontType) && !isDoubleFaced) return false;
  const text = oracleText.toLowerCase();
  if (isDoubleFaced && /\bLand\b/i.test(typeLine)) return true;
  if (
    /\bsurveil\b|\bchannel\b|\bcycling\b|\bdraw a card\b|\bexile target .*?graveyard|\bexile all cards from .*?graveyard|\breturn target .*? from your graveyard|\bsearch your library for a (?:card|creature|artifact|enchantment|instant|sorcery)|\bscry [1-9]\b|\bmill\b|\bcreate a .*?token|\bventure into the dungeon\b|\bproliferate\b/.test(
      text,
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Deterministic, zero-LLM functional role tagger derived solely from immutable card facts.
 * Never consumes offline card scores.
 */
export function classifyDeterministicRoleTags(row: {
  typeLine: string;
  oracleText: string;
  keywords: readonly string[];
  producedMana: readonly string[];
  cmc: number;
}): AssistantRoleFilterTag[] {
  const tags = new Set<AssistantRoleFilterTag>();
  const frontType = (row.typeLine.split("//")[0] ?? row.typeLine).split("—")[0] ?? "";
  const isLand = /\bLand\b/.test(frontType);
  const text = row.oracleText.toLowerCase();
  const fullType = row.typeLine.toLowerCase();

  if (isLand) {
    if (!isCardAlwaysTappedLand(row.typeLine, row.oracleText)) {
      tags.add("untapped-land");
    }
    if (isCardUtilityTappedLand(row.typeLine, row.oracleText) || /\bchannel\b|\bsurveil\b/.test(text)) {
      tags.add("modal-utility-land");
    }
    const coloredMana = row.producedMana.filter((c) => ["W", "U", "B", "R", "G"].includes(c));
    if (
      coloredMana.length >= 2 ||
      /add one mana of any color|search your library for a (?:basic )?(?:land|plains|island|swamp|mountain|forest)/.test(
        text,
      )
    ) {
      tags.add("fixing-land");
    }
  } else {
    // Mana acceleration / ramp
    if (
      /\bartifact\b/.test(frontType.toLowerCase()) &&
      (row.producedMana.length > 0 || /add \{/.test(text) || /add (?:one|two|three) mana/.test(text))
    ) {
      tags.add("mana-rock");
      tags.add("ramp");
    }
    if (
      /search your library for (?:a |up to (?:two|three) )?(?:basic )?(?:land|plains|island|swamp|mountain|forest).*?onto the battlefield/.test(
        text,
      ) ||
      /you may play an additional land/.test(text)
    ) {
      tags.add("land-ramp");
      tags.add("ramp");
    }
    if (
      /\bcreature\b/.test(frontType.toLowerCase()) &&
      row.cmc <= 3 &&
      (row.producedMana.length > 0 || /\{t\}: add /.test(text))
    ) {
      tags.add("ramp");
    }
  }

  // Card draw / advantage
  if (/draw (?:a |two |three |four |x |\d+ )?cards?|look at the top .*? put .*? into your hand/.test(text)) {
    tags.add("card-draw");
  }

  // Tutor (non-land search)
  if (
    /search your library for a (?:card|creature|artifact|enchantment|instant|sorcery|planeswalker|equipment|aura)/.test(
      text,
    )
  ) {
    tags.add("tutor");
  }

  // Board wipe
  if (
    /(?:destroy|exile) all (?:creatures|nonland permanents|artifacts|enchantments|permanents)|all creatures get -\d+\/-\d+|each creature deals|deals \d+ damage to each creature/.test(
      text,
    )
  ) {
    tags.add("board-wipe");
    tags.add("removal");
  }

  // Targeted removal
  if (
    /(?:destroy|exile) target (?:creature|artifact|enchantment|permanent|nonland permanent|planeswalker)|return target (?:nonland permanent|creature|permanent) to its owner's hand/.test(
      text,
    )
  ) {
    tags.add("removal");
  }

  // Counterspell
  if (/counter target (?:spell|noncreature|creature|instant|sorcery|activated|triggered)/.test(text)) {
    tags.add("counterspell");
  }

  // Graveyard hate
  if (
    /exile (?:all cards from |target |up to .*? )?(?:graveyard|cards? (?:from|in) (?:a |an opponent's |all )?graveyards?)|cards in graveyards can't/.test(
      text,
    )
  ) {
    tags.add("graveyard-hate");
  }

  // Protection
  if (
    /(?:gains?|have|has) (?:hexproof|indestructible|shroud|ward|protection from)|phase(?:s)? out/.test(
      text,
    )
  ) {
    tags.add("protection");
  }

  // Recursion
  if (
    /return (?:target |all |a )?.*?(?:card|creature|artifact|enchantment|permanent)s? from your graveyard to (?:the battlefield|your hand)|you may (?:cast|play) .*? from your graveyard/.test(
      text,
    )
  ) {
    tags.add("recursion");
  }

  // Theme synergies
  if (/enchantment|constellation|aura\b/.test(text) || /\benchantment\b/.test(fullType)) {
    if (/whenever (?:you cast an enchantment|an enchantment enters)|for each enchantment|enchantment spells you cast/.test(text)) {
      tags.add("enchantment-synergy");
    }
  }
  if (/whenever (?:you cast an artifact|an artifact enters)|for each artifact|artifact spells you cast|affinity for artifacts/.test(text)) {
    tags.add("artifact-synergy");
  }
  if (/sacrifice (?:a|another) (?:creature|artifact|enchantment|permanent):/.test(text)) {
    tags.add("sacrifice-outlet");
  }
  if (/create (?:a |an |two |three |x |\d+ )?.*? token/.test(text)) {
    tags.add("token-generator");
  }
  if (/you gain (?:\d+|x) life|whenever you gain life|lifelink/.test(text) || row.keywords.some((k) => k.toLowerCase() === "lifelink")) {
    tags.add("lifegain");
  }

  // Commander archetype & engine tags (AssistantDerivedIndex@2)
  if (
    /\bsurveil\b|\bmill\b|put .*? from your library into your graveyard|search your library for a .*? put (?:that card|it) into your graveyard|draw .*?, then discard|connive|dredge/.test(
      text,
    )
  ) {
    tags.add("graveyard-enabler");
  }
  if (
    /exile (?:target |another |up to .*? )?.*? then return (?:it|that card|those cards) to the battlefield|flicker|blink/.test(
      text,
    )
  ) {
    tags.add("blink-flicker");
  }
  if (
    /enter(?:s| the battlefield)? as a copy of|create a token that's a copy of|becomes a copy of/.test(
      text,
    )
  ) {
    tags.add("clone-copy");
  }
  if (
    /\bcreature\b/.test(frontType.toLowerCase()) &&
    /when .*? enters(?: the battlefield)?,/.test(text)
  ) {
    tags.add("etb-value-creature");
  }
  if (
    !isLand &&
    row.cmc <= 2 &&
    (tags.has("removal") || tags.has("counterspell") || tags.has("protection") || tags.has("graveyard-hate"))
  ) {
    tags.add("cheap-interaction");
  }

  // Commander outlet, looter & creature-utility tags (AssistantDerivedIndex@4)
  if (
    /whenever (?:another |a )?creature(?:s)?(?: you control)? (?:enters|dies|leaves).*?(?:each opponent loses|target opponent loses|deals? \d+ damage to (?:each opponent|any target|target player)|mills? )/i.test(
      text,
    ) ||
    /whenever (?:another |a )?(?:permanent|artifact|creature)(?: you control)? enters.*?(?:each opponent mills|each opponent loses)/i.test(
      text,
    )
  ) {
    tags.add("etb-death-outlet");
  }
  if (
    /draw (?:a |two |three )?cards?, then discard|discard a card: draw|connive|blood token|loot/.test(
      text,
    )
  ) {
    tags.add("looter-discard");
  }
  if (/\bcreature\b/.test(frontType.toLowerCase()) && tags.has("ramp")) {
    tags.add("creature-ramp");
  }
  if (/\bcreature\b/.test(frontType.toLowerCase()) && (tags.has("removal") || tags.has("graveyard-hate"))) {
    tags.add("creature-removal");
  }
  if (
    isLand &&
    !isCardAlwaysTappedLand(row.typeLine, row.oracleText) &&
    (/draw a card|surveil|mill|hexproof|indestructible|return target|exile target|create a .*?token|sacrifice /.test(
      text,
    ) ||
      /\bchannel\b/.test(text))
  ) {
    tags.add("utility-untapped-land");
  }

  return [...tags].sort();
}

function defaultDerivedIndexPath(cardDataVersion: string): string {
  const hash16 = sha256HexUtf8(cardDataVersion).slice(0, 16);
  const baseDir = process.env.POX_ASSISTANT_INDEX_DIR
    ? path.resolve(process.env.POX_ASSISTANT_INDEX_DIR)
    : path.join(process.cwd(), "data", "assistant-search-indexes");
  return path.join(baseDir, `assistant-index-${hash16}.sqlite`);
}

function mapCatalogOperationToRoleTags(operation: string): AssistantRoleFilterTag[] {
  const op = operation.toLowerCase();
  const out: AssistantRoleFilterTag[] = [];
  if (op.includes("draw")) out.push("card-draw");
  if (op.includes("tutor") || op.includes("search_library")) out.push("tutor");
  if (op.includes("add_mana") || op.includes("ramp")) out.push("ramp");
  if (op.includes("destroy") || op.includes("exile")) out.push("removal");
  if (op.includes("counter")) out.push("counterspell");
  if (op.includes("return_from_graveyard") || op.includes("reanimate")) out.push("recursion");
  if (op.includes("create_token")) out.push("token-generator");
  if (op.includes("sacrifice")) out.push("sacrifice-outlet");
  if (op.includes("gain_life")) out.push("lifegain");
  if (op.includes("mill") || op.includes("surveil") || op.includes("discard")) {
    out.push("graveyard-enabler");
  }
  if (op.includes("lose_life") || op.includes("drain")) out.push("etb-death-outlet");
  if (op.includes("copy") || op.includes("clone")) out.push("clone-copy");
  if (op.includes("blink") || op.includes("flicker")) out.push("blink-flicker");
  return out;
}

/**
 * Lazily build or open the version-bound derived read-only FTS5 + role index
 * for the active card database. Never mutates the original immutable card snapshot.
 */
export function ensureDerivedAssistantIndex(
  cardsDb: Database.Database,
  options?: { indexPath?: string; semanticCatalogPath?: string | null },
): Database.Database {
  const dataVersion = cardDatasetVersion(cardsDb);
  const indexPath = options?.indexPath ?? defaultDerivedIndexPath(dataVersion);

  if (fs.existsSync(indexPath)) {
    try {
      const existing = new Database(indexPath, { readonly: true, fileMustExist: true });
      const metaRows = existing.prepare("SELECT key, value FROM meta").all() as Array<{
        key: string;
        value: string;
      }>;
      const meta = Object.fromEntries(metaRows.map((r) => [r.key, r.value]));
      if (
        meta.schema_version === ASSISTANT_DERIVED_INDEX_SCHEMA_VERSION &&
        meta.card_data_version === dataVersion
      ) {
        return existing;
      }
      existing.close();
    } catch {
      // Rebuild cleanly if incomplete or corrupted.
    }
  }

  fs.mkdirSync(path.dirname(indexPath), { recursive: true });
  const tempPath = `${indexPath}.${process.pid}.${Date.now()}.tmp`;
  if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);

  const buildDb = new Database(tempPath);
  try {
    buildDb.pragma("journal_mode = OFF");
    buildDb.pragma("synchronous = OFF");
    buildDb.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE VIRTUAL TABLE card_fts USING fts5(
        oracle_id UNINDEXED,
        name,
        type_line,
        oracle_text,
        keywords
      );
      CREATE TABLE card_role_tags (
        oracle_id TEXT NOT NULL,
        role_tag TEXT NOT NULL,
        source TEXT NOT NULL,
        PRIMARY KEY (oracle_id, role_tag)
      );
      CREATE INDEX idx_card_role_tags_tag ON card_role_tags(role_tag, oracle_id);
    `);

    const rows = cardsDb
      .prepare(
        `SELECT oracle_id, name, type_line, oracle_text, keywords, produced_mana, cmc
         FROM cards
         WHERE legal_commander = 1`,
      )
      .all() as IndexSourceCardRow[];

    const insertFts = buildDb.prepare(
      "INSERT INTO card_fts (oracle_id, name, type_line, oracle_text, keywords) VALUES (?, ?, ?, ?, ?)",
    );
    const insertTag = buildDb.prepare(
      "INSERT OR IGNORE INTO card_role_tags (oracle_id, role_tag, source) VALUES (?, ?, ?)",
    );

    const ingestCards = buildDb.transaction((cards: IndexSourceCardRow[]) => {
      for (const row of cards) {
        const keywords = row.keywords ? (JSON.parse(row.keywords) as string[]) : [];
        const producedMana = row.produced_mana ? (JSON.parse(row.produced_mana) as string[]) : [];
        insertFts.run(
          row.oracle_id,
          row.name,
          row.type_line ?? "",
          row.oracle_text ?? "",
          keywords.join(" "),
        );
        const tags = classifyDeterministicRoleTags({
          typeLine: row.type_line ?? "",
          oracleText: row.oracle_text ?? "",
          keywords,
          producedMana,
          cmc: row.cmc,
        });
        for (const tag of tags) {
          insertTag.run(row.oracle_id, tag, "deterministic-facts");
        }
      }
    });
    ingestCards(rows);

    // Optionally augment role tags from read-only shared semantic catalog (catalog-v1.sqlite) if present.
    const catalogPath =
      options?.semanticCatalogPath !== undefined
        ? options.semanticCatalogPath
        : path.join(process.cwd(), ".runtime", "analysis-v2", "semantic-library", "catalog-v1.sqlite");
    if (catalogPath && fs.existsSync(catalogPath)) {
      let catalogDb: Database.Database | null = null;
      try {
        catalogDb = new Database(catalogPath, { readonly: true, fileMustExist: true });
        const hasTagTable = catalogDb
          .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='card_tags'")
          .get();
        if (hasTagTable) {
          const colInfo = catalogDb.prepare("PRAGMA table_info(card_tags)").all() as Array<{
            name: string;
          }>;
          const colNames = new Set(colInfo.map((c) => c.name));
          const valueCol = colNames.has("tag_value") ? "tag_value" : colNames.has("tag") ? "tag" : null;
          if (valueCol) {
            const whereClause = colNames.has("tag_kind")
              ? "WHERE tag_kind IN ('operation', 'ability_kind')"
              : "";
            const catalogTags = catalogDb
              .prepare(`SELECT DISTINCT oracle_id, ${valueCol} AS tag FROM card_tags ${whereClause} LIMIT 250000`)
              .all() as Array<{ oracle_id: string; tag: string }>;
            const ingestCatalog = buildDb.transaction(
              (items: Array<{ oracle_id: string; tag: string }>) => {
                for (const item of items) {
                  for (const mapped of mapCatalogOperationToRoleTags(item.tag)) {
                    insertTag.run(item.oracle_id, mapped, "semantic-catalog");
                  }
                }
              },
            );
            ingestCatalog(catalogTags);
          }
        }
      } catch {
        // Optional enrichment only; deterministic index remains self-sufficient.
      } finally {
        catalogDb?.close();
      }
    }

    const putMeta = buildDb.prepare("INSERT INTO meta (key, value) VALUES (?, ?)");
    putMeta.run("schema_version", ASSISTANT_DERIVED_INDEX_SCHEMA_VERSION);
    putMeta.run("card_data_version", dataVersion);
    putMeta.run("built_at", new Date().toISOString());
    putMeta.run("card_count", String(rows.length));
  } finally {
    buildDb.close();
  }

  try {
    fs.renameSync(tempPath, indexPath);
  } catch {
    if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
  }

  return new Database(indexPath, { readonly: true, fileMustExist: true });
}
