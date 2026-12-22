import type Database from "better-sqlite3";
import { findBulkPrinting } from "@/modules/data-foundation/scryfall-card-data";
import { storedPrintingPng } from "@/modules/data-foundation/printing-selection";
export function listLocalPrintings(
  db: Database.Database,
  oracleId: string,
  options: { language?: string; offset?: number; limit?: number } = {},
) {
  const { language = "en", offset = 0, limit = 36 } = options;
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 50 ||
    !/^(?:all|[a-z]{2,3})$/.test(language)
  )
    throw new RangeError("Invalid printing page.");
  const rows = db
    .prepare(
      `SELECT id FROM card_printings WHERE oracle_id=? ${language === "all" ? "" : "AND lang=?"} ORDER BY selection_rank,id LIMIT ? OFFSET ?`,
    )
    .all(oracleId, ...(language === "all" ? [] : [language]), limit + 1, offset) as {
    id: string;
  }[];
  const canonical = db
    .prepare("SELECT default_printing_id,image_png FROM cards WHERE oracle_id=?")
    .get(oracleId) as { default_printing_id: string; image_png: string | null } | undefined;
  const items = rows.slice(0, limit).map((row) => {
    const printing = findBulkPrinting(db, oracleId, { id: row.id });
    if (!printing) throw new Error("Printing disappeared from the pinned snapshot.");
    return { ...printing, image_png: storedPrintingPng(printing, canonical) };
  });
  return { items, nextOffset: rows.length > limit ? offset + limit : null };
}
