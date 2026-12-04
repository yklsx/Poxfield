import { cardDatasetVersion } from "@/modules/data-foundation/scryfall-card-data";
import { getDb } from "@/lib/cards";
import { DeckCorpusError, type DeckCorpus } from "@/lib/deck-corpus";
import { computeDeckStats, type ResolvedCard } from "@/lib/deck";
import { SqliteOracleTagRepository } from "@/lib/scryfall-oracle-tags";
import type { ResolvedDeckSnapshot } from "@/lib/workflow/contracts";
import {
  FrozenClock,
  InMemoryCheckpointStore,
  InMemoryRunStore,
  compileWorkflow,
  executeWorkflow,
} from "@/lib/workflow/engine";
import type { ManaPolicy } from "@/lib/workflow/nodes/d12-mana-analysis";
import { createLocalCardRepository } from "@/lib/workflow/nodes/i02-card-resolve";
import type { OracleTagClassificationResult } from "@/lib/workflow/nodes/d11-rule-classification";
import {
  createWorkflowV1Registry,
  DETERMINISTIC_WORKFLOW_V1,
} from "@/lib/workflow/workflow-v1";

export type DeckCorpusRunEntry = {
  id: string;
  name: string;
  split: string;
  cardCount: number;
  uniqueCardCount: number;
  unresolvedCardCount: number;
  landCount: number;
  averageManaValue: number;
  minimumProbability: number;
  maximumProbability: number;
  validationPassed: boolean;
  snapshotContentHash: string;
  cardFactProfileCount: number;
  oracleTagDataVersion: string;
  oracleTagClassificationCount: number;
  taggedCardCount: number;
  untaggedCardCount: number;
  directOracleTaggingCount: number;
  workflowCheckpointCount: number;
  workflowLevels: string[][];
};

export type DeckCorpusRunReport = {
  cardDataVersion: string;
  corpusVersion: string;
  total: number;
  passed: number;
  oracleTagDataVersion: string;
  totalTaggingCount: number;
  entries: DeckCorpusRunEntry[];
};

const CORPUS_STRUCTURE_POLICY = {
  version: "corpus-commander-structure-v1",
  format: "commander" as const,
  effectiveFrom: "2026-01-01T00:00:00.000Z",
  effectiveThrough: null,
  deckSize: 100,
  maximumCommanders: 2,
  bannedOracleIds: [],
};

const CORPUS_MANA_POLICY: ManaPolicy = {
  version: "mana-policy-v1",
  model: "land-only",
};

function fail(code: string, message: string, entryId?: string): never {
  throw new DeckCorpusError(code, message, entryId);
}

function cardDataVersion(): string {
  const database = getDb();
  if (!database) fail("CARD_DATABASE_UNAVAILABLE", "The local card database is required for Corpus runs.");
  return cardDatasetVersion(database);
}

function toStatsCard(card: ResolvedDeckSnapshot["mainboard"][number]): ResolvedCard {
  return {
    name: card.name,
    quantity: card.quantity,
    cmc: card.manaValue,
    colors: card.colors,
    color_identity: card.colorIdentity,
    type_line: card.typeLine,
    mana_cost: card.manaCost,
  };
}

function assertProbability(value: number, label: string, entryId: string): void {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    fail("INVALID_PROBABILITY", `${label} must be finite and between 0 and 1, received ${value}`, entryId);
  }
}

export async function runDeckCorpus(corpus: DeckCorpus): Promise<DeckCorpusRunReport> {
  const dataVersion = cardDataVersion();
  const database = getDb();
  if (!database) fail("CARD_DATABASE_UNAVAILABLE", "The local card database is required for Corpus runs.");
  let oracleTagRepository: SqliteOracleTagRepository;
  try {
    oracleTagRepository = new SqliteOracleTagRepository(database);
  } catch (error) {
    fail(
      "ORACLE_TAG_DATA_UNAVAILABLE",
      error instanceof Error ? error.message : String(error)
    );
  }
  const registry = createWorkflowV1Registry({
    cardRepository: createLocalCardRepository(dataVersion,database),
    oracleTagRepository,
  });
  const compiled = compileWorkflow(DETERMINISTIC_WORKFLOW_V1, registry);

  const results: DeckCorpusRunEntry[] = [];
  for (const entry of corpus.entries) {
    const checkpoints = new InMemoryCheckpointStore();
    const runs = new InMemoryRunStore();
    let workflowResult;
    try {
      workflowResult = await executeWorkflow(compiled, {
        sourceInput: {
          kind: "text",
          name: entry.name,
          text: entry.text,
          ...(entry.visibility === "public" ? { reference: entry.id } : {}),
        },
        cardDataVersion: dataVersion,
        commanderPolicy: CORPUS_STRUCTURE_POLICY,
        evaluatedAt: corpus.generatedAt,
        snapshotCreatedAt: corpus.generatedAt,
        dataVersions: {
          cardData: dataVersion,
          commanderPolicy: CORPUS_STRUCTURE_POLICY.version,
        },
        cardFactExtractorVersion: "card-facts-v1",
        manaPolicy: CORPUS_MANA_POLICY,
        oracleTagDataVersion: oracleTagRepository.version,
      }, {
        clock: new FrozenClock(corpus.generatedAt),
        checkpoints,
        runs,
        dependencyVersions: {
          cardData: dataVersion,
          commanderPolicy: CORPUS_STRUCTURE_POLICY.version,
          manaPolicy: CORPUS_MANA_POLICY.version,
          oracleTags: oracleTagRepository.version,
        },
      }, {
        runMetadata: { mode: "full", sourceKind: "text" },
      });
    } catch (error) {
      fail(
        "WORKFLOW_EXECUTION_FAILED",
        error instanceof Error ? error.message : String(error),
        entry.id
      );
    }

    const persisted = await checkpoints.list(workflowResult.runId);
    const snapshot = workflowResult.values.snapshot as ResolvedDeckSnapshot;
    const mana = workflowResult.values.manaAnalysis as {
      landCount: number;
      landDrops: Array<{ probability: number }>;
      cards: Array<{ name: string; timeline: number[] }>;
    };
    const cardFacts = workflowResult.values.cardFacts as unknown[];
    const oracleTagClassifications = workflowResult.values
      .oracleTagClassifications as OracleTagClassificationResult;
    const validation = workflowResult.values.validation as { validForAnalysis: boolean };
    const stats = computeDeckStats(
      snapshot.commanders.map(toStatsCard),
      snapshot.mainboard.map(toStatsCard)
    );
    const probabilities = [
      ...mana.landDrops.map((point) => point.probability),
      ...mana.cards.flatMap((card) => card.timeline),
    ];

    if (persisted.length !== 7) {
      fail("WORKFLOW_CHECKPOINT_COUNT_MISMATCH", `Expected 7 checkpoints, received ${persisted.length}.`, entry.id);
    }
    if (mana.landCount <= 0) fail("NO_LANDS", "Mana analysis found no lands.", entry.id);
    if (stats.avgCmc === null || !Number.isFinite(stats.avgCmc)) {
      fail("INVALID_AVERAGE_MANA_VALUE", "Average mana value must be finite.", entry.id);
    }
    if (probabilities.length === 0) fail("NO_MANA_PROBABILITIES", "Mana analysis produced no probabilities.", entry.id);
    probabilities.forEach((value, index) => assertProbability(value, `probabilities[${index}]`, entry.id));
    for (const card of mana.cards) {
      for (let index = 1; index < card.timeline.length; index += 1) {
        if (card.timeline[index] < card.timeline[index - 1]) {
          fail("NON_MONOTONIC_MANA_TIMELINE", `${card.name} probability decreases at turn ${index}.`, entry.id);
        }
      }
    }

    const uniqueCardCount = entry.parsed.commanders.length + entry.parsed.mainboard.length;
    if (cardFacts.length !== uniqueCardCount) {
      fail("CARD_FACT_COUNT_MISMATCH", `D-10 produced ${cardFacts.length} profiles for ${uniqueCardCount} entries.`, entry.id);
    }
    if (oracleTagClassifications.classifications.length !== cardFacts.length) {
      fail(
        "ORACLE_TAG_CLASSIFICATION_COUNT_MISMATCH",
        `D-11 produced ${oracleTagClassifications.classifications.length} profiles for ${cardFacts.length} cards.`,
        entry.id
      );
    }

    const taggedCardCount = oracleTagClassifications.classifications
      .filter(({ tags }) => tags.length > 0).length;
    const directOracleTaggingCount = oracleTagClassifications.classifications
      .reduce((total, { tags }) => total + tags.length, 0);

    results.push({
      id: entry.id,
      name: entry.name,
      split: entry.split,
      cardCount: entry.cardCount,
      uniqueCardCount,
      unresolvedCardCount: 0,
      landCount: mana.landCount,
      averageManaValue: stats.avgCmc,
      minimumProbability: Math.min(...probabilities),
      maximumProbability: Math.max(...probabilities),
      validationPassed: validation.validForAnalysis,
      snapshotContentHash: snapshot.contentHash,
      cardFactProfileCount: cardFacts.length,
      oracleTagDataVersion: oracleTagClassifications.oracleTagDataVersion,
      oracleTagClassificationCount: oracleTagClassifications.classifications.length,
      taggedCardCount,
      untaggedCardCount: oracleTagClassifications.untaggedOracleIds.length,
      directOracleTaggingCount,
      workflowCheckpointCount: persisted.length,
      workflowLevels: compiled.levels.map((level) => [...level]),
    });
  }

  return {
    cardDataVersion: dataVersion,
    corpusVersion: corpus.corpusVersion,
    total: results.length,
    passed: results.length,
    oracleTagDataVersion: oracleTagRepository.version,
    totalTaggingCount: results.reduce(
      (total, entry) => total + entry.directOracleTaggingCount,
      0
    ),
    entries: results,
  };
}
