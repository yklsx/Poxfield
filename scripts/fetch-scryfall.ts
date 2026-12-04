import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import Database from "better-sqlite3";
import { createCardDataSchema, ingestCardBatch, cardDatasetVersion, CARD_SCHEMA_VERSION, CARD_FACE_POLICY, DEFAULT_PRINTING_POLICY } from "../src/lib/scryfall-card-data";
import { hashCardDatabase } from "../src/lib/card-dataset-location";
import { readGzipJsonLines, importScryfallOracleTags, ORACLE_TAG_SCHEMA_VERSION } from "../src/lib/scryfall-oracle-tags";
const root = path.resolve("data"), runId = new Date().toISOString().replace(/[:.]/g, "-"), runRoot = path.resolve(".runtime/card-refresh", runId);
const headers = { "User-Agent": "pox/0.1 (local Commander data manager)", Accept: "application/json" };
type Bulk = {
  id: string;
  type: string;
  updated_at: string;
  jsonl_download_uri: string;
};
async function download(uri: string, filename: string): Promise<string> {
  const parsed = new URL(uri);
  if (parsed.protocol !== "https:" || parsed.hostname !== "data.scryfall.io")
    throw new Error("Unexpected Scryfall bulk download host.");
  const response = await fetch(uri, { headers, signal: AbortSignal.timeout(15 * 60000) });
  if (!response.ok || !response.body)
    throw new Error(`Bulk download failed (${response.status}).`);
  const hash = createHash("sha256");
  let bytes = 0, last = 0;
  const progress = new Transform({ transform(chunk: Buffer, _encoding, done) { hash.update(chunk); bytes += chunk.length; if (bytes - last >= 32 * 1024 * 1024) {
      last = bytes;
      console.log(`Downloaded ${Math.round(bytes / 1024 / 1024)} MiB: ${path.basename(filename)}`);
    } done(null, chunk); } });
  await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), progress, fs.createWriteStream(filename, { flags: "wx" }));
  return hash.digest("hex");
}
async function main() {
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(runRoot, { recursive: true });
  const fromIndex = process.argv.indexOf("--from-source"), frozenSource = fromIndex >= 0 ? path.resolve(process.argv[fromIndex + 1] ?? "") : undefined;
  let cards: Bulk | undefined, tags: Bulk | undefined;
  if (frozenSource) {
    const frozen = JSON.parse(fs.readFileSync(frozenSource, "utf8"));
    cards = frozen.cards;
    tags = frozen.tags;
    console.log(`Explicit frozen bulk input: ${frozenSource}`);
  }
  else {
    const response = await fetch("https://api.scryfall.com/bulk-data", { headers, signal: AbortSignal.timeout(30000) });
    if (!response.ok)
      throw new Error(`Bulk discovery failed (${response.status}).`);
    const metadata = await response.json() as {
      data: Bulk[];
    };
    cards = metadata.data.find(item => item.type === "all_cards");
    tags = metadata.data.find(item => item.type === "oracle_tags");
  }
  if (!cards?.jsonl_download_uri || !tags?.jsonl_download_uri)
    throw new Error("Both all_cards and oracle_tags JSONL packages are required.");
  fs.writeFileSync(path.join(runRoot, "source-metadata.json"), JSON.stringify({ cards, tags }, null, 2) + "\n");
  const filename = path.join(runRoot, "candidate.sqlite"), db = new Database(filename);
  try {
    db.pragma("journal_mode = DELETE");
    createCardDataSchema(db);
    const cardsPath = path.join(runRoot, "all-cards.jsonl.gz"), tagsPath = path.join(runRoot, "oracle-tags.jsonl.gz");
    console.log(`Staging all_cards ${cards.updated_at}; active card data will remain unchanged.`);
    const actualCardsPath = frozenSource ? path.join(path.dirname(frozenSource), "all-cards.jsonl.gz") : cardsPath;
    const cardsHash = frozenSource ? hashCardDatabase(actualCardsPath) : await download(cards.jsonl_download_uri, cardsPath);
    fs.writeFileSync(path.join(runRoot, "cards-input.json"), JSON.stringify({ path: actualCardsPath, sha256: cardsHash, executionKind: frozenSource ? "explicit-frozen-input" : "download" }, null, 2));
    let batch: unknown[] = [], count = 0;
    for await (const record of readGzipJsonLines(actualCardsPath)) {
      batch.push(record);
      count++;
      if (batch.length === 1000) {
        ingestCardBatch(db, batch, cards.updated_at);
        batch = [];
        if (count % 50000 === 0)
          console.log(`Ingested ${count} bulk records.`);
      }
    }
    ingestCardBatch(db, batch, cards.updated_at);
    const put = db.prepare("INSERT OR REPLACE INTO meta(key,value) VALUES (?,?)");
    for (const [key, value] of Object.entries({ bulk_updated_at: cards.updated_at, bulk_type: "all_cards", cards_bulk_id: cards.id, cards_content_hash: cardsHash, ingested_at: new Date().toISOString() }))
      put.run(key, value);
    console.log(`Staging Oracle Tags ${tags.updated_at}.`);
    const tagsHash = await download(tags.jsonl_download_uri, tagsPath);
    const tagSummary = await importScryfallOracleTags(db, readGzipJsonLines(tagsPath), { bulkId: tags.id, updatedAt: tags.updated_at, contentHash: tagsHash, schemaVersion: ORACLE_TAG_SCHEMA_VERSION });
    const integrity = db.pragma("quick_check", { simple: true });
    if (integrity !== "ok")
      throw new Error(`Staged SQLite integrity check failed: ${integrity}`);
    const scalar = (sql: string) => db.prepare(sql).pluck().get() as number;
    const counts = { oracleCards: scalar("SELECT count(*) FROM cards"), printings: scalar("SELECT count(*) FROM card_printings"), aliases: scalar("SELECT count(*) FROM card_aliases"), orphanAliases: scalar("SELECT count(*) FROM card_aliases a LEFT JOIN cards c ON c.oracle_id=a.oracle_id WHERE c.oracle_id IS NULL"), orphanPrintings: scalar("SELECT count(*) FROM card_printings p LEFT JOIN cards c ON c.oracle_id=p.oracle_id WHERE c.oracle_id IS NULL"), missingReversibleFaces: scalar("SELECT count(*) FROM cards WHERE layout IN ('transform','modal_dfc') AND json_array_length(face_data)<2"), missingFrontCreaturePower: scalar("SELECT count(*) FROM cards WHERE layout IN ('transform','modal_dfc') AND json_extract(face_data,'$[0].type_line') LIKE '%Creature%' AND (power IS NULL OR toughness IS NULL)") };
    if (!counts.oracleCards || !counts.printings || counts.orphanAliases || counts.orphanPrintings || counts.missingReversibleFaces || counts.missingFrontCreaturePower)
      throw new Error(`Staged card data invariants failed: ${JSON.stringify(counts)}`);
    const dataVersion = cardDatasetVersion(db);
    db.close();
    const sha256 = hashCardDatabase(filename);
    fs.mkdirSync(path.join(root, "card-snapshots"), { recursive: true });
    const relativePath = `card-snapshots/${sha256}.sqlite`, snapshotPath = path.join(root, relativePath);
    if (fs.existsSync(snapshotPath)) {
      if (hashCardDatabase(snapshotPath) !== sha256)
        throw new Error("Existing content-addressed dataset has an invalid hash.");
      fs.unlinkSync(filename);
    }
    else
      fs.renameSync(filename, snapshotPath);
    const manifest = { schemaVersion: "CardDataStage@1", createdAt: new Date().toISOString(), relativePath, sha256, dataVersion, cardSchemaVersion: CARD_SCHEMA_VERSION, facePolicy: CARD_FACE_POLICY, defaultPrintingPolicy: DEFAULT_PRINTING_POLICY, sources: { cards: { ...cards, sha256: cardsHash }, tags: { ...tags, sha256: tagsHash } }, counts, tagSummary, validation: { sqlite: "passed", invariants: "passed", corpus: "pending", semanticGates: "historical-only" } };
    const manifestPath = path.join(runRoot, "stage-manifest.json");
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
    console.log(JSON.stringify({ status: "staged", manifest: manifestPath, snapshot: snapshotPath, dataVersion, counts }));
    console.log("Run Corpus with POX_CARD_DATASET_PATH set to the staged snapshot. Activate only after reviewing the new report and provenance impact.");
  }
  finally {
    if (db.open)
      db.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
