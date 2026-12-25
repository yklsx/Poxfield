/**
 * Core contracts for the deterministic Forge Semantic Compiler (`ForgeCardIR@1`).
 *
 * Pure TypeScript data contracts — zero Forge Java source code, zero LLM calls.
 */

export const FORGE_COMPILER_VERSION = "1.0.0" as const;
export const FORGE_CARD_AST_SCHEMA = "ForgeCardAst@1" as const;
export const FORGE_SELECTOR_AST_SCHEMA = "ForgeSelectorAst@1" as const;
export const FORGE_CARD_IR_SCHEMA = "ForgeCardIR@1" as const;
export const FORGE_CATALOG_MANIFEST_SCHEMA = "ForgeCatalogManifest@1" as const;

export type ForgeAlternateMode =
  | "Modal"
  | "Split"
  | "Adventure"
  | "DoubleFaced"
  | "Flip"
  | "Meld"
  | "Specialize"
  | "Other"
  | null;

export type ForgeRawEntryKind = "A" | "T" | "S" | "R" | "K";

export type ForgeRawAbilityEntry = {
  kind: ForgeRawEntryKind;
  lineNumber: number;
  rawLine: string;
  /** Primary verb/mode (e.g. `SP$ ChangeZone`, `AB$ Mana`, `Mode$ ChangesZone`, `Event$ Moved`, or keyword body). */
  headKey: string;
  headValue: string;
  params: Record<string, string>;
};

export type ForgeFaceAst = {
  faceIndex: number;
  name: string;
  manaCost: string | null;
  types: string[];
  colors: string[];
  pt: string | null;
  loyalty: string | null;
  defense: string | null;
  alternateMode: ForgeAlternateMode;
  meldPair: string | null;
  oracle: string | null;
  entries: ForgeRawAbilityEntry[];
  svars: Record<string, string>;
  deckHas: string[];
  deckNeeds: string[];
  deckHints: string[];
};

export type ForgeCardAst = {
  schemaVersion: typeof FORGE_CARD_AST_SCHEMA;
  relativePath: string;
  faces: ForgeFaceAst[];
};

export type ForgeTokenSpec = {
  scriptId: string;
  name: string;
  colors: string[];
  types: string[];
  supertypes: string[];
  cardTypes: string[];
  subtypes: string[];
  power: string | null;
  toughness: string | null;
  hasDynamicPt: boolean;
  keywords: string[];
  producesMana: boolean;
  producedManaColors: string[];
  oracle: string | null;
};

export type ForgeResolvedNode = {
  refName: string | null;
  kind: ForgeRawEntryKind | "DB" | "AB" | "SP" | "ST" | "SVAR";
  headKey: string;
  headValue: string;
  params: Record<string, string>;
  subAbilities: ForgeResolvedNode[];
  choices: ForgeResolvedNode[];
  grantedAbilities: ForgeResolvedNode[];
  cycleTruncated?: boolean;
  unresolvedRefs: string[];
  tokenSpecs: ForgeTokenSpec[];
};

export type ForgeSelectorPredicate =
  | { kind: "any-object" }
  | { kind: "object-kind"; operator: "is" | "is-not"; value: "card" | "permanent" | "spell" }
  | { kind: "card-type"; operator: "is" | "is-not"; value: string }
  | { kind: "supertype"; operator: "is" | "is-not"; value: string }
  | { kind: "subtype"; operator: "is" | "is-not"; value: string }
  | { kind: "color"; operator: "is" | "is-not"; value: "W" | "U" | "B" | "R" | "G" | "C" | "Multi" }
  | { kind: "token"; value: boolean }
  | {
      kind: "source-relation";
      value: "source" | "other-than-source" | "enchanted-object" | "equipped-object" | "event-object";
    }
  | {
      kind: "numeric";
      field: "mana-value" | "printed-mana-cost" | "power" | "toughness" | "counters";
      comparison: "eq" | "lt" | "lte" | "gt" | "gte";
      value: number;
      counterType?: string;
    }
  | { kind: "keyword"; operator: "is" | "is-not"; value: string }
  | { kind: "state"; operator: "is" | "is-not"; value: string };

export type ForgeSelectorPerspective =
  | "you"
  | "opponent"
  | "each-player"
  | "any";

export type ForgeSelectorRelation = "controlled-by" | "owned-by" | "any";

export type ForgeSelectorBranch = {
  allOf: ForgeSelectorPredicate[];
  perspective: ForgeSelectorPerspective;
  relation: ForgeSelectorRelation;
  rawQualifiers: string[];
};

export type ForgeSelectorAst = {
  schemaVersion: typeof FORGE_SELECTOR_AST_SCHEMA;
  raw: string;
  isPlayerSelector: boolean;
  playerTarget:
    | "you"
    | "opponent"
    | "each-opponent"
    | "each-player"
    | "target-player"
    | "any"
    | null;
  anyOf: ForgeSelectorBranch[];
  rawQualifiers: string[];
  structuredCoverage: number;
};

export type ForgeCostItem =
  | {
      kind: "mana";
      generic: number;
      pips: { W: number; U: number; B: number; R: number; G: number; C: number };
      hasX: boolean;
      raw: string;
    }
  | { kind: "tap-source" }
  | { kind: "untap-source" }
  | { kind: "pay-life"; amount: number | "X" }
  | { kind: "sacrifice"; count: number | "X"; selectorRaw: string; selector: ForgeSelectorAst; isSelf: boolean }
  | { kind: "discard"; count: number | "X"; selectorRaw: string; selector: ForgeSelectorAst; isSelf: boolean }
  | {
      kind: "exile";
      fromZone: "graveyard" | "hand" | "battlefield" | "library" | "any";
      count: number | "X";
      selectorRaw: string;
      selector: ForgeSelectorAst;
      isSelf: boolean;
    }
  | {
      kind: "remove-counters";
      count: number | "X";
      counterType: string;
      selectorRaw?: string;
      selector?: ForgeSelectorAst;
    }
  | { kind: "add-counters"; count: number | "X"; counterType: string }
  | { kind: "loyalty"; delta: number | "X" }
  | { kind: "return-to-hand"; count: number | "X"; selectorRaw: string; isSelf: boolean }
  | { kind: "tap-object"; count: number | "X"; selectorRaw: string; selector: ForgeSelectorAst }
  | { kind: "other"; raw: string };

export type ForgeParsedCost = {
  raw: string;
  items: ForgeCostItem[];
  tapsSelf: boolean;
  sacrificesSelf: boolean;
  isLoyaltyCost: boolean;
  totalManaValue: number;
};

export type ForgeCountExpr =
  | { kind: "constant"; value: number }
  | { kind: "x-cost" }
  | { kind: "valid-count"; selectorRaw: string; selector: ForgeSelectorAst }
  | { kind: "counter-count"; counterType: string; onSelf: boolean }
  | { kind: "stat-ref"; subject: "self" | "targeted" | "triggered" | "remembered"; stat: "power" | "toughness" | "cmc" | "life" }
  | { kind: "devotion"; colors: string[] }
  | { kind: "event-count"; raw: string }
  | { kind: "unknown"; raw: string };

export type ForgeCanonicalOpKind =
  | "add-mana"
  | "tutor-search"
  | "recursion-reanimate"
  | "interaction-exile-removal"
  | "interaction-destroy-removal"
  | "interaction-sacrifice-removal"
  | "interaction-counterspell"
  | "interaction-damage"
  | "interaction-bounce"
  | "interaction-tap-stun"
  | "interaction-graveyard-hate"
  | "blink-flicker"
  | "self-bounce-engine"
  | "impulse-draw"
  | "delayed-card-advantage"
  | "draw"
  | "dig-selection"
  | "scry"
  | "surveil"
  | "mill"
  | "discard"
  | "loot-connive"
  | "create-token"
  | "put-counter"
  | "remove-counter"
  | "proliferate"
  | "pump-modify-pt"
  | "untap"
  | "gain-life"
  | "lose-life"
  | "drain-life"
  | "copy-permanent"
  | "copy-spell"
  | "gain-control"
  | "extra-turn"
  | "extra-phase"
  | "win-game"
  | "lose-game"
  | "prevent-damage"
  | "regenerate"
  | "phase-out"
  | "protection-grant"
  | "cost-reduction"
  | "additional-land-play"
  | "grant-ability"
  | "grant-type"
  | "stax-restriction"
  | "enter-tapped"
  | "replacement-doubler"
  | "replacement-skip-or-modify"
  | "cast-or-play-permission"
  | "modal-charm"
  | "attach-equip"
  | "transform-flip"
  | "keyword-ability"
  | "saga-chapter"
  | "shuffle"
  | "choice"
  | "unmapped";

export type ForgeManaProduction = {
  kind: "fixed" | "choose-one" | "any-color" | "commander-colors" | "reflected";
  colors: Array<"W" | "U" | "B" | "R" | "G" | "C">;
  amount: ForgeCountExpr;
  restrictValid?: string;
  addsNoCounter?: boolean;
};

export type ForgeAffectedPlayer =
  | "you"
  | "opponent"
  | "targeted-controller"
  | "each-player"
  | "any";

export type ForgeLoweredOperation = {
  op: ForgeCanonicalOpKind;
  forgeVerb: string;
  tier: 1 | 2 | 3;
  isMassEffect: boolean;
  affectedPlayer?: ForgeAffectedPlayer;
  originZone?: string;
  destinationZone?: string;
  entersTapped?: boolean;
  selector?: ForgeSelectorAst;
  targetSelector?: ForgeSelectorAst;
  amount?: ForgeCountExpr;
  manaProduction?: ForgeManaProduction;
  tokenSpecs?: ForgeTokenSpec[];
  counterType?: string;
  grantedKeyword?: string;
  grantedTypes?: string[];
  powerDelta?: string;
  toughnessDelta?: string;
  duration?: string;
  statement: string;
  subOps?: ForgeLoweredOperation[];
};

export type ForgeLoweredTrigger = {
  mode: string;
  canonicalEvent:
    | "etb"
    | "dies"
    | "ltb"
    | "zone-change"
    | "spell-cast"
    | "attacks"
    | "blocks"
    | "damage-done"
    | "drawn"
    | "discarded"
    | "sacrificed"
    | "counter-added"
    | "phase-step"
    | "tap-for-mana"
    | "life-gained"
    | "life-lost"
    | "becomes-target"
    | "chapter"
    | "other";
  validCard?: ForgeSelectorAst;
  validSource?: ForgeSelectorAst;
  validTarget?: ForgeSelectorAst;
  originZone?: string;
  destinationZone?: string;
  phase?: string;
  combatDamageOnly?: boolean;
  optional: boolean;
  statement: string;
};

export type ForgeLoweredAbility = {
  abilityId: string;
  faceIndex: number;
  kind: "spell" | "activated" | "triggered" | "static" | "replacement" | "keyword" | "saga-chapter";
  forgeSourceLine: number;
  forgeHead: string;
  description: string | null;
  costs?: ForgeParsedCost;
  trigger?: ForgeLoweredTrigger;
  operations: ForgeLoweredOperation[];
  chapterNumber?: number;
  isManaAbility: boolean;
  isSorceryTiming: boolean;
  oncePerTurn: boolean;
  /** True when every operation in this ability was lowered to Tier 1 or Tier 2. */
  fullyMapped: boolean;
};

export type ForgeUnmappedAbility = {
  faceIndex: number;
  lineNumber: number;
  forgeVerb: string;
  description: string | null;
  rawLine: string;
};

export type ForgeFaceIR = {
  faceIndex: number;
  name: string;
  manaCost: string | null;
  types: string[];
  oracle: string | null;
  keywords: string[];
  abilities: ForgeLoweredAbility[];
  unmappedAbilities: ForgeUnmappedAbility[];
  forgeHints: {
    deckHas: string[];
    deckNeeds: string[];
    deckHints: string[];
  };
};

export type ForgeCardIR = {
  schemaVersion: typeof FORGE_CARD_IR_SCHEMA;
  compilerVersion: typeof FORGE_COMPILER_VERSION;
  oracleId: string;
  cardName: string;
  normalizedName: string;
  layout: string;
  source: "forge-ir" | "legacy-fallback" | "llm-fallback" | "cr-partial-fallback";
  forgeCommitSha: string;
  forgeScriptPath: string | null;
  alternateMode: ForgeAlternateMode;
  faces: ForgeFaceIR[];
  summary: {
    totalAbilities: number;
    mappedAbilities: number;
    unmappedAbilities: number;
    tier1Ops: number;
    tier2Ops: number;
    tier3Ops: number;
    hasManaProduction: boolean;
    hasTutor: boolean;
    hasDraw: boolean;
    hasInteraction: boolean;
    hasRecursion: boolean;
    hasProtection: boolean;
    hasBlink: boolean;
    entersTapped: boolean;
    entersTappedConditional: boolean;
  };
  irHash: string;
};

export type ForgeCatalogManifest = {
  schemaVersion: typeof FORGE_CATALOG_MANIFEST_SCHEMA;
  compilerVersion: typeof FORGE_COMPILER_VERSION;
  forgeCommitSha: string;
  compiledAt: string;
  totalForgeScripts: number;
  totalTokenScripts: number;
  totalCommanderLegalCards: number;
  matchedCards: number;
  missingCards: number;
  matchRate: number;
  mappedAbilityRate: number;
  totalAbilities: number;
  mappedAbilities: number;
  unmappedAbilities: number;
};

export type ForgeSemanticSourceMode =
  | "legacy-catalog"
  | "forge-ir"
  | "forge-with-legacy-fallback";
