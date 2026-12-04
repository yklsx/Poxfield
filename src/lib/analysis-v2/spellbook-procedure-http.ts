import { createHash } from "node:crypto";
import { z } from "zod";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import { captureComboSourceProcedure } from "./combo-source-procedure";
import { d13DeckIdentitySchema, freezeComboProcedureSnapshot } from "./combo-retrieval-v2";

export const SPELLBOOK_PROCEDURE_HTTP_CONTRACT = { version: "spellbook-procedure-http@1", apiContractVersion: "7.3.4", apiSchemaSha256: "231273dc43b683e210454fd678d1fc75cedc9e5dfc0859b27dd879596eaea00c", endpoint: "https://backend.commanderspellbook.com/find-my-combos" } as const;
const configurationSchema = z.object({ apiContractVersion: z.literal(SPELLBOOK_PROCEDURE_HTTP_CONTRACT.apiContractVersion), apiSchemaSha256: z.literal(SPELLBOOK_PROCEDURE_HTTP_CONTRACT.apiSchemaSha256), userAgent: z.string().min(1).max(256),
  timeoutMs: z.number().int().min(1).max(120000), maximumResponseBytes: z.number().int().min(1024).max(16777216), maximumIncludedRecords: z.number().int().min(1).max(512),
}).strict();
const variants = z.array(z.record(z.string(), z.json()));
const responseSchema = z.object({ count: z.number().int().nonnegative().nullable(), next: z.string().url().nullable(), previous: z.string().url().nullable(), results: z.object({ identity: z.string(), included: variants,
  includedByChangingCommanders: variants, almostIncluded: variants, almostIncludedByAddingColors: variants, almostIncludedByChangingCommanders: variants, almostIncludedByAddingColorsAndChangingCommanders: variants,
}).passthrough() }).passthrough();
export class SpellbookProcedureHttpError extends Error {
  constructor(readonly code: string, message: string, readonly status?: number) { super(message); this.name = "SpellbookProcedureHttpError"; }
}
async function boundedBytes(response: Response, budget: number) {
  const reader = response.body?.getReader(); if (!reader) throw new SpellbookProcedureHttpError("SOURCE_BODY_MISSING", "Source response body is missing.");
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const item = await reader.read(); if (item.done) break;
      size += item.value.byteLength;
      if (size > budget) { await reader.cancel(); throw new SpellbookProcedureHttpError("SOURCE_BYTE_BUDGET", "Source response exceeds the declared byte budget."); }
      chunks.push(item.value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}
type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;
/** One explicit deck-bound request; no pagination, template/card lookup, retry, mirror or fallback. */
export function createSpellbookProcedureHttpSource(options: z.input<typeof configurationSchema> & { fetch?: Fetcher; now?: () => Date }) {
  const { fetch: fetcher = fetch, now = () => new Date(), ...rawConfiguration } = options, configuration = configurationSchema.parse(rawConfiguration);
  return {
    sourceId: "commander-spellbook-api" as const,
    async capture(rawDeck: unknown) {
      const deck = d13DeckIdentitySchema.parse(rawDeck), merged = new Map<string, { oracleId: string; name: string; quantity: number; zone: "command" | "main" }>(), names = new Map<string, string>();
      for (const card of deck.cards) {
        if (names.has(card.oracleId) && names.get(card.oracleId) !== card.name) throw new SpellbookProcedureHttpError("DECK_IDENTITY_CONFLICT", "One local Oracle identity has conflicting names.");
        names.set(card.oracleId, card.name); const key = `${card.oracleId}:${card.zone}`, previous = merged.get(key);
        merged.set(key, { ...card, quantity: card.quantity + (previous?.quantity ?? 0) });
      }
      const cards = [...merged.values()].sort((a, b) => a.oracleId.localeCompare(b.oracleId)), entries = (zone: "command" | "main") => cards.filter((card) => card.zone === zone).map((card) => ({ card: card.name, quantity: card.quantity }));
      const requestBody = JSON.stringify({ commanders: entries("command"), main: entries("main") }), endpoint = new URL(SPELLBOOK_PROCEDURE_HTTP_CONTRACT.endpoint);
      endpoint.searchParams.set("limit", String(configuration.maximumIncludedRecords)); endpoint.searchParams.set("count", "true");
      const url = endpoint.toString(), requestHash = hash({ schemaVersion: "SpellbookProcedureRequestIdentity@1", method: "POST", endpoint: url, deckSnapshotHash: deck.snapshotHash, bodySha256: createHash("sha256").update(requestBody).digest("hex") });
      let response: Response;
      try { response = await fetcher(url, { method: "POST", redirect: "error", cache: "no-store", headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": configuration.userAgent }, body: requestBody, signal: AbortSignal.timeout(configuration.timeoutMs) }); }
      catch { throw new SpellbookProcedureHttpError("SOURCE_UNAVAILABLE", "Commander Spellbook request failed; no retry or replacement source was used."); }
      if (!response.ok) throw new SpellbookProcedureHttpError(response.status === 429 ? "SOURCE_RATE_LIMITED" : "SOURCE_HTTP_FAILED", `Commander Spellbook returned HTTP ${response.status}; the attempt must stop.`, response.status);
      const bytes = await boundedBytes(response, configuration.maximumResponseBytes), responseHash = createHash("sha256").update(bytes).digest("hex");
      let payload: z.infer<typeof responseSchema>;
      try { payload = responseSchema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))); }
      catch { throw new SpellbookProcedureHttpError("SOURCE_CONTRACT_INVALID", "Commander Spellbook response violates the pinned source contract."); }
      if (payload.next !== null || payload.previous !== null) throw new SpellbookProcedureHttpError("SOURCE_PAGINATION_INCOMPLETE", "A single source request did not return a complete first-and-final page; pagination is not enabled in this contract.");
      if (payload.results.included.length > configuration.maximumIncludedRecords) throw new SpellbookProcedureHttpError("SOURCE_RECORD_BUDGET", "Included source records exceed the declared request budget.");
      const procedures = payload.results.included.map((record, index) => captureComboSourceProcedure(record, { apiVersion: configuration.apiContractVersion, apiSchemaSha256: configuration.apiSchemaSha256, responseSha256: responseHash, responsePointer: `/results/included/${index}` }));
      return freezeComboProcedureSnapshot({ sourceSnapshotVersion: `${SPELLBOOK_PROCEDURE_HTTP_CONTRACT.version}/api-contract-${configuration.apiContractVersion}`, sourceDeckSnapshotHash: deck.snapshotHash, capturedAt: now().toISOString(), apiSchemaSha256: configuration.apiSchemaSha256,
        sourceQuery: { endpoint: url, requestHash, responseHash }, license: { kind: "public-api-terms", artifactPath: "config/external-data/COMMANDER_SPELLBOOK_API.md", attribution: "Combo data provided by Commander Spellbook (https://commanderspellbook.com).", redistribution: "prohibited" }, procedures });
    },
  };
}
