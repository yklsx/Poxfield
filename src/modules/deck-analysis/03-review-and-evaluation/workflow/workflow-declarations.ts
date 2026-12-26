import {
  type PinnedRulesReference,
  type CompactArtifactReader,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { type WorkflowDefinition } from "@/lib/workflow/engine";
import { type NodeManifest } from "@/lib/workflow/contracts";
import { type ModelProvider } from "@/lib/workflow/model-provider-contracts";
import {
  A31_REVIEW_V36_VERSION,
  A32_LEDGER_V45_VERSION,
  type A31BatchedReviewSubmission,
} from "../audit/discovered-engine-audit";
import {
  D14_DISCOVERED_ENGINE_VERSION,
  M3_HANDOFF_DISCOVERED_ENGINE_VERSION,
  M3_INPUT_DISCOVERED_ENGINE_VERSION,
  R40_DISCOVERED_ENGINE_VERSION,
  R41_DISCOVERED_ENGINE_VERSION,
  R42_DISCOVERED_ENGINE_VERSION,
  R43_DISCOVERED_ENGINE_VERSION,
} from "../audit/discovered-engine-evaluation";
import {
  type Module3AlignedInput,
  type Module3PolicyBundle,
  type OnlineReviewPackageV2,
  type PlayerIntentDeclaration,
} from "../contracts";
import { A31_REVIEW_V3_VERSION } from "../audit/review-audit";
import { A32_LEDGER_V4_VERSION } from "../audit/final-ledger-v2";
import { D14_FEASIBILITY_V1_VERSION } from "../feasibility/joint-feasibility";
import { R40_FEATURE_V2_VERSION } from "../evaluation/feature-aggregate-v2";
import { R41_POWER_V3_VERSION } from "../evaluation/structural-power/power-estimate";
import { R42_BRACKET_V2_VERSION } from "../evaluation/bracket-policy-v2";
import {
  R43_CONFIDENCE_V2_VERSION,
  R43_ROLE_AWARE_VERSION,
  R43_ROLE_CONTEXT_VERSION,
} from "../evaluation/evidence-confidence-v2";
import { M3_HANDOFF_V1_VERSION } from "../handoff";

export type SampledWindowsOptions = {
  reference: PinnedRulesReference;
  reader: CompactArtifactReader;
  selection: unknown;
};

export const M3_INPUT_V1_VERSION = "1.1.0";

export const M3_INPUT_V1_MANIFEST: NodeManifest = {
  nodeId: "M3-INPUT",
  version: M3_INPUT_V1_VERSION,
  kind: "deterministic",
  responsibility:
    "Align BasicAnalysisHandoff@7, AdvancedAnalysisHandoff@4, Module3PolicyBundle@1, OnlineReviewPackageV2@1, and optional PlayerIntentDeclaration@1 with strict legality, Oracle coverage, snapshot/handoff hash, and symmetric card-score integrity checks.",
  inputSchema:
    "BasicAnalysisHandoff@7 + AdvancedAnalysisHandoff@4 + Module3PolicyBundle@1 + OnlineReviewPackageV2@1",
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

export const REVIEW_WORKFLOW_V3: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V2,
  version: "3.0.0",
  inputChannels: { ...REVIEW_WORKFLOW_V2.inputChannels, basic: "BasicAnalysisHandoff@9" },
  nodes: REVIEW_WORKFLOW_V2.nodes.map((node) => {
    const versions: Record<string, string> = {
      "M3-INPUT": "1.2.0",
      "D-14": "1.4.0",
      "R-40": "2.4.0",
      "R-41": "2.5.0",
      "R-43": R43_ROLE_AWARE_VERSION,
    };
    return versions[node.nodeId] ? { ...node, version: versions[node.nodeId] } : node;
  }),
};

/** Context aggregation upgrade; the source-bound readiness workflow is selected separately. */

export const REVIEW_WORKFLOW_V4: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V3,
  version: "4.0.0",
  nodes: REVIEW_WORKFLOW_V3.nodes.map((node) =>
    node.nodeId === "R-40"
      ? { ...node, version: "2.5.0" }
      : node.nodeId === "M3-HANDOFF"
        ? { ...node, version: "1.2.0" }
        : node.nodeId === "R-43"
          ? { ...node, version: R43_ROLE_CONTEXT_VERSION }
          : node,
  ),
};

export const REVIEW_WORKFLOW_V5: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V4,
  version: "5.0.0",
  nodes: REVIEW_WORKFLOW_V4.nodes.map((node) =>
    node.nodeId === "R-40"
      ? { ...node, version: "2.6.0" }
      : node.nodeId === "M3-HANDOFF"
        ? { ...node, version: "1.3.0" }
        : node,
  ),
};

export const REVIEW_WORKFLOW_V6: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V5,
  version: "6.0.0",
  nodes: REVIEW_WORKFLOW_V5.nodes.map((node) =>
    node.nodeId === "R-40"
      ? { ...node, version: "2.7.0" }
      : node.nodeId === "M3-HANDOFF"
        ? { ...node, version: "1.4.0" }
        : node.nodeId === "R-43"
          ? { ...node, version: "2.6.0" }
          : node,
  ),
};

export const REVIEW_WORKFLOW_V7: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V6,
  version: "7.0.0",
  nodes: REVIEW_WORKFLOW_V6.nodes.map((node) =>
    node.nodeId === "D-14"
      ? { ...node, version: "2.4.0" }
      : node.nodeId === "R-40"
        ? { ...node, version: "2.8.0" }
        : node.nodeId === "R-43"
          ? { ...node, version: "2.7.0" }
          : node.nodeId === "M3-HANDOFF"
            ? { ...node, version: "1.5.0" }
            : node,
  ),
  budgets: { ...REVIEW_WORKFLOW_V6.budgets, maxDurationMs: 240000 },
};

export const REVIEW_WORKFLOW_V8: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V7,
  version: "8.0.0",
  nodes: REVIEW_WORKFLOW_V7.nodes.map((node) =>
    node.nodeId === "R-40"
      ? { ...node, version: "2.9.0" }
      : node.nodeId === "R-41"
        ? { ...node, version: "2.6.0" }
        : node.nodeId === "R-43"
          ? { ...node, version: "2.8.0" }
          : node.nodeId === "M3-HANDOFF"
            ? { ...node, version: "1.6.0" }
            : node,
  ),
};

export const REVIEW_WORKFLOW_V9: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V8,
  version: "9.0.0",
  nodes: REVIEW_WORKFLOW_V8.nodes.map((node) =>
    node.nodeId === "D-14"
      ? { ...node, version: "2.6.0" }
      : node.nodeId === "R-40"
        ? { ...node, version: "2.10.0" }
        : node.nodeId === "R-43"
          ? { ...node, version: "2.9.0" }
          : node.nodeId === "M3-HANDOFF"
            ? { ...node, version: "1.7.0" }
            : node,
  ),
};

export const REVIEW_WORKFLOW_V10: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V9,
  version: "10.0.0",
  nodes: REVIEW_WORKFLOW_V9.nodes.map((node) =>
    node.nodeId === "R-40"
      ? { ...node, version: "2.11.0" }
      : node.nodeId === "R-41"
        ? { ...node, version: "2.7.0" }
        : node.nodeId === "R-43"
          ? { ...node, version: "2.10.0" }
          : node.nodeId === "M3-HANDOFF"
            ? { ...node, version: "1.8.0" }
            : node,
  ),
};

export const REVIEW_WORKFLOW_V11: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V10,
  version: "11.0.0",
  nodes: REVIEW_WORKFLOW_V10.nodes.map((node) =>
    node.nodeId === "M3-INPUT"
      ? { ...node, version: "1.3.0" }
      : node.nodeId === "R-40"
        ? { ...node, version: "2.12.0" }
        : node.nodeId === "R-41"
          ? { ...node, version: "2.8.0" }
          : node.nodeId === "R-43"
            ? { ...node, version: "2.11.0" }
            : node.nodeId === "M3-HANDOFF"
              ? { ...node, version: "1.9.0" }
              : node,
  ),
};

export const REVIEW_WORKFLOW_V12: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V11,
  version: "12.0.0",
  nodes: REVIEW_WORKFLOW_V11.nodes.map((node) => ({
    ...node,
    version:
      (
        { "D-14": "2.8.0", "R-40": "2.13.0", "R-43": "2.12.0", "M3-HANDOFF": "1.10.0" } as Record<
          string,
          string
        >
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V13: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V12,
  version: "13.0.0",
  nodes: REVIEW_WORKFLOW_V12.nodes.map((node) => ({
    ...node,
    version:
      (
        { "D-14": "2.11.0", "R-40": "2.14.0", "R-43": "2.13.0", "M3-HANDOFF": "1.11.0" } as Record<
          string,
          string
        >
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V14: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V13,
  version: "14.0.0",
  nodes: REVIEW_WORKFLOW_V13.nodes.map((node) => ({
    ...node,
    version:
      (
        { "D-14": "2.14.0", "R-40": "2.15.0", "R-43": "2.14.0", "M3-HANDOFF": "1.12.0" } as Record<
          string,
          string
        >
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V15: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V14,
  version: "15.0.0",
  nodes: REVIEW_WORKFLOW_V14.nodes.map((node) => ({
    ...node,
    version:
      (
        { "D-14": "2.17.0", "R-40": "2.16.0", "R-43": "2.15.0", "M3-HANDOFF": "1.13.0" } as Record<
          string,
          string
        >
      )[node.nodeId] ?? node.version,
  })),
};

export type Module3ReviewProviderOptions = {
  provider: ModelProvider;
  modelSnapshot: string;
  maximumOutputTokens?: number;
  timeoutMs?: number;
};

export const REVIEW_WORKFLOW_V16: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V15,
  version: "16.0.0",
  nodes: REVIEW_WORKFLOW_V15.nodes.map((node) => ({
    ...node,
    version:
      (
        { "D-14": "2.20.0", "R-40": "2.17.0", "R-43": "2.16.0", "M3-HANDOFF": "1.14.0" } as Record<
          string,
          string
        >
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V17: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V16,
  version: "17.0.0",
  nodes: REVIEW_WORKFLOW_V16.nodes.map((node) => ({
    ...node,
    version:
      (
        { "D-14": "2.22.0", "R-40": "2.18.0", "R-43": "2.17.0", "M3-HANDOFF": "1.15.0" } as Record<
          string,
          string
        >
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V18: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V17,
  version: "18.0.0",
  nodes: REVIEW_WORKFLOW_V17.nodes.map((node) => ({
    ...node,
    version:
      (
        { "D-14": "2.24.0", "R-40": "2.19.0", "R-43": "2.18.0", "M3-HANDOFF": "1.16.0" } as Record<
          string,
          string
        >
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V19: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V18,
  version: "19.0.0",
  nodes: REVIEW_WORKFLOW_V18.nodes.map((node) => ({
    ...node,
    version:
      (
        { "D-14": "2.27.0", "R-40": "2.20.0", "R-43": "2.19.0", "M3-HANDOFF": "1.17.0" } as Record<
          string,
          string
        >
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V20: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V19,
  version: "20.0.0",
  nodes: REVIEW_WORKFLOW_V19.nodes.map((node) => ({
    ...node,
    version:
      (
        {
          "M3-INPUT": "1.4.0",
          "D-14": "2.28.0",
          "R-40": "2.21.0",
          "R-43": "2.20.0",
          "M3-HANDOFF": "1.18.0",
        } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V21: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V20,
  version: "21.0.0",
  nodes: REVIEW_WORKFLOW_V20.nodes.map((node) => ({
    ...node,
    version:
      (
        {
          "M3-INPUT": "1.5.0",
          "D-14": "2.29.0",
          "R-40": "2.22.0",
          "R-43": "2.21.0",
          "M3-HANDOFF": "1.19.0",
        } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V22: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V21,
  version: "22.0.0",
  nodes: REVIEW_WORKFLOW_V21.nodes.map((node) => ({
    ...node,
    version:
      (
        {
          "M3-INPUT": "1.6.0",
          "D-14": "2.30.0",
          "R-40": "2.23.0",
          "R-43": "2.22.0",
          "M3-HANDOFF": "1.20.0",
        } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V23: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V22,
  version: "23.0.0",
  nodes: REVIEW_WORKFLOW_V22.nodes.map((node) => ({
    ...node,
    version:
      (
        {
          "M3-INPUT": "1.7.0",
          "R-40": "2.24.0",
          "R-41": "2.9.0",
          "R-43": "2.23.0",
          "M3-HANDOFF": "1.21.0",
        } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V24: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V23,
  version: "24.0.0",
  nodes: REVIEW_WORKFLOW_V23.nodes.map((node) => ({
    ...node,
    version:
      ({ "R-42": "2.4.0", "M3-HANDOFF": "1.22.0" } as Record<string, string>)[node.nodeId] ??
      node.version,
  })),
};

export const REVIEW_WORKFLOW_V25: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V24,
  version: "25.0.0",
  nodes: REVIEW_WORKFLOW_V24.nodes.map((node) => ({
    ...node,
    version:
      (
        {
          "M3-INPUT": "1.8.0",
          "D-14": "2.31.0",
          "R-40": "2.25.0",
          "R-43": "2.24.0",
          "M3-HANDOFF": "1.23.0",
        } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V26: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V25,
  version: "26.0.0",
  nodes: REVIEW_WORKFLOW_V25.nodes.map((node) => ({
    ...node,
    version:
      (
        {
          "M3-INPUT": "1.9.0",
          "D-14": "2.32.0",
          "R-40": "2.26.0",
          "R-43": "2.25.0",
          "M3-HANDOFF": "1.24.0",
        } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V27: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V26,
  version: "27.0.0",
  nodes: REVIEW_WORKFLOW_V26.nodes.map((node) => ({
    ...node,
    version:
      (
        {
          "M3-INPUT": "1.10.0",
          "D-14": "2.33.0",
          "R-40": "2.27.0",
          "R-43": "2.26.0",
          "M3-HANDOFF": "1.25.0",
        } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V28: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V27,
  version: "28.0.0",
  nodes: REVIEW_WORKFLOW_V27.nodes.map((node) => ({
    ...node,
    version:
      (
        {
          "M3-INPUT": "1.11.0",
          "D-14": "2.35.0",
          "R-40": "2.28.0",
          "R-43": "2.27.0",
          "M3-HANDOFF": "1.26.0",
        } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V29: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V28,
  version: "29.0.0",
  nodes: REVIEW_WORKFLOW_V28.nodes.map((node) => ({
    ...node,
    version:
      (
        {
          "M3-INPUT": "1.12.0",
          "D-14": "2.39.0",
          "R-40": "2.29.0",
          "R-43": "2.28.0",
          "M3-HANDOFF": "1.27.0",
        } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V30: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V29,
  version: "30.0.0",
  nodes: REVIEW_WORKFLOW_V29.nodes.map((node) => ({
    ...node,
    version:
      (
        {
          "M3-INPUT": "1.13.0",
          "D-14": "2.42.0",
          "R-40": "2.30.0",
          "R-43": "2.29.0",
          "M3-HANDOFF": "1.28.0",
        } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V31: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V30,
  version: "31.0.0",
  nodes: REVIEW_WORKFLOW_V30.nodes.map((node) => ({
    ...node,
    version:
      (
        {
          "M3-INPUT": "1.14.0",
          "D-14": "2.45.0",
          "R-40": "2.31.0",
          "R-43": "2.30.0",
          "M3-HANDOFF": "1.29.0",
        } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V32: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V31,
  version: "32.0.0",
  nodes: REVIEW_WORKFLOW_V31.nodes.map((node) => ({
    ...node,
    version:
      (
        {
          "M3-INPUT": "1.15.0",
          "D-14": "2.48.0",
          "R-40": "2.32.0",
          "R-43": "2.31.0",
          "M3-HANDOFF": "1.30.0",
        } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V33: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V32,
  version: "33.0.0",
  nodes: REVIEW_WORKFLOW_V32.nodes.map((node) => ({
    ...node,
    version:
      (
        {
          "M3-INPUT": "1.16.0",
          "D-14": "2.49.0",
          "R-40": "2.33.0",
          "R-43": "2.32.0",
          "M3-HANDOFF": "1.31.0",
        } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V34: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V33,
  version: "34.0.0",
  nodes: REVIEW_WORKFLOW_V33.nodes.map((node) => ({
    ...node,
    version:
      (
        {
          "M3-INPUT": "1.17.0",
          "D-14": "2.52.0",
          "R-40": "2.34.0",
          "R-43": "2.33.0",
          "M3-HANDOFF": "1.32.0",
        } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V35: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V34,
  version: "35.0.0",
  nodes: REVIEW_WORKFLOW_V34.nodes.map((node) => ({
    ...node,
    version:
      (
        {
          "M3-INPUT": "1.18.0",
          "D-14": "2.53.0",
          "R-40": "2.35.0",
          "R-43": "2.34.0",
          "M3-HANDOFF": "1.33.0",
        } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V36: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V35,
  version: "36.0.0",
  nodes: REVIEW_WORKFLOW_V35.nodes.map((node) => ({
    ...node,
    version:
      (
        {
          "M3-INPUT": "1.19.0",
          "D-14": "2.56.0",
          "R-40": "2.36.0",
          "R-43": "2.35.0",
          "M3-HANDOFF": "1.34.0",
        } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V37: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V36,
  version: "37.0.0",
  nodes: REVIEW_WORKFLOW_V36.nodes.map((node) => ({
    ...node,
    version:
      (
        {
          "M3-INPUT": "1.20.0",
          "D-14": "2.57.0",
          "R-40": "2.37.0",
          "R-43": "2.36.0",
          "M3-HANDOFF": "1.35.0",
        } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V38: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V37,
  version: "38.0.0",
  nodes: REVIEW_WORKFLOW_V37.nodes.map((node) => ({
    ...node,
    version:
      (
        {
          "M3-INPUT": "1.21.0",
          "D-14": "2.60.0",
          "R-40": "2.38.0",
          "R-43": "2.37.0",
          "M3-HANDOFF": "1.36.0",
        } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V39: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V38,
  version: "39.0.0",
  nodes: REVIEW_WORKFLOW_V38.nodes.map((node) => ({
    ...node,
    version:
      (
        {
          "M3-INPUT": "1.22.0",
          "D-14": "2.63.0",
          "R-40": "2.39.0",
          "R-43": "2.38.0",
          "M3-HANDOFF": "1.37.0",
        } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V40: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V39,
  version: "40.0.0",
  nodes: REVIEW_WORKFLOW_V39.nodes.map((node) => ({
    ...node,
    version:
      (
        { "R-40": "2.40.0", "R-41": "2.10.0", "R-43": "2.39.0", "M3-HANDOFF": "1.38.0" } as Record<
          string,
          string
        >
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V41: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V40,
  version: "41.0.0",
  nodes: REVIEW_WORKFLOW_V40.nodes.map((node) => ({
    ...node,
    version:
      (
        {
          "M3-INPUT": "1.23.0",
          "D-14": "2.66.0",
          "R-40": "2.41.0",
          "R-41": "2.11.0",
          "R-43": "2.40.0",
          "M3-HANDOFF": "1.39.0",
        } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};

export const REVIEW_WORKFLOW_V43: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V41,
  version: "43.0.0",
  inputChannels: {
    ...REVIEW_WORKFLOW_V41.inputChannels,
    numericRoleEvaluation: "WorkflowNumericRoleEvaluation@1",
  },
  nodes: REVIEW_WORKFLOW_V41.nodes.map((n) =>
    n.nodeId === "R-40" ? { ...n, version: "2.42.0" } : n,
  ),
};

export const REVIEW_WORKFLOW_V44: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V2,
  version: "44.0.0",
  inputChannels: {
    ...REVIEW_WORKFLOW_V2.inputChannels,
    numericRoleEvaluation: "WorkflowNumericRoleEvaluation@1",
  },
  nodes: REVIEW_WORKFLOW_V2.nodes.map((n) =>
    n.nodeId === "D-14"
      ? { ...n, version: "2.67.0" }
      : n.nodeId === "R-40"
        ? { ...n, version: "2.43.0" }
        : n.nodeId === "R-41"
          ? { ...n, version: "2.12.0" }
          : n.nodeId === "R-43"
            ? { ...n, version: "2.41.0" }
            : n.nodeId === "M3-HANDOFF"
              ? { ...n, version: "1.40.0" }
              : n,
  ),
};

export const CURRENT_REVIEW_WORKFLOW = REVIEW_WORKFLOW_V44;

export const REVIEW_WORKFLOW_V45: WorkflowDefinition = {
  ...REVIEW_WORKFLOW_V44,
  version: "45.0.0",
  inputChannels: {
    basic: "BasicAnalysisHandoff@7",
    advanced: "AdvancedAnalysisHandoff@6",
    policies: "Module3PolicyBundle@1",
    reviewPackage: "OnlineReviewPackageV2@1|null",
    batchedReviewSubmission: "A31BatchedReviewSubmission@1|null",
    playerIntent: "PlayerIntentDeclaration@1|null",
    numericRoleEvaluation: "WorkflowNumericRoleEvaluation@1|null",
  },
  nodes: REVIEW_WORKFLOW_V44.nodes.map((n) => {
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
  budgets: { ...REVIEW_WORKFLOW_V44.budgets, maxDurationMs: 900_000 },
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
