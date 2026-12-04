import { createHash } from "node:crypto";
import { z } from "zod";

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);

const intrinsicSemanticCacheIdentitySchema = z.object({
  oracleId: z.string().min(1),
  cardDataVersion: z.string().min(1),
  nodeVersion: z.string().min(1),
  promptVersion: z.string().min(1),
  modelFamily: z.string().min(1),
  modelSnapshot: z.string().min(1),
  intrinsicInputHash: sha256Schema,
}).strict();

const contextualSemanticCacheIdentitySchema = z.object({
  intrinsicOutputHash: sha256Schema,
  snapshotContextHash: sha256Schema,
  nodeVersion: z.string().min(1),
  promptVersion: z.string().min(1),
  modelFamily: z.string().min(1),
  modelSnapshot: z.string().min(1),
}).strict();

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, child]) => [key, stableValue(child)]),
    );
  }
  return value;
}

function namespacedHash(namespace: "intrinsic" | "contextual", value: unknown): string {
  const digest = createHash("sha256").update(JSON.stringify(stableValue(value))).digest("hex");
  return `${namespace}:${digest}`;
}

export function createSemanticArtifactHash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(stableValue(value))).digest("hex");
}

export interface SemanticArtifactCache {
  get(key: string): unknown | undefined;
  set(key: string, value: unknown): void;
}

export class MemorySemanticArtifactCache implements SemanticArtifactCache {
  readonly #entries = new Map<string, unknown>();

  get(key: string): unknown | undefined {
    return this.#entries.get(key);
  }

  set(key: string, value: unknown): void {
    this.#entries.set(key, value);
  }

  get size(): number {
    return this.#entries.size;
  }
}

export function createIntrinsicSemanticCacheKey(
  input: z.input<typeof intrinsicSemanticCacheIdentitySchema>,
): string {
  return namespacedHash("intrinsic", intrinsicSemanticCacheIdentitySchema.parse(input));
}

export function createContextualSemanticCacheKey(
  input: z.input<typeof contextualSemanticCacheIdentitySchema>,
): string {
  return namespacedHash("contextual", contextualSemanticCacheIdentitySchema.parse(input));
}
