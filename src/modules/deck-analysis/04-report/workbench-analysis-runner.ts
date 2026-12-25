import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { getDb } from "@/lib/cards";
import { hashCardDatabase } from "@/lib/card-dataset-location";
import {
  InMemoryCheckpointStore,
  InMemoryRunStore,
  SystemClock,
  compileWorkflow,
  executeWorkflow,
} from "@/lib/workflow/engine";
import {
  createConfiguredModelProvider,
  inspectModelProviderEnvironment,
} from "@/lib/workflow/model-provider-config";
import { ModelProviderError } from "@/lib/workflow/model-provider-contracts";
import { recordLocalFeedback } from "@/lib/workflow/feedback-recorder";
import type { CommanderPolicy } from "@/lib/workflow/contracts";
import { ingestDeckSource } from "@/lib/workflow/nodes/i01-deck-ingest";
import { createLocalCardRepository, resolveDeckDraft } from "@/lib/workflow/nodes/i02-card-resolve";
import { buildResolvedDeckSnapshot } from "@/lib/workflow/nodes/i04-snapshot-build";
import { collectIntrinsicFacts } from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import { createD13DeckIdentity } from "@/lib/analysis-v2/combo-retrieval-v2";
import { extractCardFactsV2 } from "@/modules/data-foundation/card-facts-v2";
import {
  CatalogVerifiedPackagePool,
  readDeckCapabilitiesWithSemanticSource,
} from "@/modules/data-foundation/semantics/catalog-consumer";
import type { ForgeSemanticSourceMode } from "@/modules/data-foundation/forge-compiler/contracts";
import { resolveDefaultForgeCatalogPath } from "@/modules/data-foundation/forge-compiler/forge-catalog-store";
import {
  DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
  DEFAULT_ANALYSIS_COMMANDER_POLICY_VERSION,
} from "../01-basic-analysis/analysis-deck-key";
import {
  resolveAndComputeAnalysisDeckKey,
  type DeckNameQuantityEntry,
  type ServerAnalysisDeckResolution,
} from "../01-basic-analysis/analysis-deck-key-server";
import {
  basicAnalysisHandoffV9Schema,
  type BasicAnalysisHandoffV9,
} from "../01-basic-analysis/basic-v2";
import { validateCommanderDeckWithEvidenceV2 } from "../01-basic-analysis/construction-v2";
import { generalCapabilityConsumer } from "../01-basic-analysis/foundation-nodes";
import {
  CURRENT_BASIC_WORKFLOW,
  createCurrentBasicRegistry,
} from "../01-basic-analysis/workflow-v2";
import {
  SPELLBOOK_METADATA_CAPTURE_CONTRACT,
  createSpellbookV2HttpSource,
} from "../02-advanced-analysis/combos/spellbook-metadata-v2";
import {
  evaluateCombosDeterministicallyV3,
  retrieveComboCandidatesV3,
} from "../02-advanced-analysis/combos/combo-v2";
import {
  buildS25DiscoveryRequest,
  executeS25WithModelProvider,
  s25EngineDiscoveryResultSchema,
  type S25EngineDiscoveryResult,
} from "../02-advanced-analysis/engine-discovery/engine-discovery-v1";
import {
  executeS24WithModelProvider,
  initialPlanCandidatesV2Schema,
  initialPlanResponseV2Schema,
  type InitialPlanResponseV2,
} from "../02-advanced-analysis/initial-plan/plan-v2";
import { buildMechanismsV2 } from "../02-advanced-analysis/synergies/mechanism-engine-v2";
import {
  CURRENT_PHASE2_ADVANCED_WORKFLOW,
  advancedAnalysisHandoffV6Schema,
  createAdvancedV4Registry,
} from "../02-advanced-analysis/workflow-v2";
import {
  createModule3PolicyBundle20261214,
  executeA31BatchedWithModelProvider,
  runUnifiedPhase2ReviewWorkflow,
} from "../03-review-and-evaluation";
import {
  a31BatchResponsePackageSchema,
  type A31BatchResponsePackage,
} from "../03-review-and-evaluation/audit/discovered-engine-audit";
import type { Module4Handoff } from "./contracts";
import { verifyAssistantPackUnlock } from "./assistant-pack-v2";
import { compareReportsV2 } from "./version-diff-v2";
import { runUnifiedPhase2ReportWorkflow } from "./workflow-v2";
import {
  getWorkbenchAnalysisStore,
  type WorkbenchAnalysisExecutionKind,
  type WorkbenchAnalysisRunRecord,
  type WorkbenchAnalysisStage,
  type WorkbenchAnalysisStore,
} from "./workbench-analysis-store";

const COMMANDER_POLICY: CommanderPolicy = {
  version: DEFAULT_ANALYSIS_COMMANDER_POLICY_VERSION,
  format: "commander",
  effectiveFrom: "2026-01-01T00:00:00.000Z",
  effectiveThrough: null,
  deckSize: 100,
  maximumCommanders: 2,
  bannedOracleIds: [],
};

const EXTRACTOR_VERSION = "1.3.0";

export type WorkbenchAnalysisRequest = {
  deckName: string;
  commanders: readonly DeckNameQuantityEntry[];
  mainboard: readonly DeckNameQuantityEntry[];
  parentRunId?: string | null;
};

export type WorkbenchAnalysisExecutorContext = {
  runId: string;
  deckName: string;
  resolution: ServerAnalysisDeckResolution;
  onStage: (stage: Exclude<WorkbenchAnalysisStage, "complete" | "failed">) => void;
};

export type WorkbenchAnalysisExecutor = (
  ctx: WorkbenchAnalysisExecutorContext,
) => Promise<{ snapshotHash: string; handoff: Module4Handoff }>;

function resolveCatalogPolicySha(catalogAbsPath: string): string {
  const ro = new Database(catalogAbsPath, { readonly: true, fileMustExist: true });
  try {
    const row = ro
      .prepare("SELECT policy_sha FROM policies ORDER BY registered_at DESC LIMIT 1")
      .get() as { policy_sha?: string } | undefined;
    if (!row?.policy_sha) {
      throw new Error("The local semantic catalog does not contain a registered reuse policy.");
    }
    return row.policy_sha;
  } finally {
    ro.close();
  }
}

function resolveActiveCardPointer(repoRoot: string): {
  relativePath: string;
  sha256: string;
  dataVersion: string;
} {
  const pointerPath = path.join(repoRoot, "data", "cards-active.json");
  if (!fs.existsSync(pointerPath)) {
    throw new Error("Active card dataset pointer (data/cards-active.json) is missing.");
  }
  const pointer = JSON.parse(fs.readFileSync(pointerPath, "utf8")) as {
    relativePath?: string;
    sha256?: string;
    dataVersion?: string;
  };
  if (!pointer.relativePath || !pointer.sha256 || !pointer.dataVersion) {
    throw new Error("Active card dataset pointer is invalid.");
  }
  const dbRelPath = `data/${pointer.relativePath}`;
  const dbAbsPath = path.join(repoRoot, dbRelPath);
  const actualSha = hashCardDatabase(dbAbsPath);
  if (actualSha !== pointer.sha256) {
    throw new Error("Active card dataset checksum mismatch.");
  }
  return { relativePath: dbRelPath, sha256: pointer.sha256, dataVersion: pointer.dataVersion };
}

/**
 * Default live M1-M4 executor for the unified workbench pipeline:
 * Basic@9 -> Advanced@6 (S-24 + S-25 + deterministic S-21 & D-13/S-23) -> Review V46 -> Report V37.
 * Strictly fail-fast when provider, semantic catalog, Spellbook, or validation fails.
 */
export async function executeUnifiedWorkbenchAnalysis(
  ctx: WorkbenchAnalysisExecutorContext,
): Promise<{ snapshotHash: string; handoff: Module4Handoff }> {
  const readiness = inspectModelProviderEnvironment(process.env);
  if (!readiness.enabled || !readiness.ready || !readiness.model) {
    throw new ModelProviderError(
      "MODEL_PROVIDER_UNAVAILABLE",
      `Analysis requires a configured server LLM provider (${readiness.reason ?? "not enabled"}).`,
    );
  }
  const provider = createConfiguredModelProvider(process.env);
  if (!provider) {
    throw new ModelProviderError(
      "MODEL_PROVIDER_UNAVAILABLE",
      "The configured LLM provider could not be initialized.",
    );
  }
  const modelSnapshot = readiness.model;
  const repoRoot = fs.realpathSync(process.cwd());
  const catalogPath = process.env.POX_SEMANTIC_CATALOG_PATH
    ? path.resolve(process.env.POX_SEMANTIC_CATALOG_PATH)
    : path.join(repoRoot, ".runtime", "analysis-v2", "semantic-library", "catalog-v1.sqlite");
  const forgeCatalogPath = process.env.POX_FORGE_SEMANTIC_CATALOG_PATH
    ? path.resolve(process.env.POX_FORGE_SEMANTIC_CATALOG_PATH)
    : resolveDefaultForgeCatalogPath(repoRoot);
  const envSource = process.env.POX_SEMANTIC_SOURCE as ForgeSemanticSourceMode | undefined;
  const semanticSource: ForgeSemanticSourceMode =
    envSource === "legacy-catalog" ||
    envSource === "forge-ir" ||
    envSource === "forge-with-legacy-fallback"
      ? envSource
      : fs.existsSync(forgeCatalogPath)
        ? "forge-with-legacy-fallback"
        : "legacy-catalog";
  if (semanticSource === "legacy-catalog" && !fs.existsSync(catalogPath)) {
    throw new Error(
      "Local semantic catalog (catalog-v1.sqlite) is unavailable. Prepare the semantic library before running full analysis.",
    );
  }
  if (semanticSource !== "legacy-catalog" && !fs.existsSync(forgeCatalogPath)) {
    throw new Error(
      "Local Forge semantic catalog (forge-catalog-v1.sqlite) is unavailable. Build it via scripts/build-forge-semantic-catalog.ts.",
    );
  }

  const db = getDb();
  if (!db) throw new Error("The local card database is unavailable.");
  const pointer = resolveActiveCardPointer(repoRoot);
  if (pointer.dataVersion !== ctx.resolution.cardDataVersion) {
    throw new Error("Active card dataset version changed while starting analysis.");
  }

  ctx.onStage("resolving");
  const evaluatedAt = new Date().toISOString();
  const canonicalSourceId = `workbench:${ctx.resolution.analysisDeckKey}`;
  const ingested = ingestDeckSource({
    kind: "text",
    name: `deck:${ctx.resolution.analysisDeckKey.slice(0, 12)}`,
    text: ctx.resolution.canonicalDeckText,
    reference: canonicalSourceId,
  });
  const cardRepo = createLocalCardRepository(ctx.resolution.cardDataVersion, db);
  const draft = resolveDeckDraft(ingested, ctx.resolution.cardDataVersion, cardRepo);
  const { validation } = validateCommanderDeckWithEvidenceV2(
    draft,
    COMMANDER_POLICY,
    evaluatedAt,
    { cardDataVersion: ctx.resolution.cardDataVersion },
  );
  if (!validation.validForAnalysis) {
    throw new Error(
      `Deck failed Commander construction validation: ${validation.errors.map((e) => e.message).join("; ")}`,
    );
  }
  const snapshot = buildResolvedDeckSnapshot({
    draft,
    validation,
    dataVersions: {
      cardData: ctx.resolution.cardDataVersion,
      commanderPolicy: COMMANDER_POLICY.version,
    },
    createdAt: evaluatedAt,
  });

  ctx.onStage("basic");
  const preFacts = extractCardFactsV2(snapshot, EXTRACTOR_VERSION);
  const intrinsicFacts = collectIntrinsicFacts(preFacts);
  const packagePool = new CatalogVerifiedPackagePool();
  const legacyPolicySha = fs.existsSync(catalogPath)
    ? resolveCatalogPolicySha(catalogPath)
    : undefined;
  const consumed = readDeckCapabilitiesWithSemanticSource({
    semanticSource,
    deckId: canonicalSourceId,
    facts: intrinsicFacts,
    consumer: generalCapabilityConsumer,
    repoRoot,
    forgeCatalogPath,
    legacyCatalogPath: catalogPath,
    legacyPolicySha,
    cardDataset: {
      relativePath: pointer.relativePath,
      sha256: pointer.sha256,
      dataVersion: ctx.resolution.cardDataVersion,
    },
    packagePool,
  });
  const basicCompiled = compileWorkflow(
    CURRENT_BASIC_WORKFLOW,
    createCurrentBasicRegistry({ forgeCardsByOracle: consumed.forgeCardsByOracle }),
  );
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
      cardScores: null,
    },
    {
      clock: new SystemClock(),
      checkpoints: new InMemoryCheckpointStore(),
      runs: new InMemoryRunStore(),
    },
  );
  const basic: BasicAnalysisHandoffV9 = basicAnalysisHandoffV9Schema.parse(
    basicExec.values.basicHandoff,
  );

  ctx.onStage("advanced");
  const stageCacheDir = path.join(repoRoot, ".runtime", "workbench-stage-cache", snapshot.contentHash);
  const writeStageCache = (fileName: string, data: unknown) => {
    try {
      fs.mkdirSync(stageCacheDir, { recursive: true });
      fs.writeFileSync(path.join(stageCacheDir, fileName), `${JSON.stringify(data)}\n`, "utf8");
    } catch {
      // Cache write failure must not abort analysis.
    }
  };
  const sbClient = createSpellbookV2HttpSource({
    apiContractVersion: SPELLBOOK_METADATA_CAPTURE_CONTRACT.apiContractVersion,
    apiSchemaSha256: SPELLBOOK_METADATA_CAPTURE_CONTRACT.apiSchemaSha256,
    userAgent: "pox-commander-analysis/0.1 (local-workbench)",
    timeoutMs: 30_000,
    maximumResponseBytes: 8_388_608,
    maximumIncludedRecords: 512,
  });
  const captured = await sbClient.capture(createD13DeckIdentity(snapshot));
  const mechanisms = buildMechanismsV2(basic, {
    forgeCardsByOracle: consumed.forgeCardsByOracle,
  });
  const retrieval = retrieveComboCandidatesV3(basic.snapshot, basic.cardFacts, captured.snapshot);
  const knownCombos = evaluateCombosDeterministicallyV3(retrieval, captured.metadata);

  const toS24ImportPayload = (
    s24Cand: ReturnType<typeof initialPlanCandidatesV2Schema.parse>,
  ): InitialPlanResponseV2 =>
    initialPlanResponseV2Schema.parse({
      schemaVersion: "InitialPlanResponse@2",
      phases: s24Cand.phases.map((p) => ({
        phase: p.phase,
        description: p.description,
        evidence: p.evidence.map((e) => ({
          oracleId: e.oracleId,
          definitionId: e.definitionId,
          pointer: e.pointer,
        })),
      })),
      paths: s24Cand.paths.map((p) => ({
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
      ...(s24Cand.mulliganGuide
        ? {
            mulliganGuide: {
              ...s24Cand.mulliganGuide,
              evidence: s24Cand.mulliganGuide.evidence.map((e) => ({
                oracleId: e.oracleId,
                definitionId: e.definitionId,
                pointer: e.pointer,
              })),
            },
          }
        : {}),
    });

  const s24CachePath = path.join(stageCacheDir, "s24.json");
  const loadOrRunS24 = async (): Promise<InitialPlanResponseV2> => {
    if (fs.existsSync(s24CachePath)) {
      try {
        const cached = JSON.parse(fs.readFileSync(s24CachePath, "utf8")) as {
          snapshotHash?: string;
          modelSnapshot?: string;
          initialPlan?: unknown;
        };
        if (
          cached.snapshotHash === snapshot.contentHash &&
          cached.modelSnapshot === modelSnapshot &&
          cached.initialPlan
        ) {
          return toS24ImportPayload(initialPlanCandidatesV2Schema.parse(cached.initialPlan));
        }
      } catch {
        // Ignore invalid stage cache and run fresh.
      }
    }
    const res = await executeS24WithModelProvider({
      basic,
      provider,
      modelSnapshot,
      maximumOutputTokens: 40_000,
      timeoutMs: 480_000,
    });
    writeStageCache("s24.json", {
      snapshotHash: snapshot.contentHash,
      modelSnapshot,
      initialPlan: res.initialPlan,
    });
    return toS24ImportPayload(res.initialPlan);
  };

  const expectedS25Req = buildS25DiscoveryRequest(basic, mechanisms, knownCombos);
  const s25CachePath = path.join(stageCacheDir, "s25.json");
  const loadOrRunS25 = async (): Promise<S25EngineDiscoveryResult> => {
    if (fs.existsSync(s25CachePath)) {
      try {
        const cached = s25EngineDiscoveryResultSchema.parse(
          JSON.parse(fs.readFileSync(s25CachePath, "utf8")),
        );
        if (
          cached.snapshotHash === snapshot.contentHash &&
          cached.basicHandoffHash === expectedS25Req.basicHandoffHash &&
          cached.requestHash === expectedS25Req.requestHash
        ) {
          return cached;
        }
      } catch {
        // Ignore invalid stage cache and run fresh.
      }
    }
    const res = await executeS25WithModelProvider({
      basic,
      mechanisms,
      knownCombos,
      provider,
      modelSnapshot,
      maximumOutputTokens: 40_000,
      timeoutMs: 480_000,
    });
    writeStageCache("s25.json", res.discovery);
    return res.discovery;
  };

  const [s24Settled, s25Settled] = await Promise.allSettled([loadOrRunS24(), loadOrRunS25()]);
  if (s24Settled.status === "rejected" || s25Settled.status === "rejected") {
    const reasons = [
      s24Settled.status === "rejected"
        ? `S-24: ${s24Settled.reason instanceof Error ? s24Settled.reason.message : String(s24Settled.reason)}`
        : null,
      s25Settled.status === "rejected"
        ? `S-25: ${s25Settled.reason instanceof Error ? s25Settled.reason.message : String(s25Settled.reason)}`
        : null,
    ].filter(Boolean);
    throw new Error(reasons.join(" | "));
  }

  const savedS24 = s24Settled.value;
  const savedS25 = s25Settled.value;

  const m2Compiled = compileWorkflow(
    CURRENT_PHASE2_ADVANCED_WORKFLOW,
    createAdvancedV4Registry({
      roleAware: true,
      comboEvaluationMode: "deterministic-spellbook-v1",
      spellbookMetadata: captured.metadata,
      forgeCardsByOracle: consumed.forgeCardsByOracle,
      initialPlanImporter: () => savedS24,
      engineDiscoveryImporter: () => savedS25,
    }),
  );
  const m2Exec = await executeWorkflow(
    m2Compiled,
    { basic, comboSource: captured.snapshot },
    {
      clock: new SystemClock(),
      checkpoints: new InMemoryCheckpointStore(),
      runs: new InMemoryRunStore(),
    },
  );
  const advanced = advancedAnalysisHandoffV6Schema.parse(m2Exec.values.advancedHandoff);

  ctx.onStage("review");
  const a31BatchDir = path.join(stageCacheDir, "a31-batches");
  const cachedBatches: A31BatchResponsePackage[] = [];
  if (fs.existsSync(a31BatchDir)) {
    for (const fname of fs.readdirSync(a31BatchDir).sort()) {
      if (!fname.endsWith(".json")) continue;
      try {
        cachedBatches.push(
          a31BatchResponsePackageSchema.parse(
            JSON.parse(fs.readFileSync(path.join(a31BatchDir, fname), "utf8")),
          ),
        );
      } catch {
        // Ignore corrupt batch cache file; batchPlanHash is also checked inside executeA31BatchedWithModelProvider.
      }
    }
  }
  const a31Live = await executeA31BatchedWithModelProvider({
    basic,
    advanced,
    provider,
    modelSnapshot,
    maximumOutputTokens: 40_000,
    timeoutMs: 480_000,
    cachedBatches,
    onBatchComplete: ({ batchIndex, batchId, resumed, pkg }) => {
      if (!resumed) {
        try {
          fs.mkdirSync(a31BatchDir, { recursive: true });
          fs.writeFileSync(
            path.join(a31BatchDir, `${String(batchIndex + 1).padStart(2, "0")}-${batchId}.json`),
            `${JSON.stringify(pkg)}\n`,
            "utf8",
          );
        } catch {
          // Non-fatal cache write error.
        }
      }
    },
  });
  const m3Result = await runUnifiedPhase2ReviewWorkflow({
    basic,
    advanced,
    roleAware: true,
    policies: createModule3PolicyBundle20261214(true),
    batchedReviewSubmission: a31Live.submission,
  });

  ctx.onStage("report");
  const m4Result = await runUnifiedPhase2ReportWorkflow({
    basic,
    advanced,
    reviewHandoff: m3Result.handoff,
    roleAware: true,
  });
  const unlock = verifyAssistantPackUnlock(m4Result.handoff.assistantPack, snapshot.contentHash);
  if (!unlock.unlocked) {
    throw new Error(`Assistant pack unlock guard failed: ${unlock.reason}`);
  }
  return { snapshotHash: snapshot.contentHash, handoff: m4Result.handoff };
}

function classifyFailure(error: unknown): { errorCode: string; errorMessage: string } {
  if (error instanceof ModelProviderError) {
    return { errorCode: error.code, errorMessage: error.message };
  }
  if (error instanceof Error) {
    return {
      errorCode: "ANALYSIS_FAILED",
      errorMessage: error.message || "Deck analysis failed.",
    };
  }
  return { errorCode: "ANALYSIS_FAILED", errorMessage: "Deck analysis failed." };
}

export class WorkbenchAnalysisService {
  readonly #inFlight = new Map<string, Promise<WorkbenchAnalysisRunRecord>>();

  constructor(
    private readonly store: WorkbenchAnalysisStore = getWorkbenchAnalysisStore(),
    private readonly executor: WorkbenchAnalysisExecutor = executeUnifiedWorkbenchAnalysis,
    private readonly executionKind: WorkbenchAnalysisExecutionKind = "provider-api",
  ) {}

  lookupByDeck(
    input: {
      commanders: readonly DeckNameQuantityEntry[];
      mainboard: readonly DeckNameQuantityEntry[];
    },
    database?: Database.Database,
  ): {
    resolution: ServerAnalysisDeckResolution;
    run: WorkbenchAnalysisRunRecord | null;
  } {
    const resolution = resolveAndComputeAnalysisDeckKey(
      {
        commanders: input.commanders,
        mainboard: input.mainboard,
        commanderPolicyVersion: DEFAULT_ANALYSIS_COMMANDER_POLICY_VERSION,
        bracketPolicyVersion: DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
      },
      database,
    );
    const run =
      this.store.findCompleteByKey(resolution.analysisDeckKey) ??
      this.store.findActiveByKey(resolution.analysisDeckKey);
    return { resolution, run };
  }

  getRun(runId: string): WorkbenchAnalysisRunRecord | null {
    return this.store.getByRunId(runId);
  }

  /**
   * Start or reuse an analysis run for the deck's canonical analysisDeckKey.
   * Identical decks by Oracle ID (e.g., Zethi vs Chun-Li) immediately reuse existing complete runs.
   */
  startOrReuseAnalysis(
    request: WorkbenchAnalysisRequest,
    options?: { database?: Database.Database; awaitCompletion?: boolean },
  ): {
    reused: boolean;
    run: WorkbenchAnalysisRunRecord;
    completion?: Promise<WorkbenchAnalysisRunRecord>;
  } {
    const resolution = resolveAndComputeAnalysisDeckKey(
      {
        commanders: request.commanders,
        mainboard: request.mainboard,
        commanderPolicyVersion: DEFAULT_ANALYSIS_COMMANDER_POLICY_VERSION,
        bracketPolicyVersion: DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
      },
      options?.database,
    );

    const existingComplete = this.store.findCompleteByKey(resolution.analysisDeckKey);
    if (existingComplete) {
      return { reused: true, run: existingComplete };
    }
    const existingActive = this.store.findActiveByKey(resolution.analysisDeckKey);
    if (existingActive) {
      return {
        reused: true,
        run: existingActive,
        completion: this.#inFlight.get(existingActive.runId),
      };
    }

    const runId = `wban-${Date.now().toString(36)}-${crypto.randomBytes(6).toString("hex")}`;
    const created = this.store.createRun({
      runId,
      analysisDeckKey: resolution.analysisDeckKey,
      cardDataVersion: resolution.cardDataVersion,
      commanderPolicyVersion: resolution.commanderPolicyVersion,
      bracketPolicyVersion: resolution.bracketPolicyVersion,
      deckName: request.deckName.trim() || "Untitled deck",
      parentRunId: request.parentRunId ?? null,
      executionKind: this.executionKind,
    });

    const completion = (async (): Promise<WorkbenchAnalysisRunRecord> => {
      const heartbeatTimer = setInterval(() => {
        try {
          this.store.touchHeartbeat(runId);
        } catch {
          // Ignore heartbeat write error during shutdown.
        }
      }, 10_000);
      try {
        const result = await this.executor({
          runId,
          deckName: created.deckName,
          resolution,
          onStage: (stage) => this.store.updateStage(runId, stage),
        });
        let versionDiff = null;
        if (request.parentRunId) {
          const parent = this.store.getByRunId(request.parentRunId);
          if (
            parent?.status === "complete" &&
            parent.handoff &&
            parent.handoff.snapshotHash !== result.handoff.snapshotHash
          ) {
            versionDiff = compareReportsV2({
              before: {
                report: parent.handoff.report,
                assistantPack: parent.handoff.assistantPack,
              },
              after: {
                report: result.handoff.report,
                assistantPack: result.handoff.assistantPack,
              },
            });
          }
        }
        const completed = this.store.completeRun(runId, {
          snapshotHash: result.snapshotHash,
          handoff: result.handoff,
          versionDiff,
        });
        recordLocalFeedback(
          "analysis-runs",
          `${runId}-complete`,
          {
            runId,
            deckName: created.deckName,
            analysisDeckKey: resolution.analysisDeckKey,
            snapshotHash: result.snapshotHash,
            power: result.handoff.report.assessments.power.pointEstimate,
            bracketFloor: result.handoff.report.assessments.bracket.floorBracket,
            bracketRecommended: result.handoff.report.assessments.bracket.recommendedBracket,
            confirmedCombos: result.handoff.report.mechanismsAndCombos.confirmedCombos.length,
            discoveredEngines: result.handoff.report.discoveredEngines?.length ?? 0,
            hasVersionDiff: Boolean(versionDiff),
          },
          {
            runId,
            status: "complete",
            power: result.handoff.report.assessments.power.pointEstimate,
            bracket: result.handoff.report.assessments.bracket.recommendedBracket,
          },
        );
        return completed;
      } catch (error) {
        const { errorCode, errorMessage } = classifyFailure(error);
        recordLocalFeedback(
          "analysis-runs",
          `${runId}-failed`,
          {
            runId,
            deckName: created.deckName,
            analysisDeckKey: resolution.analysisDeckKey,
            errorCode,
            errorMessage,
          },
          { runId, status: "failed", errorCode },
        );
        return this.store.failRun(runId, { errorCode, errorMessage });
      } finally {
        clearInterval(heartbeatTimer);
        this.#inFlight.delete(runId);
      }
    })();

    this.#inFlight.set(runId, completion);
    return {
      reused: false,
      run: created,
      completion,
    };
  }
}

let sharedService: WorkbenchAnalysisService | null = null;
export function getWorkbenchAnalysisService(): WorkbenchAnalysisService {
  if (!sharedService) {
    sharedService = new WorkbenchAnalysisService();
  }
  return sharedService;
}
