import { describe, expect, it } from "vitest";
import * as d14 from "../feasibility/d14-window-evaluation";
import fixture from "../__fixtures__/mana-source-fixture.json";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  createPinnedRulesReference,
  createWorkspaceArtifactReader,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
import { jointWindowEvaluationSchema } from "../feasibility/joint-window-contracts";

type Input = Parameters<typeof d14.evaluateD14Windows>[0];
const reader = createWorkspaceArtifactReader(process.cwd());
const reference = createPinnedRulesReference({
  reader,
  manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
}).reference;
function input(): Input {
  const selected = Object.values(fixture.cases).filter((value) =>
    ["Island", "Forest", "Birds of Paradise"].includes(value.cardFacts[0].name),
  );
  const facts = selected.flatMap((value) => value.cardFacts as unknown[]);
  return structuredClone({
    basic: {
      snapshot: { contentHash: hash("synthetic-population"), commanders: [], mainboard: [] },
      cardFacts: facts,
      intrinsicCapabilities: {
        cards: selected.flatMap((value) => value.intrinsicCapabilities.cards as unknown[]),
      },
    },
    ledger: {
      snapshotHash: hash("synthetic-population"),
      finalPlan: {
        paths: [
          {
            claimId: "plan-a",
            verdict: "accepted",
            commanderDependence: "independent",
            requiredZones: ["hand"],
            manaThreshold: 1,
            keySlotOracleIds: [fixture.cases["Birds of Paradise"].cardFacts[0].oracleId],
            linkedComboRouteIds: [],
            evidenceOracleIds: [fixture.cases["Birds of Paradise"].cardFacts[0].oracleId],
          },
        ],
      },
      comboStatuses: [],
    },
    reference,
    openingDraws: 0,
    turns: [1, 2, 3],
  }) as unknown as Input;
}

describe("D-14 source-bound window consumer", () => {
  it("keeps accepted component/budget access separate from unproved route execution", () => {
    expect(d14).toHaveProperty("evaluateD14Windows");
    const result = d14.evaluateD14Windows(input(), reader);
    expect(result.schemaVersion).toBe("JointFeasibilityReport@2");
    expect(result.nodeVersion).toBe("2.0.0");
    expect(result.scope).toBe("accepted-components-and-declared-budget");
    expect(result.routes[0].executionProbability).toBeNull();
    expect(result.routes[0].executionStatus).toBe("not-modeled");
    expect(result.routes[0].windows.map((point) => point.probability?.value)).toEqual([
      0,
      2 / 3,
      1,
    ]);
    expect(result.routes[0].windows[0].status).toBe("evaluated");
    expect(result.rules.sourceSha256).toBe(reference.sourceSha256);
    expect(result.actionCatalog.some((use) => use.selectedForExecution === true)).toBe(true);
    expect(result.calculationResults).toHaveLength(3);
    expect(result.calculationResults[1].result.objectiveProbability).toEqual(
      result.sharedTimeline[1].probability,
    );
  });
  it("does not invent MV-based budgets or treat unknown conditions as zero", () => {
    const request = input();
    request.ledger.finalPlan.paths[0].manaThreshold = null;
    const result = d14.evaluateD14Windows(request, reader);
    expect(
      result.routes[0].windows.every(
        (point) => point.status === "unquantified" && point.probability === null,
      ),
    ).toBe(true);
    expect(result.routes[0].reasonCodes).toContain("missing-declared-budget");
    expect(result.sharedTimeline.every((point) => point.probability === null)).toBe(true);
  });
  it("does not turn rejected or unresolved candidates into modeled mechanisms", () => {
    for (const verdict of ["rejected", "unresolved"] as const) {
      const request = input();
      request.ledger.finalPlan.paths[0].verdict = verdict;
      const result = d14.evaluateD14Windows(request, reader);
      expect(
        result.routes[0].windows.every(
          (point) => point.status === "not-accepted" && point.probability === null,
        ),
      ).toBe(true);
      expect(result.modeledEventIds).toEqual([]);
      expect(result.sharedTimeline.every((point) => point.status === "not-accepted")).toBe(true);
    }
  });
  it("uses each physical source once across required slots and shared payment", () => {
    const request = input();
    const oracle = request.ledger.finalPlan.paths[0].keySlotOracleIds[0];
    request.ledger.finalPlan.paths[0].keySlotOracleIds = [oracle, oracle];
    const result = d14.evaluateD14Windows(request, reader);
    expect(result.routes[0].windows.every((point) => point.probability?.value === 0)).toBe(true);
  });
  it("evaluates alternative accepted events under one common resource policy", () => {
    const request = input();
    request.turns = [2];
    const second = structuredClone(request.ledger.finalPlan.paths[0]);
    second.claimId = "plan-b";
    second.keySlotOracleIds = [
      request.basic.cardFacts.find((fact) => fact.name === "Forest")!.oracleId,
    ];
    request.ledger.finalPlan.paths.push(second);
    const result = d14.evaluateD14Windows(request, reader);
    expect(result.sharedTimeline[0].probability?.value).toBe(1);
    const sum = result.routes.reduce(
      (total, route) => total + route.windows[0].probability!.value,
      0,
    );
    expect(sum).toBeGreaterThanOrEqual(result.sharedTimeline[0].probability!.value);
    expect(
      result.routes.every(
        (route) => route.windows[0].graphHash === result.sharedTimeline[0].graphHash,
      ),
    ).toBe(true);
  });
  it("records excluded optional modes, while refusing active background effects it cannot express", () => {
    const request = input();
    const extra = structuredClone(fixture.cases["Mana Vault"]);
    request.basic.cardFacts.push(...(extra.cardFacts as unknown as typeof request.basic.cardFacts));
    request.basic.intrinsicCapabilities.cards.push(
      ...(extra.intrinsicCapabilities
        .cards as unknown as typeof request.basic.intrinsicCapabilities.cards),
    );
    const result = d14.evaluateD14Windows(request, reader);
    expect(
      result.actionCatalog.some(
        (use) => use.oracleId === extra.cardFacts[0].oracleId && use.status === "unsupported",
      ),
    ).toBe(true);
    expect(result.assumptions).toContain(
      "Unlisted or unsupported optional actions are not executed.",
    );
    const card = request.basic.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === extra.cardFacts[0].oracleId,
    )!;
    card.profileHash = hash("forged");
    expect(() => d14.evaluateD14Windows(request, reader)).toThrow(/binding/i);
    const background = input();
    const bird = background.basic.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === background.ledger.finalPlan.paths[0].keySlotOracleIds[0],
    )!;
    bird.profile.abilities[0].functionScope = { kind: "zones", zones: ["hand"] };
    bird.profileHash = hash(bird.profile);
    for (const binding of bird.abilities)
      binding.definitionId =
        "intrinsic:" +
        hash({
          semanticKey: bird.semanticKey,
          profileHash: bird.profileHash,
          key: binding.key,
          pointer: binding.pointer,
        });
    const blocked = d14.evaluateD14Windows(background, reader);
    expect(blocked.routes[0].reasonCodes).toContain("unmodeled-background-zone-effect");
    expect(blocked.routes[0].windows.every((point) => point.probability === null)).toBe(true);
  });
  it("binds snapshot and rules, preserves explicit zero and refuses failed graph capacity", () => {
    const request = input();
    request.ledger.snapshotHash = hash("different");
    expect(() => d14.evaluateD14Windows(request, reader)).toThrow(/snapshot/i);
    const zero = input();
    zero.ledger.finalPlan.paths[0].manaThreshold = 0;
    expect(d14.evaluateD14Windows(zero, reader).routes[0].declaredBudget).toBe(0);
    const tiny = input();
    tiny.budget = {
      maximumStates: 1,
      maximumEdges: 5,
      maximumCompilerOperations: 20,
      maximumArithmeticOperations: 20,
      maximumIntegerBits: 128,
    };
    expect(() => d14.evaluateD14Windows(tiny, reader)).toThrow(/budget/i);
    const badRules = input();
    badRules.reference.sourceSha256 = hash("tampered");
    expect(() => d14.evaluateD14Windows(badRules, reader)).toThrow();
  });
  it("does not use single-card scores to rank, select, or calculate access programs", () => {
    const a = input(),
      b = input();
    Object.assign(a.basic, { cardScores: { privateSyntheticScore: 1 } });
    Object.assign(b.basic, { cardScores: { privateSyntheticScore: 9 } });
    expect(d14.evaluateD14Windows(a, reader)).toEqual(d14.evaluateD14Windows(b, reader));
  });
  it("rejects a projected probability that disagrees with the retained calculation DTO", () => {
    const result = d14.evaluateD14Windows(input(), reader);
    result.routes[0].windows[0].probability = { numerator: "1", denominator: "1", value: 1 };
    expect(jointWindowEvaluationSchema.safeParse(result).success).toBe(false);
  });
});
