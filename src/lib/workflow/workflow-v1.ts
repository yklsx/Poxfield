import { z } from "zod";
import type { OracleTagRepository } from "@/lib/scryfall-oracle-tags";
import {
  NodeExecutionError,
  cardFactProfileSchema,
  commanderPolicySchema,
  deckDraftSchema,
  deckValidationResultSchema,
  resolvedDeckDraftSchema,
  resolvedDeckSnapshotSchema,
} from "@/lib/workflow/contracts";
import {
  NodeRegistry,
  defineDeterministicNode,
  type NodeDefinition,
  type WorkflowDefinition,
} from "@/lib/workflow/engine";
import {
  D10_CARD_FACTS_MANIFEST,
  extractCardFacts,
} from "@/lib/workflow/nodes/d10-card-facts";
import {
  D11_ORACLE_TAG_CLASSIFICATION_MANIFEST,
  classifyOracleTags,
  oracleTagClassificationResultSchema,
} from "@/lib/workflow/nodes/d11-rule-classification";
import {
  D12_MANA_ANALYSIS_MANIFEST,
  analyzeSnapshotMana,
  manaAnalysisSchema,
  manaPolicySchema,
} from "@/lib/workflow/nodes/d12-mana-analysis";
import {
  I01_DECK_INGEST_MANIFEST,
  deckSourceInputSchema,
  ingestDeckSource,
} from "@/lib/workflow/nodes/i01-deck-ingest";
import {
  I02_CARD_RESOLVE_MANIFEST,
  resolveDeckDraft,
  type CardRepository,
} from "@/lib/workflow/nodes/i02-card-resolve";
import {
  I03_DECK_VALIDATE_MANIFEST,
  validateCommanderDeck,
} from "@/lib/workflow/nodes/i03-deck-validate";
import {
  I04_SNAPSHOT_BUILD_MANIFEST,
  buildResolvedDeckSnapshot,
} from "@/lib/workflow/nodes/i04-snapshot-build";

const versionStringSchema = z.string().min(1);
const timestampSchema = z.string().datetime({ offset: true });
const dataVersionsSchema = z.record(z.string(), z.string().min(1)).and(z.object({
  cardData: z.string().min(1),
  commanderPolicy: z.string().min(1),
}));

function definition(value: NodeDefinition): NodeDefinition {
  return defineDeterministicNode(value);
}

export function createWorkflowPreviewOracleTagRepository(): OracleTagRepository {
  return {
    version: "preview",
    getByOracleIds: () => new Map(),
  };
}

export function createWorkflowV1Registry(dependencies: {
  cardRepository: CardRepository;
  oracleTagRepository: OracleTagRepository;
}): NodeRegistry {
  const registry = new NodeRegistry();
  registry.register(definition({
    manifest: I01_DECK_INGEST_MANIFEST,
    inputSchema: z.object({ sourceInput: deckSourceInputSchema }),
    outputSchema: z.object({ deckDraft: deckDraftSchema }),
    reads: { sourceInput: "DeckSourceInput@1" },
    writes: { deckDraft: "DeckDraft@1" },
    execute: ({ sourceInput }) => ({ deckDraft: ingestDeckSource(deckSourceInputSchema.parse(sourceInput)) }),
  }));
  registry.register(definition({
    manifest: I02_CARD_RESOLVE_MANIFEST,
    inputSchema: z.object({ deckDraft: deckDraftSchema, cardDataVersion: versionStringSchema }),
    outputSchema: z.object({ resolvedDraft: resolvedDeckDraftSchema }),
    reads: { deckDraft: "DeckDraft@1", cardDataVersion: "CardDataVersion@1" },
    writes: { resolvedDraft: "ResolvedDeckDraft@1" },
    execute: ({ deckDraft, cardDataVersion }) => ({
      resolvedDraft: resolveDeckDraft(
        deckDraftSchema.parse(deckDraft),
        versionStringSchema.parse(cardDataVersion),
        dependencies.cardRepository
      ),
    }),
  }));
  registry.register(definition({
    manifest: I03_DECK_VALIDATE_MANIFEST,
    inputSchema: z.object({
      resolvedDraft: resolvedDeckDraftSchema,
      commanderPolicy: commanderPolicySchema,
      evaluatedAt: timestampSchema,
    }),
    outputSchema: z.object({ validation: deckValidationResultSchema }),
    reads: {
      resolvedDraft: "ResolvedDeckDraft@1",
      commanderPolicy: "CommanderPolicy@1",
      evaluatedAt: "Timestamp@1",
    },
    writes: { validation: "DeckValidationResult@1" },
    execute: ({ resolvedDraft, commanderPolicy, evaluatedAt }) => {
      const validation = validateCommanderDeck(
        resolvedDeckDraftSchema.parse(resolvedDraft),
        commanderPolicySchema.parse(commanderPolicy),
        timestampSchema.parse(evaluatedAt)
      );
      if (!validation.validForAnalysis) {
        throw new NodeExecutionError({
          nodeId: "I-03",
          code: "DECK_INVALID",
          severity: "error",
          message: "Deck does not satisfy the configured Commander analysis policy.",
          policyVersion: validation.policyVersion,
          details: { errors: validation.errors },
        });
      }
      return { validation };
    },
  }));
  registry.register(definition({
    manifest: I04_SNAPSHOT_BUILD_MANIFEST,
    inputSchema: z.object({
      resolvedDraft: resolvedDeckDraftSchema,
      validation: deckValidationResultSchema,
      dataVersions: dataVersionsSchema,
      snapshotCreatedAt: timestampSchema,
    }),
    outputSchema: z.object({ snapshot: resolvedDeckSnapshotSchema }),
    reads: {
      resolvedDraft: "ResolvedDeckDraft@1",
      validation: "DeckValidationResult@1",
      dataVersions: "DataVersions@1",
      snapshotCreatedAt: "Timestamp@1",
    },
    writes: { snapshot: "ResolvedDeckSnapshot@1" },
    execute: ({ resolvedDraft, validation, dataVersions, snapshotCreatedAt }) => ({
      snapshot: buildResolvedDeckSnapshot({
        draft: resolvedDeckDraftSchema.parse(resolvedDraft),
        validation: deckValidationResultSchema.parse(validation),
        dataVersions: dataVersionsSchema.parse(dataVersions),
        createdAt: timestampSchema.parse(snapshotCreatedAt),
      }),
    }),
  }));
  registry.register(definition({
    manifest: D10_CARD_FACTS_MANIFEST,
    inputSchema: z.object({ snapshot: resolvedDeckSnapshotSchema, cardFactExtractorVersion: versionStringSchema }),
    outputSchema: z.object({ cardFacts: z.array(cardFactProfileSchema) }),
    reads: {
      snapshot: "ResolvedDeckSnapshot@1",
      cardFactExtractorVersion: "CardFactExtractorVersion@1",
    },
    writes: { cardFacts: "CardFactProfile[]@1" },
    execute: ({ snapshot, cardFactExtractorVersion }) => ({
      cardFacts: extractCardFacts(
        resolvedDeckSnapshotSchema.parse(snapshot),
        versionStringSchema.parse(cardFactExtractorVersion)
      ),
    }),
  }));
  registry.register(definition({
    manifest: D12_MANA_ANALYSIS_MANIFEST,
    inputSchema: z.object({ snapshot: resolvedDeckSnapshotSchema, manaPolicy: manaPolicySchema }),
    outputSchema: z.object({ manaAnalysis: manaAnalysisSchema }),
    reads: { snapshot: "ResolvedDeckSnapshot@1", manaPolicy: "ManaPolicy@1" },
    writes: { manaAnalysis: "ManaAnalysisResult@1" },
    execute: ({ snapshot, manaPolicy }) => ({
      manaAnalysis: analyzeSnapshotMana(
        resolvedDeckSnapshotSchema.parse(snapshot),
        manaPolicySchema.parse(manaPolicy)
      ),
    }),
  }));
  registry.register(definition({
    manifest: D11_ORACLE_TAG_CLASSIFICATION_MANIFEST,
    inputSchema: z.object({
      snapshot: resolvedDeckSnapshotSchema,
      oracleTagDataVersion: versionStringSchema,
    }),
    outputSchema: z.object({ oracleTagClassifications: oracleTagClassificationResultSchema }),
    reads: {
      snapshot: "ResolvedDeckSnapshot@1",
      oracleTagDataVersion: "OracleTagDataVersion@1",
    },
    writes: { oracleTagClassifications: "OracleTagClassificationResult@1" },
    execute: ({ snapshot, oracleTagDataVersion }) => ({
      oracleTagClassifications: classifyOracleTags(
        resolvedDeckSnapshotSchema.parse(snapshot),
        versionStringSchema.parse(oracleTagDataVersion),
        dependencies.oracleTagRepository
      ),
    }),
  }));
  return registry;
}

export const DETERMINISTIC_WORKFLOW_V1: WorkflowDefinition = {
  workflowId: "workflow-v1-deterministic",
  version: "2.2.0",
  inputChannels: {
    sourceInput: "DeckSourceInput@1",
    cardDataVersion: "CardDataVersion@1",
    commanderPolicy: "CommanderPolicy@1",
    evaluatedAt: "Timestamp@1",
    snapshotCreatedAt: "Timestamp@1",
    dataVersions: "DataVersions@1",
    cardFactExtractorVersion: "CardFactExtractorVersion@1",
    manaPolicy: "ManaPolicy@1",
    oracleTagDataVersion: "OracleTagDataVersion@1",
  },
  nodes: [
    { nodeId: "I-01", version: "1.1.0" },
    { nodeId: "I-02", version: "1.2.0" },
    { nodeId: "I-03", version: "1.1.0" },
    { nodeId: "I-04", version: "1.1.0" },
    { nodeId: "D-10", version: "1.1.0" },
    { nodeId: "D-11", version: "2.1.0" },
    { nodeId: "D-12", version: "1.1.0" },
  ],
  edges: [
    { from: "I-01", to: "I-02" },
    { from: "I-02", to: "I-03" },
    { from: "I-03", to: "I-04" },
    { from: "I-04", to: "D-10" },
    { from: "I-04", to: "D-11" },
    { from: "I-04", to: "D-12" },
  ],
  parallelGroups: [{
    groupId: "deterministic-fanout",
    nodeIds: ["D-10", "D-11", "D-12"],
  }],
  entryNodeId: "I-01",
  terminalNodeId: "D-11",
  terminalNodeIds: ["D-10", "D-11", "D-12"],
  budgets: { maxNodeExecutions: 7, maxParallelism: 3, maxDurationMs: 30_000 },
};
