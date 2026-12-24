import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { MockModelProvider, ModelProviderError } from "@/lib/workflow/model-provider-contracts";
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
import {
  module4HandoffSchema,
  type Module4Handoff,
} from "@/modules/deck-analysis/04-report/contracts";
import { WorkbenchAnalysisService } from "@/modules/deck-analysis/04-report/workbench-analysis-runner";
import { WorkbenchAnalysisStore } from "@/modules/deck-analysis/04-report/workbench-analysis-store";
import { applySwapOperationsToDeck } from "../apply-command";
import { resolveLocalizedCardPreviews } from "../card-preview";
import { AssistantPrivacyViolationError } from "../privacy-gate";
import { retrieveAssistantCandidates } from "../retrieval/candidate-retriever";
import { ensureDerivedAssistantIndex } from "../retrieval/derived-index";
import { detectPreferredLanguage, parseRichCardMentions } from "../rich-text";
import { validateSwapSelection } from "../validator";
import { AssistantWorkflowError, executeAssistantProposalWorkflow } from "../workflow";

function buildSyntheticCardsDb(): Database.Database {
  const db = new Database(":memory:");
  createCardDataSchema(db);
  const putMeta = db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)");
  putMeta.run("bulk_updated_at", "2026-12-01T00:00:00.000Z");
  putMeta.run("cards_content_hash", "b".repeat(64));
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
  const insertPrint = db.prepare(
    `INSERT INTO card_printings (id, oracle_id, lang, set_code, collector_number, selection_rank, payload)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );

  const addCard = (c: {
    oracleId: string;
    name: string;
    manaCost?: string | null;
    cmc: number;
    colors?: string[];
    identity: string[];
    produced?: string[];
    typeLine: string;
    oracleText: string;
    keywords?: string[];
    rank?: number | null;
    priceUsd: string | null;
    legal?: number;
    zhsImage?: string;
    zhsName?: string;
  }) => {
    const enImg = `https://cards.scryfall.io/normal/en/${c.oracleId}.jpg`;
    insertCard.run(
      c.oracleId,
      c.name,
      c.name.toLowerCase(),
      c.manaCost ?? null,
      c.cmc,
      JSON.stringify(c.colors ?? c.identity),
      JSON.stringify(c.identity),
      JSON.stringify(c.produced ?? []),
      c.typeLine,
      c.oracleText,
      JSON.stringify(c.keywords ?? []),
      null,
      null,
      null,
      "normal",
      c.rank ?? 500,
      enImg,
      enImg,
      null,
      null,
      c.priceUsd,
      c.legal ?? 1,
      "2025-01-01",
      "2026-12-01T00:00:00.000Z",
      `p-en-${c.oracleId}`,
      `0|0|0|0|0|0|79749898|tst|0000000001|en|p-en-${c.oracleId}`,
      JSON.stringify([
        {
          name: c.name,
          mana_cost: c.manaCost ?? null,
          type_line: c.typeLine,
          oracle_text: c.oracleText,
          colors: c.colors ?? c.identity,
          color_source: "scryfall",
          power: null,
          toughness: null,
          loyalty: null,
          image_normal: enImg,
          image_small: enImg,
          image_png: null,
          image_art_crop: null,
        },
      ]),
    );
    if (c.zhsImage) {
      insertPrint.run(
        `p-zhs-${c.oracleId}`,
        c.oracleId,
        "zhs",
        "tst",
        "1",
        "0|0|0|0|0|0|79749898|tst|0000000001|zhs|p-zhs",
        JSON.stringify({
          schemaVersion: "BulkPrinting@1",
          id: `p-zhs-${c.oracleId}`,
          oracleId: c.oracleId,
          name: c.name,
          lang: "zhs",
          setCode: "tst",
          setName: "Test",
          collectorNumber: "1",
          rarity: "rare",
          artist: null,
          sourceUpdatedAt: "2026-12-01T00:00:00.000Z",
          imageStatus: "available",
          image_normal: c.zhsImage,
          image_small: c.zhsImage,
          image_art_crop: null,
          faces: [
            {
              name: c.name,
              printed_name: c.zhsName ?? c.name,
              mana_cost: c.manaCost ?? null,
              type_line: c.typeLine,
              oracle_text: c.oracleText,
              colors: c.colors ?? c.identity,
              color_source: "scryfall",
              power: null,
              toughness: null,
              loyalty: null,
              image_normal: c.zhsImage,
              image_small: c.zhsImage,
              image_png: null,
              image_art_crop: null,
            },
          ],
        }),
      );
    }
  };

  // Commander (Zethi + Chun-Li alias, EN-only printing)
  addCard({
    oracleId: "o-zethi",
    name: "Zethi, Arcane Blademaster",
    manaCost: "{1}{W}{U}",
    cmc: 3,
    identity: ["W", "U"],
    typeLine: "Legendary Creature — Human Soldier",
    oracleText: "Multikicker {W/U}",
    rank: 900,
    priceUsd: "1.50",
  });
  db.prepare(
    "INSERT INTO card_aliases (normalized_alias, alias, oracle_id, alias_kind) VALUES (?, ?, ?, ?)",
  ).run("chun-li, countless kicks", "Chun-Li, Countless Kicks", "o-zethi", "printed-name");

  // Deck cards
  addCard({
    oracleId: "o-sol-ring",
    name: "Sol Ring",
    manaCost: "{1}",
    cmc: 1,
    colors: [],
    identity: [],
    produced: ["C"],
    typeLine: "Artifact",
    oracleText: "{T}: Add {C}{C}.",
    rank: 1,
    priceUsd: "1.20",
    zhsImage: "https://cards.scryfall.io/normal/zhs/o-sol-ring.jpg",
    zhsName: "阳光戒",
  });
  addCard({
    oracleId: "o-guildgate",
    name: "Azorius Guildgate",
    cmc: 0,
    colors: [],
    identity: ["W", "U"],
    produced: ["W", "U"],
    typeLine: "Land — Gate",
    oracleText: "Azorius Guildgate enters tapped.\n{T}: Add {W} or {U}.",
    rank: 400,
    priceUsd: "0.15",
  });
  addCard({
    oracleId: "o-brick",
    name: "Overcosted Golem",
    manaCost: "{7}",
    cmc: 7,
    colors: [],
    identity: [],
    typeLine: "Artifact Creature — Golem",
    oracleText: "Trample",
    rank: 9000,
    priceUsd: "0.25",
  });
  addCard({
    oracleId: "o-combo-piece",
    name: "Isochron Scepter",
    manaCost: "{2}",
    cmc: 2,
    colors: [],
    identity: [],
    typeLine: "Artifact",
    oracleText: "Imprint — When this artifact enters, you may exile an instant card with mana value 2 or less.",
    rank: 200,
    priceUsd: "9.50",
  });
  addCard({
    oracleId: "o-island",
    name: "Island",
    cmc: 0,
    colors: [],
    identity: ["U"],
    produced: ["U"],
    typeLine: "Basic Land — Island",
    oracleText: "({T}: Add {U}.)",
    rank: 2,
    priceUsd: "0.10",
  });
  addCard({
    oracleId: "o-plains",
    name: "Plains",
    cmc: 0,
    colors: [],
    identity: ["W"],
    produced: ["W"],
    typeLine: "Basic Land — Plains",
    oracleText: "({T}: Add {W}.)",
    rank: 3,
    priceUsd: "0.10",
  });

  // Candidate additions in local DB
  addCard({
    oracleId: "o-adarkar",
    name: "Adarkar Wastes",
    cmc: 0,
    colors: [],
    identity: ["W", "U"],
    produced: ["W", "U", "C"],
    typeLine: "Land",
    oracleText: "{T}: Add {C}.\n{T}: Add {W} or {U}. This land deals 1 damage to you.",
    rank: 90,
    priceUsd: "1.80",
    zhsImage: "https://cards.scryfall.io/normal/zhs/o-adarkar.jpg",
    zhsName: "阿达卡荒野",
  });
  addCard({
    oracleId: "o-arcane-signet",
    name: "Arcane Signet",
    manaCost: "{2}",
    cmc: 2,
    colors: [],
    identity: [],
    produced: ["W", "U", "B", "R", "G"],
    typeLine: "Artifact",
    oracleText: "{T}: Add one mana of any color in your commander's color identity.",
    rank: 4,
    priceUsd: "0.75",
    zhsImage: "https://cards.scryfall.io/normal/zhs/o-arcane-signet.jpg",
    zhsName: "秘法印记",
  });
  addCard({
    oracleId: "o-ponder",
    name: "Ponder",
    manaCost: "{U}",
    cmc: 1,
    identity: ["U"],
    typeLine: "Sorcery",
    oracleText: "Look at the top three cards of your library, then put them back in any order. You may shuffle. Draw a card.",
    rank: 65,
    priceUsd: "2.10",
  });
  addCard({
    oracleId: "o-swords",
    name: "Swords to Plowshares",
    manaCost: "{W}",
    cmc: 1,
    identity: ["W"],
    typeLine: "Instant",
    oracleText: "Exile target creature. Its controller gains life equal to its power.",
    rank: 10,
    priceUsd: "1.10",
  });
  // Hard-filter test cards: Game Changer (Rhystic Study), Permanent Fast Mana GC (Ancient Tomb),
  // Unknown price card, Off-color card (Cultivate), Non-legal card
  addCard({
    oracleId: "o-rhystic",
    name: "Rhystic Study",
    manaCost: "{2}{U}",
    cmc: 3,
    identity: ["U"],
    typeLine: "Enchantment",
    oracleText: "Whenever an opponent casts a spell, you may draw a card unless that player pays {1}.",
    rank: 5,
    priceUsd: "42.00",
  });
  addCard({
    oracleId: "o-ancient-tomb",
    name: "Ancient Tomb",
    cmc: 0,
    colors: [],
    identity: [],
    produced: ["C"],
    typeLine: "Land",
    oracleText: "{T}: Add {C}{C}. Ancient Tomb deals 2 damage to you.",
    rank: 20,
    priceUsd: "80.00",
  });
  addCard({
    oracleId: "o-no-price",
    name: "Mystery Draw Spell",
    manaCost: "{1}{U}",
    cmc: 2,
    identity: ["U"],
    typeLine: "Instant",
    oracleText: "Draw a card.",
    rank: 150,
    priceUsd: null,
  });
  addCard({
    oracleId: "o-cultivate",
    name: "Cultivate",
    manaCost: "{2}{G}",
    cmc: 3,
    identity: ["G"],
    typeLine: "Sorcery",
    oracleText: "Search your library for up to two basic land cards, reveal them, put one onto the battlefield tapped and the other into your hand, then shuffle.",
    rank: 15,
    priceUsd: "0.50",
  });
  addCard({
    oracleId: "o-banned",
    name: "Black Lotus",
    manaCost: "{0}",
    cmc: 0,
    colors: [],
    identity: [],
    produced: ["W", "U", "B", "R", "G"],
    typeLine: "Artifact",
    oracleText: "{T}, Sacrifice Black Lotus: Add three mana of any one color.",
    rank: 9999,
    priceUsd: "1.00",
    legal: 0,
  });

  return db;
}

function buildSyntheticModule4Handoff(cardDataVersion: string, snapshotSeed = "v1"): Module4Handoff {
  const snapshotHash = sha256HexUtf8(`synthetic-snapshot-${snapshotSeed}`);
  const versions = {
    workflowVersion: "46.0.0",
    reviewNodeVersion: "3.6.0" as const,
    ledgerNodeVersion: "4.5.0" as const,
    feasibilityNodeVersion: "2.68.0" as const,
    featureNodeVersion: "2.44.0" as const,
    powerNodeVersion: "2.13.0" as const,
    bracketNodeVersion: "2.5.0" as const,
    confidenceNodeVersion: "2.42.0" as const,
    reviewExecutionKind: "offline-fixture" as const,
    productionPublished: false as const,
  };
  const commanders = [{ oracleId: "o-zethi", name: "Zethi, Arcane Blademaster" }];

  const report = {
    schemaVersion: "PlayerAnalysisReportV2@1" as const,
    nodeVersion: "2.6.0" as const,
    reportVersion: "2.6.0" as const,
    visibility: "player-safe" as const,
    locale: "en-US" as const,
    deckOverview: {
      snapshotId: `snapshot:${snapshotHash}`,
      snapshotHash,
      deckName: "Synthetic Zethi Test",
      commanders,
      colorIdentity: ["W", "U"] as ("W" | "U")[],
      totalCards: 100,
      landSummary: {
        totalLandSources: 96,
        frontLandCount: 96,
        mdfcBackLandCount: 0,
        untappedLands: 95,
        conditionalTappedLands: 0,
        alwaysTappedLands: 1,
        fetchLands: 0,
        nonlandProducers: 1,
        turn4LandDropProbability: 0.92,
      },
      averageNonlandManaValue: 3.25,
      roleCounts: { drawSelection: 0, manaAcceleration: 1, interaction: 0, tutorRecursion: 0 },
    },
    archetypeProfile: {
      primaryArchetype: "Spellslinger Tempo",
      primaryStyle: "Engine" as const,
      clarity: "moderate" as const,
      secondaryArchetypes: ["Azorius Control"],
      dominantSubtype: null,
      themeTags: ["instants", "multikicker"],
    },
    playExperienceProfile: {
      disclaimer: "Descriptive only.",
      overallFrictionTier: "Low" as const,
      totalFlaggedCards: 0,
      categories: [],
    },
    rule0Brief: {
      schemaVersion: "Rule0Brief@1" as const,
      headline: "Azorius tempo list",
      planSpeedTier: "midrange" as const,
      winWindowSummary: "Midgame value",
      primaryPlanSummaries: ["Cast commander and recur cheap instants."],
      bracketSummary: "Bracket 2",
      confirmedComboSummaries: [],
      keyStrengths: ["Consistent lands"],
      keyWatchouts: ["Low card draw"],
      caveat: "Heuristic estimate.",
    },
    manaBaseAnalysis: {
      manaCurve: [{ bucket: "1" as const, count: 1, share: 0.25 }],
      averageNonlandManaValue: 3.25,
      medianNonlandManaValue: 2.5,
      earlySpellDensity: 0.5,
      freeAlternativeCostSpells: [],
      typeBreakdown: [{ cardType: "Land", count: 96, share: 0.96 }],
      landDropTimeline: [{ turn: 1, probability: 0.99 }],
      colorBreakdown: [
        { color: "W" as const, pipDemand: 1, pipShare: 0.5, landSources: 48, producerSources: 0, totalSources: 48 },
        { color: "U" as const, pipDemand: 1, pipShare: 0.5, landSources: 49, producerSources: 0, totalSources: 49 },
      ],
      landSummary: {
        totalLandSources: 96,
        frontLandCount: 96,
        mdfcBackLandCount: 0,
        untappedLands: 95,
        conditionalTappedLands: 0,
        alwaysTappedLands: 1,
        bounceLands: 0,
        fetchLands: 0,
        nonlandProducers: 1,
        turn4LandDropProbability: 0.92,
        alwaysTappedLandCards: [{ oracleId: "o-guildgate", name: "Azorius Guildgate" }],
        entryUntappers: [],
        battlefieldLandGrants: [],
      },
      castabilityBottlenecks: [],
      accelerationProfile: {
        fastManaZeroOneMvCount: 1,
        twoMvRampCount: 0,
        threePlusMvRampCount: 0,
        ritualBurstCount: 0,
        costReductionCount: 0,
        fastManaCards: [{ oracleId: "o-sol-ring", name: "Sol Ring" }],
        costReductionSummaries: [],
      },
    },
    openingHandProfile: {
      librarySize: 99,
      totalLandSources: 96,
      landBuckets: { zeroToOne: 0.01, twoToFour: 0.2, fivePlus: 0.79 },
      keepableHandProbabilities: [],
      expectedManaTimeline: [],
      commanderCastTurns: [],
    },
    velocityProfile: { weightedAverageCastableTurn: 3, byTurn: [] },
    functionalRoles: {
      drawAndAdvantage: { totalOracles: 0, repeatableOracles: 0, oneShotOracles: 0, commandZoneDrawEngines: [], cards: [] },
      manaAcceleration: { totalOracles: 1, cards: [] },
      interaction: { totalOracles: 0, instantOrFlashRatio: 0, averageEffectiveManaValue: 0, coveredAxes: [], bySubRole: [], freeInteractionCards: [], cards: [] },
      tutorsAndRecursion: { totalRoleOracles: 0, flexibleTutorCount: 0, exactSearchPoolCount: 0, searchPools: [], recursionCards: [] },
      decisiveNonComboClosers: [],
    },
    gamePlan: {
      planSpeedTier: "midrange" as const,
      commanderFragilityOverall: 0.5,
      acceptedPathCount: 1,
      phases: [],
      paths: [],
      revisionNotes: [],
    },
    mechanismsAndCombos: {
      summary: {
        totalSynergyRelations: 0,
        absorbedSynergyRelations: 0,
        totalAntiSynergyRelations: 0,
        totalEquivalenceGroups: 0,
        totalMultiHopChains: 0,
        familyBreakdown: [],
      },
      confirmedCombos: [],
      infeasibleOrExcludedCombos: [],
      unverifiedCandidateLoops: [],
      synergyThemes: [],
      topSynergyChains: [],
      antiSynergyHighlights: [],
    },
    vulnerabilityProfile: {
      overallExposureSummary: "Missing interaction axes.",
      missingInteractionAxes: ["single-removal", "graveyard-hate"],
      hateAxes: [
        { axis: "graveyard-hate" as const, label: "Graveyard Hate", rating: "Low" as const, rationale: "Minimal reliance.", keyExposedCards: [] },
        { axis: "commander-removal" as const, label: "Commander Removal", rating: "High" as const, rationale: "Commander-centric.", keyExposedCards: commanders },
        { axis: "artifact-enchantment-hate" as const, label: "Artifact/Enchantment Hate", rating: "Low" as const, rationale: "Few artifacts.", keyExposedCards: [] },
        { axis: "stack-and-rule-of-law" as const, label: "Stack & Rule of Law", rating: "Moderate" as const, rationale: "Multi-spell turns.", keyExposedCards: [] },
        { axis: "board-wipes" as const, label: "Board Wipes", rating: "Low" as const, rationale: "Few creatures.", keyExposedCards: [] },
      ],
    },
    assessments: {
      power: {
        calibrationStatus: "uncalibrated" as const,
        evaluationMode: "full-evaluation" as const,
        pointEstimate: snapshotSeed === "v1" ? 4.5 : 4.9,
        interval: { low: 4.0, high: 5.2 },
        dimensions: {
          speed: 4.2,
          consistency: snapshotSeed === "v1" ? 4.4 : 5.1,
          interaction: 3.5,
          resilience: 4.0,
          winConditionQuality: 4.1,
          resourcePressure: 3.8,
        },
        dimensionExplanations: [
          { dimension: "speed" as const, label: "Speed", score: 4.2, drivers: ["Midgame pace"] },
          { dimension: "consistency" as const, label: "Consistency", score: 4.4, drivers: ["Low draw"] },
          { dimension: "interaction" as const, label: "Interaction", score: 3.5, drivers: ["Sparse removal"] },
          { dimension: "resilience" as const, label: "Resilience", score: 4.0, drivers: ["Moderate"] },
          { dimension: "winConditionQuality" as const, label: "Win Quality", score: 4.1, drivers: ["Combat"] },
          { dimension: "resourcePressure" as const, label: "Resource Pressure", score: 3.8, drivers: ["Light"] },
        ],
      },
      bracket: {
        policySnapshotId: "commander-brackets-2026-12-14",
        floorBracket: 2,
        recommendedBracket: 2,
        gameChangerCount: 0,
        gameChangerCards: [],
        activeTwoCardComboCount: 0,
        cedhProfileMetrics: {
          qualified: false,
          gameChangers: 0,
          averageNonlandManaValue: 3.25,
          fastManaZeroOneMvCount: 1,
          cheapOrFreeInteractionCount: 0,
          hasFastWinClock: false,
        },
        hits: [],
        playerIntentNote: null,
        adjustmentLevers: [],
      },
      confidence: {
        calibrationStatus: "uncalibrated" as const,
        level: "high" as const,
        score: 0.85,
        pillars: {
          auditResolution: 1,
          projectionCoverage: 0.9,
          feasibilitySupport: 0.8,
          perturbationStability: 0.85,
        },
        auditCounts: { totalItems: 1, accepted: 1, rejected: 0, unresolved: 0 },
        limitations: [],
      },
    },
    diagnostics: [
      {
        diagnosticId: "diag-low-draw",
        category: "role-adequacy" as const,
        severity: "warning" as const,
        title: "Low card draw density",
        summary: "Deck has too few early card draw spells.",
        affectedCards: [{ oracleId: "o-brick", name: "Overcosted Golem" }],
        goalFocusTags: ["improve-consistency" as const],
      },
    ],
    tuningHighlights: [],
    cardDirectory: [
      {
        card: commanders[0],
        zone: "command" as const,
        quantity: 1,
        manaCost: "{1}{W}{U}",
        manaValue: 3,
        typeLine: "Legendary Creature — Human Soldier",
        colorIdentity: ["W", "U"] as ("W" | "U")[],
        isLand: false,
        isAlwaysTappedLand: false,
        isFreeAltCost: false,
        roles: [],
        interactionSubRoles: [],
        bracketFlags: [],
        confirmedComboCount: 0,
        synergyConnectionCount: 0,
        onCurveCastability: 0.8,
        categoryTags: [],
      },
    ],
    highlightGroups: [],
    evidenceIndex: {
      deckOracleIds: ["o-zethi", "o-sol-ring", "o-guildgate", "o-brick", "o-combo-piece", "o-island", "o-plains"],
      confirmedComboRouteIds: [],
      excludedComboRouteIds: [],
      planClaimIds: [],
      diagnosticIds: ["diag-low-draw"],
      versions,
      reportPolicyVersion: "report-v2@1",
    },
    optionalNarrative: {
      mode: "deterministic-structured" as const,
      executiveSummary: null,
      playPatternNotes: [],
      authorLabel: null,
    },
    limitations: {
      powerIsHeuristic: true as const,
      confidenceIsUncalibrated: true as const,
      modificationsRequireReanalysis: true as const,
      notes: [],
    },
  };

  const assistantPack = {
    schemaVersion: "AssistantAnalysisPack@1" as const,
    nodeVersion: "1.37.0" as const,
    visibility: "player-safe" as const,
    unlockGuard: {
      snapshotId: `snapshot:${snapshotHash}`,
      snapshotHash,
      reportStatus: "complete" as const,
      unlocksAssistantForExactSnapshotOnly: true as const,
    },
    deckIdentity: {
      deckName: "Synthetic Zethi Test",
      commanders,
      colorIdentity: ["W", "U"] as ("W" | "U")[],
      totalCards: 100,
      commanderPolicyVersion: DEFAULT_ANALYSIS_COMMANDER_POLICY_VERSION,
      cardDataVersion,
      archetypeProfile: report.archetypeProfile,
    },
    deckRoster: [
      {
        oracleId: "o-zethi",
        name: "Zethi, Arcane Blademaster",
        quantity: 1,
        zone: "command" as const,
        manaCost: "{1}{W}{U}",
        manaValue: 3,
        typeLine: "Legendary Creature — Human Soldier",
        colorIdentity: ["W", "U"] as ("W" | "U")[],
        isLand: false,
        isAlwaysTappedLand: false,
        roles: [],
        interactionSubRoles: [],
        bracketFlags: [],
        confirmedComboRouteIds: [],
        planPathIds: ["plan-1"],
        synergyHubSupportCount: 5,
        antiSynergyExposureCount: 0,
      },
      {
        oracleId: "o-guildgate",
        name: "Azorius Guildgate",
        quantity: 1,
        zone: "main" as const,
        manaCost: null,
        manaValue: 0,
        typeLine: "Land — Gate",
        colorIdentity: ["W", "U"] as ("W" | "U")[],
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
        oracleId: "o-island",
        name: "Island",
        quantity: 48,
        zone: "main" as const,
        manaCost: null,
        manaValue: 0,
        typeLine: "Basic Land — Island",
        colorIdentity: ["U"] as ("U")[],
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
      {
        oracleId: "o-combo-piece",
        name: "Isochron Scepter",
        quantity: 1,
        zone: "main" as const,
        manaCost: "{2}",
        manaValue: 2,
        typeLine: "Artifact",
        colorIdentity: [],
        isLand: false,
        isAlwaysTappedLand: false,
        roles: [],
        interactionSubRoles: [],
        bracketFlags: [],
        confirmedComboRouteIds: ["combo-route-1"],
        planPathIds: [],
        synergyHubSupportCount: 2,
        antiSynergyExposureCount: 0,
      },
      {
        oracleId: "o-brick",
        name: "Overcosted Golem",
        quantity: 1,
        zone: "main" as const,
        manaCost: "{7}",
        manaValue: 7,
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
        quantity: 47,
        zone: "main" as const,
        manaCost: null,
        manaValue: 0,
        typeLine: "Basic Land — Plains",
        colorIdentity: ["W"] as ("W")[],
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
      {
        oracleId: "o-sol-ring",
        name: "Sol Ring",
        quantity: 1,
        zone: "main" as const,
        manaCost: "{1}",
        manaValue: 1,
        typeLine: "Artifact",
        colorIdentity: [],
        isLand: false,
        isAlwaysTappedLand: false,
        roles: ["mana-acceleration" as const],
        interactionSubRoles: [],
        bracketFlags: [],
        confirmedComboRouteIds: [],
        planPathIds: [],
        synergyHubSupportCount: 0,
        antiSynergyExposureCount: 0,
      },
    ],
    vulnerabilityProfile: report.vulnerabilityProfile,
    assessmentSummary: {
      powerPointEstimate: report.assessments.power.pointEstimate,
      powerInterval: report.assessments.power.interval,
      dimensions: report.assessments.power.dimensions,
      bracketFloor: 2,
      bracketRecommended: 2,
      gameChangerCount: 0,
      activeTwoCardComboCount: 0,
      confidenceLevel: "high" as const,
      confidenceScore: 0.85,
    },
    retainedMechanisms: {
      roleTotals: [
        { role: "mana-acceleration" as const, entities: 1, oracles: 1, repeatableEntities: 1, oneShotEntities: 0 },
      ],
      synergyGroups: [],
      confirmedCombos: [
        {
          routeId: "combo-route-1",
          components: [{ oracleId: "o-combo-piece", name: "Isochron Scepter" }],
          feasibilityStatus: "conditional-feasible" as const,
          earliestViableTurn: 4,
          typicalViableTurn: 6,
          turn7JointProbability: 0.15,
          sharedBottleneckCards: [],
        },
      ],
      antiSynergyClusters: [],
      excludedOrUnverifiedDiagnostics: [
        {
          kind: "rejected-combo" as const,
          sourceId: "rejected-route-99",
          usableAsActiveFact: false as const,
          cards: [{ oracleId: "o-brick", name: "Overcosted Golem" }],
          reason: "Rejected during rules audit.",
        },
      ],
    },
    feasibilityProfile: {
      planSpeedTier: "midrange" as const,
      commanderFragilityOverall: 0.5,
      paths: [],
      diagnostics: report.diagnostics,
    },
    goalActionCatalog: {
      improveConsistency: [
        {
          targetId: "goal:consistency:diag-low-draw",
          actionHint: "Add early card draw and replace always-tapped lands",
          rationale: "Improves early curve reliability.",
          cards: [
            { oracleId: "o-guildgate", name: "Azorius Guildgate" },
            { oracleId: "o-brick", name: "Overcosted Golem" },
          ],
          evidencePointers: ["diag-low-draw"],
        },
      ],
      lowerBracketOrPower: [],
      preserveTheme: [],
      increaseResilience: [],
      structuralSwapCandidates: [
        {
          targetId: "goal:swap:always-tapped-lands",
          actionHint: "Replace Azorius Guildgate",
          rationale: "Always-tapped land slows early turns.",
          cards: [{ oracleId: "o-guildgate", name: "Azorius Guildgate" }],
          evidencePointers: ["manaAnalysis.quantities.alwaysTappedLands"],
        },
      ],
    },
    assistantConstraints: {
      allowedColorIdentity: ["W", "U"] as ("W" | "U")[],
      singletonEnforced: true as const,
      noPrePromisedScoreOrBracket: true as const,
      modificationsRequireReanalysis: true as const,
      forbidInternalScoreReferences: true as const,
    },
    versions,
  };

  return module4HandoffSchema.parse({
    schemaVersion: "Module4Handoff@1",
    nodeVersion: "1.36.0",
    visibility: "player-safe",
    snapshotId: `snapshot:${snapshotHash}`,
    snapshotHash,
    reportHash: sha256HexUtf8(JSON.stringify(report)),
    assistantPackHash: sha256HexUtf8(JSON.stringify(assistantPack)),
    privacyVerifiedZeroLeaks: true,
    report,
    reportMarkdown: "# Synthetic Report",
    assistantPack,
  });
}

const SAMPLE_DECK_ENTRIES = {
  commanders: [{ name: "Zethi, Arcane Blademaster", quantity: 1 }],
  mainboard: [
    { name: "Azorius Guildgate", quantity: 1 },
    { name: "Island", quantity: 48 },
    { name: "Isochron Scepter", quantity: 1 },
    { name: "Overcosted Golem", quantity: 1 },
    { name: "Plains", quantity: 47 },
    { name: "Sol Ring", quantity: 1 },
  ],
};

describe("Part 3 Assistant & D0 Workbench Integration", () => {
  it("reuses completed workbench analysis across Zethi <-> Chun-Li swap and computes DeckVersionDiffV2 on modified deck", async () => {
    const db = buildSyntheticCardsDb();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pox-wban-"));
    const store = new WorkbenchAnalysisStore(path.join(tmpDir, "runs.sqlite"));
    let execCount = 0;
    const cardDataVersion = cardDatasetVersion(db);
    const service = new WorkbenchAnalysisService(
      store,
      async ({ resolution }) => {
        execCount += 1;
        const handoff = buildSyntheticModule4Handoff(cardDataVersion, `v${execCount}`);
        return { snapshotHash: handoff.snapshotHash, handoff };
      },
      "synthetic-fixture",
    );

    try {
      const first = service.startOrReuseAnalysis(
        { deckName: "Zethi Original", ...SAMPLE_DECK_ENTRIES },
        { database: db },
      );
      expect(first.reused).toBe(false);
      const completedFirst = await first.completion!;
      expect(completedFirst.status).toBe("complete");
      expect(execCount).toBe(1);

      // Swap Zethi -> Chun-Li + rename deck: MUST reuse existing complete run without re-running!
      const second = service.startOrReuseAnalysis(
        {
          deckName: "Chun-Li Renamed",
          commanders: [{ name: "Chun-Li, Countless Kicks", quantity: 1 }],
          mainboard: SAMPLE_DECK_ENTRIES.mainboard,
        },
        { database: db },
      );
      expect(second.reused).toBe(true);
      expect(second.run.runId).toBe(completedFirst.runId);
      expect(execCount).toBe(1);

      // Modify a real mainboard card -> triggers a new run and produces DeckVersionDiffV2 against parentRunId!
      const modified = service.startOrReuseAnalysis(
        {
          deckName: "Zethi Tuned",
          commanders: SAMPLE_DECK_ENTRIES.commanders,
          mainboard: [
            { name: "Adarkar Wastes", quantity: 1 },
            { name: "Island", quantity: 48 },
            { name: "Isochron Scepter", quantity: 1 },
            { name: "Overcosted Golem", quantity: 1 },
            { name: "Plains", quantity: 47 },
            { name: "Sol Ring", quantity: 1 },
          ],
          parentRunId: completedFirst.runId,
        },
        { database: db },
      );
      expect(modified.reused).toBe(false);
      const completedMod = await modified.completion!;
      expect(completedMod.status).toBe("complete");
      expect(completedMod.versionDiff).not.toBeNull();
      expect(completedMod.versionDiff!.assessments.powerPointDelta).toBeCloseTo(0.4, 2);
      expect(execCount).toBe(2);
    } finally {
      store.close();
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("enforces local retrieval hard filters (legality, color identity, 2026-12-14 GC/Fast Mana, closed-world USD cap)", () => {
    const db = buildSyntheticCardsDb();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pox-idx-"));
    const derivedDb = ensureDerivedAssistantIndex(db, {
      indexPath: path.join(tmpDir, "derived.sqlite"),
      semanticCatalogPath: null,
    });
    try {
      const pool = retrieveAssistantCandidates({
        db,
        derivedIndexDb: derivedDb,
        allowedColorIdentity: ["W", "U"],
        existingDeckOracleIds: new Set(["o-zethi", "o-sol-ring", "o-guildgate", "o-brick", "o-combo-piece"]),
        banOracleIds: new Set(),
        banCategories: new Set(),
        primaryGoal: "lower-bracket-or-power",
        budget: {
          currency: "USD",
          mode: "total-added-usd",
          maxTotalAddedUsd: 10,
          strictUnknownPrice: true,
        },
        queries: [
          {
            queryId: "q1",
            purpose: "Draw, ramp, removal, and untapped lands",
            targetGoal: "lower-bracket-or-power",
            roleTags: ["card-draw", "ramp", "removal", "untapped-land"],
            limit: 20,
          },
        ],
        commanderPolicyVersion: DEFAULT_ANALYSIS_COMMANDER_POLICY_VERSION,
        bracketPolicyVersion: DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
      });

      const names = new Set(pool.candidates.map((c) => c.name));
      expect(names.has("Adarkar Wastes")).toBe(true);
      expect(names.has("Arcane Signet")).toBe(true);
      expect(names.has("Ponder")).toBe(true);
      expect(names.has("Swords to Plowshares")).toBe(true);
      // Hard-filtered out:
      expect(names.has("Sol Ring")).toBe(false); // already in deck (singleton)
      expect(names.has("Cultivate")).toBe(false); // off-color (G)
      expect(names.has("Black Lotus")).toBe(false); // illegal in Commander
      expect(names.has("Rhystic Study")).toBe(false); // Game Changer + over $10
      expect(names.has("Ancient Tomb")).toBe(false); // Permanent Fast Mana GC + over $10
      expect(names.has("Mystery Draw Spell")).toBe(false); // unknown price excluded under hard budget
    } finally {
      derivedDb.close();
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("resolves preferred-language card hover previews with automatic English fallback", () => {
    const db = buildSyntheticCardsDb();
    try {
      expect(detectPreferredLanguage("请帮我优化这套牌，预算20美元")).toBe("zhs");
      expect(detectPreferredLanguage("Improve mana consistency under $20")).toBe("en");

      const previews = resolveLocalizedCardPreviews(
        db,
        ["o-sol-ring", "o-zethi"],
        "zhs",
        "2026-12-01T00:00:00.000Z",
      );
      expect(previews["o-sol-ring"].imageLang).toBe("zhs");
      expect(previews["o-sol-ring"].fellBackToEnglish).toBe(false);
      expect(previews["o-sol-ring"].imageUrl).toContain("/zhs/o-sol-ring.jpg");

      expect(previews["o-zethi"].imageLang).toBe("en");
      expect(previews["o-zethi"].fellBackToEnglish).toBe(true);
      expect(previews["o-zethi"].imageUrl).toContain("/en/o-zethi.jpg");

      const refMap = new Map([
        ["d1", { shortRef: "d1", oracleId: "o-zethi", canonicalName: "Zethi, Arcane Blademaster", zone: "deck" as const }],
        ["d7", { shortRef: "d7", oracleId: "o-sol-ring", canonicalName: "Sol Ring", zone: "deck" as const }],
      ]);
      const parsed = parseRichCardMentions("建议保留 [[阳光戒|d7]] 并围绕 [[Zethi|d1]] 调整。", refMap);
      expect(parsed.unknownRefs).toEqual([]);
      expect(parsed.referencedOracleIds).toEqual(["o-sol-ring", "o-zethi"]);
      expect(parsed.segments.filter((s) => s.type === "card-ref")).toHaveLength(2);
    } finally {
      db.close();
    }
  });

  it("runs declarative ASSISTANT_WORKFLOW_V1 end-to-end with two-layer output, localized links, and 0-LLM preflight", async () => {
    const db = buildSyntheticCardsDb();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pox-wf-"));
    const derivedDb = ensureDerivedAssistantIndex(db, {
      indexPath: path.join(tmpDir, "derived.sqlite"),
      semanticCatalogPath: null,
    });
    const cardDataVersion = cardDatasetVersion(db);
    const resolved = resolveAndComputeAnalysisDeckKey(SAMPLE_DECK_ENTRIES, db);
    const handoff = buildSyntheticModule4Handoff(cardDataVersion, "v1");
    const authoritativeRunOverride = {
      runId: "wban-test-1",
      analysisDeckKey: resolved.analysisDeckKey,
      snapshotHash: handoff.snapshotHash,
      cardDataVersion,
      commanderPolicyVersion: DEFAULT_ANALYSIS_COMMANDER_POLICY_VERSION,
      bracketPolicyVersion: DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
      handoff,
    };

    try {
      // 1. 0-LLM mechanical clarification when user tries to cut their Commander
      const emptyProvider = new MockModelProvider([]);
      const preflightRes = await executeAssistantProposalWorkflow(
        {
          schemaVersion: "AssistantProposalRequest@1",
          deckId: "deck-1",
          analysisRunId: "wban-test-1",
          deckName: "Synthetic Zethi Test",
          ...SAMPLE_DECK_ENTRIES,
          primaryGoal: "improve-consistency",
          userPrompt: "帮我换掉主将",
          requestedCutNames: ["Zethi, Arcane Blademaster"],
        },
        {
          db,
          derivedIndexDb: derivedDb,
          provider: emptyProvider,
          modelSnapshot: "mock-model",
          executionKind: "deterministic-mock",
          authoritativeRunOverride,
        },
      );
      expect(preflightRes.proposalSet.outcome).toBe("needs-clarification");
      expect(preflightRes.telemetry.llmCalls).toBe(0);

      // 2. Full 2-call run: Asymmetric Layer 1 (2 cuts, 3 adds) + Symmetric Layer 2 (2 Swap Plans) in Chinese
      // Note roster sorted alphabetically in deckRoster:
      // d1=Zethi, d2=Azorius Guildgate, d3=Island, d4=Isochron Scepter, d5=Overcosted Golem, d6=Plains, d7=Sol Ring
      const provider = new MockModelProvider([
        {
          kind: "response",
          rawOutput: {
            schemaVersion: "AssistantCandidateSearchPlan@1",
            outcome: "search",
            clarifyingQuestions: [],
            queries: [
              {
                queryId: "q-lands",
                purpose: "Untapped WU fixing lands",
                targetGoal: "improve-consistency",
                isLand: true,
                untappedLandOnly: true,
                roleTags: ["untapped-land", "fixing-land"],
                limit: 8,
              },
              {
                queryId: "q-spells",
                purpose: "Low-MV draw, ramp, and removal",
                targetGoal: "improve-consistency",
                isLand: false,
                manaValueMax: 2,
                roleTags: ["card-draw", "ramp", "removal"],
                limit: 10,
              },
            ],
          },
        },
        {
          kind: "response",
          rawOutput: {
            outcome: "proposals-ready",
            responseLang: "zhs",
            overview:
              "建议优先替换恒横置地 [[阿佐orius公会门|d2]] 与高费离题单卡 [[Overcosted Golem|d5]]，保留核心加速 [[阳光戒|d7]]。",
            recommendedCuts: [
              {
                ref: "d2",
                maxCutQty: 1,
                directions: ["improve-consistency", "fix-structural-gaps"],
                reason: "[[Azorius Guildgate|d2]] 恒横置入场会拖慢前期曲线。",
                evidenceRefs: ["e1"],
              },
              {
                ref: "d5",
                maxCutQty: 1,
                directions: ["improve-consistency"],
                reason: "[[Overcosted Golem|d5]] 费用过高且无协同或职能绑定。",
                evidenceRefs: ["e1"],
              },
              {
                ref: "d4",
                maxCutQty: 1,
                directions: ["lower-bracket-or-power"],
                reason: "若想降低组合技风险可考虑移出 [[Isochron Scepter|d4]]。",
                evidenceRefs: ["e4"],
              },
            ],
            recommendedAdds: [
              {
                ref: "k1",
                directions: ["improve-consistency"],
                reason: "低费高效补强（[[k1|k1]]）。",
                synergyRefs: ["d1"],
                tradeoff: "需注意法术力色点。",
                evidenceRefs: ["e1"],
              },
              {
                ref: "k2",
                directions: ["improve-consistency"],
                reason: "平滑前期资源与展开（[[k2|k2]]）。",
                synergyRefs: ["d1"],
                tradeoff: "单张影响偏稳健而非爆发。",
                evidenceRefs: ["e1"],
              },
              {
                ref: "k3",
                directions: ["increase-resilience"],
                reason: "补齐低费瞬间互动与过牌（[[k3|k3]]）。",
                synergyRefs: ["d1"],
                tradeoff: "一次性咒语需配合主将复用。",
                evidenceRefs: ["e1"],
              },
              {
                ref: "k4",
                directions: ["improve-consistency", "fix-structural-gaps"],
                reason: "提供不横置双色法术力源（[[k4|k4]]）。",
                synergyRefs: ["d1"],
                tradeoff: "产有色费需付 1 点生命。",
                evidenceRefs: ["e1"],
              },
            ],
            swapPlans: [
              {
                planKey: "plan-tempo-mana",
                title: "法术力提速：替换恒横置地",
                direction: "improve-consistency",
                cuts: [{ ref: "d2", quantity: 1 }],
                adds: [{ ref: "k1", quantity: 1 }],
                planRationale: "用更流畅的低费资源替换 [[Azorius Guildgate|d2]]，改善前期节奏。",
                caveats: ["需重跑分析确认实际曲线改善。"],
              },
              {
                planKey: "plan-cut-brick",
                title: "压低曲线：替换高费离题单卡",
                direction: "fix-structural-gaps",
                cuts: [{ ref: "d5", quantity: 1 }],
                adds: [{ ref: "k2", quantity: 1 }],
                planRationale: "移出 7 费离题生物 [[Overcosted Golem|d5]] 换入低费实用牌。",
                caveats: [],
              },
            ],
          },
        },
      ]);

      const { proposalSet, telemetry } = await executeAssistantProposalWorkflow(
        {
          schemaVersion: "AssistantProposalRequest@1",
          deckId: "deck-1",
          analysisRunId: "wban-test-1",
          deckName: "Synthetic Zethi Test",
          ...SAMPLE_DECK_ENTRIES,
          primaryGoal: "improve-consistency",
          userPrompt: "请帮我提高前期稳定性，预算总共 15 美元以内",
          budget: {
            currency: "USD",
            mode: "total-added-usd",
            maxTotalAddedUsd: 15,
            strictUnknownPrice: true,
          },
        },
        {
          db,
          derivedIndexDb: derivedDb,
          provider,
          modelSnapshot: "mock-model",
          executionKind: "deterministic-mock",
          authoritativeRunOverride,
        },
      );

      expect(telemetry.llmCalls).toBe(2);
      expect(proposalSet.outcome).toBe("proposals-ready");
      expect(proposalSet.responseLang).toBe("zhs");
      expect(proposalSet.privacyVerifiedZeroLeaks).toBe(true);
      // Asymmetric Layer 1: 3 cuts vs 4 adds
      expect(proposalSet.recommendedCuts).toHaveLength(3);
      expect(proposalSet.recommendedAdds).toHaveLength(4);
      // Isochron Scepter cut automatically receives deterministic combo warning!
      const scepterCut = proposalSet.recommendedCuts.find((c) => c.oracleId === "o-combo-piece");
      expect(scepterCut?.impactWarnings.some((w) => w.code === "AFFECTS_CONFIRMED_COMBO")).toBe(true);
      // Symmetric Layer 2: 2 balanced swap plans
      expect(proposalSet.swapPlans).toHaveLength(2);
      expect(proposalSet.swapPlans[0].deterministicDelta.totalCutQuantity).toBe(1);
      expect(proposalSet.swapPlans[0].deterministicDelta.totalAddQuantity).toBe(1);
      // Localized card previews resolved with zhs when available and en fallback otherwise
      expect(proposalSet.cardPreviews["o-sol-ring"]?.imageLang).toBe("zhs");
      expect(proposalSet.cardPreviews["o-zethi"]?.fellBackToEnglish).toBe(true);

      // 3. Fail-fast on privacy leak (forbidden internal cardScore identifier in model text)
      const leakyProvider = new MockModelProvider([
        {
          kind: "response",
          rawOutput: {
            schemaVersion: "AssistantCandidateSearchPlan@1",
            outcome: "search",
            clarifyingQuestions: [],
            queries: [{ queryId: "q1", purpose: "test", targetGoal: "improve-consistency", roleTags: ["ramp"], limit: 5 }],
          },
        },
        {
          kind: "response",
          rawOutput: {
            outcome: "proposals-ready",
            responseLang: "en",
            overview: "Because cardScore is low, cut [[Overcosted Golem|d5]].",
            recommendedCuts: [],
            recommendedAdds: [],
            swapPlans: [],
          },
        },
      ]);
      await expect(
        executeAssistantProposalWorkflow(
          {
            schemaVersion: "AssistantProposalRequest@1",
            deckId: "deck-1",
            analysisRunId: "wban-test-1",
            deckName: "Synthetic Zethi Test",
            ...SAMPLE_DECK_ENTRIES,
            primaryGoal: "improve-consistency",
            userPrompt: "Improve consistency",
          },
          {
            db,
            derivedIndexDb: derivedDb,
            provider: leakyProvider,
            modelSnapshot: "mock-model",
            executionKind: "deterministic-mock",
            authoritativeRunOverride,
          },
        ),
      ).rejects.toBeInstanceOf(AssistantPrivacyViolationError);

      // 4. Fail-fast on AbortSignal cancellation
      const ac = new AbortController();
      ac.abort();
      await expect(
        executeAssistantProposalWorkflow(
          {
            schemaVersion: "AssistantProposalRequest@1",
            deckId: "deck-1",
            analysisRunId: "wban-test-1",
            deckName: "Synthetic Zethi Test",
            ...SAMPLE_DECK_ENTRIES,
            primaryGoal: "improve-consistency",
            userPrompt: "Improve consistency",
          },
          {
            db,
            derivedIndexDb: derivedDb,
            provider: new MockModelProvider([]),
            modelSnapshot: "mock-model",
            executionKind: "deterministic-mock",
            signal: ac.signal,
            authoritativeRunOverride,
          },
        ),
      ).rejects.toBeInstanceOf(ModelProviderError);

      // 5. Fail-fast on stale/mismatched deck snapshot
      await expect(
        executeAssistantProposalWorkflow(
          {
            schemaVersion: "AssistantProposalRequest@1",
            deckId: "deck-1",
            analysisRunId: "wban-test-1",
            deckName: "Synthetic Zethi Test",
            commanders: SAMPLE_DECK_ENTRIES.commanders,
            mainboard: [
              { name: "Adarkar Wastes", quantity: 1 },
              { name: "Island", quantity: 48 },
              { name: "Isochron Scepter", quantity: 1 },
              { name: "Overcosted Golem", quantity: 1 },
              { name: "Plains", quantity: 47 },
              { name: "Sol Ring", quantity: 1 },
            ],
            primaryGoal: "improve-consistency",
            userPrompt: "Improve consistency",
          },
          {
            db,
            derivedIndexDb: derivedDb,
            provider: new MockModelProvider([]),
            modelSnapshot: "mock-model",
            executionKind: "deterministic-mock",
            authoritativeRunOverride,
          },
        ),
      ).rejects.toBeInstanceOf(AssistantWorkflowError);
    } finally {
      derivedDb.close();
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("validates composite selections, unknown USD prices, basic land swaps, and pure deck mutation", () => {
    const db = buildSyntheticCardsDb();
    try {
      const cardDataVersion = cardDatasetVersion(db);
      const handoff = buildSyntheticModule4Handoff(cardDataVersion, "v1");

      // Unknown price under hard USD budget MUST fail closed
      const unknownBudgetRes = validateSwapSelection({
        db,
        pack: handoff.assistantPack,
        cuts: [{ oracleId: "o-brick", name: "Overcosted Golem", quantity: 1 }],
        adds: [{ oracleId: "o-no-price", name: "Mystery Draw Spell", quantity: 1 }],
        keepOracleIds: new Set(["o-zethi"]),
        banOracleIds: new Set(),
        budget: {
          currency: "USD",
          mode: "total-added-usd",
          maxTotalAddedUsd: 10,
          strictUnknownPrice: true,
        },
        bracketPolicyVersion: DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
      });
      expect(unknownBudgetRes.validation.valid).toBe(false);
      expect(unknownBudgetRes.validation.errors.some((e) => e.code === "BUDGET_UNKNOWN_PRICE")).toBe(true);

      // Multi-copy basic land adjustment (cut 2 Island -> add 1 Adarkar Wastes + 1 Plains) is legal
      const basicSwapRes = validateSwapSelection({
        db,
        pack: handoff.assistantPack,
        cuts: [{ oracleId: "o-island", name: "Island", quantity: 2 }],
        adds: [
          { oracleId: "o-adarkar", name: "Adarkar Wastes", quantity: 1 },
          { oracleId: "o-plains", name: "Plains", quantity: 1 },
        ],
        keepOracleIds: new Set(["o-zethi"]),
        banOracleIds: new Set(),
        budget: {
          currency: "USD",
          mode: "total-added-usd",
          maxTotalAddedUsd: 5,
          strictUnknownPrice: true,
        },
        bracketPolicyVersion: DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
      });
      expect(basicSwapRes.validation.valid).toBe(true);
      expect(basicSwapRes.delta.totalAddedUsdKnown).toBeCloseTo(1.9, 2);

      // Pure deck apply mutation preserves commanders & maybeboard and updates mainboard quantities cleanly
      const map = {
        "island": { oracle_id: "o-island", name: "Island" },
        "plains": { oracle_id: "o-plains", name: "Plains" },
        "zethi, arcane blademaster": { oracle_id: "o-zethi", name: "Zethi, Arcane Blademaster" },
      } as unknown as Parameters<typeof applySwapOperationsToDeck>[0]["map"];
      const { nextDeck } = applySwapOperationsToDeck({
        deck: {
          id: "d1",
          name: "Test",
          createdAt: "2026-12-01T00:00:00.000Z",
          updatedAt: "2026-12-01T00:00:00.000Z",
          commanders: [{ name: "Zethi, Arcane Blademaster", quantity: 1 }],
          mainboard: [
            { name: "Island", quantity: 48 },
            { name: "Plains", quantity: 47 },
          ],
          sideboard: [],
          maybeboard: [{ name: "Ponder", quantity: 1 }],
          source: "manual",
        },
        map,
        cuts: [{ oracleId: "o-island", name: "Island", quantity: 2 }],
        adds: [
          { oracleId: "o-adarkar", name: "Adarkar Wastes", quantity: 1 },
          { oracleId: "o-plains", name: "Plains", quantity: 1 },
        ],
      });
      expect(nextDeck.commanders).toHaveLength(1);
      expect(nextDeck.maybeboard).toHaveLength(1);
      expect(nextDeck.mainboard.find((e) => e.name === "Island")?.quantity).toBe(46);
      expect(nextDeck.mainboard.find((e) => e.name === "Plains")?.quantity).toBe(48);
      expect(nextDeck.mainboard.find((e) => e.name === "Adarkar Wastes")?.quantity).toBe(1);

      // Soft stale-baseline continuation: allowStaleAnalysis=true validates against current live deck
      // while rejecting already-cut cards and excluding already-added singletons.
      const liveCountsAfterSwap = {
        commanders: new Map([["o-zethi", 1]]),
        mainboard: new Map([
          ["o-sol-ring", 1],
          ["o-combo-piece", 1],
          ["o-adarkar", 1],
          ["o-island", 48],
          ["o-plains", 48],
        ]),
      };
      // o-brick was already removed in live deck -> cutting it again must fail CUT_EXCEEDS_STOCK
      const cutAlreadyRemoved = validateSwapSelection({
        db,
        pack: handoff.assistantPack,
        cuts: [{ oracleId: "o-brick", name: "Overcosted Golem", quantity: 1 }],
        adds: [{ oracleId: "o-arcane-signet", name: "Arcane Signet", quantity: 1 }],
        keepOracleIds: new Set(["o-zethi"]),
        banOracleIds: new Set(),
        bracketPolicyVersion: DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
        liveDeckCounts: liveCountsAfterSwap,
      });
      expect(cutAlreadyRemoved.validation.valid).toBe(false);
      expect(cutAlreadyRemoved.validation.errors.some((e) => e.code === "CUT_EXCEEDS_STOCK")).toBe(true);

      // o-adarkar was already added in live deck -> adding another copy must fail SINGLETON_VIOLATION
      const addDuplicateSingleton = validateSwapSelection({
        db,
        pack: handoff.assistantPack,
        cuts: [{ oracleId: "o-island", name: "Island", quantity: 1 }],
        adds: [{ oracleId: "o-adarkar", name: "Adarkar Wastes", quantity: 1 }],
        keepOracleIds: new Set(["o-zethi"]),
        banOracleIds: new Set(),
        bracketPolicyVersion: DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
        liveDeckCounts: liveCountsAfterSwap,
      });
      expect(addDuplicateSingleton.validation.valid).toBe(false);
      expect(
        addDuplicateSingleton.validation.errors.some((e) => e.code === "SINGLETON_VIOLATION"),
      ).toBe(true);

      // Cutting a card still in live deck and adding a new legal card succeeds on stale baseline
      const validStaleSwap = validateSwapSelection({
        db,
        pack: handoff.assistantPack,
        cuts: [{ oracleId: "o-island", name: "Island", quantity: 1 }],
        adds: [{ oracleId: "o-arcane-signet", name: "Arcane Signet", quantity: 1 }],
        keepOracleIds: new Set(["o-zethi"]),
        banOracleIds: new Set(),
        bracketPolicyVersion: DEFAULT_ANALYSIS_BRACKET_POLICY_VERSION,
        liveDeckCounts: liveCountsAfterSwap,
      });
      expect(validStaleSwap.validation.valid).toBe(true);
    } finally {
      db.close();
    }
  });
});
