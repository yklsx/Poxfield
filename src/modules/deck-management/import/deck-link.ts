export type DeckProvider = "moxfield" | "archidekt" | "mtggoldfish" | "tappedout" | "deckstats";
export const DECK_SOURCE_POLICY_VERSION = "deck-import-sources@1";
export const DECK_SOURCE_ACCESS: Record<
  DeckProvider,
  { mode: "direct" | "manual"; message: string }
> = {
  archidekt: {
    mode: "direct",
    message: "Public deck API. Import a deck you own or have permission to use.",
  },
  mtggoldfish: {
    mode: "direct",
    message: "Personal, non-commercial deck export. Keep this copy local.",
  },
  moxfield: {
    mode: "manual",
    message:
      "Import this source from an exported decklist. Open the deck, choose More → Export → Copy for Moxfield, then paste it here.",
  },
  tappedout: {
    mode: "manual",
    message:
      "Import this source from an exported decklist. Use the source site's Download / Export menu, then paste or upload the file.",
  },
  deckstats: {
    mode: "manual",
    message:
      "Import this source from an exported decklist. Use the source site's Download menu, then paste or upload the file.",
  },
};
export type DeckLink = {
  provider: DeckProvider;
  deckId: string;
  url: string;
  endpoint: string;
};
export function parseDeckLink(input: string): DeckLink {
  if (input.length > 2048) throw new Error("Use a deck URL of at most 2,048 characters.");
  const text = input.trim();
  const wrapped = /^<([^<>\s]+)>$/.exec(text) ?? /^\[[^\[\]\r\n]*\]\(([^()<>\s]+)\)$/.exec(text);
  const url = new URL(wrapped?.[1] ?? text);
  if (url.protocol !== "https:" || url.port || url.username || url.password)
    throw new Error("Use an HTTPS deck URL without credentials or a custom port.");
  if (
    [...url.searchParams.keys()].some(
      (key) => !/^utm_|^(?:lng|language|view|sort|fbclid)$/i.test(key),
    )
  )
    throw new Error("Use the public deck page URL without export or access parameters.");
  const host = url.hostname.replace(/^www\./, ""),
    path = url.pathname;
  let match: RegExpMatchArray | null;
  if (host === "moxfield.com" && (match = path.match(/^\/decks\/([a-z0-9_-]{3,128})\/?$/i))) {
    const deckId = match[1];
    return {
      provider: "moxfield",
      deckId,
      url: `https://moxfield.com/decks/${deckId}`,
      endpoint: `https://api.moxfield.com/v2/decks/all/${deckId}/`,
    };
  }
  if (host === "archidekt.com" && (match = path.match(/^\/decks\/([1-9]\d*)(?:\/[^/]+)?\/?$/))) {
    const deckId = match[1];
    return {
      provider: "archidekt",
      deckId,
      url: `https://archidekt.com/decks/${deckId}`,
      endpoint: `https://archidekt.com/api/decks/${deckId}/?format=json`,
    };
  }
  if (
    host === "mtggoldfish.com" &&
    (match = path.match(/^\/deck\/(?:visual\/|download\/)?([1-9]\d*)\/?$/))
  ) {
    const deckId = match[1];
    return {
      provider: "mtggoldfish",
      deckId,
      url: `https://www.mtggoldfish.com/deck/${deckId}`,
      endpoint: `https://www.mtggoldfish.com/deck/download/${deckId}`,
    };
  }
  if (host === "tappedout.net" && (match = path.match(/^\/mtg-decks\/([a-z0-9_-]+)\/?$/i))) {
    const deckId = match[1];
    return {
      provider: "tappedout",
      deckId,
      url: `https://tappedout.net/mtg-decks/${deckId}/`,
      endpoint: `https://tappedout.net/mtg-decks/${deckId}/?fmt=txt`,
    };
  }
  if (
    host === "deckstats.net" &&
    (match = path.match(
      /^\/decks\/(?:(\d+)\/)?([1-9]\d*)(-[a-z0-9_-]+)?(?:\/(?:en|de|fr|es|it|pt))?\/?$/i,
    ))
  ) {
    const deckId = match[2],
      canonical = `https://deckstats.net/decks/${match[1] ? `${match[1]}/` : ""}${deckId}${match[3] ?? ""}`;
    return {
      provider: "deckstats",
      deckId,
      url: canonical,
      endpoint: `${canonical}?include_comments=1&export_mtgarena=1`,
    };
  }
  throw new Error(
    "Supported deck links: Moxfield, Archidekt, MTGGoldfish, TappedOut and Deckstats.",
  );
}
