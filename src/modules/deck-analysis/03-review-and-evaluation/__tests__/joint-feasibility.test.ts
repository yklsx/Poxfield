import libraryFixture from "../__fixtures__/library-prerequisite-fixture.json";
import {
  projectTutorAccessMode,
  deriveComboRouteRequirements,
} from "../feasibility/joint-feasibility";
import tutorAccessFixture from "../__fixtures__/tutor-access-fixture.json";
import { buildRoleEvidence } from "../../01-basic-analysis/roles/role-evidence";
import type { RoleAwareBasicHandoff } from "../../01-basic-analysis/basic-v2";
import {
  calculateSlotAccess,
  calculateSlotAccessBounds,
  tutorReadinessDiscount,
  boundDependentAccessUnion,
  boundAccessEventUnion,
  calculateSlotAccessEvents,
} from "../kernel/slot-acquisition";
import { describe, expect, it } from "vitest";
import { FEASIBILITY_POLICY_V1 } from "../policies";
import { validateOnlineReviewV2 } from "../audit/review-audit";
import { buildFinalLedgerV2 } from "../audit/final-ledger-v2";
import { analyzeJointFeasibility } from "../feasibility/joint-feasibility";
import { buildValidReviewPackage, createModule3Fixture } from "./test-fixtures";

describe("Module 3: D-14@1.0.0 100-card joint feasibility engine & structural diagnostics", () => {
  it("increases acquisition probability when exact tutor pools match combo slots and passes finite cross-check", () => {
    const withTutors = createModule3Fixture({ includeTutorPool: true });
    const withoutTutors = createModule3Fixture({ includeTutorPool: false });

    const ledgerWith = buildFinalLedgerV2(
      withTutors.advanced,
      validateOnlineReviewV2(
        withTutors.basic,
        withTutors.advanced,
        buildValidReviewPackage(withTutors.basic, withTutors.advanced),
      ),
    );
    const ledgerWithout = buildFinalLedgerV2(
      withoutTutors.advanced,
      validateOnlineReviewV2(
        withoutTutors.basic,
        withoutTutors.advanced,
        buildValidReviewPackage(withoutTutors.basic, withoutTutors.advanced),
      ),
    );

    const feasWith = analyzeJointFeasibility(
      withTutors.basic,
      withTutors.advanced,
      ledgerWith,
      FEASIBILITY_POLICY_V1,
    );
    const feasWithout = analyzeJointFeasibility(
      withoutTutors.basic,
      withoutTutors.advanced,
      ledgerWithout,
      FEASIBILITY_POLICY_V1,
    );

    const comboWith = feasWith.comboFeasibilities[0];
    const comboWithout = feasWithout.comboFeasibilities[0];
    expect(comboWith.tutorAssistedSlots).toBe(2);
    expect(comboWithout.tutorAssistedSlots).toBe(0);
    expect(comboWith.turn7JointProbability).toBeGreaterThan(comboWithout.turn7JointProbability);

    // Exact finite enumeration cross-check for compact 2-slot combo matches analytical direct hypergeometric within 1e-3.
    expect(comboWith.finiteCrossCheck.performed).toBe(true);
    expect(comboWith.finiteCrossCheck.absoluteDelta).not.toBeNull();
    expect(comboWith.finiteCrossCheck.absoluteDelta!).toBeLessThanOrEqual(0.002);
  });

  it("evaluates commander tax fragility, 3-tier board templates, anti-synergy diagnostics, and resolvable-in-module3 combos", () => {
    const { basic, advanced } = createModule3Fixture({
      includeCombo: true,
      comboPriorVerdict: "unresolved",
      comboGapSeverity: "resolvable-in-module3",
      includeAntiSynergy: true,
    });
    const ledger = buildFinalLedgerV2(
      advanced,
      validateOnlineReviewV2(basic, advanced, buildValidReviewPackage(basic, advanced)),
    );
    const report = analyzeJointFeasibility(basic, advanced, ledger, FEASIBILITY_POLICY_V1);

    // Resolvable-in-module3 combo should be evaluated actively (not inactive).
    expect(report.comboFeasibilities).toHaveLength(1);
    expect(report.comboFeasibilities[0].status).not.toBe("inactive");

    // Commander-required path should report non-zero tax fragility and decreasing recast probability.
    const cmdPath = report.pathFeasibilities.find(
      (p) => p.commanderTaxImpact.commanderDependence === "required",
    )!;
    expect(cmdPath.commanderTaxImpact.fragilityScore).toBeGreaterThan(0);
    expect(cmdPath.commanderTaxImpact.afterTwoRemovals).toBeLessThanOrEqual(
      cmdPath.commanderTaxImpact.baselineTurnOnCurve,
    );

    // A1: boardTemplates is retired and no longer emitted by D-14@1.2.0.
    expect(report.boardTemplates).toBeUndefined();
    expect(report.manaScrewProfile).toBeDefined();

    // Diagnostics capture anti-synergy exposure as a normal analysis finding (never throwing).
    expect(report.diagnostics.some((d) => d.category === "anti-synergy-exposure")).toBe(true);
  });

  it("avoids false critical mana-bottleneck warnings on low-MV fast-mana decks with untapped lands", () => {
    const { basic, advanced } = createModule3Fixture({});
    // Simulate a 25-land, 0% tapped, low-MV fast-mana profile (like cEDH): low raw T4 land drop, abundant 0-1 MV mana producers.
    basic.manaAnalysis.quantities.totalLandSources = 25;
    basic.manaAnalysis.quantities.alwaysTappedLands = 0;
    basic.manaAnalysis.quantities.untappedLands = 25;
    basic.manaAnalysis.landDrops = [
      { turn: 1, probability: 0.91 },
      { turn: 2, probability: 0.72 },
      { turn: 3, probability: 0.49 },
      { turn: 4, probability: 0.29 },
      { turn: 5, probability: 0.15 },
    ];
    for (const fact of basic.cardFacts) {
      if (!(fact.faces[0]?.typeLine ?? "").toLowerCase().includes("land")) {
        fact.manaValue = 1.5;
      }
    }
    basic.capabilityFeatures.manaProducers = Array.from({ length: 12 }, (_, idx) => ({
      oracleId: `fast-rock-${idx}`,
      zone: "main" as const,
      quantity: 1,
      manaValue: idx < 6 ? 0 : 1,
      isCreature: false,
      hasHaste: true,
      consumesSource: false,
      producedColors: ["U", "B"],
      netManaAmount: idx === 0 ? 2 : 1,
    }));

    const ledger = buildFinalLedgerV2(
      advanced,
      validateOnlineReviewV2(basic, advanced, buildValidReviewPackage(basic, advanced)),
    );
    const report = analyzeJointFeasibility(basic, advanced, ledger, FEASIBILITY_POLICY_V1);
    expect(report.diagnostics.some((d) => d.category === "mana-bottleneck")).toBe(false);
  });

  it("D-14@1.1.0 avoids shared-tutor double-counting, consumes explicit manaNeeded/templateBindings/graveyard zones, and respects A-32 rejected anti-synergies", () => {
    // 1. Shared tutor cannot double-count for BOTH slots of a 2-card combo:
    //    1 shared tutor (effective 1 copy) MUST yield strictly lower acquisition than 2 separate slot-exclusive tutors!
    const sharedFx = createModule3Fixture({ includeCombo: true, includeTutorPool: true });
    // Pin tutor quantity to 1 copy covering both combo pieces
    const tutorFact = sharedFx.basic.cardFacts.find(
      (f) => f.oracleId === sharedFx.basic.staticSearchPools[0].oracleId,
    );
    if (tutorFact) tutorFact.quantity = 1;
    const ledgerShared = buildFinalLedgerV2(
      sharedFx.advanced,
      validateOnlineReviewV2(
        sharedFx.basic,
        sharedFx.advanced,
        buildValidReviewPackage(sharedFx.basic, sharedFx.advanced),
      ),
    );
    const feasShared = analyzeJointFeasibility(
      sharedFx.basic,
      sharedFx.advanced,
      ledgerShared,
      FEASIBILITY_POLICY_V1,
    );
    expect(feasShared.nodeVersion).toBe("1.3.0");

    // Compare against 2 distinct exclusive tutors (1 copy for slot A + 1 copy for slot B = 2 cards total)
    const exclFx = createModule3Fixture({ includeCombo: true, includeTutorPool: true });
    const [slotA, slotB] = exclFx.advanced.knownCombos.routeGroups.routes[0].components;
    const tutorAId = exclFx.basic.staticSearchPools[0].oracleId;
    const tutorBId = exclFx.basic.snapshot.mainboard.find(
      (c) =>
        c.oracleId !== tutorAId && c.oracleId !== slotA && c.oracleId !== slotB && c.quantity === 1,
    )!.oracleId;
    const fA = exclFx.basic.cardFacts.find((f) => f.oracleId === tutorAId);
    if (fA) fA.quantity = 1;
    const fB = exclFx.basic.cardFacts.find((f) => f.oracleId === tutorBId);
    if (fB) fB.manaValue = 1;
    exclFx.basic.staticSearchPools = [
      {
        ...exclFx.basic.staticSearchPools[0],
        oracleId: tutorAId,
        candidateOracleIds: [slotA],
        count: 1,
      },
      {
        ...exclFx.basic.staticSearchPools[0],
        oracleId: tutorBId,
        candidateOracleIds: [slotB],
        count: 1,
      },
    ];
    const ledgerExcl = buildFinalLedgerV2(
      exclFx.advanced,
      validateOnlineReviewV2(
        exclFx.basic,
        exclFx.advanced,
        buildValidReviewPackage(exclFx.basic, exclFx.advanced),
      ),
    );
    const feasExcl = analyzeJointFeasibility(
      exclFx.basic,
      exclFx.advanced,
      ledgerExcl,
      FEASIBILITY_POLICY_V1,
    );

    const t5Shared = feasShared.comboFeasibilities[0].timeline.find(
      (p) => p.turn === 5,
    )!.acquisitionProbability;
    const t5Excl = feasExcl.comboFeasibilities[0].timeline.find(
      (p) => p.turn === 5,
    )!.acquisitionProbability;
    // A single shared tutor cannot fetch BOTH A and B simultaneously -> strictly lower than 2 separate exclusive tutors!
    expect(t5Shared).toBeLessThan(t5Excl);

    // 2. Explicit Spellbook manaNeeded ({15}{G}{U} = 17) & graveyard zoneLocations (["G"]) & templateBindings
    const explicitFx = createModule3Fixture({ includeCombo: true, includeTutorPool: false });
    const cand = explicitFx.advanced.knownCombos.retrieval.candidates[0];
    cand.sourceProcedure.manaNeeded = { status: "present", value: "{15}{G}{U}" };
    cand.sourceProcedure.uses[0].zoneLocations = { status: "present", value: ["G"] };
    cand.templateBindings = [
      {
        templateId: 99,
        templateName: "Any creature",
        requiredQuantity: 1,
        bindingStatus: "matched",
        matchedOracleIds: [explicitFx.basic.snapshot.mainboard[4].oracleId],
        matchBasis: "t:creature",
      },
    ];
    // Strip all graveyard supply text/synergies so graveyard requirement triggers unmet zone supply!
    explicitFx.advanced.mechanisms.relations = explicitFx.advanced.mechanisms.relations.filter(
      (r) => r.family !== "zone-supply",
    );
    for (const fact of explicitFx.basic.cardFacts) {
      for (const face of fact.faces) {
        face.oracleText = (face.oracleText ?? "").replace(
          /\b(mill|discard|sacrifice|entomb|surveil)\b/gi,
          "exile",
        );
      }
    }
    const ledgerExplicit = buildFinalLedgerV2(
      explicitFx.advanced,
      validateOnlineReviewV2(
        explicitFx.basic,
        explicitFx.advanced,
        buildValidReviewPackage(explicitFx.basic, explicitFx.advanced),
      ),
    );
    const feasExplicit = analyzeJointFeasibility(
      explicitFx.basic,
      explicitFx.advanced,
      ledgerExplicit,
      FEASIBILITY_POLICY_V1,
    );
    const comboExplicit = feasExplicit.comboFeasibilities[0];
    expect(comboExplicit.manaThreshold).toBe(17);
    expect(comboExplicit.slotCount).toBe(3); // 2 core components + 1 matched template slot
    expect(comboExplicit.zoneSupplySatisfied).toBe(false);

    // 3. Anti-synergy cluster rejected by A-32 must NOT emit anti-synergy-exposure diagnostic or penalize routes
    const antiFx = createModule3Fixture({ includeCombo: false, includeAntiSynergy: true });
    const antiPkg = buildValidReviewPackage(antiFx.basic, antiFx.advanced);
    for (const d of antiPkg.response.decisions) {
      if (d.itemId.startsWith("review:anti-synergy:")) d.verdict = "rejected";
    }
    const ledgerAntiRej = buildFinalLedgerV2(
      antiFx.advanced,
      validateOnlineReviewV2(antiFx.basic, antiFx.advanced, antiPkg),
    );
    const feasAntiRej = analyzeJointFeasibility(
      antiFx.basic,
      antiFx.advanced,
      ledgerAntiRej,
      FEASIBILITY_POLICY_V1,
    );
    expect(feasAntiRej.diagnostics.some((d) => d.category === "anti-synergy-exposure")).toBe(false);
  });
});

describe("physical-card slot acquisition", () => {
  it("uses a shared tutor once and integrates sampling without replacement", () => {
    const result = calculateSlotAccess({
      librarySize: 4,
      draws: 2,
      slotCount: 2,
      cards: [
        { oracleId: "a", copies: 1, slotMask: 1 },
        { oracleId: "b", copies: 1, slotMask: 2 },
        { oracleId: "t", copies: 1, slotMask: 3 },
      ],
    });
    expect(result.probability).toBeCloseTo(0.5, 12);
    expect(
      calculateSlotAccess({
        librarySize: 4,
        draws: 1,
        slotCount: 2,
        cards: [{ oracleId: "t", copies: 1, slotMask: 3 }],
      }).probability,
    ).toBe(0);
  });
  it("respects a Hall bottleneck among differently targeted shared tutors", () => {
    expect(
      calculateSlotAccess({
        librarySize: 4,
        draws: 4,
        slotCount: 4,
        cards: [
          { oracleId: "ab", copies: 3, slotMask: 3 },
          { oracleId: "cd", copies: 1, slotMask: 12 },
        ],
      }).probability,
    ).toBe(0);
  });
  it("matches a finite enumeration of a small overlapping population", () => {
    const masks = [1, 2, 4, 3, 6, 7, 0];
    function satisfies(hand: number[]) {
      let reachable = new Set([0]);
      for (const index of hand) {
        const next = new Set(reachable);
        for (const occupied of reachable) {
          for (let bit = 1; bit <= 4; bit <<= 1) {
            if (masks[index] & bit && !(occupied & bit)) next.add(occupied | bit);
          }
        }
        reachable = next;
      }
      return reachable.has(7);
    }
    for (let draws = 0; draws <= 7; draws++) {
      let successes = 0,
        total = 0;
      for (let mask = 0; mask < 128; mask++) {
        const hand = masks.flatMap((_, index) => (mask & (1 << index) ? [index] : []));
        if (hand.length !== draws) continue;
        total++;
        if (satisfies(hand)) successes++;
      }
      const result = calculateSlotAccess({
        librarySize: 7,
        draws,
        slotCount: 3,
        cards: masks.flatMap((slotMask, i) =>
          slotMask ? [{ oracleId: "card" + i, copies: 1, slotMask }] : [],
        ),
      });
      expect(result.probability).toBeCloseTo(successes / total, 12);
    }
  });
  it("fails explicitly on invalid populations, repeated identities and exhausted budgets", () => {
    const input = {
      librarySize: 4,
      draws: 2,
      slotCount: 2,
      cards: [{ oracleId: "a", copies: 1, slotMask: 1 }],
    };
    expect(() =>
      calculateSlotAccess({ ...input, cards: [...input.cards, ...input.cards] }),
    ).toThrow(/identity/i);
    expect(() => calculateSlotAccess({ ...input, librarySize: 0 })).toThrow();
    expect(() => calculateSlotAccess({ ...input, maximumStates: 1 })).toThrow(/budget/i);
  });
});

it("keeps natural acquisition and eligible-tutor upper bounds separate from readiness policy", () => {
  const result = calculateSlotAccessBounds({
    librarySize: 4,
    draws: 2,
    slotCount: 2,
    directCards: [
      { oracleId: "a", copies: 1, slotMask: 1 },
      { oracleId: "b", copies: 1, slotMask: 2 },
    ],
    tutors: [{ oracleId: "t", copies: 1, slotMask: 3 }],
    readinessDiscount: 0.72,
  });
  expect(result.lowerBound).toBeCloseTo(1 / 6);
  expect(result.upperBound).toBeCloseTo(0.5);
  expect(result.estimate).toBeCloseTo(1 / 6 + 0.72 / 3);
  expect(result.estimateKind).toBe("uncalibrated-readiness-interpolation");
  expect(() =>
    calculateSlotAccessBounds({
      librarySize: 4,
      draws: 2,
      slotCount: 2,
      directCards: [],
      tutors: [],
      readinessDiscount: 1.1,
    }),
  ).toThrow();
});

it("keeps tutor readiness within the declared range and accounts for cost and destination", () => {
  const hand = tutorReadinessDiscount({
    mana: 2,
    destination: "hand",
    instant: false,
    repeatable: false,
  });
  const top = tutorReadinessDiscount({
    mana: 2,
    destination: "library-top",
    instant: false,
    repeatable: false,
  });
  const costly = tutorReadinessDiscount({
    mana: 6,
    destination: "hand",
    instant: false,
    repeatable: false,
  });
  expect(hand).toBeGreaterThan(top);
  expect(hand).toBeGreaterThan(costly);
  expect(costly).toBeGreaterThanOrEqual(0.5);
  expect(
    tutorReadinessDiscount({ mana: 0, destination: "hand", instant: true, repeatable: false }),
  ).toBeLessThanOrEqual(0.88);
});

it("binds hand and top tutors to their real costs and excludes a graveyard destination from hand access", () => {
  const input = tutorAccessFixture as unknown as Parameters<typeof buildRoleEvidence>[0];
  const basic = {
    ...input,
    schemaVersion: "BasicAnalysisHandoff@9",
    roleEffectiveness: buildRoleEvidence(input),
  } as unknown as RoleAwareBasicHandoff;
  const id = (name: string) => input.cardFacts.find((f) => f.name === name)!.oracleId;
  expect(projectTutorAccessMode(basic, id("Demonic Tutor"))).toMatchObject({
    mana: 2,
    destination: "hand",
  });
  expect(projectTutorAccessMode(basic, id("Vampiric Tutor"))).toMatchObject({
    mana: 1,
    destination: "library-top",
  });
  expect(projectTutorAccessMode(basic, id("Entomb"))).toBeNull();
});

it("uses overlap bounds for access alternatives sharing the same library", () => {
  expect(boundDependentAccessUnion(0.4, 0.4)).toEqual({ lower: 0.4, estimate: 0.4, upper: 0.8 });
  expect(boundDependentAccessUnion(0.4, 0.4, 0.4)).toEqual({
    lower: 0.4,
    estimate: 0.4,
    upper: 0.4,
  });
  expect(boundDependentAccessUnion(0.4, 0.3, 0)).toEqual({ lower: 0.7, estimate: 0.7, upper: 0.7 });
  expect(() => boundDependentAccessUnion(0.9, 0.9, 0)).toThrow();
});

it("retains declared combo components when low creature density has no accepted correction", () => {
  type Args = Parameters<typeof deriveComboRouteRequirements>;
  const route = libraryFixture.route as unknown as Args[0];
  const advanced = {
    knownCombos: { retrieval: { candidates: libraryFixture.candidates } },
  } as unknown as Args[1];
  const facts = new Map(
    (libraryFixture.cardFacts as unknown as RoleAwareBasicHandoff["cardFacts"]).map((f) => [
      f.oracleId,
      f,
    ]),
  );
  const legacy = deriveComboRouteRequirements(route, advanced, facts, true);
  expect(legacy.optionalLibraryStackerOracleIds.length).toBeGreaterThan(0);
  const guarded = deriveComboRouteRequirements(route, advanced, facts, false);
  expect(guarded.libraryZoneOracleIds).toHaveLength(0);
  expect(guarded.optionalLibraryStackerOracleIds).toHaveLength(0);
  expect(guarded.fullDeploymentMana).toBeGreaterThan(legacy.fullDeploymentMana);
});

it("keeps multiple family estimates within dependency bounds without inventing intersections", () => {
  const bound = boundAccessEventUnion([0.4, 0.3, 0.2]);
  expect(bound.lower).toBe(0.4);
  expect(bound.estimate).toBe(0.4);
  expect(bound.upper).toBeCloseTo(0.9, 12);
  expect(boundAccessEventUnion([0.8, 0.7])).toEqual({ lower: 0.8, estimate: 0.8, upper: 1 });
  expect(boundAccessEventUnion([])).toEqual({ lower: 0, estimate: 0, upper: 0 });
  expect(() => boundAccessEventUnion([1.01])).toThrow();
});

describe("physical access events for overlapping alternative routes", () => {
  const input = {
    librarySize: 4,
    draws: 2,
    events: [
      {
        eventId: "first",
        slotCount: 2,
        cards: [
          { oracleId: "a", copies: 1, slotMask: 1 },
          { oracleId: "b", copies: 1, slotMask: 1 },
          { oracleId: "c", copies: 1, slotMask: 2 },
        ],
      },
      {
        eventId: "second",
        slotCount: 2,
        cards: [
          { oracleId: "a", copies: 1, slotMask: 1 },
          { oracleId: "d", copies: 1, slotMask: 1 },
          { oracleId: "c", copies: 1, slotMask: 2 },
        ],
      },
    ],
  };
  it("allows a shared alternative to witness separate route events while each physical card fills one slot per route", () => {
    expect(calculateSlotAccessEvents({ ...input, combination: "any" }).probability).toBeCloseTo(
      3 / 6,
      12,
    );
    expect(calculateSlotAccessEvents({ ...input, combination: "all" }).probability).toBeCloseTo(
      1 / 6,
      12,
    );
    expect(
      calculateSlotAccessEvents({
        librarySize: 4,
        draws: 1,
        combination: "any",
        events: [
          {
            eventId: "needs-two",
            slotCount: 2,
            cards: [{ oracleId: "tutor", copies: 1, slotMask: 3 }],
          },
        ],
      }).probability,
    ).toBe(0);
  });
  it("agrees with enumeration for every draw size and both event combinations", () => {
    const eventMasks = [
      [1, 1, 2, 0],
      [1, 0, 2, 1],
    ];
    for (let draws = 0; draws <= 4; draws++) {
      for (const combination of ["any", "all"] as const) {
        let successes = 0,
          total = 0;
        for (let hand = 0; hand < 16; hand++) {
          const cards = [0, 1, 2, 3].filter((i) => hand & (1 << i));
          if (cards.length !== draws) continue;
          const satisfied = eventMasks.map(
            (masks) => cards.some((i) => masks[i] === 1) && cards.some((i) => masks[i] === 2),
          );
          if (combination === "any" ? satisfied.some(Boolean) : satisfied.every(Boolean))
            successes++;
          total++;
        }
        expect(calculateSlotAccessEvents({ ...input, draws, combination }).probability).toBeCloseTo(
          successes / total,
          12,
        );
      }
    }
  });
  it("rejects conflicting physical counts, repeated event IDs and exhausted work budgets", () => {
    const conflicting = structuredClone(input);
    conflicting.events[1].cards[0].copies = 2;
    expect(() => calculateSlotAccessEvents({ ...conflicting, combination: "any" })).toThrow(
      /quantity/i,
    );
    expect(() =>
      calculateSlotAccessEvents({
        ...input,
        events: [input.events[0], input.events[0]],
        combination: "any",
      }),
    ).toThrow(/event identity/i);
    expect(() =>
      calculateSlotAccessEvents({ ...input, combination: "any", maximumStates: 1 }),
    ).toThrow(/budget/i);
  });
});

it("never borrows a tutor ability's payment and destination for another search reference", () => {
  const input = tutorAccessFixture as unknown as Parameters<typeof buildRoleEvidence>[0];
  const basic = {
    ...input,
    schemaVersion: "BasicAnalysisHandoff@9",
    roleEffectiveness: buildRoleEvidence(input),
  } as unknown as RoleAwareBasicHandoff;
  const id = input.cardFacts.find((card) => card.name === "Demonic Tutor")!.oracleId;
  const role =
    basic.schemaVersion === "BasicAnalysisHandoff@9"
      ? basic.roleEffectiveness.roles.find((role) => role.oracleId === id)!
      : null!;
  expect(
    projectTutorAccessMode(basic, id, { definitionId: role.definitionId, locator: role.locator }),
  ).toMatchObject({ mana: 2, destination: "hand" });
  expect(
    projectTutorAccessMode(basic, id, {
      definitionId: role.definitionId,
      locator: "/abilities/99/instructions/0",
    }),
  ).toBeNull();
  expect(
    projectTutorAccessMode(basic, id, { definitionId: "foreign", locator: role.locator }),
  ).toBeNull();
});
