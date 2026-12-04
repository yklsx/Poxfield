import { describe, expect, it } from "vitest";
import { createSemanticArtifactHash } from "@/lib/workflow/semantic-cache";
import {
  createPhase3Gate1Fixture,
  validatePhase3Gate1FixtureIntegrity,
  type SemanticInvocationSuccess,
} from "@/lib/workflow/semantic-invocation-records";

function success(): SemanticInvocationSuccess {
  const input = { fixture: "minimal" };
  return {
    executionKind: "codex-agent-fixture",
    nodeId: "S-22",
    nodeVersion: "3.3.0",
    runId: "gate1-s22-001",
    attempt: 1,
    input,
    inputHash: createSemanticArtifactHash(input),
    provider: "codex-subagent",
    modelFamily: "gpt-5.6",
    modelSnapshot: "gpt-5.6-luna",
    promptVersion: "3.3.0",
    schemaVersion: "SynergyAnalysisResult@2",
    policyVersion: "phase3a-synergy-analysis-v5",
    reasoningEffort: "high",
    agentArtifacts: [{
      batchIndex: 0,
      agentTaskId: "task-1",
      agentId: "agent-1",
      requestPath: ".runtime/agent-gates/S-22/3.3.0/gate1-s22-001/requests/synergy-review-0.json",
      requestSha256: "a".repeat(64),
      responsePath: ".runtime/agent-gates/S-22/3.3.0/gate1-s22-001/responses/synergy-review-0.json",
      responseSha256: "b".repeat(64),
    }],
    rawOutputs: [{}],
    parsedOutput: { synergyAnalysis: {} },
    evidenceReferences: [],
    completedAt: "2026-08-29T06:00:00.000Z",
  };
}

describe("Phase 3 Gate 1 fixture artifact", () => {
  it("uses a separate gateLevel/sampleSize contract and verifies the input hash", () => {
    const fixture = createPhase3Gate1Fixture(success(), {
      corpusVersion: "phase3-gate1-minimal-v1",
      corpusEntryId: "phase3-gate1-minimal",
      createdAt: "2026-08-29T06:00:00.000Z",
    });

    expect(fixture).toMatchObject({ schemaVersion: "1.0.0", gateLevel: 1, sampleSize: null });
    expect(validatePhase3Gate1FixtureIntegrity(fixture).invocation.runId).toBe("gate1-s22-001");
    expect(() => validatePhase3Gate1FixtureIntegrity({
      ...fixture,
      invocation: { ...fixture.invocation, input: { fixture: "mutated" } },
    })).toThrow(/input hash/i);
  });
});
