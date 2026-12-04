import { createHash } from "node:crypto";
import { z } from "zod";

const hash = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const ruleNumber = z.string().regex(/^\d{3}\.\d+[a-z]?$/);
export const pinnedRuleSourceSchema = z.object({
  schemaVersion: z.literal("PinnedRuleSource@1"), sourceId: z.literal("wotc-comprehensive-rules"),
  version: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  url: z.string().url().refine((value) => new URL(value).protocol === "https:" && new URL(value).hostname === "media.wizards.com", "Only the pinned official source is supported."),
  localPath: z.string().regex(/^data\/rules\/[A-Za-z0-9][A-Za-z0-9._-]*\.txt$/),
  effectiveStatement: z.string().min(1), bytes: z.number().int().positive(), sha256: z.string().regex(/^[a-f0-9]{64}$/),
  retrievedAt: z.string().datetime({ offset: true }),
}).strict();
export const ruleEvidenceSchema = z.object({
  schemaVersion: z.literal("RuleEvidence@1"), sourceId: z.literal("wotc-comprehensive-rules"), sourceVersion: z.string().min(1),
  sourceSha256: z.string().regex(/^[a-f0-9]{64}$/), ruleNumber,
  locator: z.string().regex(/^lines:[1-9]\d*-[1-9]\d*$/),
  excerptSha256: z.string().regex(/^[a-f0-9]{64}$/), text: z.string().min(1),
}).strict();
export type RuleEvidence = z.infer<typeof ruleEvidenceSchema>;
export type PinnedRuleSource = z.infer<typeof pinnedRuleSourceSchema>;
export type PinnedRuleIndex = { source: PinnedRuleSource; rules: Array<{ ruleNumber: string; startLine: number; endLine: number; text: string; sha256: string }> };

/** Exact offline source check. LF-normalized, trailing-blank-free excerpts retain 1-based source lines. */
export function indexPinnedRules(bytes: Uint8Array, rawSource: unknown): PinnedRuleIndex {
  const source = pinnedRuleSourceSchema.parse(rawSource);
  const date = new Date(`${source.version}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== source.version) throw new Error("Invalid pinned rule effective date.");
  const displayDate = date.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  if (source.effectiveStatement !== `These rules are effective as of ${displayDate}.`
    || source.localPath !== `data/rules/MagicCompRules-${source.version}.txt`
    || decodeURIComponent(new URL(source.url).pathname) !== `/${source.version.slice(0, 4)}/downloads/MagicCompRules ${source.version.replaceAll("-", "")}.txt`) throw new Error("Pinned rule date, URL, local path and effective statement must agree.");
  if (bytes.byteLength !== source.bytes || hash(bytes) !== source.sha256) throw new Error("Pinned rule source byte count or hash mismatch.");
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const lines = text.split(/\r?\n/);
  if (!lines.some((line) => line === source.effectiveStatement)) throw new Error("Pinned rule effective statement is absent.");
  const starts = lines.flatMap((line, index) => {
    if (line.trim() === "Glossary" || line.trim() === "Credits") return [{ number: "boundary", index }];
    const match = /^(\d{3}(?:\.\d+[a-z]?)?)\.?(?=\s)/.exec(line);
    return match ? [{ number: match[1], index }] : [];
  });
  const rules: PinnedRuleIndex["rules"] = [];
  const seen = new Set<string>();
  starts.forEach((start, i) => {
    if (!ruleNumber.safeParse(start.number).success) return;
    if (seen.has(start.number)) throw new Error(`Duplicate rule number: ${start.number}`);
    seen.add(start.number);
    let end = (starts[i + 1]?.index ?? lines.length) - 1;
    while (end > start.index && !lines[end].trim()) end--;
    const excerpt = lines.slice(start.index, end + 1).join("\n");
    rules.push({ ruleNumber: start.number, startLine: start.index + 1, endLine: end + 1, text: excerpt, sha256: hash(excerpt) });
  });
  if (!rules.length) throw new Error("Pinned source contains no numbered rule clauses.");
  return { source, rules };
}

/** No semantic retrieval, fuzzy lookup, latest-version selection, or missing-clause fallback. */
export function selectRuleEvidence(index: PinnedRuleIndex, numbers: string[]): RuleEvidence[] {
  if (new Set(numbers).size !== numbers.length) throw new Error("Duplicate rule evidence selection.");
  return numbers.map((number) => {
    ruleNumber.parse(number);
    const rule = index.rules.find((candidate) => candidate.ruleNumber === number);
    if (!rule) throw new Error(`Required rule clause is missing: ${number}`);
    if (hash(rule.text) !== rule.sha256) throw new Error(`Rule excerpt hash mismatch: ${number}`);
    return ruleEvidenceSchema.parse({
      schemaVersion: "RuleEvidence@1", sourceId: index.source.sourceId, sourceVersion: index.source.version, sourceSha256: index.source.sha256,
      ruleNumber: number, locator: `lines:${rule.startLine}-${rule.endLine}`, excerptSha256: rule.sha256, text: rule.text,
    });
  });
}
