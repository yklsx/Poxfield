import type Database from "better-sqlite3";
import { getDb, resolveCardNames, type Card } from "@/lib/cards";
import { CARD_SCHEMA_VERSION, cardDatasetVersion } from "@/modules/data-foundation/scryfall-card-data";
import {
  computeAnalysisDeckKey,
  DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
  DEFAULT_ANALYSIS_COMMANDER_POLICY_VERSION,
  type AnalysisDeckKeyResult,
} from "./analysis-deck-key";

export type DeckNameQuantityEntry = {
  name: string;
  quantity: number;
};

export type ResolvedZoneEntry = {
  inputName: string;
  quantity: number;
  card: Card;
};

export type ServerAnalysisDeckResolution = AnalysisDeckKeyResult & {
  resolvedCommanders: ResolvedZoneEntry[];
  resolvedMainboard: ResolvedZoneEntry[];
  canonicalDeckText: string;
};

export class AnalysisDeckResolutionError extends Error {
  constructor(
    public readonly code:
      | "CARD_DATABASE_UNAVAILABLE"
      | "CARD_SCHEMA_UNSUPPORTED"
      | "UNRESOLVED_CARDS"
      | "AMBIGUOUS_CARDS"
      | "EMPTY_DECK",
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AnalysisDeckResolutionError";
  }
}

function buildCanonicalDeckText(
  commanders: readonly ResolvedZoneEntry[],
  mainboard: readonly ResolvedZoneEntry[],
): string {
  const aggregate = (rows: readonly ResolvedZoneEntry[]) => {
    const byOracle = new Map<string, { name: string; quantity: number }>();
    for (const row of rows) {
      const prev = byOracle.get(row.card.oracle_id);
      byOracle.set(row.card.oracle_id, {
        name: row.card.name,
        quantity: (prev?.quantity ?? 0) + row.quantity,
      });
    }
    return [...byOracle.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([, item]) => `${item.quantity} ${item.name}`);
  };
  const cmdLines = aggregate(commanders);
  const mainLines = aggregate(mainboard);
  return ["Commander", ...cmdLines, "", "Deck", ...mainLines].join("\n");
}

/**
 * Resolve raw workbench deck entries (including Universes Beyond flavor names like
 * "Chun-Li, Countless Kicks" and localized aliases) against the pinned local card DB
 * and compute the authoritative canonical analysisDeckKey.
 */
export function resolveAndComputeAnalysisDeckKey(
  input: {
    commanders: readonly DeckNameQuantityEntry[];
    mainboard: readonly DeckNameQuantityEntry[];
    commanderPolicyVersion?: string;
    bracketPolicyVersion?: string;
  },
  database?: Database.Database,
): ServerAnalysisDeckResolution {
  const db = database ?? getDb();
  if (!db) {
    throw new AnalysisDeckResolutionError(
      "CARD_DATABASE_UNAVAILABLE",
      "The local card database is unavailable.",
    );
  }
  const schemaRow = db
    .prepare("SELECT value FROM meta WHERE key = 'cards_schema_version'")
    .get() as { value?: string } | undefined;
  if (schemaRow?.value !== CARD_SCHEMA_VERSION) {
    throw new AnalysisDeckResolutionError(
      "CARD_SCHEMA_UNSUPPORTED",
      "The local card database requires schema v2 before running analysis.",
    );
  }
  const allEntries = [...input.commanders, ...input.mainboard];
  if (allEntries.length === 0) {
    throw new AnalysisDeckResolutionError(
      "EMPTY_DECK",
      "Add commanders and mainboard cards before running analysis.",
    );
  }
  const uniqueNames = [...new Set(allEntries.map((entry) => entry.name.trim()).filter(Boolean))];
  let resolutions;
  try {
    resolutions = resolveCardNames(uniqueNames, db);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Ambiguous card alias:")) {
      throw new AnalysisDeckResolutionError("AMBIGUOUS_CARDS", error.message, {
        ambiguousName: error.message.replace(/^Ambiguous card alias:\s*/i, ""),
      });
    }
    throw error;
  }
  const byName = new Map(resolutions.map((row) => [row.inputName, row.card]));
  const unresolved = uniqueNames.filter((name) => !byName.get(name));
  if (unresolved.length > 0) {
    throw new AnalysisDeckResolutionError(
      "UNRESOLVED_CARDS",
      `Unresolved card name(s): ${unresolved.slice(0, 5).join(", ")}${unresolved.length > 5 ? "…" : ""}.`,
      { unresolvedNames: unresolved },
    );
  }

  const resolveZone = (entries: readonly DeckNameQuantityEntry[]): ResolvedZoneEntry[] =>
    entries.map((entry) => ({
      inputName: entry.name,
      quantity: entry.quantity,
      card: byName.get(entry.name.trim())!,
    }));

  const resolvedCommanders = resolveZone(input.commanders);
  const resolvedMainboard = resolveZone(input.mainboard);
  const cardDataVersion = cardDatasetVersion(db);
  const keyResult = computeAnalysisDeckKey({
    commanders: resolvedCommanders.map((row) => ({
      oracleId: row.card.oracle_id,
      quantity: row.quantity,
    })),
    mainboard: resolvedMainboard.map((row) => ({
      oracleId: row.card.oracle_id,
      quantity: row.quantity,
    })),
    cardDataVersion,
    commanderPolicyVersion:
      input.commanderPolicyVersion ?? DEFAULT_ANALYSIS_COMMANDER_POLICY_VERSION,
    bracketPolicyVersion: input.bracketPolicyVersion ?? DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
  });

  return {
    ...keyResult,
    resolvedCommanders,
    resolvedMainboard,
    canonicalDeckText: buildCanonicalDeckText(resolvedCommanders, resolvedMainboard),
  };
}
