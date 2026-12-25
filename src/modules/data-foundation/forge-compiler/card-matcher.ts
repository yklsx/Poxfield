/**
 * Stage 5: Unicode NFD + Multi-Face Card Matcher (`ForgeCardAst@1` <-> `data/cards.sqlite`).
 *
 * Matches Forge scripts by internal `Name:` (and `ALTERNATE` secondary face names, `MeldPair`,
 * and normalized keys) against all Commander-legal cards in `data/cards.sqlite`.
 */
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import type { ForgeCardAst } from "./contracts";
import { lexForgeCardScript } from "./lexer-and-faces";

export type LocalCardDbRow = {
  oracle_id: string;
  name: string;
  normalized_name: string;
  mana_cost: string | null;
  cmc: number;
  colors: string | null;
  color_identity: string | null;
  produced_mana: string | null;
  type_line: string | null;
  oracle_text: string | null;
  keywords: string | null;
  power: string | null;
  toughness: string | null;
  loyalty: string | null;
  layout: string;
  edhrec_rank: number | null;
  legal_commander: number;
  face_data: string | null;
};

export type MatchedCardPair = {
  card: LocalCardDbRow;
  ast: ForgeCardAst;
  matchedBy:
    | "exact-normalized"
    | "multiface-combined"
    | "front-face"
    | "meld-back-face"
    | "alias-normalized";
};

export type ForgeMatchResult = {
  totalForgeScripts: number;
  totalCommanderLegalCards: number;
  matched: MatchedCardPair[];
  missing: Array<{
    oracleId: string;
    name: string;
    layout: string;
    edhrecRank: number | null;
  }>;
  matchRate: number;
};

/**
 * Normalize a card or face name using Unicode NFD decomposition, stripping diacritics,
 * unifying curly quotes/dashes and AE ligatures, and keeping lowercase alphanumerics.
 */
export function normalizeForgeCardKey(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[Ææ]/g, "ae")
    .replace(/[Œœ]/g, "oe")
    .replace(/[’‘`´]/g, "'")
    .replace(/[–—−]/g, "-")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/**
 * Recursively scan all `.txt` card scripts in Forge's `cardsfolder/` directory and lex them.
 */
export function loadAllForgeCardScripts(cardsFolderDir: string): ForgeCardAst[] {
  const results: ForgeCardAst[] = [];
  if (!fs.existsSync(cardsFolderDir)) {
    throw new Error(`Forge cardsfolder directory not found: ${cardsFolderDir}`);
  }

  const walk = (dir: string) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const dirent of entries) {
      const fullPath = path.join(dir, dirent.name);
      if (dirent.isDirectory()) {
        walk(fullPath);
      } else if (dirent.isFile() && dirent.name.endsWith(".txt")) {
        const rel = path.relative(cardsFolderDir, fullPath).replace(/\\/g, "/");
        const content = fs.readFileSync(fullPath, "utf8");
        results.push(lexForgeCardScript(content, rel));
      }
    }
  };
  walk(cardsFolderDir);
  return results;
}

/**
 * Build multi-key lookup indexes over all lexed Forge card scripts.
 */
export function buildForgeScriptIndex(scripts: readonly ForgeCardAst[]) {
  const byFullKey = new Map<string, ForgeCardAst>();
  const byCombinedKey = new Map<string, ForgeCardAst>();
  const byFrontFaceKey = new Map<string, ForgeCardAst>();
  const byMeldBackKey = new Map<string, ForgeCardAst>();
  const byFilenameKey = new Map<string, ForgeCardAst>();

  for (const ast of scripts) {
    const front = ast.faces[0];
    if (!front || !front.name) continue;

    const frontKey = normalizeForgeCardKey(front.name);
    if (!byFrontFaceKey.has(frontKey)) {
      byFrontFaceKey.set(frontKey, ast);
    }

    if (ast.faces.length === 1) {
      if (!byFullKey.has(frontKey)) {
        byFullKey.set(frontKey, ast);
      }
    } else {
      const combinedName = ast.faces.map((f) => f.name).join(" // ");
      const combinedKey = normalizeForgeCardKey(combinedName);
      if (!byCombinedKey.has(combinedKey)) {
        byCombinedKey.set(combinedKey, ast);
      }
      // Also index Meld back faces (`faces[1]` when `alternateMode === "Meld"`)
      if (front.alternateMode === "Meld" && ast.faces[1]?.name) {
        const backKey = normalizeForgeCardKey(ast.faces[1].name);
        if (!byMeldBackKey.has(backKey)) {
          byMeldBackKey.set(backKey, ast);
        }
      }
      // Also index single front key for double-faced/transform/adventure/flip lookup
      if (!byFullKey.has(combinedKey)) {
        byFullKey.set(combinedKey, ast);
      }
    }

    // Filename stem fallback
    const stem = path.posix.basename(ast.relativePath, ".txt");
    const stemKey = normalizeForgeCardKey(stem);
    if (stemKey && !byFilenameKey.has(stemKey)) {
      byFilenameKey.set(stemKey, ast);
    }
  }

  return {
    byFullKey,
    byCombinedKey,
    byFrontFaceKey,
    byMeldBackKey,
    byFilenameKey,
  };
}

/**
 * Match all Commander-legal cards from `data/cards.sqlite` against loaded Forge scripts.
 */
export function matchForgeScriptsToCardDb(
  cardsDbPath: string,
  scripts: readonly ForgeCardAst[],
): ForgeMatchResult {
  const index = buildForgeScriptIndex(scripts);
  const db = new Database(cardsDbPath, { readonly: true, fileMustExist: true });

  try {
    const colInfo = db.prepare("PRAGMA table_info(cards)").all() as Array<{ name: string }>;
    const hasFaceData = colInfo.some((c) => c.name === "face_data");
    const rows = db
      .prepare(
        `SELECT oracle_id, name, normalized_name, mana_cost, cmc, colors, color_identity,
                produced_mana, type_line, oracle_text, keywords, power, toughness, loyalty,
                layout, edhrec_rank, legal_commander, ${hasFaceData ? "face_data" : "NULL AS face_data"}
         FROM cards
         WHERE legal_commander = 1
         ORDER BY CASE WHEN edhrec_rank IS NULL THEN 1 ELSE 0 END, edhrec_rank ASC, name ASC`,
      )
      .all() as LocalCardDbRow[];

    // Also load card_aliases (e.g., Universes Within / Godzilla / flavor aliases)
    const aliasesByOracle = new Map<string, string[]>();
    const hasAliases = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='card_aliases'")
      .get();
    if (hasAliases) {
      const aliasCols = db.prepare("PRAGMA table_info(card_aliases)").all() as Array<{ name: string }>;
      const aliasCol = aliasCols.some((c) => c.name === "alias") ? "alias" : "alias_name";
      const aliasRows = db
        .prepare(`SELECT oracle_id, ${aliasCol} AS alias_text FROM card_aliases`)
        .all() as Array<{ oracle_id: string; alias_text: string }>;
      for (const a of aliasRows) {
        const list = aliasesByOracle.get(a.oracle_id) ?? [];
        list.push(a.alias_text);
        aliasesByOracle.set(a.oracle_id, list);
      }
    }

    const matched: MatchedCardPair[] = [];
    const missing: ForgeMatchResult["missing"] = [];

    for (const card of rows) {
      const fullKey = normalizeForgeCardKey(card.name);
      let ast = index.byFullKey.get(fullKey);
      let matchedBy: MatchedCardPair["matchedBy"] | null = ast ? "exact-normalized" : null;

      if (!ast) {
        ast = index.byCombinedKey.get(fullKey);
        if (ast) matchedBy = "multiface-combined";
      }

      // Split on `//` and try front face or combined faces from face_data
      if (!ast && card.name.includes("//")) {
        const parts = card.name.split("//").map((p) => p.trim());
        const combined = normalizeForgeCardKey(parts.join(" // "));
        ast = index.byCombinedKey.get(combined);
        if (ast) {
          matchedBy = "multiface-combined";
        } else {
          const frontOnly = normalizeForgeCardKey(parts[0]);
          ast = index.byFrontFaceKey.get(frontOnly) ?? index.byFullKey.get(frontOnly);
          if (ast) matchedBy = "front-face";
        }
      }

      // Try front-face index directly (e.g., Forge has two faces for a card whose Scryfall name is front-only or meld)
      if (!ast) {
        ast = index.byFrontFaceKey.get(fullKey);
        if (ast) matchedBy = "front-face";
      }

      // Try Meld back-face index (eliminates meld back-face gaps!)
      if (!ast) {
        ast = index.byMeldBackKey.get(fullKey);
        if (ast) matchedBy = "meld-back-face";
      }

      // Try filename key (handles punctuation/spacing edge cases)
      if (!ast) {
        ast = index.byFilenameKey.get(fullKey);
        if (ast) matchedBy = "alias-normalized";
      }

      // Try card_aliases (e.g., Universes Beyond / Universes Within equivalence)
      if (!ast) {
        const aliases = aliasesByOracle.get(card.oracle_id) ?? [];
        for (const alias of aliases) {
          const aKey = normalizeForgeCardKey(alias);
          const candidate =
            index.byFullKey.get(aKey) ??
            index.byCombinedKey.get(aKey) ??
            index.byFrontFaceKey.get(aKey) ??
            index.byFilenameKey.get(aKey);
          if (candidate) {
            ast = candidate;
            matchedBy = "alias-normalized";
            break;
          }
        }
      }

      if (ast && matchedBy) {
        matched.push({ card, ast, matchedBy });
      } else {
        missing.push({
          oracleId: card.oracle_id,
          name: card.name,
          layout: card.layout,
          edhrecRank: card.edhrec_rank,
        });
      }
    }

    const totalCommanderLegalCards = rows.length;
    const matchRate =
      totalCommanderLegalCards === 0
        ? 1
        : Number((matched.length / totalCommanderLegalCards).toFixed(6));

    return {
      totalForgeScripts: scripts.length,
      totalCommanderLegalCards,
      matched,
      missing,
      matchRate,
    };
  } finally {
    db.close();
  }
}
