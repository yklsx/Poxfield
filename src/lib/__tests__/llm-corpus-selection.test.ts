import { describe, expect, it } from "vitest";
import type { LoadedDeckCorpusEntry } from "@/lib/deck-corpus";
import { selectCorpusEntriesForLlm } from "@/lib/llm-corpus-selection";

function entry(id: string, visibility: "public" | "private"): LoadedDeckCorpusEntry {
  return {
    id,
    name: id,
    format: "commander",
    deckFile: `decks/${id}.txt`,
    visibility,
    split: "development",
    tags: [],
    origin: {
      kind: visibility === "public" ? "official-precon" : "community-submitted",
      provider: "fixture",
      sourceUrl: "fixture://deck",
      retrievedAt: "2026-08-25T00:00:00.000Z",
      dataVersion: "fixture-v1",
      license: "test",
    },
    expected: {
      commanderCount: 1,
      totalCardCount: 100,
      unresolvedCardCount: 0,
    },
    text: "Commander\n1 Test Commander\nDeck\n99 Test Card",
    parsed: { commanders: [], mainboard: [], sideboard: [], maybeboard: [], unparsed: [] },
    cardCount: 100,
  };
}

describe("LLM Corpus selection", () => {
  it("allows every requested repository Corpus deck regardless of visibility", () => {
    const publicDeck = entry("official", "public");
    const privateDeck = entry("community", "private");

    expect(
      selectCorpusEntriesForLlm([publicDeck, privateDeck], ["official", "community"])
        .map((deck) => deck.id),
    ).toEqual(["official", "community"]);
  });

  it("still rejects IDs that are not present in the repository Corpus", () => {
    expect(() => selectCorpusEntriesForLlm([entry("official", "public")], ["missing"]))
      .toThrowError("Unknown Corpus entry missing.");
  });
});
