import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { bindNodeCacheDependencies, defineDeterministicNode } from "@/lib/workflow/engine";
import {
  pinnedRulesReferenceSchema,
  resolveAndVerifyPinnedRules,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
import {
  module3AlignedInputV2Schema,
  onlineReviewResultV2Schema,
  finalLedgerV2Schema,
} from "../contracts";
import { createD14ReadinessNode } from "./d14-window-node";
import { D14_READINESS_POLICY } from "./d14-readiness-evaluation";
import { jointReadinessEvaluationSchema } from "./d14-readiness-contracts";
import {
  REVIEWED_CONTEXT_POLICY,
  reviewedContextReceiptSchema,
  verifyReviewedAnalysisContext,
} from "../audit/review-context";

export const REVIEWED_D14_VERSION = "2.2.0";
export function hashReviewedWindowInput(reviewedContextHash: string, readinessInputHash: string) {
  return hash({ nodeVersion: REVIEWED_D14_VERSION, reviewedContextHash, readinessInputHash });
}
export const reviewedJointFeasibilitySchema = z
  .strictObject({
    schemaVersion: z.literal("ReviewedJointFeasibilityReport@1"),
    nodeVersion: z.literal(REVIEWED_D14_VERSION),
    visibility: z.literal("internal"),
    inputHash: z.string().regex(/^[a-f0-9]{64}$/),
    reviewedContext: reviewedContextReceiptSchema,
    readinessCalculation: jointReadinessEvaluationSchema,
  })
  .superRefine((value, context) => {
    if (
      value.reviewedContext.snapshotHash !== value.readinessCalculation.snapshotHash ||
      value.reviewedContext.ledgerContentHash !== value.readinessCalculation.ledgerHash ||
      value.inputHash !==
        hashReviewedWindowInput(
          value.reviewedContext.reviewedContextHash,
          value.readinessCalculation.inputHash,
        )
    ) {
      context.addIssue({
        code: "custom",
        message: "Reviewed D-14 calculation/context binding mismatch",
      });
    }
  });

/** A new node contract: verify the current audited parents before calling the
 * existing calculation core. Neither historical reports nor inputs are relabeled. */
export function createReviewedD14Node(options: Parameters<typeof createD14ReadinessNode>[0]) {
  const core = createD14ReadinessNode(options);
  const selected = resolveAndVerifyPinnedRules(options.reference, options.reader).reference;
  const inputSchema = z.strictObject({
    alignedInput: module3AlignedInputV2Schema,
    reviewResult: onlineReviewResultV2Schema,
    finalLedger: finalLedgerV2Schema,
    ruleReference: pinnedRulesReferenceSchema,
  });
  const outputSchema = z.strictObject({ reviewedJointWindows: reviewedJointFeasibilitySchema });
  function validateInput(raw: unknown) {
    const input = inputSchema.parse(raw),
      { alignedInput } = input;
    const reviewedContext = verifyReviewedAnalysisContext({
      schemaVersion: "ReviewedAnalysisContextInput@1",
      basic: alignedInput.basic,
      advanced: alignedInput.advanced,
      reviewResult: input.reviewResult,
      finalLedger: input.finalLedger,
    });
    if (
      alignedInput.snapshotHash !== reviewedContext.snapshotHash ||
      alignedInput.basicHandoffHash !== reviewedContext.basicHandoffHash ||
      alignedInput.advancedHandoffHash !== reviewedContext.advancedHandoffHash
    )
      throw new Error("D-14 aligned context header mismatch");
    const coreInput = {
      basic: alignedInput.basic,
      advanced: alignedInput.advanced,
      finalLedger: input.finalLedger,
      ruleReference: input.ruleReference,
    };
    return { reviewedContext, coreInput };
  }
  return defineDeterministicNode({
    manifest: {
      ...core.manifest,
      version: REVIEWED_D14_VERSION,
      responsibility:
        "Verify same-input audit and ledger closure, then evaluate source-bound starting readiness with explicit calculation provenance.",
      inputSchema:
        "Module3AlignedInput@2 + OnlineReviewResultV2@1 + FinalLedgerV2@1 + PinnedRulesReference@1",
      outputSchema: "ReviewedJointFeasibilityReport@1",
      dependencies: ["M3-INPUT", "A-31", "A-32"],
      cachePolicy:
        "complete aligned input + audit + ledger + rules + calculation/verifier policy content + node version",
      cacheDependencies: bindNodeCacheDependencies({
        [D14_READINESS_POLICY.version]: D14_READINESS_POLICY,
        [REVIEWED_CONTEXT_POLICY.version]: REVIEWED_CONTEXT_POLICY,
        PinnedWindowRules: selected,
      }),
    },
    inputSchema,
    outputSchema,
    reads: {
      alignedInput: "Module3AlignedInput@2",
      reviewResult: "OnlineReviewResultV2@1",
      finalLedger: "FinalLedgerV2@1",
      ruleReference: "PinnedRulesReference@1",
    },
    writes: { reviewedJointWindows: "ReviewedJointFeasibilityReport@1" },
    execute: async (raw, context) => {
      const { reviewedContext, coreInput } = validateInput(raw);
      const calculation = await core.execute(coreInput, context);
      const readinessCalculation = jointReadinessEvaluationSchema.parse(calculation.jointWindows);
      return {
        reviewedJointWindows: reviewedJointFeasibilitySchema.parse({
          schemaVersion: "ReviewedJointFeasibilityReport@1",
          nodeVersion: REVIEWED_D14_VERSION,
          visibility: "internal",
          reviewedContext,
          readinessCalculation,
          inputHash: hashReviewedWindowInput(
            reviewedContext.reviewedContextHash,
            readinessCalculation.inputHash,
          ),
        }),
      };
    },
    validateOutput: (raw, output) => {
      const { reviewedContext, coreInput } = validateInput(raw),
        result = outputSchema.parse(output).reviewedJointWindows;
      if (hash(result.reviewedContext) !== hash(reviewedContext))
        throw new Error("D-14 output does not bind the current reviewed context");
      core.validateOutput?.(coreInput, { jointWindows: result.readinessCalculation });
    },
  });
}
