import { createHash } from "node:crypto";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import {
  CARD_FACE_POLICY,
  CARD_SCHEMA_VERSION,
  DEFAULT_PRINTING_POLICY,
  createCardDataSchema,
} from "@/modules/data-foundation/scryfall-card-data";
import { computeAnalysisDeckKey, sha256HexUtf8 } from "../analysis-deck-key";
import { resolveAndComputeAnalysisDeckKey } from "../analysis-deck-key-server";

function createTestCardsDb(): Database.Database {
  const db = new Database(":memory:");
  createCardDataSchema(db);
  const putMeta = db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)");
  putMeta.run("bulk_updated_at", "2026-12-01T00:00:00.000Z");
  putMeta.run("cards_content_hash", "a".repeat(64));
  putMeta.run("cards_schema_version", CARD_SCHEMA_VERSION);
  putMeta.run("card_face_policy", CARD_FACE_POLICY);
  putMeta.run("default_printing_policy", DEFAULT_PRINTING_POLICY);

  const insertCard = db.prepare(
    `INSERT INTO cards (
      oracle_id, name, normalized_name, mana_cost, cmc, colors, color_identity,
      produced_mana, type_line, oracle_text, keywords, power, toughness, loyalty,
      layout, edhrec_rank, image_small, image_normal, image_png, image_art_crop,
      price_usd, legal_commander, released_at, updated_at, default_printing_id,
      default_rank, face_data
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  insertCard.run(
    "oracle-zethi",
    "Zethi, Arcane Blademaster",
    "zethi, arcane blademaster",
    "{1}{W}{U}",
    3,
    JSON.stringify(["W", "U"]),
    JSON.stringify(["W", "U"]),
    JSON.stringify([]),
    "Legendary Creature — Human Soldier",
    "Multikicker {W/U}",
    JSON.stringify(["Multikicker"]),
    "3",
    "3",
    null,
    "normal",
    1200,
    "https://cards.scryfall.io/small/zethi.jpg",
    "https://cards.scryfall.io/normal/zethi.jpg",
    null,
    null,
    "1.50",
    1,
    "2023-03-03",
    "2026-12-01T00:00:00.000Z",
    "print-zethi-slx",
    "0|0|0|0|0|0|79769696|slx|0000000017|en|print-zethi-slx",
    JSON.stringify([
      {
        name: "Zethi, Arcane Blademaster",
        mana_cost: "{1}{W}{U}",
        type_line: "Legendary Creature — Human Soldier",
        oracle_text: "Multikicker {W/U}",
        colors: ["W", "U"],
        color_source: "scryfall",
        power: "3",
        toughness: "3",
        loyalty: null,
        image_normal: "https://cards.scryfall.io/normal/zethi.jpg",
        image_small: "https://cards.scryfall.io/small/zethi.jpg",
        image_png: null,
        image_art_crop: null,
      },
    ]),
  );

  insertCard.run(
    "oracle-island",
    "Island",
    "island",
    null,
    0,
    JSON.stringify([]),
    JSON.stringify(["U"]),
    JSON.stringify(["U"]),
    "Basic Land — Island",
    "({T}: Add {U}.)",
    JSON.stringify([]),
    null,
    null,
    null,
    "normal",
    1,
    "https://cards.scryfall.io/small/island.jpg",
    "https://cards.scryfall.io/normal/island.jpg",
    null,
    null,
    "0.10",
    1,
    "2026-01-01",
    "2026-12-01T00:00:00.000Z",
    "print-island-en",
    "0|0|0|0|0|0|79739898|fdn|0000000001|en|print-island-en",
    JSON.stringify([]),
  );

  insertCard.run(
    "oracle-plains",
    "Plains",
    "plains",
    null,
    0,
    JSON.stringify([]),
    JSON.stringify(["W"]),
    JSON.stringify(["W"]),
    "Basic Land — Plains",
    "({T}: Add {W}.)",
    JSON.stringify([]),
    null,
    null,
    null,
    "normal",
    2,
    "https://cards.scryfall.io/small/plains.jpg",
    "https://cards.scryfall.io/normal/plains.jpg",
    null,
    null,
    "0.10",
    1,
    "2026-01-01",
    "2026-12-01T00:00:00.000Z",
    "print-plains-en",
    "0|0|0|0|0|0|79739898|fdn|0000000002|en|print-plains-en",
    JSON.stringify([]),
  );

  db.prepare(
    "INSERT INTO card_aliases (normalized_alias, alias, oracle_id, alias_kind) VALUES (?, ?, ?, ?)",
  ).run("chun-li, countless kicks", "Chun-Li, Countless Kicks", "oracle-zethi", "printed-name");

  return db;
}

describe("analysisDeckKey canonical uniqueness", () => {
  it("matches Node crypto SHA-256 byte-for-byte", () => {
    const sample = "pox-analysis-deck-key-check-简体中文-Zethi";
    expect(sha256HexUtf8(sample)).toBe(createHash("sha256").update(sample, "utf8").digest("hex"));
  });

  it("treats Zethi, Arcane Blademaster and Chun-Li, Countless Kicks as the exact same deck", () => {
    const db = createTestCardsDb();
    try {
      const withZethi = resolveAndComputeAnalysisDeckKey(
        {
          commanders: [{ name: "Zethi, Arcane Blademaster", quantity: 1 }],
          mainboard: [
            { name: "Island", quantity: 50 },
            { name: "Plains", quantity: 49 },
          ],
        },
        db,
      );
      const withChunLi = resolveAndComputeAnalysisDeckKey(
        {
          commanders: [{ name: "Chun-Li, Countless Kicks", quantity: 1 }],
          mainboard: [
            { name: "Plains", quantity: 49 },
            { name: "Island", quantity: 50 },
          ],
        },
        db,
      );

      expect(withChunLi.analysisDeckKey).toBe(withZethi.analysisDeckKey);
      expect(withChunLi.canonicalDeckText).toBe(withZethi.canonicalDeckText);
      expect(withChunLi.resolvedCommanders[0]?.card.oracle_id).toBe("oracle-zethi");
    } finally {
      db.close();
    }
  });

  it("invalidates analysisDeckKey immediately when card quantities or dataVersion change", () => {
    const base = computeAnalysisDeckKey({
      commanders: [{ oracleId: "oracle-zethi", quantity: 1 }],
      mainboard: [
        { oracleId: "oracle-island", quantity: 50 },
        { oracleId: "oracle-plains", quantity: 49 },
      ],
      cardDataVersion: "v1",
    });
    const quantityChanged = computeAnalysisDeckKey({
      commanders: [{ oracleId: "oracle-zethi", quantity: 1 }],
      mainboard: [
        { oracleId: "oracle-island", quantity: 51 },
        { oracleId: "oracle-plains", quantity: 48 },
      ],
      cardDataVersion: "v1",
    });
    const dataChanged = computeAnalysisDeckKey({
      commanders: [{ oracleId: "oracle-zethi", quantity: 1 }],
      mainboard: [
        { oracleId: "oracle-island", quantity: 50 },
        { oracleId: "oracle-plains", quantity: 49 },
      ],
      cardDataVersion: "v2",
    });

    expect(quantityChanged.analysisDeckKey).not.toBe(base.analysisDeckKey);
    expect(dataChanged.analysisDeckKey).not.toBe(base.analysisDeckKey);
  });
});
