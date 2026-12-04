import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import type { NodeCheckpoint, WorkflowRunRecord } from "@/lib/workflow/engine";
import { SqliteWorkflowStore } from "@/lib/workflow/sqlite-store";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

function temporaryDatabase(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pox-workflow-store-"));
  directories.push(directory);
  return path.join(directory, "runs.sqlite");
}

function runRecord(): WorkflowRunRecord {
  return {
    runId: "run-1",
    workflowId: "workflow-v1-deterministic",
    workflowVersion: "1.0.0",
    mode: "node-test",
    targetNodeId: "I-01",
    sourceKind: "text",
    status: "running",
    startedAt: "2026-08-19T00:00:00.000Z",
  };
}

function checkpoint(sequence = 1): NodeCheckpoint {
  return {
    runId: "run-1",
    sequence,
    result: {
      nodeId: "I-01",
      nodeVersion: "1.0.0",
      runId: "run-1",
      attempt: 1,
      status: "success",
      inputHash: "a".repeat(64),
      outputHash: "b".repeat(64),
      output: { deckDraft: { name: "Visible only inside checkpoint" } },
      claims: [],
      issues: [],
      metrics: {
        startedAt: "2026-08-19T00:00:00.000Z",
        finishedAt: "2026-08-19T00:00:00.010Z",
        durationMs: 10,
        cache: "miss",
      },
      dependencies: { cardData: "2026-08-18" },
    },
  };
}

describe("SqliteWorkflowStore", () => {
  it("migrates legacy run tables and persists player intent plus recommendation constraints", async () => {
    const databasePath = temporaryDatabase();
    const legacy = new Database(databasePath);
    legacy.exec(`
      CREATE TABLE analysis_runs (
        run_id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL,
        workflow_version TEXT NOT NULL,
        mode TEXT NOT NULL,
        target_node_id TEXT,
        source_kind TEXT NOT NULL,
        status TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        failed_node_id TEXT
      );
    `);
    legacy.close();

    const store = new SqliteWorkflowStore(databasePath);
    await store.start({
      ...runRecord(),
      playerIntent: {
        schemaVersion: "PlayerIntent@1",
        declaredBracket: 3,
        gameIntent: "social",
      },
      recommendationConstraints: {
        schemaVersion: "RecommendationConstraints@2",
        maximumCardPriceUsd: 10,
        protectedOracleIds: ["keep"],
        candidateAdditions: [{
          oracleId: "add",
          name: "Candidate",
          typeLine: "Enchantment",
          oracleText: "Draw a card.",
          colorIdentity: ["W"],
          commanderLegal: true,
          priceUsd: 3,
        }],
      },
    });

    const restored = await store.get("run-1");
    store.close();
    expect(restored).toMatchObject({
      playerIntent: {
        schemaVersion: "PlayerIntent@1",
        declaredBracket: 3,
        gameIntent: "social",
      },
      recommendationConstraints: {
        schemaVersion: "RecommendationConstraints@2",
        maximumCardPriceUsd: 10,
        protectedOracleIds: ["keep"],
        candidateAdditions: [expect.objectContaining({ oracleId: "add" })],
      },
    });
  });

  it("restores a run and validated checkpoint without changing the output hash", async () => {
    const databasePath = temporaryDatabase();
    const writer = new SqliteWorkflowStore(databasePath);
    await writer.start(runRecord());
    await writer.put(checkpoint());
    await writer.finish("run-1", {
      status: "success",
      finishedAt: "2026-08-19T00:00:01.000Z",
      failedNodeId: undefined,
    });
    writer.close();

    const reader = new SqliteWorkflowStore(databasePath);
    expect(await reader.get("run-1")).toMatchObject({ status: "success", targetNodeId: "I-01" });
    expect((await reader.list("run-1"))[0].result).toMatchObject({ outputHash: "b".repeat(64) });
    reader.close();
  });

  it("requires each run sequence to be unique and strictly increasing", async () => {
    const store = new SqliteWorkflowStore(temporaryDatabase());
    await store.start(runRecord());
    await store.put(checkpoint(1));

    await expect(store.put(checkpoint(1))).rejects.toThrow(/sequence/i);
    await expect(store.put(checkpoint(3))).rejects.toThrow(/sequence/i);
    store.close();
  });

  it("does not persist raw source text in the run record", async () => {
    const store = new SqliteWorkflowStore(temporaryDatabase());
    await store.start(runRecord());

    expect(JSON.stringify(await store.get("run-1"))).not.toContain("Commander");
    store.close();
  });

  it("keeps the latest complete semantic success when a later attempt fails", async () => {
    const store = new SqliteWorkflowStore(temporaryDatabase());
    const semanticStore = store as unknown as {
      putSemanticSuccess(record: Record<string, unknown>): Promise<void>;
      putSemanticFailure(record: Record<string, unknown>): Promise<void>;
      getLatestSemanticSuccess(nodeId: string, nodeVersion: string): Promise<Record<string, unknown> | null>;
      listSemanticFailures(nodeId: string, nodeVersion: string): Promise<Array<Record<string, unknown>>>;
    };
    const success = {
      nodeId: "S-20",
      nodeVersion: "4.4.0",
      runId: "semantic-run-1",
      attempt: 1,
      input: { schemaVersion: "1.0.0", cards: [{ oracleId: "oracle-a" }] },
      inputHash: "a".repeat(64),
      provider: "openai-compatible",
      modelFamily: "fixture-family",
      modelSnapshot: "fixture-model-v1",
      promptVersion: "4.4.0",
      schemaVersion: "CardSemanticProfile[]@3",
      policyVersion: "phase3a-semantic-budget-v1",
      rawOutputs: [{ cards: [{ oracleId: "oracle-a" }] }],
      parsedOutput: { semanticProfiles: [{ oracleId: "oracle-a" }] },
      evidenceReferences: [{ sourceId: "oracle-a", locator: "face[0].oracleText#line:1" }],
      completedAt: "2026-08-25T10:00:00.000Z",
    };

    await semanticStore.putSemanticSuccess(success);
    await semanticStore.putSemanticFailure({
      nodeId: "S-20",
      nodeVersion: "4.4.0",
      runId: "semantic-run-2",
      attempt: 1,
      inputHash: "b".repeat(64),
      provider: "openai-compatible",
      modelFamily: "fixture-family",
      modelSnapshot: "fixture-model-v1",
      promptVersion: "4.4.0",
      schemaVersion: "CardSemanticProfile[]@3",
      policyVersion: "phase3a-semantic-budget-v1",
      code: "MODEL_SCHEMA_INVALID",
      message: "Fixture failure",
      details: { batch: 2 },
      failedAt: "2026-08-25T10:01:00.000Z",
    });

    expect(await semanticStore.getLatestSemanticSuccess("S-20", "4.4.0")).toEqual({
      ...success,
      executionKind: "provider-api",
    });
    expect(await semanticStore.listSemanticFailures("S-20", "4.4.0")).toEqual([
      expect.objectContaining({ runId: "semantic-run-2", code: "MODEL_SCHEMA_INVALID" }),
    ]);
    store.close();
  });

  it("keeps provider and Luna latest successes independently for the same node version", async () => {
    const store = new SqliteWorkflowStore(temporaryDatabase()) as unknown as {
      putSemanticSuccess(record: Record<string, unknown>): Promise<void>;
      getLatestSemanticSuccess(
        nodeId: string,
        nodeVersion: string,
        executionKind?: "provider-api" | "codex-agent-fixture",
      ): Promise<Record<string, unknown> | null>;
      close(): void;
    };
    const common = {
      nodeId: "S-20", nodeVersion: "4.4.0", attempt: 1,
      input: { facts: [] }, inputHash: "a".repeat(64),
      promptVersion: "4.4.0", schemaVersion: "CardSemanticProfile[]@3",
      policyVersion: "phase3a-semantic-budget-v4", rawOutputs: [{}],
      parsedOutput: { semanticProfiles: [] }, evidenceReferences: [],
      completedAt: "2026-08-27T10:00:00.000Z",
    };
    const provider = {
      ...common, runId: "provider-run", provider: "openai-compatible",
      modelFamily: "minimax-m2", modelSnapshot: "MiniMax-M2.7",
    };
    const agent = {
      ...common, runId: "agent-run", executionKind: "codex-agent-fixture",
      provider: "codex-subagent", modelFamily: "gpt-5.6", modelSnapshot: "gpt-5.6-luna",
      reasoningEffort: "high",
      agentArtifacts: [{
        batchIndex: 0, agentTaskId: "task-1", agentId: "agent-1",
        requestPath: ".runtime/agent-gates/agent-run/requests/0.json",
        requestSha256: "b".repeat(64),
        responsePath: ".runtime/agent-gates/agent-run/responses/0.json",
        responseSha256: "c".repeat(64),
      }],
    };

    await store.putSemanticSuccess(provider);
    await store.putSemanticSuccess(agent);

    expect(await store.getLatestSemanticSuccess("S-20", "4.4.0")).toMatchObject({
      executionKind: "provider-api", runId: "provider-run",
    });
    expect(await store.getLatestSemanticSuccess("S-20", "4.4.0", "codex-agent-fixture")).toMatchObject({
      executionKind: "codex-agent-fixture", runId: "agent-run",
    });
    store.close();
  });
});
