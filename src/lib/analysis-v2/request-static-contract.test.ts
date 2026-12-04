import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { createLuna6GateRequestArtifact } from "@/lib/workflow/luna6-agent-artifacts";
import { createSemanticArtifactHash } from "@/lib/workflow/semantic-cache";
import { createMechanismFixture } from "./__fixtures__/mechanism-fixture";
import { buildS20AbilityRequestsV5 } from "./s20-abilities-v5";
import * as contract from "./request-static-contract";
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) { const target = fs.realpathSync(root); if (!target.startsWith(path.resolve(os.tmpdir()) + path.sep) || !path.basename(target).startsWith("pox-static-contract-")) throw new Error("Unexpected cleanup target"); fs.rmSync(target, { recursive: true }); } });
function fixture() {
  const input = { schemaVersion: "SyntheticInput@1" }, task = { schemaVersion: "SyntheticTask@1", cards: [{ oracleId: "a", text: 'Quote " and Unicode 中文.' }] };
  const request = createLuna6GateRequestArtifact({ nodeId: "S-20", nodeVersion: "5.4.0", runId: "synthetic", attempt: 1, gateLevel: 1, sampleSize: null, corpusVersion: "synthetic", corpusEntryId: "synthetic", nodeInput: input, nodeInputHash: createSemanticArtifactHash(input), cardDataVersion: "test", rulesVersion: "test", workflowVersion: "test", promptVersion: "test", outputSchemaVersion: "SyntheticBatch@1", outputJsonSchema: { type: "object", required: ["oracleId"], additionalProperties: false, properties: { oracleId: { const: "a" } } }, policyVersion: "test", taxonomyVersion: "test", batchIndex: 0, batchCount: 1, expectedEntityIds: ["a"], messages: [{ role: "user", content: JSON.stringify(task) }], maximumOutputTokens: 1000, createdAt: "2026-10-30T00:00:00.000Z" });
  const requestPath = ".runtime/agent-gates/S-20/5.4.0/synthetic/attempt-1/requests/0.json";
  return { request, requestPath, task };
}
describe("immutable request-bound static authoring contract", () => {
  it("emits literal task data and response types that compile and bind to the same immutable request", () => {
    const { request, requestPath } = fixture(), root = fs.mkdtempSync(path.join(os.tmpdir(), "pox-static-contract-")); roots.push(root);
    const result = contract.createRequestStaticContract({ workspaceRoot: process.cwd(), requestPath, requestSerialized: request.serialized });
    expect(result.contractPath).toBe(requestPath.replace("/requests/0.json", "/generation/contract-0.ts"));
    expect(result.requestSha256).toBe(request.artifactHash);
    fs.writeFileSync(path.join(root, "contract.ts"), result.source);
    const contextImport = path.resolve("src/lib/analysis-v2/agent-generation-context").replaceAll("\\", "/");
    fs.writeFileSync(path.join(root, "case.ts"), `import {readTask,type Response} from "./contract";\nimport {createAgentGenerationContext} from ${JSON.stringify(contextImport)};\nconst context=createAgentGenerationContext(${JSON.stringify(requestPath)},${JSON.stringify(request.serialized)});\nconst task=readTask(context);\nconst response:Response={oracleId:task.cards[0].oracleId};\n// @ts-expect-error The request-bound literal cannot be widened to another card identity.\nconst invalid:Response={oracleId:"b"};\nif(response.oracleId!=="a")throw new Error("identity");\nlet rejected=false;try{readTask({...context,requestSha256:"f".repeat(64)});}catch{rejected=true;}if(!rejected)throw new Error("binding");\nif(!Object.isFrozen(task.cards))throw new Error("mutable task");\nvoid invalid;\n`);
    fs.writeFileSync(path.join(root, "tsconfig.json"), JSON.stringify({ extends: path.resolve("tsconfig.json").replaceAll("\\", "/"), compilerOptions: { incremental: false, types: ["node"], typeRoots: [path.resolve("node_modules/@types")] }, include: ["case.ts", "contract.ts"], exclude: [] }));
    const checked = spawnSync(process.execPath, [path.resolve("node_modules/typescript/lib/tsc.js"), "--project", path.join(root, "tsconfig.json")], { encoding: "utf8", timeout: 30000, windowsHide: true });
    expect(checked.status, checked.stdout + checked.stderr).toBe(0);
    const executed = spawnSync(process.execPath, [path.resolve("node_modules/tsx/dist/cli.mjs"), path.join(root, "case.ts")], { encoding: "utf8", timeout: 30000, windowsHide: true });
    expect(executed.status, executed.stdout + executed.stderr).toBe(0);
  }, 70000);
  it("is deterministic and refuses a request path from another batch", () => {
    const { request, requestPath } = fixture(), options = { workspaceRoot: process.cwd(), requestPath, requestSerialized: request.serialized };
    expect(contract.createRequestStaticContract(options)).toEqual(contract.createRequestStaticContract(options));
    expect(() => contract.createRequestStaticContract({ ...options, requestPath: requestPath.replace("/0.json", "/1.json") })).toThrow(/path|identity/i);
  });
  it("compiles the complete source-bound S-20 schema with real node DTO fixtures", () => {
    const fixture = createMechanismFixture(), request = buildS20AbilityRequestsV5(fixture.s20Input, { runId: "synthetic-full", attempt: 1, gateLevel: 1, corpusVersion: "synthetic", corpusEntryId: "synthetic", workflowVersion: "test", createdAt: "2026-10-30T00:00:00.000Z" })[0];
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "pox-static-contract-")); roots.push(root);
    const result = contract.createRequestStaticContract({ workspaceRoot: process.cwd(), requestPath: ".runtime/agent-gates/S-20/5.4.0/synthetic-full/attempt-1/requests/0.json", requestSerialized: request.serialized });
    fs.writeFileSync(path.join(root, "contract.ts"), result.source);
    fs.writeFileSync(path.join(root, "case.ts"), `import type {Response} from "./contract";\nconst valid:Response=${JSON.stringify({ schemaVersion: "S20AbilityBatch@4", cards: fixture.s20Output.cards })};\nvoid valid;\n`);
    fs.writeFileSync(path.join(root, "tsconfig.json"), JSON.stringify({ extends: path.resolve("tsconfig.json").replaceAll("\\", "/"), compilerOptions: { incremental: false, types: ["node"], typeRoots: [path.resolve("node_modules/@types")] }, include: ["case.ts", "contract.ts"], exclude: [] }));
    const checked = spawnSync(process.execPath, [path.resolve("node_modules/typescript/lib/tsc.js"), "--project", path.join(root, "tsconfig.json")], { encoding: "utf8", timeout: 30000, windowsHide: true });
    expect(checked.status, checked.stdout + checked.stderr).toBe(0);
  }, 40000);
});
