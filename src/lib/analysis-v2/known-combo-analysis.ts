import { z } from "zod";
import type { NodeManifest } from "@/lib/workflow/contracts";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import { createLuna6GateRequestArtifact } from "@/lib/workflow/luna6-agent-artifacts";
import { abilityDescriptionSchema, analysisCardFactSchema, validateAbilityInput } from "./ability-contracts";
import { auditedIntrinsicBindingSchema } from "./intrinsic-mechanism-candidates";
import { collectCapabilityIdentities } from "./capability-identity";
import { intrinsicDependenciesSchema, intrinsicLocators, projectIntrinsicFacts } from "./intrinsic-semantics/contracts";
import { validateDeckContextInput } from "./deck-context";
import { comboProcedureCandidateSchema, d13DeckIdentitySchema, externalComboProcedureSnapshotSchema, retrieveComboCandidatesV2 } from "./combo-retrieval-v2";
import { ruleEvidenceSchema } from "./rule-evidence";
import { REQUEST_BOUND_GENERATION_PROTOCOL } from "./request-static-contract";

const text = z.string().min(1).max(4000), sha = z.string().regex(/^[a-f0-9]{64}$/), abilityId = z.string().regex(/^ability:[a-f0-9]{64}$/);
const zone = z.enum(["library", "hand", "battlefield", "graveyard", "exile", "command", "stack", "outside-game"]);
export const S23_KNOWN_COMBO_MANIFEST: NodeManifest = { nodeId: "S-23", version: "2.0.0", kind: "semantic", responsibility: "Independently examine known-source combo components, starting/ongoing payments, ordered actions, consumption, repetition, net resources and outlets without promoting source claims to verified execution.",
  inputSchema: "S23KnownComboInput@1", outputSchema: "S23KnownComboOutput@1", dependencies: ["D-13", "S-20"], cachePolicy: "exact current deck/source/candidate/component semantics + rules/prompt/schema/policy/model", timeoutMs: 900000, failurePolicy: "abort-workflow", owner: "analysis-v2" };
export const S23_KNOWN_COMBO_POLICY = { version: "s23-known-combo-policy@1", promptVersion: "s23-known-combo-prompt@1", maximumCandidatesPerBatch: 2, maximumBatches: 64, maximumOutputTokens: 14000 } as const;
export const knownComboInputSchema = z.object({ schemaVersion: z.literal("S23KnownComboInput@1"), deck: d13DeckIdentitySchema, source: externalComboProcedureSnapshotSchema, candidates: z.array(comboProcedureCandidateSchema).max(512), candidateOutputHash: sha,
  cardDataVersion: text, facts: z.array(analysisCardFactSchema).min(1).max(101), rules: z.object({ version: text, sourceSha256: sha, evidence: z.array(ruleEvidenceSchema) }).strict(),
  componentSemantics: z.object({ binding: auditedIntrinsicBindingSchema, dependencies: intrinsicDependenciesSchema }).strict().nullable(),
}).strict();
export function validateKnownComboInput(raw: unknown) {
  const input = knownComboInputSchema.parse(raw), candidates = retrieveComboCandidatesV2(input.deck, input.source);
  if (hash(input.candidates) !== input.candidateOutputHash || hash(candidates) !== input.candidateOutputHash) throw new Error("Known combo candidate hash/source inventory mismatch.");
  validateAbilityInput({ schemaVersion: "S20AbilityInput@1", snapshotHash: input.deck.snapshotHash, cardDataVersion: input.cardDataVersion, facts: input.facts, rules: input.rules });
  const sourceCards = input.facts.filter((fact) => fact.zone !== "companion");
  if (sourceCards.length !== input.deck.cards.length || sourceCards.some((fact) => !input.deck.cards.some((card) => card.oracleId === fact.oracleId && card.name === fact.name && card.zone === fact.zone && card.quantity === fact.quantity))) throw new Error("Known combo raw card facts do not cover the exact current deck identities/quantities/zones.");
  const needed = new Set(candidates.flatMap((candidate) => candidate.components.map((component) => component.oracleId)));
  if (needed.size && !input.componentSemantics) throw new Error("Nonempty known combo candidates require explicit audited component semantics.");
  const capabilities = input.componentSemantics ? (() => {
    const { binding, dependencies } = input.componentSemantics;
    if (binding.snapshotHash !== input.deck.snapshotHash || binding.cardDataVersion !== input.cardDataVersion || [...needed].some((id) => !binding.cards.some((card) => card.oracleId === id))) throw new Error("Known combo component semantics do not cover the exact current snapshot/participants.");
    const facts = input.facts.filter((fact) => binding.cards.some((card) => card.oracleId === fact.oracleId));
    validateDeckContextInput({ schemaVersion: "S20DeckContextInput@1", binding, bindingHash: hash(binding), intrinsicDependencies: dependencies, facts, rules: input.rules });
    return collectCapabilityIdentities(binding.cards.map((card) => ({ ...card, abilities: card.profile.abilities })));
  })() : [];
  return { input, candidates, capabilities };
}
const evidenceBase = z.object({ oracleId: text, abilityIds: z.array(abilityId).max(32), locators: z.array(text).min(1).max(64), ruleNumbers: z.array(text) }).strict();
const resourceChange = z.object({ resource: abilityDescriptionSchema.shape.outputs.element.shape.resource, recipient: abilityDescriptionSchema.shape.actor, subjectOracleId: text.nullable(),
  direction: z.enum(["gain", "loss", "transfer", "conditional", "none"]), amount: abilityDescriptionSchema.shape.outputs.element.shape.amount, fromZone: zone.nullable(), toZone: zone.nullable(), description: text,
}).strict();
const evaluationBase = z.object({ candidateId: text, verdict: z.enum(["supported", "rejected", "unresolved"]), explanation: text,
  componentStates: z.array(z.object({ oracleId: text, requiredQuantity: z.number().int().positive(), requiredZones: z.array(zone).min(1).max(8), conditions: z.array(text).max(16) }).strict()).min(1),
  startingRequirements: z.array(z.object({ kind: z.enum(["mana", "zone", "board-state", "timing", "cost", "frequency", "mode", "other"]), description: text, abilityIds: z.array(abilityId).max(32), evidence: z.array(evidenceBase).min(1).max(32) }).strict()).max(64),
  steps: z.array(z.object({ stepKey: z.string().regex(/^s(?:[0-9]|[12][0-9]|3[01])$/), kind: z.enum(["cast", "activate", "trigger", "resolve", "pay-cost", "move", "choice", "other"]), abilityIds: z.array(abilityId).max(32),
    description: text, conditions: z.array(text).max(16), costs: z.object({ mana: z.string().nullable(), additional: z.array(text).max(16) }).strict(), resourceChanges: z.array(resourceChange).max(32), evidence: z.array(evidenceBase).min(1).max(32),
  }).strict()).max(32),
  loop: z.object({ kind: z.enum(["none", "finite", "unbounded-claim", "unknown"]), repeatStepKeys: z.array(text).max(64), resetRequirements: z.array(text).max(32), netResourceChanges: z.array(resourceChange).max(32), restrictions: z.array(text).max(32) }).strict(),
  outlet: z.object({ kind: z.enum(["none", "resource-only", "potential-game-end"]), abilityIds: z.array(abilityId).max(32), description: text }).strict(), gaps: z.array(text).max(64), evidence: z.array(evidenceBase).min(1).max(64), ruleNumbers: z.array(text),
}).strict();
export const knownComboEvaluationSchema = evaluationBase;
type Batch = { schemaVersion: "S23KnownComboBatch@1"; evaluations: z.infer<typeof evaluationBase>[] };
type Context = ReturnType<typeof validateKnownComboInput>;
function schema(context: Context, ids: string[]): z.ZodType<Batch> {
  if (!ids.length || ids.length > S23_KNOWN_COMBO_POLICY.maximumCandidatesPerBatch || new Set(ids).size !== ids.length) throw new Error("Known combo batch identity budget is invalid.");
  const rows = ids.map((id) => {
    const candidate = context.candidates.find((candidate) => candidate.candidateId === id); if (!candidate) throw new Error("Unknown source combo candidate identity.");
    const participants = candidate.components.map((component) => component.oracleId), capabilities = context.capabilities.filter((capability) => participants.includes(capability.oracleId));
    const abilityIds = capabilities.length ? z.array(z.enum(capabilities.map((capability) => capability.abilityId) as [string, ...string[]])).max(32) : z.array(z.never()).max(0);
    const numbers = context.input.rules.evidence.map((rule) => rule.ruleNumber), ruleNumbers = numbers.length ? z.array(z.enum(numbers as [string, ...string[]])) : z.array(z.never()).max(0);
    const variants = participants.map((oracleId) => {
      const own = capabilities.filter((capability) => capability.oracleId === oracleId).map((capability) => capability.abilityId), fact = context.input.facts.find((fact) => fact.oracleId === oracleId)!;
      return evidenceBase.extend({ oracleId: z.literal(oracleId), abilityIds: own.length ? z.array(z.enum(own as [string, ...string[]])).max(32) : z.array(z.never()).max(0), locators: z.array(z.enum(intrinsicLocators(projectIntrinsicFacts(fact)) as [string, ...string[]])).min(1).max(64), ruleNumbers });
    });
    const evidence = z.array(z.discriminatedUnion("oracleId", variants as [typeof variants[number], ...Array<typeof variants[number]>])).min(1).max(64);
    const states = candidate.components.map((component) => evaluationBase.shape.componentStates.element.extend({ oracleId: z.literal(component.oracleId), requiredQuantity: z.literal(component.requiredQuantity) }));
    return evaluationBase.extend({ candidateId: z.literal(id), componentStates: z.tuple(states as [typeof states[number], ...Array<typeof states[number]>]), evidence, ruleNumbers,
      startingRequirements: z.array(evaluationBase.shape.startingRequirements.element.extend({ abilityIds, evidence })).max(64),
      steps: z.array(evaluationBase.shape.steps.element.extend({ abilityIds, evidence })).max(32), outlet: evaluationBase.shape.outlet.extend({ abilityIds }),
    });
  });
  return z.object({ schemaVersion: z.literal("S23KnownComboBatch@1"), evaluations: z.tuple(rows as [typeof rows[number], ...Array<typeof rows[number]>]) }).strict();
}
export function createKnownComboBatchSchema(input: unknown, ids: string[]) { return schema(validateKnownComboInput(input), ids); }
function batch(context: Context, raw: unknown, ids: string[]): Batch {
  const result = schema(context, ids).parse(raw), capabilities = new Map(context.capabilities.map((capability) => [capability.abilityId, capability]));
  for (const evaluation of result.evaluations) {
    const candidate = context.candidates.find((candidate) => candidate.candidateId === evaluation.candidateId)!, participants = candidate.components.map((component) => component.oracleId);
    const evidence = (records: z.infer<typeof evidenceBase>[], required: string[]) => {
      if (required.some((oracleId) => !records.some((record) => record.oracleId === oracleId))) throw new Error("Known combo evidence misses a required participant.");
      for (const record of records) for (const id of record.abilityIds) {
        const capability = capabilities.get(id)!, ability = context.input.componentSemantics!.binding.cards.find((card) => card.oracleId === record.oracleId)!.profile.abilities.find((ability) => ability.abilityKey === capability.abilityKey)!;
        if (ability.evidenceLocators.some((locator) => !record.locators.includes(locator))) throw new Error("Known combo evidence misses a referenced ability's raw source.");
      }
    };
    const referenced = (refs: string[], records: z.infer<typeof evidenceBase>[]) => { if (refs.some((id) => !records.some((record) => record.oracleId === capabilities.get(id)!.oracleId && record.abilityIds.includes(id)))) throw new Error("Known combo ability reference lacks exact participant evidence."); };
    const resources = (changes: z.infer<typeof resourceChange>[]) => { if (changes.some((change) => change.subjectOracleId !== null && !participants.includes(change.subjectOracleId))) throw new Error("Known combo resource change introduces an undeclared component."); };
    evidence(evaluation.evidence, participants);
    if (evaluation.verdict === "supported" && !evaluation.steps.length) throw new Error("A supported execution candidate requires explicit steps.");
    const keys = evaluation.steps.map((step) => step.stepKey);
    if (new Set(keys).size !== keys.length || evaluation.loop.repeatStepKeys.some((key) => !keys.includes(key))) throw new Error("Known combo step/repetition identity is missing or duplicated.");
    if (evaluation.loop.kind === "none" && evaluation.loop.repeatStepKeys.length || evaluation.loop.kind === "unbounded-claim" && !evaluation.loop.repeatStepKeys.length) throw new Error("Known combo loop kind and repeat steps disagree.");
    for (const requirement of evaluation.startingRequirements) { evidence(requirement.evidence, []); referenced(requirement.abilityIds, requirement.evidence); }
    for (const step of evaluation.steps) { evidence(step.evidence, []); referenced(step.abilityIds, step.evidence); resources(step.resourceChanges); }
    resources(evaluation.loop.netResourceChanges); referenced(evaluation.outlet.abilityIds, evaluation.evidence);
    if (evaluation.outlet.kind === "none" && evaluation.outlet.abilityIds.length) throw new Error("No-outlet candidates cannot claim outlet abilities.");
  }
  return result;
}
export function validateKnownComboBatch(input: unknown, raw: unknown, ids: string[]) { return batch(validateKnownComboInput(input), raw, ids); }
export const knownComboOutputSchema = z.object({ schemaVersion: z.literal("S23KnownComboOutput@1"), inputHash: sha, deckSnapshotHash: sha, candidateOutputHash: sha, sourceContentHash: sha, sourceResponseHash: sha, sourceSnapshotVersion: text, evaluations: z.array(evaluationBase).max(128), requiresGeneration: z.boolean(),
  deterministicVerification: z.object({ kind: z.literal("identity-and-reference-only"), ruleExecutionVerified: z.literal(false) }).strict(), limitations: z.array(text).min(1),
}).strict();
export function assembleKnownComboOutput(raw: unknown, rawBatches: unknown[]) {
  const context = validateKnownComboInput(raw), size = S23_KNOWN_COMBO_POLICY.maximumCandidatesPerBatch;
  if (rawBatches.length !== Math.ceil(context.candidates.length / size)) throw new Error("Complete known combo batch set is required.");
  const evaluations = rawBatches.flatMap((raw, index) => batch(context, raw, context.candidates.slice(index * size, (index + 1) * size).map((candidate) => candidate.candidateId)).evaluations);
  return knownComboOutputSchema.parse({ schemaVersion: "S23KnownComboOutput@1", inputHash: hash(context.input), deckSnapshotHash: context.input.deck.snapshotHash, candidateOutputHash: context.input.candidateOutputHash, sourceContentHash: context.input.source.contentHash, sourceResponseHash: context.input.source.sourceQuery.responseHash, sourceSnapshotVersion: context.input.source.sourceSnapshotVersion, evaluations, requiresGeneration: evaluations.length > 0,
    deterministicVerification: { kind: "identity-and-reference-only", ruleExecutionVerified: false }, limitations: ["Source procedures and semantic execution candidates require independent A-31 review; no source record is automatically rule-verified.", "Structured steps and reference checks are not a deterministic rules execution proof. Supported resource/timing expressions must be compiled and checked separately before path feasibility or game-end claims.", "An empty result is valid only for the exact complete empty source inventory; source/schema/evidence failures never become an empty result."] });
}
export function validateKnownComboOutput(input: unknown, raw: unknown) {
  const output = knownComboOutputSchema.parse(raw), size = S23_KNOWN_COMBO_POLICY.maximumCandidatesPerBatch;
  const batches = Array.from({ length: Math.ceil(output.evaluations.length / size) }, (_, index) => ({ schemaVersion: "S23KnownComboBatch@1", evaluations: output.evaluations.slice(index * size, (index + 1) * size) }));
  if (hash(assembleKnownComboOutput(input, batches)) !== hash(output)) throw new Error("Known combo output differs from exact complete assembly.");
}
const metadataSchema = z.object({ runId: text, attempt: z.number().int().positive(), gateLevel: z.number().int().min(1).max(5), corpusVersion: text, corpusEntryId: text, workflowVersion: text, createdAt: z.string().datetime({ offset: true }) }).strict();
export function buildKnownComboRequests(raw: unknown, metadata: unknown) {
  const context = validateKnownComboInput(raw), meta = metadataSchema.parse(metadata), policy = S23_KNOWN_COMBO_POLICY, count = Math.ceil(context.candidates.length / policy.maximumCandidatesPerBatch);
  if (count > policy.maximumBatches || meta.gateLevel === 2 && context.input.facts.length !== 20 || meta.gateLevel === 3 && context.input.facts.length !== 50) throw new Error("Known combo sample or request budget mismatch.");
  if (meta.gateLevel >= 4 && context.input.deck.cards.reduce((sum, card) => sum + card.quantity, 0) !== 100) throw new Error("Full known combo Gate needs a complete physical 100-card deck.");
  return Array.from({ length: count }, (_, batchIndex) => {
    const candidates = context.candidates.slice(batchIndex * policy.maximumCandidatesPerBatch, (batchIndex + 1) * policy.maximumCandidatesPerBatch), expectedEntityIds = candidates.map((candidate) => candidate.candidateId), participants = new Set(candidates.flatMap((candidate) => candidate.components.map((component) => component.oracleId)));
    return createLuna6GateRequestArtifact({ ...meta, nodeId: "S-23", nodeVersion: S23_KNOWN_COMBO_MANIFEST.version, sampleSize: meta.gateLevel === 1 ? null : meta.gateLevel === 2 ? 20 : meta.gateLevel === 3 ? 50 : 100, nodeInput: context.input, nodeInputHash: hash(context.input), cardDataVersion: context.input.cardDataVersion, rulesVersion: context.input.rules.version,
      promptVersion: policy.promptVersion, policyVersion: policy.version, taxonomyVersion: "known-combo-execution@1", outputSchemaVersion: "S23KnownComboBatch@1", outputJsonSchema: z.toJSONSchema(schema(context, expectedEntityIds), { io: "input" }), batchIndex, batchCount: count, expectedEntityIds, maximumOutputTokens: policy.maximumOutputTokens,
      messages: [{ role: "system", content: ["Independently examine each exact known-source combo candidate. Return one S23KnownComboBatch@1 in declared candidate/component order.",
        "Separate original source assertions from your own evidence-grounded execution candidate. Examine all components/quantities/zones, initial and ongoing payments, consumed resources, legal action order, waiting/timing, once-use restrictions, repetition reset, net resources and actual outlet. Missing source fields remain missing; never invent a source procedure.",
        "Every participant and referenced ability needs exact raw evidence. Use supplied global ability IDs and fixed rule numbers only. A resource loop without a legal outlet is not a game end. An unordered list or syntactically valid JSON is not a rules proof.",
        "supported is an unreviewed semantic execution assertion, not final verification. Record explicit gaps and rejected/unresolved verdicts when prerequisites or rule evidence are insufficient. Textual constraints and resource deltas require later supported deterministic compilation; never claim those checks ran.",
        "Do not emit scores, weights, Brackets, win-turn forecasts, calibrated confidence or card swaps. Repeated evidence provides no extra support.", REQUEST_BOUND_GENERATION_PROTOCOL.instruction].join("\n") },
      { role: "user", content: JSON.stringify({ schemaVersion: "S23KnownComboTask@1", expectedEntityIds, candidates, facts: context.input.facts.filter((fact) => participants.has(fact.oracleId)).map(projectIntrinsicFacts), capabilities: context.capabilities.filter((capability) => participants.has(capability.oracleId)),
        intrinsicCards: context.input.componentSemantics!.binding.cards.filter((card) => participants.has(card.oracleId)).map((card) => ({ oracleId: card.oracleId, semanticKey: card.semanticKey, profileHash: card.profileHash, profile: card.profile })), rules: context.input.rules, generationProtocol: REQUEST_BOUND_GENERATION_PROTOCOL }) }],
    });
  });
}
