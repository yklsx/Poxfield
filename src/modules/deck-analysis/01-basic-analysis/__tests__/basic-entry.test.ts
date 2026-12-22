import { expect, it, vi } from "vitest";
import type { ResolvedDeckCard, ResolvedDeckDraft } from "@/lib/workflow/contracts";
import { validateCommanderDeck } from "@/lib/workflow/nodes/i03-deck-validate";
import { buildResolvedDeckSnapshot } from "@/lib/workflow/nodes/i04-snapshot-build";
import { extractCardFacts } from "@/lib/workflow/nodes/d10-card-facts";
import { analyzeSnapshotMana } from "@/lib/workflow/nodes/d12-mana-analysis";
import {
  bindFixedCapabilities,
  buildFixedSnapshot,
  buildManaFoundation,
  validateCapabilityBinding,
  validateFixedConstruction,
} from "../foundation-nodes";
import * as foundation from "../foundation-nodes";
import * as contracts from "../contracts";
import {
  projectStaticCharacteristics,
  STATIC_CHARACTERISTICS_POLICY,
} from "../static/static-characteristics";
import { createHash } from "node:crypto";

it("versions general CDA consumption independently of the original fixed consumer", () => {
  expect(foundation.generalCapabilityConsumer.version).toBe("2");
  expect(foundation.generalCapabilityConsumer.supportedProfileSchemas).toContain(
    "RuleAlignedIntrinsicProfile@6",
  );
  expect(foundation.generalCapabilityConsumer.supportedGrammarVersions).toContain(
    "rule-aligned-declarations@4",
  );
  expect(foundation.capabilityConsumer.version).toBe("1");
  expect(foundation.capabilityConsumer.supportedProfileSchemas).not.toContain(
    "RuleAlignedIntrinsicProfile@6",
  );
  expect(foundation.capabilityConsumer.supportedGrammarVersions).not.toContain(
    "rule-aligned-declarations@4",
  );
});

const date = "2026-08-18T00:00:00.000Z";
const cardData = "local-cards@1";
const policy = {
  version: "fixture-policy",
  format: "commander" as const,
  effectiveFrom: date,
  effectiveThrough: null,
  deckSize: 100,
  maximumCommanders: 2,
  bannedOracleIds: [],
};
const card = (overrides: Partial<ResolvedDeckCard>): ResolvedDeckCard => ({
  oracleId: "spell",
  name: "Fixture Spell",
  quantity: 1,
  typeLine: "Enchantment",
  manaCost: "{1}{G}",
  manaValue: 2,
  colors: ["G"],
  colorIdentity: ["G"],
  oracleText: null,
  producedMana: [],
  layout: "normal",
  keywords: [],
  faceData: [],
  power: null,
  toughness: null,
  loyalty: null,
  legalities: { commander: "legal" },
  ...overrides,
});
const fixture: ResolvedDeckDraft = {
  name: "Basic Analysis Fixture",
  commanders: [
    card({
      oracleId: "commander",
      name: "Fixture Commander",
      typeLine: "Legendary Creature — Elf",
      colorIdentity: ["G", "W"],
    }),
  ],
  mainboard: [
    card({
      oracleId: "forest",
      name: "Forest",
      quantity: 97,
      typeLine: "Basic Land — Forest",
      manaCost: null,
      manaValue: 0,
      colors: [],
      producedMana: ["G"],
    }),
    card({
      oracleId: "vista",
      name: "Canopy Vista",
      typeLine: "Land — Forest Plains",
      manaCost: null,
      manaValue: 0,
      colors: [],
      colorIdentity: ["G", "W"],
      producedMana: ["G", "W"],
    }),
    card({}),
  ],
  unresolvedCardNames: [],
  ambiguousCardNames: [],
  source: { kind: "text", reference: "fixture" },
};
const snapshotInput = {
  draft: fixture,
  validation: validateCommanderDeck(fixture, policy, date),
  createdAt: date,
  dataVersions: { cardData, commanderPolicy: policy.version },
};
const snapshot = buildResolvedDeckSnapshot(snapshotInput);
const cardFacts = extractCardFacts(snapshot, "card-facts-v1");

it.each([
  { subject: "This land", reminder: "" },
  { subject: "Derived CDA", reminder: "" },
  { subject: "This land", reminder: " (Nonbasic land types include Gate.)" },
  { subject: "Derived CDA", reminder: " (Nonbasic land types include Gate.)" },
])("includes $subject intrinsic types with reminder '$reminder'", ({ subject, reminder }) => {
  const changed: ResolvedDeckDraft = {
    ...fixture,
    mainboard: [
      ...fixture.mainboard.map((card) =>
        card.oracleId === "forest" ? { ...card, quantity: 96 } : card,
      ),
      card({
        oracleId: "derived-cda",
        name: "Derived CDA",
        typeLine: "Land",
        manaCost: null,
        manaValue: 0,
        colors: [],
        oracleText: `${subject} is every nonbasic land type.${reminder}`,
      }),
    ],
  };
  const facts = extractCardFacts(
    buildResolvedDeckSnapshot({
      ...snapshotInput,
      draft: changed,
      validation: validateCommanderDeck(changed, policy, date),
    }),
    "card-facts-v1",
  );
  const capabilities = [
    {
      oracleId: "derived-cda",
      sourceId: "derived",
      profileHash: "a".repeat(64),
      abilities: [{ key: "a0", pointer: "/abilities/0", definitionId: "derived-definition" }],
      profile: {
        abilities: [
          {
            abilityKey: "a0",
            kind: "static",
            origin: { faceIndex: 0, lineIndexes: [0] },
            functionScope: { kind: "rule-defined", ruleNumber: "113.6a" },
            ruleNumbers: ["113.6a", "205.3i"],
            conditions: [],
            instructions: [{ operation: "grant-land-types" }],
          },
        ],
      },
    },
  ];
  const dependencies = {
    derived: { rulesSha256: STATIC_CHARACTERISTICS_POLICY.rule.sourceSha256 },
  };
  const projection = projectStaticCharacteristics(facts, capabilities, dependencies);
  const row = projection.cards.find((card) => card.oracleId === "derived-cda")!;
  expect(row.subtypes).toContain("Gate");
  expect(row.subtypes).not.toContain("Forest");
  expect(row.proofs[0]).toMatchObject({
    definitionId: "derived-definition",
    sourceLocator: "face[0].oracleText#line:1",
  });
  expect(facts.find((card) => card.oracleId === "derived-cda")!.faces[0].subtypes).toEqual([]);
  expect(() => projectStaticCharacteristics(facts, [], dependencies)).toThrow(/evidence/i);
  expect(() =>
    projectStaticCharacteristics(facts, capabilities, { derived: { rulesSha256: "b".repeat(64) } }),
  ).toThrow(/rule/i);
});

const submittedText = "Commander\n1 Fixture Commander\n";
const sourceHash = createHash("sha256").update(submittedText).digest("hex");
const authorization = {
  schemaVersion: "DevelopmentCaseOwnerDecision@1",
  caseId: "another-deck",
  source: { path: "deck.txt", sha256: sourceHash },
  intakeSnapshotHash: snapshot.contentHash,
  cardDatabase: { path: "data/cards.sqlite", sha256: "a".repeat(64), version: cardData },
  authorizer: "project-owner",
  ownerStatement: "Keep this card for this development test.",
  decision: "retain-card-with-explicit-development-exception",
  exception: {
    nodeId: "I-03",
    oracleId: "spell",
    name: "Fixture Spell",
    zone: "main",
    quantity: 1,
    reason: "unreleased-card",
    observedCommanderLegality: "not_legal",
    releasedAt: "2026-11-13",
    sourceEvidence: "genesis-source-check.json",
    consumptionMode: "development-fixture-only",
  },
  recordedAt: date,
  runtimeIntegration: "pending-versioned-case-contract",
};
const caseContext = {
  caseId: "another-deck",
  source: authorization.source,
  cardDatabase: authorization.cardDatabase,
  expectedSnapshotHash: snapshot.contentHash,
  ownerDecision: {
    file: { path: "owner-decision.json", sha256: "b".repeat(64) },
    decision: authorization,
  },
};
const developmentInput = {
  resolvedDraft: {
    ...fixture,
    mainboard: fixture.mainboard.map((card) =>
      card.oracleId === "spell" ? { ...card, legalities: { commander: "not_legal" } } : card,
    ),
  },
  commanderPolicy: policy,
  evaluatedAt: date,
  cardDataVersion: cardData,
  sourceInput: { kind: "text", name: fixture.name, text: submittedText, reference: "deck.txt" },
  caseContext,
};

it("allows only the owner's exact development exception and preserves the observed legality", () => {
  const output = foundation.validateDevelopmentConstruction(developmentInput);
  expect(output.validation.validForAnalysis).toBe(true);
  expect(output.constructionEvidence.schemaVersion).toBe("ConstructionEvidence@2");
  expect(
    output.constructionEvidence.commanderLegalities.find((card) => card.oracleId === "spell"),
  ).toMatchObject({
    status: "not_legal",
    disposition: "owner-authorized-development-exception",
  });
  expect(output.constructionEvidence.developmentExceptions).toEqual([
    expect.objectContaining({
      oracleId: "spell",
      decision: caseContext.ownerDecision.file,
    }),
  ]);
  expect(developmentInput.resolvedDraft.mainboard.at(-1)?.legalities.commander).toBe("not_legal");
});

it.each([
  { ownerDecision: null },
  { caseId: "foreign-case" },
  { source: { ...caseContext.source, sha256: "c".repeat(64) } },
  { expectedSnapshotHash: "c".repeat(64) },
  { cardDatabase: { ...caseContext.cardDatabase, sha256: "c".repeat(64) } },
])("rejects an absent or foreign authorization %#", (change) => {
  expect(() =>
    foundation.validateDevelopmentConstruction({
      ...developmentInput,
      caseContext: { ...caseContext, ...change },
    }),
  ).toThrow();
});

it.each(["banned", "restricted", "missing"])(
  "does not extend an unreleased-card exception to %s",
  (status) => {
    expect(() =>
      foundation.validateDevelopmentConstruction({
        ...developmentInput,
        resolvedDraft: {
          ...developmentInput.resolvedDraft,
          mainboard: [
            ...developmentInput.resolvedDraft.mainboard.slice(0, -1),
            card({ legalities: { commander: status } }),
          ],
        },
      }),
    ).toThrow();
  },
);

it("accepts a generic case selection with two commanders and a deck-specific Oracle count", () => {
  const file = { path: "selected.json", sha256: "a".repeat(64) };
  expect(
    contracts.generalCaseSelectionSchema.parse({
      schemaVersion: "BasicAnalysisCaseSelection@2",
      caseId: "another-deck",
      name: "Another deck",
      deck: file,
      expectedSnapshotHash: snapshot.contentHash,
      cardDatabase: file,
      semanticManifest: file,
      bracketPolicy: file,
      commanderPolicy: policy,
      evaluatedAt: date,
      snapshotCreatedAt: date,
      expected: { commanders: 2, mainboard: 98, total: 100, uniqueOracles: 99 },
    }).expected.uniqueOracles,
  ).toBe(99);
});

it("preserves the legacy construction result and adds local legality evidence for each Oracle and zone", () => {
  const result = validateFixedConstruction(fixture, policy, date, cardData);
  expect(result.validation).toEqual(snapshotInput.validation);
  expect(result.constructionEvidence).toMatchObject({
    cardDataVersion: cardData,
    structuralPolicyVersion: policy.version,
  });
  expect(result.constructionEvidence.commanderLegalities).toContainEqual({
    oracleId: "forest",
    name: "Forest",
    zone: "main",
    quantity: 97,
    status: "legal",
    locator: "legalities.commander",
  });
});

it("reports an explicit illegality together with the existing structural errors", () => {
  const draft = { ...fixture, mainboard: [card({ legalities: { commander: "banned" } })] };
  expect(() => validateFixedConstruction(draft, policy, date, cardData)).toThrow(
    expect.objectContaining({
      issue: expect.objectContaining({
        code: "DECK_INVALID",
        details: {
          errors: expect.arrayContaining([
            expect.objectContaining({
              code: "CARD_NOT_COMMANDER_LEGAL",
              cardOracleId: "spell",
              details: { cardDataVersion: cardData, status: "banned" },
            }),
            expect.objectContaining({ code: "DECK_SIZE_MISMATCH" }),
          ]),
        },
      }),
    }),
  );
});

it("treats an absent Commander legality as missing input evidence", () => {
  const draft = { ...fixture, commanders: [card({ ...fixture.commanders[0], legalities: {} })] };
  expect(() => validateFixedConstruction(draft, policy, date, cardData)).toThrow(
    expect.objectContaining({
      issue: expect.objectContaining({
        code: "COMMANDER_LEGALITY_DATA_INVALID",
        path: "commanders[0].legalities.commander",
      }),
    }),
  );
});

it("allows only the predeclared canonical snapshot", () => {
  expect(buildFixedSnapshot(snapshotInput, snapshot.contentHash)).toEqual(snapshot);
  expect(() => buildFixedSnapshot(snapshotInput, "a".repeat(64))).toThrow(
    expect.objectContaining({
      issue: expect.objectContaining({ code: "FIXED_SNAPSHOT_MISMATCH", nodeId: "I-04" }),
    }),
  );
});

it("binds the unchanged land-only probabilities to Oracle and zone and uses mainboard land counts", () => {
  const legacy = analyzeSnapshotMana(snapshot, { version: "mana-policy-v1", model: "land-only" });
  const mana = buildManaFoundation(snapshot, legacy);
  expect(mana.quantities).toEqual({
    commanders: 1,
    mainboard: 99,
    total: 100,
    uniqueOracles: 4,
    lands: 98,
    nonlands: 2,
  });
  expect(mana.actualColors).toMatchObject({ G: 2, W: 0, C: 98 });
  expect(mana.colorIdentities).toMatchObject({ G: 100, W: 2 });
  expect(mana.nonlandCurve).toEqual([{ manaValue: 2, quantity: 2 }]);
  expect(mana.castability.map(({ oracleId, zone }) => ({ oracleId, zone }))).toEqual([
    { oracleId: "commander", zone: "command" },
    { oracleId: "spell", zone: "main" },
  ]);
  expect(mana.castability).toMatchObject(legacy.cards);
});

const semanticSelection = {
  path: "manifest.json",
  sha256: "a".repeat(64),
  snapshotId: "b".repeat(64),
  receiptHash: "c".repeat(64),
};
const capabilityInput = {
  snapshot,
  cardFacts,
  cardFactExtractorVersion: "card-facts-v1",
  semanticSelection,
};

it("refuses to bind D-10 facts changed after snapshot creation", () => {
  expect(() =>
    validateCapabilityBinding(
      {
        ...capabilityInput,
        cardFacts: [{ ...cardFacts[0], quantity: 2 }, ...cardFacts.slice(1)],
      },
      {
        schemaVersion: "IntrinsicCapabilitySet@1",
        label: "Agent Fixture",
        executionKind: "codex-agent-fixture",
        semanticSnapshotId: semanticSelection.snapshotId,
        receiptHash: semanticSelection.receiptHash,
        executionProof: false,
        productionPublished: false,
        consumer: { id: "basic-analysis", version: "1" },
        cards: [],
      },
    ),
  ).toThrow(
    expect.objectContaining({
      issue: expect.objectContaining({
        code: "CAPABILITY_BINDING_INVALID",
        message: expect.stringContaining("D-10 facts"),
      }),
    }),
  );
});

it.each(["Required semantic card not fully accepted.", "Required semantic grammar unsupported."])(
  "propagates a strict reader failure without retry or partial data (%s)",
  (message) => {
    const readForConsumer = vi.fn(() => {
      throw new Error(message);
    });
    expect(() =>
      bindFixedCapabilities(capabilityInput, {
        selection: semanticSelection,
        dependenciesBySource: {},
        reader: { readForConsumer },
      }),
    ).toThrow(
      expect.objectContaining({
        issue: expect.objectContaining({ nodeId: "B-01", code: "CAPABILITY_READ_FAILED", message }),
      }),
    );
    expect(readForConsumer).toHaveBeenCalledTimes(1);
  },
);
