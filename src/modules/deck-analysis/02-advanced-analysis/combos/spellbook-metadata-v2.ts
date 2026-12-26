import { createHash } from "node:crypto";
import { z } from "zod";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import { captureComboSourceProcedure } from "@/lib/analysis-v2/combo-source-procedure";
import {
  d13DeckIdentitySchema,
  externalComboProcedureSnapshotSchema,
  freezeComboProcedureSnapshot,
} from "@/lib/analysis-v2/combo-retrieval-v2";

type ExternalComboProcedureSnapshot = z.infer<typeof externalComboProcedureSnapshotSchema>;
import {
  SPELLBOOK_PROCEDURE_HTTP_CONTRACT,
  SpellbookProcedureHttpError,
} from "@/lib/analysis-v2/spellbook-procedure-http";
import {
  spellbookBracketTagSchema,
  spellbookFeatureStatusSchema,
  type SpellbookBracketTag,
  type SpellbookFeatureStatus,
} from "./combo-feature-scoring";

export const SPELLBOOK_METADATA_CAPTURE_CONTRACT = {
  version: "spellbook-metadata-http@2",
  apiContractVersion: SPELLBOOK_PROCEDURE_HTTP_CONTRACT.apiContractVersion,
  apiSchemaSha256: SPELLBOOK_PROCEDURE_HTTP_CONTRACT.apiSchemaSha256,
  endpoint: SPELLBOOK_PROCEDURE_HTTP_CONTRACT.endpoint,
} as const;

const sha = z.string().regex(/^[a-f0-9]{64}$/);

export const spellbookVariantFeatureMetaSchema = z.strictObject({
  id: z.number().int().positive().nullable(),
  name: z.string().min(1),
  status: spellbookFeatureStatusSchema.nullable(),
  uncountable: z.boolean(),
  quantity: z.number().int().positive(),
});
export type SpellbookVariantFeatureMeta = z.infer<typeof spellbookVariantFeatureMetaSchema>;

export const spellbookVariantMetadataRecordSchema = z.strictObject({
  sourceRecordId: z.string().min(1),
  bracketTag: spellbookBracketTagSchema.nullable(),
  manaValueNeeded: z.number().int().nonnegative().nullable(),
  producesFeatures: z.array(spellbookVariantFeatureMetaSchema),
});
export type SpellbookVariantMetadataRecord = z.infer<typeof spellbookVariantMetadataRecordSchema>;

export const spellbookVariantMetadataSnapshotSchema = z.strictObject({
  schemaVersion: z.literal("SpellbookVariantMetadataSnapshot@1"),
  captureContractVersion: z.literal(SPELLBOOK_METADATA_CAPTURE_CONTRACT.version),
  sourceDeckSnapshotHash: sha,
  sourceResponseHash: sha,
  capturedAt: z.string().min(1),
  recordsBySourceId: z.record(z.string().min(1), spellbookVariantMetadataRecordSchema),
  contentHash: sha,
});
export type SpellbookVariantMetadataSnapshot = z.infer<
  typeof spellbookVariantMetadataSnapshotSchema
>;

const configurationSchema = z
  .object({
    apiContractVersion: z.literal(SPELLBOOK_PROCEDURE_HTTP_CONTRACT.apiContractVersion),
    apiSchemaSha256: z.literal(SPELLBOOK_PROCEDURE_HTTP_CONTRACT.apiSchemaSha256),
    userAgent: z.string().min(1).max(256),
    timeoutMs: z.number().int().min(1).max(120_000),
    maximumResponseBytes: z.number().int().min(1024).max(16_777_216),
    maximumIncludedRecords: z.number().int().min(1).max(512),
    maximumPages: z.number().int().min(1).max(16).optional(),
  })
  .strict();

const variantsSchema = z.array(z.record(z.string(), z.unknown()));
const responseSchema = z
  .object({
    count: z.number().int().nonnegative().nullable(),
    next: z.string().url().nullable(),
    previous: z.string().url().nullable(),
    results: z
      .object({
        identity: z.string(),
        included: variantsSchema,
        includedByChangingCommanders: variantsSchema,
        almostIncluded: variantsSchema,
        almostIncludedByAddingColors: variantsSchema,
        almostIncludedByChangingCommanders: variantsSchema,
        almostIncludedByAddingColorsAndChangingCommanders: variantsSchema,
      })
      .passthrough(),
  })
  .passthrough();

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

async function boundedBytes(response: Response, budget: number): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  if (!reader)
    throw new SpellbookProcedureHttpError(
      "SOURCE_BODY_MISSING",
      "Source response body is missing.",
    );
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.byteLength;
      if (size > budget) {
        await reader.cancel();
        throw new SpellbookProcedureHttpError(
          "SOURCE_BYTE_BUDGET",
          "Source response exceeds the declared byte budget.",
        );
      }
      chunks.push(item.value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

const VALID_BRACKET_TAGS = new Set<string>(["R", "S", "P", "O", "C", "E", "B"]);
const VALID_FEATURE_STATUSES = new Set<string>(["HU", "PU", "H", "C", "S"]);

export function extractSpellbookVariantMetadataRecord(
  rawVariant: Record<string, unknown>,
): SpellbookVariantMetadataRecord {
  const rawId = rawVariant.id;
  if (typeof rawId !== "string" || rawId.trim().length === 0) {
    throw new SpellbookProcedureHttpError(
      "SOURCE_CONTRACT_INVALID",
      "Commander Spellbook variant is missing string id.",
    );
  }
  const sourceRecordId = rawId.trim();

  const rawBracketTag =
    typeof rawVariant.bracketTag === "string" ? rawVariant.bracketTag.trim().toUpperCase() : null;
  const bracketTag: SpellbookBracketTag | null =
    rawBracketTag && VALID_BRACKET_TAGS.has(rawBracketTag)
      ? (rawBracketTag as SpellbookBracketTag)
      : null;

  const rawMv = rawVariant.manaValueNeeded;
  const manaValueNeeded =
    typeof rawMv === "number" && Number.isInteger(rawMv) && rawMv >= 0 ? rawMv : null;

  const producesFeatures: SpellbookVariantFeatureMeta[] = [];
  if (Array.isArray(rawVariant.produces)) {
    for (const item of rawVariant.produces) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const feat =
        obj.feature && typeof obj.feature === "object"
          ? (obj.feature as Record<string, unknown>)
          : null;
      const name = typeof feat?.name === "string" ? feat.name.trim() : "";
      if (!name) continue;
      const id =
        typeof feat?.id === "number" && Number.isInteger(feat.id) && feat.id > 0 ? feat.id : null;
      const rawStatus = typeof feat?.status === "string" ? feat.status.trim().toUpperCase() : null;
      const status: SpellbookFeatureStatus | null =
        rawStatus && VALID_FEATURE_STATUSES.has(rawStatus)
          ? (rawStatus as SpellbookFeatureStatus)
          : null;
      const uncountable = Boolean(feat?.uncountable);
      const quantity =
        typeof obj.quantity === "number" && Number.isInteger(obj.quantity) && obj.quantity > 0
          ? obj.quantity
          : 1;
      producesFeatures.push({ id, name, status, uncountable, quantity });
    }
  }

  return spellbookVariantMetadataRecordSchema.parse({
    sourceRecordId,
    bracketTag,
    manaValueNeeded,
    producesFeatures,
  });
}

export function freezeSpellbookVariantMetadataSnapshot(params: {
  sourceDeckSnapshotHash: string;
  sourceResponseHash: string;
  capturedAt: string;
  records: readonly SpellbookVariantMetadataRecord[];
}): SpellbookVariantMetadataSnapshot {
  const sortedEntries = [...params.records]
    .sort((a, b) => a.sourceRecordId.localeCompare(b.sourceRecordId))
    .map((rec) => [rec.sourceRecordId, rec] as const);
  const recordsBySourceId = Object.fromEntries(sortedEntries);
  const body = {
    schemaVersion: "SpellbookVariantMetadataSnapshot@1" as const,
    captureContractVersion: SPELLBOOK_METADATA_CAPTURE_CONTRACT.version,
    sourceDeckSnapshotHash: params.sourceDeckSnapshotHash,
    sourceResponseHash: params.sourceResponseHash,
    capturedAt: params.capturedAt,
    recordsBySourceId,
  };
  return spellbookVariantMetadataSnapshotSchema.parse({
    ...body,
    contentHash: hash(body),
  });
}

export function validateSpellbookMetadataSnapshotIntegrity(
  raw: unknown,
  expectedDeckSnapshotHash?: string,
): SpellbookVariantMetadataSnapshot {
  const parsed = spellbookVariantMetadataSnapshotSchema.parse(raw);
  const { contentHash, ...body } = parsed;
  const recomputed = hash(body);
  if (recomputed !== contentHash) {
    throw new Error(
      `SpellbookVariantMetadataSnapshot contentHash mismatch: expected ${contentHash}, computed ${recomputed}.`,
    );
  }
  if (expectedDeckSnapshotHash && parsed.sourceDeckSnapshotHash !== expectedDeckSnapshotHash) {
    throw new Error(
      `SpellbookVariantMetadataSnapshot deck snapshot hash mismatch: expected ${expectedDeckSnapshotHash}, got ${parsed.sourceDeckSnapshotHash}.`,
    );
  }
  return parsed;
}

/**
 * Single-request Commander Spellbook HTTP capture returning BOTH the backwards-compatible
 * frozen `ExternalComboSnapshot@2` AND `SpellbookVariantMetadataSnapshot@1` (capturing official
 * `bracketTag`, `manaValueNeeded`, and `produces[].feature.{id, name, status, uncountable}` from
 * the exact same HTTP response body — zero extra network calls, zero edits to frozen `src/lib/`).
 */
export function createSpellbookV2HttpSource(
  options: z.input<typeof configurationSchema> & { fetch?: Fetcher; now?: () => Date },
) {
  const { fetch: fetcher = fetch, now = () => new Date(), ...rawConfiguration } = options;
  const configuration = configurationSchema.parse(rawConfiguration);

  return {
    sourceId: "commander-spellbook-api" as const,
    async capture(rawDeck: unknown): Promise<{
      snapshot: ExternalComboProcedureSnapshot;
      metadata: SpellbookVariantMetadataSnapshot;
    }> {
      const deck = d13DeckIdentitySchema.parse(rawDeck);
      const merged = new Map<
        string,
        { oracleId: string; name: string; quantity: number; zone: "command" | "main" }
      >();
      const names = new Map<string, string>();
      for (const card of deck.cards) {
        if (names.has(card.oracleId) && names.get(card.oracleId) !== card.name) {
          throw new SpellbookProcedureHttpError(
            "DECK_IDENTITY_CONFLICT",
            "One local Oracle identity has conflicting names.",
          );
        }
        names.set(card.oracleId, card.name);
        const key = `${card.oracleId}:${card.zone}`;
        const previous = merged.get(key);
        merged.set(key, { ...card, quantity: card.quantity + (previous?.quantity ?? 0) });
      }

      const cards = [...merged.values()].sort((a, b) => a.oracleId.localeCompare(b.oracleId));
      const entries = (zone: "command" | "main") =>
        cards
          .filter((card) => card.zone === zone)
          .map((card) => ({ card: card.name, quantity: card.quantity }));
      const requestBody = JSON.stringify({ commanders: entries("command"), main: entries("main") });

      const endpoint = new URL(SPELLBOOK_METADATA_CAPTURE_CONTRACT.endpoint);
      endpoint.searchParams.set("limit", String(configuration.maximumIncludedRecords));
      endpoint.searchParams.set("count", "true");
      const url = endpoint.toString();
      const requestHash = hash({
        schemaVersion: "SpellbookProcedureRequestIdentity@1",
        method: "POST",
        endpoint: url,
        deckSnapshotHash: deck.snapshotHash,
        bodySha256: createHash("sha256").update(requestBody).digest("hex"),
      });

      const maximumPages = configuration.maximumPages ?? 8;
      const seenUrls = new Set<string>();
      let currentUrl: string | null = url;
      let remainingByteBudget = configuration.maximumResponseBytes;

      const pageHashes: string[] = [];
      const seenIncludedIds = new Set<string>();
      const collectedIncluded: Array<{
        record: Record<string, unknown>;
        pageIndex: number;
        indexInPage: number;
        pageHash: string;
      }> = [];

      for (let pageIndex = 0; pageIndex < maximumPages && currentUrl !== null; pageIndex += 1) {
        if (seenUrls.has(currentUrl)) {
          throw new SpellbookProcedureHttpError(
            "SOURCE_CONTRACT_INVALID",
            "Commander Spellbook pagination returned a repeated page URL.",
          );
        }
        seenUrls.add(currentUrl);

        let response: Response;
        try {
          response = await fetcher(currentUrl, {
            method: "POST",
            redirect: "error",
            cache: "no-store",
            headers: {
              Accept: "application/json",
              "Content-Type": "application/json",
              "User-Agent": configuration.userAgent,
            },
            body: requestBody,
            signal: AbortSignal.timeout(configuration.timeoutMs),
          });
        } catch {
          throw new SpellbookProcedureHttpError(
            "SOURCE_UNAVAILABLE",
            "Commander Spellbook request failed; no retry or replacement source was used.",
          );
        }

        if (!response.ok) {
          throw new SpellbookProcedureHttpError(
            response.status === 429 ? "SOURCE_RATE_LIMITED" : "SOURCE_HTTP_FAILED",
            `Commander Spellbook returned HTTP ${response.status}; the attempt must stop.`,
            response.status,
          );
        }

        const bytes = await boundedBytes(response, remainingByteBudget);
        remainingByteBudget -= bytes.byteLength;
        const pageHash = createHash("sha256").update(bytes).digest("hex");
        pageHashes.push(pageHash);

        let payload: z.infer<typeof responseSchema>;
        try {
          payload = responseSchema.parse(
            JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
          );
        } catch {
          throw new SpellbookProcedureHttpError(
            "SOURCE_CONTRACT_INVALID",
            "Commander Spellbook response violates the pinned source contract.",
          );
        }

        if (pageIndex === 0 && payload.previous !== null) {
          throw new SpellbookProcedureHttpError(
            "SOURCE_PAGINATION_INCOMPLETE",
            "First Commander Spellbook page unexpectedly reported a previous page.",
          );
        }

        for (let indexInPage = 0; indexInPage < payload.results.included.length; indexInPage += 1) {
          const record = payload.results.included[indexInPage];
          const rawId = typeof record.id === "string" ? record.id.trim() : "";
          if (rawId && seenIncludedIds.has(rawId)) continue;
          if (rawId) seenIncludedIds.add(rawId);
          collectedIncluded.push({ record, pageIndex, indexInPage, pageHash });
          if (collectedIncluded.length > configuration.maximumIncludedRecords) {
            throw new SpellbookProcedureHttpError(
              "SOURCE_RECORD_BUDGET",
              "Included source records exceed the declared request budget.",
            );
          }
        }

        if (payload.next === null) {
          currentUrl = null;
          break;
        }

        let nextParsed: URL;
        try {
          nextParsed = new URL(payload.next);
        } catch {
          throw new SpellbookProcedureHttpError(
            "SOURCE_CONTRACT_INVALID",
            "Commander Spellbook pagination returned an invalid next URL.",
          );
        }
        if (nextParsed.origin !== endpoint.origin || nextParsed.pathname !== endpoint.pathname) {
          throw new SpellbookProcedureHttpError(
            "SOURCE_CONTRACT_INVALID",
            "Commander Spellbook pagination next URL leaves the pinned endpoint origin or path.",
          );
        }
        currentUrl = nextParsed.toString();
      }

      if (currentUrl !== null) {
        throw new SpellbookProcedureHttpError(
          "SOURCE_PAGINATION_INCOMPLETE",
          `Commander Spellbook pagination did not complete within the declared maximumPages budget (${maximumPages}).`,
        );
      }

      const isMultiPage = pageHashes.length > 1;
      const responseHash = isMultiPage
        ? createHash("sha256").update(pageHashes.join("\n")).digest("hex")
        : pageHashes[0];

      const capturedAt = now().toISOString();
      const procedures = collectedIncluded.map(({ record }, mergedIndex) =>
        captureComboSourceProcedure(record, {
          apiVersion: configuration.apiContractVersion,
          apiSchemaSha256: configuration.apiSchemaSha256,
          responseSha256: responseHash,
          responsePointer: `/results/included/${mergedIndex}`,
        }),
      );
      const metadataRecords = collectedIncluded.map(({ record }) =>
        extractSpellbookVariantMetadataRecord(record),
      );

      const snapshot = freezeComboProcedureSnapshot({
        sourceSnapshotVersion: `${SPELLBOOK_PROCEDURE_HTTP_CONTRACT.version}/api-contract-${configuration.apiContractVersion}`,
        sourceDeckSnapshotHash: deck.snapshotHash,
        capturedAt,
        apiSchemaSha256: configuration.apiSchemaSha256,
        sourceQuery: { endpoint: url, requestHash, responseHash },
        license: {
          kind: "public-api-terms",
          artifactPath: "config/external-data/COMMANDER_SPELLBOOK_API.md",
          attribution:
            "Combo data provided by Commander Spellbook (https://commanderspellbook.com).",
          redistribution: "prohibited",
        },
        procedures,
      });

      const metadata = freezeSpellbookVariantMetadataSnapshot({
        sourceDeckSnapshotHash: deck.snapshotHash,
        sourceResponseHash: responseHash,
        capturedAt,
        records: metadataRecords,
      });

      return { snapshot, metadata };
    },
  };
}
