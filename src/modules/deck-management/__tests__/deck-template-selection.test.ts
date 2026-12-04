import { describe, expect, it } from "vitest";
import type { LoadedDeckCorpusEntry } from "@/lib/deck-corpus";
import { selectOfficialTemplateDecks } from "@/modules/deck-management/deck-template-selection";

function entry(
  id: string,
  kind: LoadedDeckCorpusEntry["origin"]["kind"],
): LoadedDeckCorpusEntry {
  return {
    id,
    name: id,
    format: "commander",
    deckFile: `decks/${id}.txt`,
    visibility: "public",
    split: "development",
    tags: [],
    origin: {
      kind,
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

describe("deck template selection", () => {
  it("only exposes official preconstructed decks as templates", () => {
    const official = entry("official", "official-precon");
    const community = entry("community", "community-submitted");
    const tournament = entry("tournament", "tournament");

    expect(selectOfficialTemplateDecks([official, community, tournament]).map((deck) => deck.id))
      .toEqual(["official"]);
  });
});
