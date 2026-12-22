import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { collectIntrinsicFacts } from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import type { CardFactProfile } from "@/lib/workflow/contracts";
import {
  matchesSelectorOnCard,
  type SelectorAst,
} from "@/modules/data-foundation/semantics/selector-evaluator";
import { projectCardCapabilitiesV2 } from "@/modules/data-foundation/semantics/capability-projection-v2";
import type { RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../01-basic-analysis/basic-v2";
import {
  SYNERGY_BASE_SCORE_POLICY_V1,
  isMultiManaProducerFact,
  scoreMechanismRelationsV2,
  synergyScoreBreakdownSchema,
} from "./synergy-scoring-v2";

export const MECHANISM_ENGINE_V2_VERSION = "6.4.0";
export const MECHANISM_POLICY_V2 = {
  version: "MechanismPolicy@2",
  comparisons: 1_000_000,
  relations: 10_000,
  chains: 500,
  maxChainHops: 4,
} as const;

const sha = z.string().regex(/^[a-f0-9]{64}$/);
const text = z.string().min(1);

export const mechanismFamilyV2 = z.enum([
  "cast-trigger",
  "enter-trigger",
  "dies-trigger",
  "token-to-sacrifice",
  "token-to-payoff",
  "zone-supply",
  "copy-enter",
  "copy-recovery",
  "multiplier-synergy",
  "entry-replacement",
  "payment-support",
  "count-support",
  "untap-ramp-synergy",
  "draw-replacement",
  "landfall-supply",
  "counter-synergy",
  "draw-or-life-payoff",
  "cost-reduction-synergy",
  "flicker-etb-synergy",
  "trigger-or-activation-multiplier",
  "opponent-action-enabler",
  "flash-or-topdeck-synergy",
  "shared-graveyard-card",
  "stax-self-conflict",
  "symmetric-wipe-exposure",
]);

export type MechanismFamilyV2 = z.infer<typeof mechanismFamilyV2>;

const endpointSchema = z.strictObject({
  oracleId: text,
  definitionId: text.nullable(),
  pointer: text,
});

export const mechanismRelationV2Schema = z.strictObject({
  relationId: z.string().regex(/^mechanism-edge-v2:[a-f0-9]{64}$/),
  family: mechanismFamilyV2,
  polarity: z.enum(["synergy", "anti-synergy"]),
  reliabilityTier: z.enum(["unconditional", "conditional", "contested"]),
  from: endpointSchema,
  to: endpointSchema,
  objectOracleIds: z.array(text),
  conditions: z.array(text),
  event: text,
  equivalenceKey: sha,
  candidateScore: z.number().min(0).max(1).optional(),
  candidatePenalty: z.number().min(0).max(1).optional(),
  scoreBreakdown: synergyScoreBreakdownSchema.optional(),
});

export const equivalenceGroupSchema = z.strictObject({
  equivalenceKey: sha,
  family: mechanismFamilyV2,
  polarity: z.enum(["synergy", "anti-synergy"]),
  to: endpointSchema,
  event: text,
  relationCount: z.number().int().positive(),
  memberOracleIds: z.array(text),
  relationIds: z.array(text).min(1),
});

export const mechanismChainV2Schema = z.strictObject({
  mechanismId: z.string().regex(/^mechanism-chain-v2:[a-f0-9]{64}$/),
  relationIds: z.array(text).min(2).max(4),
  oracleIds: z.array(text).min(2).max(4),
  families: z.array(mechanismFamilyV2).min(2).max(4),
});

export const candidateLoopSchema = z.strictObject({
  loopId: z.string().regex(/^candidate-loop:[a-f0-9]{64}$/),
  oracleIds: z.array(text).min(2).max(3),
  relationIds: z.array(text).min(2).max(3),
  families: z.array(mechanismFamilyV2).min(2).max(3),
  status: z.literal("candidate-loop-unverified"),
  reason: text,
});

export const synergyAnchorSchema = z.strictObject({
  oracleId: text,
  anchorRole: z.enum(["payoff-hub", "engine-multiplier", "hybrid-anchor"]),
  activeEdgeCount: z.number().int().positive(),
  weightedSupportCopies: z.number().int().positive(),
  topFamilies: z.array(mechanismFamilyV2).min(1).max(4),
});
export type SynergyAnchorV2 = z.infer<typeof synergyAnchorSchema>;

export const mechanismsV2Schema = z.strictObject({
  schemaVersion: z.literal("MechanismsV2@1"),
  nodeVersion: z.enum(["6.2.0", "6.3.0", "6.4.0"]),
  policyVersion: z.literal(MECHANISM_POLICY_V2.version),
  scoringPolicyVersion: z.literal(SYNERGY_BASE_SCORE_POLICY_V1.schemaVersion).optional(),
  modelCalls: z.literal(0),
  comparisons: z.number().int().nonnegative().max(MECHANISM_POLICY_V2.comparisons),
  relations: z.array(mechanismRelationV2Schema).max(MECHANISM_POLICY_V2.relations),
  equivalenceGroups: z.array(equivalenceGroupSchema),
  anchors: z.array(synergyAnchorSchema).optional(),
  chains: z.array(mechanismChainV2Schema).max(MECHANISM_POLICY_V2.chains),
  candidateLoops: z.array(candidateLoopSchema),
});

export type MechanismsV2 = z.infer<typeof mechanismsV2Schema>;

type AbilityDecl = {
  kind: string;
  origin: { faceIndex: number; lineIndexes: number[] };
  conditions: Array<{ kind: string; statement: string }>;
  queries: Array<{
    queryKey: string;
    kind: string;
    selection?: string;
    perspective?: string;
    relation?: string;
    players?: string;
    location?: { kind: string; zone?: string; zones?: string[] };
    objects?: SelectorAst;
    qualifier?: string | null;
  }>;
  quantities?: Array<{
    quantityKey: string;
    kind: string;
    queryKey?: string;
    queryKeys?: string[];
    value?: unknown;
  }>;
  instructions: Array<{
    clauseKey: string;
    operation: string;
    statement: string;
    queryKeys: string[];
    quantityKeys?: string[];
    placements?: Array<{ to?: string }>;
  }>;
  events?: Array<{ kind: string; statement: string; queryKeys: string[] }>;
  costs?: Array<{ kind: string; queryKey?: string; count?: number }>;
};

type IndexedAbility = {
  fact: CardFactProfile;
  definitionId: string;
  pointer: string;
  ability: AbilityDecl;
};

const PERMANENT_TYPES = new Set([
  "Artifact",
  "Battle",
  "Creature",
  "Enchantment",
  "Land",
  "Planeswalker",
]);

function hasFrontType(fact: CardFactProfile, type: string): boolean {
  return fact.faces[0]?.cardTypes.includes(type) ?? false;
}

function hasFrontSupertype(fact: CardFactProfile, supertype: string): boolean {
  return fact.faces[0]?.supertypes.includes(supertype) ?? false;
}

function hasFrontSubtype(fact: CardFactProfile, subtype: string): boolean {
  return fact.faces[0]?.subtypes.some((s) => s.toLowerCase() === subtype.toLowerCase()) ?? false;
}

function isPermanentCard(fact: CardFactProfile): boolean {
  return fact.faces.some((face) => face.cardTypes.some((t) => PERMANENT_TYPES.has(t)));
}

function fullOracleText(fact: CardFactProfile): string {
  return fact.faces.map((f) => f.oracleText ?? "").join("\n");
}

function frontOracleText(fact: CardFactProfile): string {
  return fact.faces[0]?.oracleText ?? "";
}

function parseNumericPower(fact: CardFactProfile): number | null {
  const raw = fact.faces[0]?.power;
  if (!raw || !/^-?\d+$/.test(raw.trim())) return null;
  return Number(raw.trim());
}

function isOwnObjectQuery(q: AbilityDecl["queries"][number]): boolean {
  return (
    q.kind === "objects" &&
    (q.perspective === "you" || q.perspective === "any" || q.perspective === "event-player") &&
    ["any", "owned-by", "controlled-by"].includes(q.relation ?? "any")
  );
}

function queryZones(q: AbilityDecl["queries"][number]): string[] {
  if (!q.location) return [];
  if (q.location.kind === "zone" && q.location.zone) return [q.location.zone];
  if (q.location.kind === "zones" && q.location.zones) return q.location.zones;
  return [];
}

function stripReminder(text: string): string {
  let out = text;
  let prev = "";
  while (out !== prev) {
    prev = out;
    out = out.replace(/\([^()]*\)/g, " ");
  }
  return out.replace(/\s+/g, " ").trim();
}

function selectCandidatePool(
  selector: SelectorAst,
  fallbackPool: readonly CardFactProfile[],
  cardsByType: ReadonlyMap<string, CardFactProfile[]>,
): readonly CardFactProfile[] {
  if (selector.anyOf.length === 0) return fallbackPool;
  const fallbackSet = new Set(fallbackPool);
  const candidateSet = new Set<CardFactProfile>();
  for (const branch of selector.anyOf) {
    const typePreds = branch.allOf.filter(
      (p) => p.kind === "card-type" && (p.operator ?? "is") === "is" && typeof p.value === "string",
    );
    if (typePreds.length === 0) return fallbackPool;
    let smallest: CardFactProfile[] | null = null;
    for (const tp of typePreds) {
      const bucket = cardsByType.get(String(tp.value)) ?? [];
      if (!smallest || bucket.length < smallest.length) smallest = bucket;
    }
    for (const card of smallest ?? []) {
      if (fallbackSet.has(card)) candidateSet.add(card);
    }
  }
  return [...candidateSet];
}

// ---------- Unified Text/Qualifier Selector Refinement ----------

type TextFilterConstraints = {
  requiredTypes: string[]; // OR-list (card must have at least one if non-empty)
  requiredSubtypes: string[]; // OR-list
  requiredSupertypes: string[]; // AND-list
  excludedTypes: string[];
  excludedSubtypes: string[];
  excludedSupertypes: string[];
  nontokenOnly: boolean;
  multicoloredOnly: boolean;
  maxManaValue: number | null;
  minPower: number | null;
  maxPower: number | null;
};

const KNOWN_CARD_TYPE_PATTERNS: Array<[RegExp, string]> = [
  [/\bcreatures?\b/i, "Creature"],
  [/\benchantments?\b/i, "Enchantment"],
  [/\bartifacts?\b/i, "Artifact"],
  [/\blands?\b/i, "Land"],
  [/\bplaneswalkers?\b/i, "Planeswalker"],
  [/\binstants?\b/i, "Instant"],
  [/\bsorcer(?:y|ies)\b/i, "Sorcery"],
  [/\bbattles?\b/i, "Battle"],
];

const KNOWN_SUBTYPE_PATTERNS: Array<[RegExp, string]> = [
  [/\bplains\b/i, "Plains"],
  [/\bislands?\b/i, "Island"],
  [/\bswamps?\b/i, "Swamp"],
  [/\bmountains?\b/i, "Mountain"],
  [/\bforests?\b/i, "Forest"],
  [/\bgates?\b/i, "Gate"],
  [/\bsagas?\b/i, "Saga"],
  [/\bauras?\b/i, "Aura"],
  [/\bequipment\b/i, "Equipment"],
  [/\btreasures?\b/i, "Treasure"],
  [/\bfoods?\b/i, "Food"],
  [/\bclues?\b/i, "Clue"],
  [/\bbloods?\b/i, "Blood"],
  [/\bpowerstones?\b/i, "Powerstone"],
  [/\bsaprolings?\b/i, "Saproling"],
  [/\bfaer(?:y|ies)\b/i, "Faerie"],
  [/\billusions?\b/i, "Illusion"],
  [/\brebels?\b/i, "Rebel"],
  [/\bassassins?\b/i, "Assassin"],
  [/\binsects?\b/i, "Insect"],
  [/\bminions?\b/i, "Minion"],
  [/\bbeasts?\b/i, "Beast"],
  [/\belephants?\b/i, "Elephant"],
  [/\bpegas(?:us|i)\b/i, "Pegasus"],
  [/\btoys?\b/i, "Toy"],
  [/\bhorses?\b/i, "Horse"],
  [/\bdinosaurs?\b/i, "Dinosaur"],
  [/\beldrazi\b/i, "Eldrazi"],
  [/\bphyrexians?\b/i, "Phyrexian"],
  [/\bcaves?\b/i, "Cave"],
  [/\bdeserts?\b/i, "Desert"],
  [/\bbirds?\b/i, "Bird"],
  [/\bfrogs?\b/i, "Frog"],
  [/\botters?\b/i, "Otter"],
  [/\brats?\b/i, "Rat"],
  [/\bdragons?\b/i, "Dragon"],
  [/\bzombies?\b/i, "Zombie"],
  [/\belves?\b|\belf\b/i, "Elf"],
  [/\bgoblins?\b/i, "Goblin"],
  [/\bwizards?\b/i, "Wizard"],
  [/\bclerics?\b/i, "Cleric"],
  [/\bwarriors?\b/i, "Warrior"],
  [/\brogues?\b/i, "Rogue"],
  [/\bhumans?\b/i, "Human"],
  [/\bangels?\b/i, "Angel"],
  [/\bspirits?\b/i, "Spirit"],
  [/\bsoldiers?\b/i, "Soldier"],
];

/**
 * Extract deterministic structural constraints from a query qualifier or subject phrase
 * (e.g. "A land permanent you control entering the battlefield",
 *  "Destroy all creature permanents that are not enchantments",
 *  "Destroy all creatures with power 4 or greater",
 *  "Every nonland permanent with mana value 2 or less").
 */
function extractTextFilterConstraints(rawPhrase: string): TextFilterConstraints {
  const phrase = stripReminder(rawPhrase);
  const constraints: TextFilterConstraints = {
    requiredTypes: [],
    requiredSubtypes: [],
    requiredSupertypes: [],
    excludedTypes: [],
    excludedSubtypes: [],
    excludedSupertypes: [],
    nontokenOnly: /\bnontoken\b/i.test(phrase),
    multicoloredOnly: /\bmulticolored\b/i.test(phrase),
    maxManaValue: null,
    minPower: null,
    maxPower: null,
  };
  if (!phrase) return constraints;

  // Exclusions first so we never also treat excluded words as required types.
  let cleanedForRequired = phrase;
  const exclusionRules: Array<[RegExp, string, "type" | "subtype" | "supertype"]> = [
    [/\bnonland\b|\bthat\s+(?:are|is)\s+not\s+lands?\b|\baren't\s+lands?\b/gi, "Land", "type"],
    [
      /\bnoncreature\b|\bthat\s+(?:are|is)\s+not\s+creatures?\b|\baren't\s+creatures?\b/gi,
      "Creature",
      "type",
    ],
    [
      /\bnonenchantment\b|\bthat\s+(?:are|is)\s+not\s+enchantments?\b|\baren't\s+enchantments?\b|\bnot\s+an?\s+enchantment\b/gi,
      "Enchantment",
      "type",
    ],
    [
      /\bnonartifact\b|\bthat\s+(?:are|is)\s+not\s+artifacts?\b|\baren't\s+artifacts?\b|\bnot\s+an?\s+artifact\b/gi,
      "Artifact",
      "type",
    ],
    [
      /\bnonplaneswalker\b|\bthat\s+(?:are|is)\s+not\s+planeswalkers?\b|\baren't\s+planeswalkers?\b/gi,
      "Planeswalker",
      "type",
    ],
    [/\bnon-?aura\b|\bthat\s+(?:are|is)\s+not\s+auras?\b|\baren't\s+auras?\b/gi, "Aura", "subtype"],
    [
      /\bnonlegendary\b|\bthat\s+(?:are|is)\s+not\s+legendary\b|\baren't\s+legendary\b/gi,
      "Legendary",
      "supertype",
    ],
    [/\bnonbasic\b/gi, "Basic", "supertype"],
  ];
  for (const [rx, name, kind] of exclusionRules) {
    if (rx.test(cleanedForRequired)) {
      if (kind === "type") constraints.excludedTypes.push(name);
      else if (kind === "subtype") constraints.excludedSubtypes.push(name);
      else constraints.excludedSupertypes.push(name);
      cleanedForRequired = cleanedForRequired.replace(rx, " ");
    }
  }

  // Numeric caps
  const mvMax = /\bmana value (\d+) or less\b/i.exec(phrase);
  if (mvMax) constraints.maxManaValue = Number(mvMax[1]);
  const powMin = /\bpower (\d+) or greater\b/i.exec(phrase);
  if (powMin) constraints.minPower = Number(powMin[1]);
  const powMax = /\bpower (\d+) or less\b/i.exec(phrase);
  if (powMax) constraints.maxPower = Number(powMax[1]);

  // Extract required card types/subtypes from the cleaned subject phrase (ignore generic "permanent" / "spell" / "card" when no specific type is present).
  // Strip trailing effect clauses after "unless", "if ", "for each", "until", "except" so we don't pick up unrelated types.
  const subjectPart = cleanedForRequired
    .replace(
      /\b(?:except|unless|until|for each|create a|create two|create three|put a|draw a)\b[\s\S]*$/i,
      "",
    )
    .trim();

  if (/\blegendary\b/i.test(subjectPart) && !constraints.excludedSupertypes.includes("Legendary")) {
    constraints.requiredSupertypes.push("Legendary");
  }
  if (/\bbasic\b/i.test(subjectPart) && !constraints.excludedSupertypes.includes("Basic")) {
    constraints.requiredSupertypes.push("Basic");
  }

  for (const [rx, typeName] of KNOWN_CARD_TYPE_PATTERNS) {
    if (rx.test(subjectPart) && !constraints.excludedTypes.includes(typeName)) {
      constraints.requiredTypes.push(typeName);
    }
  }
  for (const [rx, subName] of KNOWN_SUBTYPE_PATTERNS) {
    if (rx.test(subjectPart) && !constraints.excludedSubtypes.includes(subName)) {
      constraints.requiredSubtypes.push(subName);
    }
  }

  return constraints;
}

function selectorIsUnrestricted(selector: SelectorAst | undefined): boolean {
  if (!selector || selector.anyOf.length === 0) return true;
  return selector.anyOf.every((b) =>
    b.allOf.every((p) => p.kind === "any-object" || p.kind === "source-relation"),
  );
}

function cardSatisfiesConstraints(card: CardFactProfile, c: TextFilterConstraints): boolean {
  if (c.requiredTypes.length > 0 && !c.requiredTypes.some((t) => hasFrontType(card, t))) {
    // Allow subtype match if e.g. "Gate" or "Aura" was specified alongside/without card type
    if (
      c.requiredSubtypes.length === 0 ||
      !c.requiredSubtypes.some((s) => hasFrontSubtype(card, s))
    ) {
      return false;
    }
  }
  if (c.requiredSubtypes.length > 0 && !c.requiredSubtypes.some((s) => hasFrontSubtype(card, s))) {
    // When both a card type AND subtype were named (e.g. "artifact or Gate"), treat subtypes as OR with requiredTypes if "or" is present;
    // when ONLY subtypes were named (e.g. "a Gate"), strictly require the subtype.
    if (c.requiredTypes.length === 0) return false;
  }
  for (const sup of c.requiredSupertypes) {
    if (!hasFrontSupertype(card, sup)) return false;
  }
  for (const ex of c.excludedTypes) {
    if (hasFrontType(card, ex)) return false;
  }
  for (const exSub of c.excludedSubtypes) {
    if (hasFrontSubtype(card, exSub)) return false;
  }
  for (const exSup of c.excludedSupertypes) {
    if (hasFrontSupertype(card, exSup)) return false;
  }
  if (c.multicoloredOnly && (card.faces[0]?.colors.length ?? 0) < 2) return false;
  if (c.maxManaValue !== null && card.manaValue > c.maxManaValue) return false;
  if (c.minPower !== null) {
    const p = parseNumericPower(card);
    if (p === null || p < c.minPower) return false;
  }
  if (c.maxPower !== null) {
    const p = parseNumericPower(card);
    if (p === null || p > c.maxPower) return false;
  }
  return true;
}

function selectorHasPositiveCardType(selector: SelectorAst | undefined): boolean {
  if (!selector || selector.anyOf.length === 0) return false;
  return selector.anyOf.some((b) =>
    b.allOf.some((p) => p.kind === "card-type" && (p.operator ?? "is") === "is"),
  );
}

function matchesRefinedCard(
  card: CardFactProfile,
  selector: SelectorAst | undefined,
  textHint: string,
  ctx: { sourceOracleId: string; zone: string; commanderMaxManaValue?: number },
): boolean {
  if (selector && matchesSelectorOnCard(selector, card, ctx) !== true) return false;
  const constraints = extractTextFilterConstraints(textHint);
  // Always apply exclusions & numeric caps; apply requiredTypes whenever selector is unrestricted or lacks positive card-type predicates.
  if (!selector || selectorIsUnrestricted(selector) || !selectorHasPositiveCardType(selector)) {
    return cardSatisfiesConstraints(card, constraints);
  }
  // Selector has explicit positive card-type predicates: still enforce exclusions, numeric caps, and supertype/subtype qualifiers.
  const extraOnly: TextFilterConstraints = {
    requiredTypes: [],
    requiredSubtypes: constraints.requiredSubtypes,
    requiredSupertypes: constraints.requiredSupertypes,
    excludedTypes: constraints.excludedTypes,
    excludedSubtypes: constraints.excludedSubtypes,
    excludedSupertypes: constraints.excludedSupertypes,
    nontokenOnly: constraints.nontokenOnly,
    multicoloredOnly: constraints.multicoloredOnly,
    maxManaValue: constraints.maxManaValue,
    minPower: constraints.minPower,
    maxPower: constraints.maxPower,
  };
  return cardSatisfiesConstraints(card, extraOnly);
}

// ---------- Trigger / Effect Semantic Filters ----------

function extractCreatedTokenTypes(statement: string): string[] {
  const types = new Set<string>();
  if (/\bcreature token\b|\b\d+\/\d+\b|\bamass\b/i.test(statement)) types.add("Creature");
  if (
    /\bartifact\b|\btreasure\b|\bfood\b|\bclue\b|\bblood\b|\bpowerstone\b|\bmap\b|\bjunk\b|\bservo\b|\bthopter\b/i.test(
      statement,
    )
  )
    types.add("Artifact");
  if (/\benchantment\b/i.test(statement)) types.add("Enchantment");
  if (/\bland token\b|\beverywhere\b/i.test(statement)) types.add("Land");
  return [...types];
}

function extractCreatedTokenSubtypes(statement: string): string[] {
  const subs = new Set<string>();
  const lower = statement.toLowerCase();
  const knownArtifactSubs: Array<[RegExp, string]> = [
    [/\btreasure\b/i, "Treasure"],
    [/\bfood\b/i, "Food"],
    [/\bclue\b/i, "Clue"],
    [/\bblood\b/i, "Blood"],
    [/\bpowerstone\b/i, "Powerstone"],
    [/\bmap\b/i, "Map"],
    [/\bjunk\b/i, "Junk"],
    [/\brole\b/i, "Role"],
  ];
  for (const [rx, sub] of knownArtifactSubs) {
    if (rx.test(lower)) subs.add(sub);
  }
  if (/\bevery\s+basic\s+land\s+type|all\s+basic\s+land\s+types\b/i.test(lower)) {
    for (const basic of ["Plains", "Island", "Swamp", "Mountain", "Forest"]) subs.add(basic);
  }
  for (const [rx, sub] of KNOWN_SUBTYPE_PATTERNS) {
    if (rx.test(statement)) subs.add(sub);
  }
  // Parse capitalized subtype tokens directly before "creature token" / "artifact token" / "land token"
  const capRx =
    /\b([A-Z][a-z]+)(?:\s+([A-Z][a-z]+))?\s+(?:artifact\s+|enchantment\s+)?(?:creature|artifact|enchantment|land)\s+tokens?\b/g;
  const skipWords = new Set([
    "White",
    "Blue",
    "Black",
    "Red",
    "Green",
    "Colorless",
    "Tapped",
    "Attacking",
    "Legendary",
    "Artifact",
    "Enchantment",
    "Creature",
    "Land",
    "Token",
    "Create",
    "Creates",
  ]);
  let m: RegExpExecArray | null;
  while ((m = capRx.exec(statement)) !== null) {
    if (m[1] && !skipWords.has(m[1])) subs.add(m[1]);
    if (m[2] && !skipWords.has(m[2])) subs.add(m[2]);
  }
  return [...subs];
}

/**
 * Extract the entering base power of a created creature token from its create-token clause (e.g. "0/0" -> 0, "1/1" -> 1).
 * Under CR 603.6a, a 0/0 token created first and then given +1/+1 counters afterward enters the battlefield with power 0.
 * Returns null if the token enters with dynamic X/X or unspecified power.
 */
function extractCreatedTokenBasePower(statement: string): number | null {
  const m = /\b(\d+)\/(\d+)\b/.exec(statement);
  if (!m) return null;
  return Number(m[1]);
}

function selectorAcceptsTokenTypes(
  selector: SelectorAst | undefined,
  textHint: string,
  tokenTypes: readonly string[],
  tokenBasePower: number | null = null,
  tokenSubtypes: readonly string[] = [],
): boolean {
  if (tokenTypes.length === 0) return false;
  const constraints = extractTextFilterConstraints(textHint);
  if (constraints.nontokenOnly) return false;
  if (
    constraints.minPower !== null &&
    tokenBasePower !== null &&
    tokenBasePower < constraints.minPower
  ) {
    return false;
  }
  if (
    constraints.maxPower !== null &&
    tokenBasePower !== null &&
    tokenBasePower > constraints.maxPower
  ) {
    return false;
  }
  if (
    constraints.requiredTypes.length > 0 &&
    !constraints.requiredTypes.some((t) => tokenTypes.includes(t))
  ) {
    return false;
  }
  // Enforce subtype requirements from text constraints (e.g. "a Mountain you control enters" on Valakut must NEVER match Treasure tokens!).
  if (
    constraints.requiredSubtypes.length > 0 &&
    !constraints.requiredSubtypes.some((reqSub) =>
      tokenSubtypes.some((ts) => ts.toLowerCase() === reqSub.toLowerCase()),
    )
  ) {
    if (constraints.requiredTypes.length === 0 || !/\bor\b/i.test(textHint)) {
      return false;
    }
  }
  for (const ex of constraints.excludedTypes) {
    if (tokenTypes.includes(ex) && tokenTypes.every((t) => constraints.excludedTypes.includes(t)))
      return false;
  }
  if (!selector || selector.anyOf.length === 0) return true;
  return selector.anyOf.some((branch) => {
    for (const pred of branch.allOf) {
      if (pred.kind === "token" && pred.value === false) return false;
      if (pred.kind === "source-relation" && pred.value === "source") return false;
      if (pred.kind === "power" && tokenBasePower !== null && typeof pred.value === "number") {
        if (
          (pred.operator === "gte" || pred.operator === "at-least") &&
          tokenBasePower < pred.value
        )
          return false;
        if (pred.operator === "gt" && tokenBasePower <= pred.value) return false;
        if ((pred.operator === "lte" || pred.operator === "at-most") && tokenBasePower > pred.value)
          return false;
      }
      if (pred.kind === "card-type" && typeof pred.value === "string") {
        const has = tokenTypes.includes(pred.value);
        if ((pred.operator ?? "is") === "is" && !has) return false;
        if (pred.operator === "is-not" && has) return false;
      }
      if (pred.kind === "subtype" && typeof pred.value === "string") {
        const targetSub = pred.value.toLowerCase();
        const has = tokenSubtypes.some((ts) => ts.toLowerCase() === targetSub);
        if ((pred.operator ?? "is") === "is" && !has) return false;
        if (pred.operator === "is-not" && has) return false;
      }
    }
    return true;
  });
}

const ARTIFACT_ONLY_SUBTYPES = new Set([
  "treasure",
  "food",
  "clue",
  "blood",
  "powerstone",
  "gold",
  "map",
  "junk",
  "equipment",
  "vehicle",
  "contraption",
  "attraction",
  "bobblehead",
]);
const ENCHANTMENT_ONLY_SUBTYPES = new Set([
  "aura",
  "saga",
  "class",
  "case",
  "room",
  "role",
  "curse",
  "shrine",
  "background",
]);
const LAND_ONLY_SUBTYPES = new Set([
  "plains",
  "island",
  "swamp",
  "mountain",
  "forest",
  "gate",
  "cave",
  "desert",
  "locus",
  "sphere",
  "lair",
]);

function selectorCardTypesOverlap(
  a: SelectorAst | undefined,
  aHint: string,
  b: SelectorAst | undefined,
  bHint: string,
): boolean {
  const inferTypeFromSubtypes = (subtypes: string[]): string[] => {
    const inferred: string[] = [];
    for (const s of subtypes) {
      const low = s.toLowerCase();
      if (ARTIFACT_ONLY_SUBTYPES.has(low)) inferred.push("Artifact");
      else if (ENCHANTMENT_ONLY_SUBTYPES.has(low)) inferred.push("Enchantment");
      else if (LAND_ONLY_SUBTYPES.has(low)) inferred.push("Land");
      else inferred.push("Creature");
    }
    return [...new Set(inferred)];
  };
  const extractTypes = (ast: SelectorAst | undefined, hint: string): string[] | null => {
    const c = extractTextFilterConstraints(hint);
    if (ast && !selectorIsUnrestricted(ast)) {
      const types: string[] = [];
      for (const br of ast.anyOf) {
        const t = br.allOf
          .filter(
            (p) =>
              p.kind === "card-type" &&
              (p.operator ?? "is") === "is" &&
              typeof p.value === "string",
          )
          .map((p) => String(p.value));
        if (t.length > 0) {
          types.push(...t);
          continue;
        }
        const subs = br.allOf
          .filter(
            (p) =>
              p.kind === "subtype" && (p.operator ?? "is") === "is" && typeof p.value === "string",
          )
          .map((p) => String(p.value));
        if (subs.length > 0) {
          types.push(...inferTypeFromSubtypes(subs));
          continue;
        }
        if (c.requiredTypes.length > 0) return c.requiredTypes;
        if (c.requiredSubtypes.length > 0) return inferTypeFromSubtypes(c.requiredSubtypes);
        return null;
      }
      if (types.length > 0) return [...new Set(types)];
    }
    if (c.requiredTypes.length > 0) return c.requiredTypes;
    if (c.requiredSubtypes.length > 0) return inferTypeFromSubtypes(c.requiredSubtypes);
    return null;
  };
  const aTypes = extractTypes(a, aHint);
  const bTypes = extractTypes(b, bHint);
  if (!aTypes || !bTypes) return true;
  return aTypes.some((t) => bTypes.includes(t));
}

function isOpponentOnlyTrigger(
  item: IndexedAbility,
  event: NonNullable<AbilityDecl["events"]>[number],
): boolean {
  const fullStmt = stripReminder(event.statement);
  // Inspect only the primary trigger clause (before any semicolon negative clarification like "; a cast by an opponent does not match").
  const stmt = fullStmt.split(";")[0] ?? fullStmt;
  const playerQueries = item.ability.queries.filter(
    (q) => event.queryKeys.includes(q.queryKey) && q.kind === "players",
  );
  if (
    playerQueries.length > 0 &&
    playerQueries.every(
      (q) =>
        q.players === "opponent" ||
        q.players === "each-opponent" ||
        q.players === "target-opponent" ||
        q.players === "opponents-of-event-player",
    )
  ) {
    return true;
  }
  const objQueries = item.ability.queries.filter(
    (q) => event.queryKeys.includes(q.queryKey) && q.kind === "objects",
  );
  if (
    objQueries.length > 0 &&
    objQueries.every(
      (q) =>
        q.perspective === "opponent" ||
        q.perspective === "each-opponent" ||
        q.relation === "not-controlled-by",
    )
  ) {
    return true;
  }
  const mentionsOpponent =
    /\b(?:an\s+opponent|opponents?|a\s+(?:creature|permanent|spell)\s+an\s+opponent\s+controls)\b/i.test(
      stmt,
    );
  const alsoController =
    /\byou\s+(?:or|and)\b|\bthis\s+source['’]s\s+controller\b|\ba\s+player\b|\beach\s+player\b|\bany\s+player\b|\byour\b/i.test(
      stmt.split(",")[0] ?? stmt,
    );
  return mentionsOpponent && !alsoController;
}

/**
 * Detect triggers whose instructions ONLY reward other players (e.g. Zenith Chronicler:
 * "Whenever a player casts a multicolored spell, each other player draws a card.") —
 * when YOU cast a spell, opponents draw, so casting your own spells is NOT a positive synergy!
 */
function triggerOnlyBenefitsOtherPlayers(item: IndexedAbility): boolean {
  const insts = item.ability.instructions;
  if (insts.length === 0) return false;
  return insts.every((ins) => {
    const pQueries = item.ability.queries.filter(
      (q) => ins.queryKeys.includes(q.queryKey) && q.kind === "players",
    );
    if (
      pQueries.length > 0 &&
      pQueries.every(
        (q) =>
          q.players === "other-player" ||
          q.players === "opponents-of-event-player" ||
          q.players === "opponent" ||
          q.players === "each-opponent" ||
          q.players === "target-opponent",
      )
    ) {
      return ["draw", "add-mana", "create-token", "gain-life", "search"].includes(ins.operation);
    }
    return (
      /\beach\s+other\s+player\s+(?:draws?|gains?|creates?|adds?)\b/i.test(ins.statement) &&
      !/\byou\s+(?:draw|gain|create|add)\b/i.test(ins.statement)
    );
  });
}

function isSelfOnlyQuery(
  item: IndexedAbility,
  q: AbilityDecl["queries"][number] | undefined,
): boolean {
  if (!q) return false;
  if (q.selection === "source") return true;
  if (
    q.objects?.anyOf.every((b) =>
      b.allOf.some((p) => p.kind === "source-relation" && p.value === "source"),
    )
  )
    return true;
  const qual = (q.qualifier ?? "").toLowerCase();
  if (
    /\bthis\s+(?:source|land|permanent|creature|artifact|enchantment|planeswalker|aura|saga|equipment|vehicle|card)\b/.test(
      qual,
    ) &&
    !/\banother\b|\bother\b/.test(qual)
  ) {
    return true;
  }
  const shortName = item.fact.name.split(",")[0].trim().toLowerCase();
  return shortName.length > 3 && qual.includes(shortName) && !/\banother\b|\bother\b/.test(qual);
}

function isSelfOnlySacrificeAbility(item: IndexedAbility): boolean {
  const sacCosts = (item.ability.costs ?? []).filter((c) => c.kind === "sacrifice");
  if (sacCosts.length === 0) return true;
  return sacCosts.every((cost) => {
    if (!cost.queryKey) return false;
    const q = item.ability.queries.find(
      (cand) => cand.queryKey === cost.queryKey && cand.kind === "objects",
    );
    return isSelfOnlyQuery(item, q);
  });
}

function isSelfSacrificeDownsideTrigger(item: IndexedAbility): boolean {
  if (item.ability.instructions.length === 0) return false;
  return item.ability.instructions.every(
    (ins) =>
      ins.operation === "sacrifice" &&
      (/\bsacrifice\s+(?:this|it|~)\b/i.test(ins.statement) ||
        ins.queryKeys.every((qk) =>
          isSelfOnlyQuery(
            item,
            item.ability.queries.find((q) => q.queryKey === qk),
          ),
        )),
  );
}

function isSelfEtbTrigger(
  item: IndexedAbility,
  event: NonNullable<AbilityDecl["events"]>[number],
): boolean {
  if (event.kind !== "zone-change" || !/\benters?\b/i.test(event.statement)) return false;
  // Isolate the "enters" sub-clause in compound triggers like
  // "When this creature enters and whenever an opponent draws a card..."
  const stripped = stripReminder(event.statement);
  const entersPart =
    stripped.split(/\band\s+whenever\b/i).find((part) => /\benters?\b/i.test(part)) ?? stripped;
  const triggerHead = entersPart.split(/[,.]/)[0] ?? entersPart;

  if (
    /\banother\b|\bother\b|\ba\s+(?:land|creature|enchantment|artifact|planeswalker|gate|permanent)\b/i.test(
      triggerHead,
    )
  ) {
    return false;
  }

  const eventQueries = item.ability.queries.filter(
    (q) => event.queryKeys.includes(q.queryKey) && q.kind === "objects",
  );
  if (eventQueries.length > 0 && eventQueries.every((q) => isSelfOnlyQuery(item, q))) {
    return true;
  }

  // Strip optional ability-word prefix (e.g. "Imprint — When this artifact enters...")
  const lowerHead = triggerHead
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z\s'-]{1,24}\s*[—–-]\s*/, "");
  const fullLower = item.fact.name.toLowerCase();
  const shortLower = item.fact.name.split(",")[0].split("//")[0].trim().toLowerCase();

  if (/^(?:when|whenever)\s+(?:this(?:\s+[a-z]+)?|~|it)\s+enters?\b/i.test(lowerHead)) return true;
  if (/^this(?:\s+[a-z]+)?\s+enters?\b/i.test(lowerHead)) return true;
  if (
    fullLower.length > 0 &&
    (lowerHead.includes(`when ${fullLower} enters`) ||
      lowerHead.includes(`whenever ${fullLower} enters`) ||
      lowerHead.startsWith(`${fullLower} enters`))
  ) {
    return true;
  }
  if (
    shortLower.length > 2 &&
    (lowerHead.includes(`when ${shortLower} enters`) ||
      lowerHead.includes(`whenever ${shortLower} enters`) ||
      lowerHead.startsWith(`${shortLower} enters`))
  ) {
    return true;
  }
  return false;
}

function isOneShotSelfCastTrigger(
  item: IndexedAbility,
  event: NonNullable<AbilityDecl["events"]>[number],
): boolean {
  if (event.kind !== "spell-cast") return false;
  const stripped = stripReminder(event.statement);
  const head = stripped.split(/[,.]/)[0]?.trim() ?? stripped;
  if (
    /^(?:when|whenever)\s+you\s+cast\s+this(?:\s+(?:spell|card|creature|artifact|enchantment|planeswalker))?\b/i.test(
      head,
    )
  ) {
    return true;
  }
  const eventQueries = item.ability.queries.filter(
    (q) => event.queryKeys.includes(q.queryKey) && q.kind === "objects",
  );
  if (eventQueries.length > 0 && eventQueries.every((q) => isSelfOnlyQuery(item, q))) {
    return true;
  }
  return false;
}

function isOneShotAbility(item: IndexedAbility): boolean {
  if (item.ability.kind === "spell") return true;
  if (hasFrontSubtype(item.fact, "Saga")) return true;
  if (
    item.ability.events?.some(
      (e) =>
        e.kind === "chapter-reached" ||
        isSelfEtbTrigger(item, e) ||
        isOneShotSelfCastTrigger(item, e),
    )
  )
    return true;
  const selfConsumeCost = (item.ability.costs ?? []).some((c) => {
    if (!["sacrifice", "exile", "discard"].includes(c.kind)) return false;
    if (!c.queryKey) return c.kind === "discard" || c.kind === "exile";
    const q = item.ability.queries.find((cand) => cand.queryKey === c.queryKey);
    return isSelfOnlyQuery(item, q);
  });
  return selfConsumeCost;
}

function extractCounterKind(text: string): string | null {
  const lower = stripReminder(text).toLowerCase();
  if (/\+1\/\+1\s+counter/.test(lower)) return "+1/+1";
  if (/-1\/-1\s+counter/.test(lower)) return "-1/-1";
  if (/\bloyalty\s+counter/.test(lower)) return "loyalty";
  if (/\bquest\s+counter/.test(lower)) return "quest";
  if (/\bcharge\s+counter/.test(lower)) return "charge";
  if (/\blore\s+counter/.test(lower)) return "lore";
  if (/\bblessing\s+counter/.test(lower)) return "blessing";
  if (/\boil\s+counter/.test(lower)) return "oil";
  if (/\benergy\s+counter/.test(lower)) return "energy";
  if (/\bwish\s+counter/.test(lower)) return "wish";
  if (/\bage\s+counter/.test(lower)) return "age";
  if (/\bvoid\s+counter/.test(lower)) return "void";
  if (/\bhit\s+counter/.test(lower)) return "hit";
  if (/\btime\s+counter/.test(lower)) return "time";
  if (/\bvow\s+counter/.test(lower)) return "vow";
  return null;
}

const NEGATIVE_OR_EXILE_COUNTERS = new Set(["age", "void", "hit", "time", "vow", "-1/-1"]);

const DYNAMIC_LOOP_FAMILIES = new Set<MechanismFamilyV2>([
  "token-to-sacrifice",
  "token-to-payoff",
  "dies-trigger",
  "zone-supply",
  "copy-recovery",
  "untap-ramp-synergy",
  "landfall-supply",
  "counter-synergy",
  "draw-or-life-payoff",
  "flicker-etb-synergy",
  "trigger-or-activation-multiplier",
]);

function canonicalizeCycle<T extends { relationId: string }>(edges: readonly T[]): T[] {
  if (edges.length <= 1) return [...edges];
  let bestIdx = 0;
  for (let i = 1; i < edges.length; i += 1) {
    if (edges[i].relationId.localeCompare(edges[bestIdx].relationId) < 0) bestIdx = i;
  }
  return [...edges.slice(bestIdx), ...edges.slice(0, bestIdx)];
}

/**
 * S-21@6.1.0: Zero-LLM qualifier-refined synergy, anti-synergy, equivalence-folding,
 * causal multi-hop chain, and candidate-loop discovery engine.
 */
export function buildMechanismsV2(basic: BasicAnalysisHandoffV7): MechanismsV2 {
  const effectiveFacts = basic.cardFacts.map((fact) => {
    const intrinsicRow = basic.staticCharacteristics.intrinsic.cards.find(
      (r) => r.oracleId === fact.oracleId && r.zone === fact.zone,
    );
    if (!intrinsicRow) return fact;
    return {
      ...fact,
      faces: fact.faces.map((face) =>
        face.faceIndex === 0 ? { ...face, subtypes: [...intrinsicRow.subtypes] } : face,
      ),
    };
  });
  const factById = new Map(effectiveFacts.map((f) => [f.oracleId, f]));
  const commanderFacts = effectiveFacts.filter((f) => f.zone === "command");
  const commanderMaxManaValue =
    commanderFacts.length > 0 ? Math.max(...commanderFacts.map((f) => f.manaValue)) : undefined;

  const cardsByType = new Map<string, CardFactProfile[]>();
  const permanentCards: CardFactProfile[] = [];
  const spellCards: CardFactProfile[] = [];
  const planeswalkerCards: CardFactProfile[] = [];
  const sagaCards: CardFactProfile[] = [];
  for (const fact of effectiveFacts) {
    if (isPermanentCard(fact)) permanentCards.push(fact);
    if (!hasFrontType(fact, "Land")) spellCards.push(fact);
    if (hasFrontType(fact, "Planeswalker")) planeswalkerCards.push(fact);
    if (hasFrontSubtype(fact, "Saga")) sagaCards.push(fact);
    for (const face of fact.faces) {
      for (const type of face.cardTypes) {
        const list = cardsByType.get(type) ?? [];
        if (!list.includes(fact)) list.push(fact);
        cardsByType.set(type, list);
      }
    }
  }

  const intrinsicFactsById = new Map(
    collectIntrinsicFacts(basic.cardFacts).map((f) => [f.oracleId, f]),
  );
  const projections = basic.intrinsicCapabilities.cards.map((card) => {
    const intrinsic = intrinsicFactsById.get(card.oracleId);
    if (!intrinsic)
      throw new Error(`Missing intrinsic facts for mechanism capability ${card.oracleId}.`);
    return projectCardCapabilitiesV2({ facts: intrinsic, card });
  });

  const entries: IndexedAbility[] = [];
  const entriesByOracle = new Map<string, IndexedAbility[]>();
  const byOp = new Map<
    string,
    Array<{ item: IndexedAbility; clauseIdx: number; clause: AbilityDecl["instructions"][number] }>
  >();
  const triggers: Array<{
    item: IndexedAbility;
    eventIdx: number;
    event: NonNullable<AbilityDecl["events"]>[number];
  }> = [];
  const castHistoryGuardedDefs = new Set<string>();
  const oneShotDefIds = new Set<string>();

  for (const [cardIdx, card] of basic.intrinsicCapabilities.cards.entries()) {
    const fact = factById.get(card.oracleId);
    if (!fact) continue;
    for (const expr of projections[cardIdx].expressions) {
      if (expr.kind === "cast-history-condition")
        castHistoryGuardedDefs.add(expr.evidence.definitionId);
    }

    for (const [abIdx, rawAb] of card.profile.abilities.entries()) {
      if (!("instructions" in rawAb)) continue;
      const ability = rawAb as unknown as AbilityDecl;
      const def = card.abilities[abIdx];
      const item: IndexedAbility = {
        fact,
        definitionId: def.definitionId,
        pointer: def.pointer,
        ability,
      };
      entries.push(item);
      const oList = entriesByOracle.get(fact.oracleId) ?? [];
      oList.push(item);
      entriesByOracle.set(fact.oracleId, oList);
      if (isOneShotAbility(item)) oneShotDefIds.add(item.definitionId);

      ability.instructions.forEach((clause, clauseIdx) => {
        const list = byOp.get(clause.operation) ?? [];
        list.push({ item, clauseIdx, clause });
        byOp.set(clause.operation, list);
      });
      if (ability.kind === "triggered" && ability.events) {
        ability.events.forEach((event, eventIdx) => triggers.push({ item, eventIdx, event }));
      }
    }
  }

  let comparisons = 0;
  const spend = () => {
    if (++comparisons > MECHANISM_POLICY_V2.comparisons)
      throw new Error("Mechanism v2 comparison budget exceeded.");
  };

  const TIER_RANK: Record<"unconditional" | "conditional" | "contested", number> = {
    unconditional: 3,
    conditional: 2,
    contested: 1,
  };
  const endpointRichness = (
    from: z.infer<typeof endpointSchema>,
    to: z.infer<typeof endpointSchema>,
  ): number => (from.definitionId !== null ? 2 : 0) + (to.definitionId !== null ? 2 : 0);

  const relationsByPair = new Map<string, z.infer<typeof mechanismRelationV2Schema>>();
  const addRelation = (params: {
    family: MechanismFamilyV2;
    polarity: "synergy" | "anti-synergy";
    reliabilityTier: "unconditional" | "conditional" | "contested";
    from: z.infer<typeof endpointSchema>;
    to: z.infer<typeof endpointSchema>;
    objectOracleIds: string[];
    conditions: string[];
    event: string;
  }) => {
    spend();
    if (params.from.oracleId === params.to.oracleId) return;
    const pairKey = `${params.family}|${params.polarity}|${params.from.oracleId}|${params.to.oracleId}`;
    const existing = relationsByPair.get(pairKey);

    let chosenTier = params.reliabilityTier;
    let chosenFrom = params.from;
    let chosenTo = params.to;
    let chosenEvent = params.event;
    let mergedObjects = params.objectOracleIds;
    let mergedConditions = params.conditions;

    if (existing) {
      mergedObjects = [...existing.objectOracleIds, ...params.objectOracleIds];
      mergedConditions = [...existing.conditions, ...params.conditions];

      const existingTierRank = TIER_RANK[existing.reliabilityTier];
      const incomingTierRank = TIER_RANK[params.reliabilityTier];
      const existingRich = endpointRichness(existing.from, existing.to);
      const incomingRich = endpointRichness(params.from, params.to);

      let keepExisting = true;
      if (incomingTierRank !== existingTierRank) {
        keepExisting = existingTierRank > incomingTierRank;
      } else if (incomingRich !== existingRich) {
        keepExisting = existingRich > incomingRich;
      } else {
        const existingTie = `${existing.event}|${existing.from.pointer}|${existing.to.pointer}`;
        const incomingTie = `${params.event}|${params.from.pointer}|${params.to.pointer}`;
        keepExisting = existingTie.localeCompare(incomingTie) <= 0;
      }

      if (keepExisting) {
        chosenTier = existing.reliabilityTier;
        chosenFrom = existing.from;
        chosenTo = existing.to;
        chosenEvent = existing.event;
      }
    }

    const objectOracleIds = [...new Set(mergedObjects)].sort();
    const conditions = [...new Set(mergedConditions)].sort();
    const equivalenceKey = hash({
      family: params.family,
      polarity: params.polarity,
      to: chosenTo,
      event: chosenEvent,
    });
    const relationId = `mechanism-edge-v2:${hash({
      family: params.family,
      polarity: params.polarity,
      from: chosenFrom,
      to: chosenTo,
      objectOracleIds,
      event: chosenEvent,
    })}`;
    relationsByPair.set(pairKey, {
      relationId,
      family: params.family,
      polarity: params.polarity,
      reliabilityTier: chosenTier,
      from: chosenFrom,
      to: chosenTo,
      objectOracleIds,
      conditions,
      event: chosenEvent,
      equivalenceKey,
    });
    if (relationsByPair.size > MECHANISM_POLICY_V2.relations)
      throw new Error("Mechanism v2 relation budget exceeded.");
  };

  const cardEnd = (fact: CardFactProfile) => ({
    oracleId: fact.oracleId,
    definitionId: null,
    pointer: "/faces/0/typeLine",
  });
  const abEnd = (item: IndexedAbility, suffix: string) => ({
    oracleId: item.fact.oracleId,
    definitionId: item.definitionId,
    pointer: `${item.pointer}/${suffix}`,
  });
  const cardTextEnd = (fact: CardFactProfile, suffix: string) => ({
    oracleId: fact.oracleId,
    definitionId: null,
    pointer: `/faces/0/${suffix}`,
  });

  // ---------- Indexed Operators ----------
  // Controller-owned token creation ONLY (exclude opponent-gifted tokens like Beast Within, Generous Gift,
  // Rapid Hybridization, Swan Song, Strix Serenade, An Offer You Can't Refuse, Slaughter Specialist, Forbidden Orchard).
  const OPP_TOKEN_CREATOR_RX =
    /\b(?:an\s+opponent|each\s+opponent|target\s+opponent|that\s+player|its\s+controller|that\s+(?:spell|creature|permanent)['’]s\s+controller)\s+creates?\b/i;
  const tokenCreators = (byOp.get("create-token") ?? []).filter(({ item, clause }) => {
    const pQueries = item.ability.queries.filter(
      (q) => clause.queryKeys.includes(q.queryKey) && q.kind === "players",
    );
    if (
      pQueries.length > 0 &&
      pQueries.every(
        (q) =>
          q.players === "opponent" ||
          q.players === "each-opponent" ||
          q.players === "target-opponent" ||
          q.players === "target-controller",
      )
    ) {
      return false;
    }
    if (OPP_TOKEN_CREATOR_RX.test(stripReminder(clause.statement))) return false;
    return true;
  });

  // Sacrifice consumers: BOTH activated outlets AND spell additional/bargain/alternative sacrifice costs!
  type SacConsumer = {
    item: IndexedAbility | null;
    fact: CardFactProfile;
    endpoint: z.infer<typeof endpointSchema>;
    selector: SelectorAst | undefined;
    hint: string;
    isRepeatable: boolean;
  };
  const sacConsumers: SacConsumer[] = [];
  const sacConsumerOracles = new Set<string>();
  for (const e of entries) {
    if (
      (e.ability.costs ?? []).some((c) => c.kind === "sacrifice") &&
      !isSelfOnlySacrificeAbility(e)
    ) {
      const costIdx = (e.ability.costs ?? []).findIndex((c) => c.kind === "sacrifice");
      const cost = e.ability.costs?.[costIdx];
      const query = cost?.queryKey
        ? e.ability.queries.find((q) => q.queryKey === cost.queryKey && q.kind === "objects")
        : undefined;
      // Scope hint strictly to the sacrifice cost / query qualifier (NEVER leak unrelated abilities from frontOracleText!).
      const costRecord = cost as unknown as { statement?: unknown } | undefined;
      const costStmt = typeof costRecord?.statement === "string" ? costRecord.statement : "";
      sacConsumers.push({
        item: e,
        fact: e.fact,
        endpoint: abEnd(e, `costs/${Math.max(0, costIdx)}`),
        selector: query?.objects,
        hint: `${query?.qualifier ?? ""} ${costStmt}`.trim(),
        isRepeatable: e.ability.kind === "activated",
      });
      sacConsumerOracles.add(e.fact.oracleId);
    }
  }
  // Spell sacrifice costs not modeled as ability.costs (e.g., Diabolic Intent, Culling the Weak, Beseech the Mirror Bargain, Victimize, Flare of Denial)
  for (const fact of effectiveFacts) {
    if (sacConsumerOracles.has(fact.oracleId) || hasFrontType(fact, "Land")) continue;
    const textClean = stripReminder(frontOracleText(fact));
    const spellSacMatch =
      /(?:as an additional cost to cast this spell|you may)\s*,?\s*sacrifice\s+([^.,;]+)/i.exec(
        textClean,
      ) ??
      /\bbargain\b/i.exec(textClean) ??
      (hasFrontType(fact, "Sorcery") || hasFrontType(fact, "Instant")
        ? /\bsacrifice\s+(a\s+(?:creature|artifact|enchantment|permanent|nontoken\s+[a-z]+\s+creature))/i.exec(
            textClean,
          )
        : null);
    if (!spellSacMatch) continue;
    const hint = /\bbargain\b/i.test(spellSacMatch[0])
      ? "an artifact, enchantment, or token"
      : (spellSacMatch[1] ?? spellSacMatch[0]);
    if (/\bthis\b|\bit\b/i.test(hint)) continue;
    const firstAb = entriesByOracle.get(fact.oracleId)?.[0] ?? null;
    sacConsumers.push({
      item: firstAb,
      fact,
      endpoint: firstAb ? abEnd(firstAb, "costs/0") : cardTextEnd(fact, "oracleText"),
      selector: undefined,
      hint,
      isRepeatable: false,
    });
    sacConsumerOracles.add(fact.oracleId);
  }

  // Controller-affecting destroy/sacrifice effects (exclude opponent-only removal, symmetric board wipes, and self-sacrifice downsides like Draco upkeep!)
  const destroyOps = [...(byOp.get("destroy") ?? []), ...(byOp.get("sacrifice") ?? [])].filter(
    ({ item, clause }) => {
      const opQueries = item.ability.queries.filter(
        (q) => clause.queryKeys.includes(q.queryKey) && q.kind === "objects",
      );
      if (
        opQueries.length > 0 &&
        opQueries.every(
          (q) =>
            q.perspective === "opponent" ||
            q.perspective === "each-opponent" ||
            q.relation === "not-controlled-by",
        )
      ) {
        return false;
      }
      if (
        /\ban opponent controls\b|\beach opponent sacrifices\b|\btarget opponent sacrifices\b/i.test(
          clause.statement,
        )
      ) {
        return false;
      }
      // Exclude symmetric board wipes (Supreme Verdict, Austere Command, Dusk // Dawn, Restricted Office, Winnowing)
      // — wiping your own board is an anti-synergy, NOT a positive death-trigger enabler!
      if (
        /\bdestroy\s+(?:all|each)\b|\beach\s+player\s+sacrifices\b|\bexile\s+all\b/i.test(
          clause.statement,
        )
      ) {
        return false;
      }
      // Exclude self-sacrifice upkeep/downside triggers (e.g. Draco: "At the beginning of your upkeep, sacrifice this creature unless you pay...")
      if (
        clause.operation === "sacrifice" &&
        (isSelfOnlySacrificeAbility(item) ||
          isSelfSacrificeDownsideTrigger(item) ||
          (opQueries.length > 0 && opQueries.every((q) => isSelfOnlyQuery(item, q))) ||
          /\bsacrifice\s+(?:this(?:\s+[a-z]+)?|it|~)\b/i.test(clause.statement))
      ) {
        return false;
      }
      // Exclude narrow single-target spell removal (e.g. Pyroblast/REB) that isn't a self-sacrifice/wipe engine
      if (
        clause.operation === "destroy" &&
        /\bdestroy target\b/i.test(clause.statement) &&
        !/\byou control\b/i.test(clause.statement)
      ) {
        return false;
      }
      return true;
    },
  );

  // Permanent-copy operations ONLY (strictly exclude stack spell/ability copy like Storm, Flusterstorm, Brain Freeze, Repeated Reverberation, Chain of Vapor!)
  const copyPermanentOps = (byOp.get("copy-token") ?? []).filter(({ item, clause }) => {
    const stmt = stripReminder(clause.statement);
    const full = stripReminder(frontOracleText(item.fact));
    if (
      /\bstorm\b|\bcopy (?:it|target (?:instant|sorcery|spell|activated|triggered)|the next)\b/i.test(
        `${stmt} ${full}`,
      ) &&
      !/\b(?:token(?:s)? that(?:'s| is| are) (?:a )?cop(?:y|ies)|enter(?:s)? (?:the battlefield )?as a copy)\b/i.test(
        `${stmt} ${full}`,
      )
    ) {
      return false;
    }
    const qList = item.ability.queries.filter(
      (q) => clause.queryKeys.includes(q.queryKey) && q.kind === "objects",
    );
    if (
      qList.length > 0 &&
      qList.every(
        (q) =>
          queryZones(q).includes("stack") &&
          !queryZones(q).includes("battlefield") &&
          !queryZones(q).includes("graveyard"),
      )
    ) {
      return false;
    }
    return true;
  });

  // Graveyard return / reanimation ops (match BOTH modern "to the battlefield" AND older "onto the battlefield")
  const gyReturnOps = (byOp.get("move-zone") ?? []).filter(
    ({ item, clause }) =>
      item.ability.queries.some(
        (q) => clause.queryKeys.includes(q.queryKey) && queryZones(q).includes("graveyard"),
      ) &&
      /\b(?:to|into) (?:your|its owner['’]s) hand|\b(?:to|onto) the battlefield\b/i.test(
        clause.statement,
      ),
  );

  // ---------- 1. Triggered Event Families: cast-trigger, enter-trigger, token-to-payoff, copy-enter, dies-trigger ----------
  // Compute deck's dominant creature subtype (including creature-token-creating spells like Slime Against Humanity -> Ooze)
  // so "chosen creature type" triggers (Kindred Discovery, Vanquisher's Banner, etc.) scope to the deck's actual tribe.
  const creatureSubtypeWeights = new Map<string, number>();
  for (const fact of effectiveFacts) {
    if (hasFrontType(fact, "Creature")) {
      for (const st of fact.faces[0]?.subtypes ?? []) {
        creatureSubtypeWeights.set(
          st.toLowerCase(),
          (creatureSubtypeWeights.get(st.toLowerCase()) ?? 0) + fact.quantity,
        );
      }
    }
    const text = stripReminder(fullOracleText(fact));
    const tokSubRx =
      /\b[Cc]reate(?:s)?\s+(?:a|an|one|two|three|four|[Xx]|\d+)\s+(?:\d+\/\d+|[Xx]\/[Xx])\s+(?:[a-z]+\s+){0,3}?([A-Z][a-z]+)\s+(?:enchantment\s+|artifact\s+)?creature\s+tokens?\b/g;
    let m: RegExpExecArray | null;
    while ((m = tokSubRx.exec(text)) !== null) {
      const sub = m[1].toLowerCase();
      if (
        ![
          "white",
          "blue",
          "black",
          "red",
          "green",
          "colorless",
          "tapped",
          "attacking",
          "legendary",
          "artifact",
          "enchantment",
        ].includes(sub)
      ) {
        creatureSubtypeWeights.set(sub, (creatureSubtypeWeights.get(sub) ?? 0) + fact.quantity);
      }
    }
  }
  const topCreatureSubEntry = [...creatureSubtypeWeights.entries()].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  )[0];
  const dominantCreatureSubtype =
    topCreatureSubEntry && topCreatureSubEntry[1] >= 2 ? topCreatureSubEntry[0] : null;

  const controllerEtbTriggers: Array<{
    item: IndexedAbility;
    eventIdx: number;
    event: NonNullable<AbilityDecl["events"]>[number];
    isSelf: boolean;
  }> = [];

  for (const { item, eventIdx, event } of triggers) {
    if (isOpponentOnlyTrigger(item, event)) continue;
    const tQueries = item.ability.queries.filter(
      (q) => event.queryKeys.includes(q.queryKey) && isOwnObjectQuery(q),
    );
    if (tQueries.length !== 1 || !tQueries[0].objects) continue;
    const query = tQueries[0];
    const zones = queryZones(query);
    const hasConditions = item.ability.conditions.length > 0;
    const tier = hasConditions ? ("conditional" as const) : ("unconditional" as const);
    const conds = [
      ...item.ability.conditions.map((c) => c.statement),
      event.statement,
      ...(query.qualifier ? [query.qualifier] : []),
    ];
    const to = abEnd(item, `events/${eventIdx}`);
    const refineHint = `${query.qualifier ?? ""} ${event.statement}`;
    const fullTriggerCardText = stripReminder(fullOracleText(item.fact));
    const requiresChosenCreatureType =
      Boolean(dominantCreatureSubtype) &&
      /\b(?:of\s+the\s+chosen\s+(?:creature\s+)?type|chosen\s+creature\s+type)\b/i.test(
        `${refineHint} ${fullTriggerCardText}`,
      );

    if (
      event.kind === "spell-cast" &&
      (zones.includes("stack") || query.location?.kind === "event-context")
    ) {
      const strippedEv = stripReminder(event.statement);
      const triggerHead = strippedEv.split(",")[0] ?? strippedEv;
      // Exclude negative cast-lock counter triggers (Vexing Bauble / Void Mirror) AND opponent-reward triggers
      // (Zenith Chronicler: "each other player draws a card") — never positive synergies for casting your own spells!
      const isNegativeCastCounterLock = item.ability.instructions.some(
        (ins) => ins.operation === "counter",
      );
      if (
        isNegativeCastCounterLock ||
        triggerOnlyBenefitsOtherPlayers(item) ||
        !/\bcasts?\b/i.test(triggerHead) ||
        /\bwasn't cast\b|\bfrom a graveyard\b/i.test(strippedEv)
      ) {
        continue;
      }
      const selector = query.objects!;
      const triggerCardText = stripReminder(frontOracleText(item.fact));
      const imprintSorceryOnly =
        /\bsame\s+name\s+as\b/i.test(triggerCardText) &&
        /\bexile\s+(?:up\s+to\s+)?(?:one|two|a|an|target)\s+(?:target\s+)?sorcery\s+cards?\b/i.test(
          triggerCardText,
        );
      const imprintInstantOnly =
        /\bsame\s+name\s+as\b/i.test(triggerCardText) &&
        /\bexile\s+(?:up\s+to\s+)?(?:one|two|a|an|target)\s+(?:target\s+)?instant\s+cards?\b/i.test(
          triggerCardText,
        );
      for (const card of selectCandidatePool(selector, spellCards, cardsByType)) {
        spend();
        if (imprintSorceryOnly && !hasFrontType(card, "Sorcery")) continue;
        if (imprintInstantOnly && !hasFrontType(card, "Instant")) continue;
        if (
          requiresChosenCreatureType &&
          dominantCreatureSubtype &&
          !hasFrontSubtype(card, dominantCreatureSubtype)
        )
          continue;
        if (
          matchesRefinedCard(card, selector, refineHint, {
            sourceOracleId: item.fact.oracleId,
            zone: "stack",
            commanderMaxManaValue,
          })
        ) {
          addRelation({
            family: "cast-trigger",
            polarity: "synergy",
            reliabilityTier: tier,
            from: cardEnd(card),
            to,
            objectOracleIds: [card.oracleId],
            conditions: conds,
            event: "spell-cast",
          });
        }
      }
    } else if (event.kind === "zone-change" && /\benters?\b/i.test(event.statement)) {
      const selector = query.objects!;
      const selfOnlyEtb = isSelfEtbTrigger(item, event);
      controllerEtbTriggers.push({ item, eventIdx, event, isSelf: selfOnlyEtb });

      if (!selfOnlyEtb && !triggerOnlyBenefitsOtherPlayers(item)) {
        for (const card of selectCandidatePool(selector, permanentCards, cardsByType)) {
          spend();
          if (
            requiresChosenCreatureType &&
            dominantCreatureSubtype &&
            !hasFrontSubtype(card, dominantCreatureSubtype)
          )
            continue;
          if (
            matchesRefinedCard(card, selector, refineHint, {
              sourceOracleId: item.fact.oracleId,
              zone: "battlefield",
              commanderMaxManaValue,
            })
          ) {
            addRelation({
              family: "enter-trigger",
              polarity: "synergy",
              reliabilityTier: tier,
              from: cardEnd(card),
              to,
              objectOracleIds: [card.oracleId],
              conditions: conds,
              event: "enter-battlefield",
            });
          }
        }
        // Token creation -> ETB payoff (strictly matching token types + subtypes + entering base power + qualifier + chosen creature type)
        for (const tok of tokenCreators) {
          const tokenTypes = extractCreatedTokenTypes(tok.clause.statement);
          const tokenSubtypes = extractCreatedTokenSubtypes(
            `${tok.clause.statement} ${frontOracleText(tok.item.fact)}`,
          );
          const tokenBasePower = extractCreatedTokenBasePower(tok.clause.statement);
          if (
            requiresChosenCreatureType &&
            dominantCreatureSubtype &&
            !new RegExp(`\\b${dominantCreatureSubtype}\\b`, "i").test(
              `${tok.clause.statement} ${frontOracleText(tok.item.fact)}`,
            )
          ) {
            continue;
          }
          if (
            tokenTypes.length > 0 &&
            selectorAcceptsTokenTypes(
              selector,
              refineHint,
              tokenTypes,
              tokenBasePower,
              tokenSubtypes,
            )
          ) {
            addRelation({
              family: "token-to-payoff",
              polarity: "synergy",
              reliabilityTier: "conditional",
              from: abEnd(tok.item, `instructions/${tok.clauseIdx}`),
              to,
              objectOracleIds: [tok.item.fact.oracleId],
              conditions: [...conds, tok.clause.statement],
              event: "token-enters-battlefield",
            });
          }
        }
      }
      // Permanent copy -> ETB trigger (respecting castHistoryGuards & copy source's target selector!)
      if (
        !castHistoryGuardedDefs.has(item.definitionId) &&
        !(selfOnlyEtb && hasFrontType(item.fact, "Land"))
      ) {
        for (const copy of copyPermanentOps) {
          if (copy.item.fact.oracleId === item.fact.oracleId) continue;
          const copyQuery = copy.item.ability.queries.find(
            (q) => copy.clause.queryKeys.includes(q.queryKey) && q.kind === "objects",
          );
          const copyHint = `${copyQuery?.qualifier ?? ""} ${copy.clause.statement} ${frontOracleText(copy.item.fact)}`;
          if (
            !matchesRefinedCard(item.fact, copyQuery?.objects, copyHint, {
              sourceOracleId: copy.item.fact.oracleId,
              zone: "battlefield",
              commanderMaxManaValue,
            })
          ) {
            continue;
          }
          if (
            matchesRefinedCard(item.fact, selector, refineHint, {
              sourceOracleId: item.fact.oracleId,
              zone: "battlefield",
              commanderMaxManaValue,
            })
          ) {
            addRelation({
              family: "copy-enter",
              polarity: "synergy",
              reliabilityTier: "conditional",
              from: abEnd(copy.item, `instructions/${copy.clauseIdx}`),
              to,
              objectOracleIds: [item.fact.oracleId],
              conditions: [...conds, copy.clause.statement],
              event: "copy-enters-battlefield",
            });
          }
        }
      }
    } else if (
      (event.kind === "zone-change" &&
        /\bdies\b|\bput into (?:a|your) graveyard from the battlefield\b/i.test(event.statement)) ||
      event.kind === "sacrifice"
    ) {
      if (
        isSelfSacrificeDownsideTrigger(item) ||
        /\bat the beginning of\b[^.]*\bsacrifice\s+(?:this|it|~)\b/i.test(event.statement)
      )
        continue;
      // Exclude self-only dies triggers ("When this creature dies...", e.g. Cavalier of Gales) from pairing with generic board wipes/sac outlets as primary hubs,
      // and exclude opponent-counter-gated triggers (e.g. Shay Cormac: "creature with a bounty counter on it dies").
      const isSelfOnlyDies = isSelfOnlyQuery(item, query);
      if (/\bbounty\s+counter\b/i.test(refineHint)) continue;
      const triggerSelector = query.objects;
      const isSacrificeOnly =
        event.kind === "sacrifice" || /\bwhenever\s+you\s+sacrifice\b/i.test(event.statement);

      for (const outlet of sacConsumers) {
        if (outlet.fact.oracleId === item.fact.oracleId) continue;
        if (!selectorCardTypesOverlap(triggerSelector, refineHint, outlet.selector, outlet.hint))
          continue;
        addRelation({
          family: "dies-trigger",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from: outlet.endpoint,
          to,
          objectOracleIds: [outlet.fact.oracleId],
          conditions: [
            ...conds,
            "Controller sacrifice outlet/cost triggers death or sacrifice payoff.",
          ],
          event: event.kind,
        });
      }
      if (!isSacrificeOnly && !isSelfOnlyDies) {
        for (const op of destroyOps) {
          if (op.item.fact.oracleId === item.fact.oracleId) continue;
          const opQuery = op.item.ability.queries.find(
            (q) => op.clause.queryKeys.includes(q.queryKey) && q.kind === "objects",
          );
          const opHint = `${opQuery?.qualifier ?? ""} ${op.clause.statement}`;
          if (!selectorCardTypesOverlap(triggerSelector, refineHint, opQuery?.objects, opHint))
            continue;
          addRelation({
            family: "dies-trigger",
            polarity: "synergy",
            reliabilityTier: "conditional",
            from: abEnd(op.item, `instructions/${op.clauseIdx}`),
            to,
            objectOracleIds: [op.item.fact.oracleId],
            conditions: [...conds, op.clause.statement],
            event: "destroy-or-sacrifice",
          });
        }
      }
    }
  }

  // ---------- 2. Token Creators -> Sacrifice Consumers & Permanent -> Sacrifice Payment Support ----------
  for (const outlet of sacConsumers) {
    for (const tok of tokenCreators) {
      if (tok.item.fact.oracleId === outlet.fact.oracleId) continue;
      const tokenTypes = extractCreatedTokenTypes(tok.clause.statement);
      const tokenSubtypes = extractCreatedTokenSubtypes(tok.clause.statement);
      const tokenBasePower = extractCreatedTokenBasePower(tok.clause.statement);
      if (
        tokenTypes.length === 0 ||
        !selectorAcceptsTokenTypes(
          outlet.selector,
          outlet.hint,
          tokenTypes,
          tokenBasePower,
          tokenSubtypes,
        )
      )
        continue;
      addRelation({
        family: "token-to-sacrifice",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(tok.item, `instructions/${tok.clauseIdx}`),
        to: outlet.endpoint,
        objectOracleIds: [tok.item.fact.oracleId],
        conditions: [
          tok.clause.statement,
          "Created tokens provide matching expendable sacrifice fodder.",
        ],
        event: "sacrifice-fodder",
      });
    }
    if (outlet.selector || outlet.hint.trim().length > 0) {
      const pool = outlet.selector
        ? selectCandidatePool(outlet.selector, permanentCards, cardsByType)
        : permanentCards;
      for (const card of pool) {
        spend();
        if (card.oracleId === outlet.fact.oracleId) continue;
        if (
          hasFrontType(card, "Land") &&
          !/\bland\b|\bpermanent\b/i.test(outlet.hint) &&
          !outlet.selector?.anyOf.some((b) => b.allOf.some((p) => p.value === "Land"))
        )
          continue;
        if (
          matchesRefinedCard(card, outlet.selector, outlet.hint, {
            sourceOracleId: outlet.fact.oracleId,
            zone: "battlefield",
          })
        ) {
          addRelation({
            family: "payment-support",
            polarity: "synergy",
            reliabilityTier: "conditional",
            from: cardEnd(card),
            to: outlet.endpoint,
            objectOracleIds: [card.oracleId],
            conditions: [outlet.hint.trim() || "Eligible permanent on battlefield"],
            event: "sacrifice-payment",
          });
        }
      }
    }
  }

  // ---------- 3. Full Graveyard Ecosystem (zone-supply): Mill/Discard/Entomb/Surveil/Cycling/Channel -> Recursion/GY-Trigger/GY-Cast ----------
  type GySupplier = {
    fact: CardFactProfile;
    endpoint: z.infer<typeof endpointSchema>;
    statement: string;
    suppliesCardTypes: string[] | null; // null = broad (mill/surveil/any discard)
  };
  const gySuppliers: GySupplier[] = [];
  const gySupplierSeen = new Set<string>();
  const addGySupplier = (s: GySupplier) => {
    const key = `${s.fact.oracleId}|${s.endpoint.pointer}`;
    if (gySupplierSeen.has(key)) return;
    gySupplierSeen.add(key);
    gySuppliers.push(s);
  };

  const isGraveyardExileCard = (fact: CardFactProfile): boolean => {
    const t = stripReminder(frontOracleText(fact));
    return /\bwhenever you discard a card,\s*exile that card\b|\bif a card\b[^.\n]*\bwould be put into a graveyard\b[^.\n]*\bexile it instead\b/i.test(
      t,
    );
  };
  const isDownsideEntryDiscardCost = (stmt: string): boolean =>
    /\bif\s+(?:this\s+[a-z]+|~)\s+would\s+enter\b[^.\n]*\bdiscard\b[^.\n]*\binstead\b/i.test(stmt);

  for (const op of [
    ...(byOp.get("mill") ?? []),
    ...(byOp.get("discard") ?? []),
    ...(byOp.get("surveil") ?? []),
  ]) {
    if (isGraveyardExileCard(op.item.fact)) continue;
    const stmt = stripReminder(op.clause.statement);
    if (isDownsideEntryDiscardCost(stmt)) continue;
    const pQueries = op.item.ability.queries.filter(
      (q) => op.clause.queryKeys.includes(q.queryKey) && q.kind === "players",
    );
    const isOpponentOnly =
      (pQueries.length > 0 &&
        pQueries.every(
          (q) =>
            q.players === "opponent" ||
            q.players === "each-opponent" ||
            q.players === "target-opponent",
        )) ||
      (/\b(?:each|an|target)\s+opponent\b[^.]*\b(?:discard|mill)/i.test(stmt) &&
        !/\byou\b|\beach player\b/i.test(stmt));
    if (isOpponentOnly) continue;
    if (
      op.clause.operation === "mill" ||
      op.clause.operation === "surveil" ||
      /\byour library into your graveyard\b|\bdiscard\b|\bsurveil\b/i.test(stmt)
    ) {
      addGySupplier({
        fact: op.item.fact,
        endpoint: abEnd(op.item, `instructions/${op.clauseIdx}`),
        statement: op.clause.statement,
        suppliesCardTypes: null,
      });
    }
  }
  // Entomb-type library-to-graveyard tutors, Cycling/Channel/Discard-cost, and Surveil lands/creatures
  for (const fact of effectiveFacts) {
    if (isGraveyardExileCard(fact)) continue;
    const textClean = stripReminder(frontOracleText(fact));
    const firstAb = entriesByOracle.get(fact.oracleId)?.[0];
    if (
      /\bsearch your library for (?:an? )?[^.]*put (?:that card|it) into your graveyard\b/i.test(
        textClean,
      )
    ) {
      addGySupplier({
        fact,
        endpoint: firstAb ? abEnd(firstAb, "instructions/0") : cardTextEnd(fact, "oracleText"),
        statement: "Library-to-graveyard entomb tutor supplies targeted graveyard card.",
        suppliesCardTypes: null,
      });
    }
    if (/\bsurveil\s+\d+\b/i.test(textClean)) {
      addGySupplier({
        fact,
        endpoint: firstAb ? abEnd(firstAb, "instructions/0") : cardTextEnd(fact, "oracleText"),
        statement: "Surveil selectively fills your graveyard.",
        suppliesCardTypes: null,
      });
    }
    if (
      /\b(?:cycling|channel)\b/i.test(textClean) ||
      /\bdiscard\s+(?:a\s+card|a\s+creature\s+card|your\s+hand)[^.\n]*:/i.test(textClean)
    ) {
      const isSelfCardDiscard = /\b(?:cycling|channel)\b/i.test(textClean);
      addGySupplier({
        fact,
        endpoint: firstAb ? abEnd(firstAb, "costs/0") : cardTextEnd(fact, "oracleText"),
        statement: isSelfCardDiscard
          ? `${fact.name} self-discards into your graveyard.`
          : "Discard cost/looting feeds your graveyard.",
        suppliesCardTypes: isSelfCardDiscard
          ? fact.faces[0].cardTypes
          : /\bdiscard a creature card\b/i.test(textClean)
            ? ["Creature"]
            : null,
      });
    }
  }

  type GyConsumer = {
    fact: CardFactProfile;
    endpoint: z.infer<typeof endpointSchema>;
    statement: string;
    requiredTypes: string[];
  };
  const gyConsumers: GyConsumer[] = [];
  const gyConsumerSeen = new Set<string>();
  const addGyConsumer = (c: GyConsumer) => {
    const key = `${c.fact.oracleId}|${c.endpoint.pointer}`;
    if (gyConsumerSeen.has(key)) return;
    gyConsumerSeen.add(key);
    gyConsumers.push(c);
  };

  for (const consumer of [
    ...gyReturnOps,
    ...copyPermanentOps.filter(({ item, clause }) =>
      item.ability.queries.some(
        (q) => clause.queryKeys.includes(q.queryKey) && queryZones(q).includes("graveyard"),
      ),
    ),
  ]) {
    const q = consumer.item.ability.queries.find(
      (cand) =>
        consumer.clause.queryKeys.includes(cand.queryKey) && queryZones(cand).includes("graveyard"),
    );
    const c = extractTextFilterConstraints(`${q?.qualifier ?? ""} ${consumer.clause.statement}`);
    addGyConsumer({
      fact: consumer.item.fact,
      endpoint: abEnd(consumer.item, `instructions/${consumer.clauseIdx}`),
      statement: consumer.clause.statement,
      requiredTypes: c.requiredTypes,
    });
  }
  // Graveyard-entry triggers (e.g. Sefris: "Whenever one or more creature cards are put into your graveyard from anywhere")
  // and graveyard-cast / Escape / Threshold / Delirium / exile-from-GY consumers (Underworld Breach, Cabal Ritual, Uro, Shifting Woodland, Abhorrent Oculus)
  for (const fact of effectiveFacts) {
    const textClean = stripReminder(frontOracleText(fact));
    const firstAb = entriesByOracle.get(fact.oracleId)?.[0];
    const gyTrigMatch = /\bwhenever\b[^.]*\bput into your graveyard from anywhere\b/i.exec(
      textClean,
    );
    if (gyTrigMatch) {
      const c = extractTextFilterConstraints(gyTrigMatch[0]);
      addGyConsumer({
        fact,
        endpoint: firstAb ? abEnd(firstAb, "events/0") : cardTextEnd(fact, "oracleText"),
        statement: gyTrigMatch[0],
        requiredTypes: c.requiredTypes,
      });
    }
    if (
      /\bhas escape\b|\bescape\s*[—–-]|\bthreshold\s*[—–-]|\bdelirium\s*[—–-]|\bexile\s+(?:six|five|four|three|\d+)\s+cards?\s+from\s+your\s+graveyard\b/i.test(
        textClean,
      )
    ) {
      addGyConsumer({
        fact,
        endpoint: firstAb ? abEnd(firstAb, "instructions/0") : cardTextEnd(fact, "oracleText"),
        statement: "Graveyard-fueled escape/threshold/delirium/cast engine.",
        requiredTypes: [],
      });
    }
  }

  for (const supply of gySuppliers) {
    for (const consumer of gyConsumers) {
      if (supply.fact.oracleId === consumer.fact.oracleId) continue;
      if (
        supply.suppliesCardTypes &&
        consumer.requiredTypes.length > 0 &&
        !supply.suppliesCardTypes.some((t) => consumer.requiredTypes.includes(t))
      ) {
        continue;
      }
      addRelation({
        family: "zone-supply",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: supply.endpoint,
        to: consumer.endpoint,
        objectOracleIds: [supply.fact.oracleId, consumer.fact.oracleId],
        conditions: [supply.statement, consumer.statement],
        event: "supply-to-graveyard",
      });
    }
  }

  // ---------- 4. Copy -> ETB Graveyard Recovery (copy-recovery) ----------
  for (const copy of copyPermanentOps) {
    const copiesPerm = copy.item.ability.queries.some(
      (q) => copy.clause.queryKeys.includes(q.queryKey) && queryZones(q).includes("battlefield"),
    );
    if (!copiesPerm) continue;
    const copyQuery = copy.item.ability.queries.find(
      (q) => copy.clause.queryKeys.includes(q.queryKey) && q.kind === "objects",
    );
    const copyHint = `${copyQuery?.qualifier ?? ""} ${copy.clause.statement} ${frontOracleText(copy.item.fact)}`;
    for (const gy of gyReturnOps) {
      if (
        gy.item.ability.kind !== "triggered" ||
        !gy.item.ability.events?.some(
          (e) => e.kind === "zone-change" && /\benters?\b/i.test(e.statement),
        )
      )
        continue;
      if (
        !matchesRefinedCard(gy.item.fact, copyQuery?.objects, copyHint, {
          sourceOracleId: copy.item.fact.oracleId,
          zone: "battlefield",
        })
      )
        continue;
      addRelation({
        family: "copy-recovery",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(copy.item, `instructions/${copy.clauseIdx}`),
        to: abEnd(gy.item, `instructions/${gy.clauseIdx}`),
        objectOracleIds: [copy.item.fact.oracleId, gy.item.fact.oracleId],
        conditions: [copy.clause.statement, gy.clause.statement],
        event: "copy-etb-recovery",
      });
    }
  }

  // ---------- 5. Multiplier Replacements & Entry Replacements ----------
  for (const [cardIdx, proj] of projections.entries()) {
    const fact = effectiveFacts[cardIdx];
    for (const expr of proj.expressions) {
      if (expr.kind === "multiplier-replacement" && "target" in expr && "statement" in expr) {
        const targetOp =
          expr.target === "tokens"
            ? "create-token"
            : expr.target === "counters"
              ? "put-counter"
              : "add-mana";
        const multStmt = `${String(expr.statement)} ${frontOracleText(fact)}`;
        const multCounterKind = expr.target === "counters" ? extractCounterKind(multStmt) : null;
        const multRequiresCreature =
          expr.target === "counters" &&
          /\bon\s+(?:a|that|any)\s+creature\b|\bcreatures?\s+you\s+control\b/i.test(multStmt);
        for (const producer of byOp.get(targetOp) ?? []) {
          if (expr.target === "counters") {
            const prodCounterKind = extractCounterKind(
              `${producer.clause.statement} ${frontOracleText(producer.item.fact)}`,
            );
            if (multCounterKind && prodCounterKind && multCounterKind !== prodCounterKind) continue;
            if (multRequiresCreature) {
              const prodStmt = stripReminder(producer.clause.statement);
              const prodSelfOnlyNoncreature =
                !hasFrontType(producer.item.fact, "Creature") &&
                !/\b(?:creature|token)\b/i.test(prodStmt) &&
                (/\b(?:this\s+(?:enchantment|artifact|permanent|planeswalker|land)|~|it)\b/i.test(
                  prodStmt,
                ) ||
                  producer.clause.queryKeys.every((qk) =>
                    isSelfOnlyQuery(
                      producer.item,
                      producer.item.ability.queries.find((q) => q.queryKey === qk),
                    ),
                  ));
              if (prodSelfOnlyNoncreature) continue;
            }
          }
          addRelation({
            family: "multiplier-synergy",
            polarity: "synergy",
            reliabilityTier: "conditional",
            from: {
              oracleId: fact.oracleId,
              definitionId: expr.evidence.definitionId,
              pointer: expr.evidence.locator,
            },
            to: abEnd(producer.item, `instructions/${producer.clauseIdx}`),
            objectOracleIds: [fact.oracleId, producer.item.fact.oracleId],
            conditions: [String(expr.statement), producer.clause.statement],
            event: `multiply-${String(expr.target)}`,
          });
        }
      }
      if (
        expr.kind === "entry-replacement" &&
        "sourceWindow" in expr &&
        expr.sourceWindow === "already-on-battlefield"
      ) {
        const selKind = (expr.selector as { kind: "land" | "gate" }).kind;
        for (const tapOp of byOp.get("enter-tapped") ?? []) {
          const tFact = tapOp.item.fact;
          if (!hasFrontType(tFact, "Land")) continue;
          if (selKind === "gate" && !hasFrontSubtype(tFact, "Gate")) continue;
          addRelation({
            family: "entry-replacement",
            polarity: "synergy",
            reliabilityTier: "unconditional",
            from: {
              oracleId: fact.oracleId,
              definitionId: expr.evidence.definitionId,
              pointer: expr.evidence.locator,
            },
            to: abEnd(tapOp.item, `instructions/${tapOp.clauseIdx}`),
            objectOracleIds: [tFact.oracleId],
            conditions: ["Replacement source already on battlefield", tapOp.clause.statement],
            event: "untapped-land-entry",
          });
        }
      }
    }
  }

  // ---------- 6. Untap -> Mana Source (STRICTLY target-validated; excludes self-untappers & self-sac sources!) ----------
  for (const untap of byOp.get("untap") ?? []) {
    const untapQueries = untap.item.ability.queries.filter(
      (q) => untap.clause.queryKeys.includes(q.queryKey) && q.kind === "objects",
    );
    const stmt = stripReminder(untap.clause.statement);
    // Exclude self-untappers (Mana Vault, Honor-Worn Shaku, etc.)
    if (untapQueries.length > 0 && untapQueries.every((q) => isSelfOnlyQuery(untap.item, q)))
      continue;
    if (
      /\buntap\s+(?:this(?:\s+[a-z]+)?|it|~)\b/i.test(stmt) &&
      !/\banother\b|\btarget\b|\bup to\b|\beach\b|\ball\b/i.test(stmt)
    )
      continue;

    const untapQuery = untapQueries[0];
    const untapHint = `${untapQuery?.qualifier ?? ""} ${stmt}`;
    const untapText = stripReminder(frontOracleText(untap.item.fact));
    const untapperPaysMana =
      (untap.item.ability.costs ?? []).some((c) => c.kind === "mana") ||
      /\{[1-9WUBRGCX]\}\s*,\s*\{T\}/i.test(untapText) ||
      hasFrontType(untap.item.fact, "Instant") ||
      hasFrontType(untap.item.fact, "Sorcery");
    const untapperIsManaLand =
      hasFrontType(untap.item.fact, "Land") &&
      (untap.item.fact.producedMana.length > 0 || /\badd\b/i.test(untapText));

    const deckCardNamesLower = new Set(effectiveFacts.map((f) => f.name.toLowerCase()));
    const hasFullUrzaTron =
      deckCardNamesLower.has("urza's mine") && deckCardNamesLower.has("urza's power-plant");

    for (const manaOp of byOp.get("add-mana") ?? []) {
      if (manaOp.item.fact.oracleId === untap.item.fact.oracleId) continue;
      if (
        manaOp.item.ability.kind !== "activated" ||
        !manaOp.item.ability.costs?.some((c) => c.kind === "tap-source")
      )
        continue;
      // Exclude one-shot self-sacrificing mana sources (Lotus Petal, LED, etc.)
      if (
        (manaOp.item.ability.costs ?? []).some((c) => c.kind === "sacrifice") &&
        isSelfOnlySacrificeAbility(manaOp.item)
      )
        continue;
      // CR 712.8: An MDFC can only exist as ONE face at a time on the battlefield.
      // Check the specific face owning `manaOp` (e.g. Boggart Trawler // Boggart Bog face 1 is a Land, NOT a Creature —
      // creature untappers like Drumbellower / White Plume Adventurer cannot untap the land face!).
      const manaFaceIdx = manaOp.item.ability.origin.faceIndex ?? 0;
      const manaFace = manaOp.item.fact.faces[manaFaceIdx] ?? manaOp.item.fact.faces[0];
      const manaCardOnActiveFace: CardFactProfile =
        manaOp.item.fact.layout === "modal_dfc" && manaFaceIdx > 0 && manaFace
          ? { ...manaOp.item.fact, faces: [manaFace] }
          : manaOp.item.fact;
      // Urza's Tower only produces 3 mana when Urza's Mine + Urza's Power-Plant are also in the deck.
      const isIncompleteUrzaTower =
        manaOp.item.fact.name.toLowerCase() === "urza's tower" && !hasFullUrzaTron;
      // Require net-positive mana gain: mana-costing untappers, spell untappers (Snap), and mana-producing untap lands
      // (Deserted Temple) only form true untap-ramp synergy with multi-mana / scaling producers (Baldur's Gate, etc.).
      if (
        (untapperPaysMana || untapperIsManaLand) &&
        (isIncompleteUrzaTower || !isMultiManaProducerFact(manaCardOnActiveFace))
      )
        continue;
      // Validate that untap can actually target this mana source ON ITS ACTIVE FACE!
      if (
        !matchesRefinedCard(manaCardOnActiveFace, untapQuery?.objects, untapHint, {
          sourceOracleId: untap.item.fact.oracleId,
          zone: "battlefield",
        })
      ) {
        continue;
      }
      addRelation({
        family: "untap-ramp-synergy",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(untap.item, `instructions/${untap.clauseIdx}`),
        to: abEnd(manaOp.item, `instructions/${manaOp.clauseIdx}`),
        objectOracleIds: [untap.item.fact.oracleId, manaOp.item.fact.oracleId],
        conditions: [untap.clause.statement, manaOp.clause.statement],
        event: "untap-mana-source",
      });
    }
  }

  // ---------- 7. Count / Density / Threshold / Scaling Support (Mana AND Non-Mana Board Scaling!) ----------
  // 7a. Mana count-scaling (strictly board-count scaling; excludes Lotus Cobra trigger & Culling Ritual destroy-count!)
  for (const op of byOp.get("add-mana") ?? []) {
    const stmt = stripReminder(op.clause.statement);
    const hasDestroyInAbility = op.item.ability.instructions.some(
      (ins) => ins.operation === "destroy" || ins.operation === "exile-linked",
    );
    if (hasDestroyInAbility || /\bdestroyed this way\b/i.test(stmt)) continue;
    const isCountScaled =
      /\bfor each\b|\bnumber of\b|\bequal to\b/i.test(stmt) ||
      (op.item.ability.quantities ?? []).some(
        (q) => (op.clause.quantityKeys ?? []).includes(q.quantityKey) && q.kind === "count",
      );
    if (!isCountScaled) continue;

    for (const q of op.item.ability.queries) {
      if (
        q.kind !== "objects" ||
        !isOwnObjectQuery(q) ||
        !q.objects ||
        !queryZones(q).includes("battlefield")
      )
        continue;
      const hint = `${q.qualifier ?? ""} ${stmt}`;
      for (const card of selectCandidatePool(q.objects, permanentCards, cardsByType)) {
        spend();
        if (
          matchesRefinedCard(card, q.objects, hint, {
            sourceOracleId: op.item.fact.oracleId,
            zone: "battlefield",
          })
        ) {
          addRelation({
            family: "count-support",
            polarity: "synergy",
            reliabilityTier: "conditional",
            from: cardEnd(card),
            to: abEnd(op.item, `instructions/${op.clauseIdx}`),
            objectOracleIds: [card.oracleId],
            conditions: [op.clause.statement],
            event: "mana-object-count",
          });
        }
      }
    }
  }

  // 7b. General non-mana board-density / threshold / tribal / Saga / Metalcraft / Legendary scaling payoffs
  type DensityPayoffSpec = {
    fact: CardFactProfile;
    event: string;
    condition: string;
    match: (card: CardFactProfile) => boolean;
  };
  const densityPayoffs: DensityPayoffSpec[] = [];
  for (const fact of effectiveFacts) {
    const textClean = stripReminder(fullOracleText(fact));
    const lower = textClean.toLowerCase();

    // Gate density payoffs (Maze's End, Nine-Fingers Keene, Basilisk Gate, Guild Summit, Plaza of Harmony, Gond Gate, Sage of the Maze)
    if (
      /\b(?:number of (?:other )?gates|ten or more gates|nine or more gates|two or more gates|tap any number of untapped gates|each gate tapped)\b/i.test(
        lower,
      )
    ) {
      densityPayoffs.push({
        fact,
        event: "gate-density-support",
        condition: "Gate count/threshold payoff.",
        match: (c) => hasFrontSubtype(c, "Gate"),
      });
    }
    // Planeswalker density payoffs (Commodore Guff, Chandra Legacy of Fire, Oath of Jace, Sarkhan, Sparkshaper Visionary, Deploy the Gatewatch)
    if (
      /\b(?:number of planeswalkers you control|planeswalkers you control become|up to two planeswalker cards)\b/i.test(
        lower,
      )
    ) {
      densityPayoffs.push({
        fact,
        event: "planeswalker-density-support",
        condition: "Planeswalker count/group payoff.",
        match: (c) => hasFrontType(c, "Planeswalker"),
      });
    }
    // Enchantment density / threshold / dig / animation / static lord payoffs
    // (Starfield of Nyx, Composer of Spring, Destiny Spinner, Nyxborn Behemoth, Boon of the Spirit Realm, Marina Vendrell, Zur, Eternal Schemer)
    if (
      /\b(?:five or more (?:other )?non-aura enchantments|six or more enchantments|number of enchantments you control|total mana value of noncreature enchantments|put all enchantment cards from among them into your hand|target non-?aura enchantment you control becomes a creature|enchantment creatures you control have)\b/i.test(
        lower,
      )
    ) {
      const onlyEnchCreatures =
        /\benchantment creatures you control have\b/i.test(lower) &&
        !/\btarget non-?aura enchantment you control becomes a creature\b/i.test(lower) &&
        !/\bput all enchantment cards\b/i.test(lower);
      densityPayoffs.push({
        fact,
        event: "enchantment-density-support",
        condition: "Enchantment count, dig, animation, or threshold payoff.",
        match: (c) =>
          hasFrontType(c, "Enchantment") &&
          (!onlyEnchCreatures || hasFrontType(c, "Creature")) &&
          !(/\bnon-?aura\b/i.test(lower) && hasFrontSubtype(c, "Aura")) &&
          !(/\bnoncreature\b/i.test(lower) && hasFrontType(c, "Creature")),
      });
    }
    // Room / door-unlocking & unlocked-door count payoffs (Marina Vendrell, Ghostly Keybearer, Promising Stairs, Misty Salon, Smoky Lounge)
    if (
      /\b(?:lock or unlock a door of target room|unlock a locked door of|unlocked doors? (?:of|among) rooms you control|cast room spells and unlock doors)\b/i.test(
        lower,
      )
    ) {
      densityPayoffs.push({
        fact,
        event: "room-door-synergy",
        condition: "Room door-unlocking or unlocked-door density payoff.",
        match: (c) => c.faces.some((fc) => fc.subtypes.some((s) => s.toLowerCase() === "room")),
      });
    }
    // Saga final-chapter payoff (Narci, Fable Singer, etc.)
    if (/\bfinal chapter ability of a saga you control\b/i.test(lower)) {
      densityPayoffs.push({
        fact,
        event: "saga-chapter-payoff",
        condition: "Saga final chapter payoff.",
        match: (c) => hasFrontSubtype(c, "Saga"),
      });
    }
    // Metalcraft / Artifact threshold (Mox Opal, etc.)
    if (/\bmetalcraft\b|\bthree or more artifacts\b/i.test(lower)) {
      densityPayoffs.push({
        fact,
        event: "artifact-threshold-support",
        condition: "Artifact density enables Metalcraft threshold.",
        match: (c) => hasFrontType(c, "Artifact"),
      });
    }
    // Legendary permanent / legendary creature-or-planeswalker support (Mox Amber, Honor-Worn Shaku, Urza's Ruinous Blast)
    if (
      /\b(?:legendary creatures and planeswalkers you control|tap an untapped legendary permanent you control|only if you control a legendary creature or planeswalker)\b/i.test(
        lower,
      )
    ) {
      const creatureOrPwOnly = /\blegendary creature(?:s)? (?:and|or) planeswalker/i.test(lower);
      densityPayoffs.push({
        fact,
        event: "legendary-density-support",
        condition: "Legendary permanent/commander enables payoff.",
        match: (c) =>
          hasFrontSupertype(c, "Legendary") &&
          (!creatureOrPwOnly || hasFrontType(c, "Creature") || hasFrontType(c, "Planeswalker")),
      });
    }
    // Urza's Tower / Mine / Power-Plant (matches Planar Nexus or Urza lands via effective subtypes!)
    if (/\burza's mine\b.*\burza's power-plant\b/i.test(lower)) {
      densityPayoffs.push({
        fact,
        event: "urzatron-land-type-support",
        condition: "Supplies required Urza land subtypes.",
        match: (c) =>
          hasFrontSubtype(c, "Urza's") ||
          (hasFrontSubtype(c, "Mine") && hasFrontSubtype(c, "Power-Plant")),
      });
    }
    // Land copy -> scaling/big-mana lands (Thespian's Stage, Vesuva, Echoing Deeps)
    if (hasFrontType(fact, "Land") && /\bcopy of (?:target|any) land\b/i.test(lower)) {
      densityPayoffs.push({
        fact,
        event: "copy-high-value-land",
        condition: "Land copier duplicates high-value scaling or utility land.",
        match: (c) =>
          hasFrontType(c, "Land") &&
          /\b(?:for each|number of|urza's|add \{c\}\{c\}\{c\}|gates you control enter untapped)\b/i.test(
            frontOracleText(c),
          ),
      });
    }
  }
  for (const spec of densityPayoffs) {
    const firstAb = entriesByOracle.get(spec.fact.oracleId)?.[0];
    const to = firstAb ? abEnd(firstAb, "instructions/0") : cardTextEnd(spec.fact, "oracleText");
    for (const card of permanentCards) {
      spend();
      if (card.oracleId === spec.fact.oracleId) continue;
      if (spec.match(card)) {
        addRelation({
          family: "count-support",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from: cardEnd(card),
          to,
          objectOracleIds: [card.oracleId],
          conditions: [spec.condition],
          event: spec.event,
        });
      }
    }
  }

  // ---------- 7c. Draw Replacement ----------
  for (const rep of byOp.get("replacement-effect") ?? []) {
    if (!/^If you would draw a card, you may instead\b/i.test(rep.clause.statement)) continue;
    for (const draw of byOp.get("draw") ?? []) {
      addRelation({
        family: "draw-replacement",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(draw.item, `instructions/${draw.clauseIdx}`),
        to: abEnd(rep.item, `instructions/${rep.clauseIdx}`),
        objectOracleIds: [draw.item.fact.oracleId, rep.item.fact.oracleId],
        conditions: [rep.clause.statement],
        event: "would-draw",
      });
    }
  }

  // ---------- 7d. Landfall Supply (excludes self-ETB lands like Temple of Silence / Orzhov Basilica!) ----------
  const landfallTriggers = triggers.filter(({ item, event }) => {
    if (event.kind !== "zone-change" || !/\benters?\b/i.test(event.statement)) return false;
    if (isOpponentOnlyTrigger(item, event) || isSelfEtbTrigger(item, event)) return false;
    const tQueries = item.ability.queries.filter(
      (q) => event.queryKeys.includes(q.queryKey) && isOwnObjectQuery(q),
    );
    return tQueries.some(
      (q) =>
        q.objects?.anyOf.some((b) =>
          b.allOf.some((p) => p.kind === "card-type" && p.value === "Land"),
        ) || /\ba land\b/i.test(`${q.qualifier ?? ""} ${event.statement}`),
    );
  });
  const landRampSupplyOps = [
    ...(byOp.get("additional-land-play") ?? []),
    ...(byOp.get("search") ?? []).filter(
      ({ clause }) =>
        clause.placements?.some((p) => p.to === "battlefield") ||
        /\bland\b.*\bonto the battlefield\b/i.test(clause.statement),
    ),
  ];
  for (const sup of landRampSupplyOps) {
    for (const trig of landfallTriggers) {
      addRelation({
        family: "landfall-supply",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(sup.item, `instructions/${sup.clauseIdx}`),
        to: abEnd(trig.item, `events/${trig.eventIdx}`),
        objectOracleIds: [sup.item.fact.oracleId, trig.item.fact.oracleId],
        conditions: [sup.clause.statement, trig.event.statement],
        event: "land-ramp-supply",
      });
    }
  }

  // ---------- 7e. Counter & Planeswalker Loyalty Synergy (type-matched; excludes proliferate false loops!) ----------
  type CounterProducer = {
    fact: CardFactProfile;
    endpoint: z.infer<typeof endpointSchema>;
    statement: string;
    counterKind: string | null; // null = wildcard (proliferate / double counters)
    isProliferateOrDoubler: boolean;
  };
  const counterProducers: CounterProducer[] = [];
  const cpByKey = new Map<string, CounterProducer>();
  const addCounterProd = (cp: CounterProducer) => {
    const k = `${cp.fact.oracleId}|${cp.endpoint.pointer}|${cp.counterKind ?? "*"}`;
    const prev = cpByKey.get(k);
    if (prev) {
      if (cp.isProliferateOrDoubler) prev.isProliferateOrDoubler = true;
      return;
    }
    cpByKey.set(k, cp);
    counterProducers.push(cp);
  };

  for (const op of byOp.get("put-counter") ?? []) {
    const combined = `${op.clause.statement} ${frontOracleText(op.item.fact)}`;
    const isProlifOrDouble = /\bproliferate\b|\bdouble the number of each kind of counter\b/i.test(
      combined,
    );
    const kind = isProlifOrDouble ? null : extractCounterKind(combined);
    if (kind && NEGATIVE_OR_EXILE_COUNTERS.has(kind)) continue;
    addCounterProd({
      fact: op.item.fact,
      endpoint: abEnd(op.item, `instructions/${op.clauseIdx}`),
      statement: op.clause.statement,
      counterKind: kind,
      isProliferateOrDoubler: isProlifOrDouble,
    });
  }
  for (const fact of effectiveFacts) {
    const textClean = stripReminder(frontOracleText(fact));
    const firstAb = entriesByOracle.get(fact.oracleId)?.[0];
    if (/\bproliferate\b/i.test(textClean)) {
      addCounterProd({
        fact,
        endpoint: firstAb ? abEnd(firstAb, "instructions/0") : cardTextEnd(fact, "oracleText"),
        statement: "Proliferate adds another counter of each kind already on chosen permanents.",
        counterKind: null,
        isProliferateOrDoubler: true,
      });
    }
    if (/\bdouble the number of each kind of counter\b/i.test(textClean)) {
      addCounterProd({
        fact,
        endpoint: firstAb ? abEnd(firstAb, "instructions/0") : cardTextEnd(fact, "oracleText"),
        statement: "Doubles each kind of counter on target permanents.",
        counterKind: null,
        isProliferateOrDoubler: true,
      });
    }
    if (
      /\b(?:each planeswalker you control enters with an additional loyalty counter|put a loyalty counter on (?:another |each )?(?:target )?(?:planeswalker|commander))\b/i.test(
        textClean,
      )
    ) {
      addCounterProd({
        fact,
        endpoint: firstAb ? abEnd(firstAb, "instructions/0") : cardTextEnd(fact, "oracleText"),
        statement: "Adds loyalty counter(s) to planeswalkers.",
        counterKind: "loyalty",
        isProliferateOrDoubler: false,
      });
    }
  }

  // Only genuine "when a counter is placed / when you proliferate / modified" triggers — NEVER "when deals combat damage, proliferate"!
  const counterTriggerPayoffs = triggers.filter(({ event }) =>
    /\bwhenever\b[^.]*(?:\bcounter\b[^.]*\b(?:put|placed)\b|\byou\s+proliferate\b|\bmodified\b)/i.test(
      event.statement,
    ),
  );
  const counterCostPayoffs = entries
    .filter((e) => (e.ability.costs ?? []).some((c) => /counter/i.test(c.kind)))
    .map((e) => ({
      item: e,
      counterKind: extractCounterKind(frontOracleText(e.fact)),
    }))
    .filter((c) => !c.counterKind || !NEGATIVE_OR_EXILE_COUNTERS.has(c.counterKind));

  const counterKindsCompatible = (
    prodKind: string | null,
    consumerKind: string | null,
  ): boolean => {
    if (prodKind === null) return true; // Proliferate / counter doubler works on any positive counter!
    if (consumerKind === null) return true;
    return prodKind === consumerKind;
  };

  for (const prod of counterProducers) {
    for (const trig of counterTriggerPayoffs) {
      const trigKind = extractCounterKind(
        `${trig.event.statement} ${frontOracleText(trig.item.fact)}`,
      );
      if (!counterKindsCompatible(prod.counterKind, trigKind)) continue;
      addRelation({
        family: "counter-synergy",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: prod.endpoint,
        to: abEnd(trig.item, `events/${trig.eventIdx}`),
        objectOracleIds: [prod.fact.oracleId, trig.item.fact.oracleId],
        conditions: [prod.statement, trig.event.statement],
        event: "counter-placed",
      });
    }
    for (const consumer of counterCostPayoffs) {
      if (!counterKindsCompatible(prod.counterKind, consumer.counterKind)) continue;
      // Skip self-only counter producers (e.g. Dethrone: "put a +1/+1 counter on this creature") when matching another card's counter-removal cost!
      const prodTextClean = stripReminder(`${prod.statement} ${frontOracleText(prod.fact)}`);
      const isSelfOnlyCounterProd =
        !prod.isProliferateOrDoubler &&
        prod.fact.oracleId !== consumer.item.fact.oracleId &&
        /\b(?:dethrone|on\s+(?:this\s+(?:creature|permanent|artifact|enchantment)|it|~))\b/i.test(
          prodTextClean,
        ) &&
        !/\b(?:target|another|each|any\s+number\s+of)\s+(?:other\s+)?(?:creature|permanent)/i.test(
          prodTextClean,
        );
      if (isSelfOnlyCounterProd) continue;
      addRelation({
        family: "counter-synergy",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: prod.endpoint,
        to: abEnd(consumer.item, "costs/0"),
        objectOracleIds: [prod.fact.oracleId, consumer.item.fact.oracleId],
        conditions: [
          prod.statement,
          `Compatible ${consumer.counterKind ?? "counter"} resource fuels activation.`,
        ],
        event: "counter-resource",
      });
    }
    // Proliferate / counter doublers / loyalty providers -> Planeswalkers!
    if (prod.isProliferateOrDoubler || prod.counterKind === "loyalty") {
      for (const pw of planeswalkerCards) {
        if (pw.oracleId === prod.fact.oracleId) continue;
        addRelation({
          family: "counter-synergy",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from: prod.endpoint,
          to: cardEnd(pw),
          objectOracleIds: [prod.fact.oracleId, pw.oracleId],
          conditions: [
            prod.statement,
            "Increases planeswalker loyalty toward ultimates/extra activations.",
          ],
          event: "planeswalker-loyalty-support",
        });
      }
    }
  }

  // ---------- 7f. Draw-or-Life Payoffs ----------
  const drawTriggers = triggers.filter(
    ({ item, event }) =>
      !isOpponentOnlyTrigger(item, event) &&
      /\bwhenever (?:you|a player) draws?\b|\bdraw your second card\b/i.test(event.statement),
  );
  for (const draw of byOp.get("draw") ?? []) {
    for (const trig of drawTriggers) {
      addRelation({
        family: "draw-or-life-payoff",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(draw.item, `instructions/${draw.clauseIdx}`),
        to: abEnd(trig.item, `events/${trig.eventIdx}`),
        objectOracleIds: [draw.item.fact.oracleId, trig.item.fact.oracleId],
        conditions: [draw.clause.statement, trig.event.statement],
        event: "draw-payoff",
      });
    }
  }

  const lifePayTriggers = triggers.filter(
    ({ item, event }) =>
      !isOpponentOnlyTrigger(item, event) &&
      /\bwhenever you (?:gain|lose|pay) life\b/i.test(event.statement),
  );
  const lifeSources = [
    ...(byOp.get("gain-life") ?? []),
    ...(byOp.get("lose-life") ?? []),
    ...(byOp.get("pay-life") ?? []),
  ];
  const lifeSourceAffectsController = (src: (typeof lifeSources)[number]): boolean => {
    const stmt = stripReminder(src.clause.statement);
    if (
      /\b(?:each\s+opponent|an\s+opponent|target\s+opponent|defending\s+player|that\s+player|its\s+controller)\s+(?:loses?|gains?|pays?)\b/i.test(
        stmt,
      ) &&
      !/\byou\s+(?:lose|gain|pay)\b|\beach\s+player\b/i.test(stmt)
    ) {
      return false;
    }
    const pQueries = src.item.ability.queries.filter(
      (q) => src.clause.queryKeys.includes(q.queryKey) && q.kind === "players",
    );
    if (
      pQueries.length > 0 &&
      pQueries.every(
        (q) =>
          q.players === "opponent" ||
          q.players === "each-opponent" ||
          q.players === "target-opponent" ||
          q.players === "target-controller",
      )
    ) {
      return false;
    }
    return true;
  };
  const isNegativeControllerTrigger = (item: IndexedAbility): boolean => {
    const insts = item.ability.instructions;
    if (insts.length === 0) return false;
    const hasPositiveReward = insts.some((ins) =>
      [
        "draw",
        "add-mana",
        "create-token",
        "search",
        "gain-life",
        "put-counter",
        "copy-spell",
        "copy-token",
      ].includes(ins.operation),
    );
    if (hasPositiveReward) return false;
    return insts.some(
      (ins) =>
        ins.operation === "lose-game" ||
        /\byou\s+lose\s+the\s+game\b/i.test(ins.statement) ||
        (ins.operation === "discard" && !/\bopponent\b/i.test(ins.statement)) ||
        (ins.operation === "sacrifice" && !/\bopponent\b/i.test(ins.statement)),
    );
  };
  for (const src of lifeSources) {
    if (!lifeSourceAffectsController(src)) continue;
    const srcIsGain = src.clause.operation === "gain-life";
    const srcIsLose = src.clause.operation === "lose-life" || src.clause.operation === "pay-life";
    for (const trig of lifePayTriggers) {
      const trigIsGain = /\bgain\s+life\b/i.test(trig.event.statement);
      const trigIsLose = /\b(?:lose|pay)\s+life\b/i.test(trig.event.statement);
      if (!((srcIsGain && trigIsGain) || (srcIsLose && trigIsLose))) continue;
      if (isNegativeControllerTrigger(trig.item)) {
        addRelation({
          family: "stax-self-conflict",
          polarity: "anti-synergy",
          reliabilityTier: "contested",
          from: abEnd(src.item, `instructions/${src.clauseIdx}`),
          to: abEnd(trig.item, `events/${trig.eventIdx}`),
          objectOracleIds: [src.item.fact.oracleId, trig.item.fact.oracleId],
          conditions: [src.clause.statement, trig.event.statement],
          event: "self-pain-downside-trigger",
        });
      } else {
        addRelation({
          family: "draw-or-life-payoff",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from: abEnd(src.item, `instructions/${src.clauseIdx}`),
          to: abEnd(trig.item, `events/${trig.eventIdx}`),
          objectOracleIds: [src.item.fact.oracleId, trig.item.fact.oracleId],
          conditions: [src.clause.statement, trig.event.statement],
          event: "life-payoff",
        });
      }
    }
  }

  // ---------- 7g. Cost-Reduction Synergy (reducer is the hub `to`, discounted spell is the supported `from`) ----------
  for (const red of basic.capabilityFeatures.costReductions) {
    const redFact = factById.get(red.oracleId);
    if (!redFact) continue;
    for (const targetOracleId of red.matchingOracleIds) {
      const targetFact = factById.get(targetOracleId);
      if (!targetFact) continue;
      addRelation({
        family: "cost-reduction-synergy",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from: cardEnd(targetFact),
        to: {
          oracleId: redFact.oracleId,
          definitionId: null,
          pointer: "/abilities/cost-reduction",
        },
        objectOracleIds: [targetFact.oracleId],
        conditions: [red.statement],
        event: "cost-reduction",
      });
    }
  }

  // ---------- 7h. NEW: Flicker / Self-Bounce -> ETB Payoffs, Planeswalker Reset & Landfall ----------
  for (const fact of effectiveFacts) {
    const textClean = stripReminder(frontOracleText(fact));
    const firstAb = entriesByOracle.get(fact.oracleId)?.[0];
    const from = firstAb ? abEnd(firstAb, "instructions/0") : cardTextEnd(fact, "oracleText");

    // Flicker / Blink own permanents (Felidar Guardian, Oath of Teferi, Semester's End, etc.)
    const flickerMatch =
      /\bexile\s+([^.;]*?you\s+control)[^.;]*\.\s*(?:return|at the beginning of the next end step,\s*return)\b|\bexile\s+([^.;]*?you\s+control)[^.;]*then\s+return\b/i.exec(
        textClean,
      );
    if (flickerMatch) {
      const targetPhrase = flickerMatch[1] ?? flickerMatch[2] ?? "permanent";
      const constraints = extractTextFilterConstraints(targetPhrase);
      // Link to permanents with ETB triggers (self-ETB or broad ETB) and Planeswalkers!
      for (const etb of controllerEtbTriggers) {
        if (etb.item.fact.oracleId === fact.oracleId) continue;
        if (!cardSatisfiesConstraints(etb.item.fact, constraints)) continue;
        addRelation({
          family: "flicker-etb-synergy",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from,
          to: abEnd(etb.item, `events/${etb.eventIdx}`),
          objectOracleIds: [fact.oracleId, etb.item.fact.oracleId],
          conditions: ["Flicker/blink re-triggers permanent ETB ability."],
          event: "flicker-etb-retrigger",
        });
      }
      for (const pw of planeswalkerCards) {
        if (pw.oracleId === fact.oracleId) continue;
        if (!cardSatisfiesConstraints(pw, constraints)) continue;
        addRelation({
          family: "flicker-etb-synergy",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from,
          to: cardEnd(pw),
          objectOracleIds: [fact.oracleId, pw.oracleId],
          conditions: [
            "Flicker/blink resets planeswalker loyalty and enables a second loyalty activation.",
          ],
          event: "flicker-planeswalker-reset",
        });
      }
    }

    // Bounce lands / self-bounce land (Selesnya Sanctuary, Golgari Rot Farm, Orzhov Basilica, Maze's End) -> Landfall triggers
    if (
      hasFrontType(fact, "Land") &&
      /\breturn\s+(?:a\s+land\s+you\s+control|this\s+land)\s+to\s+its\s+owner['’]s\s+hand\b/i.test(
        textClean,
      )
    ) {
      for (const lf of landfallTriggers) {
        if (lf.item.fact.oracleId === fact.oracleId) continue;
        addRelation({
          family: "landfall-supply",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from,
          to: abEnd(lf.item, `events/${lf.eventIdx}`),
          objectOracleIds: [fact.oracleId, lf.item.fact.oracleId],
          conditions: ["Land bounce re-supplies guaranteed land drops for Landfall."],
          event: "bounce-landfall-retrigger",
        });
      }
    }
  }

  // ---------- 7i. NEW: Trigger / Activation / Non-Cast-ETB Multipliers ----------
  for (const fact of effectiveFacts) {
    const textClean = stripReminder(frontOracleText(fact));
    const firstAb = entriesByOracle.get(fact.oracleId)?.[0];
    const from = firstAb ? abEnd(firstAb, "instructions/0") : cardTextEnd(fact, "oracleText");

    // 1. Panharmonicon-class ETB trigger doublers (Elesh Norn MoM, Starfield Vocalist, etc.)
    if (
      /\bif\s+a\s+(?:permanent|creature|artifact|enchantment)\s+entering\b[^.]*\btriggers?\s+an\s+additional\s+time\b/i.test(
        textClean,
      )
    ) {
      for (const etb of controllerEtbTriggers) {
        if (etb.item.fact.oracleId === fact.oracleId) continue;
        addRelation({
          family: "trigger-or-activation-multiplier",
          polarity: "synergy",
          reliabilityTier: "unconditional",
          from,
          to: abEnd(etb.item, `events/${etb.eventIdx}`),
          objectOracleIds: [fact.oracleId, etb.item.fact.oracleId],
          conditions: ["Doubles permanent ETB triggered ability."],
          event: "etb-trigger-doubler",
        });
      }
    }

    // 2. Non-cast & graveyard-entry creature ETB copiers (Preston, the Vanisher; Twilight Diviner) -> Reanimation & Flicker!
    const isNonCastEtbCopier =
      /\bwhenever\b[^.]*\benters\b[^.]*\bif it wasn't cast\b[^.]*\bcreate a token\b/i.test(
        textClean,
      );
    const isGraveyardEtbCopier =
      /\bwhenever\b[^.]*\benters?\b[^.]*\bfrom\s+a\s+graveyard\b[^.]*\bcreate\s+a\s+token\s+that['’]s\s+a\s+copy\b/i.test(
        textClean,
      );
    if (isNonCastEtbCopier || isGraveyardEtbCopier) {
      for (const reanim of gyReturnOps) {
        if (reanim.item.fact.oracleId === fact.oracleId) continue;
        if (!/\b(?:to|onto) the battlefield\b/i.test(reanim.clause.statement)) continue;
        addRelation({
          family: "trigger-or-activation-multiplier",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from: abEnd(reanim.item, `instructions/${reanim.clauseIdx}`),
          to: from,
          objectOracleIds: [reanim.item.fact.oracleId, fact.oracleId],
          conditions: [
            isGraveyardEtbCopier
              ? "Reanimation puts creature from graveyard to battlefield, triggering graveyard-entry copier."
              : "Reanimation puts creature onto battlefield without casting, triggering non-cast ETB copier.",
          ],
          event: "reanimate-noncast-copy",
        });
      }
      if (isNonCastEtbCopier) {
        for (const blinker of effectiveFacts) {
          if (blinker.oracleId === fact.oracleId) continue;
          if (
            /\bexile\s+[^.;]*you\s+control[^.;]*(?:then\s+return|return\s+(?:it|each|that))/i.test(
              stripReminder(frontOracleText(blinker)),
            )
          ) {
            const bAb = entriesByOracle.get(blinker.oracleId)?.[0];
            addRelation({
              family: "trigger-or-activation-multiplier",
              polarity: "synergy",
              reliabilityTier: "conditional",
              from: bAb ? abEnd(bAb, "instructions/0") : cardTextEnd(blinker, "oracleText"),
              to: from,
              objectOracleIds: [blinker.oracleId, fact.oracleId],
              conditions: [
                "Blink returns creature without casting, triggering non-cast ETB copier.",
              ],
              event: "blink-noncast-copy",
            });
          }
        }
      }
    }

    // 3. Extra loyalty activation / loyalty ability copy (Oath of Teferi, The Chain Veil, Repeated Reverberation, Jaya's Phoenix, Leori)
    const loyaltyMultRx =
      /\b(?:activate (?:the )?loyalty abilities of planeswalkers you control twice|activate (?:one of its|a) loyalty abilit(?:y|ies)[^.]*(?:additional time|as though none of its loyalty abilities have been activated)|copy (?:the next |that )?(?:spell or )?loyalty ability|whenever you activate an ability of a planeswalker[^.]*copy that ability)\b/i;
    if (loyaltyMultRx.test(textClean)) {
      const cardAbs = entriesByOracle.get(fact.oracleId) ?? [];
      const matchingAb = cardAbs.find((ab) => {
        const abText = [
          ...(ab.ability.events ?? []).map((e) => e.statement),
          ...ab.ability.instructions.map((ins) => ins.statement),
        ].join(" ");
        return loyaltyMultRx.test(stripReminder(abText));
      });
      const multFrom = matchingAb ? abEnd(matchingAb, "instructions/0") : from;
      const isStaticUnconditional =
        matchingAb?.ability.kind === "static" ||
        /\byou may activate the loyalty abilities of planeswalkers you control twice each turn\b/i.test(
          textClean,
        );
      for (const pw of planeswalkerCards) {
        if (pw.oracleId === fact.oracleId) continue;
        addRelation({
          family: "trigger-or-activation-multiplier",
          polarity: "synergy",
          reliabilityTier: isStaticUnconditional ? "unconditional" : "conditional",
          from: multFrom,
          to: cardEnd(pw),
          objectOracleIds: [fact.oracleId, pw.oracleId],
          conditions: ["Multiplies or copies planeswalker loyalty ability activations."],
          event: "loyalty-activation-multiplier",
        });
      }
    }
  }

  // ---------- 7j. NEW: Opponent-Action Active Enablers (Forced Draw -> Punisher/Narset; Forced Search -> Opposition Agent) ----------
  const forcedOppDrawSources = effectiveFacts.filter((f) => {
    const t = stripReminder(frontOracleText(f));
    return /\b(?:each player draws|you and target opponent each draw|two target players each draw|target opponent may draw)\b/i.test(
      t,
    );
  });
  const oppDrawPunishers = effectiveFacts.filter((f) => {
    const t = stripReminder(frontOracleText(f));
    return /\bwhenever an opponent draws\b|\beach opponent can't draw more than one card each turn\b/i.test(
      t,
    );
  });
  for (const src of forcedOppDrawSources) {
    const srcAb = entriesByOracle.get(src.oracleId)?.[0];
    const from = srcAb ? abEnd(srcAb, "instructions/0") : cardTextEnd(src, "oracleText");
    for (const pay of oppDrawPunishers) {
      if (src.oracleId === pay.oracleId) continue;
      const payAb = entriesByOracle.get(pay.oracleId)?.[0];
      addRelation({
        family: "opponent-action-enabler",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from,
        to: payAb ? abEnd(payAb, "events/0") : cardTextEnd(pay, "oracleText"),
        objectOracleIds: [src.oracleId, pay.oracleId],
        conditions: [
          "Controller-initiated opponent draw triggers opponent-draw payoff or becomes asymmetric under draw lock.",
        ],
        event: "forced-opponent-draw-payoff",
      });
    }
  }

  const oppSearchSources = effectiveFacts.filter((f) => {
    const t = stripReminder(frontOracleText(f));
    return /\b(?:each of them searches their library|its controller may search their library|target opponent gains control of this artifact)\b/i.test(
      t,
    );
  });
  const oppSearchPunishers = effectiveFacts.filter((f) => {
    const t = stripReminder(frontOracleText(f));
    return /\bcontrol your opponents while they're searching their libraries\b|\bwhenever one or more lands enter under an opponent's control without being played\b/i.test(
      t,
    );
  });
  for (const src of oppSearchSources) {
    const srcAb = entriesByOracle.get(src.oracleId)?.[0];
    const from = srcAb ? abEnd(srcAb, "instructions/0") : cardTextEnd(src, "oracleText");
    for (const pay of oppSearchPunishers) {
      if (src.oracleId === pay.oracleId) continue;
      const payAb = entriesByOracle.get(pay.oracleId)?.[0];
      addRelation({
        family: "opponent-action-enabler",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from,
        to: payAb ? abEnd(payAb, "instructions/0") : cardTextEnd(pay, "oracleText"),
        objectOracleIds: [src.oracleId, pay.oracleId],
        conditions: [
          "Opponent library search enables search-hijack or non-play landfall punishment.",
        ],
        event: "opponent-search-punisher",
      });
    }
  }

  // ---------- 7k. NEW: Flash-Window & Top-of-Library Synergy ----------
  const flashGrantSources = effectiveFacts.filter((f) =>
    /\byou may cast (?:noncreature )?spells (?:this turn )?as though they had flash\b/i.test(
      stripReminder(frontOracleText(f)),
    ),
  );
  const endStepBurstPayoffs = effectiveFacts.filter((f) => {
    const t = stripReminder(frontOracleText(f));
    return /\bput that card into your hand at the beginning of your next end step\b|\bat the beginning of that turn's end step, you lose the game\b/i.test(
      t,
    );
  });
  for (const fl of flashGrantSources) {
    const flAb = entriesByOracle.get(fl.oracleId)?.[0];
    const from = flAb ? abEnd(flAb, "instructions/0") : cardTextEnd(fl, "oracleText");
    for (const burst of endStepBurstPayoffs) {
      if (fl.oracleId === burst.oracleId) continue;
      const bAb = entriesByOracle.get(burst.oracleId)?.[0];
      addRelation({
        family: "flash-or-topdeck-synergy",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from,
        to: bAb ? abEnd(bAb, "instructions/0") : cardTextEnd(burst, "oracleText"),
        objectOracleIds: [fl.oracleId, burst.oracleId],
        conditions: [
          "Flash window lets you win at instant speed during end step before discard/loss trigger.",
        ],
        event: "flash-endstep-window",
      });
    }
  }

  const topDeckTutors = effectiveFacts.filter((f) =>
    /\bsearch your library for [^.]*put (?:that card|it) on top\b/i.test(
      stripReminder(frontOracleText(f)),
    ),
  );
  const instantDrawEngines = effectiveFacts.filter((f) => {
    if (hasFrontType(f, "Land")) return false;
    // Check each line/sentence independently so separate abilities (e.g. Vexing Bauble's cast-counter + sac-to-draw)
    // NEVER cross-match `whenever a player ... draw a card`.
    const lines = frontOracleText(f)
      .split(/\r?\n/)
      .map((line) => stripReminder(line))
      .filter(Boolean);
    return lines.some((t) => {
      if (
        /\bwhenever\s+an\s+opponent\b/i.test(t) &&
        !/\bwhenever\s+you\b|\bpostcombat\s+main\s+phase\b/i.test(t)
      )
        return false;
      return /\b(?:whenever (?:you|a player) [^.\n]*\bdraw a card|postcombat main phases[^.\n]*draw x cards|reveal the top card of your library and put that card into your hand)\b/i.test(
        t,
      );
    });
  });
  for (const tut of topDeckTutors) {
    const tAb = entriesByOracle.get(tut.oracleId)?.[0];
    const from = tAb ? abEnd(tAb, "instructions/0") : cardTextEnd(tut, "oracleText");
    for (const eng of instantDrawEngines) {
      if (tut.oracleId === eng.oracleId) continue;
      const eAb = entriesByOracle.get(eng.oracleId)?.[0];
      addRelation({
        family: "flash-or-topdeck-synergy",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from,
        to: eAb ? abEnd(eAb, "instructions/0") : cardTextEnd(eng, "oracleText"),
        objectOracleIds: [tut.oracleId, eng.oracleId],
        conditions: [
          "Top-of-library tutor pairs with immediate draw engine to access the tutored card same turn.",
        ],
        event: "topdeck-tutor-to-draw",
      });
    }
  }

  const playFromTopEngines = effectiveFacts.filter((f) =>
    /\bplay lands from the top of your library\b|\bcast spells from the top of your library\b/i.test(
      stripReminder(frontOracleText(f)),
    ),
  );
  const topManipulators = effectiveFacts.filter((f) => {
    const t = stripReminder(frontOracleText(f));
    return /\bscry\s+\d+\b|\bsurveil\s+\d+\b|\bif you would draw a card, you may instead choose land or nonland\b/i.test(
      t,
    );
  });
  for (const man of topManipulators) {
    const mAb = entriesByOracle.get(man.oracleId)?.[0];
    const from = mAb ? abEnd(mAb, "instructions/0") : cardTextEnd(man, "oracleText");
    for (const pft of playFromTopEngines) {
      if (man.oracleId === pft.oracleId) continue;
      const pAb = entriesByOracle.get(pft.oracleId)?.[0];
      addRelation({
        family: "flash-or-topdeck-synergy",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from,
        to: pAb ? abEnd(pAb, "instructions/0") : cardTextEnd(pft, "oracleText"),
        objectOracleIds: [man.oracleId, pft.oracleId],
        conditions: ["Top-deck filtering clears unwanted top cards for play-from-top engine."],
        event: "topdeck-filter-synergy",
      });
    }
  }

  // ---------- 7l. Scry / Surveil Trigger Payoffs (Elminster, Denzilore Fatehold, Planetarium of Wan Shi Tong, etc.) ----------
  const scryTriggers = effectiveFacts.filter((f) =>
    /\bwhenever\s+you\s+scry\b/i.test(stripReminder(fullOracleText(f))),
  );
  const surveilTriggers = effectiveFacts.filter((f) =>
    /\bwhenever\s+you\s+(?:scry\s+or\s+)?surveil\b/i.test(stripReminder(fullOracleText(f))),
  );
  const scryEnablers = effectiveFacts.filter((f) =>
    /\bscry\s+\d+\b/i.test(stripReminder(fullOracleText(f))),
  );
  const surveilEnablers = effectiveFacts.filter((f) =>
    /\bsurveil\s+\d+\b/i.test(stripReminder(fullOracleText(f))),
  );
  for (const pay of scryTriggers) {
    const pAb = entriesByOracle.get(pay.oracleId)?.[0];
    const to = pAb ? abEnd(pAb, "events/0") : cardTextEnd(pay, "oracleText");
    for (const en of scryEnablers) {
      if (en.oracleId === pay.oracleId) continue;
      const eAb = entriesByOracle.get(en.oracleId)?.[0];
      addRelation({
        family: "flash-or-topdeck-synergy",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from: eAb ? abEnd(eAb, "instructions/0") : cardTextEnd(en, "oracleText"),
        to,
        objectOracleIds: [en.oracleId, pay.oracleId],
        conditions: ["Scry enabler directly triggers scry payoff engine."],
        event: "scry-trigger-synergy",
      });
    }
  }
  for (const pay of surveilTriggers) {
    const pAb = entriesByOracle.get(pay.oracleId)?.[0];
    const to = pAb ? abEnd(pAb, "events/0") : cardTextEnd(pay, "oracleText");
    for (const en of surveilEnablers) {
      if (en.oracleId === pay.oracleId) continue;
      const eAb = entriesByOracle.get(en.oracleId)?.[0];
      addRelation({
        family: "flash-or-topdeck-synergy",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from: eAb ? abEnd(eAb, "instructions/0") : cardTextEnd(en, "oracleText"),
        to,
        objectOracleIds: [en.oracleId, pay.oracleId],
        conditions: ["Surveil enabler directly triggers surveil payoff engine."],
        event: "surveil-trigger-synergy",
      });
    }
  }

  // ---------- 7m. High-MV Topdeck Payoffs (Elminster -3, Yuriko, Jace Mirror Mage) + Hand-to-Top Stackers + High-MV Spells ----------
  const topdeckMvPayoffs = effectiveFacts.filter((f) => {
    const t = stripReminder(fullOracleText(f));
    return (
      /\b(?:exile|reveal)\s+the\s+top\s+card\s+of\s+your\s+library\b/i.test(t) &&
      /\bmana\s+value\b/i.test(t)
    );
  });
  if (topdeckMvPayoffs.length > 0) {
    const handToTopStackers = effectiveFacts.filter((f) => {
      const t = stripReminder(fullOracleText(f));
      return (
        /\bput\s+[^.\n]*on\s+top\s+of\s+your\s+library\b/i.test(t) ||
        /\bscry\s+(?:[2-9]|\d{2,})\b/i.test(t)
      );
    });
    const highMvFodder = effectiveFacts.filter((f) => !hasFrontType(f, "Land") && f.manaValue >= 7);
    for (const pay of topdeckMvPayoffs) {
      const pAb = entriesByOracle.get(pay.oracleId)?.[0];
      const to = pAb ? abEnd(pAb, "instructions/0") : cardTextEnd(pay, "oracleText");
      for (const stacker of handToTopStackers) {
        if (stacker.oracleId === pay.oracleId) continue;
        const sAb = entriesByOracle.get(stacker.oracleId)?.[0];
        addRelation({
          family: "flash-or-topdeck-synergy",
          polarity: "synergy",
          reliabilityTier: "unconditional",
          from: sAb ? abEnd(sAb, "instructions/0") : cardTextEnd(stacker, "oracleText"),
          to,
          objectOracleIds: [stacker.oracleId, pay.oracleId],
          conditions: [
            "Topdeck manipulation places high-mana-value cards on top for topdeck-MV payoff.",
          ],
          event: "topdeck-mv-setup",
        });
      }
      for (const big of highMvFodder) {
        if (big.oracleId === pay.oracleId) continue;
        addRelation({
          family: "flash-or-topdeck-synergy",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from: cardEnd(big),
          to,
          objectOracleIds: [big.oracleId, pay.oracleId],
          conditions: [`High mana value (MV ${big.manaValue}) maximizes topdeck-MV payoff output.`],
          event: "high-mv-topdeck-payoff",
        });
      }
    }
  }

  // ---------- 7n. Tap-Pinger + Deathtouch + Non-Mana Creature Tap Untappers + Experience Counters ----------
  const tapPingers = effectiveFacts.filter((f) => {
    const t = stripReminder(frontOracleText(f));
    return (
      hasFrontType(f, "Creature") &&
      /\{T\}[^:\n]*:\s*[^.\n]*deals?\s+\d+\s+damage\s+to\s+target\s+(?:creature|any\s+target)/i.test(
        t,
      )
    );
  });
  if (tapPingers.length > 0) {
    const deathtouchGranters = effectiveFacts.filter((f) => {
      const t = stripReminder(frontOracleText(f));
      return /\b(?:equipped\s+creature|enchanted\s+creature|commanders?\s+you\s+control|creatures?\s+you\s+control|assassins?[^.\n]*you\s+control|target\s+creature)\b[^.\n]*\b(?:has|have|gains?)\b[^.\n]*\bdeathtouch\b|\bdeathtouch\s+counter\b/i.test(
        t,
      );
    });
    const creatureUntappers = effectiveFacts.filter((f) => {
      const t = stripReminder(fullOracleText(f));
      return (
        /\buntap\s+(?:all\s+|each\s+|a\s+|equipped\s+|this\s+)?creatures?(?:\s+you\s+control)?\b/i.test(
          t,
        ) &&
        /\beach\s+(?:other\s+player['’]s|opponent['’]s)\s+(?:untap\s+step|upkeep)|each\s+combat|whenever\s+a\s+creature\s+dies,\s*untap\b/i.test(
          t,
        )
      );
    });
    for (const pinger of tapPingers) {
      const pAb = entriesByOracle.get(pinger.oracleId)?.[0];
      const to = pAb ? abEnd(pAb, "instructions/0") : cardTextEnd(pinger, "oracleText");
      for (const dt of deathtouchGranters) {
        if (dt.oracleId === pinger.oracleId) continue;
        const dAb = entriesByOracle.get(dt.oracleId)?.[0];
        addRelation({
          family: "trigger-or-activation-multiplier",
          polarity: "synergy",
          reliabilityTier: "unconditional",
          from: dAb ? abEnd(dAb, "instructions/0") : cardTextEnd(dt, "oracleText"),
          to,
          objectOracleIds: [dt.oracleId, pinger.oracleId],
          conditions: ["Deathtouch turns repeatable tap-ping damage into lethal creature removal."],
          event: "deathtouch-pinger-synergy",
        });
      }
      for (const unt of creatureUntappers) {
        if (unt.oracleId === pinger.oracleId) continue;
        const uAb = entriesByOracle.get(unt.oracleId)?.[0];
        addRelation({
          family: "trigger-or-activation-multiplier",
          polarity: "synergy",
          reliabilityTier: "unconditional",
          from: uAb ? abEnd(uAb, "instructions/0") : cardTextEnd(unt, "oracleText"),
          to,
          objectOracleIds: [unt.oracleId, pinger.oracleId],
          conditions: [
            "Repeatable creature untap multiplies tap-ability activations across turns.",
          ],
          event: "untap-activated-ability",
        });
      }
    }
  }
  const expProducers = effectiveFacts.filter((f) =>
    /\byou\s+get\s+(?:an?|one|\d+)\s+experience\s+counters?\b/i.test(
      stripReminder(fullOracleText(f)),
    ),
  );
  const expPayoffs = effectiveFacts.filter((f) =>
    /\bfor\s+each\s+experience\s+counter\s+you\s+have\b/i.test(stripReminder(fullOracleText(f))),
  );
  for (const prod of expProducers) {
    const pAb = entriesByOracle.get(prod.oracleId)?.[0];
    const from = pAb ? abEnd(pAb, "instructions/0") : cardTextEnd(prod, "oracleText");
    for (const pay of expPayoffs) {
      if (prod.oracleId === pay.oracleId) continue;
      const yAb = entriesByOracle.get(pay.oracleId)?.[0];
      addRelation({
        family: "counter-synergy",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from,
        to: yAb ? abEnd(yAb, "instructions/0") : cardTextEnd(pay, "oracleText"),
        objectOracleIds: [prod.oracleId, pay.oracleId],
        conditions: ["Shared player experience counters scale payoff across cards."],
        event: "experience-counter-synergy",
      });
    }
  }

  // ---------- 7o. Dungeon / Venture / Initiative + Non-Token Clones ("enter as a copy") -> ETB Creatures ----------
  const dungeonAdvancers = effectiveFacts.filter((f) =>
    /\b(?:venture\s+into\s+the\s+dungeon|take\s+the\s+initiative)\b/i.test(
      stripReminder(fullOracleText(f)),
    ),
  );
  const dungeonPayoffs = effectiveFacts.filter((f) =>
    /\b(?:whenever\s+you\s+complete\s+a\s+dungeon|if\s+you['’]ve\s+completed\s+a\s+dungeon|as\s+long\s+as\s+you['’]ve\s+completed\s+a\s+dungeon)\b/i.test(
      stripReminder(fullOracleText(f)),
    ),
  );
  for (const adv of dungeonAdvancers) {
    const aAb = entriesByOracle.get(adv.oracleId)?.[0];
    const from = aAb ? abEnd(aAb, "instructions/0") : cardTextEnd(adv, "oracleText");
    for (const pay of dungeonPayoffs) {
      if (adv.oracleId === pay.oracleId) continue;
      const pAb = entriesByOracle.get(pay.oracleId)?.[0];
      addRelation({
        family: "trigger-or-activation-multiplier",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from,
        to: pAb ? abEnd(pAb, "instructions/0") : cardTextEnd(pay, "oracleText"),
        objectOracleIds: [adv.oracleId, pay.oracleId],
        conditions: ["Venture / Initiative rooms advance dungeon completion for dungeon payoff."],
        event: "dungeon-completion-synergy",
      });
    }
  }
  const cloneCreatures = effectiveFacts.filter((f) => {
    const t = stripReminder(frontOracleText(f));
    return (
      hasFrontType(f, "Creature") &&
      /\benter(?:s)?\s+(?:the\s+battlefield\s+)?as\s+a\s+copy\s+of\b/i.test(t)
    );
  });
  if (cloneCreatures.length > 0) {
    const highValueEtbCreatures = new Set<string>();
    for (const etb of controllerEtbTriggers) {
      if (hasFrontType(etb.item.fact, "Creature") && !hasFrontType(etb.item.fact, "Land")) {
        highValueEtbCreatures.add(etb.item.fact.oracleId);
      }
    }
    for (const clone of cloneCreatures) {
      const cAb = entriesByOracle.get(clone.oracleId)?.[0];
      const from = cAb ? abEnd(cAb, "instructions/0") : cardTextEnd(clone, "oracleText");
      for (const etb of controllerEtbTriggers) {
        if (!highValueEtbCreatures.has(etb.item.fact.oracleId)) continue;
        if (etb.item.fact.oracleId === clone.oracleId) continue;
        if (castHistoryGuardedDefs.has(etb.item.definitionId)) continue;
        // Skip Legendary self-ETB creatures unless clone bypasses legend rule ("except its name is...").
        const isLeg = etb.item.fact.faces[0]?.supertypes.includes("Legendary") ?? false;
        const bypassesLegend =
          /\bexcept\s+(?:its|his|her)\s+name\s+is\b|\bisn['’]t\s+legendary\b/i.test(
            stripReminder(frontOracleText(clone)),
          );
        if (isLeg && !bypassesLegend && !etb.isSelf) continue;
        addRelation({
          family: "copy-enter",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from,
          to: abEnd(etb.item, `events/${etb.eventIdx}`),
          objectOracleIds: [etb.item.fact.oracleId],
          conditions: [
            "Clone entering as a copy of ETB creature duplicates its enter-the-battlefield trigger.",
          ],
          event: "clone-copy-etb",
        });
      }
    }
  }

  // ---------- 7p. Token & Flying Anthems / Protection / Token-Count Payoffs ----------
  const tokenAnthemOrPayoffs = effectiveFacts.filter((f) => {
    const t = stripReminder(fullOracleText(f));
    return (
      !hasFrontType(f, "Instant") &&
      !hasFrontType(f, "Sorcery") &&
      (/\b(?:creature\s+)?tokens?\s+you\s+control\s+(?:get\s+\+|have\s+)/i.test(t) ||
        /\bfor\s+each\s+token\s+you\s+control\b/i.test(t) ||
        /\bcreatures?\s+you\s+control\s+with\s+flying\s+(?:get\s+\+|have\s+indestructible)/i.test(
          t,
        ) ||
        /\btap\s+(?:four|three|\d+)\s+untapped\s+creatures\s+you\s+control\s+with\s+flying\b/i.test(
          t,
        ))
    );
  });
  for (const pay of tokenAnthemOrPayoffs) {
    const payText = stripReminder(fullOracleText(pay));
    const requiresFlying = /\bwith\s+flying\b/i.test(payText);
    const pAb = entriesByOracle.get(pay.oracleId)?.[0];
    const to = pAb ? abEnd(pAb, "instructions/0") : cardTextEnd(pay, "oracleText");
    for (const tok of tokenCreators) {
      if (tok.item.fact.oracleId === pay.oracleId) continue;
      if (!/\bcreature\s+token/i.test(tok.clause.statement)) continue;
      if (
        requiresFlying &&
        !/\bflying\b/i.test(`${tok.clause.statement} ${fullOracleText(tok.item.fact)}`)
      )
        continue;
      addRelation({
        family: "token-to-payoff",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from: abEnd(tok.item, `instructions/${tok.clauseIdx}`),
        to,
        objectOracleIds: [tok.item.fact.oracleId, pay.oracleId],
        conditions: [
          requiresFlying
            ? "Flying creature tokens scale flying anthem/payoff."
            : "Creature tokens scale token anthem/payoff.",
        ],
        event: "token-anthem-payoff",
      });
    }
    if (requiresFlying) {
      for (const flier of effectiveFacts) {
        if (flier.oracleId === pay.oracleId || !hasFrontType(flier, "Creature")) continue;
        if (!flier.keywords.some((k) => k.toLowerCase() === "flying")) continue;
        addRelation({
          family: "count-support",
          polarity: "synergy",
          reliabilityTier: "unconditional",
          from: cardEnd(flier),
          to,
          objectOracleIds: [flier.oracleId, pay.oracleId],
          conditions: ["Flying creature scales flying anthem/protection payoff."],
          event: "flying-payoff",
        });
      }
    }
  }

  // ---------- 8. Anti-Synergy Families (Precision-Hardened) ----------
  // 8a. Bulk graveyard shuffle/wipe vs own graveyard consumers, PLUS graveyard-exile-own-cards vs graveyard-count/same-name-in-GY engines
  for (const fact of effectiveFacts) {
    const textClean = stripReminder(frontOracleText(fact));
    const firstAb = entriesByOracle.get(fact.oracleId)?.[0];
    const from = firstAb ? abEnd(firstAb, "instructions/0") : cardTextEnd(fact, "oracleText");
    if (
      /\bshuffle (?:your|all cards from your) graveyard into your library\b|\bexile all cards from your graveyard\b/i.test(
        textClean,
      )
    ) {
      for (const consumer of gyConsumers) {
        if (consumer.fact.oracleId === fact.oracleId) continue;
        addRelation({
          family: "shared-graveyard-card",
          polarity: "anti-synergy",
          reliabilityTier: "contested",
          from,
          to: consumer.endpoint,
          objectOracleIds: [fact.oracleId, consumer.fact.oracleId],
          conditions: [
            "Bulk graveyard shuffle/exile empties your graveyard needed by recursion/graveyard payoffs.",
          ],
          event: "competing-graveyard-access",
        });
      }
    }
    // Own-graveyard exile consumers (Escape / Mizzix's Mastery / Arcane Bombardment / Spellweaver Helix) vs
    // engines requiring cards to REMAIN in your graveyard (Locket of Yesterdays / Pyromancer Ascension / Harness the Storm).
    const exilesOwnGy =
      /\b(?:escape\s*[—–-]|has\s+escape|exile\s+(?:target|two|each|all|an?\s+instant|an?\s+sorcery|three|\d+)\s+[^.;\n]*\bfrom\s+(?:your|a\s+single)\s+graveyard)\b/i.test(
        textClean,
      );
    if (exilesOwnGy) {
      for (const gyKeeper of effectiveFacts) {
        if (gyKeeper.oracleId === fact.oracleId) continue;
        const keeperText = stripReminder(frontOracleText(gyKeeper));
        if (
          !/\bsame\s+name\s+as\s+(?:that|a)\s+spell\s+in\s+your\s+graveyard\b|\bfor\s+each\s+card\s+with\s+the\s+same\s+name\s+as\s+that\s+spell\s+in\s+your\s+graveyard\b|\bcast\s+target\s+card\s+with\s+the\s+same\s+name\s+from\s+your\s+graveyard\b/i.test(
            keeperText,
          )
        ) {
          continue;
        }
        const kAb = entriesByOracle.get(gyKeeper.oracleId)?.[0];
        addRelation({
          family: "shared-graveyard-card",
          polarity: "anti-synergy",
          reliabilityTier: "contested",
          from,
          to: kAb ? abEnd(kAb, "instructions/0") : cardTextEnd(gyKeeper, "oracleText"),
          objectOracleIds: [fact.oracleId, gyKeeper.oracleId],
          conditions: [
            "Exiling cards from your graveyard reduces or turns off engines that require matching cards to remain in your graveyard.",
          ],
          event: "graveyard-exile-vs-graveyard-count",
        });
      }
    }
  }

  // 8b. Stax / symmetric hate self-conflicts (static global locks + symmetric zero-mana cast counters + draw-step skips!)
  for (const item of entries) {
    const lineText = stripReminder(frontOracleText(item.fact));
    const fullItemText = stripReminder(fullOracleText(item.fact));

    // Symmetric zero-mana-spent / colorless-cast counter lock (Vexing Bauble, Void Mirror)
    const isSymmetricFreeCastCounter =
      item.ability.kind === "triggered" &&
      item.ability.instructions.some((c) => c.operation === "counter") &&
      !/\b(?:an|each)\s+opponent\s+casts\b/i.test(lineText) &&
      /\bif\s+no\s+(?:colored\s+)?mana\s+was\s+spent\s+to\s+cast\s+it,\s*counter\s+that\s+spell\b/i.test(
        lineText,
      );
    if (isSymmetricFreeCastCounter) {
      for (const victim of spellCards) {
        if (victim.oracleId === item.fact.oracleId) continue;
        const vFull = stripReminder(fullOracleText(victim));
        const vCost = victim.faces[0]?.manaCost ?? "";
        const isZeroMv = victim.manaValue === 0;
        const isPhyrexianFree = /^(\{[WUBRGC]\/P\})+$/i.test(vCost.trim());
        const isSelfFreeAlt =
          /\byou\s+may\s+cast\s+this\s+spell\s+without\s+paying\s+its\s+mana\s+cost\b|\brather\s+than\s+pay(?:ing)?\s+this\s+spell['’]s\s+mana\s+cost\b/i.test(
            vFull,
          );
        const castsFreeSpells =
          /\b(?:cast|play)\s+(?:them|it|that\s+card|the\s+exiled\s+cards?|those\s+cards?|up\s+to\s+two[^.\n]*)\s+without\s+paying\s+(?:their|its)\s+mana\s+costs?\b|\bplot\s+\{/i.test(
            vFull,
          );
        if (!isZeroMv && !isPhyrexianFree && !isSelfFreeAlt && !castsFreeSpells) continue;
        addRelation({
          family: "stax-self-conflict",
          polarity: "anti-synergy",
          reliabilityTier: "contested",
          from: abEnd(item, "instructions/0"),
          to: cardEnd(victim),
          objectOracleIds: [item.fact.oracleId, victim.oracleId],
          conditions: [
            "Symmetric zero-mana cast counter lock counters your own 0-MV, free alternative-cost, or free-cast spells unless removed/sacrificed first.",
          ],
          event: "free-cast-lock-conflict",
        });
      }
    }

    // Draw-step skip (e.g., Wild Wasteland: "Skip your draw step.") vs top-of-library placement (Mystic Sanctuary, top-deck tutors)
    const skipsDrawStep =
      item.ability.kind === "static" && /\bskip\s+your\s+draw\s+step\b/i.test(fullItemText);
    if (skipsDrawStep) {
      for (const topPlacer of effectiveFacts) {
        if (topPlacer.oracleId === item.fact.oracleId) continue;
        const tpText = stripReminder(frontOracleText(topPlacer));
        if (
          !/\bput\s+(?:that\s+card|target\s+[^.\n]+|it)\s+on\s+top\s+of\s+your\s+library\b/i.test(
            tpText,
          )
        )
          continue;
        const tpAb = entriesByOracle.get(topPlacer.oracleId)?.[0];
        addRelation({
          family: "stax-self-conflict",
          polarity: "anti-synergy",
          reliabilityTier: "contested",
          from: abEnd(item, "instructions/0"),
          to: tpAb ? abEnd(tpAb, "instructions/0") : cardTextEnd(topPlacer, "oracleText"),
          objectOracleIds: [item.fact.oracleId, topPlacer.oracleId],
          conditions: [
            "Skipping your draw step prevents naturally drawing cards placed on top of your library.",
          ],
          event: "draw-step-skip-vs-topdeck",
        });
      }
    }

    const hasGlobalGyExileLock =
      item.ability.kind === "static" &&
      (item.ability.instructions.some(
        (c) =>
          c.operation === "replacement-effect" &&
          /\bif a card(?:\s+or\s+token)?\s+would be put into a graveyard\b.*\bexile it instead\b/i.test(
            c.statement,
          ) &&
          !/\ban opponent['’]s graveyard\b/i.test(c.statement),
      ) ||
        (/\bif a card(?:\s+or\s+token)?\s+would be put into a graveyard from anywhere,\s*exile it instead\b/i.test(
          lineText,
        ) &&
          !/\ban opponent['’]s graveyard\b/i.test(lineText)));
    if (hasGlobalGyExileLock) {
      for (const gyConsumer of gyConsumers) {
        if (gyConsumer.fact.oracleId === item.fact.oracleId) continue;
        addRelation({
          family: "stax-self-conflict",
          polarity: "anti-synergy",
          reliabilityTier: "contested",
          from: abEnd(item, "instructions/0"),
          to: gyConsumer.endpoint,
          objectOracleIds: [item.fact.oracleId, gyConsumer.fact.oracleId],
          conditions: [
            "Static global graveyard replacement exile disables own graveyard recursion.",
          ],
          event: "graveyard-hate-conflict",
        });
      }
    }

    const locksArtifacts =
      item.ability.kind === "static" &&
      !/\bopponents control\b/i.test(lineText) &&
      (item.ability.instructions.some(
        (c) =>
          /activation-restriction|cant-activate/i.test(c.operation) &&
          /\bartifacts?\b/i.test(c.statement) &&
          !/\bopponents?\b/i.test(c.statement),
      ) ||
        /activated abilities of artifacts can't be activated/i.test(lineText));
    if (locksArtifacts) {
      for (const act of entries.filter(
        (e) => e.ability.kind === "activated" && hasFrontType(e.fact, "Artifact"),
      )) {
        addRelation({
          family: "stax-self-conflict",
          polarity: "anti-synergy",
          reliabilityTier: "contested",
          from: abEnd(item, "instructions/0"),
          to: abEnd(act, "costs/0"),
          objectOracleIds: [item.fact.oracleId, act.fact.oracleId],
          conditions: ["Artifact activation lock disables own artifact abilities."],
          event: "artifact-lock-conflict",
        });
      }
    }

    const locksCreatures =
      item.ability.kind === "static" &&
      !/\bopponents control\b/i.test(lineText) &&
      (item.ability.instructions.some(
        (c) =>
          /activation-restriction|cant-activate/i.test(c.operation) &&
          /\bcreatures?\b/i.test(c.statement) &&
          !/\bopponents?\b/i.test(c.statement),
      ) ||
        /activated abilities of creatures can't be activated/i.test(lineText));
    if (locksCreatures) {
      for (const act of entries.filter((e) => {
        if (e.ability.kind !== "activated" || !hasFrontType(e.fact, "Creature")) return false;
        // CR 113.6: "Activated abilities of creatures can't be activated" (Cursed Totem, Linvala) ONLY affects
        // creature permanents on the battlefield — NEVER hand-only abilities (Cycling, Channel, Radiant Solar discard).
        const scopeZones = (
          e.ability as { functionScope?: { kind?: string; zones?: readonly string[] } }
        ).functionScope?.zones;
        if (scopeZones && scopeZones.length > 0 && !scopeZones.includes("battlefield"))
          return false;
        const hasDiscardSelfCost = (e.ability.costs ?? []).some((c) => c.kind === "discard");
        if (hasDiscardSelfCost && /\bdiscard\s+(?:this\s+card|~)\b/i.test(frontOracleText(e.fact)))
          return false;
        return true;
      })) {
        addRelation({
          family: "stax-self-conflict",
          polarity: "anti-synergy",
          reliabilityTier: "contested",
          from: abEnd(item, "instructions/0"),
          to: abEnd(act, "costs/0"),
          objectOracleIds: [item.fact.oracleId, act.fact.oracleId],
          conditions: ["Creature activation lock disables own creature abilities."],
          event: "creature-lock-conflict",
        });
      }
    }

    const hasSymmetricSpellCap =
      item.ability.kind === "static" &&
      !/\b(?:each|your)\s+opponents?\s+can't\b/i.test(lineText) &&
      (item.ability.instructions.some(
        (c) =>
          (c.operation === "cast-permission" || c.operation === "cast-restriction") &&
          /each player.*can't cast more than one|only cast .* one .* spell/i.test(c.statement),
      ) ||
        /each player (?:who has cast a nonartifact spell this turn )?can't cast (?:more than one(?:\s+non-[a-z-]+)?\s+spell|additional)/i.test(
          lineText,
        ));
    if (hasSymmetricSpellCap) {
      for (const trig of triggers.filter(
        (t) =>
          t.event.kind === "spell-cast" &&
          !isOpponentOnlyTrigger(t.item, t.event) &&
          !isOneShotSelfCastTrigger(t.item, t.event) &&
          // Exclude negative cast-counter stax locks (Vexing Bauble, Void Mirror) — those stack WITH Rule of Law, never conflict!
          !t.item.ability.instructions.some((ins) => ins.operation === "counter") &&
          !triggerOnlyBenefitsOtherPlayers(t.item),
      )) {
        addRelation({
          family: "stax-self-conflict",
          polarity: "anti-synergy",
          reliabilityTier: "contested",
          from: abEnd(item, "instructions/0"),
          to: abEnd(trig.item, `events/${trig.eventIdx}`),
          objectOracleIds: [item.fact.oracleId, trig.item.fact.oracleId],
          conditions: [
            "Symmetric one-spell-per-turn cap limits own multi-spell cast-trigger velocity.",
          ],
          event: "spell-cap-conflict",
        });
      }
    }

    // Symmetric one-card-draw-per-turn cap (e.g., Spirit of the Labyrinth: "Each player can't draw more than one card each turn.")
    // conflicts with the controller's own draw engines (triggered/activated draw) and multi-card draw spells.
    const hasSymmetricDrawCap =
      item.ability.kind === "static" &&
      !/\b(?:each|your)\s+opponents?\s+can't\b/i.test(lineText) &&
      (item.ability.instructions.some(
        (c) =>
          c.operation === "draw-restriction" &&
          /each player.*can't draw more than one|can't draw more than one card each turn/i.test(
            c.statement,
          ),
      ) ||
        /each player can't draw more than one card each turn/i.test(lineText));
    if (hasSymmetricDrawCap) {
      for (const drawEntry of byOp.get("draw") ?? []) {
        if (drawEntry.item.fact.oracleId === item.fact.oracleId) continue;
        const drawText = stripReminder(frontOracleText(drawEntry.item.fact));
        const isOpponentOnlyDraw =
          /\b(?:an|each|target)\s+opponent\s+draws?\b/i.test(drawEntry.clause.statement) &&
          !/\byou\s+draw\b|\beach\s+player\s+draws?\b/i.test(drawEntry.clause.statement);
        if (isOpponentOnlyDraw) continue;
        const isOngoingEngine =
          drawEntry.item.ability.kind === "triggered" ||
          drawEntry.item.ability.kind === "activated";
        const drawsMultiple =
          /\bdraw\s+(?:two|three|four|five|six|seven|x|[2-9]|\d{2,})\s+cards?\b|\bdraws?\s+cards?\s+equal\s+to\b/i.test(
            `${drawEntry.clause.statement} ${drawText}`,
          );
        if (!isOngoingEngine && !drawsMultiple) continue;
        addRelation({
          family: "stax-self-conflict",
          polarity: "anti-synergy",
          reliabilityTier: "contested",
          from: abEnd(item, "instructions/0"),
          to: abEnd(drawEntry.item, `instructions/${drawEntry.clauseIdx}`),
          objectOracleIds: [item.fact.oracleId, drawEntry.item.fact.oracleId],
          conditions: [
            "Symmetric one-card-draw-per-turn lock suppresses own extra draw engines and multi-card draw effects.",
          ],
          event: "draw-cap-conflict",
        });
      }
    }
  }

  // 8c. Symmetric board wipes vs ongoing permanent engines (oracle-text + qualifier/power/MV/exclusion-aware; strictly excludes one-sided opponent-only wipes like Anzrag's Rampage / Vandalblast / Cyclonic Rift!)
  const wipes = (byOp.get("destroy") ?? []).filter(({ clause }) =>
    /\b(?:destroy all|destroy each)\b/i.test(clause.statement),
  );
  for (const wipe of wipes) {
    const wipeQuery = wipe.item.ability.queries.find(
      (q) =>
        wipe.clause.queryKeys.includes(q.queryKey) &&
        q.kind === "objects" &&
        q.objects &&
        q.location?.kind !== "event-context",
    );
    const oracleDestroyClause =
      /\bdestroy\s+(?:all|each)\s+[^.;\n]+/i.exec(
        stripReminder(frontOracleText(wipe.item.fact)),
      )?.[0] ?? "";
    const wipeMetaText = [oracleDestroyClause, wipe.clause.statement, wipeQuery?.qualifier ?? ""]
      .filter(Boolean)
      .join(" ");
    // Skip asymmetric opponent-only wipes (e.g. "Destroy all artifacts you don't control", "opponents control").
    if (
      wipeQuery?.relation === "not-controlled-by" ||
      wipeQuery?.perspective === "opponent" ||
      wipeQuery?.perspective === "each-opponent" ||
      /\byou\s+don['’]t\s+control\b|\b(?:an\s+|each\s+|your\s+)?opponents?\s+controls?\b/i.test(
        wipeMetaText,
      )
    ) {
      continue;
    }
    const oracleDestroyConstraints = oracleDestroyClause
      ? extractTextFilterConstraints(oracleDestroyClause)
      : null;
    const wipeExplicitlyTargetsLands =
      /\b(?:destroy all lands|destroy each land)\b/i.test(wipeMetaText) ||
      Boolean(
        wipeQuery?.objects?.anyOf.some((b) =>
          b.allOf.some(
            (p) => p.kind === "card-type" && (p.operator ?? "is") === "is" && p.value === "Land",
          ),
        ),
      );

    for (const trig of triggers.filter(
      (t) => t.item.ability.kind === "triggered" && isPermanentCard(t.item.fact),
    )) {
      if (wipe.item.fact.oracleId === trig.item.fact.oracleId) continue;
      if (
        isSelfEtbTrigger(trig.item, trig.event) ||
        isOneShotSelfCastTrigger(trig.item, trig.event)
      )
        continue;
      if (hasFrontType(trig.item.fact, "Land") && !wipeExplicitlyTargetsLands) continue;

      const matchesOracleClause = oracleDestroyConstraints
        ? cardSatisfiesConstraints(trig.item.fact, oracleDestroyConstraints)
        : true;
      const affected =
        matchesOracleClause &&
        matchesRefinedCard(trig.item.fact, wipeQuery?.objects, wipeMetaText, {
          sourceOracleId: wipe.item.fact.oracleId,
          zone: "battlefield",
          commanderMaxManaValue,
        });

      if (affected) {
        addRelation({
          family: "symmetric-wipe-exposure",
          polarity: "anti-synergy",
          reliabilityTier: "contested",
          from: abEnd(wipe.item, `instructions/${wipe.clauseIdx}`),
          to: abEnd(trig.item, `events/${trig.eventIdx}`),
          objectOracleIds: [trig.item.fact.oracleId],
          conditions: [
            oracleDestroyClause || wipe.clause.statement,
            "Symmetric board wipe can remove own ongoing triggered engine.",
          ],
          event: "symmetric-wipe-risk",
        });
      }
    }
  }

  const relationList = [...relationsByPair.values()].sort((a, b) =>
    a.relationId.localeCompare(b.relationId),
  );

  // ---------- Equivalence Folding ----------
  // Exclude `rel.to.oracleId` from `memberOracleIds` so a hub NEVER lists itself as its own enabler/payoff.
  const eqMap = new Map<string, z.infer<typeof equivalenceGroupSchema>>();
  for (const rel of relationList) {
    const partnerIds = [...new Set([rel.from.oracleId, ...rel.objectOracleIds])].filter(
      (id) => id !== rel.to.oracleId,
    );
    const existing = eqMap.get(rel.equivalenceKey);
    if (existing) {
      existing.relationCount += 1;
      existing.relationIds.push(rel.relationId);
      for (const id of partnerIds)
        if (!existing.memberOracleIds.includes(id)) existing.memberOracleIds.push(id);
    } else {
      eqMap.set(rel.equivalenceKey, {
        equivalenceKey: rel.equivalenceKey,
        family: rel.family,
        polarity: rel.polarity,
        to: rel.to,
        event: rel.event,
        relationCount: 1,
        memberOracleIds: partnerIds,
        relationIds: [rel.relationId],
      });
    }
  }
  const equivalenceGroups = [...eqMap.values()]
    .map((g) => ({
      ...g,
      memberOracleIds: g.memberOracleIds.sort(),
      relationIds: g.relationIds.sort(),
    }))
    .sort((a, b) => a.equivalenceKey.localeCompare(b.equivalenceKey));

  // ---------- Phase A & B: Causal Multi-Hop Chains & Repeatable Candidate Loops ----------
  const synergyEdges = relationList.filter((r) => r.polarity === "synergy");
  const outgoingByOracle = new Map<string, typeof synergyEdges>();
  for (const edge of synergyEdges) {
    const list = outgoingByOracle.get(edge.from.oracleId) ?? [];
    list.push(edge);
    outgoingByOracle.set(edge.from.oracleId, list);
  }

  const canContinueCausally = (
    prev: (typeof synergyEdges)[number],
    next: (typeof synergyEdges)[number],
  ): boolean => {
    if (next.relationId === prev.relationId) return false;
    if (next.from.definitionId === null || next.to.definitionId === null) return false;
    if (prev.to.definitionId === next.from.definitionId) return true;
    // Allow cross-ability handoff only when `prev` directly re-enables `next`'s permanent/ability (untap, flicker, copy-recovery).
    return (
      prev.family === "untap-ramp-synergy" ||
      prev.family === "copy-recovery" ||
      prev.family === "flicker-etb-synergy"
    );
  };

  // Phase A: Decoupled canonical 2-3 card causal cycle discovery over REPEATABLE dynamic ability-to-ability edges.
  const candidateLoops = new Map<string, z.infer<typeof candidateLoopSchema>>();
  const dynamicLoopEdges = synergyEdges.filter(
    (e) =>
      e.from.definitionId !== null &&
      e.to.definitionId !== null &&
      !oneShotDefIds.has(e.from.definitionId) &&
      !oneShotDefIds.has(e.to.definitionId) &&
      DYNAMIC_LOOP_FAMILIES.has(e.family),
  );
  const dynamicOutByOracle = new Map<string, typeof dynamicLoopEdges>();
  for (const edge of dynamicLoopEdges) {
    const list = dynamicOutByOracle.get(edge.from.oracleId) ?? [];
    list.push(edge);
    dynamicOutByOracle.set(edge.from.oracleId, list);
  }

  for (const e1 of dynamicLoopEdges) {
    for (const e2 of dynamicOutByOracle.get(e1.to.oracleId) ?? []) {
      spend();
      if (!canContinueCausally(e1, e2)) continue;

      if (e2.to.oracleId === e1.from.oracleId && canContinueCausally(e2, e1)) {
        const canonical = canonicalizeCycle([e1, e2]);
        const oracleIds = [...new Set(canonical.map((e) => e.from.oracleId))].sort();
        const relationIds = canonical.map((e) => e.relationId);
        const families = canonical.map((e) => e.family);
        const dedupKey = `${oracleIds.join("|")}::${[...families].sort().join("|")}`;
        if (!candidateLoops.has(dedupKey)) {
          const loopId = `candidate-loop:${hash({ oracleIds, families: [...families].sort() })}`;
          candidateLoops.set(dedupKey, {
            loopId,
            oracleIds,
            relationIds,
            families,
            status: "candidate-loop-unverified",
            reason:
              "Directed 2-card repeatable causal cycle detected in deterministic synergy graph; requires mana, payment, and timing verification.",
          });
        }
        continue;
      }

      if (e2.to.oracleId === e1.from.oracleId) continue;
      for (const e3 of dynamicOutByOracle.get(e2.to.oracleId) ?? []) {
        spend();
        if (!canContinueCausally(e2, e3)) continue;
        if (e3.to.oracleId === e1.from.oracleId && canContinueCausally(e3, e1)) {
          const canonical = canonicalizeCycle([e1, e2, e3]);
          const oracleIds = [...new Set(canonical.map((e) => e.from.oracleId))].sort();
          if (oracleIds.length === 3) {
            const relationIds = canonical.map((e) => e.relationId);
            const families = canonical.map((e) => e.family);
            const dedupKey = `${oracleIds.join("|")}::${[...families].sort().join("|")}`;
            if (!candidateLoops.has(dedupKey)) {
              const loopId = `candidate-loop:${hash({ oracleIds, families: [...families].sort() })}`;
              candidateLoops.set(dedupKey, {
                loopId,
                oracleIds,
                relationIds,
                families,
                status: "candidate-loop-unverified",
                reason:
                  "Directed 3-card repeatable causal cycle detected in deterministic synergy graph; requires mana, payment, and timing verification.",
              });
            }
          }
        }
      }
    }
  }

  // Phase B: Causal multi-hop chain collection (every hop verified with `canContinueCausally`!)
  const chains = new Map<string, z.infer<typeof mechanismChainV2Schema>>();
  const signatureCounts = new Map<string, number>();
  const prefixExpandCounts = new Map<string, number>();
  const MAX_CHAINS_PER_SIGNATURE = 40;
  const MAX_PREFIX_TRIPLE_EXPAND = 80;
  const MAX_CHAIN_POOL = MECHANISM_POLICY_V2.chains * 4;
  const tryAddChain = (edges: typeof synergyEdges) => {
    const oracleIds = [...new Set([edges[0].from.oracleId, ...edges.map((e) => e.to.oracleId)])];
    if (oracleIds.length !== edges.length + 1) return;
    const families = edges.map((e) => e.family);
    const sig = families.join("->");
    const used = signatureCounts.get(sig) ?? 0;
    if (used >= MAX_CHAINS_PER_SIGNATURE) return;
    const relationIds = edges.map((e) => e.relationId);
    const mechanismId = `mechanism-chain-v2:${hash({ relationIds, oracles: oracleIds })}`;
    if (chains.has(mechanismId)) return;
    signatureCounts.set(sig, used + 1);
    chains.set(mechanismId, { mechanismId, relationIds, oracleIds, families });
  };

  const abilitySynergies = synergyEdges.filter(
    (e) => e.from.definitionId !== null && e.to.definitionId !== null,
  );
  for (const e1 of abilitySynergies) {
    if (chains.size >= MAX_CHAIN_POOL) break;
    for (const e2 of outgoingByOracle.get(e1.to.oracleId) ?? []) {
      if (chains.size >= MAX_CHAIN_POOL) break;
      spend();
      if (e2.to.oracleId === e1.from.oracleId || !canContinueCausally(e1, e2)) continue;
      tryAddChain([e1, e2]);
      const prefixKey = `${e1.family}->${e2.family}`;
      const prefixUsed = prefixExpandCounts.get(prefixKey) ?? 0;
      if (prefixUsed >= MAX_PREFIX_TRIPLE_EXPAND) continue;
      prefixExpandCounts.set(prefixKey, prefixUsed + 1);
      for (const e3 of outgoingByOracle.get(e2.to.oracleId) ?? []) {
        if (chains.size >= MAX_CHAIN_POOL) break;
        spend();
        if (
          e3.to.oracleId === e1.from.oracleId ||
          e3.to.oracleId === e1.to.oracleId ||
          !canContinueCausally(e2, e3)
        )
          continue;
        tryAddChain([e1, e2, e3]);
      }
    }
  }

  const rankedChains = [...chains.values()]
    .sort((a, b) => {
      const distinctDiff = new Set(b.families).size - new Set(a.families).size;
      if (distinctDiff !== 0) return distinctDiff;
      const lenDiff = b.relationIds.length - a.relationIds.length;
      if (lenDiff !== 0) return lenDiff;
      return a.mechanismId.localeCompare(b.mechanismId);
    })
    .slice(0, MECHANISM_POLICY_V2.chains)
    .sort((a, b) => a.mechanismId.localeCompare(b.mechanismId));

  const scoredRelations = scoreMechanismRelationsV2(
    relationList,
    basic,
    SYNERGY_BASE_SCORE_POLICY_V1,
  );

  // D1: Build bidirectional Synergy Anchors (CS Step 5.6: captures both incoming payoff hubs AND
  // outgoing replacement multipliers / cost-reducers / cheat engines like Parallel Lives / Doubling Season,
  // with copy-weighted deck partner coverage and zero numeric score fields exposed).
  const OUTGOING_ANCHOR_FAMILIES = new Set<MechanismFamilyV2>([
    "multiplier-synergy",
    "trigger-or-activation-multiplier",
    "cost-reduction-synergy",
    "untap-ramp-synergy",
    "copy-enter",
    "flicker-etb-synergy",
    "zone-supply",
  ]);
  const qtyByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f.quantity]));
  const isLandOracle = new Set(
    basic.cardFacts
      .filter((f) => Boolean(f.faces[0]?.cardTypes.includes("Land")))
      .map((f) => f.oracleId),
  );
  type AnchorBucket = {
    inScores: number[];
    outEngineScores: number[];
    inPartners: Set<string>;
    outPartners: Set<string>;
    familyScore: Map<MechanismFamilyV2, number>;
    edgeCount: number;
  };
  const anchorBuckets = new Map<string, AnchorBucket>();
  const getAnchorBucket = (oracleId: string): AnchorBucket => {
    let b = anchorBuckets.get(oracleId);
    if (!b) {
      b = {
        inScores: [],
        outEngineScores: [],
        inPartners: new Set<string>(),
        outPartners: new Set<string>(),
        familyScore: new Map<MechanismFamilyV2, number>(),
        edgeCount: 0,
      };
      anchorBuckets.set(oracleId, b);
    }
    return b;
  };
  const harmonicSum = (scores: number[]) =>
    [...scores].sort((a, b) => b - a).reduce((acc, s, idx) => acc + s / Math.pow(idx + 1, 0.75), 0);

  for (const rel of scoredRelations) {
    if (rel.polarity !== "synergy") continue;
    const score = rel.candidateScore ?? 0.1;
    const toId = rel.to.oracleId;
    const fromId = rel.from.oracleId;
    if (!isLandOracle.has(toId)) {
      const tb = getAnchorBucket(toId);
      const fromQty = qtyByOracle.get(fromId) ?? 1;
      const copyBoost = fromQty > 1 ? 1 + 0.45 * Math.log(fromQty) : 1;
      tb.inScores.push(score * copyBoost);
      tb.inPartners.add(fromId);
      tb.edgeCount += 1;
      tb.familyScore.set(rel.family, (tb.familyScore.get(rel.family) ?? 0) + score * copyBoost);
    }
    if (!isLandOracle.has(fromId) && OUTGOING_ANCHOR_FAMILIES.has(rel.family)) {
      const fb = getAnchorBucket(fromId);
      const toQty = qtyByOracle.get(toId) ?? 1;
      const copyBoost = toQty > 1 ? 1 + 0.5 * Math.log(toQty) : 1;
      fb.outEngineScores.push(score * copyBoost);
      fb.outPartners.add(toId);
      fb.edgeCount += 1;
      fb.familyScore.set(rel.family, (fb.familyScore.get(rel.family) ?? 0) + score * copyBoost);
    }
  }

  const anchors: SynergyAnchorV2[] = [...anchorBuckets.entries()]
    .map(([oracleId, b]) => {
      const inMass = harmonicSum(b.inScores);
      const outMass = harmonicSum(b.outEngineScores);
      const totalMass = inMass + outMass;
      const allPartners = new Set([...b.inPartners, ...b.outPartners]);
      const weightedSupportCopies = [...allPartners].reduce(
        (sum, pid) => sum + (qtyByOracle.get(pid) ?? 1),
        0,
      );
      const anchorRole: SynergyAnchorV2["anchorRole"] =
        inMass > 0 && outMass > 0 && outMass >= 0.45 * inMass && inMass >= 0.45 * outMass
          ? "hybrid-anchor"
          : outMass > inMass
            ? "engine-multiplier"
            : "payoff-hub";
      const topFamilies = [...b.familyScore.entries()]
        .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))
        .slice(0, 4)
        .map(([fam]) => fam);
      return {
        oracleId,
        anchorRole,
        activeEdgeCount: b.edgeCount,
        weightedSupportCopies: Math.max(1, weightedSupportCopies),
        topFamilies,
        _rankMass: totalMass,
      };
    })
    .filter((a) => a.activeEdgeCount >= 2 && a.topFamilies.length > 0 && a._rankMass >= 0.55)
    .sort(
      (a, b) =>
        b._rankMass - a._rankMass ||
        b.weightedSupportCopies - a.weightedSupportCopies ||
        a.oracleId.localeCompare(b.oracleId),
    )
    .slice(0, 20)
    .map(({ _rankMass: _unused, ...rest }) => synergyAnchorSchema.parse(rest));

  return mechanismsV2Schema.parse({
    schemaVersion: "MechanismsV2@1",
    nodeVersion: MECHANISM_ENGINE_V2_VERSION,
    policyVersion: MECHANISM_POLICY_V2.version,
    scoringPolicyVersion: SYNERGY_BASE_SCORE_POLICY_V1.schemaVersion,
    modelCalls: 0,
    comparisons,
    relations: scoredRelations,
    equivalenceGroups,
    anchors,
    chains: rankedChains,
    candidateLoops: [...candidateLoops.values()].sort((a, b) => a.loopId.localeCompare(b.loopId)),
  });
}
