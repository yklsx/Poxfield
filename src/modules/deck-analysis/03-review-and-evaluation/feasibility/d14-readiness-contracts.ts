import { z } from "zod";
import { advancedAnalysisHandoffV4Schema } from "../../02-advanced-analysis/workflow-v2";
import { d13RetrievalV3ResultSchema } from "../../02-advanced-analysis/combos/combo-v2";
import { comboReadinessProgramSchema } from "../access/combo-readiness-contracts";
import {
  assertJointWindowProjection,
  jointWindowEvaluationSchema,
  sourceBoundTurnCalculationSchema,
} from "./joint-window-contracts";
const text = z.string().min(1),
  sha = z.string().regex(/^[a-f0-9]{64}$/);
export const knownComboWindowInputSchema = z.strictObject({
  schemaVersion: z.literal("KnownComboWindowInput@1"),
  snapshotHash: sha,
  cardFactsHash: sha,
  sourceHandoffHash: sha,
  evaluationMode: z.literal("deterministic-spellbook-v1"),
  retrieval: d13RetrievalV3ResultSchema,
  routeGroups: advancedAnalysisHandoffV4Schema.shape.knownCombos.shape.routeGroups,
});
export const sourceReadinessCalculationSchema = z.strictObject({
  ...sourceBoundTurnCalculationSchema.shape,
  schemaVersion: z.literal("SourceBoundReadinessResult@1"),
  compilerVersion: z.literal("ObservedEventFamilyCompiler@1"),
  scope: z.literal("source-bound-starting-frame-readiness"),
});
export const jointReadinessEvaluationSchema = z
  .strictObject({
    ...jointWindowEvaluationSchema.shape,
    schemaVersion: z.literal("JointFeasibilityReport@3"),
    nodeVersion: z.literal("2.1.0"),
    scope: z.literal("accepted-starting-frame-readiness"),
    knownComboInputHash: sha,
    routes: z.array(
      z.strictObject({
        ...jointWindowEvaluationSchema.shape.routes.element.shape,
        measurementKind: z.enum(["declared-component-budget", "source-starting-frame"]),
      }),
    ),
    auxiliaryEventIds: z.array(text),
    readinessPrograms: z.array(comboReadinessProgramSchema),
    eventFamilies: z.array(
      z.strictObject({
        eventId: text,
        memberEventIds: z.array(text).min(1),
        requirementHashes: z.array(sha).min(1),
      }),
    ),
    calculationResults: z.array(
      z.strictObject({
        turn: z.number().int().positive(),
        result: sourceReadinessCalculationSchema,
      }),
    ),
  })
  .superRefine(assertJointWindowProjection)
  .superRefine((value, context) => {
    const families = value.eventFamilies.map((family) => family.eventId),
      leaves = value.eventFamilies.flatMap((family) => family.memberEventIds);
    if (
      new Set(families).size !== families.length ||
      JSON.stringify([...families].sort()) !== JSON.stringify([...value.modeledEventIds].sort()) ||
      new Set(value.auxiliaryEventIds).size !== value.auxiliaryEventIds.length ||
      JSON.stringify([...new Set(leaves)].sort()) !==
        JSON.stringify([...value.auxiliaryEventIds].sort()) ||
      value.readinessPrograms.some((program) => program.snapshotHash !== value.snapshotHash) ||
      value.eventFamilies.some(
        (family) => new Set(family.memberEventIds).size !== family.memberEventIds.length,
      )
    ) {
      context.addIssue({
        code: "custom",
        message: "D-14 readiness families and retained source requirements disagree",
      });
    }
  });
export type KnownComboWindowInput = z.infer<typeof knownComboWindowInputSchema>;
export type JointReadinessEvaluation = z.infer<typeof jointReadinessEvaluationSchema>;
