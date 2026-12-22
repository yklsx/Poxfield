import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { projectProtectionModes } from "../roles/modes/protection-modes";
import { describe, expect, it } from "vitest";
import fixture from "../__fixtures__/protection-fixture.json";
import { buildRoleEvidence } from "../roles/role-evidence";
import { summarizeRoleEffectiveness } from "../../03-review-and-evaluation/roles/role-effectiveness";

type Name = keyof typeof fixture.cases;
const input = (name: Name) =>
  fixture.cases[name].input as unknown as Parameters<typeof buildRoleEvidence>[0];
const output = (name: Name) => buildRoleEvidence(input(name));
const mode = (name: Name) =>
  output(name).protectionModes.find((mode) => mode.contributionOwner === "deck-protection")!;

describe("protection scope, threats and delivery modes", () => {
  it("retains restricted beneficiary selectors instead of valuing them as an entire board", () => {
    for (const name of [
      "Marwyn, the Preserver",
      "General's Enforcer",
      "Smuggler's Surprise",
      "Sephara, Sky's Blade",
      "Saryth, the Viper's Fang",
    ] as const) {
      const result = mode(name);
      expect(result.effects.every((effect) => effect.scope === "restricted-permanents")).toBe(true);
      expect(result.unsupportedReasons).toContain(
        "restricted-protection-beneficiary-requires-context",
      );
      expect(result.requiredContext).toContain("matching-beneficiary-state");
      expect(result.baseEffectiveness).toBeNull();
      expect(result.effects.every((effect) => effect.selector)).toBe(true);
    }
  });
  it("separates player protection from battlefield protection and unions one resolution's benefits", () => {
    const teferi = mode("Teferi's Protection");
    expect(teferi.effects.map((effect) => effect.kind)).toEqual(
      expect.arrayContaining(["life-total-lock", "protection", "phasing"]),
    );
    expect(teferi.effects.some((effect) => effect.scope === "player")).toBe(true);
    expect(teferi.effects.some((effect) => effect.scope === "team-permanents")).toBe(true);
    expect(teferi.coveredThreats).toContain("untargeted-exile");
    expect(teferi.coveredThreats).toContain("player-life-loss");
    const heroic = mode("Heroic Intervention");
    const flawless = mode("Flawless Maneuver");
    expect(heroic.effects.every((effect) => effect.scope === "team-permanents")).toBe(true);
    expect(flawless.effects.every((effect) => effect.scope === "team-creatures")).toBe(true);
    expect(heroic.coveredThreats).toContain("targeted-exile");
    expect(heroic.coveredThreats).not.toContain("untargeted-exile");
    expect(flawless.coveredThreats).not.toContain("targeted-exile");
    expect(flawless.coveredThreats).toContain("untargeted-destroy");
    expect(heroic.baseEffectiveness).toBeGreaterThan(flawless.baseEffectiveness!);
    expect(
      output("Heroic Intervention").contributions.filter((row) => row.channel === "protection"),
    ).toHaveLength(1);
  });
  it("keeps a single-creature hexproof response separate from indestructibility", () => {
    const veil = mode("Snakeskin Veil");
    expect(veil.effects).toEqual([
      expect.objectContaining({
        kind: "hexproof",
        scope: "single-permanent",
        duration: "end-of-turn",
      }),
    ]);
    expect(veil.coveredThreats).toContain("targeted-exile");
    expect(veil.coveredThreats).not.toContain("untargeted-destroy");
    expect(veil.canBeUsedInResponse).toBe(true);
    expect(veil.baseEffectiveness).toBeGreaterThan(0);
  });
  it("preserves zero equip cost and sorcery transfer timing without calling it an instant response", () => {
    const greaves = mode("Lightning Greaves");
    expect(greaves.effects[0]).toMatchObject({ kind: "shroud", scope: "attached-permanent" });
    expect(greaves.delivery).toMatchObject({
      kind: "attached-static",
      deploymentMana: 2,
      transferMana: 0,
      transferTiming: "sorcery",
    });
    expect(greaves.canBeUsedInResponse).toBe(false);
    expect(greaves.protectsWhilePresent).toBe(true);
  });
  it("does not let the Ring's indestructibility protect unrelated components", () => {
    const ring = output("The One Ring");
    const player = mode("The One Ring");
    expect(player.effects.every((effect) => effect.scope === "player")).toBe(true);
    expect(player.coveredThreats).not.toContain("untargeted-destroy");
    expect(player.coveredThreats).not.toContain("player-life-loss");
    expect(
      ring.protectionModes.some((mode) => mode.contributionOwner === "source-only-diagnostic"),
    ).toBe(true);
    expect(player.setupAssumptions).toContain("source-was-cast");
    const summary = summarizeRoleEffectiveness({
      ...input("The One Ring"),
      roleEffectiveness: ring,
    });
    expect(summary.units.protection).toBe(player.baseEffectiveness);
    expect(ring.drawScaling).toHaveLength(1);
  });
  it("requires a legal new target instead of treating redirection as unconditional protection", () => {
    for (const name of ["Spellskite", "Deflecting Swat"] as const) {
      const result = mode(name);
      expect(result.effects.some((effect) => effect.kind === "redirection")).toBe(true);
      expect(result.requiredContext).toContain("legal-new-target");
      expect(result.baseEffectiveness).toBeNull();
      expect(output(name).contributions.some((row) => row.channel === "protection")).toBe(false);
    }
  });
  it("keeps free payment conditions explicit rather than overwriting the paid mode", () => {
    const result = output("Flawless Maneuver");
    const paid = mode("Flawless Maneuver");
    expect(paid.delivery.deploymentMana).toBe(3);
    const free = result.conditionalContributions.find((row) => row.channel === "protection")!;
    expect(free.factors.mana).toBe(0);
    expect(free.prerequisites.join(" ")).toMatch(/commander/i);
    expect(free.paymentDefinitionId).toBeTruthy();
    expect(free.exclusiveGroup).toBe(paid.exclusiveGroup);
  });
  it("binds every effect to an ability, selector, duration and original evidence without using names", () => {
    const source = input("Heroic Intervention");
    const renamed = structuredClone(source);
    renamed.cardFacts[0].name = "Runtime renamed protection";
    expect(buildRoleEvidence(renamed).protectionModes).toEqual(
      buildRoleEvidence(source).protectionModes,
    );
    for (const name of Object.keys(fixture.cases) as Name[]) {
      for (const use of output(name).protectionModes) {
        expect(use.definitionId).toBeTruthy();
        expect(use.evidenceIds.length).toBeGreaterThan(0);
        expect(
          use.effects.every(
            (effect) => effect.locator && effect.evidenceIds.length && effect.duration,
          ),
        ).toBe(true);
      }
    }
  });
});

it("counts a multi-effect protection mode once and excludes source-only diagnostics from deck-use coverage", () => {
  const summarize = (name: Name) =>
    summarizeRoleEffectiveness({ ...input(name), roleEffectiveness: output(name) });
  const heroic = summarize("Heroic Intervention").roleCoverage;
  expect(heroic.uses.filter((use) => use.kind === "protection-mode")).toHaveLength(1);
  expect(heroic.uses.filter((use) => use.kind === "protection-mode")[0].quantified).toBe(true);
  const ring = summarize("The One Ring").roleCoverage;
  expect(ring.uses.filter((use) => use.kind === "protection-mode")).toHaveLength(1);
  const redirect = summarize("Spellskite").roleCoverage;
  expect(redirect.uses.filter((use) => use.kind === "protection-mode")).toEqual([
    expect.objectContaining({
      quantified: false,
      reasonCodes: expect.arrayContaining(["redirection-requires-legal-target"]),
    }),
  ]);
});

it("validates the source binding of the equip cost as strictly as the protection effect", () => {
  const source = structuredClone(input("Lightning Greaves"));
  const transfer = source.intrinsicCapabilities.cards[0].abilities.find(
    (binding) => binding.pointer === "/abilities/1",
  )!;
  transfer.definitionId = "forged-transfer";
  expect(() => projectProtectionModes(source)).toThrow(/attachment.*binding/i);
});
it("retains free and Phyrexian payment prerequisites even when redirection needs target context", () => {
  expect(mode("Deflecting Swat").alternativePaymentRefs).toContainEqual(
    expect.objectContaining({
      pointer: "/abilities/0",
      conditions: expect.arrayContaining([expect.stringMatching(/commander/i)]),
    }),
  );
  const skite = mode("Spellskite");
  expect(skite.delivery.activationMana).toBeNull();
  expect(skite.activationPayments).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ mana: 1, life: 0 }),
      expect.objectContaining({ mana: 0, life: 2 }),
    ]),
  );
});

it("does not treat an actor query as an additional protected player", () => {
  // Runtime-only AST reference counterfactual, not a semantic data artifact.
  const source = structuredClone(fixture.cases["Heroic Intervention"].input);
  const card = source.intrinsicCapabilities.cards[0];
  const ability = card.profile.abilities[0];
  const actor = { queryKey: "runtime-actor", kind: "players", players: "you" };
  // The source JSON has homogeneous object queries; this counterfactual intentionally adds a player query.
  Reflect.apply(Array.prototype.push, ability.queries, [actor]);
  ability.instructions[0].queryKeys.push(actor.queryKey);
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
  const evaluated = projectProtectionModes(
    source as unknown as Parameters<typeof buildRoleEvidence>[0],
  );
  expect(evaluated[0].effects.every((effect) => effect.scope === "team-permanents")).toBe(true);
});
