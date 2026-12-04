import { createHash, randomUUID } from "node:crypto";
import { copyFileSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { z } from "zod";
import { collectIntrinsicFacts } from "../src/lib/analysis-v2/intrinsic-semantics/contracts";
import { indexPinnedRules, pinnedRuleSourceSchema, selectRuleEvidence } from "../src/lib/analysis-v2/rule-evidence";
import { createWorkflowContentHash as hash } from "../src/lib/workflow/content-hash";
import {
  capabilityProjectionRules, capabilityProjectionVersion, projectCardCapabilities,
} from "../src/modules/data-foundation/semantics/capability-projection";
import { PreparedSemanticRepository } from "../src/modules/data-foundation/semantics/prepared-snapshot-v2";
import { basicAnalysisHandoffInputSchema, capabilitySetSchema } from "../src/modules/deck-analysis/01-basic-analysis/contracts";
import {
  capabilityConsumer, generalCapabilityConsumer, validateCapabilityBinding,
} from "../src/modules/deck-analysis/01-basic-analysis/foundation-nodes";

const cases = {
  enduring: {
    evidence: ".runtime/analysis-v2/anikthea-target-timing-20261104/basic-evidence.json",
    evidenceSha256: "b00c113003abbd812843f489a2e00bda6990155b6979759ccad335703b60bcf4",
    snapshotHash: "147f7d5a227936b21016298c505938c827bbca13bd48155a1d4b84d360ea08fa",
    manifestSha256: "605ea6178d52029b6311da21351f6fc726c9c8d58276cfce9067217239a4dd0a",
    oracles: 84,
    required: {
      "Felidar Retreat": ["modal", "grant-ability"],
      "Demon of Fate's Design": ["alternative-cast-cost"],
      "Anikthea, Hand of Erebos": ["grant-ability", "linked-exile-copy"],
      "Cacophony Unleashed": ["cast-history-condition", "grant-ability", "grant-ability"],
    },
  },
  keene: {
    evidence: ".runtime/analysis-v2/nine-fingers-keene-20261105/basic-evidence-20261107-v2.json",
    evidenceSha256: "a6a68686b91a9baee8e61535a09ce77f583bbabc258256fb506fa5c65c519a6b",
    snapshotHash: "06bc6dc32545c025a7732736735e885efbe53882f7419d1cc1e7d96ac2a3cc59",
    manifestSha256: "072d832a7e40e08cbfb0645114cb430909e2a5c6c1827584a734a12295c9cb8d",
    oracles: 99,
    required: {
      "Spelunking": ["entry-replacement"],
      "Gond Gate": ["entry-replacement"],
      "Sink into Stupor // Soporific Springs": ["entry-replacement"],
    },
  },
} as const;

const sourcePath = "config/policies/comprehensive-rules-2026-09-25.json";
const sourceFile = "src/modules/data-foundation/semantics/capability-projection.ts";
const runnerFile = "scripts/verify-capability-projection.ts";
const sha = z.string().regex(/^[a-f0-9]{64}$/);
const packetSchema = z.object({ handoff: basicAnalysisHandoffInputSchema, handoffHash: sha });
const receiptSources = z.object({
  sources: z.array(z.object({ sourceId: z.string(), dependencies: z.record(z.string(), z.unknown()) })),
});
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
function readBound(root: string, file: string, expected: string) {
  const bytes = readFileSync(path.join(root, file));
  if (sha256(bytes) !== expected) throw new Error(`Frozen file hash mismatch: ${file}`);
  return JSON.parse(bytes.toString("utf8")) as unknown;
}

function build(root: string, caseName: keyof typeof cases) {
  const selected = cases[caseName];
  const sourceIdentity = (file: string) => ({ path: file, sha256: sha256(readFileSync(path.join(root, file))) });
  const projectionSource = sourceIdentity(sourceFile);
  const verificationSource = sourceIdentity(runnerFile);
  const { handoff, handoffHash } = packetSchema.parse(readBound(root, selected.evidence, selected.evidenceSha256));
  const { semanticSelection, snapshot } = handoff;
  if (hash(handoff) !== handoffHash || semanticSelection.sha256 !== selected.manifestSha256 ||
      snapshot.contentHash !== selected.snapshotHash) throw new Error("Frozen handoff identity mismatch.");
  const physicalCards = [...snapshot.commanders, ...snapshot.mainboard].reduce((sum, card) => sum + card.quantity, 0);
  const facts = collectIntrinsicFacts(handoff.cardFacts);
  if (physicalCards !== 100 || facts.length !== selected.oracles) throw new Error("Frozen deck coverage mismatch.");
  const consumer = handoff.intrinsicCapabilities.consumer.version === "1" ? capabilityConsumer : generalCapabilityConsumer;

  function read(workspaceRoot: string, reverifyArchive: boolean) {
    const repo = new PreparedSemanticRepository({
      workspaceRoot, manifestPath: semanticSelection.path, manifestSha256: selected.manifestSha256,
      consumptionMode: "development-fixture",
    });
    try {
      const manifest = repo.manifest;
      const { sources } = receiptSources.parse(readBound(workspaceRoot, manifest.auditReceipt.relativePath, manifest.auditReceipt.sha256));
      const dependenciesBySource = Object.fromEntries(sources.map(({ sourceId, dependencies }) => [sourceId, dependencies]));
      const capabilities = capabilitySetSchema.parse(repo.readForConsumer({ consumer, readInput: { facts, dependenciesBySource } }));
      const archive = reverifyArchive ? repo.verifyArchivedProvenance() : null;
      if (manifest.eligibleRecordCount !== selected.oracles || (archive && archive.recordCount !== selected.oracles) ||
          hash(capabilities) !== handoff.capabilitySetHash || hash(capabilities) !== hash(handoff.intrinsicCapabilities)) {
        throw new Error("Strict read differs from the original frozen capabilities.");
      }
      validateCapabilityBinding({
        snapshot, semanticSelection, cardFacts: handoff.cardFacts, cardFactExtractorVersion: handoff.cardFacts[0].extractorVersion,
      }, capabilities, consumer.supportedGrammarVersions);
      return { capabilities, archive, manifest };
    } finally {
      repo.close();
    }
  }

  const original = read(root, false);
  const pinned = pinnedRuleSourceSchema.parse(JSON.parse(readFileSync(path.join(root, sourcePath), "utf8")));
  if (pinned.version !== capabilityProjectionRules.version || pinned.sha256 !== capabilityProjectionRules.sha256) {
    throw new Error("Rule source differs from the capability projection policy.");
  }
  const ruleIndex = indexPinnedRules(readFileSync(path.join(root, pinned.localPath)), pinned);
  const cards = original.capabilities.cards.map((card, index) => projectCardCapabilities({ facts: facts[index], card }));
  const ruleNumbers = new Set<string>();
  for (const card of cards) {
    if (card.actions.status !== "supported") throw new Error(`Required layout coverage missing: ${card.oracleId}`);
    for (const number of card.actions.rules) ruleNumbers.add(number);
    for (const expression of card.expressions) for (const number of expression.evidence.ruleNumbers) ruleNumbers.add(number);
  }
  for (const [name, required] of Object.entries(selected.required)) {
    const index = facts.findIndex((card) => card.name === name);
    const actual = cards[index]?.expressions.map(({ kind }) => kind).sort();
    if (!actual || hash(actual) !== hash([...required].sort())) throw new Error(`Required expression coverage missing or different: ${name}`);
  }
  const ruleEvidence = selectRuleEvidence(ruleIndex, [...ruleNumbers].sort());

  const files = [semanticSelection.path, original.manifest.database.relativePath, original.manifest.auditReceipt.relativePath];
  const isolation = mkdtempSync(path.join(tmpdir(), "pox-capability-projection-"));
  const folders = ["data/semantic-snapshots", "data/semantic-audits", "data"];
  let isolated;
  try {
    for (const folder of folders.slice(0, 2)) mkdirSync(path.join(isolation, folder), { recursive: true });
    for (const file of files) copyFileSync(path.join(root, file), path.join(isolation, file));
    process.stderr.write(`${caseName}: revalidating ${original.manifest.archiveCount} archived artifacts from the isolated snapshot.\n`);
    isolated = read(isolation, true);
    if (!isolated.archive || hash(isolated.manifest) !== hash(original.manifest) ||
        hash(isolated.capabilities) !== hash(original.capabilities)) throw new Error("Isolated strict read or archive differs from the original.");
  } finally {
    for (const file of files) rmSync(path.join(isolation, file), { force: true });
    for (const folder of folders) {
      try { rmdirSync(path.join(isolation, folder)); } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    rmdirSync(isolation);
  }
  if (hash(projectionSource) !== hash(sourceIdentity(sourceFile)) || hash(verificationSource) !== hash(sourceIdentity(runnerFile))) {
    throw new Error("Projection or verification source changed while reading the frozen inputs.");
  }

  const projection = {
    schemaVersion: capabilityProjectionVersion, label: "Agent Fixture",
    executionProof: false, productionPublished: false, caseName, physicalCards,
    oracleCount: cards.length, snapshotHash: snapshot.contentHash, basicHandoffHash: handoffHash,
    basicEvidence: { path: selected.evidence, sha256: selected.evidenceSha256 },
    semanticSelection, capabilitySetHash: handoff.capabilitySetHash, archive: { ...isolated.archive, artifactCount: original.manifest.archiveCount },
    semanticDatabase: original.manifest.database, auditReceipt: original.manifest.auditReceipt,
    projectionSource, verificationSource, ruleSource: pinned, ruleEvidence,
    required: selected.required, isolatedReadHash: hash(isolated.capabilities), modelCalls: 0, externalRequests: 0, cards,
  };
  return { projection, projectionHash: hash(projection) };
}

function main() {
  const [caseName, output, ...rest] = process.argv.slice(2);
  if ((caseName !== "enduring" && caseName !== "keene") || !output || rest.length) {
    throw new Error("Usage: tsx scripts/verify-capability-projection.ts <enduring|keene> <new-output.json>");
  }
  const root = process.cwd();
  const target = path.resolve(root, output);
  const result = build(root, caseName);
  mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.${randomUUID()}.tmp`;
  const bytes = Buffer.from(`${JSON.stringify(result, null, 2)}\n`);
  try {
    writeFileSync(temp, bytes, { flag: "wx" });
    linkSync(temp, target);
  } finally {
    rmSync(temp, { force: true });
  }
  const { projection, projectionHash } = result;
  const count = projection.cards.flatMap((card) => card.expressions).length;
  const gaps = projection.cards.flatMap((card) => card.coverage).filter(({ status }) => status === "unprojected").length;
  process.stdout.write(`${JSON.stringify({ caseName, output, sha256: sha256(bytes), projectionHash, physicalCards: projection.physicalCards,
    oracles: projection.oracleCount, archivedSources: projection.archive.sourceCount, expressions: count, unprojected: gaps, modelCalls: 0 })}\n`);
}

main();
