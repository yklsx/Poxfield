import { describe, expect, it } from "vitest";
import * as deckDomain from "@/lib/deck";
import type { Deck } from "@/lib/deck";

type DeckOperations = {
  addCardToZone: (deck: Deck, zone: "mainboard" | "sideboard" | "maybeboard", name: string) => Deck;
  addMainboardCard: (deck: Deck, name: string) => Deck;
  moveToCommandZone: (deck: Deck, name: string) => Deck;
  moveToMainboard: (deck: Deck, name: string) => Deck;
  setEntryQuantity: (
    deck: Deck,
    zone: "commanders" | "mainboard" | "sideboard" | "maybeboard",
    name: string,
    quantity: number,
  ) => Deck;
};

const missingOperation = (deck: Deck) => deck;
const operations = deckDomain as unknown as Partial<DeckOperations>;
const addCardToZone = operations.addCardToZone ?? ((deck) => deck);
const addMainboardCard = operations.addMainboardCard ?? missingOperation;
const moveToCommandZone = operations.moveToCommandZone ?? missingOperation;
const moveToMainboard = operations.moveToMainboard ?? missingOperation;
const setEntryQuantity = operations.setEntryQuantity ?? missingOperation;

const baseDeck: Deck = {
  id: "deck-1",
  name: "Gates",
  createdAt: "2026-08-17T00:00:00.000Z",
  updatedAt: "2026-08-17T00:00:00.000Z",
  source: "text",
  commanders: [],
  mainboard: [
    { name: "Nine-Fingers Keene", quantity: 1 },
    { name: "Forest", quantity: 3 },
  ],
  sideboard: [],
  maybeboard: [],
};

describe("deck editing operations", () => {
  it("moves one card from the mainboard into the command zone", () => {
    const result = moveToCommandZone(baseDeck, "Nine-Fingers Keene");

    expect(result.commanders).toEqual([{ name: "Nine-Fingers Keene", quantity: 1 }]);
    expect(result.mainboard).toEqual([{ name: "Forest", quantity: 3 }]);
  });

  it("moves a commander back into the mainboard", () => {
    const withCommander: Deck = {
      ...baseDeck,
      commanders: [{ name: "Nine-Fingers Keene", quantity: 1 }],
      mainboard: [{ name: "Forest", quantity: 3 }],
    };

    const result = moveToMainboard(withCommander, "Nine-Fingers Keene");

    expect(result.commanders).toEqual([]);
    expect(result.mainboard).toContainEqual({ name: "Nine-Fingers Keene", quantity: 1 });
  });

  it("updates a quantity and removes the entry at zero", () => {
    const updated = setEntryQuantity(baseDeck, "mainboard", "Forest", 5);
    const removed = setEntryQuantity(updated, "mainboard", "Forest", 0);

    expect(updated.mainboard).toContainEqual({ name: "Forest", quantity: 5 });
    expect(removed.mainboard.some((entry) => entry.name === "Forest")).toBe(false);
  });

  it("adds a new card and increments an existing card case-insensitively", () => {
    const withSolRing = addMainboardCard(baseDeck, "Sol Ring");
    const withForest = addMainboardCard(withSolRing, "forest");

    expect(withSolRing.mainboard).toContainEqual({ name: "Sol Ring", quantity: 1 });
    expect(withForest.mainboard).toContainEqual({ name: "Forest", quantity: 4 });
  });

  it("adds, updates, and removes cards in sideboard and maybeboard zones", () => {
    const withSideboard = addCardToZone(baseDeck, "sideboard", "Pyroblast");
    const withMaybeboard = addCardToZone(withSideboard, "maybeboard", "Brainstorm");
    const incremented = setEntryQuantity(withMaybeboard, "sideboard", "Pyroblast", 2);
    const removed = setEntryQuantity(incremented, "maybeboard", "Brainstorm", 0);

    expect(incremented.sideboard).toEqual([{ name: "Pyroblast", quantity: 2 }]);
    expect(removed.maybeboard).toEqual([]);
  });
});
