import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/cards";
import { cardDatasetVersion } from "@/modules/data-foundation/scryfall-card-data";
import { listLocalPrintings } from "@/modules/deck-management/deck-printing-picker";
import { printingPageSchema } from "@/modules/data-foundation/printing-selection";
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams, oracleId = params.get("oracleId"), version = params.get("dataVersion"), language = params.get("language") ?? "en", offset = Number(params.get("offset") ?? "0");
  if (!oracleId || oracleId.length > 100 || !version) return NextResponse.json({ error: "Card identity and data version are required." }, { status: 400 });
  try {
    const db = getDb();
    if (!db) return NextResponse.json({ error: "The local card database is unavailable." }, { status: 503 });
    const dataVersion = cardDatasetVersion(db);
    if (version !== dataVersion) return NextResponse.json({ error: "Card data changed. Refresh card data before selecting a printing." }, { status: 409 });
    const page = listLocalPrintings(db, oracleId, { language, offset });
    return NextResponse.json(printingPageSchema.parse({ schemaVersion: "CardPrintingPage@1", oracleId, dataVersion, language, offset, ...page }), { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    return NextResponse.json({ error: cause instanceof Error ? cause.message : "Could not read local printings." }, { status: cause instanceof RangeError ? 400 : 500 });
  }
}
