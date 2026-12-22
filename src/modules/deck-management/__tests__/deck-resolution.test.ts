import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveEntries } from "@/modules/deck-management/deck-cards";

afterEach(() => vi.unstubAllGlobals());
describe("strict workbench card resolution", () => {
  it("rejects a truncated response instead of treating it as a missing card", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            schemaVersion: "DeckCardResolution@3",
            dataVersion: "test-version",
            resolved: [],
          }),
        ),
      ),
    );
    await expect(resolveEntries([{ name: "Sol Ring", quantity: 1 }])).rejects.toThrow();
  });
  it("rejects a found result without its card facts", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ resolved: [{ inputName: "Sol Ring", found: true, card: null }] }),
          ),
        ),
    );
    await expect(resolveEntries([{ name: "Sol Ring", quantity: 1 }])).rejects.toThrow();
  });
  it("rejects reordered identities instead of assigning another request's result", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            schemaVersion: "DeckCardResolution@3",
            dataVersion: "test-version",
            resolved: [
              {
                inputName: "Forest",
                inputKey: "forest|||default:latest-released-english-paper@1",
                found: false,
                card: null,
              },
            ],
          }),
        ),
      ),
    );
    await expect(resolveEntries([{ name: "Sol Ring", quantity: 1 }])).rejects.toThrow(/identity/);
  });
  it("keeps a correctly bound unknown name visible as missing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            schemaVersion: "DeckCardResolution@3",
            dataVersion: "test-version",
            resolved: [
              {
                inputName: "Unknown card",
                inputKey: "unknown card|||default:latest-released-english-paper@1",
                found: false,
                card: null,
              },
            ],
          }),
        ),
      ),
    );
    await expect(resolveEntries([{ name: "Unknown card", quantity: 1 }])).resolves.toEqual({
      map: {},
      missing: ["Unknown card"],
      dataVersion: "test-version",
    });
  });
});
