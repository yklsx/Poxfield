import { NextResponse } from "next/server";
import { z } from "zod";
import { importDeckUrl, DeckUrlImportError } from "@/modules/deck-management/import/deck-url-importer";
const requestSchema = z.object({ url: z.string().trim().min(1).max(2048) }).strict();
export async function POST(request: Request) {
  let input: unknown;
  try {
    const text = await request.text();
    if (text.length > 4096)
      return NextResponse.json({ error: "Import request is too large." }, { status: 413 });
    input = JSON.parse(text);
  }
  catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success)
    return NextResponse.json({ error: "Provide one deck page URL." }, { status: 400 });
  try {
    return NextResponse.json(await importDeckUrl(parsed.data.url, fetch, request.signal), { headers: { "Cache-Control": "no-store" } });
  }
  catch (cause) {
    if (cause instanceof DeckUrlImportError) {
      const status = cause.code === "INVALID_URL" ? 400 : cause.code === "EXPORT_REQUIRED"?422:cause.code === "NOT_FOUND" ? 404 : cause.code === "SOURCE_TIMEOUT" ? 504 : 502;
      return NextResponse.json({ code: cause.code, error: cause.message }, { status, headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json({ error: "Deck import failed. No deck was saved." }, { status: 500 });
  }
}
