import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/cards";
import { cardDetailsSchema } from "@/modules/data-foundation/card-details";
import { cardDatasetVersion, DEFAULT_PRINTING_POLICY, findBulkPrinting } from "@/modules/data-foundation/scryfall-card-data";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const oracleId = params.get("oracleId"), printingId = params.get("printingId"), version = params.get("dataVersion");
  if (!oracleId || !printingId || !version || oracleId.length > 100 || printingId.length > 100) return NextResponse.json({ error: "Card, printing and data version are required." }, { status: 400 });
  try {
    const db = getDb();
    if (!db) return NextResponse.json({ error: "The local card database is unavailable." }, { status: 503 });
    const dataVersion = cardDatasetVersion(db);
    if (version !== dataVersion) return NextResponse.json({ error: "Card data changed. Refresh card data before opening details." }, { status: 409 });
    const canonical = db.prepare("SELECT * FROM cards WHERE oracle_id=?").get(oracleId) as Record<string, unknown> | undefined;
    const printing = findBulkPrinting(db, oracleId, { id: printingId });
    if (!canonical || !printing) return NextResponse.json({ error: "This card or printing is absent from the selected local snapshot." }, { status: 404 });
    const selectedPrinting = db.prepare("SELECT * FROM card_printings WHERE id=? AND oracle_id=?").get(printingId, oracleId) as Record<string, unknown>;
    const policy = (db.prepare("SELECT value FROM meta WHERE key='default_printing_policy'").get() as { value: string } | undefined)?.value;
    if (policy !== DEFAULT_PRINTING_POLICY) throw new Error("Unsupported stored printing rank policy.");
    const rank = String(selectedPrinting.selection_rank).split("|");
    const date = String(99999999 - Number(rank[6])).padStart(8, "0");
    const releasedAt = rank[6] === "99999999" ? null : `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`;
    const jsonFields = new Set(["colors", "color_identity", "produced_mana", "keywords", "face_data"]);
    // Price data remains outside the established deck-management product scope.
    const card = Object.fromEntries(Object.entries(canonical).filter(([key]) => key !== "price_usd").map(([key, value]) => [key, jsonFields.has(key) && typeof value === "string" ? JSON.parse(value) : value]));
    const aliases = db.prepare("SELECT * FROM card_aliases WHERE oracle_id=? ORDER BY normalized_alias").all(oracleId);
    return NextResponse.json(cardDetailsSchema.parse({ schemaVersion: "CardDetails@1", oracleId, printingId, dataVersion, canonical: card, selectedPrinting: { ...selectedPrinting, payload: printing }, aliases, availability: { paper: rank[1] === "0", digital: rank[2] === "1", releasedAt, sourcePolicy: policy } }), { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    return NextResponse.json({ error: cause instanceof Error ? cause.message : "Could not read local card details." }, { status: 500 });
  }
}
