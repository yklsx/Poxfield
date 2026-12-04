import { z } from "zod";

export const resolvedCardSchema = z.object({
  oracle_id: z.string().min(1), name: z.string().min(1), mana_cost: z.string().nullable(), cmc: z.number().finite().nonnegative(),
  colors: z.array(z.string()), color_identity: z.array(z.string()), type_line: z.string(), oracle_text: z.string().nullable(),
  produced_mana: z.array(z.string()), keywords: z.array(z.string()), power: z.string().nullable(), toughness: z.string().nullable(), loyalty: z.string().nullable(),
  image_small: z.string().nullable(), image_normal: z.string().nullable(), price_usd: z.string().nullable(), edhrec_rank: z.number().nullable(), legal_commander: z.boolean(),
  image_art_crop: z.string().nullable().optional(),
  image_png: z.string().nullable().optional(),
  data_updated_at: z.string().optional(),
  dataVersion: z.string().optional(),
  layout: z.string().optional(),
  printingSelection: z.object({ policyVersion: z.enum(["latest-released-english@1", "latest-released-english-paper@1"]), releasedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), asOfDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).optional(),
  printingResolution: z.object({ policyVersion: z.enum(["source-printing@1", "source-printing@2"]), profileId: z.string(), profileVersion: z.string(), rule: z.enum(["unique-english-oracle-in-set", "latest-english-oracle-in-set", "exact-set-alias"]), sourceSet: z.string(), sourceCollectorNumber: z.string(), candidateCount: z.number().int().positive().optional() }).optional(),
  faces: z.array(z.object({name:z.string(),mana_cost:z.string().nullable(),type_line:z.string(),oracle_text:z.string().nullable(),colors:z.array(z.string()),color_source:z.string(),power:z.string().nullable(),toughness:z.string().nullable(),loyalty:z.string().nullable(),image_normal:z.string().nullable(),image_small:z.string().nullable(),image_png:z.string().nullable(),image_art_crop:z.string().nullable()})).optional(),
  printing: z.object({ id: z.string(), setCode: z.string(), setName: z.string(), collectorNumber: z.string(), rarity: z.string(), artist: z.string().nullable(), fetchedAt: z.string(), sourceUpdatedAt:z.string().optional(),sourceKind:z.literal("scryfall-bulk").optional(),lang:z.string().optional() }).optional(),
});
export type ResolvedCard = z.infer<typeof resolvedCardSchema>;
export const resolutionResponseSchema = z.object({
  schemaVersion: z.enum(["DeckCardResolution@1","DeckCardResolution@2","DeckCardResolution@3"]).optional(),
  dataVersion:z.string().optional(),
  resolved: z.array(z.discriminatedUnion("found", [
    z.object({ inputName: z.string(), inputKey: z.string().optional(), found: z.literal(true), card: resolvedCardSchema }),
    z.object({ inputName: z.string(), inputKey: z.string().optional(), found: z.literal(false), card: z.null() }),
  ])),
});
