import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  InMemoryCheckpointStore,
  InMemoryRunStore,
  NodeRegistry,
  SystemClock,
  compileWorkflow,
  defineDeterministicNode,
  executeWorkflow,
  type WorkflowDefinition,
  type WorkflowServices,
} from "@/lib/workflow/engine";
import type { NodeManifest } from "@/lib/workflow/contracts";
import {
  basicAnalysisHandoffV7Schema,
  basicAnalysisHandoffV9Schema,
  type RoleAwareBasicHandoff as BasicAnalysisHandoffV7,
} from "../01-basic-analysis/basic-v2";
import {
  advancedAnalysisHandoffV4Schema,
  advancedAnalysisHandoffV6Schema,
  type AdvancedAnalysisHandoffV4,
  type AdvancedAnalysisHandoffV6,
} from "../02-advanced-analysis/workflow-v2";
import {
  reviewEvaluationHandoffSchema,
  type ReviewEvaluationHandoff,
} from "../03-review-and-evaluation/contracts";
import {
  FORBIDDEN_PUBLIC_SUMMARY_KEYS,
  assertPlayerSafeProjection,
} from "../03-review-and-evaluation/handoff";
import {
  assistantAnalysisPackSchema,
  module4AlignedInputSchema,
  module4AlignedInputV1Schema,
  module4AlignedInputV2Schema,
  module4HandoffSchema,
  playerAnalysisReportV2Schema,
  reportNarrativePackageSchema,
  reportPolicyV2Schema,
  type AssistantAnalysisPack,
  type Module4AlignedInput,
  type Module4Handoff,
  type PlayerAnalysisReportV2,
  type ReportNarrativePackage,
  type ReportPolicyV2,
} from "./contracts";
import { REPORT_POLICY_V2 } from "./policies";
import {
  P51_REPORT_V2_MANIFEST,
  P51_REPORT_V2_VERSION,
  composePlayerReportV2,
  renderReportMarkdownV2,
} from "./report-compose-v2";
import {
  P52_ASSISTANT_PACK_V1_MANIFEST,
  P52_ASSISTANT_PACK_V1_VERSION,
  buildAssistantAnalysisPackV2,
} from "./assistant-pack-v2";

export const M4_INPUT_V1_VERSION = "1.1.0";
export const M4_HANDOFF_V1_VERSION = "1.2.0";

export const M4_INPUT_V1_MANIFEST: NodeManifest = {
  nodeId: "M4-INPUT",
  version: M4_INPUT_V1_VERSION,
  kind: "deterministic",
  responsibility:
    "Verify cross-module hash alignment (Modules 1-3), reject incomplete/mismatched upstream states, enforce player-safe publicSummary gate, and build safe card index.",
  inputSchema:
    "BasicAnalysisHandoff@7 + AdvancedAnalysisHandoff@4 + ReviewEvaluationHandoff@1 + ReportPolicyV2@1",
  outputSchema: "Module4AlignedInput@1",
  dependencies: [],
  cachePolicy:
    "basic-handoff-hash + advanced-handoff-hash + review-handoff-hash + report-policy-version",
  timeoutMs: 5_000,
  failurePolicy: "abort-workflow",
  owner: "report",
};

export const M4_HANDOFF_V1_MANIFEST: NodeManifest = {
  nodeId: "M4-HANDOFF",
  version: M4_HANDOFF_V1_VERSION,
  kind: "deterministic",
  responsibility:
    "Cross-verify PlayerAnalysisReportV2@1, rendered Markdown, and AssistantAnalysisPack@1 alignment and enforce recursive zero-leak privacy gate before publishing Module4Handoff@1.",
  inputSchema: "Module4AlignedInput@1 + PlayerAnalysisReportV2@1 + AssistantAnalysisPack@1",
  outputSchema: "Module4Handoff@1",
  dependencies: ["M4-INPUT", "P-51", "P-52"],
  cachePolicy: "snapshot-hash + report-hash + assistant-pack-hash + node-version",
  timeoutMs: 5_000,
  failurePolicy: "abort-workflow",
  owner: "report",
};

export const REPORT_WORKFLOW_V2: WorkflowDefinition = {
  workflowId: "report-and-assistant-package",
  version: "2.1.0",
  inputChannels: {
    basic: "BasicAnalysisHandoff@7",
    advanced: "AdvancedAnalysisHandoff@4",
    reviewHandoff: "ReviewEvaluationHandoff@1",
    policy: "ReportPolicyV2@1",
    optionalNarrative: "ReportNarrativePackage@1|null",
  },
  nodes: [
    { nodeId: "M4-INPUT", version: M4_INPUT_V1_VERSION },
    { nodeId: "P-51", version: P51_REPORT_V2_VERSION },
    { nodeId: "P-52", version: P52_ASSISTANT_PACK_V1_VERSION },
    { nodeId: "M4-HANDOFF", version: M4_HANDOFF_V1_VERSION },
  ],
  edges: [
    { from: "M4-INPUT", to: "P-51" },
    { from: "M4-INPUT", to: "P-52" },
    { from: "P-51", to: "M4-HANDOFF" },
    { from: "P-52", to: "M4-HANDOFF" },
  ],
  parallelGroups: [
    {
      groupId: "report-and-pack-v2",
      nodeIds: ["P-51", "P-52"],
      joinSourceNodeIds: ["P-51", "P-52"],
      joinNodeId: "M4-HANDOFF",
    },
  ],
  entryNodeId: "M4-INPUT",
  terminalNodeId: "M4-HANDOFF",
  terminalNodeIds: ["M4-HANDOFF"],
  budgets: { maxNodeExecutions: 4, maxParallelism: 2, maxDurationMs: 30_000 },
};

const COLOR_ORDER = ["W", "U", "B", "R", "G"] as const;

export const FORBIDDEN_PLAYER_MARKDOWN_PATTERNS: ReadonlyArray<{ label: string; rx: RegExp }> = [
  {
    label: "unprojected intrinsic capability jargon",
    rx: /intrinsic\s+capability\s+expressions\s+were\s+not\s+projected/i,
  },
  {
    label: "raw internal schema identifier",
    rx: /\b(?:BasicAnalysisHandoff|AdvancedAnalysisHandoff|ReviewEvaluationHandoff|FinalLedgerV2|DeckFeatureVector|JointFeasibilityReport|SynergyBaseScorePolicy|ComboFeatureScorePolicy|ComboFeatureScoreCatalog|RuleAlignedIntrinsicProfile|BasicRolePolicy|ArchetypeClassification|ManaAnalysisV2|ContributionAttribution|S25EngineDiscoveryResult|DiscoveredEnginePackage|DiscoveredEngineAttribution|DiscoveredEngineFeasibility|A31BatchAuditSummary|A31BatchPlan|S25BindingRecord|HeuristicPowerPolicy|ManaHorizonPolicy|ManaGatedComboClockPolicy|RoleSignalCleanupPolicy)@\d+\b/,
  },
  { label: "retired Board-State Context heading", rx: /^###\s+Board-State\s+Context\b/m },
  {
    label: "raw internal route/diagnostic hash",
    rx: /\b(?:combo-route-v2|combo-candidate|diag|s25-engine|xbatch):[a-f0-9]{8,}\b/,
  },
];

export const REPORT_WORKFLOW_V3: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V2,
  version: "3.0.0",
  inputChannels: { ...REPORT_WORKFLOW_V2.inputChannels, basic: "BasicAnalysisHandoff@9" },
  nodes: REPORT_WORKFLOW_V2.nodes.map((node) => ({
    ...node,
    version: (
      { "M4-INPUT": "1.2.0", "P-51": "2.4.0", "P-52": "1.4.0", "M4-HANDOFF": "1.3.0" } as Record<
        string,
        string
      >
    )[node.nodeId],
  })),
};

export const REPORT_WORKFLOW_V4: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V3,
  version: "4.0.0",
  nodes: REPORT_WORKFLOW_V3.nodes.map((node) => ({
    ...node,
    version:
      ({ "M4-INPUT": "1.3.0", "P-52": "1.5.0", "M4-HANDOFF": "1.4.0" } as Record<string, string>)[
        node.nodeId
      ] ?? node.version,
  })),
};

const PLAIN_ENGLISH_JSON_ONLY_KEYS = new Set([
  "successes",
  "production",
  "permanents",
  "lifecycle",
]);

export function assertMarkdownPrivacySafe(markdown: string): void {
  assertPlayerSafeProjection(markdown);
  for (const forbiddenKey of FORBIDDEN_PUBLIC_SUMMARY_KEYS) {
    if (PLAIN_ENGLISH_JSON_ONLY_KEYS.has(forbiddenKey)) {
      const structuredLeakRx = new RegExp(
        `(?:"${forbiddenKey}"\\s*:|\`${forbiddenKey}\`|\\b${forbiddenKey}\\s*=)`,
      );
      if (structuredLeakRx.test(markdown)) {
        throw new Error(
          `Module 4 Markdown privacy violation: forbidden internal identifier "${forbiddenKey}" appeared in report text.`,
        );
      }
      continue;
    }
    if (markdown.includes(forbiddenKey)) {
      throw new Error(
        `Module 4 Markdown privacy violation: forbidden internal identifier "${forbiddenKey}" appeared in report text.`,
      );
    }
  }
  for (const { label, rx } of FORBIDDEN_PLAYER_MARKDOWN_PATTERNS) {
    if (rx.test(markdown)) {
      throw new Error(
        `Module 4 Markdown hygiene violation: forbidden ${label} appeared in player report text.`,
      );
    }
  }
}

export const REPORT_WORKFLOW_V5: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V4,
  version: "5.0.0",
  nodes: REPORT_WORKFLOW_V4.nodes.map((node) => ({
    ...node,
    version:
      ({ "M4-INPUT": "1.4.0", "P-52": "1.6.0", "M4-HANDOFF": "1.5.0" } as Record<string, string>)[
        node.nodeId
      ] ?? node.version,
  })),
};

export const REPORT_WORKFLOW_V6: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V5,
  version: "6.0.0",
  nodes: REPORT_WORKFLOW_V5.nodes.map((node) => ({
    ...node,
    version:
      ({ "M4-INPUT": "1.5.0", "P-52": "1.7.0", "M4-HANDOFF": "1.6.0" } as Record<string, string>)[
        node.nodeId
      ] ?? node.version,
  })),
};

export const REPORT_WORKFLOW_V7: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V6,
  version: "7.0.0",
  nodes: REPORT_WORKFLOW_V6.nodes.map((node) => ({
    ...node,
    version:
      ({ "M4-INPUT": "1.6.0", "P-52": "1.8.0", "M4-HANDOFF": "1.7.0" } as Record<string, string>)[
        node.nodeId
      ] ?? node.version,
  })),
};

export function alignModule4Inputs(
  params: {
    basic: BasicAnalysisHandoffV7;
    advanced: AdvancedAnalysisHandoffV4;
    reviewHandoff: ReviewEvaluationHandoff;
    policy: ReportPolicyV2;
  },
  supportConsumer:
    | boolean
    | "tutor"
    | "single-search"
    | "permanent-tutor"
    | "source-frame"
    | "physical-recovery"
    | "physical-response"
    | "components"
    | "stack-interactions"
    | "lifecycle-roles"
    | "conditional-roles"
    | "readiness-values"
    | "bracket-evidence"
    | "draw-scaling"
    | "draw-triggers"
    | "tutor-facts"
    | "bounded-tutors"
    | "dynamic-tutors"
    | "deferred-policy"
    | "sampled-chance"
    | "additional-tutors"
    | "draw-payments"
    | "selection-access"
    | "draw-opportunities"
    | "modal-selection"
    | "draw-choices"
    | "scheduled-draw"
    | "attachment-draw"
    | "benefit-ownership"
    | "equipment-protection"
    | "numeric-roles"
    | "numeric-roles-basic7" = false,
): Module4AlignedInput {
  const basic = (
    params.basic.schemaVersion === "BasicAnalysisHandoff@9"
      ? basicAnalysisHandoffV9Schema
      : basicAnalysisHandoffV7Schema
  ).parse(params.basic);
  const advanced = advancedAnalysisHandoffV4Schema.parse(params.advanced);
  const reviewHandoff = reviewEvaluationHandoffSchema.parse(params.reviewHandoff);
  const policy = reportPolicyV2Schema.parse(params.policy);
  if (
    Boolean(supportConsumer) !==
      [
        "12.0.0",
        "13.0.0",
        "14.0.0",
        "15.0.0",
        "16.0.0",
        "17.0.0",
        "18.0.0",
        "19.0.0",
        "20.0.0",
        "21.0.0",
        "22.0.0",
        "23.0.0",
        "24.0.0",
        "25.0.0",
        "26.0.0",
        "27.0.0",
        "28.0.0",
        "29.0.0",
        "30.0.0",
        "31.0.0",
        "32.0.0",
        "33.0.0",
        "34.0.0",
        "35.0.0",
        "36.0.0",
        "37.0.0",
        "38.0.0",
        "39.0.0",
        "40.0.0",
        "41.0.0",
        "43.0.0",
        "44.0.0",
      ].includes(reviewHandoff.publicSummary.versions.workflowVersion) ||
    Boolean(supportConsumer === "tutor") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "13.0.0") ||
    Boolean(supportConsumer === "single-search") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "14.0.0") ||
    Boolean(supportConsumer === "permanent-tutor") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "15.0.0") ||
    Boolean(supportConsumer === "source-frame") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "16.0.0") ||
    Boolean(supportConsumer === "physical-recovery") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "17.0.0") ||
    Boolean(supportConsumer === "physical-response") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "18.0.0") ||
    Boolean(supportConsumer === "components") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "19.0.0") ||
    Boolean(supportConsumer === "stack-interactions") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "20.0.0") ||
    Boolean(supportConsumer === "lifecycle-roles") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "21.0.0") ||
    Boolean(supportConsumer === "conditional-roles") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "22.0.0") ||
    Boolean(supportConsumer === "numeric-roles") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "43.0.0") ||
    Boolean(supportConsumer === "numeric-roles-basic7") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "44.0.0") ||
    Boolean(supportConsumer === "equipment-protection") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "41.0.0") ||
    Boolean(
      [
        "benefit-ownership",
        "equipment-protection",
        "numeric-roles",
        "numeric-roles-basic7",
      ].includes(String(supportConsumer)),
    ) !==
      ["40.0.0", "41.0.0", "43.0.0", "44.0.0"].includes(
        reviewHandoff.publicSummary.versions.workflowVersion,
      ) ||
    Boolean(supportConsumer === "attachment-draw") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "39.0.0") ||
    Boolean(supportConsumer === "scheduled-draw") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "38.0.0") ||
    Boolean(supportConsumer === "draw-choices") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "37.0.0") ||
    Boolean(supportConsumer === "modal-selection") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "36.0.0") ||
    Boolean(supportConsumer === "draw-opportunities") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "35.0.0") ||
    Boolean(supportConsumer === "selection-access") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "34.0.0") ||
    Boolean(supportConsumer === "draw-payments") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "33.0.0") ||
    Boolean(supportConsumer === "additional-tutors") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "32.0.0") ||
    Boolean(supportConsumer === "sampled-chance") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "31.0.0") ||
    Boolean(supportConsumer === "deferred-policy") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "30.0.0") ||
    Boolean(supportConsumer === "dynamic-tutors") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "29.0.0") ||
    Boolean(supportConsumer === "bounded-tutors") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "28.0.0") ||
    Boolean(supportConsumer === "tutor-facts") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "27.0.0") ||
    Boolean(supportConsumer === "draw-triggers") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "26.0.0") ||
    Boolean(supportConsumer === "draw-scaling") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "25.0.0") ||
    Boolean(supportConsumer === "bracket-evidence") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "24.0.0") ||
    Boolean(supportConsumer === "readiness-values") !==
      (reviewHandoff.publicSummary.versions.workflowVersion === "23.0.0")
  )
    throw new Error("Shared support report requires its explicit consumer workflow");
  if (
    supportConsumer &&
    ((![
      "components",
      "stack-interactions",
      "lifecycle-roles",
      "conditional-roles",
      "readiness-values",
      "bracket-evidence",
      "draw-scaling",
      "draw-triggers",
      "tutor-facts",
      "bounded-tutors",
      "dynamic-tutors",
      "deferred-policy",
      "sampled-chance",
      "additional-tutors",
      "draw-payments",
      "selection-access",
      "draw-opportunities",
      "modal-selection",
      "draw-choices",
      "scheduled-draw",
      "attachment-draw",
      "benefit-ownership",
      "equipment-protection",
      "numeric-roles",
      "numeric-roles-basic7",
    ].includes(String(supportConsumer)) &&
      !reviewHandoff.internal.featureVector.supportReadiness) ||
      reviewHandoff.internal.evidenceConfidence.playerSummary !==
        reviewHandoff.publicSummary.evidenceConfidence.playerSummary)
  )
    throw new Error("Shared support report confidence projection mismatch");

  if (!basic.validation.validForAnalysis) {
    const codes = basic.validation.errors.map((e) => e.code).join(", ") || "unknown";
    throw new Error(`M4-INPUT@1.1.0 rejected invalid deck construction handoff (${codes}).`);
  }

  const snapshotHash = basic.snapshot.contentHash;
  if (advanced.snapshotHash !== snapshotHash) {
    throw new Error(
      `M4-INPUT snapshotHash mismatch: basic=${snapshotHash}, advanced=${advanced.snapshotHash}.`,
    );
  }
  if (
    reviewHandoff.internal.snapshotHash !== snapshotHash ||
    reviewHandoff.publicSummary.snapshotHash !== snapshotHash
  ) {
    throw new Error(
      `M4-INPUT snapshotHash mismatch: basic=${snapshotHash}, review=${reviewHandoff.internal.snapshotHash}.`,
    );
  }

  const basicHandoffHash = hash(basic);
  if (
    advanced.basicHandoffHash !== basicHandoffHash ||
    reviewHandoff.internal.basicHandoffHash !== basicHandoffHash
  ) {
    throw new Error(
      `M4-INPUT basicHandoffHash mismatch: expected ${basicHandoffHash}, advanced=${advanced.basicHandoffHash}, review=${reviewHandoff.internal.basicHandoffHash}.`,
    );
  }

  const advancedHandoffHash = hash(advanced);
  if (reviewHandoff.internal.advancedHandoffHash !== advancedHandoffHash) {
    throw new Error(
      `M4-INPUT advancedHandoffHash mismatch: expected ${advancedHandoffHash}, review=${reviewHandoff.internal.advancedHandoffHash}.`,
    );
  }

  if (
    reviewHandoff.internal.powerEstimate.pointEstimate !==
      reviewHandoff.publicSummary.powerAssessment.pointEstimate ||
    reviewHandoff.internal.bracketAssessment.floorBracket !==
      reviewHandoff.publicSummary.bracketAssessment.floorBracket ||
    reviewHandoff.internal.bracketAssessment.recommendedBracket !==
      reviewHandoff.publicSummary.bracketAssessment.recommendedBracket ||
    reviewHandoff.internal.evidenceConfidence.score !==
      reviewHandoff.publicSummary.evidenceConfidence.score
  ) {
    throw new Error(
      "M4-INPUT@1.1.0 mismatch between reviewHandoff.internal and reviewHandoff.publicSummary assessments.",
    );
  }

  assertPlayerSafeProjection(reviewHandoff.publicSummary);

  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const safeCards = [...basic.snapshot.commanders, ...basic.snapshot.mainboard]
    .map((card) => {
      const fact = factByOracle.get(card.oracleId);
      const frontType = card.faceData[0]?.typeLine ?? card.typeLine;
      return {
        oracleId: card.oracleId,
        name: card.name,
        quantity: card.quantity,
        zone: card.zone,
        manaCost: card.faceData[0]?.manaCost ?? card.manaCost ?? null,
        manaValue: fact?.manaValue ?? card.manaValue,
        typeLine: card.typeLine,
        colorIdentity: COLOR_ORDER.filter((c) => card.colorIdentity.includes(c)),
        isLand: /\bLand\b/.test(frontType.split("—")[0]),
      };
    })
    .sort(
      (a, b) =>
        a.zone.localeCompare(b.zone) ||
        a.name.localeCompare(b.name) ||
        a.oracleId.localeCompare(b.oracleId),
    );

  return module4AlignedInputSchema.parse({
    schemaVersion:
      basic.schemaVersion === "BasicAnalysisHandoff@9" || supportConsumer === "numeric-roles-basic7"
        ? "Module4AlignedInput@2"
        : "Module4AlignedInput@1",
    snapshotId: basic.snapshot.snapshotId,
    snapshotHash,
    basicHandoffHash,
    advancedHandoffHash,
    reviewHandoffHash: hash(reviewHandoff),
    policy,
    safeCards,
    publicSummary: reviewHandoff.publicSummary,
  });
}

export function assembleModule4Handoff(
  params: {
    alignedInput: Module4AlignedInput;
    report: PlayerAnalysisReportV2;
    reportMarkdown: string;
    assistantPack: AssistantAnalysisPack;
  },
  supportConsumer:
    | boolean
    | "tutor"
    | "single-search"
    | "permanent-tutor"
    | "source-frame"
    | "physical-recovery"
    | "physical-response"
    | "components"
    | "stack-interactions"
    | "lifecycle-roles"
    | "conditional-roles"
    | "readiness-values"
    | "bracket-evidence"
    | "draw-scaling"
    | "draw-triggers"
    | "tutor-facts"
    | "bounded-tutors"
    | "dynamic-tutors"
    | "deferred-policy"
    | "sampled-chance"
    | "additional-tutors"
    | "draw-payments"
    | "selection-access"
    | "draw-opportunities"
    | "modal-selection"
    | "draw-choices"
    | "scheduled-draw"
    | "attachment-draw"
    | "benefit-ownership"
    | "equipment-protection"
    | "numeric-roles"
    | "numeric-roles-basic7" = false,
): Module4Handoff {
  const { alignedInput, report, reportMarkdown, assistantPack } = params;
  if (
    Boolean(supportConsumer) !==
      [
        "12.0.0",
        "13.0.0",
        "14.0.0",
        "15.0.0",
        "16.0.0",
        "17.0.0",
        "18.0.0",
        "19.0.0",
        "20.0.0",
        "21.0.0",
        "22.0.0",
        "23.0.0",
        "24.0.0",
        "25.0.0",
        "26.0.0",
        "27.0.0",
        "28.0.0",
        "29.0.0",
        "30.0.0",
        "31.0.0",
        "32.0.0",
        "33.0.0",
        "34.0.0",
        "35.0.0",
        "36.0.0",
        "37.0.0",
        "38.0.0",
        "39.0.0",
        "40.0.0",
        "41.0.0",
        "43.0.0",
        "44.0.0",
      ].includes(alignedInput.publicSummary.versions.workflowVersion) ||
    Boolean(supportConsumer === "tutor") !==
      (alignedInput.publicSummary.versions.workflowVersion === "13.0.0") ||
    Boolean(supportConsumer === "single-search") !==
      (alignedInput.publicSummary.versions.workflowVersion === "14.0.0") ||
    Boolean(supportConsumer === "permanent-tutor") !==
      (alignedInput.publicSummary.versions.workflowVersion === "15.0.0")
  )
    throw new Error("Shared support handoff requires its explicit consumer workflow");
  if (
    supportConsumer &&
    assistantPack.assessmentSummary.confidenceSummary !==
      report.assessments.confidence.playerSummary
  )
    throw new Error("Shared support report and assistant summary mismatch");
  if (
    supportConsumer &&
    (hash(assistantPack.versions) !== hash(alignedInput.publicSummary.versions) ||
      hash(report.evidenceIndex.versions) !== hash(alignedInput.publicSummary.versions))
  )
    throw new Error("Shared support report and assistant source versions mismatch");

  if (
    report.deckOverview.snapshotHash !== alignedInput.snapshotHash ||
    assistantPack.unlockGuard.snapshotHash !== alignedInput.snapshotHash
  ) {
    throw new Error("M4-HANDOFF snapshotHash mismatch across report and assistantPack.");
  }

  const reportComboIds = [...report.evidenceIndex.confirmedComboRouteIds].sort().join("|");
  const packComboIds = assistantPack.retainedMechanisms.confirmedCombos
    .map((c) => c.routeId)
    .sort()
    .join("|");
  if (
    report.assessments.power.pointEstimate !== assistantPack.assessmentSummary.powerPointEstimate ||
    report.assessments.bracket.recommendedBracket !==
      assistantPack.assessmentSummary.bracketRecommended ||
    report.assessments.bracket.floorBracket !== assistantPack.assessmentSummary.bracketFloor ||
    report.assessments.bracket.gameChangerCount !==
      assistantPack.assessmentSummary.gameChangerCount ||
    report.assessments.bracket.activeTwoCardComboCount !==
      assistantPack.assessmentSummary.activeTwoCardComboCount ||
    report.assessments.confidence.score !== assistantPack.assessmentSummary.confidenceScore ||
    reportComboIds !== packComboIds
  ) {
    throw new Error(
      "M4-HANDOFF cross-consistency failure between PlayerAnalysisReportV2@1 and AssistantAnalysisPack@1 assessments.",
    );
  }

  assertPlayerSafeProjection(JSON.parse(JSON.stringify(report)));
  assertPlayerSafeProjection(JSON.parse(JSON.stringify(assistantPack)));
  assertMarkdownPrivacySafe(reportMarkdown);

  return module4HandoffSchema.parse({
    schemaVersion: "Module4Handoff@1",
    nodeVersion:
      supportConsumer === "numeric-roles-basic7"
        ? "1.35.0"
        : supportConsumer === "numeric-roles"
          ? "1.34.0"
          : supportConsumer === "equipment-protection"
            ? "1.33.0"
            : supportConsumer === "benefit-ownership"
              ? "1.32.0"
              : supportConsumer === "attachment-draw"
                ? "1.31.0"
                : supportConsumer === "scheduled-draw"
                  ? "1.30.0"
                  : supportConsumer === "draw-choices"
                    ? "1.29.0"
                    : supportConsumer === "modal-selection"
                      ? "1.28.0"
                      : supportConsumer === "draw-opportunities"
                        ? "1.27.0"
                        : supportConsumer === "selection-access"
                          ? "1.26.0"
                          : supportConsumer === "draw-payments"
                            ? "1.25.0"
                            : supportConsumer === "additional-tutors"
                              ? "1.24.0"
                              : supportConsumer === "sampled-chance"
                                ? "1.23.0"
                                : supportConsumer === "deferred-policy"
                                  ? "1.22.0"
                                  : supportConsumer === "dynamic-tutors"
                                    ? "1.21.0"
                                    : supportConsumer === "bounded-tutors"
                                      ? "1.20.0"
                                      : supportConsumer === "tutor-facts"
                                        ? "1.19.0"
                                        : supportConsumer === "draw-triggers"
                                          ? "1.18.0"
                                          : supportConsumer === "draw-scaling"
                                            ? "1.17.0"
                                            : supportConsumer === "bracket-evidence"
                                              ? "1.16.0"
                                              : supportConsumer === "readiness-values"
                                                ? "1.15.0"
                                                : supportConsumer === "conditional-roles"
                                                  ? "1.14.0"
                                                  : supportConsumer === "lifecycle-roles"
                                                    ? "1.13.0"
                                                    : supportConsumer === "stack-interactions"
                                                      ? "1.12.0"
                                                      : supportConsumer === "components"
                                                        ? "1.11.0"
                                                        : supportConsumer === "physical-response"
                                                          ? "1.10.0"
                                                          : supportConsumer === "physical-recovery"
                                                            ? "1.9.0"
                                                            : supportConsumer === "source-frame"
                                                              ? "1.8.0"
                                                              : supportConsumer ===
                                                                  "permanent-tutor"
                                                                ? "1.7.0"
                                                                : supportConsumer ===
                                                                    "single-search"
                                                                  ? "1.6.0"
                                                                  : supportConsumer === "tutor"
                                                                    ? "1.5.0"
                                                                    : supportConsumer
                                                                      ? "1.4.0"
                                                                      : alignedInput.schemaVersion ===
                                                                          "Module4AlignedInput@2"
                                                                        ? "1.3.0"
                                                                        : M4_HANDOFF_V1_VERSION,
    visibility: "player-safe",
    snapshotId: alignedInput.snapshotId,
    snapshotHash: alignedInput.snapshotHash,
    reportHash: hash(report),
    assistantPackHash: hash(assistantPack),
    privacyVerifiedZeroLeaks: true,
    report,
    reportMarkdown,
    assistantPack,
  });
}

export function createReportWorkflowV2Registry(
  roleAware = false,
  supportConsumer:
    | boolean
    | "tutor"
    | "single-search"
    | "permanent-tutor"
    | "source-frame"
    | "physical-recovery"
    | "physical-response"
    | "components"
    | "stack-interactions"
    | "lifecycle-roles"
    | "conditional-roles"
    | "readiness-values"
    | "bracket-evidence"
    | "draw-scaling"
    | "draw-triggers"
    | "tutor-facts"
    | "bounded-tutors"
    | "dynamic-tutors"
    | "deferred-policy"
    | "sampled-chance"
    | "additional-tutors"
    | "draw-payments"
    | "selection-access"
    | "draw-opportunities"
    | "modal-selection"
    | "draw-choices"
    | "scheduled-draw"
    | "attachment-draw"
    | "benefit-ownership"
    | "equipment-protection"
    | "numeric-roles"
    | "numeric-roles-basic7" = false,
): NodeRegistry {
  if (supportConsumer && !roleAware)
    throw new Error("Shared support report requires its role-aware consumer workflow");
  const registry = new NodeRegistry();
  const basicSchema =
    roleAware && supportConsumer !== "numeric-roles-basic7"
      ? basicAnalysisHandoffV9Schema
      : basicAnalysisHandoffV7Schema;
  const basicContract =
    roleAware && supportConsumer !== "numeric-roles-basic7"
      ? "BasicAnalysisHandoff@9"
      : "BasicAnalysisHandoff@7";
  const alignedSchema = roleAware ? module4AlignedInputV2Schema : module4AlignedInputV1Schema;
  const alignedContract = roleAware ? "Module4AlignedInput@2" : "Module4AlignedInput@1";

  const m4InputSchema = z.strictObject({
    basic: basicSchema,
    advanced: advancedAnalysisHandoffV4Schema,
    reviewHandoff: reviewEvaluationHandoffSchema,
    policy: reportPolicyV2Schema,
  });
  const m4InputOutSchema = z.strictObject({ alignedInput: alignedSchema });

  registry.register(
    defineDeterministicNode({
      manifest: roleAware
        ? {
            ...M4_INPUT_V1_MANIFEST,
            version:
              supportConsumer === "numeric-roles-basic7"
                ? "1.34.0"
                : supportConsumer === "numeric-roles"
                  ? "1.33.0"
                  : supportConsumer === "equipment-protection"
                    ? "1.32.0"
                    : supportConsumer === "benefit-ownership"
                      ? "1.31.0"
                      : supportConsumer === "attachment-draw"
                        ? "1.30.0"
                        : supportConsumer === "scheduled-draw"
                          ? "1.29.0"
                          : supportConsumer === "draw-choices"
                            ? "1.28.0"
                            : supportConsumer === "modal-selection"
                              ? "1.27.0"
                              : supportConsumer === "draw-opportunities"
                                ? "1.26.0"
                                : supportConsumer === "selection-access"
                                  ? "1.25.0"
                                  : supportConsumer === "draw-payments"
                                    ? "1.24.0"
                                    : supportConsumer === "additional-tutors"
                                      ? "1.23.0"
                                      : supportConsumer === "sampled-chance"
                                        ? "1.22.0"
                                        : supportConsumer === "deferred-policy"
                                          ? "1.21.0"
                                          : supportConsumer === "dynamic-tutors"
                                            ? "1.20.0"
                                            : supportConsumer === "bounded-tutors"
                                              ? "1.19.0"
                                              : supportConsumer === "tutor-facts"
                                                ? "1.18.0"
                                                : supportConsumer === "draw-triggers"
                                                  ? "1.17.0"
                                                  : supportConsumer === "draw-scaling"
                                                    ? "1.16.0"
                                                    : supportConsumer === "bracket-evidence"
                                                      ? "1.15.0"
                                                      : supportConsumer === "readiness-values"
                                                        ? "1.14.0"
                                                        : supportConsumer === "conditional-roles"
                                                          ? "1.13.0"
                                                          : supportConsumer === "lifecycle-roles"
                                                            ? "1.12.0"
                                                            : supportConsumer ===
                                                                "stack-interactions"
                                                              ? "1.11.0"
                                                              : supportConsumer === "components"
                                                                ? "1.10.0"
                                                                : supportConsumer ===
                                                                    "physical-response"
                                                                  ? "1.9.0"
                                                                  : supportConsumer ===
                                                                      "physical-recovery"
                                                                    ? "1.8.0"
                                                                    : supportConsumer ===
                                                                        "source-frame"
                                                                      ? "1.7.0"
                                                                      : supportConsumer ===
                                                                          "permanent-tutor"
                                                                        ? "1.6.0"
                                                                        : supportConsumer ===
                                                                            "single-search"
                                                                          ? "1.5.0"
                                                                          : supportConsumer ===
                                                                              "tutor"
                                                                            ? "1.4.0"
                                                                            : supportConsumer
                                                                              ? "1.3.0"
                                                                              : "1.2.0",
            inputSchema:
              supportConsumer === "numeric-roles-basic7"
                ? "BasicAnalysisHandoff@7 + AdvancedAnalysisHandoff@4 + ReviewEvaluationHandoff@1"
                : "BasicAnalysisHandoff@9 + AdvancedAnalysisHandoff@4 + ReviewEvaluationHandoff@1",
            outputSchema: "Module4AlignedInput@2",
          }
        : M4_INPUT_V1_MANIFEST,
      inputSchema: m4InputSchema,
      outputSchema: m4InputOutSchema,
      reads: {
        basic: basicContract,
        advanced: "AdvancedAnalysisHandoff@4",
        reviewHandoff: "ReviewEvaluationHandoff@1",
        policy: "ReportPolicyV2@1",
      },
      writes: { alignedInput: alignedContract },
      execute: (raw) => {
        const parsed = m4InputSchema.parse(raw);
        return { alignedInput: alignModule4Inputs(parsed, supportConsumer) };
      },
    }),
  );

  const p51InputSchema = z.strictObject({
    alignedInput: alignedSchema,
    basic: basicSchema,
    advanced: advancedAnalysisHandoffV4Schema,
    reviewHandoff: reviewEvaluationHandoffSchema,
    optionalNarrative: reportNarrativePackageSchema.nullable(),
  });
  const p51OutSchema = z.strictObject({
    playerReport: playerAnalysisReportV2Schema,
    reportMarkdown: z.string().min(1),
  });

  registry.register(
    defineDeterministicNode({
      manifest: roleAware
        ? {
            ...P51_REPORT_V2_MANIFEST,
            version: [
              "readiness-values",
              "bracket-evidence",
              "draw-scaling",
              "draw-triggers",
              "tutor-facts",
              "bounded-tutors",
              "dynamic-tutors",
              "deferred-policy",
              "sampled-chance",
              "additional-tutors",
              "draw-payments",
              "selection-access",
              "draw-opportunities",
              "modal-selection",
              "draw-choices",
              "scheduled-draw",
              "attachment-draw",
              "benefit-ownership",
              "equipment-protection",
              "numeric-roles",
              "numeric-roles-basic7",
            ].includes(String(supportConsumer))
              ? "2.5.0"
              : "2.4.0",
            inputSchema: "Module4AlignedInput@2",
          }
        : P51_REPORT_V2_MANIFEST,
      inputSchema: p51InputSchema,
      outputSchema: p51OutSchema,
      reads: {
        alignedInput: alignedContract,
        basic: basicContract,
        advanced: "AdvancedAnalysisHandoff@4",
        reviewHandoff: "ReviewEvaluationHandoff@1",
        optionalNarrative: "ReportNarrativePackage@1|null",
      },
      writes: {
        playerReport: "PlayerAnalysisReportV2@1",
        reportMarkdown: "string",
      },
      execute: (raw) => {
        const { alignedInput, basic, advanced, reviewHandoff, optionalNarrative } =
          p51InputSchema.parse(raw);
        const playerReport = composePlayerReportV2({
          basic,
          advanced,
          reviewHandoff,
          policy: alignedInput.policy,
          optionalNarrative,
        });
        const reportMarkdown = renderReportMarkdownV2(playerReport);
        return { playerReport, reportMarkdown };
      },
    }),
  );

  const p52InputSchema = z.strictObject({
    alignedInput: alignedSchema,
    basic: basicSchema,
    advanced: advancedAnalysisHandoffV4Schema,
    reviewHandoff: reviewEvaluationHandoffSchema,
  });
  const p52OutSchema = z.strictObject({
    assistantPack: assistantAnalysisPackSchema,
  });

  registry.register(
    defineDeterministicNode({
      manifest: roleAware
        ? {
            ...P52_ASSISTANT_PACK_V1_MANIFEST,
            version:
              supportConsumer === "numeric-roles-basic7"
                ? "1.36.0"
                : supportConsumer === "numeric-roles"
                  ? "1.35.0"
                  : supportConsumer === "equipment-protection"
                    ? "1.34.0"
                    : supportConsumer === "benefit-ownership"
                      ? "1.33.0"
                      : supportConsumer === "attachment-draw"
                        ? "1.32.0"
                        : supportConsumer === "scheduled-draw"
                          ? "1.31.0"
                          : supportConsumer === "draw-choices"
                            ? "1.30.0"
                            : supportConsumer === "modal-selection"
                              ? "1.29.0"
                              : supportConsumer === "draw-opportunities"
                                ? "1.28.0"
                                : supportConsumer === "selection-access"
                                  ? "1.27.0"
                                  : supportConsumer === "draw-payments"
                                    ? "1.26.0"
                                    : supportConsumer === "additional-tutors"
                                      ? "1.25.0"
                                      : supportConsumer === "sampled-chance"
                                        ? "1.24.0"
                                        : supportConsumer === "deferred-policy"
                                          ? "1.23.0"
                                          : supportConsumer === "dynamic-tutors"
                                            ? "1.22.0"
                                            : supportConsumer === "bounded-tutors"
                                              ? "1.21.0"
                                              : supportConsumer === "tutor-facts"
                                                ? "1.20.0"
                                                : supportConsumer === "draw-triggers"
                                                  ? "1.19.0"
                                                  : supportConsumer === "draw-scaling"
                                                    ? "1.18.0"
                                                    : supportConsumer === "bracket-evidence"
                                                      ? "1.17.0"
                                                      : supportConsumer === "readiness-values"
                                                        ? "1.16.0"
                                                        : supportConsumer === "conditional-roles"
                                                          ? "1.15.0"
                                                          : supportConsumer === "lifecycle-roles"
                                                            ? "1.14.0"
                                                            : supportConsumer ===
                                                                "stack-interactions"
                                                              ? "1.13.0"
                                                              : supportConsumer === "components"
                                                                ? "1.12.0"
                                                                : supportConsumer ===
                                                                    "physical-response"
                                                                  ? "1.11.0"
                                                                  : supportConsumer ===
                                                                      "physical-recovery"
                                                                    ? "1.10.0"
                                                                    : supportConsumer ===
                                                                        "source-frame"
                                                                      ? "1.9.0"
                                                                      : supportConsumer ===
                                                                          "permanent-tutor"
                                                                        ? "1.8.0"
                                                                        : supportConsumer ===
                                                                            "single-search"
                                                                          ? "1.7.0"
                                                                          : supportConsumer ===
                                                                              "tutor"
                                                                            ? "1.6.0"
                                                                            : supportConsumer
                                                                              ? "1.5.0"
                                                                              : "1.4.0",
            inputSchema: "Module4AlignedInput@2",
          }
        : P52_ASSISTANT_PACK_V1_MANIFEST,
      inputSchema: p52InputSchema,
      outputSchema: p52OutSchema,
      reads: {
        alignedInput: alignedContract,
        basic: basicContract,
        advanced: "AdvancedAnalysisHandoff@4",
        reviewHandoff: "ReviewEvaluationHandoff@1",
      },
      writes: {
        assistantPack: "AssistantAnalysisPack@1",
      },
      execute: (raw) => {
        const { alignedInput, basic, advanced, reviewHandoff } = p52InputSchema.parse(raw);
        return {
          assistantPack: buildAssistantAnalysisPackV2({
            ...(supportConsumer ? { supportConsumer } : {}),
            basic,
            advanced,
            reviewHandoff,
            policy: alignedInput.policy,
          }),
        };
      },
    }),
  );

  const handoffInputSchema = z.strictObject({
    alignedInput: alignedSchema,
    playerReport: playerAnalysisReportV2Schema,
    reportMarkdown: z.string().min(1),
    assistantPack: assistantAnalysisPackSchema,
  });
  const handoffOutSchema = z.strictObject({
    module4Handoff: module4HandoffSchema,
  });

  registry.register(
    defineDeterministicNode({
      manifest: roleAware
        ? {
            ...M4_HANDOFF_V1_MANIFEST,
            version:
              supportConsumer === "numeric-roles-basic7"
                ? "1.35.0"
                : supportConsumer === "numeric-roles"
                  ? "1.34.0"
                  : supportConsumer === "equipment-protection"
                    ? "1.33.0"
                    : supportConsumer === "benefit-ownership"
                      ? "1.32.0"
                      : supportConsumer === "attachment-draw"
                        ? "1.31.0"
                        : supportConsumer === "scheduled-draw"
                          ? "1.30.0"
                          : supportConsumer === "draw-choices"
                            ? "1.29.0"
                            : supportConsumer === "modal-selection"
                              ? "1.28.0"
                              : supportConsumer === "draw-opportunities"
                                ? "1.27.0"
                                : supportConsumer === "selection-access"
                                  ? "1.26.0"
                                  : supportConsumer === "draw-payments"
                                    ? "1.25.0"
                                    : supportConsumer === "additional-tutors"
                                      ? "1.24.0"
                                      : supportConsumer === "sampled-chance"
                                        ? "1.23.0"
                                        : supportConsumer === "deferred-policy"
                                          ? "1.22.0"
                                          : supportConsumer === "dynamic-tutors"
                                            ? "1.21.0"
                                            : supportConsumer === "bounded-tutors"
                                              ? "1.20.0"
                                              : supportConsumer === "tutor-facts"
                                                ? "1.19.0"
                                                : supportConsumer === "draw-triggers"
                                                  ? "1.18.0"
                                                  : supportConsumer === "draw-scaling"
                                                    ? "1.17.0"
                                                    : supportConsumer === "bracket-evidence"
                                                      ? "1.16.0"
                                                      : supportConsumer === "readiness-values"
                                                        ? "1.15.0"
                                                        : supportConsumer === "conditional-roles"
                                                          ? "1.14.0"
                                                          : supportConsumer === "lifecycle-roles"
                                                            ? "1.13.0"
                                                            : supportConsumer ===
                                                                "stack-interactions"
                                                              ? "1.12.0"
                                                              : supportConsumer === "components"
                                                                ? "1.11.0"
                                                                : supportConsumer ===
                                                                    "physical-response"
                                                                  ? "1.10.0"
                                                                  : supportConsumer ===
                                                                      "physical-recovery"
                                                                    ? "1.9.0"
                                                                    : supportConsumer ===
                                                                        "source-frame"
                                                                      ? "1.8.0"
                                                                      : supportConsumer ===
                                                                          "permanent-tutor"
                                                                        ? "1.7.0"
                                                                        : supportConsumer ===
                                                                            "single-search"
                                                                          ? "1.6.0"
                                                                          : supportConsumer ===
                                                                              "tutor"
                                                                            ? "1.5.0"
                                                                            : supportConsumer
                                                                              ? "1.4.0"
                                                                              : "1.3.0",
          }
        : M4_HANDOFF_V1_MANIFEST,
      inputSchema: handoffInputSchema,
      outputSchema: handoffOutSchema,
      reads: {
        alignedInput: alignedContract,
        playerReport: "PlayerAnalysisReportV2@1",
        reportMarkdown: "string",
        assistantPack: "AssistantAnalysisPack@1",
      },
      writes: {
        module4Handoff: "Module4Handoff@1",
      },
      execute: (raw) => {
        const { alignedInput, playerReport, reportMarkdown, assistantPack } =
          handoffInputSchema.parse(raw);
        return {
          module4Handoff: assembleModule4Handoff(
            {
              alignedInput,
              report: playerReport,
              reportMarkdown,
              assistantPack,
            },
            supportConsumer,
          ),
        };
      },
    }),
  );

  return registry;
}

async function runReportWorkflow(
  params: {
    basic: BasicAnalysisHandoffV7;
    advanced: AdvancedAnalysisHandoffV4;
    reviewHandoff: ReviewEvaluationHandoff;
    policy?: ReportPolicyV2;
    optionalNarrative?: ReportNarrativePackage | null;
    services?: Partial<WorkflowServices>;
  },
  roleAware: boolean,
  supportConsumer:
    | boolean
    | "tutor"
    | "single-search"
    | "permanent-tutor"
    | "source-frame"
    | "physical-recovery"
    | "physical-response"
    | "components"
    | "stack-interactions"
    | "lifecycle-roles"
    | "conditional-roles"
    | "readiness-values"
    | "bracket-evidence"
    | "draw-scaling"
    | "draw-triggers"
    | "tutor-facts"
    | "bounded-tutors"
    | "dynamic-tutors"
    | "deferred-policy"
    | "sampled-chance"
    | "additional-tutors"
    | "draw-payments"
    | "selection-access"
    | "draw-opportunities"
    | "modal-selection"
    | "draw-choices"
    | "scheduled-draw"
    | "attachment-draw"
    | "benefit-ownership"
    | "equipment-protection"
    | "numeric-roles"
    | "numeric-roles-basic7" = false,
): Promise<{
  handoff: Module4Handoff;
  executionOrder: string[];
}> {
  const registry = createReportWorkflowV2Registry(roleAware, supportConsumer);
  const compiled = compileWorkflow(
    supportConsumer === "numeric-roles-basic7"
      ? REPORT_WORKFLOW_V35
      : supportConsumer === "numeric-roles"
        ? REPORT_WORKFLOW_V34
        : supportConsumer === "equipment-protection"
          ? REPORT_WORKFLOW_V33
          : supportConsumer === "benefit-ownership"
            ? REPORT_WORKFLOW_V32
            : supportConsumer === "attachment-draw"
              ? REPORT_WORKFLOW_V31
              : supportConsumer === "scheduled-draw"
                ? REPORT_WORKFLOW_V30
                : supportConsumer === "draw-choices"
                  ? REPORT_WORKFLOW_V29
                  : supportConsumer === "modal-selection"
                    ? REPORT_WORKFLOW_V28
                    : supportConsumer === "draw-opportunities"
                      ? REPORT_WORKFLOW_V27
                      : supportConsumer === "selection-access"
                        ? REPORT_WORKFLOW_V26
                        : supportConsumer === "draw-payments"
                          ? REPORT_WORKFLOW_V25
                          : supportConsumer === "additional-tutors"
                            ? REPORT_WORKFLOW_V24
                            : supportConsumer === "sampled-chance"
                              ? REPORT_WORKFLOW_V23
                              : supportConsumer === "deferred-policy"
                                ? REPORT_WORKFLOW_V22
                                : supportConsumer === "dynamic-tutors"
                                  ? REPORT_WORKFLOW_V21
                                  : supportConsumer === "bounded-tutors"
                                    ? REPORT_WORKFLOW_V20
                                    : supportConsumer === "tutor-facts"
                                      ? REPORT_WORKFLOW_V19
                                      : supportConsumer === "draw-triggers"
                                        ? REPORT_WORKFLOW_V18
                                        : supportConsumer === "draw-scaling"
                                          ? REPORT_WORKFLOW_V17
                                          : supportConsumer === "bracket-evidence"
                                            ? REPORT_WORKFLOW_V16
                                            : supportConsumer === "readiness-values"
                                              ? REPORT_WORKFLOW_V15
                                              : supportConsumer === "conditional-roles"
                                                ? REPORT_WORKFLOW_V14
                                                : supportConsumer === "lifecycle-roles"
                                                  ? REPORT_WORKFLOW_V13
                                                  : supportConsumer === "stack-interactions"
                                                    ? REPORT_WORKFLOW_V12
                                                    : supportConsumer === "components"
                                                      ? REPORT_WORKFLOW_V11
                                                      : supportConsumer === "physical-response"
                                                        ? REPORT_WORKFLOW_V10
                                                        : supportConsumer === "physical-recovery"
                                                          ? REPORT_WORKFLOW_V9
                                                          : supportConsumer === "source-frame"
                                                            ? REPORT_WORKFLOW_V8
                                                            : supportConsumer === "permanent-tutor"
                                                              ? REPORT_WORKFLOW_V7
                                                              : supportConsumer === "single-search"
                                                                ? REPORT_WORKFLOW_V6
                                                                : supportConsumer === "tutor"
                                                                  ? REPORT_WORKFLOW_V5
                                                                  : supportConsumer
                                                                    ? REPORT_WORKFLOW_V4
                                                                    : roleAware
                                                                      ? REPORT_WORKFLOW_V3
                                                                      : REPORT_WORKFLOW_V2,
    registry,
  );
  const policy = params.policy ?? REPORT_POLICY_V2;
  const services: WorkflowServices = {
    clock: params.services?.clock ?? new SystemClock(),
    checkpoints: params.services?.checkpoints ?? new InMemoryCheckpointStore(),
    runs: params.services?.runs ?? new InMemoryRunStore(),
    ...(params.services?.dependencyVersions
      ? { dependencyVersions: params.services.dependencyVersions }
      : {}),
  };

  const execution = await executeWorkflow(
    compiled,
    {
      basic: params.basic,
      advanced: params.advanced,
      reviewHandoff: params.reviewHandoff,
      policy,
      optionalNarrative: params.optionalNarrative ?? null,
    },
    services,
  );

  return {
    handoff: module4HandoffSchema.parse(execution.values.module4Handoff),
    executionOrder: Object.keys(execution.nodeResults),
  };
}

export function runReportAndAssistantPackageWorkflowV2(
  params: Parameters<typeof runReportWorkflow>[0],
) {
  return runReportWorkflow(params, false);
}
export function runReportAndAssistantPackageWorkflowV3(
  params: Omit<Parameters<typeof runReportWorkflow>[0], "basic"> & {
    basic: import("../01-basic-analysis/basic-v2").BasicAnalysisHandoffV9;
  },
) {
  return runReportWorkflow(params, true);
}

export function runReportAndAssistantPackageWorkflowV4(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV3>[0],
) {
  return runReportWorkflow(params, true, true);
}

export function runReportAndAssistantPackageWorkflowV5(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV3>[0],
) {
  return runReportWorkflow(params, true, "tutor");
}

export function runReportAndAssistantPackageWorkflowV6(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV3>[0],
) {
  return runReportWorkflow(params, true, "single-search");
}

export function runReportAndAssistantPackageWorkflowV7(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV3>[0],
) {
  return runReportWorkflow(params, true, "permanent-tutor");
}

export const REPORT_WORKFLOW_V8: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V7,
  version: "8.0.0",
  nodes: REPORT_WORKFLOW_V7.nodes.map((node) => ({
    ...node,
    version:
      ({ "M4-INPUT": "1.7.0", "P-52": "1.9.0", "M4-HANDOFF": "1.8.0" } as Record<string, string>)[
        node.nodeId
      ] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV8(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV3>[0],
) {
  return runReportWorkflow(params, true, "source-frame");
}

export const REPORT_WORKFLOW_V9: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V8,
  version: "9.0.0",
  nodes: REPORT_WORKFLOW_V8.nodes.map((node) => ({
    ...node,
    version:
      ({ "M4-INPUT": "1.8.0", "P-52": "1.10.0", "M4-HANDOFF": "1.9.0" } as Record<string, string>)[
        node.nodeId
      ] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV9(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV3>[0],
) {
  return runReportWorkflow(params, true, "physical-recovery");
}

export const REPORT_WORKFLOW_V10: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V9,
  version: "10.0.0",
  nodes: REPORT_WORKFLOW_V9.nodes.map((node) => ({
    ...node,
    version:
      ({ "M4-INPUT": "1.9.0", "P-52": "1.11.0", "M4-HANDOFF": "1.10.0" } as Record<string, string>)[
        node.nodeId
      ] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV10(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV3>[0],
) {
  return runReportWorkflow(params, true, "physical-response");
}

export const REPORT_WORKFLOW_V11: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V10,
  version: "11.0.0",
  nodes: REPORT_WORKFLOW_V10.nodes.map((node) => ({
    ...node,
    version:
      (
        { "M4-INPUT": "1.10.0", "P-52": "1.12.0", "M4-HANDOFF": "1.11.0" } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV11(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV3>[0],
) {
  return runReportWorkflow(params, true, "components");
}

export const REPORT_WORKFLOW_V12: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V11,
  version: "12.0.0",
  nodes: REPORT_WORKFLOW_V11.nodes.map((node) => ({
    ...node,
    version:
      (
        { "M4-INPUT": "1.11.0", "P-52": "1.13.0", "M4-HANDOFF": "1.12.0" } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV12(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV3>[0],
) {
  return runReportWorkflow(params, true, "stack-interactions");
}

export const REPORT_WORKFLOW_V13: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V12,
  version: "13.0.0",
  nodes: REPORT_WORKFLOW_V12.nodes.map((node) => ({
    ...node,
    version:
      (
        { "M4-INPUT": "1.12.0", "P-52": "1.14.0", "M4-HANDOFF": "1.13.0" } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV13(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV3>[0],
) {
  return runReportWorkflow(params, true, "lifecycle-roles");
}

export const REPORT_WORKFLOW_V14: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V13,
  version: "14.0.0",
  nodes: REPORT_WORKFLOW_V13.nodes.map((node) => ({
    ...node,
    version:
      (
        { "M4-INPUT": "1.13.0", "P-52": "1.15.0", "M4-HANDOFF": "1.14.0" } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV14(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV3>[0],
) {
  return runReportWorkflow(params, true, "conditional-roles");
}

export const REPORT_WORKFLOW_V15: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V14,
  version: "15.0.0",
  nodes: REPORT_WORKFLOW_V14.nodes.map((node) => ({
    ...node,
    version:
      (
        {
          "M4-INPUT": "1.14.0",
          "P-51": "2.5.0",
          "P-52": "1.16.0",
          "M4-HANDOFF": "1.15.0",
        } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV15(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV3>[0],
) {
  return runReportWorkflow(params, true, "readiness-values");
}

export const REPORT_WORKFLOW_V16: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V15,
  version: "16.0.0",
  nodes: REPORT_WORKFLOW_V15.nodes.map((node) => ({
    ...node,
    version:
      (
        { "M4-INPUT": "1.15.0", "P-52": "1.17.0", "M4-HANDOFF": "1.16.0" } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV16(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV15>[0],
) {
  return runReportWorkflow(params, true, "bracket-evidence");
}

export const REPORT_WORKFLOW_V17: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V16,
  version: "17.0.0",
  nodes: REPORT_WORKFLOW_V16.nodes.map((node) => ({
    ...node,
    version:
      (
        { "M4-INPUT": "1.16.0", "P-52": "1.18.0", "M4-HANDOFF": "1.17.0" } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV17(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV16>[0],
) {
  return runReportWorkflow(params, true, "draw-scaling");
}

export const REPORT_WORKFLOW_V18: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V17,
  version: "18.0.0",
  nodes: REPORT_WORKFLOW_V17.nodes.map((node) => ({
    ...node,
    version:
      (
        { "M4-INPUT": "1.17.0", "P-52": "1.19.0", "M4-HANDOFF": "1.18.0" } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV18(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV17>[0],
) {
  return runReportWorkflow(params, true, "draw-triggers");
}

export const REPORT_WORKFLOW_V19: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V18,
  version: "19.0.0",
  nodes: REPORT_WORKFLOW_V18.nodes.map((node) => ({
    ...node,
    version:
      (
        { "M4-INPUT": "1.18.0", "P-52": "1.20.0", "M4-HANDOFF": "1.19.0" } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV19(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV18>[0],
) {
  return runReportWorkflow(params, true, "tutor-facts");
}

export const REPORT_WORKFLOW_V20: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V19,
  version: "20.0.0",
  nodes: REPORT_WORKFLOW_V19.nodes.map((node) => ({
    ...node,
    version:
      (
        { "M4-INPUT": "1.19.0", "P-52": "1.21.0", "M4-HANDOFF": "1.20.0" } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV20(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV19>[0],
) {
  return runReportWorkflow(params, true, "bounded-tutors");
}

export const REPORT_WORKFLOW_V21: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V20,
  version: "21.0.0",
  nodes: REPORT_WORKFLOW_V20.nodes.map((node) => ({
    ...node,
    version:
      (
        { "M4-INPUT": "1.20.0", "P-52": "1.22.0", "M4-HANDOFF": "1.21.0" } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV21(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV20>[0],
) {
  return runReportWorkflow(params, true, "dynamic-tutors");
}

export const REPORT_WORKFLOW_V22: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V21,
  version: "22.0.0",
  nodes: REPORT_WORKFLOW_V21.nodes.map((node) => ({
    ...node,
    version:
      (
        { "M4-INPUT": "1.21.0", "P-52": "1.23.0", "M4-HANDOFF": "1.22.0" } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV22(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV20>[0],
) {
  return runReportWorkflow(params, true, "deferred-policy");
}

export const REPORT_WORKFLOW_V23: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V22,
  version: "23.0.0",
  nodes: REPORT_WORKFLOW_V22.nodes.map((node) => ({
    ...node,
    version:
      (
        { "M4-INPUT": "1.22.0", "P-52": "1.24.0", "M4-HANDOFF": "1.23.0" } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV23(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV20>[0],
) {
  return runReportWorkflow(params, true, "sampled-chance");
}

export const REPORT_WORKFLOW_V24: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V23,
  version: "24.0.0",
  nodes: REPORT_WORKFLOW_V23.nodes.map((node) => ({
    ...node,
    version:
      (
        { "M4-INPUT": "1.23.0", "P-52": "1.25.0", "M4-HANDOFF": "1.24.0" } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV24(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV20>[0],
) {
  return runReportWorkflow(params, true, "additional-tutors");
}

export const REPORT_WORKFLOW_V25: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V24,
  version: "25.0.0",
  nodes: REPORT_WORKFLOW_V24.nodes.map((node) => ({
    ...node,
    version:
      (
        { "M4-INPUT": "1.24.0", "P-52": "1.26.0", "M4-HANDOFF": "1.25.0" } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV25(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV24>[0],
) {
  return runReportWorkflow(params, true, "draw-payments");
}

export const REPORT_WORKFLOW_V26: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V25,
  version: "26.0.0",
  nodes: REPORT_WORKFLOW_V25.nodes.map((node) => ({
    ...node,
    version:
      (
        { "M4-INPUT": "1.25.0", "P-52": "1.27.0", "M4-HANDOFF": "1.26.0" } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV26(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV25>[0],
) {
  return runReportWorkflow(params, true, "selection-access");
}

export const REPORT_WORKFLOW_V27: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V26,
  version: "27.0.0",
  nodes: REPORT_WORKFLOW_V26.nodes.map((node) => ({
    ...node,
    version:
      (
        { "M4-INPUT": "1.26.0", "P-52": "1.28.0", "M4-HANDOFF": "1.27.0" } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV27(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV26>[0],
) {
  return runReportWorkflow(params, true, "draw-opportunities");
}

export const REPORT_WORKFLOW_V28: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V27,
  version: "28.0.0",
  nodes: REPORT_WORKFLOW_V27.nodes.map((node) => ({
    ...node,
    version:
      (
        { "M4-INPUT": "1.27.0", "P-52": "1.29.0", "M4-HANDOFF": "1.28.0" } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV28(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV27>[0],
) {
  return runReportWorkflow(params, true, "modal-selection");
}

export const REPORT_WORKFLOW_V29: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V28,
  version: "29.0.0",
  nodes: REPORT_WORKFLOW_V28.nodes.map((node) => ({
    ...node,
    version:
      (
        { "M4-INPUT": "1.28.0", "P-52": "1.30.0", "M4-HANDOFF": "1.29.0" } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV29(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV28>[0],
) {
  return runReportWorkflow(params, true, "draw-choices");
}

export const REPORT_WORKFLOW_V30: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V29,
  version: "30.0.0",
  nodes: REPORT_WORKFLOW_V29.nodes.map((node) => ({
    ...node,
    version:
      (
        { "M4-INPUT": "1.29.0", "P-52": "1.31.0", "M4-HANDOFF": "1.30.0" } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV30(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV29>[0],
) {
  return runReportWorkflow(params, true, "scheduled-draw");
}

export const REPORT_WORKFLOW_V31: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V30,
  version: "31.0.0",
  nodes: REPORT_WORKFLOW_V30.nodes.map((node) => ({
    ...node,
    version:
      (
        { "M4-INPUT": "1.30.0", "P-52": "1.32.0", "M4-HANDOFF": "1.31.0" } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV31(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV30>[0],
) {
  return runReportWorkflow(params, true, "attachment-draw");
}

export const REPORT_WORKFLOW_V32: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V31,
  version: "32.0.0",
  nodes: REPORT_WORKFLOW_V31.nodes.map((node) => ({
    ...node,
    version:
      (
        { "M4-INPUT": "1.31.0", "P-52": "1.33.0", "M4-HANDOFF": "1.32.0" } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV32(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV31>[0],
) {
  return runReportWorkflow(params, true, "benefit-ownership");
}

export const REPORT_WORKFLOW_V33: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V32,
  version: "33.0.0",
  nodes: REPORT_WORKFLOW_V32.nodes.map((node) => ({
    ...node,
    version:
      (
        { "M4-INPUT": "1.32.0", "P-52": "1.34.0", "M4-HANDOFF": "1.33.0" } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV33(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV32>[0],
) {
  return runReportWorkflow(params, true, "equipment-protection");
}

export const REPORT_WORKFLOW_V34: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V33,
  version: "34.0.0",
  nodes: REPORT_WORKFLOW_V33.nodes.map((node) => ({
    ...node,
    version:
      (
        { "M4-INPUT": "1.33.0", "P-52": "1.35.0", "M4-HANDOFF": "1.34.0" } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV34(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV33>[0],
) {
  return runReportWorkflow(params, true, "numeric-roles");
}
export const REPORT_WORKFLOW_V35: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V34,
  version: "35.0.0",
  inputChannels: { ...REPORT_WORKFLOW_V34.inputChannels, basic: "BasicAnalysisHandoff@7" },
  nodes: REPORT_WORKFLOW_V34.nodes.map((node) => ({
    ...node,
    version:
      (
        { "M4-INPUT": "1.34.0", "P-52": "1.36.0", "M4-HANDOFF": "1.35.0" } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};
export function runReportAndAssistantPackageWorkflowV35(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV2>[0],
) {
  return runReportWorkflow(params, true, "numeric-roles-basic7");
}
export const CURRENT_REPORT_WORKFLOW = REPORT_WORKFLOW_V35;
export function runCurrentReportAndAssistantPackageWorkflow(
  params: Parameters<typeof runReportAndAssistantPackageWorkflowV2>[0],
) {
  const workflowVersion = params.reviewHandoff.publicSummary.versions.workflowVersion;
  if (workflowVersion === "43.0.0")
    return runReportAndAssistantPackageWorkflowV34(
      params as Parameters<typeof runReportAndAssistantPackageWorkflowV34>[0],
    );
  if (workflowVersion === "44.0.0") return runReportAndAssistantPackageWorkflowV35(params);
  throw new Error(`Current report consumer does not accept Review workflow ${workflowVersion}.`);
}

export const REPORT_WORKFLOW_V36: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V35,
  version: "36.0.0",
  inputChannels: {
    ...REPORT_WORKFLOW_V35.inputChannels,
    basic: "BasicAnalysisHandoff@7",
    advanced: "AdvancedAnalysisHandoff@6",
  },
  nodes: REPORT_WORKFLOW_V35.nodes.map((node) => ({
    ...node,
    version:
      (
        {
          "M4-INPUT": "1.35.0",
          "P-51": "2.6.0",
          "P-52": "1.37.0",
          "M4-HANDOFF": "1.36.0",
        } as Record<string, string>
      )[node.nodeId] ?? node.version,
  })),
};

export const REPORT_WORKFLOW_V37: WorkflowDefinition = {
  ...REPORT_WORKFLOW_V36,
  version: "37.0.0",
  inputChannels: {
    ...REPORT_WORKFLOW_V36.inputChannels,
    basic: "BasicAnalysisHandoff@9",
  },
};

export function createReportWorkflowV36Registry(roleAware = false): NodeRegistry {
  const registry = new NodeRegistry();
  const basicSchema = roleAware ? basicAnalysisHandoffV9Schema : basicAnalysisHandoffV7Schema;
  const basicContract = roleAware ? "BasicAnalysisHandoff@9" : "BasicAnalysisHandoff@7";

  const m4InputSchema = z.strictObject({
    basic: basicSchema,
    advanced: advancedAnalysisHandoffV6Schema,
    reviewHandoff: reviewEvaluationHandoffSchema,
    policy: reportPolicyV2Schema,
  });

  registry.register(
    defineDeterministicNode({
      manifest: {
        ...M4_INPUT_V1_MANIFEST,
        version: "1.35.0",
        inputSchema: `${basicContract} + AdvancedAnalysisHandoff@6 + ReviewEvaluationHandoff@1`,
        outputSchema: "Module4AlignedInput@2",
      },
      inputSchema: m4InputSchema,
      outputSchema: z.strictObject({ alignedInput: module4AlignedInputV2Schema }),
      reads: {
        basic: basicContract,
        advanced: "AdvancedAnalysisHandoff@6",
        reviewHandoff: "ReviewEvaluationHandoff@1",
        policy: "ReportPolicyV2@1",
      },
      writes: { alignedInput: "Module4AlignedInput@2" },
      execute: (raw) => {
        const parsed = m4InputSchema.parse(raw);
        const reviewVersion = parsed.reviewHandoff.publicSummary.versions.workflowVersion;
        if (!["45.0.0", "46.0.0"].includes(reviewVersion)) {
          throw new Error(
            `M4-INPUT@1.35.0 requires Review workflow 45.0.0 or 46.0.0, received ${reviewVersion}.`,
          );
        }
        if (!parsed.basic.validation.validForAnalysis) {
          throw new Error("M4-INPUT@1.35.0 rejected invalid deck construction handoff.");
        }
        const snapshotHash = parsed.basic.snapshot.contentHash;
        if (
          parsed.advanced.snapshotHash !== snapshotHash ||
          parsed.reviewHandoff.internal.snapshotHash !== snapshotHash
        ) {
          throw new Error("M4-INPUT@1.35.0 snapshotHash mismatch across M1/M2/M3.");
        }
        const basicHandoffHash = hash(parsed.basic);
        const advancedHandoffHash = hash(parsed.advanced);
        if (
          parsed.advanced.basicHandoffHash !== basicHandoffHash ||
          parsed.reviewHandoff.internal.basicHandoffHash !== basicHandoffHash
        ) {
          throw new Error("M4-INPUT@1.35.0 basicHandoffHash mismatch.");
        }
        if (parsed.reviewHandoff.internal.advancedHandoffHash !== advancedHandoffHash) {
          throw new Error("M4-INPUT@1.35.0 advancedHandoffHash mismatch.");
        }
        assertPlayerSafeProjection(parsed.reviewHandoff.publicSummary);
        const factByOracle = new Map(parsed.basic.cardFacts.map((f) => [f.oracleId, f]));
        const safeCards = [...parsed.basic.snapshot.commanders, ...parsed.basic.snapshot.mainboard]
          .map((card) => {
            const fact = factByOracle.get(card.oracleId);
            const frontType = card.faceData[0]?.typeLine ?? card.typeLine;
            return {
              oracleId: card.oracleId,
              name: card.name,
              quantity: card.quantity,
              zone: card.zone,
              manaCost: card.faceData[0]?.manaCost ?? card.manaCost ?? null,
              manaValue: fact?.manaValue ?? card.manaValue,
              typeLine: card.typeLine,
              colorIdentity: COLOR_ORDER.filter((c) => card.colorIdentity.includes(c)),
              isLand: /\bLand\b/.test(frontType.split("—")[0]),
            };
          })
          .sort(
            (a, b) =>
              a.zone.localeCompare(b.zone) ||
              a.name.localeCompare(b.name) ||
              a.oracleId.localeCompare(b.oracleId),
          );
        return {
          alignedInput: module4AlignedInputV2Schema.parse({
            schemaVersion: "Module4AlignedInput@2",
            snapshotId: parsed.basic.snapshot.snapshotId,
            snapshotHash,
            basicHandoffHash,
            advancedHandoffHash,
            reviewHandoffHash: hash(parsed.reviewHandoff),
            policy: parsed.policy,
            safeCards,
            publicSummary: parsed.reviewHandoff.publicSummary,
          }),
        };
      },
    }),
  );

  const p51In = z.strictObject({
    alignedInput: module4AlignedInputV2Schema,
    basic: basicSchema,
    advanced: advancedAnalysisHandoffV6Schema,
    reviewHandoff: reviewEvaluationHandoffSchema,
    optionalNarrative: reportNarrativePackageSchema.nullable(),
  });
  registry.register(
    defineDeterministicNode({
      manifest: {
        ...P51_REPORT_V2_MANIFEST,
        version: "2.6.0",
        inputSchema: "Module4AlignedInput@2",
      },
      inputSchema: p51In,
      outputSchema: z.strictObject({
        playerReport: playerAnalysisReportV2Schema,
        reportMarkdown: z.string().min(1),
      }),
      reads: {
        alignedInput: "Module4AlignedInput@2",
        basic: basicContract,
        advanced: "AdvancedAnalysisHandoff@6",
        reviewHandoff: "ReviewEvaluationHandoff@1",
        optionalNarrative: "ReportNarrativePackage@1|null",
      },
      writes: { playerReport: "PlayerAnalysisReportV2@1", reportMarkdown: "string" },
      execute: (raw) => {
        const { alignedInput, basic, advanced, reviewHandoff, optionalNarrative } =
          p51In.parse(raw);
        const playerReport = composePlayerReportV2({
          basic,
          advanced,
          reviewHandoff,
          policy: alignedInput.policy,
          optionalNarrative,
        });
        const reportMarkdown = renderReportMarkdownV2(playerReport);
        return { playerReport, reportMarkdown };
      },
    }),
  );

  const p52In = z.strictObject({
    alignedInput: module4AlignedInputV2Schema,
    basic: basicSchema,
    advanced: advancedAnalysisHandoffV6Schema,
    reviewHandoff: reviewEvaluationHandoffSchema,
  });
  registry.register(
    defineDeterministicNode({
      manifest: {
        ...P52_ASSISTANT_PACK_V1_MANIFEST,
        version: "1.37.0",
        inputSchema: "Module4AlignedInput@2",
      },
      inputSchema: p52In,
      outputSchema: z.strictObject({ assistantPack: assistantAnalysisPackSchema }),
      reads: {
        alignedInput: "Module4AlignedInput@2",
        basic: basicContract,
        advanced: "AdvancedAnalysisHandoff@6",
        reviewHandoff: "ReviewEvaluationHandoff@1",
      },
      writes: { assistantPack: "AssistantAnalysisPack@1" },
      execute: (raw) => {
        const { alignedInput, basic, advanced, reviewHandoff } = p52In.parse(raw);
        return {
          assistantPack: buildAssistantAnalysisPackV2({
            supportConsumer: "discovered-engines",
            basic,
            advanced,
            reviewHandoff,
            policy: alignedInput.policy,
          }),
        };
      },
    }),
  );

  const handoffIn = z.strictObject({
    alignedInput: module4AlignedInputV2Schema,
    playerReport: playerAnalysisReportV2Schema,
    reportMarkdown: z.string().min(1),
    assistantPack: assistantAnalysisPackSchema,
  });
  registry.register(
    defineDeterministicNode({
      manifest: { ...M4_HANDOFF_V1_MANIFEST, version: "1.36.0" },
      inputSchema: handoffIn,
      outputSchema: z.strictObject({ module4Handoff: module4HandoffSchema }),
      reads: {
        alignedInput: "Module4AlignedInput@2",
        playerReport: "PlayerAnalysisReportV2@1",
        reportMarkdown: "string",
        assistantPack: "AssistantAnalysisPack@1",
      },
      writes: { module4Handoff: "Module4Handoff@1" },
      execute: (raw) => {
        const { alignedInput, playerReport, reportMarkdown, assistantPack } = handoffIn.parse(raw);
        if (
          playerReport.deckOverview.snapshotHash !== alignedInput.snapshotHash ||
          assistantPack.unlockGuard.snapshotHash !== alignedInput.snapshotHash
        ) {
          throw new Error("M4-HANDOFF@1.36.0 snapshotHash mismatch.");
        }
        assertPlayerSafeProjection(JSON.parse(JSON.stringify(playerReport)));
        assertPlayerSafeProjection(JSON.parse(JSON.stringify(assistantPack)));
        assertMarkdownPrivacySafe(reportMarkdown);
        return {
          module4Handoff: module4HandoffSchema.parse({
            schemaVersion: "Module4Handoff@1",
            nodeVersion: "1.36.0",
            visibility: "player-safe",
            snapshotId: alignedInput.snapshotId,
            snapshotHash: alignedInput.snapshotHash,
            reportHash: hash(playerReport),
            assistantPackHash: hash(assistantPack),
            privacyVerifiedZeroLeaks: true,
            report: playerReport,
            reportMarkdown,
            assistantPack,
          }),
        };
      },
    }),
  );

  return registry;
}

export async function runReportAndAssistantPackageWorkflowV36(params: {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffV6;
  reviewHandoff: ReviewEvaluationHandoff;
  policy?: ReportPolicyV2;
  optionalNarrative?: ReportNarrativePackage | null;
  services?: Partial<WorkflowServices>;
  roleAware?: boolean;
}): Promise<{
  handoff: Module4Handoff;
  executionOrder: string[];
}> {
  const roleAware = params.roleAware ?? params.basic.schemaVersion === "BasicAnalysisHandoff@9";
  const registry = createReportWorkflowV36Registry(roleAware);
  const compiled = compileWorkflow(roleAware ? REPORT_WORKFLOW_V37 : REPORT_WORKFLOW_V36, registry);
  const policy = params.policy ?? REPORT_POLICY_V2;
  const services: WorkflowServices = {
    clock: params.services?.clock ?? new SystemClock(),
    checkpoints: params.services?.checkpoints ?? new InMemoryCheckpointStore(),
    runs: params.services?.runs ?? new InMemoryRunStore(),
    ...(params.services?.dependencyVersions
      ? { dependencyVersions: params.services.dependencyVersions }
      : {}),
  };

  const execution = await executeWorkflow(
    compiled,
    {
      basic: params.basic,
      advanced: params.advanced,
      reviewHandoff: params.reviewHandoff,
      policy,
      optionalNarrative: params.optionalNarrative ?? null,
    },
    services,
  );

  return {
    handoff: module4HandoffSchema.parse(execution.values.module4Handoff),
    executionOrder: Object.keys(execution.nodeResults),
  };
}

/** Unified Phase 1 (Basic@9) + Phase 2 (discoveredEngines) report & assistant pack workflow entry. */
export const CURRENT_PHASE2_REPORT_WORKFLOW: WorkflowDefinition = REPORT_WORKFLOW_V37;
export const runUnifiedPhase2ReportWorkflow = runReportAndAssistantPackageWorkflowV36;
