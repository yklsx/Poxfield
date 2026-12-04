import { NextResponse } from "next/server";
import {
  importMoxfieldDeck,
  MoxfieldImportError,
} from "@/modules/deck-management/import/moxfield-importer";

/**
 * Proxy a Moxfield deck export so the browser avoids CORS.
 * Moxfield has no official public API; we use their v2 deck endpoint which has
 * historically been open for read access. This route never retries or falls
 * back; a user may explicitly start a separate text import after an error.
 */
export async function GET(request: Request) {
  const url = new URL(request.url).searchParams.get("url")?.trim();
  if (!url) {
    return NextResponse.json({ error: "missing ?url=" }, { status: 400 });
  }

  try {
    return NextResponse.json(await importMoxfieldDeck(url));
  } catch (cause) {
    if (!(cause instanceof MoxfieldImportError)) {
      return NextResponse.json({ error: "moxfield request failed" }, { status: 502 });
    }
    const status = cause.code === "INVALID_URL"
      ? 400
      : cause.code === "UPSTREAM_NOT_FOUND"
        ? 404
        : 502;
    return NextResponse.json({ error: cause.message }, { status });
  }
}
