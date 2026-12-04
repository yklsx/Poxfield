import { NextResponse } from "next/server";
import { getDb } from "@/lib/cards";
import { cardDatasetVersion } from "@/modules/data-foundation/scryfall-card-data";
import symbols from "@/lib/mana-symbol-catalog.json";
export async function GET() {
  try {
    const db = getDb();
    if (!db)
      throw new Error("The local card database is unavailable.");
    const meta = Object.fromEntries((db.prepare("SELECT key,value FROM meta").all() as {
      key: string;
      value: string;
    }[]).map(row => [row.key, row.value]));
    return NextResponse.json({ schemaVersion: "CardDataVersion@1", dataVersion: cardDatasetVersion(db), cardSchemaVersion: meta.cards_schema_version, sourceUpdatedAt: meta.bulk_updated_at, oracleTags: { updatedAt: meta.oracle_tags_updated_at, contentHash: meta.oracle_tags_content_hash }, symbols: { fetchedAt: symbols.fetchedAt, contentHash: symbols.contentHash } }, { headers: { "Cache-Control": "no-store" } });
  }
  catch (cause) {
    return NextResponse.json({ error: cause instanceof Error ? cause.message : "Card data version is unavailable." }, { status: 503 });
  }
}
