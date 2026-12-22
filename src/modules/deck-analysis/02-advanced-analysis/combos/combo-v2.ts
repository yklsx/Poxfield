import { z } from "zod";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import {
  comboProcedureCandidateSchema,
  createD13DeckIdentity,
  d13DeckIdentitySchema,
  externalComboProcedureSnapshotSchema,
} from "@/lib/analysis-v2/combo-retrieval-v2";
import { validateComboSourceProcedure } from "@/lib/analysis-v2/combo-source-procedure";
import type { CardFactProfile, ResolvedDeckSnapshot } from "@/lib/workflow/contracts";
import { computeManaCostMv, getEffectiveCastableCost } from "../../01-basic-analysis/mana-v2";
import { comboOutletValuePolicy, type ComboOutlet } from "./fixed-combos";
import {
  COMBO_FEATURE_SCORE_POLICY_VERSION,
  scoreComboFeaturesV1,
  type ComboFeatureScoreBreakdown,
  type HelperTriggerKind,
  type SpellbookBracketTag,
  type SpellbookFeatureInput,
} from "./combo-feature-scoring";
import {
  validateSpellbookMetadataSnapshotIntegrity,
  type SpellbookVariantMetadataSnapshot,
} from "./spellbook-metadata-v2";

export const D13_RETRIEVAL_V3_VERSION = "2.2.0" as const;
export const S23_COMBO_ASSESSMENT_V2_VERSION = "5.0.0" as const;

export const comboPrerequisiteBucketSchema = z.enum([
  "none",
  "standard-resource-setup",
  "incomplete-loop-needs-in-deck-outlet",
  "external-opponent-dependent",
]);
export type ComboPrerequisiteBucket = z.infer<typeof comboPrerequisiteBucketSchema>;

const sha = z.string().regex(/^[a-f0-9]{64}$/);
const text = z.string().min(1);

export const templateBindingSchema = z.strictObject({
  templateId: z.number().int().positive(),
  templateName: text,
  requiredQuantity: z.number().int().positive(),
  bindingStatus: z.enum(["matched", "unmatched"]),
  matchedOracleIds: z.array(text),
  matchBasis: text,
  unrecognizedPredicates: z.array(text).optional(),
});

export const comboCandidateV3Schema = comboProcedureCandidateSchema.extend({
  schemaVersion: z.literal("ComboCandidate@3"),
  templateBindings: z.array(templateBindingSchema),
});

export const d13RetrievalV3ResultSchema = z.strictObject({
  schemaVersion: z.literal("D13ComboRetrievalV3@1"),
  nodeVersion: z.literal(D13_RETRIEVAL_V3_VERSION),
  deckSnapshotHash: sha,
  candidates: z.array(comboCandidateV3Schema),
  excludedTemplates: z.array(
    z.strictObject({
      sourceRecordId: text,
      missingTemplateNames: z.array(text).min(1),
      unrecognizedPredicates: z.array(text).optional(),
      exclusionReason: z.enum(["unmatched-template", "insufficient-distinct-copies"]).optional(),
    }),
  ),
});

export type D13RetrievalV3Result = z.infer<typeof d13RetrievalV3ResultSchema>;

type TriState = "true" | "false" | "unknown";

function triNot(v: TriState): TriState {
  if (v === "true") return "false";
  if (v === "false") return "true";
  return "unknown";
}

function triAnd(values: readonly TriState[]): TriState {
  let sawUnknown = false;
  for (const v of values) {
    if (v === "false") return "false";
    if (v === "unknown") sawUnknown = true;
  }
  return sawUnknown ? "unknown" : "true";
}

function triOr(values: readonly TriState[]): TriState {
  let sawUnknown = false;
  for (const v of values) {
    if (v === "true") return "true";
    if (v === "unknown") sawUnknown = true;
  }
  return sawUnknown ? "unknown" : "false";
}

type QueryToken =
  | { type: "lparen" }
  | { type: "neg-lparen" }
  | { type: "rparen" }
  | { type: "or" }
  | { type: "term"; value: string };

function tokenizeScryfallQuery(query: string): QueryToken[] {
  const tokens: QueryToken[] = [];
  let i = 0;
  while (i < query.length) {
    if (/\s/.test(query[i])) {
      i += 1;
      continue;
    }
    if (query.slice(i, i + 2) === "-(") {
      tokens.push({ type: "neg-lparen" });
      i += 2;
      continue;
    }
    if (query[i] === "(") {
      tokens.push({ type: "lparen" });
      i += 1;
      continue;
    }
    if (query[i] === ")") {
      tokens.push({ type: "rparen" });
      i += 1;
      continue;
    }
    let buf = "";
    let inQuote = false;
    while (i < query.length) {
      const ch = query[i];
      if (ch === '"') {
        inQuote = !inQuote;
        buf += ch;
        i += 1;
        continue;
      }
      if (!inQuote && (/\s/.test(ch) || ch === ")")) break;
      buf += ch;
      i += 1;
    }
    if (/^OR$/i.test(buf)) tokens.push({ type: "or" });
    else if (/^AND$/i.test(buf)) continue;
    else if (buf.length > 0) tokens.push({ type: "term", value: buf });
  }
  return tokens;
}

const PERMANENT_CARD_TYPES = new Set([
  "artifact",
  "battle",
  "creature",
  "enchantment",
  "land",
  "planeswalker",
]);
const MANA_COLOR_SET = new Set(["W", "U", "B", "R", "G"]);

type ParsedManaCost = {
  generic: number;
  symbols: Map<string, number>;
};

function parseManaCostString(raw: string | null | undefined): ParsedManaCost | null {
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let normalized = trimmed;
  if (!normalized.includes("{")) {
    const parts: string[] = [];
    let idx = 0;
    while (idx < normalized.length) {
      if (/\d/.test(normalized[idx])) {
        let num = "";
        while (idx < normalized.length && /\d/.test(normalized[idx])) {
          num += normalized[idx];
          idx += 1;
        }
        parts.push(`{${num}}`);
      } else if (/[A-Za-z]/.test(normalized[idx])) {
        parts.push(`{${normalized[idx].toUpperCase()}}`);
        idx += 1;
      } else {
        idx += 1;
      }
    }
    if (parts.length === 0) return null;
    normalized = parts.join("");
  }

  const tokens = normalized.match(/\{[^}]+\}/g);
  if (!tokens || tokens.length === 0) return null;

  let generic = 0;
  const symbols = new Map<string, number>();
  for (const tok of tokens) {
    const inner = tok.slice(1, -1).trim().toUpperCase();
    if (/^\d+$/.test(inner)) {
      generic += Number(inner);
    } else if (inner.length > 0) {
      symbols.set(inner, (symbols.get(inner) ?? 0) + 1);
    }
  }
  return { generic, symbols };
}

function manaCostEquals(a: ParsedManaCost | null, b: ParsedManaCost | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.generic !== b.generic || a.symbols.size !== b.symbols.size) return false;
  for (const [sym, cnt] of a.symbols.entries()) {
    if (b.symbols.get(sym) !== cnt) return false;
  }
  return true;
}

/** True iff mana cost `a` is >= `b` in Scryfall's multiset partial order (null < {0} <= {1} <= {1}{W}). */
function manaCostGte(a: ParsedManaCost | null, b: ParsedManaCost | null): boolean {
  if (b === null) return true;
  if (a === null) return false;
  if (a.generic < b.generic) return false;
  for (const [sym, cnt] of b.symbols.entries()) {
    if ((a.symbols.get(sym) ?? 0) < cnt) return false;
  }
  return true;
}

function compareManaCost(
  cardCost: ParsedManaCost | null,
  op: string,
  queryCost: ParsedManaCost,
): boolean {
  if (op === "=" || op === "==") return manaCostEquals(cardCost, queryCost);
  if (op === "!=") return !manaCostEquals(cardCost, queryCost);
  if (op === ":" || op === ">=") return manaCostGte(cardCost, queryCost);
  if (op === ">") return manaCostGte(cardCost, queryCost) && !manaCostEquals(cardCost, queryCost);
  if (op === "<=") return manaCostGte(queryCost, cardCost);
  if (op === "<") return manaCostGte(queryCost, cardCost) && !manaCostEquals(cardCost, queryCost);
  return false;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function faceMatchesTypeToken(
  face: CardFactProfile["faces"][number],
  targetLower: string,
): boolean {
  for (const s of face.supertypes) if (s.toLowerCase() === targetLower) return true;
  for (const t of face.cardTypes) if (t.toLowerCase() === targetLower) return true;
  for (const st of face.subtypes) if (st.toLowerCase() === targetLower) return true;
  const normalizedLine = face.typeLine
    .toLowerCase()
    .replace(/[—–\-/]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const rx = new RegExp(`(?:^|\\s)${escapeRegExp(targetLower)}(?:\\s|$)`);
  return rx.test(normalizedLine);
}

function compareNumericStat(rawStat: string | null, op: string, target: number): TriState {
  if (rawStat === null || rawStat.trim() === "") return "false";
  const trimmed = rawStat.trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    return "unknown";
  }
  const num = Number(trimmed);
  if (op === "=" || op === ":") return num === target ? "true" : "false";
  if (op === "!=") return num !== target ? "true" : "false";
  if (op === "<") return num < target ? "true" : "false";
  if (op === "<=") return num <= target ? "true" : "false";
  if (op === ">") return num > target ? "true" : "false";
  if (op === ">=") return num >= target ? "true" : "false";
  return "unknown";
}

function parseColorSet(raw: string): Set<string> {
  const out = new Set<string>();
  const lower = raw.toLowerCase();
  if (lower === "c" || lower === "colorless") return out;
  for (const ch of raw.toUpperCase()) {
    if (MANA_COLOR_SET.has(ch)) out.add(ch);
  }
  return out;
}

function compareColorSet(
  actual: ReadonlySet<string>,
  op: string,
  query: ReadonlySet<string>,
  isColorlessQuery: boolean,
): boolean {
  if (isColorlessQuery) {
    if (op === "=" || op === ":" || op === "<=") return actual.size === 0;
    if (op === "!=" || op === ">") return actual.size > 0;
    if (op === ">=") return true;
    if (op === "<") return false;
  }
  const isSubset = [...actual].every((c) => query.has(c));
  const isSuperset = [...query].every((c) => actual.has(c));
  const isEqual = isSubset && isSuperset;
  if (op === "=") return isEqual;
  if (op === "!=") return !isEqual;
  if (op === "<=") return isSubset;
  if (op === "<") return isSubset && !isEqual;
  if (op === ":" || op === ">=") return isSuperset;
  if (op === ">") return isSuperset && !isEqual;
  return false;
}

function compileScryfallTerm(raw: string): {
  pred: (fact: CardFactProfile) => TriState;
  recognized: boolean;
  rawTerm: string;
} {
  const negated = raw.startsWith("-");
  const body = negated ? raw.slice(1) : raw;
  const unquote = (s: string) => s.replace(/^"(.*)"$/, "$1").toLowerCase();
  const wrapBool =
    (fn: (fact: CardFactProfile) => boolean): ((fact: CardFactProfile) => TriState) =>
    (fact) => {
      const val = fn(fact);
      return (negated ? !val : val) ? "true" : "false";
    };

  if (body.startsWith("!")) {
    const exact = unquote(body.slice(1));
    if (exact.length > 0) {
      return {
        pred: wrapBool(
          (fact) =>
            fact.name.toLowerCase() === exact ||
            fact.faces.some((f) => f.name.toLowerCase() === exact),
        ),
        recognized: true,
        rawTerm: raw,
      };
    }
  }

  const nameMatch = /^name(=|:)(.+)$/i.exec(body);
  if (nameMatch) {
    const op = nameMatch[1];
    const target = unquote(nameMatch[2]);
    return {
      pred: wrapBool((fact) =>
        op === "="
          ? fact.name.toLowerCase() === target ||
            fact.faces.some((f) => f.name.toLowerCase() === target)
          : fact.name.toLowerCase().includes(target) ||
            fact.faces.some((f) => f.name.toLowerCase().includes(target)),
      ),
      recognized: true,
      rawTerm: raw,
    };
  }

  const typeMatch = /^(?:t|type):(.+)$/i.exec(body);
  if (typeMatch) {
    const target = unquote(typeMatch[1]);
    return {
      pred: wrapBool((fact) => fact.faces.some((face) => faceMatchesTypeToken(face, target))),
      recognized: true,
      rawTerm: raw,
    };
  }

  const oracleMatch = /^(?:o|oracle|fo):(.+)$/i.exec(body);
  if (oracleMatch) {
    const phrase = unquote(oracleMatch[1]);
    return {
      pred: wrapBool((fact) =>
        fact.faces.some((face) => {
          const oracleLower = (face.oracleText ?? "").toLowerCase();
          return (
            oracleLower.includes(phrase) ||
            oracleLower.includes(phrase.replace(/~/g, face.name.toLowerCase()))
          );
        }),
      ),
      recognized: true,
      rawTerm: raw,
    };
  }

  const kwMatch = /^(?:kw|keyword):(.+)$/i.exec(body);
  if (kwMatch) {
    const kw = unquote(kwMatch[1]);
    return {
      pred: wrapBool((fact) => fact.keywords.some((k) => k.toLowerCase() === kw)),
      recognized: true,
      rawTerm: raw,
    };
  }

  const mvMatch = /^(?:mv|cmc)(!=|<=|>=|<|>|=|:)(\d+(?:\.\d+)?)$/i.exec(body);
  if (mvMatch) {
    const op = mvMatch[1];
    const threshold = Number(mvMatch[2]);
    return {
      pred: wrapBool((fact) => {
        if (op === "!=") return fact.manaValue !== threshold;
        if (op === "<=") return fact.manaValue <= threshold;
        if (op === "<") return fact.manaValue < threshold;
        if (op === ">=") return fact.manaValue >= threshold;
        if (op === ">") return fact.manaValue > threshold;
        return fact.manaValue === threshold;
      }),
      recognized: true,
      rawTerm: raw,
    };
  }

  const manaMatch = /^(?:m|mana)(!=|<=|>=|<|>|=|:)(.+)$/i.exec(body);
  if (manaMatch) {
    const op = manaMatch[1];
    const queryCost = parseManaCostString(unquote(manaMatch[2]));
    if (queryCost !== null) {
      return {
        pred: wrapBool((fact) => {
          const parsedFaceCosts = fact.faces.map((f) => parseManaCostString(f.manaCost));
          const castableCosts = parsedFaceCosts.filter((c): c is ParsedManaCost => c !== null);
          const costsToTest: Array<ParsedManaCost | null> =
            castableCosts.length > 0 ? castableCosts : [null];
          return costsToTest.some((cost) => compareManaCost(cost, op, queryCost));
        }),
        recognized: true,
        rawTerm: raw,
      };
    }
  }

  const statMatch =
    /^(power|pow|toughness|tou|loyalty|loy)(!=|<=|>=|<|>|=|:)(-?\d+(?:\.\d+)?)$/i.exec(body);
  if (statMatch) {
    const statKind = statMatch[1].toLowerCase();
    const op = statMatch[2];
    const target = Number(statMatch[3]);
    return {
      pred: (fact) => {
        const res = triOr(
          fact.faces.map((face) => {
            const rawStat = statKind.startsWith("p")
              ? face.power
              : statKind.startsWith("t")
                ? face.toughness
                : face.loyalty;
            return compareNumericStat(rawStat, op, target);
          }),
        );
        return negated ? triNot(res) : res;
      },
      recognized: true,
      rawTerm: raw,
    };
  }

  const idMatch = /^(?:id|ci|identity)(!=|<=|>=|<|>|=|:)([a-z]+)$/i.exec(body);
  if (idMatch) {
    const op = idMatch[1];
    const rawVal = idMatch[2];
    const isColorlessQuery = /^(?:c|colorless)$/i.test(rawVal);
    const querySet = parseColorSet(rawVal);
    return {
      pred: wrapBool((fact) =>
        compareColorSet(new Set(fact.colorIdentity), op, querySet, isColorlessQuery),
      ),
      recognized: true,
      rawTerm: raw,
    };
  }

  const colorMatch = /^(?:c|color)(!=|<=|>=|<|>|=|:)([a-z]+)$/i.exec(body);
  if (colorMatch) {
    const op = colorMatch[1];
    const rawVal = colorMatch[2];
    const isColorlessQuery = /^(?:c|colorless)$/i.test(rawVal);
    const querySet = parseColorSet(rawVal);
    return {
      pred: wrapBool((fact) => {
        const cardColors = new Set(fact.faces.flatMap((f) => f.colors));
        return compareColorSet(cardColors, op, querySet, isColorlessQuery);
      }),
      recognized: true,
      rawTerm: raw,
    };
  }

  const isMatch = /^is:([a-z-]+)$/i.exec(body);
  if (isMatch) {
    const prop = isMatch[1].toLowerCase();
    let fn: ((fact: CardFactProfile) => boolean) | null = null;
    if (prop === "permanent") {
      fn = (fact) =>
        fact.faces.some((f) => f.cardTypes.some((t) => PERMANENT_CARD_TYPES.has(t.toLowerCase())));
    } else if (prop === "spell" || prop === "nonland") {
      fn = (fact) => fact.faces.some((f) => !f.cardTypes.some((t) => t.toLowerCase() === "land"));
    } else if (prop === "commander") {
      fn = (fact) => fact.zone === "command";
    } else if (prop === "historic") {
      fn = (fact) =>
        fact.faces.some(
          (f) =>
            f.supertypes.some((s) => s.toLowerCase() === "legendary") ||
            f.cardTypes.some((t) => t.toLowerCase() === "artifact") ||
            f.subtypes.some((st) => st.toLowerCase() === "saga"),
        );
    } else if (prop === "noncreature") {
      fn = (fact) =>
        !fact.faces.some((f) => f.cardTypes.some((t) => t.toLowerCase() === "creature"));
    } else if (prop === "dfc" || prop === "transform") {
      fn = (fact) => fact.layout === "transform" || fact.layout === "modal_dfc";
    } else if (prop === "mdfc" || prop === "modal") {
      fn = (fact) => fact.layout === "modal_dfc";
    } else if (prop === "split") {
      fn = (fact) => fact.layout === "split";
    }
    if (fn) {
      return { pred: wrapBool(fn), recognized: true, rawTerm: raw };
    }
  }

  if (/^(?:legal|f|format):commander$/i.test(body)) {
    return { pred: wrapBool(() => true), recognized: true, rawTerm: raw };
  }

  return { pred: () => "unknown", recognized: false, rawTerm: raw };
}

function parseScryfallTemplateQuery(query: string): {
  evaluate: (fact: CardFactProfile) => TriState;
  recognizedCount: number;
  unrecognizedPredicates: string[];
} {
  const tokens = tokenizeScryfallQuery(query);
  let cursor = 0;
  let recognizedCount = 0;
  const unrecognizedSet = new Set<string>();

  const parseAtom = (): ((fact: CardFactProfile) => TriState) => {
    const tok = tokens[cursor];
    if (!tok) return () => "true";
    if (tok.type === "lparen" || tok.type === "neg-lparen") {
      const negate = tok.type === "neg-lparen";
      cursor += 1;
      const inner = parseOr();
      if (tokens[cursor]?.type === "rparen") cursor += 1;
      return negate ? (fact) => triNot(inner(fact)) : inner;
    }
    if (tok.type === "term") {
      cursor += 1;
      const compiled = compileScryfallTerm(tok.value);
      if (compiled.recognized) {
        recognizedCount += 1;
      } else {
        unrecognizedSet.add(compiled.rawTerm);
      }
      return compiled.pred;
    }
    cursor += 1;
    return () => "unknown";
  };

  const parseAnd = (): ((fact: CardFactProfile) => TriState) => {
    const parts: Array<(fact: CardFactProfile) => TriState> = [];
    while (cursor < tokens.length) {
      const t = tokens[cursor];
      if (t.type === "or" || t.type === "rparen") break;
      parts.push(parseAtom());
    }
    if (parts.length === 0) return () => "true";
    return (fact) => triAnd(parts.map((fn) => fn(fact)));
  };

  const parseOr = (): ((fact: CardFactProfile) => TriState) => {
    const branches: Array<(fact: CardFactProfile) => TriState> = [parseAnd()];
    while (cursor < tokens.length && tokens[cursor]?.type === "or") {
      cursor += 1;
      branches.push(parseAnd());
    }
    if (branches.length === 1) return branches[0];
    return (fact) => triOr(branches.map((fn) => fn(fact)));
  };

  const evaluate = parseOr();
  return {
    evaluate,
    recognizedCount,
    unrecognizedPredicates: [...unrecognizedSet].sort(),
  };
}

/**
 * Match a Commander Spellbook template requirement against pinned local deck facts
 * using parsed Scryfall query expressions with Kleene 3-valued logic (eliminating false positives
 * on unsupported external predicates like `otag:`) and normalized template naming fallback.
 */
function matchTemplateRequirement(
  requirement: {
    templateId: number;
    name: string;
    scryfallQuery: { status: "present" | "missing"; value?: string | null };
  },
  deckFacts: readonly CardFactProfile[],
): { matchedOracleIds: string[]; unrecognizedPredicates: string[]; matchBasis: string } {
  const query =
    requirement.scryfallQuery.status === "present"
      ? (requirement.scryfallQuery.value ?? "").trim()
      : "";
  const nameLower = requirement.name.toLowerCase();
  const parsed = query
    ? parseScryfallTemplateQuery(query)
    : {
        evaluate: () => "false" as TriState,
        recognizedCount: 0,
        unrecognizedPredicates: [] as string[],
      };

  const matched: CardFactProfile[] = [];
  for (const fact of deckFacts) {
    const front = fact.faces[0];
    if (!front) continue;
    if (query) {
      if (parsed.recognizedCount > 0 && parsed.evaluate(fact) === "true") {
        matched.push(fact);
      }
      continue;
    }

    const typeLower = front.typeLine.toLowerCase();
    const oracleLower = fact.faces
      .map((f) => f.oracleText ?? "")
      .join("\n")
      .toLowerCase();

    if (/sacrifice outlet|sac outlet/i.test(nameLower)) {
      if (/\bsacrifice\b[^.\n]*:/i.test(oracleLower)) matched.push(fact);
      continue;
    }
    if (/artifact/i.test(nameLower) && !typeLower.includes("artifact")) continue;
    if (/creature/i.test(nameLower) && !typeLower.includes("creature")) continue;
    if (/enchantment/i.test(nameLower) && !typeLower.includes("enchantment")) continue;
    if (/land/i.test(nameLower) && !typeLower.includes("land")) continue;
    if (
      /mana/i.test(nameLower) &&
      (fact.producedMana.length > 0 || /\badd \{/i.test(oracleLower))
    ) {
      matched.push(fact);
    }
  }

  return {
    matchedOracleIds: matched.map((m) => m.oracleId).sort(),
    unrecognizedPredicates: parsed.unrecognizedPredicates,
    matchBasis: query ? `scryfall-query:${query}` : `template-name:${requirement.name}`,
  };
}

function canSatisfyDistinctTemplateSlots(
  requirements: ReadonlyArray<{
    requiredQuantity: number;
    mustBeCommander: boolean;
    matchedOracleIds: readonly string[];
  }>,
  remainingCopies: ReadonlyMap<string, number>,
  remainingCommanderCopies: ReadonlyMap<string, number>,
): boolean {
  const slots: Array<{ candidates: string[]; mustBeCommander: boolean }> = [];
  for (const req of requirements) {
    const candidates = req.matchedOracleIds.filter((id) =>
      req.mustBeCommander
        ? (remainingCommanderCopies.get(id) ?? 0) > 0
        : (remainingCopies.get(id) ?? 0) > 0,
    );
    for (let i = 0; i < req.requiredQuantity; i += 1) {
      slots.push({ candidates, mustBeCommander: req.mustBeCommander });
    }
  }
  slots.sort((a, b) => a.candidates.length - b.candidates.length);

  const remTotal = new Map(remainingCopies);
  const remCmd = new Map(remainingCommanderCopies);

  const search = (slotIdx: number): boolean => {
    if (slotIdx >= slots.length) return true;
    const slot = slots[slotIdx];
    for (const oracleId of slot.candidates) {
      const availTotal = remTotal.get(oracleId) ?? 0;
      const availCmd = remCmd.get(oracleId) ?? 0;
      if (availTotal <= 0) continue;
      if (slot.mustBeCommander && availCmd <= 0) continue;

      remTotal.set(oracleId, availTotal - 1);
      if (slot.mustBeCommander) {
        remCmd.set(oracleId, availCmd - 1);
      } else if (availCmd > availTotal - 1) {
        remCmd.set(oracleId, availTotal - 1);
      }

      if (search(slotIdx + 1)) return true;

      remTotal.set(oracleId, availTotal);
      remCmd.set(oracleId, availCmd);
    }
    return false;
  };

  return search(0);
}

export function validateExternalComboSnapshotIntegrity(rawSource: unknown) {
  const source = externalComboProcedureSnapshotSchema.parse(rawSource);
  if (
    hash(source.procedures) !== source.contentHash ||
    new Set(source.procedures.map((p) => p.recordId)).size !== source.procedures.length
  ) {
    throw new Error("External combo procedure snapshot content/hash/record identity mismatch.");
  }
  const endpoint = new URL(source.sourceQuery.endpoint);
  if (
    endpoint.protocol !== "https:" ||
    endpoint.hostname !== "backend.commanderspellbook.com" ||
    !/^\/find-my-combos\/?$/.test(endpoint.pathname)
  ) {
    throw new Error(
      "Procedure snapshots must come from the explicit deck-bound authorized source endpoint.",
    );
  }
  for (const procedure of source.procedures) {
    validateComboSourceProcedure(procedure);
    if (
      procedure.provenance.apiSchemaSha256 !== source.apiSchemaSha256 ||
      procedure.provenance.responseSha256 !== source.sourceQuery.responseHash
    ) {
      throw new Error("External combo source response/schema provenance mismatch.");
    }
  }
  return source;
}

/**
 * D-13@2.2.0: Retrieve known combos from an integrity-verified external snapshot, supporting exact `uses`
 * AND `requires` template instantiation with Kleene 3-valued Scryfall evaluation, `mustBeCommander` enforcement,
 * face-index bounds validation, and exact multi-template distinct-copy matching.
 */
export function retrieveComboCandidatesV3(
  snapshot: ResolvedDeckSnapshot,
  cardFacts: readonly CardFactProfile[],
  rawSource: unknown,
): D13RetrievalV3Result {
  const deck = d13DeckIdentitySchema.parse(createD13DeckIdentity(snapshot));
  const source = validateExternalComboSnapshotIntegrity(rawSource);
  if (deck.snapshotHash !== source.sourceDeckSnapshotHash) {
    throw new Error("Combo source was captured for a different deck snapshot.");
  }

  const factByOracle = new Map(cardFacts.map((f) => [f.oracleId, f]));
  const byOracle = new Map<
    string,
    { oracleId: string; name: string; quantity: number; commanderQuantity: number }
  >();
  for (const card of deck.cards) {
    const existing = byOracle.get(card.oracleId);
    if (existing && existing.name !== card.name) {
      throw new Error("Conflicting local Oracle names in the pinned snapshot.");
    }
    byOracle.set(card.oracleId, {
      oracleId: card.oracleId,
      name: card.name,
      quantity: card.quantity + (existing?.quantity ?? 0),
      commanderQuantity:
        (card.zone === "command" ? card.quantity : 0) + (existing?.commanderQuantity ?? 0),
    });
  }

  const candidates: z.infer<typeof comboCandidateV3Schema>[] = [];
  const excludedTemplates: D13RetrievalV3Result["excludedTemplates"] = [];

  for (const procedure of source.procedures) {
    if (procedure.requires.status === "missing") {
      throw new Error(`Source template requirements are missing: ${procedure.recordId}.`);
    }

    const components = procedure.uses.map((use) => {
      const sourceOracleId = use.oracleId.status === "present" ? use.oracleId.value : null;
      let matches =
        sourceOracleId !== null
          ? [...byOracle.values()].filter((c) => c.oracleId === sourceOracleId)
          : [...byOracle.values()].filter((c) => c.name === use.name);
      if (sourceOracleId === null && matches.length === 0) {
        matches = [...byOracle.values()].filter((c) => {
          const fact = factByOracle.get(c.oracleId);
          return fact?.faces[0]?.name === use.name;
        });
      }
      if (matches.length !== 1) {
        throw new Error(
          `Known source component identity is absent or ambiguous: ${procedure.recordId}/${use.name}.`,
        );
      }
      const card = matches[0];
      if (
        card.quantity < use.quantity ||
        (use.mustBeCommander.status === "present" &&
          use.mustBeCommander.value &&
          card.commanderQuantity < use.quantity)
      ) {
        throw new Error(
          `Known source component quantity/command requirement not met: ${procedure.recordId}/${use.name}.`,
        );
      }
      const fact = factByOracle.get(card.oracleId);
      const usedFaceIndex =
        use.usedFace.status === "present" && use.usedFace.value !== null
          ? use.usedFace.value - 1
          : null;
      if (
        !fact ||
        (usedFaceIndex !== null && !fact.faces.some((face) => face.faceIndex === usedFaceIndex))
      ) {
        throw new Error(
          `Combo component has no pinned face: ${procedure.recordId}/${card.oracleId}.`,
        );
      }
      return {
        oracleId: card.oracleId,
        name: card.name,
        sourceName: use.name,
        requiredQuantity: use.quantity,
        sourceUsedFace: use.usedFace,
        sourceZoneLocations: use.zoneLocations,
        sourceMustBeCommander: use.mustBeCommander,
      };
    });

    if (new Set(components.map((c) => c.oracleId)).size !== components.length) {
      throw new Error(`Known source repeats a component identity: ${procedure.recordId}.`);
    }

    const remainingCopies = new Map<string, number>();
    const remainingCommanderCopies = new Map<string, number>();
    for (const card of byOracle.values()) {
      remainingCopies.set(card.oracleId, card.quantity);
      remainingCommanderCopies.set(card.oracleId, card.commanderQuantity);
    }
    for (const comp of components) {
      const rem = (remainingCopies.get(comp.oracleId) ?? 0) - comp.requiredQuantity;
      remainingCopies.set(comp.oracleId, Math.max(0, rem));
      const cmdRem = remainingCommanderCopies.get(comp.oracleId) ?? 0;
      const mustBeCmd =
        comp.sourceMustBeCommander.status === "present" && comp.sourceMustBeCommander.value;
      remainingCommanderCopies.set(
        comp.oracleId,
        mustBeCmd
          ? Math.max(0, cmdRem - comp.requiredQuantity)
          : Math.min(cmdRem, Math.max(0, rem)),
      );
    }

    const templateEvaluations = procedure.requires.value.map((req) => {
      const reqMustBeCommander =
        req.mustBeCommander.status === "present" && req.mustBeCommander.value;
      const eligibleFacts = cardFacts.filter((f) => {
        if ((remainingCopies.get(f.oracleId) ?? 0) <= 0) return false;
        if (reqMustBeCommander && (remainingCommanderCopies.get(f.oracleId) ?? 0) <= 0)
          return false;
        return true;
      });
      const matched = matchTemplateRequirement(req, eligibleFacts);
      const totalCopies = matched.matchedOracleIds.reduce(
        (sum, id) =>
          sum +
          (reqMustBeCommander
            ? (remainingCommanderCopies.get(id) ?? 0)
            : (remainingCopies.get(id) ?? 0)),
        0,
      );
      return {
        reqMustBeCommander,
        unrecognizedPredicates: matched.unrecognizedPredicates,
        binding: {
          templateId: req.templateId,
          templateName: req.name,
          requiredQuantity: req.quantity,
          bindingStatus:
            totalCopies >= req.quantity ? ("matched" as const) : ("unmatched" as const),
          matchedOracleIds: matched.matchedOracleIds,
          matchBasis: matched.matchBasis,
          ...(matched.unrecognizedPredicates.length > 0
            ? { unrecognizedPredicates: matched.unrecognizedPredicates }
            : {}),
        },
      };
    });

    const templateBindings = templateEvaluations.map((e) => e.binding);
    const missing = templateBindings
      .filter((b) => b.bindingStatus === "unmatched")
      .map((b) => b.templateName);
    const allUnrecognized = [
      ...new Set(templateEvaluations.flatMap((e) => e.unrecognizedPredicates)),
    ].sort();

    if (missing.length > 0) {
      excludedTemplates.push({
        sourceRecordId: procedure.recordId,
        missingTemplateNames: missing,
        ...(allUnrecognized.length > 0 ? { unrecognizedPredicates: allUnrecognized } : {}),
      });
      continue;
    }

    if (
      templateEvaluations.length > 1 &&
      !canSatisfyDistinctTemplateSlots(
        templateEvaluations.map((e) => ({
          requiredQuantity: e.binding.requiredQuantity,
          mustBeCommander: e.reqMustBeCommander,
          matchedOracleIds: e.binding.matchedOracleIds,
        })),
        remainingCopies,
        remainingCommanderCopies,
      )
    ) {
      excludedTemplates.push({
        sourceRecordId: procedure.recordId,
        missingTemplateNames: templateBindings.map((b) => b.templateName),
        exclusionReason: "insufficient-distinct-copies",
        ...(allUnrecognized.length > 0 ? { unrecognizedPredicates: allUnrecognized } : {}),
      });
      continue;
    }

    const identity = {
      deckSnapshotHash: deck.snapshotHash,
      sourceContentHash: source.contentHash,
      sourceRecordId: procedure.recordId,
      procedureContentHash: procedure.contentHash,
      componentOracleIds: components.map((c) => c.oracleId),
      templateBindings,
    };

    candidates.push(
      comboCandidateV3Schema.parse({
        schemaVersion: "ComboCandidate@3",
        candidateId: `combo-candidate:${hash(identity)}`,
        deckSnapshotHash: deck.snapshotHash,
        sourceId: source.sourceId,
        sourceSnapshotVersion: source.sourceSnapshotVersion,
        sourceContentHash: source.contentHash,
        sourceRecordId: procedure.recordId,
        sourceLicense: source.license,
        sourceProcedure: procedure,
        components,
        templateBindings,
        verification: "candidate-not-rule-verified",
        evidence: {
          sourceId: source.sourceId,
          responseHash: source.sourceQuery.responseHash,
          locator: procedure.provenance.responsePointer,
          sourceEvidenceHash: procedure.sourceEvidenceHash,
        },
      }),
    );
  }

  return d13RetrievalV3ResultSchema.parse({
    schemaVersion: "D13ComboRetrievalV3@1",
    nodeVersion: D13_RETRIEVAL_V3_VERSION,
    deckSnapshotHash: deck.snapshotHash,
    candidates: candidates.sort((a, b) => a.sourceRecordId.localeCompare(b.sourceRecordId)),
    excludedTemplates: excludedTemplates.sort((a, b) =>
      a.sourceRecordId.localeCompare(b.sourceRecordId),
    ),
  });
}

const comboOutletSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("game-end"),
    stepKeys: z.array(text).min(1).max(32),
    outcome: z.enum(["you-win", "all-opponents-lose"]),
    description: text,
  }),
  z.strictObject({
    kind: z.literal("sustained-restriction"),
    stepKeys: z.array(text).min(1).max(32),
    affected: text,
    scope: text,
    maintenance: text,
  }),
  z.strictObject({
    kind: z.literal("repeatable-resource"),
    stepKeys: z.array(text).min(1).max(32),
    resource: text,
    netPerCycle: z.number().int().positive(),
  }),
  z.strictObject({
    kind: z.literal("finite-benefit"),
    stepKeys: z.array(text).min(1).max(32),
    description: text,
    limit: text,
  }),
]);

/**
 * Embedded schema hint shipped inside `m2-s23-request.json` so semantic workers never suffer
 * prompt drift on `comboOutletSchema` discriminated-union shapes or `prerequisiteBucket` enums.
 */
export const S23_OUTPUT_FORMAT_NOTE =
  "Return valid 2-space indented JSON (no extra keys, no markdown fences) matching outputSchemaHint exactly. Pick outlets[] items strictly from the 4 discriminated-union kinds (game-end, sustained-restriction, repeatable-resource, finite-benefit).";

export const S23_OUTPUT_SCHEMA_HINT = {
  schemaVersion: "S23DevResponsePackage@1",
  executionKind: "agent-simulated-combo-audit",
  requestHash: "<exact requestHash from m2-s23-request.json>",
  agentId: "subagent-flash-s23-<sampleId>",
  modelLabel: "subagent-flash",
  completedAt: "<ISO-8601 with offset>",
  assessments: [
    {
      candidateId: "<exact candidates[].candidateId>",
      verdict: "supported | rejected | unresolved",
      gaps: ["optional concrete rules/setup gaps; empty array if none"],
      blockingGaps: ["optional hard rules contradictions; omit or empty array if none"],
      prerequisiteBucket:
        "none | standard-resource-setup | external-opponent-dependent | incomplete-loop-needs-in-deck-outlet",
      outlets: [
        "Pick ONLY from these 4 exact discriminated-union shapes (no extra keys):",
        {
          kind: "game-end",
          stepKeys: ["s1"],
          outcome: "you-win | all-opponents-lose",
          description: "<how the combo ends the game>",
        },
        {
          kind: "sustained-restriction",
          stepKeys: ["s1"],
          affected: "<affected players/objects>",
          scope: "<what is restricted>",
          maintenance: "<upkeep/ongoing maintenance>",
        },
        {
          kind: "repeatable-resource",
          stepKeys: ["s1"],
          resource: "<mana/tokens/storm/triggers/etc.>",
          netPerCycle: 1,
        },
        {
          kind: "finite-benefit",
          stepKeys: ["s1"],
          description: "<bounded payoff>",
          limit: "<what bounds it>",
        },
      ],
      components: ["<exact participating deck oracleIds>"],
      templateOracleIds: ["<optional matched template oracleIds>"],
      stepKinds: ["<ordered step labels>"],
      netResourceDirections: [
        { resource: "<resource>", direction: "positive | neutral | negative | conditional" },
      ],
    },
  ],
} as const;

export const comboAssessmentV2InputSchema = z.strictObject({
  candidateId: text,
  verdict: z.enum(["supported", "rejected", "unresolved"]),
  gaps: z.array(z.string()),
  blockingGaps: z.array(z.string()).optional(),
  prerequisiteBucket: comboPrerequisiteBucketSchema.optional(),
  outlets: z.array(comboOutletSchema).max(16),
  components: z.array(text).min(1),
  templateOracleIds: z.array(text).optional(),
  stepKinds: z.array(text),
  netResourceDirections: z.array(z.strictObject({ resource: text, direction: text })),
});

export type ComboAssessmentV2Input = {
  candidateId: string;
  verdict: "supported" | "rejected" | "unresolved";
  gaps: string[];
  blockingGaps?: string[];
  prerequisiteBucket?: ComboPrerequisiteBucket;
  outlets: ComboOutlet[];
  components: string[];
  templateOracleIds?: string[];
  stepKinds: string[];
  netResourceDirections: Array<{ resource: string; direction: string }>;
};

const HARD_BLOCKING_GAP_RX =
  /\b(?:rules?\s+contradiction|does\s+not\s+work\s+under\s+(?:the\s+)?rules|cannot\s+trigger|illegal\s+target|missing\s+(?:required\s+)?(?:combo\s+)?piece\s+not\s+in\s+(?:the\s+)?deck|card\s+not\s+in\s+(?:the\s+)?deck|outside\s+the\s+deck)\b/i;

const EXTERNAL_OPPONENT_GAP_RX =
  /\b(?:opponent['’]s\s+hand|opponents?\s+(?:have|has|having|control|controls|controlling|cast|casts|casting|hold|holds|holding|own|owns|owning|need|must)|an?\s+opponent(?:\s+to\s+(?:have|control|cast|own|hold)|\s+(?:having|controlling|casting|holding|owning))|target\s+opponent\s+(?:has|having)\s+\d+|opponent-controlled|table-state|another\s+player['’]s\s+(?:hand|board|graveyard|creature|permanent))\b/i;

const MANDATORY_DRAW_LOOP_RX =
  /\b(?:mandatory\s+(?:infinite\s+)?loop|ends?\s+the\s+game\s+in\s+a\s+draw|draws?\s+the\s+game|loop-?breaker|unbounded\s+mandatory\s+trigger|cr\s*104\.4b|cr\s*729\.4)\b/i;

const INCOMPLETE_LOOP_OUTLET_GAP_RX =
  /\b(?:additional\s+(?:3rd|third)\s+card|(?:needs?|requires?)\s+(?:an?\s+)?(?:additional\s+)?(?:in-deck\s+)?(?:loop-?breaker|outlet|payoff|instant-speed\s+removal|stack-speed\s+(?:payoff|outlet|win)))\b/i;

const DIRECT_WIN_PRODUCE_RX =
  /\b(?:infinite|near-infinite)\s+(?:damage|life\s+loss|mill)\b(?!\s+self)|\b(?:opponents?\s+lose|each\s+opponent\s+loses|you\s+win\s+the\s+game)\b/i;

const STANDARD_RESOURCE_SETUP_GAP_RX =
  /\b(?:graveyard|escape\s+fuel|cards?\s+in\s+(?:your\s+)?(?:graveyard|hand|library)|remaining\s+library|lands?\s+(?:that\s+can\s+tap|producing)|initial\s+mana|floating\s+mana|storm\s+count|creatures?\s+you\s+control)\b/i;

/**
 * E1: Unified 3-bucket combo prerequisite taxonomy flowing through S-23 -> A-31/A-32 -> D-14 -> P-51:
 * 1. `external-opponent-dependent`: requires opponent hand/board state (e.g. Jeska's Will + Reiterate).
 * 2. `incomplete-loop-needs-in-deck-outlet`: mandatory 2-card draw loop (CR 104.4b/729.4) or non-winning loop
 *    explicitly needing an additional in-deck outlet/breaker (e.g. Ghostly Dancers + Secret Arcade).
 *    NEVER misclassifies voluntary library-bounded game-winning combos (`Near-infinite mill`, e.g. Underworld Breach + Brain Freeze)!
 * 3. `standard-resource-setup`: standard in-game fuel/mana/graveyard setup (e.g. Underworld Breach escape fuel).
 */
export function classifyComboPrerequisiteBucket(params: {
  gaps: readonly string[];
  descriptionText?: string | null;
  produces?: readonly string[];
}): ComboPrerequisiteBucket {
  const producesText = (params.produces ?? []).join(" ; ");
  const gapText = params.gaps.join(" ").trim();
  const combined = [gapText, params.descriptionText ?? "", producesText].join(" ").trim();
  if (!gapText && !combined) return "none";

  // 1. Mandatory CR 104.4b / 729.4 draw loops always require an additional in-deck breaker/outlet.
  if (
    MANDATORY_DRAW_LOOP_RX.test(gapText) ||
    /\bends?\s+the\s+game\s+in\s+a\s+draw\b/i.test(combined)
  ) {
    return "incomplete-loop-needs-in-deck-outlet";
  }
  // 2. Non-winning loops whose gap explicitly states they need an extra in-deck outlet/payoff to win
  //    (do NOT trigger on direct-win Spellbook produces like "Near-infinite mill" for Underworld Breach + Brain Freeze!).
  const hasDirectWinProduce = DIRECT_WIN_PRODUCE_RX.test(producesText);
  if (!hasDirectWinProduce && INCOMPLETE_LOOP_OUTLET_GAP_RX.test(gapText)) {
    return "incomplete-loop-needs-in-deck-outlet";
  }
  // 3. Opponent / table-state prerequisites.
  if (EXTERNAL_OPPONENT_GAP_RX.test(gapText)) {
    return "external-opponent-dependent";
  }
  if (gapText.length > 0 && STANDARD_RESOURCE_SETUP_GAP_RX.test(gapText)) {
    return "standard-resource-setup";
  }
  return gapText.length > 0 ? "standard-resource-setup" : "none";
}

/** True iff Spellbook `produces` describes a direct game-ending win output (including finite-library "Near-infinite mill/damage/life loss"). */
export function isDirectWinComboProduce(produces: readonly string[]): boolean {
  return DIRECT_WIN_PRODUCE_RX.test(produces.join(" ; "));
}

/**
 * G3: Estimate exact combo startup mana cost from Spellbook `manaNeeded` or component face costs.
 * For Split/Room cards (e.g., Secret Arcade // Dusty Parlor), matches the SPECIFIC half referenced
 * by the combo procedure (`Secret Arcade` = {3}{W}{W} -> 5 MV) instead of blindly taking the cheaper unrelated door!
 */
export function estimateComboComponentManaV2(
  componentFacts: ReadonlyArray<CardFactProfile>,
  sourceProcedure?: {
    manaNeeded?: string | null;
    description?: string | readonly string[] | null;
    uses?: ReadonlyArray<{ cardName?: string; name?: string }>;
  } | null,
): number {
  const manaNeeded = sourceProcedure?.manaNeeded?.trim() ?? "";
  if (manaNeeded) {
    const parsed = computeManaCostMv(manaNeeded);
    if (parsed > 0) return parsed;
  }

  const procText = [
    Array.isArray(sourceProcedure?.description)
      ? sourceProcedure.description.join(" ")
      : (sourceProcedure?.description ?? ""),
    ...(sourceProcedure?.uses ?? []).map((u) => u.cardName ?? u.name ?? ""),
  ]
    .join(" ")
    .toLowerCase();

  let total = 0;
  for (const fact of componentFacts) {
    if (fact.faces[0]?.cardTypes.includes("Land")) continue;
    if (fact.layout === "split" && fact.faces.length >= 2) {
      const mentionedFaces = fact.faces.filter((f) => {
        const fn = f.name.trim().toLowerCase();
        return fn.length >= 3 && procText.includes(fn);
      });
      if (mentionedFaces.length > 0) {
        total += mentionedFaces.reduce((s, f) => s + computeManaCostMv(f.manaCost), 0);
        continue;
      }
    }
    total += getEffectiveCastableCost(fact).manaValue;
  }
  return Math.max(0, Math.round(total));
}

/**
 * S-23@4.2.0 assessment helper: enforces strict runtime schema, outlet presence on `supported`,
 * non-empty gap honesty on `unresolved`, explicit/rule-contradiction blocking classification,
 * and unified E1 3-bucket prerequisite classification.
 */
export function valueComboAssessmentV2(
  rawReview: ComboAssessmentV2Input,
  context?: { produces?: readonly string[] },
) {
  const review = comboAssessmentV2InputSchema.parse(rawReview);
  const gaps = [...new Set(review.gaps.map((g) => g.trim()).filter((g) => g.length > 0))];
  const blockingGaps = [
    ...new Set((review.blockingGaps ?? []).map((g) => g.trim()).filter((g) => g.length > 0)),
  ];
  const components = [...new Set(review.components)].sort();
  const templateOracleIds = [...new Set(review.templateOracleIds ?? [])].sort();
  const produces = context?.produces ?? [];
  const outletSet = new Set<ComboOutlet["kind"]>(review.outlets.map((o) => o.kind));
  // Direct game-ending Spellbook produces (including finite-library "Near-infinite mill / damage / life loss"
  // such as Underworld Breach + Brain Freeze) MUST NOT be undervalued as 1-point `finite-benefit`.
  if (review.verdict !== "rejected" && produces.length > 0 && isDirectWinComboProduce(produces)) {
    outletSet.add("game-end");
  }
  const outletKinds = [...outletSet].sort() as Array<ComboOutlet["kind"]>;

  if (review.verdict === "supported" && outletKinds.length === 0) {
    throw new Error(
      `Supported combo assessment requires at least one outlet: ${review.candidateId}.`,
    );
  }

  const outletMax = outletKinds.length
    ? (Math.max(...outletKinds.map((k) => comboOutletValuePolicy.values[k])) as 1 | 2 | 3 | 4)
    : null;

  const hasHardBlockingGap =
    blockingGaps.length > 0 || gaps.some((g) => HARD_BLOCKING_GAP_RX.test(g));

  // Unresolved assessments with NO declared gaps cannot claim `gapSeverity: "none"` or speculative conditional credit.
  const unresolvedWithoutGaps = review.verdict === "unresolved" && gaps.length === 0;

  const isBlocking =
    review.verdict === "rejected" ||
    outletMax === null ||
    hasHardBlockingGap ||
    unresolvedWithoutGaps;

  const baseValue =
    review.verdict === "supported" && gaps.length === 0 && !isBlocking ? outletMax : null;

  const gapSeverity = isBlocking
    ? ("blocking" as const)
    : review.verdict === "supported" && gaps.length === 0
      ? ("none" as const)
      : ("resolvable-in-module3" as const);

  const conditionalBaseValue = gapSeverity === "blocking" ? null : outletMax;
  const derivedBucket = classifyComboPrerequisiteBucket({ gaps, produces });
  const prerequisiteBucket: ComboPrerequisiteBucket = review.prerequisiteBucket
    ? derivedBucket === "incomplete-loop-needs-in-deck-outlet" ||
      derivedBucket === "external-opponent-dependent"
      ? review.prerequisiteBucket === "external-opponent-dependent" ||
        review.prerequisiteBucket === "incomplete-loop-needs-in-deck-outlet"
        ? review.prerequisiteBucket
        : derivedBucket
      : review.prerequisiteBucket
    : derivedBucket;

  return {
    ...review,
    gaps,
    components,
    templateOracleIds,
    outletKinds,
    baseValue,
    conditionalBaseValue,
    gapSeverity,
    prerequisiteBucket,
  };
}

/**
 * Structural combo route grouping (including canonical template pools and deterministic
 * net-resource ordering) plus full core/cross-role/template component overlap detection.
 */
export function groupComboRoutesV2(
  rows: ReadonlyArray<{
    candidateId: string;
    gapSeverity: "none" | "resolvable-in-module3" | "blocking";
    components: readonly string[];
    templateOracleIds?: readonly string[];
    stepKinds: readonly string[];
    netResourceDirections: ReadonlyArray<{ resource: string; direction: string }>;
    outlets: ReadonlyArray<{ kind: ComboOutlet["kind"] }>;
    conditionalBaseValue: number | null;
  }>,
) {
  const groups = new Map<
    string,
    {
      routeId: string;
      components: string[];
      templateOracleIds: string[];
      candidateIds: string[];
      maxConditionalValue: number | null;
    }
  >();

  for (const row of rows) {
    if (row.gapSeverity === "blocking") continue;
    const components = [...new Set(row.components)].sort();
    const templateOracleIds = [...new Set(row.templateOracleIds ?? [])].sort();
    const canonicalNetResources = [
      ...new Map(
        row.netResourceDirections.map((nr) => [
          `${nr.resource}::${nr.direction}`,
          { resource: nr.resource, direction: nr.direction },
        ]),
      ).values(),
    ].sort(
      (a, b) => a.resource.localeCompare(b.resource) || a.direction.localeCompare(b.direction),
    );

    const structuralSig = {
      components,
      templateOracleIds,
      stepKinds: [...row.stepKinds],
      netResourceDirections: canonicalNetResources,
      outletKinds: [...new Set(row.outlets.map((o) => o.kind))].sort(),
    };
    const routeId = `combo-route-v2:${hash(structuralSig)}`;
    const group = groups.get(routeId);
    if (group) {
      if (!group.candidateIds.includes(row.candidateId)) {
        group.candidateIds.push(row.candidateId);
      }
      if (row.conditionalBaseValue !== null) {
        group.maxConditionalValue = Math.max(
          group.maxConditionalValue ?? 0,
          row.conditionalBaseValue,
        );
      }
    } else {
      groups.set(routeId, {
        routeId,
        components,
        templateOracleIds,
        candidateIds: [row.candidateId],
        maxConditionalValue: row.conditionalBaseValue,
      });
    }
  }

  const routes = [...groups.values()]
    .map((r) => ({ ...r, candidateIds: [...new Set(r.candidateIds)].sort() }))
    .sort((a, b) => a.routeId.localeCompare(b.routeId));

  const overlaps: Array<{
    routes: [string, string];
    sharedOracleIds: string[];
    sharedRole: "core-component" | "template-or-mana";
  }> = [];

  for (let i = 0; i < routes.length; i += 1) {
    for (let j = i + 1; j < routes.length; j += 1) {
      const left = routes[i],
        right = routes[j];
      const leftCore = new Set(left.components);
      const rightCore = new Set(right.components);
      const leftTpl = new Set(left.templateOracleIds);
      const rightTpl = new Set(right.templateOracleIds);

      const sharedCore = left.components.filter((id) => rightCore.has(id));
      const sharedLeftCoreRightTpl = left.components.filter((id) => rightTpl.has(id));
      const sharedRightCoreLeftTpl = right.components.filter((id) => leftTpl.has(id));
      const sharedTemplate = left.templateOracleIds.filter((id) => rightTpl.has(id));

      const sharedOracleIds = [
        ...new Set([
          ...sharedCore,
          ...sharedLeftCoreRightTpl,
          ...sharedRightCoreLeftTpl,
          ...sharedTemplate,
        ]),
      ].sort();

      if (sharedOracleIds.length > 0) {
        // Cross-role sharing counts as core-component if both sides require it as core OR one side's core is the other side's sole template match.
        const soleTemplateCrossHit =
          (sharedLeftCoreRightTpl.length > 0 &&
            right.templateOracleIds.length === sharedLeftCoreRightTpl.length) ||
          (sharedRightCoreLeftTpl.length > 0 &&
            left.templateOracleIds.length === sharedRightCoreLeftTpl.length);
        overlaps.push({
          routes: [left.routeId, right.routeId],
          sharedOracleIds,
          sharedRole:
            sharedCore.length > 0 || soleTemplateCrossHit ? "core-component" : "template-or-mana",
        });
      }
    }
  }

  return {
    schemaVersion: "ComboRouteCandidates@2" as const,
    routes,
    overlaps,
  };
}

/**
 * S-23@4.1.0 unified runner: enforces 1-to-1 bijection between D-13 candidates and assessments,
 * verifies component/template identity alignment against D-13, values each candidate, and groups routes.
 */
export function assessComboCandidatesV2(
  retrieval: D13RetrievalV3Result,
  rawAssessments: readonly ComboAssessmentV2Input[],
) {
  const candidateById = new Map(retrieval.candidates.map((c) => [c.candidateId, c]));
  const seenIds = new Set<string>();

  if (retrieval.candidates.length === 0) {
    if (rawAssessments.length > 0) {
      throw new Error("Received combo assessments for a zero-candidate retrieval.");
    }
    return {
      retrieval,
      assessments: [],
      routeGroups: {
        schemaVersion: "ComboRouteCandidates@2" as const,
        routes: [],
        overlaps: [],
      },
    };
  }

  for (const raw of rawAssessments) {
    if (!candidateById.has(raw.candidateId)) {
      throw new Error(
        `Unknown combo assessment candidateId outside D-13 retrieval: ${raw.candidateId}.`,
      );
    }
    if (seenIds.has(raw.candidateId)) {
      throw new Error(`Duplicate combo assessment candidateId: ${raw.candidateId}.`);
    }
    seenIds.add(raw.candidateId);

    const candidate = candidateById.get(raw.candidateId)!;
    const expectedComponents = [...new Set(candidate.components.map((c) => c.oracleId))].sort();
    const actualComponents = [...new Set(raw.components)].sort();
    if (
      expectedComponents.length !== actualComponents.length ||
      expectedComponents.some((id, idx) => id !== actualComponents[idx])
    ) {
      throw new Error(`Combo assessment component set mismatch for candidate: ${raw.candidateId}.`);
    }

    const allowedTemplateIds = new Set(
      candidate.templateBindings.flatMap((b) => b.matchedOracleIds),
    );
    const foreignTemplates = (raw.templateOracleIds ?? []).filter(
      (id) => !allowedTemplateIds.has(id),
    );
    if (foreignTemplates.length > 0) {
      throw new Error(
        `Combo assessment references template Oracle outside D-13 bindings: ${raw.candidateId}.`,
      );
    }
  }

  if (seenIds.size !== retrieval.candidates.length) {
    throw new Error(
      `Incomplete combo assessment inventory: expected ${retrieval.candidates.length}, received ${seenIds.size}.`,
    );
  }

  const valued = rawAssessments.map((raw) => {
    const cand = candidateById.get(raw.candidateId);
    const produces =
      cand?.sourceProcedure.produces.status === "present"
        ? cand.sourceProcedure.produces.value.map((p) => p.name)
        : [];
    return valueComboAssessmentV2(raw, { produces });
  });
  const routeGroups = groupComboRoutesV2(valued);

  return {
    retrieval,
    evaluationMode: "llm-reviewed-legacy" as const,
    assessments: valued
      .map(
        ({
          candidateId,
          verdict,
          gaps,
          baseValue,
          conditionalBaseValue,
          gapSeverity,
          outletKinds,
          prerequisiteBucket,
        }) => ({
          candidateId,
          verdict,
          gaps,
          baseValue,
          conditionalBaseValue,
          gapSeverity,
          prerequisiteBucket,
          ...(outletKinds.length > 0 ? { outletKinds } : {}),
        }),
      )
      .sort((a, b) => a.candidateId.localeCompare(b.candidateId)),
    routeGroups,
  };
}

function splitNonEmptyPrereqLines(textValue: string): string[] {
  return textValue
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/**
 * S-23@5.0.0 fully deterministic combo valuation and route grouping (zero LLM calls).
 *
 * Consumes official Commander Spellbook procedure + optional V2 metadata (`bracketTag`,
 * `manaValueNeeded`, `produces[].feature.{id, name, status, uncountable}`) and scores each
 * candidate using `ComboFeatureScorePolicy@1` (Headroom Noisy-OR over the 64-feature pilot table
 * + conservative status fallback for uncatalogued features).
 */
export function evaluateCombosDeterministicallyV3(
  retrieval: D13RetrievalV3Result,
  rawSpellbookMetadata?: SpellbookVariantMetadataSnapshot | null,
) {
  const spellbookMetadata = rawSpellbookMetadata
    ? validateSpellbookMetadataSnapshotIntegrity(rawSpellbookMetadata, retrieval.deckSnapshotHash)
    : null;

  if (retrieval.candidates.length === 0) {
    return {
      retrieval,
      evaluationMode: "deterministic-spellbook-v1" as const,
      scoringPolicyVersion: COMBO_FEATURE_SCORE_POLICY_VERSION,
      assessments: [],
      routeGroups: {
        schemaVersion: "ComboRouteCandidates@2" as const,
        routes: [],
        overlaps: [],
      },
    };
  }

  type EvaluatedDeterministicRow = {
    candidateId: string;
    verdict: "supported" | "rejected" | "unresolved";
    gaps: string[];
    baseValue: number | null;
    conditionalBaseValue: number | null;
    gapSeverity: "none" | "resolvable-in-module3" | "blocking";
    prerequisiteBucket: ComboPrerequisiteBucket;
    outletKinds: ComboOutlet["kind"][];
    bracketTag: SpellbookBracketTag | null;
    manaValueNeeded: number | null;
    helperOnly: boolean;
    mandatoryDraw: boolean;
    helperTriggerKinds: HelperTriggerKind[];
    featureScoreBreakdown: ComboFeatureScoreBreakdown;
    components: string[];
    templateOracleIds: string[];
    stepKinds: string[];
    netResourceDirections: Array<{ resource: string; direction: string }>;
    outlets: Array<{ kind: ComboOutlet["kind"] }>;
  };

  const rows: EvaluatedDeterministicRow[] = retrieval.candidates.map((cand) => {
    const meta = spellbookMetadata?.recordsBySourceId[cand.sourceRecordId] ?? null;
    const producesInputs: SpellbookFeatureInput[] =
      meta && meta.producesFeatures.length > 0
        ? meta.producesFeatures.map((f) => ({
            id: f.id,
            name: f.name,
            status: f.status,
            uncountable: f.uncountable,
            quantity: f.quantity,
          }))
        : cand.sourceProcedure.produces.status === "present"
          ? cand.sourceProcedure.produces.value.map((p) => ({
              name: p.name,
              quantity: p.quantity,
            }))
          : [];

    const scored = scoreComboFeaturesV1(producesInputs);

    const notableLines =
      cand.sourceProcedure.notablePrerequisites.status === "present"
        ? splitNonEmptyPrereqLines(cand.sourceProcedure.notablePrerequisites.value)
        : [];
    const easyLines =
      cand.sourceProcedure.easyPrerequisites.status === "present"
        ? splitNonEmptyPrereqLines(cand.sourceProcedure.easyPrerequisites.value)
        : [];
    const opponentGaps = notableLines.filter((line) => EXTERNAL_OPPONENT_GAP_RX.test(line));

    let verdict: "supported" | "rejected" | "unresolved" = "supported";
    let gaps: string[] = [];
    let gapSeverity: "none" | "resolvable-in-module3" | "blocking" = "none";
    let prerequisiteBucket: ComboPrerequisiteBucket =
      notableLines.length > 0 || easyLines.length > 0 ? "standard-resource-setup" : "none";
    let baseValue: number | null = scored.score;
    let conditionalBaseValue: number | null = scored.score;

    if (scored.mandatoryDraw) {
      verdict = "unresolved";
      gaps = [
        "Mandatory 'Draw the game' loop requires an additional in-deck win outlet or instant-speed loop-breaker.",
      ];
      gapSeverity = "resolvable-in-module3";
      prerequisiteBucket = "incomplete-loop-needs-in-deck-outlet";
      baseValue = null;
      conditionalBaseValue = 0;
    } else if (opponentGaps.length > 0) {
      verdict = "unresolved";
      gaps = [...new Set(opponentGaps)];
      gapSeverity = "resolvable-in-module3";
      prerequisiteBucket = "external-opponent-dependent";
      baseValue = null;
      conditionalBaseValue = scored.score;
    }

    const components = [...new Set(cand.components.map((c) => c.oracleId))].sort();
    const templateOracleIds = [
      ...new Set(cand.templateBindings.flatMap((tb) => tb.matchedOracleIds)),
    ].sort();
    const canonicalProduces = [
      ...new Set(producesInputs.map((p) => p.name.trim().toLowerCase())),
    ].sort();

    return {
      candidateId: cand.candidateId,
      verdict,
      gaps,
      baseValue,
      conditionalBaseValue,
      gapSeverity,
      prerequisiteBucket,
      outletKinds: scored.outletKinds,
      bracketTag: meta?.bracketTag ?? null,
      manaValueNeeded: meta?.manaValueNeeded ?? null,
      helperOnly: scored.helperOnly,
      mandatoryDraw: scored.mandatoryDraw,
      helperTriggerKinds: scored.helperTriggerKinds,
      featureScoreBreakdown: scored.breakdown,
      components,
      templateOracleIds,
      stepKinds: canonicalProduces.length > 0 ? canonicalProduces : ["spellbook-procedure"],
      netResourceDirections: scored.breakdown.matchedFeatures.map((mf) => ({
        resource: mf.family,
        direction: mf.helperOnly ? "helper" : "positive",
      })),
      outlets: scored.outletKinds.map((kind) => ({ kind, description: `Spellbook ${kind}` })),
    };
  });

  const routeGroups = groupComboRoutesV2(rows);

  const assessments = rows
    .map((row) => ({
      candidateId: row.candidateId,
      verdict: row.verdict,
      gaps: row.gaps,
      baseValue: row.baseValue,
      conditionalBaseValue: row.conditionalBaseValue,
      gapSeverity: row.gapSeverity,
      prerequisiteBucket: row.prerequisiteBucket,
      ...(row.outletKinds.length > 0 ? { outletKinds: row.outletKinds } : {}),
      bracketTag: row.bracketTag,
      manaValueNeeded: row.manaValueNeeded,
      helperOnly: row.helperOnly,
      mandatoryDraw: row.mandatoryDraw,
      ...(row.helperTriggerKinds.length > 0 ? { helperTriggerKinds: row.helperTriggerKinds } : {}),
      featureScoreBreakdown: row.featureScoreBreakdown,
    }))
    .sort((a, b) => a.candidateId.localeCompare(b.candidateId));

  return {
    retrieval,
    evaluationMode: "deterministic-spellbook-v1" as const,
    scoringPolicyVersion: COMBO_FEATURE_SCORE_POLICY_VERSION,
    assessments,
    routeGroups,
  };
}
