import { describe, expect, it } from "vitest";
import {
  bindRoleUseContext,
  buildReviewedRoleContextEvidence,
  type RoleContextSources,
} from "../roles/role-context-evidence";
import { createReviewedContextFixture } from "./review-context-fixtures";

const use = {
  oracleId: "synthetic-removal",
  definitionId: "remove-ability",
  locator: "/abilities/0/instructions/0",
  channel: "spot-removal" as const,
};
function sources(): RoleContextSources {
  return {
    commanderOracleIds: ["synthetic-commander"],
    activeOracleIds: [use.oracleId, "synthetic-commander"],
    relations: [
      {
        relationId: "synthetic-edge",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from: {
          oracleId: "synthetic-commander",
          definitionId: "support",
          pointer: "/abilities/0/instructions/0",
        },
        to: { oracleId: use.oracleId, definitionId: use.definitionId, pointer: use.locator },
      },
    ],
    finalPaths: [
      {
        claimId: "synthetic-plan",
        verdict: "accepted",
        revisedByReview: false,
        keySlotOracleIds: [use.oracleId],
        evidenceOracleIds: [use.oracleId],
      },
    ],
    initialPaths: [
      {
        claimId: "synthetic-plan",
        evidence: [
          { oracleId: use.oracleId, definitionId: use.definitionId, pointer: use.locator },
        ],
      },
    ],
    planEntries: [
      {
        sourceId: "synthetic-plan",
        kind: "plan-path",
        finalVerdict: "accepted",
        dependencyBlocked: false,
      },
    ],
  };
}
describe("ability-bound structural role context", () => {
  it("binds a commander benefit and an accepted plan to the exact use without assigning extra credit", () => {
    const row = bindRoleUseContext(use, sources());
    expect(row.commander).toMatchObject({ status: "bound", sourceIds: ["synthetic-edge"] });
    expect(row.plan).toMatchObject({ status: "bound", sourceIds: ["synthetic-plan"] });
    expect(row.contributionOwner).toBe("unassigned");
  });
  it("does not improve removal merely because casting it triggers commander draw", () => {
    const input = sources();
    [input.relations[0].from, input.relations[0].to] = [
      input.relations[0].to,
      input.relations[0].from,
    ];
    expect(bindRoleUseContext(use, input).commander.status).toBe("unrelated");
  });
  it("requires the current commander rather than arbitrary object co-membership", () => {
    const input = sources();
    input.commanderOracleIds = ["other-commander"];
    expect(bindRoleUseContext(use, input).commander.status).toBe("unrelated");
  });
  it("does not transfer a benefit to another ability or sibling instruction", () => {
    for (const target of [
      { ...use, definitionId: "other-ability" },
      { ...use, locator: "/abilities/0/instructions/1" },
    ]) {
      expect(bindRoleUseContext(target, sources()).commander.status).toBe("unquantified");
      expect(bindRoleUseContext(target, sources()).plan.status).toBe("unquantified");
    }
  });
  it.each(["conditional", "contested"] as const)(
    "keeps %s relations pending actual conditions",
    (reliabilityTier) => {
      const input = sources();
      input.relations[0].reliabilityTier = reliabilityTier;
      expect(bindRoleUseContext(use, input).commander).toMatchObject({
        status: "unquantified",
        sourceIds: [],
      });
    },
  );
  it("excludes rejected and dependency-blocked plans", () => {
    const input = sources();
    input.finalPaths[0].verdict = "rejected";
    expect(bindRoleUseContext(use, input).plan.status).toBe("unrelated");
    input.finalPaths[0].verdict = "accepted";
    input.planEntries[0].dependencyBlocked = true;
    expect(bindRoleUseContext(use, input).plan.status).toBe("unquantified");
  });
  it("does not reuse original ability evidence for a revised or supplemental plan", () => {
    const input = sources();
    input.finalPaths[0].revisedByReview = true;
    expect(bindRoleUseContext(use, input).plan.status).toBe("unquantified");
    input.finalPaths[0].revisedByReview = false;
    input.initialPaths = [];
    expect(bindRoleUseContext(use, input).plan.status).toBe("unquantified");
  });
  it("keeps missing active members out of a commander benefit", () => {
    const input = sources();
    input.activeOracleIds = [use.oracleId];
    expect(bindRoleUseContext(use, input).commander.status).toBe("unquantified");
  });
  it("verifies original audited parents before producing a context artifact", () => {
    const input = createReviewedContextFixture(),
      output = buildReviewedRoleContextEvidence(input);
    expect(output.scope).toBe("structural-role-context-evidence");
    expect(output.reviewedContext.productionPublished).toBe(false);
    expect(output.uses).toHaveLength(0);
    input.finalLedger.finalPlan.paths[0].description += " foreign plan";
    expect(() => buildReviewedRoleContextEvidence(input)).toThrow(/ledger/i);
  });
});
