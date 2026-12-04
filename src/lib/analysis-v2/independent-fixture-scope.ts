import { z } from "zod";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
export const independentFixtureDataPathSchema = z.string().refine((value) => /^\.runtime\/analysis-v2(?:\/[A-Za-z0-9][A-Za-z0-9._-]*|-[A-Za-z0-9][A-Za-z0-9._-]*)+\.json$/.test(value), "Explicit development fixture/preflight JSON path is required without traversal.");
export const independentFixtureSourceSchema = z.object({ schemaVersion: z.literal("IndependentAnalysisFixtureSource@1"), fixtureId: z.string().regex(/^[a-z0-9][a-z0-9-]+$/),
  origin: z.object({ kind: z.literal("derived-mutation"), purpose: z.literal("independent-node-development"), realDeck: z.literal(false), productionData: z.literal(false) }).strict(),
  nodeId: z.enum(["S-23", "S-24", "A-31"]), nodeVersion: z.string().regex(/^\d+\.\d+\.\d+$/), input: z.object({ schemaVersion: z.string().min(1) }).passthrough(), inputHash: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
/** This scope cannot certify representative Corpus or complete-deck semantics. */
export function validateIndependentFixtureScope(raw: unknown, nodeId: string, nodeVersion: string, gate: number) {
  const source = independentFixtureSourceSchema.parse(raw);
  if (gate !== 0 && gate !== 1) throw new Error("Derived fixture scope permits only independent Gate 0/1; real-deck Gate 2–5 requires separate authorized Corpus evidence.");
  if (source.nodeId !== nodeId || source.nodeVersion !== nodeVersion || hash(source.input) !== source.inputHash) throw new Error("Independent fixture node/input hash identity mismatch.");
  return source;
}
