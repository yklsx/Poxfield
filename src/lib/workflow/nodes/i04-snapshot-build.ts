import { createHash } from "node:crypto";
import {
  NodeExecutionError,
  type DeckValidationResult,
  type NodeManifest,
  type ResolvedDeckCard,
  type ResolvedDeckDraft,
  type ResolvedDeckSnapshot,
  type SnapshotCard,
} from "@/lib/workflow/contracts";

export const I04_SNAPSHOT_BUILD_MANIFEST: NodeManifest = {
  nodeId: "I-04",
  version: "1.1.0",
  kind: "deterministic",
  responsibility: "Create a canonical immutable analysis snapshot.",
  inputSchema: "SnapshotBuildInput@1",
  outputSchema: "ResolvedDeckSnapshot@1",
  dependencies: ["I-03"],
  cachePolicy: "canonical-content-hash + all-data-versions + node-version",
  timeoutMs: 1_000,
  failurePolicy: "abort-workflow",
  owner: "workflow",
};

export type SnapshotBuildInput = {
  draft: ResolvedDeckDraft;
  validation: DeckValidationResult;
  dataVersions: Record<string, string> & {
    cardData: string;
    commanderPolicy: string;
  };
  createdAt: string;
};

function throwIssue(code: string, message: string): never {
  throw new NodeExecutionError({ nodeId: "I-04", code, severity: "error", message });
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, child]) => child !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, child]) => [key, stableValue(child)])
    );
  }
  return value;
}

function stableJson(value: unknown): string {
  return JSON.stringify(stableValue(value));
}

function cloneCard(card: ResolvedDeckCard, zone: SnapshotCard["zone"]): SnapshotCard {
  return {
    oracleId: card.oracleId,
    name: card.name,
    quantity: card.quantity,
    zone,
    manaValue: card.manaValue,
    manaCost: card.manaCost,
    colors: [...card.colors].sort(),
    colorIdentity: [...card.colorIdentity].sort(),
    producedMana: [...card.producedMana].sort(),
    typeLine: card.typeLine,
    oracleText: card.oracleText,
    keywords: [...card.keywords].sort(),
    legalities: Object.fromEntries(Object.entries(card.legalities).sort(([a], [b]) => a.localeCompare(b))),
    layout: card.layout,
    power: card.power,
    toughness: card.toughness,
    loyalty: card.loyalty,
    faceData: card.faceData.map((face) => ({
      name: face.name,
      manaCost: face.manaCost,
      typeLine: face.typeLine,
      oracleText: face.oracleText,
      colors: [...face.colors].sort(),
      power: face.power,
      toughness: face.toughness,
      loyalty: face.loyalty,
    })),
  };
}

function canonicalCards(cards: ResolvedDeckCard[], zone: SnapshotCard["zone"]): SnapshotCard[] {
  const byOracleId = new Map<string, SnapshotCard>();
  for (const card of cards) {
    const cloned = cloneCard(card, zone);
    const existing = byOracleId.get(cloned.oracleId);
    if (!existing) {
      byOracleId.set(cloned.oracleId, cloned);
      continue;
    }
    const existingFacts = { ...existing, quantity: 0 };
    const clonedFacts = { ...cloned, quantity: 0 };
    if (stableJson(existingFacts) !== stableJson(clonedFacts)) {
      throwIssue("CARD_FACT_CONFLICT", `Conflicting facts found for oracle identity ${cloned.oracleId}.`);
    }
    existing.quantity += cloned.quantity;
  }
  return [...byOracleId.values()]
    .sort((left, right) => left.oracleId.localeCompare(right.oracleId) || left.name.localeCompare(right.name));
}

function assertFactsConsistentAcrossZones(commanders: SnapshotCard[], mainboard: SnapshotCard[]): void {
  const factsByOracleId = new Map<string, SnapshotCard>();
  for (const card of [...commanders, ...mainboard]) {
    const facts: SnapshotCard = { ...card, quantity: 0, zone: "main" };
    const existing = factsByOracleId.get(card.oracleId);
    if (existing && stableJson(existing) !== stableJson(facts)) {
      throwIssue("CARD_FACT_CONFLICT", `Conflicting facts found for oracle identity ${card.oracleId}.`);
    }
    factsByOracleId.set(card.oracleId, facts);
  }
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value as Record<string, unknown>).forEach(deepFreeze);
  }
  return value;
}

export function buildResolvedDeckSnapshot(input: SnapshotBuildInput): ResolvedDeckSnapshot {
  if (!input.validation.validForAnalysis || input.validation.errors.length > 0) {
    throwIssue("VALIDATION_REQUIRED", "A successful I-03 result is required before snapshot creation.");
  }
  const missingDataVersions = Object.entries(input.dataVersions)
    .filter(([, version]) => typeof version !== "string" || version.trim().length === 0)
    .map(([source]) => source);
  if (
    !input.dataVersions.cardData
    || !input.dataVersions.commanderPolicy
    || missingDataVersions.length > 0
  ) {
    throwIssue("DATA_VERSION_MISSING", "Snapshot creation requires a non-empty version for every data source.");
  }
  if (input.validation.policyVersion !== input.dataVersions.commanderPolicy) {
    throwIssue("POLICY_VERSION_MISMATCH", "Validation and snapshot policy versions do not match.");
  }
  if (!Number.isFinite(Date.parse(input.createdAt))) {
    throwIssue("CREATED_AT_INVALID", "Snapshot creation time must be an ISO-compatible timestamp.");
  }

  const commanders = canonicalCards(input.draft.commanders, "command");
  const mainboard = canonicalCards(input.draft.mainboard, "main");
  assertFactsConsistentAcrossZones(commanders, mainboard);
  const dataVersions = Object.fromEntries(
    Object.entries(input.dataVersions).sort(([left], [right]) => left.localeCompare(right))
  );
  const content = {
    name: input.draft.name,
    commanders,
    mainboard,
    source: { ...input.draft.source },
    dataVersions,
    policyVersion: input.validation.policyVersion,
  };
  const contentHash = createHash("sha256").update(stableJson(content)).digest("hex");
  const snapshot: ResolvedDeckSnapshot = {
    snapshotId: `snapshot:${contentHash}`,
    contentHash,
    name: input.draft.name,
    commanders,
    mainboard,
    source: { ...input.draft.source },
    cardDataVersion: input.dataVersions.cardData,
    policyVersion: input.validation.policyVersion,
    dataVersions,
    createdAt: input.createdAt,
  };
  return deepFreeze(snapshot);
}
