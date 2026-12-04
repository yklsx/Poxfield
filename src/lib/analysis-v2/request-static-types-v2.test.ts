import { describe, expect, it } from "vitest";
import { emitJsonSchemaStaticType } from "./request-static-types";
import * as compact from "./request-static-types-v2";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
describe("versioned shared static response types", () => {
  it("shares repeated literal domains without widening enums, tuple positions or raising the byte budget", () => {
    const value = { type: "string", enum: Array.from({ length: 300 }, (_, i) => `rule-${i}`) };
    const schema = { type: "array", minItems: 12, maxItems: 12, prefixItems: Array.from({ length: 12 }, () => structuredClone(value)), items: false };
    const budget = { maximumNodes: 50000, maximumCharacters: 10000 };
    expect(() => emitJsonSchemaStaticType(schema, budget)).toThrow(/budget/i);
    const result = compact.emitSharedJsonSchemaStaticType(schema, budget);
    expect(result.version).toBe("request-static-types@2"); expect(result.source.match(/rule-299/g)).toHaveLength(1);
    expect(result.source).not.toContain("unknown"); expect(result.source).not.toContain("any;");
    expect(() => compact.emitSharedJsonSchemaStaticType(schema, { maximumNodes: 1, maximumCharacters: 10000 })).toThrow(/budget/i);
  });
  it("rejects recursive/unresolved refs and unsupported grammar even when other definitions were cached", () => {
    for (const schema of [{ $defs: { loop: { $ref: "#/$defs/loop" } }, $ref: "#/$defs/loop" }, { $ref: "#/$defs/missing" }, { type: "mystery" }]) expect(() => compact.emitSharedJsonSchemaStaticType(schema)).toThrow(/cycle|reference|unsupported/i);
  });
  it("compiles exact shared tuple identities and leaves historical response formats byte-exact", () => {
    const schema = { type: "array", minItems: 2, maxItems: 2, items: false, prefixItems: [
      { type: "object", properties: { id: { const: "first" }, rule: { enum: ["r1", "r2"] } }, required: ["id", "rule"], additionalProperties: false },
      { type: "object", properties: { id: { const: "second" }, rule: { enum: ["r1", "r2"] } }, required: ["id", "rule"], additionalProperties: false },
    ] };
    const projected = compact.emitResponseStaticType("RuleAlignedIntrinsicBatch@4", schema);
    expect(compact.emitResponseStaticType("RuleAlignedIntrinsicBatch@2", schema)).toEqual(emitJsonSchemaStaticType(schema));
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "pox-shared-types-"));
    try {
      const file = path.join(root, "case.ts");
      fs.writeFileSync(file, `${projected.source}\nconst valid:Response=[{id:'first',rule:'r1'},{id:'second',rule:'r2'}];\n// @ts-expect-error Shared definitions must not permit the wrong literal identity.\nconst invalid:Response=[{id:'second',rule:'r1'},{id:'second',rule:'r2'}];\n// @ts-expect-error Shared rules remain an exact enum.\nconst wrongRule:Response=[{id:'first',rule:'r3'},{id:'second',rule:'r2'}];\nvoid valid;void invalid;void wrongRule;\n`);
      const checked = spawnSync(process.execPath, [path.resolve("node_modules/typescript/lib/tsc.js"), "--strict", "--noEmit", "--skipLibCheck", "--types", "node", "--typeRoots", path.resolve("node_modules/@types"), file], { encoding: "utf8", timeout: 30000, windowsHide: true });
      expect(checked.error).toBeUndefined(); expect(checked.status, checked.stdout + checked.stderr).toBe(0);
    } finally {
      const target = fs.realpathSync(root); if (!target.startsWith(fs.realpathSync(os.tmpdir()) + path.sep) || !path.basename(target).startsWith("pox-shared-types-")) throw new Error("Unexpected cleanup path."); fs.rmSync(target, { recursive: true });
    }
  }, 40000);
});
