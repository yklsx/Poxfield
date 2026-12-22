import { REPORT_WORKFLOW_V30, REPORT_WORKFLOW_V31 } from "../workflow-v2";
import { describe, expect, it } from "vitest";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { runReviewEvaluationWorkflowV2 } from "../../03-review-and-evaluation";
import { runCurrentReviewEvaluationWorkflow } from "../../03-review-and-evaluation";
import { createReviewedContextFixture } from "../../03-review-and-evaluation/__tests__/review-context-fixtures";
import { basicAnalysisHandoffV7Schema } from "../../01-basic-analysis/basic-v2";
import {
  buildValidReviewPackage,
  createModule3Fixture,
} from "../../03-review-and-evaluation/__tests__/test-fixtures";
import {
  REPORT_POLICY_V2,
  assertMarkdownPrivacySafe,
  buildAssistantAnalysisPackV2,
  composePlayerReportV2,
  renderReportMarkdownV2,
  runReportAndAssistantPackageWorkflowV2,
  runCurrentReportAndAssistantPackageWorkflow,
} from "../index";

describe("Module 4 V2 Node Optimizations (A2-b, H1-a, B3/B4-a, E1/E2-a, D1/D3, H2/H3/H4/H5, Zero-Jargon Gate)", () => {
  it("H1-a, B4-a, A2-b & Option A: renders merged T1-T6 mana table, single-column bottlenecks, compressed velocity, Option A archetype, R-43 playerSummary, and retires Board-State Context & boardTemplates", async () => {
    const { basic, advanced } = createModule3Fixture({
      includeCombo: true,
      includeGameChanger: true,
      includeCardScores: true,
    });
    advanced.archetypeClassification = {
      schemaVersion: "ArchetypeClassification@2",
      primaryStyle: "Engine",
      primaryTheme: "enchantress",
      primaryLabel: "Enchantress / Rooms",
      runnerUpStyle: "Engine",
      runnerUpTheme: "rooms",
      runnerUpLabel: "Rooms",
      clarity: "strong",
      styleShares: { Aggro: 0.05, Engine: 0.85, Control: 0.05, Combo: 0.05 },
      dominantCreatureType: null,
      topThemes: [
        {
          style: "Engine",
          theme: "enchantress",
          label: "Enchantress",
          points: 100,
          supportingOracleIds: [basic.cardFacts[0].oracleId],
        },
        {
          style: "Engine",
          theme: "rooms",
          label: "Rooms",
          points: 62,
          supportingOracleIds: [basic.cardFacts[1].oracleId],
        },
      ],
    };
    advanced.basicHandoffHash = hash(basic);

    const { handoff: m3 } = await runReviewEvaluationWorkflowV2({
      basic,
      advanced,
      reviewPackage: buildValidReviewPackage(basic, advanced),
    });

    const { handoff } = await runReportAndAssistantPackageWorkflowV2({
      basic,
      advanced,
      reviewHandoff: m3,
      policy: REPORT_POLICY_V2,
    });
    const { report, reportMarkdown: md, assistantPack } = handoff;

    // A2-b: boardTemplates retired from BOTH P-51 & P-52, and Board-State Context removed from Markdown
    expect("boardTemplates" in report.gamePlan).toBe(false);
    expect("boardPresenceNotes" in report.gamePlan).toBe(false);
    expect("boardTemplates" in assistantPack.feasibilityProfile).toBe(false);
    expect(md).not.toContain("### Board-State Context");

    // Option A Archetype + R-43 playerSummary
    expect(report.archetypeProfile.primaryArchetype).toBe("Enchantress / Rooms");
    expect(report.archetypeProfile.primaryStyle).toBe("Engine");
    expect(report.archetypeProfile.primaryArchetype).not.toContain("Midrange");
    expect(report.assessments.confidence.playerSummary).toBeDefined();
    expect(md).toContain("**Enchantress / Rooms** *(Engine)*");
    expect(md).toContain("completeness and stability");

    // H1-a: Single merged Turns 1-6 table replaces two separate old tables
    expect(md).toContain("### Turns 1–6 Land Drops & Expected Mana Timeline");
    expect(md).toContain(
      "| Turn | Land Drop % | Expected Lands | Fast Mana Bonus | Expected Total Mana | Commander / Curve Window |",
    );
    expect(md).not.toContain("### Land Base Tempo & Turn 1–5 Land Drop Probabilities");
    expect(md).not.toContain(
      "### Expected Mana Timeline (Turns 1–6) & Commander Deployment Windows",
    );

    // B4-a: Single On-Curve % column in bottlenecks & compressed single-sentence velocity
    if (report.manaBaseAnalysis.castabilityBottlenecks.length > 0) {
      expect(md).toContain("| Card | Cost | Target Turn | On-Curve % |");
      expect(md).not.toContain("| Land-Only | Tapped-Adj | Producer-Aware |");
    }
    expect(md).not.toContain("| Turn | Spells Reliably Castable (>=70%) |");

    // E2-a: Collapsible community Spellbook steps with disclaimer
    expect(md).toContain(
      "<details><summary>Community Spellbook reference steps (unedited)</summary>",
    );
    expect(md).toContain("unedited community notes from Commander Spellbook");
  });

  it("D1 & H3: surfaces bidirectional synergy anchors with zero score leakage and protects engine multipliers + high-copy engines from Flex / Trim Slots & swap candidates", async () => {
    const { basic, advanced } = createModule3Fixture({
      includeCombo: false,
      includeCardScores: false,
    });
    const nonlands = basic.cardFacts.filter(
      (f) => !f.faces[0].cardTypes.includes("Land") && f.zone === "main",
    );
    const multiplierFact = nonlands[0];
    const slimeFact = nonlands[1];
    multiplierFact.manaValue = 5;
    slimeFact.manaValue = 4;
    slimeFact.quantity = 22;
    const slimeSnap = basic.snapshot.mainboard.find((c) => c.oracleId === slimeFact.oracleId);
    if (slimeSnap) slimeSnap.quantity = 22;

    // Clear roles so these cards would otherwise look like "no core role, MV >= 4" cut candidates!
    basic.capabilityFeatures.roles = basic.capabilityFeatures.roles.filter(
      (r) => r.oracleId !== multiplierFact.oracleId && r.oracleId !== slimeFact.oracleId,
    );
    advanced.mechanisms.anchors = [
      {
        oracleId: multiplierFact.oracleId,
        anchorRole: "engine-multiplier",
        activeEdgeCount: 1,
        weightedSupportCopies: 22,
        topFamilies: ["multiplier-synergy"],
      },
    ];
    advanced.basicHandoffHash = hash(basic);

    const { handoff: m3 } = await runReviewEvaluationWorkflowV2({
      basic,
      advanced,
      reviewPackage: buildValidReviewPackage(basic, advanced),
    });

    const report = composePlayerReportV2({
      basic,
      advanced,
      reviewHandoff: m3,
      policy: REPORT_POLICY_V2,
    });
    const pack = buildAssistantAnalysisPackV2({
      basic,
      advanced,
      reviewHandoff: m3,
      policy: REPORT_POLICY_V2,
    });
    const md = renderReportMarkdownV2(report);

    // D1: Anchors surfaced in both P-51 & P-52 with zero numeric edge score fields
    expect(
      report.mechanismsAndCombos.synergyAnchors?.some(
        (a) => a.card.oracleId === multiplierFact.oracleId,
      ),
    ).toBe(true);
    expect(
      pack.retainedMechanisms.synergyAnchors?.some(
        (a) => a.card.oracleId === multiplierFact.oracleId,
      ),
    ).toBe(true);
    expect(md).toContain("### Core Synergy Anchors");
    expect(md).toContain("Engine Multiplier");
    expect(JSON.stringify(report.mechanismsAndCombos.synergyAnchors)).not.toContain(
      "candidateScore",
    );

    // H3: Neither multiplier anchor NOR 22x multi-copy engine appears in Flex / Trim Slots or structuralSwapCandidates
    const flexLine = md.split("\n").find((l) => l.includes("Potential Flex / Trim Slots")) ?? "";
    expect(flexLine).not.toContain(multiplierFact.name);
    expect(flexLine).not.toContain(slimeFact.name);

    const swapTarget = pack.goalActionCatalog.structuralSwapCandidates.find(
      (t) => t.targetId === "goal:swap:off-plan-high-mv",
    );
    const swapIds = new Set((swapTarget?.cards ?? []).map((c) => c.oracleId));
    expect(swapIds.has(multiplierFact.oracleId)).toBe(false);
    expect(swapIds.has(slimeFact.oracleId)).toBe(false);
  });

  it("H4: populates non-empty Rule of Law keyExposedCards even when confirmedCombos === 0", async () => {
    const { basic, advanced } = createModule3Fixture({ includeCombo: false });
    const nonlands = basic.cardFacts.filter((f) => !f.faces[0].cardTypes.includes("Land"));
    basic.capabilityFeatures.fineRoles = nonlands.slice(0, 6).map((f, idx) => ({
      entryId: hash(`rol-fr-${idx}`),
      oracleId: f.oracleId,
      zone: f.zone,
      quantity: f.quantity,
      majorCategory: "mana-acceleration" as const,
      fineRole: "ritual-burst" as const,
      repeatable: false,
      efficiencyHint: "active" as const,
      evidenceSource: "rule-pattern" as const,
    }));
    advanced.basicHandoffHash = hash(basic);

    const { handoff: m3 } = await runReviewEvaluationWorkflowV2({
      basic,
      advanced,
      reviewPackage: buildValidReviewPackage(basic, advanced),
    });

    const report = composePlayerReportV2({
      basic,
      advanced,
      reviewHandoff: m3,
      policy: REPORT_POLICY_V2,
    });
    expect(report.mechanismsAndCombos.confirmedCombos.length).toBe(0);
    const rolAxis = report.vulnerabilityProfile.hateAxes.find(
      (a) => a.axis === "stack-and-rule-of-law",
    )!;
    expect(rolAxis.keyExposedCards.length).toBeGreaterThan(0);
  });

  it("C2 & Zero-Dev-Jargon Gate: blocks raw schema identifiers, unprojected intrinsic capability jargon, retired Board-State Context, and raw hashes in player Markdown", () => {
    expect(() =>
      assertMarkdownPrivacySafe(
        "Note: 4.5% of intrinsic capability expressions were not projected into structured features.",
      ),
    ).toThrow(/hygiene violation/i);
    expect(() =>
      assertMarkdownPrivacySafe("Source: BasicAnalysisHandoff@8 and SynergyBaseScorePolicy@1"),
    ).toThrow(/hygiene violation/i);
    expect(() =>
      assertMarkdownPrivacySafe("### Board-State Context\n- Turn 6 median board"),
    ).toThrow(/hygiene violation/i);
    expect(() =>
      assertMarkdownPrivacySafe(
        "Combo route combo-route-v2:a01ff3ba25c5b5723d36c56a80116571 failed.",
      ),
    ).toThrow(/hygiene violation/i);
    expect(() =>
      assertMarkdownPrivacySafe("## 1. Rule 0 Pre-Game Summary\nClean English player prose."),
    ).not.toThrow();
  });
});

it("routes BasicHandoff@7 provisional role values through the current review and report entry", async () => {
  const fixture = createReviewedContextFixture({
    withTriggeredDrawRole: "Sylvan Library",
    withTutorRole: "Chord of Calling",
  });
  const legacyCandidate = structuredClone(fixture.basic) as unknown as Record<string, any>;
  delete legacyCandidate.roleEffectiveness;
  legacyCandidate.schemaVersion = "BasicAnalysisHandoff@7";
  legacyCandidate.capabilityFeatures.schemaVersion = "BasicCapabilityFeatures@2";
  legacyCandidate.capabilityFeatures.rolePolicyVersion = "BasicRolePolicy@2";
  legacyCandidate.staticSearchPools = legacyCandidate.staticSearchPools.map(
    ({ searchBinding: _binding, ...pool }: Record<string, unknown>) => pool,
  );
  const basic = basicAnalysisHandoffV7Schema.parse(legacyCandidate);
  const advanced = { ...structuredClone(fixture.advanced), basicHandoffHash: hash(basic) };
  const reviewPackage = buildValidReviewPackage(basic, advanced);
  const legacyReview = await runReviewEvaluationWorkflowV2({ basic, advanced, reviewPackage });
  const review = await runCurrentReviewEvaluationWorkflow({ basic, advanced, reviewPackage });

  expect(review.handoff.publicSummary.versions.workflowVersion).toBe("44.0.0");
  expect(legacyReview.handoff.internal.jointFeasibility.nodeVersion).not.toBe("2.67.0");
  expect(review.handoff.internal.jointFeasibility.nodeVersion).toBe("2.67.0");
  expect(review.handoff.internal.powerEstimate.nodeVersion).toBe("2.12.0");
  expect(review.handoff.internal.evidenceConfidence.nodeVersion).toBe("2.41.0");
  expect(review.handoff.internal.evidenceConfidence.playerSummary).toContain(
    "provisional text-based references",
  );
  expect(
    hash(
      review.handoff.internal.jointFeasibility.diagnostics.filter(
        (row) => row.category === "role-adequacy",
      ),
    ),
  ).not.toBe(
    hash(
      legacyReview.handoff.internal.jointFeasibility.diagnostics.filter(
        (row) => row.category === "role-adequacy",
      ),
    ),
  );
  const numeric = review.handoff.internal.featureVector.numericRoleEvaluation;
  expect(numeric?.workflowBindingHash).toBeTruthy();
  expect(numeric?.coverage.requested).toBeGreaterThan(0);
  expect(numeric?.coverage.provisional).toBeGreaterThan(0);
  expect(
    review.handoff.internal.featureVector.roleSummary?.contributions.some((contribution) =>
      numeric?.scores.some(
        (score) =>
          score.oracleId === contribution.oracleId && score.channel === contribution.channel,
      ),
    ),
  ).toBe(true);
  expect(review.executionOrder).toContain("R-40");

  const report = await runCurrentReportAndAssistantPackageWorkflow({
    basic,
    advanced,
    reviewHandoff: review.handoff,
  });
  expect(report.executionOrder).toEqual(
    expect.arrayContaining(["M4-INPUT", "P-51", "P-52", "M4-HANDOFF"]),
  );
  expect(report.handoff.privacyVerifiedZeroLeaks).toBe(true);
  expect(report.handoff.assistantPack.versions.workflowVersion).toBe("44.0.0");
});

it("prefers the reviewed final archetype over the module-two candidate", async () => {
  const { basic, advanced } = createModule3Fixture({ includeCombo: true });
  basic.cardFacts[0].keywords = ["Storm"];
  basic.cardFacts[1].keywords = ["Storm"];
  advanced.basicHandoffHash = hash(basic);
  const { handoff: reviewHandoff } = await runReviewEvaluationWorkflowV2({
    basic,
    advanced,
    reviewPackage: buildValidReviewPackage(basic, advanced),
  });
  Object.assign(reviewHandoff.publicSummary, {
    archetype: {
      primaryStyle: "Combo",
      primaryTheme: "combo",
      primaryLabel: "Combo",
      secondaryThemes: [{ style: "Engine", theme: "enchantress", label: "Enchantress" }],
    },
  });
  const report = composePlayerReportV2({
    basic,
    advanced,
    reviewHandoff,
    policy: REPORT_POLICY_V2,
  });
  expect(report.archetypeProfile.primaryArchetype).toBe("Combo");
  expect(report.archetypeProfile.primaryStyle).toBe("Combo");
  expect(report.archetypeProfile.themeTags.some((tag) => /storm/i.test(tag))).toBe(false);
  expect(report.archetypeProfile.secondaryArchetypes).toContain("Enchantress");
});

it("keeps the equipment report declaration distinct from the scheduled-source predecessor", () => {
  expect(REPORT_WORKFLOW_V31.version).not.toBe(REPORT_WORKFLOW_V30.version);
});
