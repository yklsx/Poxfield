import {
  NodeExecutionError,
  type AbilityLineFact,
  type CardFaceFact,
  type CardFactProfile,
  type EvidenceRef,
  type NodeManifest,
  type ResolvedDeckSnapshot,
  type SnapshotCard,
} from "@/lib/workflow/contracts";
import { extractCardFacts } from "@/lib/workflow/nodes/d10-card-facts";

export const D10_CARD_FACTS_V2_MANIFEST: NodeManifest = {
  nodeId: "D-10",
  version: "1.3.0",
  kind: "deterministic",
  responsibility:
    "Extract explicit printed card facts with nested-reminder/quote-aware, modal-inheriting, rule-accurate line classification and multi-word subtype support.",
  inputSchema: "ResolvedDeckSnapshot@1 + CardFactExtractorVersion",
  outputSchema: "CardFactProfile[]@1",
  dependencies: ["I-04"],
  cachePolicy: "oracle-id + card-data-version + extractor-version + node-version",
  timeoutMs: 2_000,
  failurePolicy: "abort-workflow",
  owner: "workflow",
};

const SUPERTYPES = new Set(["Basic", "Legendary", "Snow", "World", "Ongoing"]);
const CARD_TYPES = new Set([
  "Artifact",
  "Battle",
  "Conspiracy",
  "Creature",
  "Dungeon",
  "Enchantment",
  "Instant",
  "Kindred",
  "Land",
  "Phenomenon",
  "Plane",
  "Planeswalker",
  "Scheme",
  "Sorcery",
  "Vanguard",
]);

const LOYALTY_ACTIVATED_LINE = /^\[?[+−-]?(?:\d+|X)\]?\s*:/i;

const ACTIVATED_KEYWORD_LINE =
  /^(?:Basic\s+landcycling|[A-Za-z]*cycling|Channel|Crew|Equip|Forecast|Level\s+up|(?:Commander\s+)?Ninjutsu|Reconfigure|Reinforce|Scavenge|Transmute|Transfigure|Unearth|Encore|Embalm|Eternalize|Outlast|Fortify|Saddle|Station|Boast|Exhaust|Bloodrush|Adapt)\b/i;

const SAGA_CHAPTER_LINE = /^[IVX]+(?:,\s*[IVX]+)*\s+—/;

const STANDALONE_TRIGGERED_KEYWORD_LINE =
  /^(?:Ward(?:\s*[—–-]|\s+\{|\s*$)|(?:Cascade|Storm|Gravestorm|Prowess|Annihilator\s+\d+|Exalted|Extort|Persist|Undying|Myriad|Exploit|Afterlife\s+\d+|Afflict\s+\d+|Melee|Dethrone|Evolve|Echo\b.*|Cumulative\s+upkeep\b.*|Flanking|Bushido\s+\d+|Rampage\s+\d+|Provoke|Soulshift\s+\d+|Mentor|Training|Ripple\s+\d+)\.?$)/i;

const TRIGGER_START = /^(?:[^\n—:]+\s+—\s+)?(?:When|Whenever|At)\b/i;

const INSTANT_SORCERY_DIRECT_TRIGGER =
  /^(?:[^\n—:]+\s+—\s+)?(?:When|Whenever)\s+(?:you\s+cast\s+this\s+spell|you\s+cycle\b|this\s+(?:card|spell)\b|[^.,\n]+?\s+is\s+(?:put\s+into|exiled|discarded|milled|revealed))/i;

const ALT_COST_KEYWORD =
  /^(?:Bestow|Blitz|Cleave|Dash|Disturb|Emerge|Escape|Evoke|Flashback|Foretell|Freerunning|Impending|Madness|Miracle|Mutate|Overload|Plot|Prototype|Prowl|Spectacle|Surge|Warp|Web-slinging)\b/i;

const SELF_ALT_COST_PATTERNS: readonly RegExp[] = [
  /\brather\s+than\s+pay(?:ing)?\s+this\s+(?:spell|card)'s\s+mana\s+cost\b/i,
  /\bcast\s+this\s+(?:spell|card)(?:\s+from\s+[^.,\n]+)?\s+without\s+paying\s+its\s+mana\s+cost\b/i,
  /\bwithout\s+paying\s+this\s+(?:spell|card)'s\s+mana\s+cost\b/i,
  /\balternative\s+cost\s+to\s+cast\s+this\s+(?:spell|card)\b/i,
];

const STATIC_CAST_MODIFIER_KEYWORD =
  /^(?:Kicker|Multikicker|Buyback|Entwine|Bargain|Spree|Squad|Offspring|Escalate|Strive|Tiered|Gift|Assist|Convoke|Delve|Improvise|Affinity)\b/i;

/** Strip nested parenthetical reminder text and quoted granted abilities before checking ':'. */
function stripNonActivatingColons(line: string): string {
  let result = line;
  let prev = "";
  while (result !== prev) {
    prev = result;
    result = result.replace(/\([^()]*\)/g, " ");
  }
  return result
    .replace(/"[^"]*"/g, " ")
    .replace(/“[^”]*”/g, " ")
    .trim();
}

/**
 * Classify a printed Oracle text line accurately according to CR 113.3:
 * - Inherits parent ability kind for bulleted modal options (`• ...`)
 * - Recognizes Planeswalker loyalty lines (`+1:`, `−3:`, `0:`, `−X:`, `[+1]:`)
 * - Prioritizes explicit activated abilities and expanded activated keywords (including `Basic landcycling`, `Encore`)
 * - Recognizes Saga chapter triggers (`I — ...`), `Ward`, and distinguishes Instant/Sorcery delayed triggers (`spell`)
 * - Restricts `alternative-cost` to self-referential casting costs / alternative-cost keywords (excluding free-cast effects)
 * - Unifies casting additional costs (`As an additional cost...`, `Kicker`, `Bargain`, `Spree`) as `static`
 */
export function classifyAbilityLineV2(
  line: string,
  typeLine: string,
  previousKind?: AbilityLineFact["kind"],
): AbilityLineFact["kind"] {
  const trimmed = line.trim();
  const isInstantOrSorcery = /\b(Instant|Sorcery)\b/.test(typeLine);

  // 1. Bulleted modal options inherit their parent ability's kind (triggered / activated / spell / static).
  if (/^•\s+/.test(trimmed)) {
    if (previousKind && previousKind !== "alternative-cost") return previousKind;
    return isInstantOrSorcery ? "spell" : "static";
  }

  // 2. Planeswalker loyalty activated abilities (+1:, −3:, 0:, −X:, [+1]:).
  if (LOYALTY_ACTIVATED_LINE.test(trimmed)) return "activated";

  const outerText = stripNonActivatingColons(trimmed);

  // 3. Explicit Cost: Effect activated abilities & activated keyword abilities (checked before generic alt-cost text).
  if (/:/.test(outerText) || ACTIVATED_KEYWORD_LINE.test(trimmed)) {
    return "activated";
  }

  // 4. Saga chapter abilities (CR 714.2b) & standalone triggered keyword abilities (e.g. Ward, Cascade, Storm).
  if (SAGA_CHAPTER_LINE.test(outerText) || STANDALONE_TRIGGERED_KEYWORD_LINE.test(outerText)) {
    return "triggered";
  }

  // 5. Triggered abilities (distinguishing Instant/Sorcery spell-created delayed triggers per CR 603.7).
  if (TRIGGER_START.test(outerText)) {
    if (!isInstantOrSorcery) return "triggered";
    if (INSTANT_SORCERY_DIRECT_TRIGGER.test(outerText)) return "triggered";
    return "spell";
  }

  // 6. Self-referential alternative casting costs & alternative-cost keywords.
  if (ALT_COST_KEYWORD.test(trimmed) || SELF_ALT_COST_PATTERNS.some((rx) => rx.test(outerText))) {
    return "alternative-cost";
  }

  // 7. Static casting modifiers (additional costs / Kicker / Bargain / Spree) and replacement effects.
  if (
    STATIC_CAST_MODIFIER_KEYWORD.test(trimmed) ||
    /^(?:As\s+|If\s+[^.\n]+\s+would\s+)/i.test(outerText)
  ) {
    return "static";
  }

  if (isInstantOrSorcery) return "spell";
  return "static";
}

function fieldEvidence(card: SnapshotCard, locator: string, excerpt?: string): EvidenceRef {
  return {
    evidenceId: `${card.oracleId}:${locator}`,
    sourceType: locator.includes("oracleText") ? "oracle_text" : "card_field",
    sourceId: card.oracleId,
    locator,
    ...(excerpt === undefined ? {} : { excerpt }),
    relation: "supports",
  };
}

function parseTypeLine(typeLine: string) {
  const [left = "", right = ""] = typeLine.split(/\s+—\s+/, 2);
  const leftTokens = left.trim().split(/\s+/).filter(Boolean);
  const protectedRight = right.trim().replace(/\bTime Lord\b/g, "Time\u0000Lord");
  const subtypes = protectedRight
    ? protectedRight
        .split(/\s+/)
        .filter(Boolean)
        .map((token) => token.replace(/\u0000/g, " "))
    : [];
  return {
    supertypes: leftTokens.filter((token) => SUPERTYPES.has(token)),
    cardTypes: leftTokens.filter((token) => CARD_TYPES.has(token)),
    subtypes,
  };
}

function faceAbilityLinesV2(
  card: SnapshotCard,
  face: CardFaceFact,
  faceIndex: number,
): AbilityLineFact[] {
  if (face.oracleText === null || face.oracleText.trim() === "") return [];
  const rawLines = face.oracleText
    .split(/\r?\n/)
    .map((text, index) => ({ text: text.trim(), index }))
    .filter(({ text }) => text.length > 0);

  let parentKind: AbilityLineFact["kind"] | undefined;
  return rawLines.map(({ text, index }) => {
    const isBullet = /^•\s+/.test(text);
    const kind = classifyAbilityLineV2(text, face.typeLine, isBullet ? parentKind : undefined);
    if (!isBullet) parentKind = kind;
    return {
      lineIndex: index,
      text,
      kind,
      evidence: fieldEvidence(card, `face[${faceIndex}].oracleText#line:${index + 1}`, text),
    };
  });
}

/**
 * Extract card facts with D-10@1.3.0 line classification and multi-word subtype parsing
 * while keeping fallback face splitting compatible with D-10@1.1.0.
 */
export function extractCardFactsV2(
  snapshot: ResolvedDeckSnapshot,
  extractorVersion: string,
): CardFactProfile[] {
  if (!snapshot.cardDataVersion) {
    throw new NodeExecutionError({
      nodeId: "D-10",
      code: "CARD_DATA_VERSION_MISSING",
      severity: "error",
      message: "Card facts require the snapshot card data version.",
    });
  }
  if (!extractorVersion.trim()) {
    throw new NodeExecutionError({
      nodeId: "D-10",
      code: "EXTRACTOR_VERSION_MISSING",
      severity: "error",
      message: "Card facts require an extractor version.",
    });
  }

  // Reuse v1 structural extraction (faces, fallbackFaces, sorting) and upgrade line classification & subtype parsing.
  const base = extractCardFacts(snapshot, extractorVersion);
  const byKey = new Map(
    [...snapshot.commanders, ...snapshot.mainboard].map((card) => [
      `${card.oracleId}:${card.zone}`,
      card,
    ]),
  );

  return base.map((profile) => {
    const raw = byKey.get(`${profile.oracleId}:${profile.zone}`)!;
    return {
      ...profile,
      faces: profile.faces.map((face) => ({
        ...face,
        ...parseTypeLine(face.typeLine),
        abilityLines: faceAbilityLinesV2(raw, face, face.faceIndex),
      })),
    };
  });
}
