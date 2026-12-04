import { describe, expect, it } from "vitest";
import { z } from "zod";
import * as contracts from "@/lib/workflow/contracts";

type ContractExports = {
  analysisRunRequestSchema?: z.ZodType;
  analysisClaimSchema?: z.ZodType;
  nodeResultSchema?: (outputSchema: z.ZodType) => z.ZodType;
  deckFeatureVectorSchema?: z.ZodType;
  heuristicPowerEstimateSchema?: z.ZodType;
  bracketAssessmentSchema?: z.ZodType;
  evidenceConfidenceAssessmentSchema?: z.ZodType;
};

const runtimeContracts = contracts as unknown as ContractExports;

describe("workflow runtime contracts", () => {
  it("rejects a run request whose workflow version or locale is missing", () => {
    const parsed = runtimeContracts.analysisRunRequestSchema?.safeParse({
      deckId: "deck-1",
      sourceRevision: "revision-1",
      workflowId: "workflow-v1",
      requestedAt: "2026-08-18T00:00:00.000Z",
      llmPolicy: "disabled",
    });

    expect(parsed?.success).toBe(false);
  });

  it("rejects a scoring claim without evidence", () => {
    const parsed = runtimeContracts.analysisClaimSchema?.safeParse({
      claimId: "claim-1",
      kind: "card_role",
      subjectIds: ["oracle-1"],
      predicate: "draw_engine",
      object: true,
      evidence: [],
      assumptions: [],
      uncertaintyReasons: [],
      source: {
        nodeId: "D-11",
        nodeVersion: "1.0.0",
        method: "rule",
      },
      review: "unreviewed",
    });

    expect(parsed?.success).toBe(false);
  });

  it("enforces mutually exclusive success and failed node results", () => {
    const schema = runtimeContracts.nodeResultSchema?.(z.object({ value: z.number() }));
    const invalidSuccess = schema?.safeParse({
      nodeId: "test-node",
      nodeVersion: "1.0.0",
      runId: "run-1",
      attempt: 1,
      status: "success",
      inputHash: "a".repeat(64),
      claims: [],
      issues: [],
      metrics: {
        startedAt: "2026-08-18T00:00:00.000Z",
        finishedAt: "2026-08-18T00:00:01.000Z",
        durationMs: 1000,
        cache: "miss",
      },
      dependencies: {},
    });
    const invalidFailure = schema?.safeParse({
      nodeId: "test-node",
      nodeVersion: "1.0.0",
      runId: "run-1",
      attempt: 1,
      status: "failed",
      inputHash: "b".repeat(64),
      outputHash: "c".repeat(64),
      output: { value: 1 },
      claims: [],
      issues: [{
        nodeId: "test-node",
        code: "BROKEN",
        severity: "error",
        message: "broken",
      }],
      metrics: {
        startedAt: "2026-08-18T00:00:00.000Z",
        finishedAt: "2026-08-18T00:00:01.000Z",
        durationMs: 1000,
        cache: "bypass",
      },
      dependencies: {},
    });

    expect(invalidSuccess?.success).toBe(false);
    expect(invalidFailure?.success).toBe(false);
  });

  it("accepts a versioned feature vector with per-feature provenance and coverage diagnostics", () => {
    const parsed = runtimeContracts.deckFeatureVectorSchema?.safeParse({
      schemaVersion: "DeckFeatureVector@1",
      featureCatalogVersion: "phase5-feature-catalog-v1",
      features: [{
        featureId: "mana.land_count",
        value: 38,
        unit: "count",
        status: "observed",
        purpose: "scoring",
        formulaVersion: "1.0.0",
        provenance: [{
          nodeId: "D-12",
          nodeVersion: "1.1.0",
          outputHash: "a".repeat(64),
          claimIds: [],
          evidenceIds: [],
          locators: ["$.landCount"],
        }],
      }],
      coverage: {
        totalClaims: 10,
        includedClaims: 7,
        rejectedClaims: 1,
        unresolvedClaims: 1,
        missingEvidenceClaims: 1,
      },
    });

    expect(parsed?.success).toBe(true);
  });

  it("rejects heuristic power estimates whose point lies outside the interval", () => {
    const parsed = runtimeContracts.heuristicPowerEstimateSchema?.safeParse({
      schemaVersion: "HeuristicPowerEstimate@1",
      method: "heuristic",
      calibrationStatus: "uncalibrated",
      scoringPolicyVersion: "phase5-scoring-v1",
      scale: { min: 0, max: 10 },
      pointEstimate: 8,
      interval: { low: 4, high: 7 },
      dimensions: {
        speed: 6,
        consistency: 6,
        interaction: 5,
        resilience: 5,
        winConditionQuality: 7,
        resourcePressure: 4,
      },
      sourceFeatureIds: ["mana.land_count"],
    });

    expect(parsed?.success).toBe(false);
  });

  it("keeps Bracket policy output non-probabilistic and requires intent before recommending one bracket", () => {
    const withoutIntent = runtimeContracts.bracketAssessmentSchema?.safeParse({
      schemaVersion: "BracketAssessment@1",
      policySnapshotId: "commander-brackets-2026-02-09",
      policyVersion: "2026-02-09",
      minimumBracket: 3,
      eligibleBrackets: [3, 4, 5],
      recommendedBracket: null,
      requiresPlayerIntent: true,
      policyHits: [],
    });
    const guessedWithoutIntent = runtimeContracts.bracketAssessmentSchema?.safeParse({
      schemaVersion: "BracketAssessment@1",
      policySnapshotId: "commander-brackets-2026-02-09",
      policyVersion: "2026-02-09",
      minimumBracket: 3,
      eligibleBrackets: [3, 4, 5],
      recommendedBracket: 3,
      requiresPlayerIntent: true,
      policyHits: [],
    });

    expect(withoutIntent?.success).toBe(true);
    expect(guessedWithoutIntent?.success).toBe(false);
  });

  it("only accepts explicitly uncalibrated evidence confidence", () => {
    const base = {
      schemaVersion: "EvidenceConfidenceAssessment@1",
      level: "medium",
      powerInterval: { low: 4, high: 7 },
      diagnostics: {
        evidenceCoverage: 0.8,
        unresolvedConflicts: 1,
        stability: "stable",
        sensitivity: "moderate",
      },
      reasons: ["One unresolved conflict remains."],
    };

    expect(runtimeContracts.evidenceConfidenceAssessmentSchema?.safeParse({
      ...base,
      calibrationStatus: "uncalibrated",
    }).success).toBe(true);
    expect(runtimeContracts.evidenceConfidenceAssessmentSchema?.safeParse({
      ...base,
      calibrationStatus: "calibrated",
    }).success).toBe(false);
  });
});
