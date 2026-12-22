import { z } from "zod";
const entry = z.object({
  name: z.string().trim().min(1).max(300),
  quantity: z.number().int().min(1).max(999),
  printingId: z.string().min(1).max(100).optional(),
  printingSource: z
    .object({ profileId: z.string().min(1).max(100), profileVersion: z.string().min(1).max(100) })
    .optional(),
  setCode: z
    .string()
    .regex(/^[a-z0-9]{2,10}$/i)
    .nullish(),
  collectorNumber: z.string().min(1).max(30).nullish(),
  foil: z.boolean().optional(),
  categories: z.array(z.string().min(1).max(200)).max(100).optional(),
});
export const importZonesSchema = z.object({
  commanders: z.array(entry),
  mainboard: z.array(entry),
  sideboard: z.array(entry),
  maybeboard: z.array(entry),
  companions: z.array(entry),
});
export const deckUrlImportSchema = z.object({
  schemaVersion: z.literal("DeckUrlImport@1"),
  sourcePolicyVersion: z.literal("deck-import-sources@1"),
  name: z.string().min(1).max(500),
  provider: z.enum(["moxfield", "archidekt", "mtggoldfish", "tappedout", "deckstats"]),
  url: z.string().url(),
  fetchedAt: z.string().datetime(),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  zones: importZonesSchema,
  warnings: z.array(z.string()),
});
export type DeckUrlImport = z.infer<typeof deckUrlImportSchema>;
