import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb, resolveCardNames } from "@/lib/cards";
import { resolutionIdentity } from "@/modules/deck-management/card-resolution-cache";
import { resolutionResponseSchema } from "@/modules/deck-management/deck-card-contracts";
import { CARD_SCHEMA_VERSION, cardDatasetVersion } from "@/modules/data-foundation/scryfall-card-data";
import { resolveImportedPrinting } from "@/modules/deck-management/import/source-printing";
import { storedPrintingPng } from "@/modules/data-foundation/printing-selection";
const printingSchema = z.object({ name: z.string().min(1), printingId: z.string().min(1).max(100).optional(), printingSource: z.object({profileId:z.string().min(1).max(100),profileVersion:z.string().min(1).max(100)}).optional(), setCode: z.string().regex(/^[a-z0-9]{2,10}$/i).nullable().optional(), collectorNumber: z.string().min(1).max(30).nullable().optional() }).refine(value => !value.collectorNumber || !!value.setCode, "Collector number requires a set.");
const bodySchema = z.object({ names: z.array(z.string().trim().min(1).max(300)).min(1).max(200), printings: z.array(printingSchema).optional() }).refine(value => !value.printings || (value.printings.length === value.names.length && value.printings.every((entry, index) => entry.name === value.names[index])), "Printing requests must match ordered card names.");
export async function POST(request: NextRequest) {
  let input: unknown;
  try {
    input = await request.json();
  }
  catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(input);
  if (!parsed.success)
    return NextResponse.json({ error: parsed.error.issues.map(issue => issue.message).join(" ") }, { status: 400 });
  try {
    const db = getDb();
    if (!db)
      return NextResponse.json({ error: "The local card database is unavailable. Initialize it, then resolve cards again." }, { status: 503 });
    const meta = db.prepare("SELECT value FROM meta WHERE key='cards_schema_version'").get() as {
      value: string;
    } | undefined;
    if (meta?.value !== CARD_SCHEMA_VERSION)
      return NextResponse.json({ error: "Card data migration is required. Stage and validate a schema v2 bulk snapshot." }, { status: 503 });
    const dataVersion = cardDatasetVersion(db), body = parsed.data;
    const resolved = resolveCardNames(body.names, db).map(({ inputName, card }, index) => {
      const entry = body.printings?.[index] ?? { name: inputName };
      if (!card)
        return { inputName, inputKey: resolutionIdentity(entry), found: false as const, card: null };
      const selection = resolveImportedPrinting(db, card.oracle_id, { ...entry, quantity: 1 }, card.default_printing_id);
      const { printing: print } = selection;
      if (!print)
        throw new RangeError(`The requested printing of ${card.name} is absent from this local snapshot.`);
      return { inputName, inputKey: resolutionIdentity(entry), found: true as const, card: {
          ...card, legal_commander: !!card.legal_commander, type_line: card.type_line ?? "", dataVersion, data_updated_at: card.updated_at,
          image_normal: print.image_normal, image_png: storedPrintingPng(print, card), image_small: print.image_small, image_art_crop: print.image_art_crop, faces: print.faces, printingResolution: selection.printingResolution, printingSelection: selection.printingSelection,
          printing: { id: print.id, setCode: print.setCode, setName: print.setName, collectorNumber: print.collectorNumber, rarity: print.rarity, artist: print.artist, fetchedAt: print.sourceUpdatedAt, sourceUpdatedAt: print.sourceUpdatedAt, sourceKind: "scryfall-bulk" as const, lang: print.lang },
        } };
    });
    const output = resolutionResponseSchema.parse({ schemaVersion: "DeckCardResolution@3", dataVersion, resolved });
    return NextResponse.json({ ...output, foundCount: resolved.filter(row => row.found).length, missingCount: resolved.filter(row => !row.found).length }, { headers: { "Cache-Control": "no-store" } });
  }
  catch (cause) {
    return NextResponse.json({ error: cause instanceof Error ? cause.message : "Card resolution failed." }, { status: cause instanceof RangeError ? 422 : 500 });
  }
}
