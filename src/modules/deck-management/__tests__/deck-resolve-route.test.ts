import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { getDb, resolveCardNames } = vi.hoisted(() => ({
  getDb: vi.fn(),
  resolveCardNames: vi.fn(),
}));
vi.mock("@/lib/cards", () => ({ getDb, resolveCardNames }));
import { POST } from "@/app/api/decks/resolve/route";
beforeEach(() => {
  getDb.mockReturnValue({
    prepare: (sql: string) =>
      sql.includes("SELECT value")
        ? { get: () => ({ value: "2.0.0" }) }
        : {
            all: () => [
              { key: "bulk_updated_at", value: "2026-10-26" },
              { key: "cards_content_hash", value: "a".repeat(64) },
              { key: "cards_schema_version", value: "2.0.0" },
              { key: "card_face_policy", value: "scryfall-faces@1" },
              { key: "default_printing_policy", value: "en-paper-standard-recent@1" },
            ],
          },
  });
  resolveCardNames.mockReset();
});

describe("deck resolution route", () => {
  it("rejects non-string names before querying the database", async () => {
    const response = await POST(
      new NextRequest("http://localhost/api/decks/resolve", {
        method: "POST",
        body: JSON.stringify({ names: [42] }),
      }),
    );
    expect(response.status).toBe(400);
    expect(resolveCardNames).not.toHaveBeenCalled();
  });
  it("reports an unavailable database instead of returning all names as missing", async () => {
    getDb.mockReturnValue(null);
    resolveCardNames.mockReturnValue([{ inputName: "Sol Ring", card: null }]);
    const response = await POST(
      new NextRequest("http://localhost/api/decks/resolve", {
        method: "POST",
        body: JSON.stringify({ names: ["Sol Ring"] }),
      }),
    );
    expect(response.status).toBe(503);
  });
  it("binds each result to its requested name", async () => {
    resolveCardNames.mockReturnValue([{ inputName: "Unknown", card: null }]);
    const response = await POST(
      new NextRequest("http://localhost/api/decks/resolve", {
        method: "POST",
        body: JSON.stringify({ names: ["Unknown"] }),
      }),
    );
    expect((await response.json()).resolved).toEqual([
      {
        inputName: "Unknown",
        inputKey: "unknown|||default:latest-released-english-paper@1",
        found: false,
        card: null,
      },
    ]);
  });
});
