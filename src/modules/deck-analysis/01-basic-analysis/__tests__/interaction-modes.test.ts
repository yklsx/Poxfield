import temporaryExileFixture from "../__fixtures__/temporary-exile-fixture.json";
import referenceFixture from "../__fixtures__/role-reference-fixture.json";
import { describe, expect, it } from "vitest";
import fixture from "../__fixtures__/interaction-mode-fixture.json";
import accessFixture from "../__fixtures__/role-access-fixture.json";
import { buildRoleEvidence } from "../roles/role-evidence";
import { projectInteractionModes } from "../roles/modes/interaction-modes";
import { summarizeRoleEffectiveness } from "../../03-review-and-evaluation/roles/role-effectiveness";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";

const input = fixture as unknown as Parameters<typeof buildRoleEvidence>[0];
const id = (name: string) => input.cardFacts.find((card) => card.name === name)!.oracleId;
const modes = (name: string) =>
  projectInteractionModes(input).filter((mode) => mode.oracleId === id(name));
// Runtime-only counterfactuals test the evaluator; these are never semantic artifacts or Gate fixtures.
function bindCounterfactual(card: (typeof input.intrinsicCapabilities.cards)[number]) {
  card.profileHash = hash(card.profile);
  card.semanticKey = hash({
    executionKind: "unit-test-counterfactual",
    profileHash: card.profileHash,
  });
  for (const binding of card.abilities)
    binding.definitionId =
      "intrinsic:" +
      hash({
        semanticKey: card.semanticKey,
        profileHash: card.profileHash,
        key: binding.key,
        pointer: binding.pointer,
      });
}

describe("bound removal selectors and exclusive casting modes", () => {
  it("evaluates an explicitly chosen life payment without inventing an opposing board", () => {
    const before = hash(input),
      reference = { chosenValue: 2, availableLife: 5, availableMana: 4 };
    const current = projectInteractionModes(input, { costReference: reference }),
      deluge = current.find((mode) => mode.oracleId === id("Toxic Deluge"))!;
    expect(deluge.baseEffectiveness).toBeGreaterThan(0);
    expect(deluge.effects[0].amount).toBe(reference.chosenValue);
    expect(deluge.conditionalRemovalReference).toMatchObject({
      schemaVersion: "ConditionalRemovalReference@1",
      lifePaid: reference.chosenValue,
      lifeAfterPayment: reference.availableLife - reference.chosenValue,
      status: "reference-evaluated",
      scope: "declared-cost-and-threshold-not-observed-board",
    });
    expect(deluge.conditionalRemovalReference?.quantityBindings.length).toBeGreaterThan(1);
    expect(deluge.conditionalRemovalReference?.paymentEvidenceIds.length).toBeGreaterThan(0);
    expect(current.filter((mode) => mode.oracleId === id("Cyclonic Rift"))).toEqual(
      modes("Cyclonic Rift"),
    );
    expect(modes("Toxic Deluge")[0].baseEffectiveness).toBeNull();
    expect(hash(input)).toBe(before);
  });
  it("distinguishes a chosen zero threshold and an unaffordable life payment", () => {
    const select = (chosenValue: number, availableLife: number) =>
      projectInteractionModes(input, {
        costReference: { chosenValue, availableLife, availableMana: 4 },
      }).find((mode) => mode.oracleId === id("Toxic Deluge"))!;
    const zero = select(0, 5),
      expensive = select(2, 1);
    expect(zero.effects[0].amount).toBe(0);
    expect(zero.baseEffectiveness).toBe(0);
    expect(zero.conditionalRemovalReference?.status).toBe("reference-evaluated");
    expect(expensive.baseEffectiveness).toBe(0);
    expect(expensive.conditionalRemovalReference?.status).toBe("known-unavailable");
    expect(() => select(-1, 5)).toThrow(/reference/i);
  });
  it("consumes cost-bound removal only through the explicit new role producer", () => {
    const old = buildRoleEvidence(input, {
        topLibraryAccess: true,
        stackInteractions: true,
        lifecycleRoles: true,
      }),
      current = buildRoleEvidence(input, {
        topLibraryAccess: true,
        stackInteractions: true,
        lifecycleRoles: true,
        conditionalRoleReferences: true,
      });
    expect(current.schemaVersion).toBe("RoleEvidence@5");
    expect(current.policyVersion).toBe("RoleEffectivenessPolicy@4");
    const selected = current.interactionModes.find((mode) => mode.oracleId === id("Toxic Deluge"))!;
    expect(selected.conditionalRemovalReference).toBeDefined();
    const rows = current.contributions.filter(
      (row) => row.modeId === selected.modeId && row.channel === "board-wipe",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].baseEffectiveness).toBeGreaterThan(0);
    const summary = summarizeRoleEffectiveness({ ...input, roleEffectiveness: current });
    expect(summary.roleCoverage.schemaVersion).toBe("RoleUseCoverage@4");
    expect(
      summary.roleCoverage.uses.find(
        (use) => use.locator === selected.locator && use.oracleId === selected.oracleId,
      )?.quantified,
    ).toBe(true);
    expect(
      old.interactionModes.find((mode) => mode.oracleId === selected.oracleId)!.baseEffectiveness,
    ).toBeNull();
    expect(
      buildRoleEvidence(input, {
        topLibraryAccess: true,
        stackInteractions: true,
        lifecycleRoles: true,
      }),
    ).toEqual(old);
  });
  it("requires the effect variable to match the casting life-payment variable", () => {
    const changed = structuredClone(input),
      card = changed.intrinsicCapabilities.cards.find(
        (card) => card.oracleId === id("Toxic Deluge"),
      )!;
    for (const ability of card.profile.abilities)
      if (ability.kind === "static" && "quantities" in ability)
        for (const quantity of ability.quantities)
          if (quantity.kind === "chosen-value") quantity.symbol = "Y";
    bindCounterfactual(card);
    const current = projectInteractionModes(changed, {
      costReference: { chosenValue: 2, availableLife: 5, availableMana: 4 },
    }).find((mode) => mode.oracleId === id("Toxic Deluge"))!;
    expect(current.conditionalRemovalReference).toBeUndefined();
    expect(current.baseEffectiveness).toBeNull();
  });
  it("separates the printed and overload costs and keeps the opponent-only selector", () => {
    const rift = modes("Cyclonic Rift");
    expect(rift).toHaveLength(2);
    const normal = rift.find((mode) => mode.paymentKind === "printed")!;
    const overload = rift.find((mode) => mode.paymentKind === "overload")!;
    expect(normal).toMatchObject({ channel: "spot-removal", mana: 2 });
    expect(overload).toMatchObject({ channel: "board-wipe", mana: 7 });
    expect(normal.exclusiveGroup).toBe(overload.exclusiveGroup);
    expect(normal.effects[0].controllers).toBe("opponents-only");
    expect(overload.effects[0].controllers).toBe("opponents-only");
    expect(normal.effects[0].selection).toBe("target");
    expect(overload.effects[0].selection).toBe("all");
    expect(overload.paymentEvidenceIds.length).toBeGreaterThan(0);
  });
  it("records the resource given to the target's controller and discounts that cost", () => {
    expect(modes("Swords to Plowshares")[0].compensation.map((effect) => effect.kind)).toContain(
      "life",
    );
    expect(modes("Assassin's Trophy")[0].compensation.map((effect) => effect.kind)).toContain(
      "land",
    );
    const original = modes("Beast Within")[0];
    expect(original.compensation.map((effect) => effect.kind)).toContain("token");
    const edited = structuredClone(input);
    const card = edited.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === id("Beast Within"),
    )!;
    for (const ability of card.profile.abilities) {
      if ("conditions" in ability)
        ability.instructions = ability.instructions.filter(
          (instruction) => instruction.operation !== "create-token",
        );
    }
    bindCounterfactual(card);
    const noCompensation = projectInteractionModes(edited).find(
      (mode) => mode.oracleId === id("Beast Within"),
    )!;
    expect(noCompensation.baseEffectiveness).toBeGreaterThan(original.baseEffectiveness!);
    expect(original.compensation[0].evidenceIds.length).toBeGreaterThan(0);
    const pongify = modes("Pongify")[0],
      rapid = modes("Rapid Hybridization")[0];
    expect(pongify.effects[0].disposition).toBe("destroy");
    expect(rapid.effects[0].disposition).toBe("destroy");
    expect(pongify.baseEffectiveness).toBe(rapid.baseEffectiveness);
  });
  it("reads numeric target restrictions without confusing them with breadth", () => {
    const decay = modes("Abrupt Decay")[0];
    expect(decay.effects[0].restrictions.some((predicate) => predicate.kind === "numeric")).toBe(
      true,
    );
    const edited = structuredClone(input);
    const card = edited.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === id("Abrupt Decay"),
    )!;
    for (const ability of card.profile.abilities) {
      if ("queries" in ability)
        for (const query of ability.queries) {
          if (query.kind === "objects")
            for (const branch of query.objects.anyOf) {
              branch.allOf = branch.allOf.filter((predicate) => predicate.kind !== "numeric");
            }
        }
    }
    bindCounterfactual(card);
    const unrestricted = projectInteractionModes(edited).find(
      (mode) => mode.oracleId === id("Abrupt Decay"),
    )!;
    expect(unrestricted.baseEffectiveness).toBeGreaterThan(decay.baseEffectiveness!);
  });
  it("distinguishes printed asymmetry from an assumed board and preserves damage/life thresholds", () => {
    const ultimatum = modes("Ruinous Ultimatum")[0];
    expect(ultimatum.effects[0].controllers).toBe("opponents-only");
    expect(ultimatum.explicitlyAsymmetric).toBe(true);
    const act = modes("Blasphemous Act")[0];
    expect(act.effects[0]).toMatchObject({ disposition: "damage", amount: 13, controllers: "any" });
    expect(act.explicitlyAsymmetric).toBe(false);
    const deluge = modes("Toxic Deluge")[0];
    expect(deluge.effects[0]).toMatchObject({ disposition: "toughness-reduction", amount: null });
    expect(deluge.additionalCosts.some((cost) => /pay X life/i.test(cost.statement))).toBe(true);
    expect(deluge.baseEffectiveness).toBeNull();
    expect(deluge.unsupportedReasons).toContain("variable-removal-threshold");
  });
  it("enumerates exactly two distinct Austere modes without crediting all four", () => {
    const austere = modes("Austere Command");
    expect(austere).toHaveLength(6);
    expect(
      austere.every((mode) => mode.effects.length === 2 && mode.channel === "board-wipe"),
    ).toBe(true);
    expect(new Set(austere.map((mode) => mode.exclusiveGroup)).size).toBe(1);
    expect(new Set(austere.map((mode) => mode.modeId)).size).toBe(6);
    const wholeCreatureRange = austere.find((mode) =>
      mode.effects.every((effect) => effect.coveredCardTypes.includes("Creature")),
    )!;
    expect(wholeCreatureRange.qualityFactor).toBe(1);
  });
  it("keeps extra spell payments conditional and never turns a cost into zero", () => {
    const edited = structuredClone(input);
    const card = edited.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === id("Swords to Plowshares"),
    )!;
    const ability = card.profile.abilities.find(
      (ability) => ability.kind === "spell" && "conditions" in ability,
    )!;
    if (!("conditions" in ability)) throw new Error("Missing declaration");
    ability.conditions.push({
      kind: "cost",
      statement: "Sacrifice a creature as an additional cost.",
      queryKeys: [],
      quantityKeys: [],
    });
    bindCounterfactual(card);
    const result = projectInteractionModes(edited).find(
      (mode) => mode.oracleId === id("Swords to Plowshares"),
    )!;
    expect(result.baseEffectiveness).toBeNull();
    expect(result.unsupportedReasons).toContain("interaction-condition-requires-state");
  });
  it("keeps library removal and binds its possible replacement permanent to the target owner", () => {
    const warp = modes("Chaos Warp")[0];
    expect(warp).toBeDefined();
    expect(warp.effects[0].disposition).toBe("library");
    expect(warp.compensation[0]).toMatchObject({
      kind: "randomPermanent",
      beneficiary: "target-owner",
    });
    expect(warp.baseEffectiveness).toBeGreaterThan(0);
  });
  it("reports printed-card wipe exposure without claiming an actual board", () => {
    const strix = accessFixture.cardFacts.find(
      (card) => card.name === "Baleful Strix",
    )! as unknown as (typeof input.cardFacts)[number];
    const evidence = buildRoleEvidence(input);
    const withBody = {
      ...input,
      cardFacts: [...input.cardFacts, { ...strix, quantity: 2 }],
      roleEffectiveness: evidence,
    };
    const summary = summarizeRoleEffectiveness(withBody);
    const act = summary.wipeExposure.find((row) => row.oracleId === id("Blasphemous Act"))!;
    expect(act).toMatchObject({
      scope: "printed-card-exposure",
      permanentCopies: 2,
      potentialMatchedCopies: 2,
    });
    const ultimatum = summary.wipeExposure.find((row) => row.oracleId === id("Ruinous Ultimatum"))!;
    expect(ultimatum.potentialMatchedCopies).toBe(0);
    expect(summary.wipeExposure.every((row) => row.contributionOwner === "diagnostic-only")).toBe(
      true,
    );
  });
  it("is independent of card names and rejects a forged binding", () => {
    const renamed = structuredClone(input);
    for (const fact of renamed.cardFacts) {
      fact.name = "Renamed card";
      for (const face of fact.faces) face.name = "Renamed face";
    }
    expect(projectInteractionModes(renamed)).toEqual(projectInteractionModes(input));
    const forged = structuredClone(input);
    forged.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === id("Swords to Plowshares"),
    )!.abilities[0].definitionId = "intrinsic:forged";
    expect(() => projectInteractionModes(forged)).toThrow(/bound|binding/i);
  });
  it("supports one-or-more modal subsets and fails rather than truncating an oversized mode budget", () => {
    const edited = structuredClone(input);
    const card = edited.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === id("Austere Command"),
    )!;
    const ability = card.profile.abilities.find(
      (ability) => ability.kind === "spell" && "conditions" in ability,
    )!;
    if (!("conditions" in ability)) throw new Error("Missing declaration");
    const choice = ability.instructions.find(
      (instruction) => String(instruction.operation) === "choice",
    )!;
    choice.statement = "Choose one or more modes.";
    bindCounterfactual(card);
    expect(
      projectInteractionModes(edited).filter((mode) => mode.oracleId === card.oracleId),
    ).toHaveLength(15);
    const extra = ability.instructions.find((instruction) => instruction.operation === "destroy")!;
    const repeated = { ...extra, operation: "destroy" as const };
    for (let index = 0; index < 3; index++)
      ability.instructions.push({ ...repeated, clauseKey: "extra" + index });
    bindCounterfactual(card);
    expect(() => projectInteractionModes(edited)).toThrow(/combination budget/i);
  });
  it("keeps known zero damage different from an unresolved variable threshold", () => {
    const edited = structuredClone(input);
    const card = edited.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === id("Blasphemous Act"),
    )!;
    for (const ability of card.profile.abilities)
      if ("quantities" in ability)
        for (const quantity of ability.quantities) {
          if (quantity.kind === "constant" && quantity.value === 13) quantity.value = 0;
        }
    bindCounterfactual(card);
    const zero = projectInteractionModes(edited).find((mode) => mode.oracleId === card.oracleId)!;
    expect(zero.baseEffectiveness).toBe(0);
    expect(zero.unsupportedReasons).toEqual([]);
    expect(modes("Toxic Deluge")[0].baseEffectiveness).toBeNull();
  });
  it("reports an old removal role that has no supported bound target instead of silently dropping it", () => {
    const edited = structuredClone(input);
    const card = edited.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === id("Swords to Plowshares"),
    )!;
    for (const ability of card.profile.abilities)
      if ("queries" in ability)
        for (const query of ability.queries) {
          if (query.kind === "objects" && query.location.kind === "zone")
            query.location.zone = "stack";
        }
    bindCounterfactual(card);
    for (const role of edited.capabilityFeatures.roles.filter(
      (role) => role.oracleId === card.oracleId,
    )) {
      role.definitionId = card.abilities.find((binding) =>
        role.locator.startsWith(binding.pointer + "/"),
      )!.definitionId;
    }
    const evidence = buildRoleEvidence(edited);
    expect(
      evidence.unsupported.some(
        (row) => row.oracleId === card.oracleId && row.reason === "unbound-removal-mode",
      ),
    ).toBe(true);
    expect(
      evidence.contributions.some(
        (row) => row.oracleId === card.oracleId && row.channel === "spot-removal",
      ),
    ).toBe(false);
  });
  it("feeds the same modes into B-01 and caps exclusive uses once in interaction totals", () => {
    const onlyRift = {
      ...input,
      cardFacts: input.cardFacts.filter((card) => card.oracleId === id("Cyclonic Rift")),
      intrinsicCapabilities: {
        ...input.intrinsicCapabilities,
        cards: input.intrinsicCapabilities.cards.filter(
          (card) => card.oracleId === id("Cyclonic Rift"),
        ),
      },
      capabilityFeatures: {
        ...input.capabilityFeatures,
        roles: input.capabilityFeatures.roles.filter(
          (role) => role.oracleId === id("Cyclonic Rift"),
        ),
      },
    };
    const evidence = buildRoleEvidence(onlyRift);
    expect(evidence.interactionModes).toHaveLength(2);
    expect(
      evidence.contributions.filter((row) => row.channel === "board-wipe")[0].factors.mana,
    ).toBe(7);
    const summary = summarizeRoleEffectiveness({ ...onlyRift, roleEffectiveness: evidence });
    expect(summary.units["spot-removal"]).toBeGreaterThan(0);
    expect(summary.units["board-wipe"]).toBeGreaterThan(0);
    expect(summary.interactionUnits).toBeCloseTo(
      Math.max(summary.units["spot-removal"], summary.units["board-wipe"]),
    );
  });
});

it("separates Farewell's graveyard option from battlefield type breadth", () => {
  const source = referenceFixture.cases.Farewell.roleInputs as unknown as Parameters<
    typeof buildRoleEvidence
  >[0];
  const modes = projectInteractionModes(source);
  expect(modes).toHaveLength(15);
  const graveyardOnly = modes.find((mode) =>
    mode.effects.every((effect) => effect.zones.includes("graveyard")),
  )!;
  expect(graveyardOnly.channel).toBe("stax");
  const artifacts = modes.find(
    (mode) =>
      mode.effects.length === 1 &&
      mode.effects[0].zones.includes("battlefield") &&
      mode.effects[0].coveredCardTypes.join() === "Artifact",
  )!;
  const artifactsAndGraveyards = modes.find(
    (mode) =>
      mode.effects.length === 2 &&
      mode.effects.some((effect) => effect.zones.includes("graveyard")) &&
      mode.effects.some(
        (effect) =>
          effect.zones.includes("battlefield") && effect.coveredCardTypes.join() === "Artifact",
      ),
  )!;
  expect(artifacts.channel).toBe("board-wipe");
  expect(artifactsAndGraveyards.scopeFactor).toBe(artifacts.scopeFactor);
  expect(artifactsAndGraveyards.effects.some((effect) => effect.zones.includes("graveyard"))).toBe(
    true,
  );
  const summary = summarizeRoleEffectiveness({
    ...source,
    roleEffectiveness: buildRoleEvidence(source),
  });
  expect(summary.units.stax).toBeGreaterThan(0);
  expect(summary.wipeExposure.some((mode) => mode.modeId === graveyardOnly.modeId)).toBe(false);
});

it("keeps all selected clauses' legality obligations when only battlefield effects supply breadth", () => {
  // Runtime-only unresolved-target counterfactual; no semantic snapshot mutation.
  const source = structuredClone(
    referenceFixture.cases.Farewell.roleInputs,
  ) as unknown as Parameters<typeof buildRoleEvidence>[0];
  const card = source.intrinsicCapabilities.cards[0];
  for (const ability of card.profile.abilities) {
    if (!("queries" in ability)) continue;
    for (const query of ability.queries) {
      if (
        query.kind === "objects" &&
        query.location.kind === "zone" &&
        query.location.zone === "graveyard"
      ) {
        query.perspective = "chosen-player";
      }
    }
  }
  bindCounterfactual(card);
  const mixed = projectInteractionModes(source).filter(
    (mode) =>
      mode.effects.some((effect) => effect.zones.includes("battlefield")) &&
      mode.effects.some((effect) => effect.zones.includes("graveyard")),
  );
  expect(mixed.length).toBeGreaterThan(0);
  expect(
    mixed.every(
      (mode) =>
        mode.baseEffectiveness === null &&
        mode.unsupportedReasons.includes("unresolved-target-controller"),
    ),
  ).toBe(true);
});

it("does not quantify a linked end-step return as permanent graveyard hate", () => {
  const source = temporaryExileFixture as unknown as Parameters<typeof buildRoleEvidence>[0];
  const mode = projectInteractionModes(source)[0];
  expect(mode.channel).toBe("stax");
  expect(mode.baseEffectiveness).toBeNull();
  expect(mode.unsupportedReasons).toContain("temporary-graveyard-exile-needs-policy");
  expect(mode.linkedReturnRefs).toContainEqual(
    expect.objectContaining({
      locator: "/abilities/0/instructions/3",
      definitionId: mode.definitionId,
    }),
  );
  const evaluated = buildRoleEvidence(source);
  expect(evaluated.contributions.some((row) => row.channel === "stax")).toBe(false);
  expect(evaluated.additionalRoleFacts.some((row) => row.effect === "exile-access")).toBe(true);
});
