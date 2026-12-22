import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  createCardDataSchema,
  ingestCardBatch,
  cardDatasetVersion,
} from "@/modules/data-foundation/scryfall-card-data";
const state = vi.hoisted(() => ({ db: null as Database.Database | null }));
vi.mock("@/lib/cards", async (original) => ({
  ...(await original<typeof import("@/lib/cards")>()),
  getDb: () => state.db,
}));
vi.mock("@/legacy/data-foundation/card-printings", () => ({
  loadCardPrintings: () => {
    throw new Error("Network must not be used");
  },
  printingRepository: () => ({}),
  applyPrinting: () => {
    throw new Error("Legacy printing path");
  },
}));
import { POST } from "@/app/api/decks/resolve/route";
describe("local bulk deck resolution", () => {
  beforeEach(() => {
    state.db = new Database(":memory:");
    createCardDataSchema(state.db);
    ingestCardBatch(
      state.db,
      [
        {
          id: "edition-a",
          oracle_id: "oracle-a",
          name: "Test Creature",
          lang: "en",
          set: "tst",
          set_name: "Test Set",
          collector_number: "42",
          rarity: "rare",
          layout: "normal",
          cmc: 2,
          mana_cost: "{1}{R}",
          colors: ["R"],
          color_identity: ["R"],
          type_line: "Creature — Angel Warrior",
          power: "2",
          toughness: "3",
          legalities: { commander: "legal" },
          image_uris: { normal: "https://cards.scryfall.io/normal/front/a.jpg" },
        },
      ],
      "2026-10-26T00:00:00Z",
    );
    state.db
      .prepare("INSERT INTO meta VALUES (?,?)")
      .run("bulk_updated_at", "2026-10-26T00:00:00Z");
    state.db.prepare("INSERT INTO meta VALUES (?,?)").run("cards_content_hash", "a".repeat(64));
  });
  afterEach(() => {
    state.db?.close();
    vi.unstubAllGlobals();
  });
  const request = (printing: object) =>
    new NextRequest("http://localhost/api/decks/resolve", {
      method: "POST",
      body: JSON.stringify({
        names: ["Test Creature"],
        printings: [{ name: "Test Creature", ...printing }],
      }),
    });
  it("returns exact set/art and faces entirely from the pinned local snapshot", async () => {
    const response = await POST(request({ setCode: "TST", collectorNumber: "42" }));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.schemaVersion).toBe("DeckCardResolution@3");
    expect(body.dataVersion).toBe(cardDatasetVersion(state.db!));
    expect(body.resolved[0].card).toMatchObject({
      power: "2",
      printing: { id: "edition-a", setCode: "tst", collectorNumber: "42" },
      faces: [{ name: "Test Creature" }],
    });
  });
  it("rejects an absent edition instead of using another artwork", async () => {
    const response = await POST(request({ setCode: "xxx" }));
    expect(response.status).toBe(422);
  });
  it("requires a set with a collector number", async () => {
    expect((await POST(request({ collectorNumber: "42" }))).status).toBe(400);
  });
  it("uses the selected exact printing ID and rejects contradictions or another oracle's ID", async () => {
    expect(
      (await POST(request({ printingId: "edition-a", setCode: "tst", collectorNumber: "42" })))
        .status,
    ).toBe(200);
    expect((await POST(request({ printingId: "edition-a", setCode: "xxx" }))).status).toBe(422);
    expect((await POST(request({ printingId: "missing" }))).status).toBe(422);
  });
  it("resolves PLIST numbers in old and source-tagged decks using the local unique or latest English version", async () => {
    const raw = {
      id: "the-list",
      oracle_id: "oracle-a",
      name: "Test Creature",
      lang: "en",
      set: "plst",
      set_name: "The List",
      collector_number: "TST-42",
      rarity: "rare",
      layout: "normal",
      cmc: 2,
      color_identity: ["R"],
      type_line: "Creature — Angel Warrior",
      legalities: { commander: "legal" },
      released_at: "2020-01-01",
      games: ["paper"],
      digital: false,
    };
    ingestCardBatch(state.db!, [raw], "2026-10-26T00:00:00Z");
    const source = {
      setCode: "plist",
      collectorNumber: "789",
      printingSource: { profileId: "moxfield-copy", profileVersion: "deck-export-profiles@1" },
    };
    expect((await POST(request({ setCode: "plist", collectorNumber: "789" }))).status).toBe(200);
    const response = await POST(request(source));
    expect(response.status).toBe(200);
    expect((await response.json()).resolved[0].card).toMatchObject({
      printing: { id: "the-list", setCode: "plst", collectorNumber: "TST-42" },
      printingResolution: { sourceCollectorNumber: "789" },
    });
    ingestCardBatch(
      state.db!,
      [{ ...raw, id: "other-list", collector_number: "TST-99", released_at: "2026-10-20" }],
      "2026-10-26T00:00:00Z",
    );
    const multiple = await POST(request(source));
    expect(multiple.status).toBe(200);
    expect((await multiple.json()).resolved[0].card).toMatchObject({
      printing: { id: "other-list" },
      printingResolution: {
        policyVersion: "source-printing@2",
        rule: "latest-english-oracle-in-set",
        candidateCount: 2,
      },
    });
    expect(
      (
        await POST(
          request({
            ...source,
            printingSource: { ...source.printingSource, profileVersion: "unknown" },
          }),
        )
      ).status,
    ).toBe(422);
  });
  it("reads metadata and the selected printing's PNG link locally without calling a network API", async () => {
    const fetch = vi.fn(() => {
      throw new Error("Card recognition must stay local");
    });
    vi.stubGlobal("fetch", fetch);
    const raw = {
      id: "png-edition",
      oracle_id: "oracle-a",
      name: "Test Creature",
      lang: "en",
      set: "png",
      set_name: "PNG Edition",
      collector_number: "1",
      rarity: "rare",
      layout: "normal",
      cmc: 2,
      color_identity: ["R"],
      type_line: "Creature — Angel Warrior",
      image_uris: {
        png: "https://cards.scryfall.io/png/front/selected.png",
        normal: "https://cards.scryfall.io/normal/front/selected.jpg",
      },
    };
    ingestCardBatch(state.db!, [raw], "2026-10-26T00:00:00Z");
    const response = await POST(request({ setCode: "png", collectorNumber: "1" }));
    expect(response.status).toBe(200);
    expect((await response.json()).resolved[0].card).toMatchObject({
      image_png: raw.image_uris.png,
      image_normal: raw.image_uris.normal,
      printing: { id: raw.id, sourceKind: "scryfall-bulk" },
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});
