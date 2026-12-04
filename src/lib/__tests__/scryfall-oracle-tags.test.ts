import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";

async function loadOracleTags() {
  try {
    return await import("@/lib/scryfall-oracle-tags");
  } catch {
    return null;
  }
}

const sourceRecords = [
  {
    object: "tag",
    id: "tag-parent",
    slug: "mana",
    label: "mana",
    type: "oracle",
    uri: "https://api.scryfall.com/tags/tag-parent",
    description: "Mana-related cards.",
    parent_ids: [],
    child_ids: ["tag-child"],
    aliases: ["mana production"],
    taggings: [],
  },
  {
    object: "tag",
    id: "tag-child",
    slug: "mana-rock",
    label: "mana rock",
    type: "oracle",
    uri: "https://api.scryfall.com/tags/tag-child",
    description: "An artifact that produces mana.",
    parent_ids: ["tag-parent"],
    child_ids: [],
    aliases: ["mana rocks", "rock"],
    taggings: [
      { oracle_id: "sol-ring-id", weight: "median" },
      { oracle_id: "other-rock-id", weight: "very_strong" },
    ],
  },
];

const metadata = {
  bulkId: "bulk-fixture-id",
  updatedAt: "2026-08-18T21:00:41.663+00:00",
  contentHash: "b".repeat(64),
  schemaVersion: "1.0.0" as const,
};

async function* records(values: unknown[]) {
  for (const value of values) yield value;
}

describe("Scryfall oracle_tags storage", () => {
  it("reads gzipped JSONL as an async stream without changing records", async () => {
    const oracleTags = await loadOracleTags();
    expect(oracleTags).not.toBeNull();
    if (!oracleTags) return;
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pox-oracle-tags-"));
    const file = path.join(directory, "oracle-tags.jsonl.gz");
    fs.writeFileSync(file, gzipSync(sourceRecords.map((record) => JSON.stringify(record)).join("\n")));

    const streamed = [];
    for await (const record of oracleTags.readGzipJsonLines(file)) streamed.push(record);

    expect(streamed).toEqual(sourceRecords);
    fs.rmSync(directory, { recursive: true });
  });

  it("streams records transactionally and preserves every source field verbatim", async () => {
    const oracleTags = await loadOracleTags();
    expect(oracleTags).not.toBeNull();
    if (!oracleTags) return;
    const db = new Database(":memory:");

    const summary = await oracleTags.importScryfallOracleTags(db, records(sourceRecords), metadata);
    const repository = new oracleTags.SqliteOracleTagRepository(db);
    const tags = repository.getByOracleIds(["sol-ring-id"]).get("sol-ring-id");

    expect(summary).toEqual({ tagCount: 2, aliasCount: 3, taggingCount: 2 });
    expect(repository.version).toBe("2026-08-18T21:00:41.663+00:00");
    expect(tags).toEqual([{
      id: "tag-child",
      slug: "mana-rock",
      label: "mana rock",
      description: "An artifact that produces mana.",
      weight: "median",
      parentIds: ["tag-parent"],
      childIds: [],
      aliases: ["mana rocks", "rock"],
    }]);
    expect(db.prepare("SELECT value FROM meta WHERE key = 'oracle_tags_bulk_id'").pluck().get())
      .toBe("bulk-fixture-id");
    expect(db.prepare("SELECT value FROM meta WHERE key = 'oracle_tags_content_hash'").pluck().get())
      .toBe("b".repeat(64));
    db.close();
  });

  it("rejects broken hierarchy and rolls the entire update back", async () => {
    const oracleTags = await loadOracleTags();
    expect(oracleTags).not.toBeNull();
    if (!oracleTags) return;
    const db = new Database(":memory:");
    await oracleTags.importScryfallOracleTags(db, records(sourceRecords), metadata);

    await expect(oracleTags.importScryfallOracleTags(db, records([{
      ...sourceRecords[1],
      parent_ids: ["missing-parent"],
    }]), { ...metadata, updatedAt: "2026-08-19T00:00:00.000+00:00" }))
      .rejects.toThrow(/missing parent/i);

    const repository = new oracleTags.SqliteOracleTagRepository(db);
    expect(repository.version).toBe(metadata.updatedAt);
    expect(repository.getByOracleIds(["sol-ring-id"]).get("sol-ring-id")?.[0].slug)
      .toBe("mana-rock");
    db.close();
  });

  it("fails fast when tag metadata or schema version is unavailable", async () => {
    const oracleTags = await loadOracleTags();
    expect(oracleTags).not.toBeNull();
    if (!oracleTags) return;
    const db = new Database(":memory:");

    expect(() => new oracleTags.SqliteOracleTagRepository(db)).toThrow(/metadata/i);
    db.close();
  });
});
