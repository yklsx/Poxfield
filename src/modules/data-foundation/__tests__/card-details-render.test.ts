import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CardDetailsContent } from "@/modules/deck-management/components/CardDetails";
import { validateCardDetails, type CardDetailsData } from "@/modules/data-foundation/card-details";
import type { ResolvedCard } from "@/modules/deck-management/deck-card-contracts";

const card = {
  name: "Test Card",
  oracle_id: "oracle",
  dataVersion: "version",
  mana_cost: "{W}",
  type_line: "Creature — Angel",
  oracle_text: "Flying",
  power: "2",
  toughness: "3",
  printing: {
    id: "print",
    setName: "Test Set",
    setCode: "tst",
    collectorNumber: "42",
    rarity: "rare",
    lang: "en",
  },
} as ResolvedCard;
const data: CardDetailsData = {
  schemaVersion: "CardDetails@1",
  oracleId: "oracle",
  printingId: "print",
  dataVersion: "version",
  canonical: {
    oracle_id: "oracle",
    name: "Test Card",
    extra_maintenance_field: "Visible future field",
  },
  selectedPrinting: {
    id: "print",
    oracle_id: "oracle",
    selection_rank: "stored-rank",
    payload: { id: "print", oracleId: "oracle", artist: "Local Artist" },
  },
  aliases: [],
  availability: {
    paper: true,
    digital: false,
    releasedAt: "2026-01-01",
    sourcePolicy: "en-paper-standard-recent@1",
  },
};
describe("card details presentation", () => {
  it("groups readable card facts and all local record fields without trading data", () => {
    const html = renderToStaticMarkup(
      React.createElement(CardDetailsContent, { card, data, faceIndex: 0, onFaceChange() {} }),
    );
    expect(html).toContain("Flying");
    expect(html).toContain("Test Set (TST)");
    expect(html).toContain("Local database fields");
    expect(html).toContain("Visible future field");
    expect(html).toContain("Local Artist");
    expect(html).toContain("stored-rank");
    expect(html).toContain("Paper available");
  });
  it("rejects details for another printing, oracle or snapshot before display", () => {
    expect(validateCardDetails(data, card)).toEqual(data);
    expect(() => validateCardDetails({ ...data, printingId: "other" }, card)).toThrow(/match/);
    expect(() => validateCardDetails({ ...data, dataVersion: "other" }, card)).toThrow(/match/);
    expect(() =>
      validateCardDetails(
        {
          ...data,
          selectedPrinting: {
            ...data.selectedPrinting,
            payload: { ...data.selectedPrinting.payload, oracleId: "other" },
          },
        },
        card,
      ),
    ).toThrow(/match/);
  });
});
