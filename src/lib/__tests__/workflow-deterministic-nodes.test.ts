import { describe, expect, it } from "vitest";
import { extractCardFacts } from "@/lib/workflow/nodes/d10-card-facts";
import { validateCommanderDeck } from "@/lib/workflow/nodes/i03-deck-validate";
import { buildResolvedDeckSnapshot } from "@/lib/workflow/nodes/i04-snapshot-build";

type WorkflowNodesApi = {
  validateCommanderDeck: (...args: never[]) => unknown;
  buildResolvedDeckSnapshot: (...args: never[]) => unknown;
  extractCardFacts: (...args: never[]) => unknown;
};

const api = { validateCommanderDeck, buildResolvedDeckSnapshot, extractCardFacts } as unknown as Partial<WorkflowNodesApi>;

const makeCard = (overrides: Record<string, unknown> = {}) => ({
  oracleId: "oracle-sol-ring",
  name: "Sol Ring",
  quantity: 1,
  manaValue: 1,
  manaCost: "{1}",
  colors: [],
  colorIdentity: [],
  producedMana: ["C"],
  typeLine: "Artifact",
  oracleText: "{T}: Add {C}{C}.",
  keywords: [],
  layout: "normal",
  power: null,
  toughness: null,
  loyalty: null,
  legalities: { commander: "legal" },
  faceData: [],
  ...overrides,
});

const commander = makeCard({
  oracleId: "oracle-commander",
  name: "Test Commander",
  manaValue: 3,
  manaCost: "{1}{U}{U}",
  colors: ["U"],
  colorIdentity: ["U"],
  typeLine: "Legendary Creature — Wizard",
  oracleText: "Flying",
  keywords: ["Flying"],
  power: "2",
  toughness: "3",
});

const wastes = makeCard({
  oracleId: "oracle-wastes",
  name: "Wastes",
  quantity: 98,
  manaValue: 0,
  manaCost: null,
  typeLine: "Basic Land — Wastes",
  oracleText: "{T}: Add {C}.",
});

const policy = {
  version: "commander-2026-08-18",
  format: "commander",
  effectiveFrom: "2026-01-01T00:00:00.000Z",
  effectiveThrough: null,
  deckSize: 100,
  maximumCommanders: 2,
  bannedOracleIds: ["oracle-banned"],
};

const validDraft = {
  name: "Fixture Deck",
  commanders: [commander],
  mainboard: [wastes, makeCard()],
  unresolvedCardNames: [],
  ambiguousCardNames: [],
  source: { kind: "text", reference: "fixture" },
};

describe("I-03 Deck Validate", () => {
  it("accepts a 100-card singleton Commander deck and records its policy version", () => {
    expect(api.validateCommanderDeck).toBeTypeOf("function");
    const result = api.validateCommanderDeck!(
      validDraft as never,
      policy as never,
      "2026-08-18T00:00:00.000Z" as never
    ) as {
      validForAnalysis: boolean;
      errors: unknown[];
      policyVersion: string;
    };

    expect(result).toMatchObject({
      validForAnalysis: true,
      errors: [],
      policyVersion: "commander-2026-08-18",
    });
  });

  it("reports card-located count, singleton, color, ban and commander errors", () => {
    expect(api.validateCommanderDeck).toBeTypeOf("function");
    const invalidDraft = {
      ...validDraft,
      commanders: [
        makeCard({
          oracleId: "oracle-not-commander",
          name: "Ordinary Bear",
          typeLine: "Creature — Bear",
          power: "2",
          toughness: "2",
        }),
      ],
      mainboard: [
        makeCard({ quantity: 2 }),
        makeCard({
          oracleId: "oracle-banned",
          name: "Banned Card",
          colorIdentity: ["R"],
        }),
      ],
    };
    const result = api.validateCommanderDeck!(
      invalidDraft as never,
      policy as never,
      "2026-08-18T00:00:00.000Z" as never
    ) as {
      validForAnalysis: boolean;
      errors: Array<{ code: string; cardOracleId?: string; policyVersion: string }>;
    };

    expect(result.validForAnalysis).toBe(false);
    expect(result.errors.map((issue) => issue.code)).toEqual([
      "DECK_SIZE_MISMATCH",
      "COMMANDER_NOT_ELIGIBLE",
      "SINGLETON_VIOLATION",
      "BANNED_CARD",
      "COLOR_IDENTITY_VIOLATION",
    ]);
    expect(result.errors.find((issue) => issue.code === "BANNED_CARD")).toMatchObject({
      cardOracleId: "oracle-banned",
      policyVersion: "commander-2026-08-18",
    });
  });

  it("allows two Partner commanders but rejects an unrelated pair", () => {
    expect(api.validateCommanderDeck).toBeTypeOf("function");
    const partnerA = makeCard({
      oracleId: "partner-a",
      name: "Partner A",
      typeLine: "Legendary Creature — Human",
      keywords: ["Partner"],
    });
    const partnerB = makeCard({
      oracleId: "partner-b",
      name: "Partner B",
      typeLine: "Legendary Creature — Elf",
      keywords: ["Partner"],
    });
    const pairedDraft = {
      ...validDraft,
      commanders: [partnerA, partnerB],
      mainboard: [makeCard({ ...wastes, quantity: 98 })],
    };

    const validPair = api.validateCommanderDeck!(
      pairedDraft as never,
      policy as never,
      "2026-08-18T00:00:00.000Z" as never
    ) as { validForAnalysis: boolean };
    const invalidPair = api.validateCommanderDeck!(
      {
        ...pairedDraft,
        commanders: [
          { ...partnerA, keywords: [] },
          { ...partnerB, keywords: [] },
        ],
      } as never,
      policy as never,
      "2026-08-18T00:00:00.000Z" as never
    ) as { errors: Array<{ code: string }> };

    expect(validPair.validForAnalysis).toBe(true);
    expect(invalidPair.errors).toContainEqual(expect.objectContaining({ code: "INVALID_COMMANDER_PAIR" }));
  });

  it("recognizes Choose a Background with a legendary Background", () => {
    expect(api.validateCommanderDeck).toBeTypeOf("function");
    const hero = makeCard({
      oracleId: "background-hero",
      name: "Background Hero",
      typeLine: "Legendary Creature — Human",
      keywords: ["Choose a Background"],
      oracleText: "Choose a Background",
    });
    const background = makeCard({
      oracleId: "background-card",
      name: "Test Background",
      typeLine: "Legendary Enchantment — Background",
      oracleText: "Commander creatures you own have vigilance.",
    });
    const result = api.validateCommanderDeck!(
      {
        ...validDraft,
        commanders: [hero, background],
        mainboard: [makeCard({ ...wastes, quantity: 98 })],
      } as never,
      policy as never,
      "2026-08-18T00:00:00.000Z" as never
    ) as { validForAnalysis: boolean; errors: Array<{ code: string }> };

    expect(result).toMatchObject({ validForAnalysis: true, errors: [] });
  });

  it("fails fast with a typed issue when the policy is not effective", () => {
    expect(api.validateCommanderDeck).toBeTypeOf("function");
    expect(() => api.validateCommanderDeck!(
      validDraft as never,
      { ...policy, effectiveThrough: "2026-07-01T00:00:00.000Z" } as never,
      "2026-08-18T00:00:00.000Z" as never
    )).toThrow(expect.objectContaining({
      issue: expect.objectContaining({ code: "POLICY_NOT_EFFECTIVE", nodeId: "I-03" }),
    }));
  });
});

describe("I-04 Snapshot Build", () => {
  it("canonicalizes order into a stable content hash and changes it for dependency versions", () => {
    expect(api.buildResolvedDeckSnapshot).toBeTypeOf("function");
    const validation = {
      validForAnalysis: true,
      errors: [],
      warnings: [],
      policyVersion: policy.version,
    };
    const input = {
      draft: validDraft,
      validation,
      dataVersions: {
        cardData: "scryfall-2026-08-18",
        commanderPolicy: policy.version,
      },
      createdAt: "2026-08-18T01:00:00.000Z",
    };
    const reordered = {
      ...input,
      draft: { ...validDraft, mainboard: [...validDraft.mainboard].reverse() },
      createdAt: "2026-08-18T02:00:00.000Z",
    };

    const first = api.buildResolvedDeckSnapshot!(input as never) as {
      contentHash: string;
      snapshotId: string;
      mainboard: Array<{ oracleId: string }>;
    };
    const second = api.buildResolvedDeckSnapshot!(reordered as never) as typeof first;
    const changedVersion = api.buildResolvedDeckSnapshot!({
      ...input,
      dataVersions: { ...input.dataVersions, cardData: "scryfall-2026-08-19" },
    } as never) as typeof first;

    expect(first.contentHash).toMatch(/^[a-f0-9]{64}$/);
    expect(second.contentHash).toBe(first.contentHash);
    expect(second.snapshotId).toBe(first.snapshotId);
    expect(first.mainboard.map((card) => card.oracleId)).toEqual(["oracle-sol-ring", "oracle-wastes"]);
    expect(changedVersion.contentHash).not.toBe(first.contentHash);
  });

  it("returns a deeply frozen, JSON-serializable snapshot", () => {
    expect(api.buildResolvedDeckSnapshot).toBeTypeOf("function");
    const snapshot = api.buildResolvedDeckSnapshot!({
      draft: validDraft,
      validation: { validForAnalysis: true, errors: [], warnings: [], policyVersion: policy.version },
      dataVersions: { cardData: "scryfall-2026-08-18", commanderPolicy: policy.version },
      createdAt: "2026-08-18T01:00:00.000Z",
    } as never) as { commanders: unknown[]; dataVersions: Record<string, string> };

    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.commanders)).toBe(true);
    expect(Object.isFrozen(snapshot.commanders[0])).toBe(true);
    expect(Object.isFrozen(snapshot.dataVersions)).toBe(true);
    expect(() => JSON.parse(JSON.stringify(snapshot))).not.toThrow();
  });

  it("merges split entries for the same oracle identity before hashing", () => {
    expect(api.buildResolvedDeckSnapshot).toBeTypeOf("function");
    const validation = {
      validForAnalysis: true,
      errors: [],
      warnings: [],
      policyVersion: policy.version,
    };
    const baseInput = {
      draft: validDraft,
      validation,
      dataVersions: { cardData: "scryfall-2026-08-18", commanderPolicy: policy.version },
      createdAt: "2026-08-18T01:00:00.000Z",
    };
    const splitInput = {
      ...baseInput,
      draft: {
        ...validDraft,
        mainboard: [
          { ...wastes, quantity: 40 },
          makeCard(),
          { ...wastes, quantity: 58 },
        ],
      },
    };

    const merged = api.buildResolvedDeckSnapshot!(baseInput as never) as {
      contentHash: string;
      mainboard: Array<{ oracleId: string; quantity: number }>;
    };
    const split = api.buildResolvedDeckSnapshot!(splitInput as never) as typeof merged;

    expect(split.contentHash).toBe(merged.contentHash);
    expect(split.mainboard).toHaveLength(2);
    expect(split.mainboard.find((card) => card.oracleId === "oracle-wastes")?.quantity).toBe(98);
  });

  it("refuses to snapshot a validation failure", () => {
    expect(api.buildResolvedDeckSnapshot).toBeTypeOf("function");
    expect(() => api.buildResolvedDeckSnapshot!({
      draft: validDraft,
      validation: {
        validForAnalysis: false,
        errors: [{ code: "DECK_SIZE_MISMATCH" }],
        warnings: [],
        policyVersion: policy.version,
      },
      dataVersions: { cardData: "scryfall-2026-08-18", commanderPolicy: policy.version },
      createdAt: "2026-08-18T01:00:00.000Z",
    } as never)).toThrow(expect.objectContaining({
      issue: expect.objectContaining({ code: "VALIDATION_REQUIRED", nodeId: "I-04" }),
    }));
  });
});

describe("D-10 Card Facts", () => {
  it("preserves multi-face facts and extracts literal cost and ability-line evidence", () => {
    expect(api.extractCardFacts).toBeTypeOf("function");
    const snapshot = {
      snapshotId: "snapshot:fixture",
      contentHash: "a".repeat(64),
      name: "Facts Fixture",
      commanders: [],
      mainboard: [{
        ...makeCard({
          oracleId: "oracle-adventure",
          name: "Beanstalk Giant // Fertile Footsteps",
          manaValue: 7,
          manaCost: "{6}{G}",
          colorIdentity: ["G"],
          layout: "adventure",
          faceData: [
            {
              name: "Beanstalk Giant",
              manaCost: "{6}{G}",
              typeLine: "Creature — Giant",
              oracleText: "Beanstalk Giant's power and toughness are each equal to the number of lands you control.",
              colors: ["G"],
              power: "*",
              toughness: "*",
              loyalty: null,
            },
            {
              name: "Fertile Footsteps",
              manaCost: "{2}{G}",
              typeLine: "Sorcery — Adventure",
              oracleText: "Search your library for a basic land card, put it onto the battlefield, then shuffle.",
              colors: ["G"],
              power: null,
              toughness: null,
              loyalty: null,
            },
          ],
        }),
        zone: "main",
      }, {
        ...makeCard({
          oracleId: "oracle-costs",
          name: "Cost Fixture",
          manaValue: 2,
          manaCost: "{X}{U/P}",
          colorIdentity: ["U"],
          oracleText: "You may pay {1}{U} rather than pay this spell's mana cost.\nWhen this enters, draw a card.\n{T}: Add {U}.",
        }),
        zone: "main",
      }],
      source: { kind: "text" },
      cardDataVersion: "scryfall-2026-08-18",
      policyVersion: policy.version,
      dataVersions: { cardData: "scryfall-2026-08-18", commanderPolicy: policy.version },
      createdAt: "2026-08-18T01:00:00.000Z",
    };

    const facts = api.extractCardFacts!(snapshot as never, "card-facts-v1" as never) as Array<{
      oracleId: string;
      extractorVersion: string;
      faces: Array<{
        name: string;
        cardTypes: string[];
        subtypes: string[];
        manaSymbols: string[];
        hasVariableMana: boolean;
        hasPhyrexianMana: boolean;
        abilityLines: Array<{ kind: string; text: string; evidence: { locator: string } }>;
      }>;
    }>;

    const adventure = facts.find((fact) => fact.oracleId === "oracle-adventure")!;
    const costs = facts.find((fact) => fact.oracleId === "oracle-costs")!;
    expect(adventure.faces).toHaveLength(2);
    expect(adventure.faces[1]).toMatchObject({
      name: "Fertile Footsteps",
      cardTypes: ["Sorcery"],
      subtypes: ["Adventure"],
      manaSymbols: ["{2}", "{G}"],
    });
    expect(costs.extractorVersion).toBe("card-facts-v1");
    expect(costs.faces[0]).toMatchObject({
      hasVariableMana: true,
      hasPhyrexianMana: true,
      manaSymbols: ["{X}", "{U/P}"],
    });
    expect(costs.faces[0].abilityLines).toEqual([
      expect.objectContaining({
        kind: "alternative-cost",
        evidence: expect.objectContaining({ locator: "face[0].oracleText#line:1" }),
      }),
      expect.objectContaining({
        kind: "triggered",
        evidence: expect.objectContaining({ locator: "face[0].oracleText#line:2" }),
      }),
      expect.objectContaining({
        kind: "activated",
        evidence: expect.objectContaining({ locator: "face[0].oracleText#line:3" }),
      }),
    ]);
  });

  it("keeps a structured empty oracle-text fact instead of failing", () => {
    expect(api.extractCardFacts).toBeTypeOf("function");
    const snapshot = {
      snapshotId: "snapshot:empty-text",
      contentHash: "b".repeat(64),
      name: "Empty Text Fixture",
      commanders: [],
      mainboard: [{ ...makeCard({ oracleText: null }), zone: "main" }],
      source: { kind: "manual" },
      cardDataVersion: "scryfall-2026-08-18",
      policyVersion: policy.version,
      dataVersions: { cardData: "scryfall-2026-08-18", commanderPolicy: policy.version },
      createdAt: "2026-08-18T01:00:00.000Z",
    };

    const facts = api.extractCardFacts!(snapshot as never, "card-facts-v1" as never) as Array<{
      faces: Array<{ oracleText: string | null; abilityLines: unknown[] }>;
    }>;

    expect(facts[0].faces[0]).toMatchObject({ oracleText: null, abilityLines: [] });
  });
});
