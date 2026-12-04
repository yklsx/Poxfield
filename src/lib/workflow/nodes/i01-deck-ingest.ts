import { z } from "zod";
import { parseDeckText } from "@/lib/deck";
import {
  NodeExecutionError,
  deckDraftSchema,
  type DeckDraft,
  type NodeManifest,
} from "@/lib/workflow/contracts";

export const deckSourceInputSchema = z.object({
  kind: z.enum(["text", "moxfield", "manual"]),
  name: z.string().min(1),
  text: z.string().min(1),
  reference: z.string().min(1).optional(),
});

export type DeckSourceInput = z.infer<typeof deckSourceInputSchema>;

export const I01_DECK_INGEST_MANIFEST: NodeManifest = {
  nodeId: "I-01",
  version: "1.1.0",
  kind: "deterministic",
  responsibility: "Parse a supplied deck source into a normalized zone-preserving draft.",
  inputSchema: "DeckSourceInput@1",
  outputSchema: "DeckDraft@1",
  dependencies: [],
  cachePolicy: "source-kind + source-reference + content-hash + node-version",
  timeoutMs: 1_000,
  failurePolicy: "abort-workflow",
  owner: "workflow",
};

export function ingestDeckSource(input: DeckSourceInput): DeckDraft {
  const source = deckSourceInputSchema.parse(input);
  const parsed = parseDeckText(source.text);
  if (parsed.unparsed.length > 0) {
    throw new NodeExecutionError({
      nodeId: "I-01",
      code: "DECK_PARSE_FAILED",
      severity: "error",
      message: `Deck source contains ${parsed.unparsed.length} unparseable line(s).`,
      details: { lines: parsed.unparsed },
    });
  }
  return deckDraftSchema.parse({
    name: source.name,
    commanders: parsed.commanders,
    mainboard: parsed.mainboard,
    sideboard: parsed.sideboard,
    maybeboard: parsed.maybeboard,
    source: {
      kind: source.kind,
      ...(source.reference ? { reference: source.reference } : {}),
    },
    parseIssues: [],
  });
}
