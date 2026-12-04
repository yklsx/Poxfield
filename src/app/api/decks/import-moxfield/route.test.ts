import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/decks/import-moxfield/route";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GET /api/decks/import-moxfield", () => {
  it("preserves partner commanders, companion, boards and printing metadata", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            name: "Partner deck",
            commanders: {
              first: {
                quantity: 1,
                boardType: "commanders",
                card: { name: "Tymna the Weaver", set: "cmr", cn: "537" },
                finish: "foil",
                categories: ["Commander"],
              },
              second: {
                quantity: 1,
                boardType: "commanders",
                card: { name: "Kraum, Ludevic's Opus", set: "c16", cn: "34" },
              },
            },
            companions: {
              companion: {
                quantity: 1,
                boardType: "companions",
                card: { name: "Lurrus of the Dream-Den", set: "iko", cn: "226" },
                categories: ["Companion"],
              },
            },
            mainboard: {
              solRing: {
                quantity: 1,
                boardType: "mainboard",
                card: { name: "Sol Ring" },
              },
            },
            sideboard: {
              pyroblast: {
                quantity: 1,
                boardType: "sideboard",
                card: { name: "Pyroblast" },
              },
            },
            maybeboard: {
              brainstorm: {
                quantity: 1,
                boardType: "maybeboard",
                card: { name: "Brainstorm" },
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
    );
    const request = new NextRequest(
      "http://localhost/api/decks/import-moxfield?url=https%3A%2F%2Fmoxfield.com%2Fdecks%2FTqCtDqs2EEWmnFVuiIub5w"
    );

    const response = await GET(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({
      name: "Partner deck",
      source: {
        kind: "moxfield",
        deckId: "TqCtDqs2EEWmnFVuiIub5w",
        endpointVersion: "v2",
      },
      entries: [
        {
          name: "Tymna the Weaver",
          quantity: 1,
          board: "commander",
          setCode: "cmr",
          collectorNumber: "537",
          foil: true,
          categories: ["Commander"],
        },
        {
          name: "Kraum, Ludevic's Opus",
          quantity: 1,
          board: "commander",
          setCode: "c16",
          collectorNumber: "34",
          foil: false,
          categories: [],
        },
        {
          name: "Sol Ring",
          quantity: 1,
          board: "mainboard",
          setCode: null,
          collectorNumber: null,
          foil: false,
          categories: [],
        },
        {
          name: "Pyroblast",
          quantity: 1,
          board: "sideboard",
          setCode: null,
          collectorNumber: null,
          foil: false,
          categories: [],
        },
        {
          name: "Brainstorm",
          quantity: 1,
          board: "maybeboard",
          setCode: null,
          collectorNumber: null,
          foil: false,
          categories: [],
        },
        {
          name: "Lurrus of the Dream-Den",
          quantity: 1,
          board: "companion",
          setCode: "iko",
          collectorNumber: "226",
          foil: false,
          categories: ["Companion"],
        },
      ],
      commanders: [
        {
          name: "Tymna the Weaver",
          quantity: 1,
          setCode: "cmr",
          collectorNumber: "537",
          foil: true,
          categories: ["Commander"],
        },
        {
          name: "Kraum, Ludevic's Opus",
          quantity: 1,
          setCode: "c16",
          collectorNumber: "34",
          foil: false,
          categories: [],
        },
      ],
      mainboard: [{
        name: "Sol Ring",
        quantity: 1,
        setCode: null,
        collectorNumber: null,
        foil: false,
        categories: [],
      }],
      sideboard: [{
        name: "Pyroblast",
        quantity: 1,
        setCode: null,
        collectorNumber: null,
        foil: false,
        categories: [],
      }],
      maybeboard: [{
        name: "Brainstorm",
        quantity: 1,
        setCode: null,
        collectorNumber: null,
        foil: false,
        categories: [],
      }],
      companions: [{
        name: "Lurrus of the Dream-Den",
        quantity: 1,
        setCode: "iko",
        collectorNumber: "226",
        foil: false,
        categories: ["Companion"],
      }],
    });
  });

  it("rejects malformed upstream payloads instead of dropping invalid cards", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      name: "Malformed",
      mainboard: { invalid: { quantity: 0, card: {} } },
    }), { status: 200, headers: { "Content-Type": "application/json" } })));

    const response = await GET(new NextRequest(
      "http://localhost/api/decks/import-moxfield?url=https%3A%2F%2Fmoxfield.com%2Fdecks%2FTqCtDqs2EEWmnFVuiIub5w"
    ));

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "moxfield returned an invalid deck payload" });
  });

  it("does not retry or use a fallback endpoint after a 403", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 403 }));
    vi.stubGlobal("fetch", fetcher);

    const response = await GET(new NextRequest(
      "http://localhost/api/decks/import-moxfield?url=https%3A%2F%2Fmoxfield.com%2Fdecks%2FTqCtDqs2EEWmnFVuiIub5w"
    ));

    expect(response.status).toBe(502);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(await response.json()).toEqual({ error: "moxfield returned 403" });
  });

  it("rejects lookalike hosts without making an upstream request", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);

    const response = await GET(new NextRequest(
      "http://localhost/api/decks/import-moxfield?url=https%3A%2F%2Fmoxfield.com.example%2Fdecks%2Fabc"
    ));

    expect(response.status).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
