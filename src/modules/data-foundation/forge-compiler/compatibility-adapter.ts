/**
 * Stage 6: Deterministic Compatibility Adapter (`ForgeCardIR@1` -> `IntrinsicCapabilitySet@1`).
 *
 * Bridges the clean native `ForgeCardIR@1` into the existing frozen `RuleAlignedIntrinsicProfile@12`
 * (`rule-aligned-declarations@10`) contract consumed by 49 downstream files across M1/M2/M3
 * without modifying downstream contracts or breaking existing regression tests.
 *
 * Key design invariants:
 * - Free `SpellDescription$` / `TriggerDescription$` / `Description$` line alignment against `D-10` `abilityLines`.
 * - 5 static CR anchors by ability category (`608.2c`, `602.2`, `603.1`, `604.1`, `614.1`) — zero fake rules.
 * - Graceful `unmappedAbilities` & missing-card (`cr-partial-fallback`) handling — never throws to crash a deck.
 */
import { z } from "zod";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import {
  intrinsicFactsSchema,
  type IntrinsicFacts,
} from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import {
  capabilitySetSchema,
  type IntrinsicCapabilitySet,
} from "../capability-contracts";
import { V15_ADDITIONAL_KEYWORDS } from "../semantics/rule-declarations-v15";
import { v16ProfileSchema } from "../semantics/rule-declarations-v16";
import {
  FORGE_COMPILER_VERSION,
  type ForgeCardIR,
  type ForgeCountExpr,
  type ForgeLoweredAbility,
  type ForgeLoweredOperation,
  type ForgeSelectorAst,
} from "./contracts";

export const FORGE_ADAPTER_PROFILE_SCHEMA = "RuleAlignedIntrinsicProfile@18" as const;
export const FORGE_ADAPTER_GRAMMAR_VERSION = "rule-aligned-declarations@16" as const;
export const FORGE_ADAPTER_PRODUCER_VERSION = `forge-compiler@${FORGE_COMPILER_VERSION}` as const;
export const FORGE_ADAPTER_AUDIT_VERSION = "forge-deterministic-v1" as const;

type AdapterProfile = z.infer<typeof v16ProfileSchema>;
type LinkedChoiceAbility = AdapterProfile["abilities"][number];
type LinkedChoiceInstruction = LinkedChoiceAbility["instructions"][number];
type LinkedChoiceQuery = LinkedChoiceAbility["queries"][number];
type LinkedChoiceQuantity = LinkedChoiceAbility["quantities"][number];
type LinkedChoiceCost = Extract<LinkedChoiceAbility, { kind: "activated" }>["costs"][number];
type LinkedChoiceEvent = Extract<LinkedChoiceAbility, { kind: "triggered" }>["events"][number];

const VALID_CARD_TYPES = new Set([
  "Artifact",
  "Battle",
  "Creature",
  "Enchantment",
  "Instant",
  "Kindred",
  "Land",
  "Planeswalker",
  "Sorcery",
]);
const VALID_SUPERTYPES = new Set(["Basic", "Legendary", "Snow", "World", "Ongoing"]);
const VALID_COLORS = new Set(["W", "U", "B", "R", "G"]);
const VALID_ZONES = new Set([
  "library",
  "hand",
  "battlefield",
  "graveyard",
  "exile",
  "command",
  "stack",
]);
const VALID_KEYWORDS = new Set<string>([
  "flying",
  "lifelink",
  "deathtouch",
  "flash",
  "indestructible",
  "vigilance",
  "trample",
  "reach",
  "menace",
  "haste",
  "enchant",
  "read-ahead",
  ...V15_ADDITIONAL_KEYWORDS,
]);

const WORD_TO_NUM: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

function parseSmallWordOrInt(raw: string): number | null {
  if (/^\d+$/.test(raw)) return Number(raw);
  return WORD_TO_NUM[raw.toLowerCase()] ?? null;
}

export type ForgeLineAlignmentSummary = {
  matchedByText: number;
  faceFallback: number;
};

export type AdaptedForgeCardResult = {
  card: IntrinsicCapabilitySet["cards"][number];
  source: ForgeCardIR["source"];
  alignment: ForgeLineAlignmentSummary;
  unmappedAbilityCount: number;
  unmodeledLineCount: number;
};

function normalizeAlignText(text: string, faceName?: string): string {
  let s = text;
  if (faceName && faceName.length >= 2) {
    s = s.split(faceName).join(" this_source ");
  }
  return s
    .replace(/\bCARDNAME\b/g, " this_source ")
    .replace(/\bthis (?:land|artifact|creature|enchantment|permanent|planeswalker|battle|spell)\b/gi, " this_source ")
    .replace(/\{([^}]+)\}/g, (_, sym: string) => ` sym_${sym.toLowerCase().replace(/[^a-z0-9]/g, "")} `)
    .toLowerCase()
    .replace(/[^a-z0-9_\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenJaccard(a: string, b: string): number {
  const sa = new Set(a.split(" ").filter((t) => t.length >= 2));
  const sb = new Set(b.split(" ").filter((t) => t.length >= 2));
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter += 1;
  return inter / (sa.size + sb.size - inter);
}

/**
 * Align a Forge ability's description (`SpellDescription$` / `TriggerDescription$` / `Description$`)
 * against `D-10` `abilityLines` for the target face.
 */
export function alignForgeAbilityToFaceLines(
  description: string | null,
  faceLines: ReadonlyArray<{ lineIndex: number; text: string }>,
  chapterNumber?: number,
  faceName?: string,
): { lineIndexes: number[]; matched: boolean } {
  if (faceLines.length === 0) {
    return { lineIndexes: [], matched: false };
  }

  // Saga chapters: match Roman numeral prefix directly if present
  if (chapterNumber !== undefined && chapterNumber >= 1 && chapterNumber <= 6) {
    const roman = ["", "I", "II", "III", "IV", "V", "VI"][chapterNumber];
    if (roman) {
      const rx = new RegExp(`\\b${roman}\\b.*(?:—|–|-)`);
      const chLine = faceLines.find((l) => rx.test(l.text));
      if (chLine) return { lineIndexes: [chLine.lineIndex], matched: true };
    }
  }

  if (description) {
    // Special-case Forge `K:Equip:<cost>` description (e.g. "Equip:1", "Equip:0")
    if (/^Equip:/i.test(description.trim())) {
      const eqLine = faceLines.find((l) => /^Equip\b/i.test(l.text.trim()));
      if (eqLine) return { lineIndexes: [eqLine.lineIndex], matched: true };
    }

    const normDesc = normalizeAlignText(description, faceName);
    if (normDesc.length >= 4) {
      // Pass 1: exact substring match
      for (const line of faceLines) {
        const normLine = normalizeAlignText(line.text, faceName);
        if (normLine.includes(normDesc) || (normLine.length >= 6 && normDesc.includes(normLine))) {
          return { lineIndexes: [line.lineIndex], matched: true };
        }
      }
      // Pass 2: best token Jaccard overlap >= 0.30
      let bestIdx = -1;
      let bestScore = 0;
      for (const line of faceLines) {
        const score = tokenJaccard(normDesc, normalizeAlignText(line.text, faceName));
        if (score > bestScore) {
          bestScore = score;
          bestIdx = line.lineIndex;
        }
      }
      if (bestIdx >= 0 && bestScore >= 0.3) {
        return { lineIndexes: [bestIdx], matched: true };
      }
    }
  }

  return { lineIndexes: [faceLines[0].lineIndex], matched: false };
}

function clampStatement(raw: string | null | undefined, fallback: string): string {
  const s = (raw ?? "").trim();
  const text = s.length > 0 ? s : fallback;
  return text.length > 2900 ? text.slice(0, 2900) : text;
}

function normalizeZone(raw: string | undefined, fallback: "battlefield" | "library" | "hand" | "graveyard" | "exile" | "stack" = "battlefield") {
  const z = (raw ?? "").toLowerCase();
  if (z === "topoflibrary" || z === "top-of-library") return "library" as const;
  if (VALID_ZONES.has(z)) {
    return z as "library" | "hand" | "battlefield" | "graveyard" | "exile" | "command" | "stack";
  }
  return fallback;
}

function buildSelectorObject(ast: ForgeSelectorAst | undefined): {
  anyOf: Array<{ allOf: Array<Record<string, unknown>> }>;
  perspective: "you" | "each-opponent" | "opponent" | "each-player" | "target-controller" | "object-owner" | "event-player" | "chosen-player" | "any";
  relation: "controlled-by" | "owned-by" | "any";
  qualifier: string | null;
} {
  if (!ast || ast.anyOf.length === 0) {
    return {
      anyOf: [{ allOf: [{ kind: "object-kind", value: "card" }] }],
      perspective: "any",
      relation: "any",
      qualifier: null,
    };
  }

  const branches: Array<{ allOf: Array<Record<string, unknown>> }> = [];
  const qualifierParts: string[] = [];
  let perspective: "you" | "opponent" | "each-player" | "any" = "any";
  let relation: "controlled-by" | "owned-by" | "any" = "any";

  for (const br of ast.anyOf.slice(0, 8)) {
    if (perspective === "any" && br.perspective !== "any") {
      perspective = br.perspective;
    }
    if (relation === "any" && br.relation !== "any") {
      relation = br.relation;
    }
    const preds: Array<Record<string, unknown>> = [];
    for (const pred of br.allOf) {
      if (preds.length >= 12) break;
      if (pred.kind === "any-object") {
        preds.push({ kind: "object-kind", value: "card" });
      } else if (pred.kind === "object-kind") {
        if (pred.operator === "is") {
          preds.push({ kind: "object-kind", value: pred.value });
        } else {
          qualifierParts.push(`object-kind:is-not:${pred.value}`);
        }
      } else if (pred.kind === "card-type") {
        const mapped = pred.value === "Tribal" ? "Kindred" : pred.value;
        if (VALID_CARD_TYPES.has(mapped)) {
          preds.push({ kind: "card-type", operator: pred.operator, value: mapped });
        }
      } else if (pred.kind === "supertype") {
        if (VALID_SUPERTYPES.has(pred.value)) {
          preds.push({ kind: "supertype", operator: pred.operator, value: pred.value });
        }
      } else if (pred.kind === "subtype") {
        if (pred.value.trim().length > 0) {
          preds.push({ kind: "subtype", operator: pred.operator, value: pred.value.trim() });
        }
      } else if (pred.kind === "color") {
        if (VALID_COLORS.has(pred.value)) {
          preds.push({ kind: "color", operator: pred.operator, value: pred.value });
        } else {
          qualifierParts.push(`color:${pred.operator}:${pred.value}`);
        }
      } else if (pred.kind === "token") {
        preds.push({ kind: "token", value: pred.value });
      } else if (pred.kind === "source-relation") {
        const mapped =
          pred.value === "equipped-object" ? "enchanted-object" : pred.value;
        preds.push({ kind: "source-relation", value: mapped });
      } else if (pred.kind === "numeric") {
        if (pred.field === "mana-value" || pred.field === "power" || pred.field === "toughness") {
          preds.push({
            kind: "numeric",
            field: pred.field,
            comparison: pred.comparison,
            value: Math.trunc(pred.value),
          });
        } else if (pred.field === "printed-mana-cost") {
          // Preserve Urza's Saga mana-cost precision as mana-value + explicit qualifier!
          preds.push({
            kind: "numeric",
            field: "mana-value",
            comparison: pred.comparison,
            value: Math.trunc(pred.value),
          });
          qualifierParts.push(`printed-mana-cost:${pred.comparison}:${pred.value}`);
        } else {
          qualifierParts.push(
            `counters:${pred.counterType ?? "ANY"}:${pred.comparison}:${pred.value}`,
          );
        }
      } else if (pred.kind === "keyword" || pred.kind === "state") {
        qualifierParts.push(`${pred.kind}:${pred.operator}:${pred.value}`);
      }
    }
    if (preds.length === 0) preds.push({ kind: "object-kind", value: "card" });
    branches.push({ allOf: preds });
    qualifierParts.push(...br.rawQualifiers);
  }

  if (branches.length === 0) {
    branches.push({ allOf: [{ kind: "object-kind", value: "card" }] });
  }

  return {
    anyOf: branches,
    perspective,
    relation,
    qualifier: qualifierParts.length > 0 ? qualifierParts.slice(0, 10).join("; ") : null,
  };
}

class AbilityBuilderCtx {
  readonly queries: LinkedChoiceQuery[] = [];
  readonly quantities: LinkedChoiceQuantity[] = [];
  lastTargetQueryKey: string | null = null;
  private youPlayerKey: string | null = null;

  addObjectQuery(
    ast: ForgeSelectorAst | undefined,
    zone: "library" | "hand" | "battlefield" | "graveyard" | "exile" | "command" | "stack",
    selection: "all" | "target" | "up-to" | "chosen" | "source" | "enchanted-object" | "event-object" | "created-object" | "referenced-object",
    overridePerspective?: "you" | "opponent" | "each-opponent" | "each-player" | "any",
    overrideRelation?: "controlled-by" | "owned-by" | "any",
    overrideQualifier?: string | null,
  ): string | null {
    if (this.queries.length >= 16) return null;
    const queryKey = `q${this.queries.length}` as LinkedChoiceQuery["queryKey"];
    const sel = buildSelectorObject(ast);
    const perspective = overridePerspective ?? sel.perspective;
    const relation = overrideRelation ?? sel.relation;
    const qualifier = overrideQualifier !== undefined ? overrideQualifier : sel.qualifier;
    this.queries.push({
      queryKey,
      kind: "objects",
      location: { kind: "zone", zone },
      selection,
      perspective,
      relation,
      objects: { anyOf: sel.anyOf } as never,
      qualifier,
    });
    if (selection === "target") this.lastTargetQueryKey = queryKey;
    return queryKey;
  }

  addSelfSourceQuery(faceCardTypes: readonly string[]): string | null {
    if (this.queries.length >= 16) return null;
    const queryKey = `q${this.queries.length}` as LinkedChoiceQuery["queryKey"];
    const preds: Array<Record<string, unknown>> = [{ kind: "source-relation", value: "source" }];
    for (const ct of faceCardTypes) {
      if (VALID_CARD_TYPES.has(ct)) {
        preds.push({ kind: "card-type", operator: "is", value: ct });
      }
    }
    this.queries.push({
      queryKey,
      kind: "objects",
      location: { kind: "zone", zone: "battlefield" },
      selection: "source",
      perspective: "you",
      relation: "controlled-by",
      objects: { anyOf: [{ allOf: preds }] } as never,
      qualifier: null,
    });
    return queryKey;
  }

  addSimpleLibraryCardQuery(
    selection: "referenced-object" | "chosen",
    qualifier: string | null,
  ): string | null {
    if (this.queries.length >= 16) return null;
    const queryKey = `q${this.queries.length}` as LinkedChoiceQuery["queryKey"];
    this.queries.push({
      queryKey,
      kind: "objects",
      location: { kind: "zone", zone: "library" },
      selection,
      perspective: "you",
      relation: "owned-by",
      objects: { anyOf: [{ allOf: [{ kind: "object-kind", value: "card" }] }] } as never,
      qualifier,
    });
    return queryKey;
  }

  addEquippedCreatureQuery(): string | null {
    if (this.queries.length >= 16) return null;
    const queryKey = `q${this.queries.length}` as LinkedChoiceQuery["queryKey"];
    this.queries.push({
      queryKey,
      kind: "objects",
      location: { kind: "zone", zone: "battlefield" },
      selection: "enchanted-object",
      perspective: "any",
      relation: "any",
      objects: {
        anyOf: [
          {
            allOf: [
              { kind: "card-type", operator: "is", value: "Creature" },
              { kind: "source-relation", value: "enchanted-object" },
            ],
          },
        ],
      } as never,
      qualifier: "equipped creature",
    });
    return queryKey;
  }

  addPlayerQuery(
    players: "you" | "each-opponent" | "each-player" | "target-opponent" | "target-controller" | "object-owner" | "event-player" | "chosen-player",
  ): string | null {
    if (players === "you" && this.youPlayerKey) return this.youPlayerKey;
    if (this.queries.length >= 16) return null;
    const queryKey = `q${this.queries.length}` as LinkedChoiceQuery["queryKey"];
    this.queries.push({
      queryKey,
      kind: "players",
      players,
    });
    if (players === "you") this.youPlayerKey = queryKey;
    return queryKey;
  }

  addCountQuantity(expr: ForgeCountExpr | undefined): string | null {
    if (this.quantities.length >= 16) return null;
    const quantityKey = `v${this.quantities.length}` as LinkedChoiceQuantity["quantityKey"];
    if (!expr || expr.kind === "constant") {
      const val = expr?.kind === "constant" ? Math.max(-10000, Math.min(10000, Math.trunc(expr.value))) : 1;
      this.quantities.push({ quantityKey, kind: "constant", value: val });
      return quantityKey;
    }
    if (expr.kind === "x-cost") {
      this.quantities.push({ quantityKey, kind: "chosen-value", symbol: "X", chosenAt: "activation" });
      return quantityKey;
    }
    if (expr.kind === "valid-count") {
      const qk = this.addObjectQuery(expr.selector, "battlefield", "all");
      if (qk) {
        this.quantities.push({ quantityKey, kind: "object-count", queryKey: qk as never });
        return quantityKey;
      }
    }
    if (expr.kind === "devotion" && expr.colors.length > 0 && VALID_COLORS.has(expr.colors[0])) {
      this.quantities.push({
        quantityKey,
        kind: "devotion",
        color: expr.colors[0] as "W" | "U" | "B" | "R" | "G",
      });
      return quantityKey;
    }
    this.quantities.push({ quantityKey, kind: "constant", value: 1 });
    return quantityKey;
  }
}

function emptyMana() {
  return { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
}

function lowerOpToInstructions(
  op: ForgeLoweredOperation,
  ctx: AbilityBuilderCtx,
  out: LinkedChoiceInstruction[],
  abMeta?: {
    kind: ForgeLoweredAbility["kind"];
    alignedText: string;
    hasSiblingShuffle: boolean;
  },
): void {
  if (out.length >= 32) return;
  const nextClauseKey = () => `c${out.length}` as LinkedChoiceInstruction["clauseKey"];
  const stmt = clampStatement(op.statement, op.op);
  const alignedText = abMeta?.alignedText ?? stmt;
  const dur: LinkedChoiceInstruction["duration"] =
    op.duration === "Permanent" || op.duration === "permanent"
      ? "permanent"
      : op.duration === "end-of-turn"
        ? "end-of-turn"
        : "one-shot";

  // 1. Add Mana
  if (op.op === "add-mana" && op.manaProduction) {
    const mp = op.manaProduction;
    const qtyKey = ctx.addCountQuantity(mp.amount);
    const pKey = ctx.addPlayerQuery("you");
    const qKeys = pKey ? [pKey] : [];
    const vKeys = qtyKey ? [qtyKey] : [];

    if (mp.kind === "commander-colors" && qtyKey) {
      out.push({
        clauseKey: nextClauseKey(),
        operation: "add-mana",
        statement: stmt,
        queryKeys: qKeys as never,
        quantityKeys: vKeys as never,
        duration: "one-shot",
        production: { kind: "commander-colors", amount: qtyKey as never },
      });
      return;
    }
    if ((mp.kind === "any-color" || mp.kind === "reflected") && qtyKey) {
      out.push({
        clauseKey: nextClauseKey(),
        operation: "add-mana",
        statement: stmt,
        queryKeys: qKeys as never,
        quantityKeys: vKeys as never,
        duration: "one-shot",
        production: {
          kind: mp.kind === "reflected" ? "opponent-land-colors" : "choose-color",
          amount: qtyKey as never,
        },
      });
      return;
    }
    if (mp.kind === "choose-one" && mp.colors.length >= 2) {
      const options = mp.colors.slice(0, 6).map((c) => {
        const m = emptyMana();
        m[c] = 1;
        return m;
      });
      out.push({
        clauseKey: nextClauseKey(),
        operation: "add-mana",
        statement: stmt,
        queryKeys: qKeys as never,
        quantityKeys: vKeys as never,
        duration: "one-shot",
        production: { kind: "choose-one", options },
      });
      return;
    }
    const fixed = emptyMana();
    const amount = mp.amount.kind === "constant" && mp.amount.value > 0 ? mp.amount.value : 1;
    if (mp.colors.length === 1) {
      fixed[mp.colors[0]] = amount;
    } else if (mp.colors.length > 1) {
      for (const c of mp.colors) fixed[c] = 1;
    } else {
      fixed.C = 1;
    }
    out.push({
      clauseKey: nextClauseKey(),
      operation: "add-mana",
      statement: stmt,
      queryKeys: qKeys as never,
      quantityKeys: vKeys as never,
      duration: "one-shot",
      production: { kind: "fixed", mana: fixed },
    });
    return;
  }

  // 2. Tutor / Library Search — decompose into canonical CR sequence:
  //    `search` -> (optional `reveal-select`) -> `move-zone` / `shuffle` (CR order: top-of-library shuffles first!)
  if (op.op === "tutor-search") {
    const originZone = normalizeZone(op.originZone, "library");
    const isLibrary = originZone === "library";
    const qk = ctx.addObjectQuery(
      op.selector,
      originZone,
      "chosen",
      "you",
      isLibrary ? "owned-by" : undefined,
    );
    const vKey = ctx.addCountQuantity(op.amount);
    const sourceText = alignedText || stmt;
    const isOptional =
      /\byou may search your library\b/i.test(sourceText) ||
      /^You may search\b/i.test(stmt);
    const searchStmt = /\bsearch your library\b/i.test(stmt)
      ? stmt
      : isOptional
        ? "You may search your library for a card."
        : "Search your library for a card.";

    out.push({
      clauseKey: nextClauseKey(),
      operation: "search",
      statement: clampStatement(searchStmt, "Search your library for a card."),
      queryKeys: (qk ? [qk] : []) as never,
      quantityKeys: (vKey ? [vKey] : []) as never,
      duration: "one-shot",
    });

    const hasReveal = /\breveal (?:it|that card)\b/i.test(sourceText);
    if (hasReveal && qk && out.length < 32) {
      out.push({
        clauseKey: nextClauseKey(),
        operation: "reveal-select",
        statement: "Reveal that card.",
        queryKeys: [qk] as never,
        quantityKeys: [],
        duration: "one-shot",
      });
    }

    const rawDest = (op.destinationZone ?? "").toLowerCase();
    const resolvedDest: "hand" | "top-of-library" | "battlefield" | "graveyard" | null =
      rawDest === "hand"
        ? "hand"
        : rawDest === "top-of-library" || rawDest === "topoflibrary" || rawDest === "library"
          ? "top-of-library"
          : rawDest === "battlefield"
            ? "battlefield"
            : rawDest === "graveyard"
              ? "graveyard"
              : /\b(?:on|to) (?:the )?top\b/i.test(sourceText)
                ? "top-of-library"
                : /\b(?:onto|to) the battlefield\b/i.test(sourceText)
                  ? "battlefield"
                  : /\b(?:into|to) (?:your|its owner's) hand\b/i.test(sourceText)
                    ? "hand"
                    : /\b(?:into|to) (?:your|its owner's) graveyard\b/i.test(sourceText)
                      ? "graveyard"
                      : null;

    const destSentence =
      resolvedDest === "hand"
        ? "Put that card into your hand."
        : resolvedDest === "top-of-library"
          ? "Put that card on top of your library."
          : resolvedDest === "battlefield"
            ? "Put that card onto the battlefield."
            : resolvedDest === "graveyard"
              ? "Put that card into your graveyard."
              : null;

    const shouldShuffle =
      isLibrary &&
      !abMeta?.hasSiblingShuffle &&
      (/\bshuffle\b/i.test(sourceText) || !/\bwithout shuffling\b/i.test(sourceText));

    const pushMove = () => {
      if (destSentence && qk && out.length < 32) {
        out.push({
          clauseKey: nextClauseKey(),
          operation: "move-zone",
          statement: destSentence,
          queryKeys: [qk] as never,
          quantityKeys: [],
          duration: "one-shot",
        });
      }
    };
    const pushShuffle = () => {
      if (shouldShuffle && out.length < 32) {
        const pKey = ctx.addPlayerQuery("you");
        out.push({
          clauseKey: nextClauseKey(),
          operation: "shuffle",
          statement: "Shuffle your library.",
          queryKeys: (pKey ? [pKey] : []) as never,
          quantityKeys: [],
          duration: "one-shot",
        });
      }
    };

    if (resolvedDest === "top-of-library") {
      pushShuffle();
      pushMove();
    } else {
      pushMove();
      pushShuffle();
    }
    return;
  }

  // 3. Draw / Dig / Scry / Surveil / Impulse / Delayed Card Advantage
  if (op.op === "draw" || op.op === "delayed-card-advantage" || op.op === "loot-connive") {
    const pTarget =
      op.selector?.playerTarget === "opponent"
        ? "target-opponent"
        : op.selector?.playerTarget === "each-opponent"
          ? "each-opponent"
          : op.selector?.playerTarget === "each-player"
            ? "each-player"
            : "you";
    const pKey = ctx.addPlayerQuery(pTarget);
    const vKey = ctx.addCountQuantity(op.amount);
    let drawStmt = stmt;
    if (op.op === "draw" && pTarget === "you" && op.amount?.kind === "constant" && op.amount.value >= 1) {
      const m = /\b((?:then )?draw (?:a|an|\d+|one|two|three|four|five|six|seven|eight|nine|ten) cards?)\b/i.exec(
        alignedText,
      );
      if (m) {
        const cap = m[1][0].toUpperCase() + m[1].slice(1);
        drawStmt = `${cap}.`;
      } else {
        drawStmt = op.amount.value === 1 ? "Draw a card." : `Draw ${op.amount.value} cards.`;
      }
    }
    out.push({
      clauseKey: nextClauseKey(),
      operation: "draw",
      statement: clampStatement(drawStmt, "Draw a card."),
      queryKeys: (pKey ? [pKey] : []) as never,
      quantityKeys: (vKey ? [vKey] : []) as never,
      duration: "one-shot",
    });
    return;
  }

  if (op.op === "dig-selection" || op.op === "impulse-draw") {
    // Fixed unrestricted top-N-keep-K-rest-bottom selection (e.g. Impulse, Anticipate)
    const topSelMatch =
      op.op === "dig-selection"
        ? /^Look at the top (\d+|one|two|three|four|five|six|seven|eight|nine|ten) cards of your library\. Put (\d+|one|two|three|four|five|six|seven|eight|nine|ten) of them into your hand and the rest on the bottom of your library in any order\.$/i.exec(
            alignedText.trim(),
          )
        : null;
    if (topSelMatch) {
      const lookCount = parseSmallWordOrInt(topSelMatch[1]);
      const keepCount = parseSmallWordOrInt(topSelMatch[2]);
      if (lookCount && keepCount && keepCount > 0 && keepCount <= lookCount) {
        const qLook = ctx.addSimpleLibraryCardQuery("referenced-object", "top cards of your library");
        const qChosen = ctx.addSimpleLibraryCardQuery(
          "chosen",
          "chosen from among the looked-at top cards of your library",
        );
        const qRest = ctx.addSimpleLibraryCardQuery(
          "referenced-object",
          "unselected remainder of the looked-at top cards of your library",
        );
        const vLook = ctx.addCountQuantity({ kind: "constant", value: lookCount });
        const vKeep = ctx.addCountQuantity({ kind: "constant", value: keepCount });
        if (qLook && qChosen && qRest && vLook && vKeep) {
          out.push({
            clauseKey: nextClauseKey(),
            operation: "look-select",
            statement: `Look privately at the top ${lookCount} cards of your library (without revealing them) and choose ${keepCount} of them.`,
            queryKeys: [qLook, qChosen] as never,
            quantityKeys: [vLook, vKeep] as never,
            duration: "one-shot",
          });
          out.push({
            clauseKey: nextClauseKey(),
            operation: "move-zone",
            statement: `Put the ${keepCount} chosen cards from your library into your hand (not a card draw per rule 121.5).`,
            queryKeys: [qChosen] as never,
            quantityKeys: [vKeep] as never,
            duration: "one-shot",
          });
          out.push({
            clauseKey: nextClauseKey(),
            operation: "move-zone",
            statement: "Put the rest of the looked-at cards on the bottom of your library in any order.",
            queryKeys: [qRest] as never,
            quantityKeys: [],
            duration: "one-shot",
          });
          return;
        }
      }
    }

    const qk = ctx.addObjectQuery(op.selector, "library", "chosen", "you", "owned-by");
    const vKey = ctx.addCountQuantity(op.amount);
    out.push({
      clauseKey: nextClauseKey(),
      operation: "reveal-select",
      statement: stmt,
      queryKeys: (qk ? [qk] : []) as never,
      quantityKeys: (vKey ? [vKey] : []) as never,
      duration: "one-shot",
    });
    return;
  }

  if (op.op === "scry" || op.op === "surveil") {
    // Ponder / RearrangeTopOfLibrary: Look at top N cards, put back in any order (+ optional shuffle)
    if (op.forgeVerb === "RearrangeTopOfLibrary") {
      const lookMatch =
        /(Look at the top (\d+|one|two|three|four|five|six|seven|eight|nine|ten) cards? of your library, then put them back in any order\.)/i.exec(
          alignedText,
        );
      if (lookMatch) {
        const count = parseSmallWordOrInt(lookMatch[2]);
        if (count && count > 0) {
          const qLook = ctx.addSimpleLibraryCardQuery("referenced-object", null);
          const vLook = ctx.addCountQuantity({ kind: "constant", value: count });
          out.push({
            clauseKey: nextClauseKey(),
            operation: "look-select",
            statement: lookMatch[1],
            queryKeys: (qLook ? [qLook] : []) as never,
            quantityKeys: (vLook ? [vLook] : []) as never,
            duration: "one-shot",
          });
          const shufMatch = /(You may shuffle(?: your library)?\.)/i.exec(alignedText);
          if (shufMatch && out.length < 32) {
            const pKey = ctx.addPlayerQuery("you");
            out.push({
              clauseKey: nextClauseKey(),
              operation: "shuffle",
              statement: shufMatch[1],
              queryKeys: (pKey ? [pKey] : []) as never,
              quantityKeys: [],
              duration: "one-shot",
            });
          }
          return;
        }
      }
    }

    const pKey = ctx.addPlayerQuery("you");
    const vKey = ctx.addCountQuantity(op.amount);
    const label = op.op === "surveil" ? "Surveil" : "Scry";
    const scryStmt =
      op.amount?.kind === "constant" && op.amount.value >= 1
        ? `${label} ${op.amount.value}.`
        : stmt;
    out.push({
      clauseKey: nextClauseKey(),
      operation: op.op === "surveil" ? "surveil" : "scry",
      statement: clampStatement(scryStmt, `${label} 1.`),
      queryKeys: (pKey ? [pKey] : []) as never,
      quantityKeys: (vKey ? [vKey] : []) as never,
      duration: "one-shot",
    });
    return;
  }

  // 4. Interaction / Removal / Counter / Damage / Recursion / Blink
  if (op.op === "interaction-counterspell") {
    const qk = ctx.addObjectQuery(op.targetSelector ?? op.selector, "stack", "target", "any");
    out.push({
      clauseKey: nextClauseKey(),
      operation: "counter",
      statement: stmt,
      queryKeys: (qk ? [qk] : []) as never,
      quantityKeys: [],
      duration: "one-shot",
    });
    return;
  }

  if (op.op === "interaction-destroy-removal") {
    const qk = ctx.addObjectQuery(
      op.targetSelector ?? op.selector,
      "battlefield",
      op.isMassEffect ? "all" : "target",
    );
    out.push({
      clauseKey: nextClauseKey(),
      operation: "destroy",
      statement: stmt,
      queryKeys: (qk ? [qk] : []) as never,
      quantityKeys: [],
      duration: "one-shot",
    });
    return;
  }

  if (op.op === "interaction-damage") {
    const qKeys: string[] = [];
    const sel = op.targetSelector ?? op.selector;
    if (sel?.isPlayerSelector) {
      const pKey = ctx.addPlayerQuery(
        sel.playerTarget === "opponent" || sel.playerTarget === "each-opponent"
          ? "each-opponent"
          : "each-player",
      );
      if (pKey) qKeys.push(pKey);
    } else {
      const qk = ctx.addObjectQuery(sel, "battlefield", op.isMassEffect ? "all" : "target");
      if (qk) qKeys.push(qk);
    }
    const vKey = ctx.addCountQuantity(op.amount);
    out.push({
      clauseKey: nextClauseKey(),
      operation: "deal-damage",
      statement: stmt,
      queryKeys: qKeys as never,
      quantityKeys: (vKey ? [vKey] : []) as never,
      duration: "one-shot",
    });
    return;
  }

  if (
    op.op === "interaction-exile-removal" ||
    op.op === "interaction-bounce" ||
    op.op === "interaction-graveyard-hate" ||
    op.op === "recursion-reanimate" ||
    op.op === "blink-flicker" ||
    op.op === "self-bounce-engine"
  ) {
    const originZone = normalizeZone(
      op.originZone,
      op.op === "recursion-reanimate" || op.op === "interaction-graveyard-hate"
        ? "graveyard"
        : "battlefield",
    );
    const overridePerspective =
      op.op === "recursion-reanimate" || op.op === "self-bounce-engine" || op.op === "blink-flicker"
        ? "you"
        : undefined;
    const qk = ctx.addObjectQuery(
      op.targetSelector ?? op.selector,
      originZone,
      op.isMassEffect ? "all" : "target",
      overridePerspective,
    );
    out.push({
      clauseKey: nextClauseKey(),
      operation: "move-zone",
      statement: stmt,
      queryKeys: (qk ? [qk] : []) as never,
      quantityKeys: [],
      duration: "one-shot",
    });
    return;
  }

  if (op.op === "interaction-sacrifice-removal") {
    const qk = ctx.addObjectQuery(
      op.selector,
      "battlefield",
      op.isMassEffect ? "all" : "chosen",
      op.targetSelector?.playerTarget === "opponent" || op.targetSelector?.playerTarget === "each-opponent"
        ? "opponent"
        : undefined,
    );
    out.push({
      clauseKey: nextClauseKey(),
      operation: "sacrifice",
      statement: stmt,
      queryKeys: (qk ? [qk] : []) as never,
      quantityKeys: [],
      duration: "one-shot",
    });
    return;
  }

  // 5. Keywords & Granted Keywords (including Protection instants & Equipment static grants!)
  if (op.op === "keyword-ability" && op.grantedKeyword) {
    const kwLow = op.grantedKeyword.toLowerCase().trim().replace(/\s+/g, "-");
    if (VALID_KEYWORDS.has(kwLow)) {
      out.push({
        clauseKey: nextClauseKey(),
        operation: "keyword",
        keyword: kwLow as never,
        statement: stmt,
        queryKeys: [],
        quantityKeys: [],
        duration: "while-source-battlefield",
      });
      return;
    }
  }

  if (op.op === "protection-grant" && op.grantedKeyword) {
    const rawKeywords = op.grantedKeyword
      .split(/\s*(?:&|,|\band\b)\s*/i)
      .map((s) => s.trim().toLowerCase().replace(/\s+/g, "-"))
      .filter((kw) => VALID_KEYWORDS.has(kw));
    if (rawKeywords.length > 0) {
      const isEquippedStatic =
        abMeta?.kind === "static" && /\bEquipped creature\b/i.test(alignedText || stmt);
      const qk = isEquippedStatic
        ? ctx.addEquippedCreatureQuery()
        : op.targetSelector || op.selector
          ? ctx.addObjectQuery(
              op.targetSelector ?? op.selector,
              "battlefield",
              op.isMassEffect ? "all" : "target",
            )
          : ctx.lastTargetQueryKey;
      const grantDur: LinkedChoiceInstruction["duration"] =
        abMeta?.kind === "static" ? "while-source-battlefield" : dur;
      for (const kw of rawKeywords) {
        if (out.length >= 32) break;
        out.push({
          clauseKey: nextClauseKey(),
          operation: "grant-keyword",
          keyword: kw as never,
          statement: isEquippedStatic
            ? `Equipped creature has ${kw}.`
            : `Target creature gains ${kw}${grantDur === "end-of-turn" ? " until end of turn" : ""}.`,
          queryKeys: (qk ? [qk] : []) as never,
          quantityKeys: [],
          duration: grantDur,
        });
      }
      return;
    }
  }

  // 6. Composite ops (`modal-charm`, `grant-ability` with subOps) — flatten child ops too!
  if ((op.op === "modal-charm" || op.op === "grant-ability") && op.subOps && op.subOps.length > 0) {
    for (const sub of op.subOps) {
      lowerOpToInstructions(sub, ctx, out, abMeta);
    }
    return;
  }

  // 6b. Normalize `lose-life` controller statement (e.g. Vampiric Tutor's "Lose 2 life." -> "You lose 2 life.")
  if (op.op === "lose-life" && (!op.affectedPlayer || op.affectedPlayer === "you") && op.amount?.kind === "constant") {
    const vKey = ctx.addCountQuantity(op.amount);
    const pKey = ctx.addPlayerQuery("you");
    out.push({
      clauseKey: nextClauseKey(),
      operation: "lose-life",
      statement: `You lose ${op.amount.value} life.`,
      queryKeys: (pKey ? [pKey] : []) as never,
      quantityKeys: (vKey ? [vKey] : []) as never,
      duration: "one-shot",
    });
    return;
  }

  // 6c. `put-counter`: ensure `+1/+1 counter` statement wording & save `lastTargetQueryKey` for chained grants
  if (op.op === "put-counter") {
    const qKeys: string[] = [];
    if (op.targetSelector || op.selector) {
      const qk = ctx.addObjectQuery(
        op.targetSelector ?? op.selector,
        "battlefield",
        op.isMassEffect ? "all" : "target",
      );
      if (qk) qKeys.push(qk);
    }
    const vKey = op.amount ? ctx.addCountQuantity(op.amount) : null;
    const counterStmt =
      op.counterType === "P1P1" && !/\+1\/\+1 counter/i.test(stmt)
        ? `Put a +1/+1 counter on target permanent.`
        : stmt;
    out.push({
      clauseKey: nextClauseKey(),
      operation: "put-counter",
      statement: clampStatement(counterStmt, "Put a counter."),
      queryKeys: qKeys as never,
      quantityKeys: (vKey ? [vKey] : []) as never,
      duration: "one-shot",
    });
    return;
  }

  // 7. Direct canonical 1:1 mappings
  const directMap: Partial<Record<ForgeLoweredOperation["op"], string>> = {
    mill: "mill",
    discard: "discard",
    "create-token": "create-token",
    "put-counter": "put-counter",
    "remove-counter": "remove-counter",
    proliferate: "put-counter",
    "pump-modify-pt": "modify-power-toughness",
    untap: "untap",
    "gain-life": "gain-life",
    "lose-life": "lose-life",
    "drain-life": "lose-life",
    "copy-permanent": "copy-token",
    "copy-spell": "copy-spell",
    "gain-control": "change-characteristics",
    "extra-turn": "extra-turn",
    "extra-phase": "extra-turn",
    "win-game": "win-game",
    "lose-game": "choice",
    "prevent-damage": "replacement-effect",
    regenerate: "replacement-effect",
    "phase-out": "phase-out",
    "protection-grant": "change-characteristics",
    "cost-reduction": "cost-reduction",
    "additional-land-play": "additional-land-play",
    "grant-ability": "change-characteristics",
    "grant-type": op.grantedTypes?.some((t) => /LandType/i.test(t))
      ? "grant-land-types"
      : "change-characteristics",
    "stax-restriction": "attack-restriction",
    "enter-tapped": "enter-tapped",
    "replacement-doubler": "replacement-effect",
    "replacement-skip-or-modify": "replacement-effect",
    "cast-or-play-permission": "cast-permission",
    "interaction-tap-stun": "choice",
    "attach-equip": "choice",
    "transform-flip": "change-characteristics",
    shuffle: "shuffle",
    choice: "choice",
    "keyword-ability": "choice",
    unmapped: "choice",
  };

  const mappedOp = directMap[op.op] ?? "choice";
  const qKeys: string[] = [];
  if (op.selector || op.targetSelector) {
    const qk = ctx.addObjectQuery(
      op.targetSelector ?? op.selector,
      "battlefield",
      op.isMassEffect ? "all" : "target",
    );
    if (qk) qKeys.push(qk);
  }
  const vKey = op.amount ? ctx.addCountQuantity(op.amount) : null;

  out.push({
    clauseKey: nextClauseKey(),
    operation: mappedOp as never,
    statement: stmt,
    queryKeys: qKeys as never,
    quantityKeys: (vKey ? [vKey] : []) as never,
    duration:
      mappedOp === "cost-reduction" ||
      mappedOp === "additional-land-play" ||
      mappedOp === "grant-land-types" ||
      mappedOp === "attack-restriction"
        ? "while-source-battlefield"
        : dur,
  });
}

function buildActivatedCosts(
  ab: ForgeLoweredAbility,
  ctx: AbilityBuilderCtx,
  faceCardTypes: readonly string[],
): LinkedChoiceCost[] {
  const out: LinkedChoiceCost[] = [];
  if (ab.costs) {
    for (const item of ab.costs.items) {
      if (out.length >= 16) break;
      if (item.kind === "tap-source") {
        out.push({ kind: "tap-source" });
      } else if (item.kind === "mana") {
        if (item.hasX) {
          const vKey = ctx.addCountQuantity({ kind: "x-cost" });
          if (vKey) {
            out.push({
              kind: "variable-mana",
              generic: item.generic,
              pips: item.pips,
              amount: vKey as never,
            });
          }
        } else {
          out.push({
            kind: "mana",
            generic: item.generic,
            pips: item.pips,
          });
        }
      } else if (item.kind === "pay-life") {
        const vKey = ctx.addCountQuantity(
          item.amount === "X" ? { kind: "x-cost" } : { kind: "constant", value: item.amount },
        );
        if (vKey) out.push({ kind: "pay-life", amount: vKey as never });
      } else if (item.kind === "sacrifice") {
        const qk = item.isSelf
          ? ctx.addSelfSourceQuery(faceCardTypes)
          : ctx.addObjectQuery(item.selector, "battlefield", "chosen", "you", "controlled-by");
        if (qk) {
          out.push({
            kind: "sacrifice",
            queryKey: qk as never,
            count: typeof item.count === "number" && item.count > 0 ? item.count : 1,
          });
        }
      } else if (item.kind === "discard") {
        const qk = ctx.addObjectQuery(
          item.selector,
          "hand",
          item.isSelf ? "source" : "chosen",
          "you",
          "owned-by",
        );
        if (qk) {
          out.push({
            kind: "discard",
            queryKey: qk as never,
            count: typeof item.count === "number" && item.count > 0 ? item.count : 1,
          });
        }
      } else if (item.kind === "exile") {
        const qk = ctx.addObjectQuery(
          item.selector,
          normalizeZone(item.fromZone, "graveyard"),
          item.isSelf ? "source" : "chosen",
          "you",
        );
        if (qk) {
          out.push({
            kind: "exile",
            queryKey: qk as never,
            from: normalizeZone(item.fromZone, "graveyard"),
            count: typeof item.count === "number" && item.count > 0 ? item.count : 1,
          });
        }
      } else if (item.kind === "loyalty") {
        const delta = typeof item.delta === "number" ? Math.max(-100, Math.min(100, item.delta)) : 0;
        out.push({ kind: "loyalty", delta });
      } else if (item.kind === "return-to-hand") {
        const qk = ctx.addObjectQuery(undefined, "battlefield", item.isSelf ? "source" : "chosen", "you");
        if (qk) {
          out.push({
            kind: "return-to-hand",
            queryKey: qk as never,
            count: typeof item.count === "number" && item.count > 0 ? item.count : 1,
          });
        }
      } else if (item.kind === "tap-object") {
        const qk = ctx.addObjectQuery(item.selector, "battlefield", "chosen", "you");
        if (qk) {
          out.push({
            kind: "tap-object",
            queryKey: qk as never,
            count: typeof item.count === "number" && item.count > 0 ? item.count : 1,
          });
        }
      }
    }
  }
  if (out.length === 0) {
    out.push({ kind: "mana", generic: 0, pips: emptyMana() });
  }
  return out;
}

function buildTriggeredEvents(
  ab: ForgeLoweredAbility,
  ctx: AbilityBuilderCtx,
  faceCardTypes: readonly string[],
): LinkedChoiceEvent[] {
  if (ab.kind === "saga-chapter") {
    return [
      {
        kind: "chapter-resolves",
        statement: clampStatement(ab.description, `Chapter ${ab.chapterNumber ?? 1} resolves.`),
        queryKeys: [],
        countBy: "each-event",
      },
    ];
  }
  const trig = ab.trigger;
  if (!trig) {
    return [
      {
        kind: "zone-change",
        statement: clampStatement(ab.description, "Triggered event."),
        queryKeys: [],
        countBy: "each-event",
      },
    ];
  }

  const qKeys: string[] = [];
  const stmt = clampStatement(trig.statement, `Trigger: ${trig.mode}`);

  // Self-ETB trigger (e.g. Imperial Recruiter, Spellseeker): bind clean sourceQuery + canonical ETB statement
  const isSelfEtb =
    trig.canonicalEvent === "etb" &&
    Boolean(
      trig.validCard?.anyOf.some((br) =>
        br.allOf.some((p) => p.kind === "source-relation" && p.value === "source"),
      ),
    );
  if (isSelfEtb) {
    const selfKey = ctx.addSelfSourceQuery(faceCardTypes);
    return [
      {
        kind: "zone-change",
        statement: "When this source enters the battlefield.",
        queryKeys: (selfKey ? [selfKey] : []) as never,
        countBy: "each-object",
      },
    ];
  }

  if (trig.canonicalEvent === "damage-done") {
    const srcKey = trig.validSource
      ? ctx.addObjectQuery(trig.validSource, "battlefield", "event-object")
      : null;
    const dstKey = trig.validTarget
      ? trig.validTarget.isPlayerSelector
        ? ctx.addPlayerQuery(
            trig.validTarget.playerTarget === "opponent" || trig.validTarget.playerTarget === "each-opponent"
              ? "each-opponent"
              : "each-player",
          )
        : ctx.addObjectQuery(trig.validTarget, "battlefield", "event-object")
      : null;
    if (srcKey) qKeys.push(srcKey);
    if (dstKey) qKeys.push(dstKey);
    return [
      {
        kind: "damage",
        damageKind: trig.combatDamageOnly ? "combat" : "any",
        sourceQueryKey: (srcKey ?? null) as never,
        recipientQueryKey: (dstKey ?? null) as never,
        statement: stmt,
        queryKeys: qKeys as never,
        countBy: "each-event",
      },
    ];
  }

  if (trig.validCard) {
    const z =
      trig.canonicalEvent === "spell-cast"
        ? "stack"
        : trig.canonicalEvent === "dies" || trig.canonicalEvent === "discarded"
          ? "graveyard"
          : "battlefield";
    const qk = ctx.addObjectQuery(trig.validCard, z, "event-object");
    if (qk) qKeys.push(qk);
  }

  const kindMap: Record<
    Exclude<typeof trig.canonicalEvent, "damage-done">,
    | "zone-change"
    | "spell-cast"
    | "step-begins"
    | "attack"
    | "sacrifice"
    | "chapter-resolves"
    | "chapter-reached"
    | "tap-for-mana"
    | "becomes-target"
    | "draw"
  > = {
    etb: "zone-change",
    dies: "zone-change",
    ltb: "zone-change",
    "zone-change": "zone-change",
    "spell-cast": "spell-cast",
    attacks: "attack",
    blocks: "attack",
    drawn: "draw",
    discarded: "zone-change",
    sacrificed: "sacrifice",
    "counter-added": "zone-change",
    "phase-step": "step-begins",
    "tap-for-mana": "tap-for-mana",
    "life-gained": "step-begins",
    "life-lost": "step-begins",
    "becomes-target": "becomes-target",
    chapter: "chapter-resolves",
    other: "zone-change",
  };

  return [
    {
      kind: kindMap[trig.canonicalEvent],
      statement: stmt,
      queryKeys: qKeys as never,
      countBy: "each-object",
    },
  ];
}

function parseFixedEquipManaCost(
  rawDesc: string,
): { generic: number; pips: { W: number; U: number; B: number; R: number; G: number; C: number } } | null {
  const m = /^Equip:(.+)$/i.exec(rawDesc.trim());
  if (!m) return null;
  const tokens = m[1].trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return null;
  let generic = 0;
  const pips = emptyMana();
  for (const tok of tokens) {
    const clean = tok.replace(/^\{|\}$/g, "");
    if (/^\d+$/.test(clean)) {
      generic += Number(clean);
    } else if (/^[WUBRGC]+$/.test(clean)) {
      for (const ch of clean) {
        pips[ch as keyof typeof pips] += 1;
      }
    } else {
      return null;
    }
  }
  return { generic, pips };
}

function buildDefinitions(
  semanticKey: string,
  profileHash: string,
  profile: AdapterProfile,
) {
  const def = (key: string, pointer: string) => ({
    definitionId: `intrinsic:${hash({ semanticKey, profileHash, key, pointer })}`,
    key,
    pointer,
  });
  return {
    abilities: profile.abilities.map((ab, idx) => def(ab.abilityKey, `/abilities/${idx}`)),
    ruleProcedures: profile.ruleProcedures.map((proc, idx) =>
      def(proc.procedureKey, `/ruleProcedures/${idx}`),
    ),
  };
}

/**
 * Deterministically adapt a `ForgeCardIR@1` into a schema-valid `IntrinsicCapabilitySet` card entry
 * (`RuleAlignedIntrinsicProfile@12` / `rule-aligned-declarations@10`).
 */
export function adaptForgeCardIRToCapabilityCard(params: {
  ir: ForgeCardIR;
  facts: IntrinsicFacts;
  sourceId: string;
}): AdaptedForgeCardResult {
  const facts = intrinsicFactsSchema.parse(params.facts);
  const alignment: ForgeLineAlignmentSummary = { matchedByText: 0, faceFallback: 0 };
  const abilities: LinkedChoiceAbility[] = [];
  const ruleProcedures: AdapterProfile["ruleProcedures"] = [];
  const coveredLineKeys = new Set<string>();

  for (const irFace of params.ir.faces) {
    const factFace = facts.faces[irFace.faceIndex] ?? facts.faces[0];
    if (!factFace) continue;
    const faceIndex = factFace.faceIndex;
    const faceLines = factFace.abilityLines;
    const faceCardTypes = factFace.typeLine
      .split("—")[0]
      .trim()
      .split(/\s+/)
      .filter((t) => VALID_CARD_TYPES.has(t));

    // Emit Saga rule procedure if the face is a Saga
    if (
      ruleProcedures.length < 8 &&
      faceLines.length > 0 &&
      factFace.typeLine.split(/\s+/).includes("Saga")
    ) {
      ruleProcedures.push({
        procedureKey: `p${ruleProcedures.length}` as AdapterProfile["ruleProcedures"][number]["procedureKey"],
        kind: "saga-lore-turn-based",
        origin: { faceIndex, lineIndexes: [faceLines[0].lineIndex] },
        statement: "Saga lore counter chapter progression.",
        ruleNumbers: ["714.2b"],
      });
      coveredLineKeys.add(`${faceIndex}:${faceLines[0].lineIndex}`);
    }

    if (faceLines.length === 0) continue;

    for (const ab of irFace.abilities) {
      if (abilities.length >= 32) break;
      if (!ab.fullyMapped && ab.operations.every((o) => o.op === "unmapped")) {
        continue;
      }

      const aligned =
        ab.kind === "spell" && irFace.abilities.length === 1
          ? { lineIndexes: faceLines.map((fl) => fl.lineIndex), matched: true }
          : alignForgeAbilityToFaceLines(
              ab.description,
              faceLines,
              ab.chapterNumber,
              factFace.name,
            );
      if (aligned.lineIndexes.length === 0) continue;
      if (aligned.matched) alignment.matchedByText += 1;
      else alignment.faceFallback += 1;

      const alignedText = aligned.lineIndexes
        .map((li) => faceLines.find((fl) => fl.lineIndex === li)?.text ?? "")
        .join(" ")
        .trim();

      const abilityKey = `a${abilities.length}` as LinkedChoiceAbility["abilityKey"];
      const origin = { faceIndex, lineIndexes: aligned.lineIndexes };

      // Special-case `K:Equip:<fixed-mana>` -> CR 702.6a sorcery-speed activated `attach` ability!
      if (ab.kind === "keyword" && ab.forgeHead === "K:Equip" && ab.description) {
        const equipMana = parseFixedEquipManaCost(ab.description);
        if (equipMana) {
          const eqCtx = new AbilityBuilderCtx();
          const ownKey = eqCtx.addSelfSourceQuery(faceCardTypes);
          const targetKey = eqCtx.addObjectQuery(
            {
              schemaVersion: "ForgeSelectorAst@1",
              raw: "Creature.YouCtrl",
              isPlayerSelector: false,
              playerTarget: null,
              anyOf: [
                {
                  allOf: [{ kind: "card-type", operator: "is", value: "Creature" }],
                  perspective: "you",
                  relation: "controlled-by",
                  rawQualifiers: [],
                },
              ],
              rawQualifiers: [],
              structuredCoverage: 1,
            },
            "battlefield",
            "target",
            "you",
            "controlled-by",
            null,
          );
          if (ownKey && targetKey) {
            for (const li of aligned.lineIndexes) coveredLineKeys.add(`${faceIndex}:${li}`);
            abilities.push({
              abilityKey,
              kind: "activated",
              origin,
              functionScope: { kind: "zones", zones: ["battlefield"] },
              ruleNumbers: ["702.6a", "602.2"],
              queries: eqCtx.queries,
              quantities: eqCtx.quantities,
              conditions: [],
              costs: [{ kind: "mana", generic: equipMana.generic, pips: equipMana.pips }],
              activationTiming: "sorcery",
              resolution: "stack",
              limit: { kind: "none-stated" },
              instructions: [
                {
                  clauseKey: "c0",
                  operation: "attach",
                  statement: "Attach this Equipment to target creature you control.",
                  queryKeys: [ownKey, targetKey] as never,
                  quantityKeys: [],
                  duration: "one-shot",
                },
              ],
            });
            continue;
          }
        }
      }

      const ctx = new AbilityBuilderCtx();
      const instructions: LinkedChoiceInstruction[] = [];
      const hasSiblingShuffle = ab.operations.some((o) => o.op === "shuffle");
      for (const op of ab.operations) {
        lowerOpToInstructions(op, ctx, instructions, {
          kind: ab.kind,
          alignedText,
          hasSiblingShuffle,
        });
      }
      if (instructions.length === 0) continue;

      for (const li of aligned.lineIndexes) coveredLineKeys.add(`${faceIndex}:${li}`);

      if (ab.kind === "spell") {
        abilities.push({
          abilityKey,
          kind: "spell",
          origin,
          functionScope: { kind: "zones", zones: ["stack"] },
          ruleNumbers: ["608.2c"],
          queries: ctx.queries,
          quantities: ctx.quantities,
          conditions: [],
          instructions,
        });
      } else if (ab.kind === "activated") {
        const costs = buildActivatedCosts(ab, ctx, faceCardTypes);
        const isBasicIntrinsicMana = ab.forgeHead === "CR:305.6:BasicLandMana";
        abilities.push({
          abilityKey,
          kind: "activated",
          origin,
          functionScope: { kind: "zones", zones: ["battlefield"] },
          ruleNumbers: isBasicIntrinsicMana
            ? ["305.6", "605.1a", "602.2"]
            : ab.isManaAbility
              ? ["605.1a", "602.2"]
              : ["602.2"],
          queries: ctx.queries,
          quantities: ctx.quantities,
          conditions: [],
          instructions,
          costs,
          activationTiming: ab.isManaAbility
            ? "mana-ability-windows"
            : ab.costs?.isLoyaltyCost
              ? "loyalty"
              : ab.isSorceryTiming
                ? "sorcery"
                : "priority",
          resolution: ab.isManaAbility ? "mana-ability" : "stack",
          limit: ab.oncePerTurn
            ? { kind: "per-turn", count: 1, scope: "each-turn" }
            : { kind: "none-stated" },
        });
      } else if (ab.kind === "triggered" || ab.kind === "saga-chapter") {
        const events = buildTriggeredEvents(ab, ctx, faceCardTypes);
        abilities.push({
          abilityKey,
          kind: "triggered",
          origin,
          functionScope: { kind: "zones", zones: ["battlefield"] },
          ruleNumbers: ab.kind === "saga-chapter" ? ["714.2b", "603.1"] : ["603.1"],
          queries: ctx.queries,
          quantities: ctx.quantities,
          conditions: [],
          instructions,
          events,
          limit: ab.oncePerTurn
            ? { kind: "per-turn", count: 1, scope: "each-turn" }
            : { kind: "none-stated" },
        });
      } else {
        // static / replacement / keyword
        // CR 113.6a + CR 205.3i CDA support for lands like Planar Nexus ("is every nonbasic land type").
        const isSelfLandTypeCda =
          ab.kind === "static" &&
          instructions.some((inst) => inst.operation === "grant-land-types") &&
          /\bevery\s+(?:nonbasic\s+)?land\s+type\b/i.test(ab.description ?? "");

        if (isSelfLandTypeCda) {
          const cdaQueries: LinkedChoiceQuery[] = ctx.queries.map((q) =>
            q.kind === "objects"
              ? {
                  ...q,
                  location: { kind: "source-context" as const },
                  selection: "source" as const,
                  perspective: "any" as const,
                  relation: "any" as const,
                  objects: { anyOf: [{ allOf: [{ kind: "source-relation" as const, value: "source" as const }] }] },
                }
              : q,
          );
          abilities.push({
            abilityKey,
            kind: "static",
            origin,
            functionScope: { kind: "rule-defined", ruleNumber: "113.6a" },
            ruleNumbers: ["113.6a", "205.3i", "604.1"],
            queries: cdaQueries,
            quantities: ctx.quantities,
            conditions: [],
            instructions,
          });
        } else {
          abilities.push({
            abilityKey,
            kind: "static",
            origin,
            functionScope: { kind: "zones", zones: ["battlefield"] },
            ruleNumbers: ab.kind === "replacement" ? ["614.1"] : ["604.1"],
            queries: ctx.queries,
            quantities: ctx.quantities,
            conditions: [],
            instructions,
          });
        }
      }
    }
  }

  // Record any uncovered `abilityLines` honestly in `unmodeledLines` (never crashes!)
  const unmodeledLines: AdapterProfile["unmodeledLines"] = [];
  for (const face of facts.faces) {
    for (const line of face.abilityLines) {
      if (unmodeledLines.length >= 64) break;
      if (!coveredLineKeys.has(`${face.faceIndex}:${line.lineIndex}`)) {
        unmodeledLines.push({
          faceIndex: face.faceIndex,
          lineIndex: line.lineIndex,
          reason: "forge-unmapped-or-unaligned-line",
        });
      }
    }
  }

  const profile = v16ProfileSchema.parse({
    schemaVersion: FORGE_ADAPTER_PROFILE_SCHEMA,
    oracleId: facts.oracleId,
    abilities,
    ruleProcedures,
    unmodeledLines,
    linkedChoices: [],
  });

  const factsHash = hash(facts);
  const profileHash = hash(profile);
  const semanticKey = hash({
    oracleId: facts.oracleId,
    factsHash,
    forgeIrHash: params.ir.irHash,
    adapterVersion: FORGE_ADAPTER_PRODUCER_VERSION,
  });
  const defs = buildDefinitions(semanticKey, profileHash, profile);

  return {
    card: {
      oracleId: facts.oracleId,
      sourceId: params.sourceId,
      factsHash,
      semanticKey,
      profileHash,
      profile,
      profileSchemaVersion: FORGE_ADAPTER_PROFILE_SCHEMA,
      grammarVersion: FORGE_ADAPTER_GRAMMAR_VERSION,
      producerVersion: FORGE_ADAPTER_PRODUCER_VERSION,
      auditVersion: FORGE_ADAPTER_AUDIT_VERSION,
      abilities: defs.abilities,
      ruleProcedures: defs.ruleProcedures,
    },
    source: params.ir.source,
    alignment,
    unmappedAbilityCount: params.ir.summary.unmappedAbilities,
    unmodeledLineCount: unmodeledLines.length,
  };
}

/**
 * Zero-LLM graceful partial fallback for the ~15 missing Forge cards (or brand-new spoiler cards)
 * when neither `forge-catalog-v1.sqlite` nor legacy `catalog-v1.sqlite` has an entry.
 * Produces a 100% schema-valid `RuleAlignedIntrinsicProfile@12` with honest `unmodeledLines`
 * so the deck pipeline never crashes and passes Oracle text through to deck-level analysis.
 */
export function buildCrPartialFallbackCapabilityCard(params: {
  facts: IntrinsicFacts;
  sourceId: string;
}): AdaptedForgeCardResult {
  const facts = intrinsicFactsSchema.parse(params.facts);
  const unmodeledLines: AdapterProfile["unmodeledLines"] = [];
  for (const face of facts.faces) {
    for (const line of face.abilityLines) {
      if (unmodeledLines.length >= 64) break;
      unmodeledLines.push({
        faceIndex: face.faceIndex,
        lineIndex: line.lineIndex,
        reason: "missing-forge-script-cr-partial-fallback",
      });
    }
  }

  const profile = v16ProfileSchema.parse({
    schemaVersion: FORGE_ADAPTER_PROFILE_SCHEMA,
    oracleId: facts.oracleId,
    abilities: [],
    ruleProcedures: [],
    unmodeledLines,
    linkedChoices: [],
  });

  const factsHash = hash(facts);
  const profileHash = hash(profile);
  const semanticKey = hash({
    oracleId: facts.oracleId,
    factsHash,
    fallback: "cr-partial-fallback",
  });
  const defs = buildDefinitions(semanticKey, profileHash, profile);

  return {
    card: {
      oracleId: facts.oracleId,
      sourceId: params.sourceId,
      factsHash,
      semanticKey,
      profileHash,
      profile,
      profileSchemaVersion: FORGE_ADAPTER_PROFILE_SCHEMA,
      grammarVersion: FORGE_ADAPTER_GRAMMAR_VERSION,
      producerVersion: "forge-cr-partial-fallback@1.0.0",
      auditVersion: "cr-partial-fallback-v1",
      abilities: defs.abilities,
      ruleProcedures: defs.ruleProcedures,
    },
    source: "cr-partial-fallback",
    alignment: { matchedByText: 0, faceFallback: 0 },
    unmappedAbilityCount: 0,
    unmodeledLineCount: unmodeledLines.length,
  };
}

/**
 * Assemble a complete, schema-verified `IntrinsicCapabilitySet@1` from adapted Forge cards.
 */
export function assembleForgeIntrinsicCapabilitySet(params: {
  cards: readonly IntrinsicCapabilitySet["cards"][number][];
  forgeCommitSha: string;
  consumerVersion?: "1" | "2";
}): IntrinsicCapabilitySet {
  const snapshotId = hash({
    kind: "forge-semantic-catalog",
    forgeCommitSha: params.forgeCommitSha,
    compilerVersion: FORGE_COMPILER_VERSION,
    cardKeys: params.cards.map((c) => `${c.oracleId}:${c.semanticKey}`),
  });
  const receiptHash = hash({
    kind: "forge-deterministic-receipt",
    forgeCommitSha: params.forgeCommitSha,
    profileHashes: params.cards.map((c) => c.profileHash),
  });

  return capabilitySetSchema.parse({
    schemaVersion: "IntrinsicCapabilitySet@1",
    label: "Agent Fixture",
    executionKind: "codex-agent-fixture",
    semanticSnapshotId: snapshotId,
    receiptHash,
    executionProof: false,
    productionPublished: false,
    consumer: {
      id: "basic-analysis",
      version: params.consumerVersion ?? "2",
    },
    cards: [...params.cards],
  });
}
