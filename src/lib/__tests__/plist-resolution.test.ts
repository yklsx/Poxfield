import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { createCardDataSchema, ingestCardBatch } from "@/modules/data-foundation/scryfall-card-data";
import { resolveImportedPrinting } from "@/modules/deck-management/import/source-printing";
import { resolutionIdentity } from "@/modules/deck-management/card-resolution-cache";

const raw = { id: "list-old", oracle_id: "oracle-a", name: "Test Card", lang: "en", set: "plst", set_name: "The List", collector_number: "OLD-1", rarity: "rare", layout: "normal", cmc: 1, colors: [], color_identity: [], type_line: "Artifact", legalities: { commander: "legal" }, released_at: "2020-01-01", games: ["paper"] };
function database(values: unknown[]) { const db = new Database(":memory:"); createCardDataSchema(db); ingestCardBatch(db, values, "2026-10-26T00:00:00Z"); db.prepare("INSERT INTO meta VALUES (?,?)").run("bulk_updated_at", "2026-10-26T00:00:00Z"); return db; }
const entry = { name: raw.name, quantity: 1, setCode: "PLIST", collectorNumber: "789" };
describe("owner-approved PLIST lookup policy", () => {
  it("resolves a unique English The List version even in an older deck without source markers", () => {
    const db = database([raw]); const result = resolveImportedPrinting(db, "oracle-a", entry);
    expect(result.printing?.id).toBe("list-old");
    expect(result.printingResolution).toMatchObject({ policyVersion: "source-printing@2", sourceSet: "PLIST", sourceCollectorNumber: "789", rule: "unique-english-oracle-in-set" }); db.close();
  });
  it("keeps an exact collector-number match even when a newer The List printing exists", () => {
    const db = database([raw, { ...raw, id: "list-new", collector_number: "NEW-2", released_at: "2026-10-20" }]);
    const result = resolveImportedPrinting(db, "oracle-a", { ...entry, collectorNumber: "OLD-1" });
    expect(result.printing?.id).toBe("list-old"); expect(result.printingResolution?.rule).toBe("exact-set-alias"); db.close();
  });
  it("selects the latest released English version within the same oracle and set when the number is absent", () => {
    const db = database([raw, { ...raw, id: "list-new", collector_number: "NEW-2", released_at: "2026-10-20" }, { ...raw, id: "foreign", lang: "ja", released_at: "2026-10-25" }, { ...raw, id: "future", released_at: "2027-01-01" }, { ...raw, id: "other-set", set: "new", released_at: "2026-10-26" }, { ...raw, id: "other-oracle", oracle_id: "oracle-b", name: "Other Card", released_at: "2026-10-26" }]);
    const result = resolveImportedPrinting(db, "oracle-a", entry);
    expect(result.printing?.id).toBe("list-new");
    expect(result.printingResolution).toMatchObject({ rule: "latest-english-oracle-in-set", candidateCount: 3 });
    expect(result.printingSelection?.releasedAt).toBe("2026-10-20"); db.close();
  });
  it("never relaxes an explicit printing ID or an unrelated set", () => {
    const db = database([raw]);
    expect(resolveImportedPrinting(db, "oracle-a", { ...entry, printingId: "missing" }).printing).toBeNull();
    expect(resolveImportedPrinting(db, "oracle-a", { ...entry, setCode: "other" }).printing).toBeNull();
    expect(() => resolveImportedPrinting(db, "oracle-b", entry)).toThrow(); db.close();
  });
  it("versions the PLIST cache key without tying it to quantity", () => {
    expect(resolutionIdentity(entry)).toContain("source-printing@2");
    expect(resolutionIdentity(entry)).toBe(resolutionIdentity({ ...entry, quantity: 3 }));
  });
});
