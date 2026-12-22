import { policySamplingBudgetPlanSchema } from "../kernel/policy-sampling-budget";
import { supportDeclarationSchema } from "../access/source-bound-access";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { z } from "zod";
import { seededPolicyEstimateSchema } from "../kernel/seeded-policy-evaluation";
import { jointReadinessEvaluationSchema } from "./d14-readiness-contracts";
import {
  permissionActionCatalogSchema,
  tutorActionCatalogSchema,
  componentActionCatalogSchema,
} from "./joint-window-contracts";
const positive = z.number().int().positive().safe(),
  sha = z.string().regex(/^[a-f0-9]{64}$/);
const originalSamplingSelectionSchema = z.strictObject({
  schemaVersion: z.literal("D14SamplingSelection@1"),
  method: z.literal("declared-policy-sampling"),
  seed: z.string().min(1),
  sampleCount: positive,
  confidenceLevel: z.number().finite().gt(0).lt(1),
  intervalMethod: z.enum([
    "simultaneous-Hoeffding-Bernoulli@1",
    "simultaneous-Chernoff-KL-Bernoulli@1",
  ]),
  manaSourcePolicy: z.enum(["BoundManaSourcePolicy@1", "BoundManaSourcePolicy@2"]),
  budget: z.strictObject({
    perWindowMaximumTransitions: positive,
    perWindowMaximumCompilerOperations: positive,
  }),
});
const permissionSamplingSelectionSchema = originalSamplingSelectionSchema.extend({
  schemaVersion: z.literal("D14SamplingSelection@2"),
  manaSourcePolicy: z.literal("BoundManaSourcePolicy@3"),
  permissionModel: z.literal("source-bound-shared-turn@1"),
});
const tutorSamplingSelectionSchema = permissionSamplingSelectionSchema.extend({
  schemaVersion: z.literal("D14SamplingSelection@3"),
  tutorModel: z.literal("source-bound-single-search@1"),
});
const extendedTutorSamplingSelectionSchema = tutorSamplingSelectionSchema.extend({
  schemaVersion: z.literal("D14SamplingSelection@4"),
  tutorModel: z.literal("source-bound-single-search@2"),
});
const permanentTutorSamplingSelectionSchema = extendedTutorSamplingSelectionSchema.extend({
  schemaVersion: z.literal("D14SamplingSelection@5"),
  tutorModel: z.literal("source-bound-permanent-and-spell@1"),
});
const startingFrameSamplingSelectionSchema = permanentTutorSamplingSelectionSchema.extend({
  schemaVersion: z.literal("D14SamplingSelection@6"),
  startingFrameModel: z.literal("source-bound-starting-frame@2"),
});
const componentSamplingSelectionSchema = startingFrameSamplingSelectionSchema.extend({
  schemaVersion: z.literal("D14SamplingSelection@7"),
  componentModel: z.literal("source-bound-inactive-bodies@2"),
});
const boundedTutorSamplingSelectionSchema = componentSamplingSelectionSchema.extend({
  schemaVersion: z.literal("D14SamplingSelection@8"),
  tutorModel: z.literal("source-bound-permanent-and-spell@2"),
  permanentTutorPolicy: z.literal("BoundPermanentTutorPolicy@2"),
});
const dynamicTutorSamplingSelectionSchema = boundedTutorSamplingSelectionSchema.extend({
  schemaVersion: z.literal("D14SamplingSelection@9"),
  dynamicTutorPolicy: z.literal("BoundDynamicTutorExecutionPolicy@1"),
  dynamicTutorModel: z.literal("bound-X-sacrifice-entry@1"),
});
const rankedSamplingSelectionSchema = dynamicTutorSamplingSelectionSchema.extend({
  schemaVersion: z.literal("D14SamplingSelection@10"),
  policyEvaluation: z.literal("deferred-observed-ranking@1"),
});
const demandedSamplingSelectionSchema = rankedSamplingSelectionSchema
  .extend({
    schemaVersion: z.literal("D14SamplingSelection@11"),
    policyEvaluation: z.literal("sampled-chance-demand@1"),
    chanceClassPolicy: z.literal("supported-predicates-without-dynamic@1").optional(),
    precisionPlan: policySamplingBudgetPlanSchema.optional(),
  })
  .superRefine((value, context) => {
    if (
      value.precisionPlan &&
      (value.sampleCount !== value.precisionPlan.sampleCount ||
        value.confidenceLevel !== value.precisionPlan.input.confidenceLevel)
    )
      context.addIssue({
        code: "custom",
        message: "Sampling selection differs from its predeclared precision plan",
      });
  });
const additionalSamplingSelectionSchema = rankedSamplingSelectionSchema
  .extend({
    schemaVersion: z.literal("D14SamplingSelection@12"),
    ordinaryTutorPolicy: z.literal("BoundTutorStatePolicy@3"),
    additionalTutorPolicy: z.literal("BoundAdditionalTutorPolicy@1"),
    policyEvaluation: z.literal("sampled-chance-demand@1"),
    chanceClassPolicy: z.literal("supported-predicates-without-dynamic@1").optional(),
    precisionPlan: policySamplingBudgetPlanSchema.optional(),
  })
  .superRefine((value, context) => {
    if (
      value.precisionPlan &&
      (value.sampleCount !== value.precisionPlan.sampleCount ||
        value.confidenceLevel !== value.precisionPlan.input.confidenceLevel)
    )
      context.addIssue({
        code: "custom",
        message: "Sampling selection differs from its predeclared precision plan",
      });
  });
const selectionSamplingSelectionSchema = rankedSamplingSelectionSchema
  .extend({
    schemaVersion: z.literal("D14SamplingSelection@13"),
    selectionAccessPolicy: z.literal("BoundSelectionAccessPolicy@1"),
    ordinaryTutorPolicy: z.literal("BoundTutorStatePolicy@3"),
    additionalTutorPolicy: z.literal("BoundAdditionalTutorPolicy@1"),
    policyEvaluation: z.literal("sampled-chance-demand@1"),
    chanceClassPolicy: z.literal("supported-predicates-without-dynamic@1").optional(),
    precisionPlan: policySamplingBudgetPlanSchema.optional(),
  })
  .superRefine((value, context) => {
    if (
      value.precisionPlan &&
      (value.sampleCount !== value.precisionPlan.sampleCount ||
        value.confidenceLevel !== value.precisionPlan.input.confidenceLevel)
    )
      context.addIssue({
        code: "custom",
        message: "Sampling selection differs from its predeclared precision plan",
      });
  });
const modalSamplingSelectionSchema = rankedSamplingSelectionSchema
  .extend({
    schemaVersion: z.literal("D14SamplingSelection@14"),
    selectionAccessPolicy: z.literal("BoundSelectionAccessPolicy@2"),
    ordinaryTutorPolicy: z.literal("BoundTutorStatePolicy@3"),
    additionalTutorPolicy: z.literal("BoundAdditionalTutorPolicy@1"),
    policyEvaluation: z.literal("sampled-chance-demand@1"),
    chanceClassPolicy: z.literal("supported-predicates-without-dynamic@1").optional(),
    precisionPlan: policySamplingBudgetPlanSchema.optional(),
  })
  .superRefine((value, context) => {
    if (
      value.precisionPlan &&
      (value.sampleCount !== value.precisionPlan.sampleCount ||
        value.confidenceLevel !== value.precisionPlan.input.confidenceLevel)
    )
      context.addIssue({
        code: "custom",
        message: "Sampling selection differs from its predeclared precision plan",
      });
  });
const scheduledSamplingSelectionSchema = rankedSamplingSelectionSchema
  .extend({
    schemaVersion: z.literal("D14SamplingSelection@15"),
    selectionAccessPolicy: z.literal("BoundSelectionAccessPolicy@2"),
    scheduledDrawPolicy: z.literal("BoundScheduledDrawPolicy@1"),
    ordinaryTutorPolicy: z.literal("BoundTutorStatePolicy@3"),
    additionalTutorPolicy: z.literal("BoundAdditionalTutorPolicy@1"),
    policyEvaluation: z.literal("sampled-chance-demand@1"),
    chanceClassPolicy: z.literal("supported-predicates-without-dynamic@1").optional(),
    precisionPlan: policySamplingBudgetPlanSchema.optional(),
  })
  .superRefine((value, context) => {
    if (
      value.precisionPlan &&
      (value.sampleCount !== value.precisionPlan.sampleCount ||
        value.confidenceLevel !== value.precisionPlan.input.confidenceLevel)
    )
      context.addIssue({
        code: "custom",
        message: "Sampling selection differs from its predeclared precision plan",
      });
  });
const attachmentSamplingSelectionSchema = rankedSamplingSelectionSchema
  .extend({
    schemaVersion: z.literal("D14SamplingSelection@16"),
    selectionAccessPolicy: z.literal("BoundSelectionAccessPolicy@2"),
    scheduledDrawPolicy: z.literal("BoundScheduledDrawPolicy@1"),
    attachmentDrawPolicy: z.literal("BoundAttachmentDrawPolicy@1"),
    ordinaryTutorPolicy: z.literal("BoundTutorStatePolicy@3"),
    additionalTutorPolicy: z.literal("BoundAdditionalTutorPolicy@1"),
    policyEvaluation: z.literal("sampled-chance-demand@1"),
    chanceClassPolicy: z.literal("supported-predicates-without-dynamic@1").optional(),
    precisionPlan: policySamplingBudgetPlanSchema.optional(),
  })
  .superRefine((value, context) => {
    if (
      value.precisionPlan &&
      (value.sampleCount !== value.precisionPlan.sampleCount ||
        value.confidenceLevel !== value.precisionPlan.input.confidenceLevel)
    )
      context.addIssue({
        code: "custom",
        message: "Sampling selection differs from its predeclared precision plan",
      });
  });
const equipmentSamplingSelectionSchema = rankedSamplingSelectionSchema
  .extend({
    schemaVersion: z.literal("D14SamplingSelection@17"),
    selectionAccessPolicy: z.literal("BoundSelectionAccessPolicy@2"),
    scheduledDrawPolicy: z.literal("BoundScheduledDrawPolicy@1"),
    attachmentDrawPolicy: z.literal("BoundAttachmentDrawPolicy@1"),
    equipmentProtectionPolicy: z.literal("BoundEquipmentProtectionPolicy@1"),
    ordinaryTutorPolicy: z.literal("BoundTutorStatePolicy@3"),
    additionalTutorPolicy: z.literal("BoundAdditionalTutorPolicy@1"),
    policyEvaluation: z.literal("sampled-chance-demand@1"),
    chanceClassPolicy: z.literal("supported-predicates-without-dynamic@1").optional(),
    precisionPlan: policySamplingBudgetPlanSchema.optional(),
  })
  .superRefine((value, context) => {
    if (
      value.precisionPlan &&
      (value.sampleCount !== value.precisionPlan.sampleCount ||
        value.confidenceLevel !== value.precisionPlan.input.confidenceLevel)
    )
      context.addIssue({
        code: "custom",
        message: "Sampling selection differs from its predeclared precision plan",
      });
  });
const topSamplingSelectionSchema = rankedSamplingSelectionSchema
  .extend({
    schemaVersion: z.literal("D14SamplingSelection@18"),
    topSelectionPolicy: z.literal("BoundTopSelectionPolicy@1"),
    selectionAccessPolicy: z.literal("BoundSelectionAccessPolicy@2"),
    scheduledDrawPolicy: z.literal("BoundScheduledDrawPolicy@1"),
    attachmentDrawPolicy: z.literal("BoundAttachmentDrawPolicy@1"),
    equipmentProtectionPolicy: z.literal("BoundEquipmentProtectionPolicy@1"),
    ordinaryTutorPolicy: z.literal("BoundTutorStatePolicy@3"),
    additionalTutorPolicy: z.literal("BoundAdditionalTutorPolicy@1"),
    policyEvaluation: z.literal("sampled-chance-demand@1"),
    chanceClassPolicy: z.literal("supported-predicates-without-dynamic@1").optional(),
    precisionPlan: policySamplingBudgetPlanSchema.optional(),
  })
  .superRefine((value, context) => {
    if (
      value.precisionPlan &&
      (value.sampleCount !== value.precisionPlan.sampleCount ||
        value.confidenceLevel !== value.precisionPlan.input.confidenceLevel)
    )
      context.addIssue({
        code: "custom",
        message: "Sampling selection differs from its predeclared precision plan",
      });
  });
export const d14SamplingSelectionSchema = z.discriminatedUnion("schemaVersion", [
  originalSamplingSelectionSchema,
  permissionSamplingSelectionSchema,
  tutorSamplingSelectionSchema,
  extendedTutorSamplingSelectionSchema,
  permanentTutorSamplingSelectionSchema,
  startingFrameSamplingSelectionSchema,
  componentSamplingSelectionSchema,
  boundedTutorSamplingSelectionSchema,
  dynamicTutorSamplingSelectionSchema,
  rankedSamplingSelectionSchema,
  demandedSamplingSelectionSchema,
  additionalSamplingSelectionSchema,
  selectionSamplingSelectionSchema,
  modalSamplingSelectionSchema,
  scheduledSamplingSelectionSchema,
  attachmentSamplingSelectionSchema,
  equipmentSamplingSelectionSchema,
  topSamplingSelectionSchema,
]);
const originalReadinessBaseSchema = z.strictObject({
  schemaVersion: z.literal("JointFeasibilityReport@4"),
  nodeVersion: z.literal("2.3.0"),
  visibility: z.literal("internal"),
  scope: z.literal("accepted-starting-frame-declared-policy-estimate"),
  coverageScope: z.literal("declared-supported-actions"),
  snapshotHash: sha,
  ledgerHash: sha,
  inputHash: sha,
  knownComboInputHash: sha,
  policyVersion: z.literal("D14SampledReadinessPolicy@1"),
  selection: originalSamplingSelectionSchema,
  rules: jointReadinessEvaluationSchema.shape.rules,
  actionCatalog: jointReadinessEvaluationSchema.shape.actionCatalog,
  readinessPrograms: jointReadinessEvaluationSchema.shape.readinessPrograms,
  eventFamilies: jointReadinessEvaluationSchema.shape.eventFamilies,
  routes: z.array(
    z.strictObject({
      routeId: z.string().min(1),
      eventId: z.string().min(1),
      rulesVerdict: z.enum(["accepted", "rejected", "unresolved"]),
      requirementHash: sha,
      reasonCodes: z.array(z.string().min(1)),
      measurementKind: z.enum(["declared-component-budget", "source-starting-frame"]),
      status: z.enum(["estimated", "unquantified", "not-accepted"]),
    }),
  ),
  windows: z
    .array(
      z.strictObject({
        turn: positive,
        estimate: seededPolicyEstimateSchema.nullable(),
        compilerOperations: z.number().int().nonnegative().safe(),
        sourceModelHash: sha.nullable(),
        projectionHash: sha.nullable(),
        programHashes: z.array(sha),
      }),
    )
    .min(1),
  limitations: z.array(z.string().min(1)).min(1),
});
const permissionReadinessBaseSchema = z.strictObject({
  ...originalReadinessBaseSchema.shape,
  schemaVersion: z.literal("JointFeasibilityReport@5"),
  nodeVersion: z.literal("2.5.0"),
  policyVersion: z.literal("D14SampledReadinessPolicy@2"),
  selection: permissionSamplingSelectionSchema,
  actionCatalog: permissionActionCatalogSchema,
});
const tutorReadinessBaseSchema = z.strictObject({
  ...permissionReadinessBaseSchema.shape,
  schemaVersion: z.literal("JointFeasibilityReport@6"),
  nodeVersion: z.literal("2.9.0"),
  policyVersion: z.literal("D14SampledReadinessPolicy@3"),
  selection: tutorSamplingSelectionSchema,
  actionCatalog: tutorActionCatalogSchema,
});
const extendedTutorReadinessBaseSchema = tutorReadinessBaseSchema.extend({
  schemaVersion: z.literal("JointFeasibilityReport@7"),
  nodeVersion: z.literal("2.12.0"),
  policyVersion: z.literal("D14SampledReadinessPolicy@4"),
  selection: extendedTutorSamplingSelectionSchema,
});
const permanentTutorReadinessBaseSchema = extendedTutorReadinessBaseSchema.extend({
  schemaVersion: z.literal("JointFeasibilityReport@8"),
  nodeVersion: z.literal("2.15.0"),
  policyVersion: z.literal("D14SampledReadinessPolicy@5"),
  selection: permanentTutorSamplingSelectionSchema,
});
const startingFrameReadinessBaseSchema = permanentTutorReadinessBaseSchema.extend({
  schemaVersion: z.literal("JointFeasibilityReport@9"),
  nodeVersion: z.literal("2.18.0"),
  policyVersion: z.literal("D14SampledReadinessPolicy@6"),
  selection: startingFrameSamplingSelectionSchema,
});
const componentReadinessBaseSchema = startingFrameReadinessBaseSchema.extend({
  schemaVersion: z.literal("JointFeasibilityReport@10"),
  nodeVersion: z.literal("2.25.0"),
  policyVersion: z.literal("D14SampledReadinessPolicy@7"),
  selection: componentSamplingSelectionSchema,
  actionCatalog: componentActionCatalogSchema,
});
const boundedTutorReadinessBaseSchema = componentReadinessBaseSchema.extend({
  schemaVersion: z.literal("JointFeasibilityReport@11"),
  nodeVersion: z.literal("2.34.0"),
  policyVersion: z.literal("D14SampledReadinessPolicy@8"),
  selection: boundedTutorSamplingSelectionSchema,
});
const dynamicTutorReadinessBaseSchema = boundedTutorReadinessBaseSchema.extend({
  schemaVersion: z.literal("JointFeasibilityReport@12"),
  nodeVersion: z.literal("2.37.0"),
  policyVersion: z.literal("D14SampledReadinessPolicy@9"),
  selection: dynamicTutorSamplingSelectionSchema,
});
const rankedReadinessBaseSchema = dynamicTutorReadinessBaseSchema.extend({
  schemaVersion: z.literal("JointFeasibilityReport@13"),
  nodeVersion: z.literal("2.40.0"),
  policyVersion: z.literal("D14SampledReadinessPolicy@10"),
  selection: rankedSamplingSelectionSchema,
});
const demandedReadinessBaseSchema = rankedReadinessBaseSchema.extend({
  schemaVersion: z.literal("JointFeasibilityReport@14"),
  nodeVersion: z.literal("2.43.0"),
  policyVersion: z.literal("D14SampledReadinessPolicy@11"),
  selection: demandedSamplingSelectionSchema,
});
const additionalReadinessBaseSchema = demandedReadinessBaseSchema.extend({
  schemaVersion: z.literal("JointFeasibilityReport@15"),
  nodeVersion: z.literal("2.46.0"),
  policyVersion: z.literal("D14SampledReadinessPolicy@12"),
  selection: additionalSamplingSelectionSchema,
});
const selectionReadinessBaseSchema = additionalReadinessBaseSchema.extend({
  schemaVersion: z.literal("JointFeasibilityReport@16"),
  nodeVersion: z.literal("2.50.0"),
  policyVersion: z.literal("D14SampledReadinessPolicy@13"),
  selection: selectionSamplingSelectionSchema,
});
const modalReadinessBaseSchema = selectionReadinessBaseSchema.extend({
  schemaVersion: z.literal("JointFeasibilityReport@17"),
  nodeVersion: z.literal("2.54.0"),
  policyVersion: z.literal("D14SampledReadinessPolicy@14"),
  selection: modalSamplingSelectionSchema,
});
const scheduledReadinessBaseSchema = modalReadinessBaseSchema.extend({
  schemaVersion: z.literal("JointFeasibilityReport@18"),
  nodeVersion: z.literal("2.58.0"),
  policyVersion: z.literal("D14SampledReadinessPolicy@15"),
  selection: scheduledSamplingSelectionSchema,
});
const attachmentReadinessBaseSchema = scheduledReadinessBaseSchema.extend({
  schemaVersion: z.literal("JointFeasibilityReport@19"),
  nodeVersion: z.literal("2.61.0"),
  policyVersion: z.literal("D14SampledReadinessPolicy@16"),
  selection: attachmentSamplingSelectionSchema,
});
const equipmentReadinessBaseSchema = attachmentReadinessBaseSchema.extend({
  schemaVersion: z.literal("JointFeasibilityReport@20"),
  nodeVersion: z.literal("2.64.0"),
  policyVersion: z.literal("D14SampledReadinessPolicy@17"),
  selection: equipmentSamplingSelectionSchema,
});
const topReadinessBaseSchema = equipmentReadinessBaseSchema.extend({
  schemaVersion: z.literal("JointFeasibilityReport@21"),
  nodeVersion: z.literal("2.70.0"),
  policyVersion: z.literal("D14SampledReadinessPolicy@18"),
  selection: topSamplingSelectionSchema,
});
function refineSampledReadiness(
  value:
    | z.infer<typeof originalReadinessBaseSchema>
    | z.infer<typeof permissionReadinessBaseSchema>
    | z.infer<typeof tutorReadinessBaseSchema>
    | z.infer<typeof extendedTutorReadinessBaseSchema>
    | z.infer<typeof permanentTutorReadinessBaseSchema>
    | z.infer<typeof startingFrameReadinessBaseSchema>
    | z.infer<typeof componentReadinessBaseSchema>
    | z.infer<typeof boundedTutorReadinessBaseSchema>
    | z.infer<typeof dynamicTutorReadinessBaseSchema>
    | z.infer<typeof rankedReadinessBaseSchema>
    | z.infer<typeof demandedReadinessBaseSchema>
    | z.infer<typeof additionalReadinessBaseSchema>
    | z.infer<typeof selectionReadinessBaseSchema>
    | z.infer<typeof modalReadinessBaseSchema>
    | z.infer<typeof scheduledReadinessBaseSchema>
    | z.infer<typeof attachmentReadinessBaseSchema>
    | z.infer<typeof equipmentReadinessBaseSchema>
    | z.infer<typeof topReadinessBaseSchema>,
  context: z.RefinementCtx,
) {
  const families = value.eventFamilies.map((row) => row.eventId),
    ids = value.routes.map((row) => row.eventId);
  const precisionPlan =
    value.selection.schemaVersion === "D14SamplingSelection@18" ||
    value.selection.schemaVersion === "D14SamplingSelection@11" ||
    value.selection.schemaVersion === "D14SamplingSelection@12" ||
    value.selection.schemaVersion === "D14SamplingSelection@13" ||
    value.selection.schemaVersion === "D14SamplingSelection@14" ||
    value.selection.schemaVersion === "D14SamplingSelection@15" ||
    value.selection.schemaVersion === "D14SamplingSelection@16"
      ? value.selection.precisionPlan
      : undefined;
  if (precisionPlan && families.length > precisionPlan.input.maximumEventFamilies)
    context.addIssue({
      code: "custom",
      message: "Event families exceed the precision plan capacity",
    });
  for (const row of value.windows)
    if (row.estimate) {
      if (
        precisionPlan &&
        row.estimate.maximumSamplingError > precisionPlan.input.maximumSamplingError + 1e-12
      )
        context.addIssue({
          code: "custom",
          message: "Sampled readiness exceeds the planned sampling error",
        });
      const estimate = row.estimate;
      const projectionHash = hash({
        version: "SourcePolicyFamilyProjection@1",
        sourceModelHash: row.sourceModelHash,
        eventFamilies: value.eventFamilies,
      });
      const seedIdentity = hash({
        algorithm: "counter-sha256-policy-sampling@1",
        seed: value.selection.seed,
        modelHash: projectionHash,
        policyHash: estimate.policyHash,
      });
      const inputHash = hash({
        schemaVersion: "SeededPolicyEvaluationInput@2",
        modelHash: projectionHash,
        policyHash: estimate.policyHash,
        seed: value.selection.seed,
        sampleCount: value.selection.sampleCount,
        confidenceLevel: value.selection.confidenceLevel,
        intervalMethod: value.selection.intervalMethod,
        routeIds: [...families].sort(),
        objectiveRouteIds: [...families].sort(),
        budget: { maximumTransitions: value.selection.budget.perWindowMaximumTransitions },
      });
      if (
        row.projectionHash !== projectionHash ||
        estimate.modelHash !== projectionHash ||
        estimate.seedIdentity !== seedIdentity ||
        estimate.inputHash !== inputHash ||
        row.compilerOperations > value.selection.budget.perWindowMaximumCompilerOperations
      ) {
        context.addIssue({
          code: "custom",
          message: "Sampled readiness projection, seed, input or budget identity mismatch",
        });
      }
    }
  if (
    new Set(ids).size !== ids.length ||
    new Set(families).size !== families.length ||
    new Set(value.windows.map((row) => row.turn)).size !== value.windows.length ||
    families.some(
      (id) =>
        !value.routes.some(
          (row) =>
            row.eventId === id && row.rulesVerdict === "accepted" && row.status === "estimated",
        ),
    ) ||
    value.routes.some(
      (row) =>
        (row.status === "estimated") !== families.includes(row.eventId) ||
        (row.status === "not-accepted") !== (row.rulesVerdict !== "accepted"),
    ) ||
    value.windows.some((row) =>
      families.length
        ? !row.estimate ||
          !row.sourceModelHash ||
          !row.projectionHash ||
          row.estimate.completedSamples !== value.selection.sampleCount ||
          row.estimate.confidenceLevel !== value.selection.confidenceLevel ||
          row.estimate.intervalMethod !== value.selection.intervalMethod ||
          JSON.stringify(row.estimate.routes.map((route) => route.routeId).sort()) !==
            JSON.stringify([...families].sort())
        : row.estimate !== null ||
          row.sourceModelHash !== null ||
          row.projectionHash !== null ||
          row.compilerOperations !== 0,
    ) ||
    value.readinessPrograms.some((row) => row.snapshotHash !== value.snapshotHash)
  ) {
    context.addIssue({
      code: "custom",
      message: "Sampled readiness families, decisions and complete windows disagree",
    });
  }
}
export const sampledReadinessSchema = z.discriminatedUnion("schemaVersion", [
  originalReadinessBaseSchema.superRefine(refineSampledReadiness),
  permissionReadinessBaseSchema.superRefine(refineSampledReadiness),
  tutorReadinessBaseSchema.superRefine(refineSampledReadiness),
  extendedTutorReadinessBaseSchema.superRefine(refineSampledReadiness),
  permanentTutorReadinessBaseSchema.superRefine(refineSampledReadiness),
  startingFrameReadinessBaseSchema.superRefine(refineSampledReadiness),
  componentReadinessBaseSchema.superRefine(refineSampledReadiness),
  boundedTutorReadinessBaseSchema.superRefine(refineSampledReadiness),
  dynamicTutorReadinessBaseSchema.superRefine(refineSampledReadiness),
  rankedReadinessBaseSchema.superRefine(refineSampledReadiness),
  demandedReadinessBaseSchema.superRefine(refineSampledReadiness),
  additionalReadinessBaseSchema.superRefine(refineSampledReadiness),
  selectionReadinessBaseSchema.superRefine(refineSampledReadiness),
  modalReadinessBaseSchema.superRefine(refineSampledReadiness),
  scheduledReadinessBaseSchema.superRefine(refineSampledReadiness),
  topReadinessBaseSchema.superRefine(refineSampledReadiness),
  equipmentReadinessBaseSchema.superRefine(refineSampledReadiness),
  attachmentReadinessBaseSchema.superRefine(refineSampledReadiness),
]);

const supportSelectionV1Schema = z.strictObject({
  schemaVersion: z.literal("D14SupportSelection@1"),
  sampling: permissionSamplingSelectionSchema,
  supportScenarios: z.array(supportDeclarationSchema).min(1).max(8),
  turns: z.array(positive.max(10)).min(1).max(10),
});
function refineSupportSelection(
  value: {
    turns: number[];
    supportScenarios: Array<{ eventId: string }>;
    sampling?: {
      schemaVersion: string;
      precisionPlan?: z.infer<typeof policySamplingBudgetPlanSchema>;
    };
  },
  context: z.RefinementCtx,
) {
  if (
    (value.sampling?.schemaVersion === "D14SamplingSelection@18" ||
      value.sampling?.schemaVersion === "D14SamplingSelection@11" ||
      value.sampling?.schemaVersion === "D14SamplingSelection@12" ||
      value.sampling?.schemaVersion === "D14SamplingSelection@13" ||
      value.sampling?.schemaVersion === "D14SamplingSelection@14" ||
      value.sampling?.schemaVersion === "D14SamplingSelection@15" ||
      value.sampling?.schemaVersion === "D14SamplingSelection@16") &&
    value.sampling.precisionPlan &&
    value.supportScenarios.length > value.sampling.precisionPlan.input.maximumEventFamilies
  )
    context.addIssue({
      code: "custom",
      message: "Support scenarios exceed the predeclared sampling precision capacity",
    });
  if (
    new Set(value.turns).size !== value.turns.length ||
    new Set(value.supportScenarios.map((row) => row.eventId)).size !== value.supportScenarios.length
  )
    context.addIssue({
      code: "custom",
      message: "Support turns and event declarations must be unique",
    });
}
const supportSelectionV2Schema = supportSelectionV1Schema.extend({
  schemaVersion: z.literal("D14SupportSelection@2"),
  sampling: tutorSamplingSelectionSchema,
});
const supportSelectionV3Schema = supportSelectionV2Schema.extend({
  schemaVersion: z.literal("D14SupportSelection@3"),
  sampling: extendedTutorSamplingSelectionSchema,
});
const supportSelectionV4Schema = supportSelectionV3Schema.extend({
  schemaVersion: z.literal("D14SupportSelection@4"),
  sampling: permanentTutorSamplingSelectionSchema,
});
const supportSelectionV5Schema = supportSelectionV4Schema.extend({
  schemaVersion: z.literal("D14SupportSelection@5"),
  sampling: startingFrameSamplingSelectionSchema,
});
const supportSelectionV6Schema = supportSelectionV5Schema.extend({
  schemaVersion: z.literal("D14SupportSelection@6"),
  recoveryModel: z.literal("physical-bound-restoration@1"),
});
const supportSelectionV7Schema = supportSelectionV6Schema.extend({
  schemaVersion: z.literal("D14SupportSelection@7"),
  sharedSupportModel: z.literal("physical-cost-objects@1"),
});
const supportSelectionV8Schema = supportSelectionV7Schema.extend({
  schemaVersion: z.literal("D14SupportSelection@8"),
  sampling: componentSamplingSelectionSchema,
  componentSupportModel: z.literal("source-bound-components-with-physical-support@1"),
});
const supportSelectionV9Schema = supportSelectionV8Schema.extend({
  schemaVersion: z.literal("D14SupportSelection@9"),
  sampling: boundedTutorSamplingSelectionSchema,
});
const supportSelectionV10Schema = supportSelectionV9Schema.extend({
  schemaVersion: z.literal("D14SupportSelection@10"),
  sampling: dynamicTutorSamplingSelectionSchema,
});
const supportSelectionV11Schema = supportSelectionV10Schema.extend({
  schemaVersion: z.literal("D14SupportSelection@11"),
  sampling: rankedSamplingSelectionSchema,
});
const supportSelectionV12Schema = supportSelectionV11Schema.extend({
  schemaVersion: z.literal("D14SupportSelection@12"),
  sampling: demandedSamplingSelectionSchema,
});
const supportSelectionV13Schema = supportSelectionV12Schema.extend({
  schemaVersion: z.literal("D14SupportSelection@13"),
  sampling: additionalSamplingSelectionSchema,
});
const supportSelectionV14Schema = supportSelectionV13Schema.extend({
  schemaVersion: z.literal("D14SupportSelection@14"),
  sampling: selectionSamplingSelectionSchema,
});
const supportSelectionV15Schema = supportSelectionV14Schema.extend({
  schemaVersion: z.literal("D14SupportSelection@15"),
  sampling: modalSamplingSelectionSchema,
});
const supportSelectionV16Schema = supportSelectionV15Schema.extend({
  schemaVersion: z.literal("D14SupportSelection@16"),
  sampling: scheduledSamplingSelectionSchema,
});
const supportSelectionV17Schema = supportSelectionV16Schema.extend({
  schemaVersion: z.literal("D14SupportSelection@17"),
  sampling: attachmentSamplingSelectionSchema,
});
const supportSelectionV18Schema = supportSelectionV17Schema.extend({
  schemaVersion: z.literal("D14SupportSelection@18"),
  sampling: equipmentSamplingSelectionSchema,
});
const supportSelectionV19Schema = supportSelectionV18Schema.extend({
  schemaVersion: z.literal("D14SupportSelection@19"),
  sampling: topSamplingSelectionSchema,
});
export const d14SupportSelectionSchema = z.discriminatedUnion("schemaVersion", [
  supportSelectionV1Schema.superRefine(refineSupportSelection),
  supportSelectionV2Schema.superRefine(refineSupportSelection),
  supportSelectionV3Schema.superRefine(refineSupportSelection),
  supportSelectionV4Schema.superRefine(refineSupportSelection),
  supportSelectionV5Schema.superRefine(refineSupportSelection),
  supportSelectionV6Schema.superRefine(refineSupportSelection),
  supportSelectionV7Schema.superRefine(refineSupportSelection),
  supportSelectionV8Schema.superRefine(refineSupportSelection),
  supportSelectionV9Schema.superRefine(refineSupportSelection),
  supportSelectionV10Schema.superRefine(refineSupportSelection),
  supportSelectionV11Schema.superRefine(refineSupportSelection),
  supportSelectionV12Schema.superRefine(refineSupportSelection),
  supportSelectionV13Schema.superRefine(refineSupportSelection),
  supportSelectionV14Schema.superRefine(refineSupportSelection),
  supportSelectionV15Schema.superRefine(refineSupportSelection),
  supportSelectionV16Schema.superRefine(refineSupportSelection),
  supportSelectionV17Schema.superRefine(refineSupportSelection),
  supportSelectionV18Schema.superRefine(refineSupportSelection),
  supportSelectionV19Schema.superRefine(refineSupportSelection),
]);
const supportReportV1Schema = z.strictObject({
  schemaVersion: z.literal("ConditionalSupportReadiness@1"),
  nodeVersion: z.literal("2.7.0"),
  visibility: z.literal("internal"),
  scope: z.literal("accepted-starting-frame-with-declared-single-threat"),
  snapshotHash: sha,
  ledgerHash: sha,
  inputHash: sha,
  knownComboInputHash: sha,
  selection: supportSelectionV1Schema,
  rules: jointReadinessEvaluationSchema.shape.rules,
  actionCatalog: permissionActionCatalogSchema,
  eventBindings: z
    .array(
      z.strictObject({
        eventId: z.string().min(1),
        familyEventId: z.string().min(1),
        requirementHashes: z.array(sha).min(1),
      }),
    )
    .min(1)
    .max(8),
  windows: z
    .array(
      z.strictObject({
        turn: positive.max(10),
        estimate: seededPolicyEstimateSchema,
        sourceModelHash: sha,
        compilerOperations: z.number().int().nonnegative().safe(),
        programHashes: z.array(sha).min(1),
      }),
    )
    .min(1),
  limitations: z.array(z.string().min(1)).min(1),
});
const supportReportV2Schema = supportReportV1Schema.extend({
  schemaVersion: z.literal("ConditionalSupportReadiness@2"),
  nodeVersion: z.literal("2.10.0"),
  selection: supportSelectionV2Schema,
  actionCatalog: tutorActionCatalogSchema,
});
const supportReportV3Schema = supportReportV2Schema.extend({
  schemaVersion: z.literal("ConditionalSupportReadiness@3"),
  nodeVersion: z.literal("2.13.0"),
  selection: supportSelectionV3Schema,
});
const supportReportV4Schema = supportReportV3Schema.extend({
  schemaVersion: z.literal("ConditionalSupportReadiness@4"),
  nodeVersion: z.literal("2.16.0"),
  selection: supportSelectionV4Schema,
});
const supportReportV5Schema = supportReportV4Schema.extend({
  schemaVersion: z.literal("ConditionalSupportReadiness@5"),
  nodeVersion: z.literal("2.19.0"),
  selection: supportSelectionV5Schema,
});
const supportReportV6Schema = supportReportV5Schema.extend({
  schemaVersion: z.literal("ConditionalSupportReadiness@6"),
  nodeVersion: z.literal("2.21.0"),
  selection: supportSelectionV6Schema,
});
const supportReportV7Schema = supportReportV6Schema.extend({
  schemaVersion: z.literal("ConditionalSupportReadiness@7"),
  nodeVersion: z.literal("2.23.0"),
  selection: supportSelectionV7Schema,
});
const supportReportV8Schema = supportReportV7Schema.extend({
  schemaVersion: z.literal("ConditionalSupportReadiness@8"),
  nodeVersion: z.literal("2.26.0"),
  selection: supportSelectionV8Schema,
  actionCatalog: componentActionCatalogSchema,
});
const supportReportV9Schema = supportReportV8Schema.extend({
  schemaVersion: z.literal("ConditionalSupportReadiness@9"),
  nodeVersion: z.literal("2.36.0"),
  selection: supportSelectionV9Schema,
});
const supportReportV10Schema = supportReportV9Schema.extend({
  schemaVersion: z.literal("ConditionalSupportReadiness@10"),
  nodeVersion: z.literal("2.38.0"),
  selection: supportSelectionV10Schema,
});
const supportReportV11Schema = supportReportV10Schema.extend({
  schemaVersion: z.literal("ConditionalSupportReadiness@11"),
  nodeVersion: z.literal("2.41.0"),
  selection: supportSelectionV11Schema,
});
const supportReportV12Schema = supportReportV11Schema.extend({
  schemaVersion: z.literal("ConditionalSupportReadiness@12"),
  nodeVersion: z.literal("2.44.0"),
  selection: supportSelectionV12Schema,
});
const supportReportV13Schema = supportReportV12Schema.extend({
  schemaVersion: z.literal("ConditionalSupportReadiness@13"),
  nodeVersion: z.literal("2.47.0"),
  selection: supportSelectionV13Schema,
});
const supportReportV14Schema = supportReportV13Schema.extend({
  schemaVersion: z.literal("ConditionalSupportReadiness@14"),
  nodeVersion: z.literal("2.51.0"),
  selection: supportSelectionV14Schema,
});
const supportReportV15Schema = supportReportV14Schema.extend({
  schemaVersion: z.literal("ConditionalSupportReadiness@15"),
  nodeVersion: z.literal("2.55.0"),
  selection: supportSelectionV15Schema,
});
const supportReportV16Schema = supportReportV15Schema.extend({
  schemaVersion: z.literal("ConditionalSupportReadiness@16"),
  nodeVersion: z.literal("2.59.0"),
  selection: supportSelectionV16Schema,
});
const supportReportV17Schema = supportReportV16Schema.extend({
  schemaVersion: z.literal("ConditionalSupportReadiness@17"),
  nodeVersion: z.literal("2.62.0"),
  selection: supportSelectionV17Schema,
});
const supportReportV18Schema = supportReportV17Schema.extend({
  schemaVersion: z.literal("ConditionalSupportReadiness@18"),
  nodeVersion: z.literal("2.65.0"),
  selection: supportSelectionV18Schema,
});
const supportReportV19Schema = supportReportV18Schema.extend({
  schemaVersion: z.literal("ConditionalSupportReadiness@19"),
  nodeVersion: z.literal("2.71.0"),
  selection: supportSelectionV19Schema,
});
function refineSupportReport(
  value:
    | z.infer<typeof supportReportV1Schema>
    | z.infer<typeof supportReportV2Schema>
    | z.infer<typeof supportReportV3Schema>
    | z.infer<typeof supportReportV4Schema>
    | z.infer<typeof supportReportV5Schema>
    | z.infer<typeof supportReportV6Schema>
    | z.infer<typeof supportReportV7Schema>
    | z.infer<typeof supportReportV8Schema>
    | z.infer<typeof supportReportV9Schema>
    | z.infer<typeof supportReportV10Schema>
    | z.infer<typeof supportReportV11Schema>
    | z.infer<typeof supportReportV12Schema>
    | z.infer<typeof supportReportV13Schema>
    | z.infer<typeof supportReportV14Schema>
    | z.infer<typeof supportReportV15Schema>
    | z.infer<typeof supportReportV16Schema>
    | z.infer<typeof supportReportV17Schema>
    | z.infer<typeof supportReportV18Schema>
    | z.infer<typeof supportReportV19Schema>,
  context: z.RefinementCtx,
) {
  refineSupportSelection(value.selection, context);
  const precisionPlan =
    value.selection.sampling.schemaVersion === "D14SamplingSelection@18" ||
    value.selection.sampling.schemaVersion === "D14SamplingSelection@11" ||
    value.selection.sampling.schemaVersion === "D14SamplingSelection@12" ||
    value.selection.sampling.schemaVersion === "D14SamplingSelection@13" ||
    value.selection.sampling.schemaVersion === "D14SamplingSelection@14" ||
    value.selection.sampling.schemaVersion === "D14SamplingSelection@15" ||
    value.selection.sampling.schemaVersion === "D14SamplingSelection@16"
      ? value.selection.sampling.precisionPlan
      : undefined;
  if (
    precisionPlan &&
    value.selection.supportScenarios.length > precisionPlan.input.maximumEventFamilies
  )
    context.addIssue({
      code: "custom",
      message: "Support scenarios exceed the precision plan capacity",
    });
  const selection = value.selection.sampling,
    ids = value.selection.supportScenarios.map((row) => row.eventId).sort();
  if (
    new Set(value.eventBindings.map((row) => row.eventId)).size !== ids.length ||
    hash(value.eventBindings.map((row) => row.eventId).sort()) !== hash(ids) ||
    hash(value.windows.map((row) => row.turn).sort((a, b) => a - b)) !==
      hash([...value.selection.turns].sort((a, b) => a - b))
  )
    context.addIssue({
      code: "custom",
      message: "Conditional support events or windows are incomplete",
    });
  for (const window of value.windows) {
    const estimate = window.estimate;
    if (
      precisionPlan &&
      estimate.maximumSamplingError > precisionPlan.input.maximumSamplingError + 1e-12
    )
      context.addIssue({
        code: "custom",
        message: "Support estimate exceeds the planned sampling error",
      });
    const input = {
      schemaVersion: "SeededPolicyEvaluationInput@2",
      modelHash: window.sourceModelHash,
      policyHash: estimate.policyHash,
      seed: selection.seed,
      sampleCount: selection.sampleCount,
      confidenceLevel: selection.confidenceLevel,
      intervalMethod: selection.intervalMethod,
      routeIds: ids,
      objectiveRouteIds: ids,
      budget: { maximumTransitions: selection.budget.perWindowMaximumTransitions },
    };
    if (
      estimate.seedIdentity !==
        hash({
          algorithm: "counter-sha256-policy-sampling@1",
          seed: selection.seed,
          modelHash: window.sourceModelHash,
          policyHash: estimate.policyHash,
        }) ||
      estimate.inputHash !== hash(input) ||
      estimate.modelHash !== window.sourceModelHash ||
      estimate.completedSamples !== selection.sampleCount ||
      estimate.confidenceLevel !== selection.confidenceLevel ||
      estimate.intervalMethod !== selection.intervalMethod ||
      hash(estimate.routes.map((row) => row.routeId).sort()) !== hash(ids) ||
      window.compilerOperations > selection.budget.perWindowMaximumCompilerOperations
    )
      context.addIssue({
        code: "custom",
        message: "Conditional support source, estimate, selection or budget mismatch",
      });
  }
}
export const conditionalSupportReadinessSchema = z.discriminatedUnion("schemaVersion", [
  supportReportV1Schema.superRefine(refineSupportReport),
  supportReportV2Schema.superRefine(refineSupportReport),
  supportReportV3Schema.superRefine(refineSupportReport),
  supportReportV4Schema.superRefine(refineSupportReport),
  supportReportV5Schema.superRefine(refineSupportReport),
  supportReportV6Schema.superRefine(refineSupportReport),
  supportReportV7Schema.superRefine(refineSupportReport),
  supportReportV8Schema.superRefine(refineSupportReport),
  supportReportV9Schema.superRefine(refineSupportReport),
  supportReportV10Schema.superRefine(refineSupportReport),
  supportReportV11Schema.superRefine(refineSupportReport),
  supportReportV12Schema.superRefine(refineSupportReport),
  supportReportV13Schema.superRefine(refineSupportReport),
  supportReportV14Schema.superRefine(refineSupportReport),
  supportReportV15Schema.superRefine(refineSupportReport),
  supportReportV16Schema.superRefine(refineSupportReport),
  supportReportV17Schema.superRefine(refineSupportReport),
  supportReportV18Schema.superRefine(refineSupportReport),
  supportReportV19Schema.superRefine(refineSupportReport),
]);

export const conditionalSupportCoverageSchema = z.strictObject({
  scope: z.literal("declared-single-threat-support"),
  sourceReportHash: sha,
  sourceInputHash: sha,
  selectionHash: sha,
  scenarioKinds: z.array(z.enum(["counter", "protect", "recover"])).min(1),
  eventCount: positive,
  windowCount: positive,
  opponentFrequency: z.literal("not-modeled"),
  routeExecution: z.literal("not-modeled"),
});
