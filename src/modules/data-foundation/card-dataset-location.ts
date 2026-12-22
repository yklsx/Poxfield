import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { cardDatasetVersion } from "@/modules/data-foundation/scryfall-card-data";
export type CardDatasetPointer = {
  schemaVersion: "CardDatasetPointer@1";
  relativePath: string;
  sha256: string;
  dataVersion: string;
  installedAt: string;
};
export function hashCardDatabase(filename: string): string {
  const descriptor = fs.openSync(filename, "r"),
    hash = createHash("sha256"),
    buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    for (;;) {
      const bytes = fs.readSync(descriptor, buffer, 0, buffer.length, null);
      if (!bytes) break;
      hash.update(buffer.subarray(0, bytes));
    }
    return hash.digest("hex");
  } finally {
    fs.closeSync(descriptor);
  }
}
/** Immutable files keep existing run repositories pinned while new requests use the new pointer. */
export class CardDatabasePool {
  private connections = new Map<
    string,
    {
      db: Database.Database;
      size: number;
      mtime: number;
      hash?: string;
      version?: string;
    }
  >();
  constructor(
    private root = path.resolve("data"),
    private overridePath?: string,
  ) {}
  current(): Database.Database | null {
    const pointerPath = path.join(this.root, "cards-active.json");
    let target = path.join(this.root, "cards.sqlite"),
      pointer: CardDatasetPointer | undefined;
    if (this.overridePath) {
      target = path.resolve(this.overridePath);
      if (!fs.existsSync(target))
        throw new Error("The explicitly selected card dataset is missing.");
    } else if (fs.existsSync(pointerPath)) {
      pointer = JSON.parse(fs.readFileSync(pointerPath, "utf8")) as CardDatasetPointer;
      if (
        pointer.schemaVersion !== "CardDatasetPointer@1" ||
        typeof pointer.relativePath !== "string" ||
        !pointer.dataVersion ||
        !/^[a-f0-9]{64}$/.test(pointer.sha256)
      )
        throw new Error("Invalid active card dataset pointer.");
      target = path.resolve(this.root, pointer.relativePath);
      const relative = path.relative(this.root, target);
      if (relative.startsWith("..") || path.isAbsolute(relative) || !target.endsWith(".sqlite"))
        throw new Error("Active card dataset path escapes the data directory.");
      if (!fs.existsSync(target))
        throw new Error(
          "The selected card dataset is missing. The legacy database will not be substituted.",
        );
    } else if (!fs.existsSync(target)) return null;
    const stat = fs.statSync(target),
      previous = this.connections.get(target);
    if (previous) {
      if (previous.size !== stat.size || previous.mtime !== stat.mtimeMs)
        throw new Error(
          "An open card dataset was modified. Publish an immutable snapshot instead.",
        );
      if (pointer && (pointer.sha256 !== previous.hash || pointer.dataVersion !== previous.version))
        throw new Error("Cached dataset pointer identity/hash mismatch.");
      return previous.db;
    }
    if (pointer && hashCardDatabase(target) !== pointer.sha256)
      throw new Error("Card dataset file hash does not match its pointer.");
    const db = new Database(target, { readonly: true, fileMustExist: true });
    try {
      if (pointer && cardDatasetVersion(db) !== pointer.dataVersion)
        throw new Error("Active card dataset version does not match its pointer.");
    } catch (error) {
      db.close();
      throw error;
    }
    this.connections.set(target, {
      db,
      size: stat.size,
      mtime: stat.mtimeMs,
      hash: pointer?.sha256,
      version: pointer?.dataVersion,
    });
    return db;
  }
  close() {
    for (const { db } of this.connections.values()) if (db.open) db.close();
    this.connections.clear();
  }
}
