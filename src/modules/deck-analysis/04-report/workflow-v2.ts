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
import { basicAnalysisHandoffV7Schema, type BasicAnalysisHandoffV7 } from "../01-basic-analysis/basic-v2";
import { advancedAnalysisHandoffV4Schema, type AdvancedAnalysisHandoffV4 } from "../02-advanced-analysis/workflow-v2";
import {
  reviewEvaluationHandoffSchema,
  type ReviewEvaluationHandoff,
} from "../03-review-and-evaluation/contracts";
import { FORBIDDEN_PUBLIC_SUMMARY_KEYS, assertPlayerSafeProjection } from "../03-review-and-evaluation/handoff";
import {
  assistantAnalysisPackSchema,
  module4AlignedInputSchema,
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
  inputSchema: "BasicAnalysisHandoff@7 + AdvancedAnalysisHandoff@4 + ReviewEvaluationHandoff@1 + ReportPolicyV2@1",
  outputSchema: "Module4AlignedInput@1",
  dependencies: [],
  cachePolicy: "basic-handoff-hash + advanced-handoff-hash + review-handoff-hash + report-policy-version",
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
  { label: "unprojected intrinsic capability jargon", rx: /intrinsic\s+capability\s+expressions\s+were\s+not\s+projected/i },
  { label: "raw internal schema identifier", rx: /\b(?:BasicAnalysisHandoff|AdvancedAnalysisHandoff|ReviewEvaluationHandoff|FinalLedgerV2|DeckFeatureVector|JointFeasibilityReport|SynergyBaseScorePolicy|ComboFeatureScorePolicy|ComboFeatureScoreCatalog|RuleAlignedIntrinsicProfile|BasicRolePolicy|ArchetypeClassification|ManaAnalysisV2|ContributionAttribution)@\d+\b/ },
  { label: "retired Board-State Context heading", rx: /^###\s+Board-State\s+Context\b/m },
  { label: "raw internal route/diagnostic hash", rx: /\b(?:combo-route-v2|combo-candidate|diag):[a-f0-9]{8,}\b/ },
];

export function assertMarkdownPrivacySafe(markdown: string): void {
  for (const forbiddenKey of FORBIDDEN_PUBLIC_SUMMARY_KEYS) {
    if (markdown.includes(forbiddenKey)) {
      throw new Error(`Module 4 Markdown privacy violation: forbidden internal identifier "${forbiddenKey}" appeared in report text.`);
    }
  }
  for (const { label, rx } of FORBIDDEN_PLAYER_MARKDOWN_PATTERNS) {
    if (rx.test(markdown)) {
      throw new Error(`Module 4 Markdown hygiene violation: forbidden ${label} appeared in player report text.`);
    }
  }
}

export function alignModule4Inputs(params: {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffV4;
  reviewHandoff: ReviewEvaluationHandoff;
  policy: ReportPolicyV2;
}): Module4AlignedInput {
  const basic = basicAnalysisHandoffV7Schema.parse(params.basic);
  const advanced = advancedAnalysisHandoffV4Schema.parse(params.advanced);
  const reviewHandoff = reviewEvaluationHandoffSchema.parse(params.reviewHandoff);
  const policy = reportPolicyV2Schema.parse(params.policy);

  if (!basic.validation.validForAnalysis) {
    const codes = basic.validation.errors.map((e) => e.code).join(", ") || "unknown";
    throw new Error(`M4-INPUT@1.1.0 rejected invalid deck construction handoff (${codes}).`);
  }

  const snapshotHash = basic.snapshot.contentHash;
  if (advanced.snapshotHash !== snapshotHash) {
    throw new Error(`M4-INPUT snapshotHash mismatch: basic=${snapshotHash}, advanced=${advanced.snapshotHash}.`);
  }
  if (reviewHandoff.internal.snapshotHash !== snapshotHash || reviewHandoff.publicSummary.snapshotHash !== snapshotHash) {
    throw new Error(`M4-INPUT snapshotHash mismatch: basic=${snapshotHash}, review=${reviewHandoff.internal.snapshotHash}.`);
  }

  const basicHandoffHash = hash(basic);
  if (advanced.basicHandoffHash !== basicHandoffHash || reviewHandoff.internal.basicHandoffHash !== basicHandoffHash) {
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
    reviewHandoff.internal.powerEstimate.pointEstimate !== reviewHandoff.publicSummary.powerAssessment.pointEstimate ||
    reviewHandoff.internal.bracketAssessment.floorBracket !== reviewHandoff.publicSummary.bracketAssessment.floorBracket ||
    reviewHandoff.internal.bracketAssessment.recommendedBracket !== reviewHandoff.publicSummary.bracketAssessment.recommendedBracket ||
    reviewHandoff.internal.evidenceConfidence.score !== reviewHandoff.publicSummary.evidenceConfidence.score
  ) {
    throw new Error("M4-INPUT@1.1.0 mismatch between reviewHandoff.internal and reviewHandoff.publicSummary assessments.");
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
    .sort((a, b) => a.zone.localeCompare(b.zone) || a.name.localeCompare(b.name) || a.oracleId.localeCompare(b.oracleId));

  return module4AlignedInputSchema.parse({
    schemaVersion: "Module4AlignedInput@1",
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

export function assembleModule4Handoff(params: {
  alignedInput: Module4AlignedInput;
  report: PlayerAnalysisReportV2;
  reportMarkdown: string;
  assistantPack: AssistantAnalysisPack;
}): Module4Handoff {
  const { alignedInput, report, reportMarkdown, assistantPack } = params;

  if (
    report.deckOverview.snapshotHash !== alignedInput.snapshotHash ||
    assistantPack.unlockGuard.snapshotHash !== alignedInput.snapshotHash
  ) {
    throw new Error("M4-HANDOFF snapshotHash mismatch across report and assistantPack.");
  }

  const reportComboIds = [...report.evidenceIndex.confirmedComboRouteIds].sort().join("|");
  const packComboIds = assistantPack.retainedMechanisms.confirmedCombos.map((c) => c.routeId).sort().join("|");
  if (
    report.assessments.power.pointEstimate !== assistantPack.assessmentSummary.powerPointEstimate ||
    report.assessments.bracket.recommendedBracket !== assistantPack.assessmentSummary.bracketRecommended ||
    report.assessments.bracket.floorBracket !== assistantPack.assessmentSummary.bracketFloor ||
    report.assessments.bracket.gameChangerCount !== assistantPack.assessmentSummary.gameChangerCount ||
    report.assessments.bracket.activeTwoCardComboCount !== assistantPack.assessmentSummary.activeTwoCardComboCount ||
    report.assessments.confidence.score !== assistantPack.assessmentSummary.confidenceScore ||
    reportComboIds !== packComboIds
  ) {
    throw new Error("M4-HANDOFF cross-consistency failure between PlayerAnalysisReportV2@1 and AssistantAnalysisPack@1 assessments.");
  }

  assertPlayerSafeProjection(JSON.parse(JSON.stringify(report)));
  assertPlayerSafeProjection(JSON.parse(JSON.stringify(assistantPack)));
  assertMarkdownPrivacySafe(reportMarkdown);

  return module4HandoffSchema.parse({
    schemaVersion: "Module4Handoff@1",
    nodeVersion: M4_HANDOFF_V1_VERSION,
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

export function createReportWorkflowV2Registry(): NodeRegistry {
  const registry = new NodeRegistry();

  const m4InputSchema = z.strictObject({
    basic: basicAnalysisHandoffV7Schema,
    advanced: advancedAnalysisHandoffV4Schema,
    reviewHandoff: reviewEvaluationHandoffSchema,
    policy: reportPolicyV2Schema,
  });
  const m4InputOutSchema = z.strictObject({ alignedInput: module4AlignedInputSchema });

  registry.register(defineDeterministicNode({
    manifest: M4_INPUT_V1_MANIFEST,
    inputSchema: m4InputSchema,
    outputSchema: m4InputOutSchema,
    reads: {
      basic: "BasicAnalysisHandoff@7",
      advanced: "AdvancedAnalysisHandoff@4",
      reviewHandoff: "ReviewEvaluationHandoff@1",
      policy: "ReportPolicyV2@1",
    },
    writes: { alignedInput: "Module4AlignedInput@1" },
    execute: (raw) => {
      const parsed = m4InputSchema.parse(raw);
      return { alignedInput: alignModule4Inputs(parsed) };
    },
  }));

  const p51InputSchema = z.strictObject({
    alignedInput: module4AlignedInputSchema,
    basic: basicAnalysisHandoffV7Schema,
    advanced: advancedAnalysisHandoffV4Schema,
    reviewHandoff: reviewEvaluationHandoffSchema,
    optionalNarrative: reportNarrativePackageSchema.nullable(),
  });
  const p51OutSchema = z.strictObject({
    playerReport: playerAnalysisReportV2Schema,
    reportMarkdown: z.string().min(1),
  });

  registry.register(defineDeterministicNode({
    manifest: P51_REPORT_V2_MANIFEST,
    inputSchema: p51InputSchema,
    outputSchema: p51OutSchema,
    reads: {
      alignedInput: "Module4AlignedInput@1",
      basic: "BasicAnalysisHandoff@7",
      advanced: "AdvancedAnalysisHandoff@4",
      reviewHandoff: "ReviewEvaluationHandoff@1",
      optionalNarrative: "ReportNarrativePackage@1|null",
    },
    writes: {
      playerReport: "PlayerAnalysisReportV2@1",
      reportMarkdown: "string",
    },
    execute: (raw) => {
      const { alignedInput, basic, advanced, reviewHandoff, optionalNarrative } = p51InputSchema.parse(raw);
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
  }));

  const p52InputSchema = z.strictObject({
    alignedInput: module4AlignedInputSchema,
    basic: basicAnalysisHandoffV7Schema,
    advanced: advancedAnalysisHandoffV4Schema,
    reviewHandoff: reviewEvaluationHandoffSchema,
  });
  const p52OutSchema = z.strictObject({
    assistantPack: assistantAnalysisPackSchema,
  });

  registry.register(defineDeterministicNode({
    manifest: P52_ASSISTANT_PACK_V1_MANIFEST,
    inputSchema: p52InputSchema,
    outputSchema: p52OutSchema,
    reads: {
      alignedInput: "Module4AlignedInput@1",
      basic: "BasicAnalysisHandoff@7",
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
          basic,
          advanced,
          reviewHandoff,
          policy: alignedInput.policy,
        }),
      };
    },
  }));

  const handoffInputSchema = z.strictObject({
    alignedInput: module4AlignedInputSchema,
    playerReport: playerAnalysisReportV2Schema,
    reportMarkdown: z.string().min(1),
    assistantPack: assistantAnalysisPackSchema,
  });
  const handoffOutSchema = z.strictObject({
    module4Handoff: module4HandoffSchema,
  });

  registry.register(defineDeterministicNode({
    manifest: M4_HANDOFF_V1_MANIFEST,
    inputSchema: handoffInputSchema,
    outputSchema: handoffOutSchema,
    reads: {
      alignedInput: "Module4AlignedInput@1",
      playerReport: "PlayerAnalysisReportV2@1",
      reportMarkdown: "string",
      assistantPack: "AssistantAnalysisPack@1",
    },
    writes: {
      module4Handoff: "Module4Handoff@1",
    },
    execute: (raw) => {
      const { alignedInput, playerReport, reportMarkdown, assistantPack } = handoffInputSchema.parse(raw);
      return {
        module4Handoff: assembleModule4Handoff({
          alignedInput,
          report: playerReport,
          reportMarkdown,
          assistantPack,
        }),
      };
    },
  }));

  return registry;
}

export async function runReportAndAssistantPackageWorkflowV2(params: {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffV4;
  reviewHandoff: ReviewEvaluationHandoff;
  policy?: ReportPolicyV2;
  optionalNarrative?: ReportNarrativePackage | null;
  services?: Partial<WorkflowServices>;
}): Promise<{
  handoff: Module4Handoff;
  executionOrder: string[];
}> {
  const registry = createReportWorkflowV2Registry();
  const compiled = compileWorkflow(REPORT_WORKFLOW_V2, registry);
  const policy = params.policy ?? REPORT_POLICY_V2;
  const services: WorkflowServices = {
    clock: params.services?.clock ?? new SystemClock(),
    checkpoints: params.services?.checkpoints ?? new InMemoryCheckpointStore(),
    runs: params.services?.runs ?? new InMemoryRunStore(),
    ...(params.services?.dependencyVersions ? { dependencyVersions: params.services.dependencyVersions } : {}),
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
