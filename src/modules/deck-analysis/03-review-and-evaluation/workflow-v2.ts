import {
  buildWorkflowNumericRoleEvaluation,
  assertWorkflowNumericRoleEvaluation,
} from "../01-basic-analysis/roles/provisional-role-evaluation";
import type { WorkflowNumericRoles } from "./roles/numeric-role-consumption";
import {
  D14_EQUIPMENT_PROTECTION_READINESS_POLICY,
  D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY,
} from "./feasibility/d14-readiness-evaluation";
import { PROTECTION_ATTACHMENT_PROJECTION_POLICY } from "../01-basic-analysis/roles/modes/protection-modes";
import { HAND_FILTERING_BENEFIT_POLICY } from "./roles/role-benefit-ownership";
import {
  D14_ATTACHMENT_DRAW_READINESS_POLICY,
  D14_ATTACHMENT_DRAW_SUPPORT_POLICY,
} from "./feasibility/d14-readiness-evaluation";
import {
  D14_SCHEDULED_DRAW_READINESS_POLICY,
  D14_SCHEDULED_DRAW_SUPPORT_POLICY,
} from "./feasibility/d14-readiness-evaluation";
import { ROLE_EFFECTIVENESS_V8_POLICY } from "../01-basic-analysis/roles/role-effectiveness-policy";
import { PER_CARD_DRAW_CHOICE_POLICY } from "../01-basic-analysis/roles/draw/draw-choice-reference";
import {
  D14_MODAL_SELECTION_READINESS_POLICY,
  D14_MODAL_SELECTION_SUPPORT_POLICY,
} from "./feasibility/d14-readiness-evaluation";
import { ROLE_EFFECTIVENESS_V7_POLICY } from "../01-basic-analysis/roles/role-effectiveness-policy";
import {
  D14_SELECTION_READINESS_POLICY,
  D14_SELECTION_SUPPORT_POLICY,
} from "./feasibility/d14-readiness-evaluation";
import {
  D14_ADDITIONAL_READINESS_POLICY,
  D14_ADDITIONAL_SUPPORT_POLICY,
} from "./feasibility/d14-readiness-evaluation";
import {
  D14_DEMANDED_READINESS_POLICY,
  D14_DEMANDED_SUPPORT_POLICY,
} from "./feasibility/d14-readiness-evaluation";
import {
  D14_RANKED_READINESS_POLICY,
  D14_RANKED_SUPPORT_POLICY,
} from "./feasibility/d14-readiness-evaluation";
import {
  D14_DYNAMIC_TUTOR_READINESS_POLICY,
  D14_DYNAMIC_TUTOR_SUPPORT_POLICY,
} from "./feasibility/d14-readiness-evaluation";
import {
  D14_BOUNDED_TUTOR_READINESS_POLICY,
  D14_BOUNDED_TUTOR_SUPPORT_POLICY,
} from "./feasibility/d14-readiness-evaluation";
import { ROLE_EFFECTIVENESS_V6_POLICY } from "../01-basic-analysis/roles/role-effectiveness-policy";
import { ROLE_EFFECTIVENESS_V5_POLICY } from "../01-basic-analysis/roles/role-effectiveness-policy";
import {
  D14_COMPONENT_READINESS_POLICY,
  D14_COMPONENT_SUPPORT_POLICY,
  D14_PHYSICAL_RESPONSE_SUPPORT_POLICY,
  D14_PHYSICAL_RECOVERY_SUPPORT_POLICY,
} from "./feasibility/d14-readiness-evaluation";
import {
  D14_STARTING_FRAME_READINESS_POLICY,
  D14_STARTING_FRAME_SUPPORT_POLICY,
} from "./feasibility/d14-readiness-evaluation";
import {
  D14_PERMANENT_TUTOR_READINESS_POLICY,
  D14_PERMANENT_TUTOR_SUPPORT_POLICY,
} from "./feasibility/d14-readiness-evaluation";
import {
  D14_EXTENDED_TUTOR_READINESS_POLICY,
  D14_EXTENDED_TUTOR_SUPPORT_POLICY,
} from "./feasibility/d14-readiness-evaluation";
import { D14_TUTOR_SUPPORT_POLICY } from "./feasibility/d14-readiness-evaluation";
import { D14_TUTOR_READINESS_POLICY } from "./feasibility/d14-readiness-evaluation";
import {
  d14SupportSelectionSchema,
  conditionalSupportReadinessSchema,
} from "./feasibility/d14-sampled-contracts";
import { createD14SupportReadinessNode } from "./feasibility/d14-window-node";
import { evaluateD14SupportReadiness } from "./feasibility/d14-readiness-evaluation";
import {
  SOURCE_SUPPORT_OBSERVED_POLICY,
  SHARED_SUPPORT_TRANSITION_POLICY,
} from "./access/source-bound-access";
import { ROLE_FILTERING_CONSUMPTION_POLICY } from "./roles/role-effectiveness";
import {
  ROLE_NUMERIC_CONSUMPTION_V2_POLICY,
  ROLE_NUMERIC_CONSUMPTION_V3_POLICY,
  ROLE_NUMERIC_CONSUMPTION_V4_POLICY,
} from "./roles/role-mode-allocation";
import {
  ROLE_CONTEXT_SCORE_V3_POLICY,
  ROLE_CONTEXT_SCORE_V4_POLICY,
  ROLE_CONTEXT_SCORE_V5_POLICY,
} from "./roles/contextual-role-effectiveness";
import {
  d14SamplingSelectionSchema,
  sampledReadinessSchema,
} from "./feasibility/d14-sampled-contracts";
import { createD14SampledReadinessNode } from "./feasibility/d14-window-node";
import {
  evaluateD14SampledReadiness,
  D14_SAMPLED_READINESS_POLICY,
  D14_PERMISSION_READINESS_POLICY,
} from "./feasibility/d14-readiness-evaluation";
import { READINESS_VALUE_POLICY } from "./feasibility/readiness-value-consumption";
import { knownComboWindowInputSchema } from "./feasibility/d14-readiness-contracts";
import type {
  PinnedRulesReference,
  CompactArtifactReader,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
type SampledWindowsOptions = {
  reference: PinnedRulesReference;
  reader: CompactArtifactReader;
  selection: unknown;
};
import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  InMemoryCheckpointStore,
  InMemoryRunStore,
  NodeRegistry,
  SystemClock,
  compileWorkflow,
  bindNodeCacheDependencies,
  defineDeterministicNode,
  defineSemanticNode,
  executeWorkflow,
  type WorkflowDefinition,
  type WorkflowServices,
} from "@/lib/workflow/engine";
import type { NodeManifest } from "@/lib/workflow/contracts";
import type { ModelProvider } from "@/lib/workflow/model-provider-contracts";
import {
  basicAnalysisHandoffV7Schema,
  basicAnalysisHandoffV9Schema,
  type RoleAwareBasicHandoff as BasicAnalysisHandoffV7,
} from "../01-basic-analysis/basic-v2";
import { validateBasicCardScores } from "../01-basic-analysis/card-scores";
import {
  advancedAnalysisHandoffV4Schema,
  advancedAnalysisHandoffV6Schema,
  type AdvancedAnalysisHandoffV4,
  type AdvancedAnalysisHandoffV6,
} from "../02-advanced-analysis/workflow-v2";
import { verifyS25DiscoveryResultIntegrity } from "../02-advanced-analysis/engine-discovery/engine-discovery-v1";
import {
  A31_REVIEW_V36_IMPORT_MANIFEST,
  A31_REVIEW_V36_MANIFEST,
  A31_REVIEW_V36_VERSION,
  A32_LEDGER_V45_MANIFEST,
  A32_LEDGER_V45_VERSION,
  a31BatchedReviewSubmissionSchema,
  bindAndMergeA31BatchedSubmission,
  buildFinalLedgerV3,
  executeA31BatchedWithModelProvider,
  type A31BatchBudget,
  type A31BatchedReviewSubmission,
} from "./audit/discovered-engine-audit";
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
} from "./audit/discovered-engine-evaluation";
import {
  bracketAssessmentV2Schema,
  deckFeatureVectorV2Schema,
  evidenceConfidenceAssessmentV2Schema,
  finalLedgerV2Schema,
  jointFeasibilityReportSchema,
  module3AlignedInputSchema,
  module3AlignedInputV1Schema,
  module3AlignedInputV2Schema,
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
} from "./contracts";
import { createDefaultModule3PolicyBundle, createModule3PolicyBundle20261214 } from "./policies";
import {
  A31_REVIEW_V3_IMPORT_MANIFEST,
  A31_REVIEW_V3_MANIFEST,
  A31_REVIEW_V3_VERSION,
  executeA31WithModelProvider,
  validateOnlineReviewV2,
} from "./audit/review-audit";
import {
  A32_LEDGER_V4_MANIFEST,
  A32_LEDGER_V4_VERSION,
  buildFinalLedgerV2,
} from "./audit/final-ledger-v2";
import {
  D14_FEASIBILITY_V1_MANIFEST,
  D14_FEASIBILITY_V1_VERSION,
  analyzeJointFeasibility,
} from "./feasibility/joint-feasibility";
import {
  R40_FEATURE_V2_MANIFEST,
  R40_FEATURE_V2_VERSION,
  aggregateDeckFeaturesV2,
} from "./evaluation/feature-aggregate-v2";
import {
  R41_POWER_V2_MANIFEST,
  R41_POWER_V2_VERSION,
  estimatePowerV2,
} from "./evaluation/power-estimate-v2";
import {
  R42_BRACKET_V2_MANIFEST,
  R42_BRACKET_V2_VERSION,
  assessBracketV2,
  BRACKET_READINESS_EVIDENCE_POLICY,
} from "./evaluation/bracket-policy-v2";
import {
  R43_CONFIDENCE_V2_MANIFEST,
  R43_CONFIDENCE_V2_VERSION,
  R43_ROLE_AWARE_MANIFEST,
  R43_ROLE_AWARE_VERSION,
  assessEvidenceConfidenceV2,
} from "./evaluation/evidence-confidence-v2";
import {
  M3_HANDOFF_V1_MANIFEST,
  M3_HANDOFF_V1_VERSION,
  buildReviewEvaluationHandoff,
} from "./handoff";
import {
  ROLE_AGGREGATION_POLICY,
  ROLE_AGGREGATION_V3_POLICY,
  ROLE_AGGREGATION_V4_POLICY,
  ROLE_MANA_CONSUMPTION_POLICY,
} from "./roles/role-effectiveness";
import {
  ROLE_EFFECTIVENESS_V2_POLICY,
  ROLE_EFFECTIVENESS_POLICY,
  ROLE_RESOURCE_ACCESS_REFERENCE_POLICY,
  ROLE_RESOURCE_ACCESS_REFERENCE_V2_POLICY,
} from "../01-basic-analysis/roles/role-effectiveness-policy";
import {
  SLOT_ACCESS_POLICY,
  TUTOR_ACCESS_POLICY,
  ACCESS_EVENT_POLICY,
} from "./kernel/slot-acquisition";
import { WINDOW_STATE_POLICY } from "./kernel/plan-window-state";
import { DEFAULT_STRUCTURAL_INTERVAL_POLICY_V1 } from "./evaluation/structural-interval-v2";
import { FINAL_ARCHETYPE_POLICY } from "./audit/archetype-finalization";
import { CALCULATION_COVERAGE_POLICY_VERSION } from "./kernel/calculation-coverage";
import {
  ROLE_CONTEXT_SCORE_POLICY,
  ROLE_CONTEXT_SCORE_V2_POLICY,
} from "./roles/contextual-role-effectiveness";
import {
  ROLE_MODE_ALLOCATION_POLICY,
  ROLE_NUMERIC_CONSUMPTION_POLICY,
} from "./roles/role-mode-allocation";
import { ROLE_CONTEXT_EVIDENCE_POLICY } from "./roles/role-context-evidence";
import { REVIEWED_CONTEXT_POLICY } from "./audit/review-context";
import {
  ROLE_ABILITY_SCOPE_POLICY,
  ROLE_CONTEXT_EVIDENCE_V2_POLICY,
} from "./roles/role-ability-scope-contracts";
import {
  R43_ROLE_CONTEXT_VERSION,
  R43_ROLE_CONTEXT_MANIFEST,
  ROLE_CONTEXT_COVERAGE_POLICY,
} from "./evaluation/evidence-confidence-v2";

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

function assertExactSnapshotOracles(
  actualIds: readonly string[],
  expectedIds: ReadonlySet<string>,
  label: string,
): void {
  const seen = new Set<string>();
  for (const id of actualIds) {
    if (seen.has(id)) throw new Error(`M3-INPUT duplicate Oracle ${id} in ${label}.`);
    if (!expectedIds.has(id))
      throw new Error(`M3-INPUT Oracle ${id} in ${label} is outside the pinned deck snapshot.`);
    seen.add(id);
  }
  for (const id of expectedIds) {
    if (!seen.has(id)) throw new Error(`M3-INPUT missing Oracle ${id} in ${label}.`);
  }
}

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

export function alignModule3Inputs(
  params: {
    basic: BasicAnalysisHandoffV7;
    advanced: AdvancedAnalysisHandoffV4;
    policies: Module3PolicyBundle;
    reviewPackage: OnlineReviewPackageV2 | null;
    playerIntent: PlayerIntentDeclaration | null;
  },
  topLibraryConsumer = false,
  stackConsumer = false,
  lifecycleConsumer = false,
  conditionalConsumer = false,
  drawScalingConsumer = false,
  drawTriggerConsumer = false,
  tutorFactsConsumer = false,
  drawPaymentConsumer = false,
  drawOpportunityConsumer = false,
  drawChoiceConsumer = false,
  equipmentConsumer = false,
): Module3AlignedInput {
  if (
    equipmentConsumer !==
    Boolean(
      params.basic.schemaVersion === "BasicAnalysisHandoff@9" &&
      params.basic.roleEffectiveness.schemaVersion === "RoleEvidence@12",
    )
  )
    throw Error("Equipment role evidence requires its explicit review producer");
  if (
    drawChoiceConsumer !==
    Boolean(
      params.basic.schemaVersion === "BasicAnalysisHandoff@9" &&
      ["RoleEvidence@11", "RoleEvidence@12"].includes(
        params.basic.roleEffectiveness.schemaVersion ?? "",
      ),
    )
  )
    throw Error("Per-card choices require their explicit review consumer");
  if (
    drawOpportunityConsumer !==
    Boolean(
      params.basic.schemaVersion === "BasicAnalysisHandoff@9" &&
      ["RoleEvidence@10", "RoleEvidence@11", "RoleEvidence@12"].includes(
        params.basic.roleEffectiveness.schemaVersion,
      ),
    )
  )
    throw Error("Trigger opportunities require their explicit review consumer");
  if (
    drawPaymentConsumer !==
    Boolean(
      params.basic.schemaVersion === "BasicAnalysisHandoff@9" &&
      ["RoleEvidence@9", "RoleEvidence@10", "RoleEvidence@11", "RoleEvidence@12"].includes(
        params.basic.roleEffectiveness.schemaVersion,
      ),
    )
  )
    throw new Error("Scoped draw payments require their explicit review consumer");
  if (
    tutorFactsConsumer !==
    Boolean(
      params.basic.schemaVersion === "BasicAnalysisHandoff@9" &&
      [
        "RoleEvidence@8",
        "RoleEvidence@9",
        "RoleEvidence@10",
        "RoleEvidence@11",
        "RoleEvidence@12",
      ].includes(params.basic.roleEffectiveness.schemaVersion),
    )
  )
    throw new Error("Tutor source facts require their explicit review consumer");
  const basic = (
    params.basic.schemaVersion === "BasicAnalysisHandoff@9"
      ? basicAnalysisHandoffV9Schema
      : basicAnalysisHandoffV7Schema
  ).parse(params.basic);
  if (
    drawTriggerConsumer !==
    Boolean(
      basic.schemaVersion === "BasicAnalysisHandoff@9" &&
      [
        "RoleEvidence@7",
        "RoleEvidence@8",
        "RoleEvidence@9",
        "RoleEvidence@10",
        "RoleEvidence@11",
        "RoleEvidence@12",
      ].includes(basic.roleEffectiveness.schemaVersion),
    )
  )
    throw new Error("Draw trigger factors require their explicit consumer workflow");
  if (
    drawScalingConsumer !==
    Boolean(
      basic.schemaVersion === "BasicAnalysisHandoff@9" &&
      [
        "RoleEvidence@6",
        "RoleEvidence@7",
        "RoleEvidence@8",
        "RoleEvidence@9",
        "RoleEvidence@10",
        "RoleEvidence@11",
        "RoleEvidence@12",
      ].includes(basic.roleEffectiveness.schemaVersion),
    )
  )
    throw new Error("Draw scaling references require their explicit consumer workflow");
  if (
    conditionalConsumer !==
    Boolean(
      basic.schemaVersion === "BasicAnalysisHandoff@9" &&
      [
        "RoleEvidence@5",
        "RoleEvidence@6",
        "RoleEvidence@7",
        "RoleEvidence@8",
        "RoleEvidence@9",
        "RoleEvidence@10",
        "RoleEvidence@11",
        "RoleEvidence@12",
      ].includes(basic.roleEffectiveness.schemaVersion),
    )
  )
    throw new Error("Conditional role references require their explicit consumer workflow");
  if (
    lifecycleConsumer !==
    Boolean(
      basic.schemaVersion === "BasicAnalysisHandoff@9" &&
      [
        "RoleEvidence@4",
        "RoleEvidence@5",
        "RoleEvidence@6",
        "RoleEvidence@7",
        "RoleEvidence@8",
        "RoleEvidence@9",
        "RoleEvidence@10",
        "RoleEvidence@11",
        "RoleEvidence@12",
      ].includes(basic.roleEffectiveness.schemaVersion),
    )
  )
    throw new Error("Lifecycle roles require their explicit consumer workflow");
  if (
    stackConsumer !==
    Boolean(
      basic.schemaVersion === "BasicAnalysisHandoff@9" &&
      [
        "RoleEvidence@3",
        "RoleEvidence@4",
        "RoleEvidence@5",
        "RoleEvidence@6",
        "RoleEvidence@7",
        "RoleEvidence@8",
        "RoleEvidence@9",
        "RoleEvidence@10",
        "RoleEvidence@11",
        "RoleEvidence@12",
      ].includes(basic.roleEffectiveness.schemaVersion),
    )
  )
    throw new Error("Stack interaction factors require their explicit consumer workflow");
  if (
    !topLibraryConsumer &&
    basic.schemaVersion === "BasicAnalysisHandoff@9" &&
    basic.roleEffectiveness.schemaVersion === "RoleEvidence@2"
  )
    throw new Error(
      "Top-library role evidence requires an explicitly adapted top-library consumer; current review workflows use RoleEvidence@1",
    );
  if (
    topLibraryConsumer &&
    (basic.schemaVersion !== "BasicAnalysisHandoff@9" ||
      (equipmentConsumer
        ? basic.roleEffectiveness.schemaVersion !== "RoleEvidence@12"
        : drawChoiceConsumer
          ? basic.roleEffectiveness.schemaVersion !== "RoleEvidence@11"
          : drawOpportunityConsumer
            ? basic.roleEffectiveness.schemaVersion !== "RoleEvidence@10"
            : drawPaymentConsumer
              ? basic.roleEffectiveness.schemaVersion !== "RoleEvidence@9"
              : tutorFactsConsumer
                ? basic.roleEffectiveness.schemaVersion !== "RoleEvidence@8"
                : drawTriggerConsumer
                  ? basic.roleEffectiveness.schemaVersion !== "RoleEvidence@7"
                  : drawScalingConsumer
                    ? basic.roleEffectiveness.schemaVersion !== "RoleEvidence@6"
                    : conditionalConsumer
                      ? basic.roleEffectiveness.schemaVersion !== "RoleEvidence@5"
                      : lifecycleConsumer
                        ? basic.roleEffectiveness.schemaVersion !== "RoleEvidence@4"
                        : stackConsumer
                          ? basic.roleEffectiveness.schemaVersion !== "RoleEvidence@3"
                          : basic.roleEffectiveness.schemaVersion !== "RoleEvidence@2"))
  )
    throw new Error("Top-library consumer requires RoleEvidence@2");
  const advanced = advancedAnalysisHandoffV4Schema.parse(params.advanced);
  const policies = module3PolicyBundleSchema.parse(params.policies);
  if (
    (basic.schemaVersion === "BasicAnalysisHandoff@9") !==
    Boolean(policies.confidence.calculationCoverage)
  ) {
    throw new Error("M3-INPUT coverage policy does not match the selected basic handoff version");
  }
  const reviewPackage = params.reviewPackage
    ? onlineReviewPackageV2Schema.parse(params.reviewPackage)
    : null;
  const playerIntent = params.playerIntent
    ? playerIntentDeclarationSchema.parse(params.playerIntent)
    : null;

  if (!basic.validation.validForAnalysis) {
    const details = basic.validation.errors.map((e) => `${e.code}: ${e.message}`).join("; ");
    throw new Error(
      `M3-INPUT rejected invalid deck construction handoff (${details || "validation.validForAnalysis=false"}).`,
    );
  }

  const snapshotOracles = new Set([
    ...basic.snapshot.commanders.map((c) => c.oracleId),
    ...basic.snapshot.mainboard.map((c) => c.oracleId),
  ]);
  assertExactSnapshotOracles(
    basic.cardFacts.map((f) => f.oracleId),
    snapshotOracles,
    "basic.cardFacts",
  );
  assertExactSnapshotOracles(
    basic.intrinsicCapabilities.cards.map((c) => c.oracleId),
    snapshotOracles,
    "basic.intrinsicCapabilities",
  );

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
      throw new Error(
        "M3-INPUT cardScores presence mismatch between Module 1 and Module 2 handoffs.",
      );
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
    schemaVersion:
      basic.schemaVersion === "BasicAnalysisHandoff@9"
        ? "Module3AlignedInput@2"
        : "Module3AlignedInput@1",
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
  roleAware?: boolean;
  roleContext?: boolean;
  abilityScope?: boolean;
  modeAllocation?: boolean;
  filteringConsumption?: boolean;
  permissionWindows?: boolean;
  resourceConsumption?: boolean;
  topLibraryConsumption?: boolean;
  tutorWindows?: boolean;
  tutorGrammarV2?: boolean;
  permanentTutorWindows?: boolean;
  startingFrameWindows?: boolean;
  physicalRecoveryWindows?: boolean;
  physicalSupportWindows?: boolean;
  componentWindows?: boolean;
  stackInteractions?: boolean;
  lifecycleRoles?: boolean;
  conditionalRoleReferences?: boolean;
  readinessConsumption?: boolean;
  bracketEvidence?: boolean;
  drawScalingReferences?: boolean;
  drawTriggerFactors?: boolean;
  tutorUseFacts?: boolean;
  boundedTutorGrammar?: boolean;
  dynamicTutors?: boolean;
  deferredPolicyEvaluation?: boolean;
  sampledChanceDemand?: boolean;
  additionalTutorWindows?: boolean;
  drawPaymentScopes?: boolean;
  numericRoleScores?: boolean;
  drawTriggerOpportunities?: boolean;
  modalSelectionWindows?: boolean;
  drawChoiceReferences?: boolean;
  scheduledDrawWindows?: boolean;
  attachmentDrawWindows?: boolean;
  benefitOwnership?: boolean;
  equipmentProtectionWindows?: boolean;
  selectionAccessWindows?: boolean;
  supportWindows?: unknown;
  sampledWindows?: SampledWindowsOptions;
  reviewProvider?: Module3ReviewProviderOptions;
}): NodeRegistry {
  if (options?.roleContext && !options.roleAware)
    throw new Error("Contextual workflow requires the role-aware basic contract");
  if (options?.abilityScope && !options.roleContext)
    throw new Error("Scoped role references require the contextual workflow contract");
  if (options?.modeAllocation && !options.abilityScope)
    throw new Error("Modal allocation requires the scoped role workflow contract");
  if (options?.sampledWindows && (!options.modeAllocation || options.reviewProvider))
    throw new Error(
      "Sampled Phase 1 requires modal workflow and an explicit frozen review package, without model generation",
    );
  if (options?.filteringConsumption && !options.sampledWindows)
    throw new Error("Filtering consumption requires the versioned sampled primary workflow");
  const sampledSelection = options?.sampledWindows
    ? d14SamplingSelectionSchema.parse(options.sampledWindows.selection)
    : null;
  if (
    Boolean(options?.additionalTutorWindows) !==
      Boolean(
        [
          "D14SamplingSelection@12",
          "D14SamplingSelection@13",
          "D14SamplingSelection@14",
          "D14SamplingSelection@15",
          "D14SamplingSelection@16",
          "D14SamplingSelection@17",
        ].includes(sampledSelection?.schemaVersion ?? ""),
      ) ||
    Boolean(options?.sampledChanceDemand) !==
      [
        "D14SamplingSelection@11",
        "D14SamplingSelection@12",
        "D14SamplingSelection@13",
        "D14SamplingSelection@14",
        "D14SamplingSelection@15",
        "D14SamplingSelection@16",
        "D14SamplingSelection@17",
      ].includes(sampledSelection?.schemaVersion ?? "") ||
    Boolean(options?.deferredPolicyEvaluation) !==
      [
        "D14SamplingSelection@10",
        "D14SamplingSelection@11",
        "D14SamplingSelection@12",
        "D14SamplingSelection@13",
        "D14SamplingSelection@14",
        "D14SamplingSelection@15",
        "D14SamplingSelection@16",
        "D14SamplingSelection@17",
      ].includes(sampledSelection?.schemaVersion ?? "") ||
    Boolean(options?.dynamicTutors) !==
      [
        "D14SamplingSelection@9",
        "D14SamplingSelection@10",
        "D14SamplingSelection@11",
        "D14SamplingSelection@12",
        "D14SamplingSelection@13",
        "D14SamplingSelection@14",
        "D14SamplingSelection@15",
        "D14SamplingSelection@16",
        "D14SamplingSelection@17",
      ].includes(sampledSelection?.schemaVersion ?? "") ||
    Boolean(options?.boundedTutorGrammar) !==
      [
        "D14SamplingSelection@8",
        "D14SamplingSelection@9",
        "D14SamplingSelection@10",
        "D14SamplingSelection@11",
        "D14SamplingSelection@12",
        "D14SamplingSelection@13",
        "D14SamplingSelection@14",
        "D14SamplingSelection@15",
        "D14SamplingSelection@16",
        "D14SamplingSelection@17",
      ].includes(sampledSelection?.schemaVersion ?? "")
  )
    throw new Error("Bounded tutor sampling requires its explicit review consumer");
  if (
    Boolean(options?.tutorWindows) !==
    (sampledSelection?.schemaVersion === "D14SamplingSelection@3" ||
      sampledSelection?.schemaVersion === "D14SamplingSelection@4" ||
      sampledSelection?.schemaVersion === "D14SamplingSelection@5" ||
      [
        "D14SamplingSelection@6",
        "D14SamplingSelection@7",
        "D14SamplingSelection@8",
        "D14SamplingSelection@9",
        "D14SamplingSelection@10",
        "D14SamplingSelection@11",
        "D14SamplingSelection@12",
        "D14SamplingSelection@13",
        "D14SamplingSelection@14",
        "D14SamplingSelection@15",
        "D14SamplingSelection@16",
        "D14SamplingSelection@17",
      ].includes(sampledSelection?.schemaVersion ?? ""))
  )
    throw new Error("Tutor estimator requires its explicit primary consumer workflow");
  if (
    Boolean(options?.tutorGrammarV2) !==
    (sampledSelection?.schemaVersion === "D14SamplingSelection@4" ||
      sampledSelection?.schemaVersion === "D14SamplingSelection@5" ||
      [
        "D14SamplingSelection@6",
        "D14SamplingSelection@7",
        "D14SamplingSelection@8",
        "D14SamplingSelection@9",
        "D14SamplingSelection@10",
        "D14SamplingSelection@11",
        "D14SamplingSelection@12",
        "D14SamplingSelection@13",
        "D14SamplingSelection@14",
        "D14SamplingSelection@15",
        "D14SamplingSelection@16",
        "D14SamplingSelection@17",
      ].includes(sampledSelection?.schemaVersion ?? ""))
  )
    throw new Error("Extended tutor grammar requires its explicit workflow version");
  if (
    Boolean(options?.permanentTutorWindows) !==
    (sampledSelection?.schemaVersion === "D14SamplingSelection@5" ||
      [
        "D14SamplingSelection@6",
        "D14SamplingSelection@7",
        "D14SamplingSelection@8",
        "D14SamplingSelection@9",
        "D14SamplingSelection@10",
        "D14SamplingSelection@11",
        "D14SamplingSelection@12",
        "D14SamplingSelection@13",
        "D14SamplingSelection@14",
        "D14SamplingSelection@15",
        "D14SamplingSelection@16",
        "D14SamplingSelection@17",
      ].includes(sampledSelection?.schemaVersion ?? ""))
  )
    throw new Error("Permanent tutor lifecycle requires its explicit primary workflow version");
  if (
    Boolean(options?.permissionWindows) !==
    (sampledSelection?.schemaVersion === "D14SamplingSelection@2" ||
      sampledSelection?.schemaVersion === "D14SamplingSelection@3" ||
      sampledSelection?.schemaVersion === "D14SamplingSelection@4" ||
      sampledSelection?.schemaVersion === "D14SamplingSelection@5" ||
      [
        "D14SamplingSelection@6",
        "D14SamplingSelection@7",
        "D14SamplingSelection@8",
        "D14SamplingSelection@9",
        "D14SamplingSelection@10",
        "D14SamplingSelection@11",
        "D14SamplingSelection@12",
        "D14SamplingSelection@13",
        "D14SamplingSelection@14",
        "D14SamplingSelection@15",
        "D14SamplingSelection@16",
        "D14SamplingSelection@17",
      ].includes(sampledSelection?.schemaVersion ?? ""))
  )
    throw new Error("Permission selection requires the explicit permission workflow");
  if (options?.permissionWindows && !options.filteringConsumption)
    throw new Error("Permission workflow requires the filtering and modal consumers");
  if (options?.resourceConsumption && !options.permissionWindows)
    throw new Error("Resource consumption requires the permission workflow");
  if (options?.topLibraryConsumption && !options.resourceConsumption)
    throw new Error("Top-library consumption requires its numeric workflow");
  if (
    Boolean(options?.selectionAccessWindows) !==
    [
      "D14SamplingSelection@13",
      "D14SamplingSelection@14",
      "D14SamplingSelection@15",
      "D14SamplingSelection@16",
      "D14SamplingSelection@17",
    ].includes(sampledSelection?.schemaVersion ?? "")
  )
    throw Error("Selection access requires its explicit primary contract");
  if (
    Boolean(options?.modalSelectionWindows) !==
    (sampledSelection?.schemaVersion === "D14SamplingSelection@14" ||
      sampledSelection?.schemaVersion === "D14SamplingSelection@15" ||
      ["D14SamplingSelection@16", "D14SamplingSelection@17"].includes(
        sampledSelection?.schemaVersion ?? "",
      ))
  )
    throw Error("Modal selection requires its explicit primary contract");
  if (
    Boolean(options?.equipmentProtectionWindows) !==
    (sampledSelection?.schemaVersion === "D14SamplingSelection@17")
  )
    throw Error("Equipment sampling requires the explicit complete review consumer");
  if (options?.equipmentProtectionWindows && !options.benefitOwnership)
    throw Error("Equipment consumer requires source ownership");
  if (options?.benefitOwnership && !options.attachmentDrawWindows)
    throw Error("Benefit ownership requires current source and role consumers");
  if (options?.attachmentDrawWindows && !options.scheduledDrawWindows)
    throw Error("Scheduled draws require complete current role and choice consumers");
  if (options?.scheduledDrawWindows && !options.drawChoiceReferences)
    throw Error("Scheduled draws require complete current role and choice consumers");
  if (options?.drawChoiceReferences && !options.modalSelectionWindows)
    throw Error("Per-card choices require the complete current source consumer");
  if (options?.modalSelectionWindows && !options.drawTriggerOpportunities)
    throw Error("Modal selection requires the complete current role consumer");
  if (options?.drawTriggerOpportunities && !options.selectionAccessWindows)
    throw Error("Trigger opportunity review requires the complete selection consumer");
  if (options?.selectionAccessWindows && !options.drawPaymentScopes)
    throw Error("Selection access requires the complete current role consumer");
  if (options?.drawPaymentScopes && !options.additionalTutorWindows)
    throw new Error("Scoped draw payments require the complete declared source consumer");
  if (options?.additionalTutorWindows && !options.sampledChanceDemand)
    throw new Error("Deferred evaluation requires its complete dynamic consumer");
  if (options?.sampledChanceDemand && !options.deferredPolicyEvaluation)
    throw new Error("Deferred evaluation requires its complete dynamic consumer");
  if (options?.deferredPolicyEvaluation && !options.dynamicTutors)
    throw new Error("Deferred evaluation requires its complete dynamic consumer");
  if (options?.dynamicTutors && !options.boundedTutorGrammar)
    throw new Error("Dynamic tutors require the complete explicit consumer");
  if (options?.boundedTutorGrammar && !options.tutorUseFacts)
    throw new Error("Bounded tutors require the full explicit source-facts consumer");
  if (options?.tutorUseFacts && !options.drawTriggerFactors)
    throw new Error("Tutor source facts require the complete declared consumer branch");
  if (options?.drawTriggerFactors && !options.drawScalingReferences)
    throw new Error("Draw trigger factor consumption requires the complete declared branch");
  if (options?.drawScalingReferences && !options.bracketEvidence)
    throw new Error(
      "Draw scaling reference consumption requires its complete declared review branch",
    );
  if (options?.bracketEvidence && !options.readinessConsumption)
    throw new Error("Bracket evidence requires explicit numeric readiness");
  if (options?.readinessConsumption && !options.conditionalRoleReferences)
    throw new Error("Numeric readiness requires the explicit complete role consumer");
  if (options?.conditionalRoleReferences && !options.lifecycleRoles)
    throw new Error("Conditional role references require the lifecycle workflow");
  if (options?.lifecycleRoles && !options.stackInteractions)
    throw new Error("Lifecycle roles require the explicit stack workflow");
  if (options?.stackInteractions && !options.componentWindows)
    throw new Error("Stack factors require the component primary workflow");
  const supportSelection =
    options?.supportWindows === undefined
      ? null
      : d14SupportSelectionSchema.parse(options.supportWindows);
  if (
    supportSelection &&
    Boolean(options?.equipmentProtectionWindows) !==
      (supportSelection.schemaVersion === "D14SupportSelection@18")
  )
    throw Error("Equipment support requires its explicitly selected consumer");
  if (
    Boolean(options?.attachmentDrawWindows) !==
      ["D14SamplingSelection@16", "D14SamplingSelection@17"].includes(
        sampledSelection?.schemaVersion ?? "",
      ) ||
    (supportSelection &&
      Boolean(options?.attachmentDrawWindows) !==
        (supportSelection.schemaVersion === "D14SupportSelection@17" ||
          supportSelection.schemaVersion === "D14SupportSelection@18"))
  )
    throw Error("Scheduled draws require their explicit primary and support contracts");
  if (
    Boolean(options?.scheduledDrawWindows) !==
      (sampledSelection?.schemaVersion === "D14SamplingSelection@15" ||
        ["D14SamplingSelection@16", "D14SamplingSelection@17"].includes(
          sampledSelection?.schemaVersion ?? "",
        )) ||
    (supportSelection &&
      Boolean(options?.scheduledDrawWindows) !==
        (supportSelection.schemaVersion === "D14SupportSelection@16" ||
          supportSelection.schemaVersion === "D14SupportSelection@17" ||
          supportSelection.schemaVersion === "D14SupportSelection@18"))
  )
    throw Error("Scheduled draws require their explicit primary and support contracts");
  if (
    supportSelection &&
    Boolean(options?.modalSelectionWindows) !==
      (supportSelection.schemaVersion === "D14SupportSelection@15" ||
        supportSelection.schemaVersion === "D14SupportSelection@16" ||
        supportSelection.schemaVersion === "D14SupportSelection@17" ||
        supportSelection.schemaVersion === "D14SupportSelection@18")
  )
    throw Error("Modal selection requires its explicit support contract");
  if (
    supportSelection &&
    Boolean(options?.selectionAccessWindows) !==
      [
        "D14SupportSelection@14",
        "D14SupportSelection@15",
        "D14SupportSelection@16",
        "D14SupportSelection@17",
        "D14SupportSelection@18",
      ].includes(supportSelection.schemaVersion)
  )
    throw Error("Selection access requires its explicit support contract");
  if (supportSelection && (!options?.topLibraryConsumption || !options.sampledWindows))
    throw new Error("Shared support selection requires its explicit complete primary workflow");
  if (
    (options?.tutorWindows && !supportSelection && !options.componentWindows) ||
    (supportSelection &&
      Boolean(options?.tutorWindows) !==
        (supportSelection.schemaVersion !== "D14SupportSelection@1")) ||
    (supportSelection &&
      Boolean(options?.tutorGrammarV2) !==
        (supportSelection.schemaVersion === "D14SupportSelection@3" ||
          supportSelection.schemaVersion === "D14SupportSelection@4" ||
          supportSelection.schemaVersion === "D14SupportSelection@5" ||
          supportSelection.schemaVersion === "D14SupportSelection@6" ||
          supportSelection.schemaVersion === "D14SupportSelection@7" ||
          supportSelection.schemaVersion === "D14SupportSelection@8" ||
          supportSelection.schemaVersion === "D14SupportSelection@9" ||
          supportSelection.schemaVersion === "D14SupportSelection@10" ||
          supportSelection.schemaVersion === "D14SupportSelection@11" ||
          supportSelection.schemaVersion === "D14SupportSelection@12" ||
          supportSelection.schemaVersion === "D14SupportSelection@13" ||
          supportSelection.schemaVersion === "D14SupportSelection@14" ||
          supportSelection.schemaVersion === "D14SupportSelection@15" ||
          supportSelection.schemaVersion === "D14SupportSelection@16" ||
          supportSelection.schemaVersion === "D14SupportSelection@17" ||
          supportSelection.schemaVersion === "D14SupportSelection@18"))
  )
    throw new Error("Tutor support selection requires its explicit consumer workflow");
  if (
    supportSelection &&
    Boolean(options?.permanentTutorWindows) !==
      (supportSelection.schemaVersion === "D14SupportSelection@4" ||
        supportSelection.schemaVersion === "D14SupportSelection@5" ||
        supportSelection.schemaVersion === "D14SupportSelection@6" ||
        supportSelection.schemaVersion === "D14SupportSelection@7" ||
        supportSelection.schemaVersion === "D14SupportSelection@8" ||
        supportSelection.schemaVersion === "D14SupportSelection@9" ||
        supportSelection.schemaVersion === "D14SupportSelection@10" ||
        supportSelection.schemaVersion === "D14SupportSelection@11" ||
        supportSelection.schemaVersion === "D14SupportSelection@12" ||
        supportSelection.schemaVersion === "D14SupportSelection@13" ||
        supportSelection.schemaVersion === "D14SupportSelection@14" ||
        supportSelection.schemaVersion === "D14SupportSelection@15" ||
        supportSelection.schemaVersion === "D14SupportSelection@16" ||
        supportSelection.schemaVersion === "D14SupportSelection@17" ||
        supportSelection.schemaVersion === "D14SupportSelection@18")
  )
    throw new Error("Permanent tutor support selection requires its explicit workflow version");
  if (
    Boolean(options?.startingFrameWindows) !==
      [
        "D14SamplingSelection@6",
        "D14SamplingSelection@7",
        "D14SamplingSelection@8",
        "D14SamplingSelection@9",
        "D14SamplingSelection@10",
        "D14SamplingSelection@11",
        "D14SamplingSelection@12",
        "D14SamplingSelection@13",
        "D14SamplingSelection@14",
        "D14SamplingSelection@15",
        "D14SamplingSelection@16",
        "D14SamplingSelection@17",
      ].includes(sampledSelection?.schemaVersion ?? "") ||
    (supportSelection &&
      Boolean(options?.startingFrameWindows) !==
        (supportSelection.schemaVersion === "D14SupportSelection@5" ||
          supportSelection.schemaVersion === "D14SupportSelection@6" ||
          supportSelection.schemaVersion === "D14SupportSelection@7" ||
          supportSelection.schemaVersion === "D14SupportSelection@8" ||
          supportSelection.schemaVersion === "D14SupportSelection@9" ||
          supportSelection.schemaVersion === "D14SupportSelection@10" ||
          supportSelection.schemaVersion === "D14SupportSelection@11" ||
          supportSelection.schemaVersion === "D14SupportSelection@12" ||
          supportSelection.schemaVersion === "D14SupportSelection@13" ||
          supportSelection.schemaVersion === "D14SupportSelection@14" ||
          supportSelection.schemaVersion === "D14SupportSelection@15" ||
          supportSelection.schemaVersion === "D14SupportSelection@16" ||
          supportSelection.schemaVersion === "D14SupportSelection@17" ||
          supportSelection.schemaVersion === "D14SupportSelection@18"))
  )
    throw new Error("Source starting-frame selection requires its explicit workflow version");
  if (
    Boolean(options?.physicalRecoveryWindows) !==
      [
        "D14SupportSelection@6",
        "D14SupportSelection@7",
        "D14SupportSelection@8",
        "D14SupportSelection@9",
        "D14SupportSelection@10",
        "D14SupportSelection@11",
        "D14SupportSelection@12",
        "D14SupportSelection@13",
        "D14SupportSelection@14",
        "D14SupportSelection@15",
        "D14SupportSelection@16",
        "D14SupportSelection@17",
        "D14SupportSelection@18",
      ].includes(supportSelection?.schemaVersion ?? "") ||
    (options?.physicalRecoveryWindows && !options.startingFrameWindows)
  )
    throw new Error("Physical recovery requires its explicit primary workflow version");
  if (
    Boolean(options?.physicalSupportWindows) !==
      [
        "D14SupportSelection@7",
        "D14SupportSelection@8",
        "D14SupportSelection@9",
        "D14SupportSelection@10",
        "D14SupportSelection@11",
        "D14SupportSelection@12",
        "D14SupportSelection@13",
        "D14SupportSelection@14",
        "D14SupportSelection@15",
        "D14SupportSelection@16",
        "D14SupportSelection@17",
        "D14SupportSelection@18",
      ].includes(supportSelection?.schemaVersion ?? "") ||
    (options?.physicalSupportWindows && !options.physicalRecoveryWindows)
  )
    throw new Error("Physical response requires its explicit primary workflow version");
  if (
    Boolean(options?.componentWindows) !==
      [
        "D14SamplingSelection@7",
        "D14SamplingSelection@8",
        "D14SamplingSelection@9",
        "D14SamplingSelection@10",
        "D14SamplingSelection@11",
        "D14SamplingSelection@12",
        "D14SamplingSelection@13",
        "D14SamplingSelection@14",
        "D14SamplingSelection@15",
        "D14SamplingSelection@16",
        "D14SamplingSelection@17",
      ].includes(sampledSelection?.schemaVersion ?? "") ||
    (supportSelection &&
      Boolean(options?.componentWindows) !==
        (supportSelection.schemaVersion === "D14SupportSelection@8" ||
          supportSelection.schemaVersion === "D14SupportSelection@9" ||
          supportSelection.schemaVersion === "D14SupportSelection@10" ||
          supportSelection.schemaVersion === "D14SupportSelection@11" ||
          supportSelection.schemaVersion === "D14SupportSelection@12" ||
          supportSelection.schemaVersion === "D14SupportSelection@13" ||
          supportSelection.schemaVersion === "D14SupportSelection@14" ||
          supportSelection.schemaVersion === "D14SupportSelection@15" ||
          supportSelection.schemaVersion === "D14SupportSelection@16" ||
          supportSelection.schemaVersion === "D14SupportSelection@17" ||
          supportSelection.schemaVersion === "D14SupportSelection@18"))
  )
    throw new Error("Component selection requires its explicit primary workflow version");
  if (
    supportSelection &&
    (Boolean(options?.additionalTutorWindows) !==
      [
        "D14SupportSelection@13",
        "D14SupportSelection@14",
        "D14SupportSelection@15",
        "D14SupportSelection@16",
        "D14SupportSelection@17",
        "D14SupportSelection@18",
      ].includes(supportSelection.schemaVersion) ||
      Boolean(options?.sampledChanceDemand) !==
        [
          "D14SupportSelection@12",
          "D14SupportSelection@13",
          "D14SupportSelection@14",
          "D14SupportSelection@15",
          "D14SupportSelection@16",
          "D14SupportSelection@17",
          "D14SupportSelection@18",
        ].includes(supportSelection.schemaVersion) ||
      Boolean(options?.deferredPolicyEvaluation) !==
        [
          "D14SupportSelection@11",
          "D14SupportSelection@12",
          "D14SupportSelection@13",
          "D14SupportSelection@14",
          "D14SupportSelection@15",
          "D14SupportSelection@16",
          "D14SupportSelection@17",
          "D14SupportSelection@18",
        ].includes(supportSelection.schemaVersion) ||
      Boolean(options?.dynamicTutors) !==
        [
          "D14SupportSelection@10",
          "D14SupportSelection@11",
          "D14SupportSelection@12",
          "D14SupportSelection@13",
          "D14SupportSelection@14",
          "D14SupportSelection@15",
          "D14SupportSelection@16",
          "D14SupportSelection@17",
          "D14SupportSelection@18",
        ].includes(supportSelection.schemaVersion) ||
      Boolean(options?.boundedTutorGrammar) !==
        [
          "D14SupportSelection@9",
          "D14SupportSelection@10",
          "D14SupportSelection@11",
          "D14SupportSelection@12",
          "D14SupportSelection@13",
          "D14SupportSelection@14",
          "D14SupportSelection@15",
          "D14SupportSelection@16",
          "D14SupportSelection@17",
          "D14SupportSelection@18",
        ].includes(supportSelection.schemaVersion))
  )
    throw new Error("Bounded tutor support selection requires its explicit consumer");
  const supportContract = options?.equipmentProtectionWindows
    ? "ConditionalSupportReadiness@18"
    : options?.attachmentDrawWindows
      ? "ConditionalSupportReadiness@17"
      : options?.scheduledDrawWindows
        ? "ConditionalSupportReadiness@16"
        : options?.modalSelectionWindows
          ? "ConditionalSupportReadiness@15"
          : options?.selectionAccessWindows
            ? "ConditionalSupportReadiness@14"
            : options?.additionalTutorWindows
              ? "ConditionalSupportReadiness@13"
              : options?.sampledChanceDemand
                ? "ConditionalSupportReadiness@12"
                : options?.deferredPolicyEvaluation
                  ? "ConditionalSupportReadiness@11"
                  : options?.dynamicTutors
                    ? "ConditionalSupportReadiness@10"
                    : options?.boundedTutorGrammar
                      ? "ConditionalSupportReadiness@9"
                      : options?.componentWindows
                        ? "ConditionalSupportReadiness@8"
                        : options?.physicalSupportWindows
                          ? "ConditionalSupportReadiness@7"
                          : options?.physicalRecoveryWindows
                            ? "ConditionalSupportReadiness@6"
                            : options?.startingFrameWindows
                              ? "ConditionalSupportReadiness@5"
                              : options?.permanentTutorWindows
                                ? "ConditionalSupportReadiness@4"
                                : options?.tutorGrammarV2
                                  ? "ConditionalSupportReadiness@3"
                                  : options?.tutorWindows
                                    ? "ConditionalSupportReadiness@2"
                                    : "ConditionalSupportReadiness@1";
  const supportNode = supportSelection
    ? createD14SupportReadinessNode({
        ...options!.sampledWindows!,
        sampling: supportSelection.sampling,
        ...(supportSelection.schemaVersion === "D14SupportSelection@6" ||
        supportSelection.schemaVersion === "D14SupportSelection@7" ||
        supportSelection.schemaVersion === "D14SupportSelection@8" ||
        supportSelection.schemaVersion === "D14SupportSelection@9" ||
        supportSelection.schemaVersion === "D14SupportSelection@10" ||
        supportSelection.schemaVersion === "D14SupportSelection@11" ||
        supportSelection.schemaVersion === "D14SupportSelection@12" ||
        supportSelection.schemaVersion === "D14SupportSelection@13" ||
        supportSelection.schemaVersion === "D14SupportSelection@14" ||
        supportSelection.schemaVersion === "D14SupportSelection@15" ||
        supportSelection.schemaVersion === "D14SupportSelection@16" ||
        supportSelection.schemaVersion === "D14SupportSelection@17" ||
        supportSelection.schemaVersion === "D14SupportSelection@18"
          ? { recoveryModel: supportSelection.recoveryModel }
          : {}),
        ...(supportSelection.schemaVersion === "D14SupportSelection@7" ||
        supportSelection.schemaVersion === "D14SupportSelection@8" ||
        supportSelection.schemaVersion === "D14SupportSelection@9" ||
        supportSelection.schemaVersion === "D14SupportSelection@10" ||
        supportSelection.schemaVersion === "D14SupportSelection@11" ||
        supportSelection.schemaVersion === "D14SupportSelection@12" ||
        supportSelection.schemaVersion === "D14SupportSelection@13" ||
        supportSelection.schemaVersion === "D14SupportSelection@14" ||
        supportSelection.schemaVersion === "D14SupportSelection@15" ||
        supportSelection.schemaVersion === "D14SupportSelection@16" ||
        supportSelection.schemaVersion === "D14SupportSelection@17" ||
        supportSelection.schemaVersion === "D14SupportSelection@18"
          ? { sharedSupportModel: supportSelection.sharedSupportModel }
          : {}),
        ...(supportSelection.schemaVersion === "D14SupportSelection@8" ||
        supportSelection.schemaVersion === "D14SupportSelection@9" ||
        supportSelection.schemaVersion === "D14SupportSelection@10" ||
        supportSelection.schemaVersion === "D14SupportSelection@11" ||
        supportSelection.schemaVersion === "D14SupportSelection@12" ||
        supportSelection.schemaVersion === "D14SupportSelection@13" ||
        supportSelection.schemaVersion === "D14SupportSelection@14" ||
        supportSelection.schemaVersion === "D14SupportSelection@15" ||
        supportSelection.schemaVersion === "D14SupportSelection@16" ||
        supportSelection.schemaVersion === "D14SupportSelection@17" ||
        supportSelection.schemaVersion === "D14SupportSelection@18"
          ? { componentSupportModel: supportSelection.componentSupportModel }
          : {}),
        supportScenarios: supportSelection.supportScenarios,
        turns: supportSelection.turns,
      })
    : null;
  const supportChannels = supportSelection
    ? { supportReadiness: conditionalSupportReadinessSchema }
    : {};
  const supportCacheDependencies = supportSelection
    ? {
        ...(options?.componentWindows
          ? { [D14_COMPONENT_SUPPORT_POLICY.version]: D14_COMPONENT_SUPPORT_POLICY }
          : options?.physicalSupportWindows
            ? {
                [D14_PHYSICAL_RESPONSE_SUPPORT_POLICY.version]:
                  D14_PHYSICAL_RESPONSE_SUPPORT_POLICY,
              }
            : options?.physicalRecoveryWindows
              ? {
                  [D14_PHYSICAL_RECOVERY_SUPPORT_POLICY.version]:
                    D14_PHYSICAL_RECOVERY_SUPPORT_POLICY,
                }
              : options?.startingFrameWindows
                ? { [D14_STARTING_FRAME_SUPPORT_POLICY.version]: D14_STARTING_FRAME_SUPPORT_POLICY }
                : options?.permanentTutorWindows
                  ? {
                      [D14_PERMANENT_TUTOR_SUPPORT_POLICY.version]:
                        D14_PERMANENT_TUTOR_SUPPORT_POLICY,
                    }
                  : options?.tutorGrammarV2
                    ? {
                        [D14_EXTENDED_TUTOR_SUPPORT_POLICY.version]:
                          D14_EXTENDED_TUTOR_SUPPORT_POLICY,
                      }
                    : options?.tutorWindows
                      ? { [D14_TUTOR_SUPPORT_POLICY.version]: D14_TUTOR_SUPPORT_POLICY }
                      : {}),
        [SOURCE_SUPPORT_OBSERVED_POLICY.version]: SOURCE_SUPPORT_OBSERVED_POLICY,
        [SHARED_SUPPORT_TRANSITION_POLICY.version]: SHARED_SUPPORT_TRANSITION_POLICY,
        SupportSelection: supportSelection,
      }
    : {};
  const sampleContract = options?.equipmentProtectionWindows
    ? "JointFeasibilityReport@20"
    : options?.attachmentDrawWindows
      ? "JointFeasibilityReport@19"
      : options?.scheduledDrawWindows
        ? "JointFeasibilityReport@18"
        : options?.modalSelectionWindows
          ? "JointFeasibilityReport@17"
          : options?.selectionAccessWindows
            ? "JointFeasibilityReport@16"
            : options?.additionalTutorWindows
              ? "JointFeasibilityReport@15"
              : options?.sampledChanceDemand
                ? "JointFeasibilityReport@14"
                : options?.deferredPolicyEvaluation
                  ? "JointFeasibilityReport@13"
                  : options?.dynamicTutors
                    ? "JointFeasibilityReport@12"
                    : options?.boundedTutorGrammar
                      ? "JointFeasibilityReport@11"
                      : options?.componentWindows
                        ? "JointFeasibilityReport@10"
                        : options?.startingFrameWindows
                          ? "JointFeasibilityReport@9"
                          : options?.permanentTutorWindows
                            ? "JointFeasibilityReport@8"
                            : options?.tutorGrammarV2
                              ? "JointFeasibilityReport@7"
                              : options?.tutorWindows
                                ? "JointFeasibilityReport@6"
                                : options?.permissionWindows
                                  ? "JointFeasibilityReport@5"
                                  : "JointFeasibilityReport@4";
  const samplePolicy = options?.equipmentProtectionWindows
    ? D14_EQUIPMENT_PROTECTION_READINESS_POLICY
    : options?.attachmentDrawWindows
      ? D14_ATTACHMENT_DRAW_READINESS_POLICY
      : options?.scheduledDrawWindows
        ? D14_SCHEDULED_DRAW_READINESS_POLICY
        : options?.modalSelectionWindows
          ? D14_MODAL_SELECTION_READINESS_POLICY
          : options?.selectionAccessWindows
            ? D14_SELECTION_READINESS_POLICY
            : options?.additionalTutorWindows
              ? D14_ADDITIONAL_READINESS_POLICY
              : options?.sampledChanceDemand
                ? D14_DEMANDED_READINESS_POLICY
                : options?.deferredPolicyEvaluation
                  ? D14_RANKED_READINESS_POLICY
                  : options?.dynamicTutors
                    ? D14_DYNAMIC_TUTOR_READINESS_POLICY
                    : options?.boundedTutorGrammar
                      ? D14_BOUNDED_TUTOR_READINESS_POLICY
                      : options?.componentWindows
                        ? D14_COMPONENT_READINESS_POLICY
                        : options?.startingFrameWindows
                          ? D14_STARTING_FRAME_READINESS_POLICY
                          : options?.permanentTutorWindows
                            ? D14_PERMANENT_TUTOR_READINESS_POLICY
                            : options?.tutorGrammarV2
                              ? D14_EXTENDED_TUTOR_READINESS_POLICY
                              : options?.tutorWindows
                                ? D14_TUTOR_READINESS_POLICY
                                : options?.permissionWindows
                                  ? D14_PERMISSION_READINESS_POLICY
                                  : D14_SAMPLED_READINESS_POLICY;
  const sampledNode = options?.sampledWindows
    ? createD14SampledReadinessNode({
        ...options.sampledWindows,
        sampling: options.sampledWindows.selection,
      })
    : null;
  const sampleChannels = options?.sampledWindows
    ? { sampledReadiness: sampledReadinessSchema }
    : {};
  function sampledInput(aligned: Module3AlignedInput, ledger: import("./contracts").FinalLedgerV2) {
    return {
      basic: aligned.basic,
      advanced: aligned.advanced,
      finalLedger: ledger,
      ruleReference: options!.sampledWindows!.reference,
    };
  }
  function assertSample(
    aligned: Module3AlignedInput,
    ledger: import("./contracts").FinalLedgerV2,
    report: unknown,
  ) {
    if (!sampledNode) throw new Error("Missing configured sampled readiness verifier");
    sampledNode.validateOutput!(sampledInput(aligned, ledger), { sampledReadiness: report });
  }
  function assertSupport(
    aligned: Module3AlignedInput,
    ledger: import("./contracts").FinalLedgerV2,
    report: unknown,
  ) {
    if (!supportNode) throw new Error("Missing configured shared support source verifier");
    supportNode.validateOutput!(sampledInput(aligned, ledger), { supportReadiness: report });
  }
  function supportRequest(
    aligned: Module3AlignedInput,
    ledger: import("./contracts").FinalLedgerV2,
  ) {
    return {
      basic: aligned.basic,
      ledger,
      reference: options!.sampledWindows!.reference,
      turns: supportSelection!.turns,
      knownComboInput: knownComboWindowInputSchema.parse({
        schemaVersion: "KnownComboWindowInput@1",
        snapshotHash: aligned.snapshotHash,
        cardFactsHash: hash(aligned.basic.cardFacts),
        sourceHandoffHash: hash(aligned.advanced),
        evaluationMode: aligned.advanced.knownCombos.evaluationMode,
        retrieval: aligned.advanced.knownCombos.retrieval,
        routeGroups: aligned.advanced.knownCombos.routeGroups,
      }),
    };
  }
  const registry = new NodeRegistry();
  const alignedSchema = options?.roleAware
    ? module3AlignedInputV2Schema
    : module3AlignedInputV1Schema;
  const alignedContract = options?.roleAware ? "Module3AlignedInput@2" : "Module3AlignedInput@1";

  const rawInputSchema = z.strictObject({
    basic: options?.roleAware ? basicAnalysisHandoffV9Schema : basicAnalysisHandoffV7Schema,
    advanced: advancedAnalysisHandoffV4Schema,
    policies: module3PolicyBundleSchema,
    reviewPackage: options?.reviewProvider
      ? onlineReviewPackageV2Schema.nullable()
      : onlineReviewPackageV2Schema,
    playerIntent: playerIntentDeclarationSchema.nullable(),
  });

  const alignedChannel = z.strictObject({ alignedInput: alignedSchema });
  const reviewChannel = z.strictObject({ reviewResult: onlineReviewResultV2Schema });
  const ledgerChannel = z.strictObject({ finalLedger: finalLedgerV2Schema });
  const feasibilityChannel = z.strictObject({ jointFeasibility: jointFeasibilityReportSchema });
  const featureChannel = z.strictObject({ featureVector: deckFeatureVectorV2Schema });
  const powerChannel = z.strictObject({ powerEstimate: powerEstimateV2Schema });
  const bracketChannel = z.strictObject({ bracketAssessment: bracketAssessmentV2Schema });
  const confidenceChannel = z.strictObject({
    evidenceConfidence: evidenceConfidenceAssessmentV2Schema,
  });
  const handoffChannel = z.strictObject({ reviewHandoff: reviewEvaluationHandoffSchema });

  registry.register(
    defineDeterministicNode({
      manifest: options?.roleAware
        ? {
            ...M3_INPUT_V1_MANIFEST,
            version: options?.equipmentProtectionWindows
              ? "1.23.0"
              : options?.attachmentDrawWindows
                ? "1.22.0"
                : options?.scheduledDrawWindows
                  ? "1.21.0"
                  : options?.drawChoiceReferences
                    ? "1.20.0"
                    : options?.modalSelectionWindows
                      ? "1.19.0"
                      : options?.drawTriggerOpportunities
                        ? "1.18.0"
                        : options?.selectionAccessWindows
                          ? "1.17.0"
                          : options?.drawPaymentScopes
                            ? "1.16.0"
                            : options?.additionalTutorWindows
                              ? "1.15.0"
                              : options?.sampledChanceDemand
                                ? "1.14.0"
                                : options?.deferredPolicyEvaluation
                                  ? "1.13.0"
                                  : options?.dynamicTutors
                                    ? "1.12.0"
                                    : options?.boundedTutorGrammar
                                      ? "1.11.0"
                                      : options?.tutorUseFacts
                                        ? "1.10.0"
                                        : options?.drawTriggerFactors
                                          ? "1.9.0"
                                          : options?.drawScalingReferences
                                            ? "1.8.0"
                                            : options?.readinessConsumption
                                              ? "1.7.0"
                                              : options?.conditionalRoleReferences
                                                ? "1.6.0"
                                                : options?.lifecycleRoles
                                                  ? "1.5.0"
                                                  : options?.stackInteractions
                                                    ? "1.4.0"
                                                    : options?.topLibraryConsumption
                                                      ? "1.3.0"
                                                      : "1.2.0",
            inputSchema: "BasicAnalysisHandoff@9 + AdvancedAnalysisHandoff@4",
            outputSchema: "Module3AlignedInput@2",
          }
        : M3_INPUT_V1_MANIFEST,
      inputSchema: rawInputSchema,
      outputSchema: alignedChannel,
      reads: {
        basic: options?.roleAware ? "BasicAnalysisHandoff@9" : "BasicAnalysisHandoff@7",
        advanced: "AdvancedAnalysisHandoff@4",
        policies: "Module3PolicyBundle@1",
        reviewPackage: "OnlineReviewPackageV2@1",
        playerIntent: "PlayerIntentDeclaration@1|null",
      },
      writes: { alignedInput: alignedContract },
      execute: (raw) => {
        const parsed = rawInputSchema.parse(raw);
        return {
          alignedInput: alignModule3Inputs(
            parsed,
            options?.topLibraryConsumption,
            options?.stackInteractions,
            options?.lifecycleRoles,
            options?.conditionalRoleReferences,
            options?.drawScalingReferences,
            options?.drawTriggerFactors,
            options?.tutorUseFacts,
            options?.drawPaymentScopes,
            options?.drawTriggerOpportunities,
            options?.drawChoiceReferences,
            options?.equipmentProtectionWindows,
          ),
        };
      },
    }),
  );

  if (options?.reviewProvider) {
    const providerOpts = options.reviewProvider;
    registry.register(
      defineSemanticNode({
        manifest: A31_REVIEW_V3_MANIFEST,
        inputSchema: alignedChannel,
        outputSchema: reviewChannel,
        reads: { alignedInput: alignedContract },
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
      }),
    );
  } else {
    registry.register(
      defineDeterministicNode({
        manifest: A31_REVIEW_V3_IMPORT_MANIFEST,
        inputSchema: alignedChannel,
        outputSchema: reviewChannel,
        reads: { alignedInput: alignedContract },
        writes: { reviewResult: "OnlineReviewResultV2@1" },
        execute: (raw) => {
          const { alignedInput } = alignedChannel.parse(raw);
          if (!alignedInput.reviewPackage) {
            throw new Error(
              `A-31@${A31_REVIEW_V3_VERSION} import mode requires a non-null reviewPackage.`,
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

  const a32InputSchema = z.strictObject({
    alignedInput: alignedSchema,
    reviewResult: onlineReviewResultV2Schema,
  });
  registry.register(
    defineDeterministicNode({
      manifest: A32_LEDGER_V4_MANIFEST,
      inputSchema: a32InputSchema,
      outputSchema: ledgerChannel,
      reads: {
        alignedInput: alignedContract,
        reviewResult: "OnlineReviewResultV2@1",
      },
      writes: { finalLedger: "FinalLedgerV2@1" },
      execute: (raw) => {
        const { alignedInput, reviewResult } = a32InputSchema.parse(raw);
        return { finalLedger: buildFinalLedgerV2(alignedInput.advanced, reviewResult) };
      },
    }),
  );

  const d14InputSchema = z.strictObject({
    ...(options?.numericRoleScores
      ? {
          numericRoleEvaluation: z.custom<WorkflowNumericRoles>(
            (v) => typeof v === "object" && v !== null && "workflowBindingHash" in v,
          ),
        }
      : {}),
    alignedInput: alignedSchema,
    finalLedger: finalLedgerV2Schema,
  });
  registry.register(
    defineDeterministicNode({
      manifest:
        options?.roleAware || options?.numericRoleScores
          ? {
              ...D14_FEASIBILITY_V1_MANIFEST,
              version:
                options?.numericRoleScores && !options.roleAware
                  ? "2.67.0"
                  : options?.equipmentProtectionWindows
                    ? "2.66.0"
                    : options?.attachmentDrawWindows
                      ? "2.63.0"
                      : options?.scheduledDrawWindows
                        ? "2.60.0"
                        : options?.drawChoiceReferences
                          ? "2.57.0"
                          : options?.modalSelectionWindows
                            ? "2.56.0"
                            : options?.drawTriggerOpportunities
                              ? "2.53.0"
                              : options?.selectionAccessWindows
                                ? "2.52.0"
                                : options?.drawPaymentScopes
                                  ? "2.49.0"
                                  : options?.additionalTutorWindows
                                    ? "2.48.0"
                                    : options?.sampledChanceDemand
                                      ? "2.45.0"
                                      : options?.deferredPolicyEvaluation
                                        ? "2.42.0"
                                        : options?.dynamicTutors
                                          ? "2.39.0"
                                          : options?.boundedTutorGrammar
                                            ? "2.35.0"
                                            : options?.tutorUseFacts
                                              ? "2.33.0"
                                              : options?.drawTriggerFactors
                                                ? "2.32.0"
                                                : options?.drawScalingReferences
                                                  ? "2.31.0"
                                                  : options?.conditionalRoleReferences
                                                    ? "2.30.0"
                                                    : options?.lifecycleRoles
                                                      ? "2.29.0"
                                                      : options?.stackInteractions
                                                        ? "2.28.0"
                                                        : options?.componentWindows
                                                          ? "2.27.0"
                                                          : options?.physicalSupportWindows
                                                            ? "2.24.0"
                                                            : options?.physicalRecoveryWindows
                                                              ? "2.22.0"
                                                              : options?.startingFrameWindows
                                                                ? "2.20.0"
                                                                : options?.permanentTutorWindows
                                                                  ? "2.17.0"
                                                                  : options?.tutorGrammarV2
                                                                    ? "2.14.0"
                                                                    : options?.tutorWindows
                                                                      ? "2.11.0"
                                                                      : supportSelection
                                                                        ? "2.8.0"
                                                                        : options?.permissionWindows
                                                                          ? "2.6.0"
                                                                          : options?.sampledWindows
                                                                            ? "2.4.0"
                                                                            : "1.4.0",
              inputSchema: `${options?.roleAware ? "Module3AlignedInput@2" : "Module3AlignedInput@1"} + FinalLedgerV2@1${options?.numericRoleScores ? " + WorkflowNumericRoleEvaluation@1" : ""}`,
              ...(options?.sampledWindows
                ? {
                    timeoutMs: 180000,
                    outputSchema:
                      "JointFeasibilityReport@1 + " +
                      sampleContract +
                      (supportSelection ? " + " + supportContract : ""),
                    responsibility:
                      "Produce structural feasibility and separately labeled conditional starting-frame estimates; do not substitute readiness for full route execution.",
                  }
                : {}),
              cacheDependencies: bindNodeCacheDependencies({
                ...(options?.attachmentDrawWindows
                  ? {
                      [D14_ATTACHMENT_DRAW_READINESS_POLICY.version]:
                        D14_ATTACHMENT_DRAW_READINESS_POLICY,
                      [D14_ATTACHMENT_DRAW_SUPPORT_POLICY.version]:
                        D14_ATTACHMENT_DRAW_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.scheduledDrawWindows
                  ? {
                      [D14_SCHEDULED_DRAW_READINESS_POLICY.version]:
                        D14_SCHEDULED_DRAW_READINESS_POLICY,
                      [D14_SCHEDULED_DRAW_SUPPORT_POLICY.version]:
                        D14_SCHEDULED_DRAW_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.modalSelectionWindows
                  ? {
                      [D14_MODAL_SELECTION_READINESS_POLICY.version]:
                        D14_MODAL_SELECTION_READINESS_POLICY,
                      [D14_MODAL_SELECTION_SUPPORT_POLICY.version]:
                        D14_MODAL_SELECTION_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.selectionAccessWindows
                  ? {
                      [D14_SELECTION_READINESS_POLICY.version]: D14_SELECTION_READINESS_POLICY,
                      [D14_SELECTION_SUPPORT_POLICY.version]: D14_SELECTION_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.additionalTutorWindows
                  ? {
                      [D14_ADDITIONAL_READINESS_POLICY.version]: D14_ADDITIONAL_READINESS_POLICY,
                      [D14_ADDITIONAL_SUPPORT_POLICY.version]: D14_ADDITIONAL_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.sampledChanceDemand
                  ? {
                      [D14_DEMANDED_READINESS_POLICY.version]: D14_DEMANDED_READINESS_POLICY,
                      [D14_DEMANDED_SUPPORT_POLICY.version]: D14_DEMANDED_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.deferredPolicyEvaluation
                  ? {
                      [D14_RANKED_READINESS_POLICY.version]: D14_RANKED_READINESS_POLICY,
                      [D14_RANKED_SUPPORT_POLICY.version]: D14_RANKED_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.dynamicTutors
                  ? {
                      [D14_DYNAMIC_TUTOR_READINESS_POLICY.version]:
                        D14_DYNAMIC_TUTOR_READINESS_POLICY,
                      [D14_DYNAMIC_TUTOR_SUPPORT_POLICY.version]: D14_DYNAMIC_TUTOR_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.boundedTutorGrammar
                  ? {
                      [D14_BOUNDED_TUTOR_READINESS_POLICY.version]:
                        D14_BOUNDED_TUTOR_READINESS_POLICY,
                      [D14_BOUNDED_TUTOR_SUPPORT_POLICY.version]: D14_BOUNDED_TUTOR_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.equipmentProtectionWindows
                  ? {
                      [D14_EQUIPMENT_PROTECTION_READINESS_POLICY.version]:
                        D14_EQUIPMENT_PROTECTION_READINESS_POLICY,
                      [D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY.version]:
                        D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY,
                      [PROTECTION_ATTACHMENT_PROJECTION_POLICY.version]:
                        PROTECTION_ATTACHMENT_PROJECTION_POLICY,
                    }
                  : {}),
                ...(options?.benefitOwnership
                  ? { [HAND_FILTERING_BENEFIT_POLICY.version]: HAND_FILTERING_BENEFIT_POLICY }
                  : {}),
                ...(options?.drawChoiceReferences
                  ? {
                      [ROLE_EFFECTIVENESS_V8_POLICY.version]: ROLE_EFFECTIVENESS_V8_POLICY,
                      [PER_CARD_DRAW_CHOICE_POLICY.version]: PER_CARD_DRAW_CHOICE_POLICY,
                      PerCardDrawChoiceContract: { schemaVersion: "DrawTriggerFactors@4" },
                    }
                  : {}),
                ...(options?.drawTriggerOpportunities
                  ? {
                      [ROLE_EFFECTIVENESS_V7_POLICY.version]: ROLE_EFFECTIVENESS_V7_POLICY,
                      DrawTriggerOpportunityContract: { schemaVersion: "DrawTriggerFactors@3" },
                    }
                  : {}),
                ...(options?.drawPaymentScopes
                  ? { DrawTriggerPaymentScopeContract: { schemaVersion: "DrawTriggerFactors@2" } }
                  : {}),
                ...(options?.tutorUseFacts
                  ? { TutorUseFactsContract: { schemaVersion: "TutorUseFacts@1" } }
                  : {}),
                ...(options?.drawTriggerFactors
                  ? { [ROLE_EFFECTIVENESS_V6_POLICY.version]: ROLE_EFFECTIVENESS_V6_POLICY }
                  : {}),
                ...(options?.drawScalingReferences
                  ? { [ROLE_EFFECTIVENESS_V5_POLICY.version]: ROLE_EFFECTIVENESS_V5_POLICY }
                  : {}),
                ...(options?.readinessConsumption
                  ? { [READINESS_VALUE_POLICY.version]: READINESS_VALUE_POLICY }
                  : {}),
                ...(options?.stackInteractions
                  ? { [ROLE_EFFECTIVENESS_V2_POLICY.version]: ROLE_EFFECTIVENESS_V2_POLICY }
                  : {}),
                ...supportCacheDependencies,
                ...(options?.topLibraryConsumption
                  ? {
                      [ROLE_RESOURCE_ACCESS_REFERENCE_V2_POLICY.version]:
                        ROLE_RESOURCE_ACCESS_REFERENCE_V2_POLICY,
                      [ROLE_AGGREGATION_V4_POLICY.version]: ROLE_AGGREGATION_V4_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V4_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V4_POLICY,
                      [ROLE_CONTEXT_SCORE_V5_POLICY.version]: ROLE_CONTEXT_SCORE_V5_POLICY,
                    }
                  : {}),
                ...(options?.resourceConsumption
                  ? {
                      [ROLE_AGGREGATION_V3_POLICY.version]: ROLE_AGGREGATION_V3_POLICY,
                      [ROLE_RESOURCE_ACCESS_REFERENCE_POLICY.version]:
                        ROLE_RESOURCE_ACCESS_REFERENCE_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V3_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V3_POLICY,
                      [ROLE_CONTEXT_SCORE_V4_POLICY.version]: ROLE_CONTEXT_SCORE_V4_POLICY,
                      ROLE_CONTEXT_SCORE_V5_POLICY,
                    }
                  : {}),
                ...(options?.filteringConsumption
                  ? {
                      [ROLE_FILTERING_CONSUMPTION_POLICY.version]:
                        ROLE_FILTERING_CONSUMPTION_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V2_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V2_POLICY,
                      [ROLE_CONTEXT_SCORE_V3_POLICY.version]: ROLE_CONTEXT_SCORE_V3_POLICY,
                    }
                  : {}),
                ...(options?.sampledWindows
                  ? {
                      [samplePolicy.version]: samplePolicy,
                      SamplingSelection: sampledSelection,
                      PinnedWindowRules: options.sampledWindows.reference,
                    }
                  : {}),
                [SLOT_ACCESS_POLICY.version]: SLOT_ACCESS_POLICY,
                [TUTOR_ACCESS_POLICY.version]: TUTOR_ACCESS_POLICY,
                [ACCESS_EVENT_POLICY.version]: ACCESS_EVENT_POLICY,
                [WINDOW_STATE_POLICY.version]: WINDOW_STATE_POLICY,
              }),
            }
          : D14_FEASIBILITY_V1_MANIFEST,
      inputSchema: d14InputSchema,
      outputSchema: options?.sampledWindows
        ? feasibilityChannel.extend({ ...sampleChannels, ...supportChannels })
        : feasibilityChannel,
      reads: {
        ...(options?.numericRoleScores
          ? { numericRoleEvaluation: "WorkflowNumericRoleEvaluation@1" }
          : {}),
        alignedInput: alignedContract,
        finalLedger: "FinalLedgerV2@1",
      },
      writes: {
        ...(supportSelection ? { supportReadiness: supportContract } : {}),
        jointFeasibility: "JointFeasibilityReport@1",
        ...(options?.sampledWindows ? { sampledReadiness: sampleContract } : {}),
      },
      execute: (raw) => {
        const { alignedInput, finalLedger, ...numericInputs } = d14InputSchema.parse(raw);
        const numericRoleEvaluation = options?.numericRoleScores
          ? (numericInputs.numericRoleEvaluation as WorkflowNumericRoles)
          : undefined;
        if (
          Boolean(options?.tutorUseFacts) !==
          Boolean(
            alignedInput.basic.schemaVersion === "BasicAnalysisHandoff@9" &&
            [
              "RoleEvidence@8",
              "RoleEvidence@9",
              "RoleEvidence@10",
              "RoleEvidence@11",
              "RoleEvidence@12",
            ].includes(alignedInput.basic.roleEffectiveness.schemaVersion),
          )
        )
          throw new Error("Tutor facts require the explicit D-14 consumer");
        return {
          ...(supportSelection
            ? {
                supportReadiness: evaluateD14SupportReadiness(
                  supportRequest(alignedInput, finalLedger),
                  options!.sampledWindows!.reader,
                  supportSelection,
                ),
              }
            : {}),
          ...(options?.sampledWindows
            ? {
                sampledReadiness: evaluateD14SampledReadiness(
                  {
                    basic: alignedInput.basic,
                    ledger: finalLedger,
                    reference: options.sampledWindows.reference,
                    knownComboInput: knownComboWindowInputSchema.parse({
                      schemaVersion: "KnownComboWindowInput@1",
                      snapshotHash: alignedInput.snapshotHash,
                      cardFactsHash: hash(alignedInput.basic.cardFacts),
                      sourceHandoffHash: hash(alignedInput.advanced),
                      evaluationMode: alignedInput.advanced.knownCombos.evaluationMode,
                      retrieval: alignedInput.advanced.knownCombos.retrieval,
                      routeGroups: alignedInput.advanced.knownCombos.routeGroups,
                    }),
                  },
                  options.sampledWindows.reader,
                  options.sampledWindows.selection,
                ),
              }
            : {}),
          jointFeasibility: analyzeJointFeasibility(
            alignedInput.basic,
            alignedInput.advanced,
            finalLedger,
            alignedInput.policies.feasibility,
            numericRoleEvaluation,
          ),
        };
      },
    }),
  );

  const numericSchema = z.custom<WorkflowNumericRoles>(
    (v) => typeof v === "object" && v !== null && "workflowBindingHash" in v,
  );
  const r40InputSchema = z.strictObject({
    ...(options?.numericRoleScores ? { numericRoleEvaluation: numericSchema } : {}),
    ...supportChannels,
    ...sampleChannels,
    alignedInput: alignedSchema,
    finalLedger: finalLedgerV2Schema,
    jointFeasibility: jointFeasibilityReportSchema,
    ...(options?.roleContext ? { reviewResult: onlineReviewResultV2Schema } : {}),
  });
  function calculateR40(raw: unknown) {
    const {
      alignedInput,
      finalLedger,
      jointFeasibility,
      reviewResult,
      sampledReadiness,
      supportReadiness,
    } = r40InputSchema.parse(raw);
    if (
      Boolean(options?.tutorUseFacts) !==
      Boolean(
        alignedInput.basic.schemaVersion === "BasicAnalysisHandoff@9" &&
        [
          "RoleEvidence@8",
          "RoleEvidence@9",
          "RoleEvidence@10",
          "RoleEvidence@11",
          "RoleEvidence@12",
        ].includes(alignedInput.basic.roleEffectiveness.schemaVersion),
      )
    )
      throw new Error("Tutor facts require the explicit R-40 consumer");
    if (
      Boolean(options?.drawTriggerFactors) !==
      Boolean(
        alignedInput.basic.schemaVersion === "BasicAnalysisHandoff@9" &&
        [
          "RoleEvidence@7",
          "RoleEvidence@8",
          "RoleEvidence@9",
          "RoleEvidence@10",
          "RoleEvidence@11",
          "RoleEvidence@12",
        ].includes(alignedInput.basic.roleEffectiveness.schemaVersion),
      )
    )
      throw new Error("R-40 draw trigger factor consumer version mismatch");
    if (
      Boolean(options?.drawScalingReferences) !==
      Boolean(
        alignedInput.basic.schemaVersion === "BasicAnalysisHandoff@9" &&
        [
          "RoleEvidence@6",
          "RoleEvidence@7",
          "RoleEvidence@8",
          "RoleEvidence@9",
          "RoleEvidence@10",
          "RoleEvidence@11",
          "RoleEvidence@12",
        ].includes(alignedInput.basic.roleEffectiveness.schemaVersion),
      )
    )
      throw new Error("R-40 draw scaling reference consumer version mismatch");
    if (
      Boolean(options?.conditionalRoleReferences) !==
      Boolean(
        alignedInput.basic.schemaVersion === "BasicAnalysisHandoff@9" &&
        [
          "RoleEvidence@5",
          "RoleEvidence@6",
          "RoleEvidence@7",
          "RoleEvidence@8",
          "RoleEvidence@9",
          "RoleEvidence@10",
          "RoleEvidence@11",
          "RoleEvidence@12",
        ].includes(alignedInput.basic.roleEffectiveness.schemaVersion),
      )
    )
      throw new Error("R-40 conditional reference consumer version mismatch");
    if (
      Boolean(options?.lifecycleRoles) !==
      Boolean(
        alignedInput.basic.schemaVersion === "BasicAnalysisHandoff@9" &&
        [
          "RoleEvidence@4",
          "RoleEvidence@5",
          "RoleEvidence@6",
          "RoleEvidence@7",
          "RoleEvidence@8",
          "RoleEvidence@9",
          "RoleEvidence@10",
          "RoleEvidence@11",
          "RoleEvidence@12",
        ].includes(alignedInput.basic.roleEffectiveness.schemaVersion),
      )
    )
      throw new Error("R-40 lifecycle role consumer version mismatch");
    if (
      Boolean(options?.stackInteractions) !==
      Boolean(
        alignedInput.basic.schemaVersion === "BasicAnalysisHandoff@9" &&
        [
          "RoleEvidence@3",
          "RoleEvidence@4",
          "RoleEvidence@5",
          "RoleEvidence@6",
          "RoleEvidence@7",
          "RoleEvidence@8",
          "RoleEvidence@9",
          "RoleEvidence@10",
          "RoleEvidence@11",
          "RoleEvidence@12",
        ].includes(alignedInput.basic.roleEffectiveness.schemaVersion),
      )
    )
      throw new Error("R-40 stack factor consumer version mismatch");
    if (options?.sampledWindows) assertSample(alignedInput, finalLedger, sampledReadiness);
    if (supportSelection) assertSupport(alignedInput, finalLedger, supportReadiness);
    if (
      options?.roleContext &&
      (alignedInput.basicHandoffHash !== hash(alignedInput.basic) ||
        alignedInput.advancedHandoffHash !== hash(alignedInput.advanced) ||
        alignedInput.snapshotHash !== alignedInput.basic.snapshot.contentHash)
    )
      throw new Error("R-40 aligned context header mismatch");
    const numericRoleEvaluation = options?.numericRoleScores
      ? numericSchema.parse((raw as Record<string, unknown>).numericRoleEvaluation)
      : undefined;
    if (numericRoleEvaluation)
      assertWorkflowNumericRoleEvaluation(alignedInput.basic, numericRoleEvaluation);
    if (
      (options?.roleContext || numericRoleEvaluation) &&
      hash(jointFeasibility) !==
        hash(
          analyzeJointFeasibility(
            alignedInput.basic,
            alignedInput.advanced,
            finalLedger,
            alignedInput.policies.feasibility,
            numericRoleEvaluation,
          ),
        )
    )
      throw new Error(
        "R-40 feasibility does not match the current parents, role evaluation and selected policy",
      );
    return aggregateDeckFeaturesV2(
      alignedInput.basic,
      alignedInput.advanced,
      finalLedger,
      jointFeasibility,
      alignedInput.policies.attribution,
      options?.roleContext || numericRoleEvaluation
        ? {
            ...(options?.roleContext
              ? { reviewResult: onlineReviewResultV2Schema.parse(reviewResult) }
              : {}),
            ...(numericRoleEvaluation ? { numericRoleEvaluation } : {}),
            ...(options?.abilityScope ? { abilityScope: true } : {}),
            ...(options?.modeAllocation ? { modeAllocation: true } : {}),
            ...(options?.filteringConsumption ? { filteringConsumption: true } : {}),
            ...(options?.resourceConsumption ? { resourceConsumption: true } : {}),
            ...(options?.topLibraryConsumption ? { topLibraryConsumption: true } : {}),
            ...(options?.readinessConsumption ? { readinessConsumption: true } : {}),
            ...(options?.drawScalingReferences ? { drawScalingReferences: true } : {}),
            ...(options?.drawTriggerFactors ? { drawTriggerFactors: true } : {}),
            ...(options?.drawPaymentScopes ? { drawPaymentScopes: true } : {}),
            ...(options?.tutorUseFacts ? { tutorUseFacts: true } : {}),
            ...(options?.boundedTutorGrammar ? { boundedTutorGrammar: true } : {}),
            ...(options?.dynamicTutors ? { dynamicTutors: true } : {}),
            ...(options?.deferredPolicyEvaluation ? { deferredPolicyEvaluation: true } : {}),
            ...(options?.sampledChanceDemand ? { sampledChanceDemand: true } : {}),
            ...(options?.additionalTutorWindows ? { additionalTutorWindows: true } : {}),
            ...(options?.selectionAccessWindows ? { selectionAccessWindows: true } : {}),
            ...(options?.drawTriggerOpportunities ? { drawTriggerOpportunities: true } : {}),
            ...(options?.modalSelectionWindows ? { modalSelectionWindows: true } : {}),
            ...(options?.drawChoiceReferences ? { drawChoiceReferences: true } : {}),
            ...(options?.scheduledDrawWindows ? { scheduledDrawWindows: true } : {}),
            ...(options?.attachmentDrawWindows ? { attachmentDrawWindows: true } : {}),
            ...(options?.equipmentProtectionWindows ? { equipmentProtectionWindows: true } : {}),
            ...(options?.benefitOwnership ? { benefitOwnership: true } : {}),
            ...(supportSelection
              ? { supportReadiness: conditionalSupportReadinessSchema.parse(supportReadiness) }
              : {}),
            ...(options?.sampledWindows
              ? { sampledReadiness: sampledReadinessSchema.parse(sampledReadiness) }
              : {}),
          }
        : undefined,
    );
  }
  registry.register(
    defineDeterministicNode({
      manifest:
        options?.roleAware || options?.numericRoleScores
          ? {
              ...R40_FEATURE_V2_MANIFEST,
              version:
                options?.numericRoleScores && !options.roleAware
                  ? "2.43.0"
                  : options?.numericRoleScores
                    ? "2.42.0"
                    : options?.equipmentProtectionWindows
                      ? "2.41.0"
                      : options?.benefitOwnership
                        ? "2.40.0"
                        : options?.attachmentDrawWindows
                          ? "2.39.0"
                          : options?.scheduledDrawWindows
                            ? "2.38.0"
                            : options?.drawChoiceReferences
                              ? "2.37.0"
                              : options?.modalSelectionWindows
                                ? "2.36.0"
                                : options?.drawTriggerOpportunities
                                  ? "2.35.0"
                                  : options?.selectionAccessWindows
                                    ? "2.34.0"
                                    : options?.drawPaymentScopes
                                      ? "2.33.0"
                                      : options?.additionalTutorWindows
                                        ? "2.32.0"
                                        : options?.sampledChanceDemand
                                          ? "2.31.0"
                                          : options?.deferredPolicyEvaluation
                                            ? "2.30.0"
                                            : options?.dynamicTutors
                                              ? "2.29.0"
                                              : options?.boundedTutorGrammar
                                                ? "2.28.0"
                                                : options?.tutorUseFacts
                                                  ? "2.27.0"
                                                  : options?.drawTriggerFactors
                                                    ? "2.26.0"
                                                    : options?.drawScalingReferences
                                                      ? "2.25.0"
                                                      : options?.readinessConsumption
                                                        ? "2.24.0"
                                                        : options?.conditionalRoleReferences
                                                          ? "2.23.0"
                                                          : options?.lifecycleRoles
                                                            ? "2.22.0"
                                                            : options?.stackInteractions
                                                              ? "2.21.0"
                                                              : options?.componentWindows
                                                                ? "2.20.0"
                                                                : options?.physicalSupportWindows
                                                                  ? "2.19.0"
                                                                  : options?.physicalRecoveryWindows
                                                                    ? "2.18.0"
                                                                    : options?.startingFrameWindows
                                                                      ? "2.17.0"
                                                                      : options?.permanentTutorWindows
                                                                        ? "2.16.0"
                                                                        : options?.tutorGrammarV2
                                                                          ? "2.15.0"
                                                                          : options?.tutorWindows
                                                                            ? "2.14.0"
                                                                            : supportSelection
                                                                              ? "2.13.0"
                                                                              : options?.topLibraryConsumption
                                                                                ? "2.12.0"
                                                                                : options?.resourceConsumption
                                                                                  ? "2.11.0"
                                                                                  : options?.permissionWindows
                                                                                    ? "2.10.0"
                                                                                    : options?.filteringConsumption
                                                                                      ? "2.9.0"
                                                                                      : options?.sampledWindows
                                                                                        ? "2.8.0"
                                                                                        : options?.modeAllocation
                                                                                          ? "2.7.0"
                                                                                          : options?.abilityScope
                                                                                            ? "2.6.0"
                                                                                            : options?.roleContext
                                                                                              ? "2.5.0"
                                                                                              : "2.4.0",
              ...(options?.roleContext
                ? {
                    responsibility:
                      "Aggregate current reviewed structural role context, preserve intrinsic baselines and assign each contextual synergy benefit to one selected use.",
                  }
                : {}),
              inputSchema:
                options?.numericRoleScores && !options?.roleAware
                  ? "Module3AlignedInput@1 + FinalLedgerV2@1 + JointFeasibilityReport@1 + WorkflowNumericRoleEvaluation@1"
                  : options?.sampledWindows
                    ? "Module3AlignedInput@2 + OnlineReviewResultV2@1 + FinalLedgerV2@1 + JointFeasibilityReport@1 + " +
                      sampleContract +
                      (supportSelection ? " + " + supportContract : "")
                    : options?.roleContext
                      ? "Module3AlignedInput@2 + OnlineReviewResultV2@1 + FinalLedgerV2@1 + JointFeasibilityReport@1"
                      : "Module3AlignedInput@2 + FinalLedgerV2@1 + JointFeasibilityReport@1",
              ...(options?.roleContext
                ? { dependencies: ["M3-INPUT", "A-31", "A-32", "D-14"] }
                : {}),
              cacheDependencies: bindNodeCacheDependencies({
                ...(options?.attachmentDrawWindows
                  ? {
                      [D14_ATTACHMENT_DRAW_READINESS_POLICY.version]:
                        D14_ATTACHMENT_DRAW_READINESS_POLICY,
                      [D14_ATTACHMENT_DRAW_SUPPORT_POLICY.version]:
                        D14_ATTACHMENT_DRAW_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.scheduledDrawWindows
                  ? {
                      [D14_SCHEDULED_DRAW_READINESS_POLICY.version]:
                        D14_SCHEDULED_DRAW_READINESS_POLICY,
                      [D14_SCHEDULED_DRAW_SUPPORT_POLICY.version]:
                        D14_SCHEDULED_DRAW_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.modalSelectionWindows
                  ? {
                      [D14_MODAL_SELECTION_READINESS_POLICY.version]:
                        D14_MODAL_SELECTION_READINESS_POLICY,
                      [D14_MODAL_SELECTION_SUPPORT_POLICY.version]:
                        D14_MODAL_SELECTION_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.selectionAccessWindows
                  ? {
                      [D14_SELECTION_READINESS_POLICY.version]: D14_SELECTION_READINESS_POLICY,
                      [D14_SELECTION_SUPPORT_POLICY.version]: D14_SELECTION_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.additionalTutorWindows
                  ? {
                      [D14_ADDITIONAL_READINESS_POLICY.version]: D14_ADDITIONAL_READINESS_POLICY,
                      [D14_ADDITIONAL_SUPPORT_POLICY.version]: D14_ADDITIONAL_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.sampledChanceDemand
                  ? {
                      [D14_DEMANDED_READINESS_POLICY.version]: D14_DEMANDED_READINESS_POLICY,
                      [D14_DEMANDED_SUPPORT_POLICY.version]: D14_DEMANDED_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.deferredPolicyEvaluation
                  ? {
                      [D14_RANKED_READINESS_POLICY.version]: D14_RANKED_READINESS_POLICY,
                      [D14_RANKED_SUPPORT_POLICY.version]: D14_RANKED_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.dynamicTutors
                  ? {
                      [D14_DYNAMIC_TUTOR_READINESS_POLICY.version]:
                        D14_DYNAMIC_TUTOR_READINESS_POLICY,
                      [D14_DYNAMIC_TUTOR_SUPPORT_POLICY.version]: D14_DYNAMIC_TUTOR_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.boundedTutorGrammar
                  ? {
                      [D14_BOUNDED_TUTOR_READINESS_POLICY.version]:
                        D14_BOUNDED_TUTOR_READINESS_POLICY,
                      [D14_BOUNDED_TUTOR_SUPPORT_POLICY.version]: D14_BOUNDED_TUTOR_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.equipmentProtectionWindows
                  ? {
                      [D14_EQUIPMENT_PROTECTION_READINESS_POLICY.version]:
                        D14_EQUIPMENT_PROTECTION_READINESS_POLICY,
                      [D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY.version]:
                        D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY,
                      [PROTECTION_ATTACHMENT_PROJECTION_POLICY.version]:
                        PROTECTION_ATTACHMENT_PROJECTION_POLICY,
                    }
                  : {}),
                ...(options?.benefitOwnership
                  ? { [HAND_FILTERING_BENEFIT_POLICY.version]: HAND_FILTERING_BENEFIT_POLICY }
                  : {}),
                ...(options?.drawChoiceReferences
                  ? {
                      [ROLE_EFFECTIVENESS_V8_POLICY.version]: ROLE_EFFECTIVENESS_V8_POLICY,
                      [PER_CARD_DRAW_CHOICE_POLICY.version]: PER_CARD_DRAW_CHOICE_POLICY,
                      PerCardDrawChoiceContract: { schemaVersion: "DrawTriggerFactors@4" },
                    }
                  : {}),
                ...(options?.drawTriggerOpportunities
                  ? {
                      [ROLE_EFFECTIVENESS_V7_POLICY.version]: ROLE_EFFECTIVENESS_V7_POLICY,
                      DrawTriggerOpportunityContract: { schemaVersion: "DrawTriggerFactors@3" },
                    }
                  : {}),
                ...(options?.drawPaymentScopes
                  ? { DrawTriggerPaymentScopeContract: { schemaVersion: "DrawTriggerFactors@2" } }
                  : {}),
                ...(options?.tutorUseFacts
                  ? { TutorUseFactsContract: { schemaVersion: "TutorUseFacts@1" } }
                  : {}),
                ...(options?.drawTriggerFactors
                  ? { [ROLE_EFFECTIVENESS_V6_POLICY.version]: ROLE_EFFECTIVENESS_V6_POLICY }
                  : {}),
                ...(options?.drawScalingReferences
                  ? { [ROLE_EFFECTIVENESS_V5_POLICY.version]: ROLE_EFFECTIVENESS_V5_POLICY }
                  : {}),
                ...(options?.readinessConsumption
                  ? { [READINESS_VALUE_POLICY.version]: READINESS_VALUE_POLICY }
                  : {}),
                ...(options?.stackInteractions
                  ? { [ROLE_EFFECTIVENESS_V2_POLICY.version]: ROLE_EFFECTIVENESS_V2_POLICY }
                  : {}),
                ...supportCacheDependencies,
                ...(options?.topLibraryConsumption
                  ? {
                      [ROLE_RESOURCE_ACCESS_REFERENCE_V2_POLICY.version]:
                        ROLE_RESOURCE_ACCESS_REFERENCE_V2_POLICY,
                      [ROLE_AGGREGATION_V4_POLICY.version]: ROLE_AGGREGATION_V4_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V4_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V4_POLICY,
                      [ROLE_CONTEXT_SCORE_V5_POLICY.version]: ROLE_CONTEXT_SCORE_V5_POLICY,
                    }
                  : {}),
                ...(options?.resourceConsumption
                  ? {
                      [ROLE_AGGREGATION_V3_POLICY.version]: ROLE_AGGREGATION_V3_POLICY,
                      [ROLE_RESOURCE_ACCESS_REFERENCE_POLICY.version]:
                        ROLE_RESOURCE_ACCESS_REFERENCE_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V3_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V3_POLICY,
                      [ROLE_CONTEXT_SCORE_V4_POLICY.version]: ROLE_CONTEXT_SCORE_V4_POLICY,
                      ROLE_CONTEXT_SCORE_V5_POLICY,
                    }
                  : {}),
                ...(options?.filteringConsumption
                  ? {
                      [ROLE_FILTERING_CONSUMPTION_POLICY.version]:
                        ROLE_FILTERING_CONSUMPTION_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V2_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V2_POLICY,
                      [ROLE_CONTEXT_SCORE_V3_POLICY.version]: ROLE_CONTEXT_SCORE_V3_POLICY,
                    }
                  : {}),
                [ROLE_AGGREGATION_POLICY.version]: ROLE_AGGREGATION_POLICY,
                [ROLE_MANA_CONSUMPTION_POLICY.version]: ROLE_MANA_CONSUMPTION_POLICY,
                [ROLE_EFFECTIVENESS_POLICY.version]: ROLE_EFFECTIVENESS_POLICY,
                ...(options?.roleContext
                  ? {
                      [ROLE_CONTEXT_SCORE_POLICY.version]: ROLE_CONTEXT_SCORE_POLICY,
                      [ROLE_CONTEXT_EVIDENCE_POLICY.version]: ROLE_CONTEXT_EVIDENCE_POLICY,
                      [REVIEWED_CONTEXT_POLICY.version]: REVIEWED_CONTEXT_POLICY,
                      [SLOT_ACCESS_POLICY.version]: SLOT_ACCESS_POLICY,
                      [TUTOR_ACCESS_POLICY.version]: TUTOR_ACCESS_POLICY,
                      [ACCESS_EVENT_POLICY.version]: ACCESS_EVENT_POLICY,
                      [WINDOW_STATE_POLICY.version]: WINDOW_STATE_POLICY,
                    }
                  : {}),
                ...(options?.abilityScope
                  ? {
                      [ROLE_ABILITY_SCOPE_POLICY.version]: ROLE_ABILITY_SCOPE_POLICY,
                      [ROLE_CONTEXT_EVIDENCE_V2_POLICY.version]: ROLE_CONTEXT_EVIDENCE_V2_POLICY,
                    }
                  : {}),
                ...(options?.modeAllocation
                  ? {
                      [ROLE_MODE_ALLOCATION_POLICY.version]: ROLE_MODE_ALLOCATION_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_POLICY.version]: ROLE_NUMERIC_CONSUMPTION_POLICY,
                      [ROLE_CONTEXT_SCORE_V2_POLICY.version]: ROLE_CONTEXT_SCORE_V2_POLICY,
                    }
                  : {}),
              }),
            }
          : R40_FEATURE_V2_MANIFEST,
      inputSchema: r40InputSchema,
      outputSchema: featureChannel,
      reads: {
        ...(options?.numericRoleScores
          ? { numericRoleEvaluation: "WorkflowNumericRoleEvaluation@1" }
          : {}),
        alignedInput: alignedContract,
        finalLedger: "FinalLedgerV2@1",
        jointFeasibility: "JointFeasibilityReport@1",
        ...(options?.roleContext ? { reviewResult: "OnlineReviewResultV2@1" } : {}),
        ...(options?.sampledWindows ? { sampledReadiness: sampleContract } : {}),
        ...(supportSelection ? { supportReadiness: supportContract } : {}),
      },
      writes: { featureVector: "DeckFeatureVector@2" },
      execute: (raw) => ({ featureVector: calculateR40(raw) }),
      ...(options?.roleContext
        ? {
            validateOutput: (raw: unknown, output: unknown) => {
              const expected = calculateR40(raw);
              if (hash(featureChannel.parse(output).featureVector) !== hash(expected))
                throw new Error("R-40 output does not match current contextual role calculation");
            },
          }
        : {}),
    }),
  );

  const r41InputSchema = z.strictObject({
    alignedInput: alignedSchema,
    finalLedger: finalLedgerV2Schema,
    jointFeasibility: jointFeasibilityReportSchema,
    featureVector: deckFeatureVectorV2Schema,
  });
  registry.register(
    defineDeterministicNode({
      manifest:
        options?.roleAware || options?.numericRoleScores
          ? {
              ...R41_POWER_V2_MANIFEST,
              version:
                options?.numericRoleScores && !options?.roleAware
                  ? "2.12.0"
                  : options?.equipmentProtectionWindows
                    ? "2.11.0"
                    : options?.benefitOwnership
                      ? "2.10.0"
                      : options?.readinessConsumption
                        ? "2.9.0"
                        : options?.topLibraryConsumption
                          ? "2.8.0"
                          : options?.resourceConsumption
                            ? "2.7.0"
                            : options?.filteringConsumption
                              ? "2.6.0"
                              : "2.5.0",
              cacheDependencies: bindNodeCacheDependencies({
                ...(options?.attachmentDrawWindows
                  ? {
                      [D14_ATTACHMENT_DRAW_READINESS_POLICY.version]:
                        D14_ATTACHMENT_DRAW_READINESS_POLICY,
                      [D14_ATTACHMENT_DRAW_SUPPORT_POLICY.version]:
                        D14_ATTACHMENT_DRAW_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.scheduledDrawWindows
                  ? {
                      [D14_SCHEDULED_DRAW_READINESS_POLICY.version]:
                        D14_SCHEDULED_DRAW_READINESS_POLICY,
                      [D14_SCHEDULED_DRAW_SUPPORT_POLICY.version]:
                        D14_SCHEDULED_DRAW_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.modalSelectionWindows
                  ? {
                      [D14_MODAL_SELECTION_READINESS_POLICY.version]:
                        D14_MODAL_SELECTION_READINESS_POLICY,
                      [D14_MODAL_SELECTION_SUPPORT_POLICY.version]:
                        D14_MODAL_SELECTION_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.selectionAccessWindows
                  ? {
                      [D14_SELECTION_READINESS_POLICY.version]: D14_SELECTION_READINESS_POLICY,
                      [D14_SELECTION_SUPPORT_POLICY.version]: D14_SELECTION_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.additionalTutorWindows
                  ? {
                      [D14_ADDITIONAL_READINESS_POLICY.version]: D14_ADDITIONAL_READINESS_POLICY,
                      [D14_ADDITIONAL_SUPPORT_POLICY.version]: D14_ADDITIONAL_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.sampledChanceDemand
                  ? {
                      [D14_DEMANDED_READINESS_POLICY.version]: D14_DEMANDED_READINESS_POLICY,
                      [D14_DEMANDED_SUPPORT_POLICY.version]: D14_DEMANDED_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.deferredPolicyEvaluation
                  ? {
                      [D14_RANKED_READINESS_POLICY.version]: D14_RANKED_READINESS_POLICY,
                      [D14_RANKED_SUPPORT_POLICY.version]: D14_RANKED_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.dynamicTutors
                  ? {
                      [D14_DYNAMIC_TUTOR_READINESS_POLICY.version]:
                        D14_DYNAMIC_TUTOR_READINESS_POLICY,
                      [D14_DYNAMIC_TUTOR_SUPPORT_POLICY.version]: D14_DYNAMIC_TUTOR_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.boundedTutorGrammar
                  ? {
                      [D14_BOUNDED_TUTOR_READINESS_POLICY.version]:
                        D14_BOUNDED_TUTOR_READINESS_POLICY,
                      [D14_BOUNDED_TUTOR_SUPPORT_POLICY.version]: D14_BOUNDED_TUTOR_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.equipmentProtectionWindows
                  ? {
                      [D14_EQUIPMENT_PROTECTION_READINESS_POLICY.version]:
                        D14_EQUIPMENT_PROTECTION_READINESS_POLICY,
                      [D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY.version]:
                        D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY,
                      [PROTECTION_ATTACHMENT_PROJECTION_POLICY.version]:
                        PROTECTION_ATTACHMENT_PROJECTION_POLICY,
                    }
                  : {}),
                ...(options?.benefitOwnership
                  ? { [HAND_FILTERING_BENEFIT_POLICY.version]: HAND_FILTERING_BENEFIT_POLICY }
                  : {}),
                ...(options?.drawChoiceReferences
                  ? {
                      [ROLE_EFFECTIVENESS_V8_POLICY.version]: ROLE_EFFECTIVENESS_V8_POLICY,
                      [PER_CARD_DRAW_CHOICE_POLICY.version]: PER_CARD_DRAW_CHOICE_POLICY,
                      PerCardDrawChoiceContract: { schemaVersion: "DrawTriggerFactors@4" },
                    }
                  : {}),
                ...(options?.drawTriggerOpportunities
                  ? {
                      [ROLE_EFFECTIVENESS_V7_POLICY.version]: ROLE_EFFECTIVENESS_V7_POLICY,
                      DrawTriggerOpportunityContract: { schemaVersion: "DrawTriggerFactors@3" },
                    }
                  : {}),
                ...(options?.drawPaymentScopes
                  ? { DrawTriggerPaymentScopeContract: { schemaVersion: "DrawTriggerFactors@2" } }
                  : {}),
                ...(options?.tutorUseFacts
                  ? { TutorUseFactsContract: { schemaVersion: "TutorUseFacts@1" } }
                  : {}),
                ...(options?.drawTriggerFactors
                  ? { [ROLE_EFFECTIVENESS_V6_POLICY.version]: ROLE_EFFECTIVENESS_V6_POLICY }
                  : {}),
                ...(options?.drawScalingReferences
                  ? { [ROLE_EFFECTIVENESS_V5_POLICY.version]: ROLE_EFFECTIVENESS_V5_POLICY }
                  : {}),
                ...(options?.readinessConsumption
                  ? { [READINESS_VALUE_POLICY.version]: READINESS_VALUE_POLICY }
                  : {}),
                ...(options?.stackInteractions
                  ? { [ROLE_EFFECTIVENESS_V2_POLICY.version]: ROLE_EFFECTIVENESS_V2_POLICY }
                  : {}),
                ...(options?.topLibraryConsumption
                  ? {
                      [ROLE_RESOURCE_ACCESS_REFERENCE_V2_POLICY.version]:
                        ROLE_RESOURCE_ACCESS_REFERENCE_V2_POLICY,
                      [ROLE_AGGREGATION_V4_POLICY.version]: ROLE_AGGREGATION_V4_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V4_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V4_POLICY,
                      [ROLE_CONTEXT_SCORE_V5_POLICY.version]: ROLE_CONTEXT_SCORE_V5_POLICY,
                    }
                  : {}),
                ...(options?.resourceConsumption
                  ? {
                      [ROLE_AGGREGATION_V3_POLICY.version]: ROLE_AGGREGATION_V3_POLICY,
                      [ROLE_RESOURCE_ACCESS_REFERENCE_POLICY.version]:
                        ROLE_RESOURCE_ACCESS_REFERENCE_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V3_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V3_POLICY,
                      [ROLE_CONTEXT_SCORE_V4_POLICY.version]: ROLE_CONTEXT_SCORE_V4_POLICY,
                      ROLE_CONTEXT_SCORE_V5_POLICY,
                    }
                  : {}),
                ...(options?.filteringConsumption
                  ? {
                      [ROLE_FILTERING_CONSUMPTION_POLICY.version]:
                        ROLE_FILTERING_CONSUMPTION_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V2_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V2_POLICY,
                      [ROLE_CONTEXT_SCORE_V3_POLICY.version]: ROLE_CONTEXT_SCORE_V3_POLICY,
                    }
                  : {}),
                [ROLE_AGGREGATION_POLICY.version]: ROLE_AGGREGATION_POLICY,
                [ROLE_MANA_CONSUMPTION_POLICY.version]: ROLE_MANA_CONSUMPTION_POLICY,
                StructuralPerformanceEnvelope: DEFAULT_STRUCTURAL_INTERVAL_POLICY_V1,
              }),
            }
          : R41_POWER_V2_MANIFEST,
      inputSchema: r41InputSchema,
      outputSchema: powerChannel,
      reads: {
        alignedInput: alignedContract,
        finalLedger: "FinalLedgerV2@1",
        jointFeasibility: "JointFeasibilityReport@1",
        featureVector: "DeckFeatureVector@2",
      },
      writes: { powerEstimate: "PowerEstimateV2@1" },
      execute: (raw) => {
        const { alignedInput, finalLedger, jointFeasibility, featureVector } =
          r41InputSchema.parse(raw);
        return {
          powerEstimate: estimatePowerV2(featureVector, finalLedger, alignedInput.policies.power, {
            basic: alignedInput.basic,
            advanced: alignedInput.advanced,
            feasibility: jointFeasibility,
          }),
        };
      },
    }),
  );

  const r42InputSchema = z.strictObject({
    alignedInput: alignedSchema,
    finalLedger: finalLedgerV2Schema,
    jointFeasibility: jointFeasibilityReportSchema,
    featureVector: deckFeatureVectorV2Schema,
  });
  registry.register(
    defineDeterministicNode({
      manifest: options?.bracketEvidence
        ? {
            ...R42_BRACKET_V2_MANIFEST,
            version: "2.4.0",
            cacheDependencies: bindNodeCacheDependencies({
              [BRACKET_READINESS_EVIDENCE_POLICY.version]: BRACKET_READINESS_EVIDENCE_POLICY,
            }),
          }
        : R42_BRACKET_V2_MANIFEST,
      inputSchema: r42InputSchema,
      outputSchema: bracketChannel,
      reads: {
        alignedInput: alignedContract,
        finalLedger: "FinalLedgerV2@1",
        jointFeasibility: "JointFeasibilityReport@1",
        featureVector: "DeckFeatureVector@2",
      },
      writes: { bracketAssessment: "BracketAssessmentV2@1" },
      ...(options?.bracketEvidence
        ? {
            validateOutput: (raw: unknown, output: unknown) => {
              const input = r42InputSchema.parse(raw),
                expected = assessBracketV2(
                  input.alignedInput.basic,
                  input.finalLedger,
                  input.jointFeasibility,
                  input.alignedInput.policies.bracket,
                  input.alignedInput.policies.bracketSnapshot,
                  input.alignedInput.playerIntent,
                  input.featureVector,
                  true,
                );
              if (hash(bracketChannel.parse(output).bracketAssessment) !== hash(expected))
                throw new Error("R-42 output does not match current bracket readiness evidence");
            },
          }
        : {}),
      execute: (raw) => {
        const { alignedInput, finalLedger, jointFeasibility, featureVector } =
          r42InputSchema.parse(raw);
        return {
          bracketAssessment: assessBracketV2(
            alignedInput.basic,
            finalLedger,
            jointFeasibility,
            alignedInput.policies.bracket,
            alignedInput.policies.bracketSnapshot,
            alignedInput.playerIntent,
            featureVector,
            options?.bracketEvidence ?? false,
          ),
        };
      },
    }),
  );

  const r43InputSchema = z.strictObject({
    ...supportChannels,
    alignedInput: alignedSchema,
    finalLedger: finalLedgerV2Schema,
    jointFeasibility: jointFeasibilityReportSchema,
    featureVector: deckFeatureVectorV2Schema,
    powerEstimate: powerEstimateV2Schema,
  });
  registry.register(
    defineDeterministicNode({
      manifest:
        options?.roleAware || options?.numericRoleScores
          ? {
              ...(options?.numericRoleScores && !options?.roleAware
                ? {
                    ...R43_ROLE_AWARE_MANIFEST,
                    version: "2.41.0",
                    responsibility:
                      "Preserve role evaluation provenance and its provisional status while evaluating evidence completeness and feature-perturbation stability; never imply statistical calibration.",
                  }
                : options?.roleContext
                  ? R43_ROLE_CONTEXT_MANIFEST
                  : R43_ROLE_AWARE_MANIFEST),
              ...(options?.equipmentProtectionWindows
                ? { version: "2.40.0" }
                : options?.benefitOwnership
                  ? { version: "2.39.0" }
                  : options?.attachmentDrawWindows
                    ? { version: "2.38.0" }
                    : options?.scheduledDrawWindows
                      ? { version: "2.37.0" }
                      : options?.drawChoiceReferences
                        ? { version: "2.36.0" }
                        : options?.modalSelectionWindows
                          ? { version: "2.35.0" }
                          : options?.drawTriggerOpportunities
                            ? { version: "2.34.0" }
                            : options?.selectionAccessWindows
                              ? { version: "2.33.0" }
                              : options?.drawPaymentScopes
                                ? { version: "2.32.0" }
                                : options?.additionalTutorWindows
                                  ? { version: "2.31.0" }
                                  : options?.sampledChanceDemand
                                    ? { version: "2.30.0" }
                                    : options?.deferredPolicyEvaluation
                                      ? { version: "2.29.0" }
                                      : options?.dynamicTutors
                                        ? { version: "2.28.0" }
                                        : options?.boundedTutorGrammar
                                          ? { version: "2.27.0" }
                                          : options?.tutorUseFacts
                                            ? { version: "2.26.0" }
                                            : options?.drawTriggerFactors
                                              ? { version: "2.25.0" }
                                              : options?.drawScalingReferences
                                                ? { version: "2.24.0" }
                                                : options?.readinessConsumption
                                                  ? { version: "2.23.0" }
                                                  : options?.conditionalRoleReferences
                                                    ? { version: "2.22.0" }
                                                    : options?.lifecycleRoles
                                                      ? { version: "2.21.0" }
                                                      : options?.stackInteractions
                                                        ? { version: "2.20.0" }
                                                        : options?.componentWindows
                                                          ? { version: "2.19.0" }
                                                          : options?.physicalSupportWindows
                                                            ? { version: "2.18.0" }
                                                            : options?.physicalRecoveryWindows
                                                              ? { version: "2.17.0" }
                                                              : options?.startingFrameWindows
                                                                ? { version: "2.16.0" }
                                                                : options?.permanentTutorWindows
                                                                  ? { version: "2.15.0" }
                                                                  : options?.tutorGrammarV2
                                                                    ? { version: "2.14.0" }
                                                                    : options?.tutorWindows
                                                                      ? { version: "2.13.0" }
                                                                      : supportSelection
                                                                        ? { version: "2.12.0" }
                                                                        : options?.topLibraryConsumption
                                                                          ? { version: "2.11.0" }
                                                                          : options?.resourceConsumption
                                                                            ? { version: "2.10.0" }
                                                                            : options?.permissionWindows
                                                                              ? { version: "2.9.0" }
                                                                              : options?.filteringConsumption
                                                                                ? {
                                                                                    version:
                                                                                      "2.8.0",
                                                                                  }
                                                                                : options?.sampledWindows
                                                                                  ? {
                                                                                      version:
                                                                                        "2.7.0",
                                                                                    }
                                                                                  : options?.modeAllocation
                                                                                    ? {
                                                                                        version:
                                                                                          "2.6.0",
                                                                                      }
                                                                                    : {}),
              ...(supportSelection
                ? { inputSchema: R43_ROLE_CONTEXT_MANIFEST.inputSchema + " + " + supportContract }
                : {}),
              cacheDependencies: bindNodeCacheDependencies({
                ...(options?.attachmentDrawWindows
                  ? {
                      [D14_ATTACHMENT_DRAW_READINESS_POLICY.version]:
                        D14_ATTACHMENT_DRAW_READINESS_POLICY,
                      [D14_ATTACHMENT_DRAW_SUPPORT_POLICY.version]:
                        D14_ATTACHMENT_DRAW_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.scheduledDrawWindows
                  ? {
                      [D14_SCHEDULED_DRAW_READINESS_POLICY.version]:
                        D14_SCHEDULED_DRAW_READINESS_POLICY,
                      [D14_SCHEDULED_DRAW_SUPPORT_POLICY.version]:
                        D14_SCHEDULED_DRAW_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.modalSelectionWindows
                  ? {
                      [D14_MODAL_SELECTION_READINESS_POLICY.version]:
                        D14_MODAL_SELECTION_READINESS_POLICY,
                      [D14_MODAL_SELECTION_SUPPORT_POLICY.version]:
                        D14_MODAL_SELECTION_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.selectionAccessWindows
                  ? {
                      [D14_SELECTION_READINESS_POLICY.version]: D14_SELECTION_READINESS_POLICY,
                      [D14_SELECTION_SUPPORT_POLICY.version]: D14_SELECTION_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.additionalTutorWindows
                  ? {
                      [D14_ADDITIONAL_READINESS_POLICY.version]: D14_ADDITIONAL_READINESS_POLICY,
                      [D14_ADDITIONAL_SUPPORT_POLICY.version]: D14_ADDITIONAL_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.sampledChanceDemand
                  ? {
                      [D14_DEMANDED_READINESS_POLICY.version]: D14_DEMANDED_READINESS_POLICY,
                      [D14_DEMANDED_SUPPORT_POLICY.version]: D14_DEMANDED_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.deferredPolicyEvaluation
                  ? {
                      [D14_RANKED_READINESS_POLICY.version]: D14_RANKED_READINESS_POLICY,
                      [D14_RANKED_SUPPORT_POLICY.version]: D14_RANKED_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.dynamicTutors
                  ? {
                      [D14_DYNAMIC_TUTOR_READINESS_POLICY.version]:
                        D14_DYNAMIC_TUTOR_READINESS_POLICY,
                      [D14_DYNAMIC_TUTOR_SUPPORT_POLICY.version]: D14_DYNAMIC_TUTOR_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.boundedTutorGrammar
                  ? {
                      [D14_BOUNDED_TUTOR_READINESS_POLICY.version]:
                        D14_BOUNDED_TUTOR_READINESS_POLICY,
                      [D14_BOUNDED_TUTOR_SUPPORT_POLICY.version]: D14_BOUNDED_TUTOR_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.equipmentProtectionWindows
                  ? {
                      [D14_EQUIPMENT_PROTECTION_READINESS_POLICY.version]:
                        D14_EQUIPMENT_PROTECTION_READINESS_POLICY,
                      [D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY.version]:
                        D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY,
                      [PROTECTION_ATTACHMENT_PROJECTION_POLICY.version]:
                        PROTECTION_ATTACHMENT_PROJECTION_POLICY,
                    }
                  : {}),
                ...(options?.benefitOwnership
                  ? { [HAND_FILTERING_BENEFIT_POLICY.version]: HAND_FILTERING_BENEFIT_POLICY }
                  : {}),
                ...(options?.drawChoiceReferences
                  ? {
                      [ROLE_EFFECTIVENESS_V8_POLICY.version]: ROLE_EFFECTIVENESS_V8_POLICY,
                      [PER_CARD_DRAW_CHOICE_POLICY.version]: PER_CARD_DRAW_CHOICE_POLICY,
                      PerCardDrawChoiceContract: { schemaVersion: "DrawTriggerFactors@4" },
                    }
                  : {}),
                ...(options?.drawTriggerOpportunities
                  ? {
                      [ROLE_EFFECTIVENESS_V7_POLICY.version]: ROLE_EFFECTIVENESS_V7_POLICY,
                      DrawTriggerOpportunityContract: { schemaVersion: "DrawTriggerFactors@3" },
                    }
                  : {}),
                ...(options?.drawPaymentScopes
                  ? { DrawTriggerPaymentScopeContract: { schemaVersion: "DrawTriggerFactors@2" } }
                  : {}),
                ...(options?.tutorUseFacts
                  ? { TutorUseFactsContract: { schemaVersion: "TutorUseFacts@1" } }
                  : {}),
                ...(options?.drawTriggerFactors
                  ? { [ROLE_EFFECTIVENESS_V6_POLICY.version]: ROLE_EFFECTIVENESS_V6_POLICY }
                  : {}),
                ...(options?.drawScalingReferences
                  ? { [ROLE_EFFECTIVENESS_V5_POLICY.version]: ROLE_EFFECTIVENESS_V5_POLICY }
                  : {}),
                ...(options?.readinessConsumption
                  ? { [READINESS_VALUE_POLICY.version]: READINESS_VALUE_POLICY }
                  : {}),
                ...(options?.stackInteractions
                  ? { [ROLE_EFFECTIVENESS_V2_POLICY.version]: ROLE_EFFECTIVENESS_V2_POLICY }
                  : {}),
                ...supportCacheDependencies,
                ...(options?.topLibraryConsumption
                  ? {
                      [ROLE_RESOURCE_ACCESS_REFERENCE_V2_POLICY.version]:
                        ROLE_RESOURCE_ACCESS_REFERENCE_V2_POLICY,
                      [ROLE_AGGREGATION_V4_POLICY.version]: ROLE_AGGREGATION_V4_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V4_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V4_POLICY,
                      [ROLE_CONTEXT_SCORE_V5_POLICY.version]: ROLE_CONTEXT_SCORE_V5_POLICY,
                    }
                  : {}),
                ...(options?.resourceConsumption
                  ? {
                      [ROLE_AGGREGATION_V3_POLICY.version]: ROLE_AGGREGATION_V3_POLICY,
                      [ROLE_RESOURCE_ACCESS_REFERENCE_POLICY.version]:
                        ROLE_RESOURCE_ACCESS_REFERENCE_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V3_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V3_POLICY,
                      [ROLE_CONTEXT_SCORE_V4_POLICY.version]: ROLE_CONTEXT_SCORE_V4_POLICY,
                      ROLE_CONTEXT_SCORE_V5_POLICY,
                    }
                  : {}),
                ...(options?.filteringConsumption
                  ? {
                      [ROLE_FILTERING_CONSUMPTION_POLICY.version]:
                        ROLE_FILTERING_CONSUMPTION_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V2_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V2_POLICY,
                      [ROLE_CONTEXT_SCORE_V3_POLICY.version]: ROLE_CONTEXT_SCORE_V3_POLICY,
                    }
                  : {}),
                [ROLE_AGGREGATION_POLICY.version]: ROLE_AGGREGATION_POLICY,
                [ROLE_MANA_CONSUMPTION_POLICY.version]: ROLE_MANA_CONSUMPTION_POLICY,
                [CALCULATION_COVERAGE_POLICY_VERSION]: {
                  version: CALCULATION_COVERAGE_POLICY_VERSION,
                },
                ...(options?.roleContext
                  ? { [ROLE_CONTEXT_COVERAGE_POLICY.version]: ROLE_CONTEXT_COVERAGE_POLICY }
                  : {}),
                ...(options?.modeAllocation
                  ? { [ROLE_MODE_ALLOCATION_POLICY.version]: ROLE_MODE_ALLOCATION_POLICY }
                  : {}),
              }),
            }
          : R43_CONFIDENCE_V2_MANIFEST,
      inputSchema: r43InputSchema,
      outputSchema: confidenceChannel,
      reads: {
        ...(supportSelection ? { supportReadiness: supportContract } : {}),
        alignedInput: alignedContract,
        finalLedger: "FinalLedgerV2@1",
        jointFeasibility: "JointFeasibilityReport@1",
        featureVector: "DeckFeatureVector@2",
        powerEstimate: "PowerEstimateV2@1",
      },
      writes: { evidenceConfidence: "EvidenceConfidenceAssessmentV2@1" },
      execute: (raw) => {
        const {
          alignedInput,
          finalLedger,
          jointFeasibility,
          featureVector,
          powerEstimate,
          supportReadiness,
        } = r43InputSchema.parse(raw);
        if (supportSelection) {
          assertSupport(alignedInput, finalLedger, supportReadiness);
          if (hash(featureVector.supportReadiness) !== hash(supportReadiness))
            throw new Error("R-43 shared support feature and source disagree");
        }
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

  const handoffInputSchema = z.strictObject({
    ...supportChannels,
    ...sampleChannels,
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
      manifest:
        options?.roleAware || options?.numericRoleScores
          ? {
              ...M3_HANDOFF_V1_MANIFEST,
              ...(options?.numericRoleScores && !options?.roleAware ? { version: "1.40.0" } : {}),
              ...(options?.sampledWindows
                ? {
                    inputSchema:
                      M3_HANDOFF_V1_MANIFEST.inputSchema +
                      " + " +
                      sampleContract +
                      (supportSelection ? " + " + supportContract : ""),
                  }
                : {}),
              ...(options?.roleContext
                ? {
                    version: options?.equipmentProtectionWindows
                      ? "1.39.0"
                      : options?.benefitOwnership
                        ? "1.38.0"
                        : options?.attachmentDrawWindows
                          ? "1.37.0"
                          : options?.scheduledDrawWindows
                            ? "1.36.0"
                            : options?.drawChoiceReferences
                              ? "1.35.0"
                              : options?.modalSelectionWindows
                                ? "1.34.0"
                                : options?.drawTriggerOpportunities
                                  ? "1.33.0"
                                  : options?.selectionAccessWindows
                                    ? "1.32.0"
                                    : options?.drawPaymentScopes
                                      ? "1.31.0"
                                      : options?.additionalTutorWindows
                                        ? "1.30.0"
                                        : options?.sampledChanceDemand
                                          ? "1.29.0"
                                          : options?.deferredPolicyEvaluation
                                            ? "1.28.0"
                                            : options?.dynamicTutors
                                              ? "1.27.0"
                                              : options?.boundedTutorGrammar
                                                ? "1.26.0"
                                                : options?.tutorUseFacts
                                                  ? "1.25.0"
                                                  : options?.drawTriggerFactors
                                                    ? "1.24.0"
                                                    : options?.drawScalingReferences
                                                      ? "1.23.0"
                                                      : options?.bracketEvidence
                                                        ? "1.22.0"
                                                        : options?.readinessConsumption
                                                          ? "1.21.0"
                                                          : options?.conditionalRoleReferences
                                                            ? "1.20.0"
                                                            : options?.lifecycleRoles
                                                              ? "1.19.0"
                                                              : options?.stackInteractions
                                                                ? "1.18.0"
                                                                : options?.componentWindows
                                                                  ? "1.17.0"
                                                                  : options?.physicalSupportWindows
                                                                    ? "1.16.0"
                                                                    : options?.physicalRecoveryWindows
                                                                      ? "1.15.0"
                                                                      : options?.startingFrameWindows
                                                                        ? "1.14.0"
                                                                        : options?.permanentTutorWindows
                                                                          ? "1.13.0"
                                                                          : options?.tutorGrammarV2
                                                                            ? "1.12.0"
                                                                            : options?.tutorWindows
                                                                              ? "1.11.0"
                                                                              : supportSelection
                                                                                ? "1.10.0"
                                                                                : options?.topLibraryConsumption
                                                                                  ? "1.9.0"
                                                                                  : options?.resourceConsumption
                                                                                    ? "1.8.0"
                                                                                    : options?.permissionWindows
                                                                                      ? "1.7.0"
                                                                                      : options?.filteringConsumption
                                                                                        ? "1.6.0"
                                                                                        : options?.sampledWindows
                                                                                          ? "1.5.0"
                                                                                          : options?.modeAllocation
                                                                                            ? "1.4.0"
                                                                                            : options?.abilityScope
                                                                                              ? "1.3.0"
                                                                                              : "1.2.0",
                  }
                : {}),
              cacheDependencies: bindNodeCacheDependencies({
                ...(options?.attachmentDrawWindows
                  ? {
                      [D14_ATTACHMENT_DRAW_READINESS_POLICY.version]:
                        D14_ATTACHMENT_DRAW_READINESS_POLICY,
                      [D14_ATTACHMENT_DRAW_SUPPORT_POLICY.version]:
                        D14_ATTACHMENT_DRAW_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.scheduledDrawWindows
                  ? {
                      [D14_SCHEDULED_DRAW_READINESS_POLICY.version]:
                        D14_SCHEDULED_DRAW_READINESS_POLICY,
                      [D14_SCHEDULED_DRAW_SUPPORT_POLICY.version]:
                        D14_SCHEDULED_DRAW_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.modalSelectionWindows
                  ? {
                      [D14_MODAL_SELECTION_READINESS_POLICY.version]:
                        D14_MODAL_SELECTION_READINESS_POLICY,
                      [D14_MODAL_SELECTION_SUPPORT_POLICY.version]:
                        D14_MODAL_SELECTION_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.selectionAccessWindows
                  ? {
                      [D14_SELECTION_READINESS_POLICY.version]: D14_SELECTION_READINESS_POLICY,
                      [D14_SELECTION_SUPPORT_POLICY.version]: D14_SELECTION_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.additionalTutorWindows
                  ? {
                      [D14_ADDITIONAL_READINESS_POLICY.version]: D14_ADDITIONAL_READINESS_POLICY,
                      [D14_ADDITIONAL_SUPPORT_POLICY.version]: D14_ADDITIONAL_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.sampledChanceDemand
                  ? {
                      [D14_DEMANDED_READINESS_POLICY.version]: D14_DEMANDED_READINESS_POLICY,
                      [D14_DEMANDED_SUPPORT_POLICY.version]: D14_DEMANDED_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.deferredPolicyEvaluation
                  ? {
                      [D14_RANKED_READINESS_POLICY.version]: D14_RANKED_READINESS_POLICY,
                      [D14_RANKED_SUPPORT_POLICY.version]: D14_RANKED_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.dynamicTutors
                  ? {
                      [D14_DYNAMIC_TUTOR_READINESS_POLICY.version]:
                        D14_DYNAMIC_TUTOR_READINESS_POLICY,
                      [D14_DYNAMIC_TUTOR_SUPPORT_POLICY.version]: D14_DYNAMIC_TUTOR_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.boundedTutorGrammar
                  ? {
                      [D14_BOUNDED_TUTOR_READINESS_POLICY.version]:
                        D14_BOUNDED_TUTOR_READINESS_POLICY,
                      [D14_BOUNDED_TUTOR_SUPPORT_POLICY.version]: D14_BOUNDED_TUTOR_SUPPORT_POLICY,
                    }
                  : {}),
                ...(options?.equipmentProtectionWindows
                  ? {
                      [D14_EQUIPMENT_PROTECTION_READINESS_POLICY.version]:
                        D14_EQUIPMENT_PROTECTION_READINESS_POLICY,
                      [D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY.version]:
                        D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY,
                      [PROTECTION_ATTACHMENT_PROJECTION_POLICY.version]:
                        PROTECTION_ATTACHMENT_PROJECTION_POLICY,
                    }
                  : {}),
                ...(options?.benefitOwnership
                  ? { [HAND_FILTERING_BENEFIT_POLICY.version]: HAND_FILTERING_BENEFIT_POLICY }
                  : {}),
                ...(options?.drawChoiceReferences
                  ? {
                      [ROLE_EFFECTIVENESS_V8_POLICY.version]: ROLE_EFFECTIVENESS_V8_POLICY,
                      [PER_CARD_DRAW_CHOICE_POLICY.version]: PER_CARD_DRAW_CHOICE_POLICY,
                      PerCardDrawChoiceContract: { schemaVersion: "DrawTriggerFactors@4" },
                    }
                  : {}),
                ...(options?.drawTriggerOpportunities
                  ? {
                      [ROLE_EFFECTIVENESS_V7_POLICY.version]: ROLE_EFFECTIVENESS_V7_POLICY,
                      DrawTriggerOpportunityContract: { schemaVersion: "DrawTriggerFactors@3" },
                    }
                  : {}),
                ...(options?.drawPaymentScopes
                  ? { DrawTriggerPaymentScopeContract: { schemaVersion: "DrawTriggerFactors@2" } }
                  : {}),
                ...(options?.tutorUseFacts
                  ? { TutorUseFactsContract: { schemaVersion: "TutorUseFacts@1" } }
                  : {}),
                ...(options?.drawTriggerFactors
                  ? { [ROLE_EFFECTIVENESS_V6_POLICY.version]: ROLE_EFFECTIVENESS_V6_POLICY }
                  : {}),
                ...(options?.drawScalingReferences
                  ? { [ROLE_EFFECTIVENESS_V5_POLICY.version]: ROLE_EFFECTIVENESS_V5_POLICY }
                  : {}),
                ...(options?.readinessConsumption
                  ? { [READINESS_VALUE_POLICY.version]: READINESS_VALUE_POLICY }
                  : {}),
                ...(options?.stackInteractions
                  ? { [ROLE_EFFECTIVENESS_V2_POLICY.version]: ROLE_EFFECTIVENESS_V2_POLICY }
                  : {}),
                ...supportCacheDependencies,
                ...(options?.topLibraryConsumption
                  ? {
                      [ROLE_RESOURCE_ACCESS_REFERENCE_V2_POLICY.version]:
                        ROLE_RESOURCE_ACCESS_REFERENCE_V2_POLICY,
                      [ROLE_AGGREGATION_V4_POLICY.version]: ROLE_AGGREGATION_V4_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V4_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V4_POLICY,
                      [ROLE_CONTEXT_SCORE_V5_POLICY.version]: ROLE_CONTEXT_SCORE_V5_POLICY,
                    }
                  : {}),
                ...(options?.resourceConsumption
                  ? {
                      [ROLE_AGGREGATION_V3_POLICY.version]: ROLE_AGGREGATION_V3_POLICY,
                      [ROLE_RESOURCE_ACCESS_REFERENCE_POLICY.version]:
                        ROLE_RESOURCE_ACCESS_REFERENCE_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V3_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V3_POLICY,
                      [ROLE_CONTEXT_SCORE_V4_POLICY.version]: ROLE_CONTEXT_SCORE_V4_POLICY,
                      ROLE_CONTEXT_SCORE_V5_POLICY,
                    }
                  : {}),
                ...(options?.filteringConsumption
                  ? {
                      [ROLE_FILTERING_CONSUMPTION_POLICY.version]:
                        ROLE_FILTERING_CONSUMPTION_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_V2_POLICY.version]:
                        ROLE_NUMERIC_CONSUMPTION_V2_POLICY,
                      [ROLE_CONTEXT_SCORE_V3_POLICY.version]: ROLE_CONTEXT_SCORE_V3_POLICY,
                    }
                  : {}),
                [FINAL_ARCHETYPE_POLICY.version]: FINAL_ARCHETYPE_POLICY,
                ...(options?.roleContext
                  ? {
                      [REVIEWED_CONTEXT_POLICY.version]: REVIEWED_CONTEXT_POLICY,
                      [ROLE_CONTEXT_EVIDENCE_POLICY.version]: ROLE_CONTEXT_EVIDENCE_POLICY,
                      [ROLE_CONTEXT_SCORE_POLICY.version]: ROLE_CONTEXT_SCORE_POLICY,
                      [SLOT_ACCESS_POLICY.version]: SLOT_ACCESS_POLICY,
                      [TUTOR_ACCESS_POLICY.version]: TUTOR_ACCESS_POLICY,
                      [ACCESS_EVENT_POLICY.version]: ACCESS_EVENT_POLICY,
                      [WINDOW_STATE_POLICY.version]: WINDOW_STATE_POLICY,
                    }
                  : {}),
                ...(options?.abilityScope
                  ? {
                      [ROLE_ABILITY_SCOPE_POLICY.version]: ROLE_ABILITY_SCOPE_POLICY,
                      [ROLE_CONTEXT_EVIDENCE_V2_POLICY.version]: ROLE_CONTEXT_EVIDENCE_V2_POLICY,
                    }
                  : {}),
                ...(options?.modeAllocation
                  ? {
                      [ROLE_MODE_ALLOCATION_POLICY.version]: ROLE_MODE_ALLOCATION_POLICY,
                      [ROLE_NUMERIC_CONSUMPTION_POLICY.version]: ROLE_NUMERIC_CONSUMPTION_POLICY,
                      [ROLE_CONTEXT_SCORE_V2_POLICY.version]: ROLE_CONTEXT_SCORE_V2_POLICY,
                    }
                  : {}),
              }),
            }
          : M3_HANDOFF_V1_MANIFEST,
      inputSchema: handoffInputSchema,
      outputSchema: handoffChannel,
      reads: {
        alignedInput: alignedContract,
        reviewResult: "OnlineReviewResultV2@1",
        finalLedger: "FinalLedgerV2@1",
        jointFeasibility: "JointFeasibilityReport@1",
        featureVector: "DeckFeatureVector@2",
        powerEstimate: "PowerEstimateV2@1",
        bracketAssessment: "BracketAssessmentV2@1",
        evidenceConfidence: "EvidenceConfidenceAssessmentV2@1",
        ...(options?.sampledWindows ? { sampledReadiness: sampleContract } : {}),
        ...(supportSelection ? { supportReadiness: supportContract } : {}),
      },
      writes: { reviewHandoff: "ReviewEvaluationHandoff@1" },
      execute: (raw) => {
        const parsed = handoffInputSchema.parse(raw);
        if (options?.sampledWindows) {
          assertSample(parsed.alignedInput, parsed.finalLedger, parsed.sampledReadiness);
          if (hash(parsed.featureVector.sampledReadiness) !== hash(parsed.sampledReadiness))
            throw new Error("Sampled handoff feature and calculation disagree");
        }
        if (supportSelection) {
          assertSupport(parsed.alignedInput, parsed.finalLedger, parsed.supportReadiness);
          if (hash(parsed.featureVector.supportReadiness) !== hash(parsed.supportReadiness))
            throw new Error("Shared support handoff feature and calculation disagree");
        }
        const { supportReadiness: rawSupport, ...handoffBody } = parsed;
        return {
          reviewHandoff: buildReviewEvaluationHandoff({
            ...handoffBody,
            ...(supportSelection
              ? {
                  supportReadiness: conditionalSupportReadinessSchema.parse(rawSupport),
                  supportValidation: { ...options!.sampledWindows!, selection: supportSelection },
                }
              : {}),
            ...(options?.sampledWindows ? { sampledValidation: options.sampledWindows } : {}),
          }),
        };
      },
    }),
  );

  return registry;
}

async function runReviewWorkflow(
  params: {
    basic: BasicAnalysisHandoffV7;
    advanced: AdvancedAnalysisHandoffV4;
    reviewPackage?: OnlineReviewPackageV2 | null;
    reviewProvider?: Module3ReviewProviderOptions;
    policies?: Module3PolicyBundle;
    playerIntent?: PlayerIntentDeclaration | null;
    services?: Partial<WorkflowServices>;
    sampledWindows?: SampledWindowsOptions;
    supportWindows?: unknown;
    numericRoleEvaluation?: WorkflowNumericRoles;
    numericRoleScores?: boolean;
    workflowDefinitionOverride?: WorkflowDefinition;
  },
  roleAware: boolean,
  roleContext = false,
  abilityScope = false,
  modeAllocation = false,
  sampled = false,
  filtering = false,
  permissions = false,
  resources = false,
  topLibrary = false,
  support = false,
  tutors = false,
  extendedTutors = false,
  permanentTutors = false,
  startingFrames = false,
  physicalRecovery = false,
  physicalSupport = false,
  components = false,
  stack = false,
  lifecycle = false,
  conditional = false,
  numericReadiness = false,
  bracketEvidence = false,
  drawScaling = false,
  drawTriggers = false,
  tutorFacts = false,
  boundedTutors = false,
  dynamicTutors = false,
  deferredPolicyEvaluation = false,
  sampledChanceDemand = false,
  additionalTutorWindows = false,
  drawPaymentScopes = false,
  selectionAccessWindows = false,
  drawTriggerOpportunities = false,
  modalSelectionWindows = false,
  drawChoiceReferences = false,
  scheduledDrawWindows = false,
  attachmentDrawWindows = false,
  benefitOwnership = false,
  equipmentProtectionWindows = false,
  numericRoleScores = false,
): Promise<{
  handoff: ReviewEvaluationHandoff;
  executionOrder: string[];
}> {
  if (!params.reviewPackage && !params.reviewProvider) {
    throw new Error(
      "runReviewEvaluationWorkflowV2 requires either reviewPackage or reviewProvider.",
    );
  }
  const numericRoleScoresEnabled = numericRoleScores || params.numericRoleScores === true;
  if (sampled && !params.sampledWindows)
    throw new Error(
      "Sampled workflow requires explicit method, rule reference and reader selection",
    );
  if (support !== (params.supportWindows !== undefined))
    throw new Error("Shared support configuration requires its explicit workflow version");
  const registry = createReviewWorkflowV2Registry({
    ...(numericRoleScoresEnabled ? { numericRoleScores: true } : {}),
    ...(support ? { supportWindows: params.supportWindows } : {}),
    ...(tutors ? { tutorWindows: true } : {}),
    ...(extendedTutors ? { tutorGrammarV2: true } : {}),
    ...(permanentTutors ? { permanentTutorWindows: true } : {}),
    ...(startingFrames ? { startingFrameWindows: true } : {}),
    ...(physicalRecovery ? { physicalRecoveryWindows: true } : {}),
    ...(physicalSupport ? { physicalSupportWindows: true } : {}),
    ...(components ? { componentWindows: true } : {}),
    ...(stack ? { stackInteractions: true } : {}),
    ...(lifecycle ? { lifecycleRoles: true } : {}),
    ...(conditional ? { conditionalRoleReferences: true } : {}),
    ...(numericReadiness ? { readinessConsumption: true } : {}),
    ...(bracketEvidence ? { bracketEvidence: true } : {}),
    ...(drawScaling ? { drawScalingReferences: true } : {}),
    ...(drawTriggers ? { drawTriggerFactors: true } : {}),
    ...(tutorFacts ? { tutorUseFacts: true } : {}),
    ...(boundedTutors ? { boundedTutorGrammar: true } : {}),
    ...(dynamicTutors ? { dynamicTutors: true } : {}),
    ...(deferredPolicyEvaluation ? { deferredPolicyEvaluation: true } : {}),
    ...(sampledChanceDemand ? { sampledChanceDemand: true } : {}),
    ...(additionalTutorWindows ? { additionalTutorWindows: true } : {}),
    ...(drawPaymentScopes ? { drawPaymentScopes: true } : {}),
    ...(selectionAccessWindows ? { selectionAccessWindows: true } : {}),
    ...(drawTriggerOpportunities ? { drawTriggerOpportunities: true } : {}),
    ...(modalSelectionWindows ? { modalSelectionWindows: true } : {}),
    ...(drawChoiceReferences ? { drawChoiceReferences: true } : {}),
    ...(scheduledDrawWindows ? { scheduledDrawWindows: true } : {}),
    ...(attachmentDrawWindows ? { attachmentDrawWindows: true } : {}),
    ...(benefitOwnership ? { benefitOwnership: true } : {}),
    ...(equipmentProtectionWindows ? { equipmentProtectionWindows: true } : {}),
    roleAware,
    roleContext,
    abilityScope,
    modeAllocation,
    filteringConsumption: filtering,
    permissionWindows: permissions,
    resourceConsumption: resources,
    topLibraryConsumption: topLibrary,
    reviewProvider: params.reviewProvider,
    ...(sampled ? { sampledWindows: params.sampledWindows } : {}),
  });
  const compiled = compileWorkflow(
    params.workflowDefinitionOverride ??
      (numericRoleScoresEnabled
        ? REVIEW_WORKFLOW_V43
        : equipmentProtectionWindows
          ? REVIEW_WORKFLOW_V41
          : benefitOwnership
            ? REVIEW_WORKFLOW_V40
            : attachmentDrawWindows
              ? REVIEW_WORKFLOW_V39
              : scheduledDrawWindows
                ? REVIEW_WORKFLOW_V38
                : drawChoiceReferences
                  ? REVIEW_WORKFLOW_V37
                  : modalSelectionWindows
                    ? REVIEW_WORKFLOW_V36
                    : drawTriggerOpportunities
                      ? REVIEW_WORKFLOW_V35
                      : selectionAccessWindows
                        ? REVIEW_WORKFLOW_V34
                        : drawPaymentScopes
                          ? REVIEW_WORKFLOW_V33
                          : additionalTutorWindows
                            ? REVIEW_WORKFLOW_V32
                            : sampledChanceDemand
                              ? REVIEW_WORKFLOW_V31
                              : deferredPolicyEvaluation
                                ? REVIEW_WORKFLOW_V30
                                : dynamicTutors
                                  ? REVIEW_WORKFLOW_V29
                                  : boundedTutors
                                    ? REVIEW_WORKFLOW_V28
                                    : tutorFacts
                                      ? REVIEW_WORKFLOW_V27
                                      : drawTriggers
                                        ? REVIEW_WORKFLOW_V26
                                        : drawScaling
                                          ? REVIEW_WORKFLOW_V25
                                          : bracketEvidence
                                            ? REVIEW_WORKFLOW_V24
                                            : numericReadiness
                                              ? REVIEW_WORKFLOW_V23
                                              : conditional
                                                ? REVIEW_WORKFLOW_V22
                                                : lifecycle
                                                  ? REVIEW_WORKFLOW_V21
                                                  : stack
                                                    ? REVIEW_WORKFLOW_V20
                                                    : components
                                                      ? REVIEW_WORKFLOW_V19
                                                      : physicalSupport
                                                        ? REVIEW_WORKFLOW_V18
                                                        : physicalRecovery
                                                          ? REVIEW_WORKFLOW_V17
                                                          : startingFrames
                                                            ? REVIEW_WORKFLOW_V16
                                                            : permanentTutors
                                                              ? REVIEW_WORKFLOW_V15
                                                              : extendedTutors
                                                                ? REVIEW_WORKFLOW_V14
                                                                : tutors
                                                                  ? REVIEW_WORKFLOW_V13
                                                                  : support
                                                                    ? REVIEW_WORKFLOW_V12
                                                                    : topLibrary
                                                                      ? REVIEW_WORKFLOW_V11
                                                                      : resources
                                                                        ? REVIEW_WORKFLOW_V10
                                                                        : permissions
                                                                          ? REVIEW_WORKFLOW_V9
                                                                          : filtering
                                                                            ? REVIEW_WORKFLOW_V8
                                                                            : sampled
                                                                              ? REVIEW_WORKFLOW_V7
                                                                              : modeAllocation
                                                                                ? REVIEW_WORKFLOW_V6
                                                                                : abilityScope
                                                                                  ? REVIEW_WORKFLOW_V5
                                                                                  : roleContext
                                                                                    ? REVIEW_WORKFLOW_V4
                                                                                    : roleAware
                                                                                      ? REVIEW_WORKFLOW_V3
                                                                                      : REVIEW_WORKFLOW_V2),
    registry,
  );
  const policies = params.policies ?? createDefaultModule3PolicyBundle(roleAware);
  const services: WorkflowServices = {
    clock: params.services?.clock ?? new SystemClock(),
    checkpoints: params.services?.checkpoints ?? new InMemoryCheckpointStore(),
    runs: params.services?.runs ?? new InMemoryRunStore(),
    ...(params.reviewProvider ? { modelProvider: params.reviewProvider.provider } : {}),
    ...(params.services?.modelProvider ? { modelProvider: params.services.modelProvider } : {}),
    ...(params.services?.dependencyVersions
      ? { dependencyVersions: params.services.dependencyVersions }
      : {}),
  };
  const execution = await executeWorkflow(
    compiled,
    {
      ...(numericRoleScoresEnabled
        ? {
            numericRoleEvaluation:
              params.numericRoleEvaluation ?? buildWorkflowNumericRoleEvaluation(params.basic),
          }
        : {}),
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

export function runReviewEvaluationWorkflowV2(params: Parameters<typeof runReviewWorkflow>[0]) {
  return runReviewWorkflow(params, false);
}

export function runReviewEvaluationWorkflowV3(
  params: Omit<Parameters<typeof runReviewWorkflow>[0], "basic"> & {
    basic: import("../01-basic-analysis/basic-v2").BasicAnalysisHandoffV9;
  },
) {
  return runReviewWorkflow(params, true);
}

export function runReviewEvaluationWorkflowV4(
  params: Parameters<typeof runReviewEvaluationWorkflowV3>[0],
) {
  return runReviewWorkflow(params, true, true);
}

export function runReviewEvaluationWorkflowV5(
  params: Parameters<typeof runReviewEvaluationWorkflowV3>[0],
) {
  return runReviewWorkflow(params, true, true, true);
}

export function runReviewEvaluationWorkflowV6(
  params: Parameters<typeof runReviewEvaluationWorkflowV3>[0],
) {
  return runReviewWorkflow(params, true, true, true, true);
}

export function runReviewEvaluationWorkflowV7(
  params: Parameters<typeof runReviewEvaluationWorkflowV3>[0] & {
    sampledWindows: SampledWindowsOptions;
  },
) {
  return runReviewWorkflow(params, true, true, true, true, true);
}

export function runReviewEvaluationWorkflowV8(
  params: Parameters<typeof runReviewEvaluationWorkflowV7>[0],
) {
  return runReviewWorkflow(params, true, true, true, true, true, true);
}
export function runReviewEvaluationWorkflowV9(
  params: Parameters<typeof runReviewEvaluationWorkflowV7>[0],
) {
  return runReviewWorkflow(params, true, true, true, true, true, true, true);
}

export function runReviewEvaluationWorkflowV10(
  params: Parameters<typeof runReviewEvaluationWorkflowV7>[0],
) {
  return runReviewWorkflow(params, true, true, true, true, true, true, true, true);
}

export function runReviewEvaluationWorkflowV11(
  params: Parameters<typeof runReviewEvaluationWorkflowV7>[0],
) {
  return runReviewWorkflow(params, true, true, true, true, true, true, true, true, true);
}

export function runReviewEvaluationWorkflowV12(
  params: Parameters<typeof runReviewEvaluationWorkflowV11>[0] & { supportWindows: unknown },
) {
  return runReviewWorkflow(params, true, true, true, true, true, true, true, true, true, true);
}

export function runReviewEvaluationWorkflowV13(
  params: Parameters<typeof runReviewEvaluationWorkflowV12>[0],
) {
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV14(
  params: Parameters<typeof runReviewEvaluationWorkflowV13>[0],
) {
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

export function runReviewEvaluationWorkflowV15(
  params: Parameters<typeof runReviewEvaluationWorkflowV14>[0],
) {
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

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
export function runReviewEvaluationWorkflowV16(
  params: Parameters<typeof runReviewEvaluationWorkflowV15>[0],
) {
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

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
export function runReviewEvaluationWorkflowV17(
  params: Parameters<typeof runReviewEvaluationWorkflowV16>[0],
) {
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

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
export function runReviewEvaluationWorkflowV18(
  params: Parameters<typeof runReviewEvaluationWorkflowV17>[0],
) {
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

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
export function runReviewEvaluationWorkflowV19(
  params: Omit<Parameters<typeof runReviewEvaluationWorkflowV18>[0], "supportWindows"> & {
    supportWindows?: unknown;
  },
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
  );
}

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
export function runReviewEvaluationWorkflowV20(
  params: Parameters<typeof runReviewEvaluationWorkflowV19>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
  );
}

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
export function runReviewEvaluationWorkflowV21(
  params: Parameters<typeof runReviewEvaluationWorkflowV20>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
  );
}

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
export function runReviewEvaluationWorkflowV22(
  params: Parameters<typeof runReviewEvaluationWorkflowV21>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
  );
}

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
export function runReviewEvaluationWorkflowV23(
  params: Parameters<typeof runReviewEvaluationWorkflowV22>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
  );
}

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
export function runReviewEvaluationWorkflowV24(
  params: Parameters<typeof runReviewEvaluationWorkflowV23>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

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
export function runReviewEvaluationWorkflowV25(
  params: Parameters<typeof runReviewEvaluationWorkflowV24>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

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
export function runReviewEvaluationWorkflowV26(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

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
export function runReviewEvaluationWorkflowV27(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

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
export function runReviewEvaluationWorkflowV28(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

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
export function runReviewEvaluationWorkflowV29(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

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
export function runReviewEvaluationWorkflowV30(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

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
export function runReviewEvaluationWorkflowV31(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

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
export function runReviewEvaluationWorkflowV32(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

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
export function runReviewEvaluationWorkflowV33(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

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
export function runReviewEvaluationWorkflowV34(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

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
export function runReviewEvaluationWorkflowV35(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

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
export function runReviewEvaluationWorkflowV36(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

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
export function runReviewEvaluationWorkflowV37(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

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
export function runReviewEvaluationWorkflowV38(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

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
export function runReviewEvaluationWorkflowV39(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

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
export function runReviewEvaluationWorkflowV40(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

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
export function runReviewEvaluationWorkflowV41(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}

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
export function runReviewEvaluationWorkflowV43(
  params: Parameters<typeof runReviewEvaluationWorkflowV25>[0],
) {
  const support = params.supportWindows !== undefined;
  return runReviewWorkflow(
    params,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    support,
    true,
    true,
    true,
    true,
    support,
    support,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  );
}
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
export function runReviewEvaluationWorkflowV44(
  params: Parameters<typeof runReviewEvaluationWorkflowV2>[0],
) {
  return runReviewWorkflow(
    { ...params, numericRoleScores: true, workflowDefinitionOverride: REVIEW_WORKFLOW_V44 },
    false,
  );
}
export const CURRENT_REVIEW_WORKFLOW = REVIEW_WORKFLOW_V44;
export const runCurrentReviewEvaluationWorkflow = runReviewEvaluationWorkflowV44;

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

export function alignModule3InputsV45(
  params: {
    basic: BasicAnalysisHandoffV7;
    advanced: AdvancedAnalysisHandoffV6;
    policies: Module3PolicyBundle;
    reviewPackage: OnlineReviewPackageV2 | null;
    playerIntent: PlayerIntentDeclaration | null;
  },
  roleAware = false,
): z.infer<typeof module3AlignedInputV3Schema> {
  const basic = (roleAware ? basicAnalysisHandoffV9Schema : basicAnalysisHandoffV7Schema).parse(
    params.basic,
  );
  const advanced = advancedAnalysisHandoffV6Schema.parse(params.advanced);
  const policies = module3PolicyBundleSchema.parse(params.policies);
  const reviewPackage = params.reviewPackage
    ? onlineReviewPackageV2Schema.parse(params.reviewPackage)
    : null;
  const playerIntent = params.playerIntent
    ? playerIntentDeclarationSchema.parse(params.playerIntent)
    : null;

  if (!basic.validation.validForAnalysis) {
    const details = basic.validation.errors.map((e) => `${e.code}: ${e.message}`).join("; ");
    throw new Error(
      `M3-INPUT@${M3_INPUT_DISCOVERED_ENGINE_VERSION} rejected invalid deck construction handoff (${details || "validation.validForAnalysis=false"}).`,
    );
  }

  const snapshotOracles = new Set([
    ...basic.snapshot.commanders.map((c) => c.oracleId),
    ...basic.snapshot.mainboard.map((c) => c.oracleId),
  ]);
  assertExactSnapshotOracles(
    basic.cardFacts.map((f) => f.oracleId),
    snapshotOracles,
    "basic.cardFacts",
  );
  assertExactSnapshotOracles(
    basic.intrinsicCapabilities.cards.map((c) => c.oracleId),
    snapshotOracles,
    "basic.intrinsicCapabilities",
  );

  if (advanced.snapshotHash !== basic.snapshot.contentHash) {
    throw new Error(
      `M3-INPUT@${M3_INPUT_DISCOVERED_ENGINE_VERSION} snapshotHash mismatch: basic=${basic.snapshot.contentHash}, advanced=${advanced.snapshotHash}.`,
    );
  }
  const basicHandoffHash = hash(basic);
  if (advanced.basicHandoffHash !== basicHandoffHash) {
    throw new Error(`M3-INPUT@${M3_INPUT_DISCOVERED_ENGINE_VERSION} basicHandoffHash mismatch.`);
  }

  // Strictly verify S-25 discovery integrity against current M1/S-21/S-23 parents (rejects stale/mismatched S-25 results)
  verifyS25DiscoveryResultIntegrity(
    basic,
    advanced.mechanisms,
    advanced.knownCombos,
    advanced.discoveredEngines,
  );

  let cardScoresStatus: "validated" | "absent" = "absent";
  let cardScorePackageHash: string | null = null;
  if (basic.cardScores || advanced.cardScores || advanced.cardScoreLinks) {
    if (!basic.cardScores || !advanced.cardScores || !advanced.cardScoreLinks) {
      throw new Error(
        `M3-INPUT@${M3_INPUT_DISCOVERED_ENGINE_VERSION} cardScores symmetry failure between M1 and M2.`,
      );
    }
    validateBasicCardScores(basic.snapshot, basic.cardScores);
    validateBasicCardScores(basic.snapshot, advanced.cardScores);
    const basicScoreHash = hash(basic.cardScores);
    if (
      basicScoreHash !== hash(advanced.cardScores) ||
      advanced.cardScoreLinks.scorePackageHash !== basicScoreHash
    ) {
      throw new Error(`M3-INPUT@${M3_INPUT_DISCOVERED_ENGINE_VERSION} cardScores hash mismatch.`);
    }
    cardScoresStatus = "validated";
    cardScorePackageHash = basicScoreHash;
  }

  return module3AlignedInputV3Schema.parse({
    schemaVersion: "Module3AlignedInput@3",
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

export async function runReviewEvaluationWorkflowV45(params: {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffV6;
  batchedReviewSubmission?: A31BatchedReviewSubmission | null;
  reviewProvider?: Module3ReviewProviderOptions;
  batchBudget?: Partial<A31BatchBudget>;
  policies?: Module3PolicyBundle;
  playerIntent?: PlayerIntentDeclaration | null;
  numericRoleEvaluation?: WorkflowNumericRoles;
  services?: Partial<WorkflowServices>;
  roleAware?: boolean;
}): Promise<{
  handoff: ReviewEvaluationHandoff;
  executionOrder: string[];
}> {
  if (!params.batchedReviewSubmission && !params.reviewProvider) {
    throw new Error(
      "runReviewEvaluationWorkflowV45 requires either batchedReviewSubmission or reviewProvider.",
    );
  }
  const roleAware = params.roleAware ?? params.basic.schemaVersion === "BasicAnalysisHandoff@9";
  const registry = createReviewWorkflowV45Registry({
    roleAware,
    batchBudget: params.batchBudget,
    reviewProvider: params.reviewProvider,
  });
  const compiled = compileWorkflow(roleAware ? REVIEW_WORKFLOW_V46 : REVIEW_WORKFLOW_V45, registry);
  const policies = params.policies ?? createModule3PolicyBundle20261214(roleAware);
  const services: WorkflowServices = {
    clock: params.services?.clock ?? new SystemClock(),
    checkpoints: params.services?.checkpoints ?? new InMemoryCheckpointStore(),
    runs: params.services?.runs ?? new InMemoryRunStore(),
    ...(params.reviewProvider ? { modelProvider: params.reviewProvider.provider } : {}),
    ...(params.services?.modelProvider ? { modelProvider: params.services.modelProvider } : {}),
    ...(params.services?.dependencyVersions
      ? { dependencyVersions: params.services.dependencyVersions }
      : {}),
  };

  let resolvedNumericRoles: WorkflowNumericRoles | null = params.numericRoleEvaluation ?? null;
  if (!resolvedNumericRoles && roleAware) {
    resolvedNumericRoles = buildWorkflowNumericRoleEvaluation(params.basic);
  }

  const execution = await executeWorkflow(
    compiled,
    {
      basic: params.basic,
      advanced: params.advanced,
      policies,
      reviewPackage: null,
      batchedReviewSubmission: params.batchedReviewSubmission ?? null,
      playerIntent: params.playerIntent ?? null,
      numericRoleEvaluation: resolvedNumericRoles,
    },
    services,
  );

  return {
    handoff: reviewEvaluationHandoffSchema.parse(execution.values.reviewHandoff),
    executionOrder: Object.keys(execution.nodeResults),
  };
}

/** Unified Phase 1 (Basic@9 numeric roles) + Phase 2 (S-25 + A-31@3.6.0 batched + Dec 14, 2026 Bracket rules) entry point. */
export const CURRENT_PHASE2_REVIEW_WORKFLOW: WorkflowDefinition = REVIEW_WORKFLOW_V46;
export const runUnifiedPhase2ReviewWorkflow = runReviewEvaluationWorkflowV45;
