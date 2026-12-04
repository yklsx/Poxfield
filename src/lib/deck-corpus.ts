import fs from "node:fs";
import path from "node:path";
import { normalizeName, parseDeckText, type ParsedImport } from "@/lib/deck";

export type DeckCorpusSplit = "development" | "calibration" | "holdout";
export type DeckCorpusOriginKind =
  | "official-precon"
  | "community-submitted"
  | "tournament"
  | "derived-mutation";

export type DeckCorpusEntry = {
  id: string;
  name: string;
  format: "commander";
  deckFile: string;
  visibility: "public" | "private";
  split: DeckCorpusSplit;
  tags: string[];
  origin: {
    kind: DeckCorpusOriginKind;
    provider: string;
    sourceUrl: string;
    retrievedAt: string;
    dataVersion: string;
    license: string;
    parentEntryId?: string;
  };
  expected: {
    commanderCount: number;
    commanderNames?: string[];
    totalCardCount: number;
    unresolvedCardCount: number;
  };
};

export type DeckCorpusManifest = {
  schemaVersion: "1.0.0";
  corpusVersion: string;
  generatedAt: string;
  acceptancePolicy: {
    minimumEntries: number;
    requiredSplits: DeckCorpusSplit[];
  };
  entries: DeckCorpusEntry[];
};

export type LoadedDeckCorpusEntry = DeckCorpusEntry & {
  text: string;
  parsed: ParsedImport;
  cardCount: number;
};

export type DeckCorpus = Omit<DeckCorpusManifest, "entries"> & {
  root: string;
  entries: LoadedDeckCorpusEntry[];
};

export type DeckCorpusSummary = {
  total: number;
  real: number;
  derived: number;
  private: number;
  development: number;
  calibration: number;
  holdout: number;
  gateStatus: "ready";
};

export const DECK_CORPUS_TARGETS = {
  communitySubmitted: 12,
  tournament: 8,
} as const;

export type DeckCorpusEvidence = {
  schemaVersion: "1.0.0" | "1.1.0";
  cardDataVersion?: string;
  corpusVersion: string;
  verifiedAt: string;
  status: "passed";
  total: number;
  passed: number;
  oracleTagDataVersion: string;
  totalTaggingCount: number;
  privateAggregate: {
    deckCount: number;
    passed: number;
    taggedCardCount: number;
    untaggedCardCount: number;
    directOracleTaggingCount: number;
  };
  entries: Array<Record<string, unknown> & { id: string }>;
};

export class DeckCorpusError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly entryId?: string
  ) {
    super(message);
    this.name = "DeckCorpusError";
  }
}

function fail(code: string, message: string, entryId?: string): never {
  throw new DeckCorpusError(code, message, entryId);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireString(record: Record<string, unknown>, key: string, context: string): string {
  const value = record[key];
  if (typeof value !== "string" || value.trim() === "") {
    fail("INVALID_MANIFEST", `${context}.${key} must be a non-empty string`);
  }
  return value;
}

function requirePositiveInteger(
  record: Record<string, unknown>,
  key: string,
  context: string,
  allowZero = false
): number {
  const value = record[key];
  if (!Number.isInteger(value) || (value as number) < (allowZero ? 0 : 1)) {
    fail("INVALID_MANIFEST", `${context}.${key} must be ${allowZero ? "a non-negative" : "a positive"} integer`);
  }
  return value as number;
}

const SPLITS: DeckCorpusSplit[] = ["development", "calibration", "holdout"];
const ORIGIN_KINDS: DeckCorpusOriginKind[] = [
  "official-precon",
  "community-submitted",
  "tournament",
  "derived-mutation",
];

function parseEntry(input: unknown, index: number): DeckCorpusEntry {
  const context = `entries[${index}]`;
  if (!isRecord(input)) fail("INVALID_MANIFEST", `${context} must be an object`);

  const id = requireString(input, "id", context);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
    fail("INVALID_MANIFEST", `${context}.id must be a lowercase kebab-case identifier`, id);
  }
  const format = requireString(input, "format", context);
  if (format !== "commander") fail("INVALID_MANIFEST", `${context}.format must be commander`, id);

  const deckFile = requireString(input, "deckFile", context);
  const forwardPath = deckFile.replaceAll("\\", "/");
  const normalizedPath = path.posix.normalize(forwardPath);
  if (
    path.isAbsolute(deckFile) ||
    normalizedPath === ".." ||
    normalizedPath.startsWith("../") ||
    normalizedPath !== forwardPath
  ) {
    fail("INVALID_DECK_PATH", `${context}.deckFile must stay inside the corpus directory`, id);
  }

  const split = requireString(input, "split", context) as DeckCorpusSplit;
  if (!SPLITS.includes(split)) fail("INVALID_MANIFEST", `${context}.split is unsupported`, id);
  if (!Array.isArray(input.tags) || input.tags.some((tag) => typeof tag !== "string" || tag === "")) {
    fail("INVALID_MANIFEST", `${context}.tags must be an array of non-empty strings`, id);
  }

  if (!isRecord(input.origin)) fail("INVALID_MANIFEST", `${context}.origin must be an object`, id);
  const kind = requireString(input.origin, "kind", `${context}.origin`) as DeckCorpusOriginKind;
  if (!ORIGIN_KINDS.includes(kind)) fail("INVALID_MANIFEST", `${context}.origin.kind is unsupported`, id);
  const visibilityInput = input.visibility;
  if (kind !== "official-precon" && visibilityInput === undefined) {
    fail("MISSING_VISIBILITY", `${context}.visibility is required for non-official decks`, id);
  }
  if (visibilityInput !== undefined && visibilityInput !== "public" && visibilityInput !== "private") {
    fail("INVALID_MANIFEST", `${context}.visibility must be public or private`, id);
  }
  const visibility = visibilityInput === undefined ? "public" : visibilityInput;
  const parentEntryId = input.origin.parentEntryId;
  if (kind === "derived-mutation" && (typeof parentEntryId !== "string" || parentEntryId === "")) {
    fail("INVALID_MANIFEST", `${context}.origin.parentEntryId is required for a derived mutation`, id);
  }

  if (!isRecord(input.expected)) fail("INVALID_MANIFEST", `${context}.expected must be an object`, id);
  const commanderCount = requirePositiveInteger(input.expected, "commanderCount", `${context}.expected`);
  const commanderNamesInput = input.expected.commanderNames;
  if (commanderNamesInput !== undefined && (
    !Array.isArray(commanderNamesInput)
    || commanderNamesInput.length !== commanderCount
    || commanderNamesInput.some((name) => typeof name !== "string" || name.trim() === "")
  )) {
    fail(
      "INVALID_MANIFEST",
      `${context}.expected.commanderNames must contain exactly ${commanderCount} non-empty name(s)`,
      id
    );
  }
  if (commanderCount > 1 && commanderNamesInput === undefined) {
    fail(
      "INVALID_MANIFEST",
      `${context}.expected.commanderNames is required for a multi-commander deck`,
      id
    );
  }

  return {
    id,
    name: requireString(input, "name", context),
    format: "commander",
    deckFile,
    visibility,
    split,
    tags: [...input.tags] as string[],
    origin: {
      kind,
      provider: requireString(input.origin, "provider", `${context}.origin`),
      sourceUrl: requireString(input.origin, "sourceUrl", `${context}.origin`),
      retrievedAt: requireString(input.origin, "retrievedAt", `${context}.origin`),
      dataVersion: requireString(input.origin, "dataVersion", `${context}.origin`),
      license: requireString(input.origin, "license", `${context}.origin`),
      ...(typeof parentEntryId === "string" ? { parentEntryId } : {}),
    },
    expected: {
      commanderCount,
      ...(commanderNamesInput === undefined
        ? {}
        : { commanderNames: [...commanderNamesInput] as string[] }),
      totalCardCount: requirePositiveInteger(input.expected, "totalCardCount", `${context}.expected`),
      unresolvedCardCount: requirePositiveInteger(
        input.expected,
        "unresolvedCardCount",
        `${context}.expected`,
        true
      ),
    },
  };
}

export function validateDeckCorpusManifest(input: unknown): DeckCorpusManifest {
  if (!isRecord(input)) fail("INVALID_MANIFEST", "manifest must be an object");
  if (input.schemaVersion !== "1.0.0") {
    fail("UNSUPPORTED_SCHEMA_VERSION", "manifest.schemaVersion must be 1.0.0");
  }
  if (!isRecord(input.acceptancePolicy)) {
    fail("INVALID_MANIFEST", "manifest.acceptancePolicy must be an object");
  }
  if (!Array.isArray(input.acceptancePolicy.requiredSplits)) {
    fail("INVALID_MANIFEST", "manifest.acceptancePolicy.requiredSplits must be an array");
  }

  const requiredSplits = input.acceptancePolicy.requiredSplits.map((split) => {
    if (typeof split !== "string" || !SPLITS.includes(split as DeckCorpusSplit)) {
      fail("INVALID_MANIFEST", `Unsupported required split: ${String(split)}`);
    }
    return split as DeckCorpusSplit;
  });
  const entries = Array.isArray(input.entries)
    ? input.entries.map((entry, index) => parseEntry(entry, index))
    : fail("INVALID_MANIFEST", "manifest.entries must be an array");
  const minimumEntries = requirePositiveInteger(
    input.acceptancePolicy,
    "minimumEntries",
    "manifest.acceptancePolicy"
  );
  if (entries.length < minimumEntries) {
    fail("INSUFFICIENT_CORPUS_SIZE", `Corpus requires at least ${minimumEntries} entries`);
  }

  const ids = new Set<string>();
  for (const entry of entries) {
    if (ids.has(entry.id)) fail("DUPLICATE_ENTRY_ID", `Duplicate corpus entry id: ${entry.id}`, entry.id);
    ids.add(entry.id);
  }
  for (const split of requiredSplits) {
    if (!entries.some((entry) => entry.split === split)) {
      fail("MISSING_REQUIRED_SPLIT", `Corpus has no entry in required split: ${split}`);
    }
  }
  for (const entry of entries) {
    if (entry.origin.kind === "derived-mutation" && !ids.has(entry.origin.parentEntryId!)) {
      fail("UNKNOWN_PARENT_ENTRY", `Unknown parent entry: ${entry.origin.parentEntryId}`, entry.id);
    }
  }

  return {
    schemaVersion: "1.0.0",
    corpusVersion: requireString(input, "corpusVersion", "manifest"),
    generatedAt: requireString(input, "generatedAt", "manifest"),
    acceptancePolicy: { minimumEntries, requiredSplits },
    entries,
  };
}

export function loadDeckCorpus(root: string): DeckCorpus {
  const resolvedRoot = path.resolve(root);
  const manifestPath = path.join(resolvedRoot, "manifest.json");
  let rawManifest: unknown;
  try {
    rawManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (error) {
    fail("MANIFEST_READ_FAILED", `Unable to read ${manifestPath}: ${(error as Error).message}`);
  }
  const manifest = validateDeckCorpusManifest(rawManifest);
  const entries = manifest.entries.map((entry): LoadedDeckCorpusEntry => {
    const deckPath = path.resolve(resolvedRoot, entry.deckFile);
    if (!deckPath.startsWith(`${resolvedRoot}${path.sep}`)) {
      fail("INVALID_DECK_PATH", `Deck file escapes corpus root: ${entry.deckFile}`, entry.id);
    }
    let text: string;
    try {
      text = fs.readFileSync(deckPath, "utf8");
    } catch (error) {
      fail("DECK_FILE_READ_FAILED", `Unable to read ${entry.deckFile}: ${(error as Error).message}`, entry.id);
    }
    const parsed = parseDeckText(text);
    if (parsed.unparsed.length > 0) {
      fail(
        "UNPARSED_DECK_LINES",
        `Deck contains ${parsed.unparsed.length} unparsed line(s): ${parsed.unparsed.join(" | ")}`,
        entry.id
      );
    }
    const commanderCount = parsed.commanders.reduce((total, card) => total + card.quantity, 0);
    if (commanderCount !== entry.expected.commanderCount) {
      fail(
        "COMMANDER_COUNT_MISMATCH",
        `Expected ${entry.expected.commanderCount} commander(s), received ${commanderCount}`,
        entry.id
      );
    }
    if (entry.expected.commanderNames) {
      const actualNames = parsed.commanders
        .flatMap((card) => Array.from({ length: card.quantity }, () => normalizeName(card.name)))
        .sort();
      const expectedNames = entry.expected.commanderNames.map(normalizeName).sort();
      if (
        actualNames.length !== expectedNames.length
        || actualNames.some((name, index) => name !== expectedNames[index])
      ) {
        fail(
          "COMMANDER_IDENTITY_MISMATCH",
          `Expected commander(s) ${entry.expected.commanderNames.join(" + ")}, received ${parsed.commanders.map((card) => card.name).join(" + ")}`,
          entry.id
        );
      }
    }
    const cardCount = [...parsed.commanders, ...parsed.mainboard]
      .reduce((total, card) => total + card.quantity, 0);
    if (cardCount !== entry.expected.totalCardCount) {
      fail(
        "CARD_COUNT_MISMATCH",
        `Expected ${entry.expected.totalCardCount} cards, received ${cardCount}`,
        entry.id
      );
    }
    return { ...entry, text, parsed, cardCount };
  });

  return { ...manifest, root: resolvedRoot, entries };
}

export function summarizeDeckCorpus(corpus: DeckCorpus): DeckCorpusSummary {
  const derived = corpus.entries.filter((entry) => entry.origin.kind === "derived-mutation").length;
  return {
    total: corpus.entries.length,
    real: corpus.entries.length - derived,
    derived,
    private: corpus.entries.filter((entry) => entry.visibility === "private").length,
    development: corpus.entries.filter((entry) => entry.split === "development").length,
    calibration: corpus.entries.filter((entry) => entry.split === "calibration").length,
    holdout: corpus.entries.filter((entry) => entry.split === "holdout").length,
    gateStatus: "ready",
  };
}

export function validateDeckCorpusEvidence(corpus: DeckCorpus, input: unknown): DeckCorpusEvidence {
  if (!isRecord(input)) fail("INVALID_CORPUS_EVIDENCE", "Corpus evidence must be an object");
  if (input.schemaVersion !== "1.0.0" && input.schemaVersion !== "1.1.0") {
    fail("INVALID_CORPUS_EVIDENCE", "Unsupported Corpus evidence schemaVersion.");
  }
  if (input.corpusVersion !== corpus.corpusVersion) {
    fail(
      "STALE_CORPUS_EVIDENCE",
      `Evidence version ${String(input.corpusVersion)} does not match corpus ${corpus.corpusVersion}`
    );
  }
  if (input.status !== "passed") {
    fail("CORPUS_GATE_NOT_PASSED", `Corpus evidence status must be passed, received ${String(input.status)}`);
  }
  if (input.total !== corpus.entries.length || input.passed !== corpus.entries.length) {
    fail(
      "CORPUS_GATE_NOT_PASSED",
      `Corpus evidence must pass all ${corpus.entries.length} entries`
    );
  }
  const publicEntries = corpus.entries.filter((entry) => entry.visibility === "public");
  const privateEntries = corpus.entries.filter((entry) => entry.visibility === "private");
  if (!Array.isArray(input.entries) || input.entries.length !== publicEntries.length) {
    fail("INVALID_CORPUS_EVIDENCE", "Corpus evidence public entries do not match the manifest");
  }
  const evidenceEntries = input.entries.map((entry, index) => {
    if (!isRecord(entry) || typeof entry.id !== "string") {
      fail("INVALID_CORPUS_EVIDENCE", `Corpus evidence entries[${index}] must contain an id`);
    }
    return entry as Record<string, unknown> & { id: string };
  });
  const expectedIds = new Set(publicEntries.map((entry) => entry.id));
  if (evidenceEntries.some((entry) => !expectedIds.has(entry.id))) {
    fail("INVALID_CORPUS_EVIDENCE", "Corpus evidence contains an unknown entry id");
  }

  if (!isRecord(input.privateAggregate)) {
    fail("INVALID_CORPUS_EVIDENCE", "Corpus evidence requires an anonymous privateAggregate");
  }
  const privateAggregate = {
    deckCount: requirePositiveInteger(input.privateAggregate, "deckCount", "privateAggregate", true),
    passed: requirePositiveInteger(input.privateAggregate, "passed", "privateAggregate", true),
    taggedCardCount: requirePositiveInteger(input.privateAggregate, "taggedCardCount", "privateAggregate", true),
    untaggedCardCount: requirePositiveInteger(input.privateAggregate, "untaggedCardCount", "privateAggregate", true),
    directOracleTaggingCount: requirePositiveInteger(
      input.privateAggregate,
      "directOracleTaggingCount",
      "privateAggregate",
      true
    ),
  };
  if (privateAggregate.deckCount !== privateEntries.length || privateAggregate.passed !== privateEntries.length) {
    fail("INVALID_CORPUS_EVIDENCE", "Private Corpus aggregate does not match the manifest");
  }

  return {
    schemaVersion: input.schemaVersion,
    ...(input.schemaVersion === "1.1.0" ? {cardDataVersion: requireString(input,"cardDataVersion","evidence")} : {}),
    corpusVersion: corpus.corpusVersion,
    verifiedAt: requireString(input, "verifiedAt", "evidence"),
    status: "passed",
    total: corpus.entries.length,
    passed: corpus.entries.length,
    oracleTagDataVersion: requireString(input, "oracleTagDataVersion", "evidence"),
    totalTaggingCount: requirePositiveInteger(input, "totalTaggingCount", "evidence", true),
    privateAggregate,
    entries: evidenceEntries,
  };
}

export function loadDeckCorpusEvidence(corpus: DeckCorpus): DeckCorpusEvidence {
  const evidencePath = path.join(corpus.root, "latest-report.json");
  let input: unknown;
  try {
    input = JSON.parse(fs.readFileSync(evidencePath, "utf8"));
  } catch (error) {
    fail("CORPUS_EVIDENCE_READ_FAILED", `Unable to read ${evidencePath}: ${(error as Error).message}`);
  }
  return validateDeckCorpusEvidence(corpus, input);
}
