import { z } from "zod";
import { resolvedCardSchema, type ResolvedCard } from "@/modules/data-foundation/card-contracts";

export { resolvedCardSchema, type ResolvedCard };
export const resolutionResponseSchema = z.object({
  schemaVersion: z
    .enum(["DeckCardResolution@1", "DeckCardResolution@2", "DeckCardResolution@3"])
    .optional(),
  dataVersion: z.string().optional(),
  resolved: z.array(
    z.discriminatedUnion("found", [
      z.object({
        inputName: z.string(),
        inputKey: z.string().optional(),
        found: z.literal(true),
        card: resolvedCardSchema,
      }),
      z.object({
        inputName: z.string(),
        inputKey: z.string().optional(),
        found: z.literal(false),
        card: z.null(),
      }),
    ]),
  ),
});
