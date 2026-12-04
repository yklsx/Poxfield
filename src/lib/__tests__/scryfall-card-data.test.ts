import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { createCardDataSchema, ingestCardBatch, normalizeBulkCard, cardDatasetVersion, findBulkPrinting } from "@/modules/data-foundation/scryfall-card-data";
import { createLocalCardRepository, I02_CARD_RESOLVE_MANIFEST } from "@/lib/workflow/nodes/i02-card-resolve";
const base = { id: "print-a", oracle_id: "oracle-a", name: "Boggart Trawler // Boggart Bog", lang: "en", set: "mh3", set_name: "Modern Horizons 3", collector_number: "243", rarity: "uncommon", layout: "modal_dfc", cmc: 3, type_line: "Creature — Goblin // Land", color_identity: ["B"], legalities: { commander: "legal" }, games: ["paper"], released_at: "2024-06-14", card_faces: [{ name: "Boggart Trawler", type_line: "Creature — Goblin", mana_cost: "{2}{B}", colors: ["B"], power: "3", toughness: "1", oracle_text: "When this creature enters, exile target player's graveyard.", image_uris: { normal: "https://cards.scryfall.io/normal/front/a.jpg" } }, { name: "Boggart Bog", type_line: "Land", mana_cost: "", colors: [], oracle_text: "{T}: Add {B}.", image_uris: { normal: "https://cards.scryfall.io/normal/back/a.jpg" } }] };
describe("bulk card data v2", () => {
  it("checks payload identity against its index even for a set-only request",()=>{
    const db=new Database(":memory:");createCardDataSchema(db);ingestCardBatch(db,[base],"2026-10-26T00:00:00Z");
    const row=db.prepare("SELECT payload FROM card_printings").get() as {payload:string};const payload=JSON.parse(row.payload);payload.id="another-print";
    db.prepare("UPDATE card_printings SET payload=?").run(JSON.stringify(payload));
    expect(()=>findBulkPrinting(db,"oracle-a",{set:"mh3"})).toThrow(/identity/);db.close();
  });
  it("rejects malformed locally stored printing payloads", () => {
    const db = new Database(":memory:");
    createCardDataSchema(db);
    ingestCardBatch(db, [base], "2026-10-26T00:00:00Z");
    db.prepare("UPDATE card_printings SET payload=?").run(JSON.stringify({ schemaVersion: "BulkPrinting@1", id: "print-a", oracleId: "oracle-a" }));
    expect(() => findBulkPrinting(db, "oracle-a", { id: "print-a" })).toThrow();
    db.close();
  });
  it("records Scryfall's unavailable-image markers without treating them as real card art", () => {
    const result = normalizeBulkCard({ ...base, layout: "normal", card_faces: undefined, image_uris: { normal: "https://errors.scryfall.com/card-image.svg" } }, "2026-10-26T00:00:00Z");
    expect(result.printing.image_normal).toBeNull();
    expect(result.printing.imageStatus).toBe("unavailable");
  });
  it("passes exact stored faces through the versioned local I-02 repository", () => {
    const db = new Database(":memory:");
    createCardDataSchema(db);
    ingestCardBatch(db, [base], "2026-10-26T00:00:00Z");
    db.prepare("INSERT INTO meta VALUES (?,?)").run("cards_content_hash", "a".repeat(64));
    db.prepare("INSERT INTO meta VALUES (?,?)").run("bulk_updated_at", "2026-10-26T00:00:00Z");
    const repository = createLocalCardRepository(cardDatasetVersion(db), db);
    const card = repository.resolve([base.name])[0].card;
    expect(card?.faceData).toHaveLength(2);
    expect(card?.faceData[0]).toMatchObject({ colors: ["B"], power: "3", toughness: "1" });
    expect(card?.faceData[1].name).toBe("Boggart Bog");
    expect(I02_CARD_RESOLVE_MANIFEST.version).toBe("1.2.0");
    db.close();
  });
  it("retains ordered face facts and front scalars instead of losing reversible creature fields", () => {
    const result = normalizeBulkCard(base, "2026-10-26T00:00:00Z");
    expect(JSON.parse(result.card.colors)).toEqual(["B"]);
    expect(result.card.power).toBe("3");
    expect(result.card.toughness).toBe("1");
    const faces = JSON.parse(result.card.face_data);
    expect(faces[1]).toMatchObject({ name: "Boggart Bog", colors: [], power: null });
    expect(faces[0].image_normal).toContain("/front/");
    expect(faces[1].image_normal).toContain("/back/");
  });
  it("handles omitted non-reversible face colors with explicit deterministic provenance", () => {
    const result = normalizeBulkCard({ ...base, layout: "adventure", colors: ["B"], card_faces: [{ name: "Rider", type_line: "Creature", mana_cost: "{1}{B}{B}", power: "2", toughness: "3" }, { name: "Adventure", type_line: "Instant — Adventure", mana_cost: "{W}" }] }, "2026-10-26T00:00:00Z");
    expect(JSON.parse(result.card.face_data).map((face: {
      colors: string[];
    }) => face.colors)).toEqual([["B"], ["W"]]);
    expect(JSON.parse(result.card.face_data)[1].color_source).toBe("mana-cost-rule");
  });
  it("keeps all printings and chooses the same default regardless of stream order", () => {
    const variant = { ...base, id: "print-b", set: "promo", promo: true, released_at: "2026-10-26" };
    const result = (values: unknown[]) => { const db = new Database(":memory:"); createCardDataSchema(db); ingestCardBatch(db, values, "2026-10-26T00:00:00Z"); const row = db.prepare("SELECT default_printing_id FROM cards").get(); expect(db.prepare("SELECT count(*) n FROM card_printings").get()).toEqual({ n: 2 }); db.close(); return row; };
    expect(result([base, variant])).toEqual(result([variant, base]));
    expect(result([base, variant])).toEqual({ default_printing_id: "print-a" });
  });
  it("resolves different selectors locally to the same printing and rejects wrong Oracle identity", () => {
    const db = new Database(":memory:");
    createCardDataSchema(db);
    ingestCardBatch(db, [base], "2026-10-26T00:00:00Z");
    expect(findBulkPrinting(db, "oracle-a", { id: "print-a" })?.id).toBe("print-a");
    expect(findBulkPrinting(db, "oracle-a", { set: "mh3", collector_number: "243" })?.id).toBe("print-a");
    expect(findBulkPrinting(db, "wrong", { id: "print-a" })).toBeNull();
    db.close();
  });
  it("includes content, transformation and selection policy in dataset identity", () => {
    const db = new Database(":memory:");
    createCardDataSchema(db);
    db.prepare("INSERT INTO meta VALUES (?,?)").run("cards_content_hash", "a".repeat(64));
    db.prepare("INSERT INTO meta VALUES (?,?)").run("bulk_updated_at", "2026-10-26T00:00:00Z");
    const first = cardDatasetVersion(db);
    db.prepare("UPDATE meta SET value=? WHERE key='cards_content_hash'").run("b".repeat(64));
    expect(cardDatasetVersion(db)).not.toBe(first);
    expect(first).toContain("2.0.0");
    db.close();
  });
});
