import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import {
  importScryfallOracleTags,
  SqliteOracleTagRepository,
} from "@/lib/scryfall-oracle-tags";

const records = [{
  object: "tag" as const,
  id: "tag-mana-rock",
  slug: "mana-rock",
  label: "mana rock",
  type: "oracle" as const,
  uri: "https://api.scryfall.com/tags/tag-mana-rock",
  description: "An artifact that produces mana.",
  parent_ids: [],
  child_ids: [],
  aliases: ["mana rocks"],
  taggings: [{ oracle_id: "sol-ring-id", weight: "median" }],
}];

const metadata = {
  bulkId: "bulk-fixture-id",
  updatedAt: "2026-08-24T00:00:00.000+00:00",
  contentHash: "b".repeat(64),
  schemaVersion: "1.0.0" as const,
};

describe("Scryfall Oracle Tag repository integrity", () => {
  it("fails fast when the stored source content hash is malformed", async () => {
    const database = new Database(":memory:");
    await importScryfallOracleTags(database, records, metadata);
    database.prepare("UPDATE meta SET value = ? WHERE key = 'oracle_tags_content_hash'")
      .run("not-a-sha256");

    expect(() => new SqliteOracleTagRepository(database)).toThrow(/content hash/i);
    database.close();
  });

  it("fails fast when metadata counts disagree with the persisted relational layer", async () => {
    const database = new Database(":memory:");
    await importScryfallOracleTags(database, records, metadata);
    database.prepare("UPDATE meta SET value = ? WHERE key = 'oracle_tags_tagging_count'")
      .run("999");

    expect(() => new SqliteOracleTagRepository(database)).toThrow(/tagging count/i);
    database.close();
  });

  it("rejects a non-versionable source timestamp before replacing existing data", async () => {
    const database = new Database(":memory:");
    await expect(importScryfallOracleTags(database, records, {
      ...metadata,
      updatedAt: "yesterday",
    })).rejects.toThrow();

    expect(database.prepare("SELECT COUNT(*) FROM sqlite_master WHERE name = 'oracle_tags'").pluck().get())
      .toBe(0);
    database.close();
  });
});
