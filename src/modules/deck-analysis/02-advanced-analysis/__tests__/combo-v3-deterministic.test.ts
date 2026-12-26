import { describe, expect, it } from "vitest";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { captureComboSourceProcedure } from "@/lib/analysis-v2/combo-source-procedure";
import { freezeComboProcedureSnapshot } from "@/lib/analysis-v2/combo-retrieval-v2";
import {
  COMBO_FEATURE_SCORE_POLICY_VERSION,
  FULL_COMBO_FEATURE_CATALOG_V1,
  scoreComboFeaturesV1,
  validateComboFeatureScoreCatalogIntegrity,
} from "../combos/combo-feature-scoring";
import {
  SPELLBOOK_METADATA_CAPTURE_CONTRACT,
  createSpellbookV2HttpSource,
  extractSpellbookVariantMetadataRecord,
  freezeSpellbookVariantMetadataSnapshot,
  validateSpellbookMetadataSnapshotIntegrity,
} from "../combos/spellbook-metadata-v2";
import { evaluateCombosDeterministicallyV3, retrieveComboCandidatesV3 } from "../combos/combo-v2";
import {
  buildOnlineReviewCatalogV2,
  validateOnlineReviewV2,
  buildA31ReviewRequestPacket,
  bindA31ReviewDraftToPackageV2,
} from "../../03-review-and-evaluation/audit/review-audit";
import { buildFinalLedgerV2 } from "../../03-review-and-evaluation/audit/final-ledger-v2";
import {
  analyzeJointFeasibility,
  discoverHelperComboPayoffs,
} from "../../03-review-and-evaluation/feasibility/joint-feasibility";
import { computeContributionAttribution } from "../../03-review-and-evaluation/evaluation/feature-aggregate-v2";
import { assessBracketV2 } from "../../03-review-and-evaluation/evaluation/bracket-policy-v2";
import { createDefaultModule3PolicyBundle } from "../../03-review-and-evaluation/policies";
import {
  FORBIDDEN_PUBLIC_SUMMARY_KEYS,
  assertPlayerSafeProjection,
} from "../../03-review-and-evaluation/handoff";
import { assertMarkdownPrivacySafe } from "../../04-report/workflow-v2";
import type { RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../01-basic-analysis/basic-v2";
import type { AdvancedAnalysisHandoffV4 } from "../workflow-v2";
import type { CardFactProfile, ResolvedDeckSnapshot } from "@/lib/workflow/contracts";
import type {
  FinalLedgerV2,
  JointFeasibilityReport,
} from "../../03-review-and-evaluation/contracts";

const FAKE_SHA = "a".repeat(64);
const FAKE_SHA_B = "b".repeat(64);

function makeCardFact(params: {
  oracleId: string;
  name: string;
  manaCost?: string | null;
  manaValue: number;
  typeLine: string;
  oracleText: string;
  zone?: "command" | "main";
  quantity?: number;
  keywords?: string[];
}): CardFactProfile {
  const cardTypes = params.typeLine.split("—")[0].trim().split(/\s+/).filter(Boolean);
  const subtypes = params.typeLine.includes("—")
    ? params.typeLine.split("—")[1].trim().split(/\s+/).filter(Boolean)
    : [];
  return {
    oracleId: params.oracleId,
    name: params.name,
    zone: params.zone ?? "main",
    quantity: params.quantity ?? 1,
    manaValue: params.manaValue,
    colorIdentity: ["W", "U", "B"],
    layout: "normal",
    keywords: params.keywords ?? [],
    faces: [
      {
        faceIndex: 0,
        name: params.name,
        manaCost: params.manaCost ?? (params.manaValue > 0 ? `{${params.manaValue}}` : null),
        typeLine: params.typeLine,
        supertypes: params.typeLine.includes("Legendary") ? ["Legendary"] : [],
        cardTypes,
        subtypes,
        oracleText: params.oracleText,
        colors: ["W", "U", "B"],
        power: cardTypes.includes("Creature") ? "2" : null,
        toughness: cardTypes.includes("Creature") ? "2" : null,
        loyalty: null,
        abilityLines: [],
      },
    ],
  } as unknown as CardFactProfile;
}

function makeMinimalDeckFixture(extraCards: CardFactProfile[] = []): {
  snapshot: ResolvedDeckSnapshot;
  basic: BasicAnalysisHandoffV7;
} {
  const commander = makeCardFact({
    oracleId: "ora-sefris",
    name: "Sefris of the Hidden Ways",
    manaCost: "{W}{U}{B}",
    manaValue: 3,
    typeLine: "Legendary Creature — Human Wizard",
    oracleText:
      "Whenever one or more creature cards are put into your graveyard from anywhere, venture into the dungeon. This ability triggers only once each turn.\nCreate Undead — Whenever you complete a dungeon, return target creature card from your graveyard to the battlefield.",
    zone: "command",
  });
  const felidar = makeCardFact({
    oracleId: "ora-felidar",
    name: "Felidar Guardian",
    manaCost: "{3}{W}",
    manaValue: 4,
    typeLine: "Creature — Cat Beast",
    oracleText:
      "When Felidar Guardian enters, you may exile another target permanent you control, then return that card to the battlefield under its owner's control.",
  });
  const clone = makeCardFact({
    oracleId: "ora-clone",
    name: "Clone",
    manaCost: "{3}{U}",
    manaValue: 4,
    typeLine: "Creature — Shapeshifter",
    oracleText: "You may have Clone enter as a copy of any creature on the battlefield.",
  });
  const preston = makeCardFact({
    oracleId: "ora-preston",
    name: "Preston, the Vanisher",
    manaCost: "{3}{W}",
    manaValue: 4,
    typeLine: "Legendary Creature — Rabbit Wizard",
    oracleText:
      "Whenever a nontoken creature you control enters, if it wasn't cast, create a token that's a copy of it, except it's a 0/1 white Illusion.",
  });
  const karmic = makeCardFact({
    oracleId: "ora-karmic",
    name: "Karmic Guide",
    manaCost: "{3}{W}{W}",
    manaValue: 5,
    typeLine: "Creature — Angel Spirit",
    oracleText:
      "Flying, protection from black\nEcho {3}{W}{W}\nWhen Karmic Guide enters, return target creature card from your graveyard to the battlefield.",
  });
  const plains = makeCardFact({
    oracleId: "ora-plains",
    name: "Plains",
    manaCost: null,
    manaValue: 0,
    typeLine: "Basic Land — Plains",
    oracleText: "({T}: Add {W}.)",
    quantity: 36,
  });

  const nonlandExtras = extraCards;
  const fillerNeeded = Math.max(0, 99 - 36 - 4 - nonlandExtras.reduce((s, c) => s + c.quantity, 0));
  const filler = makeCardFact({
    oracleId: "ora-filler",
    name: "Filler Creature",
    manaCost: "{2}",
    manaValue: 2,
    typeLine: "Creature — Human",
    oracleText: "",
    quantity: Math.max(1, fillerNeeded),
  });

  const allFacts = [commander, felidar, clone, preston, karmic, ...nonlandExtras, plains, filler];
  const toSnapshotCard = (f: CardFactProfile) => ({
    oracleId: f.oracleId,
    name: f.name,
    quantity: f.quantity,
    zone: f.zone,
    manaCost: f.faces[0]?.manaCost ?? null,
    manaValue: f.manaValue,
    typeLine: f.faces[0]?.typeLine ?? "Creature",
    colors: ["W", "U", "B"],
    colorIdentity: f.colorIdentity,
    producedMana: f.faces[0]?.cardTypes.includes("Land") ? ["W"] : [],
    oracleText: f.faces[0]?.oracleText ?? "",
    keywords: f.keywords,
    power: f.faces[0]?.power ?? "",
    toughness: f.faces[0]?.toughness ?? "",
    loyalty: "",
    legalities: { commander: "legal" },
    layout: f.layout,
    faceData: f.faces.map((fc) => ({
      name: fc.name,
      manaCost: fc.manaCost,
      typeLine: fc.typeLine,
      oracleText: fc.oracleText,
      colors: ["W", "U", "B"],
      power: fc.power,
      toughness: fc.toughness,
      loyalty: fc.loyalty,
    })),
  });

  const snapshotBody = {
    schemaVersion: "ResolvedDeckSnapshot@1" as const,
    snapshotId: "snap-test-combo-v3",
    name: "Sefris Combo V3 Test",
    format: "commander" as const,
    source: { kind: "text" as const, reference: "test-sefris.txt" },
    cardDataVersion: "test-db@1",
    policyVersion: "commander-v2-dev@1",
    commanders: [toSnapshotCard(commander)],
    mainboard: allFacts.filter((f) => f.zone === "main").map(toSnapshotCard),
    dataVersions: { cardData: "test-db@1", commanderPolicy: "commander-v2-dev@1" },
    createdAt: "2026-12-02T00:00:00.000Z",
  };
  const snapshot = {
    ...snapshotBody,
    contentHash: hash(snapshotBody),
  } as unknown as ResolvedDeckSnapshot;

  const basic = {
    schemaVersion: "BasicAnalysisHandoff@7",
    snapshot,
    validation: { validForAnalysis: true, errors: [], warnings: [] },
    cardFacts: allFacts,
    intrinsicCapabilities: {
      schemaVersion: "IntrinsicCapabilities@1",
      cards: allFacts.map((f) => ({
        oracleId: f.oracleId,
        grammarVersion: "19",
        profile: { abilities: [] },
      })),
    },
    capabilityFeatures: {
      expressionsCount: 20,
      unprojectedCount: 0,
      roles: [],
      roleTotals: [],
      fineRoles: [],
      manaProducers: [],
      costReductions: [],
    },
    staticSearchPools: [],
    manaAnalysis: {
      quantities: {
        totalLandSources: 36,
        alwaysTappedLands: 0,
        conditionalTappedLands: 0,
      },
      landDrops: [
        { turn: 1, probability: 0.96 },
        { turn: 2, probability: 0.92 },
        { turn: 3, probability: 0.86 },
        { turn: 4, probability: 0.78 },
      ],
      cards: allFacts
        .filter((f) => !f.faces[0]?.cardTypes.includes("Land"))
        .map((f) => ({
          oracleId: f.oracleId,
          targetTurn: Math.max(1, f.manaValue),
          producerAwareOnCurve: 0.85,
          producerAwareTimeline: [0.2, 0.45, 0.65, 0.8, 0.88, 0.92, 0.95, 0.97, 0.98, 0.99],
          situationalCost: false,
        })),
    },
  } as unknown as BasicAnalysisHandoffV7;

  return { snapshot, basic };
}

describe("ComboFeatureScorePolicy@1 (Headroom Noisy-OR)", () => {
  it("scores canonical win anchors, same-family dedup, helper-only loops, anti-inflation cap, and mandatory draw", () => {
    const win = scoreComboFeaturesV1(["Win the game"]);
    expect(win.score).toBe(4.0);
    expect(win.helperOnly).toBe(false);
    expect(win.outletKinds).toContain("game-end");

    const breachMill = scoreComboFeaturesV1([
      "Near-infinite mill",
      "Near-infinite storm count",
      "Infinite magecraft triggers",
    ]);
    expect(breachMill.score).toBeGreaterThanOrEqual(3.8);
    expect(breachMill.score).toBeLessThan(3.85);
    expect(breachMill.helperOnly).toBe(false);

    // Same-family deduplication: 2 mana features collapse to max (3.00), zero double counting.
    const dupMana = scoreComboFeaturesV1([
      "Infinite colored mana",
      "Infinite red mana",
      "Infinite Treasure tokens",
    ]);
    expect(dupMana.score).toBe(3.0);
    expect(dupMana.breakdown.dedupedFamilyCount).toBe(1);

    // Felidar Guardian + Clone: helper-only ETB + LTB -> 0.253
    const felidarClone = scoreComboFeaturesV1(["Infinite creature ETB", "Infinite creature LTB"]);
    expect(felidarClone.helperOnly).toBe(true);
    expect(felidarClone.score).toBeCloseTo(0.253, 3);
    expect(felidarClone.helperTriggerKinds).toEqual(["creature-etb", "creature-ltb"]);

    // Anti-inflation: 10 distinct helper triggers stay strictly below 0.40
    const tenHelpers = scoreComboFeaturesV1([
      "Infinite storm count",
      "Infinite artifact tokens",
      "Infinite creature ETB",
      "Infinite creature LTB",
      "Infinite death triggers",
      "Infinite creature sacrifice triggers",
      "Infinite magecraft triggers",
      "Infinite landfall triggers",
      "Infinite draw triggers",
      "Infinite blinking",
    ]);
    expect(tenHelpers.helperOnly).toBe(true);
    expect(tenHelpers.score).toBeLessThan(0.42);

    // Mandatory Draw the game overrides everything to 0.00
    const drawGame = scoreComboFeaturesV1(["Infinite creature ETB", "Draw the game"]);
    expect(drawGame.score).toBe(0);
    expect(drawGame.mandatoryDraw).toBe(true);
    expect(drawGame.helperOnly).toBe(true);

    // Unknown feature conservative status fallback
    const unknownHelper = scoreComboFeaturesV1([
      { name: "Infinite custom Foo triggers", status: "H" },
    ]);
    expect(unknownHelper.helperOnly).toBe(true);
    expect(unknownHelper.score).toBe(0.2);
    expect(unknownHelper.unscoredFeatures).toEqual(["Infinite custom Foo triggers"]);
  });

  it("verifies frozen 1,352-feature ComboFeatureScoreCatalog@1 integrity, H-status locks, PU utility tags, and ID fallback", () => {
    const integrity = validateComboFeatureScoreCatalogIntegrity();
    expect(integrity.totalFeatures).toBe(1352);
    expect(integrity.pilotLockedCount).toBe(65);
    expect(integrity.scoredOutcomeCount).toBe(1129);
    expect(integrity.utilityTagCount).toBe(158);
    expect(FULL_COMBO_FEATURE_CATALOG_V1.entries).toHaveLength(1352);

    // Full-catalog Tier 4 win closer
    const turns = scoreComboFeaturesV1(["Infinite turns"]);
    expect(turns.score).toBe(3.95);
    expect(turns.helperOnly).toBe(false);
    expect(turns.outletKinds).toContain("game-end");
    expect(turns.unscoredFeatures).toEqual([]);
    expect(turns.breakdown.matchedFeatures[0]?.source).toBe("full-catalog");

    // H-status real locks rescued from blanket helper treatment
    const cantAttack = scoreComboFeaturesV1([
      { id: 47, name: "Opponents can't attack", status: "H" },
    ]);
    expect(cantAttack.helperOnly).toBe(false);
    expect(cantAttack.score).toBeGreaterThanOrEqual(2.0);
    expect(cantAttack.outletKinds).toContain("sustained-restriction");
    expect(cantAttack.unscoredFeatures).toEqual([]);

    const cantCast = scoreComboFeaturesV1([
      { id: 94, name: "Opponents can't cast spells", status: "H" },
    ]);
    expect(cantCast.helperOnly).toBe(false);
    expect(cantCast.score).toBeGreaterThanOrEqual(3.4);
    expect(cantCast.outletKinds).toContain("sustained-restriction");

    // PU utility tag -> 0.00, helperOnly, not mandatoryDraw, not unscored
    const puTag = scoreComboFeaturesV1([{ id: 1743, name: "Free Sacrifice Outlet", status: "PU" }]);
    expect(puTag.score).toBe(0);
    expect(puTag.helperOnly).toBe(true);
    expect(puTag.mandatoryDraw).toBe(false);
    expect(puTag.unscoredFeatures).toEqual([]);

    // Negative outcome -> 0.00, helperOnly, not mandatoryDraw, not unscored
    const oppTokens = scoreComboFeaturesV1(["Infinite creature tokens for opponents"]);
    expect(oppTokens.score).toBe(0);
    expect(oppTokens.helperOnly).toBe(true);
    expect(oppTokens.mandatoryDraw).toBe(false);
    expect(oppTokens.unscoredFeatures).toEqual([]);

    // ID fallback when Spellbook tweaks wording of an existing feature ID (id=42 is "Infinite turns")
    const rewordedById = scoreComboFeaturesV1([
      { id: 42, name: "Infinite extra turns (reworded)", status: "S" },
    ]);
    expect(rewordedById.score).toBe(3.95);
    expect(rewordedById.unscoredFeatures).toEqual([]);
    expect(rewordedById.breakdown.matchedFeatures[0]?.source).toBe("full-catalog");
  });
});

describe("Spellbook V2 metadata capture & deterministic S-23@5.0.0", () => {
  it("extracts bracketTag, manaValueNeeded, feature status, and evaluates S-23 deterministically with zero LLM", () => {
    const { snapshot, basic } = makeMinimalDeckFixture();

    const rawFelidarClone: Record<string, unknown> = {
      id: "497-504",
      bracketTag: "E",
      manaValueNeeded: 0,
      manaNeeded: "",
      easyPrerequisites: "",
      notablePrerequisites: "",
      description: "Have Felidar Guardian and Clone loop ETB/LTB.",
      uses: [
        {
          card: { name: "Felidar Guardian" },
          zoneLocations: ["B"],
          mustBeCommander: false,
          quantity: 1,
        },
        {
          card: { name: "Clone" },
          zoneLocations: ["B"],
          mustBeCommander: false,
          quantity: 1,
        },
      ],
      requires: [],
      produces: [
        {
          feature: { id: 1, name: "Infinite creature ETB", status: "H", uncountable: false },
          quantity: 1,
        },
        {
          feature: { id: 2, name: "Infinite creature LTB", status: "H", uncountable: false },
          quantity: 1,
        },
      ],
    };

    const rawPrestonCombo: Record<string, unknown> = {
      id: "preston-felidar-karmic",
      bracketTag: "P",
      manaValueNeeded: 5,
      manaNeeded: "{3}{W}{W}",
      easyPrerequisites: "Preston on battlefield; Felidar Guardian in graveyard.",
      notablePrerequisites: "",
      description: "Cast Karmic Guide returning Felidar Guardian.",
      uses: [
        {
          card: { name: "Preston, the Vanisher" },
          zoneLocations: ["B"],
          mustBeCommander: false,
          quantity: 1,
        },
        {
          card: { name: "Felidar Guardian" },
          zoneLocations: ["G"],
          mustBeCommander: false,
          quantity: 1,
        },
        {
          card: { name: "Karmic Guide" },
          zoneLocations: ["H"],
          mustBeCommander: false,
          quantity: 1,
        },
      ],
      requires: [],
      produces: [
        {
          feature: {
            id: 10,
            name: "Exile all nonland permanents opponents control",
            status: "S",
            uncountable: false,
          },
          quantity: 1,
        },
        {
          feature: { id: 11, name: "Infinite creature tokens", status: "S", uncountable: false },
          quantity: 1,
        },
      ],
    };

    const rawProcedures = [rawFelidarClone, rawPrestonCombo].map((rec, idx) =>
      captureComboSourceProcedure(rec, {
        apiVersion: "7.3.4",
        apiSchemaSha256: "231273dc43b683e210454fd678d1fc75cedc9e5dfc0859b27dd879596eaea00c",
        responseSha256: FAKE_SHA_B,
        responsePointer: `/results/included/${idx}`,
      }),
    );

    const sbSnapshot = freezeComboProcedureSnapshot({
      sourceSnapshotVersion: "spellbook-procedure-http@1/api-contract-7.3.4",
      sourceDeckSnapshotHash: snapshot.contentHash,
      capturedAt: "2026-12-02T00:00:00.000Z",
      apiSchemaSha256: "231273dc43b683e210454fd678d1fc75cedc9e5dfc0859b27dd879596eaea00c",
      sourceQuery: {
        endpoint: "https://backend.commanderspellbook.com/find-my-combos",
        requestHash: FAKE_SHA,
        responseHash: FAKE_SHA_B,
      },
      license: {
        kind: "public-api-terms",
        artifactPath: "config/external-data/COMMANDER_SPELLBOOK_API.md",
        attribution: "Combo data provided by Commander Spellbook.",
        redistribution: "prohibited",
      },
      procedures: rawProcedures,
    });

    const metadata = freezeSpellbookVariantMetadataSnapshot({
      sourceDeckSnapshotHash: snapshot.contentHash,
      sourceResponseHash: FAKE_SHA_B,
      capturedAt: "2026-12-02T00:00:00.000Z",
      records: [
        extractSpellbookVariantMetadataRecord(rawFelidarClone),
        extractSpellbookVariantMetadataRecord(rawPrestonCombo),
      ],
    });
    expect(
      validateSpellbookMetadataSnapshotIntegrity(metadata, snapshot.contentHash).recordsBySourceId[
        "497-504"
      ].bracketTag,
    ).toBe("E");

    const retrieval = retrieveComboCandidatesV3(snapshot, basic.cardFacts, sbSnapshot);
    expect(retrieval.candidates).toHaveLength(2);

    const knownCombos = evaluateCombosDeterministicallyV3(retrieval, metadata);
    expect(knownCombos.evaluationMode).toBe("deterministic-spellbook-v1");
    expect(knownCombos.scoringPolicyVersion).toBe(COMBO_FEATURE_SCORE_POLICY_VERSION);

    const felidarAssess = knownCombos.assessments.find(
      (a) =>
        retrieval.candidates.find((c) => c.candidateId === a.candidateId)?.sourceRecordId ===
        "497-504",
    )!;
    expect(felidarAssess.bracketTag).toBe("E");
    expect(felidarAssess.helperOnly).toBe(true);
    expect(felidarAssess.baseValue).toBeCloseTo(0.253, 3);
    expect(felidarAssess.helperTriggerKinds).toEqual(["creature-etb", "creature-ltb"]);

    const prestonAssess = knownCombos.assessments.find(
      (a) =>
        retrieval.candidates.find((c) => c.candidateId === a.candidateId)?.sourceRecordId ===
        "preston-felidar-karmic",
    )!;
    expect(prestonAssess.bracketTag).toBe("P");
    expect(prestonAssess.helperOnly).toBe(false);
    expect(prestonAssess.baseValue!).toBeGreaterThan(3.25);
    expect(prestonAssess.baseValue!).toBeLessThan(3.6);
  });
});

describe("Module 3: Slim A-31, D-14 deployment cost & helper payoff discovery, R-40, R-42 S2, and Privacy", () => {
  it("discovers Radiant Solar as win-payoff for Felidar + Clone while excluding once-per-turn Sefris", () => {
    const radiantSolar = makeCardFact({
      oracleId: "ora-radiant-solar",
      name: "Radiant Solar",
      manaCost: "{5}{W}",
      manaValue: 6,
      typeLine: "Creature — Angel",
      oracleText:
        "Flying\nWhenever Radiant Solar or another creature enters, venture into the dungeon.\nPlainscycling {2}",
    });
    const { basic } = makeMinimalDeckFixture([radiantSolar]);

    const discovered = discoverHelperComboPayoffs(
      basic,
      ["creature-etb", "creature-ltb"],
      new Set(["ora-felidar", "ora-clone"]),
    );
    expect(discovered.tier).toBe("win-payoff");
    expect(discovered.payoffOracleIds).toEqual(["ora-radiant-solar"]);
    // Sefris has "triggers only once each turn" and triggers on GY, not ETB -> strictly excluded
    expect(discovered.allMatchedOracleIds).not.toContain("ora-sefris");
  });

  it("omits combo items from slim A-31, computes fullDeploymentMana > manaNeeded for Preston, discovers payoff slot, and applies S2 Bracket policy", () => {
    const radiantSolar = makeCardFact({
      oracleId: "ora-radiant-solar",
      name: "Radiant Solar",
      manaCost: "{5}{W}",
      manaValue: 6,
      typeLine: "Creature — Angel",
      oracleText:
        "Flying\nWhenever Radiant Solar or another creature enters, venture into the dungeon.",
    });
    const { snapshot, basic } = makeMinimalDeckFixture([radiantSolar]);

    const rawFelidarClone: Record<string, unknown> = {
      id: "497-504",
      bracketTag: "E",
      manaValueNeeded: 0,
      manaNeeded: "",
      easyPrerequisites: "",
      notablePrerequisites: "",
      description: "Have Felidar Guardian and Clone loop ETB/LTB.",
      uses: [
        {
          card: { name: "Felidar Guardian" },
          zoneLocations: ["B"],
          mustBeCommander: false,
          quantity: 1,
        },
        { card: { name: "Clone" }, zoneLocations: ["B"], mustBeCommander: false, quantity: 1 },
      ],
      requires: [],
      produces: [
        {
          feature: { id: 1, name: "Infinite creature ETB", status: "H", uncountable: false },
          quantity: 1,
        },
        {
          feature: { id: 2, name: "Infinite creature LTB", status: "H", uncountable: false },
          quantity: 1,
        },
      ],
    };
    const rawPrestonCombo: Record<string, unknown> = {
      id: "preston-felidar-karmic",
      bracketTag: "P",
      manaValueNeeded: 5,
      manaNeeded: "{3}{W}{W}",
      easyPrerequisites: "Preston on battlefield; Felidar Guardian in graveyard.",
      notablePrerequisites: "",
      description: "Cast Karmic Guide returning Felidar Guardian.",
      uses: [
        {
          card: { name: "Preston, the Vanisher" },
          zoneLocations: ["B"],
          mustBeCommander: false,
          quantity: 1,
        },
        {
          card: { name: "Felidar Guardian" },
          zoneLocations: ["G"],
          mustBeCommander: false,
          quantity: 1,
        },
        {
          card: { name: "Karmic Guide" },
          zoneLocations: ["H"],
          mustBeCommander: false,
          quantity: 1,
        },
      ],
      requires: [],
      produces: [
        {
          feature: {
            id: 10,
            name: "Exile all nonland permanents opponents control",
            status: "S",
            uncountable: false,
          },
          quantity: 1,
        },
        {
          feature: { id: 11, name: "Infinite creature tokens", status: "S", uncountable: false },
          quantity: 1,
        },
      ],
    };

    const sbSnapshot = freezeComboProcedureSnapshot({
      sourceSnapshotVersion: "spellbook-procedure-http@1/api-contract-7.3.4",
      sourceDeckSnapshotHash: snapshot.contentHash,
      capturedAt: "2026-12-02T00:00:00.000Z",
      apiSchemaSha256: "231273dc43b683e210454fd678d1fc75cedc9e5dfc0859b27dd879596eaea00c",
      sourceQuery: {
        endpoint: "https://backend.commanderspellbook.com/find-my-combos",
        requestHash: FAKE_SHA,
        responseHash: FAKE_SHA_B,
      },
      license: {
        kind: "public-api-terms",
        artifactPath: "config/external-data/COMMANDER_SPELLBOOK_API.md",
        attribution: "Combo data provided by Commander Spellbook.",
        redistribution: "prohibited",
      },
      procedures: [rawFelidarClone, rawPrestonCombo].map((rec, idx) =>
        captureComboSourceProcedure(rec, {
          apiVersion: "7.3.4",
          apiSchemaSha256: "231273dc43b683e210454fd678d1fc75cedc9e5dfc0859b27dd879596eaea00c",
          responseSha256: FAKE_SHA_B,
          responsePointer: `/results/included/${idx}`,
        }),
      ),
    });
    const metadata = freezeSpellbookVariantMetadataSnapshot({
      sourceDeckSnapshotHash: snapshot.contentHash,
      sourceResponseHash: FAKE_SHA_B,
      capturedAt: "2026-12-02T00:00:00.000Z",
      records: [
        extractSpellbookVariantMetadataRecord(rawFelidarClone),
        extractSpellbookVariantMetadataRecord(rawPrestonCombo),
      ],
    });
    const retrieval = retrieveComboCandidatesV3(snapshot, basic.cardFacts, sbSnapshot);
    const knownCombos = evaluateCombosDeterministicallyV3(retrieval, metadata);

    const advanced = {
      schemaVersion: "AdvancedAnalysisHandoff@5",
      visibility: "internal",
      snapshotHash: snapshot.contentHash,
      basicHandoffHash: hash(basic),
      initialPlan: {
        schemaVersion: "InitialPlanCandidates@2",
        phases: [
          {
            claimId: "p-open",
            phase: "opening",
            description: "Develop mana and graveyard.",
            evidence: [{ oracleId: "ora-sefris", reason: "commander" }],
          },
          {
            claimId: "p-dev",
            phase: "development",
            description: "Venture into dungeons.",
            evidence: [{ oracleId: "ora-sefris", reason: "commander" }],
          },
          {
            claimId: "p-conv",
            phase: "conversion",
            description: "Reanimate value creatures.",
            evidence: [{ oracleId: "ora-karmic", reason: "reanimator" }],
          },
          {
            claimId: "p-close",
            phase: "closing",
            description: "Assemble blink/reanimation loop.",
            evidence: [{ oracleId: "ora-radiant-solar", reason: "payoff" }],
          },
        ],
        paths: [
          {
            claimId: "path-1",
            description: "Blink and reanimation dungeon loop.",
            commanderDependence: "helps",
            requiredZones: ["graveyard"],
            actions: ["reanimate", "blink"],
            interruptions: ["graveyard-hate"],
            recovery: "recast commander",
            evidence: [{ oracleId: "ora-sefris", reason: "engine" }],
          },
        ],
      },
      knownCombos,
      mechanisms: {
        schemaVersion: "MechanismsV2@1",
        nodeVersion: "6.4.0",
        relations: [],
        equivalenceGroups: [],
        chains: [],
        candidateLoops: [],
      },
    } as unknown as AdvancedAnalysisHandoffV4;

    // 1. Slim A-31 catalog omits combo-candidate and combo-overlap items
    const catalog = buildOnlineReviewCatalogV2(basic, advanced);
    expect(catalog.items.some((i) => i.kind === "combo-candidate")).toBe(false);
    expect(catalog.items.some((i) => i.kind === "combo-overlap")).toBe(false);
    expect(catalog.readOnlyComboSummary?.routes).toHaveLength(2);
    // Ensure zero numeric feature scores leaked into readOnlyComboSummary
    const catalogStr = JSON.stringify(catalog);
    expect(catalogStr).not.toContain("featureScoreBreakdown");
    expect(catalogStr).not.toContain("baseScore");

    // 2. Bind A-31 draft & run A-32 deterministic combo pass-through
    const reqPkt = buildA31ReviewRequestPacket(basic, advanced);
    const pkg = bindA31ReviewDraftToPackageV2(reqPkt, {
      schemaVersion: "A31ReviewDraftPackageV1@1",
      provenance: {
        executionKind: "offline-fixture",
        reviewerId: "test-a31",
        modelLabel: "test-fixture",
        executionProof: false,
        productionPublished: false,
        reviewedAt: "2026-12-02T00:00:00.000Z",
      },
      draft: {
        schemaVersion: "A31ReviewDraftV1@1",
        decisions: catalog.items.map((item) => ({
          itemId: item.itemId,
          verdict: "accepted",
          fulfilledObligations: item.requiredObligations,
          rationale: "Verified against deck cards.",
          evidenceOracleIds: item.participatingOracleIds,
          dependencyBlockers: [],
        })),
        planRevisions: [],
        crossBranchNotes: [],
      },
    });
    const reviewResult = validateOnlineReviewV2(basic, advanced, pkg);
    const ledger = buildFinalLedgerV2(advanced, reviewResult);
    expect(ledger.comboStatuses).toHaveLength(2);
    expect(ledger.comboStatuses.every((c) => c.finalVerdict === "accepted")).toBe(true);

    // 3. D-14 fullDeploymentMana & helper payoff discovery
    const policies = createDefaultModule3PolicyBundle();
    const feasibility = analyzeJointFeasibility(basic, advanced, ledger, policies.feasibility);

    const felidarRouteId = ledger.comboStatuses.find((c) =>
      c.components.includes("ora-clone"),
    )!.routeId!;
    const prestonRouteId = ledger.comboStatuses.find((c) =>
      c.components.includes("ora-preston"),
    )!.routeId!;

    const felidarFeas = feasibility.comboFeasibilities.find((f) => f.targetId === felidarRouteId)!;
    expect(felidarFeas.helperPayoffTier).toBe("win-payoff");
    expect(felidarFeas.helperPayoffOracleIds).toEqual(["ora-radiant-solar"]);
    expect(felidarFeas.slotCount).toBe(3); // 2 core + 1 Radiant Solar payoff slot!
    expect(felidarFeas.outletCategory).toBe("direct-win");

    const prestonFeas = feasibility.comboFeasibilities.find((f) => f.targetId === prestonRouteId)!;
    // Preston(B, 4) + Felidar(G, +1 setup) + Karmic(H, 5) -> fullDeploymentMana = 10 > manaNeeded(5)
    expect(prestonFeas.fullDeploymentMana).toBe(10);
    expect(prestonFeas.manaThreshold).toBe(5);

    // 4. R-40 attribution consumes continuous scores + escort multiplier
    const attrLowProt = computeContributionAttribution(
      advanced,
      ledger,
      feasibility,
      policies.attribution,
      0.1,
    );
    const attrHighProt = computeContributionAttribution(
      advanced,
      ledger,
      feasibility,
      policies.attribution,
      0.9,
    );
    const prestonAttrLow = attrLowProt.activeComboRoutes.find((r) => r.routeId === prestonRouteId)!;
    const prestonAttrHigh = attrHighProt.activeComboRoutes.find(
      (r) => r.routeId === prestonRouteId,
    )!;
    expect(prestonAttrHigh.rawValue).toBeGreaterThan(prestonAttrLow.rawValue);

    // 5. R-42 S2 Bracket policy: Felidar+Clone (E, helperOnly) NEVER hits B4; Preston (P, 3-card) -> Floor 3!
    const bracket = assessBracketV2(
      basic,
      ledger,
      feasibility,
      policies.bracket,
      policies.bracketSnapshot,
      null,
      null,
    );
    expect(bracket.floorBracket).toBe(3);
    expect(bracket.activeTwoCardComboCount).toBe(0);
    expect(bracket.hits.some((h) => h.rule === "two-card-combo-early")).toBe(false);
    expect(bracket.hits.some((h) => h.rule === "spellbook-combo-bracket-3")).toBe(true);
  });

  it("enforces S2 rule on Spicy (S) 2-card combos: <= T6 -> Floor 4, > T6 -> Floor 3", () => {
    const { basic } = makeMinimalDeckFixture();
    const policies = createDefaultModule3PolicyBundle();

    const makeStub = (
      bracketTag: "R" | "S" | "P" | "O" | "C" | "E",
      fullDeploymentTurn: number,
    ) => {
      const ledger = {
        comboStatuses: [
          {
            candidateId: "cand-1",
            routeId: "route-1",
            priorVerdict: "supported",
            finalVerdict: "accepted",
            gapSeverity: "none",
            baseValue: 3.8,
            conditionalBaseValue: 3.8,
            components: ["ora-felidar", "ora-clone"],
            bracketTag,
            helperOnly: false,
            mandatoryDraw: false,
            evaluationMode: "deterministic-spellbook-v1",
          },
        ],
      } as unknown as FinalLedgerV2;

      const feasibility = {
        planSpeedTier: "midrange",
        comboFeasibilities: [
          {
            targetId: "route-1",
            targetKind: "combo-route",
            status: "feasible",
            slotCount: 2,
            manaThreshold: 4,
            fullDeploymentMana: fullDeploymentTurn <= 6 ? 4 : 10,
            earliestViableTurn: fullDeploymentTurn,
            typicalViableTurn: fullDeploymentTurn + 1,
            manaCapableTurn: fullDeploymentTurn,
            fullDeploymentTurn,
            comboDisposition: "confirmed-active",
            outletCategory: "direct-win",
            prerequisiteBucket: "none",
          },
        ],
      } as unknown as JointFeasibilityReport;

      return assessBracketV2(
        basic,
        ledger,
        feasibility,
        policies.bracket,
        policies.bracketSnapshot,
        null,
        null,
      );
    };

    expect(makeStub("R", 8).floorBracket).toBe(4);
    expect(makeStub("S", 5).floorBracket).toBe(4); // Fast 2-card Spicy <= T6 -> Floor 4
    expect(makeStub("S", 7).floorBracket).toBe(3); // Slow 2-card Spicy > T6 -> Floor 3
    expect(makeStub("P", 5).floorBracket).toBe(3); // Powerful -> Floor 3
    expect(makeStub("O", 5).floorBracket).toBe(1); // Oddball -> no lift
    expect(makeStub("C", 5).floorBracket).toBe(1); // Core -> no lift
    expect(makeStub("E", 4).floorBracket).toBe(1); // Exhibition -> no lift
  });

  it("enforces strict privacy guard on all new internal combo scoring keys and markdown policy identifiers", () => {
    for (const key of [
      "featureScoreBreakdown",
      "baseScore",
      "escortMultiplier",
      "helperPayoffScore",
      "unscoredFeatures",
      "dedupedFamilyCount",
      "matchedFeatures",
    ]) {
      expect(FORBIDDEN_PUBLIC_SUMMARY_KEYS.has(key)).toBe(true);
      expect(() => assertPlayerSafeProjection({ nested: { [key]: 1 } })).toThrow(
        /privacy boundary violation/i,
      );
    }
    expect(() =>
      assertMarkdownPrivacySafe("Scored using ComboFeatureScorePolicy@1 internally."),
    ).toThrow(/Markdown hygiene violation/i);
    expect(() => assertMarkdownPrivacySafe("Catalog ComboFeatureScoreCatalog@1 used.")).toThrow(
      /Markdown hygiene violation/i,
    );
  });

  it("supports bounded same-origin Spellbook pagination, deduplicates included records, and rejects foreign next URLs or page budget overflow", async () => {
    const makeVariant = (id: string, cardA: string, cardB: string) => ({
      id,
      status: "OK",
      uses: [
        { card: { name: cardA, oracleId: "00000000-0000-0000-0000-000000000001" }, zoneLocations: ["B"], quantity: 1 },
        { card: { name: cardB, oracleId: "00000000-0000-0000-0000-000000000002" }, zoneLocations: ["B"], quantity: 1 },
      ],
      requires: [],
      produces: [{ feature: { id: 1, name: "Infinite mana", status: "S", uncountable: false }, quantity: 1 }],
      description: "Combine A and B.",
      bracketTag: "S",
      manaValueNeeded: 4,
    });
    const makePage = (next: string | null, previous: string | null, included: unknown[]) =>
      new Response(
        JSON.stringify({
          count: 600,
          next,
          previous,
          results: {
            identity: "G",
            included,
            includedByChangingCommanders: [],
            almostIncluded: [],
            almostIncludedByAddingColors: [],
            almostIncludedByChangingCommanders: [],
            almostIncludedByAddingColorsAndChangingCommanders: [],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );

    const deckIdentity = {
      schemaVersion: "D13DeckIdentityInput@1" as const,
      snapshotHash: FAKE_SHA,
      cards: [
        { oracleId: "00000000-0000-0000-0000-000000000001", name: "Card A", quantity: 1, zone: "command" as const },
        { oracleId: "00000000-0000-0000-0000-000000000002", name: "Card B", quantity: 1, zone: "main" as const },
      ],
    };

    const nextUrl = `${SPELLBOOK_METADATA_CAPTURE_CONTRACT.endpoint}?limit=512&count=true&offset=512`;
    let calls = 0;
    const client = createSpellbookV2HttpSource({
      apiContractVersion: SPELLBOOK_METADATA_CAPTURE_CONTRACT.apiContractVersion,
      apiSchemaSha256: SPELLBOOK_METADATA_CAPTURE_CONTRACT.apiSchemaSha256,
      userAgent: "pox-test/1.0",
      timeoutMs: 5000,
      maximumResponseBytes: 1_000_000,
      maximumIncludedRecords: 512,
      maximumPages: 4,
      fetch: async () => {
        calls += 1;
        if (calls === 1) return makePage(nextUrl, null, [makeVariant("v-1", "Card A", "Card B")]);
        return makePage(null, SPELLBOOK_METADATA_CAPTURE_CONTRACT.endpoint, [
          makeVariant("v-1", "Card A", "Card B"),
          makeVariant("v-2", "Card A", "Card B"),
        ]);
      },
    });
    const captured = await client.capture(deckIdentity);
    expect(calls).toBe(2);
    expect(captured.snapshot.procedures.map((p) => p.recordId)).toEqual(["v-1", "v-2"]);
    expect(Object.keys(captured.metadata.recordsBySourceId).sort()).toEqual(["v-1", "v-2"]);

    // Foreign origin next URL must be rejected
    const evilClient = createSpellbookV2HttpSource({
      apiContractVersion: SPELLBOOK_METADATA_CAPTURE_CONTRACT.apiContractVersion,
      apiSchemaSha256: SPELLBOOK_METADATA_CAPTURE_CONTRACT.apiSchemaSha256,
      userAgent: "pox-test/1.0",
      timeoutMs: 5000,
      maximumResponseBytes: 1_000_000,
      maximumIncludedRecords: 512,
      maximumPages: 4,
      fetch: async () => makePage("https://evil.example.com/find-my-combos/?offset=512", null, []),
    });
    await expect(evilClient.capture(deckIdentity)).rejects.toThrow(/leaves the pinned endpoint/i);

    // Exceeding maximumPages must fail fast with SOURCE_PAGINATION_INCOMPLETE
    const overflowClient = createSpellbookV2HttpSource({
      apiContractVersion: SPELLBOOK_METADATA_CAPTURE_CONTRACT.apiContractVersion,
      apiSchemaSha256: SPELLBOOK_METADATA_CAPTURE_CONTRACT.apiSchemaSha256,
      userAgent: "pox-test/1.0",
      timeoutMs: 5000,
      maximumResponseBytes: 1_000_000,
      maximumIncludedRecords: 512,
      maximumPages: 1,
      fetch: async () => makePage(nextUrl, null, [makeVariant("v-1", "Card A", "Card B")]),
    });
    await expect(overflowClient.capture(deckIdentity)).rejects.toThrow(/maximumPages budget/i);
  });
});
