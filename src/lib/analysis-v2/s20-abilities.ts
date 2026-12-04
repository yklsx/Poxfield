import { z } from "zod";
import type { NodeManifest } from "@/lib/workflow/contracts";
import { createLuna6GateRequestArtifact } from "@/lib/workflow/luna6-agent-artifacts";
import { createSemanticArtifactHash } from "@/lib/workflow/semantic-cache";
import { ROLE_TAXONOMY_LEAF_IDS } from "@/lib/workflow/role-taxonomy";
import { abilityBatchSchema, s20AbilityOutputSchema, validateAbilityBatch, validateAbilityInput, type S20AbilityOutput } from "./ability-contracts";

export const S20_ABILITY_MANIFEST: NodeManifest = {
  nodeId: "S-20", version: "5.0.0", kind: "semantic",
  responsibility: "Describe evidence-bound ability conditions, costs, effects, line coverage and commander context without scores.",
  inputSchema: "S20AbilityInput@1", outputSchema: "S20AbilityOutput@1", dependencies: ["D-10", "D-11"],
  cachePolicy: "content-addressed full input + card/rules/workflow/prompt/schema/policy/model provenance; no fallback",
  timeoutMs: 900_000, failurePolicy: "abort-workflow", owner: "analysis-v2",
};
export const S20_ABILITY_POLICY = {
  version: "s20-ability-policy@1", taxonomyVersion: "1.0.0", promptVersion: "s20-ability-prompt@1",
  maximumCardsPerBatch: 4, maximumBatches: 26, maximumOutputTokens: 14_000,
} as const;
export const S20_ABILITY_PROMPT = [
  "Describe only the declared batch oracleId identities in the supplied card facts. Return exactly one JSON object matching S20AbilityBatch@1.",
  "Use oracleId, faceIndex and source lineIndex explicitly. Never infer identity from an array position, card name or batch-local ordinal.",
  "Describe abilities as condition, payment and effect: actor, targets, zones, timing, delay, net outputs, frequency and mutually exclusive modeGroup.",
  "Separate net draw from selection, combat-dependent effects, opponent choices, random outcomes, additional costs and delayed rewards.",
  "Assign one primary role and at most three secondary roles from the supplied taxonomy. Roles are descriptions, not numerical capability values.",
  "Provide a lineCoverage record for every nonblank source Oracle line. If it cannot be described, mark it unmodeled with a reason; do not invent an empty supported ability.",
  "One line may define more than one ability; each abilityKey must be unique within its card and every referenced line must be cited.",
  "Every source quote locator must be supplied for that same oracleId. Rule numbers must occur in the fixed rules evidence provided; absent rules cannot be fabricated.",
  "Only command-zone cards receive commanderRoles. A commander may be a resource-engine, enabler, payoff, finisher, fixed-entry or color-identity provider.",
  "Companion is a separate input zone, outside the physical 100-card deck; do not relabel it as a commander or a drawn main-deck card.",
  "Variable or unbounded quantities describe a textual effect under its conditions; they do not prove a loop, legal outlet, or game win.",
  "Do not output any score, power estimate, weight, bracket, ranking, popularity, price, confidence probability, or unsupported rule conclusion.",
  "No Markdown fences, prose wrapper, missing-card defaults, substitutions, or repairs. Unknown semantics stay explicitly unmodeled.",
].join("\n");

const metadataSchema = z.object({
  runId: z.string().min(1), attempt: z.number().int().positive(), gateLevel: z.number().int().min(1).max(5),
  corpusVersion: z.string().min(1), corpusEntryId: z.string().min(1), workflowVersion: z.string().min(1), createdAt: z.string().datetime({ offset: true }),
}).strict();

/** Request generation only. Product semantic output must be supplied by an independent Luna agent. */
export function buildS20AbilityRequests(rawInput: unknown, rawMetadata: unknown) {
  const input = validateAbilityInput(rawInput);
  const metadata = metadataSchema.parse(rawMetadata);
  const sampleSize = metadata.gateLevel === 1 ? null : metadata.gateLevel === 2 ? 20 : metadata.gateLevel === 3 ? 50 : 100;
  if ((metadata.gateLevel === 2 || metadata.gateLevel === 3) && input.facts.length !== sampleSize) throw new Error(`Gate sample must contain ${sampleSize} distinct card identities.`);
  if (metadata.gateLevel >= 4 && input.facts.filter((fact) => fact.zone !== "companion").reduce((sum, fact) => sum + fact.quantity, 0) !== 100) throw new Error("Full-deck Gate requires exactly 100 physical main/command cards, excluding companion.");
  const policy = S20_ABILITY_POLICY;
  const batchCount = Math.ceil(input.facts.length / policy.maximumCardsPerBatch);
  if (batchCount > policy.maximumBatches) throw new Error("S-20 ability batch budget exceeded; no requests exported.");
  const nodeInputHash = createSemanticArtifactHash(input);
  return Array.from({ length: batchCount }, (_, batchIndex) => {
    const cards = input.facts.slice(batchIndex * policy.maximumCardsPerBatch, (batchIndex + 1) * policy.maximumCardsPerBatch);
    return createLuna6GateRequestArtifact({
      nodeId: S20_ABILITY_MANIFEST.nodeId, nodeVersion: S20_ABILITY_MANIFEST.version, ...metadata, sampleSize,
      nodeInput: input, nodeInputHash, cardDataVersion: input.cardDataVersion, rulesVersion: input.rules.version,
      promptVersion: policy.promptVersion, outputSchemaVersion: "S20AbilityBatch@1", outputJsonSchema: z.toJSONSchema(abilityBatchSchema, { io: "input" }),
      policyVersion: policy.version, taxonomyVersion: policy.taxonomyVersion, batchIndex, batchCount,
      expectedEntityIds: cards.map((fact) => fact.oracleId), maximumOutputTokens: policy.maximumOutputTokens,
      messages: [{ role: "system", content: S20_ABILITY_PROMPT }, { role: "user", content: JSON.stringify({
        schemaVersion: "S20AbilityTask@1", nodeInputHash, snapshotHash: input.snapshotHash,
        batchIndex, batchCount, expectedEntityIds: cards.map((card) => card.oracleId),
        roleTaxonomy: ROLE_TAXONOMY_LEAF_IDS, cards, commanders: input.facts.filter((fact) => fact.zone === "command"), rules: input.rules,
      }) }],
    });
  });
}

/** No semantic edits: validate profiles, preserve their values, and restore full-input order. */
export function assembleS20AbilityOutput(rawInput: unknown, rawBatches: unknown[]): S20AbilityOutput {
  const input = validateAbilityInput(rawInput);
  const cards = rawBatches.flatMap((batch) => abilityBatchSchema.parse(batch).cards);
  if (new Set(cards.map((card) => card.oracleId)).size !== cards.length) throw new Error("Duplicate S-20 output identities.");
  if (cards.length !== input.facts.length || input.facts.some((fact) => !cards.some((card) => card.oracleId === fact.oracleId))) throw new Error("S-20 output must cover the complete input identity set; missing profiles are not filled.");
  for (const card of cards) validateAbilityBatch(input, { schemaVersion: "S20AbilityBatch@1", cards: [card] }, [card.oracleId]);
  return s20AbilityOutputSchema.parse({ schemaVersion: "S20AbilityOutput@1", cards: input.facts.map((fact) => cards.find((card) => card.oracleId === fact.oracleId)!) });
}
