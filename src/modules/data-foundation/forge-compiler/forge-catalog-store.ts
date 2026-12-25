/**
 * Stage 5b: SQLite Materialized Catalog Store for `ForgeCardIR@1`
 * (`.runtime/analysis-v2/forge-semantic/forge-catalog-v1.sqlite`).
 *
 * Read/write local store supporting bulk transactional build, instant oracle_id/name lookup,
 * manifest provenance, missing card tracking, and cached fallback cards (e.g. the ~15 missing cards).
 */
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import type { ForgeCardIR, ForgeCatalogManifest } from "./contracts";

export const DEFAULT_FORGE_CATALOG_REL_PATH =
  ".runtime/analysis-v2/forge-semantic/forge-catalog-v1.sqlite" as const;

export type MissingCardRecord = {
  oracleId: string;
  name: string;
  layout: string;
  edhrecRank: number | null;
};

export class ForgeCatalogStore {
  private readonly db: Database.Database;
  private readonly readonly: boolean;

  constructor(dbPath: string, options?: { readonly?: boolean }) {
    this.readonly = options?.readonly ?? false;
    if (!this.readonly) {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new Database(dbPath, {
      readonly: this.readonly,
      fileMustExist: this.readonly,
    });
    if (!this.readonly) {
      this.db.pragma("journal_mode = WAL");
      this.db.pragma("synchronous = NORMAL");
      this.ensureSchema();
    }
  }

  private ensureSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS manifest (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        manifest_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS forge_cards (
        oracle_id TEXT PRIMARY KEY,
        card_name TEXT NOT NULL,
        normalized_name TEXT NOT NULL,
        layout TEXT NOT NULL,
        source TEXT NOT NULL,
        forge_script_path TEXT,
        ir_hash TEXT NOT NULL,
        total_abilities INTEGER NOT NULL,
        mapped_abilities INTEGER NOT NULL,
        unmapped_abilities INTEGER NOT NULL,
        has_mana INTEGER NOT NULL,
        has_tutor INTEGER NOT NULL,
        has_draw INTEGER NOT NULL,
        has_interaction INTEGER NOT NULL,
        has_recursion INTEGER NOT NULL,
        ir_json TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_forge_cards_norm_name ON forge_cards(normalized_name);
      CREATE INDEX IF NOT EXISTS idx_forge_cards_source ON forge_cards(source);

      CREATE TABLE IF NOT EXISTS missing_cards (
        oracle_id TEXT PRIMARY KEY,
        card_name TEXT NOT NULL,
        layout TEXT NOT NULL,
        edhrec_rank INTEGER
      );
    `);
  }

  writeCatalog(params: {
    manifest: ForgeCatalogManifest;
    cards: readonly ForgeCardIR[];
    missing: readonly MissingCardRecord[];
  }): void {
    if (this.readonly) {
      throw new Error("Cannot write to a read-only ForgeCatalogStore.");
    }
    const clearManifest = this.db.prepare("DELETE FROM manifest");
    const insertManifest = this.db.prepare("INSERT INTO manifest (id, manifest_json) VALUES (1, ?)");
    const clearCards = this.db.prepare("DELETE FROM forge_cards WHERE source = 'forge-ir'");
    const upsertCard = this.db.prepare(`
      INSERT INTO forge_cards (
        oracle_id, card_name, normalized_name, layout, source, forge_script_path, ir_hash,
        total_abilities, mapped_abilities, unmapped_abilities,
        has_mana, has_tutor, has_draw, has_interaction, has_recursion, ir_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(oracle_id) DO UPDATE SET
        card_name = excluded.card_name,
        normalized_name = excluded.normalized_name,
        layout = excluded.layout,
        source = excluded.source,
        forge_script_path = excluded.forge_script_path,
        ir_hash = excluded.ir_hash,
        total_abilities = excluded.total_abilities,
        mapped_abilities = excluded.mapped_abilities,
        unmapped_abilities = excluded.unmapped_abilities,
        has_mana = excluded.has_mana,
        has_tutor = excluded.has_tutor,
        has_draw = excluded.has_draw,
        has_interaction = excluded.has_interaction,
        has_recursion = excluded.has_recursion,
        ir_json = excluded.ir_json
    `);
    const clearMissing = this.db.prepare("DELETE FROM missing_cards");
    const insertMissing = this.db.prepare(
      "INSERT OR REPLACE INTO missing_cards (oracle_id, card_name, layout, edhrec_rank) VALUES (?, ?, ?, ?)",
    );

    const tx = this.db.transaction(() => {
      clearManifest.run();
      insertManifest.run(JSON.stringify(params.manifest));
      clearCards.run();
      for (const card of params.cards) {
        upsertCard.run(
          card.oracleId,
          card.cardName,
          card.normalizedName,
          card.layout,
          card.source,
          card.forgeScriptPath,
          card.irHash,
          card.summary.totalAbilities,
          card.summary.mappedAbilities,
          card.summary.unmappedAbilities,
          card.summary.hasManaProduction ? 1 : 0,
          card.summary.hasTutor ? 1 : 0,
          card.summary.hasDraw ? 1 : 0,
          card.summary.hasInteraction ? 1 : 0,
          card.summary.hasRecursion ? 1 : 0,
          JSON.stringify(card),
        );
      }
      clearMissing.run();
      for (const m of params.missing) {
        insertMissing.run(m.oracleId, m.name, m.layout, m.edhrecRank);
      }
    });
    tx();
  }

  upsertFallbackCard(card: ForgeCardIR): void {
    if (this.readonly) {
      throw new Error("Cannot write fallback card to a read-only ForgeCatalogStore.");
    }
    this.db
      .prepare(
        `INSERT OR REPLACE INTO forge_cards (
          oracle_id, card_name, normalized_name, layout, source, forge_script_path, ir_hash,
          total_abilities, mapped_abilities, unmapped_abilities,
          has_mana, has_tutor, has_draw, has_interaction, has_recursion, ir_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        card.oracleId,
        card.cardName,
        card.normalizedName,
        card.layout,
        card.source,
        card.forgeScriptPath,
        card.irHash,
        card.summary.totalAbilities,
        card.summary.mappedAbilities,
        card.summary.unmappedAbilities,
        card.summary.hasManaProduction ? 1 : 0,
        card.summary.hasTutor ? 1 : 0,
        card.summary.hasDraw ? 1 : 0,
        card.summary.hasInteraction ? 1 : 0,
        card.summary.hasRecursion ? 1 : 0,
        JSON.stringify(card),
      );
  }

  getManifest(): ForgeCatalogManifest | null {
    const row = this.db.prepare("SELECT manifest_json FROM manifest WHERE id = 1").get() as
      | { manifest_json: string }
      | undefined;
    return row ? (JSON.parse(row.manifest_json) as ForgeCatalogManifest) : null;
  }

  getByOracleId(oracleId: string): ForgeCardIR | null {
    const row = this.db
      .prepare("SELECT ir_json FROM forge_cards WHERE oracle_id = ?")
      .get(oracleId) as { ir_json: string } | undefined;
    return row ? (JSON.parse(row.ir_json) as ForgeCardIR) : null;
  }

  getByOracleIds(oracleIds: readonly string[]): Map<string, ForgeCardIR> {
    const result = new Map<string, ForgeCardIR>();
    if (oracleIds.length === 0) return result;
    const stmt = this.db.prepare("SELECT ir_json FROM forge_cards WHERE oracle_id = ?");
    for (const id of oracleIds) {
      const row = stmt.get(id) as { ir_json: string } | undefined;
      if (row) result.set(id, JSON.parse(row.ir_json) as ForgeCardIR);
    }
    return result;
  }

  getByNormalizedName(normalizedName: string): ForgeCardIR | null {
    const row = this.db
      .prepare("SELECT ir_json FROM forge_cards WHERE normalized_name = ? LIMIT 1")
      .get(normalizedName) as { ir_json: string } | undefined;
    return row ? (JSON.parse(row.ir_json) as ForgeCardIR) : null;
  }

  listMissingCards(): MissingCardRecord[] {
    const rows = this.db
      .prepare(
        "SELECT oracle_id, card_name, layout, edhrec_rank FROM missing_cards ORDER BY CASE WHEN edhrec_rank IS NULL THEN 1 ELSE 0 END, edhrec_rank ASC, card_name ASC",
      )
      .all() as Array<{
      oracle_id: string;
      card_name: string;
      layout: string;
      edhrec_rank: number | null;
    }>;
    return rows.map((r) => ({
      oracleId: r.oracle_id,
      name: r.card_name,
      layout: r.layout,
      edhrecRank: r.edhrec_rank,
    }));
  }

  countCards(): number {
    const row = this.db.prepare("SELECT COUNT(*) as n FROM forge_cards").get() as { n: number };
    return row.n;
  }

  close(): void {
    this.db.close();
  }
}

export function resolveDefaultForgeCatalogPath(repoRoot: string): string {
  return path.join(repoRoot, ...DEFAULT_FORGE_CATALOG_REL_PATH.split("/"));
}
