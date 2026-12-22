import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DeckCorpusError,
  loadDeckCorpus,
  summarizeDeckCorpus,
  validateDeckCorpusEvidence,
  validateDeckCorpusManifest,
} from "@/lib/deck-corpus";

const temporaryDirectories: string[] = [];

function createCorpusFixture(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pox-deck-corpus-"));
  temporaryDirectories.push(root);
  fs.mkdirSync(path.join(root, "decks"));
  fs.writeFileSync(
    path.join(root, "decks", "fixture.txt"),
    ["Commander", "1 Kess, Dissident Mage", "Deck", "98 Island", "1 Sol Ring"].join("\n"),
  );
  return root;
}

function validManifest() {
  return {
    schemaVersion: "1.0.0",
    corpusVersion: "2026-08-18.1",
    generatedAt: "2026-08-18T00:00:00.000Z",
    acceptancePolicy: {
      minimumEntries: 1,
      requiredSplits: ["development", "calibration", "holdout"],
    },
    entries: [
      {
        id: "official-fixture",
        name: "Official Fixture",
        format: "commander",
        deckFile: "decks/fixture.txt",
        visibility: undefined as "public" | "private" | undefined,
        split: "development",
        tags: ["official-precon"],
        origin: {
          kind: "official-precon",
          provider: "mtgjson",
          sourceUrl: "https://mtgjson.com/api/v5/decks/OfficialFixture_TST.json",
          retrievedAt: "2026-08-18T00:00:00.000Z",
          dataVersion: "5.3.0+20260817",
          license: "MIT",
        },
        expected: {
          commanderCount: 1,
          commanderNames: undefined as string[] | undefined,
          totalCardCount: 100,
          unresolvedCardCount: 0,
        },
      },
      {
        id: "calibration-fixture",
        name: "Calibration Fixture",
        format: "commander",
        deckFile: "decks/fixture.txt",
        visibility: undefined as "public" | "private" | undefined,
        split: "calibration",
        tags: ["official-precon"],
        origin: {
          kind: "official-precon",
          provider: "mtgjson",
          sourceUrl: "https://mtgjson.com/api/v5/decks/OfficialFixture_TST.json",
          retrievedAt: "2026-08-18T00:00:00.000Z",
          dataVersion: "5.3.0+20260817",
          license: "MIT",
        },
        expected: {
          commanderCount: 1,
          commanderNames: undefined as string[] | undefined,
          totalCardCount: 100,
          unresolvedCardCount: 0,
        },
      },
      {
        id: "holdout-fixture",
        name: "Holdout Fixture",
        format: "commander",
        deckFile: "decks/fixture.txt",
        visibility: undefined as "public" | "private" | undefined,
        split: "holdout",
        tags: ["official-precon"],
        origin: {
          kind: "official-precon",
          provider: "mtgjson",
          sourceUrl: "https://mtgjson.com/api/v5/decks/OfficialFixture_TST.json",
          retrievedAt: "2026-08-18T00:00:00.000Z",
          dataVersion: "5.3.0+20260817",
          license: "MIT",
        },
        expected: {
          commanderCount: 1,
          commanderNames: undefined as string[] | undefined,
          totalCardCount: 100,
          unresolvedCardCount: 0,
        },
      },
    ],
  };
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe("Deck Corpus manifest", () => {
  it("rejects duplicate deck identities before any test can run", () => {
    const manifest = validManifest();
    manifest.entries[1].id = manifest.entries[0].id;

    expect(() => validateDeckCorpusManifest(manifest)).toThrowError(
      expect.objectContaining<Partial<DeckCorpusError>>({ code: "DUPLICATE_ENTRY_ID" }),
    );
  });

  it("rejects a corpus that does not contain every required split", () => {
    const manifest = validManifest();
    manifest.entries = manifest.entries.filter((entry) => entry.split !== "holdout");

    expect(() => validateDeckCorpusManifest(manifest)).toThrowError(
      expect.objectContaining<Partial<DeckCorpusError>>({ code: "MISSING_REQUIRED_SPLIT" }),
    );
  });

  it("rejects deck files that can escape the corpus directory", () => {
    const manifest = validManifest();
    manifest.entries[0].deckFile = "../outside.txt";

    expect(() => validateDeckCorpusManifest(manifest)).toThrowError(
      expect.objectContaining<Partial<DeckCorpusError>>({ code: "INVALID_DECK_PATH" }),
    );
  });
});

describe("Deck Corpus loader", () => {
  it("loads verified deck text and reports split coverage", () => {
    const root = createCorpusFixture();
    fs.writeFileSync(path.join(root, "manifest.json"), JSON.stringify(validManifest()));

    const corpus = loadDeckCorpus(root);

    expect(corpus.entries[0].parsed.unparsed).toEqual([]);
    expect(corpus.entries[0].cardCount).toBe(100);
    expect(summarizeDeckCorpus(corpus)).toEqual({
      total: 3,
      real: 3,
      derived: 0,
      private: 0,
      development: 1,
      calibration: 1,
      holdout: 1,
      gateStatus: "ready",
    });
  });

  it("stops immediately when a deck file has an unexpected card count", () => {
    const root = createCorpusFixture();
    const manifest = validManifest();
    manifest.entries[0].expected.totalCardCount = 99;
    fs.writeFileSync(path.join(root, "manifest.json"), JSON.stringify(manifest));

    expect(() => loadDeckCorpus(root)).toThrowError(
      expect.objectContaining<Partial<DeckCorpusError>>({
        code: "CARD_COUNT_MISMATCH",
        entryId: "official-fixture",
      }),
    );
  });

  it("requires community-submitted decks to declare their visibility", () => {
    const manifest = validManifest();
    manifest.entries[0].origin.kind = "community-submitted";
    manifest.entries[0].origin.provider = "private-player-bundle";

    expect(() => validateDeckCorpusManifest(manifest)).toThrowError(
      expect.objectContaining<Partial<DeckCorpusError>>({
        code: "MISSING_VISIBILITY",
        entryId: "official-fixture",
      }),
    );
  });

  it("validates both commander identities for a partner deck", () => {
    const root = createCorpusFixture();
    fs.writeFileSync(
      path.join(root, "decks", "fixture.txt"),
      [
        "Commander",
        "1 Kraum, Ludevic's Opus",
        "1 Tymna the Weaver",
        "Deck",
        "97 Island",
        "1 Sol Ring",
      ].join("\n"),
    );
    const manifest = validManifest();
    manifest.entries = manifest.entries.map((entry) => ({
      ...entry,
      expected: {
        commanderCount: 2,
        commanderNames: ["Kraum, Ludevic's Opus", "Tymna the Weaver"],
        totalCardCount: 100,
        unresolvedCardCount: 0,
      },
    }));
    manifest.entries[0] = {
      ...manifest.entries[0],
      visibility: "private",
      origin: {
        ...manifest.entries[0].origin,
        kind: "community-submitted",
        provider: "private-player-bundle",
      },
      expected: {
        commanderCount: 2,
        commanderNames: ["Kraum, Ludevic's Opus", "Tymna the Weaver"],
        totalCardCount: 100,
        unresolvedCardCount: 0,
      },
    };
    fs.writeFileSync(path.join(root, "manifest.json"), JSON.stringify(manifest));

    const corpus = loadDeckCorpus(root);

    expect(corpus.entries[0].parsed.commanders.map((entry) => entry.name)).toEqual([
      "Kraum, Ludevic's Opus",
      "Tymna the Weaver",
    ]);
  });

  it("rejects a partner deck when either expected commander is wrong", () => {
    const root = createCorpusFixture();
    fs.writeFileSync(
      path.join(root, "decks", "fixture.txt"),
      [
        "Commander",
        "1 Kraum, Ludevic's Opus",
        "1 Tymna the Weaver",
        "Deck",
        "97 Island",
        "1 Sol Ring",
      ].join("\n"),
    );
    const manifest = validManifest();
    manifest.entries = manifest.entries.map((entry) => ({
      ...entry,
      expected: {
        commanderCount: 2,
        commanderNames: ["Kraum, Ludevic's Opus", "Tymna the Weaver"],
        totalCardCount: 100,
        unresolvedCardCount: 0,
      },
    }));
    manifest.entries[0] = {
      ...manifest.entries[0],
      visibility: "private",
      origin: {
        ...manifest.entries[0].origin,
        kind: "community-submitted",
        provider: "private-player-bundle",
      },
      expected: {
        commanderCount: 2,
        commanderNames: ["Kraum, Ludevic's Opus", "Silas Renn, Seeker Adept"],
        totalCardCount: 100,
        unresolvedCardCount: 0,
      },
    };
    fs.writeFileSync(path.join(root, "manifest.json"), JSON.stringify(manifest));

    expect(() => loadDeckCorpus(root)).toThrowError(
      expect.objectContaining<Partial<DeckCorpusError>>({
        code: "COMMANDER_IDENTITY_MISMATCH",
        entryId: "official-fixture",
      }),
    );
  });
});

describe("Deck Corpus gate evidence", () => {
  it("accepts versioned evidence only for the exact Corpus", () => {
    const root = createCorpusFixture();
    fs.writeFileSync(path.join(root, "manifest.json"), JSON.stringify(validManifest()));
    const corpus = loadDeckCorpus(root);
    expect(() =>
      validateDeckCorpusEvidence(corpus, { schemaVersion: "1.1.0", corpusVersion: "stale" }),
    ).toThrowError(expect.objectContaining({ code: "STALE_CORPUS_EVIDENCE" }));
  });
  it("records data identity in v1.1 and rejects an omitted identity", () => {
    const root = createCorpusFixture();
    fs.writeFileSync(path.join(root, "manifest.json"), JSON.stringify(validManifest()));
    const corpus = loadDeckCorpus(root);
    const evidence = {
      schemaVersion: "1.1.0",
      corpusVersion: corpus.corpusVersion,
      cardDataVersion: "source-hash|schema-policy",
      verifiedAt: "2026-10-27",
      status: "passed",
      total: 3,
      passed: 3,
      oracleTagDataVersion: "tags",
      totalTaggingCount: 0,
      privateAggregate: {
        deckCount: 0,
        passed: 0,
        taggedCardCount: 0,
        untaggedCardCount: 0,
        directOracleTaggingCount: 0,
      },
      entries: corpus.entries.map((entry) => ({ id: entry.id })),
    };
    expect(validateDeckCorpusEvidence(corpus, evidence).cardDataVersion).toBe(
      evidence.cardDataVersion,
    );
    expect(() =>
      validateDeckCorpusEvidence(corpus, { ...evidence, cardDataVersion: undefined }),
    ).toThrow();
    expect(
      validateDeckCorpusEvidence(corpus, {
        ...evidence,
        schemaVersion: "1.0.0",
        cardDataVersion: undefined,
      }).schemaVersion,
    ).toBe("1.0.0");
  });
  it("rejects a passing report created for a different corpus version", () => {
    const root = createCorpusFixture();
    fs.writeFileSync(path.join(root, "manifest.json"), JSON.stringify(validManifest()));
    const corpus = loadDeckCorpus(root);

    expect(() =>
      validateDeckCorpusEvidence(corpus, {
        schemaVersion: "1.0.0",
        corpusVersion: "stale-version",
        verifiedAt: "2026-08-18T00:00:00.000Z",
        status: "passed",
        total: 3,
        passed: 3,
        entries: corpus.entries.map((entry) => ({ id: entry.id })),
      }),
    ).toThrowError(
      expect.objectContaining<Partial<DeckCorpusError>>({ code: "STALE_CORPUS_EVIDENCE" }),
    );
  });
});
