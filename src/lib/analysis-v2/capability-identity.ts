import { z } from "zod";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import { intrinsicAbilitySchema } from "./intrinsic-semantics/contracts";

const text = z.string().min(1), sha = z.string().regex(/^[a-f0-9]{64}$/), abilityId = z.string().regex(/^ability:[a-f0-9]{64}$/);
const profileSchema = z.object({ oracleId: text, semanticKey: sha, profileHash: sha, abilities: z.array(intrinsicAbilitySchema).max(32) });
export const capabilityIdentitySchema = z.object({ schemaVersion: z.literal("CapabilityIdentity@1"), oracleId: text, semanticKey: sha, profileHash: sha, abilityKey: text, abilityHash: sha, abilityId }).strict();
export type CapabilityIdentity = z.infer<typeof capabilityIdentitySchema>;
function unique(values: string[], label: string) { if (new Set(values).size !== values.length) throw new Error(`Duplicate ${label}.`); }
/** Mechanical identity projection of explicitly validated intrinsic data, never a new semantic assessment. */
export function collectCapabilityIdentities(rawProfiles: unknown[]): CapabilityIdentity[] {
  const profiles = rawProfiles.map((raw) => profileSchema.parse(raw));
  unique(profiles.map((profile) => profile.oracleId), "intrinsic Oracle identities");
  return profiles.flatMap((profile) => {
    unique(profile.abilities.map((ability) => ability.abilityKey), "intrinsic ability handles");
    return profile.abilities.map((ability) => {
      const identity = { schemaVersion: "CapabilityIdentity@1" as const, oracleId: profile.oracleId, semanticKey: profile.semanticKey, profileHash: profile.profileHash, abilityKey: ability.abilityKey, abilityHash: hash(ability) };
      return { ...identity, abilityId: `ability:${hash(identity)}` };
    });
  }).sort((a, b) => a.abilityId.localeCompare(b.abilityId));
}
export const mechanismIdentityInputSchema = z.object({ schemaVersion: z.literal("MechanismIdentityInput@1"), abilityIds: z.array(abilityId).min(1).max(32),
  relations: z.array(z.object({ from: abilityId, to: abilityId, eventKey: text }).strict()).max(64),
  requirements: z.array(z.object({ key: text, kind: z.enum(["zone", "cost", "condition", "event", "mode", "resource", "frequency"]), expression: z.record(z.string(), z.json()) }).strict()).max(64),
  orderedSteps: z.array(abilityId).min(1).max(128).nullable(),
}).strict();
const sourceSchema = z.object({ sourceKind: z.enum(["spellbook", "bounded-mechanism"]), sourceId: text, sourceVersion: text, sourceHash: sha, evidenceIds: z.array(text).min(1) }).strict();
/** Exact semantic signatures only: no synonym guessing, score boost, verdict promotion or route selection. */
export function deduplicateMechanismDiscoveries(raw: unknown, rawCapabilities: unknown) {
  const capabilities = z.array(capabilityIdentitySchema).parse(rawCapabilities), input = z.array(z.object({ mechanism: mechanismIdentityInputSchema, source: sourceSchema }).strict()).max(512).parse(raw);
  unique(capabilities.map((capability) => capability.abilityId), "capability identities");
  const known = new Set(capabilities.map((capability) => capability.abilityId));
  const groups = new Map<string, { schemaVersion: "MechanismIdentity@1"; mechanismId: string; signature: z.infer<typeof mechanismIdentityInputSchema>; sources: z.infer<typeof sourceSchema>[] }>();
  for (const discovery of input) {
    const mechanism = discovery.mechanism;
    unique(mechanism.abilityIds, "mechanism ability identities"); unique(mechanism.relations.map(hash), "mechanism relations"); unique(mechanism.requirements.map((requirement) => requirement.key), "mechanism requirement identities"); unique(discovery.source.evidenceIds, "discovery evidence");
    if (mechanism.abilityIds.some((id) => !known.has(id)) || mechanism.orderedSteps?.some((id) => !mechanism.abilityIds.includes(id)) || mechanism.relations.some((relation) => !mechanism.abilityIds.includes(relation.from) || !mechanism.abilityIds.includes(relation.to))) throw new Error("Mechanism refers to an unknown or undeclared ability identity.");
    if (mechanism.abilityIds.some((id) => !mechanism.orderedSteps?.includes(id) && !mechanism.relations.some((relation) => relation.from === id || relation.to === id))) throw new Error("Mechanism contains an unused capability identity.");
    const signature = { ...mechanism, abilityIds: [...mechanism.abilityIds].sort(), relations: [...mechanism.relations].sort((a, b) => hash(a).localeCompare(hash(b))), requirements: [...mechanism.requirements].sort((a, b) => a.key.localeCompare(b.key)) };
    const mechanismId = `mechanism:${hash(signature)}`, existing = groups.get(mechanismId);
    const source = { ...discovery.source, evidenceIds: [...discovery.source.evidenceIds].sort() };
    if (existing) { if (!existing.sources.some((previous) => hash(previous) === hash(source))) existing.sources.push(source); }
    else groups.set(mechanismId, { schemaVersion: "MechanismIdentity@1", mechanismId, signature, sources: [source] });
  }
  return [...groups.values()].map((group) => ({ ...group, sources: group.sources.sort((a, b) => hash(a).localeCompare(hash(b))) })).sort((a, b) => a.mechanismId.localeCompare(b.mechanismId));
}
