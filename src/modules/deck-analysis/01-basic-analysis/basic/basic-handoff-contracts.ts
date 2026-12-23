import { z } from "zod";
import { buildRoleEvidence } from "../roles/role-evidence";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  cardFactProfileSchema,
  deckValidationResultSchema,
  resolvedDeckSnapshotSchema,
} from "@/lib/workflow/contracts";
import { capabilityProjectionV2Version } from "@/modules/data-foundation/semantics/capability-projection-v2";
import { constructionEvidenceV3Schema } from "../construction-v2";
import { staticCharacteristicsV2Schema } from "../static/static-characteristics-v2";
import { manaAnalysisV2Schema } from "../mana-v2";
import { basicCardScoresSchema } from "../card-scores";
import { type BasicAnalysisHandoff, type IntrinsicCapabilitySet } from "../contracts";
import {
  basicFineRoleEntryV3Schema,
  cardAttributeEntrySchema,
  fineRoleTotalSchema,
  majorCategoryTotalSchema,
} from "../roles/role-taxonomy-v3";

export const roleKind = z.enum([
  "draw-selection",
  "tutor",
  "recursion",
  "mana-acceleration",
  "interaction",
]);
export const interactionSubRole = z.enum([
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
export const patternKind = z.enum([
  "per-cast",
  "per-trigger",
  "activation",
  "consumes-source",
  "continuous",
]);
export const subjectKind = z.enum(["controller", "opponent", "any", "unresolved"]);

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

export const sha256Hex = z.string().regex(/^[a-f0-9]{64}$/);
export const intrinsicCapabilitySetEnvelopeSchema = z.strictObject({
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
export type SearchPool = BasicAnalysisHandoffV7["staticSearchPools"][number];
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
