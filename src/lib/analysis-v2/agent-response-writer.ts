import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { luna6ArtifactPathSchema } from "@/lib/workflow/luna6-agent-artifacts";

export const AGENT_RESPONSE_WRITER_POLICY = {
  version: "agent-response-object-writer@1",
  instruction: "Construct your single semantic response as an in-memory plain JavaScript object in your own batch-local TypeScript generation script. Import writeAgentResponseObject from src/lib/analysis-v2/agent-response-writer.ts and call it exactly once with workspaceRoot, the exact responses/N.json path and value. Execute the script using the project tsx runtime. Never hand-concatenate JSON text or serialize a JSON string. The writer only encodes your original object; it does not validate, fix, complete or replace semantic content. Preserve the generation script as provenance. Do not edit the response after writing, retry, repair or generate another output.",
} as const;

function assertData(value: unknown, ancestors = new Set<object>()): void {
  if (value === null || typeof value === "string" || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value)) return;
  if (!value || typeof value !== "object" || ancestors.has(value)) throw new Error("Response must contain finite acyclic JSON data.");
  const prototype = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) throw new Error("Response JSON objects must be plain data.");
  if (Object.getOwnPropertySymbols(value).length || Reflect.ownKeys(value).some((key) => typeof key === "string" && Object.getOwnPropertyDescriptor(value, key)?.get)) throw new Error("Response JSON must not contain symbols or accessors.");
  ancestors.add(value);
  for (const child of Object.values(value)) assertData(child, ancestors);
  if (Array.isArray(value) && Object.keys(value).length !== value.length) throw new Error("Response JSON arrays must not be sparse or have extra properties.");
  ancestors.delete(value);
}

/** Called by the semantic agent itself. Encodes its sole object, without inspecting or repairing semantics. */
export function writeAgentResponseObject(input: { workspaceRoot: string; responsePath: string; value: unknown }) {
  luna6ArtifactPathSchema.parse(input.responsePath);
  if (!/^\.runtime\/agent-gates\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/attempt-[1-9]\d*\/responses\/\d+\.json$/.test(input.responsePath)) throw new Error("Writer requires the exact declared batch response path.");
  if (!input.value || typeof input.value !== "object" || Array.isArray(input.value)) throw new Error("Response root must be a plain JSON object, never raw JSON text.");
  assertData(input.value);
  const bytes = Buffer.from(`${JSON.stringify(input.value, null, 2)}\n`, "utf8");
  const target = path.resolve(input.workspaceRoot, ...input.responsePath.split("/"));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, bytes, { flag: "wx" });
  return { responsePath: input.responsePath, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
}
