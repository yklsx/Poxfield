import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { describe, expect, it } from "vitest";
import * as source from "../access/source-bound-access";
import fixture from "../__fixtures__/equipment-source-fixture.json";
import {
  createWorkspaceArtifactReader,
  createPinnedRulesReference,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
import { evaluateSeededPolicy } from "../kernel/seeded-policy-evaluation";
import { solveSourceBoundDecision } from "@/lib/analysis-feasibility/finite-decision";
import * as readiness from "../feasibility/d14-readiness-evaluation";
import readinessFixture from "../__fixtures__/readiness-window-fixture.json";
import { d14SamplingSelectionSchema } from "../feasibility/d14-sampled-contracts";
import { createD14SampledReadinessNode } from "../feasibility/d14-window-node";
import { assertPlayerSafeProjection } from "../handoff";
import { validatePhysicalAccessState, executeBoundAccessSequence } from "../access/access-window";
type Basic = Parameters<typeof source.compileSourceBoundAccess>[0];
const raw = fixture as unknown as Basic;
const reader = createWorkspaceArtifactReader(process.cwd()),
  rules = {
    reader,
    reference: createPinnedRulesReference({
      reader,
      manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
    }).reference,
    sourcePolicy: "BoundManaSourcePolicy@3" as const,
  };
function model(equipment = "Lightning Greaves", byTurn = 2) {
  const selected = ["Forest", "Sol Ring", "Birds of Paradise", "Opt", equipment],
    cardFacts = structuredClone(raw.cardFacts.filter((f) => selected.includes(f.name)));
  cardFacts.find((f) => f.name === "Forest")!.quantity = 2;
  const basic = {
      cardFacts,
      intrinsicCapabilities: {
        cards: raw.intrinsicCapabilities.cards.filter((c) =>
          cardFacts.some((f) => f.oracleId === c.oracleId),
        ),
      },
      snapshot: { contentHash: "synthetic-equipment-source-not-real-deck" },
    },
    cards = cardFacts.flatMap((f) =>
      Array.from({ length: f.quantity }, (_, i) => ({
        physicalId: f.name === "Forest" ? "Forest:" + i : f.name,
        oracleId: f.oracleId,
      })),
    ),
    gear = basic.intrinsicCapabilities.cards.find(
      (c) => c.oracleId === cardFacts.find((f) => f.name === equipment)!.oracleId,
    )!,
    definitionId = gear.abilities.find(
      (b) => gear.profile.abilities[Number(b.pointer.split("/")[2])].kind === "static",
    )!.definitionId,
    hand = ["Forest:0", "Forest:1", "Sol Ring", equipment],
    library = ["Opt", "Birds of Paradise"];
  return {
    basic,
    input: {
      schemaVersion: "SourceBoundTurnAccessModel@23",
      state: {
        cards,
        hand,
        library,
        battlefield: [],
        graveyard: [],
        exile: [],
        command: [],
        knownPhysicalIds: [...hand, ...library],
        phase: "main",
        life: 40,
        mana: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
      },
      knownTopCount: 2,
      naturalDraws: 0,
      sources: [],
      manaSources: cards
        .filter((c) =>
          ["Forest:0", "Forest:1", "Sol Ring", "Birds of Paradise"].includes(c.physicalId),
        )
        .map((c) => ({ physicalId: c.physicalId, faceIndex: 0 })),
      permissionSources: [],
      tutorSources: [],
      permanentTutorSources: [],
      startingFrames: [],
      componentSources: [],
      componentModel: "source-bound-inactive-bodies@2",
      componentSupportModel: "source-bound-components-with-physical-support@1",
      recoveryModel: "physical-bound-restoration@1",
      sharedSupportModel: "physical-cost-objects@1",
      chanceEquivalence: "source-predicate-classes@1",
      permanentTutorPolicy: "BoundPermanentTutorPolicy@2",
      dynamicTutorPolicy: "BoundDynamicTutorExecutionPolicy@1",
      dynamicTutorSources: [],
      policyEvaluation: "sampled-chance-demand@1",
      ordinaryTutorPolicy: "BoundTutorStatePolicy@3",
      additionalTutorPolicy: "BoundAdditionalTutorPolicy@1",
      additionalTutorSources: [],
      selectionAccessPolicy: "BoundSelectionAccessPolicy@2",
      selectionSources: [],
      scheduledDrawPolicy: "BoundScheduledDrawPolicy@1",
      scheduledSources: [],
      attachmentDrawPolicy: "BoundAttachmentDrawPolicy@1",
      attachmentSources: [],
      equipmentProtectionPolicy: "BoundEquipmentProtectionPolicy@1",
      equipmentProtectionSources: [{ physicalId: equipment, definitionId }],
      events: [
        {
          eventId: "protected-startup",
          slots: [{ zone: "battlefield", physicalIds: ["Birds of Paradise"] }],
          manaCosts: ["{G}{G}{2}"],
        },
      ],
      objectiveEventIds: ["protected-startup"],
      supportScenarios: [
        {
          eventId: "protected-startup",
          sourcePhysicalId: equipment,
          definitionId,
          scenario: {
            kind: "protect",
            targetPhysicalId: "Birds of Paradise",
            threatRemoval: "exile",
            threatIsTargeted: true,
          },
        },
      ],
      turnWindow: { byTurn, drawRule: "multiplayer" },
      budget: {
        maximumStates: 10000,
        maximumEdges: 50000,
        maximumCompilerOperations: 1000000,
        maximumArithmeticOperations: 1000000,
        maximumIntegerBits: 4096,
      },
    },
  };
}
function factory(selected = model()) {
  expect(source).toHaveProperty("createSourceBoundTurnAccessEquipmentProtectionKernelFactory");
  return Reflect.get(source, "createSourceBoundTurnAccessEquipmentProtectionKernelFactory")(
    selected.basic,
    selected.input,
    rules,
  ) as ReturnType<typeof source.createSourceBoundTurnAccessAttachmentDrawKernelFactory>;
}
function estimate(selected = model()) {
  const create = factory(selected),
    k = create();
  return evaluateSeededPolicy(
    {
      schemaVersion: "SeededPolicyEvaluationInput@2",
      modelHash: k.modelHash,
      policyHash: k.policyHash,
      seed: "equipment-source-fixed-observation",
      sampleCount: 8,
      confidenceLevel: 0.95,
      intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
      routeIds: k.routeIds,
      objectiveRouteIds: k.objectiveRouteIds,
      budget: { maximumTransitions: 10000 },
    },
    create,
  );
}
describe("normal physical timeline for protection equipment", () => {
  it("deploys equipment before the threat and uses granted haste for a genuinely fresh mana creature", () => {
    expect(estimate(model("Lightning Greaves", 1)).objective.successes).toBe(0);
    expect(estimate(model("Lightning Greaves", 2)).objective.successes).toBe(8);
  });
  it("keeps actual transfer cost in the same startup budget", () => {
    expect(estimate(model("Swiftfoot Boots", 2)).objective.successes).toBe(0);
  });
  it("does not turn hexproof or shroud into protection from untargeted removal", () => {
    const selected = model();
    selected.input.supportScenarios[0].scenario.threatIsTargeted = false;
    expect(estimate(selected).objective.successes).toBe(0);
  });
  it("matches a small exact selected-policy graph without a free-equip cycle", () => {
    const create = factory(),
      k = create(),
      pending = [k.root],
      nodes = new Map<string, ReturnType<typeof k.getNode>>();
    for (let i = 0; i < pending.length; i++) {
      if (nodes.has(pending[i])) continue;
      const raw = k.getNode(pending[i]),
        node =
          raw.kind === "decision"
            ? {
                ...raw,
                actions: raw.actions.filter(
                  (a) => a.actionId === k.selectAction(raw.id, raw.actions),
                ),
              }
            : raw;
      nodes.set(node.id, node);
      pending.push(
        ...(node.kind === "chance"
          ? node.outcomes.map((o) => o.target)
          : node.kind === "decision"
            ? node.actions.map((a) => a.target)
            : []),
      );
    }
    const exact = solveSourceBoundDecision({
      schemaVersion: "FiniteObservedDecision@2",
      origin: "source-bound-compiler",
      semantics: "observed-state-chance-dag",
      root: k.root,
      routeIds: k.routeIds,
      objectiveRouteIds: k.objectiveRouteIds,
      nodes: [...nodes.values()],
      budget: {
        maximumStates: 10000,
        maximumEdges: 50000,
        maximumArithmeticOperations: 1000000,
        maximumIntegerBits: 4096,
      },
      compilerInputHash: k.modelHash,
      compilerVersion: "EquipmentProtectionExactReference@1",
      programHashes: k.programHashes,
    });
    expect(exact.objectiveProbability.value).toBe(1);
    expect(estimate().objective.successes).toBe(8);
  });
  it("rejects old source selection and forged or overlapping equipment bindings", () => {
    const selected = model();
    expect(() =>
      source.createSourceBoundTurnAccessAttachmentDrawKernelFactory(
        selected.basic,
        selected.input,
        rules,
      ),
    ).toThrow();
    const forged = structuredClone(selected);
    forged.input.equipmentProtectionSources[0].definitionId = "forged";
    expect(() => factory(forged)).toThrow();
    const duplicate = structuredClone(selected);
    duplicate.input.equipmentProtectionSources.push(duplicate.input.equipmentProtectionSources[0]);
    expect(() => factory(duplicate)).toThrow();
  });
  it("projects each supported equipment lifecycle into the explicit D14 source catalogue", () => {
    expect(readiness).toHaveProperty("prepareD14EquipmentProtectionReadiness");
    const f = structuredClone(readinessFixture),
      reserved = JSON.stringify([f.ledger, f.knownCombos]);
    for (const name of ["Lightning Greaves", "Swiftfoot Boots"]) {
      const fact = raw.cardFacts.find((f) => f.name === name)!;
      if (f.basic.cardFacts.some((f) => f.oracleId === fact.oracleId)) continue;
      const drop = f.basic.cardFacts.find(
        (c) => c.zone !== "command" && !reserved.includes(c.oracleId) && c.quantity === 1,
      )!;
      f.basic.cardFacts = f.basic.cardFacts.filter((c) => c.oracleId !== drop.oracleId);
      f.basic.intrinsicCapabilities.cards = f.basic.intrinsicCapabilities.cards.filter(
        (c) => c.oracleId !== drop.oracleId,
      );
      f.basic.cardFacts.push(structuredClone(fact) as never);
      f.basic.intrinsicCapabilities.cards.push(
        structuredClone(
          raw.intrinsicCapabilities.cards.find((c) => c.oracleId === fact.oracleId)!,
        ) as never,
      );
    }
    const setup = Reflect.get(readiness, "prepareD14EquipmentProtectionReadiness")(
      {
        basic: f.basic,
        ledger: f.ledger,
        reference: rules.reference,
        knownComboInput: {
          schemaVersion: "KnownComboWindowInput@1",
          snapshotHash: f.basic.snapshot.contentHash,
          cardFactsHash: hash(f.basic.cardFacts),
          sourceHandoffHash: f.sourceHandoffHash,
          evaluationMode: f.knownCombos.evaluationMode,
          retrieval: f.knownCombos.retrieval,
          routeGroups: f.knownCombos.routeGroups,
        },
        turns: [3],
        openingDraws: 7,
      } as unknown as readiness.D14ReadinessRequest,
      reader,
    );
    expect(setup.equipmentProtectionSources).toHaveLength(2);
    expect(
      setup.actionCatalog.filter(
        (r: { useId: string; selectedForExecution: boolean }) =>
          r.useId.startsWith("equipment-protection:") && r.selectedForExecution,
      ),
    ).toHaveLength(2);
    expect(
      setup.componentSources.some((r: { physicalId: string }) =>
        setup.equipmentProtectionSources.some(
          (e: { physicalId: string }) => e.physicalId === r.physicalId,
        ),
      ),
    ).toBe(false);
  });
  it("selects a distinct declaration and cache identity for the equipment D14 contract", () => {
    const selection = {
      schemaVersion: "D14SamplingSelection@17",
      dynamicTutorPolicy: "BoundDynamicTutorExecutionPolicy@1",
      dynamicTutorModel: "bound-X-sacrifice-entry@1",
      componentModel: "source-bound-inactive-bodies@2",
      tutorModel: "source-bound-permanent-and-spell@2",
      permanentTutorPolicy: "BoundPermanentTutorPolicy@2",
      startingFrameModel: "source-bound-starting-frame@2",
      method: "declared-policy-sampling",
      seed: "synthetic-equipment-node-contract",
      sampleCount: 8,
      confidenceLevel: 0.95,
      intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
      manaSourcePolicy: "BoundManaSourcePolicy@3",
      permissionModel: "source-bound-shared-turn@1",
      budget: { perWindowMaximumTransitions: 10000, perWindowMaximumCompilerOperations: 100000 },
      policyEvaluation: "sampled-chance-demand@1",
      ordinaryTutorPolicy: "BoundTutorStatePolicy@3",
      additionalTutorPolicy: "BoundAdditionalTutorPolicy@1",
      attachmentDrawPolicy: "BoundAttachmentDrawPolicy@1",
      scheduledDrawPolicy: "BoundScheduledDrawPolicy@1",
      selectionAccessPolicy: "BoundSelectionAccessPolicy@2",
      equipmentProtectionPolicy: "BoundEquipmentProtectionPolicy@1",
    };
    expect(d14SamplingSelectionSchema.safeParse(selection).success).toBe(true);
    const { equipmentProtectionPolicy: _, ...previous } = selection;
    expect(d14SamplingSelectionSchema.safeParse(previous).success).toBe(false);
    const current = createD14SampledReadinessNode({ ...rules, sampling: selection }),
      old = createD14SampledReadinessNode({
        ...rules,
        sampling: { ...previous, schemaVersion: "D14SamplingSelection@16" },
      });
    expect(current.manifest.version).toBe("2.64.0");
    expect(hash(current.manifest)).not.toBe(hash(old.manifest));
  });
  it("blocks equipment preparation history and binding metadata from every nested or serialized projection", () => {
    for (const key of [
      "protectionPreparationHistory",
      "equipmentProtectionPolicy",
      "equipmentCompanionSources",
      "equipmentProtectionBindingHash",
    ])
      for (const extra of [
        { nested: { [key]: "private" } },
        { text: JSON.stringify({ [key]: "private" }) },
      ])
        expect(() => assertPlayerSafeProjection(extra)).toThrow();
  });
  it("observes creature readiness while a paid filtering spell is still resolving without losing or reusing that spell", () => {
    const selected = model(),
      land = selected.basic.cardFacts.find((f) => f.name === "Forest")!;
    land.quantity = 3;
    selected.input.state.cards.push({ physicalId: "Forest:2", oracleId: land.oracleId });
    selected.input.state.hand.push("Birds of Paradise");
    selected.input.state.library = ["Forest:2", "Opt"];
    selected.input.state.knownPhysicalIds.push("Forest:2");
    selected.input.manaSources.push({ physicalId: "Forest:2", faceIndex: 0 });
    const card = selected.basic.intrinsicCapabilities.cards.find(
      (c) => c.oracleId === selected.basic.cardFacts.find((f) => f.name === "Opt")!.oracleId,
    )!;
    (selected.input.selectionSources as Array<{ physicalId: string; definitionId: string }>).push({
      physicalId: "Opt",
      definitionId: card.abilities[0].definitionId,
    });
    const before = hash(selected);
    expect(() => estimate(selected)).not.toThrow();
    expect(hash(selected)).toBe(before);
    const k = factory(selected)(),
      queue = [k.root],
      seen = new Set<string>();
    let found = false;
    for (let i = 0; i < queue.length && !found; i++) {
      if (seen.has(queue[i])) continue;
      seen.add(queue[i]);
      const node = k.getNode(queue[i]);
      if (node.kind === "decision") {
        const view = k.inspectDecision(node.id).observation as {
          selectionResolutions?: unknown[];
        } | null;
        if (view?.selectionResolutions?.length) found = true;
        queue.push(...node.actions.map((a) => a.target));
      } else if (node.kind === "chance") queue.push(...node.outcomes.map((o) => o.target));
    }
    expect(found).toBe(true);
  });
  it("allows explicit stack accounting only for validation and never as a held action resource", () => {
    const selected = model(),
      state = selected.input.state as Parameters<typeof validatePhysicalAccessState>[1];
    expect(() => validatePhysicalAccessState(selected.basic, state, ["Opt"])).toThrow();
    state.library = state.library.filter((id) => id !== "Opt");
    expect(() => validatePhysicalAccessState(selected.basic, state)).toThrow();
    expect(() => validatePhysicalAccessState(selected.basic, state, ["Opt"])).not.toThrow();
    expect(() => executeBoundAccessSequence(selected.basic, state, [])).toThrow();
  });
});
