import { z } from "zod";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import { collectAnalysisCandidatePool, resolveAnalysisEvidence } from "./analysis-candidate-pool";
import { candidatePlanInputSchema, candidatePlanOutputSchema, candidatePlanStatements, validateCandidatePlanInput, validateCandidatePlanOutput } from "./candidate-plan";
import { onlineContextCatalogSchema, onlineContextClaimSchema } from "./final-ledger";
import { validateDeckContextInput } from "./deck-context";
import { knownComboInputSchema } from "./known-combo-analysis";

const sha = z.string().regex(/^[a-f0-9]{64}$/);
export const completeOnlineAuditSourceSchema = z.object({ schemaVersion: z.literal("CompleteOnlineAuditSource@1"), planInput: candidatePlanInputSchema, planOutput: candidatePlanOutputSchema, planOutputHash: sha }).strict();
const policySchema = z.object({ version: z.literal("online-audit-catalog-policy@1"), maximumRelations: z.number().int().positive().max(1024), maximumClaims: z.number().int().positive().max(2048), maximumSearchOperations: z.number().int().positive().max(500000) }).strict();
export const ONLINE_AUDIT_CATALOG_POLICY = { version: "online-audit-catalog-policy@1", maximumRelations: 1024, maximumClaims: 2048, maximumSearchOperations: 500000 } as const;
type Claim = z.infer<typeof onlineContextClaimSchema>;
type Origin = { kind: "producer" | "deterministic-review"; claimId: string; nodeId: string; nodeVersion: string; outputHash: string; pointer: string; statementHash: string };
type Relation = { kind: "source-inventory" | "plan-dependencies" | "shared-components"; reviewClaimId: string; claimIds: string[]; sharedSubjectIds: string[] };
const sorted = (values: string[]) => [...new Set(values)].sort();

/** Fixed complete audit obligations, not new semantic conclusions. Derived consistency
 * objects ask A-31 to assess exact immutable sources; they never assert executability. */
export function buildCompleteOnlineAuditCatalog(raw: unknown, rawPolicy: unknown = ONLINE_AUDIT_CATALOG_POLICY) {
  const source = completeOnlineAuditSourceSchema.parse(raw), policy = policySchema.parse(rawPolicy), { pool } = validateCandidatePlanInput(source.planInput);
  validateCandidatePlanOutput(source.planInput, source.planOutput);
  if (hash(source.planOutput) !== source.planOutputHash) throw new Error("Complete online audit plan output hash mismatch.");
  const claims: Claim[] = structuredClone(pool.claims), origins: Origin[] = pool.origins.map((origin) => ({ kind: "producer", ...origin })), relations: Relation[] = [];
  const evidenceValues = new Map(pool.evidence.map((item) => [item.evidenceId, item]));
  // Counterevidence may use any provided raw field/line of a participant, not just
  // a producer's favorable excerpt. All values still resolve from exact current facts.
  for (const fact of pool.facts) {
    const refs = [{ oracleId: fact.oracleId, abilityIds: [], ruleNumbers: [], locators: fact.faces.flatMap((face) => ["typeLine", "manaCost", "power", "toughness", "loyalty"].map((field) => `face[${face.faceIndex}].${field}`).concat(face.abilityLines.map((line) => `face[${face.faceIndex}].oracleText#line:${line.lineIndex + 1}`))) }];
    resolveAnalysisEvidence(pool.facts, refs).forEach((item) => evidenceValues.set(item.evidenceId, item));
  }
  const sections = candidatePlanStatements({ schemaVersion: "S24CandidatePlanBatch@1", phases: source.planOutput.phases, paths: source.planOutput.paths, commanderDependencies: source.planOutput.commanderDependencies, playPatterns: source.planOutput.playPatterns });
  for (const section of sections) {
    const original = source.planOutput.claims.find((claim) => claim.pointer === section.pointer)!;
    const values = resolveAnalysisEvidence(pool.facts, section.statement.evidence); values.forEach((item) => evidenceValues.set(item.evidenceId, item));
    claims.push(onlineContextClaimSchema.parse({ claimId: original.claimId, kind: "plan", producerVerdict: "supported", statement: section.statement, statementHash: original.statementHash,
      dependencyIds: section.statement.sourceClaimIds, subjectIds: sorted(section.statement.subjectIds), evidenceIds: values.map((item) => item.evidenceId) }));
    origins.push({ kind: "producer", claimId: original.claimId, nodeId: "S-24", nodeVersion: "2.0.0", outputHash: source.planOutputHash, pointer: section.pointer, statementHash: original.statementHash });
  }
  const planInventory = { nodeId: "S-24" as const, nodeVersion: "2.0.0", inputHash: hash(source.planInput), outputHash: source.planOutputHash, claimIds: source.planOutput.claims.map((claim) => claim.claimId).sort() };
  const sourceInventories = [...pool.sourceInventories, planInventory];
  const appendReview = (kind: Relation["kind"], claimIds: string[], subjects: string[], metadata: Record<string, unknown>) => {
    if (relations.length >= policy.maximumRelations || claims.length >= policy.maximumClaims) throw new Error("Complete online audit relation/claim budget exceeded; sampling or omission is forbidden.");
    const statement = { schemaVersion: "OnlineConsistencyReviewTask@1", kind, claimIds: sorted(claimIds), ...metadata }, statementHash = hash(statement), claimId = `consistency-review:${statementHash}`;
    const values = [...evidenceValues.values()].filter((item) => subjects.includes(item.subjectId));
    if (!subjects.length || subjects.some((id) => !values.some((item) => item.subjectId === id))) throw new Error("Consistency review lacks raw participant evidence.");
    claims.push(onlineContextClaimSchema.parse({ claimId, kind: "consistency", producerVerdict: "supported", statement, statementHash, dependencyIds: [], subjectIds: sorted(subjects), evidenceIds: values.map((item) => item.evidenceId).sort() }));
    origins.push({ kind: "deterministic-review", claimId, nodeId: "A-31-catalog", nodeVersion: "1.0.0", outputHash: statementHash, pointer: "/", statementHash });
    relations.push({ kind, reviewClaimId: claimId, claimIds: sorted(claimIds), sharedSubjectIds: sorted(subjects) });
    return claimId;
  };
  for (const inventory of sourceInventories) {
    const subjects = sorted(claims.filter((claim) => inventory.claimIds.includes(claim.claimId)).flatMap((claim) => claim.subjectIds));
    appendReview("source-inventory", inventory.claimIds, subjects.length ? subjects : pool.facts.map((fact) => fact.oracleId), { source: inventory, scope: "exact-complete-current-run-output", question: "Assess the complete fixed source inventory, including negative/unresolved statements and an explicitly empty source when present. Inventory completeness is not capability approval." });
  }
  let operations = 0;
  const peers = pool.claims;
  for (let i = 0; i < peers.length; i++) for (let j = i + 1; j < peers.length; j++) {
    if (++operations > policy.maximumSearchOperations) throw new Error("Complete online audit relationship search budget exceeded.");
    const left = peers[i], right = peers[j], shared = left.subjectIds.filter((id) => right.subjectIds.includes(id));
    if (!shared.length || left.kind === "context" && right.kind === "context") continue;
    appendReview("shared-components", [left.claimId, right.claimId], sorted([...left.subjectIds, ...right.subjectIds]), { sharedSubjectIds: shared,
      question: "Review shared components, equivalent routes, conditions, modes, resource reuse and common failure points. This pair diagnostic does not itself prove joint execution; each consuming plan has its own required joint-consistency review." });
  }
  for (const plan of claims.filter((claim) => claim.kind === "plan")) {
    const originalDependencies = [...plan.dependencyIds], relevantRelations = relations.filter((relation) => relation.kind === "shared-components" && relation.claimIds.every((id) => originalDependencies.includes(id))).map((relation) => relation.reviewClaimId).sort();
    const reviewId = appendReview("plan-dependencies", [plan.claimId, ...originalDependencies], plan.subjectIds, { planClaimId: plan.claimId, originalDependencyIds: originalDependencies, relatedReviewClaimIds: relevantRelations,
      question: "Assess this exact plan's combined conditions, costs, zones, timing, finite resource use, commander assumptions, shared weaknesses and legal outlet against every declared dependency. Reject a plan relying on unusable premises; reference checks alone are not rules proof." });
    plan.dependencyIds = sorted([...originalDependencies, reviewId]);
  }
  if (claims.length > policy.maximumClaims) throw new Error("Complete online audit claim budget exceeded.");
  const catalog = onlineContextCatalogSchema.parse({ schemaVersion: "OnlineAuditCatalog@2", sourceHashes: sorted([...pool.sourceHashes, hash(source.planInput), source.planOutputHash, source.planInput.mana.outputHash, ...origins.filter((origin) => origin.kind === "deterministic-review").map((origin) => origin.outputHash)]),
    claims: claims.sort((a, b) => a.claimId.localeCompare(b.claimId)), evidence: [...evidenceValues.values()].map(({ evidenceId, subjectId, sourceHash }) => ({ evidenceId, subjectId, sourceHash })).sort((a, b) => a.evidenceId.localeCompare(b.evidenceId)),
    obligations: claims.map((claim) => ({ obligationId: `assessed:${claim.claimId}`, kind: "assessed" as const, required: true, claimIds: [claim.claimId] })).sort((a, b) => a.obligationId.localeCompare(b.obligationId)),
  });
  const payload = { schemaVersion: "CompleteOnlineAuditCatalog@1" as const, source, policy, snapshotHash: pool.snapshotHash, catalog, catalogHash: hash(catalog), sourceInventories,
    origins: origins.sort((a, b) => a.claimId.localeCompare(b.claimId)), relations: relations.sort((a, b) => a.reviewClaimId.localeCompare(b.reviewClaimId)), evidenceValues: [...evidenceValues.values()].sort((a, b) => a.evidenceId.localeCompare(b.evidenceId)), searchOperations: operations,
    limitations: ["Deterministically constructed consistency objects are review tasks, not inferred gameplay facts or scoring features.", "All original candidates and all mandatory audit objects require explicit independent A-31 decisions; rejection is preserved and unresolved required obligations fail.", "This construction alone establishes neither a model Gate pass, real-deck data acceptance nor a complete analysis report."],
  };
  return { ...payload, constructionHash: hash(payload) };
}
export type CompleteOnlineAuditCatalog = ReturnType<typeof buildCompleteOnlineAuditCatalog>;
const packetPolicySchema = z.object({ maximumReviewsPerBatch: z.number().int().positive().max(16), maximumBatches: z.number().int().positive().max(256), maximumPacketBytes: z.number().int().positive().max(2_000_000) }).strict();
export function buildOnlineAuditPackets(construction: CompleteOnlineAuditCatalog, rawPolicy: unknown) {
  const expected = buildCompleteOnlineAuditCatalog(construction.source, construction.policy);
  if (hash(construction) !== hash(expected)) throw new Error("Audit construction changed; packet coverage cannot be caller-filtered.");
  const policy = packetPolicySchema.parse(rawPolicy), claims = construction.catalog.claims, byId = new Map(claims.map((claim) => [claim.claimId, claim]));
  const batchCount = Math.ceil(claims.length / policy.maximumReviewsPerBatch);
  if (batchCount > policy.maximumBatches) throw new Error("Complete online audit batch budget exceeded; no skipped audit objects.");
  const pool = collectAnalysisCandidatePool(construction.source.planInput.sources), context = validateDeckContextInput(construction.source.planInput.sources.context.input), combo = knownComboInputSchema.parse(construction.source.planInput.sources.combo.input);
  return Array.from({ length: batchCount }, (_, batchIndex) => {
    const reviewClaimIds = claims.slice(batchIndex * policy.maximumReviewsPerBatch, (batchIndex + 1) * policy.maximumReviewsPerBatch).map((claim) => claim.claimId), ids = new Set(reviewClaimIds), queue = [...reviewClaimIds];
    while (queue.length) {
      const claimId = queue.shift()!, claim = byId.get(claimId); if (!claim) throw new Error("Audit packet has an unknown exact dependency.");
      const relation = construction.relations.find((relation) => relation.reviewClaimId === claimId);
      const relatedReviews = relation?.kind === "plan-dependencies" ? construction.relations.filter((item) => item.kind === "shared-components" && item.claimIds.every((id) => relation.claimIds.includes(id))).map((item) => item.reviewClaimId) : [];
      for (const id of [...claim.dependencyIds, ...relation?.claimIds ?? [], ...relatedReviews]) if (!ids.has(id)) { ids.add(id); queue.push(id); }
    }
    const contextClaims = [...ids].sort().map((id) => byId.get(id)!), subjects = new Set(contextClaims.flatMap((claim) => claim.subjectIds));
    const needsComboSource = contextClaims.some((claim) => claim.kind === "combo" || z.object({ kind: z.literal("source-inventory"), source: z.object({ nodeId: z.literal("S-23") }).passthrough() }).passthrough().safeParse(claim.statement).success);
    const payload = { schemaVersion: "A31OnlineAuditPacket@1" as const, constructionHash: construction.constructionHash, catalogHash: construction.catalogHash, batchIndex, batchCount, reviewClaimIds, contextClaims,
      origins: construction.origins.filter((origin) => ids.has(origin.claimId)), relations: construction.relations.filter((relation) => ids.has(relation.reviewClaimId)), sourceInventories: construction.sourceInventories,
      evidence: construction.evidenceValues.filter((item) => subjects.has(item.subjectId)), rawFacts: pool.facts.filter((fact) => subjects.has(fact.oracleId)), rules: pool.rules,
      intrinsicData: { bindingHash: context.bindingHash, auditedSemanticManifestSha256: context.binding.auditedSemanticManifestSha256, offlineAuditReceiptHash: context.binding.offlineAuditReceiptHash, dependencies: context.intrinsicDependencies, cards: context.binding.cards.filter((card) => subjects.has(card.oracleId)) },
      comboSource: needsComboSource ? combo.source : null, mana: construction.source.planInput.mana.output,
    };
    if (Buffer.byteLength(JSON.stringify(payload), "utf8") > policy.maximumPacketBytes) throw new Error("Complete audit packet exceeds declared byte budget; no evidence truncation or sampling.");
    return { ...payload, packetHash: hash(payload) };
  });
}
