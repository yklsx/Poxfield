import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";

export type PolicyModelNode =
  | { id: string; kind: "terminal"; achievedRouteIds: string[] }
  | { id: string; kind: "chance"; outcomes: Array<{ target: string; weight: number }> }
  | { id: string; kind: "decision"; actions: Array<{ actionId: string; target: string }> };
export type LazyPolicyModel = {
  modelHash: string;
  policyHash: string;
  root: string;
  getNode: (id: string) => PolicyModelNode;
  selectAction: (
    nodeId: string,
    actions: ReadonlyArray<{ actionId: string; target: string }>,
  ) => string;
};
const text = z.string().min(1),
  sha = z.string().regex(/^[a-f0-9]{64}$/),
  count = z.number().int().nonnegative().safe();
const originalInputSchema = z.strictObject({
  schemaVersion: z.literal("SeededPolicyEvaluationInput@1"),
  modelHash: sha,
  policyHash: sha,
  seed: text,
  sampleCount: count.positive(),
  confidenceLevel: z.number().finite().gt(0).lt(1),
  routeIds: z.array(text).min(1),
  objectiveRouteIds: z.array(text).min(1),
  budget: z.strictObject({ maximumTransitions: count.positive() }),
});
const intervalMethodSchema = z.enum([
  "simultaneous-Hoeffding-Bernoulli@1",
  "simultaneous-Chernoff-KL-Bernoulli@1",
]);
export const seededPolicyEvaluationInputSchema = z.discriminatedUnion("schemaVersion", [
  originalInputSchema,
  originalInputSchema.extend({
    schemaVersion: z.literal("SeededPolicyEvaluationInput@2"),
    intervalMethod: intervalMethodSchema,
  }),
]);
const intervalInputSchema = z.strictObject({
  successes: count,
  sampleCount: count.positive(),
  confidenceLevel: z.number().finite().gt(0).lt(1),
  intervalCount: count.positive(),
  intervalMethod: intervalMethodSchema,
});
export function calculatePolicySamplingInterval(raw: unknown) {
  const input = intervalInputSchema.parse(raw);
  if (input.successes > input.sampleCount)
    throw new Error("Success count exceeds completed trials");
  const q = input.successes / input.sampleCount;
  const beta =
    Math.log((2 * input.intervalCount) / (1 - input.confidenceLevel)) / input.sampleCount;
  if (input.intervalMethod === "simultaneous-Hoeffding-Bernoulli@1") {
    const error = Math.min(1, Math.sqrt(beta / 2));
    return { low: Math.max(0, q - error), high: Math.min(1, q + error), maximumError: error };
  }
  // Chernoff bounds on the two Bernoulli tails, then a union bound over all
  // reported events. KL inversion remains conservative; no normal approximation
  // turns rare or zero observations into a spurious zero upper bound.
  const padding = 1e-12;
  const divergence = (p: number) =>
    q * Math.log1p((q - p) / p) + (1 - q) * Math.log1p((p - q) / (1 - p));
  let low = 0,
    high = 1;
  if (input.successes === 0) high = -Math.expm1(-beta);
  else if (input.successes === input.sampleCount) low = Math.exp(-beta);
  else {
    let outside = 0,
      inside = q;
    for (let iteration = 0; iteration < 80; iteration++) {
      const middle = (outside + inside) / 2;
      if (divergence(middle) > beta) outside = middle;
      else inside = middle;
    }
    low = outside;
    outside = 1;
    inside = q;
    for (let iteration = 0; iteration < 80; iteration++) {
      const middle = (outside + inside) / 2;
      if (divergence(middle) > beta) outside = middle;
      else inside = middle;
    }
    high = outside;
  }
  low = Math.max(0, low - padding);
  high = Math.min(1, high + padding);
  return { low, high, maximumError: Math.max(q - low, high - q) };
}
const probability = z.number().finite().min(0).max(1);
const estimateSchema = z.strictObject({
  successes: count,
  estimate: probability,
  interval: z.strictObject({ low: probability, high: probability }),
});
export const seededPolicyEstimateSchema = z
  .strictObject({
    schemaVersion: z.literal("SeededPolicyEstimate@1"),
    visibility: z.literal("internal"),
    method: z.literal("counter-sha256-policy-sampling@1"),
    scope: z.literal("conditional-probability-under-declared-policy"),
    inputHash: sha,
    modelHash: sha,
    policyHash: sha,
    seedIdentity: sha,
    completedSamples: count.positive(),
    confidenceLevel: z.number().finite().gt(0).lt(1),
    intervalMethod: intervalMethodSchema,
    intervalNumericalPadding: z.number().nonnegative().optional(),
    maximumSamplingError: probability,
    objective: estimateSchema,
    routes: z.array(estimateSchema.extend({ routeId: text })).min(1),
    optimizationGap: z.literal("not-quantified"),
    modelSimplificationGap: z.literal("not-quantified"),
    statistics: z.strictObject({
      transitions: count,
      chanceSteps: count,
      decisionSteps: count,
      counterDraws: count,
    }),
    limitations: z.array(text).min(1),
  })
  .superRefine((value, context) => {
    // Refinements can run after nonfatal scalar issues. Leave invalid parameter
    // diagnostics to the outer schema rather than throwing from safeParse.
    if (
      !Number.isSafeInteger(value.completedSamples) ||
      value.completedSamples <= 0 ||
      !Number.isFinite(value.confidenceLevel) ||
      value.confidenceLevel <= 0 ||
      value.confidenceLevel >= 1
    )
      return;
    if (
      new Set(value.routes.map((route) => route.routeId)).size !== value.routes.length ||
      [value.objective, ...value.routes].some(
        (row) =>
          !Number.isSafeInteger(row.successes) ||
          row.successes < 0 ||
          row.successes > value.completedSamples ||
          row.estimate !== row.successes / value.completedSamples ||
          row.interval.low > row.estimate ||
          row.interval.high < row.estimate,
      )
    ) {
      context.addIssue({
        code: "custom",
        message: "Sample estimates do not reconcile with completed trials",
      });
      return;
    }
    let maximumError = 0;
    const inconsistent = [value.objective, ...value.routes].some((row) => {
      const expected = calculatePolicySamplingInterval({
        successes: row.successes,
        sampleCount: value.completedSamples,
        confidenceLevel: value.confidenceLevel,
        intervalCount: value.routes.length + 1,
        intervalMethod: value.intervalMethod,
      });
      maximumError = Math.max(maximumError, expected.maximumError);
      return row.interval.low !== expected.low || row.interval.high !== expected.high;
    });
    if (
      inconsistent ||
      maximumError !== value.maximumSamplingError ||
      value.intervalNumericalPadding !==
        (value.intervalMethod === "simultaneous-Chernoff-KL-Bernoulli@1" ? 1e-12 : undefined)
    ) {
      context.addIssue({
        code: "custom",
        message: "Retained sampling interval differs from its declared method and completed trials",
      });
    }
  });
export class SeededPolicyEvaluationError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(`${code}: ${message}`);
    this.name = "SeededPolicyEvaluationError";
  }
}
function fail(code: string, message: string): never {
  throw new SeededPolicyEvaluationError(code, message);
}
function unique(ids: readonly string[], label: string) {
  if (new Set(ids).size !== ids.length || ids.some((id) => typeof id !== "string" || !id.length))
    fail("SAMPLING_MODEL_INVALID", `Invalid ${label}.`);
}

/** Evaluates a fixed policy, never an oracle that chooses after seeing a future
 * outcome. A fresh lazy model isolates each complete trial. The simultaneous
 * bound concerns IID trials under that conditional model and declared policy;
 * it is not a bound on policy optimality or on unmodeled real-game effects. */
export function evaluateSeededPolicy(raw: unknown, factory: () => LazyPolicyModel) {
  const input = seededPolicyEvaluationInputSchema.parse(raw);
  unique(input.routeIds, "route identities");
  unique(input.objectiveRouteIds, "objective identities");
  if (input.objectiveRouteIds.some((id) => !input.routeIds.includes(id)))
    fail("SAMPLING_INPUT_INVALID", "Unknown objective event");
  input.routeIds.sort();
  input.objectiveRouteIds.sort();
  const inputHash = hash(input),
    seedIdentity = hash({
      algorithm: "counter-sha256-policy-sampling@1",
      seed: input.seed,
      modelHash: input.modelHash,
      policyHash: input.policyHash,
    });
  const statistics = { transitions: 0, chanceSteps: 0, decisionSteps: 0, counterDraws: 0 };
  const successes = new Map(input.routeIds.map((id) => [id, 0]));
  let objectiveSuccesses = 0;
  const modelNodes = new Map<string, string>(),
    policyChoices = new Map<string, string>();
  let declaredRoot: string | undefined;
  const bound = BigInt(1) << BigInt(64);
  for (let trial = 0; trial < input.sampleCount; trial++) {
    const model = factory();
    if (model.modelHash !== input.modelHash || model.policyHash !== input.policyHash)
      fail("SAMPLING_IDENTITY_MISMATCH", "Model or policy identity mismatch");
    if (declaredRoot !== undefined && model.root !== declaredRoot)
      fail("SAMPLING_MODEL_INVALID", "Model root changed across trials under one identity");
    declaredRoot = model.root;
    let nodeId = model.root,
      counter = 0;
    const visited = new Set<string>();
    function rank(total: bigint) {
      if (total <= BigInt(0) || total > bound)
        fail("SAMPLING_MASS_INVALID", "Chance mass exceeds counter range");
      const limit = bound - (bound % total);
      while (true) {
        if (++statistics.counterDraws > input.budget.maximumTransitions)
          fail("SAMPLING_BUDGET_EXCEEDED", "Counter draw budget exceeded; no partial estimate");
        const word = BigInt("0x" + hash({ seedIdentity, trial, counter: counter++ }).slice(0, 16));
        if (word < limit) return word % total;
      }
    }
    while (true) {
      if (++statistics.transitions > input.budget.maximumTransitions)
        fail("SAMPLING_BUDGET_EXCEEDED", "Transition budget exceeded; no partial estimate");
      if (visited.has(nodeId))
        fail(
          "SAMPLING_MODEL_CYCLE",
          "A trial revisited a model state; bounded unfolding is required",
        );
      visited.add(nodeId);
      const node = model.getNode(nodeId);
      if (!node || node.id !== nodeId) fail("SAMPLING_MODEL_INVALID", "Unbound model node");
      const identity = hash(
        node.kind === "terminal"
          ? { ...node, achievedRouteIds: [...node.achievedRouteIds].sort() }
          : node.kind === "decision"
            ? {
                ...node,
                actions: [...node.actions].sort((a, b) => a.actionId.localeCompare(b.actionId)),
              }
            : {
                ...node,
                outcomes: [...node.outcomes].sort(
                  (a, b) => a.target.localeCompare(b.target) || a.weight - b.weight,
                ),
              },
      );
      const prior = modelNodes.get(node.id);
      if (prior && prior !== identity)
        fail("SAMPLING_MODEL_INVALID", "Model state changed across trials under one identity");
      modelNodes.set(node.id, identity);
      if (node.kind === "terminal") {
        unique(node.achievedRouteIds, "terminal events");
        if (node.achievedRouteIds.some((id) => !successes.has(id)))
          fail("SAMPLING_MODEL_INVALID", "Unbound terminal event");
        for (const id of node.achievedRouteIds) successes.set(id, successes.get(id)! + 1);
        if (input.objectiveRouteIds.some((id) => node.achievedRouteIds.includes(id)))
          objectiveSuccesses++;
        break;
      }
      if (node.kind === "decision") {
        statistics.decisionSteps++;
        if (!node.actions.length) fail("SAMPLING_MODEL_INVALID", "Empty decision");
        unique(
          node.actions.map((action) => action.actionId),
          "policy actions",
        );
        const actions = [...node.actions].sort((a, b) => a.actionId.localeCompare(b.actionId));
        const chosen = model.selectAction(node.id, actions),
          action = actions.find((action) => action.actionId === chosen);
        if (!action)
          fail("SAMPLING_POLICY_INVALID", "Unknown policy action; no default is substituted");
        const previous = policyChoices.get(node.id);
        if (previous && previous !== chosen)
          fail("SAMPLING_POLICY_INVALID", "Policy action changed across trials under one identity");
        policyChoices.set(node.id, chosen);
        nodeId = action.target;
        continue;
      }
      if (node.kind !== "chance" || !node.outcomes.length)
        fail("SAMPLING_MODEL_INVALID", "Invalid model node kind or empty chance mass");
      statistics.chanceSteps++;
      if (
        node.outcomes.some(
          (outcome) => !Number.isSafeInteger(outcome.weight) || outcome.weight <= 0,
        )
      )
        fail("SAMPLING_MASS_INVALID", "Invalid chance weight");
      const outcomes = [...node.outcomes].sort(
        (a, b) => a.target.localeCompare(b.target) || a.weight - b.weight,
      );
      let selected = rank(
        outcomes.reduce((sum, outcome) => sum + BigInt(outcome.weight), BigInt(0)),
      );
      for (const outcome of outcomes) {
        const weight = BigInt(outcome.weight);
        if (selected < weight) {
          nodeId = outcome.target;
          break;
        }
        selected -= weight;
      }
    }
  }
  // Union bound over the objective and every route, without assuming that route
  // events are independent. Fixed N avoids optional-stopping undercoverage.
  const intervalMethod =
    input.schemaVersion === "SeededPolicyEvaluationInput@2"
      ? input.intervalMethod
      : "simultaneous-Hoeffding-Bernoulli@1";
  let maximumSamplingError = 0;
  const estimate = (successes: number) => {
    const interval = calculatePolicySamplingInterval({
      successes,
      sampleCount: input.sampleCount,
      confidenceLevel: input.confidenceLevel,
      intervalCount: input.routeIds.length + 1,
      intervalMethod,
    });
    maximumSamplingError = Math.max(maximumSamplingError, interval.maximumError);
    return {
      successes,
      estimate: successes / input.sampleCount,
      interval: { low: interval.low, high: interval.high },
    };
  };
  const objective = estimate(objectiveSuccesses),
    routes = input.routeIds.map((routeId) => ({ routeId, ...estimate(successes.get(routeId)!) }));
  return seededPolicyEstimateSchema.parse({
    schemaVersion: "SeededPolicyEstimate@1",
    visibility: "internal",
    method: "counter-sha256-policy-sampling@1",
    scope: "conditional-probability-under-declared-policy",
    inputHash,
    modelHash: input.modelHash,
    policyHash: input.policyHash,
    seedIdentity,
    completedSamples: input.sampleCount,
    confidenceLevel: input.confidenceLevel,
    intervalMethod,
    maximumSamplingError,
    ...(intervalMethod === "simultaneous-Chernoff-KL-Bernoulli@1"
      ? { intervalNumericalPadding: 1e-12 }
      : {}),
    objective,
    routes,
    optimizationGap: "not-quantified",
    modelSimplificationGap: "not-quantified",
    statistics,
    limitations: [
      "Sampling intervals concern complete independent trials under the declared conditional model and fixed policy, using a reproducible pseudorandom counter stream.",
      "No optimal-policy gap or unmodeled real-game effect is quantified by the sampling interval.",
      "Conditional model event probabilities are not real-game win rates or calibrated heuristic power confidence.",
    ],
  });
}
