import { z } from "zod";
import type { NodeManifest } from "@/lib/workflow/contracts";
import { createSemanticArtifactHash } from "@/lib/workflow/semantic-cache";
import { roleTaxonomyNodeIdSchema } from "@/lib/workflow/role-taxonomy";
import { abilityDescriptionSchema, validateAbilityInput, validateAbilityReferences } from "./ability-contracts";
import { ABILITY_EFFECT_METHODS } from "./ability-methods";
import { createS20AbilityOutputV3Schema } from "./s20-abilities-v3";

const id = z.string().min(1);
const refSchema = z.object({ oracleId: id, abilityKey: id }).strict();
const ruleSchema = z.object({
  ruleId: id, producerMethod: z.enum(ABILITY_EFFECT_METHODS as [string, ...string[]]),
  producerResource: abilityDescriptionSchema.shape.outputs.element.shape.resource.nullable(),
  producerRecipient: abilityDescriptionSchema.shape.actor.nullable(),
  consumerCost: abilityDescriptionSchema.shape.costs.shape.additional.element.shape.kind.nullable(),
  consumerKind: abilityDescriptionSchema.shape.kind.nullable(), consumerRolePrefix: roleTaxonomyNodeIdSchema.nullable(),
  priority: z.number().int().min(0).max(10000),
}).strict().refine((rule) => rule.consumerCost !== null || rule.consumerKind !== null || rule.consumerRolePrefix !== null, "A causal consumer predicate is required.");
export const mechanismCandidatePolicySchema = z.object({
  version: id, maximumPairs: z.number().int().min(1).max(128), maximumPackages: z.number().int().min(1).max(64),
  maximumPackageParticipants: z.number().int().min(3).max(4), maximumSearchOperations: z.number().int().min(1).max(1000000),
  commanderPriorityBonus: z.number().int().min(0).max(10000), rules: z.array(ruleSchema).min(1).max(64),
}).strict();
export const mechanismLinkSchema = z.object({
  from: refSchema, to: refSchema, resource: id, ruleIds: z.array(id).min(1),
  evidence: z.array(z.object({ oracleId: id, abilityKey: id, locators: z.array(id).min(1) }).strict()).length(2),
}).strict();
export const mechanismCandidateSchema = z.object({
  schemaVersion: z.literal("MechanismCandidate@1"), candidateId: z.string().regex(/^mechanism-candidate:[a-f0-9]{64}$/),
  familyId: z.string().regex(/^mechanism-family:[a-f0-9]{64}$/), kind: z.enum(["pair", "mechanism-package"]), status: z.literal("hypothesis"),
  participantOracleIds: z.array(id).min(2).max(4), links: z.array(mechanismLinkSchema).min(1).max(4),
  selectionPriority: z.number().int().nonnegative(), snapshotHash: z.string().regex(/^[a-f0-9]{64}$/),
  upstreamOutputHash: z.string().regex(/^[a-f0-9]{64}$/), policyVersion: id, policyHash: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export type MechanismCandidate = z.infer<typeof mechanismCandidateSchema>;
type Link = z.infer<typeof mechanismLinkSchema> & { priority: number };

export const S21_MECHANISM_MANIFEST: NodeManifest = {
  nodeId: "S-21", version: "3.0.0", kind: "deterministic", responsibility: "Select bounded typed causal pairs and connected multi-card hypotheses for independent semantic verification.",
  inputSchema: "S21MechanismInput@1", outputSchema: "S21MechanismOutput@1", dependencies: ["D-10", "S-20"],
  cachePolicy: "full versioned upstream output + snapshot + candidate policy hash", timeoutMs: 10000, failurePolicy: "abort-workflow", owner: "analysis-v2",
};
export class MechanismSearchBudgetError extends Error {
  readonly code = "S21_SEARCH_BUDGET_EXCEEDED";
  constructor(limit: number) { super(`Causal candidate search exceeded ${limit} operations; no candidates returned.`); this.name = "MechanismSearchBudgetError"; }
}

export function buildMechanismCandidates(rawInput: unknown) {
  const raw = z.object({ schemaVersion: z.literal("S21MechanismInput@1"), s20Input: z.unknown(), s20Output: z.unknown(), s20OutputHash: z.string().regex(/^[a-f0-9]{64}$/), policy: mechanismCandidatePolicySchema }).strict().parse(rawInput);
  const input = validateAbilityInput(raw.s20Input), output = createS20AbilityOutputV3Schema(input).parse(raw.s20Output), policy = raw.policy;
  validateAbilityReferences(input, output.cards, input.facts.map((fact) => fact.oracleId));
  if (createSemanticArtifactHash(output) !== raw.s20OutputHash) throw new Error("S-21 upstream output hash mismatch.");
  if (new Set(policy.rules.map((rule) => rule.ruleId)).size !== policy.rules.length) throw new Error("Candidate policy rule identities must be unique.");
  const policyHash = createSemanticArtifactHash(policy);
  let operations = 0;
  const spend = () => { if (++operations > policy.maximumSearchOperations) throw new MechanismSearchBudgetError(policy.maximumSearchOperations); };
  const abilities = output.cards.flatMap((card) => card.abilities.map((ability) => ({ card, ability, ref: { oracleId: card.oracleId, abilityKey: ability.abilityKey } })))
    .sort((a, b) => createSemanticArtifactHash(a.ref).localeCompare(createSemanticArtifactHash(b.ref)));
  const commanderIds = new Set(input.facts.filter((fact) => fact.zone === "command").map((fact) => fact.oracleId));
  const links = new Map<string, Link>();
  const linkKey = (link: Pick<Link, "from" | "to" | "resource">) => createSemanticArtifactHash({ from: link.from, to: link.to, resource: link.resource });
  for (const rule of [...policy.rules].sort((a, b) => a.ruleId.localeCompare(b.ruleId))) {
    const producers = abilities.flatMap((entry) => {
      spend();
      const costMethods: Record<string, string> = { sacrifice: "sacrifice", discard: "discard", exile: "exile", "pay-life": "lose-life", "tap-source": "tap", "untap-source": "untap" };
      const costEvents = entry.ability.costs.additional.flatMap((cost) => costMethods[cost.kind] ? [{ method: costMethods[cost.kind], resource: `cost:${cost.kind}`, recipient: "source-controller" }] : []);
      const events: Array<{ method: string; resource: string; recipient: string }> = [...entry.ability.outputs, ...costEvents];
      return events.filter((effect) => effect.method === rule.producerMethod && (rule.producerResource === null || effect.resource === rule.producerResource) && (rule.producerRecipient === null || effect.recipient === rule.producerRecipient)).map((effect) => ({ ...entry, effect }));
    });
    const consumers = abilities.filter((entry) => {
      spend();
      return (rule.consumerCost === null || entry.ability.costs.additional.some((cost) => cost.kind === rule.consumerCost))
        && (rule.consumerKind === null || entry.ability.kind === rule.consumerKind)
        && (rule.consumerRolePrefix === null || entry.card.roles.some((role) => role.role === rule.consumerRolePrefix || role.role.startsWith(`${rule.consumerRolePrefix}.`)));
    });
    for (const producer of producers) for (const consumer of consumers) {
      spend();
      if (producer.card.oracleId === consumer.card.oracleId) continue;
      const content = { from: producer.ref, to: consumer.ref, resource: producer.effect.resource };
      const key = linkKey(content), existing = links.get(key);
      if (existing) { existing.ruleIds = [...new Set([...existing.ruleIds, rule.ruleId])].sort(); existing.priority = Math.max(existing.priority, rule.priority); continue; }
      links.set(key, { ...content, priority: rule.priority, ruleIds: [rule.ruleId], evidence: [producer, consumer].map((entry) => ({ ...entry.ref, locators: [...entry.ability.evidenceLocators].sort() })) });
    }
  }
  function candidate(chain: Link[], kind: MechanismCandidate["kind"]): MechanismCandidate {
    const normalized = [...chain].sort((a, b) => linkKey(a).localeCompare(linkKey(b)));
    const participantOracleIds = [...new Set(normalized.flatMap((link) => [link.from.oracleId, link.to.oracleId]))].sort();
    const familyId = `mechanism-family:${createSemanticArtifactHash({ kind, graph: normalized.map(({ from, to, resource }) => ({ from, to, resource })) })}`;
    return mechanismCandidateSchema.parse({
      schemaVersion: "MechanismCandidate@1", candidateId: `mechanism-candidate:${createSemanticArtifactHash({ familyId, snapshotHash: input.snapshotHash, upstreamOutputHash: raw.s20OutputHash, policyHash })}`,
      familyId, kind, status: "hypothesis", participantOracleIds, links: normalized.map(({ priority: _priority, ...link }) => { void _priority; return link; }),
      selectionPriority: Math.max(...normalized.map((link) => link.priority)) + (participantOracleIds.some((id) => commanderIds.has(id)) ? policy.commanderPriorityBonus : 0),
      snapshotHash: input.snapshotHash, upstreamOutputHash: raw.s20OutputHash, policyVersion: policy.version, policyHash,
    });
  }
  const rank = (a: MechanismCandidate, b: MechanismCandidate) => b.selectionPriority - a.selectionPriority || a.familyId.localeCompare(b.familyId);
  const allPairs = [...links.values()].map((link) => candidate([link], "pair")).sort(rank);
  // The package language is explicitly a ranked, bounded causal frontier, not arbitrary subsets.
  const frontierLimit = Math.min(128, policy.maximumPairs + policy.maximumPackages * policy.maximumPackageParticipants);
  const frontier = allPairs.slice(0, frontierLimit).map((pair) => links.get(linkKey(pair.links[0]))!);
  const packages = new Map<string, MechanismCandidate>();
  const walk = (chain: Link[], participants: Set<string>): void => {
    if (chain.length >= policy.maximumPackageParticipants) return;
    for (const next of frontier) {
      spend();
      if (chain[chain.length - 1].to.oracleId !== next.from.oracleId || chain.some((link) => linkKey(link) === linkKey(next))) continue;
      const closed = participants.has(next.to.oracleId), joined = new Set([...participants, next.to.oracleId]);
      if (joined.size > policy.maximumPackageParticipants) continue;
      const extended = [...chain, next], pack = candidate(extended, "mechanism-package");
      packages.set(pack.familyId, pack);
      if (!closed) walk(extended, joined);
    }
  };
  for (const link of frontier) walk([link], new Set([link.from.oracleId, link.to.oracleId]));
  return {
    schemaVersion: "S21MechanismOutput@1" as const, nodeVersion: S21_MECHANISM_MANIFEST.version,
    snapshotHash: input.snapshotHash, upstreamOutputHash: raw.s20OutputHash, policyVersion: policy.version, policyHash,
    pairs: allPairs.slice(0, policy.maximumPairs), packages: [...packages.values()].sort(rank).slice(0, policy.maximumPackages),
    selection: { pairFamiliesFound: allPairs.length, packageFamiliesFound: packages.size, packageFrontierEdgesUsed: frontier.length, searchOperations: operations },
    limitations: ["Candidates are hypotheses requiring S-22/A-30 validation, not supported synergy or executable combos.", "Package search is limited to declared causal rules and a ranked frontier; absence is not proof of no synergy.", "Cycles do not prove positive resources, legal timing, repeatability or a terminal outlet.", "Candidate counts and selection priorities are diagnostics, never strength features."],
  };
}
