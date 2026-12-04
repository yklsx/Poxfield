import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import * as rules from "./rule-evidence";

const text = "Rules\r\nThese rules are effective as of September 25, 2026.\r\n\r\n100. General\r\n\r\n100.1. First synthetic rule.\r\nContinuation.\r\nExample: A synthetic example.\r\n\r\n100.1a A synthetic subrule.\r\n\r\n100.2. Second synthetic rule.\r\n";
const bytes = Buffer.from(text);
const source = { schemaVersion: "PinnedRuleSource@1", sourceId: "wotc-comprehensive-rules", version: "2026-09-25", url: "https://media.wizards.com/2026/downloads/MagicCompRules%2020260925.txt", localPath: "data/rules/MagicCompRules-2026-09-25.txt", effectiveStatement: "These rules are effective as of September 25, 2026.", bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), retrievedAt: "2026-10-29T06:00:00.000Z" };
const api = rules;
function indexed() { return api.indexPinnedRules(bytes, source); }

describe("pinned rule evidence", () => {
  it("validates exact source bytes and indexes numbered clauses with line locators", () => {
    expect(indexed().rules).toEqual([
      expect.objectContaining({ ruleNumber: "100.1", startLine: 6, endLine: 8, text: "100.1. First synthetic rule.\nContinuation.\nExample: A synthetic example." }),
      expect.objectContaining({ ruleNumber: "100.1a", startLine: 10, endLine: 10 }),
      expect.objectContaining({ ruleNumber: "100.2", startLine: 12, endLine: 12 }),
    ]);
  });
  it("returns only explicit existing clauses with document and excerpt hashes", () => {
    const evidence = api.selectRuleEvidence(indexed(), ["100.1a"]);
    expect(evidence).toEqual([expect.objectContaining({ schemaVersion: "RuleEvidence@1", sourceId: source.sourceId, sourceVersion: source.version, sourceSha256: source.sha256, ruleNumber: "100.1a", locator: "lines:10-10", text: "100.1a A synthetic subrule." })]);
    expect(evidence[0].excerptSha256).toMatch(/^[a-f0-9]{64}$/);
  });
  it.each([
    { sha256: "a".repeat(64) }, { bytes: bytes.length - 1 }, { effectiveStatement: "A different effective date." },
    { localPath: "../outside.txt" }, { url: "https://example.com/rules.txt" },
    { version: "2026-09-26" },
  ])("rejects mismatched source binding %j", (change) => {
    expect(() => api.indexPinnedRules(bytes, { ...source, ...change })).toThrow();
  });
  it("rejects duplicate rule identities instead of choosing one", () => {
    const duplicate = Buffer.from(`${text}100.1. Duplicate.\n`);
    expect(() => api.indexPinnedRules(duplicate, { ...source, bytes: duplicate.length, sha256: createHash("sha256").update(duplicate).digest("hex") })).toThrow(/duplicate/i);
  });
  it("fails on missing clauses, section-only evidence, and duplicate requests", () => {
    for (const numbers of [["999.9"], ["100"], ["100.1", "100.1"]]) expect(() => api.selectRuleEvidence(indexed(), numbers)).toThrow();
  });
  it("does not append the glossary and credits to the last numbered rule", () => {
    const extended = Buffer.from(`${text}\nGlossary\nTerm\nDescription\nCredits\nNames\n`);
    const index = api.indexPinnedRules(extended, { ...source, bytes: extended.length, sha256: createHash("sha256").update(extended).digest("hex") });
    expect(index.rules.at(-1)?.text).toBe("100.2. Second synthetic rule.");
  });
});
