import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
const text = z.string().min(1),
  sha = z.string().regex(/^[a-f0-9]{64}$/),
  unit = z.number().finite().min(0).max(1);
const bounds = z
  .strictObject({ low: unit, high: unit })
  .refine((value) => value.low <= value.high, "Inverted readiness envelope");
export const readinessValueEvaluationSchema = z
  .strictObject({
    schemaVersion: z.literal("ReadinessValueEvaluation@1"),
    visibility: z.literal("internal"),
    scope: z.literal("heuristic-value-from-conditional-readiness-not-win-probability"),
    policyVersion: text,
    policyHash: sha,
    inputHash: sha,
    evaluationHash: sha,
    source: z.strictObject({
      snapshotHash: sha,
      ledgerHash: sha,
      sampledReportHash: sha,
      supportReportHash: sha.nullable(),
    }),
    routes: z.array(
      z.strictObject({
        routeId: text,
        eventId: text,
        verdict: z.enum(["accepted", "rejected", "unresolved"]),
        basis: z.enum(["modeled-readiness-reference", "structural-potential-only", "not-accepted"]),
        referenceGrade: unit.nullable(),
        supportReferenceGrade: unit.nullable(),
        samplingBounds: bounds.nullable(),
        samplingBoundsScope: z.literal("weighted-pointwise-envelope-no-joint-confidence-claim"),
        referenceTurn: z.number().finite().positive().nullable(),
        valueFactor: z.number().finite().nonnegative(),
        planClaimIds: z.array(text),
        reasonCodes: z.array(text),
        supportCases: z.array(
          z.strictObject({
            eventId: text,
            kind: z.enum(["counter", "protect", "recover"]),
            referenceGrade: unit.nullable(),
            turns: z.array(z.number().int().positive()),
          }),
        ),
      }),
    ),
    plans: z.array(
      z.strictObject({
        claimId: text,
        basis: z.enum(["modeled-readiness-reference", "structural-potential-only", "not-accepted"]),
        referenceGrade: unit.nullable(),
        supportReferenceGrade: unit.nullable(),
        availabilityScore: unit,
        referenceTurn: z.number().finite().positive().nullable(),
        reasonCodes: z.array(text),
      }),
    ),
    planAvailabilityScore: unit,
    comboReferenceTurn: z.number().finite().positive().nullable(),
    planReferenceTurn: z.number().finite().positive().nullable(),
    limitations: z.array(text).min(1),
  })
  .superRefine((value, context) => {
    const { evaluationHash, ...body } = value;
    if (
      hash(body) !== evaluationHash ||
      new Set(value.routes.map((row) => row.routeId)).size !== value.routes.length ||
      new Set(value.plans.map((row) => row.claimId)).size !== value.plans.length ||
      value.routes.some(
        (row) =>
          (row.basis === "not-accepted" &&
            (row.valueFactor !== 0 || row.referenceGrade !== null)) ||
          (row.basis === "modeled-readiness-reference" &&
            (row.referenceGrade === null || row.samplingBounds === null)) ||
          (row.basis !== "modeled-readiness-reference" &&
            (row.referenceGrade !== null || row.samplingBounds !== null)),
      )
    )
      context.addIssue({
        code: "custom",
        message: "Readiness value identity or measurement scope mismatch",
      });
  });
export type ReadinessValueEvaluation = z.infer<typeof readinessValueEvaluationSchema>;
