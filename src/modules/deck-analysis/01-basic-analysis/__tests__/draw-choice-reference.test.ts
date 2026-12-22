import { describe, expect, it } from "vitest";
import * as choices from "../roles/draw/draw-choice-reference";
import * as roles from "../roles/role-evidence";
import fixture from "../__fixtures__/draw-modal-payment-fixture.json";
import referenceFixture from "../__fixtures__/draw-choice-reference-fixture.json";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import * as triggers from "../roles/draw/draw-trigger-factors";
import * as basicWorkflow from "../workflow-v2";
import { extractBasicStageV2 } from "../basic-v2";
import { assertPlayerSafeProjection } from "../../03-review-and-evaluation/handoff";
import * as reviewWorkflow from "../../03-review-and-evaluation/workflow-v2";
import * as reportWorkflow from "../../04-report/workflow-v2";
import { compileWorkflow } from "@/lib/workflow/engine";
import {
  createWorkspaceArtifactReader,
  createPinnedRulesReference,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
type Input = Parameters<typeof roles.buildRoleEvidence>[0];
const input = fixture.input as unknown as Input,
  oracle = input.cardFacts.find((f) => f.name === "Sylvan Library")!.oracleId;
const card = input.intrinsicCapabilities.cards.find((c) => c.oracleId === oracle)!,
  ref = { oracleId: oracle, definitionId: card.abilities[0].definitionId };
const compile = () => {
  expect(choices).toHaveProperty("compileBoundPerCardDrawProgram");
  const result = Reflect.get(choices, "compileBoundPerCardDrawProgram")(input, ref);
  if (!result.supported) throw Error(result.reason);
  return result.program;
};
const resolve = (state: unknown, choice: unknown) => {
  expect(choices).toHaveProperty("resolveBoundPerCardDrawChoice");
  return Reflect.get(choices, "resolveBoundPerCardDrawChoice")(
    input,
    compile(),
    state as choices.PerCardDrawState,
    choice as choices.PerCardDrawChoice,
  );
};
function state(life = 40) {
  return {
    life,
    hand: ["older", "natural"],
    library: ["extra-one", "extra-two", "later"],
    drawnThisTurn: ["natural"],
    knownTop: ["extra-one", "extra-two"],
    scope: "declared-unmodified-own-draw-step" as const,
  };
}
describe("bound per-card draw life and return choices", () => {
  it("binds the complete per-card payment, returned-card selector and scheduled draw step", () => {
    const p = compile();
    expect(p.schemaVersion).toBe("BoundPerCardDrawProgram@1");
    expect(p.additionalDraws).toBe(2);
    expect(p.chosenCards).toBe(2);
    expect(p.lifePerKeptCard).toBe(4);
    expect(p.trigger.step).toBe("draw-step");
    expect(p.trigger.controller).toBe("you");
    expect(p.rules).toContain("504.1");
    expect(p.instructionLocators).toHaveLength(4);
    expect(p.evidenceIds.length).toBeGreaterThan(0);
  });
  it("draws before choosing and permits the natural draw but not an older card", () => {
    const before = state(),
      initial = hash(before),
      result = resolve(before, {
        draw: true,
        cards: [
          { physicalId: "natural", action: "return-top" },
          { physicalId: "extra-two", action: "pay-life" },
        ],
      });
    expect(result.lifePaid).toBe(4);
    expect(result.state.life).toBe(36);
    expect(result.state.hand).toEqual(["older", "extra-one", "extra-two"]);
    expect(result.state.library).toEqual(["natural", "later"]);
    expect(result.handNet).toBe(1);
    expect(hash(before)).toBe(initial);
    expect(() =>
      resolve(before, {
        draw: true,
        cards: [
          { physicalId: "older", action: "return-top" },
          { physicalId: "extra-two", action: "pay-life" },
        ],
      }),
    ).toThrow(/drawn|eligible/i);
  });
  it("separates free selection from paid net gain and preserves return order", () => {
    const result = resolve(state(), {
      draw: true,
      cards: [
        { physicalId: "natural", action: "return-top" },
        { physicalId: "extra-one", action: "return-top" },
      ],
    });
    expect(result.lifePaid).toBe(0);
    expect(result.handNet).toBe(0);
    expect(result.state.library).toEqual(["extra-one", "natural", "later"]);
    expect(result.state.hand).toEqual(["older", "extra-two"]);
    const both = resolve(state(), {
      draw: true,
      cards: [
        { physicalId: "extra-one", action: "pay-life" },
        { physicalId: "extra-two", action: "pay-life" },
      ],
    });
    expect(both.lifePaid).toBe(8);
    expect(both.handNet).toBe(2);
    expect(both.returnedCards).toEqual([]);
  });
  it("can decline the optional draw and does not charge for nonexistent or repeated choices", () => {
    const initial = state(),
      result = resolve(initial, { draw: false, cards: [] });
    expect(result.state).toEqual(initial);
    expect(result.handNet).toBe(0);
    expect(result.lifePaid).toBe(0);
    for (const cards of [
      [{ physicalId: "extra-one", action: "pay-life" }],
      [
        { physicalId: "extra-one", action: "pay-life" },
        { physicalId: "extra-one", action: "return-top" },
      ],
    ])
      expect(() => resolve(initial, { draw: true, cards })).toThrow();
    expect(() =>
      resolve(initial, { draw: false, cards: [{ physicalId: "natural", action: "return-top" }] }),
    ).toThrow();
  });
  it("permits a payment down to zero, finishes resolution, then records the loss boundary", () => {
    const result = resolve(state(4), {
      draw: true,
      cards: [
        { physicalId: "extra-one", action: "pay-life" },
        { physicalId: "extra-two", action: "return-top" },
      ],
    });
    expect(result.state.life).toBe(0);
    expect(result.state.library[0]).toBe("extra-two");
    expect(result.lostAfterResolution).toBe(true);
    expect(() =>
      resolve(state(3), {
        draw: true,
        cards: [
          { physicalId: "extra-one", action: "pay-life" },
          { physicalId: "extra-two", action: "return-top" },
        ],
      }),
    ).toThrow(/life|pay/i);
  });
  it("uses only available draws and retains an empty-library failure after completing legal choices", () => {
    const initial = {
        ...state(),
        hand: [],
        drawnThisTurn: [],
        library: ["extra-one"],
        knownTop: ["extra-one"],
      },
      result = resolve(initial, {
        draw: true,
        cards: [{ physicalId: "extra-one", action: "return-top" }],
      });
    expect(result.state.library).toEqual(["extra-one"]);
    expect(result.handNet).toBe(0);
    expect(result.lostAfterResolution).toBe(true);
  });
  it("builds explicit zero, one and two paid-card scenarios under the shared reference budget", () => {
    expect(choices).toHaveProperty("evaluatePerCardDrawReference");
    const result = Reflect.get(choices, "evaluatePerCardDrawReference")(
      compile(),
      referenceFixture.reference,
    );
    expect(result.scenarios.map((s: any) => s.keptCards)).toEqual([0, 1, 2]);
    expect(result.scenarios.map((s: any) => s.lifePerUse)).toEqual([0, 4, 8]);
    expect(result.scenarios.map((s: any) => s.returnedCards)).toEqual([2, 1, 0]);
    expect(result.selected.keptCards).toBe(referenceFixture.expected.selectedPaidCards);
    expect(result.selected.meanLifeFactor).toBeCloseTo(
      referenceFixture.expected.meanLifeFactor,
      12,
    );
    expect(result.selected.meanWeightedHandNet).toBeCloseTo(
      referenceFixture.expected.meanWeightedHandNet,
      12,
    );
  });
  it("does not depend on the card name and rejects detached printed evidence", () => {
    expect(choices).toHaveProperty("compileBoundPerCardDrawProgram");
    const renamed = structuredClone(input);
    for (const f of renamed.cardFacts) {
      f.name = "Synthetic renamed source";
      for (const face of f.faces) face.name = f.name;
    }
    const a = choices.compileBoundPerCardDrawProgram(renamed, ref);
    expect(a.supported).toBe(true);
    if (!a.supported) throw Error(a.reason);
    expect(a.program.lifePerKeptCard).toBe(4);
    const bad = structuredClone(input),
      face = bad.cardFacts.find((f) => f.oracleId === oracle)!.faces[0];
    face.abilityLines[0].evidence.excerpt = "detached";
    expect(() => Reflect.get(choices, "compileBoundPerCardDrawProgram")(bad, ref)).toThrow(
      /evidence|binding/i,
    );
  });
});

const roleOptions = {
  topLibraryAccess: true,
  stackInteractions: true,
  lifecycleRoles: true,
  conditionalRoleReferences: true,
  drawScalingReferences: true,
  drawTriggerFactors: true,
  tutorUseFacts: true,
  drawPaymentScopes: true,
  drawTriggerOpportunities: true,
} as const;
describe("per-card choices and own-step role consumption", () => {
  const current = () => {
    const result = roles.buildRoleEvidence(input, { ...roleOptions, drawChoiceReferences: true });
    if (
      result.schemaVersion !== "RoleEvidence@11" ||
      !result.drawTriggerFactors?.every((f) => f.schemaVersion === "DrawTriggerFactors@4")
    )
      throw Error("Expected the new source producer");
    return {
      ...result,
      drawTriggerFactors: result.drawTriggerFactors as triggers.ChoiceDrawTriggerFactors[],
    };
  };
  it("keeps the preceding unknown branch while consuming the explicitly declared reference", () => {
    const prior = roles.buildRoleEvidence(input, roleOptions),
      next = current();
    expect(next.schemaVersion).toBe("RoleEvidence@11");
    expect(next.policyVersion).toBe("RoleEffectivenessPolicy@8");
    expect(prior.drawTriggerFactors!.find((f) => f.oracleId === oracle)!.status).toBe(
      "unquantified",
    );
    const factor = next.drawTriggerFactors.find((f) => f.oracleId === oracle)!;
    expect(factor.schemaVersion).toBe("DrawTriggerFactors@4");
    expect(factor.status).toBe("reference-evaluated");
    expect(factor.cadence).toBe("own-draw-step");
    expect(factor.standardTurnStepOpportunities).toBe(1);
    expect(factor.unconditionalTriggersPerTurn).toBeNull();
    expect(factor.perCardChoiceReference!.selected.keptCards).toBe(
      referenceFixture.expected.selectedPaidCards,
    );
    expect(factor.lifeLossPerTrigger).toBe(4 * referenceFixture.expected.selectedPaidCards);
    expect(factor.lifeFactor).toBeCloseTo(referenceFixture.expected.meanLifeFactor, 12);
    expect(
      next.contributions
        .filter((r: any) => r.oracleId === oracle && r.channel === "hand-replenishment")
        .reduce((s: number, r: any) => s + r.baseEffectiveness, 0),
    ).toBeGreaterThan(0);
    expect(
      next.contributions
        .filter((r: any) => r.oracleId === oracle && r.channel === "filtering")
        .reduce((s: number, r: any) => s + r.baseEffectiveness, 0),
    ).toBe(0);
    expect(roles.buildRoleEvidence(input, roleOptions)).toEqual(prior);
  });
  it("treats the first main phase as one scheduled reference and charges only the draw mode", () => {
    const mainPhaseOracle = input.cardFacts.find(
        (f) => f.name === "Black Market Connections",
      )!.oracleId,
      f = current().drawTriggerFactors.find((f) => f.oracleId === mainPhaseOracle)!;
    expect(f.cadence).toBe("own-first-main");
    expect(f.standardTurnStepOpportunities).toBe(1);
    expect(f.maximumTriggersPerTurn).toBeNull();
    expect(f.lifeLossPerTrigger).toBe(2);
    expect(f.paymentScope.kind).toBe("selected-mode");
    expect(f.scheduledStepReference!.hardPerTurnLimit).toBe(false);
  });
  it("declares the new basic producer and stage independently", () => {
    expect(triggers).toHaveProperty("compileDrawTriggerFactorsV4");
    const stage = Reflect.apply(extractBasicStageV2, undefined, [input, "bound-draw-choices"]);
    expect(stage.drawChoiceReferences).toBe("PerCardDrawChoicePolicy@1");
    expect(basicWorkflow).toHaveProperty("BASIC_WORKFLOW_V9_DRAW_CHOICES");
    const registry = basicWorkflow.createBasicV9DrawChoiceRegistry();
    expect(registry.get("B-01")!.manifest.version).toBe("2.16.0");
    expect(registry.get("B-01")!.writes.basicStage).toBe("BasicExtractedStageV2@14");
  });
  it("blocks per-card references and actual eligibility histories from player projections", () => {
    for (const key of [
      "drawChoiceReferences",
      "perCardChoiceReference",
      "scheduledStepReference",
      "drawnThisTurn",
      "lifePerKeptCard",
      "meanLifeFactor",
      "meanWeightedHandNet",
      "lifePerUse",
      "naturalDrawsBeforeEachTrigger",
      "selectionBenefitOwner",
      "PerCardDrawChoiceContract",
    ])
      for (const value of [
        { nested: { [key]: "internal" } },
        { text: JSON.stringify({ [key]: "internal" }) },
      ])
        expect(() => assertPlayerSafeProjection(value)).toThrow();
    for (const schema of [
      "BoundPerCardDrawProgram@1",
      "PerCardDrawChoiceReference@1",
      "BoundPerCardDrawResolution@1",
      "PerCardDrawChoicePolicy@1",
    ])
      expect(() => assertPlayerSafeProjection({ text: schema })).toThrow();
  });
});

describe("declared per-card draw normal consumers", () => {
  it("keeps the current probability method and binds separate role and report versions", () => {
    expect(reviewWorkflow).toHaveProperty("REVIEW_WORKFLOW_V37");
    const reader = createWorkspaceArtifactReader(process.cwd()),
      reference = createPinnedRulesReference({
        reader,
        manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
      }).reference,
      options = {
        roleAware: true,
        roleContext: true,
        abilityScope: true,
        modeAllocation: true,
        filteringConsumption: true,
        permissionWindows: true,
        resourceConsumption: true,
        topLibraryConsumption: true,
        tutorWindows: true,
        tutorGrammarV2: true,
        permanentTutorWindows: true,
        startingFrameWindows: true,
        componentWindows: true,
        stackInteractions: true,
        lifecycleRoles: true,
        conditionalRoleReferences: true,
        readinessConsumption: true,
        bracketEvidence: true,
        drawScalingReferences: true,
        drawTriggerFactors: true,
        tutorUseFacts: true,
        boundedTutorGrammar: true,
        dynamicTutors: true,
        deferredPolicyEvaluation: true,
        sampledChanceDemand: true,
        additionalTutorWindows: true,
        drawPaymentScopes: true,
        selectionAccessWindows: true,
        drawTriggerOpportunities: true,
        modalSelectionWindows: true,
        drawChoiceReferences: true,
        sampledWindows: { reader, reference, selection: Reflect.get(referenceFixture, "sampling") },
      };
    const registry = Reflect.get(reviewWorkflow, "createReviewWorkflowV2Registry")(options);
    expect(registry.get("D-14")!.manifest.version).toBe("2.57.0");
    expect(registry.get("R-40")!.manifest.version).toBe("2.37.0");
    expect(registry.get("R-43")!.manifest.version).toBe("2.36.0");
    expect(() =>
      compileWorkflow(Reflect.get(reviewWorkflow, "REVIEW_WORKFLOW_V37"), registry),
    ).not.toThrow();
    const reports = Reflect.get(reportWorkflow, "createReportWorkflowV2Registry")(
      true,
      "draw-choices",
    );
    expect(reports.get("P-52")!.manifest.version).toBe("1.30.0");
    expect(() =>
      compileWorkflow(Reflect.get(reportWorkflow, "REPORT_WORKFLOW_V29"), reports),
    ).not.toThrow();
  });
});
