import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { describe, it, expect } from "vitest";
import { CardDatabasePool } from "@/modules/data-foundation/card-dataset-location";
import {
  createCardDataSchema,
  cardDatasetVersion,
} from "@/modules/data-foundation/scryfall-card-data";
describe("immutable dataset refresh", () => {
  it("selects the new snapshot without closing a repository pinned to the old one", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "pox-card-pool-")),
      pool = new CardDatabasePool(root);
    const write = (filename: string, hash: string) => {
      const db = new Database(path.join(root, filename));
      createCardDataSchema(db);
      db.prepare("INSERT INTO meta VALUES (?,?)").run("cards_content_hash", hash.repeat(64));
      db.prepare("INSERT INTO meta VALUES (?,?)").run("bulk_updated_at", "2026-10-27T00:00:00Z");
      const version = cardDatasetVersion(db);
      db.close();
      return version;
    };
    const first = write("one.sqlite", "a"),
      second = write("two.sqlite", "b");
    const point = (filename: string, dataVersion: string) =>
      fs.writeFileSync(
        path.join(root, "cards-active.json"),
        JSON.stringify({
          schemaVersion: "CardDatasetPointer@1",
          relativePath: filename,
          sha256: fs.existsSync(path.join(root, filename))
            ? createHash("sha256")
                .update(fs.readFileSync(path.join(root, filename)))
                .digest("hex")
            : "a".repeat(64),
          dataVersion,
          installedAt: "2026-10-27",
        }),
      );
    try {
      point("one.sqlite", first);
      const old = pool.current()!;
      point("two.sqlite", second);
      const current = pool.current()!;
      expect(current).not.toBe(old);
      expect(old.open).toBe(true);
      expect(cardDatasetVersion(old)).toBe(first);
      expect(cardDatasetVersion(current)).toBe(second);
      const pointer = JSON.parse(fs.readFileSync(path.join(root, "cards-active.json"), "utf8"));
      fs.writeFileSync(
        path.join(root, "cards-active.json"),
        JSON.stringify({ ...pointer, sha256: "0".repeat(64) }),
      );
      expect(() => pool.current()).toThrow(/identity|hash/i);
      point("absent.sqlite", first);
      expect(() => pool.current()).toThrow(/missing/);
    } finally {
      pool.close();
      for (const filename of fs.readdirSync(root)) fs.unlinkSync(path.join(root, filename));
      fs.rmdirSync(root);
    }
  });
});
