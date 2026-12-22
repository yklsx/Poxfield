import { z } from "zod";
import { comboSourceProcedureSchema } from "@/lib/analysis-v2/combo-source-procedure";
const text = z.string().min(1),
  sha = z.string().regex(/^[a-f0-9]{64}$/);
export const readinessZoneSchema = z.enum([
  "hand",
  "battlefield",
  "command",
  "exile",
  "graveyard",
  "library",
]);
const statePredicateSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("untapped") }),
  z.strictObject({ kind: z.literal("tapped") }),
  z.strictObject({ kind: z.literal("ready-to-tap") }),
]);
const conditionPredicateSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("none") }),
  z.strictObject({ kind: z.literal("library-names-unique") }),
  z.strictObject({
    kind: z.literal("battlefield-count"),
    cardType: text,
    minimum: z.number().int().nonnegative(),
  }),
  z.strictObject({ kind: z.literal("life-at-least"), minimum: z.number().int().nonnegative() }),
]);
export const comboReadinessProgramSchema = z.strictObject({
  schemaVersion: z.literal("ComboReadinessProgram@1"),
  visibility: z.literal("internal"),
  policyVersion: text,
  snapshotHash: sha,
  ledgerHash: sha,
  candidateId: text,
  routeId: text,
  sourceContentHash: sha,
  rulesVerdict: z.enum(["accepted", "rejected", "unresolved"]),
  programHash: sha,
  sourceProcedure: comboSourceProcedureSchema,
  slots: z
    .array(
      z.strictObject({
        slotId: text,
        sourceLocator: text,
        kind: z.enum(["card", "template"]),
        oracleIds: z.array(text).min(1),
        quantity: z.number().int().positive(),
        zones: z.array(readinessZoneSchema),
        sourceZoneCodes: z.array(text).nullable(),
        commanderRequired: z.boolean().nullable(),
        face: z.discriminatedUnion("kind", [
          z.strictObject({ kind: z.literal("whole-card") }),
          z.strictObject({
            kind: z.literal("specific"),
            faceIndex: z.number().int().nonnegative(),
          }),
          z.strictObject({ kind: z.literal("missing") }),
        ]),
        zoneStates: z.array(
          z.strictObject({
            zone: readinessZoneSchema,
            sourceLocator: text,
            status: z.enum(["known", "missing", "unparsed"]),
            originalValue: z.string().nullable(),
            predicates: z.array(statePredicateSchema),
          }),
        ),
      }),
    )
    .min(1),
  startupPayment: z.strictObject({
    status: z.enum(["known", "missing", "unsupported"]),
    sourceLocator: text,
    originalValue: z.string().nullable(),
    expression: text.nullable(),
    isZero: z.boolean().nullable(),
  }),
  conditions: z.array(
    z.strictObject({
      sourceLocator: text,
      originalValue: z.string(),
      status: z.enum(["parsed", "unparsed", "missing"]),
      predicate: conditionPredicateSchema.nullable(),
    }),
  ),
  steps: z.array(z.strictObject({ sourceLocator: text, statement: text, statementHash: sha })),
  reasonCodes: z.array(text),
});
export type ComboReadinessProgram = z.infer<typeof comboReadinessProgramSchema>;
