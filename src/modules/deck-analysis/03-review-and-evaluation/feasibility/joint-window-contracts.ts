import { z } from "zod";
import { pinnedRulesReferenceSchema } from "@/modules/data-foundation/semantics/compact-rules-reference";

const text = z.string().min(1),
  sha = z.string().regex(/^[a-f0-9]{64}$/);
export const exactWindowProbabilitySchema = z
  .strictObject({
    numerator: z
      .string()
      .regex(/^(0|[1-9]\d*)$/)
      .max(10000),
    denominator: z
      .string()
      .regex(/^[1-9]\d*$/)
      .max(10000),
    value: z.number().finite().min(0).max(1),
  })
  .refine((value) => {
    const n = BigInt(value.numerator),
      d = BigInt(value.denominator);
    return (
      n <= d && Math.abs(Number((n * BigInt("1000000000000000")) / d) / 1e15 - value.value) < 2e-15
    );
  }, "Exact probability and numeric projection disagree");
const pointSchema = z
  .strictObject({
    turn: z.number().int().positive(),
    status: z.enum(["evaluated", "unquantified", "not-accepted"]),
    probability: exactWindowProbabilitySchema.nullable(),
    graphHash: sha.nullable(),
    compilerInputHash: sha.nullable(),
  })
  .refine(
    (point) =>
      point.status === "evaluated"
        ? point.probability !== null && point.graphHash !== null && point.compilerInputHash !== null
        : point.probability === null &&
          point.graphHash === null &&
          point.compilerInputHash === null,
    "Window status and evidence disagree",
  );
export const sourceBoundTurnCalculationSchema = z.strictObject({
  schemaVersion: z.literal("SourceBoundTurnAccessResult@1"),
  executionKind: z.literal("deterministic-rule-model"),
  compilerVersion: z.literal("SourceBoundTurnAccessCompiler@1"),
  compilerInputHash: sha,
  graphHash: sha,
  programHashes: z.array(sha).min(1),
  objectiveProbability: exactWindowProbabilitySchema,
  routeProbabilities: z.array(
    z.strictObject({ routeId: text, probability: exactWindowProbabilitySchema }),
  ),
  policy: z.array(z.strictObject({ nodeId: text, actionId: text })),
  statistics: z.strictObject({
    states: z.number().int().positive(),
    edges: z.number().int().nonnegative(),
    arithmeticOperations: z.number().int().nonnegative(),
    compilerOperations: z.number().int().positive(),
    cardClasses: z.number().int().positive(),
  }),
  limitations: z.array(text).min(1),
  scope: z.literal("source-bound-access-and-payment-by-turn"),
});

/** Breaking successor: measured component/budget support is never relabeled as
 * complete route execution or a win probability. Historical @1 remains separate. */
export const jointWindowEvaluationSchema = z
  .strictObject({
    schemaVersion: z.literal("JointFeasibilityReport@2"),
    nodeVersion: z.literal("2.0.0"),
    visibility: z.literal("internal"),
    scope: z.literal("accepted-components-and-declared-budget"),
    policyVersion: text,
    snapshotHash: sha,
    inputHash: sha,
    ledgerHash: sha,
    rules: pinnedRulesReferenceSchema,
    modeledEventIds: z.array(text),
    assumptions: z.array(text).min(1),
    actionCatalog: z.array(
      z.strictObject({
        useId: text,
        oracleId: text,
        faceIndex: z.number().int().nonnegative(),
        definitionId: text.nullable(),
        kind: z.enum(["mana", "access", "background"]),
        status: z.enum(["supported", "unsupported"]),
        selectedForExecution: z.boolean(),
        reason: text.nullable(),
        programHash: sha.nullable(),
      }),
    ),
    routes: z.array(
      z.strictObject({
        routeId: text,
        eventId: text,
        targetKind: z.enum(["plan-path", "combo-route"]),
        rulesVerdict: z.enum(["accepted", "rejected", "unresolved"]),
        requirementHash: sha,
        declaredBudget: z.number().int().nonnegative().nullable(),
        executionStatus: z.literal("not-modeled"),
        executionProbability: z.null(),
        reasonCodes: z.array(text),
        windows: z.array(pointSchema).min(1),
      }),
    ),
    sharedTimeline: z.array(pointSchema).min(1),
    calculationResults: z.array(
      z.strictObject({
        turn: z.number().int().positive(),
        result: sourceBoundTurnCalculationSchema,
      }),
    ),
  })
  .superRefine(assertJointWindowProjection);

export const permissionActionCatalogSchema = z.array(
  jointWindowEvaluationSchema.shape.actionCatalog.element.extend({
    kind: z.enum(["mana", "access", "background", "permission"]),
  }),
);
export type PermissionActionCatalog = z.infer<typeof permissionActionCatalogSchema>;

// A structural projection shared by versioned reports; no identity literals are
// rewritten to make one report version masquerade as another.
const jointWindowProjectionSchema = z.object({
  modeledEventIds: z.array(text),
  auxiliaryEventIds: z.array(text).optional(),
  actionCatalog: z.array(z.object({ useId: text })),
  routes: z.array(z.object({ ...jointWindowEvaluationSchema.shape.routes.element.shape })),
  sharedTimeline: z.array(pointSchema),
  calculationResults: z.array(
    z.object({
      turn: z.number().int().positive(),
      result: z.object({
        objectiveProbability: exactWindowProbabilitySchema,
        routeProbabilities: sourceBoundTurnCalculationSchema.shape.routeProbabilities,
        graphHash: sha,
        compilerInputHash: sha,
      }),
    }),
  ),
});
export function assertJointWindowProjection(raw: unknown, context: z.RefinementCtx): void {
  const value = jointWindowProjectionSchema.parse(raw);

  const ids = value.routes.map((route) => route.eventId);
  if (
    new Set(ids).size !== ids.length ||
    new Set(value.actionCatalog.map((use) => use.useId)).size !== value.actionCatalog.length ||
    new Set(value.modeledEventIds).size !== value.modeledEventIds.length ||
    value.modeledEventIds.some((id) => !ids.includes(id)) ||
    value.routes.some(
      (route) =>
        value.modeledEventIds.includes(route.eventId) !==
          route.windows.every((point) => point.status === "evaluated") ||
        (route.rulesVerdict !== "accepted" &&
          route.windows.some((point) => point.status !== "not-accepted")),
    )
  ) {
    context.addIssue({
      code: "custom",
      message: "D-14 catalog, accepted events and window coverage disagree",
    });
  }
  const turns = value.sharedTimeline.map((point) => point.turn);
  if (
    new Set(turns).size !== turns.length ||
    value.routes.some(
      (route) => JSON.stringify(route.windows.map((point) => point.turn)) !== JSON.stringify(turns),
    ) ||
    value.calculationResults.length !==
      value.sharedTimeline.filter((point) => point.status === "evaluated").length ||
    new Set(value.calculationResults.map((calculation) => calculation.turn)).size !==
      value.calculationResults.length
  ) {
    context.addIssue({
      code: "custom",
      message: "D-14 retained calculations do not cover the declared horizons",
    });
  }
  const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  for (const calculation of value.calculationResults) {
    const shared = value.sharedTimeline.find((point) => point.turn === calculation.turn),
      result = calculation.result;
    if (
      !shared ||
      shared.status !== "evaluated" ||
      !equal(shared.probability, result.objectiveProbability) ||
      shared.graphHash !== result.graphHash ||
      shared.compilerInputHash !== result.compilerInputHash ||
      !equal(
        [...result.routeProbabilities.map((row) => row.routeId)].sort(),
        [...value.modeledEventIds, ...(value.auxiliaryEventIds ?? [])].sort(),
      ) ||
      value.routes
        .filter((route) => value.modeledEventIds.includes(route.eventId))
        .some((route) => {
          const point = route.windows.find((point) => point.turn === calculation.turn);
          const raw = result.routeProbabilities.find((row) => row.routeId === route.eventId);
          return (
            !point ||
            !raw ||
            !equal(point.probability, raw.probability) ||
            point.graphHash !== result.graphHash ||
            point.compilerInputHash !== result.compilerInputHash
          );
        })
    )
      context.addIssue({
        code: "custom",
        message: "D-14 probability projection disagrees with retained calculation DTO",
      });
  }
}

export type JointWindowEvaluation = z.infer<typeof jointWindowEvaluationSchema>;

export const tutorActionCatalogSchema = z.array(
  permissionActionCatalogSchema.element.extend({
    kind: z.enum(["mana", "access", "background", "permission", "tutor"]),
  }),
);
export type TutorActionCatalog = z.infer<typeof tutorActionCatalogSchema>;
export const componentActionCatalogSchema = z.array(
  tutorActionCatalogSchema.element.extend({
    kind: z.enum(["mana", "access", "background", "permission", "tutor", "component"]),
  }),
);
export type ComponentActionCatalog = z.infer<typeof componentActionCatalogSchema>;
