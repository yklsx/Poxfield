import { z } from "zod";
import type { ResolvedCard } from "./card-contracts";

export const cardDetailsSchema = z.object({
  schemaVersion: z.literal("CardDetails@1"),
  oracleId: z.string().min(1),
  printingId: z.string().min(1),
  dataVersion: z.string().min(1),
  canonical: z.object({ oracle_id: z.string(), name: z.string() }).catchall(z.unknown()),
  selectedPrinting: z
    .object({ id: z.string(), oracle_id: z.string(), payload: z.record(z.string(), z.unknown()) })
    .catchall(z.unknown()),
  availability: z.object({
    paper: z.boolean(),
    digital: z.boolean(),
    releasedAt: z.string().nullable(),
    sourcePolicy: z.string(),
  }),
  aliases: z.array(z.record(z.string(), z.unknown())),
});
export type CardDetailsData = z.infer<typeof cardDetailsSchema>;

export function validateCardDetails(
  input: unknown,
  card: Pick<ResolvedCard, "oracle_id" | "printing" | "dataVersion">,
): CardDetailsData {
  const value = cardDetailsSchema.parse(input);
  const payload = value.selectedPrinting.payload;
  if (
    value.oracleId !== card.oracle_id ||
    value.printingId !== card.printing?.id ||
    value.dataVersion !== card.dataVersion ||
    value.canonical.oracle_id !== card.oracle_id ||
    value.selectedPrinting.oracle_id !== card.oracle_id ||
    value.selectedPrinting.id !== card.printing?.id ||
    payload.id !== card.printing?.id ||
    payload.oracleId !== card.oracle_id ||
    value.aliases.some((alias) => alias.oracle_id !== card.oracle_id)
  )
    throw new Error("Card details do not match the selected card, printing or data snapshot.");
  return value;
}
