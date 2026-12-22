import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadDeckCorpus } from "@/lib/deck-corpus";
import { runDeckCorpus } from "@/lib/deck-corpus-runner";

const corpusRoot = path.join(process.cwd(), "tests", "deck-corpus");

describe("real Commander Deck Corpus gate", () => {
  it("passes every real deck through the compiled workflow engine", async () => {
    const corpus = loadDeckCorpus(corpusRoot);
    const report = await runDeckCorpus(corpus);

    expect(report).toMatchObject({
      corpusVersion: corpus.corpusVersion,
      total: corpus.entries.length,
      passed: corpus.entries.length,
      oracleTagDataVersion: expect.any(String),
    });
    expect(report.totalTaggingCount).toBeGreaterThan(0);
    expect(report.entries).toHaveLength(10);
    for (const entry of report.entries) {
      expect(entry.cardCount).toBe(100);
      expect(entry.unresolvedCardCount).toBe(0);
      expect(entry.landCount).toBeGreaterThan(0);
      expect(Number.isFinite(entry.averageManaValue)).toBe(true);
      expect(entry.minimumProbability).toBeGreaterThanOrEqual(0);
      expect(entry.maximumProbability).toBeLessThanOrEqual(1);
      expect(entry.validationPassed).toBe(true);
      expect(entry.snapshotContentHash).toMatch(/^[a-f0-9]{64}$/);
      expect(entry.cardFactProfileCount).toBe(entry.uniqueCardCount);
      expect(entry.oracleTagClassificationCount).toBe(entry.uniqueCardCount);
      expect(entry.taggedCardCount + entry.untaggedCardCount).toBe(entry.uniqueCardCount);
      expect(entry.directOracleTaggingCount).toBeGreaterThanOrEqual(entry.taggedCardCount);
      expect(entry.oracleTagDataVersion).toBe(report.oracleTagDataVersion);
      expect(entry.workflowCheckpointCount).toBe(7);
      expect(entry.workflowLevels).toEqual([
        ["I-01"],
        ["I-02"],
        ["I-03"],
        ["I-04"],
        ["D-10", "D-11", "D-12"],
      ]);
    }
  }, 120_000);
});
