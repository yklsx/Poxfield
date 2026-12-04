import fs from "node:fs";
import path from "node:path";
import { buildManaSymbolCatalog, validateScryfallResources } from "../src/lib/scryfall-resources";
const source = path.resolve("data/scryfall-resources.json"), target = path.resolve("src/lib/mana-symbol-catalog.json");
const expected = buildManaSymbolCatalog(validateScryfallResources(JSON.parse(fs.readFileSync(source, "utf8"))));
const contents = JSON.stringify(expected, null, 2) + "\n";
if (process.argv.includes("--check")) {
  if (fs.readFileSync(target, "utf8").replaceAll("\r\n", "\n") !== contents)
    throw new Error("UI mana symbols do not match local Scryfall resources. Run npm run cards:resources:sync.");
  console.log(`Mana symbols match ${expected.fetchedAt}: ${Object.keys(expected.symbols).length} symbols, ${expected.contentHash}.`);
}
else {
  fs.writeFileSync(`${target}.tmp`, contents, "utf8");
  fs.renameSync(`${target}.tmp`, target);
  console.log(`Generated ${target}: ${expected.contentHash}.`);
}
