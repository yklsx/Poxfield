import { describe, expect, it } from "vitest";
import { runReviewEvaluationWorkflowV2 } from "../../03-review-and-evaluation";
import {
  buildValidReviewPackage,
  createModule3Fixture,
} from "../../03-review-and-evaluation/__tests__/test-fixtures";
import {
  REPORT_POLICY_V2,
  buildAssistantAnalysisPackV2,
  compareReportsV2,
  composePlayerReportV2,
  verifyAssistantPackUnlock,
} from "../index";

describe("Module 4: P-52@1.0.0 AssistantAnalysisPack, snapshot unlock guard, and DeckVersionDiffV2", () => {
  it("builds a complete player-safe AssistantAnalysisPack retaining mechanisms, excluded diagnostics, goal levers, and strict snapshot unlock", async () => {
    const { basic, advanced } = createModule3Fixture({
      includeCombo: true,
      includeGameChanger: true,
      includeAntiSynergy: true,
      includeCardScores: true,
    });
    const reviewPackage = buildValidReviewPackage(basic, advanced);
    const { handoff: m3 } = await runReviewEvaluationWorkflowV2({ basic, advanced, reviewPackage });

    const pack = buildAssistantAnalysisPackV2({
      basic,
      advanced,
      reviewHandoff: m3,
      policy: REPORT_POLICY_V2,
    });

    expect(pack.visibility).toBe("player-safe");
    expect(pack.deckRoster.length).toBeGreaterThan(0);
    expect(pack.retainedMechanisms.synergyGroups.length).toBeGreaterThan(0);
    expect(pack.goalActionCatalog.lowerBracketOrPower.length).toBeGreaterThan(0);
    expect(pack.goalActionCatalog.preserveTheme.length).toBeGreaterThan(0);
    expect(pack.assistantConstraints.forbidInternalScoreReferences).toBe(true);
    expect(pack.assistantConstraints.modificationsRequireReanalysis).toBe(true);

    // Unlock succeeds strictly on exact matching snapshotHash and fails on any edited/stale snapshot.
    expect(verifyAssistantPackUnlock(pack, basic.snapshot.contentHash)).toEqual({ unlocked: true });
    expect(verifyAssistantPackUnlock(pack, "a".repeat(64))).toEqual({
      unlocked: false,
      reason: "snapshot-mismatch",
    });
  });

  it("compares two distinct self-deck versions cleanly via compareReportsV2 and rejects identical snapshots", async () => {
    const beforeFx = createModule3Fixture({
      includeCombo: false,
      includeGameChanger: false,
      includeCardScores: false,
    });
    const afterFx = createModule3Fixture({
      includeCombo: true,
      includeGameChanger: true,
      includeCardScores: false,
    });
    // Ensure distinct snapshot hashes simulating an edited version of the same commander deck.
    const nextHash = "9".repeat(64);
    afterFx.basic.snapshot.snapshotId = `snapshot:${nextHash}`;
    afterFx.basic.snapshot.contentHash = nextHash;
    afterFx.advanced.snapshotHash = nextHash;
    afterFx.advanced.knownCombos.retrieval.deckSnapshotHash = nextHash;
    const { createWorkflowContentHash } = await import("@/lib/workflow/content-hash");
    afterFx.advanced.basicHandoffHash = createWorkflowContentHash(afterFx.basic);

    const m3Before = (
      await runReviewEvaluationWorkflowV2({
        basic: beforeFx.basic,
        advanced: beforeFx.advanced,
        reviewPackage: buildValidReviewPackage(beforeFx.basic, beforeFx.advanced),
      })
    ).handoff;
    const m3After = (
      await runReviewEvaluationWorkflowV2({
        basic: afterFx.basic,
        advanced: afterFx.advanced,
        reviewPackage: buildValidReviewPackage(afterFx.basic, afterFx.advanced),
      })
    ).handoff;

    const before = {
      report: composePlayerReportV2({
        basic: beforeFx.basic,
        advanced: beforeFx.advanced,
        reviewHandoff: m3Before,
        policy: REPORT_POLICY_V2,
      }),
      assistantPack: buildAssistantAnalysisPackV2({
        basic: beforeFx.basic,
        advanced: beforeFx.advanced,
        reviewHandoff: m3Before,
        policy: REPORT_POLICY_V2,
      }),
    };
    const after = {
      report: composePlayerReportV2({
        basic: afterFx.basic,
        advanced: afterFx.advanced,
        reviewHandoff: m3After,
        policy: REPORT_POLICY_V2,
      }),
      assistantPack: buildAssistantAnalysisPackV2({
        basic: afterFx.basic,
        advanced: afterFx.advanced,
        reviewHandoff: m3After,
        policy: REPORT_POLICY_V2,
      }),
    };

    const diff = compareReportsV2({ before, after });
    expect(diff.commanderChanged).toBe(false);
    expect(diff.assessments.powerPointDelta).toBeGreaterThan(0);
    expect(diff.assessments.bracketFloorAfter).toBeGreaterThan(diff.assessments.bracketFloorBefore);
    expect(diff.mechanisms.addedConfirmedComboRouteIds.length).toBeGreaterThanOrEqual(0);

    // Same snapshot must be rejected.
    expect(() => compareReportsV2({ before, after: before })).toThrow(
      /two distinct deck snapshots/i,
    );
  });
});
