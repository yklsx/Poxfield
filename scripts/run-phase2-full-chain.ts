/**
 * Unified Phase 1 (Basic@9) + Phase 2 (S-25 Engine Discovery + A-31@3.6.0 Batched Audit + Dec 14, 2026 Bracket Policy)
 * end-to-end runner for real OpenAI-compatible model providers or deterministic replay from saved raw artifacts.
 *
 * Usage (live real-model run, requires explicit owner authorization and provider env vars):
 *   npx tsx scripts/run-phase2-full-chain.ts \
 *     --decks OWN01,OWN05 \
 *     --decks-root .runtime/analysis-v2/curated-100-v1/decks \
 *     --out-dir .runtime/analysis-v2/phase2-live-run \
 *     --endpoint "$LLM_ENDPOINT" --api-key "$LLM_API_KEY" --model "$LLM_MODEL"
 *
 * Usage (zero-LLM-cost deterministic replay from saved s24/s25/a31 artifacts):
 *   npx tsx scripts/run-phase2-full-chain.ts \
 *     --decks OWN01,OWN05 \
 *     --decks-root .runtime/analysis-v2/curated-100-v1/decks \
 *     --replay-from .runtime/analysis-v2/phase2-live-run \
 *     --out-dir .runtime/analysis-v2/phase2-replay-run
 */
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import Database from "better-sqlite3";
import { z } from "zod";
import { hashCardDatabase } from "@/lib/card-dataset-location";
import { cardDatasetVersion } from "@/lib/scryfall-card-data";
import {
  InMemoryCheckpointStore,
  InMemoryRunStore,
  SystemClock,
  compileWorkflow,
  executeWorkflow,
} from "@/lib/workflow/engine";
import { OpenAICompatibleModelProvider } from "@/lib/workflow/openai-compatible-model-provider";
import type { CommanderPolicy } from "@/lib/workflow/contracts";
import { ingestDeckSource } from "@/lib/workflow/nodes/i01-deck-ingest";
import { createLocalCardRepository, resolveDeckDraft } from "@/lib/workflow/nodes/i02-card-resolve";
import { buildResolvedDeckSnapshot } from "@/lib/workflow/nodes/i04-snapshot-build";
import { collectIntrinsicFacts } from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import {
  createD13DeckIdentity,
  externalComboProcedureSnapshotSchema,
} from "@/lib/analysis-v2/combo-retrieval-v2";
import { CardScoreRepository } from "@/modules/data-foundation/card-scores/snapshot";
import { cardScoreSelectionSchema, cardScoreWeightPolicySchema } from "@/modules/data-foundation/card-scores/contracts";
import { extractCardFactsV2 } from "@/modules/data-foundation/card-facts-v2";
import { SemanticLibraryCatalog } from "@/modules/data-foundation/semantics/semantic-catalog";
import { CatalogVerifiedPackagePool, readCatalogSelectionForConsumer } from "@/modules/data-foundation/semantics/catalog-consumer";
import { validateCommanderDeckWithEvidenceV2 } from "@/modules/deck-analysis/01-basic-analysis/construction-v2";
import { generalCapabilityConsumer } from "@/modules/deck-analysis/01-basic-analysis/foundation-nodes";
import { createBasicCardScores, scoreDeckInput } from "@/modules/deck-analysis/01-basic-analysis/card-scores";
import { basicAnalysisHandoffV9Schema, type BasicAnalysisHandoffV9 } from "@/modules/deck-analysis/01-basic-analysis/basic-v2";
import {
  CURRENT_BASIC_WORKFLOW,
  createCurrentBasicRegistry,
} from "@/modules/deck-analysis/01-basic-analysis/workflow-v2";
import {
  SPELLBOOK_METADATA_CAPTURE_CONTRACT,
  createSpellbookV2HttpSource,
  validateSpellbookMetadataSnapshotIntegrity,
  type SpellbookVariantMetadataSnapshot,
} from "@/modules/deck-analysis/02-advanced-analysis/combos/spellbook-metadata-v2";
import {
  executeS24WithModelProvider,
  initialPlanCandidatesV2Schema,
  initialPlanResponseV2Schema,
  type InitialPlanResponseV2,
} from "@/modules/deck-analysis/02-advanced-analysis/initial-plan/plan-v2";
import {
  buildS25DiscoveryRequest,
  executeS25WithModelProvider,
  s25EngineDiscoveryResultSchema,
  type S25EngineDiscoveryResult,
} from "@/modules/deck-analysis/02-advanced-analysis/engine-discovery/engine-discovery-v1";
import {
  evaluateCombosDeterministicallyV3,
  retrieveComboCandidatesV3,
} from "@/modules/deck-analysis/02-advanced-analysis/combos/combo-v2";
import { buildMechanismsV2 } from "@/modules/deck-analysis/02-advanced-analysis/synergies/mechanism-engine-v2";
import {
  CURRENT_PHASE2_ADVANCED_WORKFLOW,
  advancedAnalysisHandoffV6Schema,
  createAdvancedV4Registry,
  type AdvancedAnalysisHandoffV6,
} from "@/modules/deck-analysis/02-advanced-analysis/workflow-v2";
import {
  a31BatchedReviewSubmissionSchema,
  createModule3PolicyBundle20261214,
  executeA31BatchedWithModelProvider,
  runUnifiedPhase2ReviewWorkflow,
  type A31BatchBudget,
  type A31BatchedReviewSubmission,
} from "@/modules/deck-analysis/03-review-and-evaluation";
import {
  a31BatchResponsePackageSchema,
  type A31BatchResponsePackage,
} from "@/modules/deck-analysis/03-review-and-evaluation/audit/discovered-engine-audit";
import {
  runUnifiedPhase2ReportWorkflow,
  verifyAssistantPackUnlock,
} from "@/modules/deck-analysis/04-report";

const REPO_ROOT = fs.realpathSync(process.cwd());
const CATALOG_REL = ".runtime/analysis-v2/semantic-library/catalog-v1.sqlite";
const SCORE_SELECTION_PATH = "data/card-score-snapshots/card-score-selection-incremental-20261123.json";
const SCORE_WEIGHT_POLICY_PATH = "config/policies/card-score-weights-v1.json";
const EXTRACTOR_VERSION = "1.3.0";

function loadDotEnvLocal(): Record<string, string> {
  const envPath = path.join(REPO_ROOT, ".env.local");
  if (!fs.existsSync(envPath)) return {};
  const result: Record<string, string> = {};
  for (const rawLine of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith("\"") && val.endsWith("\"")) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    result[key] = val;
  }
  return result;
}

function resolveCatalogPolicySha(catalogAbsPath: string): string {
  const ro = new Database(catalogAbsPath, { readonly: true, fileMustExist: true });
  try {
    const row = ro
      .prepare("SELECT policy_sha FROM policies ORDER BY registered_at DESC LIMIT 1")
      .get() as { policy_sha?: string } | undefined;
    if (!row?.policy_sha) {
      throw new Error(`No registered policy found in ${catalogAbsPath}.`);
    }
    return row.policy_sha;
  } finally {
    ro.close();
  }
}

const COMMANDER_POLICY: CommanderPolicy = {
  version: "commander-v2-dev@1",
  format: "commander",
  effectiveFrom: "2026-01-01T00:00:00.000Z",
  effectiveThrough: null,
  deckSize: 100,
  maximumCommanders: 2,
  bannedOracleIds: [],
};

const activeCardPointerSchema = z.object({
  relativePath: z.string().min(1),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  dataVersion: z.string().min(1),
});

function ensureDir(dirPath: string): void {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

function parseArgs(argv: string[]): { opts: Map<string, string>; flags: Set<string> } {
  const opts = new Map<string, string>();
  const flags = new Set<string>();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const eq = arg.indexOf("=");
    if (eq > 0) {
      opts.set(arg.slice(0, eq), arg.slice(eq + 1));
    } else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
      opts.set(arg, argv[i + 1]);
      i += 1;
    } else {
      flags.add(arg);
    }
  }
  return { opts, flags };
}

function loadActiveCardDb() {
  const pointer = activeCardPointerSchema.parse(
    JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "data/cards-active.json"), "utf8")),
  );
  const dbRelPath = `data/${pointer.relativePath}`;
  const dbAbsPath = path.join(REPO_ROOT, dbRelPath);
  const actualSha = hashCardDatabase(dbAbsPath);
  if (actualSha !== pointer.sha256) {
    throw new Error(`Active card DB hash mismatch: expected ${pointer.sha256}, got ${actualSha}`);
  }
  const db = new Database(dbAbsPath, { readonly: true, fileMustExist: true });
  db.pragma("query_only = ON");
  const version = cardDatasetVersion(db);
  if (version !== pointer.dataVersion) {
    db.close();
    throw new Error(`Active card DB version mismatch: expected ${pointer.dataVersion}, got ${version}`);
  }
  return { pointer, dbRelPath, db, version };
}

function resolveDeckInputPath(deckId: string, decksRootAbs: string): string {
  const candidates = [
    path.join(decksRootAbs, deckId, "deck.txt"),
    path.join(decksRootAbs, `${deckId}.txt`),
    path.resolve(REPO_ROOT, deckId),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  throw new Error(`Unable to locate deck file for "${deckId}" under ${decksRootAbs}.`);
}

function resolveSpellbookCacheDir(deckId: string, deckOutDir: string, decksRootAbs: string, replayDirAbs: string | null): string | null {
  const candidates = [
    deckOutDir,
    ...(replayDirAbs ? [path.join(replayDirAbs, deckId)] : []),
    path.join(decksRootAbs, deckId),
    path.join(REPO_ROOT, ".runtime/analysis-v2/curated-100-v1/runs/new14-deepseek-flash-20261202", deckId),
    path.join(REPO_ROOT, ".runtime/analysis-v2/hard-10-dev-20261128/samples", deckId),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "spellbook-snapshot.json"))) {
      return dir;
    }
  }
  return null;
}

async function main(): Promise<void> {
  const { opts, flags } = parseArgs(process.argv.slice(2));

  const deckIds = (opts.get("--decks") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (deckIds.length === 0) {
    throw new Error("Missing required --decks <ID1,ID2,...> argument.");
  }

  const decksRootAbs = path.resolve(REPO_ROOT, opts.get("--decks-root") ?? ".runtime/analysis-v2/curated-100-v1/decks");
  const outDirAbs = path.resolve(REPO_ROOT, opts.get("--out-dir") ?? `.runtime/analysis-v2/phase2-full-chain-${new Date().toISOString().slice(0, 10)}`);
  const replayFromAbs = opts.get("--replay-from") ? path.resolve(REPO_ROOT, opts.get("--replay-from")!) : null;
  const precheckOnly = flags.has("--precheck-only");
  const resume = flags.has("--resume");
  const fetchSpellbook = flags.has("--fetch-spellbook");
  const continueOnError = flags.has("--continue-on-error");
  const catalogAbs = path.join(REPO_ROOT, CATALOG_REL);
  const policySha = opts.get("--policy-sha") ?? resolveCatalogPolicySha(catalogAbs);
  const maxOutputTokens = Number.parseInt(opts.get("--max-output-tokens") ?? "40000", 10);
  const timeoutMs = Number.parseInt(opts.get("--timeout-ms") ?? "480000", 10);
  const evaluatedAt = opts.get("--evaluated-at") ?? new Date().toISOString();

  const dotEnv = loadDotEnvLocal();
  const envGet = (key: string): string => process.env[key] ?? dotEnv[key] ?? "";

  let provider: OpenAICompatibleModelProvider | null = null;
  let modelSnapshot = "";
  if (!replayFromAbs && !precheckOnly) {
    const endpoint = opts.get("--endpoint") ?? (envGet("POX_LLM_CHAT_COMPLETIONS_URL") || envGet("LLM_ENDPOINT") || envGet("OPENAI_BASE_URL"));
    const apiKey = opts.get("--api-key") ?? (envGet("POX_LLM_API_KEY") || envGet("LLM_API_KEY") || envGet("OPENAI_API_KEY"));
    modelSnapshot = opts.get("--model") ?? (envGet("POX_LLM_MODEL") || envGet("LLM_MODEL"));
    const modelFamily = opts.get("--model-family") ?? (envGet("POX_LLM_MODEL_FAMILY") || envGet("LLM_MODEL_FAMILY") || modelSnapshot);
    const envJsonMode = envGet("POX_LLM_JSON_MODE");
    const envToolMode = envGet("POX_LLM_TOOL_MODE");
    const envReasoningSplit = envGet("POX_LLM_REASONING_SPLIT");
    const envTokenLimitParam = envGet("POX_LLM_TOKEN_LIMIT_PARAMETER");
    const toolMode = flags.has("--tool-mode") || envToolMode === "1" || envToolMode === "true";
    const jsonMode = toolMode ? false : (flags.has("--no-json-mode") ? false : (envJsonMode ? (envJsonMode === "1" || envJsonMode === "true") : true));
    const reasoningSplit = flags.has("--reasoning-split") || envReasoningSplit === "1" || envReasoningSplit === "true";
    const tokenLimitParameter = (opts.get("--token-limit-param") ?? (envTokenLimitParam || "max_tokens")) as "max_tokens" | "max_completion_tokens";

    if (!endpoint || !apiKey || !modelSnapshot) {
      throw new Error(
        "Live mode requires endpoint/apiKey/model via CLI flags or .env.local (POX_LLM_*). Use --replay-from <dir> or --precheck-only.",
      );
    }

    provider = new OpenAICompatibleModelProvider({
      endpoint,
      apiKey,
      model: modelSnapshot,
      modelFamily,
      jsonMode,
      toolMode,
      tokenLimitParameter,
      reasoningSplit,
    });
    console.log(`Configured live provider: host=${new URL(endpoint).host} model=${modelSnapshot} family=${modelFamily} jsonMode=${jsonMode} maxOutputTokens=${maxOutputTokens} timeoutMs=${timeoutMs}`);
  }

  const batchBudget: Partial<A31BatchBudget> = {
    maxItemsPerBatch: Number.parseInt(opts.get("--max-items-per-batch") ?? "8", 10),
    maxEstimatedInputTokens: Number.parseInt(opts.get("--max-batch-tokens") ?? "28000", 10),
    maxObligationsPerBatch: Number.parseInt(opts.get("--max-batch-obligations") ?? "56", 10),
  };

  ensureDir(outDirAbs);
  const { pointer, dbRelPath, db, version } = loadActiveCardDb();
  const cardRepo = createLocalCardRepository(version, db);
  const catalog = new SemanticLibraryCatalog(path.join(REPO_ROOT, CATALOG_REL));
  const scoreSelection = cardScoreSelectionSchema.parse(
    JSON.parse(fs.readFileSync(path.join(REPO_ROOT, SCORE_SELECTION_PATH), "utf8")),
  );
  const scoreWeightPolicy = cardScoreWeightPolicySchema.parse(
    JSON.parse(fs.readFileSync(path.join(REPO_ROOT, SCORE_WEIGHT_POLICY_PATH), "utf8")),
  );
  const scoreRepo = new CardScoreRepository(REPO_ROOT, scoreSelection);
  const packagePool = new CatalogVerifiedPackagePool();

  const summaryRows: Array<Record<string, unknown>> = [];

  try {
    for (const deckId of deckIds) {
      const deckOutDir = path.join(outDirAbs, deckId);
      ensureDir(deckOutDir);
      const tStart = performance.now();
      const timings: Record<string, number> = {};

      console.log(`\n=== [${deckId}] Starting unified Basic@9 -> Advanced@6 -> Review V46 -> Report V37 ===`);

      try {
      // 1. Intake & M1 (CURRENT_BASIC_WORKFLOW -> BasicAnalysisHandoff@9)
      const deckTxtPath = resolveDeckInputPath(deckId, decksRootAbs);
      const deckTxt = fs.readFileSync(deckTxtPath, "utf8");
      const ingested = ingestDeckSource({
        kind: "text",
        name: deckId,
        text: deckTxt,
        reference: path.relative(REPO_ROOT, deckTxtPath).replaceAll("\\", "/"),
      });
      const draft = resolveDeckDraft(ingested, version, cardRepo);
      const { validation } = validateCommanderDeckWithEvidenceV2(
        draft,
        COMMANDER_POLICY,
        evaluatedAt,
        { cardDataVersion: version },
      );
      if (!validation.validForAnalysis) {
        throw new Error(`Deck ${deckId} failed construction validation: ${validation.errors.map((e) => e.code).join(", ")}`);
      }
      const snapshot = buildResolvedDeckSnapshot({
        draft,
        validation,
        dataVersions: { cardData: version, commanderPolicy: COMMANDER_POLICY.version },
        createdAt: evaluatedAt,
      });

      const preFacts = extractCardFactsV2(snapshot, EXTRACTOR_VERSION);
      const intrinsicFacts = collectIntrinsicFacts(preFacts);
      const selection = catalog.selectForDeck({
        deckId,
        policySha,
        cardDataset: { relativePath: dbRelPath, sha256: pointer.sha256, dataVersion: version },
        facts: intrinsicFacts,
      });
      if (!selection.summary.completeForConsumption) {
        throw new Error(`Semantic catalog incomplete for ${deckId}: ${JSON.stringify(selection.summary)}`);
      }
      const consumed = readCatalogSelectionForConsumer({
        selection,
        facts: intrinsicFacts,
        consumer: generalCapabilityConsumer,
        packagePool,
      });
      const scoreRes = scoreRepo.scoreDeck(scoreDeckInput(snapshot), scoreWeightPolicy);
      const cardScores = createBasicCardScores(
        snapshot,
        { path: dbRelPath, sha256: pointer.sha256, version },
        scoreSelection,
        scoreRes,
      );

      const m1Path = path.join(deckOutDir, "m1-basic-v9.json");
      let basic: BasicAnalysisHandoffV9;
      if (resume && fs.existsSync(m1Path)) {
        const cachedBasic = basicAnalysisHandoffV9Schema.parse(JSON.parse(fs.readFileSync(m1Path, "utf8")));
        if (cachedBasic.snapshot.contentHash === snapshot.contentHash) {
          basic = cachedBasic;
          timings.m1Ms = 0;
          console.log(`[${deckId}] Resumed cached M1 Basic@9 from ${path.basename(m1Path)}`);
        } else {
          const tM1 = performance.now();
          const basicCompiled = compileWorkflow(CURRENT_BASIC_WORKFLOW, createCurrentBasicRegistry());
          const basicExec = await executeWorkflow(
            basicCompiled,
            {
              draft,
              snapshot,
              commanderPolicy: COMMANDER_POLICY,
              evaluatedAt,
              extractorVersion: EXTRACTOR_VERSION,
              intrinsicCapabilities: consumed.intrinsicCapabilities,
              semanticDependenciesBySource: consumed.semanticDependenciesBySource,
              manaModel: "producer-aware",
              manaPolicyVersion: "mana-v2@2.2.0",
              cardScores,
            },
            {
              clock: new SystemClock(),
              checkpoints: new InMemoryCheckpointStore(),
              runs: new InMemoryRunStore(),
            },
          );
          basic = basicAnalysisHandoffV9Schema.parse(basicExec.values.basicHandoff);
          timings.m1Ms = Math.round(performance.now() - tM1);
          writeJsonAtomic(m1Path, basic);
        }
      } else {
        const tM1 = performance.now();
        const basicCompiled = compileWorkflow(CURRENT_BASIC_WORKFLOW, createCurrentBasicRegistry());
        const basicExec = await executeWorkflow(
          basicCompiled,
          {
            draft,
            snapshot,
            commanderPolicy: COMMANDER_POLICY,
            evaluatedAt,
            extractorVersion: EXTRACTOR_VERSION,
            intrinsicCapabilities: consumed.intrinsicCapabilities,
            semanticDependenciesBySource: consumed.semanticDependenciesBySource,
            manaModel: "producer-aware",
            manaPolicyVersion: "mana-v2@2.2.0",
            cardScores,
          },
          {
            clock: new SystemClock(),
            checkpoints: new InMemoryCheckpointStore(),
            runs: new InMemoryRunStore(),
          },
        );
        basic = basicAnalysisHandoffV9Schema.parse(basicExec.values.basicHandoff);
        timings.m1Ms = Math.round(performance.now() - tM1);
        writeJsonAtomic(m1Path, basic);
      }

      // Load or capture Spellbook snapshot + V2 metadata
      const sbDir = resolveSpellbookCacheDir(deckId, deckOutDir, decksRootAbs, replayFromAbs);
      let spellbookSource: ReturnType<typeof externalComboProcedureSnapshotSchema.parse>;
      let spellbookMetadata: SpellbookVariantMetadataSnapshot | null = null;

      if (sbDir && !fetchSpellbook) {
        const sbRaw = JSON.parse(fs.readFileSync(path.join(sbDir, "spellbook-snapshot.json"), "utf8"));
        spellbookSource = externalComboProcedureSnapshotSchema.parse(sbRaw);
        if (spellbookSource.sourceDeckSnapshotHash !== snapshot.contentHash) {
          throw new Error(
            `Spellbook snapshot hash mismatch for ${deckId}: cached=${spellbookSource.sourceDeckSnapshotHash} vs current=${snapshot.contentHash}. Re-run with --fetch-spellbook.`,
          );
        }
        const metaPath = path.join(sbDir, "spellbook-metadata.json");
        if (fs.existsSync(metaPath)) {
          spellbookMetadata = validateSpellbookMetadataSnapshotIntegrity(
            JSON.parse(fs.readFileSync(metaPath, "utf8")),
            snapshot.contentHash,
          );
        }
      } else {
        const sbClient = createSpellbookV2HttpSource({
          apiContractVersion: SPELLBOOK_METADATA_CAPTURE_CONTRACT.apiContractVersion,
          apiSchemaSha256: SPELLBOOK_METADATA_CAPTURE_CONTRACT.apiSchemaSha256,
          userAgent: "pox-commander-analysis-dev/0.1 (local-eval)",
          timeoutMs: 30_000,
          maximumResponseBytes: 8_388_608,
          maximumIncludedRecords: 512,
        });
        const captured = await sbClient.capture(createD13DeckIdentity(snapshot));
        spellbookSource = captured.snapshot;
        spellbookMetadata = captured.metadata;
      }
      writeJsonAtomic(path.join(deckOutDir, "spellbook-snapshot.json"), spellbookSource);
      if (spellbookMetadata) {
        writeJsonAtomic(path.join(deckOutDir, "spellbook-metadata.json"), spellbookMetadata);
      }

      if (precheckOnly) {
        const preRow = {
          deckId,
          status: "precheck-passed",
          commander: snapshot.commanders.map((c) => c.name).join(" / "),
          basicSchema: basic.schemaVersion,
          snapshotHash: snapshot.contentHash.slice(0, 16),
          spellbookRecords: spellbookSource.procedures.length,
          hasSpellbookMetadata: spellbookMetadata !== null,
          m1Ms: timings.m1Ms,
        };
        summaryRows.push(preRow);
        console.log(JSON.stringify(preRow));
        continue;
      }

      // 2. M2 (CURRENT_PHASE2_ADVANCED_WORKFLOW = ADVANCED_WORKFLOW_V5 -> AdvancedAnalysisHandoff@6)
      // Run S-24 and [S-21 || D-13->S-23] -> S-25 concurrently with immediate per-stage disk checkpointing
      // so a failure in one branch never discards already-paid live artifacts from the sibling branch.
      const tM2 = performance.now();
      const s24Path = path.join(deckOutDir, "s24-live-response.json");
      const s25Path = path.join(deckOutDir, "s25-discovery.json");

      const toS24ImportPayload = (cand: ReturnType<typeof initialPlanCandidatesV2Schema.parse>): InitialPlanResponseV2 =>
        initialPlanResponseV2Schema.parse({
          schemaVersion: "InitialPlanResponse@2",
          phases: cand.phases.map((p) => ({
            phase: p.phase,
            description: p.description,
            evidence: p.evidence.map((e) => ({
              oracleId: e.oracleId,
              definitionId: e.definitionId,
              pointer: e.pointer,
            })),
          })),
          paths: cand.paths.map((p) => ({
            description: p.description,
            commanderDependence: p.commanderDependence,
            requiredZones: p.requiredZones,
            actions: p.actions,
            interruptions: p.interruptions,
            recovery: p.recovery,
            ...(p.targetTurnWindow ? { targetTurnWindow: p.targetTurnWindow } : {}),
            ...(p.manaThreshold !== undefined ? { manaThreshold: p.manaThreshold } : {}),
            ...(p.mechanismTags ? { mechanismTags: p.mechanismTags } : {}),
            ...(p.keySlotOracleIds ? { keySlotOracleIds: p.keySlotOracleIds } : {}),
            evidence: p.evidence.map((e) => ({
              oracleId: e.oracleId,
              definitionId: e.definitionId,
              pointer: e.pointer,
            })),
          })),
          ...(cand.mulliganGuide
            ? {
              mulliganGuide: {
                ...cand.mulliganGuide,
                evidence: cand.mulliganGuide.evidence.map((e) => ({
                  oracleId: e.oracleId,
                  definitionId: e.definitionId,
                  pointer: e.pointer,
                })),
              },
            }
            : {}),
        });

      let savedS24: InitialPlanResponseV2;
      let savedS25: S25EngineDiscoveryResult;
      let s24TokUsage: { input: number; output: number } | null = null;

      if (replayFromAbs) {
        const prevM2Path = path.join(replayFromAbs, deckId, "m2-advanced-v6.json");
        const prevM2 = advancedAnalysisHandoffV6Schema.parse(JSON.parse(fs.readFileSync(prevM2Path, "utf8")));
        savedS24 = toS24ImportPayload(prevM2.initialPlan);
        savedS25 = s25EngineDiscoveryResultSchema.parse(prevM2.discoveredEngines);
      } else {
        const mechanisms = buildMechanismsV2(basic);
        const retrieval = retrieveComboCandidatesV3(basic.snapshot, basic.cardFacts, spellbookSource);
        const knownCombos = evaluateCombosDeterministicallyV3(retrieval, spellbookMetadata);

        const loadOrRunS24 = async (): Promise<InitialPlanResponseV2> => {
          if (resume && fs.existsSync(s24Path)) {
            const cached = JSON.parse(fs.readFileSync(s24Path, "utf8")) as {
              snapshotHash?: string;
              initialPlan?: unknown;
              tokenUsage?: { input: number; output: number };
            };
            if (cached.snapshotHash === snapshot.contentHash && cached.initialPlan) {
              s24TokUsage = cached.tokenUsage ?? null;
              console.log(`[${deckId}] Resumed cached S-24 from ${path.basename(s24Path)}`);
              return toS24ImportPayload(initialPlanCandidatesV2Schema.parse(cached.initialPlan));
            }
          }
          const tS24 = performance.now();
          const res = await executeS24WithModelProvider({
            basic,
            provider: provider!,
            modelSnapshot,
            maximumOutputTokens: maxOutputTokens,
            timeoutMs,
          });
          timings.s24Ms = Math.round(performance.now() - tS24);
          s24TokUsage = res.providerResponse.tokenUsage ?? null;
          writeJsonAtomic(s24Path, {
            snapshotHash: snapshot.contentHash,
            modelSnapshot,
            tokenUsage: s24TokUsage,
            durationMs: timings.s24Ms,
            initialPlan: res.initialPlan,
          });
          console.log(`[${deckId}] S-24 live succeeded in ${(timings.s24Ms / 1000).toFixed(1)}s (paths=${res.initialPlan.paths.length}, tok=${s24TokUsage?.input ?? 0}/${s24TokUsage?.output ?? 0})`);
          return toS24ImportPayload(res.initialPlan);
        };

        const expectedS25Req = buildS25DiscoveryRequest(basic, mechanisms, knownCombos);
        const loadOrRunS25 = async (): Promise<S25EngineDiscoveryResult> => {
          if (resume && fs.existsSync(s25Path)) {
            const cached = s25EngineDiscoveryResultSchema.parse(JSON.parse(fs.readFileSync(s25Path, "utf8")));
            if (
              cached.snapshotHash === snapshot.contentHash &&
              cached.basicHandoffHash === expectedS25Req.basicHandoffHash &&
              cached.requestHash === expectedS25Req.requestHash
            ) {
              console.log(`[${deckId}] Resumed cached S-25 from ${path.basename(s25Path)} (packages=${cached.packages.length})`);
              return cached;
            }
          }
          const tS25 = performance.now();
          const res = await executeS25WithModelProvider({
            basic,
            mechanisms,
            knownCombos,
            provider: provider!,
            modelSnapshot,
            maximumOutputTokens: maxOutputTokens,
            timeoutMs,
          });
          timings.s25Ms = Math.round(performance.now() - tS25);
          writeJsonAtomic(s25Path, res.discovery);
          console.log(`[${deckId}] S-25 live succeeded in ${(timings.s25Ms / 1000).toFixed(1)}s (packages=${res.discovery.packages.length}, tok=${res.discovery.provenance.tokenUsage?.input ?? 0}/${res.discovery.provenance.tokenUsage?.output ?? 0})`);
          return res.discovery;
        };

        const [s24Settled, s25Settled] = await Promise.allSettled([loadOrRunS24(), loadOrRunS25()]);
        if (s24Settled.status === "rejected") throw s24Settled.reason;
        if (s25Settled.status === "rejected") throw s25Settled.reason;
        savedS24 = s24Settled.value;
        savedS25 = s25Settled.value;
      }

      const m2Registry = createAdvancedV4Registry({
        roleAware: true,
        comboEvaluationMode: "deterministic-spellbook-v1",
        spellbookMetadata,
        initialPlanImporter: () => savedS24,
        engineDiscoveryImporter: () => savedS25,
      });
      const m2Compiled = compileWorkflow(CURRENT_PHASE2_ADVANCED_WORKFLOW, m2Registry);
      const m2Exec = await executeWorkflow(
        m2Compiled,
        { basic, comboSource: spellbookSource },
        {
          clock: new SystemClock(),
          checkpoints: new InMemoryCheckpointStore(),
          runs: new InMemoryRunStore(),
        },
      );
      const advanced: AdvancedAnalysisHandoffV6 = advancedAnalysisHandoffV6Schema.parse(m2Exec.values.advancedHandoff);
      timings.m2Ms = Math.round(performance.now() - tM2);
      writeJsonAtomic(path.join(deckOutDir, "m2-advanced-v6.json"), advanced);
      writeJsonAtomic(s25Path, advanced.discoveredEngines);
      console.log(`[${deckId}] M2 complete in ${(timings.m2Ms / 1000).toFixed(1)}s: s25Packages=${advanced.discoveredEngines.packages.length}, s24Paths=${advanced.initialPlan.paths.length}`);

      // 3. M3 (CURRENT_PHASE2_REVIEW_WORKFLOW = REVIEW_WORKFLOW_V46 + Dec 14, 2026 Bracket rules)
      const tM3 = performance.now();
      const a31SubPath = path.join(deckOutDir, "a31-batched-submission.json");
      let batchedSubmission: A31BatchedReviewSubmission;
      if (replayFromAbs) {
        const subPath = path.join(replayFromAbs, deckId, "a31-batched-submission.json");
        batchedSubmission = a31BatchedReviewSubmissionSchema.parse(JSON.parse(fs.readFileSync(subPath, "utf8")));
      } else if (resume && fs.existsSync(a31SubPath)) {
        batchedSubmission = a31BatchedReviewSubmissionSchema.parse(JSON.parse(fs.readFileSync(a31SubPath, "utf8")));
        console.log(`[${deckId}] Resumed cached A-31 submission from ${path.basename(a31SubPath)}`);
      } else {
        const a31BatchDir = path.join(deckOutDir, "a31-batches");
        const cachedBatches: A31BatchResponsePackage[] = [];
        if (resume && fs.existsSync(a31BatchDir)) {
          for (const fname of fs.readdirSync(a31BatchDir).sort()) {
            if (!fname.endsWith(".json")) continue;
            try {
              const parsed = a31BatchResponsePackageSchema.parse(
                JSON.parse(fs.readFileSync(path.join(a31BatchDir, fname), "utf8")),
              );
              cachedBatches.push(parsed);
            } catch {
              // Ignore corrupted or stale partial batch file; executeA31BatchedWithModelProvider also checks batchPlanHash.
            }
          }
        }
        const a31Live = await executeA31BatchedWithModelProvider({
          basic,
          advanced,
          provider: provider!,
          modelSnapshot,
          budget: batchBudget,
          maximumOutputTokens: maxOutputTokens,
          timeoutMs,
          cachedBatches,
          onBatchComplete: ({ batchIndex, totalBatches, batchId, resumed, pkg }) => {
            if (!resumed) {
              writeJsonAtomic(path.join(a31BatchDir, `${String(batchIndex + 1).padStart(2, "0")}-${batchId}.json`), pkg);
            }
            const tok = pkg.provenance.tokenUsage;
            const dur = pkg.provenance.durationMs !== undefined ? `${(pkg.provenance.durationMs / 1000).toFixed(1)}s` : "n/a";
            console.log(
              `[${deckId}] A-31 batch ${batchIndex + 1}/${totalBatches} (${batchId}) ${resumed ? "resumed" : "live"} ` +
              `decisions=${pkg.draft.decisions.length} dur=${dur}${tok ? ` tok=${tok.input}/${tok.output}` : ""}`,
            );
          },
        });
        batchedSubmission = a31Live.submission;
        writeJsonAtomic(path.join(deckOutDir, "a31-batch-plan.json"), {
          requestPacketHash: a31Live.requestPacket.requestPacketHash,
          batchPlan: a31Live.batchPlan,
        });
        writeJsonAtomic(a31SubPath, batchedSubmission);
        console.log(`[${deckId}] A-31 batched audit complete: batches=${a31Live.batchPlan.batches.length}`);
      }

      const m3Result = await runUnifiedPhase2ReviewWorkflow({
        basic,
        advanced,
        roleAware: true,
        policies: createModule3PolicyBundle20261214(true),
        batchBudget,
        batchedReviewSubmission: batchedSubmission,
      });
      timings.m3Ms = Math.round(performance.now() - tM3);
      writeJsonAtomic(path.join(deckOutDir, "m3-handoff-v46.json"), m3Result.handoff);

      // 4. M4 (CURRENT_PHASE2_REPORT_WORKFLOW = REPORT_WORKFLOW_V37)
      const tM4 = performance.now();
      const m4Result = await runUnifiedPhase2ReportWorkflow({
        basic,
        advanced,
        reviewHandoff: m3Result.handoff,
        roleAware: true,
      });
      timings.m4Ms = Math.round(performance.now() - tM4);

      const unlockCheck = verifyAssistantPackUnlock(m4Result.handoff.assistantPack, snapshot.contentHash);
      if (!unlockCheck.unlocked) {
        throw new Error(`Assistant pack unlock guard failed for ${deckId}: ${unlockCheck.reason}`);
      }

      writeJsonAtomic(path.join(deckOutDir, "m4-handoff-v37.json"), m4Result.handoff);
      fs.writeFileSync(path.join(deckOutDir, "report-v37.md"), m4Result.handoff.reportMarkdown, "utf8");

      timings.totalMs = Math.round(performance.now() - tStart);
      const b = m3Result.handoff.internal.bracketAssessment;
      const p = m3Result.handoff.internal.powerEstimate;
      const batchSummary = m3Result.handoff.internal.reviewResult.batchAuditSummary;
      const s25Tok = advanced.discoveredEngines.provenance.tokenUsage;
      const a31TokIn = (batchSummary?.batches ?? []).reduce((s, bt) => s + (bt.tokenUsage?.input ?? 0), 0);
      const a31TokOut = (batchSummary?.batches ?? []).reduce((s, bt) => s + (bt.tokenUsage?.output ?? 0), 0);
      const row = {
        deckId,
        status: "passed",
        commander: snapshot.commanders.map((c) => c.name).join(" / "),
        basicSchema: basic.schemaVersion,
        bracketPolicy: b.policySnapshotId,
        power: p.pointEstimate,
        powerInterval: [p.interval.low, p.interval.high],
        bracket: `B${b.recommendedBracket}(F${b.floorBracket})`,
        gameChangers: b.gameChangerCount,
        permanentFastManaGC: b.permanentFastManaGameChangerCount ?? 0,
        s25Packages: advanced.discoveredEngines.packages.length,
        s25WithSlotGroups: advanced.discoveredEngines.packages.filter((pkg) => (pkg.slotGroups?.length ?? 0) > 0).length,
        acceptedEngines: m3Result.handoff.internal.finalLedger.acceptedDiscoveredEngines?.length ?? 0,
        prerequisiteCorrections: m3Result.handoff.internal.finalLedger.comboPrerequisiteCorrections?.length ?? 0,
        a31Batches: batchSummary?.batchCount ?? 0,
        tokens: {
          s24: s24TokUsage,
          s25: s25Tok ?? null,
          a31: { input: a31TokIn, output: a31TokOut },
        },
        privacyVerifiedZeroLeaks: m4Result.handoff.privacyVerifiedZeroLeaks,
        timings,
      };
      writeJsonAtomic(path.join(deckOutDir, "telemetry.json"), row);
      summaryRows.push(row);
      console.log(JSON.stringify(row));
      } catch (deckErr) {
        const message = deckErr instanceof Error ? deckErr.message : String(deckErr);
        const errDetails = (deckErr as { details?: Record<string, unknown>; cause?: { details?: Record<string, unknown> } })?.details
          ?? (deckErr as { cause?: { details?: Record<string, unknown> } })?.cause?.details;
        if (errDetails && typeof errDetails.rawContent === "string" && errDetails.rawContent.length > 0) {
          fs.writeFileSync(path.join(deckOutDir, "failed-raw-content.txt"), errDetails.rawContent, "utf8");
        }
        const failRow = {
          deckId,
          status: "failed",
          error: message,
          ...(errDetails?.issues ? { issues: errDetails.issues } : {}),
          ...(errDetails?.finishReason ? { finishReason: errDetails.finishReason, completionTokens: errDetails.completionTokens, reasoningLength: errDetails.reasoningLength } : {}),
          timings: { ...timings, totalMs: Math.round(performance.now() - tStart) },
        };
        writeJsonAtomic(path.join(deckOutDir, "failure.json"), {
          ...failRow,
          stack: deckErr instanceof Error ? deckErr.stack : undefined,
        });
        summaryRows.push(failRow);
        console.error(`[${deckId}] FAILED:`, message, errDetails?.issues ? JSON.stringify(errDetails.issues).slice(0, 800) : "");
        if (!continueOnError) {
          throw deckErr;
        }
      }
    }

    writeJsonAtomic(path.join(outDirAbs, "summary.json"), {
      completedAt: new Date().toISOString(),
      mode: precheckOnly ? "precheck-only" : replayFromAbs ? "deterministic-replay" : "live-provider",
      model: modelSnapshot || null,
      bracketPolicySnapshot: "commander-brackets-2026-12-14",
      decks: summaryRows,
    });
  } finally {
    catalog.close();
    db.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
