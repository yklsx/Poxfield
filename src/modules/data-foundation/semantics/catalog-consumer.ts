/**
 * Strict multi-package consumer reader for frozen `SemanticCatalogSelection@1` manifests.
 *
 * Opens each referenced immutable `PreparedSemanticSnapshot@2/@3` package read-only via
 * `openPreparedSemanticRepository`, re-verifies all manifest/database/receipt/profile/semanticKey
 * cryptographic bindings via `readForConsumer`, disambiguates cross-package `sourceId` keys,
 * and assembles a schema-valid `IntrinsicCapabilitySet@1` + `semanticDependenciesBySource`
 * without mutating any frozen package or synthesizing new snapshot SQLite files.
 */
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import {
  intrinsicFactsSchema,
  type IntrinsicFacts,
} from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import type { IntrinsicCapabilitySet } from "../capability-contracts";
import { hashTerraBytes } from "./terra-agent-artifacts";
import { openPreparedSemanticRepository } from "./prepared-snapshot-v3";
import { SemanticLibraryCatalog, type FrozenCatalogSelection, type SelectedCardBinding } from "./semantic-catalog";
import { CR_205_3I_RULE_SNAPSHOT } from "../cr-rules/cr-205-types";
import type { ForgeCardIR, ForgeSemanticSourceMode } from "../forge-compiler/contracts";
import {
  adaptForgeCardIRToCapabilityCard,
  assembleForgeIntrinsicCapabilitySet,
  buildCrPartialFallbackCapabilityCard,
} from "../forge-compiler/compatibility-adapter";
import {
  ForgeCatalogStore,
  resolveDefaultForgeCatalogPath,
} from "../forge-compiler/forge-catalog-store";

export type CatalogConsumerSpec = {
  id: string;
  version: string;
  supportedProfileSchemas: readonly string[];
  supportedGrammarVersions: readonly string[];
};

export type CatalogPackageConsumptionRecord = {
  manifestSha: string;
  manifestPath: string;
  workspaceRoot: string;
  format: "PreparedSemanticSnapshot@2" | "PreparedSemanticSnapshot@3";
  snapshotId: string;
  databaseSha: string;
  receiptSha: string;
  manifestReceiptHash: string;
  cardCount: number;
  openMs: number;
  readMs: number;
};

export type CatalogConsumptionProof = {
  schemaVersion: "CatalogConsumptionProof@1";
  deckId: string;
  policyId: string;
  policySha: string;
  selectionHash: string;
  semanticSnapshotId: string;
  receiptHash: string;
  cardCount: number;
  packageCount: number;
  packages: CatalogPackageConsumptionRecord[];
};

export type CatalogConsumerReadResult = {
  intrinsicCapabilities: IntrinsicCapabilitySet;
  semanticDependenciesBySource: Record<string, Record<string, unknown>>;
  consumptionProof: CatalogConsumptionProof;
  timings: {
    totalMs: number;
    packageCount: number;
    openTotalMs: number;
    readTotalMs: number;
  };
};

type JsonObject = Record<string, unknown>;

type FileStatSignature = { size: number; mtimeMs: number };

type PooledVerifiedPackage = {
  repo: ReturnType<typeof openPreparedSemanticRepository>;
  packageDepsBySource: Record<string, JsonObject>;
  manifestPathAbs: string;
  dbPathAbs: string;
  receiptPathAbs: string;
  manifestStat: FileStatSignature;
  dbStat: FileStatSignature;
  receiptStat: FileStatSignature;
};

function readStatSig(absPath: string): FileStatSignature {
  const st = fs.statSync(absPath);
  return { size: st.size, mtimeMs: st.mtimeMs };
}

function statSigEquals(a: FileStatSignature, b: FileStatSignature): boolean {
  return a.size === b.size && a.mtimeMs === b.mtimeMs;
}

/**
 * Explicit opt-in, process-local read-only pool for SHA-256-verified immutable semantic packages.
 * - First acquire performs full manifest/database/receipt SHA-256 verification via `openPreparedSemanticRepository`.
 * - Subsequent acquires verify disk `size` + `mtimeMs` of manifest, SQLite DB, and audit receipt before reusing the handle;
 *   if any file changed on disk, the stale handle is closed and full SHA-256 re-verification runs (fail-closed).
 * - Callers MUST call `closeAll()` when done.
 */
export class CatalogVerifiedPackagePool {
  private readonly entries = new Map<string, PooledVerifiedPackage>();
  private hitCount = 0;
  private missCount = 0;

  acquire(params: {
    workspaceRoot: string;
    manifestPath: string;
    manifestSha: string;
    databaseSha: string;
    receiptSha: string;
    consumptionMode: "development-fixture" | "published";
  }): {
    repo: ReturnType<typeof openPreparedSemanticRepository>;
    packageDepsBySource: Record<string, JsonObject>;
    cacheHit: boolean;
  } {
    const absManifest = path.resolve(params.workspaceRoot, ...params.manifestPath.split("/"));
    const key = `${absManifest}|${params.manifestSha}|${params.databaseSha}|${params.receiptSha}|${params.consumptionMode}`;
    const existing = this.entries.get(key);
    if (existing) {
      try {
        if (
          statSigEquals(readStatSig(existing.manifestPathAbs), existing.manifestStat) &&
          statSigEquals(readStatSig(existing.dbPathAbs), existing.dbStat) &&
          statSigEquals(readStatSig(existing.receiptPathAbs), existing.receiptStat)
        ) {
          this.hitCount += 1;
          return {
            repo: existing.repo,
            packageDepsBySource: existing.packageDepsBySource,
            cacheHit: true,
          };
        }
      } catch {
        // File vanished or became unreadable -> fall through to close stale entry and fail-closed on reopen.
      }
      existing.repo.close();
      this.entries.delete(key);
    }

    this.missCount += 1;
    if (!fs.existsSync(absManifest)) {
      throw new Error(`Selected immutable semantic manifest missing on disk: ${absManifest}`);
    }
    const manifestStat = readStatSig(absManifest);
    const actualManifestSha = hashTerraBytes(fs.readFileSync(absManifest, "utf8"));
    if (actualManifestSha !== params.manifestSha) {
      throw new Error(
        `Manifest SHA mismatch for ${params.manifestPath}: expected=${params.manifestSha}, actual=${actualManifestSha}.`,
      );
    }

    const repo = openPreparedSemanticRepository({
      workspaceRoot: params.workspaceRoot,
      manifestPath: params.manifestPath,
      manifestSha256: params.manifestSha,
      consumptionMode: params.consumptionMode,
    });
    try {
      if (
        repo.manifest.database.sha256 !== params.databaseSha ||
        repo.manifest.auditReceipt.sha256 !== params.receiptSha
      ) {
        throw new Error(
          `Opened package ${params.manifestSha} database/receipt SHA differs from frozen catalog selection.`,
        );
      }
      const dbPathAbs = path.resolve(
        params.workspaceRoot,
        ...repo.manifest.database.relativePath.split("/"),
      );
      const receiptPathAbs = path.resolve(
        params.workspaceRoot,
        ...repo.manifest.auditReceipt.relativePath.split("/"),
      );
      const dbStat = readStatSig(dbPathAbs);
      const receiptStat = readStatSig(receiptPathAbs);
      const receipt = JSON.parse(fs.readFileSync(receiptPathAbs, "utf8")) as {
        sources: Array<{ sourceId: string; dependencies: JsonObject }>;
      };
      const packageDepsBySource = Object.fromEntries(
        receipt.sources.map((s) => [s.sourceId, s.dependencies]),
      );

      this.entries.set(key, {
        repo,
        packageDepsBySource,
        manifestPathAbs: absManifest,
        dbPathAbs,
        receiptPathAbs,
        manifestStat,
        dbStat,
        receiptStat,
      });
      return { repo, packageDepsBySource, cacheHit: false };
    } catch (err) {
      repo.close();
      throw err;
    }
  }

  stats() {
    return {
      hits: this.hitCount,
      misses: this.missCount,
      openPackages: this.entries.size,
    };
  }

  closeAll() {
    for (const entry of this.entries.values()) {
      try {
        entry.repo.close();
      } catch {
        // best-effort cleanup
      }
    }
    this.entries.clear();
  }
}

export function readCatalogSelectionForConsumer(options: {
  selection: FrozenCatalogSelection;
  facts: readonly IntrinsicFacts[];
  consumer: CatalogConsumerSpec;
  consumptionMode?: "development-fixture" | "published";
  packagePool?: CatalogVerifiedPackagePool;
}): CatalogConsumerReadResult {
  const tStart = performance.now();
  const { selection, consumer } = options;
  const consumptionMode = options.consumptionMode ?? "development-fixture";

  if (selection.schemaVersion !== "SemanticCatalogSelection@1") {
    throw new Error(`Unsupported catalog selection schema: ${String(selection.schemaVersion)}`);
  }
  const { selectionHash, ...selectionBody } = selection;
  const recomputedSelectionHash = hash(selectionBody);
  if (recomputedSelectionHash !== selectionHash) {
    throw new Error(
      `SemanticCatalogSelection@1 hash mismatch: recorded=${selectionHash}, recomputed=${recomputedSelectionHash}.`,
    );
  }
  if (!selection.summary.completeForConsumption) {
    throw new Error(
      `SemanticCatalogSelection@1 for ${selection.deckId} is incomplete for consumption (selected=${selection.summary.selected}/${selection.summary.totalOracles}).`,
    );
  }

  const parsedFacts: Array<{ fact: IntrinsicFacts; factsHash: string }> = [];
  const factByOracle = new Map<string, { fact: IntrinsicFacts; factsHash: string }>();
  for (const raw of options.facts) {
    const fact = intrinsicFactsSchema.parse(raw);
    if (factByOracle.has(fact.oracleId)) {
      throw new Error(`Duplicate Oracle ${fact.oracleId} in catalog consumer facts input.`);
    }
    const factsHash = hash(fact);
    const rec = { fact, factsHash };
    parsedFacts.push(rec);
    factByOracle.set(fact.oracleId, rec);
  }

  if (selection.entries.length !== parsedFacts.length) {
    throw new Error(
      `Catalog selection Oracle count (${selection.entries.length}) differs from facts count (${parsedFacts.length}).`,
    );
  }

  const selectedByOracle = new Map<string, SelectedCardBinding>();
  for (const entry of selection.entries) {
    if (entry.disposition !== "selected" || !entry.selected) {
      throw new Error(
        `Catalog selection entry for ${entry.oracleId} (${entry.name}) is not selected (disposition=${entry.disposition}).`,
      );
    }
    const factRec = factByOracle.get(entry.oracleId);
    if (!factRec) {
      throw new Error(
        `Catalog selection references Oracle ${entry.oracleId} absent from deck facts.`,
      );
    }
    if (entry.factsHash !== factRec.factsHash || entry.selected.factsHash !== factRec.factsHash) {
      throw new Error(
        `Catalog selection factsHash mismatch for ${entry.oracleId} (${entry.name}).`,
      );
    }
    if (selectedByOracle.has(entry.oracleId)) {
      throw new Error(`Duplicate catalog selection entry for Oracle ${entry.oracleId}.`);
    }
    selectedByOracle.set(entry.oracleId, entry.selected);
  }

  // Group selected bindings deterministically by immutable package manifestSha.
  type PackageGroup = {
    manifestSha: string;
    manifestPath: string;
    workspaceRoot: string;
    format: "PreparedSemanticSnapshot@2" | "PreparedSemanticSnapshot@3";
    databaseSha: string;
    receiptSha: string;
    bindings: SelectedCardBinding[];
  };
  const groupsByManifest = new Map<string, PackageGroup>();
  for (const binding of selectedByOracle.values()) {
    const existing = groupsByManifest.get(binding.manifestSha);
    if (existing) {
      if (
        existing.manifestPath !== binding.manifestPath ||
        existing.workspaceRoot !== binding.workspaceRoot ||
        existing.databaseSha !== binding.databaseSha ||
        existing.receiptSha !== binding.receiptSha
      ) {
        throw new Error(
          `Inconsistent package metadata within selection for manifest ${binding.manifestSha}.`,
        );
      }
      existing.bindings.push(binding);
    } else {
      groupsByManifest.set(binding.manifestSha, {
        manifestSha: binding.manifestSha,
        manifestPath: binding.manifestPath,
        workspaceRoot: binding.workspaceRoot,
        format: binding.format,
        databaseSha: binding.databaseSha,
        receiptSha: binding.receiptSha,
        bindings: [binding],
      });
    }
  }

  const orderedGroups = [...groupsByManifest.values()].sort((a, b) =>
    a.manifestSha.localeCompare(b.manifestSha),
  );

  const cardsByOracle = new Map<string, IntrinsicCapabilitySet["cards"][number]>();
  const semanticDependenciesBySource: Record<string, JsonObject> = {};
  const packageProofs: CatalogPackageConsumptionRecord[] = [];
  let openTotalMs = 0;
  let readTotalMs = 0;

  for (const group of orderedGroups) {
    const tOpen0 = performance.now();
    let repo: ReturnType<typeof openPreparedSemanticRepository>;
    let packageDepsBySource: Record<string, JsonObject>;
    let ownsRepoHandle = true;

    if (options.packagePool) {
      const acquired = options.packagePool.acquire({
        workspaceRoot: group.workspaceRoot,
        manifestPath: group.manifestPath,
        manifestSha: group.manifestSha,
        databaseSha: group.databaseSha,
        receiptSha: group.receiptSha,
        consumptionMode,
      });
      repo = acquired.repo;
      packageDepsBySource = acquired.packageDepsBySource;
      ownsRepoHandle = false;
    } else {
      const absManifest = path.resolve(group.workspaceRoot, ...group.manifestPath.split("/"));
      if (!fs.existsSync(absManifest)) {
        throw new Error(`Selected immutable semantic manifest missing on disk: ${absManifest}`);
      }
      const actualManifestSha = hashTerraBytes(fs.readFileSync(absManifest, "utf8"));
      if (actualManifestSha !== group.manifestSha) {
        throw new Error(
          `Manifest SHA mismatch for ${group.manifestPath}: expected=${group.manifestSha}, actual=${actualManifestSha}.`,
        );
      }

      repo = openPreparedSemanticRepository({
        workspaceRoot: group.workspaceRoot,
        manifestPath: group.manifestPath,
        manifestSha256: group.manifestSha,
        consumptionMode,
      });
      if (
        repo.manifest.database.sha256 !== group.databaseSha ||
        repo.manifest.auditReceipt.sha256 !== group.receiptSha
      ) {
        repo.close();
        throw new Error(
          `Opened package ${group.manifestSha} database/receipt SHA differs from frozen catalog selection.`,
        );
      }
      const absReceipt = path.resolve(
        group.workspaceRoot,
        ...repo.manifest.auditReceipt.relativePath.split("/"),
      );
      const receipt = JSON.parse(fs.readFileSync(absReceipt, "utf8")) as {
        sources: Array<{ sourceId: string; dependencies: JsonObject }>;
      };
      packageDepsBySource = Object.fromEntries(
        receipt.sources.map((s) => [s.sourceId, s.dependencies]),
      );
    }
    const openMs = performance.now() - tOpen0;
    openTotalMs += openMs;

    try {
      const tRead0 = performance.now();

      const sortedBindings = [...group.bindings].sort((a, b) =>
        a.oracleId.localeCompare(b.oracleId),
      );
      const subsetFacts = sortedBindings.map((b) => factByOracle.get(b.oracleId)!.fact);
      const consumed = repo.readForConsumer({
        consumer: {
          id: consumer.id,
          version: consumer.version,
          supportedProfileSchemas: [...consumer.supportedProfileSchemas],
          supportedGrammarVersions: [...consumer.supportedGrammarVersions],
        },
        readInput: {
          facts: subsetFacts,
          dependenciesBySource: packageDepsBySource,
        },
      });
      const readMs = performance.now() - tRead0;
      readTotalMs += readMs;

      const bindingByOracle = new Map(sortedBindings.map((b) => [b.oracleId, b]));
      for (const card of consumed.cards) {
        const expected = bindingByOracle.get(card.oracleId);
        if (!expected) {
          throw new Error(
            `Unexpected Oracle ${card.oracleId} returned from package ${group.manifestSha}.`,
          );
        }
        if (
          card.factsHash !== expected.factsHash ||
          card.semanticKey !== expected.semanticKey ||
          card.profileHash !== expected.profileHash ||
          card.sourceId !== expected.sourceId ||
          card.profileSchemaVersion !== expected.profileSchemaVersion ||
          card.grammarVersion !== expected.grammarVersion
        ) {
          throw new Error(
            `Read-back semantic identity mismatch for ${card.oracleId} in package ${group.manifestSha}.`,
          );
        }

        const namespacedSourceId = `${group.manifestSha.slice(0, 12)}/${card.sourceId}`;
        const rawDeps = packageDepsBySource[card.sourceId];
        if (!rawDeps) {
          throw new Error(
            `Missing source dependencies for ${card.sourceId} in package ${group.manifestSha}.`,
          );
        }
        semanticDependenciesBySource[namespacedSourceId] = rawDeps;
        cardsByOracle.set(card.oracleId, {
          ...(card as unknown as IntrinsicCapabilitySet["cards"][number]),
          sourceId: namespacedSourceId,
        });
      }

      packageProofs.push({
        manifestSha: group.manifestSha,
        manifestPath: group.manifestPath,
        workspaceRoot: group.workspaceRoot,
        format: group.format,
        snapshotId: repo.manifest.snapshotId,
        databaseSha: group.databaseSha,
        receiptSha: group.receiptSha,
        manifestReceiptHash: repo.manifest.receiptHash,
        cardCount: consumed.cards.length,
        openMs: Number(openMs.toFixed(3)),
        readMs: Number(readMs.toFixed(3)),
      });
    } finally {
      if (ownsRepoHandle) repo.close();
    }
  }

  const orderedCards = parsedFacts.map(({ fact }) => {
    const card = cardsByOracle.get(fact.oracleId);
    if (!card) {
      throw new Error(`Missing assembled capability card for Oracle ${fact.oracleId}.`);
    }
    return card;
  });

  const receiptHash = hash(
    packageProofs.map((p) => ({
      manifestSha: p.manifestSha,
      receiptSha: p.receiptSha,
      manifestReceiptHash: p.manifestReceiptHash,
    })),
  );

  const intrinsicCapabilities = {
    schemaVersion: "IntrinsicCapabilitySet@1",
    label: "Agent Fixture",
    executionKind: "codex-agent-fixture",
    semanticSnapshotId: selection.selectionHash,
    receiptHash,
    executionProof: false,
    productionPublished: false,
    consumer: {
      id: consumer.id as "basic-analysis",
      version: consumer.version as "1" | "2",
    },
    cards: orderedCards,
  } as IntrinsicCapabilitySet;

  const totalMs = performance.now() - tStart;
  return {
    intrinsicCapabilities,
    semanticDependenciesBySource,
    consumptionProof: {
      schemaVersion: "CatalogConsumptionProof@1",
      deckId: selection.deckId,
      policyId: selection.policyId,
      policySha: selection.policySha,
      selectionHash: selection.selectionHash,
      semanticSnapshotId: selection.selectionHash,
      receiptHash,
      cardCount: orderedCards.length,
      packageCount: packageProofs.length,
      packages: packageProofs,
    },
    timings: {
      totalMs: Number(totalMs.toFixed(3)),
      packageCount: packageProofs.length,
      openTotalMs: Number(openTotalMs.toFixed(3)),
      readTotalMs: Number(readTotalMs.toFixed(3)),
    },
  };
}

export type SemanticSourceConsumptionSummary = {
  semanticSource: ForgeSemanticSourceMode;
  totalOracles: number;
  forgeHits: number;
  legacyFallbackHits: number;
  llmFallbackHits: number;
  crPartialFallbackHits: number;
  totalUnmappedAbilities: number;
  totalUnmodeledLines: number;
  alignedByText: number;
  faceFallback: number;
  missingOracles: string[];
};

export type SemanticSourceReadResult = {
  intrinsicCapabilities: IntrinsicCapabilitySet;
  semanticDependenciesBySource: Record<string, Record<string, unknown>>;
  forgeCardsByOracle?: Map<string, ForgeCardIR>;
  consumptionSummary: SemanticSourceConsumptionSummary;
  timings: {
    totalMs: number;
  };
};

/**
 * Unified deck semantic consumer supporting smooth shadow-testing and cutover between:
 * - `"legacy-catalog"`: strict immutable `SemanticLibraryCatalog` packages only (original behavior)
 * - `"forge-ir"`: compiled `forge-catalog-v1.sqlite` + optional fallback / CR partial degradation (zero crash)
 * - `"forge-with-legacy-fallback"`: `forge-catalog-v1.sqlite` first (99.8%+ hit rate), falling back to
 *   accepted legacy `catalog-v1.sqlite` entries if present, then optional LLM fallback or CR partial fallback.
 */
export function readDeckCapabilitiesWithSemanticSource(options: {
  semanticSource: ForgeSemanticSourceMode;
  deckId: string;
  facts: readonly IntrinsicFacts[];
  consumer: CatalogConsumerSpec;
  repoRoot?: string;
  forgeCatalogPath?: string;
  legacyCatalogPath?: string;
  legacyPolicySha?: string;
  cardDataset?: {
    relativePath: string;
    sha256: string;
    dataVersion: string;
  };
  packagePool?: CatalogVerifiedPackagePool;
  llmFallbackResolver?: (fact: IntrinsicFacts) => ForgeCardIR | null;
}): SemanticSourceReadResult {
  const tStart = performance.now();
  const repoRoot = options.repoRoot ?? process.cwd();
  const parsedFacts = options.facts.map((raw) => intrinsicFactsSchema.parse(raw));

  // Mode 1: Strict legacy catalog
  if (options.semanticSource === "legacy-catalog") {
    if (!options.legacyCatalogPath || !options.legacyPolicySha || !options.cardDataset) {
      throw new Error(
        "legacy-catalog mode requires legacyCatalogPath, legacyPolicySha, and cardDataset.",
      );
    }
    const catalog = new SemanticLibraryCatalog(options.legacyCatalogPath);
    const selection = catalog.selectForDeck({
      deckId: options.deckId,
      policySha: options.legacyPolicySha,
      cardDataset: options.cardDataset,
      facts: parsedFacts,
    });
    const legacyRes = readCatalogSelectionForConsumer({
      selection,
      facts: parsedFacts,
      consumer: options.consumer,
      packagePool: options.packagePool,
    });
    return {
      intrinsicCapabilities: legacyRes.intrinsicCapabilities,
      semanticDependenciesBySource: legacyRes.semanticDependenciesBySource,
      consumptionSummary: {
        semanticSource: "legacy-catalog",
        totalOracles: parsedFacts.length,
        forgeHits: 0,
        legacyFallbackHits: parsedFacts.length,
        llmFallbackHits: 0,
        crPartialFallbackHits: 0,
        totalUnmappedAbilities: 0,
        totalUnmodeledLines: 0,
        alignedByText: 0,
        faceFallback: 0,
        missingOracles: [],
      },
      timings: { totalMs: Number((performance.now() - tStart).toFixed(3)) },
    };
  }

  // Modes 2 & 3: Forge IR primary (+ optional legacy fallback for the ~15 missing cards)
  const forgeCatalogPath =
    options.forgeCatalogPath ?? resolveDefaultForgeCatalogPath(repoRoot);
  if (!fs.existsSync(forgeCatalogPath)) {
    throw new Error(
      `Forge semantic catalog not found at ${forgeCatalogPath}. Build it via scripts/build-forge-semantic-catalog.ts.`,
    );
  }

  const store = new ForgeCatalogStore(forgeCatalogPath, { readonly: true });
  let forgeCommitSha = "unknown";
  let forgeMap: Map<string, ForgeCardIR>;
  try {
    forgeCommitSha = store.getManifest()?.forgeCommitSha ?? "unknown";
    forgeMap = store.getByOracleIds(parsedFacts.map((f) => f.oracleId));
  } finally {
    store.close();
  }

  // Collect facts missing from Forge to optionally resolve via legacy catalog
  const missingFromForge = parsedFacts.filter((f) => !forgeMap.has(f.oracleId));
  const legacyCardMap = new Map<string, IntrinsicCapabilitySet["cards"][number]>();
  const semanticDependenciesBySource: Record<string, Record<string, unknown>> = {};

  if (
    options.semanticSource === "forge-with-legacy-fallback" &&
    missingFromForge.length > 0 &&
    options.legacyCatalogPath &&
    fs.existsSync(options.legacyCatalogPath) &&
    options.legacyPolicySha &&
    options.cardDataset
  ) {
    try {
      const legacyCatalog = new SemanticLibraryCatalog(options.legacyCatalogPath);
      const selection = legacyCatalog.selectForDeck({
        deckId: `${options.deckId}:legacy-fallback`,
        policySha: options.legacyPolicySha,
        cardDataset: options.cardDataset,
        facts: missingFromForge,
      });
      const selectedEntries = selection.entries.filter((e) => e.disposition === "selected");
      if (selectedEntries.length > 0) {
        const subsetFacts = selectedEntries
          .map((e) => missingFromForge.find((f) => f.oracleId === e.oracleId))
          .filter((f): f is IntrinsicFacts => Boolean(f));
        const subsetSelection = legacyCatalog.selectForDeck({
          deckId: `${options.deckId}:legacy-fallback-hit`,
          policySha: options.legacyPolicySha,
          cardDataset: options.cardDataset,
          facts: subsetFacts,
        });
        if (subsetSelection.summary.completeForConsumption) {
          const read = readCatalogSelectionForConsumer({
            selection: subsetSelection,
            facts: subsetFacts,
            consumer: options.consumer,
            packagePool: options.packagePool,
          });
          for (const card of read.intrinsicCapabilities.cards) {
            legacyCardMap.set(card.oracleId, card);
          }
          Object.assign(semanticDependenciesBySource, read.semanticDependenciesBySource);
        }
      }
    } catch {
      // Legacy fallback failure must not abort Forge deck analysis; degrade cleanly to CR partial fallback.
    }
  }

  const forgeSourceId = `forge:${forgeCommitSha.slice(0, 12)}`;
  const fallbackSourceId = `forge-cr-fallback:${forgeCommitSha.slice(0, 12)}`;
  const llmFallbackSourceId = `forge-llm-fallback:${forgeCommitSha.slice(0, 12)}`;

  const baseDeps = {
    semanticSource: options.semanticSource,
    forgeCommitSha,
    compiler: "forge-semantic-compiler@1.0.0",
    rulesSha256: CR_205_3I_RULE_SNAPSHOT.sourceSha256,
  };
  semanticDependenciesBySource[forgeSourceId] = baseDeps;
  semanticDependenciesBySource[fallbackSourceId] = { ...baseDeps, fallback: "cr-partial-fallback" };
  semanticDependenciesBySource[llmFallbackSourceId] = { ...baseDeps, fallback: "llm-fallback" };

  const assembledCards: IntrinsicCapabilitySet["cards"][number][] = [];
  let forgeHits = 0;
  let legacyFallbackHits = 0;
  let llmFallbackHits = 0;
  let crPartialFallbackHits = 0;
  let totalUnmappedAbilities = 0;
  let totalUnmodeledLines = 0;
  let alignedByText = 0;
  let faceFallback = 0;
  const missingOracles: string[] = [];

  for (const fact of parsedFacts) {
    const ir = forgeMap.get(fact.oracleId);
    if (ir) {
      const adapted = adaptForgeCardIRToCapabilityCard({
        ir,
        facts: fact,
        sourceId: ir.source === "llm-fallback" ? llmFallbackSourceId : forgeSourceId,
      });
      assembledCards.push(adapted.card);
      if (ir.source === "llm-fallback") llmFallbackHits += 1;
      else forgeHits += 1;
      totalUnmappedAbilities += adapted.unmappedAbilityCount;
      totalUnmodeledLines += adapted.unmodeledLineCount;
      alignedByText += adapted.alignment.matchedByText;
      faceFallback += adapted.alignment.faceFallback;
      continue;
    }

    const legacyCard = legacyCardMap.get(fact.oracleId);
    if (legacyCard) {
      assembledCards.push(legacyCard);
      legacyFallbackHits += 1;
      continue;
    }

    if (options.llmFallbackResolver) {
      const llmIr = options.llmFallbackResolver(fact);
      if (llmIr) {
        const adapted = adaptForgeCardIRToCapabilityCard({
          ir: { ...llmIr, source: "llm-fallback" },
          facts: fact,
          sourceId: llmFallbackSourceId,
        });
        assembledCards.push(adapted.card);
        llmFallbackHits += 1;
        totalUnmappedAbilities += adapted.unmappedAbilityCount;
        totalUnmodeledLines += adapted.unmodeledLineCount;
        alignedByText += adapted.alignment.matchedByText;
        faceFallback += adapted.alignment.faceFallback;
        continue;
      }
    }

    // Graceful zero-LLM CR partial fallback (never throws on missing ~15 long-tail cards!)
    const partial = buildCrPartialFallbackCapabilityCard({
      facts: fact,
      sourceId: fallbackSourceId,
    });
    assembledCards.push(partial.card);
    crPartialFallbackHits += 1;
    totalUnmodeledLines += partial.unmodeledLineCount;
    missingOracles.push(fact.oracleId);
  }

  const intrinsicCapabilities = assembleForgeIntrinsicCapabilitySet({
    cards: assembledCards,
    forgeCommitSha,
    consumerVersion: options.consumer.version as "1" | "2",
  });

  return {
    intrinsicCapabilities,
    semanticDependenciesBySource,
    forgeCardsByOracle: forgeMap,
    consumptionSummary: {
      semanticSource: options.semanticSource,
      totalOracles: parsedFacts.length,
      forgeHits,
      legacyFallbackHits,
      llmFallbackHits,
      crPartialFallbackHits,
      totalUnmappedAbilities,
      totalUnmodeledLines,
      alignedByText,
      faceFallback,
      missingOracles,
    },
    timings: { totalMs: Number((performance.now() - tStart).toFixed(3)) },
  };
}
