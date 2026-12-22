import { describe, expect, it } from "vitest";
import * as roles from "../roles/role-evidence";
import fixture from "../__fixtures__/draw-trigger-fixture.json";
import modalFixture from "../__fixtures__/draw-modal-payment-fixture.json";
import restrictedOpportunityFixture from "../__fixtures__/draw-opportunity-restricted-fixture.json";
import * as triggerCompiler from "../roles/draw/draw-trigger-factors";
import * as basicWorkflows from "../workflow-v2";
import { extractBasicStageV2, basicAnalysisHandoffV9Schema } from "../basic-v2";
import { assertPlayerSafeProjection } from "../../03-review-and-evaluation/handoff";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { createReviewedContextFixture } from "../../03-review-and-evaluation/__tests__/review-context-fixtures";
import { buildValidReviewPackage } from "../../03-review-and-evaluation/__tests__/test-fixtures";
import {
  runReviewEvaluationWorkflowV25,
  runReviewEvaluationWorkflowV26,
} from "../../03-review-and-evaluation/workflow-v2";
import { runReportAndAssistantPackageWorkflowV18 } from "../../04-report/workflow-v2";
import * as scopedReviewWorkflows from "../../03-review-and-evaluation/workflow-v2";
import * as scopedReportWorkflows from "../../04-report/workflow-v2";
import {
  createPinnedRulesReference,
  createWorkspaceArtifactReader,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
type Input = Parameters<typeof roles.buildRoleEvidence>[0];
const inputs = fixture.cases as unknown as Record<string, { input: Input }>;
const opts = {
  topLibraryAccess: true,
  stackInteractions: true,
  lifecycleRoles: true,
  conditionalRoleReferences: true,
  drawScalingReferences: true,
  drawTriggerFactors: true,
} as const;
describe("draw payment scope versioning", () => {
  const input = modalFixture.input as unknown as Input;
  const project = (source = input) => {
    expect(triggerCompiler).toHaveProperty("compileDrawTriggerFactorsV2");
    return (
      triggerCompiler as unknown as {
        compileDrawTriggerFactorsV2: (
          i: Input,
          m: ReturnType<typeof roles.projectDrawAccessModes>,
        ) => Array<Record<string, any>>;
      }
    ).compileDrawTriggerFactorsV2(source, roles.projectDrawAccessModes(source));
  };
  const named = (name: string) => {
    const oracle = input.cardFacts.find((f) => f.name === name)!.oracleId;
    return project().find((f) => f.oracleId === oracle)!;
  };
  it("binds draw payment to its printed modal branch while retaining the old trigger projection", () => {
    const oracle = input.cardFacts.find((f) => f.name === "Black Market Connections")!.oracleId;
    const prior = triggerCompiler
      .compileDrawTriggerFactors(input, roles.projectDrawAccessModes(input))
      .find((f) => f.oracleId === oracle)!;
    const current = named("Black Market Connections");
    expect(prior.lifeLossPerTrigger).toBe(6);
    expect(current.lifeLossPerTrigger).toBe(2);
    expect(current.schemaVersion).toBe("DrawTriggerFactors@2");
    expect(current.paymentScope.kind).toBe("selected-mode");
    expect(current.paymentScope.instructionLocators).toHaveLength(1);
    expect(current.paymentScope.evidenceIds.length).toBeGreaterThan(0);
  });
  it("leaves per-card life or return choices unquantified instead of assuming one fixed trigger payment", () => {
    const current = named("Sylvan Library");
    expect(current.lifeLossPerTrigger).toBeNull();
    expect(current.qualityFactor).toBeNull();
    expect(current.status).toBe("unquantified");
    expect(current.reasonCodes).toContain("conditional-life-choice-needs-state");
  });
  it("uses bound branch evidence rather than card names and rejects an unmatched printed branch", () => {
    const renamed = structuredClone(input);
    for (const f of renamed.cardFacts) f.name = "Renamed source";
    const stable = project().map(
      ({ factorId: _factorId, sourceInputHash: _inputHash, ...row }) => row,
    );
    expect(
      project(renamed).map(({ factorId: _factorId, sourceInputHash: _inputHash, ...row }) => row),
    ).toEqual(stable);
    const bad = structuredClone(input),
      oracle = input.cardFacts.find((f) => f.name === "Black Market Connections")!.oracleId,
      face = bad.cardFacts.find((f) => f.oracleId === oracle)!.faces[0];
    for (const line of face.abilityLines) {
      line.text = line.text.replace(/Buy Information/g, "Different Branch");
      line.evidence.excerpt = line.text;
    }
    const current = project(bad).find((f) => f.oracleId === oracle)!;
    expect(current.status).toBe("unquantified");
    expect(current.lifeLossPerTrigger).toBeNull();
    expect(current.reasonCodes).toContain("unbound-draw-payment-mode");
  });
});
describe("explicit scoped draw producer", () => {
  const input = modalFixture.input as unknown as Input;
  const scoped = {
    topLibraryAccess: true,
    stackInteractions: true,
    lifecycleRoles: true,
    conditionalRoleReferences: true,
    drawScalingReferences: true,
    drawTriggerFactors: true,
    tutorUseFacts: true,
    drawPaymentScopes: true,
  } as const;
  it("consumes the new payment scope while keeping the prior producer byte-equivalent", () => {
    const old = roles.buildRoleEvidence(input, { ...opts, tutorUseFacts: true }),
      current = roles.buildRoleEvidence(input, scoped);
    expect(current.schemaVersion).toBe("RoleEvidence@9");
    expect(old.schemaVersion).toBe("RoleEvidence@8");
    const oracle = input.cardFacts.find((f) => f.name === "Black Market Connections")!.oracleId;
    expect(current.drawTriggerFactors!.find((f) => f.oracleId === oracle)!.lifeLossPerTrigger).toBe(
      2,
    );
    expect(old.drawTriggerFactors!.find((f) => f.oracleId === oracle)!.lifeLossPerTrigger).toBe(6);
    const currentUnit = current.contributions
        .filter((r) => r.oracleId === oracle && r.channel === "hand-replenishment")
        .reduce((s, r) => s + r.baseEffectiveness, 0),
      oldUnit = old.contributions
        .filter((r) => r.oracleId === oracle && r.channel === "hand-replenishment")
        .reduce((s, r) => s + r.baseEffectiveness, 0);
    expect(currentUnit).toBeGreaterThan(oldUnit);
    expect(roles.buildRoleEvidence(input, { ...opts, tutorUseFacts: true })).toEqual(old);
  });
  it("binds a new basic stage and declaration to the selected source projection", () => {
    const stage = Reflect.apply(extractBasicStageV2, undefined, [input, "bound-draw-payments"]);
    expect(stage.drawPaymentScopes).toBe("DrawTriggerFactors@2");
    expect(
      stage.drawTriggerFactors.every(
        (f: { schemaVersion: string }) => f.schemaVersion === "DrawTriggerFactors@2",
      ),
    ).toBe(true);
    expect(basicWorkflows).toHaveProperty("BASIC_WORKFLOW_V9_DRAW_PAYMENTS");
    expect(basicWorkflows).toHaveProperty("createBasicV9DrawPaymentRegistry");
  });
  it("blocks scoped payment metadata in nested and serialized player output", () => {
    for (const key of [
      "drawPaymentScopes",
      "paymentScope",
      "instructionLocators",
      "DrawTriggerPaymentScopeContract",
    ])
      for (const value of [
        { nested: [{ [key]: "internal" }] },
        { text: JSON.stringify({ [key]: "internal" }) },
      ])
        expect(() => assertPlayerSafeProjection(value)).toThrow(/privacy boundary/i);
  });
  it("runs scoped payments through the declared normal consumer and rejects the previous consumer", async () => {
    const f = createReviewedContextFixture({
      withTriggeredDrawRole: "Black Market Connections",
      withTutorRole: "Demonic Tutor",
      withTopLibraryRole: "Citadel",
      withResourceSources: ["Island", "Sol Ring"],
    });
    const stage = Reflect.apply(extractBasicStageV2, undefined, [
      { ...f.basic, semanticDependenciesBySource: {} },
      "bound-draw-payments",
    ]);
    Object.assign(f.basic, {
      capabilityFeatures: stage.capabilityFeatures,
      staticSearchPools: stage.staticSearchPools,
    });
    f.basic.roleEffectiveness = roles.buildRoleEvidence(f.basic, scoped);
    f.advanced.basicHandoffHash = hash(f.basic);
    Object.assign(f.advanced.initialPlan.paths[0], {
      commanderDependence: "independent",
      requiredZones: ["hand"],
      manaThreshold: 0,
      keySlotOracleIds: [f.basic.cardFacts.find((c) => c.name === "Demonic Tutor")!.oracleId],
    });
    const reader = createWorkspaceArtifactReader(process.cwd()),
      reference = createPinnedRulesReference({
        reader,
        manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
      }).reference;
    const selection = {
      schemaVersion: "D14SamplingSelection@12",
      dynamicTutorPolicy: "BoundDynamicTutorExecutionPolicy@1",
      dynamicTutorModel: "bound-X-sacrifice-entry@1",
      permanentTutorPolicy: "BoundPermanentTutorPolicy@2",
      componentModel: "source-bound-inactive-bodies@2",
      tutorModel: "source-bound-permanent-and-spell@2",
      startingFrameModel: "source-bound-starting-frame@2",
      ordinaryTutorPolicy: "BoundTutorStatePolicy@3",
      additionalTutorPolicy: "BoundAdditionalTutorPolicy@1",
      policyEvaluation: "sampled-chance-demand@1",
      method: "declared-policy-sampling",
      seed: "scoped-trigger-normal",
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
    await expect(scopedReviewWorkflows.runReviewEvaluationWorkflowV32(params)).rejects.toThrow(
      /explicit|scoped|source facts|payment/i,
    );
    expect(scopedReviewWorkflows).toHaveProperty("runReviewEvaluationWorkflowV33");
    const result = await scopedReviewWorkflows.runReviewEvaluationWorkflowV33(params);
    expect(result.handoff.internal.featureVector.nodeVersion).toBe("2.33.0");
    expect(result.handoff.internal.featureVector.roleSummary!.roleCoverage!.schemaVersion).toBe(
      "RoleUseCoverage@8",
    );
    expect(scopedReportWorkflows).toHaveProperty("runReportAndAssistantPackageWorkflowV25");
    const report = await scopedReportWorkflows.runReportAndAssistantPackageWorkflowV25({
      basic: f.basic,
      advanced: f.advanced,
      reviewHandoff: result.handoff,
    });
    expect(report.handoff.privacyVerifiedZeroLeaks).toBe(true);
    expect(report.handoff.assistantPack.nodeVersion).toBe("1.26.0");
    expect(JSON.stringify(report.handoff)).not.toMatch(
      /drawPaymentScopes|paymentScope|DrawTriggerFactors/,
    );
  }, 60000);
});
const current = (name: string, input = inputs[name].input) => roles.buildRoleEvidence(input, opts);
const factors = (name: string, input = inputs[name].input) => {
  const result = current(name, input);
  expect(result).toHaveProperty("drawTriggerFactors");
  return (result as unknown as { drawTriggerFactors: Array<Record<string, any>> })
    .drawTriggerFactors[0];
};
const units = (result: ReturnType<typeof roles.buildRoleEvidence>) =>
  result.contributions
    .filter((r) => r.channel === "hand-replenishment")
    .reduce((s, r) => s + r.baseEffectiveness, 0);
// Deliberate synthetic rule variants exercise the same source structure. They
// are not new product semantic outputs or independent model acceptance.
function change(name: string, fn: (ability: any, profile: any) => void) {
  const input = structuredClone(inputs[name].input),
    card = input.intrinsicCapabilities.cards[0],
    ability = card.profile.abilities.find(
      (a) =>
        "instructions" in a &&
        a.instructions.some((i) => "operation" in i && i.operation === "draw"),
    )!;
  fn(ability, card.profile);
  card.profileHash = hash(card.profile);
  for (const b of card.abilities)
    b.definitionId =
      "intrinsic:" +
      hash({
        semanticKey: card.semanticKey,
        profileHash: card.profileHash,
        key: b.key,
        pointer: b.pointer,
      });
  for (const row of input.capabilityFeatures.roles)
    row.definitionId = card.abilities.find(
      (b) => b.pointer === row.locator.split("/").slice(0, 3).join("/"),
    )!.definitionId;
  return input;
}
describe("fixed-quantity draw trigger factors", () => {
  it("consumes trigger factors in the declared normal workflow and preserves player privacy", async () => {
    // Frozen upstream semantics in a complete synthetic population, not a Gate.
    const f = createReviewedContextFixture({
      withTriggeredDrawRole: "Phyrexian Arena",
      withScalingDrawRole: true,
      withTutorRole: "Demonic Tutor",
      withTopLibraryRole: "Citadel",
      withResourceSources: ["Island", "Sol Ring"],
    });
    f.basic.roleEffectiveness = roles.buildRoleEvidence(f.basic, opts);
    f.advanced.basicHandoffHash = hash(f.basic);
    Object.assign(f.advanced.initialPlan.paths[0], {
      commanderDependence: "independent",
      requiredZones: ["hand"],
      manaThreshold: 0,
      keySlotOracleIds: [f.basic.cardFacts.find((c) => c.name === "Demonic Tutor")!.oracleId],
    });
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
        seed: "trigger-factors-normal",
        sampleCount: 8,
        confidenceLevel: 0.95,
        intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
        manaSourcePolicy: "BoundManaSourcePolicy@3",
        permissionModel: "source-bound-shared-turn@1",
        budget: {
          perWindowMaximumTransitions: 100000,
          perWindowMaximumCompilerOperations: 1000000,
        },
      };
    const params = {
      basic: f.basic,
      advanced: f.advanced,
      reviewPackage: buildValidReviewPackage(f.basic, f.advanced),
      sampledWindows: { reader, reference, selection },
    };
    await expect(runReviewEvaluationWorkflowV25(params)).rejects.toThrow(/draw trigger|explicit/i);
    const result = await runReviewEvaluationWorkflowV26(params);
    expect(result.handoff.internal.featureVector.nodeVersion).toBe("2.26.0");
    expect(result.handoff.internal.featureVector.roleSummary!.roleCoverage!.schemaVersion).toBe(
      "RoleUseCoverage@6",
    );
    const report = await runReportAndAssistantPackageWorkflowV18({
      basic: f.basic,
      advanced: f.advanced,
      reviewHandoff: result.handoff,
    });
    expect(report.handoff.assistantPack.nodeVersion).toBe("1.19.0");
    expect(report.handoff.privacyVerifiedZeroLeaks).toBe(true);
    expect(JSON.stringify(report.handoff)).not.toMatch(
      /drawTriggerFactors|DrawTriggerFactors|conditionFactor|maintenanceObligations/,
    );
  }, 60000);
  it("records and consumes scheduled life burden without replacing the first-use hand accounting", () => {
    const name = "Phyrexian Arena",
      row = factors(name),
      free = change(
        name,
        (a) => (a.instructions = a.instructions.filter((i: any) => i.operation !== "lose-life")),
      );
    expect(current(name).schemaVersion).toBe("RoleEvidence@7");
    expect(row.cadence).toBe("own-upkeep");
    expect(row.maximumTriggersPerTurn).toBeNull();
    expect(row.standardTurnStepOpportunities).toBe(1);
    expect(row.lifeLossPerTrigger).toBe(1);
    expect(row.firstResolutionHandNet).toBe(0);
    expect(row.perResolutionHandNet).toBe(1);
    expect(units(current(name))).toBeLessThan(units(current(name, free)));
  });
  it("keeps an opponent payment as a draw condition with no stax contribution", () => {
    const row = factors("Rhystic Study");
    expect(row.opponentPayment).toMatchObject({ canPrevent: true, mana: 1 });
    expect(row.conditionFactor).toBeLessThan(1);
    expect(row.unconditionalTriggersPerTurn).toBeNull();
    expect(current("Rhystic Study").contributions.some((r) => r.channel === "stax")).toBe(false);
  });
  it("makes a once-per-turn ceiling affect the same conditional engine", () => {
    const name = "Rhystic Study",
      limited = change(name, (a) => (a.limit = { kind: "once-per-turn" }));
    expect(factors(name, limited).maximumTriggersPerTurn).toBe(1);
    expect(units(current(name, limited))).toBeLessThan(units(current(name)));
  });
  it("retains an ordinal draw event per opponent rather than an unlimited per-card event", () => {
    const row = factors("The Unagi of Kyoshi Island");
    expect(row.cadence).toBe("opponent-draw");
    expect(row.eventOrdinal).toBe(2);
    expect(row.ordinalScope).toBe("each-event-player-per-turn");
    expect(row.triggerReferences.length).toBeGreaterThan(0);
    expect(row.unconditionalTriggersPerTurn).toBeNull();
  });
  it("distinguishes an existing per-card opponent-draw source from the ordinal source", () => {
    expect(inputs).toHaveProperty("Consecrated Sphinx");
    const row = factors("Consecrated Sphinx");
    expect(row.cadence).toBe("opponent-draw");
    expect(row.eventOrdinal).toBeNull();
    expect(row.maximumTriggersPerTurn).toBeNull();
    expect(row.opponentPayment).toBeNull();
    expect(row.qualityFactor).toBeGreaterThan(factors("The Unagi of Kyoshi Island").qualityFactor);
  });
  it("retains source upkeep obligations separately from the opponent payment", () => {
    const row = factors("Mystic Remora");
    expect(row.opponentPayment).toMatchObject({ mana: 4 });
    expect(row.maintenanceObligations.length).toBeGreaterThan(0);
    expect(row.maintenanceFactor).toBeLessThan(1);
    expect(row.evidenceIds.length).toBeGreaterThan(0);
  });
  it("does not read a partly parsed opponent payment as a complete fixed cost", () => {
    const name = "Rhystic Study",
      input = change(name, (a) => {
        a.conditions[0].statement = "Unless the opponent pays {1}{U}.";
        a.instructions[0].statement = "You may draw unless that player pays {1}{U}.";
      });
    expect(factors(name, input).status).toBe("unquantified");
    expect(units(current(name, input))).toBe(0);
  });
  it("does not discount an engine for an opponent-only upkeep loss", () => {
    const name = "Mystic Remora",
      input = change(name, (_a, p) => {
        const upkeep = p.abilities[0];
        upkeep.instructions = [
          {
            clauseKey: "synthetic-loss",
            operation: "lose-life",
            statement: "Each opponent loses 1 life.",
            queryKeys: ["q0"],
            quantityKeys: ["v0"],
            duration: "one-shot",
          },
        ];
        upkeep.queries.find((q: any) => q.queryKey === "q0").players = "each-opponent";
      });
    expect(factors(name, input).maintenanceObligations).toEqual([]);
    expect(factors(name, input).maintenanceFactor).toBe(1);
  });
  it("leaves the sealed prior producer unchanged and rejects detached evidence", () => {
    const name = "Rhystic Study",
      input = inputs[name].input,
      old = roles.buildRoleEvidence(input, {
        topLibraryAccess: true,
        stackInteractions: true,
        lifecycleRoles: true,
        conditionalRoleReferences: true,
        drawScalingReferences: true,
      });
    expect(old.schemaVersion).toBe("RoleEvidence@6");
    expect(old).not.toHaveProperty("drawTriggerFactors");
    const bad = structuredClone(input);
    bad.cardFacts[0].faces[0].abilityLines[0].evidence.excerpt = "Detached";
    expect(() => current(name, bad)).toThrow(/source|evidence|binding/i);
  });
});

describe("distinct structural trigger opportunities", () => {
  const allOptions = {
    ...opts,
    tutorUseFacts: true,
    drawPaymentScopes: true,
    drawTriggerOpportunities: true,
  } as const;
  const previousOptions = { ...opts, tutorUseFacts: true, drawPaymentScopes: true } as const;
  function next(name: string, input = inputs[name].input) {
    return roles.buildRoleEvidence(input, allOptions);
  }
  function factor(name: string, input = inputs[name].input) {
    expect(triggerCompiler).toHaveProperty("compileDrawTriggerFactorsV3");
    return Reflect.get(triggerCompiler, "compileDrawTriggerFactorsV3")(
      input,
      roles.projectDrawAccessModes(input),
    )[0];
  }
  it("distinguishes unrestricted opponent spells from an ordinal opponent draw without changing printed costs", () => {
    const study = next("Rhystic Study"),
      unagi = next("The Unagi of Kyoshi Island");
    expect(study.schemaVersion).toBe("RoleEvidence@10");
    expect(study.policyVersion).toBe("RoleEffectivenessPolicy@7");
    expect(units(study)).toBeGreaterThan(
      units(roles.buildRoleEvidence(inputs["Rhystic Study"].input, previousOptions)),
    );
    expect(units(unagi)).toBeLessThan(
      units(roles.buildRoleEvidence(inputs["The Unagi of Kyoshi Island"].input, previousOptions)),
    );
    expect(units(study)).toBeGreaterThan(units(unagi));
    expect(study.contributions.find((r) => r.channel === "hand-replenishment")!.factors.mana).toBe(
      3,
    );
    expect(unagi.contributions.find((r) => r.channel === "hand-replenishment")!.factors.mana).toBe(
      5,
    );
  });
  it("retains source conditions and supplies explicit activity references rather than an observed event count", () => {
    const study = factor("Rhystic Study"),
      unagi = factor("The Unagi of Kyoshi Island");
    expect(study.opponentPayment).toMatchObject({ mana: 1 });
    expect(unagi.eventOrdinal).toBe(2);
    expect(unagi.ordinalScope).toBe("each-event-player-per-turn");
    expect(study.unconditionalTriggersPerTurn).toBeNull();
    expect(study.opportunityReference.kind).toBe("opponent-spell");
    expect(unagi.opportunityReference.kind).toBe("opponent-nth-card");
    expect(
      study.opportunityReference.scenarios.find(
        (s: { profile: string }) => s.profile === "spell-heavy",
      )!.factor,
    ).toBeGreaterThan(study.cadenceFactor);
    expect(study.opportunityReference.observedEvents).toBeNull();
    expect(study.opportunityReference.selectedProfile).toBe("standard");
  });
  it("preserves scheduled draw and applies the same event rules after an unrelated source label change", () => {
    expect(units(next("Phyrexian Arena"))).toBe(
      units(roles.buildRoleEvidence(inputs["Phyrexian Arena"].input, previousOptions)),
    );
    const input = structuredClone(inputs["Rhystic Study"].input);
    input.cardFacts[0].name = "Synthetic source label";
    input.cardFacts[0].faces[0].name = "Synthetic source label";
    expect(factor("Rhystic Study", input).qualityFactor).toBe(
      factor("Rhystic Study").qualityFactor,
    );
    expect(factor("Mystic Remora").opportunityReference.kind).toBe("opponent-spell");
    expect(factor("Mystic Remora").maintenanceObligations.length).toBeGreaterThan(0);
  });
  it("retains unknown payment and the preceding producer identity", () => {
    const source = inputs["Rhystic Study"].input,
      before = hash(roles.buildRoleEvidence(source, previousOptions));
    next("Rhystic Study");
    expect(hash(roles.buildRoleEvidence(source, previousOptions))).toBe(before);
    const unknown = change("Rhystic Study", (a) => {
      a.conditions[0].statement = "Unless the opponent pays {X}.";
      a.instructions[0].statement = "You may draw unless that player pays {X}.";
    });
    expect(factor("Rhystic Study", unknown).status).toBe("unquantified");
    expect(factor("Rhystic Study", unknown).qualityFactor).toBeNull();
  });
  it("does not give a restricted nonhand spell event the unrestricted spell opportunity reference", () => {
    expect(triggerCompiler).toHaveProperty("compileDrawTriggerFactorsV3");
    const source = restrictedOpportunityFixture.input as unknown as Input,
      rows = Reflect.get(triggerCompiler, "compileDrawTriggerFactorsV3")(
        source,
        roles.projectDrawAccessModes(source),
      ),
      restricted = rows.find((r) => r.cadence === "opponent-spell");
    if (!restricted) throw Error("Missing bound restricted event");
    expect(restricted.opportunityReference.kind).toBe("opponent-zone-spell");
    expect(restricted.cadenceFactor).toBeLessThan(factor("Rhystic Study").cadenceFactor);
    expect(
      restricted.triggerReferences.some((r) => /other than their hand/.test(r.statement)),
    ).toBe(true);
  });
  it("declares the new basic producer and checks its complete opportunity binding", () => {
    expect(basicWorkflows).toHaveProperty("BASIC_WORKFLOW_V9_DRAW_OPPORTUNITIES");
    const registry = Reflect.get(basicWorkflows, "createBasicV9DrawOpportunityRegistry")();
    expect(registry.get("B-01")!.manifest.version).toBe("2.15.0");
    expect(registry.get("B-01")!.writes.basicStage).toBe("BasicExtractedStageV2@13");
    const f = createReviewedContextFixture({
        withTriggeredDrawRole: "Rhystic Study",
        withTutorRole: "Demonic Tutor",
      }),
      stage = Reflect.apply(extractBasicStageV2, undefined, [
        { ...f.basic, semanticDependenciesBySource: {} },
        "bound-draw-opportunities",
      ]);
    expect(stage.drawTriggerOpportunities).toBe("DrawTriggerOpportunityPolicy@1");
    const basic = {
      ...f.basic,
      capabilityFeatures: stage.capabilityFeatures,
      staticSearchPools: stage.staticSearchPools,
    };
    basic.roleEffectiveness = roles.buildRoleEvidence(basic, allOptions);
    expect(basicAnalysisHandoffV9Schema.safeParse(basic).success).toBe(true);
    const detached = structuredClone(basic);
    const row = detached.roleEffectiveness.drawTriggerFactors?.find(
      (r) => "opportunityReference" in r,
    );
    if (!row || !("opportunityReference" in row)) throw Error("Missing opportunity");
    row.opportunityReference.policyHash = hash("forged-opportunity");
    expect(basicAnalysisHandoffV9Schema.safeParse(detached).success).toBe(false);
  });
});
