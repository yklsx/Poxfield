import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";

export const POLICY_SAMPLING_BUDGET_POLICY = Object.freeze({
  version: "PolicySamplingBudgetPolicy@1",
  scope: "fixed-trial-count-before-outcomes",
  bound: "two-sided-Hoeffding-and-event-union-bound",
  events: "maximum-event-families-plus-objective",
  rounding: "ceil-with-ulp-guard-then-declared-trial-block",
  intervalNumericalPadding: 1e-12,
  capacity: "reject-incompatible-precision-without-truncation",
  confidenceScope: "one-declared-policy-window",
  modelSimplificationGap: "not-quantified",
  optimizationGap: "not-quantified",
});
const positive = z.number().int().positive().safe(),
  probability = z.number().finite().gt(0).lt(1),
  sha = z.string().regex(/^[a-f0-9]{64}$/);
export const policySamplingBudgetInputSchema = z.strictObject({
  schemaVersion: z.literal("PolicySamplingBudgetInput@1"),
  confidenceLevel: probability,
  maximumSamplingError: probability,
  maximumEventFamilies: positive,
  trialBlockSize: positive,
  maximumSamples: positive,
});
const planShape = z.strictObject({
  schemaVersion: z.literal("PolicySamplingBudgetPlan@1"),
  visibility: z.literal("internal"),
  policyVersion: z.literal("PolicySamplingBudgetPolicy@1"),
  policyHash: sha,
  input: policySamplingBudgetInputSchema,
  requiredSamples: positive,
  sampleCount: positive,
  guaranteedSamplingError: z.number().finite().gte(0).lte(1),
  scope: z.literal("one-window-declared-policy-events"),
  modelSimplificationGap: z.literal("not-quantified"),
  optimizationGap: z.literal("not-quantified"),
  planHash: sha,
});

export function planPolicySamplingBudget(raw: unknown) {
  const input = policySamplingBudgetInputSchema.parse({
      schemaVersion: "PolicySamplingBudgetInput@1",
      ...(raw as object),
    }),
    intervalCount = input.maximumEventFamilies + 1;
  if (!Number.isSafeInteger(intervalCount))
    throw Error("Precision event capacity exceeds safe integer support");
  const effectiveError =
    input.maximumSamplingError - POLICY_SAMPLING_BUDGET_POLICY.intervalNumericalPadding;
  if (effectiveError <= 0) throw Error("Requested precision exceeds declared numeric capacity");
  const rawRequired =
      Math.log((2 * intervalCount) / (1 - input.confidenceLevel)) /
      (2 * effectiveError * effectiveError),
    requiredSamples = Math.ceil(rawRequired + Number.EPSILON * Math.max(1, rawRequired) * 8),
    sampleCount = Math.ceil(requiredSamples / input.trialBlockSize) * input.trialBlockSize;
  if (!Number.isSafeInteger(sampleCount) || sampleCount > input.maximumSamples)
    throw Error("Requested precision exceeds declared sample capacity; no reduced plan");
  const guaranteedSamplingError = Math.min(
      1,
      Math.sqrt(Math.log((2 * intervalCount) / (1 - input.confidenceLevel)) / (2 * sampleCount)) +
        POLICY_SAMPLING_BUDGET_POLICY.intervalNumericalPadding,
    ),
    body = {
      schemaVersion: "PolicySamplingBudgetPlan@1" as const,
      visibility: "internal" as const,
      policyVersion: POLICY_SAMPLING_BUDGET_POLICY.version,
      policyHash: hash(POLICY_SAMPLING_BUDGET_POLICY),
      input,
      requiredSamples,
      sampleCount,
      guaranteedSamplingError,
      scope: "one-window-declared-policy-events" as const,
      modelSimplificationGap: "not-quantified" as const,
      optimizationGap: "not-quantified" as const,
    };
  return planShape.parse({ ...body, planHash: hash(body) });
}
export const policySamplingBudgetPlanSchema = planShape.superRefine((value, context) => {
  try {
    if (hash(value) !== hash(planPolicySamplingBudget(value.input)))
      context.addIssue({
        code: "custom",
        message: "Sampling budget plan differs from its bound input and policy",
      });
  } catch {
    context.addIssue({
      code: "custom",
      message: "Sampling budget plan cannot meet its declared precision capacity",
    });
  }
});
export function verifyPolicySamplingBudgetPlan(raw: unknown) {
  return policySamplingBudgetPlanSchema.parse(raw);
}
