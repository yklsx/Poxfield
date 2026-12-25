/**
 * Stage 3: Forge Selector Mini-Grammar AST Parser.
 *
 * Parses Forge selector expressions used in `ValidTgts$`, `ChangeType$`, `Affected$`,
 * `ValidCard$`, `ValidCards$`, `ValidSource$`, `RestrictValid$`, etc.
 *
 * Grammar:
 * - `,` separates top-level OR branches (`anyOf`)
 * - `+` and `.` separate intra-branch AND qualifiers (`allOf`)
 * - `!` or `non<Type>` / `Not<Flag>` negate a predicate
 * - Preserves any unrecognized qualifier in `rawQualifiers[]` without silent loss.
 */
import {
  FORGE_SELECTOR_AST_SCHEMA,
  type ForgeSelectorAst,
  type ForgeSelectorBranch,
  type ForgeSelectorPerspective,
  type ForgeSelectorPredicate,
  type ForgeSelectorRelation,
} from "./contracts";

const CARD_TYPES = new Set([
  "Artifact",
  "Battle",
  "Creature",
  "Enchantment",
  "Instant",
  "Kindred",
  "Land",
  "Planeswalker",
  "Sorcery",
  "Tribal",
]);

const SUPERTYPES = new Set(["Basic", "Legendary", "Snow", "World", "Ongoing"]);

const COLOR_WORDS: Record<string, "W" | "U" | "B" | "R" | "G" | "C" | "Multi"> = {
  White: "W",
  Blue: "U",
  Black: "B",
  Red: "R",
  Green: "G",
  Colorless: "C",
  MultiColor: "Multi",
  Multicolor: "Multi",
};

const COMMON_SUBTYPES = new Set([
  // Basic & nonbasic land subtypes (CR 205.3i)
  "Plains",
  "Island",
  "Swamp",
  "Mountain",
  "Forest",
  "Gate",
  "Desert",
  "Lair",
  "Locus",
  "Mine",
  "Power-Plant",
  "Sphere",
  "Tower",
  "Urza's",
  "Cave",
  "Town",
  // Artifact / Enchantment subtypes
  "Equipment",
  "Vehicle",
  "Treasure",
  "Food",
  "Clue",
  "Blood",
  "Powerstone",
  "Map",
  "Junk",
  "Aura",
  "Saga",
  "Shrine",
  "Curse",
  "Cartouche",
  "Class",
  "Case",
  "Room",
  "Role",
  "Background",
  "Rune",
  // Common creature & spell subtypes
  "Arcane",
  "Lesson",
  "Trap",
  "Adventure",
  "Advisor",
  "Ally",
  "Angel",
  "Ape",
  "Artificer",
  "Assassin",
  "Avatar",
  "Barbarian",
  "Bard",
  "Bear",
  "Beast",
  "Berserker",
  "Bird",
  "Cat",
  "Centaur",
  "Cleric",
  "Construct",
  "Demon",
  "Devil",
  "Dinosaur",
  "Dog",
  "Dragon",
  "Drake",
  "Druid",
  "Dwarf",
  "Efreet",
  "Eldrazi",
  "Elemental",
  "Elephant",
  "Elf",
  "Faerie",
  "Fungus",
  "Giant",
  "Gnome",
  "Goblin",
  "God",
  "Golem",
  "Gorgon",
  "Griffin",
  "Halfling",
  "Horror",
  "Human",
  "Hydra",
  "Illusion",
  "Imp",
  "Insect",
  "Knight",
  "Kobold",
  "Kor",
  "Kraken",
  "Leviathan",
  "Lizard",
  "Merfolk",
  "Minion",
  "Minotaur",
  "Monk",
  "Moonfolk",
  "Mouse",
  "Mutant",
  "Myr",
  "Necron",
  "Nightmare",
  "Ninja",
  "Noble",
  "Octopus",
  "Ogre",
  "Ooze",
  "Orc",
  "Otter",
  "Outlaw",
  "Pegasus",
  "Phoenix",
  "Phyrexian",
  "Pirate",
  "Plant",
  "Rabbit",
  "Rat",
  "Rebel",
  "Rhino",
  "Rogue",
  "Samurai",
  "Saproling",
  "Satyr",
  "Scarecrow",
  "Scout",
  "Serpent",
  "Shade",
  "Shaman",
  "Shapeshifter",
  "Shark",
  "Skeleton",
  "Sliver",
  "Snake",
  "Soldier",
  "Sphinx",
  "Spider",
  "Spirit",
  "Squirrel",
  "Thopter",
  "Treefolk",
  "Troll",
  "Turtle",
  "Tyranid",
  "Unicorn",
  "Vampire",
  "Wall",
  "Warlock",
  "Warrior",
  "Werewolf",
  "Whale",
  "Wizard",
  "Wolf",
  "Wurm",
  "Zombie",
]);

const KNOWN_KEYWORDS = new Set([
  "Flying",
  "FirstStrike",
  "DoubleStrike",
  "Deathtouch",
  "Defender",
  "Flash",
  "Haste",
  "Hexproof",
  "Indestructible",
  "Lifelink",
  "Menace",
  "Reach",
  "Shroud",
  "Trample",
  "Vigilance",
  "Ward",
  "Changeling",
  "Cycling",
  "Kicker",
  "Flashback",
  "Madness",
  "Infect",
  "Toxic",
  "Prowess",
  "Cascade",
  "Convoke",
  "Delve",
  "Affinity",
]);

const KNOWN_STATES = new Set([
  "tapped",
  "untapped",
  "attacking",
  "blocking",
  "blocked",
  "unblocked",
  "kicked",
  "monstrous",
  "renowned",
  "equipped",
  "enchanted",
  "modified",
  "suspected",
  "historic",
  "faceDown",
  "faceUp",
  "dealtDamageThisTurn",
  "enteredBattlefieldThisTurn",
]);

const CMP_MAP: Record<string, "eq" | "lt" | "lte" | "gt" | "gte"> = {
  EQ: "eq",
  LT: "lt",
  LE: "lte",
  GT: "gt",
  GE: "gte",
};

function parseSingleQualifier(
  rawToken: string,
  state: {
    predicates: ForgeSelectorPredicate[];
    perspective: ForgeSelectorPerspective;
    relation: ForgeSelectorRelation;
    rawQualifiers: string[];
    totalTokens: number;
    recognizedTokens: number;
  },
): void {
  let token = rawToken.trim();
  if (!token) return;
  state.totalTokens += 1;

  let negated = false;
  if (token.startsWith("!")) {
    negated = true;
    token = token.slice(1);
  }

  // Ownership / control / self-relation
  if (token === "YouCtrl") {
    state.perspective = negated ? "opponent" : "you";
    state.relation = "controlled-by";
    state.recognizedTokens += 1;
    return;
  }
  if (token === "OppCtrl" || token === "NotYouCtrl") {
    state.perspective = negated ? "you" : "opponent";
    state.relation = "controlled-by";
    state.recognizedTokens += 1;
    return;
  }
  if (token === "YouOwn") {
    state.perspective = negated ? "opponent" : "you";
    state.relation = "owned-by";
    state.recognizedTokens += 1;
    return;
  }
  if (token === "OppOwn" || token === "NotYouOwn") {
    state.perspective = negated ? "you" : "opponent";
    state.relation = "owned-by";
    state.recognizedTokens += 1;
    return;
  }
  if (token === "Self") {
    state.predicates.push({
      kind: "source-relation",
      value: negated ? "other-than-source" : "source",
    });
    state.recognizedTokens += 1;
    return;
  }
  if (token === "Other") {
    state.predicates.push({
      kind: "source-relation",
      value: negated ? "source" : "other-than-source",
    });
    state.recognizedTokens += 1;
    return;
  }
  if (token === "EnchantedBy") {
    state.predicates.push({ kind: "source-relation", value: "enchanted-object" });
    state.recognizedTokens += 1;
    return;
  }
  if (token === "EquippedBy") {
    state.predicates.push({ kind: "source-relation", value: "equipped-object" });
    state.recognizedTokens += 1;
    return;
  }

  // Core object kinds
  if (token === "Card" || token === "Any") {
    state.predicates.push({ kind: "any-object" });
    state.recognizedTokens += 1;
    return;
  }
  if (token === "Permanent") {
    state.predicates.push({
      kind: "object-kind",
      operator: negated ? "is-not" : "is",
      value: "permanent",
    });
    state.recognizedTokens += 1;
    return;
  }
  if (token === "Spell") {
    state.predicates.push({
      kind: "object-kind",
      operator: negated ? "is-not" : "is",
      value: "spell",
    });
    state.recognizedTokens += 1;
    return;
  }
  if (token === "Token") {
    state.predicates.push({ kind: "token", value: !negated });
    state.recognizedTokens += 1;
    return;
  }
  if (token === "NonToken" || token === "nonToken") {
    state.predicates.push({ kind: "token", value: negated });
    state.recognizedTokens += 1;
    return;
  }

  // `non<Type>` / `Non<Type>`
  const nonMatch = /^[Nn]on([A-Z][A-Za-z'-]+)$/.exec(token);
  if (nonMatch) {
    const inner = nonMatch[1];
    const op = negated ? "is" : "is-not";
    if (CARD_TYPES.has(inner)) {
      state.predicates.push({ kind: "card-type", operator: op, value: inner });
      state.recognizedTokens += 1;
      return;
    }
    if (SUPERTYPES.has(inner)) {
      state.predicates.push({ kind: "supertype", operator: op, value: inner });
      state.recognizedTokens += 1;
      return;
    }
    if (COLOR_WORDS[inner]) {
      state.predicates.push({ kind: "color", operator: op, value: COLOR_WORDS[inner] });
      state.recognizedTokens += 1;
      return;
    }
    if (COMMON_SUBTYPES.has(inner) || /^[A-Z][a-z]+$/.test(inner)) {
      state.predicates.push({ kind: "subtype", operator: op, value: inner });
      state.recognizedTokens += 1;
      return;
    }
  }

  // Exact card type / supertype / color
  const op = negated ? "is-not" : "is";
  if (CARD_TYPES.has(token)) {
    state.predicates.push({ kind: "card-type", operator: op, value: token });
    state.recognizedTokens += 1;
    return;
  }
  if (SUPERTYPES.has(token)) {
    state.predicates.push({ kind: "supertype", operator: op, value: token });
    state.recognizedTokens += 1;
    return;
  }
  if (COLOR_WORDS[token]) {
    state.predicates.push({ kind: "color", operator: op, value: COLOR_WORDS[token] });
    state.recognizedTokens += 1;
    return;
  }

  // Printed mana cost (`ManaCost0`, `ManaCost1`, `ManaCost2` — critical for Urza's Saga!)
  const manaCostMatch = /^ManaCost(\d+)$/.exec(token);
  if (manaCostMatch) {
    state.predicates.push({
      kind: "numeric",
      field: "printed-mana-cost",
      comparison: "eq",
      value: Number(manaCostMatch[1]),
    });
    state.recognizedTokens += 1;
    return;
  }

  // Numeric constraints: `cmcLE3`, `cmcEQ0`, `powerLE2`, `toughnessGE4`
  const numMatch = /^(cmc|power|toughness)(EQ|LT|LE|GT|GE)(-?\d+)$/i.exec(token);
  if (numMatch) {
    const fieldRaw = numMatch[1].toLowerCase();
    const field =
      fieldRaw === "cmc"
        ? "mana-value"
        : fieldRaw === "power"
          ? "power"
          : "toughness";
    const comparison = CMP_MAP[numMatch[2].toUpperCase()];
    state.predicates.push({
      kind: "numeric",
      field,
      comparison,
      value: Number(numMatch[3]),
    });
    state.recognizedTokens += 1;
    return;
  }

  // Counter constraints: `counters_GE1_EVERYTHING`, `counters_GE1_P1P1`
  const counterMatch = /^counters_(EQ|LT|LE|GT|GE)(\d+)_([A-Za-z0-9_+-]+)$/.exec(token);
  if (counterMatch) {
    state.predicates.push({
      kind: "numeric",
      field: "counters",
      comparison: CMP_MAP[counterMatch[1]],
      value: Number(counterMatch[2]),
      counterType: counterMatch[3],
    });
    state.recognizedTokens += 1;
    return;
  }

  // `with<Keyword>` / `without<Keyword>`
  const withKw = /^(with|without)([A-Z][A-Za-z]+)$/.exec(token);
  if (withKw && KNOWN_KEYWORDS.has(withKw[2])) {
    const isWith = withKw[1] === "with";
    state.predicates.push({
      kind: "keyword",
      operator: isWith !== negated ? "is" : "is-not",
      value: withKw[2],
    });
    state.recognizedTokens += 1;
    return;
  }

  // State qualifiers (`tapped`, `untapped`, `attacking`, `blocking`, etc.)
  const lower = token.toLowerCase();
  if (KNOWN_STATES.has(token) || KNOWN_STATES.has(lower)) {
    state.predicates.push({
      kind: "state",
      operator: negated ? "is-not" : "is",
      value: lower,
    });
    state.recognizedTokens += 1;
    return;
  }

  // Known subtype or capitalized singular subtype token
  if (COMMON_SUBTYPES.has(token)) {
    state.predicates.push({ kind: "subtype", operator: op, value: token });
    state.recognizedTokens += 1;
    return;
  }

  // Common composite type shorthands in Forge
  if (token === "NonLand" || token === "nonLand") {
    state.predicates.push({ kind: "card-type", operator: negated ? "is" : "is-not", value: "Land" });
    state.recognizedTokens += 1;
    return;
  }
  if (token === "BasicLand") {
    state.predicates.push({ kind: "supertype", operator: "is", value: "Basic" });
    state.predicates.push({ kind: "card-type", operator: "is", value: "Land" });
    state.recognizedTokens += 1;
    return;
  }
  if (token === "Land.Basic") {
    state.predicates.push({ kind: "supertype", operator: "is", value: "Basic" });
    state.predicates.push({ kind: "card-type", operator: "is", value: "Land" });
    state.recognizedTokens += 1;
    return;
  }
  if (token === "Commander") {
    state.predicates.push({ kind: "state", operator: op, value: "commander" });
    state.recognizedTokens += 1;
    return;
  }
  if (token === "Historic") {
    state.predicates.push({ kind: "state", operator: op, value: "historic" });
    state.recognizedTokens += 1;
    return;
  }

  // Fallback: capitalize-only single word without underscores or digits often represents a creature/land subtype
  if (/^[A-Z][a-z]+(?:-[A-Z][a-z]+)?$/.test(token) && !/^(Ctrl|Own|Zone|Deck|Hand|Graveyard|Exile|Library|Battlefield|Stack|Player|Opponent|You|Remembered|Targeted|Triggered|Imprinted|Chosen)/.test(token)) {
    state.predicates.push({ kind: "subtype", operator: op, value: token });
    state.recognizedTokens += 1;
    return;
  }

  state.rawQualifiers.push(rawToken);
}

/**
 * Parse a Forge selector string (e.g. `Artifact.ManaCost0,Artifact.ManaCost1` or
 * `Creature.nonLand+counters_GE1_EVERYTHING`) into `ForgeSelectorAst@1`.
 */
export function parseForgeSelector(rawSelector: string): ForgeSelectorAst {
  const raw = rawSelector.trim();
  if (!raw) {
    return {
      schemaVersion: FORGE_SELECTOR_AST_SCHEMA,
      raw,
      isPlayerSelector: false,
      playerTarget: null,
      anyOf: [],
      rawQualifiers: [],
      structuredCoverage: 1,
    };
  }

  // Check pure player selectors
  if (/^(You|Opponent|Player|Player\.Opponent|EachOpponent|EachPlayer|TargetedPlayer)$/i.test(raw)) {
    const low = raw.toLowerCase();
    const playerTarget =
      low === "you"
        ? "you"
        : low === "opponent" || low === "player.opponent"
          ? "opponent"
          : low === "eachopponent"
            ? "each-opponent"
            : low === "eachplayer"
              ? "each-player"
              : low === "player" || low === "targetedplayer"
                ? "target-player"
                : "any";
    return {
      schemaVersion: FORGE_SELECTOR_AST_SCHEMA,
      raw,
      isPlayerSelector: true,
      playerTarget,
      anyOf: [],
      rawQualifiers: [],
      structuredCoverage: 1,
    };
  }

  // Handle `Any` (damage targets: creature, planeswalker, battle, or player)
  if (raw === "Any") {
    return {
      schemaVersion: FORGE_SELECTOR_AST_SCHEMA,
      raw,
      isPlayerSelector: true,
      playerTarget: "any",
      anyOf: [{ allOf: [{ kind: "any-object" }], perspective: "any", relation: "any", rawQualifiers: [] }],
      rawQualifiers: [],
      structuredCoverage: 1,
    };
  }

  const branchStrings = raw.split(",").map((s) => s.trim()).filter(Boolean);
  const anyOf: ForgeSelectorBranch[] = [];
  const allRawQualifiers: string[] = [];
  let totalTokens = 0;
  let recognizedTokens = 0;
  let hasPlayerBranch = false;
  let detectedPlayerTarget: ForgeSelectorAst["playerTarget"] = null;

  for (const branchRaw of branchStrings) {
    if (/^(Player|Opponent|You|Player\.Opponent)$/i.test(branchRaw)) {
      hasPlayerBranch = true;
      detectedPlayerTarget = /opponent/i.test(branchRaw)
        ? "opponent"
        : /^you$/i.test(branchRaw)
          ? "you"
          : "target-player";
      totalTokens += 1;
      recognizedTokens += 1;
      continue;
    }

    // Split on `.` and `+` (but preserve `Urza's` etc.)
    const tokens = branchRaw.split(/[.+]/).map((t) => t.trim()).filter(Boolean);
    const branchState = {
      predicates: [] as ForgeSelectorPredicate[],
      perspective: "any" as ForgeSelectorPerspective,
      relation: "any" as ForgeSelectorRelation,
      rawQualifiers: [] as string[],
      totalTokens: 0,
      recognizedTokens: 0,
    };

    for (const token of tokens) {
      parseSingleQualifier(token, branchState);
    }

    totalTokens += branchState.totalTokens;
    recognizedTokens += branchState.recognizedTokens;
    allRawQualifiers.push(...branchState.rawQualifiers);

    if (branchState.predicates.length === 0) {
      branchState.predicates.push({ kind: "any-object" });
    }

    anyOf.push({
      allOf: branchState.predicates,
      perspective: branchState.perspective,
      relation: branchState.relation,
      rawQualifiers: branchState.rawQualifiers,
    });
  }

  return {
    schemaVersion: FORGE_SELECTOR_AST_SCHEMA,
    raw,
    isPlayerSelector: hasPlayerBranch && anyOf.length === 0,
    playerTarget: detectedPlayerTarget,
    anyOf,
    rawQualifiers: allRawQualifiers,
    structuredCoverage: totalTokens === 0 ? 1 : Number((recognizedTokens / totalTokens).toFixed(4)),
  };
}
