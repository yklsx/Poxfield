import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";
afterEach(() => vi.unstubAllGlobals());
const request = (body: unknown) => new Request("http://localhost/api/decks/import", { method: "POST", body: JSON.stringify(body) });
describe("deck URL import route", () => {
  it("imports a wrapped URL through the same fixed endpoint once", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response("Deck\n1 Sol Ring"));
    vi.stubGlobal("fetch", fetcher);
    const response = await POST(request({ url: "[My deck](https://mtggoldfish.com/deck/visual/123)" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      url: "https://www.mtggoldfish.com/deck/123",
      sourcePolicyVersion: "deck-import-sources@1",
      zones: { mainboard: [{ name: "Sol Ring", quantity: 1 }] },
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(
      "https://www.mtggoldfish.com/deck/download/123",
      expect.objectContaining({ redirect: "error" }),
    );
  });
  it("still requires a user export for a wrapped Moxfield URL", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const response = await POST(request({ url: "<https://moxfield.com/decks/abc>" }));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "EXPORT_REQUIRED" });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("rejects a wrapped redirector before network access", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const response = await POST(request({ url: "[Deck](https://redirect.example/?url=https%3A%2F%2Farchidekt.com%2Fdecks%2F123)" }));
    expect(response.status).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("rejects an invalid URL before network access", async () => { const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher); expect((await POST(request({ url: "https://127.0.0.1/private" }))).status).toBe(400); expect(fetcher).not.toHaveBeenCalled(); });
  it("exposes source-blocked errors without storing or substituting data", async () => { const fetcher = vi.fn().mockResolvedValue(new Response("blocked", { status: 403 })); vi.stubGlobal("fetch", fetcher); const response = await POST(request({ url: "https://archidekt.com/decks/123" })); expect(response.status).toBe(502); expect(await response.json()).toMatchObject({ code: "SOURCE_BLOCKED", error: expect.stringContaining("Upload file") }); expect(fetcher).toHaveBeenCalledTimes(1); });
  it("rejects malformed and oversized input bodies", async () => { expect((await POST(new Request("http://localhost", { method: "POST", body: "{" }))).status).toBe(400); expect((await POST(request({ url: "x".repeat(5000) }))).status).toBe(413); });
});
