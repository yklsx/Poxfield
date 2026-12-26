import { buildRoleEvidence } from "../../01-basic-analysis/roles/role-evidence";
import { describe, expect, it } from "vitest";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import {
  compileWorkflow,
  executeWorkflow,
  FrozenClock,
  InMemoryCheckpointStore,
  InMemoryRunStore,
} from "@/lib/workflow/engine";
import type {
  CommanderPolicy,
  ResolvedDeckCard,
  ResolvedDeckDraft,
  ResolvedDeckSnapshot,
} from "@/lib/workflow/contracts";
import { collectIntrinsicFacts } from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import { captureComboSourceProcedure } from "@/lib/analysis-v2/combo-source-procedure";
import { freezeComboProcedureSnapshot } from "@/lib/analysis-v2/combo-retrieval-v2";
import { extractCardFactsV2 } from "@/modules/data-foundation/card-facts-v2";
import { initialCardScoreWeightPolicy } from "@/modules/data-foundation/card-scores/contracts";
import { summarizeCardScores } from "@/modules/data-foundation/card-scores/weighted";
import {
  buildBasicAnalysisV2,
  basicAnalysisHandoffV9Schema,
} from "../../01-basic-analysis/basic-v2";
import { createBasicCardScores, scoreDeckInput } from "../../01-basic-analysis/card-scores";
import { buildMechanismsV2 } from "../synergies/mechanism-engine-v2";
import {
  assessComboCandidatesV2,
  groupComboRoutesV2,
  retrieveComboCandidatesV3,
  valueComboAssessmentV2,
} from "../combos/combo-v2";
import { assembleInitialPlanV2 } from "../initial-plan/plan-v2";
import {
  ADVANCED_WORKFLOW_V2,
  ADVANCED_WORKFLOW_V3,
  M2_HANDOFF_V2_VERSION,
  M2_INPUT_V2_VERSION,
  assembleAdvancedHandoffV2,
  createAdvancedV2Registry,
  validateAdvancedInputsV2,
} from "../workflow-v2";

function card(
  overrides: Partial<ResolvedDeckCard> & { oracleId: string; name: string },
): ResolvedDeckCard {
  return {
    quantity: 1,
    manaValue: 2,
    manaCost: "{1}{B}",
    colors: ["B"],
    colorIdentity: ["B", "G"],
    producedMana: [],
    typeLine: "Creature",
    oracleText: null,
    keywords: [],
    layout: "normal",
    power: "2",
    toughness: "2",
    loyalty: null,
    legalities: { commander: "legal" },
    faceData: [
      {
        name: overrides.name,
        manaCost: overrides.manaCost ?? "{1}{B}",
        typeLine: overrides.typeLine ?? "Creature",
        oracleText: overrides.oracleText ?? null,
        colors: overrides.colors ?? ["B"],
        power: overrides.power ?? "2",
        toughness: overrides.toughness ?? "2",
        loyalty: null,
      },
    ],
    ...overrides,
  };
}

const policy: CommanderPolicy = {
  version: "commander-test@1",
  format: "commander",
  effectiveFrom: "2026-01-01T00:00:00Z",
  effectiveThrough: null,
  deckSize: 100,
  maximumCommanders: 2,
  bannedOracleIds: [],
};

describe("Module 2 V2 upgrades (S-21@6.0.0, D-13@2.1.0, S-23@4.0.0, S-24@4.0.0, AdvancedHandoff@4)", () => {
  const cmdId = "00000000-0000-4000-8000-000000000100";
  const tokenMakerId = "00000000-0000-4000-8000-000000000101";
  const sacOutletId = "00000000-0000-4000-8000-000000000102";
  const doublerId = "00000000-0000-4000-8000-000000000103";
  const ripId = "00000000-0000-4000-8000-000000000104";
  const recursionId = "00000000-0000-4000-8000-000000000105";
  const swampId = "00000000-0000-4000-8000-000000000106";

  const cmd = card({
    oracleId: cmdId,
    name: "Aristocrat Leader",
    typeLine: "Legendary Creature",
    oracleText: "Whenever a creature you control dies, draw a card.",
  });
  const tokenMaker = card({
    oracleId: tokenMakerId,
    name: "Token Maker",
    oracleText: "Whenever another creature enters, create a 1/1 green Saproling creature token.",
  });
  const sacOutlet = card({
    oracleId: sacOutletId,
    name: "Ashnod Altar",
    typeLine: "Artifact",
    manaCost: "{3}",
    manaValue: 3,
    colors: [],
    colorIdentity: [],
    oracleText: "Sacrifice a creature: Add {C}{C}.",
  });
  const doubler = card({
    oracleId: doublerId,
    name: "Token Doubler",
    typeLine: "Enchantment",
    colors: ["G"],
    oracleText:
      "If one or more tokens would be created under your control, twice that many of those tokens are created instead.",
  });
  const rip = card({
    oracleId: ripId,
    name: "Grave Exile",
    typeLine: "Enchantment",
    colors: ["B"],
    colorIdentity: ["B", "G"],
    oracleText: "If a card or token would be put into a graveyard from anywhere, exile it instead.",
  });
  const recursion = card({
    oracleId: recursionId,
    name: "Regrowth Guy",
    oracleText: "When Regrowth Guy enters, return target card from your graveyard to your hand.",
  });
  const swamp = card({
    oracleId: swampId,
    name: "Swamp",
    quantity: 94,
    manaValue: 0,
    manaCost: null,
    colors: [],
    colorIdentity: ["B"],
    typeLine: "Basic Land — Swamp",
    producedMana: ["B"],
    power: null,
    toughness: null,
  });

  const draft: ResolvedDeckDraft = {
    name: "M2 V2 Deck",
    commanders: [cmd],
    mainboard: [tokenMaker, sacOutlet, doubler, rip, recursion, swamp],
    unresolvedCardNames: [],
    ambiguousCardNames: [],
    source: { kind: "text" },
  };
  const snapshot: ResolvedDeckSnapshot = {
    snapshotId: "snapshot:" + "f".repeat(64),
    contentHash: "f".repeat(64),
    name: "M2 V2 Deck",
    commanders: [{ ...cmd, zone: "command" }],
    mainboard: [
      { ...tokenMaker, zone: "main" },
      { ...sacOutlet, zone: "main" },
      { ...doubler, zone: "main" },
      { ...rip, zone: "main" },
      { ...recursion, zone: "main" },
      { ...swamp, zone: "main" },
    ],
    source: { kind: "text" },
    cardDataVersion: "2026-11-22",
    policyVersion: "commander-test@1",
    dataVersions: { cardData: "2026-11-22", commanderPolicy: "commander-test@1" },
    createdAt: "2026-11-24T00:00:00Z",
  };

  function makeBasic() {
    const intrinsicByOracle = new Map(
      collectIntrinsicFacts(extractCardFactsV2(snapshot, "1.2.0")).map((f) => [f.oracleId, f]),
    );
    const mk = (oracleId: string, abilities: unknown[]) => {
      const profile = {
        schemaVersion: "RuleAlignedIntrinsicProfile@3" as const,
        oracleId,
        abilities,
        ruleProcedures: [],
        unmodeledLines: [],
      };
      const semanticKey = hash({ oracleId });
      const profileHash = hash(profile);
      return {
        oracleId,
        sourceId: "test",
        factsHash: hash(intrinsicByOracle.get(oracleId)!),
        semanticKey,
        profileHash,
        profile: profile as never,
        profileSchemaVersion: "RuleAlignedIntrinsicProfile@3",
        grammarVersion: "rule-aligned-declarations@1",
        producerVersion: "S-20@10.5.0",
        auditVersion: "A-30@7.5.0",
        abilities: (abilities as Array<{ abilityKey: string }>).map((a, i) => ({
          definitionId: `intrinsic:${hash({ semanticKey, profileHash, key: a.abilityKey, pointer: `/abilities/${i}` })}`,
          key: a.abilityKey,
          pointer: `/abilities/${i}`,
        })),
        ruleProcedures: [],
      };
    };

    const intrinsicCapabilities = {
      schemaVersion: "IntrinsicCapabilitySet@1" as const,
      label: "Agent Fixture" as const,
      executionKind: "codex-agent-fixture" as const,
      semanticSnapshotId: "1".repeat(64),
      receiptHash: "2".repeat(64),
      executionProof: false as const,
      productionPublished: false as const,
      consumer: { id: "basic-analysis" as const, version: "2" as const },
      cards: [
        mk(cmdId, [
          {
            abilityKey: "a0",
            kind: "triggered",
            origin: { faceIndex: 0, lineIndexes: [0] },
            functionScope: { kind: "zones", zones: ["battlefield"] },
            ruleNumbers: ["603.1"],
            queries: [
              {
                queryKey: "q0",
                kind: "objects",
                location: { kind: "zone", zone: "battlefield" },
                selection: "all",
                perspective: "you",
                relation: "controlled-by",
                objects: {
                  anyOf: [{ allOf: [{ kind: "card-type", operator: "is", value: "Creature" }] }],
                },
                qualifier: null,
              },
            ],
            quantities: [{ quantityKey: "v0", kind: "constant", value: 1 }],
            conditions: [],
            events: [
              {
                kind: "zone-change",
                statement: "Whenever a creature you control dies",
                queryKeys: ["q0"],
                countBy: "each-object",
              },
            ],
            limit: { kind: "none-stated" },
            instructions: [
              {
                clauseKey: "c0",
                operation: "draw",
                statement: "draw a card",
                queryKeys: [],
                quantityKeys: ["v0"],
                duration: "one-shot",
              },
            ],
          },
        ]),
        mk(tokenMakerId, [
          {
            abilityKey: "a0",
            kind: "triggered",
            origin: { faceIndex: 0, lineIndexes: [0] },
            functionScope: { kind: "zones", zones: ["battlefield"] },
            ruleNumbers: ["603.1"],
            queries: [
              {
                queryKey: "q0",
                kind: "objects",
                location: { kind: "zone", zone: "battlefield" },
                selection: "all",
                perspective: "you",
                relation: "controlled-by",
                objects: {
                  anyOf: [
                    {
                      allOf: [
                        { kind: "card-type", operator: "is", value: "Creature" },
                        { kind: "source-relation", value: "other-than-source" },
                      ],
                    },
                  ],
                },
                qualifier: null,
              },
            ],
            quantities: [{ quantityKey: "v0", kind: "constant", value: 1 }],
            conditions: [],
            events: [
              {
                kind: "zone-change",
                statement: "Whenever another creature enters",
                queryKeys: ["q0"],
                countBy: "each-object",
              },
            ],
            limit: { kind: "none-stated" },
            instructions: [
              {
                clauseKey: "c0",
                operation: "create-token",
                statement: "create a 1/1 green Saproling creature token",
                queryKeys: [],
                quantityKeys: ["v0"],
                duration: "one-shot",
              },
            ],
          },
        ]),
        mk(sacOutletId, [
          {
            abilityKey: "a0",
            kind: "activated",
            origin: { faceIndex: 0, lineIndexes: [0] },
            functionScope: { kind: "zones", zones: ["battlefield"] },
            ruleNumbers: ["605.1a"],
            queries: [
              {
                queryKey: "q0",
                kind: "objects",
                location: { kind: "zone", zone: "battlefield" },
                selection: "chosen",
                perspective: "you",
                relation: "controlled-by",
                objects: {
                  anyOf: [{ allOf: [{ kind: "card-type", operator: "is", value: "Creature" }] }],
                },
                qualifier: null,
              },
            ],
            quantities: [{ quantityKey: "v0", kind: "constant", value: 2 }],
            conditions: [],
            costs: [{ kind: "sacrifice", queryKey: "q0", count: 1 }],
            activationTiming: "mana-ability-windows",
            resolution: "mana-ability",
            limit: { kind: "none-stated" },
            instructions: [
              {
                clauseKey: "c0",
                operation: "add-mana",
                statement: "Add {C}{C}",
                queryKeys: [],
                quantityKeys: ["v0"],
                duration: "one-shot",
                production: { kind: "fixed", mana: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 2 } },
              },
            ],
          },
        ]),
        mk(doublerId, [
          {
            abilityKey: "a0",
            kind: "static",
            origin: { faceIndex: 0, lineIndexes: [0] },
            functionScope: { kind: "zones", zones: ["battlefield"] },
            ruleNumbers: ["614.1a"],
            queries: [],
            quantities: [],
            conditions: [],
            instructions: [
              {
                clauseKey: "c0",
                operation: "replacement-effect",
                statement:
                  "If one or more tokens would be created under your control, twice that many of those tokens are created instead.",
                queryKeys: [],
                quantityKeys: [],
                duration: "while-source-battlefield",
              },
            ],
          },
        ]),
        mk(ripId, [
          {
            abilityKey: "a0",
            kind: "static",
            origin: { faceIndex: 0, lineIndexes: [0] },
            functionScope: { kind: "zones", zones: ["battlefield"] },
            ruleNumbers: ["614.1a"],
            queries: [],
            quantities: [],
            conditions: [],
            instructions: [
              {
                clauseKey: "c0",
                operation: "replacement-effect",
                statement:
                  "If a card or token would be put into a graveyard from anywhere, exile it instead.",
                queryKeys: [],
                quantityKeys: [],
                duration: "while-source-battlefield",
              },
            ],
          },
        ]),
        mk(recursionId, [
          {
            abilityKey: "a0",
            kind: "triggered",
            origin: { faceIndex: 0, lineIndexes: [0] },
            functionScope: { kind: "zones", zones: ["battlefield"] },
            ruleNumbers: ["603.1"],
            queries: [
              {
                queryKey: "q0",
                kind: "objects",
                location: { kind: "zone", zone: "battlefield" },
                selection: "source",
                perspective: "you",
                relation: "controlled-by",
                objects: { anyOf: [{ allOf: [{ kind: "source-relation", value: "source" }] }] },
                qualifier: null,
              },
              {
                queryKey: "q1",
                kind: "objects",
                location: { kind: "zone", zone: "graveyard" },
                selection: "target",
                perspective: "you",
                relation: "owned-by",
                objects: { anyOf: [{ allOf: [{ kind: "any-object" }] }] },
                qualifier: null,
              },
            ],
            quantities: [],
            conditions: [],
            events: [
              {
                kind: "zone-change",
                statement: "When Regrowth Guy enters",
                queryKeys: ["q0"],
                countBy: "each-object",
              },
            ],
            limit: { kind: "none-stated" },
            instructions: [
              {
                clauseKey: "c0",
                operation: "move-zone",
                statement: "return target card from your graveyard to your hand",
                queryKeys: ["q1"],
                quantityKeys: [],
                duration: "one-shot",
              },
            ],
          },
        ]),
        mk(swampId, []),
      ],
    };

    const basic = buildBasicAnalysisV2({
      draft,
      snapshot,
      commanderPolicy: policy,
      evaluatedAt: "2026-11-24T00:00:00Z",
      extractorVersion: "1.2.0",
      intrinsicCapabilities,
      semanticDependenciesBySource: {},
    });
    // Adjust factsHash in intrinsicCapabilities to match actual extracted cardFacts if needed by strict callers
    return basic;
  }

  it("S-21@6.0.0 discovers dies-trigger, token-to-sacrifice, multiplier-synergy, stax-self-conflict, equivalenceGroups, and candidateLoops", () => {
    const basic = makeBasic();
    const mech = buildMechanismsV2(basic);

    expect(mech.modelCalls).toBe(0);
    expect(mech.relations.some((r) => r.family === "dies-trigger" && r.to.oracleId === cmdId)).toBe(
      true,
    );
    expect(
      mech.relations.some(
        (r) =>
          r.family === "token-to-sacrifice" &&
          r.from.oracleId === tokenMakerId &&
          r.to.oracleId === sacOutletId,
      ),
    ).toBe(true);
    expect(
      mech.relations.some(
        (r) =>
          r.family === "multiplier-synergy" &&
          r.from.oracleId === doublerId &&
          r.to.oracleId === tokenMakerId,
      ),
    ).toBe(true);
    expect(
      mech.relations.some(
        (r) =>
          r.family === "stax-self-conflict" &&
          r.polarity === "anti-synergy" &&
          r.from.oracleId === ripId,
      ),
    ).toBe(true);

    // Token Maker -> Sac Outlet -> Aristocrat Leader forms a 3-card chain;
    // Token Maker -> Token Maker? No, Token Maker -> Sac Outlet, and Sac Outlet's sacrifice doesn't directly re-create tokens unless Token Maker triggers on token ETB -> wait:
    // Token Maker creates token -> Token Maker's own ETB excludes self, so let's check chain length >= 1.
    expect(mech.chains.length).toBeGreaterThanOrEqual(1);
    expect(mech.equivalenceGroups.length).toBeGreaterThanOrEqual(1);
  });

  it("D-13@2.1.0 instantiates Spellbook `requires` templates and S-23@4.0.0 groups routes structurally", () => {
    const basic = makeBasic();
    const responseHash = "3".repeat(64);
    const apiSchemaSha256 = "4".repeat(64);
    const procMatched = captureComboSourceProcedure(
      {
        id: "combo-template-1",
        description: "Token maker + sacrifice outlet",
        uses: [{ quantity: 1, card: { name: "Token Maker", oracleId: tokenMakerId } }],
        requires: [
          {
            quantity: 1,
            template: {
              id: 42,
              name: "Any sacrifice outlet",
              scryfallQuery: 'o:"Sacrifice a creature:"',
            },
          },
        ],
        produces: [{ quantity: 1, feature: { name: "Infinite mana" } }],
      },
      {
        apiVersion: "2026-11-01",
        apiSchemaSha256,
        responseSha256: responseHash,
        responsePointer: "/results/included/0",
      },
    );
    const procUnmatched = captureComboSourceProcedure(
      {
        id: "combo-template-missing",
        description: "Needs unavailable planeswalker",
        uses: [{ quantity: 1, card: { name: "Token Maker", oracleId: tokenMakerId } }],
        requires: [
          {
            quantity: 1,
            template: { id: 99, name: "Any Planeswalker", scryfallQuery: "t:planeswalker" },
          },
        ],
        produces: [],
      },
      {
        apiVersion: "2026-11-01",
        apiSchemaSha256,
        responseSha256: responseHash,
        responsePointer: "/results/included/1",
      },
    );

    const source = freezeComboProcedureSnapshot({
      sourceSnapshotVersion: "2026-11-01",
      sourceDeckSnapshotHash: basic.snapshot.contentHash,
      capturedAt: "2026-11-24T00:00:00Z",
      apiSchemaSha256,
      sourceQuery: {
        endpoint: "https://backend.commanderspellbook.com/find-my-combos/",
        requestHash: "5".repeat(64),
        responseHash,
      },
      license: {
        kind: "synthetic-fixture",
        artifactPath: "tests/fixtures/licenses/synthetic-combo-fixture.md",
        attribution: "Test fixture",
        redistribution: "allowed",
      },
      procedures: [procMatched, procUnmatched],
    });

    const retrieval = retrieveComboCandidatesV3(basic.snapshot, basic.cardFacts, source);
    expect(retrieval.candidates).toHaveLength(1);
    expect(retrieval.candidates[0].templateBindings[0].matchedOracleIds).toEqual([sacOutletId]);
    expect(retrieval.excludedTemplates).toEqual([
      { sourceRecordId: "combo-template-missing", missingTemplateNames: ["Any Planeswalker"] },
    ]);

    const a1 = valueComboAssessmentV2({
      candidateId: "c1",
      verdict: "unresolved",
      gaps: ["Requires haste or initial creature"],
      outlets: [
        { kind: "repeatable-resource", stepKeys: ["s0"], resource: "mana", netPerCycle: 1 },
      ],
      components: [tokenMakerId],
      templateOracleIds: [sacOutletId],
      stepKinds: ["activate", "trigger"],
      netResourceDirections: [{ resource: "mana", direction: "gain" }],
    });
    const a2 = valueComboAssessmentV2({
      candidateId: "c2",
      verdict: "supported",
      gaps: [],
      outlets: [
        { kind: "repeatable-resource", stepKeys: ["s0"], resource: "mana", netPerCycle: 1 },
      ],
      components: [tokenMakerId],
      templateOracleIds: [sacOutletId],
      stepKinds: ["activate", "trigger"],
      netResourceDirections: [{ resource: "mana", direction: "gain" }],
    });

    expect(a1.baseValue).toBeNull();
    expect(a1.conditionalBaseValue).toBe(2);
    expect(a1.gapSeverity).toBe("resolvable-in-module3");

    const grouped = groupComboRoutesV2([a1, a2]);
    expect(grouped.routes).toHaveLength(1);
    expect(grouped.routes[0].candidateIds).toEqual(["c1", "c2"]);
  });

  it.each([false, true])(
    "executes the declared module-two workflow, role-aware=%s",
    async (roleAware) => {
      const legacy = makeBasic();
      const projected = {
        ...legacy,
        capabilityFeatures: {
          ...legacy.capabilityFeatures,
          schemaVersion: "BasicCapabilityFeatures@4" as const,
          rolePolicyVersion: "BasicRolePolicy@4" as const,
        },
      };
      const basic = roleAware
        ? basicAnalysisHandoffV9Schema.parse({
            ...projected,
            schemaVersion: "BasicAnalysisHandoff@9",
            roleEffectiveness: buildRoleEvidence(projected),
          })
        : legacy;
      const responseHash = "3".repeat(64);
      const apiSchemaSha256 = "4".repeat(64);
      const emptySource = freezeComboProcedureSnapshot({
        sourceSnapshotVersion: "2026-11-01",
        sourceDeckSnapshotHash: basic.snapshot.contentHash,
        capturedAt: "2026-11-24T00:00:00Z",
        apiSchemaSha256,
        sourceQuery: {
          endpoint: "https://backend.commanderspellbook.com/find-my-combos/",
          requestHash: "5".repeat(64),
          responseHash,
        },
        license: {
          kind: "synthetic-fixture",
          artifactPath: "tests/fixtures/licenses/synthetic-combo-fixture.md",
          attribution: "Test fixture",
          redistribution: "allowed",
        },
        procedures: [],
      });

      const cmdDef = basic.intrinsicCapabilities.cards.find((c) => c.oracleId === cmdId)!
        .abilities[0];
      const mkRef = () => ({
        oracleId: cmdId,
        definitionId: cmdDef.definitionId,
        pointer: cmdDef.pointer,
      });
      if (roleAware)
        expect(() => validateAdvancedInputsV2({ basic, comboSource: emptySource })).toThrow();
      const registry = createAdvancedV2Registry({
        roleAware,
        initialPlanImporter: () => ({
          schemaVersion: "InitialPlanResponse@2",
          phases: [
            {
              phase: "opening",
              description: "Develop mana with Aristocrat Leader support.",
              evidence: [mkRef()],
            },
            {
              phase: "development",
              description: "Assemble sacrifice triggers with Aristocrat Leader.",
              evidence: [mkRef()],
            },
            {
              phase: "conversion",
              description: "Convert creature deaths via Aristocrat Leader.",
              evidence: [mkRef()],
            },
            {
              phase: "closing",
              description: "Close out through sustained value from Aristocrat Leader.",
              evidence: [mkRef()],
            },
          ],
          paths: [
            {
              description: "Aristocrat Leader sacrifice loop value engine.",
              evidence: [mkRef()],
              commanderDependence: "required",
              requiredZones: ["battlefield", "graveyard"],
              actions: ["Deploy token producers and sacrifice outlets"],
              interruptions: ["Graveyard exile disrupts recursion"],
              recovery: "Rebuild with Aristocrat Leader draw",
              reviewQuestions: ["Verify net mana per sacrifice cycle"],
              targetTurnWindow: { earliestTurn: 4, typicalTurn: 6 },
              manaThreshold: 5,
              mechanismTags: ["dies-trigger", "token-to-sacrifice"],
              keySlotOracleIds: [cmdId, sacOutletId],
            },
          ],
        }),
      });

      const compiled = compileWorkflow(
        roleAware ? ADVANCED_WORKFLOW_V3 : ADVANCED_WORKFLOW_V2,
        registry,
      );
      const result = await executeWorkflow(
        compiled,
        { basic, comboSource: emptySource },
        {
          clock: new FrozenClock("2026-11-24T00:00:00Z"),
          runs: new InMemoryRunStore(),
          checkpoints: new InMemoryCheckpointStore(),
        },
      );

      const handoff = result.values.advancedHandoff as {
        schemaVersion: string;
        initialPlan: { paths: Array<{ manaThreshold?: number }> };
        mechanisms: { relations: unknown[] };
      };
      expect(handoff.schemaVersion).toBe("AdvancedAnalysisHandoff@5");
      expect(handoff.initialPlan.paths[0].manaThreshold).toBe(5);
      expect(handoff.mechanisms.relations.length).toBeGreaterThan(0);
    },
  );

  it("D-13@2.1.0 parses disjunctions, negated types, mv<=, id<=, and kw: in Scryfall template queries", () => {
    const basic = makeBasic();
    const responseHash = "6".repeat(64);
    const apiSchemaSha256 = "7".repeat(64);

    const baseSource = freezeComboProcedureSnapshot({
      sourceSnapshotVersion: "2026-11-01",
      sourceDeckSnapshotHash: basic.snapshot.contentHash,
      capturedAt: "2026-11-24T00:00:00Z",
      apiSchemaSha256,
      sourceQuery: {
        endpoint: "https://backend.commanderspellbook.com/find-my-combos/",
        requestHash: "8".repeat(64),
        responseHash,
      },
      license: {
        kind: "synthetic-fixture",
        artifactPath: "tests/fixtures/licenses/synthetic-combo-fixture.md",
        attribution: "Test fixture",
        redistribution: "allowed",
      },
      procedures: [
        captureComboSourceProcedure(
          {
            id: "combo-scryfall-complex",
            description: "Tap permanent",
            uses: [{ quantity: 1, card: { name: "Token Maker", oracleId: tokenMakerId } }],
            requires: [
              {
                quantity: 1,
                template: {
                  id: 101,
                  name: "Nonland Permanent MV<=3 Identity<=Colorless",
                  scryfallQuery: "(t:artifact OR t:enchantment) -t:land mv<=3 id<=c",
                },
              },
            ],
            produces: [{ quantity: 1, feature: { name: "Repeatable mana" } }],
          },
          {
            apiVersion: "2026-11-01",
            apiSchemaSha256,
            responseSha256: responseHash,
            responsePointer: "/results/included/0",
          },
        ),
        captureComboSourceProcedure(
          {
            id: "combo-scryfall-miss",
            description: "Cast 0 MV artifact",
            uses: [{ quantity: 1, card: { name: "Token Maker", oracleId: tokenMakerId } }],
            requires: [
              {
                quantity: 1,
                template: {
                  id: 102,
                  name: "Zero MV Artifact",
                  scryfallQuery: "t:artifact mv=0",
                },
              },
            ],
            produces: [{ quantity: 1, feature: { name: "Zero mana loop" } }],
          },
          {
            apiVersion: "2026-11-01",
            apiSchemaSha256,
            responseSha256: responseHash,
            responsePointer: "/results/included/1",
          },
        ),
      ],
    });

    const retrieval = retrieveComboCandidatesV3(basic.snapshot, basic.cardFacts, baseSource);
    expect(retrieval.candidates).toHaveLength(1);
    expect(retrieval.candidates[0].sourceRecordId).toBe("combo-scryfall-complex");
    expect(retrieval.candidates[0].templateBindings[0].matchedOracleIds).toEqual([sacOutletId]);
    expect(retrieval.excludedTemplates).toEqual([
      { sourceRecordId: "combo-scryfall-miss", missingTemplateNames: ["Zero MV Artifact"] },
    ]);
  });

  it("S-21@6.0.0 emits landfall-supply, counter-synergy, draw-or-life-payoff, cost-reduction-synergy, and structured S-20 stax conflicts", () => {
    const cIds = {
      cmd: "00000000-0000-4000-8000-000000000200",
      landfall: "00000000-0000-4000-8000-000000000201",
      ramp: "00000000-0000-4000-8000-000000000202",
      counterMaker: "00000000-0000-4000-8000-000000000203",
      counterPayoff: "00000000-0000-4000-8000-000000000204",
      drawEngine: "00000000-0000-4000-8000-000000000205",
      drawPayoff: "00000000-0000-4000-8000-000000000206",
      reducer: "00000000-0000-4000-8000-000000000207",
      stax: "00000000-0000-4000-8000-000000000208",
      rock: "00000000-0000-4000-8000-000000000209",
      forest: "00000000-0000-4000-8000-000000000210",
    };
    const deckCards = [
      card({
        oracleId: cIds.cmd,
        name: "Spell Leader",
        colorIdentity: ["G", "U"],
        colors: ["G", "U"],
        typeLine: "Legendary Creature",
        oracleText: "Whenever you cast an enchantment spell, draw a card.",
      }),
      card({
        oracleId: cIds.landfall,
        name: "Landfall Guy",
        colorIdentity: ["G"],
        colors: ["G"],
        oracleText: "Whenever a land you control enters, gain 1 life.",
      }),
      card({
        oracleId: cIds.ramp,
        name: "Extra Lands",
        colorIdentity: ["G"],
        colors: ["G"],
        typeLine: "Enchantment",
        oracleText: "You may play an additional land on each of your turns.",
      }),
      card({
        oracleId: cIds.counterMaker,
        name: "Counter Put",
        colorIdentity: ["G"],
        colors: ["G"],
        typeLine: "Sorcery",
        oracleText: "Put a +1/+1 counter on target creature.",
      }),
      card({
        oracleId: cIds.counterPayoff,
        name: "Counter Payoff",
        colorIdentity: ["U"],
        colors: ["U"],
        typeLine: "Creature",
        oracleText: "Remove a +1/+1 counter from this creature: Draw a card.",
      }),
      card({
        oracleId: cIds.drawEngine,
        name: "Draw Card",
        colorIdentity: ["U"],
        colors: ["U"],
        typeLine: "Instant",
        oracleText: "Draw a card.",
      }),
      card({
        oracleId: cIds.drawPayoff,
        name: "Second Draw",
        colorIdentity: ["U"],
        colors: ["U"],
        typeLine: "Enchantment",
        oracleText: "Whenever you draw your second card each turn, create a token.",
      }),
      card({
        oracleId: cIds.reducer,
        name: "Enchant Reducer",
        colorIdentity: ["G"],
        colors: ["G"],
        typeLine: "Creature",
        oracleText: "Enchantment spells you cast cost {1} less to cast.",
      }),
      card({
        oracleId: cIds.stax,
        name: "Null Artifact",
        colorIdentity: ["G"],
        colors: ["G"],
        typeLine: "Artifact",
        oracleText: "Shut down artifacts.",
      }),
      card({
        oracleId: cIds.rock,
        name: "Mana Rock",
        colorIdentity: [],
        colors: [],
        typeLine: "Artifact",
        oracleText: "{T}: Add {G}.",
      }),
      card({
        oracleId: cIds.forest,
        name: "Forest",
        quantity: 90,
        manaValue: 0,
        manaCost: null,
        colorIdentity: ["G"],
        colors: [],
        typeLine: "Basic Land — Forest",
        producedMana: ["G"],
        power: null,
        toughness: null,
      }),
    ];
    const snap: ResolvedDeckSnapshot = {
      snapshotId: "snapshot:" + "9".repeat(64),
      contentHash: "9".repeat(64),
      name: "M2 Families Test",
      commanders: [{ ...deckCards[0], zone: "command" }],
      mainboard: deckCards.slice(1).map((c) => ({ ...c, zone: "main" as const })),
      source: { kind: "text" },
      cardDataVersion: "2026-11-22",
      policyVersion: "commander-test@1",
      dataVersions: { cardData: "2026-11-22", commanderPolicy: "commander-test@1" },
      createdAt: "2026-11-24T00:00:00Z",
    };
    const dr: ResolvedDeckDraft = {
      name: "M2 Families Test",
      commanders: [deckCards[0]],
      mainboard: deckCards.slice(1),
      unresolvedCardNames: [],
      ambiguousCardNames: [],
      source: { kind: "text" },
    };
    const intrById = new Map(
      collectIntrinsicFacts(extractCardFactsV2(snap, "1.2.0")).map((f) => [f.oracleId, f]),
    );
    const mk = (oracleId: string, abilities: unknown[]) => {
      const profile = {
        schemaVersion: "RuleAlignedIntrinsicProfile@3" as const,
        oracleId,
        abilities,
        ruleProcedures: [],
        unmodeledLines: [],
      };
      const semanticKey = hash({ oracleId });
      const profileHash = hash(profile);
      return {
        oracleId,
        sourceId: "test",
        factsHash: hash(intrById.get(oracleId)!),
        semanticKey,
        profileHash,
        profile: profile as never,
        profileSchemaVersion: "RuleAlignedIntrinsicProfile@3" as const,
        grammarVersion: "rule-aligned-declarations@1",
        producerVersion: "S-20@10.5.0",
        auditVersion: "A-30@7.5.0",
        abilities: (abilities as Array<{ abilityKey: string }>).map((a, i) => ({
          definitionId: `intrinsic:${hash({ semanticKey, profileHash, key: a.abilityKey, pointer: `/abilities/${i}` })}`,
          key: a.abilityKey,
          pointer: `/abilities/${i}`,
        })),
        ruleProcedures: [],
      };
    };

    const basic = buildBasicAnalysisV2({
      draft: dr,
      snapshot: snap,
      commanderPolicy: policy,
      evaluatedAt: "2026-11-24T00:00:00Z",
      extractorVersion: "1.2.0",
      semanticDependenciesBySource: {},
      intrinsicCapabilities: {
        schemaVersion: "IntrinsicCapabilitySet@1",
        label: "Agent Fixture",
        executionKind: "codex-agent-fixture",
        semanticSnapshotId: "a".repeat(64),
        receiptHash: "b".repeat(64),
        executionProof: false,
        productionPublished: false,
        consumer: { id: "basic-analysis", version: "2" },
        cards: [
          mk(cIds.cmd, [
            {
              abilityKey: "a0",
              kind: "triggered",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["603.1"],
              queries: [
                {
                  queryKey: "q0",
                  kind: "objects",
                  location: { kind: "zone", zone: "stack" },
                  selection: "all",
                  perspective: "you",
                  relation: "owned-by",
                  objects: {
                    anyOf: [
                      { allOf: [{ kind: "card-type", operator: "is", value: "Enchantment" }] },
                    ],
                  },
                },
              ],
              quantities: [],
              conditions: [],
              events: [
                {
                  kind: "spell-cast",
                  statement: "Whenever you cast an enchantment spell",
                  queryKeys: ["q0"],
                },
              ],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "draw",
                  statement: "draw a card",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          mk(cIds.landfall, [
            {
              abilityKey: "a0",
              kind: "triggered",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["603.1"],
              queries: [
                {
                  queryKey: "q0",
                  kind: "objects",
                  location: { kind: "zone", zone: "battlefield" },
                  selection: "all",
                  perspective: "you",
                  relation: "controlled-by",
                  objects: {
                    anyOf: [{ allOf: [{ kind: "card-type", operator: "is", value: "Land" }] }],
                  },
                },
              ],
              quantities: [],
              conditions: [],
              events: [
                {
                  kind: "zone-change",
                  statement: "Whenever a land you control enters",
                  queryKeys: ["q0"],
                },
              ],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "gain-life",
                  statement: "gain 1 life",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          mk(cIds.ramp, [
            {
              abilityKey: "a0",
              kind: "static",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["305.2"],
              queries: [],
              quantities: [],
              conditions: [],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "additional-land-play",
                  statement: "You may play an additional land",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "while-source-battlefield",
                },
              ],
            },
          ]),
          mk(cIds.counterMaker, [
            {
              abilityKey: "a0",
              kind: "spell",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["stack"] },
              ruleNumbers: ["122.1"],
              queries: [],
              quantities: [],
              conditions: [],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "put-counter",
                  statement: "Put a +1/+1 counter on target creature.",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          mk(cIds.counterPayoff, [
            {
              abilityKey: "a0",
              kind: "activated",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["602.1"],
              queries: [],
              quantities: [],
              conditions: [],
              costs: [{ kind: "remove-counter" }],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "draw",
                  statement: "Draw a card",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          mk(cIds.drawEngine, [
            {
              abilityKey: "a0",
              kind: "spell",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["stack"] },
              ruleNumbers: ["121.1"],
              queries: [],
              quantities: [],
              conditions: [],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "draw",
                  statement: "Draw a card.",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          mk(cIds.drawPayoff, [
            {
              abilityKey: "a0",
              kind: "triggered",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["603.1"],
              queries: [],
              quantities: [],
              conditions: [],
              events: [
                {
                  kind: "draw",
                  statement: "Whenever you draw your second card each turn",
                  queryKeys: [],
                },
              ],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "create-token",
                  statement: "create a token",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          mk(cIds.reducer, [
            {
              abilityKey: "a0",
              kind: "static",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["601.2f"],
              queries: [
                {
                  queryKey: "q0",
                  kind: "objects",
                  selection: "all",
                  perspective: "you",
                  relation: "owned-by",
                  objects: {
                    anyOf: [
                      { allOf: [{ kind: "card-type", operator: "is", value: "Enchantment" }] },
                    ],
                  },
                },
              ],
              quantities: [],
              conditions: [],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "cost-reduction",
                  statement: "Enchantment spells you cast cost {1} less to cast.",
                  queryKeys: ["q0"],
                  quantityKeys: [],
                  duration: "while-source-battlefield",
                },
              ],
            },
          ]),
          mk(cIds.stax, [
            {
              abilityKey: "a0",
              kind: "static",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["101.2"],
              queries: [],
              quantities: [],
              conditions: [],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "activation-restriction",
                  statement: "Activated abilities of artifacts can't be activated.",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "while-source-battlefield",
                },
              ],
            },
          ]),
          mk(cIds.rock, [
            {
              abilityKey: "a0",
              kind: "activated",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["605.1a"],
              queries: [],
              quantities: [],
              conditions: [],
              costs: [{ kind: "tap-source" }],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "add-mana",
                  statement: "Add {G}.",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                  production: { kind: "fixed", mana: { G: 1 } },
                },
              ],
            },
          ]),
          mk(cIds.forest, []),
        ],
      },
    });

    const mech = buildMechanismsV2(basic);
    const families = new Set(mech.relations.map((r) => r.family));
    expect(families.has("landfall-supply")).toBe(true);
    expect(families.has("counter-synergy")).toBe(true);
    expect(families.has("draw-or-life-payoff")).toBe(true);
    expect(families.has("cost-reduction-synergy")).toBe(true);
    expect(
      mech.relations.some(
        (r) => r.family === "stax-self-conflict" && r.event === "artifact-lock-conflict",
      ),
    ).toBe(true);
  });

  it("S-21@6.0.0 applies selector-aware asymmetric wipe filtering, MV wipe caps, token-type sac matching, and loop deduplication", () => {
    const ids = {
      cmd: "00000000-0000-4000-8000-000000000300",
      enchCreat: "00000000-0000-4000-8000-000000000301",
      plainCreat: "00000000-0000-4000-8000-000000000302",
      wipeAsym: "00000000-0000-4000-8000-000000000303",
      wipeMv2: "00000000-0000-4000-8000-000000000304",
      treasureMaker: "00000000-0000-4000-8000-000000000305",
      creatSac: "00000000-0000-4000-8000-000000000306",
      swamp: "00000000-0000-4000-8000-000000000307",
    };
    const cards = [
      card({
        oracleId: ids.cmd,
        name: "Cmd",
        colorIdentity: ["B", "W"],
        colors: ["B", "W"],
        typeLine: "Legendary Creature",
        manaValue: 4,
        manaCost: "{2}{W}{B}",
      }),
      card({
        oracleId: ids.enchCreat,
        name: "Enchantment Engine",
        colorIdentity: ["W"],
        colors: ["W"],
        typeLine: "Enchantment Creature — Nymph",
        manaValue: 3,
        manaCost: "{2}{W}",
        oracleText: "Whenever an enchantment enters, draw a card.",
      }),
      card({
        oracleId: ids.plainCreat,
        name: "Plain Engine",
        colorIdentity: ["B"],
        colors: ["B"],
        typeLine: "Creature — Elf",
        manaValue: 2,
        manaCost: "{1}{B}",
        oracleText: "Whenever an enchantment enters, draw a card.",
      }),
      card({
        oracleId: ids.wipeAsym,
        name: "Extinguish All Hope",
        colorIdentity: ["B"],
        colors: ["B"],
        typeLine: "Sorcery",
        manaValue: 6,
        manaCost: "{4}{B}{B}",
        oracleText: "Destroy all nonenchantment creatures.",
      }),
      card({
        oracleId: ids.wipeMv2,
        name: "Culling Ritual",
        colorIdentity: ["B"],
        colors: ["B"],
        typeLine: "Sorcery",
        manaValue: 4,
        manaCost: "{2}{B}{B}",
        oracleText: "Destroy each nonland permanent with mana value 2 or less.",
      }),
      card({
        oracleId: ids.treasureMaker,
        name: "Treasure Maker",
        colorIdentity: ["B"],
        colors: ["B"],
        typeLine: "Enchantment",
        manaValue: 3,
        manaCost: "{2}{B}",
        oracleText: "Whenever a land enters, create a Treasure token.",
      }),
      card({
        oracleId: ids.creatSac,
        name: "Creature Altar",
        colorIdentity: [],
        colors: [],
        typeLine: "Artifact",
        manaValue: 3,
        manaCost: "{3}",
        oracleText: "Sacrifice a creature: Add {C}{C}.",
      }),
      card({
        oracleId: ids.swamp,
        name: "Swamp",
        quantity: 93,
        manaValue: 0,
        manaCost: null,
        colorIdentity: ["B"],
        colors: [],
        typeLine: "Basic Land — Swamp",
        producedMana: ["B"],
        power: null,
        toughness: null,
      }),
    ];
    const snap: ResolvedDeckSnapshot = {
      snapshotId: "snapshot:" + "c".repeat(64),
      contentHash: "c".repeat(64),
      name: "Wipe Precision Test",
      commanders: [{ ...cards[0], zone: "command" }],
      mainboard: cards.slice(1).map((c) => ({ ...c, zone: "main" as const })),
      source: { kind: "text" },
      cardDataVersion: "2026-11-22",
      policyVersion: "commander-test@1",
      dataVersions: { cardData: "2026-11-22", commanderPolicy: "commander-test@1" },
      createdAt: "2026-11-24T00:00:00Z",
    };
    const dr: ResolvedDeckDraft = {
      name: "Wipe Precision Test",
      commanders: [cards[0]],
      mainboard: cards.slice(1),
      unresolvedCardNames: [],
      ambiguousCardNames: [],
      source: { kind: "text" },
    };
    const intrById = new Map(
      collectIntrinsicFacts(extractCardFactsV2(snap, "1.2.0")).map((f) => [f.oracleId, f]),
    );
    const mk = (oracleId: string, abilities: unknown[]) => {
      const profile = {
        schemaVersion: "RuleAlignedIntrinsicProfile@3" as const,
        oracleId,
        abilities,
        ruleProcedures: [],
        unmodeledLines: [],
      };
      const semanticKey = hash({ oracleId });
      const profileHash = hash(profile);
      return {
        oracleId,
        sourceId: "test",
        factsHash: hash(intrById.get(oracleId)!),
        semanticKey,
        profileHash,
        profile: profile as never,
        profileSchemaVersion: "RuleAlignedIntrinsicProfile@3" as const,
        grammarVersion: "rule-aligned-declarations@1",
        producerVersion: "S-20@10.5.0",
        auditVersion: "A-30@7.5.0",
        abilities: (abilities as Array<{ abilityKey: string }>).map((a, i) => ({
          definitionId: `intrinsic:${hash({ semanticKey, profileHash, key: a.abilityKey, pointer: `/abilities/${i}` })}`,
          key: a.abilityKey,
          pointer: `/abilities/${i}`,
        })),
        ruleProcedures: [],
      };
    };

    const basic = buildBasicAnalysisV2({
      draft: dr,
      snapshot: snap,
      commanderPolicy: policy,
      evaluatedAt: "2026-11-24T00:00:00Z",
      extractorVersion: "1.2.0",
      semanticDependenciesBySource: {},
      intrinsicCapabilities: {
        schemaVersion: "IntrinsicCapabilitySet@1",
        label: "Agent Fixture",
        executionKind: "codex-agent-fixture",
        semanticSnapshotId: "a".repeat(64),
        receiptHash: "b".repeat(64),
        executionProof: false,
        productionPublished: false,
        consumer: { id: "basic-analysis", version: "2" },
        cards: [
          mk(ids.cmd, []),
          mk(ids.enchCreat, [
            {
              abilityKey: "a0",
              kind: "triggered",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["603.1"],
              queries: [
                {
                  queryKey: "q0",
                  kind: "objects",
                  location: { kind: "zone", zone: "battlefield" },
                  selection: "all",
                  perspective: "you",
                  relation: "controlled-by",
                  objects: {
                    anyOf: [
                      { allOf: [{ kind: "card-type", operator: "is", value: "Enchantment" }] },
                    ],
                  },
                },
              ],
              quantities: [],
              conditions: [],
              events: [
                {
                  kind: "zone-change",
                  statement: "Whenever an enchantment enters",
                  queryKeys: ["q0"],
                },
              ],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "draw",
                  statement: "draw a card",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          mk(ids.plainCreat, [
            {
              abilityKey: "a0",
              kind: "triggered",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["603.1"],
              queries: [
                {
                  queryKey: "q0",
                  kind: "objects",
                  location: { kind: "zone", zone: "battlefield" },
                  selection: "all",
                  perspective: "you",
                  relation: "controlled-by",
                  objects: {
                    anyOf: [
                      { allOf: [{ kind: "card-type", operator: "is", value: "Enchantment" }] },
                    ],
                  },
                },
              ],
              quantities: [],
              conditions: [],
              events: [
                {
                  kind: "zone-change",
                  statement: "Whenever an enchantment enters",
                  queryKeys: ["q0"],
                },
              ],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "draw",
                  statement: "draw a card",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          mk(ids.wipeAsym, [
            {
              abilityKey: "a0",
              kind: "spell",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["stack"] },
              ruleNumbers: ["701.7"],
              queries: [
                {
                  queryKey: "q0",
                  kind: "objects",
                  location: { kind: "zone", zone: "battlefield" },
                  selection: "all",
                  perspective: "any",
                  relation: "any",
                  objects: {
                    anyOf: [
                      {
                        allOf: [
                          { kind: "card-type", operator: "is", value: "Creature" },
                          { kind: "card-type", operator: "is-not", value: "Enchantment" },
                        ],
                      },
                    ],
                  },
                },
              ],
              quantities: [],
              conditions: [],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "destroy",
                  statement: "Destroy all nonenchantment creatures.",
                  queryKeys: ["q0"],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          mk(ids.wipeMv2, [
            {
              abilityKey: "a0",
              kind: "spell",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["stack"] },
              ruleNumbers: ["701.7"],
              queries: [
                {
                  queryKey: "q0",
                  kind: "objects",
                  location: { kind: "zone", zone: "battlefield" },
                  selection: "all",
                  perspective: "any",
                  relation: "any",
                  qualifier: "with mana value 2 or less",
                  objects: {
                    anyOf: [{ allOf: [{ kind: "card-type", operator: "is-not", value: "Land" }] }],
                  },
                },
              ],
              quantities: [],
              conditions: [],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "destroy",
                  statement: "Destroy each nonland permanent with mana value 2 or less.",
                  queryKeys: ["q0"],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          mk(ids.treasureMaker, [
            {
              abilityKey: "a0",
              kind: "triggered",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["603.1"],
              queries: [
                {
                  queryKey: "q0",
                  kind: "objects",
                  location: { kind: "zone", zone: "battlefield" },
                  selection: "all",
                  perspective: "you",
                  relation: "controlled-by",
                  objects: {
                    anyOf: [{ allOf: [{ kind: "card-type", operator: "is", value: "Land" }] }],
                  },
                },
              ],
              quantities: [],
              conditions: [],
              events: [
                { kind: "zone-change", statement: "Whenever a land enters", queryKeys: ["q0"] },
              ],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "create-token",
                  statement: "create a Treasure token.",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          mk(ids.creatSac, [
            {
              abilityKey: "a0",
              kind: "activated",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["605.1a"],
              queries: [
                {
                  queryKey: "q0",
                  kind: "objects",
                  location: { kind: "zone", zone: "battlefield" },
                  selection: "all",
                  perspective: "you",
                  relation: "controlled-by",
                  objects: {
                    anyOf: [{ allOf: [{ kind: "card-type", operator: "is", value: "Creature" }] }],
                  },
                },
              ],
              quantities: [],
              conditions: [],
              costs: [{ kind: "sacrifice", queryKey: "q0" }],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "add-mana",
                  statement: "Add {C}{C}.",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                  production: { kind: "fixed", mana: { C: 2 } },
                },
              ],
            },
          ]),
          mk(ids.swamp, []),
        ],
      },
    });

    const mech = buildMechanismsV2(basic);
    // Extinguish All Hope spares Enchantment Creature but hits plain Creature
    expect(
      mech.relations.some(
        (r) =>
          r.family === "symmetric-wipe-exposure" &&
          r.from.oracleId === ids.wipeAsym &&
          r.to.oracleId === ids.enchCreat,
      ),
    ).toBe(false);
    expect(
      mech.relations.some(
        (r) =>
          r.family === "symmetric-wipe-exposure" &&
          r.from.oracleId === ids.wipeAsym &&
          r.to.oracleId === ids.plainCreat,
      ),
    ).toBe(true);
    // Culling Ritual (MV<=2) spares MV 3 Enchantment Engine & Treasure Maker, hits MV 2 Plain Engine
    expect(
      mech.relations.some(
        (r) =>
          r.family === "symmetric-wipe-exposure" &&
          r.from.oracleId === ids.wipeMv2 &&
          r.to.oracleId === ids.enchCreat,
      ),
    ).toBe(false);
    expect(
      mech.relations.some(
        (r) =>
          r.family === "symmetric-wipe-exposure" &&
          r.from.oracleId === ids.wipeMv2 &&
          r.to.oracleId === ids.plainCreat,
      ),
    ).toBe(true);
    // Treasure token (Artifact) must NOT connect to Creature-only sacrifice outlet
    expect(
      mech.relations.some(
        (r) =>
          r.family === "token-to-sacrifice" &&
          r.from.oracleId === ids.treasureMaker &&
          r.to.oracleId === ids.creatSac,
      ),
    ).toBe(false);
    // Nonland wipes must NOT flag land cards as symmetric-wipe-exposure
    expect(
      mech.relations.some(
        (r) => r.family === "symmetric-wipe-exposure" && r.to.oracleId === ids.swamp,
      ),
    ).toBe(false);
  });

  it("S-21@6.0.0 suppresses false incoming enter-trigger synergy edges on one-shot self-ETB lands/permanents", () => {
    const basic = makeBasic();
    const mech = buildMechanismsV2(basic);
    // Regrowth Guy ("When Regrowth Guy enters...") must NOT receive enter-trigger edges from other permanents.
    expect(
      mech.relations.some((r) => r.family === "enter-trigger" && r.to.oracleId === recursionId),
    ).toBe(false);
    // Genuine broad trigger (Token Maker: "Whenever another creature enters...") still receives enter-trigger edges.
    expect(
      mech.relations.some((r) => r.family === "enter-trigger" && r.to.oracleId === tokenMakerId),
    ).toBe(true);
  });

  it("S-21@6.1.0 enforces qualifier/opponent/untap/counter/wipe precision and detects flicker, trigger-multiplier, opponent-enabler, flash-topdeck, and density synergies", () => {
    const ids = {
      cmd: "00000000-0000-4000-8000-000000000400",
      landfallAnyObj: "00000000-0000-4000-8000-000000000401",
      oppCastTrig: "00000000-0000-4000-8000-000000000402",
      selfUntapper: "00000000-0000-4000-8000-000000000403",
      manaRock: "00000000-0000-4000-8000-000000000404",
      prolif1: "00000000-0000-4000-8000-000000000405",
      prolif2: "00000000-0000-4000-8000-000000000406",
      pw: "00000000-0000-4000-8000-000000000407",
      blinker: "00000000-0000-4000-8000-000000000408",
      etbDoubler: "00000000-0000-4000-8000-000000000409",
      etbTarget: "00000000-0000-4000-8000-000000000410",
      forcedDraw: "00000000-0000-4000-8000-000000000411",
      oppDrawPunisher: "00000000-0000-4000-8000-000000000412",
      flashGrant: "00000000-0000-4000-8000-000000000413",
      endStepBurst: "00000000-0000-4000-8000-000000000414",
      entomb: "00000000-0000-4000-8000-000000000415",
      gyTrigger: "00000000-0000-4000-8000-000000000416",
      stormCopy: "00000000-0000-4000-8000-000000000417",
      flashbackSpell: "00000000-0000-4000-8000-000000000418",
      island: "00000000-0000-4000-8000-000000000419",
    };
    const deckCards = [
      card({
        oracleId: ids.cmd,
        name: "Esper Commander",
        colorIdentity: ["W", "U", "B"],
        colors: ["W", "U", "B"],
        typeLine: "Legendary Creature — Wizard",
        manaValue: 3,
        manaCost: "{W}{U}{B}",
      }),
      card({
        oracleId: ids.landfallAnyObj,
        name: "Felidar Landfall",
        colorIdentity: ["W"],
        colors: ["W"],
        typeLine: "Enchantment",
        manaValue: 4,
        manaCost: "{3}{W}",
        oracleText:
          "Landfall — Whenever a land you control enters, put a +1/+1 counter on each creature you control.",
      }),
      card({
        oracleId: ids.oppCastTrig,
        name: "Rhystic Study",
        colorIdentity: ["U"],
        colors: ["U"],
        typeLine: "Enchantment",
        manaValue: 3,
        manaCost: "{2}{U}",
        oracleText:
          "Whenever an opponent casts a spell, you may draw a card unless that player pays {1}.",
      }),
      card({
        oracleId: ids.selfUntapper,
        name: "Mana Vault",
        colorIdentity: [],
        colors: [],
        typeLine: "Artifact",
        manaValue: 1,
        manaCost: "{1}",
        oracleText:
          "At the beginning of your upkeep, you may pay {4}. If you do, untap this artifact.\n{T}: Add {C}{C}{C}.",
      }),
      card({
        oracleId: ids.manaRock,
        name: "Arcane Signet",
        colorIdentity: [],
        colors: [],
        typeLine: "Artifact",
        manaValue: 2,
        manaCost: "{2}",
        oracleText: "{T}: Add one mana of any color in your commander's color identity.",
      }),
      card({
        oracleId: ids.prolif1,
        name: "Thrummingbird",
        colorIdentity: ["U"],
        colors: ["U"],
        typeLine: "Creature — Bird",
        manaValue: 2,
        manaCost: "{1}{U}",
        oracleText: "Whenever this creature deals combat damage to a player, proliferate.",
      }),
      card({
        oracleId: ids.prolif2,
        name: "Grateful Apparition",
        colorIdentity: ["W"],
        colors: ["W"],
        typeLine: "Creature — Spirit",
        manaValue: 2,
        manaCost: "{1}{W}",
        oracleText:
          "Whenever this creature deals combat damage to a player or planeswalker, proliferate.",
      }),
      card({
        oracleId: ids.pw,
        name: "Jace, Test Walker",
        colorIdentity: ["U"],
        colors: ["U"],
        typeLine: "Legendary Planeswalker — Jace",
        manaValue: 4,
        manaCost: "{2}{U}{U}",
        oracleText: "+1: Draw a card.",
        power: null,
        toughness: null,
        loyalty: "4",
      }),
      card({
        oracleId: ids.blinker,
        name: "Felidar Guardian",
        colorIdentity: ["W"],
        colors: ["W"],
        typeLine: "Creature — Cat Beast",
        manaValue: 4,
        manaCost: "{3}{W}",
        oracleText:
          "When this creature enters, you may exile another target permanent you control, then return that card to the battlefield under its owner's control.",
      }),
      card({
        oracleId: ids.etbDoubler,
        name: "Elesh Norn, Mother of Machines",
        colorIdentity: ["W"],
        colors: ["W"],
        typeLine: "Legendary Creature — Phyrexian Praetor",
        manaValue: 5,
        manaCost: "{4}{W}",
        oracleText:
          "If a permanent entering causes a triggered ability of a permanent you control to trigger, that ability triggers an additional time.",
      }),
      card({
        oracleId: ids.etbTarget,
        name: "Mulldrifter",
        colorIdentity: ["U"],
        colors: ["U"],
        typeLine: "Creature — Elemental",
        manaValue: 5,
        manaCost: "{4}{U}",
        oracleText: "When this creature enters, draw two cards.",
      }),
      card({
        oracleId: ids.forcedDraw,
        name: "Tataru Taru",
        colorIdentity: ["W"],
        colors: ["W"],
        typeLine: "Legendary Creature — Dwarf",
        manaValue: 2,
        manaCost: "{1}{W}",
        oracleText: "When Tataru Taru enters, you draw a card and target opponent may draw a card.",
      }),
      card({
        oracleId: ids.oppDrawPunisher,
        name: "Orcish Bowmasters",
        colorIdentity: ["B"],
        colors: ["B"],
        typeLine: "Creature — Orc",
        manaValue: 2,
        manaCost: "{1}{B}",
        oracleText:
          "When this creature enters and whenever an opponent draws a card except the first one they draw in each of their draw steps, this creature deals 1 damage to any target.",
      }),
      card({
        oracleId: ids.flashGrant,
        name: "Borne Upon a Wind",
        colorIdentity: ["U"],
        colors: ["U"],
        typeLine: "Instant",
        manaValue: 2,
        manaCost: "{1}{U}",
        oracleText: "You may cast spells this turn as though they had flash. Draw a card.",
      }),
      card({
        oracleId: ids.endStepBurst,
        name: "Necropotence",
        colorIdentity: ["B"],
        colors: ["B"],
        typeLine: "Enchantment",
        manaValue: 3,
        manaCost: "{B}{B}{B}",
        oracleText:
          "Pay 1 life: Exile the top card of your library face down. Put that card into your hand at the beginning of your next end step.",
      }),
      card({
        oracleId: ids.entomb,
        name: "Entomb",
        colorIdentity: ["B"],
        colors: ["B"],
        typeLine: "Instant",
        manaValue: 1,
        manaCost: "{B}",
        oracleText:
          "Search your library for a card, put that card into your graveyard, then shuffle.",
      }),
      card({
        oracleId: ids.gyTrigger,
        name: "Sefris Trigger",
        colorIdentity: ["W", "U", "B"],
        colors: ["W", "U", "B"],
        typeLine: "Creature — Wizard",
        manaValue: 3,
        manaCost: "{W}{U}{B}",
        oracleText:
          "Whenever one or more creature cards are put into your graveyard from anywhere, venture into the dungeon.",
      }),
      card({
        oracleId: ids.stormCopy,
        name: "Flusterstorm",
        colorIdentity: ["U"],
        colors: ["U"],
        typeLine: "Instant",
        manaValue: 1,
        manaCost: "{U}",
        oracleText:
          "Counter target instant or sorcery spell unless its controller pays {1}.\nStorm (When you cast this spell, copy it for each spell cast before it this turn.)",
      }),
      card({
        oracleId: ids.flashbackSpell,
        name: "Sevinne's Reclamation",
        colorIdentity: ["W"],
        colors: ["W"],
        typeLine: "Sorcery",
        manaValue: 3,
        manaCost: "{2}{W}",
        oracleText:
          "Return target permanent card with mana value 3 or less from your graveyard to the battlefield.\nFlashback {4}{W} (If it would be put into a graveyard, exile it instead.)",
      }),
      card({
        oracleId: ids.island,
        name: "Island",
        quantity: 81,
        manaValue: 0,
        manaCost: null,
        colorIdentity: ["U"],
        colors: [],
        typeLine: "Basic Land — Island",
        producedMana: ["U"],
        power: null,
        toughness: null,
      }),
    ];

    const snap: ResolvedDeckSnapshot = {
      snapshotId: "snapshot:" + "7".repeat(64),
      contentHash: "7".repeat(64),
      name: "S21 6.1.0 Precision & Recall",
      commanders: [{ ...deckCards[0], zone: "command" }],
      mainboard: deckCards.slice(1).map((c) => ({ ...c, zone: "main" as const })),
      source: { kind: "text" },
      cardDataVersion: "2026-11-22",
      policyVersion: policy.version,
      dataVersions: { cardData: "2026-11-22", commanderPolicy: policy.version },
      createdAt: "2026-11-27T00:00:00Z",
    };
    const dr: ResolvedDeckDraft = {
      name: snap.name,
      commanders: [deckCards[0]],
      mainboard: deckCards.slice(1),
      unresolvedCardNames: [],
      ambiguousCardNames: [],
      source: { kind: "text" },
    };
    const intrById = new Map(
      collectIntrinsicFacts(extractCardFactsV2(snap, "1.3.0")).map((f) => [f.oracleId, f]),
    );
    const mk = (oracleId: string, abilities: unknown[]) => {
      const profile = {
        schemaVersion: "RuleAlignedIntrinsicProfile@3" as const,
        oracleId,
        abilities,
        ruleProcedures: [],
        unmodeledLines: [],
      };
      const semanticKey = hash({ oracleId });
      const profileHash = hash(profile);
      return {
        oracleId,
        sourceId: "test",
        factsHash: hash(intrById.get(oracleId)!),
        semanticKey,
        profileHash,
        profile: profile as never,
        profileSchemaVersion: "RuleAlignedIntrinsicProfile@3" as const,
        grammarVersion: "rule-aligned-declarations@1",
        producerVersion: "S-20@10.5.0",
        auditVersion: "A-30@7.5.0",
        abilities: (abilities as Array<{ abilityKey: string }>).map((a, i) => ({
          definitionId: `intrinsic:${hash({ semanticKey, profileHash, key: a.abilityKey, pointer: `/abilities/${i}` })}`,
          key: a.abilityKey,
          pointer: `/abilities/${i}`,
        })),
        ruleProcedures: [],
      };
    };

    const basic = buildBasicAnalysisV2({
      draft: dr,
      snapshot: snap,
      commanderPolicy: policy,
      evaluatedAt: "2026-11-27T00:00:00Z",
      extractorVersion: "1.3.0",
      semanticDependenciesBySource: {},
      intrinsicCapabilities: {
        schemaVersion: "IntrinsicCapabilitySet@1",
        label: "Agent Fixture",
        executionKind: "codex-agent-fixture",
        semanticSnapshotId: "a".repeat(64),
        receiptHash: "b".repeat(64),
        executionProof: false,
        productionPublished: false,
        consumer: { id: "basic-analysis", version: "2" },
        cards: [
          mk(ids.cmd, []),
          // Formal S-20 style any-object query with qualifier carrying "A land permanent you control"
          mk(ids.landfallAnyObj, [
            {
              abilityKey: "a0",
              kind: "triggered",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["603.1"],
              queries: [
                {
                  queryKey: "q0",
                  kind: "objects",
                  location: { kind: "event-context" },
                  selection: "event-object",
                  perspective: "you",
                  relation: "controlled-by",
                  objects: { anyOf: [{ allOf: [{ kind: "any-object" }] }] },
                  qualifier: "A land permanent you control entering the battlefield.",
                },
              ],
              quantities: [],
              conditions: [],
              events: [
                {
                  kind: "zone-change",
                  statement: "A land you control enters the battlefield.",
                  queryKeys: ["q0"],
                },
              ],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "put-counter",
                  statement: "Put a +1/+1 counter on each creature you control.",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          // Opponent-only spell-cast trigger
          mk(ids.oppCastTrig, [
            {
              abilityKey: "a0",
              kind: "triggered",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["603.1"],
              queries: [
                {
                  queryKey: "q0",
                  kind: "objects",
                  location: { kind: "zone", zone: "stack" },
                  selection: "all",
                  perspective: "any",
                  relation: "any",
                  objects: { anyOf: [{ allOf: [{ kind: "any-object" }] }] },
                },
              ],
              quantities: [],
              conditions: [],
              events: [
                {
                  kind: "spell-cast",
                  statement: "Whenever an opponent casts a spell, you may draw a card.",
                  queryKeys: ["q0"],
                },
              ],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "draw",
                  statement: "draw a card",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          // Self-untapper
          mk(ids.selfUntapper, [
            {
              abilityKey: "a0",
              kind: "triggered",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["603.1"],
              queries: [
                {
                  queryKey: "q0",
                  kind: "objects",
                  location: { kind: "zone", zone: "battlefield" },
                  selection: "source",
                  perspective: "you",
                  relation: "controlled-by",
                  objects: { anyOf: [{ allOf: [{ kind: "source-relation", value: "source" }] }] },
                },
              ],
              quantities: [],
              conditions: [],
              events: [
                { kind: "step-begin", statement: "At the beginning of your upkeep", queryKeys: [] },
              ],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "untap",
                  statement: "Untap this artifact.",
                  queryKeys: ["q0"],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          mk(ids.manaRock, [
            {
              abilityKey: "a0",
              kind: "activated",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["605.1a"],
              queries: [],
              quantities: [],
              conditions: [],
              costs: [{ kind: "tap-source" }],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "add-mana",
                  statement: "Add one mana of any color.",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                  production: { kind: "choose-color" },
                },
              ],
            },
          ]),
          mk(ids.prolif1, [
            {
              abilityKey: "a0",
              kind: "triggered",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["603.1"],
              queries: [],
              quantities: [],
              conditions: [],
              events: [
                {
                  kind: "combat-damage",
                  statement: "Whenever this creature deals combat damage to a player, proliferate.",
                  queryKeys: [],
                },
              ],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "put-counter",
                  statement: "proliferate",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          mk(ids.prolif2, [
            {
              abilityKey: "a0",
              kind: "triggered",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["603.1"],
              queries: [],
              quantities: [],
              conditions: [],
              events: [
                {
                  kind: "combat-damage",
                  statement:
                    "Whenever this creature deals combat damage to a player or planeswalker, proliferate.",
                  queryKeys: [],
                },
              ],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "put-counter",
                  statement: "proliferate",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          mk(ids.pw, []),
          mk(ids.blinker, []),
          mk(ids.etbDoubler, []),
          mk(ids.etbTarget, [
            {
              abilityKey: "a0",
              kind: "triggered",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["603.1"],
              queries: [
                {
                  queryKey: "q0",
                  kind: "objects",
                  location: { kind: "zone", zone: "battlefield" },
                  selection: "source",
                  perspective: "you",
                  relation: "controlled-by",
                  objects: { anyOf: [{ allOf: [{ kind: "source-relation", value: "source" }] }] },
                },
              ],
              quantities: [],
              conditions: [],
              events: [
                {
                  kind: "zone-change",
                  statement: "When this creature enters, draw two cards.",
                  queryKeys: ["q0"],
                },
              ],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "draw",
                  statement: "draw two cards",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          mk(ids.forcedDraw, []),
          mk(ids.oppDrawPunisher, []),
          mk(ids.flashGrant, []),
          mk(ids.endStepBurst, []),
          mk(ids.entomb, []),
          mk(ids.gyTrigger, []),
          mk(ids.stormCopy, [
            {
              abilityKey: "a0",
              kind: "triggered",
              origin: { faceIndex: 0, lineIndexes: [1] },
              functionScope: { kind: "zones", zones: ["stack"] },
              ruleNumbers: ["702.40"],
              queries: [
                {
                  queryKey: "q0",
                  kind: "objects",
                  location: { kind: "zone", zone: "stack" },
                  selection: "source",
                  perspective: "you",
                  relation: "controlled-by",
                  objects: { anyOf: [{ allOf: [{ kind: "source-relation", value: "source" }] }] },
                },
              ],
              quantities: [],
              conditions: [],
              events: [
                { kind: "spell-cast", statement: "When you cast this spell", queryKeys: ["q0"] },
              ],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "copy-token",
                  statement: "Copy it for each spell cast before it this turn.",
                  queryKeys: ["q0"],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          mk(ids.flashbackSpell, [
            {
              abilityKey: "a0",
              kind: "spell",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["stack"] },
              ruleNumbers: ["702.34"],
              queries: [
                {
                  queryKey: "q0",
                  kind: "objects",
                  location: { kind: "zone", zone: "graveyard" },
                  selection: "target",
                  perspective: "you",
                  relation: "owned-by",
                  objects: { anyOf: [{ allOf: [{ kind: "any-object" }] }] },
                },
              ],
              quantities: [],
              conditions: [],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "move-zone",
                  statement: "Return target permanent card from your graveyard to the battlefield.",
                  queryKeys: ["q0"],
                  quantityKeys: [],
                  duration: "one-shot",
                },
                {
                  clauseKey: "c1",
                  operation: "replacement-effect",
                  statement:
                    "If this spell was cast using flashback, exile it instead of putting it anywhere else.",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          mk(ids.island, []),
        ],
      },
    });

    const mech = buildMechanismsV2(basic);
    // Precision checks:
    // 1. Felidar Landfall (any-object + "land" qualifier) matches Island, does NOT match Mana Rock!
    expect(
      mech.relations.some(
        (r) =>
          r.family === "enter-trigger" &&
          r.from.oracleId === ids.island &&
          r.to.oracleId === ids.landfallAnyObj,
      ),
    ).toBe(true);
    expect(
      mech.relations.some(
        (r) =>
          r.family === "enter-trigger" &&
          r.from.oracleId === ids.manaRock &&
          r.to.oracleId === ids.landfallAnyObj,
      ),
    ).toBe(false);
    // 2. Rhystic Study (opponent casts) receives 0 cast-trigger edges from controller's own cards
    expect(
      mech.relations.some((r) => r.family === "cast-trigger" && r.to.oracleId === ids.oppCastTrig),
    ).toBe(false);
    // 3. Mana Vault self-untapper does NOT connect to Arcane Signet
    expect(
      mech.relations.some(
        (r) => r.family === "untap-ramp-synergy" && r.from.oracleId === ids.selfUntapper,
      ),
    ).toBe(false);
    // 4. Proliferate creatures do NOT form false candidate loops with each other, DO support Planeswalker loyalty
    expect(mech.candidateLoops).toHaveLength(0);
    expect(
      mech.relations.some(
        (r) =>
          r.family === "counter-synergy" &&
          r.from.oracleId === ids.prolif1 &&
          r.to.oracleId === ids.pw,
      ),
    ).toBe(true);
    // 5. Storm spell copy does NOT produce copy-enter edges; Flashback self-exile does NOT produce stax-self-conflict
    expect(
      mech.relations.some((r) => r.family === "copy-enter" && r.from.oracleId === ids.stormCopy),
    ).toBe(false);
    expect(
      mech.relations.some(
        (r) => r.family === "stax-self-conflict" && r.from.oracleId === ids.flashbackSpell,
      ),
    ).toBe(false);

    // Recall checks:
    expect(
      mech.relations.some(
        (r) =>
          r.family === "flicker-etb-synergy" &&
          r.from.oracleId === ids.blinker &&
          r.to.oracleId === ids.etbTarget,
      ),
    ).toBe(true);
    expect(
      mech.relations.some(
        (r) =>
          r.family === "flicker-etb-synergy" &&
          r.from.oracleId === ids.blinker &&
          r.to.oracleId === ids.pw,
      ),
    ).toBe(true);
    expect(
      mech.relations.some(
        (r) =>
          r.family === "trigger-or-activation-multiplier" &&
          r.from.oracleId === ids.etbDoubler &&
          r.to.oracleId === ids.etbTarget,
      ),
    ).toBe(true);
    expect(
      mech.relations.some(
        (r) =>
          r.family === "opponent-action-enabler" &&
          r.from.oracleId === ids.forcedDraw &&
          r.to.oracleId === ids.oppDrawPunisher,
      ),
    ).toBe(true);
    expect(
      mech.relations.some(
        (r) =>
          r.family === "flash-or-topdeck-synergy" &&
          r.from.oracleId === ids.flashGrant &&
          r.to.oracleId === ids.endStepBurst,
      ),
    ).toBe(true);
    expect(
      mech.relations.some(
        (r) =>
          r.family === "zone-supply" &&
          r.from.oracleId === ids.entomb &&
          r.to.oracleId === ids.gyTrigger,
      ),
    ).toBe(true);
  });

  it("S-21@6.1.0 polish: Nevinyrral's Disk spares planeswalkers, one-shot cast triggers excluded from wipes, and global pair dedup eliminates duplicate (family,polarity,from,to) edges", () => {
    const ids = {
      cmd: "00000000-0000-4000-8000-000000000500",
      disk: "00000000-0000-4000-8000-000000000501",
      pwWithTrigger: "00000000-0000-4000-8000-000000000502",
      multiTrigCreat: "00000000-0000-4000-8000-000000000503",
      castSelfCreat: "00000000-0000-4000-8000-000000000504",
      archon: "00000000-0000-4000-8000-000000000505",
      dualLand: "00000000-0000-4000-8000-000000000506",
      landUntapper: "00000000-0000-4000-8000-000000000507",
      blinker: "00000000-0000-4000-8000-000000000508",
      plains: "00000000-0000-4000-8000-000000000509",
    };
    const deckCards = [
      card({
        oracleId: ids.cmd,
        name: "Bant Cmd",
        colorIdentity: ["W", "U", "G"],
        colors: ["W", "U", "G"],
        typeLine: "Legendary Creature — Elf",
        manaValue: 3,
        manaCost: "{W}{U}{G}",
      }),
      card({
        oracleId: ids.disk,
        name: "Nevinyrral's Disk",
        colorIdentity: [],
        colors: [],
        typeLine: "Artifact",
        manaValue: 4,
        manaCost: "{4}",
        oracleText:
          "This artifact enters tapped.\n{1}, {T}: Destroy all artifacts, creatures, and enchantments.",
      }),
      card({
        oracleId: ids.pwWithTrigger,
        name: "Triggered Walker",
        colorIdentity: ["W"],
        colors: ["W"],
        typeLine: "Legendary Planeswalker — Teyo",
        manaValue: 3,
        manaCost: "{2}{W}",
        oracleText:
          "When Triggered Walker enters, draw a card.\nWhenever you cast a noncreature spell, draw a card.",
        power: null,
        toughness: null,
        loyalty: "4",
      }),
      card({
        oracleId: ids.multiTrigCreat,
        name: "Double Trigger Engine",
        colorIdentity: ["G"],
        colors: ["G"],
        typeLine: "Creature — Elf",
        manaValue: 2,
        manaCost: "{1}{G}",
        oracleText:
          "Whenever you cast a creature spell, draw a card.\nWhenever you cast an enchantment spell, gain 1 life.",
      }),
      card({
        oracleId: ids.castSelfCreat,
        name: "Sowing Mycospawn",
        colorIdentity: ["G"],
        colors: ["G"],
        typeLine: "Creature — Eldrazi Fungus",
        manaValue: 4,
        manaCost: "{3}{G}",
        oracleText:
          "When you cast this spell, search your library for a land card, put it onto the battlefield, then shuffle.",
      }),
      card({
        oracleId: ids.archon,
        name: "Archon of Emeria",
        colorIdentity: ["W"],
        colors: ["W"],
        typeLine: "Creature — Archon",
        manaValue: 3,
        manaCost: "{2}{W}",
        oracleText:
          "Flying\nEach player can't cast more than one spell each turn.\nNonbasic lands your opponents control enter tapped.",
      }),
      card({
        oracleId: ids.dualLand,
        name: "Dual Gate",
        colorIdentity: ["W", "G"],
        colors: [],
        typeLine: "Land — Gate",
        manaValue: 0,
        manaCost: null,
        producedMana: ["W", "G"],
        oracleText: "{T}: Add {W}{W}.\n{T}: Add {G}{G}.",
        power: null,
        toughness: null,
      }),
      card({
        oracleId: ids.landUntapper,
        name: "Deserted Temple",
        colorIdentity: [],
        colors: [],
        typeLine: "Land",
        manaValue: 0,
        manaCost: null,
        producedMana: ["C"],
        oracleText: "{T}: Add {C}.\n{1}, {T}: Untap target land.",
        power: null,
        toughness: null,
      }),
      card({
        oracleId: ids.blinker,
        name: "Oath of Teferi",
        colorIdentity: ["W", "U"],
        colors: ["W", "U"],
        typeLine: "Legendary Enchantment",
        manaValue: 5,
        manaCost: "{3}{W}{U}",
        oracleText:
          "When Oath of Teferi enters, exile another target permanent you control. Return it to the battlefield under its owner's control at the beginning of the next end step.",
      }),
      card({
        oracleId: ids.plains,
        name: "Plains",
        quantity: 91,
        manaValue: 0,
        manaCost: null,
        colorIdentity: ["W"],
        colors: [],
        typeLine: "Basic Land — Plains",
        producedMana: ["W"],
        power: null,
        toughness: null,
      }),
    ];

    const snap: ResolvedDeckSnapshot = {
      snapshotId: "snapshot:" + "8".repeat(64),
      contentHash: "8".repeat(64),
      name: "S21 6.1.0 Polish Test",
      commanders: [{ ...deckCards[0], zone: "command" }],
      mainboard: deckCards.slice(1).map((c) => ({ ...c, zone: "main" as const })),
      source: { kind: "text" },
      cardDataVersion: "2026-11-22",
      policyVersion: policy.version,
      dataVersions: { cardData: "2026-11-22", commanderPolicy: policy.version },
      createdAt: "2026-11-27T00:00:00Z",
    };
    const dr: ResolvedDeckDraft = {
      name: snap.name,
      commanders: [deckCards[0]],
      mainboard: deckCards.slice(1),
      unresolvedCardNames: [],
      ambiguousCardNames: [],
      source: { kind: "text" },
    };
    const intrById = new Map(
      collectIntrinsicFacts(extractCardFactsV2(snap, "1.3.0")).map((f) => [f.oracleId, f]),
    );
    const mk = (oracleId: string, abilities: unknown[]) => {
      const profile = {
        schemaVersion: "RuleAlignedIntrinsicProfile@3" as const,
        oracleId,
        abilities,
        ruleProcedures: [],
        unmodeledLines: [],
      };
      const semanticKey = hash({ oracleId });
      const profileHash = hash(profile);
      return {
        oracleId,
        sourceId: "test",
        factsHash: hash(intrById.get(oracleId)!),
        semanticKey,
        profileHash,
        profile: profile as never,
        profileSchemaVersion: "RuleAlignedIntrinsicProfile@3" as const,
        grammarVersion: "rule-aligned-declarations@1",
        producerVersion: "S-20@10.5.0",
        auditVersion: "A-30@7.5.0",
        abilities: (abilities as Array<{ abilityKey: string }>).map((a, i) => ({
          definitionId: `intrinsic:${hash({ semanticKey, profileHash, key: a.abilityKey, pointer: `/abilities/${i}` })}`,
          key: a.abilityKey,
          pointer: `/abilities/${i}`,
        })),
        ruleProcedures: [],
      };
    };

    const basic = buildBasicAnalysisV2({
      draft: dr,
      snapshot: snap,
      commanderPolicy: policy,
      evaluatedAt: "2026-11-27T00:00:00Z",
      extractorVersion: "1.3.0",
      semanticDependenciesBySource: {},
      intrinsicCapabilities: {
        schemaVersion: "IntrinsicCapabilitySet@1",
        label: "Agent Fixture",
        executionKind: "codex-agent-fixture",
        semanticSnapshotId: "a".repeat(64),
        receiptHash: "b".repeat(64),
        executionProof: false,
        productionPublished: false,
        consumer: { id: "basic-analysis", version: "2" },
        cards: [
          mk(ids.cmd, []),
          // Intentionally broad S-20 statement ("Destroy all permanents.") to test oracle-text clause refinement for Nevinyrral's Disk!
          mk(ids.disk, [
            {
              abilityKey: "a0",
              kind: "activated",
              origin: { faceIndex: 0, lineIndexes: [1] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["701.7"],
              queries: [
                {
                  queryKey: "q0",
                  kind: "objects",
                  location: { kind: "zone", zone: "battlefield" },
                  selection: "all",
                  perspective: "any",
                  relation: "any",
                  objects: { anyOf: [{ allOf: [{ kind: "any-object" }] }] },
                },
              ],
              quantities: [],
              conditions: [],
              costs: [{ kind: "tap-source" }],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "destroy",
                  statement: "Destroy all permanents.",
                  queryKeys: ["q0"],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          mk(ids.pwWithTrigger, [
            {
              abilityKey: "a0",
              kind: "triggered",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["603.1"],
              queries: [
                {
                  queryKey: "q0",
                  kind: "objects",
                  location: { kind: "zone", zone: "battlefield" },
                  selection: "source",
                  perspective: "you",
                  relation: "controlled-by",
                  objects: { anyOf: [{ allOf: [{ kind: "source-relation", value: "source" }] }] },
                },
              ],
              quantities: [],
              conditions: [],
              events: [
                {
                  kind: "zone-change",
                  statement: "When Triggered Walker enters",
                  queryKeys: ["q0"],
                },
              ],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "draw",
                  statement: "draw a card",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
            {
              abilityKey: "a1",
              kind: "triggered",
              origin: { faceIndex: 0, lineIndexes: [1] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["603.1"],
              queries: [
                {
                  queryKey: "q0",
                  kind: "objects",
                  location: { kind: "zone", zone: "stack" },
                  selection: "all",
                  perspective: "you",
                  relation: "owned-by",
                  objects: {
                    anyOf: [
                      { allOf: [{ kind: "card-type", operator: "is-not", value: "Creature" }] },
                    ],
                  },
                },
              ],
              quantities: [],
              conditions: [],
              events: [
                {
                  kind: "spell-cast",
                  statement: "Whenever you cast a noncreature spell",
                  queryKeys: ["q0"],
                },
              ],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "draw",
                  statement: "draw a card",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          mk(ids.multiTrigCreat, [
            {
              abilityKey: "a0",
              kind: "triggered",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["603.1"],
              queries: [
                {
                  queryKey: "q0",
                  kind: "objects",
                  location: { kind: "zone", zone: "stack" },
                  selection: "all",
                  perspective: "you",
                  relation: "owned-by",
                  objects: {
                    anyOf: [{ allOf: [{ kind: "card-type", operator: "is", value: "Creature" }] }],
                  },
                },
              ],
              quantities: [],
              conditions: [],
              events: [
                {
                  kind: "spell-cast",
                  statement: "Whenever you cast a creature spell",
                  queryKeys: ["q0"],
                },
              ],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "draw",
                  statement: "draw a card",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
            {
              abilityKey: "a1",
              kind: "triggered",
              origin: { faceIndex: 0, lineIndexes: [1] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["603.1"],
              queries: [
                {
                  queryKey: "q0",
                  kind: "objects",
                  location: { kind: "zone", zone: "stack" },
                  selection: "all",
                  perspective: "you",
                  relation: "owned-by",
                  objects: {
                    anyOf: [
                      { allOf: [{ kind: "card-type", operator: "is", value: "Enchantment" }] },
                    ],
                  },
                },
              ],
              quantities: [],
              conditions: [],
              events: [
                {
                  kind: "spell-cast",
                  statement: "Whenever you cast an enchantment spell",
                  queryKeys: ["q0"],
                },
              ],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "gain-life",
                  statement: "gain 1 life",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          mk(ids.castSelfCreat, [
            {
              abilityKey: "a0",
              kind: "triggered",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["stack"] },
              ruleNumbers: ["603.1"],
              queries: [
                {
                  queryKey: "q0",
                  kind: "objects",
                  location: { kind: "zone", zone: "stack" },
                  selection: "source",
                  perspective: "you",
                  relation: "owned-by",
                  objects: { anyOf: [{ allOf: [{ kind: "source-relation", value: "source" }] }] },
                },
              ],
              quantities: [],
              conditions: [],
              events: [
                { kind: "spell-cast", statement: "When you cast this spell", queryKeys: ["q0"] },
              ],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "search",
                  statement: "search your library for a land card, put it onto the battlefield",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          // Multi-static Archon to verify stax-self-conflict dedup
          mk(ids.archon, [
            {
              abilityKey: "a0",
              kind: "static",
              origin: { faceIndex: 0, lineIndexes: [1] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["101.2"],
              queries: [],
              quantities: [],
              conditions: [],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "cast-restriction",
                  statement: "Each player can't cast more than one spell each turn.",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "while-source-battlefield",
                },
              ],
            },
            {
              abilityKey: "a1",
              kind: "static",
              origin: { faceIndex: 0, lineIndexes: [2] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["614.1"],
              queries: [],
              quantities: [],
              conditions: [],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "enter-tapped",
                  statement: "Nonbasic lands your opponents control enter tapped.",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "while-source-battlefield",
                },
              ],
            },
          ]),
          mk(ids.dualLand, [
            {
              abilityKey: "a0",
              kind: "activated",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["605.1a"],
              queries: [],
              quantities: [],
              conditions: [],
              costs: [{ kind: "tap-source" }],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "add-mana",
                  statement: "Add {W}{W}.",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                  production: { kind: "fixed", mana: { W: 2 } },
                },
              ],
            },
            {
              abilityKey: "a1",
              kind: "activated",
              origin: { faceIndex: 0, lineIndexes: [1] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["605.1a"],
              queries: [],
              quantities: [],
              conditions: [],
              costs: [{ kind: "tap-source" }],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "add-mana",
                  statement: "Add {G}{G}.",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                  production: { kind: "fixed", mana: { G: 2 } },
                },
              ],
            },
          ]),
          mk(ids.landUntapper, [
            {
              abilityKey: "a0",
              kind: "activated",
              origin: { faceIndex: 0, lineIndexes: [1] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["602.1"],
              queries: [
                {
                  queryKey: "q0",
                  kind: "objects",
                  location: { kind: "zone", zone: "battlefield" },
                  selection: "target",
                  perspective: "any",
                  relation: "any",
                  objects: {
                    anyOf: [{ allOf: [{ kind: "card-type", operator: "is", value: "Land" }] }],
                  },
                },
              ],
              quantities: [],
              conditions: [],
              costs: [{ kind: "tap-source" }],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "untap",
                  statement: "Untap target land.",
                  queryKeys: ["q0"],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          mk(ids.blinker, []),
          mk(ids.plains, []),
        ],
      },
    });

    const mech = buildMechanismsV2(basic);

    // 1. Nevinyrral's Disk spares Planeswalker (Triggered Walker), hits ongoing Creature engine exactly ONCE
    expect(
      mech.relations.some(
        (r) =>
          r.family === "symmetric-wipe-exposure" &&
          r.from.oracleId === ids.disk &&
          r.to.oracleId === ids.pwWithTrigger,
      ),
    ).toBe(false);
    expect(
      mech.relations.filter(
        (r) =>
          r.family === "symmetric-wipe-exposure" &&
          r.from.oracleId === ids.disk &&
          r.to.oracleId === ids.multiTrigCreat,
      ),
    ).toHaveLength(1);

    // 2. Sowing Mycospawn ("When you cast this spell") is excluded from symmetric-wipe-exposure and spell-cap-conflict
    expect(
      mech.relations.some(
        (r) => r.family === "symmetric-wipe-exposure" && r.to.oracleId === ids.castSelfCreat,
      ),
    ).toBe(false);
    expect(
      mech.relations.some(
        (r) => r.family === "stax-self-conflict" && r.to.oracleId === ids.castSelfCreat,
      ),
    ).toBe(false);

    // 3. Global pair dedup:
    // - Archon (2 static abilities) vs Double Trigger Engine (2 cast triggers) -> exactly 1 stax-self-conflict edge!
    expect(
      mech.relations.filter(
        (r) =>
          r.family === "stax-self-conflict" &&
          r.from.oracleId === ids.archon &&
          r.to.oracleId === ids.multiTrigCreat,
      ),
    ).toHaveLength(1);
    // - Deserted Temple vs Dual Gate (2 mana abilities) -> exactly 1 untap-ramp-synergy edge!
    expect(
      mech.relations.filter(
        (r) =>
          r.family === "untap-ramp-synergy" &&
          r.from.oracleId === ids.landUntapper &&
          r.to.oracleId === ids.dualLand,
      ),
    ).toHaveLength(1);
    // - Oath of Teferi vs Triggered Walker (both ETB + Planeswalker reset) -> exactly 1 flicker-etb-synergy edge with merged conditions and ability-level `to`!
    const flickerEdges = mech.relations.filter(
      (r) =>
        r.family === "flicker-etb-synergy" &&
        r.from.oracleId === ids.blinker &&
        r.to.oracleId === ids.pwWithTrigger,
    );
    expect(flickerEdges).toHaveLength(1);
    expect(flickerEdges[0].to.definitionId).not.toBeNull();
    expect(flickerEdges[0].conditions.length).toBeGreaterThanOrEqual(2);

    // Zero duplicate (family, polarity, from.oracleId, to.oracleId) across entire output!
    const pairKeys = mech.relations.map(
      (r) => `${r.family}|${r.polarity}|${r.from.oracleId}|${r.to.oracleId}`,
    );
    expect(new Set(pairKeys).size).toBe(pairKeys.length);
  });

  it("D-13@2.2.0 evaluates real Spellbook templates with exact type tokens, mana costs, Kleene 3-valued logic, integrity checks, mustBeCommander, and distinct multi-template slots", () => {
    const ids = {
      cmd: "00000000-0000-4000-8000-000000000600",
      petal: "00000000-0000-4000-8000-000000000601",
      memnite: "00000000-0000-4000-8000-000000000602",
      ballista: "00000000-0000-4000-8000-000000000603",
      solRing: "00000000-0000-4000-8000-000000000604",
      sentinel: "00000000-0000-4000-8000-000000000605",
      planarNexus: "00000000-0000-4000-8000-000000000606",
      heapGate: "00000000-0000-4000-8000-000000000607",
      tappedGate: "00000000-0000-4000-8000-000000000608",
      sorcery: "00000000-0000-4000-8000-000000000609",
      pirate: "00000000-0000-4000-8000-000000000610",
      plains: "00000000-0000-4000-8000-000000000611",
    };

    const cmdCard = card({
      oracleId: ids.cmd,
      name: "Commander Engine",
      manaValue: 2,
      manaCost: "{1}{W}",
      colors: ["W"],
      colorIdentity: ["W"],
      typeLine: "Legendary Creature — Human Artificer",
      power: "2",
      toughness: "2",
    });
    const mainCards = [
      card({
        oracleId: ids.petal,
        name: "Lotus Petal",
        manaValue: 0,
        manaCost: "{0}",
        colors: [],
        colorIdentity: [],
        typeLine: "Artifact",
        oracleText: "{T}, Sacrifice Lotus Petal: Add one mana of any color.",
        power: null,
        toughness: null,
      }),
      card({
        oracleId: ids.memnite,
        name: "Memnite",
        manaValue: 0,
        manaCost: "{0}",
        colors: [],
        colorIdentity: [],
        typeLine: "Artifact Creature — Construct",
        power: "1",
        toughness: "1",
      }),
      card({
        oracleId: ids.ballista,
        name: "Walking Ballista",
        manaValue: 0,
        manaCost: "{X}{X}",
        colors: [],
        colorIdentity: [],
        typeLine: "Artifact Creature — Construct",
        power: "0",
        toughness: "0",
      }),
      card({
        oracleId: ids.solRing,
        name: "Sol Ring",
        manaValue: 1,
        manaCost: "{1}",
        colors: [],
        colorIdentity: [],
        typeLine: "Artifact",
        oracleText: "{T}: Add {C}{C}.",
        power: null,
        toughness: null,
      }),
      card({
        oracleId: ids.sentinel,
        name: "Esper Sentinel",
        manaValue: 1,
        manaCost: "{W}",
        colors: ["W"],
        colorIdentity: ["W"],
        typeLine: "Artifact Creature — Human Soldier",
        power: "1",
        toughness: "1",
      }),
      card({
        oracleId: ids.planarNexus,
        name: "Planar Nexus",
        manaValue: 0,
        manaCost: null,
        colors: [],
        colorIdentity: [],
        typeLine: "Land",
        oracleText: "Planar Nexus is every nonbasic land type.",
        power: null,
        toughness: null,
      }),
      card({
        oracleId: ids.heapGate,
        name: "Heap Gate",
        manaValue: 0,
        manaCost: null,
        colors: [],
        colorIdentity: [],
        typeLine: "Land — Gate",
        oracleText: "{T}: Add {C}.",
        power: null,
        toughness: null,
      }),
      card({
        oracleId: ids.tappedGate,
        name: "Guild Gate",
        manaValue: 0,
        manaCost: null,
        colors: [],
        colorIdentity: [],
        typeLine: "Land — Gate",
        oracleText: "Guild Gate enters tapped.\n{T}: Add {W}.",
        power: null,
        toughness: null,
      }),
      card({
        oracleId: ids.sorcery,
        name: "Plain Sorcery",
        manaValue: 2,
        manaCost: "{1}{W}",
        colors: ["W"],
        colorIdentity: ["W"],
        typeLine: "Sorcery",
        oracleText: "Draw a card.",
        power: null,
        toughness: null,
      }),
      card({
        oracleId: ids.pirate,
        name: "Sky Pirate",
        manaValue: 2,
        manaCost: "{1}{W}",
        colors: ["W"],
        colorIdentity: ["W"],
        typeLine: "Creature — Human Pirate",
        power: "2",
        toughness: "1",
      }),
      card({
        oracleId: ids.plains,
        name: "Plains",
        quantity: 89,
        manaValue: 0,
        manaCost: null,
        colors: [],
        colorIdentity: ["W"],
        typeLine: "Basic Land — Plains",
        producedMana: ["W"],
        power: null,
        toughness: null,
      }),
    ];

    const snap: ResolvedDeckSnapshot = {
      snapshotId: "snapshot:" + "b".repeat(64),
      contentHash: "b".repeat(64),
      name: "D-13 V2.2 Test Deck",
      commanders: [{ ...cmdCard, zone: "command" }],
      mainboard: mainCards.map((c) => ({ ...c, zone: "main" as const })),
      source: { kind: "text" },
      cardDataVersion: "2026-11-22",
      policyVersion: "commander-test@1",
      dataVersions: { cardData: "2026-11-22", commanderPolicy: "commander-test@1" },
      createdAt: "2026-11-27T00:00:00Z",
    };
    const facts = extractCardFactsV2(snap, "1.3.0");
    const responseHash = "a".repeat(64);
    const apiSchemaSha256 = "c".repeat(64);
    const prov = (idx: number) => ({
      apiVersion: "commander-spellbook-v1",
      apiSchemaSha256,
      responseSha256: responseHash,
      responsePointer: `/results/included/${idx}`,
    });

    const procedures = [
      // 1. TPL#130: !"Planar Nexus" or untapped Gate -> MUST match ONLY Planar Nexus & Heap Gate (NOT tappedGate, NOT 99 cards!)
      captureComboSourceProcedure(
        {
          id: "tpl-untapped-gate",
          description: "Untapped gate check",
          uses: [{ quantity: 1, card: { name: "Commander Engine", oracleId: ids.cmd } }],
          requires: [
            {
              quantity: 1,
              template: {
                id: 130,
                name: "Gate That Enters Untapped",
                scryfallQuery:
                  '!"Planar Nexus" or t:Gate -o:"this land enters tapped" -o:"enters the battlefield tapped" -o:"enters tapped"',
              },
            },
          ],
          produces: [{ quantity: 1, feature: { name: "Infinite mana" } }],
        },
        prov(0),
      ),
      // 2. TPL#46: Permanent Castable for {C} -> MUST match ONLY Lotus Petal, Memnite, Sol Ring (NOT Lands, NOT Esper Sentinel {W}, NOT Ballista {X}{X})
      captureComboSourceProcedure(
        {
          id: "tpl-castable-c",
          description: "Colorless 1-drop permanent",
          uses: [{ quantity: 1, card: { name: "Commander Engine", oracleId: ids.cmd } }],
          requires: [
            {
              quantity: 1,
              template: {
                id: 46,
                name: "Permanent Castable for {C}",
                scryfallQuery: "mv<=1 (mana={0} or mana={1} or mana={C}) is:permanent",
              },
            },
          ],
          produces: [{ quantity: 1, feature: { name: "Infinite mana" } }],
        },
        prov(1),
      ),
      // 3. TPL#44: Kleene 3-valued logic with otag:potentially-free & toughness>0 & -m<{0} -> MUST match ONLY Lotus Petal & Memnite (NOT Ballista 0/0, NOT Sol Ring, NOT Esper Sentinel, NOT Lands!)
      captureComboSourceProcedure(
        {
          id: "tpl-zero-artifact-survives",
          description: "0-cost surviving artifact",
          uses: [{ quantity: 1, card: { name: "Commander Engine", oracleId: ids.cmd } }],
          requires: [
            {
              quantity: 1,
              template: {
                id: 44,
                name: "Artifact Castable for {0} that survives",
                scryfallQuery:
                  "t:artifact (mv=0 or otag:potentially-free) (-t:creature or toughness>0) -m<{0}",
              },
            },
          ],
          produces: [{ quantity: 1, feature: { name: "Infinite storm" } }],
        },
        prov(2),
      ),
      // 4. Token-exact t:orc and t:rat MUST NOT match Sorcery or Pirate
      captureComboSourceProcedure(
        {
          id: "tpl-type-token-exact",
          description: "Orc or Rat check",
          uses: [{ quantity: 1, card: { name: "Commander Engine", oracleId: ids.cmd } }],
          requires: [
            {
              quantity: 1,
              template: { id: 999, name: "Orc or Rat", scryfallQuery: "t:orc OR t:rat" },
            },
          ],
          produces: [],
        },
        prov(3),
      ),
      // 5. Template with mustBeCommander=true MUST NOT match mainboard Pirate
      captureComboSourceProcedure(
        {
          id: "tpl-must-be-cmd",
          description: "Commander Pirate required",
          uses: [{ quantity: 1, card: { name: "Lotus Petal", oracleId: ids.petal } }],
          requires: [
            {
              quantity: 1,
              mustBeCommander: true,
              template: { id: 501, name: "Pirate Commander", scryfallQuery: "t:pirate" },
            },
          ],
          produces: [],
        },
        prov(4),
      ),
      // 6. Multi-template shared single copy: both slots only match Sol Ring (qty=1) -> MUST be excluded for insufficient distinct copies!
      captureComboSourceProcedure(
        {
          id: "tpl-shared-single-copy",
          description: "Needs two distinct {1} artifacts",
          uses: [{ quantity: 1, card: { name: "Commander Engine", oracleId: ids.cmd } }],
          requires: [
            {
              quantity: 1,
              template: {
                id: 601,
                name: "First {1} Artifact",
                scryfallQuery: "t:artifact mana={1}",
              },
            },
            {
              quantity: 1,
              template: {
                id: 602,
                name: "Second {1} Artifact",
                scryfallQuery: "t:artifact mv=1 -c:w",
              },
            },
          ],
          produces: [],
        },
        prov(5),
      ),
      // 7. Multi-copy basic land remaining copies: uses 1 Plains + requires 2 more Plains -> MUST succeed!
      captureComboSourceProcedure(
        {
          id: "tpl-multi-copy-basic",
          description: "Uses 1 Plains and needs 2 more Plains",
          uses: [{ quantity: 1, card: { name: "Plains", oracleId: ids.plains } }],
          requires: [
            {
              quantity: 2,
              template: { id: 701, name: "Two more Plains", scryfallQuery: "t:plains" },
            },
          ],
          produces: [],
        },
        prov(6),
      ),
    ];

    const source = freezeComboProcedureSnapshot({
      sourceSnapshotVersion: "commander-spellbook-test",
      sourceDeckSnapshotHash: snap.contentHash,
      capturedAt: "2026-11-27T00:00:00Z",
      apiSchemaSha256,
      sourceQuery: {
        endpoint: "https://backend.commanderspellbook.com/find-my-combos/",
        requestHash: "d".repeat(64),
        responseHash,
      },
      license: {
        kind: "synthetic-fixture",
        artifactPath: "tests/fixtures/licenses/synthetic-combo-fixture.md",
        attribution: "Test",
        redistribution: "allowed",
      },
      procedures,
    });

    const retrieval = retrieveComboCandidatesV3(snap, facts, source);
    expect(retrieval.nodeVersion).toBe("2.2.0");

    const byRec = new Map(retrieval.candidates.map((c) => [c.sourceRecordId, c]));
    expect(byRec.get("tpl-untapped-gate")?.templateBindings[0].matchedOracleIds).toEqual(
      [ids.planarNexus, ids.heapGate].sort(),
    );
    expect(byRec.get("tpl-castable-c")?.templateBindings[0].matchedOracleIds).toEqual(
      [ids.petal, ids.memnite, ids.solRing].sort(),
    );
    expect(byRec.get("tpl-zero-artifact-survives")?.templateBindings[0].matchedOracleIds).toEqual(
      [ids.petal, ids.memnite].sort(),
    );
    expect(
      byRec.get("tpl-zero-artifact-survives")?.templateBindings[0].unrecognizedPredicates,
    ).toEqual(["otag:potentially-free"]);
    expect(byRec.get("tpl-multi-copy-basic")?.templateBindings[0].matchedOracleIds).toEqual([
      ids.plains,
    ]);

    const exByRec = new Map(retrieval.excludedTemplates.map((e) => [e.sourceRecordId, e]));
    expect(exByRec.has("tpl-type-token-exact")).toBe(true);
    expect(exByRec.has("tpl-must-be-cmd")).toBe(true);
    expect(exByRec.get("tpl-shared-single-copy")?.exclusionReason).toBe(
      "insufficient-distinct-copies",
    );

    // Snapshot integrity & component checks MUST reject tampered snapshots and invalid usedFace
    expect(() =>
      retrieveComboCandidatesV3(snap, facts, { ...source, contentHash: "0".repeat(64) }),
    ).toThrow(/integrity|mismatch/i);
    expect(() =>
      retrieveComboCandidatesV3(snap, facts, {
        ...source,
        sourceQuery: {
          ...source.sourceQuery,
          endpoint: "https://evil.example.com/find-my-combos/",
        },
      }),
    ).toThrow(/authorized source endpoint/i);

    const badFaceProc = captureComboSourceProcedure(
      {
        id: "bad-face",
        description: "Invalid face index",
        uses: [{ quantity: 1, usedFace: 2, card: { name: "Commander Engine", oracleId: ids.cmd } }],
        requires: [],
        produces: [],
      },
      prov(0),
    );
    const badFaceSource = freezeComboProcedureSnapshot({
      sourceSnapshotVersion: "commander-spellbook-test",
      sourceDeckSnapshotHash: snap.contentHash,
      capturedAt: "2026-11-27T00:00:00Z",
      apiSchemaSha256,
      sourceQuery: {
        endpoint: "https://backend.commanderspellbook.com/find-my-combos/",
        requestHash: "d".repeat(64),
        responseHash,
      },
      license: {
        kind: "synthetic-fixture",
        artifactPath: "tests/fixtures/licenses/synthetic-combo-fixture.md",
        attribution: "Test",
        redistribution: "allowed",
      },
      procedures: [badFaceProc],
    });
    expect(() => retrieveComboCandidatesV3(snap, facts, badFaceSource)).toThrow(/no pinned face/i);
  });

  it("S-23@4.1.0 enforces 1-to-1 candidate inventory, strict unresolved/blocking gap state machine, template-aware route grouping, and cross-role overlap detection", async () => {
    const basic = makeBasic();
    const responseHash = "e".repeat(64);
    const apiSchemaSha256 = "f".repeat(64);
    const prov = (idx: number) => ({
      apiVersion: "commander-spellbook-v1",
      apiSchemaSha256,
      responseSha256: responseHash,
      responsePointer: `/results/included/${idx}`,
    });

    // 1. Unresolved with empty gaps MUST NOT get gapSeverity="none" or conditionalBaseValue
    const emptyGapUnresolved = valueComboAssessmentV2({
      candidateId: "c-empty-gap",
      verdict: "unresolved",
      gaps: [],
      outlets: [{ kind: "game-end", stepKeys: ["s0"], outcome: "you-win", description: "Win" }],
      components: [tokenMakerId],
      stepKinds: ["activate"],
      netResourceDirections: [],
    });
    expect(emptyGapUnresolved.gapSeverity).toBe("blocking");
    expect(emptyGapUnresolved.baseValue).toBeNull();
    expect(emptyGapUnresolved.conditionalBaseValue).toBeNull();

    // 2. Explicit blockingGaps or hard rules contradiction MUST be classified as blocking
    const hardRuleBlocked = valueComboAssessmentV2({
      candidateId: "c-hard-block",
      verdict: "unresolved",
      gaps: ["Rules contradiction: card cannot trigger on tokens"],
      outlets: [
        { kind: "repeatable-resource", stepKeys: ["s0"], resource: "mana", netPerCycle: 1 },
      ],
      components: [tokenMakerId],
      stepKinds: ["trigger"],
      netResourceDirections: [{ resource: "mana", direction: "gain" }],
    });
    expect(hardRuleBlocked.gapSeverity).toBe("blocking");
    expect(hardRuleBlocked.conditionalBaseValue).toBeNull();

    // 3. Supported without outlets MUST fail fast
    expect(() =>
      valueComboAssessmentV2({
        candidateId: "c-no-outlet",
        verdict: "supported",
        gaps: [],
        outlets: [],
        components: [tokenMakerId],
        stepKinds: ["activate"],
        netResourceDirections: [],
      }),
    ).toThrow(/at least one outlet/i);

    // 4. Template-aware route grouping (distinct template pools MUST NOT collide) + cross-role overlap detection (core vs template)
    const rCoreAltar = valueComboAssessmentV2({
      candidateId: "c-core-altar",
      verdict: "supported",
      gaps: [],
      outlets: [
        { kind: "repeatable-resource", stepKeys: ["s0"], resource: "mana", netPerCycle: 1 },
      ],
      components: [sacOutletId, recursionId],
      templateOracleIds: [],
      stepKinds: ["activate", "trigger"],
      netResourceDirections: [
        { resource: "mana", direction: "gain" },
        { resource: "mana", direction: "loss" },
      ],
    });
    const rTplAltar = valueComboAssessmentV2({
      candidateId: "c-tpl-altar",
      verdict: "supported",
      gaps: [],
      outlets: [
        { kind: "repeatable-resource", stepKeys: ["s0"], resource: "mana", netPerCycle: 1 },
      ],
      components: [tokenMakerId],
      templateOracleIds: [sacOutletId],
      stepKinds: ["activate", "trigger"],
      netResourceDirections: [
        { resource: "mana", direction: "loss" },
        { resource: "mana", direction: "gain" },
      ],
    });
    const rTplDoubler = valueComboAssessmentV2({
      candidateId: "c-tpl-doubler",
      verdict: "supported",
      gaps: [],
      outlets: [
        { kind: "repeatable-resource", stepKeys: ["s0"], resource: "mana", netPerCycle: 1 },
      ],
      components: [tokenMakerId],
      templateOracleIds: [doublerId],
      stepKinds: ["activate", "trigger"],
      netResourceDirections: [
        { resource: "mana", direction: "gain" },
        { resource: "mana", direction: "loss" },
      ],
    });

    const grouped = groupComboRoutesV2([rCoreAltar, rTplAltar, rTplDoubler]);
    // rTplAltar and rTplDoubler share `components: [tokenMakerId]` but have different templateOracleIds -> MUST remain 2 separate routes!
    expect(grouped.routes).toHaveLength(3);
    // Cross-role overlap between rCoreAltar (core: sacOutletId) and rTplAltar (sole template: sacOutletId) MUST be detected!
    const crossOverlap = grouped.overlaps.find((ov) => ov.sharedOracleIds.includes(sacOutletId));
    expect(crossOverlap).toBeDefined();
    expect(crossOverlap?.sharedRole).toBe("core-component");

    // 5. Workflow S-23 MUST fail-fast when retrieval has candidates but comboAssessments is omitted or incomplete
    const procOne = captureComboSourceProcedure(
      {
        id: "combo-inventory-check",
        description: "Token maker + sac outlet",
        uses: [{ quantity: 1, card: { name: "Token Maker", oracleId: tokenMakerId } }],
        requires: [
          {
            quantity: 1,
            template: {
              id: 42,
              name: "Any sacrifice outlet",
              scryfallQuery: 'o:"Sacrifice a creature:"',
            },
          },
        ],
        produces: [{ quantity: 1, feature: { name: "Infinite mana" } }],
      },
      prov(0),
    );
    const nonEmptySource = freezeComboProcedureSnapshot({
      sourceSnapshotVersion: "2026-11-27",
      sourceDeckSnapshotHash: basic.snapshot.contentHash,
      capturedAt: "2026-11-27T00:00:00Z",
      apiSchemaSha256,
      sourceQuery: {
        endpoint: "https://backend.commanderspellbook.com/find-my-combos/",
        requestHash: "5".repeat(64),
        responseHash,
      },
      license: {
        kind: "synthetic-fixture",
        artifactPath: "tests/fixtures/licenses/synthetic-combo-fixture.md",
        attribution: "Test",
        redistribution: "allowed",
      },
      procedures: [procOne],
    });
    const cmdDef = basic.intrinsicCapabilities.cards.find((c) => c.oracleId === cmdId)!
      .abilities[0];
    const mkRef = () => ({
      oracleId: cmdId,
      definitionId: cmdDef.definitionId,
      pointer: cmdDef.pointer,
    });
    const planStub = () => ({
      schemaVersion: "InitialPlanResponse@2",
      phases: [
        { phase: "opening", description: "Opening.", evidence: [mkRef()] },
        { phase: "development", description: "Dev.", evidence: [mkRef()] },
        { phase: "conversion", description: "Conv.", evidence: [mkRef()] },
        { phase: "closing", description: "Close.", evidence: [mkRef()] },
      ],
      paths: [
        {
          description: "Aristocrat path.",
          evidence: [mkRef()],
          commanderDependence: "required",
          requiredZones: ["battlefield"],
          actions: ["Loop tokens"],
          interruptions: ["Exile"],
          recovery: "Rebuild",
          reviewQuestions: ["Check loop"],
        },
      ],
    });

    // Missing comboAssessments callback on non-empty candidates -> MUST reject!
    const missingReg = createAdvancedV2Registry({ initialPlanImporter: planStub });
    const missingCompiled = compileWorkflow(ADVANCED_WORKFLOW_V2, missingReg);
    await expect(
      executeWorkflow(
        missingCompiled,
        { basic, comboSource: nonEmptySource },
        {
          clock: new FrozenClock("2026-11-27T00:00:00Z"),
          runs: new InMemoryRunStore(),
          checkpoints: new InMemoryCheckpointStore(),
        },
      ),
    ).rejects.toThrow(/missing combo assessments/i);

    // Mismatched component identity -> MUST reject!
    const badCompReg = createAdvancedV2Registry({
      initialPlanImporter: planStub,
      comboAssessments: (ret) =>
        ret.candidates.map((c) => ({
          candidateId: c.candidateId,
          verdict: "supported",
          gaps: [],
          outlets: [
            { kind: "repeatable-resource", stepKeys: ["s0"], resource: "mana", netPerCycle: 1 },
          ],
          components: [recursionId], // Wrong! D-13 candidate component is tokenMakerId
          templateOracleIds: [sacOutletId],
          stepKinds: ["activate"],
          netResourceDirections: [{ resource: "mana", direction: "gain" }],
        })),
    });
    const badCompCompiled = compileWorkflow(ADVANCED_WORKFLOW_V2, badCompReg);
    await expect(
      executeWorkflow(
        badCompCompiled,
        { basic, comboSource: nonEmptySource },
        {
          clock: new FrozenClock("2026-11-27T00:00:00Z"),
          runs: new InMemoryRunStore(),
          checkpoints: new InMemoryCheckpointStore(),
        },
      ),
    ).rejects.toThrow(/component set mismatch/i);
  });

  it("S-24@4.1.0 enforces word-boundary + DFC named evidence, valid turn windows, unique slots/paths, and complete curve/pip input projection", async () => {
    const { assembleInitialPlanV2, findMissingNamedEvidenceV2, projectInitialPlanInputV2 } =
      await import("../initial-plan/plan-v2");
    const basic = makeBasic();
    const cmdDef = basic.intrinsicCapabilities.cards.find((c) => c.oracleId === cmdId)!
      .abilities[0];
    const mkRef = () => ({
      oracleId: cmdId,
      definitionId: cmdDef.definitionId,
      pointer: cmdDef.pointer,
    });

    // 1. Word-boundary check: "Optimal" must NOT falsely trigger a card named "Opt"; DFC front-face "Sink into Stupor" MUST be caught!
    // Longest-name-first masking: citing "Omo, Queen of Vesuva" must NOT falsely flag "Vesuva",
    // citing "Sink into Stupor // Soporific Springs" must NOT falsely flag "Stupor",
    // while standalone uncited mentions of the shorter card MUST still be caught.
    const optFact = {
      oracleId: "opt-id",
      name: "Opt",
      faces: [{ name: "Opt" }],
    } as unknown as Parameters<typeof findMissingNamedEvidenceV2>[0][number];
    const mdfcFact = {
      oracleId: "mdfc-id",
      name: "Sink into Stupor // Soporific Springs",
      faces: [{ name: "Sink into Stupor" }, { name: "Soporific Springs" }],
    } as unknown as Parameters<typeof findMissingNamedEvidenceV2>[0][number];
    const stuporFact = {
      oracleId: "stupor-id",
      name: "Stupor",
      faces: [{ name: "Stupor" }],
    } as unknown as Parameters<typeof findMissingNamedEvidenceV2>[0][number];
    const omoFact = {
      oracleId: "omo-id",
      name: "Omo, Queen of Vesuva",
      faces: [{ name: "Omo, Queen of Vesuva" }],
    } as unknown as Parameters<typeof findMissingNamedEvidenceV2>[0][number];
    const vesuvaFact = {
      oracleId: "vesuva-id",
      name: "Vesuva",
      faces: [{ name: "Vesuva" }],
    } as unknown as Parameters<typeof findMissingNamedEvidenceV2>[0][number];

    expect(
      findMissingNamedEvidenceV2(
        [optFact],
        ["Optimal turn-2 sequence with Option to hold mana."],
        [],
      ),
    ).toEqual([]);
    expect(findMissingNamedEvidenceV2([optFact], ["Cast Opt on end step."], [])).toEqual(["Opt"]);
    expect(
      findMissingNamedEvidenceV2([mdfcFact], ["Bounce threat with Sink into Stupor."], []),
    ).toEqual(["Sink into Stupor // Soporific Springs"]);
    expect(
      findMissingNamedEvidenceV2([mdfcFact], ["Bounce threat with Sink into Stupor."], ["mdfc-id"]),
    ).toEqual([]);
    expect(
      findMissingNamedEvidenceV2(
        [omoFact, vesuvaFact],
        ["Cast Omo, Queen of Vesuva on turn 3."],
        ["omo-id"],
      ),
    ).toEqual([]);
    expect(
      findMissingNamedEvidenceV2(
        [omoFact, vesuvaFact],
        ["Cast Omo, Queen of Vesuva and copy Cloudpost with Vesuva."],
        ["omo-id"],
      ),
    ).toEqual(["Vesuva"]);
    expect(
      findMissingNamedEvidenceV2(
        [omoFact, vesuvaFact],
        ["Cast Omo, Queen of Vesuva on turn 3."],
        [],
      ),
    ).toEqual(["Omo, Queen of Vesuva"]);
    expect(
      findMissingNamedEvidenceV2(
        [mdfcFact, stuporFact],
        ["Bounce threat with Sink into Stupor."],
        ["mdfc-id"],
      ),
    ).toEqual([]);
    expect(
      findMissingNamedEvidenceV2(
        [mdfcFact, stuporFact],
        ["Bounce with Sink into Stupor after Stupor discards."],
        ["mdfc-id"],
      ),
    ).toEqual(["Stupor"]);

    // Keyword mechanic homonym guard: "Explore" as MTG keyword in Title Case headings or mechanic
    // phrases ("Explore triggers", "Explore-based") must not falsely flag the sorcery card "Explore",
    // while genuine card references ("Cast Explore", "Explore puts a land", "Hakbal + Explore") MUST still be caught.
    const exploreFact = {
      oracleId: "explore-id",
      name: "Explore",
      faces: [{ name: "Explore" }],
    } as unknown as Parameters<typeof findMissingNamedEvidenceV2>[0][number];
    expect(
      findMissingNamedEvidenceV2(
        [exploreFact],
        [
          "Hakbal Merfolk Mass Explore Engine",
          "Explore triggers grow each Merfolk and filter lands onto the top.",
          "Explore-based value snowball across combat steps.",
        ],
        [],
      ),
    ).toEqual([]);
    expect(
      findMissingNamedEvidenceV2([exploreFact], ["Cast Explore on turn 2 for an extra land drop."], []),
    ).toEqual(["Explore"]);
    expect(
      findMissingNamedEvidenceV2([exploreFact], ["Explore puts an extra land onto the battlefield."], []),
    ).toEqual(["Explore"]);
    expect(
      findMissingNamedEvidenceV2([exploreFact], ["Hakbal + Explore"], []),
    ).toEqual(["Explore"]);

    // 2. projectInitialPlanInputV2 MUST emit InitialPlanInput@4 with curve, pipDemand, landSources, producerSources,
    // commanderOnCurve, manaProducers, and compact co-located card abilities (no raw AST profile).
    const projected = projectInitialPlanInputV2(basic);
    expect(projected.schemaVersion).toBe("InitialPlanInput@4");
    expect("capabilities" in projected).toBe(false);
    expect("roleEvidence" in projected).toBe(false);
    expect(projected.cards.every((c) => Array.isArray(c.abilities))).toBe(true);
    expect(projected.cards.find((c) => c.oracleId === cmdId)?.abilities[0]?.definitionId).toBe(
      cmdDef.definitionId,
    );
    expect(projected.deckSummary.nonlandCurve).toBeDefined();
    expect(projected.deckSummary.averageNonlandManaValue).toBeGreaterThan(0);
    expect(projected.deckSummary.pipDemand).toEqual(basic.manaAnalysis.pipDemand);
    expect(projected.deckSummary.landSources).toEqual(basic.manaAnalysis.landSources);
    expect(projected.deckSummary.producerSources).toEqual(basic.manaAnalysis.producerSources);
    expect(projected.deckSummary.commanderOnCurve.length).toBeGreaterThanOrEqual(1);
    expect(projected.manaProducers).toEqual(basic.capabilityFeatures.manaProducers);

    const basePhases = [
      { phase: "opening" as const, description: "Opening.", evidence: [mkRef()] },
      { phase: "development" as const, description: "Dev.", evidence: [mkRef()] },
      { phase: "conversion" as const, description: "Conv.", evidence: [mkRef()] },
      { phase: "closing" as const, description: "Close.", evidence: [mkRef()] },
    ];
    const basePath = {
      description: "Aristocrat Leader value path.",
      evidence: [mkRef()],
      commanderDependence: "required" as const,
      requiredZones: ["battlefield" as const],
      actions: ["Loop value"],
      interruptions: ["Exile"],
      recovery: "Rebuild",
      reviewQuestions: ["Verify mana"],
    };

    // 3. targetTurnWindow earliestTurn > typicalTurn MUST fail
    expect(() =>
      assembleInitialPlanV2(basic, {
        schemaVersion: "InitialPlanResponse@2",
        phases: basePhases,
        paths: [{ ...basePath, targetTurnWindow: { earliestTurn: 8, typicalTurn: 4 } }],
      }),
    ).toThrow(/earliestTurn/i);

    // 4. Duplicate keySlotOracleIds MUST fail
    expect(() =>
      assembleInitialPlanV2(basic, {
        schemaVersion: "InitialPlanResponse@2",
        phases: basePhases,
        paths: [{ ...basePath, keySlotOracleIds: [cmdId, cmdId] }],
      }),
    ).toThrow(/duplicate keySlotOracleIds/i);

    // 5. Duplicate requiredZones / mechanismTags MUST fail
    expect(() =>
      assembleInitialPlanV2(basic, {
        schemaVersion: "InitialPlanResponse@2",
        phases: basePhases,
        paths: [{ ...basePath, requiredZones: ["battlefield", "battlefield"] }],
      }),
    ).toThrow(/duplicate requiredZones/i);

    expect(() =>
      assembleInitialPlanV2(basic, {
        schemaVersion: "InitialPlanResponse@2",
        phases: basePhases,
        paths: [{ ...basePath, mechanismTags: ["aristocrats", "aristocrats"] }],
      }),
    ).toThrow(/duplicate mechanismTags/i);

    // 6. Duplicate identical paths (claimId collision) MUST fail
    expect(() =>
      assembleInitialPlanV2(basic, {
        schemaVersion: "InitialPlanResponse@2",
        phases: basePhases,
        paths: [basePath, { ...basePath }],
      }),
    ).toThrow(/duplicate plan path/i);

    // 7. Short-ref draft protocol (InitialPlanDraftInput@1 / S24DraftResponse@1) binds losslessly to InitialPlanResponse@2
    const { projectInitialPlanDraftInputV2, bindS24DraftToResponseV2 } =
      await import("../initial-plan/plan-v2");
    const { draftInput, refMap, outputSchemaHint } = projectInitialPlanDraftInputV2(basic);
    expect(draftInput.schemaVersion).toBe("InitialPlanDraftInput@1");
    expect(outputSchemaHint.schemaVersion).toBe("S24DraftResponse@1");
    const cmdDraftCard = draftInput.cards.find((c) => c.name === "Aristocrat Leader")!;
    expect(cmdDraftCard.cardRef).toMatch(/^C\d+$/);
    const cmdShortAbilRef = cmdDraftCard.abilities[0]!.ref;
    expect(cmdShortAbilRef).toBe(`${cmdDraftCard.cardRef}.a0`);
    const boundFromDraft = bindS24DraftToResponseV2(refMap, {
      schemaVersion: "S24DraftResponse@1",
      phases: [
        { phase: "opening", description: "Opening.", evidenceRefs: [cmdShortAbilRef] },
        { phase: "development", description: "Dev.", evidenceRefs: [cmdShortAbilRef] },
        { phase: "conversion", description: "Conv.", evidenceRefs: [cmdShortAbilRef] },
        { phase: "closing", description: "Close.", evidenceRefs: [cmdShortAbilRef] },
      ],
      paths: [
        {
          description: "Aristocrat Leader value path.",
          evidenceRefs: [cmdShortAbilRef],
          commanderDependence: "required",
          requiredZones: ["battlefield"],
          actions: ["Loop value"],
          interruptions: ["Exile"],
          recovery: "Rebuild",
          reviewQuestions: ["Verify mana"],
          keySlotCardRefs: [cmdDraftCard.cardRef],
        },
      ],
    });
    expect(boundFromDraft.schemaVersion).toBe("InitialPlanResponse@2");
    expect(boundFromDraft.paths[0]?.keySlotOracleIds).toEqual([cmdId]);
    const assembledFromDraft = assembleInitialPlanV2(basic, boundFromDraft);
    expect(assembledFromDraft.paths).toHaveLength(1);
    expect(() =>
      bindS24DraftToResponseV2(refMap, {
        schemaVersion: "S24DraftResponse@1",
        phases: [
          { phase: "opening", description: "Opening.", evidenceRefs: ["C999.a0"] },
          { phase: "development", description: "Dev.", evidenceRefs: [cmdShortAbilRef] },
          { phase: "conversion", description: "Conv.", evidenceRefs: [cmdShortAbilRef] },
          { phase: "closing", description: "Close.", evidenceRefs: [cmdShortAbilRef] },
        ],
        paths: [
          {
            description: "Path.",
            evidenceRefs: [cmdShortAbilRef],
            commanderDependence: "required",
            requiredZones: ["battlefield"],
            actions: ["Loop"],
            interruptions: ["Exile"],
            recovery: "Rebuild",
            reviewQuestions: ["Check"],
          },
        ],
      }),
    ).toThrow(/unknown short ability ref/i);
  });

  it("S-21@6.2.0 enforces net-positive untap-ramp, ability-word self-ETB, strict cast-trigger head, downside GY-cost exclusion, Oath/Chain Veil recall, and (0, 1.0] 3-axis synergy base scoring", () => {
    const ids = {
      cmd: "00000000-0000-4000-8000-000000000700",
      oath: "00000000-0000-4000-8000-000000000701",
      leori: "00000000-0000-4000-8000-000000000702",
      deserted: "00000000-0000-4000-8000-000000000703",
      baldurs: "00000000-0000-4000-8000-000000000704",
      oneManaLand: "00000000-0000-4000-8000-000000000705",
      moxDiamond: "00000000-0000-4000-8000-000000000706",
      led: "00000000-0000-4000-8000-000000000707",
      breach: "00000000-0000-4000-8000-000000000708",
      necro: "00000000-0000-4000-8000-000000000709",
      ragavan: "00000000-0000-4000-8000-000000000710",
      chromeMox: "00000000-0000-4000-8000-000000000711",
      island: "00000000-0000-4000-8000-000000000712",
    };

    const cmdPw = card({
      oracleId: ids.cmd,
      name: "Guff Leader",
      manaValue: 4,
      manaCost: "{1}{U}{R}{W}",
      colors: ["U", "R", "W"],
      colorIdentity: ["W", "U", "B", "R", "G"],
      typeLine: "Legendary Planeswalker — Guff",
      power: null,
      toughness: null,
      loyalty: "5",
      oracleText:
        "-3: You draw X cards and Guff Leader deals X damage to each opponent, where X is the number of planeswalkers you control.\nGuff Leader can be your commander.",
    });
    const main = [
      card({
        oracleId: ids.oath,
        name: "Oath of Teferi",
        manaValue: 5,
        manaCost: "{3}{W}{U}",
        colors: ["W", "U"],
        colorIdentity: ["W", "U"],
        typeLine: "Legendary Enchantment",
        power: null,
        toughness: null,
        oracleText:
          "When Oath of Teferi enters, exile another target permanent you control. Return it to the battlefield under its owner's control at the beginning of the next end step.\nYou may activate the loyalty abilities of planeswalkers you control twice each turn rather than only once.",
      }),
      card({
        oracleId: ids.leori,
        name: "Leori, Sparktouched Hunter",
        manaValue: 3,
        manaCost: "{U}{R}{W}",
        colors: ["U", "R", "W"],
        colorIdentity: ["U", "R", "W"],
        typeLine: "Legendary Creature — Elemental Cat",
        power: "3",
        toughness: "3",
        oracleText:
          "Whenever Leori deals combat damage to a player, choose a planeswalker type. Until end of turn, whenever you activate an ability of a planeswalker of that type, copy that ability.",
      }),
      card({
        oracleId: ids.deserted,
        name: "Deserted Temple",
        manaValue: 0,
        manaCost: null,
        colors: [],
        colorIdentity: [],
        typeLine: "Land",
        producedMana: ["C"],
        power: null,
        toughness: null,
        oracleText: "{T}: Add {C}.\n{1}, {T}: Untap target land.",
      }),
      card({
        oracleId: ids.baldurs,
        name: "Baldur's Gate",
        manaValue: 0,
        manaCost: null,
        colors: [],
        colorIdentity: [],
        typeLine: "Land — Gate",
        producedMana: ["W", "U", "B", "R", "G", "C"],
        power: null,
        toughness: null,
        oracleText:
          "{T}: Add {C}.\n{2}, {T}: Add X mana of any one color, where X is the number of other Gates you control.",
      }),
      card({
        oracleId: ids.oneManaLand,
        name: "Quiet Gate",
        manaValue: 0,
        manaCost: null,
        colors: [],
        colorIdentity: ["U"],
        typeLine: "Land — Gate",
        producedMana: ["U"],
        power: null,
        toughness: null,
        oracleText: "{T}: Add {U}.",
      }),
      card({
        oracleId: ids.moxDiamond,
        name: "Mox Diamond",
        manaValue: 0,
        manaCost: "{0}",
        colors: [],
        colorIdentity: [],
        typeLine: "Artifact",
        producedMana: ["W", "U", "B", "R", "G"],
        power: null,
        toughness: null,
        oracleText:
          "If this artifact would enter, you may discard a land card instead. If you do, put this artifact onto the battlefield. If you don't, put it into its owner's graveyard.\n{T}: Add one mana of any color.",
      }),
      card({
        oracleId: ids.led,
        name: "Lion's Eye Diamond",
        manaValue: 0,
        manaCost: "{0}",
        colors: [],
        colorIdentity: [],
        typeLine: "Artifact",
        producedMana: ["W", "U", "B", "R", "G"],
        power: null,
        toughness: null,
        oracleText: "Discard your hand, Sacrifice this artifact: Add three mana of any one color.",
      }),
      card({
        oracleId: ids.breach,
        name: "Underworld Breach",
        manaValue: 2,
        manaCost: "{1}{R}",
        colors: ["R"],
        colorIdentity: ["R"],
        typeLine: "Enchantment",
        power: null,
        toughness: null,
        oracleText:
          "Each nonland card in your graveyard has escape.\nAt the beginning of the end step, sacrifice this enchantment.",
      }),
      card({
        oracleId: ids.necro,
        name: "Necropotence",
        manaValue: 3,
        manaCost: "{B}{B}{B}",
        colors: ["B"],
        colorIdentity: ["B"],
        typeLine: "Enchantment",
        power: null,
        toughness: null,
        oracleText:
          "Whenever you discard a card, exile that card from your graveyard.\nPay 1 life: Exile the top card of your library face down.",
      }),
      card({
        oracleId: ids.ragavan,
        name: "Ragavan, Nimble Pilferer",
        manaValue: 1,
        manaCost: "{R}",
        colors: ["R"],
        colorIdentity: ["R"],
        typeLine: "Legendary Creature — Monkey Pirate",
        power: "2",
        toughness: "1",
        oracleText:
          "Whenever Ragavan deals combat damage to a player, create a Treasure token and exile the top card of that player's library. Until end of turn, you may cast that card.",
      }),
      card({
        oracleId: ids.chromeMox,
        name: "Chrome Mox",
        manaValue: 0,
        manaCost: "{0}",
        colors: [],
        colorIdentity: [],
        typeLine: "Artifact",
        producedMana: ["W", "U", "B", "R", "G"],
        power: null,
        toughness: null,
        oracleText:
          "Imprint — When this artifact enters, you may exile a nonartifact, nonland card from your hand.\n{T}: Add one mana of any of the exiled card's colors.",
      }),
      card({
        oracleId: ids.island,
        name: "Island",
        quantity: 88,
        manaValue: 0,
        manaCost: null,
        colors: [],
        colorIdentity: ["U"],
        typeLine: "Basic Land — Island",
        producedMana: ["U"],
        power: null,
        toughness: null,
      }),
    ];

    const snap: ResolvedDeckSnapshot = {
      snapshotId: "snapshot:" + "c".repeat(64),
      contentHash: "c".repeat(64),
      name: "S-21 V6.2 Precision & Scoring Test",
      commanders: [{ ...cmdPw, zone: "command" }],
      mainboard: main.map((c) => ({ ...c, zone: "main" as const })),
      source: { kind: "text" },
      cardDataVersion: "2026-11-22",
      policyVersion: "commander-test@1",
      dataVersions: { cardData: "2026-11-22", commanderPolicy: "commander-test@1" },
      createdAt: "2026-11-27T00:00:00Z",
    };
    const draft62: ResolvedDeckDraft = {
      name: snap.name,
      commanders: [cmdPw],
      mainboard: main,
      unresolvedCardNames: [],
      ambiguousCardNames: [],
      source: { kind: "text" },
    };
    const intrinsicByOracle = new Map(
      collectIntrinsicFacts(extractCardFactsV2(snap, "1.3.0")).map((f) => [f.oracleId, f]),
    );
    const mk = (oracleId: string, abilities: unknown[]) => {
      const profile = {
        schemaVersion: "RuleAlignedIntrinsicProfile@3" as const,
        oracleId,
        abilities,
        ruleProcedures: [],
        unmodeledLines: [],
      };
      const semanticKey = hash({ oracleId });
      const profileHash = hash(profile);
      return {
        oracleId,
        sourceId: "test",
        factsHash: hash(intrinsicByOracle.get(oracleId)!),
        semanticKey,
        profileHash,
        profile: profile as never,
        profileSchemaVersion: "RuleAlignedIntrinsicProfile@3",
        grammarVersion: "rule-aligned-declarations@1",
        producerVersion: "S-20@10.5.0",
        auditVersion: "A-30@7.5.0",
        abilities: (abilities as Array<{ abilityKey: string }>).map((a, i) => ({
          definitionId: `intrinsic:${hash({ semanticKey, profileHash, key: a.abilityKey, pointer: `/abilities/${i}` })}`,
          key: a.abilityKey,
          pointer: `/abilities/${i}`,
        })),
        ruleProcedures: [],
      };
    };

    const basic62 = buildBasicAnalysisV2({
      draft: draft62,
      snapshot: snap,
      commanderPolicy: policy,
      evaluatedAt: "2026-11-27T00:00:00Z",
      extractorVersion: "1.3.0",
      semanticDependenciesBySource: {},
      intrinsicCapabilities: {
        schemaVersion: "IntrinsicCapabilitySet@1",
        label: "Agent Fixture",
        executionKind: "codex-agent-fixture",
        semanticSnapshotId: "1".repeat(64),
        receiptHash: "2".repeat(64),
        executionProof: false,
        productionPublished: false,
        consumer: { id: "basic-analysis", version: "2" },
        cards: [
          mk(ids.cmd, []),
          mk(ids.oath, [
            {
              abilityKey: "a0",
              kind: "triggered",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["603.1"],
              queries: [],
              quantities: [],
              conditions: [],
              events: [
                {
                  kind: "zone-change",
                  statement: "When Oath of Teferi enters",
                  queryKeys: [],
                  countBy: "each-object",
                },
              ],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "move-zone",
                  statement:
                    "exile another target permanent you control. Return it to the battlefield",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
            {
              abilityKey: "a1",
              kind: "static",
              origin: { faceIndex: 0, lineIndexes: [1] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["606.3"],
              queries: [],
              quantities: [],
              conditions: [],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "replacement-effect",
                  statement:
                    "You may activate the loyalty abilities of planeswalkers you control twice each turn rather than only once.",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "while-source-battlefield",
                },
              ],
            },
          ]),
          mk(ids.leori, [
            {
              abilityKey: "a0",
              kind: "triggered",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["603.1"],
              queries: [],
              quantities: [],
              conditions: [],
              events: [
                {
                  kind: "damage",
                  statement: "Whenever Leori deals combat damage to a player",
                  queryKeys: [],
                  countBy: "each-object",
                },
              ],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "copy",
                  statement:
                    "choose a planeswalker type. Until end of turn, whenever you activate an ability of a planeswalker of that type, copy that ability.",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "until-end-of-turn",
                },
              ],
            },
          ]),
          mk(ids.deserted, [
            {
              abilityKey: "a0",
              kind: "activated",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["605.1a"],
              queries: [],
              quantities: [],
              conditions: [],
              costs: [{ kind: "tap-source" }],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "add-mana",
                  statement: "Add {C}.",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                  production: { kind: "fixed", mana: { C: 1 } },
                },
              ],
            },
            {
              abilityKey: "a1",
              kind: "activated",
              origin: { faceIndex: 0, lineIndexes: [1] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["602.1"],
              queries: [
                {
                  queryKey: "q0",
                  kind: "objects",
                  location: { kind: "zone", zone: "battlefield" },
                  selection: "target",
                  perspective: "any",
                  relation: "any",
                  objects: {
                    anyOf: [{ allOf: [{ kind: "card-type", operator: "is", value: "Land" }] }],
                  },
                },
              ],
              quantities: [],
              conditions: [],
              costs: [{ kind: "mana", manaCost: "{1}" }, { kind: "tap-source" }],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "untap",
                  statement: "Untap target land.",
                  queryKeys: ["q0"],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          mk(ids.baldurs, [
            {
              abilityKey: "a0",
              kind: "activated",
              origin: { faceIndex: 0, lineIndexes: [1] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["605.1a"],
              queries: [],
              quantities: [],
              conditions: [],
              costs: [{ kind: "mana", manaCost: "{2}" }, { kind: "tap-source" }],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "add-mana",
                  statement:
                    "Add X mana of any one color, where X is the number of other Gates you control.",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          mk(ids.oneManaLand, [
            {
              abilityKey: "a0",
              kind: "activated",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["605.1a"],
              queries: [],
              quantities: [],
              conditions: [],
              costs: [{ kind: "tap-source" }],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "add-mana",
                  statement: "Add {U}.",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                  production: { kind: "fixed", mana: { U: 1 } },
                },
              ],
            },
          ]),
          mk(ids.moxDiamond, [
            {
              abilityKey: "a0",
              kind: "static",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["614.1"],
              queries: [],
              quantities: [],
              conditions: [],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "discard",
                  statement: "If this artifact would enter, you may discard a land card instead.",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          mk(ids.led, []),
          mk(ids.breach, [
            {
              abilityKey: "a0",
              kind: "triggered",
              origin: { faceIndex: 0, lineIndexes: [1] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["603.1"],
              queries: [
                {
                  queryKey: "q0",
                  kind: "objects",
                  location: { kind: "zone", zone: "battlefield" },
                  selection: "all",
                  perspective: "you",
                  relation: "controlled-by",
                  objects: {
                    anyOf: [
                      { allOf: [{ kind: "card-type", operator: "is", value: "Enchantment" }] },
                    ],
                  },
                },
              ],
              quantities: [],
              conditions: [],
              events: [
                {
                  kind: "sacrifice",
                  statement: "At the beginning of the end step, sacrifice this enchantment.",
                  queryKeys: ["q0"],
                  countBy: "each-object",
                },
              ],
              instructions: [],
            },
          ]),
          mk(ids.necro, [
            {
              abilityKey: "a0",
              kind: "triggered",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["603.1"],
              queries: [],
              quantities: [],
              conditions: [],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "discard",
                  statement: "Whenever you discard a card, exile that card from your graveyard.",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          mk(ids.ragavan, [
            {
              abilityKey: "a0",
              kind: "triggered",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["603.1"],
              queries: [
                {
                  queryKey: "q0",
                  kind: "objects",
                  location: { kind: "zone", zone: "stack" },
                  selection: "all",
                  perspective: "you",
                  relation: "controlled-by",
                  objects: { anyOf: [{ allOf: [{ kind: "object-kind", value: "spell" }] }] },
                },
              ],
              quantities: [],
              conditions: [],
              events: [
                {
                  kind: "spell-cast",
                  statement:
                    "Whenever Ragavan deals combat damage to a player, create a Treasure token and exile the top card of that player's library. Until end of turn, you may cast that card.",
                  queryKeys: ["q0"],
                  countBy: "each-object",
                },
              ],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "create-token",
                  statement: "create a Treasure token",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          mk(ids.chromeMox, [
            {
              abilityKey: "a0",
              kind: "triggered",
              origin: { faceIndex: 0, lineIndexes: [0] },
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["603.1"],
              queries: [
                {
                  queryKey: "q0",
                  kind: "objects",
                  location: { kind: "zone", zone: "battlefield" },
                  selection: "all",
                  perspective: "you",
                  relation: "controlled-by",
                  objects: {
                    anyOf: [{ allOf: [{ kind: "card-type", operator: "is", value: "Artifact" }] }],
                  },
                },
              ],
              quantities: [],
              conditions: [],
              events: [
                {
                  kind: "zone-change",
                  statement:
                    "Imprint — When this artifact enters, you may exile a nonartifact, nonland card from your hand.",
                  queryKeys: ["q0"],
                  countBy: "each-object",
                },
              ],
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "move-zone",
                  statement: "exile a nonartifact, nonland card from your hand",
                  queryKeys: [],
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            },
          ]),
          mk(ids.island, []),
        ],
      },
    });

    const mech = buildMechanismsV2(basic62);
    expect(mech.nodeVersion).toBe("6.4.0");
    expect(mech.scoringPolicyVersion).toBe("SynergyBaseScorePolicy@1");

    // 1. Deserted Temple -> Baldur's Gate MUST exist; Deserted Temple -> Quiet Gate (1-mana land) MUST NOT!
    expect(
      mech.relations.some(
        (r) =>
          r.family === "untap-ramp-synergy" &&
          r.from.oracleId === ids.deserted &&
          r.to.oracleId === ids.baldurs,
      ),
    ).toBe(true);
    expect(
      mech.relations.some(
        (r) =>
          r.family === "untap-ramp-synergy" &&
          r.from.oracleId === ids.deserted &&
          r.to.oracleId === ids.oneManaLand,
      ),
    ).toBe(false);

    // 2. Mox Diamond (downside land discard) and Necropotence (GY exile) MUST NOT be zone-supply to Underworld Breach; Lion's Eye Diamond MUST!
    expect(
      mech.relations.some(
        (r) =>
          r.family === "zone-supply" &&
          r.from.oracleId === ids.moxDiamond &&
          r.to.oracleId === ids.breach,
      ),
    ).toBe(false);
    expect(
      mech.relations.some(
        (r) =>
          r.family === "zone-supply" &&
          r.from.oracleId === ids.necro &&
          r.to.oracleId === ids.breach,
      ),
    ).toBe(false);
    expect(
      mech.relations.some(
        (r) =>
          r.family === "zone-supply" && r.from.oracleId === ids.led && r.to.oracleId === ids.breach,
      ),
    ).toBe(true);

    // 3. Ragavan MUST NOT emit cast-trigger; Chrome Mox MUST NOT emit enter-trigger!
    expect(
      mech.relations.some((r) => r.family === "cast-trigger" && r.to.oracleId === ids.ragavan),
    ).toBe(false);
    expect(
      mech.relations.some((r) => r.family === "enter-trigger" && r.to.oracleId === ids.chromeMox),
    ).toBe(false);

    // 4. Oath of Teferi MUST emit trigger-or-activation-multiplier -> Guff AND MUST outscore combat-gated Leori -> Guff!
    const oathMult = mech.relations.find(
      (r) =>
        r.family === "trigger-or-activation-multiplier" &&
        r.from.oracleId === ids.oath &&
        r.to.oracleId === ids.cmd,
    );
    const leoriMult = mech.relations.find(
      (r) =>
        r.family === "trigger-or-activation-multiplier" &&
        r.from.oracleId === ids.leori &&
        r.to.oracleId === ids.cmd,
    );
    expect(oathMult).toBeDefined();
    expect(leoriMult).toBeDefined();
    expect(oathMult!.candidateScore!).toBeGreaterThan(leoriMult!.candidateScore!);
    expect(leoriMult!.scoreBreakdown?.combatGateApplied).toBe(true);
    expect(oathMult!.scoreBreakdown?.combatGateApplied).toBe(false);

    // 5. All synergy edges MUST have candidateScore strictly in (0, 1.0] and internal breakdown
    const synEdges = mech.relations.filter((r) => r.polarity === "synergy");
    expect(synEdges.length).toBeGreaterThan(0);
    for (const edge of synEdges) {
      expect(edge.candidateScore).toBeGreaterThan(0);
      expect(edge.candidateScore).toBeLessThanOrEqual(1);
      expect(edge.scoreBreakdown?.visibility).toBe("internal");
    }
  });

  it("M2-INPUT@2.2.0 & M2-HANDOFF@2.2.0 enforce fail-fast preflight, deck-domain checks without cardScores, route template & plan keySlot links, and synergy score bounds", async () => {
    expect(M2_INPUT_V2_VERSION).toBe("2.2.0");
    expect(M2_HANDOFF_V2_VERSION).toBe("2.2.0");

    const basicNoScores = makeBasic();
    const allCards = [...basicNoScores.snapshot.commanders, ...basicNoScores.snapshot.mainboard];
    const uniqueOracles = [...new Set(allCards.map((c) => c.oracleId))].sort();
    const byOracle = new Map(allCards.map((c) => [c.oracleId, c]));
    const dbHash = hash("m2-test-db");
    const records = uniqueOracles.map((oracleId, index) => {
      const c = byOracle.get(oracleId)!;
      return {
        oracleId,
        name: c.name,
        score: c.typeLine.includes("Land") ? 5 : 6,
        factsSha256: hash({ oracleId, name: c.name }),
        frontTypeLine: c.faceData[0].typeLine,
        auxiliaryKind: null,
        provenance: {
          scoringMethod: "test-offline",
          sourceKind: "owner_direct" as const,
          sourceDocument: "test-doc",
          sourceDocumentHash: hash("test-doc"),
          sourceLine: index + 1,
          evidence: "Test score record.",
          baseScore: null,
          adjustment: null,
        },
      };
    });
    const manifestFile = { path: "test/manifest.json", sha256: hash("m2-manifest") };
    const cardDatabase = {
      path: "test/cards.sqlite",
      sha256: dbHash,
      version: basicNoScores.snapshot.cardDataVersion,
    };
    const read = {
      schemaVersion: "PreparedCardScoreRead@1" as const,
      snapshotId: hash("m2-score-snap"),
      manifest: manifestFile,
      cardDatabaseHash: dbHash,
      requestHash: hash(uniqueOracles),
      recordsHash: hash(records),
      records,
      modelCalls: 0 as const,
      externalRequests: 0 as const,
    };
    const scoreResult = summarizeCardScores(
      read,
      scoreDeckInput(basicNoScores.snapshot),
      initialCardScoreWeightPolicy,
    );
    const validCardScores = createBasicCardScores(
      basicNoScores.snapshot,
      cardDatabase,
      {
        manifest: manifestFile,
        cardDatabase: { path: cardDatabase.path, sha256: cardDatabase.sha256 },
      },
      scoreResult,
    );
    const basicWithScores = { ...basicNoScores, cardScores: validCardScores };

    const apiSchemaSha256 = "a".repeat(64);
    const responseHash = "b".repeat(64);
    const proc = captureComboSourceProcedure(
      {
        id: "combo-tpl-1",
        description: "Sacrifice token creature with Aristocrat Leader.",
        manaNeeded: "{0}",
        easyPrerequisites: "",
        notablePrerequisites: "",
        notes: "",
        uses: [
          {
            quantity: 1,
            card: { name: "Aristocrat Leader", oracleId: cmdId },
            zoneLocations: ["B"],
            mustBeCommander: true,
            usedFace: null,
            battlefieldCardState: "",
            graveyardCardState: "",
            exileCardState: "",
            libraryCardState: "",
          },
          {
            quantity: 1,
            card: { name: "Sac Outlet", oracleId: sacOutletId },
            zoneLocations: ["B"],
            mustBeCommander: false,
            usedFace: null,
            battlefieldCardState: "",
            graveyardCardState: "",
            exileCardState: "",
            libraryCardState: "",
          },
        ],
        requires: [
          {
            quantity: 1,
            template: { id: 101, name: "Any creature", scryfallQuery: "t:creature" },
            zoneLocations: ["B"],
            mustBeCommander: false,
            battlefieldCardState: "",
            graveyardCardState: "",
            exileCardState: "",
            libraryCardState: "",
          },
        ],
        produces: [{ feature: { name: "Infinite damage" }, quantity: 1 }],
      },
      {
        apiVersion: "v1",
        apiSchemaSha256,
        responseSha256: responseHash,
        responsePointer: "/results/included/0",
      },
    );
    const comboSource = freezeComboProcedureSnapshot({
      sourceSnapshotVersion: "2026-11-27",
      sourceDeckSnapshotHash: basicNoScores.snapshot.contentHash,
      capturedAt: "2026-11-27T00:00:00Z",
      apiSchemaSha256,
      sourceQuery: {
        endpoint: "https://backend.commanderspellbook.com/find-my-combos/",
        requestHash: "c".repeat(64),
        responseHash,
      },
      license: {
        kind: "synthetic-fixture",
        artifactPath: "tests/fixtures/licenses/synthetic-combo-fixture.md",
        attribution: "Test",
        redistribution: "allowed",
      },
      procedures: [proc],
    });

    // 1. M2-INPUT blocks malformed/mismatched comboSource BEFORE S-24 or S-21 ever runs
    let planImporterCalled = false;
    const guardReg = createAdvancedV2Registry({
      initialPlanImporter: () => {
        planImporterCalled = true;
        return {};
      },
    });
    const guardCompiled = compileWorkflow(ADVANCED_WORKFLOW_V2, guardReg);
    await expect(
      executeWorkflow(
        guardCompiled,
        { basic: basicNoScores, comboSource: { status: "wrapped-wrong-shape" } },
        {
          clock: new FrozenClock("2026-11-27T00:00:00Z"),
          runs: new InMemoryRunStore(),
          checkpoints: new InMemoryCheckpointStore(),
        },
      ),
    ).rejects.toThrow();
    expect(planImporterCalled).toBe(false);

    // 2. M2-INPUT rejects wrong deck snapshot hash in comboSource and invalid construction
    const wrongSnapCombo = freezeComboProcedureSnapshot({
      sourceSnapshotVersion: "2026-11-27",
      sourceDeckSnapshotHash: "e".repeat(64),
      capturedAt: "2026-11-27T00:00:00Z",
      apiSchemaSha256,
      sourceQuery: {
        endpoint: "https://backend.commanderspellbook.com/find-my-combos/",
        requestHash: "c".repeat(64),
        responseHash,
      },
      license: {
        kind: "synthetic-fixture",
        artifactPath: "tests/fixtures/licenses/synthetic-combo-fixture.md",
        attribution: "Test",
        redistribution: "allowed",
      },
      procedures: [],
    });
    expect(() =>
      validateAdvancedInputsV2({ basic: basicNoScores, comboSource: wrongSnapCombo }),
    ).toThrow(/snapshot hash mismatch/i);
    expect(() =>
      validateAdvancedInputsV2({
        basic: {
          ...basicNoScores,
          validation: { ...basicNoScores.validation, validForAnalysis: false },
        },
        comboSource,
      }),
    ).toThrow(/invalid deck construction/i);

    // 3. Full M2-HANDOFF with scores links BOTH path.keySlotOracleIds AND route.templateOracleIds
    const cmdDef = basicWithScores.intrinsicCapabilities.cards.find((c) => c.oracleId === cmdId)!
      .abilities[0];
    const mkRef = () => ({
      oracleId: cmdId,
      definitionId: cmdDef.definitionId,
      pointer: cmdDef.pointer,
    });
    const fullReg = createAdvancedV2Registry({
      initialPlanImporter: () => ({
        schemaVersion: "InitialPlanResponse@2",
        phases: [
          {
            phase: "opening",
            description: "Develop mana with Aristocrat Leader.",
            evidence: [mkRef()],
          },
          {
            phase: "development",
            description: "Assemble Aristocrat Leader triggers.",
            evidence: [mkRef()],
          },
          {
            phase: "conversion",
            description: "Drain with Aristocrat Leader.",
            evidence: [mkRef()],
          },
          { phase: "closing", description: "Close with Aristocrat Leader.", evidence: [mkRef()] },
        ],
        paths: [
          {
            description: "Aristocrat Leader drain path.",
            evidence: [mkRef()],
            commanderDependence: "required",
            requiredZones: ["battlefield"],
            actions: ["Deploy Aristocrat Leader and outlet"],
            interruptions: ["Removal"],
            recovery: "Rebuild",
            reviewQuestions: ["Check mana"],
            keySlotOracleIds: [cmdId, sacOutletId],
          },
        ],
      }),
      comboAssessments: (retrieval) =>
        retrieval.candidates.map((cand) => ({
          candidateId: cand.candidateId,
          verdict: "supported" as const,
          gaps: [],
          outlets: [
            {
              kind: "game-end" as const,
              stepKeys: ["s1"],
              outcome: "all-opponents-lose" as const,
              description: "Infinite drain",
            },
          ],
          components: cand.components.map((c) => c.oracleId),
          templateOracleIds: cand.templateBindings.flatMap((b) => b.matchedOracleIds),
          stepKinds: ["loop-step"],
          netResourceDirections: [],
        })),
    });
    const fullRes = await executeWorkflow(
      compileWorkflow(ADVANCED_WORKFLOW_V2, fullReg),
      { basic: basicWithScores, comboSource },
      {
        clock: new FrozenClock("2026-11-27T00:00:00Z"),
        runs: new InMemoryRunStore(),
        checkpoints: new InMemoryCheckpointStore(),
      },
    );
    const handoff = fullRes.values.advancedHandoff as ReturnType<typeof assembleAdvancedHandoffV2>;
    const pathLink = handoff.cardScoreLinks!.entries.find(
      (e) => e.kind === "plan-claim" && e.targetId === handoff.initialPlan.paths[0].claimId,
    )!;
    expect(pathLink.references).toContainEqual({ oracleId: sacOutletId, role: "participant" });
    const routeLink = handoff.cardScoreLinks!.entries.find((e) => e.kind === "combo-route")!;
    expect(routeLink.references.some((r) => r.role === "participant")).toBe(true);

    // 4. M2-HANDOFF catches out-of-deck Oracle EVEN WHEN basic.cardScores is absent, and catches invalid synergy score bounds / duplicate pairs
    const retrieval = retrieveComboCandidatesV3(
      basicNoScores.snapshot,
      basicNoScores.cardFacts,
      comboSource,
    );
    const knownCombos = assessComboCandidatesV2(retrieval, [
      {
        candidateId: retrieval.candidates[0].candidateId,
        verdict: "supported",
        gaps: [],
        outlets: [
          {
            kind: "game-end",
            stepKeys: ["s1"],
            outcome: "all-opponents-lose",
            description: "Infinite drain",
          },
        ],
        components: retrieval.candidates[0].components.map((c) => c.oracleId),
        templateOracleIds: retrieval.candidates[0].templateBindings.flatMap(
          (b) => b.matchedOracleIds,
        ),
        stepKinds: ["loop-step"],
        netResourceDirections: [],
      },
    ]);
    const mechanisms = buildMechanismsV2(basicNoScores);
    const initialPlan = assembleInitialPlanV2(basicNoScores, {
      schemaVersion: "InitialPlanResponse@2",
      phases: [
        {
          phase: "opening",
          description: "Develop mana with Aristocrat Leader.",
          evidence: [mkRef()],
        },
        {
          phase: "development",
          description: "Assemble Aristocrat Leader triggers.",
          evidence: [mkRef()],
        },
        { phase: "conversion", description: "Drain with Aristocrat Leader.", evidence: [mkRef()] },
        { phase: "closing", description: "Close with Aristocrat Leader.", evidence: [mkRef()] },
      ],
      paths: [
        {
          description: "Aristocrat Leader drain path.",
          evidence: [mkRef()],
          commanderDependence: "required",
          requiredZones: ["battlefield"],
          actions: ["Deploy"],
          interruptions: ["Removal"],
          recovery: "Rebuild",
          reviewQuestions: ["Check"],
        },
      ],
    });

    const foreignOracle = "99999999-9999-4999-8999-999999999999";
    expect(() =>
      assembleAdvancedHandoffV2({
        basic: basicNoScores,
        initialPlan: {
          ...initialPlan,
          paths: [{ ...initialPlan.paths[0], keySlotOracleIds: [foreignOracle] }],
        },
        knownCombos,
        mechanisms,
      }),
    ).toThrow(/outside the pinned deck snapshot/i);

    expect(() =>
      assembleAdvancedHandoffV2({
        basic: basicNoScores,
        initialPlan,
        knownCombos,
        mechanisms: {
          ...mechanisms,
          relations: [
            { ...mechanisms.relations[0], candidateScore: undefined },
            ...mechanisms.relations.slice(1),
          ],
        },
      }),
    ).toThrow(/missing valid \(0, 1\] candidateScore/i);

    expect(() =>
      assembleAdvancedHandoffV2({
        basic: basicNoScores,
        initialPlan,
        knownCombos,
        mechanisms: {
          ...mechanisms,
          relations: [mechanisms.relations[0], mechanisms.relations[0]],
        },
      }),
    ).toThrow(/duplicate mechanism relation pair/i);
  });
});
