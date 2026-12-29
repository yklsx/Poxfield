import { type WorkflowDefinition } from "@/lib/workflow/engine";
import { type NodeManifest } from "@/lib/workflow/contracts";
import { type ModelProvider } from "@/lib/workflow/model-provider-contracts";
import { A31_REVIEW_V36_VERSION, A32_LEDGER_V45_VERSION } from "../audit/discovered-engine-audit";
import {
  D14_DISCOVERED_ENGINE_VERSION,
  M3_HANDOFF_DISCOVERED_ENGINE_VERSION,
  M3_INPUT_DISCOVERED_ENGINE_VERSION,
  R40_DISCOVERED_ENGINE_VERSION,
  R41_DISCOVERED_ENGINE_VERSION,
  R42_DISCOVERED_ENGINE_VERSION,
  R43_DISCOVERED_ENGINE_VERSION,
} from "../audit/discovered-engine-evaluation";
import { A31_REVIEW_V3_VERSION } from "../audit/review-audit";
import { A32_LEDGER_V4_VERSION } from "../audit/final-ledger-v2";
import { D14_FEASIBILITY_V1_VERSION } from "../feasibility/joint-feasibility";
import { R40_FEATURE_V2_VERSION } from "../evaluation/feature-aggregate-v2";
import { R41_POWER_V3_VERSION } from "../evaluation/structural-power/power-estimate";
import { R42_BRACKET_V2_VERSION } from "../evaluation/bracket-policy-v2";
import { R43_CONFIDENCE_V2_VERSION } from "../evaluation/evidence-confidence-v2";
import { M3_HANDOFF_V1_VERSION } from "../handoff";

export type Module3ReviewProviderOptions = {
  provider: ModelProvider;
  modelSnapshot: string;
  maximumOutputTokens?: number;
  timeoutMs?: number;
};

export const M3_INPUT_V1_VERSION = "1.1.0";

export const M3_INPUT_V1_MANIFEST: NodeManifest = {
  nodeId: "M3-INPUT",
  version: M3_INPUT_V1_VERSION,
  kind: "deterministic",
  responsibility:
    "Align BasicAnalysisHandoff@7|9, AdvancedAnalysisHandoff@4|6, Module3PolicyBundle@1, OnlineReviewPackageV2@1, and optional PlayerIntentDeclaration@1 with strict legality, Oracle coverage, and snapshot/handoff hash checks.",
  inputSchema:
    "BasicAnalysisHandoff@7|9 + AdvancedAnalysisHandoff@4|6 + Module3PolicyBundle@1 + OnlineReviewPackageV2@1",
  outputSchema: "Module3AlignedInput@1",
  dependencies: [],
  cachePolicy:
    "basic-handoff-hash + advanced-handoff-hash + policy-bundle-hash + review-package-hash",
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
    { nodeId: "R-41", version: R41_POWER_V3_VERSION },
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

export const CURRENT_REVIEW_WORKFLOW = REVIEW_WORKFLOW_V2;

export const REVIEW_WORKFLOW_V45: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V2,
  version: "45.0.0",
  inputChannels: {
    basic: "BasicAnalysisHandoff@7",
    advanced: "AdvancedAnalysisHandoff@6",
    policies: "Module3PolicyBundle@1",
    reviewPackage: "OnlineReviewPackageV2@1|null",
    batchedReviewSubmission: "A31BatchedReviewSubmission@1|null",
    playerIntent: "PlayerIntentDeclaration@1|null",
  },
  nodes: REVIEW_WORKFLOW_V2.nodes.map((n) => {
    const overrides: Record<string, string> = {
      "M3-INPUT": M3_INPUT_DISCOVERED_ENGINE_VERSION,
      "A-31": A31_REVIEW_V36_VERSION,
      "A-32": A32_LEDGER_V45_VERSION,
      "D-14": D14_DISCOVERED_ENGINE_VERSION,
      "R-40": R40_DISCOVERED_ENGINE_VERSION,
      "R-41": R41_DISCOVERED_ENGINE_VERSION,
      "R-42": R42_DISCOVERED_ENGINE_VERSION,
      "R-43": R43_DISCOVERED_ENGINE_VERSION,
      "M3-HANDOFF": M3_HANDOFF_DISCOVERED_ENGINE_VERSION,
    };
    return overrides[n.nodeId] ? { ...n, version: overrides[n.nodeId] } : n;
  }),
  budgets: { ...REVIEW_WORKFLOW_V2.budgets, maxDurationMs: 900_000 },
};

export const REVIEW_WORKFLOW_V46: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V45,
  version: "46.0.0",
  inputChannels: {
    ...REVIEW_WORKFLOW_V45.inputChannels,
    basic: "BasicAnalysisHandoff@9",
  },
};

export const CURRENT_PHASE2_REVIEW_WORKFLOW: WorkflowDefinition = REVIEW_WORKFLOW_V46;
