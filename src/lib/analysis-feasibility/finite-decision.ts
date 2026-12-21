import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";

/** Exact observed-state decision algebra. Source compilation and game-rule coverage remain separate responsibilities. */
const id = z.string().min(1).max(160);
const graphBodySchema = z.object({
  root: id, routeIds: z.array(id).min(1).max(32), objectiveRouteIds: z.array(id).min(1).max(32),
  nodes: z.array(z.discriminatedUnion("kind", [
    z.object({ id, kind: z.literal("terminal"), achievedRouteIds: z.array(id).max(32) }).strict(),
    z.object({ id, kind: z.literal("chance"), outcomes: z.array(z.object({ target: id, weight: z.number().int().positive().max(1000000) }).strict()).min(1).max(1000) }).strict(),
    z.object({ id, kind: z.literal("decision"), actions: z.array(z.object({ actionId: id, target: id }).strict()).min(1).max(128) }).strict(),
  ])).min(1).max(10000),
  budget: z.object({ maximumStates: z.number().int().min(1).max(10000), maximumEdges: z.number().int().min(1).max(50000), maximumArithmeticOperations: z.number().int().min(1).max(1000000), maximumIntegerBits: z.number().int().min(1).max(32768) }).strict(),
}).strict();
const modelSchema = graphBodySchema.extend({
  schemaVersion: z.literal("FiniteObservedDecision@1"), origin: z.literal("derived-mutation"), semantics: z.literal("observed-state-chance-dag"),
}).strict();
const sourceBoundModelSchema = graphBodySchema.extend({
  schemaVersion: z.literal("FiniteObservedDecision@2"), origin: z.literal("source-bound-compiler"), semantics: z.literal("observed-state-chance-dag"),
  compilerInputHash: z.string().regex(/^[a-f0-9]{64}$/), compilerVersion: z.string().min(1),
  programHashes: z.array(z.string().regex(/^[a-f0-9]{64}$/)).min(1).refine(values => new Set(values).size === values.length),
}).strict();
export const sourceBoundDecisionSchema = sourceBoundModelSchema;
export class FiniteDecisionError extends Error {
  constructor(readonly code: string, message: string) { super(`${code}: ${message}`); this.name = "FiniteDecisionError"; }
}
type Fraction = { n: bigint; d: bigint };
type Value = { objective: Fraction; routes: Fraction[] };
const zero = { n: BigInt(0), d: BigInt(1) }, one = { n: BigInt(1), d: BigInt(1) };
function display(value: Fraction): number {
  if (value.n === BigInt(0)) return 0;
  let exponent = value.n.toString(2).length - value.d.toString(2).length;
  if (exponent <= 0 && (value.n << BigInt(-exponent)) < value.d) exponent--;
  const subnormal = exponent < -1022, shift = subnormal ? 1074 : 52 - exponent;
  const mantissa = ((value.n << BigInt(shift)) + value.d / BigInt(2)) / value.d;
  return subnormal ? Number(mantissa) * Number.MIN_VALUE : Number(mantissa) / 2 ** 52 * 2 ** exponent;
}
const exported = (value: Fraction) => ({ numerator: String(value.n), denominator: String(value.d), value: display(value) });
function fail(code: string, message: string): never { throw new FiniteDecisionError(code, message); }
function unique(values: string[], label: string) { if (new Set(values).size !== values.length) fail("DECISION_INPUT_INVALID", `Duplicate ${label}.`); }

/** Bellman max is outside each action's future expectation, never inside future worlds. */
function evaluateDecision(input: z.infer<typeof graphBodySchema>) {
  const nodes = new Map(input.nodes.map((node) => [node.id, node]));
  unique(input.nodes.map((node) => node.id), "node identities"); unique(input.routeIds, "route identities"); unique(input.objectiveRouteIds, "objective identities");
  if (!nodes.has(input.root) || input.objectiveRouteIds.some((route) => !input.routeIds.includes(route))) fail("DECISION_INPUT_INVALID", "Unknown root or objective route.");
  if (nodes.size > input.budget.maximumStates) fail("DECISION_STATE_BUDGET", "State budget exceeded; no result.");
  const successors = new Map<string, string[]>(), indegrees = new Map(input.nodes.map((node) => [node.id, 0]));
  let edges = 0, operations = 0;
  for (const node of input.nodes) {
    if (node.kind === "terminal") {
      unique(node.achievedRouteIds, "terminal event identities");
      if (node.achievedRouteIds.some((route) => !input.routeIds.includes(route))) fail("DECISION_INPUT_INVALID", "Unknown terminal event.");
    }
    if (node.kind === "decision") unique(node.actions.map((action) => action.actionId), "action identities");
    const targets = node.kind === "terminal" ? [] : node.kind === "chance" ? node.outcomes.map((edge) => edge.target) : node.actions.map((edge) => edge.target);
    edges += targets.length;
    if (edges > input.budget.maximumEdges) fail("DECISION_EDGE_BUDGET", "Edge budget exceeded; no result.");
    if (targets.some((target) => !nodes.has(target))) fail("DECISION_INPUT_INVALID", "Unknown successor.");
    for (const target of targets) indegrees.set(target, indegrees.get(target)! + 1);
    successors.set(node.id, targets);
  }
  const reachable = new Set([input.root]), pending = [input.root];
  for (let i = 0; i < pending.length; i++) for (const target of successors.get(pending[i])!) if (!reachable.has(target)) { reachable.add(target); pending.push(target); }
  if (reachable.size !== nodes.size) fail("DECISION_INPUT_INVALID", "Unreachable declared states are not silently discarded.");
  const queue = [...indegrees].filter(([, count]) => count === 0).map(([id]) => id).sort(), order: string[] = [];
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const id = queue[cursor]; order.push(id);
    for (const target of successors.get(id)!) { indegrees.set(target, indegrees.get(target)! - 1); if (indegrees.get(target) === 0) queue.push(target); }
  }
  if (order.length !== nodes.size) fail("DECISION_CYCLE", "Decision graph must be a finite DAG; loops require explicit bounded unfolding.");
  const spend = () => { if (++operations > input.budget.maximumArithmeticOperations) fail("DECISION_ARITHMETIC_BUDGET", "Arithmetic budget exceeded; no result."); };
  function fraction(n: bigint, d: bigint): Fraction {
    spend();
    if (d <= BigInt(0) || n < BigInt(0)) fail("DECISION_MASS_INVALID", "Invalid rational mass.");
    if (n.toString(2).length > input.budget.maximumIntegerBits || d.toString(2).length > input.budget.maximumIntegerBits) fail("DECISION_INTEGER_BUDGET", "Exact integer budget exceeded; no rounding or sampling.");
    let a = n, b = d;
    while (b) { spend(); [a, b] = [b, a % b]; }
    return { n: n / a, d: d / a };
  }
  const add = (a: Fraction, b: Fraction) => fraction(a.n * b.d + b.n * a.d, a.d * b.d);
  const weighted = (value: Fraction, weight: bigint, total: bigint) => fraction(value.n * weight, value.d * total);
  const compare = (a: Fraction, b: Fraction) => { spend(); const left = a.n * b.d, right = b.n * a.d; return left < right ? -1 : left > right ? 1 : 0; };
  const values = new Map<string, Value>(), chosen = new Map<string, { actionId: string; target: string }>();
  for (const id of order.reverse()) {
    const node = nodes.get(id)!;
    if (node.kind === "terminal") {
      values.set(id, { objective: input.objectiveRouteIds.some((route) => node.achievedRouteIds.includes(route)) ? one : zero, routes: input.routeIds.map((route) => node.achievedRouteIds.includes(route) ? one : zero) }); continue;
    }
    if (node.kind === "decision") {
      const actions = [...node.actions].sort((a, b) => a.actionId.localeCompare(b.actionId));
      let best = actions[0];
      for (const action of actions.slice(1)) if (compare(values.get(action.target)!.objective, values.get(best.target)!.objective) > 0) best = action;
      chosen.set(id, best); values.set(id, values.get(best.target)!); continue;
    }
    const outcomes = [...node.outcomes].sort((a, b) => a.target.localeCompare(b.target) || a.weight - b.weight);
    const total = outcomes.reduce((sum, outcome) => sum + BigInt(outcome.weight), BigInt(0));
    const result: Value = { objective: zero, routes: input.routeIds.map(() => zero) };
    for (const outcome of outcomes) {
      const child = values.get(outcome.target)!, weight = BigInt(outcome.weight);
      result.objective = add(result.objective, weighted(child.objective, weight, total));
      result.routes = result.routes.map((value, index) => add(value, weighted(child.routes[index], weight, total)));
    }
    values.set(id, result);
  }
  const active = new Set([input.root]), activeQueue = [input.root];
  for (let i = 0; i < activeQueue.length; i++) {
    const node = nodes.get(activeQueue[i])!;
    const targets = node.kind === "decision" ? [chosen.get(node.id)!.target] : successors.get(node.id)!;
    for (const target of targets) if (!active.has(target)) { active.add(target); activeQueue.push(target); }
  }
  const result = values.get(input.root)!;
  if (result.objective.n > result.objective.d || result.routes.some((value) => value.n > value.d)) fail("DECISION_MASS_INVALID", "Probability mass exceeded one.");
  return {
    objectiveProbability: exported(result.objective), routeProbabilities: input.routeIds.map((routeId, index) => ({ routeId, probability: exported(result.routes[index]) })),
    policy: [...chosen].filter(([id]) => active.has(id)).sort(([a], [b]) => a.localeCompare(b)).map(([nodeId, action]) => ({ nodeId, actionId: action.actionId })),
    statistics: { states: nodes.size, edges, arithmeticOperations: operations },

  };
}

/** Historical research contract; neither input nor output is upgraded implicitly. */
export function solveFiniteDecision(raw: unknown) {
  const parsed = modelSchema.safeParse(raw);
  if (!parsed.success) fail("DECISION_INPUT_INVALID", parsed.error.message);
  return {
    schemaVersion: "FiniteObservedDecisionResult@1" as const, origin: "derived-mutation" as const,
    ...evaluateDecision(parsed.data),
    limitations: ["Abstract observed-state DAG only. A future card compiler must prove that decision state contains no unobserved future information.", "All route probabilities share the policy selected for the declared union objective; they are not separately optimized marginals.", "No card mechanics, opponent model, production node, score or predicted winning turn is inferred."]
  };
}

/** Solve a newly compiled graph with explicit identity; this does not certify
 * the compiler's rules or make a workflow/provider acceptance claim. */
export function solveSourceBoundDecision(raw: unknown) {
  const parsed = sourceBoundModelSchema.safeParse(raw);
  if (!parsed.success) fail("DECISION_INPUT_INVALID", parsed.error.message);
  const input = parsed.data;
  return {
    schemaVersion: "SourceBoundDecisionResult@1" as const, executionKind: "deterministic-rule-model" as const,
    compilerInputHash: input.compilerInputHash, compilerVersion: input.compilerVersion, programHashes: input.programHashes,
    graphHash: hash(input), ...evaluateDecision(input),
    limitations: ["Exact probabilities for the declared observed-state graph only; rule bindings and observation validity must be established by its compiler.",
      "All marginal events use the same policy selected for the union objective; no independence assumption is introduced.",
      "This arithmetic result is not a workflow Gate, provider certification, score or predicted winning turn."],
  };
}
