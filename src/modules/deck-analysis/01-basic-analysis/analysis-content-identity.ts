import { createHash } from "node:crypto";
import { snapshotCardSchema, type SnapshotCard } from "@/lib/workflow/contracts";

type OracleQuantity = Pick<SnapshotCard, "oracleId" | "quantity">;
const oracleQuantitySchema = snapshotCardSchema.pick({ oracleId: true, quantity: true });

function canonicalCounts(cards: readonly OracleQuantity[]): OracleQuantity[] {
  const counts = new Map<string, number>();
  for (const card of cards) {
    const { oracleId, quantity } = oracleQuantitySchema.parse(card);
    const total = (counts.get(oracleId) ?? 0) + quantity;
    if (!Number.isSafeInteger(total)) {
      throw new Error("Combined Oracle quantity exceeds the safe integer range.");
    }
    counts.set(oracleId, total);
  }
  return Array.from(counts, ([oracleId, quantity]) => ({ oracleId, quantity })).sort(
    (left, right) => (left.oracleId < right.oracleId ? -1 : left.oracleId > right.oracleId ? 1 : 0),
  );
}

/** Compare resolved deck contents. Use the I-04 snapshot and its versions to bind a run or reuse evidence. */
export function projectAnalysisContentIdentity(snapshot: {
  readonly commanders: readonly OracleQuantity[];
  readonly mainboard: readonly OracleQuantity[];
}) {
  const content = {
    schemaVersion: "AnalysisContentIdentity@1" as const,
    commanders: canonicalCounts(snapshot.commanders),
    mainboard: canonicalCounts(snapshot.mainboard),
  };
  const analysisContentHash = createHash("sha256").update(JSON.stringify(content)).digest("hex");
  return { ...content, analysisContentHash };
}
