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
import { linkedChoiceProfileSchema } from "../semantics/rule-declarations-linked-choice";
import {
  FORGE_COMPILER_VERSION,
  type ForgeCardIR,
  type ForgeCountExpr,
  type ForgeLoweredAbility,
  type ForgeLoweredOperation,
  type ForgeSelectorAst,
} from "./contracts";

export const FORGE_ADAPTER_PROFILE_SCHEMA = "RuleAlignedIntrinsicProfile@12" as const;
export const FORGE_ADAPTER_GRAMMAR_VERSION = "rule-aligned-declarations@10" as const;
export const FORGE_ADAPTER_PRODUCER_VERSION = `forge-compiler@${FORGE_COMPILER_VERSION}` as const;
export const FORGE_ADAPTER_AUDIT_VERSION = "forge-deterministic-v1" as const;

type LinkedChoiceProfile = z.infer<typeof linkedChoiceProfileSchema>;
type LinkedChoiceAbility = LinkedChoiceProfile["abilities"][number];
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
const VALID_KEYWORDS = new Set([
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
]);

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

function normalizeAlignText(text: string): string {
  return text
    .toLowerCase()
    .replace(/\{[^}]+\}/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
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
    const normDesc = normalizeAlignText(description);
    if (normDesc.length >= 4) {
      // Pass 1: exact substring match
      for (const line of faceLines) {
        const normLine = normalizeAlignText(line.text);
        if (normLine.includes(normDesc) || (normLine.length >= 6 && normDesc.includes(normLine))) {
          return { lineIndexes: [line.lineIndex], matched: true };
        }
      }
      // Pass 2: best token Jaccard overlap >= 0.32
      let bestIdx = -1;
      let bestScore = 0;
      for (const line of faceLines) {
        const score = tokenJaccard(normDesc, normalizeAlignText(line.text));
        if (score > bestScore) {
          bestScore = score;
          bestIdx = line.lineIndex;
        }
      }
      if (bestIdx >= 0 && bestScore >= 0.32) {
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

  addObjectQuery(
    ast: ForgeSelectorAst | undefined,
    zone: "library" | "hand" | "battlefield" | "graveyard" | "exile" | "command" | "stack",
    selection: "all" | "target" | "up-to" | "chosen" | "source" | "enchanted-object" | "event-object" | "created-object" | "referenced-object",
    overridePerspective?: "you" | "opponent" | "each-opponent" | "each-player" | "any",
  ): string | null {
    if (this.queries.length >= 16) return null;
    const queryKey = `q${this.queries.length}` as LinkedChoiceQuery["queryKey"];
    const sel = buildSelectorObject(ast);
    const perspective = overridePerspective ?? sel.perspective;
    this.queries.push({
      queryKey,
      kind: "objects",
      location: { kind: "zone", zone },
      selection,
      perspective,
      relation: sel.relation,
      objects: { anyOf: sel.anyOf } as never,
      qualifier: sel.qualifier,
    });
    return queryKey;
  }

  addPlayerQuery(
    players: "you" | "each-opponent" | "each-player" | "target-opponent" | "target-controller" | "object-owner" | "event-player" | "chosen-player",
  ): string | null {
    if (this.queries.length >= 16) return null;
    const queryKey = `q${this.queries.length}` as LinkedChoiceQuery["queryKey"];
    this.queries.push({
      queryKey,
      kind: "players",
      players,
    });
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
): void {
  if (out.length >= 32) return;
  const nextClauseKey = () => `c${out.length}` as LinkedChoiceInstruction["clauseKey"];
  const stmt = clampStatement(op.statement, op.op);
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

  // 2. Tutor / Library Search
  if (op.op === "tutor-search") {
    const qk = ctx.addObjectQuery(op.selector, "library", "chosen", "you");
    const vKey = ctx.addCountQuantity(op.amount);
    const destText = op.destinationZone ? ` Put it into ${op.destinationZone}.` : "";
    out.push({
      clauseKey: nextClauseKey(),
      operation: "search",
      statement: clampStatement(`${stmt}${/put|battlefield|hand|graveyard|top/i.test(stmt) ? "" : destText}`, "Search your library."),
      queryKeys: (qk ? [qk] : []) as never,
      quantityKeys: (vKey ? [vKey] : []) as never,
      duration: "one-shot",
    });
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
    out.push({
      clauseKey: nextClauseKey(),
      operation: "draw",
      statement: stmt,
      queryKeys: (pKey ? [pKey] : []) as never,
      quantityKeys: (vKey ? [vKey] : []) as never,
      duration: "one-shot",
    });
    return;
  }

  if (op.op === "dig-selection" || op.op === "impulse-draw") {
    const qk = ctx.addObjectQuery(op.selector, "library", "chosen", "you");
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
    const vKey = ctx.addCountQuantity(op.amount);
    out.push({
      clauseKey: nextClauseKey(),
      operation: "scry",
      statement: stmt,
      queryKeys: [],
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

  // 5. Keywords
  if (op.op === "keyword-ability" && op.grantedKeyword) {
    const kwLow = op.grantedKeyword.toLowerCase();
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

  // 6. Composite ops (`modal-charm`, `grant-ability` with subOps) — flatten child ops too!
  if ((op.op === "modal-charm" || op.op === "grant-ability") && op.subOps && op.subOps.length > 0) {
    for (const sub of op.subOps) {
      lowerOpToInstructions(sub, ctx, out);
    }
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
        const qk = ctx.addObjectQuery(
          item.selector,
          "battlefield",
          item.isSelf ? "source" : "chosen",
          "you",
        );
        if (qk) {
          out.push({
            kind: "sacrifice",
            queryKey: qk as never,
            count: typeof item.count === "number" && item.count > 0 ? item.count : 1,
          });
        }
      } else if (item.kind === "discard") {
        const qk = ctx.addObjectQuery(item.selector, "hand", item.isSelf ? "source" : "chosen", "you");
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

function buildDefinitions(
  semanticKey: string,
  profileHash: string,
  profile: LinkedChoiceProfile,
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
  const ruleProcedures: LinkedChoiceProfile["ruleProcedures"] = [];
  const coveredLineKeys = new Set<string>();

  for (const irFace of params.ir.faces) {
    const factFace = facts.faces[irFace.faceIndex] ?? facts.faces[0];
    if (!factFace) continue;
    const faceIndex = factFace.faceIndex;
    const faceLines = factFace.abilityLines;

    // Emit Saga rule procedure if the face is a Saga
    if (
      ruleProcedures.length < 8 &&
      faceLines.length > 0 &&
      factFace.typeLine.split(/\s+/).includes("Saga")
    ) {
      ruleProcedures.push({
        procedureKey: `p${ruleProcedures.length}` as LinkedChoiceProfile["ruleProcedures"][number]["procedureKey"],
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

      const aligned = alignForgeAbilityToFaceLines(ab.description, faceLines, ab.chapterNumber);
      if (aligned.lineIndexes.length === 0) continue;
      if (aligned.matched) alignment.matchedByText += 1;
      else alignment.faceFallback += 1;

      const ctx = new AbilityBuilderCtx();
      const instructions: LinkedChoiceInstruction[] = [];
      for (const op of ab.operations) {
        lowerOpToInstructions(op, ctx, instructions);
      }
      if (instructions.length === 0) continue;

      const abilityKey = `a${abilities.length}` as LinkedChoiceAbility["abilityKey"];
      const origin = { faceIndex, lineIndexes: aligned.lineIndexes };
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
        const costs = buildActivatedCosts(ab, ctx);
        abilities.push({
          abilityKey,
          kind: "activated",
          origin,
          functionScope: { kind: "zones", zones: ["battlefield"] },
          ruleNumbers: ab.isManaAbility ? ["605.1a", "602.2"] : ["602.2"],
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
        const events = buildTriggeredEvents(ab, ctx);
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
  const unmodeledLines: LinkedChoiceProfile["unmodeledLines"] = [];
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

  const profile = linkedChoiceProfileSchema.parse({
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
  const unmodeledLines: LinkedChoiceProfile["unmodeledLines"] = [];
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

  const profile = linkedChoiceProfileSchema.parse({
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
