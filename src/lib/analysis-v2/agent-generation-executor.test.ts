import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createMechanismFixture } from "./__fixtures__/mechanism-fixture";
import { buildS20AbilityRequestsV4 } from "./s20-abilities-v4";
import * as executor from "./agent-generation-executor";
import type { AgentGenerationContext } from "./agent-generation-context";
import { hashLuna6Bytes } from "@/lib/workflow/luna6-agent-artifacts";
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) { const target = fs.realpathSync(root); if (!target.startsWith(path.resolve(os.tmpdir()) + path.sep) || !path.basename(target).startsWith("pox-generation-executor-")) throw new Error("Unexpected cleanup target"); fs.rmSync(target, { recursive: true }); } });
function setup() {
  const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pox-generation-executor-")); roots.push(workspaceRoot);
  const request = buildS20AbilityRequestsV4(createMechanismFixture().s20Input, { runId: "synthetic", attempt: 1, gateLevel: 1, corpusVersion: "synthetic", corpusEntryId: "synthetic", workflowVersion: "test", createdAt: "2026-10-29T06:00:00.000Z" })[0];
  const base = ".runtime/agent-gates/S-20/5.3.0/synthetic/attempt-1", requestPath = `${base}/requests/0.json`;
  const write = (file: string, content: string) => { const target = path.join(workspaceRoot, file); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, content, { flag: "wx" }); };
  write(requestPath, request.serialized); write(`${base}/generation/0.ts`, "// Synthetic generator source; never a real semantic call.\n");
  const verifyAuthoring = async () => ({ schemaVersion: "AgentAuthoringVerification@1" as const, requestSha256: request.artifactHash, generatorSha256: hashLuna6Bytes(fs.readFileSync(path.join(workspaceRoot, `${base}/generation/0.ts`), "utf8")), contractSha256: "a".repeat(64), configurationSha256: "b".repeat(64) });
  return { workspaceRoot, requestPath, base, write, verifyAuthoring };
}
describe("mechanical semantic generation transport", () => {
  it("never loads or invokes authoring code that has not passed the mandatory compiler check", async () => {
    const sample = setup(); let calls = 0;
    await expect(executor.executeAgentGeneration({ ...sample, verifyAuthoring: async () => { throw new Error("TypeScript authoring failed"); }, loadGenerator: async () => { calls++; return { default: () => ({}) }; } })).rejects.toThrow(/authoring/i);
    expect(calls).toBe(0); expect(fs.existsSync(path.join(sample.workspaceRoot, `${sample.base}/responses/0.json`))).toBe(false);
  });
  it("invokes one generator with frozen context and derives the sole response and source receipt", async () => {
    const sample = setup(); let count = 0;
    const result = await executor.executeAgentGeneration({ ...sample, loadGenerator: async () => ({ default: (context: AgentGenerationContext) => { count++; return { schemaVersion: "Synthetic@1", observedIds: context.request.expectedEntityIds, message: "Not a model acceptance result." }; } }) });
    expect(count).toBe(1);
    expect(result.responsePath).toBe(`${sample.base}/responses/0.json`);
    expect(JSON.parse(fs.readFileSync(path.join(sample.workspaceRoot, result.responsePath), "utf8"))).toMatchObject({ observedIds: ["maker", "sacrifice", "payoff"] });
    expect(JSON.parse(fs.readFileSync(path.join(sample.workspaceRoot, `${sample.base}/generation/0.receipt.json`), "utf8"))).toMatchObject({ generatorSha256: expect.stringMatching(/^[a-f0-9]{64}$/), responseSha256: result.sha256 });
  });
  it.each(["failure.json", "validated-fixture.json", "responses/0.json", "generation/0.receipt.json"])("does not invoke generation after an existing %s", async (file) => {
    const sample = setup(); sample.write(`${sample.base}/${file}`, "{}"); let count = 0;
    await expect(executor.executeAgentGeneration({ ...sample, loadGenerator: async () => { count++; return { default: () => ({}) }; } })).rejects.toThrow(/terminal|existing|receipt/i);
    expect(count).toBe(0);
  });
  it("fails one bad function result without schema feedback, repair or another invocation", async () => {
    const sample = setup(); let count = 0;
    await expect(executor.executeAgentGeneration({ ...sample, loadGenerator: async () => ({ default: () => { count++; return '{"raw":"text"}'; } }) })).rejects.toThrow(/object|JSON/i);
    expect(count).toBe(1); expect(fs.existsSync(path.join(sample.workspaceRoot, `${sample.base}/responses/0.json`))).toBe(false);
  });
});
