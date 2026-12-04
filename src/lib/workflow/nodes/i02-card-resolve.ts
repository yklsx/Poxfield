import { getDb,resolveCardNames, type Card } from "@/lib/cards";
import type Database from "better-sqlite3";
import {cardDatasetVersion,CARD_SCHEMA_VERSION} from "@/lib/scryfall-card-data";
import {
  NodeExecutionError,
  resolvedDeckDraftSchema,
  type DeckDraft,
  type NodeManifest,
  type ResolvedDeckCard,
  type ResolvedDeckDraft,
} from "@/lib/workflow/contracts";

export type CardResolution = {
  inputName: string;
  card: ResolvedDeckCard | null;
  ambiguous: boolean;
  priceUsd?: number | null;
};

export interface CardRepository {
  readonly version: string;
  resolve(names: string[]): CardResolution[];
}

export const I02_CARD_RESOLVE_MANIFEST: NodeManifest = {
  nodeId: "I-02",
  version: "1.2.0",
  kind: "deterministic",
  responsibility: "Resolve every imported card name to one versioned oracle identity.",
  inputSchema: "DeckDraft@1 + CardDataVersion",
  outputSchema: "ResolvedDeckDraft@1",
  dependencies: ["I-01"],
  cachePolicy: "normalized-name + card-data-version + node-version",
  timeoutMs: 5_000,
  failurePolicy: "abort-workflow",
  owner: "workflow",
};

function fromCard(card: Card, quantity = 1): ResolvedDeckCard {
  return {
    oracleId: card.oracle_id,
    name: card.name,
    quantity,
    manaValue: card.cmc,
    manaCost: card.mana_cost,
    colors: card.colors,
    colorIdentity: card.color_identity,
    producedMana: card.produced_mana,
    typeLine: card.type_line ?? "",
    oracleText: card.oracle_text,
    keywords: card.keywords,
    layout: card.layout,
    power: card.power,
    toughness: card.toughness,
    loyalty: card.loyalty,
    legalities: { commander: card.legal_commander ? "legal" : "not_legal" },
    faceData: card.faces.map(face=>({name:face.name,manaCost:face.mana_cost,typeLine:face.type_line,oracleText:face.oracle_text,colors:face.colors,power:face.power,toughness:face.toughness,loyalty:face.loyalty})),
  };
}

export function createLocalCardRepository(version: string,database?:Database.Database): CardRepository {
  if (!version) throw new Error("Card repository requires a data version.");
  const pinned=database??getDb();if(!pinned)throw new Error("The local card database is unavailable.");
  const schema=pinned.prepare("SELECT value FROM meta WHERE key='cards_schema_version'").pluck().get();
  if(schema!==CARD_SCHEMA_VERSION)throw new Error("I-02 1.2.0 requires the staged card schema v2; refresh and validate card data before analysis.");
  if(cardDatasetVersion(pinned)!==version)throw new Error("Requested card data version does not match the pinned database.");
  return {
    version,
    resolve(names) {
      try {
        return resolveCardNames(names,pinned).map((resolution) => ({
          inputName: resolution.inputName,
          card: resolution.card ? fromCard(resolution.card) : null,
          ambiguous: false,
          priceUsd: resolution.card?.price_usd === null || resolution.card?.price_usd === undefined
            ? null
            : Number(resolution.card.price_usd),
        }));
      } catch (error) {
        if(!(error instanceof Error)||!error.message.startsWith("Ambiguous card alias:"))throw error;
        const ambiguousName = error instanceof Error
          ? error.message.replace(/^Ambiguous card alias:\s*/i, "")
          : "unknown";
        return names.map((inputName) => ({
          inputName,
          card: null,
          ambiguous: inputName.toLowerCase() === ambiguousName.toLowerCase(),
        }));
      }
    },
  };
}

export function resolveDeckDraft(
  draft: DeckDraft,
  cardDataVersion: string,
  repository: CardRepository
): ResolvedDeckDraft {
  if (!cardDataVersion || repository.version !== cardDataVersion) {
    throw new NodeExecutionError({
      nodeId: "I-02",
      code: "CARD_DATA_VERSION_MISMATCH",
      severity: "error",
      message: "Requested card data version does not match the repository version.",
      details: { requested: cardDataVersion, available: repository.version },
    });
  }
  const entries = [...draft.commanders, ...draft.mainboard];
  const uniqueNames = [...new Set(entries.map((entry) => entry.name))];
  const resolutions = repository.resolve(uniqueNames);
  const requestedNames = new Set(uniqueNames);
  const resolutionCounts = new Map<string, number>();
  let repositoryResponseInvalid = resolutions.length !== uniqueNames.length;
  for (const resolution of resolutions) {
    resolutionCounts.set(resolution.inputName, (resolutionCounts.get(resolution.inputName) ?? 0) + 1);
    if (
      !requestedNames.has(resolution.inputName)
      || (resolution.card !== null && resolution.ambiguous)
    ) {
      repositoryResponseInvalid = true;
    }
  }
  if (
    repositoryResponseInvalid
    || uniqueNames.some((name) => resolutionCounts.get(name) !== 1)
  ) {
    throw new NodeExecutionError({
      nodeId: "I-02",
      code: "CARD_REPOSITORY_INCONSISTENT",
      severity: "error",
      message: "Card repository must return exactly one consistent resolution for every requested name.",
      details: {
        requestedNames: uniqueNames,
        returnedNames: resolutions.map((resolution) => resolution.inputName),
      },
    });
  }
  const byName = new Map(resolutions.map((resolution) => [resolution.inputName, resolution]));
  const unresolvedCardNames = uniqueNames.filter((name) => !byName.get(name)?.card && !byName.get(name)?.ambiguous);
  const ambiguousCardNames = uniqueNames.filter((name) => byName.get(name)?.ambiguous);
  if (unresolvedCardNames.length > 0 || ambiguousCardNames.length > 0) {
    throw new NodeExecutionError({
      nodeId: "I-02",
      code: ambiguousCardNames.length > 0 ? "AMBIGUOUS_CARDS" : "UNRESOLVED_CARDS",
      severity: "error",
      message: "Every analysis card must resolve to exactly one oracle identity.",
      details: { unresolvedCardNames, ambiguousCardNames },
    });
  }
  const resolveZone = (zone: DeckDraft["mainboard"]) => zone.map((entry) => ({
    ...(byName.get(entry.name)?.card as ResolvedDeckCard),
    quantity: entry.quantity,
  }));
  return resolvedDeckDraftSchema.parse({
    name: draft.name,
    commanders: resolveZone(draft.commanders),
    mainboard: resolveZone(draft.mainboard),
    unresolvedCardNames: [],
    ambiguousCardNames: [],
    source: draft.source,
  });
}
