import { describe, expect, it } from "vitest";
import * as roleReference from "../roles/role-effectiveness";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { summarizeContextualRoleEffectiveness } from "../roles/contextual-role-effectiveness";
import { summarizeRoleEffectiveness } from "../roles/role-effectiveness";
import { bindRoleUseContext, type RoleContextSources } from "../roles/role-context-evidence";
import { createReviewedContextFixture } from "./review-context-fixtures";
import { computeContributionAttribution } from "../evaluation/feature-aggregate-v2";
import { analyzeJointFeasibility } from "../feasibility/joint-feasibility";
import { ATTRIBUTION_POLICY_V1, FEASIBILITY_POLICY_V1 } from "../policies";
import { buildRoleEvidence } from "../../01-basic-analysis/roles/role-evidence";
import permissionSourceFixture from "../../01-basic-analysis/__fixtures__/role-mislabel-fixture.json";
import librarySourceFixture from "../../01-basic-analysis/__fixtures__/top-library-source-fixture.json";
import { extractBasicStageV2 } from "../../01-basic-analysis/basic-v2";

function fixture() {
  const { basic } = createReviewedContextFixture(),
    card = basic.cardFacts.find((card) => card.zone === "main")!;
  const row = {
    oracleId: card.oracleId,
    definitionId: "synthetic-draw",
    locator: "/abilities/0/instructions/0",
    channel: "hand-replenishment" as const,
    evidenceIds: ["synthetic-evidence"],
    baseEffectiveness: 1,
    factors: { mana: 1, scope: 1, quality: 1, repeatable: true, instant: false },
  };
  basic.roleEffectiveness.contributions = [row];
  const sources: RoleContextSources = {
    commanderOracleIds: ["synthetic-commander"],
    activeOracleIds: [card.oracleId, "synthetic-commander"],
    relations: [
      {
        relationId: "synthetic-relation",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from: { oracleId: "synthetic-commander", definitionId: "support", pointer: "/abilities/0" },
        to: { oracleId: card.oracleId, definitionId: row.definitionId, pointer: row.locator },
      },
    ],
    finalPaths: [
      {
        claimId: "synthetic-plan",
        verdict: "accepted",
        revisedByReview: false,
        keySlotOracleIds: [card.oracleId],
        evidenceOracleIds: [card.oracleId],
      },
    ],
    initialPaths: [
      {
        claimId: "synthetic-plan",
        evidence: [
          { oracleId: card.oracleId, definitionId: row.definitionId, pointer: row.locator },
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
  return {
    basic,
    row,
    sources,
    evidence: () =>
      basic.roleEffectiveness.contributions.map((row) => bindRoleUseContext(row, sources)),
  };
}
describe("contextual role aggregation without changing intrinsic source data", () => {
  it("consumes bound commander and plan context and retains the intrinsic baseline", () => {
    const f = fixture(),
      before = hash(f.basic),
      base = summarizeRoleEffectiveness(f.basic);
    const result = summarizeContextualRoleEffectiveness(f.basic, f.evidence());
    expect(result.summary.units["hand-replenishment"]).toBeGreaterThan(
      base.units["hand-replenishment"],
    );
    expect(result.credits[0].intrinsicBaseEffectiveness).toBe(f.row.baseEffectiveness);
    expect(result.relationOwners).toHaveLength(1);
    expect(hash(f.basic)).toBe(before);
  });
  it("supports same-card commander and accepted-plan ablations independently", () => {
    const f = fixture(),
      both = summarizeContextualRoleEffectiveness(f.basic, f.evidence());
    f.sources.commanderOracleIds = [];
    const planOnly = summarizeContextualRoleEffectiveness(f.basic, f.evidence());
    f.sources.finalPaths = [];
    const neither = summarizeContextualRoleEffectiveness(f.basic, f.evidence());
    expect(both.summary.units["hand-replenishment"]).toBeGreaterThan(
      planOnly.summary.units["hand-replenishment"],
    );
    expect(planOnly.summary.units["hand-replenishment"]).toBeGreaterThan(
      neither.summary.units["hand-replenishment"],
    );
    expect(neither.summary).toEqual(summarizeRoleEffectiveness(f.basic));
  });
  it("does not multiply bonuses by repeated evidence", () => {
    const f = fixture(),
      original = summarizeContextualRoleEffectiveness(f.basic, f.evidence());
    f.sources.relations.push(...f.sources.relations);
    f.sources.finalPaths.push(...f.sources.finalPaths);
    expect(summarizeContextualRoleEffectiveness(f.basic, f.evidence())).toEqual(original);
  });
  it("leaves unresolved commander conditions without a positive contribution", () => {
    const f = fixture();
    f.sources.relations[0].reliabilityTier = "conditional";
    f.sources.finalPaths = [];
    const result = summarizeContextualRoleEffectiveness(f.basic, f.evidence());
    expect(result.summary).toEqual(summarizeRoleEffectiveness(f.basic));
    expect(result.relationOwners).toEqual([]);
  });
  it("does not claim a relation already assigned to a combo", () => {
    const f = fixture();
    f.sources.finalPaths = [];
    const result = summarizeContextualRoleEffectiveness(f.basic, f.evidence(), [
      "synthetic-relation",
    ]);
    expect(result.summary).toEqual(summarizeRoleEffectiveness(f.basic));
    expect(result.relationOwners).toEqual([]);
  });
  it("assigns a relation to only one selected contribution", () => {
    const f = fixture();
    f.sources.finalPaths = [];
    f.basic.roleEffectiveness.contributions.push({ ...f.row, channel: "filtering" });
    const result = summarizeContextualRoleEffectiveness(f.basic, f.evidence());
    expect(result.relationOwners).toHaveLength(1);
    expect(result.credits.filter((row) => row.commanderRelationIds.length)).toHaveLength(1);
  });
  it("does not assign credit to a dominated alternative mode", () => {
    const f = fixture();
    f.sources.finalPaths = [];
    f.basic.roleEffectiveness.contributions.push({
      ...f.row,
      definitionId: "stronger-unrelated-use",
      baseEffectiveness: 100,
    });
    const result = summarizeContextualRoleEffectiveness(f.basic, f.evidence());
    expect(result.summary).toEqual(summarizeRoleEffectiveness(f.basic));
    expect(result.relationOwners).toEqual([]);
  });
  it("scales by physical copies without changing the per-copy context", () => {
    const f = fixture(),
      one = summarizeContextualRoleEffectiveness(f.basic, f.evidence());
    f.basic.cardFacts.find((card) => card.oracleId === f.row.oracleId)!.quantity *= 2;
    const two = summarizeContextualRoleEffectiveness(f.basic, f.evidence());
    expect(two.summary.units["hand-replenishment"]).toBeCloseTo(
      one.summary.units["hand-replenishment"] * 2,
    );
  });
  it("selects a contextual alternative after adjustment, instead of freezing the intrinsic winner", () => {
    const f = fixture();
    f.sources.finalPaths = [];
    f.basic.roleEffectiveness.contributions.push({
      ...f.row,
      definitionId: "slightly-stronger-unrelated-use",
      baseEffectiveness: 1.01,
    });
    const result = summarizeContextualRoleEffectiveness(f.basic, f.evidence());
    expect(result.summary.contributions[0].definitionId).toBe(f.row.definitionId);
    expect(result.relationOwners).toHaveLength(1);
  });
  it("preserves a known zero instead of creating a contextual benefit from it", () => {
    const f = fixture();
    f.row.baseEffectiveness = 0;
    const result = summarizeContextualRoleEffectiveness(f.basic, f.evidence());
    expect(result.summary).toEqual(summarizeRoleEffectiveness(f.basic));
    expect(result.credits).toEqual([]);
  });
  it("retains independent synergy ownership when its role channel has no numeric consumer", () => {
    const f = fixture();
    f.row.channel = "filtering" as typeof f.row.channel;
    f.sources.finalPaths = [];
    const result = summarizeContextualRoleEffectiveness(f.basic, f.evidence(), [], {
      consumesChannel: (channel) => channel !== "filtering",
    });
    expect(result.relationOwners).toEqual([]);
    expect(result.credits).toEqual([]);
    expect(result.summary).toEqual(summarizeRoleEffectiveness(f.basic));
  });
  it("does not absorb synergy when a selected tutor has no effective target-pool contribution", () => {
    const f = fixture();
    f.row.channel = "tutor" as typeof f.row.channel;
    f.sources.finalPaths = [];
    const result = summarizeContextualRoleEffectiveness(f.basic, f.evidence(), [], {
      consumesChannel: () => true,
      consumedValue: (summary) => summary.effectiveTutorUnits,
    });
    expect(result.summary.effectiveTutorUnits).toBe(0);
    expect(result.relationOwners).toEqual([]);
    expect(result.credits).toEqual([]);
  });
});

it("excludes role-owned benefits from independent synergy groups and chains", () => {
  const f = createReviewedContextFixture(),
    feasible = analyzeJointFeasibility(f.basic, f.advanced, f.finalLedger, FEASIBILITY_POLICY_V1);
  const owners = f.advanced.mechanisms.relations
    .filter((row) => row.polarity === "synergy")
    .map((row) => ({ relationId: row.relationId, useKey: hash(row.relationId) }));
  const base = computeContributionAttribution(
    f.advanced,
    f.finalLedger,
    feasible,
    ATTRIBUTION_POLICY_V1,
  );
  const owned = computeContributionAttribution(
    f.advanced,
    f.finalLedger,
    feasible,
    ATTRIBUTION_POLICY_V1,
    0,
    owners,
  );
  expect(base.totals.activeSynergyCredit).toBeGreaterThan(0);
  expect(owned.totals.activeSynergyCredit).toBe(0);
  expect(owned.totals.chainBonus).toBe(0);
  expect(owned.roleOwnedSynergyRelations).toEqual(owners);
  expect(owned.absorbedSynergyRelations).toEqual([]);
});

it("rejects duplicate or foreign synergy contribution owners", () => {
  const f = createReviewedContextFixture(),
    feasible = analyzeJointFeasibility(f.basic, f.advanced, f.finalLedger, FEASIBILITY_POLICY_V1);
  const owner = {
    relationId: f.advanced.mechanisms.relations[0].relationId,
    useKey: hash("synthetic-use"),
  };
  for (const owners of [[owner, owner], [{ ...owner, relationId: "foreign-edge" }]]) {
    expect(() =>
      computeContributionAttribution(
        f.advanced,
        f.finalLedger,
        feasible,
        ATTRIBUTION_POLICY_V1,
        0,
        owners,
      ),
    ).toThrow(/owners|synergy relations/i);
  }
});
it("provides a finite-budget reference for resource-access opportunity units", () => {
  expect(roleReference).toHaveProperty("evaluateFiniteAccessBudget");
});

const accessBudget = () => ({
  population: [
    { count: 2, cost: 1, limited: false },
    { count: 1, cost: 3, limited: false },
  ],
  revealedCards: 2,
  maximumUses: 2,
  manaBudget: 2,
  sourceManaCost: 0,
  limitedUsesAvailable: 1,
  budget: { maximumStates: 32, maximumOperations: 1000 },
});
it("counts without replacement and pays all selected uses from one finite reference budget", () => {
  const result = roleReference.evaluateFiniteAccessBudget(accessBudget());
  expect(result.meanUses).toBeCloseTo(4 / 3, 13);
  expect(result.totalMass).toBe("3");
  expect(result.scope).toBe("finite-cost-capacity-reference");
  const shared = accessBudget();
  shared.manaBudget = 3;
  shared.sourceManaCost = 2;
  expect(roleReference.evaluateFiniteAccessBudget(shared).meanUses).toBe(1);
  shared.sourceManaCost = 4;
  expect(roleReference.evaluateFiniteAccessBudget(shared).status).toBe(
    "source-unpayable-in-reference",
  );
});
it("keeps cast count, limited uses and zero-cost uses separate from nominal access capacity", () => {
  const input = accessBudget();
  input.population = [
    { count: 2, cost: 0, limited: true },
    { count: 1, cost: 0, limited: false },
  ];
  input.revealedCards = 3;
  input.maximumUses = 3;
  input.manaBudget = 0;
  expect(roleReference.evaluateFiniteAccessBudget(input).meanUses).toBe(2);
  input.maximumUses = 1;
  expect(roleReference.evaluateFiniteAccessBudget(input).meanUses).toBe(1);
  input.population = [{ count: 1, cost: 0, limited: false }];
  input.revealedCards = 10;
  input.maximumUses = 10;
  expect(roleReference.evaluateFiniteAccessBudget(input).meanUses).toBe(1);
  input.budget.maximumOperations = 1;
  expect(() => roleReference.evaluateFiniteAccessBudget(input)).toThrow(/budget/i);
});

it("provides bound resource-role references without relabeling them as realized card gain", () => {
  expect(roleReference).toHaveProperty("evaluateResourceAccessReference");
});

it("responds to actual target costs while preserving the original source and hand accounting", () => {
  const { basic } = createReviewedContextFixture({ withPermissionRole: true }),
    before = hash(basic);
  const low = structuredClone(basic),
    high = structuredClone(basic);
  for (const [input, cost] of [
    [low, "{1}"],
    [high, "{6}"],
  ] as const)
    for (const card of input.cardFacts) {
      if (card.name !== "Jeska's Will" && !card.faces[0].cardTypes.includes("Land"))
        card.faces[0].manaCost = cost;
    }
  const first = roleReference.evaluateResourceAccessReference(low),
    second = roleReference.evaluateResourceAccessReference(high);
  expect(first.scope).toBe("conditional-role-opportunity-reference");
  expect(first.rows[0].totalUnits!).toBeGreaterThan(second.rows[0].totalUnits!);
  expect(first.inputHash).not.toBe(second.inputHash);
  expect(first.rows[0].handReplenishmentUnits).toBe(0);
  expect(first.rows[0].modeHash).toBe(second.rows[0].modeHash);
  expect(hash(basic)).toBe(before);
});

it("retains the multiplayer and free-casting reference separately from the observed own library", () => {
  const input = structuredClone(permissionSourceFixture.cases.Etali.input) as unknown as Parameters<
    typeof extractBasicStageV2
  >[0];
  const stage = extractBasicStageV2(input, "bound-hand-draw");
  const basic = {
    ...input,
    ...stage,
    roleEffectiveness: buildRoleEvidence({ ...input, ...stage }),
  };
  const four = roleReference.evaluateResourceAccessReference(basic, { referencePlayers: 4 });
  const two = roleReference.evaluateResourceAccessReference(basic, { referencePlayers: 2 });
  expect(four.rows[0].status).toBe("reference-evaluated");
  expect(four.rows[0].totalUnits!).toBeGreaterThan(two.rows[0].totalUnits!);
  expect(four.rows[0].referencePlayers).toBe(4);
  expect(four.rows[0].sourceRegion).toBe("command");
  expect(four.rows[0].engineUnits).toBe(0);
  expect(four.rows[0].handReplenishmentUnits).toBe(0);
  expect(four.assumptions).toContain(
    "Opponent pools and player count are declared reference inputs, not observations of a real game.",
  );
});

it("uses the bound reference in aggregation without moving permission into hand replenishment", () => {
  const { basic } = createReviewedContextFixture({ withPermissionRole: true });
  const reference = roleReference.evaluateResourceAccessReference(basic);
  const summary = summarizeRoleEffectiveness(basic, { resourceReference: reference });
  expect(summary.policyVersion).toBe("RoleAggregationPolicy@3");
  expect(summary.resourceConsumption?.inputHash).toBe(reference.inputHash);
  expect(summary.units["resource-access"]).toBeCloseTo(reference.rows[0].totalUnits!, 12);
  expect(summary.resourceConsumption!.engineUnits).toBe(0);
  expect(summary.units["hand-replenishment"]).toBe(
    summarizeRoleEffectiveness(basic).units["hand-replenishment"],
  );
  expect(roleReference.roleDeckSummarySchema.safeParse(summary).success).toBe(true);
  const invalid = structuredClone(reference);
  invalid.rows[0].useKey = hash("foreign-use");
  expect(() => summarizeRoleEffectiveness(basic, { resourceReference: invalid })).toThrow(
    /reference|bound/i,
  );
});

it("owns a permission context benefit only when it increases a consumed resource budget", () => {
  const { basic } = createReviewedContextFixture({ withPermissionRole: true });
  const row = basic.roleEffectiveness.contributions.find(
    (row) => row.channel === "resource-access",
  )!;
  const sources: RoleContextSources = {
    commanderOracleIds: ["synthetic-commander"],
    activeOracleIds: [row.oracleId, "synthetic-commander"],
    relations: [
      {
        relationId: "synthetic-resource-relation",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from: { oracleId: "synthetic-commander", definitionId: "support", pointer: "/abilities/0" },
        to: { oracleId: row.oracleId, definitionId: row.definitionId, pointer: row.locator },
      },
    ],
    finalPaths: [],
    initialPaths: [],
    planEntries: [],
  };
  const reference = roleReference.evaluateResourceAccessReference(basic),
    uses = basic.roleEffectiveness.contributions.map((row) => bindRoleUseContext(row, sources));
  const result = summarizeContextualRoleEffectiveness(basic, uses, [], {
    summaryOptions: { resourceReference: reference },
    consumesChannel: (channel) => channel === "resource-access",
    consumedValue: (summary) => summary.units["resource-access"],
  });
  expect(result.relationOwners).toHaveLength(1);
  expect(result.summary.units["resource-access"]).toBeGreaterThan(
    summarizeRoleEffectiveness(basic, { resourceReference: reference }).units["resource-access"],
  );
  const noMarginal = summarizeContextualRoleEffectiveness(basic, uses, [], {
    summaryOptions: { resourceReference: reference },
    consumesChannel: (channel) => channel === "resource-access",
    consumedValue: () => 0,
  });
  expect(noMarginal.relationOwners).toEqual([]);
});

it("does not treat an additional target casting cost as zero resource payment", () => {
  const { basic } = createReviewedContextFixture({ withPermissionRole: true });
  const target = basic.cardFacts.find(
    (card) =>
      card.zone === "main" &&
      !card.faces[0].cardTypes.includes("Land") &&
      card.name !== "Jeska's Will",
  )!;
  target.faces[0].oracleText = "As an additional cost to cast this spell, sacrifice a creature.";
  const result = roleReference.evaluateResourceAccessReference(basic);
  expect(result.rows[0].status).toBe("partial-reference");
  expect(result.rows[0].referenceBounds!.lowerMeanUses).toBeLessThanOrEqual(
    result.rows[0].referenceBounds!.upperMeanUses,
  );
  expect(result.rows[0].referenceBounds!.omittedTargetOracleIds).toContain(target.oracleId);
  expect(result.rows[0].reasons).toContain("target-additional-costs-need-state");
  const summary = summarizeRoleEffectiveness(basic, { resourceReference: result });
  expect(
    summary.roleCoverage.uses.find(
      (use) => use.oracleId === result.rows[0].oracleId && use.locator === result.rows[0].locator,
    )?.quantified,
  ).toBe(false);
});

it("evaluates a permitted alternate face without losing its physical card or front-face lookup", () => {
  const { basic } = createReviewedContextFixture({ withPermissionRole: true });
  const target = basic.cardFacts.find(
    (card) =>
      card.zone === "main" &&
      !card.faces[0].cardTypes.includes("Land") &&
      card.name !== "Jeska's Will",
  )!;
  target.layout = "modal_dfc";
  target.faces.push({
    ...structuredClone(target.faces[0]),
    faceIndex: 1,
    name: "Synthetic reverse face",
    manaCost: "{1}",
  });
  const reference = roleReference.evaluateResourceAccessReference(basic);
  expect(reference.rows[0].status).toBe("reference-evaluated");
});

const orderedBudget = () => ({
  population: [
    { count: 1, choices: [{ mana: 0, life: 0, land: false }] },
    { count: 1, choices: [] as Array<{ mana: number; life: number; land: boolean }> },
  ],
  manaBudget: 2,
  lifeBudget: 3,
  sourceManaCost: 0,
  maximumUses: 2,
  landPlaysAvailable: 1,
  method: "exact" as "exact" | "seeded",
  sampleCount: 512,
  seed: "synthetic-ordered-budget",
  confidenceLevel: 0.95,
  budget: { maximumOperations: 100000 },
});
it("provides an ordered top-library cost reference", () => {
  expect(roleReference).toHaveProperty("evaluateOrderedLibraryBudget");
});
it("stops at the first unusable top card instead of choosing from an unordered pool", () => {
  const result = roleReference.evaluateOrderedLibraryBudget(orderedBudget());
  expect(result.meanUses).toBe(0.5);
  expect(result.totalMass).toBe("2");
  expect(result.meanInterval).toEqual({ low: 0.5, high: 0.5 });
  expect(result.method).toBe("exact-permutations");
});
it("shares source payment, life and land plays while counting a physical card once", () => {
  const input = orderedBudget();
  input.population = [{ count: 2, choices: [{ mana: 0, life: 2, land: false }] }];
  expect(roleReference.evaluateOrderedLibraryBudget(input).meanUses).toBe(1);
  input.population[0].choices = [{ mana: 1, life: 0, land: false }];
  input.sourceManaCost = 1;
  expect(roleReference.evaluateOrderedLibraryBudget(input).meanUses).toBe(1);
  input.sourceManaCost = 3;
  expect(roleReference.evaluateOrderedLibraryBudget(input).status).toBe(
    "source-unpayable-in-reference",
  );
  input.sourceManaCost = 0;
  input.population[0].choices = [{ mana: 0, life: 0, land: true }];
  expect(roleReference.evaluateOrderedLibraryBudget(input).meanUses).toBe(1);
  input.population = [
    {
      count: 1,
      choices: [
        { mana: 0, life: 0, land: false },
        { mana: 0, life: 0, land: true },
      ],
    },
  ];
  expect(roleReference.evaluateOrderedLibraryBudget(input).meanUses).toBe(1);
});
it("reproduces fixed complete trials and separates sampling intervals from rule simplification", () => {
  const input = orderedBudget(),
    exact = roleReference.evaluateOrderedLibraryBudget(input);
  input.method = "seeded";
  const first = roleReference.evaluateOrderedLibraryBudget(input),
    again = roleReference.evaluateOrderedLibraryBudget(input);
  expect(first).toEqual(again);
  expect(first.completedSamples).toBe(input.sampleCount);
  expect(first.meanInterval.low).toBeLessThanOrEqual(exact.meanUses);
  expect(first.meanInterval.high).toBeGreaterThanOrEqual(exact.meanUses);
  expect(first.modelSimplificationGap).toBe("not-quantified");
  input.budget.maximumOperations = 1;
  expect(() => roleReference.evaluateOrderedLibraryBudget(input)).toThrow(/budget/i);
});

it("provides a separately versioned reference consumer for the new top-library records", () => {
  expect(roleReference).toHaveProperty("evaluateResourceAccessReferenceV2");
});
it.each(["Citadel", "Planetarium"] as const)(
  "binds %s's top cost reference to its source and preserves hand accounting",
  (name) => {
    const { basic } = createReviewedContextFixture({ withTopLibraryRole: name }),
      before = hash(basic);
    const reference = roleReference.evaluateResourceAccessReferenceV2(basic);
    expect(reference.schemaVersion).toBe("ResourceAccessReferenceEvaluation@2");
    expect(reference.rows[0].totalUnits!).toBeGreaterThan(0);
    expect(reference.rows[0].reference?.schemaVersion).toBe("OrderedLibraryBudgetReference@1");
    expect(reference.rows[0].handReplenishmentUnits).toBe(0);
    if (name === "Planetarium") expect(reference.rows[0].engineUnits).toBe(0);
    expect(roleReference.resourceAccessReferenceSchema.safeParse(reference).success).toBe(true);
    const forged = structuredClone(reference),
      ordered = forged.rows.find(
        (row) => row.reference?.schemaVersion === "OrderedLibraryBudgetReference@1",
      )!;
    if (ordered.reference?.schemaVersion === "OrderedLibraryBudgetReference@1") {
      ordered.reference.meanInterval.low = ordered.reference.meanInterval.high + 1;
      expect(roleReference.resourceAccessReferenceSchema.safeParse(forged).success).toBe(false);
    }
    expect(hash(basic)).toBe(before);
  },
);

it("keeps a source outside the declared battlefield reference unquantified", () => {
  // Synthetic source-scope counterfactual, not a repaired semantic artifact.
  const input = structuredClone(librarySourceFixture.cases.Citadel.input) as unknown as Parameters<
    typeof extractBasicStageV2
  >[0];
  const card = input.intrinsicCapabilities.cards[0],
    ability = card.profile.abilities[1];
  ability.functionScope = { kind: "zones", zones: ["stack"] };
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
  const stage = extractBasicStageV2(input, "bound-library-access"),
    basic = {
      ...input,
      ...stage,
      roleEffectiveness: buildRoleEvidence({ ...input, ...stage }, { topLibraryAccess: true }),
    };
  expect(roleReference.evaluateResourceAccessReferenceV2(basic).rows[0].status).toBe(
    "unquantified",
  );
});

it("uses a bound source plan window without assuming every accepted plan supplies that source", () => {
  const { basic } = createReviewedContextFixture({ withTopLibraryRole: "Citadel" });
  const row = basic.roleEffectiveness.contributions.find(
    (row) => row.modeId === basic.roleEffectiveness.topLibraryAccessModes![0].modeId,
  )!;
  const useKey = hash([row.oracleId, row.definitionId, row.locator, row.channel, row.modeId]);
  const early = roleReference.evaluateResourceAccessReferenceV2(basic, {
    sourceWindows: [
      {
        useKey,
        turn: 3,
        planClaimIds: ["synthetic-exact-source-plan"],
        windowContextHash: hash("synthetic-reviewed-context"),
      },
    ],
  });
  const ordinary = roleReference.evaluateResourceAccessReferenceV2(basic);
  expect(early.rows[0].referenceTurn).toBe(3);
  expect(early.rows[0].totalUnits).toBe(0);
  expect(ordinary.rows[0].totalUnits!).toBeGreaterThan(0);
  expect(early.referenceWindowSources[0].planClaimIds).toEqual(["synthetic-exact-source-plan"]);
  expect(() =>
    roleReference.evaluateResourceAccessReferenceV2(basic, {
      sourceWindows: [
        {
          useKey: hash("foreign"),
          turn: 3,
          planClaimIds: ["synthetic-plan"],
          windowContextHash: hash("synthetic-context"),
        },
      ],
    }),
  ).toThrow(/source|window|use/i);
});
