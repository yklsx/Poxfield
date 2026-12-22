import { runReportAndAssistantPackageWorkflowV3 } from "../../04-report/workflow-v2";
import { basicAnalysisHandoffV9Schema } from "../../01-basic-analysis/basic-v2";
import { buildRoleEvidence } from "../../01-basic-analysis/roles/role-evidence";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { describe, expect, it } from "vitest";
import {
  REVIEW_WORKFLOW_V2,
  runReviewEvaluationWorkflowV2,
  runReviewEvaluationWorkflowV3,
} from "../workflow-v2";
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
      expect.arrayContaining([
        "M3-INPUT",
        "A-31",
        "A-32",
        "D-14",
        "R-40",
        "R-41",
        "R-42",
        "R-43",
        "M3-HANDOFF",
      ]),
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
    const { basic, advanced } = createModule3Fixture({
      includeCardScores: true,
      includeGameChanger: true,
    });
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

    const runA = await runReviewEvaluationWorkflowV2({
      basic,
      advanced,
      reviewPackage,
      policies: policiesA,
    });
    const runB = await runReviewEvaluationWorkflowV2({
      basic,
      advanced,
      reviewPackage,
      policies: policiesB,
    });

    expect(runA.handoff.internal.powerEstimate.pointEstimate).not.toBe(
      runB.handoff.internal.powerEstimate.pointEstimate,
    );
    expect(runA.handoff.internal.bracketAssessment).toEqual(
      runB.handoff.internal.bracketAssessment,
    );
  });
});

it("runs the explicit role-aware workflow with v9 identity and keeps legacy entry strict", async () => {
  const fixture = createModule3Fixture({ includeTutorPool: false });
  const base = {
    ...fixture.basic,
    capabilityFeatures: {
      ...fixture.basic.capabilityFeatures,
      schemaVersion: "BasicCapabilityFeatures@4",
      rolePolicyVersion: "BasicRolePolicy@4",
      roles: [],
    },
  };
  const basic = basicAnalysisHandoffV9Schema.parse({
    ...base,
    schemaVersion: "BasicAnalysisHandoff@9",
    roleEffectiveness: buildRoleEvidence(base as Parameters<typeof buildRoleEvidence>[0]),
  });
  // This isolated contract fixture explicitly binds its synthetic downstream input to the new handoff.
  const advanced = { ...fixture.advanced, basicHandoffHash: hash(basic) };
  const reviewPackage = buildValidReviewPackage(basic, advanced);
  await expect(
    runReviewEvaluationWorkflowV3({
      basic,
      advanced,
      reviewPackage,
      policies: createDefaultModule3PolicyBundle(),
    }),
  ).rejects.toThrow(/coverage policy/i);
  const result = await runReviewEvaluationWorkflowV3({ basic, advanced, reviewPackage });
  expect(result.handoff.internal.basicHandoffHash).toBe(hash(basic));
  expect(result.handoff.internal.powerEstimate.nodeVersion).toBe("2.5.0");
  expect(result.handoff.internal.evidenceConfidence.nodeVersion).toBe("2.4.0");
  expect(result.handoff.internal.evidenceConfidence.policyVersion).toBe("2.1.0");
  expect(
    result.handoff.internal.evidenceConfidence.calculationCoverage?.roleEvaluation,
  ).toBeDefined();
  expect(result.handoff.internal.featureVector.nodeVersion).toBe("2.4.0");
  expect(result.handoff.internal.jointFeasibility.nodeVersion).toBe("1.4.0");
  expect(result.handoff.internal.jointFeasibility.deckWinLineReachability?.evaluationMethod).toBe(
    "dependent-family-marginal-bounds",
  );
  expect(result.handoff.internal.jointFeasibility.deckWinLineReachability?.precisionNote).toContain(
    "model-estimated",
  );
  const accessEvents =
    result.handoff.internal.jointFeasibility.deckWinLineReachability?.accessEventAnalysis;
  expect(accessEvents?.scope).toBe("sampled-component-access");
  expect(accessEvents?.timeline.map((point) => point.turn)).toEqual([5, 7, 10]);
  for (const point of accessEvents?.timeline ?? []) {
    expect(point.engine.naturalSourceUnion).toBeLessThanOrEqual(
      point.engine.eligibleTutorSourceUnion + 1e-12,
    );
    expect(point.winConverted.naturalSourceUnion).toBeLessThanOrEqual(
      point.winConverted.eligibleTutorSourceUnion + 1e-12,
    );
  }
  for (const point of result.handoff.internal.jointFeasibility.deckWinLineReachability?.timeline ??
    []) {
    expect(point.engineEstimate).toBe(point.engineLowerBound);
    expect(point.winConvertedEstimate).toBe(point.winConvertedLowerBound);
  }
  expect(result.handoff.internal.jointFeasibility.accessCoverage?.slotPolicyVersion).toBe(
    "SlotAccessPolicy@1",
  );
  expect(result.handoff.internal.jointFeasibility.supportWindowAnalysis?.scope).toBe(
    "single-ability-under-declared-resources",
  );
  for (const route of result.handoff.internal.jointFeasibility.comboFeasibilities) {
    for (const point of route.timeline) {
      if (point.acquisitionBounds) {
        expect(point.acquisitionProbability).toBeGreaterThanOrEqual(
          point.acquisitionBounds.lower - 0.0001,
        );
        expect(point.acquisitionProbability).toBeLessThanOrEqual(
          point.acquisitionBounds.upper + 0.0001,
        );
      }
    }
  }
  expect(result.handoff.internal.featureVector.features.handReplenishmentUnits).toBe(0);
  expect(result.handoff.internal.featureVector.roleSummary?.policyVersion).toBe(
    "RoleAggregationPolicy@2",
  );
  expect(
    result.handoff.publicSummary.diagnostics
      .filter((d) => d.category === "role-adequacy")
      .every((d) => !/contribution is [0-9]/.test(d.summary)),
  ).toBe(true);
  expect(result.handoff.publicSummary.versions.workflowVersion).toBe("3.0.0");
  expect(result.handoff.publicSummary.archetype).toBeDefined();
  const report = await runReportAndAssistantPackageWorkflowV3({
    basic,
    advanced,
    reviewHandoff: result.handoff,
  });
  expect(report.handoff.report.reportVersion).toBe("2.4.0");
  expect(report.handoff.report.archetypeProfile.primaryArchetype).toBe(
    result.handoff.publicSummary.archetype!.primaryLabel,
  );
  expect(JSON.stringify(report.handoff.assistantPack)).not.toContain("roleSummary");
  for (const output of [
    JSON.stringify(report.handoff.report),
    report.handoff.reportMarkdown,
    JSON.stringify(report.handoff.assistantPack),
  ]) {
    expect(
      /coverage index|Draw efficiency score|core engine strength|Curve mana readiness|Commander resilience: [\d.]+%|contribution is\s*[\d.]+|discounted share of/i.test(
        output,
      ),
    ).toBe(false);
  }
  expect(report.handoff.report.assessments.power.dimensions).toEqual(
    result.handoff.publicSummary.powerAssessment.dimensions,
  );
  // A synthetic downstream-only coverage scenario, never a semantic/Gate artifact.
  const contextualReview = structuredClone(result.handoff);
  contextualReview.internal.featureVector.roleSummary!.roleCoverage = {
    schemaVersion: "RoleUseCoverage@1",
    visibility: "internal",
    expectedUseCount: 1,
    quantifiedUseCount: 0,
    unquantifiedUseCount: 1,
    quantificationCoverage: 0,
    uses: [
      {
        useId: "synthetic-unknown-protection",
        oracleId: basic.cardFacts[0].oracleId,
        definitionId: "synthetic-definition",
        locator: "/abilities/0/instructions/0",
        kind: "protection-mode",
        quantified: false,
        evidenceIds: ["synthetic-evidence"],
        reasonCodes: ["redirection-requires-legal-target"],
      },
    ],
  };
  const contextualReport = await runReportAndAssistantPackageWorkflowV3({
    basic,
    advanced,
    reviewHandoff: contextualReview,
  });
  const resilience = contextualReport.handoff.report.assessments.power.dimensionExplanations.find(
    (row) => row.dimension === "resilience",
  )!;
  expect(resilience.drivers.join(" ")).toContain("require target or battlefield context");
  expect(resilience.drivers.join(" ")).not.toMatch(/0% coverage|no protection/i);
  await expect(runReviewEvaluationWorkflowV2({ basic, advanced, reviewPackage })).rejects.toThrow();
});
