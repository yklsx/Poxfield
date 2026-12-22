import { describe, it, expect } from "vitest";
import fixture from "../__fixtures__/tutor-use-fixture.json";
import { projectTutorUseFacts } from "../roles/tutor-use-facts";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { buildRoleEvidence } from "../roles/role-evidence";
import * as workflow from "../workflow-v2";
import basicFixture from "../__fixtures__/tutor-basic-fixture.json";
import { assertPlayerSafeProjection } from "../../03-review-and-evaluation/handoff";
import { alignModule3Inputs } from "../../03-review-and-evaluation/workflow-v2";
import * as reviewWorkflow from "../../03-review-and-evaluation/workflow-v2";
import { projectTutorAccessMode } from "../../03-review-and-evaluation/feasibility/joint-feasibility";
import { buildRoleUseCoverage } from "../../03-review-and-evaluation/kernel/calculation-coverage";
import { isNonrestrictingSearchQualifier } from "../roles/search-pool-interpretation";
import * as tutorWindow from "../../03-review-and-evaluation/access/access-window";
import * as dynamicTutor from "../../03-review-and-evaluation/access/dynamic-tutor";
import * as manaWindow from "../../03-review-and-evaluation/access/mana-window";
import {
  createPinnedRulesReference,
  createWorkspaceArtifactReader,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
import * as sourceAccess from "../../03-review-and-evaluation/access/source-bound-access";
import {
  d14SamplingSelectionSchema,
  d14SupportSelectionSchema,
} from "../../03-review-and-evaluation/feasibility/d14-sampled-contracts";
import fs from "node:fs";
import manaFixture from "../../03-review-and-evaluation/__fixtures__/mana-source-fixture.json";
import * as readinessEvaluation from "../../03-review-and-evaluation/feasibility/d14-readiness-evaluation";
import {
  calculatePolicySamplingInterval,
  evaluateSeededPolicy,
} from "../../03-review-and-evaluation/kernel/seeded-policy-evaluation";
const input = fixture.input as unknown as Parameters<typeof projectTutorUseFacts>[0];
function mode(name: string, source = input) {
  const id = source.cardFacts.find((f) => f.name === name)!.oracleId,
    result = projectTutorUseFacts(source).find((m) => m.oracleId === id);
  expect(result).toBeDefined();
  return result!;
}
function dynamicFixture(sourceName: string, battlefield: string[] = [], graveyard: string[] = []) {
  const all = basicFixture.basic as any,
    names = [
      "Birthing Pod",
      "Chord of Calling",
      "Finale of Devastation",
      "Llanowar Elves",
      "Spellskite",
      "Eternal Witness",
      "Trinket Mage",
      "Sol Ring",
    ],
    facts = all.cardFacts.filter((f: any) => names.includes(f.name)),
    basic = {
      cardFacts: facts,
      intrinsicCapabilities: {
        cards: all.intrinsicCapabilities.cards.filter((c: any) =>
          facts.some((f: any) => f.oracleId === c.oracleId),
        ),
      },
    },
    physical = (name: string) => "dynamic-" + names.indexOf(name),
    source = facts.find((f: any) => f.name === sourceName),
    profile = basic.intrinsicCapabilities.cards.find((c: any) => c.oracleId === source.oracleId),
    binding = profile.abilities.find((b: any) =>
      profile.profile.abilities[Number(b.pointer.split("/")[2])].instructions.some(
        (i: any) => i.operation === "search",
      ),
    ),
    cards = names.map((name) => ({
      physicalId: physical(name),
      oracleId: facts.find((f: any) => f.name === name).oracleId,
    })),
    field = battlefield.map(physical),
    yard = graveyard.map(physical),
    hand =
      field.includes(physical(sourceName)) || yard.includes(physical(sourceName))
        ? []
        : [physical(sourceName)],
    state: any = {
      cards,
      hand,
      library: cards
        .map((c) => c.physicalId)
        .filter((id) => ![...field, ...yard, ...hand].includes(id)),
      battlefield: field,
      graveyard: yard,
      exile: [],
      command: [],
      knownPhysicalIds: [...field, ...yard, ...hand],
      phase: "main",
      life: 40,
      mana: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
      turn: 3,
      landsPlayedThisTurn: 0,
      drawRule: "multiplayer",
      permanents: Object.fromEntries(
        field.map((id) => [
          id,
          { faceIndex: 0, enteredTurn: 1, controllerSinceTurn: 1, tapped: false },
        ]),
      ),
    };
  return {
    basic,
    state,
    physical,
    ref: { oracleId: source.oracleId, definitionId: binding.definitionId },
    action: {
      kind: sourceName === "Birthing Pod" ? "activate" : "cast",
      physicalId: physical(sourceName),
      definitionId: binding.definitionId,
    },
  };
}
function demandFixture() {
  type Basis = Parameters<
    typeof sourceAccess.createSourceBoundTurnAccessRankedDynamicTutorKernelFactory
  >[0];
  const values = Object.values(manaFixture.cases).filter((v) =>
      ["Island", "Forest", "Birds of Paradise"].includes(v.cardFacts[0].name),
    ) as unknown as Array<{
      cardFacts: Basis["cardFacts"];
      intrinsicCapabilities: Basis["intrinsicCapabilities"];
    }>,
    facts = values.flatMap((v) => v.cardFacts),
    basic = {
      cardFacts: facts,
      intrinsicCapabilities: { cards: values.flatMap((v) => v.intrinsicCapabilities.cards) },
      snapshot: { contentHash: hash(facts) },
    },
    cards = facts.map((f) => ({ physicalId: "demand:" + f.oracleId, oracleId: f.oracleId })),
    target = cards.find(
      (c) => c.oracleId === facts.find((f) => f.name === "Birds of Paradise")!.oracleId,
    )!.physicalId;
  const input = {
      schemaVersion: "SourceBoundTurnAccessModel@17",
      policyEvaluation: "sampled-chance-demand@1",
      permanentTutorPolicy: "BoundPermanentTutorPolicy@2",
      dynamicTutorPolicy: "BoundDynamicTutorExecutionPolicy@1",
      dynamicTutorSources: [],
      knownTopCount: 0,
      naturalDraws: 0,
      state: {
        cards,
        hand: [],
        library: cards.map((c) => c.physicalId),
        battlefield: [],
        graveyard: [],
        exile: [],
        command: [],
        knownPhysicalIds: [],
        phase: "main",
        life: 40,
        mana: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
      },
      sources: [],
      manaSources: cards.map((c) => ({ physicalId: c.physicalId, faceIndex: 0 })),
      permissionSources: [],
      tutorSources: [],
      permanentTutorSources: [],
      componentSources: [],
      componentModel: "source-bound-inactive-bodies@2",
      componentSupportModel: "source-bound-components-with-physical-support@1",
      recoveryModel: "physical-bound-restoration@1",
      sharedSupportModel: "physical-cost-objects@1",
      chanceEquivalence: "oracle-classes@1",
      startingFrames: [],
      supportScenarios: [],
      turnWindow: { byTurn: 2, drawRule: "multiplayer" },
      events: [
        {
          eventId: "arrive-and-pay",
          manaCosts: ["{G}"],
          slots: [{ zone: "hand", physicalIds: [target] }],
        },
      ],
      objectiveEventIds: ["arrive-and-pay"],
      budget: {
        maximumStates: 10000,
        maximumEdges: 50000,
        maximumCompilerOperations: 1000000,
        maximumArithmeticOperations: 1000000,
        maximumIntegerBits: 4096,
      },
    },
    reader = createWorkspaceArtifactReader(process.cwd()),
    reference = createPinnedRulesReference({
      reader,
      manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
    }).reference;
  return {
    basic,
    input,
    rules: { reader, reference, sourcePolicy: "BoundManaSourcePolicy@3" as const },
  };
}
async function additionalFixture() {
  const path = "../../03-review-and-evaluation/access/additional-cost-tutor",
    module = await import(path),
    all = structuredClone(basicFixture.basic) as any,
    names = ["Diabolic Intent", "Llanowar Elves", "Spellskite", "Sol Ring"],
    facts = all.cardFacts.filter((f: any) => names.includes(f.name)),
    basic = {
      cardFacts: facts,
      intrinsicCapabilities: {
        cards: all.intrinsicCapabilities.cards.filter((c: any) =>
          facts.some((f: any) => f.oracleId === c.oracleId),
        ),
      },
    },
    physical = (name: string) => "additional:" + names.indexOf(name),
    source = facts.find((f: any) => f.name === "Diabolic Intent"),
    profile = basic.intrinsicCapabilities.cards.find((c: any) => c.oracleId === source.oracleId),
    definitionId = profile.abilities.find(
      (b: any) => profile.profile.abilities[Number(b.pointer.split("/")[2])].kind === "spell",
    ).definitionId,
    cards = facts.map((f: any) => ({ physicalId: physical(f.name), oracleId: f.oracleId })),
    sid = physical("Diabolic Intent"),
    fodder = physical("Llanowar Elves"),
    target = physical("Sol Ring"),
    state: any = {
      cards,
      hand: [sid],
      library: [target, physical("Spellskite")],
      battlefield: [fodder],
      graveyard: [],
      exile: [],
      command: [],
      knownPhysicalIds: [sid, fodder],
      phase: "main" as const,
      life: 40,
      mana: { W: 0, U: 0, B: 1, R: 0, G: 0, C: 1 },
      turn: 3,
      landsPlayedThisTurn: 0,
      drawRule: "multiplayer" as const,
      permanents: {
        [fodder]: { faceIndex: 0, enteredTurn: 3, controllerSinceTurn: 3, tapped: true },
      },
    },
    reader = createWorkspaceArtifactReader(process.cwd()),
    reference = createPinnedRulesReference({
      reader,
      manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
    }).reference,
    options = { reader, reference, sourcePolicy: "BoundManaSourcePolicy@3" as const },
    ref = { physicalId: sid, definitionId };
  return {
    module,
    basic,
    physical,
    source,
    definitionId,
    sid,
    fodder,
    target,
    state,
    options,
    ref,
  };
}

describe("source-bound tutor use facts without score policy changes", () => {
  it("binds the additional support declaration to the same physical lifecycle policy as its observed kernel", () => {
    const declaration = readinessEvaluation.D14_ADDITIONAL_SUPPORT_POLICY,
      kernel = sourceAccess.SOURCE_ADDITIONAL_TUTOR_OBSERVED_POLICY;
    expect(hash(declaration.physicalSupport)).toBe(hash(kernel.physicalSupport));
    expect(hash(declaration.physicalRecovery)).toBe(hash(kernel.physicalRecovery));
  });
  it("keeps an impossible shared-physical-body event at zero without letting it displace a reachable tutor objective", () => {
    const p = JSON.parse(
        fs.readFileSync(
          ".runtime/analysis-v2/role-effectiveness-20261213/additional-tutor-window/formal-access-funded-proof.json",
          "utf8",
        ),
      ),
      rules = JSON.parse(
        fs.readFileSync(
          ".runtime/analysis-v2/role-effectiveness-20261213/additional-tutor-window/trace-current.json",
          "utf8",
        ),
      ).rules,
      basic = p.basic,
      reader = createWorkspaceArtifactReader(process.cwd()),
      setup: any = {
        basic,
        cards: p.input.state.cards,
        facts: new Map(basic.cardFacts.map((f: any) => [f.oracleId, f])),
        events: p.input.events,
        rules,
        openingDraws: 7,
        permissionSources: [],
        manaSources: p.input.manaSources,
        sources: [],
        tutorSources: [],
        permanentTutorSources: [],
        startingFrames: [],
        componentSources: [],
        dynamicTutorSources: [],
        additionalTutorSources: p.input.additionalTutorSources,
      },
      selection = d14SamplingSelectionSchema.parse(p.selection),
      { create, initial } = readinessEvaluation.createD14SampledWindowFactory(
        setup,
        { basic, budget: p.input.budget } as any,
        reader,
        selection,
        2,
      );
    let selectedExtra = 0,
      trials = 0;
    const estimate = evaluateSeededPolicy(
      {
        schemaVersion: "SeededPolicyEvaluationInput@2",
        modelHash: initial.modelHash,
        policyHash: initial.policyHash,
        seed: selection.seed,
        sampleCount: selection.sampleCount,
        confidenceLevel: selection.confidenceLevel,
        intervalMethod: selection.intervalMethod,
        routeIds: p.input.events.map((e: any) => e.eventId),
        objectiveRouteIds: p.input.objectiveEventIds,
        budget: { maximumTransitions: selection.budget.perWindowMaximumTransitions },
      },
      () => {
        const k = trials++ ? create() : initial;
        return {
          ...k,
          selectAction: (id: string, actions: any) => {
            const selected = k.selectAction(id, actions);
            if (!("inspectDecision" in k) || typeof k.inspectDecision !== "function")
              throw Error("Selected source model lacks its decision witness");
            if (
              k.inspectDecision(id).actions.find((a: any) => a.actionId === selected)?.detail
                ?.kind === "additional-tutor-search"
            )
              selectedExtra++;
            return selected;
          },
        };
      },
    );
    expect(selectedExtra).toBeGreaterThan(0);
    expect(estimate.routes.find((r) => r.routeId === "double-use")?.successes).toBe(0);
  });
  it("requires an explicit normal workflow consumer and keeps additional tutor metadata private", () => {
    expect(reviewWorkflow).toHaveProperty("runReviewEvaluationWorkflowV32");
    for (const key of [
      "additionalTutorWindows",
      "additionalTutorSources",
      "additionalTutorPolicy",
      "ordinaryTutorPolicy",
      "additionalTutorSource",
      "physicalSlotBounds",
      "paymentProgress",
    ])
      expect(() => assertPlayerSafeProjection({ nested: { [key]: "internal" } })).toThrow();
  });
  it("selects additional casting tutors and ordinary source qualifiers through explicit D14 contracts", async () => {
    expect(readinessEvaluation).toHaveProperty("prepareD14AdditionalTutorReadiness");
    const prior = JSON.parse(
        fs.readFileSync(
          ".runtime/analysis-v2/role-effectiveness-20261213/sampled-successor-demand/primary-v31-final.json",
          "utf8",
        ),
      ),
      selection = {
        ...prior.input.sampledWindows.selection,
        schemaVersion: "D14SamplingSelection@12",
        ordinaryTutorPolicy: "BoundTutorStatePolicy@3",
        additionalTutorPolicy: "BoundAdditionalTutorPolicy@1",
      };
    expect(d14SamplingSelectionSchema.safeParse(selection).success).toBe(true);
    const packet = JSON.parse(
        fs.readFileSync(
          ".runtime/analysis-v2/role-effectiveness-20261213/real-deterministic-closure/CEDH04-current-input.json",
          "utf8",
        ),
      ),
      reader = createWorkspaceArtifactReader(process.cwd()),
      setup = (readinessEvaluation as any).prepareD14AdditionalTutorReadiness(
        packet.request,
        reader,
      );
    expect(setup.additionalTutorSources.length).toBeGreaterThan(0);
    const path = "../../03-review-and-evaluation/feasibility/d14-window-node",
      nodes = await import(path);
    expect(
      nodes.createD14SampledReadinessNode({
        reader,
        reference: packet.request.reference,
        sampling: selection,
      }).manifest,
    ).toMatchObject({ version: "2.46.0", outputSchema: "JointFeasibilityReport@15" });
    const support = {
      ...prior.supportWindows,
      schemaVersion: "D14SupportSelection@13",
      sampling: selection,
    };
    expect(d14SupportSelectionSchema.safeParse(support).success).toBe(true);
    expect(
      nodes.createD14SupportReadinessNode({
        reader,
        reference: packet.request.reference,
        sampling: selection,
        recoveryModel: support.recoveryModel,
        sharedSupportModel: support.sharedSupportModel,
        componentSupportModel: support.componentSupportModel,
        supportScenarios: support.supportScenarios,
        turns: support.turns,
      }).manifest,
    ).toMatchObject({ version: "2.47.0", outputSchema: "ConditionalSupportReadiness@13" });
  });
  it("executes additional tutor payment inside one observed turn kernel without reusing its sacrificed body", async () => {
    expect(sourceAccess).toHaveProperty("createSourceBoundTurnAccessAdditionalTutorKernelFactory");
    const f = await additionalFixture(),
      names = [
        "Diabolic Intent",
        "Llanowar Elves",
        "Sol Ring",
        "Spellskite",
        "Forest",
        "Swamp",
        "Demonic Tutor",
        "Grim Tutor",
        "Vampiric Tutor",
      ],
      all = structuredClone(basicFixture.basic) as any,
      facts = all.cardFacts.filter((c: any) => names.includes(c.name)),
      basic = {
        cardFacts: facts,
        intrinsicCapabilities: {
          cards: all.intrinsicCapabilities.cards.filter((c: any) =>
            facts.some((f: any) => f.oracleId === c.oracleId),
          ),
        },
        snapshot: { contentHash: hash(facts) },
      },
      physical = (name: string) => "window-extra:" + names.indexOf(name),
      cards = facts.map((c: any) => ({ physicalId: physical(c.name), oracleId: c.oracleId })),
      hand = ["Diabolic Intent", "Llanowar Elves", "Sol Ring", "Forest", "Swamp"].map(physical),
      library = ["Demonic Tutor", "Grim Tutor", "Vampiric Tutor", "Spellskite"].map(physical),
      target = physical("Spellskite"),
      fodder = physical("Llanowar Elves"),
      sid = physical("Diabolic Intent"),
      base = demandFixture().input,
      input = {
        ...base,
        schemaVersion: "SourceBoundTurnAccessModel@18",
        additionalTutorPolicy: "BoundAdditionalTutorPolicy@1",
        ordinaryTutorPolicy: "BoundTutorStatePolicy@3",
        additionalTutorSources: [{ physicalId: sid, definitionId: f.definitionId }],
        knownTopCount: library.length,
        naturalDraws: 0,
        state: {
          cards,
          hand,
          library,
          battlefield: [],
          graveyard: [],
          exile: [],
          command: [],
          knownPhysicalIds: hand,
          phase: "main",
          life: 40,
          mana: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
        },
        sources: [],
        manaSources: ["Llanowar Elves", "Sol Ring", "Forest", "Swamp"].map((name) => ({
          physicalId: physical(name),
          faceIndex: 0,
        })),
        turnWindow: { byTurn: 2, drawRule: "multiplayer" },
        events: [
          {
            eventId: "paid-search",
            manaCosts: ["{0}"],
            slots: [
              { zone: "hand", physicalIds: [target] },
              { zone: "graveyard", physicalIds: [fodder] },
              { zone: "graveyard", physicalIds: [sid] },
            ],
          },
          {
            eventId: "double-use",
            manaCosts: ["{0}"],
            slots: [
              { zone: "hand", physicalIds: [target] },
              { zone: "graveyard", physicalIds: [fodder] },
              { zone: "battlefield", physicalIds: [fodder] },
            ],
          },
        ],
        objectiveEventIds: ["paid-search", "double-use"],
      },
      kernel = (sourceAccess as any).createSourceBoundTurnAccessAdditionalTutorKernelFactory(
        basic,
        input,
        f.options,
      )();
    let id = kernel.root,
      paid = 0,
      done = false;
    for (let step = 0; step < 150; step++) {
      const n = kernel.getNode(id);
      if (n.kind === "terminal") {
        expect(n.achievedRouteIds).toContain("paid-search");
        expect(n.achievedRouteIds).not.toContain("double-use");
        done = true;
        break;
      }
      if (n.kind === "chance") {
        expect(n.outcomes).toHaveLength(1);
        id = n.outcomes[0].target;
        continue;
      }
      const selected = kernel.selectAction(id, n.actions),
        w = kernel.inspectDecision(id).actions.find((a: any) => a.actionId === selected);
      if (w.detail.kind === "additional-tutor-search") {
        paid++;
        expect(w.detail.sacrificePhysicalId).toBe(fodder);
      }
      id = n.actions.find((a: any) => a.actionId === selected).target;
    }
    expect(done).toBe(true);
    expect(paid).toBe(1);
    expect(() =>
      sourceAccess.createSourceBoundTurnAccessDemandedDynamicTutorKernelFactory(
        basic as any,
        input,
        f.options,
      ),
    ).toThrow();
  });
  it("retains an explicit commander destination and permits a tapped newly controlled creature sacrifice", async () => {
    const f = await additionalFixture();
    f.basic.cardFacts.find((c: any) => c.name === "Llanowar Elves").zone = "command";
    const executor = f.module.createBoundAdditionalCostTutorExecutor(
        f.basic,
        [{ oracleId: f.source.oracleId, definitionId: f.definitionId }],
        f.options,
      ),
      choice = { sacrificePhysicalId: f.fodder, targetPhysicalId: f.target };
    expect(executor.execute(f.state, f.ref, choice).unsupported).toBe(true);
    for (const sacrificeDestination of ["graveyard", "command"]) {
      const r = executor.execute(f.state, f.ref, { ...choice, sacrificeDestination });
      expect(r.unsupported).toBe(false);
      expect(r.transitions).toHaveLength(1);
      expect(r.transitions[0].state[sacrificeDestination]).toContain(f.fodder);
      expect(r.transitions[0].state.battlefield).not.toContain(f.fodder);
    }
  });
  it("can pay and fail to find in an empty library without inventing a replacement hand card", async () => {
    const f = await additionalFixture(),
      executor = f.module.createBoundAdditionalCostTutorExecutor(
        f.basic,
        [{ oracleId: f.source.oracleId, definitionId: f.definitionId }],
        f.options,
      ),
      initial = structuredClone(f.state);
    initial.graveyard = [...initial.library];
    initial.library = [];
    const r = executor.execute(initial, f.ref, {
      sacrificePhysicalId: f.fodder,
      targetPhysicalId: null,
    });
    expect(r.transitions).toHaveLength(1);
    expect(r.transitions[0].state.hand).toEqual([]);
    expect(r.transitions[0].state.graveyard).toContain(f.fodder);
    expect(r.transitions[0].state.graveyard).toContain(f.sid);
  });
  it("keeps fixed tutor life loss in the paid physical state and preserves ordinary tutor output identity", () => {
    const all = basicFixture.basic as any,
      names = ["Grim Tutor", "Sol Ring"],
      facts = all.cardFacts.filter((f: any) => names.includes(f.name)),
      basic = {
        cardFacts: facts,
        intrinsicCapabilities: {
          cards: all.intrinsicCapabilities.cards.filter((c: any) =>
            facts.some((f: any) => f.oracleId === c.oracleId),
          ),
        },
      },
      source = facts.find((f: any) => f.name === "Grim Tutor"),
      card = basic.intrinsicCapabilities.cards.find((c: any) => c.oracleId === source.oracleId),
      ref = { physicalId: "life-source", definitionId: card.abilities[0].definitionId },
      state = {
        cards: [
          { physicalId: ref.physicalId, oracleId: source.oracleId },
          {
            physicalId: "life-target",
            oracleId: facts.find((f: any) => f.name === "Sol Ring").oracleId,
          },
        ],
        hand: [ref.physicalId],
        library: ["life-target"],
        battlefield: [],
        graveyard: [],
        exile: [],
        command: [],
        knownPhysicalIds: [ref.physicalId],
        phase: "main" as const,
        life: 4,
        mana: { W: 0, U: 0, B: 2, R: 0, G: 0, C: 1 },
      };
    expect(tutorWindow).toHaveProperty("executeBoundTutorUseV3");
    expect(tutorWindow.executeBoundTutorUseV2(basic, state, ref, "life-target").unsupported).toBe(
      true,
    );
    const result = (tutorWindow as any).executeBoundTutorUseV3(basic, state, ref, "life-target");
    expect(result.schemaVersion).toBe("BoundTutorResolution@3");
    expect(result.unsupported, result.reason ?? undefined).toBe(false);
    expect(result.transitions[0].state.life).toBe(1);
    expect(
      (tutorWindow as any).executeBoundTutorUseV3(basic, { ...state, life: 3 }, ref, "life-target")
        .transitions,
    ).toEqual([]);
  });
  it("does not erase a real additional target restriction when interpreting a tutor description", () => {
    const all = structuredClone(basicFixture.basic) as any,
      fact = all.cardFacts.find((f: any) => f.name === "Grim Tutor"),
      card = all.intrinsicCapabilities.cards.find((c: any) => c.oracleId === fact.oracleId),
      ability = card.profile.abilities[0];
    ability.queries.find((q: any) => q.kind === "objects").qualifier =
      "a card with mana value 1 or less";
    card.profileHash = hash(card.profile);
    for (const b of card.abilities)
      b.definitionId =
        "intrinsic:" +
        hash({
          semanticKey: card.semanticKey,
          profileHash: card.profileHash,
          key: b.key,
          pointer: b.pointer,
        });
    expect(
      tutorWindow.compileBoundTutorProgramV3(all, {
        oracleId: fact.oracleId,
        definitionId: card.abilities[0].definitionId,
      }).supported,
    ).toBe(false);
  });
  it("blocks additional tutor program, policy and resolution identities from nested player content", () => {
    for (const text of [
      "BoundAdditionalTutorProgram@1",
      "BoundAdditionalTutorPolicy@1",
      "BoundAdditionalTutorResolution@1",
    ])
      expect(() => assertPlayerSafeProjection({ nested: { text } })).toThrow();
  });
  it("pays a source-bound additional casting sacrifice before searching without reusing the physical creature", async () => {
    const {
      module,
      basic,
      physical,
      source,
      definitionId,
      sid,
      fodder,
      target,
      state,
      options,
      ref,
    } = await additionalFixture();
    expect(
      tutorWindow.compileBoundTutorProgramV2(basic, { oracleId: source.oracleId, definitionId })
        .supported,
    ).toBe(false);
    const compiled = module.compileBoundAdditionalCostTutorProgram(basic, {
      oracleId: source.oracleId,
      definitionId,
    });
    expect(compiled.supported).toBe(true);
    expect(compiled.program.additionalCost.kind).toBe("sacrifice-controlled-creature");
    expect(compiled.program.evidenceIds).toHaveLength(2);
    const before = hash(state),
      executor = module.createBoundAdditionalCostTutorExecutor(
        basic,
        [{ oracleId: source.oracleId, definitionId }],
        options,
      ),
      result = executor.execute(state, ref, {
        sacrificePhysicalId: fodder,
        targetPhysicalId: target,
      });
    expect(result.unsupported).toBe(false);
    expect(result.transitions).toHaveLength(1);
    const next = result.transitions[0].state;
    expect(next.hand).toEqual([target]);
    expect(next.graveyard).toEqual([fodder, sid]);
    expect(next.battlefield).toEqual([]);
    expect(next.permanents).toEqual({});
    expect(next.mana).toEqual({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
    expect(result.transitions[0].knownTopCount).toBe(0);
    expect(
      executor.execute(next, ref, {
        sacrificePhysicalId: fodder,
        targetPhysicalId: physical("Spellskite"),
      }).transitions,
    ).toEqual([]);
    expect(hash(state)).toBe(before);
    const insufficient = structuredClone(state);
    insufficient.mana.C = 0;
    expect(
      executor.execute(insufficient, ref, { sacrificePhysicalId: fodder, targetPhysicalId: target })
        .transitions,
    ).toEqual([]);
    expect(
      executor.execute(state, ref, { sacrificePhysicalId: target, targetPhysicalId: target })
        .transitions,
    ).toEqual([]);
    expect(
      executor.execute(state, ref, { sacrificePhysicalId: fodder, targetPhysicalId: null })
        .transitions,
    ).toEqual([]);
    expect(
      executor.execute({ ...state, phase: "response" }, ref, {
        sacrificePhysicalId: fodder,
        targetPhysicalId: target,
      }).transitions,
    ).toEqual([]);
    const renamed = structuredClone(basic);
    renamed.cardFacts.forEach((f: any) => (f.name = "Different printed name"));
    expect(
      module.compileBoundAdditionalCostTutorProgram(renamed, {
        oracleId: source.oracleId,
        definitionId,
      }).supported,
    ).toBe(true);
    const detached = structuredClone(basic);
    detached.intrinsicCapabilities.cards.find(
      (c: any) => c.oracleId === source.oracleId,
    ).profileHash = hash("detached");
    expect(() =>
      module.compileBoundAdditionalCostTutorProgram(detached, {
        oracleId: source.oracleId,
        definitionId,
      }),
    ).toThrow();
  });
  it("compresses only supported source predicates when no dynamic tutor can observe additional identity", () => {
    const f = demandFixture(),
      extras = Object.values(manaFixture.cases).filter((v) =>
        ["Sol Ring", "Arcane Signet"].includes(v.cardFacts[0].name),
      ) as unknown as Array<{
        cardFacts: typeof f.basic.cardFacts;
        intrinsicCapabilities: typeof f.basic.intrinsicCapabilities;
      }>;
    for (const value of extras) {
      f.basic.cardFacts.push(...value.cardFacts);
      f.basic.intrinsicCapabilities.cards.push(...value.intrinsicCapabilities.cards);
      for (const fact of value.cardFacts) {
        const card = { physicalId: "unused:" + fact.oracleId, oracleId: fact.oracleId };
        f.input.state.cards.push(card);
        f.input.state.library.push(card.physicalId);
      }
    }
    f.basic.snapshot.contentHash = hash(f.basic.cardFacts);
    const make = (sourceAccess as any).createSourceBoundTurnAccessDemandedDynamicTutorKernelFactory,
      a = make(f.basic, f.input, f.rules)(),
      b = make(f.basic, { ...f.input, chanceEquivalence: "source-predicate-classes@1" }, f.rules)(),
      rootA = a.getNode(a.root),
      rootB = b.getNode(b.root);
    expect(rootA.outcomes).toHaveLength(5);
    expect(rootB.outcomes).toHaveLength(4);
    expect(rootB.outcomes.reduce((n: number, o: any) => n + o.weight, 0)).toBe(5);
    const probability = (kernel: any) => {
      const cache = new Map<string, number>();
      function visit(id: string): number {
        if (cache.has(id)) return cache.get(id)!;
        const n = kernel.getNode(id);
        const p =
          n.kind === "terminal"
            ? Number(n.achievedRouteIds.includes("arrive-and-pay"))
            : n.kind === "decision"
              ? visit(
                  n.actions.find((o: any) => o.actionId === kernel.selectAction(id, n.actions))
                    .target,
                )
              : n.outcomes.reduce((s: number, o: any) => s + o.weight * visit(o.target), 0) /
                n.outcomes.reduce((s: number, o: any) => s + o.weight, 0);
        cache.set(id, p);
        return p;
      }
      return visit(kernel.root);
    };
    expect(probability(a)).toBeCloseTo(0.1, 12);
    expect(probability(b)).toBeCloseTo(0.1, 12);
    const proof = JSON.parse(
      fs.readFileSync(
        ".runtime/analysis-v2/role-effectiveness-20261212/dynamic-tutor-consumption/kernel-proof-current.json",
        "utf8",
      ),
    );
    expect(() =>
      make(
        proof.basic,
        {
          ...proof.input,
          schemaVersion: "SourceBoundTurnAccessModel@17",
          policyEvaluation: "sampled-chance-demand@1",
          chanceEquivalence: "source-predicate-classes@1",
        },
        f.rules,
      ),
    ).toThrow(/dynamic.*oracle|oracle.*dynamic/i);
  });
  it("plans a fixed sampling budget before outcomes and rejects a precision target that exceeds capacity", () => {
    expect(readinessEvaluation).toHaveProperty("planPolicySamplingBudget");
    const plan = (readinessEvaluation as any).planPolicySamplingBudget({
      confidenceLevel: 0.9,
      maximumSamplingError: 0.25,
      maximumEventFamilies: 1,
      trialBlockSize: 16,
      maximumSamples: 64,
    });
    expect(plan.sampleCount).toBe(32);
    for (let successes = 0; successes <= plan.sampleCount; successes++)
      expect(
        calculatePolicySamplingInterval({
          successes,
          sampleCount: plan.sampleCount,
          confidenceLevel: 0.9,
          intervalCount: 2,
          intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
        }).maximumError,
      ).toBeLessThanOrEqual(0.25);
    expect(() =>
      (readinessEvaluation as any).planPolicySamplingBudget({ ...plan.input, maximumSamples: 16 }),
    ).toThrow(/precision.*capacity|capacity.*precision/i);
    const bad = { ...plan, sampleCount: 16 };
    expect(() => (readinessEvaluation as any).verifyPolicySamplingBudgetPlan(bad)).toThrow();
  });
  it("binds a predeclared sampling plan to its selection and blocks internal budget metadata", () => {
    const plan = (readinessEvaluation as any).planPolicySamplingBudget({
        confidenceLevel: 0.9,
        maximumSamplingError: 0.25,
        maximumEventFamilies: 1,
        trialBlockSize: 16,
        maximumSamples: 64,
      }),
      source = JSON.parse(
        fs.readFileSync(
          ".runtime/analysis-v2/role-effectiveness-20261213/real-deterministic-closure/primary-v30-proof.json",
          "utf8",
        ),
      ),
      selection = {
        ...source.input.sampledWindows.selection,
        schemaVersion: "D14SamplingSelection@11",
        policyEvaluation: "sampled-chance-demand@1",
        sampleCount: plan.sampleCount,
        confidenceLevel: plan.input.confidenceLevel,
        precisionPlan: plan,
      };
    expect(d14SamplingSelectionSchema.safeParse(selection).success).toBe(true);
    expect(
      d14SamplingSelectionSchema.safeParse({ ...selection, sampleCount: plan.sampleCount - 1 })
        .success,
    ).toBe(false);
    expect(() => assertPlayerSafeProjection({ precisionPlan: {} })).toThrow();
    expect(() => assertPlayerSafeProjection({ text: "PolicySamplingBudgetPlan@1" })).toThrow();
    expect(() => assertPlayerSafeProjection({ text: "ResourceAccessGrantResolution@2" })).toThrow();
  });
  it("declares a separate normal workflow for sampled chance demand", () => {
    expect(reviewWorkflow).toHaveProperty("runReviewEvaluationWorkflowV31");
    const prior = {
      schemaVersion: "D14SamplingSelection@11",
      policyEvaluation: "sampled-chance-demand@1",
      dynamicTutorPolicy: "BoundDynamicTutorExecutionPolicy@1",
      dynamicTutorModel: "bound-X-sacrifice-entry@1",
      componentModel: "source-bound-inactive-bodies@2",
      tutorModel: "source-bound-permanent-and-spell@2",
      permanentTutorPolicy: "BoundPermanentTutorPolicy@2",
      startingFrameModel: "source-bound-starting-frame@2",
      method: "declared-policy-sampling",
      seed: "chance-demand-contract",
      sampleCount: 8,
      confidenceLevel: 0.95,
      intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
      manaSourcePolicy: "BoundManaSourcePolicy@3",
      permissionModel: "source-bound-shared-turn@1",
      budget: { perWindowMaximumTransitions: 100000, perWindowMaximumCompilerOperations: 1000000 },
    };
    expect(d14SamplingSelectionSchema.safeParse(prior).success).toBe(true);
  });
  it("blocks deferred chance counters and method strings from player projections", () => {
    for (const key of [
      "chanceSuccessorsDeclared",
      "chanceSuccessorsRealized",
      "sampledChanceDemand",
    ])
      expect(() => assertPlayerSafeProjection({ nested: { [key]: 1 } })).toThrow();
    expect(() => assertPlayerSafeProjection({ text: "sampled-chance-demand@1" })).toThrow();
    expect(() => assertPlayerSafeProjection({ text: "deferred-observed-ranking@1" })).toThrow();
  });
  it("realizes only a selected chance successor and retains exact without-replacement fixed-policy probability", () => {
    expect(sourceAccess).toHaveProperty(
      "createSourceBoundTurnAccessDemandedDynamicTutorKernelFactory",
    );
    const f = demandFixture(),
      make = (sourceAccess as any).createSourceBoundTurnAccessDemandedDynamicTutorKernelFactory,
      now = make(f.basic, f.input, f.rules)(),
      old = sourceAccess.createSourceBoundTurnAccessRankedDynamicTutorKernelFactory(
        f.basic as any,
        {
          ...f.input,
          schemaVersion: "SourceBoundTurnAccessModel@16",
          policyEvaluation: "deferred-observed-ranking@1",
        },
        f.rules,
      )(),
      root = now.getNode(now.root);
    expect(root.kind).toBe("chance");
    expect(root.outcomes.reduce((n: number, o: any) => n + o.weight, 0)).toBe(3);
    expect(now.statistics()).toMatchObject({
      chanceSuccessorsDeclared: 3,
      chanceSuccessorsRealized: 0,
    });
    now.getNode(root.outcomes[0].target);
    expect(now.statistics().chanceSuccessorsRealized).toBe(1);
    const probability = (model: any) => {
      const cache = new Map<string, number>();
      function visit(id: string): number {
        if (cache.has(id)) return cache.get(id)!;
        const node = model.getNode(id);
        let p: number;
        if (node.kind === "terminal") p = Number(node.achievedRouteIds.includes("arrive-and-pay"));
        else if (node.kind === "decision") {
          const chosen = model.selectAction(id, node.actions);
          p = visit(node.actions.find((a: any) => a.actionId === chosen).target);
        } else {
          const total = node.outcomes.reduce((n: number, o: any) => n + o.weight, 0);
          p = node.outcomes.reduce(
            (n: number, o: any) => n + (o.weight / total) * visit(o.target),
            0,
          );
        }
        cache.set(id, p);
        return p;
      }
      return visit(model.root);
    };
    expect(probability(now)).toBeCloseTo(1 / 3, 12);
    expect(probability(now)).toBeCloseTo(probability(old), 12);
    expect(now.modelHash).not.toBe(old.modelHash);
    expect(now.policyHash).not.toBe(old.policyHash);
    expect(() =>
      sourceAccess.createSourceBoundTurnAccessRankedDynamicTutorKernelFactory(
        f.basic as any,
        f.input,
        f.rules,
      ),
    ).toThrow();
  });
  it("counts unmaterialized chance outcomes against the declared compiler capacity", () => {
    const f = demandFixture();
    f.input.budget.maximumStates = 2;
    expect(sourceAccess).toHaveProperty(
      "createSourceBoundTurnAccessDemandedDynamicTutorKernelFactory",
    );
    const kernel = (
      sourceAccess as any
    ).createSourceBoundTurnAccessDemandedDynamicTutorKernelFactory(f.basic, f.input, f.rules)();
    expect(() => kernel.getNode(kernel.root)).toThrow(/state.*budget/i);
  });
  it("declares a separate normal consumer and sampling identity for deferred observed-policy evaluation", () => {
    expect(reviewWorkflow).toHaveProperty("runReviewEvaluationWorkflowV30");
    expect(
      d14SamplingSelectionSchema.safeParse({
        schemaVersion: "D14SamplingSelection@10",
        policyEvaluation: "deferred-observed-ranking@1",
        dynamicTutorPolicy: "BoundDynamicTutorExecutionPolicy@1",
        dynamicTutorModel: "bound-X-sacrifice-entry@1",
        componentModel: "source-bound-inactive-bodies@2",
        tutorModel: "source-bound-permanent-and-spell@2",
        permanentTutorPolicy: "BoundPermanentTutorPolicy@2",
        startingFrameModel: "source-bound-starting-frame@2",
        method: "declared-policy-sampling",
        seed: "contract-only",
        sampleCount: 8,
        confidenceLevel: 0.95,
        intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
        manaSourcePolicy: "BoundManaSourcePolicy@3",
        permissionModel: "source-bound-shared-turn@1",
        budget: {
          perWindowMaximumTransitions: 100000,
          perWindowMaximumCompilerOperations: 1000000,
        },
      }).success,
    ).toBe(true);
  });
  it("blocks the internal deferred policy evaluation method in nested player projections", () => {
    expect(() =>
      assertPlayerSafeProjection({ nested: { policyEvaluation: "deferred-observed-ranking@1" } }),
    ).toThrow();
    expect(() =>
      assertPlayerSafeProjection({ nested: { deferredPolicyEvaluation: true } }),
    ).toThrow();
  });
  it("preserves observed choices while ranking a new explicitly versioned kernel without expanding unselected successors", () => {
    expect(sourceAccess).toHaveProperty(
      "createSourceBoundTurnAccessRankedDynamicTutorKernelFactory",
    );
    const proof = JSON.parse(
        fs.readFileSync(
          ".runtime/analysis-v2/role-effectiveness-20261212/dynamic-tutor-consumption/kernel-proof-current.json",
          "utf8",
        ),
      ),
      reader = createWorkspaceArtifactReader(process.cwd()),
      reference = createPinnedRulesReference({
        reader,
        manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
      }).reference,
      rules = { reader, reference, sourcePolicy: "BoundManaSourcePolicy@3" as const },
      old = sourceAccess.createSourceBoundTurnAccessDynamicTutorKernelFactory(
        proof.basic,
        proof.input,
        rules,
      )(),
      raw = {
        ...proof.input,
        schemaVersion: "SourceBoundTurnAccessModel@16",
        policyEvaluation: "deferred-observed-ranking@1",
      },
      now = (sourceAccess as any).createSourceBoundTurnAccessRankedDynamicTutorKernelFactory(
        proof.basic,
        raw,
        rules,
      )();
    expect(now.modelHash).not.toBe(old.modelHash);
    expect(now.policyHash).not.toBe(old.policyHash);
    expect(() =>
      sourceAccess.createSourceBoundTurnAccessDynamicTutorKernelFactory(proof.basic, raw, rules),
    ).toThrow();
    let id = old.root;
    for (let i = 0; i < 100; i++) {
      const a = old.getNode(id),
        b = now.getNode(id);
      expect(b).toEqual(a);
      if (a.kind === "terminal") break;
      if (a.kind === "chance") {
        expect(a.outcomes).toHaveLength(1);
        id = a.outcomes[0].target;
        continue;
      }
      const first = old.selectAction(id, a.actions),
        second = now.selectAction(id, b.actions);
      expect(second).toBe(first);
      id = a.actions.find((x) => x.actionId === first)!.target;
    }
    expect(now.statistics().compilerOperations).toBeLessThan(old.statistics().compilerOperations);
  });
  it("clears temporary object effects across physical removal and restoration while binding the recovery source entry", () => {
    const f = dynamicFixture("Finale of Devastation", ["Llanowar Elves"]),
      source = f.basic.cardFacts.find((c: any) => c.name === "Eternal Witness")!,
      profile = f.basic.intrinsicCapabilities.cards.find(
        (c: any) => c.oracleId === source.oracleId,
      ),
      sid = f.physical("Eternal Witness"),
      tid = f.physical("Llanowar Elves");
    f.state.library = f.state.library.filter((id: string) => id !== sid);
    f.state.hand.push(sid);
    f.state.knownPhysicalIds.push(sid);
    f.state.mana.G = 3;
    f.state.mana.C = 1;
    const entry = dynamicTutor.compileBoundDynamicTutorEntryProgram(
      f.basic as any,
      f.state.cards.find((c: any) => c.physicalId === tid).oracleId,
    ) as any;
    f.state.dynamicEntryReceipts = {
      [tid]: {
        entryProgramHash: entry.program.programHash,
        faceIndex: 0,
        enteredTurn: 1,
        controllerSinceTurn: 1,
      },
    };
    f.state.tutorContinuousEffects = [
      {
        sourceDefinitionId: f.ref.definitionId,
        creaturePhysicalIds: [tid],
        powerDelta: 10,
        toughnessDelta: 10,
        haste: true,
        expiresTurn: f.state.turn,
      },
    ];
    const reader = createWorkspaceArtifactReader(process.cwd()),
      reference = createPinnedRulesReference({
        reader,
        manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
      }).reference,
      executor = sourceAccess.createBoundComponentPhysicalRecoveryExecutor(
        f.basic as any,
        {
          reader,
          reference,
          population: f.state.cards,
          dynamicTutorPolicy: "BoundDynamicTutorExecutionPolicy@1",
          dynamicTutorSources: [f.ref],
          dynamicEntryOracleIds: f.basic.cardFacts
            .filter(
              (c: any) =>
                dynamicTutor.compileBoundDynamicTutorEntryProgram(f.basic as any, c.oracleId)
                  .supported,
            )
            .map((c: any) => c.oracleId),
          declaration: {
            eventId: "goal",
            sourcePhysicalId: sid,
            definitionId: profile.abilities[0].definitionId,
            scenario: {
              kind: "recover",
              targetPhysicalId: tid,
              threatRemoval: "destroy",
              recastToBattlefield: true,
            },
          },
        } as any,
      ),
      result = executor.execute(f.state, ["{0}"]);
    expect(result.status).toBe("ready");
    const next: any = result.transitions[0].state;
    expect(next.dynamicEntryReceipts[sid]).toBeDefined();
    expect(next.dynamicEntryReceipts[tid]).toBeUndefined();
    expect(next.tutorContinuousEffects).toEqual([]);
    expect(dynamicTutor.getDynamicTutorCharacteristics(f.basic as any, next, tid).haste).toBe(
      false,
    );
  });
  it("removes a fetched object receipt when paying a later sacrifice tutor cost", () => {
    const f = dynamicFixture("Birthing Pod", ["Birthing Pod", "Llanowar Elves"]),
      id = f.physical("Llanowar Elves"),
      entry = (dynamicTutor as any).compileBoundDynamicTutorEntryProgram(
        f.basic,
        f.state.cards.find((c: any) => c.physicalId === id).oracleId,
      );
    f.state.dynamicEntryReceipts = {
      [id]: { entryProgramHash: entry.program.programHash, ...f.state.permanents[id] },
    };
    delete f.state.dynamicEntryReceipts[id].tapped;
    f.state.tutorContinuousEffects = [];
    f.state.mana.C = 1;
    const result = (dynamicTutor as any)
      .createBoundDynamicTutorExecutor(f.basic, [f.ref], {
        executionPolicy: "BoundDynamicTutorExecutionPolicy@1",
      })
      .execute(
        f.state,
        { ...f.action, sacrificePhysicalId: id },
        { searchZones: ["library"], targetPhysicalId: f.physical("Spellskite") },
      );
    expect(result.transitions).toHaveLength(1);
    expect(result.transitions[0].state.dynamicEntryReceipts[id]).toBeUndefined();
  });
  it("checks physical support against a dynamically fetched entry with the same explicit policy", () => {
    const f = dynamicFixture("Finale of Devastation"),
      all = basicFixture.basic as any,
      dispel = all.cardFacts.find((c: any) => c.name === "Dispel"),
      profile = all.intrinsicCapabilities.cards.find((c: any) => c.oracleId === dispel.oracleId),
      sid = "response";
    f.basic.cardFacts.push(dispel);
    f.basic.intrinsicCapabilities.cards.push(profile);
    f.state.cards.push({ physicalId: sid, oracleId: dispel.oracleId });
    f.state.hand.push(sid);
    f.state.knownPhysicalIds.push(sid);
    f.state.mana.G = 2;
    f.state.mana.C = 3;
    f.state.mana.U = 1;
    const next = (dynamicTutor as any)
        .createBoundDynamicTutorExecutor(f.basic, [f.ref], {
          executionPolicy: "BoundDynamicTutorExecutionPolicy@1",
        })
        .execute(
          f.state,
          { ...f.action, chosenX: 3 },
          {
            searchZones: ["library"],
            targetPhysicalId: f.physical("Eternal Witness"),
            entry: { kind: "recover", targetPhysicalId: null },
          },
        ).transitions[0].state,
      reader = createWorkspaceArtifactReader(process.cwd()),
      reference = createPinnedRulesReference({
        reader,
        manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
      }).reference;
    const executor = sourceAccess.createBoundComponentPhysicalSupportExecutor(
      f.basic as any,
      {
        reader,
        reference,
        population: f.state.cards,
        dynamicTutorPolicy: "BoundDynamicTutorExecutionPolicy@1",
        dynamicTutorSources: [f.ref],
        dynamicEntryOracleIds: f.basic.cardFacts
          .filter(
            (c: any) =>
              dynamicTutor.compileBoundDynamicTutorEntryProgram(f.basic as any, c.oracleId)
                .supported,
          )
          .map((c: any) => c.oracleId),
        declaration: {
          eventId: "goal",
          sourcePhysicalId: sid,
          definitionId: profile.abilities[0].definitionId,
          scenario: { kind: "counter", threatOracleId: dispel.oracleId },
        },
        event: {
          eventId: "goal",
          manaCosts: ["{0}"],
          slots: [{ zone: "battlefield", physicalIds: [f.physical("Eternal Witness")] }],
        },
      } as any,
    );
    expect(executor.execute(next).status).toBe("ready");
  });
  it("declares a new review consumer for dynamic source methods instead of upgrading prior workflow identities", () => {
    expect(reviewWorkflow).toHaveProperty("runReviewEvaluationWorkflowV29");
    expect((reviewWorkflow as any).REVIEW_WORKFLOW_V29.version).toBe("29.0.0");
    expect(reviewWorkflow.REVIEW_WORKFLOW_V28.version).toBe("28.0.0");
  });
  it("selects a separate dynamic source kernel and rejects injecting new state semantics into the old factory", () => {
    expect(sourceAccess).toHaveProperty("createSourceBoundTurnAccessDynamicTutorKernelFactory");
    expect(sourceAccess).toHaveProperty("sourceBoundDynamicTutorInputSchema");
    expect(sourceAccess).toHaveProperty("SOURCE_DYNAMIC_TUTOR_OBSERVED_POLICY");
    const f = dynamicFixture("Chord of Calling"),
      raw = {
        schemaVersion: "SourceBoundTurnAccessModel@15",
        permanentTutorPolicy: "BoundPermanentTutorPolicy@2",
        dynamicTutorPolicy: "BoundDynamicTutorExecutionPolicy@1",
        dynamicTutorSources: [
          { physicalId: f.action.physicalId, definitionId: f.ref.definitionId },
        ],
        knownTopCount: 0,
        naturalDraws: 0,
        state: {
          cards: f.state.cards,
          hand: [],
          library: f.state.cards.map((c: any) => c.physicalId),
          battlefield: [],
          graveyard: [],
          exile: [],
          command: [],
          knownPhysicalIds: [],
          phase: "main",
          life: 40,
          mana: f.state.mana,
        },
        sources: [],
        manaSources: [],
        permissionSources: [],
        tutorSources: [],
        permanentTutorSources: [],
        componentSources: [],
        componentModel: "source-bound-inactive-bodies@2",
        componentSupportModel: "source-bound-components-with-physical-support@1",
        recoveryModel: "physical-bound-restoration@1",
        sharedSupportModel: "physical-cost-objects@1",
        chanceEquivalence: "oracle-classes@1",
        startingFrames: [],
        supportScenarios: [],
        turnWindow: { byTurn: 3, drawRule: "multiplayer" },
        events: [
          {
            eventId: "goal",
            manaCosts: ["{0}"],
            slots: [{ zone: "battlefield", physicalIds: [f.physical("Eternal Witness")] }],
          },
        ],
        objectiveEventIds: ["goal"],
        budget: {
          maximumStates: 10000,
          maximumEdges: 50000,
          maximumCompilerOperations: 1000000,
          maximumArithmeticOperations: 1000000,
          maximumIntegerBits: 32768,
        },
      };
    expect((sourceAccess as any).sourceBoundDynamicTutorInputSchema.safeParse(raw).success).toBe(
      true,
    );
    const reader = createWorkspaceArtifactReader(process.cwd()),
      reference = createPinnedRulesReference({
        reader,
        manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
      }).reference;
    expect(() =>
      (sourceAccess as any).createSourceBoundTurnAccessComponentTutorV2KernelFactory(
        { ...f.basic, snapshot: { contentHash: hash(f.basic) } },
        raw,
        { reader, reference, sourcePolicy: "BoundManaSourcePolicy@3" },
      ),
    ).toThrow();
  });
  it("consumes dynamic entry receipts and temporary haste in shared mana execution and expires object-bound effects", () => {
    expect(dynamicTutor).toHaveProperty("reconcileDynamicTutorState");
    const f = dynamicFixture("Finale of Devastation"),
      reader = createWorkspaceArtifactReader(process.cwd()),
      reference = createPinnedRulesReference({
        reader,
        manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
      }).reference;
    f.state.mana.G = 2;
    f.state.mana.C = 10;
    const ex = (dynamicTutor as any).createBoundDynamicTutorExecutor(f.basic, [f.ref], {
        executionPolicy: "BoundDynamicTutorExecutionPolicy@1",
      }),
      r = ex.execute(
        f.state,
        { ...f.action, chosenX: 10 },
        { searchZones: ["library"], targetPhysicalId: f.physical("Llanowar Elves") },
      ),
      state = r.transitions[0].state,
      id = state.cards.find((c: any) => c.physicalId === f.physical("Llanowar Elves")).oracleId;
    expect(r.schemaVersion).toBe("BoundDynamicTutorResolution@2");
    expect(state.dynamicEntryReceipts[f.physical("Llanowar Elves")]).toBeDefined();
    const options = {
        basic: f.basic,
        reader,
        reference,
        sourcePolicy: "BoundManaSourcePolicy@3",
        dynamicTutorPolicy: "BoundDynamicTutorExecutionPolicy@1",
        dynamicTutorSources: [f.ref],
        dynamicEntryOracleIds: [id],
      },
      mana = (manaWindow as any).createBoundManaExecutor(options),
      program = mana.compile({ oracleId: id, faceIndex: 0 }).program,
      action = {
        kind: "activate",
        physicalId: f.physical("Llanowar Elves"),
        modeId: program.modes[0].modeId,
      };
    const ready = mana.execute(state, action);
    expect(ready.transitions).toHaveLength(1);
    expect(ready.transitions[0].mana.G).toBe(1);
    expect(() =>
      manaWindow
        .createBoundManaExecutor({
          basic: f.basic,
          reader,
          reference,
          sourcePolicy: "BoundManaSourcePolicy@3",
        })
        .execute(state, action as any),
    ).toThrow(/dynamic.*explicit|explicit.*dynamic/i);
    const advanced = mana.prepareNextTurn(ready.transitions[0], []);
    expect(advanced.transitions[0].tutorContinuousEffects).toEqual([]);
    const reentered = structuredClone(state),
      clean = (dynamicTutor as any).reconcileDynamicTutorState(f.basic, state, reentered, [
        f.physical("Llanowar Elves"),
      ]);
    expect(
      clean.tutorContinuousEffects.every(
        (e: any) => !e.creaturePhysicalIds.includes(f.physical("Llanowar Elves")),
      ),
    ).toBe(true);
    expect(mana.execute(clean, action).transitions).toEqual([]);
  });
  it("compiles dynamic target relations from bound X and sacrificed mana value without treating the static upper bound as exact", () => {
    expect(dynamicTutor).toHaveProperty("compileBoundDynamicTutorProgram");
    for (const name of ["Birthing Pod", "Chord of Calling", "Finale of Devastation"]) {
      const f = dynamicFixture(name),
        r = (dynamicTutor as any).compileBoundDynamicTutorProgram(f.basic, f.ref);
      expect(r.supported).toBe(true);
      expect(r.program.destination).toBe("battlefield");
      expect(r.program.schemaVersion).toBe("BoundDynamicTutorProgram@1");
      expect(r.program.targetRule.kind).toBe(
        name === "Birthing Pod" ? "sacrificed-mana-value-plus-one" : "chosen-X-or-less",
      );
    }
  });
  it("deploys and activates a sacrifice tutor with fresh Phyrexian payment and a target matching the consumed physical creature", () => {
    expect(dynamicTutor).toHaveProperty("createBoundDynamicTutorExecutor");
    const f = dynamicFixture("Birthing Pod", ["Birthing Pod", "Llanowar Elves"]),
      executor = (dynamicTutor as any).createBoundDynamicTutorExecutor(f.basic, [f.ref]),
      state = f.state;
    state.mana.C = 1;
    const choice = { searchZones: ["library"], targetPhysicalId: f.physical("Spellskite") },
      action = { ...f.action, sacrificePhysicalId: f.physical("Llanowar Elves") },
      before = hash(state),
      paid = executor.execute(state, action, choice);
    expect(paid.unsupported).toBe(false);
    expect(paid.transitions).toHaveLength(1);
    const next = paid.transitions[0].state;
    expect(next.life).toBe(38);
    expect(next.mana.C).toBe(0);
    expect(next.graveyard).toContain(f.physical("Llanowar Elves"));
    expect(next.battlefield).toContain(f.physical("Spellskite"));
    expect(next.permanents[f.physical("Birthing Pod")].tapped).toBe(true);
    expect(next.permanents[f.physical("Spellskite")].controllerSinceTurn).toBe(3);
    expect(executor.execute(next, action, choice).transitions).toEqual([]);
    expect(
      executor.execute(state, action, {
        ...choice,
        targetPhysicalId: f.physical("Eternal Witness"),
      }).transitions,
    ).toEqual([]);
    const fail = executor.execute(state, action, { ...choice, targetPhysicalId: null });
    expect(fail.transitions[0].state.life).toBe(38);
    expect(fail.transitions[0].state.graveyard).toContain(f.physical("Llanowar Elves"));
    expect(hash(state)).toBe(before);
    const deploy = dynamicFixture("Birthing Pod");
    deploy.state.mana.C = 3;
    const entered = (dynamicTutor as any)
      .createBoundDynamicTutorExecutor(deploy.basic, [deploy.ref])
      .execute(
        deploy.state,
        { ...deploy.action, kind: "deploy" },
        { searchZones: [], targetPhysicalId: null },
      );
    expect(entered.transitions[0].state.life).toBe(38);
    expect(entered.transitions[0].state.battlefield).toContain(deploy.physical("Birthing Pod"));
  });
  it("resolves an X tutor using convoke taps and the fetched creatures own recovery or search trigger", () => {
    expect(dynamicTutor).toHaveProperty("createBoundDynamicTutorExecutor");
    const f = dynamicFixture("Chord of Calling", ["Llanowar Elves", "Spellskite"]),
      executor = (dynamicTutor as any).createBoundDynamicTutorExecutor(f.basic, [f.ref]);
    f.state.mana.G = 2;
    f.state.mana.C = 2;
    const action = {
        ...f.action,
        chosenX: 3,
        convokePayments: [
          { physicalId: f.physical("Llanowar Elves"), paysFor: "G" },
          { physicalId: f.physical("Spellskite"), paysFor: "generic" },
        ],
      },
      choice = {
        searchZones: ["library"],
        targetPhysicalId: f.physical("Eternal Witness"),
        entryChoice: { returnPhysicalId: f.physical("Chord of Calling") },
      };
    const r = executor.execute(f.state, action, choice);
    expect(r.unsupported).toBe(false);
    expect(r.transitions).toHaveLength(1);
    const next = r.transitions[0].state;
    expect(next.mana.G + next.mana.C).toBe(0);
    expect(next.hand).toContain(f.physical("Chord of Calling"));
    expect(next.battlefield).toContain(f.physical("Eternal Witness"));
    expect(next.permanents[f.physical("Llanowar Elves")].tapped).toBe(true);
    expect(next.permanents[f.physical("Spellskite")].tapped).toBe(true);
    expect(r.transitions[0].entryEffectsResolved).toBe(true);
    const trinket = executor.execute(f.state, action, {
      searchZones: ["library"],
      targetPhysicalId: f.physical("Trinket Mage"),
      entryChoice: { performSearch: true, targetPhysicalId: f.physical("Sol Ring") },
    });
    expect(trinket.transitions).toHaveLength(1);
    expect(trinket.transitions[0].state.hand).toContain(f.physical("Sol Ring"));
    expect(trinket.transitions[0].shuffleEvents).toHaveLength(2);
    expect(trinket.transitions[0].knownTopCount).toBe(0);
  });
  it("chooses library and graveyard separately and binds the high-X effect to the creatures present when the spell resolves", () => {
    expect(dynamicTutor).toHaveProperty("createBoundDynamicTutorExecutor");
    const f = dynamicFixture("Finale of Devastation", ["Llanowar Elves"], ["Trinket Mage"]),
      executor = (dynamicTutor as any).createBoundDynamicTutorExecutor(f.basic, [f.ref]);
    f.state.mana.G = 2;
    f.state.mana.C = 10;
    const action = { ...f.action, chosenX: 10 },
      choice = {
        searchZones: ["graveyard"],
        targetPhysicalId: f.physical("Trinket Mage"),
        entryChoice: { performSearch: false, targetPhysicalId: null },
      },
      r = executor.execute(f.state, action, choice);
    expect(r.unsupported).toBe(false);
    expect(r.transitions).toHaveLength(1);
    const next = r.transitions[0].state;
    expect(next.graveyard).not.toContain(f.physical("Trinket Mage"));
    expect(next.graveyard).toContain(f.physical("Finale of Devastation"));
    expect(r.transitions[0].shuffleEvents).toEqual([]);
    expect(next.tutorContinuousEffects).toMatchObject([
      {
        powerDelta: 10,
        toughnessDelta: 10,
        haste: true,
        expiresTurn: 3,
        creaturePhysicalIds: [f.physical("Llanowar Elves"), f.physical("Trinket Mage")],
      },
    ]);
    expect(
      executor.execute(f.state, action, { ...choice, targetPhysicalId: null }).transitions,
    ).toEqual([]);
    expect(
      executor.execute(f.state, action, {
        ...choice,
        targetPhysicalId: f.physical("Eternal Witness"),
      }).transitions,
    ).toEqual([]);
    const noBuff = executor.execute(
      { ...f.state, mana: { ...f.state.mana, C: 9 } },
      { ...action, chosenX: 9 },
      choice,
    );
    expect(noBuff.transitions[0].state.tutorContinuousEffects ?? []).toEqual([]);
    expect(
      executor.execute(f.state, action, {
        ...choice,
        searchZones: ["library", "graveyard"],
        targetPhysicalId: null,
      }).transitions,
    ).toEqual([]);
    const hiddenFailure = executor.execute(f.state, action, {
      searchZones: ["library"],
      targetPhysicalId: null,
    });
    expect(hiddenFailure.transitions).toHaveLength(1);
    expect(
      hiddenFailure.transitions[0].state.tutorContinuousEffects[0].creaturePhysicalIds,
    ).toEqual([f.physical("Llanowar Elves")]);
    expect(hiddenFailure.transitions[0].shuffleEvents).toHaveLength(1);
  });
  it("rejects forged dynamic restrictions and keeps unsupported entry rules distinct from an unpayable use", () => {
    expect(dynamicTutor).toHaveProperty("compileBoundDynamicTutorProgram");
    const f = dynamicFixture("Chord of Calling"),
      changed = structuredClone(f.basic),
      card = changed.intrinsicCapabilities.cards.find((c: any) => c.oracleId === f.ref.oracleId),
      query = card.profile.abilities[1].queries.find((q: any) => q.kind === "objects");
    query.objects.anyOf[0].allOf.find((p: any) => p.kind === "card-type").value = "Artifact";
    card.profileHash = hash(card.profile);
    for (const b of card.abilities)
      b.definitionId =
        "intrinsic:" +
        hash({
          semanticKey: card.semanticKey,
          profileHash: card.profileHash,
          key: b.key,
          pointer: b.pointer,
        });
    expect(
      (dynamicTutor as any).compileBoundDynamicTutorProgram(changed, {
        ...f.ref,
        definitionId: card.abilities[1].definitionId,
      }).supported,
    ).toBe(false);
    const pod = dynamicFixture("Birthing Pod", ["Birthing Pod", "Llanowar Elves"]),
      ex = (dynamicTutor as any).createBoundDynamicTutorExecutor(pod.basic, [pod.ref]),
      act = { ...pod.action, sacrificePhysicalId: pod.physical("Llanowar Elves") },
      select = { searchZones: ["library"], targetPhysicalId: pod.physical("Spellskite") };
    expect(ex.execute(pod.state, act, select)).toMatchObject({
      unsupported: false,
      transitions: [],
    });
    pod.state.mana.C = 1;
    pod.state.life = 2;
    expect(ex.execute(pod.state, act, select).transitions).toEqual([]);
    pod.state.life = 40;
    pod.state.mana.G = 1;
    expect(
      ex
        .execute(pod.state, act, select)
        .transitions.some(
          (r: any) => r.state.life === 40 && r.state.mana.G === 0 && r.state.mana.C === 0,
        ),
    ).toBe(true);
    const rebind = (c: any) => {
        c.profileHash = hash(c.profile);
        for (const b of c.abilities)
          b.definitionId =
            "intrinsic:" +
            hash({
              semanticKey: c.semanticKey,
              profileHash: c.profileHash,
              key: b.key,
              pointer: b.pointer,
            });
      },
      finale = dynamicFixture("Finale of Devastation"),
      badDuration = structuredClone(finale.basic),
      fc = badDuration.intrinsicCapabilities.cards.find(
        (c: any) => c.oracleId === finale.ref.oracleId,
      );
    fc.profile.abilities[0].instructions.find(
      (i: any) => i.operation === "grant-keyword",
    ).duration = "indefinite";
    rebind(fc);
    expect(
      (dynamicTutor as any).compileBoundDynamicTutorProgram(badDuration, {
        ...finale.ref,
        definitionId: fc.abilities[0].definitionId,
      }).supported,
    ).toBe(false);
    const badEntry = structuredClone(f.basic),
      witness = badEntry.intrinsicCapabilities.cards.find(
        (c: any) =>
          c.oracleId === badEntry.cardFacts.find((c: any) => c.name === "Eternal Witness").oracleId,
      );
    witness.profile.abilities[0].instructions.push({
      clauseKey: "extra",
      operation: "draw",
      statement: "Draw a card.",
      queryKeys: [],
      quantityKeys: [],
      duration: "one-shot",
    });
    rebind(witness);
    f.state.mana.G = 3;
    f.state.mana.C = 3;
    const unresolved = (dynamicTutor as any)
      .createBoundDynamicTutorExecutor(badEntry, [f.ref])
      .execute(
        f.state,
        { ...f.action, chosenX: 3 },
        { searchZones: ["library"], targetPhysicalId: f.physical("Eternal Witness") },
      );
    expect(unresolved).toMatchObject({ unsupported: true, transitions: [] });
    const badTiming = structuredClone(f.basic),
      tw = badTiming.intrinsicCapabilities.cards.find((c: any) => c.oracleId === witness.oracleId);
    tw.profile.abilities[0].events[0].statement = "When this creature dies.";
    rebind(tw);
    expect(
      (dynamicTutor as any)
        .createBoundDynamicTutorExecutor(badTiming, [f.ref])
        .execute(
          f.state,
          { ...f.action, chosenX: 3 },
          { searchZones: ["library"], targetPhysicalId: f.physical("Eternal Witness") },
        ),
    ).toMatchObject({ unsupported: true, transitions: [] });
    expect(() => ex.execute(pod.state, { ...act, kind: "undeclared-operation" }, select)).toThrow();
    const badMove = structuredClone(f.basic),
      tm = badMove.intrinsicCapabilities.cards.find(
        (c: any) =>
          c.oracleId === badMove.cardFacts.find((c: any) => c.name === "Trinket Mage").oracleId,
      );
    tm.profile.abilities[0].instructions.find((i: any) => i.operation === "move-zone").statement =
      "Put the revealed card into your graveyard.";
    rebind(tm);
    expect(
      (dynamicTutor as any).createBoundDynamicTutorExecutor(badMove, [f.ref]).execute(
        f.state,
        { ...f.action, chosenX: 3 },
        {
          searchZones: ["library"],
          targetPhysicalId: f.physical("Trinket Mage"),
          entryChoice: { performSearch: true, targetPhysicalId: f.physical("Sol Ring") },
        },
      ),
    ).toMatchObject({ unsupported: true, transitions: [] });
    const replacement = structuredClone(pod.basic),
      elf = replacement.intrinsicCapabilities.cards.find(
        (c: any) =>
          c.oracleId ===
          replacement.cardFacts.find((c: any) => c.name === "Llanowar Elves").oracleId,
      );
    elf.profile.abilities[0].kind = "static";
    elf.profile.abilities[0].instructions = [
      {
        clauseKey: "replacement",
        operation: "replacement-effect",
        statement: "If this creature would die, exile it instead.",
        queryKeys: [],
        quantityKeys: [],
        duration: "rule-defined",
      },
    ];
    rebind(elf);
    expect(
      (dynamicTutor as any)
        .createBoundDynamicTutorExecutor(replacement, [pod.ref])
        .execute(pod.state, act, select),
    ).toMatchObject({ unsupported: true, transitions: [] });
  });
  it("blocks nested and serialized dynamic tutor instructions and temporary-effect receipts", () => {
    expect(() => assertPlayerSafeProjection({ nested: { tutorContinuousEffects: [] } })).toThrow();
    expect(() => assertPlayerSafeProjection({ text: "BoundDynamicTutorResolution@1" })).toThrow();
    expect(() => assertPlayerSafeProjection({ text: "BoundDynamicTutorContinuation@1" })).toThrow();
    expect(() => assertPlayerSafeProjection({ nested: { dynamicEntryReceipts: {} } })).toThrow();
    expect(() =>
      assertPlayerSafeProjection({ text: "BoundDynamicTutorExecutionPolicy@1" }),
    ).toThrow();
    expect(() => assertPlayerSafeProjection({ text: "DynamicTutorProposalPolicy@1" })).toThrow();
  });
  it("pays chosen X and convoke from distinct untapped physical creatures including newly controlled creatures", () => {
    expect(tutorWindow).toHaveProperty("executeBoundConvokePayment");
    const all = basicFixture.basic as any,
      names = ["Chord of Calling", "Llanowar Elves", "Trinket Mage", "Sol Ring"],
      facts = all.cardFacts.filter((f: any) => names.includes(f.name)),
      basic = {
        cardFacts: facts,
        intrinsicCapabilities: {
          cards: all.intrinsicCapabilities.cards.filter((c: any) =>
            facts.some((f: any) => f.oracleId === c.oracleId),
          ),
        },
      },
      id = (name: string) => facts.find((f: any) => f.name === name).oracleId,
      cards = names.map((name, index) => ({ physicalId: "convoke-" + index, oracleId: id(name) })),
      source = basic.intrinsicCapabilities.cards.find((c: any) => c.oracleId === id(names[0])),
      definitionId = source.abilities.find((b: any) => b.pointer === "/abilities/1").definitionId,
      state = {
        cards,
        hand: ["convoke-0"],
        library: [],
        battlefield: ["convoke-1", "convoke-2", "convoke-3"],
        graveyard: [],
        exile: [],
        command: [],
        knownPhysicalIds: cards.map((c) => c.physicalId),
        phase: "main",
        life: 40,
        mana: { W: 0, U: 0, B: 0, R: 0, G: 2, C: 0 },
        turn: 3,
        landsPlayedThisTurn: 0,
        drawRule: "multiplayer",
        permanents: Object.fromEntries(
          cards
            .slice(1)
            .map((c) => [
              c.physicalId,
              { faceIndex: 0, enteredTurn: 3, controllerSinceTurn: 3, tapped: false },
            ]),
        ),
      },
      ref = { physicalId: "convoke-0", definitionId },
      choices = [
        { physicalId: "convoke-1", paysFor: "G" },
        { physicalId: "convoke-2", paysFor: "generic" },
      ],
      before = hash(state),
      execute = (s: any, rows: any, x = 1) =>
        (tutorWindow as any).executeBoundConvokePayment(basic, s, ref, {
          chosenX: x,
          convokePayments: rows,
        });
    const paid = execute(state, choices);
    expect(paid.unsupported).toBe(false);
    expect(paid.scope).toBe("selected-casting-cost-only");
    expect(paid.transitions).toHaveLength(1);
    expect(paid.transitions[0].state.mana.G).toBe(0);
    expect(paid.transitions[0].state.permanents["convoke-1"].tapped).toBe(true);
    expect(paid.transitions[0].state.permanents["convoke-2"].tapped).toBe(true);
    expect(paid.transitions[0].state.hand).toEqual(state.hand);
    expect(paid.resolvesSpell).toBe(false);
    expect(hash(state)).toBe(before);
    expect(execute(state, []).transitions).toEqual([]);
    expect(execute(state, choices, 2).transitions).toEqual([]);
    expect(execute(state, [...choices, choices[0]]).transitions).toEqual([]);
    expect(execute(state, [{ physicalId: "convoke-2", paysFor: "G" }]).transitions).toEqual([]);
    expect(execute(state, [{ physicalId: "convoke-3", paysFor: "generic" }]).transitions).toEqual(
      [],
    );
    const tapped = structuredClone(state);
    tapped.permanents["convoke-1"].tapped = true;
    expect(execute(tapped, choices).transitions).toEqual([]);
    expect(execute(paid.transitions[0].state, choices).transitions).toEqual([]);
    expect(() => execute(state, choices, -1)).toThrow();
    expect(() => execute(state, choices, Number.MAX_SAFE_INTEGER + 1)).toThrow();
    const extra = structuredClone(basic),
      changed = extra.intrinsicCapabilities.cards.find((c: any) => c.oracleId === id(names[0]));
    changed.profile.abilities[1].instructions.push({
      operation: "additional-cost",
      clauseKey: "extra-cost",
      statement: "As an additional cost, sacrifice a creature.",
      queryKeys: [],
      quantityKeys: [],
      duration: "one-shot",
    });
    changed.profileHash = hash(changed.profile);
    for (const b of changed.abilities)
      b.definitionId =
        "intrinsic:" +
        hash({
          semanticKey: changed.semanticKey,
          profileHash: changed.profileHash,
          key: b.key,
          pointer: b.pointer,
        });
    const badRef = {
      ...ref,
      definitionId: changed.abilities.find((b: any) => b.pointer === "/abilities/1").definitionId,
    };
    expect(
      (tutorWindow as any).executeBoundConvokePayment(extra, state, badRef, {
        chosenX: 1,
        convokePayments: choices,
      }).unsupported,
    ).toBe(true);
  });
  it("blocks convoke payment receipts and serialized program identities from player projections", () => {
    expect(() => assertPlayerSafeProjection({ nested: { convokePayments: [] } })).toThrow();
    expect(() => assertPlayerSafeProjection({ text: "BoundConvokePaymentProgram@1" })).toThrow();
  });
  it("requires an explicit sampling contract for bounded permanent tutor search", () => {
    const selection = {
      schemaVersion: "D14SamplingSelection@8",
      method: "declared-policy-sampling",
      seed: "bounded-tutor-unit",
      sampleCount: 4,
      confidenceLevel: 0.95,
      intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
      manaSourcePolicy: "BoundManaSourcePolicy@3",
      permissionModel: "source-bound-shared-turn@1",
      tutorModel: "source-bound-permanent-and-spell@2",
      permanentTutorPolicy: "BoundPermanentTutorPolicy@2",
      startingFrameModel: "source-bound-starting-frame@2",
      componentModel: "source-bound-inactive-bodies@2",
      budget: { perWindowMaximumTransitions: 10000, perWindowMaximumCompilerOperations: 100000 },
    };
    const dynamic = {
      ...selection,
      schemaVersion: "D14SamplingSelection@9",
      dynamicTutorPolicy: "BoundDynamicTutorExecutionPolicy@1",
      dynamicTutorModel: "bound-X-sacrifice-entry@1",
    };
    expect(d14SamplingSelectionSchema.safeParse(dynamic).success).toBe(true);
    expect(
      d14SamplingSelectionSchema.safeParse({ ...dynamic, schemaVersion: "D14SamplingSelection@8" })
        .success,
    ).toBe(false);
    expect(d14SamplingSelectionSchema.safeParse(selection).success).toBe(true);
    expect(
      d14SamplingSelectionSchema.safeParse({
        ...selection,
        schemaVersion: "D14SamplingSelection@7",
      }).success,
    ).toBe(false);
    expect(() =>
      reviewWorkflow.createReviewWorkflowV2Registry({
        roleAware: true,
        roleContext: true,
        abilityScope: true,
        modeAllocation: true,
        sampledWindows: { selection } as any,
      }),
    ).toThrow(/bounded.*explicit.*review.*consumer/i);
    const support = {
      schemaVersion: "D14SupportSelection@9",
      sampling: selection,
      recoveryModel: "physical-bound-restoration@1",
      sharedSupportModel: "physical-cost-objects@1",
      componentSupportModel: "source-bound-components-with-physical-support@1",
      turns: [5],
      supportScenarios: [
        {
          eventId: "event",
          sourcePhysicalId: "source",
          definitionId: "ability",
          scenario: { kind: "counter", threatOracleId: "threat" },
        },
      ],
    };
    expect(d14SupportSelectionSchema.safeParse(support).success).toBe(true);
    expect(
      d14SupportSelectionSchema.safeParse({ ...support, schemaVersion: "D14SupportSelection@8" })
        .success,
    ).toBe(false);
    expect(reviewWorkflow).toHaveProperty("runReviewEvaluationWorkflowV28");
  });
  it("declares a separate state factory for the new permanent tutor policy", () => {
    expect(sourceAccess).toHaveProperty("createSourceBoundTurnAccessComponentTutorV2KernelFactory");
    expect(() =>
      assertPlayerSafeProjection({
        nested: { qualifiedQuantity: "bound-zero-or-one-found-object" },
      }),
    ).toThrow();
    expect(() => assertPlayerSafeProjection({ nested: { boundedTutorGrammar: true } })).toThrow();
  });
  it("compiles bounded optional search and reveal through an explicit new permanent tutor grammar", () => {
    expect(tutorWindow).toHaveProperty("compileBoundPermanentTutorProgramV2");
    const basic = basicFixture.basic as any,
      f = basic.cardFacts.find((f: any) => f.name === "Survival of the Fittest"),
      card = basic.intrinsicCapabilities.cards.find((c: any) => c.oracleId === f.oracleId),
      ref = { oracleId: f.oracleId, definitionId: card.abilities[0].definitionId };
    expect(tutorWindow.compileBoundPermanentTutorProgram(basic, ref).supported).toBe(false);
    const next = (tutorWindow as any).compileBoundPermanentTutorProgramV2(basic, ref);
    expect(next.supported).toBe(true);
    expect(next.program).toMatchObject({
      schemaVersion: "BoundPermanentTutorProgram@2",
      policy: { version: "BoundPermanentTutorPolicy@2" },
      discardCost: true,
      activationManaCosts: ["{G}"],
      profileHash: card.profileHash,
    });
  });
  it("pays actual physical creature discards and mana for every repeated tutor activation", () => {
    expect(tutorWindow).toHaveProperty("createBoundPermanentTutorExecutorV2");
    const basic = basicFixture.basic as any,
      fact = (name: string) => basic.cardFacts.find((f: any) => f.name === name),
      source = fact("Survival of the Fittest"),
      card = basic.intrinsicCapabilities.cards.find((c: any) => c.oracleId === source.oracleId),
      ref = { oracleId: source.oracleId, definitionId: card.abilities[0].definitionId },
      names = [
        "Survival of the Fittest",
        "Trinket Mage",
        "Eternal Witness",
        "Sun Titan",
        "Sol Ring",
      ],
      cards = names.map((name, index) => ({
        physicalId: "piece-" + index,
        oracleId: fact(name).oracleId,
      })),
      state = {
        cards,
        hand: ["piece-1", "piece-4"],
        library: ["piece-2", "piece-3"],
        battlefield: ["piece-0"],
        graveyard: [],
        exile: [],
        command: [],
        knownPhysicalIds: ["piece-0", "piece-1", "piece-4"],
        phase: "main",
        life: 40,
        mana: { W: 0, U: 0, B: 0, R: 0, G: 2, C: 0 },
        turn: 3,
        permanents: {
          "piece-0": { faceIndex: 0, enteredTurn: 1, controllerSinceTurn: 1, tapped: false },
        },
      },
      executor = (tutorWindow as any).createBoundPermanentTutorExecutorV2(
        {
          cardFacts: basic.cardFacts.filter((f: any) => names.includes(f.name)),
          intrinsicCapabilities: {
            cards: basic.intrinsicCapabilities.cards.filter((c: any) =>
              cards.some((card) => card.oracleId === c.oracleId),
            ),
          },
        },
        [ref],
      ),
      activate = (initial: any, discard: string, target: string | null) =>
        executor.execute(
          initial,
          {
            kind: "activate",
            physicalId: "piece-0",
            definitionId: ref.definitionId,
            discardPhysicalId: discard,
          },
          { targetPhysicalId: target },
        );
    const initialHash = hash(state),
      first = activate(state, "piece-1", "piece-2");
    expect(first.unsupported).toBe(false);
    expect(first.transitions).toHaveLength(1);
    expect(first.transitions[0].state.graveyard).toContain("piece-1");
    expect(first.transitions[0].state.hand).toEqual(["piece-4", "piece-2"]);
    expect(first.transitions[0].state.mana.G).toBe(1);
    const second = activate(first.transitions[0].state, "piece-2", "piece-3");
    expect(second.transitions).toHaveLength(1);
    expect(second.transitions[0].state.graveyard).toEqual(["piece-1", "piece-2"]);
    expect(second.transitions[0].state.mana.G).toBe(0);
    expect(activate(second.transitions[0].state, "piece-3", null).transitions).toEqual([]);
    expect(activate(state, "piece-4", "piece-2").transitions).toEqual([]);
    expect(activate(state, "piece-1", "piece-1").transitions).toEqual([]);
    const empty = structuredClone(second.transitions[0].state);
    empty.mana.G = 1;
    const paidFailure = activate(empty, "piece-3", null);
    expect(paidFailure.transitions).toHaveLength(1);
    expect(paidFailure.transitions[0].state.hand).toEqual(["piece-4"]);
    expect(paidFailure.transitions[0].state.mana.G).toBe(0);
    expect(hash(state)).toBe(initialHash);
  });
  it("requires typed descriptions to be entailed by every selector branch and preserves unknown restrictions", () => {
    const creature = {
        anyOf: [{ allOf: [{ kind: "card-type", operator: "is", value: "Creature" }] }],
      },
      artifact = { anyOf: [{ allOf: [{ kind: "card-type", operator: "is", value: "Artifact" }] }] };
    expect(
      isNonrestrictingSearchQualifier("up to one creature card in your library", creature),
    ).toBe(true);
    expect(
      isNonrestrictingSearchQualifier("up to one creature card in your library", artifact),
    ).toBe(false);
    expect(
      isNonrestrictingSearchQualifier("up to one creature card in your library", {
        anyOf: [...creature.anyOf, ...artifact.anyOf],
      }),
    ).toBe(false);
    for (const text of [
      "a card with mana value X or less",
      "a creature card with mana value equal to 1 plus the sacrificed creature’s mana value",
      "a card in your library (choose only blue cards)",
      "a card in your library (mandatory if library is nonempty per CR 701.23d; mana value 3 or less)",
    ])
      expect(isNonrestrictingSearchQualifier(text, creature)).toBe(false);
  });
  it("blocks target interpretation metadata from player projections", () => {
    expect(() =>
      assertPlayerSafeProjection({
        nested: { interpretationVersion: "SearchPoolInterpretation@1" },
      }),
    ).toThrow();
    expect(() => assertPlayerSafeProjection({ text: "SearchPoolInterpretation@1" })).toThrow();
  });
  it("interprets nonrestricting search annotations through an explicitly selected producer without changing old pools", async () => {
    expect(workflow).toHaveProperty("createBasicV9TutorTargetsRegistry");
    const f = basicFixture.basic,
      raw = {
        snapshot: f.snapshot,
        cardFacts: f.cardFacts,
        intrinsicCapabilities: f.intrinsicCapabilities,
        semanticDependenciesBySource: f.semanticDependenciesBySource,
      },
      oldNode = workflow.createBasicV9TutorRegistry().get("B-01")!,
      newNode = (workflow as any).createBasicV9TutorTargetsRegistry().get("B-01"),
      old: any = await oldNode.execute(raw, {} as any),
      now: any = await newNode.execute(raw);
    newNode.validateOutput(raw, now);
    const pool = (value: any, name: string) =>
      value.basicStage.staticSearchPools.find(
        (p: any) => p.oracleId === f.cardFacts.find((c) => c.name === name)!.oracleId,
      );
    for (const name of ["Entomb", "Survival of the Fittest"]) {
      expect(pool(old, name).status).toBe("typed-upper-bound");
      expect(pool(now, name).status).toBe("exact");
      expect(pool(now, name).candidateOracleIds).toEqual(pool(old, name).candidateOracleIds);
      expect(pool(now, name).qualifier).toBe(pool(old, name).qualifier);
    }
    for (const name of ["Birthing Pod", "Chord of Calling", "Finale of Devastation"])
      expect(pool(now, name).status).toBe("typed-upper-bound");
    expect(now.basicStage.searchPoolInterpretation).toBe("SearchPoolInterpretation@1");
    expect(old.basicStage).not.toHaveProperty("searchPoolInterpretation");
    for (const p of now.basicStage.staticSearchPools)
      expect(p.searchBinding.interpretationVersion).toBe("SearchPoolInterpretation@1");
    expect(() => oldNode.validateOutput!(raw, now)).toThrow();
  });
  it("retains cast-and-enter tutor access when the entry event is bound to the source itself", () => {
    const basic = structuredClone(basicFixture.basic) as any,
      options = {
        topLibraryAccess: true,
        stackInteractions: true,
        lifecycleRoles: true,
        conditionalRoleReferences: true,
        drawScalingReferences: true,
        drawTriggerFactors: true,
      } as const;
    basic.schemaVersion = "BasicAnalysisHandoff@9";
    basic.roleEffectiveness = buildRoleEvidence(basic, options);
    const cards = [
        "Trinket Mage",
        "Recruiter of the Guard",
        "Imperial Recruiter",
        "Spellseeker",
      ].map((name) => basic.cardFacts.find((f: any) => f.name === name)),
      prior = cards.map((card) => projectTutorAccessMode(basic, card.oracleId));
    expect(prior.every(Boolean)).toBe(true);
    basic.roleEffectiveness = buildRoleEvidence(basic, { ...options, tutorUseFacts: true });
    expect(cards.map((card) => projectTutorAccessMode(basic, card.oracleId))).toEqual(prior);
  });
  it("uses a bound top-library destination in the new acquisition projection without changing the prior producer", () => {
    const basic = structuredClone(basicFixture.basic) as any,
      options = {
        topLibraryAccess: true,
        stackInteractions: true,
        lifecycleRoles: true,
        conditionalRoleReferences: true,
        drawScalingReferences: true,
        drawTriggerFactors: true,
      } as const;
    basic.schemaVersion = "BasicAnalysisHandoff@9";
    basic.roleEffectiveness = buildRoleEvidence(basic, options);
    const id = basic.cardFacts.find((c: any) => c.name === "Vampiric Tutor").oracleId;
    expect(projectTutorAccessMode(basic, id)).toMatchObject({
      destination: "library-top",
      mana: 1,
    });
    basic.roleEffectiveness = buildRoleEvidence(basic, { ...options, tutorUseFacts: true });
    expect(projectTutorAccessMode(basic, id)).toMatchObject({
      destination: "library-top",
      mana: 1,
    });
    const unbound = structuredClone(basic);
    unbound.roleEffectiveness.tutorUseFacts.find((use: any) => use.oracleId === id).destination =
      null;
    expect(projectTutorAccessMode(unbound, id)).toBeNull();
    const before = projectTutorAccessMode(basic, id);
    basic.cardFacts.forEach((f: any) => (f.name = "Renamed source"));
    basic.roleEffectiveness = buildRoleEvidence(basic, { ...options, tutorUseFacts: true });
    expect(projectTutorAccessMode(basic, id)).toEqual(before);
  });
  it("does not project additional casting sacrifices as ordinary mana-only tutor access", () => {
    const basic = structuredClone(basicFixture.basic) as any;
    basic.schemaVersion = "BasicAnalysisHandoff@9";
    basic.roleEffectiveness = buildRoleEvidence(basic, {
      topLibraryAccess: true,
      stackInteractions: true,
      lifecycleRoles: true,
      conditionalRoleReferences: true,
      drawScalingReferences: true,
      drawTriggerFactors: true,
      tutorUseFacts: true,
    });
    expect(
      projectTutorAccessMode(
        basic,
        basic.cardFacts.find((c: any) => c.name === "Diabolic Intent").oracleId,
      ),
    ).toBeNull();
    expect(
      projectTutorAccessMode(
        basic,
        basic.cardFacts.find((c: any) => c.name === "Demonic Tutor").oracleId,
      ),
    ).toMatchObject({ destination: "hand" });
  });
  it("keeps the new role catalog under an explicit coverage and workflow identity", () => {
    const basic = structuredClone(basicFixture.basic) as any;
    basic.schemaVersion = "BasicAnalysisHandoff@9";
    basic.roleEffectiveness = buildRoleEvidence(basic, {
      topLibraryAccess: true,
      stackInteractions: true,
      lifecycleRoles: true,
      conditionalRoleReferences: true,
      drawScalingReferences: true,
      drawTriggerFactors: true,
      tutorUseFacts: true,
    });
    expect(buildRoleUseCoverage(basic).schemaVersion).toBe("RoleUseCoverage@7");
    expect(reviewWorkflow).toHaveProperty("runReviewEvaluationWorkflowV27");
  });
  it("blocks internal tutor facts from nested player objects and serialized strings", () => {
    expect(() => assertPlayerSafeProjection({ nested: { tutorUseFacts: [] } })).toThrow();
    expect(() => assertPlayerSafeProjection({ text: "TutorUseFacts@1" })).toThrow();
  });
  it("does not let an old review workflow silently consume the new role producer", () => {
    expect(() =>
      alignModule3Inputs({
        basic: {
          schemaVersion: "BasicAnalysisHandoff@9",
          roleEffectiveness: { schemaVersion: "RoleEvidence@8" },
        },
      } as any),
    ).toThrow(/tutor.*explicit.*consumer/i);
  });
  it("uses the bound destination through an explicit new producer while preserving prior results and coefficients", () => {
    const basic = basicFixture.basic as unknown as Parameters<typeof buildRoleEvidence>[0],
      options = {
        topLibraryAccess: true,
        stackInteractions: true,
        lifecycleRoles: true,
        conditionalRoleReferences: true,
        drawScalingReferences: true,
        drawTriggerFactors: true,
      } as const,
      old = buildRoleEvidence(basic, options),
      now = buildRoleEvidence(basic, { ...options, tutorUseFacts: true });
    expect(hash(old)).toBe(basicFixture.oldRole7Hash);
    expect(now.schemaVersion).toBe("RoleEvidence@8");
    expect(now.policyVersion).toBe(old.policyVersion);
    const id = basic.cardFacts.find((c) => c.name === "Vampiric Tutor")!.oracleId;
    expect(old.contributions.some((c) => c.oracleId === id && c.channel === "tutor")).toBe(false);
    expect(
      now.contributions.some(
        (c) => c.oracleId === id && c.channel === "tutor" && c.baseEffectiveness > 0,
      ),
    ).toBe(true);
    expect(now).toHaveProperty("tutorUseFacts");
    expect(old).not.toHaveProperty("tutorUseFacts");
  });
  it("creates source-consistent facts in the declared basic stage and rejects a forged stage", async () => {
    expect(workflow).toHaveProperty("createBasicV9TutorRegistry");
    const registry = (workflow as any).createBasicV9TutorRegistry(),
      node = registry.get("B-01"),
      f = basicFixture.basic,
      raw = {
        snapshot: f.snapshot,
        cardFacts: f.cardFacts,
        intrinsicCapabilities: f.intrinsicCapabilities,
        semanticDependenciesBySource: f.semanticDependenciesBySource,
      },
      output = await node.execute(raw);
    node.validateOutput(raw, output);
    expect(output.basicStage.tutorUseFacts.length).toBeGreaterThan(0);
    expect(output.basicStage.tutorUseFacts).toEqual(
      projectTutorUseFacts({
        cardFacts: raw.cardFacts,
        intrinsicCapabilities: raw.intrinsicCapabilities,
      } as unknown as typeof input),
    );
    const changed = structuredClone(output);
    changed.basicStage.tutorUseFacts = [];
    expect(() => node.validateOutput(raw, changed)).toThrow();
  });
  it("binds top, hand, battlefield and graveyard to the searched object", () => {
    expect(mode("Vampiric Tutor").destination).toBe("library-top");
    expect(mode("Demonic Tutor").destination).toBe("hand");
    expect(mode("Entomb").destination).toBe("graveyard");
    expect(mode("Chord of Calling").destination).toBe("battlefield");
    expect(mode("Vampiric Tutor").destinationBindings[0].locator).toBe(
      "/abilities/0/instructions/2",
    );
  });
  it("retains the source queries instead of dropping a mandatory-search annotation", () => {
    const r = mode("Entomb");
    expect(r.searchZones).toEqual(["library"]);
    expect(r.targets[0].qualifier).toMatch(/mandatory/i);
    expect(r.targets[0].queryPointer).toContain("/queries/");
    expect(r.evidenceIds.length).toBeGreaterThan(0);
  });
  it("retains repeat-use discard and sacrifice payments with their selectors", () => {
    const survival = mode("Survival of the Fittest");
    expect(survival.activationPayments.some((p) => p.kind === "discard" && p.queryBinding)).toBe(
      true,
    );
    expect(survival.activationMana).toBe(1);
    expect(survival.timing).toBe("priority");
    const pod = mode("Birthing Pod");
    expect(pod.activationPayments.some((p) => p.kind === "sacrifice" && p.queryBinding)).toBe(true);
    expect(pod.timing).toBe("sorcery");
  });
  it("keeps symbolic Phyrexian and variable payments distinct from known zero", () => {
    const pod = mode("Birthing Pod");
    expect(pod.activationMana).toBeNull();
    expect(pod.activationManaStatus).toBe("symbolic");
    expect(pod.activationPayments.some((p) => p.kind === "hybrid-mana")).toBe(true);
    expect(mode("Chord of Calling").castingMana).toBeNull();
    expect(mode("Chord of Calling").castingManaStatus).toBe("variable");
    expect(mode("Demonic Tutor").activationMana).toBe(0);
    expect(pod.castingManaStatus).toBe("symbolic");
    expect(pod.castingMana).toBeNull();
    expect(pod.castingCost).toContain("/P");
  });
  it("retains additional casting requirements instead of treating them as resolution benefits", () => {
    expect(
      mode("Diabolic Intent").additionalCastingPayments.some((p) => /sacrifice/i.test(p.statement)),
    ).toBe(true);
  });
  it("retains resolution life loss separately from casting and activation costs", () => {
    const r = mode("Vampiric Tutor");
    expect(r.resolutionObligations.some((o) => o.operation === "lose-life")).toBe(true);
    expect(r.castingMana).toBe(1);
    expect(r.activationPayments).toEqual([]);
  });
  it("does not borrow a different searched object as the destination", () => {
    // Deliberate malformed binding fixture, not new product semantics.
    const source = structuredClone(input),
      id = source.cardFacts.find((f) => f.name === "Vampiric Tutor")!.oracleId,
      c = source.intrinsicCapabilities.cards.find((c) => c.oracleId === id)!,
      a = c.profile.abilities[0] as any;
    a.instructions.find((i: any) => i.operation === "move-zone").queryKeys = ["unrelated"];
    c.profileHash = hash(c.profile);
    for (const b of c.abilities)
      b.definitionId =
        "intrinsic:" +
        hash({
          semanticKey: c.semanticKey,
          profileHash: c.profileHash,
          key: b.key,
          pointer: b.pointer,
        });
    expect(mode("Vampiric Tutor", source).destination).toBeNull();
    expect(mode("Vampiric Tutor", source).reasonCodes).toContain("unbound-search-destination");
  });
  it("does not use card names and rejects detached original evidence", () => {
    const source = structuredClone(input);
    source.cardFacts.forEach((f) => (f.name = "Renamed source"));
    expect(projectTutorUseFacts(source).map((m) => m.destination)).toEqual(
      projectTutorUseFacts(input).map((m) => m.destination),
    );
    source.cardFacts[0].faces[0].abilityLines[0].evidence.excerpt = "Detached";
    expect(() => projectTutorUseFacts(source)).toThrow(/evidence|binding|source/i);
  });
});
