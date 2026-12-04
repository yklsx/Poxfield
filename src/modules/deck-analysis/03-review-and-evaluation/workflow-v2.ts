import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  InMemoryCheckpointStore,
  InMemoryRunStore,
  NodeRegistry,
  SystemClock,
  compileWorkflow,
  defineDeterministicNode,
  defineSemanticNode,
  executeWorkflow,
  type WorkflowDefinition,
  type WorkflowServices,
} from "@/lib/workflow/engine";
import type { NodeManifest } from "@/lib/workflow/contracts";
import type { ModelProvider } from "@/lib/workflow/model-provider-contracts";
import { basicAnalysisHandoffV7Schema, type BasicAnalysisHandoffV7 } from "../01-basic-analysis/basic-v2";
import { validateBasicCardScores } from "../01-basic-analysis/card-scores";
import { advancedAnalysisHandoffV4Schema, type AdvancedAnalysisHandoffV4 } from "../02-advanced-analysis/workflow-v2";
import {
  bracketAssessmentV2Schema,
  deckFeatureVectorV2Schema,
  evidenceConfidenceAssessmentV2Schema,
  finalLedgerV2Schema,
  jointFeasibilityReportSchema,
  module3AlignedInputSchema,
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
} from "./contracts";
import { createDefaultModule3PolicyBundle } from "./policies";
import {
  A31_REVIEW_V3_IMPORT_MANIFEST,
  A31_REVIEW_V3_MANIFEST,
  A31_REVIEW_V3_VERSION,
  executeA31WithModelProvider,
  validateOnlineReviewV2,
} from "./review-audit";
import { A32_LEDGER_V4_MANIFEST, A32_LEDGER_V4_VERSION, buildFinalLedgerV2 } from "./final-ledger-v2";
import { D14_FEASIBILITY_V1_MANIFEST, D14_FEASIBILITY_V1_VERSION, analyzeJointFeasibility } from "./joint-feasibility";
import { R40_FEATURE_V2_MANIFEST, R40_FEATURE_V2_VERSION, aggregateDeckFeaturesV2 } from "./feature-aggregate-v2";
import { R41_POWER_V2_MANIFEST, R41_POWER_V2_VERSION, estimatePowerV2 } from "./power-estimate-v2";
import { R42_BRACKET_V2_MANIFEST, R42_BRACKET_V2_VERSION, assessBracketV2 } from "./bracket-policy-v2";
import { R43_CONFIDENCE_V2_MANIFEST, R43_CONFIDENCE_V2_VERSION, assessEvidenceConfidenceV2 } from "./evidence-confidence-v2";
import { M3_HANDOFF_V1_MANIFEST, M3_HANDOFF_V1_VERSION, buildReviewEvaluationHandoff } from "./handoff";

export const M3_INPUT_V1_VERSION = "1.1.0";

export const M3_INPUT_V1_MANIFEST: NodeManifest = {
  nodeId: "M3-INPUT",
  version: M3_INPUT_V1_VERSION,
  kind: "deterministic",
  responsibility:
    "Align BasicAnalysisHandoff@7, AdvancedAnalysisHandoff@4, Module3PolicyBundle@1, OnlineReviewPackageV2@1, and optional PlayerIntentDeclaration@1 with strict legality, Oracle coverage, snapshot/handoff hash, and symmetric card-score integrity checks.",
  inputSchema: "BasicAnalysisHandoff@7 + AdvancedAnalysisHandoff@4 + Module3PolicyBundle@1 + OnlineReviewPackageV2@1",
  outputSchema: "Module3AlignedInput@1",
  dependencies: [],
  cachePolicy: "basic-handoff-hash + advanced-handoff-hash + policy-bundle-hash + review-package-hash",
  timeoutMs: 5_000,
  failurePolicy: "abort-workflow",
  owner: "review-and-evaluation",
};

export const REVIEW_WORKFLOW_V2: WorkflowDefinition = {
  workflowId: "review-and-evaluation-development",
  version: "2.1.0",
  inputChannels: {
    basic: "BasicAnalysisHandoff@7",
    advanced: "AdvancedAnalysisHandoff@4",
    policies: "Module3PolicyBundle@1",
    reviewPackage: "OnlineReviewPackageV2@1",
    playerIntent: "PlayerIntentDeclaration@1|null",
  },
  nodes: [
    { nodeId: "M3-INPUT", version: M3_INPUT_V1_VERSION },
    { nodeId: "A-31", version: A31_REVIEW_V3_VERSION },
    { nodeId: "A-32", version: A32_LEDGER_V4_VERSION },
    { nodeId: "D-14", version: D14_FEASIBILITY_V1_VERSION },
    { nodeId: "R-40", version: R40_FEATURE_V2_VERSION },
    { nodeId: "R-41", version: R41_POWER_V2_VERSION },
    { nodeId: "R-42", version: R42_BRACKET_V2_VERSION },
    { nodeId: "R-43", version: R43_CONFIDENCE_V2_VERSION },
    { nodeId: "M3-HANDOFF", version: M3_HANDOFF_V1_VERSION },
  ],
  edges: [
    { from: "M3-INPUT", to: "A-31" },
    { from: "A-31", to: "A-32" },
    { from: "A-32", to: "D-14" },
    { from: "D-14", to: "R-40" },
    { from: "R-40", to: "R-41" },
    { from: "R-40", to: "R-42" },
    { from: "R-41", to: "R-43" },
    { from: "R-42", to: "R-43" },
    { from: "R-43", to: "M3-HANDOFF" },
  ],
  parallelGroups: [
    {
      groupId: "evaluation-branches-v2",
      nodeIds: ["R-41", "R-42"],
      joinSourceNodeIds: ["R-41", "R-42"],
      joinNodeId: "R-43",
    },
  ],
  entryNodeId: "M3-INPUT",
  terminalNodeId: "M3-HANDOFF",
  terminalNodeIds: ["M3-HANDOFF"],
  budgets: { maxNodeExecutions: 9, maxParallelism: 2, maxDurationMs: 60_000 },
};

function assertExactSnapshotOracles(actualIds: readonly string[], expectedIds: ReadonlySet<string>, label: string): void {
  const seen = new Set<string>();
  for (const id of actualIds) {
    if (seen.has(id)) throw new Error(`M3-INPUT duplicate Oracle ${id} in ${label}.`);
    if (!expectedIds.has(id)) throw new Error(`M3-INPUT Oracle ${id} in ${label} is outside the pinned deck snapshot.`);
    seen.add(id);
  }
  for (const id of expectedIds) {
    if (!seen.has(id)) throw new Error(`M3-INPUT missing Oracle ${id} in ${label}.`);
  }
}

export function alignModule3Inputs(params: {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffV4;
  policies: Module3PolicyBundle;
  reviewPackage: OnlineReviewPackageV2 | null;
  playerIntent: PlayerIntentDeclaration | null;
}): Module3AlignedInput {
  const basic = basicAnalysisHandoffV7Schema.parse(params.basic);
  const advanced = advancedAnalysisHandoffV4Schema.parse(params.advanced);
  const policies = module3PolicyBundleSchema.parse(params.policies);
  const reviewPackage = params.reviewPackage ? onlineReviewPackageV2Schema.parse(params.reviewPackage) : null;
  const playerIntent = params.playerIntent ? playerIntentDeclarationSchema.parse(params.playerIntent) : null;

  if (!basic.validation.validForAnalysis) {
    const details = basic.validation.errors.map((e) => `${e.code}: ${e.message}`).join("; ");
    throw new Error(`M3-INPUT rejected invalid deck construction handoff (${details || "validation.validForAnalysis=false"}).`);
  }

  const snapshotOracles = new Set([
    ...basic.snapshot.commanders.map((c) => c.oracleId),
    ...basic.snapshot.mainboard.map((c) => c.oracleId),
  ]);
  assertExactSnapshotOracles(basic.cardFacts.map((f) => f.oracleId), snapshotOracles, "basic.cardFacts");
  assertExactSnapshotOracles(basic.intrinsicCapabilities.cards.map((c) => c.oracleId), snapshotOracles, "basic.intrinsicCapabilities");

  if (advanced.snapshotHash !== basic.snapshot.contentHash) {
    throw new Error(
      `M3-INPUT snapshotHash mismatch: basic=${basic.snapshot.contentHash}, advanced=${advanced.snapshotHash}.`,
    );
  }
  if (advanced.knownCombos.retrieval.deckSnapshotHash !== basic.snapshot.contentHash) {
    throw new Error(
      `M3-INPUT combo retrieval deckSnapshotHash mismatch: basic=${basic.snapshot.contentHash}, retrieval=${advanced.knownCombos.retrieval.deckSnapshotHash}.`,
    );
  }
  const basicHandoffHash = hash(basic);
  if (advanced.basicHandoffHash !== basicHandoffHash) {
    throw new Error(
      `M3-INPUT basicHandoffHash mismatch: expected ${basicHandoffHash}, advanced recorded ${advanced.basicHandoffHash}.`,
    );
  }

  let cardScoresStatus: "validated" | "absent" = "absent";
  let cardScorePackageHash: string | null = null;
  if (basic.cardScores || advanced.cardScores || advanced.cardScoreLinks) {
    if (!basic.cardScores || !advanced.cardScores) {
      throw new Error("M3-INPUT cardScores presence mismatch between Module 1 and Module 2 handoffs.");
    }
    if (!advanced.cardScoreLinks) {
      throw new Error("M3-INPUT missing advanced.cardScoreLinks when cardScores are present.");
    }
    validateBasicCardScores(basic.snapshot, basic.cardScores);
    validateBasicCardScores(basic.snapshot, advanced.cardScores);
    const basicScoreHash = hash(basic.cardScores);
    const advancedScoreHash = hash(advanced.cardScores);
    if (basicScoreHash !== advancedScoreHash) {
      throw new Error("M3-INPUT cardScores hash mismatch between Module 1 and Module 2 handoffs.");
    }
    if (advanced.cardScoreLinks.scorePackageHash !== basicScoreHash) {
      throw new Error("M3-INPUT cardScoreLinks scorePackageHash mismatch.");
    }
    cardScoresStatus = "validated";
    cardScorePackageHash = basicScoreHash;
  }

  return module3AlignedInputSchema.parse({
    schemaVersion: "Module3AlignedInput@1",
    snapshotHash: basic.snapshot.contentHash,
    basicHandoffHash,
    advancedHandoffHash: hash(advanced),
    cardScoresStatus,
    cardScorePackageHash,
    basic,
    advanced,
    policies,
    reviewPackage,
    playerIntent,
  });
}

export type Module3ReviewProviderOptions = {
  provider: ModelProvider;
  modelSnapshot: string;
  maximumOutputTokens?: number;
  timeoutMs?: number;
};

export function createReviewWorkflowV2Registry(options?: {
  reviewProvider?: Module3ReviewProviderOptions;
}): NodeRegistry {
  const registry = new NodeRegistry();

  const rawInputSchema = z.strictObject({
    basic: basicAnalysisHandoffV7Schema,
    advanced: advancedAnalysisHandoffV4Schema,
    policies: module3PolicyBundleSchema,
    reviewPackage: options?.reviewProvider
      ? onlineReviewPackageV2Schema.nullable()
      : onlineReviewPackageV2Schema,
    playerIntent: playerIntentDeclarationSchema.nullable(),
  });

  const alignedChannel = z.strictObject({ alignedInput: module3AlignedInputSchema });
  const reviewChannel = z.strictObject({ reviewResult: onlineReviewResultV2Schema });
  const ledgerChannel = z.strictObject({ finalLedger: finalLedgerV2Schema });
  const feasibilityChannel = z.strictObject({ jointFeasibility: jointFeasibilityReportSchema });
  const featureChannel = z.strictObject({ featureVector: deckFeatureVectorV2Schema });
  const powerChannel = z.strictObject({ powerEstimate: powerEstimateV2Schema });
  const bracketChannel = z.strictObject({ bracketAssessment: bracketAssessmentV2Schema });
  const confidenceChannel = z.strictObject({ evidenceConfidence: evidenceConfidenceAssessmentV2Schema });
  const handoffChannel = z.strictObject({ reviewHandoff: reviewEvaluationHandoffSchema });

  registry.register(defineDeterministicNode({
    manifest: M3_INPUT_V1_MANIFEST,
    inputSchema: rawInputSchema,
    outputSchema: alignedChannel,
    reads: {
      basic: "BasicAnalysisHandoff@7",
      advanced: "AdvancedAnalysisHandoff@4",
      policies: "Module3PolicyBundle@1",
      reviewPackage: "OnlineReviewPackageV2@1",
      playerIntent: "PlayerIntentDeclaration@1|null",
    },
    writes: { alignedInput: "Module3AlignedInput@1" },
    execute: (raw) => {
      const parsed = rawInputSchema.parse(raw);
      return { alignedInput: alignModule3Inputs(parsed) };
    },
  }));

  if (options?.reviewProvider) {
    const providerOpts = options.reviewProvider;
    registry.register(defineSemanticNode({
      manifest: A31_REVIEW_V3_MANIFEST,
      inputSchema: alignedChannel,
      outputSchema: reviewChannel,
      reads: { alignedInput: "Module3AlignedInput@1" },
      writes: { reviewResult: "OnlineReviewResultV2@1" },
      execute: async (raw) => {
        const { alignedInput } = alignedChannel.parse(raw);
        if (alignedInput.reviewPackage) {
          return {
            reviewResult: validateOnlineReviewV2(
              alignedInput.basic,
              alignedInput.advanced,
              alignedInput.reviewPackage,
            ),
          };
        }
        const execution = await executeA31WithModelProvider({
          basic: alignedInput.basic,
          advanced: alignedInput.advanced,
          provider: providerOpts.provider,
          modelSnapshot: providerOpts.modelSnapshot,
          maximumOutputTokens: providerOpts.maximumOutputTokens,
          timeoutMs: providerOpts.timeoutMs,
        });
        return { reviewResult: execution.reviewResult };
      },
    }));
  } else {
    registry.register(defineDeterministicNode({
      manifest: A31_REVIEW_V3_IMPORT_MANIFEST,
      inputSchema: alignedChannel,
      outputSchema: reviewChannel,
      reads: { alignedInput: "Module3AlignedInput@1" },
      writes: { reviewResult: "OnlineReviewResultV2@1" },
      execute: (raw) => {
        const { alignedInput } = alignedChannel.parse(raw);
        if (!alignedInput.reviewPackage) {
          throw new Error(`A-31@${A31_REVIEW_V3_VERSION} import mode requires a non-null reviewPackage.`);
        }
        return {
          reviewResult: validateOnlineReviewV2(
            alignedInput.basic,
            alignedInput.advanced,
            alignedInput.reviewPackage,
          ),
        };
      },
    }));
  }

  const a32InputSchema = z.strictObject({
    alignedInput: module3AlignedInputSchema,
    reviewResult: onlineReviewResultV2Schema,
  });
  registry.register(defineDeterministicNode({
    manifest: A32_LEDGER_V4_MANIFEST,
    inputSchema: a32InputSchema,
    outputSchema: ledgerChannel,
    reads: {
      alignedInput: "Module3AlignedInput@1",
      reviewResult: "OnlineReviewResultV2@1",
    },
    writes: { finalLedger: "FinalLedgerV2@1" },
    execute: (raw) => {
      const { alignedInput, reviewResult } = a32InputSchema.parse(raw);
      return { finalLedger: buildFinalLedgerV2(alignedInput.advanced, reviewResult) };
    },
  }));

  const d14InputSchema = z.strictObject({
    alignedInput: module3AlignedInputSchema,
    finalLedger: finalLedgerV2Schema,
  });
  registry.register(defineDeterministicNode({
    manifest: D14_FEASIBILITY_V1_MANIFEST,
    inputSchema: d14InputSchema,
    outputSchema: feasibilityChannel,
    reads: {
      alignedInput: "Module3AlignedInput@1",
      finalLedger: "FinalLedgerV2@1",
    },
    writes: { jointFeasibility: "JointFeasibilityReport@1" },
    execute: (raw) => {
      const { alignedInput, finalLedger } = d14InputSchema.parse(raw);
      return {
        jointFeasibility: analyzeJointFeasibility(
          alignedInput.basic,
          alignedInput.advanced,
          finalLedger,
          alignedInput.policies.feasibility,
        ),
      };
    },
  }));

  const r40InputSchema = z.strictObject({
    alignedInput: module3AlignedInputSchema,
    finalLedger: finalLedgerV2Schema,
    jointFeasibility: jointFeasibilityReportSchema,
  });
  registry.register(defineDeterministicNode({
    manifest: R40_FEATURE_V2_MANIFEST,
    inputSchema: r40InputSchema,
    outputSchema: featureChannel,
    reads: {
      alignedInput: "Module3AlignedInput@1",
      finalLedger: "FinalLedgerV2@1",
      jointFeasibility: "JointFeasibilityReport@1",
    },
    writes: { featureVector: "DeckFeatureVector@2" },
    execute: (raw) => {
      const { alignedInput, finalLedger, jointFeasibility } = r40InputSchema.parse(raw);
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
  }));

  const r41InputSchema = z.strictObject({
    alignedInput: module3AlignedInputSchema,
    finalLedger: finalLedgerV2Schema,
    jointFeasibility: jointFeasibilityReportSchema,
    featureVector: deckFeatureVectorV2Schema,
  });
  registry.register(defineDeterministicNode({
    manifest: R41_POWER_V2_MANIFEST,
    inputSchema: r41InputSchema,
    outputSchema: powerChannel,
    reads: {
      alignedInput: "Module3AlignedInput@1",
      finalLedger: "FinalLedgerV2@1",
      jointFeasibility: "JointFeasibilityReport@1",
      featureVector: "DeckFeatureVector@2",
    },
    writes: { powerEstimate: "PowerEstimateV2@1" },
    execute: (raw) => {
      const { alignedInput, finalLedger, jointFeasibility, featureVector } = r41InputSchema.parse(raw);
      return {
        powerEstimate: estimatePowerV2(featureVector, finalLedger, alignedInput.policies.power, {
          basic: alignedInput.basic,
          advanced: alignedInput.advanced,
          feasibility: jointFeasibility,
        }),
      };
    },
  }));

  const r42InputSchema = z.strictObject({
    alignedInput: module3AlignedInputSchema,
    finalLedger: finalLedgerV2Schema,
    jointFeasibility: jointFeasibilityReportSchema,
    featureVector: deckFeatureVectorV2Schema,
  });
  registry.register(defineDeterministicNode({
    manifest: R42_BRACKET_V2_MANIFEST,
    inputSchema: r42InputSchema,
    outputSchema: bracketChannel,
    reads: {
      alignedInput: "Module3AlignedInput@1",
      finalLedger: "FinalLedgerV2@1",
      jointFeasibility: "JointFeasibilityReport@1",
      featureVector: "DeckFeatureVector@2",
    },
    writes: { bracketAssessment: "BracketAssessmentV2@1" },
    execute: (raw) => {
      const { alignedInput, finalLedger, jointFeasibility, featureVector } = r42InputSchema.parse(raw);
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
  }));

  const r43InputSchema = z.strictObject({
    alignedInput: module3AlignedInputSchema,
    finalLedger: finalLedgerV2Schema,
    jointFeasibility: jointFeasibilityReportSchema,
    featureVector: deckFeatureVectorV2Schema,
    powerEstimate: powerEstimateV2Schema,
  });
  registry.register(defineDeterministicNode({
    manifest: R43_CONFIDENCE_V2_MANIFEST,
    inputSchema: r43InputSchema,
    outputSchema: confidenceChannel,
    reads: {
      alignedInput: "Module3AlignedInput@1",
      finalLedger: "FinalLedgerV2@1",
      jointFeasibility: "JointFeasibilityReport@1",
      featureVector: "DeckFeatureVector@2",
      powerEstimate: "PowerEstimateV2@1",
    },
    writes: { evidenceConfidence: "EvidenceConfidenceAssessmentV2@1" },
    execute: (raw) => {
      const { alignedInput, finalLedger, jointFeasibility, featureVector, powerEstimate } = r43InputSchema.parse(raw);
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
  }));

  const handoffInputSchema = z.strictObject({
    alignedInput: module3AlignedInputSchema,
    reviewResult: onlineReviewResultV2Schema,
    finalLedger: finalLedgerV2Schema,
    jointFeasibility: jointFeasibilityReportSchema,
    featureVector: deckFeatureVectorV2Schema,
    powerEstimate: powerEstimateV2Schema,
    bracketAssessment: bracketAssessmentV2Schema,
    evidenceConfidence: evidenceConfidenceAssessmentV2Schema,
  });
  registry.register(defineDeterministicNode({
    manifest: M3_HANDOFF_V1_MANIFEST,
    inputSchema: handoffInputSchema,
    outputSchema: handoffChannel,
    reads: {
      alignedInput: "Module3AlignedInput@1",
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
      const parsed = handoffInputSchema.parse(raw);
      return { reviewHandoff: buildReviewEvaluationHandoff(parsed) };
    },
  }));

  return registry;
}

export async function runReviewEvaluationWorkflowV2(params: {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffV4;
  reviewPackage?: OnlineReviewPackageV2 | null;
  reviewProvider?: Module3ReviewProviderOptions;
  policies?: Module3PolicyBundle;
  playerIntent?: PlayerIntentDeclaration | null;
  services?: Partial<WorkflowServices>;
}): Promise<{
  handoff: ReviewEvaluationHandoff;
  executionOrder: string[];
}> {
  if (!params.reviewPackage && !params.reviewProvider) {
    throw new Error("runReviewEvaluationWorkflowV2 requires either reviewPackage or reviewProvider.");
  }
  const registry = createReviewWorkflowV2Registry(
    params.reviewProvider ? { reviewProvider: params.reviewProvider } : undefined,
  );
  const compiled = compileWorkflow(REVIEW_WORKFLOW_V2, registry);
  const policies = params.policies ?? createDefaultModule3PolicyBundle();
  const services: WorkflowServices = {
    clock: params.services?.clock ?? new SystemClock(),
    checkpoints: params.services?.checkpoints ?? new InMemoryCheckpointStore(),
    runs: params.services?.runs ?? new InMemoryRunStore(),
    ...(params.reviewProvider ? { modelProvider: params.reviewProvider.provider } : {}),
    ...(params.services?.modelProvider ? { modelProvider: params.services.modelProvider } : {}),
    ...(params.services?.dependencyVersions ? { dependencyVersions: params.services.dependencyVersions } : {}),
  };
  const execution = await executeWorkflow(
    compiled,
    {
      basic: params.basic,
      advanced: params.advanced,
      policies,
      reviewPackage: params.reviewPackage ?? null,
      playerIntent: params.playerIntent ?? null,
    },
    services,
  );

  return {
    handoff: reviewEvaluationHandoffSchema.parse(execution.values.reviewHandoff),
    executionOrder: Object.keys(execution.nodeResults),
  };
}
