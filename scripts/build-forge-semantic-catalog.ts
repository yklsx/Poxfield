/**
 * Offline CLI for compiling `Card-Forge/forge` declarative card scripts into
 * `.runtime/analysis-v2/forge-semantic/forge-catalog-v1.sqlite` (git-ignored).
 *
 * Usage:
 *   npx tsx scripts/build-forge-semantic-catalog.ts [--cross-check] [--gold-diff] [--limit N]
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import {
  FORGE_CATALOG_MANIFEST_SCHEMA,
  FORGE_COMPILER_VERSION,
  type ForgeCardIR,
  type ForgeCatalogManifest,
} from "../src/modules/data-foundation/forge-compiler/contracts";
import {
  loadAllForgeCardScripts,
  matchForgeScriptsToCardDb,
} from "../src/modules/data-foundation/forge-compiler/card-matcher";
import { loadForgeTokenScripts } from "../src/modules/data-foundation/forge-compiler/svar-resolver";
import { compileForgeCardAstToIR } from "../src/modules/data-foundation/forge-compiler/verb-lowering";
import {
  ForgeCatalogStore,
  resolveDefaultForgeCatalogPath,
} from "../src/modules/data-foundation/forge-compiler/forge-catalog-store";
import {
  runCrIrCrossCheck,
  runGoldCatalogDiff,
} from "../src/modules/data-foundation/forge-compiler/cross-validator";

function readPinnedCommitSha(upstreamDir: string): string {
  try {
    return execFileSync("git", ["-C", upstreamDir, "rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim();
  } catch {
    return "unknown";
  }
}

function main() {
  const args = new Set(process.argv.slice(2));
  const runCrossCheck = args.has("--cross-check") || !args.has("--no-cross-check");
  const runGoldDiff = args.has("--gold-diff") || !args.has("--no-gold-diff");

  const repoRoot = process.cwd();
  const upstreamDir = path.join(repoRoot, ".runtime", "forge-upstream");
  const cardsFolderDir = path.join(upstreamDir, "forge-gui", "res", "cardsfolder");
  const tokenScriptsDir = path.join(upstreamDir, "forge-gui", "res", "tokenscripts");
  const pointerPath = path.join(repoRoot, "data", "cards-active.json");
  let cardsDbPath = path.join(repoRoot, "data", "cards.sqlite");
  if (fs.existsSync(pointerPath)) {
    const pointer = JSON.parse(fs.readFileSync(pointerPath, "utf8")) as { relativePath?: string };
    if (pointer.relativePath) {
      const candidate = path.join(repoRoot, "data", pointer.relativePath);
      if (fs.existsSync(candidate)) cardsDbPath = candidate;
    }
  }
  const outputDbPath = resolveDefaultForgeCatalogPath(repoRoot);
  const outputDir = path.dirname(outputDbPath);
  fs.mkdirSync(outputDir, { recursive: true });

  const t0 = performance.now();
  const forgeCommitSha = readPinnedCommitSha(upstreamDir);
  console.log(`[forge-compiler] Pinned upstream commit: ${forgeCommitSha}`);

  const tTok0 = performance.now();
  const tokenMap = loadForgeTokenScripts(tokenScriptsDir);
  console.log(
    `[forge-compiler] Loaded ${tokenMap.size} tokenscripts in ${(performance.now() - tTok0).toFixed(0)}ms`,
  );

  const tLex0 = performance.now();
  const scripts = loadAllForgeCardScripts(cardsFolderDir);
  console.log(
    `[forge-compiler] Lexed ${scripts.length} Forge card scripts in ${(performance.now() - tLex0).toFixed(0)}ms`,
  );

  const tMatch0 = performance.now();
  const match = matchForgeScriptsToCardDb(cardsDbPath, scripts);
  console.log(
    `[forge-compiler] Matched ${match.matched.length} / ${match.totalCommanderLegalCards} Commander-legal cards (${(match.matchRate * 100).toFixed(2)}%, missing=${match.missing.length}) in ${(performance.now() - tMatch0).toFixed(0)}ms`,
  );

  const tComp0 = performance.now();
  const compiledPairs: Array<{ card: (typeof match.matched)[number]["card"]; ir: ForgeCardIR }> = [];
  const compiledCards: ForgeCardIR[] = [];
  const unmappedVerbFreq = new Map<string, number>();
  let totalAbilities = 0;
  let mappedAbilities = 0;
  let unmappedAbilities = 0;

  for (const pair of match.matched) {
    const ir = compileForgeCardAstToIR({
      oracleId: pair.card.oracle_id,
      cardName: pair.card.name,
      layout: pair.card.layout,
      forgeCommitSha,
      ast: pair.ast,
      tokenMap,
    });
    compiledPairs.push({ card: pair.card, ir });
    compiledCards.push(ir);
    totalAbilities += ir.summary.totalAbilities;
    mappedAbilities += ir.summary.mappedAbilities;
    unmappedAbilities += ir.summary.unmappedAbilities;

    for (const face of ir.faces) {
      for (const u of face.unmappedAbilities) {
        for (const v of u.forgeVerb.split(",")) {
          const k = v.trim();
          if (k) unmappedVerbFreq.set(k, (unmappedVerbFreq.get(k) ?? 0) + 1);
        }
      }
    }
  }
  const mappedRate = totalAbilities === 0 ? 1 : Number((mappedAbilities / totalAbilities).toFixed(4));
  console.log(
    `[forge-compiler] Compiled ${compiledCards.length} cards (${mappedAbilities}/${totalAbilities} abilities mapped = ${(mappedRate * 100).toFixed(2)}%) in ${(performance.now() - tComp0).toFixed(0)}ms`,
  );

  const manifest: ForgeCatalogManifest = {
    schemaVersion: FORGE_CATALOG_MANIFEST_SCHEMA,
    compilerVersion: FORGE_COMPILER_VERSION,
    forgeCommitSha,
    compiledAt: new Date().toISOString(),
    totalForgeScripts: scripts.length,
    totalTokenScripts: tokenMap.size,
    totalCommanderLegalCards: match.totalCommanderLegalCards,
    matchedCards: compiledCards.length,
    missingCards: match.missing.length,
    matchRate: match.matchRate,
    mappedAbilityRate: mappedRate,
    totalAbilities,
    mappedAbilities,
    unmappedAbilities,
  };

  const tWrite0 = performance.now();
  const store = new ForgeCatalogStore(outputDbPath);
  try {
    store.writeCatalog({
      manifest,
      cards: compiledCards,
      missing: match.missing,
    });
  } finally {
    store.close();
  }
  console.log(
    `[forge-compiler] Wrote ${outputDbPath} in ${(performance.now() - tWrite0).toFixed(0)}ms`,
  );

  // Write missing cards & top unmapped verbs reports to `.runtime/`
  fs.writeFileSync(
    path.join(outputDir, "missing-cards-report.json"),
    `${JSON.stringify({ forgeCommitSha, missingCount: match.missing.length, missing: match.missing }, null, 2)}\n`,
    "utf8",
  );
  const topUnmapped = [...unmappedVerbFreq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 50)
    .map(([verb, count]) => ({ verb, count }));
  fs.writeFileSync(
    path.join(outputDir, "unmapped-verbs-report.json"),
    `${JSON.stringify({ forgeCommitSha, totalAbilities, mappedAbilities, unmappedAbilities, mappedRate, topUnmapped }, null, 2)}\n`,
    "utf8",
  );
  console.log("[forge-compiler] Top 15 unmapped verbs:", topUnmapped.slice(0, 15));

  if (runCrossCheck) {
    const tCc0 = performance.now();
    const ccReport = runCrIrCrossCheck(compiledPairs, 80);
    fs.writeFileSync(
      path.join(outputDir, "cr-cross-check-report.json"),
      `${JSON.stringify(ccReport, null, 2)}\n`,
      "utf8",
    );
    console.log(
      `[forge-compiler] CR-IR cross-check: cleanRate=${(ccReport.cleanRate * 100).toFixed(2)}% (${ccReport.cardsWithWarnings}/${ccReport.checkedCards} cards with warnings) in ${(performance.now() - tCc0).toFixed(0)}ms`,
    );
    console.log("[forge-compiler] CR-IR warnings by code:", ccReport.warningCountsByCode);
  }

  const legacyCatalogPath = path.join(
    repoRoot,
    ".runtime",
    "analysis-v2",
    "semantic-library",
    "catalog-v1.sqlite",
  );
  if (runGoldDiff && fs.existsSync(legacyCatalogPath)) {
    const tGd0 = performance.now();
    const byOracle = new Map(compiledCards.map((c) => [c.oracleId, c]));
    const goldReport = runGoldCatalogDiff(legacyCatalogPath, byOracle, 15);
    fs.writeFileSync(
      path.join(outputDir, "gold-diff-report.json"),
      `${JSON.stringify(goldReport, null, 2)}\n`,
      "utf8",
    );
    console.log(
      `[forge-compiler] 4,164-card gold diff (${goldReport.goldCardsMatchedInForge}/${goldReport.goldCardsTotal} matched) in ${(performance.now() - tGd0).toFixed(0)}ms:`,
    );
    for (const m of goldReport.metrics) {
      console.log(
        `  - ${m.role.padEnd(12)} agree=${(m.agreementRate * 100).toFixed(1)}% recall=${(m.recallVsGold * 100).toFixed(1)}% prec=${(m.precisionVsGold * 100).toFixed(1)}% (gold=${m.goldPositive}, forge=${m.forgePositive})`,
      );
    }
  }

  console.log(`[forge-compiler] Total elapsed: ${((performance.now() - t0) / 1000).toFixed(2)}s`);
}

main();
