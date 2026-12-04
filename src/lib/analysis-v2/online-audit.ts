import { z } from "zod";
import type { NodeManifest } from "@/lib/workflow/contracts";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import { createLuna6GateRequestArtifact } from "@/lib/workflow/luna6-agent-artifacts";
import { buildCompleteOnlineAuditCatalog, buildOnlineAuditPackets, completeOnlineAuditSourceSchema } from "./online-audit-catalog";
import { buildContextAwareFinalLedger, onlineContextAuditOutputSchema, onlineContextCatalogSchema } from "./final-ledger";
import { REQUEST_BOUND_GENERATION_PROTOCOL } from "./request-static-contract";

const text = z.string().min(1), sha = z.string().regex(/^[a-f0-9]{64}$/);
export const A31_ONLINE_AUDIT_MANIFEST: NodeManifest = { nodeId: "A-31", version: "2.1.0", kind: "semantic", responsibility: "Independently review the complete current-run contextual, mechanism, combo, plan and cross-batch consistency inventory before deterministic final ledger validation.", inputSchema: "CompleteOnlineAuditSource@1", outputSchema: "A31OnlineAuditOutput@2", dependencies: ["S-20", "S-22", "S-23", "S-24"], cachePolicy: "complete source/construction/catalog/packet/rules/prompt/schema/policy/model identities", timeoutMs: 900000, failurePolicy: "abort-workflow", owner: "analysis-v2" };
export const A31_ONLINE_AUDIT_POLICY = { version: "a31-complete-online-audit-policy@2", promptVersion: "a31-complete-online-audit-prompt@2", maximumReviewsPerBatch: 12, maximumBatches: 192, maximumPacketBytes: 2_000_000, maximumOutputTokens: 14000 } as const;
const reviewSchema = onlineContextAuditOutputSchema.shape.reviews.element;
type Batch = { schemaVersion: "A31OnlineAuditBatch@1"; reviews: z.infer<typeof reviewSchema>[] };
function materialize(raw: unknown) {
  const construction = buildCompleteOnlineAuditCatalog(raw), policy = A31_ONLINE_AUDIT_POLICY;
  const packets = buildOnlineAuditPackets(construction, { maximumReviewsPerBatch: policy.maximumReviewsPerBatch, maximumBatches: policy.maximumBatches, maximumPacketBytes: policy.maximumPacketBytes });
  return { construction, packets, claims: new Map(construction.catalog.claims.map((claim) => [claim.claimId, claim])) };
}
type Context = ReturnType<typeof materialize>;
function batchSchema(context: Context, ids: string[]): z.ZodType<Batch> {
  if (!context.packets.some((packet) => hash(packet.reviewClaimIds) === hash(ids))) throw new Error("Audit batch IDs do not match one exact complete declared packet.");
  const rows = ids.map((claimId) => {
    const claim = context.claims.get(claimId)!;
    const allowedEvidence = context.construction.catalog.evidence.filter((item) => claim.subjectIds.includes(item.subjectId)).map((item) => item.evidenceId);
    if (!allowedEvidence.length) throw new Error("Audit claim has no supplied raw participant evidence.");
    return reviewSchema.extend({ claimId: z.literal(claimId), statementHash: z.literal(claim.statementHash), evidenceIds: z.array(z.enum(allowedEvidence as [string, ...string[]])).min(1) });
  });
  // Zod input JSON Schema omits implicit tuple bounds. Declare both explicitly so
  // the static authoring contract agrees with strict runtime tuple cardinality.
  return z.object({ schemaVersion: z.literal("A31OnlineAuditBatch@1"), reviews: z.tuple(rows as [typeof rows[number], ...Array<typeof rows[number]>]).check(z.minLength(rows.length), z.maxLength(rows.length)) }).strict();
}
export function createOnlineAuditBatchSchema(input: unknown, ids: string[]) { return batchSchema(materialize(input), ids); }
function validateBatch(context: Context, raw: unknown, ids: string[]): Batch {
  const batch = batchSchema(context, ids).parse(raw);
  for (const review of batch.reviews) {
    if (new Set(review.evidenceIds).size !== review.evidenceIds.length) throw new Error("Duplicate independent audit evidence identities.");
    const claim = context.claims.get(review.claimId)!;
    if (claim.subjectIds.some((subject) => !review.evidenceIds.some((id) => context.construction.catalog.evidence.some((item) => item.evidenceId === id && item.subjectId === subject)))) throw new Error("Independent audit review misses required participant evidence.");
  }
  return batch;
}
export function validateOnlineAuditBatch(input: unknown, raw: unknown, ids: string[]) { return validateBatch(materialize(input), raw, ids); }
export function validateCompleteOnlineAuditSource(raw: unknown) { const source = completeOnlineAuditSourceSchema.parse(raw); buildCompleteOnlineAuditCatalog(source); return source; }
export function assembleOnlineAuditOutput(raw: unknown, rawBatches: unknown[]) {
  const context = materialize(raw);
  if (rawBatches.length !== context.packets.length) throw new Error("Complete independent A-31 batch set is required; no partial audit.");
  const reviews = rawBatches.flatMap((raw, index) => validateBatch(context, raw, context.packets[index].reviewClaimIds).reviews);
  return onlineContextAuditOutputSchema.parse({ schemaVersion: "A31OnlineAuditOutput@2", catalogHash: context.construction.catalogHash, reviews });
}
export function validateOnlineAuditOutput(input: unknown, raw: unknown) {
  const output = onlineContextAuditOutputSchema.parse(raw), size = A31_ONLINE_AUDIT_POLICY.maximumReviewsPerBatch;
  const batches = Array.from({ length: Math.ceil(output.reviews.length / size) }, (_, index) => ({ schemaVersion: "A31OnlineAuditBatch@1", reviews: output.reviews.slice(index * size, (index + 1) * size) }));
  if (hash(assembleOnlineAuditOutput(input, batches)) !== hash(output)) throw new Error("Independent online audit output differs from exact complete assembly.");
}
export const completeLedgerInputSchema = z.object({ schemaVersion: z.literal("A32CompleteLedgerInput@1"), source: completeOnlineAuditSourceSchema, catalog: onlineContextCatalogSchema, catalogHash: sha, audit: onlineContextAuditOutputSchema, auditOutputHash: sha }).strict();
/** Authority boundary for the A-32@3 kernel: regenerate the complete fixed catalog so
 * removing a claim, obligation, relation or dependency cannot be hidden by rehashing. */
export function buildCompleteOnlineLedger(raw: unknown) {
  const input = completeLedgerInputSchema.parse(raw), construction = buildCompleteOnlineAuditCatalog(input.source);
  if (hash(input.catalog) !== construction.catalogHash || input.catalogHash !== construction.catalogHash) throw new Error("Final ledger catalog differs from complete original source construction.");
  validateOnlineAuditOutput(input.source, input.audit);
  return buildContextAwareFinalLedger({ schemaVersion: "A32LedgerInput@3", catalog: input.catalog, catalogHash: input.catalogHash, audit: input.audit, auditOutputHash: input.auditOutputHash });
}
const metadataSchema = z.object({ runId: text, attempt: z.number().int().positive(), gateLevel: z.number().int().min(1).max(5), corpusVersion: text, corpusEntryId: text, workflowVersion: text, createdAt: z.string().datetime({ offset: true }) }).strict();
export function buildOnlineAuditRequests(raw: unknown, metadata: unknown) {
  const context = materialize(raw), source = completeOnlineAuditSourceSchema.parse(raw), meta = metadataSchema.parse(metadata), facts = source.planInput.sources.context.input, policy = A31_ONLINE_AUDIT_POLICY;
  // The catalog has already validated all exact facts. Only use that validated source
  // again for Gate size/identity, never a caller-supplied claimed sample size.
  const typedFacts = z.object({ facts: z.array(z.object({ quantity: z.number(), zone: z.string() }).passthrough()), binding: z.object({ cardDataVersion: text }).passthrough(), rules: z.object({ version: text }).passthrough() }).passthrough().parse(facts);
  if (meta.gateLevel === 2 && typedFacts.facts.length !== 20 || meta.gateLevel === 3 && typedFacts.facts.length !== 50 || meta.gateLevel >= 4 && typedFacts.facts.filter((fact) => fact.zone !== "companion").reduce((sum, fact) => sum + fact.quantity, 0) !== 100) throw new Error("Independent A-31 Gate source scope mismatch.");
  return context.packets.map((packet, batchIndex) => createLuna6GateRequestArtifact({ ...meta, nodeId: "A-31", nodeVersion: A31_ONLINE_AUDIT_MANIFEST.version, sampleSize: meta.gateLevel === 1 ? null : meta.gateLevel === 2 ? 20 : meta.gateLevel === 3 ? 50 : 100, nodeInput: source, nodeInputHash: hash(source), cardDataVersion: typedFacts.binding.cardDataVersion, rulesVersion: typedFacts.rules.version,
    promptVersion: policy.promptVersion, outputSchemaVersion: "A31OnlineAuditBatch@1", policyVersion: policy.version, taxonomyVersion: "complete-online-audit@1", batchIndex, batchCount: context.packets.length, expectedEntityIds: packet.reviewClaimIds, maximumOutputTokens: policy.maximumOutputTokens, outputJsonSchema: z.toJSONSchema(batchSchema(context, packet.reviewClaimIds), { io: "input" }),
    messages: [{ role: "system", content: ["Independently audit exactly every reviewClaimId in the fixed packet. Return one A31OnlineAuditBatch@1, in declared order, with exact statement hashes and raw evidence for every participant.", "Context claims are supporting information, not additional output units. Review every declared dependency, cross-source condition, payment, region, timing, mode, frequency, net resource and legal outlet. JSON shape and source assertions are not execution proofs.", "For producer claims, accepted means that the original statement is supported, including an accurate rejected/unresolved producer conclusion. Acceptance never promotes a negative producer into positive capability. Reject unsupported claims and use unresolved when evidence cannot decide; do not repair, rewrite or omit upstream statements.", "Deterministic consistency objects are review questions. Inventory checks cover the entire fixed source scope; shared-component checks diagnose overlap, equivalence and common weaknesses, without claiming joint execution. A plan-dependencies check must assess that specific plan's combined premises, constraints and interactions, including all supplied related checks. An accepted plan requires usable source premises and an accepted plan-dependencies check at A-32.", "Intrinsic data receipts are offline provenance, not permission to ignore contradictory raw facts. Assess new contextual, mechanism, combo and plan claims with the full provided evidence. Do not assign scores, invent evidence, calibrate accuracy, sample claims, retry or assume unreviewed plans are accepted.", REQUEST_BOUND_GENERATION_PROTOCOL.instruction].join("\n") }, { role: "user", content: JSON.stringify({ ...packet, generationProtocol: REQUEST_BOUND_GENERATION_PROTOCOL }) }],
  }));
}
