import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { buildRoleEvidence } from "./role-evidence";
import {
  ROLE_EFFECTIVENESS_V8_POLICY,
  ROLE_RESOURCE_ACCESS_REFERENCE_POLICY,
  evaluateRoleUnits,
} from "./role-effectiveness-policy";
import { bindAccessSource } from "../source-binding";
export const FINITE_CLOSEOUT_REFERENCE_POLICY = Object.freeze({
  ...ROLE_EFFECTIVENESS_V8_POLICY,
  version: "RoleEffectivenessPolicy@9",
  closeout: {
    tutorBreadth: "actual-complete-saturated-pool-for-general-flexibility",
    otherHandCards: ROLE_RESOURCE_ACCESS_REFERENCE_POLICY.referenceOtherHandCards,
    randomDiscard: "retention-of-the-selected-hand-card-under-explicit-other-hand-reference",
    equippedDraw: "printed-deployment-plus-first-binding-equip-payment",
    repeatability: "source-retained-and-no-external-reentry-required",
    scope: "conditional-role-reference-owner-review-not-realized-game-value",
  },
});
type Basic = Parameters<typeof buildRoleEvidence>[0];
type Row = ReturnType<typeof buildRoleEvidence>["contributions"][number];
export function buildFiniteCloseoutRoleEvidence(basic: Basic) {
  const base = buildRoleEvidence(basic, {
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
  const references: Array<{
    oracleId: string;
    definitionId: string;
    locator: string;
    channel: string;
    before: number;
    after: number;
    reasons: string[];
    facts: Record<string, unknown>;
    evidenceIds: string[];
  }> = [];
  const contributions = base.contributions.map((row: Row) => {
    const bound = bindAccessSource(basic, {
        oracleId: row.oracleId,
        definitionId: row.definitionId,
      }),
      { source, card } = bound,
      ability = source.ability,
      face = source.face,
      factors = { ...row.factors },
      reasons: string[] = [],
      facts: Record<string, unknown> = {},
      evidenceIds = new Set(row.evidenceIds);
    const line = face.abilityLines
        .filter((l) => ability.origin.lineIndexes.includes(l.lineIndex))
        .map((l) => l.text)
        .join(" "),
      name = face.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const selfEntry =
      ability.kind === "triggered" &&
      new RegExp(
        "^(?:When|Whenever) (?:" +
          name +
          "|this (?:creature|permanent|artifact|enchantment)) enters\\b",
        "i",
      ).test(line) &&
      !/^Whenever .* or /i.test(line);
    if (selfEntry && factors.repeatable) {
      factors.repeatable = false;
      reasons.push("self-entry-is-one-paid-deployment-not-intrinsic-repetition");
    }
    if (row.channel === "tutor") {
      const coverage = base.tutorCoverage.find(
        (c) =>
          c.oracleId === row.oracleId &&
          c.definitionId === row.definitionId &&
          c.locator === row.locator,
      );
      facts.generalBreadth = coverage?.breadth ?? null;
      facts.targetCopies = coverage?.copies ?? null;
      if (coverage?.complete && coverage.breadth !== null) {
        factors.scope *= coverage.breadth;
        reasons.push("consume-actual-target-pool-for-general-flexibility");
      } else reasons.push("general-breadth-unquantified-retain-intrinsic-subscenario-only");
      const requirements = base.tutorUseFacts?.find(
        (c) =>
          c.oracleId === row.oracleId &&
          c.definitionId === row.definitionId &&
          c.locator === row.locator,
      );
      facts.additionalPayments = requirements?.additionalCastingPayments ?? [];
      facts.activationPayments = requirements?.activationPayments ?? [];
      const mandatoryLifeLoss = (requirements?.resolutionObligations ?? []).reduce((total, o) => {
        const m = o.operation === "lose-life" ? /^You lose (\d+) life\.$/i.exec(o.statement) : null;
        return total + (m ? Number(m[1]) : 0);
      }, 0);
      if (mandatoryLifeLoss) {
        factors.quality /=
          1 + mandatoryLifeLoss / ROLE_EFFECTIVENESS_V8_POLICY.lifecycle.recursion.lifeCostScale;
        facts.mandatoryLifeLoss = mandatoryLifeLoss;
        facts.lifeReference = ROLE_EFFECTIVENESS_V8_POLICY.lifecycle.recursion.lifeCostScale;
        reasons.push("consume-bound-mandatory-life-loss-with-existing-life-reference");
      }
      if (
        requirements?.destination === "hand" &&
        requirements.resolutionObligations.some(
          (o) =>
            o.operation === "discard" &&
            o.definitionId === row.definitionId &&
            Number(o.locator.split("/").at(-1)) >
              Math.max(
                ...requirements.destinationBindings
                  .filter((b) => b.definitionId === row.definitionId)
                  .map((b) => Number(b.locator.split("/").at(-1))),
              ) &&
            /discard (?:one|a) card.*at random/i.test(o.statement),
        )
      ) {
        const others = FINITE_CLOSEOUT_REFERENCE_POLICY.closeout.otherHandCards,
          retention = others / (others + 1);
        factors.quality *= retention;
        facts.otherHandCards = others;
        facts.selectedCardHandRetention = retention;
        reasons.push("random-discard-can-remove-the-selected-hand-card");
      }
      if (
        "instructions" in ability &&
        ability.instructions.some(
          (i) =>
            "operation" in i &&
            String(i.operation) === "change-control" &&
            /opponent.*gains control of this /i.test(i.statement),
        )
      ) {
        factors.repeatable = false;
        facts.sourceControlAfterUse = "opponent";
        reasons.push("opponent-control-after-use-removes-unconditional-repeat-use");
      }
    }
    if (
      row.channel === "hand-replenishment" &&
      ability.kind === "triggered" &&
      /equipped creature.*dies/i.test(line)
    ) {
      const equips = card.profile.abilities.flatMap((a, ai) =>
        a.kind === "activated" &&
        "instructions" in a &&
        a.instructions.some(
          (i) =>
            "operation" in i &&
            String(i.operation) === "attach" &&
            /^Equip\s+\{/i.test(i.statement),
        ) &&
        "costs" in a &&
        a.costs?.length &&
        a.costs.every((c) => c.kind === "mana")
          ? [{ a, ai }]
          : [],
      );
      if (equips.length === 1) {
        const { a, ai } = equips[0];
        let payment = 0;
        for (const cost of a.costs ?? [])
          if (cost.kind === "mana")
            payment += cost.generic + Object.values(cost.pips).reduce((n, v) => n + v, 0);
        const proof = bound.bind("/abilities/" + ai);
        for (const id of proof.evidenceIds) evidenceIds.add(id);
        factors.mana += payment;
        facts.firstEquipMana = payment;
        facts.requiredBody = "actual-equipped-creature-must-die";
        facts.repeatEquipPerNewBody = true;
        reasons.push("first-equipped-death-reference-includes-equip-payment");
      }
    }
    const after = evaluateRoleUnits(row.channel, factors);
    references.push({
      oracleId: row.oracleId,
      definitionId: row.definitionId,
      locator: row.locator,
      channel: row.channel,
      before: row.baseEffectiveness,
      after,
      reasons,
      facts,
      evidenceIds: [...evidenceIds],
    });
    return { ...row, factors, baseEffectiveness: after };
  });
  const result = {
    ...base,
    schemaVersion: "RoleEvidence@13" as const,
    policyVersion: FINITE_CLOSEOUT_REFERENCE_POLICY.version,
    contributions,
    closeoutReferences: references,
  };
  return {
    ...result,
    closeoutBindingHash: hash({
      source: hash(basic),
      policy: FINITE_CLOSEOUT_REFERENCE_POLICY,
      contributions,
      references,
    }),
  };
}
