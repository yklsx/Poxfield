import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { hashCardDatabase, type CardDatasetPointer } from "../src/lib/card-dataset-location";
import { loadDeckCorpus, validateDeckCorpusEvidence } from "../src/lib/deck-corpus";
import { SqliteOracleTagRepository } from "../src/lib/scryfall-oracle-tags";
import { cardDatasetVersion, CARD_SCHEMA_VERSION } from "../src/lib/scryfall-card-data";
const manifestPath = process.argv[2], reportPath = process.argv[3];
if (!manifestPath || !reportPath)
  throw new Error("Usage: cards:activate -- <stage-manifest.json> <corpus-report.json>");
const manifest = JSON.parse(fs.readFileSync(path.resolve(manifestPath), "utf8")), report = JSON.parse(fs.readFileSync(path.resolve(reportPath), "utf8"));
const root = path.resolve("data"), filename = path.resolve(root, manifest.relativePath);
if (path.relative(root, filename).startsWith("..") || path.isAbsolute(path.relative(root, filename)))
  throw new Error("Dataset must remain inside data/.");
if (manifest.schemaVersion !== "CardDataStage@1" || manifest.cardSchemaVersion !== CARD_SCHEMA_VERSION || manifest.validation?.invariants !== "passed" || manifest.validation?.sqlite !== "passed")
  throw new Error("The staged card manifest is invalid.");
validateDeckCorpusEvidence(loadDeckCorpus(path.resolve("tests/deck-corpus")), report);
if (report.schemaVersion !== "1.1.0" || report.status !== "passed" || report.total !== report.passed || report.cardDataVersion !== manifest.dataVersion)
  throw new Error("A successful Corpus report for this exact card data version is required.");
if (hashCardDatabase(filename) !== manifest.sha256)
  throw new Error("Staged database file hash does not match its manifest.");
const db = new Database(filename, { readonly: true });
try {
  if (cardDatasetVersion(db) !== manifest.dataVersion)
    throw new Error("Staged data identity does not match its manifest.");
  if (new SqliteOracleTagRepository(db).version !== report.oracleTagDataVersion)
    throw new Error("Corpus Oracle Tag identity does not match the staged database.");
}
finally {
  db.close();
}
const pointer: CardDatasetPointer = { schemaVersion: "CardDatasetPointer@1", relativePath: manifest.relativePath, sha256: manifest.sha256, dataVersion: manifest.dataVersion, installedAt: new Date().toISOString() };
const target = path.join(root, "cards-active.json"), temp = `${target}.${Date.now()}.tmp`;
if (fs.existsSync(target)) {
  fs.mkdirSync(path.join(root, "card-pointer-history"), { recursive: true });
  fs.copyFileSync(target, path.join(root, "card-pointer-history", `${Date.now()}.json`));
}
fs.writeFileSync(temp, JSON.stringify(pointer, null, 2) + "\n");
fs.renameSync(temp, target);
console.log(JSON.stringify({ status: "activated", dataVersion: pointer.dataVersion, previousSnapshotsRetained: true, semanticGates: "not-recertified" }));
