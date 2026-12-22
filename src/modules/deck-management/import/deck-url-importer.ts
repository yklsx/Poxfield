import { createHash } from "node:crypto";
import { z } from "zod";
import {
  deckUrlImportSchema,
  type DeckUrlImport,
} from "@/modules/deck-management/import/deck-import-contracts";
import {
  parseDeckLink,
  DECK_SOURCE_ACCESS,
  DECK_SOURCE_POLICY_VERSION,
  type DeckLink,
} from "@/modules/deck-management/import/deck-link";
import {
  emptyImportZones,
  importZone,
  parseDeckInput,
  type ImportZones,
} from "@/modules/deck-management/import/deck-input";
import {
  normalizeMoxfieldPayload,
  MOXFIELD_V2_ENDPOINT_POLICY,
} from "@/modules/deck-management/import/moxfield-importer";
export class DeckUrlImportError extends Error {
  constructor(
    readonly code:
      | "INVALID_URL"
      | "EXPORT_REQUIRED"
      | "SOURCE_BLOCKED"
      | "NOT_FOUND"
      | "SOURCE_TIMEOUT"
      | "SOURCE_UNAVAILABLE"
      | "INVALID_RESPONSE",
    message: string,
  ) {
    super(message);
    this.name = "DeckUrlImportError";
  }
}
const archidektSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().min(1),
  private: z.boolean().optional(),
  intentionallySkippedCardData: z.boolean().optional(),
  customCards: z.array(z.unknown()).optional(),
  categories: z.array(z.object({ name: z.string().min(1), includedInDeck: z.boolean() })),
  cards: z
    .array(
      z.object({
        quantity: z.number().int().positive().max(999),
        modifier: z.string(),
        categories: z.array(z.string()),
        card: z.object({
          collectorNumber: z.string().nullish(),
          edition: z.object({ editioncode: z.string().min(1) }),
          oracleCard: z.object({ name: z.string().min(1) }),
        }),
      }),
    )
    .min(1)
    .max(2000),
});
function archidektPayload(
  input: unknown,
  link: DeckLink,
): {
  name: string;
  zones: ImportZones;
} {
  const data = archidektSchema.parse(input);
  if (
    String(data.id) !== link.deckId ||
    data.private ||
    data.intentionallySkippedCardData ||
    data.customCards?.length
  )
    throw new Error("The source returned a different, private, partial or custom-card deck.");
  const definitions = new Map(data.categories.map((category) => [category.name, category])),
    zones = emptyImportZones();
  for (const row of data.cards) {
    if (row.categories.some((category) => !definitions.has(category)))
      throw new Error("The source omitted category metadata.");
    const marked = [...new Set(row.categories.map(importZone).filter(Boolean))];
    if (marked.length > 1) throw new Error("The source card has conflicting deck sections.");
    const zone =
      marked[0] ??
      (row.categories.some((name) => !definitions.get(name)!.includedInDeck)
        ? "maybeboard"
        : "mainboard");
    if (!["Normal", "Foil", "Etched"].includes(row.modifier))
      throw new Error(`Unsupported Archidekt finish: ${row.modifier}.`);
    zones[zone].push({
      name: row.card.oracleCard.name,
      quantity: row.quantity,
      setCode: row.card.edition.editioncode.toLowerCase(),
      collectorNumber: row.card.collectorNumber ?? undefined,
      foil: row.modifier !== "Normal",
      categories: row.categories,
    });
  }
  return { name: data.name, zones };
}
async function readBody(response: Response): Promise<{
  text: string;
  hash: string;
}> {
  const maximum = 6000000;
  if (Number(response.headers.get("content-length")) > maximum)
    throw new Error("Source export exceeds 6 MB.");
  if (!response.body) throw new Error("Source export is empty.");
  const reader = response.body.getReader(),
    hash = createHash("sha256"),
    parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.byteLength;
      if (size > maximum) throw new Error("Source export exceeds 6 MB.");
      hash.update(item.value);
      parts.push(item.value);
    }
  } catch (cause) {
    await reader.cancel();
    throw cause;
  } finally {
    reader.releaseLock();
  }
  return {
    text: new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts)),
    hash: hash.digest("hex"),
  };
}
export async function importDeckUrl(
  url: string,
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<DeckUrlImport> {
  let link: DeckLink;
  try {
    link = parseDeckLink(url);
  } catch (cause) {
    throw new DeckUrlImportError(
      "INVALID_URL",
      cause instanceof Error ? cause.message : "Invalid deck URL.",
    );
  }
  if (DECK_SOURCE_ACCESS[link.provider].mode !== "direct")
    throw new DeckUrlImportError("EXPORT_REQUIRED", DECK_SOURCE_ACCESS[link.provider].message);
  const deadline = AbortSignal.timeout(15000);
  let response: Response,
    raw: {
      text: string;
      hash: string;
    };
  try {
    response = await fetcher(link.endpoint, {
      headers: {
        Accept: "application/json,text/plain",
        "User-Agent": "pox/0.1 (user-requested single-deck import)",
      },
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    });
    if (response.status === 404 || response.status === 410)
      throw new DeckUrlImportError(
        "NOT_FOUND",
        "This deck was not found or is private. Check its sharing settings or import an exported file.",
      );
    if ([401, 403, 429].includes(response.status))
      throw new DeckUrlImportError(
        "SOURCE_BLOCKED",
        `${link.provider} restricted this request (${response.status}). Open the source deck, export it, then use Paste text or Upload file.`,
      );
    if (!response.ok)
      throw new DeckUrlImportError(
        "SOURCE_UNAVAILABLE",
        `${link.provider} returned ${response.status}. The import stopped; you can explicitly try again later.`,
      );
    raw = await readBody(response);
  } catch (cause) {
    if (cause instanceof DeckUrlImportError) throw cause;
    if (cause instanceof Error && ["TimeoutError", "AbortError"].includes(cause.name))
      throw new DeckUrlImportError(
        "SOURCE_TIMEOUT",
        "The source request timed out. You can explicitly load the link again or import an exported file.",
      );
    throw new DeckUrlImportError(
      "SOURCE_UNAVAILABLE",
      cause instanceof Error
        ? `Could not read the source: ${cause.message}. No other source was used.`
        : "Could not read the source.",
    );
  }
  try {
    if (/^\s*(?:<!doctype\s+html|<html|<head|<script)/i.test(raw.text))
      throw new Error("The source returned a web page instead of a deck export.");
    let name: string,
      zones: ImportZones,
      warnings: string[] = [];
    if (link.provider === "archidekt")
      ({ name, zones } = archidektPayload(JSON.parse(raw.text), link));
    else if (link.provider === "moxfield") {
      const imported = normalizeMoxfieldPayload(
        JSON.parse(raw.text),
        link.deckId,
        MOXFIELD_V2_ENDPOINT_POLICY,
      );
      name = imported.name;
      zones = {
        commanders: imported.commanders,
        mainboard: imported.mainboard,
        sideboard: imported.sideboard,
        maybeboard: imported.maybeboard,
        companions: imported.companions,
      };
    } else {
      const parsed = parseDeckInput(raw.text, {
        format: link.provider === "mtggoldfish" ? "mtgo" : "text",
      });
      if (parsed.issues.length)
        throw new Error(
          parsed.issues.map((issue) => `Line ${issue.line}: ${issue.reason}`).join(" "),
        );
      name = parsed.name ?? `${link.provider} deck ${link.deckId}`;
      zones = parsed.zones;
      warnings = parsed.warnings;
    }
    const entries = Object.values(zones).flat();
    if (!entries.length || entries.length > 2000)
      throw new Error("The export must contain 1–2,000 card entries.");
    if (!zones.commanders.length)
      warnings.push("No commander was marked. Choose your commander in the deck editor.");
    return deckUrlImportSchema.parse({
      schemaVersion: "DeckUrlImport@1",
      sourcePolicyVersion: DECK_SOURCE_POLICY_VERSION,
      name,
      provider: link.provider,
      url: link.url,
      fetchedAt: new Date().toISOString(),
      contentHash: raw.hash,
      zones,
      warnings: [...new Set(warnings)],
    });
  } catch (cause) {
    throw new DeckUrlImportError(
      "INVALID_RESPONSE",
      `The source export could not be imported: ${cause instanceof Error ? cause.message : "invalid data"}`,
    );
  }
}
