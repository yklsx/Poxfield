import { describe, expect, it } from "vitest";
import { REVIEW_WORKFLOW_V2, runReviewEvaluationWorkflowV2 } from "../workflow-v2";
import { createDefaultModule3PolicyBundle } from "../policies";
import { buildValidReviewPackage, createModule3Fixture } from "./test-fixtures";

describe("Module 3: REVIEW_WORKFLOW_V2 declarative LangGraph execution", () => {
  it("compiles and executes all 9 nodes with parallel R-41/R-42 branches and dual-layer handoff", async () => {
    const { basic, advanced } = createModule3Fixture({ includeCardScores: true });
    const reviewPackage = buildValidReviewPackage(basic, advanced, {
      executionKind: "agent-simulated-review",
    });

    const { handoff, executionOrder } = await runReviewEvaluationWorkflowV2({
      basic,
      advanced,
      reviewPackage,
    });

    expect(REVIEW_WORKFLOW_V2.nodes).toHaveLength(9);
    expect(executionOrder).toEqual(
      expect.arrayContaining(["M3-INPUT", "A-31", "A-32", "D-14", "R-40", "R-41", "R-42", "R-43", "M3-HANDOFF"]),
    );
    expect(handoff.publicSummary.visibility).toBe("player-safe");
    expect(handoff.publicSummary.versions.reviewExecutionKind).toBe("agent-simulated-review");
    expect(handoff.publicSummary.versions.productionPublished).toBe(false);
    expect(handoff.publicSummary.powerAssessment.interval.low).toBeLessThanOrEqual(
      handoff.publicSummary.powerAssessment.pointEstimate,
    );
    expect(handoff.publicSummary.powerAssessment.pointEstimate).toBeLessThanOrEqual(
      handoff.publicSummary.powerAssessment.interval.high,
    );
  });

  it("fails fast on basicHandoffHash mismatch or cardScores mismatch between Module 1 and Module 2", async () => {
    const { basic, advanced } = createModule3Fixture({ includeCardScores: true });
    const reviewPackage = buildValidReviewPackage(basic, advanced);

    // Tamper basicHandoffHash on Module 2 handoff.
    const badAdvanced = {
      ...structuredClone(advanced),
      basicHandoffHash: "f".repeat(64),
    };
    await expect(
      runReviewEvaluationWorkflowV2({
        basic,
        advanced: badAdvanced,
        reviewPackage,
      }),
    ).rejects.toThrow(/basicHandoffHash mismatch/i);

    // Strip cardScores from Module 2 while keeping on Module 1.
    const mismatchScoreAdvanced = structuredClone(advanced);
    delete mismatchScoreAdvanced.cardScores;
    await expect(
      runReviewEvaluationWorkflowV2({
        basic,
        advanced: mismatchScoreAdvanced,
        reviewPackage,
      }),
    ).rejects.toThrow(/cardScores presence mismatch/i);

    // Strip cardScoreLinks while keeping cardScores on both Module 1 and Module 2.
    const missingLinksAdvanced = structuredClone(advanced);
    delete missingLinksAdvanced.cardScoreLinks;
    await expect(
      runReviewEvaluationWorkflowV2({
        basic,
        advanced: missingLinksAdvanced,
        reviewPackage,
      }),
    ).rejects.toThrow(/missing advanced\.cardScoreLinks/i);

    // Reject invalid deck construction handoff at M3-INPUT.
    const invalidBasic = {
      ...structuredClone(basic),
      validation: { ...basic.validation, validForAnalysis: false },
    };
    await expect(
      runReviewEvaluationWorkflowV2({
        basic: invalidBasic,
        advanced,
        reviewPackage,
      }),
    ).rejects.toThrow(/invalid deck construction/i);
  });

  it("keeps Bracket assessment bit-identical when R-41 power weights are drastically altered", async () => {
    const { basic, advanced } = createModule3Fixture({ includeCardScores: true, includeGameChanger: true });
    const reviewPackage = buildValidReviewPackage(basic, advanced);

    const policiesA = createDefaultModule3PolicyBundle();
    const policiesB = createDefaultModule3PolicyBundle();
    policiesB.power = {
      ...policiesB.power,
      version: "2.0.1-test",
      dimensionWeights: {
        speed: 0.9,
        consistency: 0.02,
        interaction: 0.02,
        resilience: 0.02,
        winConditionQuality: 0.02,
        resourcePressure: 0.02,
      },
      cardScoreBaselineWeight: 0,
    };

    const runA = await runReviewEvaluationWorkflowV2({ basic, advanced, reviewPackage, policies: policiesA });
    const runB = await runReviewEvaluationWorkflowV2({ basic, advanced, reviewPackage, policies: policiesB });

    expect(runA.handoff.internal.powerEstimate.pointEstimate).not.toBe(
      runB.handoff.internal.powerEstimate.pointEstimate,
    );
    expect(runA.handoff.internal.bracketAssessment).toEqual(runB.handoff.internal.bracketAssessment);
  });
});
