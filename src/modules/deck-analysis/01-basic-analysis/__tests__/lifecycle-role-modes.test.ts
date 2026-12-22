import { describe, expect, it } from "vitest";
import * as roles from "../roles/role-evidence";
import fixture from "../__fixtures__/lifecycle-factor-fixture.json";
import linkedFixture from "../__fixtures__/linked-recursion-fixture.json";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { buildRoleUseCoverage } from "../../03-review-and-evaluation/kernel/calculation-coverage";
import { assertPlayerSafeProjection } from "../../03-review-and-evaluation/handoff";
type Input = Parameters<typeof roles.buildRoleEvidence>[0];
const input = fixture as unknown as Input;
const fact = (name: string) => input.cardFacts.find((card) => card.name === name)!;
function project(source: Input = input) {
  expect(roles).toHaveProperty("projectLifecycleRoleModes");
  return roles.projectLifecycleRoleModes(source);
}
const modes = (name: string, source: Input = input) =>
  project(source).filter(
    (mode) => mode.oracleId === source.cardFacts.find((card) => card.name === name)!.oracleId,
  );
const category = (name: string, kind: string, source: Input = input) =>
  modes(name, source).find((mode) => mode.category === kind)!;
function only(names: string[]) {
  const ids = new Set(names.map((name) => fact(name).oracleId));
  return {
    ...structuredClone(input),
    cardFacts: input.cardFacts.filter((card) => ids.has(card.oracleId)),
    intrinsicCapabilities: {
      ...input.intrinsicCapabilities,
      cards: input.intrinsicCapabilities.cards.filter((card) => ids.has(card.oracleId)),
    },
  };
}

describe("resource and restriction role factors", () => {
  it("keeps a source's flash timing permission separate from permission to cast from a graveyard", () => {
    const source = linkedFixture as unknown as Input,
      oracle = source.cardFacts.find((card) => card.name === "Necromancy")!.oracleId;
    const modes = roles
      .projectLifecycleRoleModes(source, { strictTargetReference: true })
      .filter((mode) => mode.oracleId === oracle && mode.category === "recursion");
    expect(modes).toHaveLength(1);
    expect(modes[0].recursion?.kind).toBe("return-battlefield");
    expect(modes[0].instant).toBe(true);
  });
  it("derives an Aura's potential recursion pool from its bound enchant restriction", () => {
    const source = linkedFixture as unknown as Input,
      current = roles.projectLifecycleRoleModes(source, { strictTargetReference: true });
    for (const name of ["Animate Dead", "Dance of the Dead"]) {
      const oracle = source.cardFacts.find((card) => card.name === name)!.oracleId,
        mode = current.find((mode) => mode.oracleId === oracle && mode.category === "recursion")!;
      expect(mode.targetPool.eligibleCopies).toBeGreaterThan(0);
      expect(mode.targetPool.unknownCopies).toBe(0);
      expect(mode.targetPoolBindings?.length).toBeGreaterThan(0);
      expect(mode.requiredContext).toContain("actual-linked-enchanted-target");
      expect(mode.values.some((value) => value.baseEffectiveness > 0)).toBe(true);
    }
    const attached = current.find(
      (mode) =>
        mode.oracleId ===
          source.cardFacts.find((card) => card.name === "Dance of the Dead")!.oracleId &&
        mode.restriction?.action === "untap",
    )!;
    expect(attached.restriction?.contributionOwner).toBe("attached-or-source-diagnostic");
    expect(attached.values).toHaveLength(0);
  });
  it("does not relax an enchanted-object selector without a bound enchant declaration", () => {
    const source = structuredClone(linkedFixture) as unknown as Input,
      oracle = source.cardFacts.find((card) => card.name === "Animate Dead")!.oracleId,
      card = source.intrinsicCapabilities.cards.find((card) => card.oracleId === oracle)!;
    const ability = card.profile.abilities[0] as unknown as { instructions: unknown[] };
    ability.instructions = [];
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
    const mode = roles
      .projectLifecycleRoleModes(source, { strictTargetReference: true })
      .find((mode) => mode.oracleId === oracle && mode.category === "recursion")!;
    expect(mode.status).toBe("unquantified");
    expect(mode.targetPoolBindings).toBeUndefined();
    expect(mode.values).toHaveLength(0);
  });
  it("does not quantify an opponent-only unknown graveyard pool as an available target", () => {
    const source = only(["Reanimate", "Sol Ring"]),
      oracle = fact("Reanimate").oracleId,
      old = project(source).find(
        (mode) => mode.oracleId === oracle && mode.category === "recursion",
      )!;
    const current = roles
      .projectLifecycleRoleModes(source, { strictTargetReference: true })
      .find((mode) => mode.oracleId === oracle && mode.category === "recursion")!;
    expect(current.targetPool).toMatchObject({ eligibleCopies: 0, opponentTargetsUnmodeled: true });
    expect(current.status).toBe("unquantified");
    expect(current.availability).toBe("conditional");
    expect(current.values).toHaveLength(0);
    expect(current.reasonCodes).toContain("opponent-target-pool-unmodeled");
    expect(old.values.length).toBeGreaterThan(0);
    expect(current.schemaVersion).toBe("LifecycleRoleMode@2");
    expect(current.modeId).not.toBe(old.modeId);
    const own = roles
      .projectLifecycleRoleModes(only(["Reanimate", "Elvish Mystic"]), {
        strictTargetReference: true,
      })
      .find((mode) => mode.oracleId === oracle && mode.category === "recursion")!;
    expect(own.values.some((value) => value.baseEffectiveness > 0)).toBe(true);
    const absent = roles
      .projectLifecycleRoleModes(only(["Regrowth"]), { strictTargetReference: true })
      .find((mode) => mode.category === "recursion")!;
    expect(absent.availability).toBe("known-unavailable");
    expect(absent.values.every((value) => value.baseEffectiveness === 0)).toBe(true);
  });
  it("binds lifecycle values and their unique coverage to an explicit new producer", () => {
    const source = { ...input, capabilityFeatures: { roles: [] }, staticSearchPools: [] },
      before = hash(source),
      old = roles.buildRoleEvidence(source, { topLibraryAccess: true, stackInteractions: true });
    const current = roles.buildRoleEvidence(source, {
      topLibraryAccess: true,
      stackInteractions: true,
      lifecycleRoles: true,
    });
    expect(current.schemaVersion).toBe("RoleEvidence@4");
    expect(current.policyVersion).toBe("RoleEffectivenessPolicy@3");
    expect(current.lifecycleRoleModes).toEqual(project());
    for (const mode of project())
      for (const value of mode.values) {
        const rows = current.contributions.filter(
          (row) => row.modeId === mode.modeId && row.channel === value.channel,
        );
        expect(rows).toHaveLength(1);
        expect(rows[0].baseEffectiveness).toBe(value.baseEffectiveness);
      }
    const coverage = buildRoleUseCoverage({
      cardFacts: source.cardFacts,
      roleEffectiveness: current,
    });
    expect(coverage.schemaVersion).toBe("RoleUseCoverage@3");
    expect(coverage.uses.filter((use) => use.kind === "lifecycle-mode")).toHaveLength(
      project().length,
    );
    expect(hash(source)).toBe(before);
    expect(
      roles.buildRoleEvidence(source, { topLibraryAccess: true, stackInteractions: true }),
    ).toEqual(old);
    expect(old).not.toHaveProperty("lifecycleRoleModes");
  });
  it("keeps permanent production and one-shot burst on separate recovery curves", () => {
    const ring = category("Sol Ring", "acceleration"),
      ritual = category("Dark Ritual", "acceleration"),
      elf = category("Elvish Mystic", "acceleration"),
      vault = category("Mana Vault", "acceleration");
    expect(ring.ramp).toMatchObject({
      kind: "fixed-mana",
      grossMana: 2,
      netPerUse: 2,
      netOnDeployment: 1,
      nextTurnMainPhase: 2,
    });
    expect(ritual.ramp).toMatchObject({
      consumesSource: true,
      grossMana: 3,
      netOnDeployment: 2,
      nextTurnMainPhase: 0,
    });
    expect(
      ritual.values.some(
        (value) => value.channel === "sustained-ramp" && value.baseEffectiveness > 0,
      ),
    ).toBe(false);
    expect(elf.ramp?.readinessDelay).toBe(1);
    expect(elf.ramp?.vulnerableTo).toContain("creature-removal");
    expect(vault.ramp?.nextTurnMainPhase).toBeNull();
    expect(vault.requiredContext).toContain("nonstandard-untap");
  });
  it("does not treat both Cultivate destinations as immediate added mana sources", () => {
    const visits = category("Three Visits", "acceleration"),
      lore = category("Nature's Lore", "acceleration"),
      cultivate = category("Cultivate", "acceleration");
    expect(visits.ramp).toMatchObject({
      kind: "land-search",
      battlefieldLandCount: 1,
      handLandCount: 0,
      readinessDelay: 0,
    });
    expect(lore.ramp?.battlefieldLandCount).toBe(1);
    expect(cultivate.ramp).toMatchObject({
      kind: "land-search",
      battlefieldLandCount: 1,
      handLandCount: 1,
      readinessDelay: 1,
      nextTurnMainPhase: 1,
    });
    expect(cultivate.ramp?.netOnDeployment).toBeLessThan(visits.ramp!.netOnDeployment!);
    expect(visits.targetPool.eligibleCopies).toBeGreaterThan(0);
    expect(visits.ramp?.vulnerableTo).toContain("land-destruction");
  });
  it("retains mandatory entry fuel and identifies a known missing pool", () => {
    const mox = category("Mox Diamond", "acceleration");
    expect(mox.additionalCosts.some((cost) => /discard.*land/i.test(cost.statement))).toBe(true);
    expect(mox.requiredContext).toContain("entry-payment");
    const missing = category("Mox Diamond", "acceleration", only(["Mox Diamond", "Sol Ring"]));
    expect(missing.availability).toBe("known-unavailable");
    expect(missing.values.every((value) => value.baseEffectiveness === 0)).toBe(true);
  });
  it("uses actual color and generic-cost coverage for reductions", () => {
    const blue = category(
        "Sapphire Medallion",
        "acceleration",
        only(["Sapphire Medallion", "Muldrotha, the Gravetide", "Tivit, Seller of Secrets"]),
      ),
      other = category(
        "Sapphire Medallion",
        "acceleration",
        only(["Sapphire Medallion", "Reanimate", "Phyrexian Arena"]),
      );
    expect(blue.ramp?.reductionCoverage!.eligibleCopies).toBeGreaterThan(
      other.ramp!.reductionCoverage!.eligibleCopies,
    );
    expect(blue.ramp?.reductionCoverage!.coverage).toBeGreaterThan(
      other.ramp!.reductionCoverage!.coverage,
    );
    expect(
      category("Sapphire Medallion", "acceleration", only(["Sapphire Medallion", "Opt", "Dispel"]))
        .ramp?.reductionCoverage!.eligibleCopies,
    ).toBe(0);
  });
  it("binds a mana multiplier to eligible sources without claiming an observed board", () => {
    const reflection = category("Mana Reflection", "acceleration");
    expect(reflection.ramp).toMatchObject({
      kind: "mana-multiplier",
      multiplier: 2,
      referenceScope: "one-eligible-activation",
    });
    expect(reflection.ramp?.eligibleManaSources.length).toBeGreaterThan(0);
    expect(reflection.ramp?.netOnDeployment).toBeNull();
    expect(reflection.requiredContext).toContain("remaining-mana-source-state");
  });
  it("distinguishes prohibitions, quotas, attack taxes and graveyard replacement", () => {
    expect(category("Drannith Magistrate", "restriction").restriction).toMatchObject({
      kind: "prohibition",
      action: "cast",
      explicitlyOneSided: true,
    });
    expect(category("Rule of Law", "restriction").restriction).toMatchObject({
      kind: "quota",
      action: "cast",
      quota: 1,
      explicitlyOneSided: false,
    });
    expect(category("Collector Ouphe", "restriction").restriction).toMatchObject({
      kind: "prohibition",
      action: "activate",
      explicitlyOneSided: false,
    });
    expect(category("Drana and Linvala", "restriction").restriction?.explicitlyOneSided).toBe(true);
    expect(category("Ghostly Prison", "restriction").restriction).toMatchObject({
      kind: "attack-tax",
      action: "attack",
      taxMana: 2,
    });
    expect(
      modes("Rest in Peace").some((mode) => mode.restriction?.kind === "graveyard-replacement"),
    ).toBe(true);
  });
  it("does not turn an optional Rhystic payment into a forced tax", () => {
    expect(modes("Rhystic Study").some((mode) => mode.category === "restriction")).toBe(false);
    expect(category("Rule of Law", "restriction").restriction?.exposure.scope).toBe(
      "printed-card-exposure",
    );
  });
  it("retains recursion destinations, actual target pools and excludes the occupied source copy", () => {
    const regrowth = category("Regrowth", "recursion"),
      reanimate = category("Reanimate", "recursion"),
      titan = category("Sun Titan", "recursion");
    expect(regrowth.recursion).toMatchObject({ kind: "return-hand", targetPayment: "none" });
    expect(reanimate.recursion).toMatchObject({
      kind: "return-battlefield",
      targetPayment: "none",
    });
    expect(
      titan.targetPool.targets.some(
        (target) => target.oracleId === fact("Muldrotha, the Gravetide").oracleId,
      ),
    ).toBe(false);
    expect(
      regrowth.targetPool.targets.some((target) => target.oracleId === fact("Regrowth").oracleId),
    ).toBe(false);
    expect(titan.recursion?.repeatable).toBe(true);
  });
  it("preserves escape fuel, source expiry and per-type permission limits", () => {
    const breach = category("Underworld Breach", "recursion"),
      muldrotha = modes("Muldrotha, the Gravetide").filter((mode) => mode.category === "recursion");
    expect(breach.recursion).toMatchObject({
      kind: "cast-from-graveyard",
      targetPayment: "printed-mana",
      exileOtherCardsPerUse: 3,
      minimumDistinctGraveyardCards: 4,
      sourceExpires: "next-end-step",
    });
    expect(muldrotha.some((mode) => mode.recursion?.kind === "play-from-graveyard")).toBe(true);
    expect(muldrotha.some((mode) => mode.recursion?.perTurnRule === "one-per-permanent-type")).toBe(
      true,
    );
    expect(
      muldrotha.every((mode) =>
        mode.referenceAssumptions.includes("target-and-fuel-arrival-not-modeled"),
      ),
    ).toBe(true);
  });
  it("does not assume repeated ETB use or completion of a dungeon", () => {
    expect(category("Eternal Witness", "recursion").recursion?.repeatable).toBe(false);
    const sefris = category("Sefris of the Hidden Ways", "recursion");
    expect(sefris.requiredContext).toContain("trigger-occurrence");
    expect(sefris.recursion?.triggerStatements.join(" ")).toMatch(/dungeon/i);
  });
  it("retains payment beyond the reference window instead of pricing an expensive target as free", () => {
    const breach = category(
      "Underworld Breach",
      "recursion",
      only([
        "Underworld Breach",
        "Tivit, Seller of Secrets",
        "Muldrotha, the Gravetide",
        "Island",
        "Forest",
      ]),
    );
    expect(breach.recursion?.referenceFeasibleTargetCopies).toBe(0);
    expect(breach.requiredContext).toContain("use-outside-reference-budget");
    const minimum = Math.min(...breach.recursion!.targetCosts.map((target) => target.manaToUse!));
    expect(breach.values[0].factors.mana).toBeGreaterThanOrEqual(minimum + breach.deploymentMana!);
  });
  it("keeps an unquantified fuel amount distinct from a known zero cost", () => {
    const changed = structuredClone(input),
      card = changed.intrinsicCapabilities.cards.find(
        (card) => card.oracleId === fact("Underworld Breach").oracleId,
      )!;
    const ability = card.profile.abilities[0] as unknown as { quantities: unknown[] };
    ability.quantities = [];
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
    const mode = category("Underworld Breach", "recursion", changed);
    expect(mode.status).toBe("partial-reference");
    expect(mode.recursion?.exileOtherCardsPerUse).toBeNull();
    expect(mode.recursion?.minimumDistinctGraveyardCards).toBeNull();
    expect(mode.recursion?.targetCosts.every((target) => target.fitsReferenceBudget === null)).toBe(
      true,
    );
  });
  it("rejects detached evidence instead of defaulting a role to zero", () => {
    project();
    const before = hash(input),
      bad = structuredClone(input),
      source = bad.intrinsicCapabilities.cards.find(
        (card) => card.oracleId === fact("Underworld Breach").oracleId,
      )!;
    source.profileHash = hash("detached");
    expect(() => project(bad)).toThrow(/binding|profile/i);
    expect(hash(input)).toBe(before);
  });
  it("blocks nested lifecycle records and derived references in player strings", () => {
    for (const value of [
      { items: [{ text: "LifecycleRoleMode@1" }] },
      { text: JSON.stringify({ lifecycleRoleModes: [] }) },
      { text: JSON.stringify({ referenceFeasibleTargetCopies: "private" }) },
      { text: JSON.stringify({ exileOtherCardsPerUse: "private" }) },
    ])
      expect(() => assertPlayerSafeProjection(value)).toThrow(/privacy boundary/i);
  });
});
