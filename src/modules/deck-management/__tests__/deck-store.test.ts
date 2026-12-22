import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Deck } from "@/lib/deck";

const { getMock, setMock, updateMock } = vi.hoisted(() => ({
  getMock: vi.fn(),
  setMock: vi.fn(),
  updateMock: vi.fn(),
}));

vi.mock("idb-keyval", () => ({ get: getMock, set: setMock, update: updateMock }));

import {
  createEmptyDeck,
  createMoxfieldDeck,
  deleteDeck,
  listDecks,
  saveDeck,
} from "@/modules/deck-management/deck-store";
import * as store from "@/modules/deck-management/deck-store";

beforeEach(() => {
  getMock.mockReset();
  setMock.mockReset();
  updateMock.mockReset();
});

describe("deck storage compatibility", () => {
  it("refuses partial input and keeps every zone in a validated local import", () => {
    expect(store).toHaveProperty("createImportedDeck");
    const create = (
      store as unknown as { createImportedDeck: (input: unknown, options?: unknown) => Deck }
    ).createImportedDeck;
    const zones = {
      commanders: [{ name: "Commander", quantity: 1 }],
      mainboard: [{ name: "Sol Ring", quantity: 1, setCode: "cmm", collectorNumber: "410" }],
      sideboard: [],
      maybeboard: [{ name: "Forest", quantity: 2 }],
      companions: [],
    };
    expect(() => create({ zones, issues: [{ line: 3, reason: "Bad row" }] })).toThrow();
    const deck = create(
      { name: "Imported", zones, issues: [], warnings: [], format: "csv" },
      { source: "file", fileName: "deck.csv" },
    );
    expect(deck).toMatchObject({
      source: "file",
      mainboard: zones.mainboard,
      maybeboard: zones.maybeboard,
      importSource: { format: "csv", fileName: "deck.csv" },
    });
  });
  it("does not lose an independent save when deleting another deck", async () => {
    const original = createEmptyDeck("Remove me");
    let stored: Deck[] = [original];
    getMock.mockImplementation(async () => structuredClone(stored));
    setMock.mockImplementation(async (_key, decks: Deck[]) => {
      stored = decks;
    });
    updateMock.mockImplementation(async (_key, updater: (value: Deck[]) => Deck[]) => {
      await Promise.resolve();
      stored = updater(stored);
    });
    await Promise.all([saveDeck(createEmptyDeck("Keep me")), deleteDeck(original.id)]);
    expect(stored.map(({ name }) => name)).toEqual(["Keep me"]);
  });
  it("does not mutate previously read data when a write fails", async () => {
    const original = createEmptyDeck("Original");
    const stored = [original];
    getMock.mockResolvedValue(stored);
    setMock.mockRejectedValue(new Error("Storage full"));
    updateMock.mockRejectedValue(new Error("Storage full"));
    await expect(saveDeck({ ...original, name: "Unsaved" })).rejects.toThrow("Storage full");
    expect(stored[0].name).toBe("Original");
  });
  it("keeps both decks when independent saves overlap", async () => {
    let stored: Deck[] = [];
    getMock.mockImplementation(async () => structuredClone(stored));
    setMock.mockImplementation(async (_key, decks: Deck[]) => {
      stored = decks;
    });
    updateMock.mockImplementation(async (_key, updater: (value: Deck[]) => Deck[]) => {
      await Promise.resolve();
      stored = updater(stored);
    });
    await Promise.all([saveDeck(createEmptyDeck("First")), saveDeck(createEmptyDeck("Second"))]);
    expect(stored.map(({ name }) => name).sort()).toEqual(["First", "Second"]);
  });
  it("initializes the companion zone for new decks", () => {
    expect(createEmptyDeck("New deck").companions).toEqual([]);
  });

  it("normalizes the missing companion zone in legacy stored decks", async () => {
    const legacyDeck = {
      id: "legacy",
      name: "Legacy deck",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      commanders: [],
      mainboard: [],
      sideboard: [],
      maybeboard: [],
      source: "manual",
    } as Deck;
    getMock.mockResolvedValue([legacyDeck]);

    const [stored] = await listDecks();

    expect(stored.companions).toEqual([]);
  });

  it("keeps imported companions in their own persisted zone", () => {
    const deck = createMoxfieldDeck({
      name: "Companion deck",
      commanders: [{ name: "Sisay, Weatherlight Captain", quantity: 1 }],
      mainboard: [{ name: "Sol Ring", quantity: 1 }],
      sideboard: [{ name: "Pyroblast", quantity: 1 }],
      maybeboard: [{ name: "Brainstorm", quantity: 1 }],
      companions: [
        {
          name: "Jegantha, the Wellspring",
          quantity: 1,
          setCode: "iko",
          collectorNumber: "222",
          foil: false,
          categories: ["Companion"],
        },
      ],
    });

    expect(deck.companions).toEqual([
      expect.objectContaining({
        name: "Jegantha, the Wellspring",
        setCode: "iko",
      }),
    ]);
    expect(deck.commanders.map(({ name }) => name)).not.toContain("Jegantha, the Wellspring");
    expect(deck.mainboard.map(({ name }) => name)).not.toContain("Jegantha, the Wellspring");
    expect(deck.source).toBe("moxfield");
  });
});
