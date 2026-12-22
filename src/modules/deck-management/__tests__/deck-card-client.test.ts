import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveEntries } from "@/modules/deck-management/deck-cards";
import { resolutionIdentity } from "@/modules/deck-management/card-resolution-cache";
afterEach(() => vi.unstubAllGlobals());
describe("deck resolution snapshot binding", () => {
  it("rejects a data switch between batches", async () => {
    let call = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url, options) => {
        const { printings } = JSON.parse(options.body);
        return {
          ok: true,
          json: async () => ({
            schemaVersion: "DeckCardResolution@3",
            dataVersion: ++call === 1 ? "old" : "new",
            resolved: printings.map((entry: { name: string }) => ({
              inputName: entry.name,
              inputKey: resolutionIdentity(entry),
              found: false,
              card: null,
            })),
          }),
        };
      }),
    );
    await expect(
      resolveEntries(
        Array.from({ length: 76 }, (_, index) => ({ name: `Card ${index}`, quantity: 1 })),
      ),
    ).rejects.toThrow("version changed");
  });
});
