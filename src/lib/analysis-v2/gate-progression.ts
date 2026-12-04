import { z } from "zod";
import { createSemanticArtifactHash } from "@/lib/workflow/semantic-cache";
import { luna6ArtifactPathSchema } from "@/lib/workflow/luna6-agent-artifacts";

const text = z.string().min(1);
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
export const luna6GateTrackSchema = z.object({
  nodeId: text, nodeVersion: text, promptVersion: text, schemaVersion: text, policyVersion: text, taxonomyVersion: text,
  corpusVersion: text, cardDataVersion: text, rulesVersion: text, rulesSha256: sha256, workflowVersion: text,
  modelSnapshot: z.literal("gpt-6-luna"), reasoningEffort: z.literal("high"),
  sourceHashes: z.array(z.object({
    path: z.string().regex(/^(?:src|scripts)\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.ts$/), sha256,
  }).strict()).min(1),
}).strict();
export const luna6GateReceiptSchema = z.object({
  schemaVersion: z.literal("Luna6GateReceipt@1"), gateLevel: z.number().int().min(0).max(5), trackHash: sha256,
  status: z.literal("passed"), corpusEntryId: text, evidencePath: luna6ArtifactPathSchema, evidenceSha256: sha256,
}).strict();
export type Luna6GateTrack = z.infer<typeof luna6GateTrackSchema>;
export type Luna6GateReceipt = z.infer<typeof luna6GateReceiptSchema>;

export function luna6TrackHash(raw: unknown): string {
  const track = luna6GateTrackSchema.parse(raw);
  if (new Set(track.sourceHashes.map((source) => source.path)).size !== track.sourceHashes.length) throw new Error("Gate track contains duplicate source identities.");
  track.sourceHashes.sort((a, b) => a.path.localeCompare(b.path));
  return createSemanticArtifactHash(track);
}

/** Files and their receipt hashes must also be verified by the explicit Gate runner. */
export function assertLuna6GateProgression(raw: unknown): void {
  const input = z.object({ track: luna6GateTrackSchema, gateLevel: z.number().int().min(1).max(5), corpusEntryId: text, receipts: z.array(luna6GateReceiptSchema) }).strict().parse(raw);
  const trackHash = luna6TrackHash(input.track);
  const levels = input.receipts.map((receipt) => receipt.gateLevel);
  if (new Set(levels).size !== levels.length) throw new Error("Duplicate Gate receipts.");
  if (input.receipts.some((receipt) => receipt.trackHash !== trackHash)) throw new Error("Gate provenance changed; only matching affected Gates may be reused.");
  if (levels.some((level) => level >= input.gateLevel)) throw new Error("Gate is already passed or is not the immediate next Gate.");
  if (levels.length !== input.gateLevel || Array.from({ length: input.gateLevel }, (_, i) => i).some((level) => !levels.includes(level))) throw new Error("Every preceding Gate must pass independently before the next Gate.");
  const firstDeck = input.receipts.find((receipt) => receipt.gateLevel === 2)?.corpusEntryId;
  if (firstDeck && input.receipts.some((receipt) => receipt.gateLevel >= 3 && receipt.gateLevel <= 4 && receipt.corpusEntryId !== firstDeck)) throw new Error("Gate 2/3/4 must refer to the same first deck.");
  if (input.gateLevel >= 3 && input.gateLevel <= 4 && input.corpusEntryId !== firstDeck) throw new Error("Gate 2/3/4 must use the same deck.");
  if (input.gateLevel === 5 && input.corpusEntryId === firstDeck) throw new Error("Gate 5 must use a different complete deck.");
}
