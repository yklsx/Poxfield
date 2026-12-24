"use client";

import type { Deck, DeckEntry } from "@/lib/deck";
import { cardForEntry } from "@/modules/deck-management/card-resolution-cache";
import type { ResolutionMap } from "@/modules/deck-management/deck-cards";
import {
  commitDeckMutationWithHistory,
  computeDeckEntriesSignature,
  type AppliedCardOperation,
  type AssistantApplyReceipt,
  type DeckVersionSnapshot,
} from "@/modules/deck-management/deck-version-store";
import { computeAnalysisDeckKey } from "@/modules/deck-analysis/01-basic-analysis/analysis-deck-key";
import type { AssistantSwapQuantityItem } from "./contracts";

/**
 * Purely build the next mainboard Deck after applying exact Cut/Add quantities by oracleId.
 * Commanders, sideboard, maybeboard, and companions are preserved untouched in Assistant v1.
 */
export function applySwapOperationsToDeck(input: {
  deck: Deck;
  map: ResolutionMap;
  cuts: readonly AssistantSwapQuantityItem[];
  adds: readonly AssistantSwapQuantityItem[];
}): { nextDeck: Deck; operations: AppliedCardOperation[] } {
  const { deck, map, cuts, adds } = input;
  const remainingCutByOracle = new Map<string, number>();
  for (const cut of cuts) {
    remainingCutByOracle.set(
      cut.oracleId,
      (remainingCutByOracle.get(cut.oracleId) ?? 0) + cut.quantity,
    );
  }

  const nextMainboard: DeckEntry[] = [];
  for (const entry of deck.mainboard) {
    const resolved = cardForEntry(map, entry);
    const oid = resolved?.oracle_id;
    const toCut = oid ? (remainingCutByOracle.get(oid) ?? 0) : 0;
    if (!oid || toCut <= 0) {
      nextMainboard.push({ ...entry });
      continue;
    }
    if (entry.quantity <= toCut) {
      remainingCutByOracle.set(oid, toCut - entry.quantity);
    } else {
      nextMainboard.push({ ...entry, quantity: entry.quantity - toCut });
      remainingCutByOracle.set(oid, 0);
    }
  }

  for (const [oid, leftover] of remainingCutByOracle) {
    if (leftover > 0) {
      throw new Error(
        `Could not remove ${leftover} copy/copies of card ${oid}; mainboard changed unexpectedly.`,
      );
    }
  }

  // Merge additions into existing matching oracleId entries (for basic lands/special copy-limit cards) or append.
  for (const add of adds) {
    const existingIdx = nextMainboard.findIndex(
      (entry) => cardForEntry(map, entry)?.oracle_id === add.oracleId,
    );
    if (existingIdx >= 0) {
      nextMainboard[existingIdx] = {
        ...nextMainboard[existingIdx],
        quantity: nextMainboard[existingIdx].quantity + add.quantity,
      };
    } else {
      nextMainboard.push({
        name: add.name,
        quantity: add.quantity,
      });
    }
  }

  const operations: AppliedCardOperation[] = [
    ...cuts.map((c) => ({
      zone: "mainboard" as const,
      action: "remove" as const,
      oracleId: c.oracleId,
      name: c.name,
      quantity: c.quantity,
    })),
    ...adds.map((a) => ({
      zone: "mainboard" as const,
      action: "add" as const,
      oracleId: a.oracleId,
      name: a.name,
      quantity: a.quantity,
    })),
  ];

  return {
    nextDeck: {
      ...deck,
      mainboard: nextMainboard,
    },
    operations,
  };
}

/**
 * Execute the full atomic client apply flow:
 * 1. Flush & pause DeckAutosave so no debounced write can clobber the new version.
 * 2. Compute nextDeck and afterAnalysisDeckKey.
 * 3. Commit via CAS + idempotency key + immutable baseline/new DeckVersionSnapshot@1.
 * 4. Caller resumes DeckAutosave synchronized to savedDeck and updates React state.
 */
export async function executeAssistantApplyCommand(input: {
  deck: Deck;
  map: ResolutionMap;
  proposalSetId: string;
  baseAnalysisDeckKey: string;
  baseAnalysisRunId: string;
  cardDataVersion: string;
  commanderPolicyVersion: string;
  idempotencyKey: string;
  label: string;
  cuts: readonly AssistantSwapQuantityItem[];
  adds: readonly AssistantSwapQuantityItem[];
  flushAndPauseAutosave: () => Promise<void>;
}): Promise<{
  savedDeck: Deck;
  newVersion: DeckVersionSnapshot;
  receipt: AssistantApplyReceipt;
  reusedReceipt: boolean;
}> {
  await input.flushAndPauseAutosave();
  const expectedBaseSignature = computeDeckEntriesSignature(input.deck);
  const { nextDeck, operations } = applySwapOperationsToDeck({
    deck: input.deck,
    map: input.map,
    cuts: input.cuts,
    adds: input.adds,
  });

  // Compute afterAnalysisDeckKey deterministically from oracleId counts
  const cmdIdentities = input.deck.commanders.map((entry) => ({
    oracleId: cardForEntry(input.map, entry)!.oracle_id,
    quantity: entry.quantity,
  }));
  const mainCounts = new Map<string, number>();
  for (const entry of input.deck.mainboard) {
    const oid = cardForEntry(input.map, entry)?.oracle_id;
    if (oid) mainCounts.set(oid, (mainCounts.get(oid) ?? 0) + entry.quantity);
  }
  for (const c of input.cuts) {
    const next = (mainCounts.get(c.oracleId) ?? 0) - c.quantity;
    if (next <= 0) mainCounts.delete(c.oracleId);
    else mainCounts.set(c.oracleId, next);
  }
  for (const a of input.adds) {
    mainCounts.set(a.oracleId, (mainCounts.get(a.oracleId) ?? 0) + a.quantity);
  }
  const afterAnalysisDeckKey = computeAnalysisDeckKey({
    commanders: cmdIdentities,
    mainboard: [...mainCounts.entries()].map(([oracleId, quantity]) => ({ oracleId, quantity })),
    cardDataVersion: input.cardDataVersion,
    commanderPolicyVersion: input.commanderPolicyVersion,
  }).analysisDeckKey;

  return commitDeckMutationWithHistory({
    deckId: input.deck.id,
    expectedBaseSignature,
    baseAnalysisDeckKey: input.baseAnalysisDeckKey,
    baseAnalysisRunId: input.baseAnalysisRunId,
    afterAnalysisDeckKey,
    cardDataVersion: input.cardDataVersion,
    commanderPolicyVersion: input.commanderPolicyVersion,
    proposalSetId: input.proposalSetId,
    idempotencyKey: input.idempotencyKey,
    label: input.label,
    appliedOperations: operations,
    nextDeck,
  });
}
