import { z } from "zod";
import type { NodeManifest } from "@/lib/workflow/contracts";
import { resolvedDeckSnapshotSchema } from "@/lib/workflow/contracts";
import { externalDataLicenseSchema } from "@/lib/workflow/phase4-contracts";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import { comboSourceProcedureSchema, validateComboSourceProcedure } from "./combo-source-procedure";

const sha = z.string().regex(/^[a-f0-9]{64}$/), text = z.string().min(1);
const deckSchema = z.object({ schemaVersion: z.literal("D13DeckIdentityInput@1"), snapshotHash: sha,
  cards: z.array(z.object({ oracleId: text, name: text, quantity: z.number().int().positive(), zone: z.enum(["command", "main"]) }).strict()).min(1).max(101),
}).strict();
export const d13DeckIdentitySchema = deckSchema;
export const comboProcedureCandidateSchema = z.object({ schemaVersion: z.literal("ComboCandidate@2"), candidateId: z.string().regex(/^combo-candidate:[a-f0-9]{64}$/), deckSnapshotHash: sha,
  sourceId: z.literal("commander-spellbook-api"), sourceSnapshotVersion: text, sourceContentHash: sha, sourceRecordId: text, sourceLicense: externalDataLicenseSchema, sourceProcedure: comboSourceProcedureSchema,
  components: z.array(z.object({ oracleId: text, name: text, sourceName: text, requiredQuantity: z.number().int().positive(),
    sourceUsedFace: comboSourceProcedureSchema.shape.uses.element.shape.usedFace, sourceZoneLocations: comboSourceProcedureSchema.shape.uses.element.shape.zoneLocations, sourceMustBeCommander: comboSourceProcedureSchema.shape.uses.element.shape.mustBeCommander,
  }).strict()).min(1), verification: z.literal("candidate-not-rule-verified"), evidence: z.object({ sourceId: text, responseHash: sha, locator: text, sourceEvidenceHash: sha }).strict(),
}).strict();
export const externalComboProcedureSnapshotSchema = z.object({ schemaVersion: z.literal("ExternalComboSnapshot@2"), sourceId: z.literal("commander-spellbook-api"), sourceSnapshotVersion: text,
  sourceDeckSnapshotHash: sha, capturedAt: z.string().datetime({ offset: true }), apiSchemaSha256: sha,
  sourceQuery: z.object({ endpoint: z.string().url(), requestHash: sha, responseHash: sha }).strict(), license: externalDataLicenseSchema,
  procedures: z.array(comboSourceProcedureSchema).max(512), contentHash: sha,
}).strict();
export const D13_PROCEDURE_MANIFEST: NodeManifest = {
  nodeId: "D-13", version: "2.0.0", kind: "deterministic", responsibility: "Bind original known-combo source conditions/procedure/results and exact local components without reconstructing steps or claiming rule verification.",
  inputSchema: "D13DeckIdentityInput@1 + ExternalComboSnapshot@2", outputSchema: "ComboCandidate@2[]", dependencies: ["I-04"], cachePolicy: "current deck identity + exact source/procedure/license hashes", timeoutMs: 10000, failurePolicy: "abort-workflow", owner: "analysis-v2",
};
export function createD13DeckIdentity(raw: unknown) {
  const snapshot = resolvedDeckSnapshotSchema.parse(raw);
  return deckSchema.parse({ schemaVersion: "D13DeckIdentityInput@1", snapshotHash: snapshot.contentHash,
    cards: [...snapshot.commanders, ...snapshot.mainboard].map((card) => ({ oracleId: card.oracleId, name: card.name, quantity: card.quantity, zone: card.zone })) });
}
export function freezeComboProcedureSnapshot(options: Omit<z.infer<typeof externalComboProcedureSnapshotSchema>, "schemaVersion" | "sourceId" | "contentHash">) {
  const snapshot = externalComboProcedureSnapshotSchema.parse({ ...options, schemaVersion: "ExternalComboSnapshot@2", sourceId: "commander-spellbook-api", contentHash: hash(options.procedures) });
  validateSnapshot(snapshot); return snapshot;
}
function validateSnapshot(raw: unknown) {
  const snapshot = externalComboProcedureSnapshotSchema.parse(raw);
  if (hash(snapshot.procedures) !== snapshot.contentHash || new Set(snapshot.procedures.map((procedure) => procedure.recordId)).size !== snapshot.procedures.length) throw new Error("External combo procedure snapshot content/hash/record identity mismatch.");
  const endpoint = new URL(snapshot.sourceQuery.endpoint);
  if (endpoint.protocol !== "https:" || endpoint.hostname !== "backend.commanderspellbook.com" || !/^\/find-my-combos\/?$/.test(endpoint.pathname)) throw new Error("Procedure snapshots must come from the explicit deck-bound authorized source endpoint.");
  for (const procedure of snapshot.procedures) {
    validateComboSourceProcedure(procedure);
    if (procedure.provenance.apiSchemaSha256 !== snapshot.apiSchemaSha256 || procedure.provenance.responseSha256 !== snapshot.sourceQuery.responseHash) throw new Error("External combo source response/schema provenance mismatch.");
  }
  return snapshot;
}
/** Versioned pure candidate transport. Source assertions and local/rule verification stay separate. */
export function retrieveComboCandidatesV2(rawDeck: unknown, rawSource: unknown) {
  const deck = deckSchema.parse(rawDeck), source = validateSnapshot(rawSource);
  if (deck.snapshotHash !== source.sourceDeckSnapshotHash) throw new Error("Combo source was captured for a different deck snapshot.");
  const byOracle = new Map<string, { oracleId: string; name: string; quantity: number; commanderQuantity: number }>();
  for (const card of deck.cards) {
    const existing = byOracle.get(card.oracleId);
    if (existing && existing.name !== card.name) throw new Error("Conflicting local Oracle names in the pinned snapshot.");
    byOracle.set(card.oracleId, { oracleId: card.oracleId, name: card.name, quantity: card.quantity + (existing?.quantity ?? 0), commanderQuantity: (card.zone === "command" ? card.quantity : 0) + (existing?.commanderQuantity ?? 0) });
  }
  return source.procedures.map((procedure) => {
    if (procedure.requires.status === "missing") throw new Error(`Source template requirements are missing: ${procedure.recordId}.`);
    if (procedure.requires.value.length) throw new Error(`Template binding is unsupported in this procedure contract version: ${procedure.recordId}. No query, invented binding or skipped candidate is substituted.`);
    const components = procedure.uses.map((use) => {
      const sourceOracleId = use.oracleId.status === "present" ? use.oracleId.value : null;
      const matches = sourceOracleId !== null ? [...byOracle.values()].filter((card) => card.oracleId === sourceOracleId) : [...byOracle.values()].filter((card) => card.name === use.name);
      if (matches.length !== 1) throw new Error(`Known source component identity is absent or ambiguous in the pinned deck: ${procedure.recordId}/${use.name}.`);
      const card = matches[0];
      if (card.quantity < use.quantity || use.mustBeCommander.status === "present" && use.mustBeCommander.value && card.commanderQuantity < use.quantity) throw new Error(`Known source component quantity/command requirement is not met: ${procedure.recordId}/${use.name}.`);
      return { oracleId: card.oracleId, name: card.name, sourceName: use.name, requiredQuantity: use.quantity, sourceUsedFace: use.usedFace, sourceZoneLocations: use.zoneLocations, sourceMustBeCommander: use.mustBeCommander };
    });
    if (new Set(components.map((component) => component.oracleId)).size !== components.length) throw new Error("Known source repeats a component identity; quantities must be explicit rather than double-using one deck card.");
    const identity = { deckSnapshotHash: deck.snapshotHash, sourceContentHash: source.contentHash, sourceRecordId: procedure.recordId, procedureContentHash: procedure.contentHash, componentOracleIds: components.map((component) => component.oracleId) };
    return comboProcedureCandidateSchema.parse({ schemaVersion: "ComboCandidate@2", candidateId: `combo-candidate:${hash(identity)}`, deckSnapshotHash: deck.snapshotHash, sourceId: source.sourceId, sourceSnapshotVersion: source.sourceSnapshotVersion,
      sourceContentHash: source.contentHash, sourceRecordId: procedure.recordId, sourceLicense: source.license, sourceProcedure: procedure, components,
      verification: "candidate-not-rule-verified" as const, evidence: { sourceId: source.sourceId, responseHash: source.sourceQuery.responseHash, locator: procedure.provenance.responsePointer, sourceEvidenceHash: procedure.sourceEvidenceHash },
    });
  }).sort((a, b) => a.sourceRecordId.localeCompare(b.sourceRecordId));
}
