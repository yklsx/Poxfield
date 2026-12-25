import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import {
  isAlwaysTappedLand,
  isUtilityAlwaysTappedLand,
} from "@/modules/data-foundation/cr-rules";
import type {
  ForgeCardIR,
  ForgeLoweredOperation,
} from "@/modules/data-foundation/forge-compiler/contracts";
import { forgeSelectorTargetsLandsOnly } from "@/modules/data-foundation/forge-compiler/forge-selector-evaluator";
import { resolveDefaultForgeCatalogPath } from "@/modules/data-foundation/forge-compiler/forge-catalog-store";
import { sha256HexUtf8 } from "@/modules/deck-analysis/01-basic-analysis/analysis-deck-key";
import { cardDatasetVersion } from "@/modules/data-foundation/scryfall-card-data";
import type { AssistantRoleFilterTag } from "../contracts";

export const ASSISTANT_DERIVED_INDEX_SCHEMA_VERSION = "AssistantDerivedIndex@5" as const;

export type NormalizedForgeHint = {
  facet: "ability" | "type" | "keyword" | "color" | "name";
  value: string;
};

export type ForgeCardSignalSummary = {
  entersTapped: boolean;
  isFreeSacOutlet: boolean;
  hasDoubler: boolean;
  hasCostReducer: boolean;
  hasStaxLock: boolean;
  hasExtraTurn: boolean;
  hasTutor: boolean;
  hasMassLandDenial: boolean;
  hasCounterSynergy: boolean;
};

type IndexSourceCardRow = {
  oracle_id: string;
  name: string;
  type_line: string | null;
  oracle_text: string | null;
  keywords: string | null;
  produced_mana: string | null;
  cmc: number;
};

export function isCardAlwaysTappedLand(
  typeLine: string,
  oracleText: string,
  producedMana?: readonly string[],
): boolean {
  return isAlwaysTappedLand({ typeLine, oracleText, producedMana });
}

/**
 * Identify lands that enter tapped intentionally because they provide real functional utility
 * via the CR 602/605/614 structural exclusion layer (single source of truth).
 */
export function isCardUtilityTappedLand(
  typeLine: string,
  oracleText: string,
  keywords?: readonly string[],
  producedMana?: readonly string[],
): boolean {
  return isUtilityAlwaysTappedLand({ typeLine, oracleText, keywords, producedMana });
}

/**
 * Deterministic, zero-LLM functional role tagger derived solely from immutable card facts.
 * Never consumes offline card scores.
 */
export function classifyDeterministicRoleTags(row: {
  typeLine: string;
  oracleText: string;
  keywords: readonly string[];
  producedMana: readonly string[];
  cmc: number;
}): AssistantRoleFilterTag[] {
  const tags = new Set<AssistantRoleFilterTag>();
  const frontType = (row.typeLine.split("//")[0] ?? row.typeLine).split("—")[0] ?? "";
  const isLand = /\bLand\b/.test(frontType);
  const text = row.oracleText.toLowerCase();
  const fullType = row.typeLine.toLowerCase();

  if (isLand) {
    if (!isCardAlwaysTappedLand(row.typeLine, row.oracleText, row.producedMana)) {
      tags.add("untapped-land");
    }
    if (
      isCardUtilityTappedLand(row.typeLine, row.oracleText, row.keywords, row.producedMana) ||
      /\bchannel\b|\bsurveil\b/.test(text)
    ) {
      tags.add("modal-utility-land");
    }
    const coloredMana = row.producedMana.filter((c) => ["W", "U", "B", "R", "G"].includes(c));
    if (
      coloredMana.length >= 2 ||
      /add one mana of any color|search your library for a (?:basic )?(?:land|plains|island|swamp|mountain|forest)/.test(
        text,
      )
    ) {
      tags.add("fixing-land");
    }
  } else {
    // Mana acceleration / ramp
    if (
      /\bartifact\b/.test(frontType.toLowerCase()) &&
      (row.producedMana.length > 0 || /add \{/.test(text) || /add (?:one|two|three) mana/.test(text))
    ) {
      tags.add("mana-rock");
      tags.add("ramp");
    }
    if (
      /search your library for (?:a |up to (?:two|three) )?(?:basic )?(?:land|plains|island|swamp|mountain|forest).*?onto the battlefield/.test(
        text,
      ) ||
      /you may play an additional land/.test(text)
    ) {
      tags.add("land-ramp");
      tags.add("ramp");
    }
    if (
      /\bcreature\b/.test(frontType.toLowerCase()) &&
      row.cmc <= 3 &&
      (row.producedMana.length > 0 || /\{t\}: add /.test(text))
    ) {
      tags.add("ramp");
    }
  }

  // Card draw / advantage
  if (/draw (?:a |two |three |four |x |\d+ )?cards?|look at the top .*? put .*? into your hand/.test(text)) {
    tags.add("card-draw");
  }

  // Tutor (non-land search)
  if (
    /search your library for a (?:card|creature|artifact|enchantment|instant|sorcery|planeswalker|equipment|aura)/.test(
      text,
    )
  ) {
    tags.add("tutor");
  }

  // Board wipe
  if (
    /(?:destroy|exile) all (?:creatures|nonland permanents|artifacts|enchantments|permanents)|all creatures get -\d+\/-\d+|each creature deals|deals \d+ damage to each creature/.test(
      text,
    )
  ) {
    tags.add("board-wipe");
    tags.add("removal");
  }

  // Targeted removal
  if (
    /(?:destroy|exile) target (?:creature|artifact|enchantment|permanent|nonland permanent|planeswalker)|return target (?:nonland permanent|creature|permanent) to its owner's hand/.test(
      text,
    )
  ) {
    tags.add("removal");
  }

  // Counterspell
  if (/counter target (?:spell|noncreature|creature|instant|sorcery|activated|triggered)/.test(text)) {
    tags.add("counterspell");
  }

  // Graveyard hate
  if (
    /exile (?:all cards from |target |up to .*? )?(?:graveyard|cards? (?:from|in) (?:a |an opponent's |all )?graveyards?)|cards in graveyards can't/.test(
      text,
    )
  ) {
    tags.add("graveyard-hate");
  }

  // Protection
  if (
    /(?:gains?|have|has) (?:hexproof|indestructible|shroud|ward|protection from)|phase(?:s)? out/.test(
      text,
    )
  ) {
    tags.add("protection");
  }

  // Recursion
  if (
    /return (?:target |all |a )?.*?(?:card|creature|artifact|enchantment|permanent)s? from your graveyard to (?:the battlefield|your hand)|you may (?:cast|play) .*? from your graveyard/.test(
      text,
    )
  ) {
    tags.add("recursion");
  }

  // Theme synergies
  if (/enchantment|constellation|aura\b/.test(text) || /\benchantment\b/.test(fullType)) {
    if (/whenever (?:you cast an enchantment|an enchantment enters)|for each enchantment|enchantment spells you cast/.test(text)) {
      tags.add("enchantment-synergy");
    }
  }
  if (/whenever (?:you cast an artifact|an artifact enters)|for each artifact|artifact spells you cast|affinity for artifacts/.test(text)) {
    tags.add("artifact-synergy");
  }
  if (/sacrifice (?:a|another) (?:creature|artifact|enchantment|permanent):/.test(text)) {
    tags.add("sacrifice-outlet");
  }
  if (/create (?:a |an |two |three |x |\d+ )?.*? token/.test(text)) {
    tags.add("token-generator");
  }
  if (/you gain (?:\d+|x) life|whenever you gain life|lifelink/.test(text) || row.keywords.some((k) => k.toLowerCase() === "lifelink")) {
    tags.add("lifegain");
  }

  // Commander archetype & engine tags (AssistantDerivedIndex@2)
  if (
    /\bsurveil\b|\bmill\b|put .*? from your library into your graveyard|search your library for a .*? put (?:that card|it) into your graveyard|draw .*?, then discard|connive|dredge/.test(
      text,
    )
  ) {
    tags.add("graveyard-enabler");
  }
  if (
    /exile (?:target |another |up to .*? )?.*? then return (?:it|that card|those cards) to the battlefield|flicker|blink/.test(
      text,
    )
  ) {
    tags.add("blink-flicker");
  }
  if (
    /enter(?:s| the battlefield)? as a copy of|create a token that's a copy of|becomes a copy of/.test(
      text,
    )
  ) {
    tags.add("clone-copy");
  }
  if (
    /\bcreature\b/.test(frontType.toLowerCase()) &&
    /when .*? enters(?: the battlefield)?,/.test(text)
  ) {
    tags.add("etb-value-creature");
  }
  if (
    !isLand &&
    row.cmc <= 2 &&
    (tags.has("removal") || tags.has("counterspell") || tags.has("protection") || tags.has("graveyard-hate"))
  ) {
    tags.add("cheap-interaction");
  }

  // Commander outlet, looter & creature-utility tags (AssistantDerivedIndex@4)
  if (
    /whenever (?:another |a )?creature(?:s)?(?: you control)? (?:enters|dies|leaves).*?(?:each opponent loses|target opponent loses|deals? \d+ damage to (?:each opponent|any target|target player)|mills? )/i.test(
      text,
    ) ||
    /whenever (?:another |a )?(?:permanent|artifact|creature)(?: you control)? enters.*?(?:each opponent mills|each opponent loses)/i.test(
      text,
    )
  ) {
    tags.add("etb-death-outlet");
  }
  if (
    /draw (?:a |two |three )?cards?, then discard|discard a card: draw|connive|blood token|loot/.test(
      text,
    )
  ) {
    tags.add("looter-discard");
  }
  if (/\bcreature\b/.test(frontType.toLowerCase()) && tags.has("ramp")) {
    tags.add("creature-ramp");
  }
  if (/\bcreature\b/.test(frontType.toLowerCase()) && (tags.has("removal") || tags.has("graveyard-hate"))) {
    tags.add("creature-removal");
  }
  if (
    isLand &&
    !isCardAlwaysTappedLand(row.typeLine, row.oracleText) &&
    (/draw a card|surveil|mill|hexproof|indestructible|return target|exile target|create a .*?token|sacrifice /.test(
      text,
    ) ||
      /\bchannel\b/.test(text))
  ) {
    tags.add("utility-untapped-land");
  }

  return [...tags].sort();
}

function defaultDerivedIndexPath(cardDataVersion: string): string {
  const hash16 = sha256HexUtf8(cardDataVersion).slice(0, 16);
  const baseDir = process.env.POX_ASSISTANT_INDEX_DIR
    ? path.resolve(process.env.POX_ASSISTANT_INDEX_DIR)
    : path.join(process.cwd(), "data", "assistant-search-indexes");
  return path.join(baseDir, `assistant-index-${hash16}.sqlite`);
}

function flattenForgeOps(ops: readonly ForgeLoweredOperation[]): ForgeLoweredOperation[] {
  const out: ForgeLoweredOperation[] = [];
  for (const op of ops) {
    out.push(op);
    if (op.subOps && op.subOps.length > 0) out.push(...flattenForgeOps(op.subOps));
  }
  return out;
}

/**
 * Normalize raw Forge `DeckHas` / `DeckNeeds` / `DeckHints` expressions
 * (e.g. `Ability$Surveil|Graveyard`, `Keyword$Madness & Ability$Delirium`, `Ability$Mana.Colorless`)
 * into clean lowercase player-safe `{ facet, value }` pairs with zero raw Forge DSL tokens.
 */
export function parseForgeHintExpressions(rawHints: readonly string[]): NormalizedForgeHint[] {
  const seen = new Set<string>();
  const out: NormalizedForgeHint[] = [];

  const normalizeValue = (facet: NormalizedForgeHint["facet"], rawVal: string): string => {
    const trimmed = rawVal.trim();
    if (!trimmed) return "";
    if (facet === "ability" && /^mana\.colorless$/i.test(trimmed)) return "colorless-mana";
    return trimmed
      .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
      .replace(/[._\s]+/g, "-")
      .replace(/[^a-zA-Z0-9-]/g, "")
      .toLowerCase()
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "");
  };

  for (const expr of rawHints) {
    if (!expr) continue;
    for (const clause of expr.split("&")) {
      const trimmedClause = clause.trim();
      if (!trimmedClause) continue;
      const dollarIdx = trimmedClause.indexOf("$");
      if (dollarIdx <= 0) continue;
      const rawFacet = trimmedClause.slice(0, dollarIdx).trim().toLowerCase();
      const facet: NormalizedForgeHint["facet"] | null =
        rawFacet === "ability"
          ? "ability"
          : rawFacet === "type"
            ? "type"
            : rawFacet === "keyword"
              ? "keyword"
              : rawFacet === "color"
                ? "color"
                : rawFacet === "name"
                  ? "name"
                  : null;
      if (!facet) continue;
      const valuesPart = trimmedClause.slice(dollarIdx + 1);
      for (const rawVal of valuesPart.split("|")) {
        const value = normalizeValue(facet, rawVal);
        if (!value || value.length > 40) continue;
        const key = `${facet}:${value}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push({ facet, value });
        }
      }
    }
  }
  return out;
}

/**
 * Derive structured `AssistantRoleFilterTag`s and lightweight policy/engine signals
 * directly from a compiled `ForgeCardIR@1` (32,642 Commander-legal cards, 0 LLM, 0 scores).
 */
export function deriveAssistantSignalsFromForgeIR(
  ir: ForgeCardIR,
  meta: { isLand: boolean; isCreature: boolean; isArtifact: boolean; cmc: number },
): { roleTags: AssistantRoleFilterTag[]; signals: ForgeCardSignalSummary } {
  const tags = new Set<AssistantRoleFilterTag>();
  const signals: ForgeCardSignalSummary = {
    entersTapped: Boolean(ir.summary.entersTapped),
    isFreeSacOutlet: false,
    hasDoubler: false,
    hasCostReducer: false,
    hasStaxLock: false,
    hasExtraTurn: false,
    hasTutor: false,
    hasMassLandDenial: false,
    hasCounterSynergy: false,
  };

  for (const face of ir.faces) {
    for (const ab of face.abilities) {
      const ops = flattenForgeOps(ab.operations);
      const costs = ab.costs?.items ?? [];

      // Free repeatable non-self sacrifice outlet (e.g., Carrion Feeder, Viscera Seer, Ashnod's Altar)
      const nonSelfSacCost = costs.find((c) => c.kind === "sacrifice" && !c.isSelf);
      if (nonSelfSacCost) {
        tags.add("sacrifice-outlet");
        if (
          ab.kind === "activated" &&
          !ab.costs?.tapsSelf &&
          !ab.costs?.sacrificesSelf &&
          !ab.oncePerTurn &&
          (ab.costs?.totalManaValue ?? 0) === 0
        ) {
          signals.isFreeSacOutlet = true;
          tags.add("free-sac-outlet");
        }
      }

      // Counter-removal cost (e.g., Tayam RemoveAnyCounter)
      if (costs.some((c) => c.kind === "remove-counters")) {
        signals.hasCounterSynergy = true;
        tags.add("counter-synergy");
      }

      // ETB value creature check (self-ETB triggered ability)
      if (
        meta.isCreature &&
        ab.kind === "triggered" &&
        ab.trigger?.canonicalEvent === "etb"
      ) {
        tags.add("etb-value-creature");
      }

      const isEtbOrDiesTrigger =
        ab.kind === "triggered" &&
        (ab.trigger?.canonicalEvent === "etb" ||
          ab.trigger?.canonicalEvent === "dies" ||
          ab.trigger?.canonicalEvent === "ltb");

      for (const op of ops) {
        if (op.op === "add-mana" && !meta.isLand) {
          if (meta.isArtifact) {
            tags.add("mana-rock");
            tags.add("ramp");
          } else if (meta.isCreature && meta.cmc <= 3) {
            tags.add("creature-ramp");
            tags.add("ramp");
          } else if (meta.cmc <= 4) {
            tags.add("ramp");
          }
        }
        if (
          op.op === "additional-land-play" ||
          (op.op === "tutor-search" &&
            op.destinationZone === "battlefield" &&
            op.affectedPlayer !== "opponent" &&
            op.affectedPlayer !== "targeted-controller" &&
            forgeSelectorTargetsLandsOnly(op.selector))
        ) {
          tags.add("land-ramp");
          if (!meta.isLand) tags.add("ramp");
        }
        if (
          op.op === "tutor-search" &&
          op.affectedPlayer !== "opponent" &&
          op.affectedPlayer !== "targeted-controller" &&
          !forgeSelectorTargetsLandsOnly(op.selector)
        ) {
          tags.add("tutor");
          signals.hasTutor = true;
        }
        if (
          (op.op === "draw" ||
            op.op === "impulse-draw" ||
            op.op === "delayed-card-advantage" ||
            op.op === "dig-selection") &&
          op.affectedPlayer !== "opponent" &&
          op.affectedPlayer !== "targeted-controller"
        ) {
          tags.add("card-draw");
        }
        if (op.op === "loot-connive" && op.affectedPlayer !== "opponent") {
          tags.add("looter-discard");
          tags.add("graveyard-enabler");
        }
        if (
          (op.op === "mill" || op.op === "surveil") &&
          op.affectedPlayer !== "opponent"
        ) {
          tags.add("graveyard-enabler");
        }
        if (
          op.op === "discard" &&
          op.affectedPlayer === "you"
        ) {
          tags.add("graveyard-enabler");
        }
        if (
          op.op === "recursion-reanimate" &&
          op.affectedPlayer !== "opponent" &&
          op.affectedPlayer !== "targeted-controller"
        ) {
          tags.add("recursion");
        }
        if (op.op === "blink-flicker") tags.add("blink-flicker");
        if (op.op === "copy-permanent" || op.op === "copy-spell") tags.add("clone-copy");
        if (
          op.op === "create-token" &&
          op.affectedPlayer !== "opponent" &&
          op.affectedPlayer !== "targeted-controller"
        ) {
          tags.add("token-generator");
        }
        if (
          op.op === "interaction-destroy-removal" ||
          op.op === "interaction-exile-removal" ||
          op.op === "interaction-sacrifice-removal" ||
          op.op === "interaction-damage" ||
          op.op === "interaction-bounce"
        ) {
          tags.add("removal");
          if (op.isMassEffect) {
            tags.add("board-wipe");
            if (forgeSelectorTargetsLandsOnly(op.selector)) {
              signals.hasMassLandDenial = true;
            }
          }
          if (meta.isCreature) tags.add("creature-removal");
          if (!meta.isLand && meta.cmc <= 2) tags.add("cheap-interaction");
        }
        if (op.op === "interaction-counterspell") {
          tags.add("counterspell");
          if (!meta.isLand && meta.cmc <= 2) tags.add("cheap-interaction");
        }
        if (op.op === "interaction-graveyard-hate") {
          tags.add("graveyard-hate");
          if (meta.isCreature) tags.add("creature-removal");
          if (!meta.isLand && meta.cmc <= 2) tags.add("cheap-interaction");
        }
        if (
          op.op === "protection-grant" ||
          op.op === "phase-out" ||
          op.op === "regenerate"
        ) {
          tags.add("protection");
          if (!meta.isLand && meta.cmc <= 2) tags.add("cheap-interaction");
        }
        if (
          (op.op === "gain-life" || op.op === "drain-life") &&
          op.affectedPlayer !== "opponent" &&
          op.affectedPlayer !== "targeted-controller"
        ) {
          tags.add("lifegain");
        }
        if (
          isEtbOrDiesTrigger &&
          (op.op === "drain-life" ||
            (op.op === "lose-life" && op.affectedPlayer !== "you") ||
            (op.op === "mill" && op.affectedPlayer === "opponent") ||
            (op.op === "interaction-damage" && op.selector?.isPlayerSelector))
        ) {
          tags.add("etb-death-outlet");
        }
        if (op.op === "put-counter" || op.op === "proliferate") {
          const cType = op.counterType?.toUpperCase() ?? "";
          if (cType !== "M1M1" && cType !== "STUN") {
            signals.hasCounterSynergy = true;
            tags.add("counter-synergy");
          }
        }
        if (op.op === "replacement-doubler") {
          signals.hasDoubler = true;
          tags.add("trigger-or-token-doubler");
        }
        if (op.op === "cost-reduction") {
          signals.hasCostReducer = true;
          tags.add("cost-reducer");
        }
        if (op.op === "stax-restriction") {
          signals.hasStaxLock = true;
          tags.add("stax-lock");
          if (
            op.forgeVerb === "S:Continuous" &&
            forgeSelectorTargetsLandsOnly(op.selector) &&
            /don't untap/i.test(op.statement)
          ) {
            signals.hasMassLandDenial = true;
          }
        }
        if (op.op === "untap" && !op.selector?.anyOf.every((b) => b.allOf.some((p) => p.kind === "source-relation" && p.value === "source"))) {
          tags.add("untap-engine");
        }
        if (op.op === "extra-turn") {
          signals.hasExtraTurn = true;
        }
      }
    }
  }

  return { roleTags: [...tags].sort(), signals };
}

function computeForgeCatalogStamp(forgeCatalogPath: string | null): string {
  if (!forgeCatalogPath || !fs.existsSync(forgeCatalogPath)) return "none";
  try {
    const stat = fs.statSync(forgeCatalogPath);
    const ro = new Database(forgeCatalogPath, { readonly: true, fileMustExist: true });
    try {
      const row = ro.prepare("SELECT manifest_json FROM manifest WHERE id = 1").get() as
        | { manifest_json?: string }
        | undefined;
      if (row?.manifest_json) {
        return sha256HexUtf8(row.manifest_json).slice(0, 16);
      }
    } finally {
      ro.close();
    }
    return `${stat.size}:${Math.floor(stat.mtimeMs)}`;
  } catch {
    return "none";
  }
}

/**
 * Lazily build or open the version-bound derived read-only FTS5 + role + Forge hints index
 * (`AssistantDerivedIndex@5`) for the active card database.
 * Natively consumes `forge-catalog-v1.sqlite` (32,642 cards + `DeckHas`/`DeckNeeds`/`DeckHints`)
 * with zero dependency on legacy `catalog-v1.sqlite`. Never mutates the immutable card snapshot.
 */
export function ensureDerivedAssistantIndex(
  cardsDb: Database.Database,
  options?: {
    indexPath?: string;
    forgeCatalogPath?: string | null;
    /** @deprecated Ignored in AssistantDerivedIndex@5 (replaced by `forgeCatalogPath`). */
    semanticCatalogPath?: string | null;
  },
): Database.Database {
  const dataVersion = cardDatasetVersion(cardsDb);
  const indexPath = options?.indexPath ?? defaultDerivedIndexPath(dataVersion);
  const resolvedForgePath =
    options?.forgeCatalogPath !== undefined
      ? options.forgeCatalogPath
      : process.env.POX_FORGE_SEMANTIC_CATALOG_PATH
        ? path.resolve(process.env.POX_FORGE_SEMANTIC_CATALOG_PATH)
        : resolveDefaultForgeCatalogPath(process.cwd());
  const forgeStamp = computeForgeCatalogStamp(resolvedForgePath);

  if (fs.existsSync(indexPath)) {
    try {
      const existing = new Database(indexPath, { readonly: true, fileMustExist: true });
      const metaRows = existing.prepare("SELECT key, value FROM meta").all() as Array<{
        key: string;
        value: string;
      }>;
      const meta = Object.fromEntries(metaRows.map((r) => [r.key, r.value]));
      if (
        meta.schema_version === ASSISTANT_DERIVED_INDEX_SCHEMA_VERSION &&
        meta.card_data_version === dataVersion &&
        meta.forge_catalog_hash === forgeStamp
      ) {
        return existing;
      }
      existing.close();
    } catch {
      // Rebuild cleanly if incomplete or corrupted.
    }
  }

  fs.mkdirSync(path.dirname(indexPath), { recursive: true });
  const tempPath = `${indexPath}.${process.pid}.${Date.now()}.tmp`;
  if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);

  const buildDb = new Database(tempPath);
  try {
    buildDb.pragma("journal_mode = OFF");
    buildDb.pragma("synchronous = OFF");
    buildDb.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE VIRTUAL TABLE card_fts USING fts5(
        oracle_id UNINDEXED,
        name,
        type_line,
        oracle_text,
        keywords
      );
      CREATE TABLE card_role_tags (
        oracle_id TEXT NOT NULL,
        role_tag TEXT NOT NULL,
        source TEXT NOT NULL,
        PRIMARY KEY (oracle_id, role_tag)
      );
      CREATE INDEX idx_card_role_tags_tag ON card_role_tags(role_tag, oracle_id);
      CREATE TABLE card_forge_hints (
        oracle_id TEXT NOT NULL,
        hint_kind TEXT NOT NULL CHECK (hint_kind IN ('has', 'needs', 'hints')),
        facet TEXT NOT NULL,
        value TEXT NOT NULL,
        PRIMARY KEY (oracle_id, hint_kind, facet, value)
      );
      CREATE INDEX idx_forge_hints_lookup ON card_forge_hints(hint_kind, facet, value, oracle_id);
      CREATE INDEX idx_forge_hints_value ON card_forge_hints(hint_kind, value, oracle_id);
      CREATE INDEX idx_forge_hints_oracle ON card_forge_hints(oracle_id, hint_kind);
      CREATE TABLE card_forge_signals (
        oracle_id TEXT PRIMARY KEY,
        enters_tapped INTEGER NOT NULL,
        is_free_sac_outlet INTEGER NOT NULL,
        has_doubler INTEGER NOT NULL,
        has_cost_reducer INTEGER NOT NULL,
        has_stax_lock INTEGER NOT NULL,
        has_extra_turn INTEGER NOT NULL,
        has_tutor INTEGER NOT NULL,
        has_mass_land_denial INTEGER NOT NULL,
        has_counter_synergy INTEGER NOT NULL
      );
    `);

    const rows = cardsDb
      .prepare(
        `SELECT oracle_id, name, type_line, oracle_text, keywords, produced_mana, cmc
         FROM cards
         WHERE legal_commander = 1`,
      )
      .all() as IndexSourceCardRow[];

    const metaByOracle = new Map<
      string,
      { isLand: boolean; isCreature: boolean; isArtifact: boolean; cmc: number }
    >();
    const insertFts = buildDb.prepare(
      "INSERT INTO card_fts (oracle_id, name, type_line, oracle_text, keywords) VALUES (?, ?, ?, ?, ?)",
    );
    const insertTag = buildDb.prepare(
      "INSERT OR IGNORE INTO card_role_tags (oracle_id, role_tag, source) VALUES (?, ?, ?)",
    );
    const insertHint = buildDb.prepare(
      "INSERT OR IGNORE INTO card_forge_hints (oracle_id, hint_kind, facet, value) VALUES (?, ?, ?, ?)",
    );
    const insertSignal = buildDb.prepare(
      `INSERT OR REPLACE INTO card_forge_signals (
        oracle_id, enters_tapped, is_free_sac_outlet, has_doubler, has_cost_reducer,
        has_stax_lock, has_extra_turn, has_tutor, has_mass_land_denial, has_counter_synergy
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    const ingestCards = buildDb.transaction((cards: IndexSourceCardRow[]) => {
      for (const row of cards) {
        const typeLine = row.type_line ?? "";
        const frontType = (typeLine.split("//")[0] ?? typeLine).split("—")[0] ?? "";
        metaByOracle.set(row.oracle_id, {
          isLand: /\bLand\b/.test(frontType),
          isCreature: /\bCreature\b/.test(frontType),
          isArtifact: /\bArtifact\b/.test(frontType),
          cmc: row.cmc,
        });
        const keywords = row.keywords ? (JSON.parse(row.keywords) as string[]) : [];
        const producedMana = row.produced_mana ? (JSON.parse(row.produced_mana) as string[]) : [];
        insertFts.run(
          row.oracle_id,
          row.name,
          typeLine,
          row.oracle_text ?? "",
          keywords.join(" "),
        );
        const tags = classifyDeterministicRoleTags({
          typeLine,
          oracleText: row.oracle_text ?? "",
          keywords,
          producedMana,
          cmc: row.cmc,
        });
        for (const tag of tags) {
          insertTag.run(row.oracle_id, tag, "deterministic-facts");
        }
      }
    });
    ingestCards(rows);

    // Enrich all 32,642 Commander-legal cards from local `forge-catalog-v1.sqlite` if present.
    let forgeCardsIndexed = 0;
    if (resolvedForgePath && fs.existsSync(resolvedForgePath)) {
      let forgeDb: Database.Database | null = null;
      try {
        forgeDb = new Database(resolvedForgePath, { readonly: true, fileMustExist: true });
        const hasForgeTable = forgeDb
          .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='forge_cards'")
          .get();
        if (hasForgeTable) {
          const forgeStmt = forgeDb.prepare("SELECT oracle_id, ir_json FROM forge_cards");
          const ingestForge = buildDb.transaction(() => {
            for (const fRow of forgeStmt.iterate() as Iterable<{
              oracle_id: string;
              ir_json: string;
            }>) {
              const cardMeta = metaByOracle.get(fRow.oracle_id);
              if (!cardMeta) continue;
              let ir: ForgeCardIR;
              try {
                ir = JSON.parse(fRow.ir_json) as ForgeCardIR;
              } catch {
                continue;
              }
              forgeCardsIndexed += 1;
              const { roleTags, signals } = deriveAssistantSignalsFromForgeIR(ir, cardMeta);
              for (const tag of roleTags) {
                insertTag.run(fRow.oracle_id, tag, "forge-ir");
              }
              insertSignal.run(
                fRow.oracle_id,
                signals.entersTapped ? 1 : 0,
                signals.isFreeSacOutlet ? 1 : 0,
                signals.hasDoubler ? 1 : 0,
                signals.hasCostReducer ? 1 : 0,
                signals.hasStaxLock ? 1 : 0,
                signals.hasExtraTurn ? 1 : 0,
                signals.hasTutor ? 1 : 0,
                signals.hasMassLandDenial ? 1 : 0,
                signals.hasCounterSynergy ? 1 : 0,
              );
              for (const face of ir.faces) {
                for (const h of parseForgeHintExpressions(face.forgeHints?.deckHas ?? [])) {
                  insertHint.run(fRow.oracle_id, "has", h.facet, h.value);
                }
                for (const h of parseForgeHintExpressions(face.forgeHints?.deckNeeds ?? [])) {
                  insertHint.run(fRow.oracle_id, "needs", h.facet, h.value);
                }
                for (const h of parseForgeHintExpressions(face.forgeHints?.deckHints ?? [])) {
                  insertHint.run(fRow.oracle_id, "hints", h.facet, h.value);
                }
              }
            }
          });
          ingestForge();
        }
      } catch {
        // Optional enrichment only; deterministic cards.sqlite index remains self-sufficient.
      } finally {
        forgeDb?.close();
      }
    }

    const putMeta = buildDb.prepare("INSERT INTO meta (key, value) VALUES (?, ?)");
    putMeta.run("schema_version", ASSISTANT_DERIVED_INDEX_SCHEMA_VERSION);
    putMeta.run("card_data_version", dataVersion);
    putMeta.run("forge_catalog_hash", forgeStamp);
    putMeta.run("forge_cards_indexed", String(forgeCardsIndexed));
    putMeta.run("built_at", new Date().toISOString());
    putMeta.run("card_count", String(rows.length));
  } finally {
    buildDb.close();
  }

  try {
    fs.renameSync(tempPath, indexPath);
  } catch {
    if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
  }

  return new Database(indexPath, { readonly: true, fileMustExist: true });
}
