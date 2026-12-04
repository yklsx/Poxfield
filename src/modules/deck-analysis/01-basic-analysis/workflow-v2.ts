import { z } from "zod";
import { NodeRegistry, defineDeterministicNode, type WorkflowDefinition } from "@/lib/workflow/engine";
import type {
  CardFactProfile,
  CommanderPolicy,
  DeckValidationResult,
  ResolvedDeckCard,
  ResolvedDeckDraft,
  ResolvedDeckSnapshot,
} from "@/lib/workflow/contracts";
import { D10_CARD_FACTS_V2_MANIFEST, extractCardFactsV2 } from "@/modules/data-foundation/card-facts-v2";
import {
  constructionEvidenceV3Schema,
  I03_DECK_VALIDATE_V2_MANIFEST,
  validateCommanderDeckWithEvidenceV2,
} from "./construction-v2";
import { analyzeManaV2, D12_MANA_V2_MANIFEST, manaAnalysisV2Schema } from "./mana-v2";
import { basicCardScoresSchema } from "./card-scores";
import type { IntrinsicCapabilitySet } from "./contracts";
import {
  assembleBasicAnalysisHandoffV2,
  basicAnalysisHandoffV7Schema,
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
    cardScores: "BasicCardScores@1|null",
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

/**
 * Create a declarative NodeRegistry for `BASIC_WORKFLOW_V2` (`I-03@1.5.0 -> D-10@1.3.0 -> B-01@2.1.0 -> D-12@2.1.0 -> B-02@2.1.0`)
 * producing `BasicAnalysisHandoff@7` with full engine checkpointing and mockable nodes.
 */
export function createBasicV2Registry(): NodeRegistry {
  const registry = new NodeRegistry();

  const i03InputSchema = z.strictObject({
    draft: z.custom<ResolvedDeckDraft & { companions?: readonly ResolvedDeckCard[] }>(),
    snapshot: z.custom<ResolvedDeckSnapshot>().optional(),
    commanderPolicy: z.custom<CommanderPolicy>(),
    evaluatedAt: z.string().min(1),
  });
  registry.register(defineDeterministicNode({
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
      const { validation, constructionEvidence } = validateCommanderDeckWithEvidenceV2(draft, commanderPolicy, evaluatedAt, {
        companions: draft.companions,
        cardDataVersion: snapshot?.cardDataVersion,
      });
      return { validation, constructionEvidence };
    },
  }));

  const d10InputSchema = z.strictObject({
    snapshot: z.custom<ResolvedDeckSnapshot>(),
    extractorVersion: z.string().min(1),
  });
  registry.register(defineDeterministicNode({
    manifest: { ...D10_CARD_FACTS_V2_MANIFEST, dependencies: ["I-03"] },
    inputSchema: d10InputSchema,
    outputSchema: z.strictObject({ cardFacts: z.array(z.custom<CardFactProfile>()) }),
    reads: { snapshot: "ResolvedDeckSnapshot@1", extractorVersion: "CardFactExtractorVersion@1" },
    writes: { cardFacts: "CardFactProfile[]@1" },
    execute: (raw) => {
      const { snapshot, extractorVersion } = d10InputSchema.parse(raw);
      return { cardFacts: extractCardFactsV2(snapshot, extractorVersion) };
    },
  }));

  const b01InputSchema = z.strictObject({
    snapshot: z.custom<ResolvedDeckSnapshot>(),
    cardFacts: z.array(z.custom<CardFactProfile>()),
    intrinsicCapabilities: z.custom<IntrinsicCapabilitySet>(),
    semanticDependenciesBySource: z.record(z.string(), z.unknown()),
  });
  registry.register(defineDeterministicNode({
    manifest: {
      nodeId: "B-01",
      version: "2.2.0",
      kind: "deterministic",
      responsibility: "Project static characteristics, AST capabilities, 8x56 fine roles, producers, cost reductions, and search pools.",
      inputSchema: "ResolvedDeckSnapshot@1 + CardFactProfile[]@1 + IntrinsicCapabilitySet@1",
      outputSchema: "BasicExtractedStageV2@1",
      dependencies: ["D-10"],
      cachePolicy: "snapshot-hash + capabilities-hash + b01-v2-version",
      timeoutMs: 10_000,
      failurePolicy: "abort-workflow",
      owner: "basic-analysis",
    },
    inputSchema: b01InputSchema,
    outputSchema: z.strictObject({ basicStage: z.custom<BasicExtractedStageV2>() }),
    reads: {
      snapshot: "ResolvedDeckSnapshot@1",
      cardFacts: "CardFactProfile[]@1",
      intrinsicCapabilities: "IntrinsicCapabilitySet@1",
      semanticDependenciesBySource: "BasicSemanticDependencies@1",
    },
    writes: { basicStage: "BasicExtractedStageV2@1" },
    execute: (raw) => {
      const { snapshot, cardFacts, intrinsicCapabilities, semanticDependenciesBySource } = b01InputSchema.parse(raw);
      return {
        basicStage: extractBasicStageV2({
          snapshot,
          cardFacts,
          intrinsicCapabilities,
          semanticDependenciesBySource,
        }),
      };
    },
  }));

  const d12InputSchema = z.strictObject({
    snapshot: z.custom<ResolvedDeckSnapshot>(),
    basicStage: z.custom<BasicExtractedStageV2>(),
    manaModel: z.enum(["land-only", "producer-aware"]).optional(),
    manaPolicyVersion: z.string().min(1).optional(),
  });
  registry.register(defineDeterministicNode({
    manifest: { ...D12_MANA_V2_MANIFEST, dependencies: ["B-01"] },
    inputSchema: d12InputSchema,
    outputSchema: z.strictObject({ manaAnalysis: manaAnalysisV2Schema }),
    reads: {
      snapshot: "ResolvedDeckSnapshot@1",
      basicStage: "BasicExtractedStageV2@1",
      manaModel: "ManaModel@1",
      manaPolicyVersion: "ManaPolicyVersion@1",
    },
    writes: { manaAnalysis: "ManaAnalysisV2@2" },
    execute: (raw) => {
      const { snapshot, basicStage, manaModel, manaPolicyVersion } = d12InputSchema.parse(raw);
      return {
        manaAnalysis: analyzeManaV2(snapshot, {
          policyVersion: manaPolicyVersion ?? "mana-v2@2.2.0",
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
  }));

  const b02InputSchema = z.strictObject({
    snapshot: z.custom<ResolvedDeckSnapshot>(),
    validation: z.custom<DeckValidationResult>(),
    constructionEvidence: constructionEvidenceV3Schema.optional(),
    cardFacts: z.array(z.custom<CardFactProfile>()),
    intrinsicCapabilities: z.custom<IntrinsicCapabilitySet>(),
    basicStage: z.custom<BasicExtractedStageV2>(),
    manaAnalysis: manaAnalysisV2Schema,
    cardScores: basicCardScoresSchema.nullish(),
  });
  registry.register(defineDeterministicNode({
    manifest: {
      nodeId: "B-02",
      version: "2.2.0",
      kind: "deterministic",
      responsibility: "Gate construction validity, verify cross-stage snapshot alignment, validate optional BasicCardScores@1, and assemble internal BasicAnalysisHandoff@8.",
      inputSchema: "DeckValidationResult@1 + ConstructionEvidenceV3@1 + CardFactProfile[]@1 + BasicExtractedStageV2@1 + ManaAnalysisV2@2",
      outputSchema: "BasicAnalysisHandoff@8",
      dependencies: ["I-03", "D-10", "B-01", "D-12"],
      cachePolicy: "snapshot-hash + mana-hash + b02-v2-version",
      timeoutMs: 5_000,
      failurePolicy: "abort-workflow",
      owner: "basic-analysis",
    },
    inputSchema: b02InputSchema,
    outputSchema: z.strictObject({ basicHandoff: basicAnalysisHandoffV7Schema }),
    reads: {
      snapshot: "ResolvedDeckSnapshot@1",
      validation: "DeckValidationResult@1",
      constructionEvidence: "ConstructionEvidenceV3@1",
      cardFacts: "CardFactProfile[]@1",
      intrinsicCapabilities: "IntrinsicCapabilitySet@1",
      basicStage: "BasicExtractedStageV2@1",
      manaAnalysis: "ManaAnalysisV2@2",
      cardScores: "BasicCardScores@1|null",
    },
    writes: { basicHandoff: "BasicAnalysisHandoff@8" },
    execute: (raw) => {
      const parsed = b02InputSchema.parse(raw);
      return {
        basicHandoff: assembleBasicAnalysisHandoffV2(parsed),
      };
    },
  }));

  return registry;
}
