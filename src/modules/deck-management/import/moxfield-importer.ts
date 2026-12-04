import {
  moxfieldV2DeckSchema,
  moxfieldV3DeckSchema,
  type ImportedDeckBoard,
  type ImportedDeckEntry,
  type ImportedDeckZoneEntry,
  type MoxfieldImportResult,
  type ParsedMoxfieldEntry,
} from "@/modules/deck-management/import/moxfield-contracts";

export type MoxfieldFetcher = (
  input: string | URL | Request,
  init?: RequestInit
) => Promise<Response>;

export type MoxfieldEndpointPolicy = Readonly<{
  version: "v2" | "v3";
  endpoint: string;
  timeoutMs: number;
}>;

export const MOXFIELD_V2_ENDPOINT_POLICY: MoxfieldEndpointPolicy = Object.freeze({
  version: "v2",
  endpoint: "https://api.moxfield.com/v2/decks/",
  timeoutMs: 10_000,
});

export type MoxfieldImportErrorCode =
  | "INVALID_URL"
  | "UPSTREAM_NOT_FOUND"
  | "UPSTREAM_REJECTED"
  | "UPSTREAM_TIMEOUT"
  | "UPSTREAM_REQUEST_FAILED"
  | "INVALID_RESPONSE";

export class MoxfieldImportError extends Error {
  constructor(
    readonly code: MoxfieldImportErrorCode,
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = "MoxfieldImportError";
  }
}

function parseDeckId(input: string): string {
  let url: URL;
  try {
    url = new URL(input);
  } catch (cause) {
    throw new MoxfieldImportError("INVALID_URL", "not a valid moxfield deck URL", { cause });
  }

  if (
    url.protocol !== "https:"
    || (url.hostname !== "moxfield.com" && url.hostname !== "www.moxfield.com")
    || url.port !== ""
    || url.username !== ""
    || url.password !== ""
  ) {
    throw new MoxfieldImportError("INVALID_URL", "not a valid moxfield deck URL");
  }

  const segments = url.pathname.split("/").filter(Boolean);
  if (segments.length !== 2 || segments[0] !== "decks" || !/^[A-Za-z0-9_-]{3,128}$/.test(segments[1])) {
    throw new MoxfieldImportError(
      "INVALID_URL",
      "not a moxfield deck URL (expected moxfield.com/decks/<id>)"
    );
  }
  return segments[1];
}

function normalizeEntry(
  entry: ParsedMoxfieldEntry,
  board: ImportedDeckBoard
): ImportedDeckEntry {
  const finish = entry.finish?.toLowerCase();
  return {
    name: entry.card.name,
    quantity: entry.quantity,
    board,
    setCode: entry.card.set ?? null,
    collectorNumber: entry.card.cn ?? entry.card.collectorNumber ?? null,
    foil: entry.foil === true || finish === "foil" || finish === "etched",
    categories: [...new Set([...(entry.categories ?? []), ...(entry.tags ?? [])])],
  };
}

function appendBoard(
  target: ImportedDeckEntry[],
  board: Record<string, ParsedMoxfieldEntry> | undefined,
  zone: ImportedDeckBoard
): void {
  for (const entry of Object.values(board ?? {})) {
    target.push(normalizeEntry(entry, zone));
  }
}

function withoutBoard(entry: ImportedDeckEntry): ImportedDeckZoneEntry {
  return {
    name: entry.name,
    quantity: entry.quantity,
    setCode: entry.setCode,
    collectorNumber: entry.collectorNumber,
    foil: entry.foil,
    categories: [...entry.categories],
  };
}

export function normalizeMoxfieldPayload(
  payload: unknown,
  deckId: string,
  policy: MoxfieldEndpointPolicy
): MoxfieldImportResult {
  let name: string;
  let boards: {
    commander?: Record<string, ParsedMoxfieldEntry>;
    commanders?: Record<string, ParsedMoxfieldEntry>;
    mainboard?: Record<string, ParsedMoxfieldEntry>;
    sideboard?: Record<string, ParsedMoxfieldEntry>;
    maybeboard?: Record<string, ParsedMoxfieldEntry>;
    companion?: Record<string, ParsedMoxfieldEntry>;
    companions?: Record<string, ParsedMoxfieldEntry>;
  };
  if (policy.version === "v2") {
    const parsed = moxfieldV2DeckSchema.safeParse(payload);
    if (!parsed.success) {
      throw new MoxfieldImportError(
        "INVALID_RESPONSE",
        "moxfield returned an invalid deck payload",
        { cause: parsed.error }
      );
    }
    name = parsed.data.name;
    boards = parsed.data;
  } else {
    const parsed = moxfieldV3DeckSchema.safeParse(payload);
    if (!parsed.success) {
      throw new MoxfieldImportError(
        "INVALID_RESPONSE",
        "moxfield returned an invalid deck payload",
        { cause: parsed.error }
      );
    }
    name = parsed.data.name;
    boards = parsed.data.boards;
  }
  const entries: ImportedDeckEntry[] = [];
  appendBoard(entries, boards.commanders ?? boards.commander, "commander");
  appendBoard(entries, boards.mainboard, "mainboard");
  appendBoard(entries, boards.sideboard, "sideboard");
  appendBoard(entries, boards.maybeboard, "maybeboard");
  appendBoard(entries, boards.companions ?? boards.companion, "companion");

  const zone = (board: ImportedDeckBoard) => entries
    .filter((entry) => entry.board === board)
    .map(withoutBoard);

  return {
    name,
    source: { kind: "moxfield", deckId, endpointVersion: policy.version },
    entries,
    commanders: zone("commander"),
    mainboard: zone("mainboard"),
    sideboard: zone("sideboard"),
    maybeboard: zone("maybeboard"),
    companions: zone("companion"),
  };
}

function isTimeout(error: unknown): boolean {
  return error instanceof Error
    && (error.name === "AbortError" || error.name === "TimeoutError");
}

export async function importMoxfieldDeck(
  sourceUrl: string,
  fetcher: MoxfieldFetcher = fetch,
  endpointPolicy: MoxfieldEndpointPolicy = MOXFIELD_V2_ENDPOINT_POLICY
): Promise<MoxfieldImportResult> {
  const deckId = parseDeckId(sourceUrl);
  let response: Response;
  try {
    response = await fetcher(`${endpointPolicy.endpoint}${deckId}`, {
      headers: {
        Accept: "application/json",
        "User-Agent": "pox/0.1 (deck import; contact: dev@pox.local)",
      },
      signal: AbortSignal.timeout(endpointPolicy.timeoutMs),
    });
  } catch (cause) {
    if (isTimeout(cause)) {
      throw new MoxfieldImportError("UPSTREAM_TIMEOUT", "moxfield request timed out", { cause });
    }
    throw new MoxfieldImportError(
      "UPSTREAM_REQUEST_FAILED",
      "moxfield request failed",
      { cause }
    );
  }

  if (response.status === 404) {
    throw new MoxfieldImportError("UPSTREAM_NOT_FOUND", "deck not found on moxfield");
  }
  if (!response.ok) {
    throw new MoxfieldImportError(
      "UPSTREAM_REJECTED",
      `moxfield returned ${response.status}`
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch (cause) {
    throw new MoxfieldImportError(
      "INVALID_RESPONSE",
      "moxfield returned an invalid deck payload",
      { cause }
    );
  }
  return normalizeMoxfieldPayload(payload, deckId, endpointPolicy);
}
