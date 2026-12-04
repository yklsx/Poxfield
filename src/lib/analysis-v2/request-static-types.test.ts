import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import * as types from "./request-static-types";
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) { const target = fs.realpathSync(root); if (!target.startsWith(path.resolve(os.tmpdir()) + path.sep) || !path.basename(target).startsWith("pox-static-types-")) throw new Error("Unexpected cleanup target"); fs.rmSync(target, { recursive: true }); } });
const schema = { type: "object", required: ["cards"], additionalProperties: false, properties: { cards: { type: "array", minItems: 2, maxItems: 2, prefixItems: [
  { type: "object", required: ["id", "locator"], additionalProperties: false, properties: { id: { const: "short-card" }, locator: { enum: ["face[0].oracleText#line:1", "face[0].oracleText#line:2"] } } },
  { type: "object", required: ["id", "locator"], additionalProperties: false, properties: { id: { const: "long-card" }, locator: { enum: ["face[0].oracleText#line:1", "face[0].oracleText#line:2", "face[0].oracleText#line:3"] } } },
] } } };
describe("request-bound schema static type projection", () => {
  it("preserves card-specific literal domains and exact tuple positions in real TypeScript compilation", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "pox-static-types-")); roots.push(root);
    const result = types.emitJsonSchemaStaticType(schema);
    const source = `${result.source}\nconst valid: Response = { cards: [{ id: "short-card", locator: "face[0].oracleText#line:2" }, { id: "long-card", locator: "face[0].oracleText#line:3" }] };\n// @ts-expect-error A source line from the other card cannot satisfy this card's identity.\nconst invalid: Response = { cards: [{ id: "short-card", locator: "face[0].oracleText#line:3" }, { id: "long-card", locator: "face[0].oracleText#line:3" }] };\n// @ts-expect-error Exact tuple requires every assigned card.\nconst missing: Response = { cards: [] };\nvoid valid; void invalid; void missing;\n`;
    fs.writeFileSync(path.join(root, "case.ts"), source);
    const checked = spawnSync(process.execPath, [path.resolve("node_modules/typescript/lib/tsc.js"), "--strict", "--noEmit", "--skipLibCheck", "--types", "node", "--typeRoots", path.resolve("node_modules/@types"), path.join(root, "case.ts")], { encoding: "utf8", timeout: 30000, windowsHide: true });
    expect(checked.error).toBeUndefined(); expect(checked.status, checked.stdout + checked.stderr).toBe(0);
  }, 40000);
  it("handles local references, nullable alternatives, arrays and escaped property names", () => {
    const result = types.emitJsonSchemaStaticType({ $defs: { value: { anyOf: [{ type: "string" }, { type: "null" }] } }, type: "object", required: ['quote"key'], properties: { 'quote"key': { $ref: "#/$defs/value" }, list: { type: "array", minItems: 1, items: { type: "integer" } } }, additionalProperties: false });
    expect(result.source).toContain('"quote\\\"key"');
    expect(result.source).toContain("null"); expect(result.source).toContain("number");
    expect(result.source).not.toContain("any;");
  });
  it.each([{ type: "mystery" }, { $ref: "https://example.test/schema" }, { $ref: "#/$defs/missing" }, { $defs: { loop: { $ref: "#/$defs/loop" } }, $ref: "#/$defs/loop" }, { if: {}, then: {} }, { not: { type: "string" } }])("fails on unsupported or unresolved grammar instead of widening to an unchecked type", (schema) => {
    expect(() => types.emitJsonSchemaStaticType(schema)).toThrow(/unsupported|reference|cycle|grammar/i);
  });
  it("keeps explicitly unconstrained and impossible schemas distinct", () => {
    expect(types.emitJsonSchemaStaticType(true).source).toContain("unknown");
    expect(types.emitJsonSchemaStaticType(false).source).toContain("never");
    expect(types.emitJsonSchemaStaticType({ not: {} }).source).toContain("never");
  });
  it("enforces deterministic expansion budgets without emitting a truncated contract", () => {
    expect(() => types.emitJsonSchemaStaticType(schema, { maximumNodes: 1, maximumCharacters: 10000 })).toThrow(/budget/i);
    expect(() => types.emitJsonSchemaStaticType(schema, { maximumNodes: 1000, maximumCharacters: 20 })).toThrow(/budget/i);
  });
});
