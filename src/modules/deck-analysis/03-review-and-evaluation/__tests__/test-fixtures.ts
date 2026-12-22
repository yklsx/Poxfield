import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type { ResolvedDeckSnapshot, SnapshotCard } from "@/lib/workflow/contracts";
import { captureComboSourceProcedure } from "@/lib/analysis-v2/combo-source-procedure";
import { freezeComboProcedureSnapshot } from "@/lib/analysis-v2/combo-retrieval-v2";
import { extractCardFactsV2 } from "@/modules/data-foundation/card-facts-v2";
import { initialCardScoreWeightPolicy } from "@/modules/data-foundation/card-scores/contracts";
import { summarizeCardScores } from "@/modules/data-foundation/card-scores/weighted";
import {
  createBasicCardScores,
  scoreDeckInput,
  type BasicCardScores,
} from "../../01-basic-analysis/card-scores";
import {
  basicAnalysisHandoffV7Schema,
  type RoleAwareBasicHandoff as BasicAnalysisHandoffV7,
} from "../../01-basic-analysis/basic-v2";
import { projectStaticCharacteristicsV2 } from "../../01-basic-analysis/static/static-characteristics-v2";
import { retrieveComboCandidatesV3 } from "../../02-advanced-analysis/combos/combo-v2";
import {
  advancedAnalysisHandoffV4Schema,
  linkAdvancedCardScoresV2,
  type AdvancedAnalysisHandoffV4,
} from "../../02-advanced-analysis/workflow-v2";
import {
  MECHANISM_ENGINE_V2_VERSION,
  MECHANISM_POLICY_V2,
} from "../../02-advanced-analysis/synergies/mechanism-engine-v2";
import { buildA31ReviewRequestPacket } from "../audit/review-audit";
import type { OnlineReviewPackageV2, PlanPathRevision } from "../contracts";

export const TEST_ORACLES = {
  commander: "00000000-0000-4000-8000-000000000001",
  comboA: "00000000-0000-4000-8000-000000000002",
  comboB: "00000000-0000-4000-8000-000000000003",
  comboC: "00000000-0000-4000-8000-000000000004",
  tutor: "00000000-0000-4000-8000-000000000005",
  engine: "00000000-0000-4000-8000-000000000006",
  enabler1: "00000000-0000-4000-8000-000000000007",
  enabler2: "00000000-0000-4000-8000-000000000008",
  enabler3: "00000000-0000-4000-8000-000000000009",
  stax: "00000000-0000-4000-8000-000000000010",
  interaction: "00000000-0000-4000-8000-000000000011",
  extraTurn: "00000000-0000-4000-8000-000000000012",
  gameChanger: "00000000-0000-4000-8000-000000000013",
  forest: "00000000-0000-4000-8000-000000000090",
  swamp: "00000000-0000-4000-8000-000000000091",
  tappedDual: "00000000-0000-4000-8000-000000000092",
} as const;

function makeSnapshotCard(params: {
  oracleId: string;
  name: string;
  zone: "command" | "main";
  quantity: number;
  cmc: number;
  typeLine: string;
  oracleText: string;
  manaCost: string | null;
  colors: string[];
  colorIdentity: string[];
  producedMana?: string[];
}): SnapshotCard {
  return {
    oracleId: params.oracleId,
    name: params.name,
    zone: params.zone,
    quantity: params.quantity,
    manaValue: params.cmc,
    manaCost: params.manaCost,
    typeLine: params.typeLine,
    oracleText: params.oracleText,
    power: null,
    toughness: null,
    loyalty: null,
    colors: params.colors,
    colorIdentity: params.colorIdentity,
    producedMana: params.producedMana ?? [],
    keywords: [],
    layout: "normal",
    legalities: { commander: "legal" },
    faceData: [
      {
        name: params.name,
        manaCost: params.manaCost,
        typeLine: params.typeLine,
        oracleText: params.oracleText,
        colors: params.colors,
        power: null,
        toughness: null,
        loyalty: null,
      },
    ],
  };
}

function buildValidCardScores(
  snapshot: ResolvedDeckSnapshot,
  scoreByOracle: Record<string, number>,
): BasicCardScores {
  const cardDatabaseHash = hash("test-card-db-v1");
  const manifestFile = { path: "test/card-scores-manifest.json", sha256: hash("test-manifest-v1") };
  const cardDatabase = {
    path: "test/cards.sqlite",
    sha256: cardDatabaseHash,
    version: snapshot.cardDataVersion,
  };
  const allCards = [...snapshot.commanders, ...snapshot.mainboard];
  const uniqueOracles = [...new Set(allCards.map((c) => c.oracleId))].sort((a, b) =>
    a.localeCompare(b),
  );
  const byOracle = new Map(allCards.map((c) => [c.oracleId, c]));

  const records = uniqueOracles.map((oracleId, index) => {
    const card = byOracle.get(oracleId)!;
    const score = scoreByOracle[oracleId] ?? (card.typeLine.includes("Land") ? 5 : 6);
    return {
      oracleId,
      name: card.name,
      score,
      factsSha256: hash({ oracleId, name: card.name }),
      frontTypeLine: card.faceData[0].typeLine,
      auxiliaryKind: null,
      provenance: {
        scoringMethod: "test-offline-fixture",
        sourceKind: "owner_direct" as const,
        sourceDocument: "test-fixture",
        sourceDocumentHash: hash("test-doc"),
        sourceLine: index + 1,
        evidence: "Test fixture score record.",
        baseScore: null,
        adjustment: null,
      },
    };
  });

  const read = {
    schemaVersion: "PreparedCardScoreRead@1" as const,
    snapshotId: hash("test-score-snapshot"),
    manifest: manifestFile,
    cardDatabaseHash,
    requestHash: hash(uniqueOracles),
    recordsHash: hash(records),
    records,
    modelCalls: 0 as const,
    externalRequests: 0 as const,
  };

  const result = summarizeCardScores(read, scoreDeckInput(snapshot), initialCardScoreWeightPolicy);
  return createBasicCardScores(
    snapshot,
    cardDatabase,
    {
      manifest: manifestFile,
      cardDatabase: { path: cardDatabase.path, sha256: cardDatabase.sha256 },
    },
    result,
  );
}

export function createModule3Fixture(options?: {
  includeCardScores?: boolean;
  cardScoreValue?: number;
  includeCombo?: boolean;
  includeSecondOverlappingCombo?: boolean;
  overlapRole?: "core-component" | "template-or-mana";
  includeAntiSynergy?: boolean;
  includeCandidateLoop?: boolean;
  includeGameChanger?: boolean;
  includeExtraTurn?: boolean;
  comboGapSeverity?: "none" | "resolvable-in-module3" | "blocking";
  comboPriorVerdict?: "supported" | "unresolved" | "rejected";
  includeTutorPool?: boolean;
}) {
  const opts = {
    includeCardScores: true,
    cardScoreValue: 7,
    includeCombo: true,
    includeSecondOverlappingCombo: false,
    overlapRole: "core-component" as const,
    includeAntiSynergy: true,
    includeCandidateLoop: false,
    includeGameChanger: false,
    includeExtraTurn: false,
    comboGapSeverity: "none" as const,
    comboPriorVerdict: "supported" as const,
    includeTutorPool: true,
    ...options,
  };

  const commander = makeSnapshotCard({
    oracleId: TEST_ORACLES.commander,
    name: "Test Commander, Golgari Sage",
    zone: "command",
    quantity: 1,
    cmc: 4,
    typeLine: "Legendary Creature — Elf Druid",
    oracleText: "Whenever an enchantment enters the battlefield under your control, draw a card.",
    manaCost: "{2}{B}{G}",
    colors: ["B", "G"],
    colorIdentity: ["B", "G"],
  });

  const mainCards: SnapshotCard[] = [
    makeSnapshotCard({
      oracleId: TEST_ORACLES.comboA,
      name: "Combo Piece Alpha",
      zone: "main",
      quantity: 1,
      cmc: 2,
      typeLine: "Enchantment",
      oracleText: "Whenever you gain life, target opponent loses that much life.",
      manaCost: "{1}{B}",
      colors: ["B"],
      colorIdentity: ["B"],
    }),
    makeSnapshotCard({
      oracleId: TEST_ORACLES.comboB,
      name: "Combo Piece Beta",
      zone: "main",
      quantity: 1,
      cmc: 3,
      typeLine: "Enchantment",
      oracleText: "Whenever an opponent loses life, you gain that much life.",
      manaCost: "{2}{B}",
      colors: ["B"],
      colorIdentity: ["B"],
    }),
    makeSnapshotCard({
      oracleId: TEST_ORACLES.comboC,
      name: "Combo Piece Gamma",
      zone: "main",
      quantity: 1,
      cmc: 3,
      typeLine: "Creature — Vampire",
      oracleText: "Whenever an opponent loses life, you gain that much life.",
      manaCost: "{2}{B}",
      colors: ["B"],
      colorIdentity: ["B"],
    }),
    makeSnapshotCard({
      oracleId: TEST_ORACLES.tutor,
      name: "Enchantment Tutor",
      zone: "main",
      quantity: 4,
      cmc: 2,
      typeLine: "Sorcery",
      oracleText:
        "Search your library for an enchantment card, reveal it, put it into your hand, then shuffle.",
      manaCost: "{1}{G}",
      colors: ["G"],
      colorIdentity: ["G"],
    }),
    makeSnapshotCard({
      oracleId: TEST_ORACLES.engine,
      name: "Enchantress Engine",
      zone: "main",
      quantity: 6,
      cmc: 3,
      typeLine: "Creature — Druid",
      oracleText: "Whenever you cast an enchantment spell, draw a card.",
      manaCost: "{1}{G}{G}",
      colors: ["G"],
      colorIdentity: ["G"],
    }),
    makeSnapshotCard({
      oracleId: TEST_ORACLES.enabler1,
      name: "Cheap Enchantment One",
      zone: "main",
      quantity: 10,
      cmc: 1,
      typeLine: "Enchantment",
      oracleText: "At the beginning of your upkeep, mill a card.",
      manaCost: "{G}",
      colors: ["G"],
      colorIdentity: ["G"],
    }),
    makeSnapshotCard({
      oracleId: TEST_ORACLES.enabler2,
      name: "Cheap Enchantment Two",
      zone: "main",
      quantity: 10,
      cmc: 2,
      typeLine: "Enchantment",
      oracleText: "Tap: Add {G}.",
      manaCost: "{1}{G}",
      colors: ["G"],
      colorIdentity: ["G"],
      producedMana: ["G"],
    }),
    makeSnapshotCard({
      oracleId: TEST_ORACLES.enabler3,
      name: "Cheap Enchantment Three",
      zone: "main",
      quantity: 10,
      cmc: 2,
      typeLine: "Enchantment",
      oracleText: "Creatures you control get +1/+1.",
      manaCost: "{1}{B}",
      colors: ["B"],
      colorIdentity: ["B"],
    }),
    makeSnapshotCard({
      oracleId: TEST_ORACLES.stax,
      name: "Symmetric Stax Piece",
      zone: "main",
      quantity: 2,
      cmc: 3,
      typeLine: "Artifact",
      oracleText: "Each player can't draw more than one card each turn.",
      manaCost: "{3}",
      colors: [],
      colorIdentity: [],
    }),
    makeSnapshotCard({
      oracleId: TEST_ORACLES.interaction,
      name: "Golgari Removal",
      zone: "main",
      quantity: 10,
      cmc: 2,
      typeLine: "Instant",
      oracleText: "Destroy target nonland permanent.",
      manaCost: "{B}{G}",
      colors: ["B", "G"],
      colorIdentity: ["B", "G"],
    }),
    makeSnapshotCard({
      oracleId: TEST_ORACLES.extraTurn,
      name: opts.includeExtraTurn ? "Temporal Warp" : "Filler Growth",
      zone: "main",
      quantity: 1,
      cmc: 5,
      typeLine: "Sorcery",
      oracleText: opts.includeExtraTurn
        ? "Target player takes an extra turn after this one."
        : "Put a +1/+1 counter on target creature.",
      manaCost: "{3}{G}{G}",
      colors: ["G"],
      colorIdentity: ["G"],
    }),
    makeSnapshotCard({
      oracleId: TEST_ORACLES.gameChanger,
      name: opts.includeGameChanger ? "Demonic Tutor" : "Ordinary Scroll",
      zone: "main",
      quantity: 1,
      cmc: 2,
      typeLine: "Sorcery",
      oracleText: "Search your library for a card, put that card into your hand, then shuffle.",
      manaCost: "{1}{B}",
      colors: ["B"],
      colorIdentity: ["B"],
    }),
    makeSnapshotCard({
      oracleId: TEST_ORACLES.forest,
      name: "Forest",
      zone: "main",
      quantity: 18,
      cmc: 0,
      typeLine: "Basic Land — Forest",
      oracleText: "({T}: Add {G}.)",
      manaCost: null,
      colors: [],
      colorIdentity: ["G"],
      producedMana: ["G"],
    }),
    makeSnapshotCard({
      oracleId: TEST_ORACLES.swamp,
      name: "Swamp",
      zone: "main",
      quantity: 15,
      cmc: 0,
      typeLine: "Basic Land — Swamp",
      oracleText: "({T}: Add {B}.)",
      manaCost: null,
      colors: [],
      colorIdentity: ["B"],
      producedMana: ["B"],
    }),
    makeSnapshotCard({
      oracleId: TEST_ORACLES.tappedDual,
      name: "Golgari Guildgate",
      zone: "main",
      quantity: 10,
      cmc: 0,
      typeLine: "Land — Gate",
      oracleText: "Golgari Guildgate enters the battlefield tapped. {T}: Add {B} or {G}.",
      manaCost: null,
      colors: [],
      colorIdentity: ["B", "G"],
      producedMana: ["B", "G"],
    }),
  ];

  // Verify total = 100 physical cards (1 commander + 99 mainboard).
  const snapshotBase = {
    snapshotId: "snap-module3-test",
    name: "Module 3 Test Deck",
    commanders: [commander],
    mainboard: mainCards,
    source: { kind: "text" as const, rawText: "Module 3 test fixture" },
    cardDataVersion: "test-card-data@1",
    policyVersion: "1.0.0",
    dataVersions: { cardData: "test-card-data@1" },
    createdAt: "2026-11-25T00:00:00+08:00",
  };
  const snapshot: ResolvedDeckSnapshot = {
    ...snapshotBase,
    contentHash: hash(snapshotBase),
  };

  const allCards = [commander, ...mainCards];
  const cardFacts = extractCardFactsV2(snapshot, "1.2.0");

  const timelineBase = [0.45, 0.65, 0.78, 0.85, 0.9, 0.93, 0.95, 0.97, 0.98, 0.99];
  const manaAnalysis = {
    schemaVersion: "ManaAnalysisV2@1" as const,
    policyVersion: "ManaPolicyV2@1",
    model: "producer-aware" as const,
    quantities: {
      frontLandCount: 43,
      mdfcBackLandCount: 0,
      totalLandSources: 43,
      alwaysTappedLands: 10,
      conditionalTappedLands: 0,
      untappedLands: 33,
      bounceLands: 0,
      fetchLands: 0,
      nonlandProducers: 10,
    },
    pipDemand: { W: 0, U: 0, B: 28, R: 0, G: 36, C: 0 },
    landSources: { W: 0, U: 0, B: 25, R: 0, G: 28, C: 0 },
    producerSources: { W: 0, U: 0, B: 25, R: 0, G: 38, C: 0 },
    landDrops: [
      { turn: 1, probability: 0.99 },
      { turn: 2, probability: 0.96 },
      { turn: 3, probability: 0.89 },
      { turn: 4, probability: 0.81 },
      { turn: 5, probability: 0.72 },
      { turn: 6, probability: 0.63 },
      { turn: 7, probability: 0.55 },
      { turn: 8, probability: 0.48 },
    ],
    cards: allCards.map((c) => ({
      oracleId: c.oracleId,
      name: c.name,
      zone: c.zone,
      quantity: c.quantity,
      isMdfcSpellAndLand: false,
      targetTurn: Math.max(1, Math.round(c.manaValue || 1)),
      landOnlyOnCurve: 0.78,
      tappedAdjustedOnCurve: 0.74,
      producerAwareOnCurve: 0.84,
      landOnlyTimeline: timelineBase,
      tappedAdjustedTimeline: timelineBase.map((v) => Math.max(0, v - 0.05)),
      producerAwareTimeline: timelineBase,
    })),
  };

  const cardScores = opts.includeCardScores
    ? buildValidCardScores(
        snapshot,
        Object.fromEntries(allCards.map((c) => [c.oracleId, opts.cardScoreValue])),
      )
    : undefined;

  const basic: BasicAnalysisHandoffV7 = basicAnalysisHandoffV7Schema.parse({
    schemaVersion: "BasicAnalysisHandoff@7",
    visibility: "internal",
    snapshot,
    validation: {
      validForAnalysis: true,
      errors: [],
      warnings: [],
      policyVersion: "commander-test@1",
    },
    cardFacts,
    staticCharacteristics: projectStaticCharacteristicsV2(cardFacts, [], {
      snapshotHash: snapshot.contentHash,
    }),
    intrinsicCapabilities: {
      schemaVersion: "IntrinsicCapabilitySet@1",
      label: "Agent Fixture",
      executionKind: "codex-agent-fixture",
      semanticSnapshotId: hash("semantic-snap"),
      receiptHash: hash("receipt"),
      executionProof: false,
      productionPublished: false,
      consumer: { id: "basic-analysis", version: "2" },
      cards: cardFacts.map((f) => {
        const profile = {
          schemaVersion: "RuleAlignedIntrinsicProfile@3" as const,
          oracleId: f.oracleId,
          abilities: [],
          ruleProcedures: [],
          unmodeledLines: [],
        };
        return {
          oracleId: f.oracleId,
          sourceId: "test-fixture",
          factsHash: hash({ oracleId: f.oracleId, name: f.name }),
          semanticKey: hash({ oracleId: f.oracleId }),
          profileHash: hash(profile),
          profile,
          profileSchemaVersion: "RuleAlignedIntrinsicProfile@3" as const,
          grammarVersion: "rule-aligned-declarations@1",
          producerVersion: "S-20@10.5.0",
          auditVersion: "A-30@7.5.0",
          abilities: [],
          ruleProcedures: [],
        };
      }),
    },
    capabilityFeatures: {
      schemaVersion: "BasicCapabilityFeatures@2",
      projectionVersion: "PreparedCapabilityProjection@2",
      rolePolicyVersion: "BasicRolePolicy@2",
      roles: [
        {
          roleId: hash("r-draw-cmd"),
          oracleId: TEST_ORACLES.commander,
          zone: "command",
          quantity: 1,
          faceIndex: 0,
          definitionId: "def-1",
          locator: "/abilities/0",
          role: "draw-selection",
          subRole: null,
          operation: "draw",
          subject: "controller",
          pattern: "per-trigger",
          repeatable: true,
          status: "confirmed",
        },
        {
          roleId: hash("r-int-1"),
          oracleId: TEST_ORACLES.interaction,
          zone: "main",
          quantity: 10,
          faceIndex: 0,
          definitionId: "def-1",
          locator: "/abilities/0",
          role: "interaction",
          subRole: "single-removal",
          operation: "destroy",
          subject: "opponent",
          pattern: "consumes-source",
          repeatable: false,
          status: "confirmed",
        },
      ],
      roleTotals: [
        {
          role: "draw-selection",
          entities: 7,
          oracles: 2,
          repeatableEntities: 7,
          oneShotEntities: 0,
        },
        { role: "tutor", entities: 4, oracles: 1, repeatableEntities: 0, oneShotEntities: 4 },
        { role: "recursion", entities: 0, oracles: 0, repeatableEntities: 0, oneShotEntities: 0 },
        {
          role: "mana-acceleration",
          entities: 10,
          oracles: 1,
          repeatableEntities: 10,
          oneShotEntities: 0,
        },
        {
          role: "interaction",
          entities: 10,
          oracles: 1,
          repeatableEntities: 0,
          oneShotEntities: 10,
        },
      ],
      manaProducers: [
        {
          oracleId: TEST_ORACLES.enabler2,
          zone: "main",
          quantity: 10,
          manaValue: 2,
          isCreature: false,
          hasHaste: false,
          consumesSource: false,
          producedColors: ["G"],
          netManaAmount: 1,
        },
      ],
      entryUntappers: [],
      costReductions: [],
      expressionsCount: 40,
      unprojectedCount: 2,
    },
    manaAnalysis,
    staticSearchPools: opts.includeTutorPool
      ? [
          {
            oracleId: TEST_ORACLES.tutor,
            zone: "main",
            qualifier: "enchantment",
            status: "exact",
            count: 5,
            candidateOracleIds: [
              TEST_ORACLES.comboA,
              TEST_ORACLES.comboB,
              TEST_ORACLES.comboC,
              TEST_ORACLES.enabler1,
              TEST_ORACLES.enabler2,
              TEST_ORACLES.enabler3,
            ],
          },
        ]
      : [],
    ...(cardScores ? { cardScores } : {}),
  });

  const factByOracle = new Map(cardFacts.map((f) => [f.oracleId, f]));
  const makeEv = (oracleId: string) => {
    const fact = factByOracle.get(oracleId)!;
    return {
      oracleId,
      definitionId: "def-1",
      pointer: "/abilities/0",
      oracleEvidence: [fact.faces[0].abilityLines[0].evidence],
    };
  };

  const initialPlan = {
    schemaVersion: "InitialPlanCandidates@2" as const,
    phases: [
      {
        phase: "opening" as const,
        claimId: `initial-plan-v2:${hash("p-open")}`,
        description: "Play ramp and cheap enchantments.",
        evidence: [makeEv(TEST_ORACLES.enabler1)],
        status: "candidate" as const,
      },
      {
        phase: "development" as const,
        claimId: `initial-plan-v2:${hash("p-dev")}`,
        description: "Deploy commander and enchantress draw engine.",
        evidence: [makeEv(TEST_ORACLES.commander), makeEv(TEST_ORACLES.engine)],
        status: "candidate" as const,
      },
      {
        phase: "conversion" as const,
        claimId: `initial-plan-v2:${hash("p-conv")}`,
        description: "Tutor key combo or value enchantments.",
        evidence: [makeEv(TEST_ORACLES.tutor)],
        status: "candidate" as const,
      },
      {
        phase: "closing" as const,
        claimId: `initial-plan-v2:${hash("p-close")}`,
        description: "Drain table via enchantment life loop or board pump.",
        evidence: [makeEv(TEST_ORACLES.comboA), makeEv(TEST_ORACLES.comboB)],
        status: "candidate" as const,
      },
    ] as AdvancedAnalysisHandoffV4["initialPlan"]["phases"],
    paths: [
      {
        claimId: `initial-plan-v2:${hash("path-1")}`,
        description: "Enchantress value engine into 2-card life drain combo.",
        commanderDependence: "helps" as const,
        requiredZones: ["battlefield" as const],
        actions: ["Deploy enchantress", "Assemble Alpha + Beta"],
        interruptions: ["Enchantment removal"],
        recovery: "Draw more enchantments via commander.",
        reviewQuestions: ["Is Alpha+Beta mana threshold supported?"],
        targetTurnWindow: { earliestTurn: 5, typicalTurn: 7 },
        manaThreshold: 5,
        mechanismTags: ["enchantress", "life-drain"],
        keySlotOracleIds: [TEST_ORACLES.comboA, TEST_ORACLES.comboB],
        evidence: [makeEv(TEST_ORACLES.comboA), makeEv(TEST_ORACLES.comboB)],
        status: "candidate" as const,
      },
      {
        claimId: `initial-plan-v2:${hash("path-2")}`,
        description: "Commander-led graveyard enchantment grind.",
        commanderDependence: "required" as const,
        requiredZones: ["battlefield" as const, "graveyard" as const],
        actions: ["Cast commander", "Trigger enchantments"],
        interruptions: ["Commander removal"],
        recovery: "Recast commander with green ramp.",
        reviewQuestions: ["Can deck survive commander tax?"],
        targetTurnWindow: { earliestTurn: 4, typicalTurn: 6 },
        manaThreshold: 4,
        mechanismTags: ["commander-engine"],
        keySlotOracleIds: [TEST_ORACLES.commander, TEST_ORACLES.enabler1],
        evidence: [makeEv(TEST_ORACLES.commander), makeEv(TEST_ORACLES.enabler1)],
        status: "candidate" as const,
      },
    ],
  };

  // Build real D-13 V3 combo retrieval & assessments.
  const apiSchemaSha256 = hash("spellbook-api-schema@1");
  const responseSha256 = hash("spellbook-response@1");
  const procedures = [];
  if (opts.includeCombo) {
    procedures.push(
      captureComboSourceProcedure(
        {
          id: "spellbook-1",
          description: "Trigger life loss to loop drain.",
          manaNeeded: "{3}{B}{B}",
          easyPrerequisites: "",
          notablePrerequisites: "",
          notes: "",
          uses: [
            {
              quantity: 1,
              zoneLocations: ["B"],
              mustBeCommander: false,
              battlefieldCardState: "",
              graveyardCardState: "",
              exileCardState: "",
              libraryCardState: "",
              usedFace: 1,
              card: { name: "Combo Piece Alpha", oracleId: TEST_ORACLES.comboA },
            },
            {
              quantity: 1,
              zoneLocations: ["B"],
              mustBeCommander: false,
              battlefieldCardState: "",
              graveyardCardState: "",
              exileCardState: "",
              libraryCardState: "",
              usedFace: 1,
              card: { name: "Combo Piece Beta", oracleId: TEST_ORACLES.comboB },
            },
          ],
          requires: [],
          produces: [{ quantity: 1, feature: { name: "Infinite life loss" } }],
        },
        {
          apiVersion: "1.0",
          apiSchemaSha256,
          responseSha256,
          responsePointer: "/results/included/0",
        },
      ),
    );
  }
  if (opts.includeCombo && opts.includeSecondOverlappingCombo) {
    procedures.push(
      captureComboSourceProcedure(
        {
          id: "spellbook-2",
          description: "Trigger life loss to loop drain via Gamma.",
          manaNeeded: "{3}{B}{B}",
          easyPrerequisites: "",
          notablePrerequisites: "",
          notes: "",
          uses: [
            {
              quantity: 1,
              zoneLocations: ["B"],
              mustBeCommander: false,
              battlefieldCardState: "",
              graveyardCardState: "",
              exileCardState: "",
              libraryCardState: "",
              usedFace: 1,
              card: { name: "Combo Piece Alpha", oracleId: TEST_ORACLES.comboA },
            },
            {
              quantity: 1,
              zoneLocations: ["B"],
              mustBeCommander: false,
              battlefieldCardState: "",
              graveyardCardState: "",
              exileCardState: "",
              libraryCardState: "",
              usedFace: 1,
              card: { name: "Combo Piece Gamma", oracleId: TEST_ORACLES.comboC },
            },
          ],
          requires: [],
          produces: [{ quantity: 1, feature: { name: "Infinite life loss" } }],
        },
        {
          apiVersion: "1.0",
          apiSchemaSha256,
          responseSha256,
          responsePointer: "/results/included/1",
        },
      ),
    );
  }

  const frozenComboSnapshot = freezeComboProcedureSnapshot({
    sourceSnapshotVersion: "spellbook-test@1",
    sourceDeckSnapshotHash: snapshot.contentHash,
    capturedAt: "2026-11-25T00:00:00+08:00",
    apiSchemaSha256,
    sourceQuery: {
      endpoint: "https://backend.commanderspellbook.com/find-my-combos/",
      requestHash: hash("req"),
      responseHash: responseSha256,
    },
    license: {
      kind: "synthetic-fixture",
      artifactPath: "test/combo-fixture.json",
      attribution: "Synthetic test fixture for Module 3 tests",
      redistribution: "restricted",
    },
    procedures,
  });

  const retrieval = retrieveComboCandidatesV3(snapshot, cardFacts, frozenComboSnapshot);
  const comboAssessments: AdvancedAnalysisHandoffV4["knownCombos"]["assessments"] = [];
  const comboRoutes: AdvancedAnalysisHandoffV4["knownCombos"]["routeGroups"]["routes"] = [];
  const comboOverlaps: AdvancedAnalysisHandoffV4["knownCombos"]["routeGroups"]["overlaps"] = [];

  if (retrieval.candidates[0]) {
    comboAssessments.push({
      candidateId: retrieval.candidates[0].candidateId,
      verdict: opts.comboPriorVerdict,
      gaps: opts.comboGapSeverity === "none" ? [] : ["Verify 5 mana + 2 slots by midgame"],
      baseValue: opts.comboPriorVerdict === "supported" ? 4 : null,
      conditionalBaseValue:
        opts.comboGapSeverity === "resolvable-in-module3"
          ? 4
          : opts.comboPriorVerdict === "supported"
            ? 4
            : null,
      gapSeverity: opts.comboGapSeverity,
    });
    comboRoutes.push({
      routeId: "route-alpha-beta",
      components: [TEST_ORACLES.comboA, TEST_ORACLES.comboB],
      templateOracleIds: [],
      candidateIds: [retrieval.candidates[0].candidateId],
      maxConditionalValue: 4,
    });
  }

  if (retrieval.candidates[1]) {
    comboAssessments.push({
      candidateId: retrieval.candidates[1].candidateId,
      verdict: "supported",
      gaps: [],
      baseValue: 4,
      conditionalBaseValue: 4,
      gapSeverity: "none",
    });
    comboRoutes.push({
      routeId: "route-alpha-gamma",
      components: [TEST_ORACLES.comboA, TEST_ORACLES.comboC],
      templateOracleIds: [],
      candidateIds: [retrieval.candidates[1].candidateId],
      maxConditionalValue: 4,
    });
    comboOverlaps.push({
      routes: ["route-alpha-beta", "route-alpha-gamma"],
      sharedOracleIds: [TEST_ORACLES.comboA],
      sharedRole: opts.overlapRole,
    });
  }

  // Build S-21 mechanisms including:
  // 1) A synergy edge between comboA -> comboB (to verify absorbed-by-combo!)
  // 2) An equivalence group of 3 enablers feeding `engine` (to verify log2 saturation!)
  // 3) Optional anti-synergy cluster (stax-self-conflict)
  // 4) Optional unverified candidate loop
  const comboEdgeEqKey = hash("eq-combo-ab");
  const engineEqKey = hash("eq-engine");
  const antiEqKey = hash("eq-stax");

  const comboRelId = `mechanism-edge-v2:${hash("rel-combo-ab")}`;
  const rel1Id = `mechanism-edge-v2:${hash("rel-e1-engine")}`;
  const rel2Id = `mechanism-edge-v2:${hash("rel-e2-engine")}`;
  const rel3Id = `mechanism-edge-v2:${hash("rel-e3-engine")}`;
  const antiRelId = `mechanism-edge-v2:${hash("rel-stax-engine")}`;

  const relations: AdvancedAnalysisHandoffV4["mechanisms"]["relations"] = [
    {
      relationId: comboRelId,
      family: "draw-or-life-payoff",
      polarity: "synergy",
      reliabilityTier: "unconditional",
      from: { oracleId: TEST_ORACLES.comboA, definitionId: "def-1", pointer: "/abilities/0" },
      to: { oracleId: TEST_ORACLES.comboB, definitionId: "def-1", pointer: "/abilities/0" },
      objectOracleIds: [],
      conditions: [],
      event: "life-loss-gain",
      equivalenceKey: comboEdgeEqKey,
    },
    {
      relationId: rel1Id,
      family: "cast-trigger",
      polarity: "synergy",
      reliabilityTier: "unconditional",
      from: { oracleId: TEST_ORACLES.enabler1, definitionId: null, pointer: "/card" },
      to: { oracleId: TEST_ORACLES.engine, definitionId: "def-1", pointer: "/abilities/0" },
      objectOracleIds: [],
      conditions: [],
      event: "cast:enchantment",
      equivalenceKey: engineEqKey,
    },
    {
      relationId: rel2Id,
      family: "cast-trigger",
      polarity: "synergy",
      reliabilityTier: "conditional",
      from: { oracleId: TEST_ORACLES.enabler2, definitionId: null, pointer: "/card" },
      to: { oracleId: TEST_ORACLES.engine, definitionId: "def-1", pointer: "/abilities/0" },
      objectOracleIds: [],
      conditions: ["mana available"],
      event: "cast:enchantment",
      equivalenceKey: engineEqKey,
    },
    {
      relationId: rel3Id,
      family: "cast-trigger",
      polarity: "synergy",
      reliabilityTier: "contested",
      from: { oracleId: TEST_ORACLES.enabler3, definitionId: null, pointer: "/card" },
      to: { oracleId: TEST_ORACLES.engine, definitionId: "def-1", pointer: "/abilities/0" },
      objectOracleIds: [],
      conditions: ["board state"],
      event: "cast:enchantment",
      equivalenceKey: engineEqKey,
    },
  ];

  const equivalenceGroups: AdvancedAnalysisHandoffV4["mechanisms"]["equivalenceGroups"] = [
    {
      equivalenceKey: comboEdgeEqKey,
      family: "draw-or-life-payoff",
      polarity: "synergy",
      to: { oracleId: TEST_ORACLES.comboB, definitionId: "def-1", pointer: "/abilities/0" },
      event: "life-loss-gain",
      relationCount: 1,
      memberOracleIds: [TEST_ORACLES.comboA],
      relationIds: [comboRelId],
    },
    {
      equivalenceKey: engineEqKey,
      family: "cast-trigger",
      polarity: "synergy",
      to: { oracleId: TEST_ORACLES.engine, definitionId: "def-1", pointer: "/abilities/0" },
      event: "cast:enchantment",
      relationCount: 3,
      memberOracleIds: [TEST_ORACLES.enabler1, TEST_ORACLES.enabler2, TEST_ORACLES.enabler3],
      relationIds: [rel1Id, rel2Id, rel3Id],
    },
  ];

  if (opts.includeAntiSynergy) {
    relations.push({
      relationId: antiRelId,
      family: "stax-self-conflict",
      polarity: "anti-synergy",
      reliabilityTier: "contested",
      from: { oracleId: TEST_ORACLES.stax, definitionId: "def-1", pointer: "/abilities/0" },
      to: { oracleId: TEST_ORACLES.engine, definitionId: "def-1", pointer: "/abilities/0" },
      objectOracleIds: [],
      conditions: [],
      event: "draw-restriction",
      equivalenceKey: antiEqKey,
    });
    equivalenceGroups.push({
      equivalenceKey: antiEqKey,
      family: "stax-self-conflict",
      polarity: "anti-synergy",
      to: { oracleId: TEST_ORACLES.engine, definitionId: "def-1", pointer: "/abilities/0" },
      event: "draw-restriction",
      relationCount: 1,
      memberOracleIds: [TEST_ORACLES.stax],
      relationIds: [antiRelId],
    });
  }

  const candidateLoops = opts.includeCandidateLoop
    ? [
        {
          loopId: `candidate-loop:${hash("loop-1")}`,
          oracleIds: [TEST_ORACLES.enabler1, TEST_ORACLES.engine],
          relationIds: [rel1Id, rel2Id],
          families: ["cast-trigger" as const, "cast-trigger" as const],
          status: "candidate-loop-unverified" as const,
          reason: "Unverified two-step trigger loop.",
        },
      ]
    : [];

  const mechanisms = {
    schemaVersion: "MechanismsV2@1" as const,
    nodeVersion: MECHANISM_ENGINE_V2_VERSION as typeof MECHANISM_ENGINE_V2_VERSION,
    policyVersion: MECHANISM_POLICY_V2.version,
    modelCalls: 0 as const,
    comparisons: 120,
    relations,
    equivalenceGroups,
    chains: [],
    candidateLoops,
  };

  const cardScoreLinks = cardScores
    ? linkAdvancedCardScoresV2(basic, {
        initialPlan,
        retrieval,
        assessments: comboAssessments,
        routes: comboRoutes,
        mechanisms,
      })
    : undefined;

  const advanced: AdvancedAnalysisHandoffV4 = advancedAnalysisHandoffV4Schema.parse({
    schemaVersion: "AdvancedAnalysisHandoff@4",
    visibility: "internal",
    snapshotHash: snapshot.contentHash,
    basicHandoffHash: hash(basic),
    initialPlan,
    knownCombos: {
      retrieval,
      assessments: comboAssessments,
      routeGroups: {
        schemaVersion: "ComboRouteCandidates@2",
        routes: comboRoutes,
        overlaps: comboOverlaps,
      },
    },
    mechanisms,
    ...(cardScores ? { cardScores } : {}),
    ...(cardScoreLinks ? { cardScoreLinks } : {}),
  });

  return { basic, advanced };
}

export function buildValidReviewPackage(
  basic: BasicAnalysisHandoffV7,
  advanced: AdvancedAnalysisHandoffV4,
  overrides?: {
    executionKind?: "agent-simulated-review" | "offline-fixture";
    verdictOverride?: Record<string, "accepted" | "rejected" | "unresolved">;
    planRevisions?: PlanPathRevision[];
  },
): OnlineReviewPackageV2 {
  const packet = buildA31ReviewRequestPacket(basic, advanced);
  const decisions = packet.catalog.items.map((item) => {
    let defaultVerdict: "accepted" | "rejected" | "unresolved" = "accepted";
    if (item.kind === "candidate-loop") defaultVerdict = "unresolved";
    if (item.kind === "combo-candidate" && item.priorVerdict === "rejected")
      defaultVerdict = "rejected";
    if (item.kind === "combo-candidate" && item.priorVerdict === "unresolved")
      defaultVerdict = "unresolved";

    return {
      itemId: item.itemId,
      statementHash: item.statementHash,
      verdict: overrides?.verdictOverride?.[item.itemId] ?? defaultVerdict,
      fulfilledObligations: [...item.requiredObligations],
      rationale: `Verified ${item.kind} against bound deck facts and cross-branch evidence.`,
      evidenceOracleIds: item.participatingOracleIds.slice(0, 4),
      dependencyBlockers: [],
    };
  });

  return {
    schemaVersion: "OnlineReviewPackageV2@1",
    provenance: {
      executionKind: overrides?.executionKind ?? "offline-fixture",
      reviewerId: "test-reviewer-v3",
      modelLabel: "offline-deterministic-fixture",
      executionProof: false,
      productionPublished: false,
      reviewedAt: "2026-11-25T14:00:00+08:00",
    },
    response: {
      schemaVersion: "A31ReviewResponseV2@1",
      requestPacketHash: packet.requestPacketHash,
      catalogHash: packet.catalog.catalogHash,
      decisions,
      planRevisions: overrides?.planRevisions ?? [],
      crossBranchNotes: [],
    },
  };
}
