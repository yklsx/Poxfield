"use client";

import { get, update } from "idb-keyval";
import { z } from "zod";
import type { Deck, DeckEntry } from "@/lib/deck";
import { getDeck, saveDeck } from "./deck-store";

const DECK_VERSIONS_KEY = "pox/deck-versions";
const APPLY_RECEIPTS_KEY = "pox/assistant-apply-receipts";

export const deckVersionSourceSchema = z.enum([
  "baseline",
  "manual",
  "assistant-apply",
  "restore",
]);
export type DeckVersionSource = z.infer<typeof deckVersionSourceSchema>;

export const appliedCardOperationSchema = z.strictObject({
  zone: z.enum(["mainboard"]),
  action: z.enum(["remove", "add"]),
  oracleId: z.string().min(1),
  name: z.string().min(1),
  quantity: z.number().int().positive(),
});
export type AppliedCardOperation = z.infer<typeof appliedCardOperationSchema>;

export const deckVersionSnapshotSchema = z.strictObject({
  schemaVersion: z.literal("DeckVersionSnapshot@1"),
  versionId: z.string().min(1),
  deckId: z.string().min(1),
  parentVersionId: z.string().min(1).nullable(),
  analysisDeckKey: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  cardDataVersion: z.string().min(1).nullable(),
  commanderPolicyVersion: z.string().min(1).nullable(),
  source: deckVersionSourceSchema,
  label: z.string().min(1),
  analysisRunId: z.string().min(1).nullable(),
  proposalSetId: z.string().min(1).nullable(),
  receiptId: z.string().min(1).nullable(),
  appliedOperations: z.array(appliedCardOperationSchema),
  deckState: z.custom<Deck>((v) => typeof v === "object" && v !== null),
  createdAt: z.string().min(1),
});
export type DeckVersionSnapshot = z.infer<typeof deckVersionSnapshotSchema>;

export const assistantApplyReceiptSchema = z.strictObject({
  schemaVersion: z.literal("AssistantApplyReceipt@1"),
  receiptId: z.string().min(1),
  idempotencyKey: z.string().min(1),
  deckId: z.string().min(1),
  proposalSetId: z.string().min(1),
  parentVersionId: z.string().min(1).nullable(),
  newVersionId: z.string().min(1),
  baseAnalysisDeckKey: z.string().regex(/^[a-f0-9]{64}$/),
  afterAnalysisDeckKey: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  appliedOperations: z.array(appliedCardOperationSchema),
  appliedAt: z.string().min(1),
  analysisStatus: z.literal("unanalyzed"),
});
export type AssistantApplyReceipt = z.infer<typeof assistantApplyReceiptSchema>;

function cloneDeck(deck: Deck): Deck {
  return JSON.parse(JSON.stringify(deck)) as Deck;
}

export function newVersionId(): string {
  return `ver-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function newReceiptId(): string {
  return `rcpt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function computeDeckEntriesSignature(deck: Pick<Deck, "commanders" | "mainboard">): string {
  const norm = (entries: readonly DeckEntry[]) =>
    entries
      .map((e) => `${e.name.trim().toLowerCase()}:${e.quantity}`)
      .sort()
      .join("|");
  return `cmd[${norm(deck.commanders)}]::main[${norm(deck.mainboard)}]`;
}

export async function listDeckVersions(deckId: string): Promise<DeckVersionSnapshot[]> {
  const map = (await get<Record<string, DeckVersionSnapshot[]>>(DECK_VERSIONS_KEY)) ?? {};
  const list = map[deckId] ?? [];
  return [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getDeckVersion(
  deckId: string,
  versionId: string,
): Promise<DeckVersionSnapshot | null> {
  const list = await listDeckVersions(deckId);
  return list.find((v) => v.versionId === versionId) ?? null;
}

export async function appendDeckVersion(
  snapshot: DeckVersionSnapshot,
): Promise<DeckVersionSnapshot> {
  const parsed = deckVersionSnapshotSchema.parse({
    ...snapshot,
    deckState: cloneDeck(snapshot.deckState),
  });
  await update<Record<string, DeckVersionSnapshot[]>>(DECK_VERSIONS_KEY, (stored = {}) => {
    const prev = stored[parsed.deckId] ?? [];
    if (prev.some((v) => v.versionId === parsed.versionId)) return stored;
    return {
      ...stored,
      [parsed.deckId]: [...prev, parsed],
    };
  });
  return parsed;
}

export async function findApplyReceipt(
  deckId: string,
  idempotencyKey: string,
): Promise<AssistantApplyReceipt | null> {
  const map = (await get<Record<string, AssistantApplyReceipt[]>>(APPLY_RECEIPTS_KEY)) ?? {};
  const list = map[deckId] ?? [];
  return list.find((r) => r.idempotencyKey === idempotencyKey) ?? null;
}

export async function saveApplyReceipt(
  receipt: AssistantApplyReceipt,
): Promise<AssistantApplyReceipt> {
  const parsed = assistantApplyReceiptSchema.parse(receipt);
  await update<Record<string, AssistantApplyReceipt[]>>(APPLY_RECEIPTS_KEY, (stored = {}) => {
    const prev = stored[parsed.deckId] ?? [];
    if (prev.some((r) => r.idempotencyKey === parsed.idempotencyKey)) return stored;
    return {
      ...stored,
      [parsed.deckId]: [...prev, parsed],
    };
  });
  return parsed;
}

export class DeckVersionConflictError extends Error {
  constructor(
    public readonly code: "DECK_NOT_FOUND" | "BASE_SNAPSHOT_STALE" | "VERSION_NOT_FOUND",
    message: string,
  ) {
    super(message);
    this.name = "DeckVersionConflictError";
  }
}

/**
 * Atomically persist a newly mutated deck version with base-deck CAS verification,
 * idempotency protection, and immutable baseline preservation so the prior version
 * can always be restored cleanly.
 */
export async function commitDeckMutationWithHistory(input: {
  deckId: string;
  expectedBaseSignature: string;
  baseAnalysisDeckKey: string;
  baseAnalysisRunId: string | null;
  afterAnalysisDeckKey: string | null;
  cardDataVersion: string;
  commanderPolicyVersion: string;
  proposalSetId: string;
  idempotencyKey: string;
  label: string;
  appliedOperations: AppliedCardOperation[];
  nextDeck: Deck;
}): Promise<{
  savedDeck: Deck;
  newVersion: DeckVersionSnapshot;
  receipt: AssistantApplyReceipt;
  reusedReceipt: boolean;
}> {
  const existingReceipt = await findApplyReceipt(input.deckId, input.idempotencyKey);
  if (existingReceipt) {
    const current = await getDeck(input.deckId);
    const ver = await getDeckVersion(input.deckId, existingReceipt.newVersionId);
    if (!current || !ver) {
      throw new DeckVersionConflictError(
        "DECK_NOT_FOUND",
        "Previously applied deck version could not be reloaded.",
      );
    }
    return {
      savedDeck: current,
      newVersion: ver,
      receipt: existingReceipt,
      reusedReceipt: true,
    };
  }

  const current = await getDeck(input.deckId);
  if (!current) {
    throw new DeckVersionConflictError("DECK_NOT_FOUND", "The deck no longer exists in local storage.");
  }
  const actualSignature = computeDeckEntriesSignature(current);
  if (actualSignature !== input.expectedBaseSignature) {
    throw new DeckVersionConflictError(
      "BASE_SNAPSHOT_STALE",
      "This deck changed after suggestions were generated. Refresh the deck state before applying changes.",
    );
  }

  const now = new Date().toISOString();
  const existingVersions = await listDeckVersions(input.deckId);
  let parentVersionId = existingVersions[0]?.versionId ?? null;

  // Ensure the pre-apply baseline is immutably preserved before writing the new version.
  const latestMatchesCurrent =
    existingVersions[0] &&
    computeDeckEntriesSignature(existingVersions[0].deckState) === actualSignature;
  if (!latestMatchesCurrent) {
    const baseline = await appendDeckVersion({
      schemaVersion: "DeckVersionSnapshot@1",
      versionId: newVersionId(),
      deckId: input.deckId,
      parentVersionId,
      analysisDeckKey: input.baseAnalysisDeckKey,
      cardDataVersion: input.cardDataVersion,
      commanderPolicyVersion: input.commanderPolicyVersion,
      source: "baseline",
      label: "Pre-assistant snapshot",
      analysisRunId: input.baseAnalysisRunId,
      proposalSetId: null,
      receiptId: null,
      appliedOperations: [],
      deckState: cloneDeck(current),
      createdAt: new Date(Date.now() - 1).toISOString(),
    });
    parentVersionId = baseline.versionId;
  }

  const savedDeck = await saveDeck({
    ...cloneDeck(input.nextDeck),
    id: input.deckId,
    createdAt: current.createdAt,
  });
  const receiptId = newReceiptId();
  const newVersionIdVal = newVersionId();

  const newVersion = await appendDeckVersion({
    schemaVersion: "DeckVersionSnapshot@1",
    versionId: newVersionIdVal,
    deckId: input.deckId,
    parentVersionId,
    analysisDeckKey: input.afterAnalysisDeckKey,
    cardDataVersion: input.cardDataVersion,
    commanderPolicyVersion: input.commanderPolicyVersion,
    source: "assistant-apply",
    label: input.label,
    analysisRunId: null,
    proposalSetId: input.proposalSetId,
    receiptId,
    appliedOperations: input.appliedOperations,
    deckState: cloneDeck(savedDeck),
    createdAt: now,
  });

  const receipt = await saveApplyReceipt({
    schemaVersion: "AssistantApplyReceipt@1",
    receiptId,
    idempotencyKey: input.idempotencyKey,
    deckId: input.deckId,
    proposalSetId: input.proposalSetId,
    parentVersionId,
    newVersionId: newVersion.versionId,
    baseAnalysisDeckKey: input.baseAnalysisDeckKey,
    afterAnalysisDeckKey: input.afterAnalysisDeckKey,
    appliedOperations: input.appliedOperations,
    appliedAt: now,
    analysisStatus: "unanalyzed",
  });

  return {
    savedDeck,
    newVersion,
    receipt,
    reusedReceipt: false,
  };
}

export async function restoreDeckVersion(input: {
  deckId: string;
  targetVersionId: string;
}): Promise<{ savedDeck: Deck; restoredVersion: DeckVersionSnapshot }> {
  const target = await getDeckVersion(input.deckId, input.targetVersionId);
  if (!target) {
    throw new DeckVersionConflictError("VERSION_NOT_FOUND", "Selected version snapshot was not found.");
  }
  const current = await getDeck(input.deckId);
  if (!current) {
    throw new DeckVersionConflictError("DECK_NOT_FOUND", "The deck no longer exists in local storage.");
  }
  const savedDeck = await saveDeck({
    ...cloneDeck(target.deckState),
    id: input.deckId,
    createdAt: current.createdAt,
  });
  const versions = await listDeckVersions(input.deckId);
  const restoredVersion = await appendDeckVersion({
    schemaVersion: "DeckVersionSnapshot@1",
    versionId: newVersionId(),
    deckId: input.deckId,
    parentVersionId: versions[0]?.versionId ?? null,
    analysisDeckKey: target.analysisDeckKey,
    cardDataVersion: target.cardDataVersion,
    commanderPolicyVersion: target.commanderPolicyVersion,
    source: "restore",
    label: `Restored: ${target.label}`,
    analysisRunId: target.analysisRunId,
    proposalSetId: null,
    receiptId: null,
    appliedOperations: [],
    deckState: cloneDeck(savedDeck),
    createdAt: new Date().toISOString(),
  });
  return { savedDeck, restoredVersion };
}
