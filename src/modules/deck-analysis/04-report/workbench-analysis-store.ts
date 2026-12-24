import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { z } from "zod";
import { assertPlayerSafeProjection } from "../03-review-and-evaluation/handoff";
import {
  deckVersionDiffV2Schema,
  module4HandoffSchema,
  type DeckVersionDiffV2,
  type Module4Handoff,
} from "./contracts";

export const workbenchAnalysisStatusSchema = z.enum(["queued", "running", "complete", "failed"]);
export type WorkbenchAnalysisStatus = z.infer<typeof workbenchAnalysisStatusSchema>;

export const workbenchAnalysisStageSchema = z.enum([
  "queued",
  "resolving",
  "basic",
  "advanced",
  "review",
  "report",
  "complete",
  "failed",
]);
export type WorkbenchAnalysisStage = z.infer<typeof workbenchAnalysisStageSchema>;

export const workbenchAnalysisExecutionKindSchema = z.enum([
  "provider-api",
  "synthetic-fixture",
]);
export type WorkbenchAnalysisExecutionKind = z.infer<typeof workbenchAnalysisExecutionKindSchema>;

export type WorkbenchAnalysisRunRecord = {
  runId: string;
  analysisDeckKey: string;
  snapshotHash: string | null;
  cardDataVersion: string;
  commanderPolicyVersion: string;
  bracketPolicyVersion: string;
  status: WorkbenchAnalysisStatus;
  stage: WorkbenchAnalysisStage;
  deckName: string;
  parentRunId: string | null;
  executionKind: WorkbenchAnalysisExecutionKind;
  handoff: Module4Handoff | null;
  versionDiff: DeckVersionDiffV2 | null;
  errorCode: string | null;
  errorMessage: string | null;
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
};

type WorkbenchRunRow = {
  run_id: string;
  analysis_deck_key: string;
  snapshot_hash: string | null;
  card_data_version: string;
  commander_policy_version: string;
  bracket_policy_version: string;
  status: string;
  stage: string;
  deck_name: string;
  parent_run_id: string | null;
  execution_kind: string;
  handoff_json: string | null;
  version_diff_json: string | null;
  error_code: string | null;
  error_message: string | null;
  started_at: string;
  updated_at: string;
  finished_at: string | null;
};

export type PlayerSafeWorkbenchRunView = {
  runId: string;
  analysisDeckKey: string;
  snapshotHash: string | null;
  cardDataVersion: string;
  commanderPolicyVersion: string;
  bracketPolicyVersion: string;
  status: WorkbenchAnalysisStatus;
  stage: WorkbenchAnalysisStage;
  deckName: string;
  parentRunId: string | null;
  executionKind: WorkbenchAnalysisExecutionKind;
  report: Module4Handoff["report"] | null;
  assistantUnlocked: boolean;
  assistantPackHash: string | null;
  versionDiff: DeckVersionDiffV2 | null;
  errorCode: string | null;
  errorMessage: string | null;
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
};

export function toPlayerSafeWorkbenchRunView(
  record: WorkbenchAnalysisRunRecord,
): PlayerSafeWorkbenchRunView {
  const isComplete = record.status === "complete" && record.handoff !== null;
  return {
    runId: record.runId,
    analysisDeckKey: record.analysisDeckKey,
    snapshotHash: record.snapshotHash,
    cardDataVersion: record.cardDataVersion,
    commanderPolicyVersion: record.commanderPolicyVersion,
    bracketPolicyVersion: record.bracketPolicyVersion,
    status: record.status,
    stage: record.stage,
    deckName: record.deckName,
    parentRunId: record.parentRunId,
    executionKind: record.executionKind,
    report: isComplete ? record.handoff!.report : null,
    assistantUnlocked: isComplete && record.handoff!.privacyVerifiedZeroLeaks === true,
    assistantPackHash: isComplete ? record.handoff!.assistantPackHash : null,
    versionDiff: isComplete ? record.versionDiff : null,
    errorCode: record.errorCode,
    errorMessage: record.errorMessage,
    startedAt: record.startedAt,
    updatedAt: record.updatedAt,
    finishedAt: record.finishedAt,
  };
}

export class WorkbenchAnalysisStore {
  readonly #database: Database.Database;

  constructor(databasePath: string = defaultWorkbenchRunsDbPath()) {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    this.#database = new Database(databasePath);
    this.#database.pragma("journal_mode = WAL");
    this.#database.pragma("busy_timeout = 5000");
    this.#database.exec(`
      CREATE TABLE IF NOT EXISTS workbench_analysis_runs (
        run_id TEXT PRIMARY KEY,
        analysis_deck_key TEXT NOT NULL,
        snapshot_hash TEXT,
        card_data_version TEXT NOT NULL,
        commander_policy_version TEXT NOT NULL,
        bracket_policy_version TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'complete', 'failed')),
        stage TEXT NOT NULL CHECK (stage IN ('queued', 'resolving', 'basic', 'advanced', 'review', 'report', 'complete', 'failed')),
        deck_name TEXT NOT NULL,
        parent_run_id TEXT,
        execution_kind TEXT NOT NULL CHECK (execution_kind IN ('provider-api', 'synthetic-fixture')),
        handoff_json TEXT,
        version_diff_json TEXT,
        error_code TEXT,
        error_message TEXT,
        started_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        finished_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_workbench_runs_key_status
        ON workbench_analysis_runs(analysis_deck_key, status, finished_at DESC);
      CREATE INDEX IF NOT EXISTS idx_workbench_runs_started
        ON workbench_analysis_runs(started_at DESC);
    `);
  }

  #hydrate(row: WorkbenchRunRow | undefined): WorkbenchAnalysisRunRecord | null {
    if (!row) return null;
    const status = workbenchAnalysisStatusSchema.parse(row.status);
    const handoff =
      status === "complete" && row.handoff_json
        ? module4HandoffSchema.parse(JSON.parse(row.handoff_json))
        : null;
    const versionDiff =
      status === "complete" && row.version_diff_json
        ? deckVersionDiffV2Schema.parse(JSON.parse(row.version_diff_json))
        : null;
    return {
      runId: row.run_id,
      analysisDeckKey: row.analysis_deck_key,
      snapshotHash: row.snapshot_hash,
      cardDataVersion: row.card_data_version,
      commanderPolicyVersion: row.commander_policy_version,
      bracketPolicyVersion: row.bracket_policy_version,
      status,
      stage: workbenchAnalysisStageSchema.parse(row.stage),
      deckName: row.deck_name,
      parentRunId: row.parent_run_id,
      executionKind: workbenchAnalysisExecutionKindSchema.parse(row.execution_kind),
      handoff,
      versionDiff,
      errorCode: row.error_code,
      errorMessage: row.error_message,
      startedAt: row.started_at,
      updatedAt: row.updated_at,
      finishedAt: row.finished_at,
    };
  }

  createRun(input: {
    runId: string;
    analysisDeckKey: string;
    cardDataVersion: string;
    commanderPolicyVersion: string;
    bracketPolicyVersion: string;
    deckName: string;
    parentRunId?: string | null;
    executionKind: WorkbenchAnalysisExecutionKind;
    startedAt?: string;
  }): WorkbenchAnalysisRunRecord {
    const now = input.startedAt ?? new Date().toISOString();
    this.#database
      .prepare(
        `INSERT INTO workbench_analysis_runs (
          run_id, analysis_deck_key, snapshot_hash, card_data_version,
          commander_policy_version, bracket_policy_version, status, stage,
          deck_name, parent_run_id, execution_kind, handoff_json, version_diff_json,
          error_code, error_message, started_at, updated_at, finished_at
        ) VALUES (?, ?, NULL, ?, ?, ?, 'queued', 'queued', ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?, NULL)`,
      )
      .run(
        input.runId,
        input.analysisDeckKey,
        input.cardDataVersion,
        input.commanderPolicyVersion,
        input.bracketPolicyVersion,
        input.deckName,
        input.parentRunId ?? null,
        input.executionKind,
        now,
        now,
      );
    return this.getByRunId(input.runId)!;
  }

  updateStage(runId: string, stage: Exclude<WorkbenchAnalysisStage, "complete" | "failed">): void {
    const now = new Date().toISOString();
    const status: WorkbenchAnalysisStatus = stage === "queued" ? "queued" : "running";
    this.#database
      .prepare(
        `UPDATE workbench_analysis_runs
         SET status = ?, stage = ?, updated_at = ?
         WHERE run_id = ? AND status IN ('queued', 'running')`,
      )
      .run(status, stage, now, runId);
  }

  touchHeartbeat(runId: string): void {
    const now = new Date().toISOString();
    this.#database
      .prepare(
        `UPDATE workbench_analysis_runs
         SET updated_at = ?
         WHERE run_id = ? AND status IN ('queued', 'running')`,
      )
      .run(now, runId);
  }

  completeRun(
    runId: string,
    input: {
      snapshotHash: string;
      handoff: Module4Handoff;
      versionDiff?: DeckVersionDiffV2 | null;
      finishedAt?: string;
    },
  ): WorkbenchAnalysisRunRecord {
    const parsedHandoff = module4HandoffSchema.parse(input.handoff);
    if (!parsedHandoff.privacyVerifiedZeroLeaks) {
      throw new Error("Refusing to persist Module4Handoff without privacyVerifiedZeroLeaks.");
    }
    assertPlayerSafeProjection(JSON.parse(JSON.stringify(parsedHandoff.report)));
    assertPlayerSafeProjection(JSON.parse(JSON.stringify(parsedHandoff.assistantPack)));
    const parsedDiff = input.versionDiff ? deckVersionDiffV2Schema.parse(input.versionDiff) : null;
    const finishedAt = input.finishedAt ?? new Date().toISOString();
    const res = this.#database
      .prepare(
        `UPDATE workbench_analysis_runs
         SET status = 'complete', stage = 'complete', snapshot_hash = ?,
             handoff_json = ?, version_diff_json = ?, error_code = NULL,
             error_message = NULL, updated_at = ?, finished_at = ?
         WHERE run_id = ?`,
      )
      .run(
        input.snapshotHash,
        JSON.stringify(parsedHandoff),
        parsedDiff ? JSON.stringify(parsedDiff) : null,
        finishedAt,
        finishedAt,
        runId,
      );
    if (res.changes !== 1) throw new Error(`Unknown workbench analysis run ${runId}.`);
    return this.getByRunId(runId)!;
  }

  failRun(
    runId: string,
    input: { errorCode: string; errorMessage: string; finishedAt?: string },
  ): WorkbenchAnalysisRunRecord {
    const finishedAt = input.finishedAt ?? new Date().toISOString();
    const res = this.#database
      .prepare(
        `UPDATE workbench_analysis_runs
         SET status = 'failed', stage = 'failed', handoff_json = NULL,
             version_diff_json = NULL, error_code = ?, error_message = ?,
             updated_at = ?, finished_at = ?
         WHERE run_id = ?`,
      )
      .run(input.errorCode, input.errorMessage, finishedAt, finishedAt, runId);
    if (res.changes !== 1) throw new Error(`Unknown workbench analysis run ${runId}.`);
    return this.getByRunId(runId)!;
  }

  getByRunId(runId: string): WorkbenchAnalysisRunRecord | null {
    const row = this.#database
      .prepare("SELECT * FROM workbench_analysis_runs WHERE run_id = ?")
      .get(runId) as WorkbenchRunRow | undefined;
    return this.#hydrate(row);
  }

  findCompleteByKey(analysisDeckKey: string): WorkbenchAnalysisRunRecord | null {
    const row = this.#database
      .prepare(
        `SELECT * FROM workbench_analysis_runs
         WHERE analysis_deck_key = ? AND status = 'complete' AND handoff_json IS NOT NULL
         ORDER BY finished_at DESC LIMIT 1`,
      )
      .get(analysisDeckKey) as WorkbenchRunRow | undefined;
    return this.#hydrate(row);
  }

  findActiveByKey(
    analysisDeckKey: string,
    staleAfterMs = 15 * 60 * 1000,
  ): WorkbenchAnalysisRunRecord | null {
    const row = this.#database
      .prepare(
        `SELECT * FROM workbench_analysis_runs
         WHERE analysis_deck_key = ? AND status IN ('queued', 'running')
         ORDER BY started_at DESC LIMIT 1`,
      )
      .get(analysisDeckKey) as WorkbenchRunRow | undefined;
    if (!row) return null;
    const updatedMs = Date.parse(row.updated_at);
    if (Number.isFinite(updatedMs) && Date.now() - updatedMs > staleAfterMs) {
      this.failRun(row.run_id, {
        errorCode: "ANALYSIS_RUN_STALE",
        errorMessage: "Previous analysis run timed out or was interrupted. Start a new analysis.",
      });
      return null;
    }
    return this.#hydrate(row);
  }

  close(): void {
    this.#database.close();
  }
}

export function defaultWorkbenchRunsDbPath(): string {
  return process.env.POX_WORKBENCH_ANALYSIS_DB_PATH
    ? path.resolve(process.env.POX_WORKBENCH_ANALYSIS_DB_PATH)
    : path.join(process.cwd(), "data", "workflow-runs.sqlite");
}

let sharedStore: WorkbenchAnalysisStore | null = null;
let sharedStorePath: string | null = null;

export function getWorkbenchAnalysisStore(): WorkbenchAnalysisStore {
  const targetPath = defaultWorkbenchRunsDbPath();
  if (!sharedStore || sharedStorePath !== targetPath) {
    sharedStore?.close();
    sharedStore = new WorkbenchAnalysisStore(targetPath);
    sharedStorePath = targetPath;
  }
  return sharedStore;
}
