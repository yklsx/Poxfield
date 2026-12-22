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
import { GET as search } from "@/app/api/cards/search/route";
import { GET as printings } from "@/app/api/cards/printings/route";
const raw = {
  id: "print-a",
  oracle_id: "oracle-a",
  name: "Test Angel",
  lang: "en",
  set: "tst",
  set_name: "Test",
  collector_number: "1",
  rarity: "rare",
  layout: "normal",
  cmc: 3,
  colors: ["W"],
  color_identity: ["W", "B"],
  type_line: "Creature — Angel Warrior",
  oracle_text: "Draw a card.",
  legalities: { commander: "legal" },
};
beforeEach(() => {
  state.db = new Database(":memory:");
  createCardDataSchema(state.db);
  ingestCardBatch(state.db, [raw, { ...raw, id: "print-ja", lang: "ja" }], "2026-10-26T00:00:00Z");
  state.db.prepare("INSERT INTO meta VALUES (?,?)").run("bulk_updated_at", "2026-10-26T00:00:00Z");
  state.db.prepare("INSERT INTO meta VALUES (?,?)").run("cards_content_hash", "a".repeat(64));
});
afterEach(() => state.db?.close());
const request = (params: Record<string, string>) =>
  new NextRequest(`http://localhost/api/cards/search?${new URLSearchParams(params)}`);
describe("local card browser routes", () => {
  it("returns a version-bound advanced search result and reports invalid query syntax", async () => {
    const response = await search(request({ q: 'st:angel o:"draw a card" mv<=3 id<=WB' }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      queryVersion: "CardQuery@1",
      dataVersion: cardDatasetVersion(state.db!),
      cards: [{ name: "Test Angel", image_small: null, edhrec_rank: null, keywords: [] }],
    });
    expect((await search(request({ q: "unknown:field" }))).status).toBe(400);
    expect((await search(request({ q: "Test", offset: "-1" }))).status).toBe(400);
    expect((await search(request({ q: "Test", dataVersion: "stale" }))).status).toBe(409);
  });
  it("returns validated printings from the selected snapshot with language filtering", async () => {
    const params = { oracleId: "oracle-a", dataVersion: cardDatasetVersion(state.db!) };
    const response = await printings(request(params));
    expect(response.status).toBe(200);
    expect((await response.json()).items.map((value: { id: string }) => value.id)).toEqual([
      "print-a",
    ]);
    expect(
      (await (await printings(request({ ...params, language: "all" }))).json()).items,
    ).toHaveLength(2);
    expect((await printings(request({ ...params, dataVersion: "old" }))).status).toBe(409);
    expect((await printings(request({ ...params, language: "invalid" }))).status).toBe(400);
    expect((await printings(request({ oracleId: "oracle-a" }))).status).toBe(400);
  });
  it("reports a missing database as a service failure", async () => {
    state.db!.close();
    state.db = null;
    expect((await search(request({ q: "Test" }))).status).toBe(503);
    expect(
      (await printings(request({ oracleId: "oracle-a", dataVersion: "version" }))).status,
    ).toBe(503);
  });
  it("includes the selected printing's stored PNG URL in the local printing picker", async () => {
    const png = "https://cards.scryfall.io/png/front/selected.png";
    ingestCardBatch(
      state.db!,
      [
        {
          ...raw,
          id: "print-png",
          collector_number: "2",
          image_uris: { png, normal: "https://cards.scryfall.io/normal/front/selected.jpg" },
        },
      ],
      "2026-10-26T00:00:00Z",
    );
    const response = await printings(
      request({ oracleId: "oracle-a", dataVersion: cardDatasetVersion(state.db!) }),
    );
    expect(response.status).toBe(200);
    expect(
      (await response.json()).items.find((item: { id: string }) => item.id === "print-png"),
    ).toMatchObject({ image_png: png });
  });
});
