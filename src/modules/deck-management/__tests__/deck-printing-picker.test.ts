import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import {
  createCardDataSchema,
  ingestCardBatch,
} from "@/modules/data-foundation/scryfall-card-data";
import { listLocalPrintings } from "@/modules/deck-management/deck-printing-picker";
import { selectEntryPrinting } from "@/modules/data-foundation/printing-selection";
import { resolutionIdentity, cardForEntry } from "@/modules/deck-management/card-resolution-cache";
import type { ResolvedCard } from "@/modules/deck-management/deck-card-contracts";

const raw = {
  id: "print-a",
  oracle_id: "oracle-a",
  name: "Sol Ring",
  lang: "en",
  set: "cmm",
  set_name: "Commander Masters",
  collector_number: "410",
  rarity: "uncommon",
  layout: "normal",
  cmc: 1,
  colors: [],
  color_identity: [],
  type_line: "Artifact",
  legalities: { commander: "legal" },
  image_uris: { normal: "https://cards.scryfall.io/normal/front/a.jpg" },
};
describe("local printing selection", () => {
  it("paginates only the requested oracle and language with no external request", () => {
    const db = new Database(":memory:");
    createCardDataSchema(db);
    ingestCardBatch(
      db,
      [
        raw,
        { ...raw, id: "print-b", lang: "ja" },
        { ...raw, id: "print-c", set: "who", collector_number: "245" },
        { ...raw, id: "other", oracle_id: "oracle-b", name: "Other" },
      ],
      "2026-10-26T00:00:00Z",
    );
    const first = listLocalPrintings(db, "oracle-a", { language: "en", offset: 0, limit: 1 });
    expect(first.items).toHaveLength(1);
    expect(first.nextOffset).toBe(1);
    const second = listLocalPrintings(db, "oracle-a", {
      language: "en",
      offset: first.nextOffset!,
      limit: 1,
    });
    expect(second.items).toHaveLength(1);
    expect(second.nextOffset).toBeNull();
    expect(second.items[0].id).not.toBe(first.items[0].id);
    expect(listLocalPrintings(db, "oracle-a", { language: "all", offset: 0 }).items).toHaveLength(
      3,
    );
    expect(() => listLocalPrintings(db, "oracle-a", { offset: -1 })).toThrow();
    db.close();
  });
  it("preserves quantity, finish and tags and verifies the oracle before changing a printing", () => {
    const entry = { name: "Sol Ring", quantity: 2, foil: true, categories: ["Ramp"] };
    const printing = { id: "chosen", oracleId: "oracle-a", setCode: "who", collectorNumber: "245" };
    expect(selectEntryPrinting(entry, "oracle-a", printing)).toEqual({
      ...entry,
      printingId: "chosen",
      setCode: "who",
      collectorNumber: "245",
    });
    expect(() => selectEntryPrinting(entry, "oracle-b", printing)).toThrow(/identity/i);
  });
  it("separates exact printing identities even when set and collector number coincide", () => {
    const a = {
      name: "Sol Ring",
      quantity: 1,
      setCode: "cmm",
      collectorNumber: "410",
      printingId: "print-a",
    };
    const b = { ...a, printingId: "print-b" };
    expect(resolutionIdentity(a)).not.toBe(resolutionIdentity(b));
    expect(
      cardForEntry(
        {
          "sol ring": {
            printing: { id: "print-a", setCode: "cmm", collectorNumber: "410" },
          } as ResolvedCard,
        },
        b,
      ),
    ).toBeUndefined();
  });
});
