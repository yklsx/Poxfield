import { PROTECTION_ATTACHMENT_PROJECTION_POLICY } from "./roles/modes/protection-modes";
import { ROLE_EFFECTIVENESS_V8_POLICY } from "./roles/role-effectiveness-policy";
import { PER_CARD_DRAW_CHOICE_POLICY } from "./roles/draw/draw-choice-reference";
import { ROLE_EFFECTIVENESS_V7_POLICY } from "./roles/role-effectiveness-policy";
import { ROLE_EFFECTIVENESS_V6_POLICY } from "./roles/role-effectiveness-policy";
import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  NodeRegistry,
  bindNodeCacheDependencies,
  defineDeterministicNode,
  type WorkflowDefinition,
} from "@/lib/workflow/engine";
import {
  ROLE_EFFECTIVENESS_V5_POLICY,
  ROLE_EFFECTIVENESS_V4_POLICY,
  ROLE_EFFECTIVENESS_V3_POLICY,
  ROLE_EFFECTIVENESS_V2_POLICY,
  ROLE_EFFECTIVENESS_POLICY,
} from "./roles/role-effectiveness-policy";
import { ROLE_FACT_PROJECTION_POLICY } from "./roles/role-evidence";
import {
  RESOURCE_ACCESS_PROJECTION_POLICY,
  resourceAccessModeSchema,
  TOP_LIBRARY_ACCESS_PROJECTION_POLICY,
  topLibraryAccessModeSchema,
} from "./roles/modes/resource-access-modes";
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
import { basicCardScoresSchema } from "./card-scores";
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
export const BASIC_WORKFLOW_V9: WorkflowDefinition = {
  ...BASIC_WORKFLOW_V2,
  version: "2.4.0",
  nodes: BASIC_WORKFLOW_V2.nodes.map((node) =>
    ["B-01", "B-02"].includes(node.nodeId)
      ? { ...node, version: "2.5.0" }
      : node.nodeId === "D-12"
        ? { ...node, version: "2.3.0" }
        : node,
  ),
};

export const BASIC_WORKFLOW_V9_LIBRARY: WorkflowDefinition = {
  ...BASIC_WORKFLOW_V9,
  version: "2.5.0",
  nodes: BASIC_WORKFLOW_V9.nodes.map((node) =>
    ["B-01", "B-02"].includes(node.nodeId) ? { ...node, version: "2.6.0" } : node,
  ),
};

export function createBasicV9LibraryRegistry(): NodeRegistry {
  return createBasicRegistry(true, true);
}

export function createBasicV2Registry(): NodeRegistry {
  return createBasicRegistry(false);
}

export function createBasicV9Registry(): NodeRegistry {
  return createBasicRegistry(true);
}

function createBasicRegistry(
  withRoleEvidence: boolean,
  withLibraryAccess = false,
  withStackInteractions = false,
  withLifecycleRoles = false,
  withConditionalRoleReferences = false,
  withDrawScaling = false,
  withDrawTriggers = false,
  withTutorFacts = false,
  withTutorTargets = false,
  withDrawPaymentScopes = false,
  withDrawTriggerOpportunities = false,
  withDrawChoiceReferences = false,
  withProtectionAttachments = false,
  forgeCardsByOracle?: ReadonlyMap<string, ForgeCardIR>,
): NodeRegistry {
  if (withProtectionAttachments && !withDrawChoiceReferences)
    throw Error("Equipment references require their complete basic producer");
  if (withDrawChoiceReferences && !withDrawTriggerOpportunities)
    throw Error("Per-card choices require the current opportunity producer");
  if (withDrawTriggerOpportunities && !withDrawPaymentScopes)
    throw Error("Trigger opportunities require the scoped basic producer");
  if (withDrawPaymentScopes && !withTutorTargets)
    throw new Error("Scoped draw payments require the source target producer");
  if (withTutorTargets && !withTutorFacts)
    throw new Error("Tutor target interpretation requires the full source-facts producer");
  const stageVersion = withProtectionAttachments
    ? "BasicExtractedStageV2@15"
    : withDrawChoiceReferences
      ? "BasicExtractedStageV2@14"
      : withDrawTriggerOpportunities
        ? "BasicExtractedStageV2@13"
        : withDrawPaymentScopes
          ? "BasicExtractedStageV2@12"
          : withTutorTargets
            ? "BasicExtractedStageV2@11"
            : withTutorFacts
              ? "BasicExtractedStageV2@10"
              : withDrawTriggers
                ? "BasicExtractedStageV2@9"
                : withDrawScaling
                  ? "BasicExtractedStageV2@8"
                  : withConditionalRoleReferences
                    ? "BasicExtractedStageV2@7"
                    : withLifecycleRoles
                      ? "BasicExtractedStageV2@6"
                      : withStackInteractions
                        ? "BasicExtractedStageV2@5"
                        : withLibraryAccess
                          ? "BasicExtractedStageV2@4"
                          : withRoleEvidence
                            ? "BasicExtractedStageV2@3"
                            : "BasicExtractedStageV2@1";
  const handoffVersion = withRoleEvidence ? "BasicAnalysisHandoff@9" : "BasicAnalysisHandoff@8";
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
        version: withProtectionAttachments
          ? "2.17.0"
          : withDrawChoiceReferences
            ? "2.16.0"
            : withDrawTriggerOpportunities
              ? "2.15.0"
              : withDrawPaymentScopes
                ? "2.14.0"
                : withTutorTargets
                  ? "2.13.0"
                  : withTutorFacts
                    ? "2.12.0"
                    : withDrawTriggers
                      ? "2.11.0"
                      : withDrawScaling
                        ? "2.10.0"
                        : withConditionalRoleReferences
                          ? "2.9.0"
                          : withLifecycleRoles
                            ? "2.8.0"
                            : withStackInteractions
                              ? "2.7.0"
                              : withLibraryAccess
                                ? "2.6.0"
                                : withRoleEvidence
                                  ? "2.5.0"
                                  : "2.2.0",
        kind: "deterministic",
        responsibility:
          "Project static characteristics, AST capabilities, 8x56 fine roles, producers, cost reductions, and search pools.",
        inputSchema: "ResolvedDeckSnapshot@1 + CardFactProfile[]@1 + IntrinsicCapabilitySet@1",
        outputSchema: stageVersion,
        dependencies: ["D-10"],
        cachePolicy: "snapshot-hash + capabilities-hash + b01-v2-version",
        ...(withRoleEvidence
          ? {
              cacheDependencies: bindNodeCacheDependencies({
                ...(withProtectionAttachments
                  ? {
                      [PROTECTION_ATTACHMENT_PROJECTION_POLICY.version]:
                        PROTECTION_ATTACHMENT_PROJECTION_POLICY,
                    }
                  : {}),
                ...(withDrawChoiceReferences
                  ? {
                      [ROLE_EFFECTIVENESS_V8_POLICY.version]: ROLE_EFFECTIVENESS_V8_POLICY,
                      [PER_CARD_DRAW_CHOICE_POLICY.version]: PER_CARD_DRAW_CHOICE_POLICY,
                    }
                  : {}),
                ...(withDrawTriggerOpportunities
                  ? {
                      [ROLE_EFFECTIVENESS_V7_POLICY.version]: ROLE_EFFECTIVENESS_V7_POLICY,
                      drawTriggerOpportunities: "DrawTriggerOpportunityPolicy@1",
                    }
                  : {}),
                ...(withDrawPaymentScopes ? { drawPaymentScopes: "DrawTriggerFactors@2" } : {}),
                ...(withTutorTargets
                  ? { searchPoolInterpretation: "SearchPoolInterpretation@1" }
                  : {}),
                ...(withTutorFacts ? { tutorUseFactsSchema: "TutorUseFacts@1" } : {}),
                ...(withDrawTriggers
                  ? { [ROLE_EFFECTIVENESS_V6_POLICY.version]: ROLE_EFFECTIVENESS_V6_POLICY }
                  : {}),
                ...(withDrawScaling
                  ? { [ROLE_EFFECTIVENESS_V5_POLICY.version]: ROLE_EFFECTIVENESS_V5_POLICY }
                  : {}),
                ...(withConditionalRoleReferences
                  ? { [ROLE_EFFECTIVENESS_V4_POLICY.version]: ROLE_EFFECTIVENESS_V4_POLICY }
                  : {}),
                ...(withLifecycleRoles
                  ? { [ROLE_EFFECTIVENESS_V3_POLICY.version]: ROLE_EFFECTIVENESS_V3_POLICY }
                  : {}),
                ...(withStackInteractions
                  ? { [ROLE_EFFECTIVENESS_V2_POLICY.version]: ROLE_EFFECTIVENESS_V2_POLICY }
                  : {}),
                ...(withLibraryAccess
                  ? {
                      [TOP_LIBRARY_ACCESS_PROJECTION_POLICY.version]:
                        TOP_LIBRARY_ACCESS_PROJECTION_POLICY,
                    }
                  : {}),
                [ROLE_FACT_PROJECTION_POLICY.version]: ROLE_FACT_PROJECTION_POLICY,
                [RESOURCE_ACCESS_PROJECTION_POLICY.version]: RESOURCE_ACCESS_PROJECTION_POLICY,
              }),
            }
          : {}),
        timeoutMs: 10_000,
        failurePolicy: "abort-workflow",
        owner: "basic-analysis",
      },
      inputSchema: b01InputSchema,
      outputSchema: z.strictObject({
        basicStage: withRoleEvidence
          ? z.custom<BasicExtractedStageV2>(
              (value) =>
                typeof value === "object" &&
                value !== null &&
                "resourceAccessModes" in value &&
                resourceAccessModeSchema.array().safeParse(value.resourceAccessModes).success &&
                (withLibraryAccess
                  ? "topLibraryAccessModes" in value &&
                    topLibraryAccessModeSchema.array().safeParse(value.topLibraryAccessModes)
                      .success
                  : !("topLibraryAccessModes" in value)),
            )
          : z.custom<BasicExtractedStageV2>(),
      }),
      reads: {
        snapshot: "ResolvedDeckSnapshot@1",
        cardFacts: "CardFactProfile[]@1",
        intrinsicCapabilities: "IntrinsicCapabilitySet@1",
        semanticDependenciesBySource: "BasicSemanticDependencies@1",
      },
      writes: { basicStage: stageVersion },
      ...(withLibraryAccess
        ? {
            validateOutput: (raw: unknown, output: unknown) => {
              const input = b01InputSchema.parse(raw),
                expected =
                  forgeCardsByOracle && forgeCardsByOracle.size > 0
                    ? extractBasicStageFromForgeIR({ ...input, forgeCardsByOracle })
                    : extractBasicStageV2(
                        input,
                        withProtectionAttachments
                          ? "bound-protection-equipment"
                          : withDrawChoiceReferences
                            ? "bound-draw-choices"
                            : withDrawTriggerOpportunities
                              ? "bound-draw-opportunities"
                              : withDrawPaymentScopes
                                ? "bound-draw-payments"
                                : withTutorTargets
                                  ? "bound-tutor-targets"
                                  : withTutorFacts
                                    ? "bound-tutor-facts"
                                    : withDrawTriggers
                                      ? "bound-draw-triggers"
                                      : withDrawScaling
                                        ? "bound-draw-scaling"
                                        : withConditionalRoleReferences
                                          ? "bound-conditional-roles"
                                          : withLifecycleRoles
                                            ? "bound-lifecycle-roles"
                                            : withStackInteractions
                                              ? "bound-stack-interactions"
                                              : "bound-library-access",
                      );
              const stage = z
                .object({ basicStage: z.custom<BasicExtractedStageV2>() })
                .parse(output).basicStage;
              const identity = (value: BasicExtractedStageV2) =>
                hash({
                  ...value,
                  effectiveSubtypesByOracle: [...value.effectiveSubtypesByOracle.entries()].sort(
                    ([a], [b]) => a.localeCompare(b),
                  ),
                });
              if (identity(stage) !== identity(expected))
                throw new Error("B-01 top-library projection differs from current source facts");
            },
          }
        : {}),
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
            withProtectionAttachments
              ? "bound-protection-equipment"
              : withDrawChoiceReferences
                ? "bound-draw-choices"
                : withDrawTriggerOpportunities
                  ? "bound-draw-opportunities"
                  : withDrawPaymentScopes
                    ? "bound-draw-payments"
                    : withTutorTargets
                      ? "bound-tutor-targets"
                      : withTutorFacts
                        ? "bound-tutor-facts"
                        : withDrawTriggers
                          ? "bound-draw-triggers"
                          : withDrawScaling
                            ? "bound-draw-scaling"
                            : withConditionalRoleReferences
                              ? "bound-conditional-roles"
                              : withLifecycleRoles
                                ? "bound-lifecycle-roles"
                                : withStackInteractions
                                  ? "bound-stack-interactions"
                                  : withLibraryAccess
                                    ? "bound-library-access"
                                    : withRoleEvidence
                                      ? "bound-hand-draw"
                                      : "legacy",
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
        version: withRoleEvidence ? "2.3.0" : D12_MANA_V2_MANIFEST.version,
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
            policyVersion:
              manaPolicyVersion ?? (withRoleEvidence ? "mana-v2@2.3.0" : "mana-v2@2.2.0"),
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
    cardScores: basicCardScoresSchema.nullish(),
  });
  registry.register(
    defineDeterministicNode({
      manifest: {
        nodeId: "B-02",
        version: withProtectionAttachments
          ? "2.17.0"
          : withDrawChoiceReferences
            ? "2.16.0"
            : withDrawTriggerOpportunities
              ? "2.15.0"
              : withDrawPaymentScopes
                ? "2.14.0"
                : withTutorTargets
                  ? "2.13.0"
                  : withTutorFacts
                    ? "2.12.0"
                    : withDrawTriggers
                      ? "2.11.0"
                      : withDrawScaling
                        ? "2.10.0"
                        : withConditionalRoleReferences
                          ? "2.9.0"
                          : withLifecycleRoles
                            ? "2.8.0"
                            : withStackInteractions
                              ? "2.7.0"
                              : withLibraryAccess
                                ? "2.6.0"
                                : withRoleEvidence
                                  ? "2.5.0"
                                  : "2.2.0",
        kind: "deterministic",
        responsibility: withRoleEvidence
          ? "Bind role evidence, validate source alignment and assemble BasicAnalysisHandoff@9."
          : "Gate construction validity, verify cross-stage snapshot alignment, validate optional BasicCardScores@1, and assemble internal BasicAnalysisHandoff@8.",
        inputSchema:
          "DeckValidationResult@1 + ConstructionEvidenceV3@1 + CardFactProfile[]@1 + " +
          stageVersion +
          " + ManaAnalysisV2@2",
        outputSchema: handoffVersion,
        dependencies: ["I-03", "D-10", "B-01", "D-12"],
        cachePolicy: "snapshot-hash + mana-hash + b02-v2-version",
        ...(withRoleEvidence
          ? {
              cacheDependencies: bindNodeCacheDependencies({
                [ROLE_EFFECTIVENESS_POLICY.version]: ROLE_EFFECTIVENESS_POLICY,
                ...(withProtectionAttachments
                  ? {
                      [PROTECTION_ATTACHMENT_PROJECTION_POLICY.version]:
                        PROTECTION_ATTACHMENT_PROJECTION_POLICY,
                    }
                  : {}),
                ...(withDrawChoiceReferences
                  ? {
                      [ROLE_EFFECTIVENESS_V8_POLICY.version]: ROLE_EFFECTIVENESS_V8_POLICY,
                      [PER_CARD_DRAW_CHOICE_POLICY.version]: PER_CARD_DRAW_CHOICE_POLICY,
                    }
                  : {}),
                ...(withDrawTriggerOpportunities
                  ? {
                      [ROLE_EFFECTIVENESS_V7_POLICY.version]: ROLE_EFFECTIVENESS_V7_POLICY,
                      drawTriggerOpportunities: "DrawTriggerOpportunityPolicy@1",
                    }
                  : {}),
                ...(withDrawPaymentScopes ? { drawPaymentScopes: "DrawTriggerFactors@2" } : {}),
                ...(withTutorTargets
                  ? { searchPoolInterpretation: "SearchPoolInterpretation@1" }
                  : {}),
                ...(withTutorFacts ? { tutorUseFactsSchema: "TutorUseFacts@1" } : {}),
                ...(withDrawTriggers
                  ? { [ROLE_EFFECTIVENESS_V6_POLICY.version]: ROLE_EFFECTIVENESS_V6_POLICY }
                  : {}),
                ...(withDrawScaling
                  ? { [ROLE_EFFECTIVENESS_V5_POLICY.version]: ROLE_EFFECTIVENESS_V5_POLICY }
                  : {}),
                ...(withConditionalRoleReferences
                  ? { [ROLE_EFFECTIVENESS_V4_POLICY.version]: ROLE_EFFECTIVENESS_V4_POLICY }
                  : {}),
                ...(withLifecycleRoles
                  ? { [ROLE_EFFECTIVENESS_V3_POLICY.version]: ROLE_EFFECTIVENESS_V3_POLICY }
                  : {}),
                ...(withStackInteractions
                  ? { [ROLE_EFFECTIVENESS_V2_POLICY.version]: ROLE_EFFECTIVENESS_V2_POLICY }
                  : {}),
                ...(withLibraryAccess
                  ? {
                      [TOP_LIBRARY_ACCESS_PROJECTION_POLICY.version]:
                        TOP_LIBRARY_ACCESS_PROJECTION_POLICY,
                    }
                  : {}),
                [ROLE_FACT_PROJECTION_POLICY.version]: ROLE_FACT_PROJECTION_POLICY,
                [RESOURCE_ACCESS_PROJECTION_POLICY.version]: RESOURCE_ACCESS_PROJECTION_POLICY,
              }),
            }
          : {}),
        timeoutMs: 5_000,
        failurePolicy: "abort-workflow",
        owner: "basic-analysis",
      },
      inputSchema: b02InputSchema,
      outputSchema: z.strictObject({
        basicHandoff: withRoleEvidence
          ? basicAnalysisHandoffV9Schema
          : basicAnalysisHandoffV7Schema,
      }),
      reads: {
        snapshot: "ResolvedDeckSnapshot@1",
        validation: "DeckValidationResult@1",
        constructionEvidence: "ConstructionEvidenceV3@1",
        cardFacts: "CardFactProfile[]@1",
        intrinsicCapabilities: "IntrinsicCapabilitySet@1",
        basicStage: stageVersion,
        manaAnalysis: "ManaAnalysisV2@2",
        cardScores: "BasicCardScores@1|null",
      },
      writes: { basicHandoff: handoffVersion },
      execute: (raw) => {
        const parsed = b02InputSchema.parse(raw);
        if ((parsed.basicStage.topLibraryAccessModes !== undefined) !== withLibraryAccess)
          throw new Error(
            "Basic top-library stage requires its explicitly selected producer version",
          );
        if (
          withTutorTargets
            ? parsed.basicStage.searchPoolInterpretation !== "SearchPoolInterpretation@1" ||
              parsed.basicStage.staticSearchPools.some(
                (pool) =>
                  pool.searchBinding?.interpretationVersion !== "SearchPoolInterpretation@1",
              )
            : parsed.basicStage.searchPoolInterpretation !== undefined ||
              parsed.basicStage.staticSearchPools.some(
                (pool) => pool.searchBinding?.interpretationVersion !== undefined,
              )
        )
          throw new Error("Search pool interpretation requires its explicitly selected producer");
        if ((parsed.basicStage.drawPaymentScopes !== undefined) !== withDrawPaymentScopes)
          throw new Error("Scoped draw payments require their explicitly selected producer");
        if ((parsed.basicStage.tutorUseFacts !== undefined) !== withTutorFacts)
          throw new Error("Tutor source facts require their explicitly selected producer");
        if (
          (parsed.basicStage.protectionAttachmentReferences !== undefined) !==
            withProtectionAttachments ||
          (withProtectionAttachments &&
            parsed.basicStage.protectionAttachmentReferences !==
              PROTECTION_ATTACHMENT_PROJECTION_POLICY.version)
        )
          throw Error(
            "Equipment role references require their explicitly selected projection version and producer",
          );
        if ((parsed.basicStage.drawChoiceReferences !== undefined) !== withDrawChoiceReferences)
          throw Error("Per-card draw references require their explicitly selected producer");
        if ((parsed.basicStage.drawTriggerFactors !== undefined) !== withDrawTriggers)
          throw new Error("Draw trigger factors require their explicitly selected producer");
        if ((parsed.basicStage.drawScalingReferences !== undefined) !== withDrawScaling)
          throw new Error(
            "Draw scaling role references require their explicitly selected producer",
          );
        if (
          (parsed.basicStage.conditionalInteractionModes !== undefined) !==
          withConditionalRoleReferences
        )
          throw new Error("Conditional role references require their explicitly selected producer");
        if ((parsed.basicStage.lifecycleRoleModes !== undefined) !== withLifecycleRoles)
          throw new Error(
            "Basic lifecycle roles require their explicitly selected producer version",
          );
        if ((parsed.basicStage.stackInteractionModes !== undefined) !== withStackInteractions)
          throw new Error(
            "Basic stack interaction stage requires its explicitly selected producer version",
          );
        return {
          basicHandoff: withRoleEvidence
            ? assembleBasicAnalysisHandoffV9(parsed)
            : assembleBasicAnalysisHandoffV2(parsed),
        };
      },
    }),
  );

  return registry;
}

export const BASIC_WORKFLOW_V9_STACK: WorkflowDefinition = {
  ...BASIC_WORKFLOW_V9_LIBRARY,
  version: "2.6.0",
  nodes: BASIC_WORKFLOW_V9_LIBRARY.nodes.map((node) =>
    ["B-01", "B-02"].includes(node.nodeId) ? { ...node, version: "2.7.0" } : node,
  ),
};
export function createBasicV9StackRegistry(): NodeRegistry {
  return createBasicRegistry(true, true, true);
}

export const BASIC_WORKFLOW_V9_LIFECYCLE: WorkflowDefinition = {
  ...BASIC_WORKFLOW_V9_STACK,
  version: "2.7.0",
  nodes: BASIC_WORKFLOW_V9_STACK.nodes.map((node) =>
    ["B-01", "B-02"].includes(node.nodeId) ? { ...node, version: "2.8.0" } : node,
  ),
};
export function createBasicV9LifecycleRegistry(): NodeRegistry {
  return createBasicRegistry(true, true, true, true);
}

export const BASIC_WORKFLOW_V9_CONDITIONAL: WorkflowDefinition = {
  ...BASIC_WORKFLOW_V9_LIFECYCLE,
  version: "2.8.0",
  nodes: BASIC_WORKFLOW_V9_LIFECYCLE.nodes.map((node) =>
    ["B-01", "B-02"].includes(node.nodeId) ? { ...node, version: "2.9.0" } : node,
  ),
};
export function createBasicV9ConditionalRegistry(): NodeRegistry {
  return createBasicRegistry(true, true, true, true, true);
}

export const BASIC_WORKFLOW_V9_DRAW_SCALING: WorkflowDefinition = {
  ...BASIC_WORKFLOW_V9_CONDITIONAL,
  version: "2.9.0",
  nodes: BASIC_WORKFLOW_V9_CONDITIONAL.nodes.map((node) =>
    ["B-01", "B-02"].includes(node.nodeId) ? { ...node, version: "2.10.0" } : node,
  ),
};
export function createBasicV9DrawScalingRegistry(): NodeRegistry {
  return createBasicRegistry(true, true, true, true, true, true);
}

export const BASIC_WORKFLOW_V9_DRAW_TRIGGERS: WorkflowDefinition = {
  ...BASIC_WORKFLOW_V9_DRAW_SCALING,
  version: "2.10.0",
  nodes: BASIC_WORKFLOW_V9_DRAW_SCALING.nodes.map((node) =>
    ["B-01", "B-02"].includes(node.nodeId) ? { ...node, version: "2.11.0" } : node,
  ),
};
export function createBasicV9DrawTriggerRegistry(): NodeRegistry {
  return createBasicRegistry(true, true, true, true, true, true, true);
}

export const BASIC_WORKFLOW_V9_TUTOR_FACTS: WorkflowDefinition = {
  ...BASIC_WORKFLOW_V9_DRAW_TRIGGERS,
  version: "2.11.0",
  nodes: BASIC_WORKFLOW_V9_DRAW_TRIGGERS.nodes.map((node) =>
    ["B-01", "B-02"].includes(node.nodeId) ? { ...node, version: "2.12.0" } : node,
  ),
};
export function createBasicV9TutorRegistry(): NodeRegistry {
  return createBasicRegistry(true, true, true, true, true, true, true, true);
}

export const BASIC_WORKFLOW_V9_TUTOR_TARGETS: WorkflowDefinition = {
  ...BASIC_WORKFLOW_V9_TUTOR_FACTS,
  version: "2.12.0",
  nodes: BASIC_WORKFLOW_V9_TUTOR_FACTS.nodes.map((node) =>
    ["B-01", "B-02"].includes(node.nodeId) ? { ...node, version: "2.13.0" } : node,
  ),
};
export function createBasicV9TutorTargetsRegistry(): NodeRegistry {
  return createBasicRegistry(true, true, true, true, true, true, true, true, true);
}

export const BASIC_WORKFLOW_V9_DRAW_PAYMENTS: WorkflowDefinition = {
  ...BASIC_WORKFLOW_V9_TUTOR_TARGETS,
  version: "2.13.0",
  nodes: BASIC_WORKFLOW_V9_TUTOR_TARGETS.nodes.map((node) =>
    ["B-01", "B-02"].includes(node.nodeId) ? { ...node, version: "2.14.0" } : node,
  ),
};
export function createBasicV9DrawPaymentRegistry(): NodeRegistry {
  return createBasicRegistry(true, true, true, true, true, true, true, true, true, true);
}

export const BASIC_WORKFLOW_V9_DRAW_OPPORTUNITIES: WorkflowDefinition = {
  ...BASIC_WORKFLOW_V9_DRAW_PAYMENTS,
  version: "2.14.0",
  nodes: BASIC_WORKFLOW_V9_DRAW_PAYMENTS.nodes.map((node) =>
    ["B-01", "B-02"].includes(node.nodeId) ? { ...node, version: "2.15.0" } : node,
  ),
};
export function createBasicV9DrawOpportunityRegistry(): NodeRegistry {
  return createBasicRegistry(true, true, true, true, true, true, true, true, true, true, true);
}

export const BASIC_WORKFLOW_V9_DRAW_CHOICES: WorkflowDefinition = {
  ...BASIC_WORKFLOW_V9_DRAW_OPPORTUNITIES,
  version: "2.15.0",
  nodes: BASIC_WORKFLOW_V9_DRAW_OPPORTUNITIES.nodes.map((node) =>
    ["B-01", "B-02"].includes(node.nodeId) ? { ...node, version: "2.16.0" } : node,
  ),
};
export function createBasicV9DrawChoiceRegistry(): NodeRegistry {
  return createBasicRegistry(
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

export const BASIC_WORKFLOW_V9_EQUIPMENT_PROTECTION: WorkflowDefinition = {
  ...BASIC_WORKFLOW_V9_DRAW_CHOICES,
  version: "2.16.0",
  nodes: BASIC_WORKFLOW_V9_DRAW_CHOICES.nodes.map((node) =>
    ["B-01", "B-02"].includes(node.nodeId) ? { ...node, version: "2.17.0" } : node,
  ),
};
export function createBasicV9EquipmentProtectionRegistry(options?: {
  forgeCardsByOracle?: ReadonlyMap<string, ForgeCardIR>;
}): NodeRegistry {
  return createBasicRegistry(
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
    options?.forgeCardsByOracle,
  );
}

/** Unified current Module 1 workflow producing BasicAnalysisHandoff@9 with full Phase 1 role/mana/equipment/tutor facts. */
export const CURRENT_BASIC_WORKFLOW: WorkflowDefinition = BASIC_WORKFLOW_V9_EQUIPMENT_PROTECTION;
export const createCurrentBasicRegistry = createBasicV9EquipmentProtectionRegistry;
