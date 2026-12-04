import { z } from "zod";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import { analysisCardFactSchema } from "./ability-contracts";
import { deckContextOutputSchema, validateDeckContextInput, validateDeckContextOutput } from "./deck-context";
import { intrinsicMechanismOutputSchema, validateIntrinsicMechanismInput, validateIntrinsicMechanismOutput } from "./intrinsic-mechanism-analysis";
import { knownComboOutputSchema, validateKnownComboInput, validateKnownComboOutput } from "./known-combo-analysis";
import { onlineContextClaimSchema } from "./final-ledger";

const sha = z.string().regex(/^[a-f0-9]{64}$/);
const sourceSchema = z.object({ input: z.unknown(), output: z.unknown(), outputHash: sha }).strict();
export const onlineAnalysisSourcesSchema = z.object({ schemaVersion: z.literal("OnlineAnalysisSources@1"), context: sourceSchema, mechanism: sourceSchema, combo: sourceSchema }).strict();
export type AnalysisEvidenceReference = { oracleId: string; locators: string[]; abilityIds: string[]; ruleNumbers: string[] };
type Fact = z.infer<typeof analysisCardFactSchema>;
export function resolveAnalysisEvidence(facts: Fact[], refs: AnalysisEvidenceReference[]) {
  const values = new Map<string, { evidenceId: string; subjectId: string; sourceHash: string; locator: string; value: string | null; valueHash: string }>();
  for (const ref of refs) for (const locator of ref.locators) {
    const fact = facts.find((fact) => fact.oracleId === ref.oracleId), matched = /^face\[(\d+)\]\.(typeLine|manaCost|power|toughness|loyalty|oracleText#line:(\d+))$/.exec(locator);
    const face = fact?.faces.find((face) => face.faceIndex === Number(matched?.[1]));
    if (!fact || !matched || !face) throw new Error("Analysis audit raw-fact identity/locator is missing.");
    const value = matched[3] ? face.abilityLines.find((line) => line.lineIndex === Number(matched[3]) - 1)?.text : face[matched[2] as "typeLine" | "manaCost" | "power" | "toughness" | "loyalty"];
    if (value === undefined) throw new Error("Analysis audit raw evidence value is missing.");
    const sourceHash = hash(fact), valueHash = hash(value), evidenceId = `analysis-evidence:${hash({ oracleId: ref.oracleId, sourceHash, locator, valueHash })}`;
    values.set(evidenceId, { evidenceId, subjectId: ref.oracleId, sourceHash, locator, value, valueHash });
  }
  return [...values.values()].sort((a, b) => a.evidenceId.localeCompare(b.evidenceId));
}

/** Mechanical, complete current-run source inventory. No new card interpretation,
 * filtering by verdict, model call, or conversion of a candidate into accepted data. */
export function collectAnalysisCandidatePool(raw: unknown) {
  const sources = onlineAnalysisSourcesSchema.parse(raw), contextInput = validateDeckContextInput(sources.context.input), contextOutput = deckContextOutputSchema.parse(sources.context.output);
  validateDeckContextOutput(contextInput, contextOutput);
  const mechanism = validateIntrinsicMechanismInput(sources.mechanism.input), mechanismOutput = intrinsicMechanismOutputSchema.parse(sources.mechanism.output);
  validateIntrinsicMechanismOutput(mechanism.input, mechanismOutput);
  const combo = validateKnownComboInput(sources.combo.input), comboOutput = knownComboOutputSchema.parse(sources.combo.output);
  validateKnownComboOutput(combo.input, comboOutput);
  for (const [output, reference] of [[contextOutput, sources.context], [mechanismOutput, sources.mechanism], [comboOutput, sources.combo]] as const) if (hash(output) !== reference.outputHash) throw new Error("Analysis candidate source output hash mismatch.");
  if (mechanism.input.sourceInputHash !== hash(contextInput) || contextInput.binding.snapshotHash !== combo.input.deck.snapshotHash || contextInput.binding.cardDataVersion !== combo.input.cardDataVersion || hash(contextInput.facts) !== hash(combo.input.facts) || hash(contextInput.rules) !== hash(combo.input.rules)) throw new Error("Analysis candidates do not share exact snapshot, facts, intrinsic data and fixed rule scope.");
  if (combo.input.componentSemantics && (combo.input.componentSemantics.binding.auditedSemanticManifestSha256 !== contextInput.binding.auditedSemanticManifestSha256 || combo.input.componentSemantics.binding.cards.some((card) => !contextInput.binding.cards.some((own) => own.oracleId === card.oracleId && own.semanticKey === card.semanticKey && own.profileHash === card.profileHash && own.proofHash === card.proofHash)))) throw new Error("Combo component semantics differ from the explicit current-run data selection.");
  const claims: z.infer<typeof onlineContextClaimSchema>[] = [], origins: Array<{ claimId: string; nodeId: "S-20" | "S-22" | "S-23"; nodeVersion: string; outputHash: string; pointer: string; statementHash: string; abilityIds: string[]; ruleNumbers: string[] }> = [];
  const evidence = new Map<string, ReturnType<typeof resolveAnalysisEvidence>[number]>();
  const append = (nodeId: "S-20" | "S-22" | "S-23", nodeVersion: string, outputHash: string, pointer: string, statement: unknown, kind: "context" | "mechanism" | "combo", verdict: "supported" | "rejected" | "unresolved", subjects: string[], refs: AnalysisEvidenceReference[], suppliedId?: string) => {
    const statementHash = hash(statement), claimId = suppliedId ?? `candidate-claim:${hash({ nodeId, nodeVersion, outputHash, pointer, statementHash })}`, values = resolveAnalysisEvidence(contextInput.facts, refs), subjectIds = [...new Set(subjects)].sort();
    if (subjectIds.some((id) => !values.some((value) => value.subjectId === id)) || values.some((value) => !subjectIds.includes(value.subjectId))) throw new Error("Candidate audit evidence does not cover exact participants.");
    values.forEach((value) => evidence.set(value.evidenceId, value));
    const ruleNumbers = [...new Set(refs.flatMap((ref) => ref.ruleNumbers))].sort();
    if (ruleNumbers.some((number) => !contextInput.rules.evidence.some((rule) => rule.ruleNumber === number))) throw new Error("Candidate audit fixed rule is absent.");
    claims.push(onlineContextClaimSchema.parse({ claimId, kind, producerVerdict: verdict, statement, statementHash, dependencyIds: [], subjectIds, evidenceIds: values.map((value) => value.evidenceId) }));
    origins.push({ claimId, nodeId, nodeVersion, outputHash, pointer, statementHash, abilityIds: [...new Set(refs.flatMap((ref) => ref.abilityIds))].sort(), ruleNumbers });
  };
  contextOutput.claims.forEach((claim, index) => append("S-20", "7.0.0", sources.context.outputHash, `/claims/${index}/statement`, claim.statement, "context", "supported", claim.statement.evidence.map((ref) => ref.oracleId), claim.statement.evidence, claim.claimId));
  mechanismOutput.evaluations.forEach((item, index) => {
    const refs = [...item.evidence, ...item.links.flatMap((link) => link.evidence), ...item.stages.flatMap((stage) => stage.evidence)];
    append("S-22", "5.2.0", sources.mechanism.outputHash, `/evaluations/${index}`, item, "mechanism", item.verdict, item.participantRoles.map((role) => role.oracleId), refs.map((ref) => ({ ...ref, ruleNumbers: [...ref.ruleNumbers, ...item.ruleNumbers] })));
  });
  comboOutput.evaluations.forEach((item, index) => {
    const refs = [...item.evidence, ...item.startingRequirements.flatMap((requirement) => requirement.evidence), ...item.steps.flatMap((step) => step.evidence)];
    append("S-23", "2.0.0", sources.combo.outputHash, `/evaluations/${index}`, item, "combo", item.verdict, item.componentStates.map((state) => state.oracleId), refs.map((ref) => ({ ...ref, ruleNumbers: [...ref.ruleNumbers, ...item.ruleNumbers] })));
  });
  if (new Set(claims.map((claim) => claim.claimId)).size !== claims.length) throw new Error("Duplicate current-run candidate claim identities.");
  const sourceInventories = ([{ nodeId: "S-20", nodeVersion: "7.0.0", source: sources.context }, { nodeId: "S-22", nodeVersion: "5.2.0", source: sources.mechanism }, { nodeId: "S-23", nodeVersion: "2.0.0", source: sources.combo }] as const).map(({ nodeId, nodeVersion, source }) => ({ nodeId, nodeVersion, inputHash: hash(source.input), outputHash: source.outputHash, claimIds: origins.filter((origin) => origin.nodeId === nodeId).map((origin) => origin.claimId).sort() }));
  const payload = { schemaVersion: "AnalysisCandidatePool@1" as const, snapshotHash: contextInput.binding.snapshotHash, cardDataVersion: contextInput.binding.cardDataVersion,
    sourceHashes: [...new Set([...sourceInventories.flatMap((item) => [item.inputHash, item.outputHash]), ...contextInput.facts.map(hash), hash(contextInput.rules)])].sort(),
    claims: claims.sort((a, b) => a.claimId.localeCompare(b.claimId)), origins: origins.sort((a, b) => a.claimId.localeCompare(b.claimId)), sourceInventories,
    evidence: [...evidence.values()].sort((a, b) => a.evidenceId.localeCompare(b.evidenceId)), facts: structuredClone(contextInput.facts), rules: structuredClone(contextInput.rules),
    limitations: ["All statements remain unreviewed producer candidates, including negative and unresolved conclusions.", "This pool is complete for its exact current-run source DTOs; collection proves neither real-deck data acceptance nor a complete analysis run."],
  };
  return { ...payload, poolHash: hash(payload) };
}
export type AnalysisCandidatePool = ReturnType<typeof collectAnalysisCandidatePool>;
