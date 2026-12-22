import Database from "better-sqlite3";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createCardDataSchema,
  ingestCardBatch,
  cardDatasetVersion,
} from "@/modules/data-foundation/scryfall-card-data";
const state = vi.hoisted(() => ({ db: null as Database.Database | null }));
vi.mock("@/lib/cards", () => ({ getDb: () => state.db }));
import { GET } from "@/app/api/cards/details/route";

const raw = {
  id: "print-a",
  oracle_id: "oracle-a",
  name: "Test Angel",
  lang: "en",
  set: "tst",
  set_name: "Test Set",
  collector_number: "1",
  rarity: "rare",
  artist: "Artist",
  layout: "normal",
  cmc: 3,
  mana_cost: "{2}{W}",
  colors: ["W"],
  color_identity: ["W"],
  games: ["paper"],
  digital: false,
  released_at: "2026-01-01",
  type_line: "Creature — Angel",
  oracle_text: "Flying",
  power: "3",
  toughness: "3",
  legalities: { commander: "legal" },
  prices: { usd: "99.99" },
};
beforeEach(() => {
  state.db = new Database(":memory:");
  createCardDataSchema(state.db);
  ingestCardBatch(
    state.db,
    [raw, { ...raw, id: "other", oracle_id: "oracle-b", name: "Other" }],
    "2026-10-26T00:00:00Z",
  );
  state.db.prepare("INSERT INTO meta VALUES (?,?)").run("bulk_updated_at", "2026-10-26T00:00:00Z");
  state.db.prepare("INSERT INTO meta VALUES (?,?)").run("cards_content_hash", "a".repeat(64));
});
afterEach(() => {
  state.db?.close();
  vi.unstubAllGlobals();
});
const request = (extra: Record<string, string> = {}) =>
  new NextRequest(
    `http://localhost/api/cards/details?${new URLSearchParams({ oracleId: "oracle-a", printingId: "print-a", dataVersion: cardDatasetVersion(state.db!), ...extra })}`,
  );
describe("local card details", () => {
  it("returns every non-trading canonical and selected printing field from the pinned database without network access", async () => {
    const fetch = vi.fn(() => {
      throw new Error("No external card queries");
    });
    vi.stubGlobal("fetch", fetch);
    const response = await GET(request());
    expect(response.status).toBe(200);
    const value = await response.json();
    expect(value).toMatchObject({
      schemaVersion: "CardDetails@1",
      oracleId: "oracle-a",
      printingId: "print-a",
      canonical: { name: raw.name, colors: ["W"], face_data: [{ name: raw.name }] },
      selectedPrinting: {
        id: "print-a",
        oracle_id: "oracle-a",
        payload: { artist: "Artist", setName: "Test Set" },
      },
      availability: { paper: true, digital: false, releasedAt: "2026-01-01" },
    });
    const fields = (state.db!.prepare("PRAGMA table_info(cards)").all() as { name: string }[])
      .map((row) => row.name)
      .filter((name) => name !== "price_usd")
      .sort();
    expect(Object.keys(value.canonical).sort()).toEqual(fields);
    expect(JSON.stringify(value)).not.toContain("99.99");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("rejects stale data, missing identity, and a printing belonging to another oracle", async () => {
    expect((await GET(request({ dataVersion: "stale" }))).status).toBe(409);
    expect((await GET(request({ printingId: "other" }))).status).toBe(404);
    expect((await GET(request({ printingId: "" }))).status).toBe(400);
  });
  it("reports missing data or a corrupt printing as failures", async () => {
    state.db!.prepare("UPDATE card_printings SET payload='{}' WHERE id='print-a'").run();
    expect((await GET(request())).status).toBe(500);
    const input = request();
    state.db!.close();
    state.db = null;
    expect((await GET(input)).status).toBe(503);
  });
});
