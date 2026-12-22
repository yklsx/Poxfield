import { describe, expect, it, vi } from "vitest";
import {
  importMoxfieldDeck,
  MoxfieldImportError,
  type MoxfieldEndpointPolicy,
} from "@/modules/deck-management/import/moxfield-importer";

const v3Policy: MoxfieldEndpointPolicy = {
  version: "v3",
  endpoint: "https://api.moxfield.com/v3/decks/",
  timeoutMs: 25,
};

describe("importMoxfieldDeck", () => {
  it("uses the declared endpoint exactly once", async () => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          name: "V3 deck",
          boards: {
            commanders: {
              commander: { quantity: 1, card: { name: "Atraxa, Praetors' Voice" } },
            },
            mainboard: {
              ring: { quantity: 1, card: { name: "Sol Ring" } },
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const result = await importMoxfieldDeck(
      "https://www.moxfield.com/decks/abc_DEF-123",
      fetcher,
      v3Policy,
    );

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toBe("https://api.moxfield.com/v3/decks/abc_DEF-123");
    expect(result.source.endpointVersion).toBe("v3");
  });

  it("classifies an aborted request as a timeout without retrying", async () => {
    const fetcher = vi.fn().mockRejectedValue(new DOMException("aborted", "AbortError"));

    await expect(
      importMoxfieldDeck("https://moxfield.com/decks/abc", fetcher, v3Policy),
    ).rejects.toMatchObject({ code: "UPSTREAM_TIMEOUT" } satisfies Partial<MoxfieldImportError>);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("rejects malformed JSON as an invalid response", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response("not-json", { status: 200 }));

    await expect(
      importMoxfieldDeck("https://moxfield.com/decks/abc", fetcher, v3Policy),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" } satisfies Partial<MoxfieldImportError>);
  });
});
