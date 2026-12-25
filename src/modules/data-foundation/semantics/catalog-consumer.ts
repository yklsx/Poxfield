/**
 * Native Forge semantic catalog consumer (`forge-catalog-v1.sqlite` -> `IntrinsicCapabilitySet@1` + `ForgeCardIR@1`).
 *
 * Reads compiled deterministic `ForgeCardIR@1` records for a deck's unique Oracle IDs,
 * adapts them into `IntrinsicCapabilitySet@1` for M1/M3 contracts, exposes raw `forgeCardsByOracle`
 * for native Wave 1/Wave 2 M1 (`B-01`) and M2 (`S-21`) extractors, and degrades cleanly to a
 * zero-LLM CR partial fallback for any card absent from the Forge catalog (~0.003%).
 */
import fs from "node:fs";
import { performance } from "node:perf_hooks";
import {
  intrinsicFactsSchema,
  type IntrinsicFacts,
} from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import type { IntrinsicCapabilitySet } from "../capability-contracts";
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
  forgeCardsByOracle: Map<string, ForgeCardIR>;
  consumptionSummary: SemanticSourceConsumptionSummary;
  timings: {
    totalMs: number;
  };
};

/**
 * Deterministic deck semantic loader backed by `forge-catalog-v1.sqlite` (`ForgeCardIR@1`)
 * with zero-LLM CR partial fallback for any card missing from Forge.
 */
export function readDeckCapabilitiesWithSemanticSource(options: {
  semanticSource?: ForgeSemanticSourceMode;
  deckId: string;
  facts: readonly IntrinsicFacts[];
  consumer: CatalogConsumerSpec;
  repoRoot?: string;
  forgeCatalogPath?: string;
  llmFallbackResolver?: (fact: IntrinsicFacts) => ForgeCardIR | null;
}): SemanticSourceReadResult {
  const tStart = performance.now();
  const repoRoot = options.repoRoot ?? process.cwd();
  const semanticSource: ForgeSemanticSourceMode = options.semanticSource ?? "forge-ir";
  if (semanticSource === "legacy-catalog") {
    throw new Error(
      "The legacy AI semantic catalog (catalog-v1.sqlite) has been retired in Wave 4. Use forge-ir via forge-catalog-v1.sqlite.",
    );
  }

  const parsedFacts = options.facts.map((raw) => intrinsicFactsSchema.parse(raw));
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

  const forgeSourceId = `forge:${forgeCommitSha.slice(0, 12)}`;
  const fallbackSourceId = `forge-cr-fallback:${forgeCommitSha.slice(0, 12)}`;
  const llmFallbackSourceId = `forge-llm-fallback:${forgeCommitSha.slice(0, 12)}`;

  const baseDeps = {
    semanticSource,
    forgeCommitSha,
    compiler: "forge-semantic-compiler@1.0.0",
    rulesSha256: CR_205_3I_RULE_SNAPSHOT.sourceSha256,
  };
  const semanticDependenciesBySource: Record<string, Record<string, unknown>> = {
    [forgeSourceId]: baseDeps,
    [fallbackSourceId]: { ...baseDeps, fallback: "cr-partial-fallback" },
    [llmFallbackSourceId]: { ...baseDeps, fallback: "llm-fallback" },
  };

  const assembledCards: IntrinsicCapabilitySet["cards"][number][] = [];
  let forgeHits = 0;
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

    // Graceful zero-LLM CR partial fallback for any missing long-tail card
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
      semanticSource,
      totalOracles: parsedFacts.length,
      forgeHits,
      legacyFallbackHits: 0,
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
