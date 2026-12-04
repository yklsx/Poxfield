import {
  NodeExecutionError,
  type AbilityLineFact,
  type CardFaceFact,
  type CardFaceProfile,
  type CardFactProfile,
  type EvidenceRef,
  type NodeManifest,
  type ResolvedDeckSnapshot,
  type SnapshotCard,
} from "@/lib/workflow/contracts";

export const D10_CARD_FACTS_MANIFEST: NodeManifest = {
  nodeId: "D-10",
  version: "1.1.0",
  kind: "deterministic",
  responsibility: "Extract only explicit printed card facts from a resolved snapshot.",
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
  "Artifact", "Battle", "Conspiracy", "Creature", "Dungeon", "Enchantment",
  "Instant", "Kindred", "Land", "Phenomenon", "Plane", "Planeswalker",
  "Scheme", "Sorcery", "Vanguard",
]);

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

function parseTypeLine(typeLine: string): {
  supertypes: string[];
  cardTypes: string[];
  subtypes: string[];
} {
  const [left = "", right = ""] = typeLine.split(/\s+—\s+/, 2);
  const leftTokens = left.trim().split(/\s+/).filter(Boolean);
  return {
    supertypes: leftTokens.filter((token) => SUPERTYPES.has(token)),
    cardTypes: leftTokens.filter((token) => CARD_TYPES.has(token)),
    subtypes: right.trim() ? right.trim().split(/\s+/).filter(Boolean) : [],
  };
}

function lineKind(line: string, typeLine: string): AbilityLineFact["kind"] {
  if (
    /rather than pay|without paying|alternative cost/i.test(line)
    || /^(?:Bestow|Cleave|Dash|Disturb|Escape|Evoke|Flashback|Foretell|Madness|Miracle|Mutate|Overload|Plot|Prototype|Spectacle)\b/i.test(line)
  ) return "alternative-cost";
  if (/^(?:[^\n—]+\s+—\s+)?(?:When|Whenever|At)\b/i.test(line)) return "triggered";
  if (
    /:/.test(line)
    || /^(?:Cycling|[A-Za-z]+cycling|Channel|Crew|Equip|Forecast|Level up|Ninjutsu|Reconfigure|Reinforce|Scavenge|Transmute|Unearth)\b/i.test(line)
  ) return "activated";
  if (/\b(Instant|Sorcery)\b/.test(typeLine)) return "spell";
  return "static";
}

function abilityLines(card: SnapshotCard, face: CardFaceFact, faceIndex: number): AbilityLineFact[] {
  if (face.oracleText === null || face.oracleText.trim() === "") return [];
  return face.oracleText
    .split(/\r?\n/)
    .map((text, index) => ({ text: text.trim(), index }))
    .filter(({ text }) => text.length > 0)
    .map(({ text, index }) => ({
      lineIndex: index,
      text,
      kind: lineKind(text, face.typeLine),
      evidence: fieldEvidence(card, `face[${faceIndex}].oracleText#line:${index + 1}`, text),
    }));
}

function fallbackFaces(card: SnapshotCard): CardFaceFact[] {
  const typeLines = card.typeLine.split(/\s+\/\/\s+/);
  const oracleTexts = card.oracleText?.split(/\r?\n\/\/\r?\n/) ?? [];
  const names = card.name.split(/\s+\/\/\s+/);
  const manaCosts = card.manaCost?.split(/\s+\/\/\s+/) ?? [];
  const count = Math.max(typeLines.length, oracleTexts.length, names.length, manaCosts.length, 1);
  return Array.from({ length: count }, (_, index) => ({
    name: names[index] ?? card.name,
    manaCost: manaCosts[index] ?? (count === 1 ? card.manaCost : null),
    typeLine: typeLines[index] ?? card.typeLine,
    oracleText: oracleTexts[index] ?? (count === 1 ? card.oracleText : null),
    colors: [...card.colors],
    power: index === 0 ? card.power : null,
    toughness: index === 0 ? card.toughness : null,
    loyalty: index === 0 ? card.loyalty : null,
  }));
}

function faceProfile(card: SnapshotCard, face: CardFaceFact, faceIndex: number): CardFaceProfile {
  const manaSymbols = face.manaCost?.match(/\{[^}]+\}/g) ?? [];
  return {
    ...face,
    colors: [...face.colors],
    faceIndex,
    ...parseTypeLine(face.typeLine),
    manaSymbols,
    hasVariableMana: manaSymbols.some((symbol) => /X/i.test(symbol)),
    hasPhyrexianMana: manaSymbols.some((symbol) => /\/P\}/i.test(symbol)),
    abilityLines: abilityLines(card, face, faceIndex),
  };
}

export function extractCardFacts(
  snapshot: ResolvedDeckSnapshot,
  extractorVersion: string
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

  return [...snapshot.commanders, ...snapshot.mainboard]
    .map((card): CardFactProfile => {
      const faces = card.faceData.length > 0 ? card.faceData : fallbackFaces(card);
      return {
        oracleId: card.oracleId,
        name: card.name,
        quantity: card.quantity,
        zone: card.zone,
        layout: card.layout,
        manaValue: card.manaValue,
        colorIdentity: [...card.colorIdentity],
        producedMana: [...card.producedMana],
        keywords: [...card.keywords],
        extractorVersion,
        cardDataVersion: snapshot.cardDataVersion,
        faces: faces.map((face, faceIndex) => faceProfile(card, face, faceIndex)),
      };
    })
    .sort((left, right) => left.oracleId.localeCompare(right.oracleId) || left.zone.localeCompare(right.zone));
}
