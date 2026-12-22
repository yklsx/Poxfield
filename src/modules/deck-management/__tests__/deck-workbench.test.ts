import { describe, expect, it } from "vitest";
import type { Deck } from "@/lib/deck";
import type { ResolvedCard } from "@/modules/deck-management/deck-cards";
import {
  applyZoneText,
  canLeadDeck,
  groupEntries,
  moveEntry,
  parseWorkbenchText,
  serializeDeck,
  replaceEntryPrinting,
} from "@/modules/deck-management/deck-workbench";
import type { PrintingOption } from "@/modules/data-foundation/printing-selection";
import { addCardToZone } from "@/lib/deck";

const deck: Deck = {
  id: "workbench",
  name: "Local deck",
  source: "text",
  createdAt: "2026-10-27",
  updatedAt: "2026-10-27",
  commanders: [{ name: "Anikthea, Hand of Erebos", quantity: 1 }],
  mainboard: [
    { name: "Sol Ring", quantity: 1, setCode: "cmm", categories: ["Ramp"] },
    { name: "Forest", quantity: 8 },
  ],
  sideboard: [{ name: "Path to Exile", quantity: 1 }],
  maybeboard: [],
  companions: [{ name: "Jegantha, the Wellspring", quantity: 1 }],
};
const sol = {
  name: "Sol Ring",
  type_line: "Artifact",
  cmc: 1,
  colors: [],
  color_identity: [],
  oracle_text: "{T}: Add {C}{C}.",
  legal_commander: true,
} as unknown as ResolvedCard;

describe("workbench text and editing", () => {
  it("adds exactly one card when multiple printing entries have the same name", () => {
    const original = {
      ...deck,
      mainboard: [
        { name: "Forest", quantity: 2, setCode: "one" },
        { name: "Forest", quantity: 3, setCode: "dmu" },
      ],
    };
    expect(
      addCardToZone(original, "mainboard", "Forest").mainboard.map((entry) => entry.quantity),
    ).toEqual([3, 3]);
  });
  it("keeps a selected exact printing during quantity-only bulk edits and zone moves", () => {
    const entry = {
      name: "Sol Ring",
      quantity: 1,
      setCode: "cmm",
      collectorNumber: "410",
      printingId: "exact-id",
      categories: ["Ramp"],
    };
    const original = { ...deck, mainboard: [entry] };
    expect(applyZoneText(original, "mainboard", "2 Sol Ring (CMM) 410").mainboard[0]).toEqual({
      ...entry,
      quantity: 2,
    });
    expect(moveEntry(original, "mainboard", "maybeboard", "Sol Ring").maybeboard[0]).toEqual(entry);
  });
  it("merges an explicitly selected printing without losing cards or tags and blocks mixed finish loss", () => {
    const original = {
      ...deck,
      mainboard: [
        { name: "Sol Ring", quantity: 1, categories: ["Ramp"] },
        {
          name: "Sol Ring",
          quantity: 2,
          printingId: "chosen",
          setCode: "who",
          collectorNumber: "245",
          categories: ["Favorite"],
        },
      ],
    };
    const option = {
      id: "chosen",
      oracleId: "oracle",
      setCode: "who",
      collectorNumber: "245",
    } as PrintingOption;
    const next = replaceEntryPrinting(
      original,
      "mainboard",
      "sol ring|||default:latest-released-english-paper@1",
      "oracle",
      option,
    );
    expect(next.mainboard).toHaveLength(1);
    expect(next.mainboard[0]).toMatchObject({ quantity: 3, categories: ["Favorite", "Ramp"] });
    expect(next.commanders).toEqual(deck.commanders);
    expect(() =>
      replaceEntryPrinting(
        {
          ...original,
          mainboard: [{ ...original.mainboard[0], foil: true }, original.mainboard[1]],
        },
        "mainboard",
        "sol ring|||default:latest-released-english-paper@1",
        "oracle",
        option,
      ),
    ).toThrow(/finish/);
  });
  it("reports the original line number instead of silently dropping malformed input", () => {
    const parsed = parseWorkbenchText(
      "Commander\n1 Anikthea, Hand of Erebos\nDeck\n1 Sol Ring\nnot a quantity\n0 Forest",
    );
    expect(parsed.issues.map(({ line, text }) => ({ line, text }))).toEqual([
      { line: 5, text: "not a quantity" },
      { line: 6, text: "0 Forest" },
    ]);
    expect(parsed.zones.mainboard).toEqual([{ name: "Sol Ring", quantity: 1 }]);
  });
  it("round trips all five zones and multiple commanders without guessing identities", () => {
    const original = {
      ...deck,
      commanders: [...deck.commanders, { name: "Tymna the Weaver", quantity: 1 }],
    };
    const parsed = parseWorkbenchText(serializeDeck(original));
    expect(parsed.issues).toEqual([]);
    for (const zone of [
      "commanders",
      "mainboard",
      "sideboard",
      "maybeboard",
      "companions",
    ] as const) {
      expect(parsed.zones[zone].map(({ name, quantity }) => ({ name, quantity }))).toEqual(
        (original[zone] ?? []).map(({ name, quantity }) => ({ name, quantity })),
      );
    }
  });
  it("rejects the entire bulk edit when any row is invalid", () => {
    expect(() => applyZoneText(deck, "mainboard", "1 Sol Ring\nforgot quantity")).toThrow(/2/);
    expect(deck.mainboard).toHaveLength(2);
  });
  it("preserves other zones and existing print/tag metadata when applying a quantity edit", () => {
    const result = applyZoneText(deck, "mainboard", "2 Sol Ring\n7 Forest");
    expect(result.mainboard[0]).toEqual({ ...deck.mainboard[0], quantity: 2 });
    expect(result.companions).toEqual(deck.companions);
    expect(result.sideboard).toEqual(deck.sideboard);
  });
  it("rejects another zone's content rather than losing it in a single-zone editor", () => {
    expect(() =>
      applyZoneText(deck, "mainboard", "1 Sol Ring\nSideboard\n1 Path to Exile"),
    ).toThrow();
  });
  it("moves the entire entry, preserving metadata and merging destination quantities", () => {
    const moved = moveEntry(deck, "mainboard", "maybeboard", "Sol Ring");
    expect(moved.maybeboard).toEqual([deck.mainboard[0]]);
    expect(moved.mainboard.map(({ name }) => name)).toEqual(["Forest"]);
    const merged = moveEntry(
      { ...deck, maybeboard: [{ name: "sol ring", quantity: 2, setCode: "cmm" }] },
      "mainboard",
      "maybeboard",
      "Sol Ring",
    );
    expect(merged.maybeboard).toHaveLength(1);
    expect(merged.maybeboard[0].quantity).toBe(3);
  });
  it("keeps commander eligibility separate from Commander format legality", () => {
    expect(canLeadDeck(sol)).toBe(false);
    expect(canLeadDeck({ ...sol, type_line: "Legendary Creature — Human" })).toBe(true);
    expect(
      canLeadDeck({
        ...sol,
        type_line: "Legendary Planeswalker",
        oracle_text: "This card can be your commander.",
      }),
    ).toBe(true);
    expect(
      canLeadDeck({ ...sol, type_line: "Legendary Creature — Human", legal_commander: false }),
    ).toBe(false);
  });
  it("uses resolved facts for grouping and quantity-weighted counts", () => {
    const groups = groupEntries(
      deck.mainboard,
      { "sol ring": sol },
      { group: "type", sort: "name", query: "" },
    );
    expect(groups.find(({ label }) => label === "Artifact")?.entries).toEqual([deck.mainboard[0]]);
    expect(groups.find(({ label }) => label === "Unresolved")?.quantity).toBe(8);
  });
  it("places a multi-subtype card in each subtype and keeps typeless artifacts separate", () => {
    const entries = [
      { name: "Angel", quantity: 2 },
      { name: "Sol Ring", quantity: 1 },
    ];
    const groups = groupEntries(
      entries,
      { angel: { ...sol, name: "Angel", type_line: "Creature — Angel Warrior" }, "sol ring": sol },
      { group: "subtype", sort: "name", query: "" },
    );
    expect(groups.map(({ label }) => label)).toEqual(["Angel", "No Subtype", "Warrior"]);
    expect(groups.find(({ label }) => label === "Warrior")?.quantity).toBe(2);
  });
  it("groups by the resolved printing when the imported entry has no set", () => {
    const groups = groupEntries(
      [{ name: "Sol Ring", quantity: 1 }],
      {
        "sol ring": {
          ...sol,
          printing: { setCode: "cmm", collectorNumber: "410" },
        } as ResolvedCard,
      },
      { group: "set", sort: "name", query: "" },
    );
    expect(groups[0].label).toBe("CMM");
  });
  it("preserves printing annotations on text import and export", () => {
    const parsed = parseWorkbenchText("Deck\n1 Sol Ring (CMM) 410 *F*");
    expect(parsed.zones.mainboard[0]).toMatchObject({
      name: "Sol Ring",
      quantity: 1,
      setCode: "cmm",
      collectorNumber: "410",
      foil: true,
    });
    const roundTrip = parseWorkbenchText(
      serializeDeck({ ...deck, mainboard: parsed.zones.mainboard }),
    );
    expect(roundTrip.zones.mainboard).toEqual(parsed.zones.mainboard);
  });
  it("keeps different printings separate in import, bulk edit and zone moves", () => {
    const parsed = parseWorkbenchText("Deck\n1 Plains (ONE) 262\n2 Plains (DMU) 262");
    expect(parsed.zones.mainboard).toHaveLength(2);
    const value = {
      ...deck,
      mainboard: parsed.zones.mainboard,
      maybeboard: [{ name: "Plains", quantity: 3, setCode: "dmu", collectorNumber: "262" }],
    };
    const moved = moveEntry(value, "mainboard", "maybeboard", "plains|one|262");
    expect(moved.mainboard).toHaveLength(1);
    expect(moved.maybeboard).toHaveLength(2);
  });
});
