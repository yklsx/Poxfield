import type Database from "better-sqlite3";
import { isGameChangerName, isPermanentFastManaGameChangerName } from "@/lib/game-changers";
import { localizedCardPreviewSchema, type LocalizedCardPreview } from "./contracts";

type CardPreviewRow = {
  oracle_id: string;
  name: string;
  mana_cost: string | null;
  cmc: number;
  type_line: string | null;
  image_normal: string | null;
  price_usd: string | null;
};

type PrintingPreviewRow = {
  oracle_id: string;
  lang: string;
  payload: string;
};

function parsePriceUsd(raw: string | null): number | null {
  if (raw === null || raw === undefined || raw.trim() === "") return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) / 100 : null;
}

/**
 * Batch-resolve localized card image previews from the active local SQLite snapshot.
 * Strictly prefers `preferredLang` from `card_printings` (with available Scryfall image_normal),
 * falling back seamlessly to the card's default English printing (`cards.image_normal`).
 */
export function resolveLocalizedCardPreviews(
  db: Database.Database,
  oracleIds: readonly string[],
  preferredLang: string,
  priceSnapshotDate: string | null,
): Record<string, LocalizedCardPreview> {
  const uniqueIds = [...new Set(oracleIds.filter(Boolean))];
  if (uniqueIds.length === 0) return {};

  const placeholders = uniqueIds.map(() => "?").join(",");
  const cardRows = db
    .prepare(
      `SELECT oracle_id, name, mana_cost, cmc, type_line, image_normal, price_usd
       FROM cards
       WHERE oracle_id IN (${placeholders})`,
    )
    .all(...uniqueIds) as CardPreviewRow[];

  const cardById = new Map(cardRows.map((row) => [row.oracle_id, row]));

  const localizedByOracle = new Map<
    string,
    { imageUrl: string; displayName: string | null; lang: string }
  >();

  if (preferredLang !== "en") {
    const printingRows = db
      .prepare(
        `SELECT oracle_id, lang, payload
         FROM card_printings
         WHERE oracle_id IN (${placeholders}) AND lang = ?
         ORDER BY oracle_id ASC, selection_rank ASC`,
      )
      .all(...uniqueIds, preferredLang) as PrintingPreviewRow[];

    for (const row of printingRows) {
      if (localizedByOracle.has(row.oracle_id)) continue;
      try {
        const parsed = JSON.parse(row.payload) as {
          imageStatus?: string;
          image_normal?: string | null;
          faces?: Array<{ printed_name?: string | null; image_normal?: string | null }>;
        };
        const imageUrl =
          parsed.image_normal ?? parsed.faces?.[0]?.image_normal ?? null;
        if (imageUrl && parsed.imageStatus !== "unavailable") {
          localizedByOracle.set(row.oracle_id, {
            imageUrl,
            displayName: parsed.faces?.[0]?.printed_name ?? null,
            lang: row.lang,
          });
        }
      } catch {
        // Ignore malformed printing JSON and fall back cleanly to English default printing.
      }
    }
  }

  // Also check localized alias table for nice localized display name when printing payload has no printed_name.
  const result: Record<string, LocalizedCardPreview> = {};
  for (const oracleId of uniqueIds) {
    const card = cardById.get(oracleId);
    if (!card) continue;
    const localized = localizedByOracle.get(oracleId);
    const fallbackImageUrl = card.image_normal ?? null;
    const imageUrl = localized?.imageUrl ?? fallbackImageUrl;
    const imageLang = localized ? localized.lang : "en";
    const fellBackToEnglish = preferredLang !== "en" && !localized;

    result[oracleId] = localizedCardPreviewSchema.parse({
      oracleId: card.oracle_id,
      canonicalName: card.name,
      displayName: localized?.displayName || card.name,
      preferredLang,
      imageLang,
      fellBackToEnglish,
      imageUrl,
      fallbackImageUrl,
      manaCost: card.mana_cost ?? null,
      manaValue: card.cmc,
      typeLine: card.type_line ?? "Card",
      priceUsd: parsePriceUsd(card.price_usd),
      priceSnapshotDate,
      isGameChanger: isGameChangerName(card.name),
      isPermanentFastManaGc: isPermanentFastManaGameChangerName(card.name),
    });
  }
  return result;
}
