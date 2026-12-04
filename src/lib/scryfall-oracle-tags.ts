import type Database from "better-sqlite3";
import { createReadStream } from "node:fs";
import readline from "node:readline";
import { createGunzip } from "node:zlib";
import { z } from "zod";

export const ORACLE_TAG_SCHEMA_VERSION = "1.0.0";

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);

export const scryfallOracleTagRecordSchema = z.object({
  object: z.literal("tag"),
  id: z.string().min(1),
  slug: z.string().min(1),
  label: z.string().min(1),
  type: z.literal("oracle"),
  uri: z.string().min(1),
  description: z.string().nullable().optional(),
  parent_ids: z.array(z.string().min(1)),
  child_ids: z.array(z.string().min(1)),
  aliases: z.array(z.string().min(1)),
  taggings: z.array(z.object({
    oracle_id: z.string().min(1),
    weight: z.string().min(1),
  })),
});

export type ScryfallOracleTagRecord = z.infer<typeof scryfallOracleTagRecordSchema>;

export const oracleTagDataMetadataSchema = z.object({
  bulkId: z.string().min(1),
  updatedAt: z.string().datetime({ offset: true }),
  contentHash: sha256Schema,
  schemaVersion: z.literal(ORACLE_TAG_SCHEMA_VERSION),
});

export type OracleTagDataMetadata = z.infer<typeof oracleTagDataMetadataSchema>;

export const oracleTagSchema = z.object({
  id: z.string().min(1),
  slug: z.string().min(1),
  label: z.string().min(1),
  description: z.string().nullable(),
  weight: z.string().min(1),
  parentIds: z.array(z.string().min(1)),
  childIds: z.array(z.string().min(1)),
  aliases: z.array(z.string().min(1)),
});

export type OracleTag = z.infer<typeof oracleTagSchema>;

export interface OracleTagRepository {
  readonly version: string;
  getByOracleIds(oracleIds: string[]): Map<string, OracleTag[]>;
}

export async function* readGzipJsonLines(filePath: string): AsyncGenerator<unknown> {
  const lines = readline.createInterface({
    input: createReadStream(filePath).pipe(createGunzip()),
    crlfDelay: Infinity,
  });
  for await (const line of lines) {
    if (line.trim()) yield JSON.parse(line) as unknown;
  }
}

export const ORACLE_TAG_DATABASE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS oracle_tags (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    label TEXT NOT NULL,
    description TEXT,
    parent_ids TEXT NOT NULL,
    child_ids TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS oracle_tag_aliases (
    tag_id TEXT NOT NULL,
    alias TEXT NOT NULL,
    position INTEGER NOT NULL,
    PRIMARY KEY (tag_id, position),
    FOREIGN KEY (tag_id) REFERENCES oracle_tags(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_oracle_tag_aliases_tag_id
    ON oracle_tag_aliases(tag_id);
  CREATE TABLE IF NOT EXISTS card_oracle_tags (
    oracle_id TEXT NOT NULL,
    tag_id TEXT NOT NULL,
    weight TEXT NOT NULL,
    PRIMARY KEY (oracle_id, tag_id),
    FOREIGN KEY (tag_id) REFERENCES oracle_tags(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_card_oracle_tags_oracle_id
    ON card_oracle_tags(oracle_id);
  CREATE INDEX IF NOT EXISTS idx_card_oracle_tags_tag_id
    ON card_oracle_tags(tag_id);
`;

type HierarchyRow = {
  id: string;
  parent_ids: string;
  child_ids: string;
};

function parseIds(value: string, field: string, tagId: string): string[] {
  const parsed = JSON.parse(value) as unknown;
  const result = z.array(z.string().min(1)).safeParse(parsed);
  if (!result.success) throw new Error(`Oracle tag ${tagId} has invalid ${field}.`);
  return result.data;
}

function validateHierarchy(database: Database.Database): void {
  const rows = database.prepare(
    "SELECT id, parent_ids, child_ids FROM oracle_tags ORDER BY id"
  ).all() as HierarchyRow[];
  const graph = new Map(rows.map((row) => [row.id, {
    parents: parseIds(row.parent_ids, "parent_ids", row.id),
    children: parseIds(row.child_ids, "child_ids", row.id),
  }]));

  for (const [id, links] of graph) {
    for (const parentId of links.parents) {
      const parent = graph.get(parentId);
      if (!parent) throw new Error(`Oracle tag ${id} references missing parent ${parentId}.`);
      if (!parent.children.includes(id)) {
        throw new Error(`Oracle tag hierarchy is not reciprocal for parent ${parentId} and child ${id}.`);
      }
    }
    for (const childId of links.children) {
      const child = graph.get(childId);
      if (!child) throw new Error(`Oracle tag ${id} references missing child ${childId}.`);
      if (!child.parents.includes(id)) {
        throw new Error(`Oracle tag hierarchy is not reciprocal for parent ${id} and child ${childId}.`);
      }
    }
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string) => {
    if (visiting.has(id)) throw new Error(`Oracle tag hierarchy contains a cycle at ${id}.`);
    if (visited.has(id)) return;
    visiting.add(id);
    for (const childId of graph.get(id)?.children ?? []) visit(childId);
    visiting.delete(id);
    visited.add(id);
  };
  for (const id of graph.keys()) visit(id);
}

export async function importScryfallOracleTags(
  database: Database.Database,
  records: AsyncIterable<unknown> | Iterable<unknown>,
  metadata: OracleTagDataMetadata
): Promise<{ tagCount: number; aliasCount: number; taggingCount: number }> {
  const parsedMetadata = oracleTagDataMetadataSchema.parse(metadata);
  database.pragma("foreign_keys = ON");
  database.exec(ORACLE_TAG_DATABASE_SCHEMA);

  const insertTag = database.prepare(`
    INSERT INTO oracle_tags (id, slug, label, description, parent_ids, child_ids)
    VALUES (@id, @slug, @label, @description, @parentIds, @childIds)
  `);
  const insertAlias = database.prepare(`
    INSERT INTO oracle_tag_aliases (tag_id, alias, position)
    VALUES (?, ?, ?)
  `);
  const insertTagging = database.prepare(`
    INSERT INTO card_oracle_tags (oracle_id, tag_id, weight)
    VALUES (?, ?, ?)
  `);
  const setMeta = database.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)");

  let tagCount = 0;
  let aliasCount = 0;
  let taggingCount = 0;
  database.exec("BEGIN IMMEDIATE");
  try {
    database.exec("DELETE FROM card_oracle_tags; DELETE FROM oracle_tag_aliases; DELETE FROM oracle_tags;");
    for await (const value of records) {
      const record = scryfallOracleTagRecordSchema.parse(value);
      insertTag.run({
        id: record.id,
        slug: record.slug,
        label: record.label,
        description: record.description ?? null,
        parentIds: JSON.stringify(record.parent_ids),
        childIds: JSON.stringify(record.child_ids),
      });
      record.aliases.forEach((alias, position) => {
        insertAlias.run(record.id, alias, position);
        aliasCount += 1;
      });
      for (const tagging of record.taggings) {
        insertTagging.run(tagging.oracle_id, record.id, tagging.weight);
        taggingCount += 1;
      }
      tagCount += 1;
    }
    if (tagCount === 0) throw new Error("Scryfall oracle_tags bulk data is empty.");
    validateHierarchy(database);
    setMeta.run("oracle_tags_bulk_id", parsedMetadata.bulkId);
    setMeta.run("oracle_tags_updated_at", parsedMetadata.updatedAt);
    setMeta.run("oracle_tags_content_hash", parsedMetadata.contentHash);
    setMeta.run("oracle_tags_schema_version", parsedMetadata.schemaVersion);
    setMeta.run("oracle_tags_tag_count", String(tagCount));
    setMeta.run("oracle_tags_alias_count", String(aliasCount));
    setMeta.run("oracle_tags_tagging_count", String(taggingCount));
    database.exec("COMMIT");
  } catch (error) {
    if (database.inTransaction) database.exec("ROLLBACK");
    throw error;
  }
  return { tagCount, aliasCount, taggingCount };
}

type TagQueryRow = {
  oracle_id: string;
  id: string;
  slug: string;
  label: string;
  description: string | null;
  weight: string;
  parent_ids: string;
  child_ids: string;
};

function requireMeta(database: Database.Database, key: string): string {
  let row: { value: string } | undefined;
  try {
    row = database.prepare("SELECT value FROM meta WHERE key = ?").get(key) as
      | { value: string }
      | undefined;
  } catch {
    throw new Error(`Oracle tag metadata ${key} is unavailable.`);
  }
  if (!row?.value) throw new Error(`Oracle tag metadata ${key} is unavailable.`);
  return row.value;
}

function requireCountMeta(
  database: Database.Database,
  key: string,
  label: string
): number {
  const value = requireMeta(database, key);
  if (!/^(?:0|[1-9]\d*)$/.test(value)) {
    throw new Error(`Oracle tag metadata ${label} count is invalid.`);
  }
  const count = Number(value);
  if (!Number.isSafeInteger(count)) {
    throw new Error(`Oracle tag metadata ${label} count is invalid.`);
  }
  return count;
}

function validateStoredCounts(database: Database.Database): void {
  const layers = [
    { key: "oracle_tags_tag_count", label: "tag", table: "oracle_tags" },
    { key: "oracle_tags_alias_count", label: "alias", table: "oracle_tag_aliases" },
    { key: "oracle_tags_tagging_count", label: "tagging", table: "card_oracle_tags" },
  ] as const;
  for (const layer of layers) {
    const expected = requireCountMeta(database, layer.key, layer.label);
    const actual = database.prepare(`SELECT COUNT(*) FROM ${layer.table}`).pluck().get() as number;
    if (actual !== expected) {
      throw new Error(
        `Oracle tag metadata ${layer.label} count ${expected} does not match stored ${layer.label} count ${actual}.`
      );
    }
  }
}

export class SqliteOracleTagRepository implements OracleTagRepository {
  readonly version: string;
  readonly #database: Database.Database;

  constructor(database: Database.Database) {
    this.#database = database;
    const schemaVersion = requireMeta(database, "oracle_tags_schema_version");
    if (schemaVersion !== ORACLE_TAG_SCHEMA_VERSION) {
      throw new Error(
        `Oracle tag schema version ${schemaVersion} does not match ${ORACLE_TAG_SCHEMA_VERSION}.`
      );
    }
    requireMeta(database, "oracle_tags_bulk_id");
    const contentHash = requireMeta(database, "oracle_tags_content_hash");
    if (!sha256Schema.safeParse(contentHash).success) {
      throw new Error("Oracle tag metadata content hash is invalid.");
    }
    const updatedAt = requireMeta(database, "oracle_tags_updated_at");
    if (!z.string().datetime({ offset: true }).safeParse(updatedAt).success) {
      throw new Error("Oracle tag metadata updated timestamp is invalid.");
    }
    this.version = updatedAt;
    validateStoredCounts(database);
    const foreignKeyDamage = database.pragma("foreign_key_check") as unknown[];
    if (foreignKeyDamage.length > 0) {
      throw new Error("Oracle tag relational layer violates foreign keys.");
    }
    validateHierarchy(database);
  }

  getByOracleIds(oracleIds: string[]): Map<string, OracleTag[]> {
    const uniqueIds = [...new Set(oracleIds)];
    if (uniqueIds.length === 0) return new Map();
    const placeholders = uniqueIds.map(() => "?").join(", ");
    const rows = this.#database.prepare(`
      SELECT cot.oracle_id, t.id, t.slug, t.label, t.description, cot.weight,
             t.parent_ids, t.child_ids
      FROM card_oracle_tags cot
      JOIN oracle_tags t ON t.id = cot.tag_id
      WHERE cot.oracle_id IN (${placeholders})
      ORDER BY cot.oracle_id, t.slug, t.id
    `).all(...uniqueIds) as TagQueryRow[];
    const tagIds = [...new Set(rows.map((row) => row.id))];
    const aliases = new Map<string, string[]>();
    if (tagIds.length > 0) {
      const aliasPlaceholders = tagIds.map(() => "?").join(", ");
      const aliasRows = this.#database.prepare(`
        SELECT tag_id, alias FROM oracle_tag_aliases
        WHERE tag_id IN (${aliasPlaceholders})
        ORDER BY tag_id, position
      `).all(...tagIds) as Array<{ tag_id: string; alias: string }>;
      for (const row of aliasRows) {
        const values = aliases.get(row.tag_id) ?? [];
        values.push(row.alias);
        aliases.set(row.tag_id, values);
      }
    }
    const result = new Map<string, OracleTag[]>();
    for (const row of rows) {
      const tags = result.get(row.oracle_id) ?? [];
      tags.push(oracleTagSchema.parse({
        id: row.id,
        slug: row.slug,
        label: row.label,
        description: row.description,
        weight: row.weight,
        parentIds: parseIds(row.parent_ids, "parent_ids", row.id),
        childIds: parseIds(row.child_ids, "child_ids", row.id),
        aliases: aliases.get(row.id) ?? [],
      }));
      result.set(row.oracle_id, tags);
    }
    return result;
  }
}
