import { describe, it, expect } from "vitest";
import fixture from "../__fixtures__/finite-closeout-fixture.json";
import { buildFiniteCloseoutRoleEvidence } from "../roles/finite-closeout-reference";
import { buildRoleEvidence } from "../roles/role-evidence";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { assertPlayerSafeProjection } from "../../03-review-and-evaluation/handoff";
const basic = fixture as unknown as Parameters<typeof buildFiniteCloseoutRoleEvidence>[0],
  current = buildFiniteCloseoutRoleEvidence(basic),
  old = buildRoleEvidence(basic, {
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
  });
function row(name: string, channel: string, output = current) {
  const oracle = basic.cardFacts.find((f) => f.name === name)!.oracleId;
  return output.contributions.find((r) => r.oracleId === oracle && r.channel === channel)!;
}
describe("finite closeout reference policies", () => {
  it("keeps complete old evidence and source data unchanged under explicit selection", () => {
    const before = hash(basic);
    expect(current.schemaVersion).not.toBe(old.schemaVersion);
    expect(buildFiniteCloseoutRoleEvidence(basic)).toEqual(current);
    expect(hash(basic)).toBe(before);
  });
  it("uses actual complete general target breadth without making unknown breadth zero", () => {
    const call = row("Eladamri's Call", "tutor"),
      before = row("Eladamri's Call", "tutor", old as never);
    expect(call.factors.scope).toBeLessThan(before.factors.scope);
    expect(row("Demonic Tutor", "tutor").baseEffectiveness).toBe(
      row("Demonic Tutor", "tutor", old as never).baseEffectiveness,
    );
    const intent = row("Diabolic Intent", "tutor");
    expect(intent.baseEffectiveness).toBeGreaterThan(0);
    expect(
      current.closeoutReferences.find(
        (r) => r.oracleId === intent.oracleId && r.channel === "tutor",
      )!.facts.generalBreadth,
    ).toBe(null);
  });
  it("retains loss of source control and random loss of the selected card", () => {
    expect(row("Wishclaw Talisman", "tutor").factors.repeatable).toBe(false);
    expect(row("Gamble", "tutor").baseEffectiveness).toBeLessThan(
      row("Gamble", "tutor", old as never).baseEffectiveness,
    );
  });
  it("consumes bound mandatory tutor life loss without changing a tutor with none", () => {
    for (const name of ["Vampiric Tutor", "Grim Tutor"]) {
      const c = row(name, "tutor"),
        r = current.closeoutReferences.find(
          (r) => r.oracleId === c.oracleId && r.channel === "tutor",
        )!;
      expect(Number(r.facts.mandatoryLifeLoss)).toBeGreaterThan(0);
      expect(c.baseEffectiveness).toBeLessThan(row(name, "tutor", old as never).baseEffectiveness);
    }
  });
  it("charges the bound equip payment while retaining the physical-death condition", () => {
    const c = row("Skullclamp", "hand-replenishment"),
      prior = row("Skullclamp", "hand-replenishment", old as never),
      r = current.closeoutReferences.find(
        (r) => r.oracleId === c.oracleId && r.channel === c.channel,
      )!;
    expect(c.factors.mana).toBe(prior.factors.mana + Number(r.facts.firstEquipMana));
    expect(r.facts.requiredBody).toBe("actual-equipped-creature-must-die");
    expect(c.baseEffectiveness).toBeLessThan(prior.baseEffectiveness);
  });
  it("does not force a chosen relative order for a dungeon trigger and a direct revival", () => {
    for (const name of ["Sefris of the Hidden Ways", "Reanimate"])
      expect(row(name, "recursion").baseEffectiveness).toBe(
        row(name, "recursion", old as never).baseEffectiveness,
      );
  });
  it("blocks the new internal references in player projections", () => {
    expect(() =>
      assertPlayerSafeProjection({ nested: { closeoutReferences: current.closeoutReferences } }),
    ).toThrow();
  });
});
