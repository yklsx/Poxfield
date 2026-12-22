import { describe, expect, it } from "vitest";
import { FORBIDDEN_PUBLIC_SUMMARY_KEYS } from "../../03-review-and-evaluation/handoff";
import { runReviewEvaluationWorkflowV2 } from "../../03-review-and-evaluation";
import {
  buildValidReviewPackage,
  createModule3Fixture,
} from "../../03-review-and-evaluation/__tests__/test-fixtures";
import {
  REPORT_POLICY_V2,
  alignModule4Inputs,
  assembleModule4Handoff,
  assertMarkdownPrivacySafe,
  runReportAndAssistantPackageWorkflowV2,
} from "../index";

describe("Module 4: REPORT_WORKFLOW_V2 declarative LangGraph execution & strict privacy/alignment gates", () => {
  it("compiles and executes M4-INPUT -> [P-51 || P-52] -> M4-HANDOFF with verified zero privacy leaks", async () => {
    const { basic, advanced } = createModule3Fixture({
      includeCombo: true,
      includeGameChanger: true,
      includeExtraTurn: true,
      includeAntiSynergy: true,
      includeCardScores: true,
      cardScoreValue: 8,
    });
    const { handoff: reviewHandoff } = await runReviewEvaluationWorkflowV2({
      basic,
      advanced,
      reviewPackage: buildValidReviewPackage(basic, advanced),
    });

    const { handoff, executionOrder } = await runReportAndAssistantPackageWorkflowV2({
      basic,
      advanced,
      reviewHandoff,
    });

    expect(executionOrder).toEqual(["M4-INPUT", "P-51", "P-52", "M4-HANDOFF"]);
    expect(handoff.privacyVerifiedZeroLeaks).toBe(true);
    expect(handoff.visibility).toBe("player-safe");
    expect(handoff.snapshotHash).toBe(basic.snapshot.contentHash);

    // Deep serialized scan across BOTH report and assistantPack confirming zero forbidden internal keys.
    const serializedReport = JSON.stringify(handoff.report);
    const serializedPack = JSON.stringify(handoff.assistantPack);
    for (const forbiddenKey of FORBIDDEN_PUBLIC_SUMMARY_KEYS) {
      expect(serializedReport).not.toContain(`"${forbiddenKey}"`);
      expect(serializedPack).not.toContain(`"${forbiddenKey}"`);
      expect(handoff.reportMarkdown).not.toContain(forbiddenKey);
    }
  });

  it("fails fast on upstream hash mismatch and rejects leaked internal keys in Markdown or handoff", async () => {
    const { basic, advanced } = createModule3Fixture({
      includeCombo: true,
      includeCardScores: true,
    });
    const { handoff: reviewHandoff } = await runReviewEvaluationWorkflowV2({
      basic,
      advanced,
      reviewPackage: buildValidReviewPackage(basic, advanced),
    });

    // Tampered snapshotHash fails immediately at M4-INPUT.
    const tamperedReview = structuredClone(reviewHandoff);
    tamperedReview.internal.snapshotHash = "f".repeat(64);
    expect(() =>
      alignModule4Inputs({
        basic,
        advanced,
        reviewHandoff: tamperedReview,
        policy: REPORT_POLICY_V2,
      }),
    ).toThrow(/snapshotHash mismatch/i);

    // Markdown containing forbidden internal key throws immediately (including S-21/R-40/R-41 internal keys).
    for (const leakedKey of [
      "weightedAverage10",
      "candidateScore",
      "blindSpots",
      "reliabilityWeightedCredit",
    ]) {
      expect(() => assertMarkdownPrivacySafe(`Deck overview: ${leakedKey} = 0.78`)).toThrow(
        /privacy violation/i,
      );
    }

    // M4-INPUT@1.1.0 rejects invalid deck construction & internal-vs-publicSummary mismatch.
    const invalidBasic = structuredClone(basic);
    invalidBasic.validation.validForAnalysis = false;
    expect(() =>
      alignModule4Inputs({
        basic: invalidBasic,
        advanced,
        reviewHandoff,
        policy: REPORT_POLICY_V2,
      }),
    ).toThrow(/invalid deck construction/i);

    const driftedReview = structuredClone(reviewHandoff);
    driftedReview.publicSummary.powerAssessment.pointEstimate =
      driftedReview.publicSummary.powerAssessment.pointEstimate === 9 ? 1 : 9;
    expect(() =>
      alignModule4Inputs({
        basic,
        advanced,
        reviewHandoff: driftedReview,
        policy: REPORT_POLICY_V2,
      }),
    ).toThrow(/mismatch between reviewHandoff\.internal and reviewHandoff\.publicSummary/i);

    // Cross-consistency mismatch between report and assistantPack fails at M4-HANDOFF (including confidence & combos).
    const { handoff } = await runReportAndAssistantPackageWorkflowV2({
      basic,
      advanced,
      reviewHandoff,
    });
    expect(handoff.nodeVersion).toBe("1.2.0");
    expect(handoff.report.nodeVersion).toBe("2.3.0");
    expect(handoff.assistantPack.nodeVersion).toBe("1.3.0");
    const aligned = alignModule4Inputs({
      basic,
      advanced,
      reviewHandoff,
      policy: REPORT_POLICY_V2,
    });
    const alteredPack = structuredClone(handoff.assistantPack);
    alteredPack.assessmentSummary.bracketFloor =
      alteredPack.assessmentSummary.bracketFloor === 5 ? 1 : 5;
    expect(() =>
      assembleModule4Handoff({
        alignedInput: aligned,
        report: handoff.report,
        reportMarkdown: handoff.reportMarkdown,
        assistantPack: alteredPack,
      }),
    ).toThrow(/cross-consistency failure/i);

    const alteredConfPack = structuredClone(handoff.assistantPack);
    alteredConfPack.assessmentSummary.confidenceScore =
      alteredConfPack.assessmentSummary.confidenceScore > 0.5 ? 0.1 : 0.9;
    expect(() =>
      assembleModule4Handoff({
        alignedInput: aligned,
        report: handoff.report,
        reportMarkdown: handoff.reportMarkdown,
        assistantPack: alteredConfPack,
      }),
    ).toThrow(/cross-consistency failure/i);
  });
});
