import { describe, expect, it } from "vitest";
import {
  I01_DECK_INGEST_MANIFEST,
  ingestDeckSource,
} from "@/lib/workflow/nodes/i01-deck-ingest";

describe("I-01 deck ingest v1.1", () => {
  it("versions the counted-section parsing behavior", () => {
    expect(I01_DECK_INGEST_MANIFEST.version).toBe("1.1.0");

    const draft = ingestDeckSource({
      kind: "text",
      name: "Counted export",
      text: [
        "Commander (2)",
        "1 Tymna the Weaver",
        "1 Kraum, Ludevic's Opus",
        "Deck (1)",
        "1 Sol Ring",
      ].join("\n"),
    });

    expect(draft.commanders).toHaveLength(2);
    expect(draft.mainboard).toEqual([{ name: "Sol Ring", quantity: 1 }]);
  });
});
