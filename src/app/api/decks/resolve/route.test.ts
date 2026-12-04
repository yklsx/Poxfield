import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/decks/resolve/route";

describe("POST /api/decks/resolve", () => {
  it("returns the canonical double-faced card for a front-face import name", async () => {
    const request = new NextRequest("http://localhost/api/decks/resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ names: ["Ojer Kaslem, Deepest Growth"] }),
    });

    const response = await POST(request);
    const body = (await response.json()) as {
      resolved: { inputName: string; found: boolean; card: { name: string } | null }[];
    };

    expect(response.status).toBe(200);
    expect(body.resolved).toEqual([
      {
        inputName: "Ojer Kaslem, Deepest Growth",
        inputKey: "ojer kaslem, deepest growth|||default:latest-released-english-paper@1",
        found: true,
        card: expect.objectContaining({
          name: "Ojer Kaslem, Deepest Growth // Temple of Cultivation",
        }),
      },
    ]);
  });

  it("returns mana production data needed by Tier 0 analysis", async () => {
    const request = new NextRequest("http://localhost/api/decks/resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ names: ["Command Tower"] }),
    });

    const response = await POST(request);
    const body = (await response.json()) as {
      resolved: { found: boolean; card: { produced_mana?: string[] } | null }[];
    };

    expect(body.resolved[0].card?.produced_mana).toEqual(["B", "G", "R", "U", "W"]);
  });
});
