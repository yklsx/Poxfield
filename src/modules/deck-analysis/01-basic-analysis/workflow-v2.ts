import { z } from "zod";
import {
  NodeRegistry,
  defineDeterministicNode,
  type WorkflowDefinition,
} from "@/lib/workflow/engine";
import type {
  CardFactProfile,
  CommanderPolicy,
  DeckValidationResult,
  ResolvedDeckCard,
  ResolvedDeckDraft,
  ResolvedDeckSnapshot,
} from "@/lib/workflow/contracts";
import {
  D10_CARD_FACTS_V2_MANIFEST,
  extractCardFactsV2,
} from "@/modules/data-foundation/card-facts-v2";
import type { ForgeCardIR } from "@/modules/data-foundation/forge-compiler/contracts";
import {
  constructionEvidenceV3Schema,
  I03_DECK_VALIDATE_V2_MANIFEST,
  validateCommanderDeckWithEvidenceV2,
} from "./construction-v2";
import { analyzeManaV2, D12_MANA_V2_MANIFEST, manaAnalysisV2Schema } from "./mana-v2";
import type { IntrinsicCapabilitySet } from "./contracts";
import {
  assembleBasicAnalysisHandoffV2,
  assembleBasicAnalysisHandoffV9,
  basicAnalysisHandoffV9Schema,
  basicAnalysisHandoffV7Schema,
  extractBasicStageFromForgeIR,
  extractBasicStageV2,
  type BasicExtractedStageV2,
} from "./basic-v2";

export const BASIC_WORKFLOW_V2: WorkflowDefinition = {
  workflowId: "basic-analysis-development",
  version: "2.1.0",
  inputChannels: {
    draft: "ResolvedDeckDraft@1",
    snapshot: "ResolvedDeckSnapshot@1",
    commanderPolicy: "CommanderPolicy@1",
    evaluatedAt: "Timestamp@1",
    extractorVersion: "CardFactExtractorVersion@1",
    intrinsicCapabilities: "IntrinsicCapabilitySet@1",
    semanticDependenciesBySource: "BasicSemanticDependencies@1",
    manaModel: "ManaModel@1",
    manaPolicyVersion: "ManaPolicyVersion@1",
  },
  nodes: [
    { nodeId: "I-03", version: I03_DECK_VALIDATE_V2_MANIFEST.version },
    { nodeId: "D-10", version: D10_CARD_FACTS_V2_MANIFEST.version },
    { nodeId: "B-01", version: "2.2.0" },
    { nodeId: "D-12", version: D12_MANA_V2_MANIFEST.version },
    { nodeId: "B-02", version: "2.2.0" },
  ],
  edges: [
    { from: "I-03", to: "D-10" },
    { from: "D-10", to: "B-01" },
    { from: "B-01", to: "D-12" },
    { from: "D-12", to: "B-02" },
  ],
  parallelGroups: [],
  entryNodeId: "I-03",
  terminalNodeId: "B-02",
  terminalNodeIds: ["B-02"],
  budgets: { maxNodeExecutions: 5, maxParallelism: 1, maxDurationMs: 30_000 },
};

export const BASIC_WORKFLOW_V9: WorkflowDefinition = {
  ...BASIC_WORKFLOW_V2,
  version: "3.0.0",
  nodes: BASIC_WORKFLOW_V2.nodes.map((node) =>
    ["B-01", "B-02"].includes(node.nodeId)
      ? { ...node, version: "3.0.0" }
      : node.nodeId === "D-12"
        ? { ...node, version: "2.3.0" }
        : node,
  ),
};

function createBasicRegistry(
  isCurrent: boolean,
  forgeCardsByOracle?: ReadonlyMap<string, ForgeCardIR>,
): NodeRegistry {
  const stageVersion = isCurrent ? "BasicExtractedStageV2@16" : "BasicExtractedStageV2@1";
  const handoffVersion = isCurrent ? "BasicAnalysisHandoff@9" : "BasicAnalysisHandoff@8";
  const registry = new NodeRegistry();

  const i03InputSchema = z.strictObject({
    draft: z.custom<ResolvedDeckDraft & { companions?: readonly ResolvedDeckCard[] }>(),
    snapshot: z.custom<ResolvedDeckSnapshot>().optional(),
    commanderPolicy: z.custom<CommanderPolicy>(),
    evaluatedAt: z.string().min(1),
  });
  registry.register(
    defineDeterministicNode({
      manifest: { ...I03_DECK_VALIDATE_V2_MANIFEST, dependencies: [] },
      inputSchema: i03InputSchema,
      outputSchema: z.strictObject({
        validation: z.custom<DeckValidationResult>(),
        constructionEvidence: constructionEvidenceV3Schema,
      }),
      reads: {
        draft: "ResolvedDeckDraft@1",
        snapshot: "ResolvedDeckSnapshot@1",
        commanderPolicy: "CommanderPolicy@1",
        evaluatedAt: "Timestamp@1",
      },
      writes: {
        validation: "DeckValidationResult@1",
        constructionEvidence: "ConstructionEvidenceV3@1",
      },
      execute: (raw) => {
        const { draft, snapshot, commanderPolicy, evaluatedAt } = i03InputSchema.parse(raw);
        const { validation, constructionEvidence } = validateCommanderDeckWithEvidenceV2(
          draft,
          commanderPolicy,
          evaluatedAt,
          {
            companions: draft.companions,
            cardDataVersion: snapshot?.cardDataVersion,
          },
        );
        return { validation, constructionEvidence };
      },
    }),
  );

  const d10InputSchema = z.strictObject({
    snapshot: z.custom<ResolvedDeckSnapshot>(),
    extractorVersion: z.string().min(1),
  });
  registry.register(
    defineDeterministicNode({
      manifest: { ...D10_CARD_FACTS_V2_MANIFEST, dependencies: ["I-03"] },
      inputSchema: d10InputSchema,
      outputSchema: z.strictObject({ cardFacts: z.array(z.custom<CardFactProfile>()) }),
      reads: { snapshot: "ResolvedDeckSnapshot@1", extractorVersion: "CardFactExtractorVersion@1" },
      writes: { cardFacts: "CardFactProfile[]@1" },
      execute: (raw) => {
        const { snapshot, extractorVersion } = d10InputSchema.parse(raw);
        return { cardFacts: extractCardFactsV2(snapshot, extractorVersion) };
      },
    }),
  );

  const b01InputSchema = z.strictObject({
    snapshot: z.custom<ResolvedDeckSnapshot>(),
    cardFacts: z.array(z.custom<CardFactProfile>()),
    intrinsicCapabilities: z.custom<IntrinsicCapabilitySet>(),
    semanticDependenciesBySource: z.record(z.string(), z.unknown()),
  });
  registry.register(
    defineDeterministicNode({
      manifest: {
        nodeId: "B-01",
        version: isCurrent ? "3.0.0" : "2.2.0",
        kind: "deterministic",
        responsibility:
          "Project static characteristics, ForgeCardIR@1 capabilities, 8x56 fine roles, producers, cost reductions, and search pools.",
        inputSchema: "ResolvedDeckSnapshot@1 + CardFactProfile[]@1 + IntrinsicCapabilitySet@1",
        outputSchema: stageVersion,
        dependencies: ["D-10"],
        cachePolicy: "snapshot-hash + capabilities-hash + b01-v2-version",
        timeoutMs: 10_000,
        failurePolicy: "abort-workflow",
        owner: "basic-analysis",
      },
      inputSchema: b01InputSchema,
      outputSchema: z.strictObject({
        basicStage: z.custom<BasicExtractedStageV2>(),
      }),
      reads: {
        snapshot: "ResolvedDeckSnapshot@1",
        cardFacts: "CardFactProfile[]@1",
        intrinsicCapabilities: "IntrinsicCapabilitySet@1",
        semanticDependenciesBySource: "BasicSemanticDependencies@1",
      },
      writes: { basicStage: stageVersion },
      execute: (raw) => {
        const { snapshot, cardFacts, intrinsicCapabilities, semanticDependenciesBySource } =
          b01InputSchema.parse(raw);
        if (forgeCardsByOracle && forgeCardsByOracle.size > 0) {
          return {
            basicStage: extractBasicStageFromForgeIR({
              snapshot,
              cardFacts,
              intrinsicCapabilities,
              semanticDependenciesBySource,
              forgeCardsByOracle,
            }),
          };
        }
        return {
          basicStage: extractBasicStageV2(
            {
              snapshot,
              cardFacts,
              intrinsicCapabilities,
              semanticDependenciesBySource,
            },
            isCurrent ? "current" : "legacy",
          ),
        };
      },
    }),
  );

  const d12InputSchema = z.strictObject({
    snapshot: z.custom<ResolvedDeckSnapshot>(),
    basicStage: z.custom<BasicExtractedStageV2>(),
    manaModel: z.enum(["land-only", "producer-aware"]).optional(),
    manaPolicyVersion: z.string().min(1).optional(),
  });
  registry.register(
    defineDeterministicNode({
      manifest: {
        ...D12_MANA_V2_MANIFEST,
        version: isCurrent ? "2.3.0" : D12_MANA_V2_MANIFEST.version,
        dependencies: ["B-01"],
      },
      inputSchema: d12InputSchema,
      outputSchema: z.strictObject({ manaAnalysis: manaAnalysisV2Schema }),
      reads: {
        snapshot: "ResolvedDeckSnapshot@1",
        basicStage: stageVersion,
        manaModel: "ManaModel@1",
        manaPolicyVersion: "ManaPolicyVersion@1",
      },
      writes: { manaAnalysis: "ManaAnalysisV2@2" },
      execute: (raw) => {
        const { snapshot, basicStage, manaModel, manaPolicyVersion } = d12InputSchema.parse(raw);
        return {
          manaAnalysis: analyzeManaV2(snapshot, {
            policyVersion: manaPolicyVersion ?? (isCurrent ? "mana-v2@2.3.0" : "mana-v2@2.2.0"),
            model: manaModel ?? "producer-aware",
            producers: basicStage.producerInputs,
            costReductions: basicStage.costReductionInputs,
            battlefieldColorFixers: basicStage.battlefieldColorFixers,
            untappers: basicStage.entryUntappers,
            earlyDrawEngines: basicStage.earlyDrawInputs,
            effectiveSubtypesByOracle: basicStage.effectiveSubtypesByOracle,
          }),
        };
      },
    }),
  );

  const b02InputSchema = z.strictObject({
    snapshot: z.custom<ResolvedDeckSnapshot>(),
    validation: z.custom<DeckValidationResult>(),
    constructionEvidence: constructionEvidenceV3Schema.optional(),
    cardFacts: z.array(z.custom<CardFactProfile>()),
    intrinsicCapabilities: z.custom<IntrinsicCapabilitySet>(),
    basicStage: z.custom<BasicExtractedStageV2>(),
    manaAnalysis: manaAnalysisV2Schema,
  });
  registry.register(
    defineDeterministicNode({
      manifest: {
        nodeId: "B-02",
        version: isCurrent ? "3.0.0" : "2.2.0",
        kind: "deterministic",
        responsibility: isCurrent
          ? "Gate construction validity, verify cross-stage snapshot alignment, and assemble BasicAnalysisHandoff@9."
          : "Gate construction validity, verify cross-stage snapshot alignment, and assemble internal BasicAnalysisHandoff@8.",
        inputSchema:
          "DeckValidationResult@1 + ConstructionEvidenceV3@1 + CardFactProfile[]@1 + " +
          stageVersion +
          " + ManaAnalysisV2@2",
        outputSchema: handoffVersion,
        dependencies: ["I-03", "D-10", "B-01", "D-12"],
        cachePolicy: "snapshot-hash + mana-hash + b02-v2-version",
        timeoutMs: 5_000,
        failurePolicy: "abort-workflow",
        owner: "basic-analysis",
      },
      inputSchema: b02InputSchema,
      outputSchema: z.strictObject({
        basicHandoff: isCurrent ? basicAnalysisHandoffV9Schema : basicAnalysisHandoffV7Schema,
      }),
      reads: {
        snapshot: "ResolvedDeckSnapshot@1",
        validation: "DeckValidationResult@1",
        constructionEvidence: "ConstructionEvidenceV3@1",
        cardFacts: "CardFactProfile[]@1",
        intrinsicCapabilities: "IntrinsicCapabilitySet@1",
        basicStage: stageVersion,
        manaAnalysis: "ManaAnalysisV2@2",
      },
      writes: { basicHandoff: handoffVersion },
      execute: (raw) => {
        const parsed = b02InputSchema.parse(raw);
        return {
          basicHandoff: isCurrent
            ? assembleBasicAnalysisHandoffV9(parsed)
            : assembleBasicAnalysisHandoffV2(parsed),
        };
      },
    }),
  );

  return registry;
}

export function createBasicV2Registry(): NodeRegistry {
  return createBasicRegistry(false);
}

export function createBasicV9Registry(options?: {
  forgeCardsByOracle?: ReadonlyMap<string, ForgeCardIR>;
}): NodeRegistry {
  return createBasicRegistry(true, options?.forgeCardsByOracle);
}

/** Unified current Module 1 workflow producing Forge-native BasicAnalysisHandoff@9. */
export const CURRENT_BASIC_WORKFLOW: WorkflowDefinition = BASIC_WORKFLOW_V9;
export const createCurrentBasicRegistry = createBasicV9Registry;
