import { z } from "zod";
import type { NodeManifest } from "@/lib/workflow/contracts";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";

const id = z.string().min(1), sha = z.string().regex(/^[a-f0-9]{64}$/), ids = z.array(id);
export const A32_LEDGER_MANIFEST: NodeManifest = {
  nodeId: "A-32", version: "2.0.0", kind: "deterministic", responsibility: "Validate explicit online audit decisions, complete obligations and usable dependencies; mechanically assemble an immutable final ledger.",
  inputSchema: "A32LedgerInput@2", outputSchema: "A32FinalLedger@2", dependencies: ["A-31"],
  cachePolicy: "complete catalog + source + statement + audit + policy hashes; no semantic defaults", timeoutMs: 10000, failurePolicy: "abort-workflow", owner: "analysis-v2",
};
export const onlineClaimSchema = z.object({ claimId: id, kind: z.enum(["mechanism", "combo", "plan", "consistency"]), producerVerdict: z.enum(["supported", "rejected", "unresolved"]),
  statement: z.record(z.string(), z.json()), statementHash: sha, dependencyIds: ids, subjectIds: ids.min(1), evidenceIds: ids.min(1),
}).strict();
export const onlineAuditCatalogSchema = z.object({ schemaVersion: z.literal("OnlineAuditCatalog@1"), sourceHashes: z.array(sha).min(1), claims: z.array(onlineClaimSchema).min(1).max(2048),
  obligations: z.array(z.object({ obligationId: id, kind: z.enum(["assessed", "usable"]), required: z.boolean(), claimIds: ids.min(1) }).strict()).min(1),
  evidence: z.array(z.object({ evidenceId: id, subjectId: id, sourceHash: sha }).strict()).min(1),
}).strict();
export const onlineAuditOutputSchema = z.object({ schemaVersion: z.literal("A31OnlineAuditOutput@1"), catalogHash: sha,
  reviews: z.array(z.object({ claimId: id, statementHash: sha, verdict: z.enum(["accepted", "rejected", "unresolved"]), reason: id, evidenceIds: ids.min(1) }).strict()).min(1).max(2048),
}).strict();
export const finalLedgerInputSchema = z.object({ schemaVersion: z.literal("A32LedgerInput@2"), catalog: onlineAuditCatalogSchema, catalogHash: sha, audit: onlineAuditOutputSchema, auditOutputHash: sha }).strict();
export const onlineContextClaimSchema = onlineClaimSchema.extend({ kind: z.enum(["context", "mechanism", "combo", "plan", "consistency"]) });
export const onlineContextCatalogSchema = onlineAuditCatalogSchema.extend({ schemaVersion: z.literal("OnlineAuditCatalog@2"), claims: z.array(onlineContextClaimSchema).min(1).max(2048) });
export const onlineContextAuditOutputSchema = onlineAuditOutputSchema.extend({ schemaVersion: z.literal("A31OnlineAuditOutput@2") });
export const contextAwareLedgerInputSchema = finalLedgerInputSchema.extend({ schemaVersion: z.literal("A32LedgerInput@3"), catalog: onlineContextCatalogSchema, audit: onlineContextAuditOutputSchema });
export const A32_CONTEXT_LEDGER_MANIFEST: NodeManifest = { ...A32_LEDGER_MANIFEST, version: "3.0.0", inputSchema: "A32LedgerInput@3", outputSchema: "A32FinalLedger@3", responsibility: "Validate all explicit context, mechanism, combo and plan audit decisions and obligations before assembling a deterministic final ledger." };
function unique(values: string[], label: string) { if (new Set(values).size !== values.length) throw new Error(`Duplicate ${label}.`); }
/** No LLM, repairs, negative-to-positive promotion, unreviewed defaults, or graph back-edges. */
export function buildFinalLedger(raw: unknown) {
  return assembleLedger(finalLedgerInputSchema.parse(raw), { schemaVersion: "A32FinalLedger@2", nodeVersion: A32_LEDGER_MANIFEST.version, policyVersion: "a32-explicit-decisions@1" });
}
export function buildContextAwareFinalLedger(raw: unknown) {
  return assembleLedger(contextAwareLedgerInputSchema.parse(raw), { schemaVersion: "A32FinalLedger@3", nodeVersion: A32_CONTEXT_LEDGER_MANIFEST.version, policyVersion: "a32-explicit-decisions@2" });
}
function assembleLedger(input: z.infer<typeof finalLedgerInputSchema> | z.infer<typeof contextAwareLedgerInputSchema>, version: { schemaVersion: "A32FinalLedger@2" | "A32FinalLedger@3"; nodeVersion: string; policyVersion: string }) {
  const { catalog, audit } = input;
  if (hash(catalog) !== input.catalogHash || audit.catalogHash !== input.catalogHash || hash(audit) !== input.auditOutputHash) throw new Error("Final ledger catalog/audit hash identity mismatch.");
  unique(catalog.claims.map((claim) => claim.claimId), "claim identities"); unique(audit.reviews.map((review) => review.claimId), "audit decisions");
  unique(catalog.evidence.map((evidence) => evidence.evidenceId), "evidence identities"); unique(catalog.obligations.map((obligation) => obligation.obligationId), "obligations"); unique(catalog.sourceHashes, "source hashes");
  if (input.schemaVersion === "A32LedgerInput@3") {
    if (catalog.evidence.some((item) => !catalog.sourceHashes.includes(item.sourceHash))) throw new Error("Context-aware ledger evidence source is absent from the fixed source registry.");
    if (catalog.claims.some((claim) => !catalog.obligations.some((obligation) => obligation.required && obligation.claimIds.includes(claim.claimId)))) throw new Error("Context-aware ledger is missing required obligation coverage for a claim.");
  }
  const claims = new Map(catalog.claims.map((claim) => [claim.claimId, claim])), reviews = new Map(audit.reviews.map((review) => [review.claimId, review])), evidence = new Map(catalog.evidence.map((item) => [item.evidenceId, item]));
  if (audit.reviews.length !== claims.size || audit.reviews.some((review) => !claims.has(review.claimId))) throw new Error("Complete exact audit decisions are required for every claim; no missing-plan default.");
  for (const claim of catalog.claims) {
    if (hash(claim.statement) !== claim.statementHash || reviews.get(claim.claimId)!.statementHash !== claim.statementHash) throw new Error("Final ledger statement/audit hash mismatch.");
    unique(claim.dependencyIds, "dependency identities"); unique(claim.subjectIds, "claim participants"); unique(claim.evidenceIds, "claim evidence");
    if (claim.dependencyIds.some((dependency) => !claims.has(dependency))) throw new Error("Unknown claim dependency.");
    for (const refs of [claim.evidenceIds, reviews.get(claim.claimId)!.evidenceIds]) {
      unique(refs, "review evidence");
      if (refs.some((ref) => !evidence.has(ref) || !claim.subjectIds.includes(evidence.get(ref)!.subjectId)) || claim.subjectIds.some((subject) => !refs.some((ref) => evidence.get(ref)!.subjectId === subject))) throw new Error("Every claim/review needs valid evidence for every participant.");
    }
  }
  for (const obligation of catalog.obligations) {
    unique(obligation.claimIds, "obligation claim identities");
    if (obligation.claimIds.some((claimId) => !claims.has(claimId))) throw new Error("Obligation refers to an unknown claim.");
  }
  const indegree = new Map(catalog.claims.map((claim) => [claim.claimId, claim.dependencyIds.length])), children = new Map<string, string[]>();
  for (const claim of catalog.claims) for (const dependency of claim.dependencyIds) children.set(dependency, [...(children.get(dependency) ?? []), claim.claimId]);
  const ready = [...indegree].filter(([, degree]) => degree === 0).map(([claimId]) => claimId).sort(), order: string[] = [];
  while (ready.length) {
    const claimId = ready.shift()!; order.push(claimId);
    for (const child of children.get(claimId) ?? []) { indegree.set(child, indegree.get(child)! - 1); if (indegree.get(child) === 0) { ready.push(child); ready.sort(); } }
  }
  if (order.length !== claims.size) throw new Error("Claim dependency graph contains a cycle.");
  const usable = new Set<string>(), dispositions = new Map<string, "usable" | "rejected" | "unresolved" | "producer-negative">();
  for (const claimId of order) {
    const claim = claims.get(claimId)!, review = reviews.get(claimId)!;
    if (review.verdict === "accepted" && claim.producerVerdict === "supported") {
      if (claim.dependencyIds.some((dependency) => !usable.has(dependency))) throw new Error(`Accepted claim ${claimId} has an unusable dependency; upstream assertions are not rewritten.`);
      usable.add(claimId); dispositions.set(claimId, "usable");
    } else dispositions.set(claimId, review.verdict === "accepted" ? "producer-negative" : review.verdict);
  }
  const obligations = catalog.obligations.map((obligation) => {
    const complete = obligation.claimIds.every((claimId) => obligation.kind === "usable" ? usable.has(claimId) : reviews.get(claimId)!.verdict !== "unresolved");
    if (obligation.required && !complete) throw new Error(`Required final ledger obligation is incomplete: ${obligation.obligationId}.`);
    return { ...obligation, complete };
  });
  const result = { schemaVersion: version.schemaVersion, node: { nodeId: "A-32", nodeVersion: version.nodeVersion, kind: "deterministic" as const },
    policyVersion: version.policyVersion, catalogHash: input.catalogHash, auditOutputHash: input.auditOutputHash,
    claims: [...catalog.claims].sort((a, b) => a.claimId.localeCompare(b.claimId)).map((claim) => ({ ...claim, audit: reviews.get(claim.claimId)!, disposition: dispositions.get(claim.claimId)! })),
    usableClaimIds: [...usable].sort(), obligations: obligations.sort((a, b) => a.obligationId.localeCompare(b.obligationId)), evidence: [...catalog.evidence].sort((a, b) => a.evidenceId.localeCompare(b.evidenceId)),
  };
  return { ...result, ledgerHash: hash(result) };
}
