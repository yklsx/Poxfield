import { describe, expect, it } from "vitest";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import type {
  CommanderPolicy,
  ResolvedDeckCard,
  ResolvedDeckDraft,
  ResolvedDeckSnapshot,
} from "@/lib/workflow/contracts";
import { collectIntrinsicFacts } from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import { extractCardFactsV2 } from "@/modules/data-foundation/card-facts-v2";
import {
  buildBasicAnalysisV2,
  type RoleAwareBasicHandoff as BasicAnalysisHandoffV7,
} from "../../01-basic-analysis/basic-v2";
import { buildMechanismsV2 } from "../synergies/mechanism-engine-v2";
import {
  classifyComboPrerequisiteBucket,
  estimateComboComponentManaV2,
  isDirectWinComboProduce,
  valueComboAssessmentV2,
} from "../combos/combo-v2";
import { projectInitialPlanInputV2 } from "../initial-plan/plan-v2";
import { classifyDeckArchetypeV2, classifyDeckArchetypeV3 } from "../archetype-classifier-v2";

function card(
  overrides: Partial<ResolvedDeckCard> & { oracleId: string; name: string },
): ResolvedDeckCard {
  const faceData = overrides.faceData ?? [
    {
      name: overrides.name,
      manaCost: overrides.manaCost ?? "{1}{G}",
      typeLine: overrides.typeLine ?? "Creature",
      oracleText: overrides.oracleText ?? null,
      colors: overrides.colors ?? ["G"],
      power: overrides.power ?? "2",
      toughness: overrides.toughness ?? "2",
      loyalty: overrides.loyalty ?? null,
    },
  ];
  return {
    quantity: 1,
    manaValue: 2,
    manaCost: "{1}{G}",
    colors: ["G"],
    colorIdentity: ["G"],
    producedMana: [],
    typeLine: "Creature",
    oracleText: null,
    keywords: [],
    layout: "normal",
    power: "2",
    toughness: "2",
    loyalty: null,
    legalities: { commander: "legal" },
    faceData,
    ...overrides,
  };
}

const POLICY: CommanderPolicy = {
  version: "commander-test@1",
  format: "commander",
  effectiveFrom: "2026-01-01T00:00:00Z",
  effectiveThrough: null,
  deckSize: 100,
  maximumCommanders: 2,
  bannedOracleIds: [],
};

function buildTestBasic(params: {
  name: string;
  commanders: ResolvedDeckCard[];
  mainboard: ResolvedDeckCard[];
  abilitiesByOracle?: Record<string, unknown[]>;
}): BasicAnalysisHandoffV7 {
  const snapshot: ResolvedDeckSnapshot = {
    snapshotId: "snapshot:" + hash(params.name),
    contentHash: hash(params.name + ":snapshot"),
    name: params.name,
    commanders: params.commanders.map((c) => ({ ...c, zone: "command" as const })),
    mainboard: params.mainboard.map((c) => ({ ...c, zone: "main" as const })),
    source: { kind: "text" },
    cardDataVersion: "2026-11-22",
    policyVersion: "commander-test@1",
    dataVersions: { cardData: "2026-11-22", commanderPolicy: "commander-test@1" },
    createdAt: "2026-11-30T00:00:00Z",
  };
  const draft: ResolvedDeckDraft = {
    name: params.name,
    commanders: params.commanders,
    mainboard: params.mainboard,
    unresolvedCardNames: [],
    ambiguousCardNames: [],
    source: { kind: "text" },
  };
  const facts = extractCardFactsV2(snapshot, "1.2.0");
  const intrinsicByOracle = new Map(collectIntrinsicFacts(facts).map((f) => [f.oracleId, f]));
  const allUnique = [
    ...new Map([...params.commanders, ...params.mainboard].map((c) => [c.oracleId, c])).values(),
  ];
  const cards = allUnique.map((c) => {
    const abilities = params.abilitiesByOracle?.[c.oracleId] ?? [];
    const profile = {
      schemaVersion: "RuleAlignedIntrinsicProfile@3" as const,
      oracleId: c.oracleId,
      abilities,
      ruleProcedures: [],
      unmodeledLines: [],
    };
    const semanticKey = hash({ oracleId: c.oracleId });
    const profileHash = hash(profile);
    return {
      oracleId: c.oracleId,
      sourceId: "test",
      factsHash: hash(intrinsicByOracle.get(c.oracleId)!),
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
  });

  return buildBasicAnalysisV2({
    draft,
    snapshot,
    commanderPolicy: POLICY,
    intrinsicCapabilities: {
      schemaVersion: "IntrinsicCapabilitySet@1",
      label: "Agent Fixture",
      executionKind: "codex-agent-fixture",
      semanticSnapshotId: "1".repeat(64),
      receiptHash: "2".repeat(64),
      executionProof: false,
      productionPublished: false,
      consumer: { id: "basic-analysis", version: "2" },
      cards,
    },
    semanticDependenciesBySource: {},
    extractorVersion: "1.2.0",
    evaluatedAt: "2026-11-30T00:00:00Z",
  });
}

describe("Module 2 V2 Node Optimizations (D1, D2, E1, G3, F1-a, S-24)", () => {
  it("D1: surfaces Parallel Lives as bidirectional engine-multiplier anchor with copy-weighted support in 22x Slime deck and zero numeric score fields", () => {
    const cmdId = "00000000-0000-4000-8000-000000001001";
    const parallelId = "00000000-0000-4000-8000-000000001002";
    const slimeId = "00000000-0000-4000-8000-000000001003";
    const singleTokenId = "00000000-0000-4000-8000-000000001004";
    const forestId = "00000000-0000-4000-8000-000000001005";

    const cmd = card({
      oracleId: cmdId,
      name: "Wort, the Raidmother",
      typeLine: "Legendary Creature — Goblin Shaman",
      manaCost: "{4}{R/G}{R/G}",
      manaValue: 6,
      colors: ["R", "G"],
      colorIdentity: ["R", "G"],
      oracleText:
        "When Wort enters, create two 1/1 red and green Goblin Warrior creature tokens. Each red or green instant or sorcery spell you cast has conspire.",
    });
    const parallel = card({
      oracleId: parallelId,
      name: "Parallel Lives",
      typeLine: "Enchantment",
      manaCost: "{3}{G}",
      manaValue: 4,
      colors: ["G"],
      colorIdentity: ["G"],
      oracleText:
        "If an effect would create one or more tokens under your control, it creates twice that many of those tokens instead.",
    });
    const slime = card({
      oracleId: slimeId,
      name: "Slime Against Humanity",
      quantity: 22,
      typeLine: "Sorcery",
      manaCost: "{2}{G}",
      manaValue: 3,
      colors: ["G"],
      colorIdentity: ["G"],
      oracleText:
        "Create a 0/0 green Ooze creature token with trample. Put X +1/+1 counters on it. A deck can have any number of cards named Slime Against Humanity.",
    });
    const singleToken = card({
      oracleId: singleTokenId,
      name: "Saproling Migration",
      quantity: 1,
      typeLine: "Sorcery",
      manaCost: "{1}{G}",
      manaValue: 2,
      colors: ["G"],
      colorIdentity: ["G"],
      oracleText: "Create two 1/1 green Saproling creature tokens.",
    });
    const forest = card({
      oracleId: forestId,
      name: "Forest",
      quantity: 75,
      typeLine: "Basic Land — Forest",
      manaCost: null,
      manaValue: 0,
      colors: [],
      colorIdentity: ["G"],
      producedMana: ["G"],
      power: null,
      toughness: null,
    });

    const basic = buildTestBasic({
      name: "Parallel Slime Test",
      commanders: [cmd],
      mainboard: [parallel, slime, singleToken, forest],
      abilitiesByOracle: {
        [parallelId]: [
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
                  "If an effect would create one or more tokens under your control, it creates twice that many of those tokens instead.",
                queryKeys: [],
                quantityKeys: [],
                duration: "while-source-battlefield",
              },
            ],
          },
        ],
        [slimeId]: [
          {
            abilityKey: "a0",
            kind: "spell",
            origin: { faceIndex: 0, lineIndexes: [0] },
            functionScope: { kind: "zones", zones: ["stack"] },
            ruleNumbers: ["111.1"],
            queries: [],
            quantities: [{ quantityKey: "v0", kind: "constant", value: 1 }],
            conditions: [],
            instructions: [
              {
                clauseKey: "c0",
                operation: "create-token",
                statement: "Create a 0/0 green Ooze creature token with trample.",
                queryKeys: [],
                quantityKeys: ["v0"],
                duration: "one-shot",
              },
            ],
          },
        ],
        [singleTokenId]: [
          {
            abilityKey: "a0",
            kind: "spell",
            origin: { faceIndex: 0, lineIndexes: [0] },
            functionScope: { kind: "zones", zones: ["stack"] },
            ruleNumbers: ["111.1"],
            queries: [],
            quantities: [{ quantityKey: "v0", kind: "constant", value: 2 }],
            conditions: [],
            instructions: [
              {
                clauseKey: "c0",
                operation: "create-token",
                statement: "Create two 1/1 green Saproling creature tokens.",
                queryKeys: [],
                quantityKeys: ["v0"],
                duration: "one-shot",
              },
            ],
          },
        ],
      },
    });

    const mech = buildMechanismsV2(basic);
    const multSlime = mech.relations.find(
      (r) => r.from.oracleId === parallelId && r.to.oracleId === slimeId,
    );
    const multSingle = mech.relations.find(
      (r) => r.from.oracleId === parallelId && r.to.oracleId === singleTokenId,
    );
    expect(multSlime).toBeDefined();
    expect(multSingle).toBeDefined();
    // Multi-copy saturation factor should make 22x Slime edge score strictly higher than 1x token maker of similar MV
    expect(multSlime!.candidateScore!).toBeGreaterThan(multSingle!.candidateScore!);

    // Parallel Lives must surface in anchors as engine-multiplier with >= 22 weighted support copies
    const parallelAnchor = mech.anchors?.find((a) => a.oracleId === parallelId);
    expect(parallelAnchor).toBeDefined();
    expect(parallelAnchor!.anchorRole).toBe("engine-multiplier");
    expect(parallelAnchor!.weightedSupportCopies).toBeGreaterThanOrEqual(22);

    // Privacy invariant: anchors MUST NOT contain candidateScore/scoreBreakdown
    for (const a of mech.anchors ?? []) {
      expect("candidateScore" in a).toBe(false);
      expect("scoreBreakdown" in a).toBe(false);
    }
  });

  it("D2: suppresses high-MV one-shot additional-cost sacrifice fodder (Vile Mutilator) below repeatable Enchantress engines", () => {
    const cmdId = "00000000-0000-4000-8000-000000002001";
    const enchantressId = "00000000-0000-4000-8000-000000002002";
    const mutilatorId = "00000000-0000-4000-8000-000000002003";
    const enchAId = "00000000-0000-4000-8000-000000002004";
    const enchBId = "00000000-0000-4000-8000-000000002005";
    const swampId = "00000000-0000-4000-8000-000000002006";

    const cmd = card({
      oracleId: cmdId,
      name: "Marina Vendrell",
      typeLine: "Legendary Creature — Human",
      manaCost: "{W}{U}{B}{R}{G}",
      manaValue: 5,
      colors: ["W", "U", "B", "R", "G"],
      colorIdentity: ["W", "U", "B", "R", "G"],
      oracleText:
        "When Marina Vendrell enters, reveal the top seven cards of your library. Put all enchantment cards from among them into your hand.",
    });
    const enchantress = card({
      oracleId: enchantressId,
      name: "Mesa Enchantress",
      typeLine: "Creature — Human Druid",
      manaCost: "{1}{W}{W}",
      manaValue: 3,
      colors: ["W"],
      colorIdentity: ["W"],
      oracleText: "Whenever you cast an enchantment spell, you may draw a card.",
    });
    const mutilator = card({
      oracleId: mutilatorId,
      name: "Vile Mutilator",
      typeLine: "Creature — Demon",
      manaCost: "{5}{B}{B}",
      manaValue: 7,
      colors: ["B"],
      colorIdentity: ["B"],
      oracleText:
        "As an additional cost to cast this spell, sacrifice an enchantment. Flying, trample. When Vile Mutilator enters, each opponent sacrifices a creature and loses 3 life.",
    });
    const enchA = card({
      oracleId: enchAId,
      name: "Unholy Annex",
      typeLine: "Enchantment — Room",
      manaCost: "{2}{B}",
      manaValue: 3,
      colors: ["B"],
      colorIdentity: ["B"],
      oracleText: "At the beginning of your end step, draw a card and lose 2 life.",
    });
    const enchB = card({
      oracleId: enchBId,
      name: "Enchantress's Presence",
      typeLine: "Enchantment",
      manaCost: "{2}{G}",
      manaValue: 3,
      colors: ["G"],
      colorIdentity: ["G"],
      oracleText: "Whenever you cast an enchantment spell, draw a card.",
    });
    const enchC = card({
      oracleId: "00000000-0000-4000-8000-000000002007",
      name: "Wild Growth",
      typeLine: "Enchantment — Aura",
      manaCost: "{G}",
      manaValue: 1,
      colors: ["G"],
      colorIdentity: ["G"],
      oracleText:
        "Enchant land. Whenever enchanted land is tapped for mana, its controller adds an additional {G}.",
    });
    const enchD = card({
      oracleId: "00000000-0000-4000-8000-000000002008",
      name: "Fertile Ground",
      typeLine: "Enchantment — Aura",
      manaCost: "{1}{G}",
      manaValue: 2,
      colors: ["G"],
      colorIdentity: ["G"],
      oracleText:
        "Enchant land. Whenever enchanted land is tapped for mana, its controller adds an additional one mana of any color.",
    });
    const swamp = card({
      oracleId: swampId,
      name: "Swamp",
      quantity: 93,
      typeLine: "Basic Land — Swamp",
      manaCost: null,
      manaValue: 0,
      colors: [],
      colorIdentity: ["B"],
      producedMana: ["B"],
      power: null,
      toughness: null,
    });

    const basic = buildTestBasic({
      name: "Enchantress vs Mutilator",
      commanders: [cmd],
      mainboard: [enchantress, mutilator, enchA, enchB, enchC, enchD, swamp],
      abilitiesByOracle: {
        [enchantressId]: [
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
                objects: {
                  anyOf: [{ allOf: [{ kind: "card-type", operator: "is", value: "Enchantment" }] }],
                },
                qualifier: null,
              },
            ],
            quantities: [{ quantityKey: "v0", kind: "constant", value: 1 }],
            conditions: [],
            events: [
              {
                kind: "spell-cast",
                statement: "Whenever you cast an enchantment spell",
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
        ],
        [mutilatorId]: [
          {
            abilityKey: "a0",
            kind: "spell",
            origin: { faceIndex: 0, lineIndexes: [0] },
            functionScope: { kind: "zones", zones: ["stack"] },
            ruleNumbers: ["118.8"],
            queries: [
              {
                queryKey: "q0",
                kind: "objects",
                location: { kind: "zone", zone: "battlefield" },
                selection: "chosen",
                perspective: "you",
                relation: "controlled-by",
                objects: {
                  anyOf: [{ allOf: [{ kind: "card-type", operator: "is", value: "Enchantment" }] }],
                },
                qualifier: null,
              },
            ],
            quantities: [{ quantityKey: "v0", kind: "constant", value: 1 }],
            conditions: [],
            costs: [
              {
                kind: "sacrifice",
                statement: "As an additional cost to cast this spell, sacrifice an enchantment.",
                queryKeys: ["q0"],
                quantityKeys: ["v0"],
              },
            ],
            instructions: [
              {
                clauseKey: "c0",
                operation: "sacrifice",
                statement: "each opponent sacrifices a creature",
                queryKeys: [],
                quantityKeys: ["v0"],
                duration: "one-shot",
              },
            ],
          },
        ],
      },
    });

    const mech = buildMechanismsV2(basic);
    const enchEdge = mech.relations.find(
      (r) => r.to.oracleId === enchantressId && r.from.oracleId === enchAId,
    );
    const mutEdge = mech.relations.find(
      (r) => r.to.oracleId === mutilatorId && r.from.oracleId === enchAId,
    );
    expect(enchEdge).toBeDefined();
    if (mutEdge) {
      expect(enchEdge!.candidateScore!).toBeGreaterThan(mutEdge.candidateScore! * 1.5);
    }
    const enchRank = (mech.anchors ?? []).findIndex((a) => a.oracleId === enchantressId);
    const mutRank = (mech.anchors ?? []).findIndex((a) => a.oracleId === mutilatorId);
    expect(enchRank).toBeGreaterThanOrEqual(0);
    if (mutRank >= 0) {
      expect(enchRank).toBeLessThan(mutRank);
    }
  });

  it("S-24: projects castable Room curve (CR 709.3a) while preserving CR 709.4 official rules MV and passing fineRoles/openingManaProfile", () => {
    const cmdId = "00000000-0000-4000-8000-000000003001";
    const roomId = "00000000-0000-4000-8000-000000003002";
    const islandId = "00000000-0000-4000-8000-000000003003";

    const cmd = card({
      oracleId: cmdId,
      name: "Elminster",
      typeLine: "Legendary Planeswalker — Elminster",
      manaCost: "{3}{W}{U}",
      manaValue: 5,
      colors: ["W", "U"],
      colorIdentity: ["W", "U"],
      oracleText:
        "Whenever you scry, the next instant or sorcery spell you cast this turn costs {X} less to cast. -3: Exile the top card of your library. Create a number of 1/1 blue Faerie Dragon creature tokens with flying equal to that card's mana value. Elminster can be your commander.",
      power: null,
      toughness: null,
      loyalty: "5",
    });
    const room = card({
      oracleId: roomId,
      name: "Secret Arcade // Dusty Parlor",
      typeLine: "Enchantment — Room // Enchantment — Room",
      layout: "split",
      manaCost: "{3}{W}{W} // {2}{W}",
      manaValue: 8,
      colors: ["W"],
      colorIdentity: ["W"],
      oracleText: null,
      power: null,
      toughness: null,
      faceData: [
        {
          name: "Secret Arcade",
          manaCost: "{3}{W}{W}",
          typeLine: "Enchantment — Room",
          oracleText:
            "Permanents you control and spells you control are enchantments in addition to their other types.",
          colors: ["W"],
          power: null,
          toughness: null,
          loyalty: null,
        },
        {
          name: "Dusty Parlor",
          manaCost: "{2}{W}",
          typeLine: "Enchantment — Room",
          oracleText: "Whenever you unlock a door, put a +1/+1 counter on target creature.",
          colors: ["W"],
          power: null,
          toughness: null,
          loyalty: null,
        },
      ],
    });
    const island = card({
      oracleId: islandId,
      name: "Island",
      quantity: 98,
      typeLine: "Basic Land — Island",
      manaCost: null,
      manaValue: 0,
      colors: [],
      colorIdentity: ["U"],
      producedMana: ["U"],
      power: null,
      toughness: null,
    });

    const basic = buildTestBasic({
      name: "Elminster Room Curve",
      commanders: [cmd],
      mainboard: [room, island],
    });

    const input = projectInitialPlanInputV2(basic);
    const roomCard = input.cards.find((c) => c.oracleId === roomId)!;
    // CR 709.4 official mana value preserved (8), CR 709.3a castable half exposed (3)
    expect(roomCard.manaValue).toBe(8);
    expect(roomCard.castableManaValue).toBe(3);
    // Curve uses castable MV (Room = 3, Commander = 5 -> average = 4.0, bucket 3 = 1, bucket 8 = 0)
    expect(input.deckSummary.nonlandCurve["3"]).toBe(1);
    expect(input.deckSummary.nonlandCurve["8"]).toBeUndefined();
    expect(input.deckSummary.averageNonlandManaValue).toBe(4);
    expect(input.deckSummary.openingManaProfile).toBeDefined();
    expect(input.deckSummary.majorCategoryTotals).toBeDefined();
  });

  it("E1 & G3: classifies 3 combo prerequisite buckets and computes exact Room-face combo startup mana (Secret Arcade = 5, total = 10)", () => {
    expect(
      classifyComboPrerequisiteBucket({
        gaps: [
          "Requires an opponent to have at least 7 cards in hand to loop Jeska's Will with Reiterate.",
        ],
      }),
    ).toBe("external-opponent-dependent");

    expect(
      classifyComboPrerequisiteBucket({
        gaps: [
          "Depends on an opponent having 6 or more cards in hand so Jeska's Will nets enough red mana to pay Reiterate's buyback.",
        ],
      }),
    ).toBe("external-opponent-dependent");

    expect(
      classifyComboPrerequisiteBucket({
        gaps: [
          "Ghostly Dancers + Secret Arcade produces infinite enchantment ETB triggers, but requires an additional in-deck outlet/payoff to win.",
        ],
      }),
    ).toBe("incomplete-loop-needs-in-deck-outlet");

    expect(
      classifyComboPrerequisiteBucket({
        gaps: ["Requires 6+ cards in graveyard and {R}{R} to start Underworld Breach escape loop."],
      }),
    ).toBe("standard-resource-setup");

    expect(
      classifyComboPrerequisiteBucket({
        gaps: [],
      }),
    ).toBe("none");

    // G3: Ghostly Dancers (5) + Secret Arcade // Dusty Parlor (3W/W = 5 on Secret Arcade, 2W = 3 on Dusty Parlor)
    const dancers = extractCardFactsV2(
      {
        snapshotId: "s",
        contentHash: "a".repeat(64),
        name: "t",
        commanders: [],
        mainboard: [
          {
            ...card({
              oracleId: "o1",
              name: "Ghostly Dancers",
              manaCost: "{3}{W}{W}",
              manaValue: 5,
              typeLine: "Creature — Spirit",
            }),
            zone: "main",
          },
          {
            ...card({
              oracleId: "o2",
              name: "Secret Arcade // Dusty Parlor",
              manaCost: "{3}{W}{W} // {2}{W}",
              manaValue: 8,
              layout: "split",
              typeLine: "Enchantment — Room // Enchantment — Room",
              faceData: [
                {
                  name: "Secret Arcade",
                  manaCost: "{3}{W}{W}",
                  typeLine: "Enchantment — Room",
                  oracleText: "Permanents are enchantments.",
                  colors: ["W"],
                  power: null,
                  toughness: null,
                  loyalty: null,
                },
                {
                  name: "Dusty Parlor",
                  manaCost: "{2}{W}",
                  typeLine: "Enchantment — Room",
                  oracleText: "Put a +1/+1 counter.",
                  colors: ["W"],
                  power: null,
                  toughness: null,
                  loyalty: null,
                },
              ],
            }),
            zone: "main",
          },
        ],
        source: { kind: "text" },
        cardDataVersion: "v1",
        policyVersion: "p1",
        dataVersions: { cardData: "v1", commanderPolicy: "p1" },
        createdAt: "2026-11-30T00:00:00Z",
      },
      "1.2.0",
    );

    // Without manaNeeded, referencing "Secret Arcade" in steps selects face 0 (MV 5), so 5 + 5 = 10 (NOT 5 + 3 = 8!)
    expect(
      estimateComboComponentManaV2(dancers, {
        description: "Cast Ghostly Dancers with Secret Arcade unlocked to loop ETB triggers.",
      }),
    ).toBe(10);

    // With explicit Spellbook manaNeeded "{3}{W}{W}{3}{W}{W}", parses directly to 10
    expect(
      estimateComboComponentManaV2(dancers, {
        manaNeeded: "{3}{W}{W}{3}{W}{W}",
        description: "",
      }),
    ).toBe(10);
  });

  it("F1-a: classifies archetypes accurately and guards Superfriends threshold (<5 planeswalkers)", () => {
    const cmdId = "00000000-0000-4000-8000-000000004001";
    const pw1Id = "00000000-0000-4000-8000-000000004002";
    const pw2Id = "00000000-0000-4000-8000-000000004003";
    const forestId = "00000000-0000-4000-8000-000000004099";

    // Only 2 planeswalkers total + 14 enchantments -> must be Enchantress, NEVER Superfriends!
    const cmd = card({
      oracleId: cmdId,
      name: "Sythis, Harvest's Hand",
      typeLine: "Legendary Enchantment Creature — Nymph",
      manaCost: "{G}{W}",
      manaValue: 2,
      colors: ["G", "W"],
      colorIdentity: ["G", "W"],
      oracleText: "Whenever you cast an enchantment spell, you gain 1 life and draw a card.",
    });
    const pw1 = card({
      oracleId: pw1Id,
      name: "Calix, Destiny's Hand",
      typeLine: "Legendary Planeswalker — Calix",
      manaCost: "{2}{G}{W}",
      manaValue: 4,
      colors: ["G", "W"],
      colorIdentity: ["G", "W"],
      oracleText:
        "+1: Look at the top four cards of your library. You may reveal an enchantment card from among them and put it into your hand.",
      power: null,
      toughness: null,
      loyalty: "4",
    });
    const pw2 = card({
      oracleId: pw2Id,
      name: "Elspeth, Sun's Champion",
      typeLine: "Legendary Planeswalker — Elspeth",
      manaCost: "{4}{W}{W}",
      manaValue: 6,
      colors: ["W"],
      colorIdentity: ["W"],
      oracleText: "+1: Create three 1/1 white Soldier creature tokens.",
      power: null,
      toughness: null,
      loyalty: "4",
    });
    const enchantments = Array.from({ length: 14 }, (_, i) =>
      card({
        oracleId: `00000000-0000-4000-8000-0000000041${String(i).padStart(2, "0")}`,
        name: `Test Enchantment ${i + 1}`,
        typeLine: "Enchantment",
        manaCost: "{1}{W}",
        manaValue: 2,
        colors: ["W"],
        colorIdentity: ["W"],
        oracleText: "Whenever you cast an enchantment spell, draw a card.",
      }),
    );
    const forest = card({
      oracleId: forestId,
      name: "Forest",
      quantity: 83,
      typeLine: "Basic Land — Forest",
      manaCost: null,
      manaValue: 0,
      colors: [],
      colorIdentity: ["G"],
      producedMana: ["G"],
      power: null,
      toughness: null,
    });

    const basic = buildTestBasic({
      name: "Enchantress Threshold Guard",
      commanders: [cmd],
      mainboard: [pw1, pw2, ...enchantments, forest],
    });
    const arch = classifyDeckArchetypeV2({ basic });
    expect(arch.primaryStyle).toBe("Engine");
    expect(arch.primaryTheme).toBe("enchantress");
    expect(arch.primaryLabel).not.toContain("Midrange");
    expect(arch.primaryLabel).toContain("Enchantress");
    expect(arch.topThemes.some((t) => t.theme === "superfriends")).toBe(false);
  });

  it("Combo Fix 1 & 2: direct-win library-bounded combos (Underworld Breach + Brain Freeze) are standard-resource-setup with game-end value, while mandatory CR 104.4b loops remain incomplete-loop-needs-in-deck-outlet", () => {
    const breachProduces = ["Near-infinite storm count", "Near-infinite mill"];
    expect(isDirectWinComboProduce(breachProduces)).toBe(true);
    expect(isDirectWinComboProduce(["Near-infinite self-mill"])).toBe(false);

    // Library-bounded direct win with escape-fuel gap MUST NOT be misclassified as incomplete-loop-needs-in-deck-outlet
    const breachBucket = classifyComboPrerequisiteBucket({
      gaps: [
        "Requires enough cards in graveyard and remaining library to pay escape costs and mill all opponents.",
      ],
      produces: breachProduces,
    });
    expect(breachBucket).toBe("standard-resource-setup");

    // Mandatory CR 104.4b draw loop MUST remain incomplete-loop-needs-in-deck-outlet
    const mandatoryDrawBucket = classifyComboPrerequisiteBucket({
      gaps: [
        "Mandatory infinite loop under CR 104.4b ends the game in a draw without an additional in-deck loop-breaker or instant-speed outlet.",
      ],
      produces: ["Infinite ETB"],
    });
    expect(mandatoryDrawBucket).toBe("incomplete-loop-needs-in-deck-outlet");

    // valueComboAssessmentV2 promotes direct-win Spellbook produces from finite-benefit (1) to game-end (4)
    const valued = valueComboAssessmentV2(
      {
        candidateId: "cand-breach-bf-led",
        verdict: "unresolved",
        gaps: ["Requires sufficient escape fuel in graveyard and library."],
        outlets: [
          {
            kind: "finite-benefit",
            stepKeys: ["s1"],
            description: "Bounded by library size.",
            limit: "library size",
          },
        ],
        components: ["oid-breach", "oid-bf", "oid-led"],
        stepKinds: ["cast", "sacrifice", "escape"],
        netResourceDirections: [{ resource: "mana", direction: "net-positive" }],
      },
      { produces: breachProduces },
    );
    expect(valued.prerequisiteBucket).toBe("standard-resource-setup");
    expect(valued.outletKinds).toContain("game-end");
    expect(valued.conditionalBaseValue).toBe(4);
  });
});

describe("role-aware archetype policy", () => {
  function shell() {
    const commander = card({
      oracleId: "00000000-0000-4000-8000-000000009001",
      name: "Test Commander",
      typeLine: "Legendary Creature",
      oracleText: "",
      manaValue: 7,
      manaCost: "{5}{U}{R}",
    });
    const spells = card({
      oracleId: "00000000-0000-4000-8000-000000009002",
      name: "Test Filter",
      quantity: 35,
      typeLine: "Instant",
      oracleText: "Draw a card.",
      manaValue: 1,
      manaCost: "{U}",
    });
    const rituals = card({
      oracleId: "00000000-0000-4000-8000-000000009003",
      name: "Test Ritual",
      quantity: 5,
      typeLine: "Instant",
      oracleText: "Add {R}{R}{R}.",
      manaValue: 1,
      manaCost: "{R}",
    });
    const land = card({
      oracleId: "00000000-0000-4000-8000-000000009004",
      name: "Island",
      quantity: 59,
      typeLine: "Basic Land — Island",
      oracleText: "",
      manaValue: 0,
      manaCost: null,
    });
    const basic = buildTestBasic({
      name: "Spell shell without storm payoff",
      commanders: [commander],
      mainboard: [
        ...Array.from({ length: 35 }, (_, i) => ({
          ...spells,
          quantity: 1,
          oracleId: "00000000-0000-4000-8000-" + String(9200 + i).padStart(12, "0"),
        })),
        ...Array.from({ length: 5 }, (_, i) => ({
          ...rituals,
          quantity: 1,
          oracleId: "00000000-0000-4000-8000-" + String(9300 + i).padStart(12, "0"),
        })),
        land,
      ],
    });
    basic.capabilityFeatures.fineRoles = basic.cardFacts
      .filter((f) => f.faces[0].cardTypes.includes("Instant"))
      .map((f) => ({
        entryId: hash(f.oracleId),
        oracleId: f.oracleId,
        zone: f.zone,
        quantity: f.quantity,
        majorCategory: f.name === "Test Ritual" ? "mana-acceleration" : "draw-selection",
        fineRole: f.name === "Test Ritual" ? "ritual-burst" : "cantrip",
        repeatable: false,
        efficiencyHint: "active",
        evidenceSource: "rule-pattern",
      }));
    return basic;
  }
  it("requires a storm payoff in addition to a cheap-spell shell", () => {
    const basic = shell();
    const old = classifyDeckArchetypeV2({ basic });
    expect(old.topThemes.some((t) => t.theme === "storm")).toBe(true);
    const next = classifyDeckArchetypeV3({ basic });
    expect(next.topThemes.some((t) => t.theme === "storm")).toBe(false);
    expect(next.schemaVersion).toBe("ArchetypeClassification@3");
  });
  it("is invariant under duplicate descriptions of the same component route", () => {
    const basic = shell();
    const route = {
      components: basic.cardFacts.slice(0, 2).map((f) => f.oracleId),
      maxConditionalValue: 4,
    };
    const once = classifyDeckArchetypeV3({ basic, comboRoutes: [route] });
    const many = classifyDeckArchetypeV3({ basic, comboRoutes: [route, route, route] });
    expect(many).toEqual(once);
  });
});
