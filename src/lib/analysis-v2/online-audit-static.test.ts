import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createCandidatePlanFixture } from "./__fixtures__/candidate-plan-fixture";
import { assembleCandidatePlanOutput } from "./candidate-plan";
import { buildCompleteOnlineAuditCatalog } from "./online-audit-catalog";
import { createOnlineAuditBatchSchema } from "./online-audit";
import { emitJsonSchemaStaticType } from "./request-static-types";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) { const resolved = fs.realpathSync(root); if (!resolved.startsWith(path.resolve(os.tmpdir()) + path.sep) || !path.basename(resolved).startsWith("pox-a31-static-")) throw new Error("Unexpected cleanup target."); fs.rmSync(resolved, { recursive: true }); } });
function fixture() {
  const sample = createCandidatePlanFixture(), planOutput = assembleCandidatePlanOutput(sample.input, [sample.batch]), source = { schemaVersion: "CompleteOnlineAuditSource@1", planInput: sample.input, planOutput, planOutputHash: hash(planOutput) }, catalog = buildCompleteOnlineAuditCatalog(source), claims = catalog.catalog.claims.slice(0, 12);
  const schema = z.toJSONSchema(createOnlineAuditBatchSchema(source, claims.map((claim) => claim.claimId)), { io: "input" });
  return { schema, raw: { schemaVersion: "A31OnlineAuditBatch@1", reviews: claims.map((claim) => ({ claimId: claim.claimId, statementHash: claim.statementHash, verdict: "accepted", reason: "Derived mutation only", evidenceIds: claim.evidenceIds })) } };
}
describe("A-31 runtime/static exact batch cardinality", () => {
  it("exports explicit tuple minimum and maximum in the exact input JSON schema", () => {
    const sample = fixture(); expect(sample.schema.properties?.reviews).toMatchObject({ minItems: 12, maxItems: 12 });
  });
  it("rejects surplus and missing review literals in real strict TypeScript compilation", () => {
    const sample = fixture(), root = fs.mkdtempSync(path.join(os.tmpdir(), "pox-a31-static-")); roots.push(root);
    const source = `${emitJsonSchemaStaticType(sample.schema).source}\nconst valid:Response=${JSON.stringify(sample.raw)};\n// @ts-expect-error Surplus context claims are not output review units.\nconst extra:Response=${JSON.stringify({ ...sample.raw, reviews: [...sample.raw.reviews, sample.raw.reviews[0]] })};\n// @ts-expect-error All twelve assigned review units are required.\nconst missing:Response=${JSON.stringify({ ...sample.raw, reviews: [] })};\nvoid valid;void extra;void missing;\n`;
    fs.writeFileSync(path.join(root, "case.ts"), source);
    const result = spawnSync(process.execPath, [path.resolve("node_modules/typescript/bin/tsc"), "--strict", "--noEmit", "--skipLibCheck", "--types", "node", "--typeRoots", path.resolve("node_modules/@types"), path.join(root, "case.ts")], { windowsHide: true, encoding: "utf8", timeout: 30000 });
    expect(result.error).toBeUndefined(); expect(result.status, result.stdout + result.stderr).toBe(0);
  }, 40000);
});
