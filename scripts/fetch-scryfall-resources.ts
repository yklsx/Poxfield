import fs from "node:fs";
import path from "node:path";
import {
  SCRYFALL_API_PATHS,
  SCRYFALL_CATALOG_TYPES,
  validateScryfallResources,
  buildManaSymbolCatalog,
  type ScryfallSymbolResource,
} from "../src/lib/scryfall-resources";

const API_ROOT = "https://api.scryfall.com";
const RESOURCE_PATH = path.join(process.cwd(), "data", "scryfall-resources.json");
const TEMP_PATH = `${RESOURCE_PATH}.tmp`;
const HEADERS = {
  "User-Agent": "pox/0.1 (deck manager; contact: dev@pox.local)",
  Accept: "application/json;q=0.9,*/*;q=0.8",
};

async function getJson(pathname: string): Promise<unknown> {
  const response = await fetch(`${API_ROOT}${pathname}`, { headers: HEADERS, signal:AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Scryfall ${pathname} returned ${response.status}`);
  return await response.json();
}

function waitForRateLimitWindow(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 110));
}

function requireData(input: unknown, label: string): unknown[] {
  if (typeof input !== "object" || input === null || !("data" in input) || !Array.isArray(input.data)) {
    throw new Error(`Scryfall ${label} response has no data array`);
  }
  return input.data;
}

async function main(): Promise<void> {
  const rawSymbols = requireData(await getJson(SCRYFALL_API_PATHS.symbology), "symbology");
  const symbology: ScryfallSymbolResource[] = rawSymbols.map((input, index) => {
    if (typeof input !== "object" || input === null) {
      throw new Error(`Invalid Scryfall symbol at index ${index}`);
    }
    const symbol = input as Record<string, unknown>;
    return {
      symbol: String(symbol.symbol ?? ""),
      english: String(symbol.english ?? ""),
      representsMana: symbol.represents_mana === true,
      manaValue: typeof symbol.mana_value === "number" ? symbol.mana_value : null,
      appearsInManaCosts: symbol.appears_in_mana_costs === true,
      colors: Array.isArray(symbol.colors) ? symbol.colors.map(String) : [],
      svgUri: typeof symbol.svg_uri === "string" ? symbol.svg_uri : null,
    };
  });

  const catalogs = {} as Record<typeof SCRYFALL_CATALOG_TYPES[number], string[]>;
  for (const type of SCRYFALL_CATALOG_TYPES) {
    await waitForRateLimitWindow();
    const data = requireData(await getJson(SCRYFALL_API_PATHS.catalog(type)), `catalog/${type}`);
    if (data.some((value) => typeof value !== "string")) {
      throw new Error(`Scryfall catalog ${type} contains a non-string value`);
    }
    catalogs[type] = data as string[];
  }

  const resources = validateScryfallResources({
    schemaVersion: "1.0.0",
    fetchedAt: new Date().toISOString(),
    symbology,
    catalogs,
  });
  const ui=buildManaSymbolCatalog(resources);
  const uiPath=path.join(process.cwd(),"src/lib/mana-symbol-catalog.json");
  fs.mkdirSync(path.dirname(RESOURCE_PATH), { recursive: true });
  fs.writeFileSync(TEMP_PATH, `${JSON.stringify(resources, null, 2)}\n`, "utf8");
  fs.writeFileSync(`${uiPath}.tmp`,`${JSON.stringify(ui,null,2)}\n`,"utf8");
  fs.renameSync(`${uiPath}.tmp`,uiPath);
  fs.renameSync(TEMP_PATH, RESOURCE_PATH);
  process.stdout.write(
    `Scryfall resources: ${resources.symbology.length} symbols, ${SCRYFALL_CATALOG_TYPES.length} catalogs.\n`
  );
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exitCode = 1;
});
