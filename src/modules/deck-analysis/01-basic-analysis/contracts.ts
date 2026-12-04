import { linkedChoiceProfileSchema } from "@/modules/data-foundation/semantics/rule-declarations-linked-choice";
import { drawProfileSchema } from "@/modules/data-foundation/semantics/rule-declarations-draw";
import { extendedProfileSchema } from "@/modules/data-foundation/semantics/rule-declarations-extended";
import { variableCostProfileSchema } from "@/modules/data-foundation/semantics/rule-declarations-variable-cost";
import { effectDeclarationProfileSchema } from "@/modules/data-foundation/semantics/rule-declarations-effects";
import { eventDeclarationProfileSchema } from "@/modules/data-foundation/semantics/rule-declarations-events";
import { z } from "zod";
import { characteristicProofSchema, staticCharacteristicsSchema } from "./static-characteristics";
import { basicCapabilityFeaturesSchema } from "./capability-features";
import { basicCardScoresSchema, validateBasicCardScores } from "./card-scores";
import {
  cardFactProfileSchema,
  commanderBracketPolicySnapshotSchema,
  deckValidationResultSchema,
  evidenceRefSchema,
  resolvedDeckSnapshotSchema,
  commanderPolicySchema,
} from "@/lib/workflow/contracts";
import { manaAnalysisSchema } from "@/lib/workflow/nodes/d12-mana-analysis";
import { oracleTagClassificationResultSchema } from "@/lib/workflow/nodes/d11-rule-classification";
import { ruleAlignedProfileV2Schema } from "@/lib/analysis-v2/intrinsic-semantics/rules-grammar-v2";
import { ruleDeclarationProfileSchema } from "@/lib/analysis-v2/intrinsic-semantics/rules-declarations";
import { ruleDeclarationProfileV2Schema } from "@/lib/analysis-v2/intrinsic-semantics/rules-declarations-v2";
import { ruleDeclarationProfileV3Schema } from "@/lib/analysis-v2/intrinsic-semantics/rules-declarations-v3";
import { ruleDeclarationCdaProfileSchema } from "@/modules/data-foundation/semantics/rule-declarations-cda";

const text = z.string().min(1);
const count = z.number().int().nonnegative();
const zone = z.enum(["command", "main"]);
export const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const fileSelection = z.strictObject({ path: text, sha256 });
export const caseSelectionSchema = z.strictObject({
  schemaVersion: z.literal("BasicAnalysisCaseSelection@1"),
  caseId: z.literal("enduring-enchantments-cmm"),
  corpus: fileSelection,
  expectedSnapshotHash: sha256,
  cardDatabase: fileSelection,
  semanticManifest: fileSelection,
  bracketPolicy: fileSelection,
});
export const generalCaseSelectionSchema = z.strictObject({
  schemaVersion: z.literal("BasicAnalysisCaseSelection@2"),
  caseId: text, name: text, deck: fileSelection, sourceReference: text.optional(),
  expectedSnapshotHash: sha256, cardDatabase: fileSelection, semanticManifest: fileSelection,
  bracketPolicy: fileSelection, commanderPolicy: commanderPolicySchema,
  evaluatedAt: z.string().datetime({ offset: true }), snapshotCreatedAt: z.string().datetime({ offset: true }),
  expected: z.strictObject({
    commanders: count.min(1).max(2), mainboard: count, total: z.literal(100), uniqueOracles: count.min(1).max(100),
  }).refine(value => value.commanders + value.mainboard === value.total && value.uniqueOracles <= value.total),
  ownerDecision: fileSelection.optional(),
});
export const projectedCaseSelectionSchema = generalCaseSelectionSchema.extend({
  schemaVersion: z.literal("BasicAnalysisCaseSelection@3"), capabilityProjection: fileSelection,
});
export const scoredCaseSelectionSchema = projectedCaseSelectionSchema.extend({
  schemaVersion: z.literal("BasicAnalysisCaseSelection@4"), cardScoreSelection: fileSelection, cardScorePolicy: fileSelection,
});
export const developmentOwnerDecisionSchema = z.object({
  schemaVersion: z.literal("DevelopmentCaseOwnerDecision@1"),
  caseId: text, source: fileSelection, intakeSnapshotHash: sha256,
  cardDatabase: fileSelection.extend({ version: text }).passthrough(),
  authorizer: z.literal("project-owner"), ownerStatement: text,
  decision: z.literal("retain-card-with-explicit-development-exception"),
  exception: z.strictObject({
    nodeId: z.literal("I-03"), oracleId: text, name: text, zone, quantity: count.positive(),
    reason: z.literal("unreleased-card"), observedCommanderLegality: z.literal("not_legal"),
    releasedAt: z.iso.date(), sourceEvidence: text, consumptionMode: z.literal("development-fixture-only"),
  }),
}).passthrough();
export const analysisCaseContextSchema = z.strictObject({
  caseId: text, source: fileSelection, expectedSnapshotHash: sha256,
  cardDatabase: fileSelection.extend({ version: text }),
  ownerDecision: z.strictObject({ file: fileSelection, decision: developmentOwnerDecisionSchema }).nullable(),
});
export const semanticSelectionSchema = fileSelection.extend({
  snapshotId: sha256,
  receiptHash: sha256,
});
export const bracketSelectionSchema = fileSelection.extend({
  snapshot: commanderBracketPolicySnapshotSchema,
});

export const constructionEvidenceSchema = z.strictObject({
  schemaVersion: z.literal("ConstructionEvidence@1"),
  cardDataVersion: text,
  structuralPolicyVersion: text,
  commanderLegalities: z.array(z.strictObject({
    oracleId: text, name: text, zone, quantity: count.positive(),
    status: z.literal("legal"), locator: z.literal("legalities.commander"),
  })).min(1),
});
export const constructionEvidenceV2Schema = constructionEvidenceSchema.extend({
  schemaVersion: z.literal("ConstructionEvidence@2"),
  caseId: text, snapshotHash: sha256,
  commanderLegalities: z.array(z.strictObject({
    oracleId: text, name: text, zone, quantity: count.positive(),
    status: z.enum(["legal", "not_legal"]), locator: z.literal("legalities.commander"),
    disposition: z.enum(["legal", "owner-authorized-development-exception"]),
  })).min(1),
  developmentExceptions: z.array(z.strictObject({
    oracleId: text, decision: fileSelection, reason: z.literal("unreleased-card"), releasedAt: z.iso.date(),
  })),
}).refine(evidence => {
  const exceptions = new Set(evidence.developmentExceptions.map(exception => exception.oracleId));
  const authorized = evidence.commanderLegalities.filter(card => card.disposition === "owner-authorized-development-exception");
  return exceptions.size === evidence.developmentExceptions.length && authorized.length === exceptions.size &&
    evidence.commanderLegalities.every(card => card.status === "legal"
      ? card.disposition === "legal" : card.disposition === "owner-authorized-development-exception" && exceptions.has(card.oracleId));
}, "Construction exception dispositions differ from the recorded legality.");

const colors = z.strictObject({ W: count, U: count, B: count, R: count, G: count, C: count });
export const manaFoundationSchema = z.strictObject({
  schemaVersion: z.literal("ManaFoundation@1"),
  quantities: z.strictObject({
    commanders: count, mainboard: count, total: count, uniqueOracles: count, lands: count, nonlands: count,
  }),
  actualColors: colors,
  colorIdentities: colors,
  commanderColorIdentity: z.array(z.enum(["W", "U", "B", "R", "G"])),
  nonlandCurve: z.array(z.strictObject({ manaValue: z.number().nonnegative(), quantity: count.positive() })),
  castability: z.array(manaAnalysisSchema.shape.cards.element.extend({ oracleId: text, zone }).strict()),
});

const definition = z.strictObject({ definitionId: text, key: text, pointer: text });
const capabilityProfile = z.discriminatedUnion("schemaVersion", [
  ruleAlignedProfileV2Schema, ruleDeclarationProfileSchema, ruleDeclarationProfileV2Schema, ruleDeclarationProfileV3Schema, ruleDeclarationCdaProfileSchema, eventDeclarationProfileSchema, effectDeclarationProfileSchema, variableCostProfileSchema, extendedProfileSchema, drawProfileSchema, linkedChoiceProfileSchema,
]);
export const capabilitySetSchema = z.strictObject({
  schemaVersion: z.literal("IntrinsicCapabilitySet@1"),
  label: z.literal("Agent Fixture"),
  executionKind: z.literal("codex-agent-fixture"),
  semanticSnapshotId: sha256,
  receiptHash: sha256,
  executionProof: z.literal(false),
  productionPublished: z.literal(false),
  consumer: z.strictObject({ id: z.literal("basic-analysis"), version: z.enum(["1", "2"]) }),
  cards: z.array(z.strictObject({
    oracleId: text, sourceId: text, factsHash: sha256, semanticKey: sha256, profileHash: sha256,
    profile: capabilityProfile, profileSchemaVersion: text, grammarVersion: text,
    producerVersion: text, auditVersion: text, abilities: z.array(definition), ruleProcedures: z.array(definition),
  })).min(1),
});

const instructionEvidence = z.strictObject({
  definitionId: text, abilityPointer: text, instructionPointer: text, queryPointers: z.array(text),
});
const operationSummary = z.strictObject({
  oracleId: text, zone, quantity: count.positive(), operation: text, instructions: z.array(instructionEvidence).min(1),
});
const targetPool = z.strictObject({
  oracleId: text, zone, instruction: instructionEvidence, selectorPointer: text,
  qualifier: text.nullable(),
  status: z.enum(["exact", "typed-upper-bound", "depends-on-target", "unsupported"]),
  count: count.nullable(),
  candidates: z.array(z.strictObject({
    oracleId: text, quantity: count.positive(), evidenceLocator: z.literal("face[0].typeLine"),
  })).nullable(),
});
const staticBracket = z.strictObject({
  policySnapshotId: text, policyVersion: text, rulePolicyVersion: text,
  minimumBracket: z.number().int().min(1).max(5),
  scope: z.literal("static-card-hits"),
  hits: z.array(z.strictObject({
    kind: z.enum(["game-changer", "extra-turns", "mass-land-denial"]),
    oracleId: text, quantity: count.positive(), evidence: z.array(evidenceRefSchema).length(2),
  })),
});
export const basicAnalysisHandoffSchema = z.strictObject({
  schemaVersion: z.literal("BasicAnalysisHandoff@1"),
  snapshot: resolvedDeckSnapshotSchema,
  validation: deckValidationResultSchema,
  constructionEvidence: constructionEvidenceSchema,
  cardFacts: z.array(cardFactProfileSchema).min(1),
  oracleTagClassifications: oracleTagClassificationResultSchema,
  manaAnalysis: manaAnalysisSchema,
  manaFoundation: manaFoundationSchema,
  semanticSelection: semanticSelectionSchema,
  capabilitySetHash: sha256,
  intrinsicCapabilities: capabilitySetSchema,
  operations: z.array(operationSummary),
  staticSearchPools: z.array(targetPool),
  staticBracket,
});
export type BasicAnalysisHandoff = z.infer<typeof basicAnalysisHandoffSchema>;
export type IntrinsicCapabilitySet = z.infer<typeof capabilitySetSchema>;

const conditionCandidate = z.strictObject({
  oracleId: text, name: text, zone, quantity: count.positive(),
  evidenceLocator: z.enum(["face[0].typeLine", "face[0].manaCost"]),
});
const conditionSource = z.strictObject({
  oracleId: text, name: text, zone, definitionId: text, conditionPointer: text, statement: text,
  selectorZone: z.enum(["hand", "battlefield"]).nullable(),
  queryPointer: text.nullable(), quantityPointers: z.array(text), qualifier: text.nullable(),
});
const staticConditionPoolSchema = z.discriminatedUnion("status", [
  conditionSource.extend({
    status: z.enum(["matched", "typed-upper-bound"]), count, candidates: z.array(conditionCandidate),
  }),
  conditionSource.extend({ status: z.literal("not-card-matchable"), count: z.null(), candidates: z.null() }),
]);
export type StaticConditionPool = z.infer<typeof staticConditionPoolSchema>;
export const basicAnalysisHandoffV2Schema = basicAnalysisHandoffSchema.extend({
  schemaVersion: z.literal("BasicAnalysisHandoff@2"),
  staticConditionPools: z.array(staticConditionPoolSchema),
});
export const basicAnalysisHandoffV3Schema = basicAnalysisHandoffV2Schema.extend({
  schemaVersion: z.literal("BasicAnalysisHandoff@3"),
  constructionEvidence: constructionEvidenceV2Schema,
}).refine(handoff => {
  const evidence = handoff.constructionEvidence;
  const rows = new Map(evidence.commanderLegalities.map(card => [`${card.zone}/${card.oracleId}`, card]));
  const cards = [...handoff.snapshot.commanders, ...handoff.snapshot.mainboard];
  return evidence.snapshotHash === handoff.snapshot.contentHash && rows.size === evidence.commanderLegalities.length &&
    rows.size === cards.length && cards.every(card => {
      const row = rows.get(`${card.zone}/${card.oracleId}`);
      return row?.name === card.name && row.quantity === card.quantity && row.status === card.legalities.commander;
    });
}, "Construction evidence differs from the bound deck.");
const projectedTargetPool = targetPool.extend({ candidates: z.array(targetPool.shape.candidates.unwrap().element.extend({
  characteristicEvidence: z.array(characteristicProofSchema),
})).nullable() });
const projectedConditionPool = z.discriminatedUnion("status", [staticConditionPoolSchema.options[0].extend({
  candidates: z.array(conditionCandidate.extend({ characteristicEvidence: z.array(characteristicProofSchema) })),
}), staticConditionPoolSchema.options[1]]);
const projectedHandoffFields = basicAnalysisHandoffV2Schema.extend({
  constructionEvidence: constructionEvidenceV2Schema,
  staticCharacteristics: staticCharacteristicsSchema,
  staticSearchPools: z.array(projectedTargetPool), staticConditionPools: z.array(projectedConditionPool),
});
function bindsConstruction(handoff: Omit<z.infer<typeof projectedHandoffFields>, "schemaVersion">) {
  const evidence = handoff.constructionEvidence;
  const rows = new Map(evidence.commanderLegalities.map(card => [`${card.zone}/${card.oracleId}`, card]));
  const cards = [...handoff.snapshot.commanders, ...handoff.snapshot.mainboard];
  return evidence.snapshotHash === handoff.snapshot.contentHash && rows.size === evidence.commanderLegalities.length &&
    rows.size === cards.length && cards.every(card => {
      const row = rows.get(`${card.zone}/${card.oracleId}`);
      return row?.name === card.name && row.quantity === card.quantity && row.status === card.legalities.commander;
    });
}
export const basicAnalysisHandoffV4Schema = projectedHandoffFields.extend({
  schemaVersion: z.literal("BasicAnalysisHandoff@4"),
}).refine(bindsConstruction, "Construction evidence differs from the bound deck.");
export const basicAnalysisHandoffV5Schema = projectedHandoffFields.extend({
  schemaVersion: z.literal("BasicAnalysisHandoff@5"), capabilityFeatures: basicCapabilityFeaturesSchema,
}).refine(bindsConstruction, "Construction evidence differs from the bound deck.")
  .refine((handoff) => handoff.capabilityFeatures.selection.snapshotHash === handoff.snapshot.contentHash &&
    handoff.capabilityFeatures.selection.semanticSelection.snapshotId === handoff.semanticSelection.snapshotId &&
    handoff.capabilityFeatures.selection.semanticSelection.receiptHash === handoff.semanticSelection.receiptHash,
  "Capability features differ from the bound deck or semantic selection.");
export const basicAnalysisHandoffV6Schema = projectedHandoffFields.extend({
  schemaVersion: z.literal("BasicAnalysisHandoff@6"), capabilityFeatures: basicCapabilityFeaturesSchema, cardScores: basicCardScoresSchema,
}).superRefine((handoff, context) => {
  const { cardScores, ...base } = handoff;
  // Validate the unchanged fields with their existing rules; this is not an artifact downgrade or a replay input.
  const checked = basicAnalysisHandoffV5Schema.safeParse({ ...base, schemaVersion: "BasicAnalysisHandoff@5" });
  if (!checked.success) for (const issue of checked.error.issues) context.addIssue({ code: "custom", path: issue.path, message: issue.message });
  try { validateBasicCardScores(handoff.snapshot, cardScores); }
  catch (error) { context.addIssue({ code: "custom", path: ["cardScores"], message: error instanceof Error ? error.message : String(error) }); }
});
export const basicAnalysisHandoffInputSchema = z.discriminatedUnion("schemaVersion", [
  basicAnalysisHandoffV2Schema, basicAnalysisHandoffV3Schema, basicAnalysisHandoffV4Schema,
]);
