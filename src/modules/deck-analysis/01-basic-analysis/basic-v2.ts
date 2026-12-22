import { PROTECTION_ATTACHMENT_PROJECTION_POLICY } from "./roles/modes/protection-modes";
import { projectDrawTriggerFactorsV4 } from "./roles/role-evidence";
import { projectDrawTriggerFactorsV3 } from "./roles/role-evidence";
import { projectDrawTriggerFactorsV2 } from "./roles/role-evidence";
import { isNonrestrictingSearchQualifier } from "./roles/search-pool-interpretation";
import { projectTutorUseFacts } from "./roles/tutor-use-facts";
import { projectDrawTriggerFactors } from "./roles/role-evidence";
import { projectDrawScalingReferences } from "./roles/role-evidence";
import { z } from "zod";
import {
  buildRoleEvidence,
  projectHandDrawMode,
  projectAdditionalRoleFacts,
  projectTopLibraryRoleFacts,
  projectStackInteractionModes,
  projectLifecycleRoleModes,
  isDescriptiveSearchQualifier,
} from "./roles/role-evidence";
import { projectInteractionModes } from "./roles/modes/interaction-modes";
import { ROLE_EFFECTIVENESS_V4_POLICY } from "./roles/role-effectiveness-policy";
import {
  projectResourceAccessModes,
  projectTopLibraryAccessModes,
} from "./roles/modes/resource-access-modes";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { collectIntrinsicFacts } from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import {
  cardFactProfileSchema,
  deckValidationResultSchema,
  resolvedDeckSnapshotSchema,
  type CardFactProfile,
  type CommanderPolicy,
  type DeckValidationResult,
  type ResolvedDeckDraft,
  type ResolvedDeckSnapshot,
} from "@/lib/workflow/contracts";
import type { ManaColor } from "@/lib/tier0/mana";
import {
  matchesSelectorOnCard,
  type SelectorAst,
} from "@/modules/data-foundation/semantics/selector-evaluator";
import {
  projectCardCapabilitiesV2,
  capabilityProjectionV2Version,
} from "@/modules/data-foundation/semantics/capability-projection-v2";
import { extractCardFactsV2 } from "@/modules/data-foundation/card-facts-v2";
import {
  constructionEvidenceV3Schema,
  validateCommanderDeckWithEvidenceV2,
  type CommanderValidationV2Options,
} from "./construction-v2";
import {
  projectStaticCharacteristicsV2,
  staticCharacteristicsV2Schema,
} from "./static/static-characteristics-v2";
import {
  analyzeManaV2,
  manaAnalysisV2Schema,
  type ManaBattlefieldColorFixerInput,
  type ManaCostReductionInput,
  type ManaEarlyDrawInput,
  type ManaEntryUntapperHint,
  type ManaProducerInput,
} from "./mana-v2";
import { basicCardScoresSchema, validateBasicCardScores } from "./card-scores";
import type { BasicAnalysisHandoff, IntrinsicCapabilitySet } from "./contracts";
import {
  basicFineRoleEntryV3Schema,
  cardAttributeEntrySchema,
  computeMoxfieldCardTypeBreakdown,
  extractFineRolesV3,
  fineRoleTotalSchema,
  majorCategoryTotalSchema,
} from "./roles/role-taxonomy-v3";

export { computeMoxfieldCardTypeBreakdown };

const roleKind = z.enum([
  "draw-selection",
  "tutor",
  "recursion",
  "mana-acceleration",
  "interaction",
]);
const interactionSubRole = z.enum([
  "single-removal",
  "board-wipe",
  "counterspell",
  "graveyard-hate",
  "stax-lock",
  "protection",
  "theft-control",
]);
export const roleSubRole = z.enum([
  "single-removal",
  "board-wipe",
  "counterspell",
  "graveyard-hate",
  "stax-lock",
  "protection",
  "theft-control",
  "card-advantage",
  "card-selection",
  "nonland-tutor",
  "utility-land-tutor",
  "entomb-tutor",
]);
const patternKind = z.enum([
  "per-cast",
  "per-trigger",
  "activation",
  "consumes-source",
  "continuous",
]);
const subjectKind = z.enum(["controller", "opponent", "any", "unresolved"]);

export const basicRoleEntryV2Schema = z.strictObject({
  roleId: z.string().regex(/^[a-f0-9]{64}$/),
  oracleId: z.string().min(1),
  zone: z.enum(["main", "command"]),
  quantity: z.number().int().positive(),
  faceIndex: z.number().int().nonnegative(),
  definitionId: z.string().min(1),
  locator: z.string().min(1),
  role: roleKind,
  subRole: roleSubRole.nullable(),
  operation: z.string().min(1),
  subject: subjectKind,
  pattern: patternKind,
  repeatable: z.boolean(),
  status: z.enum(["confirmed", "conditional", "unresolved"]),
});

export const roleTotalsV2Schema = z.strictObject({
  role: roleKind,
  entities: z.number().int().nonnegative(),
  oracles: z.number().int().nonnegative(),
  repeatableEntities: z.number().int().nonnegative(),
  oneShotEntities: z.number().int().nonnegative(),
});

export const basicCapabilityFeaturesV2Schema = z.strictObject({
  schemaVersion: z.enum(["BasicCapabilityFeatures@2", "BasicCapabilityFeatures@3"]),
  projectionVersion: z.literal(capabilityProjectionV2Version),
  rolePolicyVersion: z.enum(["BasicRolePolicy@2", "BasicRolePolicy@3"]),
  roles: z.array(basicRoleEntryV2Schema),
  roleTotals: z.array(roleTotalsV2Schema),
  fineRoles: z.array(basicFineRoleEntryV3Schema).optional(),
  fineRoleTotals: z.array(fineRoleTotalSchema).optional(),
  majorCategoryTotals: z.array(majorCategoryTotalSchema).optional(),
  cardAttributes: z.array(cardAttributeEntrySchema).optional(),
  manaProducers: z.array(
    z.strictObject({
      oracleId: z.string().min(1),
      zone: z.enum(["command", "main"]),
      quantity: z.number().int().positive(),
      manaValue: z.number().nonnegative(),
      isCreature: z.boolean(),
      hasHaste: z.boolean(),
      consumesSource: z.boolean(),
      producedColors: z.array(z.enum(["W", "U", "B", "R", "G", "C"])),
      netManaAmount: z.number().nonnegative(),
    }),
  ),
  entryUntappers: z.array(
    z.strictObject({
      oracleId: z.string().min(1),
      selectorKind: z.enum(["land", "gate"]),
    }),
  ),
  costReductions: z.array(
    z.strictObject({
      oracleId: z.string().min(1),
      quantity: z.number().int().positive(),
      manaValue: z.number().nonnegative(),
      genericAmount: z.number().int().nonnegative(),
      matchingOracleIds: z.array(z.string().min(1)),
      statement: z.string().min(1),
    }),
  ),
  expressionsCount: z.number().int().nonnegative(),
  unprojectedCount: z.number().int().nonnegative(),
});

const sha256Hex = z.string().regex(/^[a-f0-9]{64}$/);
const intrinsicCapabilitySetEnvelopeSchema = z.strictObject({
  schemaVersion: z.literal("IntrinsicCapabilitySet@1"),
  label: z.string().min(1),
  executionKind: z.string().min(1),
  semanticSnapshotId: sha256Hex,
  receiptHash: sha256Hex,
  executionProof: z.boolean(),
  productionPublished: z.boolean(),
  consumer: z.strictObject({
    id: z.literal("basic-analysis"),
    version: z.enum(["1", "2"]),
  }),
  cards: z.array(
    z
      .object({
        oracleId: z.string().min(1),
        sourceId: z.string().min(1),
        factsHash: sha256Hex,
        semanticKey: sha256Hex,
        profileHash: sha256Hex,
        profile: z.record(z.string(), z.unknown()),
        profileSchemaVersion: z.string().min(1),
        grammarVersion: z.string().min(1),
        producerVersion: z.string().min(1),
        auditVersion: z.string().min(1),
        abilities: z.array(z.unknown()),
        ruleProcedures: z.array(z.unknown()),
      })
      .passthrough(),
  ),
});

export const basicCapabilityFeaturesV4Schema = basicCapabilityFeaturesV2Schema.extend({
  schemaVersion: z.literal("BasicCapabilityFeatures@4"),
  rolePolicyVersion: z.literal("BasicRolePolicy@4"),
});

export const basicAnalysisHandoffV7Schema = z.strictObject({
  schemaVersion: z.enum(["BasicAnalysisHandoff@7", "BasicAnalysisHandoff@8"]),
  visibility: z.literal("internal"),
  snapshot: resolvedDeckSnapshotSchema,
  validation: deckValidationResultSchema,
  constructionEvidence: constructionEvidenceV3Schema.optional(),
  cardFacts: z.array(cardFactProfileSchema),
  staticCharacteristics: staticCharacteristicsV2Schema,
  intrinsicCapabilities: z.custom<IntrinsicCapabilitySet>(
    (value) => intrinsicCapabilitySetEnvelopeSchema.safeParse(value).success,
    { message: "Invalid IntrinsicCapabilitySet@1 envelope." },
  ),
  capabilityFeatures: basicCapabilityFeaturesV2Schema,
  manaAnalysis: manaAnalysisV2Schema,
  staticSearchPools: z.array(
    z.strictObject({
      oracleId: z.string().min(1),
      zone: z.enum(["command", "main"]),
      qualifier: z.string().nullable(),
      status: z.enum(["exact", "typed-upper-bound", "depends-on-target", "unsupported"]),
      count: z.number().int().nonnegative().nullable(),
      candidateOracleIds: z.array(z.string().min(1)).nullable(),
    }),
  ),
  cardScores: basicCardScoresSchema.optional(),
});

export type BasicAnalysisHandoffV7 = z.infer<typeof basicAnalysisHandoffV7Schema>;

export const searchPoolBindingSchema = z.strictObject({
  interpretationVersion: z.literal("SearchPoolInterpretation@1").optional(),
  definitionId: z.string().min(1),
  locator: z.string().regex(/^\/abilities\/\d+\/instructions\/\d+$/),
  queryPointer: z.string().regex(/^\/abilities\/\d+\/(?:queries|instructions)\/\d+(?:\/objects)?$/),
  faceIndex: z.number().int().nonnegative(),
  evidenceIds: z.array(z.string().min(1)).min(1),
});
export type SearchPoolBinding = z.infer<typeof searchPoolBindingSchema>;
type SearchPool = BasicAnalysisHandoffV7["staticSearchPools"][number];
export type BoundSearchPoolInput = SearchPool & { searchBinding?: SearchPoolBinding };

export const basicAnalysisHandoffV9Schema = basicAnalysisHandoffV7Schema
  .extend({
    schemaVersion: z.literal("BasicAnalysisHandoff@9"),
    capabilityFeatures: basicCapabilityFeaturesV4Schema,
    staticSearchPools: z.array(
      basicAnalysisHandoffV7Schema.shape.staticSearchPools.element.extend({
        searchBinding: searchPoolBindingSchema,
      }),
    ),
    roleEffectiveness: z.custom<ReturnType<typeof buildRoleEvidence>>(
      (v) =>
        typeof v === "object" &&
        v !== null &&
        "schemaVersion" in v &&
        [
          "RoleEvidence@1",
          "RoleEvidence@2",
          "RoleEvidence@3",
          "RoleEvidence@4",
          "RoleEvidence@5",
          "RoleEvidence@6",
          "RoleEvidence@7",
          "RoleEvidence@8",
          "RoleEvidence@9",
          "RoleEvidence@10",
          "RoleEvidence@11",
          "RoleEvidence@12",
        ].includes(String(v.schemaVersion)),
    ),
  })
  .superRefine((handoff, ctx) => {
    try {
      if (
        hash(handoff.roleEffectiveness) ===
        hash(
          buildRoleEvidence(
            handoff,
            handoff.roleEffectiveness.schemaVersion === "RoleEvidence@12"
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
              : handoff.roleEffectiveness.schemaVersion === "RoleEvidence@11"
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
                : handoff.roleEffectiveness.schemaVersion === "RoleEvidence@10"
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
                  : handoff.roleEffectiveness.schemaVersion === "RoleEvidence@9"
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
                    : handoff.roleEffectiveness.schemaVersion === "RoleEvidence@8"
                      ? {
                          topLibraryAccess: true,
                          stackInteractions: true,
                          lifecycleRoles: true,
                          conditionalRoleReferences: true,
                          drawScalingReferences: true,
                          drawTriggerFactors: true,
                          tutorUseFacts: true,
                        }
                      : handoff.roleEffectiveness.schemaVersion === "RoleEvidence@7"
                        ? {
                            topLibraryAccess: true,
                            stackInteractions: true,
                            lifecycleRoles: true,
                            conditionalRoleReferences: true,
                            drawScalingReferences: true,
                            drawTriggerFactors: true,
                          }
                        : handoff.roleEffectiveness.schemaVersion === "RoleEvidence@6"
                          ? {
                              topLibraryAccess: true,
                              stackInteractions: true,
                              lifecycleRoles: true,
                              conditionalRoleReferences: true,
                              drawScalingReferences: true,
                            }
                          : handoff.roleEffectiveness.schemaVersion === "RoleEvidence@5"
                            ? {
                                topLibraryAccess: true,
                                stackInteractions: true,
                                lifecycleRoles: true,
                                conditionalRoleReferences: true,
                              }
                            : handoff.roleEffectiveness.schemaVersion === "RoleEvidence@4"
                              ? {
                                  topLibraryAccess: true,
                                  stackInteractions: true,
                                  lifecycleRoles: true,
                                }
                              : handoff.roleEffectiveness.schemaVersion === "RoleEvidence@3"
                                ? { topLibraryAccess: true, stackInteractions: true }
                                : handoff.roleEffectiveness.schemaVersion === "RoleEvidence@2"
                                  ? { topLibraryAccess: true }
                                  : undefined,
          ),
        )
      )
        return;
    } catch (error) {
      ctx.addIssue({ code: "custom", path: ["roleEffectiveness"], message: String(error) });
      return;
    }
    ctx.addIssue({
      code: "custom",
      path: ["roleEffectiveness"],
      message: "Role evidence differs from bound source facts.",
    });
  });

export type BasicAnalysisHandoffV9 = z.infer<typeof basicAnalysisHandoffV9Schema>;
export type RoleAwareBasicHandoff = BasicAnalysisHandoffV7 | BasicAnalysisHandoffV9;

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

const DIRECT_ROLES: Readonly<Record<string, z.infer<typeof roleKind>>> = {
  draw: "draw-selection",
  scry: "draw-selection",
  surveil: "draw-selection",
  "reveal-select": "draw-selection",
  "reveal-until": "draw-selection",
  search: "tutor",
  "add-mana": "mana-acceleration",
  "additional-land-play": "mana-acceleration",
  "cost-reduction": "mana-acceleration",
};

const INTERACTION_OPS = new Set([
  "counter",
  "destroy",
  "exile-linked",
  "goad",
  "attack-restriction",
  "block-restriction",
  "cast-restriction",
  "draw-restriction",
  "activation-restriction",
  "phase-out",
  "sacrifice",
  "discard",
]);

const CONTROLLER_DEFAULT_OPS = new Set([
  "add-mana",
  "additional-land-play",
  "cost-reduction",
  "search",
  "draw",
  "scry",
  "surveil",
  "reveal-select",
  "reveal-until",
]);

const DRAW_SELECTION_OPS = new Set(["draw", "scry", "surveil", "reveal-select", "reveal-until"]);
const SELF_RESOURCE_OPS = new Set(["add-mana", "additional-land-play", "cost-reduction"]);

function effectiveObjectPerspective(
  q: { perspective?: string; relation?: string; selection?: string },
  statement?: string,
): string | undefined {
  if (!q.perspective) return undefined;
  if (
    q.perspective === "you" &&
    (q.relation === "not-controlled-by" || q.relation === "not-owned-by")
  ) {
    return "opponent";
  }
  if (
    q.perspective === "you" &&
    q.relation === "any" &&
    (q.selection === "target" || q.selection === "up-to") &&
    statement &&
    !/\b(?:you\s+control|you\s+own|your\s+(?:graveyard|hand|library))\b/i.test(statement)
  ) {
    return "any";
  }
  return q.perspective;
}

function inferSubject(
  operation: string,
  queries: ReadonlyArray<{
    kind: string;
    perspective?: string;
    relation?: string;
    selection?: string;
    players?: string;
  }>,
  statement: string,
): z.infer<typeof subjectKind> {
  const isControllerDefault = CONTROLLER_DEFAULT_OPS.has(operation);
  const playerVals = new Set(
    queries
      .filter((q) => q.kind === "players")
      .map((q) => q.players)
      .filter(Boolean),
  );
  const rawObjectQueries = queries.filter((q) => q.kind === "objects");
  // Ignore self-source references (e.g. "This creature deals damage to each opponent", "exile ... until Abdel leaves")
  // when non-source object queries or player queries already identify the affected targets.
  const nonSourceObjectQueries = rawObjectQueries.filter((q) => q.selection !== "source");
  const effectiveObjectQueries =
    nonSourceObjectQueries.length > 0 ||
    (playerVals.size > 0 && rawObjectQueries.every((q) => q.selection === "source"))
      ? nonSourceObjectQueries
      : rawObjectQueries;
  const objectPerspectives = new Set(
    effectiveObjectQueries
      .map((q) => effectiveObjectPerspective(q, statement))
      .filter((p): p is string => Boolean(p)),
  );

  // Symmetric draw & player-chosen draw ("You and target opponent each draw", "Target player draws 4", "Each player draws")
  // still count as draw for the controller.
  if (DRAW_SELECTION_OPS.has(operation)) {
    if (
      playerVals.has("you") ||
      playerVals.has("each-player") ||
      playerVals.has("any") ||
      playerVals.has("chosen-player") ||
      playerVals.has("target-player")
    ) {
      return "controller";
    }
    if (
      playerVals.has("opponent") ||
      playerVals.has("each-opponent") ||
      playerVals.has("target-opponent") ||
      playerVals.has("chosen-opponent") ||
      playerVals.has("target-controller")
    ) {
      return "opponent";
    }
    if (
      /\b(?:target player|each player|all players|you and (?:each|target) opponent)\b/i.test(
        statement,
      )
    ) {
      return "controller";
    }
  }

  // Mana/ramp/cost-reduction: do not downgrade to "opponent"/"any" merely because a color source or count clause
  // mentions an opponent (e.g. Fellwar Stone "a land an opponent controls could produce",
  // Jeska's Will "Add {R} for each card in target opponent's hand").
  if (SELF_RESOURCE_OPS.has(operation)) {
    const oppGetsBenefit =
      /\b(?:its controller|that player|target opponent|each opponent|opponents?)\s+(?:adds?|creates?|may play|casts?|gets?)\b/i.test(
        statement,
      ) || /\b(?:an|each|target)\s+opponent['’]s\s+mana\s+pool\b/i.test(statement);
    if (oppGetsBenefit) return "opponent";
    if (
      playerVals.has("each-player") &&
      /\beach\s+player\s+(?:adds?|may\s+play|casts?)\b/i.test(statement)
    )
      return "any";
    return "controller";
  }

  if (operation === "search") {
    if (
      /\b(?:its|that permanent['’]s)\s+controller\s+may\s+search\b/i.test(statement) ||
      objectPerspectives.has("target-controller") ||
      objectPerspectives.has("opponent") ||
      objectPerspectives.has("each-opponent")
    ) {
      return "opponent";
    }
    if (
      objectPerspectives.has("chosen-player") ||
      playerVals.has("each-player") ||
      playerVals.has("any")
    ) {
      return "any";
    }
    if (playerVals.has("you") || objectPerspectives.has("you")) return "controller";
    return "controller";
  }

  // Non-controller-default operations (interaction, move-zone, etc.): inspect both player queries and relation-adjusted object perspectives.
  const vals = new Set([...playerVals, ...objectPerspectives]);
  const opp =
    vals.has("opponent") ||
    vals.has("each-opponent") ||
    vals.has("target-opponent") ||
    vals.has("chosen-opponent") ||
    vals.has("target-controller") ||
    vals.has("opponents-of-event-player");
  if (
    vals.has("any") ||
    vals.has("each-player") ||
    vals.has("event-player") ||
    vals.has("other-player") ||
    (opp && vals.has("you"))
  ) {
    return "any";
  }
  if (opp) return "opponent";
  if (vals.has("you")) return "controller";

  const mentionsOtherPlayer =
    /\b(?:target player|each player|all players|opponents?|its controller|that player)\b/i.test(
      statement,
    );
  const mentionsYou = /\byou\b|\byour\b/i.test(statement);
  if (mentionsOtherPlayer && !mentionsYou) return "any";
  if (isControllerDefault) return "controller";
  if (
    /\b(?:you (?:may )?(?:draw|add|search)|draw (?:a|one|x|\d+) cards?|controller draws)\b/i.test(
      statement,
    ) &&
    !mentionsOtherPlayer
  ) {
    return "controller";
  }
  return "unresolved";
}

function extractLocationZones(
  location: { kind: string; zone?: string; zones?: readonly string[] } | null | undefined,
): string[] {
  if (!location) return [];
  if (
    (location.kind === "zone" || location.kind === "zone-or-outside-game") &&
    typeof location.zone === "string"
  ) {
    return [location.zone];
  }
  if (location.kind === "zones" && Array.isArray(location.zones)) {
    return [...location.zones];
  }
  return [];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripReminderAndQuotes(text: string): string {
  let result = text;
  let prev = "";
  while (result !== prev) {
    prev = result;
    result = result.replace(/\([^()]*\)/g, " ");
  }
  return result
    .replace(/"[^"]*"/g, " ")
    .replace(/“[^”]*”/g, " ")
    .trim();
}

function parseManaSymbolsMv(text: string): number {
  const symbols = text.match(/\{[^}]+\}/g) ?? [];
  let mv = 0;
  for (const sym of symbols) {
    const inner = sym.slice(1, -1).toUpperCase();
    if (inner === "T" || inner === "Q" || inner === "X" || inner === "Y" || inner === "Z") continue;
    if (/^\d+$/.test(inner)) {
      mv += Number(inner);
    } else if (/^2\/[WUBRG]$/.test(inner)) {
      mv += 2;
    } else {
      mv += 1;
    }
  }
  return mv;
}

function parseSagaEarliestChapter(sourceLineText: string): number | null {
  const m = sourceLineText.trim().match(/^([IVX]+)(?:,\s*[IVX]+)*\s*[—–-]/i);
  if (!m) return null;
  const roman = m[1].toUpperCase();
  const map: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6 };
  return map[roman] ?? null;
}

function parseSpreeModeExtraMv(sourceLineText: string): number {
  const m = stripReminderAndQuotes(sourceLineText)
    .trim()
    .match(/^\+\s*((?:\{[^}]+\})+)\s*[—–-]/);
  if (!m) return 0;
  return parseManaSymbolsMv(m[1]);
}

function estimateOneShotDrawCount(statement: string, sourceLineText: string): number {
  const combined = `${statement} ${sourceLineText}`;
  const m = combined.match(
    /\bdraws?\s+(two|three|four|five|six|seven|eight|nine|ten|\d+)\s+cards?\b/i,
  );
  if (m) {
    const raw = m[1].toLowerCase();
    const words: Record<string, number> = {
      two: 2,
      three: 3,
      four: 4,
      five: 5,
      six: 6,
      seven: 7,
      eight: 8,
      nine: 9,
      ten: 10,
    };
    return words[raw] ?? Math.max(1, Number(raw) || 1);
  }
  if (/\bdraws?\s+cards?\s+equal\s+to\b|\bdraws?\s+X\s+cards?\b/i.test(combined)) return 2;
  return 1;
}

function extractActivationManaCost(sourceLineText: string): number {
  const cleaned = stripReminderAndQuotes(sourceLineText);
  const colonIdx = cleaned.indexOf(":");
  if (colonIdx >= 0) {
    return parseManaSymbolsMv(cleaned.slice(0, colonIdx));
  }
  // Cycling / Channel / Transmute / Encore without expanded colon outside reminder text
  const kwCost =
    /^(?:(?:Basic\s+land|[A-Za-z]*)cycling|Channel|Transmute|Encore|Unearth)\s*[—–-]?\s*([^\n.(]+)/i.exec(
      cleaned,
    );
  return kwCost?.[1] ? parseManaSymbolsMv(kwCost[1]) : 0;
}

function isSelfOnlyCostReduction(
  statement: string,
  queries: ReadonlyArray<{ kind: string; selection?: string }>,
): boolean {
  return (
    /\bthis (?:spell|ability) costs?\b|\bcast this spell\b|\bactivate this ability\b|\bundaunted\b/i.test(
      statement,
    ) || queries.some((q) => q.kind === "objects" && q.selection === "source")
  );
}

function isSelfOnlySacrifice(
  statement: string,
  queries: ReadonlyArray<{ kind: string; selection?: string; objects?: unknown }>,
): boolean {
  if (/\bsacrifice (?:this|~|it)\b/i.test(statement)) return true;
  if (queries.length === 0) return false;
  return queries.every((q) => {
    if (q.kind !== "objects") return false;
    if (q.selection === "source") return true;
    const ast = q.objects as SelectorAst | undefined;
    return Boolean(
      ast?.anyOf.every((b) =>
        b.allOf.some((p) => p.kind === "source-relation" && p.value === "source"),
      ),
    );
  });
}

function queryRefersToSource(
  q: { kind: string; selection?: string; objects?: unknown } | undefined,
): boolean {
  if (!q || q.kind !== "objects") return false;
  if (q.selection === "source") return true;
  const ast = q.objects as SelectorAst | undefined;
  return Boolean(
    ast?.anyOf.every((b) =>
      b.allOf.some((p) => p.kind === "source-relation" && p.value === "source"),
    ),
  );
}

function abilityConsumesSelf(
  ability: {
    kind: string;
    costs?: ReadonlyArray<{ kind?: string; queryKey?: string }>;
    queries?: ReadonlyArray<{
      queryKey?: string;
      kind: string;
      selection?: string;
      objects?: unknown;
    }>;
  },
  sourceLineText: string,
  cardName: string,
): boolean {
  if (ability.kind !== "activated") return false;
  const costs = ability.costs ?? [];
  const queries = ability.queries ?? [];
  for (const c of costs) {
    if (c.kind === "sacrifice-source" || c.kind === "exile-source") return true;
    if (c.kind === "sacrifice" || c.kind === "exile" || c.kind === "discard") {
      if (c.queryKey) {
        const q = queries.find((cand) => cand.queryKey === c.queryKey);
        if (queryRefersToSource(q)) return true;
      }
    }
  }
  const cleaned = stripReminderAndQuotes(sourceLineText);
  if (
    /^(?:(?:Basic\s+land|[A-Za-z]*)cycling|Channel|Transmute|Encore|Unearth|Embalm|Eternalize)\b/i.test(
      cleaned,
    )
  ) {
    return true;
  }
  const colonIdx = cleaned.indexOf(":");
  const costText = colonIdx >= 0 ? cleaned.slice(0, colonIdx) : cleaned;
  const selfNameRx =
    cardName.length > 0
      ? new RegExp(`\\b(?:sacrifice|discard|exile)\\s+${escapeRegExp(cardName)}\\b`, "i")
      : null;
  return (
    /\b(?:sacrifice|discard|exile)\s+(?:this(?:\s+(?:card|creature|artifact|enchantment|land|permanent|planeswalker|spell))?|it|~)\b/i.test(
      costText,
    ) || Boolean(selfNameRx?.test(costText))
  );
}

function abilityReturnsSelfToHand(
  ability: {
    costs?: ReadonlyArray<{ kind?: string; queryKey?: string }>;
    queries?: ReadonlyArray<{
      queryKey?: string;
      kind: string;
      selection?: string;
      objects?: unknown;
    }>;
  },
  sourceLineText: string,
  cardName: string,
): boolean {
  const costs = ability.costs ?? [];
  const queries = ability.queries ?? [];
  for (const c of costs) {
    if (c.kind === "return-to-hand") {
      if (!c.queryKey) return true;
      const q = queries.find((cand) => cand.queryKey === c.queryKey);
      if (queryRefersToSource(q)) return true;
    }
  }
  const cleaned = stripReminderAndQuotes(sourceLineText);
  const colonIdx = cleaned.indexOf(":");
  const costText = colonIdx >= 0 ? cleaned.slice(0, colonIdx) : cleaned;
  const selfNameRx =
    cardName.length > 0
      ? new RegExp(`\\breturn\\s+${escapeRegExp(cardName)}\\s+to\\s+its\\s+owner`, "i")
      : null;
  return (
    /\breturn\s+(?:this(?:\s+(?:land|permanent|creature|artifact|enchantment))?|it|~)\s+to\s+its\s+owner['’]s\s+hand\b/i.test(
      costText,
    ) || Boolean(selfNameRx?.test(costText))
  );
}

function isOneShotSelfEtbAbility(
  ability: {
    kind: string;
    events?: ReadonlyArray<{ kind: string; statement: string; queryKeys: readonly string[] }>;
    queries?: ReadonlyArray<{
      queryKey: string;
      kind: string;
      selection?: string;
      qualifier?: string | null;
      objects?: unknown;
    }>;
  },
  cardName: string,
): boolean {
  if (ability.kind !== "triggered" || !ability.events || ability.events.length === 0) return false;
  return ability.events.every((event) => {
    if (event.kind !== "zone-change" || !/\benters?\b/i.test(event.statement)) return false;
    const triggerHead = event.statement.split(/[,.]/)[0] ?? event.statement;
    if (/\bwhenever\b|\banother\b|\bother\b/i.test(triggerHead)) return false;
    const eventQueries = (ability.queries ?? []).filter(
      (q) => event.queryKeys.includes(q.queryKey) && q.kind === "objects",
    );
    if (
      eventQueries.length > 0 &&
      eventQueries.every((q) => {
        if (q.selection === "source") return true;
        if (
          q.qualifier &&
          /\bthis\s+(?:source|land|permanent|creature|artifact|enchantment|planeswalker|card)\s+enters\b/i.test(
            q.qualifier,
          )
        )
          return true;
        const ast = q.objects as SelectorAst | undefined;
        return Boolean(
          ast?.anyOf.every((b) =>
            b.allOf.some((p) => p.kind === "source-relation" && p.value === "source"),
          ),
        );
      })
    ) {
      return true;
    }
    const lowerHead = triggerHead.trim().toLowerCase();
    const lowerName = cardName.toLowerCase();
    return (
      /^(?:when\s+)?(?:this(?:\s+(?:source|land|permanent|creature|artifact|enchantment|planeswalker|card))?|~|it)\s+enters?\b/i.test(
        lowerHead,
      ) ||
      (lowerName.length > 0 &&
        (lowerHead.includes(`when ${lowerName} enters`) ||
          lowerHead.startsWith(`${lowerName} enters`)))
    );
  });
}

function isOneShotTriggeredOrLimitedAbility(
  ability: {
    kind: string;
    events?: ReadonlyArray<{ kind: string; statement: string; queryKeys: readonly string[] }>;
    queries?: ReadonlyArray<{
      queryKey: string;
      kind: string;
      selection?: string;
      qualifier?: string | null;
      objects?: unknown;
    }>;
  },
  cardName: string,
  faceSubtypes: readonly string[],
  sourceLineText: string,
  frontOracleText = "",
): boolean {
  if (isOneShotSelfEtbAbility(ability, cardName)) return true;
  // Saga chapter abilities are bounded one-shot steps (I -> II -> III -> sacrifice), not repeatable engines.
  if (ability.events?.some((e) => e.kind === "chapter-reached")) return true;
  if (
    faceSubtypes.includes("Saga") &&
    ability.kind === "triggered" &&
    /^[IVX]+(?:,\s*[IVX]+)*\s+—/.test(sourceLineText.trim())
  ) {
    return true;
  }
  // Self dies / leaves-battlefield trigger ("When this creature dies, ...") is one-shot per permanence, not a repeatable engine.
  if (ability.kind === "triggered") {
    const trimmedLine = sourceLineText.trim();
    const shortName = cardName.split("//")[0].trim();
    if (
      /^When\s+(?:this(?:\s+(?:creature|permanent|artifact|enchantment|planeswalker|land))?|it|~)\s+(?:dies|leaves\s+the\s+battlefield)\b/i.test(
        trimmedLine,
      ) ||
      (shortName.length > 0 &&
        new RegExp(
          `^When\\s+${escapeRegExp(shortName)}\\s+(?:dies|leaves\\s+the\\s+battlefield)\\b`,
          "i",
        ).test(trimmedLine))
    ) {
      return true;
    }
  }
  // Self spell-cast trigger ("When you cast this spell, ...") is one-shot per cast.
  if (ability.kind === "triggered") {
    if (/^When\s+you\s+cast\s+this\s+spell\b/i.test(sourceLineText.trim())) return true;
    if (
      ability.events &&
      ability.events.length > 0 &&
      ability.events.every((e) => {
        if (e.kind !== "spell-cast") return false;
        const eq = (ability.queries ?? []).filter(
          (q) => e.queryKeys.includes(q.queryKey) && q.kind === "objects",
        );
        return eq.length > 0 && eq.every((q) => queryRefersToSource(q));
      })
    ) {
      return true;
    }
  }
  // Room single-door unlock trigger ("When you unlock this door" / "When you unlock the <Name> door") is one-shot
  // (unlike repeatable "Whenever you unlock a door" or "Whenever you fully unlock a Room").
  if (
    ability.kind === "triggered" &&
    (/^When\s+you\s+unlock\s+(?:this\s+door|the\s+[^.,\n]+\s+door)\b/i.test(
      sourceLineText.trim(),
    ) ||
      Boolean(
        ability.events &&
        ability.events.length > 0 &&
        ability.events.every(
          (e) =>
            e.kind === "rule-event" &&
            /\bunlock\b/i.test(e.statement) &&
            !/\bwhenever\b|\bfully\s+unlock\b|\banother\b/i.test(e.statement) &&
            /\b(?:this\s+door|door\s+of\s+this\s+room|the\s+[^.,\n]+\s+door)\b/i.test(e.statement),
        ),
      ))
  ) {
    return true;
  }
  // Exhaust / "Activate only once" / modal once-per-game ("choose one that hasn't been chosen") are one-shot per mode.
  if (
    (ability.kind === "activated" &&
      (/^Exhaust\s*[—–-]/i.test(sourceLineText.trim()) ||
        /\bactivate\s+(?:this\s+ability|each\s+exhaust\s+ability)\s+only\s+once\b|\bonly\s+once\s+per\s+game\b/i.test(
          sourceLineText,
        ))) ||
    /\bchoose\s+(?:one|two)\s+that\s+hasn['’]t\s+been\s+chosen\b|\bonly\s+once\s+each\s+game\b/i.test(
      `${sourceLineText}\n${frontOracleText}`,
    )
  ) {
    return true;
  }
  return false;
}

function isBigManaNonBounceLand(statement: string, frontOracleText: string): boolean {
  if (/\breturn a land you control to its owner['’]s hand\b/i.test(frontOracleText)) return false;
  return /\bfor each\b|\badd \{[WUBRGC]\}\{[WUBRGC]\}\{[WUBRGC]\}\b|\badd three mana\b/i.test(
    statement,
  );
}

const BOARD_WIPE_RX =
  /(?<!\bfor\s+)\b(?:all|each|every)\s+(?:other\s+)?(?:(?:non[a-z]+|tapped|untapped|attacking|blocking|multicolored|monocolored|enchanted|equipped|modified|legendary|token|nontoken|basic|nonbasic|artifact|enchantment|creature)\s+)*(?:creatures?|permanents?|artifacts?|enchantments?|lands?|planeswalkers?)\b/i;

function isSelfOnlyUncounterable(
  statement: string,
  queries: ReadonlyArray<{ kind: string; selection?: string; objects?: unknown }>,
): boolean {
  if (/\bthis\s+(?:spell|ability|card)\s+can(?:not|'t)\s+be\s+countered\b/i.test(statement))
    return true;
  if (queries.length === 0)
    return (
      /\bcan(?:not|'t)\s+be\s+countered\b/i.test(statement) &&
      !/\b(?:spells?|creatures?|enchantments?|abilities)\s+you\s+control\b|\bother\b|\bnext\s+spell\b|\btarget\b/i.test(
        statement,
      )
    );
  return queries.every((q) => queryRefersToSource(q));
}

function classifyRoleV2(
  operation: string,
  subject: z.infer<typeof subjectKind>,
  statement: string,
  zones: readonly string[],
  placements?: ReadonlyArray<{ to?: string }>,
  context?: {
    isLand: boolean;
    frontOracleText: string;
    isSelfCostRed: boolean;
    isSelfSac: boolean;
    isOneShotSelfEtb: boolean;
    abilityHasSearch: boolean;
    isPureBasicOrTypedLandSearch: boolean;
    tutorSubRole: "nonland-tutor" | "utility-land-tutor" | "entomb-tutor" | null;
    isSelfUncounterable: boolean;
    isZeroNetMana: boolean;
    abilityHasDraw?: boolean;
    cardHasCopyOrCastFromLinked?: boolean;
    isTriggeredCastCounter?: boolean;
    isWardOrSelfTargetCounter?: boolean;
    isFlashGrant?: boolean;
    isOpponentLibraryCast?: boolean;
    isRoomOrSplitRuleCastPermission?: boolean;
    abilityExilesOwnLibrary?: boolean;
    isSelfOnlyProtection?: boolean;
    isSelfOnlyGraveyardOrExileReuse?: boolean;
    isTopOfOwnLibraryPlay?: boolean;
    isSpellCopyRedirect?: boolean;
    sourceLineText?: string;
    abilityExilesThenReturns?: boolean;
    isSelfOnlyRestriction?: boolean;
    hasNonSourceCreatureOrPermTarget?: boolean;
    isSelfOnlyControlChange?: boolean;
    abilityDeploysTopdeckOnlyToBattlefield?: boolean;
    hasAllObjectSelection?: boolean;
    isSelfSourceCastPermission?: boolean;
  },
): Array<{ role: z.infer<typeof roleKind>; subRole: z.infer<typeof roleSubRole> | null }> {
  if (operation === "cost-reduction" && context?.isSelfCostRed) return [];
  if (operation === "sacrifice" && context?.isSelfSac) return [];
  if (operation === "add-mana" && context?.isZeroNetMana) return [];
  if (
    operation === "add-mana" &&
    context?.isLand &&
    !isBigManaNonBounceLand(statement, context.frontOracleText)
  ) {
    return [];
  }
  // One-shot land ETB scry/surveil (e.g., Temples, surveil lands) are mana-base smoothing, not draw-selection slots.
  if (
    context?.isLand &&
    context.isOneShotSelfEtb &&
    (operation === "scry" || operation === "surveil" || operation === "reveal-select")
  ) {
    return [];
  }
  // Reveal-select paired with a library search in the same ability is legality reveal ("reveal it, put it into your hand"), not card selection.
  if (operation === "reveal-select" && context?.abilityHasSearch) {
    return [];
  }
  // Pure basic / basic-land-subtype search (Rampant Growth, Farseek, Kodama's Reach, Polluted Delta, Krosan Verge)
  // is mana ramp or mana fixing, not a true tutor slot.
  if (operation === "search" && context?.isPureBasicOrTypedLandSearch) {
    return [];
  }
  // Self-library exile-until abilities:
  // - Named-card / free-choice exile tutors (Demonic Consultation / Tainted Pact) are tutors (`reveal-until`).
  // - Random polymorph / cascade / mutate top-deck exiles (Illuna, Auspicious Starrix, Discover, Cascade) are NOT tutors AND NOT graveyard/exile recursion.
  if (
    (operation === "reveal-until" || operation === "exile-linked" || operation === "move-zone") &&
    subject !== "opponent" &&
    /\bexile\b[^.\n]*\byour library\b|\byour library\b[^.\n]*\bexile\b|\bname a card\b/i.test(
      `${statement} ${context?.frontOracleText ?? ""}`,
    ) &&
    zones.every((z) => z === "library" || z === "exile" || z === "hand" || z === "battlefield")
  ) {
    const isNamedCardTutor =
      /\b(?:name\s+a\s+card|choose\s+a\s+card\s+name|with\s+the\s+same\s+name\s+as\s+a\s+card|two\s+cards\s+with\s+the\s+same\s+name)\b/i.test(
        `${statement} ${context?.frontOracleText ?? ""}`,
      );
    if (operation === "reveal-until" && isNamedCardTutor) {
      return [{ role: "tutor", subRole: "nonland-tutor" }];
    }
    return [];
  }

  const direct = DIRECT_ROLES[operation];
  if (direct) {
    if (subject === "opponent") return [];
    if (direct === "draw-selection") {
      // Reveal-until / reveal-select that strictly puts revealed lands/creatures/permanents onto the battlefield
      // and bottoms the rest (Open the Way, Skyserpent Seeker, Clifftop Lookout, Aurora Awakener, Ojer Kaslem,
      // Raph & Mikey) is ramp or cheat-into-play — NOT card draw / selection.
      if (
        (operation === "reveal-until" || operation === "reveal-select") &&
        context?.abilityDeploysTopdeckOnlyToBattlefield
      ) {
        return [];
      }
      return [
        {
          role: "draw-selection",
          subRole: operation === "draw" ? "card-advantage" : "card-selection",
        },
      ];
    }
    if (direct === "tutor") {
      return [{ role: "tutor", subRole: context?.tutorSubRole ?? "nonland-tutor" }];
    }
    return [{ role: direct, subRole: null }];
  }

  if (operation === "move-zone") {
    const dests = new Set(placements?.map((p) => p.to).filter(Boolean) ?? []);
    if (/\b(?:to|into) (?:your|its owner['’]s) hand\b/i.test(statement)) dests.add("hand");
    if (/\b(?:to|onto) the battlefield\b/i.test(statement)) dests.add("battlefield");
    if (
      /\bon top of (?:your|its owner['’]s) library\b|\binto (?:its owner['’]s|their owners?['’]) librar(?:y|ies)\b/i.test(
        statement,
      )
    )
      dests.add("library");
    if (/\bexile\b/i.test(statement) && !/\bfrom exile\b/i.test(statement)) dests.add("exile");
    if (/\binto (?:your|its owner['’]s|a) graveyard\b/i.test(statement)) dests.add("graveyard");

    const returnsToOwnControl =
      subject === "controller" ||
      /\bonto\s+the\s+battlefield\s+under\s+your\s+control\b/i.test(statement);
    if (
      returnsToOwnControl &&
      (zones.includes("graveyard") || zones.includes("exile")) &&
      (dests.has("hand") || dests.has("battlefield") || dests.has("library"))
    ) {
      // Same-ability exile-then-return (Cloudshift, Ephemerate, Scroll Rack) is blink or library filtering, not recursion.
      if (context?.abilityExilesThenReturns && !zones.includes("graveyard")) return [];
      // Pure wish/exile-only recovery ("from outside the game or in exile", e.g. Karn -2) without graveyard is not GY recursion.
      if (!zones.includes("graveyard") && /\boutside\s+the\s+game\b/i.test(statement)) return [];
      // Strictly reserve recursion for cards that recover OTHER cards from graveyard/exile (exclude self-only return/plot).
      if (context?.isSelfOnlyGraveyardOrExileReuse) return [];
      return [{ role: "recursion", subRole: null }];
    }
    if (subject === "opponent" || subject === "any") {
      const onlyDeploysToBattlefield =
        dests.has("battlefield") &&
        !dests.has("exile") &&
        !dests.has("graveyard") &&
        !dests.has("hand") &&
        !dests.has("library");
      // Moving cards strictly onto the battlefield (e.g. Dack Fayden, Enduring Courage, Oath of Druids, Polymorph)
      // is deployment or reanimation — never spot removal and never graveyard hate.
      if (onlyDeploysToBattlefield) return [];
      // Death-to-exile replacement clauses (e.g. Ravenloft Adventurer: "Exile that creature instead of putting it into its owner's graveyard")
      // are graveyard hate, NEVER battlefield spot removal.
      if (
        /\binstead\s+of\s+putting\s+(?:it|that\s+(?:card|creature))\s+into\s+[^.\n]*graveyard\b|\bwould\s+die[^.\n]*\bexile\b/i.test(
          statement,
        )
      ) {
        return [{ role: "interaction", subRole: "graveyard-hate" }];
      }
      if (zones.includes("graveyard")) {
        // Returning a card from a graveyard to battlefield or hand is recursion/reanimation, not graveyard hate.
        if (
          (dests.has("battlefield") || dests.has("hand")) &&
          !dests.has("exile") &&
          !dests.has("library")
        ) {
          return [];
        }
        return [{ role: "interaction", subRole: "graveyard-hate" }];
      }
      if (zones.includes("stack") && !zones.includes("battlefield")) {
        // Removing/bouncing/exiling a spell on the stack (Reprieve, Aven Interrupter, Mindbreak Trap,
        // Summary Dismissal, Unsubstantiate, Delay) is stack countermagic, not battlefield spot removal.
        return [{ role: "interaction", subRole: "counterspell" }];
      }
      if (zones.some((z) => z === "stack" || z === "battlefield")) {
        const wipe = BOARD_WIPE_RX.test(statement);
        return [{ role: "interaction", subRole: wipe ? "board-wipe" : "single-removal" }];
      }
    }
    return [];
  }

  if (operation === "copy-token" && zones.includes("graveyard") && subject !== "opponent") {
    return [{ role: "recursion", subRole: null }];
  }

  // Impulse card advantage & top-of-library play/cast advantage (e.g. Reckless Impulse, Jeska's Will,
  // Charred Foyer, Painter's Studio, Greenhouse // Rickety Gazebo, Future Sight, Bolas's Citadel).
  // Strictly exclude flash grants (Necromancy: "You may cast this spell as though it had flash") and self-only cast permissions.
  if (
    (operation === "play-permission" || operation === "cast-permission") &&
    (context?.abilityExilesOwnLibrary || context?.isTopOfOwnLibraryPlay) &&
    !context?.isFlashGrant &&
    !context?.isSelfSourceCastPermission &&
    !context?.isOpponentLibraryCast &&
    !context?.isRoomOrSplitRuleCastPermission &&
    subject !== "opponent"
  ) {
    return [{ role: "draw-selection", subRole: "card-advantage" }];
  }

  if (
    operation === "cast-permission" &&
    zones.some((z) => z === "graveyard" || z === "exile") &&
    subject === "controller"
  ) {
    // Flash-grant spells, opponent-library theft (Ragavan), split/Room casting reminder rules (CR 709.3a),
    // and self-only exile/graveyard reuse (Plot, Foretell, Suspend, self-Flashback like Strike It Rich / Lava Dart)
    // are NOT graveyard/exile recursion engines.
    if (
      context?.isFlashGrant ||
      context?.isOpponentLibraryCast ||
      context?.isRoomOrSplitRuleCastPermission ||
      context?.isSelfOnlyGraveyardOrExileReuse
    )
      return [];
    return [{ role: "recursion", subRole: null }];
  }

  // Graveyard-hate & stax replacement effects (e.g. Leyline of the Void, Rest in Peace, Dauthi Voidwalker,
  // Ravenloft Adventurer, Damping Sphere mana restriction, Blind Obedience opponent tap lock).
  // Strictly exclude self-only flashback/escape exile replacements ("into your graveyard").
  if (operation === "replacement-effect") {
    if (
      /\bwould\s+be\s+put\s+into\s+(?:a|an\s+opponent['’]s|any)\s+graveyard\b[^.\n]*\bexile\s+(?:it|that\s+card)\s+instead\b/i.test(
        statement,
      ) ||
      /\b(?:would\s+die|replace\s+the\s+event\s+of\s+[^.\n]*dying)\b[^.\n]*\bexile\b/i.test(
        `${statement} ${context?.sourceLineText ?? ""}`,
      )
    ) {
      return [{ role: "interaction", subRole: "graveyard-hate" }];
    }
    if (
      /\bproduces?\s+\{C\}\s+instead\b/i.test(statement) ||
      /\b(?:creatures?|artifacts?|lands?|permanents?)\s+your\s+opponents\s+control\s+enter\s+tapped\b/i.test(
        statement,
      )
    ) {
      return [{ role: "interaction", subRole: "stax-lock" }];
    }
  }

  // Spell & ability taxing effects (e.g. Damping Sphere, Defense Grid, Disruptor Flute, Paladin Class, Thalia,
  // Sphere of Resistance), strictly excluding self-only additional casting costs ("As an additional cost to cast this spell").
  if (
    operation === "additional-cost" &&
    !/\bas\s+an\s+additional\s+cost\s+to\s+cast\s+this\s+spell\b|\bthis\s+spell\s+costs?\b/i.test(
      statement,
    ) &&
    /\bcost(?:s)?\s+(?:an\s+additional\s+)?\{[^}]+\}\s+more\b|\bcost(?:s)?\s+\{[^}]+\}\s+more\s+to\s+(?:cast|activate)\b/i.test(
      statement,
    )
  ) {
    return [{ role: "interaction", subRole: "stax-lock" }];
  }

  // Continuous stax/lock rule modifications (e.g. Karn the Great Creator, Pithing Needle, Trinisphere,
  // Winter Orb, Drannith Magistrate, Grafdigger's Cage, Torpor Orb, Aven Mindcensor).
  // Explicitly excludes life-gain prevention ("Players can't gain life", e.g. Sunspine Lynx -> group-slug).
  if (operation === "continuous-rule-modification") {
    if (
      /\bactivated\s+abilities\b[^.\n]*\bcan['’]t\s+be\s+activated\b/i.test(statement) ||
      /\bcosts?\s+(?:at\s+least\s+)?three\s+mana\s+to\s+cast\b/i.test(statement) ||
      /\b(?:players?|opponents?)\s+can['’]t\s+search\s+librar(?:y|ies)\b/i.test(statement) ||
      /\b(?:don['’]t|doesn['’]t)\s+untap\s+during\s+(?:their|its)\s+controllers?['’]?\s+untap\s+steps?\b/i.test(
        statement,
      ) ||
      /\bcan['’]t\s+untap\s+more\s+than\b/i.test(statement) ||
      /\b(?:opponents?|players?)\s+can['’]t\s+cast\b/i.test(statement) ||
      /\bcan['’]t\s+enter\s+the\s+battlefield\s+from\s+(?:graveyards?|librar(?:y|ies))\b/i.test(
        statement,
      ) ||
      /\bdon['’]t\s+cause\s+abilities\s+to\s+trigger\b/i.test(statement)
    ) {
      return [{ role: "interaction", subRole: "stax-lock" }];
    }
  }

  // Neutralization / transformation removal Auras (Imprisoned in the Moon, Amphibian Downpour, Darksteel Mutation,
  // Song of the Dryads, Kenrith's Transformation, Oubliette) strip all abilities from an opponent's permanent.
  if (
    operation === "change-characteristics" &&
    (subject === "opponent" || subject === "any") &&
    /\blose(?:s)?\s+all\s+(?:other\s+)?(?:card\s+types\s+and\s+)?abilities\b/i.test(statement)
  ) {
    return [{ role: "interaction", subRole: "single-removal" }];
  }

  // Controller-targeted phasing protection (Clever Concealment, Teferi's Protection, March of Swirling Mist).
  if (operation === "phase-out" && subject === "controller" && !context?.isSelfOnlyProtection) {
    return [{ role: "interaction", subRole: "protection" }];
  }

  // Protective grants — strictly exclude anti-protection removal ("opponents' permanents lose hexproof and indestructible",
  // e.g. Shadowspear, Shay Cormac, Detection Tower).
  if (
    (operation === "uncounterable" && !context?.isSelfUncounterable) ||
    ((operation === "grant-keyword" || operation === "change-characteristics") &&
      subject !== "opponent" &&
      !context?.isSelfOnlyProtection &&
      !/\blose(?:s)?\b[^.\n]*\b(?:hexproof|indestructible|shroud|protection|ward)\b/i.test(
        statement,
      ) &&
      /\b(?:hexproof|indestructible|shroud|protection\s+from)\b/i.test(statement))
  ) {
    return [{ role: "interaction", subRole: "protection" }];
  }

  // Stack target redirection (e.g. Deflecting Swat, Bolt Bend, Redirect Lightning, Untimely Malfunction, Return the Favor, Spellskite).
  // Strictly exclude spell-copy abilities that only "choose new targets for the copy" (e.g. Reiterate, Storm copies).
  if (
    (operation === "choice" || operation === "change-target") &&
    !context?.isSpellCopyRedirect &&
    /\b(?:choose\s+new\s+targets?|change\s+(?:a\s+|the\s+)?(?:single\s+)?target)\b/i.test(
      statement,
    ) &&
    (zones.includes("stack") || /\b(?:spell|ability)\b/i.test(statement))
  ) {
    return [{ role: "interaction", subRole: "protection" }];
  }

  // Negative P/T removal must actually reduce toughness (exclude `-1/-0` on Animate Dead!).
  if (
    operation === "modify-power-toughness" &&
    /(?:-\d+\/-[1-9]\d*|-X\/-X|\+\d+\/-[1-9]\d*)/i.test(statement) &&
    (subject === "opponent" || subject === "any")
  ) {
    const wipe = BOARD_WIPE_RX.test(statement) || Boolean(context?.hasAllObjectSelection);
    return [{ role: "interaction", subRole: wipe ? "board-wipe" : "single-removal" }];
  }

  if (
    (operation === "damage" || operation === "deal-damage") &&
    (subject === "opponent" || subject === "any")
  ) {
    if (
      /\beach creature\b|\ball creatures\b|\beach nonland permanent\b|\beach creature and each planeswalker\b/i.test(
        statement,
      )
    ) {
      return [{ role: "interaction", subRole: "board-wipe" }];
    }
    // Exclude blocker-only combat-trick damage (e.g. Tinder Wall: "deals 2 damage to target creature it's blocking").
    if (/\btarget\s+creature\s+it['’]s\s+blocking\b/i.test(statement)) {
      return [];
    }
    // Damage removal must actually be able to target/damage a creature, planeswalker, battle, or any target —
    // never match "This creature deals damage to each opponent" (Fanatic of Mogis) or player-only burn (Combustible Gearhulk).
    const damagesCreatureOrPermanent =
      Boolean(context?.hasNonSourceCreatureOrPermTarget) ||
      /\bdamage\s+(?:(?:equal\s+to\s+[^.\n]+?\s+)?to|divided\s+as\s+you\s+choose\s+among)\s+[^.\n]*\b(?:creature|planeswalker|battle|any\s+target)\b/i.test(
        statement,
      );
    if (damagesCreatureOrPermanent) {
      return [{ role: "interaction", subRole: "single-removal" }];
    }
  }

  // Reflexive / delayed removal triggers (e.g. Grist, the Hunger Tide -2: "When you sacrifice a creature this way, destroy target creature or planeswalker").
  if (
    operation === "delayed-trigger" &&
    (subject === "opponent" || subject === "any") &&
    /\b(?:destroy|exile)\s+(?:up\s+to\s+\w+\s+)?target\s+(?:creature|planeswalker|artifact|enchantment|permanent|nonland\s+permanent)\b/i.test(
      statement,
    )
  ) {
    return [{ role: "interaction", subRole: "single-removal" }];
  }

  // Permanent/temporary theft & control-exchange effects (e.g. Domineering Will, Volatile Stormdrake,
  // Control Magic), strictly excluding donate/pass-around gifts where an opponent gains control (Dack Fayden,
  // Alexios, Slicer, Harmless Offering, Zedruu).
  if (operation === "change-control" && (subject === "opponent" || subject === "any")) {
    const opponentGainsControl =
      /\b(?:an\s+opponent|target\s+opponent|each\s+(?:chosen\s+)?opponent|chosen\s+opponent|that\s+player)\s+gains?\s+control\b/i.test(
        statement,
      );
    const controllerStealsOrExchanges = /\byou\s+gain\s+control\b|\bexchange\s+control\b/i.test(
      statement,
    );
    if (
      !context?.isSelfOnlyControlChange &&
      (!opponentGainsControl || controllerStealsOrExchanges)
    ) {
      return [{ role: "interaction", subRole: "theft-control" }];
    }
  }

  if (INTERACTION_OPS.has(operation) && (subject === "opponent" || subject === "any")) {
    if (operation === "counter") {
      // Ward / self-targeted triggered counter ("Whenever this permanent becomes the target... counter unless pays {N}")
      // is innate self-protection, NOT a counterspell or global stax lock.
      if (context?.isWardOrSelfTargetCounter) return [];
      return context?.isTriggeredCastCounter
        ? [{ role: "interaction", subRole: "stax-lock" }]
        : [{ role: "interaction", subRole: "counterspell" }];
    }
    if (operation === "goad") {
      // Goad is tracked distinctly as `goad-control` in RoleTaxonomyV3, not as a Stax/Tax/Cast Lock piece.
      return [];
    }
    if (
      operation === "attack-restriction" ||
      operation === "block-restriction" ||
      operation === "cast-restriction" ||
      operation === "draw-restriction" ||
      operation === "activation-restriction"
    ) {
      // Self-only restrictions (e.g. Alexios "can't attack its owner", Juggernaut, Slicer) are NOT stax locks.
      if (context?.isSelfOnlyRestriction) return [];
      // Offensive evasion grants ("can't be blocked" / "cannot be blocked", e.g. The Black Gate, Midnight Pathlighter)
      // are combat evasion, NEVER stax/lock pieces.
      if (/\bcan(?:not|'t)\s+be\s+blocked\b/i.test(statement)) {
        return [];
      }
      // Offensive own-token / self forced-attack clauses (Encore, Myriad, Decayed, Blitz:
      // "Each token copy attacks that opponent this turn if able") are NOT defensive stax locks.
      if (
        operation === "attack-restriction" &&
        (/\b(?:token|copy|copies|this\s+creature|it)\b[^.\n]*\battacks?\b[^.\n]*\bif\s+able\b/i.test(
          statement,
        ) ||
          /^(?:encore|myriad)\b/i.test(context?.sourceLineText?.trim() ?? ""))
      ) {
        return [];
      }
      // Combat-trick / lure blocking requirements ("blocks ... this turn/combat if able", e.g. Domineering Will, Fighter Class)
      // are NOT persistent stax/lock pieces.
      if (
        operation === "block-restriction" &&
        /\bblocks?\b[^.\n]*\bthis\s+(?:turn|combat)\s+if\s+able\b/i.test(statement) &&
        !/\bcan['’]t\s+block\b|\bunless\b/i.test(statement)
      ) {
        return [];
      }
      return [{ role: "interaction", subRole: "stax-lock" }];
    }
    if (operation === "discard") {
      // Symmetrical wheel effects (discard hand + draw cards in the same ability) are card draw/wheels, not single-target removal.
      if (
        context?.abilityHasDraw ||
        /\bdiscards?\s+(?:their|all\s+cards\s+in\s+their)\s+hand\b/i.test(statement)
      ) {
        return [];
      }
      return [];
    }
    if (operation === "exile-linked") {
      if (zones.length > 0 && zones.every((z) => z === "library")) return [];
      // Self-imprint spell-copy artifacts (e.g., Spellweaver Helix) exile sorceries to copy them, not as graveyard hate.
      if (context?.cardHasCopyOrCastFromLinked) return [];
      if (zones.includes("graveyard")) return [{ role: "interaction", subRole: "graveyard-hate" }];
    }
    const massSacrificeWipe =
      operation === "sacrifice" &&
      /\beach\s+player\s+sacrifices?\s+(?:[2-9]|\d{2,}|two|three|four|five|six|seven|eight|nine|ten|thirteen|all|half)\b/i.test(
        statement,
      );
    const wipe = BOARD_WIPE_RX.test(statement) || massSacrificeWipe;
    return [{ role: "interaction", subRole: wipe ? "board-wipe" : "single-removal" }];
  }

  return [];
}

function abilityPattern(
  ability: {
    kind: string;
    costs?: ReadonlyArray<{ kind?: string; queryKey?: string }>;
    queries?: ReadonlyArray<{
      queryKey?: string;
      kind: string;
      selection?: string;
      objects?: unknown;
    }>;
  },
  sourceLineText: string,
  cardName: string,
): z.infer<typeof patternKind> {
  if (ability.kind !== "activated") {
    return (
      ({ spell: "per-cast", triggered: "per-trigger", static: "continuous" } as const)[
        ability.kind as "spell" | "triggered" | "static"
      ] ?? "continuous"
    );
  }
  return abilityConsumesSelf(ability, sourceLineText, cardName) ? "consumes-source" : "activation";
}

function isRepeatableRole(
  pattern: z.infer<typeof patternKind>,
  cardTypes: readonly string[],
  isOneShot = false,
): boolean {
  if (isOneShot) return false;
  if (pattern === "per-trigger" || pattern === "activation" || pattern === "continuous")
    return true;
  if (pattern === "per-cast")
    return !cardTypes.includes("Instant") && !cardTypes.includes("Sorcery");
  return false;
}

const BASIC_LAND_SUBTYPE_SET = new Set(["Plains", "Island", "Swamp", "Mountain", "Forest"]);
const LAND_ONLY_SUBTYPE_SET = new Set([
  "Plains",
  "Island",
  "Swamp",
  "Mountain",
  "Forest",
  "Gate",
  "Desert",
  "Cave",
  "Lair",
  "Locus",
  "Mine",
  "Power-Plant",
  "Tower",
  "Urza's",
  "Sphere",
  "Planet",
  "Town",
]);

function selectorOnlyBasicOrBasicSubtypes(ast: SelectorAst | undefined): boolean {
  if (!ast || ast.anyOf.length === 0) return false;
  return ast.anyOf.every((branch) =>
    branch.allOf.some(
      (p) =>
        (p.kind === "supertype" && (p.operator ?? "is") === "is" && p.value === "Basic") ||
        (p.kind === "subtype" &&
          (p.operator ?? "is") === "is" &&
          BASIC_LAND_SUBTYPE_SET.has(String(p.value))),
    ),
  );
}

function selectorOnlyLands(ast: SelectorAst | undefined): boolean {
  if (!ast || ast.anyOf.length === 0) return false;
  return ast.anyOf.every((branch) =>
    branch.allOf.some(
      (p) =>
        (p.kind === "card-type" && (p.operator ?? "is") === "is" && p.value === "Land") ||
        (p.kind === "subtype" &&
          (p.operator ?? "is") === "is" &&
          LAND_ONLY_SUBTYPE_SET.has(String(p.value))),
    ),
  );
}

const PURE_BASIC_OR_TYPED_LAND_SEARCH_RX =
  /\bsearch\s+your\s+library\s+for\s+(?:up\s+to\s+(?:two|three|four|x|\d+)\s+|a|an)?\s*(?:basic\s+land|(?:basic\s+)?(?:Plains|Island|Swamp|Mountain|Forest)(?:\s*(?:,|or|and)\s*(?:a\s+|an\s+)?(?:Plains|Island|Swamp|Mountain|Forest))*)\s+cards?\b/i;

function estimateLandsToBattlefield(
  abilityFullText: string,
  frontOracleText: string,
  instruction: { placements?: ReadonlyArray<{ to?: string }>; queryKeys?: readonly string[] },
): number {
  const combined = `${abilityFullText} ${frontOracleText}`;
  // Explicit 1-to-battlefield + 1-to-hand split (Kodama's Reach, Cultivate) -> 1 land to battlefield.
  if (
    /\bput\s+one\s+onto\s+the\s+battlefield\b[^.\n]*\band\s+the\s+other\s+into\s+your\s+hand\b/i.test(
      combined,
    )
  ) {
    return 1;
  }
  if (instruction.placements && instruction.placements.length > 0) {
    const bfCount = instruction.placements.filter((p) => p.to === "battlefield").length;
    if (bfCount > 0) return bfCount;
  }
  // Distinct named pair to battlefield (Krosan Verge: "a Forest card and a Plains card, put them onto the battlefield").
  if (
    /\ba\s+(?:Plains|Island|Swamp|Mountain|Forest)\s+card\s+and\s+a\s+(?:Plains|Island|Swamp|Mountain|Forest)\s+card\b[^.\n]*\bonto\s+the\s+battlefield\b/i.test(
      combined,
    )
  ) {
    return 2;
  }
  if (
    /\b(?:two|up to two)\b[^.\n]*\bonto\s+the\s+battlefield\b|\bput\s+(?:two|both|up to two|them)\b[^.\n]*\bonto\s+the\s+battlefield\b/i.test(
      combined,
    )
  ) {
    return 2;
  }
  return 1;
}

const SUBTYPE_TO_COLOR: Readonly<Record<string, ManaColor>> = {
  Plains: "W",
  Island: "U",
  Swamp: "B",
  Mountain: "R",
  Forest: "G",
};

function selectorMatchesLand(ast: SelectorAst | undefined): boolean {
  if (!ast || ast.anyOf.length === 0) return false;
  return ast.anyOf.some((b) =>
    b.allOf.some(
      (p) =>
        (p.kind === "card-type" && p.value === "Land") ||
        (p.kind === "subtype" &&
          ["Plains", "Island", "Swamp", "Mountain", "Forest", "Gate"].includes(String(p.value))),
    ),
  );
}

function querySearchesLand(
  queries: ReadonlyArray<{ kind: string; objects?: unknown }>,
  instruction?: { objects?: unknown },
): boolean {
  if (
    queries.some(
      (q) => q.kind === "objects" && selectorMatchesLand(q.objects as SelectorAst | undefined),
    )
  ) {
    return true;
  }
  return Boolean(
    instruction &&
    "objects" in instruction &&
    selectorMatchesLand(instruction.objects as SelectorAst | undefined),
  );
}

export type BasicExtractedStageV2 = {
  drawPaymentScopes?: "DrawTriggerFactors@2";
  drawTriggerOpportunities?: "DrawTriggerOpportunityPolicy@1";
  protectionAttachmentReferences?: "ProtectionAttachmentProjectionPolicy@1";
  drawChoiceReferences?: "PerCardDrawChoicePolicy@1";
  searchPoolInterpretation?: "SearchPoolInterpretation@1";
  tutorUseFacts?: ReturnType<typeof projectTutorUseFacts>;
  drawTriggerFactors?:
    | ReturnType<typeof projectDrawTriggerFactors>
    | ReturnType<typeof projectDrawTriggerFactorsV2>
    | ReturnType<typeof projectDrawTriggerFactorsV3>
    | ReturnType<typeof projectDrawTriggerFactorsV4>;
  drawScalingReferences?: ReturnType<typeof projectDrawScalingReferences>;
  conditionalInteractionModes?: ReturnType<typeof projectInteractionModes>;
  lifecycleRoleModes?: ReturnType<typeof projectLifecycleRoleModes>;
  stackInteractionModes?: ReturnType<typeof projectStackInteractionModes>;
  resourceAccessModes?: ReturnType<typeof projectResourceAccessModes>;
  topLibraryAccessModes?: ReturnType<typeof projectTopLibraryAccessModes>;
  staticCharacteristics: z.infer<typeof staticCharacteristicsV2Schema>;
  capabilityFeatures:
    | z.infer<typeof basicCapabilityFeaturesV2Schema>
    | z.infer<typeof basicCapabilityFeaturesV4Schema>;
  staticSearchPools: BoundSearchPoolInput[];
  producerInputs: ManaProducerInput[];
  costReductionInputs: ManaCostReductionInput[];
  battlefieldColorFixers: ManaBattlefieldColorFixerInput[];
  entryUntappers: ManaEntryUntapperHint[];
  earlyDrawInputs: ManaEarlyDrawInput[];
  effectiveSubtypesByOracle: Map<string, string[]>;
};

/**
 * Pure deterministic stage (`B-01@2.0.0`) extracting static characteristics, generic capability projections,
 * roles, deduplicated mana/ramp producers, deck-wide cost reductions, battlefield color fixers, and search pools.
 */
type BasicStageInput = {
  snapshot: ResolvedDeckSnapshot;
  cardFacts: CardFactProfile[];
  intrinsicCapabilities: IntrinsicCapabilitySet;
  semanticDependenciesBySource: Record<string, unknown>;
};
export function extractBasicStageV2(
  input: BasicStageInput,
): BasicExtractedStageV2 & { capabilityFeatures: z.infer<typeof basicCapabilityFeaturesV2Schema> };
export function extractBasicStageV2(
  input: BasicStageInput,
  drawPolicy:
    | "legacy"
    | "bound-hand-draw"
    | "bound-library-access"
    | "bound-stack-interactions"
    | "bound-lifecycle-roles"
    | "bound-conditional-roles"
    | "bound-draw-scaling"
    | "bound-draw-triggers"
    | "bound-tutor-facts"
    | "bound-tutor-targets"
    | "bound-draw-payments"
    | "bound-draw-opportunities"
    | "bound-draw-choices"
    | "bound-protection-equipment",
): BasicExtractedStageV2;
export function extractBasicStageV2(
  input: BasicStageInput,
  drawPolicy:
    | "legacy"
    | "bound-hand-draw"
    | "bound-library-access"
    | "bound-stack-interactions"
    | "bound-lifecycle-roles"
    | "bound-conditional-roles"
    | "bound-draw-scaling"
    | "bound-draw-triggers"
    | "bound-tutor-facts"
    | "bound-tutor-targets"
    | "bound-draw-payments"
    | "bound-draw-opportunities"
    | "bound-draw-choices"
    | "bound-protection-equipment" = "legacy",
): BasicExtractedStageV2 {
  const protectionAttachmentReferences = drawPolicy === "bound-protection-equipment";
  if (protectionAttachmentReferences) drawPolicy = "bound-draw-choices";
  const staticCharacteristics = projectStaticCharacteristicsV2(
    input.cardFacts,
    input.intrinsicCapabilities.cards,
    input.semanticDependenciesBySource,
  );

  // Merge intrinsic CDA subtypes onto front face for search pool evaluation.
  const effectiveFacts = input.cardFacts.map((fact) => {
    const intrinsicRow = staticCharacteristics.intrinsic.cards.find(
      (r) => r.oracleId === fact.oracleId && r.zone === fact.zone,
    );
    if (!intrinsicRow) return fact;
    return {
      ...fact,
      faces: fact.faces.map((face) =>
        face.faceIndex === 0 ? { ...face, subtypes: [...intrinsicRow.subtypes] } : face,
      ),
    };
  });

  const factsById = new Map(effectiveFacts.map((f) => [f.oracleId, f]));
  const intrinsicFactsById = new Map(
    collectIntrinsicFacts(input.cardFacts).map((f) => [f.oracleId, f]),
  );
  const projections = input.intrinsicCapabilities.cards.map((card) => {
    const intrinsic = intrinsicFactsById.get(card.oracleId);
    if (!intrinsic) throw new Error(`Missing intrinsic facts for capability ${card.oracleId}.`);
    return projectCardCapabilitiesV2({ facts: intrinsic, card });
  });

  const deckIdentityColors = [
    ...new Set(input.snapshot.commanders.flatMap((c) => c.colorIdentity)),
  ].filter((c): c is ManaColor => ["W", "U", "B", "R", "G"].includes(c));
  const fallbackRampColors: ManaColor[] =
    deckIdentityColors.length > 0 ? deckIdentityColors : ["C"];
  const commanderFacts = effectiveFacts.filter((f) => f.zone === "command");
  const commanderMaxManaValue =
    commanderFacts.length > 0 ? Math.max(...commanderFacts.map((f) => f.manaValue)) : undefined;

  const roles: z.infer<typeof basicRoleEntryV2Schema>[] = [];
  const replacementDrawIds = new Set<string>();
  const producerByOracle = new Map<
    string,
    z.infer<typeof basicCapabilityFeaturesV2Schema>["manaProducers"][number]
  >();
  const upsertProducer = (
    entry: z.infer<typeof basicCapabilityFeaturesV2Schema>["manaProducers"][number],
  ) => {
    const prev = producerByOracle.get(entry.oracleId);
    if (!prev) {
      producerByOracle.set(entry.oracleId, entry);
      return;
    }
    const mergedColors = [
      ...new Set([...prev.producedColors, ...entry.producedColors]),
    ] as ManaColor[];
    producerByOracle.set(entry.oracleId, {
      ...prev,
      producedColors: mergedColors,
      netManaAmount: Math.max(prev.netManaAmount, entry.netManaAmount),
      consumesSource: prev.consumesSource && entry.consumesSource,
    });
  };

  const entryUntappers: ManaEntryUntapperHint[] = [];
  const costReductionByOracle = new Map<
    string,
    z.infer<typeof basicCapabilityFeaturesV2Schema>["costReductions"][number]
  >();
  const staticSearchPools: BoundSearchPoolInput[] = [];
  const earlyDrawByOracle = new Map<string, ManaEarlyDrawInput>();

  const cleanAstStatementTokens = (raw: string): string =>
    raw
      .replace(/\s*\((?:[qv]\d+(?:\s*\/\s*[qv]\d+)*)\)/gi, "")
      .replace(/\bchosen\s+in\s+a\d+\b/gi, "chosen as it enters")
      .replace(/\s{2,}/g, " ")
      .trim();

  const refineSearchPoolByQualifier = (
    candidates: readonly CardFactProfile[],
    qualifier: string | null,
    sourceFact?: CardFactProfile,
    selector?: SelectorAst,
  ): { filtered: CardFactProfile[]; refinedExact: boolean } => {
    if (!qualifier) return { filtered: [...candidates], refinedExact: false };
    if (
      [
        "bound-tutor-targets",
        "bound-draw-payments",
        "bound-draw-opportunities",
        "bound-draw-choices",
      ].includes(drawPolicy) &&
      isNonrestrictingSearchQualifier(qualifier, selector)
    )
      return { filtered: [...candidates], refinedExact: true };
    if (drawPolicy !== "legacy" && isDescriptiveSearchQualifier(qualifier)) {
      return { filtered: [...candidates], refinedExact: true };
    }
    const cleanedQ = cleanAstStatementTokens(qualifier);
    const qLower = cleanedQ.toLowerCase();
    // Exact named-card searches (e.g. Kassandra, Eagle Bearer -> "a card named The Spear of Leonidas",
    // Gisela / Bruna / Squad / Partners With).
    const namedMatch =
      /\b(?:card|creature|artifact|enchantment|land|planeswalker)\s+named\s+([^.,;]+?)(?:\s+(?:in|from|and|onto|into|to)\b|$)/i.exec(
        cleanedQ,
      );
    if (namedMatch) {
      const targetName = namedMatch[1].trim().toLowerCase();
      const filtered = candidates.filter(
        (c) =>
          c.name.toLowerCase() === targetName ||
          c.faces.some((f) => f.name.toLowerCase() === targetName),
      );
      return { filtered, refinedExact: true };
    }
    // Transmute & same-MV searches (e.g. Netherborn Phalanx: "with the same mana value as this discarded card").
    // Must run BEFORE the dynamic "discarded" short-circuit below!
    if (
      sourceFact &&
      /\bsame\s+mana\s+value\s+as\s+(?:this|the)\s+(?:discarded\s+)?card\b/i.test(qLower)
    ) {
      const targetMv = sourceFact.manaValue;
      return { filtered: candidates.filter((c) => c.manaValue === targetMv), refinedExact: true };
    }
    // Keyword-restricted searches (e.g. Quiet Speculation "with flashback", Cycling, Madness, Mutate, Storm, Kicker, Buyback, Morph, Suspend)
    // Must match actual card keywords or standalone keyword ability lines, NEVER prose mentioning "cards with flashback" / "gain flashback".
    const kwMatch =
      /\bwith\s+(flashback|cycling|madness|mutate|storm|cascade|kicker|buyback|morph|suspend|rebound|overload|foretell|plot|adventure|escape|delve|convoke|affinity)\b/i.exec(
        qLower,
      );
    if (kwMatch) {
      const kw = kwMatch[1].toLowerCase();
      const standaloneKwRx = new RegExp(
        `(?:^|\\n)\\s*${escapeRegExp(kw)}(?:\\s*(?:\\{|\\d|[—–-]|$))`,
        "i",
      );
      const filtered = candidates.filter(
        (c) =>
          c.keywords.some((k) => k.toLowerCase() === kw) ||
          c.faces.some((f) => standaloneKwRx.test(stripReminderAndQuotes(f.oracleText ?? ""))),
      );
      return { filtered, refinedExact: true };
    }
    // Dynamic sacrificed-creature / variable-offset MV searches (e.g. Birthing Pod, Prime Speaker Vannifar,
    // Neoform: "mana value equal to 1 plus the sacrificed creature's mana value") must NOT be misparsed
    // as literal "mana value equal to 1". Filter only by the guaranteed lower bound (`>= offset`) as a typed upper bound.
    const mvPlusMatch = /\bmana\s+value\s+(?:equal\s+to\s+)?(\d+)\s+plus\b/i.exec(qLower);
    if (mvPlusMatch) {
      const minMv = Number(mvPlusMatch[1]);
      return { filtered: candidates.filter((c) => c.manaValue >= minMv), refinedExact: false };
    }
    if (/\bmana\s+value\b[^,.\n]*\b(?:plus|minus|sacrificed|exiled|discarded|x)\b/i.test(qLower)) {
      return { filtered: [...candidates], refinedExact: false };
    }
    const mvMax = /\bmana\s+value\s+(\d+)\s+or\s+less\b/i.exec(qLower);
    if (mvMax) {
      const cap = Number(mvMax[1]);
      return { filtered: candidates.filter((c) => c.manaValue <= cap), refinedExact: false };
    }
    const mvExact =
      /\bmana\s+value\s+(?:equal\s+to\s+)?(\d+)\b(?!\s+(?:or|plus|minus|more|less\s+than|greater\s+than)\b|\s*[+\-])/i.exec(
        qLower,
      );
    if (mvExact) {
      const exact = Number(mvExact[1]);
      return { filtered: candidates.filter((c) => c.manaValue === exact), refinedExact: false };
    }
    const powerMax = /\bpower\s+(\d+)\s+or\s+less\b/i.exec(qLower);
    if (powerMax) {
      const cap = Number(powerMax[1]);
      return {
        filtered: candidates.filter((c) => {
          const p = c.faces[0]?.power;
          if (p == null) return false;
          const n = Number(p);
          return Number.isFinite(n) && n <= cap;
        }),
        refinedExact: true,
      };
    }
    const toughnessMax = /\btoughness\s+(\d+)\s+or\s+less\b/i.exec(qLower);
    if (toughnessMax) {
      const cap = Number(toughnessMax[1]);
      return {
        filtered: candidates.filter((c) => {
          const t = c.faces[0]?.toughness;
          if (t == null) return false;
          const n = Number(t);
          return Number.isFinite(n) && n <= cap;
        }),
        refinedExact: true,
      };
    }
    return { filtered: [...candidates], refinedExact: false };
  };

  const totalCounts = new Map<
    z.infer<typeof roleKind>,
    Map<string, { qty: number; repeatable: boolean }>
  >();
  let expressionsCount = 0;
  let unprojectedCount = 0;

  for (const [cardIdx, projected] of projections.entries()) {
    const fact = factsById.get(projected.oracleId)!;
    const card = input.intrinsicCapabilities.cards[cardIdx];
    expressionsCount += projected.expressions.length;
    unprojectedCount += projected.coverage.filter((c) => c.status === "unprojected").length;

    const cardHasCopyOrCastFromLinked = card.profile.abilities.some(
      (ab) =>
        "instructions" in ab &&
        ab.instructions.some((inst) => {
          const op = "operation" in inst ? inst.operation : inst.kind;
          return op === "copy-spell" || op === "cast-permission";
        }) &&
        "queries" in ab &&
        ab.queries.some((q) => q.kind === "objects" && q.location?.kind === "linked-group"),
    );

    for (const expr of projected.expressions) {
      if (
        expr.kind === "entry-replacement" &&
        "sourceWindow" in expr &&
        expr.sourceWindow === "already-on-battlefield"
      ) {
        entryUntappers.push({
          oracleId: fact.oracleId,
          selectorKind: (expr.selector as { kind: "land" | "gate" }).kind,
        });
      }
      if (
        expr.kind === "cost-reduction" &&
        "genericAmount" in expr &&
        typeof expr.genericAmount === "number" &&
        expr.genericAmount > 0
      ) {
        if ("isSelfOnly" in expr && expr.isSelfOnly === true) continue;
        const defId = expr.evidence.definitionId;
        const abilityIdx = projected.abilities.findIndex((a) => a.definitionId === defId);
        const ability = abilityIdx >= 0 ? card.profile.abilities[abilityIdx] : undefined;
        const qKey =
          "spellQueryKey" in expr && typeof expr.spellQueryKey === "string"
            ? expr.spellQueryKey
            : null;
        const query =
          ability && "queries" in ability && qKey
            ? ability.queries.find((q) => q.queryKey === qKey && q.kind === "objects")
            : undefined;
        const rawStmt = "statement" in expr ? String(expr.statement) : "Cost reduction";
        const stmt = cleanAstStatementTokens(rawStmt);
        const qualText = `${rawStmt} ${query && "qualifier" in query ? String(query.qualifier ?? "") : ""}`;
        let matchedFacts = effectiveFacts
          .filter(
            (cand) => cand.oracleId !== fact.oracleId && !cand.faces[0].cardTypes.includes("Land"),
          )
          .filter((cand) => {
            if (query && "objects" in query && query.objects) {
              return (
                matchesSelectorOnCard(query.objects as SelectorAst, cand, {
                  sourceOracleId: fact.oracleId,
                  zone: "stack",
                  commanderMaxManaValue,
                }) === true
              );
            }
            const types = cand.faces[0]?.cardTypes ?? [];
            if (/\benchantment spells?\b/i.test(stmt)) return types.includes("Enchantment");
            if (/\binstant and sorcery spells?\b/i.test(stmt))
              return types.includes("Instant") || types.includes("Sorcery");
            if (/\bartifact spells?\b/i.test(stmt)) return types.includes("Artifact");
            if (/\bcreature spells?\b/i.test(stmt)) return types.includes("Creature");
            return false;
          });

        // Singleton-aware scoping for "same name as that spell in your graveyard" (e.g. Locket of Yesterdays):
        // only cards with >= 2 copies in the deck can ever have another same-named copy in your graveyard.
        if (/\bsame\s+name\s+as\s+that\s+spell\s+in\s+your\s+graveyard\b/i.test(qualText)) {
          matchedFacts = matchedFacts.filter((cand) => cand.quantity >= 2);
        }
        // Single-chosen-card-type reducers (e.g. Cloud Key): match only the deck's single largest eligible card type.
        else if (
          /\b(?:of\s+the\s+chosen\s+(?:card\s+)?type|card\s+type\s+chosen)\b/i.test(qualText)
        ) {
          const candidateTypes = ["Artifact", "Creature", "Enchantment", "Instant", "Sorcery"];
          let bestType: string | null = null;
          let bestCopies = 0;
          for (const ct of candidateTypes) {
            const copies = matchedFacts
              .filter((cand) => cand.faces[0]?.cardTypes.includes(ct))
              .reduce((sum, cand) => sum + cand.quantity, 0);
            if (copies > bestCopies) {
              bestCopies = copies;
              bestType = ct;
            }
          }
          if (bestType) {
            matchedFacts = matchedFacts.filter((cand) =>
              cand.faces[0]?.cardTypes.includes(bestType!),
            );
          }
        }

        const matchingOracleIds = matchedFacts.map((cand) => cand.oracleId);
        if (matchingOracleIds.length === 0) continue;
        // Deduplicate cost reducers by oracleId (e.g. Ral front static + back +1 loyalty should not double-count Ral).
        const prevRed = costReductionByOracle.get(fact.oracleId);
        if (
          !prevRed ||
          expr.genericAmount > prevRed.genericAmount ||
          matchingOracleIds.length > prevRed.matchingOracleIds.length
        ) {
          costReductionByOracle.set(fact.oracleId, {
            oracleId: fact.oracleId,
            quantity: fact.quantity,
            manaValue: fact.manaValue,
            genericAmount: expr.genericAmount,
            matchingOracleIds,
            statement: stmt,
          });
        }
      }
    }

    const frontFace = fact.faces[0];
    const frontOracleText = frontFace?.oracleText ?? "";
    for (const [abIdx, ability] of card.profile.abilities.entries()) {
      const origin = projected.abilities[abIdx];
      if (!("instructions" in ability)) continue;
      const abilityFace = fact.faces[origin.faceIndex] ?? frontFace;
      const faceTypes = abilityFace?.cardTypes ?? frontFace.cardTypes;
      const faceSubtypes = abilityFace?.subtypes ?? frontFace.subtypes;
      const originLineIndexes =
        "origin" in ability && ability.origin && "lineIndexes" in ability.origin
          ? (ability.origin.lineIndexes as readonly number[])
          : [];
      const sourceLineText =
        originLineIndexes
          .map((idx) => abilityFace?.abilityLines.find((l) => l.lineIndex === idx)?.text ?? "")
          .filter(Boolean)
          .join("\n") || frontOracleText;

      const abilityWithMeta = ability as {
        kind: string;
        costs?: ReadonlyArray<{ kind?: string; queryKey?: string }>;
        events?: ReadonlyArray<{ kind: string; statement: string; queryKeys: readonly string[] }>;
        queries?: ReadonlyArray<{
          queryKey: string;
          kind: string;
          selection?: string;
          qualifier?: string | null;
          objects?: unknown;
          location?: { kind: string; zone?: string; zones?: string[] };
        }>;
        functionScope?: { kind: string; zones?: readonly string[] };
      };
      const pattern = abilityPattern(abilityWithMeta, sourceLineText, fact.name);
      const isLand = faceTypes.includes("Land");
      const isOneShotSelfEtb = isOneShotSelfEtbAbility(abilityWithMeta, fact.name);
      const isOneShot = isOneShotTriggeredOrLimitedAbility(
        abilityWithMeta,
        fact.name,
        faceSubtypes,
        sourceLineText,
        frontOracleText,
      );
      const repeatable = isRepeatableRole(pattern, faceTypes, isOneShot);
      const activationManaCost =
        ability.kind === "activated" ? extractActivationManaCost(sourceLineText) : 0;
      const handDrawMode =
        drawPolicy !== "legacy" && ability.kind === "activated"
          ? projectHandDrawMode(ability)
          : null;
      const abilityHasSearch = ability.instructions.some(
        (inst) => ("operation" in inst ? inst.operation : inst.kind) === "search",
      );
      const abilityHasDraw = ability.instructions.some(
        (inst) => ("operation" in inst ? inst.operation : inst.kind) === "draw",
      );
      const hasSelfSacOrDiscardCost = abilityConsumesSelf(
        abilityWithMeta,
        sourceLineText,
        fact.name,
      );
      const hasSelfReturnCost = abilityReturnsSelfToHand(
        abilityWithMeta,
        sourceLineText,
        fact.name,
      );
      const isHandOnlyActivation =
        ability.kind === "activated" &&
        (/^(?:Channel|(?:Basic\s+land|[A-Za-z]*)cycling)\b/i.test(sourceLineText.trim()) ||
          /\b(?:exile|discard)\s+[^:.\n]*\bfrom\s+your\s+hand\b/i.test(
            stripReminderAndQuotes(sourceLineText),
          ) ||
          Boolean(
            abilityWithMeta.functionScope?.kind === "zones" &&
            abilityWithMeta.functionScope.zones?.includes("hand") &&
            !abilityWithMeta.functionScope.zones?.includes("battlefield"),
          ) ||
          Boolean(
            (abilityWithMeta.queries?.length ?? 0) > 0 &&
            abilityWithMeta.queries?.every(
              (q) =>
                q.kind === "objects" && q.location?.kind === "zone" && q.location.zone === "hand",
            ),
          ));
      const isTriggeredCastCounter =
        ability.kind === "triggered" &&
        Boolean(abilityWithMeta.events?.some((e) => e.kind === "spell-cast"));
      const abilityStatementsJoined = ability.instructions
        .map((i) => ("statement" in i ? i.statement : ""))
        .join(" ");
      const isWardOrSelfTargetCounter =
        ability.kind === "triggered" &&
        (/\bward(?:\s*[\{—–-]|\s+\d|\b)/i.test(`${sourceLineText} ${abilityStatementsJoined}`) ||
          (Boolean(
            abilityWithMeta.events?.some(
              (e) =>
                e.kind === "becomes-target" || /\bbecomes?\s+the\s+target\b/i.test(e.statement),
            ),
          ) &&
            /\bunless\s+(?:that\s+player|that\s+opponent|its\s+controller|the\s+opponent)\s+pays?\b/i.test(
              abilityStatementsJoined,
            )));
      const abilityExilesOwnLibrary = ability.instructions.some((inst) => {
        const op = "operation" in inst ? inst.operation : inst.kind;
        const st = "statement" in inst ? inst.statement : "";
        if (op !== "move-zone" && op !== "exile-linked") return false;
        const iKeys = "queryKeys" in inst ? (inst.queryKeys as readonly string[]) : [];
        const iQueries =
          "queries" in ability ? ability.queries.filter((q) => iKeys.includes(q.queryKey)) : [];
        const fromOpponentLib =
          iQueries.some(
            (q) =>
              q.kind === "objects" &&
              [
                "opponent",
                "each-opponent",
                "target-opponent",
                "target-controller",
                "event-player",
              ].includes(String(q.perspective ?? "")),
          ) || /\b(?:opponent['’]s|that\s+player['’]s)\s+library\b/i.test(st);
        if (fromOpponentLib) return false;
        const fromOwnLib =
          iQueries.some(
            (q) =>
              q.kind === "objects" &&
              q.perspective === "you" &&
              q.location &&
              (q.location.kind === "zone"
                ? q.location.zone === "library"
                : q.location.kind === "zones" && q.location.zones.includes("library")),
          ) || /\byour\s+library\b/i.test(st);
        return fromOwnLib && /\bexile\b/i.test(st);
      });
      const isTransformedMinusLoyalty =
        fact.layout === "transform" &&
        origin.faceIndex > 0 &&
        /^\[?[-\u2212]\d+\]?:/.test(sourceLineText.trim());
      const abilityFaceMv =
        fact.layout === "split" && abilityFace?.manaCost
          ? parseManaSymbolsMv(abilityFace.manaCost)
          : fact.manaValue;
      const impendingMatch = /\bimpending\s+\d+\s*[—–-]\s*((?:\{[^}]+\})+)/i.exec(
        stripReminderAndQuotes(abilityFace?.oracleText ?? frontOracleText),
      );
      const impendingMv = impendingMatch ? parseManaSymbolsMv(impendingMatch[1]) : null;
      const effectiveAbilityMv =
        impendingMv !== null ? Math.min(abilityFaceMv, impendingMv) : abilityFaceMv;

      const abilityHasLandToBattlefield = ability.instructions.some((inst) => {
        const instPlacements =
          "placements" in inst ? (inst.placements as ReadonlyArray<{ to?: string }>) : undefined;
        const instStmt = "statement" in inst ? inst.statement : "";
        return Boolean(
          instPlacements?.some((p) => p.to === "battlefield") ||
          /\bonto the battlefield\b/i.test(instStmt),
        );
      });
      const abilityFullText = ability.instructions
        .map((inst) => ("statement" in inst ? inst.statement : ""))
        .join(" ");

      for (const [clauseIdx, instruction] of ability.instructions.entries()) {
        const operation = "operation" in instruction ? instruction.operation : instruction.kind;
        const queryKeys = "queryKeys" in instruction ? instruction.queryKeys : [];
        const queries =
          "queries" in ability ? ability.queries.filter((q) => queryKeys.includes(q.queryKey)) : [];
        const statement = "statement" in instruction ? instruction.statement : "";
        const locator = `${origin.pointer}/instructions/${clauseIdx}`;
        const zones = [
          ...new Set(
            queries.flatMap((q) =>
              q.kind !== "objects"
                ? []
                : extractLocationZones(
                    q.location as
                      { kind: string; zone?: string; zones?: readonly string[] } | undefined,
                  ),
            ),
          ),
        ];
        const subject = inferSubject(operation, queries, statement);
        const placements =
          "placements" in instruction
            ? (instruction.placements as ReadonlyArray<{ to?: string }>)
            : undefined;
        const isSelfCostRed =
          operation === "cost-reduction" && isSelfOnlyCostReduction(statement, queries);
        const isSelfSac = operation === "sacrifice" && isSelfOnlySacrifice(statement, queries);
        const isSelfUncounterable =
          operation === "uncounterable" && isSelfOnlyUncounterable(statement, queries);
        const cardShortName = fact.name.split("//")[0].trim();
        const grantsToOthersOrPlayer =
          /\b(?:other\s+permanents|creatures?\s+you\s+control|permanents?\s+you\s+control|enchantments?\s+you\s+control|artifacts?\s+you\s+control|target\s+(?:creature|permanent)|you\s+(?:have|gain)\s+(?:hexproof|shroud|protection))\b/i.test(
            `${statement} ${sourceLineText}`,
          );
        const isStandaloneSelfProtectionLine =
          /^(?:hexproof|shroud|indestructible|protection\s+from\b|ward\b)/i.test(
            sourceLineText.trim(),
          ) && !grantsToOthersOrPlayer;
        const isSelfOnlyProtection =
          (operation === "grant-keyword" || operation === "change-characteristics") &&
          (isStandaloneSelfProtectionLine ||
            (queries.length === 0 && !grantsToOthersOrPlayer) ||
            (queries.length > 0 &&
              queries.every((q) => queryRefersToSource(q)) &&
              !grantsToOthersOrPlayer) ||
            ((/\b(?:this\s+(?:creature|permanent|artifact|enchantment|planeswalker|land|card)|it)\s+(?:has|gains?)\b/i.test(
              statement,
            ) ||
              new RegExp(`\\b${escapeRegExp(cardShortName)}\\s+(?:has|gains?)\\b`, "i").test(
                statement,
              )) &&
              !grantsToOthersOrPlayer));

        // Compute net mana production for nonland add-mana (deducting fixed activation mana cost like Signets {1},{T}: Add {U}{R}).
        let computedNetMana = 0;
        let computedProducedColors: ManaColor[] = fallbackRampColors;
        let isZeroNetMana = false;
        if (operation === "add-mana" && !isLand && "production" in instruction) {
          const prod = instruction.production as {
            kind: string;
            mana?: Partial<Record<ManaColor, number>>;
            options?: ReadonlyArray<Partial<Record<ManaColor, number>>>;
          };
          const cleanedStmt = cleanAstStatementTokens(statement);
          const cardProducedColors = fact.producedMana.filter((c): c is ManaColor =>
            ["W", "U", "B", "R", "G", "C"].includes(c),
          );
          computedProducedColors =
            (prod.kind === "fixed" || prod.kind === "scaled-fixed") && prod.mana
              ? Object.entries(prod.mana)
                  .filter(([, v]) => (v ?? 0) > 0)
                  .map(([k]) => k as ManaColor)
              : prod.kind === "colors-among" ||
                  prod.kind === "commander-color-identity" ||
                  prod.kind === "queried-land-mana-types"
                ? deckIdentityColors.length > 0
                  ? [...deckIdentityColors].sort()
                  : ["C"]
                : cardProducedColors.length > 0
                  ? cardProducedColors
                  : fallbackRampColors;
          const isVariableOrDoubler =
            prod.kind === "event-mana-type" ||
            prod.kind === "scaled-fixed" ||
            prod.kind === "colors-among" ||
            /\bfor each\b|\bwhere x is\b|\badditional mana\b|\badds? an additional\b/i.test(
              cleanedStmt,
            );
          const isOpponentHandRitual =
            /\bfor\s+each\s+card\s+in\s+(?:target\s+|an\s+)?opponent['’]s\s+hand\b/i.test(
              cleanedStmt,
            );
          const isStickerVowelBurst = /\bname\s+sticker\b[^.\n]*\bvowel\b/i.test(
            `${cleanedStmt} ${sourceLineText}`,
          );
          const isRepeatableLifeToMana =
            /\bpay\s+\d+\s+life\s*:\s*add\s+\{[WUBRGC]\}/i.test(sourceLineText) &&
            !/\{T\}/i.test(sourceLineText);
          const isPowerScaledMana = /\bwhere\s+x\s+is\s+the\s+greatest\s+power\b/i.test(
            `${cleanedStmt} ${sourceLineText}`,
          );
          const chooseOneMax =
            prod.kind === "choose-one" && Array.isArray(prod.options)
              ? prod.options.reduce((mx: number, opt: Record<string, number | undefined>) => {
                  const optSum = Object.values(opt ?? {}).reduce<number>(
                    (s, v) => s + (typeof v === "number" ? v : 0),
                    0,
                  );
                  return Math.max(mx, optSum);
                }, 0)
              : 0;
          const threeManaText = /\badd\s+three\s+mana\b/i.test(`${cleanedStmt} ${sourceLineText}`);
          const grossMana = isRepeatableLifeToMana
            ? 5
            : isStickerVowelBurst
              ? 4
              : isPowerScaledMana
                ? 4
                : chooseOneMax > 0
                  ? chooseOneMax
                  : threeManaText
                    ? 3
                    : prod.kind === "fixed" && prod.mana
                      ? Object.values(prod.mana).reduce((sum, v) => sum + (v ?? 0), 0)
                      : prod.kind === "colors-among"
                        ? Math.min(3, Math.max(1, deckIdentityColors.length))
                        : isOpponentHandRitual
                          ? 5
                          : isVariableOrDoubler
                            ? 2
                            : 1;
          computedNetMana = Math.max(0, grossMana - activationManaCost);
          isZeroNetMana = computedNetMana <= 0;
        }

        const abilityPutsIntoHand = /\b(?:into|to)\s+(?:your|its\s+owner['’]s)\s+hand\b/i.test(
          `${abilityFullText} ${sourceLineText}`,
        );
        const abilityDeploysTopdeckOnlyToBattlefield =
          (operation === "reveal-until" || operation === "reveal-select") &&
          abilityHasLandToBattlefield &&
          !abilityPutsIntoHand &&
          !/\b(?:on\s+top\s+of\s+your\s+library|scry|surveil|draw)\b/i.test(
            `${abilityFullText} ${sourceLineText}`,
          );

        const revealsOwnLibraryForLand =
          (operation === "reveal-until" || operation === "reveal-select") &&
          abilityHasLandToBattlefield &&
          subject === "controller" &&
          /\bland\s+card/i.test(`${abilityFullText} ${sourceLineText}`) &&
          !/\bcreature\s+card\b/i.test(`${abilityFullText} ${sourceLineText}`);

        const searchesOwnLibraryForLand =
          (operation === "search" &&
            abilityHasLandToBattlefield &&
            querySearchesLand(queries, instruction as { objects?: unknown }) &&
            subject === "controller" &&
            !queries.some(
              (q) =>
                "perspective" in q &&
                (q.perspective === "target-controller" ||
                  q.perspective === "opponent" ||
                  q.perspective === "each-opponent"),
            )) ||
          revealsOwnLibraryForLand;
        const landsToBattlefield = searchesOwnLibraryForLand
          ? estimateLandsToBattlefield(
              abilityFullText,
              sourceLineText,
              instruction as {
                placements?: ReadonlyArray<{ to?: string }>;
                queryKeys?: readonly string[];
              },
            )
          : 0;
        const landReplacesSelf = isLand && (hasSelfSacOrDiscardCost || hasSelfReturnCost);
        const netLandGain = landReplacesSelf
          ? Math.max(0, landsToBattlefield - 1)
          : landsToBattlefield;

        const libraryQueries = queries.filter(
          (q): q is Extract<(typeof queries)[number], { kind: "objects" }> =>
            q.kind === "objects" &&
            extractLocationZones(
              q.location as { kind: string; zone?: string; zones?: readonly string[] } | undefined,
            ).includes("library"),
        );
        const searchAsts: SelectorAst[] = [
          ...libraryQueries
            .map((q) => q.objects as SelectorAst | undefined)
            .filter((a): a is SelectorAst => Boolean(a)),
          ...("objects" in instruction && instruction.objects
            ? [instruction.objects as SelectorAst]
            : []),
        ];
        const textMentionsNonBasicTarget =
          /\b(?:gate|desert|cave|planet|creature|artifact|enchantment|planeswalker|instant|sorcery|nonbasic|any\s+land)\b/i.test(
            sourceLineText,
          );
        const isPureBasicOrTypedLandSearch =
          operation === "search" &&
          ((searchAsts.length > 0 &&
            searchAsts.every((ast) => selectorOnlyBasicOrBasicSubtypes(ast))) ||
            (PURE_BASIC_OR_TYPED_LAND_SEARCH_RX.test(sourceLineText) &&
              !textMentionsNonBasicTarget));
        const tutorSubRole: "nonland-tutor" | "utility-land-tutor" | "entomb-tutor" | null =
          operation !== "search"
            ? null
            : placements?.some((p) => p.to === "graveyard") ||
                (/\binto\s+your\s+graveyard\b/i.test(`${abilityFullText} ${sourceLineText}`) &&
                  !/\binto\s+your\s+hand\b|\bonto\s+the\s+battlefield\b/i.test(
                    `${abilityFullText} ${sourceLineText}`,
                  ))
              ? "entomb-tutor"
              : searchAsts.length > 0 && searchAsts.every((ast) => selectorOnlyLands(ast))
                ? "utility-land-tutor"
                : "nonland-tutor";

        const isFlashGrant =
          operation === "cast-permission" &&
          /\bas\s+though\s+(?:they|it)\s+had\s+flash\b/i.test(`${statement} ${sourceLineText}`);
        const isOpponentLibraryCast =
          (operation === "cast-permission" || operation === "play-permission") &&
          (queries.some(
            (q) =>
              q.kind === "objects" &&
              (q.perspective === "event-player" ||
                q.perspective === "opponent" ||
                q.perspective === "each-opponent"),
          ) ||
            /\bexile\s+the\s+top\s+card\s+of\s+(?:that|each\s+opponent|an\s+opponent|target\s+opponent)/i.test(
              `${abilityFullText} ${sourceLineText}`,
            ));
        const isRoomOrSplitRuleCastPermission =
          operation === "cast-permission" &&
          (/\b(?:either\s+half|split\s+card|room\s+split|castable\s+zone|reminder\s+text|709\.3a)\b/i.test(
            statement,
          ) ||
            (zones.includes("hand") &&
              queries.some((q) => queryRefersToSource(q)) &&
              (fact.layout === "split" || fact.faces.some((f) => f.subtypes.includes("Room")))));
        const isSelfFlashback =
          operation === "cast-permission" &&
          queries.some((q) => queryRefersToSource(q)) &&
          /\bflashback\b/i.test(`${abilityFullText} ${sourceLineText}`);
        const isSelfOnlyGraveyardOrExileReuse =
          (operation === "cast-permission" || operation === "move-zone") &&
          ((queries.length > 0 && queries.every((q) => queryRefersToSource(q))) ||
            /\b(?:plot\s+\{|foretell\s+\{|suspend\s+\d+|cast\s+(?:this\s+(?:card|spell)|it)\s+from\s+(?:exile|your\s+graveyard)|return\s+(?:this\s+card|it)\s+from\s+your\s+graveyard\s+to\s+your\s+hand)\b/i.test(
              `${statement} ${sourceLineText}`,
            )) &&
          !/\b(?:target\s+(?:card|creature|permanent|enchantment|artifact|instant|sorcery)|cards?\s+in\s+your\s+graveyard|other\s+cards?)\b/i.test(
            statement,
          );
        const isTopOfOwnLibraryPlay =
          (operation === "play-permission" || operation === "cast-permission") &&
          (zones.includes("library") ||
            /\bfrom\s+the\s+top\s+of\s+your\s+library\b/i.test(`${statement} ${sourceLineText}`)) &&
          !isOpponentLibraryCast;
        const isSpellCopyRedirect =
          (operation === "choice" || String(operation) === "change-target") &&
          !/\b(?:for\s+(?:target|that)\s+(?:spell|ability)|change\s+(?:a\s+|the\s+)?(?:single\s+)?target\s+of\s+target)\b/i.test(
            statement,
          ) &&
          (/\bfor\s+(?:any\s+of\s+)?the\s+cop(?:y|ies)\b/i.test(statement) ||
            /\bcopy\s+(?:target|this)\s+(?:instant|sorcery|spell)\b/i.test(
              `${abilityFullText} ${sourceLineText}`,
            ));

        const earlierInstructionExiles = ability.instructions
          .slice(0, clauseIdx)
          .some((prevInst) => {
            const pOp = "operation" in prevInst ? prevInst.operation : prevInst.kind;
            const pStmt = "statement" in prevInst ? prevInst.statement : "";
            const pPlacements =
              "placements" in prevInst
                ? (prevInst.placements as ReadonlyArray<{ to?: string }>)
                : undefined;
            return (
              (pOp === "move-zone" || pOp === "exile-linked") &&
              (Boolean(pPlacements?.some((p) => p.to === "exile")) || /\bexile\b/i.test(pStmt))
            );
          });
        const abilityExilesThenReturns =
          earlierInstructionExiles ||
          /\bexile\b[^.\n]*\bthen\s+(?:return|put)\b/i.test(
            `${abilityFullText} ${sourceLineText}`,
          ) ||
          /\bexile\b[^.\n]*\bfrom\s+your\s+hand\b[^.\n]*\bput\b[^.\n]*\bon\s+top\s+of\s+your\s+library\b/i.test(
            `${abilityFullText} ${sourceLineText}`,
          );
        const isSelfOnlyRestriction =
          queries.length > 0 && queries.every((q) => queryRefersToSource(q));
        const hasNonSourceCreatureOrPermTarget = queries.some((q) => {
          if (q.kind !== "objects" || queryRefersToSource(q) || q.selection !== "target")
            return false;
          const ast = q.objects as SelectorAst | undefined;
          if (!ast || ast.anyOf.length === 0) return true;
          return ast.anyOf.some((b) =>
            b.allOf.some(
              (p) =>
                p.kind === "card-type" &&
                ["Creature", "Planeswalker", "Battle"].includes(String(p.value)),
            ),
          );
        });
        const isSelfOnlyControlChange =
          queries.some((q) => queryRefersToSource(q)) &&
          !queries.some((q) => q.kind === "objects" && !queryRefersToSource(q));
        const hasAllObjectSelection = queries.some(
          (q) => q.kind === "objects" && q.selection === "all" && !queryRefersToSource(q),
        );
        const isSelfSourceCastPermission =
          operation === "cast-permission" &&
          queries.length > 0 &&
          queries.every((q) => queryRefersToSource(q));

        const classified = classifyRoleV2(operation, subject, statement, zones, placements, {
          isLand,
          frontOracleText,
          isSelfCostRed,
          isSelfSac,
          isOneShotSelfEtb,
          abilityHasSearch,
          isPureBasicOrTypedLandSearch,
          tutorSubRole,
          isSelfUncounterable,
          isZeroNetMana,
          abilityHasDraw,
          cardHasCopyOrCastFromLinked,
          isTriggeredCastCounter,
          isWardOrSelfTargetCounter,
          isFlashGrant,
          isOpponentLibraryCast,
          isRoomOrSplitRuleCastPermission,
          abilityExilesOwnLibrary,
          isSelfOnlyProtection,
          isSelfOnlyGraveyardOrExileReuse,
          isTopOfOwnLibraryPlay,
          isSpellCopyRedirect,
          sourceLineText,
          abilityExilesThenReturns,
          isSelfOnlyRestriction,
          hasNonSourceCreatureOrPermTarget,
          isSelfOnlyControlChange,
          abilityDeploysTopdeckOnlyToBattlefield,
          hasAllObjectSelection,
          isSelfSourceCastPermission,
        });

        // Land-token creation (e.g. Overlord of the Hauntwoods creating tapped 5-color Everywhere land tokens)
        // and controller Treasure-token creation (e.g. Storm-Kiln Artist, Ragavan, Tavern Scoundrel, Strike It Rich)
        // are genuine mana acceleration — excluding opponent-created Treasures (An Offer You Can't Refuse)
        // and net-negative one-shot cantrip/draw spells (Deadly Dispute: 2 MV + sac for 1 Treasure).
        if (operation === "create-token" && subject !== "opponent" && !isLand) {
          const oppCreatesToken =
            /\b(?:an\s+opponent|each\s+opponent|target\s+opponent|that\s+player|its\s+controller|that\s+(?:spell|creature|permanent)['’]s\s+controller)\s+creates?\b/i.test(
              statement,
            );
          if (!oppCreatesToken && /\bland\s+token\b/i.test(statement)) {
            classified.push({ role: "mana-acceleration", subRole: null });
            const landTokColors =
              /\bevery\s+basic\s+land\s+type|all\s+basic\s+land\s+types|any\s+color\b/i.test(
                statement,
              )
                ? fallbackRampColors
                : (Object.entries(SUBTYPE_TO_COLOR)
                    .filter(([sub]) => new RegExp(`\\b${sub}\\b`, "i").test(statement))
                    .map(([, col]) => col) as ManaColor[]);
            upsertProducer({
              oracleId: fact.oracleId,
              zone: fact.zone,
              quantity: fact.quantity,
              manaValue: effectiveAbilityMv,
              isCreature: false,
              hasHaste: true,
              consumesSource: false,
              producedColors: landTokColors.length > 0 ? landTokColors : fallbackRampColors,
              netManaAmount: 1,
            });
          } else if (!oppCreatesToken && /\btreasure\b/i.test(statement)) {
            const countMatch =
              /\bcreate(?:s)?\s+(a|an|one|two|three|four|five|\d+)\s+(?:tapped\s+)?(?:colorless\s+)?treasure\b/i.exec(
                statement,
              );
            const wordMap: Record<string, number> = {
              a: 1,
              an: 1,
              one: 1,
              two: 2,
              three: 3,
              four: 4,
              five: 5,
            };
            const treasureCount = countMatch
              ? (wordMap[countMatch[1].toLowerCase()] ?? Math.max(1, Number(countMatch[1]) || 1))
              : 1;
            const isRepeatableTreasure =
              repeatable && (pattern === "per-trigger" || pattern === "activation");
            const treasureConsumesCard =
              faceTypes.includes("Instant") ||
              faceTypes.includes("Sorcery") ||
              hasSelfSacOrDiscardCost;
            const isNetNegativeOneShotTreasureSpell =
              treasureConsumesCard && !isRepeatableTreasure && treasureCount < effectiveAbilityMv;
            if (!isNetNegativeOneShotTreasureSpell) {
              classified.push({ role: "mana-acceleration", subRole: null });
              if (isRepeatableTreasure || effectiveAbilityMv <= 2 || treasureCount >= 2) {
                upsertProducer({
                  oracleId: fact.oracleId,
                  zone: fact.zone,
                  quantity: fact.quantity,
                  manaValue: handDrawMode?.activationMana ?? effectiveAbilityMv,
                  ...(handDrawMode
                    ? { activationMana: handDrawMode.activationMana, consumesLandOption: isLand }
                    : {}),
                  isCreature: faceTypes.includes("Creature"),
                  hasHaste:
                    fact.keywords.some((k) => k.toLowerCase() === "haste") ||
                    isOneShotSelfEtb ||
                    /\bcast\s+or\s+copy\b|\bwhen(?:ever)?\s+you\s+cast\b/i.test(abilityFullText),
                  consumesSource: treasureConsumesCard,
                  producedColors: fallbackRampColors,
                  netManaAmount: treasureCount,
                });
              }
            }
          }
        }

        if (searchesOwnLibraryForLand && netLandGain > 0) {
          classified.push({ role: "mana-acceleration", subRole: null });
          const rampMv = isLand
            ? Math.max(1, activationManaCost + 1)
            : isHandOnlyActivation && activationManaCost > 0
              ? activationManaCost
              : !isLand && hasSelfSacOrDiscardCost && activationManaCost > 0
                ? effectiveAbilityMv + activationManaCost
                : effectiveAbilityMv;
          upsertProducer({
            oracleId: fact.oracleId,
            zone: fact.zone,
            quantity: fact.quantity,
            manaValue: rampMv,
            isCreature: false,
            hasHaste: true,
            consumesSource: false,
            producedColors: fallbackRampColors,
            netManaAmount: netLandGain,
          });
        }

        if (operation === "additional-land-play" && subject === "controller" && !isLand) {
          upsertProducer({
            oracleId: fact.oracleId,
            zone: fact.zone,
            quantity: fact.quantity,
            manaValue: effectiveAbilityMv,
            isCreature: false,
            hasHaste: true,
            consumesSource: false,
            producedColors: fallbackRampColors,
            netManaAmount: 1,
          });
        }

        const effectiveRepeatable = repeatable && !isSelfFlashback && !isTransformedMinusLoyalty;

        for (const item of classified) {
          const status =
            subject === "controller" ||
            item.role === "interaction" ||
            (item.role === "recursion" && /\bunder\s+your\s+control\b/i.test(statement)) ||
            (item.role === "draw-selection" &&
              item.subRole === "card-advantage" &&
              abilityExilesOwnLibrary) ||
            (item.role === "mana-acceleration" && operation === "create-token")
              ? ("confirmed" as const)
              : ("unresolved" as const);
          const roleId = hash({
            oracleId: fact.oracleId,
            locator,
            definitionId: origin.definitionId,
            role: item.role,
            subRole: item.subRole,
          });
          if (
            handDrawMode?.cardsToHand === 1 &&
            handDrawMode.netCards === 0 &&
            item.role === "draw-selection"
          )
            replacementDrawIds.add(roleId);
          roles.push({
            roleId,
            oracleId: fact.oracleId,
            zone: fact.zone,
            quantity: fact.quantity,
            faceIndex: origin.faceIndex,
            definitionId: origin.definitionId,
            locator,
            role: item.role,
            subRole: item.subRole,
            operation,
            subject,
            pattern,
            repeatable: effectiveRepeatable,
            status,
          });
          if (status === "confirmed") {
            const byOracle = totalCounts.get(item.role) ?? new Map();
            const prev = byOracle.get(fact.oracleId);
            // For draw-selection, count repeatableEntities strictly for true card-advantage (not pure scry/surveil selection).
            const countsAsRepeatableTotal =
              item.role === "draw-selection"
                ? effectiveRepeatable && item.subRole === "card-advantage"
                : effectiveRepeatable;
            byOracle.set(fact.oracleId, {
              qty: fact.quantity,
              repeatable: (prev?.repeatable ?? false) || countsAsRepeatableTotal,
            });
            totalCounts.set(item.role, byOracle);

            if (
              item.role === "draw-selection" &&
              item.subRole === "card-advantage" &&
              (!isLand || handDrawMode)
            ) {
              let readyTurn =
                handDrawMode?.earliestManaTurn ??
                (isHandOnlyActivation && activationManaCost > 0
                  ? Math.max(1, Math.ceil(activationManaCost))
                  : Math.max(1, Math.ceil(effectiveAbilityMv)));
              if (faceSubtypes.includes("Saga")) {
                const chapter = parseSagaEarliestChapter(sourceLineText);
                if (chapter && chapter > 1) readyTurn += chapter - 1;
              }
              const spreeExtra = parseSpreeModeExtraMv(sourceLineText);
              if (spreeExtra > 0) readyTurn += spreeExtra;

              const oneShotCards =
                handDrawMode?.cardsToHand ??
                (effectiveRepeatable ? 1 : estimateOneShotDrawCount(statement, sourceLineText));
              const existing = earlyDrawByOracle.get(fact.oracleId);
              if (!existing) {
                earlyDrawByOracle.set(fact.oracleId, {
                  oracleId: fact.oracleId,
                  zone: fact.zone,
                  quantity: fact.quantity,
                  manaValue: handDrawMode?.activationMana ?? effectiveAbilityMv,
                  ...(handDrawMode
                    ? { activationMana: handDrawMode.activationMana, consumesLandOption: isLand }
                    : {}),
                  repeatable: effectiveRepeatable,
                  readyTurn,
                  expectedOneShotCards: oneShotCards,
                });
              } else {
                const nextRepeatable = existing.repeatable || effectiveRepeatable;
                const prevReady = existing.readyTurn ?? Math.max(1, Math.ceil(existing.manaValue));
                const nextReady =
                  !existing.repeatable && effectiveRepeatable
                    ? readyTurn
                    : existing.repeatable && !effectiveRepeatable
                      ? prevReady
                      : Math.min(prevReady, readyTurn);
                earlyDrawByOracle.set(fact.oracleId, {
                  ...existing,
                  repeatable: nextRepeatable,
                  readyTurn: nextReady,
                  expectedOneShotCards: Math.max(existing.expectedOneShotCards ?? 1, oneShotCards),
                });
              }
            }
          }
        }

        if (
          operation === "add-mana" &&
          subject === "controller" &&
          !isLand &&
          "production" in instruction &&
          computedNetMana > 0
        ) {
          const effectiveMv = isHandOnlyActivation ? activationManaCost : effectiveAbilityMv;
          upsertProducer({
            oracleId: fact.oracleId,
            zone: fact.zone,
            quantity: fact.quantity,
            manaValue: effectiveMv,
            isCreature: faceTypes.includes("Creature"),
            hasHaste: fact.keywords.some((k) => k.toLowerCase() === "haste"),
            consumesSource: pattern === "consumes-source" || pattern === "per-cast",
            producedColors: computedProducedColors,
            netManaAmount: computedNetMana,
          });
        }

        if (operation === "search") {
          const bindingFor = (queryPointer: string) =>
            drawPolicy === "legacy"
              ? {}
              : {
                  searchBinding: {
                    ...([
                      "bound-tutor-targets",
                      "bound-draw-payments",
                      "bound-draw-opportunities",
                      "bound-draw-choices",
                    ].includes(drawPolicy)
                      ? { interpretationVersion: "SearchPoolInterpretation@1" as const }
                      : {}),
                    definitionId: origin.definitionId,
                    locator,
                    queryPointer,
                    faceIndex: ability.origin.faceIndex,
                    evidenceIds: ability.origin.lineIndexes.map((index) => {
                      const line = abilityFace.abilityLines.find(
                        (line) => line.lineIndex === index,
                      );
                      if (!line) throw new Error("Missing search evidence line");
                      return line.evidence.evidenceId;
                    }),
                  },
                };
          const isTargetControllerText =
            /\b(?:its|that\s+permanent['’]s|targeted\s+permanent\s+controller['’]?s?)\s+(?:controller\s+may\s+search|library)\b/i.test(
              `${statement} ${sourceLineText}`,
            );
          let pushedPool = false;
          for (const q of queries) {
            if (q.kind !== "objects") continue;
            const inLib = extractLocationZones(
              q.location as { kind: string; zone?: string; zones?: readonly string[] } | undefined,
            ).includes("library");
            if (!inLib) continue;
            pushedPool = true;
            const isTargetControllerQuery =
              q.perspective === "target-controller" ||
              q.perspective === "opponent" ||
              q.perspective === "each-opponent" ||
              isTargetControllerText ||
              /\btargeted\s+permanent\s+controller|opponent['’]s\s+library\b/i.test(
                q.qualifier ?? "",
              );
            if (isTargetControllerQuery) {
              staticSearchPools.push({
                ...bindingFor(
                  "/abilities/" +
                    abIdx +
                    "/queries/" +
                    ("queries" in ability
                      ? ability.queries.findIndex((query) => query.queryKey === q.queryKey)
                      : -1),
                ),
                oracleId: fact.oracleId,
                zone: fact.zone,
                qualifier: q.qualifier,
                status: "depends-on-target",
                count: null,
                candidateOracleIds: null,
              });
              continue;
            }
            const excludesSelfInSingleton =
              fact.quantity === 1 ||
              /\b(?:doesn['’]t\s+have\s+the\s+same\s+name\s+as|another|other\s+than)\b/i.test(
                `${statement} ${sourceLineText} ${q.qualifier ?? ""}`,
              );
            const rawCandidates = effectiveFacts
              .filter(
                (c) =>
                  c.zone === "main" && !(excludesSelfInSingleton && c.oracleId === fact.oracleId),
              )
              .filter(
                (c) =>
                  matchesSelectorOnCard(q.objects as SelectorAst, c, {
                    sourceOracleId: fact.oracleId,
                    zone: "library",
                    commanderMaxManaValue,
                  }) === true,
              );
            const hasUnknown = effectiveFacts
              .filter((c) => c.zone === "main")
              .some(
                (c) =>
                  matchesSelectorOnCard(q.objects as SelectorAst, c, {
                    sourceOracleId: fact.oracleId,
                    zone: "library",
                    commanderMaxManaValue,
                  }) === null,
              );
            const { filtered: candidates, refinedExact } = refineSearchPoolByQualifier(
              rawCandidates,
              q.qualifier ?? null,
              fact,
              q.objects as SelectorAst,
            );
            staticSearchPools.push({
              ...bindingFor(
                "/abilities/" +
                  abIdx +
                  "/queries/" +
                  ("queries" in ability
                    ? ability.queries.findIndex((query) => query.queryKey === q.queryKey)
                    : -1),
              ),
              oracleId: fact.oracleId,
              zone: fact.zone,
              qualifier: q.qualifier,
              status: hasUnknown
                ? "unsupported"
                : q.qualifier && !refinedExact
                  ? "typed-upper-bound"
                  : "exact",
              count: hasUnknown ? null : candidates.reduce((sum, c) => sum + c.quantity, 0),
              candidateOracleIds: hasUnknown ? null : candidates.map((c) => c.oracleId),
            });
          }
          // Legacy @2 search profile stores selector inline on `instruction.objects` with empty `queries`.
          if (!pushedPool && "objects" in instruction && instruction.objects) {
            const ast = instruction.objects as SelectorAst;
            const candidates = effectiveFacts
              .filter((c) => c.zone === "main")
              .filter(
                (c) =>
                  matchesSelectorOnCard(ast, c, {
                    sourceOracleId: fact.oracleId,
                    zone: "library",
                    commanderMaxManaValue,
                  }) === true,
              );
            const hasUnknown = effectiveFacts
              .filter((c) => c.zone === "main")
              .some(
                (c) =>
                  matchesSelectorOnCard(ast, c, {
                    sourceOracleId: fact.oracleId,
                    zone: "library",
                    commanderMaxManaValue,
                  }) === null,
              );
            staticSearchPools.push({
              ...bindingFor(locator + "/objects"),
              oracleId: fact.oracleId,
              zone: fact.zone,
              qualifier: null,
              status: hasUnknown ? "unsupported" : "exact",
              count: hasUnknown ? null : candidates.reduce((sum, c) => sum + c.quantity, 0),
              candidateOracleIds: hasUnknown ? null : candidates.map((c) => c.oracleId),
            });
          }
        }
      }
    }
  }

  const manaProducers = [...producerByOracle.values()];
  const costReductions = [...costReductionByOracle.values()];
  const roleTotals = roleKind.options.map((role) => {
    const entries = [...(totalCounts.get(role)?.values() ?? [])];
    return {
      role,
      entities: entries.reduce((sum, e) => sum + e.qty, 0),
      oracles: entries.length,
      repeatableEntities: entries.filter((e) => e.repeatable).reduce((sum, e) => sum + e.qty, 0),
      oneShotEntities: entries.filter((e) => !e.repeatable).reduce((sum, e) => sum + e.qty, 0),
    };
  });

  const producerInputs: ManaProducerInput[] = manaProducers.map((p) => ({
    ...p,
    manaCost: factsById.get(p.oracleId)?.faces[0]?.manaCost ?? null,
    producedColors: p.producedColors as ManaColor[],
  }));
  const effectiveSubtypesByOracle = new Map(
    staticCharacteristics.intrinsic.cards.map((c) => [c.oracleId, c.subtypes]),
  );
  const costReductionInputs: ManaCostReductionInput[] = costReductions.map((r) => ({
    oracleId: r.oracleId,
    quantity: r.quantity,
    manaValue: r.manaValue,
    genericAmount: r.genericAmount,
    matchingOracleIds: r.matchingOracleIds,
  }));
  const battlefieldColorFixers: ManaBattlefieldColorFixerInput[] =
    staticCharacteristics.battlefieldContinuousGrants
      .filter(
        (g) =>
          g.preserveExisting &&
          (g.affectedScope === "lands-you-control" || g.affectedScope === "all-lands"),
      )
      .map((g) => {
        const fact = factsById.get(g.sourceOracleId);
        const grantedColors = g.grantedSubtypes
          .map((sub) => SUBTYPE_TO_COLOR[sub])
          .filter((c): c is ManaColor => Boolean(c));
        return {
          oracleId: g.sourceOracleId,
          quantity: fact?.quantity ?? 1,
          manaValue: fact?.manaValue ?? 3,
          grantedColors,
        };
      })
      .filter((f) => f.grantedColors.length > 0);

  const earlyDrawInputs = [...earlyDrawByOracle.values()];
  const fineTaxonomy = extractFineRolesV3({
    cardFacts: input.cardFacts,
    legacyRoles: roles,
    replacementDrawIds,
    boundEffects:
      drawPolicy === "legacy"
        ? undefined
        : [
            ...projectAdditionalRoleFacts(input),
            ...([
              "bound-library-access",
              "bound-stack-interactions",
              "bound-lifecycle-roles",
              "bound-conditional-roles",
              "bound-draw-scaling",
              "bound-draw-triggers",
              "bound-tutor-facts",
              "bound-tutor-targets",
              "bound-draw-payments",
              "bound-draw-opportunities",
              "bound-draw-choices",
            ].includes(drawPolicy)
              ? projectTopLibraryRoleFacts(input)
              : []),
          ],
    manaProducers,
    costReductions,
  });

  return {
    ...(protectionAttachmentReferences
      ? { protectionAttachmentReferences: PROTECTION_ATTACHMENT_PROJECTION_POLICY.version }
      : {}),
    ...(drawPolicy === "bound-draw-choices"
      ? { drawChoiceReferences: "PerCardDrawChoicePolicy@1" as const }
      : {}),
    ...(["bound-draw-opportunities", "bound-draw-choices"].includes(drawPolicy)
      ? { drawTriggerOpportunities: "DrawTriggerOpportunityPolicy@1" as const }
      : {}),
    ...(["bound-draw-payments", "bound-draw-opportunities", "bound-draw-choices"].includes(
      drawPolicy,
    )
      ? { drawPaymentScopes: "DrawTriggerFactors@2" as const }
      : {}),
    ...([
      "bound-tutor-targets",
      "bound-draw-payments",
      "bound-draw-opportunities",
      "bound-draw-choices",
    ].includes(drawPolicy)
      ? { searchPoolInterpretation: "SearchPoolInterpretation@1" as const }
      : {}),
    ...([
      "bound-tutor-facts",
      "bound-tutor-targets",
      "bound-draw-payments",
      "bound-draw-opportunities",
      "bound-draw-choices",
    ].includes(drawPolicy)
      ? {
          tutorUseFacts: projectTutorUseFacts({
            cardFacts: input.cardFacts,
            intrinsicCapabilities: input.intrinsicCapabilities,
          }),
        }
      : {}),
    ...([
      "bound-draw-triggers",
      "bound-tutor-facts",
      "bound-tutor-targets",
      "bound-draw-payments",
      "bound-draw-opportunities",
      "bound-draw-choices",
    ].includes(drawPolicy)
      ? {
          drawTriggerFactors: (drawPolicy === "bound-draw-choices"
            ? projectDrawTriggerFactorsV4
            : drawPolicy === "bound-draw-opportunities"
              ? projectDrawTriggerFactorsV3
              : drawPolicy === "bound-draw-payments"
                ? projectDrawTriggerFactorsV2
                : projectDrawTriggerFactors)({
            ...input,
            capabilityFeatures: { roles },
            staticSearchPools,
          }),
        }
      : {}),
    ...([
      "bound-draw-scaling",
      "bound-draw-triggers",
      "bound-tutor-facts",
      "bound-tutor-targets",
      "bound-draw-payments",
      "bound-draw-opportunities",
      "bound-draw-choices",
    ].includes(drawPolicy)
      ? { drawScalingReferences: projectDrawScalingReferences(input) }
      : {}),
    staticCharacteristics,
    ...([
      "bound-lifecycle-roles",
      "bound-conditional-roles",
      "bound-draw-scaling",
      "bound-draw-triggers",
      "bound-tutor-facts",
      "bound-tutor-targets",
      "bound-draw-payments",
      "bound-draw-opportunities",
      "bound-draw-choices",
    ].includes(drawPolicy)
      ? {
          lifecycleRoleModes: projectLifecycleRoleModes(
            input,
            [
              "bound-conditional-roles",
              "bound-draw-scaling",
              "bound-draw-triggers",
              "bound-tutor-facts",
              "bound-tutor-targets",
              "bound-draw-payments",
              "bound-draw-opportunities",
              "bound-draw-choices",
            ].includes(drawPolicy)
              ? { strictTargetReference: true }
              : undefined,
          ),
        }
      : {}),
    ...([
      "bound-conditional-roles",
      "bound-draw-scaling",
      "bound-draw-triggers",
      "bound-tutor-facts",
      "bound-tutor-targets",
      "bound-draw-payments",
      "bound-draw-opportunities",
      "bound-draw-choices",
    ].includes(drawPolicy)
      ? {
          conditionalInteractionModes: projectInteractionModes(input, {
            costReference: ROLE_EFFECTIVENESS_V4_POLICY.conditionalRemoval,
          }),
        }
      : {}),
    ...([
      "bound-stack-interactions",
      "bound-lifecycle-roles",
      "bound-conditional-roles",
      "bound-draw-scaling",
      "bound-draw-triggers",
      "bound-tutor-facts",
      "bound-tutor-targets",
      "bound-draw-payments",
      "bound-draw-opportunities",
      "bound-draw-choices",
    ].includes(drawPolicy)
      ? { stackInteractionModes: projectStackInteractionModes(input) }
      : {}),
    ...(drawPolicy !== "legacy" ? { resourceAccessModes: projectResourceAccessModes(input) } : {}),
    ...([
      "bound-library-access",
      "bound-stack-interactions",
      "bound-lifecycle-roles",
      "bound-conditional-roles",
      "bound-draw-scaling",
      "bound-draw-triggers",
      "bound-tutor-facts",
      "bound-tutor-targets",
      "bound-draw-payments",
      "bound-draw-opportunities",
      "bound-draw-choices",
    ].includes(drawPolicy)
      ? { topLibraryAccessModes: projectTopLibraryAccessModes(input) }
      : {}),
    capabilityFeatures: (drawPolicy === "legacy"
      ? basicCapabilityFeaturesV2Schema
      : basicCapabilityFeaturesV4Schema
    ).parse({
      schemaVersion:
        drawPolicy === "legacy" ? "BasicCapabilityFeatures@3" : "BasicCapabilityFeatures@4",
      projectionVersion: capabilityProjectionV2Version,
      rolePolicyVersion: drawPolicy === "legacy" ? "BasicRolePolicy@3" : "BasicRolePolicy@4",
      roles,
      roleTotals,
      fineRoles: fineTaxonomy.fineRoles,
      fineRoleTotals: fineTaxonomy.fineRoleTotals,
      majorCategoryTotals: fineTaxonomy.majorCategoryTotals,
      cardAttributes: fineTaxonomy.cardAttributes,
      manaProducers,
      entryUntappers,
      costReductions,
      expressionsCount,
      unprojectedCount,
    }),
    staticSearchPools,
    producerInputs,
    costReductionInputs,
    battlefieldColorFixers,
    entryUntappers,
    earlyDrawInputs,
    effectiveSubtypesByOracle,
  };
}

/**
 * Shared B-02@2.1.0 handoff assembler enforcing construction gating, cross-stage snapshot alignment,
 * optional BasicCardScores@1 strict validation, and runtime BasicAnalysisHandoff@7 schema parsing.
 */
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
