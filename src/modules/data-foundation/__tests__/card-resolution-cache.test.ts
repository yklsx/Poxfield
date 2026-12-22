import { describe, expect, it, vi } from "vitest";
import {
  CardResolutionCache,
  resolutionIdentity,
} from "@/modules/deck-management/card-resolution-cache";

describe("editing card resolution cache", () => {
  it("binds unspecified versions to the active selection policy without changing explicit version identities", () => {
    expect(resolutionIdentity({ name: "Sol Ring" })).toContain(
      "default:latest-released-english-paper@1",
    );
    expect(
      resolutionIdentity({ name: "Sol Ring", setCode: "cmm", collectorNumber: "410" }),
    ).not.toContain("default:");
  });
  it("rejects mixing snapshots without discarding the existing draft's resolved cards", async () => {
    const loader = vi
      .fn()
      .mockResolvedValueOnce({
        map: { "sol ring": { name: "Sol Ring" } },
        missing: [],
        dataVersion: "old",
      })
      .mockResolvedValueOnce({
        map: { forest: { name: "Forest" } },
        missing: [],
        dataVersion: "new",
      });
    const cache = new CardResolutionCache(loader);
    await cache.resolve([{ name: "Sol Ring", quantity: 1 }]);
    await expect(cache.resolve([{ name: "Forest", quantity: 1 }])).rejects.toThrow(
      "version changed",
    );
    expect(cache.read([{ name: "Sol Ring", quantity: 1 }]).map["sol ring"]).toBeDefined();
    expect(cache.read([{ name: "Forest", quantity: 1 }]).complete).toBe(false);
  });
  it("does not request again for quantity, order or zone changes", async () => {
    const loader = vi.fn(async (entries) => ({
      map: Object.fromEntries(
        entries.map((entry: { name: string }) => [entry.name.toLowerCase(), { name: entry.name }]),
      ),
      missing: [],
    }));
    const cache = new CardResolutionCache(loader);
    await cache.resolve([
      { name: "Sol Ring", quantity: 1 },
      { name: "Forest", quantity: 5 },
    ]);
    await cache.resolve([
      { name: "Forest", quantity: 7 },
      { name: "Sol Ring", quantity: 1 },
    ]);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(cache.read([{ name: "Sol Ring", quantity: 2 }]).map["sol ring"].name).toBe("Sol Ring");
  });
  it("only requests added card identities and preserves already loaded cards", async () => {
    const loader = vi.fn(async (entries) => ({
      map: Object.fromEntries(
        entries.map((entry: { name: string }) => [entry.name.toLowerCase(), { name: entry.name }]),
      ),
      missing: [],
    }));
    const cache = new CardResolutionCache(loader);
    await cache.resolve([{ name: "Sol Ring", quantity: 1 }]);
    await cache.resolve([
      { name: "Sol Ring", quantity: 1 },
      { name: "Forest", quantity: 1 },
    ]);
    expect(loader.mock.calls[1][0]).toEqual([{ name: "Forest", quantity: 1 }]);
    expect(cache.read([{ name: "Sol Ring", quantity: 1 }]).map["sol ring"]).toBeDefined();
  });
  it("binds printing identity and keeps failed requests failed until explicit reset", async () => {
    expect(
      resolutionIdentity({ name: "Sol Ring", quantity: 1, setCode: "CMM", collectorNumber: "410" }),
    ).not.toBe(resolutionIdentity({ name: "Sol Ring", quantity: 1 }));
    const loader = vi.fn().mockRejectedValue(new Error("offline"));
    const cache = new CardResolutionCache(loader);
    const entries = [{ name: "Sol Ring", quantity: 1 }];
    await expect(cache.resolve(entries)).rejects.toThrow("offline");
    await expect(cache.resolve(entries)).rejects.toThrow("offline");
    expect(loader).toHaveBeenCalledTimes(1);
    cache.reset();
    await expect(cache.resolve(entries)).rejects.toThrow("offline");
    expect(loader).toHaveBeenCalledTimes(2);
  });
});
