import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { parseDeckInput } from "@/modules/deck-management/import/deck-input";
import { createImportedDeck } from "@/modules/deck-management/deck-store";
import { POST } from "@/app/api/decks/resolve/route";
import { resolutionResponseSchema } from "@/modules/deck-management/deck-card-contracts";
import { getDb } from "@/lib/cards";

describe("owner-provided source exports against the active local dataset", () => {
  it.each([
    ["moxfield-plain", "moxfield-plain-frodo-sam.txt", ["Frodo, Adventurous Hobbit", "Sam, Loyal Attendant"]],
    ["mtgch-english", "mtgch-kraum-tymna.txt", ["Kraum, Ludevic's Opus", "Tymna the Weaver"]],
    ["mtgso-text", "mtgso-sefris.txt", ["Sefris of the Hidden Ways"]],
  ] as const)("resolves all cards from %s with a released English version", async (profile, filename, commanders) => {
    const parsed = parseDeckInput(fs.readFileSync(path.join(process.cwd(), "src/lib/__tests__/fixtures", filename), "utf8"), { profile });
    expect(parsed.issues).toEqual([]);
    const deck = createImportedDeck(parsed), entries = [...deck.commanders, ...deck.mainboard];
    expect(deck.commanders.map(entry => entry.name)).toEqual(commanders);
    expect(entries.reduce((sum, entry) => sum + entry.quantity, 0)).toBe(100);
    const response = await POST(new NextRequest("http://localhost/api/decks/resolve", { method: "POST", body: JSON.stringify({ names: entries.map(entry => entry.name), printings: entries }) }));
    const raw = await response.json(); expect(response.status, JSON.stringify(raw)).toBe(200);
    const result = resolutionResponseSchema.parse(raw);
    expect(result.resolved).toHaveLength(entries.length);
    for (const row of result.resolved) {
      expect(row.found, row.inputName).toBe(true);
      if (!row.found) continue;
      expect(row.card.printing?.lang, row.inputName).toBe("en");
      expect(row.card.printingSelection?.policyVersion, row.inputName).toBe("latest-released-english-paper@1");
      expect(row.card.printingSelection!.releasedAt <= row.card.printingSelection!.asOfDate).toBe(true);
      const stored = getDb()!.prepare("SELECT selection_rank FROM card_printings WHERE id=?").get(row.card.printing!.id) as { selection_rank: string };
      expect(stored.selection_rank.split("|").slice(1, 3), row.inputName).toEqual(["0", "0"]);
    }
  });
});
