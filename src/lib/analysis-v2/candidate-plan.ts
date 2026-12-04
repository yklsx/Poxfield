import { z } from "zod";
import type { NodeManifest } from "@/lib/workflow/contracts";
import { resolvedDeckSnapshotSchema } from "@/lib/workflow/contracts";
import { analyzeSnapshotMana, manaAnalysisSchema, manaPolicySchema } from "@/lib/workflow/nodes/d12-mana-analysis";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import { createLuna6GateRequestArtifact } from "@/lib/workflow/luna6-agent-artifacts";
import { collectAnalysisCandidatePool, onlineAnalysisSourcesSchema, resolveAnalysisEvidence } from "./analysis-candidate-pool";
import { validateDeckContextInput } from "./deck-context";
import { collectCapabilityIdentities } from "./capability-identity";
import { intrinsicLocators, projectIntrinsicFacts } from "./intrinsic-semantics/contracts";
import { REQUEST_BOUND_GENERATION_PROTOCOL } from "./request-static-contract";

const text = z.string().min(1).max(4000), sha = z.string().regex(/^[a-f0-9]{64}$/);
export const S24_CANDIDATE_PLAN_MANIFEST: NodeManifest = { nodeId: "S-24", version: "2.0.0", kind: "semantic", responsibility: "Describe four-stage plans, paths, commander dependence and objective play patterns from complete current-run unreviewed candidates with exact dependencies.",
  inputSchema: "S24CandidatePlanInput@1", outputSchema: "S24CandidatePlanOutput@1", dependencies: ["S-20", "S-22", "S-23", "D-12"], cachePolicy: "complete candidate pool and mana source + rules/prompt/schema/policy/model identities", timeoutMs: 900000, failurePolicy: "abort-workflow", owner: "analysis-v2" };
export const S24_CANDIDATE_PLAN_POLICY = { version: "s24-candidate-plan-policy@1", promptVersion: "s24-candidate-plan-prompt@1", maximumOutputTokens: 14000, maximumSourceClaims: 768, maximumTaskBytes: 2_000_000 } as const;
export const candidatePlanInputSchema = z.object({ schemaVersion: z.literal("S24CandidatePlanInput@1"), sources: onlineAnalysisSourcesSchema, poolHash: sha,
  mana: z.object({ snapshot: resolvedDeckSnapshotSchema, policy: manaPolicySchema, output: manaAnalysisSchema, outputHash: sha }).strict(),
}).strict();
export function validateCandidatePlanInput(raw: unknown) {
  const input = candidatePlanInputSchema.parse(raw), pool = collectAnalysisCandidatePool(input.sources), { snapshot, policy, output, outputHash } = input.mana;
  const snapshotHash = hash({ name: snapshot.name, commanders: snapshot.commanders, mainboard: snapshot.mainboard, source: snapshot.source, dataVersions: snapshot.dataVersions, policyVersion: snapshot.policyVersion });
  if (snapshot.contentHash !== snapshotHash || snapshot.snapshotId !== `snapshot:${snapshotHash}` || snapshot.cardDataVersion !== snapshot.dataVersions.cardData || snapshot.policyVersion !== snapshot.dataVersions.commanderPolicy) throw new Error("Plan mana snapshot canonical content hash/identity mismatch.");
  if (pool.poolHash !== input.poolHash || pool.claims.length > S24_CANDIDATE_PLAN_POLICY.maximumSourceClaims) throw new Error("Plan candidate pool identity or declared source budget mismatch.");
  const cards = [...snapshot.commanders, ...snapshot.mainboard], facts = pool.facts.filter((fact) => fact.zone !== "companion");
  if (snapshot.contentHash !== pool.snapshotHash || snapshot.cardDataVersion !== pool.cardDataVersion || cards.length !== facts.length || new Set(cards.map((card) => card.oracleId)).size !== cards.length) throw new Error("Plan mana snapshot differs from the complete current-run source.");
  for (const fact of facts) {
    const card = cards.find((card) => card.oracleId === fact.oracleId);
    const fields = (value: typeof fact) => ({ oracleId: value.oracleId, name: value.name, quantity: value.quantity, zone: value.zone, manaValue: value.manaValue, colorIdentity: value.colorIdentity, producedMana: value.producedMana, keywords: value.keywords, layout: value.layout });
    if (!card || hash(fields(fact)) !== hash(fields({ ...fact, ...card })) || hash(card.faceData) !== hash(fact.faces.map(({ name, manaCost, typeLine, oracleText, colors, power, toughness, loyalty }) => ({ name, manaCost, typeLine, oracleText, colors, power, toughness, loyalty })))) throw new Error("Plan mana snapshot card facts differ from candidate raw facts.");
  }
  if (hash(output) !== outputHash || hash(analyzeSnapshotMana(snapshot, policy)) !== outputHash) throw new Error("Plan mana source is not the exact deterministic D-12 result.");
  return { input, pool };
}
const evidenceSchema = z.object({ oracleId: text, abilityIds: z.array(text).max(32), locators: z.array(text).min(1).max(64), ruleNumbers: z.array(text) }).strict();
const statementSchema = z.object({ description: text, sourceClaimIds: z.array(text).max(128), subjectIds: z.array(text).min(1).max(101), evidence: z.array(evidenceSchema).min(1).max(128), conditions: z.array(text).max(32), limitations: z.array(text).max(32) }).strict();
const phaseNames = ["opening", "development", "conversion", "closing"] as const;
const phaseSchema = statementSchema.extend({ phase: z.enum(phaseNames) });
const pathSchema = statementSchema.extend({ pathKey: text, outletKind: z.enum(["value", "combat", "resource-loop", "potential-game-end", "unknown"]), resourceRequirements: z.array(text).max(32), interactionWindows: z.array(text).max(32), recovery: text });
const commanderSchema = statementSchema.extend({ commanderOracleId: text, role: z.enum(["resource-engine", "enabler", "payoff", "finisher", "fixed-entry", "color-identity"]), needsBattlefieldPresence: z.boolean(), recovery: text });
const playPatternSchema = statementSchema.extend({ category: z.enum(["compact-finish", "resource-loop", "extra-turns", "land-restriction", "lock", "graveyard-dependence", "commander-dependence", "shared-engine", "opponent-choice", "randomness", "repeated-actions", "interaction-window", "recovery", "other"]) });
export const candidatePlanBatchSchema = z.object({ schemaVersion: z.literal("S24CandidatePlanBatch@1"), phases: z.tuple([
  phaseSchema.extend({ phase: z.literal("opening") }), phaseSchema.extend({ phase: z.literal("development") }), phaseSchema.extend({ phase: z.literal("conversion") }), phaseSchema.extend({ phase: z.literal("closing") }),
]),
  paths: z.array(pathSchema).max(16), commanderDependencies: z.array(commanderSchema).max(12), playPatterns: z.array(playPatternSchema).max(32),
}).strict();
export type CandidatePlanBatch = z.infer<typeof candidatePlanBatchSchema>;
export function createCandidatePlanBatchSchema(raw: unknown): z.ZodType<CandidatePlanBatch> {
  const { input, pool } = validateCandidatePlanInput(raw), context = validateDeckContextInput(input.sources.context.input);
  const capabilities = collectCapabilityIdentities(context.binding.cards.map((card) => ({ ...card, abilities: card.profile.abilities })));
  const rows = pool.facts.map((fact) => {
    const own = capabilities.filter((ability) => ability.oracleId === fact.oracleId).map((ability) => ability.abilityId), numbers = pool.rules.evidence.map((rule) => rule.ruleNumber);
    return evidenceSchema.extend({ oracleId: z.literal(fact.oracleId), abilityIds: own.length ? z.array(z.enum(own as [string, ...string[]])).max(32) : z.array(z.never()).max(0),
      locators: z.array(z.enum(intrinsicLocators(projectIntrinsicFacts(fact)) as [string, ...string[]])).min(1).max(64), ruleNumbers: numbers.length ? z.array(z.enum(numbers as [string, ...string[]])) : z.array(z.never()).max(0) });
  });
  const fields = { subjectIds: z.array(z.enum(pool.facts.map((fact) => fact.oracleId) as [string, ...string[]])).min(1).max(101), sourceClaimIds: z.array(z.enum(pool.claims.map((claim) => claim.claimId) as [string, ...string[]])).max(128), evidence: z.array(z.discriminatedUnion("oracleId", rows as [typeof rows[number], ...Array<typeof rows[number]>])).min(1).max(128) };
  const commanders = pool.facts.filter((fact) => fact.zone === "command").map((fact) => fact.oracleId);
  return candidatePlanBatchSchema.extend({ phases: z.tuple([
    phaseSchema.extend({ ...fields, phase: z.literal("opening") }), phaseSchema.extend({ ...fields, phase: z.literal("development") }), phaseSchema.extend({ ...fields, phase: z.literal("conversion") }), phaseSchema.extend({ ...fields, phase: z.literal("closing") }),
  ]), paths: z.array(pathSchema.extend(fields)).max(16), commanderDependencies: z.array(commanderSchema.extend({ ...fields, commanderOracleId: commanders.length ? z.enum(commanders as [string, ...string[]]) : z.never() })).max(12), playPatterns: z.array(playPatternSchema.extend(fields)).max(32) });
}
export function candidatePlanStatements(batch: CandidatePlanBatch) {
  return [
    ...batch.phases.map((statement, index) => ({ kind: "phase" as const, pointer: `/phases/${index}`, statement })),
    ...batch.paths.map((statement, index) => ({ kind: "path" as const, pointer: `/paths/${index}`, statement })),
    ...batch.commanderDependencies.map((statement, index) => ({ kind: "commander-dependence" as const, pointer: `/commanderDependencies/${index}`, statement })),
    ...batch.playPatterns.map((statement, index) => ({ kind: "play-pattern" as const, pointer: `/playPatterns/${index}`, statement })),
  ];
}
function unique(values: string[], label: string) { if (new Set(values).size !== values.length) throw new Error(`Duplicate plan ${label}.`); }
export function validateCandidatePlanBatch(rawInput: unknown, rawBatch: unknown) {
  const { input, pool } = validateCandidatePlanInput(rawInput), batch = candidatePlanBatchSchema.parse(rawBatch), context = validateDeckContextInput(input.sources.context.input);
  const capabilities = new Map(collectCapabilityIdentities(context.binding.cards.map((card) => ({ ...card, abilities: card.profile.abilities }))).map((ability) => [ability.abilityId, ability]));
  for (const { statement } of candidatePlanStatements(batch)) {
    unique(statement.subjectIds, "participants"); unique(statement.sourceClaimIds, "dependencies");
    const dependencies = statement.sourceClaimIds.map((id) => { const claim = pool.claims.find((claim) => claim.claimId === id); if (!claim) throw new Error("Plan uses an unknown current-run dependency."); return claim; });
    if (dependencies.some((claim) => claim.subjectIds.some((id) => !statement.subjectIds.includes(id)))) throw new Error("Plan dependency participants are omitted.");
    const refs = resolveAnalysisEvidence(pool.facts, statement.evidence);
    if (statement.subjectIds.some((id) => !refs.some((ref) => ref.subjectId === id)) || refs.some((ref) => !statement.subjectIds.includes(ref.subjectId))) throw new Error("Plan evidence must cover exact statement participants.");
    for (const ref of statement.evidence) {
      if (ref.ruleNumbers.some((number) => !pool.rules.evidence.some((rule) => rule.ruleNumber === number))) throw new Error("Plan cites an absent fixed rule.");
      for (const id of ref.abilityIds) {
        const identity = capabilities.get(id), ability = context.binding.cards.find((card) => card.oracleId === ref.oracleId)?.profile.abilities.find((ability) => ability.abilityKey === identity?.abilityKey);
        if (identity?.oracleId !== ref.oracleId || !ability || ability.evidenceLocators.some((locator) => !ref.locators.includes(locator))) throw new Error("Plan uses a foreign ability or omits its raw evidence.");
      }
    }
  }
  unique(batch.paths.map((path) => path.pathKey), "path keys");
  const commanders = pool.facts.filter((fact) => fact.zone === "command").map((fact) => fact.oracleId);
  if (commanders.some((id) => !batch.commanderDependencies.some((item) => item.commanderOracleId === id)) || batch.commanderDependencies.some((item) => !commanders.includes(item.commanderOracleId) || !item.subjectIds.includes(item.commanderOracleId))) throw new Error("Plan commander assessments must cover every actual commander and its evidence.");
  unique(batch.commanderDependencies.map((item) => `${item.commanderOracleId}:${item.role}`), "commander assessments");
  return batch;
}
export const candidatePlanOutputSchema = candidatePlanBatchSchema.omit({ schemaVersion: true }).extend({ schemaVersion: z.literal("S24CandidatePlanOutput@1"), nodeVersion: z.literal("2.0.0"), inputHash: sha, poolHash: sha, snapshotHash: sha,
  claims: z.array(z.object({ claimId: text, kind: z.enum(["phase", "path", "commander-dependence", "play-pattern"]), pointer: text, statementHash: sha, status: z.literal("unreviewed") }).strict()).min(4).max(64),
});
export function assembleCandidatePlanOutput(rawInput: unknown, rawBatches: unknown[]) {
  const { input, pool } = validateCandidatePlanInput(rawInput);
  if (rawBatches.length !== 1) throw new Error("Complete single declared S-24 plan batch is required.");
  const batch = validateCandidatePlanBatch(input, rawBatches[0]), inputHash = hash(input), { schemaVersion: _schema, ...sections } = batch; void _schema;
  const claims = candidatePlanStatements(batch).map(({ kind, pointer, statement }) => { const statementHash = hash(statement); return { claimId: `plan-claim:${hash({ inputHash, pointer, statementHash })}`, kind, pointer, statementHash, status: "unreviewed" as const }; });
  return candidatePlanOutputSchema.parse({ ...sections, schemaVersion: "S24CandidatePlanOutput@1", nodeVersion: "2.0.0", inputHash, poolHash: pool.poolHash, snapshotHash: pool.snapshotHash, claims });
}
export function validateCandidatePlanOutput(input: unknown, raw: unknown) {
  const output = candidatePlanOutputSchema.parse(raw), batch = { schemaVersion: "S24CandidatePlanBatch@1", phases: output.phases, paths: output.paths, commanderDependencies: output.commanderDependencies, playPatterns: output.playPatterns };
  if (hash(assembleCandidatePlanOutput(input, [batch])) !== hash(output)) throw new Error("Plan claims, dependencies or source identity differ from exact complete assembly.");
}
const metadataSchema = z.object({ runId: text, attempt: z.number().int().positive(), gateLevel: z.number().int().min(1).max(5), corpusVersion: text, corpusEntryId: text, workflowVersion: text, createdAt: z.string().datetime({ offset: true }) }).strict();
export function buildCandidatePlanRequests(raw: unknown, metadata: unknown) {
  const { input, pool } = validateCandidatePlanInput(raw), meta = metadataSchema.parse(metadata), policy = S24_CANDIDATE_PLAN_POLICY;
  if (meta.gateLevel === 2 && pool.facts.length !== 20 || meta.gateLevel === 3 && pool.facts.length !== 50 || meta.gateLevel >= 4 && pool.facts.filter((fact) => fact.zone !== "companion").reduce((sum, fact) => sum + fact.quantity, 0) !== 100) throw new Error("Plan Gate sample scope mismatch.");
  const task = { schemaVersion: "S24CandidatePlanTask@1", snapshotHash: pool.snapshotHash, poolHash: pool.poolHash, claims: pool.claims, origins: pool.origins, evidence: pool.evidence, facts: pool.facts, rules: pool.rules, mana: input.mana.output, generationProtocol: REQUEST_BOUND_GENERATION_PROTOCOL };
  if (Buffer.byteLength(JSON.stringify(task), "utf8") > policy.maximumTaskBytes) throw new Error("Complete plan task exceeds its declared input budget; no candidate filtering.");
  return [createLuna6GateRequestArtifact({ ...meta, nodeId: "S-24", nodeVersion: "2.0.0", sampleSize: meta.gateLevel === 1 ? null : meta.gateLevel === 2 ? 20 : meta.gateLevel === 3 ? 50 : 100, nodeInput: input, nodeInputHash: hash(input), cardDataVersion: pool.cardDataVersion, rulesVersion: pool.rules.version, promptVersion: policy.promptVersion, outputSchemaVersion: "S24CandidatePlanBatch@1", policyVersion: policy.version, taxonomyVersion: "candidate-plan@1", batchIndex: 0, batchCount: 1, expectedEntityIds: ["complete-plan"], maximumOutputTokens: policy.maximumOutputTokens, outputJsonSchema: z.toJSONSchema(createCandidatePlanBatchSchema(input), { io: "input" }),
    messages: [{ role: "system", content: ["Describe a four-phase Commander plan from the complete current-run candidate pool. Return one S24CandidatePlanBatch@1 object.", "Every output is an unreviewed hypothesis for independent A-31. Preserve exact source claim IDs, participants, raw evidence, conditions, missing links and recovery costs. Negative/unresolved producer candidates remain negative/unresolved; do not rewrite them or call them verified.", "Distinguish components, access, payments/timing and actual game-ending outlets. Shared components and commander designation are not independent routes or automatic battlefield presence. State factual play patterns without salt rankings, opponent acceptance, scores or expected win turns.", "Assess every actual commander, and provide opening/development/conversion/closing exactly once in that order. Do not invent unsupported paths or hide limitations. D-12 is the fixed land-only model, not joint path castability.", REQUEST_BOUND_GENERATION_PROTOCOL.instruction].join("\n") }, { role: "user", content: JSON.stringify(task) }] })];
}
