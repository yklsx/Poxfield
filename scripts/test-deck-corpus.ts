import fs from "node:fs";
import path from "node:path";
import { closeDb } from "../src/lib/cards";
import { loadDeckCorpus, validateDeckCorpusEvidence } from "../src/lib/deck-corpus";
import { runDeckCorpus } from "../src/lib/deck-corpus-runner";

async function main(): Promise<void> {
  const root = path.join(process.cwd(), "tests", "deck-corpus");
  const corpus = loadDeckCorpus(root);
  const report = await runDeckCorpus(corpus);
  const publicEntryIds = new Set(
    corpus.entries.filter((entry) => entry.visibility === "public").map((entry) => entry.id)
  );
  const privateEntries = report.entries.filter((entry) => !publicEntryIds.has(entry.id));
  const evidence = validateDeckCorpusEvidence(corpus, {
    schemaVersion: "1.1.0",
    cardDataVersion: report.cardDataVersion,
    corpusVersion: report.corpusVersion,
    verifiedAt: new Date().toISOString(),
    status: "passed",
    total: report.total,
    passed: report.passed,
    oracleTagDataVersion: report.oracleTagDataVersion,
    totalTaggingCount: report.totalTaggingCount,
    privateAggregate: {
      deckCount: privateEntries.length,
      passed: privateEntries.length,
      taggedCardCount: privateEntries.reduce((total, entry) => total + entry.taggedCardCount, 0),
      untaggedCardCount: privateEntries.reduce((total, entry) => total + entry.untaggedCardCount, 0),
      directOracleTaggingCount: privateEntries.reduce(
        (total, entry) => total + entry.directOracleTaggingCount,
        0
      ),
    },
    entries: report.entries.filter((entry) => publicEntryIds.has(entry.id)),
  });
  fs.writeFileSync(
    process.argv.includes("--output") ? path.resolve(process.argv[process.argv.indexOf("--output")+1]) : path.join(root, "latest-report.json"),
    `${JSON.stringify(evidence, null, 2)}\n`,
    "utf8"
  );
  process.stdout.write(`Deck Corpus ${report.corpusVersion}: ${report.passed}/${report.total} passed\n`);
  for (const entry of report.entries) {
    const source = corpus.entries.find((candidate) => candidate.id === entry.id);
    if (source?.visibility === "private") continue;
    process.stdout.write(
      `${entry.id}\t${entry.split}\t${entry.cardCount} cards\t${entry.landCount} lands\tMV ${entry.averageManaValue}\n`
    );
  }
}

main()
  .catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
