import fs from "node:fs";
import path from "node:path";
import {
  convertMtgjsonCommanderDeck,
  type MtgjsonDeckFile,
} from "../src/lib/mtgjson-deck-corpus";
import {
  validateDeckCorpusManifest,
  type DeckCorpusEntry,
  type DeckCorpusSplit,
} from "../src/lib/deck-corpus";

type SeedDeck = {
  sourceFileName: string;
  split: DeckCorpusSplit;
  tags: string[];
};

const SEED_DECKS: SeedDeck[] = [
  { sourceFileName: "EldraziUnbound_CMM", split: "development", tags: ["official-precon", "colorless", "big-mana"] },
  { sourceFileName: "EnduringEnchantments_CMM", split: "development", tags: ["official-precon", "enchantments", "graveyard"] },
  { sourceFileName: "PlaneswalkerParty_CMM", split: "development", tags: ["official-precon", "planeswalkers", "tokens"] },
  { sourceFileName: "SliverSwarm_CMM", split: "development", tags: ["official-precon", "five-color", "typal"] },
  { sourceFileName: "VelociRampTor_LCC", split: "development", tags: ["official-precon", "dinosaurs", "ramp"] },
  { sourceFileName: "QuickDraw_OTC", split: "development", tags: ["official-precon", "spellslinger", "tempo"] },
  { sourceFileName: "RevenantRecon_MKC", split: "calibration", tags: ["official-precon", "graveyard", "surveil"] },
  { sourceFileName: "DeepClueSea_MKC", split: "calibration", tags: ["official-precon", "artifacts", "tokens"] },
  { sourceFileName: "MutantMenace_PIP", split: "holdout", tags: ["official-precon", "counters", "mill"] },
  { sourceFileName: "HailCaesar_PIP", split: "holdout", tags: ["official-precon", "tokens", "aristocrats"] },
];

const corpusRoot = path.join(process.cwd(), "tests", "deck-corpus");
const deckRoot = path.join(corpusRoot, "decks", "official-precons");

async function fetchDeck(sourceFileName: string): Promise<MtgjsonDeckFile> {
  const url = `https://mtgjson.com/api/v5/decks/${encodeURIComponent(sourceFileName)}.json`;
  const response = await fetch(url, {
    headers: {
      Accept: "application/json",
      "User-Agent": "pox/0.1 deck-corpus",
    },
  });
  if (!response.ok) {
    throw new Error(`MTGJSON request failed for ${sourceFileName}: ${response.status} ${response.statusText}`);
  }
  return await response.json() as MtgjsonDeckFile;
}

async function main(): Promise<void> {
  const retrievedAt = new Date().toISOString();
  const downloaded = await Promise.all(SEED_DECKS.map(async (seed) => ({
    seed,
    converted: convertMtgjsonCommanderDeck(await fetchDeck(seed.sourceFileName), seed.sourceFileName),
  })));

  const dataVersions = new Set(downloaded.map(({ converted }) => converted.dataVersion));
  if (dataVersions.size !== 1) {
    throw new Error(`MTGJSON returned inconsistent data versions: ${Array.from(dataVersions).join(", ")}`);
  }

  const entries: DeckCorpusEntry[] = downloaded.map(({ seed, converted }) => ({
    id: converted.fileName.replace(/\.txt$/, ""),
    name: converted.name,
    format: "commander",
    deckFile: path.posix.join("decks", "official-precons", converted.fileName),
    visibility: "public",
    split: seed.split,
    tags: seed.tags,
    origin: {
      kind: "official-precon",
      provider: "mtgjson",
      sourceUrl: converted.sourceUrl,
      retrievedAt,
      dataVersion: converted.dataVersion,
      license: "MIT",
    },
    expected: {
      commanderCount: converted.commanderCount,
      totalCardCount: converted.totalCardCount,
      unresolvedCardCount: 0,
    },
  }));

  const manifest = validateDeckCorpusManifest({
    schemaVersion: "1.0.0",
    corpusVersion: `${retrievedAt.slice(0, 10)}.1`,
    generatedAt: retrievedAt,
    acceptancePolicy: {
      minimumEntries: 10,
      requiredSplits: ["development", "calibration", "holdout"],
    },
    entries,
  });

  fs.mkdirSync(deckRoot, { recursive: true });
  for (const { converted } of downloaded) {
    fs.writeFileSync(path.join(deckRoot, converted.fileName), converted.text, "utf8");
  }
  fs.writeFileSync(path.join(corpusRoot, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  process.stdout.write(`Deck Corpus ${manifest.corpusVersion}: wrote ${manifest.entries.length} official decks.\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exitCode = 1;
});
