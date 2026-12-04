import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/cards";
import { searchCardQuery } from "@/modules/data-foundation/card-search";
import { CARD_QUERY_VERSION, CardQueryError } from "@/modules/data-foundation/card-query";
import { cardDatasetVersion } from "@/modules/data-foundation/scryfall-card-data";

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.get("q")?.trim() ?? "";
  const limitParam = request.nextUrl.searchParams.get("limit");
  const limit = Math.min(Math.max(Number(limitParam) || 20, 1), 50);
  const offset = Number(request.nextUrl.searchParams.get("offset") ?? 0);

  if (!query) {
    return NextResponse.json({ query, cards: [] });
  }

  try {
    const db = getDb();
    if (!db) return NextResponse.json({ error: "The local card database is unavailable." }, { status: 503 });
    const dataVersion = cardDatasetVersion(db), expectedVersion = request.nextUrl.searchParams.get("dataVersion");
    if (expectedVersion && expectedVersion !== dataVersion) return NextResponse.json({ error: "Card data changed during search. Change the query to start a new search." }, { status: 409 });
    const started = performance.now(), rows = searchCardQuery(db, query, limit, offset);
    const cards = rows.map(({ face_data, ...card }) => ({ ...card, colors: JSON.parse(card.colors ?? "[]"), color_identity: JSON.parse(card.color_identity ?? "[]"), produced_mana: JSON.parse(card.produced_mana ?? "[]"), keywords: JSON.parse(card.keywords ?? "[]"), faces: JSON.parse(face_data ?? "[]") }));
    return NextResponse.json({ query, queryVersion: CARD_QUERY_VERSION, dataVersion, durationMs: Math.round(performance.now() - started), count: cards.length, offset, nextOffset: cards.length === limit && offset + limit <= 10000 ? offset + limit : null, cards }, { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    return NextResponse.json({ error: cause instanceof Error ? cause.message : "Search failed." }, { status: cause instanceof RangeError || cause instanceof CardQueryError ? 400 : 500 });
  }
}
