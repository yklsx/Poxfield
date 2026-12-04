import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import { createDeckContextFixture } from "./deck-context-fixture";
import { createMechanismFixture } from "./mechanism-fixture";
import { buildIntrinsicMechanismCandidates } from "../intrinsic-mechanism-candidates";
import { assembleIntrinsicMechanismOutput, intrinsicMechanismEvaluationSchema } from "../intrinsic-mechanism-analysis";
import { assembleKnownComboOutput } from "../known-combo-analysis";
import { captureComboSourceProcedure } from "../combo-source-procedure";
import { freezeComboProcedureSnapshot, retrieveComboCandidatesV2 } from "../combo-retrieval-v2";
import type { z } from "zod";
import { resolvedDeckSnapshotSchema } from "@/lib/workflow/contracts";
import { assembleDeckContextOutput } from "../deck-context";
import { analysisCardFactSchema } from "../ability-contracts";

export function createDerivedSnapshot(rawFacts: unknown[]) {
  const facts = rawFacts.map((fact) => analysisCardFactSchema.parse(fact));
  const cards = facts.map((fact) => ({ ...fact.faces[0], oracleId: fact.oracleId, name: fact.name, quantity: fact.quantity, zone: fact.zone, manaValue: fact.manaValue, colorIdentity: fact.colorIdentity, producedMana: fact.producedMana, keywords: fact.keywords, layout: fact.layout,
    faceData: fact.faces.map(({ name, manaCost, typeLine, oracleText, colors, power, toughness, loyalty }) => ({ name, manaCost, typeLine, oracleText, colors, power, toughness, loyalty })), legalities: { commander: "legal" } }));
  const parsed = resolvedDeckSnapshotSchema.parse({ snapshotId: "derived-mutation", contentHash: "0".repeat(64), name: "Derived mutation only", commanders: cards.filter((card) => card.zone === "command"), mainboard: cards.filter((card) => card.zone === "main"), source: { kind: "manual" }, cardDataVersion: "test", policyVersion: "derived-mutation", dataVersions: { cardData: "test", commanderPolicy: "derived-mutation" }, createdAt: "2026-10-31T00:00:00.000Z" });
  const contentHash = hash({ name: parsed.name, commanders: parsed.commanders, mainboard: parsed.mainboard, source: parsed.source, dataVersions: parsed.dataVersions, policyVersion: parsed.policyVersion });
  return { ...parsed, contentHash, snapshotId: `snapshot:${contentHash}` };
}

/** Entirely derived-mutation, never a real-deck run, model response or semantic acceptance. */
export function createOnlineSourceFixture() {
  const context = createDeckContextFixture(), source = context.input;
  source.binding.snapshotHash = createDerivedSnapshot(source.facts).contentHash; source.bindingHash = hash(source.binding);
  context.output = assembleDeckContextOutput(source, [{ schemaVersion: "S20DeckContextBatch@1", cards: context.output.cards }]); context.outputHash = hash(context.output);
  const candidateInput = { schemaVersion: "S21IntrinsicMechanismInput@1", binding: source.binding, bindingHash: hash(source.binding), policy: createMechanismFixture().policy };
  const candidates = buildIntrinsicMechanismCandidates(candidateInput);
  const mechanismInput = { schemaVersion: "S22IntrinsicMechanismInput@1", source, sourceInputHash: hash(source), candidateInput, candidates, candidateOutputHash: hash(candidates) };
  const rows: z.infer<typeof intrinsicMechanismEvaluationSchema>[] = [...candidates.pairs, ...candidates.packages].map((candidate) => ({ candidateId: candidate.candidateId, verdict: "rejected", completeness: "theme-only", explanation: "Derived-mutation unsupported mechanism.",
    participantRoles: candidate.participantOracleIds.map((oracleId) => ({ oracleId, roles: ["support"], abilityIds: candidate.abilityIds.filter((id) => candidates.capabilities.some((capability) => capability.abilityId === id && capability.oracleId === oracleId)) })),
    links: candidate.links.map((link, index) => ({ linkKey: `l${index}`, verdict: "rejected", explanation: "Synthetic causal assertion.", conditions: [], evidence: link.evidence.map((item) => ({ oracleId: item.oracleId, abilityIds: [item.abilityId], locators: item.locators, ruleNumbers: [] })) })),
    stages: [], gaps: [{ kind: "condition", description: "Synthetic missing condition." }], prerequisites: [], repeatability: { kind: "conditional", restrictions: [] }, outlet: { kind: "none", abilityIds: [], description: "No synthetic outlet." }, evidence: candidate.participantOracleIds.map((oracleId) => ({ oracleId, abilityIds: [], locators: ["face[0].typeLine"], ruleNumbers: [] })), ruleNumbers: [],
  }));
  const mechanismOutput = assembleIntrinsicMechanismOutput(mechanismInput, Array.from({ length: Math.ceil(rows.length / 2) }, (_, index) => ({ schemaVersion: "S22IntrinsicMechanismBatch@1", evaluations: rows.slice(index * 2, index * 2 + 2) })));
  const deck = { schemaVersion: "D13DeckIdentityInput@1", snapshotHash: source.binding.snapshotHash, cards: source.facts.map((fact) => ({ oracleId: fact.oracleId, name: fact.name, quantity: fact.quantity, zone: fact.zone })) };
  const procedure = captureComboSourceProcedure({ id: "synthetic", description: "Derived-mutation procedure.", manaNeeded: "", easyPrerequisites: "", notablePrerequisites: "", notes: "", requires: [], produces: [], uses: source.facts.slice(0, 2).map((fact) => ({ card: { oracleId: fact.oracleId, name: fact.name }, quantity: fact.quantity, zoneLocations: ["B"], mustBeCommander: false, usedFace: 1 })) }, { apiVersion: "7.3.4", apiSchemaSha256: "c".repeat(64), responseSha256: "d".repeat(64), responsePointer: "/results/included/0" });
  const comboSource = freezeComboProcedureSnapshot({ sourceSnapshotVersion: "derived-mutation@1", sourceDeckSnapshotHash: deck.snapshotHash, capturedAt: "2026-10-31T00:00:00.000Z", apiSchemaSha256: "c".repeat(64), sourceQuery: { endpoint: "https://backend.commanderspellbook.com/find-my-combos", requestHash: "e".repeat(64), responseHash: "d".repeat(64) }, license: { kind: "synthetic-fixture", artifactPath: "derived-mutation", attribution: "Synthetic only", redistribution: "allowed" }, procedures: [procedure] });
  const combos = retrieveComboCandidatesV2(deck, comboSource);
  const comboInput = { schemaVersion: "S23KnownComboInput@1", deck, source: comboSource, candidates: combos, candidateOutputHash: hash(combos), cardDataVersion: "test", facts: source.facts, rules: source.rules, componentSemantics: { binding: source.binding, dependencies: source.intrinsicDependencies } };
  const comboOutput = assembleKnownComboOutput(comboInput, [{ schemaVersion: "S23KnownComboBatch@1", evaluations: combos.map((candidate) => ({ candidateId: candidate.candidateId, verdict: "rejected", explanation: "Derived mutation only.", componentStates: candidate.components.map((component) => ({ oracleId: component.oracleId, requiredQuantity: component.requiredQuantity, requiredZones: ["battlefield"], conditions: [] })), startingRequirements: [], steps: [], loop: { kind: "none", repeatStepKeys: [], resetRequirements: [], netResourceChanges: [], restrictions: [] }, outlet: { kind: "none", abilityIds: [], description: "No derived outlet." }, gaps: ["Synthetic gap."], evidence: candidate.components.map((component) => ({ oracleId: component.oracleId, abilityIds: [], locators: ["face[0].typeLine"], ruleNumbers: [] })), ruleNumbers: [] })) }]);
  return { schemaVersion: "OnlineAnalysisSources@1", context: { input: context.input, output: context.output, outputHash: context.outputHash },
    mechanism: { input: mechanismInput, output: mechanismOutput, outputHash: hash(mechanismOutput) }, combo: { input: comboInput, output: comboOutput, outputHash: hash(comboOutput) } };
}
