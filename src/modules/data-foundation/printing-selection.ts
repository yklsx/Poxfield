import { z } from "zod";
import type { DeckEntry } from "@/lib/deck";
export const EDITOR_DEFAULT_PRINTING_POLICY = "latest-released-english-paper@1";
export const PLIST_PRINTING_POLICY = "source-printing@2";
/** Use PNG only when it belongs to the selected printing, never another edition's canonical art. */
export function storedPrintingPng(
  printing: { id: string; faces: { image_png: string | null }[] },
  canonical?: { default_printing_id?: string; image_png?: string | null },
): string | null {
  return (
    printing.faces[0]?.image_png ??
    (printing.id === canonical?.default_printing_id ? (canonical.image_png ?? null) : null)
  );
}
export const printingOptionSchema = z.object({
  id: z.string().min(1),
  oracleId: z.string().min(1),
  name: z.string(),
  lang: z.string(),
  setCode: z.string().min(1),
  setName: z.string(),
  collectorNumber: z.string(),
  rarity: z.string(),
  artist: z.string().nullable(),
  image_normal: z.string().nullable(),
  image_small: z.string().nullable(),
  image_png: z.string().nullable().optional(),
});
export type PrintingOption = z.infer<typeof printingOptionSchema>;
export const printingPageSchema = z.object({
  schemaVersion: z.literal("CardPrintingPage@1"),
  oracleId: z.string(),
  dataVersion: z.string(),
  offset: z.number().int().nonnegative(),
  language: z.string(),
  items: z.array(printingOptionSchema),
  nextOffset: z.number().int().nonnegative().nullable(),
});
export function selectEntryPrinting(
  entry: DeckEntry,
  oracleId: string,
  printing: Pick<PrintingOption, "id" | "oracleId" | "setCode" | "collectorNumber">,
): DeckEntry {
  if (printing.oracleId !== oracleId)
    throw new Error("Printing identity does not match this card.");
  return {
    ...entry,
    printingSource: undefined,
    printingId: printing.id,
    setCode: printing.setCode,
    collectorNumber: printing.collectorNumber,
  };
}
