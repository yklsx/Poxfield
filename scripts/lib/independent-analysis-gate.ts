import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { loadDeckCorpus, validateDeckCorpusEvidence } from "../../src/lib/deck-corpus";
import { hashLuna6Bytes, luna6ArtifactPathSchema, parseLuna6GateRequestArtifact, type Luna6Artifact, type Luna6GateRequest } from "../../src/lib/workflow/luna6-agent-artifacts";
import { exportLuna6Attempt, importLuna6Attempt } from "../../src/lib/workflow/luna6-gate-attempt";
import { SqliteWorkflowStore } from "../../src/lib/workflow/sqlite-store";
import { assertLuna6GateProgression, luna6GateReceiptSchema, luna6TrackHash, type Luna6GateTrack } from "../../src/lib/analysis-v2/gate-progression";
import { readFrozenNode, type FrozenNodeAdapter } from "../../src/lib/analysis-v2/frozen-node";

export interface IndependentGateSource<I> {
  input: I; corpusVersion: string; corpusEntryId: string; cardDataVersion: string; rulesVersion: string; rulesSha256: string;
}
export interface IndependentGateConfig<I, B, N> {
  adapter: FrozenNodeAdapter<I, B, N>;
  promptVersion: string; policyVersion: string; taxonomyVersion: string; schemaVersion: string; workflowVersion: string;
  sourceFiles: string[]; requiredTests: string[];
  loadSource: (file: string, gateLevel: number) => IndependentGateSource<I>;
  buildRequests: (input: I, metadata: { runId: string; attempt: number; gateLevel: number; corpusVersion: string; corpusEntryId: string; workflowVersion: string; createdAt: string }) => Luna6Artifact<Luna6GateRequest>[];
  evidenceReferences: (input: I) => Array<{ sourceId: string; locator: string }>;
}
function read(file: string) { return fs.readFileSync(file, "utf8"); }
function immutable(file: string, value: unknown) {
  luna6ArtifactPathSchema.parse(file); fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
}
/** CLI orchestration only. Node logic and routes never depend on nodeId here. */
export async function runIndependentAnalysisGate<I, B, N>(config: IndependentGateConfig<I, B, N>) {
  const args = process.argv.slice(2), options = new Map<string, string>();
  const allowed = ["--mode", "--source", "--corpus-report", "--tests", "--gate", "--run-id", "--receipts", "--manifest"];
  for (let i = 0; i < args.length; i += 2) {
    if (!allowed.includes(args[i]) || !args[i + 1] || options.has(args[i])) throw new Error("Gate arguments must be explicit unique name/value pairs.");
    options.set(args[i], args[i + 1]);
  }
  const required = (name: string) => { const value = options.get(name); if (!value) throw new Error(`${name} is required; no implicit latest source.`); return value; };
  const mode = z.enum(["gate0", "export", "import"]).parse(required("--mode"));
  const gateLevel = mode === "gate0" ? 0 : z.number().int().min(1).max(5).parse(Number(required("--gate")));
  const source = config.loadSource(required("--source"), gateLevel);
  const corpus = loadDeckCorpus(path.resolve("tests/deck-corpus"));
  const preflight = validateDeckCorpusEvidence(corpus, JSON.parse(read(required("--corpus-report"))));
  if (source.corpusVersion !== corpus.corpusVersion || source.cardDataVersion !== preflight.cardDataVersion || !corpus.entries.some((entry) => entry.id === source.corpusEntryId)) throw new Error("Explicit source no longer matches the authorized Corpus/data preflight.");
  const track: Luna6GateTrack = {
    nodeId: config.adapter.nodeId, nodeVersion: config.adapter.nodeVersion, promptVersion: config.promptVersion, schemaVersion: config.schemaVersion,
    policyVersion: config.policyVersion, taxonomyVersion: config.taxonomyVersion, corpusVersion: source.corpusVersion, cardDataVersion: source.cardDataVersion,
    rulesVersion: source.rulesVersion, rulesSha256: source.rulesSha256, workflowVersion: config.workflowVersion, modelSnapshot: "gpt-6-luna", reasoningEffort: "high",
    sourceHashes: config.sourceFiles.map((file) => ({ path: file, sha256: hashLuna6Bytes(read(file)) })),
  };
  const trackHash = luna6TrackHash(track), gateRoot = `.runtime/agent-gates/${track.nodeId}/${track.nodeVersion}/gates/${trackHash}`;
  const verifyTests = (file: string) => {
    const report = z.object({ success: z.literal(true), startTime: z.number(), numFailedTests: z.literal(0), numFailedTestSuites: z.literal(0), numPassedTests: z.number().positive(), testResults: z.array(z.object({ name: z.string(), status: z.literal("passed") }).passthrough()) }).passthrough().parse(JSON.parse(read(file)));
    for (const test of config.requiredTests) if (!report.testResults.some((result) => path.resolve(result.name) === path.resolve(test))) throw new Error(`Missing offline contract suite: ${test}`);
    for (const source of [...config.sourceFiles, ...config.requiredTests]) if (fs.statSync(source).mtimeMs > report.startTime) throw new Error(`Offline proof predates relevant code/test: ${source}`);
    return report;
  };
  if (mode === "gate0") {
    const file = required("--tests"); luna6ArtifactPathSchema.parse(file); const report = verifyTests(file);
    const receipt = luna6GateReceiptSchema.parse({ schemaVersion: "Luna6GateReceipt@1", status: "passed", gateLevel: 0, trackHash, corpusEntryId: "offline-contracts", evidencePath: file, evidenceSha256: hashLuna6Bytes(read(file)) });
    immutable(`${gateRoot}/track.json`, track); immutable(`${gateRoot}/gate-0.json`, receipt);
    process.stdout.write(`Gate 0 passed: ${report.numPassedTests} offline tests.\nReceipt: ${gateRoot}/gate-0.json\n`); return;
  }
  if (fs.existsSync(`${gateRoot}/gate-${gateLevel}.json`)) throw new Error("This Gate has already passed; it cannot be rerun for a lucky output.");
  const receipts = required("--receipts").split(",").map((file) => {
    luna6ArtifactPathSchema.parse(file); const receipt = luna6GateReceiptSchema.parse(JSON.parse(read(file)));
    if (receipt.trackHash !== trackHash || hashLuna6Bytes(read(receipt.evidencePath)) !== receipt.evidenceSha256) throw new Error("Prior Gate evidence or provenance changed.");
    if (receipt.gateLevel === 0) verifyTests(receipt.evidencePath);
    else readFrozenNode({ fixturePath: receipt.evidencePath, receiptPath: file, read, exists: fs.existsSync, adapter: config.adapter });
    return receipt;
  });
  assertLuna6GateProgression({ track, gateLevel, corpusEntryId: source.corpusEntryId, receipts });
  const metadata = { gateLevel, corpusVersion: source.corpusVersion, corpusEntryId: source.corpusEntryId, workflowVersion: config.workflowVersion };
  if (mode === "export") {
    const requests = config.buildRequests(source.input, { ...metadata, runId: required("--run-id"), attempt: 1, createdAt: new Date().toISOString() });
    if (!requests.length) throw new Error("An empty deterministic input does not establish a semantic Gate. Select a declared nonempty structural scenario.");
    const manifest = exportLuna6Attempt({ workspaceRoot: process.cwd(), requestBytes: requests.map((request) => request.serialized) });
    process.stdout.write(`${requests.length} independent requests exported; no model call.\nManifest: ${manifest.manifestPath}\n`); return;
  }
  const manifestPath = required("--manifest"); luna6ArtifactPathSchema.parse(manifestPath);
  const manifest = z.object({ batches: z.array(z.object({ requestPath: luna6ArtifactPathSchema, requestSha256: z.string() }).passthrough()).min(1) }).passthrough().parse(JSON.parse(read(manifestPath)));
  const first = parseLuna6GateRequestArtifact(read(manifest.batches[0].requestPath)).artifact;
  const expected = config.buildRequests(source.input, { ...metadata, runId: first.runId, attempt: first.attempt, createdAt: first.createdAt });
  if (expected.length !== manifest.batches.length || expected.some((request, index) => request.artifactHash !== manifest.batches[index].requestSha256)) throw new Error("Requests do not match the explicit input and current node track.");
  const store = new SqliteWorkflowStore(path.resolve("data/workflow-runs.sqlite"));
  try {
    const result = await importLuna6Attempt({ workspaceRoot: process.cwd(), manifestPath, store,
      batchSchema: (request) => config.adapter.batchSchema(source.input, request.expectedEntityIds), nodeSchema: config.adapter.nodeSchema(source.input),
      validateBatch: (output, request) => config.adapter.validateBatch(source.input, output, request.expectedEntityIds), assemble: (outputs) => config.adapter.assemble(source.input, outputs),
      validateNode: (output) => config.adapter.validateNode(source.input, output), evidenceReferences: config.evidenceReferences(source.input), completedAt: new Date().toISOString(),
    });
    if (result.status !== "success") { process.stdout.write(`${JSON.stringify(result, null, 2)}\n`); return; }
    const receipt = luna6GateReceiptSchema.parse({ schemaVersion: "Luna6GateReceipt@1", status: "passed", gateLevel, trackHash, corpusEntryId: source.corpusEntryId, evidencePath: result.fixturePath, evidenceSha256: hashLuna6Bytes(read(result.fixturePath)) });
    immutable(`${gateRoot}/gate-${gateLevel}.json`, receipt);
    process.stdout.write(`${track.nodeId} ${track.nodeVersion} Gate ${gateLevel} passed.\nFixture: ${result.fixturePath}\nReceipt: ${gateRoot}/gate-${gateLevel}.json\n`);
  } finally { store.close(); }
}
