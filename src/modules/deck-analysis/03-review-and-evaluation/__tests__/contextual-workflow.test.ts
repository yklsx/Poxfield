import { REPORT_POLICY_V2 } from "../../04-report/policies";
import {
  playerAnalysisReportV2Schema,
  assistantAnalysisPackSchema,
} from "../../04-report/contracts";
import * as reportWorkflow from "../../04-report/workflow-v2";
import {
  createPinnedRulesReference,
  createWorkspaceArtifactReader,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
import { describe, expect, it } from "vitest";
import * as workflow from "../workflow-v2";
import { createReviewedContextFixture } from "./review-context-fixtures";
import sourceFrameFixture from "../__fixtures__/readiness-window-fixture.json";
import { createSemanticArtifactHash as sourceFrameHash } from "@/lib/workflow/semantic-cache";
import { buildValidReviewPackage } from "./test-fixtures";
import {
  aggregateDeckFeaturesV2,
  computeContributionAttribution,
} from "../evaluation/feature-aggregate-v2";
import { analyzeJointFeasibility } from "../feasibility/joint-feasibility";
import { ATTRIBUTION_POLICY_V1, FEASIBILITY_POLICY_V1 } from "../policies";
import { deckFeatureVectorV2Schema } from "../contracts";
import { runReportAndAssistantPackageWorkflowV3 } from "../../04-report/workflow-v2";
import { buildReviewEvaluationHandoff } from "../handoff";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { createDefaultModule3PolicyBundle } from "../policies";

it("includes the declared variable-removal integration source without changing the population", () => {
  const f = createReviewedContextFixture({
    withTutorRole: "Demonic Tutor",
    withConditionalRemovalRole: true,
  });
  expect(f.basic.cardFacts.some((card) => card.name === "Toxic Deluge")).toBe(true);
  expect(f.basic.cardFacts.reduce((sum, card) => sum + card.quantity, 0)).toBe(100);
});

it("carries an actually deployed battlefield slot through the primary component workflow", async () => {
  // Source-schema counterfactual and offline audit fixture only; no assertion
  // that these altered members form a real combo or have independent approval.
  const f = createReviewedContextFixture({
      withComponentRole: "Scroll Rack",
      withTopLibraryRole: "Citadel",
      withPermanentTutorRole: "Spellseeker",
      withTutorRole: "Demonic Tutor",
      withResourceSources: ["Island", "Sol Ring"],
    }),
    body = f.basic.cardFacts.find((card) => card.name === "Scroll Rack")!,
    hand = f.basic.cardFacts.find((card) => card.name === "Demonic Tutor")!,
    candidate = structuredClone(
      sourceFrameFixture.knownCombos.retrieval.candidates.find(
        (candidate) => candidate.sourceRecordId === "742-1295",
      )!,
    ),
    old = candidate.candidateId,
    procedure = candidate.sourceProcedure,
    snapshotHash = f.basic.snapshot.contentHash;
  for (const [i, fact] of [body, hand].entries()) {
    const use = procedure.uses[i];
    use.name = fact.name;
    use.oracleId = { status: "present", value: fact.oracleId };
    use.zoneLocations = { status: "present", value: [i === 0 ? "B" : "H"] };
    use.battlefieldCardState = { status: "present", value: "" };
    candidate.components[i] = {
      ...candidate.components[i],
      oracleId: fact.oracleId,
      name: fact.name,
      sourceName: fact.name,
      sourceZoneLocations: use.zoneLocations,
      sourceUsedFace: use.usedFace,
      sourceMustBeCommander: use.mustBeCommander,
    };
  }
  procedure.manaNeeded = { status: "present", value: "" };
  procedure.easyPrerequisites = { status: "present", value: "" };
  procedure.notablePrerequisites = { status: "present", value: "" };
  procedure.requires = { status: "present", value: [] };
  procedure.description = { status: "present", value: "Declared source-schema component fixture." };
  const {
    provenance,
    recordContentHash,
    sourceEvidenceHash: _e,
    contentHash: _c,
    ...sourceBody
  } = procedure;
  procedure.contentHash = sourceFrameHash(sourceBody);
  procedure.sourceEvidenceHash = sourceFrameHash({ ...provenance, recordContentHash });
  candidate.deckSnapshotHash = snapshotHash;
  candidate.candidateId =
    "combo-candidate:" +
    sourceFrameHash({
      deckSnapshotHash: snapshotHash,
      sourceContentHash: candidate.sourceContentHash,
      sourceRecordId: procedure.recordId,
      procedureContentHash: procedure.contentHash,
      componentOracleIds: candidate.components.map((card) => card.oracleId),
      templateBindings: candidate.templateBindings,
    });
  const known = structuredClone(
    sourceFrameFixture.knownCombos,
  ) as unknown as typeof f.advanced.knownCombos;
  known.retrieval.deckSnapshotHash = snapshotHash;
  known.retrieval.candidates = [candidate as (typeof known.retrieval.candidates)[number]];
  known.retrieval.excludedTemplates = [];
  known.assessments = known.assessments
    .filter((assessment) => assessment.candidateId === old)
    .map((assessment) => ({ ...assessment, candidateId: candidate.candidateId }));
  known.routeGroups.routes = [
    {
      ...known.routeGroups.routes.find((route) => route.candidateIds.includes(old))!,
      routeId: "unit-component-source-route",
      components: [body.oracleId, hand.oracleId],
      candidateIds: [candidate.candidateId],
    },
  ];
  known.routeGroups.overlaps = [];
  f.advanced.knownCombos = known;
  const reader = createWorkspaceArtifactReader(process.cwd()),
    reference = createPinnedRulesReference({
      reader,
      manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
    }).reference,
    selection = {
      schemaVersion: "D14SamplingSelection@7",
      componentModel: "source-bound-inactive-bodies@2",
      tutorModel: "source-bound-permanent-and-spell@1",
      startingFrameModel: "source-bound-starting-frame@2",
      method: "declared-policy-sampling",
      seed: "primary-component-source-unit",
      sampleCount: 8,
      confidenceLevel: 0.95,
      intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
      manaSourcePolicy: "BoundManaSourcePolicy@3",
      permissionModel: "source-bound-shared-turn@1",
      budget: { perWindowMaximumTransitions: 100000, perWindowMaximumCompilerOperations: 1000000 },
    },
    params = {
      basic: f.basic,
      advanced: f.advanced,
      reviewPackage: buildValidReviewPackage(f.basic, f.advanced),
      sampledWindows: { reader, reference, selection },
    },
    before = hash(params);
  const output = await workflow.runReviewEvaluationWorkflowV19(params),
    sampled = output.handoff.internal.featureVector.sampledReadiness!;
  expect(
    sampled.actionCatalog.some(
      (row) =>
        row.kind === "component" && row.oracleId === body.oracleId && row.selectedForExecution,
    ),
  ).toBe(true);
  expect(
    sampled.routes.find((route) => route.routeId === "unit-component-source-route")!.status,
  ).toBe("estimated");
  const report = await reportWorkflow.runReportAndAssistantPackageWorkflowV11({
    basic: f.basic,
    advanced: f.advanced,
    reviewHandoff: output.handoff,
  });
  expect(report.handoff.privacyVerifiedZeroLeaks).toBe(true);
  expect(hash(params)).toBe(before);
  // The next consumer must use the same modeled component event numerically.
  const currentBasic = structuredClone(f.basic),
    currentAdvanced = structuredClone(f.advanced);
  currentBasic.roleEffectiveness = buildRoleEvidence(currentBasic, {
    topLibraryAccess: true,
    stackInteractions: true,
    lifecycleRoles: true,
    conditionalRoleReferences: true,
  });
  currentAdvanced.basicHandoffHash = hash(currentBasic);
  const current = await workflow.runReviewEvaluationWorkflowV24({
      ...params,
      basic: currentBasic,
      advanced: currentAdvanced,
      reviewPackage: buildValidReviewPackage(currentBasic, currentAdvanced),
    }),
    values = current.handoff.internal,
    vector = values.featureVector,
    receipt = vector.readinessConsumption!,
    row = receipt.routes.find((row) => row.routeId === "unit-component-source-route")!;
  expect(values.bracketAssessment.nodeVersion).toBe("2.4.0");
  expect(values.bracketAssessment.bracketTimingEvidence!.readinessEvaluationHash).toBe(
    receipt.evaluationHash,
  );
  expect(row.basis).toBe("modeled-readiness-reference");
  expect(row.referenceGrade).not.toBeNull();
  expect(receipt.source.sampledReportHash).toBe(hash(vector.sampledReadiness));
  const changed = structuredClone(values.jointFeasibility);
  for (const item of changed.comboFeasibilities) {
    item.turn5JointProbability = 1;
    item.turn7JointProbability = 1;
    item.turn10JointProbability = 1;
    item.earliestViableTurn = 1;
    item.typicalViableTurn = 1;
  }
  const plain = computeContributionAttribution(
      currentAdvanced,
      values.finalLedger,
      values.jointFeasibility,
      ATTRIBUTION_POLICY_V1,
      0,
      undefined,
      false,
      receipt,
    ),
    inflated = computeContributionAttribution(
      currentAdvanced,
      values.finalLedger,
      changed,
      ATTRIBUTION_POLICY_V1,
      1,
      undefined,
      false,
      receipt,
    );
  expect(inflated.activeComboRoutes).toEqual(plain.activeComboRoutes);
  expect(
    plain.activeComboRoutes.find((item) => item.routeId === row.routeId)!.rawValue,
  ).toBeGreaterThan(0);
  expect(values.powerEstimate.nodeVersion).toBe("2.9.0");
  const currentReport = await reportWorkflow.runReportAndAssistantPackageWorkflowV16({
    basic: currentBasic,
    advanced: currentAdvanced,
    reviewHandoff: current.handoff,
  });
  expect(currentReport.handoff.privacyVerifiedZeroLeaks).toBe(true);
  for (const path of currentReport.handoff.report.gamePlan.paths) {
    expect(path.feasibility.turn7JointProbability).toBeNull();
    expect(path.feasibility.typicalViableTurn).toBeNull();
  }
  for (const combo of currentReport.handoff.report.mechanismsAndCombos.confirmedCombos) {
    expect(combo.turn7JointProbability).toBeNull();
    expect(combo.typicalViableTurn).toBeNull();
  }
  expect(currentReport.handoff.report.mechanismsAndCombos.deckWinLineReachability).toBeUndefined();
  for (const combo of currentReport.handoff.assistantPack.retainedMechanisms.confirmedCombos)
    expect(combo.turn7JointProbability).toBeNull();
  const forgedReport = structuredClone(currentReport.handoff.report);
  forgedReport.gamePlan.paths[0].feasibility.turn7JointProbability = 1;
  expect(playerAnalysisReportV2Schema.safeParse(forgedReport).success).toBe(false);
  const forgedPack = structuredClone(currentReport.handoff.assistantPack);
  forgedPack.feasibilityProfile.paths[0].feasibility.turn7JointProbability = 1;
  expect(assistantAnalysisPackSchema.safeParse(forgedPack).success).toBe(false);
  expect(JSON.stringify(currentReport.handoff)).not.toMatch(
    /readinessConsumption|ReadinessValueEvaluation|availabilityScore|valueFactor/,
  );
}, 60000);
import { summarizeRoleEffectiveness } from "../roles/role-effectiveness";
import { buildRoleEvidence } from "../../01-basic-analysis/roles/role-evidence";

describe("explicit contextual role workflow", () => {
  it("requires an explicit consumer version for the new top-library role projection", () => {
    const f = createReviewedContextFixture();
    f.basic.roleEffectiveness = buildRoleEvidence(f.basic, { topLibraryAccess: true });
    f.advanced.basicHandoffHash = hash(f.basic);
    const reviewPackage = buildValidReviewPackage(f.basic, f.advanced);
    expect(() =>
      workflow.alignModule3Inputs({
        basic: f.basic,
        advanced: f.advanced,
        reviewPackage,
        policies: createDefaultModule3PolicyBundle(true),
        playerIntent: null,
      }),
    ).toThrow(/top-library.*consumer|consumer.*top-library/i);
  });
  it("consumes only one of a source-bound cross-channel modal pair and preserves the other capability", async () => {
    const f = createReviewedContextFixture({ withModalRole: true });
    const original = hash(f.basic),
      reviewPackage = buildValidReviewPackage(f.basic, f.advanced);
    const result = await workflow.runReviewEvaluationWorkflowV6({
      basic: f.basic,
      advanced: f.advanced,
      reviewPackage,
    });
    const vector = result.handoff.internal.featureVector,
      allocation = vector.roleModeAllocation!;
    expect(allocation.groups).toHaveLength(1);
    expect(allocation.groups[0].selectedOptionLines).toHaveLength(1);
    expect(allocation.potentialUseKeys).toHaveLength(2);
    expect(allocation.selectedUseKeys).toHaveLength(1);
    expect(allocation.inactiveUseKeys).toHaveLength(1);
    expect(f.basic.roleEffectiveness.contributions).toHaveLength(2);
    expect(vector.contextualRoleSummary!.contributions).toHaveLength(1);
    // A proven but unselected alternative is still a quantified potential use.
    expect(vector.roleSummary!.roleCoverage).toEqual(
      summarizeRoleEffectiveness(f.basic).roleCoverage,
    );
    expect(hash(f.basic)).toBe(original);
  });
  it("rejects a self-consistent forged allocation at the node replay and final handoff", async () => {
    const f = createReviewedContextFixture({ withModalRole: true }),
      policies = createDefaultModule3PolicyBundle(true);
    const reviewPackage = buildValidReviewPackage(f.basic, f.advanced);
    const alignedInput = workflow.alignModule3Inputs({
      basic: f.basic,
      advanced: f.advanced,
      policies,
      reviewPackage,
      playerIntent: null,
    });
    const result = await workflow.runReviewEvaluationWorkflowV6({
      basic: f.basic,
      advanced: f.advanced,
      reviewPackage,
    });
    const body = structuredClone(result.handoff.internal),
      allocation = body.featureVector.roleModeAllocation!;
    // The receipt still has a valid partition, but it is bound to a foreign contribution body.
    allocation.contributionsHash = hash("foreign-contribution-body");
    expect(() => deckFeatureVectorV2Schema.parse(body.featureVector)).not.toThrow();
    const node = workflow
      .createReviewWorkflowV2Registry({
        roleAware: true,
        roleContext: true,
        abilityScope: true,
        modeAllocation: true,
      })
      .get("R-40")!;
    expect(() =>
      node.validateOutput!(
        {
          alignedInput,
          reviewResult: body.reviewResult,
          finalLedger: body.finalLedger,
          jointFeasibility: body.jointFeasibility,
        },
        { featureVector: body.featureVector },
      ),
    ).toThrow(/current contextual/i);
    expect(() => buildReviewEvaluationHandoff({ alignedInput, ...body })).toThrow(/contextual/i);
  });
  it("selects the modal allocation workflow explicitly without changing the preceding workflow", async () => {
    const f = createReviewedContextFixture({ withContextRole: true });
    const reviewPackage = buildValidReviewPackage(f.basic, f.advanced);
    const result = await workflow.runReviewEvaluationWorkflowV6({
      basic: f.basic,
      advanced: f.advanced,
      reviewPackage,
    });
    const vector = result.handoff.internal.featureVector;
    expect(vector.nodeVersion).toBe("2.7.0");
    expect(vector.roleModeAllocation?.schemaVersion).toBe("RoleModeAllocation@1");
    expect(vector.roleModeAllocation!.potentialUseKeys.length).toBeGreaterThan(0);
    expect(result.handoff.publicSummary.versions.workflowVersion).toBe("6.0.0");
    const previous = await workflow.runReviewEvaluationWorkflowV5({
      basic: f.basic,
      advanced: f.advanced,
      reviewPackage,
    });
    expect(previous.handoff.internal.featureVector.nodeVersion).toBe("2.6.0");
    expect(previous.handoff.internal.featureVector.roleModeAllocation).toBeUndefined();
    const report = await runReportAndAssistantPackageWorkflowV3({
      basic: f.basic,
      advanced: f.advanced,
      reviewHandoff: result.handoff,
    });
    for (const output of [
      report.handoff.report,
      report.handoff.reportMarkdown,
      report.handoff.assistantPack,
    ]) {
      expect(JSON.stringify(output)).not.toMatch(
        /roleModeAllocation|potentialUseKeys|selectedUseKeys|contributionsHash/,
      );
    }
  });
  it("runs the contextual R-40 through score, Bracket, confidence and player-safe report consumers", async () => {
    const f = createReviewedContextFixture();
    const result = await workflow.runReviewEvaluationWorkflowV4({
      basic: f.basic,
      advanced: f.advanced,
      reviewPackage: buildValidReviewPackage(f.basic, f.advanced),
    });
    expect(result.handoff.internal.featureVector.nodeVersion).toBe("2.5.0");
    expect(result.handoff.internal.featureVector.roleContextEvaluation?.scope).toBe(
      "structural-affinity-adjustment",
    );
    expect(result.handoff.publicSummary.versions.workflowVersion).toBe("4.0.0");
    expect(result.handoff.internal.evidenceConfidence.nodeVersion).toBe("2.5.0");
    expect(result.executionOrder).toHaveLength(9);
    const report = await runReportAndAssistantPackageWorkflowV3({
      basic: f.basic,
      advanced: f.advanced,
      reviewHandoff: result.handoff,
    });
    for (const output of [
      report.handoff.report,
      report.handoff.reportMarkdown,
      report.handoff.assistantPack,
    ]) {
      expect(JSON.stringify(output)).not.toMatch(
        /contextualRoleSummary|roleContextEvaluation|incrementPerCopy|relationOwners/,
      );
    }
    const old = await workflow.runReviewEvaluationWorkflowV3({
      basic: f.basic,
      advanced: f.advanced,
      reviewPackage: buildValidReviewPackage(f.basic, f.advanced),
    });
    expect(old.handoff.internal.featureVector.nodeVersion).toBe("2.4.0");
    expect(old.handoff.internal.featureVector.roleContextEvaluation).toBeUndefined();
    expect(old.handoff.publicSummary.versions.workflowVersion).toBe("3.0.0");
  });
  it("consumes a nonempty, source-bound role through the downstream workflow", async () => {
    const f = createReviewedContextFixture({ withContextRole: true });
    const result = await workflow.runReviewEvaluationWorkflowV4({
      basic: f.basic,
      advanced: f.advanced,
      reviewPackage: buildValidReviewPackage(f.basic, f.advanced),
    });
    const vector = result.handoff.internal.featureVector;
    expect(vector.roleContextEvaluation!.credits.length).toBeGreaterThan(0);
    expect(vector.contextualRoleSummary!.units["sustained-ramp"]).toBeGreaterThan(
      vector.roleSummary!.units["sustained-ramp"],
    );
    expect(vector.features.sustainedRampUnits).toBe(
      vector.contextualRoleSummary!.units["sustained-ramp"],
    );
  });
  it("checks replay output and handoff context against the original parents", async () => {
    const f = createReviewedContextFixture(),
      policies = createDefaultModule3PolicyBundle(true);
    const alignedInput = workflow.alignModule3Inputs({
      basic: f.basic,
      advanced: f.advanced,
      policies,
      reviewPackage: buildValidReviewPackage(f.basic, f.advanced),
      playerIntent: null,
    });
    const result = await workflow.runReviewEvaluationWorkflowV4({
      basic: f.basic,
      advanced: f.advanced,
      reviewPackage: buildValidReviewPackage(f.basic, f.advanced),
    });
    const node = workflow
      .createReviewWorkflowV2Registry({ roleAware: true, roleContext: true })
      .get("R-40")!;
    const values = structuredClone(result.handoff.internal);
    const foreignAligned = { ...alignedInput, advancedHandoffHash: hash("foreign-parent-header") };
    expect(() =>
      node.validateOutput!(
        {
          alignedInput: foreignAligned,
          reviewResult: f.reviewResult,
          finalLedger: f.finalLedger,
          jointFeasibility: values.jointFeasibility,
        },
        { featureVector: values.featureVector },
      ),
    ).toThrow(/aligned/i);
    values.featureVector.roleContextEvaluation!.reviewedContextHash = hash("foreign-context");
    expect(() => deckFeatureVectorV2Schema.parse(values.featureVector)).not.toThrow();
    expect(() =>
      node.validateOutput!(
        {
          alignedInput,
          reviewResult: f.reviewResult,
          finalLedger: f.finalLedger,
          jointFeasibility: values.jointFeasibility,
        },
        { featureVector: values.featureVector },
      ),
    ).toThrow(/current contextual/i);
    expect(() =>
      buildReviewEvaluationHandoff({
        alignedInput,
        reviewResult: f.reviewResult,
        finalLedger: f.finalLedger,
        jointFeasibility: values.jointFeasibility,
        featureVector: values.featureVector,
        powerEstimate: values.powerEstimate,
        bracketAssessment: values.bracketAssessment,
        evidenceConfidence: values.evidenceConfidence,
      }),
    ).toThrow(/context/i);
  });
  it("keeps unbound contextual uses visible to confidence instead of treating them as known zero", async () => {
    const f = createReviewedContextFixture({ withContextRole: true });
    const refs = f.advanced.initialPlan.paths[1].evidence;
    refs[refs.length - 1].pointer = refs[refs.length - 1].pointer.replace(/\/instructions\/0$/, "");
    const result = await workflow.runReviewEvaluationWorkflowV4({
      basic: f.basic,
      advanced: f.advanced,
      reviewPackage: buildValidReviewPackage(f.basic, f.advanced),
    });
    const vector = result.handoff.internal.featureVector;
    expect(vector.roleContextEvaluation?.unquantifiedContexts ?? []).not.toHaveLength(0);
    expect(vector.contextualRoleSummary!.units["sustained-ramp"]).toBe(
      vector.roleSummary!.units["sustained-ramp"],
    );
    expect(
      result.handoff.internal.evidenceConfidence.limitations.some((text) =>
        /interactions.*conditions|interactions.*evidence/i.test(text),
      ),
    ).toBe(true);
  });
  it("rejects a foreign feasibility body even when its contextual feature output is internally consistent", () => {
    const f = createReviewedContextFixture(),
      policies = createDefaultModule3PolicyBundle(true);
    const alignedInput = workflow.alignModule3Inputs({
      basic: f.basic,
      advanced: f.advanced,
      policies,
      reviewPackage: buildValidReviewPackage(f.basic, f.advanced),
      playerIntent: null,
    });
    const jointFeasibility = analyzeJointFeasibility(
      f.basic,
      f.advanced,
      f.finalLedger,
      policies.feasibility,
    );
    jointFeasibility.commanderFragilityOverall =
      jointFeasibility.commanderFragilityOverall === 0 ? 1 : 0;
    const featureVector = aggregateDeckFeaturesV2(
      f.basic,
      f.advanced,
      f.finalLedger,
      jointFeasibility,
      policies.attribution,
      { reviewResult: f.reviewResult },
    );
    const node = workflow
      .createReviewWorkflowV2Registry({ roleAware: true, roleContext: true })
      .get("R-40")!;
    expect(() =>
      node.validateOutput!(
        {
          alignedInput,
          finalLedger: f.finalLedger,
          reviewResult: f.reviewResult,
          jointFeasibility,
        },
        { featureVector },
      ),
    ).toThrow(/feasibility/i);
  });
  it("rejects missing ownership metadata on the new feature version", () => {
    const f = createReviewedContextFixture();
    const feasibility = analyzeJointFeasibility(
      f.basic,
      f.advanced,
      f.finalLedger,
      FEASIBILITY_POLICY_V1,
    );
    const old = aggregateDeckFeaturesV2(
      f.basic,
      f.advanced,
      f.finalLedger,
      feasibility,
      ATTRIBUTION_POLICY_V1,
    );
    expect(deckFeatureVectorV2Schema.safeParse({ ...old, nodeVersion: "2.5.0" }).success).toBe(
      false,
    );
  });
  it("checks current audit identity before the direct contextual aggregation", () => {
    const f = createReviewedContextFixture();
    const feasibility = analyzeJointFeasibility(
      f.basic,
      f.advanced,
      f.finalLedger,
      FEASIBILITY_POLICY_V1,
    );
    const context = { reviewResult: f.reviewResult };
    expect(
      aggregateDeckFeaturesV2(
        f.basic,
        f.advanced,
        f.finalLedger,
        feasibility,
        ATTRIBUTION_POLICY_V1,
        context,
      ).nodeVersion,
    ).toBe("2.5.0");
    f.reviewResult.summary.accepted++;
    expect(() =>
      aggregateDeckFeaturesV2(
        f.basic,
        f.advanced,
        f.finalLedger,
        feasibility,
        ATTRIBUTION_POLICY_V1,
        context,
      ),
    ).toThrow(/audit|context/i);
  });
  it("selects scoped-reference consumption explicitly and preserves the strict historical context entry", async () => {
    const f = createReviewedContextFixture({ withContextRole: true });
    const refs = f.advanced.initialPlan.paths[1].evidence;
    refs[refs.length - 1].pointer = refs[refs.length - 1].pointer.replace(/\/instructions\/0$/, "");
    const reviewPackage = buildValidReviewPackage(f.basic, f.advanced);
    const result = await workflow.runReviewEvaluationWorkflowV5({
      basic: f.basic,
      advanced: f.advanced,
      reviewPackage,
    });
    const vector = result.handoff.internal.featureVector;
    expect(vector.nodeVersion).toBe("2.6.0");
    expect(vector.roleContextEvaluation!.schemaVersion).toBe("RoleContextEvaluation@2");
    expect(vector.roleContextEvaluation!.credits.length).toBeGreaterThan(0);
    expect(vector.roleContextEvaluation!.roleAbilityScopes!.length).toBeGreaterThan(0);
    expect(vector.roleContextEvaluation!.roleScopeRefinements!.length).toBeGreaterThan(0);
    expect(result.handoff.publicSummary.versions.workflowVersion).toBe("5.0.0");
    const old = await workflow.runReviewEvaluationWorkflowV4({
      basic: f.basic,
      advanced: f.advanced,
      reviewPackage,
    });
    expect(old.handoff.internal.featureVector.roleContextEvaluation!.credits).toHaveLength(0);
    expect(old.handoff.internal.featureVector.nodeVersion).toBe("2.5.0");
    const report = await runReportAndAssistantPackageWorkflowV3({
      basic: f.basic,
      advanced: f.advanced,
      reviewHandoff: result.handoff,
    });
    for (const output of [
      report.handoff.report,
      report.handoff.reportMarkdown,
      report.handoff.assistantPack,
    ]) {
      expect(JSON.stringify(output)).not.toMatch(
        /roleAbilityScopes|roleScopeRefinements|abilityScopePolicyHash/,
      );
    }
  });
  it("rejects a self-consistent forged ability witness on scoped replay", async () => {
    const f = createReviewedContextFixture({ withContextRole: true }),
      policies = createDefaultModule3PolicyBundle(true);
    const refs = f.advanced.initialPlan.paths[1].evidence;
    refs[refs.length - 1].pointer = refs[refs.length - 1].pointer.replace(/\/instructions\/0$/, "");
    const reviewPackage = buildValidReviewPackage(f.basic, f.advanced);
    const alignedInput = workflow.alignModule3Inputs({
      basic: f.basic,
      advanced: f.advanced,
      policies,
      reviewPackage,
      playerIntent: null,
    });
    const result = await workflow.runReviewEvaluationWorkflowV5({
      basic: f.basic,
      advanced: f.advanced,
      reviewPackage,
    });
    const values = structuredClone(result.handoff.internal),
      evaluation = values.featureVector.roleContextEvaluation!;
    const scope = evaluation.roleAbilityScopes![0],
      previous = scope.scopeId;
    scope.abilityHash = hash("foreign-ability-body");
    const { scopeId: _previous, ...body } = scope;
    scope.scopeId = hash(body);
    for (const refinement of evaluation.roleScopeRefinements!)
      if (refinement.scopeId === previous) refinement.scopeId = scope.scopeId;
    expect(() => deckFeatureVectorV2Schema.parse(values.featureVector)).not.toThrow();
    const node = workflow
      .createReviewWorkflowV2Registry({ roleAware: true, roleContext: true, abilityScope: true })
      .get("R-40")!;
    expect(() =>
      node.validateOutput!(
        {
          alignedInput,
          reviewResult: values.reviewResult,
          finalLedger: values.finalLedger,
          jointFeasibility: values.jointFeasibility,
        },
        { featureVector: values.featureVector },
      ),
    ).toThrow(/current contextual/i);
  });
});

it("offers an explicit primary workflow version for sampled starting-frame evidence", () => {
  expect(workflow).toHaveProperty("runReviewEvaluationWorkflowV7");
  expect(workflow).toHaveProperty("REVIEW_WORKFLOW_V7");
});

it("runs sampled evidence through primary aggregation, confidence, handoff and player-safe report", async () => {
  const f = createReviewedContextFixture({ withContextRole: true });
  // Synthetic deterministic contract scenario, not new product semantics or an independent audit Gate.
  const source = f.basic.cardFacts.find((card) => card.name === "Sol Ring")!;
  const path = f.advanced.initialPlan.paths[0];
  path.commanderDependence = "independent";
  path.requiredZones = ["hand"];
  path.manaThreshold = 0;
  path.keySlotOracleIds = [source.oracleId];

  const reader = createWorkspaceArtifactReader(process.cwd());
  const reference = createPinnedRulesReference({
    reader,
    manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
  }).reference;
  const selection = {
    schemaVersion: "D14SamplingSelection@1",
    method: "declared-policy-sampling",
    seed: "primary-sampling-unit",
    sampleCount: 32,
    confidenceLevel: 0.95,
    intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
    manaSourcePolicy: "BoundManaSourcePolicy@2",
    budget: { perWindowMaximumTransitions: 100000, perWindowMaximumCompilerOperations: 1000000 },
  };
  const registry = workflow.createReviewWorkflowV2Registry({
    roleAware: true,
    roleContext: true,
    abilityScope: true,
    modeAllocation: true,
    sampledWindows: { reader, reference, selection },
  });
  expect(registry.get("D-14")!.manifest.timeoutMs).toBeGreaterThan(15000);
  expect(registry.get("D-14")!.manifest.outputSchema).toContain("JointFeasibilityReport@4");
  expect(registry.get("D-14")!.manifest.cacheDependencies).toBeDefined();
  const reviewPackage = buildValidReviewPackage(f.basic, f.advanced);
  const result = await workflow.runReviewEvaluationWorkflowV7({
    basic: f.basic,
    advanced: f.advanced,
    reviewPackage,
    sampledWindows: { reader, reference, selection },
  });
  const vector = result.handoff.internal.featureVector;
  expect(vector.nodeVersion).toBe("2.8.0");
  const alignedInput = workflow.alignModule3Inputs({
    basic: f.basic,
    advanced: f.advanced,
    reviewPackage,
    policies: createDefaultModule3PolicyBundle(true),
    playerIntent: null,
  });
  expect(() => buildReviewEvaluationHandoff({ alignedInput, ...result.handoff.internal })).toThrow(
    /validation|verifier/i,
  );

  expect(vector.sampledReadiness?.schemaVersion).toBe("JointFeasibilityReport@4");
  expect(vector.sampledReadiness!.eventFamilies.length).toBeGreaterThan(0);
  expect(
    vector.sampledReadiness!.windows.every(
      (row) => row.estimate?.completedSamples === selection.sampleCount,
    ),
  ).toBe(true);
  expect(vector.sampledReadiness!.windows.map((row) => row.turn)).toEqual([5, 7, 10]);
  expect(result.handoff.internal.evidenceConfidence.nodeVersion).toBe("2.7.0");
  expect(result.handoff.publicSummary.versions.workflowVersion).toBe("7.0.0");
  expect(result.handoff.publicSummary.evidenceConfidence.limitations.join(" ")).toMatch(
    /starting requirement/i,
  );
  const report = await runReportAndAssistantPackageWorkflowV3({
    basic: f.basic,
    advanced: f.advanced,
    reviewHandoff: result.handoff,
  });
  for (const output of [
    report.handoff.report,
    report.handoff.reportMarkdown,
    report.handoff.assistantPack,
  ]) {
    expect(JSON.stringify(output)).not.toMatch(
      /sampledReadiness|sourceModelHash|perWindowMaximum|seedIdentity|completedSamples/,
    );
  }
  const old = await workflow.runReviewEvaluationWorkflowV6({
    basic: f.basic,
    advanced: f.advanced,
    reviewPackage,
  });
  expect(old.handoff.internal.featureVector.sampledReadiness).toBeUndefined();
  expect(old.handoff.publicSummary.versions.workflowVersion).toBe("6.0.0");
}, 30000);

it("offers versioned numeric filtering consumption without changing earlier workflows", () => {
  expect(workflow).toHaveProperty("runReviewEvaluationWorkflowV8");
});

it("offers an explicit primary workflow for source-bound permission readiness", () => {
  expect(workflow).toHaveProperty("runReviewEvaluationWorkflowV9");
  expect(workflow).toHaveProperty("REVIEW_WORKFLOW_V9");
});

it("offers a distinct primary workflow for numeric resource opportunities", () => {
  expect(workflow).toHaveProperty("REVIEW_WORKFLOW_V10");
  expect(workflow).toHaveProperty("runReviewEvaluationWorkflowV10");
});

it("offers an explicit review consumer for top-library role evidence", () => {
  expect(workflow).toHaveProperty("REVIEW_WORKFLOW_V11");
  expect(workflow).toHaveProperty("runReviewEvaluationWorkflowV11");
});

it("consumes top-library costs and source evidence through the normal review and report path", async () => {
  const f = createReviewedContextFixture({ withTopLibraryRole: "Citadel" }),
    before = hash(f.basic);
  const source = f.basic.roleEffectiveness.topLibraryAccessModes![0].oracleId;
  // Synthetic starting requirement, not a newly generated product plan.
  Object.assign(f.advanced.initialPlan.paths[0], {
    commanderDependence: "independent",
    requiredZones: ["hand"],
    manaThreshold: 0,
    keySlotOracleIds: [source],
  });
  const reader = createWorkspaceArtifactReader(process.cwd()),
    reference = createPinnedRulesReference({
      reader,
      manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
    }).reference;
  const selection = {
    schemaVersion: "D14SamplingSelection@2",
    method: "declared-policy-sampling",
    seed: "top-library-primary",
    sampleCount: 8,
    confidenceLevel: 0.95,
    intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
    manaSourcePolicy: "BoundManaSourcePolicy@3",
    permissionModel: "source-bound-shared-turn@1",
    budget: { perWindowMaximumTransitions: 100000, perWindowMaximumCompilerOperations: 1000000 },
  };
  const params = {
    basic: f.basic,
    advanced: f.advanced,
    reviewPackage: buildValidReviewPackage(f.basic, f.advanced),
    sampledWindows: { reader, reference, selection },
  };
  const result = (await workflow.runReviewEvaluationWorkflowV11(params)).handoff,
    vector = result.internal.featureVector;
  expect(result.publicSummary.versions.workflowVersion).toBe("11.0.0");
  expect(vector.nodeVersion).toBe("2.12.0");
  expect(vector.resourceAccessReference!.schemaVersion).toBe("ResourceAccessReferenceEvaluation@2");
  if (vector.resourceAccessReference!.schemaVersion === "ResourceAccessReferenceEvaluation@2")
    expect(vector.resourceAccessReference!.referenceWindowSources).toEqual([]);
  expect(vector.sampledReadiness!.eventFamilies.length).toBeGreaterThan(0);
  expect(vector.features.resourceAccessUnits).toBeGreaterThan(0);
  expect(vector.features.handReplenishmentUnits).toBe(0);
  expect(vector.contextualRoleSummary!.policyVersion).toBe("RoleAggregationPolicy@4");
  expect(result.internal.powerEstimate.nodeVersion).toBe("2.8.0");
  expect(result.internal.evidenceConfidence.nodeVersion).toBe("2.11.0");
  await expect(workflow.runReviewEvaluationWorkflowV10(params)).rejects.toThrow(
    /top-library.*consumer/i,
  );
  const output = await runReportAndAssistantPackageWorkflowV3({
    basic: f.basic,
    advanced: f.advanced,
    reviewHandoff: result,
  });
  for (const value of [
    output.handoff.report,
    output.handoff.reportMarkdown,
    output.handoff.assistantPack,
  ])
    expect(JSON.stringify(value)).not.toMatch(
      /OrderedLibraryBudgetReference|tailIntervals|topLibraryAccessModes|ResourceAccessReferenceEvaluation|meanInterval/,
    );
  expect(hash(f.basic)).toBe(before);
  const mode = f.basic.roleEffectiveness.topLibraryAccessModes![0],
    sourceFact = f.basic.cardFacts.find((card) => card.oracleId === mode.oracleId)!;
  const path = f.advanced.initialPlan.paths[1];
  path.targetTurnWindow = { earliestTurn: 3, typicalTurn: 3 };
  path.evidence = [
    {
      oracleId: mode.oracleId,
      definitionId: mode.definitionId,
      pointer: mode.locator,
      oracleEvidence: sourceFact.faces[mode.faceIndex].abilityLines
        .filter((line) => mode.evidenceIds.includes(line.evidence.evidenceId))
        .map((line) => line.evidence),
    },
  ];
  const linked = (
    await workflow.runReviewEvaluationWorkflowV11({
      ...params,
      reviewPackage: buildValidReviewPackage(f.basic, f.advanced),
    })
  ).handoff.internal.featureVector;
  expect(linked.features.resourceAccessUnits).toBe(0);
  if (linked.resourceAccessReference!.schemaVersion === "ResourceAccessReferenceEvaluation@2") {
    expect(linked.resourceAccessReference!.referenceWindowSources[0].planClaimIds).toContain(
      path.claimId,
    );
    expect(linked.resourceAccessReference!.rows[0].referenceTurn).toBe(3);
  }
}, 60000);

it("consumes permission opportunities through the normal workflow while keeping hand refill separate", async () => {
  const f = createReviewedContextFixture({ withPermissionRole: true }),
    before = hash(f.basic);
  const reader = createWorkspaceArtifactReader(process.cwd());
  const reference = createPinnedRulesReference({
    reader,
    manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
  }).reference;
  const selection = {
    schemaVersion: "D14SamplingSelection@2",
    method: "declared-policy-sampling",
    seed: "numeric-permission-unit",
    sampleCount: 8,
    confidenceLevel: 0.95,
    intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
    manaSourcePolicy: "BoundManaSourcePolicy@3",
    permissionModel: "source-bound-shared-turn@1",
    budget: { perWindowMaximumTransitions: 100000, perWindowMaximumCompilerOperations: 1000000 },
  };
  const params = {
    basic: f.basic,
    advanced: f.advanced,
    reviewPackage: buildValidReviewPackage(f.basic, f.advanced),
    sampledWindows: { reader, reference, selection },
  };
  const old = (await workflow.runReviewEvaluationWorkflowV9(params)).handoff;
  const result = (await workflow.runReviewEvaluationWorkflowV10(params)).handoff,
    vector = result.internal.featureVector;
  expect(result.publicSummary.versions.workflowVersion).toBe("10.0.0");
  expect(vector.nodeVersion).toBe("2.11.0");
  expect(result.internal.powerEstimate.nodeVersion).toBe("2.7.0");
  expect(result.internal.evidenceConfidence.nodeVersion).toBe("2.10.0");
  expect(
    result.internal.evidenceConfidence.perturbationDeltas.some(
      (row) => row.featureKey === "group:offhand-resource",
    ),
  ).toBe(true);
  expect(
    old.internal.evidenceConfidence.perturbationDeltas.some(
      (row) => row.featureKey === "group:offhand-resource",
    ),
  ).toBe(false);
  expect(vector.resourceAccessReference!.rows[0].totalUnits).toBeGreaterThan(0);
  expect(vector.features.resourceRolePolicyVersion).toBe("RoleResourceAccessReferencePolicy@1");
  expect(vector.features.combinedResourceAvailabilityScore).toBeGreaterThan(
    vector.features.drawEfficiencyScore,
  );
  expect(vector.features.handReplenishmentUnits).toBe(
    old.internal.featureVector.features.handReplenishmentUnits,
  );
  expect(old.internal.featureVector.resourceAccessReference).toBeUndefined();
  const output = await runReportAndAssistantPackageWorkflowV3({
    basic: f.basic,
    advanced: f.advanced,
    reviewHandoff: result,
  });
  for (const value of [
    output.handoff.report,
    output.handoff.reportMarkdown,
    output.handoff.assistantPack,
  ])
    expect(JSON.stringify(value)).not.toMatch(
      /resourceAccessReference|resourceConsumption|combinedResourceAvailabilityScore|referenceFactor|FiniteAccessBudgetExpectation/,
    );
  const bad = structuredClone(vector);
  delete bad.features.combinedResourcePressureScore;
  expect(deckFeatureVectorV2Schema.safeParse(bad).success).toBe(false);
  expect(hash(f.basic)).toBe(before);
}, 60000);

it("assembles the declared permission source into the current deterministic contract fixture", () => {
  const f = createReviewedContextFixture({ withPermissionRole: true });
  expect(f.basic.cardFacts.some((card) => card.name === "Jeska's Will")).toBe(true);
  expect(f.advanced.basicHandoffHash).toBe(hash(f.basic));
});

it("carries the permission report through primary validation, attribution and player-safe output", async () => {
  const f = createReviewedContextFixture({ withPermissionRole: true }),
    reader = createWorkspaceArtifactReader(process.cwd());
  // Synthetic contract plan; not newly generated product semantics or an audit Gate.
  const source = f.basic.cardFacts.find((card) => card.name === "Jeska's Will")!;
  Object.assign(f.advanced.initialPlan.paths[0], {
    commanderDependence: "independent",
    requiredZones: ["hand"],
    manaThreshold: 0,
    keySlotOracleIds: [source.oracleId],
  });
  const reference = createPinnedRulesReference({
    reader,
    manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
  }).reference;
  const selection = {
    schemaVersion: "D14SamplingSelection@2",
    method: "declared-policy-sampling",
    seed: "permission-primary-unit",
    sampleCount: 8,
    confidenceLevel: 0.95,
    intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
    manaSourcePolicy: "BoundManaSourcePolicy@3",
    permissionModel: "source-bound-shared-turn@1",
    budget: { perWindowMaximumTransitions: 100000, perWindowMaximumCompilerOperations: 1000000 },
  };
  const params = {
    basic: f.basic,
    advanced: f.advanced,
    reviewPackage: buildValidReviewPackage(f.basic, f.advanced),
    sampledWindows: { reader, reference, selection },
  };
  const handoff = (await workflow.runReviewEvaluationWorkflowV9(params)).handoff;
  expect(handoff.publicSummary.versions.workflowVersion).toBe("9.0.0");
  expect(handoff.internal.featureVector.sampledReadiness?.schemaVersion).toBe(
    "JointFeasibilityReport@5",
  );
  expect(handoff.internal.featureVector.sampledReadiness!.eventFamilies.length).toBeGreaterThan(0);
  expect(
    handoff.internal.featureVector.sampledReadiness!.windows.every(
      (row) => row.estimate?.completedSamples === selection.sampleCount,
    ),
  ).toBe(true);
  expect(
    handoff.internal.featureVector.sampledReadiness!.actionCatalog.some(
      (row) => row.kind === "permission" && row.selectedForExecution,
    ),
  ).toBe(true);
  expect(handoff.internal.featureVector.nodeVersion).toBe("2.10.0");
  expect(handoff.internal.evidenceConfidence.nodeVersion).toBe("2.9.0");
  await expect(workflow.runReviewEvaluationWorkflowV8(params)).rejects.toThrow(
    /permission|selection|workflow/i,
  );
  const output = await runReportAndAssistantPackageWorkflowV3({
    basic: f.basic,
    advanced: f.advanced,
    reviewHandoff: handoff,
  });
  for (const value of [
    output.handoff.report,
    output.handoff.reportMarkdown,
    output.handoff.assistantPack,
  ])
    expect(JSON.stringify(value)).not.toMatch(
      /permissionWindows|permissionUseCounts|permissionSources|permissionModel|SourceTurnDecisionWitness|JointFeasibilityReport@5/,
    );
}, 60000);

it("consumes filtering as consistency without inventing replenishment or resource pressure", async () => {
  const f = createReviewedContextFixture({ withFilteringRole: true }),
    original = hash(f.basic);
  const reader = createWorkspaceArtifactReader(process.cwd());
  const reference = createPinnedRulesReference({
    reader,
    manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
  }).reference;
  const selection = {
    schemaVersion: "D14SamplingSelection@1",
    method: "declared-policy-sampling",
    seed: "filtering-unit",
    sampleCount: 16,
    confidenceLevel: 0.95,
    intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
    manaSourcePolicy: "BoundManaSourcePolicy@2",
    budget: { perWindowMaximumTransitions: 100000, perWindowMaximumCompilerOperations: 1000000 },
  };
  const params = {
    basic: f.basic,
    advanced: f.advanced,
    reviewPackage: buildValidReviewPackage(f.basic, f.advanced),
    sampledWindows: { reader, reference, selection },
  };
  const before = (await workflow.runReviewEvaluationWorkflowV7(params)).handoff;
  const after = (await workflow.runReviewEvaluationWorkflowV8(params)).handoff;
  expect(after.internal.featureVector.features.filteringUnits).toBeGreaterThan(0);
  expect(after.internal.featureVector.features.velocityFilteringScore).toBeGreaterThan(0);
  expect(after.internal.featureVector.nodeVersion).toBe("2.9.0");
  expect(after.internal.powerEstimate.nodeVersion).toBe("2.6.0");
  expect(after.internal.powerEstimate.dimensions.consistency).toBeGreaterThan(
    before.internal.powerEstimate.dimensions.consistency,
  );
  expect(after.internal.powerEstimate.dimensions.resourcePressure).toBe(
    before.internal.powerEstimate.dimensions.resourcePressure,
  );
  expect(after.internal.featureVector.features.handReplenishmentUnits).toBe(
    before.internal.featureVector.features.handReplenishmentUnits,
  );
  expect(before.internal.featureVector.features.filteringRolePolicyVersion).toBeUndefined();
  expect(after.publicSummary.versions.workflowVersion).toBe("8.0.0");
  const output = await runReportAndAssistantPackageWorkflowV3({
    basic: f.basic,
    advanced: f.advanced,
    reviewHandoff: after,
  });
  for (const value of [
    output.handoff.report,
    output.handoff.reportMarkdown,
    output.handoff.assistantPack,
  ]) {
    expect(JSON.stringify(value)).not.toMatch(
      /filteringRolePolicyVersion|velocityFilteringScore|filteringUnits/,
    );
  }
  const bad = structuredClone(after.internal.featureVector);
  delete bad.features.velocityFilteringScore;
  expect(deckFeatureVectorV2Schema.safeParse(bad).success).toBe(false);
  const oldRegistry = workflow.createReviewWorkflowV2Registry({
    roleAware: true,
    roleContext: true,
    abilityScope: true,
    modeAllocation: true,
    sampledWindows: { reader, reference, selection },
  });
  const nextRegistry = workflow.createReviewWorkflowV2Registry({
    roleAware: true,
    roleContext: true,
    abilityScope: true,
    modeAllocation: true,
    filteringConsumption: true,
    sampledWindows: { reader, reference, selection },
  });
  expect(nextRegistry.get("R-41")!.manifest.version).toBe("2.6.0");
  expect(JSON.stringify(nextRegistry.get("R-41")!.manifest.cacheDependencies)).not.toBe(
    JSON.stringify(oldRegistry.get("R-41")!.manifest.cacheDependencies),
  );

  expect(hash(f.basic)).toBe(original);
}, 30000);

it("consumes declared shared support through the primary workflow without treating it as unconditional survival or a power bonus", async () => {
  expect(workflow).toHaveProperty("runReviewEvaluationWorkflowV12");
  const f = createReviewedContextFixture({
    withSupportRole: "Dispel",
    withTopLibraryRole: "Citadel",
  });
  expect(f.basic.roleEffectiveness.topLibraryAccessModes!.length).toBeGreaterThan(0);
  const component = f.basic.cardFacts.find((card) => card.name === "Forest")!;
  Object.assign(f.advanced.initialPlan.paths[0], {
    commanderDependence: "independent",
    requiredZones: ["hand"],
    manaThreshold: 0,
    keySlotOracleIds: [component.oracleId],
  });
  const source = f.basic.cardFacts.find((card) => card.name === "Dispel")!,
    ability = f.basic.intrinsicCapabilities.cards.find((card) => card.oracleId === source.oracleId)!
      .abilities[0];
  const reader = createWorkspaceArtifactReader(process.cwd()),
    reference = createPinnedRulesReference({
      reader,
      manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
    }).reference;
  const selection = {
    schemaVersion: "D14SamplingSelection@2",
    method: "declared-policy-sampling",
    seed: "support-primary-unit",
    sampleCount: 8,
    confidenceLevel: 0.95,
    intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
    manaSourcePolicy: "BoundManaSourcePolicy@3",
    permissionModel: "source-bound-shared-turn@1",
    budget: { perWindowMaximumTransitions: 100000, perWindowMaximumCompilerOperations: 1000000 },
  };
  const params = {
    basic: f.basic,
    advanced: f.advanced,
    reviewPackage: buildValidReviewPackage(f.basic, f.advanced),
    sampledWindows: { reader, reference, selection },
  };
  const supportWindows = {
    schemaVersion: "D14SupportSelection@1",
    sampling: selection,
    turns: [1],
    supportScenarios: [
      {
        eventId: "component:plan:" + f.advanced.initialPlan.paths[0].claimId,
        sourcePhysicalId: "deck-copy:" + source.oracleId + ":0",
        definitionId: ability.definitionId,
        scenario: { kind: "counter", threatOracleId: source.oracleId },
      },
    ],
  };
  const identity = hash(params),
    baseline = (await workflow.runReviewEvaluationWorkflowV11(params)).handoff;
  const handoff = (await workflow.runReviewEvaluationWorkflowV12({ ...params, supportWindows }))
    .handoff;
  expect(handoff.publicSummary.versions.workflowVersion).toBe("12.0.0");
  expect(handoff.internal.featureVector.nodeVersion).toBe("2.13.0");
  expect(handoff.internal.featureVector.supportReadiness?.schemaVersion).toBe(
    "ConditionalSupportReadiness@1",
  );
  expect(
    handoff.internal.featureVector.supportReadiness!.windows[0].estimate.completedSamples,
  ).toBe(8);
  expect(
    handoff.internal.featureVector.resourceAccessReference!.rows.some(
      (row) =>
        row.reference?.schemaVersion === "OrderedLibraryBudgetReference@1" &&
        (row.totalUnits ?? 0) > 0,
    ),
  ).toBe(true);
  expect(handoff.internal.evidenceConfidence.nodeVersion).toBe("2.12.0");
  expect(handoff.internal.evidenceConfidence.supportCoverage?.scenarioKinds).toEqual(["counter"]);
  expect(handoff.internal.evidenceConfidence.playerSummary).toContain("declared interruption");
  expect(handoff.internal.powerEstimate.pointEstimate).toBe(
    baseline.internal.powerEstimate.pointEstimate,
  );
  expect(handoff.internal.powerEstimate.dimensions).toEqual(
    baseline.internal.powerEstimate.dimensions,
  );
  expect(handoff.internal.evidenceConfidence.score).toBe(
    baseline.internal.evidenceConfidence.score,
  );
  await expect(
    workflow.runReviewEvaluationWorkflowV11({ ...params, supportWindows }),
  ).rejects.toThrow(/support|workflow|version/i);
  const missing = structuredClone(handoff.internal.featureVector);
  delete missing.supportReadiness;
  expect(deckFeatureVectorV2Schema.safeParse(missing).success).toBe(false);
  await expect(
    runReportAndAssistantPackageWorkflowV3({
      basic: f.basic,
      advanced: f.advanced,
      reviewHandoff: handoff,
    }),
  ).rejects.toThrow(/support|workflow|consumer/i);
  expect(reportWorkflow).toHaveProperty("runReportAndAssistantPackageWorkflowV4");
  const alignedInput = workflow.alignModule3Inputs(
    { ...params, policies: createDefaultModule3PolicyBundle(true), playerIntent: null },
    true,
  );
  const registry = workflow.createReviewWorkflowV2Registry({
    roleAware: true,
    roleContext: true,
    abilityScope: true,
    modeAllocation: true,
    filteringConsumption: true,
    permissionWindows: true,
    resourceConsumption: true,
    topLibraryConsumption: true,
    sampledWindows: params.sampledWindows,
    supportWindows,
  });
  const internal = handoff.internal,
    rawR40 = {
      alignedInput,
      reviewResult: internal.reviewResult,
      finalLedger: internal.finalLedger,
      jointFeasibility: internal.jointFeasibility,
      sampledReadiness: internal.featureVector.sampledReadiness,
      supportReadiness: internal.featureVector.supportReadiness,
    };
  const forgedSupport = structuredClone(rawR40);
  forgedSupport.supportReadiness!.inputHash = hash("foreign-support-result");
  expect(() =>
    registry.get("R-40")!.validateOutput!(forgedSupport, { featureVector: internal.featureVector }),
  ).toThrow(/support|source|binding/i);
  expect(registry.get("D-14")!.manifest.version).toBe("2.8.0");
  for (const nodeId of ["D-14", "R-40", "R-43", "M3-HANDOFF"]) {
    expect(registry.get(nodeId)!.manifest.cacheDependencies?.contentHashes).toHaveProperty(
      "SharedSupportTransitionPolicy@1",
    );
    expect(
      registry.get(nodeId)!.manifest.inputSchema + registry.get(nodeId)!.manifest.outputSchema,
    ).toContain("ConditionalSupportReadiness@1");
  }
  const handoffArgs = {
    ...internal,
    alignedInput,
    supportReadiness: internal.featureVector.supportReadiness,
    sampledValidation: params.sampledWindows,
    supportValidation: {
      ...params.sampledWindows,
      selection: internal.featureVector.supportReadiness!.selection,
    },
  };
  const { supportValidation: _selected, ...withoutValidation } = handoffArgs;
  expect(() => buildReviewEvaluationHandoff(withoutValidation)).toThrow(
    /support.*validation|support.*context/i,
  );
  const alteredCoverage = structuredClone(internal.evidenceConfidence);
  alteredCoverage.supportCoverage!.scenarioKinds = ["recover"];
  expect(() =>
    buildReviewEvaluationHandoff({ ...handoffArgs, evidenceConfidence: alteredCoverage }),
  ).toThrow(/support.*confidence|support.*coverage/i);
  const output = await reportWorkflow.runReportAndAssistantPackageWorkflowV4({
    basic: f.basic,
    advanced: f.advanced,
    reviewHandoff: handoff,
  });
  expect(JSON.stringify(output.handoff.report)).toContain("declared interruption");
  expect(output.handoff.assistantPack.nodeVersion).toBe("1.5.0");
  expect(output.handoff.assistantPack.assessmentSummary.confidenceSummary).toBe(
    handoff.publicSummary.evidenceConfidence.playerSummary,
  );
  expect(JSON.stringify(output.handoff.assistantPack)).toContain("declared interruption");
  const badPack = structuredClone(output.handoff.assistantPack);
  badPack.assessmentSummary.confidenceSummary = "A different support conclusion.";
  const reportAligned = reportWorkflow.alignModule4Inputs(
    { basic: f.basic, advanced: f.advanced, reviewHandoff: handoff, policy: REPORT_POLICY_V2 },
    true,
  );
  expect(() =>
    reportWorkflow.assembleModule4Handoff(
      {
        alignedInput: reportAligned,
        report: output.handoff.report,
        reportMarkdown: output.handoff.reportMarkdown,
        assistantPack: badPack,
      },
      true,
    ),
  ).toThrow(/summary mismatch/i);
  const staleVersions = structuredClone(output.handoff.assistantPack);
  staleVersions.versions.workflowVersion = "11.0.0";
  expect(() =>
    reportWorkflow.assembleModule4Handoff(
      {
        alignedInput: reportAligned,
        report: output.handoff.report,
        reportMarkdown: output.handoff.reportMarkdown,
        assistantPack: staleVersions,
      },
      true,
    ),
  ).toThrow(/version|source/i);

  for (const value of [
    handoff.publicSummary,
    output.handoff.report,
    output.handoff.reportMarkdown,
    output.handoff.assistantPack,
  ])
    expect(JSON.stringify(value)).not.toMatch(
      /supportReadiness|supportScenarios|supportCoverage|ConditionalSupportReadiness|D14SupportSelection|eventBindings|sourcePhysicalId|requirementHashes/,
    );
  expect(hash(params)).toBe(identity);
}, 60000);

it("consumes tutors and declared support in one explicit primary workflow and keeps old consumers isolated", async () => {
  expect(workflow).toHaveProperty("runReviewEvaluationWorkflowV13");
  expect(reportWorkflow).toHaveProperty("runReportAndAssistantPackageWorkflowV5");
  const f = createReviewedContextFixture({
    withTutorRole: "Demonic Tutor",
    withSupportRole: "Dispel",
    withTopLibraryRole: "Citadel",
  });
  const component = f.basic.cardFacts.find((card) => card.name === "Forest")!,
    support = f.basic.cardFacts.find((card) => card.name === "Dispel")!;
  Object.assign(f.advanced.initialPlan.paths[0], {
    commanderDependence: "independent",
    requiredZones: ["hand"],
    manaThreshold: 0,
    keySlotOracleIds: [component.oracleId],
  });
  const ability = f.basic.intrinsicCapabilities.cards.find(
    (card) => card.oracleId === support.oracleId,
  )!.abilities[0];
  const reader = createWorkspaceArtifactReader(process.cwd()),
    reference = createPinnedRulesReference({
      reader,
      manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
    }).reference;
  const selection = {
    schemaVersion: "D14SamplingSelection@3",
    tutorModel: "source-bound-single-search@1",
    method: "declared-policy-sampling",
    seed: "tutor-primary-unit",
    sampleCount: 8,
    confidenceLevel: 0.95,
    intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
    manaSourcePolicy: "BoundManaSourcePolicy@3",
    permissionModel: "source-bound-shared-turn@1",
    budget: { perWindowMaximumTransitions: 100000, perWindowMaximumCompilerOperations: 1000000 },
  };
  const supportWindows = {
    schemaVersion: "D14SupportSelection@2",
    sampling: selection,
    turns: [1],
    supportScenarios: [
      {
        eventId: "component:plan:" + f.advanced.initialPlan.paths[0].claimId,
        sourcePhysicalId: "deck-copy:" + support.oracleId + ":0",
        definitionId: ability.definitionId,
        scenario: { kind: "counter", threatOracleId: support.oracleId },
      },
    ],
  };
  const params = {
      basic: f.basic,
      advanced: f.advanced,
      reviewPackage: buildValidReviewPackage(f.basic, f.advanced),
      sampledWindows: { reader, reference, selection },
      supportWindows,
    },
    before = hash(params);
  const handoff = (await workflow.runReviewEvaluationWorkflowV13(params)).handoff,
    vector = handoff.internal.featureVector;
  expect(handoff.publicSummary.versions.workflowVersion).toBe("13.0.0");
  expect(vector.nodeVersion).toBe("2.14.0");
  expect(vector.sampledReadiness?.schemaVersion).toBe("JointFeasibilityReport@6");
  expect(vector.supportReadiness?.schemaVersion).toBe("ConditionalSupportReadiness@2");
  for (const report of [vector.sampledReadiness, vector.supportReadiness])
    expect(
      report!.actionCatalog.some((row) => row.kind === "tutor" && row.selectedForExecution),
    ).toBe(true);
  expect(handoff.internal.evidenceConfidence.nodeVersion).toBe("2.13.0");
  expect(handoff.internal.evidenceConfidence.playerSummary!.toLowerCase()).toContain("library");
  const bad = structuredClone(vector);
  bad.sampledReadiness!.schemaVersion = "JointFeasibilityReport@5";
  expect(deckFeatureVectorV2Schema.safeParse(bad).success).toBe(false);
  await expect(workflow.runReviewEvaluationWorkflowV12(params)).rejects.toThrow(
    /tutor|consumer|workflow|version/i,
  );
  await expect(
    reportWorkflow.runReportAndAssistantPackageWorkflowV4({
      basic: f.basic,
      advanced: f.advanced,
      reviewHandoff: handoff,
    }),
  ).rejects.toThrow(/consumer|workflow|version/i);
  const output = await reportWorkflow.runReportAndAssistantPackageWorkflowV5({
    basic: f.basic,
    advanced: f.advanced,
    reviewHandoff: handoff,
  });
  expect(output.handoff.assistantPack.assessmentSummary.confidenceSummary).toBe(
    handoff.publicSummary.evidenceConfidence.playerSummary,
  );
  for (const value of [
    handoff.publicSummary,
    output.handoff.report,
    output.handoff.reportMarkdown,
    output.handoff.assistantPack,
  ])
    expect(JSON.stringify(value)).not.toMatch(
      /tutorSources|tutorModel|D14SamplingSelection|JointFeasibilityReport|ConditionalSupportReadiness|supportReadiness|supportCoverage|candidateOracleIds|BoundTutor/,
    );
  const alignedInput = workflow.alignModule3Inputs(
    { ...params, policies: createDefaultModule3PolicyBundle(true), playerIntent: null },
    true,
  );
  const reg = workflow.createReviewWorkflowV2Registry({
    roleAware: true,
    roleContext: true,
    abilityScope: true,
    modeAllocation: true,
    filteringConsumption: true,
    permissionWindows: true,
    resourceConsumption: true,
    topLibraryConsumption: true,
    tutorWindows: true,
    sampledWindows: params.sampledWindows,
    supportWindows,
  });
  const raw = {
    alignedInput,
    reviewResult: handoff.internal.reviewResult,
    finalLedger: handoff.internal.finalLedger,
    jointFeasibility: handoff.internal.jointFeasibility,
    sampledReadiness: vector.sampledReadiness,
    supportReadiness: vector.supportReadiness,
  };
  const forged = structuredClone(raw);
  forged.supportReadiness!.inputHash = hash("foreign-tutor-support");
  expect(() => reg.get("R-40")!.validateOutput!(forged, { featureVector: vector })).toThrow(
    /support|source|binding/i,
  );
  const { supportValidation: _v, ...noValidation } = {
    ...handoff.internal,
    alignedInput,
    sampledValidation: params.sampledWindows,
    supportReadiness: vector.supportReadiness,
    supportValidation: { ...params.sampledWindows, selection: vector.supportReadiness!.selection },
  };
  expect(() => buildReviewEvaluationHandoff(noValidation)).toThrow(
    /support.*validation|support.*context/i,
  );
  expect(reg.get("D-14")!.manifest.version).toBe("2.11.0");
  expect(reg.get("M3-HANDOFF")!.manifest.version).toBe("1.11.0");
  expect(hash(params)).toBe(before);
}, 60000);

it("selects the complete narrow-tutor consumer without widening the previous workflow", async () => {
  expect(workflow).toHaveProperty("runReviewEvaluationWorkflowV14");
  expect(reportWorkflow).toHaveProperty("runReportAndAssistantPackageWorkflowV6");
  const f = createReviewedContextFixture({
    withTutorRole: "Worldly Tutor",
    withSupportRole: "Dispel",
    withTopLibraryRole: "Citadel",
  });
  const component = f.basic.cardFacts.find((card) => card.name === "Forest")!,
    support = f.basic.cardFacts.find((card) => card.name === "Dispel")!;
  Object.assign(f.advanced.initialPlan.paths[0], {
    commanderDependence: "independent",
    requiredZones: ["hand"],
    manaThreshold: 0,
    keySlotOracleIds: [component.oracleId],
  });
  const ability = f.basic.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === support.oracleId,
    )!.abilities[0],
    reader = createWorkspaceArtifactReader(process.cwd()),
    reference = createPinnedRulesReference({
      reader,
      manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
    }).reference;
  const selection = {
    schemaVersion: "D14SamplingSelection@4",
    tutorModel: "source-bound-single-search@2",
    method: "declared-policy-sampling",
    seed: "narrow-primary-unit",
    sampleCount: 8,
    confidenceLevel: 0.95,
    intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
    manaSourcePolicy: "BoundManaSourcePolicy@3",
    permissionModel: "source-bound-shared-turn@1",
    budget: { perWindowMaximumTransitions: 100000, perWindowMaximumCompilerOperations: 1000000 },
  };
  const supportWindows = {
    schemaVersion: "D14SupportSelection@3",
    sampling: selection,
    turns: [1],
    supportScenarios: [
      {
        eventId: "component:plan:" + f.advanced.initialPlan.paths[0].claimId,
        sourcePhysicalId: "deck-copy:" + support.oracleId + ":0",
        definitionId: ability.definitionId,
        scenario: { kind: "counter", threatOracleId: support.oracleId },
      },
    ],
  };
  const params = {
    basic: f.basic,
    advanced: f.advanced,
    reviewPackage: buildValidReviewPackage(f.basic, f.advanced),
    sampledWindows: { reader, reference, selection },
    supportWindows,
  };
  const handoff = (await workflow.runReviewEvaluationWorkflowV14(params)).handoff,
    vector = handoff.internal.featureVector;
  expect(handoff.publicSummary.versions.workflowVersion).toBe("14.0.0");
  expect(vector.nodeVersion).toBe("2.15.0");
  expect(vector.sampledReadiness?.schemaVersion).toBe("JointFeasibilityReport@7");
  expect(vector.supportReadiness?.schemaVersion).toBe("ConditionalSupportReadiness@3");
  expect(
    vector.sampledReadiness!.actionCatalog.some(
      (row) =>
        row.kind === "tutor" &&
        row.selectedForExecution &&
        row.oracleId === f.basic.cardFacts.find((card) => card.name === "Worldly Tutor")!.oracleId,
    ),
  ).toBe(true);
  expect(handoff.internal.evidenceConfidence.nodeVersion).toBe("2.14.0");
  await expect(workflow.runReviewEvaluationWorkflowV13(params)).rejects.toThrow(
    /tutor|grammar|workflow|version/i,
  );
  await expect(
    reportWorkflow.runReportAndAssistantPackageWorkflowV5({
      basic: f.basic,
      advanced: f.advanced,
      reviewHandoff: handoff,
    }),
  ).rejects.toThrow(/consumer|workflow|version/i);
  const output = await reportWorkflow.runReportAndAssistantPackageWorkflowV6({
    basic: f.basic,
    advanced: f.advanced,
    reviewHandoff: handoff,
  });
  expect(output.handoff.assistantPack.nodeVersion).toBe("1.7.0");
  expect(output.handoff.privacyVerifiedZeroLeaks).toBe(true);
  expect(output.handoff.assistantPack.assessmentSummary.confidenceSummary).toBe(
    handoff.publicSummary.evidenceConfidence.playerSummary,
  );
}, 60000);

it("consumes permanent tutor lifecycles in the declared primary calculation and safe report", async () => {
  expect(workflow).toHaveProperty("runReviewEvaluationWorkflowV15");
  expect(reportWorkflow).toHaveProperty("runReportAndAssistantPackageWorkflowV7");
  const f = createReviewedContextFixture({
    withPermanentTutorRole: "Spellseeker",
    withTutorRole: "Demonic Tutor",
    withSupportRole: "Dispel",
    withTopLibraryRole: "Citadel",
    withResourceSources: ["Island", "Sol Ring"],
  });
  const target = f.basic.cardFacts.find((card) => card.name === "Demonic Tutor")!,
    support = f.basic.cardFacts.find((card) => card.name === "Dispel")!;
  Object.assign(f.advanced.initialPlan.paths[0], {
    commanderDependence: "independent",
    requiredZones: ["hand"],
    manaThreshold: 0,
    keySlotOracleIds: [target.oracleId],
  });
  const ability = f.basic.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === support.oracleId,
    )!.abilities[0],
    reader = createWorkspaceArtifactReader(process.cwd()),
    reference = createPinnedRulesReference({
      reader,
      manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
    }).reference;
  const selection = {
    schemaVersion: "D14SamplingSelection@5",
    tutorModel: "source-bound-permanent-and-spell@1",
    method: "declared-policy-sampling",
    seed: "permanent-primary-unit",
    sampleCount: 8,
    confidenceLevel: 0.95,
    intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
    manaSourcePolicy: "BoundManaSourcePolicy@3",
    permissionModel: "source-bound-shared-turn@1",
    budget: { perWindowMaximumTransitions: 100000, perWindowMaximumCompilerOperations: 1000000 },
  };
  const supportWindows = {
    schemaVersion: "D14SupportSelection@4",
    sampling: selection,
    turns: [3],
    supportScenarios: [
      {
        eventId: "component:plan:" + f.advanced.initialPlan.paths[0].claimId,
        sourcePhysicalId: "deck-copy:" + support.oracleId + ":0",
        definitionId: ability.definitionId,
        scenario: { kind: "counter", threatOracleId: support.oracleId },
      },
    ],
  };
  const params = {
      basic: f.basic,
      advanced: f.advanced,
      reviewPackage: buildValidReviewPackage(f.basic, f.advanced),
      sampledWindows: { reader, reference, selection },
      supportWindows,
    },
    before = hash(params);
  const handoff = (await workflow.runReviewEvaluationWorkflowV15(params)).handoff,
    vector = handoff.internal.featureVector;
  expect(handoff.publicSummary.versions.workflowVersion).toBe("15.0.0");
  expect(vector.nodeVersion).toBe("2.16.0");
  expect(vector.sampledReadiness?.schemaVersion).toBe("JointFeasibilityReport@8");
  expect(vector.supportReadiness?.schemaVersion).toBe("ConditionalSupportReadiness@4");
  const entry = f.basic.cardFacts.find((card) => card.name === "Spellseeker")!;
  expect(
    vector.sampledReadiness!.actionCatalog.some(
      (row) => row.oracleId === entry.oracleId && row.kind === "tutor" && row.selectedForExecution,
    ),
  ).toBe(true);
  expect(handoff.internal.evidenceConfidence.nodeVersion).toBe("2.15.0");
  expect(handoff.internal.evidenceConfidence.playerSummary).toContain("Permanent tutors");
  await expect(workflow.runReviewEvaluationWorkflowV14(params)).rejects.toThrow(
    /permanent|workflow|selection|version/i,
  );
  const output = await reportWorkflow.runReportAndAssistantPackageWorkflowV7({
    basic: f.basic,
    advanced: f.advanced,
    reviewHandoff: handoff,
  });
  expect(output.handoff.assistantPack.nodeVersion).toBe("1.8.0");
  expect(output.handoff.privacyVerifiedZeroLeaks).toBe(true);
  await expect(
    reportWorkflow.runReportAndAssistantPackageWorkflowV6({
      basic: f.basic,
      advanced: f.advanced,
      reviewHandoff: handoff,
    }),
  ).rejects.toThrow(/consumer|workflow|version/i);
  for (const value of [
    handoff.publicSummary,
    output.handoff.report,
    output.handoff.reportMarkdown,
    output.handoff.assistantPack,
  ])
    expect(JSON.stringify(value)).not.toMatch(
      /permanentTutorSources|commanderCasts|BoundPermanentTutor|D14SamplingSelection|JointFeasibilityReport|ConditionalSupportReadiness/,
    );
  expect(hash(params)).toBe(before);
}, 60000);

it("consumes bound source-zone readiness through the explicitly selected primary workflow and report", async () => {
  expect(workflow).toHaveProperty("runReviewEvaluationWorkflowV16");
  expect(reportWorkflow).toHaveProperty("runReportAndAssistantPackageWorkflowV8");
  const f = createReviewedContextFixture({
    withPermanentTutorRole: "Spellseeker",
    withTutorRole: "Demonic Tutor",
    withSupportRole: "Dispel",
    withTopLibraryRole: "Citadel",
    withResourceSources: ["Island", "Sol Ring"],
  });
  const target = f.basic.cardFacts.find((card) => card.name === "Demonic Tutor")!,
    support = f.basic.cardFacts.find((card) => card.name === "Dispel")!;
  Object.assign(f.advanced.initialPlan.paths[0], {
    commanderDependence: "independent",
    requiredZones: ["hand"],
    manaThreshold: 0,
    keySlotOracleIds: [target.oracleId],
  });
  const ability = f.basic.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === support.oracleId,
    )!.abilities[0],
    reader = createWorkspaceArtifactReader(process.cwd()),
    reference = createPinnedRulesReference({
      reader,
      manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
    }).reference;
  const selection = {
    schemaVersion: "D14SamplingSelection@6",
    tutorModel: "source-bound-permanent-and-spell@1",
    startingFrameModel: "source-bound-starting-frame@2",
    method: "declared-policy-sampling",
    seed: "permanent-primary-unit",
    sampleCount: 8,
    confidenceLevel: 0.95,
    intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
    manaSourcePolicy: "BoundManaSourcePolicy@3",
    permissionModel: "source-bound-shared-turn@1",
    budget: { perWindowMaximumTransitions: 100000, perWindowMaximumCompilerOperations: 1000000 },
  };
  const supportWindows = {
    schemaVersion: "D14SupportSelection@5",
    sampling: selection,
    turns: [3],
    supportScenarios: [
      {
        eventId: "component:plan:" + f.advanced.initialPlan.paths[0].claimId,
        sourcePhysicalId: "deck-copy:" + support.oracleId + ":0",
        definitionId: ability.definitionId,
        scenario: { kind: "counter", threatOracleId: support.oracleId },
      },
    ],
  };
  const params = {
      basic: f.basic,
      advanced: f.advanced,
      reviewPackage: buildValidReviewPackage(f.basic, f.advanced),
      sampledWindows: { reader, reference, selection },
      supportWindows,
    },
    before = hash(params);
  const handoff = (await workflow.runReviewEvaluationWorkflowV16(params)).handoff,
    vector = handoff.internal.featureVector;
  expect(handoff.publicSummary.versions.workflowVersion).toBe("16.0.0");
  expect(vector.nodeVersion).toBe("2.17.0");
  expect(vector.sampledReadiness?.schemaVersion).toBe("JointFeasibilityReport@9");
  expect(vector.supportReadiness?.schemaVersion).toBe("ConditionalSupportReadiness@5");
  const entry = f.basic.cardFacts.find((card) => card.name === "Spellseeker")!;
  expect(
    vector.sampledReadiness!.actionCatalog.some(
      (row) => row.oracleId === entry.oracleId && row.kind === "tutor" && row.selectedForExecution,
    ),
  ).toBe(true);
  expect(handoff.internal.evidenceConfidence.nodeVersion).toBe("2.16.0");
  expect(handoff.internal.evidenceConfidence.playerSummary).toContain("Permanent tutors");
  await expect(workflow.runReviewEvaluationWorkflowV15(params)).rejects.toThrow(
    /permanent|workflow|selection|version/i,
  );
  const output = await reportWorkflow.runReportAndAssistantPackageWorkflowV8({
    basic: f.basic,
    advanced: f.advanced,
    reviewHandoff: handoff,
  });
  expect(output.handoff.assistantPack.nodeVersion).toBe("1.9.0");
  expect(output.handoff.privacyVerifiedZeroLeaks).toBe(true);
  await expect(
    reportWorkflow.runReportAndAssistantPackageWorkflowV7({
      basic: f.basic,
      advanced: f.advanced,
      reviewHandoff: handoff,
    }),
  ).rejects.toThrow(/consumer|workflow|version/i);
  for (const value of [
    handoff.publicSummary,
    output.handoff.report,
    output.handoff.reportMarkdown,
    output.handoff.assistantPack,
  ])
    expect(JSON.stringify(value)).not.toMatch(
      /permanentTutorSources|commanderCasts|BoundPermanentTutor|D14SamplingSelection|JointFeasibilityReport|ConditionalSupportReadiness/,
    );
  expect(hash(params)).toBe(before);
}, 60000);

it("selects physical recovery support in the complete primary workflow and safe report", async () => {
  expect(workflow).toHaveProperty("runReviewEvaluationWorkflowV17");
  expect(reportWorkflow).toHaveProperty("runReportAndAssistantPackageWorkflowV9");
  const f = createReviewedContextFixture({
    withPermanentTutorRole: "Spellseeker",
    withTutorRole: "Demonic Tutor",
    withSupportRole: "Dispel",
    withTopLibraryRole: "Citadel",
    withResourceSources: ["Island", "Sol Ring"],
  });
  const target = f.basic.cardFacts.find((card) => card.name === "Demonic Tutor")!,
    support = f.basic.cardFacts.find((card) => card.name === "Dispel")!;
  Object.assign(f.advanced.initialPlan.paths[0], {
    commanderDependence: "independent",
    requiredZones: ["hand"],
    manaThreshold: 0,
    keySlotOracleIds: [target.oracleId],
  });
  const ability = f.basic.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === support.oracleId,
    )!.abilities[0],
    reader = createWorkspaceArtifactReader(process.cwd()),
    reference = createPinnedRulesReference({
      reader,
      manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
    }).reference;
  const selection = {
    schemaVersion: "D14SamplingSelection@6",
    tutorModel: "source-bound-permanent-and-spell@1",
    startingFrameModel: "source-bound-starting-frame@2",
    method: "declared-policy-sampling",
    seed: "permanent-primary-unit",
    sampleCount: 8,
    confidenceLevel: 0.95,
    intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
    manaSourcePolicy: "BoundManaSourcePolicy@3",
    permissionModel: "source-bound-shared-turn@1",
    budget: { perWindowMaximumTransitions: 100000, perWindowMaximumCompilerOperations: 1000000 },
  };
  const supportWindows = {
    schemaVersion: "D14SupportSelection@6",
    recoveryModel: "physical-bound-restoration@1",
    sampling: selection,
    turns: [3],
    supportScenarios: [
      {
        eventId: "component:plan:" + f.advanced.initialPlan.paths[0].claimId,
        sourcePhysicalId: "deck-copy:" + support.oracleId + ":0",
        definitionId: ability.definitionId,
        scenario: { kind: "counter", threatOracleId: support.oracleId },
      },
    ],
  };
  const params = {
      basic: f.basic,
      advanced: f.advanced,
      reviewPackage: buildValidReviewPackage(f.basic, f.advanced),
      sampledWindows: { reader, reference, selection },
      supportWindows,
    },
    before = hash(params);
  const handoff = (await workflow.runReviewEvaluationWorkflowV17(params)).handoff,
    vector = handoff.internal.featureVector;
  expect(handoff.publicSummary.versions.workflowVersion).toBe("17.0.0");
  expect(vector.nodeVersion).toBe("2.18.0");
  expect(vector.sampledReadiness?.schemaVersion).toBe("JointFeasibilityReport@9");
  expect(vector.supportReadiness?.schemaVersion).toBe("ConditionalSupportReadiness@6");
  const entry = f.basic.cardFacts.find((card) => card.name === "Spellseeker")!;
  expect(
    vector.sampledReadiness!.actionCatalog.some(
      (row) => row.oracleId === entry.oracleId && row.kind === "tutor" && row.selectedForExecution,
    ),
  ).toBe(true);
  expect(handoff.internal.evidenceConfidence.nodeVersion).toBe("2.17.0");
  expect(handoff.internal.evidenceConfidence.playerSummary).toContain("Permanent tutors");
  await expect(workflow.runReviewEvaluationWorkflowV16(params)).rejects.toThrow(
    /permanent|workflow|selection|version/i,
  );
  const output = await reportWorkflow.runReportAndAssistantPackageWorkflowV9({
    basic: f.basic,
    advanced: f.advanced,
    reviewHandoff: handoff,
  });
  expect(output.handoff.assistantPack.nodeVersion).toBe("1.10.0");
  expect(output.handoff.privacyVerifiedZeroLeaks).toBe(true);
  await expect(
    reportWorkflow.runReportAndAssistantPackageWorkflowV8({
      basic: f.basic,
      advanced: f.advanced,
      reviewHandoff: handoff,
    }),
  ).rejects.toThrow(/consumer|workflow|version/i);
  for (const value of [
    handoff.publicSummary,
    output.handoff.report,
    output.handoff.reportMarkdown,
    output.handoff.assistantPack,
  ])
    expect(JSON.stringify(value)).not.toMatch(
      /permanentTutorSources|commanderCasts|BoundPermanentTutor|D14SamplingSelection|JointFeasibilityReport|ConditionalSupportReadiness/,
    );
  expect(hash(params)).toBe(before);
}, 60000);

it("selects physical response support in the complete primary workflow and safe report", async () => {
  expect(workflow).toHaveProperty("runReviewEvaluationWorkflowV18");
  expect(reportWorkflow).toHaveProperty("runReportAndAssistantPackageWorkflowV10");
  const f = createReviewedContextFixture({
    withPermanentTutorRole: "Spellseeker",
    withTutorRole: "Demonic Tutor",
    withSupportRole: "Dispel",
    withTopLibraryRole: "Citadel",
    withResourceSources: ["Island", "Sol Ring"],
  });
  const target = f.basic.cardFacts.find((card) => card.name === "Demonic Tutor")!,
    support = f.basic.cardFacts.find((card) => card.name === "Dispel")!;
  Object.assign(f.advanced.initialPlan.paths[0], {
    commanderDependence: "independent",
    requiredZones: ["hand"],
    manaThreshold: 0,
    keySlotOracleIds: [target.oracleId],
  });
  const ability = f.basic.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === support.oracleId,
    )!.abilities[0],
    reader = createWorkspaceArtifactReader(process.cwd()),
    reference = createPinnedRulesReference({
      reader,
      manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
    }).reference;
  const selection = {
    schemaVersion: "D14SamplingSelection@6",
    tutorModel: "source-bound-permanent-and-spell@1",
    startingFrameModel: "source-bound-starting-frame@2",
    method: "declared-policy-sampling",
    seed: "permanent-primary-unit",
    sampleCount: 8,
    confidenceLevel: 0.95,
    intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
    manaSourcePolicy: "BoundManaSourcePolicy@3",
    permissionModel: "source-bound-shared-turn@1",
    budget: { perWindowMaximumTransitions: 100000, perWindowMaximumCompilerOperations: 1000000 },
  };
  const supportWindows = {
    schemaVersion: "D14SupportSelection@7",
    recoveryModel: "physical-bound-restoration@1",
    sharedSupportModel: "physical-cost-objects@1",
    sampling: selection,
    turns: [3],
    supportScenarios: [
      {
        eventId: "component:plan:" + f.advanced.initialPlan.paths[0].claimId,
        sourcePhysicalId: "deck-copy:" + support.oracleId + ":0",
        definitionId: ability.definitionId,
        scenario: { kind: "counter", threatOracleId: support.oracleId },
      },
    ],
  };
  const params = {
      basic: f.basic,
      advanced: f.advanced,
      reviewPackage: buildValidReviewPackage(f.basic, f.advanced),
      sampledWindows: { reader, reference, selection },
      supportWindows,
    },
    before = hash(params);
  const handoff = (await workflow.runReviewEvaluationWorkflowV18(params)).handoff,
    vector = handoff.internal.featureVector;
  expect(handoff.publicSummary.versions.workflowVersion).toBe("18.0.0");
  expect(vector.nodeVersion).toBe("2.19.0");
  expect(vector.sampledReadiness?.schemaVersion).toBe("JointFeasibilityReport@9");
  expect(vector.supportReadiness?.schemaVersion).toBe("ConditionalSupportReadiness@7");
  const entry = f.basic.cardFacts.find((card) => card.name === "Spellseeker")!;
  expect(
    vector.sampledReadiness!.actionCatalog.some(
      (row) => row.oracleId === entry.oracleId && row.kind === "tutor" && row.selectedForExecution,
    ),
  ).toBe(true);
  expect(handoff.internal.evidenceConfidence.nodeVersion).toBe("2.18.0");
  expect(handoff.internal.evidenceConfidence.playerSummary).toContain("Permanent tutors");
  await expect(workflow.runReviewEvaluationWorkflowV17(params)).rejects.toThrow(
    /permanent|workflow|selection|version/i,
  );
  const output = await reportWorkflow.runReportAndAssistantPackageWorkflowV10({
    basic: f.basic,
    advanced: f.advanced,
    reviewHandoff: handoff,
  });
  expect(output.handoff.assistantPack.nodeVersion).toBe("1.11.0");
  expect(output.handoff.privacyVerifiedZeroLeaks).toBe(true);
  await expect(
    reportWorkflow.runReportAndAssistantPackageWorkflowV9({
      basic: f.basic,
      advanced: f.advanced,
      reviewHandoff: handoff,
    }),
  ).rejects.toThrow(/consumer|workflow|version/i);
  for (const value of [
    handoff.publicSummary,
    output.handoff.report,
    output.handoff.reportMarkdown,
    output.handoff.assistantPack,
  ])
    expect(JSON.stringify(value)).not.toMatch(
      /permanentTutorSources|commanderCasts|BoundPermanentTutor|D14SamplingSelection|JointFeasibilityReport|ConditionalSupportReadiness/,
    );
  expect(hash(params)).toBe(before);
}, 60000);

it("selects component deployment and response support in the complete primary workflow and safe report", async () => {
  expect(workflow).toHaveProperty("runReviewEvaluationWorkflowV19");
  expect(reportWorkflow).toHaveProperty("runReportAndAssistantPackageWorkflowV11");
  const f = createReviewedContextFixture({
    withPermanentTutorRole: "Spellseeker",
    withTutorRole: "Demonic Tutor",
    withSupportRole: "Dispel",
    withTopLibraryRole: "Citadel",
    withResourceSources: ["Island", "Sol Ring"],
  });
  const target = f.basic.cardFacts.find((card) => card.name === "Demonic Tutor")!,
    support = f.basic.cardFacts.find((card) => card.name === "Dispel")!;
  Object.assign(f.advanced.initialPlan.paths[0], {
    commanderDependence: "independent",
    requiredZones: ["hand"],
    manaThreshold: 0,
    keySlotOracleIds: [target.oracleId],
  });
  const ability = f.basic.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === support.oracleId,
    )!.abilities[0],
    reader = createWorkspaceArtifactReader(process.cwd()),
    reference = createPinnedRulesReference({
      reader,
      manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
    }).reference;
  const selection = {
    schemaVersion: "D14SamplingSelection@7",
    tutorModel: "source-bound-permanent-and-spell@1",
    startingFrameModel: "source-bound-starting-frame@2",
    componentModel: "source-bound-inactive-bodies@2",
    method: "declared-policy-sampling",
    seed: "permanent-primary-unit",
    sampleCount: 8,
    confidenceLevel: 0.95,
    intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
    manaSourcePolicy: "BoundManaSourcePolicy@3",
    permissionModel: "source-bound-shared-turn@1",
    budget: { perWindowMaximumTransitions: 100000, perWindowMaximumCompilerOperations: 1000000 },
  };
  const supportWindows = {
    schemaVersion: "D14SupportSelection@8",
    recoveryModel: "physical-bound-restoration@1",
    sharedSupportModel: "physical-cost-objects@1",
    componentSupportModel: "source-bound-components-with-physical-support@1",
    sampling: selection,
    turns: [3],
    supportScenarios: [
      {
        eventId: "component:plan:" + f.advanced.initialPlan.paths[0].claimId,
        sourcePhysicalId: "deck-copy:" + support.oracleId + ":0",
        definitionId: ability.definitionId,
        scenario: { kind: "counter", threatOracleId: support.oracleId },
      },
    ],
  };
  const params = {
      basic: f.basic,
      advanced: f.advanced,
      reviewPackage: buildValidReviewPackage(f.basic, f.advanced),
      sampledWindows: { reader, reference, selection },
      supportWindows,
    },
    before = hash(params);
  const handoff = (await workflow.runReviewEvaluationWorkflowV19(params)).handoff,
    vector = handoff.internal.featureVector;
  expect(handoff.publicSummary.versions.workflowVersion).toBe("19.0.0");
  expect(vector.nodeVersion).toBe("2.20.0");
  expect(vector.sampledReadiness?.schemaVersion).toBe("JointFeasibilityReport@10");
  expect(vector.supportReadiness?.schemaVersion).toBe("ConditionalSupportReadiness@8");
  const entry = f.basic.cardFacts.find((card) => card.name === "Spellseeker")!;
  expect(
    vector.sampledReadiness!.actionCatalog.some(
      (row) => row.oracleId === entry.oracleId && row.kind === "tutor" && row.selectedForExecution,
    ),
  ).toBe(true);
  expect(handoff.internal.evidenceConfidence.nodeVersion).toBe("2.19.0");
  expect(handoff.internal.evidenceConfidence.playerSummary).toContain("Permanent tutors");
  await expect(workflow.runReviewEvaluationWorkflowV18(params)).rejects.toThrow(
    /permanent|workflow|selection|version/i,
  );
  const output = await reportWorkflow.runReportAndAssistantPackageWorkflowV11({
    basic: f.basic,
    advanced: f.advanced,
    reviewHandoff: handoff,
  });
  expect(output.handoff.assistantPack.nodeVersion).toBe("1.12.0");
  expect(output.handoff.privacyVerifiedZeroLeaks).toBe(true);
  await expect(
    reportWorkflow.runReportAndAssistantPackageWorkflowV10({
      basic: f.basic,
      advanced: f.advanced,
      reviewHandoff: handoff,
    }),
  ).rejects.toThrow(/consumer|workflow|version/i);
  for (const value of [
    handoff.publicSummary,
    output.handoff.report,
    output.handoff.reportMarkdown,
    output.handoff.assistantPack,
  ])
    expect(JSON.stringify(value)).not.toMatch(
      /permanentTutorSources|commanderCasts|BoundPermanentTutor|D14SamplingSelection|JointFeasibilityReport|ConditionalSupportReadiness/,
    );
  expect(hash(params)).toBe(before);
}, 60000);

it("allows component deployment without a declared opposing threat in the complete primary workflow and safe report", async () => {
  expect(workflow).toHaveProperty("runReviewEvaluationWorkflowV19");
  expect(reportWorkflow).toHaveProperty("runReportAndAssistantPackageWorkflowV11");
  const f = createReviewedContextFixture({
    withPermanentTutorRole: "Spellseeker",
    withTutorRole: "Demonic Tutor",
    withSupportRole: "Dispel",
    withTopLibraryRole: "Citadel",
    withResourceSources: ["Island", "Sol Ring"],
  });
  const target = f.basic.cardFacts.find((card) => card.name === "Demonic Tutor")!,
    support = f.basic.cardFacts.find((card) => card.name === "Dispel")!;
  Object.assign(f.advanced.initialPlan.paths[0], {
    commanderDependence: "independent",
    requiredZones: ["hand"],
    manaThreshold: 0,
    keySlotOracleIds: [target.oracleId],
  });
  const ability = f.basic.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === support.oracleId,
    )!.abilities[0],
    reader = createWorkspaceArtifactReader(process.cwd()),
    reference = createPinnedRulesReference({
      reader,
      manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
    }).reference;
  const selection = {
    schemaVersion: "D14SamplingSelection@7",
    tutorModel: "source-bound-permanent-and-spell@1",
    startingFrameModel: "source-bound-starting-frame@2",
    componentModel: "source-bound-inactive-bodies@2",
    method: "declared-policy-sampling",
    seed: "permanent-primary-unit",
    sampleCount: 8,
    confidenceLevel: 0.95,
    intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
    manaSourcePolicy: "BoundManaSourcePolicy@3",
    permissionModel: "source-bound-shared-turn@1",
    budget: { perWindowMaximumTransitions: 100000, perWindowMaximumCompilerOperations: 1000000 },
  };
  const supportWindows = {
    schemaVersion: "D14SupportSelection@8",
    recoveryModel: "physical-bound-restoration@1",
    sharedSupportModel: "physical-cost-objects@1",
    componentSupportModel: "source-bound-components-with-physical-support@1",
    sampling: selection,
    turns: [3],
    supportScenarios: [
      {
        eventId: "component:plan:" + f.advanced.initialPlan.paths[0].claimId,
        sourcePhysicalId: "deck-copy:" + support.oracleId + ":0",
        definitionId: ability.definitionId,
        scenario: { kind: "counter", threatOracleId: support.oracleId },
      },
    ],
  };
  const params = {
      basic: f.basic,
      advanced: f.advanced,
      reviewPackage: buildValidReviewPackage(f.basic, f.advanced),
      sampledWindows: { reader, reference, selection },
    },
    before = hash(params);
  const handoff = (await workflow.runReviewEvaluationWorkflowV19(params)).handoff,
    vector = handoff.internal.featureVector;
  expect(handoff.publicSummary.versions.workflowVersion).toBe("19.0.0");
  expect(vector.nodeVersion).toBe("2.20.0");
  expect(vector.sampledReadiness?.schemaVersion).toBe("JointFeasibilityReport@10");
  expect(vector.supportReadiness).toBeUndefined();
  const entry = f.basic.cardFacts.find((card) => card.name === "Spellseeker")!;
  expect(
    vector.sampledReadiness!.actionCatalog.some(
      (row) => row.oracleId === entry.oracleId && row.kind === "tutor" && row.selectedForExecution,
    ),
  ).toBe(true);
  expect(handoff.internal.evidenceConfidence.nodeVersion).toBe("2.19.0");
  expect(handoff.internal.evidenceConfidence.playerSummary).toContain("Permanent tutors");
  await expect(
    workflow.runReviewEvaluationWorkflowV18({ ...params, supportWindows: undefined }),
  ).rejects.toThrow(/permanent|workflow|selection|version/i);
  const output = await reportWorkflow.runReportAndAssistantPackageWorkflowV11({
    basic: f.basic,
    advanced: f.advanced,
    reviewHandoff: handoff,
  });
  expect(output.handoff.assistantPack.nodeVersion).toBe("1.12.0");
  expect(output.handoff.privacyVerifiedZeroLeaks).toBe(true);
  await expect(
    reportWorkflow.runReportAndAssistantPackageWorkflowV10({
      basic: f.basic,
      advanced: f.advanced,
      reviewHandoff: handoff,
    }),
  ).rejects.toThrow(/consumer|workflow|version/i);
  for (const value of [
    handoff.publicSummary,
    output.handoff.report,
    output.handoff.reportMarkdown,
    output.handoff.assistantPack,
  ])
    expect(JSON.stringify(value)).not.toMatch(
      /permanentTutorSources|commanderCasts|BoundPermanentTutor|D14SamplingSelection|JointFeasibilityReport|ConditionalSupportReadiness/,
    );
  expect(hash(params)).toBe(before);
}, 60000);

it("consumes detailed stack factors through the primary workflow and safe report in the complete primary workflow and safe report", async () => {
  expect(workflow).toHaveProperty("runReviewEvaluationWorkflowV20");
  expect(reportWorkflow).toHaveProperty("runReportAndAssistantPackageWorkflowV12");
  const f = createReviewedContextFixture({
    withPermanentTutorRole: "Spellseeker",
    withTutorRole: "Demonic Tutor",
    withSupportRole: "Dispel",
    withTopLibraryRole: "Citadel",
    withResourceSources: ["Island", "Sol Ring"],
  });
  f.basic.roleEffectiveness = buildRoleEvidence(f.basic, {
    topLibraryAccess: true,
    stackInteractions: true,
  });
  f.advanced.basicHandoffHash = hash(f.basic);
  const target = f.basic.cardFacts.find((card) => card.name === "Demonic Tutor")!,
    support = f.basic.cardFacts.find((card) => card.name === "Dispel")!;
  Object.assign(f.advanced.initialPlan.paths[0], {
    commanderDependence: "independent",
    requiredZones: ["hand"],
    manaThreshold: 0,
    keySlotOracleIds: [target.oracleId],
  });
  const ability = f.basic.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === support.oracleId,
    )!.abilities[0],
    reader = createWorkspaceArtifactReader(process.cwd()),
    reference = createPinnedRulesReference({
      reader,
      manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
    }).reference;
  const selection = {
    schemaVersion: "D14SamplingSelection@7",
    tutorModel: "source-bound-permanent-and-spell@1",
    startingFrameModel: "source-bound-starting-frame@2",
    componentModel: "source-bound-inactive-bodies@2",
    method: "declared-policy-sampling",
    seed: "permanent-primary-unit",
    sampleCount: 8,
    confidenceLevel: 0.95,
    intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
    manaSourcePolicy: "BoundManaSourcePolicy@3",
    permissionModel: "source-bound-shared-turn@1",
    budget: { perWindowMaximumTransitions: 100000, perWindowMaximumCompilerOperations: 1000000 },
  };
  const supportWindows = {
    schemaVersion: "D14SupportSelection@8",
    recoveryModel: "physical-bound-restoration@1",
    sharedSupportModel: "physical-cost-objects@1",
    componentSupportModel: "source-bound-components-with-physical-support@1",
    sampling: selection,
    turns: [3],
    supportScenarios: [
      {
        eventId: "component:plan:" + f.advanced.initialPlan.paths[0].claimId,
        sourcePhysicalId: "deck-copy:" + support.oracleId + ":0",
        definitionId: ability.definitionId,
        scenario: { kind: "counter", threatOracleId: support.oracleId },
      },
    ],
  };
  const params = {
      basic: f.basic,
      advanced: f.advanced,
      reviewPackage: buildValidReviewPackage(f.basic, f.advanced),
      sampledWindows: { reader, reference, selection },
    },
    before = hash(params);
  const handoff = (await workflow.runReviewEvaluationWorkflowV20(params)).handoff,
    vector = handoff.internal.featureVector;
  expect(handoff.publicSummary.versions.workflowVersion).toBe("20.0.0");
  expect(vector.nodeVersion).toBe("2.21.0");
  expect(vector.sampledReadiness?.schemaVersion).toBe("JointFeasibilityReport@10");
  expect(vector.supportReadiness).toBeUndefined();
  expect(vector.roleSummary!.roleCoverage!.schemaVersion).toBe("RoleUseCoverage@2");
  expect(
    vector.roleSummary!.roleCoverage!.uses.some((use) => use.kind === "stack-interaction-mode"),
  ).toBe(true);
  const entry = f.basic.cardFacts.find((card) => card.name === "Spellseeker")!;
  expect(
    vector.sampledReadiness!.actionCatalog.some(
      (row) => row.oracleId === entry.oracleId && row.kind === "tutor" && row.selectedForExecution,
    ),
  ).toBe(true);
  expect(handoff.internal.evidenceConfidence.nodeVersion).toBe("2.20.0");
  expect(handoff.internal.evidenceConfidence.playerSummary).toContain("Permanent tutors");
  await expect(workflow.runReviewEvaluationWorkflowV19(params)).rejects.toThrow(
    /permanent|workflow|selection|version/i,
  );
  const output = await reportWorkflow.runReportAndAssistantPackageWorkflowV12({
    basic: f.basic,
    advanced: f.advanced,
    reviewHandoff: handoff,
  });
  expect(output.handoff.assistantPack.nodeVersion).toBe("1.13.0");
  expect(output.handoff.privacyVerifiedZeroLeaks).toBe(true);
  await expect(
    reportWorkflow.runReportAndAssistantPackageWorkflowV11({
      basic: f.basic,
      advanced: f.advanced,
      reviewHandoff: handoff,
    }),
  ).rejects.toThrow(/consumer|workflow|version/i);
  for (const value of [
    handoff.publicSummary,
    output.handoff.report,
    output.handoff.reportMarkdown,
    output.handoff.assistantPack,
  ])
    expect(JSON.stringify(value)).not.toMatch(
      /permanentTutorSources|commanderCasts|BoundPermanentTutor|D14SamplingSelection|JointFeasibilityReport|ConditionalSupportReadiness/,
    );
  expect(hash(params)).toBe(before);
}, 60000);
