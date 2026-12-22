import { describe, it, expect, vi } from "vitest";
import { importDeckUrl } from "@/modules/deck-management/import/deck-url-importer";
import {
  normalizeMoxfieldPayload,
  MOXFIELD_V2_ENDPOINT_POLICY,
} from "@/modules/deck-management/import/moxfield-importer";
const archidekt = {
  id: 123,
  name: "Fixture deck",
  private: false,
  intentionallySkippedCardData: false,
  customCards: [],
  categories: [
    { name: "Commander", includedInDeck: true },
    { name: "Ramp", includedInDeck: true },
    { name: "Testing", includedInDeck: false },
  ],
  cards: [
    {
      quantity: 1,
      modifier: "Foil",
      categories: ["Commander"],
      card: {
        collectorNumber: "190",
        edition: { editioncode: "2xm" },
        oracleCard: { name: "Atraxa, Praetors' Voice" },
      },
    },
    {
      quantity: 1,
      modifier: "Normal",
      categories: ["Testing", "Ramp"],
      card: {
        collectorNumber: "410",
        edition: { editioncode: "cmm" },
        oracleCard: { name: "Sol Ring" },
      },
    },
  ],
};
describe("one-attempt deck link import", () => {
  it("maps Archidekt's explicit and excluded categories without using its analysis fields", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify(archidekt)));
    const result = await importDeckUrl("https://archidekt.com/decks/123/example", fetcher);
    expect(result.zones.commanders[0]).toMatchObject({
      name: "Atraxa, Praetors' Voice",
      foil: true,
      setCode: "2xm",
      collectorNumber: "190",
    });
    expect(result.zones.maybeboard[0].name).toBe("Sol Ring");
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(result.contentHash).toMatch(/^[a-f0-9]{64}$/);
  });
  it("retains the existing Moxfield five-board normalizer for explicit fixtures", () => {
    const result = normalizeMoxfieldPayload(
      {
        name: "Fixture",
        commanders: { a: { quantity: 1, card: { name: "Atraxa, Praetors' Voice" } } },
        mainboard: { b: { quantity: 1, card: { name: "Sol Ring", set: "cmm", cn: "410" } } },
        companions: { c: { quantity: 1, card: { name: "Jegantha, the Wellspring" } } },
      },
      "abc",
      MOXFIELD_V2_ENDPOINT_POLICY,
    );
    expect(result.companions).toHaveLength(1);
    expect(result.mainboard[0]).toMatchObject({ setCode: "cmm", collectorNumber: "410" });
  });
  it("reads a personal MTGGoldfish export through one declared request", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response("Commander\n1 Atraxa, Praetors' Voice\nDeck\n1 Sol Ring"));
    const result = await importDeckUrl("https://www.mtggoldfish.com/deck/123", fetcher);
    expect(result.zones.commanders).toHaveLength(1);
    expect(result.zones.mainboard).toHaveLength(1);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][1].redirect).toBe("error");
  });
  it.each([
    "https://moxfield.com/decks/abc",
    "https://tappedout.net/mtg-decks/a-deck/",
    "https://deckstats.net/decks/1/123-a-deck",
  ])("requires an explicit user export before any request for %s", async (url) => {
    const fetcher = vi.fn();
    await expect(importDeckUrl(url, fetcher)).rejects.toMatchObject({ code: "EXPORT_REQUIRED" });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each([403, 429, 404])(
    "reports upstream %s without another request or partial result",
    async (status) => {
      const fetcher = vi.fn().mockResolvedValue(new Response("denied", { status }));
      await expect(importDeckUrl("https://archidekt.com/decks/123", fetcher)).rejects.toMatchObject(
        { code: status === 404 ? "NOT_FOUND" : "SOURCE_BLOCKED" },
      );
      expect(fetcher).toHaveBeenCalledTimes(1);
    },
  );
  it("rejects HTML challenges, malformed card records and skipped data", async () => {
    await expect(
      importDeckUrl(
        "https://archidekt.com/decks/123",
        vi.fn().mockResolvedValue(new Response("<!DOCTYPE html><html>Challenge</html>")),
      ),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    for (const payload of [
      { ...archidekt, intentionallySkippedCardData: true },
      { ...archidekt, cards: [{ quantity: 1 }] },
      { ...archidekt, id: 456 },
    ])
      await expect(
        importDeckUrl(
          "https://archidekt.com/decks/123",
          vi.fn().mockResolvedValue(new Response(JSON.stringify(payload))),
        ),
      ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });
  it("validates links before sending any request and does not retry timeouts", async () => {
    const fetcher = vi.fn();
    await expect(importDeckUrl("https://127.0.0.1/private", fetcher)).rejects.toMatchObject({
      code: "INVALID_URL",
    });
    expect(fetcher).not.toHaveBeenCalled();
    fetcher.mockRejectedValue(new DOMException("timeout", "TimeoutError"));
    await expect(importDeckUrl("https://archidekt.com/decks/123", fetcher)).rejects.toMatchObject({
      code: "SOURCE_TIMEOUT",
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
