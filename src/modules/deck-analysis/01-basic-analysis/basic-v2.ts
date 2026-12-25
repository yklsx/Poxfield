import { PROTECTION_ATTACHMENT_PROJECTION_POLICY } from "./roles/modes/protection-modes";
import { z } from "zod";
import { buildRoleEvidence } from "./roles/role-evidence";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  deckValidationResultSchema,
  resolvedDeckSnapshotSchema,
  type CardFactProfile,
  type CommanderPolicy,
  type DeckValidationResult,
  type ResolvedDeckDraft,
  type ResolvedDeckSnapshot,
} from "@/lib/workflow/contracts";
import { extractCardFactsV2 } from "@/modules/data-foundation/card-facts-v2";
import {
  constructionEvidenceV3Schema,
  validateCommanderDeckWithEvidenceV2,
  type CommanderValidationV2Options,
} from "./construction-v2";
import { analyzeManaV2, manaAnalysisV2Schema } from "./mana-v2";
import { basicCardScoresSchema, validateBasicCardScores } from "./card-scores";
import { type BasicAnalysisHandoff, type IntrinsicCapabilitySet } from "./contracts";
import {
  basicAnalysisHandoffV7Schema,
  type BasicAnalysisHandoffV7,
  basicAnalysisHandoffV9Schema,
  type BasicAnalysisHandoffV9,
} from "./basic/basic-handoff-contracts";
import { type BasicExtractedStageV2, extractBasicStageV2 } from "./basic/stage-extraction";

export { computeMoxfieldCardTypeBreakdown } from "./roles/role-taxonomy-v3";
export {
  basicAnalysisHandoffV7Schema,
  basicAnalysisHandoffV9Schema,
  basicCapabilityFeaturesV2Schema,
  basicCapabilityFeaturesV4Schema,
  basicRoleEntryV2Schema,
  roleSubRole,
  roleTotalsV2Schema,
  searchPoolBindingSchema,
  type BasicAnalysisHandoffV7,
  type BasicAnalysisHandoffV9,
  type BoundSearchPoolInput,
  type RoleAwareBasicHandoff,
  type SearchPoolBinding,
} from "./basic/basic-handoff-contracts";
export { extractBasicStageV2, type BasicExtractedStageV2 } from "./basic/stage-extraction";
export {
  extractBasicStageFromForgeIR,
  type NativeForgeBasicStageInput,
} from "./basic/forge-stage-extraction";

export function assembleBasicAnalysisHandoffV9(
  input: Parameters<typeof assembleBasicAnalysisHandoffV2>[0],
): BasicAnalysisHandoffV9 {
  if (
    input.basicStage.protectionAttachmentReferences !== undefined &&
    input.basicStage.protectionAttachmentReferences !==
      PROTECTION_ATTACHMENT_PROJECTION_POLICY.version
  ) {
    throw new Error("Equipment protection projection version mismatch");
  }
  const base = assembleBasicFields(input);
  const roleEffectiveness = buildRoleEvidence(
    base,
    input.basicStage.protectionAttachmentReferences !== undefined
      ? {
          topLibraryAccess: true,
          stackInteractions: true,
          lifecycleRoles: true,
          conditionalRoleReferences: true,
          drawScalingReferences: true,
          drawTriggerFactors: true,
          tutorUseFacts: true,
          drawPaymentScopes: true,
          drawTriggerOpportunities: true,
          drawChoiceReferences: true,
          protectionAttachmentReferences: true,
        }
      : input.basicStage.drawChoiceReferences !== undefined
        ? {
            topLibraryAccess: true,
            stackInteractions: true,
            lifecycleRoles: true,
            conditionalRoleReferences: true,
            drawScalingReferences: true,
            drawTriggerFactors: true,
            tutorUseFacts: true,
            drawPaymentScopes: true,
            drawTriggerOpportunities: true,
            drawChoiceReferences: true,
          }
        : input.basicStage.drawTriggerOpportunities !== undefined
          ? {
              topLibraryAccess: true,
              stackInteractions: true,
              lifecycleRoles: true,
              conditionalRoleReferences: true,
              drawScalingReferences: true,
              drawTriggerFactors: true,
              tutorUseFacts: true,
              drawPaymentScopes: true,
              drawTriggerOpportunities: true,
            }
          : input.basicStage.drawPaymentScopes !== undefined
            ? {
                topLibraryAccess: true,
                stackInteractions: true,
                lifecycleRoles: true,
                conditionalRoleReferences: true,
                drawScalingReferences: true,
                drawTriggerFactors: true,
                tutorUseFacts: true,
                drawPaymentScopes: true,
              }
            : input.basicStage.tutorUseFacts !== undefined
              ? {
                  topLibraryAccess: true,
                  stackInteractions: true,
                  lifecycleRoles: true,
                  conditionalRoleReferences: true,
                  drawScalingReferences: true,
                  drawTriggerFactors: true,
                  tutorUseFacts: true,
                }
              : input.basicStage.drawTriggerFactors !== undefined
                ? {
                    topLibraryAccess: true,
                    stackInteractions: true,
                    lifecycleRoles: true,
                    conditionalRoleReferences: true,
                    drawScalingReferences: true,
                    drawTriggerFactors: true,
                  }
                : input.basicStage.drawScalingReferences !== undefined
                  ? {
                      topLibraryAccess: true,
                      stackInteractions: true,
                      lifecycleRoles: true,
                      conditionalRoleReferences: true,
                      drawScalingReferences: true,
                    }
                  : input.basicStage.conditionalInteractionModes !== undefined
                    ? {
                        topLibraryAccess: true,
                        stackInteractions: true,
                        lifecycleRoles: true,
                        conditionalRoleReferences: true,
                      }
                    : input.basicStage.lifecycleRoleModes !== undefined
                      ? { topLibraryAccess: true, stackInteractions: true, lifecycleRoles: true }
                      : input.basicStage.stackInteractionModes !== undefined
                        ? { topLibraryAccess: true, stackInteractions: true }
                        : input.basicStage.topLibraryAccessModes !== undefined
                          ? { topLibraryAccess: true }
                          : undefined,
  );
  if (
    !input.basicStage.resourceAccessModes ||
    hash(input.basicStage.resourceAccessModes) !== hash(roleEffectiveness.resourceAccessModes)
  ) {
    throw new Error("Basic access facts differ from the bound stage producer");
  }
  if (
    hash(input.basicStage.topLibraryAccessModes ?? null) !==
    hash(roleEffectiveness.topLibraryAccessModes ?? null)
  )
    throw new Error("Basic top-library facts differ from the bound stage producer");
  if (
    hash(input.basicStage.tutorUseFacts ?? null) !== hash(roleEffectiveness.tutorUseFacts ?? null)
  )
    throw new Error("Basic tutor facts differ from the selected producer");
  if (
    hash(input.basicStage.drawTriggerFactors ?? null) !==
    hash(roleEffectiveness.drawTriggerFactors ?? null)
  )
    throw new Error("Basic draw trigger factors differ from selected producer");
  if (
    hash(input.basicStage.drawScalingReferences ?? null) !==
    hash(roleEffectiveness.drawScalingReferences ?? null)
  )
    throw new Error("Basic draw scaling references differ from selected producer");
  if (
    input.basicStage.conditionalInteractionModes !== undefined &&
    hash(input.basicStage.conditionalInteractionModes) !== hash(roleEffectiveness.interactionModes)
  )
    throw new Error("Basic conditional interaction references differ from current source");
  if (
    hash(input.basicStage.lifecycleRoleModes ?? null) !==
    hash(roleEffectiveness.lifecycleRoleModes ?? null)
  )
    throw new Error("Basic lifecycle roles differ from the bound stage producer");
  if (
    hash(input.basicStage.stackInteractionModes ?? null) !==
    hash(roleEffectiveness.stackInteractionModes ?? null)
  )
    throw new Error("Basic stack interaction facts differ from the bound stage producer");
  return basicAnalysisHandoffV9Schema.parse({
    ...base,
    schemaVersion: "BasicAnalysisHandoff@9",
    roleEffectiveness,
  });
}

function assembleBasicFields(input: {
  snapshot: ResolvedDeckSnapshot;
  validation: DeckValidationResult;
  constructionEvidence?: z.infer<typeof constructionEvidenceV3Schema>;
  cardFacts: readonly CardFactProfile[];
  intrinsicCapabilities: IntrinsicCapabilitySet;
  basicStage: BasicExtractedStageV2;
  manaAnalysis: z.infer<typeof manaAnalysisV2Schema>;
  cardScores?: z.infer<typeof basicCardScoresSchema> | null;
  allowInvalidDeckForDiagnostics?: boolean;
}) {
  const snapshot = resolvedDeckSnapshotSchema.parse(input.snapshot);
  const validation = deckValidationResultSchema.parse(input.validation);
  const constructionEvidence = input.constructionEvidence
    ? constructionEvidenceV3Schema.parse(input.constructionEvidence)
    : undefined;

  if (!input.allowInvalidDeckForDiagnostics && !validation.validForAnalysis) {
    const errorCodes =
      validation.errors.map((e) => e.code).join(", ") || "unknown-validation-error";
    throw new Error(
      `B-02 construction gate failed: deck is not valid for analysis (${errorCodes}).`,
    );
  }

  const snapshotEntries = [...snapshot.commanders, ...snapshot.mainboard];
  const snapshotByZoneOracle = new Map<string, number>();
  const snapshotOracles = new Set<string>();
  let totalSnapshotCards = 0;
  let commanderCardCount = 0;
  for (const card of snapshotEntries) {
    const key = `${card.zone}:${card.oracleId}`;
    snapshotByZoneOracle.set(key, (snapshotByZoneOracle.get(key) ?? 0) + card.quantity);
    snapshotOracles.add(card.oracleId);
    totalSnapshotCards += card.quantity;
    if (card.zone === "command") commanderCardCount += card.quantity;
  }

  // 1. cardFacts must match snapshot's exact (zone, oracleId, quantity) multiset.
  const factByZoneOracle = new Map<string, number>();
  for (const fact of input.cardFacts) {
    const key = `${fact.zone}:${fact.oracleId}`;
    factByZoneOracle.set(key, (factByZoneOracle.get(key) ?? 0) + fact.quantity);
  }
  if (factByZoneOracle.size !== snapshotByZoneOracle.size) {
    throw new Error(
      `B-02 alignment error: cardFacts entries (${factByZoneOracle.size}) do not match snapshot entries (${snapshotByZoneOracle.size}).`,
    );
  }
  for (const [key, qty] of snapshotByZoneOracle) {
    if (factByZoneOracle.get(key) !== qty) {
      throw new Error(
        `B-02 alignment error: cardFacts quantity mismatch for ${key} (expected ${qty}, got ${factByZoneOracle.get(key) ?? 0}).`,
      );
    }
  }

  // 2. intrinsicCapabilities must cover every unique oracleId in the snapshot.
  const capOracles = new Set(input.intrinsicCapabilities.cards.map((c) => c.oracleId));
  for (const oracleId of snapshotOracles) {
    if (!capOracles.has(oracleId)) {
      throw new Error(
        `B-02 alignment error: intrinsicCapabilities is missing snapshot oracleId ${oracleId}.`,
      );
    }
  }

  // 3. manaAnalysis, capabilityFeatures.roles, and staticSearchPools must not reference foreign oracleIds.
  for (const mc of input.manaAnalysis.cards) {
    if (!snapshotOracles.has(mc.oracleId)) {
      throw new Error(
        `B-02 alignment error: manaAnalysis references foreign oracleId ${mc.oracleId}.`,
      );
    }
  }
  for (const role of input.basicStage.capabilityFeatures.roles) {
    if (!snapshotOracles.has(role.oracleId)) {
      throw new Error(
        `B-02 alignment error: capabilityFeatures.roles references foreign oracleId ${role.oracleId}.`,
      );
    }
  }
  for (const fineRole of input.basicStage.capabilityFeatures.fineRoles ?? []) {
    if (!snapshotOracles.has(fineRole.oracleId)) {
      throw new Error(
        `B-02 alignment error: capabilityFeatures.fineRoles references foreign oracleId ${fineRole.oracleId}.`,
      );
    }
  }
  for (const pool of input.basicStage.staticSearchPools) {
    if (!snapshotOracles.has(pool.oracleId)) {
      throw new Error(
        `B-02 alignment error: staticSearchPools references foreign oracleId ${pool.oracleId}.`,
      );
    }
  }

  // 4. Optional constructionEvidence must align with validation and snapshot.
  if (constructionEvidence) {
    if (constructionEvidence.structuralPolicyVersion !== validation.policyVersion) {
      throw new Error(
        "B-02 alignment error: constructionEvidence.structuralPolicyVersion differs from validation.policyVersion.",
      );
    }
    if (
      constructionEvidence.cardDataVersion &&
      constructionEvidence.cardDataVersion !== snapshot.cardDataVersion
    ) {
      throw new Error(
        "B-02 alignment error: constructionEvidence.cardDataVersion differs from snapshot.cardDataVersion.",
      );
    }
    if (
      constructionEvidence.commanderCount !== commanderCardCount ||
      constructionEvidence.deckSize !== totalSnapshotCards
    ) {
      throw new Error(
        "B-02 alignment error: constructionEvidence card counts differ from snapshot.",
      );
    }
  }

  // 5. Optional internal BasicCardScores@1 strict validation.
  const validatedScores = input.cardScores
    ? validateBasicCardScores(snapshot, input.cardScores)
    : undefined;

  return {
    schemaVersion: "BasicAnalysisHandoff@8",
    visibility: "internal",
    snapshot,
    validation,
    ...(constructionEvidence ? { constructionEvidence } : {}),
    cardFacts: [...input.cardFacts],
    staticCharacteristics: input.basicStage.staticCharacteristics,
    intrinsicCapabilities: input.intrinsicCapabilities,
    capabilityFeatures: input.basicStage.capabilityFeatures,
    manaAnalysis: input.manaAnalysis,
    staticSearchPools: input.basicStage.staticSearchPools,
    ...(validatedScores ? { cardScores: validatedScores } : {}),
  };
}

/**
 * Derive `BasicCapabilityFeatures@2`, `StaticCardCharacteristics@2`, `ManaAnalysisV2@1`,
 * and `BasicAnalysisHandoff@7` using generic AST capability projection and unified selector matching.
 */
export function assembleBasicAnalysisHandoffV2(
  input: Parameters<typeof assembleBasicFields>[0],
): BasicAnalysisHandoffV7 {
  return basicAnalysisHandoffV7Schema.parse(assembleBasicFields(input));
}
export function buildBasicAnalysisV2(input: {
  draft: ResolvedDeckDraft;
  snapshot: ResolvedDeckSnapshot;
  commanderPolicy: CommanderPolicy;
  evaluatedAt: string;
  extractorVersion: string;
  intrinsicCapabilities: IntrinsicCapabilitySet;
  semanticDependenciesBySource: Record<string, unknown>;
  companions?: CommanderValidationV2Options["companions"];
  allowedDevelopmentExceptions?: CommanderValidationV2Options["allowedDevelopmentExceptions"];
  allowInvalidDeckForDiagnostics?: boolean;
  manaModel?: "land-only" | "producer-aware";
  manaPolicyVersion?: string;
  cardScores?: BasicAnalysisHandoff["snapshot"] extends never
    ? never
    : z.infer<typeof basicCardScoresSchema> | null;
}): BasicAnalysisHandoffV7 {
  const { validation, constructionEvidence } = validateCommanderDeckWithEvidenceV2(
    input.draft,
    input.commanderPolicy,
    input.evaluatedAt,
    {
      companions: input.companions,
      cardDataVersion: input.snapshot.cardDataVersion,
      allowedDevelopmentExceptions: input.allowedDevelopmentExceptions,
    },
  );
  const cardFacts = extractCardFactsV2(input.snapshot, input.extractorVersion);
  const stage = extractBasicStageV2({
    snapshot: input.snapshot,
    cardFacts,
    intrinsicCapabilities: input.intrinsicCapabilities,
    semanticDependenciesBySource: input.semanticDependenciesBySource,
  });

  const manaAnalysis = analyzeManaV2(input.snapshot, {
    policyVersion: input.manaPolicyVersion ?? "mana-v2@2.1.0",
    model: input.manaModel ?? "producer-aware",
    producers: stage.producerInputs,
    costReductions: stage.costReductionInputs,
    battlefieldColorFixers: stage.battlefieldColorFixers,
    untappers: stage.entryUntappers,
    earlyDrawEngines: stage.earlyDrawInputs,
    effectiveSubtypesByOracle: stage.effectiveSubtypesByOracle,
  });

  return assembleBasicAnalysisHandoffV2({
    snapshot: input.snapshot,
    validation,
    constructionEvidence,
    cardFacts,
    intrinsicCapabilities: input.intrinsicCapabilities,
    basicStage: stage,
    manaAnalysis,
    cardScores: input.cardScores,
    allowInvalidDeckForDiagnostics: input.allowInvalidDeckForDiagnostics,
  });
}
