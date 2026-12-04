import { z } from "zod";
import type { NodeManifest } from "@/lib/workflow/contracts";
import { createSemanticArtifactHash } from "@/lib/workflow/semantic-cache";
import { createLuna6GateRequestArtifact, hashLuna6Bytes } from "@/lib/workflow/luna6-agent-artifacts";
import { validateAbilityInput } from "./ability-contracts";
import { abilityLocatorInventory } from "./s20-abilities-v2";
import { S20_ABILITY_POLICY_V3 } from "./s20-abilities-v3";
import { buildMechanismCandidates } from "./mechanism-candidates";
import { ruleEvidenceSchema } from "./rule-evidence";
import { AGENT_RESPONSE_WRITER_POLICY } from "./agent-response-writer";

const text = z.string().min(1).max(4000);
const stage = z.enum(["enabler", "engine", "conversion", "payoff", "outlet", "support"]);
export const S22_MECHANISM_MANIFEST: NodeManifest = {
  nodeId: "S-22", version: "4.0.0", kind: "semantic", responsibility: "Evaluate bounded causal mechanisms, complete participant evidence, gaps, repeatability and outlets without scores.",
  inputSchema: "S22MechanismInput@1", outputSchema: "S22MechanismOutput@1", dependencies: ["S-20", "S-21"],
  cachePolicy: "explicit current-run upstream DTO hashes + prompt/schema/model/rules/policy", timeoutMs: 900000, failurePolicy: "abort-workflow", owner: "analysis-v2",
};
export const S22_MECHANISM_POLICY = { version: "s22-mechanism-policy@1", promptVersion: "s22-mechanism-prompt@1", maximumCandidatesPerBatch: 2, maximumBatches: 32, maximumOutputTokens: 14000 } as const;
export const S22_MECHANISM_PROMPT = [
  "Evaluate only the exact declared candidateId identities as causal hypotheses. Return one S22MechanismBatch@1 JSON object, with no Markdown or wrapper.",
  "A shared theme is not evidence of causal synergy. Distinguish local synergy, a missing conversion, a value engine and a mechanism with a potential outlet.",
  "Read every participant's card facts and ability description. Identify enabling conditions, engines, conversions, payoffs, outlets, costs, prerequisites and repeatability restrictions.",
  "A cycle alone does not prove net positive resources, legal repeatability, infinite resources or a win. A potential-terminal outlet remains a claim for later independent audits and calculation.",
  "Include exactly one participantRoles record for every participant, exactly one link record per supplied local linkKey, and root evidence for every participant, including rejected mechanisms.",
  "Use only exact oracleId, card-local abilityKey, local stageKey and evidence locator values from the inventories. evidenceId and locator are different domains; never prefix a locator with oracleId.",
  "Every reference must belong to its own card. Cite supplied fixed rule numbers only. Unsupported or absent steps are explicit gaps; do not invent participants or repair missing evidence.",
  "Do not return scores, weights, Brackets, rankings, win-turn forecasts, popularity, prices, calibrated confidence, or specific card swaps.",
  AGENT_RESPONSE_WRITER_POLICY.instruction,
  "Copy candidate and participant identities programmatically from the immutable request inventories rather than transcribing hashes or UUIDs.",
].join("\n");

export function validateMechanismInput(rawInput: unknown) {
  const input = z.object({ schemaVersion: z.literal("S22MechanismInput@1"), candidateInput: z.unknown(), candidates: z.unknown(), candidateOutputHash: z.string().regex(/^[a-f0-9]{64}$/), additionalRules: z.array(ruleEvidenceSchema) }).strict().parse(rawInput);
  if (createSemanticArtifactHash(input.candidates) !== input.candidateOutputHash) throw new Error("S-22 candidate output hash mismatch.");
  const candidates = buildMechanismCandidates(input.candidateInput);
  if (createSemanticArtifactHash(candidates) !== input.candidateOutputHash) throw new Error("S-22 candidates do not match deterministic S-21 provenance.");
  const source = z.object({ s20Input: z.unknown(), s20Output: z.unknown() }).passthrough().parse(input.candidateInput);
  const s20Input = validateAbilityInput(source.s20Input);
  for (const rule of input.additionalRules) if (rule.sourceVersion !== s20Input.rules.version || rule.sourceSha256 !== s20Input.rules.sourceSha256 || hashLuna6Bytes(rule.text) !== rule.excerptSha256) throw new Error("Additional rule evidence provenance mismatch.");
  const s20Output = z.object({ cards: z.array(z.object({ oracleId: z.string(), abilities: z.array(z.object({ abilityKey: z.string() }).passthrough()) }).passthrough()) }).passthrough().parse(source.s20Output);
  const all = [...candidates.pairs, ...candidates.packages];
  return { input, s20Input, s20Output, candidates, all };
}

export function createMechanismBatchSchema(rawInput: unknown, expectedIds: string[]) {
  return mechanismBatchSchema(validateMechanismInput(rawInput), expectedIds);
}
type MechanismContext = ReturnType<typeof validateMechanismInput>;
function mechanismBatchSchema(context: MechanismContext, expectedIds: string[]) {
  if (!expectedIds.length || new Set(expectedIds).size !== expectedIds.length || expectedIds.some((id) => !context.all.some((candidate) => candidate.candidateId === id))) throw new Error("Mechanism batch identities must be distinct declared candidates.");
  const selected = context.all.filter((candidate) => expectedIds.includes(candidate.candidateId));
  const participants = [...new Set(selected.flatMap((candidate) => candidate.participantOracleIds))].sort();
  const inventory = abilityLocatorInventory(context.s20Input, participants);
  const locators = [...new Set(inventory.flatMap((entry) => entry.allowedLocators))].sort();
  const keys = [...new Set(context.s20Output.cards.filter((card) => participants.includes(card.oracleId)).flatMap((card) => card.abilities.map((ability) => ability.abilityKey)))].sort();
  if (!keys.length) throw new Error("Candidates require explicit source ability identities.");
  const oracleId = z.enum(participants as [string, ...string[]]), abilityKey = z.enum(keys as [string, ...string[]]);
  const ref = z.object({ oracleId, abilityKey }).strict();
  const evidence = z.array(z.object({ oracleId, locator: z.enum(locators as [string, ...string[]]) }).strict()).min(1).max(64);
  const numbers = [...new Set([...context.s20Input.rules.evidence, ...context.input.additionalRules].map((rule) => rule.ruleNumber))].sort();
  const ruleNumbers = numbers.length ? z.array(z.enum(numbers as [string, ...string[]])) : z.array(z.never()).max(0);
  const evaluation = z.object({
    candidateId: z.enum(expectedIds as [string, ...string[]]), verdict: z.enum(["supported", "rejected", "unresolved"]),
    completeness: z.enum(["theme-only", "local-synergy", "partial-engine", "value-engine", "terminal-mechanism"]), explanation: text,
    participantRoles: z.array(z.object({ oracleId, roles: z.array(z.enum(["enabler", "engine", "converter", "payoff", "outlet", "support"])).min(1).max(6), abilityKeys: z.array(abilityKey).min(1).max(32) }).strict()).min(2).max(4),
    links: z.array(z.object({ linkKey: z.enum(["l0", "l1", "l2", "l3"]), verdict: z.enum(["supported", "rejected", "unresolved"]), explanation: text, conditions: z.array(text).max(16), evidence }).strict()).min(1).max(4),
    stages: z.array(z.object({ stageKey: z.enum(Array.from({ length: 16 }, (_, i) => `s${i}`) as [string, ...string[]]), kind: stage, abilityRefs: z.array(ref).min(1).max(64), description: text, conditions: z.array(text).max(16), costs: z.array(text).max(16), evidence }).strict()).max(16),
    gaps: z.array(z.object({ stage, description: text }).strict()).max(16), prerequisites: z.array(text).max(16),
    repeatability: z.object({ kind: z.enum(["once", "repeatable", "conditional", "unbounded-claim"]), restrictions: z.array(text).max(16) }).strict(),
    outlet: z.object({ kind: z.enum(["none", "resource-only", "potential-terminal"]), abilityRefs: z.array(ref).max(64), description: text }).strict(), evidence, ruleNumbers,
  }).strict();
  return z.object({ schemaVersion: z.literal("S22MechanismBatch@1"), evaluations: z.array(evaluation).min(1).max(S22_MECHANISM_POLICY.maximumCandidatesPerBatch) }).strict();
}

export function validateMechanismBatch(rawInput: unknown, rawBatch: unknown, expectedIds: string[]) {
  return validateBatch(validateMechanismInput(rawInput), rawBatch, expectedIds);
}
function validateBatch(context: MechanismContext, rawBatch: unknown, expectedIds: string[]) {
  const batch = mechanismBatchSchema(context, expectedIds).parse(rawBatch);
  if (batch.evaluations.length !== expectedIds.length || new Set(batch.evaluations.map((evaluation) => evaluation.candidateId)).size !== expectedIds.length) throw new Error("Every expected candidate needs exactly one evaluation.");
  for (const evaluation of batch.evaluations) {
    const candidate = context.all.find((candidate) => candidate.candidateId === evaluation.candidateId)!;
    const ids = candidate.participantOracleIds;
    const allowed = new Map(abilityLocatorInventory(context.s20Input, ids).map((entry) => [entry.oracleId, new Set(entry.allowedLocators)]));
    const checkEvidence = (refs: Array<{ oracleId: string; locator: string }>) => { for (const ref of refs) if (!allowed.get(ref.oracleId)?.has(ref.locator)) throw new Error("Mechanism evidence belongs to an unknown participant or locator."); };
    const checkAbilities = (refs: Array<{ oracleId: string; abilityKey: string }>) => { for (const ref of refs) if (!ids.includes(ref.oracleId) || !context.s20Output.cards.find((card) => card.oracleId === ref.oracleId)?.abilities.some((ability) => ability.abilityKey === ref.abilityKey)) throw new Error("Mechanism references an unknown participant ability."); };
    if (evaluation.participantRoles.length !== ids.length || new Set(evaluation.participantRoles.map((role) => role.oracleId)).size !== ids.length || evaluation.participantRoles.some((role) => !ids.includes(role.oracleId))) throw new Error("Every mechanism participant needs one role record.");
    for (const role of evaluation.participantRoles) checkAbilities(role.abilityKeys.map((abilityKey) => ({ oracleId: role.oracleId, abilityKey })));
    checkEvidence(evaluation.evidence);
    if (ids.some((id) => !evaluation.evidence.some((ref) => ref.oracleId === id))) throw new Error("Mechanism root evidence must cover every participant.");
    const expectedLinks = candidate.links.map((_, i) => `l${i}`);
    if (evaluation.links.length !== expectedLinks.length || new Set(evaluation.links.map((link) => link.linkKey)).size !== expectedLinks.length || evaluation.links.some((link) => !expectedLinks.includes(link.linkKey))) throw new Error("Every declared causal link needs one evaluation.");
    for (const link of evaluation.links) {
      checkEvidence(link.evidence);
      const source = candidate.links[Number(link.linkKey.slice(1))];
      if ([source.from.oracleId, source.to.oracleId].some((id) => !link.evidence.some((ref) => ref.oracleId === id))) throw new Error("Causal link evidence must cover both participants.");
    }
    if (new Set(evaluation.stages.map((stage) => stage.stageKey)).size !== evaluation.stages.length) throw new Error("Mechanism stage keys must be unique.");
    for (const stage of evaluation.stages) { checkAbilities(stage.abilityRefs); checkEvidence(stage.evidence); }
    checkAbilities(evaluation.outlet.abilityRefs);
  }
  return batch;
}

const metadataSchema = z.object({ runId: z.string().min(1), attempt: z.number().int().positive(), gateLevel: z.number().int().min(1).max(5), corpusVersion: z.string().min(1), corpusEntryId: z.string().min(1), workflowVersion: z.string().min(1), createdAt: z.string().datetime({ offset: true }) }).strict();
export function buildS22MechanismRequests(rawInput: unknown, rawMetadata: unknown) {
  const context = validateMechanismInput(rawInput), metadata = metadataSchema.parse(rawMetadata), policy = S22_MECHANISM_POLICY;
  const sampleSize = metadata.gateLevel === 1 ? null : metadata.gateLevel === 2 ? 20 : metadata.gateLevel === 3 ? 50 : 100;
  if ((metadata.gateLevel === 2 || metadata.gateLevel === 3) && context.s20Input.facts.length !== sampleSize) throw new Error("S-22 Gate sample does not match its frozen upstream card set.");
  if (metadata.gateLevel >= 4 && context.s20Input.facts.filter((fact) => fact.zone !== "companion").reduce((sum, fact) => sum + fact.quantity, 0) !== 100) throw new Error("S-22 full-deck Gate requires a frozen physical 100-card input.");
  const batchCount = Math.ceil(context.all.length / policy.maximumCandidatesPerBatch);
  if (batchCount > policy.maximumBatches) throw new Error("S-22 request budget exceeded; no requests generated.");
  return Array.from({ length: batchCount }, (_, batchIndex) => {
    const candidates = context.all.slice(batchIndex * policy.maximumCandidatesPerBatch, (batchIndex + 1) * policy.maximumCandidatesPerBatch);
    const expectedEntityIds = candidates.map((candidate) => candidate.candidateId), participants = [...new Set(candidates.flatMap((candidate) => candidate.participantOracleIds))];
    const evidenceInventory = abilityLocatorInventory(context.s20Input, participants);
    return createLuna6GateRequestArtifact({
      nodeId: S22_MECHANISM_MANIFEST.nodeId, nodeVersion: S22_MECHANISM_MANIFEST.version, ...metadata, sampleSize,
      nodeInput: context.input, nodeInputHash: createSemanticArtifactHash(context.input), cardDataVersion: context.s20Input.cardDataVersion, rulesVersion: context.s20Input.rules.version,
      promptVersion: policy.promptVersion, outputSchemaVersion: "S22MechanismBatch@1", outputJsonSchema: z.toJSONSchema(mechanismBatchSchema(context, expectedEntityIds), { io: "input" }),
      policyVersion: policy.version, taxonomyVersion: S20_ABILITY_POLICY_V3.taxonomyVersion, batchIndex, batchCount, expectedEntityIds, maximumOutputTokens: policy.maximumOutputTokens,
      messages: [{ role: "system", content: S22_MECHANISM_PROMPT }, { role: "user", content: JSON.stringify({
        schemaVersion: "S22MechanismTask@1", generationProtocol: AGENT_RESPONSE_WRITER_POLICY, expectedEntityIds, candidates: candidates.map((candidate) => ({ ...candidate, linkInventory: candidate.links.map((link, i) => ({ linkKey: `l${i}`, ...link })) })),
        evidenceInventory, stageKeyInventory: Array.from({ length: 16 }, (_, i) => `s${i}`),
        facts: context.s20Input.facts.filter((fact) => participants.includes(fact.oracleId)), abilities: context.s20Output.cards.filter((card) => participants.includes(card.oracleId)),
        rules: [...context.s20Input.rules.evidence, ...context.input.additionalRules],
      }) }],
    });
  });
}

export function assembleS22MechanismOutput(rawInput: unknown, rawBatches: unknown[]) {
  return assembleOutput(validateMechanismInput(rawInput), rawBatches);
}
function assembleOutput(context: MechanismContext, rawBatches: unknown[]) {
  const evaluations = rawBatches.flatMap((raw) => {
    const ids = z.object({ evaluations: z.array(z.object({ candidateId: z.string() }).passthrough()) }).passthrough().parse(raw).evaluations.map((evaluation) => evaluation.candidateId);
    return validateBatch(context, raw, ids).evaluations;
  });
  if (evaluations.length !== context.all.length || new Set(evaluations.map((evaluation) => evaluation.candidateId)).size !== context.all.length) throw new Error("S-22 assembly requires the complete candidate identity set; missing evaluations are not filled.");
  const supported = evaluations.filter((evaluation) => evaluation.verdict === "supported");
  const uses = new Map<string, string[]>();
  for (const evaluation of supported) for (const role of evaluation.participantRoles) uses.set(role.oracleId, [...(uses.get(role.oracleId) ?? []), evaluation.candidateId]);
  return {
    schemaVersion: "S22MechanismOutput@1" as const, candidateOutputHash: context.input.candidateOutputHash,
    evaluations: context.all.map((candidate) => evaluations.find((evaluation) => evaluation.candidateId === candidate.candidateId)!),
    sharedComponentUses: [...uses.entries()].filter(([, candidates]) => candidates.length > 1).sort(([a], [b]) => a.localeCompare(b)).map(([oracleId, candidateIds]) => ({ oracleId, candidateIds: [...new Set(candidateIds)].sort() })),
    requiresGeneration: context.all.length > 0,
    limitations: ["Supported mechanisms remain semantic claims requiring independent A-30 and final ledger review.", "Candidate families may overlap; shared uses are descriptive and do not prove independent win routes.", "No score, Bracket, calibrated confidence, exact resource feasibility or game-win forecast is generated."],
  };
}

export function createMechanismOutputSchema(rawInput: unknown) {
  return mechanismOutputSchema(validateMechanismInput(rawInput));
}
function mechanismOutputSchema(context: MechanismContext) {
  const ids = context.all.map((candidate) => candidate.candidateId);
  const evaluations = ids.length
    ? z.array(mechanismBatchSchema(context, ids).shape.evaluations.element)
    : z.array(z.never()).max(0);
  return z.object({
    schemaVersion: z.literal("S22MechanismOutput@1"), candidateOutputHash: z.literal(context.input.candidateOutputHash),
    evaluations,
    sharedComponentUses: z.array(z.object({ oracleId: z.string().min(1), candidateIds: z.array(z.string().min(1)).min(2) }).strict()),
    requiresGeneration: z.literal(ids.length > 0), limitations: z.array(z.string().min(1)),
  }).strict();
}

/** Recompute only deterministic assembly; semantic records are never corrected or filled. */
export function validateMechanismOutput(rawInput: unknown, rawOutput: unknown) {
  const context = validateMechanismInput(rawInput), output = mechanismOutputSchema(context).parse(rawOutput);
  const batches = [];
  for (let offset = 0; offset < output.evaluations.length; offset += S22_MECHANISM_POLICY.maximumCandidatesPerBatch) {
    batches.push({ schemaVersion: "S22MechanismBatch@1", evaluations: output.evaluations.slice(offset, offset + S22_MECHANISM_POLICY.maximumCandidatesPerBatch) });
  }
  const assembled = assembleOutput(context, batches);
  if (createSemanticArtifactHash(output) !== createSemanticArtifactHash(assembled)) throw new Error("S-22 deterministic output metadata does not match complete assembly.");
  return assembled;
}
