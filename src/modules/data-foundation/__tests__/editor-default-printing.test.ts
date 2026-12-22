import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import {
  createCardDataSchema,
  ingestCardBatch,
} from "@/modules/data-foundation/scryfall-card-data";
import { resolveImportedPrinting } from "@/modules/deck-management/import/source-printing";

const raw = {
  id: "old-paper",
  oracle_id: "oracle",
  name: "Test Creature",
  lang: "en",
  set: "old",
  set_name: "Old Set",
  collector_number: "1",
  rarity: "rare",
  layout: "normal",
  cmc: 2,
  colors: ["W"],
  color_identity: ["W"],
  type_line: "Creature — Angel",
  legalities: { commander: "legal" },
  released_at: "2020-01-01",
  games: ["paper"],
};
function database(values: unknown[]) {
  const db = new Database(":memory:");
  createCardDataSchema(db);
  ingestCardBatch(db, values, "2026-10-26T00:00:00Z");
  db.prepare("INSERT INTO meta VALUES (?,?)").run("bulk_updated_at", "2026-10-26T00:00:00Z");
  return db;
}
describe("editor default printing selection", () => {
  it("skips digital-only versions and chooses the latest released English paper printing", () => {
    const db = database([
      raw,
      { ...raw, id: "new-promo", set: "promo", promo: true, released_at: "2026-10-20" },
      {
        ...raw,
        id: "new-digital",
        set: "digital",
        games: ["arena"],
        digital: true,
        released_at: "2026-10-22",
      },
      { ...raw, id: "new-french", lang: "fr", released_at: "2026-10-25" },
      { ...raw, id: "future", promo: true, released_at: "2026-11-01" },
    ]);
    const result = resolveImportedPrinting(
      db,
      "oracle",
      { name: raw.name, quantity: 1 },
      "old-paper",
    );
    expect(result.printing?.id).toBe("new-promo");
    expect(result.printingSelection).toMatchObject({
      policyVersion: "latest-released-english-paper@1",
      releasedAt: "2026-10-20",
      asOfDate: "2026-10-26",
    });
    expect(db.prepare("SELECT default_printing_id FROM cards").get()).toEqual({
      default_printing_id: "old-paper",
    });
    db.close();
  });
  it("uses availability fields rather than a set blacklist, and preserves an explicitly requested digital version", () => {
    const db = database([
      raw,
      { ...raw, id: "pio", set: "pio", digital: true, games: ["arena"], released_at: "2026-10-25" },
      {
        ...raw,
        id: "online-other",
        set: "unknown-online",
        games: ["mtgo"],
        released_at: "2026-10-24",
      },
      { ...raw, id: "digital-marked", games: ["paper"], digital: true, released_at: "2026-10-23" },
    ]);
    expect(
      resolveImportedPrinting(db, "oracle", { name: raw.name, quantity: 1 }).printing?.id,
    ).toBe(raw.id);
    expect(
      resolveImportedPrinting(db, "oracle", { name: raw.name, quantity: 1, printingId: "pio" })
        .printing?.id,
    ).toBe("pio");
    db.close();
    const onlineOnly = database([
      { ...raw, id: "pio", set: "pio", digital: true, games: ["arena"] },
    ]);
    expect(() =>
      resolveImportedPrinting(onlineOnly, "oracle", { name: raw.name, quantity: 1 }),
    ).toThrow(/paper/i);
    onlineOnly.close();
  });
  it("preserves a requested printing and never substitutes a foreign or upcoming default", () => {
    const db = database([raw, { ...raw, id: "future", released_at: "2026-11-01" }]);
    expect(
      resolveImportedPrinting(db, "oracle", { name: raw.name, quantity: 1, printingId: "future" })
        .printing?.id,
    ).toBe("future");
    db.close();
    const foreign = database([{ ...raw, id: "foreign", lang: "ja" }]);
    expect(() =>
      resolveImportedPrinting(foreign, "oracle", { name: raw.name, quantity: 1 }, "foreign"),
    ).toThrow(/English/i);
    foreign.close();
  });
  it("resolves equal dates deterministically and rejects unsupported ranking or missing release data", () => {
    const a = { ...raw, id: "a", set: "aaa" },
      b = { ...raw, id: "b", set: "bbb" };
    const first = database([b, a]),
      second = database([a, b]);
    expect(
      resolveImportedPrinting(first, "oracle", { name: raw.name, quantity: 1 }).printing?.id,
    ).toBe(resolveImportedPrinting(second, "oracle", { name: raw.name, quantity: 1 }).printing?.id);
    first.prepare("UPDATE meta SET value='unknown' WHERE key='default_printing_policy'").run();
    expect(() => resolveImportedPrinting(first, "oracle", { name: raw.name, quantity: 1 })).toThrow(
      /policy/i,
    );
    first.close();
    second.close();
  });
});
