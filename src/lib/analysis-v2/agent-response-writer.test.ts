import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import * as writer from "./agent-response-writer";
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) { const target = fs.realpathSync(root); if (!target.startsWith(path.resolve(os.tmpdir()) + path.sep) || !path.basename(target).startsWith("pox-response-writer-")) throw new Error("Unexpected cleanup target"); fs.rmSync(target, { recursive: true }); } });
function setup() { const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pox-response-writer-")); roots.push(workspaceRoot); return { workspaceRoot, responsePath: ".runtime/agent-gates/S-20/5.2.0/synthetic/attempt-1/responses/0.json" }; }
describe("single serialization of an agent-owned structured response", () => {
  it("serializes nested data, braces and Unicode as exact valid UTF-8 JSON once", () => {
    const options = setup(), value = { schemaVersion: "Synthetic@1", cards: [{ text: '中文 } ] \\ "\n', values: [null, true, 1] }] };
    const result = writer.writeAgentResponseObject({ ...options, value });
    const bytes = fs.readFileSync(path.join(options.workspaceRoot, options.responsePath));
    expect(JSON.parse(bytes.toString("utf8"))).toEqual(value);
    expect(result.bytes).toBe(bytes.length);
    expect(result.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(bytes.subarray(0, 3).toString("hex")).not.toBe("efbbbf");
  });
  it("refuses replacement even by identical data, with no repair or second output", () => {
    const options = setup(), value = { schemaVersion: "Synthetic@1" };
    writer.writeAgentResponseObject({ ...options, value });
    expect(() => writer.writeAgentResponseObject({ ...options, value })).toThrow(/exist|immutable/i);
    expect(() => writer.writeAgentResponseObject({ ...options, value: { changed: true } })).toThrow(/exist|immutable/i);
  });
  it.each([undefined, Number.NaN, Number.POSITIVE_INFINITY, () => 1, new Date(), { a: undefined }, [undefined]])("rejects data that JSON would silently change", (value) => {
    const options = setup();
    expect(() => writer.writeAgentResponseObject({ ...options, value })).toThrow(/JSON|finite|object/i);
    expect(fs.existsSync(path.join(options.workspaceRoot, options.responsePath))).toBe(false);
  });
  it("rejects raw JSON text, cycles and paths outside a batch response", () => {
    const options = setup(), circular: Record<string, unknown> = {}; circular.self = circular;
    for (const value of ['{"valid":true}', circular]) expect(() => writer.writeAgentResponseObject({ ...options, value })).toThrow();
    expect(() => writer.writeAgentResponseObject({ ...options, responsePath: ".runtime/agent-gates/S-20/5.2.0/requests/0.json", value: {} })).toThrow();
  });
});
