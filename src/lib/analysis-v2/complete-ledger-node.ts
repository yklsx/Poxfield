import { z } from "zod";
import { NodeExecutionError, type NodeManifest } from "@/lib/workflow/contracts";
import { defineDeterministicNode } from "@/lib/workflow/engine";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import { onlineContextAuditOutputSchema, onlineContextCatalogSchema, onlineContextClaimSchema } from "./final-ledger";
import { buildCompleteOnlineAuditCatalog } from "./online-audit-catalog";
import { buildCompleteOnlineLedger, completeLedgerInputSchema } from "./online-audit";

const sha = z.string().regex(/^[a-f0-9]{64}$/);
export const A32_COMPLETE_LEDGER_MANIFEST: NodeManifest = {
  nodeId: "A-32", version: "3.1.0", kind: "deterministic",
  responsibility: "Reconstruct the complete fixed source inventory, validate every audit obligation and bind the deterministic ledger to its exact source DTOs.",
  inputSchema: "A32CompleteLedgerNodeInput@1", outputSchema: "A32CompleteLedgerNodeOutput@1", dependencies: ["A-31"],
  cachePolicy: "complete original source/input/catalog/audit and node/policy/dependency hashes; validate the full source relation on explicit replay",
  timeoutMs: 30000, failurePolicy: "abort-workflow", owner: "analysis-v2",
};
export const A32_COMPLETE_LEDGER_POLICY_VERSION = "a32-complete-source-bound-ledger@1";

const kernelLedgerSchema = z.object({
  schemaVersion: z.literal("A32FinalLedger@3"),
  node: z.object({ nodeId: z.literal("A-32"), nodeVersion: z.literal("3.0.0"), kind: z.literal("deterministic") }).strict(),
  policyVersion: z.literal("a32-explicit-decisions@2"), catalogHash: sha, auditOutputHash: sha,
  claims: z.array(onlineContextClaimSchema.extend({ audit: onlineContextAuditOutputSchema.shape.reviews.element,
    disposition: z.enum(["usable", "rejected", "unresolved", "producer-negative"]) })).min(1).max(2048),
  usableClaimIds: z.array(z.string().min(1)).max(2048),
  obligations: z.array(onlineContextCatalogSchema.shape.obligations.element.extend({ complete: z.boolean() })).min(1),
  evidence: onlineContextCatalogSchema.shape.evidence, ledgerHash: sha,
}).strict();

export const sourceBoundFinalLedgerSchema = z.object({
  schemaVersion: z.literal("A32SourceBoundFinalLedger@1"),
  node: z.object({ nodeId: z.literal("A-32"), nodeVersion: z.literal("3.1.0"), kind: z.literal("deterministic") }).strict(),
  policyVersion: z.literal(A32_COMPLETE_LEDGER_POLICY_VERSION), completeInputHash: sha,
  sourceBinding: z.object({
    // Content validation does not authenticate a model invocation or publish data.
    scope: z.literal("validated-dto-content"), sourceHash: sha, constructionHash: sha,
    snapshotHash: sha, catalogHash: sha, auditOutputHash: sha,
    sourceInventories: z.array(z.object({ nodeId: z.enum(["S-20", "S-22", "S-23", "S-24"]), nodeVersion: z.string().min(1), inputHash: sha, outputHash: sha, claimIds: z.array(z.string().min(1)) }).strict()).length(4),
  }).strict(),
  ledger: kernelLedgerSchema, contentHash: sha,
}).strict();

export const completeLedgerNodeInputSchema = z.object({ completeLedgerInput: completeLedgerInputSchema }).strict();
export const completeLedgerNodeOutputSchema = z.object({ completeFinalLedger: sourceBoundFinalLedgerSchema }).strict();

/** No runtime selection, file reads, model calls, semantic repairs or score derivation. */
export function buildSourceBoundFinalLedger(raw: unknown) {
  const completeInputHash = hash(raw);
  try {
    const input = completeLedgerInputSchema.parse(raw), ledger = buildCompleteOnlineLedger(input);
    const construction = buildCompleteOnlineAuditCatalog(input.source);
    const body = {
      schemaVersion: "A32SourceBoundFinalLedger@1" as const,
      node: { nodeId: "A-32" as const, nodeVersion: "3.1.0" as const, kind: "deterministic" as const },
      policyVersion: A32_COMPLETE_LEDGER_POLICY_VERSION, completeInputHash,
      sourceBinding: { scope: "validated-dto-content" as const, sourceHash: hash(input.source), constructionHash: construction.constructionHash,
        snapshotHash: construction.snapshotHash, catalogHash: input.catalogHash, auditOutputHash: input.auditOutputHash, sourceInventories: construction.sourceInventories },
      // Keep the existing kernel and its hash under their original identity.
      ledger,
    };
    return sourceBoundFinalLedgerSchema.parse({ ...body, contentHash: hash(body) });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new NodeExecutionError({ nodeId: "A-32", code: "A32_COMPLETE_SOURCE_INVALID", severity: "error",
      message: `Complete source/audit validation failed: ${reason}`, policyVersion: A32_COMPLETE_LEDGER_POLICY_VERSION,
      details: { completeInputHash, dependencyVersions: { sourceContract: "CompleteOnlineAuditSource@1", catalog: "OnlineAuditCatalog@2", audit: "A31OnlineAuditOutput@2", kernel: "A-32@3.0.0" }, reason },
    });
  }
}

export function validateSourceBoundFinalLedger(input: unknown, raw: unknown): void {
  const output = sourceBoundFinalLedgerSchema.parse(raw), expected = buildSourceBoundFinalLedger(input);
  if (hash(output) !== hash(expected)) throw new NodeExecutionError({
    nodeId: "A-32", code: "A32_OUTPUT_SOURCE_MISMATCH", severity: "error",
    message: "Final ledger output differs from the exact complete source input and deterministic audit decisions.",
    policyVersion: A32_COMPLETE_LEDGER_POLICY_VERSION,
    details: { completeInputHash: hash(input), expectedContentHash: expected.contentHash, actualContentHash: output.contentHash },
  });
}

/** Opt-in registration only. This factory does not change the runtime catalog or
 * certify source invocation provenance, real-deck coverage or semantic acceptance. */
export function createCompleteLedgerNode() {
  return defineDeterministicNode({
    manifest: { ...A32_COMPLETE_LEDGER_MANIFEST },
    inputSchema: completeLedgerNodeInputSchema, outputSchema: completeLedgerNodeOutputSchema,
    reads: { completeLedgerInput: "A32CompleteLedgerInput@1" }, writes: { completeFinalLedger: "A32SourceBoundFinalLedger@1" },
    execute: ({ completeLedgerInput }) => ({ completeFinalLedger: buildSourceBoundFinalLedger(completeLedgerInput) }),
    validateOutput: ({ completeLedgerInput }, { completeFinalLedger }) => validateSourceBoundFinalLedger(completeLedgerInput, completeFinalLedger),
  });
}
