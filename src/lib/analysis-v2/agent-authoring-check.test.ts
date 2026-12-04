import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { createLuna6GateRequestArtifact, hashLuna6Bytes } from "@/lib/workflow/luna6-agent-artifacts";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import { createRequestStaticContract } from "./request-static-contract";
import { verifyAgentAuthoring } from "./agent-authoring-check";
const roots: string[] = [];
afterEach(() => {
  const parent = path.resolve(".runtime/agent-gates/S-20/7.0.0") + path.sep;
  for (const root of roots.splice(0)) { const target = fs.realpathSync(root); if (!target.startsWith(parent) || !path.basename(target).startsWith("authoring-check-test-")) throw new Error("Unexpected authoring test cleanup target"); fs.rmSync(target, { recursive: true }); }
});
function fixture() {
  const runId = `authoring-check-test-${randomUUID()}`, base = `.runtime/agent-gates/S-20/7.0.0/${runId}/attempt-1`, workspaceRoot = process.cwd(), requestPath = `${base}/requests/0.json`, nodeInput = { schemaVersion: "DerivedMutation@1" };
  roots.push(path.resolve(base, ".."));
  const request = createLuna6GateRequestArtifact({ nodeId: "S-20", nodeVersion: "7.0.0", runId, attempt: 1, gateLevel: 1, sampleSize: null, corpusVersion: "derived-mutation", corpusEntryId: "synthetic", nodeInput, nodeInputHash: hash(nodeInput), cardDataVersion: "test", rulesVersion: "test", workflowVersion: "test", promptVersion: "test", policyVersion: "test", taxonomyVersion: "test", outputSchemaVersion: "Synthetic@1", batchIndex: 0, batchCount: 1, expectedEntityIds: ["synthetic"], maximumOutputTokens: 1000, createdAt: "2026-10-30T00:00:00.000Z",
    outputJsonSchema: { type: "object", properties: { links: { type: "array", minItems: 1, items: { type: "object", properties: { explanation: { type: "string" } }, required: ["explanation"], additionalProperties: false } }, stage: { enum: ["engine", "conversion"] } }, required: ["links", "stage"], additionalProperties: false }, messages: [{ role: "user", content: JSON.stringify({ schemaVersion: "SyntheticTask@1" }) }],
  });
  const write = (file: string, bytes: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes); };
  write(requestPath, request.serialized);
  const contract = createRequestStaticContract({ workspaceRoot, requestPath, requestSerialized: request.serialized }); write(contract.contractPath, contract.source);
  const configurationPath = `${base}/generation/tsconfig-0.json`, generatorPath = `${base}/generation/0.ts`;
  const configuration = { extends: path.resolve("tsconfig.json").replaceAll("\\", "/"), compilerOptions: { incremental: false, strict: true, noEmit: true }, include: ["0.ts", "contract-0.ts"], exclude: ["node_modules"] };
  write(configurationPath, JSON.stringify(configuration));
  write(generatorPath, 'import type {Response} from "./contract-0"; export default function generate():Response { return {links:[{explanation:"Derived mutation only."}],stage:"engine"}; }\n');
  return { workspaceRoot, requestPath, generatorPath, contract, configurationPath, configuration, write, responsePath: `${base}/responses/0.json` };
}
describe("mandatory agent authoring compilation", () => {
  it("runs the real compiler and binds exact script/contract/config bytes without invoking a generator", () => {
    const sample = fixture(), proof = verifyAgentAuthoring(sample);
    expect(proof.generatorSha256).toBe(hashLuna6Bytes(fs.readFileSync(sample.generatorPath, "utf8")));
    expect(proof.contractSha256).toBe(sample.contract.sourceSha256);
    expect(fs.existsSync(sample.responsePath)).toBe(false);
  }, 30000);
  it("rejects missing explanations and undeclared stage values before any raw response exists", () => {
    const sample = fixture(); sample.write(sample.generatorPath, 'import type {Response} from "./contract-0"; export default function generate():Response {return {links:[{}],stage:"condition"};}\n');
    expect(() => verifyAgentAuthoring(sample)).toThrow(/authoring check failed/);
    expect(fs.existsSync(sample.responsePath)).toBe(false);
  }, 30000);
  it("rejects modified contracts and compiler file sets before running a compiler", () => {
    const sample = fixture(); fs.appendFileSync(sample.contract.contractPath, " "); let calls = 0;
    expect(() => verifyAgentAuthoring({ ...sample, runCompiler: () => { calls++; } })).toThrow(/contract.*changed/i);
    sample.write(sample.contract.contractPath, sample.contract.source); sample.write(sample.configurationPath, JSON.stringify({ ...sample.configuration, include: ["unrelated.ts"] }));
    expect(() => verifyAgentAuthoring({ ...sample, runCompiler: () => { calls++; } })).toThrow(/configuration|file set/i);
    expect(calls).toBe(0);
  });
  it("rejects a script changed while its exact compiler operation is running", () => {
    const sample = fixture();
    expect(() => verifyAgentAuthoring({ ...sample, runCompiler: () => { fs.appendFileSync(sample.generatorPath, " "); } })).toThrow(/changed during compilation/i);
  });
});
