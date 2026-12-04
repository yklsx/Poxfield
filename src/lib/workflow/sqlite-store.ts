import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import type {
  CheckpointStore,
  NodeCheckpoint,
  RunStore,
  WorkflowRunRecord,
} from "@/lib/workflow/engine";
import {
  nodeCheckpointSchema,
  workflowRunRecordSchema,
} from "@/lib/workflow/run-contracts";
import {
  semanticInvocationFailureSchema,
  semanticInvocationSuccessSchema,
  type SemanticInvocationFailure,
  type SemanticInvocationStore,
  type SemanticInvocationSuccess,
  type SemanticExecutionKind,
} from "@/lib/workflow/semantic-invocation-records";

type RunRow = {
  run_id: string;
  workflow_id: string;
  workflow_version: string;
  mode: string;
  target_node_id: string | null;
  source_kind: string;
  status: string;
  started_at: string;
  finished_at: string | null;
  failed_node_id: string | null;
  player_intent_json: string | null;
  recommendation_constraints_json: string | null;
};

type CheckpointRow = {
  run_id: string;
  sequence: number;
  result_json: string;
};

export class SqliteWorkflowStore implements RunStore, CheckpointStore, SemanticInvocationStore {
  readonly #database: Database.Database;

  constructor(databasePath: string) {
    if (!databasePath) throw new Error("Workflow run database path is required.");
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    this.#database = new Database(databasePath);
    this.#database.pragma("journal_mode = WAL");
    this.#database.pragma("foreign_keys = ON");
    this.#database.exec(`
      CREATE TABLE IF NOT EXISTS analysis_runs (
        run_id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL,
        workflow_version TEXT NOT NULL,
        mode TEXT NOT NULL CHECK (mode IN ('full', 'node-test')),
        target_node_id TEXT,
        source_kind TEXT NOT NULL CHECK (source_kind IN ('text', 'public-corpus')),
        status TEXT NOT NULL CHECK (status IN ('running', 'success', 'failed')),
        started_at TEXT NOT NULL,
        finished_at TEXT,
        failed_node_id TEXT,
        player_intent_json TEXT,
        recommendation_constraints_json TEXT
      );
      CREATE TABLE IF NOT EXISTS node_checkpoints (
        run_id TEXT NOT NULL REFERENCES analysis_runs(run_id) ON DELETE CASCADE,
        sequence INTEGER NOT NULL CHECK (sequence > 0),
        node_id TEXT NOT NULL,
        node_version TEXT NOT NULL,
        result_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (run_id, sequence)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS node_checkpoints_run_node
        ON node_checkpoints(run_id, node_id);
      CREATE TABLE IF NOT EXISTS semantic_latest_success (
        node_id TEXT NOT NULL,
        node_version TEXT NOT NULL,
        execution_kind TEXT NOT NULL CHECK (execution_kind IN ('provider-api', 'codex-agent-fixture')),
        record_json TEXT NOT NULL,
        completed_at TEXT NOT NULL,
        PRIMARY KEY (node_id, node_version, execution_kind)
      );
      CREATE TABLE IF NOT EXISTS semantic_failure_diagnostics (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        node_id TEXT NOT NULL,
        node_version TEXT NOT NULL,
        execution_kind TEXT NOT NULL DEFAULT 'provider-api'
          CHECK (execution_kind IN ('provider-api', 'codex-agent-fixture')),
        failed_at TEXT NOT NULL,
        record_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS semantic_failures_node_version_time
        ON semantic_failure_diagnostics(node_id, node_version, failed_at);
    `);
    this.#migratePlayerIntent();
    this.#migrateRecommendationConstraints();
    this.#migrateSemanticInvocationTracks();
  }

  #migratePlayerIntent(): void {
    const columns = this.#database
      .prepare("PRAGMA table_info(analysis_runs)")
      .all() as Array<{ name: string }>;
    if (!columns.some((column) => column.name === "player_intent_json")) {
      this.#database.exec("ALTER TABLE analysis_runs ADD COLUMN player_intent_json TEXT;");
    }
  }

  #migrateRecommendationConstraints(): void {
    const columns = this.#database
      .prepare("PRAGMA table_info(analysis_runs)")
      .all() as Array<{ name: string }>;
    if (!columns.some((column) => column.name === "recommendation_constraints_json")) {
      this.#database.exec("ALTER TABLE analysis_runs ADD COLUMN recommendation_constraints_json TEXT;");
    }
  }

  #migrateSemanticInvocationTracks(): void {
    const successColumns = this.#database
      .prepare("PRAGMA table_info(semantic_latest_success)")
      .all() as Array<{ name: string }>;
    if (!successColumns.some((column) => column.name === "execution_kind")) {
      this.#database.transaction(() => {
        this.#database.exec(`
          CREATE TABLE semantic_latest_success_v2 (
            node_id TEXT NOT NULL,
            node_version TEXT NOT NULL,
            execution_kind TEXT NOT NULL
              CHECK (execution_kind IN ('provider-api', 'codex-agent-fixture')),
            record_json TEXT NOT NULL,
            completed_at TEXT NOT NULL,
            PRIMARY KEY (node_id, node_version, execution_kind)
          );
          INSERT INTO semantic_latest_success_v2 (
            node_id, node_version, execution_kind, record_json, completed_at
          )
          SELECT node_id, node_version, 'provider-api', record_json, completed_at
          FROM semantic_latest_success;
          DROP TABLE semantic_latest_success;
          ALTER TABLE semantic_latest_success_v2 RENAME TO semantic_latest_success;
        `);
      })();
    }

    const failureColumns = this.#database
      .prepare("PRAGMA table_info(semantic_failure_diagnostics)")
      .all() as Array<{ name: string }>;
    if (!failureColumns.some((column) => column.name === "execution_kind")) {
      this.#database.exec(`
        ALTER TABLE semantic_failure_diagnostics
        ADD COLUMN execution_kind TEXT NOT NULL DEFAULT 'provider-api'
          CHECK (execution_kind IN ('provider-api', 'codex-agent-fixture'));
      `);
    }
    this.#database.exec(`
      CREATE INDEX IF NOT EXISTS semantic_failures_node_version_kind_time
      ON semantic_failure_diagnostics(node_id, node_version, execution_kind, failed_at);
    `);
  }

  async start(record: WorkflowRunRecord): Promise<void> {
    const parsed = workflowRunRecordSchema.parse(record);
    this.#database.prepare(`
      INSERT INTO analysis_runs (
        run_id, workflow_id, workflow_version, mode, target_node_id,
        source_kind, status, started_at, finished_at, failed_node_id,
        player_intent_json, recommendation_constraints_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      parsed.runId,
      parsed.workflowId,
      parsed.workflowVersion,
      parsed.mode,
      parsed.targetNodeId ?? null,
      parsed.sourceKind,
      parsed.status,
      parsed.startedAt,
      parsed.finishedAt ?? null,
      parsed.failedNodeId ?? null,
      parsed.playerIntent ? JSON.stringify(parsed.playerIntent) : null,
      parsed.recommendationConstraints ? JSON.stringify(parsed.recommendationConstraints) : null
    );
  }

  async finish(
    runId: string,
    update: Pick<WorkflowRunRecord, "status" | "finishedAt" | "failedNodeId">
  ): Promise<void> {
    if (update.status === "running" || !update.finishedAt) {
      throw new Error("A finished workflow run requires a terminal status and finish time.");
    }
    const result = this.#database.prepare(`
      UPDATE analysis_runs
      SET status = ?, finished_at = ?, failed_node_id = ?
      WHERE run_id = ?
    `).run(update.status, update.finishedAt, update.failedNodeId ?? null, runId);
    if (result.changes !== 1) throw new Error(`Unknown run ${runId}.`);
  }

  async get(runId: string): Promise<WorkflowRunRecord | null> {
    const row = this.#database.prepare(`
      SELECT * FROM analysis_runs WHERE run_id = ?
    `).get(runId) as RunRow | undefined;
    if (!row) return null;
    return workflowRunRecordSchema.parse({
      runId: row.run_id,
      workflowId: row.workflow_id,
      workflowVersion: row.workflow_version,
      mode: row.mode,
      ...(row.target_node_id ? { targetNodeId: row.target_node_id } : {}),
      sourceKind: row.source_kind,
      status: row.status,
      startedAt: row.started_at,
      ...(row.finished_at ? { finishedAt: row.finished_at } : {}),
      ...(row.failed_node_id ? { failedNodeId: row.failed_node_id } : {}),
      ...(row.player_intent_json ? { playerIntent: JSON.parse(row.player_intent_json) } : {}),
      ...(row.recommendation_constraints_json
        ? { recommendationConstraints: JSON.parse(row.recommendation_constraints_json) }
        : {}),
    });
  }

  async put(checkpoint: NodeCheckpoint): Promise<void> {
    const parsed = nodeCheckpointSchema.parse(checkpoint) as NodeCheckpoint;
    const insert = this.#database.transaction(() => {
      const row = this.#database.prepare(`
        SELECT COALESCE(MAX(sequence), 0) AS last_sequence
        FROM node_checkpoints WHERE run_id = ?
      `).get(parsed.runId) as { last_sequence: number };
      if (parsed.sequence !== row.last_sequence + 1) {
        throw new Error(
          `Checkpoint sequence must be strictly increasing; expected ${row.last_sequence + 1}, received ${parsed.sequence}.`
        );
      }
      const serialized = JSON.stringify(parsed.result);
      nodeCheckpointSchema.parse({ ...parsed, result: JSON.parse(serialized) });
      this.#database.prepare(`
        INSERT INTO node_checkpoints (
          run_id, sequence, node_id, node_version, result_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        parsed.runId,
        parsed.sequence,
        parsed.result.nodeId,
        parsed.result.nodeVersion,
        serialized,
        parsed.result.metrics.finishedAt
      );
    });
    insert();
  }

  async list(runId: string): Promise<NodeCheckpoint[]> {
    const rows = this.#database.prepare(`
      SELECT run_id, sequence, result_json
      FROM node_checkpoints
      WHERE run_id = ?
      ORDER BY sequence ASC
    `).all(runId) as CheckpointRow[];
    return rows.map((row) => nodeCheckpointSchema.parse({
      runId: row.run_id,
      sequence: row.sequence,
      result: JSON.parse(row.result_json),
    }) as NodeCheckpoint);
  }

  async putSemanticSuccess(record: SemanticInvocationSuccess): Promise<void> {
    const parsed = semanticInvocationSuccessSchema.parse(record);
    const serialized = JSON.stringify(parsed);
    semanticInvocationSuccessSchema.parse(JSON.parse(serialized));
    this.#database.prepare(`
      INSERT INTO semantic_latest_success (
        node_id, node_version, execution_kind, record_json, completed_at
      )
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(node_id, node_version, execution_kind) DO UPDATE SET
        record_json = excluded.record_json,
        completed_at = excluded.completed_at
    `).run(parsed.nodeId, parsed.nodeVersion, parsed.executionKind, serialized, parsed.completedAt);
  }

  async putSemanticFailure(record: SemanticInvocationFailure): Promise<void> {
    const parsed = semanticInvocationFailureSchema.parse(record);
    const serialized = JSON.stringify(parsed);
    semanticInvocationFailureSchema.parse(JSON.parse(serialized));
    this.#database.prepare(`
      INSERT INTO semantic_failure_diagnostics (
        node_id, node_version, execution_kind, failed_at, record_json
      )
      VALUES (?, ?, ?, ?, ?)
    `).run(parsed.nodeId, parsed.nodeVersion, parsed.executionKind, parsed.failedAt, serialized);
  }

  async getLatestSemanticSuccess(
    nodeId: string,
    nodeVersion: string,
    executionKind: SemanticExecutionKind = "provider-api",
  ): Promise<SemanticInvocationSuccess | null> {
    const row = this.#database.prepare(`
      SELECT record_json FROM semantic_latest_success
      WHERE node_id = ? AND node_version = ? AND execution_kind = ?
    `).get(nodeId, nodeVersion, executionKind) as { record_json: string } | undefined;
    return row ? semanticInvocationSuccessSchema.parse(JSON.parse(row.record_json)) : null;
  }

  async listSemanticFailures(
    nodeId: string,
    nodeVersion: string,
    executionKind?: SemanticExecutionKind,
  ): Promise<SemanticInvocationFailure[]> {
    const rows = this.#database.prepare(executionKind ? `
      SELECT record_json FROM semantic_failure_diagnostics
      WHERE node_id = ? AND node_version = ? AND execution_kind = ?
      ORDER BY failed_at ASC, id ASC
    ` : `
      SELECT record_json FROM semantic_failure_diagnostics
      WHERE node_id = ? AND node_version = ?
      ORDER BY failed_at ASC, id ASC
    `).all(...(executionKind ? [nodeId, nodeVersion, executionKind] : [nodeId, nodeVersion])) as Array<{ record_json: string }>;
    return rows.map((row) => semanticInvocationFailureSchema.parse(JSON.parse(row.record_json)));
  }

  delete(runId: string): boolean {
    return this.#database.prepare("DELETE FROM analysis_runs WHERE run_id = ?").run(runId).changes === 1;
  }

  close(): void {
    this.#database.close();
  }
}
