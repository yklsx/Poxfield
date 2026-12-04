import { z } from "zod";
import type { NodeManifest } from "@/lib/workflow/contracts";
import { semanticCardRoleSchema, ROLE_TAXONOMY_LEAF_IDS } from "@/lib/workflow/role-taxonomy";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import { createLuna6GateRequestArtifact } from "@/lib/workflow/luna6-agent-artifacts";
import { analysisCardFactSchema } from "./ability-contracts";
import { createIntrinsicDependencies, intrinsicDependenciesSchema, intrinsicLocators, intrinsicSemanticKey, projectIntrinsicFacts, validateIntrinsicProfile } from "./intrinsic-semantics/contracts";
import { auditedIntrinsicBindingSchema } from "./intrinsic-mechanism-candidates";
import { collectCapabilityIdentities } from "./capability-identity";
import { ruleEvidenceSchema } from "./rule-evidence";
import { REQUEST_BOUND_GENERATION_PROTOCOL } from "./request-static-contract";
import { hashLuna6Bytes } from "@/lib/workflow/luna6-agent-artifacts";

const text = z.string().min(1), sha = z.string().regex(/^[a-f0-9]{64}$/), abilityId = z.string().regex(/^ability:[a-f0-9]{64}$/);
export const S20_CONTEXT_MANIFEST: NodeManifest = {
  nodeId: "S-20", version: "7.0.0", kind: "semantic", responsibility: "Assign current-deck roles and actual commander dependencies from explicitly selected audited intrinsic data, without regenerating intrinsic card semantics.",
  inputSchema: "S20DeckContextInput@1", outputSchema: "S20DeckContextOutput@1", dependencies: ["D-10", "D-11", "D-12", "D-13"], cachePolicy: "current normalized deck/facts + exact audited intrinsic binding + prompt/schema/policy/model versions", timeoutMs: 900000, failurePolicy: "abort-workflow", owner: "analysis-v2",
};
export const S20_CONTEXT_POLICY = { version: "s20-deck-context-policy@1", promptVersion: "s20-deck-context-prompt@1", maximumCardsPerBatch: 12, maximumBatches: 9, maximumOutputTokens: 14000 } as const;
export const deckContextInputSchema = z.object({ schemaVersion: z.literal("S20DeckContextInput@1"), binding: auditedIntrinsicBindingSchema, bindingHash: sha,
  intrinsicDependencies: intrinsicDependenciesSchema,
  facts: z.array(analysisCardFactSchema).min(1).max(101), rules: z.object({ version: text, sourceSha256: sha, evidence: z.array(ruleEvidenceSchema) }).strict(),
}).strict();
export type DeckContextInput = z.infer<typeof deckContextInputSchema>;
function distinct(values: string[], label: string) { if (new Set(values).size !== values.length) throw new Error(`Duplicate context ${label}.`); }
export function validateDeckContextInput(raw: unknown): DeckContextInput {
  const input = deckContextInputSchema.parse(raw), { binding, facts } = input;
  if (hash(binding) !== input.bindingHash) throw new Error("Context binding hash mismatch.");
  const expected = createIntrinsicDependencies({ rulesVersion: input.rules.version, rulesSha256: input.rules.sourceSha256, extractorVersion: input.intrinsicDependencies.extractorVersion });
  if (hash(input.intrinsicDependencies) !== hash(expected) || hash(expected) !== binding.dependenciesHash) throw new Error("Context intrinsic dependency or rule versions differ from the selected data binding.");
  distinct(facts.map((fact) => fact.oracleId), "fact identities"); distinct(binding.cards.map((card) => card.oracleId), "intrinsic identities");
  distinct(input.rules.evidence.map((rule) => rule.ruleNumber), "rule evidence");
  for (const rule of input.rules.evidence) if (rule.sourceVersion !== input.rules.version || rule.sourceSha256 !== input.rules.sourceSha256 || hashLuna6Bytes(rule.text) !== rule.excerptSha256) throw new Error("Context fixed-rule evidence provenance mismatch.");
  if (facts.length !== binding.cards.length || facts.some((fact) => !binding.cards.some((card) => card.oracleId === fact.oracleId))) throw new Error("Context facts do not cover the exact selected intrinsic binding.");
  for (const fact of facts) {
    const card = binding.cards.find((card) => card.oracleId === fact.oracleId)!;
    if (fact.quantity !== card.quantity || fact.zone !== card.zone || fact.cardDataVersion !== binding.cardDataVersion || hash(projectIntrinsicFacts(fact)) !== card.factsHash) throw new Error("Context facts/quantity/zone differ from the current intrinsic binding.");
    if (hash(card.profile) !== card.profileHash) throw new Error("Context intrinsic profile hash mismatch.");
    if (fact.extractorVersion !== expected.extractorVersion || intrinsicSemanticKey(projectIntrinsicFacts(fact), expected) !== card.semanticKey) throw new Error("Context semantic key or extractor identity mismatch.");
    validateIntrinsicProfile(projectIntrinsicFacts(fact), card.profile, input.rules.evidence.map((rule) => rule.ruleNumber));
  }
  return input;
}
const evidenceSchema = z.object({ oracleId: text, abilityIds: z.array(abilityId), locators: z.array(text).min(1), ruleNumbers: z.array(text) }).strict();
const commanderFunction = z.enum(["resource-engine", "enabler", "payoff", "finisher", "fixed-entry", "color-identity"]);
const contextRoleSchema = z.object({ role: semanticCardRoleSchema, importance: z.enum(["primary", "secondary"]), explanation: text,
  commanderDependencies: z.array(z.object({ commanderOracleId: text, abilityIds: z.array(abilityId), condition: text }).strict()).max(2),
  alternativeAbilityIds: z.array(abilityId).max(16), evidence: z.array(evidenceSchema).min(1).max(16),
}).strict();
const commanderRoleSchema = z.object({ function: commanderFunction, abilityIds: z.array(abilityId), explanation: text, evidence: z.array(evidenceSchema).min(1).max(16) }).strict();
export const contextCardSchema = z.object({ oracleId: text, roles: z.array(contextRoleSchema).min(1).max(4), commanderRoles: z.array(commanderRoleSchema).max(6) }).strict();
type ContextCard = z.infer<typeof contextCardSchema>;
type ContextBatch = { schemaVersion: "S20DeckContextBatch@1"; cards: ContextCard[] };
const claimBase = { oracleId: text, statementHash: sha, claimId: z.string().regex(/^deck-context:[a-f0-9]{64}$/), status: z.literal("unreviewed") };
export const deckContextOutputSchema = z.object({ schemaVersion: z.literal("S20DeckContextOutput@1"), nodeVersion: z.literal("7.0.0"), inputHash: sha, bindingHash: sha, snapshotHash: sha,
  cards: z.array(contextCardSchema).min(1).max(101), claims: z.array(z.discriminatedUnion("kind", [z.object({ ...claimBase, kind: z.literal("card-role"), statement: contextRoleSchema }).strict(), z.object({ ...claimBase, kind: z.literal("commander-role"), statement: commanderRoleSchema }).strict()])).min(1).max(1024), limitations: z.array(text).min(1),
}).strict();
function materialize(raw: unknown) {
  const input = validateDeckContextInput(raw), cards = new Map(input.binding.cards.map((card) => [card.oracleId, card]));
  const capabilities = collectCapabilityIdentities(input.binding.cards.map((card) => ({ ...card, abilities: card.profile.abilities })));
  return { input, cards, capabilities, abilities: new Map(capabilities.map((capability) => [capability.abilityId, capability])) };
}
function batchSchema(context: ReturnType<typeof materialize>, ids: string[]): z.ZodType<ContextBatch> {
  if (!ids.length || ids.length > S20_CONTEXT_POLICY.maximumCardsPerBatch) throw new Error("Context batch identity budget exceeded."); distinct(ids, "batch identities");
  const cards = ids.map((oracleId) => { if (!context.cards.has(oracleId)) throw new Error("Unknown context batch card identity."); return contextCardSchema.extend({ oracleId: z.literal(oracleId) }); });
  return z.object({ schemaVersion: z.literal("S20DeckContextBatch@1"), cards: z.tuple(cards as [typeof cards[number], ...Array<typeof cards[number]>]) }).strict();
}
export function createDeckContextBatchSchema(raw: unknown, ids: string[]) { return batchSchema(materialize(raw), ids); }
function validateBatch(context: ReturnType<typeof materialize>, raw: unknown, ids: string[]): ContextBatch {
  const batch = batchSchema(context, ids).parse(raw), { input, cards, abilities } = context;
  const checkAbilities = (values: string[], owner?: string) => {
    distinct(values, "ability references");
    if (values.some((id) => !abilities.has(id) || owner && abilities.get(id)!.oracleId !== owner)) throw new Error("Context uses an unknown or foreign ability identity.");
  };
  const checkEvidence = (evidence: z.infer<typeof evidenceSchema>[], required: string[]) => {
    distinct(evidence.map((item) => item.oracleId), "evidence participants");
    if (required.some((id) => !evidence.some((item) => item.oracleId === id))) throw new Error("Context evidence misses a required participant.");
    for (const item of evidence) {
      const fact = input.facts.find((fact) => fact.oracleId === item.oracleId); if (!fact) throw new Error("Unknown context evidence card.");
      const allowed = intrinsicLocators(projectIntrinsicFacts(fact)); checkAbilities(item.abilityIds, item.oracleId);
      distinct(item.locators, "evidence locators"); distinct(item.ruleNumbers, "rule numbers");
      if (item.locators.some((locator) => !allowed.includes(locator)) || item.ruleNumbers.some((number) => !input.rules.evidence.some((rule) => rule.ruleNumber === number))) throw new Error("Context evidence locator or fixed rule is absent from the input.");
      for (const id of item.abilityIds) {
        const identity = abilities.get(id)!, ability = cards.get(item.oracleId)!.profile.abilities.find((ability) => ability.abilityKey === identity.abilityKey)!;
        if (ability.evidenceLocators.some((locator) => !item.locators.includes(locator))) throw new Error("Context evidence misses a referenced ability's source text.");
      }
    }
  };
  for (const card of batch.cards) {
    const intrinsic = cards.get(card.oracleId)!;
    distinct(card.roles.map((role) => role.role), "roles"); distinct(card.commanderRoles.map((role) => role.function), "commander functions");
    if (card.roles.filter((role) => role.importance === "primary").length !== 1) throw new Error("Exactly one primary context role is required.");
    if (intrinsic.zone === "command" ? !card.commanderRoles.length : !!card.commanderRoles.length) throw new Error("Actual commander functions must match the current command zone.");
    for (const role of card.roles) {
      distinct(role.commanderDependencies.map((item) => item.commanderOracleId), "commander dependencies"); checkAbilities(role.alternativeAbilityIds);
      if (role.commanderDependencies.some((dependency) => cards.get(dependency.commanderOracleId)?.zone !== "command")) throw new Error("Context dependency does not identify an actual commander.");
      const required = [card.oracleId, ...role.commanderDependencies.map((item) => item.commanderOracleId), ...role.alternativeAbilityIds.map((id) => abilities.get(id)!.oracleId)];
      checkEvidence(role.evidence, required);
      for (const dependency of role.commanderDependencies) {
        if (cards.get(dependency.commanderOracleId)?.zone !== "command") throw new Error("Context dependency does not identify an actual commander.");
        checkAbilities(dependency.abilityIds, dependency.commanderOracleId);
        if (dependency.abilityIds.some((id) => !role.evidence.find((item) => item.oracleId === dependency.commanderOracleId)?.abilityIds.includes(id))) throw new Error("Context commander dependency misses its ability evidence.");
      }
      if (role.alternativeAbilityIds.some((id) => !role.evidence.find((item) => item.oracleId === abilities.get(id)!.oracleId)?.abilityIds.includes(id))) throw new Error("Context alternative lacks exact ability evidence.");
    }
    for (const role of card.commanderRoles) {
      checkAbilities(role.abilityIds, card.oracleId); checkEvidence(role.evidence, [card.oracleId]);
      if (!["fixed-entry", "color-identity"].includes(role.function) && !role.abilityIds.length) throw new Error("An actual commander function needs an intrinsic ability reference.");
      if (role.abilityIds.some((id) => !role.evidence.find((item) => item.oracleId === card.oracleId)?.abilityIds.includes(id))) throw new Error("Actual commander function lacks its exact ability evidence.");
    }
  }
  return batch;
}
export function validateDeckContextBatch(input: unknown, raw: unknown, ids: string[]) { return validateBatch(materialize(input), raw, ids); }
export function assembleDeckContextOutput(raw: unknown, batches: unknown[]) {
  const context = materialize(raw), ids = [...context.cards.keys()].sort(), size = S20_CONTEXT_POLICY.maximumCardsPerBatch;
  if (batches.length !== Math.ceil(ids.length / size)) throw new Error("Complete context batch set is required.");
  const cards = batches.flatMap((batch, index) => validateBatch(context, batch, ids.slice(index * size, (index + 1) * size)).cards);
  const inputHash = hash(context.input);
  const claims = cards.flatMap((card) => [...card.roles.map((role) => ({ kind: "card-role" as const, statement: role })), ...card.commanderRoles.map((role) => ({ kind: "commander-role" as const, statement: role }))].map((claim) => ({ ...claim, oracleId: card.oracleId, statementHash: hash(claim.statement), claimId: `deck-context:${hash({ inputHash, oracleId: card.oracleId, kind: claim.kind, statement: claim.statement })}`, status: "unreviewed" as const })));
  return deckContextOutputSchema.parse({ schemaVersion: "S20DeckContextOutput@1", nodeVersion: S20_CONTEXT_MANIFEST.version, inputHash, bindingHash: context.input.bindingHash, snapshotHash: context.input.binding.snapshotHash,
    cards, claims, limitations: ["Context assertions require final independent A-31 review before deterministic ledger use.", "Alternative abilities are hypotheses, not proven substitutions or combo routes.", "Intrinsic semantics are unchanged; this output contains no strength estimate or verified game plan."] });
}
export function validateDeckContextOutput(input: unknown, raw: unknown) {
  const output = deckContextOutputSchema.parse(raw), size = S20_CONTEXT_POLICY.maximumCardsPerBatch;
  const batches = Array.from({ length: Math.ceil(output.cards.length / size) }, (_, index) => ({ schemaVersion: "S20DeckContextBatch@1", cards: output.cards.slice(index * size, (index + 1) * size) }));
  if (hash(assembleDeckContextOutput(input, batches)) !== hash(output)) throw new Error("Context output claims, source identities or assembly differ; no approval override.");
}
const metadataSchema = z.object({ runId: text, attempt: z.number().int().positive(), gateLevel: z.number().int().min(1).max(5), corpusVersion: text, corpusEntryId: text, workflowVersion: text, createdAt: z.string().datetime({ offset: true }) }).strict();
export function buildDeckContextRequests(raw: unknown, metadata: unknown) {
  const context = materialize(raw), { input } = context, meta = metadataSchema.parse(metadata), ids = [...context.cards.keys()].sort(), size = S20_CONTEXT_POLICY.maximumCardsPerBatch, batchCount = Math.ceil(ids.length / size), policy = S20_CONTEXT_POLICY;
  if (batchCount > policy.maximumBatches || meta.gateLevel === 2 && ids.length !== 20 || meta.gateLevel === 3 && ids.length !== 50) throw new Error("Context sample or batch budget mismatch.");
  const capabilityDigest = input.binding.cards.map((card) => ({ oracleId: card.oracleId, quantity: card.quantity, zone: card.zone, facts: projectIntrinsicFacts(input.facts.find((fact) => fact.oracleId === card.oracleId)!),
    abilities: context.capabilities.filter((capability) => capability.oracleId === card.oracleId).map((capability) => ({ abilityId: capability.abilityId, ability: card.profile.abilities.find((ability) => ability.abilityKey === capability.abilityKey) })), potentialCommanderFunctions: card.zone === "command" ? card.profile.potentialCommanderFunctions : [] }));
  return Array.from({ length: batchCount }, (_, batchIndex) => {
    const expectedEntityIds = ids.slice(batchIndex * size, (batchIndex + 1) * size);
    return createLuna6GateRequestArtifact({ ...meta, nodeId: "S-20", nodeVersion: S20_CONTEXT_MANIFEST.version, sampleSize: meta.gateLevel === 1 ? null : meta.gateLevel === 2 ? 20 : meta.gateLevel === 3 ? 50 : 100,
      nodeInput: input, nodeInputHash: hash(input), cardDataVersion: input.binding.cardDataVersion, rulesVersion: input.rules.version, promptVersion: policy.promptVersion, outputSchemaVersion: "S20DeckContextBatch@1", policyVersion: policy.version, taxonomyVersion: "deck-context-roles@1", batchIndex, batchCount, expectedEntityIds, maximumOutputTokens: policy.maximumOutputTokens,
      outputJsonSchema: z.toJSONSchema(batchSchema(context, expectedEntityIds), { io: "input" }),
      messages: [{ role: "system", content: ["Assign actual current-deck card roles and commander functions. Return one S20DeckContextBatch@1 object in the exact declared order.",
        "Intrinsic data has already been generated and audited offline. Never rewrite, regenerate, correct or duplicate intrinsic ability descriptions in this result. Interpret only the current deck context.",
        "For each card provide exactly one primary role and up to three secondary roles with evidence. Commander dependencies must identify currently designated commanders and exact relevant ability identities. Alternatives are explicit hypotheses requiring later review, not proven replacements.",
        "Actual commander functions belong only to cards in the command zone. fixed-entry/color-identity may cite raw facts without an ability; engine/enabler/payoff/finisher require own intrinsic abilities. Do not infer a strength ceiling, theme weight, win turn, score or confidence probability.",
        "Cite exact ability IDs, card locators and supplied fixed rule numbers. Cover all participants of dependencies and alternatives. These are unreviewed contextual claims for final A-31, not an independently verified game plan.", REQUEST_BOUND_GENERATION_PROTOCOL.instruction].join("\n") },
      { role: "user", content: JSON.stringify({ schemaVersion: "S20DeckContextTask@1", snapshotHash: input.binding.snapshotHash, expectedEntityIds, capabilityDigest,
        commanderOracleIds: input.binding.cards.filter((card) => card.zone === "command").map((card) => card.oracleId), rules: input.rules, roleTaxonomy: ROLE_TAXONOMY_LEAF_IDS, generationProtocol: REQUEST_BOUND_GENERATION_PROTOCOL }) }],
    });
  });
}
