import { describe, expect, it } from "vitest";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { projectResourceAccessModes } from "../roles/modes/resource-access-modes";
import * as accessProjection from "../roles/modes/resource-access-modes";
import { buildRoleEvidence } from "../roles/role-evidence";
import { extractBasicStageV2 } from "../basic-v2";
import sourceFixture from "../__fixtures__/role-mislabel-fixture.json";
import expectations from "../__fixtures__/resource-access-fixture.json";
import modalSource from "../../03-review-and-evaluation/__fixtures__/modal-source-fixture.json";
import libraryFixture from "../__fixtures__/top-library-source-fixture.json";
import * as basicWorkflows from "../workflow-v2";
import {
  compileWorkflow,
  executeWorkflow,
  FrozenClock,
  InMemoryRunStore,
  InMemoryCheckpointStore,
} from "@/lib/workflow/engine";
import { extractCardFactsV2 } from "@/modules/data-foundation/card-facts-v2";
import { collectIntrinsicFacts } from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import type { ResolvedDeckCard, ResolvedDeckDraft } from "@/lib/workflow/contracts";
import { basicAnalysisHandoffV9Schema } from "../basic-v2";
import { buildRoleUseCoverage } from "../../03-review-and-evaluation/kernel/calculation-coverage";

function fixture() {
  const profile = {
    abilities: [
      {
        abilityKey: "a0",
        kind: "spell",
        origin: { faceIndex: 0, lineIndexes: [0] },
        functionScope: { kind: "zones", zones: ["stack"] },
        conditions: [] as Array<{ statement: string }>,
        queries: [
          {
            queryKey: "q0",
            kind: "objects",
            location: { kind: "zone", zone: "library" },
            selection: "all",
            perspective: "you",
            qualifier: "top three cards of your library",
          },
          {
            queryKey: "q1",
            kind: "objects",
            location: { kind: "zone", zone: "exile" },
            selection: "referenced-object",
            perspective: "you",
            qualifier: "cards exiled this way",
          },
        ],
        quantities: [{ quantityKey: "v0", kind: "constant", value: 3 }],
        instructions: [
          {
            operation: "move-zone",
            statement: "Exile the top three cards of your library.",
            queryKeys: ["q0"],
            quantityKeys: ["v0"],
            duration: "one-shot",
          },
          {
            operation: "play-permission",
            statement: "You may play those exiled cards this turn.",
            queryKeys: ["q1"],
            quantityKeys: [] as string[],
            duration: "end-of-turn",
          },
        ],
      },
    ],
  };
  const input = {
    cardFacts: [
      {
        oracleId: "synthetic-resource",
        faces: [
          {
            faceIndex: 0,
            manaCost: "{1}{R}",
            abilityLines: [
              {
                lineIndex: 0,
                text: "Exile the top three cards of your library. You may play those cards this turn.",
                evidence: { evidenceId: "source-line" },
              },
            ],
          },
        ],
      },
    ],
    intrinsicCapabilities: {
      cards: [
        {
          oracleId: "synthetic-resource",
          profile,
          profileHash: hash(profile),
          semanticKey: hash("synthetic-source"),
          abilities: [{ key: "a0", pointer: "/abilities/0", definitionId: "" }],
        },
      ],
    },
  };
  rebind(input);
  return input;
}
function rebind(input: ReturnType<typeof fixture>) {
  const card = input.intrinsicCapabilities.cards[0];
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
}

function topLibraryFixture() {
  const input = fixture(),
    ability = input.intrinsicCapabilities.cards[0].profile.abilities[0];
  ability.kind = "static";
  ability.functionScope.zones = ["battlefield"];
  ability.queries = [
    {
      queryKey: "q0",
      kind: "objects",
      location: { kind: "zone", zone: "library" },
      selection: "all",
      perspective: "you",
      qualifier: "the top card of your library",
    },
  ];
  ability.quantities = [];
  ability.instructions = [
    {
      operation: "play-permission",
      statement: "You may play the top card of your library.",
      queryKeys: ["q0"],
      quantityKeys: [],
      duration: "while-source-battlefield",
    },
  ];
  input.cardFacts[0].faces[0].abilityLines[0].text = "You may play the top card of your library.";
  rebind(input);
  return input;
}

it("provides an explicit source-bound top-library projection without changing exile projection", () => {
  expect(accessProjection).toHaveProperty("projectTopLibraryAccessModes");
});

it("records continuous top-card access without claiming a fixed card count or extra land plays", () => {
  const input = topLibraryFixture(),
    before = hash(input);
  const [mode] = accessProjection.projectTopLibraryAccessModes(input);
  expect(mode.accessPattern).toBe("continuous-top");
  expect(mode.maximumUsesPerResolution).toBeNull();
  expect(mode.permissions[0]).toMatchObject({
    permission: "play",
    castingPayment: "normal-cost",
    allowsLandPlay: true,
  });
  expect(mode.runtimePrerequisites).toContain("top-card-may-block-further-access");
  expect(mode.runtimePrerequisites).toContain("normal-land-play-limit");
  expect(hash(input)).toBe(before);
  input.cardFacts[0].faces[0].abilityLines[0].text = "Creatures you control have haste.";
  expect(accessProjection.projectTopLibraryAccessModes(input)[0].status).toBe("requires-state");
});

it("binds a one-card look-and-cast permission to its actual resolution", () => {
  const input = topLibraryFixture(),
    ability = input.intrinsicCapabilities.cards[0].profile.abilities[0];
  ability.kind = "triggered";
  ability.instructions = [
    {
      operation: "look-select",
      statement: "Look at the top card of your library.",
      queryKeys: ["q0"],
      quantityKeys: [],
      duration: "one-shot",
    },
    {
      operation: "cast-permission",
      statement: "You may cast that card during resolution.",
      queryKeys: ["q0"],
      quantityKeys: [],
      duration: "one-shot",
    },
    {
      operation: "alternative-cost",
      statement: "You may cast that card without paying its mana cost.",
      queryKeys: ["q0"],
      quantityKeys: [],
      duration: "one-shot",
    },
  ];
  input.cardFacts[0].faces[0].abilityLines[0].text =
    "Whenever you perform the declared event, look at the top card of your library. You may cast it without paying its mana cost.";
  rebind(input);
  const [mode] = accessProjection.projectTopLibraryAccessModes(input);
  expect(mode.accessPattern).toBe("one-shot-top");
  expect(mode.maximumUsesPerResolution).toBe(1);
  expect(mode.permissions[0]).toMatchObject({
    permission: "cast",
    castingPayment: "without-mana-cost",
    allowsLandPlay: false,
  });
  expect(mode.lookLocators).toEqual(["/abilities/0/instructions/0"]);
  expect(mode.permissions[0].paymentLocators).toEqual(["/abilities/0/instructions/2"]);
});

it("keeps life-for-mana payment query-bound and groups compatible permissions into one physical top stream", () => {
  const input = topLibraryFixture(),
    ability = input.intrinsicCapabilities.cards[0].profile.abilities[0];
  ability.queries.push({ ...structuredClone(ability.queries[0]), queryKey: "q1" });
  Object.assign(ability.queries[0], {
    objects: { anyOf: [{ allOf: [{ kind: "card-type", operator: "is", value: "Land" }] }] },
  });
  Object.assign(ability.queries[1], {
    objects: { anyOf: [{ allOf: [{ kind: "card-type", operator: "is-not", value: "Land" }] }] },
  });
  ability.instructions = [
    {
      operation: "play-permission",
      statement: "You may play lands from the top of your library.",
      queryKeys: ["q0"],
      quantityKeys: [],
      duration: "while-source-battlefield",
    },
    {
      operation: "cast-permission",
      statement: "You may cast spells from the top of your library.",
      queryKeys: ["q1"],
      quantityKeys: [],
      duration: "while-source-battlefield",
    },
    {
      operation: "alternative-cost",
      statement:
        "If you cast a spell this way, pay life equal to its mana value rather than pay its mana cost.",
      queryKeys: ["q1"],
      quantityKeys: ["v0"],
      duration: "while-source-battlefield",
    },
  ];
  Object.assign(ability, {
    quantities: [{ quantityKey: "v0", kind: "mana-value", queryKey: "q1" }],
  });
  input.cardFacts[0].faces[0].abilityLines[0].text =
    "You may play lands and cast spells from the top of your library. If you cast a spell this way, pay life equal to its mana value rather than pay its mana cost.";
  rebind(input);
  const modes = accessProjection.projectTopLibraryAccessModes(input);
  expect(modes).toHaveLength(1);
  expect(modes[0].permissions).toHaveLength(2);
  expect(modes[0].permissions[0].castingPayment).toBe("normal-cost");
  expect(modes[0].permissions[1].castingPayment).toBe("pay-life-equal-mana-value");
  ability.instructions[2].queryKeys = ["q0"];
  rebind(input);
  expect(
    accessProjection.projectTopLibraryAccessModes(input)[0].permissions[1].castingPayment,
  ).toBe("unresolved");
});

it("does not confuse exile-then-cast with direct library access and rejects a stale source", () => {
  expect(accessProjection.projectTopLibraryAccessModes(fixture())).toEqual([]);
  const input = topLibraryFixture();
  input.intrinsicCapabilities.cards[0].profileHash = hash("stale");
  expect(() => accessProjection.projectTopLibraryAccessModes(input)).toThrow(/binding/i);
});

it.each(Object.entries(libraryFixture.cases))(
  "retains %s as an explicit new intrinsic role record while preserving legacy evidence",
  (_name, entry) => {
    const input = entry.input as unknown as Parameters<typeof extractBasicStageV2>[0];
    const oldStage = extractBasicStageV2(input, "bound-hand-draw"),
      before = hash(input);
    const old = buildRoleEvidence({ ...input, ...oldStage });
    const stage = extractBasicStageV2(input, "bound-library-access"),
      evidence = buildRoleEvidence({ ...input, ...stage }, { topLibraryAccess: true });
    expect(old.schemaVersion).toBe("RoleEvidence@1");
    expect(old.topLibraryAccessModes).toBeUndefined();
    expect(evidence.schemaVersion).toBe("RoleEvidence@2");
    expect(stage.topLibraryAccessModes).toEqual(evidence.topLibraryAccessModes);
    expect(evidence.topLibraryAccessModes).toHaveLength(1);
    const mode = evidence.topLibraryAccessModes![0];
    expect(mode.status).toBe("bound");
    expect(mode.profileHash).toBe(entry.source.profileHash);
    expect(evidence.contributions.filter((row) => row.modeId === mode.modeId)).toHaveLength(1);
    const coverage = buildRoleUseCoverage({
      cardFacts: input.cardFacts,
      roleEffectiveness: evidence,
    });
    expect(
      coverage.uses.filter(
        (use) => use.kind === "top-library-mode" && use.oracleId === mode.oracleId,
      ),
    ).toHaveLength(1);
    expect(
      evidence.contributions.some(
        (row) =>
          row.channel === "filtering" &&
          row.definitionId === mode.definitionId &&
          mode.lookLocators.includes(row.locator),
      ),
    ).toBe(false);
    expect(
      stage.capabilityFeatures.fineRoles!.some(
        (row) => row.oracleId === entry.source.oracleId && row.fineRole === "topdeck-play",
      ),
    ).toBe(true);
    expect(buildRoleEvidence({ ...input, ...oldStage })).toEqual(old);
    expect(hash(input)).toBe(before);
  },
);

it("offers a separate declaration and producer registry for top-library role evidence", () => {
  expect(basicWorkflows).toHaveProperty("BASIC_WORKFLOW_V9_LIBRARY");
  expect(basicWorkflows).toHaveProperty("createBasicV9LibraryRegistry");
  const registry = basicWorkflows.createBasicV9LibraryRegistry();
  expect(registry.get("B-01")!.manifest.version).toBe("2.6.0");
  expect(registry.get("B-01")!.manifest.outputSchema).toBe("BasicExtractedStageV2@4");
  expect(registry.get("B-02")!.manifest.version).toBe("2.6.0");
  expect(basicWorkflows.createBasicV9Registry().get("B-01")!.manifest.version).toBe("2.5.0");
});

it("runs the new top-library producer through the complete declared basic workflow", async () => {
  // Synthetic offline contracts; this is neither product semantic generation nor a model Gate.
  const card = (
    oracleId: string,
    name: string,
    typeLine: string,
    cost: string | null,
    quantity: number,
    oracleText: string,
  ): ResolvedDeckCard => ({
    oracleId,
    name,
    layout: "normal",
    typeLine,
    manaCost: cost,
    manaValue: cost ? 2 : 0,
    quantity,
    oracleText,
    colors: ["R"],
    colorIdentity: ["R"],
    producedMana: typeLine.includes("Land") ? ["R"] : [],
    keywords: [],
    power: null,
    toughness: null,
    loyalty: null,
    legalities: { commander: "legal" },
    faceData: [
      {
        name,
        typeLine,
        manaCost: cost,
        oracleText,
        colors: ["R"],
        power: null,
        toughness: null,
        loyalty: null,
      },
    ],
  });
  const commander = card(
      "synthetic-top-commander",
      "Synthetic Commander",
      "Legendary Creature",
      "{1}{R}",
      1,
      "",
    ),
    source = card(
      "synthetic-resource",
      "Synthetic Library Access",
      "Artifact",
      "{1}{R}",
      1,
      "You may play the top card of your library.",
    ),
    land = card("synthetic-basic", "Synthetic Basic", "Basic Land — Mountain", null, 98, "");
  const draft: ResolvedDeckDraft = {
    name: "Synthetic Library Workflow",
    commanders: [commander],
    mainboard: [source, land],
    source: { kind: "text" },
    unresolvedCardNames: [],
    ambiguousCardNames: [],
  };
  const snapshot = {
    snapshotId: "snapshot:" + hash(draft),
    contentHash: hash(draft),
    name: draft.name,
    commanders: [{ ...commander, zone: "command" as const }],
    mainboard: [source, land].map((card) => ({ ...card, zone: "main" as const })),
    source: draft.source,
    cardDataVersion: "synthetic-top-data@1",
    policyVersion: "synthetic-commander@1",
    dataVersions: { cardData: "synthetic-top-data@1", commanderPolicy: "synthetic-commander@1" },
    createdAt: "2026-12-07T00:00:00Z",
  };
  const facts = collectIntrinsicFacts(extractCardFactsV2(snapshot, "1.3.0")),
    top = topLibraryFixture().intrinsicCapabilities.cards[0].profile.abilities[0];
  Object.assign(top.queries[0], {
    relation: "owned-by",
    objects: { anyOf: [{ allOf: [{ kind: "object-kind", value: "card" }] }] },
  });
  const cards = [commander, source, land].map((card) => {
    const abilities =
      card.oracleId === source.oracleId
        ? [
            {
              ...top,
              ruleNumbers: [],
              instructions: top.instructions.map((instruction, index) => ({
                ...instruction,
                clauseKey: "c" + index,
              })),
            },
          ]
        : [];
    const profile = {
        schemaVersion: "RuleAlignedIntrinsicProfile@3",
        oracleId: card.oracleId,
        abilities,
        ruleProcedures: [],
        unmodeledLines: [],
      },
      profileHash = hash(profile),
      semanticKey = hash({ card: card.oracleId, fixture: "synthetic-top" });
    return {
      oracleId: card.oracleId,
      sourceId: "synthetic-test",
      factsHash: hash(facts.find((fact) => fact.oracleId === card.oracleId)),
      semanticKey,
      profileHash,
      profile,
      profileSchemaVersion: "RuleAlignedIntrinsicProfile@3",
      grammarVersion: "rule-aligned-declarations@1",
      producerVersion: "synthetic",
      auditVersion: "synthetic",
      abilities: abilities.map((ability, index) => ({
        key: ability.abilityKey,
        pointer: "/abilities/" + index,
        definitionId:
          "intrinsic:" +
          hash({
            semanticKey,
            profileHash,
            key: ability.abilityKey,
            pointer: "/abilities/" + index,
          }),
      })),
      ruleProcedures: [],
    };
  });
  const input = {
    draft,
    snapshot,
    commanderPolicy: {
      version: "synthetic-commander@1",
      format: "commander",
      effectiveFrom: "2026-01-01T00:00:00Z",
      effectiveThrough: null,
      deckSize: 100,
      maximumCommanders: 2,
      bannedOracleIds: [],
    },
    evaluatedAt: "2026-12-07T00:00:00Z",
    extractorVersion: "1.3.0",
    intrinsicCapabilities: {
      schemaVersion: "IntrinsicCapabilitySet@1",
      label: "Agent Fixture",
      executionKind: "codex-agent-fixture",
      semanticSnapshotId: hash("synthetic-semantic"),
      receiptHash: hash("synthetic-receipt"),
      executionProof: false,
      productionPublished: false,
      consumer: { id: "basic-analysis", version: "2" },
      cards,
    },
    semanticDependenciesBySource: {},
    manaModel: "land-only",
    manaPolicyVersion: "mana-v2@2.3.0",
    cardScores: undefined,
  };
  const services = () => ({
    clock: new FrozenClock("2026-12-07T00:00:00Z"),
    runs: new InMemoryRunStore(),
    checkpoints: new InMemoryCheckpointStore(),
  });
  const before = hash(input),
    registry = basicWorkflows.createBasicV9LibraryRegistry();
  const result = await executeWorkflow(
    compileWorkflow(basicWorkflows.BASIC_WORKFLOW_V9_LIBRARY, registry),
    input,
    services(),
  );
  const handoff = basicAnalysisHandoffV9Schema.parse(result.values.basicHandoff);
  expect(handoff.roleEffectiveness.schemaVersion).toBe("RoleEvidence@2");
  expect(handoff.roleEffectiveness.topLibraryAccessModes).toHaveLength(1);
  expect(
    handoff.capabilityFeatures.fineRoles!.some(
      (role) => role.oracleId === source.oracleId && role.fineRole === "topdeck-play",
    ),
  ).toBe(true);
  const old = await executeWorkflow(
    compileWorkflow(basicWorkflows.BASIC_WORKFLOW_V9, basicWorkflows.createBasicV9Registry()),
    input,
    services(),
  );
  expect(
    basicAnalysisHandoffV9Schema.parse(old.values.basicHandoff).roleEffectiveness.schemaVersion,
  ).toBe("RoleEvidence@1");
  expect(hash(input)).toBe(before);
  const b01 = registry.get("B-01")!,
    b01Input = {
      snapshot,
      cardFacts: result.values.cardFacts,
      intrinsicCapabilities: input.intrinsicCapabilities,
      semanticDependenciesBySource: {},
    };
  expect(b01.validateOutput).toBeTypeOf("function");
  b01.validateOutput!(b01Input, { basicStage: result.values.basicStage });
  const forgedStage = structuredClone(result.values.basicStage) as NonNullable<
    Parameters<typeof import("../basic-v2").assembleBasicAnalysisHandoffV9>[0]
  >["basicStage"];
  forgedStage.topLibraryAccessModes![0].permissions[0].castingPayment = "without-mana-cost";
  expect(() => b01.validateOutput!(b01Input, { basicStage: forgedStage })).toThrow(
    /source|projection|current/i,
  );
  const forged = structuredClone(handoff);
  forged.roleEffectiveness.topLibraryAccessModes![0].permissions[0].castingPayment =
    "without-mana-cost";
  expect(basicAnalysisHandoffV9Schema.safeParse(forged).success).toBe(false);
}, 30000);

describe("source-bound non-hand resource access", () => {
  it.each(expectations.cases)(
    "retains the printed rule properties of $name in the internal handoff",
    (entry) => {
      const prepare = () => {
        if (entry.source === "modal")
          return modalSource as unknown as Parameters<typeof buildRoleEvidence>[0];
        const selected = (
          sourceFixture.cases as unknown as Record<
            string,
            { input: Parameters<typeof extractBasicStageV2>[0] }
          >
        )[entry.name].input;
        const stage = extractBasicStageV2(selected, "bound-hand-draw");
        expect(stage.resourceAccessModes).toEqual(projectResourceAccessModes(selected));
        expect(extractBasicStageV2(selected).resourceAccessModes).toBeUndefined();
        return { ...selected, ...stage };
      };
      const input = prepare(),
        evidence = buildRoleEvidence(input);
      expect(evidence.resourceAccessModes).toHaveLength(1);
      expect(evidence.resourceAccessModes[0]).toMatchObject(entry.expected);
    },
  );
  it("retains nominal card capacity, action, zone, duration and payment separately from hand draw", () => {
    const input = fixture(),
      before = hash(input),
      [mode] = projectResourceAccessModes(input);
    expect(mode).toMatchObject({
      permission: "play",
      sourceZones: ["exile"],
      allowsLandPlay: true,
      nominalCardsExiled: 3,
      nominalAccessibleCards: 3,
      cardinalityStatus: "fixed-capacity",
      duration: "end-of-turn",
      castingPayment: "normal-cost",
      sourceLocators: ["/abilities/0/instructions/0"],
    });
    expect(mode.quantityRefs).toContain("/abilities/0/quantities/0");
    expect(mode.evidenceIds).toEqual(["source-line"]);
    expect(hash(input)).toBe(before);
  });
  it("does not turn permission to play lands into extra land drops", () => {
    const [mode] = projectResourceAccessModes(fixture());
    expect(mode.runtimePrerequisites).toContain("land-play-limit");
    expect(mode.runtimePrerequisites).toContain("casting-payment");
  });
  it("distinguishes cast-only permission from play permission", () => {
    const input = fixture(),
      a = input.intrinsicCapabilities.cards[0].profile.abilities[0];
    a.instructions[1].operation = "cast-permission";
    rebind(input);
    expect(projectResourceAccessModes(input)[0]).toMatchObject({
      permission: "cast",
      allowsLandPlay: false,
    });
  });
  it("retains an explicit nonland selector even when the permission uses play", () => {
    const input = fixture(),
      a = input.intrinsicCapabilities.cards[0].profile.abilities[0];
    Object.assign(a.queries[1], {
      objects: { anyOf: [{ allOf: [{ kind: "card-type", operator: "is-not", value: "Land" }] }] },
    });
    rebind(input);
    const [mode] = projectResourceAccessModes(input);
    expect(mode.allowsLandPlay).toBe(false);
    expect(mode.runtimePrerequisites).not.toContain("land-play-limit");
  });
  it("distinguishes casting during resolution from an until-end-of-turn permission", () => {
    const input = fixture(),
      a = input.intrinsicCapabilities.cards[0].profile.abilities[0];
    expect(projectResourceAccessModes(input)[0].timingPermission).toBe("normal-timing");
    a.instructions[1].operation = "cast-permission";
    a.instructions[1].duration = "one-shot";
    rebind(input);
    const [mode] = projectResourceAccessModes(input);
    expect(mode.timingPermission).toBe("resolution-step");
    expect(mode.runtimePrerequisites).not.toContain("normal-timing");
    expect(mode.runtimePrerequisites).toContain("permission-resolution-step");
  });
  it("limits a chosen-card permission using the bound choice rather than the exile depth", () => {
    const input = fixture(),
      a = input.intrinsicCapabilities.cards[0].profile.abilities[0];
    a.quantities.push({ quantityKey: "v1", kind: "constant", value: 1 });
    a.queries[1].selection = "chosen";
    a.instructions.splice(1, 0, {
      operation: "choice",
      statement: "Choose one of those exiled cards.",
      queryKeys: ["q1"],
      quantityKeys: ["v1"],
      duration: "one-shot",
    });
    rebind(input);
    const [mode] = projectResourceAccessModes(input);
    expect(mode.nominalCardsExiled).toBe(3);
    expect(mode.nominalAccessibleCards).toBe(1);
    expect(mode.selectionLocators).toEqual(["/abilities/0/instructions/1"]);
  });
  it("keeps zero capacity known and variable capacity unresolved", () => {
    const input = fixture(),
      a = input.intrinsicCapabilities.cards[0].profile.abilities[0];
    a.quantities[0].value = 0;
    a.instructions[0].statement = "Exile the top 0 cards of your library.";
    rebind(input);
    expect(projectResourceAccessModes(input)[0]).toMatchObject({
      nominalAccessibleCards: 0,
      cardinalityStatus: "fixed-capacity",
    });
    a.quantities[0].kind = "variable";
    rebind(input);
    expect(projectResourceAccessModes(input)[0]).toMatchObject({
      nominalAccessibleCards: null,
      cardinalityStatus: "unresolved",
    });
  });
  it("requires a unique source before attributing an exile count", () => {
    const input = fixture(),
      a = input.intrinsicCapabilities.cards[0].profile.abilities[0];
    a.instructions.unshift({ ...a.instructions[0] });
    rebind(input);
    const [mode] = projectResourceAccessModes(input);
    expect(mode.nominalAccessibleCards).toBeNull();
    expect(mode.reasonCodes).toContain("ambiguous-exile-source");
  });
  it("does not borrow an unrelated unique exile instruction as the permission's card pool", () => {
    const input = fixture(),
      a = input.intrinsicCapabilities.cards[0].profile.abilities[0];
    a.queries[1].selection = "target";
    a.queries[1].qualifier = "target card already in exile";
    a.instructions[1].statement = "You may cast that targeted card from exile this turn.";
    rebind(input);
    expect(projectResourceAccessModes(input)[0]).toMatchObject({
      nominalAccessibleCards: null,
      cardinalityStatus: "unresolved",
    });
  });
  it("keeps each-player capacity symbolic instead of assuming four successful libraries", () => {
    const input = fixture(),
      a = input.intrinsicCapabilities.cards[0].profile.abilities[0];
    a.queries.forEach((query) => {
      query.perspective = "each-player";
    });
    a.instructions[0].statement =
      "Each player exiles cards from the top of their library until they exile a nonland card.";
    a.instructions[0].quantityKeys = [];
    rebind(input);
    expect(projectResourceAccessModes(input)[0]).toMatchObject({
      nominalAccessibleCards: null,
      cardinalityStatus: "per-player-upper-bound",
      perPlayerMaximum: 1,
    });
  });
  it.each(["each-player", "each-opponent"])(
    "does not treat a per-library quantity as a deck-wide quantity for %s",
    (perspective) => {
      const input = fixture(),
        a = input.intrinsicCapabilities.cards[0].profile.abilities[0];
      a.queries.forEach((query) => {
        query.perspective = perspective;
      });
      rebind(input);
      expect(projectResourceAccessModes(input)[0]).toMatchObject({
        nominalCardsExiled: null,
        nominalAccessibleCards: null,
        cardinalityStatus: "per-player-upper-bound",
        playerScope: perspective,
        perPlayerMaximum: 3,
      });
    },
  );
  it("does not read a permission's mana-value quantity as its card count", () => {
    const input = fixture(),
      a = input.intrinsicCapabilities.cards[0].profile.abilities[0];
    a.quantities.push({ quantityKey: "v1", kind: "constant", value: 1 });
    a.instructions[1].quantityKeys = ["v1"];
    a.instructions[1].statement = "You may cast those exiled cards with mana value 1 or less.";
    rebind(input);
    expect(projectResourceAccessModes(input)[0].nominalAccessibleCards).toBe(3);
  });
  it("does not read a source mana-value threshold as the number of exiled cards", () => {
    const input = fixture(),
      a = input.intrinsicCapabilities.cards[0].profile.abilities[0];
    a.instructions[0].statement =
      "Exile the top card of your library if its mana value is 3 or less.";
    rebind(input);
    const [mode] = projectResourceAccessModes(input);
    expect(mode.nominalAccessibleCards).toBeNull();
    expect(mode.reasonCodes).toContain("source-card-count-conflict");
  });
  it("binds free casting to the same access object rather than an unrelated alternative payment", () => {
    const input = fixture(),
      a = input.intrinsicCapabilities.cards[0].profile.abilities[0];
    a.instructions.push({
      operation: "alternative-cost",
      statement: "Cast those exiled spells without paying their mana costs.",
      queryKeys: ["q1"],
      quantityKeys: [],
      duration: "one-shot",
    });
    rebind(input);
    expect(projectResourceAccessModes(input)[0].castingPayment).toBe("without-mana-cost");
    a.instructions[2].queryKeys = ["q0"];
    rebind(input);
    expect(projectResourceAccessModes(input)[0].castingPayment).toBe("unresolved");
  });
  it("retains a free payment stated directly in the bound permission", () => {
    const input = fixture(),
      a = input.intrinsicCapabilities.cards[0].profile.abilities[0];
    a.instructions[1].statement =
      "You may cast those exiled cards without paying their mana costs.";
    rebind(input);
    expect(projectResourceAccessModes(input)[0].castingPayment).toBe("without-mana-cost");
  });
  it("retains conditions and source timing instead of asserting an extra trigger or free access", () => {
    const input = fixture(),
      a = input.intrinsicCapabilities.cards[0].profile.abilities[0];
    a.conditions.push({ statement: "Applies if this mode was chosen." });
    rebind(input);
    const [mode] = projectResourceAccessModes(input);
    expect(mode.conditionRefs).toEqual(["/abilities/0/conditions/0"]);
    expect(mode.conditionStatements).toEqual([a.conditions[0].statement]);
    expect(mode.functionScope).toEqual(a.functionScope);
  });
  it("rejects forged profile, definition and face bindings", () => {
    const badProfile = fixture();
    badProfile.intrinsicCapabilities.cards[0].profileHash = hash("foreign");
    expect(() => projectResourceAccessModes(badProfile)).toThrow(/binding/i);
    const badDefinition = fixture();
    badDefinition.intrinsicCapabilities.cards[0].abilities[0].definitionId = "foreign";
    expect(() => projectResourceAccessModes(badDefinition)).toThrow(/binding/i);
    const badFace = fixture();
    badFace.intrinsicCapabilities.cards[0].profile.abilities[0].origin.faceIndex = 1;
    rebind(badFace);
    expect(() => projectResourceAccessModes(badFace)).toThrow(/face|binding/i);
  });
  it("ignores unrelated permission areas and malformed non-permission declarations", () => {
    const input = fixture(),
      a = input.intrinsicCapabilities.cards[0].profile.abilities[0];
    a.instructions[1].operation = "continuous-rule-modification";
    rebind(input);
    expect(projectResourceAccessModes(input)).toEqual([]);
  });
});
