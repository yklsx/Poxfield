import { assertWorkflowNumericRoleEvaluation } from "../../01-basic-analysis/roles/provisional-role-evaluation";
import { type WorkflowNumericRoles } from "../roles/numeric-role-consumption";
import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  NodeRegistry,
  bindNodeCacheDependencies,
  defineDeterministicNode,
  defineSemanticNode,
} from "@/lib/workflow/engine";
import {
  basicAnalysisHandoffV7Schema,
  basicAnalysisHandoffV9Schema,
} from "../../01-basic-analysis/basic-v2";
import { advancedAnalysisHandoffV6Schema } from "../../02-advanced-analysis/workflow-v2";
import {
  A31_REVIEW_V36_IMPORT_MANIFEST,
  A31_REVIEW_V36_MANIFEST,
  A31_REVIEW_V36_VERSION,
  A32_LEDGER_V45_MANIFEST,
  a31BatchedReviewSubmissionSchema,
  bindAndMergeA31BatchedSubmission,
  buildFinalLedgerV3,
  executeA31BatchedWithModelProvider,
  type A31BatchBudget,
  type A31BatchedReviewSubmission,
} from "../audit/discovered-engine-audit";
import {
  D14_DISCOVERED_ENGINE_VERSION,
  DISCOVERED_ENGINE_CONTRIBUTION_POLICY_V1,
  DISCOVERED_ENGINE_FEASIBILITY_POLICY_V1,
  M3_HANDOFF_DISCOVERED_ENGINE_VERSION,
  M3_INPUT_DISCOVERED_ENGINE_VERSION,
  R40_DISCOVERED_ENGINE_VERSION,
  R41_DISCOVERED_ENGINE_VERSION,
  R42_DISCOVERED_ENGINE_VERSION,
  R43_DISCOVERED_ENGINE_VERSION,
  applyDiscoveredEngineAttributionInR40,
  applyPrerequisiteCorrectionsInR42,
  attachDiscoveredEngineDeltaNotesInR43,
  evaluateDiscoveredEnginesInD14,
} from "../audit/discovered-engine-evaluation";
import {
  bracketAssessmentV2Schema,
  deckFeatureVectorV2Schema,
  evidenceConfidenceAssessmentV2Schema,
  finalLedgerV2Schema,
  jointFeasibilityReportSchema,
  module3AlignedInputV3Schema,
  module3PolicyBundleSchema,
  onlineReviewPackageV2Schema,
  onlineReviewResultV2Schema,
  playerIntentDeclarationSchema,
  powerEstimateV2Schema,
  reviewEvaluationHandoffSchema,
  type Module3AlignedInput,
  type Module3PolicyBundle,
  type OnlineReviewPackageV2,
  type PlayerIntentDeclaration,
  type ReviewEvaluationHandoff,
} from "../contracts";
import {
  D14_FEASIBILITY_V1_MANIFEST,
  analyzeJointFeasibility,
} from "../feasibility/joint-feasibility";
import {
  R40_FEATURE_V2_MANIFEST,
  aggregateDeckFeaturesV2,
} from "../evaluation/feature-aggregate-v2";
import { R41_POWER_V2_MANIFEST, estimatePowerV2 } from "../evaluation/power-estimate-v2";
import { evaluatePowerV3 } from "../evaluation/structural-power/power-estimate";
import { R42_BRACKET_V2_MANIFEST, assessBracketV2 } from "../evaluation/bracket-policy-v2";
import {
  R43_CONFIDENCE_V2_MANIFEST,
  assessEvidenceConfidenceV2,
} from "../evaluation/evidence-confidence-v2";
import { M3_HANDOFF_V1_MANIFEST, buildReviewEvaluationHandoff } from "../handoff";
import { M3_INPUT_V1_MANIFEST, type Module3ReviewProviderOptions } from "./workflow-declarations";
import { alignModule3InputsV45 } from "./workflow-alignment";

export function createReviewWorkflowV45Registry(options?: {
  roleAware?: boolean;
  batchBudget?: Partial<A31BatchBudget>;
  reviewProvider?: Module3ReviewProviderOptions;
}): NodeRegistry {
  const registry = new NodeRegistry();
  const roleAware = options?.roleAware ?? false;
  const basicSchema = roleAware ? basicAnalysisHandoffV9Schema : basicAnalysisHandoffV7Schema;
  const basicContract = roleAware ? "BasicAnalysisHandoff@9" : "BasicAnalysisHandoff@7";
  const numericRoleSchema = z.custom<WorkflowNumericRoles>(
    (v) => typeof v === "object" && v !== null && "workflowBindingHash" in v,
  );

  const m3InputIn = z.strictObject({
    basic: basicSchema,
    advanced: advancedAnalysisHandoffV6Schema,
    policies: module3PolicyBundleSchema,
    reviewPackage: onlineReviewPackageV2Schema.nullable(),
    playerIntent: playerIntentDeclarationSchema.nullable(),
  });

  registry.register(
    defineDeterministicNode({
      manifest: {
        ...M3_INPUT_V1_MANIFEST,
        version: M3_INPUT_DISCOVERED_ENGINE_VERSION,
        inputSchema: `${basicContract} + AdvancedAnalysisHandoff@6 + Module3PolicyBundle@1`,
        outputSchema: "Module3AlignedInput@3",
        responsibility:
          "Align BasicAnalysisHandoff, AdvancedAnalysisHandoff@6 (including S-25 provenance/hash verification), policies, and optional playerIntent.",
      },
      inputSchema: m3InputIn,
      outputSchema: z.strictObject({ alignedInput: module3AlignedInputV3Schema }),
      reads: {
        basic: basicContract,
        advanced: "AdvancedAnalysisHandoff@6",
        policies: "Module3PolicyBundle@1",
        reviewPackage: "OnlineReviewPackageV2@1|null",
        playerIntent: "PlayerIntentDeclaration@1|null",
      },
      writes: { alignedInput: "Module3AlignedInput@3" },
      execute: (raw) => {
        const parsed = m3InputIn.parse(raw);
        return { alignedInput: alignModule3InputsV45(parsed, roleAware) };
      },
    }),
  );

  const a31In = z.strictObject({
    alignedInput: module3AlignedInputV3Schema,
    batchedReviewSubmission: a31BatchedReviewSubmissionSchema.nullable(),
  });
  const a31Out = z.strictObject({ reviewResult: onlineReviewResultV2Schema });

  if (options?.reviewProvider) {
    const providerOpts = options.reviewProvider;
    registry.register(
      defineSemanticNode({
        manifest: {
          ...A31_REVIEW_V36_MANIFEST,
          timeoutMs: providerOpts.timeoutMs
            ? providerOpts.timeoutMs * 4
            : A31_REVIEW_V36_MANIFEST.timeoutMs,
        },
        inputSchema: a31In,
        outputSchema: a31Out,
        reads: {
          alignedInput: "Module3AlignedInput@3",
          batchedReviewSubmission: "A31BatchedReviewSubmission@1|null",
        },
        writes: { reviewResult: "OnlineReviewResultV2@1" },
        execute: async (raw) => {
          const { alignedInput } = a31In.parse(raw);
          const result = await executeA31BatchedWithModelProvider({
            basic: alignedInput.basic,
            advanced: alignedInput.advanced,
            provider: providerOpts.provider,
            modelSnapshot: providerOpts.modelSnapshot,
            budget: options.batchBudget,
            maximumOutputTokens: providerOpts.maximumOutputTokens,
            timeoutMs: providerOpts.timeoutMs,
          });
          return { reviewResult: result.reviewResult };
        },
      }),
    );
  } else {
    registry.register(
      defineDeterministicNode({
        manifest: A31_REVIEW_V36_IMPORT_MANIFEST,
        inputSchema: a31In,
        outputSchema: a31Out,
        reads: {
          alignedInput: "Module3AlignedInput@3",
          batchedReviewSubmission: "A31BatchedReviewSubmission@1|null",
        },
        writes: { reviewResult: "OnlineReviewResultV2@1" },
        execute: (raw) => {
          const { alignedInput, batchedReviewSubmission } = a31In.parse(raw);
          if (!batchedReviewSubmission) {
            throw new Error(
              `A-31@${A31_REVIEW_V36_VERSION} requires batchedReviewSubmission when reviewProvider is not configured.`,
            );
          }
          const merged = bindAndMergeA31BatchedSubmission({
            basic: alignedInput.basic,
            advanced: alignedInput.advanced,
            submission: batchedReviewSubmission,
            budget: options?.batchBudget,
          });
          return { reviewResult: merged.reviewResult };
        },
      }),
    );
  }

  const a32In = z.strictObject({
    alignedInput: module3AlignedInputV3Schema,
    reviewResult: onlineReviewResultV2Schema,
  });
  registry.register(
    defineDeterministicNode({
      manifest: A32_LEDGER_V45_MANIFEST,
      inputSchema: a32In,
      outputSchema: z.strictObject({ finalLedger: finalLedgerV2Schema }),
      reads: { alignedInput: "Module3AlignedInput@3", reviewResult: "OnlineReviewResultV2@1" },
      writes: { finalLedger: "FinalLedgerV2@1" },
      execute: (raw) => {
        const { alignedInput, reviewResult } = a32In.parse(raw);
        return { finalLedger: buildFinalLedgerV3(alignedInput.advanced, reviewResult) };
      },
    }),
  );

  const d14In = z.strictObject({
    alignedInput: module3AlignedInputV3Schema,
    finalLedger: finalLedgerV2Schema,
    numericRoleEvaluation: numericRoleSchema.nullable(),
  });
  registry.register(
    defineDeterministicNode({
      manifest: {
        ...D14_FEASIBILITY_V1_MANIFEST,
        version: D14_DISCOVERED_ENGINE_VERSION,
        inputSchema:
          "Module3AlignedInput@3 + FinalLedgerV2@1 + WorkflowNumericRoleEvaluation@1|null",
        cacheDependencies: bindNodeCacheDependencies({
          [DISCOVERED_ENGINE_FEASIBILITY_POLICY_V1.version]:
            DISCOVERED_ENGINE_FEASIBILITY_POLICY_V1,
        }),
      },
      inputSchema: d14In,
      outputSchema: z.strictObject({ jointFeasibility: jointFeasibilityReportSchema }),
      reads: {
        alignedInput: "Module3AlignedInput@3",
        finalLedger: "FinalLedgerV2@1",
        numericRoleEvaluation: "WorkflowNumericRoleEvaluation@1|null",
      },
      writes: { jointFeasibility: "JointFeasibilityReport@1" },
      execute: (raw) => {
        const { alignedInput, finalLedger, numericRoleEvaluation } = d14In.parse(raw);
        if (numericRoleEvaluation)
          assertWorkflowNumericRoleEvaluation(alignedInput.basic, numericRoleEvaluation);
        const baseFeasibility = analyzeJointFeasibility(
          alignedInput.basic,
          alignedInput.advanced,
          finalLedger,
          alignedInput.policies.feasibility,
          numericRoleEvaluation ?? undefined,
        );
        return {
          jointFeasibility: evaluateDiscoveredEnginesInD14({
            basic: alignedInput.basic,
            ledger: finalLedger,
            baseFeasibility,
          }),
        };
      },
    }),
  );

  const r40In = z.strictObject({
    alignedInput: module3AlignedInputV3Schema,
    finalLedger: finalLedgerV2Schema,
    jointFeasibility: jointFeasibilityReportSchema,
    numericRoleEvaluation: numericRoleSchema.nullable(),
  });
  registry.register(
    defineDeterministicNode({
      manifest: {
        ...R40_FEATURE_V2_MANIFEST,
        version: R40_DISCOVERED_ENGINE_VERSION,
        inputSchema:
          "Module3AlignedInput@3 + FinalLedgerV2@1 + JointFeasibilityReport@1 + WorkflowNumericRoleEvaluation@1|null",
        cacheDependencies: bindNodeCacheDependencies({
          [DISCOVERED_ENGINE_CONTRIBUTION_POLICY_V1.version]:
            DISCOVERED_ENGINE_CONTRIBUTION_POLICY_V1,
        }),
      },
      inputSchema: r40In,
      outputSchema: z.strictObject({ featureVector: deckFeatureVectorV2Schema }),
      reads: {
        alignedInput: "Module3AlignedInput@3",
        finalLedger: "FinalLedgerV2@1",
        jointFeasibility: "JointFeasibilityReport@1",
        numericRoleEvaluation: "WorkflowNumericRoleEvaluation@1|null",
      },
      writes: { featureVector: "DeckFeatureVector@2" },
      execute: (raw) => {
        const { alignedInput, finalLedger, jointFeasibility, numericRoleEvaluation } =
          r40In.parse(raw);
        if (numericRoleEvaluation)
          assertWorkflowNumericRoleEvaluation(alignedInput.basic, numericRoleEvaluation);
        const baseFeatureVector = aggregateDeckFeaturesV2(
          alignedInput.basic,
          alignedInput.advanced,
          finalLedger,
          jointFeasibility,
          alignedInput.policies.attribution,
          numericRoleEvaluation ? { numericRoleEvaluation } : undefined,
        );
        return {
          featureVector: applyDiscoveredEngineAttributionInR40({
            basic: alignedInput.basic,
            advanced: alignedInput.advanced,
            ledger: finalLedger,
            feasibility: jointFeasibility,
            baseFeatureVector,
          }),
        };
      },
    }),
  );

  const r41In = z.strictObject({
    alignedInput: module3AlignedInputV3Schema,
    finalLedger: finalLedgerV2Schema,
    jointFeasibility: jointFeasibilityReportSchema,
    featureVector: deckFeatureVectorV2Schema,
  });
  registry.register(
    defineDeterministicNode({
      manifest: { ...R41_POWER_V2_MANIFEST, version: R41_DISCOVERED_ENGINE_VERSION },
      inputSchema: r41In,
      outputSchema: z.strictObject({ powerEstimate: powerEstimateV2Schema }),
      reads: {
        alignedInput: "Module3AlignedInput@3",
        finalLedger: "FinalLedgerV2@1",
        jointFeasibility: "JointFeasibilityReport@1",
        featureVector: "DeckFeatureVector@2",
      },
      writes: { powerEstimate: "PowerEstimateV2@1" },
      execute: (raw) => {
        const { alignedInput, finalLedger, jointFeasibility, featureVector } = r41In.parse(raw);
        if (alignedInput.policies.power.schemaVersion === "HeuristicPowerPolicy@3") {
          const v3 = evaluatePowerV3({
            basic: alignedInput.basic,
            advanced: alignedInput.advanced,
            ledger: finalLedger,
            feasibility: jointFeasibility,
            featureVector,
            policy: alignedInput.policies.power,
          });
          return { powerEstimate: v3.powerEstimate };
        }
        const est = estimatePowerV2(featureVector, finalLedger, alignedInput.policies.power, {
          basic: alignedInput.basic,
          advanced: alignedInput.advanced,
          feasibility: jointFeasibility,
        });
        return { powerEstimate: { ...est, nodeVersion: R41_DISCOVERED_ENGINE_VERSION } };
      },
    }),
  );

  const r42In = z.strictObject({
    alignedInput: module3AlignedInputV3Schema,
    finalLedger: finalLedgerV2Schema,
    jointFeasibility: jointFeasibilityReportSchema,
    featureVector: deckFeatureVectorV2Schema,
  });
  registry.register(
    defineDeterministicNode({
      manifest: { ...R42_BRACKET_V2_MANIFEST, version: R42_DISCOVERED_ENGINE_VERSION },
      inputSchema: r42In,
      outputSchema: z.strictObject({ bracketAssessment: bracketAssessmentV2Schema }),
      reads: {
        alignedInput: "Module3AlignedInput@3",
        finalLedger: "FinalLedgerV2@1",
        jointFeasibility: "JointFeasibilityReport@1",
        featureVector: "DeckFeatureVector@2",
      },
      writes: { bracketAssessment: "BracketAssessmentV2@1" },
      execute: (raw) => {
        const { alignedInput, finalLedger, jointFeasibility, featureVector } = r42In.parse(raw);
        const baseBracket = assessBracketV2(
          alignedInput.basic,
          finalLedger,
          jointFeasibility,
          alignedInput.policies.bracket,
          alignedInput.policies.bracketSnapshot,
          alignedInput.playerIntent,
          featureVector,
          false,
        );
        return {
          bracketAssessment: applyPrerequisiteCorrectionsInR42({
            ledger: finalLedger,
            feasibility: jointFeasibility,
            baseBracket,
          }),
        };
      },
    }),
  );

  const r43In = z.strictObject({
    alignedInput: module3AlignedInputV3Schema,
    finalLedger: finalLedgerV2Schema,
    jointFeasibility: jointFeasibilityReportSchema,
    featureVector: deckFeatureVectorV2Schema,
    powerEstimate: powerEstimateV2Schema,
  });
  registry.register(
    defineDeterministicNode({
      manifest: { ...R43_CONFIDENCE_V2_MANIFEST, version: R43_DISCOVERED_ENGINE_VERSION },
      inputSchema: r43In,
      outputSchema: z.strictObject({ evidenceConfidence: evidenceConfidenceAssessmentV2Schema }),
      reads: {
        alignedInput: "Module3AlignedInput@3",
        finalLedger: "FinalLedgerV2@1",
        jointFeasibility: "JointFeasibilityReport@1",
        featureVector: "DeckFeatureVector@2",
        powerEstimate: "PowerEstimateV2@1",
      },
      writes: { evidenceConfidence: "EvidenceConfidenceAssessmentV2@1" },
      execute: (raw) => {
        const { alignedInput, finalLedger, jointFeasibility, featureVector, powerEstimate } =
          r43In.parse(raw);
        const baseConfidence = assessEvidenceConfidenceV2({
          featureVector,
          ledger: finalLedger,
          feasibility: jointFeasibility,
          powerEstimate,
          confidencePolicy: alignedInput.policies.confidence,
          powerPolicy: alignedInput.policies.power,
        });
        return {
          evidenceConfidence: attachDiscoveredEngineDeltaNotesInR43({
            snapshotHash: alignedInput.snapshotHash,
            ledger: finalLedger,
            feasibility: jointFeasibility,
            featureVector,
            baseConfidence,
          }),
        };
      },
    }),
  );

  const handoffIn = z.strictObject({
    alignedInput: module3AlignedInputV3Schema,
    reviewResult: onlineReviewResultV2Schema,
    finalLedger: finalLedgerV2Schema,
    jointFeasibility: jointFeasibilityReportSchema,
    featureVector: deckFeatureVectorV2Schema,
    powerEstimate: powerEstimateV2Schema,
    bracketAssessment: bracketAssessmentV2Schema,
    evidenceConfidence: evidenceConfidenceAssessmentV2Schema,
  });
  registry.register(
    defineDeterministicNode({
      manifest: {
        ...M3_HANDOFF_V1_MANIFEST,
        version: M3_HANDOFF_DISCOVERED_ENGINE_VERSION,
        inputSchema:
          "Module3AlignedInput@3 + OnlineReviewResultV2@1 + FinalLedgerV2@1 + JointFeasibilityReport@1 + DeckFeatureVector@2 + PowerEstimateV2@1 + BracketAssessmentV2@1 + EvidenceConfidenceAssessmentV2@1",
      },
      inputSchema: handoffIn,
      outputSchema: z.strictObject({ reviewHandoff: reviewEvaluationHandoffSchema }),
      reads: {
        alignedInput: "Module3AlignedInput@3",
        reviewResult: "OnlineReviewResultV2@1",
        finalLedger: "FinalLedgerV2@1",
        jointFeasibility: "JointFeasibilityReport@1",
        featureVector: "DeckFeatureVector@2",
        powerEstimate: "PowerEstimateV2@1",
        bracketAssessment: "BracketAssessmentV2@1",
        evidenceConfidence: "EvidenceConfidenceAssessmentV2@1",
      },
      writes: { reviewHandoff: "ReviewEvaluationHandoff@1" },
      execute: (raw) => {
        const parsed = handoffIn.parse(raw);
        return { reviewHandoff: buildReviewEvaluationHandoff(parsed) };
      },
    }),
  );

  return registry;
}
