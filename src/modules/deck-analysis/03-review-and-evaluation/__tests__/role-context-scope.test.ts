import { describe, expect, it } from "vitest";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { bindRoleUseContext, type RoleContextSources } from "../roles/role-context-evidence";
import { bindRoleUseContextV2, collectRoleAbilityScopes } from "../roles/role-context-scope";
import { createReviewedContextFixture } from "./review-context-fixtures";
import { buildReviewedRoleContextEvidenceV2 } from "../roles/role-context-scoped-evidence";
import { buildValidReviewPackage } from "./test-fixtures";
import { validateOnlineReviewV2 } from "../audit/review-audit";
import { buildFinalLedgerV2 } from "../audit/final-ledger-v2";
import manaFixture from "../__fixtures__/mana-source-fixture.json";
import interactionFixture from "../../01-basic-analysis/__fixtures__/interaction-mode-fixture.json";
import { buildRoleEvidence } from "../../01-basic-analysis/roles/role-evidence";

function fixture() {
  const input = createReviewedContextFixture({ withContextRole: true });
  const use = input.basic.roleEffectiveness.contributions.find(
    (use) => use.channel === "sustained-ramp",
  )!;
  const sources: RoleContextSources = {
    commanderOracleIds: input.basic.snapshot.commanders.map((card) => card.oracleId),
    activeOracleIds: input.basic.cardFacts.map((card) => card.oracleId),
    relations: [],
    finalPaths: input.finalLedger.finalPlan.paths,
    initialPaths: structuredClone(input.advanced.initialPlan.paths),
    planEntries: input.finalLedger.entries,
  };
  const ref = sources.initialPaths
    .flatMap((path) => path.evidence)
    .find((ref) => ref.oracleId === use.oracleId)!;
  ref.pointer = ref.pointer.replace(/\/instructions\/0$/, "");
  return { input, use, sources, scopes: () => collectRoleAbilityScopes(input.basic) };
}

describe("source-proven ability-to-instruction context refinement", () => {
  it("refines a single atomic instruction and retains the exact original reference", () => {
    const f = fixture(),
      scopes = f.scopes();
    expect(bindRoleUseContext(f.use, f.sources).plan.status).toBe("unquantified");
    const result = bindRoleUseContextV2(f.use, f.sources, scopes);
    expect(result.plan.status).toBe("bound");
    expect(result.scopeRefinements).toContainEqual(
      expect.objectContaining({
        originalPointer: "/abilities/0",
        resolvedPointer: f.use.locator,
        definitionId: f.use.definitionId,
        scopeId: scopes[0].scopeId,
      }),
    );
    expect(bindRoleUseContext(f.use, f.sources).plan.status).toBe("unquantified");
  });
  it("does not guess a sibling instruction from a multi-effect ability", () => {
    const f = fixture(),
      prepared = f.input.basic.intrinsicCapabilities.cards.find(
        (card) => card.oracleId === f.use.oracleId,
      )!;
    const ability = prepared.profile.abilities[0];
    if (!("instructions" in ability)) throw Error("fixture instruction missing");
    Reflect.set(ability, "instructions", [
      ...ability.instructions,
      structuredClone(ability.instructions[0]),
    ]);
    prepared.profileHash = hash(prepared.profile);
    const ref = prepared.abilities[0];
    ref.definitionId = `intrinsic:${hash({ semanticKey: prepared.semanticKey, profileHash: prepared.profileHash, key: ref.key, pointer: ref.pointer })}`;
    f.use.definitionId = ref.definitionId;
    f.sources.initialPaths
      .flatMap((path) => path.evidence)
      .find((ref) => ref.oracleId === f.use.oracleId)!.definitionId = ref.definitionId;
    const result = bindRoleUseContextV2(f.use, f.sources, f.scopes());
    expect(result.plan.status).toBe("unquantified");
    expect(result.scopeRefinements).toEqual([]);
  });
  it("does not identify the card itself or another definition with the ability", () => {
    for (const patch of [
      { definitionId: null, pointer: "/card" },
      { definitionId: "foreign-definition", pointer: "/abilities/0" },
    ]) {
      const f = fixture(),
        ref = f.sources.initialPaths
          .flatMap((path) => path.evidence)
          .find((ref) => ref.oracleId === f.use.oracleId)!;
      Object.assign(ref, patch);
      expect(bindRoleUseContextV2(f.use, f.sources, f.scopes()).plan.status).toBe("unquantified");
    }
  });
  it("keeps revised-plan and conditional-mechanism obligations after pointer refinement", () => {
    const f = fixture();
    f.sources.finalPaths = f.sources.finalPaths.map((path) => ({ ...path, revisedByReview: true }));
    f.sources.relations.push({
      relationId: "synthetic-conditional",
      polarity: "synergy",
      reliabilityTier: "conditional",
      from: {
        oracleId: f.sources.commanderOracleIds[0],
        definitionId: "commander-ability",
        pointer: "/abilities/0",
      },
      to: { oracleId: f.use.oracleId, definitionId: f.use.definitionId, pointer: "/abilities/0" },
    });
    const result = bindRoleUseContextV2(f.use, f.sources, f.scopes());
    expect(result.plan.status).toBe("unquantified");
    expect(result.commander.status).toBe("unquantified");
    expect(result.commander.reasons).toContain("mechanism-conditions-not-resolved");
  });
  it("rejects a forged profile, definition binding or source fact before creating proofs", () => {
    for (const field of ["profile", "definition", "facts"] as const) {
      const f = fixture(),
        prepared = f.input.basic.intrinsicCapabilities.cards.find(
          (card) => card.oracleId === f.use.oracleId,
        )!;
      if (field === "profile") prepared.profileHash = hash("foreign-profile");
      else if (field === "definition") prepared.abilities[0].definitionId = "foreign-definition";
      else prepared.factsHash = hash("foreign-facts");
      expect(() => f.scopes()).toThrow(/profile|reference|facts|binding/i);
    }
  });
  it("does not refine competing role modes merely because they share an instruction", () => {
    const f = fixture();
    f.input.basic.roleEffectiveness.contributions.push({
      ...f.use,
      modeId: "synthetic-alternative",
    });
    const result = bindRoleUseContextV2(f.use, f.sources, f.scopes());
    expect(result.plan.status).toBe("unquantified");
  });
  it("binds scope witnesses to the current reviewed input in a separate evidence contract", () => {
    const f = fixture();
    f.input.advanced.initialPlan.paths = f.sources
      .initialPaths as typeof f.input.advanced.initialPlan.paths;
    f.input.reviewResult = validateOnlineReviewV2(
      f.input.basic,
      f.input.advanced,
      buildValidReviewPackage(f.input.basic, f.input.advanced),
    );
    f.input.finalLedger = buildFinalLedgerV2(f.input.advanced, f.input.reviewResult);
    const output = buildReviewedRoleContextEvidenceV2(f.input);
    expect(output.schemaVersion).toBe("ReviewedRoleContextEvidence@2");
    expect(output.uses.find((row) => row.channel === "sustained-ramp")!.plan.status).toBe("bound");
    f.input.finalLedger.finalPlan.paths[0].description += " stale";
    expect(() => buildReviewedRoleContextEvidenceV2(f.input)).toThrow(/ledger/i);
  });
  it("keeps a choice of mana color distinct from choosing between effect modes", () => {
    const base = fixture().input.basic;
    const source = {
      ...manaFixture.cases["Lotus Petal"],
      capabilityFeatures: { ...base.capabilityFeatures, roles: [], costReductions: [] },
      staticSearchPools: [],
    } as unknown as Parameters<typeof buildRoleEvidence>[0];
    const scopes = collectRoleAbilityScopes({
      ...base,
      ...source,
      roleEffectiveness: buildRoleEvidence(source),
    });
    expect(scopes.some((scope) => scope.eligibleForRefinement)).toBe(true);
  });
  it("retains actual competing ordinary and alternate payment modes as ambiguous", () => {
    const source = interactionFixture as unknown as Parameters<typeof buildRoleEvidence>[0];
    const fact = source.cardFacts.find((card) => card.name === "Cyclonic Rift")!;
    const roleEffectiveness = buildRoleEvidence(source);
    const usedDefinitions = new Set(
      roleEffectiveness.contributions
        .filter((use) => use.oracleId === fact.oracleId)
        .map((use) => use.definitionId),
    );
    const scopes = collectRoleAbilityScopes({
      ...fixture().input.basic,
      ...source,
      roleEffectiveness,
    }).filter(
      (scope) => scope.oracleId === fact.oracleId && usedDefinitions.has(scope.definitionId),
    );
    expect(scopes.length).toBeGreaterThan(0);
    expect(scopes.every((scope) => !scope.eligibleForRefinement)).toBe(true);
  });
});
