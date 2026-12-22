import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { parseDeckInput } from "@/modules/deck-management/import/deck-input";
import { POST } from "@/app/api/decks/resolve/route";
import { resolutionResponseSchema } from "@/modules/deck-management/deck-card-contracts";
import { createImportedDeck } from "@/modules/deck-management/deck-store";

describe("owner-supplied Moxfield export against the active local bulk snapshot", () => {
  it("resolves all 100 cards to the requested set and collector number, including the commander", async () => {
    const input = parseDeckInput(
      fs.readFileSync(
        path.join(process.cwd(), "src/lib/__tests__/fixtures/moxfield-nine-fingers.txt"),
        "utf8",
      ),
      { profile: "moxfield-copy" },
    );
    const deck = createImportedDeck(input);
    const entries = [...deck.commanders, ...deck.mainboard];
    expect(input.issues).toEqual([]);
    const response = await POST(
      new NextRequest("http://localhost/api/decks/resolve", {
        method: "POST",
        body: JSON.stringify({ names: entries.map((entry) => entry.name), printings: entries }),
      }),
    );
    const payload = await response.json();
    expect(response.status, JSON.stringify(payload)).toBe(200);
    const result = resolutionResponseSchema.parse(payload);
    expect(result.resolved).toHaveLength(99);
    for (const [index, row] of result.resolved.entries()) {
      expect(row.found, entries[index].name).toBe(true);
      if (!row.found) continue;
      if (entries[index].printingSource) {
        expect(row.card.printing).toMatchObject({ setCode: "plst", collectorNumber: "MH2-180" });
        expect(row.card.printingResolution).toMatchObject({
          policyVersion: "source-printing@2",
          sourceSet: "plist",
          sourceCollectorNumber: "789",
        });
      } else {
        expect(row.card.printing?.setCode, entries[index].name).toBe(entries[index].setCode);
        expect(row.card.printing?.collectorNumber, entries[index].name).toBe(
          entries[index].collectorNumber,
        );
      }
      expect(row.card.image_normal).toBeTruthy();
    }
  });
  it("resolves the owner's PLIST #789 entry without requiring a source marker", async () => {
    const entry = { name: "Tireless Provisioner", setCode: "PLIST", collectorNumber: "789" };
    const response = await POST(
      new NextRequest("http://localhost/api/decks/resolve", {
        method: "POST",
        body: JSON.stringify({ names: [entry.name], printings: [entry] }),
      }),
    );
    expect(response.status).toBe(200);
    const result = resolutionResponseSchema.parse(await response.json());
    expect(result.resolved[0].card).toMatchObject({
      printing: {
        id: "1163fe84-c5d5-42c8-b7cd-d206a9b0bd3f",
        setCode: "plst",
        collectorNumber: "MH2-180",
      },
      printingResolution: {
        policyVersion: "source-printing@2",
        sourceSet: "PLIST",
        sourceCollectorNumber: "789",
      },
    });
  });
});
