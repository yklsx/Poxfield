import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { loadDeckCorpus, validateDeckCorpusEvidence } from "../src/lib/deck-corpus";
import { hashLuna6Bytes, luna6ArtifactPathSchema, parseLuna6GateRequestArtifact } from "../src/lib/workflow/luna6-agent-artifacts";
import { createSemanticArtifactHash as hash } from "../src/lib/workflow/semantic-cache";
import { exportLuna6Attempt, importLuna6Attempt } from "../src/lib/workflow/luna6-gate-attempt";
import { SqliteWorkflowStore } from "../src/lib/workflow/sqlite-store";
import { luna6GateReceiptSchema, luna6TrackHash, type Luna6GateTrack } from "../src/lib/analysis-v2/gate-progression";
import { readFrozenNode } from "../src/lib/analysis-v2/frozen-node";
import { independentFixtureDataPathSchema, validateIndependentFixtureScope } from "../src/lib/analysis-v2/independent-fixture-scope";
import { INDEPENDENT_ANALYSIS_NODE_CONFIG } from "../src/lib/analysis-v2/independent-node-adapters";

const directory = "src/lib/analysis-v2/";
const sources = ["scripts/check-independent-analysis-fixture-gate.ts", ...["analysis-candidate-pool.ts", "candidate-plan.ts", "online-audit-catalog.ts", "online-audit.ts", "final-ledger.ts", "independent-fixture-scope.ts", "independent-node-adapters.ts", "known-combo-analysis.ts", "combo-retrieval-v2.ts", "combo-source-procedure.ts", "deck-context.ts", "intrinsic-mechanism-analysis.ts", "intrinsic-mechanism-candidates.ts", "mechanism-candidates.ts", "capability-identity.ts", "ability-contracts.ts", "ability-methods.ts", "rule-evidence.ts", "request-static-types.ts", "request-static-contract.ts", "agent-authoring-check.ts", "agent-authoring-verification.ts", "agent-generation-context.ts", "agent-generation-executor.ts", "agent-response-writer.ts", "frozen-node.ts", "gate-progression.ts", "intrinsic-semantics/contracts.ts"].map((name) => directory + name),
  ...["luna6-agent-artifacts.ts", "luna6-gate-attempt.ts", "semantic-invocation-records.ts", "semantic-cache.ts", "contracts.ts", "nodes/d12-mana-analysis.ts"].map((name) => `src/lib/workflow/${name}`)];
const tests = [...["analysis-candidate-pool.test.ts", "candidate-plan.test.ts", "online-audit-catalog.test.ts", "online-audit.test.ts", "online-audit-static.test.ts", "final-ledger.test.ts", "independent-fixture-scope.test.ts", "known-combo-analysis.test.ts", "deck-context.test.ts", "intrinsic-mechanism-analysis.test.ts", "frozen-node.test.ts", "request-static-contract.test.ts", "request-static-types.test.ts", "agent-authoring-check.test.ts"].map((name) => directory + name), "src/lib/__tests__/luna6-agent-artifacts.test.ts", "src/lib/__tests__/luna6-gate-attempt.test.ts"];
const read = (file: string) => fs.readFileSync(file, "utf8");
function immutable(file: string, value: unknown) { luna6ArtifactPathSchema.parse(file); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", flag: "wx" }); }
function verifyTests(file: string) {
  const report = z.object({ success: z.literal(true), startTime: z.number(), numFailedTests: z.literal(0), numFailedTestSuites: z.literal(0), numPassedTests: z.number().positive(), testResults: z.array(z.object({ name: z.string(), status: z.literal("passed") }).passthrough()) }).passthrough().parse(JSON.parse(read(file)));
  for (const test of tests) if (!report.testResults.some((item) => path.resolve(item.name) === path.resolve(test))) throw new Error(`Missing independent offline suite: ${test}`);
  for (const source of [...sources, ...tests]) if (fs.statSync(source).mtimeMs > report.startTime) throw new Error(`Independent fixture proof predates relevant code: ${source}`);
  return report;
}
async function main() {
  const args = process.argv.slice(2), options = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) { if (!["--node", "--mode", "--source", "--corpus-report", "--tests", "--gate0-receipt", "--run-id", "--manifest"].includes(args[i]) || !args[i + 1] || options.has(args[i])) throw new Error("Use explicit unique fixture Gate arguments; only Gate 0/1 are supported."); options.set(args[i], args[i + 1]); }
  const required = (key: string) => { const value = options.get(key); if (!value) throw new Error(`${key} is required; no latest lookup.`); return value; };
  const nodeId = z.enum(["S-23", "S-24", "A-31"]).parse(required("--node")), mode = z.enum(["gate0", "export", "import"]).parse(required("--mode")), config = INDEPENDENT_ANALYSIS_NODE_CONFIG[nodeId], gate = mode === "gate0" ? 0 : 1;
  const sourcePath = independentFixtureDataPathSchema.parse(required("--source")), source = validateIndependentFixtureScope(JSON.parse(read(sourcePath)), nodeId, config.adapter.nodeVersion, gate), input = config.adapter.parseInput(source.input);
  if (hash(input) !== source.inputHash) throw new Error("Fixture input differs from current exact node contract.");
  const corpusReport = independentFixtureDataPathSchema.parse(required("--corpus-report")); validateDeckCorpusEvidence(loadDeckCorpus(path.resolve("tests/deck-corpus")), JSON.parse(read(corpusReport)));
  const info = config.sourceInfo(input), track: Luna6GateTrack = { nodeId, nodeVersion: config.adapter.nodeVersion, promptVersion: config.promptVersion, schemaVersion: config.schemaVersion, policyVersion: config.policyVersion, taxonomyVersion: config.taxonomyVersion,
    corpusVersion: "derived-mutation-fixtures@1", cardDataVersion: info.cardDataVersion, rulesVersion: info.rulesVersion, rulesSha256: info.rulesSha256, workflowVersion: "independent-derived-fixture-gate@1", modelSnapshot: "gpt-6-luna", reasoningEffort: "high", sourceHashes: sources.map((file) => ({ path: file, sha256: hashLuna6Bytes(read(file)) })) };
  const trackHash = luna6TrackHash(track), root = `.runtime/agent-gates/${nodeId}/${config.adapter.nodeVersion}/fixture-gates/${trackHash}`, receiptPath = `${root}/gate-${gate}.json`;
  if (fs.existsSync(receiptPath)) throw new Error("This independent fixture Gate has already passed; no lucky rerun.");
  if (mode === "gate0") {
    const file = luna6ArtifactPathSchema.parse(required("--tests")), report = verifyTests(file);
    immutable(`${root}/track.json`, track);
    immutable(`${root}/scope.json`, { schemaVersion: "IndependentFixtureGateScope@1", sourcePath, sourceSha256: hashLuna6Bytes(read(sourcePath)), origin: source.origin, inputHash: source.inputHash, corpusPreflightPath: corpusReport, corpusPreflightSha256: hashLuna6Bytes(read(corpusReport)), isRealDeckGate: false, productionPublished: false });
    immutable(receiptPath, { schemaVersion: "Luna6GateReceipt@1", gateLevel: 0, trackHash, status: "passed", corpusEntryId: "offline-contracts", evidencePath: file, evidenceSha256: hashLuna6Bytes(read(file)) });
    process.stdout.write(`${nodeId} derived-fixture Gate 0: ${report.numPassedTests} offline tests.\n${receiptPath}\n`); return;
  }
  const priorPath = luna6ArtifactPathSchema.parse(required("--gate0-receipt")), prior = luna6GateReceiptSchema.parse(JSON.parse(read(priorPath)));
  if (prior.gateLevel !== 0 || prior.trackHash !== trackHash || hashLuna6Bytes(read(prior.evidencePath)) !== prior.evidenceSha256) throw new Error("Matching current independent Gate 0 proof is required.");
  verifyTests(prior.evidencePath);
  const scope = z.object({ sourcePath: z.string(), sourceSha256: sha(), inputHash: sha(), corpusPreflightPath: z.string(), corpusPreflightSha256: sha() }).passthrough().parse(JSON.parse(read(`${root}/scope.json`)));
  if (scope.sourcePath !== sourcePath || scope.sourceSha256 !== hashLuna6Bytes(read(sourcePath)) || scope.inputHash !== source.inputHash || scope.corpusPreflightPath !== corpusReport || scope.corpusPreflightSha256 !== hashLuna6Bytes(read(corpusReport))) throw new Error("Fixture Gate source/preflight scope changed.");
  const metadata = { gateLevel: 1, corpusVersion: track.corpusVersion, corpusEntryId: `derived-mutation:${source.fixtureId}`, workflowVersion: track.workflowVersion };
  if (mode === "export") {
    const requests = config.buildRequests(input, { ...metadata, runId: required("--run-id"), attempt: 1, createdAt: new Date().toISOString() });
    if (!requests.length) throw new Error("An empty deterministic source cannot establish a nonempty semantic Gate 1.");
    const manifest = exportLuna6Attempt({ workspaceRoot: process.cwd(), requestBytes: requests.map((request) => request.serialized) });
    process.stdout.write(`${requests.length} independent derived-fixture requests exported; no model call or real-deck Gate claimed.\n${manifest.manifestPath}\n`); return;
  }
  const manifestPath = luna6ArtifactPathSchema.parse(required("--manifest")), manifest = z.object({ batches: z.array(z.object({ requestPath: z.string(), requestSha256: z.string() }).passthrough()).min(1) }).passthrough().parse(JSON.parse(read(manifestPath))), first = parseLuna6GateRequestArtifact(read(manifest.batches[0].requestPath)).artifact;
  const expected = config.buildRequests(input, { ...metadata, runId: first.runId, attempt: first.attempt, createdAt: first.createdAt });
  if (expected.length !== manifest.batches.length || expected.some((request, index) => request.artifactHash !== manifest.batches[index].requestSha256)) throw new Error("Fixture Gate requests differ from complete current node/source/provenance.");
  const store = new SqliteWorkflowStore(path.resolve("data/workflow-runs.sqlite"));
  try {
    const result = await importLuna6Attempt({ workspaceRoot: process.cwd(), manifestPath, store, batchSchema: (request) => config.adapter.batchSchema(input, request.expectedEntityIds), nodeSchema: config.adapter.nodeSchema(input), validateBatch: (output, request) => config.adapter.validateBatch(input, output, request.expectedEntityIds), assemble: (outputs) => config.adapter.assemble(input, outputs), validateNode: (output) => config.adapter.validateNode(input, output), evidenceReferences: info.evidenceReferences, completedAt: new Date().toISOString() });
    if (result.status !== "success") { process.stdout.write(`${JSON.stringify(result)}\n`); return; }
    immutable(receiptPath, { schemaVersion: "Luna6GateReceipt@1", gateLevel: 1, trackHash, status: "passed", corpusEntryId: metadata.corpusEntryId, evidencePath: result.fixturePath, evidenceSha256: hashLuna6Bytes(read(result.fixturePath)) });
    readFrozenNode({ fixturePath: result.fixturePath, receiptPath, read, exists: fs.existsSync, adapter: config.adapter });
    process.stdout.write(`${nodeId} derived-fixture Gate 1 structural pass; no representative/full-deck acceptance.\n${receiptPath}\n`);
  } finally { store.close(); }
}
function sha() { return z.string().regex(/^[a-f0-9]{64}$/); }
main().catch((error) => { process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`); process.exitCode = 1; });
