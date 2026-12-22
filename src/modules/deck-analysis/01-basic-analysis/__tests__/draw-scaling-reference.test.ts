import { describe, expect, it } from "vitest";
import * as roles from "../roles/role-evidence";
import fixture from "../__fixtures__/protection-fixture.json";
import { summarizeRoleEffectiveness } from "../../03-review-and-evaluation/roles/role-effectiveness";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { createReviewedContextFixture } from "../../03-review-and-evaluation/__tests__/review-context-fixtures";
import { buildValidReviewPackage } from "../../03-review-and-evaluation/__tests__/test-fixtures";
import {
  runReviewEvaluationWorkflowV24,
  runReviewEvaluationWorkflowV25,
} from "../../03-review-and-evaluation/workflow-v2";
import { runReportAndAssistantPackageWorkflowV17 } from "../../04-report/workflow-v2";
import {
  createPinnedRulesReference,
  createWorkspaceArtifactReader,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
type Input = Parameters<typeof roles.buildRoleEvidence>[0];
const input = fixture.cases["The One Ring"].input as unknown as Input;
const options = {
  topLibraryAccess: true,
  stackInteractions: true,
  lifecycleRoles: true,
  conditionalRoleReferences: true,
  drawScalingReferences: true,
} as const;
const current = () => roles.buildRoleEvidence(input, options);
describe("source-bound counter-growth draw references", () => {
  it("consumes the reference in the explicit normal review and player-safe report flow", async () => {
    // Complete synthetic population and frozen semantic fixtures; not a semantic Gate.
    const f = createReviewedContextFixture({
      withScalingDrawRole: true,
      withTutorRole: "Demonic Tutor",
      withTopLibraryRole: "Citadel",
      withResourceSources: ["Island", "Sol Ring"],
    });
    f.basic.roleEffectiveness = roles.buildRoleEvidence(f.basic, options);
    f.advanced.basicHandoffHash = hash(f.basic);
    const path = f.advanced.initialPlan.paths[0];
    path.commanderDependence = "independent";
    path.requiredZones = ["hand"];
    path.manaThreshold = 0;
    path.keySlotOracleIds = [
      f.basic.cardFacts.find((card) => card.name === "Demonic Tutor")!.oracleId,
    ];
    const reader = createWorkspaceArtifactReader(process.cwd()),
      reference = createPinnedRulesReference({
        reader,
        manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
      }).reference;
    const selection = {
        schemaVersion: "D14SamplingSelection@7",
        componentModel: "source-bound-inactive-bodies@2",
        tutorModel: "source-bound-permanent-and-spell@1",
        startingFrameModel: "source-bound-starting-frame@2",
        method: "declared-policy-sampling",
        seed: "scaling-draw-normal",
        sampleCount: 8,
        confidenceLevel: 0.95,
        intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
        manaSourcePolicy: "BoundManaSourcePolicy@3",
        permissionModel: "source-bound-shared-turn@1",
        budget: {
          perWindowMaximumTransitions: 100000,
          perWindowMaximumCompilerOperations: 1000000,
        },
      },
      params = {
        basic: f.basic,
        advanced: f.advanced,
        reviewPackage: buildValidReviewPackage(f.basic, f.advanced),
        sampledWindows: { reader, reference, selection },
      };
    await expect(runReviewEvaluationWorkflowV24(params)).rejects.toThrow(/draw scaling|explicit/i);
    const result = await runReviewEvaluationWorkflowV25(params),
      vector = result.handoff.internal.featureVector;
    expect(vector.nodeVersion).toBe("2.25.0");
    expect(vector.roleSummary!.roleCoverage!.schemaVersion).toBe("RoleUseCoverage@5");
    expect(vector.roleSummary!.repeatableDrawUnits).toBeGreaterThan(0);
    expect(vector.features.effectiveDrawEngineUnits).toBeGreaterThan(0);
    const report = await runReportAndAssistantPackageWorkflowV17({
      basic: f.basic,
      advanced: f.advanced,
      reviewHandoff: result.handoff,
    });
    expect(report.handoff.privacyVerifiedZeroLeaks).toBe(true);
    expect(report.handoff.assistantPack.nodeVersion).toBe("1.18.0");
    expect(JSON.stringify(report.handoff)).not.toMatch(
      /drawScalingReferences|DrawScalingReference|meanReferenceHandNet/,
    );
  }, 60000);
  it("actually contributes the bound growth model to hand and engine assessment while preserving the prior producer", () => {
    const old = roles.buildRoleEvidence(input, {
        topLibraryAccess: true,
        stackInteractions: true,
        lifecycleRoles: true,
        conditionalRoleReferences: true,
      }),
      now = current();
    expect(now.schemaVersion).toBe("RoleEvidence@6");
    expect(old).not.toHaveProperty("drawScalingReferences");
    const reference = now.drawScalingReferences![0];
    expect(reference.status).toBe("reference-evaluated");
    expect(reference.draws).toEqual([1, 2, 3]);
    expect(reference.firstResolutionHandNet).toBe(0);
    expect(reference.totalHandNet).toBe(5);
    expect(reference.upkeepLifeLost).toBe(3);
    const summary = summarizeRoleEffectiveness({ ...input, roleEffectiveness: now });
    expect(summary.units["hand-replenishment"]).toBeGreaterThan(0);
    expect(summary.repeatableDrawUnits).toBeGreaterThan(0);
    expect(now.protectionModes).toEqual(old.protectionModes);
    expect(now.contributions.filter((row) => row.channel === "hand-replenishment")).toHaveLength(1);
  });
  it("keeps the reference conditional and retains actual zero activation and nonzero deployment payments", () => {
    const r = current().drawScalingReferences![0];
    expect(r.activationMana).toBe(0);
    expect(r.deploymentMana).toBeGreaterThan(0);
    expect(r.unconditionalExpectedCards).toBeNull();
    expect(r.assumptions).toContain("source-present-ready-and-survives-each-declared-use");
    expect(r.drawEvidenceIds.length).toBeGreaterThan(0);
    expect(r.obligationEvidenceIds.length).toBeGreaterThan(0);
  });
  it("pays mandatory upkeep through a fatal boundary and keeps a constrained prefix explicit", () => {
    const r = roles.projectDrawScalingReferences(input, { availableLife: 2 })[0];
    expect(r.draws).toEqual([1, 2]);
    expect(r.upkeepLifeLost).toBe(3);
    expect(r.lifeRemaining).toBe(-1);
    expect(r.lifeReferenceFactor).toBe(0);
    expect(r.reasonCodes).toContain("reference-upkeep-life-exhausted");
  });
  it("keeps an unavailable deployment budget distinct from unknown payment", () => {
    const r = roles.projectDrawScalingReferences(input, { availableMana: 0 })[0];
    expect(r.status).toBe("known-unavailable");
    expect(r.deploymentMana).toBeGreaterThan(0);
    expect(r.draws).toEqual([]);
    expect(r.totalHandNet).toBe(0);
  });
  it("is based on the ability rather than the card name", () => {
    const renamed = structuredClone(input);
    for (const fact of renamed.cardFacts) fact.name = "Synthetic renamed source";
    const before = current().drawScalingReferences![0],
      after = roles.buildRoleEvidence(renamed, options).drawScalingReferences![0];
    expect(after.draws).toEqual(before.draws);
    expect(after.totalHandNet).toBe(before.totalHandNet);
  });
  it("does not turn an unknown activation payment into a free growth engine", () => {
    // Intentional malformed/synthetic cost fixture, not new product semantics.
    const changed = structuredClone(input),
      card = changed.intrinsicCapabilities.cards[0],
      ability = card.profile.abilities[3] as unknown as { costs: unknown[] };
    ability.costs.push({ kind: "unknown-cost" });
    card.profileHash = hash(card.profile);
    for (const binding of card.abilities)
      binding.definitionId =
        "intrinsic:" +
        hash({
          semanticKey: card.semanticKey,
          profileHash: card.profileHash,
          key: binding.key,
          pointer: binding.pointer,
        });
    for (const role of changed.capabilityFeatures.roles)
      if (role.oracleId === card.oracleId) {
        const pointer = role.locator.split("/").slice(0, 3).join("/");
        role.definitionId = card.abilities.find(
          (binding) => binding.pointer === pointer,
        )!.definitionId;
      }
    const now = roles.buildRoleEvidence(changed, options);
    expect(now.drawScalingReferences![0].status).toBe("unquantified");
    expect(now.contributions.some((row) => row.channel === "hand-replenishment")).toBe(false);
  });
  it("rejects detached source evidence instead of treating it as zero", () => {
    const changed = structuredClone(input);
    changed.cardFacts[0].faces[0].abilityLines[3].evidence.excerpt = "Detached source";
    expect(() => roles.buildRoleEvidence(changed, options)).toThrow(/evidence|source|binding/i);
  });
});
