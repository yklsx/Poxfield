import { z } from "zod";
import {
  NodeRegistry,
  defineDeterministicNode,
  defineSemanticNode,
} from "@/lib/workflow/engine";
import {
  basicAnalysisHandoffV7Schema,
  basicAnalysisHandoffV9Schema,
} from "../../01-basic-analysis/basic-v2";
import { advancedAnalysisHandoffV4Schema } from "../../02-advanced-analysis/workflow-v2";
import {
  bracketAssessmentV2Schema,
  deckFeatureVectorV2Schema,
  evidenceConfidenceAssessmentV2Schema,
  finalLedgerV2Schema,
  jointFeasibilityReportSchema,
  module3AlignedInputV1Schema,
  module3AlignedInputV2Schema,
  module3PolicyBundleSchema,
  onlineReviewPackageV2Schema,
  onlineReviewResultV2Schema,
  playerIntentDeclarationSchema,
  powerEstimateV2Schema,
  reviewEvaluationHandoffSchema,
} from "../contracts";
import {
  A31_REVIEW_V3_IMPORT_MANIFEST,
  A31_REVIEW_V3_MANIFEST,
  executeA31WithModelProvider,
  validateOnlineReviewV2,
} from "../audit/review-audit";
import { A32_LEDGER_V4_MANIFEST, buildFinalLedgerV2 } from "../audit/final-ledger-v2";
import {
  D14_FEASIBILITY_V1_MANIFEST,
  analyzeJointFeasibility,
} from "../feasibility/joint-feasibility";
import {
  R40_FEATURE_V2_MANIFEST,
  aggregateDeckFeaturesV2,
} from "../evaluation/feature-aggregate-v2";
import {
  R41_POWER_V3_MANIFEST,
  evaluatePowerV3,
} from "../evaluation/structural-power/power-estimate";
import { R42_BRACKET_V2_MANIFEST, assessBracketV2 } from "../evaluation/bracket-policy-v2";
import {
  R43_CONFIDENCE_V2_MANIFEST,
  assessEvidenceConfidenceV2,
} from "../evaluation/evidence-confidence-v2";
import { M3_HANDOFF_V1_MANIFEST, buildReviewEvaluationHandoff } from "../handoff";
import { M3_INPUT_V1_MANIFEST, type Module3ReviewProviderOptions } from "./workflow-declarations";
import { alignModule3Inputs } from "./workflow-alignment";

export function createReviewWorkflowV2Registry(options?: {
  roleAware?: boolean;
  reviewProvider?: Module3ReviewProviderOptions;
}): NodeRegistry {
  const registry = new NodeRegistry();
  const roleAware = options?.roleAware ?? false;
  const basicSchema = roleAware ? basicAnalysisHandoffV9Schema : basicAnalysisHandoffV7Schema;
  const basicContract = roleAware ? "BasicAnalysisHandoff@9" : "BasicAnalysisHandoff@7";
  const alignedSchema = roleAware ? module3AlignedInputV2Schema : module3AlignedInputV1Schema;
  const alignedContract = roleAware ? "Module3AlignedInput@2" : "Module3AlignedInput@1";

  const m3InputSchema = z.strictObject({
    basic: basicSchema,
    advanced: advancedAnalysisHandoffV4Schema,
    policies: module3PolicyBundleSchema,
    reviewPackage: onlineReviewPackageV2Schema.nullable(),
    playerIntent: playerIntentDeclarationSchema.nullable(),
  });
  registry.register(
    defineDeterministicNode({
      manifest: {
        ...M3_INPUT_V1_MANIFEST,
        inputSchema: `${basicContract} + AdvancedAnalysisHandoff@4 + Module3PolicyBundle@1 + OnlineReviewPackageV2@1`,
        outputSchema: alignedContract,
      },
      inputSchema: m3InputSchema,
      outputSchema: z.strictObject({ alignedInput: alignedSchema }),
      reads: {
        basic: basicContract,
        advanced: "AdvancedAnalysisHandoff@4",
        policies: "Module3PolicyBundle@1",
        reviewPackage: "OnlineReviewPackageV2@1",
        playerIntent: "PlayerIntentDeclaration@1|null",
      },
      writes: { alignedInput: alignedContract },
      execute: (raw) => {
        const parsed = m3InputSchema.parse(raw);
        return { alignedInput: alignModule3Inputs(parsed) };
      },
    }),
  );

  const a31In = z.strictObject({ alignedInput: alignedSchema });
  const a31Out = z.strictObject({ reviewResult: onlineReviewResultV2Schema });

  if (options?.reviewProvider) {
    const providerOpts = options.reviewProvider;
    registry.register(
      defineSemanticNode({
        manifest: {
          ...A31_REVIEW_V3_MANIFEST,
          timeoutMs: providerOpts.timeoutMs ?? A31_REVIEW_V3_MANIFEST.timeoutMs,
        },
        inputSchema: a31In,
        outputSchema: a31Out,
        reads: { alignedInput: alignedContract },
        writes: { reviewResult: "OnlineReviewResultV2@1" },
        execute: async (raw) => {
          const { alignedInput } = a31In.parse(raw);
          const result = await executeA31WithModelProvider({
            basic: alignedInput.basic,
            advanced: alignedInput.advanced,
            provider: providerOpts.provider,
            modelSnapshot: providerOpts.modelSnapshot,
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
        manifest: A31_REVIEW_V3_IMPORT_MANIFEST,
        inputSchema: a31In,
        outputSchema: a31Out,
        reads: { alignedInput: alignedContract },
        writes: { reviewResult: "OnlineReviewResultV2@1" },
        execute: (raw) => {
          const { alignedInput } = a31In.parse(raw);
          if (!alignedInput.reviewPackage) {
            throw new Error(
              "A-31 requires reviewPackage when reviewProvider is not configured.",
            );
          }
          return {
            reviewResult: validateOnlineReviewV2(
              alignedInput.basic,
              alignedInput.advanced,
              alignedInput.reviewPackage,
            ),
          };
        },
      }),
    );
  }

  const a32In = z.strictObject({
    alignedInput: alignedSchema,
    reviewResult: onlineReviewResultV2Schema,
  });
  registry.register(
    defineDeterministicNode({
      manifest: A32_LEDGER_V4_MANIFEST,
      inputSchema: a32In,
      outputSchema: z.strictObject({ finalLedger: finalLedgerV2Schema }),
      reads: { alignedInput: alignedContract, reviewResult: "OnlineReviewResultV2@1" },
      writes: { finalLedger: "FinalLedgerV2@1" },
      execute: (raw) => {
        const { alignedInput, reviewResult } = a32In.parse(raw);
        return { finalLedger: buildFinalLedgerV2(alignedInput.advanced, reviewResult) };
      },
    }),
  );

  const d14In = z.strictObject({
    alignedInput: alignedSchema,
    finalLedger: finalLedgerV2Schema,
  });
  registry.register(
    defineDeterministicNode({
      manifest: D14_FEASIBILITY_V1_MANIFEST,
      inputSchema: d14In,
      outputSchema: z.strictObject({ jointFeasibility: jointFeasibilityReportSchema }),
      reads: { alignedInput: alignedContract, finalLedger: "FinalLedgerV2@1" },
      writes: { jointFeasibility: "JointFeasibilityReport@1" },
      execute: (raw) => {
        const { alignedInput, finalLedger } = d14In.parse(raw);
        return {
          jointFeasibility: analyzeJointFeasibility(
            alignedInput.basic,
            alignedInput.advanced,
            finalLedger,
            alignedInput.policies.feasibility,
          ),
        };
      },
    }),
  );

  const r40In = z.strictObject({
    alignedInput: alignedSchema,
    finalLedger: finalLedgerV2Schema,
    jointFeasibility: jointFeasibilityReportSchema,
  });
  registry.register(
    defineDeterministicNode({
      manifest: R40_FEATURE_V2_MANIFEST,
      inputSchema: r40In,
      outputSchema: z.strictObject({ featureVector: deckFeatureVectorV2Schema }),
      reads: {
        alignedInput: alignedContract,
        finalLedger: "FinalLedgerV2@1",
        jointFeasibility: "JointFeasibilityReport@1",
      },
      writes: { featureVector: "DeckFeatureVector@2" },
      execute: (raw) => {
        const { alignedInput, finalLedger, jointFeasibility } = r40In.parse(raw);
        return {
          featureVector: aggregateDeckFeaturesV2(
            alignedInput.basic,
            alignedInput.advanced,
            finalLedger,
            jointFeasibility,
            alignedInput.policies.attribution,
          ),
        };
      },
    }),
  );

  const r41In = z.strictObject({
    alignedInput: alignedSchema,
    finalLedger: finalLedgerV2Schema,
    jointFeasibility: jointFeasibilityReportSchema,
    featureVector: deckFeatureVectorV2Schema,
  });
  registry.register(
    defineDeterministicNode({
      manifest: R41_POWER_V3_MANIFEST,
      inputSchema: r41In,
      outputSchema: z.strictObject({ powerEstimate: powerEstimateV2Schema }),
      reads: {
        alignedInput: alignedContract,
        finalLedger: "FinalLedgerV2@1",
        jointFeasibility: "JointFeasibilityReport@1",
        featureVector: "DeckFeatureVector@2",
      },
      writes: { powerEstimate: "PowerEstimateV2@1" },
      execute: (raw) => {
        const { alignedInput, finalLedger, jointFeasibility, featureVector } = r41In.parse(raw);
        return {
          powerEstimate: evaluatePowerV3({
            basic: alignedInput.basic,
            advanced: alignedInput.advanced,
            ledger: finalLedger,
            feasibility: jointFeasibility,
            featureVector,
            policy: alignedInput.policies.power,
          }).powerEstimate,
        };
      },
    }),
  );

  const r42In = z.strictObject({
    alignedInput: alignedSchema,
    finalLedger: finalLedgerV2Schema,
    jointFeasibility: jointFeasibilityReportSchema,
    featureVector: deckFeatureVectorV2Schema,
  });
  registry.register(
    defineDeterministicNode({
      manifest: R42_BRACKET_V2_MANIFEST,
      inputSchema: r42In,
      outputSchema: z.strictObject({ bracketAssessment: bracketAssessmentV2Schema }),
      reads: {
        alignedInput: alignedContract,
        finalLedger: "FinalLedgerV2@1",
        jointFeasibility: "JointFeasibilityReport@1",
        featureVector: "DeckFeatureVector@2",
      },
      writes: { bracketAssessment: "BracketAssessmentV2@1" },
      execute: (raw) => {
        const { alignedInput, finalLedger, jointFeasibility, featureVector } = r42In.parse(raw);
        return {
          bracketAssessment: assessBracketV2(
            alignedInput.basic,
            finalLedger,
            jointFeasibility,
            alignedInput.policies.bracket,
            alignedInput.policies.bracketSnapshot,
            alignedInput.playerIntent,
            featureVector,
          ),
        };
      },
    }),
  );

  const r43In = z.strictObject({
    alignedInput: alignedSchema,
    finalLedger: finalLedgerV2Schema,
    jointFeasibility: jointFeasibilityReportSchema,
    featureVector: deckFeatureVectorV2Schema,
    powerEstimate: powerEstimateV2Schema,
  });
  registry.register(
    defineDeterministicNode({
      manifest: R43_CONFIDENCE_V2_MANIFEST,
      inputSchema: r43In,
      outputSchema: z.strictObject({ evidenceConfidence: evidenceConfidenceAssessmentV2Schema }),
      reads: {
        alignedInput: alignedContract,
        finalLedger: "FinalLedgerV2@1",
        jointFeasibility: "JointFeasibilityReport@1",
        featureVector: "DeckFeatureVector@2",
        powerEstimate: "PowerEstimateV2@1",
      },
      writes: { evidenceConfidence: "EvidenceConfidenceAssessmentV2@1" },
      execute: (raw) => {
        const { alignedInput, finalLedger, jointFeasibility, featureVector, powerEstimate } =
          r43In.parse(raw);
        return {
          evidenceConfidence: assessEvidenceConfidenceV2({
            featureVector,
            ledger: finalLedger,
            feasibility: jointFeasibility,
            powerEstimate,
            confidencePolicy: alignedInput.policies.confidence,
            powerPolicy: alignedInput.policies.power,
          }),
        };
      },
    }),
  );

  const handoffIn = z.strictObject({
    alignedInput: alignedSchema,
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
      manifest: M3_HANDOFF_V1_MANIFEST,
      inputSchema: handoffIn,
      outputSchema: z.strictObject({ reviewHandoff: reviewEvaluationHandoffSchema }),
      reads: {
        alignedInput: alignedContract,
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
