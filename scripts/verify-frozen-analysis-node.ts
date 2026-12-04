import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { verifyRegisteredFrozenNode } from "../src/lib/analysis-v2/frozen-source-registry";

/** Explicit read-only development provenance inspection. No model, semantic data
 * publication, latest-success update, Gate attempt or workflow result is written. */
function main() {
  const args = process.argv.slice(2), options = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    if (!["--selection", "--output"].includes(args[i]) || !args[i + 1] || options.has(args[i])) throw new Error("Use --selection <explicit JSON> --output <new .runtime/analysis-v2 inspection.json>.");
    options.set(args[i], args[i + 1]);
  }
  if (options.size !== 2) throw new Error("Both an explicit selection and new output path are required.");
  const root = process.cwd(), output = path.resolve(root, options.get("--output")!);
  if (!output.startsWith(path.resolve(root, ".runtime/analysis-v2") + path.sep) || path.extname(output) !== ".json" || fs.existsSync(output)) throw new Error("Output must be a new development inspection JSON under .runtime/analysis-v2.");
  const bytes = fs.readFileSync(path.resolve(root, options.get("--selection")!)), hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
  const selected = verifyRegisteredFrozenNode(JSON.parse(bytes.toString("utf8")), { read: (name) => fs.readFileSync(path.resolve(root, name), "utf8"), exists: (name) => fs.existsSync(path.resolve(root, name)) });
  const verifierSources = ["src/lib/analysis-v2/frozen-node.ts", "src/lib/analysis-v2/frozen-source-registry.ts", "src/lib/analysis-v2/deck-context-adapter.ts", "src/lib/analysis-v2/intrinsic-mechanism-adapter.ts", "src/lib/analysis-v2/independent-node-adapters.ts", "scripts/verify-frozen-analysis-node.ts"].map((name) => ({ path: name, sha256: hash(fs.readFileSync(path.resolve(root, name))) }));
  const result = { schemaVersion: "FrozenNodeInspectionArtifact@1", purpose: "development-node-verification", createdAt: new Date().toISOString(),
    selectionPath: options.get("--selection"), selectionFileSha256: hash(bytes), verifierSources,
    verification: selected.verification, originalInput: selected.input, originalOutput: selected.output,
    isNewSemanticOutput: false, fullAnalysisReport: false, ownerAcceptance: "pending", productionPublished: false };
  const serialized = `${JSON.stringify(result, null, 2)}\n`; fs.mkdirSync(path.dirname(output), { recursive: true }); fs.writeFileSync(output, serialized, { encoding: "utf8", flag: "wx" });
  process.stdout.write(`${JSON.stringify({ output: options.get("--output"), sha256: hash(serialized), nodeId: selected.verification.nodeId, nodeVersion: selected.verification.nodeVersion, originalRunId: selected.verification.runId, verifiedFiles: selected.verification.files.length, modelCalls: 0, isNewGatePass: false }, null, 2)}\n`);
}
try { main(); } catch (error) { process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`); process.exitCode = 1; }
