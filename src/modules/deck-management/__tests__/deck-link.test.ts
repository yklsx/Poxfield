import { describe, expect, it } from "vitest";
import { parseDeckLink } from "@/modules/deck-management/import/deck-link";
describe("deck link allowlist", () => {
  it.each([
    [
      "  <https://archidekt.com/decks/123/a-deck?utm_source=chat#paper>  ",
      "https://archidekt.com/decks/123",
    ],
    [
      "[My deck](https://www.mtggoldfish.com/deck/visual/123?view=visual)",
      "https://www.mtggoldfish.com/deck/123",
    ],
  ])("normalizes one pasted wrapper around %s", (wrapped, canonical) => {
    expect(parseDeckLink(wrapped)).toEqual(parseDeckLink(canonical));
  });
  it.each([
    "<<https://archidekt.com/decks/123>>",
    "[Deck](<https://archidekt.com/decks/123>)",
    "[One](https://archidekt.com/decks/123) [Two](https://archidekt.com/decks/456)",
    "<https://redirect.example/deck?url=https%3A%2F%2Farchidekt.com%2Fdecks%2F123>",
    "[Deck](https://archidekt.com/decks/123?access=secret)",
    "<https://archidekt.com/decks/123\n>",
  ])("rejects unsupported wrapped input %s", (input) => {
    expect(() => parseDeckLink(input)).toThrow();
  });
  it.each([
    [
      "https://www.moxfield.com/decks/abc_DEF-123?utm_source=chat#paper",
      "moxfield",
      "abc_DEF-123",
      "https://api.moxfield.com/v2/decks/all/abc_DEF-123/",
    ],
    [
      "https://archidekt.com/decks/123/my_deck",
      "archidekt",
      "123",
      "https://archidekt.com/api/decks/123/?format=json",
    ],
    [
      "https://www.mtggoldfish.com/deck/visual/123#paper",
      "mtggoldfish",
      "123",
      "https://www.mtggoldfish.com/deck/download/123",
    ],
    [
      "https://tappedout.net/mtg-decks/my-deck/",
      "tappedout",
      "my-deck",
      "https://tappedout.net/mtg-decks/my-deck/?fmt=txt",
    ],
    [
      "https://deckstats.net/decks/10/123-a-deck/en",
      "deckstats",
      "123",
      "https://deckstats.net/decks/10/123-a-deck?include_comments=1&export_mtgarena=1",
    ],
  ])("maps %s to one declared export endpoint", (input, provider, deckId, endpoint) => {
    expect(parseDeckLink(input)).toMatchObject({ provider, deckId, endpoint });
  });
  it.each([
    "http://moxfield.com/decks/abc",
    "https://moxfield.com.evil.test/decks/abc",
    "https://user:pass@archidekt.com/decks/123",
    "https://archidekt.com:444/decks/123",
    "https://127.0.0.1/decks/123",
    "https://moxfield.com/",
    "https://archidekt.com/decks/123/../../api/private",
    "https://mtggoldfish.com/deck/123?url=http://127.0.0.1",
  ])("rejects unsupported or unsafe URL %s", (input) => {
    expect(() => parseDeckLink(input)).toThrow();
  });
});
