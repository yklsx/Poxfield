import type { CardFactProfile } from "@/lib/workflow/contracts";
import {
  matchesSelectorOnCard,
  type SelectorAst,
} from "@/modules/data-foundation/semantics/selector-evaluator";
import type { AbilityDecl, IndexedAbility } from "./mechanism-contracts";

export const PERMANENT_TYPES = new Set([
  "Artifact",
  "Battle",
  "Creature",
  "Enchantment",
  "Land",
  "Planeswalker",
]);

export function hasFrontType(fact: CardFactProfile, type: string): boolean {
  return fact.faces[0]?.cardTypes.includes(type) ?? false;
}

export function hasFrontSupertype(fact: CardFactProfile, supertype: string): boolean {
  return fact.faces[0]?.supertypes.includes(supertype) ?? false;
}

export function hasFrontSubtype(fact: CardFactProfile, subtype: string): boolean {
  return fact.faces[0]?.subtypes.some((s) => s.toLowerCase() === subtype.toLowerCase()) ?? false;
}

export function isPermanentCard(fact: CardFactProfile): boolean {
  return fact.faces.some((face) => face.cardTypes.some((t) => PERMANENT_TYPES.has(t)));
}

export function fullOracleText(fact: CardFactProfile): string {
  return fact.faces.map((f) => f.oracleText ?? "").join("\n");
}

export function frontOracleText(fact: CardFactProfile): string {
  return fact.faces[0]?.oracleText ?? "";
}

export function parseNumericPower(fact: CardFactProfile): number | null {
  const raw = fact.faces[0]?.power;
  if (!raw || !/^-?\d+$/.test(raw.trim())) return null;
  return Number(raw.trim());
}

export function isOwnObjectQuery(q: AbilityDecl["queries"][number]): boolean {
  return (
    q.kind === "objects" &&
    (q.perspective === "you" || q.perspective === "any" || q.perspective === "event-player") &&
    ["any", "owned-by", "controlled-by"].includes(q.relation ?? "any")
  );
}

export function queryZones(q: AbilityDecl["queries"][number]): string[] {
  if (!q.location) return [];
  if (q.location.kind === "zone" && q.location.zone) return [q.location.zone];
  if (q.location.kind === "zones" && q.location.zones) return q.location.zones;
  return [];
}

export function stripReminder(text: string): string {
  let out = text;
  let prev = "";
  while (out !== prev) {
    prev = out;
    out = out.replace(/\([^()]*\)/g, " ");
  }
  return out.replace(/\s+/g, " ").trim();
}

export function selectCandidatePool(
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

export type TextFilterConstraints = {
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

export const KNOWN_CARD_TYPE_PATTERNS: Array<[RegExp, string]> = [
  [/\bcreatures?\b/i, "Creature"],
  [/\benchantments?\b/i, "Enchantment"],
  [/\bartifacts?\b/i, "Artifact"],
  [/\blands?\b/i, "Land"],
  [/\bplaneswalkers?\b/i, "Planeswalker"],
  [/\binstants?\b/i, "Instant"],
  [/\bsorcer(?:y|ies)\b/i, "Sorcery"],
  [/\bbattles?\b/i, "Battle"],
];

export const KNOWN_SUBTYPE_PATTERNS: Array<[RegExp, string]> = [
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
export function extractTextFilterConstraints(rawPhrase: string): TextFilterConstraints {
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

export function selectorIsUnrestricted(selector: SelectorAst | undefined): boolean {
  if (!selector || selector.anyOf.length === 0) return true;
  return selector.anyOf.every((b) =>
    b.allOf.every((p) => p.kind === "any-object" || p.kind === "source-relation"),
  );
}

export function cardSatisfiesConstraints(card: CardFactProfile, c: TextFilterConstraints): boolean {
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

export function selectorHasPositiveCardType(selector: SelectorAst | undefined): boolean {
  if (!selector || selector.anyOf.length === 0) return false;
  return selector.anyOf.some((b) =>
    b.allOf.some((p) => p.kind === "card-type" && (p.operator ?? "is") === "is"),
  );
}

export function matchesRefinedCard(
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

export function extractCreatedTokenTypes(statement: string): string[] {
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

export function extractCreatedTokenSubtypes(statement: string): string[] {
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
export function extractCreatedTokenBasePower(statement: string): number | null {
  const m = /\b(\d+)\/(\d+)\b/.exec(statement);
  if (!m) return null;
  return Number(m[1]);
}

export function selectorAcceptsTokenTypes(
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

export const ARTIFACT_ONLY_SUBTYPES = new Set([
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
export const ENCHANTMENT_ONLY_SUBTYPES = new Set([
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
export const LAND_ONLY_SUBTYPES = new Set([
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

export function selectorCardTypesOverlap(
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

export function isOpponentOnlyTrigger(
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
export function triggerOnlyBenefitsOtherPlayers(item: IndexedAbility): boolean {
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

export function isSelfOnlyQuery(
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

export function isSelfOnlySacrificeAbility(item: IndexedAbility): boolean {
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

export function isSelfSacrificeDownsideTrigger(item: IndexedAbility): boolean {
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

export function isSelfEtbTrigger(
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

export function isOneShotSelfCastTrigger(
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

export function isOneShotAbility(item: IndexedAbility): boolean {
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

export function extractCounterKind(text: string): string | null {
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

export const NEGATIVE_OR_EXILE_COUNTERS = new Set(["age", "void", "hit", "time", "vow", "-1/-1"]);
