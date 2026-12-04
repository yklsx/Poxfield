export type MtgjsonDeckCard = { count: number; name: string };

export type MtgjsonDeckFile = {
  meta: { date: string; version: string };
  data: {
    code: string;
    name: string;
    releaseDate: string;
    type: string;
    commander: MtgjsonDeckCard[];
    mainBoard: MtgjsonDeckCard[];
    sideBoard: MtgjsonDeckCard[];
  };
};

function countCards(cards: MtgjsonDeckCard[]): number {
  return cards.reduce((total, card) => total + card.count, 0);
}

function assertCards(cards: MtgjsonDeckCard[], section: string): void {
  for (const card of cards) {
    if (!Number.isInteger(card.count) || card.count < 1 || card.name.trim() === "") {
      throw new Error(`${section} contains an invalid card record`);
    }
  }
}

function toDeckFileName(sourceFileName: string): string {
  const slug = sourceFileName
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/_/g, "-")
    .replace(/[^A-Za-z0-9-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();
  if (slug === "") throw new Error("MTGJSON source filename must produce a non-empty slug");
  return `${slug}.txt`;
}

export function convertMtgjsonCommanderDeck(deck: MtgjsonDeckFile, sourceFileName: string) {
  if (deck.data.type !== "Commander Deck") {
    throw new Error(`${sourceFileName} must be Commander Deck, received ${deck.data.type}`);
  }
  assertCards(deck.data.commander, "commander");
  assertCards(deck.data.mainBoard, "mainBoard");
  assertCards(deck.data.sideBoard, "sideBoard");
  if (deck.data.commander.length === 0) {
    throw new Error(`${sourceFileName} must declare at least one commander`);
  }
  if (countCards(deck.data.sideBoard) !== 0) {
    throw new Error(`${sourceFileName} must not contain a sideboard`);
  }

  const commanderCount = countCards(deck.data.commander);
  const totalCardCount = commanderCount + countCards(deck.data.mainBoard);
  if (totalCardCount !== 100) {
    throw new Error(`${sourceFileName} must contain exactly 100 cards, received ${totalCardCount}`);
  }

  const text = [
    "Commander",
    ...deck.data.commander.map((card) => `${card.count} ${card.name}`),
    "",
    "Deck",
    ...deck.data.mainBoard.map((card) => `${card.count} ${card.name}`),
    "",
  ].join("\n");

  return {
    name: deck.data.name,
    fileName: toDeckFileName(sourceFileName),
    text,
    commanderCount,
    totalCardCount,
    dataVersion: deck.meta.version,
    sourceUrl: `https://mtgjson.com/api/v5/decks/${encodeURIComponent(sourceFileName)}.json`,
  };
}
