import { describe, expect, it } from "vitest";
import accessFixture from "../../01-basic-analysis/__fixtures__/role-access-fixture.json";
import costFixture from "../../01-basic-analysis/__fixtures__/role-cost-fixture.json";
import { buildRoleEvidence } from "../../01-basic-analysis/roles/role-evidence";
import { summarizeRoleEffectiveness } from "../roles/role-effectiveness";
import { projectConditionalSupportWindows } from "../kernel/plan-window-state";
import { assessEvidenceConfidenceV2 } from "../evaluation/evidence-confidence-v2";
import { aggregateDeckFeaturesV2 } from "../evaluation/feature-aggregate-v2";
import { evaluatePowerV3 } from "../evaluation/structural-power/power-estimate";
import { buildFinalLedgerV2 } from "../audit/final-ledger-v2";
import { analyzeJointFeasibility } from "../feasibility/joint-feasibility";
import { validateOnlineReviewV2 } from "../audit/review-audit";
import {
  ATTRIBUTION_POLICY_V1,
  EVIDENCE_CONFIDENCE_POLICY_V2,
  FEASIBILITY_POLICY_V1,
  HEURISTIC_POWER_POLICY_V3,
  createDefaultModule3PolicyBundle,
} from "../policies";
import { alignModule3Inputs } from "../workflow-v2";
import { evidenceConfidenceAssessmentV2Schema } from "../contracts";
import { createModule3Fixture, buildValidReviewPackage } from "./test-fixtures";
import {
  roleUseCoverageSchema,
  conditionalWindowCoverageSchema,
  summarizeConditionalWindowCoverage,
} from "../kernel/calculation-coverage";

const source = costFixture.CEDH01 as unknown as Parameters<typeof buildRoleEvidence>[0];
const summary = () =>
  summarizeRoleEffectiveness({ ...source, roleEffectiveness: buildRoleEvidence(source) });
const confidencePolicy = {
  ...EVIDENCE_CONFIDENCE_POLICY_V2,
  version: "2.1.0",
  calculationCoverage: {
    policyVersion: "CalculationCoveragePolicy@1" as const,
    projectionAggregation: "minimum" as const,
  },
};
function baseEvaluation() {
  const { basic, advanced } = createModule3Fixture();
  const ledger = buildFinalLedgerV2(
    advanced,
    validateOnlineReviewV2(basic, advanced, buildValidReviewPackage(basic, advanced)),
  );
  const feasibility = analyzeJointFeasibility(basic, advanced, ledger, FEASIBILITY_POLICY_V1);
  const featureVector = aggregateDeckFeaturesV2(
    basic,
    advanced,
    ledger,
    feasibility,
    ATTRIBUTION_POLICY_V1,
  );
  const powerEstimate = evaluatePowerV3({
    basic,
    advanced,
    ledger,
    feasibility,
    featureVector,
    policy: HEURISTIC_POWER_POLICY_V3,
  }).powerEstimate;
  return {
    ledger,
    feasibility,
    featureVector,
    powerEstimate,
    powerPolicy: HEURISTIC_POWER_POLICY_V3,
  };
}
describe("calculation coverage versus reading card semantics", () => {
  it("counts known zero card advantage as quantified and never counts two channels as two uses", () => {
    const source = accessFixture as unknown as Parameters<typeof buildRoleEvidence>[0];
    const evidence = buildRoleEvidence(source);
    const coverage = summarizeRoleEffectiveness({
      ...source,
      roleEffectiveness: evidence,
    }).roleCoverage;
    expect(coverage).toBeDefined();
    expect(coverage.quantifiedUseCount).toBe(coverage.expectedUseCount);
    expect(coverage.quantificationCoverage).toBe(1);
    expect(
      evidence.contributions.some(
        (row) => row.channel === "hand-replenishment" && row.baseEffectiveness === 0,
      ),
    ).toBe(true);
    const duplicated = summarizeRoleEffectiveness({
      ...source,
      roleEffectiveness: {
        ...evidence,
        contributions: [...evidence.contributions, ...evidence.contributions],
      },
    }).roleCoverage;
    expect(duplicated).toEqual(coverage);
  });
  it("keeps a paid mode quantified while its unevaluated free alternative stays a separate use", () => {
    const coverage = summary().roleCoverage;
    expect(coverage).toBeDefined();
    expect(coverage.uses.filter((use) => use.kind === "conditional-payment")).toHaveLength(2);
    expect(
      coverage.uses
        .filter((use) => use.kind === "conditional-payment")
        .every((use) => !use.quantified),
    ).toBe(true);
    expect(coverage.quantificationCoverage).toBeLessThan(1);
    expect(coverage.quantifiedUseCount).toBeGreaterThan(0);
  });
  it("does not claim complete coverage merely because intrinsic expression projection is complete", () => {
    const base = baseEvaluation();
    const featureVector = {
      ...base.featureVector,
      roleSummary: summary(),
      features: { ...base.featureVector.features, unprojectedCapabilityRatio: 0 },
    };
    const result = assessEvidenceConfidenceV2({
      ...base,
      featureVector,
      confidencePolicy,
      feasibility: {
        ...base.feasibility,
        supportWindowAnalysis: projectConditionalSupportWindows(source, []),
      },
    });
    expect(result.nodeVersion).toBe("2.4.0");
    expect(result.components.projectionCoverage).toBe(
      featureVector.roleSummary.roleCoverage.quantificationCoverage,
    );
    expect(result.calculationCoverage?.roleEvaluation.unquantifiedUseCount).toBeGreaterThan(0);
    expect(result.playerSummary).toContain("conditional card functions");
    expect(result.playerSummary).not.toContain("High evidence coverage across");
  });
  it("fails on missing required coverage rather than silently upgrading a legacy result", () => {
    const base = baseEvaluation();
    expect(() => assessEvidenceConfidenceV2({ ...base, confidencePolicy })).toThrow(
      /role.*coverage/i,
    );
    const featureVector = { ...base.featureVector, roleSummary: summary() };
    expect(() => assessEvidenceConfidenceV2({ ...base, featureVector, confidencePolicy })).toThrow(
      /window.*coverage/i,
    );
    const legacy = assessEvidenceConfidenceV2({
      ...base,
      confidencePolicy: EVIDENCE_CONFIDENCE_POLICY_V2,
    });
    expect(legacy.nodeVersion).toBe("2.3.0");
    expect(legacy.calculationCoverage).toBeUndefined();
    const fixture = createModule3Fixture();
    expect(() =>
      alignModule3Inputs({
        ...fixture,
        policies: createDefaultModule3PolicyBundle(true),
        reviewPackage: null,
        playerIntent: null,
      }),
    ).toThrow(/coverage policy/i);
  });
  it("counts a proved negative window as evaluated and rejects contradictory coverage", () => {
    const coverage = summarizeConditionalWindowCoverage({
      frames: [
        { supported: true, unsupported: false },
        { supported: false, unsupported: false },
        { supported: false, unsupported: true },
      ],
    });
    expect(coverage).toMatchObject({
      expectedProbeCount: 3,
      evaluatedProbeCount: 2,
      positiveProbeCount: 1,
      negativeProbeCount: 1,
      unsupportedProbeCount: 1,
    });
    expect(() =>
      summarizeConditionalWindowCoverage({ frames: [{ supported: true, unsupported: true }] }),
    ).toThrow(/contradictory/i);
    expect(
      conditionalWindowCoverageSchema.safeParse({ ...coverage, evaluatedProbeCount: 3 }).success,
    ).toBe(false);
    const role = summary().roleCoverage;
    expect(
      roleUseCoverageSchema.safeParse({ ...role, quantifiedUseCount: role.expectedUseCount })
        .success,
    ).toBe(false);
  });
  it("requires coverage for the declared new node version and forbids relabeling legacy output", () => {
    const base = baseEvaluation();
    const legacy = assessEvidenceConfidenceV2({
      ...base,
      confidencePolicy: EVIDENCE_CONFIDENCE_POLICY_V2,
    });
    expect(
      evidenceConfidenceAssessmentV2Schema.safeParse({ ...legacy, nodeVersion: "2.4.0" }).success,
    ).toBe(false);
    const current = assessEvidenceConfidenceV2({
      ...base,
      confidencePolicy,
      featureVector: { ...base.featureVector, roleSummary: summary() },
      feasibility: {
        ...base.feasibility,
        supportWindowAnalysis: projectConditionalSupportWindows(source, []),
      },
    });
    expect(
      evidenceConfidenceAssessmentV2Schema.safeParse({ ...current, nodeVersion: "2.3.0" }).success,
    ).toBe(false);
  });
});
