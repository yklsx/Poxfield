import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { evaluateSeededPolicy, type LazyPolicyModel } from "./seeded-policy-evaluation";

export const SHARED_POLICY_KERNEL_EXECUTION = Object.freeze({
  version: "SharedPolicyKernelExecution@1",
  scope: "one-explicit-evaluation-only",
  randomness: "independent-trial-counter-stream-unchanged",
  budget: "cumulative-distinct-observed-nodes-no-eviction-or-fallback",
});

/** Reuses only a deterministic transition graph. Trial counters and event
 * counts remain owned by the sampler; no physical state is advanced here. */
export function evaluateReusableSeededPolicy(
  request: Parameters<typeof evaluateSeededPolicy>[0],
  factory: () => LazyPolicyModel,
  options: { maximumObservedNodes: number },
) {
  const maximum = options.maximumObservedNodes;
  if (!Number.isSafeInteger(maximum) || maximum < 1)
    throw Error("Invalid shared kernel cache budget");
  const source = factory(),
    observed = new Set<string>();
  const kernel: LazyPolicyModel = {
    ...source,
    getNode(id) {
      if (!observed.has(id)) {
        if (observed.size >= maximum)
          throw Error("Shared kernel cache budget exceeded; no partial estimate");
        observed.add(id);
      }
      return source.getNode(id);
    },
  };
  // evaluateSeededPolicy still validates identity and stable node/action content
  // on every visit. The source compiler retains its independent allocation and
  // operation budgets, including states allocated but not observed by a trial.
  const estimate = evaluateSeededPolicy(request, () => kernel);
  const execution = {
    schemaVersion: SHARED_POLICY_KERNEL_EXECUTION.version,
    policyHash: hash(SHARED_POLICY_KERNEL_EXECUTION),
    sourceModelHash: source.modelHash,
    sourcePolicyHash: source.policyHash,
    maximumObservedNodes: maximum,
    observedNodes: observed.size,
    evaluationInputHash: estimate.inputHash,
  };
  return { estimate, execution: { ...execution, executionHash: hash(execution) } };
}
