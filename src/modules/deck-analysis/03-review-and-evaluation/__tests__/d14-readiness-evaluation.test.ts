import { sampledReadinessSchema } from "../feasibility/d14-sampled-contracts";
import { describe, expect, it } from "vitest";
import * as d14 from "../feasibility/d14-readiness-evaluation";
import fixture from "../__fixtures__/readiness-window-fixture.json";
import manaFixture from "../__fixtures__/mana-source-fixture.json";
import drawFixture from "../../01-basic-analysis/__fixtures__/draw-hand-fixture.json";
import permissionFixture from "../../01-basic-analysis/__fixtures__/role-mislabel-fixture.json";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  createPinnedRulesReference,
  createWorkspaceArtifactReader,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
import { prepareD14Windows } from "../feasibility/d14-window-evaluation";
type Request = Parameters<typeof d14.evaluateD14ReadinessWindows>[0];
const reader = createWorkspaceArtifactReader(process.cwd());
const reference = createPinnedRulesReference({
  reader,
  manifestPath: "config/policies/comprehensive-rules-2026-09-25.json",
}).reference;
function input(): Request {
  const value = structuredClone(fixture);
  const request = {
    basic: value.basic,
    ledger: value.ledger,
    reference: structuredClone(reference),
    knownComboInput: {
      schemaVersion: "KnownComboWindowInput@1",
      snapshotHash: value.basic.snapshot.contentHash,
      cardFactsHash: hash(value.basic.cardFacts),
      sourceHandoffHash: value.sourceHandoffHash,
      evaluationMode: value.knownCombos.evaluationMode,
      retrieval: value.knownCombos.retrieval,
      routeGroups: value.knownCombos.routeGroups,
    },
    turns: [1, 3, 5],
    openingDraws: 7,
  } as unknown as Request;
  return request;
}
/** Explicit small-population unit counterfactual, not a validated Commander
 * snapshot or a compatible whole-workflow replay. The node validates full input. */
function small(allowBlack: boolean): Request {
  const request = input();
  const candidate = request.knownComboInput.retrieval.candidates.find(
    (candidate) => candidate.sourceRecordId === "742-1295",
  )!;
  const route = request.knownComboInput.routeGroups.routes.find((route) =>
    route.candidateIds.includes(candidate.candidateId),
  )!;
  const selected = new Set([
    ...candidate.components.map((component) => component.oracleId),
    ...request.basic.cardFacts
      .filter((fact) => fact.zone === "command")
      .map((fact) => fact.oracleId),
  ]);
  request.basic.cardFacts = request.basic.cardFacts.filter((fact) => selected.has(fact.oracleId));
  request.basic.intrinsicCapabilities.cards = request.basic.intrinsicCapabilities.cards.filter(
    (card) => selected.has(card.oracleId),
  );
  const island = structuredClone(manaFixture.cases.Island);
  island.cardFacts[0].quantity = 5;
  request.basic.cardFacts.push(...(island.cardFacts as unknown as typeof request.basic.cardFacts));
  request.basic.intrinsicCapabilities.cards.push(
    ...(island.intrinsicCapabilities
      .cards as unknown as typeof request.basic.intrinsicCapabilities.cards),
  );
  const ponder = structuredClone(drawFixture.cases.Ponder);
  ponder.cardFacts[0].quantity = 6;
  request.basic.cardFacts.push(...(ponder.cardFacts as unknown as typeof request.basic.cardFacts));
  request.basic.intrinsicCapabilities.cards.push(
    ...(ponder.intrinsicCapabilities
      .cards as unknown as typeof request.basic.intrinsicCapabilities.cards),
  );
  if (allowBlack) {
    const signet = structuredClone(manaFixture.cases["Arcane Signet"]);
    request.basic.cardFacts.push(
      ...(signet.cardFacts as unknown as typeof request.basic.cardFacts),
    );
    request.basic.intrinsicCapabilities.cards.push(
      ...(signet.intrinsicCapabilities
        .cards as unknown as typeof request.basic.intrinsicCapabilities.cards),
    );
  }
  request.ledger.finalPlan.paths = [];
  request.ledger.comboStatuses = request.ledger.comboStatuses.filter(
    (status) => status.candidateId === candidate.candidateId,
  );
  request.knownComboInput.retrieval.candidates = [candidate];
  request.knownComboInput.routeGroups.routes = [route];
  request.knownComboInput.routeGroups.overlaps = [];
  request.knownComboInput.cardFactsHash = hash(request.basic.cardFacts);
  return request;
}
describe("D-14 original-source starting-frame readiness", () => {
  it("selects bound permission sources through an explicit upgraded action catalog", () => {
    const request = small(true),
      spell = structuredClone(permissionFixture.cases["Jeska's Will"].input) as unknown as Pick<
        Request["basic"],
        "cardFacts" | "intrinsicCapabilities"
      >;
    request.basic.cardFacts.push(...spell.cardFacts);
    request.basic.intrinsicCapabilities.cards.push(...spell.intrinsicCapabilities.cards);
    const selected = prepareD14Windows(request, reader, {
      recognizeOptionalSelfModes: true,
      manaSourcePolicy: "BoundManaSourcePolicy@3",
      resourcePermissions: true,
    });
    expect(selected.permissionSources).toHaveLength(1);
    const source = selected.permissionSources[0];
    expect(
      selected.actionCatalog.some(
        (row) =>
          row.kind === "permission" &&
          row.selectedForExecution &&
          row.definitionId === source.definitionId,
      ),
    ).toBe(true);
    expect(
      prepareD14Windows(request, reader, { recognizeOptionalSelfModes: true }).permissionSources,
    ).toEqual([]);
  });
  it("distinguishes declined pregame choices and self-casting permissions from active background effects", () => {
    const request = input();
    const prepared = prepareD14Windows(request, reader, { recognizeOptionalSelfModes: true });
    expect(prepared.backgroundReasons).toEqual([]);
    expect(
      prepared.actionCatalog
        .filter((use) => use.kind === "background")
        .map((use) => use.reason)
        .sort(),
    ).toEqual(["optional-pregame-placement-declined", "optional-self-casting-mode-not-selected"]);
    const cavern = request.basic.cardFacts.find((fact) => fact.name === "Gemstone Caverns")!;
    cavern.faces[0].abilityLines[0].text += " You lose 1 life.";
    expect(
      prepareD14Windows(request, reader, { recognizeOptionalSelfModes: true }).backgroundReasons,
    ).toContain("unmodeled-background-zone-effect");
  });
  it("consumes exact colored startup costs and does not replace them with a generic MV budget", () => {
    expect(d14).toHaveProperty("evaluateD14ReadinessWindows");
    const unavailable = d14.evaluateD14ReadinessWindows(small(false), reader);
    expect(unavailable.schemaVersion).toBe("JointFeasibilityReport@3");
    expect(unavailable.nodeVersion).toBe("2.1.0");
    expect(unavailable.routes[0].measurementKind).toBe("source-starting-frame");
    expect(unavailable.routes[0].windows.every((point) => point.probability?.value === 0)).toBe(
      true,
    );
  }, 20000);
  it("retains common-policy readiness and source evidence when a legal color source is available", () => {
    const available = d14.evaluateD14ReadinessWindows(small(true), reader);
    // Independent tail enumeration: in the 14-card main population both targets
    // must be seen by observation 12. Signet must be seen by 11, or be the 12th
    // card with at least four Islands available. Exactly 1300/2184 ordered
    // three-card tails satisfy this, including its actual deployment payment.
    expect(available.routes[0].windows.find((point) => point.turn === 5)!.probability).toEqual({
      numerator: "25",
      denominator: "42",
      value: 25 / 42,
    });
    expect(available.routes[0].executionProbability).toBeNull();
    expect(available.readinessPrograms[0].startupPayment.expression).toBe("{U}{U}{B}");
    expect(
      available.calculationResults.every(
        (calculation) => calculation.result.compilerVersion === "ObservedEventFamilyCompiler@1",
      ),
    ).toBe(true);
    expect(available.auxiliaryEventIds.length).toBeGreaterThan(0);
  }, 20000);
  it("keeps unaccepted and unsupported source variants out of positive readiness", () => {
    const request = small(true);
    request.ledger.comboStatuses[0].finalVerdict = "rejected";
    const result = d14.evaluateD14ReadinessWindows(request, reader);
    expect(result.modeledEventIds).toEqual([]);
    expect(
      result.routes[0].windows.every(
        (point) => point.status === "not-accepted" && point.probability === null,
      ),
    ).toBe(true);
  });
  it("rejects stale fact identity and source bindings rather than using an old result", () => {
    const request = small(true);
    request.knownComboInput.cardFactsHash = hash("wrong");
    expect(() => d14.evaluateD14ReadinessWindows(request, reader)).toThrow(/facts|identity/i);
    const source = small(true);
    source.knownComboInput.retrieval.candidates[0].sourceProcedure.contentHash = hash("wrong");
    expect(() => d14.evaluateD14ReadinessWindows(source, reader)).toThrow(/hash|binding/i);
  });
});

it("provides accepted-source setup without invoking exact enumeration", () => {
  expect(d14).toHaveProperty("prepareD14Readiness");
});

it("evaluates accepted source families under an explicitly selected sampling method", () => {
  expect(d14).toHaveProperty("evaluateD14SampledReadiness");
});

const sampledSelection = () => ({
  schemaVersion: "D14SamplingSelection@1",
  method: "declared-policy-sampling",
  seed: "formal-readiness-unit",
  sampleCount: 64,
  confidenceLevel: 0.95,
  intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
  manaSourcePolicy: "BoundManaSourcePolicy@2",
  budget: { perWindowMaximumTransitions: 100000, perWindowMaximumCompilerOperations: 1000000 },
});
it("produces repeatable family estimates and keeps execution outside the measurement", () => {
  const request = small(true);
  request.turns = [5];
  const result = d14.evaluateD14SampledReadiness(request, reader, sampledSelection());
  expect(result.schemaVersion).toBe("JointFeasibilityReport@4");
  expect(result.routes[0].status).toBe("estimated");
  expect(result.windows[0].estimate!.routes.map((row) => row.routeId)).toEqual(
    result.eventFamilies.map((row) => row.eventId).sort(),
  );
  expect(result.windows[0].estimate!.objective.successes).toBeGreaterThan(0);
  expect(result).toEqual(d14.evaluateD14SampledReadiness(request, reader, sampledSelection()));
  expect(result.windows[0]).not.toHaveProperty("executionProbability");
}, 20000);
it("retains rejected routes without generating a probability and fails incomplete sample budgets", () => {
  const request = small(true);
  request.turns = [5];
  request.ledger.comboStatuses[0].finalVerdict = "rejected";
  const result = d14.evaluateD14SampledReadiness(request, reader, sampledSelection());
  expect(result.routes[0].status).toBe("not-accepted");
  expect(result.windows[0].estimate).toBeNull();
  const config = sampledSelection();
  config.budget.perWindowMaximumCompilerOperations = 1;
  expect(() => d14.evaluateD14SampledReadiness(small(true), reader, config)).toThrow(/budget/i);
});

it("rejects forged source projection and sampled input identities", () => {
  const request = small(true);
  request.turns = [5];
  const report = d14.evaluateD14SampledReadiness(request, reader, {
    ...sampledSelection(),
    sampleCount: 8,
  });
  for (const field of ["modelHash", "seedIdentity", "inputHash"] as const) {
    const altered = structuredClone(report);
    altered.windows[0].estimate![field] = hash("foreign");
    expect(sampledReadinessSchema.safeParse(altered).success).toBe(false);
  }
});

it("uses a separate report identity for the declared permission timeline method", () => {
  const request = small(true);
  request.turns = [3];
  const spell = structuredClone(permissionFixture.cases["Jeska's Will"].input) as unknown as Pick<
    Request["basic"],
    "cardFacts" | "intrinsicCapabilities"
  >;
  request.basic.cardFacts.push(...spell.cardFacts);
  request.basic.intrinsicCapabilities.cards.push(...spell.intrinsicCapabilities.cards);
  request.knownComboInput.cardFactsHash = hash(request.basic.cardFacts);
  const selection = {
    ...sampledSelection(),
    sampleCount: 8,
    schemaVersion: "D14SamplingSelection@2",
    manaSourcePolicy: "BoundManaSourcePolicy@3",
    permissionModel: "source-bound-shared-turn@1",
  };
  const report = d14.evaluateD14SampledReadiness(request, reader, selection);
  expect(report.schemaVersion).toBe("JointFeasibilityReport@5");
  expect(report.nodeVersion).toBe("2.5.0");
  expect(
    report.actionCatalog.some((row) => row.kind === "permission" && row.selectedForExecution),
  ).toBe(true);
  expect(report.policyVersion).toBe("D14SampledReadinessPolicy@2");
  expect(report.windows[0].estimate).not.toBeNull();
  const mislabeled = { ...report, schemaVersion: "JointFeasibilityReport@4" };
  expect(sampledReadinessSchema.safeParse(mislabeled).success).toBe(false);
});

import tutorZoneFixture from "../__fixtures__/tutor-access-fixture.json";
import { createSemanticArtifactHash as sourceZoneHash } from "@/lib/workflow/semantic-cache";
import componentFixture from "../__fixtures__/component-deploy-fixture.json";
import componentSupportFixture from "../__fixtures__/route-support-fixture.json";
import componentFreeFixture from "../__fixtures__/free-payment-fixture.json";

/** Source-schema counterfactual only; this is not a generated or audited route. */
function componentSourceRequest() {
  const request = small(false),
    candidate = request.knownComboInput.retrieval.candidates[0],
    procedure = candidate.sourceProcedure,
    body = structuredClone(
      componentFixture.cardFacts.find((fact) => fact.name === "Scroll Rack")!,
    ) as Request["basic"]["cardFacts"][number],
    profile = structuredClone(
      componentFixture.intrinsicCapabilities.cards.find((card) => card.oracleId === body.oracleId)!,
    ) as Request["basic"]["intrinsicCapabilities"]["cards"][number],
    oldOracle = candidate.components[0].oracleId,
    old = candidate.candidateId;
  body.quantity = 1;
  request.basic.cardFacts.push(body);
  request.basic.intrinsicCapabilities.cards.push(profile);
  procedure.uses[0].name = body.name;
  procedure.uses[0].oracleId = { status: "present", value: body.oracleId };
  procedure.uses[0].zoneLocations = { status: "present", value: ["B"] };
  procedure.uses[0].battlefieldCardState = { status: "present", value: "" };
  procedure.manaNeeded = { status: "present", value: "" };
  procedure.easyPrerequisites = { status: "present", value: "" };
  procedure.notablePrerequisites = { status: "present", value: "" };
  procedure.requires = { status: "present", value: [] };
  procedure.description = { status: "present", value: "Declared component-state schema fixture." };
  candidate.components[0] = {
    ...candidate.components[0],
    oracleId: body.oracleId,
    name: body.name,
    sourceName: body.name,
    sourceZoneLocations: procedure.uses[0].zoneLocations,
    sourceUsedFace: procedure.uses[0].usedFace,
    sourceMustBeCommander: procedure.uses[0].mustBeCommander,
  };
  const {
    provenance,
    recordContentHash,
    sourceEvidenceHash: _e,
    contentHash: _c,
    ...sourceBody
  } = procedure;
  procedure.contentHash = sourceZoneHash(sourceBody);
  procedure.sourceEvidenceHash = sourceZoneHash({ ...provenance, recordContentHash });
  candidate.candidateId =
    "combo-candidate:" +
    sourceZoneHash({
      deckSnapshotHash: candidate.deckSnapshotHash,
      sourceContentHash: candidate.sourceContentHash,
      sourceRecordId: procedure.recordId,
      procedureContentHash: procedure.contentHash,
      componentOracleIds: candidate.components.map((card) => card.oracleId),
      templateBindings: candidate.templateBindings,
    });
  const route = request.knownComboInput.routeGroups.routes[0];
  route.components = route.components.map((id) => (id === oldOracle ? body.oracleId : id));
  route.candidateIds = route.candidateIds.map((id) => (id === old ? candidate.candidateId : id));
  request.ledger.comboStatuses[0].candidateId = candidate.candidateId;
  request.ledger.comboStatuses[0].components = request.ledger.comboStatuses[0].components.map(
    (id) => (id === oldOracle ? body.oracleId : id),
  );
  request.knownComboInput.cardFactsHash = hash(request.basic.cardFacts);
  request.turns = [3];
  return request;
}

it("projects a source battlefield component only when its actual deployment program is selected", () => {
  expect(d14).toHaveProperty("prepareD14ComponentReadiness");
  const request = componentSourceRequest(),
    before = hash(request),
    old = d14.prepareD14StartingFrameReadiness(request, reader),
    setup = d14.prepareD14ComponentReadiness(request, reader);
  expect(old.routes.find((route) => route.targetKind === "combo-route")!.reasonCodes).toContain(
    "required-source-battlefield-deployment-not-modeled",
  );
  expect(setup.startingFrames).toHaveLength(1);
  const body = request.basic.cardFacts.find((fact) => fact.name === "Scroll Rack")!;
  expect(
    setup.componentSources.some(
      (source) =>
        setup.cards.find((card) => card.physicalId === source.physicalId)!.oracleId ===
        body.oracleId,
    ),
  ).toBe(true);
  expect(
    setup.actionCatalog.some(
      (row) =>
        row.kind === "component" && row.oracleId === body.oracleId && row.selectedForExecution,
    ),
  ).toBe(true);
  expect(hash(request)).toBe(before);
});

it("consumes actual component deployment in the explicitly selected sampled D14 method", () => {
  const request = componentSourceRequest(),
    selection = {
      ...sampledSelection(),
      schemaVersion: "D14SamplingSelection@7",
      manaSourcePolicy: "BoundManaSourcePolicy@3",
      permissionModel: "source-bound-shared-turn@1",
      tutorModel: "source-bound-permanent-and-spell@1",
      startingFrameModel: "source-bound-starting-frame@2",
      componentModel: "source-bound-inactive-bodies@2",
      sampleCount: 16,
    },
    report = d14.evaluateD14SampledReadiness(request, reader, selection);
  expect(report.schemaVersion).toBe("JointFeasibilityReport@10");
  expect(report.nodeVersion).toBe("2.25.0");
  expect(report.routes.find((route) => route.eventId.startsWith("combo:"))!.status).toBe(
    "estimated",
  );
  expect(
    report.actionCatalog.some((row) => row.kind === "component" && row.selectedForExecution),
  ).toBe(true);
  expect(report.windows[0].estimate!.objective.successes).toBeGreaterThan(0);
  const { componentModel: _m, ...prior } = selection,
    old = d14.evaluateD14SampledReadiness(request, reader, {
      ...prior,
      schemaVersion: "D14SamplingSelection@6",
    });
  expect(old.routes.find((route) => route.eventId.startsWith("combo:"))!.status).toBe(
    "unquantified",
  );
  expect(old.windows[0].estimate).toBeNull();
}, 60000);

it("uses the same deployed component and remaining mana for a declared response", () => {
  const request = componentSourceRequest(),
    fact = structuredClone(
      componentSupportFixture.cardFacts.find((fact) => fact.name === "Dispel")!,
    ) as Request["basic"]["cardFacts"][number],
    profile = structuredClone(
      componentSupportFixture.intrinsicCapabilities.cards.find(
        (card) => card.oracleId === fact.oracleId,
      )!,
    ) as Request["basic"]["intrinsicCapabilities"]["cards"][number];
  fact.quantity = 1;
  request.basic.cardFacts.push(fact);
  request.basic.intrinsicCapabilities.cards.push(profile);
  request.basic.cardFacts.find((card) => card.name === "Scroll Rack")!.quantity = 2;
  request.knownComboInput.cardFactsHash = hash(request.basic.cardFacts);
  request.turns = [5];
  const sampling = {
      ...sampledSelection(),
      schemaVersion: "D14SamplingSelection@7",
      manaSourcePolicy: "BoundManaSourcePolicy@3",
      permissionModel: "source-bound-shared-turn@1",
      tutorModel: "source-bound-permanent-and-spell@1",
      startingFrameModel: "source-bound-starting-frame@2",
      componentModel: "source-bound-inactive-bodies@2",
      sampleCount: 16,
    },
    selection = {
      schemaVersion: "D14SupportSelection@8",
      sampling,
      recoveryModel: "physical-bound-restoration@1",
      sharedSupportModel: "physical-cost-objects@1",
      componentSupportModel: "source-bound-components-with-physical-support@1",
      turns: [5],
      supportScenarios: [
        {
          eventId: "ready:" + request.knownComboInput.retrieval.candidates[0].candidateId,
          sourcePhysicalId: "deck-copy:" + fact.oracleId + ":0",
          definitionId: profile.abilities[0].definitionId,
          scenario: { kind: "counter", threatOracleId: fact.oracleId },
        },
      ],
    },
    report = d14.evaluateD14SupportReadiness(request, reader, selection);
  expect(report.schemaVersion).toBe("ConditionalSupportReadiness@8");
  expect(report.nodeVersion).toBe("2.26.0");
  expect(
    report.actionCatalog.some((row) => row.kind === "component" && row.selectedForExecution),
  ).toBe(true);
  expect(report.windows[0].estimate.objective.successes).toBeGreaterThan(0);
}, 60000);

it("declares deployment of an activated support actor instead of treating its absence as zero probability", () => {
  // Synthetic rules contract, never a product intrinsic profile or audited card.
  const request = componentSourceRequest(),
    fact = structuredClone(
      componentSupportFixture.cardFacts.find((fact) => fact.name === "Dispel")!,
    ) as unknown as Record<string, any>,
    card = structuredClone(
      componentSupportFixture.intrinsicCapabilities.cards.find(
        (card) => card.oracleId === fact.oracleId,
      )!,
    ) as unknown as Record<string, any>,
    oracleId = "00000000-0000-4000-8000-000000000501";
  fact.oracleId = oracleId;
  fact.name = "Synthetic tap responder";
  fact.quantity = 1;
  fact.manaValue = 0;
  fact.faces[0] = {
    ...fact.faces[0],
    name: fact.name,
    manaCost: "{0}",
    manaSymbols: ["{0}"],
    typeLine: "Creature — Construct",
    cardTypes: ["Creature"],
    subtypes: ["Construct"],
    power: "1",
    toughness: "1",
    oracleText: "{U}, {T}: Counter target instant spell.",
  };
  const line = fact.faces[0].abilityLines[0];
  line.kind = "activated";
  line.text = fact.faces[0].oracleText;
  line.evidence = {
    ...line.evidence,
    evidenceId: oracleId + ":synthetic-line:0",
    sourceId: oracleId,
    excerpt: line.text,
  };
  card.oracleId = oracleId;
  card.profile.oracleId = oracleId;
  const ability = card.profile.abilities[0];
  ability.kind = "activated";
  ability.functionScope = { kind: "zones", zones: ["battlefield"] };
  ability.activationTiming = "priority";
  ability.limit = { kind: "none-stated" };
  ability.costs = [
    { kind: "mana", generic: 0, pips: { W: 0, U: 1, B: 0, R: 0, G: 0, C: 0 } },
    { kind: "tap-source" },
  ];
  card.profileHash = hash(card.profile);
  card.semanticKey = hash({
    executionKind: "unit-synthetic-rules-contract",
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
  request.basic.cardFacts.push(fact as Request["basic"]["cardFacts"][number]);
  request.basic.intrinsicCapabilities.cards.push(
    card as Request["basic"]["intrinsicCapabilities"]["cards"][number],
  );
  const threat = structuredClone(
      componentSupportFixture.cardFacts.find((fact) => fact.name === "Dispel")!,
    ) as Request["basic"]["cardFacts"][number],
    threatProfile = structuredClone(
      componentSupportFixture.intrinsicCapabilities.cards.find(
        (card) => card.oracleId === threat.oracleId,
      )!,
    ) as Request["basic"]["intrinsicCapabilities"]["cards"][number];
  threat.quantity = 1;
  request.basic.cardFacts.push(threat);
  request.basic.intrinsicCapabilities.cards.push(threatProfile);
  request.knownComboInput.cardFactsHash = hash(request.basic.cardFacts);
  const sampling = {
      ...sampledSelection(),
      schemaVersion: "D14SamplingSelection@7",
      manaSourcePolicy: "BoundManaSourcePolicy@3",
      permissionModel: "source-bound-shared-turn@1",
      tutorModel: "source-bound-permanent-and-spell@1",
      startingFrameModel: "source-bound-starting-frame@2",
      componentModel: "source-bound-inactive-bodies@2",
    },
    selection = {
      schemaVersion: "D14SupportSelection@8",
      sampling,
      recoveryModel: "physical-bound-restoration@1",
      sharedSupportModel: "physical-cost-objects@1",
      componentSupportModel: "source-bound-components-with-physical-support@1",
      turns: [3],
      supportScenarios: [
        {
          eventId: "ready:" + request.knownComboInput.retrieval.candidates[0].candidateId,
          sourcePhysicalId: "deck-copy:" + oracleId + ":0",
          definitionId: card.abilities[0].definitionId,
          scenario: { kind: "counter", threatOracleId: threat.oracleId },
        },
      ],
    },
    setup = d14.prepareD14SupportReadiness(request, reader, selection).setup;
  expect(setup).toHaveProperty("componentSources");
  expect(
    "componentSources" in setup &&
      setup.componentSources.some(
        (source) =>
          setup.cards.find((card) => card.physicalId === source.physicalId)!.oracleId === oracleId,
      ),
  ).toBe(true);
  expect(
    setup.actionCatalog.some(
      (row) => row.kind === "component" && row.oracleId === oracleId && row.selectedForExecution,
    ),
  ).toBe(true);
  const report = d14.evaluateD14SupportReadiness(request, reader, {
    ...selection,
    sampling: { ...sampling, sampleCount: 16 },
  });
  expect(report.windows[0].estimate.objective.successes).toBeGreaterThan(0);
});
it("deploys the actual commander required by an explicitly bound free response", () => {
  const request = componentSourceRequest();
  for (const source of [componentFixture, componentFreeFixture])
    for (const name of source === componentFixture
      ? ["Thrasios, Triton Hero"]
      : ["Fierce Guardianship", "Force of Will"]) {
      const fact = structuredClone(
          source.cardFacts.find((card) => card.name === name)!,
        ) as Request["basic"]["cardFacts"][number],
        profile = structuredClone(
          source.intrinsicCapabilities.cards.find((card) => card.oracleId === fact.oracleId)!,
        ) as Request["basic"]["intrinsicCapabilities"]["cards"][number];
      fact.quantity = 1;
      request.basic.cardFacts.push(fact);
      request.basic.intrinsicCapabilities.cards.push(profile);
    }
  const commander = request.basic.cardFacts.find((card) => card.name === "Thrasios, Triton Hero")!;
  request.basic.cardFacts = request.basic.cardFacts.filter(
    (card) => card.zone !== "command" || card.oracleId === commander.oracleId,
  );
  request.basic.intrinsicCapabilities.cards = request.basic.intrinsicCapabilities.cards.filter(
    (card) => request.basic.cardFacts.some((fact) => fact.oracleId === card.oracleId),
  );
  request.knownComboInput.cardFactsHash = hash(request.basic.cardFacts);
  const source = request.basic.cardFacts.find((card) => card.name === "Fierce Guardianship")!,
    profile = request.basic.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === source.oracleId,
    )!,
    spell = profile.abilities.find(
      (binding) =>
        profile.profile.abilities[Number(binding.pointer.split("/")[2])].kind === "spell",
    )!,
    alternative = profile.abilities.find((binding) => binding.pointer === "/abilities/0")!,
    sampling = {
      ...sampledSelection(),
      schemaVersion: "D14SamplingSelection@7",
      manaSourcePolicy: "BoundManaSourcePolicy@3",
      permissionModel: "source-bound-shared-turn@1",
      tutorModel: "source-bound-permanent-and-spell@1",
      startingFrameModel: "source-bound-starting-frame@2",
      componentModel: "source-bound-inactive-bodies@2",
    },
    selection = {
      schemaVersion: "D14SupportSelection@8",
      sampling,
      recoveryModel: "physical-bound-restoration@1",
      sharedSupportModel: "physical-cost-objects@1",
      componentSupportModel: "source-bound-components-with-physical-support@1",
      turns: [3],
      supportScenarios: [
        {
          eventId: "ready:" + request.knownComboInput.retrieval.candidates[0].candidateId,
          sourcePhysicalId: "deck-copy:" + source.oracleId + ":0",
          definitionId: spell.definitionId,
          alternativeDefinitionId: alternative.definitionId,
          scenario: {
            kind: "counter",
            threatOracleId: request.basic.cardFacts.find((card) => card.name === "Force of Will")!
              .oracleId,
          },
        },
      ],
    },
    setup = d14.prepareD14SupportReadiness(request, reader, selection).setup;
  expect(
    "componentSources" in setup &&
      setup.componentSources.some(
        (source) =>
          setup.cards.find((card) => card.physicalId === source.physicalId)?.oracleId ===
          commander.oracleId,
      ),
  ).toBe(true);
});
/** Isolated source-schema mutation, never an independently accepted combo. */
function graveyardSourceRequest() {
  const request = small(true),
    candidate = request.knownComboInput.retrieval.candidates[0],
    procedure = candidate.sourceProcedure;
  procedure.uses[0].zoneLocations = { status: "present", value: ["G"] };
  candidate.components[0].sourceZoneLocations = procedure.uses[0].zoneLocations;
  const {
    provenance,
    recordContentHash,
    sourceEvidenceHash: _e,
    contentHash: _c,
    ...body
  } = procedure;
  procedure.contentHash = sourceZoneHash(body);
  procedure.sourceEvidenceHash = sourceZoneHash({ ...provenance, recordContentHash });
  const old = candidate.candidateId;
  candidate.candidateId =
    "combo-candidate:" +
    sourceZoneHash({
      deckSnapshotHash: candidate.deckSnapshotHash,
      sourceContentHash: candidate.sourceContentHash,
      sourceRecordId: procedure.recordId,
      procedureContentHash: procedure.contentHash,
      componentOracleIds: candidate.components.map((card) => card.oracleId),
      templateBindings: candidate.templateBindings,
    });
  request.knownComboInput.routeGroups.routes[0].candidateIds =
    request.knownComboInput.routeGroups.routes[0].candidateIds.map((id) =>
      id === old ? candidate.candidateId : id,
    );
  request.ledger.comboStatuses[0].candidateId = candidate.candidateId;
  const source = tutorZoneFixture.cardFacts.find((card) => card.name === "Entomb")!,
    profile = tutorZoneFixture.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === source.oracleId,
    )!;
  request.basic.cardFacts.push(structuredClone(source) as Request["basic"]["cardFacts"][number]);
  request.basic.intrinsicCapabilities.cards.push(
    structuredClone(profile) as Request["basic"]["intrinsicCapabilities"]["cards"][number],
  );
  request.knownComboInput.cardFactsHash = hash(request.basic.cardFacts);
  request.turns = [5];
  return request;
}
it("projects source-specific graveyard requirements into a separately selected D14 method", () => {
  expect(d14).toHaveProperty("prepareD14StartingFrameReadiness");
  const request = graveyardSourceRequest(),
    setup = d14.prepareD14StartingFrameReadiness(request, reader);
  expect(setup.startingFrames).toHaveLength(1);
  expect(setup.events.some((event) => event.slots.some((slot) => slot.zone === "graveyard"))).toBe(
    true,
  );
  const selection = {
      ...sampledSelection(),
      schemaVersion: "D14SamplingSelection@6",
      manaSourcePolicy: "BoundManaSourcePolicy@3",
      permissionModel: "source-bound-shared-turn@1",
      tutorModel: "source-bound-permanent-and-spell@1",
      startingFrameModel: "source-bound-starting-frame@2",
      sampleCount: 16,
    },
    before = hash(request),
    report = d14.evaluateD14SampledReadiness(request, reader, selection);
  expect(report.schemaVersion).toBe("JointFeasibilityReport@9");
  expect(report.nodeVersion).toBe("2.18.0");
  expect(report.routes[0].status).toBe("estimated");
  expect(report.windows[0].estimate!.objective.successes).toBeGreaterThan(0);
  expect(hash(request)).toBe(before);
  const { startingFrameModel: _z, ...prior } = selection;
  const oldReport = d14.evaluateD14SampledReadiness(request, reader, {
    ...prior,
    schemaVersion: "D14SamplingSelection@5",
  });
  expect(oldReport.routes[0].status).toBe("unquantified");
  expect(oldReport.windows[0].estimate).toBeNull();
}, 60000);
