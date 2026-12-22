import { createHash } from "node:crypto";

export const SCRYFALL_CATALOG_TYPES = [
  "supertypes",
  "creature-types",
  "planeswalker-types",
  "land-types",
  "artifact-types",
  "enchantment-types",
  "spell-types",
  "keyword-abilities",
  "keyword-actions",
  "ability-words",
  "watermarks",
] as const;

export type ScryfallCatalogType = (typeof SCRYFALL_CATALOG_TYPES)[number];

export const SCRYFALL_MANA_COLORS = [
  { code: "W", symbol: "{W}", name: "White" },
  { code: "U", symbol: "{U}", name: "Blue" },
  { code: "B", symbol: "{B}", name: "Black" },
  { code: "R", symbol: "{R}", name: "Red" },
  { code: "G", symbol: "{G}", name: "Green" },
] as const;

export const SCRYFALL_API_PATHS = {
  symbology: "/symbology",
  parseMana: "/symbology/parse-mana",
  catalog: (type: ScryfallCatalogType) => `/catalog/${type}`,
} as const;

export type ScryfallSymbolResource = {
  symbol: string;
  english: string;
  representsMana: boolean;
  manaValue: number | null;
  appearsInManaCosts: boolean;
  colors: string[];
  svgUri: string | null;
};

export type ScryfallResources = {
  schemaVersion: "1.0.0";
  fetchedAt: string;
  symbology: ScryfallSymbolResource[];
  catalogs: Record<ScryfallCatalogType, string[]>;
};

export function buildManaSymbolCatalog(resources: ScryfallResources) {
  const symbols = Object.fromEntries(
    [...resources.symbology]
      .filter((item) => item.svgUri !== null)
      .sort((a, b) => a.symbol.localeCompare(b.symbol, "en"))
      .map((item) => {
        const url = new URL(item.svgUri!);
        if (url.protocol !== "https:" || url.hostname !== "svgs.scryfall.io")
          throw new Error(`Untrusted mana symbol URL: ${item.symbol}`);
        return [item.symbol, { url: item.svgUri!, name: item.english }];
      }),
  );
  const identity = {
    schemaVersion: "ManaSymbolCatalog@1" as const,
    source: "https://api.scryfall.com/symbology",
    fetchedAt: resources.fetchedAt,
    symbols,
  };
  return {
    ...identity,
    contentHash: createHash("sha256").update(JSON.stringify(identity)).digest("hex"),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validateScryfallResources(input: unknown): ScryfallResources {
  if (!isRecord(input) || input.schemaVersion !== "1.0.0") {
    throw new Error("Unsupported Scryfall resources schema");
  }
  if (typeof input.fetchedAt !== "string" || input.fetchedAt === "") {
    throw new Error("Scryfall resources fetchedAt is required");
  }
  if (!Array.isArray(input.symbology) || input.symbology.length === 0) {
    throw new Error("Scryfall symbology must not be empty");
  }
  const symbology = input.symbology.map((symbol, index): ScryfallSymbolResource => {
    if (!isRecord(symbol)) throw new Error(`Invalid Scryfall symbol at index ${index}`);
    if (
      typeof symbol.symbol !== "string" ||
      typeof symbol.english !== "string" ||
      typeof symbol.representsMana !== "boolean" ||
      (symbol.manaValue !== null && typeof symbol.manaValue !== "number") ||
      typeof symbol.appearsInManaCosts !== "boolean" ||
      !Array.isArray(symbol.colors) ||
      symbol.colors.some((color) => typeof color !== "string") ||
      (symbol.svgUri !== null && typeof symbol.svgUri !== "string")
    ) {
      throw new Error(`Invalid Scryfall symbol at index ${index}`);
    }
    return {
      symbol: symbol.symbol,
      english: symbol.english,
      representsMana: symbol.representsMana,
      manaValue: symbol.manaValue,
      appearsInManaCosts: symbol.appearsInManaCosts,
      colors: [...symbol.colors] as string[],
      svgUri: symbol.svgUri,
    };
  });
  if (!isRecord(input.catalogs)) throw new Error("Scryfall catalogs must be an object");
  const catalogs = {} as Record<ScryfallCatalogType, string[]>;
  for (const type of SCRYFALL_CATALOG_TYPES) {
    const values = input.catalogs[type];
    if (!Array.isArray(values) || values.some((value) => typeof value !== "string")) {
      throw new Error(`Missing Scryfall catalog: ${type}`);
    }
    catalogs[type] = [...values] as string[];
  }

  return {
    schemaVersion: "1.0.0",
    fetchedAt: input.fetchedAt,
    symbology,
    catalogs,
  };
}
