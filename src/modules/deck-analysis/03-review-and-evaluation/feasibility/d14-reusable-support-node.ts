import { knownComboWindowInputSchema } from "./d14-readiness-contracts";
import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { defineDeterministicNode, bindNodeCacheDependencies } from "@/lib/workflow/engine";
import { advancedAnalysisHandoffV4Schema } from "../../02-advanced-analysis/workflow-v2";
import {
  createD14SupportReadinessNode,
  d14WindowNodeInputSchema,
  createInputValidator,
} from "./d14-window-node";
import { evaluateD14ReusableSupport } from "./d14-readiness-evaluation";
import {
  conditionalSupportReadinessSchema,
  d14SupportSelectionSchema,
} from "./d14-sampled-contracts";
import { SHARED_POLICY_KERNEL_EXECUTION } from "../kernel/shared-policy-kernel";

const sha = z.string().regex(/^[a-f0-9]{64}$/);
export const d14ReusableExecutionSchema = z.strictObject({
  policyVersion: z.literal("SharedPolicyKernelExecution@1"),
  maximumObservedNodes: z.number().int().min(1).max(10000),
});
const receiptSchema = z.strictObject({
  schemaVersion: z.literal("SharedPolicyKernelExecution@1"),
  policyHash: sha,
  sourceModelHash: sha,
  sourcePolicyHash: sha,
  maximumObservedNodes: z.number().int().positive(),
  observedNodes: z.number().int().positive(),
  evaluationInputHash: sha,
  executionHash: sha,
});
export const d14ReusableSupportSchema = z
  .strictObject({
    schemaVersion: z.literal("D14ReusableSupportReport@1"),
    visibility: z.literal("internal"),
    execution: d14ReusableExecutionSchema,
    readiness: conditionalSupportReadinessSchema,
    windowExecutions: z.array(
      z.strictObject({ turn: z.number().int().positive(), receipt: receiptSchema.nullable() }),
    ),
    bindingHash: sha,
  })
  .superRefine((value, context) => {
    const { bindingHash, ...body } = value;
    if (
      hash(body) !== bindingHash ||
      value.windowExecutions.length !== value.readiness.windows.length
    )
      context.addIssue({
        code: "custom",
        message: "Reusable D14 binding or window coverage mismatch",
      });
    for (const [i, w] of value.readiness.windows.entries()) {
      const e = value.windowExecutions[i];
      if (!e || e.turn !== w.turn || Boolean(e.receipt) !== Boolean(w.estimate)) {
        context.addIssue({ code: "custom", message: "Reusable D14 execution omitted a window" });
        continue;
      }
      if (e.receipt && w.estimate) {
        const { executionHash, ...r } = e.receipt;
        if (
          hash(r) !== executionHash ||
          r.policyHash !== hash(SHARED_POLICY_KERNEL_EXECUTION) ||
          r.sourceModelHash !== w.estimate.modelHash ||
          r.sourcePolicyHash !== w.estimate.policyHash ||
          r.evaluationInputHash !== w.estimate.inputHash ||
          r.maximumObservedNodes !== value.execution.maximumObservedNodes ||
          r.observedNodes > r.maximumObservedNodes
        )
          context.addIssue({ code: "custom", message: "Reusable D14 execution receipt mismatch" });
      }
    }
  });

/** A distinct node boundary retains the source-model report and adds an
 * explicitly selected execution policy. Old consumers reject this envelope. */
export function createD14ReusableSupportNode(
  options: Pick<Parameters<typeof createD14SupportReadinessNode>[0], "reference" | "reader"> & {
    selection: unknown;
    execution: unknown;
  },
) {
  const execution = d14ReusableExecutionSchema.parse(options.execution),
    selection = d14SupportSelectionSchema.parse(options.selection);
  if (
    selection.schemaVersion !== "D14SupportSelection@18" &&
    selection.schemaVersion !== "D14SupportSelection@19"
  )
    throw Error("Reusable support requires the complete equipment source contract");
  const base = createD14SupportReadinessNode({
      ...options,
      sampling: selection.sampling,
      recoveryModel: selection.recoveryModel,
      sharedSupportModel: selection.sharedSupportModel,
      componentSupportModel: selection.componentSupportModel,
      supportScenarios: selection.supportScenarios,
      turns: selection.turns,
    }),
    outputSchema = z.strictObject({ reusableSupport: d14ReusableSupportSchema });
  function calculate(raw: Record<string, unknown>) {
    const input = d14WindowNodeInputSchema
      .extend({ advanced: advancedAnalysisHandoffV4Schema })
      .parse(raw);
    const advanced = input.advanced,
      basic = input.basic;
    createInputValidator(options)({
      basic,
      finalLedger: input.finalLedger,
      ruleReference: input.ruleReference,
    });
    if (
      advanced.snapshotHash !== basic.snapshot.contentHash ||
      advanced.basicHandoffHash !== hash(basic)
    )
      throw Error("Reusable D14 parent identity mismatch");
    const request = {
      basic,
      ledger: input.finalLedger,
      reference: input.ruleReference,
      knownComboInput: knownComboWindowInputSchema.parse({
        schemaVersion: "KnownComboWindowInput@1" as const,
        snapshotHash: advanced.snapshotHash,
        cardFactsHash: hash(basic.cardFacts),
        sourceHandoffHash: hash(advanced),
        evaluationMode: advanced.knownCombos.evaluationMode,
        retrieval: advanced.knownCombos.retrieval,
        routeGroups: advanced.knownCombos.routeGroups,
      }),
    };
    const result = evaluateD14ReusableSupport(request, options.reader, selection, execution);
    base.validateOutput!(raw, { supportReadiness: result.readiness });
    return result;
  }
  return defineDeterministicNode({
    ...base,
    manifest: {
      ...base.manifest,
      version: selection.schemaVersion === "D14SupportSelection@19" ? "2.74.0" : "2.68.0",
      outputSchema: "D14ReusableSupportReport@1",
      cacheDependencies: bindNodeCacheDependencies({
        source: base.manifest.cacheDependencies,
        execution,
        policy: SHARED_POLICY_KERNEL_EXECUTION,
      }),
      cachePolicy: "complete source selection + explicit reusable execution + producer version",
    },
    outputSchema,
    writes: { reusableSupport: "D14ReusableSupportReport@1" },
    execute: (raw) => ({ reusableSupport: calculate(raw) }),
    validateOutput: (raw, output) => {
      const parsed = outputSchema.parse(output);
      if (hash(parsed.reusableSupport.execution) !== hash(execution))
        throw Error("Reusable D14 execution selection mismatch");
      if (hash(parsed.reusableSupport) !== hash(calculate(raw)))
        throw Error("Reusable D14 result differs from source recomputation");
    },
  });
}
