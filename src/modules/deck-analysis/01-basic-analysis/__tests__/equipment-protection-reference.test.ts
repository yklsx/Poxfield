import { describe, it, expect } from "vitest";
import * as projection from "../roles/modes/protection-modes";
import * as basicWorkflow from "../workflow-v2";
import { buildRoleEvidence } from "../roles/role-evidence";
import { compileWorkflow } from "@/lib/workflow/engine";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import fixture from "../../03-review-and-evaluation/__fixtures__/equipment-source-fixture.json";
import { createReviewedContextFixture } from "../../03-review-and-evaluation/__tests__/review-context-fixtures";
import { extractBasicStageV2, assembleBasicAnalysisHandoffV9 } from "../basic-v2";
type Basic = Parameters<typeof projection.projectProtectionModes>[0];
const basic = fixture as unknown as Basic,
  oracle = basic.cardFacts.find((f) => f.name === "Swiftfoot Boots")!.oracleId;
function revised(input = basic) {
  expect(projection).toHaveProperty("projectProtectionModesV2");
  return Reflect.get(projection, "projectProtectionModesV2")(input) as ReturnType<
    typeof projection.projectProtectionModes
  >;
}
const mode = (m: ReturnType<typeof projection.projectProtectionModes>) =>
  m.find((m) => m.oracleId === oracle && m.contributionOwner === "deck-protection")!;
describe("explicit equipment protection role reference", () => {
  it("recognizes the bound equipped-creature link while keeping old unknown evidence unchanged", () => {
    const old = mode(projection.projectProtectionModes(basic)),
      next = mode(revised());
    expect(old.effects[0].scope).toBe("unresolved");
    expect(old.baseEffectiveness).toBeNull();
    expect(next.effects[0]).toMatchObject({
      kind: "hexproof",
      scope: "attached-permanent",
      inhibitsControllerTargeting: false,
    });
    expect(next.delivery).toMatchObject({
      deploymentMana: 2,
      transferMana: 1,
      transferTiming: "sorcery",
    });
    expect(next.mana).toBe(3);
    expect(next.canBeUsedInResponse).toBe(false);
    expect(next.baseEffectiveness).toBeGreaterThan(0);
    expect(projection.projectProtectionModes(basic)).toEqual(
      projection.projectProtectionModes(structuredClone(basic)),
    );
  });
  it("does not treat an arbitrary referenced object as the equipped beneficiary", () => {
    const changed = structuredClone(basic),
      p = changed.intrinsicCapabilities.cards.find((c) => c.oracleId === oracle)!,
      a = p.profile.abilities[0];
    if (!("queries" in a) || a.queries[0].kind !== "objects")
      throw Error("Missing reference query");
    a.queries[0].qualifier = "a previously referenced creature";
    p.profileHash = hash(p.profile);
    for (const b of p.abilities)
      b.definitionId =
        "intrinsic:" +
        hash({
          semanticKey: p.semanticKey,
          profileHash: p.profileHash,
          key: b.key,
          pointer: b.pointer,
        });
    expect(mode(revised(changed)).baseEffectiveness).toBeNull();
  });
  it("is independent of card names and preserves the separate shroud targeting restriction", () => {
    const renamed = structuredClone(basic);
    renamed.cardFacts.forEach((f) => {
      f.name = "Mechanism alias";
    });
    expect(revised(renamed)).toEqual(revised());
    const greaves = revised().find(
      (m) => m.oracleId === basic.cardFacts.find((f) => f.name === "Lightning Greaves")!.oracleId,
    )!;
    expect(greaves.effects[0]).toMatchObject({
      kind: "shroud",
      scope: "attached-permanent",
      inhibitsControllerTargeting: true,
    });
    expect(greaves.delivery.transferMana).toBe(0);
  });
  it("selects a new role identity without changing scoring coefficients", () => {
    const options = {
      topLibraryAccess: true,
      stackInteractions: true,
      lifecycleRoles: true,
      conditionalRoleReferences: true,
      drawScalingReferences: true,
      drawTriggerFactors: true,
      tutorUseFacts: true,
      drawPaymentScopes: true,
      drawTriggerOpportunities: true,
      drawChoiceReferences: true,
      protectionAttachmentReferences: true,
    };
    const next = buildRoleEvidence(
      { ...basic, capabilityFeatures: { roles: [] }, staticSearchPools: [] } as never,
      options as never,
    );
    expect(next.schemaVersion).toBe("RoleEvidence@12");
    expect(next.policyVersion).toBe("RoleEffectivenessPolicy@8");
    expect(mode(next.protectionModes)).toBeDefined();
    expect(
      next.contributions.some((c) => c.oracleId === oracle && c.channel === "protection"),
    ).toBe(true);
  });
  it("has a separately selected basic declaration and registry", () => {
    expect(basicWorkflow).toHaveProperty("BASIC_WORKFLOW_V9_EQUIPMENT_PROTECTION");
    expect(basicWorkflow).toHaveProperty("createBasicV9EquipmentProtectionRegistry");
    expect(() =>
      compileWorkflow(
        Reflect.get(basicWorkflow, "BASIC_WORKFLOW_V9_EQUIPMENT_PROTECTION"),
        Reflect.get(basicWorkflow, "createBasicV9EquipmentProtectionRegistry")(),
      ),
    ).not.toThrow();
  });
  it("round-trips the complete equipment role stage and rejects a forged projection version", () => {
    const f = createReviewedContextFixture({
        withProtectionEquipment: ["Lightning Greaves", "Swiftfoot Boots"],
      }),
      stage = extractBasicStageV2(
        { ...f.basic, semanticDependenciesBySource: {} },
        "bound-protection-equipment",
      ),
      input = { ...f.basic, basicStage: stage };
    expect(assembleBasicAnalysisHandoffV9(input).roleEffectiveness.schemaVersion).toBe(
      "RoleEvidence@12",
    );
    expect(() =>
      assembleBasicAnalysisHandoffV9({
        ...input,
        basicStage: { ...stage, protectionAttachmentReferences: "forged" } as never,
      }),
    ).toThrow(/projection|equipment|protection/i);
  });
});
