import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { MockModelProvider } from "@/lib/workflow/model-provider-contracts";
import { OpenAICompatibleModelProvider } from "@/lib/workflow/openai-compatible-model-provider";
import {
  CARD_FACE_POLICY,
  CARD_SCHEMA_VERSION,
  DEFAULT_PRINTING_POLICY,
  cardDatasetVersion,
  createCardDataSchema,
} from "@/modules/data-foundation/scryfall-card-data";
import {
  DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
  DEFAULT_ANALYSIS_COMMANDER_POLICY_VERSION,
  sha256HexUtf8,
} from "@/modules/deck-analysis/01-basic-analysis/analysis-deck-key";
import { resolveAndComputeAnalysisDeckKey } from "@/modules/deck-analysis/01-basic-analysis/analysis-deck-key-server";
import type { Module4Handoff } from "@/modules/deck-analysis/04-report/contracts";
import {
  decideDeterministicTurnRoute,
  extractInlineConstraintsFromMessage,
  extractMentionedCardFacts,
  scanSuspectDeckSlots,
} from "../card-facts";
import { executeAssistantChatWorkflow, type AssistantChatStreamEvent } from "../chat-workflow";
import {
  assistantCandidateSearchPlanSchema,
  assistantDraftOutputSchema,
} from "../contracts";
import { buildCompactAssistantContext } from "../context-builder";
import { AssistantPrivacyViolationError } from "../privacy-gate";
import { ADVISOR_METADATA_DELIMITER } from "../prompts";
import {
  isRestrictedTribalOnlyLand,
  refilterCachedCandidatePool,
  retrieveAssistantCandidates,
  searchLocalCards,
} from "../retrieval/candidate-retriever";
import { parseRichCardMentionsBestEffort } from "../rich-text";
import { computeCutImpactWarnings } from "../validator";

function buildV2TestDb(): Database.Database {
  const db = new Database(":memory:");
  createCardDataSchema(db);
  const putMeta = db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)");
  putMeta.run("bulk_updated_at", "2026-12-01T00:00:00.000Z");
  putMeta.run("cards_content_hash", "d".repeat(64));
  putMeta.run("cards_schema_version", CARD_SCHEMA_VERSION);
  putMeta.run("card_face_policy", CARD_FACE_POLICY);
  putMeta.run("default_printing_policy", DEFAULT_PRINTING_POLICY);

  const insertCard = db.prepare(
    `INSERT INTO cards (
      oracle_id, name, normalized_name, mana_cost, cmc, colors, color_identity,
      produced_mana, type_line, oracle_text, keywords, power, toughness, loyalty,
      layout, edhrec_rank, image_small, image_normal, image_png, image_art_crop,
      price_usd, legal_commander, released_at, updated_at, default_printing_id,
      default_rank, face_data
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  const add = (c: {
    oracleId: string;
    name: string;
    manaCost?: string | null;
    cmc: number;
    identity: string[];
    produced?: string[];
    typeLine: string;
    oracleText: string;
    priceUsd: string | null;
    rank?: number;
  }) => {
    const img = `https://cards.scryfall.io/normal/en/${c.oracleId}.jpg`;
    insertCard.run(
      c.oracleId,
      c.name,
      c.name.toLowerCase(),
      c.manaCost ?? null,
      c.cmc,
      JSON.stringify(c.identity),
      JSON.stringify(c.identity),
      JSON.stringify(c.produced ?? []),
      c.typeLine,
      c.oracleText,
      "[]",
      null,
      null,
      null,
      "normal",
      c.rank ?? 500,
      img,
      img,
      null,
      null,
      c.priceUsd,
      1,
      "2025-01-01",
      "2026-12-01T00:00:00.000Z",
      `p-${c.oracleId}`,
      `0|0|0|0|0|0|79749898|tst|0000000001|en|p-${c.oracleId}`,
      JSON.stringify([
        {
          name: c.name,
          mana_cost: c.manaCost ?? null,
          type_line: c.typeLine,
          oracle_text: c.oracleText,
          colors: c.identity,
          color_source: "scryfall",
          power: null,
          toughness: null,
          loyalty: null,
          image_normal: img,
          image_small: img,
          image_png: null,
          image_art_crop: null,
        },
      ]),
    );
  };

  add({
    oracleId: "o-cmd",
    name: "Graveyard Venture Captain",
    manaCost: "{W}{U}{B}",
    cmc: 3,
    identity: ["W", "U", "B"],
    typeLine: "Legendary Creature — Human Wizard",
    oracleText:
      "Whenever one or more creature cards are put into your graveyard from anywhere, venture into the dungeon.",
    priceUsd: "1.50",
  });
  add({
    oracleId: "o-surveil-land",
    name: "Meticulous Archive",
    cmc: 0,
    identity: ["W", "U"],
    produced: ["W", "U"],
    typeLine: "Land — Plains Island",
    oracleText: "This land enters tapped. When this land enters, surveil 1.",
    priceUsd: "12.00",
  });
  add({
    oracleId: "o-vanilla-tapland",
    name: "Azorius Guildgate",
    cmc: 0,
    identity: ["W", "U"],
    produced: ["W", "U"],
    typeLine: "Land — Gate",
    oracleText: "This land enters tapped. {T}: Add {W} or {U}.",
    priceUsd: "0.15",
  });
  add({
    oracleId: "o-clone",
    name: "Phantasmal Image",
    manaCost: "{1}{U}",
    cmc: 2,
    identity: ["U"],
    typeLine: "Creature — Illusion",
    oracleText: "You may have this creature enter as a copy of any creature on the battlefield.",
    priceUsd: "4.50",
  });
  add({
    oracleId: "o-clunky-spell",
    name: "Overcosted Vanilla Golem",
    manaCost: "{6}",
    cmc: 6,
    identity: [],
    typeLine: "Artifact Creature — Golem",
    oracleText: "Vigilance.",
    priceUsd: "0.10",
  });
  add({
    oracleId: "o-plains",
    name: "Plains",
    cmc: 0,
    identity: ["W"],
    produced: ["W"],
    typeLine: "Basic Land — Plains",
    oracleText: "({T}: Add {W}.)",
    priceUsd: "0.10",
  });

  // Candidate pool cards (legal WUB additions, various prices)
  for (let i = 1; i <= 15; i += 1) {
    add({
      oracleId: `o-cand-${i}`,
      name: `Synthetic Support Card ${i}`,
      manaCost: "{1}{U}",
      cmc: 2,
      identity: ["U"],
      typeLine: "Instant",
      oracleText: "Draw a card. Surveil 1.",
      priceUsd: i <= 2 ? "45.00" : `${i}.00`,
      rank: 100 + i,
    });
  }

  return db;
}

function buildMinimalHandoff(db: Database.Database): Module4Handoff {
  const dataVersion = cardDatasetVersion(db);
  const hash64 = sha256HexUtf8("v2-synthetic-snapshot");
  const pack = {
    schemaVersion: "AssistantAnalysisPack@1",
    nodeVersion: "1.37.0",
    visibility: "player-safe",
    unlockGuard: {
      snapshotId: "snap-v2-test",
      snapshotHash: hash64,
      reportStatus: "complete",
      unlocksAssistantForExactSnapshotOnly: true,
    },
    deckIdentity: {
      deckName: "Synthetic Venture Test",
      commanders: [{ oracleId: "o-cmd", name: "Graveyard Venture Captain" }],
      colorIdentity: ["W", "U", "B"],
      totalCards: 100,
      commanderPolicyVersion: DEFAULT_ANALYSIS_COMMANDER_POLICY_VERSION,
      cardDataVersion: dataVersion,
      archetypeProfile: {
        primaryArchetype: "Reanimator",
        primaryStyle: "Engine",
        secondaryArchetypes: ["Dungeon"],
        dominantSubtype: null,
        themeTags: ["graveyard", "venture", "reanimator"],
      },
      playstyleSummary: "Fuels graveyard triggers to loop venture and reanimate threats.",
    },
    deckRoster: [
      {
        oracleId: "o-cmd",
        name: "Graveyard Venture Captain",
        quantity: 1,
        zone: "command",
        manaCost: "{W}{U}{B}",
        manaValue: 3,
        typeLine: "Legendary Creature — Human Wizard",
        colorIdentity: ["W", "U", "B"],
        isLand: false,
        isAlwaysTappedLand: false,
        roles: ["recursion"],
        fineRoles: ["reanimation-engine"],
        interactionSubRoles: [],
        bracketFlags: [],
        confirmedComboRouteIds: [],
        planPathIds: ["path-1"],
        synergyHubSupportCount: 8,
        antiSynergyExposureCount: 0,
      },
      {
        oracleId: "o-surveil-land",
        name: "Meticulous Archive",
        quantity: 1,
        zone: "main",
        manaCost: null,
        manaValue: 0,
        typeLine: "Land — Plains Island",
        colorIdentity: ["W", "U"],
        isLand: true,
        isAlwaysTappedLand: true,
        roles: [],
        fineRoles: ["graveyard-enabler"],
        interactionSubRoles: [],
        bracketFlags: [],
        confirmedComboRouteIds: [],
        planPathIds: [],
        synergyHubSupportCount: 1,
        antiSynergyExposureCount: 0,
      },
      {
        oracleId: "o-vanilla-tapland",
        name: "Azorius Guildgate",
        quantity: 1,
        zone: "main",
        manaCost: null,
        manaValue: 0,
        typeLine: "Land — Gate",
        colorIdentity: ["W", "U"],
        isLand: true,
        isAlwaysTappedLand: true,
        roles: [],
        interactionSubRoles: [],
        bracketFlags: [],
        confirmedComboRouteIds: [],
        planPathIds: [],
        synergyHubSupportCount: 0,
        antiSynergyExposureCount: 0,
      },
      {
        oracleId: "o-clone",
        name: "Phantasmal Image",
        quantity: 1,
        zone: "main",
        manaCost: "{1}{U}",
        manaValue: 2,
        typeLine: "Creature — Illusion",
        colorIdentity: ["U"],
        isLand: false,
        isAlwaysTappedLand: false,
        roles: [],
        fineRoles: ["clone-copy"],
        interactionSubRoles: [],
        bracketFlags: [],
        confirmedComboRouteIds: [],
        planPathIds: ["path-1"],
        synergyHubSupportCount: 3,
        antiSynergyExposureCount: 0,
      },
      {
        oracleId: "o-clunky-spell",
        name: "Overcosted Vanilla Golem",
        quantity: 1,
        zone: "main",
        manaCost: "{6}",
        manaValue: 6,
        typeLine: "Artifact Creature — Golem",
        colorIdentity: [],
        isLand: false,
        isAlwaysTappedLand: false,
        roles: [],
        interactionSubRoles: [],
        bracketFlags: [],
        confirmedComboRouteIds: [],
        planPathIds: [],
        synergyHubSupportCount: 0,
        antiSynergyExposureCount: 0,
      },
      {
        oracleId: "o-plains",
        name: "Plains",
        quantity: 95,
        zone: "main",
        manaCost: null,
        manaValue: 0,
        typeLine: "Basic Land — Plains",
        colorIdentity: ["W"],
        isLand: true,
        isAlwaysTappedLand: false,
        roles: [],
        interactionSubRoles: [],
        bracketFlags: [],
        confirmedComboRouteIds: [],
        planPathIds: [],
        synergyHubSupportCount: 0,
        antiSynergyExposureCount: 0,
      },
    ],
    vulnerabilityProfile: {
      overallFragility: "Moderate",
      hateAxes: [
        { axis: "graveyard-hate", label: "Graveyard Hate", rating: "High", rationale: "Core loop uses graveyard." },
      ],
      missingInteractionAxes: ["graveyard-hate"],
    },
    assessmentSummary: {
      powerPointEstimate: 6.4,
      powerInterval: { low: 5.9, high: 6.9 },
      dimensions: {
        speed: 5.5,
        consistency: 6.5,
        interaction: 6.0,
        resilience: 6.2,
        winConditionQuality: 6.8,
        resourcePressure: 5.8,
      },
      bracketFloor: 3,
      bracketRecommended: 3,
      gameChangerCount: 0,
      activeTwoCardComboCount: 0,
      confidenceLevel: "Moderate",
      confidenceScore: 0.72,
    },
    retainedMechanisms: {
      roleTotals: [
        { role: "draw-selection", entities: 8, oracles: 8, repeatableEntities: 3, oneShotEntities: 5 },
      ],
      synergyAnchors: [
        {
          card: { oracleId: "o-cmd", name: "Graveyard Venture Captain" },
          anchorRole: "commander-hub",
          activeEdgeCount: 8,
          weightedSupportCopies: 8,
          topFamilies: ["graveyard-recursion"],
        },
      ],
      synergyGroups: [
        {
          equivalenceKey: sha256HexUtf8("grp-surveil"),
          family: "graveyard-recursion",
          target: { oracleId: "o-cmd", name: "Graveyard Venture Captain" },
          event: "creature_to_graveyard",
          activeSupportCount: 3,
          absorbedIntoComboCount: 0,
          memberCards: [{ oracleId: "o-surveil-land", name: "Meticulous Archive" }],
        },
      ],
      confirmedCombos: [],
      antiSynergyClusters: [],
      discoveredEngines: [
        {
          engineId: "eng-clone-loop",
          title: "Clone Venture Loop",
          engineKind: "multi-card-value-loop",
          payoffSummary: "Copies key ETB venture creatures repeatedly.",
          members: [
            { oracleId: "o-cmd", name: "Graveyard Venture Captain" },
            { oracleId: "o-clone", name: "Phantasmal Image" },
          ],
        },
      ],
      excludedOrUnverifiedDiagnostics: [],
    },
    feasibilityProfile: {
      planSpeedTier: "midrange",
      commanderFragilityOverall: 0.35,
      paths: [],
      diagnostics: [
        {
          diagnosticId: "diag-tapped",
          category: "mana",
          severity: "info",
          title: "Always-tapped lands present",
          summary: "2 always-tapped lands detected.",
          affectedCards: [
            { oracleId: "o-surveil-land", name: "Meticulous Archive" },
            { oracleId: "o-vanilla-tapland", name: "Azorius Guildgate" },
          ],
          goalFocusTags: ["improve-consistency"],
        },
      ],
    },
    goalActionCatalog: {
      improveConsistency: [],
      lowerBracketOrPower: [],
      preserveTheme: [],
      increaseResilience: [],
      structuralSwapCandidates: [
        {
          targetId: "tgt-clunky",
          actionHint: "Replace high-MV low-synergy slot",
          rationale: "Overcosted Vanilla Golem has no synergy or role linkage.",
          cards: [{ oracleId: "o-clunky-spell", name: "Overcosted Vanilla Golem" }],
          evidencePointers: ["diag-tapped"],
        },
      ],
    },
    assistantConstraints: {
      allowedColorIdentity: ["W", "U", "B"],
      singletonEnforced: true,
      noPrePromisedScoreOrBracket: true,
      modificationsRequireReanalysis: true,
      forbidInternalScoreReferences: true,
    },
    versions: {
      basicAnalysis: "1.0.0",
      advancedAnalysis: "1.0.0",
      reviewAndEvaluation: "1.0.0",
      report: "2.6.0",
      cardDataVersion: dataVersion,
      commanderPolicyVersion: DEFAULT_ANALYSIS_COMMANDER_POLICY_VERSION,
      bracketPolicyVersion: DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
    },
  };

  const report = {
    deckOverview: {
      snapshotHash: hash64,
    },
    rule0Brief: {
      schemaVersion: "Rule0Brief@1",
      headline: "Midrange graveyard venture engine aiming for Bracket 3.",
      planSpeedTier: "midrange",
      winWindowSummary: "Turns 7-9",
      primaryPlanSummaries: ["Venture loop into reanimation"],
      bracketSummary: "Bracket 3",
      confirmedComboSummaries: [],
      keyStrengths: ["Resilient graveyard engine"],
      keyWatchouts: ["Vulnerable to exile graveyard hate"],
      caveat: "Heuristic estimate.",
    },
    manaBaseAnalysis: {
      averageNonlandManaValue: 2.8,
      colorBreakdown: [
        { color: "W", pipDemand: 10, pipShare: 0.34, landSources: 18, producerSources: 2, totalSources: 20 },
        { color: "U", pipDemand: 10, pipShare: 0.33, landSources: 16, producerSources: 2, totalSources: 18 },
        { color: "B", pipDemand: 10, pipShare: 0.33, landSources: 16, producerSources: 2, totalSources: 18 },
      ],
      landSummary: {
        totalLandSources: 36,
        frontLandCount: 36,
        mdfcBackLandCount: 0,
        untappedLands: 34,
        conditionalTappedLands: 0,
        alwaysTappedLands: 2,
        bounceLands: 0,
        fetchLands: 0,
        nonlandProducers: 6,
        turn4LandDropProbability: 0.78,
        alwaysTappedLandCards: [
          { oracleId: "o-surveil-land", name: "Meticulous Archive" },
          { oracleId: "o-vanilla-tapland", name: "Azorius Guildgate" },
        ],
        entryUntappers: [],
        battlefieldLandGrants: [],
      },
      castabilityBottlenecks: [],
      accelerationProfile: {
        fastManaZeroOneMvCount: 1,
        twoMvRampCount: 6,
        threePlusMvRampCount: 2,
        ritualBurstCount: 0,
        costReductionCount: 0,
        fastManaCards: [],
        costReductionSummaries: [],
      },
    },
    functionalRoles: {
      drawAndAdvantage: { totalOracles: 8, repeatableOracles: 3, oneShotOracles: 5, commandZoneDrawEngines: [], cards: [] },
      manaAcceleration: { totalOracles: 9, cards: [] },
      interaction: {
        totalOracles: 10,
        instantOrFlashRatio: 0.7,
        averageEffectiveManaValue: 2.1,
        coveredAxes: ["creature-removal", "counterspell"],
        bySubRole: [],
        freeInteractionCards: [],
        cards: [],
      },
      tutorsAndRecursion: {
        totalRoleOracles: 4,
        flexibleTutorCount: 1,
        exactSearchPoolCount: 1,
        searchPools: [],
        recursionCards: [],
      },
      decisiveNonComboClosers: [],
    },
    gamePlan: {
      planSpeedTier: "midrange",
      commanderFragilityOverall: 0.35,
      acceptedPathCount: 1,
      playstyleSummary: "Fuels graveyard triggers to loop venture and reanimate threats.",
      phases: [],
      paths: [
        {
          claimId: "path-1",
          summary: "Clone-assisted venture reanimation engine",
          verdict: "accepted",
          commanderDependence: "required",
          requiredZones: ["graveyard", "battlefield"],
          actions: ["Fuel graveyard", "Loop venture"],
          interruptions: ["Graveyard exile"],
          recovery: "Rebuild via draw",
          manaThreshold: 5,
          keySlots: [
            { oracleId: "o-cmd", name: "Graveyard Venture Captain" },
            { oracleId: "o-clone", name: "Phantasmal Image" },
          ],
          evidenceCards: [{ oracleId: "o-clone", name: "Phantasmal Image" }],
          feasibility: {
            status: "feasible",
            earliestViableTurn: 5,
            typicalViableTurn: 7,
            turn5JointProbability: 0.3,
            turn7JointProbability: 0.62,
            turn10JointProbability: 0.85,
            commanderTaxFragility: 0.25,
            commanderTaxBaseline: 0.8,
            commanderTaxAfterOneRemoval: 0.65,
            commanderTaxAfterTwoRemovals: 0.45,
            blockingFactors: [],
            timeline: [],
          },
        },
      ],
      actionableWatchouts: [],
      revisionNotes: [],
    },
    mechanismsAndCombos: {
      confirmedCombos: [],
    },
    playExperienceProfile: {
      disclaimer: "Descriptive only.",
      overallFrictionTier: "Low",
      totalFlaggedCards: 0,
      categories: [],
    },
    assessments: {
      bracket: {
        policySnapshotId: DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
        floorBracket: 3,
        recommendedBracket: 3,
        gameChangerCount: 0,
        gameChangerCards: [],
        activeTwoCardComboCount: 0,
        adjustmentLevers: [],
      },
    },
  };

  return {
    schemaVersion: "Module4Handoff@1",
    nodeVersion: "1.36.0",
    visibility: "player-safe",
    snapshotId: "snap-v2-test",
    snapshotHash: hash64,
    reportHash: sha256HexUtf8("report"),
    assistantPackHash: sha256HexUtf8("pack"),
    privacyVerifiedZeroLeaks: true,
    report,
    reportMarkdown: "# Synthetic Report",
    assistantPack: pack,
  } as unknown as Module4Handoff;
}

describe("Assistant V2 Conversational Advisor, Protection Tags, Pool Reuse & Provider Streaming", () => {
  it("tags Surveil lands as [TAPPED-UTILITY]/[ENGINE-FUEL], clones as [LOOP-PIECE], shields them from suspect scanner, and keeps baseline prefix immutable across KEEP changes", () => {
    const db = buildV2TestDb();
    const handoff = buildMinimalHandoff(db);
    const baseReq = {
      primaryGoal: "improve-consistency" as const,
      maxSwapPlans: 4,
      maxTotalSwappedCards: 8,
      preferMaybeboard: false,
      userPrompt: "Help me tune this deck",
    };

    const ctx1 = buildCompactAssistantContext({
      pack: handoff.assistantPack,
      report: handoff.report,
      request: baseReq,
      keepOracleIds: new Set(["o-cmd"]),
      banOracleIds: new Set(),
      db,
    });
    const ctx2 = buildCompactAssistantContext({
      pack: handoff.assistantPack,
      report: handoff.report,
      request: { ...baseReq, userPrompt: "Different turn question" },
      keepOracleIds: new Set(["o-cmd", "o-clunky-spell"]),
      banOracleIds: new Set(["o-cand-1"]),
      db,
    });

    // Prefix cache invariant: changing KEEP cards / bans / userPrompt MUST NOT mutate stableDeckSummaryText
    expect(ctx1.stableDeckSummaryText).toBe(ctx2.stableDeckSummaryText);
    expect(ctx1.functionalTagsByOracle.get("o-surveil-land")).toContain("[TAPPED-UTILITY]");
    expect(ctx1.functionalTagsByOracle.get("o-surveil-land")).toContain("[ENGINE-FUEL]");
    expect(ctx1.functionalTagsByOracle.get("o-clone")).toContain("[LOOP-PIECE]");
    expect(ctx1.hasNonUtilityAlwaysTappedLands).toBe(true); // Azorius Guildgate is vanilla tapped

    // Suspect slot scanner surfaces Overcosted Vanilla Golem & Azorius Guildgate, NEVER Surveil land or Clone
    const suspects = scanSuspectDeckSlots({
      pack: handoff.assistantPack,
      report: handoff.report,
      db,
      oracleToDeckRef: ctx1.oracleToDeckRef,
      functionalTagsByOracle: ctx1.functionalTagsByOracle,
      protectedOracleIds: new Set(["o-cmd"]),
      primaryGoal: "improve-consistency",
    });
    const suspectIds = suspects.map((s) => s.oracleId);
    expect(suspectIds).toContain("o-clunky-spell");
    expect(suspectIds).toContain("o-vanilla-tapland");
    expect(suspectIds).not.toContain("o-surveil-land");
    expect(suspectIds).not.toContain("o-clone");

    // Cut warnings flag Meticulous Archive with AFFECTS_SYNERGY_FUEL
    const warnings = computeCutImpactWarnings("o-surveil-land", handoff.assistantPack, {
      typeLine: "Land — Plains Island",
      oracleText: "This land enters tapped. When this land enters, surveil 1.",
    });
    expect(warnings.some((w) => w.code === "AFFECTS_SYNERGY_FUEL")).toBe(true);

    // Mentioned card fact extractor extracts full facts for mentioned deck card
    const facts = extractMentionedCardFacts({
      userMessage: "为什么带 Meticulous Archive 和 Phantasmal Image？",
      pack: handoff.assistantPack,
      report: handoff.report,
      db,
      deckShortRefMap: ctx1.deckShortRefMap,
      oracleToDeckRef: ctx1.oracleToDeckRef,
      functionalTagsByOracle: ctx1.functionalTagsByOracle,
    });
    expect(facts.map((f) => f.oracleId)).toEqual(
      expect.arrayContaining(["o-surveil-land", "o-clone"]),
    );
    expect(facts.find((f) => f.oracleId === "o-clone")?.engineSummaries.length).toBeGreaterThan(0);
    db.close();
  });

  it("runs V2 conversational SSE turn, updates DeckDecisionDossier, resolves card mentions best-effort, and reuses cached pool on budget tightening", async () => {
    const db = buildV2TestDb();
    const handoff = buildMinimalHandoff(db);
    const commanders = [{ name: "Graveyard Venture Captain", quantity: 1 }];
    const mainboard = [
      { name: "Meticulous Archive", quantity: 1 },
      { name: "Azorius Guildgate", quantity: 1 },
      { name: "Phantasmal Image", quantity: 1 },
      { name: "Overcosted Vanilla Golem", quantity: 1 },
      { name: "Plains", quantity: 95 },
    ];
    const resolvedKey = resolveAndComputeAnalysisDeckKey({ commanders, mainboard }, db);
    const override = {
      runId: "run-v2-test",
      analysisDeckKey: resolvedKey.analysisDeckKey,
      snapshotHash: handoff.snapshotHash,
      cardDataVersion: resolvedKey.cardDataVersion,
      commanderPolicyVersion: DEFAULT_ANALYSIS_COMMANDER_POLICY_VERSION,
      bracketPolicyVersion: DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
      handoff,
    };

    const provider = new MockModelProvider([
      {
        kind: "text-stream",
        chunks: [
          "这套牌的 [[Meticulous Archive|d2]] 是坟场燃料地，不建议切。",
          "但 [[Overcosted Vanilla Golem|d5]] 费用偏高且无联动，你是留着针对环境还是个人偏爱？",
          "顺便也可以提一下 [[Nonexistent Unknown Card]] 不会导致崩溃。\n",
          `${ADVISOR_METADATA_DELIMITER}\n`,
          JSON.stringify({
            nextAction: "reply-only",
            inferredGoal: "improve-consistency",
            dossierPatch: {
              targetBracket: { bracket: 3, note: "社群中强休闲桌" },
              budget: { maxTotalAddedUsd: 25 },
              addOpenQuestions: [
                {
                  topic: "suspect-card",
                  question: "Overcosted Vanilla Golem 是针对环境还是个人偏爱？",
                  targetRefOrName: "d5",
                },
              ],
            },
          }),
        ],
        tokenUsage: { input: 1200, output: 140, reasoning: 0, cachedInput: 1080 },
      },
    ]);

    const events: AssistantChatStreamEvent[] = [];
    const turn1 = await executeAssistantChatWorkflow(
      {
        schemaVersion: "AssistantChatRequest@1",
        deckId: "deck-v2-test",
        analysisRunId: override.runId,
        deckName: "Synthetic Venture Test",
        commanders,
        mainboard,
        userMessage: "实战感觉打不过社群套牌，想优化一下",
      },
      {
        db,
        provider,
        modelSnapshot: "mock-v2",
        executionKind: "deterministic-mock",
        authoritativeRunOverride: override,
        onEvent: (ev) => events.push(ev),
      },
    );

    expect(turn1.route).toBe("conversational");
    expect(turn1.telemetry.llmCalls).toBe(1);
    expect(turn1.proposalSet).toBeNull();
    expect(turn1.dossier.targetBracket?.bracket).toBe(3);
    expect(turn1.dossier.budget?.maxTotalAddedUsd).toBe(25);
    expect(turn1.dossier.openQuestions).toHaveLength(1);
    // Streamed text deltas must NEVER leak the internal metadata delimiter
    const streamedProse = events
      .filter((e): e is Extract<AssistantChatStreamEvent, { type: "text-delta" }> => e.type === "text-delta")
      .map((e) => e.text)
      .join("");
    expect(streamedProse).not.toContain(ADVISOR_METADATA_DELIMITER);
    expect(turn1.replySegments.some((s) => s.type === "card-ref" && s.oracleId === "o-surveil-land")).toBe(true);
    // Unknown card degraded cleanly to plain text without failing the turn
    expect(turn1.replyText).toContain("Nonexistent Unknown Card");

    // Verify cached candidate pool re-filtering skips A-04 when >= 12 cards survive
    const initialPool = retrieveAssistantCandidates({
      db,
      allowedColorIdentity: ["W", "U", "B"],
      existingDeckOracleIds: new Set(["o-cmd", "o-surveil-land", "o-vanilla-tapland", "o-clone", "o-clunky-spell", "o-plains"]),
      banOracleIds: new Set(),
      banCategories: new Set(),
      primaryGoal: "improve-consistency",
      queries: [
        {
          queryId: "q1",
          purpose: "draw",
          targetGoal: "improve-consistency",
          roleTags: ["card-draw"],
          limit: 20,
        },
      ],
      commanderPolicyVersion: DEFAULT_ANALYSIS_COMMANDER_POLICY_VERSION,
      bracketPolicyVersion: DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
      maxPoolSize: 36,
    });
    expect(initialPool.candidates.length).toBe(15);

    const refiltered = refilterCachedCandidatePool({
      cachedPool: initialPool,
      cardDataVersion: resolvedKey.cardDataVersion,
      commanderPolicyVersion: DEFAULT_ANALYSIS_COMMANDER_POLICY_VERSION,
      bracketPolicyVersion: DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
      allowedColorIdentity: ["W", "U", "B"],
      existingDeckOracleIds: new Set(["o-cmd"]),
      banOracleIds: new Set(["o-cand-3"]),
      banCategories: new Set(),
      primaryGoal: "budget-control",
      budget: { currency: "USD", mode: "total-added-usd", maxTotalAddedUsd: 25, strictUnknownPrice: true },
      minRemaining: 12,
    });
    expect(refiltered.reusable).toBe(true);
    // Excluded the two $45 cards + banned o-cand-3 => 12 remaining
    expect(refiltered.pool.candidates.length).toBe(12);
    expect(refiltered.pool.candidates.some((c) => c.oracleId === "o-cand-1")).toBe(false);
    expect(refiltered.pool.candidates.some((c) => c.oracleId === "o-cand-3")).toBe(false);
    db.close();
  });

  it("enforces privacy gate even during SSE streaming chunks", async () => {
    const db = buildV2TestDb();
    const handoff = buildMinimalHandoff(db);
    const commanders = [{ name: "Graveyard Venture Captain", quantity: 1 }];
    const mainboard = [
      { name: "Meticulous Archive", quantity: 1 },
      { name: "Azorius Guildgate", quantity: 1 },
      { name: "Phantasmal Image", quantity: 1 },
      { name: "Overcosted Vanilla Golem", quantity: 1 },
      { name: "Plains", quantity: 95 },
    ];
    const resolvedKey = resolveAndComputeAnalysisDeckKey({ commanders, mainboard }, db);

    const leakingProvider = new MockModelProvider([
      {
        kind: "text-stream",
        chunks: [
          "This card has a very low ",
          "weightedBase",
          "Score in our internal model.",
        ],
      },
    ]);

    await expect(
      executeAssistantChatWorkflow(
        {
          schemaVersion: "AssistantChatRequest@1",
          deckId: "deck-v2-privacy",
          analysisRunId: "run-v2-priv",
          deckName: "Synthetic Venture Test",
          commanders,
          mainboard,
          userMessage: "Tell me about my cards",
        },
        {
          db,
          provider: leakingProvider,
          modelSnapshot: "mock-v2",
          executionKind: "deterministic-mock",
          authoritativeRunOverride: {
            runId: "run-v2-priv",
            analysisDeckKey: resolvedKey.analysisDeckKey,
            snapshotHash: handoff.snapshotHash,
            cardDataVersion: resolvedKey.cardDataVersion,
            commanderPolicyVersion: DEFAULT_ANALYSIS_COMMANDER_POLICY_VERSION,
            bracketPolicyVersion: DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
            handoff,
          },
        },
      ),
    ).rejects.toBeInstanceOf(AssistantPrivacyViolationError);

    // Best-effort mention parser resolves local DB card outside deck gracefully
    const bestEffort = parseRichCardMentionsBestEffort(
      "Consider [[Synthetic Support Card 5]] or [[Unknown Card XYZ]]",
      new Map(),
      db,
    );
    expect(bestEffort.referencedOracleIds).toEqual(["o-cand-5"]);
    expect(bestEffort.unresolvedMentions).toEqual(["Unknown Card XYZ"]);

    // Pre-router keeps card questions conversational even when constraints exist
    expect(
      decideDeterministicTurnRoute({
        request: {
          schemaVersion: "AssistantChatRequest@1",
          deckId: "d1",
          analysisRunId: "r1",
          deckName: "D",
          commanders,
          mainboard,
          userMessage: "为什么带 Meticulous Archive？",
          mode: "auto",
          recentTurns: [],
          maxSwapPlans: 4,
          maxTotalSwappedCards: 10,
          preferMaybeboard: false,
          allowStaleAnalysis: true,
        },
        dossier: {
          schemaVersion: "DeckDecisionDossier@1",
          deckId: "d1",
          targetBracket: { bracket: 3, confirmedAt: "2026-12-24T00:00:00Z" },
          primaryGoals: [],
          banCategories: [],
          preservedThemes: [],
          protectedCards: [],
          rejectedCards: [],
          openQuestions: [],
          appliedVersionChain: [],
          rollingSummary: "",
          updatedAt: "2026-12-24T00:00:00Z",
        },
      }),
    ).toBe("conversational");
    db.close();
  });

  it("forwards reasoning_effort and parses SSE stream_options usage in OpenAICompatibleModelProvider", async () => {
    let capturedBody: Record<string, unknown> | null = null;
    const ssePayload = [
      `data: ${JSON.stringify({ id: "cmpl-1", model: "deepseek-flash", choices: [{ delta: { content: "Hello " } }] })}\n\n`,
      `data: ${JSON.stringify({ id: "cmpl-1", model: "deepseek-flash", choices: [{ delta: { content: "Commander!" }, finish_reason: "stop" }] })}\n\n`,
      `data: ${JSON.stringify({
        id: "cmpl-1",
        model: "deepseek-flash",
        choices: [],
        usage: {
          prompt_tokens: 1000,
          completion_tokens: 50,
          prompt_tokens_details: { cached_tokens: 900 },
          completion_tokens_details: { reasoning_tokens: 0 },
        },
      })}\n\n`,
      "data: [DONE]\n\n",
    ].join("");

    const fakeFetch: typeof fetch = async (_url, init) => {
      capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(ssePayload));
          controller.close();
        },
      });
      return new Response(body, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    };

    const provider = new OpenAICompatibleModelProvider(
      {
        endpoint: "http://127.0.0.1:9999/v1/chat/completions",
        apiKey: "test-key",
        model: "deepseek-flash",
        modelFamily: "deepseek",
        jsonMode: true,
        toolMode: false,
        tokenLimitParameter: "max_tokens",
        reasoningSplit: false,
      },
      fakeFetch,
    );

    const deltas: string[] = [];
    let doneEvent: { text: string; cachedInput?: number; reasoning?: number } | null = null;
    for await (const ev of provider.generateTextStream({
      promptVersion: "TestStream@1",
      modelSnapshot: "deepseek-flash",
      messages: [
        { role: "system", content: "sys" },
        { role: "user", content: "hi" },
      ],
      maximumOutputTokens: 200,
      timeoutMs: 5_000,
      reasoningEffort: "none",
    })) {
      if (ev.type === "delta") deltas.push(ev.text);
      if (ev.type === "done") {
        doneEvent = {
          text: ev.text,
          cachedInput: ev.tokenUsage.cachedInput,
          reasoning: ev.tokenUsage.reasoning,
        };
      }
    }

    expect(capturedBody).not.toBeNull();
    expect((capturedBody as unknown as Record<string, unknown>).reasoning_effort).toBe("none");
    expect((capturedBody as unknown as Record<string, unknown>).stream).toBe(true);
    expect(deltas.join("")).toBe("Hello Commander!");
    expect(doneEvent).toEqual({ text: "Hello Commander!", cachedInput: 900, reasoning: 0 });
  });

  it("normalizes benign surface-format variations in A-04 and A-06 schemas while preserving strict ref structure", () => {
    const plan = assistantCandidateSearchPlanSchema.parse({
      outcome: "search",
      queries: [
        {
          queryId: "q1",
          purpose: "Find graveyard enablers and cheap draw",
          targetGoal: "consistency",
          roleTags: ["graveyard-synergy", "card-advantage", "unrecognized-custom-tag", "reanimation"],
          producedMana: ["w", "{u}", "INVALID"],
          limit: 30,
          extraModelField: "ignored",
        },
      ],
    });
    expect(plan.schemaVersion).toBe("AssistantCandidateSearchPlan@1");
    expect(plan.queries[0].targetGoal).toBe("improve-consistency");
    expect(plan.queries[0].roleTags).toEqual(["graveyard-enabler", "card-draw", "recursion"]);
    expect(plan.queries[0].producedMana).toEqual(["W", "U"]);
    expect(plan.queries[0].limit).toBe(20);

    const draft = assistantDraftOutputSchema.parse({
      schemaVersion: "AssistantDraftOutput@1",
      responseLang: "zhs",
      overview: "Test overview",
      recommendedCuts: [
        {
          ref: "D5:Overcosted Vanilla Golem",
          directions: "improve-consistency",
          reason: "Clunky slot",
          evidenceRefs: ["E1", "d5"],
        },
      ],
      recommendedAdds: [
        {
          ref: "K3",
          directions: ["improve-consistency"],
          reason: "Better draw",
          synergyRefs: ["D1", "k3"],
          tradeoff: "",
          evidenceRefs: ["e2"],
        },
      ],
      swapPlans: [
        {
          title: "Smooth curve",
          direction: "consistency",
          cuts: [{ ref: "D5", quantity: 1 }],
          adds: [{ ref: "K3", quantity: 1 }],
          planRationale: "Better tempo",
        },
      ],
    });
    expect(draft.outcome).toBe("proposals-ready");
    expect(draft.recommendedCuts[0].ref).toBe("d5");
    expect(draft.recommendedCuts[0].evidenceRefs).toEqual(["e1"]);
    expect(draft.recommendedAdds[0].ref).toBe("k3");
    expect(draft.recommendedAdds[0].synergyRefs).toEqual(["d1"]);
    expect(draft.swapPlans[0].cuts[0].ref).toBe("d5");
    expect(draft.swapPlans[0].adds[0].ref).toBe("k3");
  });

  it("extracts inline USD budget & Bracket constraints, suppresses restricted tribal lands for non-tribal decks, and supports C-03 quick local card search", async () => {
    const c1 = extractInlineConstraintsFromMessage(
      "把总预算严格控制在 15 美元以内，单卡不超过 $5，降到 Bracket 2 吧",
    );
    expect(c1.budget?.mode).toBe("both");
    expect(c1.budget?.maxTotalAddedUsd).toBe(15);
    expect(c1.budget?.maxPerCardUsd).toBe(5);
    expect(c1.targetBracket).toBe(2);

    expect(
      isRestrictedTribalOnlyLand(
        "Land",
        "{T}: Add {C}. {T}: Add one mana of any color. Spend this mana only to cast a creature spell of the chosen type.",
      ),
    ).toBe(true);

    const db = buildV2TestDb();
    // Insert a restricted tribal land + a budget drain outlet into the synthetic DB
    db.prepare(
      `INSERT INTO cards (
        oracle_id, name, normalized_name, mana_cost, cmc, colors, color_identity,
        produced_mana, type_line, oracle_text, keywords, power, toughness, loyalty,
        layout, edhrec_rank, image_small, image_normal, image_png, image_art_crop,
        price_usd, legal_commander, released_at, updated_at, default_printing_id,
        default_rank, face_data
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "o-tribal-land",
      "Unclaimed Territory",
      "unclaimed territory",
      null,
      0,
      "[]",
      "[]",
      '["W","U","B","R","G","C"]',
      "Land",
      "As this land enters, choose a creature type. {T}: Add one mana of any color. Spend this mana only to cast a creature spell of the chosen type.",
      "[]",
      null,
      null,
      null,
      "normal",
      50,
      "https://cards.scryfall.io/normal/en/tribal.jpg",
      "https://cards.scryfall.io/normal/en/tribal.jpg",
      null,
      null,
      "0.35",
      1,
      "2025-01-01",
      "2026-12-01T00:00:00.000Z",
      "p-tribal",
      "0|0|0|0|0|0|79749898|tst|0000000001|en|p-tribal",
      "[]",
    );

    const nonTribalPool = searchLocalCards({
      db,
      allowedColorIdentity: ["W", "U", "B"],
      existingDeckOracleIds: new Set(),
      banOracleIds: new Set(),
      banCategories: new Set(),
      primaryGoal: "improve-consistency",
      queries: [
        {
          queryId: "q-lands",
          purpose: "untapped lands",
          targetGoal: "improve-consistency",
          isLand: true,
          limit: 10,
        },
      ],
      deckAffinity: { dominantSubtypeCount: 12 },
      commanderPolicyVersion: DEFAULT_ANALYSIS_COMMANDER_POLICY_VERSION,
      bracketPolicyVersion: DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
    });
    expect(nonTribalPool.candidates.some((c) => c.oracleId === "o-tribal-land")).toBe(false);

    // Test C-03 bounded 1-step quick search in conversational mode
    const handoff = buildMinimalHandoff(db);
    const commanders = [{ name: "Graveyard Venture Captain", quantity: 1 }];
    const mainboard = [
      { name: "Meticulous Archive", quantity: 1 },
      { name: "Azorius Guildgate", quantity: 1 },
      { name: "Phantasmal Image", quantity: 1 },
      { name: "Overcosted Vanilla Golem", quantity: 1 },
      { name: "Plains", quantity: 95 },
    ];
    const resolvedKey = resolveAndComputeAnalysisDeckKey({ commanders, mainboard }, db);
    const quickSearchProvider = new MockModelProvider([
      {
        kind: "text-stream",
        chunks: [
          "我先按你的预算在本地卡库里查几张合适的过牌：\n",
          `${ADVISOR_METADATA_DELIMITER}\n`,
          JSON.stringify({
            nextAction: "search-cards",
            inferredGoal: "budget-control",
            quickSearchQueries: [
              {
                queryId: "qs1",
                purpose: "budget draw",
                targetGoal: "budget-control",
                roleTags: ["card-draw"],
                priceUsdMax: 6,
                sortBy: "budget-first",
                limit: 6,
              },
            ],
          }),
        ],
      },
      {
        kind: "text-stream",
        chunks: [
          "推荐你考虑 [[Synthetic Support Card 3|k1]]，只要 $3.00 且能稳定滤牌。\n",
          `${ADVISOR_METADATA_DELIMITER}\n`,
          JSON.stringify({ nextAction: "reply-only" }),
        ],
      },
    ]);

    const res = await executeAssistantChatWorkflow(
      {
        schemaVersion: "AssistantChatRequest@1",
        deckId: "deck-quick-search",
        analysisRunId: "run-quick-search",
        deckName: "Synthetic Venture Test",
        commanders,
        mainboard,
        userMessage: "有没有 6 美元以内好用的抓牌推荐？先聊聊不用出完整换牌包",
      },
      {
        db,
        provider: quickSearchProvider,
        modelSnapshot: "mock-v2",
        executionKind: "deterministic-mock",
        authoritativeRunOverride: {
          runId: "run-quick-search",
          analysisDeckKey: resolvedKey.analysisDeckKey,
          snapshotHash: handoff.snapshotHash,
          cardDataVersion: resolvedKey.cardDataVersion,
          commanderPolicyVersion: DEFAULT_ANALYSIS_COMMANDER_POLICY_VERSION,
          bracketPolicyVersion: DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
          handoff,
        },
      },
    );

    expect(res.route).toBe("conversational");
    expect(res.telemetry.llmCalls).toBe(2);
    expect(res.candidatePool?.candidates.length).toBeGreaterThan(0);
    expect(res.candidatePool?.candidates.every((c) => c.priceUsd !== null && c.priceUsd <= 6)).toBe(true);
    expect(res.replySegments.some((s) => s.type === "card-ref" && s.zone === "candidate")).toBe(true);

    // Verify 3 harness guards: per-card inline budget parsing, internal roster tag sanitization,
    // and quick-search continuation prompt carrying prior draft.
    const parsedPerCard = extractInlineConstraintsFromMessage(
      "顺便帮我从本地卡库里搜几张便宜（$10以内）的单卡。",
    );
    expect(parsedPerCard.budget?.mode).toBe("per-card-usd");
    expect(parsedPerCard.budget?.maxPerCardUsd).toBe(10);
    expect(parsedPerCard.budget?.maxTotalAddedUsd).toBeUndefined();

    const leakedTagProvider = new MockModelProvider([
      {
        kind: "text-stream",
        chunks: [
          "这张牌带 [ENGINE-FUEL]/[SYNERGY-ANCHOR] 标签，是核心引擎燃料，建议保留。\n",
          `${ADVISOR_METADATA_DELIMITER}\n`,
          JSON.stringify({ nextAction: "reply-only" }),
        ],
      },
    ]);
    const sanitizedRes = await executeAssistantChatWorkflow(
      {
        schemaVersion: "AssistantChatRequest@1",
        deckId: "deck-sanitize-test",
        analysisRunId: "run-sanitize-test",
        deckName: "Synthetic Venture Test",
        commanders,
        mainboard,
        userMessage: "为什么带 Meticulous Archive？",
      },
      {
        db,
        provider: leakedTagProvider,
        modelSnapshot: "mock-v2",
        executionKind: "deterministic-mock",
        authoritativeRunOverride: {
          runId: "run-sanitize-test",
          analysisDeckKey: resolvedKey.analysisDeckKey,
          snapshotHash: handoff.snapshotHash,
          cardDataVersion: resolvedKey.cardDataVersion,
          commanderPolicyVersion: DEFAULT_ANALYSIS_COMMANDER_POLICY_VERSION,
          bracketPolicyVersion: DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
          handoff,
        },
      },
    );
    expect(sanitizedRes.replyText).not.toMatch(/\[ENGINE-FUEL\]|\[SYNERGY-ANCHOR\]/);
    expect(sanitizedRes.replyText).toContain("核心引擎燃料");

    db.close();
  });
});
