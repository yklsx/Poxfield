import { describe, expect, it, vi } from "vitest";
import {
  loadCardPrintings,
  type PrintingRepository,
} from "@/legacy/data-foundation/card-printings";
const raw = {
  id: "print-a",
  oracle_id: "oracle-a",
  name: "Sol Ring",
  set: "cmm",
  set_name: "Commander Masters",
  collector_number: "410",
  rarity: "uncommon",
  artist: "Artist",
  colors: [],
  legalities: { commander: "legal" },
  image_uris: {
    normal: "https://cards.scryfall.io/normal/front/a.jpg",
    small: "https://cards.scryfall.io/small/front/a.jpg",
    art_crop: "https://cards.scryfall.io/art_crop/front/a.jpg",
  },
};
const requests = [
  {
    key: "sol ring|cmm|410",
    oracleId: "oracle-a",
    identifier: { set: "cmm", collector_number: "410" },
  },
];
const repository = (): PrintingRepository => {
  const values = new Map<string, unknown>();
  return {
    get: (key) => values.get(key),
    put: (key, value) => {
      values.set(key, value);
    },
  };
};
describe("printing cache and image identity", () => {
  it.each([false, true])(
    "maps two identifiers for one printing even when response duplicates are %s",
    async (duplicates) => {
      const mixed = [
        { key: "default", oracleId: "oracle-a", identifier: { id: "print-a" } },
        {
          key: "explicit",
          oracleId: "oracle-a",
          identifier: { set: "cmm", collector_number: "410" },
        },
        { key: "set-name", oracleId: "oracle-a", identifier: { name: "Sol Ring", set: "cmm" } },
      ];
      const fetcher = vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ data: duplicates ? [raw, raw, raw] : [raw], not_found: [] }),
          ),
        );
      const values = await loadCardPrintings(mixed, repository(), fetcher);
      expect(values.map((value) => value.printing.id)).toEqual(["print-a", "print-a", "print-a"]);
      expect(fetcher).toHaveBeenCalledTimes(1);
    },
  );
  it.each([{ id: "wrong-print" }, { set: "blc", collector_number: "129" }])(
    "rejects a fresh same-Oracle cache with wrong requested identity %j",
    async (identifier) => {
      const repo = repository();
      await loadCardPrintings(
        requests,
        repo,
        vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [raw], not_found: [] }))),
      );
      const fetcher = vi.fn();
      await expect(
        loadCardPrintings([{ ...requests[0], identifier }], repo, fetcher),
      ).rejects.toThrow(/identity/i);
      expect(fetcher).not.toHaveBeenCalled();
    },
  );
  it("does not serve stale data after a refresh failure and rejects corrupt cache records", async () => {
    const valid = {
      schemaVersion: "CardPrinting@1",
      oracleId: "oracle-a",
      printing: {
        id: "print-a",
        setCode: "cmm",
        setName: "Commander Masters",
        collectorNumber: "410",
        rarity: "uncommon",
        artist: null,
        fetchedAt: "2000-01-01T00:00:00Z",
      },
      image_normal: raw.image_uris.normal,
      image_small: raw.image_uris.small,
      image_art_crop: raw.image_uris.art_crop,
      colors: [],
      legal_commander: true,
    };
    const fetcher = vi.fn().mockResolvedValue(new Response("offline", { status: 503 }));
    await expect(
      loadCardPrintings(requests, { get: () => valid, put: vi.fn() }, fetcher),
    ).rejects.toThrow(/503/);
    const offline = vi.fn();
    await expect(
      loadCardPrintings(requests, { get: () => ({ ...valid, colors: 42 }), put: vi.fn() }, offline),
    ).rejects.toThrow();
    expect(offline).not.toHaveBeenCalled();
  });
  it("freezes the set and images from the same printing and reuses a fresh cache", async () => {
    const repo = repository();
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ data: [raw], not_found: [] })));
    const first = await loadCardPrintings(requests, repo, fetcher);
    expect(first[0].printing.setCode).toBe("cmm");
    expect(first[0].image_normal).toBe(raw.image_uris.normal);
    await loadCardPrintings(requests, repo, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("rejects wrong Oracle identity and never caches a mismatched printing", async () => {
    const repo = { get: vi.fn(), put: vi.fn() };
    await expect(
      loadCardPrintings(
        requests,
        repo,
        vi
          .fn()
          .mockResolvedValue(
            new Response(JSON.stringify({ data: [{ ...raw, oracle_id: "wrong" }], not_found: [] })),
          ),
      ),
    ).rejects.toThrow(/identity/i);
    expect(repo.put).not.toHaveBeenCalled();
  });
  it("rejects HTTP failure without a retry or a stale-cache replacement", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response("offline", { status: 503 }));
    await expect(loadCardPrintings(requests, repository(), fetcher)).rejects.toThrow(/503/);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
