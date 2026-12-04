import { describe, expect, it } from "vitest";
import type { ResolvedDeckCard } from "@/lib/workflow/contracts";
import {
  I02_CARD_RESOLVE_MANIFEST,
  resolveDeckDraft,
  type CardRepository,
} from "@/lib/workflow/nodes/i02-card-resolve";
import {
  I03_DECK_VALIDATE_MANIFEST,
  validateCommanderDeck,
} from "@/lib/workflow/nodes/i03-deck-validate";
import {
  I04_SNAPSHOT_BUILD_MANIFEST,
  buildResolvedDeckSnapshot,
} from "@/lib/workflow/nodes/i04-snapshot-build";

const makeCard = (overrides: Record<string, unknown> = {}): ResolvedDeckCard => ({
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
}) as ResolvedDeckCard;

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
  format: "commander" as const,
  effectiveFrom: "2026-01-01T00:00:00.000Z",
  effectiveThrough: null,
  deckSize: 100,
  maximumCommanders: 2,
  bannedOracleIds: [],
};

const validDraft = {
  name: "Fixture Deck",
  commanders: [commander],
  mainboard: [wastes, makeCard()],
  unresolvedCardNames: [],
  ambiguousCardNames: [],
  source: { kind: "text" as const, reference: "fixture" },
};

const successfulValidation = {
  validForAnalysis: true,
  errors: [],
  warnings: [],
  policyVersion: policy.version,
};

describe("I-02 Card Resolve hardening", () => {
  it("fails fast when a repository returns duplicate rows for one requested name", () => {
    const draft = {
      name: "Resolve Fixture",
      commanders: [{ name: "Commander", quantity: 1 }],
      mainboard: [{ name: "Wastes", quantity: 99 }],
      sideboard: [],
      maybeboard: [],
      source: { kind: "text" as const, reference: "fixture" },
      parseIssues: [],
    };
    const repository: CardRepository = {
      version: "cards-v1",
      resolve: () => [
        { inputName: "Commander", card: commander, ambiguous: false },
        { inputName: "Commander", card: commander, ambiguous: false },
        { inputName: "Wastes", card: wastes, ambiguous: false },
      ],
    };

    expect(() => resolveDeckDraft(draft, "cards-v1", repository)).toThrow(expect.objectContaining({
      issue: expect.objectContaining({ code: "CARD_REPOSITORY_INCONSISTENT", nodeId: "I-02" }),
    }));
  });

  it("versions the stricter repository contract so old cache entries cannot be reused", () => {
    expect(I02_CARD_RESOLVE_MANIFEST.version).toBe("1.2.0");
  });
});

describe("I-03 Deck Validate hardening", () => {
  it("rejects a quantity greater than one in an explicitly declared command-zone entry", () => {
    const result = validateCommanderDeck(
      {
        ...validDraft,
        commanders: [{ ...commander, quantity: 2 }],
        mainboard: [wastes],
      },
      policy,
      "2026-08-18T00:00:00.000Z"
    );

    expect(result.errors).toContainEqual(expect.objectContaining({
      code: "COMMANDER_QUANTITY_INVALID",
      cardOracleId: commander.oracleId,
      path: "commanders[0]",
    }));
  });

  it("uses the frozen Commander policy instead of mutable card legality metadata", () => {
    const illegal = makeCard({
      oracleId: "oracle-illegal",
      name: "Illegal Fixture",
      legalities: { commander: "not_legal" },
    });
    const result = validateCommanderDeck(
      {
        ...validDraft,
        mainboard: [{ ...wastes, quantity: 98 }, illegal],
      },
      policy,
      "2026-08-18T00:00:00.000Z"
    );

    expect(result.errors.map(({ code }) => code)).not.toContain("CARD_NOT_LEGAL");
  });

  it("does not duplicate a policy ban as a generic card-legality error", () => {
    const banned = makeCard({
      oracleId: "oracle-banned",
      name: "Banned Fixture",
      legalities: { commander: "not_legal" },
    });
    const result = validateCommanderDeck(
      {
        ...validDraft,
        mainboard: [{ ...wastes, quantity: 98 }, banned],
      },
      { ...policy, bannedOracleIds: ["oracle-banned"] },
      "2026-08-18T00:00:00.000Z"
    );

    expect(result.errors.map(({ code }) => code)).toContain("BANNED_CARD");
    expect(result.errors.map(({ code }) => code)).not.toContain("CARD_NOT_LEGAL");
  });

  it("versions the expanded validation rules so old cache entries cannot be reused", () => {
    expect(I03_DECK_VALIDATE_MANIFEST.version).toBe("1.1.0");
  });
});

describe("I-04 Snapshot Build hardening", () => {
  it("rejects an empty version for any declared snapshot data source", () => {
    expect(() => buildResolvedDeckSnapshot({
      draft: validDraft,
      validation: successfulValidation,
      dataVersions: {
        cardData: "scryfall-2026-08-18",
        commanderPolicy: policy.version,
        oracleTags: "   ",
      },
      createdAt: "2026-08-18T01:00:00.000Z",
    })).toThrow(expect.objectContaining({
      issue: expect.objectContaining({ code: "DATA_VERSION_MISSING", nodeId: "I-04" }),
    }));
  });

  it("rejects conflicting facts for one oracle identity across command and main zones", () => {
    expect(() => buildResolvedDeckSnapshot({
      draft: {
        ...validDraft,
        mainboard: [
          { ...wastes, quantity: 97 },
          { ...commander, quantity: 1, oracleText: "Conflicting oracle text." },
          makeCard(),
        ],
      },
      validation: successfulValidation,
      dataVersions: {
        cardData: "scryfall-2026-08-18",
        commanderPolicy: policy.version,
      },
      createdAt: "2026-08-18T01:00:00.000Z",
    })).toThrow(expect.objectContaining({
      issue: expect.objectContaining({ code: "CARD_FACT_CONFLICT", nodeId: "I-04" }),
    }));
  });

  it("versions the stricter snapshot provenance rules so old hashes cannot be reused", () => {
    expect(I04_SNAPSHOT_BUILD_MANIFEST.version).toBe("1.1.0");
  });
});
