import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import Database from "better-sqlite3";
import { z } from "zod";
import { hashCardDatabase } from "@/lib/card-dataset-location";
import { cardDatasetVersion } from "@/lib/scryfall-card-data";
import { createWorkflowContentHash as wfHash } from "@/lib/workflow/content-hash";
import { createSemanticArtifactHash as semHash } from "@/lib/workflow/semantic-cache";
import {
  FrozenClock,
  InMemoryCheckpointStore,
  InMemoryRunStore,
  compileWorkflow,
  executeWorkflow,
} from "@/lib/workflow/engine";
import { SqliteWorkflowStore } from "@/lib/workflow/sqlite-store";
import type { CommanderPolicy, ResolvedDeckDraft, ResolvedDeckSnapshot } from "@/lib/workflow/contracts";
import { ingestDeckSource } from "@/lib/workflow/nodes/i01-deck-ingest";
import { createLocalCardRepository, resolveDeckDraft } from "@/lib/workflow/nodes/i02-card-resolve";
import { buildResolvedDeckSnapshot } from "@/lib/workflow/nodes/i04-snapshot-build";
import { collectIntrinsicFacts } from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import { indexPinnedRules, pinnedRuleSourceSchema, selectRuleEvidence } from "@/lib/analysis-v2/rule-evidence";
import { emitSharedJsonSchemaStaticType } from "@/lib/analysis-v2/request-static-types-v2";
import {
  createD13DeckIdentity,
  externalComboProcedureSnapshotSchema,
} from "@/lib/analysis-v2/combo-retrieval-v2";
import {
  SPELLBOOK_PROCEDURE_HTTP_CONTRACT,
  SpellbookProcedureHttpError,
  createSpellbookProcedureHttpSource,
} from "@/lib/analysis-v2/spellbook-procedure-http";
import { hashTerraBytes } from "@/modules/data-foundation/semantics/terra-agent-artifacts";
import { createSemanticDataBinding, parseSemanticDataRequest } from "@/modules/data-foundation/semantics/terra-data-artifacts";
import {
  exportSemanticDataTask,
  importSemanticDataTask,
  readValidatedSemanticDataTask,
} from "@/modules/data-foundation/semantics/terra-data-task";
import {
  createDeclarationAuditInput,
  DECLARATION_AUDIT_POLICY,
} from "@/modules/data-foundation/semantics/terra-general-audit";
import {
  createDeclarationAuditInput as createLinkedChoiceAuditInput,
} from "@/modules/data-foundation/semantics/terra-linked-choice-audit";
import { planCompactTenCardBatches } from "@/modules/data-foundation/semantics/compact-batching";
import { PreparedSemanticRepository } from "@/modules/data-foundation/semantics/prepared-snapshot-v2";
import {
  createPinnedRulesReference,
  createWorkspaceArtifactReader,
  resolveAndVerifyPinnedRules,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
import {
  createCompactSemanticDataBinding,
  parseCompactSemanticDataRequest,
  serializeCompactJson,
} from "@/modules/data-foundation/semantics/compact-data-artifacts";
import {
  COMPACT_RULE_ALIGNED_POLICY,
  createCompactDeclarationPreparation,
} from "@/modules/data-foundation/semantics/compact-general-preparation";
import {
  COMPACT_DECLARATION_AUDIT_POLICY,
  createCompactDeclarationAuditInput,
} from "@/modules/data-foundation/semantics/compact-general-audit";
import {
  exportCompactSemanticDataTask,
  importCompactSemanticDataTask,
  readCompactSemanticDataTask,
  readValidatedCompactSemanticDataTask,
} from "@/modules/data-foundation/semantics/compact-data-task";
import {
  buildPreparedSemanticSnapshotV3,
  openPreparedSemanticRepository,
  type SnapshotV3Selection,
} from "@/modules/data-foundation/semantics/prepared-snapshot-v3";
import { CardScoreRepository } from "@/modules/data-foundation/card-scores/snapshot";
import { cardScoreSelectionSchema, cardScoreWeightPolicySchema } from "@/modules/data-foundation/card-scores/contracts";
import { extractCardFactsV2 } from "@/modules/data-foundation/card-facts-v2";
import { validateCommanderDeckWithEvidenceV2 } from "@/modules/deck-analysis/01-basic-analysis/construction-v2";
import { analyzeManaV2 } from "@/modules/deck-analysis/01-basic-analysis/mana-v2";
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
  S24_INITIAL_PLAN_V2_VERSION,
  assembleInitialPlanV2,
  bindS24DraftToResponseV2,
  initialPlanResponseV2Schema,
  projectInitialPlanDraftInputV2,
  s24DraftResponseSchema,
  s24RefMapSchema,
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
  a31ReviewRequestPacketSchema,
  assertPlayerSafeProjection,
  bindA31ReviewDraftToPackageV2,
  buildA31ReviewRequestPacket,
  onlineReviewPackageV2Schema,
  runCurrentReviewEvaluationWorkflow,
} from "@/modules/deck-analysis/03-review-and-evaluation";
import {
  assertMarkdownPrivacySafe,
  runCurrentReportAndAssistantPackageWorkflow,
  verifyAssistantPackUnlock,
} from "@/modules/deck-analysis/04-report";

const REPO_ROOT = fs.realpathSync(process.cwd());
const DEFAULT_SAMPLES = [
  "CS027", "CS036", "CS045", "CS053", "CS077",
  "CS078", "CS083", "CS086", "CS094", "CS098",
] as const;

const DEFAULT_WORKSPACE_REL = ".runtime/analysis-v2/hard-10-dev-20261128";
const HARD_10_ROOT = "commander-test-decks-100/first-batch-hard-10";
const HARD_10_INPUTS_ROOT = `${HARD_10_ROOT}/inputs`;
const SCORE_SELECTION_PATH = "data/card-score-snapshots/card-score-selection-incremental-20261123.json";
const SCORE_WEIGHT_POLICY_PATH = "config/policies/card-score-weights-v1.json";
const RULES_MANIFEST_PATH = "config/policies/comprehensive-rules-2026-09-25.json";
const BASELINE_COMPLETE_MANIFESTS = [
  "data/semantic-snapshots/prepared-v2-manifest-072d832a7e40e08cbfb0645114cb430909e2a5c6c1827584a734a12295c9cb8d.json",
  "data/semantic-snapshots/prepared-v2-manifest-605ea6178d52029b6311da21351f6fc726c9c8d58276cfce9067217239a4dd0a.json",
] as const;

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

const activeCardPointerSchema = z.object({
  schemaVersion: z.literal("CardDatasetPointer@1"),
  relativePath: z.string().min(1),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  dataVersion: z.string().min(1),
  installedAt: z.string().min(1),
});

const deckInputJsonSchema = z.object({
  schemaVersion: z.literal("CommanderTestAnalysisInput@1"),
  sampleId: z.string().min(1),
  name: z.string().min(1),
  localCardDataset: activeCardPointerSchema,
  cards: z.array(z.object({
    oracleId: z.string().min(1),
    name: z.string().min(1),
    quantity: z.number().int().positive(),
    zone: z.enum(["commanders", "mainboard"]),
  })),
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

function parseS24DevPackage(responsePath: string, refMapDir: string) {
  const raw = JSON.parse(fs.readFileSync(path.resolve(responsePath), "utf8")) as Record<string, unknown>;
  if (raw?.schemaVersion === "S24DevDraftResponsePackage@1") {
    const pkg = s24DraftResponseEnvelopeSchema.parse(raw);
    const refMapPath = path.join(refMapDir, "m2-s24-refmap.json");
    if (!fs.existsSync(refMapPath)) {
      throw new Error(`Missing S-24 refMap for draft binding: ${refMapPath}`);
    }
    const refMap = s24RefMapSchema.parse(JSON.parse(fs.readFileSync(refMapPath, "utf8")));
    return {
      executionKind: pkg.executionKind,
      requestHash: pkg.requestHash,
      agentId: pkg.agentId,
      modelLabel: pkg.modelLabel,
      completedAt: pkg.completedAt,
      response: bindS24DraftToResponseV2(refMap, pkg.draft),
    };
  }
  return s24ResponseEnvelopeSchema.parse(raw);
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

type IndexedSemanticRecord = {
  oracleId: string;
  factsHash: string;
  semanticKey: string;
  sourceId: string;
  profileSchemaVersion: string;
  grammarVersion: string;
  generationNodeVersion: string;
  auditNodeVersion: string;
  manifestPath: string;
  manifestSha256: string;
  workspaceRoot: string;
  originLabel: string;
  eligibleForConsumption: boolean;
  dependencies: Record<string, unknown>;
  generation: SnapshotV3Selection;
  audit: SnapshotV3Selection;
};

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

function copyFileIfNeeded(src: string, dest: string) {
  ensureDir(path.dirname(dest));
  if (fs.existsSync(dest)) {
    const srcStat = fs.statSync(src);
    const dstStat = fs.statSync(dest);
    if (srcStat.size === dstStat.size && hashCardDatabase(src) === hashCardDatabase(dest)) {
      return false;
    }
  }
  fs.copyFileSync(src, dest);
  return true;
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

function loadPinnedRules(rootDir: string) {
  const manifest = pinnedRuleSourceSchema.parse(
    JSON.parse(fs.readFileSync(path.join(rootDir, RULES_MANIFEST_PATH), "utf8")),
  );
  const rulesBytes = fs.readFileSync(path.join(rootDir, manifest.localPath));
  const index = indexPinnedRules(rulesBytes, manifest);
  const allNumbers = index.rules.map((r) => r.ruleNumber);
  const evidence = selectRuleEvidence(index, allNumbers);
  return { manifest, index, rules: { version: index.source.version, sourceSha256: index.source.sha256, evidence } };
}

function resolveDeckSample(sampleId: string, cardRepo: ReturnType<typeof createLocalCardRepository>, version: string) {
  const sampleInputDir = path.join(REPO_ROOT, HARD_10_INPUTS_ROOT, sampleId);
  const deckTxt = fs.readFileSync(path.join(sampleInputDir, "deck.txt"), "utf8");
  const deckJson = deckInputJsonSchema.parse(
    JSON.parse(fs.readFileSync(path.join(sampleInputDir, "deck.json"), "utf8")),
  );
  const ingested = ingestDeckSource({
    kind: "text",
    name: sampleId,
    text: deckTxt,
    reference: `${HARD_10_INPUTS_ROOT}/${sampleId}/deck.txt`,
  });
  const draft = resolveDeckDraft(ingested, version, cardRepo);
  const { validation, constructionEvidence } = validateCommanderDeckWithEvidenceV2(
    draft,
    COMMANDER_POLICY,
    EVALUATED_AT,
    { cardDataVersion: version },
  );
  const snapshot = validation.validForAnalysis
    ? buildResolvedDeckSnapshot({
        draft,
        validation,
        dataVersions: { cardData: version, commanderPolicy: COMMANDER_POLICY.version },
        createdAt: EVALUATED_AT,
      })
    : null;
  const cardFacts = snapshot ? extractCardFactsV2(snapshot, EXTRACTOR_VERSION) : [];
  const intrinsicFacts = snapshot ? collectIntrinsicFacts(cardFacts) : [];
  return { deckTxt, deckJson, draft, validation, constructionEvidence, snapshot, cardFacts, intrinsicFacts };
}

function indexPreparedSemanticRepos(roots: Array<{ label: string; root: string; onlyManifests?: readonly string[] }>) {
  const byOracle = new Map<string, IndexedSemanticRecord[]>();
  const manifestsScanned: Array<{ label: string; manifestPath: string; manifestSha256: string; recordCount: number; eligibleRecordCount: number }> = [];

  for (const { label, root, onlyManifests } of roots) {
    const snapDir = path.join(root, "data/semantic-snapshots");
    if (!fs.existsSync(snapDir)) continue;
    const files = onlyManifests
      ? onlyManifests.map((m) => path.basename(m)).filter((f) => fs.existsSync(path.join(snapDir, f)))
      : fs.readdirSync(snapDir).filter((f) => /^prepared-v[23]-manifest-[a-f0-9]{64}\.json$/.test(f)).sort();

    for (const file of files) {
      const manifestPath = `data/semantic-snapshots/${file}`;
      const absManifest = path.join(root, manifestPath);
      const bytes = fs.readFileSync(absManifest, "utf8");
      const rawMeta = JSON.parse(bytes) as { database?: { relativePath?: string }; auditReceipt?: { relativePath?: string } };
      if (!rawMeta.database?.relativePath || !fs.existsSync(path.join(root, rawMeta.database.relativePath))) {
        continue;
      }
      if (!rawMeta.auditReceipt?.relativePath || !fs.existsSync(path.join(root, rawMeta.auditReceipt.relativePath))) {
        continue;
      }
      const manifestSha256 = hashTerraBytes(bytes);
      const repo = openPreparedSemanticRepository({
        workspaceRoot: root,
        manifestPath,
        manifestSha256,
        consumptionMode: "development-fixture",
      });
      try {
        manifestsScanned.push({
          label,
          manifestPath,
          manifestSha256,
          recordCount: repo.manifest.recordCount,
          eligibleRecordCount: repo.manifest.eligibleRecordCount,
        });
        const receipt = JSON.parse(fs.readFileSync(path.join(root, repo.manifest.auditReceipt.relativePath), "utf8")) as {
          sources: Array<{
            sourceId: string;
            generation: IndexedSemanticRecord["generation"];
            audit: IndexedSemanticRecord["audit"];
            generationNodeVersion: string;
            auditNodeVersion: string;
            dependencies: Record<string, unknown>;
          }>;
        };
        const sourceById = new Map(receipt.sources.map((s) => [s.sourceId, s]));
        const inv = repo.inventory();
        const sqlite = new Database(path.join(root, repo.manifest.database.relativePath), { readonly: true, fileMustExist: true });
        try {
          const rows = sqlite.prepare("SELECT oracle_id, record_json FROM semantic_cards").all() as Array<{ oracle_id: string; record_json: string }>;
          const rowByOracle = new Map(rows.map((r) => [r.oracle_id, JSON.parse(r.record_json) as {
            factsHash: string;
            semanticKey: string;
            sourceId: string;
            profile: { schemaVersion: string };
          }]));
          for (const item of inv) {
            const row = rowByOracle.get(item.oracleId);
            const src = sourceById.get(item.sourceId);
            if (!row || !src) continue;
            const grammarVersion = typeof src.dependencies.grammarVersion === "string" ? src.dependencies.grammarVersion : "";
            const entry: IndexedSemanticRecord = {
              oracleId: item.oracleId,
              factsHash: row.factsHash,
              semanticKey: item.semanticKey,
              sourceId: item.sourceId,
              profileSchemaVersion: row.profile.schemaVersion,
              grammarVersion,
              generationNodeVersion: src.generationNodeVersion,
              auditNodeVersion: src.auditNodeVersion,
              manifestPath,
              manifestSha256,
              workspaceRoot: root,
              originLabel: label,
              eligibleForConsumption: item.eligibleForConsumption,
              dependencies: src.dependencies,
              generation: src.generation,
              audit: src.audit,
            };
            const list = byOracle.get(item.oracleId) ?? [];
            list.push(entry);
            byOracle.set(item.oracleId, list);
          }
        } finally {
          sqlite.close();
        }
      } finally {
        repo.close();
      }
    }
  }
  return { byOracle, manifestsScanned };
}

function compareDraftAgainstDeckJson(draft: ResolvedDeckDraft, deckJson: z.infer<typeof deckInputJsonSchema>) {
  const actualMap = new Map<string, { oracleId: string; name: string; quantity: number; zone: string }>();
  const addActual = (zone: "commanders" | "mainboard", cards: ResolvedDeckDraft["commanders"]) => {
    for (const c of cards) {
      const key = `${zone}:${c.oracleId}`;
      const existing = actualMap.get(key);
      if (existing) existing.quantity += c.quantity;
      else actualMap.set(key, { oracleId: c.oracleId, name: c.name, quantity: c.quantity, zone });
    }
  };
  addActual("commanders", draft.commanders);
  addActual("mainboard", draft.mainboard);

  const expectedMap = new Map<string, { oracleId: string; name: string; quantity: number; zone: string }>();
  for (const c of deckJson.cards) {
    const key = `${c.zone}:${c.oracleId}`;
    const existing = expectedMap.get(key);
    if (existing) existing.quantity += c.quantity;
    else expectedMap.set(key, { ...c });
  }

  const diffs: string[] = [];
  for (const [key, exp] of expectedMap) {
    const act = actualMap.get(key);
    if (!act) diffs.push(`MISSING ${key} (${exp.name} x${exp.quantity})`);
    else if (act.quantity !== exp.quantity) diffs.push(`QTY_MISMATCH ${key} (${exp.name}): expected=${exp.quantity}, actual=${act.quantity}`);
  }
  for (const [key, act] of actualMap) {
    if (!expectedMap.has(key)) diffs.push(`EXTRA ${key} (${act.name} x${act.quantity})`);
  }
  return { exactMatch: diffs.length === 0, diffCount: diffs.length, diffs };
}

function parseAnySemanticDataRequest(reqSerialized: string) {
  const raw = JSON.parse(reqSerialized) as { schemaVersion?: string };
  if (raw.schemaVersion === "SemanticDataRequest@3") {
    const parsed = parseCompactSemanticDataRequest(reqSerialized);
    return { compact: true as const, artifact: parsed.artifact, artifactHash: parsed.artifactHash };
  }
  const parsed = parseSemanticDataRequest(reqSerialized);
  return { compact: false as const, artifact: parsed.artifact, artifactHash: parsed.artifactHash };
}

function createWorkspaceS20StaticContract(workspaceAbs: string, requestPathRel: string) {
  const reqAbs = path.resolve(workspaceAbs, ...requestPathRel.split("/"));
  const reqSerialized = fs.readFileSync(reqAbs, "utf8");
  const parsedReq = parseAnySemanticDataRequest(reqSerialized);
  const { artifact: request, artifactHash: requestSha256 } = parsedReq;
  const base = `.runtime/agent-gates/${request.nodeId}/${request.nodeVersion}/${request.runId}/attempt-${request.attempt}`;
  const genDirRel = `${base}/generation`;
  const genDirAbs = path.resolve(workspaceAbs, ...genDirRel.split("/"));
  ensureDir(genDirAbs);

  let outputJsonSchema: Record<string, unknown>;
  if (parsedReq.compact) {
    const schemaAbs = path.resolve(workspaceAbs, ...parsedReq.artifact.outputSchemaPath.split("/"));
    const schemaBytes = fs.readFileSync(schemaAbs, "utf8");
    if (hashTerraBytes(schemaBytes) !== parsedReq.artifact.outputSchemaSha256) {
      throw new Error(`External S-20 outputSchema SHA-256 mismatch: ${parsedReq.artifact.outputSchemaPath}`);
    }
    outputJsonSchema = JSON.parse(schemaBytes) as Record<string, unknown>;
  } else {
    outputJsonSchema = parsedReq.artifact.outputJsonSchema;
  }

  const types = emitSharedJsonSchemaStaticType(outputJsonSchema);
  const userMsg = request.messages.find((m) => m.role === "user");
  if (!userMsg) throw new Error("Missing user task message in S-20 request.");
  const task = JSON.parse(userMsg.content) as Record<string, unknown>;
  const taskHash = semHash(task);
  const contextImport = path.resolve(REPO_ROOT, "src/modules/data-foundation/semantics/terra-typed-generation").replaceAll("\\", "/");
  const hashImport = path.resolve(REPO_ROOT, "src/lib/workflow/semantic-cache").replaceAll("\\", "/");
  const helper = fs.readFileSync(
    path.resolve(REPO_ROOT, "src/modules/data-foundation/semantics/linked-choice-declaration-authoring.ts"),
    "utf8",
  );

  const baseSource = [
    "// Generated immutable workspace-isolated S-20 static type contract.",
    `import type { AgentGenerationContext } from ${JSON.stringify(contextImport)};`,
    `import { createSemanticArtifactHash } from ${JSON.stringify(hashImport)};`,
    types.source,
    `const taskData = ${JSON.stringify(task, null, 2)} as const;`,
    "export function readTask(context: AgentGenerationContext): typeof taskData {",
    `  if (context.requestSha256 !== ${JSON.stringify(requestSha256)} || createSemanticArtifactHash(context.task) !== ${JSON.stringify(taskHash)}) throw new Error("Static contract mismatch.");`,
    "  return taskData;",
    "}",
    "",
  ].join("\n");

  const contractSource =
    baseSource.replace("export type Response =", "type WireResponse =") +
    "\n" +
    helper +
    "\n" +
    "type BoundAbilities<T extends readonly unknown[]> = { [K in keyof T]: BoundAbility<T[K]> };\n" +
    "type BoundCard<T> = T extends { abilities: infer A extends readonly unknown[] } ? Omit<T, 'abilities'> & { abilities: BoundAbilities<A> } : T;\n" +
    "type BoundCards<T extends readonly unknown[]> = { [K in keyof T]: BoundCard<T[K]> };\n" +
    "export type Response = Omit<WireResponse, 'cards'> & { cards: BoundCards<WireResponse['cards']> };\n";

  const idx = request.batchIndex;
  const contractRel = `${genDirRel}/contract-${idx}.ts`;
  const tsconfigRel = `${genDirRel}/tsconfig-${idx}.json`;
  const generatorRel = `${genDirRel}/${idx}.ts`;
  const briefRel = `${genDirRel}/brief-${idx}.json`;

  const tsconfig = {
    extends: path.resolve(REPO_ROOT, "tsconfig.json").replaceAll("\\", "/"),
    compilerOptions: {
      incremental: false,
      strict: true,
      noEmit: true,
      baseUrl: REPO_ROOT.replaceAll("\\", "/"),
      paths: { "@/*": ["./src/*"] },
    },
    include: [`${idx}.ts`, `contract-${idx}.ts`],
    exclude: ["node_modules"],
  };

  const brief = {
    requestPath: requestPathRel,
    requestSha256,
    generatorPath: generatorRel,
    contractPath: contractRel,
    tsconfigPath: tsconfigRel,
    responsePath: `${base}/responses/${idx}.json`,
    batchIndex: idx,
    batchCount: request.batchCount,
    expectedEntityIds: request.expectedEntityIds,
    cards: task.cards,
    sourceObligations: task.sourceObligations,
    grammar: task.grammar,
  };

  fs.writeFileSync(path.resolve(workspaceAbs, ...contractRel.split("/")), contractSource, "utf8");
  writeJsonAtomic(path.resolve(workspaceAbs, ...tsconfigRel.split("/")), tsconfig);
  writeJsonAtomic(path.resolve(workspaceAbs, ...briefRel.split("/")), brief);

  return { contractRel, tsconfigRel, generatorRel, briefRel };
}

async function runPrecheck(workspaceAbs: string, samples: string[], fetchSpellbook: boolean) {
  ensureDir(path.join(workspaceAbs, "data/semantic-snapshots"));
  ensureDir(path.join(workspaceAbs, "data/semantic-audits"));
  ensureDir(path.join(workspaceAbs, "samples"));

  const { pointer, dbRelPath, db, version } = loadActiveCardDb();
  const cardRepo = createLocalCardRepository(version, db);
  const scoreSelection = cardScoreSelectionSchema.parse(
    JSON.parse(fs.readFileSync(path.join(REPO_ROOT, SCORE_SELECTION_PATH), "utf8")),
  );
  const scoreWeightPolicy = cardScoreWeightPolicySchema.parse(
    JSON.parse(fs.readFileSync(path.join(REPO_ROOT, SCORE_WEIGHT_POLICY_PATH), "utf8")),
  );
  const scoreRepo = new CardScoreRepository(REPO_ROOT, scoreSelection);
  const semIndex = indexPreparedSemanticRepos([
    { label: "workspace", root: workspaceAbs },
    { label: "repo-baseline", root: REPO_ROOT },
  ]);

  const spellbookSource = createSpellbookProcedureHttpSource({
    apiContractVersion: SPELLBOOK_PROCEDURE_HTTP_CONTRACT.apiContractVersion,
    apiSchemaSha256: SPELLBOOK_PROCEDURE_HTTP_CONTRACT.apiSchemaSha256,
    userAgent: "pox-commander-analysis-dev/0.1 (local-eval)",
    timeoutMs: 30_000,
    maximumResponseBytes: 8_388_608,
    maximumIncludedRecords: 512,
  });

  const results: Array<Record<string, unknown>> = [];
  const allMissingOracles = new Map<string, { name: string; samples: string[] }>();

  try {
    for (const sampleId of samples) {
      const sampleOutDir = path.join(workspaceAbs, "samples", sampleId);
      ensureDir(sampleOutDir);
      const { deckJson, draft, validation, constructionEvidence, snapshot, cardFacts, intrinsicFacts } =
        resolveDeckSample(sampleId, cardRepo, version);
      const comparison = compareDraftAgainstDeckJson(draft, deckJson);
      const manaLandOnly = snapshot
        ? analyzeManaV2(snapshot, { policyVersion: "mana-v2@2.1.0", model: "land-only" })
        : null;

      let cardScoreStatus: {
        available: boolean;
        coveredOracles: number;
        totalOracles: number;
        missingOracles: Array<{ oracleId: string; name: string }>;
        error: string | null;
      } = { available: false, coveredOracles: 0, totalOracles: intrinsicFacts.length, missingOracles: [], error: null };

      if (snapshot) {
        try {
          const scoreRes = scoreRepo.scoreDeck(scoreDeckInput(snapshot), scoreWeightPolicy);
          createBasicCardScores(snapshot, { path: dbRelPath, sha256: pointer.sha256, version }, scoreSelection, scoreRes);
          cardScoreStatus = { available: true, coveredOracles: scoreRes.read.records.length, totalOracles: intrinsicFacts.length, missingOracles: [], error: null };
        } catch (err) {
          const missing: Array<{ oracleId: string; name: string }> = [];
          for (const f of intrinsicFacts) {
            try { scoreRepo.read([f.oracleId]); } catch { missing.push({ oracleId: f.oracleId, name: f.name }); }
          }
          cardScoreStatus = { available: false, coveredOracles: intrinsicFacts.length - missing.length, totalOracles: intrinsicFacts.length, missingOracles: missing, error: err instanceof Error ? err.message : String(err) };
        }
      }

      let exactCompatibleHits = 0;
      let oraclePresentButFactsChanged = 0;
      let oraclePresentButIneligibleOrUnsupported = 0;
      const missingSemantics: Array<{ oracleId: string; name: string; reason: string }> = [];
      const compatibleMatches: Array<{ oracleId: string; name: string; manifestPath: string; sourceId: string; generationNodeVersion: string }> = [];

      for (const fact of intrinsicFacts) {
        const expectedFactsHash = semHash(fact);
        const candidates = semIndex.byOracle.get(fact.oracleId) ?? [];
        if (candidates.length === 0) {
          missingSemantics.push({ oracleId: fact.oracleId, name: fact.name, reason: "absent" });
        } else {
          const compatible = candidates.find((c) =>
            c.eligibleForConsumption &&
            c.factsHash === expectedFactsHash &&
            generalCapabilityConsumer.supportedProfileSchemas.includes(c.profileSchemaVersion) &&
            generalCapabilityConsumer.supportedGrammarVersions.includes(c.grammarVersion),
          );
          if (compatible) {
            exactCompatibleHits += 1;
            compatibleMatches.push({
              oracleId: fact.oracleId,
              name: fact.name,
              manifestPath: compatible.manifestPath,
              sourceId: compatible.sourceId,
              generationNodeVersion: compatible.generationNodeVersion,
            });
          } else if (!candidates.some((c) => c.factsHash === expectedFactsHash)) {
            oraclePresentButFactsChanged += 1;
            missingSemantics.push({ oracleId: fact.oracleId, name: fact.name, reason: "facts-hash-changed" });
          } else {
            oraclePresentButIneligibleOrUnsupported += 1;
            missingSemantics.push({ oracleId: fact.oracleId, name: fact.name, reason: "ineligible-or-unsupported-schema" });
          }
        }
      }

      for (const miss of missingSemantics) {
        const agg = allMissingOracles.get(miss.oracleId) ?? { name: miss.name, samples: [] };
        agg.samples.push(sampleId);
        allMissingOracles.set(miss.oracleId, agg);
      }

      const spellbookFile = path.join(sampleOutDir, "spellbook-snapshot.json");
      const spellbookFailFile = path.join(sampleOutDir, "spellbook-failure.json");
      let spellbookSummary: Record<string, unknown> = { status: "skipped-no-fetch-flag" };
      if (snapshot) {
        let frozenSource: unknown = null;
        if (fs.existsSync(spellbookFile)) {
          frozenSource = externalComboProcedureSnapshotSchema.parse(JSON.parse(fs.readFileSync(spellbookFile, "utf8")));
        } else if (fetchSpellbook) {
          try {
            const captured = await spellbookSource.capture(createD13DeckIdentity(snapshot));
            writeJsonAtomic(spellbookFile, captured);
            frozenSource = captured;
          } catch (err) {
            const failure = {
              schemaVersion: "SpellbookCaptureFailure@1",
              sampleId,
              snapshotHash: snapshot.contentHash,
              failedAt: new Date().toISOString(),
              code: err instanceof SpellbookProcedureHttpError ? err.code : "UNKNOWN_ERROR",
              httpStatus: err instanceof SpellbookProcedureHttpError ? (err.status ?? null) : null,
              message: err instanceof Error ? err.message : String(err),
            };
            writeJsonAtomic(spellbookFailFile, failure);
            spellbookSummary = { status: "retrieval-failed", ...failure };
          }
        }
        if (frozenSource) {
          const parsedSource = externalComboProcedureSnapshotSchema.parse(frozenSource);
          const d13 = retrieveComboCandidatesV3(snapshot, cardFacts, parsedSource);
          const unrecognizedPredicates = [...new Set([
            ...d13.candidates.flatMap((c) => c.templateBindings.flatMap((b) => b.unrecognizedPredicates ?? [])),
            ...d13.excludedTemplates.flatMap((e) => e.unrecognizedPredicates ?? []),
          ])].sort();
          writeJsonAtomic(path.join(sampleOutDir, "d13-precheck.json"), d13);
          spellbookSummary = {
            status: "success",
            includedProcedures: parsedSource.procedures.length,
            d13CandidateCount: d13.candidates.length,
            excludedTemplateCount: d13.excludedTemplates.length,
            unrecognizedPredicates,
          };
        }
      }

      const sampleReport = {
        sampleId,
        commanders: draft.commanders.map((c) => ({ oracleId: c.oracleId, name: c.name })),
        deckSize: constructionEvidence.deckSize,
        uniqueOracles: intrinsicFacts.length,
        importVsDeckJson: comparison,
        construction: { validForAnalysis: validation.validForAnalysis, errors: validation.errors },
        snapshotHash: snapshot?.contentHash ?? null,
        cardScores: cardScoreStatus,
        manaPrecheckLandOnly: manaLandOnly?.quantities ?? null,
        semanticsCoverage: {
          totalUniqueOracles: intrinsicFacts.length,
          compatibleHits: exactCompatibleHits,
          missingCount: missingSemantics.length,
          oraclePresentButFactsChanged,
          oraclePresentButIneligibleOrUnsupported,
          compatibleHitsSample: compatibleMatches.slice(0, 10),
          missingOracles: missingSemantics,
        },
        spellbook: spellbookSummary,
      };
      writeJsonAtomic(path.join(sampleOutDir, "precheck.json"), sampleReport);
      results.push(sampleReport);
    }
  } finally {
    scoreRepo.close();
    db.close();
  }

  writeJsonAtomic(path.join(workspaceAbs, "phase1-precheck-summary.json"), {
    schemaVersion: "Hard10PrecheckSummary@1",
    generatedAt: new Date().toISOString(),
    cardDatabase: { path: dbRelPath, sha256: pointer.sha256, dataVersion: version },
    samples: results,
  });
  console.log(`Precheck completed for ${results.length} samples.`);
}

function runPlanSemantics(workspaceAbs: string, samples: string[]) {
  const { db, version } = loadActiveCardDb();
  const cardRepo = createLocalCardRepository(version, db);
  const semIndex = indexPreparedSemanticRepos([
    { label: "workspace", root: workspaceAbs },
    { label: "repo-baseline", root: REPO_ROOT, onlyManifests: BASELINE_COMPLETE_MANIFESTS },
  ]);

  const plannedCovered = new Set<string>();
  let totalNewOracles = 0;
  let totalNewLines = 0;
  let totalS20Batches = 0;
  let totalBaselineHits = 0;
  let totalHard10Reuse = 0;

  try {
    console.log("\n=== S-20@10.7.0 (Compact @3, 10-card/14-line batching) Preparation & Reuse Plan ===");
    for (const id of samples) {
      const { intrinsicFacts } = resolveDeckSample(id, cardRepo, version);
      let wsHits = 0;
      let baseHits = 0;
      let plannedReuse = 0;
      const toAuthor: typeof intrinsicFacts = [];
      for (const fact of intrinsicFacts) {
        const fh = semHash(fact);
        const matches = (semIndex.byOracle.get(fact.oracleId) ?? []).filter((c) =>
          c.eligibleForConsumption &&
          c.factsHash === fh &&
          generalCapabilityConsumer.supportedProfileSchemas.includes(c.profileSchemaVersion) &&
          generalCapabilityConsumer.supportedGrammarVersions.includes(c.grammarVersion),
        );
        const wsMatch = matches.find((m) => m.originLabel === "workspace");
        const baseMatch = matches.find((m) => m.originLabel === "repo-baseline");
        if (wsMatch) wsHits += 1;
        else if (baseMatch) baseHits += 1;
        else if (plannedCovered.has(fact.oracleId)) plannedReuse += 1;
        else {
          toAuthor.push(fact);
          plannedCovered.add(fact.oracleId);
        }
      }
      const plan = toAuthor.length ? planCompactTenCardBatches(toAuthor) : { batches: [] };
      const lines = toAuthor.reduce((s, f) => s + f.faces.reduce((a, fc) => a + fc.abilityLines.length, 0), 0);
      totalNewOracles += toAuthor.length;
      totalNewLines += lines;
      totalS20Batches += plan.batches.length;
      totalBaselineHits += baseHits;
      totalHard10Reuse += wsHits + plannedReuse;
      console.log(
        `${id} | uniq=${intrinsicFacts.length} | wsReuse=${wsHits} | baseReuse=${baseHits} | laterHard10Reuse=${plannedReuse} | new=${toAuthor.length} | lines=${lines} | s20Batches=${plan.batches.length}`,
      );
    }
    console.log(
      `TOTAL | newOracles=${totalNewOracles} | newLines=${totalNewLines} | s20Batches=${totalS20Batches} | baseReuse=${totalBaselineHits} | crossHard10Reuse=${totalHard10Reuse}`,
    );

    // Check baseline sourceEvidence availability
    const missingEv = new Set<string>();
    const allEv = new Set<string>();
    for (const mp of BASELINE_COMPLETE_MANIFESTS) {
      const m = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, mp), "utf8"));
      const r = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, m.auditReceipt.relativePath), "utf8"));
      const sdb = new Database(path.join(REPO_ROOT, m.database.relativePath), { readonly: true });
      for (const src of r.sources) {
        for (const sel of [src.generation, src.audit]) {
          if (sel.kind !== "data") continue;
          const recRow = sdb.prepare("SELECT gzip FROM artifact_files WHERE path=?").get(sel.receiptPath) as { gzip: Buffer } | undefined;
          if (!recRow) continue;
          const rec = JSON.parse(gunzipSync(recRow.gzip).toString("utf8"));
          const manRow = sdb.prepare("SELECT gzip FROM artifact_files WHERE path=?").get(rec.manifestPath) as { gzip: Buffer } | undefined;
          if (!manRow) continue;
          const man = JSON.parse(gunzipSync(manRow.gzip).toString("utf8"));
          const specRow = sdb.prepare("SELECT gzip FROM artifact_files WHERE path=?").get(man.specificationPath) as { gzip: Buffer } | undefined;
          if (!specRow) continue;
          const spec = JSON.parse(gunzipSync(specRow.gzip).toString("utf8"));
          for (const ev of spec.sourceEvidence ?? []) {
            allEv.add(ev.path);
            if (!fs.existsSync(path.resolve(REPO_ROOT, ev.path))) missingEv.add(ev.path);
          }
        }
      }
      sdb.close();
    }
    console.log(`Baseline sourceEvidence paths: ${allEv.size} total, ${missingEv.size} missing on disk.`);
  } finally {
    db.close();
  }
}

function runInitWorkspace(workspaceAbs: string, includeBaseline: boolean) {
  ensureDir(path.join(workspaceAbs, "data/semantic-snapshots"));
  ensureDir(path.join(workspaceAbs, "data/semantic-audits"));
  ensureDir(path.join(workspaceAbs, "data/card-snapshots"));
  ensureDir(path.join(workspaceAbs, "data/rules"));
  ensureDir(path.join(workspaceAbs, "config/policies"));
  ensureDir(path.join(workspaceAbs, "samples"));

  const { dbRelPath, dbAbsPath } = loadActiveCardDb();
  const copied: string[] = [];
  if (copyFileIfNeeded(dbAbsPath, path.join(workspaceAbs, dbRelPath))) copied.push(dbRelPath);
  if (copyFileIfNeeded(path.join(REPO_ROOT, RULES_MANIFEST_PATH), path.join(workspaceAbs, RULES_MANIFEST_PATH))) {
    copied.push(RULES_MANIFEST_PATH);
  }
  const rulesManifest = pinnedRuleSourceSchema.parse(
    JSON.parse(fs.readFileSync(path.join(REPO_ROOT, RULES_MANIFEST_PATH), "utf8")),
  );
  if (copyFileIfNeeded(path.join(REPO_ROOT, rulesManifest.localPath), path.join(workspaceAbs, rulesManifest.localPath))) {
    copied.push(rulesManifest.localPath);
  }

  let extractedBaselineArtifacts = 0;
  let baselineSourcesReady = 0;
  if (includeBaseline) {
    // Copy the 2 complete baseline manifests & their sqlite + receipt into workspaceRoot/baseline-mirrors
    // AND extract their archived artifacts + sourceEvidence + card DBs so buildPreparedSemanticSnapshot can reuse them cleanly inside workspaceRoot.
    const neededCardDbs = new Set<string>();
    const neededSourceEv = new Set<string>();
    for (const mp of BASELINE_COMPLETE_MANIFESTS) {
      const manifestAbs = path.join(REPO_ROOT, mp);
      const bytes = fs.readFileSync(manifestAbs, "utf8");
      const sha = hashTerraBytes(bytes);
      const repo = new PreparedSemanticRepository({
        workspaceRoot: REPO_ROOT,
        manifestPath: mp,
        manifestSha256: sha,
        consumptionMode: "development-fixture",
      });
      try {
        const receipt = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, repo.manifest.auditReceipt.relativePath), "utf8")) as {
          sources: Array<{ source: { relativePath: string }; generation: { kind: string; receiptPath: string }; audit: { kind: string; receiptPath: string } }>;
          artifacts: Array<{ path: string }>;
        };
        for (const art of receipt.artifacts) {
          const dest = path.resolve(workspaceAbs, ...art.path.split("/"));
          if (!fs.existsSync(dest)) {
            ensureDir(path.dirname(dest));
            fs.writeFileSync(dest, repo.readArchivedArtifact(art.path), "utf8");
            extractedBaselineArtifacts += 1;
          }
        }
        for (const src of receipt.sources) {
          neededCardDbs.add(src.source.relativePath);
          baselineSourcesReady += 1;
          for (const sel of [src.generation, src.audit]) {
            if (sel.kind !== "data") continue;
            const rec = JSON.parse(repo.readArchivedArtifact(sel.receiptPath)) as { manifestPath: string };
            const man = JSON.parse(repo.readArchivedArtifact(rec.manifestPath)) as { specificationPath: string };
            const spec = JSON.parse(repo.readArchivedArtifact(man.specificationPath)) as { sourceEvidence?: Array<{ path: string }> };
            for (const ev of spec.sourceEvidence ?? []) neededSourceEv.add(ev.path);
          }
        }
      } finally {
        repo.close();
      }
    }
    for (const rel of neededCardDbs) {
      const src = path.resolve(REPO_ROOT, ...rel.split("/"));
      const dst = path.resolve(workspaceAbs, ...rel.split("/"));
      if (fs.existsSync(src) && copyFileIfNeeded(src, dst)) copied.push(rel);
    }
    for (const rel of neededSourceEv) {
      const src = path.resolve(REPO_ROOT, ...rel.split("/"));
      const dst = path.resolve(workspaceAbs, ...rel.split("/"));
      if (fs.existsSync(src) && copyFileIfNeeded(src, dst)) copied.push(rel);
    }
  }

  console.log(JSON.stringify({
    action: "init-workspace",
    workspaceRoot: path.relative(REPO_ROOT, workspaceAbs).replaceAll("\\", "/"),
    copiedFilesCount: copied.length,
    includeBaseline,
    baselineSourcesReady,
    extractedBaselineArtifacts,
  }, null, 2));
}

function runPrepareSemantics(workspaceAbs: string, sampleId: string, attempt: number, shardSize: number) {
  const attemptDir = path.join(workspaceAbs, "samples", sampleId, `attempt-${attempt}`);
  const planFile = path.join(attemptDir, "semantic-plan.json");
  if (fs.existsSync(planFile)) {
    throw new Error(`Semantic plan already exists for ${sampleId} attempt-${attempt}. Use a new attempt number.`);
  }

  const { pointer, dbRelPath, db, version } = loadActiveCardDb();
  const cardRepo = createLocalCardRepository(version, db);
  try {
    const { snapshot, intrinsicFacts } = resolveDeckSample(sampleId, cardRepo, version);
    if (!snapshot) throw new Error(`Deck ${sampleId} failed I-03 validation.`);

    // Strictly scan workspace manifests first, then complete repo baseline manifests (via PreparedSemanticRepository)
    const semIndex = indexPreparedSemanticRepos([
      { label: "workspace", root: workspaceAbs },
      { label: "repo-baseline", root: REPO_ROOT, onlyManifests: BASELINE_COMPLETE_MANIFESTS },
    ]);

    const reused: Array<{
      oracleId: string;
      name: string;
      factsHash: string;
      semanticKey: string;
      sourceId: string;
      originLabel: string;
      manifestPath: string;
      manifestSha256: string;
      generationNodeVersion: string;
      auditNodeVersion: string;
      generation: IndexedSemanticRecord["generation"];
      audit: IndexedSemanticRecord["audit"];
      dependencies: Record<string, unknown>;
    }> = [];
    const missing: Array<{ fact: typeof intrinsicFacts[number]; reason: string }> = [];

    for (const fact of intrinsicFacts) {
      const fh = semHash(fact);
      const candidates = semIndex.byOracle.get(fact.oracleId) ?? [];
      const compatible = candidates.filter((c) =>
        c.eligibleForConsumption &&
        c.factsHash === fh &&
        generalCapabilityConsumer.supportedProfileSchemas.includes(c.profileSchemaVersion) &&
        generalCapabilityConsumer.supportedGrammarVersions.includes(c.grammarVersion),
      );
      // Prefer workspace-prepared records over baseline so cross-deck reuse within hard-10 is primary
      const chosen = compatible.find((c) => c.originLabel === "workspace") ?? compatible[0];
      if (chosen) {
        reused.push({
          oracleId: fact.oracleId,
          name: fact.name,
          factsHash: fh,
          semanticKey: chosen.semanticKey,
          sourceId: chosen.sourceId,
          originLabel: chosen.originLabel,
          manifestPath: chosen.manifestPath,
          manifestSha256: chosen.manifestSha256,
          generationNodeVersion: chosen.generationNodeVersion,
          auditNodeVersion: chosen.auditNodeVersion,
          generation: chosen.generation,
          audit: chosen.audit,
          dependencies: chosen.dependencies,
        });
      } else {
        const reason = candidates.length === 0
          ? "absent"
          : !candidates.some((c) => c.factsHash === fh)
            ? "facts-hash-changed"
            : "ineligible-or-unsupported-schema";
        missing.push({ fact, reason });
      }
    }

    const reader = createWorkspaceArtifactReader(workspaceAbs);
    const { reference: rulesRef } = createPinnedRulesReference({
      reader,
      manifestPath: RULES_MANIFEST_PATH,
    });
    const sourceEvidence = [
      { path: dbRelPath, sha256: pointer.sha256 },
      { path: RULES_MANIFEST_PATH, sha256: rulesRef.manifestSha256 },
      { path: rulesRef.sourcePath, sha256: rulesRef.sourceSha256 },
    ];

    const shards: Array<{
      shardIndex: number;
      sourceId: string;
      runId: string;
      oracleCount: number;
      manifestPath: string;
      batches: Array<{
        batchIndex: number;
        requestPath: string;
        responsePath: string;
        bindingPath: string;
        contractPath: string;
        tsconfigPath: string;
        generatorPath: string;
        briefPath: string;
        oracleIds: string[];
      }>;
    }> = [];

    const createdAt = new Date().toISOString();
    for (let i = 0; i < missing.length; i += shardSize) {
      const shardIdx = Math.floor(i / shardSize);
      const chunk = missing.slice(i, i + shardSize).map((m) => m.fact);
      const input = createCompactDeclarationPreparation({
        facts: chunk,
        extractorVersion: EXTRACTOR_VERSION,
        source: { relativePath: dbRelPath, sha256: pointer.sha256, dataVersion: version },
        rules: rulesRef,
        reader,
      });
      const runId = `hard10-${sampleId.toLowerCase()}-a${attempt}-s${shardIdx}`;
      const manifest = exportCompactSemanticDataTask({
        workspaceRoot: workspaceAbs,
        specification: {
          schemaVersion: "SemanticDataTaskSpecification@2",
          kind: "intrinsic",
          input,
          alreadyCoveredSemanticKeys: [],
          sourceEvidence,
          metadata: {
            runId,
            attempt: 1,
            corpusVersion: "hard-10-dev@1",
            corpusEntryId: sampleId,
            workflowVersion: "v2-dev@1",
            createdAt,
          },
        },
      });
      const task = readCompactSemanticDataTask({ workspaceRoot: workspaceAbs, manifestPath: manifest.manifestPath });
      const batches = manifest.batches.map((b) => {
        const contractInfo = createWorkspaceS20StaticContract(workspaceAbs, b.requestPath);
        return {
          batchIndex: b.index,
          requestPath: b.requestPath,
          responsePath: b.responsePath,
          bindingPath: b.bindingPath,
          contractPath: contractInfo.contractRel,
          tsconfigPath: contractInfo.tsconfigRel,
          generatorPath: contractInfo.generatorRel,
          briefPath: contractInfo.briefRel,
          oracleIds: task.requests[b.index].artifact.expectedEntityIds,
        };
      });
      shards.push({
        shardIndex: shardIdx,
        sourceId: `s20-${sampleId.toLowerCase()}-a${attempt}-s${shardIdx}`,
        runId,
        oracleCount: chunk.length,
        manifestPath: manifest.manifestPath,
        batches,
      });
    }

    const plan = {
      schemaVersion: "DeckSemanticPreparationPlan@1",
      protocolVersion: "compact@3",
      sampleId,
      attempt,
      snapshotHash: snapshot.contentHash,
      totalUniqueOracles: intrinsicFacts.length,
      reusedTotal: reused.length,
      reusedFromWorkspace: reused.filter((r) => r.originLabel === "workspace").length,
      reusedFromBaseline: reused.filter((r) => r.originLabel === "repo-baseline").length,
      missingTotal: missing.length,
      missingReasons: {
        absent: missing.filter((m) => m.reason === "absent").length,
        factsHashChanged: missing.filter((m) => m.reason === "facts-hash-changed").length,
        ineligibleOrUnsupported: missing.filter((m) => m.reason === "ineligible-or-unsupported-schema").length,
      },
      s20NodeVersion: COMPACT_RULE_ALIGNED_POLICY.nodeVersion,
      a30NodeVersion: COMPACT_DECLARATION_AUDIT_POLICY.nodeVersion,
      reused,
      missingSummary: missing.map((m) => ({ oracleId: m.fact.oracleId, name: m.fact.name, reason: m.reason })),
      shards,
    };

    writeJsonAtomic(planFile, plan);
    console.log(JSON.stringify({
      action: "prepare-semantics",
      sampleId,
      attempt,
      planFile: path.relative(REPO_ROOT, planFile).replaceAll("\\", "/"),
      totalUniqueOracles: plan.totalUniqueOracles,
      reusedTotal: plan.reusedTotal,
      reusedFromWorkspace: plan.reusedFromWorkspace,
      reusedFromBaseline: plan.reusedFromBaseline,
      missingTotal: plan.missingTotal,
      missingReasons: plan.missingReasons,
      shardCount: shards.length,
      totalS20Batches: shards.reduce((s, sh) => s + sh.batches.length, 0),
    }, null, 2));
  } finally {
    db.close();
  }
}

async function runCompileAndEmitS20(workspaceAbs: string, requestPathRel: string, agentId: string, agentTaskId: string) {
  const reqAbs = path.resolve(workspaceAbs, ...requestPathRel.split("/"));
  const reqSerialized = fs.readFileSync(reqAbs, "utf8");
  const parsedReq = parseAnySemanticDataRequest(reqSerialized);
  const { artifact: request, artifactHash: requestSha256 } = parsedReq;
  const base = `.runtime/agent-gates/${request.nodeId}/${request.nodeVersion}/${request.runId}/attempt-${request.attempt}`;
  const idx = request.batchIndex;
  const genAbs = path.resolve(workspaceAbs, ...`${base}/generation/${idx}.ts`.split("/"));
  const tsconfigAbs = path.resolve(workspaceAbs, ...`${base}/generation/tsconfig-${idx}.json`.split("/"));
  const respRel = `${base}/responses/${idx}.json`;
  const respAbs = path.resolve(workspaceAbs, ...respRel.split("/"));
  const bindRel = `${base}/responses/${idx}.json.binding.json`;
  const bindAbs = path.resolve(workspaceAbs, ...bindRel.split("/"));

  if (fs.existsSync(respAbs) || fs.existsSync(bindAbs)) {
    throw new Error(`Immutable S-20 response or binding already exists for ${requestPathRel}.`);
  }

  // 1. Strict TypeScript check before emitting raw JSON
  try {
    execFileSync(
      process.execPath,
      [path.resolve(REPO_ROOT, "node_modules/typescript/bin/tsc"), "--project", tsconfigAbs, "--strict", "--noEmit"],
      { cwd: REPO_ROOT, encoding: "utf8", timeout: 60_000, windowsHide: true, stdio: "pipe" },
    );
  } catch (err) {
    const val = err as { stdout?: string; stderr?: string; message?: string };
    throw new Error(`S-20 TypeScript compilation failed for ${requestPathRel}:\n${val.stdout ?? ""}${val.stderr ?? val.message ?? ""}`);
  }

  // 2. Load authored generator & run once
  const userMsg = request.messages.find((m) => m.role === "user")!;
  const task = JSON.parse(userMsg.content);
  const ctx = Object.freeze({
    requestPath: requestPathRel,
    requestSha256,
    request,
    task,
    responsePath: respRel,
    generatorPath: `${base}/generation/${idx}.ts`,
  });
  const mod = (await import(pathToFileURL(genAbs).href)) as { default?: (c: unknown) => unknown };
  if (typeof mod?.default !== "function") {
    throw new Error(`Generator ${genAbs} must default-export a function.`);
  }
  const rawObj = await mod.default(ctx);
  const respSerialized = parsedReq.compact ? serializeCompactJson(rawObj) : `${JSON.stringify(rawObj, null, 2)}\n`;
  ensureDir(path.dirname(respAbs));
  fs.writeFileSync(respAbs, respSerialized, { encoding: "utf8", flag: "wx" });

  const binding = parsedReq.compact
    ? createCompactSemanticDataBinding({
        requestSerialized: reqSerialized,
        responseSerialized: respSerialized,
        requestPath: requestPathRel,
        responsePath: respRel,
        agentId,
        agentTaskId,
        completedAt: new Date().toISOString(),
      })
    : createSemanticDataBinding({
        requestSerialized: reqSerialized,
        responseSerialized: respSerialized,
        requestPath: requestPathRel,
        responsePath: respRel,
        agentId,
        agentTaskId,
        completedAt: new Date().toISOString(),
      });
  fs.writeFileSync(bindAbs, binding.serialized, { encoding: "utf8", flag: "wx" });

  console.log(JSON.stringify({
    action: "compile-and-emit-s20",
    requestPath: requestPathRel,
    responsePath: respRel,
    responseSha256: binding.artifact.responseArtifactHash,
    bindingPath: bindRel,
    agentId,
    agentTaskId,
  }, null, 2));
}

function writeCompactA30Briefs(
  workspaceAbs: string,
  auditManifest: ReturnType<typeof exportCompactSemanticDataTask>,
) {
  return auditManifest.batches.map((b) => {
    const req = parseCompactSemanticDataRequest(
      fs.readFileSync(path.resolve(workspaceAbs, ...b.requestPath.split("/")), "utf8"),
    ).artifact;
    const userTask = JSON.parse(req.messages.find((m) => m.role === "user")!.content) as Record<string, unknown>;
    const briefRel = b.requestPath.replace("/requests/", "/briefs/").replace(/\.json$/, ".brief.json");
    writeJsonAtomic(path.resolve(workspaceAbs, ...briefRel.split("/")), {
      requestPath: b.requestPath,
      responsePath: b.responsePath,
      bindingPath: b.bindingPath,
      batchIndex: b.index,
      batchCount: req.batchCount,
      expectedUnitIds: req.expectedEntityIds,
      outputSchemaContract: {
        schemaVersion: req.outputSchemaVersion,
        reviewFields: ["unitId", "verdict", "explanation", "issues", "ruleNumbers"],
        issueKinds: ["fact", "category", "cost", "selector", "trigger", "zone", "timing", "resource", "frequency", "coverage", "keyword", "other"],
        invariants: [
          "strict object: exact field names only (use 'explanation', NEVER 'rationale' or 'summary')",
          "issues must be array of { kind, description } objects (empty array [] iff verdict === 'accepted')",
          "ruleNumbers must be distinct official MTG Comprehensive Rules numbers (format ###.# or ###.#a) from the pinned CR snapshot",
        ],
      },
      rules: userTask.rules,
      units: userTask.units,
      cards: userTask.cards,
      grammarCapabilities: userTask.grammarCapabilities,
    });
    return {
      batchIndex: b.index,
      requestPath: b.requestPath,
      responsePath: b.responsePath,
      bindingPath: b.bindingPath,
      briefPath: briefRel,
      unitCount: req.expectedEntityIds.length,
    };
  });
}

async function runImportS20Shard(workspaceAbs: string, manifestPathRel: string) {
  const store = new SqliteWorkflowStore(path.join(workspaceAbs, "semantic-invocations.sqlite"));
  try {
    const rawManifest = JSON.parse(
      fs.readFileSync(path.resolve(workspaceAbs, ...manifestPathRel.split("/")), "utf8"),
    ) as { schemaVersion?: string };

    if (rawManifest.schemaVersion === "SemanticDataTaskManifest@2") {
      const res = await importCompactSemanticDataTask({
        workspaceRoot: workspaceAbs,
        manifestPath: manifestPathRel,
        store,
        completedAt: new Date().toISOString(),
      });
      if (res.status !== "success") {
        console.log(JSON.stringify({ action: "import-s20-shard", ...res }, null, 2));
        return;
      }
      const validated = readValidatedCompactSemanticDataTask({ workspaceRoot: workspaceAbs, receiptPath: res.receiptPath });
      const reader = createWorkspaceArtifactReader(workspaceAbs);
      const auditInput = createCompactDeclarationAuditInput({
        parentSpecificationPath: validated.specificationPath,
        parentSpecificationSha256: validated.specificationSha256,
        proofs: validated.proofRefs,
        reader,
        verifiedProducer: {
          specificationPath: validated.specificationPath,
          specificationSha256: validated.specificationSha256,
          proofRefs: validated.proofRefs,
          first: validated.requests[0].artifact,
          producerInput: validated.preparationContext!.input as import("@/modules/data-foundation/semantics/compact-general-preparation").CompactRuleAlignedPreparation,
          producerOutput: validated.output as import("@/modules/data-foundation/semantics/compact-general-preparation").CompactDeclarationOutput,
          resolvedRules: validated.preparationContext!.resolvedRules,
        },
      });
      const auditRunId = validated.spec.metadata.runId.replace(/^hard10-/, "a30-hard10-");
      const auditManifest = exportCompactSemanticDataTask({
        workspaceRoot: workspaceAbs,
        specification: {
          schemaVersion: "SemanticDataTaskSpecification@2",
          kind: "audit",
          input: auditInput,
          alreadyCoveredSemanticKeys: [],
          sourceEvidence: [
            ...validated.spec.sourceEvidence,
            { path: res.receiptPath, sha256: res.receiptSha256 },
          ],
          metadata: {
            runId: auditRunId,
            attempt: 1,
            corpusVersion: validated.spec.metadata.corpusVersion,
            corpusEntryId: validated.spec.metadata.corpusEntryId,
            workflowVersion: validated.spec.metadata.workflowVersion,
            createdAt: new Date().toISOString(),
          },
        },
      });
      const auditBatches = writeCompactA30Briefs(workspaceAbs, auditManifest);
      console.log(JSON.stringify({
        action: "import-s20-shard",
        protocolVersion: "compact@3",
        s20Status: "success",
        s20ReceiptPath: res.receiptPath,
        s20ReceiptSha256: res.receiptSha256,
        auditManifestPath: auditManifest.manifestPath,
        auditUnitCount: auditInput.catalog.units.length,
        auditBatchCount: auditBatches.length,
        auditBatches,
      }, null, 2));
      return;
    }

    const res = await importSemanticDataTask({
      workspaceRoot: workspaceAbs,
      manifestPath: manifestPathRel,
      store,
      completedAt: new Date().toISOString(),
    });
    if (res.status !== "success") {
      console.log(JSON.stringify({ action: "import-s20-shard", ...res }, null, 2));
      return;
    }
    const validated = readValidatedSemanticDataTask({ workspaceRoot: workspaceAbs, receiptPath: res.receiptPath });
    const s20Spec = JSON.parse(
      fs.readFileSync(path.resolve(workspaceAbs, ...validated.manifest.specificationPath.split("/")), "utf8"),
    ) as { sourceEvidence: Array<{ path: string; sha256: string }>; metadata: { runId: string; corpusVersion: string; corpusEntryId: string; workflowVersion: string } };

    // Automatically export paired independent A-30 audit task matching S-20 version
    const s20NodeVersion = validated.receipt.nodeVersion;
    const auditInput = s20NodeVersion === "10.6.0"
      ? createDeclarationAuditInput(validated.proofs)
      : createLinkedChoiceAuditInput(validated.proofs);
    const auditRunId = s20Spec.metadata.runId.replace(/^hard10-/, "a30-hard10-");
    const auditManifest = exportSemanticDataTask({
      workspaceRoot: workspaceAbs,
      specification: {
        schemaVersion: "SemanticDataTaskSpecification@1",
        kind: "audit",
        input: auditInput,
        alreadyCoveredSemanticKeys: [],
        sourceEvidence: [
          ...s20Spec.sourceEvidence,
          { path: res.receiptPath, sha256: res.receiptSha256 },
        ],
        metadata: {
          runId: auditRunId,
          attempt: 1,
          corpusVersion: s20Spec.metadata.corpusVersion,
          corpusEntryId: s20Spec.metadata.corpusEntryId,
          workflowVersion: s20Spec.metadata.workflowVersion,
          createdAt: new Date().toISOString(),
        },
      },
    });
    const auditBatches = auditManifest.batches.map((b) => {
      const req = parseSemanticDataRequest(
        fs.readFileSync(path.resolve(workspaceAbs, ...b.requestPath.split("/")), "utf8"),
      ).artifact;
      const userTask = JSON.parse(req.messages.find((m) => m.role === "user")!.content) as Record<string, unknown>;
      const briefRel = b.requestPath.replace("/requests/", "/briefs/").replace(/\.json$/, ".brief.json");
      writeJsonAtomic(path.resolve(workspaceAbs, ...briefRel.split("/")), {
        requestPath: b.requestPath,
        responsePath: b.responsePath,
        bindingPath: b.bindingPath,
        batchIndex: b.index,
        batchCount: req.batchCount,
        expectedUnitIds: req.expectedEntityIds,
        outputSchemaContract: {
          schemaVersion: req.outputSchemaVersion,
          reviewFields: ["unitId", "verdict", "explanation", "issues", "ruleNumbers"],
          issueKinds: ["fact", "category", "cost", "selector", "trigger", "zone", "timing", "resource", "frequency", "coverage", "keyword", "other"],
          invariants: [
            "strict object: exact field names only (use 'explanation', NEVER 'rationale' or 'summary')",
            "issues must be array of { kind, description } objects (empty array [] iff verdict === 'accepted')",
            "ruleNumbers must be distinct strings present in availableRuleNumbers",
          ],
        },
        availableRuleNumbers: (userTask.rules as { availableRuleNumbers?: string[] } | undefined)?.availableRuleNumbers ?? [],
        units: userTask.units,
        cards: userTask.cards,
        grammarCapabilities: userTask.grammarCapabilities,
      });
      return {
        batchIndex: b.index,
        requestPath: b.requestPath,
        responsePath: b.responsePath,
        bindingPath: b.bindingPath,
        briefPath: briefRel,
        unitCount: req.expectedEntityIds.length,
      };
    });

    console.log(JSON.stringify({
      action: "import-s20-shard",
      s20Status: "success",
      s20ReceiptPath: res.receiptPath,
      s20ReceiptSha256: res.receiptSha256,
      auditManifestPath: auditManifest.manifestPath,
      auditUnitCount: auditInput.catalog.units.length,
      auditBatchCount: auditBatches.length,
      auditBatches,
    }, null, 2));
  } finally {
    store.close();
  }
}

const a30QuickBatchSchema = z.object({
  schemaVersion: z.enum(["RuleAlignedAuditBatch@22", "RuleAlignedAuditBatch@23", "RuleAlignedAuditBatch@24"]),
  reviews: z.array(
    z.object({
      unitId: z.string().min(1),
      verdict: z.enum(["accepted", "rejected", "unresolved"]),
      explanation: z.string().min(1).max(4000),
      issues: z.array(
        z.object({
          kind: z.enum(["fact", "category", "cost", "selector", "trigger", "zone", "timing", "resource", "frequency", "coverage", "keyword", "other"]),
          description: z.string().min(1).max(2000),
        }).strict(),
      ).max(16),
      ruleNumbers: z.array(z.string().min(1)).max(32),
    }).strict(),
  ),
}).strict();

function runBindA30Batch(workspaceAbs: string, requestPathRel: string, responseJsonPath: string, agentId: string, agentTaskId: string) {
  const reqAbs = path.resolve(workspaceAbs, ...requestPathRel.split("/"));
  const reqSerialized = fs.readFileSync(reqAbs, "utf8");
  const parsedReq = parseAnySemanticDataRequest(reqSerialized);
  const { artifact: request } = parsedReq;
  const base = `.runtime/agent-gates/${request.nodeId}/${request.nodeVersion}/${request.runId}/attempt-${request.attempt}`;
  const idx = request.batchIndex;
  const respRel = `${base}/responses/${idx}.json`;
  const respAbs = path.resolve(workspaceAbs, ...respRel.split("/"));
  const bindRel = `${base}/responses/${idx}.json.binding.json`;
  const bindAbs = path.resolve(workspaceAbs, ...bindRel.split("/"));

  if (fs.existsSync(bindAbs)) {
    throw new Error(`A-30 binding already exists: ${bindRel}`);
  }
  const srcAbs = path.isAbsolute(responseJsonPath) ? responseJsonPath : path.resolve(workspaceAbs, ...responseJsonPath.split("/"));
  const rawRespSerialized = fs.readFileSync(srcAbs, "utf8");

  // Validate exact A-30 batch JSON schema, unitId order, accepted/issues invariant, and ruleNumbers BEFORE binding!
  const parsed = a30QuickBatchSchema.parse(JSON.parse(rawRespSerialized));
  if (parsed.schemaVersion !== request.outputSchemaVersion) {
    throw new Error(`A-30 schemaVersion mismatch: expected ${request.outputSchemaVersion}, got ${parsed.schemaVersion}.`);
  }
  const expectedIds = request.expectedEntityIds;
  if (parsed.reviews.length !== expectedIds.length || parsed.reviews.some((r, i) => r.unitId !== expectedIds[i])) {
    throw new Error(`A-30 response unitIds do not match expectedEntityIds order (${parsed.reviews.length} vs ${expectedIds.length}).`);
  }
  const userTask = JSON.parse(request.messages.find((m) => m.role === "user")!.content) as {
    rules?: { availableRuleNumbers?: string[]; schemaVersion?: string };
  };
  let allowedRules: ReadonlySet<string>;
  if (parsedReq.compact && userTask.rules?.schemaVersion === "PinnedRulesReference@1") {
    const reader = createWorkspaceArtifactReader(workspaceAbs);
    allowedRules = resolveAndVerifyPinnedRules(userTask.rules, reader).allowedRuleSet;
  } else {
    allowedRules = new Set(userTask.rules?.availableRuleNumbers ?? []);
  }
  for (const r of parsed.reviews) {
    if ((r.verdict === "accepted") !== (r.issues.length === 0)) {
      throw new Error(`A-30 invariant violated for ${r.unitId}: accepted requires 0 issues; rejected/unresolved require >= 1 issue object.`);
    }
    if (new Set(r.ruleNumbers).size !== r.ruleNumbers.length) {
      throw new Error(`A-30 duplicate ruleNumbers for ${r.unitId}.`);
    }
    if (allowedRules.size > 0) {
      const bad = r.ruleNumbers.filter((n) => !allowedRules.has(n));
      if (bad.length > 0) {
        throw new Error(`A-30 unknown ruleNumbers for ${r.unitId}: ${bad.join(", ")}.`);
      }
    }
  }

  // For compact @3 responses, normalize response bytes to compact JSON if copying or in-place before binding
  const respSerialized = parsedReq.compact ? serializeCompactJson(parsed) : rawRespSerialized;
  if (path.resolve(srcAbs) !== path.resolve(respAbs)) {
    ensureDir(path.dirname(respAbs));
    fs.writeFileSync(respAbs, respSerialized, { encoding: "utf8", flag: "wx" });
  } else if (parsedReq.compact && respSerialized !== rawRespSerialized) {
    fs.writeFileSync(respAbs, respSerialized, "utf8");
  }
  const binding = parsedReq.compact
    ? createCompactSemanticDataBinding({
        requestSerialized: reqSerialized,
        responseSerialized: respSerialized,
        requestPath: requestPathRel,
        responsePath: respRel,
        agentId,
        agentTaskId,
        completedAt: new Date().toISOString(),
      })
    : createSemanticDataBinding({
        requestSerialized: reqSerialized,
        responseSerialized: respSerialized,
        requestPath: requestPathRel,
        responsePath: respRel,
        agentId,
        agentTaskId,
        completedAt: new Date().toISOString(),
      });
  fs.writeFileSync(bindAbs, binding.serialized, { encoding: "utf8", flag: "wx" });
  console.log(JSON.stringify({
    action: "bind-a30-batch",
    requestPath: requestPathRel,
    responsePath: respRel,
    bindingPath: bindRel,
    responseSha256: binding.artifact.responseArtifactHash,
  }, null, 2));
}

function runExportA30Retry(workspaceAbs: string, s20ManifestPathRel: string, attempt: number) {
  const s20Manifest = JSON.parse(
    fs.readFileSync(path.resolve(workspaceAbs, ...s20ManifestPathRel.split("/")), "utf8"),
  ) as { schemaVersion?: string; receiptPath: string; specificationPath: string };
  const s20ReceiptBytes = fs.readFileSync(path.resolve(workspaceAbs, ...s20Manifest.receiptPath.split("/")), "utf8");
  const s20ReceiptSha = hashTerraBytes(s20ReceiptBytes);

  if (s20Manifest.schemaVersion === "SemanticDataTaskManifest@2") {
    const validated = readValidatedCompactSemanticDataTask({ workspaceRoot: workspaceAbs, receiptPath: s20Manifest.receiptPath });
    const reader = createWorkspaceArtifactReader(workspaceAbs);
    const auditInput = createCompactDeclarationAuditInput({
      parentSpecificationPath: validated.specificationPath,
      parentSpecificationSha256: validated.specificationSha256,
      proofs: validated.proofRefs,
      reader,
      verifiedProducer: {
        specificationPath: validated.specificationPath,
        specificationSha256: validated.specificationSha256,
        proofRefs: validated.proofRefs,
        first: validated.requests[0].artifact,
        producerInput: validated.preparationContext!.input as import("@/modules/data-foundation/semantics/compact-general-preparation").CompactRuleAlignedPreparation,
        producerOutput: validated.output as import("@/modules/data-foundation/semantics/compact-general-preparation").CompactDeclarationOutput,
        resolvedRules: validated.preparationContext!.resolvedRules,
      },
    });
    const auditRunId = validated.spec.metadata.runId.replace(/^hard10-/, "a30-hard10-");
    const auditManifest = exportCompactSemanticDataTask({
      workspaceRoot: workspaceAbs,
      specification: {
        schemaVersion: "SemanticDataTaskSpecification@2",
        kind: "audit",
        input: auditInput,
        alreadyCoveredSemanticKeys: [],
        sourceEvidence: [
          ...validated.spec.sourceEvidence,
          { path: s20Manifest.receiptPath, sha256: s20ReceiptSha },
        ],
        metadata: {
          runId: auditRunId,
          attempt,
          corpusVersion: validated.spec.metadata.corpusVersion,
          corpusEntryId: validated.spec.metadata.corpusEntryId,
          workflowVersion: validated.spec.metadata.workflowVersion,
          createdAt: new Date().toISOString(),
        },
      },
    });
    const auditBatches = writeCompactA30Briefs(workspaceAbs, auditManifest);
    console.log(JSON.stringify({
      action: "export-a30-retry",
      protocolVersion: "compact@3",
      auditRunId,
      attempt,
      auditManifestPath: auditManifest.manifestPath,
      auditUnitCount: auditInput.catalog.units.length,
      auditBatchCount: auditBatches.length,
      auditBatches,
    }, null, 2));
    return;
  }

  const validated = readValidatedSemanticDataTask({ workspaceRoot: workspaceAbs, receiptPath: s20Manifest.receiptPath });
  const s20Spec = JSON.parse(
    fs.readFileSync(path.resolve(workspaceAbs, ...s20Manifest.specificationPath.split("/")), "utf8"),
  ) as { sourceEvidence: Array<{ path: string; sha256: string }>; metadata: { runId: string; corpusVersion: string; corpusEntryId: string; workflowVersion: string } };

  const auditInput = validated.receipt.nodeVersion === "10.6.0"
    ? createDeclarationAuditInput(validated.proofs)
    : createLinkedChoiceAuditInput(validated.proofs);
  const auditRunId = s20Spec.metadata.runId.replace(/^hard10-/, "a30-hard10-");
  const auditManifest = exportSemanticDataTask({
    workspaceRoot: workspaceAbs,
    specification: {
      schemaVersion: "SemanticDataTaskSpecification@1",
      kind: "audit",
      input: auditInput,
      alreadyCoveredSemanticKeys: [],
      sourceEvidence: [
        ...s20Spec.sourceEvidence,
        { path: s20Manifest.receiptPath, sha256: s20ReceiptSha },
      ],
      metadata: {
        runId: auditRunId,
        attempt,
        corpusVersion: s20Spec.metadata.corpusVersion,
        corpusEntryId: s20Spec.metadata.corpusEntryId,
        workflowVersion: s20Spec.metadata.workflowVersion,
        createdAt: new Date().toISOString(),
      },
    },
  });
  const auditBatches = auditManifest.batches.map((b) => {
    const req = parseSemanticDataRequest(
      fs.readFileSync(path.resolve(workspaceAbs, ...b.requestPath.split("/")), "utf8"),
    ).artifact;
    const userTask = JSON.parse(req.messages.find((m) => m.role === "user")!.content) as Record<string, unknown>;
    const briefRel = b.requestPath.replace("/requests/", "/briefs/").replace(/\.json$/, ".brief.json");
    writeJsonAtomic(path.resolve(workspaceAbs, ...briefRel.split("/")), {
      requestPath: b.requestPath,
      responsePath: b.responsePath,
      bindingPath: b.bindingPath,
      batchIndex: b.index,
      batchCount: req.batchCount,
      expectedUnitIds: req.expectedEntityIds,
      outputSchemaContract: {
        schemaVersion: req.outputSchemaVersion,
        reviewFields: ["unitId", "verdict", "explanation", "issues", "ruleNumbers"],
        issueKinds: ["fact", "category", "cost", "selector", "trigger", "zone", "timing", "resource", "frequency", "coverage", "keyword", "other"],
        invariants: [
          "strict object: exact field names only (use 'explanation', NEVER 'rationale' or 'summary')",
          "issues must be array of { kind, description } objects (empty array [] iff verdict === 'accepted')",
          "ruleNumbers must be distinct strings present in availableRuleNumbers",
        ],
      },
      availableRuleNumbers: (userTask.rules as { availableRuleNumbers?: string[] } | undefined)?.availableRuleNumbers ?? [],
      units: userTask.units,
      cards: userTask.cards,
      grammarCapabilities: userTask.grammarCapabilities,
    });
    return {
      batchIndex: b.index,
      requestPath: b.requestPath,
      responsePath: b.responsePath,
      bindingPath: b.bindingPath,
      briefPath: briefRel,
      unitCount: req.expectedEntityIds.length,
    };
  });
  console.log(JSON.stringify({
    action: "export-a30-retry",
    auditRunId,
    attempt,
    auditManifestPath: auditManifest.manifestPath,
    auditUnitCount: auditInput.catalog.units.length,
    auditBatchCount: auditBatches.length,
    auditBatches,
  }, null, 2));
}

async function runImportA30Shard(workspaceAbs: string, manifestPathRel: string) {
  const store = new SqliteWorkflowStore(path.join(workspaceAbs, "semantic-invocations.sqlite"));
  try {
    const rawManifest = JSON.parse(
      fs.readFileSync(path.resolve(workspaceAbs, ...manifestPathRel.split("/")), "utf8"),
    ) as { schemaVersion?: string };
    const isCompact = rawManifest.schemaVersion === "SemanticDataTaskManifest@2";
    const res = isCompact
      ? await importCompactSemanticDataTask({
          workspaceRoot: workspaceAbs,
          manifestPath: manifestPathRel,
          store,
          completedAt: new Date().toISOString(),
        })
      : await importSemanticDataTask({
          workspaceRoot: workspaceAbs,
          manifestPath: manifestPathRel,
          store,
          completedAt: new Date().toISOString(),
        });
    if (res.status !== "success") {
      console.log(JSON.stringify({ action: "import-a30-shard", ...res }, null, 2));
      return;
    }
    type AuditParsedOutput = {
      allCardsEligible: boolean;
      cards: Array<{ oracleId: string; eligibleForConsumption: boolean }>;
      reviews: Array<{ unitId: string; verdict: string; issues?: unknown[]; rationale?: string }>;
    };
    const validatedObj = JSON.parse(
      fs.readFileSync(path.resolve(workspaceAbs, ...res.validatedPath.split("/")), "utf8"),
    ) as { parsedOutput?: AuditParsedOutput; invocation?: { parsedOutput: AuditParsedOutput } };
    const out = (isCompact ? validatedObj.parsedOutput : validatedObj.invocation?.parsedOutput)!;
    const ineligibleOracleIds = out.cards.filter((c) => !c.eligibleForConsumption).map((c) => c.oracleId);
    console.log(JSON.stringify({
      action: "import-a30-shard",
      protocolVersion: isCompact ? "compact@3" : "legacy@2",
      status: "success",
      receiptPath: res.receiptPath,
      receiptSha256: res.receiptSha256,
      allCardsEligible: out.allCardsEligible,
      eligibleCount: out.cards.filter((c) => c.eligibleForConsumption).length,
      totalCards: out.cards.length,
      ineligibleOracleIds,
      verdicts: {
        accepted: out.reviews.filter((r) => r.verdict === "accepted").length,
        rejected: out.reviews.filter((r) => r.verdict === "rejected").length,
        unresolved: out.reviews.filter((r) => r.verdict === "unresolved").length,
      },
      rejectedReviews: out.reviews.filter((r) => r.verdict !== "accepted"),
    }, null, 2));
  } finally {
    store.close();
  }
}

type PlanShardEntry = {
  shardIndex: number;
  repairRound?: number;
  sourceId: string;
  runId: string;
  oracleCount: number;
  manifestPath: string;
  batches: Array<{
    batchIndex: number;
    requestPath: string;
    responsePath: string;
    bindingPath: string;
    contractPath: string;
    tsconfigPath: string;
    generatorPath: string;
    briefPath: string;
    oracleIds: string[];
  }>;
};

function readShardAuditOutcome(workspaceAbs: string, shard: Pick<PlanShardEntry, "runId" | "manifestPath">) {
  const s20Manifest = JSON.parse(
    fs.readFileSync(path.resolve(workspaceAbs, ...shard.manifestPath.split("/")), "utf8"),
  ) as { schemaVersion?: string; receiptPath: string; validatedPath: string };
  const isCompact = s20Manifest.schemaVersion === "SemanticDataTaskManifest@2";
  const s20ValidatedRaw = JSON.parse(
    fs.readFileSync(path.resolve(workspaceAbs, ...s20Manifest.validatedPath.split("/")), "utf8"),
  ) as {
    parsedOutput?: { cards: Array<{ semanticKey: string; profile: { oracleId: string } }> };
    invocation?: { parsedOutput: { cards: Array<{ semanticKey: string; profile: { oracleId: string } }> } };
  };
  const s20Cards = (isCompact ? s20ValidatedRaw.parsedOutput : s20ValidatedRaw.invocation?.parsedOutput)!.cards;
  const auditNodeVersion = isCompact
    ? COMPACT_DECLARATION_AUDIT_POLICY.nodeVersion
    : s20Manifest.receiptPath.includes("/10.6.0/")
      ? "7.6.0"
      : "7.5.0";
  const auditRunId = shard.runId.replace(/^hard10-/, "a30-hard10-");
  const auditRunDirRel = `.runtime/agent-gates/${DECLARATION_AUDIT_POLICY.nodeId}/${auditNodeVersion}/${auditRunId}`;
  const auditRunDirAbs = path.resolve(workspaceAbs, ...auditRunDirRel.split("/"));
  const attemptDirs = fs.readdirSync(auditRunDirAbs)
    .filter((d) => /^attempt-\d+$/.test(d))
    .map((d) => ({ name: d, num: Number(d.slice("attempt-".length)) }))
    .sort((a, b) => b.num - a.num);
  const winningAttempt = attemptDirs.find((d) => fs.existsSync(path.join(auditRunDirAbs, d.name, "data-receipt.json")));
  if (!winningAttempt) {
    throw new Error(`No validated A-30 data-receipt.json found under ${auditRunDirRel}.`);
  }
  const auditBase = `${auditRunDirRel}/${winningAttempt.name}`;
  const auditReceiptPath = `${auditBase}/data-receipt.json`;
  const auditValidatedPath = `${auditBase}/validated-data.json`;
  const auditSpecPath = `${auditBase}/data-specification.json`;

  if (isCompact) {
    const auditValidated = JSON.parse(
      fs.readFileSync(path.resolve(workspaceAbs, ...auditValidatedPath.split("/")), "utf8"),
    ) as {
      parsedOutput: {
        cards: Array<{ oracleId: string; semanticKey: string; eligibleForConsumption: boolean }>;
        reviews: Array<{ unitId: string; verdict: string; rationale?: string; issues?: unknown[]; findings?: unknown[] }>;
      };
    };
    const auditSpec = JSON.parse(
      fs.readFileSync(path.resolve(workspaceAbs, ...auditSpecPath.split("/")), "utf8"),
    ) as {
      input: { catalog: { units: Array<{ unitId: string; oracleId: string; pointer: string; kind: string }> } };
    };
    return {
      selectionKind: "compact-data" as const,
      s20ReceiptPath: s20Manifest.receiptPath,
      s20Cards,
      auditReceiptPath,
      auditCards: auditValidated.parsedOutput.cards,
      auditReviews: auditValidated.parsedOutput.reviews,
      auditUnits: auditSpec.input.catalog.units,
    };
  }

  const auditValidated = JSON.parse(
    fs.readFileSync(path.resolve(workspaceAbs, ...auditValidatedPath.split("/")), "utf8"),
  ) as {
    invocation: {
      input: { catalog: { units: Array<{ unitId: string; oracleId: string; pointer: string; kind: string }> } };
      parsedOutput: {
        cards: Array<{ oracleId: string; semanticKey: string; eligibleForConsumption: boolean }>;
        reviews: Array<{ unitId: string; verdict: string; rationale?: string; issues?: unknown[]; findings?: unknown[] }>;
      };
    };
  };
  return {
    selectionKind: "data" as const,
    s20ReceiptPath: s20Manifest.receiptPath,
    s20Cards,
    auditReceiptPath,
    auditCards: auditValidated.invocation.parsedOutput.cards,
    auditReviews: auditValidated.invocation.parsedOutput.reviews,
    auditUnits: auditValidated.invocation.input.catalog.units,
  };
}

function runPrepareRepairShards(workspaceAbs: string, sampleId: string, attempt: number, shardSize: number) {
  const attemptDir = path.join(workspaceAbs, "samples", sampleId, `attempt-${attempt}`);
  const planFile = path.join(attemptDir, "semantic-plan.json");
  const plan = JSON.parse(fs.readFileSync(planFile, "utf8")) as {
    sampleId: string;
    attempt: number;
    shards: PlanShardEntry[];
    repairShards?: PlanShardEntry[];
    reused: Array<{ oracleId: string }>;
  };

  const allExisting = [...plan.shards, ...(plan.repairShards ?? [])];
  const latestByOracle = new Map<string, {
    eligible: boolean;
    shardRunId: string;
    rejectedUnits: Array<{ unitId: string; pointer: string; verdict: string; detail: unknown }>;
  }>();

  for (const shard of allExisting) {
    const out = readShardAuditOutcome(workspaceAbs, shard);
    const unitById = new Map(out.auditUnits.map((u) => [u.unitId, u]));
    const rejectedByOracle = new Map<string, Array<{ unitId: string; pointer: string; verdict: string; detail: unknown }>>();
    for (const r of out.auditReviews) {
      if (r.verdict === "accepted") continue;
      const u = unitById.get(r.unitId);
      const oid = u?.oracleId ?? r.unitId;
      const list = rejectedByOracle.get(oid) ?? [];
      list.push({ unitId: r.unitId, pointer: u?.pointer ?? "", verdict: r.verdict, detail: r });
      rejectedByOracle.set(oid, list);
    }
    for (const c of out.auditCards) {
      latestByOracle.set(c.oracleId, {
        eligible: c.eligibleForConsumption,
        shardRunId: shard.runId,
        rejectedUnits: rejectedByOracle.get(c.oracleId) ?? [],
      });
    }
  }

  const ineligibleIds = [...latestByOracle.entries()]
    .filter(([, v]) => !v.eligible)
    .map(([oid]) => oid);

  if (ineligibleIds.length === 0) {
    console.log(JSON.stringify({
      action: "prepare-repair-shards",
      sampleId,
      attempt,
      ineligibleCount: 0,
      message: "All prepared Oracles are eligibleForConsumption=true; ready for build-deck-snapshot.",
    }, null, 2));
    return;
  }

  const { pointer, dbRelPath, db, version } = loadActiveCardDb();
  const cardRepo = createLocalCardRepository(version, db);
  try {
    const { intrinsicFacts } = resolveDeckSample(sampleId, cardRepo, version);
    const ineligibleSet = new Set(ineligibleIds);
    const repairFacts = intrinsicFacts.filter((f) => ineligibleSet.has(f.oracleId));
    const reader = createWorkspaceArtifactReader(workspaceAbs);
    const { reference: rulesRef } = createPinnedRulesReference({
      reader,
      manifestPath: RULES_MANIFEST_PATH,
    });
    const sourceEvidence = [
      { path: dbRelPath, sha256: pointer.sha256 },
      { path: RULES_MANIFEST_PATH, sha256: rulesRef.manifestSha256 },
      { path: rulesRef.sourcePath, sha256: rulesRef.sourceSha256 },
    ];

    const repairRound = (plan.repairShards ?? []).reduce((m, s) => Math.max(m, s.repairRound ?? 0), 0) + 1;
    const newShards: PlanShardEntry[] = [];
    const createdAt = new Date().toISOString();

    for (let i = 0; i < repairFacts.length; i += shardSize) {
      const idx = Math.floor(i / shardSize);
      const chunk = repairFacts.slice(i, i + shardSize);
      const input = createCompactDeclarationPreparation({
        facts: chunk,
        extractorVersion: EXTRACTOR_VERSION,
        source: { relativePath: dbRelPath, sha256: pointer.sha256, dataVersion: version },
        rules: rulesRef,
        reader,
      });
      const runId = `hard10-${sampleId.toLowerCase()}-a${attempt}-r${repairRound}-s${idx}`;
      const manifest = exportCompactSemanticDataTask({
        workspaceRoot: workspaceAbs,
        specification: {
          schemaVersion: "SemanticDataTaskSpecification@2",
          kind: "intrinsic",
          input,
          alreadyCoveredSemanticKeys: [],
          sourceEvidence,
          metadata: {
            runId,
            attempt: 1,
            corpusVersion: "hard-10-dev@1",
            corpusEntryId: sampleId,
            workflowVersion: "v2-dev@1",
            createdAt,
          },
        },
      });
      const batches = manifest.batches.map((b) => {
        const req = parseCompactSemanticDataRequest(
          fs.readFileSync(path.resolve(workspaceAbs, ...b.requestPath.split("/")), "utf8"),
        ).artifact;
        const contractInfo = createWorkspaceS20StaticContract(workspaceAbs, b.requestPath);
        return {
          batchIndex: b.index,
          requestPath: b.requestPath,
          responsePath: b.responsePath,
          bindingPath: b.bindingPath,
          contractPath: contractInfo.contractRel,
          tsconfigPath: contractInfo.tsconfigRel,
          generatorPath: contractInfo.generatorRel,
          briefPath: contractInfo.briefRel,
          oracleIds: req.expectedEntityIds,
        };
      });
      newShards.push({
        shardIndex: idx,
        repairRound,
        sourceId: `s20-${sampleId.toLowerCase()}-a${attempt}-r${repairRound}-s${idx}`,
        runId,
        oracleCount: chunk.length,
        manifestPath: manifest.manifestPath,
        batches,
      });
    }

    const feedback = repairFacts.map((f) => ({
      oracleId: f.oracleId,
      name: f.name,
      priorShardRunId: latestByOracle.get(f.oracleId)?.shardRunId,
      rejectedUnits: latestByOracle.get(f.oracleId)?.rejectedUnits ?? [],
    }));
    const feedbackFile = path.join(attemptDir, `repair-feedback-r${repairRound}.json`);
    writeJsonAtomic(feedbackFile, {
      schemaVersion: "SemanticRepairFeedback@1",
      sampleId,
      attempt,
      repairRound,
      createdAt,
      cards: feedback,
    });

    plan.repairShards = [...(plan.repairShards ?? []), ...newShards];
    writeJsonAtomic(planFile, plan);

    console.log(JSON.stringify({
      action: "prepare-repair-shards",
      sampleId,
      attempt,
      repairRound,
      ineligibleCount: repairFacts.length,
      feedbackFile: path.relative(REPO_ROOT, feedbackFile).replaceAll("\\", "/"),
      newShards,
    }, null, 2));
  } finally {
    db.close();
  }
}

function runBuildDeckSnapshot(workspaceAbs: string, sampleId: string, attempt: number) {
  const attemptDir = path.join(workspaceAbs, "samples", sampleId, `attempt-${attempt}`);
  const planFile = path.join(attemptDir, "semantic-plan.json");
  const plan = JSON.parse(fs.readFileSync(planFile, "utf8")) as {
    sampleId: string;
    snapshotHash: string;
    reused: Array<{
      oracleId: string;
      semanticKey: string;
      sourceId: string;
      generation: IndexedSemanticRecord["generation"];
      audit: IndexedSemanticRecord["audit"];
      dependencies: Record<string, unknown>;
    }>;
    shards: PlanShardEntry[];
    repairShards?: PlanShardEntry[];
  };

  const sourcesMap = new Map<string, {
    sourceId: string;
    generation: IndexedSemanticRecord["generation"];
    audit: IndexedSemanticRecord["audit"];
  }>();
  const selectionsByOracle = new Map<string, { oracleId: string; sourceId: string; semanticKey: string }>();

  // 1. Add reused sources & selections (unique by sourceId, avoiding collisions by keying on receiptHash)
  const sourceKeyToId = new Map<string, string>();
  for (const item of plan.reused) {
    const key = wfHash({ generation: item.generation, audit: item.audit });
    let sid = sourceKeyToId.get(key);
    if (!sid) {
      sid = sourcesMap.has(item.sourceId) ? `${item.sourceId}-${key.slice(0, 8)}` : item.sourceId;
      sourceKeyToId.set(key, sid);
      sourcesMap.set(sid, { sourceId: sid, generation: item.generation, audit: item.audit });
    }
    selectionsByOracle.set(item.oracleId, { oracleId: item.oracleId, sourceId: sid, semanticKey: item.semanticKey });
  }

  // 2. Scan attempt shards + repair shards in order; keep the latest eligibleForConsumption=true record per Oracle
  const allShards = [...plan.shards, ...(plan.repairShards ?? [])];
  const candidateSources = new Map<string, {
    sourceId: string;
    generation: IndexedSemanticRecord["generation"];
    audit: IndexedSemanticRecord["audit"];
  }>();
  const stillIneligible = new Set<string>();

  for (const shard of allShards) {
    const out = readShardAuditOutcome(workspaceAbs, shard);
    const s20ReceiptBytes = fs.readFileSync(path.resolve(workspaceAbs, ...out.s20ReceiptPath.split("/")), "utf8");
    const s20ReceiptSha = hashTerraBytes(s20ReceiptBytes);
    const auditReceiptBytes = fs.readFileSync(path.resolve(workspaceAbs, ...out.auditReceiptPath.split("/")), "utf8");
    const auditReceiptSha = hashTerraBytes(auditReceiptBytes);

    candidateSources.set(shard.sourceId, {
      sourceId: shard.sourceId,
      generation: { kind: out.selectionKind, receiptPath: out.s20ReceiptPath, receiptSha256: s20ReceiptSha },
      audit: { kind: out.selectionKind, receiptPath: out.auditReceiptPath, receiptSha256: auditReceiptSha },
    });

    const eligibleByOracle = new Map(out.auditCards.map((c) => [c.oracleId, c.eligibleForConsumption]));
    for (const card of out.s20Cards) {
      const oid = card.profile.oracleId;
      if (eligibleByOracle.get(oid)) {
        selectionsByOracle.set(oid, { oracleId: oid, sourceId: shard.sourceId, semanticKey: card.semanticKey });
        stillIneligible.delete(oid);
      } else if (!selectionsByOracle.has(oid)) {
        stillIneligible.add(oid);
      }
    }
  }

  if (stillIneligible.size > 0) {
    throw new Error(
      `Cannot build deck snapshot for ${sampleId}: ${stillIneligible.size} Oracle(s) are not yet eligibleForConsumption=true: ${[...stillIneligible].join(", ")}. Run prepare-repair-shards first.`,
    );
  }

  // Include only sources actually referenced by a selected Oracle
  const selections = [...selectionsByOracle.values()];
  for (const sel of selections) {
    if (!sourcesMap.has(sel.sourceId)) {
      const src = candidateSources.get(sel.sourceId);
      if (!src) throw new Error(`Missing source definition for selected sourceId ${sel.sourceId}.`);
      sourcesMap.set(sel.sourceId, src);
    }
  }

  if (selections.length > 101) {
    throw new Error(`Deck snapshot selections (${selections.length}) exceed PreparedSemanticSnapshot@3 limit of 101.`);
  }

  const tBuild0 = Date.now();
  const built = buildPreparedSemanticSnapshotV3({
    workspaceRoot: workspaceAbs,
    input: {
      schemaVersion: "PreparedSemanticSnapshotBuild@3",
      sources: [...sourcesMap.values()],
      selections,
      createdAt: new Date().toISOString(),
    },
  });
  const buildMs = Date.now() - tBuild0;

  // Strict read-back verification via PreparedSemanticRepositoryV3
  const { db, version } = loadActiveCardDb();
  const cardRepo = createLocalCardRepository(version, db);
  const semRepo = openPreparedSemanticRepository({
    workspaceRoot: workspaceAbs,
    manifestPath: built.manifestPath,
    manifestSha256: built.manifestSha256,
    consumptionMode: "development-fixture",
  });
  try {
    const { intrinsicFacts } = resolveDeckSample(sampleId, cardRepo, version);
    const depsBySource = Object.fromEntries(built.receipt.sources.map((s) => [s.sourceId, s.dependencies]));
    const capabilities = semRepo.readForConsumer({
      consumer: generalCapabilityConsumer,
      readInput: { facts: intrinsicFacts, dependenciesBySource: depsBySource },
    });
    const tVerify0 = Date.now();
    const prov = semRepo.verifyArchivedProvenance();
    const verifyMs = Date.now() - tVerify0;
    const binding = {
      schemaVersion: "DeckSemanticSnapshotBinding@1",
      sampleId,
      attempt,
      workspaceRoot: path.relative(REPO_ROOT, workspaceAbs).replaceAll("\\", "/"),
      manifestPath: built.manifestPath,
      manifestSha256: built.manifestSha256,
      snapshotId: built.manifest.snapshotId,
      receiptPath: built.manifest.auditReceipt.relativePath,
      receiptSha256: built.manifest.auditReceipt.sha256,
      receiptHash: built.manifest.receiptHash,
      recordCount: built.manifest.recordCount,
      eligibleRecordCount: built.manifest.eligibleRecordCount,
      sourceCount: built.manifest.sourceCount,
      provenanceVerified: prov,
      capabilityCardCount: capabilities.cards.length,
    };
    writeJsonAtomic(path.join(attemptDir, "semantic-snapshot-binding.json"), binding);
    console.log(JSON.stringify({ action: "build-deck-snapshot", snapshotSchemaVersion: built.manifest.schemaVersion, buildMs, verifyMs, ...binding }, null, 2));
  } finally {
    semRepo.close();
    db.close();
  }
}

function runBindExistingSnapshot(workspaceAbs: string, sampleId: string, attempt: number, manifestPathRel: string) {
  const attemptDir = path.join(workspaceAbs, "samples", sampleId, `attempt-${attempt}`);
  const manifestAbs = path.resolve(workspaceAbs, ...manifestPathRel.split("/"));
  const manifestSha256 = hashTerraBytes(fs.readFileSync(manifestAbs, "utf8"));
  const { db, version } = loadActiveCardDb();
  const cardRepo = createLocalCardRepository(version, db);
  const semRepo = openPreparedSemanticRepository({
    workspaceRoot: workspaceAbs,
    manifestPath: manifestPathRel,
    manifestSha256,
    consumptionMode: "development-fixture",
  });
  try {
    const { intrinsicFacts } = resolveDeckSample(sampleId, cardRepo, version);
    const receipt = JSON.parse(
      fs.readFileSync(path.resolve(workspaceAbs, ...semRepo.manifest.auditReceipt.relativePath.split("/")), "utf8"),
    ) as { sources: Array<{ sourceId: string; dependencies: Record<string, unknown> }> };
    const depsBySource = Object.fromEntries(receipt.sources.map((s) => [s.sourceId, s.dependencies]));
    const capabilities = semRepo.readForConsumer({
      consumer: generalCapabilityConsumer,
      readInput: { facts: intrinsicFacts, dependenciesBySource: depsBySource },
    });
    const binding = {
      schemaVersion: "DeckSemanticSnapshotBinding@1",
      sampleId,
      attempt,
      workspaceRoot: path.relative(REPO_ROOT, workspaceAbs).replaceAll("\\", "/"),
      manifestPath: manifestPathRel,
      manifestSha256,
      snapshotId: semRepo.manifest.snapshotId,
      receiptPath: semRepo.manifest.auditReceipt.relativePath,
      receiptSha256: semRepo.manifest.auditReceipt.sha256,
      receiptHash: semRepo.manifest.receiptHash,
      recordCount: semRepo.manifest.recordCount,
      eligibleRecordCount: semRepo.manifest.eligibleRecordCount,
      sourceCount: semRepo.manifest.sourceCount,
      provenanceVerified: {
        recordCount: semRepo.manifest.recordCount,
        sourceCount: semRepo.manifest.sourceCount,
        archiveHash: semRepo.manifest.archiveHash,
      },
      capabilityCardCount: capabilities.cards.length,
    };
    writeJsonAtomic(path.join(attemptDir, "semantic-snapshot-binding.json"), binding);
    console.log(JSON.stringify({ action: "bind-existing-snapshot", ...binding }, null, 2));
  } finally {
    semRepo.close();
    db.close();
  }
}

async function runModule1(workspaceAbs: string, sampleId: string, attempt: number) {
  const attemptDir = path.join(workspaceAbs, "samples", sampleId, `attempt-${attempt}`);
  const semBindPath = path.join(attemptDir, "semantic-snapshot-binding.json");
  const semBind = JSON.parse(fs.readFileSync(semBindPath, "utf8")) as {
    manifestPath: string;
    manifestSha256: string;
    receiptPath: string;
  };
  const spellbookPath = path.join(workspaceAbs, "samples", sampleId, "spellbook-snapshot.json");
  const spellbookSource = externalComboProcedureSnapshotSchema.parse(JSON.parse(fs.readFileSync(spellbookPath, "utf8")));

  const { pointer, dbRelPath, db, version } = loadActiveCardDb();
  const cardRepo = createLocalCardRepository(version, db);
  const scoreSelection = cardScoreSelectionSchema.parse(
    JSON.parse(fs.readFileSync(path.join(REPO_ROOT, SCORE_SELECTION_PATH), "utf8")),
  );
  const scoreWeightPolicy = cardScoreWeightPolicySchema.parse(
    JSON.parse(fs.readFileSync(path.join(REPO_ROOT, SCORE_WEIGHT_POLICY_PATH), "utf8")),
  );
  const scoreRepo = new CardScoreRepository(REPO_ROOT, scoreSelection);
  const semRepo = openPreparedSemanticRepository({
    workspaceRoot: workspaceAbs,
    manifestPath: semBind.manifestPath,
    manifestSha256: semBind.manifestSha256,
    consumptionMode: "development-fixture",
  });

  try {
    const { draft, snapshot, intrinsicFacts } = resolveDeckSample(sampleId, cardRepo, version);
    if (!snapshot) throw new Error(`Deck ${sampleId} is invalid for analysis.`);

    const receipt = JSON.parse(fs.readFileSync(path.join(workspaceAbs, semBind.receiptPath), "utf8")) as {
      sources: Array<{ sourceId: string; dependencies: Record<string, unknown> }>;
    };
    const depsBySource = Object.fromEntries(receipt.sources.map((s) => [s.sourceId, s.dependencies]));
    const intrinsicCapabilities = semRepo.readForConsumer({
      consumer: generalCapabilityConsumer,
      readInput: { facts: intrinsicFacts, dependenciesBySource: depsBySource },
    });

    const scoreRes = scoreRepo.scoreDeck(scoreDeckInput(snapshot), scoreWeightPolicy);
    const cardScores = createBasicCardScores(
      snapshot,
      { path: dbRelPath, sha256: pointer.sha256, version },
      scoreSelection,
      scoreRes,
    );

    const checkpoints = new InMemoryCheckpointStore();
    const compiled = compileWorkflow(BASIC_WORKFLOW_V2, createBasicV2Registry());
    const execRes = await executeWorkflow(
      compiled,
      {
        draft,
        snapshot,
        commanderPolicy: COMMANDER_POLICY,
        evaluatedAt: EVALUATED_AT,
        extractorVersion: EXTRACTOR_VERSION,
        intrinsicCapabilities,
        semanticDependenciesBySource: depsBySource,
        manaModel: "producer-aware",
        manaPolicyVersion: "mana-v2@2.1.0",
        cardScores,
      },
      {
        clock: new FrozenClock(EVALUATED_AT),
        checkpoints,
        runs: new InMemoryRunStore(),
        dependencyVersions: { cardData: version, commanderPolicy: COMMANDER_POLICY.version },
      },
    );

    const basic = basicAnalysisHandoffV7Schema.parse(execRes.values.basicHandoff);
    const basicHash = wfHash(basic);
    writeJsonAtomic(path.join(attemptDir, "m1-basic-handoff.json"), basic);
    writeJsonAtomic(path.join(attemptDir, "m1-execution-evidence.json"), {
      schemaVersion: "Module1ExecutionEvidence@1",
      sampleId,
      attempt,
      workflowId: BASIC_WORKFLOW_V2.workflowId,
      workflowVersion: BASIC_WORKFLOW_V2.version,
      runId: execRes.runId,
      snapshotHash: basic.snapshot.contentHash,
      basicHandoffHash: basicHash,
      executionOrder: Object.keys(execRes.nodeResults),
      nodeHashes: Object.fromEntries(
        Object.entries(execRes.nodeResults).map(([id, r]) => [id, { version: r.nodeVersion, inputHash: r.inputHash, outputHash: r.outputHash }]),
      ),
    });

    // Export S-24@4.3.0 short-ref draft request packet (zero card scores!)
    const { draftInput, refMap, draftPrompt, outputSchemaHint } = projectInitialPlanDraftInputV2(basic);
    const s24ReqBody = {
      schemaVersion: "S24DevDraftRequestPacket@1",
      nodeId: "S-24",
      nodeVersion: S24_INITIAL_PLAN_V2_VERSION,
      sampleId,
      attempt,
      prompt: draftPrompt,
      outputSchemaHint,
      input: draftInput,
    };
    const s24RequestHash = wfHash(s24ReqBody);
    writeCompactS24RequestAtomic(path.join(attemptDir, "m2-s24-request.json"), {
      ...s24ReqBody,
      requestHash: s24RequestHash,
    });
    writeJsonAtomic(path.join(attemptDir, "m2-s24-refmap.json"), refMap);

    // Run D-13@2.2.0 and export S-23@4.1.0 request packet if non-empty
    const d13 = retrieveComboCandidatesV3(basic.snapshot, basic.cardFacts, spellbookSource);
    let s23RequestHash: string | null = null;
    if (d13.candidates.length > 0) {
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
        attempt,
        deckName: basic.snapshot.name,
        commanders: basic.snapshot.commanders.map(({ oracleId, name }) => ({ oracleId, name })),
        candidates: d13.candidates,
        participatingCards: cardFactsSubset,
      };
      s23RequestHash = wfHash(s23ReqBody);
      writeJsonAtomic(path.join(attemptDir, "m2-s23-request.json"), {
        ...s23ReqBody,
        requestHash: s23RequestHash,
        outputFormatNote: S23_OUTPUT_FORMAT_NOTE,
        outputSchemaHint: S23_OUTPUT_SCHEMA_HINT,
      });
    }

    console.log(JSON.stringify({
      action: "run-m1",
      sampleId,
      attempt,
      snapshotHash: basic.snapshot.contentHash,
      basicHandoffHash: basicHash,
      roleTotals: basic.capabilityFeatures.roleTotals,
      manaQuantities: basic.manaAnalysis.quantities,
      s24RequestHash,
      d13CandidateCount: d13.candidates.length,
      d13ExcludedTemplates: d13.excludedTemplates.length,
      s23RequestHash,
    }, null, 2));
  } catch (err) {
    writeJsonAtomic(path.join(attemptDir, "m1.failure.json"), {
      schemaVersion: "ModuleRunFailure@1",
      stage: "M1",
      sampleId,
      attempt,
      failedAt: new Date().toISOString(),
      message: err instanceof Error ? err.message : String(err),
    });
    throw err;
  } finally {
    semRepo.close();
    scoreRepo.close();
    db.close();
  }
}

function runValidateNodeResponse(kind: string, requestPath: string, responsePath: string) {
  const reqObj = JSON.parse(fs.readFileSync(path.resolve(requestPath), "utf8")) as Record<string, unknown>;
  const respObj = JSON.parse(fs.readFileSync(path.resolve(responsePath), "utf8")) as unknown;
  if (kind === "s24") {
    const pkg = parseS24DevPackage(responsePath, path.dirname(path.resolve(requestPath)));
    if (pkg.requestHash !== reqObj.requestHash) {
      throw new Error(`S-24 requestHash mismatch: expected ${String(reqObj.requestHash)}, got ${pkg.requestHash}.`);
    }
    const siblingBasicPath = path.join(path.dirname(path.resolve(requestPath)), "m1-basic-handoff.json");
    if (fs.existsSync(siblingBasicPath)) {
      const basic = basicAnalysisHandoffV7Schema.parse(JSON.parse(fs.readFileSync(siblingBasicPath, "utf8")));
      assembleInitialPlanV2(basic, pkg.response);
    }
    console.log(JSON.stringify({ status: "valid", kind: "s24", phases: pkg.response.phases.length, paths: pkg.response.paths.length }, null, 2));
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
        throw new Error(`S-23 M2-HANDOFF invariant failed for ${valued.candidateId}: verdict='supported' requires gaps=[] and no blockingGaps (got gaps=${valued.gaps.length}, gapSeverity=${valued.gapSeverity}). Use verdict='unresolved' for candidates with genuine non-empty gaps.`);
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
    const pkg =
      respObj !== null && typeof respObj === "object" && (respObj as Record<string, unknown>).schemaVersion === "A31ReviewDraftPackageV1@1"
        ? bindA31ReviewDraftToPackageV2(pkt, respObj)
        : onlineReviewPackageV2Schema.parse(respObj);
    const validOracleIds = new Set(
      ((reqObj.cardOracleReference as Array<{ oracleId: string }>) ?? []).map((c) => c.oracleId),
    );
    if (pkg.response.requestPacketHash !== pkt.requestPacketHash) {
      throw new Error(`A-31 requestPacketHash mismatch: expected ${pkt.requestPacketHash}, got ${pkg.response.requestPacketHash}.`);
    }
    if (pkg.response.catalogHash !== pkt.catalog.catalogHash) {
      throw new Error(`A-31 catalogHash mismatch: expected ${pkt.catalog.catalogHash}, got ${pkg.response.catalogHash}.`);
    }
    const itemById = new Map(pkt.catalog.items.map((i) => [i.itemId, i]));
    const validPlanPathIds = new Set(
      pkt.catalog.items.filter((i) => i.kind === "plan-path" && i.sourceId).map((i) => i.sourceId as string),
    );
    const validPlanPhaseIds = new Set(
      pkt.catalog.items.filter((i) => i.kind === "plan-phase" && i.sourceId).map((i) => i.sourceId as string),
    );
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
      if (fulfilled.size !== d.fulfilledObligations.length) {
        throw new Error(`A-31 duplicate fulfilledObligations for ${d.itemId}.`);
      }
      const missingObs = item.requiredObligations.filter((o) => !fulfilled.has(o));
      if (missingObs.length > 0) {
        throw new Error(`A-31 missing requiredObligations for ${d.itemId}: ${missingObs.join(", ")}.`);
      }
      if ((item.priorVerdict === "rejected" || item.priorVerdict === "unresolved") && d.verdict === "accepted") {
        throw new Error(`A-31 negative-to-positive promotion forbidden for ${d.itemId} (priorVerdict=${item.priorVerdict}).`);
      }
      if (new Set(d.evidenceOracleIds).size !== d.evidenceOracleIds.length) {
        throw new Error(`A-31 duplicate evidenceOracleIds for ${d.itemId}.`);
      }
      if (validOracleIds.size > 0) {
        for (const oid of d.evidenceOracleIds) {
          if (!validOracleIds.has(oid)) throw new Error(`A-31 decision ${d.itemId} references foreign oracleId: ${oid}.`);
        }
      }
      if (new Set(d.dependencyBlockers).size !== d.dependencyBlockers.length) {
        throw new Error(`A-31 duplicate dependencyBlockers for ${d.itemId}.`);
      }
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
        throw new Error(`A-31 planRevision targets unknown plan path claimId: ${rev.claimId}. Valid plan-path claimIds (item.sourceId, NOT item.itemId or plan-phase): ${[...validPlanPathIds].join(", ")}.`);
      }
      if (seenRevisionClaims.has(rev.claimId)) {
        throw new Error(`A-31 duplicate planRevision for claimId: ${rev.claimId}.`);
      }
      seenRevisionClaims.add(rev.claimId);
      if (new Set(rev.evidenceOracleIds).size !== rev.evidenceOracleIds.length) {
        throw new Error(`A-31 duplicate evidenceOracleIds in planRevision ${rev.claimId}.`);
      }
      if (validOracleIds.size > 0) {
        for (const oid of rev.evidenceOracleIds) {
          if (!validOracleIds.has(oid)) throw new Error(`A-31 planRevision ${rev.claimId} references foreign oracleId: ${oid}.`);
        }
      }
    }
    const seenPhaseRevisionClaims = new Set<string>();
    for (const pRev of pkg.response.phaseRevisions ?? []) {
      if (validPlanPhaseIds.size > 0 && !validPlanPhaseIds.has(pRev.claimId)) {
        throw new Error(`A-31 phaseRevision targets unknown plan phase claimId: ${pRev.claimId}. Valid plan-phase claimIds: ${[...validPlanPhaseIds].join(", ")}.`);
      }
      if (seenPhaseRevisionClaims.has(pRev.claimId)) {
        throw new Error(`A-31 duplicate phaseRevision for claimId: ${pRev.claimId}.`);
      }
      seenPhaseRevisionClaims.add(pRev.claimId);
      if (new Set(pRev.evidenceOracleIds).size !== pRev.evidenceOracleIds.length) {
        throw new Error(`A-31 duplicate evidenceOracleIds in phaseRevision ${pRev.claimId}.`);
      }
      if (validOracleIds.size > 0) {
        for (const oid of pRev.evidenceOracleIds) {
          if (!validOracleIds.has(oid)) throw new Error(`A-31 phaseRevision ${pRev.claimId} references foreign oracleId: ${oid}.`);
        }
      }
    }
    for (const note of pkg.response.crossBranchNotes) {
      if (new Set(note.affectedItemIds).size !== note.affectedItemIds.length) {
        throw new Error(`A-31 duplicate affectedItemIds in crossBranchNote ${note.topic}.`);
      }
      for (const itemId of note.affectedItemIds) {
        if (!itemById.has(itemId)) {
          throw new Error(`A-31 crossBranchNote ${note.topic} references unknown itemId: ${itemId}.`);
        }
      }
    }
    console.log(JSON.stringify({ status: "valid", kind: "a31", decisions: pkg.response.decisions.length, planRevisions: pkg.response.planRevisions.length, crossBranchNotes: pkg.response.crossBranchNotes.length }, null, 2));
    return;
  }
  throw new Error(`Unknown validate-node-response --kind "${kind}". Expected s24|s23|a31.`);
}

async function runModule2(workspaceAbs: string, sampleId: string, attempt: number, s24Path: string, s23Path?: string) {
  const attemptDir = path.join(workspaceAbs, "samples", sampleId, `attempt-${attempt}`);
  try {
    const basic: BasicAnalysisHandoffV7 = basicAnalysisHandoffV7Schema.parse(
      JSON.parse(fs.readFileSync(path.join(attemptDir, "m1-basic-handoff.json"), "utf8")),
    );
    const spellbookSource = externalComboProcedureSnapshotSchema.parse(
      JSON.parse(fs.readFileSync(path.join(workspaceAbs, "samples", sampleId, "spellbook-snapshot.json"), "utf8")),
    );
    const s24ReqRaw = JSON.parse(fs.readFileSync(path.join(attemptDir, "m2-s24-request.json"), "utf8")) as Record<string, unknown>;
    const s24Pkg = parseS24DevPackage(s24Path, path.dirname(path.resolve(s24Path)));
    let s24ReusedFrom: string | null = null;
    if (s24Pkg.requestHash !== s24ReqRaw.requestHash) {
      const siblingReqPath = path.join(path.dirname(path.resolve(s24Path)), "m2-s24-request.json");
      if (!fs.existsSync(siblingReqPath)) {
        throw new Error(`S-24 requestHash mismatch: expected ${s24ReqRaw.requestHash}, got ${s24Pkg.requestHash}.`);
      }
      const origReq = JSON.parse(fs.readFileSync(siblingReqPath, "utf8")) as Record<string, unknown>;
      const stripMeta = (r: Record<string, unknown>) => ({ nodeId: r.nodeId, nodeVersion: r.nodeVersion, prompt: r.prompt, input: r.input });
      if (origReq.requestHash !== s24Pkg.requestHash || wfHash(stripMeta(origReq)) !== wfHash(stripMeta(s24ReqRaw))) {
        throw new Error(`S-24 requestHash/content mismatch: expected ${s24ReqRaw.requestHash}, got ${s24Pkg.requestHash}.`);
      }
      s24ReusedFrom = path.relative(workspaceAbs, path.resolve(s24Path)).replaceAll("\\", "/");
    }

    let s23Assessments: ComboAssessmentV2Input[] | undefined;
    let s23PkgInfo: Record<string, unknown> | null = null;
    if (s23Path) {
      const s23ReqRaw = JSON.parse(fs.readFileSync(path.join(attemptDir, "m2-s23-request.json"), "utf8")) as Record<string, unknown>;
      const s23Pkg = s23ResponseEnvelopeSchema.parse(JSON.parse(fs.readFileSync(path.resolve(s23Path), "utf8")));
      let s23ReusedFrom: string | null = null;
      if (s23Pkg.requestHash !== s23ReqRaw.requestHash) {
        const siblingReqPath = path.join(path.dirname(path.resolve(s23Path)), "m2-s23-request.json");
        if (!fs.existsSync(siblingReqPath)) {
          throw new Error(`S-23 requestHash mismatch: expected ${s23ReqRaw.requestHash}, got ${s23Pkg.requestHash}.`);
        }
        const origReq = JSON.parse(fs.readFileSync(siblingReqPath, "utf8")) as Record<string, unknown>;
        const stripMeta = (r: Record<string, unknown>) => ({
          nodeId: r.nodeId,
          nodeVersion: r.nodeVersion,
          deckName: r.deckName,
          commanders: r.commanders,
          candidates: r.candidates,
          participatingCards: r.participatingCards,
        });
        if (origReq.requestHash !== s23Pkg.requestHash || wfHash(stripMeta(origReq)) !== wfHash(stripMeta(s23ReqRaw))) {
          throw new Error(`S-23 requestHash/content mismatch: expected ${s23ReqRaw.requestHash}, got ${s23Pkg.requestHash}.`);
        }
        s23ReusedFrom = path.relative(workspaceAbs, path.resolve(s23Path)).replaceAll("\\", "/");
      }
      s23Assessments = s23Pkg.assessments;
      s23PkgInfo = {
        executionKind: s23Pkg.executionKind,
        requestHash: s23Pkg.requestHash,
        reusedFrom: s23ReusedFrom,
        agentId: s23Pkg.agentId,
        modelLabel: s23Pkg.modelLabel,
        completedAt: s23Pkg.completedAt,
        responseHash: wfHash(s23Pkg.assessments),
      };
    }

    const registry = createAdvancedV2Registry({
      initialPlanImporter: () => s24Pkg.response,
      ...(s23Assessments ? { comboAssessments: () => s23Assessments! } : {}),
    });
    const compiled = compileWorkflow(ADVANCED_WORKFLOW_V2, registry);
    const execRes = await executeWorkflow(
      compiled,
      { basic, comboSource: spellbookSource },
      {
        clock: new FrozenClock(EVALUATED_AT),
        checkpoints: new InMemoryCheckpointStore(),
        runs: new InMemoryRunStore(),
      },
    );

    const advanced: AdvancedAnalysisHandoffV4 = advancedAnalysisHandoffV4Schema.parse(execRes.values.advancedHandoff);
    const advancedHash = wfHash(advanced);
    writeJsonAtomic(path.join(attemptDir, "m2-advanced-handoff.json"), advanced);
    writeJsonAtomic(path.join(attemptDir, "m2-execution-evidence.json"), {
      schemaVersion: "Module2ExecutionEvidence@1",
      sampleId,
      attempt,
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
        reusedFrom: s24ReusedFrom,
        agentId: s24Pkg.agentId,
        modelLabel: s24Pkg.modelLabel,
        completedAt: s24Pkg.completedAt,
        responseHash: wfHash(s24Pkg.response),
      },
      s23Provenance: s23PkgInfo,
    });

    // Export A-31@3.1.0 request packet (strictly zero numeric scores!)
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
    writeJsonAtomic(path.join(attemptDir, "m3-a31-request.json"), {
      packet: a31Packet,
      outputFormatNote: A31_DRAFT_FORMAT_NOTE,
      draftOutputSchemaHint: A31_DRAFT_OUTPUT_SCHEMA_HINT,
      cardOracleReference,
    });

    console.log(JSON.stringify({
      action: "run-m2",
      sampleId,
      attempt,
      advancedHandoffHash: advancedHash,
      planPaths: advanced.initialPlan.paths.length,
      comboCandidates: advanced.knownCombos.retrieval.candidates.length,
      comboRoutes: advanced.knownCombos.routeGroups.routes.length,
      synergyRelations: advanced.mechanisms.relations.filter((r) => r.polarity === "synergy").length,
      antiSynergyRelations: advanced.mechanisms.relations.filter((r) => r.polarity === "anti-synergy").length,
      chains: advanced.mechanisms.chains.length,
      candidateLoops: advanced.mechanisms.candidateLoops.length,
      a31RequestPacketHash: a31Packet.requestPacketHash,
      a31CatalogHash: a31Packet.catalog.catalogHash,
      a31ItemCount: a31Packet.catalog.items.length,
    }, null, 2));
  } catch (err) {
    writeJsonAtomic(path.join(attemptDir, "m2.failure.json"), {
      schemaVersion: "ModuleRunFailure@1",
      stage: "M2",
      sampleId,
      attempt,
      failedAt: new Date().toISOString(),
      message: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

async function runModule3And4(workspaceAbs: string, sampleId: string, attempt: number, a31Path: string) {
  const attemptDir = path.join(workspaceAbs, "samples", sampleId, `attempt-${attempt}`);
  try {
    const basic = basicAnalysisHandoffV7Schema.parse(
      JSON.parse(fs.readFileSync(path.join(attemptDir, "m1-basic-handoff.json"), "utf8")),
    );
    const advanced = advancedAnalysisHandoffV4Schema.parse(
      JSON.parse(fs.readFileSync(path.join(attemptDir, "m2-advanced-handoff.json"), "utf8")),
    );
    const rawA31 = JSON.parse(fs.readFileSync(path.resolve(a31Path), "utf8")) as unknown;
    const reviewPackage =
      rawA31 !== null && typeof rawA31 === "object" && (rawA31 as Record<string, unknown>).schemaVersion === "A31ReviewDraftPackageV1@1"
        ? bindA31ReviewDraftToPackageV2(buildA31ReviewRequestPacket(basic, advanced), rawA31)
        : onlineReviewPackageV2Schema.parse(rawA31);

    const m3 = await runCurrentReviewEvaluationWorkflow({
      basic,
      advanced,
      reviewPackage,
      playerIntent: null,
    });
    const m4 = await runCurrentReportAndAssistantPackageWorkflow({
      basic,
      advanced,
      reviewHandoff: m3.handoff,
    });

    // Explicit privacy & unlock guard verification
    assertPlayerSafeProjection(JSON.parse(JSON.stringify(m3.handoff.publicSummary)));
    assertPlayerSafeProjection(JSON.parse(JSON.stringify(m4.handoff.report)));
    assertPlayerSafeProjection(JSON.parse(JSON.stringify(m4.handoff.assistantPack)));
    assertMarkdownPrivacySafe(m4.handoff.reportMarkdown);

    const reportJsonStr = JSON.stringify(m4.handoff.report, null, 2);
    const packJsonStr = JSON.stringify(m4.handoff.assistantPack, null, 2);
    const leakedInReport = [...FORBIDDEN_PUBLIC_SUMMARY_KEYS].filter((k) => reportJsonStr.includes(`"${k}"`));
    const leakedInPack = [...FORBIDDEN_PUBLIC_SUMMARY_KEYS].filter((k) => packJsonStr.includes(`"${k}"`));
    const leakedInMd = [...FORBIDDEN_PUBLIC_SUMMARY_KEYS].filter((k) => m4.handoff.reportMarkdown.includes(k));
    if (leakedInReport.length || leakedInPack.length || leakedInMd.length || m4.handoff.privacyVerifiedZeroLeaks !== true) {
      throw new Error(`Privacy verification failed: report=${leakedInReport}, pack=${leakedInPack}, md=${leakedInMd}`);
    }

    const unlockSame = verifyAssistantPackUnlock(m4.handoff.assistantPack, basic.snapshot.contentHash);
    const unlockStale = verifyAssistantPackUnlock(m4.handoff.assistantPack, "0".repeat(64));
    if (!unlockSame.unlocked || unlockStale.unlocked) {
      throw new Error("Assistant unlock guard verification failed.");
    }

    // PowerScaleSpec@1 Bracket 1 check (no playerIntent -> recommendedBracket must be >= 2)
    if (m3.handoff.publicSummary.bracketAssessment.recommendedBracket < 2) {
      throw new Error("PowerScaleSpec@1 violation: recommendedBracket < 2 without explicit exhibition playerIntent.");
    }

    writeJsonAtomic(path.join(attemptDir, "m3-review-handoff.json"), m3.handoff);
    writeJsonAtomic(path.join(attemptDir, "m4-handoff.json"), m4.handoff);
    fs.writeFileSync(path.join(attemptDir, "report.json"), `${reportJsonStr}\n`, "utf8");
    fs.writeFileSync(path.join(attemptDir, "report.md"), m4.handoff.reportMarkdown, "utf8");
    fs.writeFileSync(path.join(attemptDir, "assistant-pack.json"), `${packJsonStr}\n`, "utf8");

    const privacyVerification = {
      schemaVersion: "PrivacyVerificationCredential@1",
      sampleId,
      attempt,
      verifiedAt: new Date().toISOString(),
      privacyVerifiedZeroLeaks: m4.handoff.privacyVerifiedZeroLeaks,
      checkedForbiddenKeysCount: FORBIDDEN_PUBLIC_SUMMARY_KEYS.size,
      leakedInReportJson: leakedInReport,
      leakedInAssistantPackJson: leakedInPack,
      leakedInReportMarkdown: leakedInMd,
      unlockCheckSameSnapshot: unlockSame.unlocked,
      unlockCheckStaleSnapshot: unlockStale.unlocked,
      reportHash: m4.handoff.reportHash,
      assistantPackHash: m4.handoff.assistantPackHash,
      reportMdSha256: sha256Text(m4.handoff.reportMarkdown),
    };
    writeJsonAtomic(path.join(attemptDir, "privacy-verification.json"), privacyVerification);

    const runSummary = {
      sampleId,
      attempt,
      deckName: m4.handoff.report.deckOverview.deckName,
      commanders: m4.handoff.report.deckOverview.commanders.map((c) => c.name),
      m3ExecutionOrder: m3.executionOrder,
      m4ExecutionOrder: m4.executionOrder,
      privacyVerifiedZeroLeaks: m4.handoff.privacyVerifiedZeroLeaks,
      power: m4.handoff.report.assessments.power,
      bracket: {
        floorBracket: m4.handoff.report.assessments.bracket.floorBracket,
        recommendedBracket: m4.handoff.report.assessments.bracket.recommendedBracket,
        gameChangerCount: m4.handoff.report.assessments.bracket.gameChangerCount,
        activeTwoCardComboCount: m4.handoff.report.assessments.bracket.activeTwoCardComboCount,
        hits: m4.handoff.report.assessments.bracket.hits.map((h) => `${h.rule}(B${h.minimumBracket})`),
      },
      confidence: {
        level: m4.handoff.report.assessments.confidence.level,
        score: m4.handoff.report.assessments.confidence.score,
        limitations: m4.handoff.report.assessments.confidence.limitations,
      },
      planSpeedTier: m3.handoff.internal.jointFeasibility.planSpeedTier,
      acceptedPaths: m3.handoff.internal.finalLedger.finalPlan.acceptedPathCount,
      confirmedCombos: m4.handoff.report.mechanismsAndCombos.confirmedCombos.length,
      excludedCombos: m4.handoff.report.mechanismsAndCombos.infeasibleOrExcludedCombos.length,
      diagnosticsCount: m4.handoff.report.diagnostics.length,
      diagnostics: m4.handoff.report.diagnostics.map((d) => `[${d.severity}] ${d.category}: ${d.title}`),
      archetype: m4.handoff.report.archetypeProfile,
      reportHash: m4.handoff.reportHash,
      assistantPackHash: m4.handoff.assistantPackHash,
    };
    writeJsonAtomic(path.join(attemptDir, "run-summary.json"), runSummary);
    console.log(JSON.stringify(runSummary, null, 2));
  } catch (err) {
    writeJsonAtomic(path.join(attemptDir, "m3-m4.failure.json"), {
      schemaVersion: "ModuleRunFailure@1",
      stage: "M3-M4",
      sampleId,
      attempt,
      failedAt: new Date().toISOString(),
      message: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

function runUnblind(workspaceAbs: string, sampleId: string, attempt: number) {
  const attemptDir = path.join(workspaceAbs, "samples", sampleId, `attempt-${attempt}`);
  const reportPath = path.join(attemptDir, "report.json");
  const independentReviewPath = path.join(attemptDir, "independent-review.md");
  const legacyBlindReviewPath = path.join(attemptDir, "blind-review.md");
  const reviewPath = fs.existsSync(independentReviewPath) ? independentReviewPath : legacyBlindReviewPath;
  if (!fs.existsSync(reportPath)) {
    throw new Error(`BLINDNESS GUARD: Cannot unblind ${sampleId} before frozen report exists at ${reportPath}.`);
  }
  if (!fs.existsSync(reviewPath) || fs.readFileSync(reviewPath, "utf8").trim().length < 50) {
    throw new Error(`BLINDNESS GUARD: Cannot unblind ${sampleId} before independent review is persisted at ${independentReviewPath}.`);
  }

  const manifestPath = path.join(REPO_ROOT, HARD_10_ROOT, "manifest.json");
  const readmePath = path.join(REPO_ROOT, HARD_10_ROOT, "README.txt");

  let manifestEntry: unknown = null;
  if (fs.existsSync(manifestPath)) {
    const rawManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as unknown;
    const findEntry = (node: unknown): unknown => {
      if (Array.isArray(node)) {
        for (const item of node) {
          if (item && typeof item === "object") {
            const rec = item as Record<string, unknown>;
            if (rec.sampleId === sampleId || rec.id === sampleId || rec.deckId === sampleId || rec.code === sampleId) {
              return rec;
            }
          }
        }
      } else if (node && typeof node === "object") {
        const rec = node as Record<string, unknown>;
        if (Object.hasOwn(rec, sampleId)) return rec[sampleId];
        for (const v of Object.values(rec)) {
          const found = findEntry(v);
          if (found) return found;
        }
      }
      return null;
    };
    manifestEntry = findEntry(rawManifest);
  }

  const readmeLines: string[] = [];
  if (fs.existsSync(readmePath)) {
    const lines = fs.readFileSync(readmePath, "utf8").split(/\r?\n/);
    const rx = new RegExp(`\\b${sampleId}\\b`, "i");
    for (let i = 0; i < lines.length; i += 1) {
      if (rx.test(lines[i])) {
        const start = Math.max(0, i);
        let end = i + 1;
        while (end < lines.length && !/\bCS\d{3}\b/i.test(lines[end]) && lines[end].trim() !== "") {
          end += 1;
        }
        readmeLines.push(...lines.slice(start, end));
      }
    }
  }

  const unblinded = {
    schemaVersion: "TargetedSampleUnblind@1",
    sampleId,
    attempt,
    unblindedAt: new Date().toISOString(),
    frozenReportSha256: sha256Text(fs.readFileSync(reportPath, "utf8")),
    blindReviewSha256: sha256Text(fs.readFileSync(reviewPath, "utf8")),
    manifestEntry,
    readmeExcerpts: readmeLines,
  };
  writeJsonAtomic(path.join(attemptDir, "unblinded-reference.json"), unblinded);
  console.log(JSON.stringify(unblinded, null, 2));
}

async function main() {
  const { command, opts, flags } = parseCliArgs(process.argv.slice(2));
  const workspaceRel = opts.get("--workspace") ?? DEFAULT_WORKSPACE_REL;
  const workspaceAbs = path.resolve(REPO_ROOT, workspaceRel);
  const samples = (opts.get("--samples")?.split(",").map((s) => s.trim()).filter(Boolean)) ?? [...DEFAULT_SAMPLES];

  switch (command) {
    case "precheck":
      await runPrecheck(workspaceAbs, samples, flags.has("--fetch-spellbook"));
      return;
    case "plan-semantics":
      runPlanSemantics(workspaceAbs, samples);
      return;
    case "init-workspace":
      runInitWorkspace(workspaceAbs, !flags.has("--no-baseline"));
      return;
    case "prepare-semantics":
      runPrepareSemantics(
        workspaceAbs,
        requireOpt(opts, "--sample"),
        Number(opts.get("--attempt") ?? "1"),
        Number(opts.get("--shard-size") ?? "24"),
      );
      return;
    case "prepare-repair-shards":
      runPrepareRepairShards(
        workspaceAbs,
        requireOpt(opts, "--sample"),
        Number(opts.get("--attempt") ?? "1"),
        Number(opts.get("--shard-size") ?? "24"),
      );
      return;
    case "compile-and-emit-s20":
      await runCompileAndEmitS20(
        workspaceAbs,
        requireOpt(opts, "--request"),
        requireOpt(opts, "--agent-id"),
        requireOpt(opts, "--agent-task-id"),
      );
      return;
    case "import-s20-shard":
      await runImportS20Shard(workspaceAbs, requireOpt(opts, "--manifest"));
      return;
    case "bind-a30-batch":
      runBindA30Batch(
        workspaceAbs,
        requireOpt(opts, "--request"),
        requireOpt(opts, "--response"),
        requireOpt(opts, "--agent-id"),
        requireOpt(opts, "--agent-task-id"),
      );
      return;
    case "export-a30-retry":
      runExportA30Retry(
        workspaceAbs,
        requireOpt(opts, "--s20-manifest"),
        Number(opts.get("--attempt") ?? "2"),
      );
      return;
    case "import-a30-shard":
      await runImportA30Shard(workspaceAbs, requireOpt(opts, "--manifest"));
      return;
    case "build-deck-snapshot":
      runBuildDeckSnapshot(workspaceAbs, requireOpt(opts, "--sample"), Number(opts.get("--attempt") ?? "1"));
      return;
    case "bind-existing-snapshot":
      runBindExistingSnapshot(
        workspaceAbs,
        requireOpt(opts, "--sample"),
        Number(opts.get("--attempt") ?? "1"),
        requireOpt(opts, "--manifest"),
      );
      return;
    case "run-m1":
      await runModule1(workspaceAbs, requireOpt(opts, "--sample"), Number(opts.get("--attempt") ?? "1"));
      return;
    case "validate-node-response":
      runValidateNodeResponse(
        requireOpt(opts, "--kind"),
        requireOpt(opts, "--request"),
        requireOpt(opts, "--response"),
      );
      return;
    case "run-m2":
      await runModule2(
        workspaceAbs,
        requireOpt(opts, "--sample"),
        Number(opts.get("--attempt") ?? "1"),
        requireOpt(opts, "--s24"),
        opts.get("--s23"),
      );
      return;
    case "run-m3-m4":
      await runModule3And4(
        workspaceAbs,
        requireOpt(opts, "--sample"),
        Number(opts.get("--attempt") ?? "1"),
        requireOpt(opts, "--a31"),
      );
      return;
    case "unblind":
      runUnblind(workspaceAbs, requireOpt(opts, "--sample"), Number(opts.get("--attempt") ?? "1"));
      return;
    default:
      throw new Error(
        `Unknown command "${command ?? ""}". Supported: precheck, plan-semantics, init-workspace, prepare-semantics, compile-and-emit-s20, import-s20-shard, bind-a30-batch, import-a30-shard, build-deck-snapshot, run-m1, run-m2, run-m3-m4, unblind`,
      );
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack ?? err.message : String(err));
  process.exit(1);
});
