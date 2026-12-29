import { describe, expect, it } from "vitest";
import { runReviewEvaluationWorkflowV2 } from "../../03-review-and-evaluation";
import {
  buildValidReviewPackage,
  createModule3Fixture,
} from "../../03-review-and-evaluation/__tests__/test-fixtures";
import { formatMechanismEventLabel } from "../compose/report-labels";
import {
  REPORT_POLICY_V2,
  composePlayerReportV2,
  renderReportMarkdownV2,
  validateGroundedNarrative,
  type ReportNarrativePackage,
} from "../index";

describe("Module 4: P-51@2.0.0 PlayerAnalysisReportV2, Rule 0 brief, Bracket levers, Markdown, and narrative grounding", () => {
  it("composes a lossless player-safe report preserving R-41/R-42/R-43 exactly and generating Bracket adjustment levers", async () => {
    const { basic, advanced } = createModule3Fixture({
      includeCombo: true,
      includeGameChanger: true,
      includeExtraTurn: true,
      includeAntiSynergy: true,
      includeCardScores: true,
      cardScoreValue: 7,
    });
    const reviewPackage = buildValidReviewPackage(basic, advanced);
    const { handoff: m3 } = await runReviewEvaluationWorkflowV2({ basic, advanced, reviewPackage });

    const report = composePlayerReportV2({
      basic,
      advanced,
      reviewHandoff: m3,
      policy: REPORT_POLICY_V2,
    });

    // Exact score & Bracket preservation (zero mutation).
    expect(report.visibility).toBe("player-safe");
    expect(report.locale).toBe("en-US");
    expect(report.assessments.power.pointEstimate).toBe(
      m3.publicSummary.powerAssessment.pointEstimate,
    );
    expect(report.assessments.power.dimensions).toEqual(
      m3.publicSummary.powerAssessment.dimensions,
    );
    expect(report.assessments.bracket.floorBracket).toBe(
      m3.publicSummary.bracketAssessment.floorBracket,
    );
    expect(report.assessments.bracket.recommendedBracket).toBe(
      m3.publicSummary.bracketAssessment.recommendedBracket,
    );
    expect(report.assessments.confidence.score).toBe(m3.publicSummary.evidenceConfidence.score);

    // Rule 0 brief combines plan + feasibility + Bracket + combos.
    expect(report.rule0Brief.headline).toContain(basic.snapshot.name);
    expect(report.rule0Brief.primaryPlanSummaries.length).toBeGreaterThan(0);
    expect(report.assessments.bracket.adjustmentLevers.length).toBeGreaterThan(0);
    expect(
      report.assessments.bracket.adjustmentLevers.some((l) => l.category === "game-changers"),
    ).toBe(true);

    // Rich CommanderSalt-grade analytical sections (v2.2.0) are populated & player-safe.
    expect(report.reportVersion).toBe("2.3.0");
    expect(report.archetypeProfile.primaryArchetype.length).toBeGreaterThan(0);
    expect(report.playExperienceProfile.disclaimer).toContain("does not alter");
    expect(
      report.openingHandProfile.landBuckets.zeroToOne +
        report.openingHandProfile.landBuckets.twoToFour +
        report.openingHandProfile.landBuckets.fivePlus,
    ).toBeCloseTo(1, 2);
    expect(report.openingHandProfile.keepableHandProbabilities.length).toBe(6);
    expect(report.openingHandProfile.expectedManaTimeline.length).toBe(6);
    expect(report.openingHandProfile.commanderCastTurns.length).toBe(
      basic.snapshot.commanders.length,
    );
    expect(report.velocityProfile.byTurn.length).toBe(5);
    expect(report.vulnerabilityProfile.hateAxes.length).toBe(5);
    expect(report.cardDirectory.length).toBeGreaterThan(0);
    expect(report.highlightGroups.length).toBeGreaterThan(0);
    expect(report.manaBaseAnalysis.manaCurve.length).toBe(8);
    expect(report.manaBaseAnalysis.landDropTimeline.length).toBeGreaterThanOrEqual(5);
    expect(report.manaBaseAnalysis.typeBreakdown.length).toBeGreaterThan(0);
    expect(report.manaBaseAnalysis.colorBreakdown.length).toBeGreaterThan(0);
    expect(report.functionalRoles.drawAndAdvantage.totalOracles).toBeGreaterThanOrEqual(0);
    expect(report.gamePlan.phases.length).toBe(4);
    expect(report.gamePlan.paths[0].feasibility.timeline.length).toBe(10);
    expect(report.assessments.power.dimensionExplanations.length).toBe(6);
    expect(report.assessments.confidence.auditCounts.totalItems).toBeGreaterThan(0);

    // Markdown export renders cleanly in English across all rich sections without internal keys.
    const md = renderReportMarkdownV2(report);
    expect(md).toContain("## 1. Rule 0 Pre-Game Summary, Archetype & Play Experience");
    expect(md).toContain("### Rule 0 Play-Experience & Table Friction Profile");
    expect(md).toContain("## 3. Mana Base, Curve, Color Balance & Castability Deep-Dive");
    expect(md).toContain("### Opening Hand Simulator (7-Card & 1 Free Commander London Mulligan)");
    expect(md).toContain("### Early-Game Spell Velocity");
    expect(md).toContain("## 4. Functional Roles, Interaction Suite, Tutors & Closers");
    expect(md).toContain("## 5. Game Plan & Feasibility Timelines");
    expect(md).not.toContain("### Expected Turn-6 Board Presence Templates");
    expect(md).toContain("## 6. Combos, Synergy Network & Anti-Synergy Analysis");
    expect(md).toContain("## 7. Matchup Vulnerabilities, Structural Diagnostics & Tuning Focus");
    expect(md).toContain("## 8. Full Deck Analytical Directory (Player-Safe)");
    expect(md).toContain("### Six-Dimension Profile & Quantitative Drivers");
    expect(md).not.toContain("weightedTotal");
    expect(md).not.toContain("cardScoreBaseline10");
  });

  it("segregates rejected/infeasible combos out of confirmedCombos and computes clean single-trigger Bracket downshift lever", async () => {
    const { basic, advanced } = createModule3Fixture({
      includeCombo: false,
      includeGameChanger: true,
      includeExtraTurn: false,
    });
    const reviewPackage = buildValidReviewPackage(basic, advanced);
    const { handoff: m3 } = await runReviewEvaluationWorkflowV2({ basic, advanced, reviewPackage });

    const report = composePlayerReportV2({
      basic,
      advanced,
      reviewHandoff: m3,
      policy: REPORT_POLICY_V2,
    });

    expect(report.assessments.bracket.floorBracket).toBe(3);
    const gcLever = report.assessments.bracket.adjustmentLevers.find(
      (l) => l.category === "game-changers",
    );
    expect(gcLever).toBeDefined();
    expect(gcLever!.currentFloorBracket).toBe(3);
    expect(gcLever!.projectedFloorIfRemoved).toBe(1);
    expect(gcLever!.summary).toContain("lowers the objective Bracket floor from 3 to 1");
  });

  it("accepts grounded narrative packages and strictly rejects hallucinated oracleIds or altered power/Bracket figures", async () => {
    const { basic, advanced } = createModule3Fixture({ includeCombo: true });
    const reviewPackage = buildValidReviewPackage(basic, advanced);
    const { handoff: m3 } = await runReviewEvaluationWorkflowV2({ basic, advanced, reviewPackage });
    const baseReport = composePlayerReportV2({
      basic,
      advanced,
      reviewHandoff: m3,
      policy: REPORT_POLICY_V2,
    });

    const validNarrative: ReportNarrativePackage = {
      schemaVersion: "ReportNarrativePackage@1",
      provenance: {
        executionKind: "offline-fixture",
        authorId: "test-author",
        modelLabel: "grounded-fixture",
        productionPublished: false,
        generatedAt: "2026-11-25T19:00:00Z",
      },
      snapshotHash: basic.snapshot.contentHash,
      executiveSummary: "Enchantment value deck with an active two-card combo finish.",
      playPatternNotes: ["Focus on protecting the early enchantment draw engine."],
      citedOracleIds: [basic.snapshot.commanders[0].oracleId],
      citedRouteIds: baseReport.evidenceIndex.confirmedComboRouteIds.slice(0, 1),
      citedDiagnosticIds: baseReport.evidenceIndex.diagnosticIds.slice(0, 1),
      citedPowerPointEstimate: baseReport.assessments.power.pointEstimate,
      citedRecommendedBracket: baseReport.assessments.bracket.recommendedBracket,
    };

    const withNarrative = composePlayerReportV2({
      basic,
      advanced,
      reviewHandoff: m3,
      policy: REPORT_POLICY_V2,
      optionalNarrative: validNarrative,
    });
    expect(withNarrative.optionalNarrative.mode).toBe("grounded-narrative");
    expect(renderReportMarkdownV2(withNarrative)).toContain("## 9. Narrative Commentary");

    // Hallucinated oracleId rejected.
    expect(() =>
      validateGroundedNarrative(baseReport, {
        ...validNarrative,
        citedOracleIds: ["00000000-0000-4000-8000-ffffffffffff"],
      }),
    ).toThrow(/ungrounded narrative oracleId/i);

    // Contradicted power score rejected.
    expect(() =>
      validateGroundedNarrative(baseReport, {
        ...validNarrative,
        citedPowerPointEstimate: Math.min(10, baseReport.assessments.power.pointEstimate + 1.5),
      }),
    ).toThrow(/narrative power mismatch/i);

    // Contradicted Bracket rejected.
    expect(() =>
      validateGroundedNarrative(baseReport, {
        ...validNarrative,
        citedRecommendedBracket: baseReport.assessments.bracket.recommendedBracket === 5 ? 1 : 5,
      }),
    ).toThrow(/narrative Bracket mismatch/i);
  });

  it("P-51@2.1.0 preserves tied Bracket floor levers, uses effective tapped-land & synergyCoreStrength drivers, and filters absorbed synergy themes/chains", async () => {
    const { basic, advanced } = createModule3Fixture({
      includeCombo: true,
      includeGameChanger: true,
      includeExtraTurn: false,
      includeAntiSynergy: true,
    });
    const reviewPackage = buildValidReviewPackage(basic, advanced);
    const { handoff: m3 } = await runReviewEvaluationWorkflowV2({ basic, advanced, reviewPackage });

    const report = composePlayerReportV2({
      basic,
      advanced,
      reviewHandoff: m3,
      policy: REPORT_POLICY_V2,
    });

    expect(report.nodeVersion).toBe("2.3.0");
    // Both tied Bracket-3 triggers (game-changers AND late-two-card-combos) produce explicit levers when floor is 3
    if (
      report.assessments.bracket.floorBracket === 3 &&
      report.assessments.bracket.activeTwoCardComboCount > 0
    ) {
      expect(
        report.assessments.bracket.adjustmentLevers.some((l) => l.category === "game-changers"),
      ).toBe(true);
      expect(
        report.assessments.bracket.adjustmentLevers.some(
          (l) => l.category === "late-two-card-combos",
        ),
      ).toBe(true);
    }
    // Speed driver uses accurate "effective tapped-land share" label; Win Condition driver reports core engine strength
    const speedExp = report.assessments.power.dimensionExplanations.find(
      (d) => d.dimension === "speed",
    )!;
    const winExp = report.assessments.power.dimensionExplanations.find(
      (d) => d.dimension === "winConditionQuality",
    )!;
    expect(speedExp.drivers.some((d) => d.includes("effective tapped-land share"))).toBe(true);
    expect(winExp.drivers.some((d) => d.includes("core engine strength"))).toBe(true);
    // All surfaced synergy themes have activeSupportCount > 0 (100%-combo-absorbed groups omitted)
    expect(report.mechanismsAndCombos.synergyThemes.every((t) => t.activeSupportCount > 0)).toBe(
      true,
    );
  });

  it("P-51/P-52 formats granular S-21@7.0.0 event labels cleanly and merges same-(family, target) sub-event groups", () => {
    expect(formatMechanismEventLabel("multiplier-synergy", "damage-x")).toBe("Damage Multiplier");
    expect(formatMechanismEventLabel("multiplier-synergy", "mana-x")).toBe("Mana Multiplier");
    expect(formatMechanismEventLabel("token-to-payoff", "lord:creature-buff")).toBe(
      "Tribal / Keyword Lord",
    );
    expect(formatMechanismEventLabel("draw-or-life-payoff", "discard:cycling")).toBe(
      "Cycling / Discard Payoff",
    );
    expect(formatMechanismEventLabel("draw-or-life-payoff", "life-lost:pay-or-lose")).toBe(
      "Life-Loss Payoff",
    );
    expect(formatMechanismEventLabel("flash-or-topdeck-synergy", "topdeck:miracle-setup")).toBe(
      "Miracle Top-Deck Setup",
    );
    expect(formatMechanismEventLabel("zone-supply", "gy:surveil-supplies-graveyard")).toBe(
      "Surveil → Graveyard Supply",
    );
    expect(formatMechanismEventLabel("counter-synergy", "counter:oil")).toBe("Oil Counter Synergy");
    expect(formatMechanismEventLabel("stax-self-conflict", "untap-lock")).toBe(
      "Symmetric Untap Lock",
    );
    expect(formatMechanismEventLabel("cast-trigger", "cast-from:exile")).toBe(
      "Cast-from-Exile Trigger",
    );
    expect(formatMechanismEventLabel("cast-trigger", "spell-cast")).toBe("Cast Trigger");
  });
});
