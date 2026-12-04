/**
 * Hard-10 M1 -> M4 end-to-end benchmark & diagnostic driver.
 *
 * - Consumes the shared semantic library (`catalog-v1.sqlite`, policy `dev-guarded-v2`)
 *   via `readCatalogSelectionForConsumer` without modifying any frozen snapshot or running S-20/A-30.
 * - Reuses frozen Spellbook snapshots from `.runtime/analysis-v2/hard-10-dev-20261128/samples/<CS*>/spellbook-snapshot.json`
 *   with strict `sourceDeckSnapshotHash` verification.
 * - Instruments every workflow node in M1..M4 with sub-millisecond `performance.now()` timing
 *   via a non-invasive `NodeRegistry` wrapper (zero modifications to `src/lib/`).
 * - Strictly fail-fast: any error is recorded to `samples/<CS*>/failure.json` without fallback or defaults.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import Database from "better-sqlite3";
import { z } from "zod";
import { hashCardDatabase } from "@/lib/card-dataset-location";
import { cardDatasetVersion } from "@/lib/scryfall-card-data";
import { createWorkflowContentHash as wfHash } from "@/lib/workflow/content-hash";
import {
  InMemoryCheckpointStore,
  InMemoryRunStore,
  NodeRegistry,
  SystemClock,
  compileWorkflow,
  executeWorkflow,
  type WorkflowDefinition,
} from "@/lib/workflow/engine";
import type { CommanderPolicy } from "@/lib/workflow/contracts";
import { ingestDeckSource } from "@/lib/workflow/nodes/i01-deck-ingest";
import { createLocalCardRepository, resolveDeckDraft } from "@/lib/workflow/nodes/i02-card-resolve";
import { buildResolvedDeckSnapshot } from "@/lib/workflow/nodes/i04-snapshot-build";
import { collectIntrinsicFacts } from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import {
  createD13DeckIdentity,
  externalComboProcedureSnapshotSchema,
} from "@/lib/analysis-v2/combo-retrieval-v2";
import {
  SPELLBOOK_PROCEDURE_HTTP_CONTRACT,
  createSpellbookProcedureHttpSource,
} from "@/lib/analysis-v2/spellbook-procedure-http";
import { CardScoreRepository } from "@/modules/data-foundation/card-scores/snapshot";
import { cardScoreSelectionSchema, cardScoreWeightPolicySchema } from "@/modules/data-foundation/card-scores/contracts";
import { extractCardFactsV2 } from "@/modules/data-foundation/card-facts-v2";
import { SemanticLibraryCatalog } from "@/modules/data-foundation/semantics/semantic-catalog";
import { CatalogVerifiedPackagePool, readCatalogSelectionForConsumer } from "@/modules/data-foundation/semantics/catalog-consumer";
import { validateCommanderDeckWithEvidenceV2 } from "@/modules/deck-analysis/01-basic-analysis/construction-v2";
import { generalCapabilityConsumer } from "@/modules/deck-analysis/01-basic-analysis/foundation-nodes";
import { createBasicCardScores, scoreDeckInput } from "@/modules/deck-analysis/01-basic-analysis/card-scores";
import { basicAnalysisHandoffV7Schema, type BasicAnalysisHandoffV7 } from "@/modules/deck-analysis/01-basic-analysis/basic-v2";
import { BASIC_WORKFLOW_V2, createBasicV2Registry } from "@/modules/deck-analysis/01-basic-analysis/workflow-v2";
import {
  S23_COMBO_ASSESSMENT_V2_VERSION,
  S23_OUTPUT_FORMAT_NOTE,
  S23_OUTPUT_SCHEMA_HINT,
  comboAssessmentV2InputSchema,
  retrieveComboCandidatesV3,
  valueComboAssessmentV2,
  type ComboAssessmentV2Input,
} from "@/modules/deck-analysis/02-advanced-analysis/combos/combo-v2";
import {
  SPELLBOOK_METADATA_CAPTURE_CONTRACT,
  createSpellbookV2HttpSource,
  validateSpellbookMetadataSnapshotIntegrity,
  type SpellbookVariantMetadataSnapshot,
} from "@/modules/deck-analysis/02-advanced-analysis/combos/spellbook-metadata-v2";
import {
  S24_INITIAL_PLAN_V2_VERSION,
  assembleInitialPlanV2,
  bindS24DraftToResponseV2,
  initialPlanResponseV2Schema,
  projectInitialPlanDraftInputV2,
  s24DraftResponseSchema,
  s24RefMapSchema,
  type InitialPlanResponseV2,
} from "@/modules/deck-analysis/02-advanced-analysis/initial-plan/plan-v2";
import {
  ADVANCED_WORKFLOW_V2,
  advancedAnalysisHandoffV4Schema,
  createAdvancedV2Registry,
  type AdvancedAnalysisHandoffV4,
} from "@/modules/deck-analysis/02-advanced-analysis/workflow-v2";
import {
  A31_DRAFT_FORMAT_NOTE,
  A31_DRAFT_OUTPUT_SCHEMA_HINT,
  FORBIDDEN_PUBLIC_SUMMARY_KEYS,
  REVIEW_WORKFLOW_V2,
  a31ReviewRequestPacketSchema,
  assertPlayerSafeProjection,
  bindA31ReviewDraftToPackageV2,
  buildA31ReviewRequestPacket,
  createDefaultModule3PolicyBundle,
  createReviewWorkflowV2Registry,
  onlineReviewPackageV2Schema,
  reviewEvaluationHandoffSchema,
  type A31ReviewRequestPacket,
  type OnlineReviewPackageV2,
} from "@/modules/deck-analysis/03-review-and-evaluation";
import {
  REPORT_POLICY_V2,
  REPORT_WORKFLOW_V2,
  assertMarkdownPrivacySafe,
  createReportWorkflowV2Registry,
  module4HandoffSchema,
  verifyAssistantPackUnlock,
} from "@/modules/deck-analysis/04-report";

const REPO_ROOT = fs.realpathSync(process.cwd());
const DEFAULT_SAMPLES = [
  "CS027", "CS036", "CS045", "CS053", "CS077",
  "CS078", "CS083", "CS086", "CS094", "CS098",
] as const;

const DEFAULT_BENCH_DIR_REL = ".runtime/analysis-v2/hard-10-m1-m4-bench-20261201";
const CATALOG_REL = ".runtime/analysis-v2/semantic-library/catalog-v1.sqlite";
let GUARDED_POLICY_SHA = "cc375519cd8501ecfddd82d0c8ec4b82762d6e622e7632cd474603d47ff70252";
const FROZEN_SPELLBOOK_ROOT_REL = ".runtime/analysis-v2/hard-10-dev-20261128/samples";
const HARD_10_INPUTS_ROOT = "commander-test-decks-100/first-batch-hard-10/inputs";
const SCORE_SELECTION_PATH = "data/card-score-snapshots/card-score-selection-incremental-20261123.json";
const SCORE_WEIGHT_POLICY_PATH = "config/policies/card-score-weights-v1.json";

const COMMANDER_POLICY: CommanderPolicy = {
  version: "commander-v2-dev@1",
  format: "commander",
  effectiveFrom: "2026-01-01T00:00:00.000Z",
  effectiveThrough: null,
  deckSize: 100,
  maximumCommanders: 2,
  bannedOracleIds: [],
};

const EVALUATED_AT = "2026-11-28T13:00:00.000Z";
const EXTRACTOR_VERSION = "1.3.0";

const V14_TO_V19_OPS = new Set([
  // @14
  "change-control", "attach", "look-select", "reminder-text", "create-emblem", "change-target",
  // @15
  "set-designation", "fight", "grant-ability", "proliferate", "phase-out", "transform", "prevent-damage", "tap-or-untap",
  // @17
  "copy-card", "end-turn", "roll-die", "flip-coin",
  // @18
  "surveil", "regenerate", "block-restriction", "ring-tempts-you", "discover", "earthbend",
  "endure", "adapt", "blight", "spend-mana-rule", "cast-restriction", "draw-restriction",
]);
const V18_ONLY_OPS = new Set([
  "surveil", "regenerate", "block-restriction", "ring-tempts-you", "discover", "earthbend",
  "endure", "adapt", "blight", "spend-mana-rule", "cast-restriction", "draw-restriction",
]);

const activeCardPointerSchema = z.object({
  schemaVersion: z.literal("CardDatasetPointer@1"),
  relativePath: z.string().min(1),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  dataVersion: z.string().min(1),
  installedAt: z.string().min(1),
});

const s24ResponseEnvelopeSchema = z.strictObject({
  schemaVersion: z.literal("S24DevResponsePackage@1"),
  executionKind: z.literal("agent-simulated-plan"),
  requestHash: z.string().regex(/^[a-f0-9]{64}$/),
  agentId: z.string().min(1),
  modelLabel: z.string().min(1),
  completedAt: z.string().datetime({ offset: true }),
  response: initialPlanResponseV2Schema,
});

const s24DraftResponseEnvelopeSchema = z.strictObject({
  schemaVersion: z.literal("S24DevDraftResponsePackage@1"),
  executionKind: z.literal("agent-simulated-plan"),
  requestHash: z.string().regex(/^[a-f0-9]{64}$/),
  agentId: z.string().min(1),
  modelLabel: z.string().min(1),
  completedAt: z.string().datetime({ offset: true }),
  draft: s24DraftResponseSchema,
});

function loadAndBindS24Response(requestPath: string, responsePath: string): {
  envelope: {
    executionKind: "agent-simulated-plan";
    requestHash: string;
    agentId: string;
    modelLabel: string;
    completedAt: string;
  };
  response: InitialPlanResponseV2;
  protocol: "draft-short-ref" | "full-response";
} {
  const reqObj = JSON.parse(fs.readFileSync(path.resolve(requestPath), "utf8")) as Record<string, unknown>;
  const respObj = JSON.parse(fs.readFileSync(path.resolve(responsePath), "utf8")) as Record<string, unknown>;
  if (respObj?.schemaVersion === "S24DevDraftResponsePackage@1") {
    const pkg = s24DraftResponseEnvelopeSchema.parse(respObj);
    if (pkg.requestHash !== reqObj.requestHash) {
      throw new Error(`S-24 requestHash mismatch: expected ${String(reqObj.requestHash)}, got ${pkg.requestHash}.`);
    }
    const refMapPath = path.join(path.dirname(path.resolve(requestPath)), "m2-s24-refmap.json");
    if (!fs.existsSync(refMapPath)) {
      throw new Error(`Missing S-24 refMap file for draft binding: ${refMapPath}`);
    }
    const refMap = s24RefMapSchema.parse(JSON.parse(fs.readFileSync(refMapPath, "utf8")));
    const response = bindS24DraftToResponseV2(refMap, pkg.draft);
    return {
      envelope: {
        executionKind: pkg.executionKind,
        requestHash: pkg.requestHash,
        agentId: pkg.agentId,
        modelLabel: pkg.modelLabel,
        completedAt: pkg.completedAt,
      },
      response,
      protocol: "draft-short-ref",
    };
  }
  const pkg = s24ResponseEnvelopeSchema.parse(respObj);
  if (pkg.requestHash !== reqObj.requestHash) {
    throw new Error(`S-24 requestHash mismatch: expected ${String(reqObj.requestHash)}, got ${pkg.requestHash}.`);
  }
  return {
    envelope: {
      executionKind: pkg.executionKind,
      requestHash: pkg.requestHash,
      agentId: pkg.agentId,
      modelLabel: pkg.modelLabel,
      completedAt: pkg.completedAt,
    },
    response: pkg.response,
    protocol: "full-response",
  };
}

function loadAndBindA31ReviewPackage(
  requestPacket: A31ReviewRequestPacket,
  rawResponse: unknown,
): { reviewPackage: OnlineReviewPackageV2; protocol: "draft-bound" | "full-package" } {
  if (
    rawResponse !== null
    && typeof rawResponse === "object"
    && (rawResponse as Record<string, unknown>).schemaVersion === "A31ReviewDraftPackageV1@1"
  ) {
    return {
      reviewPackage: bindA31ReviewDraftToPackageV2(requestPacket, rawResponse),
      protocol: "draft-bound",
    };
  }
  return {
    reviewPackage: onlineReviewPackageV2Schema.parse(rawResponse),
    protocol: "full-package",
  };
}

const s23ResponseEnvelopeSchema = z.strictObject({
  schemaVersion: z.literal("S23DevResponsePackage@1"),
  executionKind: z.literal("agent-simulated-combo-review"),
  requestHash: z.string().regex(/^[a-f0-9]{64}$/),
  agentId: z.string().min(1),
  modelLabel: z.string().min(1),
  completedAt: z.string().datetime({ offset: true }),
  assessments: z.array(comboAssessmentV2InputSchema),
});

type NodeTimingRecord = {
  nodeId: string;
  version: string;
  executeMs: number;
  engineNodeMs?: number;
  startedAtPerfMs: number;
  finishedAtPerfMs: number;
  status: "success" | "failed";
};

function roundMs(value: number): number {
  return Number(value.toFixed(3));
}

function parseCliArgs(argv: string[]) {
  const [command, ...rest] = argv;
  const opts = new Map<string, string>();
  const flags = new Set<string>();
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg.startsWith("--")) {
      const next = rest[i + 1];
      if (next && !next.startsWith("--")) {
        opts.set(arg, next);
        i += 1;
      } else {
        flags.add(arg);
      }
    }
  }
  return { command, opts, flags };
}

function requireOpt(opts: Map<string, string>, key: string): string {
  const val = opts.get(key);
  if (!val) throw new Error(`Missing required option ${key}`);
  return val;
}

function sha256Text(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function ensureDir(dir: string) {
  fs.mkdirSync(dir, { recursive: true });
}

function writeJsonAtomic(filePath: string, data: unknown) {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

function writeCompactS24RequestAtomic(
  filePath: string,
  pkg: Record<string, unknown> & { input: Record<string, unknown> },
) {
  ensureDir(path.dirname(filePath));
  const lines: string[] = ["{"];
  const topEntries = Object.entries(pkg);
  topEntries.forEach(([key, val], idx) => {
    const comma = idx < topEntries.length - 1 ? "," : "";
    if (key === "input" && val && typeof val === "object" && !Array.isArray(val)) {
      lines.push(`  "input": {`);
      const inputEntries = Object.entries(val as Record<string, unknown>);
      inputEntries.forEach(([ik, iv], iIdx) => {
        const iComma = iIdx < inputEntries.length - 1 ? "," : "";
        if ((ik === "cards" || ik === "manaProducers" || ik === "searchPools") && Array.isArray(iv)) {
          if (iv.length === 0) {
            lines.push(`    ${JSON.stringify(ik)}: []${iComma}`);
          } else {
            lines.push(`    ${JSON.stringify(ik)}: [`);
            iv.forEach((item, jIdx) => {
              const jComma = jIdx < iv.length - 1 ? "," : "";
              lines.push(`      ${JSON.stringify(item)}${jComma}`);
            });
            lines.push(`    ]${iComma}`);
          }
        } else {
          lines.push(`    ${JSON.stringify(ik)}: ${JSON.stringify(iv)}${iComma}`);
        }
      });
      lines.push(`  }${comma}`);
    } else {
      lines.push(`  ${JSON.stringify(key)}: ${JSON.stringify(val)}${comma}`);
    }
  });
  lines.push("}");
  fs.writeFileSync(filePath, `${lines.join("\n")}\n`, "utf8");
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
  return { pointer, dbRelPath, dbAbsPath, db, version };
}

/**
 * Wraps every node in a `NodeRegistry` with sub-millisecond `performance.now()` timing
 * without modifying `src/lib/` or altering node outputs/hashes.
 */
function createTimedRegistry(
  definition: WorkflowDefinition,
  baseRegistry: NodeRegistry,
  collector: Map<string, NodeTimingRecord>,
): NodeRegistry {
  const timed = new NodeRegistry();
  for (const configured of definition.nodes) {
    const def = baseRegistry.get(configured.nodeId);
    if (!def) {
      throw new Error(`Base registry missing node ${configured.nodeId}`);
    }
    timed.register({
      ...def,
      execute: async (input, context) => {
        const t0 = performance.now();
        try {
          const out = await Promise.resolve(def.execute(input, context));
          const t1 = performance.now();
          collector.set(configured.nodeId, {
            nodeId: configured.nodeId,
            version: def.manifest.version,
            executeMs: roundMs(t1 - t0),
            startedAtPerfMs: roundMs(t0),
            finishedAtPerfMs: roundMs(t1),
            status: "success",
          });
          return out;
        } catch (err) {
          const t1 = performance.now();
          collector.set(configured.nodeId, {
            nodeId: configured.nodeId,
            version: def.manifest.version,
            executeMs: roundMs(t1 - t0),
            startedAtPerfMs: roundMs(t0),
            finishedAtPerfMs: roundMs(t1),
            status: "failed",
          });
          throw err;
        }
      },
    });
  }
  return timed;
}

function attachEngineNodeDurations(
  collector: Map<string, NodeTimingRecord>,
  nodeResults: Record<string, { metrics: { durationMs: number } }>,
): Record<string, NodeTimingRecord> {
  const out: Record<string, NodeTimingRecord> = {};
  for (const [nodeId, rec] of collector.entries()) {
    const engineMs = nodeResults[nodeId]?.metrics?.durationMs;
    out[nodeId] = {
      ...rec,
      ...(typeof engineMs === "number" ? { engineNodeMs: roundMs(engineMs) } : {}),
    };
  }
  return out;
}

function auditV14ToV19Coverage(basic: BasicAnalysisHandoffV7) {
  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const grammarCounts: Record<string, number> = {};
  const v14ToV19OpHits: Array<{ oracleId: string; cardName: string; grammarVersion: string; operation: string; inV18Only: boolean }> = [];
  const colorsAmongCards: Array<{ oracleId: string; cardName: string; grammarVersion: string }> = [];
  const outsideGameCards: Array<{ oracleId: string; cardName: string; grammarVersion: string; locationKind: string }> = [];
  const nonColorLinkedChoiceCards: Array<{ oracleId: string; cardName: string; grammarVersion: string; kinds: string[] }> = [];

  for (const card of basic.intrinsicCapabilities.cards) {
    grammarCounts[card.grammarVersion] = (grammarCounts[card.grammarVersion] ?? 0) + 1;
    const cardName = factByOracle.get(card.oracleId)?.name ?? card.oracleId;
    const profile = card.profile as {
      abilities?: Array<{
        instructions?: Array<{ operation?: string; production?: { kind?: string } }>;
        queries?: Array<{ kind?: string; location?: { kind?: string } }>;
      }>;
      linkedChoices?: Array<{ kind?: string }>;
    };

    const nonColorKinds = (profile.linkedChoices ?? [])
      .map((c) => c.kind)
      .filter((k): k is string => Boolean(k && k !== "color"));
    if (nonColorKinds.length > 0) {
      nonColorLinkedChoiceCards.push({
        oracleId: card.oracleId,
        cardName,
        grammarVersion: card.grammarVersion,
        kinds: [...new Set(nonColorKinds)],
      });
    }

    for (const ab of profile.abilities ?? []) {
      for (const inst of ab.instructions ?? []) {
        if (inst.operation && V14_TO_V19_OPS.has(inst.operation)) {
          v14ToV19OpHits.push({
            oracleId: card.oracleId,
            cardName,
            grammarVersion: card.grammarVersion,
            operation: inst.operation,
            inV18Only: V18_ONLY_OPS.has(inst.operation),
          });
        }
        if (inst.operation === "add-mana" && inst.production?.kind === "colors-among") {
          colorsAmongCards.push({ oracleId: card.oracleId, cardName, grammarVersion: card.grammarVersion });
        }
      }
      for (const q of ab.queries ?? []) {
        const locKind = q.location?.kind;
        if (locKind === "outside-game" || locKind === "zone-or-outside-game") {
          outsideGameCards.push({ oracleId: card.oracleId, cardName, grammarVersion: card.grammarVersion, locationKind: locKind });
        }
      }
    }
  }

  return {
    schemaVersion: "V14ToV19CoverageAudit@1",
    totalUniqueOracles: basic.intrinsicCapabilities.cards.length,
    expressionsCount: basic.capabilityFeatures.expressionsCount,
    unprojectedCount: basic.capabilityFeatures.unprojectedCount,
    grammarCounts,
    v14ToV19OpHitCount: v14ToV19OpHits.length,
    v18UnprojectedOpHitCount: v14ToV19OpHits.filter((h) => h.inV18Only).length,
    v14ToV19OpHits,
    colorsAmongCards,
    outsideGameCards,
    nonColorLinkedChoiceCards,
  };
}

async function runM1Batch(
  benchDirAbs: string,
  samples: string[],
  options?: { deckFile?: string; fetchSpellbook?: boolean },
) {
  ensureDir(path.join(benchDirAbs, "samples"));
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
    for (const sampleId of samples) {
      const sampleDir = path.join(benchDirAbs, "samples", sampleId);
      ensureDir(sampleDir);
      const tDeckStart = performance.now();
      const intakeTimings: Record<string, number> = {};
      const m1Collector = new Map<string, NodeTimingRecord>();
      let currentStage = "INTAKE";

      try {
        const deckTxtPath = options?.deckFile
          ? path.resolve(REPO_ROOT, options.deckFile)
          : path.join(REPO_ROOT, HARD_10_INPUTS_ROOT, sampleId, "deck.txt");
        const deckRef = options?.deckFile
          ? path.relative(REPO_ROOT, deckTxtPath).replaceAll("\\", "/")
          : `${HARD_10_INPUTS_ROOT}/${sampleId}/deck.txt`;
        const deckTxt = fs.readFileSync(deckTxtPath, "utf8");

        // I-01: Ingest
        currentStage = "I-01";
        const tI01 = performance.now();
        const ingested = ingestDeckSource({
          kind: "text",
          name: sampleId,
          text: deckTxt,
          reference: deckRef,
        });
        intakeTimings["I-01"] = roundMs(performance.now() - tI01);

        // I-02: Local card resolve
        currentStage = "I-02";
        const tI02 = performance.now();
        const draft = resolveDeckDraft(ingested, version, cardRepo);
        intakeTimings["I-02"] = roundMs(performance.now() - tI02);

        // I-04: Pre-validation & snapshot build (I-03 itself is canonically measured inside BASIC_WORKFLOW_V2)
        currentStage = "I-04";
        const tI04 = performance.now();
        const { validation } = validateCommanderDeckWithEvidenceV2(
          draft,
          COMMANDER_POLICY,
          EVALUATED_AT,
          { cardDataVersion: version },
        );
        if (!validation.validForAnalysis) {
          throw new Error(`Deck ${sampleId} failed construction validation: ${validation.errors.map((e) => e.code).join(", ")}`);
        }
        const snapshot = buildResolvedDeckSnapshot({
          draft,
          validation,
          dataVersions: { cardData: version, commanderPolicy: COMMANDER_POLICY.version },
          createdAt: EVALUATED_AT,
        });
        intakeTimings["I-04"] = roundMs(performance.now() - tI04);

        const preFacts = extractCardFactsV2(snapshot, EXTRACTOR_VERSION);
        const intrinsicFacts = collectIntrinsicFacts(preFacts);

        // CATALOG-SELECT
        currentStage = "CATALOG-SELECT";
        const tSel = performance.now();
        const selection = catalog.selectForDeck({
          deckId: sampleId,
          policySha: GUARDED_POLICY_SHA,
          cardDataset: { relativePath: dbRelPath, sha256: pointer.sha256, dataVersion: version },
          facts: intrinsicFacts,
        });
        intakeTimings["CATALOG-SELECT"] = roundMs(performance.now() - tSel);
        writeJsonAtomic(path.join(sampleDir, "catalog-selection.json"), selection);
        if (!selection.summary.completeForConsumption) {
          throw new Error(`Catalog selection incomplete for ${sampleId}: ${JSON.stringify(selection.summary)}`);
        }

        // CATALOG-READ (strict multi-package verification + readForConsumer)
        currentStage = "CATALOG-READ";
        const tCatRead = performance.now();
        const consumed = readCatalogSelectionForConsumer({
          selection,
          facts: intrinsicFacts,
          consumer: generalCapabilityConsumer,
          packagePool,
        });
        intakeTimings["CATALOG-READ"] = roundMs(performance.now() - tCatRead);
        writeJsonAtomic(path.join(sampleDir, "catalog-consumption-proof.json"), consumed.consumptionProof);

        // CARD-SCORE-READ
        currentStage = "CARD-SCORE-READ";
        const tScore = performance.now();
        const scoreRes = scoreRepo.scoreDeck(scoreDeckInput(snapshot), scoreWeightPolicy);
        const cardScores = createBasicCardScores(
          snapshot,
          { path: dbRelPath, sha256: pointer.sha256, version },
          scoreSelection,
          scoreRes,
        );
        intakeTimings["CARD-SCORE-READ"] = roundMs(performance.now() - tScore);

        // SPELLBOOK-LOAD (reuse local/frozen snapshot or capture live when --fetch-spellbook is set)
        currentStage = "SPELLBOOK-LOAD";
        const tSb = performance.now();
        const localSbPath = path.join(sampleDir, "spellbook-snapshot.json");
        const frozenSbSrc = path.join(REPO_ROOT, FROZEN_SPELLBOOK_ROOT_REL, sampleId, "spellbook-snapshot.json");
        let sbRawText: string;
        if (fs.existsSync(localSbPath)) {
          sbRawText = fs.readFileSync(localSbPath, "utf8");
        } else if (fs.existsSync(frozenSbSrc)) {
          sbRawText = fs.readFileSync(frozenSbSrc, "utf8");
        } else if (options?.fetchSpellbook) {
          const sbClient = createSpellbookProcedureHttpSource({
            apiContractVersion: SPELLBOOK_PROCEDURE_HTTP_CONTRACT.apiContractVersion,
            apiSchemaSha256: SPELLBOOK_PROCEDURE_HTTP_CONTRACT.apiSchemaSha256,
            userAgent: "pox-commander-analysis-dev/0.1 (local-eval)",
            timeoutMs: 30_000,
            maximumResponseBytes: 8_388_608,
            maximumIncludedRecords: 512,
          });
          const captured = await sbClient.capture(createD13DeckIdentity(snapshot));
          sbRawText = JSON.stringify(captured, null, 2);
        } else {
          throw new Error(`Missing frozen Spellbook snapshot: ${frozenSbSrc}`);
        }
        const spellbookSource = externalComboProcedureSnapshotSchema.parse(JSON.parse(sbRawText));
        if (spellbookSource.sourceDeckSnapshotHash !== snapshot.contentHash) {
          throw new Error(
            `Frozen Spellbook snapshot hash mismatch for ${sampleId}: deck=${snapshot.contentHash}, spellbook=${spellbookSource.sourceDeckSnapshotHash}`,
          );
        }
        intakeTimings["SPELLBOOK-LOAD"] = roundMs(performance.now() - tSb);
        if (!fs.existsSync(localSbPath)) {
          fs.writeFileSync(localSbPath, sbRawText, "utf8");
        }

        // M1 Workflow: BASIC_WORKFLOW_V2
        currentStage = "M1";
        const tM1Wall0 = performance.now();
        const timedBasicRegistry = createTimedRegistry(BASIC_WORKFLOW_V2, createBasicV2Registry(), m1Collector);
        const compiledM1 = compileWorkflow(BASIC_WORKFLOW_V2, timedBasicRegistry);
        const execM1 = await executeWorkflow(
          compiledM1,
          {
            draft,
            snapshot,
            commanderPolicy: COMMANDER_POLICY,
            evaluatedAt: EVALUATED_AT,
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
            dependencyVersions: { cardData: version, commanderPolicy: COMMANDER_POLICY.version },
          },
        );
        const m1WallMs = roundMs(performance.now() - tM1Wall0);
        const m1Nodes = attachEngineNodeDurations(m1Collector, execM1.nodeResults);

        const basic = basicAnalysisHandoffV7Schema.parse(execM1.values.basicHandoff);
        const basicHash = wfHash(basic);
        writeJsonAtomic(path.join(sampleDir, "m1-basic-handoff.json"), basic);
        writeJsonAtomic(path.join(sampleDir, "m1-execution-evidence.json"), {
          schemaVersion: "Module1ExecutionEvidence@1",
          sampleId,
          workflowId: BASIC_WORKFLOW_V2.workflowId,
          workflowVersion: BASIC_WORKFLOW_V2.version,
          runId: execM1.runId,
          snapshotHash: basic.snapshot.contentHash,
          basicHandoffHash: basicHash,
          selectionHash: selection.selectionHash,
          policySha: GUARDED_POLICY_SHA,
          executionOrder: Object.keys(execM1.nodeResults),
          nodeHashes: Object.fromEntries(
            Object.entries(execM1.nodeResults).map(([id, r]) => [id, { version: r.nodeVersion, inputHash: r.inputHash, outputHash: r.outputHash }]),
          ),
        });

        const v14Audit = auditV14ToV19Coverage(basic);
        writeJsonAtomic(path.join(sampleDir, "m1-v14-v19-audit.json"), v14Audit);

        // Export S-24 short-ref draft request packet (zero card scores, zero UUIDs/SHA hashes in LLM payload)
        const tS24Req0 = performance.now();
        const { draftInput, refMap, draftPrompt, outputSchemaHint } = projectInitialPlanDraftInputV2(basic);
        const s24ReqBody = {
          schemaVersion: "S24DevDraftRequestPacket@1",
          nodeId: "S-24",
          nodeVersion: S24_INITIAL_PLAN_V2_VERSION,
          sampleId,
          prompt: draftPrompt,
          outputSchemaHint,
          input: draftInput,
        };
        const s24RequestHash = wfHash(s24ReqBody);
        const s24RequestBuildMs = roundMs(performance.now() - tS24Req0);
        writeCompactS24RequestAtomic(path.join(sampleDir, "m2-s24-request.json"), {
          ...s24ReqBody,
          requestHash: s24RequestHash,
        });
        writeJsonAtomic(path.join(sampleDir, "m2-s24-refmap.json"), refMap);

        // Pre-run D-13 to check if S-23 request packet is needed (0 candidates => 0 calls)
        const tD13Pre0 = performance.now();
        const d13 = retrieveComboCandidatesV3(basic.snapshot, basic.cardFacts, spellbookSource);
        const d13PrecheckMs = roundMs(performance.now() - tD13Pre0);
        let s23RequestHash: string | null = null;
        let s23RequestBuildMs = 0;
        if (d13.candidates.length > 0) {
          const tS23Req0 = performance.now();
          const participatingOracles = new Set<string>();
          for (const c of d13.candidates) {
            for (const comp of c.components) participatingOracles.add(comp.oracleId);
            for (const tb of c.templateBindings) for (const oid of tb.matchedOracleIds) participatingOracles.add(oid);
          }
          const cardFactsSubset = basic.cardFacts
            .filter((f) => participatingOracles.has(f.oracleId))
            .map(({ oracleId, name, zone, quantity, manaValue, faces }) => ({
              oracleId,
              name,
              zone,
              quantity,
              manaValue,
              faces: faces.map(({ faceIndex, name: fn, manaCost, typeLine, oracleText }) => ({
                faceIndex,
                name: fn,
                manaCost,
                typeLine,
                oracleText,
              })),
            }));
          const s23ReqBody = {
            schemaVersion: "S23DevRequestPacket@1",
            nodeId: "S-23",
            nodeVersion: S23_COMBO_ASSESSMENT_V2_VERSION,
            sampleId,
            deckName: basic.snapshot.name,
            commanders: basic.snapshot.commanders.map(({ oracleId, name }) => ({ oracleId, name })),
            candidates: d13.candidates,
            participatingCards: cardFactsSubset,
          };
          s23RequestHash = wfHash(s23ReqBody);
          s23RequestBuildMs = roundMs(performance.now() - tS23Req0);
          writeJsonAtomic(path.join(sampleDir, "m2-s23-request.json"), {
            ...s23ReqBody,
            requestHash: s23RequestHash,
            outputFormatNote: S23_OUTPUT_FORMAT_NOTE,
            outputSchemaHint: S23_OUTPUT_SCHEMA_HINT,
          });
        }

        const m1TimingPayload = {
          schemaVersion: "BenchM1Timings@1",
          sampleId,
          status: "success",
          recordedAt: new Date().toISOString(),
          totalElapsedMs: roundMs(performance.now() - tDeckStart),
          intake: intakeTimings,
          catalogReadBreakdown: consumed.timings,
          m1WallMs,
          nodes: m1Nodes,
          requestExport: {
            s24RequestBuildMs,
            d13PrecheckMs,
            s23RequestBuildMs,
            d13CandidateCount: d13.candidates.length,
          },
        };
        writeJsonAtomic(path.join(sampleDir, "m1-timings.json"), m1TimingPayload);

        summaryRows.push({
          sampleId,
          status: "success",
          commanders: basic.snapshot.commanders.map((c) => c.name),
          uniqueOracles: intrinsicFacts.length,
          packagesOpened: consumed.consumptionProof.packageCount,
          intakeMs: roundMs(Object.values(intakeTimings).reduce((a, b) => a + b, 0)),
          catalogReadMs: intakeTimings["CATALOG-READ"],
          m1WallMs,
          b01Ms: m1Nodes["B-01"]?.executeMs ?? null,
          d12Ms: m1Nodes["D-12"]?.executeMs ?? null,
          d13Candidates: d13.candidates.length,
          s23Needed: d13.candidates.length > 0,
          v18UnprojectedOpHits: v14Audit.v18UnprojectedOpHitCount,
          unprojectedCount: v14Audit.unprojectedCount,
        });
      } catch (err) {
        const failure = {
          schemaVersion: "BenchStageFailure@1",
          sampleId,
          stage: currentStage,
          failedAt: new Date().toISOString(),
          elapsedMs: roundMs(performance.now() - tDeckStart),
          intakeTimings,
          partialNodes: Object.fromEntries(m1Collector.entries()),
          message: err instanceof Error ? err.message : String(err),
          stack: err instanceof Error ? (err.stack ?? null) : null,
        };
        writeJsonAtomic(path.join(sampleDir, "failure.json"), failure);
        summaryRows.push({ sampleId, status: "failed", stage: currentStage, message: failure.message });
      }
    }
  } finally {
    packagePool.closeAll();
    scoreRepo.close();
    catalog.close();
    db.close();
  }

  console.log(JSON.stringify({ action: "run-m1", benchDir: path.relative(REPO_ROOT, benchDirAbs).replaceAll("\\", "/"), results: summaryRows }, null, 2));
}

function validateNodeResponse(kind: string, requestPath: string, responsePath: string) {
  const reqObj = JSON.parse(fs.readFileSync(path.resolve(requestPath), "utf8")) as Record<string, unknown>;
  const respObj = JSON.parse(fs.readFileSync(path.resolve(responsePath), "utf8")) as unknown;
  if (kind === "s24") {
    const bound = loadAndBindS24Response(requestPath, responsePath);
    const siblingBasicPath = path.join(path.dirname(path.resolve(requestPath)), "m1-basic-handoff.json");
    if (fs.existsSync(siblingBasicPath)) {
      const basic = basicAnalysisHandoffV7Schema.parse(JSON.parse(fs.readFileSync(siblingBasicPath, "utf8")));
      assembleInitialPlanV2(basic, bound.response);
    }
    console.log(JSON.stringify({
      status: "valid",
      kind: "s24",
      protocol: bound.protocol,
      phases: bound.response.phases.length,
      paths: bound.response.paths.length,
    }, null, 2));
    return;
  }
  if (kind === "s23") {
    const pkg = s23ResponseEnvelopeSchema.parse(respObj);
    if (pkg.requestHash !== reqObj.requestHash) {
      throw new Error(`S-23 requestHash mismatch: expected ${String(reqObj.requestHash)}, got ${pkg.requestHash}.`);
    }
    const expectedIds = new Set(((reqObj.candidates as Array<{ candidateId: string }>) ?? []).map((c) => c.candidateId));
    const gotIds = new Set(pkg.assessments.map((a) => a.candidateId));
    if (expectedIds.size !== gotIds.size || [...expectedIds].some((id) => !gotIds.has(id))) {
      throw new Error(`S-23 candidateId coverage mismatch: expected ${expectedIds.size}, got ${gotIds.size}.`);
    }
    for (const rawAssessment of pkg.assessments) {
      const valued = valueComboAssessmentV2(rawAssessment);
      if (valued.verdict === "supported" && (valued.baseValue === null || valued.conditionalBaseValue !== valued.baseValue || valued.gapSeverity !== "none")) {
        throw new Error(`S-23 M2-HANDOFF invariant failed for ${valued.candidateId}: verdict='supported' requires gaps=[] and no blockingGaps.`);
      }
      if (valued.verdict === "rejected" && (valued.baseValue !== null || valued.conditionalBaseValue !== null || valued.gapSeverity !== "blocking")) {
        throw new Error(`S-23 M2-HANDOFF invariant failed for rejected ${valued.candidateId}.`);
      }
      if (valued.verdict === "unresolved" && (valued.baseValue !== null || valued.gapSeverity === "none")) {
        throw new Error(`S-23 M2-HANDOFF invariant failed for unresolved ${valued.candidateId}: requires non-empty gaps.`);
      }
    }
    console.log(JSON.stringify({ status: "valid", kind: "s23", assessments: pkg.assessments.length }, null, 2));
    return;
  }
  if (kind === "a31") {
    const pkt = a31ReviewRequestPacketSchema.parse(reqObj.packet ?? reqObj);
    const { reviewPackage: pkg, protocol } = loadAndBindA31ReviewPackage(pkt, respObj);
    const validOracleIds = new Set(((reqObj.cardOracleReference as Array<{ oracleId: string }>) ?? []).map((c) => c.oracleId));
    if (pkg.response.requestPacketHash !== pkt.requestPacketHash) {
      throw new Error(`A-31 requestPacketHash mismatch: expected ${pkt.requestPacketHash}, got ${pkg.response.requestPacketHash}.`);
    }
    if (pkg.response.catalogHash !== pkt.catalog.catalogHash) {
      throw new Error(`A-31 catalogHash mismatch: expected ${pkt.catalog.catalogHash}, got ${pkg.response.catalogHash}.`);
    }
    const itemById = new Map(pkt.catalog.items.map((i) => [i.itemId, i]));
    const validPlanPathIds = new Set(pkt.catalog.items.filter((i) => i.kind === "plan-path" && i.sourceId).map((i) => i.sourceId as string));
    const validPlanPhaseIds = new Set(pkt.catalog.items.filter((i) => i.kind === "plan-phase" && i.sourceId).map((i) => i.sourceId as string));
    const seen = new Set<string>();
    for (const d of pkg.response.decisions) {
      const item = itemById.get(d.itemId);
      if (!item) throw new Error(`A-31 decision references unknown itemId: ${d.itemId}`);
      if (seen.has(d.itemId)) throw new Error(`A-31 duplicate decision for itemId: ${d.itemId}`);
      seen.add(d.itemId);
      if (d.statementHash !== item.statementHash) {
        throw new Error(`A-31 statementHash mismatch for ${d.itemId}: expected ${item.statementHash}, got ${d.statementHash}.`);
      }
      const fulfilled = new Set<string>(d.fulfilledObligations);
      if (fulfilled.size !== d.fulfilledObligations.length) throw new Error(`A-31 duplicate fulfilledObligations for ${d.itemId}.`);
      const missingObs = item.requiredObligations.filter((o) => !fulfilled.has(o));
      if (missingObs.length > 0) throw new Error(`A-31 missing requiredObligations for ${d.itemId}: ${missingObs.join(", ")}.`);
      if ((item.priorVerdict === "rejected" || item.priorVerdict === "unresolved") && d.verdict === "accepted") {
        throw new Error(`A-31 negative-to-positive promotion forbidden for ${d.itemId} (priorVerdict=${item.priorVerdict}).`);
      }
      if (new Set(d.evidenceOracleIds).size !== d.evidenceOracleIds.length) throw new Error(`A-31 duplicate evidenceOracleIds for ${d.itemId}.`);
      for (const oid of d.evidenceOracleIds) {
        if (validOracleIds.size > 0 && !validOracleIds.has(oid)) throw new Error(`A-31 decision ${d.itemId} references foreign oracleId: ${oid}.`);
      }
      if (new Set(d.dependencyBlockers).size !== d.dependencyBlockers.length) throw new Error(`A-31 duplicate dependencyBlockers for ${d.itemId}.`);
      for (const blockerId of d.dependencyBlockers) {
        if (blockerId === d.itemId) throw new Error(`A-31 decision ${d.itemId} cannot self-block.`);
        if (!itemById.has(blockerId)) throw new Error(`A-31 decision ${d.itemId} references unknown dependencyBlocker: ${blockerId}.`);
      }
      if (d.verdict === "accepted" && d.dependencyBlockers.length > 0) {
        throw new Error(`A-31 decision ${d.itemId} cannot be accepted while declaring dependencyBlockers.`);
      }
    }
    if (seen.size !== itemById.size) {
      throw new Error(`A-31 itemId coverage mismatch: expected ${itemById.size}, got ${seen.size}.`);
    }
    const seenRevisionClaims = new Set<string>();
    for (const rev of pkg.response.planRevisions) {
      if (validPlanPathIds.size > 0 && !validPlanPathIds.has(rev.claimId)) {
        throw new Error(`A-31 planRevision targets unknown plan path claimId: ${rev.claimId}. Valid: ${[...validPlanPathIds].join(", ")}.`);
      }
      if (seenRevisionClaims.has(rev.claimId)) throw new Error(`A-31 duplicate planRevision for claimId: ${rev.claimId}.`);
      seenRevisionClaims.add(rev.claimId);
      if (new Set(rev.evidenceOracleIds).size !== rev.evidenceOracleIds.length) throw new Error(`A-31 duplicate evidenceOracleIds in planRevision ${rev.claimId}.`);
      for (const oid of rev.evidenceOracleIds) {
        if (validOracleIds.size > 0 && !validOracleIds.has(oid)) throw new Error(`A-31 planRevision ${rev.claimId} references foreign oracleId: ${oid}.`);
      }
    }
    const seenPhaseRevisionClaims = new Set<string>();
    for (const pRev of pkg.response.phaseRevisions ?? []) {
      if (validPlanPhaseIds.size > 0 && !validPlanPhaseIds.has(pRev.claimId)) {
        throw new Error(`A-31 phaseRevision targets unknown plan phase claimId: ${pRev.claimId}.`);
      }
      if (seenPhaseRevisionClaims.has(pRev.claimId)) throw new Error(`A-31 duplicate phaseRevision for claimId: ${pRev.claimId}.`);
      seenPhaseRevisionClaims.add(pRev.claimId);
    }
    for (const note of pkg.response.crossBranchNotes) {
      if (new Set(note.affectedItemIds).size !== note.affectedItemIds.length) throw new Error(`A-31 duplicate affectedItemIds in crossBranchNote ${note.topic}.`);
      for (const itemId of note.affectedItemIds) {
        if (!itemById.has(itemId)) throw new Error(`A-31 crossBranchNote ${note.topic} references unknown itemId: ${itemId}.`);
      }
    }
    console.log(JSON.stringify({
      status: "valid",
      kind: "a31",
      protocol,
      decisions: pkg.response.decisions.length,
      accepted: pkg.response.decisions.filter((d) => d.verdict === "accepted").length,
      rejected: pkg.response.decisions.filter((d) => d.verdict === "rejected").length,
      unresolved: pkg.response.decisions.filter((d) => d.verdict === "unresolved").length,
      planRevisions: pkg.response.planRevisions.length,
      phaseRevisions: pkg.response.phaseRevisions?.length ?? 0,
      crossBranchNotes: pkg.response.crossBranchNotes.length,
    }, null, 2));
    return;
  }
  throw new Error(`Unknown validate-response --kind "${kind}". Expected s24|s23|a31.`);
}

async function runM2Sample(
  benchDirAbs: string,
  sampleId: string,
  s24WallMs: number | null,
  s23WallMs: number | null,
  deterministicS23 = false,
) {
  const sampleDir = path.join(benchDirAbs, "samples", sampleId);
  const m2Collector = new Map<string, NodeTimingRecord>();
  const tStart = performance.now();

  try {
    const basic: BasicAnalysisHandoffV7 = basicAnalysisHandoffV7Schema.parse(
      JSON.parse(fs.readFileSync(path.join(sampleDir, "m1-basic-handoff.json"), "utf8")),
    );
    const spellbookSource = externalComboProcedureSnapshotSchema.parse(
      JSON.parse(fs.readFileSync(path.join(sampleDir, "spellbook-snapshot.json"), "utf8")),
    );
    const sbMetaPath = path.join(sampleDir, "spellbook-metadata.json");
    const spellbookMetadata: SpellbookVariantMetadataSnapshot | null = fs.existsSync(sbMetaPath)
      ? validateSpellbookMetadataSnapshotIntegrity(
          JSON.parse(fs.readFileSync(sbMetaPath, "utf8")),
          basic.snapshot.contentHash,
        )
      : null;

    const boundS24 = loadAndBindS24Response(
      path.join(sampleDir, "m2-s24-request.json"),
      path.join(sampleDir, "m2-s24-response.json"),
    );
    const s24Pkg = { ...boundS24.envelope, response: boundS24.response };

    const s23ReqPath = path.join(sampleDir, "m2-s23-request.json");
    const s23RespPath = path.join(sampleDir, "m2-s23-response.json");
    const useDeterministicS23 = deterministicS23 || (spellbookMetadata !== null && !fs.existsSync(s23RespPath));

    let s23Assessments: ComboAssessmentV2Input[] | undefined;
    let s23PkgInfo: Record<string, unknown> | null = null;
    if (!useDeterministicS23 && fs.existsSync(s23ReqPath)) {
      const s23ReqRaw = JSON.parse(fs.readFileSync(s23ReqPath, "utf8")) as Record<string, unknown>;
      const s23Pkg = s23ResponseEnvelopeSchema.parse(
        JSON.parse(fs.readFileSync(s23RespPath, "utf8")),
      );
      if (s23Pkg.requestHash !== s23ReqRaw.requestHash) {
        throw new Error(`S-23 requestHash mismatch for ${sampleId}: expected ${String(s23ReqRaw.requestHash)}, got ${s23Pkg.requestHash}.`);
      }
      s23Assessments = s23Pkg.assessments;
      s23PkgInfo = {
        executionKind: s23Pkg.executionKind,
        requestHash: s23Pkg.requestHash,
        agentId: s23Pkg.agentId,
        modelLabel: s23Pkg.modelLabel,
        completedAt: s23Pkg.completedAt,
        responseHash: wfHash(s23Pkg.assessments),
      };
    } else if (useDeterministicS23) {
      s23PkgInfo = {
        executionKind: "deterministic-spellbook-v1",
        scoringPolicyVersion: "ComboFeatureScorePolicy@1",
        metadataContentHash: spellbookMetadata?.contentHash ?? null,
      };
    }

    const baseRegistry = createAdvancedV2Registry({
      initialPlanImporter: () => s24Pkg.response,
      ...(useDeterministicS23
        ? { comboEvaluationMode: "deterministic-spellbook-v1" as const, spellbookMetadata }
        : s23Assessments
          ? { comboAssessments: () => s23Assessments! }
          : {}),
    });
    const timedRegistry = createTimedRegistry(ADVANCED_WORKFLOW_V2, baseRegistry, m2Collector);
    const compiled = compileWorkflow(ADVANCED_WORKFLOW_V2, timedRegistry);
    const tWf0 = performance.now();
    const execRes = await executeWorkflow(
      compiled,
      { basic, comboSource: spellbookSource },
      {
        clock: new SystemClock(),
        checkpoints: new InMemoryCheckpointStore(),
        runs: new InMemoryRunStore(),
      },
    );
    const m2DeterministicWallMs = roundMs(performance.now() - tWf0);
    const m2Nodes = attachEngineNodeDurations(m2Collector, execRes.nodeResults);

    const advanced: AdvancedAnalysisHandoffV4 = advancedAnalysisHandoffV4Schema.parse(execRes.values.advancedHandoff);
    const advancedHash = wfHash(advanced);
    writeJsonAtomic(path.join(sampleDir, "m2-advanced-handoff.json"), advanced);
    writeJsonAtomic(path.join(sampleDir, "m2-execution-evidence.json"), {
      schemaVersion: "Module2ExecutionEvidence@1",
      sampleId,
      workflowId: ADVANCED_WORKFLOW_V2.workflowId,
      workflowVersion: ADVANCED_WORKFLOW_V2.version,
      runId: execRes.runId,
      snapshotHash: advanced.snapshotHash,
      basicHandoffHash: advanced.basicHandoffHash,
      advancedHandoffHash: advancedHash,
      executionOrder: Object.keys(execRes.nodeResults),
      nodeHashes: Object.fromEntries(
        Object.entries(execRes.nodeResults).map(([id, r]) => [id, { version: r.nodeVersion, inputHash: r.inputHash, outputHash: r.outputHash }]),
      ),
      s24Provenance: {
        executionKind: s24Pkg.executionKind,
        requestHash: s24Pkg.requestHash,
        agentId: s24Pkg.agentId,
        modelLabel: s24Pkg.modelLabel,
        completedAt: s24Pkg.completedAt,
        responseHash: wfHash(s24Pkg.response),
      },
      s23Provenance: s23PkgInfo,
    });

    // Export A-31 request packet (zero numeric scores)
    const tA31Req0 = performance.now();
    const a31Packet = buildA31ReviewRequestPacket(basic, advanced);
    const cardOracleReference = basic.cardFacts.map(({ oracleId, name, zone, manaValue, faces }) => ({
      oracleId,
      name,
      zone,
      manaValue,
      faces: faces.map(({ faceIndex, name: fn, manaCost, typeLine, oracleText }) => ({
        faceIndex,
        name: fn,
        manaCost,
        typeLine,
        oracleText,
      })),
    }));
    const a31RequestBuildMs = roundMs(performance.now() - tA31Req0);
    const a31Lines = [
      "{",
      `  "packet": ${JSON.stringify(a31Packet)},`,
      `  "outputFormatNote": ${JSON.stringify(A31_DRAFT_FORMAT_NOTE)},`,
      `  "draftOutputSchemaHint": ${JSON.stringify(A31_DRAFT_OUTPUT_SCHEMA_HINT)},`,
      `  "cardOracleReference": [`,
      ...cardOracleReference.map((c, idx) => `    ${JSON.stringify(c)}${idx < cardOracleReference.length - 1 ? "," : ""}`),
      "  ]",
      "}",
    ];
    ensureDir(path.dirname(path.join(sampleDir, "m3-a31-request.json")));
    fs.writeFileSync(path.join(sampleDir, "m3-a31-request.json"), `${a31Lines.join("\n")}\n`, "utf8");

    const m2Timings = {
      schemaVersion: "BenchM2Timings@1",
      sampleId,
      status: "success",
      recordedAt: new Date().toISOString(),
      m2DeterministicWallMs,
      nodes: m2Nodes,
      semanticSubagents: {
        s24SubagentWallMs: s24WallMs,
        s23Triggered: !useDeterministicS23 && fs.existsSync(s23ReqPath),
        s23CandidateCount: advanced.knownCombos.retrieval.candidates.length,
        s23SubagentWallMs: !useDeterministicS23 && fs.existsSync(s23ReqPath) ? s23WallMs : 0,
      },
      a31RequestBuildMs,
      a31ItemCount: a31Packet.catalog.items.length,
    };
    writeJsonAtomic(path.join(sampleDir, "m2-timings.json"), m2Timings);

    console.log(JSON.stringify({
      action: "run-m2",
      sampleId,
      status: "success",
      m2DeterministicWallMs,
      s21Ms: m2Nodes["S-21"]?.executeMs ?? null,
      d13Ms: m2Nodes["D-13"]?.executeMs ?? null,
      s23Ms: m2Nodes["S-23"]?.executeMs ?? null,
      s24Ms: m2Nodes["S-24"]?.executeMs ?? null,
      m2HandoffMs: m2Nodes["M2-HANDOFF"]?.executeMs ?? null,
      synergies: advanced.mechanisms.relations.filter((r) => r.polarity === "synergy").length,
      antiSynergies: advanced.mechanisms.relations.filter((r) => r.polarity === "anti-synergy").length,
      comboRoutes: advanced.knownCombos.routeGroups.routes.length,
      a31ItemCount: a31Packet.catalog.items.length,
      a31RequestBuildMs,
    }, null, 2));
  } catch (err) {
    writeJsonAtomic(path.join(sampleDir, "failure.json"), {
      schemaVersion: "BenchStageFailure@1",
      sampleId,
      stage: "M2",
      failedAt: new Date().toISOString(),
      elapsedMs: roundMs(performance.now() - tStart),
      partialNodes: Object.fromEntries(m2Collector.entries()),
      message: err instanceof Error ? err.message : String(err),
      stack: err instanceof Error ? (err.stack ?? null) : null,
    });
    throw err;
  }
}

async function runM3AndM4Sample(benchDirAbs: string, sampleId: string, a31WallMs: number | null) {
  const sampleDir = path.join(benchDirAbs, "samples", sampleId);
  const m3Collector = new Map<string, NodeTimingRecord>();
  const m4Collector = new Map<string, NodeTimingRecord>();
  const tStart = performance.now();
  let stage = "M3";

  try {
    const basic = basicAnalysisHandoffV7Schema.parse(
      JSON.parse(fs.readFileSync(path.join(sampleDir, "m1-basic-handoff.json"), "utf8")),
    );
    const advanced = advancedAnalysisHandoffV4Schema.parse(
      JSON.parse(fs.readFileSync(path.join(sampleDir, "m2-advanced-handoff.json"), "utf8")),
    );
    const a31RequestPacket = buildA31ReviewRequestPacket(basic, advanced);
    const rawA31Response = JSON.parse(fs.readFileSync(path.join(sampleDir, "m3-a31-response.json"), "utf8")) as unknown;
    const { reviewPackage, protocol: a31Protocol } = loadAndBindA31ReviewPackage(a31RequestPacket, rawA31Response);
    if (a31Protocol === "draft-bound") {
      writeJsonAtomic(path.join(sampleDir, "m3-a31-bound-package.json"), reviewPackage);
    }

    // M3: REVIEW_WORKFLOW_V2 with timed registry
    const tM3Wall0 = performance.now();
    const timedM3Registry = createTimedRegistry(REVIEW_WORKFLOW_V2, createReviewWorkflowV2Registry(), m3Collector);
    const compiledM3 = compileWorkflow(REVIEW_WORKFLOW_V2, timedM3Registry);
    const policies = createDefaultModule3PolicyBundle();
    const execM3 = await executeWorkflow(
      compiledM3,
      {
        basic,
        advanced,
        policies,
        reviewPackage,
        playerIntent: null,
      },
      {
        clock: new SystemClock(),
        checkpoints: new InMemoryCheckpointStore(),
        runs: new InMemoryRunStore(),
      },
    );
    const m3DeterministicWallMs = roundMs(performance.now() - tM3Wall0);
    const m3Nodes = attachEngineNodeDurations(m3Collector, execM3.nodeResults);
    const reviewHandoff = reviewEvaluationHandoffSchema.parse(execM3.values.reviewHandoff);

    // M4: REPORT_WORKFLOW_V2 with timed registry
    stage = "M4";
    const tM4Wall0 = performance.now();
    const timedM4Registry = createTimedRegistry(REPORT_WORKFLOW_V2, createReportWorkflowV2Registry(), m4Collector);
    const compiledM4 = compileWorkflow(REPORT_WORKFLOW_V2, timedM4Registry);
    const execM4 = await executeWorkflow(
      compiledM4,
      {
        basic,
        advanced,
        reviewHandoff,
        policy: REPORT_POLICY_V2,
        optionalNarrative: null,
      },
      {
        clock: new SystemClock(),
        checkpoints: new InMemoryCheckpointStore(),
        runs: new InMemoryRunStore(),
      },
    );
    const m4WallMs = roundMs(performance.now() - tM4Wall0);
    const m4Nodes = attachEngineNodeDurations(m4Collector, execM4.nodeResults);
    const module4Handoff = module4HandoffSchema.parse(execM4.values.module4Handoff);

    // Strict post-M4 privacy & unlock guard verification
    stage = "M4-PRIVACY-VERIFY";
    const tPriv0 = performance.now();
    assertPlayerSafeProjection(JSON.parse(JSON.stringify(reviewHandoff.publicSummary)));
    assertPlayerSafeProjection(JSON.parse(JSON.stringify(module4Handoff.report)));
    assertPlayerSafeProjection(JSON.parse(JSON.stringify(module4Handoff.assistantPack)));
    assertMarkdownPrivacySafe(module4Handoff.reportMarkdown);

    const reportJsonStr = JSON.stringify(module4Handoff.report, null, 2);
    const packJsonStr = JSON.stringify(module4Handoff.assistantPack, null, 2);
    const leakedInReport = [...FORBIDDEN_PUBLIC_SUMMARY_KEYS].filter((k) => reportJsonStr.includes(`"${k}"`));
    const leakedInPack = [...FORBIDDEN_PUBLIC_SUMMARY_KEYS].filter((k) => packJsonStr.includes(`"${k}"`));
    const leakedInMd = [...FORBIDDEN_PUBLIC_SUMMARY_KEYS].filter((k) => module4Handoff.reportMarkdown.includes(k));
    if (leakedInReport.length || leakedInPack.length || leakedInMd.length || module4Handoff.privacyVerifiedZeroLeaks !== true) {
      throw new Error(`Privacy verification failed: report=${leakedInReport}, pack=${leakedInPack}, md=${leakedInMd}`);
    }

    const unlockSame = verifyAssistantPackUnlock(module4Handoff.assistantPack, basic.snapshot.contentHash);
    const unlockStale = verifyAssistantPackUnlock(module4Handoff.assistantPack, "0".repeat(64));
    if (!unlockSame.unlocked || unlockStale.unlocked) {
      throw new Error("Assistant unlock guard verification failed.");
    }
    if (reviewHandoff.publicSummary.bracketAssessment.recommendedBracket < 2) {
      throw new Error("PowerScaleSpec@1 violation: recommendedBracket < 2 without explicit exhibition playerIntent.");
    }
    const privacyVerifyMs = roundMs(performance.now() - tPriv0);

    writeJsonAtomic(path.join(sampleDir, "m3-review-handoff.json"), reviewHandoff);
    writeJsonAtomic(path.join(sampleDir, "m4-handoff.json"), module4Handoff);
    fs.writeFileSync(path.join(sampleDir, "report.json"), `${reportJsonStr}\n`, "utf8");
    fs.writeFileSync(path.join(sampleDir, "report.md"), module4Handoff.reportMarkdown, "utf8");
    fs.writeFileSync(path.join(sampleDir, "assistant-pack.json"), `${packJsonStr}\n`, "utf8");

    const privacyVerification = {
      schemaVersion: "PrivacyVerificationCredential@1",
      sampleId,
      verifiedAt: new Date().toISOString(),
      privacyVerifiedZeroLeaks: module4Handoff.privacyVerifiedZeroLeaks,
      checkedForbiddenKeysCount: FORBIDDEN_PUBLIC_SUMMARY_KEYS.size,
      leakedInReportJson: leakedInReport,
      leakedInAssistantPackJson: leakedInPack,
      leakedInReportMarkdown: leakedInMd,
      unlockCheckSameSnapshot: unlockSame.unlocked,
      unlockCheckStaleSnapshot: unlockStale.unlocked,
      reportHash: module4Handoff.reportHash,
      assistantPackHash: module4Handoff.assistantPackHash,
      reportMdSha256: sha256Text(module4Handoff.reportMarkdown),
    };
    writeJsonAtomic(path.join(sampleDir, "privacy-verification.json"), privacyVerification);

    const a31Decisions = reviewHandoff.internal.reviewResult.decisions;
    const a31Summary = {
      total: a31Decisions.length,
      accepted: a31Decisions.filter((d) => d.verdict === "accepted").length,
      rejected: a31Decisions.filter((d) => d.verdict === "rejected").length,
      unresolved: a31Decisions.filter((d) => d.verdict === "unresolved").length,
      planRevisions: reviewHandoff.internal.reviewResult.planRevisions.length,
      crossBranchNotes: reviewHandoff.internal.reviewResult.crossBranchNotes.length,
    };
    const a32Entries = reviewHandoff.internal.finalLedger.entries;
    const a32Summary = {
      total: a32Entries.length,
      accepted: a32Entries.filter((e) => e.finalVerdict === "accepted").length,
      rejected: a32Entries.filter((e) => e.finalVerdict === "rejected").length,
      unresolved: a32Entries.filter((e) => e.finalVerdict === "unresolved").length,
      acceptedPlanPaths: reviewHandoff.internal.finalLedger.finalPlan.acceptedPathCount,
    };

    writeJsonAtomic(path.join(sampleDir, "m3-m4-timings.json"), {
      schemaVersion: "BenchM3M4Timings@1",
      sampleId,
      status: "success",
      recordedAt: new Date().toISOString(),
      m3DeterministicWallMs,
      a31SubagentWallMs: a31WallMs,
      m3Nodes,
      m4WallMs,
      m4Nodes,
      privacyVerifyMs,
    });

    const runSummary = {
      sampleId,
      deckName: module4Handoff.report.deckOverview.deckName,
      commanders: module4Handoff.report.deckOverview.commanders.map((c) => c.name),
      privacyVerifiedZeroLeaks: module4Handoff.privacyVerifiedZeroLeaks,
      power: module4Handoff.report.assessments.power,
      bracket: {
        floorBracket: module4Handoff.report.assessments.bracket.floorBracket,
        recommendedBracket: module4Handoff.report.assessments.bracket.recommendedBracket,
        gameChangerCount: module4Handoff.report.assessments.bracket.gameChangerCount,
        activeTwoCardComboCount: module4Handoff.report.assessments.bracket.activeTwoCardComboCount,
        hits: module4Handoff.report.assessments.bracket.hits.map((h) => `${h.rule}(B${h.minimumBracket})`),
      },
      confidence: {
        level: module4Handoff.report.assessments.confidence.level,
        score: module4Handoff.report.assessments.confidence.score,
        limitations: module4Handoff.report.assessments.confidence.limitations,
      },
      planSpeedTier: reviewHandoff.internal.jointFeasibility.planSpeedTier,
      primaryPlanSummary: module4Handoff.report.rule0Brief.primaryPlanSummaries[0] ?? module4Handoff.report.rule0Brief.headline,
      a31Summary,
      a32Summary,
      synergyRelationCount: advanced.mechanisms.relations.filter((r) => r.polarity === "synergy").length,
      antiSynergyRelationCount: advanced.mechanisms.relations.filter((r) => r.polarity === "anti-synergy").length,
      equivalenceGroupCount: advanced.mechanisms.equivalenceGroups.length,
      chainCount: advanced.mechanisms.chains.length,
      candidateLoopCount: advanced.mechanisms.candidateLoops.length,
      confirmedCombos: module4Handoff.report.mechanismsAndCombos.confirmedCombos.length,
      excludedCombos: module4Handoff.report.mechanismsAndCombos.infeasibleOrExcludedCombos.length,
      verifiedComboRoutesReachable: reviewHandoff.internal.jointFeasibility.deckWinLineReachability?.uniqueVerifiedRouteCount ?? 0,
      diagnosticsCount: module4Handoff.report.diagnostics.length,
      diagnostics: module4Handoff.report.diagnostics.map((d) => `[${d.severity}] ${d.category}: ${d.title}`),
      archetype: module4Handoff.report.archetypeProfile,
      reportHash: module4Handoff.reportHash,
      assistantPackHash: module4Handoff.assistantPackHash,
    };
    writeJsonAtomic(path.join(sampleDir, "run-summary.json"), runSummary);

    console.log(JSON.stringify({
      action: "run-m3-m4",
      sampleId,
      status: "success",
      m3DeterministicWallMs,
      m4WallMs,
      a31SubagentWallMs: a31WallMs,
      power: runSummary.power.pointEstimate,
      bracket: `${runSummary.bracket.floorBracket}/${runSummary.bracket.recommendedBracket}`,
      confidence: runSummary.confidence.score,
      a31Summary,
      a32Summary,
      confirmedCombos: runSummary.confirmedCombos,
      verifiedComboRoutesReachable: runSummary.verifiedComboRoutesReachable,
    }, null, 2));
  } catch (err) {
    writeJsonAtomic(path.join(sampleDir, "failure.json"), {
      schemaVersion: "BenchStageFailure@1",
      sampleId,
      stage,
      failedAt: new Date().toISOString(),
      elapsedMs: roundMs(performance.now() - tStart),
      partialM3Nodes: Object.fromEntries(m3Collector.entries()),
      partialM4Nodes: Object.fromEntries(m4Collector.entries()),
      message: err instanceof Error ? err.message : String(err),
      stack: err instanceof Error ? (err.stack ?? null) : null,
    });
    throw err;
  }
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function summarizeBench(benchDirAbs: string, samples: string[]) {
  type NodeMetricEntry = {
    module: string;
    kind: string;
    values: number[];
    failures: number;
    rejections: number;
  };
  const orderedKeys: Array<{ key: string; module: string; kind: string }> = [
    { key: "I-01", module: "Intake", kind: "Deterministic CPU" },
    { key: "I-02", module: "Intake", kind: "Local SQLite I/O" },
    { key: "I-04", module: "Intake", kind: "Deterministic CPU" },
    { key: "CATALOG-SELECT", module: "Intake", kind: "Local SQLite I/O" },
    { key: "CATALOG-READ", module: "Intake", kind: "Multi-Pkg Verify I/O" },
    { key: "CARD-SCORE-READ", module: "Intake", kind: "Local SQLite I/O" },
    { key: "SPELLBOOK-LOAD", module: "Intake", kind: "Frozen Snapshot I/O" },
    { key: "I-03", module: "M1", kind: "Deterministic CPU" },
    { key: "D-10", module: "M1", kind: "Deterministic CPU" },
    { key: "B-01", module: "M1", kind: "Deterministic CPU" },
    { key: "D-12", module: "M1", kind: "Deterministic CPU" },
    { key: "B-02", module: "M1", kind: "Deterministic CPU" },
    { key: "M2-INPUT", module: "M2", kind: "Deterministic CPU" },
    { key: "S-24-REQ", module: "M2", kind: "Deterministic CPU" },
    { key: "S-24-LLM", module: "M2", kind: "Semantic (subagent-flash)" },
    { key: "S-24-CPU", module: "M2", kind: "Deterministic CPU" },
    { key: "D-13", module: "M2", kind: "Deterministic CPU" },
    { key: "S-23-REQ", module: "M2", kind: "Deterministic CPU" },
    { key: "S-23-LLM", module: "M2", kind: "Semantic (subagent-flash)" },
    { key: "S-23-CPU", module: "M2", kind: "Deterministic CPU" },
    { key: "S-21", module: "M2", kind: "Deterministic CPU" },
    { key: "M2-HANDOFF", module: "M2", kind: "Deterministic CPU" },
    { key: "M3-INPUT", module: "M3", kind: "Deterministic CPU" },
    { key: "A-31-REQ", module: "M3", kind: "Deterministic CPU" },
    { key: "A-31-LLM", module: "M3", kind: "Semantic (subagent-flash)" },
    { key: "A-31-CPU", module: "M3", kind: "Deterministic CPU" },
    { key: "A-32", module: "M3", kind: "Deterministic CPU" },
    { key: "D-14", module: "M3", kind: "Deterministic CPU" },
    { key: "R-40", module: "M3", kind: "Deterministic CPU" },
    { key: "R-41", module: "M3", kind: "Deterministic CPU" },
    { key: "R-42", module: "M3", kind: "Deterministic CPU" },
    { key: "R-43", module: "M3", kind: "Deterministic CPU" },
    { key: "M3-HANDOFF", module: "M3", kind: "Deterministic CPU" },
    { key: "M4-INPUT", module: "M4", kind: "Deterministic CPU" },
    { key: "P-51", module: "M4", kind: "Deterministic CPU" },
    { key: "P-52", module: "M4", kind: "Deterministic CPU" },
    { key: "M4-HANDOFF", module: "M4", kind: "Deterministic CPU" },
    { key: "M4-PRIVACY", module: "M4", kind: "Deterministic CPU" },
  ];

  const byNode = new Map<string, NodeMetricEntry>(
    orderedKeys.map((k) => [k.key, { module: k.module, kind: k.kind, values: [], failures: 0, rejections: 0 }]),
  );

  const deckMatrix: Array<Record<string, unknown>> = [];
  const deckOverviews: Array<Record<string, unknown>> = [];

  for (const sampleId of samples) {
    const sampleDir = path.join(benchDirAbs, "samples", sampleId);
    const readIf = (file: string) => {
      const p = path.join(sampleDir, file);
      return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : null;
    };
    const m1 = readIf("m1-timings.json");
    const m2 = readIf("m2-timings.json");
    const m34 = readIf("m3-m4-timings.json");
    const summary = readIf("run-summary.json");
    const failure = readIf("failure.json");
    const v14Audit = readIf("m1-v14-v19-audit.json");

    const row: Record<string, number | null> = {};
    const record = (key: string, val: number | null | undefined, skipWhenNull = true) => {
      if (typeof val === "number" && Number.isFinite(val)) {
        row[key] = roundMs(val);
        byNode.get(key)?.values.push(val);
      } else {
        row[key] = skipWhenNull ? null : 0;
      }
    };

    if (m1) {
      for (const k of ["I-01", "I-02", "I-04", "CATALOG-SELECT", "CATALOG-READ", "CARD-SCORE-READ", "SPELLBOOK-LOAD"]) {
        record(k, m1.intake?.[k]);
      }
      for (const k of ["I-03", "D-10", "B-01", "D-12", "B-02"]) {
        record(k, m1.nodes?.[k]?.executeMs);
      }
      record("S-24-REQ", m1.requestExport?.s24RequestBuildMs);
      if (m1.requestExport?.d13CandidateCount > 0) {
        record("S-23-REQ", m1.requestExport?.s23RequestBuildMs);
      } else {
        row["S-23-REQ"] = null;
      }
    }

    if (m2) {
      record("M2-INPUT", m2.nodes?.["M2-INPUT"]?.executeMs);
      record("S-24-LLM", m2.semanticSubagents?.s24SubagentWallMs);
      record("S-24-CPU", m2.nodes?.["S-24"]?.executeMs);
      record("D-13", m2.nodes?.["D-13"]?.executeMs);
      if (m2.semanticSubagents?.s23Triggered) {
        record("S-23-LLM", m2.semanticSubagents?.s23SubagentWallMs);
      } else {
        row["S-23-LLM"] = null;
      }
      record("S-23-CPU", m2.nodes?.["S-23"]?.executeMs);
      record("S-21", m2.nodes?.["S-21"]?.executeMs);
      record("M2-HANDOFF", m2.nodes?.["M2-HANDOFF"]?.executeMs);
      record("A-31-REQ", m2.a31RequestBuildMs);
    }

    if (m34) {
      record("M3-INPUT", m34.m3Nodes?.["M3-INPUT"]?.executeMs);
      record("A-31-LLM", m34.a31SubagentWallMs);
      record("A-31-CPU", m34.m3Nodes?.["A-31"]?.executeMs);
      for (const k of ["A-32", "D-14", "R-40", "R-41", "R-42", "R-43", "M3-HANDOFF"]) {
        record(k, m34.m3Nodes?.[k]?.executeMs);
      }
      for (const k of ["M4-INPUT", "P-51", "P-52", "M4-HANDOFF"]) {
        record(k, m34.m4Nodes?.[k]?.executeMs);
      }
      record("M4-PRIVACY", m34.privacyVerifyMs);
    }

    if (summary?.a31Summary?.rejected > 0) {
      byNode.get("A-31-LLM")!.rejections += summary.a31Summary.rejected;
    }
    if (failure) {
      const target = byNode.get(failure.stage);
      if (target) target.failures += 1;
    }

    // Critical-path vs cumulative calculations
    const n = (k: string) => row[k] ?? 0;
    const intakeSumMs = roundMs(n("I-01") + n("I-02") + n("I-04") + n("CATALOG-SELECT") + n("CATALOG-READ") + n("CARD-SCORE-READ") + n("SPELLBOOK-LOAD"));
    const m1SumMs = roundMs(n("I-03") + n("D-10") + n("B-01") + n("D-12") + n("B-02"));
    const m2BranchA = n("S-24-REQ") + n("S-24-LLM") + n("S-24-CPU");
    const m2BranchB = n("D-13") + n("S-23-REQ") + n("S-23-LLM") + n("S-23-CPU");
    const m2BranchC = n("S-21");
    const m2CritMs = roundMs(n("M2-INPUT") + Math.max(m2BranchA, m2BranchB, m2BranchC) + n("M2-HANDOFF"));
    const m2SumMs = roundMs(n("M2-INPUT") + m2BranchA + m2BranchB + m2BranchC + n("M2-HANDOFF"));
    const m2DetOnlyMs = roundMs(n("M2-INPUT") + n("S-24-REQ") + n("S-24-CPU") + n("D-13") + n("S-23-REQ") + n("S-23-CPU") + n("S-21") + n("M2-HANDOFF"));

    const m3CritMs = roundMs(
      n("M3-INPUT") + n("A-31-REQ") + n("A-31-LLM") + n("A-31-CPU") +
      n("A-32") + n("D-14") + n("R-40") + Math.max(n("R-41"), n("R-42")) + n("R-43") + n("M3-HANDOFF"),
    );
    const m3SumMs = roundMs(
      n("M3-INPUT") + n("A-31-REQ") + n("A-31-LLM") + n("A-31-CPU") +
      n("A-32") + n("D-14") + n("R-40") + n("R-41") + n("R-42") + n("R-43") + n("M3-HANDOFF"),
    );
    const m3DetOnlyMs = roundMs(m3SumMs - n("A-31-LLM"));

    const m4CritMs = roundMs(n("M4-INPUT") + Math.max(n("P-51"), n("P-52")) + n("M4-HANDOFF") + n("M4-PRIVACY"));
    const m4SumMs = roundMs(n("M4-INPUT") + n("P-51") + n("P-52") + n("M4-HANDOFF") + n("M4-PRIVACY"));

    const e2eCriticalWallMs = roundMs(intakeSumMs + m1SumMs + m2CritMs + m3CritMs + m4CritMs);
    const e2eCumulativeNodeMs = roundMs(intakeSumMs + m1SumMs + m2SumMs + m3SumMs + m4SumMs);
    const e2eDeterministicOnlyMs = roundMs(intakeSumMs + m1SumMs + m2DetOnlyMs + m3DetOnlyMs + m4SumMs);

    deckMatrix.push({ sampleId, status: failure ? "failed" : summary ? "success" : "partial", ...row });
    deckOverviews.push({
      sampleId,
      status: failure ? `failed@${failure.stage}` : summary ? "success" : "partial",
      commanders: summary?.commanders ?? [],
      intakeMs: intakeSumMs,
      m1Ms: m1SumMs,
      m2CritMs,
      m2DetOnlyMs,
      m3CritMs,
      m3DetOnlyMs,
      m4CritMs,
      e2eCriticalWallMs,
      e2eCumulativeNodeMs,
      e2eDeterministicOnlyMs,
      power: summary?.power?.pointEstimate ?? null,
      powerRange: summary?.power ? [summary.power.lowerBound, summary.power.upperBound] : null,
      bracket: summary?.bracket ? `${summary.bracket.floorBracket}/${summary.bracket.recommendedBracket}` : null,
      bracketHits: summary?.bracket?.hits ?? [],
      confidence: summary?.confidence?.score ?? null,
      archetype: summary?.archetype?.primaryArchetype ?? null,
      primaryPlanSummary: summary?.primaryPlanSummary ?? null,
      d13Candidates: m2?.semanticSubagents?.s23CandidateCount ?? 0,
      confirmedCombos: summary?.confirmedCombos ?? 0,
      verifiedComboRoutesReachable: summary?.verifiedComboRoutesReachable ?? 0,
      synergyRelations: summary?.synergyRelationCount ?? 0,
      antiSynergyRelations: summary?.antiSynergyRelationCount ?? 0,
      equivalenceGroups: summary?.equivalenceGroupCount ?? 0,
      a31Summary: summary?.a31Summary ?? null,
      a32Summary: summary?.a32Summary ?? null,
      privacyVerifiedZeroLeaks: summary?.privacyVerifiedZeroLeaks ?? null,
      v18UnprojectedOpHits: v14Audit?.v18UnprojectedOpHitCount ?? 0,
      unprojectedCount: v14Audit?.unprojectedCount ?? 0,
      failureMessage: failure?.message ?? null,
    });
  }

  const grandCumulativeMs = [...byNode.values()].reduce(
    (sum, entry) => sum + entry.values.reduce((a, b) => a + b, 0),
    0,
  );
  const grandDeterministicMs = [...byNode.entries()]
    .filter(([, entry]) => !entry.kind.startsWith("Semantic"))
    .reduce((sum, [, entry]) => sum + entry.values.reduce((a, b) => a + b, 0), 0);

  const nodeStats = orderedKeys.map(({ key, module, kind }) => {
    const entry = byNode.get(key)!;
    const sorted = [...entry.values].sort((a, b) => a - b);
    const total = sorted.reduce((a, b) => a + b, 0);
    const mean = sorted.length > 0 ? total / sorted.length : 0;
    return {
      node: key,
      module,
      kind,
      triggers: sorted.length,
      minMs: sorted.length > 0 ? roundMs(sorted[0]) : null,
      p50Ms: sorted.length > 0 ? roundMs(percentile(sorted, 0.5)) : null,
      meanMs: sorted.length > 0 ? roundMs(mean) : null,
      p90Ms: sorted.length > 0 ? roundMs(percentile(sorted, 0.9)) : null,
      maxMs: sorted.length > 0 ? roundMs(sorted[sorted.length - 1]) : null,
      totalMs: roundMs(total),
      shareOfAllPct: grandCumulativeMs > 0 ? Number(((total / grandCumulativeMs) * 100).toFixed(2)) : 0,
      shareOfDetPct: !kind.startsWith("Semantic") && grandDeterministicMs > 0
        ? Number(((total / grandDeterministicMs) * 100).toFixed(2))
        : null,
      failures: entry.failures,
      rejections: entry.rejections,
    };
  });

  const payload = {
    schemaVersion: "Hard10M1M4BenchmarkSummary@1",
    generatedAt: new Date().toISOString(),
    benchDir: path.relative(REPO_ROOT, benchDirAbs).replaceAll("\\", "/"),
    policySha: GUARDED_POLICY_SHA,
    grandTotals: {
      cumulativeAllMs: roundMs(grandCumulativeMs),
      cumulativeDeterministicAndIoMs: roundMs(grandDeterministicMs),
      cumulativeSemanticWallMs: roundMs(grandCumulativeMs - grandDeterministicMs),
    },
    tableA_deckOverviews: deckOverviews,
    tableB_nodeStats: nodeStats,
    tableC_deckNodeMatrix: deckMatrix,
  };
  writeJsonAtomic(path.join(benchDirAbs, "benchmark-summary.json"), payload);
  console.log(JSON.stringify(payload, null, 2));
}

async function precheckCustomDeck(benchDirAbs: string, sampleId: string, deckFile: string, fetchSpellbook: boolean) {
  const sampleDir = path.join(benchDirAbs, "samples", sampleId);
  ensureDir(sampleDir);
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
  try {
    const deckTxtPath = path.resolve(REPO_ROOT, deckFile);
    const ingested = ingestDeckSource({
      kind: "text",
      name: sampleId,
      text: fs.readFileSync(deckTxtPath, "utf8"),
      reference: path.relative(REPO_ROOT, deckTxtPath).replaceAll("\\", "/"),
    });
    const draft = resolveDeckDraft(ingested, version, cardRepo);
    const { validation } = validateCommanderDeckWithEvidenceV2(draft, COMMANDER_POLICY, EVALUATED_AT, {
      cardDataVersion: version,
    });
    const snapshot = buildResolvedDeckSnapshot({
      draft,
      validation,
      dataVersions: { cardData: version, commanderPolicy: COMMANDER_POLICY.version },
      createdAt: EVALUATED_AT,
    });
    const preFacts = extractCardFactsV2(snapshot, EXTRACTOR_VERSION);
    const intrinsicFacts = collectIntrinsicFacts(preFacts);
    const selection = catalog.selectForDeck({
      deckId: sampleId,
      policySha: GUARDED_POLICY_SHA,
      cardDataset: { relativePath: dbRelPath, sha256: pointer.sha256, dataVersion: version },
      facts: intrinsicFacts,
    });
    let scoreStatus: Record<string, unknown>;
    try {
      const scoreRes = scoreRepo.scoreDeck(scoreDeckInput(snapshot), scoreWeightPolicy);
      scoreStatus = { status: "ok", scoredCards: scoreRes.contributions.length };
    } catch (err) {
      scoreStatus = { status: "error", message: err instanceof Error ? err.message : String(err) };
    }
    let spellbookStatus: Record<string, unknown> = { status: "skipped" };
    const sbPath = path.join(sampleDir, "spellbook-snapshot.json");
    if (fs.existsSync(sbPath) || fetchSpellbook) {
      let sbRaw: string;
      if (fs.existsSync(sbPath)) {
        sbRaw = fs.readFileSync(sbPath, "utf8");
      } else {
        const sbClient = createSpellbookProcedureHttpSource({
          apiContractVersion: SPELLBOOK_PROCEDURE_HTTP_CONTRACT.apiContractVersion,
          apiSchemaSha256: SPELLBOOK_PROCEDURE_HTTP_CONTRACT.apiSchemaSha256,
          userAgent: "pox-commander-analysis-dev/0.1 (local-eval)",
          timeoutMs: 30_000,
          maximumResponseBytes: 8_388_608,
          maximumIncludedRecords: 512,
        });
        const captured = await sbClient.capture(createD13DeckIdentity(snapshot));
        sbRaw = JSON.stringify(captured, null, 2);
        fs.writeFileSync(sbPath, sbRaw, "utf8");
      }
      const parsedSb = externalComboProcedureSnapshotSchema.parse(JSON.parse(sbRaw));
      const d13 = retrieveComboCandidatesV3(snapshot, preFacts, parsedSb);
      spellbookStatus = {
        status: "ok",
        procedures: parsedSb.procedures.length,
        d13Candidates: d13.candidates.length,
        excludedTemplates: d13.excludedTemplates.length,
        candidates: d13.candidates.map((c) => ({
          id: c.sourceRecordId,
          cards: c.components.map((x) => x.name),
        })),
      };
    }
    console.log(
      JSON.stringify(
        {
          sampleId,
          validForAnalysis: validation.validForAnalysis,
          errors: validation.errors,
          commanders: snapshot.commanders.map((c) => c.name),
          deckSize: snapshot.commanders.reduce((s, c) => s + c.quantity, 0) + snapshot.mainboard.reduce((s, c) => s + c.quantity, 0),
          uniqueOracles: preFacts.length,
          cardScores: scoreStatus,
          semanticSelection: selection.summary,
          spellbook: spellbookStatus,
        },
        null,
        2,
      ),
    );
  } finally {
    scoreRepo.close();
    catalog.close();
    db.close();
  }
}

async function fetchSpellbookV2ForSample(benchDirAbs: string, sampleId: string) {
  const sampleDir = path.join(benchDirAbs, "samples", sampleId);
  const basic = basicAnalysisHandoffV7Schema.parse(
    JSON.parse(fs.readFileSync(path.join(sampleDir, "m1-basic-handoff.json"), "utf8")),
  );
  const sbClient = createSpellbookV2HttpSource({
    apiContractVersion: SPELLBOOK_METADATA_CAPTURE_CONTRACT.apiContractVersion,
    apiSchemaSha256: SPELLBOOK_METADATA_CAPTURE_CONTRACT.apiSchemaSha256,
    userAgent: "pox-commander-analysis-dev/0.1 (local-eval)",
    timeoutMs: 30_000,
    maximumResponseBytes: 8_388_608,
    maximumIncludedRecords: 512,
  });
  const t0 = performance.now();
  const { snapshot, metadata } = await sbClient.capture(createD13DeckIdentity(basic.snapshot));
  const elapsedMs = roundMs(performance.now() - t0);
  writeJsonAtomic(path.join(sampleDir, "spellbook-snapshot.json"), snapshot);
  writeJsonAtomic(path.join(sampleDir, "spellbook-metadata.json"), metadata);
  const tagCounts: Record<string, number> = {};
  for (const rec of Object.values(metadata.recordsBySourceId)) {
    const k = rec.bracketTag ?? "null";
    tagCounts[k] = (tagCounts[k] ?? 0) + 1;
  }
  console.log(
    JSON.stringify(
      {
        action: "fetch-spellbook-v2",
        sampleId,
        elapsedMs,
        procedures: snapshot.procedures.length,
        metadataRecords: Object.keys(metadata.recordsBySourceId).length,
        bracketTagCounts: tagCounts,
        metadataContentHash: metadata.contentHash,
      },
      null,
      2,
    ),
  );
}

async function main() {
  const { command, opts, flags } = parseCliArgs(process.argv.slice(2));
  if (opts.has("--policy-sha")) {
    GUARDED_POLICY_SHA = opts.get("--policy-sha")!;
  }
  const benchDirRel = opts.get("--bench-dir") ?? DEFAULT_BENCH_DIR_REL;
  const benchDirAbs = path.resolve(REPO_ROOT, benchDirRel);
  const samples = (opts.get("--samples")?.split(",").map((s) => s.trim()).filter(Boolean)) ?? [...DEFAULT_SAMPLES];
  const deckFile = opts.get("--deck-file");
  const fetchSpellbook = flags.has("--fetch-spellbook") || opts.has("--fetch-spellbook");
  const deterministicS23 = flags.has("--deterministic-s23") || opts.has("--deterministic-s23");

  switch (command) {
    case "precheck-deck":
      await precheckCustomDeck(benchDirAbs, requireOpt(opts, "--sample"), requireOpt(opts, "--deck-file"), fetchSpellbook);
      return;
    case "fetch-spellbook-v2":
      await fetchSpellbookV2ForSample(benchDirAbs, requireOpt(opts, "--sample"));
      return;
    case "run-m1":
      await runM1Batch(benchDirAbs, samples, { deckFile, fetchSpellbook });
      return;
    case "validate-response":
      validateNodeResponse(
        requireOpt(opts, "--kind"),
        requireOpt(opts, "--request"),
        requireOpt(opts, "--response"),
      );
      return;
    case "run-m2":
      await runM2Sample(
        benchDirAbs,
        requireOpt(opts, "--sample"),
        opts.has("--s24-wall-ms") ? Number(opts.get("--s24-wall-ms")) : null,
        opts.has("--s23-wall-ms") ? Number(opts.get("--s23-wall-ms")) : null,
        deterministicS23,
      );
      return;
    case "run-m3-m4":
      await runM3AndM4Sample(
        benchDirAbs,
        requireOpt(opts, "--sample"),
        opts.has("--a31-wall-ms") ? Number(opts.get("--a31-wall-ms")) : null,
      );
      return;
    case "summarize":
      summarizeBench(benchDirAbs, samples);
      return;
    default:
      throw new Error(`Unknown command "${command ?? ""}". Supported: run-m1, validate-response, run-m2, run-m3-m4, summarize`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack ?? err.message : String(err));
  process.exit(1);
});
