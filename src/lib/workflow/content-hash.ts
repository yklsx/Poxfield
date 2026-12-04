import { createHash } from "node:crypto";

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, child]) => child !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, child]) => [key, stableValue(child)]),
    );
  }
  return value;
}

export function stableWorkflowJson(value: unknown): string {
  return JSON.stringify(stableValue(value));
}

export function createWorkflowContentHash(value: unknown): string {
  return createHash("sha256").update(stableWorkflowJson(value)).digest("hex");
}
