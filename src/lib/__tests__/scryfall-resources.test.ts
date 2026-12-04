import { describe, expect, it } from "vitest";
import {
  SCRYFALL_CATALOG_TYPES,
  validateScryfallResources,
  buildManaSymbolCatalog,
} from "@/modules/data-foundation/scryfall-resources";

function validResources() {
  return {
    schemaVersion: "1.0.0",
    fetchedAt: "2026-08-18T00:00:00.000Z",
    symbology: [
      {
        symbol: "{W}",
        english: "one white mana",
        representsMana: true,
        manaValue: 1,
        appearsInManaCosts: true,
        colors: ["W"],
        svgUri: "https://svgs.scryfall.io/card-symbols/W.svg",
      },
    ],
    catalogs: Object.fromEntries(
      SCRYFALL_CATALOG_TYPES.map((type) => [type, [`fixture-${type}`]])
    ),
  };
}

describe("Scryfall foundation resources", () => {
  it("regenerates UI symbols from exactly the supplied resource revision",()=>{
    const before=buildManaSymbolCatalog(validateScryfallResources(validResources()));
    const changed=validResources();changed.fetchedAt="2026-10-27T00:00:00.000Z";changed.symbology[0].english="updated white mana";
    const after=buildManaSymbolCatalog(validateScryfallResources(changed));
    expect(after.symbols["{W}"].name).toBe("updated white mana");
    expect(after.fetchedAt).toBe(changed.fetchedAt);
    expect(after.contentHash).not.toBe(before.contentHash);
    expect(after.schemaVersion).toBe("ManaSymbolCatalog@1");
  });
  it("accepts versioned symbology and every configured catalog", () => {
    const resources = validateScryfallResources(validResources());

    expect(resources.symbology[0].symbol).toBe("{W}");
    expect(Object.keys(resources.catalogs)).toEqual([...SCRYFALL_CATALOG_TYPES]);
  });

  it("fails when a configured catalog is missing", () => {
    const input = validResources();
    delete input.catalogs[SCRYFALL_CATALOG_TYPES[0]];

    expect(() => validateScryfallResources(input)).toThrowError(/Missing Scryfall catalog/);
  });
});
